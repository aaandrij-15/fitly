import { updateChat, mergeChat, CHAT_CLEARED, db, kv } from './db.js';
import { getWeather, geocode, weatherSummary, weatherTomorrow, tripForecast } from './weather.js';
import { fileToJpeg, cutoutOnWhite, downloadImage, videoFrames } from './images.js';
import { tryOn, tryOnLower, getHfToken, setHfToken } from './tryon.js';
import * as cloud from './sync.js';
import * as ai from './ai.js';

// ---------- Дрібниці ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// «День» у програмі починається о 4:00 ранку: о 1-й ночі ще триває вчорашній день (і вчорашній outfit)
const DAY_SHIFT = 4 * 3600e3;
const lateNight = () => new Date().getHours() < 4;
const dayDate = (off = 0) => new Date(Date.now() - DAY_SHIFT + off * 864e5).toLocaleDateString('sv-SE');
const today = () => dayDate(0);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const main = () => $('main');
// Обличчя Макса: стандартне або своє з профілю
let customMax = null;
const maxFace = () => customMax || 'max6.jpg';
const NOPHOTO = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#EFECE6"/><text x="50" y="54" font-size="10" font-family="sans-serif" text-anchor="middle" fill="#7A766F">немає фото</text></svg>');
// Фото, яке зникло з сайту магазину, замінюємо заглушкою
document.addEventListener('error', (e) => { const t = e.target; if (t.tagName === 'IMG' && t.src !== NOPHOTO) t.src = NOPHOTO; }, true);

function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

function sheet(html, onClose) {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet"><div class="grab"></div><button class="x" aria-label="Закрити">✕</button>${html}</div>`;
  const sh = bg.firstElementChild;
  // Плавно ховаємо вниз і лише тоді прибираємо
  const close = () => {
    if (!bg.isConnected || bg.classList.contains('closing')) return;
    bg.classList.add('closing');
    if (sh.style.transform) bg.classList.add('dragged'); // тягнув пальцем — доїжджає вниз із того місця
    setTimeout(() => { bg.remove(); lateRender(); }, 230);
    onClose && onClose();
  };
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  sh.querySelector('.x').onclick = close;
  // Дотики: рухається лише саме вікно, сторінка під ним стоїть.
  // Що гортається в цьому напрямку — гортається; вгорі вікна тягнеш униз — вікно їде за пальцем і закривається; решту зупиняємо.
  const canScroll = (t, vert, d) => {
    for (let n = t; n && n !== bg; n = n.parentElement) {
      const cs = getComputedStyle(n), over = vert ? cs.overflowY : cs.overflowX;
      if (!/auto|scroll/.test(over)) continue;
      const pos = vert ? n.scrollTop : n.scrollLeft, max = vert ? n.scrollHeight - n.clientHeight : n.scrollWidth - n.clientWidth;
      if (max > 1 && (d > 0 ? pos > 0 : pos < max - 1)) return true;
    }
    return false;
  };
  let g = null;
  bg.addEventListener('touchstart', (e) => { const t = e.touches[0]; g = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, dy: 0, mode: '' } : null; }, { passive: true });
  bg.addEventListener('touchmove', (e) => {
    if (!g || e.touches.length > 1 || e.target.type === 'range') return;
    const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
    if (!g.mode && Math.hypot(dx, dy) > 3) {
      const vert = Math.abs(dy) >= Math.abs(dx);
      g.mode = canScroll(e.target, vert, vert ? dy : dx) ? 'scroll' : vert && dy > 0 && sh.contains(e.target) && !e.target.closest('textarea,input,select') ? 'drag' : 'stop';
    }
    if (g.mode === 'scroll') return;
    if (e.cancelable) e.preventDefault();
    if (g.mode === 'drag') { g.dy = Math.max(0, dy); sh.style.transform = `translateY(${g.dy}px)`; }
  }, { passive: false });
  const drop = (e) => {
    if (!g || g.mode !== 'drag') { g = null; return; }
    const far = e.type === 'touchend' && g.dy > 90; g = null;
    if (far) close();
    else { sh.style.transition = 'transform .2s'; sh.style.transform = ''; setTimeout(() => (sh.style.transition = ''), 200); }
  };
  bg.addEventListener('touchend', drop); bg.addEventListener('touchcancel', drop);
  // Те саме для коліщатка й тачпада на ноутбуці
  bg.addEventListener('wheel', (e) => { if (e.ctrlKey) return; const v = Math.abs(e.deltaY) >= Math.abs(e.deltaX); if (!canScroll(e.target, v, v ? -e.deltaY : -e.deltaX)) e.preventDefault(); }, { passive: false });
  document.body.appendChild(bg);
  return { el: sh, close };
}

// На iPhone поле вибору файлу має бути в сторінці, інакше Safari «губить» вибраний файл.
function pickFiles({ multiple = false, capture = false, accept = 'image/*' } = {}) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.multiple = multiple;
    if (capture) inp.capture = 'environment';
    inp.style.cssText = 'position:fixed;left:-1000px;top:0;opacity:0';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => { resolve([...inp.files]); inp.remove(); }, { once: true });
    inp.addEventListener('cancel', () => { resolve([]); inp.remove(); }, { once: true });
    inp.click();
  });
}

// Кнопка «Зупинити» для довгих запитів до Макса
// ---------- Робота Макса не губиться ----------
// Хмара не перемальовує екран, поки Макс думає або відкрите вікно; зробимо це, щойно все закриється
let renderLater = false;
function lateRender() {
  if (!renderLater || chatBusy || ai.busy() || document.querySelector('.sheet-bg:not(.closing)')) return;
  if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  if (state.tab === 'chat' && window.innerHeight + window.scrollY < document.documentElement.scrollHeight - 80) return; // читаєш старі повідомлення — не смикаємо
  renderLater = false;
  const y = window.scrollY;
  render();
  if (state.tab !== 'chat') setTimeout(() => window.scrollTo(0, y), 60);
}
// Телефон не гасне, поки Макс працює
let wake = null;
async function keepAwake() {
  try {
    if (ai.busy() && !document.hidden) { if (!wake || wake.released) wake = await navigator.wakeLock?.request('screen'); if (!ai.busy()) { await wake?.release(); wake = null; } }
    else if (wake) { const w = wake; wake = null; await w.release(); }
  } catch { wake = null; }
}
window.addEventListener('fitly-busy', () => { cloud.holdSync(chatBusy || ai.busy()); keepAwake(); if (!ai.busy()) setTimeout(lateRender, 1500); });
document.addEventListener('visibilitychange', keepAwake);
window.addEventListener('fitly-resume', () => toast('Макс продовжує роботу — нічого натискати не треба'));

// Завдання записане на телефоні, поки виконується. Якщо iPhone повністю закрив згорнуту програму —
// після відкриття вона сама продовжить (одне останнє завдання, не старіше 40 хвилин).
const JOB = 'hero_job', JOB_LOCK = 'fitly-job';
let jobTries = 0;
async function job(kind, data, fn) {
  const id = uid();
  await kv.set(JOB, { id, kind, data, at: Date.now(), tries: jobTries });
  jobTries = 0;
  const run = async () => {
    try { return await fn(); }
    finally { if ((await kv.get(JOB))?.id === id) await kv.set(JOB, null); }
  };
  return navigator.locks ? navigator.locks.request(JOB_LOCK, { mode: 'shared' }, run) : run();
}
async function resumeJob() {
  const j = await kv.get(JOB);
  if (!j) return false;
  // Те саме завдання ще йде в іншій вкладці — не дублюємо
  if (navigator.locks && (await navigator.locks.query()).held.some((l) => l.name === JOB_LOCK)) return false;
  await kv.set(JOB, null);
  if (Date.now() - j.at > 40 * 60e3 || j.tries >= 2 || !RESUME[j.kind] || !ai.getKey()) return false;
  jobTries = (j.tries || 0) + 1;
  toast('Продовжую те, що Макс не встиг доробити');
  RESUME[j.kind](j.data || {}).catch((e) => console.warn(e)); // далі працює саме, старт програми не чекає
  return true;
}
const goTab = async (tab, shopTab) => { state.tab = tab; if (shopTab) state.shopTab = shopTab; render(); await new Promise((r) => setTimeout(r, 400)); };
const RESUME = {
  chat: async () => { await goTab('chat'); await retryChat(); },
  outfits: async (d) => {
    if (d.forDate !== dayDate(d.off)) return;
    Object.assign(state, { dayOff: d.off, dayOffManual: true, dayType: dayNow(d.dayType), showSugg: true });
    generateOutfits(d);
    await goTab('today');
  },
  shopEval: async (d) => { shopPhotos = d.photos || []; state.shopUrl = d.url || ''; await goTab('shop', 'shop'); await shopEvaluate(d.price, d.note, d.url); },
  store: async () => { await goTab('shop', 'shop'); await storeSheet(true); },
  nextBuy: async (d) => { await goTab('shop', 'shop'); await nextBuySheet(d); },
  findLook: async (d) => { await goTab('shop', 'shop'); await findLookSheet(d.saveMode, d); },
  pick: async (d) => { await goTab('shop', 'shop'); pickerSheet(d.kind, d); },
  trip: async (d) => { await goTab('today'); await tripsSheet(d); },
  styleGap: async (d) => { await goTab('shop', 'shop'); await styleGapSheet(d.style, d); },
};

function stopper() {
  const ac = new AbortController();
  return {
    signal: ac.signal,
    html: '<button class="btn sm full" style="margin-top:8px" data-stop>⏹ Зупинити</button>',
    bind(el) {
      el.querySelectorAll('[data-stop]').forEach((b) => (b.onclick = () => { ac.abort(); b.disabled = true; b.textContent = 'Зупиняю…'; }));
    },
  };
}
const stoppedBox = (e) => (e.message === 'Зупинено' ? '<div class="card sub">Зупинено — далі гроші не витрачаються.</div>' : `<div class="card">${errBox(e)}</div>`);
const loading = (text) => `<div class="loading"><span class="spin"></span>${esc(text)}</div>`;
const errBox = (e) => `<div class="err">${esc(e.message || e)}</div>`;

const I = {
  home: '<svg class="i" viewBox="0 0 24 24"><path d="M3 11l9-7 9 7v9H3z"/></svg>',
  hanger: '<svg class="i" viewBox="0 0 24 24"><path d="M9.5 6a2.5 2.5 0 1 1 3.4 2.33A1.5 1.5 0 0 0 12 9.7V11M12 11L3 18h18z"/></svg>',
  cam: '<svg class="i" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  bag: '<svg class="i" viewBox="0 0 24 24"><path d="M6 7h12l-1 13H7zM9 7a3 3 0 0 1 6 0"/></svg>',
  chat: '<svg class="i" viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  mic: '<svg class="i" viewBox="0 0 24 24" style="width:20px;height:20px"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  send: '<svg class="i" viewBox="0 0 24 24" style="width:20px;height:20px"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  spark: '<svg class="i" viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/></svg>',
  copy: '<svg class="i" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
  shirt: '<svg class="i" viewBox="0 0 24 24"><path d="M8 4l-5 3 2 4 2-1v10h10V10l2 1 2-4-5-3a4 4 0 0 1-8 0z"/></svg>',
  search: '<svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
  drop: '<svg class="i" viewBox="0 0 24 24"><rect x="7" y="9" width="10" height="12" rx="2"/><path d="M10 9V6h4v3M12 3v3"/></svg>',
  clock: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><path d="M12 10v2l1.5 1M9 7.5 9.5 3h5l.5 4.5M9 16.5l.5 4.5h5l.5-4.5"/></svg>',
  belt: '<svg class="i" viewBox="0 0 24 24"><path d="M2 10h20v4H2z"/><rect x="9" y="8" width="6" height="8" rx="1"/><path d="M12 12h3"/></svg>',
  heart: '<svg class="i" viewBox="0 0 24 24"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 7.9 3.7 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.5 0 5.8 3.4 4.5 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg>',
  clip: '<svg class="i" viewBox="0 0 24 24" style="width:20px;height:20px"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3"/></svg>',
};

// ---------- Стан ----------
// Порожній профіль: особисті дані вводяться в самій програмі й лишаються на пристрої.
const DEFAULT_PROFILE = {
  name: '', height: '', weight: '', city: 'Львів', heat: '', styles: [], notes: '',
  measurements: '', styleProfile: '', walkMin: 15, theme: 'auto',
};
// Приводи (куди йду): [назва — під нею зберігаються outfits, підпис на плитці, малюнок]. Третя група схована під «Ще».
const DAY_GROUPS = [
  ['Щодня', [
    ['Університет / робота', 'Універ / робота', '<path d="M2 9l10-5 10 5-10 5zM6 11.5V17c3 2.4 9 2.4 12 0v-5.5M22 9v6"/>'],
    ['Прогулянка містом', '', '<circle cx="13" cy="4.5" r="1.8"/><path d="M8 21l3-6 3 2 1 4M11 15l1-6-4 2-1 3M12 9l3 3 3 1"/>'],
    ['Кафе / зустріч з друзями', 'Кафе з друзями', '<path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h2a2.5 2.5 0 0 1 0 5h-2M8 3v3M12 3v3"/>'],
    ['Шопінг', '', '<path d="M6 7h12l-1 13H7zM9 7a3 3 0 0 1 6 0"/>'],
    ['Вдома / відпочинок', '', '<path d="M3 11l9-7 9 7v9H3z"/>'],
    ['Зал', '', '<path d="M3 9v6M6 6.5v11M18 6.5v11M21 9v6M6 12h12"/>'],
  ]],
  ['Вечір і події', [
    ['Побачення', '', '<path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 7.9 3.7 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.5 0 5.8 3.4 4.5 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/>'],
    ['Нічна вечірка', '', '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>'],
    ['Театр / концерт / кіно', '', '<path d="M3 7h18v3.5a1.5 1.5 0 0 0 0 3V17H3v-3.5a1.5 1.5 0 0 0 0-3zM14 7v2M14 11v2M14 15v2"/>'],
    ['День народження', '', '<path d="M4 20v-8h16v8zM4 16c2 1.5 4 1.5 5.3 0 1.7 1.5 3.7 1.5 5.4 0 1.3 1.5 3.3 1.5 5.3 0M8 12V8M12 12V8M16 12V8M8 5v.5M12 5v.5M16 5v.5"/>'],
    ['В гостях / сімейне свято', '', '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M16 5.5a3 3 0 0 1 0 5M18 14.5c2 .8 3 2.7 3 5.5"/>'],
    ['Весілля', '', '<circle cx="9" cy="14" r="5.5"/><circle cx="15" cy="14" r="5.5"/><path d="M7.5 5l1.5 2 1.5-2-1.5-2z"/>'],
  ]],
  ['Ще', [
    ['Свято / ділова зустріч', 'Ділова зустріч', '<path d="M3 8h18v11H3zM9 8V5h6v3M3 13h18"/>'],
    ['Співбесіда', '', '<path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5"/>'],
    ['Фотосесія', '', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'],
    ['Пробіжка / спорт надворі', '', '<circle cx="15" cy="4.5" r="1.8"/><path d="M5 20l4-3 1-4M10 13l2-5-4 1-2 3M12 8l3 4h4M10 13l4 3-1 5"/>'],
    ['Похід / природа', '', '<path d="M2 19l7-12 4 7 2-3 7 8z"/>'],
    ['Подорож / дорога', '', '<path d="M7 8h10v12H7zM10 8V4h4v4M10 12v4M14 12v4"/>'],
    ['Пляж / басейн', '', '<circle cx="12" cy="8" r="3.5"/><path d="M12 2v.5M5.5 5l.5.4M18.5 5l-.5.4M2 16c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0M2 20c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0"/>'],
  ]],
];
const DAY_TYPES = DAY_GROUPS.flatMap(([, list]) => list.map(([n]) => n));
const dayInfo = (n) => DAY_GROUPS.flatMap(([, list]) => list).find(([x]) => x === n);
const dayLabel = (n) => dayInfo(n)?.[1] || n;
const dayIcon = (n) => `<svg class="i" viewBox="0 0 24 24">${dayInfo(n)?.[2] || ''}</svg>`;
// Раніше «Зал» був разом із прогулянкою, а «Побачення» — з вечіркою
const DAY_OLD = { 'Зал / прогулянка': 'Зал', 'Побачення / вечірка': 'Побачення', 'Клуб / нічна вечірка': 'Нічна вечірка' };
const dayNow = (n) => DAY_OLD[n] || (DAY_TYPES.includes(n) ? n : DAY_TYPES[0]);
// Уточнення для Макса, щоб приводи не змішувались
const DAY_HINT = {
  'Зал': 'тренування в спортзалі: лише спортивний одяг і кросівки, зручно рухатись; без ременя, годинника на шкірі й речей «Не для залу»',
  'Прогулянка містом': 'не спорт: зручно йти, але виглядати зі смаком',
  'Побачення': 'удвох, хочу справити враження; охайно й стильно, без спортивного',
  'Нічна вечірка': 'клуб уночі: усередині жарко, верхнє здам у гардероб; сміливіше, ніж на побачення',
  'Весілля': 'я гість: нарядно, не в білому, не яскравіше за нареченого',
};

const state = { dayOff: 0, tab: 'today', profile: null, items: [], filter: 'Усе', dayType: DAY_TYPES[0], outfitIdx: 0, weather: null, place: null };

async function loadAll() {
  state.profile = { ...DEFAULT_PROFILE, ...((await kv.get('profile')) || {}) };
  state.items = (await db.all('items')).sort((a, b) => b.added - a.added);
  applyTheme();
}
async function saveProfile() { await kv.set('profile', state.profile); applyTheme(); }
async function saveItem(it) { await db.put('items', it); state.items = (await db.all('items')).sort((a, b) => b.added - a.added); }
const itemById = (id) => state.items.find((i) => i.id === id);

// ---------- Інтерфейси (теми) ----------
const THEMES = [
  { id: 'light', name: 'Денна', note: 'світла класика', bg: '#F6F4F0', ink: '#141414', accent: '#141414', gold: '#E7E3DC', edge: '#D8D3CA', font: 'Manrope, sans-serif', meta: '#F6F4F0' },
  { id: 'dark', name: 'Нічна', note: 'темна класика', bg: '#0E0E0F', ink: '#F3F1EC', accent: '#E9DCC4', gold: '#2A2A2D', edge: '#333', font: 'Manrope, sans-serif', meta: '#0E0E0F' },
  { id: 'olive', name: 'Оливка й золото', note: 'old money, Львів', bg: '#EFE8DA', ink: '#2A2A1E', accent: '#3B4128', gold: '#B8964F', edge: '#B8964F', font: '"Cormorant Garamond", serif', meta: '#EFE8DA' },
  { id: 'street', name: 'Street', note: 'бетон, оливка', bg: '#1E1F1A', ink: '#EEEDE6', accent: '#5E6B34', gold: '#C9D36A', edge: '#5E6B34', font: 'Oswald, sans-serif', meta: '#1E1F1A' },
  { id: 'editorial', name: 'Editorial', note: 'fashion-журнал', bg: '#F3EFE8', ink: '#111111', accent: '#111111', gold: '#B8864B', edge: '#111', font: '"Playfair Display", serif', meta: '#F3EFE8' },
];
// Старі назви тем → нові
const normTheme = (t) => ({ luxe: 'olive', style: 'olive' }[t] || (!t || t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t));
function applyTheme() {
  const t = normTheme(state.profile?.theme);
  const root = document.documentElement;
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  ['dark', 'olive', 'street', 'editorial', 'luxe', 'style'].forEach((c) => root.classList.remove(c));
  if (dark) root.classList.add('dark');
  if (['olive', 'street', 'editorial'].includes(t)) root.classList.add(t);
  const th = THEMES.find((x) => x.id === (dark ? 'dark' : t)) || THEMES[0];
  $('meta[name=theme-color]').setAttribute('content', th.meta);
  if (state.tab === 'today' && $('#hero')) renderHero();
}
const themeId = () => { const t = normTheme(state.profile?.theme); return t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t; };

// ---------- Каркас ----------
function render() {
  const tabs = [['today', 'Сьогодні', I.home], ['wardrobe', 'Гардероб', I.hanger], ['cam', '', I.cam], ['shop', 'Шопінг', I.bag], ['chat', 'Стиліст', I.chat]];
  $('#app').innerHTML = `<main></main><nav class="tabbar">${tabs.map(([k, n, ic]) =>
    k === 'cam' ? `<button class="cam" data-tab="cam" aria-label="Камера">${ic}</button>`
      : `<button data-tab="${k}" class="${state.tab === k ? 'act' : ''}">${ic}${n}</button>`).join('')}</nav>`;
  $('.tabbar').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab === 'cam') return cameraMenu();
    state.tab = b.dataset.tab;
    render();
  };
  if (state.tab !== 'chat') window.scrollTo(0, 0);
  ({ today: viewToday, wardrobe: viewWardrobe, shop: viewShop, chat: viewChat }[state.tab])();
}

const header = (title, sub) => `<div class="top"><span class="brand"><span class="logo">FITLY</span><span class="tagline">AI personal stylist</span></span><button class="me-ava" data-act="profile" aria-label="Профіль"><span>${esc((state.profile.name || 'Я')[0])}</span></button></div>
  ${title ? `<div class="h">${esc(title)}</div>` : ''}${sub ? `<div class="sub">${sub}</div>` : ''}`;

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-act=profile]')) openProfile();
});

// ---------- СЬОГОДНІ ----------
async function viewToday() {
  const m = main();
  const p = state.profile;
  // Увечері (з 18:00), якщо outfit на завтра вже обрано — одразу показуємо його
  if (!state.dayOffManual && new Date().getHours() >= 18 && !lateNight() && await db.get('diary', dayDate(1))) state.dayOff = 1;
  const off = state.dayOff;
  const dayMonth = new Date(Date.now() - DAY_SHIFT + off * 864e5).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' });
  const weekday = new Date(Date.now() - DAY_SHIFT + off * 864e5).toLocaleDateString('uk-UA', { weekday: 'long' });
  m.innerHTML = `<section class="hero" id="hero">
      <div class="hero-media" id="heroMedia"></div>
      <div class="top"><span class="brand"><span class="logo">FITLY</span><span class="tagline">AI personal stylist</span></span><button class="me-ava" data-act="profile" aria-label="Профіль"><span>${esc((p.name || 'Я')[0])}</span></button></div>
      <div class="hero-text"><div class="hero-title">${off ? 'Завтра' : 'Сьогодні'}</div>
        <div class="hero-sub">Твій outfit на ${esc(dayMonth)}<br><span>${esc(weekday)}${p.name ? ' · ' + esc(p.name) : ''}</span></div>
        <div class="hero-wx" id="wx">${loading('Погода…')}</div></div>
    </section>
    <div class="tip daytip" id="dayTip"><div class="ava"><img src="${maxFace()}" alt="Макс"></div><div><b>Макс:</b> <span class="sub">дивиться на погоду…</span></div></div>
    <div class="todayrow"><div class="seg" id="dayOff"><button data-off="0" class="${off === 0 ? 'on' : ''}">Сьогодні</button><button data-off="1" class="${off === 1 ? 'on' : ''}">Завтра</button></div>
      <button class="daysel" id="days" aria-label="Куди йдеш? Зараз: ${esc(dayLabel(state.dayType))}">${dayIcon(state.dayType)}<span>${esc(dayLabel(state.dayType))}</span></button></div>
    <div id="rate"></div>
    <div id="chal"></div>
    <div id="outfits"></div>
    <div class="stiles">
      <button class="stile" id="goDiary">${I.copy}<b>Щоденник</b><span>що вдягав</span></button>
      <button class="stile" id="goTrip">${I.bag}<b>Валіза</b><span>зібрати в поїздку</span></button>
      <button class="stile" id="goBuy">${I.spark}<b>Що купити</b><span>найпотрібніша річ</span></button>
      <button class="stile" id="goTry">${I.shirt}<b>Примірка</b><span>outfit на мені</span></button>
    </div>`;
  $('#goDiary').onclick = diarySheet;
  renderRate();
  kv.get('challenge').then((c) => {
    if (!c || c.until < today() || !$('#chal')) return;
    $('#chal').innerHTML = `<div class="card"><div class="between"><b>Челендж до ${esc(c.until.slice(5).split('-').reverse().join('.'))}</b><button class="btn sm" id="chalX">✕</button></div><div class="sub" style="margin-top:4px;color:var(--ink)">${esc(c.text)}</div></div>`;
    $('#chalX').onclick = async () => { await kv.set('challenge', null); $('#chal').innerHTML = ''; };
  });
  $('#goTrip').onclick = tripsSheet;

  $('#dayOff').onclick = (e) => {
    const b = e.target.closest('[data-off]');
    if (!b) return;
    state.dayOff = +b.dataset.off; state.outfitIdx = 0; state.showSugg = false; state.dayOffManual = true;
    viewToday();
  };
  $('#days').onclick = daySheet;
  $('#goBuy').onclick = () => nextBuySheet();
  $('#goTry').onclick = () => fittingSheet();
  avaTile();

  try {
    if (!state.weather || state.place?.name !== p.city) {
      state.place = await geocode(p.city || 'Львів');
      state.weather = await getWeather(state.place);
    }
    const w = state.weather;
    const d = off === 0 || lateNight();
    $('#wx').innerHTML = `<div class="wx-temp">${d ? `${w.now.temp > 0 ? '+' : ''}${w.now.temp}°` : `${w.tomorrow.min}…${w.tomorrow.max}°`}</div>
      <div class="wx-info"><b>${esc(d ? w.now.text : w.tomorrow.text)}</b><span>${esc(state.place.name)}${d ? ` · відчув. ${w.now.feels}°` : ''}</span>
      <span>${d ? `${w.today.min}°…${w.today.max}° · вітер ${w.now.wind} м/с` : `опади ${w.tomorrow.rain}%`}</span></div>`;
  } catch (e) {
    $('#wx').innerHTML = `<div class="sub">Погода недоступна: ${esc(e.message)}</div>`;
  }
  renderHero();
  renderOutfits();
  renderDayTip(off);
}

// Вікно «Куди йдеш?»: плитки з приводами
function daySheet() {
  const tiles = (list) => `<div class="dgrid">${list.map(([n]) => `<button class="dtile${n === state.dayType ? ' on' : ''}" data-d="${esc(n)}"${n === state.dayType ? ' aria-pressed="true"' : ''}>${dayIcon(n)}<span>${esc(dayLabel(n))}</span></button>`).join('')}</div>`;
  const more = DAY_GROUPS[2][1], open = more.some(([n]) => n === state.dayType);
  const s = sheet(`<div class="h" style="margin-top:0">Куди йдеш?</div>
    ${DAY_GROUPS.slice(0, 2).map(([g, list]) => `<div class="sub">${esc(g)}</div>${tiles(list)}`).join('')}
    ${open ? '' : '<button class="btn full" id="dMore">Ще: співбесіда, подорож, пляж…</button>'}<div id="dRest"${open ? '' : ' hidden'}><div class="sub">Ще</div>${tiles(more)}</div>`);
  if (!open) $('#dMore', s.el).onclick = (e) => { e.target.remove(); $('#dRest', s.el).hidden = false; $('#dRest', s.el).scrollIntoView({ behavior: 'smooth', block: 'end' }); };
  s.el.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => {
    const same = b.dataset.d === state.dayType;
    s.close();
    if (same) return;
    state.dayType = b.dataset.d; state.outfitIdx = 0; viewToday();
  }));
}

// Порада Макса на день — одне-два речення під погодою (раз на день для кожного типу дня, без синхронізації)
async function renderDayTip(off) {
  const box = $('#dayTip');
  if (!box) return;
  const w = state.weather;
  const say = (t) => { if ($('#dayTip') === box) box.lastElementChild.innerHTML = `<b>Макс:</b> ${esc(t)}`; };
  if (!w) return say('Погода зараз недоступна — підберу outfit за сезоном.');
  if (!ai.getKey()) return say('Додай ключ Claude API в Профілі — і я щодня підказуватиму, що вдягнути.');
  const day = off === 0 || lateNight() ? 'сьогодні' : 'завтра';
  const key = `hero_tip_${dayDate(off)}_${state.dayType}`;
  const cached = await kv.get(key);
  if (cached) return say(cached);
  const wx = off === 0 || lateNight()
    ? `зараз ${w.now.temp}°, відчувається ${w.now.feels}°, ${w.now.text}, вітер ${w.now.wind} м/с; за день ${w.today.min}…${w.today.max}°`
    : `${w.tomorrow.min}…${w.tomorrow.max}°, ${w.tomorrow.text}, опади ${w.tomorrow.rain}%`;
  try {
    const t = String(await ai.ask({
      system: ai.stylistSystem(state.profile, ai.wardrobeText(state.items)),
      content: `Погода ${day} у місті ${state.place?.name || state.profile.city}: ${wx}. Куди йду: ${state.dayType}. Пішки на вулиці ~${state.profile.walkMin || 15} хв.
Дай ОДНУ коротку пораду на ${day} (1-2 речення, до 160 символів): як одягнутись під цю погоду — шари, верхній одяг, взуття (врахуй помітки речей; про те, що мені жарко, не пиши). Без вступу й привітань, без списків.`,
      effort: 'low', maxTokens: 2000, model: ai.LITE,
    })).trim().replace(/^["«]|["»]$/g, '');
    if (t) { await kv.set(key, t); say(t); }
  } catch (e) { say('Не вийшло отримати пораду — підбери outfit кнопкою нижче.'); }
}

// ---------- Картинка вгорі головної: ти в обраному outfit або щоденний кадр під інтерфейс ----------
let heroList = null;
async function renderHero() {
  const box = $('#heroMedia');
  if (!box) return;
  // 1) Якщо обраний outfit уже «вдягнутий» на тебе — показуємо тебе
  const chosen = await db.get('diary', dayDate(state.dayOff));
  if (chosen) {
    const me = await kv.get(`look_chosen_${dayDate(state.dayOff)}_${chosen.ids.join('_')}`);
    if (me) { box.innerHTML = `<img class="hero-person" src="${me}" alt="Ти в outfit">`; box.parentElement.classList.add('with-person'); return; }
  }
  box.parentElement.classList.remove('with-person');
  // 2) Інакше — щоденне справжнє фото вулиць Львова (30 шт. з Wikimedia Commons, щодня наступне)
  const day = Math.floor((Date.now() - DAY_SHIFT) / 864e5);
  heroList ||= await fetch('hero/lviv/credits.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => []);
  if (!heroList.length) return;
  const ph = heroList[day % heroList.length];
  const who = (ph.author || '').replace(/\s+/g, ' ').slice(0, 40);
  if ($('#heroMedia') === box) box.innerHTML = `<img class="hero-bg" src="hero/lviv/${ph.file}" alt="${esc(ph.title)}" onerror="this.remove()"><a class="hero-credit" href="${esc(ph.source)}" target="_blank" rel="noopener">© ${esc(who)} · ${esc(ph.license)}</a>`;
}


// ---------- Обраний outfit: показ і зміни ----------
function renderChosen(box, chosen, off, forDate) {
  const items = chosen.ids.map(itemById).filter(Boolean);
  box.innerHTML = `<div class="card">
      <div class="between"><b>${off ? 'Твій outfit на завтра' : 'Твій outfit на сьогодні'}</b><span class="sub">${esc(chosen.dayType || '')}</span></div>
      ${chosen.title ? `<div style="font-weight:600;margin-top:6px">${esc(chosen.title)}</div>` : ''}
      <div class="outfit">${items.map((it) => `<button data-open="${it.id}" style="text-align:left"><img src="${it.img || NOPHOTO}" alt=""><div class="sub" style="font-size:11px;margin-top:3px">${esc(it.name)}</div></button>`).join('')}</div>
      <div id="lookBox"></div>
      <div class="btns"><button class="btn" id="editChosen">Змінити outfit</button><button class="btn" id="askChosen">Спитати Макса</button></div>
      <button class="btn sm full" style="margin-top:8px;border:0" id="moreSugg">Інші outfits від Макса →</button>${saveMineBtn()}${ownBtn()}</div>`;
  bindSaveMine(chosen.title, chosen.ids);
  box.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => itemSheet(itemById(b.dataset.open))));
  $('#editChosen').onclick = () => editChosen(chosen, off);
  $('#askChosen').onclick = () => openChatWith(`Глянь мій обраний outfit на ${off ? 'завтра' : 'сьогодні'}. Чи буде мені комфортно по погоді, чи все пасує одне до одного, що б ти додав чи змінив (аксесуари, парфум, чохол)?`);
  $('#moreSugg').onclick = () => { state.showSugg = true; renderOutfits(); };
  showLook(`look_chosen_${forDate}_${chosen.ids.join('_')}`, items, false);
}

function editChosen(chosen, off) {
  tweakOutfit({ ids: chosen.ids, title: chosen.title, off, dayType: chosen.dayType, actions: [{ label: 'Зберегти', pri: true, fn: async (ids) => {
    if (!chosen.planned) {
      for (const id of chosen.ids) if (!ids.includes(id)) { const it = itemById(id); if (it) await saveItem({ ...it, wears: Math.max(0, (it.wears || 1) - 1) }); }
      for (const id of ids) if (!chosen.ids.includes(id)) { const it = itemById(id); if (it) await saveItem({ ...it, wears: (it.wears || 0) + 1, lastWorn: today() }); }
    }
    await db.put('diary', { ...chosen, ids, title: chosen.ids.join() === ids.join() ? chosen.title : chosen.title ? chosen.title.replace(/ \(змінено\)$/, '') + ' (змінено)' : 'Мій outfit' });
    toast('Outfit оновлено — Макс бачить зміни'); renderOutfits();
  } }] });
}

