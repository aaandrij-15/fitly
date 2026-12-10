// Локальна база на пристрої (IndexedDB): речі гардероба, налаштування, щоденник образів.
// Кожна зміна позначається як «несинхронізована», щоб хмара (sync.js) відправила її на інші пристрої.
const DB_NAME = 'fitly';
const VERSION = 1;
let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('items', { keyPath: 'id' });
      d.createObjectStore('kv');
      d.createObjectStore('diary', { keyPath: 'date' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    // strict: запис справді на диску, навіть якщо iPhone одразу закриє програму
    const t = mode === 'readwrite' ? d.transaction(store, mode, { durability: 'strict' }) : d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// ---------- Позначки для синхронізації ----------
const LOCAL_ONLY = new Set(['pushSub']); // те, що стосується лише цього пристрою
const DIRTY = 'fitly_dirty';
export function getDirty() { try { return JSON.parse(localStorage.getItem(DIRTY) || '{}'); } catch { return {}; } }
export function setDirty(d) { localStorage.setItem(DIRTY, JSON.stringify(d)); }
const keyOf = (store, value, key) => (key !== undefined ? key : store === 'items' ? value.id : value.date);
let onChange = () => {};
export function onLocalChange(fn) { onChange = fn; }
function mark(store, key, deleted = false) {
  if (store === 'kv' && (LOCAL_ONLY.has(key) || String(key).startsWith('hero_'))) return;
  const d = getDirty();
  d[`${store}|${key}`] = { t: Date.now(), deleted };
  setDirty(d);
  onChange();
}

export const db = {
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  allKeys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
  put: async (store, value, key) => {
    const r = await run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key)));
    mark(store, keyOf(store, value, key));
    return r;
  },
  del: async (store, key) => {
    const r = await run(store, 'readwrite', (s) => s.delete(key));
    mark(store, key, true);
    return r;
  },
  // Запис із хмари — без позначки «змінено» (щоб не відправляти назад)
  putRaw: (store, value, key) => run(store, 'readwrite', (s) => (store === 'kv' ? s.put(value, key) : s.put(value))),
  delRaw: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
};

export const kv = {
  get: (k) => db.get('kv', k),
  set: (k, v) => db.put('kv', v, k),
};

// ---------- Чат: ніколи не замінюємо цілком, лише доповнюємо ----------
export const CHAT_CLEARED = 'chatCleared'; // коли натиснули «Нова розмова»
const msgKey = (m) => m.id || `${m.role}|${m.text}`;
// Об'єднує дві копії розмови (телефон і ноутбук): жодне повідомлення не губиться, крім очищених кнопкою «Нова розмова»
export function mergeChat(a, b, cleared = 0) {
  a = (a || []).filter((m) => !cleared || (m.at || 0) > cleared);
  b = (b || []).filter((m) => !cleared || (m.at || 0) > cleared);
  let i = 0;
  while (i < a.length && i < b.length && msgKey(a[i]) === msgKey(b[i])) i++;
  const left = a.slice(i), right = b.slice(i);
  const count = new Map();
  left.forEach((m) => count.set(msgKey(m), (count.get(msgKey(m)) || 0) + 1));
  const extra = right.filter((m) => { const k = msgKey(m), n = count.get(k) || 0; if (n) { count.set(k, n - 1); return false; } return true; });
  const out = [];
  let l = 0, r = 0;
  while (l < left.length || r < extra.length) {
    if (r >= extra.length) out.push(left[l++]);
    else if (l >= left.length) out.push(extra[r++]);
    else out.push((extra[r].at || 0) < (left[l].at || 0) ? extra[r++] : left[l++]);
  }
  return [...a.slice(0, i), ...out];
}
export const sameChat = (a, b) => (a || []).length === (b || []).length && (a || []).every((m, i) => msgKey(m) === msgKey(b[i]));
// Прочитати й записати однією дією, щоб між ними ніхто не встиг змінити чат. quiet — без позначки для хмари
export async function updateChat(fn, quiet = false) {
  const d = await open();
  const next = await new Promise((resolve, reject) => {
    const t = d.transaction('kv', 'readwrite', { durability: 'strict' });
    const st = t.objectStore('kv');
    let out;
    st.get('chat').onsuccess = (e) => { try { out = fn(e.target.result || []); st.put(out, 'chat'); } catch (x) { reject(x); t.abort(); } };
    t.oncomplete = () => resolve(out);
    t.onerror = t.onabort = () => reject(t.error);
  });
  if (!quiet) mark('kv', 'chat');
  return next;
}
