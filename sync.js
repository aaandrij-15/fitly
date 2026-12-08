// Хмара: синхронізація телефона й ноутбука через Supabase (безкоштовний тариф).
// Одна таблица records: (user_id, store, key) → data. Доступ лише до своїх рядків (RLS).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.120.0';
import { db, getDirty, setDirty, onLocalChange } from './db.js';

// Публічні дані проєкту Supabase (не секрет: доступ захищено входом і правилами RLS)
const SUPABASE_URL = 'https://tftsahffvjopffvgnsbz.supabase.co';
const SUPABASE_KEY = 'sb_publishable_wtcJSK3ubtgR2Y1EhruUsw_YViDNzSX';

export const cloudReady = () => !!(SUPABASE_URL && SUPABASE_KEY);
let sb = null;
const client = () => (sb ||= createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } }));

const LAST_PULL = 'fitly_last_pull';
// Яку версію кожного запису цей пристрій уже має — щоб не тягнути назад власні зміни
const VER = 'fitly_ver';
const getVer = () => { try { return JSON.parse(localStorage.getItem(VER) || '{}'); } catch { return {}; } };
const setVer = (v) => localStorage.setItem(VER, JSON.stringify(v));
// Поки Макс відповідає, хмара чекає — щоб на слабкому інтернеті не забирати швидкість у фото й відповіді
let held = false;
export function holdSync(on) { held = on; if (!on && again) { again = false; setTimeout(syncNow, 500); } }
let busy = false, again = false, timer = null;
let listeners = [];
export const onSyncStatus = (fn) => listeners.push(fn);
const emit = (s) => listeners.forEach((f) => f(s));

export async function currentUser() {
  if (!cloudReady()) return null;
  const { data } = await client().auth.getSession();
  return data.session?.user || null;
}

function friendly(error) {
  const m = error?.message || String(error);
  if (/Invalid login/i.test(m)) return 'Неправильна пошта або пароль';
  if (/already registered/i.test(m)) return 'Така пошта вже зареєстрована — натисни «Увійти»';
  if (/Password should/i.test(m)) return 'Пароль має бути не коротший за 6 символів';
  if (/Email not confirmed/i.test(m)) return 'Пошту не підтверджено: відкрий лист від Supabase або вимкни підтвердження в налаштуваннях';
  if (/fetch/i.test(m)) return 'Немає інтернету';
  return m;
}

export async function signIn(email, password, create = false) {
  const a = client().auth;
  const { error } = create ? await a.signUp({ email, password }) : await a.signInWithPassword({ email, password });
  if (error) throw new Error(friendly(error));
  // Перший вхід на цьому пристрої: усе, що вже є локально, відправляємо в хмару
  if (!localStorage.getItem(LAST_PULL)) await markAllDirty();
  await syncNow();
}

export async function signOut() {
  await client().auth.signOut();
  localStorage.removeItem(LAST_PULL);
  localStorage.removeItem(VER);
  emit({ state: 'out' });
}

async function markAllDirty() {
  const d = getDirty();
  const t = Date.now();
  for (const store of ['items', 'diary', 'kv']) {
    for (const k of await db.allKeys(store)) {
      if (store === 'kv' && (k === 'pushSub' || String(k).startsWith('hero_'))) continue;
      d[`${store}|${k}`] ||= { t, deleted: false };
    }
  }
  setDirty(d);
}

// Відправити свої зміни і забрати чужі. Хто змінив пізніше — той і правий.
export async function syncNow() {
  if (!cloudReady()) return;
  if (busy || held) { again = true; return; }
  const user = await currentUser();
  if (!user) return;
  busy = true;
  emit({ state: 'busy' });
  try {
    // 1) Відправляємо локальні зміни невеликими пачками (фото роблять рядки важкими)
    const dirty = getDirty();
    const keys = Object.keys(dirty);
    let batch = [], size = 0;
    const flush = async () => {
      if (!batch.length) return;
      const { error } = await client().from('records').upsert(batch, { onConflict: 'user_id,store,key' });
      if (error) throw error;
      const d = getDirty(), ver = getVer();
      for (const r of batch) {
        const k = `${r.store}|${r.key}`;
        ver[k] = Math.max(ver[k] || 0, r.updated_at);
        if (d[k]?.t === r.updated_at) delete d[k];
      }
      setDirty(d); setVer(ver);
      batch = []; size = 0;
    };
    for (const k of keys) {
      const [store, ...rest] = k.split('|');
      const key = rest.join('|');
      const { t, deleted } = dirty[k];
      const data = deleted ? null : await db.get(store, key);
      if (!deleted && data === undefined) continue;
      const row = { user_id: user.id, store, key, data: data ?? null, deleted: !!deleted || data === undefined, updated_at: t };
      const len = JSON.stringify(row).length;
      if (size + len > 3_000_000) await flush();
      batch.push(row); size += len;
    }
    await flush();

    // 2) Забираємо зміни з інших пристроїв: спершу лише «що змінилось», потім дані тільки для потрібного
    const since = +(localStorage.getItem(LAST_PULL) || 0);
    let maxSeen = since, from = 0, changed = 0;
    const pending = getDirty(), ver = getVer(), need = [];
    for (;;) {
      const { data: rows, error } = await client().from('records').select('store,key,deleted,updated_at')
        .gt('updated_at', since).order('updated_at').range(from, from + 499);
      if (error) throw error;
      for (const r of rows) {
        maxSeen = Math.max(maxSeen, r.updated_at);
        const k = `${r.store}|${r.key}`;
        if ((ver[k] || 0) >= r.updated_at) continue;      // це наша ж зміна або вже маємо
        if (pending[k] && pending[k].t >= r.updated_at) continue; // локальна зміна новіша
        need.push(r);
      }
      if (rows.length < 500) break;
      from += 500;
    }
    for (let i = 0; i < need.length; i += 10) {
      const part = need.slice(i, i + 10);
      const byStore = {};
      part.forEach((r) => (byStore[r.store] ||= []).push(r.key));
      for (const [store, keys] of Object.entries(byStore)) {
        const { data: rows, error } = await client().from('records').select('store,key,data,deleted,updated_at').eq('store', store).in('key', keys);
        if (error) throw error;
        for (const r of rows) {
          if (r.deleted) await db.delRaw(r.store, r.key);
          else await db.putRaw(r.store, r.data, r.key);
          ver[`${r.store}|${r.key}`] = r.updated_at;
          changed++;
        }
      }
    }
    setVer(ver);
    localStorage.setItem(LAST_PULL, String(maxSeen));
    emit({ state: 'ok', at: new Date(), changed });
  } catch (e) {
    console.warn(e);
    emit({ state: 'error', message: friendly(e) });
  } finally {
    busy = false;
    if (again && !held) { again = false; setTimeout(syncNow, 500); }
  }
}

// Автосинхронізація: після змін (з паузою 3 с), при відкритті й поверненні в програму
export function startAutoSync() {
  if (!cloudReady()) return;
  onLocalChange(() => { clearTimeout(timer); timer = setTimeout(syncNow, 3000); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  syncNow();
}