// Змінити outfit (напр. джинси іншого кольору) і одразу спитати Макса, чи стало краще
function tweakOutfit({ ids: start, title, off, dayType, note = '', actions }) {
  const orig = [...start];
  let ids = [...start], res = null, resFor = '', run = null;
  const s = sheet(`<div class="h" style="margin-top:0">Змінити outfit</div><div class="sub">Заміни річ (напр. джинси іншого кольору), прибери чи додай — і Макс скаже, чи варто так робити</div><div id="ed"></div>
    <button class="btn sm" id="edAdd" style="margin-top:10px">+ Додати річ</button>
    <label class="f" for="edQ">Питання Максу (необов'язково)</label><input id="edQ" placeholder="Напр.: чи пасує до білих кросівок?">
    <button class="btn full" style="margin-top:10px" id="edAsk">Спитати Макса: так гарно?</button>
    <div id="edRes"></div>
    <div class="btns">${actions.map((a, k) => `<button class="btn${a.pri ? ' pri' : ''}" data-act="${k}">${esc(a.label)}</button>`).join('')}</div>`);
  const w = state.weather && (off && !lateNight() ? weatherTomorrow(state.weather, state.place) : weatherSummary(state.weather, state.place));
  const showRes = () => {
    const box = $('#edRes', s.el);
    if (!res) return (box.innerHTML = '');
    const stale = resFor !== ids.join();
    const cls = { 'Краще': 'ok', 'Теж добре': 'ok', 'Гірше': 'wr', 'Не варто': 'bd' }[res.verdict] || '';
    const fixOk = res.fix_ids.map(itemById).filter(Boolean);
    box.innerHTML = `<div class="card" style="margin-top:10px${stale ? ';opacity:.5' : ''}">
      <div class="row" style="gap:10px;align-items:center"><div class="ava" style="width:36px;height:36px;flex:none"><img src="${maxFace()}" alt="Макс"></div>
      <div><div class="verdict ${cls}">${esc(res.verdict)}</div><div class="sub">${orig.join() === resFor ? `${esc(res.score)}/10` : `було ${esc(res.before)}/10 → стало ${esc(res.score)}/10`}</div></div></div>
      <div style="margin-top:8px">${esc(res.text)}</div>
      ${res.fix ? `<div class="sub" style="margin-top:6px"><b>Порада:</b> ${esc(res.fix)}</div>` : ''}
      ${fixOk.length && res.fix_ids.join() !== resFor ? `<div class="outfit">${fixOk.map((it) => `<img src="${it.img || NOPHOTO}" alt="${esc(it.name)}" title="${esc(it.name)}">`).join('')}</div><button class="btn sm full" style="margin-top:6px" id="edFix">Зробити, як радить Макс</button>` : ''}
      ${stale ? '<div class="sub" style="margin-top:6px">Ти вже змінив outfit — спитай Макса ще раз</div>' : ''}</div>`;
    $('#edFix', box) && ($('#edFix', box).onclick = () => { ids = res.fix_ids.filter((x) => itemById(x)); draw(); });
  };
  const draw = () => {
    $('#ed', s.el).innerHTML = ids.map(itemById).filter(Boolean).map((it) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line);gap:10px">
      <img src="${it.img || NOPHOTO}" alt="" style="width:52px;height:52px;object-fit:contain;background:#fff;border-radius:10px;flex:none">
      <div style="flex:1;min-width:0"><div style="font-size:14px">${esc(it.name)}</div><div class="sub" style="font-size:12px">${esc(it.category)}</div></div>
      <button class="btn sm" data-swap="${it.id}">Замінити</button><button class="btn sm" data-rm="${it.id}" aria-label="Прибрати">✕</button></div>`).join('')
      || '<div class="sub" style="padding:12px 0">Outfit порожній — додай речі</div>';
    s.el.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { ids = ids.filter((x) => x !== b.dataset.rm); draw(); }));
    s.el.querySelectorAll('[data-swap]').forEach((b) => (b.onclick = () => pickItem(itemById(b.dataset.swap).category, ids, (nid) => { ids = ids.map((x) => (x === b.dataset.swap ? nid : x)); draw(); })));
    showRes();
  };
  draw();
  $('#edAdd', s.el).onclick = () => pickItem(null, ids, (nid) => { ids.push(nid); draw(); });
  $('#edAsk', s.el).onclick = async () => {
    if (!ids.length) return toast('Додай хоча б одну річ');
    const q = $('#edQ', s.el).value.trim();
    const btn = $('#edAsk', s.el);
    if (run) return run.abort();
    run = new AbortController();
    btn.textContent = 'Макс дивиться… (натисни, щоб зупинити)';
    const want = ids.join();
    try {
      res = await ai.checkOutfitEdit({ profile: state.profile, items: state.items, before: orig, after: [...ids], title, weather: w, dayType, note, question: q, signal: run.signal });
      res.fix_ids = (res.fix_ids || []).filter((x) => itemById(x));
      resFor = want;
      if (!document.body.contains(s.el)) return;
      showRes();
      $('#edRes', s.el).scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      if (document.body.contains(s.el) && e.message !== 'Зупинено') $('#edRes', s.el).innerHTML = `<div class="card" style="margin-top:10px">${errBox(e)}</div>`;
    } finally {
      run = null;
      btn.textContent = 'Спитати Макса: так гарно?';
    }
  };
  s.el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async () => {
    if (!ids.length) return toast('Додай хоча б одну річ');
    run?.abort();
    s.close();
    await actions[+b.dataset.act].fn([...ids]);
  }));
}

// Складаю outfit сам → Макс одразу каже, чи гарно, чи по погоді й чи пасує туди, куди йду
const ownBtn = (label = 'Скласти свій outfit') => `<button class="btn full" style="margin-top:8px" id="ownGo">${label}</button>`;
let ownRun = null; // { key, stop } — Макс дивиться; вікно можна закрити, відповідь збережеться
async function ownSheet() {
  const off = state.dayOff, dayType = state.dayType, forDate = dayDate(off);
  const key = `hero_own_${forDate}_${dayType}`; // чернетка лише на цьому пристрої
  const pool = state.items.filter((x) => x.category !== 'Доглядова косметика' && !x.inWash);
  if (!pool.length) return toast(state.items.length ? 'Усі речі зараз у пранні' : 'Спершу додай речі в гардероб');
  const saved = (await kv.get(key)) || {};
  let ids = (saved.ids || []).filter((x) => pool.some((p) => p.id === x)), res = saved.res || null, resFor = saved.resFor || '', err = null, cat = 'Усе';
  const keep = () => kv.set(key, { ids, res, resFor });
  const cats = ['Усе', ...ai.CATEGORIES.filter((c) => pool.some((x) => x.category === c))];
  const day = state.weather && (off && !lateNight() ? state.weather.tomorrow : state.weather.today);
  const s = sheet(`<div class="h" style="margin-top:0">Скласти свій outfit</div>
    <div class="sub">${off ? 'Завтра' : 'Сьогодні'} · ${esc(dayLabel(dayType))}${day ? ` · ${day.min}°…${day.max}°, ${esc(String(day.text).toLowerCase())}` : ''}</div>
    <div id="owPrev" class="boprev"></div><div id="owRes"></div>
    <div class="chips" id="owCats">${cats.map((c) => `<button class="chip ${c === cat ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div class="grid" id="owGrid"></div>
    <div class="bosave"><div class="btns" style="margin:0"><button class="btn" id="owWear">${off ? 'Обираю на завтра' : 'Вдягаю'}</button><button class="btn pri" id="owAsk"></button></div></div>`, () => { if (state.tab === 'today') renderOutfits(); });
  const alive = () => document.body.contains(s.el);
  const busy = () => ownRun?.key === key;
  const prev = () => {
    $('#owPrev', s.el).innerHTML = ids.length ? collage(ids) : '<div class="sub" style="padding:18px;text-align:center">Вибери речі нижче — вони з\'являться тут</div>';
    $('#owAsk', s.el).textContent = busy() ? 'Зупинити' : 'Спитати Макса';
  };
  const grid = () => { $('#owGrid', s.el).innerHTML = pool.filter((x) => cat === 'Усе' || x.category === cat).map((x) => `<button class="g ${ids.includes(x.id) ? 'picked' : ''}" data-pick="${x.id}" aria-pressed="${ids.includes(x.id)}"><img src="${x.img || NOPHOTO}" alt="" loading="lazy"><div class="cap">${esc(x.name)}</div></button>`).join(''); };
  const same = () => [...ids].sort().join();
  const save = async () => {
    const list = await myOutfits();
    if (list.some((m) => [...m.ids].sort().join() === same())) return toast('Такий уже є в «Моїх outfits»');
    await kv.set('myOutfits', [{ id: uid(), date: today(), title: `Мій outfit · ${dayLabel(dayType)}`, ids: [...ids] }, ...list]);
    toast('Збережено: Гардероб → Мої outfits');
  };
  const showRes = () => {
    const box = $('#owRes', s.el);
    $('#owPrev', s.el).classList.toggle('free', busy() || !!(err || (res && ids.length && resFor === same()))); // читаєш відповідь — картинка не закриває текст
    const tools = ids.length ? '<div class="btns"><button class="btn sm" id="ow3d">На мені у 3D</button><button class="btn sm" id="owSave">♡ Зберегти</button></div>' : '';
    if (busy()) box.innerHTML = `<div class="card" style="margin-top:10px">${loading('Макс дивиться на твій outfit…')}</div>${tools}`;
    else if (err) box.innerHTML = `<div class="card" style="margin-top:10px">${errBox(err)}</div>${tools}`;
    else if (!res || !ids.length) box.innerHTML = tools;
    else {
      const stale = resFor !== same(), fixOk = (res.fix_ids || []).map(itemById).filter((x) => x && !x.inWash);
      const cls = { 'Чудово': 'ok', 'Добре': 'ok', 'Треба підправити': 'wr', 'Не варто': 'bd' }[res.verdict] || '';
      const line = (name, mark, text, good) => `<div style="margin-top:10px"><b>${name}:</b> <span class="verdict sm ${good}">${esc(mark)}</span><div class="sub" style="margin-top:2px;color:var(--ink)">${esc(text)}</div></div>`;
      box.innerHTML = `<div class="card" style="margin-top:10px${stale ? ';opacity:.55' : ''}">
        <div class="row" style="gap:10px;align-items:center"><div class="ava" style="width:36px;height:36px;flex:none"><img src="${maxFace()}" alt="Макс"></div>
        <div><div class="verdict ${cls}">${esc(res.verdict)}</div><div class="sub">${esc(res.score)}/10</div></div></div>
        <div style="margin-top:10px"><b>Вигляд</b><div class="sub" style="margin-top:2px;color:var(--ink)">${esc(res.look)}</div></div>
        ${line('Погода', res.weather_mark, res.weather, res.weather_mark === 'Саме те' ? 'ok' : res.weather_mark === 'Погода невідома' ? '' : 'wr')}
        ${line(esc(dayLabel(dayType)), res.place_mark, res.place, { 'Пасує': 'ok', 'Можна': '', 'Не пасує': 'bd' }[res.place_mark] || '')}
        ${res.fix ? `<div style="margin-top:10px"><b>Порада:</b> ${esc(res.fix)}</div>` : ''}
        ${!stale && res.fix && fixOk.length && fixOk.map((x) => x.id).sort().join() !== resFor ? `<div class="outfit">${fixOk.map((it) => `<img src="${it.img || NOPHOTO}" alt="${esc(it.name)}" title="${esc(it.name)}">`).join('')}</div><button class="btn sm full" style="margin-top:6px" id="owFix">Зробити, як радить Макс</button>` : ''}
        ${stale ? '<div class="sub" style="margin-top:8px">Ти вже змінив outfit — спитай Макса ще раз</div>' : ''}</div>${tools}`;
      if ($('#owFix', box)) $('#owFix', box).onclick = () => { ids = fixOk.map((x) => x.id); keep(); prev(); grid(); showRes(); };
    }
    if ($('#owSave', box)) $('#owSave', box).onclick = save;
    if ($('#ow3d', box)) $('#ow3d', box).onclick = () => fittingSheet('3d', [...ids]);
  };
  const draw = () => { prev(); grid(); showRes(); };
  draw();
  $('#owGrid', s.el).onclick = (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const it = itemById(b.dataset.pick);
    if (ids.includes(it.id)) ids = ids.filter((x) => x !== it.id);
    else {
      const z = zoneOf(it); // двоє штанів чи дві пари взуття одразу не вдягнеш — нова річ замінює стару
      if (z === 'bottom' || z === 'shoes') ids = ids.filter((x) => zoneOf(itemById(x)) !== z);
      ids = [...ids, it.id];
    }
    err = null; keep(); prev(); showRes();
    s.el.querySelectorAll('#owGrid [data-pick]').forEach((x) => { const on = ids.includes(x.dataset.pick); x.classList.toggle('picked', on); x.setAttribute('aria-pressed', on); });
  };
  $('#owCats', s.el).onclick = (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    cat = b.dataset.c;
    s.el.querySelectorAll('#owCats .chip').forEach((x) => x.classList.toggle('on', x === b));
    grid();
  };
  const ask = async () => {
    const want = same(), list = [...ids], stop = new AbortController();
    ownRun = { key, stop }; err = null; prev(); showRes();
    s.el.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      if (!state.weather) try { state.place = await geocode(state.profile.city || 'Львів'); state.weather = await getWeather(state.place); } catch { /* без погоди */ }
      const w = state.weather && (off && !lateNight() ? weatherTomorrow(state.weather, state.place) : weatherSummary(state.weather, state.place));
      const r = await ai.checkOwnOutfit({ profile: state.profile, items: state.items, ids: list, weather: w, walkMin: state.profile.walkMin, note: ((await kv.get(`hero_note_${forDate}`)) || '').trim(),
        dayType: (off ? 'ЗАВТРА — ' : '') + dayType + (DAY_HINT[dayType] ? ` (${DAY_HINT[dayType]})` : ''), signal: stop.signal });
      res = r; resFor = want;
      await kv.set(key, { ids: alive() ? ids : ((await kv.get(key))?.ids || list), res, resFor });
      if (!alive()) toast('Макс оцінив твій outfit — відкрий «Скласти свій outfit»');
    } catch (e) { if (e.message !== 'Зупинено') err = e; }
    ownRun = null;
    if (alive()) { prev(); showRes(); }
  };
  $('#owAsk', s.el).onclick = () => {
    if (busy()) return ownRun.stop.abort();
    if (!ids.length) return toast('Вибери хоча б одну річ');
    if (ownRun) return toast('Макс ще дивиться на інший outfit — зачекай трохи');
    ask();
  };
  $('#owWear', s.el).onclick = async () => {
    if (!ids.length) return toast('Вибери хоча б одну річ');
    if (busy()) ownRun.stop.abort();
    await wearOutfit([...ids], 'Мій outfit', off, dayType);
    toast(off ? 'Outfit на завтра обрано — Макс його бачить' : 'Записав у щоденник. Гарного дня!');
    state.showSugg = false;
    s.close();
  };
}
document.addEventListener('click', (e) => { if (e.target.closest('#ownGo')) ownSheet(); });

// Записати outfit у щоденник. На завтра — лише план (носіння порахуємо, коли день настане); на сьогодні — одразу рахуємо
async function wearOutfit(ids, title, off, dayType) {
  const worn = await db.get('diary', dayDate(off));
  const counted = worn && !worn.planned;
  if (counted) for (const id of worn.ids) {
    const it = !ids.includes(id) && itemById(id);
    if (it) await saveItem({ ...it, wears: Math.max(0, (it.wears || 1) - 1) });
  }
  if (!off) for (const id of ids) {
    const it = !(counted && worn.ids.includes(id)) && itemById(id);
    if (it) await saveItem({ ...it, wears: (it.wears || 0) + 1, lastWorn: today() });
  }
  // Погода дня — щоб увечері оцінка («холодно», «жарко») мала сенс
  const w = state.weather && (off && !lateNight() ? state.weather.tomorrow : state.weather.today);
  await db.put('diary', { ...(worn || {}), date: dayDate(off), ids, title, dayType, planned: !!off, rate: '', rateNote: '', wx: w ? `${w.min}…${w.max}°, ${w.text}` : '' });
}

// Вибір речі з гардероба (для заміни — спершу речі того самого розділу)
function pickItem(category, exclude, onPick) {
  const pool = state.items.filter((x) => !exclude.includes(x.id) && !x.inWash);
  const sorted = category ? [...pool.filter((x) => x.category === category), ...pool.filter((x) => x.category !== category)] : pool;
  const s = sheet(`<div class="h" style="margin-top:0">${category ? 'Замінити на…' : 'Додати річ'}</div>
    <div class="grid">${sorted.map((x) => `<button class="g" data-pick="${x.id}"><img src="${x.img || NOPHOTO}" alt=""><div class="cap">${esc(x.name)}</div></button>`).join('')}</div>`);
  s.el.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { s.close(); onPick(b.dataset.pick); }));
}

// Стрілки ← → на клавіатурі перемикають outfits на екрані «Сьогодні»
let outfitKeys = null;
const fromMorning = new URLSearchParams(location.search).get('morning') === '1';
document.addEventListener('keydown', (e) => {
  if (state.tab !== 'today' || !outfitKeys || document.querySelector('.sheet-bg:not(.closing)')) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
  if (e.key === 'ArrowRight') outfitKeys(1);
  if (e.key === 'ArrowLeft') outfitKeys(-1);
});

// Підбір outfits іде окремо від екрана: можна перейти в іншу вкладку чи згорнути програму — не збивається
let gen = null;
async function generateOutfits({ off, dayType, forDate, note }) {
  if (gen) return;
  const key = `outfits_${forDate}_${dayType}`;
  const st = stopper();
  const me = gen = { key, st };
  let fail = null;
  try {
    const data = await job('outfits', { off, dayType, forDate, note }, async () => {
      if (!state.weather) try { state.place = await geocode(state.profile.city || 'Львів'); state.weather = await getWeather(state.place); } catch { /* без погоди */ }
      const diary = (await db.all('diary')).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);
      const recent = diary.map((d) => `${d.date}: ${d.ids.map((id) => itemById(id)?.name).filter(Boolean).join(', ')}`).join('; ');
      const chal = await kv.get('challenge');
      return ai.dailyOutfits({
        note, mine: await myOutfitsText(), feedback: await feedbackText(),
        withBag: false, // сумку поки не носить
        signal: st.signal,
        challenge: chal && chal.until >= today() ? chal.text : '',
        profile: state.profile, items: state.items,
        weather: state.weather ? (off && !lateNight() ? weatherTomorrow(state.weather, state.place) : weatherSummary(state.weather, state.place)) : 'невідома',
        dayType: (off ? 'ЗАВТРА — ' : '') + dayType + (DAY_HINT[dayType] ? ` (${DAY_HINT[dayType]})` : ''), walkMin: state.profile.walkMin, recent,
      });
    });
    data.note = note;
    await kv.set(key, data);
    state.outfitIdx = 0;
  } catch (e) { fail = e; }
  if (gen === me) gen = null;
  const here = state.tab === 'today' && dayDate(state.dayOff) === forDate && state.dayType === dayType;
  if (!fail) { if (here) renderOutfits(); else toast('Outfits готові — дивись «Сьогодні»'); return; }
  if (here && $('#outfits')) {
    $('#outfits').innerHTML = `${stoppedBox(fail)}<button class="btn full" style="margin-top:10px" id="gen2">${fail.message === 'Зупинено' ? 'Підібрати outfits' : 'Спробувати ще'}</button>`;
    $('#gen2').onclick = () => renderOutfits(true);
  } else if (fail.message !== 'Зупинено') toast(fail.message);
}

async function renderOutfits(force = false) {
  const box = $('#outfits');
  if (!box) return;
  if (!state.items.length) {
    box.innerHTML = `<div class="card empty">Гардероб поки порожній.<br>Сфотографуй кілька своїх речей, і Макс почне складати outfits.<br>
      <button class="btn pri" id="goadd">+ Додати першу річ</button></div>`;
    $('#goadd').onclick = () => addItemFlow();
    return;
  }
  const off = state.dayOff;
  const forDate = dayDate(off);
  const key = `outfits_${forDate}_${state.dayType}`;
  const noteKey = `hero_note_${forDate}`; // коментар на день
  let note = (await kv.get(noteKey)) || '';
  // Якщо outfit на цей день уже обрано — показуємо його (пропозиції Макса — по кнопці)
  let chosen = await db.get('diary', forDate);
  if (chosen?.planned && off === 0) {
    for (const id of chosen.ids) { const it = itemById(id); if (it) await saveItem({ ...it, wears: (it.wears || 0) + 1, lastWorn: today() }); }
    chosen = { ...chosen, planned: false };
    await db.put('diary', chosen);
  }
  if (chosen && !state.showSugg && !force) return renderChosen(box, chosen, off, forDate);
  if (gen?.key === key) {
    box.innerHTML = `<div class="card">${loading('Макс складає outfits…')}<div class="sub" style="text-align:center">Можна перейти в іншу вкладку чи згорнути програму — не зіб'ється</div>${gen.st.html}</div>`;
    gen.st.bind(box);
    return;
  }
  let data = force ? null : await kv.get(key);
  if (!data) {
    box.innerHTML = `${chosen ? '<button class="btn sm full" style="margin-top:12px" id="backChosen2">← Мій обраний outfit</button>' : ''}<div class="card"><label class="f" style="margin-top:0" for="dayNote">Що плануєш ${off ? 'завтра' : 'сьогодні'}? (необов'язково)</label>
      <textarea id="dayNote" placeholder="Напр.: багато ходитиму, десь 2 години; вітряно; хочу світлі джинси">${esc(note)}</textarea>
      <button class="btn pri full" style="margin-top:10px" id="gen">Підібрати 3 outfits</button>
      <div class="sub" style="margin-top:8px;text-align:center">Макс відштовхнеться від твого коментаря, погоди й типу дня</div>
      ${ownBtn()}</div>`;
    $('#dayNote').oninput = (e) => { note = e.target.value; kv.set(noteKey, note); };
    $('#backChosen2') && ($('#backChosen2').onclick = () => { state.showSugg = false; renderOutfits(); });
    $('#gen').onclick = () => { generateOutfits({ off, dayType: state.dayType, forDate, note: note.trim() }); renderOutfits(); };
    return;
  }
  const outs = data.outfits || [];
  const i = Math.min(state.outfitIdx, outs.length - 1);
  const o = outs[i];
  const imgs = (o?.item_ids || []).map(itemById).filter(Boolean);
  let worn = await db.get('diary', forDate);
  // Outfit, обраний учора «на завтра», настав сьогодні — рахуємо носіння
  if (worn?.planned && off === 0) {
    for (const id of worn.ids) { const it = itemById(id); if (it) await saveItem({ ...it, wears: (it.wears || 0) + 1, lastWorn: today() }); }
    worn = { ...worn, planned: false };
    await db.put('diary', worn);
  }
  const sameAsWorn = worn && worn.ids.join() === imgs.map((x) => x.id).join();
  box.innerHTML = `${chosen ? '<button class="btn sm full" style="margin-top:12px" id="backChosen">← Мій обраний outfit</button>' : ''}<div class="card" id="outCard" style="touch-action:pan-y">
      <div class="between"><b>Outfit ${i + 1} з ${outs.length}</b><span class="sub">${esc(o?.style || '')}</span></div>
      ${data.note ? `<div class="sub" style="margin-top:4px">Твій коментар: «${esc(data.note)}»</div>` : ''}
      <div style="font-weight:600;margin-top:6px">${esc(o?.title || '')}</div>
      <div class="outfit">${imgs.map((it) => `<img src="${it.img || NOPHOTO}" alt="${esc(it.name)}" title="${esc(it.name)}">`).join('')}</div>
      <div class="sub" style="margin-top:10px">${esc(o?.why || '')}</div>
      ${o?.extras ? `<div class="sub" style="margin-top:6px">+ ${esc(o.extras)}</div>` : ''}
      <div id="lookBox"></div>
      <div class="row" style="justify-content:center;gap:14px;margin-top:10px">
        <button class="btn sm" id="prevO" aria-label="Попередній" style="padding:4px 12px">‹</button>
        <div class="dots" style="margin:0">${outs.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
        <button class="btn sm" id="nextO" aria-label="Наступний" style="padding:4px 12px">›</button></div>
      <div class="btns"><button class="btn" id="next">Інший</button><button class="btn pri" id="wear">${sameAsWorn ? (off ? '✓ Обрано на завтра' : '✓ Вдягнуто сьогодні') : worn ? 'Поміняти на цей' : (off ? 'Обираю на завтра' : 'Вдягаю')}</button></div>
      ${worn && !sameAsWorn ? `<div class="sub" style="text-align:center;margin-top:6px">${off ? 'На завтра обрано' : 'Сьогодні в щоденнику'}: «${esc(worn.title || 'інший outfit')}»</div>` : ''}
      <button class="btn sm full" style="margin-top:8px" id="tweak">✎ Змінити річ і спитати Макса</button>
      <button class="btn sm full" style="margin-top:8px;border:0" id="regen">Змінити коментар / підібрати заново</button>${saveMineBtn()}
    </div>${ownBtn('Не те? Складу outfit сам')}
    ${data.tip ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt="Макс"></div><div><b>Макс:</b> ${esc(data.tip)}</div></div>` : ''}`;
  bindSaveMine(o?.title, imgs.map((x) => x.id));
  const go = (d) => { state.outfitIdx = (i + d + outs.length) % outs.length; renderOutfits(); };
  $('#next').onclick = () => go(1);
  $('#nextO').onclick = () => go(1);
  $('#prevO').onclick = () => go(-1);
  // Свайпи вліво/вправо на телефоні
  const card = $('#outCard');
  let x0 = null, y0 = null;
  card.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  card.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  });
  outfitKeys = (d) => go(d);
  // Сама примірка — лише раз на день, коли відкрив програму з ранкового сповіщення; при перегляді — тільки по кнопці
  const autoLook = i === 0 && !!getHfToken() && fromMorning && localStorage.getItem('fitly_auto_look') !== today();
  if (autoLook) localStorage.setItem('fitly_auto_look', today());
  showLook(`look_${key}_${i}`, imgs, autoLook);
  $('#regen').onclick = () => renderOutfits(true);
  $('#tweak').onclick = () => tweakOutfit({ ids: imgs.map((x) => x.id), title: o?.title, off, dayType: state.dayType, note: data.note || '', actions: [
    { label: '♡ У «Мої outfits»', fn: async (ids) => {
      const list = await myOutfits();
      if (list.some((m) => [...m.ids].sort().join() === [...ids].sort().join())) return toast('Такий уже є в «Моїх outfits»');
      await kv.set('myOutfits', [{ id: uid(), date: today(), title: (o?.title || 'Outfit') + (ids.join() === imgs.map((x) => x.id).join() ? '' : ' (мій варіант)'), ids, byMax: true }, ...list]);
      toast('Збережено: Гардероб → Мої outfits');
    } },
    { label: off ? 'Обираю на завтра' : 'Вдягаю цей', pri: true, fn: async (ids) => {
      const t = o?.title ? o.title + (ids.join() === imgs.map((x) => x.id).join() ? '' : ' (змінено)') : 'Мій outfit';
      await wearOutfit(ids, t, off, state.dayType);
      toast(off ? 'Outfit на завтра обрано — Макс його бачить' : 'Записав у щоденник. Гарного дня!');
      state.showSugg = false;
      renderOutfits();
    } },
  ] });
  $('#backChosen') && ($('#backChosen').onclick = () => { state.showSugg = false; renderOutfits(); });
  $('#wear').onclick = async () => {
    if (sameAsWorn) return toast(off ? 'Цей outfit уже обрано на завтра' : 'Цей outfit уже записаний на сьогодні');
    await wearOutfit(imgs.map((x) => x.id), o.title, off, state.dayType);
    toast(off ? (worn ? 'Поміняв outfit на завтра' : 'Outfit на завтра обрано — Макс його бачить') : worn ? 'Поміняв outfit у щоденнику' : 'Записав у щоденник. Гарного дня!');
    state.showSugg = false;
    renderOutfits();
  };

}

// ---------- Щоденник outfits ----------
async function diarySheet() {
  const s = sheet('<div class="h" style="margin-top:0">Щоденник outfits</div><div id="dy"></div>');
  const draw = async () => {
    const list = (await db.all('diary')).sort((a, b) => (a.date < b.date ? 1 : -1));
    const counts = {};
    list.forEach((d) => d.ids.forEach((id) => (counts[id] = (counts[id] || 0) + 1)));
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => [itemById(id), n]).filter(([x]) => x);
    $('#dy', s.el).innerHTML = !list.length
      ? '<div class="empty">Тут з\'являтимуться outfits, які ти вдягав. На екрані «Сьогодні» натисни «Вдягаю» — і день запишеться.</div>'
      : `${top.length ? `<div class="card"><b>Найчастіше носиш</b><div class="outfit">${top.map(([x, n]) => `<div><img src="${x.img || NOPHOTO}" alt=""><div class="sub" style="font-size:11px">${esc(x.name)} · ${n}×</div></div>`).join('')}</div></div>` : ''}
        ${list.map((d) => `<div class="card"><div class="between"><b>${esc(new Date(d.date).toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'long' }))}</b><span class="sub">${esc(d.dayType || '')}</span></div>
          <div class="sub" style="margin-top:2px">${esc(d.title || '')}</div>${d.rate && d.rate !== '—' ? `<div class="sub" style="margin-top:2px">Твоя оцінка: <b>${esc(d.rate)}</b>${d.rateNote ? ' — ' + esc(d.rateNote) : ''}</div>` : ''}
          <div class="outfit">${d.photo ? `<img src="${d.photo}" alt="" data-big="1" style="object-fit:cover">` : ''}${d.ids.map(itemById).filter(Boolean).map((x) => `<img src="${x.img || NOPHOTO}" alt="">`).join('')}</div>
          <button class="btn sm" style="margin-top:8px" data-photo="${d.date}">${I.cam} ${d.photo ? 'Змінити фото дня' : 'Додати фото дня'}</button></div>`).join('')}`;
    s.el.querySelectorAll('[data-big]').forEach((im) => (im.onclick = () => sheet(`<img class="preview" src="${im.src}" alt="" style="aspect-ratio:auto">`)));
    s.el.querySelectorAll('[data-photo]').forEach((b) => (b.onclick = async () => {
      const [f] = await pickFiles();
      if (!f) return;
      const e = list.find((x) => x.date === b.dataset.photo);
      await db.put('diary', { ...e, photo: await fileToJpeg(f, 1200, 0.88) });
      draw();
    }));
  };
  draw();
}

// ---------- Валіза ----------
async function tripsSheet(auto = null) {
  const trips = (await kv.get('trips')) || [];
  const d0 = today();
  const s = sheet(`<div class="h" style="margin-top:0">Зібрати валізу</div>
    <div class="card">
      <label class="f">Куди</label><input id="tCity" placeholder="Київ, Краків, Барселона…">
      <div class="row">${field('З', `<input id="tFrom" type="date" value="${d0}">`)}${field('По', `<input id="tTo" type="date" value="${d0}">`)}</div>
      <label class="f">Плани (необов'язково)</label><input id="tPurpose" placeholder="2 дні прогулянки, вечеря в ресторані, концерт">
      <label class="f">Багаж</label><select id="tBag"><option>Рюкзак</option><option>Ручна поклажа</option><option>Велика валіза</option></select>
      <button class="btn pri full" style="margin-top:12px" id="tGo">Зібрати</button>
    </div><div id="tRes"></div>
    ${trips.length ? `<div class="h2">Мої поїздки</div>${trips.map((t, i) => `<button class="card" style="width:100%;text-align:left" data-trip="${i}"><b>${esc(t.city)}</b><div class="sub">${esc(t.from)} — ${esc(t.to)}</div></button>`).join('')}` : ''}`);
  s.el.querySelectorAll('[data-trip]').forEach((b) => (b.onclick = () => showTrip(trips[+b.dataset.trip], +b.dataset.trip, $('#tRes', s.el))));
  $('#tGo', s.el).onclick = async () => {
    const city = $('#tCity', s.el).value.trim();
    const from = $('#tFrom', s.el).value, to = $('#tTo', s.el).value;
    if (!city) return toast('Напиши, куди їдеш');
    if (to < from) return toast('Дата «По» раніше за «З»');
    if (!state.items.length) return toast('Спершу додай речі в гардероб');
    const box = $('#tRes', s.el);
    const st = stopper();
    box.innerHTML = `<div class="card">${loading('Дивлюсь погоду й збираю валізу…')}${st.html}</div>`;
    st.bind(box);
    try {
      const place = await geocode(city);
      const forecast = await tripForecast(place, from, to).catch(() => null);
      const days = Math.round((new Date(to) - new Date(from)) / 864e5) + 1;
      const trip = { city: place.name, from, to, days, purpose: $('#tPurpose', s.el).value.trim(), bag: $('#tBag', s.el).value };
      const r = await job('trip', { city, from, to, purpose: trip.purpose, bag: trip.bag }, () => ai.packTrip({ signal: st.signal, profile: state.profile, items: state.items, trip, weather: forecast }));
      const saved = { ...trip, forecast, r, packed: [] };
      const all = [saved, ...((await kv.get('trips')) || [])].slice(0, 20);
      await kv.set('trips', all);
      showTrip(saved, 0, box);
    } catch (e) { box.innerHTML = `<div class="card">${errBox(e)}</div>`; }
  };
  if (auto) {
    [['tCity', auto.city], ['tFrom', auto.from], ['tTo', auto.to], ['tPurpose', auto.purpose], ['tBag', auto.bag]].forEach(([id, v]) => { if (v) $('#' + id, s.el).value = v; });
    $('#tGo', s.el).click();
  }
}

function showTrip(t, idx, box) {
  const r = t.r;
  const pack = (r.pack || []).map((p) => ({ ...p, it: itemById(p.id) })).filter((p) => p.it);
  box.innerHTML = `<div class="card"><div class="between"><b>${esc(t.city)} · ${t.days} дн.</b><span class="sub" id="pc"></span></div>
      ${t.forecast ? `<div class="sub" style="margin-top:4px">${esc(t.forecast)}</div>` : '<div class="sub" style="margin-top:4px">Точного прогнозу ще немає — Макс зібрав за типовою погодою.</div>'}</div>
    <div class="card"><b>Що взяти</b>${pack.map((p) => `<label class="row" style="padding:8px 0;border-bottom:1px solid var(--line);gap:10px">
      <input type="checkbox" data-pk="${p.id}" ${t.packed?.includes(p.id) ? 'checked' : ''} style="width:22px;height:22px;flex:none">
      <img src="${p.it.img || NOPHOTO}" alt="" style="width:44px;height:44px;object-fit:contain;background:#fff;border-radius:8px">
      <div><div style="font-size:14px">${esc(p.it.name)}</div><div class="sub" style="font-size:12px">${esc(p.why)}</div></div></label>`).join('')}</div>
    ${(r.days || []).map((d) => `<div class="card"><b>${esc(d.day)}</b> <span class="sub">${esc(d.title)}</span>
      <div class="outfit">${(d.item_ids || []).map(itemById).filter(Boolean).map((x) => `<img src="${x.img || NOPHOTO}" alt="">`).join('')}</div></div>`).join('')}
    ${(r.missing || []).length ? `<div class="card"><b>Бракує в гардеробі</b>${r.missing.map((x) => `<div class="sub" style="color:var(--ink);margin-top:4px">• ${esc(x)}</div>`).join('')}</div>` : ''}
    ${r.tips ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(r.tips)}</div></div>` : ''}`;
  const count = () => { $('#pc', box).textContent = `зібрано ${t.packed.length} з ${pack.length}`; };
  t.packed = t.packed || [];
  count();
  box.querySelectorAll('[data-pk]').forEach((c) => (c.onchange = async () => {
    t.packed = c.checked ? [...new Set([...t.packed, c.dataset.pk])] : t.packed.filter((x) => x !== c.dataset.pk);
    count();
    const all = (await kv.get('trips')) || [];
    all[idx] = t;
    await kv.set('trips', all);
  }));
  box.scrollIntoView({ behavior: 'smooth' });
}

// ---------- Outfit на мені (примірка всього outfit) ----------
const TOP_ORDER = ['Куртки і пальта', 'Светри і худі', 'Сорочки', 'Футболки', 'Термобілизна'];
function lookParts(items) {
  const top = TOP_ORDER.map((c) => items.find((x) => x.category === c)).find(Boolean)
    || items.find((x) => x.category === 'Спорт' && !/штан|брюк|джогер/i.test(x.name));
  const bottom = items.find((x) => x.category === 'Штани і джинси' || x.category === 'Шорти')
    || items.find((x) => x.category === 'Спорт' && /штан|брюк|джогер/i.test(x.name));
  return { top, bottom };
}
let lookBusy = false;
async function showLook(cacheKey, items, auto) {
  const box = $('#lookBox');
  if (!box) return;
  const cached = await kv.get(cacheKey);
  const person = await kv.get('tryonPhoto');
  const { top, bottom } = lookParts(items);
  if (cached) {
    if (cacheKey.startsWith('look_chosen_')) renderHero();
    box.innerHTML = `<img class="preview" src="${cached}" alt="" style="aspect-ratio:3/4;object-fit:cover;margin-top:10px" data-big="1">`;
    $('[data-big]', box).onclick = (e) => sheet(`<img class="preview" src="${e.target.src}" alt="" style="aspect-ratio:auto">`);
    return;
  }
  if (!top && !bottom) return;
  box.innerHTML = `<button class="btn full" style="margin-top:10px" id="lookGo">Показати цей outfit на мені</button>`;
  const run = async () => {
    if (lookBusy) return;
    let me = person;
    if (!me) {
      const [f] = await pickFiles();
      if (!f) return;
      me = await fileToJpeg(f, 1400, 0.92);
      await kv.set('tryonPhoto', me);
    }
    lookBusy = true;
    const status = (t) => { if ($('#lookBox')) $('#lookBox').innerHTML = `<div class="card" style="margin-top:10px">${loading(t)}</div>`; };
    let img = me, note = '';
    try {
      if (top) img = await tryOn(img, top.img, top.name, status);
      if (bottom) {
        try { img = await tryOnLower(img, bottom.img, status); }
        catch (e) { note = 'Штани не вдалося приміряти: ' + e.message; }
      }
      if (img !== me) { await kv.set(cacheKey, img); if (cacheKey.startsWith('look_chosen_')) renderHero(); }
      if ($('#lookBox')) {
        $('#lookBox').innerHTML = `<img class="preview" src="${img}" alt="" style="aspect-ratio:3/4;object-fit:cover;margin-top:10px">
          ${note ? `<div class="sub" style="margin-top:6px">${esc(note)}</div>` : ''}<div class="sub" style="margin-top:4px">Приблизний вигляд: колір і фасон — так, точна посадка й довжина — ні.</div>`;
      }
    } catch (e) {
      if ($('#lookBox')) { $('#lookBox').innerHTML = errBox(e); }
    } finally { lookBusy = false; }
  };
  $('#lookGo').onclick = run;
  if (auto && person) run();
}

// ---------- ГАРДЕРОБ ----------
const wardSeg = () => `<div class="seg" id="wardSeg" style="margin:10px 0"><button data-w="items" class="${state.wardTab !== 'outfits' ? 'on' : ''}">Речі</button><button data-w="outfits" class="${state.wardTab === 'outfits' ? 'on' : ''}">Мої outfits</button></div>`;
function bindWardSeg() {
  $('#wardSeg').onclick = (e) => { const b = e.target.closest('[data-w]'); if (b) { state.wardTab = b.dataset.w; viewWardrobe(); } };
}

// ---------- Мої outfits (складаю сам) ----------
const myOutfits = async () => (await kv.get('myOutfits')) || [];
async function myOutfitsText() {
  return (await myOutfits()).slice(0, 20).map((o) => { const its = o.ids.map(itemById).filter(Boolean); return its.length ? `«${o.title}»: ${its.map((x) => `${x.name} (id ${x.id}${x.inWash ? ', у пранні' : ''})`).join(', ')}` : ''; }).filter(Boolean).join('; ');
}
// Outfit від Макса → у «Мої outfits» однією кнопкою
const saveMineBtn = () => '<button class="btn sm full" style="margin-top:8px" id="saveMine">♡ Зберегти в «Мої outfits»</button>';
async function bindSaveMine(title, ids) {
  const b = $('#saveMine');
  if (!b) return;
  const same = (o) => [...o.ids].sort().join() === [...ids].sort().join();
  const done = () => { b.textContent = '✓ Є в «Моїх outfits»'; b.disabled = true; };
  b.onclick = async () => {
    const list = await myOutfits();
    if (!ids.length || list.some(same)) return done();
    await kv.set('myOutfits', [{ id: uid(), date: today(), title: title || `Outfit ${list.length + 1}`, ids: [...ids], byMax: true }, ...list]);
    done();
    toast('Збережено: Гардероб → Мої outfits');
  };
  if ((await myOutfits()).some(same)) done();
}

