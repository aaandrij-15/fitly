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
    const t = d.transaction(store, mode);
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