// ---------- Оцінка outfit увечері ----------
const RATES = ['Супер', 'Холодно', 'Жарко', 'Незручно / натирало', 'Не сподобався вигляд'];
async function renderRate() {
  const box = $('#rate');
  if (!box) return;
  // Увечері питаємо про сьогодні; якщо не встиг — наступного дня про вчора
  let d = null, when = '';
  if (new Date().getHours() >= 18 || lateNight()) { d = await db.get('diary', dayDate(0)); when = 'сьогодні'; }
  if (!d || d.planned || d.rate) { d = await db.get('diary', dayDate(-1)); when = 'вчора'; }
  if (!d || d.rate || !d.ids.some(itemById)) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card"><div class="between"><b>Як тобі було ${when} в outfit?</b><button class="btn sm" id="rateX" aria-label="Не питати">✕</button></div>
    ${d.title ? `<div class="sub" style="margin-top:2px">${esc(d.title)}</div>` : ''}
    <div class="chips" style="flex-wrap:wrap;margin-bottom:0">${RATES.map((r) => `<button class="chip" data-r="${esc(r)}">${esc(r)}</button>`).join('')}</div></div>`;
  const put = async (x) => db.put('diary', { ...(await db.get('diary', d.date)), ...x });
  $('#rateX').onclick = async () => { await put({ rate: '—' }); renderRate(); };
  box.querySelectorAll('[data-r]').forEach((b) => (b.onclick = async () => {
    const rate = b.dataset.r;
    await put({ rate });
    toast('Макс це врахує в наступних outfits');
    if (rate === 'Супер') return renderRate();
    box.innerHTML = `<div class="card"><label class="f" style="margin-top:0" for="rateNote">${esc(rate)} — що саме? (необов'язково)</label>
      <div class="row"><input id="rateNote" placeholder="Напр.: кросівки натирали п'яту" style="flex:1"><button class="btn pri" id="rateOk">Готово</button></div></div>`;
    $('#rateOk').onclick = async () => { const n = $('#rateNote').value.trim(); if (n) await put({ rateNote: n }); box.innerHTML = ''; };
  }));
}
async function feedbackText() {
  return (await db.all('diary')).filter((d) => d.rate && d.rate !== '—').sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 14)
    .map((d) => `${d.date}${d.wx ? ` (${d.wx})` : ''}: ${d.ids.map((id) => itemById(id)?.name).filter(Boolean).join(', ')} → ${d.rate}${d.rateNote ? ` — ${d.rateNote}` : ''}`).join('; ');
}

// Розкладка як на людині: верх → штани → взуття, збоку — аксесуари й парфуми
function zoneOf(it) {
  if (TOP_ORDER.includes(it.category)) return 'top';
  if (it.category === 'Штани і джинси' || it.category === 'Шорти') return 'bottom';
  if (it.category === 'Кросівки' || it.category === 'Взуття') return 'shoes';
  if (it.category === 'Спорт') return /штан|брюк|джогер|шорт|легінс|тайтс/i.test(it.name) ? 'bottom' : /кросів|бутс|кед/i.test(it.name) ? 'shoes' : 'top';
  return 'side';
}
function collage(ids) {
  const its = ids.map(itemById).filter(Boolean);
  const z = (n) => its.filter((x) => zoneOf(x) === n);
  const tops = z('top').sort((a, b) => TOP_ORDER.indexOf(a.category) - TOP_ORDER.indexOf(b.category));
  const pic = (x) => `<img src="${x.img || NOPHOTO}" alt="${esc(x.name)}">`;
  const row = (cls, list) => (list.length ? `<div class="cl-${cls}">${list.map(pic).join('')}</div>` : '');
  const side = z('side');
  return `<div class="collage">${its.length ? `<div class="cl-main">${row('top', tops)}${row('bottom', z('bottom'))}${row('shoes', z('shoes'))}</div>${side.length ? `<div class="cl-side">${side.slice(0, 5).map(pic).join('')}${side.length > 5 ? `<span>+${side.length - 5}</span>` : ''}</div>` : ''}` : '<div class="cl-empty">Вибирай речі нижче — outfit збереться тут</div>'}</div>`;
}

async function viewMyOutfits() {
  const m = main();
  const list = await myOutfits();
  if (state.tab !== 'wardrobe' || state.wardTab !== 'outfits') return;
  m.innerHTML = `${header('', '')}
    <div class="between"><div><div class="h">Гардероб</div><div class="sub">Outfits, які ти склав сам: ${list.length}</div></div>
    <button class="btn pri sm" id="newOut">+ Створити outfit</button></div>${wardSeg()}
    ${list.length ? `<div class="outgrid">${list.map((o) => `<button class="outcard" data-o="${o.id}">${collage(o.ids)}<b>${esc(o.title)}</b><span>${o.ids.filter(itemById).length} речей${o.ids.some((id) => itemById(id)?.inWash) ? ' · щось у пранні' : ''}</span></button>`).join('')}</div>`
      : `<div class="card empty">Тут будуть outfits, які ти складеш сам зі своїх речей.<br><button class="btn pri" id="newOut2">Створити outfit</button></div>`}`;
  bindWardSeg();
  $('#newOut').onclick = () => buildOutfit();
  $('#newOut2') && ($('#newOut2').onclick = () => buildOutfit());
  m.querySelectorAll('[data-o]').forEach((b) => (b.onclick = () => myOutfitSheet(b.dataset.o)));
}

function buildOutfit(old) {
  const pool = state.items.filter((x) => x.category !== 'Доглядова косметика');
  if (!pool.length) return toast('Спершу додай речі в гардероб');
  let ids = (old?.ids || []).filter(itemById);
  let cat = 'Усе';
  const cats = ['Усе', ...ai.CATEGORIES.filter((c) => pool.some((x) => x.category === c))];
  const s = sheet(`<div class="h" style="margin-top:0">${old ? 'Змінити outfit' : 'Новий outfit'}</div>
    <div id="boPrev" class="boprev"></div>
    <input id="boName" placeholder="Назва, напр. «Універ, тепла осінь»" value="${esc(old?.title || '')}">
    <div class="chips" id="boCats">${cats.map((c) => `<button class="chip ${c === cat ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div class="grid" id="boGrid"></div>
    <div class="bosave"><button class="btn pri full" id="boSave"></button></div>`);
  const prev = () => { $('#boPrev', s.el).innerHTML = collage(ids); $('#boSave', s.el).textContent = ids.length ? `Зберегти outfit (${ids.length})` : 'Вибери речі'; };
  const grid = () => {
    $('#boGrid', s.el).innerHTML = pool.filter((x) => cat === 'Усе' || x.category === cat).map((x) => `<button class="g ${ids.includes(x.id) ? 'picked' : ''}" data-pick="${x.id}">${x.inWash ? '<span class="badge">прання</span>' : ''}<img src="${x.img || NOPHOTO}" alt="" loading="lazy"><div class="cap">${esc(x.name)}</div></button>`).join('');
  };
  prev(); grid();
  $('#boGrid', s.el).onclick = (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const id = b.dataset.pick;
    ids = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    b.classList.toggle('picked', ids.includes(id));
    prev();
  };
  $('#boCats', s.el).onclick = (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    cat = b.dataset.c;
    s.el.querySelectorAll('#boCats .chip').forEach((x) => x.classList.toggle('on', x === b));
    grid();
  };
  $('#boSave', s.el).onclick = async () => {
    if (!ids.length) return toast('Вибери хоча б одну річ');
    const list = await myOutfits();
    const title = $('#boName', s.el).value.trim() || old?.title || `Outfit ${list.length + 1}`;
    if (old) await kv.set('myOutfits', list.map((o) => (o.id === old.id ? { ...o, title, ids } : o)));
    else await kv.set('myOutfits', [{ id: uid(), date: today(), title, ids }, ...list]);
    s.close();
    toast('Outfit збережено');
    viewMyOutfits();
  };
}

async function myOutfitSheet(id) {
  const o = (await myOutfits()).find((x) => x.id === id);
  if (!o) return;
  const items = o.ids.map(itemById).filter(Boolean);
  const order = ['top', 'bottom', 'shoes', 'side'];
  const s = sheet(`<div class="h" style="margin-top:0">${esc(o.title)}</div>
    <div class="bigcollage">${collage(o.ids)}</div>
    <div class="btns"><button class="btn pri" id="moToday">Вдягаю сьогодні</button><button class="btn" id="moTom">На завтра</button></div>
    <div id="lookBox"></div>
    <div style="margin-top:12px">${[...items].sort((a, b) => order.indexOf(zoneOf(a)) - order.indexOf(zoneOf(b))).map((it) => `<button class="row" data-open="${it.id}" style="width:100%;text-align:left;gap:12px;padding:8px 0;border-bottom:1px solid var(--line)">
      <img src="${it.img || NOPHOTO}" alt="" style="width:56px;height:56px;object-fit:contain;background:#fff;border-radius:10px;flex:none">
      <div style="flex:1;min-width:0"><div style="font-size:14px">${esc(it.name)}</div><div class="sub" style="font-size:12px">${esc(it.category)}${it.inWash ? ' · у пранні' : ''}</div></div></button>`).join('')}</div>
    <div class="btns"><button class="btn" id="moEdit">Змінити</button><button class="btn" id="moAsk">Спитати Макса</button></div>
    <button class="btn danger full" style="margin-top:8px" id="moDel">Видалити outfit</button>`);
  s.el.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => { s.close(); itemSheet(itemById(b.dataset.open)); }));
  const wear = async (off) => {
    if (!items.length) return toast('У цьому outfit не лишилось речей');
    const cur = await db.get('diary', dayDate(off));
    if (cur && cur.ids.join() !== items.map((x) => x.id).join() && !confirm(`На ${off ? 'завтра' : 'сьогодні'} вже обрано «${cur.title || 'інший outfit'}». Поміняти на цей?`)) return;
    await wearOutfit(items.map((x) => x.id), o.title, off, cur?.dayType || state.dayType);
    s.close();
    toast(off ? 'Outfit на завтра обрано' : 'Записав у щоденник. Гарного дня!');
  };
  $('#moToday', s.el).onclick = () => wear(0);
  $('#moTom', s.el).onclick = () => wear(1);
  $('#moEdit', s.el).onclick = () => { s.close(); buildOutfit(o); };
  $('#moAsk', s.el).onclick = () => { s.close(); openChatWith(`Глянь outfit, який я склав сам, — «${o.title}»: ${items.map((x) => `${x.name} (id ${x.id})`).join(', ')}. Чи все пасує, куди й у яку погоду його вдягати, що б ти додав чи замінив?`); };
  $('#moDel', s.el).onclick = async () => {
    if (!confirm(`Видалити outfit «${o.title}»? Самі речі залишаться в гардеробі.`)) return;
    await kv.set('myOutfits', (await myOutfits()).filter((x) => x.id !== id));
    s.close();
    viewMyOutfits();
  };
  if (items.length) showLook(`look_my_${items.map((x) => x.id).join('_')}`, items, false);
}

function viewWardrobe() {
  if (state.wardTab === 'outfits') return viewMyOutfits();
  const m = main();
  const items = state.items;
  const wash = items.filter((i) => i.inWash).length;
  const cats = ['Усе', ...ai.CATEGORIES.filter((c) => items.some((i) => i.category === c))];
  if (!cats.includes(state.filter)) state.filter = 'Усе';
  const perfView = state.filter === 'Парфуми';
  let shown = state.filter === 'Усе' ? items : items.filter((i) => i.category === state.filter);
  if (perfView) shown = shown.filter((i) => !!i.sample === (state.perfTab === 'samples'));
  m.innerHTML = `${header('', '')}
    <div class="between"><div><div class="h">Гардероб</div><div class="sub">${items.length} речей${wash ? ` · ${wash} у пранні` : ''}</div></div>
    <button class="btn pri sm" id="add">+ Додати</button></div>${wardSeg()}
    <div class="chips" id="cats">${cats.map((c) => `<button class="chip ${c === state.filter ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}${c !== 'Усе' ? ` ${items.filter((i) => i.category === c).length}` : ''}</button>`).join('')}</div>
    ${perfView ? `<div class="seg" id="perfSeg" style="margin-bottom:8px"><button data-p="bottles" class="${state.perfTab !== 'samples' ? 'on' : ''}">Флакони · ${items.filter((i) => i.category === 'Парфуми' && !i.sample).length}</button><button data-p="samples" class="${state.perfTab === 'samples' ? 'on' : ''}">Пробники · ${sampleCount()}</button></div>
      ${state.perfTab === 'samples' ? `<div class="btns" style="margin:0 0 8px"><button class="btn sm" id="addSmp">+ Додати пробник</button>${sampleCount() >= 2 ? '<button class="btn sm pri" id="cmpSmp">Який обрати?</button>' : ''}</div>${!shown.length ? '<div class="card empty" style="margin-top:0">Тут будуть пробники, які тестуєш. Став оцінку й записуй тести — Макс допоможе вибрати аромат на флакон.</div>' : ''}` : ''}` : ''}
    ${items.length ? `<div class="grid">${shown.map((it) => `<button class="g" data-id="${it.id}">
        ${it.inWash ? '<span class="badge">прання</span>' : ''}${it.setId ? '<span class="badge set">комплект</span>' : ''}${it.sample ? `<span class="badge set">пробник${it.sampleRate ? ' ★' + it.sampleRate : ''}</span>` : ''}${it.loved ? '<span class="love-dot">♥</span>' : ''}<img src="${it.img || NOPHOTO}" alt="" loading="lazy">
        <div class="cap">${esc(it.name)}${it.wears ? ` · ${it.wears}×` : ''}</div></button>`).join('')}</div>`
      : `<div class="card empty">Тут будуть твої речі на білому фоні, розкладені по розділах.<br>
        <button class="btn pri" id="add2">Сфотографувати річ</button></div>`}
    ${items.some((i) => kindOf(i.category) === 'care') || state.filter === 'Доглядова косметика' ? `<div class="card"><div class="between"><div><b>Мій догляд</b><div class="sub" style="font-size:12.5px">Що з косметики потрібно, як користуватись і що купити</div></div><button class="btn sm" id="careAn">Аналіз Макса</button></div></div>` : ''}
    ${state.filter !== 'Усе' && state.filter !== 'Доглядова косметика' && shown.length ? `<div class="card"><div class="between"><div><b>Ревізія: ${esc(state.filter)}</b><div class="sub" style="font-size:12.5px">Лише цей відділ: що докупити, що зайве, що замінити</div></div><button class="btn sm pri" id="auditCat">Зробити ревізію</button></div></div>` : ''}
    ${items.length >= 5 ? `<div class="card"><div class="between"><b>Ревізія всього гардероба</b><button class="btn sm" id="audit">Запитати Макса</button></div>
      <div class="sub" style="margin-top:6px">Чого бракує, що давно не носив, що прибрати на сезон</div></div>
      <div class="card"><div class="between"><b>Чого бракує для стилю</b><button class="btn sm" id="gapW">Вибрати стиль</button></div>
      <div class="sub" style="margin-top:6px">Напр. old money: що вже пасує, чого не вистачає саме для нього</div></div>` : ''}`;
  bindWardSeg();
  $('#perfSeg') && ($('#perfSeg').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { state.perfTab = b.dataset.p; viewWardrobe(); } });
  $('#addSmp') && ($('#addSmp').onclick = () => addSampleFlow());
  $('#cmpSmp') && ($('#cmpSmp').onclick = () => compareSamples());
  $('#add').onclick = () => addItemFlow();
  $('#add2') && ($('#add2').onclick = () => addItemFlow());
  $('#careAn') && ($('#careAn').onclick = () => careSheet());
  // Рядок розділів не стрибає на початок: зберігаємо прокрутку й показуємо вибраний розділ
  const catRow = $('#cats');
  catRow.scrollLeft = state.catsScroll || 0;
  const on = catRow.querySelector('.on');
  if (on && (on.offsetLeft < catRow.scrollLeft || on.offsetLeft + on.offsetWidth > catRow.scrollLeft + catRow.clientWidth)) {
    catRow.scrollLeft = on.offsetLeft - (catRow.clientWidth - on.offsetWidth) / 2;
  }
  catRow.onscroll = () => { state.catsScroll = catRow.scrollLeft; };
  catRow.onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) { state.catsScroll = catRow.scrollLeft; state.filter = b.dataset.c; viewWardrobe(); } };
  m.querySelectorAll('.g').forEach((b) => (b.onclick = () => itemSheet(itemById(b.dataset.id))));
  $('#auditCat') && ($('#auditCat').onclick = () => {
    const cat = state.filter;
    const list = state.items.filter((i) => i.category === cat);
    const days = (i) => (i.lastWorn ? Math.round((Date.now() - new Date(i.lastWorn)) / 864e5) : null);
    const lines = list.map((i) => `${i.loved ? '♥ ' : ''}${i.name} (id ${i.id}; вдягав ${i.wears || 0}×${days(i) !== null ? `, востаннє ${days(i)} дн. тому` : ', ще не вдягав'}${i.inWash ? ', у пранні' : ''})`).join('; ');
    openChatWith(`Зроби ревізію ТІЛЬКИ відділу «${cat}» мого гардероба (${list.length} шт.): ${lines}.
1) Що в цьому відділі добре і що з чим я найкраще ношу. 2) Чого саме в цьому відділі бракує під мій стиль, сезони й інші речі гардероба — 2-4 конкретні речі (колір, крій/посадка, тканина) з посиланнями, де є мій розмір і довжина. 3) Що тут зайве — дублі, зношене, не сидить, давно не ношу — і що з цим зробити (носити інакше, віддати, продати); речі з ♥ не чіпай. 4) Чи все правильно зберігаю й доглядаю. Коротко, по пунктах.`);
  });
  $('#gapW') && ($('#gapW').onclick = () => styleGapSheet());
  $('#audit') && ($('#audit').onclick = () => {
    const stale = state.items.filter((i) => !i.lastWorn || (Date.now() - new Date(i.lastWorn)) / 864e5 > 60).map((i) => i.name);
    openChatWith(`Зроби ревізію мого гардероба: чого бракує (які 3-5 речей дадуть найбільше нових outfits), що варто продати/віддати, що прибрати чи дістати під цей сезон. Давно не вдягав (60+ днів або ніколи): ${stale.join(', ') || 'нема'}.`);
  });
}

// ---------- Сезони, утеплення, щільність ----------
const SEASONS = ['Зима', 'Весна', 'Літо', 'Осінь'];
const INSULATION = ['Без утеплення', 'На байці / флісі', 'Утеплена (синтепон, пух)', 'На хутрі'];
const DENSITY = ['Тонка, легка (може просвічувати)', 'Середня', 'Щільна, груба'];
const LENGTHS = ['Коротка / укорочена', 'Середня (звичайна)', 'Довга / подовжена'];
const WARMTH = { 1: 'дуже легка', 2: 'легка', 3: 'середня', 4: 'тепла', 5: 'дуже тепла' };
// Старі речі мали один «сезон» — переводимо в список
function seasonsOf(d) {
  if (Array.isArray(d.seasons) && d.seasons.length) return d.seasons;
  return { 'всесезон': SEASONS, 'літо': ['Літо'], 'зима': ['Зима'], 'весна-осінь': ['Весна', 'Осінь'] }[d.season] || [];
}
function readSeasons(el) {
  const seasons = [...el.querySelectorAll('[data-season].on')].map((b) => b.dataset.season);
  return { seasons, season: seasons.length === 4 ? 'всесезон' : seasons.join(', ').toLowerCase() };
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-season]'); if (b) b.classList.toggle('on'); });

// Тип речі визначає, які поля показувати
const ACC_TYPES = ['Телефон / чохол', 'Навушники / чохол', 'Годинник', 'Ланцюжок / прикраса', 'Браслет', 'Каблучка', 'Кепка / шапка', 'Окуляри', 'Ремінь', 'Сумка / рюкзак', 'Шарф / рукавиці', 'Інше'];
const PERF_TIME = ['Будь-коли', 'День', 'Вечір'];
// Стилі речі (можна кілька) — якщо Макс не вгадав, обираєш сам
// Вимоги до покупок — швидкі кнопки в «Шукати онлайн» (зберігаються в профілі, Макс враховує в усіх пошуках)
const SHOP_REQS = ['Штани лягають на взуття (stacking)', 'Довжина L34 і більше / Tall', 'Висока посадка', 'Широкі / baggy', 'Щільний денім', 'Без рваних колін',
  'Натуральні тканини', 'Обтягує по фігурі (футболки, светри)', 'Устілка підходить під мою стопу', 'Без великих логотипів', 'Можна вживане (OLX, Vinted)'];
const STYLES = ['Old money', 'Casual', 'Streetwear', 'Спорт / athleisure', 'Класика', 'Smart casual', 'Мінімалізм', 'Quiet luxury', 'Преппі',
  'Скейт', 'Workwear', 'Techwear', 'Gorpcore / outdoor', 'Мілітарі', 'Вінтаж / ретро', 'Y2K', 'Гранж', 'Рок', 'Скандинавський', 'Бізнес / офіс', 'Вечірній', 'Пляжний / курортний'];
// Помітки: коли річ МОЖНА / НЕ МОЖНА пропонувати
const USE_TAGS = ['Тільки суха погода', 'Промокає — не в дощ і сніг', 'Слизька підошва — не в ожеледь', 'Брудниться — не в сльоту', 'Не для холоду', 'Не для спеки',
  'Натирає — не для довгих прогулянок', 'Тисне — лише ненадовго', 'Мнеться — не в поїздку', 'Просвічує — лише з чимось під низ', 'Линяє — не з білим',
  'Не для залу / поту', 'Тільки для залу / спорту', 'Тільки вдома', 'Лише на особливі випадки', 'Тільки вечір', 'Не на побачення', 'Не на офіційні події',
  'Тягнеться — обережно', 'Зношена — тільки на дачу / роботу руками', 'Носити частіше', 'Поки не пропонувати'];
const FITS = {
  'Шорти': ['baggy', 'skater', 'jorts (широкі джинсові)', 'cargo', 'чинос / класичні', 'спортивні / athletic', 'relaxed', 'slim', 'board (пляжні)'],
  'Штани і джинси': ['baggy', 'wide leg', 'straight', 'relaxed', 'slim', 'skinny', 'tapered', 'bootcut / flare', 'cargo', 'звичайна'],
  top: ['oversize', 'boxy', 'звичайна', 'muscle fit', 'приталена/обтягуюча'],
};
const SHORT_LEN = ['Короткі (вище коліна, ~5")', 'Середні (~7")', 'До коліна (~9")', 'Нижче коліна (bermuda / long)'];
const CARE_TYPES = ['Вмивання / очищення', 'Тонер', 'Сироватка', 'Зволожувальний крем', 'SPF / сонцезахист', 'Крем для очей', 'Скраб / пілінг', 'Маска',
  'Бальзам для губ', 'Шампунь', 'Кондиціонер', 'Засіб для укладки', 'Догляд за бородою', 'Після гоління', 'Дезодорант', 'Гель для душу', 'Крем для тіла / рук', 'Інше'];
const CARE_WHEN = ['Ранок', 'Вечір', 'Ранок і вечір', 'Кілька разів на тиждень', 'За потреби'];
const fitsFor = (cat) => FITS[cat] || FITS.top;
const stylesOf = (d) => d.styles?.length ? d.styles : String(d.style || '').split(/\s*[,/]\s*/).map((x) => STYLES.find((s) => s.toLowerCase() === x.toLowerCase())).filter(Boolean);
const chipsBlock = (label, list, cur, attr) => `<label class="f">${label}</label>
    <div class="chips" style="flex-wrap:wrap;margin:0">${list.map((x) => `<button type="button" class="chip ${cur.includes(x) ? 'on' : ''}" ${attr}="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
const tagsBlock = (d) => `${chipsBlock('Помітки — коли Макс може її пропонувати', USE_TAGS, d.useTags || [], 'data-ustag')}
    <label class="f">Своя помітка (необов'язково)</label>${inp('f_usenote', d.useNote, 'напр. підошва промокає, лише в суху погоду')}`;
const styleBlock = (d) => chipsBlock('Стиль (можна кілька)', STYLES, stylesOf(d), 'data-sty');
document.addEventListener('click', (e) => { const b = e.target.closest('[data-ustag],[data-sty]'); if (b) b.classList.toggle('on'); });
const POWER = { 1: 'ледь чутний', 2: 'легкий', 3: 'середній', 4: 'сильний', 5: 'дуже сильний' };
function kindOf(cat) {
  if (cat === 'Аксесуари') return 'acc';
  if (cat === 'Доглядова косметика') return 'care';
  if (cat === 'Парфуми') return 'perf';
  if (cat === 'Кросівки' || cat === 'Взуття') return 'shoes';
  return 'clothes';
}
const opt = (list, cur, def) => list.map((x) => `<option ${x === (cur || def) ? 'selected' : ''}>${x}</option>`).join('');
const field = (label, html, flex = 1) => `<div style="flex:${flex}"><label class="f">${label}</label>${html}</div>`;
const inp = (id, v, ph = '') => `<input id="${id}" value="${esc(v || '')}" placeholder="${esc(ph)}">`;
const seasonChips = (d, label) => `<label class="f">${label}</label>
    <div class="chips" style="flex-wrap:wrap;margin:0">${SEASONS.map((x) => `<button type="button" class="chip ${seasonsOf(d).includes(x) ? 'on' : ''}" data-season="${x}">${x}</button>`).join('')}</div>`;
const warmSel = (d, labels, title) => field(title, `<select id="f_warm">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${n === +(d.warmth || 3) ? 'selected' : ''}>${n} — ${labels[n]}</option>`).join('')}</select>`);

function itemForm(d) {
  return `<div class="itemform">${itemFormInner(d)}</div>`;
}
function itemFormInner(d) {
  const k = kindOf(d.category);
  const head = `<label class="f">Назва</label>${inp('f_name', d.name)}
    <label class="f">Розділ</label><select id="f_cat">${ai.CATEGORIES.map((c) => `<option ${c === d.category ? 'selected' : ''}>${c}</option>`).join('')}</select>`;
  const shop = (sizeLabel) => `<div class="row">${field('Бренд', inp('f_brand', d.brand))}${field(sizeLabel, inp('f_size', d.size))}${field('Ціна', inp('f_price', d.price))}</div>`;
  if (k === 'perf') return `${head}
    <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="f_sample" style="width:auto" ${d.sample ? 'checked' : ''}> Це пробник (тестую, щоб вибрати флакон)</label>
    <label class="f">Ноти аромату</label>${inp('f_mat', d.material, 'бергамот, кедр, ваніль')}
    <div class="row">${field('Характер', inp('f_style', d.style, 'свіжий, деревний…'))}${field('Коли', `<select id="f_time">${opt(PERF_TIME, d.perfTime, PERF_TIME[0])}</select>`)}</div>
    ${seasonChips(d, 'Сезон, коли найкраще звучить')}
    <div class="row">${warmSel(d, POWER, 'Сила аромату')}</div>
    ${shop("Об'єм, мл")}`;
  if (k === 'care') return `${head}
    <div class="row">${field('Тип', `<select id="f_care">${opt(CARE_TYPES, d.careType, CARE_TYPES[CARE_TYPES.length - 1])}</select>`)}${field('Коли', `<select id="f_carewhen">${opt(CARE_WHEN, d.careWhen, CARE_WHEN[0])}</select>`)}</div>
    <label class="f">Склад / активні компоненти</label>${inp('f_mat', d.material, 'ніацинамід, гіалуронка, SPF 50…')}
    <label class="f">Для чого використовую</label>${inp('f_style', d.style, 'суха шкіра, прищики, після гоління…')}
    ${shop("Об'єм, мл")}`;
  if (k === 'acc') return `${head}
    <div class="row">${field('Тип', `<select id="f_acc">${opt(ACC_TYPES, d.accType, ACC_TYPES[ACC_TYPES.length - 1])}</select>`)}${field('Колір', inp('f_color', d.color))}</div>
    <div class="row">${field('Матеріал', inp('f_mat', d.material, 'сталь, шкіра…'))}</div>
    ${seasonChips(d, 'Коли носити (можна кілька)')}
    ${styleBlock(d)}
    ${tagsBlock(d)}
    ${shop('Модель / розмір')}`;
  const fitSel = (list) => field('Як сидить на мені', `<select id="f_fitres">${opt(['—', ...list], d.fitResult, '—')}</select>`);
  if (k === 'shoes') return `${head}
    <div class="row">${field('Колір', inp('f_color', d.color))}${field('Матеріал', inp('f_mat', d.material, 'шкіра, замша, текстиль…'))}</div>
    <div class="row">${field('Устілка, см', inp('f_insole', d.insole, '30.5'))}${fitSel(['Ідеально', 'Тісне / мале', 'Велике'])}</div>
    ${seasonChips(d, 'Коли носити (можна кілька)')}
    <div class="row">${field('Утеплення', `<select id="f_ins">${opt(['Без утеплення', 'Утеплені', 'На хутрі'], d.insulation, 'Без утеплення')}</select>`)}${warmSel(d, WARMTH, 'Наскільки теплі')}</div>
    ${styleBlock(d)}
    ${tagsBlock(d)}
    ${shop('Розмір')}`;
  return `${head}
    <div class="row">${field('Колір', inp('f_color', d.color))}${field('Тканина', inp('f_mat', d.material))}</div>
    ${seasonChips(d, 'Коли носити (можна кілька)')}
    <div class="row">${field('Утеплення', `<select id="f_ins">${opt(INSULATION, d.insulation, INSULATION[0])}</select>`)}${field('Тканина за щільністю', `<select id="f_den">${opt(DENSITY, d.density, DENSITY[1])}</select>`)}</div>
    <div class="row">${warmSel(d, WARMTH, 'Наскільки тепла')}${field('Довжина', `<select id="f_len">${opt(LENGTHS, d.length, LENGTHS[1])}</select>`)}</div>
    <div class="row">${field('Посадка', `<select id="f_fit">${opt([...new Set([...fitsFor(d.category), d.fit].filter(Boolean))], d.fit, fitsFor(d.category).includes('звичайна') ? 'звичайна' : fitsFor(d.category)[0])}</select>`)}
      ${d.category === 'Шорти' ? field('Довжина шортів', `<select id="f_shortlen">${opt(SHORT_LEN, d.shortLen, SHORT_LEN[1])}</select>`) : ''}</div>
    ${styleBlock(d)}
    ${tagsBlock(d)}
    ${d.category === 'Штани і джинси' || d.category === 'Спорт' ? `<div class="row">${field('Внутр. шов, см', inp('f_inseam', d.inseam, '86 або L34'))}${fitSel(['Ідеально', 'Закороткі', 'Задовгі'])}</div>` : ''}
    ${shop('Розмір')}`;
}
// Зміна розділу — перебудовуємо поля, не втрачаючи введене
document.addEventListener('change', (e) => {
  if (e.target.id !== 'f_cat') return;
  const box = e.target.closest('.itemform');
  if (!box) return;
  const d = readForm(box, box._d || {});
  box._d = d;
  box.innerHTML = itemFormInner(d);
});
function readForm(el, d) {
  const v = (id) => { const x = $('#' + id, el); return x ? x.value : undefined; };
  const out = { ...d, name: (v('f_name') || '').trim() || 'Річ', category: v('f_cat'), ...readSeasons(el) };
  const map = { f_color: 'color', f_mat: 'material', f_fit: 'fit', f_ins: 'insulation', f_den: 'density', f_len: 'length',
    f_brand: 'brand', f_size: 'size', f_price: 'price', f_style: 'style', f_acc: 'accType', f_time: 'perfTime',
    f_insole: 'insole', f_inseam: 'inseam', f_fitres: 'fitResult', f_usenote: 'useNote', f_shortlen: 'shortLen', f_care: 'careType', f_carewhen: 'careWhen' };
  for (const [id, key] of Object.entries(map)) { const x = v(id); if (x !== undefined) out[key] = x; }
  const w = v('f_warm'); if (w !== undefined) out.warmth = +w;
  const smp = $('#f_sample', el); if (smp) out.sample = smp.checked; else if (out.category !== 'Парфуми') out.sample = false;
  if (el.querySelector('[data-sty]')) { out.styles = [...el.querySelectorAll('[data-sty].on')].map((b) => b.dataset.sty); out.style = out.styles.join(', '); }
  if (el.querySelector('[data-ustag]')) out.useTags = [...el.querySelectorAll('[data-ustag].on')].map((b) => b.dataset.ustag);
  if (kindOf(out.category) !== 'clothes') { if (kindOf(out.category) !== 'shoes') out.insulation = ''; out.density = ''; out.length = ''; }
  if (kindOf(out.category) === 'care') { out.seasons = []; out.season = ''; }
  return out;
}

// Усі фото речі (головне + додаткові + фото з сайту), без повторів
function gallery(it) {
  return [...new Set([it.img, ...(it.photos || []), it.siteImg].filter(Boolean))];
}

const videoSite = (u) => (/tiktok\./i.test(u) ? 'TikTok' : /youtu\.?be/i.test(u) ? 'YouTube' : /instagram\./i.test(u) ? 'Instagram' : (u.match(/^https?:\/\/([^/]+)/) || [])[1] || '');

// Перевірка: фото/відео того, як річ лежить чи висить → Макс каже, чи це правильно
async function checkStorageFlow(it) {
  const files = await pickFiles({ multiple: true, accept: 'image/*,video/*' });
  if (!files.length) return;
  const s = sheet(`<div class="h" style="margin-top:0">Чи правильно я зберігаю?</div><div class="sub">${esc(it.name)}</div>
    <div id="chk">${loading('Готую фото…')}</div>`);
  const box = $('#chk', s.el);
  try {
    let frames = [];
    for (const f of files.slice(0, 4)) {
      if (f.type.startsWith('video/')) frames.push(...(await videoFrames(f, 5)));
      else frames.push(await fileToJpeg(f, 1280, 0.85));
    }
    frames = frames.slice(0, 8);
    box.innerHTML = `<div class="thumbs">${frames.map((p) => `<img src="${p}" alt="">`).join('')}</div>
      <label class="f">Коментар (необов'язково)</label><input id="chkNote" placeholder="Напр. лежить на дні шафи під іншими речами">
      <button class="btn pri full" style="margin-top:10px" id="chkGo">Запитати Макса</button>`;
    $('#chkGo', s.el).onclick = async () => {
      const note = $('#chkNote', s.el).value.trim();
      box.innerHTML = loading('Макс дивиться…');
      try {
        const r = await ai.checkStorage(it, frames, note);
        const col = { 'Правильно': 'ok', 'Можна краще': 'wr', 'Шкодить речі': 'bd' }[r.verdict] || '';
        const list = (title, arr) => (arr?.length ? `<div style="margin-top:10px"><b>${title}</b>${arr.map((x) => `<div class="sub" style="color:var(--ink);margin-top:4px">• ${esc(x)}</div>`).join('')}</div>` : '');
        box.innerHTML = `<div class="card"><div style="font-size:18px;font-weight:700" class="${col}">${esc(r.verdict)}</div>
          <div class="sub" style="margin-top:4px;color:var(--ink)">${esc(r.summary)}</div>
          ${list('Що добре', r.good)}${list('Що може нашкодити', r.risks)}${list('Як виправити', r.fix)}</div>
          <button class="btn full" style="margin-top:10px" id="chkMore">Перевірити ще раз</button>`;
        $('#chkMore', s.el).onclick = () => { s.close(); checkStorageFlow(itemById(it.id)); };
        await saveItem({ ...itemById(it.id), storageCheck: { date: today(), verdict: r.verdict, summary: r.summary } });
      } catch (e) { box.innerHTML = errBox(e); }
    };
  } catch (e) { box.innerHTML = errBox(e); }
}

// Поради щодо зберігання: генеруються один раз і зберігаються в речі
async function storageSheet(it, again = false) {
  const s = sheet(`<div class="h" style="margin-top:0">Як зберігати</div><div class="sub">${esc(it.name)}</div><div id="sg"></div>`);
  const box = $('#sg', s.el);
  const show = (text, videos = []) => {
    box.innerHTML = `${videos.length ? `<div class="card"><b>Як скласти — відео</b>
        <div class="list" style="margin-top:6px">${videos.map((v) => `<a href="${esc(v.url)}" target="_blank" rel="noopener">▶ ${esc(v.title || v.url)}
          <span class="sub" style="display:block;font-size:11.5px">${esc(videoSite(v.url))}</span></a>`).join('')}</div></div>` : ''}
      <div class="card" style="white-space:pre-wrap;line-height:1.55;font-size:14px">${esc(text).replace(/^([^•\n][^\n]{0,40}:)/gm, '<b>$1</b>')}</div>
      <button class="btn pri full" style="margin-top:10px" id="sgCheck">${I.cam} Перевірити, як я зберігаю (фото або відео)</button>
      <button class="btn sm full" style="margin-top:8px" id="sgAgain">Оновити поради${videos.length ? '' : ' і знайти відео'}</button>`;
    $('#sgAgain', s.el).onclick = () => { s.close(); storageSheet(itemById(it.id), true); };
    $('#sgCheck', s.el).onclick = () => checkStorageFlow(itemById(it.id));
  };
  if (it.storageGuide && !again) return show(it.storageGuide, it.storageVideos || []);
  box.innerHTML = loading('Макс складає поради й шукає відео…') + '<div class="sub" style="text-align:center">Це може зайняти до хвилини</div>';
  try {
    const r = await ai.storageGuide(it);
    await saveItem({ ...itemById(it.id), storageGuide: r.guide, storageVideos: r.videos, storageFold: r.fold, ...(r.short ? { storage: r.short } : {}) });
    show(r.guide, r.videos);
  } catch (e) { box.innerHTML = errBox(e); }
}

function photoSheet(it, p, parent) {
  const isMain = p === it.img;
  const s = sheet(`<img class="preview" src="${esc(p)}" alt="">
    <div class="btns">${isMain ? '<div class="sub" style="flex:1;text-align:center;padding:10px">Це головне фото</div>'
      : '<button class="btn danger" id="phDel">Видалити</button><button class="btn pri" id="phMain">Зробити головним</button>'}</div>`);
  $('#phMain', s.el) && ($('#phMain', s.el).onclick = async () => {
    await saveItem({ ...it, img: p, photos: gallery(it) });
    s.close(); parent.close(); render(); itemSheet(itemById(it.id)); toast('Головне фото змінено');
  });
  $('#phDel', s.el) && ($('#phDel', s.el).onclick = async () => {
    await saveItem({ ...it, photos: gallery(it).filter((x) => x !== p), siteImg: it.siteImg === p ? '' : it.siteImg });
    s.close(); parent.close(); itemSheet(itemById(it.id));
  });
}

// Рядки опису речі в картці — свої для кожного типу
function itemDetails(it) {
  const L = (k, v) => (v ? `<div class="line"><span>${k}</span><b>${esc(v)}</b></div>` : '');
  const seasons = seasonsOf(it).join(', ');
  const k = kindOf(it.category);
  if (k === 'perf') return L('Ноти', it.material) + L('Характер', it.style) + L('Сила', it.warmth ? `${it.warmth}/5 — ${POWER[it.warmth] || ''}` : '')
    + L('Коли', [it.perfTime, seasons].filter(Boolean).join(' · ')) + L("Об'єм", it.size);
  const tags = [...(it.useTags || []), it.useNote].filter(Boolean).join(' · ');
  if (k === 'care') return L('Тип', it.careType) + L('Коли', it.careWhen) + L('Склад', it.material) + L('Для чого', it.style) + L("Об'єм", it.size);
  if (k === 'acc') return L('Помітки', tags) + L('Тип', it.accType) + L('Матеріал', it.material) + L('Колір', it.color) + L('Стиль', it.style) + L('Коли носити', seasons) + L('Модель', it.size);
  if (k === 'shoes') return L('Помітки', tags) + L('Стиль', it.style) + L('Матеріал', it.material) + L('Коли носити', seasons)
    + L('Утеплення', it.insulation && it.insulation !== 'Без утеплення' ? it.insulation : '') + L('Тепло', it.warmth ? `${it.warmth}/5` : '') + L('Розмір', it.size)
    + L('Устілка', it.insole ? it.insole + ' см' : '') + L('Як сидить', it.fitResult && it.fitResult !== '—' ? it.fitResult : '');
  return L('Помітки', tags) + L('Коли носити', seasons) + L('Утеплення', it.insulation && it.insulation !== INSULATION[0] ? it.insulation : '')
    + L('Тканина', [it.material, it.density].filter(Boolean).join(' · ')) + L('Довжина · посадка', it.length ? `${it.shortLen || it.length} · ${it.fit || '—'}` : '')
    + L('Стиль · тепло', `${it.style || '—'} · ${it.warmth || '?'}/5`) + L('Розмір', it.size)
    + L('Внутр. шов', it.inseam) + L('Як сидить', it.fitResult && it.fitResult !== '—' ? it.fitResult : '');
}

function itemSheet(it) {
  if (!it) return;
  const s = sheet(`<div class="phwrap"><div id="phbox"><img class="preview" src="${esc(it.img || NOPHOTO)}" alt="" onerror="this.src='${NOPHOTO}'"></div><button class="heart ${it.loved ? 'on' : ''}" id="love" aria-label="Подобається"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 7.9 3.7 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.5 0 5.8 3.4 4.5 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg></button></div>
    ${gallery(it).length > 1 ? `<div class="sub" style="margin-top:8px">Фото речі — тапни, щоб зробити головним:</div>
      <div class="thumbs">${gallery(it).map((p, i) => `<img src="${esc(p)}" alt="" data-ph="${i}" class="${p === it.img ? 'main' : ''}">`).join('')}</div>` : ''}
    <div class="btns" style="margin-top:8px"><button class="btn sm" id="newph">${I.clip} ${it.img ? 'Змінити' : 'Додати фото'}</button>
      <button class="btn sm" id="morph">+ Ще фото</button>
      <button class="btn sm" id="sitePh">${it.url ? 'Фото з сайту' : 'Фото з інтернету'}</button></div>
    ${it.labels?.length ? `<div class="sub" style="margin-top:8px">Бірка:</div><div class="thumbs">${it.labels.map((p) => `<img src="${esc(p)}" alt="" data-big="1">`).join('')}</div>` : ''}
    <div class="h" style="font-size:19px">${esc(it.name)}${it.sample ? ' <span class="sub" style="font-size:14px">· пробник</span>' : ''}</div>
    ${it.url ? `<a class="sub" href="${esc(it.url)}" target="_blank" rel="noopener" style="display:block;margin-top:4px">Відкрити на сайті →</a>` : ''}
    <div class="sub">${esc(it.category)}${it.accType ? ' · ' + esc(it.accType) : ''} · ${kindOf(it.category) === 'perf' ? 'використовував' : 'вдягав'} ${it.wears || 0}×${it.lastWorn ? ` · востаннє ${esc(it.lastWorn)}` : ''}</div>
    ${kindOf(it.category) !== 'care' ? `<div class="tagrow">${[...(it.useTags || []), it.useNote].filter(Boolean).map((t) => `<span class="tagpill">${esc(t)}</span>`).join('')}
      <button class="btn sm" id="tagsBtn">🏷 ${(it.useTags || []).length || it.useNote ? 'Змінити помітки' : 'Помітки: коли носити / не носити'}</button></div>` : ''}
    <div class="card">
      <div class="line"><span>Зберігати</span><b>${esc(it.storage || '—')}</b></div>
      <div class="line"><span>Догляд</span><b>${esc(it.care || '—')}</b></div>
      ${itemDetails(it)}
    </div>
    <button class="btn full" style="margin-top:10px" id="howStore">${it.storageGuide ? 'Як зберігати — поради Макса' : 'Як зберігати — запитати Макса'}</button>
    <button class="btn sm full" style="margin-top:8px" id="chkStore">${I.cam} Чи правильно я зберігаю? (фото/відео)</button>
    ${it.storageCheck ? `<div class="sub" style="margin-top:6px;text-align:center">Остання перевірка ${esc(it.storageCheck.date)}: <b>${esc(it.storageCheck.verdict)}</b></div>` : ''}
    ${kindOf(it.category) === 'care' ? '<button class="btn full" style="margin-top:8px" id="careOne">Чи потрібен мені цей засіб? — аналіз Макса</button>' : `<div class="btns"><button class="btn" id="wash">${it.inWash ? 'Вже чиста' : 'У пранні'}</button><button class="btn" id="looks">Outfits з нею</button></div>`}
    ${kindOf(it.category) === 'clothes' ? `<button class="btn pri full" style="margin-top:8px" id="tryMe">Приміряти на мені</button>` : ''}
    ${(it.tryons || []).length ? `<div class="sub" style="margin-top:8px">Примірки:</div><div class="thumbs">${it.tryons.map((p) => `<img src="${p}" alt="" data-big="1">`).join('')}</div>` : ''}
    ${it.sample ? sampleBlock(it) : ''}
    ${setBlock(it)}
    <details style="margin-top:14px" id="editDet"><summary class="sub">Редагувати</summary>${itemForm(it)}
      <div class="btns"><button class="btn danger" id="del">Видалити</button><button class="btn pri" id="save">Зберегти</button></div></details>`);
  s.el.querySelectorAll('[data-big]').forEach((im) => (im.onclick = () => sheet(`<img class="preview" src="${im.src}" alt="" style="aspect-ratio:auto">`)));
  s.el.querySelectorAll('[data-ph]').forEach((im) => (im.onclick = () => photoSheet(it, gallery(it)[+im.dataset.ph], s)));
  $('#morph', s.el).onclick = async () => {
    const [file] = await pickFiles();
    if (!file) return;
    toast('Вирізаю фон…');
    let p;
    try { p = await cutoutOnWhite(file); } catch { p = await fileToJpeg(file, 1600, 0.92); }
    await saveItem({ ...it, photos: [...gallery(it), p] });
    s.close(); itemSheet(itemById(it.id));
    toast('Фото додано — тапни на нього, щоб зробити головним');
  };
  $('#sitePh', s.el) && ($('#sitePh', s.el).onclick = async () => {
    const b = $('#sitePh', s.el);
    b.disabled = true; b.innerHTML = '<span class="spin"></span>';
    try {
      const urls = it.url ? await ai.productPhotos(it.url).catch(() => []) : [];
      let { photos, main } = await gatherProductPhotos(urls, (t) => (b.textContent = t.replace('…', '').slice(0, 22) + '…'));
      if (!photos.length) ({ photos, main } = await gatherProductPhotos(await ai.productPhotosByName(it.name, it.brand), () => {}));
      if (!photos.length) throw new Error('Фото на сайті вже немає — товар, мабуть, зняли з продажу');
      await saveItem({ ...it, photos: [...gallery(it), ...photos], img: photos[main] });
      s.close(); itemSheet(itemById(it.id));
      toast('Додав фото з сайту, головним зробив фото без моделі');
    } catch (e) { toast(e.message || 'Не вдалося'); b.disabled = false; b.textContent = it.url ? 'Фото з сайту' : 'Фото з інтернету'; }
  });
  $('#love', s.el).onclick = async (e) => {
    it.loved = !it.loved;
    e.currentTarget.classList.toggle('on', it.loved);
    await saveItem(it);
    toast(it.loved ? '♥ Подобається — Макс частіше її пропонуватиме' : 'Зняв сердечко — просто для кількості');
    if (state.tab === 'wardrobe') viewWardrobe();
  };
  $('#newph', s.el).onclick = async () => {
    const [file] = await pickFiles();
    if (!file) return;
    const box = $('#phbox', s.el);
    box.innerHTML = `<div class="preview" style="display:flex;align-items:center;justify-content:center">${loading('Вирізаю фон…')}</div>`;
    let img;
    try {
      img = await cutoutOnWhite(file, (p) => { const l = $('.loading', box); if (l) l.lastChild.textContent = `Вирізаю фон… ${p}%`; });
    } catch (e) {
      console.warn(e);
      img = await fileToJpeg(file, 1600, 0.92);
      toast('Фон не вирізався — збережу фото як є');
    }
    it.photos = [...gallery(it), img];
    it.img = img;
    await saveItem(it);
    box.innerHTML = `<img class="preview" src="${img}" alt="">`;
    $('#newph', s.el).innerHTML = `${I.clip} Змінити фото`;
    toast('Фото оновлено');
    if (state.tab === 'wardrobe') viewWardrobe();
  };
  $('#tagsBtn', s.el) && ($('#tagsBtn', s.el).onclick = () => { const d = $('#editDet', s.el); d.open = true; setTimeout(() => d.querySelector('[data-ustag]')?.closest('.chips')?.previousElementSibling?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); });
  $('#careOne', s.el) && ($('#careOne', s.el).onclick = () => { s.close(); careSheet(); });
  $('#wash', s.el) && ($('#wash', s.el).onclick = async () => { it.inWash = !it.inWash; await saveItem(it); s.close(); render(); });
  if (it.sample) bindSampleBlock(it, s);
  $('#howStore', s.el).onclick = () => storageSheet(itemById(it.id));
  $('#chkStore', s.el).onclick = () => checkStorageFlow(itemById(it.id));
  s.el.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => { s.close(); itemSheet(itemById(b.dataset.open)); }));
  $('#toSet', s.el).onclick = () => { s.close(); pickSetItems(it); };
  $('#leaveSet', s.el) && ($('#leaveSet', s.el).onclick = async () => { await leaveSet(it); s.close(); itemSheet(itemById(it.id)); render(); });
  $('#tryMe', s.el) && ($('#tryMe', s.el).onclick = () => tryOnFlow(it.img, it.name, it.id));
  $('#looks', s.el) && ($('#looks', s.el).onclick = () => { s.close(); openChatWith(`Склади 3 outfits з речею «${it.name}» (id ${it.id}) з мого гардероба. Для кожного — що з чим і куди підійде.`); });
  $('#save', s.el).onclick = async () => { await saveItem(readForm(s.el, it)); s.close(); render(); };
  $('#del', s.el).onclick = async () => {
    if (!confirm(`Видалити «${it.name}» з гардероба?`)) return;
    await db.del('items', it.id);
    state.items = state.items.filter((x) => x.id !== it.id);
    s.close(); render();
  };
}

// ---------- Комплекти ----------
const setMates = (it) => (it.setId ? state.items.filter((x) => x.setId === it.setId && x.id !== it.id) : []);

function setBlock(it) {
  const mates = setMates(it);
  return `<div class="card"><div class="between"><b>Комплект</b>${mates.length ? '<button class="btn sm" id="leaveSet">Прибрати з комплекту</button>' : ''}</div>
    ${mates.length ? `<div class="sub" style="margin-top:4px">Ця річ у комплекті з:</div>
      <div class="outfit">${mates.map((m) => `<button data-open="${m.id}" style="text-align:left"><img src="${m.img || NOPHOTO}" alt=""><div class="sub" style="font-size:11px;margin-top:3px">${esc(m.name)}</div></button>`).join('')}</div>`
      : '<div class="sub" style="margin-top:4px">Об’єднай з іншими речами — наприклад, штани й светр від одного костюма. Макс знатиме, що їх можна носити разом.</div>'}
    <button class="btn sm full" style="margin-top:10px" id="toSet">+ Додати в комплект</button></div>`;
}

function pickSetItems(it) {
  const others = state.items.filter((x) => x.id !== it.id && !(it.setId && x.setId === it.setId));
  if (!others.length) return toast('Спершу додай у гардероб ще хоч одну річ');
  const chosen = new Set();
  const s = sheet(`<div class="h" style="margin-top:0">Комплект з «${esc(it.name)}»</div>
    <div class="sub">Вибери речі, які йдуть разом із нею</div>
    <div class="grid">${others.map((x) => `<button class="g" data-pick="${x.id}">${x.setId ? '<span class="badge set">комплект</span>' : ''}<img src="${x.img || NOPHOTO}" alt=""><div class="cap">${esc(x.name)}</div></button>`).join('')}</div>
    <button class="btn pri full" style="margin-top:14px" id="saveSet">Об'єднати</button>`);
  s.el.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.pick;
    if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
    b.classList.toggle('picked', chosen.has(id));
  }));
  $('#saveSet', s.el).onclick = async () => {
    if (!chosen.size) return toast('Вибери хоча б одну річ');
    const picked = [...chosen].map(itemById);
    // Якщо хтось уже в комплекті — приєднуємо всіх до нього, інакше створюємо новий
    const setId = it.setId || picked.find((x) => x.setId)?.setId || 'set_' + uid();
    const oldSets = new Set([it, ...picked].map((x) => x.setId).filter((v) => v && v !== setId));
    const all = [it, ...picked, ...state.items.filter((x) => oldSets.has(x.setId))];
    for (const x of all) await saveItem({ ...itemById(x.id), setId });
    s.close();
    toast('Комплект збережено');
    render();
    itemSheet(itemById(it.id));
  };
}

async function leaveSet(it) {
  const mates = setMates(it);
  await saveItem({ ...it, setId: '' });
  if (mates.length === 1) await saveItem({ ...mates[0], setId: '' });
}

// ---------- Пробники парфумів ----------
const sampleCount = () => state.items.filter((x) => x.sample).length;
function addSampleFlow() {
  const s = sheet(`<div class="h" style="margin-top:0">Додати пробник</div>
    <div class="sub">Сфотографуй пробники так, щоб було видно назву на наліпці, — можна кілька одразу. Або просто впиши назву.</div>
    <button class="btn pri full" style="margin-top:12px" id="smPh">Сфотографувати пробники</button>
    <label class="f" for="smName">Або назва аромату</label>
    <div class="row"><input id="smName" placeholder="Напр.: Dior Sauvage EDP" style="flex:1"><button class="btn" id="smAdd">Додати</button></div>
    <div id="smSt"></div>`);
  $('#smPh', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    s.close();
    for (const f of files) await addFromPhoto(f, { category: 'Парфуми', sample: true });
  };
  $('#smAdd', s.el).onclick = async () => {
    const name = $('#smName', s.el).value.trim();
    if (!name) return toast('Впиши назву аромату');
    $('#smSt', s.el).innerHTML = loading('Макс згадує ноти цього аромату…');
    let d = {};
    try { d = await ai.perfumeByName(name); } catch (e) { toast('Ноти не підтягнулись — додаю лише назву'); }
    const item = { color: '', seasons: [], warmth: 3, ...d, name: d.name || name, category: 'Парфуми', sample: true, id: uid(), img: '', added: Date.now(), wears: 0, inWash: false };
    await saveItem(item);
    $('#smName', s.el).value = '';
    $('#smSt', s.el).innerHTML = `<div class="sub" style="margin-top:8px">✓ Додано: ${esc(item.name)}. Можеш вписати наступний.</div>`;
    if (state.tab === 'wardrobe') viewWardrobe();
  };
}
const SAMPLE_TAGS = ['Подобається мені', 'Компліменти', 'Пасує до outfit', 'Набрид', 'Занадто солодкий', 'Занадто різкий', 'Болить голова'];
const HOURS = ['до 2 год', '2–4 год', '4–6 год', '6–8 год', '8+ год'];
function sampleBlock(it) {
  const tests = it.tests || [];
  return `<div class="card"><b>Тест пробника</b>
    <div class="sub" style="margin-top:4px">Моя оцінка:</div>
    <div class="stars" id="smStars">${[1, 2, 3, 4, 5].map((n) => `<button data-star="${n}" class="${n <= (it.sampleRate || 0) ? 'on' : ''}" aria-label="${n} з 5">★</button>`).join('')}</div>
    ${tests.length ? `<div class="sub" style="margin-top:8px">Тести (${tests.length}):</div>${tests.map((t) => `<div class="line"><span>${esc(t.date.slice(5).split('-').reverse().join('.'))}</span><b>${esc([t.hours && `тримався ${t.hours}`, ...(t.tags || []), t.note].filter(Boolean).join(' · '))}</b></div>`).join('')}` : '<div class="sub" style="margin-top:8px">Побризкайся й запиши, як він тримався і що відчував, — Макс порівняє пробники.</div>'}
    <button class="btn pri full" style="margin-top:10px" id="smTest">+ Записати тест сьогодні</button>
    <div class="btns"><button class="btn sm" id="smBuy">Купив флакон</button><button class="btn sm" id="smCmp">Порівняти пробники</button></div></div>`;
}
function bindSampleBlock(it, s) {
  const el = s.el;
  el.querySelectorAll('[data-star]').forEach((b) => (b.onclick = async () => {
    it.sampleRate = +b.dataset.star;
    el.querySelectorAll('[data-star]').forEach((x) => x.classList.toggle('on', +x.dataset.star <= it.sampleRate));
    await saveItem(it);
  }));
  $('#smTest', el).onclick = () => {
    const t = sheet(`<div class="h" style="margin-top:0">Тест: ${esc(it.name)}</div>
      <label class="f">Скільки тримався на шкірі</label><div class="chips" id="tH" style="flex-wrap:wrap">${HOURS.map((h) => `<button class="chip" data-h="${h}">${h}</button>`).join('')}</div>
      <label class="f">Що помітив (можна кілька)</label><div class="chips" id="tT" style="flex-wrap:wrap">${SAMPLE_TAGS.map((x) => `<button class="chip" data-t="${x}">${x}</button>`).join('')}</div>
      <label class="f" for="tN">Нотатка (необов'язково)</label><input id="tN" placeholder="Напр.: на морозі майже не чути">
      <button class="btn pri full" style="margin-top:12px" id="tOk">Зберегти тест</button>`);
    let hours = '';
    $('#tH', t.el).onclick = (e) => { const b = e.target.closest('[data-h]'); if (!b) return; hours = hours === b.dataset.h ? '' : b.dataset.h; t.el.querySelectorAll('[data-h]').forEach((x) => x.classList.toggle('on', x.dataset.h === hours)); };
    $('#tT', t.el).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) b.classList.toggle('on'); };
    $('#tOk', t.el).onclick = async () => {
      const test = { date: today(), hours, tags: [...t.el.querySelectorAll('[data-t].on')].map((b) => b.dataset.t), note: $('#tN', t.el).value.trim() };
      const cur = itemById(it.id);
      await saveItem({ ...cur, tests: [test, ...(cur.tests || [])].slice(0, 20), wears: (cur.wears || 0) + 1, lastWorn: today() });
      t.close(); s.close(); itemSheet(itemById(it.id));
      toast('Тест записано');
    };
  };
  $('#smBuy', el).onclick = async () => {
    if (!confirm(`Купив повний флакон «${it.name}»? Він переїде з пробників у флакони.`)) return;
    await saveItem({ ...itemById(it.id), sample: false });
    s.close(); render(); toast('Тепер це твій флакон');
  };
  $('#smCmp', el).onclick = () => { s.close(); compareSamples(); };
}
function compareSamples() {
  const list = state.items.filter((x) => x.sample);
  if (list.length < 2) return toast('Додай хоча б два пробники');
  const own = state.items.filter((x) => x.category === 'Парфуми' && !x.sample).map((x) => x.name);
  openChatWith(`Допоможи вибрати, який аромат купити повним флаконом. Мої пробники: ${list.map((x) => `«${x.name}» (id ${x.id}; оцінка ${x.sampleRate ? x.sampleRate + '/5' : 'не ставив'}; тестів ${(x.tests || []).length})`).join(', ')}. Флакони, які вже маю: ${own.join(', ') || 'немає'}.
Порівняй їх за моїми оцінками й тестами (стійкість, компліменти, чи подобається мені), за тим, як пасують до мого стилю, сезону й того, що вже маю. Назви переможця й запасний варіант, коротко чому. Для переможця дай орієнтовну ціну флакона (50 і 100 мл) в українських магазинах із посиланням. Якщо якийсь пробник ще мало тестував — скажи, що варто перевірити ще раз і як (на шкірі, а не на папірці, носити цілий день).`);
}

async function addItemFlow() {
  const s = sheet(`<div class="h" style="margin-top:0">Додати річ</div>
    <div class="sub">Сфотографуй річ на будь-якому фоні — фон я виріжу сам.</div>
    <div class="btns" style="flex-direction:column"><button class="btn pri full" id="ph">Сфотографувати / вибрати фото</button>
    <button class="btn full" id="ln">Додати за посиланням із сайту</button>
    <button class="btn full" id="smp">Пробник парфуму</button></div>`);
  $('#smp', s.el).onclick = () => { s.close(); addSampleFlow(); };
  $('#ph', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    s.close();
    for (const f of files) await addFromPhoto(f);
  };
  $('#ln', s.el).onclick = () => { s.close(); addFromLink(); };
}

async function addFromPhoto(file, extra = {}, labels = []) {
  const s = sheet(`<div id="st">${loading('Вирізаю фон…')}</div>`);
  const st = $('#st', s.el);
  let img;
  try {
    img = await cutoutOnWhite(file, (p) => { const l = $('.loading', st); if (l) l.lastChild.textContent = `Вирізаю фон… ${p}%`; });
  } catch (e) {
    console.warn(e);
    img = await fileToJpeg(file, 1600, 0.92);
    toast('Фон не вирізався — збережу фото як є');
  }
  st.innerHTML = `<img class="preview" src="${img}" alt="">${loading('Макс розпізнає річ…')}`;
  let d = { name: '', category: 'Інше', color: '', material: '', seasons: [], insulation: INSULATION[0], density: DENSITY[1], fit: 'звичайна', style: '', warmth: 3, storage: '', care: '', ...extra };
  let err = '';
  try { d = { ...d, ...(await ai.recognizeItem(img, extra.sample ? 'Це ПРОБНИК парфуму (маленький флакон чи віал): прочитай назву аромату з етикетки чи наліпки, розділ «Парфуми». Якщо назви не видно — name = «Пробник» і не вигадуй ноти.' : '')), ...extra }; } catch (e) { err = errBox(e); }
  st.innerHTML = `<img class="preview" src="${img}" alt="">${err}
    <div class="card"><b>Бірка</b> <span class="sub">(необов'язково)</span>
      <div class="sub" style="margin-top:4px">Сфотографуй бірку чи етикетку — при додаванні Макс прочитає розмір і склад та знайде цю річ в інтернеті.</div>
      <div class="thumbs" id="lbl"></div>
      <button class="btn sm full" style="margin-top:8px" id="addLbl">${I.clip} Додати фото бірки</button></div>
    <div class="sub" style="margin-top:10px">Перевір і за потреби виправ:</div>${itemForm(d)}
    <div class="btns"><button class="btn" id="cancel">Скасувати</button><button class="btn pri" id="ok">Додати в гардероб</button></div>`;
  const showLbl = () => { $('#lbl', s.el).innerHTML = labels.map((p) => `<img src="${p}" alt="">`).join(''); };
  showLbl();
  $('#addLbl', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true });
    for (const f of files.slice(0, 3)) labels.push(await fileToJpeg(f, 1600, 0.9));
    labels.splice(0, Math.max(0, labels.length - 3));
    showLbl();
  };
  return new Promise((resolve) => {
    $('#cancel', s.el).onclick = () => { s.close(); resolve(); };
    $('#ok', s.el).onclick = async () => {
      let item = { ...readForm(s.el, d), storage: d.storage, care: d.care, style: d.style, warmth: d.warmth,
        id: uid(), img, labels, added: Date.now(), wears: 0, inWash: false };
      if (labels.length) {
        st.innerHTML = `<img class="preview" src="${img}" alt="">${loading('Макс читає бірку й шукає річ в інтернеті…')}
          <div class="sub" style="text-align:center">Це може зайняти до хвилини</div>`;
        try {
          const r = await ai.findByLabel({ img, labels, known: item });
          const keep = (v) => v && String(v).trim() && !/^(невідомо|—|-|null)$/i.test(String(v).trim());
          if (keep(r.brand)) item.brand = r.brand;
          if (keep(r.size)) item.size = r.size;
          if (keep(r.composition)) item.material = r.composition;
          if (keep(r.model_code)) item.modelCode = r.model_code;
          if (keep(r.care)) item.care = r.care;
          if (r.found) {
            if (keep(r.name)) item.name = r.name;
            if (keep(r.price) && !item.price) item.price = r.price;
            if (keep(r.url)) item.url = r.url;
            if (keep(r.image_url)) { try { item.siteImg = await downloadImage(r.image_url); } catch { item.siteImg = r.image_url; } }
            toast('Знайшов цю річ в інтернеті — додав посилання');
          } else {
            toast('В інтернеті не знайшов — зберіг дані з бірки');
          }
        } catch (e) {
          console.warn(e);
          toast('Пошук не вдався — зберіг річ без нього');
        }
      }
      await saveItem(item);
      s.close(); toast(item.sample ? 'Пробник додано — Гардероб → Парфуми → Пробники' : 'Додано в гардероб'); render(); resolve();
    };
  });
}

// Скачує фото товару (до 6) і визначає, яке з них без моделі — воно стає головним.
async function gatherProductPhotos(urls, status) {
  const list = [...new Set(urls.filter((u) => /^https?:/.test(u || '')))].slice(0, 6);
  status && status(`Зберігаю фото з сайту… (${list.length})`);
  const got = (await Promise.all(list.map((u) => downloadImage(u).catch(() => null)))).filter(Boolean);
  let main = 0;
  if (got.length > 1) {
    status && status('Макс шукає фото без моделі…');
    try { const i = await ai.pickFlatPhoto(got); if (i >= 0) main = i; } catch (e) { console.warn(e); }
  }
  return { photos: got, main };
}

async function addFromLink() {
  const s = sheet(`<div class="h" style="margin-top:0">Річ за посиланням</div>
    <label class="f">Посилання на товар</label><input id="url" type="url" placeholder="https://…">
    <button class="btn pri full" style="margin-top:12px" id="go">Додати</button><div id="st"></div>`);
  $('#go', s.el).onclick = async () => {
    const url = $('#url', s.el).value.trim();
    if (!/^https?:\/\//.test(url)) return toast('Встав посилання, що починається з https://');
    const st = $('#st', s.el);
    st.innerHTML = loading('Макс відкриває сторінку…');
    try {
      const d = await ai.itemFromLink(url);
      let { photos, main } = await gatherProductPhotos([...(d.image_urls || []), d.image_url],
        (t) => { st.innerHTML = loading(t); });
      if (!photos.length && d.name) {
        st.innerHTML = loading('Сайт не віддав фото — шукаю цю модель в інших магазинах…');
        try { ({ photos, main } = await gatherProductPhotos(await ai.productPhotosByName(d.name, d.brand), (t) => { st.innerHTML = loading(t); })); } catch (e) { console.warn(e); }
      }
      let idx = main;
      const draw = () => {
        st.innerHTML = `${photos.length ? `<img class="preview" style="margin-top:12px" src="${photos[idx]}" alt="">
          ${photos.length > 1 ? `<div class="sub" style="margin-top:8px">Головне фото для гардероба — тапни, щоб вибрати інше:</div>
          <div class="thumbs">${photos.map((p, i) => `<img src="${p}" data-i="${i}" class="${i === idx ? 'main' : ''}" alt="">`).join('')}</div>` : ''}`
          : '<div class="sub" style="margin-top:12px">Фото зі сторінки не вдалося зберегти — додаси своє через «Змінити фото».</div>'}
          ${itemForm(d)}
          <button class="btn pri full" style="margin-top:12px" id="ok">Додати в гардероб</button>`;
        st.querySelectorAll('[data-i]').forEach((im) => (im.onclick = () => { Object.assign(d, readForm(s.el, d)); idx = +im.dataset.i; draw(); }));
        $('#ok', s.el).onclick = async () => {
          await saveItem({ ...readForm(s.el, d), id: uid(), img: photos[idx] || '', photos, imgUrl: d.image_url || '', url,
            storage: d.storage, care: d.care, style: d.style, added: Date.now(), wears: 0 });
          s.close(); toast('Додано в гардероб'); render();
        };
      };
      draw();
    } catch (e) { st.innerHTML = errBox(e); }
  };
}

// ---------- Моє тіло у 3D ----------
const ME3D = 'hero_me3d', ME3D_CLOUD = 'me3d', AVA3D = 'hero_ava3d'; // hero_ — лише на цьому пристрої; me3d — якщо власник сам дозволив передати на інші свої пристрої
const myHead = async () => (await kv.get(ME3D)) || (await kv.get(ME3D_CLOUD)) || null;
// Мірки з профілю: окремі поля + вільний текст («груди 108, талія 88…»)
function bodyWant(p) {
  const t = String(p.measurements || '').toLowerCase();
  const f = (re, lo, hi) => { const m = t.match(new RegExp(`(?:${re})[^\\d\\n,;.]{0,24}(\\d{2,3}(?:[.,]\\d+)?)`)); const v = m ? num(m[1]) : 0; return v >= lo && v <= hi ? v : 0; };
  const r = (v, lo, hi) => { v = num(v); return v >= lo && v <= hi ? v : 0; };
  return { height: r(p.height, 140, 220), weight: r(p.weight, 40, 180), inseam: r(p.inseam, 60, 115), belt: r(p.outseam, 80, 140), foot: r(p.footLen, 20, 36),
    chest: f('груд', 70, 150), waist: f('талі', 55, 150), shoulders: f('плеч', 35, 70), sleeve: f('рукав|рук[аи]', 45, 85), neck: f('ши[яїю]', 28, 55),
    biceps: f('біцепс|бицепс', 22, 60), hips: f('стегна|бедра|сідниц|таз', 75, 150), thigh: f('стегно|стегн[оа] однієї', 40, 85), calf: f('литк|гомілк', 25, 60) };
}
const M3NAME = { height: 'Зріст', inseam: 'Нога по внутр. шву', chest: 'Груди', waist: 'Талія', hips: 'Стегна', shoulders: 'Плечі', sleeve: 'Рукав', neck: 'Шия', biceps: 'Біцепс', thigh: 'Стегно', calf: 'Литка', foot: 'Стопа', weight: 'Вага' };
async function avaTile() {
  const t = $('#goTry'), u = await kv.get(AVA3D);
  if (!t || !u || !t.isConnected || $('.ava3', t)) return;
  t.classList.add('has3'); $('span', t).textContent = 'я в 3D';
  t.insertAdjacentHTML('beforeend', `<img class="ava3" src="${u}" alt="">`);
}
// Річ гардероба → як її показати на 3D-моделі
const WEAR3 = ['Футболки', 'Сорочки', 'Светри і худі', 'Куртки і пальта', 'Термобілизна', 'Штани і джинси', 'Шорти', 'Кросівки', 'Взуття', 'Спорт'];
function wear3(it) {
  const t = `${it.name || ''} ${it.material || ''} ${it.fit || ''}`.toLowerCase(), c = it.category;
  let kind, zone;
  if (c === 'Шорти' || (c === 'Спорт' && /шорт/.test(t))) { kind = 'shorts'; zone = 'bottom'; }
  else if (c === 'Штани і джинси' || (c === 'Спорт' && /штан|брюк|джогер|легінс|лосин/.test(t))) { kind = 'pants'; zone = 'bottom'; }
  else if (c === 'Кросівки' || c === 'Взуття') { kind = 'shoes'; zone = 'shoes'; }
  else if (c === 'Куртки і пальта') { kind = /пальто|тренч|парка/.test(t) ? 'coat' : 'jacket'; zone = 'outer'; }
  else if (c === 'Светри і худі') { kind = /худі|hood|зіп|zip/.test(t) ? 'hoodie' : 'sweater'; zone = 'mid'; }
  else if (c === 'Сорочки') { kind = 'shirt'; zone = /поло|polo/.test(t) ? 'base' : 'mid'; }
  else if (c === 'Термобілизна') { if (/штан|кальсон|легінс/.test(t)) { kind = 'pants'; zone = 'bottom'; } else { kind = 'thermal'; zone = 'base'; } }
  else if (c === 'Футболки' || c === 'Спорт') { kind = /лонг|long|довгим рукав|світшот/.test(t) ? 'long' : 'tee'; zone = 'base'; }
  else return null;
  const fit = /oversize|baggy|wide|широк|boxy|relaxed|вільн|jorts|bermuda/.test(t) ? 'loose' : /обтяг|skinny|компрес|muscle|термо/.test(t) || c === 'Термобілизна' ? 'tight' : /slim|притал|tapered/.test(t) ? 'slim' : 'regular';
  const fabric = kind === 'shoes' ? 'shoe' : /джинс|деним|denim/.test(t) ? 'denim' : /шкір|leather|замш/.test(t) ? 'leather' : /пух|синтеп|утепл|пуховик|puffer/.test(`${t} ${it.insulation || ''}`.toLowerCase()) && zone === 'outer' ? 'puffer'
    : /в'яз|вяз|вовн|кашемір|трикотаж|knit|фліс/.test(t) || kind === 'sweater' ? 'knit' : /нейлон|поліест|плащ|вітровк|softshell/.test(t) ? 'nylon' : 'cotton';
  const ins = num(it.inseam), fr = String(it.fitResult || '');
  return { id: it.id, kind, zone, fit, fabric, inseam: ins >= 50 && ins <= 120 ? ins : 0, short: /коротк/i.test(fr), len: /Короткі/.test(it.shortLen || '') ? 'short' : /Нижче|До коліна/.test(it.shortLen || '') ? 'long' : '', high: /черевик|боти|челс|ugg|чоботи/.test(t), cropped: /кроп|crop|укороч/.test(`${t} ${it.length || ''}`.toLowerCase()) };
}
// Колір речі з її фото (без білого фону)
const colorCache = new Map();
function itemColor(it) {
  if (colorCache.has(it.id)) return colorCache.get(it.id);
  const pr = new Promise((res) => {
    if (!it.img) return res('#777777');
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 48; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 48, 48);
        const d = x.getImageData(0, 0, 48, 48).data, px = [];
        for (let i = 0; i < d.length; i += 4) { const [r, g, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]], e = ((i / 4) % 48 - 24) ** 2 + (Math.floor(i / 4 / 48) - 24) ** 2; if (a > 200 && !(r > 232 && g > 232 && b > 232) && e < 380) px.push([r, g, b]); }
        if (!px.length) return res('#d8d8d8');
        const k = (n) => px.map((p) => p[n]).sort((a, b) => a - b)[px.length >> 1];
        res('#' + [k(0), k(1), k(2)].map((v) => v.toString(16).padStart(2, '0')).join(''));
      } catch { res('#777777'); }
    };
    im.onerror = () => res('#777777'); im.src = it.img;
  });
  colorCache.set(it.id, pr);
  return pr;
}
async function fittingSheet(tab = '3d', only = null) { // only — показати саме ці речі, а не обраний outfit
  let v = null, alive = true;
  const s = sheet(`<div class="h" style="margin-top:0">Примірка</div>
    <div class="seg" id="fitSeg"><button data-t="3d">3D-аватар</button><button data-t="photo">На моєму фото</button></div><div id="fitBox"></div>`, () => { alive = false; v?.stop(); v = null; });
  const box = $('#fitBox', s.el), p = state.profile;
  const show3d = async () => {
    const want = bodyWant(p);
    if (!want.height) {
      box.innerHTML = '<div class="card" style="margin-top:10px">Щоб зібрати твою модель, потрібен зріст. Впиши його в Профілі → «Про мене».</div><button class="btn pri full" id="fitH">Вписати зріст</button>';
      $('#fitH', box).onclick = () => { s.close(); profSection('about', () => render()); };
      return;
    }
    const me = await myHead();
    if (!alive) return;
    box.innerHTML = `<div class="stage3" id="stage"><div class="st-load">${loading('Збираю твою модель…')}</div>
        <span class="st-chip l">${esc(want.height)} см${want.weight ? ` · ${esc(want.weight)} кг` : ''}</span><span class="st-chip r">↻ крути пальцем</span></div>
      <div class="chips" id="st3" style="margin:10px 0 0"><button class="chip on" data-v="full">Уся фігура</button><button class="chip" data-v="head">Обличчя</button><button class="chip" data-a="3.1416">Ззаду</button><button class="chip" data-a="1.5708">Збоку</button></div>
      <div id="m3"></div>
      <div class="btns"><button class="btn" id="m3edit">Змінити мірки</button><button class="btn${me ? '' : ' pri'}" id="m3face">${me ? 'Моє обличчя ✓' : 'Додати моє обличчя'}</button></div>
      <div class="card" style="margin-top:10px"><div class="between"><b>Одяг на моделі</b><button class="btn sm" id="w3add">+ Вдягнути річ</button></div><div id="w3list"></div><div class="sub" id="w3note" style="margin-top:6px"></div></div>`;
    const stage = $('#stage', box);
    for (const ev of ['touchstart', 'touchmove', 'touchend']) stage.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }); // крутимо модель, а не закриваємо вікно
    $('#m3edit', box).onclick = () => { s.close(); profSection('body', () => { render(); fittingSheet(); }); };
    $('#m3face', box).onclick = () => faceSheet(() => { if (alive) draw('3d'); });
    try {
      const { showBody } = await import('./body3d-view.js');
      if (!alive || !stage.isConnected) return;
      const view = await showBody(stage, want, { me, angle: 0.35 });
      if (!alive || !stage.isConnected) return view.stop();
      v = view;
      // Одяг: обраний outfit дня, далі — що вдягне сам
      const chosen = await db.get('diary', dayDate(state.dayOff));
      let on = (only || chosen?.ids || []).map(itemById).filter((x) => x && WEAR3.includes(x.category) && wear3(x));
      const one = (list) => { const z = {}; for (const x of list) z[wear3(x).zone] = x; return Object.values(z); };
      on = one(on);
      const dressNow = async () => {
        const specs = await Promise.all(on.map(async (x) => ({ ...wear3(x), color: await itemColor(x) })));
        if (!v || !alive) return;
        const info = v.dress(specs);
        $('#w3list', box).innerHTML = on.length ? `<div class="w3">${on.map((x) => `<span class="w3i"><img src="${x.img || NOPHOTO}" alt=""><span>${esc(x.name)}</span><button data-off="${x.id}" aria-label="Зняти">✕</button></span>`).join('')}</div>` : '<div class="sub" style="margin-top:6px">Нічого не вдягнуто. Обери outfit на головній або вдягни речі тут.</div>';
        const pt = on.find((x) => wear3(x).kind === 'pants'), ip = info.pants;
        $('#w3note', box).innerHTML = pt && ip ? (ip.guess ? `Штани: у картці «${esc(pt.name)}» немає внутрішнього шва, тому показую звичайну довжину. Поміряй шов і впиши в картку речі — тоді буде видно, чи вони тобі короткі.`
          : ip.stack ? 'Штани: довші за ногу, внизу збираються складками.' : ip.hemCm > 1 ? `<b>Штани закороткі:</b> низ на ${ip.hemCm} см вище кісточки.` : 'Штани: довжина якраз, до кісточки.') : '';
        $('#w3list', box).querySelectorAll('[data-off]').forEach((b) => (b.onclick = () => { on = on.filter((x) => x.id !== b.dataset.off); dressNow(); }));
      };
      $('#w3add', box).onclick = () => {
        const pool = state.items.filter((x) => WEAR3.includes(x.category) && wear3(x) && !x.inWash);
        if (!pool.length) return toast('У гардеробі ще немає одягу');
        const ps = sheet(`<div class="h" style="margin-top:0">Що вдягнути?</div><div class="grid">${pool.map((x) => `<button class="g${on.includes(x) ? ' picked' : ''}" data-it="${x.id}"><img src="${x.img || NOPHOTO}" alt="" loading="lazy"><div class="cap">${esc(x.name)}</div></button>`).join('')}</div>`);
        ps.el.querySelectorAll('[data-it]').forEach((b) => (b.onclick = () => { const x = itemById(b.dataset.it); on = one([...on, x]); ps.close(); dressNow(); }));
      };
      dressNow();
      $('.st-load', stage)?.remove();
      $('#st3', box).onclick = (e) => {
        const b = e.target.closest('button'); if (!b || !v) return;
        $('#st3', box).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        v.look(b.dataset.v || 'full', +(b.dataset.a || 0.35));
      };
      if (v.result.shaped) {
        const g = v.result.got, ks = ['chest', 'waist', 'hips', 'biceps', 'thigh', 'inseam'];
        $('#m3', box).innerHTML = `<div class="card" style="margin-top:10px"><b>Фігура з твоєї картинки</b><div class="sub" style="margin-top:4px">Форму тіла взято з картинки, зріст — з профілю. Так виходять мірки моделі:</div><div class="m3">${ks.map((k) => `<span>${M3NAME[k]} <b>${esc(g[k])}</b></span>`).join('')}</div></div>`;
      } else {
      const { got, guess } = v.result, own = Object.keys(M3NAME).filter((k) => want[k]), off = own.filter((k) => Math.abs(got[k] - want[k]) > (k === 'weight' ? 5 : 1.5));
      $('#m3', box).innerHTML = `<div class="card" style="margin-top:10px"><b>Твої мірки на моделі</b><div class="m3">${own.map((k) => `<span>${M3NAME[k]} <b>${esc(want[k])}</b></span>`).join('')}</div>
        ${guess.length ? `<div class="sub" style="margin-top:6px">Приблизно, бо не поміряно: ${guess.map((k) => M3NAME[k].toLowerCase()).join(', ')}. Впиши в «Інші мірки», напр.: «стегна 100, біцепс 39, шия 41».</div>` : ''}
        ${off.length ? `<div class="sub" style="margin-top:6px"><b>Перевір:</b> ${off.map((k) => `${M3NAME[k].toLowerCase()} (вписано ${esc(want[k])}, на моделі ${got[k]})`).join(', ')}. Ця мірка не сходиться з іншими.</div>` : ''}</div>`;
      }
      if (me) { await kv.set(AVA3D, v.photo()); document.querySelector('#goTry .ava3')?.remove(); avaTile(); }
    } catch (e) {
      console.error(e);
      if (alive && stage.isConnected) stage.innerHTML = `<div class="st-load">${errBox(new Error(navigator.onLine ? '3D-модель не відкрилась: ' + (e.message || e) : 'Для першого відкриття 3D-моделі потрібен інтернет'))}</div>`;
    }
  };
  const showPhoto = async () => {
    const lb = $('#lookBox'), img = lb && $('img', lb)?.src;
    box.innerHTML = img ? `<img class="preview" src="${img}" alt="" style="aspect-ratio:3/4;object-fit:cover;margin-top:10px"><div class="sub" style="margin-top:6px">Приблизний вигляд: колір і фасон — так, точна посадка й довжина — ні.</div>`
      : `<div class="card" style="margin-top:10px">${lb ? 'Макс вдягне обраний outfit на твоє фото. Це займе близько хвилини.' : 'Спершу обери outfit на головній — тоді його можна буде побачити на твоєму фото.'}</div>${lb ? '<button class="btn pri full" id="fitGo">Показати цей outfit на мені</button>' : ''}`;
    if ($('#fitGo', box)) $('#fitGo', box).onclick = () => { s.close(); const l = $('#lookBox'); l?.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#lookGo')?.click(); };
  };
  const draw = (t) => {
    v?.stop(); v = null;
    $('#fitSeg', s.el).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    return t === '3d' ? show3d() : showPhoto();
  };
  $('#fitSeg', s.el).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b && !b.classList.contains('on')) draw(b.dataset.t); };
  draw(tab);
}
// Файл з обличчям і шкірою: лежить на пристрої; на інші пристрої — лише якщо власник сам натисне
async function faceSheet(onDone) {
  const s = sheet('<div id="fc"></div>'), box = $('#fc', s.el);
  const draw = async () => {
    const loc = await kv.get(ME3D), cl = await kv.get(ME3D_CLOUD), has = loc || cl;
    box.innerHTML = `<div class="h" style="margin-top:0">Моє обличчя на моделі</div>
      <div class="sub">${has ? 'Обличчя, волосся й шкіра додані.' : 'Вибери файл «моя-3d-модель», який зробив Claude з твого відео.'} ${cl ? 'Вони є і в твоїй приватній хмарі FITLY, тому модель однакова на всіх твоїх пристроях.' : 'Файл зберігається лише на цьому пристрої.'}</div>
      <button class="btn${has ? '' : ' pri'} full" style="margin-top:12px" id="fcPick">${has ? 'Замінити файлом' : 'Вибрати файл'}</button>
      ${has && cloud.cloudReady() ? `<button class="btn full" style="margin-top:8px" id="fcCloud">${cl ? 'Прибрати з хмари, лишити тут' : 'Показувати й на інших моїх пристроях'}</button>` : ''}
      ${has ? '<button class="btn full" style="margin-top:8px" id="fcDel">Прибрати моє обличчя</button>' : ''}`;
    $('#fcPick', box).onclick = async () => {
      const [f] = await pickFiles({ accept: '.json,application/json,text/plain' });
      if (!f) return;
      try {
        const d = JSON.parse(await f.text());
        if (!d.fitly3d || !d.pos || !d.skin) return toast('Це не той файл: потрібен «моя-3d-модель»');
        await kv.set(ME3D, d);
        if (cl) await kv.set(ME3D_CLOUD, d);
        toast('Обличчя додано'); s.close(); onDone?.();
      } catch { toast('Не вдалося прочитати файл'); }
    };
    if ($('#fcCloud', box)) $('#fcCloud', box).onclick = async () => {
      if (cl) { await kv.set(ME3D, cl); await kv.set(ME3D_CLOUD, null); toast('Прибрано з хмари'); } else { await kv.set(ME3D_CLOUD, loc); toast('Готово: з\'явиться на інших пристроях після оновлення даних'); }
      draw();
    };
    if ($('#fcDel', box)) $('#fcDel', box).onclick = async () => {
      if (!confirm('Прибрати обличчя й шкіру з моделі? Файл можна буде додати знову.')) return;
      await kv.set(ME3D, null); await kv.set(AVA3D, null); if (cl) await kv.set(ME3D_CLOUD, null);
      s.close(); onDone?.(); if (state.tab === 'today') render();
    };
  };
  draw();
}

// ---------- Примірка ----------
async function tryOnFlow(garmentImg, desc, itemId) {
  let person = await kv.get('tryonPhoto');
  if (!person) {
    const [f] = await pickFiles();
    if (!f) return;
    person = await fileToJpeg(f, 1400, 0.92);
    await kv.set('tryonPhoto', person);
    toast('Твоє фото збережено для наступних примірок (змінити — у Профілі)');
  }
  const s = sheet(`<div class="h" style="margin-top:0">Примірка</div><div id="tr">${loading('Підключаюсь…')}</div>`);
  const box = $('#tr', s.el);
  try {
    const img = await tryOn(person, garmentImg, desc, (t) => { const l = $('.loading', box); if (l) l.lastChild.textContent = t; });
    box.innerHTML = `<img class="preview" src="${img}" alt="" style="aspect-ratio:3/4;object-fit:cover">
      <div class="sub" style="margin-top:6px">Це приблизний вигляд: колір і фасон передаються добре, точну посадку й довжину — ні.</div>
      <div class="btns"><a class="btn" href="${img}" download="fitly-tryon.jpg">Зберегти фото</a><button class="btn pri" id="trAsk">Спитати Макса</button></div>`;
    $('#trAsk', s.el).onclick = () => { s.close(); state.tab = 'chat'; render(); setTimeout(() => sendChat('Ось як ця річ виглядає на мені (примірка). Як тобі? Пасує? З чим носити?', [img]), 50); };
    if (itemId) { const it = itemById(itemId); await saveItem({ ...it, tryons: [img, ...(it.tryons || [])].slice(0, 3) }); }
  } catch (e) { box.innerHTML = errBox(e) + '<div class="sub" style="margin-top:8px">Примірка працює для верхнього одягу: футболок, сорочок, светрів, худі, курток.</div>'; }
}

// ---------- КАМЕРА ----------
function cameraMenu() {
  const s = sheet(`<div class="h" style="margin-top:0">Що фотографуємо?</div>
    <div class="btns" style="flex-direction:column">
      <button class="btn pri full" data-c="store">Я в магазині — брати чи ні?</button>
      <button class="btn full" data-c="shop">Оцінити річ детально (з пошуком дешевше)</button>
      <button class="btn full" data-c="add">Свою річ — у гардероб</button>
      <button class="btn full" data-c="look">Себе в outfit — оцінити</button>
      <button class="btn full" data-c="find">Повторити outfit з фото (TikTok, Instagram)</button></div>`);
  s.el.onclick = async (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    s.close();
    if (b.dataset.c === 'add') return addItemFlow();
    if (b.dataset.c === 'find') return findLookSheet();
    if (b.dataset.c === 'store') return storeSheet();
    if (b.dataset.c === 'shop') { state.tab = 'shop'; render(); return shopPick(); }
    const [f] = await pickFiles();
    if (!f) return;
    const img = await fileToJpeg(f, 1280);
    state.tab = 'chat'; render();
    sendChat('Оціни мій outfit на фото: як сидить, що покращити, чого не вистачає. Дай бал 1-10.', [img]);
  };
}

// ---------- ШОПІНГ ----------
let shopPhotos = [];
const shopSeg = () => `<div class="seg" id="shopSeg" style="margin:4px 0 10px"><button data-st="shop" class="${state.shopTab !== 'wish' ? 'on' : ''}">Шопінг</button><button data-st="wish" class="${state.shopTab === 'wish' ? 'on' : ''}">♡ Бажане</button></div>`;
function bindShopSeg() {
  $('#shopSeg').onclick = (e) => { const b = e.target.closest('[data-st]'); if (!b || b.dataset.st === (state.shopTab || 'shop')) return; state.shopTab = b.dataset.st; window.scrollTo(0, 0); viewShop(); };
}

// Вкладка «Бажане»: бажані outfits + речі, за ціною й наявністю яких стежить Макс
function viewWishTab() {
  const m = main();
  m.innerHTML = `${header('', '')}
    ${shopSeg()}
    <div class="h" style="margin-top:4px">Бажане</div>
    <div class="sub">Outfits, які хочеш зібрати, і речі, за якими Макс стежить: ціна, знижки, наявність твого розміру.</div>
    <div id="wishOutfits"></div>
    <div id="wish"></div>
    <div class="sub" style="font-size:12px;margin:6px 2px 0">Макс перевіряє ціни щодня близько 10:00 — навіть коли FITLY закрита. Подешевшало або з'явилось у наявності — прийде сповіщення.</div>`;
  bindShopSeg();
  renderWishOutfits();
  renderWish();
}

async function viewShop() {
  if (state.shopTab === 'wish') return viewWishTab();
  const m = main();
  const hist = (await kv.get('shop_history')) || [];
  const open = state.evalOpen || shopPhotos.length || state.shopUrl;
  const tile = (id, icon, title, sub, attr = '') => `<button class="stile" ${id ? `id="${id}"` : ''} ${attr}>${icon}<b>${title}</b><span>${sub}</span></button>`;
  m.innerHTML = `${header('', '')}
    ${shopSeg()}
    <button class="stile big" id="storeTile">${I.cam}<b>Я в магазині</b><span>швидко: брати чи ні, розмір, з чим носити. Можна порівняти 2–3 речі</span></button>
    <button class="stile" id="evalTile" style="width:100%;min-height:0;margin-top:10px"><b>Оцінити детально</b><span>фото, етикетка або посилання — якість, розмір, де дешевше</span></button>
    <div class="card" id="evalCard" style="display:${open ? 'block' : 'none'}"><b>Оцінити річ</b>
      <div class="sub" style="margin-top:4px">Можна разом: фото речі, фото етикетки, фото тебе в цій речі з примірочної <b>і</b> посилання на неї в магазині</div>
      <button class="btn full" style="margin-top:8px" id="pick">${I.cam} Фото: річ, етикетка, я в ній</button>
      <div class="thumbs" id="th">${shopPhotos.map((p) => `<img src="${p}" alt="">`).join('')}</div>
      <label class="f">Посилання на цю річ (необов'язково — сайт магазину, Google)</label><input id="shopUrl" type="url" placeholder="https://…" value="${esc(state.shopUrl || '')}">
      <div class="row"><div style="flex:1"><label class="f">Ціна</label><input id="price" placeholder="1 799 грн"></div>
      <div style="flex:2"><label class="f">Нотатка (необов'язково)</label><input id="note" placeholder="ТЦ, приміряв L"></div></div>
      <div class="btns"><button class="btn" id="clr">Очистити</button><button class="btn pri" id="eval">Оцінити</button></div>
    </div>
    <div id="res"></div>
    <button class="stile" id="gapTile" style="width:100%;min-height:0;margin-top:10px"><b>Чого бракує для стилю</b><span>обери стиль, напр. old money — Макс скаже, яких речей для нього не вистачає, і знайде їх</span></button>
    <div class="stiles">
      ${tile('nextBuy', I.spark, 'Що купити зараз', 'найпотрібніша річ')}
      ${tile('findLook', I.copy, 'Повторити outfit', 'зі скріну TikTok')}
      ${tile('', I.shirt, 'Новий outfit', 'під покупку', 'data-pick-kind="outfit"')}
      ${tile('searchTile', I.search, 'Шукати онлайн', 'що завгодно')}
      ${tile('', I.drop, 'Парфуми', 'на всі сезони', 'data-pick-kind="perfume"')}
      ${tile('', I.clock, 'Годинник', 'під стиль', 'data-pick-kind="watch"')}
      ${tile('', I.belt, 'Ремінь', 'під взуття', 'data-pick-kind="belt"')}
      ${tile('wishTile', I.heart, 'Бажане', 'стежу за цінами')}
    </div>
    <div class="card" id="searchCard" style="display:${state.searchOpen ? 'block' : 'none'}"><b>Шукати онлайн</b><div class="sub" style="margin-top:4px">Наприклад: «сірі джинси baggy, щоб лягали на кросівки»</div>
      <label class="f">Що шукаємо</label><input id="q" placeholder="Сірі джинси baggy, щоб лягали на кросівки">
      <div class="row" style="margin-top:8px;align-items:flex-end"><div style="flex:1"><label class="f">Максимальний бюджет, грн</label><input id="qBudget" type="number" inputmode="numeric" min="0" step="100" placeholder="напр. 2000"></div>
        <button class="btn pri" id="find" style="flex:none">Знайти</button></div>
      <div id="findStores"></div>
      <label class="f">Мої вимоги до речей (Макс враховує в кожному пошуку)</label>
      <div class="chips" id="reqChips" style="flex-wrap:wrap;margin:0">${SHOP_REQS.map((x) => `<button type="button" class="chip ${(state.profile.shopReqs || []).includes(x) ? 'on' : ''}" data-req="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <textarea id="reqNote" placeholder="Свої вимоги: напр. джинси мають повністю лягати на кросівки, щільний денім, без рваних колін" style="margin-top:8px;min-height:60px">${esc(state.profile.shopNote || '')}</textarea></div>
    <div id="budget"></div>
    ${hist.length ? `<div class="h2">Нещодавно оцінював</div><div class="hscroll">${hist.slice(0, 12).map((h, k) => `<button class="hcard" data-h="${k}">
      <img src="${h.thumb}" alt=""><b>${esc(h.r.score)}/10</b><span>${esc(h.r.verdict)}</span></button>`).join('')}</div>` : ''}`;
  const toggle = (id, key) => { state[key] = !state[key]; const c = $('#' + id); c.style.display = state[key] ? 'block' : 'none'; if (state[key]) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  $('#storeTile').onclick = () => storeSheet();
  $('#evalTile').onclick = () => { state.evalOpen = !(state.evalOpen || shopPhotos.length || state.shopUrl); $('#evalCard').style.display = state.evalOpen ? 'block' : 'none'; if (state.evalOpen) $('#evalCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  $('#searchTile').onclick = () => { toggle('searchCard', 'searchOpen'); if (state.searchOpen) setTimeout(() => $('#q')?.focus(), 300); };
  $('#wishTile').onclick = () => { state.shopTab = 'wish'; window.scrollTo(0, 0); viewShop(); };
  $('#pick').onclick = shopPick;
  $('#clr').onclick = () => { shopPhotos = []; state.shopUrl = ''; state.evalOpen = false; state.evalRes = null; viewShop(); };
  $('#shopUrl').oninput = (e) => { state.shopUrl = e.target.value.trim(); };
  $('#findLook').onclick = () => findLookSheet();
  $('#nextBuy').onclick = () => nextBuySheet();
  $('#gapTile').onclick = () => styleGapSheet();
  $('#eval').onclick = () => {
    const url = ($('#shopUrl').value || '').trim();
    if (!shopPhotos.length && !/^https?:\/\//.test(url)) return toast('Додай фото речі або встав посилання');
    shopEvaluate($('#price').value, $('#note').value, url);
  };
  drawEval();
  renderBudget();
  bindShopSeg();
  m.querySelectorAll('[data-pick-kind]').forEach((b) => (b.onclick = () => pickerSheet(b.dataset.pickKind)));
  const saveReqs = async () => {
    const p = state.profile;
    p.shopReqs = [...document.querySelectorAll('#reqChips [data-req].on')].map((b) => b.dataset.req);
    p.shopNote = ($('#reqNote')?.value || '').trim();
    p.shopNotes = [...p.shopReqs, p.shopNote].filter(Boolean).join('; ');
    await saveProfile();
  };
  $('#reqChips').onclick = (e) => { const b = e.target.closest('[data-req]'); if (!b) return; b.classList.toggle('on'); saveReqs(); };
  $('#reqNote').onchange = saveReqs;
  $('#find').onclick = async () => {
    await saveReqs();
    const q = $('#q').value.trim();
    if (!q) return;
    const st = (await kv.get('favStores')) || [];
    const budget = +($('#qBudget')?.value || 0);
    openChatWith(`Знайди мені в інтернеті: ${q}.${budget ? ` БЮДЖЕТ: не дорожче ${budget} грн за річ (з урахуванням знижок; дорожчі не пропонуй, хіба один варіант, якщо він справді вартий доплати, — і познач це).` : ''}${st.length ? ` Шукай ТІЛЬКИ в магазинах: ${st.join(', ')}.` : ''} ${state.profile.shopNotes ? ` МОЇ ВИМОГИ (обов'язково): ${state.profile.shopNotes}.` : ''} Дай 3-5 варіантів із цінами й посиланнями на конкретні товари, де є мій розмір і довжина, який розмір брати і як вписати в мій гардероб.`);
  };
  storeChips($('#findStores'));
  m.querySelectorAll('[data-h]').forEach((b) => (b.onclick = () => { const h = hist[+b.dataset.h]; showShopResult(h.r, h.photo || h.thumb, h.price); $('#res').scrollIntoView({ behavior: 'smooth' }); }));
}

// ---------- Сумки ----------
// Галочка «з сумкою»: якщо ще не знаємо, які сумки подобаються — спершу просимо фото прикладів (один раз)
async function bagToggle(cb, after, noRemember = false) {
  if (cb.checked && !state.profile.bagStyle && !state.items.some((x) => x.accType === 'Сумка / рюкзак')) {
    cb.checked = false;
    toast('Спершу покажи Максу кілька сумок, які подобаються');
    return bagsSheet(() => { cb.checked = true; if (!noRemember) localStorage.setItem('fitly_bag', '1'); after && after(); });
  }
  if (!noRemember) localStorage.setItem('fitly_bag', cb.checked ? '1' : '0');
  after && after();
}

// ---------- Доглядова косметика: аналіз Макса ----------
async function careSheet(fresh = false) {
  const care = state.items.filter((i) => kindOf(i.category) === 'care');
  const s = sheet(`<div class="h" style="margin-top:0">Мій догляд</div><div id="careBox"></div>`);
  const box = $('#careBox', s.el);
  if (!care.length) { box.innerHTML = '<div class="sub">Додай у гардероб засоби в розділ «Доглядова косметика» — сфотографуй баночку чи тюбик, Макс розпізнає.</div>'; return; }
  let r = fresh ? null : await kv.get('careAnalysis');
  const ids = care.map((i) => i.id).sort().join(',');
  if (!r || r.ids !== ids) {
    box.innerHTML = loading('Макс розбирає твою косметику…');
    try {
      r = { ...(await ai.analyzeCare({ profile: state.profile, items: care })), ids, date: today() };
      await kv.set('careAnalysis', r);
    } catch (e) { box.innerHTML = errBox(e); return; }
  }
  const V = (v) => /^Користу/i.test(v) ? 'ok' : /^Не потр|^Замін/i.test(v) ? 'bad' : '';
  const steps = (a) => (a || []).length ? `<ol style="margin:6px 0 0;padding-left:20px">${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : '<div class="sub">—</div>';
  box.innerHTML = `${r.summary ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(r.summary)}</div></div>` : ''}
    ${(r.items || []).map((x) => { const it = itemById(x.id); return `<div class="card"><div class="row" style="gap:10px;align-items:flex-start">
      ${it ? `<img src="${it.img || NOPHOTO}" alt="" style="width:52px;height:52px;object-fit:contain;background:#fff;border-radius:10px;flex:none">` : ''}
      <div style="flex:1"><b>${esc(it?.name || x.id)}</b><div class="${V(x.verdict)}" style="font-weight:600;margin-top:2px">${esc(x.verdict)}</div>
      <div class="sub" style="margin-top:4px;color:var(--ink)">${esc(x.why)}</div>${x.how ? `<div class="sub" style="margin-top:4px">Як: ${esc(x.how)}</div>` : ''}</div></div></div>`; }).join('')}
    <div class="card"><b>Ранок</b>${steps(r.morning)}<b style="display:block;margin-top:10px">Вечір</b>${steps(r.evening)}</div>
    ${(r.missing || []).length ? `<div class="card"><b>Чого бракує — варто купити</b>${r.missing.map((m) => `<div style="margin-top:8px"><b>${esc(m.name)}</b>${m.price ? ` · ${esc(m.price)}` : ''}<div class="sub">${esc(m.why)}</div>${m.url ? `<a class="sub" href="${esc(m.url)}" target="_blank" rel="noopener">Відкрити →</a>` : ''}</div>`).join('')}</div>` : ''}
    ${(r.dont_buy || []).length ? `<div class="card"><b>Не варто купувати</b><ul style="margin:6px 0 0;padding-left:18px">${r.dont_buy.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    <div class="sub" style="text-align:center;margin-top:6px">Аналіз від ${esc(r.date || '')}</div>
    <button class="btn full" style="margin-top:8px" id="careRe">Проаналізувати заново</button>`;
  $('#careRe', s.el).onclick = () => { s.close(); careSheet(true); };
}

// ---------- Мій стиль: усі скріни (кожен — окремий запис, щоб синхронізувалися по одному) ----------
async function addStyleShots(photos) {
  const ids = (await kv.get('styleShots')) || [];
  for (const ph of photos) {
    const id = 'shot_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const blob = await (await fetch(ph)).blob();
    await kv.set(id, { img: await fileToJpeg(blob, 720, 0.78), date: today() });
    ids.push(id);
  }
  await kv.set('styleShots', ids);
}

async function styleGallery() {
  const p = state.profile;
  const ids = (await kv.get('styleShots')) || [];
  const shots = (await Promise.all(ids.map(async (id) => ({ id, ...((await kv.get(id)) || {}) })))).filter((x) => x.img).reverse();
  const bags = (await kv.get('bagRefs')) || [];
  const list = (arr) => (arr || []).length ? `<ul style="margin:6px 0 0;padding-left:18px">${arr.slice().reverse().map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<div class="sub">—</div>';
  const s = sheet(`<div class="h" style="margin-top:0">Мій стиль</div>
    ${p.styleProfile ? `<div class="card"><b>Що Макс зрозумів</b><div class="sub" style="margin-top:6px;color:var(--ink)">${esc(p.styleProfile)}</div></div>` : ''}
    <div class="between" style="margin-top:12px"><b>Мої скріни (${shots.length})</b><button class="btn sm" id="sgAdd">+ Додати</button></div>
    ${shots.length ? `<div class="shots">${shots.map((x) => `<button class="shot" data-id="${x.id}"><img src="${x.img}" alt="" loading="lazy"><span>${esc(x.date || '')}</span></button>`).join('')}</div>`
      : '<div class="sub" style="margin-top:6px">Тут будуть усі скріни outfits, які ти завантажиш.</div>'}
    <div class="card" style="margin-top:12px"><b>Сумки, які подобаються (${bags.length})</b>
      ${bags.length ? `<div class="thumbs">${bags.map((r) => `<img src="${r}" alt="" data-big="1">`).join('')}</div>` : '<div class="sub">—</div>'}
      ${p.bagStyle ? `<div class="sub" style="margin-top:6px;color:var(--ink)">${esc(p.bagStyle)}</div>` : ''}</div>
    <div class="card"><b>Свайпи: подобалось</b>${list(p.swipeLikes)}<b style="display:block;margin-top:10px">Не подобалось</b>${list(p.swipeDislikes)}</div>
    ${p.firmLikes ? `<div class="card"><b>Що я люблю</b><div class="sub" style="margin-top:6px;color:var(--ink)">${esc(p.firmLikes)}</div></div>` : ''}`);
  s.el.querySelectorAll('[data-big]').forEach((im) => (im.onclick = () => sheet(`<img class="preview" src="${im.src}" alt="" style="aspect-ratio:auto">`)));
  s.el.querySelectorAll('.shot').forEach((b) => (b.onclick = () => {
    const x = shots.find((z) => z.id === b.dataset.id);
    const v = sheet(`<img class="preview" src="${x.img}" alt="" style="aspect-ratio:auto"><div class="sub" style="margin-top:6px">Додано ${esc(x.date || '')}</div>
      <div class="btns"><button class="btn" id="shAsk">Повторити цей outfit</button><button class="btn" id="shDel">Видалити</button></div>`);
    $('#shDel', v.el).onclick = async () => {
      if (!confirm('Видалити цей скрін?')) return;
      await kv.set('styleShots', ((await kv.get('styleShots')) || []).filter((i) => i !== x.id));
      await db.del('kv', x.id);
      v.close(); s.close(); styleGallery();
    };
    $('#shAsk', v.el).onclick = () => { v.close(); s.close(); openChatWith('Хочу outfit як на цьому скріні — що з мого гардероба підійде і чого бракує?', [x.img]); };
  }));
  $('#sgAdd', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    const photos = [];
    for (const f of files) photos.push(await fileToJpeg(f, 900, 0.8));
    await addStyleShots(photos);
    s.close(); styleGallery();
    toast(`Збережено ${photos.length} скрін(и). Макс вивчає смак…`);
    try {
      const r = await ai.analyzeStyle({ profile: p, photos: photos.slice(0, 12) });
      p.styleProfile = `${r.summary} Стилі: ${r.styles.join(', ')}. Кольори: ${r.colors.join(', ')}. Силуети: ${r.silhouettes}. Ключові речі: ${r.key_items.join(', ')}. Уникати: ${r.avoid.join(', ')}.`;
      await saveProfile();
      toast('Твій стиль оновлено');
    } catch (e) { toast(e.message || 'Макс не зміг проаналізувати'); }
  };
}

async function bagsSheet(onDone) {
  const p = state.profile;
  const refs = (await kv.get('bagRefs')) || [];
  const s = sheet(`<div class="h" style="margin-top:0">Сумки, які подобаються</div>
    <div class="sub">Кинь кілька фото чоловічих сумок на плече, які тобі подобаються (скріни з магазинів, TikTok). Це потрібно один раз — далі Макс підбиратиме сумку до outfit сам.</div>
    <div class="thumbs" id="bgTh">${refs.map((r) => `<img src="${r}" alt="">`).join('')}</div>
    <div class="sub" id="bgSt" style="margin-top:8px;color:var(--ink)">${esc(p.bagStyle || '')}</div>
    <button class="btn pri full" style="margin-top:10px" id="bgAdd">${I.cam} Додати фото сумок</button>
    ${p.bagStyle ? '<button class="btn sm full" style="margin-top:8px" id="bgClear">Очистити</button>' : ''}`);
  $('#bgAdd', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    const photos = [];
    for (const f of files.slice(0, 6)) photos.push(await fileToJpeg(f, 900, 0.85));
    $('#bgSt', s.el).innerHTML = loading('Макс вивчає твій смак у сумках…');
    try {
      p.bagStyle = await ai.analyzeBags({ profile: p, photos });
      const thumbs = [...refs];
      for (const ph of photos) thumbs.push(await shrink(ph));
      await kv.set('bagRefs', thumbs.slice(-8));
      await saveProfile();
      $('#bgSt', s.el).textContent = p.bagStyle;
      $('#bgTh', s.el).innerHTML = thumbs.slice(-8).map((r) => `<img src="${r}" alt="">`).join('');
      toast('Запам\'ятав, які сумки тобі подобаються');
      if (onDone) { s.close(); onDone(); }
    } catch (e) { $('#bgSt', s.el).innerHTML = errBox(e); }
  };
  $('#bgClear', s.el) && ($('#bgClear', s.el).onclick = async () => { p.bagStyle = ''; await kv.set('bagRefs', []); await saveProfile(); localStorage.setItem('fitly_bag', '0'); s.close(); toast('Очищено'); });
}

// ---------- Що купити зараз ----------
function matchRow(mt, key) {
  const ok = /^є/.test(mt.in_stock || '');
  return `<div class="row" style="gap:10px;padding:10px 0;border-top:1px solid var(--line);margin-top:8px;align-items:flex-start">
    <img src="${esc(mt.image_url || NOPHOTO)}" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:10px;background:#fff;flex:none">
    <div style="flex:1;min-width:0"><div style="font-size:14px"><b>${esc(mt.store || '')}</b> · ${esc(mt.name || '')}</div>
      <div class="sub" style="font-size:12.5px">${esc(mt.price || '')}${mt.in_stock ? ` · <span class="${ok ? 'ok' : /немає/.test(mt.in_stock) ? 'bd' : 'wr'}">${esc(mt.in_stock)}</span>` : ''}</div>
      ${mt.size_note ? `<div class="sub" style="font-size:12px">${esc(mt.size_note)}</div>` : ''}
      <div class="row" style="gap:8px;margin-top:6px">${mt.url ? `<a class="btn sm" href="${esc(mt.url)}" target="_blank" rel="noopener">Купити тут →</a>` : ''}<button class="btn sm" data-wish="${key}">♡ В бажане</button></div></div></div>`;
}
async function addMatchToWish(mt, fallbackName) {
  if (!mt.url) return toast('Немає посилання на цю річ');
  const list = (await kv.get('wishlist')) || [];
  let img = mt.image_url || '';
  if (img) img = await downloadImage(img).catch(() => img);
  const price = num(mt.price) || null;
  list.unshift({ id: uid(), url: mt.url, name: `${mt.store || ''} ${mt.name || fallbackName}`.trim(), img, currency: 'грн',
    history: price ? [{ date: today(), price }] : [], lastCheck: today(), fitNote: mt.size_note || '' });
  await kv.set('wishlist', list);
}

async function nextBuySheet(auto = null) {
  const s = sheet(`<div class="h" style="margin-top:0">Що купити зараз</div>
    <div class="sub">Макс подивиться на твій гардероб, сезон і стиль і знайде найпотрібнішу річ — там, де є твій розмір</div>
    <div id="nbStores"></div>
    <label class="f">Бюджет (необов'язково)</label><input id="nbBudget" placeholder="до 2500 грн">
    <button class="btn pri full" style="margin-top:12px" id="nbGo">Знайти</button><div id="nbRes"></div>`);
  storeChips($('#nbStores', s.el));
  $('#nbGo', s.el).onclick = async () => {
    const res = $('#nbRes', s.el);
    const st = stopper();
    res.innerHTML = `<div class="card">${loading('Макс аналізує гардероб і перевіряє розміри в магазинах…')}<div class="sub" style="text-align:center">1–2 хвилини</div>${st.html}</div>`;
    st.bind(res);
    try {
      const month = new Date().getMonth();
      const season = [11, 0, 1].includes(month) ? 'зима' : [2, 3, 4].includes(month) ? 'весна' : [5, 6, 7].includes(month) ? 'літо' : 'осінь';
      const budget = $('#nbBudget', s.el).value.trim(), stores = (await kv.get('favStores')) || [];
      const r = await job('nextBuy', { budget }, () => ai.nextBuy({ signal: st.signal, profile: state.profile, items: state.items, stores, budget, season }));
      const picks = Array.isArray(r.picks) ? r.picks : [];
      res.innerHTML = picks.map((p, a) => `<div class="card"><b>${a + 1}. ${esc(p.what)}</b>
          <div class="sub" style="color:var(--ink);margin-top:4px">${esc(p.why || '')}</div>
          ${p.size ? `<div class="sub" style="margin-top:4px"><b>Твій розмір:</b> ${esc(p.size)}</div>` : ''}
          ${(p.matches || []).map((mt, b) => matchRow(mt, `${a}_${b}`)).join('') || '<div class="sub" style="margin-top:6px">Твого розміру в наявності не знайшлось</div>'}</div>`).join('')
        + (r.tip ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(r.tip)}</div></div>` : '');
      res.querySelectorAll('[data-wish]').forEach((btn) => (btn.onclick = async () => {
        const [a, b] = btn.dataset.wish.split('_').map(Number);
        await addMatchToWish(picks[a].matches[b], picks[a].what);
        btn.textContent = '✓ У бажаному'; btn.disabled = true;
      }));
    } catch (e) { res.innerHTML = stoppedBox(e); }
  };
  if (auto) { $('#nbBudget', s.el).value = auto.budget || ''; $('#nbGo', s.el).click(); }
}

// ---------- Чого бракує для конкретного стилю ----------
// Аналіз — швидкий, без інтернету; магазини шукаємо окремо для тієї речі, яку вибереш. Результат зберігається для кожного стилю.
const GAPS = 'styleGaps';
async function styleGapSheet(style = '', auto = null) {
  const all = async () => (await kv.get(GAPS)) || {};
  const saved = await all();
  const names = [...new Set([...Object.keys(saved), ...STYLES])];
  let run = null;
  const s = sheet(`<div class="h" style="margin-top:0">Чого бракує для стилю</div>
    <div class="sub">Обери стиль — Макс порівняє з ним твій гардероб і скаже, яких речей не вистачає саме для нього</div>
    <div class="chips" id="sgaSt" style="flex-wrap:wrap">${names.map((n) => `<button type="button" class="chip" data-st="${esc(n)}">${esc(n)}${saved[n] ? ' ✓' : ''}</button>`).join('')}</div>
    <label class="f" for="sgaOwn">Або свій (необов'язково)</label><input id="sgaOwn" placeholder="Напр.: як у Девіда Бекхема, італійський літній">
    <label class="f" for="sgaBud">Бюджет за річ (необов'язково)</label><input id="sgaBud" placeholder="до 2500 грн">
    <button class="btn pri full" style="margin-top:12px" id="sgaGo">Чого мені бракує?</button><div id="sgaRes"></div>`);
  const res = $('#sgaRes', s.el), own = $('#sgaOwn', s.el);
  const mark = () => s.el.querySelectorAll('[data-st]').forEach((b) => b.classList.toggle('on', b.dataset.st === style));
  const put = async (name, g) => { const a = await all(); a[name] = g; await kv.set(GAPS, a); };
  const show = (name, g) => {
    const { r } = g;
    g.done ||= []; g.found ||= {};
    const pct = Math.max(0, Math.min(100, r.ready));
    const pics = (ids) => ids.map(itemById).filter(Boolean).map((x) => `<img src="${x.img || NOPHOTO}" alt="${esc(x.name)}" title="${esc(x.name)}">`).join('');
    res.innerHTML = `<div class="card"><div class="between"><b>${esc(name)}</b><span class="sub">готовий на ${pct}%</span></div>${progressBar(pct)}
        <div style="margin-top:8px">${esc(r.summary)}</div><div class="sub" style="margin-top:6px">Аналіз від ${esc(g.date)}</div></div>
      <div class="h2">Чого бракує</div>
      ${r.need.map((n, i) => { const done = g.done.includes(i); return `<div class="card" style="${done ? 'opacity:.6' : ''}"><div class="between"><b>${done ? '✓ ' : ''}${i + 1}. ${esc(n.what)}</b><span class="sub ${n.priority === 'Спершу' ? 'bd' : n.priority === 'Потім' ? 'wr' : ''}" style="flex:none">${esc(n.priority)}</span></div>
        <div style="margin-top:4px;font-size:14px">${esc(n.spec)}</div><div class="sub" style="margin-top:4px">${esc(n.why)}</div>
        ${n.size ? `<div class="sub" style="margin-top:4px"><b>Твій розмір:</b> ${esc(n.size)}</div>` : ''}
        ${n.wear_ids.length ? `<div class="sub" style="margin-top:8px">З чим носити</div><div class="outfit" style="margin-top:4px">${pics(n.wear_ids)}</div>` : ''}
        <div data-fr="${i}">${(g.found[i] || []).map((mt, k) => matchRow(mt, `${i}_${k}`)).join('')}</div>
        <div class="btns"><button class="btn sm" data-done="${i}">${done ? 'Ще не маю' : 'Вже маю / купив'}</button>${done ? '' : `<button class="btn sm pri" data-find="${i}">${g.found[i] ? 'Шукати ще раз' : 'Знайти, де купити'}</button>`}</div></div>`; }).join('')
        || '<div class="card sub">Усе головне для цього стилю в тебе вже є</div>'}
      ${r.have.length ? `<div class="h2">Що вже пасує</div><div class="card">${r.have.map((h) => { const x = itemById(h.id); return x ? `<div class="row" style="gap:10px;padding:6px 0"><img src="${x.img || NOPHOTO}" alt="" style="width:44px;height:44px;object-fit:contain;background:#fff;border-radius:8px;flex:none"><div><div style="font-size:14px">${esc(x.name)}</div><div class="sub" style="font-size:12px">${esc(h.why)}</div></div></div>` : ''; }).join('')}</div>` : ''}
      ${r.outfits.length ? `<div class="h2">Можеш вдягнути вже зараз</div>${r.outfits.map((o, i) => `<div class="card"><b>${esc(o.title)}</b><div class="outfit">${pics(o.item_ids)}</div><button class="btn sm full" style="margin-top:8px" data-keep="${i}">♡ Зберегти в «Мої outfits»</button></div>`).join('')}` : ''}
      ${r.avoid ? `<div class="card"><b>Що ламає цей стиль</b><div class="sub" style="margin-top:4px;color:var(--ink)">${esc(r.avoid)}</div></div>` : ''}
      ${r.tip ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(r.tip)}</div></div>` : ''}`;
    res.querySelectorAll('[data-done]').forEach((b) => (b.onclick = async () => { const i = +b.dataset.done; g.done = g.done.includes(i) ? g.done.filter((x) => x !== i) : [...g.done, i]; await put(name, g); show(name, g); }));
    res.querySelectorAll('[data-keep]').forEach((b) => (b.onclick = async () => {
      const o = r.outfits[+b.dataset.keep], list = await myOutfits(), k = [...o.item_ids].sort().join();
      if (!list.some((m) => [...m.ids].sort().join() === k)) await kv.set('myOutfits', [{ id: uid(), date: today(), title: o.title, ids: o.item_ids, byMax: true }, ...list]);
      b.textContent = '✓ Є в «Моїх outfits»'; b.disabled = true;
    }));
    res.querySelectorAll('[data-wish]').forEach((b) => (b.onclick = async () => { const [i, k] = b.dataset.wish.split('_').map(Number); await addMatchToWish(g.found[i][k], r.need[i].what); b.textContent = '✓ У бажаному'; b.disabled = true; }));
    res.querySelectorAll('[data-find]').forEach((b) => (b.onclick = () => find(name, g, +b.dataset.find)));
  };
  const find = async (name, g, i) => {
    if (run) return toast('Макс ще шукає попередню річ');
    const st = run = stopper();
    const slot = res.querySelector(`[data-fr="${i}"]`);
    slot.innerHTML = `${loading('Макс шукає й перевіряє твій розмір…')}${st.html}`;
    st.bind(slot);
    try {
      const stores = (await kv.get('favStores')) || [];
      const m = await job('styleGap', { style: name, find: i, budget: $('#sgaBud', s.el).value.trim() }, () => ai.findPiece({ signal: st.signal, profile: state.profile, items: state.items, piece: g.r.need[i], style: name, stores, budget: $('#sgaBud', s.el).value.trim() }));
      run = null;
      if (!m.length) { slot.innerHTML = '<div class="sub" style="margin-top:6px">Твого розміру в наявності не знайшлось</div>'; return; }
      g.found[i] = m; await put(name, g);
      if (style === name) show(name, g);
    } catch (e) { run = null; slot.innerHTML = e.message === 'Зупинено' ? '' : errBox(e); }
  };
  const pick = async (name) => {
    if (run) return toast('Макс ще працює — зачекай або зупини');
    style = name; mark();
    const g = (await all())[name];
    $('#sgaGo', s.el).textContent = g ? 'Порівняти ще раз' : 'Чого мені бракує?';
    if (g) { show(name, g); if (!auto) res.scrollIntoView({ behavior: 'smooth', block: 'start' }); } else res.innerHTML = '';
  };
  $('#sgaSt', s.el).onclick = (e) => { const b = e.target.closest('[data-st]'); if (b) { own.value = ''; pick(b.dataset.st); } };
  own.oninput = () => { style = own.value.trim(); mark(); $('#sgaGo', s.el).textContent = 'Чого мені бракує?'; };
  const go = async () => {
    if (run) return toast('Макс ще працює — зачекай або зупини');
    if (!style) return toast('Спершу обери стиль');
    if (state.items.length < 3) return toast('Додай хоча б кілька речей у гардероб');
    const name = style, st = run = stopper(), budget = $('#sgaBud', s.el).value.trim();
    res.innerHTML = `<div class="card">${loading(`Макс порівнює гардероб зі стилем «${name}»…`)}<div class="sub" style="text-align:center">До хвилини. Можна згорнути програму — не зіб'ється</div>${st.html}</div>`;
    st.bind(res);
    res.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      const r = await job('styleGap', { style: name, budget }, () => ai.styleGap({ signal: st.signal, profile: state.profile, items: state.items, style: name, budget }));
      run = null;
      const g = { date: today(), r, done: [], found: {} };
      await put(name, g);
      show(name, g);
      res.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#sgaGo', s.el).textContent = 'Порівняти ще раз';
    } catch (e) { run = null; res.innerHTML = stoppedBox(e); }
  };
  $('#sgaGo', s.el).onclick = go;
  if (style) { if (!STYLES.includes(style) && !saved[style]) own.value = style; await pick(style); }
  if (auto) {
    $('#sgaBud', s.el).value = auto.budget || '';
    if (auto.find === undefined) go(); else if (saved[style]) find(style, (await all())[style], auto.find);
  }
}

// ---------- Бажані outfits (з TikTok тощо): що лишилось купити ----------
const outfitProgress = (o) => { const n = o.items.length; const have = o.items.filter((x) => x.have).length; return { n, have, left: n - have, pct: n ? Math.round((have / n) * 100) : 0 }; };
const progressBar = (pct) => `<div style="height:8px;background:var(--chip);border-radius:4px;overflow:hidden;margin-top:6px"><div style="height:100%;width:${pct}%;background:${pct >= 100 ? 'var(--good)' : 'var(--accent)'}"></div></div>`;

async function saveWishOutfit(photo, r, stores) {
  const list = (await kv.get('wishOutfits')) || [];
  const id = uid();
  list.unshift({ id, date: today(), photo: photo ? await fileToJpeg(await (await fetch(photo)).blob(), 1000, 0.85) : '', stores,
    title: r.title || 'Outfit', suits: r.suits, why: r.why, buy: r.buy, total: r.total, tip: r.tip,
    items: r.items.map((it) => ({ ...it, have: !!(it.have_id && itemById(it.have_id)) })) });
  await kv.set('wishOutfits', list);
  return id;
}

async function renderWishOutfits() {
  const box = $('#wishOutfits');
  if (!box) return;
  const list = (await kv.get('wishOutfits')) || [];
  box.innerHTML = `<div class="card"><div class="between"><b>Бажані outfits</b><button class="btn sm" id="woAdd">+ Додати</button></div>
    ${!list.length ? '<div class="sub" style="margin-top:4px">Кидай сюди outfits з TikTok, які сподобались — Макс знайде, де купити кожну річ, скаже, чи пасує тобі, і покаже, скільки лишилось докупити.</div>'
      : list.map((o) => { const pr = outfitProgress(o); return `<button class="row" data-wo="${o.id}" style="width:100%;text-align:left;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)">
        <img src="${o.photo || NOPHOTO}" alt="" style="width:58px;height:74px;object-fit:cover;border-radius:10px;flex:none">
        <div style="flex:1;min-width:0"><div style="font-size:14px"><b>${esc(o.title)}</b>${o.suits ? ` <span class="sub ${o.suits === 'Так' ? 'ok' : o.suits === 'Ні' ? 'bd' : 'wr'}">· ${esc(o.suits === 'Так' ? 'пасує' : o.suits === 'Ні' ? 'не пасує' : 'частково')}</span>` : ''}</div>
          <div class="sub" style="font-size:12.5px">${pr.left ? `лишилось купити ${pr.left} з ${pr.n}` : '✓ можеш повторити повністю'}${o.total && pr.left ? ' · ≈ ' + esc(o.total) : ''}</div>
          ${progressBar(pr.pct)}</div></button>`; }).join('')}</div>`;
  $('#woAdd').onclick = () => findLookSheet(true);
  box.querySelectorAll('[data-wo]').forEach((b) => (b.onclick = () => wishOutfitSheet(b.dataset.wo)));
}

async function wishOutfitSheet(id) {
  const list = (await kv.get('wishOutfits')) || [];
  const o = list.find((x) => x.id === id);
  if (!o) return;
  const save = async () => { await kv.set('wishOutfits', list); renderWishOutfits(); };
  const s = sheet('<div id="wo"></div>');
  const draw = () => {
    const pr = outfitProgress(o);
    $('#wo', s.el).innerHTML = `${o.photo ? `<img class="preview" src="${o.photo}" alt="" style="aspect-ratio:auto;max-height:420px;object-fit:contain">` : ''}
      <div class="h" style="font-size:19px">${esc(o.title)}</div>
      <div class="card"><div class="between"><b>${pr.left ? `Лишилось купити ${pr.left} з ${pr.n}` : '✓ Усе є — можеш повторити'}</b><span class="sub">${pr.pct}%</span></div>${progressBar(pr.pct)}
        ${o.total && pr.left ? `<div class="sub" style="margin-top:6px">Приблизно: ${esc(o.total)}</div>` : ''}</div>
      ${o.suits ? `<div class="card"><b class="${o.suits === 'Так' ? 'ok' : o.suits === 'Ні' ? 'bd' : 'wr'}">${o.suits === 'Так' ? 'Тобі пасує' : o.suits === 'Ні' ? 'Тобі не дуже пасує' : 'Пасує частково'}</b>
        <div class="sub" style="color:var(--ink);margin-top:4px">${esc(o.why || '')}</div>
        ${o.buy ? `<div style="margin-top:8px"><b>Чи купувати</b><div class="sub" style="color:var(--ink);margin-top:3px">${esc(o.buy)}</div></div>` : ''}</div>` : ''}
      ${o.items.map((it, a) => `<div class="card"><div class="between"><b>${it.have ? '✓ ' : ''}${esc(it.what)}</b>
          <button class="btn sm" data-have="${a}">${it.have ? 'Ще не маю' : 'Вже маю / купив'}</button></div>
        <div class="sub">${esc(it.details || '')}${it.have && it.have_id && itemById(it.have_id) ? ` · у гардеробі: ${esc(itemById(it.have_id).name)}` : ''}</div>
        ${!it.have ? (it.matches || []).map((mt) => `<div class="row" style="gap:10px;padding:8px 0;border-top:1px solid var(--line);margin-top:8px">
          <img src="${esc(mt.image_url || NOPHOTO)}" alt="" style="width:52px;height:52px;object-fit:cover;border-radius:8px;background:#fff;flex:none">
          <div style="flex:1;min-width:0"><div style="font-size:13.5px"><b>${esc(mt.store || '')}</b> · ${esc(mt.name || '')}</div>
            <div class="sub" style="font-size:12px">${esc(mt.price || '')}${mt.similarity ? ' · ' + esc(mt.similarity) : ''}${mt.size_note ? ' · ' + esc(mt.size_note) : ''}</div></div>
          ${mt.url ? `<a class="btn sm" href="${esc(mt.url)}" target="_blank" rel="noopener">→</a>` : ''}</div>`).join('') : ''}</div>`).join('')}
      ${o.tip ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(o.tip)}</div></div>` : ''}
      <div class="btns"><button class="btn" id="woAsk">Спитати Макса</button><button class="btn" id="woTry">Як на мені</button></div>
      <div class="btns"><button class="btn" id="woRefresh">Оновити пошук</button><button class="btn danger" id="woDel">Видалити</button></div>`;
    s.el.querySelectorAll('[data-have]').forEach((b) => (b.onclick = async () => {
      const it = o.items[+b.dataset.have];
      if (it.have) { it.have = false; it.have_id = ''; await save(); return draw(); }
      // Позначити як «є»: прив'язати річ з гардероба (або просто позначити)
      pickItem(null, [], async (nid) => { it.have = true; it.have_id = nid; await save(); draw(); });
      const sheets = document.querySelectorAll('.sheet');
      sheets[sheets.length - 1].insertAdjacentHTML('afterbegin', '<button class="btn sm full" id="justHave" style="margin-bottom:10px">Просто позначити як «є» (без вибору речі)</button>');
      document.querySelector('#justHave').onclick = async () => { document.querySelectorAll('.sheet-bg')[document.querySelectorAll('.sheet-bg').length - 1].remove(); it.have = true; await save(); draw(); };
    }));
    $('#woAsk', s.el).onclick = () => { s.close(); openChatWith(`Подивись мій бажаний outfit «${o.title}»: ${o.items.map((x) => x.what + (x.have ? ' (є)' : ' (немає)')).join(', ')}. Як найкраще його повторити з тим, що в мене є, і що купити в першу чергу?`); };
    $('#woTry', s.el).onclick = () => {
      const top = o.items.find((x) => !x.have && x.matches?.[0]?.image_url);
      if (!top) return toast('Немає фото речей для примірки');
      toast('Готую фото речі…');
      downloadImage(top.matches[0].image_url).then((g) => tryOnFlow(g, top.what)).catch(() => toast('Фото речі з магазину не скачалось'));
    };
    $('#woRefresh', s.el).onclick = async () => {
      if (!o.photo) return toast('Немає фото цього outfit');
      $('#woRefresh', s.el).innerHTML = '<span class="spin"></span>';
      try {
        const r = await ai.findLook({ profile: state.profile, items: state.items, photos: [o.photo], stores: o.stores || [] });
        Object.assign(o, { title: r.title || o.title, suits: r.suits, why: r.why, buy: r.buy, total: r.total, tip: r.tip,
          items: r.items.map((it) => ({ ...it, have: !!(it.have_id && itemById(it.have_id)) })) });
        await save(); draw(); toast('Оновлено');
      } catch (e) { toast(e.message); draw(); }
    };
    $('#woDel', s.el).onclick = async () => {
      if (!confirm('Видалити цей outfit з бажаного?')) return;
      list.splice(list.indexOf(o), 1); await save(); s.close();
    };
  };
  draw();
}

// ---------- Вибір магазинів (запам'ятовується) ----------
async function storeChips(box) {
  if (!box) return;
  let sel = (await kv.get('favStores')) || [];
  const draw = () => {
    box.innerHTML = `<label class="f">Де шукати ${sel.length ? `(${sel.length})` : '(усі магазини)'}</label>
      <div class="chips" style="flex-wrap:wrap;margin:0">${Object.keys(ai.STORES).map((n) => `<button type="button" class="chip ${sel.includes(n) ? 'on' : ''}" data-store="${esc(n)}">${esc(n)}</button>`).join('')}
      ${sel.length ? '<button type="button" class="chip" data-store-clear="1">✕ усі</button>' : ''}</div>`;
    box.querySelectorAll('[data-store]').forEach((b) => (b.onclick = async () => {
      const n = b.dataset.store;
      sel = sel.includes(n) ? sel.filter((x) => x !== n) : [...sel, n];
      await kv.set('favStores', sel); draw();
    }));
    const c = box.querySelector('[data-store-clear]');
    if (c) c.onclick = async () => { sel = []; await kv.set('favStores', sel); draw(); };
  };
  draw();
}

// ---------- Повторити outfit з фото ----------
async function findLookSheet(saveMode = false, auto = null) {
  let photos = auto?.photos || [];
  const s = sheet(`<div class="h" style="margin-top:0">${saveMode ? 'Додати outfit у Бажане' : 'Повторити outfit'}</div>
    <div class="sub">Кинь скрін outfit або речі — Макс визначить кожну річ і знайде, де купити таку саму</div>
    <button class="btn full" style="margin-top:10px" id="flPick">${I.cam} Вибрати фото</button>
    <div class="thumbs" id="flTh"></div>
    <div id="flStores"></div>
    <label class="f">Що саме шукати (необов'язково)</label><input id="flNote" placeholder="Напр.: тільки кофту / весь outfit">
    <label class="f">Бюджет за річ (необов'язково)</label><input id="flBudget" placeholder="до 2000 грн">
    <button class="btn pri full" style="margin-top:12px" id="flGo">Знайти в магазинах</button><div id="flRes"></div>`);
  storeChips($('#flStores', s.el));
  $('#flPick', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true });
    for (const f of files.slice(0, 3)) photos.push(await fileToJpeg(f, 1600, 0.9));
    photos = photos.slice(-3);
    $('#flTh', s.el).innerHTML = photos.map((p) => `<img src="${p}" alt="">`).join('');
  };
  $('#flGo', s.el).onclick = async () => {
    if (!photos.length) return toast('Спершу вибери фото');
    const res = $('#flRes', s.el);
    const stores = (await kv.get('favStores')) || [];
    const st = stopper();
    res.innerHTML = `<div class="card">${loading(stores.length ? `Макс шукає в ${stores.join(', ')}…` : 'Макс визначає речі й шукає в магазинах…')}<div class="sub" style="text-align:center">Це може зайняти 1–2 хвилини</div>${st.html}</div>`;
    st.bind(res);
    try {
      const note = $('#flNote', s.el).value.trim(), budget = $('#flBudget', s.el).value.trim();
      const r = await job('findLook', { saveMode, photos, note, budget }, () => ai.findLook({ signal: st.signal, profile: state.profile, items: state.items, photos, stores, note, budget }));
      if (!r.items.length) { res.innerHTML = '<div class="card sub">Макс не зміг розпізнати речі на цьому фото. Спробуй інше, де людину видно повністю.</div>'; return; }
      const savedId = saveMode ? await saveWishOutfit(photos[0], r, stores) : null;
      res.innerHTML = r.items.map((it, a) => `<div class="card"><b>${esc(it.what)}</b><div class="sub">${esc(it.details || '')}</div>
        ${it.have_id && itemById(it.have_id) ? `<div class="sub ok" style="margin-top:4px">У тебе вже є схожа: ${esc(itemById(it.have_id).name)}</div>` : ''}
        ${(it.matches || []).length ? it.matches.map((mt, b) => `<div class="row" style="gap:10px;padding:10px 0;border-top:1px solid var(--line);margin-top:8px;align-items:flex-start">
            <img src="${esc(mt.image_url || NOPHOTO)}" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:10px;background:#fff;flex:none">
            <div style="flex:1;min-width:0"><div style="font-size:14px"><b>${esc(mt.store || '')}</b> · ${esc(mt.name || '')}</div>
              <div class="sub" style="font-size:12.5px">${esc(mt.price || '')}${mt.similarity ? ' · ' + esc(mt.similarity) : ''}</div>
              ${mt.size_note ? `<div class="sub" style="font-size:12px">${esc(mt.size_note)}</div>` : ''}
              <div class="row" style="gap:8px;margin-top:6px">${mt.url ? `<a class="btn sm" href="${esc(mt.url)}" target="_blank" rel="noopener">Відкрити →</a>` : ''}<button class="btn sm" data-wish="${a}_${b}">♡ В бажане</button></div></div></div>`).join('')
          : '<div class="sub" style="margin-top:6px">У вибраних магазинах такої речі не знайшлось</div>'}</div>`).join('')
        + (r.tip ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(r.tip)}</div></div>` : '')
        + (savedId ? '<div class="card sub ok" style="text-align:center">✓ Збережено в «Бажані outfits»</div>' : '<button class="btn pri full" style="margin-top:12px" id="flSave">♡ Зберегти outfit у Бажане</button>');
      $('#flSave', s.el) && ($('#flSave', s.el).onclick = async (e) => { await saveWishOutfit(photos[0], r, stores); e.target.outerHTML = '<div class="card sub ok" style="text-align:center">✓ Збережено в «Бажані outfits»</div>'; renderWishOutfits(); });
      res.querySelectorAll('[data-wish]').forEach((btn) => (btn.onclick = async () => {
        const [a, b] = btn.dataset.wish.split('_').map(Number);
        const mt = r.items[a].matches[b];
        if (!mt.url) return toast('Немає посилання на цю річ');
        const list = (await kv.get('wishlist')) || [];
        let img = mt.image_url || '';
        if (img) img = await downloadImage(img).catch(() => img);
        const price = parseFloat(String(mt.price || '').replace(/\s/g, '').replace(/[^\d.,]/g, '').replace(',', '.')) || null;
        list.unshift({ id: uid(), url: mt.url, name: `${mt.store || ''} ${mt.name || r.items[a].what}`.trim(), img, currency: 'грн',
          history: price ? [{ date: today(), price }] : [], lastCheck: today(), fitNote: mt.size_note || '' });
        await kv.set('wishlist', list);
        btn.textContent = '✓ У бажаному'; btn.disabled = true;
      }));
    } catch (e) { res.innerHTML = stoppedBox(e); }
  };
  if (auto) {
    $('#flNote', s.el).value = auto.note || ''; $('#flBudget', s.el).value = auto.budget || '';
    $('#flTh', s.el).innerHTML = photos.map((p) => `<img src="${p}" alt="">`).join('');
    $('#flGo', s.el).click();
  }
}

async function shopPick() {
  const files = await pickFiles({ multiple: true });
  for (const f of files.slice(0, 4)) shopPhotos.push(await fileToJpeg(f, 2000, 0.92));
  shopPhotos = shopPhotos.slice(-4);
  if (state.tab === 'shop') viewShop();
}

async function shopEvaluate(price, note, url = '') {
  if (state.evalRun) return toast('Макс ще оцінює попередню річ');
  const st = stopper();
  const photos = [...shopPhotos];
  state.evalRes = null;
  state.evalRun = st;
  drawEval();
  try {
    const r = await job('shopEval', { photos, price, note, url }, () => ai.evaluateShopItem({ signal: st.signal, profile: state.profile, items: state.items, photos, price, note, url: /^https?:\/\//.test(url) ? url : '' }));
    state.evalRes = [r, photos[0], price, photos.slice(1)];
    state.evalRun = null;
    if ($('#res')) drawEval(); else toast('Оцінка готова — дивись «Шопінг»');
    const hist = (await kv.get('shop_history')) || [];
    hist.unshift({ date: today(), url, thumb: photos[0] ? await shrink(photos[0]) : NOPHOTO, photo: photos[0] ? await fileToJpeg(await (await fetch(photos[0])).blob(), 1800, 0.9) : '', price, r });
    await kv.set('shop_history', hist.slice(0, 30));
  } catch (e) { state.evalRun = null; if ($('#res')) $('#res').innerHTML = stoppedBox(e); else if (e.message !== 'Зупинено') toast(e.message); }
}
function drawEval() {
  const res = $('#res');
  if (!res) return;
  if (state.evalRun) {
    res.innerHTML = `<div class="card">${loading('Макс оцінює й шукає дешевше…')}<div class="sub" style="text-align:center">До хвилини-двох. Можна згорнути програму — не зіб'ється</div>${state.evalRun.html}</div>`;
    state.evalRun.bind(res);
  } else if (state.evalRes) showShopResult(...state.evalRes);
}

// ---------- «Я в магазині»: швидке рішення й порівняння ----------
const STORE = 'hero_store'; // фото лишаються на телефоні, навіть якщо iPhone закрив програму
async function storeSheet(auto = false) {
  const saved = (await kv.get(STORE)) || {};
  let things = saved.things?.length ? saved.things : [[]];
  let note = saved.note || '', result = saved.result || null, run = null;
  const s = sheet(`<div class="h" style="margin-top:0">Я в магазині</div>
    <div class="sub">Сфотографуй річ (можна ще етикетку й себе в ній). Вагаєшся між кількома — додай 2–3 речі, Макс назве кращу.</div>
    <div id="sg"></div>`, () => run?.abort());
  const box = $('#sg', s.el);
  const keep = () => kv.set(STORE, { things, note, result });
  const full = () => things.filter((t) => t.length);
  const draw = (err = '') => {
    box.innerHTML = `${things.map((t, i) => `<div class="card"><div class="between"><b>Річ ${things.length > 1 ? i + 1 : ''}</b><span class="row" style="gap:6px"><button class="btn sm ${t.length ? '' : 'pri'}" data-add="${i}">${I.clip} ${t.length ? 'Ще фото' : 'Фото'}</button>${things.length > 1 || t.length ? `<button class="btn sm" data-rm="${i}" aria-label="Прибрати">✕</button>` : ''}</span></div>
        ${t.length ? `<div class="thumbs">${t.map((p) => `<img src="${p}" alt="">`).join('')}</div>` : ''}</div>`).join('')}
      ${things.length < 3 && things[things.length - 1].length ? '<button class="btn full" style="margin-top:10px" id="sgMore">+ Порівняти ще з однією річчю</button>' : ''}
      <label class="f" for="sgNote">Ціна, розмір, що хвилює (необов'язково)</label><input id="sgNote" value="${esc(note)}" placeholder="650 грн, є L і XL">
      ${err}<button class="btn pri full" style="margin-top:12px" id="sgGo" ${full().length ? '' : 'disabled'}>${full().length > 1 ? 'Яка краща?' : 'Брати чи ні?'}</button>
      <div id="sgRes"></div>`;
    $('#sgNote', box).oninput = (e) => { note = e.target.value; keep(); };
    box.querySelectorAll('[data-add]').forEach((b) => (b.onclick = async () => {
      const i = +b.dataset.add;
      const files = await pickFiles({ multiple: true });
      if (!files.length) return;
      for (const f of files.slice(0, 3)) things[i].push(await fileToJpeg(f, 1000, 0.78));
      things[i] = things[i].slice(0, 3);
      result = null; await keep(); draw();
    }));
    box.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { things.splice(+b.dataset.rm, 1); if (!things.length) things = [[]]; result = null; keep(); draw(); }));
    if ($('#sgMore', box)) $('#sgMore', box).onclick = () => { things.push([]); draw(); };
    $('#sgGo', box).onclick = go;
    if (result) showRes();
  };
  const go = async () => {
    things = full();
    result = null;
    await keep();
    run = new AbortController();
    draw();
    $('#sgGo', box).style.display = 'none';
    box.querySelectorAll('[data-add],[data-rm],#sgMore').forEach((b) => (b.disabled = true));
    $('#sgRes', box).innerHTML = `<div class="card">${loading('Макс дивиться…')}<button class="btn sm full" style="margin-top:8px" id="sgStop">⏹ Зупинити</button></div>`;
    $('#sgStop', box).onclick = () => run.abort();
    $('#sgRes', box).scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      const r = await job('store', {}, () => ai.quickVerdict({ profile: state.profile, items: state.items, things, note, signal: run.signal }));
      r.items = r.items.slice(0, things.length);
      if (!r.items.length) throw new Error('Макс відповів незрозуміло. Спробуй ще раз.');
      result = r;
      await keep();
      const hist = (await kv.get('shop_history')) || [];
      for (let i = r.items.length - 1; i >= 0; i--) {
        const x = r.items[i];
        hist.unshift({ date: today(), url: '', thumb: await shrink(things[i][0]), photo: things[i][0], price: '', r: { score: x.score, verdict: x.verdict, summary: `${x.name}. ${x.why}`, size_advice: x.size, cheaper: [], outfits: x.item_ids.length ? [{ title: 'З чим носити', item_ids: x.item_ids, why: '' }] : [] } });
      }
      await kv.set('shop_history', hist.slice(0, 30));
      draw();
      $('#sgRes', box)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { draw(e.message === 'Зупинено' ? '' : errBox(e) + '<div class="sub" style="margin-top:4px">Фото збережено — натисни ще раз, коли буде зв\'язок.</div>'); }
  };
  const showRes = () => {
    const r = result, many = r.items.length > 1;
    const win = many && r.winner >= 1 && r.winner <= r.items.length ? r.winner : 0;
    $('#sgRes', box).innerHTML = `${many ? `<div class="card"><b>${win ? `Краща — річ ${win}: ${esc(r.items[win - 1].name)}` : 'Жодну не брав би'}</b><div class="sub" style="margin-top:4px;color:var(--ink)">${esc(r.winner_why)}</div></div>` : ''}
      ${r.items.map((x, i) => {
        const cls = { 'Брати': 'ok', 'Подумати': 'wr', 'Не брати': 'bd' }[x.verdict];
        const wear = x.item_ids.map(itemById).filter(Boolean);
        return `<div class="card"><div class="row" style="gap:12px;align-items:flex-start"><img src="${things[i][0]}" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:12px;flex:none">
          <div style="flex:1;min-width:0"><div class="verdict ${cls}">${esc(x.verdict)} · ${esc(x.score)}/10</div><div class="sub">${many ? `${i + 1}. ` : ''}${esc(x.name)}</div></div></div>
          <div style="margin-top:8px;font-size:14.5px;line-height:1.45">${esc(x.why)}</div>
          ${x.size ? `<div class="line"><span>Розмір</span><b>${esc(x.size)}</b></div>` : ''}${x.check ? `<div class="line"><span>Перевір</span><b>${esc(x.check)}</b></div>` : ''}
          ${wear.length ? `<div class="sub" style="margin-top:8px">З чим носити</div><div class="outfit" style="margin-top:4px">${wear.map((w) => `<img src="${w.img || NOPHOTO}" alt="${esc(w.name)}">`).join('')}</div>` : ''}
          <div class="btns"><button class="btn sm" data-buy="${i}">Купив — у гардероб</button><button class="btn sm" data-deep="${i}">Детально + дешевше</button></div></div>`;
      }).join('')}
      <button class="btn full" style="margin-top:10px" id="sgNew">Наступна річ</button>`;
    box.querySelectorAll('[data-buy]').forEach((b) => (b.onclick = async () => { const t = things[+b.dataset.buy]; s.close(); addFromPhoto(await (await fetch(t[0])).blob()); }));
    box.querySelectorAll('[data-deep]').forEach((b) => (b.onclick = async () => { shopPhotos = [...things[+b.dataset.deep]]; s.close(); state.tab = 'shop'; state.shopTab = 'shop'; render(); await new Promise((r2) => setTimeout(r2, 300)); if ($('#res')) { $('#res').scrollIntoView({ block: 'center' }); shopEvaluate('', note); } }));
    $('#sgNew', box).onclick = () => { things = [[]]; note = ''; result = null; keep(); draw(); s.el.scrollTop = 0; };
  };
  draw();
  if (auto && full().length && !result) go();
}

// ---------- Помічник для мірок: крок за кроком ----------
const MEASURES = [
  { id: 'inseam', t: 'Нога по внутрішньому шву', how: 'Стань спиною до стіни без взуття, затисни між ногами книжку до упору, корінцем угору. Поміряй від верху книжки до підлоги.', ph: '90', min: 60, max: 115 },
  { id: 'jeans', t: 'Штани, що сидять ідеально', how: 'Візьми джинси чи штани з ідеальною довжиною, поклади рівно. Поміряй шов зсередини: від промежини до самого низу штанини.', ph: '88', min: 50, max: 115, pick: ['Штани і джинси', 'Спорт'] },
  { id: 'outseam', t: 'Від пояса до підлоги', how: 'Стань рівно без взуття. Поміряй збоку: від місця, де носиш пояс штанів, до підлоги.', ph: '115', min: 80, max: 140 },
  { id: 'footLen', t: 'Довжина стопи', how: 'Постав п\'яту до стіни на аркуш паперу, познач найдовший палець. Поміряй від стіни до позначки. Краще ввечері й обидві ноги — запиши більшу.', ph: '29.5', min: 20, max: 36 },
  { id: 'insole', t: 'Устілка взуття, що сидить ідеально', how: 'Витягни устілку з найзручнішої пари й поміряй її від краю до краю по центру.', ph: '30.5', min: 20, max: 38, pick: ['Кросівки', 'Взуття'] },
  { id: 'm:груди', t: 'Обхват грудей', how: 'Стрічка по найширшому місцю грудей і під пахвами, дихай спокійно.', ph: '108', min: 70, max: 150 },
  { id: 'm:талія', t: 'Обхват талії', how: 'Стрічка там, де носиш пояс штанів, не втягуй живіт.', ph: '88', min: 55, max: 150 },
  { id: 'm:плечі', t: 'Ширина плечей', how: 'Ззаду від краю одного плеча до краю іншого. Простіше — на футболці, що сидить ідеально: від шва до шва.', ph: '50', min: 35, max: 70 },
  { id: 'm:рука', t: 'Довжина рукава', how: 'Від краю плеча вздовж трохи зігнутої руки до кісточки зап\'ястя.', ph: '66', min: 45, max: 85 },
];
function measureSheet(onDone) {
  const p = state.profile;
  let i = 0;
  const s = sheet('<div id="ms"></div>', onDone);
  const box = $('#ms', s.el);
  const mRe = (k) => new RegExp(`${k}\\s*(\\d+(?:[.,]\\d+)?)(\\s*см)?`, 'i');
  const cur = (m) => (m.id.startsWith('m:') ? ((p.measurements || '').match(mRe(m.id.slice(2))) || [])[1] || '' : m.id === 'jeans' ? '' : p[m.id] || '');
  const draw = () => {
    const m = MEASURES[i];
    if (!m) {
      box.innerHTML = '<div class="h" style="margin-top:0">Готово!</div><div class="sub">Макс порівнюватиме нові штани, взуття й верх із цими мірками. Змінити — Профіль → Тіло й розміри.</div><button class="btn pri full" style="margin-top:14px" id="msEnd">Закрити</button>';
      $('#msEnd', box).onclick = () => s.close();
      return;
    }
    const pool = m.pick ? state.items.filter((x) => m.pick.includes(x.category) && (x.category !== 'Спорт' || zoneOf(x) === 'bottom')) : [];
    let item = '';
    box.innerHTML = `<div class="sub">Крок ${i + 1} з ${MEASURES.length}</div><div class="pbar"><div style="width:${Math.round((i / MEASURES.length) * 100)}%"></div></div>
      <div class="h">${esc(m.t)}</div><div style="font-size:15px;line-height:1.5">${esc(m.how)}</div>
      <label class="f" for="msV">Скільки вийшло, см</label><input id="msV" inputmode="decimal" placeholder="напр. ${m.ph}" value="${esc(cur(m))}">
      ${pool.length ? `<label class="f">Яка це річ? Натисни — Макс запише мірку в її картку з позначкою «Ідеально»</label><div class="grid">${pool.map((x) => `<button class="g" data-it="${x.id}"><img src="${x.img || NOPHOTO}" alt="" loading="lazy"><div class="cap">${esc(x.name)}</div></button>`).join('')}</div>` : m.id === 'jeans' ? '<div class="sub" style="margin-top:8px">У гардеробі ще немає штанів — додай їх і повернись до цього кроку.</div>' : ''}
      <div class="bosave"><div class="btns" style="margin:0">${i ? '<button class="btn" id="msBack">Назад</button>' : ''}<button class="btn" id="msSkip">Пропустити</button><button class="btn pri" id="msNext">Далі</button></div></div>`;
    s.el.scrollTop = 0;
    box.querySelectorAll('[data-it]').forEach((b) => (b.onclick = () => { item = item === b.dataset.it ? '' : b.dataset.it; box.querySelectorAll('[data-it]').forEach((x) => x.classList.toggle('picked', x.dataset.it === item)); }));
    if ($('#msBack', box)) $('#msBack', box).onclick = () => { i--; draw(); };
    $('#msSkip', box).onclick = () => { i++; draw(); };
    $('#msNext', box).onclick = async () => {
      const raw = $('#msV', box).value.trim().replace(',', '.');
      const list = m.id === 'insole' && /^\d+(\.\d+)?\s*[–-]\s*\d+(\.\d+)?$/.test(raw); // «30.5–31» теж можна
      const v = parseFloat(raw);
      if (!list && !/^\d+(\.\d+)?$/.test(raw)) return toast('Впиши число в сантиметрах або натисни «Пропустити»');
      if (v < m.min || v > m.max) return toast(`Схоже на помилку: зазвичай від ${m.min} до ${m.max} см`);
      if (m.id === 'jeans' && !item) return toast('Вибери, які це штани, або натисни «Пропустити»');
      if (m.id.startsWith('m:')) {
        const k = m.id.slice(2), t = `${k} ${raw} см`, old = p.measurements || '';
        p.measurements = mRe(k).test(old) ? old.replace(mRe(k), t) : [t, old].filter(Boolean).join(', ');
      } else if (m.id !== 'jeans') p[m.id] = raw;
      await saveProfile();
      if (item) await saveItem({ ...itemById(item), fitResult: 'Ідеально', ...(m.id === 'jeans' ? { inseam: raw + ' см' } : { insole: raw }) });
      i++; draw();
    };
  };
  draw();
}

async function shrink(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  return fileToJpeg(blob, 200, 0.7);
}

// Результат оцінки + кнопка «Додати в гардероб» (перше фото, фон вирізається автоматично).
function showShopResult(r, photo, price, labels) {
  const res = $('#res');
  res.innerHTML = shopResult(r) + (photo ? `<button class="btn pri full" style="margin-top:12px" id="toWardrobe">+ Додати в гардероб</button>
    <div class="sub" style="text-align:center;margin-top:6px">Купив або вже маєш — річ одразу з'явиться в гардеробі</div>` : '');
  if (photo) {
    res.insertAdjacentHTML('beforeend', '<button class="btn full" style="margin-top:8px" id="shopTry">Приміряти на мені</button>');
    $('#shopTry').onclick = () => tryOnFlow(photo, 'clothing item');
  }
  const b = $('#toWardrobe');
  if (b) b.onclick = async () => {
    const blob = await (await fetch(photo)).blob();
    await addFromPhoto(blob, price ? { price } : {}, [...(labels || [])]);
  };
}

function shopResult(r) {
  const sc = Number(r.score) || 0;
  const col = sc >= 7.5 ? 'var(--good)' : sc >= 5 ? 'var(--warn)' : 'var(--bad)';
  const pill = { 'низький': 'ok', 'середній': 'wr', 'високий': 'bd' }[r.pilling_risk] || '';
  return `<div class="card">
    <div class="score"><div class="ring" style="background:conic-gradient(${col} 0 ${sc * 10}%,var(--line) ${sc * 10}% 100%)"><span>${esc(sc)}</span></div>
      <div><div style="font-weight:700;font-size:17px">${esc(r.verdict)}</div><div class="sub">${esc(r.summary)}</div></div></div></div>
    <div class="card" style="padding:4px 14px">
      ${[['Розмір', r.size_advice], ['Тканина', r.fabric], ['Кошлатиметься', r.pilling_risk, pill], ['Якість', r.quality], ['Ціна', r.price_opinion]].filter((x) => x[1]).map(([k, v, c]) => `<div class="line"><span>${k}</span><b class="${c || ''}">${esc(v)}</b></div>`).join('')}</div>
    ${(r.cheaper || []).length ? `<div class="card"><b>Дешевше в інтернеті</b><div class="list" style="margin-top:6px">${r.cheaper.map((c) =>
      `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.store)} — <b>${esc(c.price)}</b> →</a>`).join('')}</div></div>` : ''}
    ${(r.outfits || []).map((o) => `<div class="card"><b>${esc(o.title)}</b>
      <div class="outfit">${(o.item_ids || []).map(itemById).filter(Boolean).map((it) => `<img src="${it.img || NOPHOTO}" alt="${esc(it.name)}">`).join('')}</div>
      <div class="sub" style="margin-top:8px">${esc(o.why)}</div></div>`).join('')}`;
}

// ---------- Бюджет ----------
const num = (v) => parseFloat(String(v || '').replace(/\s/g, '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
const money = (n) => Math.round(n).toLocaleString('uk-UA') + ' грн';

async function renderBudget() {
  const box = $('#budget');
  if (!box) return;
  const limit = (await kv.get('budget')) || 0;
  const ym = today().slice(0, 7);
  const spent = state.items.filter((i) => i.added && new Date(i.added).toISOString().slice(0, 7) === ym).reduce((a, i) => a + num(i.price), 0);
  const pct = limit ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
  box.innerHTML = `<div class="card"><div class="between"><b>Бюджет на ${new Date().toLocaleDateString('uk-UA', { month: 'long' })}</b><button class="btn sm" id="bSet">${limit ? 'Змінити' : 'Встановити'}</button></div>
    ${limit ? `<div class="sub" style="margin-top:6px;color:var(--ink)">Витрачено ${money(spent)} з ${money(limit)} · лишилось <b>${money(Math.max(0, limit - spent))}</b></div>
      <div style="height:8px;background:var(--chip);border-radius:4px;margin-top:8px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${pct >= 100 ? 'var(--bad)' : pct >= 80 ? 'var(--warn)' : 'var(--good)'}"></div></div>
      <div class="sub" style="margin-top:6px;font-size:12px">Рахуються речі, додані в гардероб цього місяця з ціною</div>`
      : '<div class="sub" style="margin-top:4px">Постав ліміт на місяць — Макс враховуватиме його в порадах</div>'}</div>`;
  $('#bSet').onclick = async () => {
    const v = prompt('Ліміт на одяг на місяць, грн:', limit || '');
    if (v === null) return;
    await kv.set('budget', num(v));
    renderBudget();
  };
}

// ---------- Список бажаного ----------
async function renderWish(autoCheck = true) {
  const box = $('#wish');
  if (!box) return;
  const list = (await kv.get('wishlist')) || [];
  box.innerHTML = `<div class="card"><div class="between"><b>Речі, за якими стежить Макс</b><button class="btn sm" id="wAdd">+ Додати</button></div>
    ${!list.length ? '<div class="sub" style="margin-top:4px">Додай посилання на річ, яку хочеш, — Макс стежитиме за ціною й наявністю і скаже, коли подешевшає.</div>'
      : `${list.map((w, i) => {
        const last = w.history?.[w.history.length - 1]?.price;
        const first = w.history?.[0]?.price;
        const drop = last && first && last < first ? Math.round((1 - last / first) * 100) : 0;
        return `<div class="row" style="padding:10px 0;border-bottom:1px solid var(--line);gap:10px;align-items:flex-start">
          <img src="${w.img || NOPHOTO}" alt="" style="width:56px;height:56px;object-fit:contain;background:#fff;border-radius:10px;flex:none">
          <div style="flex:1;min-width:0"><a href="${esc(w.url)}" target="_blank" rel="noopener" style="font-size:14px;text-decoration:none">${esc(w.name || w.url)}</a>
            <div class="sub" style="font-size:12.5px">${last ? `<b style="color:var(--ink)">${esc(last)} ${esc(w.currency || '')}</b>` : 'ціна невідома'}${drop ? ` <span class="ok">−${drop}%</span>` : ''}${w.inStock === false ? ' · <span class="bd">немає в наявності</span>' : ''}${w.sizes ? ' · ' + esc(w.sizes) : ''}</div>
            ${w.fitNote ? `<div class="sub" style="font-size:12px;margin-top:2px">${esc(w.fitNote)}</div>` : ''}
            ${altLine(w, last)}
            <button class="btn sm" style="margin-top:6px" data-walt="${i}">${w.alts ? `Схожі й дешевше (${(w.alts.same || []).length + (w.alts.similar || []).length})` : (w.altBusy ? 'Макс шукає…' : 'Знайти дешевше й схожі')}</button></div>
          <button class="btn sm" data-wdel="${i}" aria-label="Видалити">✕</button></div>`;
      }).join('')}
      <button class="btn sm full" style="margin-top:10px" id="wCheck">Перевірити ціни зараз</button>`}</div>`;
  $('#wAdd').onclick = async () => {
    const url = prompt('Встав посилання на товар:');
    if (!url || !/^https?:\/\//.test(url.trim())) return;
    toast('Макс відкриває сторінку…');
    try {
      const r = await ai.wishInfo(url.trim(), state.profile);
      let img = r.image_url || '';
      if (img) img = await downloadImage(img).catch(() => img);
      const w = { id: uid(), url: url.trim(), name: r.name, brand: r.brand, img, currency: r.currency, inStock: r.in_stock, sizes: r.sizes, fitNote: r.fit_note,
        history: r.price ? [{ date: today(), price: r.price }] : [], lastCheck: today() };
      list.unshift(w);
      await kv.set('wishlist', list);
      renderWish(false);
      findAlts(w.id); // одразу шукаємо дешевше й схожі (у фоні)
    } catch (e) { toast(e.message); }
  };
  box.querySelectorAll('[data-wdel]').forEach((b) => (b.onclick = async () => { list.splice(+b.dataset.wdel, 1); await kv.set('wishlist', list); renderWish(false); }));
  box.querySelectorAll('[data-walt]').forEach((b) => (b.onclick = () => { const w = list[+b.dataset.walt]; if (w.alts) altSheet(w.id); else findAlts(w.id); }));
  $('#wCheck') && ($('#wCheck').onclick = () => { toast('Перевіряю ціни…'); checkWishlist(false); });
  if (autoCheck) checkWishlist(true);
}

// Найдешевший знайдений варіант (та сама річ деінде або схожа) — рядок під річчю в «Бажаному»
const bestAlt = (w) => [...(w.alts?.same || []).map((x) => ({ ...x, kind: 'та сама' })), ...(w.alts?.similar || []).map((x) => ({ ...x, kind: 'схожа' }))]
  .filter((x) => x.price && x.my_size !== false && x.in_stock !== false).sort((a, b) => a.price - b.price)[0];
function altLine(w, last) {
  const b = bestAlt(w);
  if (!b || (last && b.price >= last)) return w.alts ? '<div class="sub" style="font-size:12px;margin-top:2px">Дешевшого поки не знайшов</div>' : '';
  return `<div class="ok" style="font-size:12.5px;margin-top:3px">↓ ${b.kind === 'та сама' ? 'Та сама' : 'Схожа'} дешевше: <b>${esc(b.price)} ${esc(b.currency || 'грн')}</b> · ${esc(b.store || '')}${last ? ` (−${Math.round((1 - b.price / last) * 100)}%)` : ''}</div>`;
}

async function findAlts(id, quiet = false) {
  let list = (await kv.get('wishlist')) || [];
  let w = list.find((x) => x.id === id);
  if (!w || w.altBusy) return;
  w.altBusy = true; await kv.set('wishlist', list); if ($('#wish')) renderWish(false);
  if (!quiet) toast('Макс шукає дешевше й схожі — це хвилину-дві');
  let alts = null;
  try { alts = await ai.wishAlternatives({ ...w, price: w.history?.[w.history.length - 1]?.price }, state.profile); } catch (e) { if (!quiet) toast(e.message); }
  list = (await kv.get('wishlist')) || [];
  w = list.find((x) => x.id === id);
  if (!w) return;
  delete w.altBusy;
  if (alts) { w.alts = alts; w.altCheck = today(); }
  await kv.set('wishlist', list);
  if ($('#wish')) renderWish(false);
  if (alts && !quiet) { const b = bestAlt(w); const last = w.history?.[w.history.length - 1]?.price; toast(b && last && b.price < last ? `Знайшов дешевше: ${b.price} ${b.currency || 'грн'} · ${b.store}` : 'Готово — дивись «Схожі й дешевше»'); }
}

async function altSheet(id) {
  const w = ((await kv.get('wishlist')) || []).find((x) => x.id === id);
  if (!w) return;
  const last = w.history?.[w.history.length - 1]?.price;
  const cheaper = (p) => (p && last && p < last ? ` <span class="ok">−${Math.round((1 - p / last) * 100)}%</span>` : '');
  const size = (x) => (x.my_size === true ? ' · твій розмір є' : x.my_size === false ? ' · <span class="bad">твого розміру нема</span>' : '');
  const row = (x, title) => `<a class="card" href="${esc(x.url)}" target="_blank" rel="noopener" style="display:block;text-decoration:none;color:var(--ink);margin-top:8px">
      <div class="between"><b>${esc(title)}</b><b>${x.price ? `${esc(x.price)} ${esc(x.currency || 'грн')}` : '—'}${cheaper(x.price)}</b></div>
      <div class="sub" style="font-size:12.5px">${esc(x.store || '')}${x.used ? ' · вживана' : ''}${x.in_stock === false ? ' · <span class="bad">немає</span>' : ''}${size(x)}</div>
      ${x.why || x.note ? `<div class="sub" style="font-size:12.5px;margin-top:3px">${esc(x.why || x.note)}</div>` : ''}</a>`;
  const a = w.alts || {};
  const s = sheet(`<div class="h" style="margin-top:0">Дешевше й схожі</div>
    <div class="sub">${esc(w.name || '')}${last ? ` · зараз ${esc(last)} ${esc(w.currency || '')}` : ''}</div>
    ${a.advice ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(a.advice)}</div></div>` : ''}
    <div class="h2">Та сама річ в інших магазинах</div>
    ${(a.same || []).length ? a.same.map((x) => row(x, x.store || 'Магазин')).join('') : '<div class="sub">Не знайшов в інших магазинах.</div>'}
    <div class="h2">Схожі альтернативи</div>
    ${(a.similar || []).length ? a.similar.map((x) => row(x, x.name || 'Схожа річ')).join('') : '<div class="sub">Поки нічого схожого.</div>'}
    <div class="sub" style="text-align:center;margin-top:10px">Пошук від ${esc(a.date || '')}. Макс повторює його щотижня сам.</div>
    <button class="btn full" style="margin-top:8px" id="altRe">Шукати знову зараз</button>`);
  $('#altRe', s.el).onclick = () => { s.close(); findAlts(id); };
}

// Перевірка бажаного: ціна й наявність. Раз на день — сама (при відкритті програми); подешевшало / з'явилось — сповіщення
let wishChecking = false;
async function checkWishlist(onlyStale) {
  if (wishChecking || !ai.getKey()) return;
  const list = (await kv.get('wishlist')) || [];
  if (!list.length || (onlyStale && !list.some((w) => w.lastCheck !== today()))) return;
  wishChecking = true;
  const news = [];
  try {
    for (const w of list) {
      if (onlyStale && w.lastCheck === today()) continue;
      try {
        const r = await ai.wishInfo(w.url, state.profile);
        const prev = w.history?.[w.history.length - 1]?.price;
        const name = w.name || 'річ';
        if (r.price) {
          w.history = [...(w.history || []), { date: today(), price: r.price }].slice(-30);
          if (prev && r.price < prev) news.push(`${name}: ${prev} → ${r.price} ${w.currency || ''} (−${Math.round((1 - r.price / prev) * 100)}%)`);
        }
        if (w.inStock === false && r.in_stock) news.push(`${name}: знову в наявності`);
        Object.assign(w, { inStock: r.in_stock, sizes: r.sizes || w.sizes, fitNote: r.fit_note || w.fitNote, lastCheck: today() });
        await kv.set('wishlist', list);
      } catch (e) { console.warn(e); }
    }
  } finally { wishChecking = false; }
  if ($('#wish')) renderWish(false);
  if (news.length) notifyUser(news.length === 1 ? 'Бажане подешевшало 🔥' : `Бажане: ${news.length} новини`, news.join('\n'), './?tab=wish');
}

async function notifyUser(title, body, url = './') {
  toast(`${title}: ${body.split('\n')[0]}`);
  try {
    if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(title, { body, icon: 'icon3-180.png', badge: 'icon3-180.png', data: { url } });
    }
  } catch (e) { console.warn(e); }
}

// ---------- Підбір парфумів, годинника, ременя ----------
function pickerSheet(kind, auto = null) {
  const Q = {
    perfume: { title: 'Підібрати парфуми', fields: [
      ['Які аромати тобі подобаються?', 'свіжі, деревні, солодкі, пряні… або назви, які подобались'],
      ['Що точно не подобається?', 'занадто солодкі, пудрові…'],
      ['Бюджет за флакон', 'до 3000 грн'],
      ['Скільки флаконів готовий мати', '1–2 універсальні'],
    ] },
    watch: { title: 'Підібрати годинник', fields: [
      ['Для чого переважно', 'щодня, універ, вечір…'],
      ['Обхват зап\'ястя, см (якщо знаєш)', '18'],
      ['Бюджет', 'до 5000 грн'],
      ['Що подобається', 'мінімалізм, хронограф, металевий браслет…'],
    ] },
    outfit: { title: 'Новий outfit для покупки', fields: [
      ['Куди / для чого', 'університет, побачення, на кожен день…'],
      ['Стиль або настрій', 'old money, streetwear, як у цьому TikTok…'],
      ['Бюджет на весь outfit', 'до 6000 грн'],
      ['Що точно хочеш або не хочеш', 'широкі штани, без кросівок…'],
    ], extra: true },
    belt: { title: 'Підібрати ремінь', fields: [
      ['До чого носитимеш', 'джинси, класичні штани…'],
      ['Обхват талії / розмір штанів', '84 см або W32'],
      ['Бюджет', 'до 1500 грн'],
      ['Що подобається', 'чорна шкіра, мінімалістична пряжка…'],
    ] },
  }[kind];
  const s = sheet(`<div class="h" style="margin-top:0">${Q.title}</div>
    <div class="sub">Макс врахує твій стиль, гардероб і те, що вже маєш</div>
    ${Q.fields.map(([l, ph], i) => `<label class="f">${esc(l)}</label><input id="pq${i}" placeholder="${esc(ph)}">`).join('')}
    ${Q.extra ? `<div id="pqStores"></div><label class="row" style="gap:8px;margin-top:12px"><input type="checkbox" id="pqBag" style="width:20px;height:20px"> З сумкою</label>` : ''}
    <button class="btn pri full" style="margin-top:14px" id="pqGo">Підібрати</button><div id="pqRes"></div>`);
  if (Q.extra) { storeChips($('#pqStores', s.el)); $('#pqBag', s.el).onchange = (e) => bagToggle(e.target, null, true); }
  $('#pqGo', s.el).onclick = async () => {
    const answers = Q.fields.map(([l], i) => `${l}: ${$('#pq' + i, s.el).value.trim() || 'на твій розсуд'}`).join('\n');
    const res = $('#pqRes', s.el);
    const st = stopper();
    res.innerHTML = `<div class="card">${loading('Макс підбирає й шукає ціни…')}<div class="sub" style="text-align:center">До хвилини</div>${st.html}</div>`;
    st.bind(res);
    try {
      const withBag = !!$('#pqBag', s.el)?.checked, stores = (await kv.get('favStores')) || [];
      const r = await job('pick', { kind, vals: Q.fields.map((_, i) => $('#pq' + i, s.el).value), withBag },
        () => ai.pickAccessory({ signal: st.signal, kind, answers, profile: state.profile, items: state.items, stores, withBag }));
      res.innerHTML = `${r.advice ? `<div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(r.advice)}</div></div>` : ''}
        ${(r.options || []).map((o) => `<div class="card"><div class="between"><b>${esc(o.name)}</b><span class="sub">${esc(o.price || '')}</span></div>
          ${o.for ? `<div class="sub" style="margin-top:2px;color:var(--ink)">${esc(o.for)}</div>` : ''}
          <div class="sub" style="margin-top:6px">${esc(o.why)}</div>
          ${o.details ? `<div class="sub" style="margin-top:4px">${esc(o.details)}</div>` : ''}
          ${o.url ? `<a class="sub" href="${esc(o.url)}" target="_blank" rel="noopener" style="display:block;margin-top:6px">Де купити →</a>` : ''}</div>`).join('')}`;
    } catch (e) { res.innerHTML = `<div class="card">${errBox(e)}</div>`; }
  };
  if (auto) {
    (auto.vals || []).forEach((v, i) => { $('#pq' + i, s.el).value = v; });
    if ($('#pqBag', s.el)) $('#pqBag', s.el).checked = !!auto.withBag;
    $('#pqGo', s.el).click();
  }
}

// Швидкі запити до Макса: тренди, подарунок, челендж, фото
const QUICK = [
  ['📷 Чому так сидить? (фото)', '@photo:Подивись на це фото. Що це за річ і чому вона так сидить на ньому (довжина, як лягає на взуття, посадка)? Як мені отримати такий самий вигляд з моїм зростом і довжиною ніг — яку модель, довжину й розмір шукати, і де це є в наявності?'],
  ['Тренди сезону', 'Які чоловічі тренди цього сезону (пошукай в інтернеті свіжі)? Обери 3-5, які пасують саме мені, і скажи, як вписати їх у мій гардероб — що вже маю, а що варто докупити недорого.'],
  ['Підібрати подарунок', 'Допоможи підібрати подарунок (одяг, аксесуар або парфум) для іншої людини. Спершу постав мені 3-4 короткі питання: кому, привід, бюджет, розмір/стиль людини.'],
  ['Челендж тижня', 'Запропонуй мені стильний челендж на тиждень, щоб вийти із зони комфорту, але з моїм гардеробом (напр. «тиждень без чорного», «щодня один аксесуар»). Почни відповідь рядком «ЧЕЛЕНДЖ: <назва одним реченням>», далі коротко правила й ідеї outfits на 2-3 дні.', () => saveChallengeFromChat()],
  ['Як гарно вийти на фото', 'Дай поради, як мені гарно виглядати на фото (Instagram, на вулиці, у приміщенні): що вдягнути з мого гардероба, які кольори працюють у кадрі, пози з моїм зростом, світло.'],
  ['Ревізія гардероба', 'Зроби ревізію мого гардероба: чого бракує (3-5 речей, які дадуть найбільше нових outfits), що прибрати чи продати, що дістати під цей сезон.'],
];

async function saveChallengeFromChat() {
  const msgs = (await kv.get('chat')) || [];
  const last = msgs[msgs.length - 1];
  const m = last?.role === 'assistant' && last.text.match(/ЧЕЛЕНДЖ:\s*(.+)/);
  if (!m) return;
  const until = new Date(Date.now() + 7 * 864e5).toLocaleDateString('sv-SE');
  await kv.set('challenge', { text: m[1].trim(), until });
  toast('Челендж збережено — Макс враховуватиме його в outfits тиждень');
}

// ---------- СТИЛІСТ (чат) ----------
let chatBusy = false;
let chatSend = null;
// Додати повідомлення до того, що ЗАРАЗ у сховищі (а не переписати всю розмову копією з пам'яті)
let chatRev = 0;
const pushChat = async (m) => { const r = await updateChat((cur) => [...cur, { id: uid(), at: Date.now(), ...m }]); chatRev++; return r; };
const CHAT_BAK = 'hero_chat_bak'; // попередня розмова — щоб «Нова розмова» можна було скасувати
async function viewChat() {
  const m = main();
  let msgs, rev;
  do { rev = chatRev; msgs = (await kv.get('chat')) || []; } while (rev !== chatRev);
  const bak = msgs.length ? null : await kv.get(CHAT_BAK);
  if (state.tab !== 'chat' || main() !== m) return;
  m.innerHTML = `<div class="between chat-top"><div class="row"><div class="ava" style="width:42px;height:42px"><img src="${maxFace()}" alt="Макс"></div>
      <div><b>Макс</b><div class="sub" style="font-size:12px">твій стиліст</div></div></div>
      <button class="btn sm" id="clear">Нова розмова</button></div>
    <div class="chips" id="quick">${QUICK.map(([t], i) => `<button class="chip" data-q="${i}">${t}</button>`).join('')}</div>
    <div class="msgs" id="msgs">${msgs.length ? '' : `<div class="msg st">Привіт! Я Макс, твій стиліст. Питай що завгодно: що вдягнути, що купити, як поєднати, які парфуми взяти. Можеш кинути фото.</div>${bak?.length ? '<button class="btn sm" id="chatBack" style="align-self:flex-start;margin-top:6px">↩ Повернути попередню розмову</button>' : ''}`}
      ${msgs.map(bubble).join('')}${!chatBusy && msgs[msgs.length - 1]?.role === 'user' ? retryBox('Макс не встиг відповісти на останнє повідомлення.') : ''}${chatBusy ? '<div class="msg st" id="ghost"><span class="spin"></span><span class="sub livest">Макс відповідає…</span></div>' : ''}</div>
    <div class="composer"><button class="round" id="att" aria-label="Фото">${I.clip}</button>
      <textarea id="txt" rows="1" placeholder="Напиши або скажи…">${esc(localStorage.getItem(DRAFT) || '')}</textarea>
      <button class="round" id="mic" aria-label="Голос">${I.mic}</button><button class="round pri" id="snd" aria-label="Надіслати">${I.send}</button></div>`;
  // Відкриваємо на останньому повідомленні (і ще раз, коли довантажаться фото в повідомленнях)
  const toBottom = () => window.scrollTo(0, document.body.scrollHeight);
  toBottom();
  requestAnimationFrame(toBottom);
  setTimeout(toBottom, 300);
  m.querySelectorAll('.msg img').forEach((im) => im.addEventListener('load', toBottom, { once: true }));
  bindRetry();
  let pending = [];
  $('#clear').onclick = async () => { if (chatBusy) return toast('Макс ще відповідає…');
    if (!confirm('Почати нову розмову?')) return;
    const old = (await kv.get('chat')) || [];
    if (old.length) await kv.set(CHAT_BAK, old);
    await kv.set(CHAT_CLEARED, Date.now());
    await kv.set('chat', []); chatRev++; viewChat();
  };
  $('#chatBack') && ($('#chatBack').onclick = async () => {
    const now = Date.now();
    await updateChat((cur) => [...bak.map((x, i) => ({ ...x, id: uid(), at: now + i })), ...cur]); // нові позначки: очищення їх більше не стосується
    chatRev++; await kv.set(CHAT_BAK, null); viewChat();
  });
  $('#att').onclick = async () => {
    const files = await pickFiles({ multiple: true });
    for (const f of files.slice(0, 4)) pending.push(await fileToJpeg(f, 1280));
    $('#att').style.borderColor = pending.length ? 'var(--ink)' : '';
    if (pending.length) toast(`Фото додано: ${pending.length}`);
  };
  const grow = () => {
    const t = $('#txt'), stay = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 60;
    $('#mic').style.display = t.value && !rec ? 'none' : ''; // пишеш — поле ширше
    t.style.height = 'auto';
    const max = Math.round((window.visualViewport?.height || window.innerHeight) * 0.4);
    t.style.height = Math.min(t.scrollHeight + 2, max) + 'px';
    t.style.overflowY = t.scrollHeight + 2 > max ? 'auto' : 'hidden';
    $('#msgs').style.paddingBottom = $('.composer').offsetHeight + 14 + 'px';
    if (stay) toBottom();
    try { localStorage.setItem(DRAFT, t.value); } catch { /* повна пам'ять — не страшно */ }
  };
  $('#txt').addEventListener('input', grow);
  grow();
  const send = () => {
    if (chatBusy) return toast('Макс ще відповідає…');
    const t = $('#txt').value.trim();
    if (!t && !pending.length) return;
    sendChat(t || 'Що скажеш?', pending);
    pending = [];
  };
  $('#snd').onclick = send;
  chatSend = send;
  // На комп'ютері Enter надсилає (Shift+Enter — новий рядок); на телефоні Enter — новий рядок, надсилає кнопка
  const touch = matchMedia('(pointer: coarse)').matches;
  $('#txt').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !touch && !e.isComposing) { e.preventDefault(); send(); } };
  bindCopy($('#msgs'));
  $('#mic').onclick = voice;
  $('#quick').onclick = async (e) => {
    const b = e.target.closest('[data-q]');
    if (!b) return;
    const [, text, after] = QUICK[+b.dataset.q];
    if (text.startsWith('@photo:')) {
      const files = await pickFiles({ multiple: true });
      if (!files.length) return;
      const imgs = [];
      for (const f of files.slice(0, 4)) imgs.push(await fileToJpeg(f, 1600, 0.88));
      await sendChat(text.slice(7), imgs);
      return;
    }
    await sendChat(text, []);
    if (after) after();
  };
}

// Простий markdown у відповідях Макса: **жирний**, ### заголовки, посилання
function md(t) {
  return esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/^#{1,4}\s*(.+)$/gm, '<b>$1</b>')
    .replace(/(https?:\/\/[^\s)<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
function bubble(x) {
  return `<div class="msg ${x.role === 'user' ? 'me' : 'st'}">${(x.imgs || []).map((p) => `<img src="${p}" alt="">`).join('')}${x.role === 'user' ? esc(x.text) : md(x.text) + CP}</div>`;
}
const DRAFT = 'fitly_draft'; // недописане повідомлення
const CP = `<button class="cp" aria-label="Копіювати текст">${I.copy}</button>`;

// ---------- Копіювання з чату ----------
// Виділяти пальцем просто в розмові на iPhone не можна надійно: палець з'їжджає за край повідомлення — і виділяється вся розмова.
// Тому текст ОДНОГО повідомлення відкриваємо в окремому полі: виділення за його межі не вийде.
function copySheet(text) {
  const s = sheet(`<div class="h" style="margin-top:0">Скопіювати текст</div>
    <div class="sub">Затисни палець на слові й розтягни виділення — воно не вийде за межі цього повідомлення</div>
    <textarea id="cpTxt" readonly class="cptext"></textarea>
    <div class="btns"><button class="btn" id="cpSel">Копіювати виділене</button><button class="btn pri" id="cpAll">Копіювати все</button></div>`);
  const t = $('#cpTxt', s.el);
  t.value = text;
  t.style.height = Math.min(t.scrollHeight + 4, Math.round(window.innerHeight * 0.55)) + 'px';
  const put = async (x) => {
    try { await navigator.clipboard.writeText(x); }
    catch { const a = t.selectionStart, b = t.selectionEnd; t.focus(); if (x === t.value) t.select(); else t.setSelectionRange(a, b); document.execCommand('copy'); }
    s.close(); toast('Скопійовано');
  };
  $('#cpAll', s.el).onclick = () => put(t.value);
  $('#cpSel', s.el).onclick = () => { const x = t.value.slice(t.selectionStart, t.selectionEnd).trim(); return x ? put(x) : toast('Спершу виділи потрібний шматок тексту'); };
}
function bindCopy(box) {
  const open = (msg) => { const t = msg.innerText.trim(); if (t && !msg.querySelector('.spin')) copySheet(t); };
  box.addEventListener('click', (e) => { const b = e.target.closest('.cp'); if (b) open(b.closest('.msg')); });
  // Довге натискання на повідомлення — те саме
  let timer = null, x = 0, y = 0;
  const stop = () => { clearTimeout(timer); timer = null; };
  box.addEventListener('touchstart', (e) => {
    stop();
    const msg = e.target.closest('.msg');
    if (!msg || e.touches.length > 1 || e.target.closest('a,button')) return;
    x = e.touches[0].clientX; y = e.touches[0].clientY;
    timer = setTimeout(() => { timer = null; open(msg); }, 450);
  }, { passive: true });
  box.addEventListener('touchmove', (e) => { if (Math.hypot(e.touches[0].clientX - x, e.touches[0].clientY - y) > 10) stop(); }, { passive: true });
  ['touchend', 'touchcancel'].forEach((t) => box.addEventListener(t, stop, { passive: true }));
}

// Голос. На iPhone вбудоване розпізнавання в програмах з екрана «Додому» працює нестабільно й може зависати,
// тому там використовуємо диктування клавіатури iPhone (воно працює завжди і добре знає українську).
let rec = null;
function voice() {
  const txt = $('#txt');
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (isIOS || !SR) {
    txt.focus();
    toast('Натисни 🎤 на клавіатурі внизу й говори');
    return;
  }
  const mic = $('#mic');
  if (rec) { rec.stop(); return; } // повторне натискання — зупинити
  try {
    rec = new SR();
    rec.lang = 'uk-UA';
    rec.interimResults = true;
    rec.continuous = false;
    mic.classList.add('rec');
    const stopTimer = setTimeout(() => rec && rec.stop(), 20000);
    rec.onresult = (e) => { txt.value = [...e.results].map((x) => x[0].transcript).join(''); txt.dispatchEvent(new Event('input')); };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed') toast('Дозволь мікрофон для цього сайту');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') toast('Голос не спрацював — спробуй ще раз або напиши');
    };
    rec.onend = () => {
      clearTimeout(stopTimer);
      mic.classList.remove('rec');
      rec = null;
      txt.dispatchEvent(new Event('input'));
      if (txt.value.trim()) $('#snd').click();
    };
    rec.start();
  } catch {
    rec = null;
    mic.classList.remove('rec');
    toast('Голос не підтримується тут — напиши повідомлення');
  }
}

async function openChatWith(text, imgs = []) {
  state.tab = 'chat';
  render();
  setTimeout(() => sendChat(text, imgs), 50);
}

// Що Макс має знати «зараз»: дата, погода сьогодні/завтра, обрані outfits, що носив останнім часом
async function chatContext() {
  const lines = [];
  const names = (ids) => ids.map(itemById).filter(Boolean).map((x) => `${x.name} (id ${x.id})`).join(', ');
  lines.push(`Сьогодні ${new Date(Date.now() - DAY_SHIFT).toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })}${lateNight() ? ' (зараз ніч, після 00:00 — «завтра» означає день, що настає)' : ''}.`);
  try {
    if (!state.weather) { state.place = await geocode(state.profile.city || 'Львів'); state.weather = await getWeather(state.place); }
    lines.push('Погода сьогодні: ' + weatherSummary(state.weather, state.place));
    lines.push('Погода завтра: ' + weatherTomorrow(state.weather, state.place));
  } catch { /* без погоди */ }
  const diary = (await db.all('diary')).sort((a, b) => (a.date < b.date ? 1 : -1));
  const t = diary.find((d) => d.date === dayDate(0));
  const tm = diary.find((d) => d.date === dayDate(1));
  lines.push(t ? `Обраний outfit на сьогодні («${t.title || ''}», ${t.dayType || ''}): ${names(t.ids)}.` : 'На сьогодні outfit ще не обрано.');
  lines.push(tm ? `Обраний outfit на ЗАВТРА («${tm.title || ''}», ${tm.dayType || ''}): ${names(tm.ids)}.` : 'На завтра outfit ще не обрано (його обирають на екрані «Сьогодні» → «Завтра»).');
  const past = diary.filter((d) => d.date < dayDate(0)).slice(0, 7);
  if (past.length) lines.push('Що носив останні дні: ' + past.map((d) => `${d.date}: ${names(d.ids)}`).join('; ') + '.');
  for (const off of [0, 1]) {
    const sug = await kv.get(`outfits_${dayDate(off)}_${state.dayType}`);
    if (sug?.outfits?.length) lines.push(`Запропоновані тобою outfits на ${off ? 'завтра' : 'сьогодні'} (${state.dayType}): ` + sug.outfits.map((o, i) => `${i + 1}) «${o.title}»: ${names(o.item_ids || [])}`).join('; ') + '.');
  }
  const mine = await myOutfitsText();
  const fb = await feedbackText();
  if (fb) lines.push('Як йому було в outfits (його оцінки, врахуй мовчки): ' + fb + '.');
  if (mine) lines.push('Outfits, які він склав сам (вкладка «Мої outfits»): ' + mine + '.');
  return lines.join('\n');
}

// Ліміт Claude: показуємо, що Макс чекає й продовжить сам
window.addEventListener('fitly-limit-wait', (e) => toast(`Хвилинний ліміт Claude — Макс зачекає ${e.detail.sec} с і продовжить сам (спроба ${e.detail.tryNo} з 3)`));

window.addEventListener('fitly-net-retry', (e) => toast(`Слабкий інтернет — пробую ще раз (${e.detail.tryNo} з 3)`));

// Мітки [[подобається: …]] / [[не подобається: …]] у відповіді Макса: ховаємо й записуємо в профіль
const TAG_RE = /\[\[\s*(не\s+)?подобається\s*:\s*([^\]]+?)\s*\]\]/gi;
const stripTags = (t) => t.replace(TAG_RE, '').replace(/\[\[[^\]]*$/, '').trim();
async function rememberLikes(text) {
  const likes = [], dislikes = [];
  for (const m of text.matchAll(TAG_RE)) (m[1] ? dislikes : likes).push(m[2].trim());
  if (!likes.length && !dislikes.length) return text;
  const p = state.profile;
  const add = (cur, arr) => { const have = (cur || '').toLowerCase(); const fresh = arr.filter((x) => !have.includes(x.toLowerCase())); return fresh.length ? [cur, ...fresh].filter(Boolean).join('; ') : cur; };
  p.firmLikes = add(p.firmLikes, likes);
  if (dislikes.length) p.swipeDislikes = [...(p.swipeDislikes || []), ...dislikes].slice(-40);
  await saveProfile();
  toast(`Макс запам'ятав: ${[...likes, ...dislikes.map((d) => 'не ' + d)].join(', ')}`);
  return stripTags(text);
}

// Питання без відповіді не губиться: фото лежать тут (лише на цьому пристрої), поки Макс не відповість
const PENDING = 'hero_chat_pending';
const retryBox = (msg) => `<div class="err" id="retryBox">${esc(msg)}<div class="btns"><button class="btn sm pri" id="retryChat">Надіслати ще раз</button></div></div>`;
function bindRetry() { const b = $('#retryChat'); if (b) b.onclick = () => retryChat(); }
async function retryChat() {
  if (chatBusy) return;
  const msgs = (await kv.get('chat')) || [];
  if (msgs[msgs.length - 1]?.role !== 'user') return;
  $('#retryBox')?.remove();
  await answerChat((await kv.get(PENDING)) || []);
}
let netFailed = false;
// Інтернет з'явився — пробуємо самі
window.addEventListener('online', () => { if (netFailed && state.tab === 'chat') { netFailed = false; retryChat(); } });

async function sendChat(text, imgs) {
  if (chatBusy) return toast('Макс ще відповідає…');
  chatBusy = true;
  try {
    const msgs = (await kv.get('chat')) || [];
    const thumbs = [];
    for (const p of imgs) thumbs.push(await shrink(p));
    // Попереднє питання лишилось без відповіді — його фото теж надсилаємо
    const left = msgs[msgs.length - 1]?.role === 'user' ? (await kv.get(PENDING)) || [] : [];
    imgs = [...left, ...imgs].slice(-4);
    await kv.set(PENDING, imgs);
    await pushChat({ role: 'user', text, imgs: thumbs });
    $('#retryBox')?.remove();
    if ($('#txt')) { $('#txt').value = ''; $('#txt').dispatchEvent(new Event('input')); }
    localStorage.removeItem(DRAFT);
    $('#msgs')?.insertAdjacentHTML('beforeend', bubble({ role: 'user', text, imgs: thumbs }));
  } finally { chatBusy = false; }
  await answerChat(imgs);
}

async function answerChat(imgs) {
  if (chatBusy) return;
  chatBusy = true;
  netFailed = false;
  cloud.holdSync(true);
  const msgs = (await kv.get('chat')) || [];
  $('#msgs')?.insertAdjacentHTML('beforeend', '<div class="msg st" id="live"></div>');
  const live = $('#live') || document.createElement('div');
  let status = '';
  const setStatus = (t) => { status = t; if (!out && live.isConnected) live.innerHTML = `<span class="spin"></span><span class="sub livest">${esc(t)}</span>`; };

  // Історія для Claude: останні 30 повідомлень; повні фото — в останньому, зі старіших — до 6 мініатюр (щоб порівнював)
  const recent = msgs.slice(-30).filter((x) => x.role === 'user' || (x.text || '').trim());
  const toImg = (p) => { const [h, d] = p.split(','); return { type: 'image', source: { type: 'base64', media_type: h.slice(5, h.indexOf(';')), data: d } }; };
  const withThumb = new Set();
  let nThumb = 0;
  for (let k = recent.length - 2; k >= 0; k--) if (recent[k].imgs?.length && nThumb + recent[k].imgs.length <= 6) { nThumb += recent[k].imgs.length; withThumb.add(k); }
  const build = (photos) => {
    const h = recent.map((x, k) => {
      if (x.role === 'assistant') return { role: 'assistant', content: x.text };
      const content = [];
      if (k === recent.length - 1) content.push(...photos.map(toImg));
      else if (withThumb.has(k)) content.push(...x.imgs.map(toImg));
      else if (x.imgs?.length) content.push({ type: 'text', text: '[тут було фото]' });
      content.push({ type: 'text', text: x.text });
      return { role: 'user', content };
    });
    while (h.length && h[0].role !== 'user') h.shift();
    return h;
  };

  let out = '';
  setStatus('Надсилаю…');
  window.scrollTo(0, document.body.scrollHeight);
  const chatAbort = new AbortController();
  const snd = $('#snd');
  if (snd) { snd.innerHTML = '⏹'; snd.setAttribute('aria-label', 'Зупинити'); snd.onclick = () => chatAbort.abort(); }
  // Слідкуємо за текстом, поки ти сам не почнеш гортати; повернешся в самий низ — слідкуємо знову
  const follow = { on: true, touching: false };
  const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 40;
  const stopFollow = () => { follow.on = false; };
  const onTouchStart = () => { follow.touching = true; follow.on = false; };
  const onTouchEnd = () => { follow.touching = false; };
  let lastY = window.scrollY;
  const onScroll = () => {
    if (window.scrollY < lastY - 4) follow.on = false; // рух угору (колесо, смуга прокрутки, клавіші, палець)
    else if (!follow.touching && atBottom()) follow.on = true;
    lastY = window.scrollY;
  };
  const onWheel = (e) => { if (e.deltaY < 0) stopFollow(); };
  window.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('touchstart', onTouchStart, { passive: true });
  window.addEventListener('touchend', onTouchEnd, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  const unfollow = () => { ['wheel', 'touchstart', 'touchend', 'scroll'].forEach((t, i) => window.removeEventListener(t, [onWheel, onTouchStart, onTouchEnd, onScroll][i])); };
  try {
    if (navigator.onLine === false) throw Object.assign(new Error('Немає інтернету.'), { net: true });
    const small = [];
    for (const p of imgs) small.push(await fileToJpeg(await (await fetch(p)).blob(), 800, 0.7));
    const context = await chatContext();
    const final = await job('chat', {}, () => ai.chatStream({
      signal: chatAbort.signal,
      context,
      profile: state.profile, items: state.items, history: build(imgs), historyLite: imgs.length ? build(small) : null,
      onStatus: setStatus,
      onRestart: (kept) => { out = kept; if (!out) setStatus(status); },
      onText: (t) => {
        out += t;
        if (!live.isConnected) return;
        if (!follow.on && !follow.touching && atBottom()) follow.on = true; // повернувся в самий низ
        live.innerHTML = md(stripTags(out));
        if (follow.on) window.scrollTo(0, document.documentElement.scrollHeight);
      },
    }));
    if (final.stop_reason === 'refusal') out = out || 'На це я відповісти не можу.';
    out = final.text || out;
    out = await rememberLikes(out);
    await pushChat({ role: 'assistant', text: out });
    await kv.set(PENDING, []);
    if (live.isConnected) { live.innerHTML = md(out) + CP; live.removeAttribute('id'); }
    else if (state.tab === 'chat') viewChat(); // сторінку перемалювали під час відповіді — показуємо збережене
  } catch (e) {
    if (e.message === 'Зупинено' && out.trim()) {
      // Зупинив посеред відповіді — лишаємо те, що Макс уже написав
      out = stripTags(out);
      await pushChat({ role: 'assistant', text: out + '\n\n(зупинено)' });
      if (live.isConnected) { live.innerHTML = md(out) + '<div class="sub" style="margin-top:6px">⏹ зупинено</div>' + CP; live.removeAttribute('id'); }
    } else {
      // Питання й фото лишаються в чаті — можна надіслати ще раз одним натиском
      netFailed = !!e.net;
      const why = e.message === 'Зупинено' ? 'Зупинено.' : `${e.message || 'Макс не відповів.'} Твоє повідомлення${imgs.length ? ' й фото' : ''} збережено.`;
      live.remove(); $('#ghost')?.remove();
      if ($('#msgs')) { $('#retryBox')?.remove(); $('#msgs').insertAdjacentHTML('beforeend', retryBox(why)); bindRetry(); window.scrollTo(0, document.body.scrollHeight); }
      else toast('Макс не відповів — повідомлення збережено в чаті');
    }
  } finally {
    chatBusy = false; unfollow(); cloud.holdSync(ai.busy()); setTimeout(lateRender, 1500);
    if (state.tab === 'chat' && $('#snd')) { const b = $('#snd'); b.innerHTML = I.send; b.setAttribute('aria-label', 'Надіслати'); b.onclick = () => chatSend && chatSend(); }
  }
}

// ---------- Свайпи ----------
async function swipeSheet() {
  if (state.items.length < 4) return toast('Додай у гардероб хоча б 4 речі');
  const s = sheet('<div class="h" style="margin-top:0">Подобається чи ні?</div><div class="sub">Свайпни вправо — подобається, вліво — ні</div><div id="sw"></div>');
  const box = $('#sw', s.el);
  box.innerHTML = loading('Макс складає outfits з твого гардероба…');
  let cards;
  try { cards = (await ai.swipeDeck({ profile: state.profile, items: state.items })).cards.filter((c) => c.item_ids.some(itemById)); }
  catch (e) { box.innerHTML = errBox(e); return; }
  const liked = [], disliked = [];
  let i = 0;
  const show = () => {
    if (i >= cards.length) return finish();
    const c = cards[i];
    box.innerHTML = `<div class="card" id="swCard" style="touch-action:pan-y;transition:transform .2s">
        <div class="between"><b>${esc(c.title)}</b><span class="sub">${i + 1}/${cards.length}</span></div>
        <div class="sub">${esc(c.style)}</div>
        <div class="outfit">${c.item_ids.map(itemById).filter(Boolean).map((x) => `<img src="${x.img || NOPHOTO}" alt="">`).join('')}</div></div>
      <div class="btns"><button class="btn" id="swNo" style="font-size:20px">✕</button><button class="btn pri" id="swYes" style="font-size:20px">♥</button></div>`;
    const card = $('#swCard', s.el);
    const vote = (yes) => {
      (yes ? liked : disliked).push(`${c.title} (${c.idea})`);
      card.style.transform = `translateX(${yes ? 120 : -120}%) rotate(${yes ? 12 : -12}deg)`;
      i++; setTimeout(show, 180);
    };
    $('#swYes', s.el).onclick = () => vote(true);
    $('#swNo', s.el).onclick = () => vote(false);
    let x0 = null;
    card.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    card.addEventListener('touchmove', (e) => { if (x0 !== null) card.style.transform = `translateX(${e.touches[0].clientX - x0}px) rotate(${(e.touches[0].clientX - x0) / 20}deg)`; }, { passive: true });
    card.addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 80) vote(dx > 0); else card.style.transform = '';
    });
  };
  const finish = async () => {
    box.innerHTML = loading('Макс оновлює твій профіль стилю…');
    const p = state.profile;
    p.swipeLikes = [...(p.swipeLikes || []), ...liked].slice(-40);
    p.swipeDislikes = [...(p.swipeDislikes || []), ...disliked].slice(-40);
    try { p.styleProfile = await ai.learnFromSwipes({ profile: p, liked, disliked }); } catch (e) { console.warn(e); }
    await saveProfile();
    box.innerHTML = `<div class="card"><b>Готово: ♥ ${liked.length} · ✕ ${disliked.length}</b><div class="sub" style="margin-top:6px;color:var(--ink)">${esc(p.styleProfile || '')}</div></div>
      <button class="btn full" style="margin-top:10px" id="swMore">Ще раунд</button>`;
    $('#swMore', s.el).onclick = () => { s.close(); swipeSheet(); };
  };
  show();
}

// ---------- Ранкові сповіщення ----------
const VAPID_PUBLIC = 'BONEv7n3Yju6pxAWbVPoM0sbj5J4V41o3TwXOMGhAOqlyua3reTr5bxcrYEqVDZEzoWJVRpRfLtsiwYE45eUpHA';
async function enablePush(out) {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Спершу додай FITLY на екран «Додому» (Safari → Поділитися → На початковий екран) і відкрий звідти.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Сповіщення не дозволені. Увімкни їх: Налаштування iPhone → Сповіщення → FITLY.');
    const reg = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const json = JSON.stringify(sub);
    await kv.set('pushSub', json);
    out.innerHTML = `<div class="sub" style="margin-top:8px;color:var(--ink)">Майже готово. Натисни «Скопіювати» і надішли цей код Claude в чат — він підключить ранкові сповіщення.</div>
      <textarea readonly style="margin-top:6px;font-size:11px;min-height:80px">${esc(json)}</textarea>
      <button class="btn sm full" style="margin-top:6px" id="pushCopy">Скопіювати</button>`;
    $('#pushCopy', out).onclick = async () => { await navigator.clipboard.writeText(json); toast('Скопійовано'); };
  } catch (e) { out.innerHTML = errBox(e); }
}

// ---------- Підбір зачіски ----------
function hairHtml(r) {
  return `<div class="card"><b>Твоя зачіска зараз</b><div class="sub" style="color:var(--ink);margin-top:4px">${esc(r.current)}</div>
      <div style="margin-top:10px"><b>Обличчя</b></div><div class="sub" style="color:var(--ink);margin-top:3px">${esc(r.face)}</div></div>
    <div class="tip"><div class="ava"><img src="${maxFace()}" alt=""></div><div><b>Макс:</b> ${esc(r.summary)}</div></div>
    ${r.options.map((o, i) => `<div class="card"><b>${i === 0 ? '★ ' : ''}${esc(o.name)}</b>
      <div class="sub" style="color:var(--ink);margin-top:4px">${esc(o.why)}</div>
      <div style="margin-top:8px"><b>Сказати барберу</b></div><div class="sub" style="color:var(--ink);margin-top:3px">${esc(o.barber)}</div>
      <div style="margin-top:8px"><b>Укладка</b></div><div class="sub" style="color:var(--ink);margin-top:3px">${esc(o.styling)}</div>
      <div class="sub" style="margin-top:6px">Стригтись: ${esc(o.maintenance)} · До outfits: ${esc(o.outfits)}</div></div>`).join('')}
    ${r.avoid?.length ? `<div class="card"><b>Чого уникати</b>${r.avoid.map((x) => `<div class="sub" style="color:var(--ink);margin-top:3px">• ${esc(x)}</div>`).join('')}</div>` : ''}`;
}

function hairSheet() {
  const p = state.profile;
  const s = sheet(`<div class="h" style="margin-top:0">Підібрати зачіску</div>
    <div class="card sub" style="color:var(--ink);line-height:1.5">Як зняти відео 360°: волосся як зазвичай, без шапки, денне світло. Телефон на рівні очей за ~50 см.
      Повільно повернись навколо (або попроси когось обійти тебе): спереду → бік → потилиця → інший бік, і нахили голову, щоб було видно верх. 15–20 секунд.<br><br>
      На iPhone 17 Pro для відео в FITLY вимкни HDR: Налаштування → Камера → Запис відео → «HDR-відео». Або просто зроби 5 фото: спереду, обидва боки, ззаду, згори.</div>
    <button class="btn pri full" style="margin-top:10px" id="hrPick">${I.cam} Вибрати відео або фото</button>
    ${p.hairResult ? '<button class="btn full" style="margin-top:8px" id="hrSee">Мій останній підбір</button>' : ''}
    <div id="hrRes"></div>`);
  $('#hrSee', s.el) && ($('#hrSee', s.el).onclick = () => { $('#hrRes', s.el).innerHTML = hairHtml(p.hairResult); });
  $('#hrPick', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true, accept: 'image/*,video/*' });
    if (!files.length) return;
    const res = $('#hrRes', s.el);
    res.innerHTML = loading('Беру кадри…');
    try {
      let frames = [];
      for (const f of files.slice(0, 8)) {
        if (f.type.startsWith('video/')) frames.push(...(await videoFrames(f, 8, 1280)));
        else frames.push(await fileToJpeg(f, 1280, 0.85));
      }
      frames = frames.slice(0, 10);
      const st = stopper();
      res.innerHTML = `<div class="thumbs">${frames.map((x) => `<img src="${x}" alt="">`).join('')}</div>${loading('Макс аналізує волосся й обличчя…')}${st.html}`;
      st.bind(res);
      const r = await ai.pickHairstyle({ signal: st.signal, profile: p, items: state.items, frames });
      p.hairResult = r;
      p.hairAnalysis = `Зараз: ${r.current} Найкраще: ${r.options.map((o) => o.name).join(', ')}. Уникати: ${(r.avoid || []).join('; ')}.`;
      await saveProfile();
      res.innerHTML = hairHtml(r) + '<div class="sub" style="text-align:center;margin-top:8px">Збережено — Макс пам\'ятає твою зачіску. Відео й кадри не збережені.</div>';
    } catch (e) { res.innerHTML = e.message === 'Зупинено' ? '<div class="sub">Зупинено</div>' : errBox(e); }
  };
}

// Повний перегляд збереженого аналізу
function analysisHtml(kind, r) {
  const L = (t, a) => (a?.length ? `<div style="margin-top:10px"><b>${t}</b>${a.map((x) => `<div class="sub" style="color:var(--ink);margin-top:3px">• ${esc(x)}</div>`).join('')}</div>` : '');
  if (kind === 'body') return `<div class="card"><b>${esc(r.body_type)}</b><div class="sub" style="color:var(--ink);margin-top:4px">${esc(r.summary)}</div>
    ${L('Що підкреслювати', r.strengths)}${L('Що пасує найбільше', r.best)}${L('Чого уникати', r.avoid)}
    <div style="margin-top:10px"><b>Довжина під твій зріст</b><div class="sub" style="color:var(--ink);margin-top:3px">${esc(r.length_tips)}</div></div></div>`;
  return `<div class="card"><b>${esc(r.face_shape)} · ${esc(r.color_type)}</b><div class="sub" style="color:var(--ink);margin-top:4px">${esc(r.summary)}</div>
    ${L('Кольори біля обличчя', r.best_colors)}${L('Краще уникати', r.avoid_colors)}</div>
    ${r.hairstyles.map((h) => `<div class="card"><b>${esc(h.name)}</b><div class="sub" style="color:var(--ink);margin-top:4px">${esc(h.why)}</div>
      <div class="sub" style="margin-top:6px"><b>Сказати барберу:</b> ${esc(h.barber)}</div></div>`).join('')}
    <div class="card"><b>Борода</b><div class="sub" style="color:var(--ink);margin-top:3px">${esc(r.beard)}</div>
      <div style="margin-top:10px"><b>Окуляри</b></div><div class="sub" style="color:var(--ink);margin-top:3px">${esc(r.glasses)}</div></div>`;
}
function showAnalysis(kind) {
  const p = state.profile;
  const r = kind === 'body' ? p.bodyResult : p.faceResult;
  const text = kind === 'body' ? p.bodyAnalysis : p.faceAnalysis;
  sheet(`<div class="h" style="margin-top:0">${kind === 'body' ? 'Мій аналіз фігури' : 'Мій аналіз обличчя'}</div>
    ${r ? analysisHtml(kind, r) : `<div class="card" style="white-space:pre-wrap;line-height:1.55;font-size:14px">${esc(text || '').replace(/\. (Пасує|Уникати|Довжини|Колоротип|Кольори біля обличчя|Зачіски|Борода|Окуляри):/g, '.\n\n<b>$1:</b>')}</div>`}`);
}

// ---------- Аналіз фігури / обличчя ----------
async function analysisFlow(kind) {
  const body = kind === 'body';
  const s = sheet(`<div class="h" style="margin-top:0">${body ? 'Аналіз фігури' : 'Обличчя й зачіска'}</div>
    <div class="card sub" style="color:var(--ink);line-height:1.5">${body
      ? 'Як зняти: у білизні, на повний зріст, телефон на рівні пояса за 2–3 м. Повільно повернись: спереду, боком, спиною, іншим боком. Рівне світло, однотонний фон. 10–20 секунд.'
      : 'Як зняти: без шапки, волосся як зазвичай, денне світло з вікна. Камера на рівні очей: обличчя спереду, повільно поверни голову вліво й управо, нахили трохи вниз — щоб було видно зачіску ззаду й збоку. 10–15 секунд.'}</div>
    <button class="btn pri full" style="margin-top:10px" id="anPick">${I.cam} Вибрати відео або фото</button><div id="anRes"></div>`);
  $('#anPick', s.el).onclick = async () => {
    const files = await pickFiles({ multiple: true, accept: 'image/*,video/*' });
    if (!files.length) return;
    const res = $('#anRes', s.el);
    res.innerHTML = loading('Беру кадри з відео…');
    try {
      let frames = [];
      for (const f of files.slice(0, 6)) {
        if (f.type.startsWith('video/')) frames.push(...(await videoFrames(f, body ? 6 : 6, 1280)));
        else frames.push(await fileToJpeg(f, 1280, 0.85));
      }
      frames = frames.slice(0, 8);
      res.innerHTML = loading('Макс аналізує…') + '<div class="sub" style="text-align:center">До хвилини</div>';
      const p = state.profile;
      const L = (t, a) => (a?.length ? `<div style="margin-top:10px"><b>${t}</b>${a.map((x) => `<div class="sub" style="color:var(--ink);margin-top:3px">• ${esc(x)}</div>`).join('')}</div>` : '');
      if (body) {
        const r = await ai.analyzeBody({ profile: p, frames });
        p.bodyResult = r;
        p.bodyAnalysis = `${r.body_type}. ${r.summary} Пасує: ${r.best.join('; ')}. Уникати: ${r.avoid.join('; ')}. Довжини: ${r.length_tips}`;
        res.innerHTML = `<div class="card"><b>${esc(r.body_type)}</b><div class="sub" style="color:var(--ink);margin-top:4px">${esc(r.summary)}</div>
          ${L('Що підкреслювати', r.strengths)}${L('Що пасує найбільше', r.best)}${L('Чого уникати', r.avoid)}
          <div style="margin-top:10px"><b>Довжина під твій зріст</b><div class="sub" style="color:var(--ink);margin-top:3px">${esc(r.length_tips)}</div></div></div>`;
      } else {
        const r = await ai.analyzeFace({ profile: p, frames });
        p.faceResult = r;
        p.faceAnalysis = `Форма обличчя: ${r.face_shape}. Колоротип: ${r.color_type}. Кольори біля обличчя: ${r.best_colors.join(', ')}; уникати: ${r.avoid_colors.join(', ')}. Зачіски: ${r.hairstyles.map((h) => h.name).join(', ')}. Борода: ${r.beard}. Окуляри: ${r.glasses}.`;
        res.innerHTML = `<div class="card"><b>${esc(r.face_shape)} · ${esc(r.color_type)}</b><div class="sub" style="color:var(--ink);margin-top:4px">${esc(r.summary)}</div>
          ${L('Кольори біля обличчя', r.best_colors)}${L('Краще уникати', r.avoid_colors)}</div>
          ${r.hairstyles.map((h) => `<div class="card"><b>${esc(h.name)}</b><div class="sub" style="color:var(--ink);margin-top:4px">${esc(h.why)}</div>
            <div class="sub" style="margin-top:6px"><b>Сказати барберу:</b> ${esc(h.barber)}</div></div>`).join('')}
          <div class="card"><b>Борода</b><div class="sub" style="color:var(--ink);margin-top:3px">${esc(r.beard)}</div>
            <div style="margin-top:10px"><b>Окуляри</b></div><div class="sub" style="color:var(--ink);margin-top:3px">${esc(r.glasses)}</div></div>`;
      }
      await saveProfile();
      frames = null;
      res.insertAdjacentHTML('beforeend', '<div class="sub" style="text-align:center;margin-top:8px">Збережено в профілі — Макс враховуватиме це в усіх порадах. Відео й кадри не збережені.</div>');
    } catch (e) { res.innerHTML = errBox(e); }
  };
}

// ---------- Хмара ----------
let cloudStatus = '';
async function renderCloud(box) {
  if (!box) return;
  if (!cloud.cloudReady()) { box.innerHTML = '<b>Хмара</b><div class="sub" style="margin-top:4px">Скоро: один гардероб на телефоні й ноутбуці.</div>'; return; }
  const user = await cloud.currentUser();
  if (!user) {
    box.innerHTML = `<b>Хмара: телефон + ноутбук</b>
      <div class="sub" style="margin-top:4px">Увійди тут і на іншому пристрої з тією самою поштою — гардероб, профіль, чат і все інше будуть однакові й не загубляться. Ключ Claude у хмару не йде.</div>
      <input id="cEmail" type="email" placeholder="пошта" style="margin-top:8px" autocomplete="username">
      <input id="cPass" type="password" placeholder="пароль (мін. 6 символів)" style="margin-top:6px" autocomplete="current-password">
      <div class="btns"><button class="btn" id="cNew">Створити акаунт</button><button class="btn pri" id="cIn">Увійти</button></div><div id="cMsg"></div>`;
    const go = async (create) => {
      const email = $('#cEmail', box).value.trim(), pass = $('#cPass', box).value;
      if (!email || pass.length < 6) return ($('#cMsg', box).innerHTML = errBox('Впиши пошту й пароль від 6 символів'));
      $('#cMsg', box).innerHTML = loading(create ? 'Створюю акаунт…' : 'Входжу…');
      try { await cloud.signIn(email, pass, create); renderCloud(box); }
      catch (e) { $('#cMsg', box).innerHTML = errBox(e); }
    };
    $('#cNew', box).onclick = () => go(true);
    $('#cIn', box).onclick = () => go(false);
    return;
  }
  box.innerHTML = `<div class="between"><b>Хмара</b><span class="sub" id="cSt">${esc(cloudStatus)}</span></div>
    <div class="sub" style="margin-top:4px">Увійшов як ${esc(user.email)}. Зміни синхронізуються самі.</div>
    <div class="btns"><button class="btn sm" id="cSync">Синхронізувати зараз</button><button class="btn sm" id="cOut">Вийти</button></div>`;
  $('#cSync', box).onclick = () => cloud.syncNow();
  $('#cOut', box).onclick = async () => { if (confirm('Вийти з хмари на цьому пристрої? Дані на телефоні лишаться.')) { await cloud.signOut(); renderCloud(box); } };
}
cloud.onSyncStatus(async (st) => {
  cloudStatus = st.state === 'busy' ? 'синхронізую…' : st.state === 'ok' ? `✓ ${st.at.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}` : st.state === 'error' ? '⚠ ' + st.message : '';
  const el = $('#cSt'); if (el) el.textContent = cloudStatus;
  if (st.state === 'ok' && st.changed) {
    await loadAll();
    customMax = (await kv.get('maxAvatar')) || null;
    // Раніше тут закривались усі вікна й екран перемальовувався — запит до Макса губився, щойно повернешся в програму
    renderLater = true;
    lateRender();
  }
});

// ---------- ПРОФІЛЬ ----------
// ---------- Профіль: список як в iPhone + «що ще зробити»; кожен розділ — окрема сторінка, усе зберігається само ----------
const PROF_STY = ['Streetwear', 'Old money', 'Класика', 'Casual', 'Мінімалізм', 'Спорт', 'Techwear'];
const PROF_FIELDS = {
  p_name: ['name', (v) => v.trim()], p_h: ['height', (v) => +v || ''], p_w: ['weight', (v) => +v || ''],
  p_city: ['city', (v) => v.trim() || 'Львів'], p_walk: ['walkMin', (v) => +v || 0], p_heat: ['heat', (v) => v],
  p_meas: ['measurements', (v) => v], p_inseam: ['inseam', (v) => v], p_outseam: ['outseam', (v) => v], p_foot: ['footLen', (v) => v],
  p_insole: ['insole', (v) => v.trim()], p_shoe: ['shoeSize', (v) => v.trim()], p_footNote: ['footNote', (v) => v.trim()],
  p_always: ['always', (v) => v.trim()], p_firm: ['firmLikes', (v) => v.trim()], p_notes: ['notes', (v) => v],
};

async function profileTodo() {
  const p = state.profile;
  const push = 'Notification' in window && Notification.permission === 'granted';
  const all = [
    [!!ai.getKey(), 'Додати ключ Claude — щоб Макс думав', 'keys'],
    [!!(p.name && p.height && p.weight), "Ім'я, зріст і вага", 'about'],
    [!!(p.inseam && p.insole), 'Мірки за 5 хвилин — штани й взуття сядуть точно', 'measure'],
    [!!(await kv.get('tryonPhoto')), 'Фото для примірки', 'tryon'],
    [!!getHfToken(), 'Токен Hugging Face — більше примірок', 'tryon'],
    [!!p.styleProfile, 'Скріни outfits, що подобаються', 'style'],
    [!!(p.bodyAnalysis || p.faceAnalysis), 'Аналіз фігури й обличчя', 'analysis'],
    [push, 'Ранкове сповіщення о 7:00', 'push'],
  ];
  return { left: all.filter((x) => !x[0]), pct: Math.round((all.filter((x) => x[0]).length / all.length) * 100) };
}

function openProfile() {
  const s = sheet('<div id="profMain"></div>');
  const draw = async () => {
    const p = state.profile;
    const box = $('#profMain', s.el);
    if (!box) return;
    const { left, pct } = await profileTodo();
    const theme = THEMES.find((t) => t.id === normTheme(p.theme))?.name || '';
    const row = (id, title, val = '') => `<button class="prow" data-sec="${id}"><span>${title}</span><span class="sub">${esc(val)} ›</span></button>`;
    box.innerHTML = `<div class="profhead"><span class="me-ava big"><span>${esc((p.name || 'Я')[0])}</span></span>
        <div style="flex:1;min-width:0"><b style="font-size:19px">${esc(p.name || 'Твій профіль')}</b>
        <div class="sub">${[p.height && p.height + ' см', p.weight && p.weight + ' кг', p.city].filter(Boolean).map(esc).join(' · ') || 'Заповни «Про мене»'}</div>
        <div class="pbar"><div style="width:${pct}%"></div></div><div class="sub" style="font-size:12px">Профіль заповнено на ${pct}%</div></div></div>
      ${left.length ? `<div class="todo-box"><b>Що ще зробити, щоб Макс знав тебе краще</b>${left.map(([, t, sec]) => `<button class="todo-row" data-sec="${sec}">○ ${esc(t)} <span>›</span></button>`).join('')}</div>` : ''}
      <div class="pgroup">${row('about', 'Про мене', p.city || '')}${row('body', 'Тіло й розміри', p.inseam ? `шов ${p.inseam}` : '')}${row('style', 'Мій стиль')}</div>
      <div class="pgroup">${row('tryon', 'Примірка на мені', getHfToken() ? 'токен ✓' : '')}${row('analysis', 'Аналіз фігури й обличчя', p.bodyAnalysis ? 'є' : '')}${row('max', 'Макс', 'обличчя')}</div>
      <div class="pgroup">${row('theme', 'Інтерфейс', theme)}${row('keys', 'Ключ Claude і хмара', ai.getKey() ? '✓' : 'потрібен')}${row('push', 'Сповіщення', '7:00')}${row('backup', 'Резервна копія')}</div>
      <div class="sub" style="text-align:center;margin-top:10px">Усе зберігається автоматично</div>`;
    box.querySelectorAll('[data-sec]').forEach((b) => (b.onclick = () => { const done = () => { draw(); render(); }; return b.dataset.sec === 'measure' ? measureSheet(done) : profSection(b.dataset.sec, done); }));
  };
  draw();
}

function profSection(id, onDone) {
  const p = state.profile;
  const T = {
    about: ['Про мене', `<div class="row"><div style="flex:2"><label class="f">Ім'я</label><input id="p_name" value="${esc(p.name)}"></div>
      <div style="flex:1"><label class="f">Зріст, см</label><input id="p_h" type="number" value="${esc(p.height)}"></div>
      <div style="flex:1"><label class="f">Вага, кг</label><input id="p_w" type="number" value="${esc(p.weight)}"></div></div>
    <div class="row"><div style="flex:2"><label class="f">Місто (погода)</label><input id="p_city" value="${esc(p.city)}"></div>
      <div style="flex:1"><label class="f">Пішки, хв</label><input id="p_walk" type="number" min="0" max="180" value="${esc(p.walkMin ?? 15)}"></div></div>
    <label class="f">Тепло / холод</label><textarea id="p_heat">${esc(p.heat)}</textarea>
    <label class="f">Що я люблю, навіть якщо Макс радить інакше</label><textarea id="p_firm" placeholder="Напр.: люблю обтягуючі футболки й кофти — підкреслюють м'язи">${esc(p.firmLikes || '')}</textarea>
    <label class="f">Завжди при мені (телефон, чохол, годинник…)</label>${inp('p_always', p.always, 'iPhone 17 Pro сріблястий, чорний шкіряний чохол')}
    <label class="f">Ще про мене</label><textarea id="p_notes">${esc(p.notes)}</textarea>`],
    body: ['Тіло й розміри', `<div class="sub">Макс перевіряє це в першу чергу для штанів, джинсів (особливо широких) і взуття.</div>
      <button class="btn pri full" style="margin-top:10px" id="goMeasure">Поміряти крок за кроком (5 хв)</button>
      <div class="row">${field('Нога по внутр. шву, см', `<input id="p_inseam" type="number" step="0.5" value="${esc(p.inseam || '')}" placeholder="90">`)}
        ${field('Штани від пояса до підлоги, см', `<input id="p_outseam" type="number" step="0.5" value="${esc(p.outseam || '')}" placeholder="115">`)}</div>
      <div class="row">${field('Довжина стопи, см', `<input id="p_foot" type="number" step="0.1" value="${esc(p.footLen || '')}" placeholder="29.5">`)}
        ${field('Устілка, що підходить, см', inp('p_insole', p.insole, '30.5–31'))}</div>
      <div class="row">${field('Звичайний розмір взуття', inp('p_shoe', p.shoeSize, '46'))}${field('Ширина / підйом стопи', inp('p_footNote', p.footNote, 'широка, високий підйом…'))}</div>
      <label class="f">Інші мірки</label><textarea id="p_meas" placeholder="Шия 41, груди 108, талія 88, плечі 50, рука 66. Ідеально сідають: Zara L, Nike XL…">${esc(p.measurements)}</textarea>
      <div class="sub" style="margin-top:6px">Порада: поміряй шов і устілку в джинсах і взутті, що сидять ідеально, і в картці речі постав «Як сидить: Ідеально» — Макс порівнюватиме нові речі з ними.</div>`],
    style: ['Мій стиль', `<label class="f">Улюблені стилі</label><div class="chips" id="p_sty" style="flex-wrap:wrap">${PROF_STY.map((x) => `<button class="chip ${p.styles.includes(x) ? 'on' : ''}" data-s="${x}">${x}</button>`).join('')}</div>
      <div class="card"><b>Що Макс зрозумів про мій стиль</b><div class="sub" id="sp" style="margin-top:6px;color:var(--ink)">${esc(p.styleProfile || 'Ще нічого — кинь скріни outfits, що подобаються (TikTok, Instagram, Pinterest).')}</div></div>
      <button class="btn pri full" style="margin-top:4px" id="shots">Завантажити скріни</button>
      <button class="btn full" style="margin-top:8px" id="styleMore">Усі мої скріни</button>
      <button class="btn full" style="margin-top:8px" id="swipeBtn">Свайпи: подобається / ні</button>
      <button class="btn full" style="margin-top:8px" id="bagsBtn">Сумки, які подобаються${p.bagStyle ? ' ✓' : ''}</button>`],
    tryon: ['Примірка на мені', `<div class="sub"><b>Як зробити найкраще фото:</b><br>
        • <b>Одяг:</b> облягаючий і однотонний — термокофта й термоштани, або обтягуюча футболка й легінси/велосипедки; можна в білизні (боксери). Без худі, курток і широкого одягу — інакше нова річ ляже на «товсте» тіло.<br>
        • <b>Поза:</b> стоїш рівно обличчям до камери, ноги на ширині плечей, руки трохи відведені від тіла (не притиснуті й не в кишенях), волосся не закриває шию й плечі.<br>
        • <b>Кадр:</b> на весь зріст від голови до стоп (для штанів і взуття обов'язково), телефон на рівні пояса, вертикально, з 2–3 м — краще на таймері або хай хтось сфотографує, а не в дзеркало.<br>
        • <b>Фон і світло:</b> рівна світла стіна, денне світло спереду, без тіней і без інших людей у кадрі.<br>
        Безкоштовно; фото зберігається тільки на твоєму телефоні.</div>
      <div class="thumbs" id="tryPh"></div>
      <button class="btn pri full" style="margin-top:8px" id="tryPhBtn">${I.cam} Моє фото для примірки</button>
      <label class="f">Токен Hugging Face (більше примірок на день)</label>
      <input id="hfTok" type="password" placeholder="hf_…" value="${esc(getHfToken())}" autocomplete="off">
      <div class="sub" id="hfState" style="margin-top:4px">${getHfToken() ? '✓ Токен збережено на цьому пристрої' : 'Встав токен — збережеться одразу. Створюється на huggingface.co → Settings → Access Tokens → тип Read.'}</div>`],
    analysis: ['Аналіз фігури й обличчя', `<div class="sub">Зніми коротке відео або кілька фото. Програма бере з нього кадри прямо на телефоні; Максу йдуть лише кадри для аналізу, а зберігається тільки текст порад — не фото й не відео.</div>
      <div class="btns"><button class="btn" id="anBody">Фігура</button><button class="btn" id="anFace">Обличчя й зачіска</button></div>
      <button class="btn pri full" style="margin-top:8px" id="anHair">✂ Підібрати зачіску${p.hairResult ? ' (є підбір)' : ''}</button>
      ${p.bodyAnalysis || p.faceAnalysis ? `<div class="btns">${p.bodyAnalysis ? '<button class="btn sm" id="seeBody">Мій аналіз фігури</button>' : ''}${p.faceAnalysis ? '<button class="btn sm" id="seeFace">Мій аналіз обличчя</button>' : ''}</div>` : ''}`],
    max: ['Макс', `<div class="card"><div class="row"><div class="ava" style="width:64px;height:64px"><img id="maxImg" src="${maxFace()}" alt=""></div>
      <div style="flex:1"><b>Обличчя Макса</b><div class="sub">Можеш поставити будь-яке фото</div></div>
      <button class="btn sm" id="maxBtn">Змінити</button></div></div>`],
    theme: ['Інтерфейс', `<div class="themes" id="theme">${THEMES.map((t) => `<button class="theme-card ${normTheme(p.theme) === t.id ? 'picked' : ''}" data-t="${t.id}" style="background:${t.bg};color:${t.ink};border-color:${t.edge}">
        <span class="sw" style="background:${t.accent}"></span><span class="sw" style="background:${t.gold}"></span>
        <b style="font-family:${t.font}">${t.name}</b><small>${t.note}</small></button>`).join('')}</div>`],
    keys: ['Ключ Claude і хмара', `<div class="card"><b>Ключ Claude API</b>
      <div class="sub" style="margin-top:4px">Потрібен, щоб Макс думав. Створюється на console.anthropic.com → API Keys. Зберігається тільки на цьому пристрої.</div>
      <input id="key" type="password" placeholder="sk-ant-…" value="${esc(ai.getKey())}" style="margin-top:8px" autocomplete="off">
      <div class="sub" id="keyState" style="margin-top:4px">${ai.getKey() ? '✓ Ключ збережено' : 'Встав ключ — збережеться одразу'}</div></div>
      <div class="card" id="cloudCard"></div>`],
    push: ['Сповіщення', `<div class="sub">Щоранку о 7:00: погода й «Макс готовий підібрати outfits». А ще — коли річ із «Бажаного» подешевшає. Працює, коли FITLY додана на екран «Додому».</div>
      <button class="btn pri full" style="margin-top:8px" id="pushBtn">Увімкнути сповіщення</button><div id="pushOut"></div>`],
    backup: ['Резервна копія', `<div class="sub">Файл з усім гардеробом і налаштуваннями — на випадок, якщо щось піде не так.</div>
      <div class="btns"><button class="btn" id="exp">Зберегти копію</button><button class="btn" id="imp">Відновити з копії</button></div>
      <button class="btn full" style="margin-top:8px" id="impChat">Повернути лише чат із копії</button>
      <div class="sub" style="margin-top:6px">Додасть у розмову з Максом повідомлення, яких бракує. Гардероб, профіль і решту не змінить.</div>`],
  };
  const [title, html] = T[id];
  const s = sheet(`<div class="h" style="margin-top:0">${title}</div>${html}`, onDone);
  const el = s.el;
  // Автозбереження полів профілю
  let t = null;
  const save = async () => {
    for (const [fid, [key, conv]] of Object.entries(PROF_FIELDS)) { const x = $('#' + fid, el); if (x) p[key] = conv(x.value); }
    if ($('#p_sty', el)) p.styles = [...el.querySelectorAll('#p_sty .on')].map((b) => b.dataset.s);
    await saveProfile();
  };
  const later = () => { clearTimeout(t); t = setTimeout(save, 500); };
  el.addEventListener('input', (e) => { if (e.target.id?.startsWith('p_')) later(); });
  el.addEventListener('change', (e) => { if (e.target.id?.startsWith('p_')) save(); });
  const on = (sel, fn) => { const x = $(sel, el); if (x) x.onclick = fn; };

  if ($('#p_sty', el)) $('#p_sty', el).onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) { b.classList.toggle('on'); save(); } };
  if ($('#theme', el)) $('#theme', el).onclick = (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    el.querySelectorAll('#theme [data-t]').forEach((x) => x.classList.toggle('picked', x === b));
    p.theme = b.dataset.t; applyTheme(); saveProfile();
  };
  on('#shots', async () => {
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    $('#sp', el).innerHTML = loading('Макс вивчає твій смак…');
    try {
      const photos = [];
      for (const f of files) photos.push(await fileToJpeg(f, 900, 0.8));
      await addStyleShots(photos);
      const r = await ai.analyzeStyle({ profile: p, photos: photos.slice(0, 12) });
      p.styleProfile = `${r.summary} Стилі: ${r.styles.join(', ')}. Кольори: ${r.colors.join(', ')}. Силуети: ${r.silhouettes}. Ключові речі: ${r.key_items.join(', ')}. Уникати: ${r.avoid.join(', ')}.`;
      $('#sp', el).textContent = p.styleProfile;
      await saveProfile();
      toast('Твій стиль збережено. Можеш поправити в чаті.');
    } catch (e) { $('#sp', el).innerHTML = errBox(e); }
  });
  on('#goMeasure', async () => { clearTimeout(t); await save(); s.close(); measureSheet(onDone); });
  on('#styleMore', () => styleGallery());
  on('#swipeBtn', () => { s.close(); swipeSheet(); });
  on('#bagsBtn', () => bagsSheet());
  on('#exp', exportBackup);
  on('#imp', importBackup);
  on('#impChat', importChatOnly);
  if ($('#cloudCard', el)) renderCloud($('#cloudCard', el));
  on('#pushBtn', () => enablePush($('#pushOut', el)));
  on('#anBody', () => analysisFlow('body'));
  on('#anFace', () => analysisFlow('face'));
  on('#anHair', () => hairSheet());
  on('#seeBody', () => showAnalysis('body'));
  on('#seeFace', () => showAnalysis('face'));
  on('#maxBtn', async () => {
    const [f] = await pickFiles();
    if (!f) return;
    customMax = await fileToJpeg(f, 400, 0.9);
    await kv.set('maxAvatar', customMax);
    $('#maxImg', el).src = customMax;
    toast('Нове обличчя Макса збережено');
  });
  if ($('#tryPh', el)) kv.get('tryonPhoto').then((ph) => { if (ph && $('#tryPh', el)) $('#tryPh', el).innerHTML = `<img src="${ph}" alt="">`; });
  on('#tryPhBtn', async () => {
    const [f] = await pickFiles();
    if (!f) return;
    const ph = await fileToJpeg(f, 1400, 0.92);
    await kv.set('tryonPhoto', ph);
    $('#tryPh', el).innerHTML = `<img src="${ph}" alt="">`;
    toast('Фото для примірки збережено');
  });
  if ($('#hfTok', el)) {
    const hfSave = () => {
      const v = $('#hfTok', el).value.trim();
      if (v && !/^hf_[A-Za-z0-9]{20,}$/.test(v)) { $('#hfState', el).innerHTML = '<span class="bad">Схоже, це не токен: він має починатися на hf_ і бути без пробілів</span>'; return; }
      setHfToken(v);
      $('#hfState', el).textContent = v ? '✓ Токен збережено на цьому пристрої' : 'Токен видалено';
      if (v) toast('Токен Hugging Face збережено — примірок буде більше');
    };
    $('#hfTok', el).addEventListener('input', hfSave);
  }
  if ($('#key', el)) {
    $('#key', el).addEventListener('input', () => {
      const v = $('#key', el).value.trim();
      if (v && !/^sk-ant-\S{20,}$/.test(v)) { $('#keyState', el).innerHTML = '<span class="bad">Ключ має починатися на sk-ant- і бути без пробілів</span>'; return; }
      ai.setKey(v);
      $('#keyState', el).textContent = v ? '✓ Ключ збережено' : 'Ключ видалено';
    });
  }
}

async function exportBackup() {
  const data = { profile: state.profile, items: await db.all('items'), diary: await db.all('diary'), chat: await kv.get('chat'), shop: await kv.get('shop_history'), myOutfits: await kv.get('myOutfits') };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `fitly-${today()}.json`;
  a.click();
}

// Повідомлення з копії додаємо до теперішніх — нічого не стираючи
async function addChat(list) {
  const cleared = (await kv.get(CHAT_CLEARED)) || 0;
  let n = 0;
  // Розмову колись очистили — даємо повідомленням нову дату, щоб хмара не прибрала їх знову
  const add = list.filter((m) => m && m.role && typeof m.text === 'string').map((m, i) => (cleared && (m.at || 0) <= cleared ? { ...m, at: cleared + 1 + i } : m));
  await updateChat((cur) => { const r = mergeChat(cur, add); n = r.length - cur.length; return r; });
  chatRev++;
  return n;
}
async function importChatOnly() {
  const [file] = await pickFiles({ accept: '.json,application/json,text/plain' });
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.chat) || !d.chat.length) return toast('У цьому файлі немає розмови');
    const n = await addChat(d.chat);
    toast(n ? `Повернуто повідомлень: ${n}` : 'У копії немає нічого нового — усе вже є в чаті');
    if (n) { document.querySelectorAll('.sheet-bg').forEach((x) => x.remove()); state.tab = 'chat'; render(); }
  } catch (e) { toast('Не вдалося прочитати файл: ' + (e.message || e)); }
}

async function importBackup() {
  const [file] = await pickFiles({ accept: '.json,application/json,text/plain' });
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    for (const it of d.items || []) await db.put('items', it);
    for (const x of d.diary || []) await db.put('diary', x);
    if (d.profile) await kv.set('profile', { ...(await kv.get('profile')), ...d.profile });
    if (d.chat) await addChat(d.chat);
    if (d.shop) await kv.set('shop_history', d.shop);
    if (d.myOutfits) await kv.set('myOutfits', d.myOutfits);
    document.querySelectorAll('.sheet-bg').forEach((x) => x.remove());
    await loadAll(); render();
    toast(`Відновлено: профіль${d.items?.length ? ` і ${d.items.length} речей` : ''}`);
  } catch (e) {
    toast('Не вдалося прочитати файл: ' + (e.message || e));
  }
}

// Речі, додані за посиланням раніше, тримали лише адресу фото на сайті. Скачуємо їх у програму.
async function saveShopPhotos() {
  const todo = state.items.filter((i) => /^https?:/.test(i.img || ''));
  if (!todo.length) return;
  let ok = 0;
  for (const it of todo) {
    try {
      const img = await downloadImage(it.img);
      await saveItem({ ...it, img, imgUrl: it.img });
      ok++;
    } catch (e) { console.warn('Фото не скачалось', it.name, e); }
  }
  if (ok) { toast(`Зберіг у програмі фото ${ok} ${ok === 1 ? 'речі' : 'речей'} із сайтів`); if (state.tab === 'wardrobe') viewWardrobe(); }
  if (ok < todo.length) setTimeout(() => toast(`Фото ${todo.length - ok} речей уже зникли з сайту — додай своє через «Змінити фото»`), ok ? 2800 : 0);
}

// ---------- Старт ----------
(async () => {
  await loadAll();
  customMax = (await kv.get('maxAvatar')) || null;
  if (new URLSearchParams(location.search).get('tab') === 'wish') { state.tab = 'shop'; state.shopTab = 'wish'; }
  render();
  saveShopPhotos();
  const resumed = await resumeJob().catch(() => false);
  cloud.startAutoSync();
  if (new URLSearchParams(location.search).get('morning') === '1' && ai.getKey() && !resumed) setTimeout(() => $('#gen')?.click(), 1500);
  setTimeout(() => checkWishlist(true), 4000); // бажане: раз на день, у фоні
  if (!state.profile.name) openProfile();
  else if (!ai.getKey()) setTimeout(() => toast('Додай ключ Claude API у профілі — кружечок угорі'), 800);
  // Нова версія завантажилась одразу після відкриття — показуємо її, якщо ти ще нічого не почав робити
  if (navigator.serviceWorker?.controller) {
    const t0 = Date.now();
    let touched = false;
    document.addEventListener('pointerdown', () => { touched = true; }, { once: true });
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!touched && !chatBusy && !ai.busy() && !fromMorning && Date.now() - t0 < 15000) location.reload(); });
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
})();
