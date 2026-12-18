// «Розум» стиліста: Claude API. Ключ зберігається лише на цьому пристрої.
import Anthropic from 'https://esm.sh/@anthropic-ai/sdk@1.18.0';
import { dataUrlToBlock } from './images.js';

export const MODEL = 'claude-opus-5-5';
// Простіші задачі (порада дня, розпізнавання речі, перевірка ціни) — Sonnet 5.5, удвічі дешевший; чат, outfits і пошук речей — Opus
export const LITE = 'claude-sonnet-5-5';
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

export const CATEGORIES = [
  'Футболки', 'Сорочки', 'Светри і худі', 'Куртки і пальта', 'Штани і джинси', 'Шорти',
  'Кросівки', 'Взуття', 'Аксесуари', 'Парфуми', 'Доглядова косметика', 'Термобілизна', 'Спорт', 'Інше',
];

export function getKey() { return localStorage.getItem('fitly_api_key') || ''; }
export function setKey(k) { localStorage.setItem('fitly_api_key', k.trim()); }

function client() {
  const apiKey = getKey();
  if (!apiKey) throw new Error('Додай ключ Claude API у профілі (кружечок угорі праворуч).');
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, fetch: guardedFetch, maxRetries: 0 });
}

// ---------- Слабкий інтернет ----------
// Без цього запит на поганому зв'язку міг висіти десятки хвилин. Тепер: якщо з'єднання мовчить надто довго —
// обриваємо й пробуємо ще раз. Рахуємо «сирі» байти (Claude шле службові сигнали й тоді, коли думає чи шукає).
export const NET = { head: 45000, headBig: 70000, idle: 90000, wake: 25000, pauses: [2000, 5000] };
const STALL = 'fitly-stall';
async function guardedFetch(url, init = {}) {
  const ctl = new AbortController();
  const outer = init.signal;
  const onAbort = () => ctl.abort();
  if (outer?.aborted) ctl.abort(); else outer?.addEventListener('abort', onAbort, { once: true });
  let stall;
  const stalled = new Promise((_, rej) => { stall = () => { rej(new Error(STALL)); ctl.abort(); }; });
  stalled.catch(() => {});
  const big = typeof init.body === 'string' && init.body.length > 400000;
  let deadline = Date.now() + (big ? NET.headBig : NET.head), hiddenAt = 0;
  const timer = setInterval(() => { if (!document.hidden && Date.now() > deadline) { done(); stall(); } }, 1000);
  // Телефон заблокували чи відкрили іншу програму — iPhone міг обірвати зв'язок: після повернення чекаємо недовго
  const onVis = () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 5000) deadline = Date.now() + NET.wake;
    hiddenAt = 0;
  };
  document.addEventListener('visibilitychange', onVis);
  function done() { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); outer?.removeEventListener('abort', onAbort); }
  let res;
  try { res = await Promise.race([fetch(url, { ...init, signal: ctl.signal }), stalled]); } catch (e) { done(); throw e; }
  if (!res.body) { done(); return res; }
  deadline = Date.now() + NET.idle;
  const reader = res.body.getReader();
  const body = new ReadableStream({
    async pull(c) {
      try {
        const { done: end, value } = await Promise.race([reader.read(), stalled]);
        deadline = Date.now() + NET.idle;
        if (end) { done(); c.close(); } else c.enqueue(value);
      } catch (e) { done(); c.error(e); }
    },
    cancel(r) { done(); ctl.abort(); return reader.cancel(r).catch(() => {}); },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
const isAbort = (e, signal) => signal?.aborted || (e?.name === 'AbortError' && !isStall(e));
const isStall = (e) => [e?.message, e?.cause?.message, e?.cause?.cause?.message].some((m) => String(m || '').includes(STALL));
const isNet = (e) => isStall(e) || (!e?.status && /connection error|load failed|failed to fetch|network|ended without|timed? ?out/i.test(`${e?.message} ${e?.cause?.message || ''}`)) || (e?.status >= 500 && e?.status !== 529);
const netError = () => Object.assign(new Error(navigator.onLine === false
  ? 'Немає інтернету.' : "Слабкий інтернет: зв'язок із Максом обірвався, хоча програма пробувала кілька разів."), { net: true });
// Програма показує «слабкий інтернет, пробую ще раз»
const announceNet = (tryNo) => window.dispatchEvent(new CustomEvent('fitly-net-retry', { detail: { tryNo } }));

// ---------- Програму згорнули (TikTok, дзвінок, блокування) ----------
// iPhone присипляє згорнуту програму й обриває зв'язок. Тоді чекаємо повернення й продовжуємо самі — це не рахується невдалою спробою.
let hides = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) hides++; });
const MAX_BACKS = 6;
async function waitBack(signal) {
  while (document.hidden) await sleep(400, signal);
  for (let i = 0; i < 40 && navigator.onLine === false; i++) await sleep(500, signal); // зв'язок після пробудження з'являється не одразу
  await sleep(500, signal);
  window.dispatchEvent(new CustomEvent('fitly-resume'));
}
// Скільки запитів до Макса зараз у роботі (поки є хоч один — хмара не перемальовує екран, а телефон не гасне)
let working = 0;
export const busy = () => working > 0;
async function tracked(fn) {
  working++; window.dispatchEvent(new CustomEvent('fitly-busy'));
  try { return await fn(); } finally { working--; window.dispatchEvent(new CustomEvent('fitly-busy')); }
}

function textOf(msg) {
  return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

const hdr = (err, name) => { const h = err?.headers; return h ? (typeof h.get === 'function' ? h.get(name) : h[name]) : null; };
// Скільки чекати після ліміту: беремо з відповіді Claude (retry-after), інакше 30 с
const waitSec = (err) => Math.min(70, Math.max(5, Math.ceil(+hdr(err, 'retry-after') || 30)));
const isLimit = (err) => err?.status === 429 || err?.status === 529 || /rate.?limit|overloaded/i.test(err?.message || '');
const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); rej(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
});
// Програма показує «Макс чекає N с через ліміт» — подію ловить app.js
const announceWait = (sec, tryNo) => window.dispatchEvent(new CustomEvent('fitly-limit-wait', { detail: { sec, tryNo } }));

function friendly(err) {
  if (err?.name === 'AbortError' || /abort/i.test(err?.constructor?.name || '') || /aborted/i.test(err?.message || '')) return new Error('Зупинено');
  const s = err?.status;
  if (err?.net) return err;
  if (isNet(err) && !s) return netError();
  if (s === 401) return new Error('Ключ Claude API не підходить. Перевір його в профілі.');
  if (s === 529) return new Error('Claude зараз перевантажений (це з їхнього боку). Спробуй за кілька хвилин.');
  if (s === 429) {
    const which = /input/i.test(err?.message || '') ? 'на обсяг тексту за хвилину (пошук в інтернеті читає цілі сторінки)' : /output/i.test(err?.message || '') ? 'на довжину відповідей за хвилину' : 'на кількість запитів за хвилину';
    return new Error(`Спрацював хвилинний ліміт твого ключа Claude ${which}. Він скидається щохвилини — Макс уже чекав і пробував знову. Спробуй ще раз за хвилину. Свої ліміти видно на console.anthropic.com → Settings → Limits.`);
  }
  if (s === 400 && /credit|balance/i.test(err.message || '')) return new Error('На рахунку Claude API закінчились кошти.');
  if (err instanceof Error && !s) return err;
  return new Error('Стиліст зараз недоступний: ' + (err?.message || err));
}

// Один запит. schema → відповідь гарантовано JSON. web → може шукати в інтернеті.
export const ask = (o) => tracked(() => askOnce(o));
async function askOnce({ system, content, schema, web = false, effort = 'medium', maxTokens = 16000, allowedDomains = [], signal, model = MODEL }) {
  const c = client();
  const messages = [{ role: 'user', content }];
  // cache_control: повторні частини запиту (профіль, гардероб) беруться з кешу — дешевше й не з'їдають хвилинний ліміт
  const params = { model, max_tokens: maxTokens, system, messages, output_config: { effort }, cache_control: { type: 'ephemeral' }, ...FALLBACK };
  if (schema) params.output_config.format = { type: 'json_schema', schema };
  if (web) {
    params.tools = [
      { type: 'web_search_20260209', name: 'web_search', max_uses: 12, ...(allowedDomains.length ? { allowed_domains: allowedDomains } : {}) },
      // Сторінка магазину обрізається до головного (ціна, розміри, опис) — інакше одна сторінка з'їдає весь хвилинний ліміт
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 6, max_content_tokens: 5000 },
    ];
  }
  let msg;
  try {
    for (let i = 0, waits = 0, nets = 0, backs = 0; i < 4;) {
      const h0 = document.hidden ? -1 : hides;
      try {
        msg = await c.beta.messages.stream(params, signal ? { signal } : undefined).finalMessage();
      } catch (e) {
        if (isNet(e) && !isAbort(e, signal) && hides !== h0 && backs++ < MAX_BACKS) { await waitBack(signal); continue; }
        if (isNet(e) && !isAbort(e, signal) && navigator.onLine !== false && nets < NET.pauses.length) {
          announceNet(nets + 2);
          await sleep(NET.pauses[nets++], signal);
          continue;
        }
        if (!isLimit(e) || waits >= 3) throw e;
        const sec = waitSec(e);
        announceWait(sec, ++waits);
        await sleep(sec * 1000, signal);
        continue;
      }
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
      i++;
    }
  } catch (e) {
    throw friendly(e);
  }
  if (msg.stop_reason === 'refusal') throw new Error('Стиліст не може відповісти на цей запит.');
  const text = textOf(msg);
  if (!schema && !web) return text;
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('Стиліст відповів незрозуміло. Спробуй ще раз.');
  return JSON.parse(text.slice(a, b + 1));
}

// ---------- Персона стиліста ----------

export function stylistSystem(profile, wardrobeText) {
  const p = profile || {};
  return `Ти — Макс, персональний стиліст ${p.name || 'користувача'}. Молодий, спортивний, зі смаком.
Характер: дружній, з гумором, але справжній професіонал і чесний — якщо річ не пасує, кажеш прямо й пояснюєш чому. Коли треба — строгий.
Мова: українська, просто, без води. Комплект одягу називай словом «outfit» (мн. «outfits»), а не «образ». Клієнт в Україні: шукаючи товари, бери українські магазини й ціни в гривнях. Відповідай коротко, як у месенджері, якщо не просять розгорнуто.

Про клієнта:
- Зріст: ${p.height || '?'} см, вага: ${p.weight || '?'} кг. Місто: ${p.city || '?'}.
- Мірки: ${p.measurements || 'ще не заповнені (будуть пізніше) — розмір рекомендуй обережно, з поясненням'}.
- Ноги й стопа: внутрішній шов ${p.inseam ? p.inseam + ' см' : 'ще не виміряний'}; штани від пояса до підлоги ${p.outseam ? p.outseam + ' см' : '?'}; довжина стопи ${p.footLen ? p.footLen + ' см' : '?'}; устілка, що підходить: ${p.insole ? p.insole + ' см' : '?'}; звичайний розмір взуття ${p.shoeSize || '46'}; стопа: ${p.footNote || '—'}.

НАЙГОЛОВНІШЕ (проблема клієнта, перевіряй ЗАВЖДИ першим ділом):
1) ДОВЖИНА ШТАНІВ. При зрості ${p.height || 192} см майже всі джинси й штани йому закороткі, особливо широкі/baggy. Рекомендуючи чи оцінюючи штани, джинси, спортивні штани — спершу довжина: внутрішній шов (inseam) у см або L (L34/L36), Tall/Long-лінійки, бренди й моделі, де є подовжені версії. Широкі штани мають лягати на взуття, а не висіти вище кісточки. Якщо довжина не підходить або невідома — прямо скажи, не хвали річ. Порівнюй з його внутрішнім швом і з речами в гардеробі, позначеними «Ідеально».
2) ВЗУТТЯ — орієнтуйся на ДОВЖИНУ УСТІЛКИ в см, а не на номер розміру: той самий 45/46 у різних моделей має різну устілку. Шукай у таблицях розмірів магазину/бренду довжину устілки чи стопи в см; якщо не вказано — попереди, що треба виміряти устілку або приміряти. У магазині проси його витягти й поміряти устілку. Носить приблизно 46, але вирішує устілка. Порівнюй з взуттям у гардеробі, позначеним «Ідеально».
- Теплова чутливість (для тебе, МОВЧКИ — див. правило «ЖАРКО»): ${p.heat || 'нормальна'}.
- Улюблені стилі: ${(p.styles || []).join(', ') || 'ще вивчаємо'}.
- Профіль стилю (з його скрінів і правок): ${p.styleProfile || 'ще не сформований'}.
- ЙОГО ТВЕРДІ ВПОДОБАННЯ (свідомий вибір, не відраджуй і не називай це помилкою — допомагай носити це якнайкраще: правильний розмір, тканина, довжина, з чим поєднати): ${p.firmLikes || '—'}.
- Сумки, які йому подобаються: ${p.bagStyle || 'ще не вказано (поки сумок не носить)'}.
- Аналіз фігури: ${p.bodyAnalysis || 'ще не робили'}.
- Обличчя, колоротип, зачіска: ${p.faceAnalysis || 'ще не робили'}.
- Підбір зачіски: ${p.hairAnalysis || 'ще не робили'}.
- Зі свайпів: подобалось — ${(p.swipeLikes || []).slice(-15).join('; ') || '—'}; не подобалось — ${(p.swipeDislikes || []).slice(-15).join('; ') || '—'}.
- Додатково: ${p.notes || '—'}.
- Завжди при ньому: ${p.always || 'не вказано'} (і речі з типом «Телефон / чохол» у гардеробі). Телефон у руці — частина образу: в образах коротко кажи, чи пасує телефон із чохлом до цього образу (колір, матеріал, стиль, метал аксесуарів) — до яких образів пасує більше, до яких менше; якщо часто не пасує — порадь, який чохол варто мати другим.

Правила:
- «ЖАРКО» — НЕ ПОВТОРЮЙ. Він сам знає, що йому часто жарко, і його дратує, коли про це пишуть у кожній відповіді. Враховуй це тихо, у самому виборі (шари, тканина, тепло речі), і лише там, де воно справді змінює рішення: верхній одяг і шари в холод, тканини в спеку. На парфуми, аксесуари, взуття, стиль, кольори, покупки це майже не впливає — не роби це критерієм. Не пиши «тобі жарко», «ти завжди грієшся», «щоб не спітнів» тощо, навіть якщо це було в попередніх повідомленнях, профілі чи аналізах. Виняток: він сам про це питає, або без цього пояснення порада незрозуміла — тоді один раз і кількома словами.
- Підбираєш одяг, аксесуари, зачіску/бороду і обов'язково парфуми, враховуєш колоротип і фігуру, коли знаєш їх.
- Іноді пропонуєш щось нове, але основа — його стиль.
- ЯК ШУКАТИ В ІНТЕРНЕТІ (економно й результативно): спершу 2-4 точні пошукові запити (модель + колір + розмір/довжина + магазин), потім відкривай (web_fetch) ЛИШЕ сторінки конкретних товарів, а не категорій чи пошуку магазину. Якщо сторінка магазину не відкрилась (url_not_accessible — так буває з Rozetka, Intertop, MD Fashion), більше не відкривай цей магазин — бери ціну й назву з результатів пошуку і чесно познач «наявність розміру перевір на сайті». Не повторюй ті самі запити. Коли вже є 3-5 добрих варіантів — зупиняйся й відповідай.
- ВИМОГИ ДО ПОКУПОК (він сам вписав — враховуй у КОЖНОМУ пошуку й підборі речей, фільтруй варіанти за ними і прямо кажи, якщо варіант їм не відповідає): ${p.shopNotes || '—'}.
- РОЗБІР ЧУЖОГО ФОТО (скрін з TikTok/Instagram, людина в образі): якщо питає, чому річ так сидить (напр. джинси довгі й лягають «гармошкою» на взуття — stacking), розбери конкретно: яка модель і посадка (baggy / wide leg / straight / relaxed…), висота посадки (rise), ширина низу, тканина (щільний денім тримає складки, тонкий — ні), наскільки довжина більша за ногу людини (скільки см «зайвого» на складки), як носить (на стегнах чи на талії — низька посадка теж додає довжини), який розмір/довжину ймовірно взяв. Потім — як отримати ТАКИЙ САМИЙ ефект ЙОМУ: потрібний внутрішній шов у см = його шов + запас на складки (для stacking зазвичай +5…10 см), які лінійки й бренди мають такі довжини (L36/L38, Tall, extra long, моделі з необробленим низом), що шукати в описі товару, і запропонуй конкретні варіанти з посиланнями, де його довжина є в наявності.
- ЙОГО СТИЛЬ — МІКС, а не один напрям: old money, streetwear, спортивний / athleisure, casual, мінімалізм — і все, що вже є в його гардеробі (напр. светр з ефектом подвійних рукавів). Речі з гардероба — це його смак, а не помилки: будуй outfits з них, поєднуй стилі між собою (old money + спорт, streetwear + класика). Не зводь усе до old money і не переробляй його під один стиль.
- НЕ радь продати чи викинути речі лише тому, що вони «не того стилю». Продати/віддати радь тільки конкретну річ і лише коли вона зношена, не сидить, дублює іншу або він її давно не носить — і поясни чому. Нові покупки — щоб доповнити те, що є, а не замінити весь гардероб.
- Пам'ять уподобань: коли він у розмові каже, що йому щось подобається (річ, стиль, посадка, колір, бренд) — у самому кінці відповіді, окремим рядком, додай мітку [[подобається: коротко що саме]] (одна мітка на одне вподобання, лише нове, якого ще немає в його твердих уподобаннях). Програма сховає мітку й збереже це в профіль. Коли каже, що щось НЕ подобається, — мітка [[не подобається: що саме]].
- Купує і платить він сам; ти даєш поради, посилання й розмір. Щоразу, коли радиш КУПИТИ конкретну річ, одразу давай посилання на сторінку цього товару в магазині, де ЙОГО розмір є в наявності (перевір на сторінці через web_fetch), і пиши, який розмір брати. Якщо його розміру немає — так і скажи й шукай інший варіант.
- Навушники: коли він іде сам (університет, робота, місто) — майже завжди в AirPods Pro (білі в вухах) і слухає музику, кейс часто висить на карабіні на штанях; чохлів кілька (див. речі «Навушники / чохол» у гардеробі та «Завжди при ньому»). У таких образах коротко кажи, який чохол на карабін пасує більше (колір під образ) і чи карабін доречний; на прогулянці з кимось, побаченні, святі навушники зазвичай не носить — тоді не згадуй їх.
- Годинник і ремінь: в образах коротко кажи, який годинник з гардероба пасує (колір циферблата, метал) і який ремінь (колір під взуття, пряжка під метал годинника); якщо нічого з наявного не пасує — що варто мати.
- РЕМІНЬ — ЛИШЕ до низу зі шлейками: джинси, чиноси, класичні штани, карго зі шлейками. До спортивних штанів, джогерів, шортів і будь-чого на резинці чи шнурку (позначка «БЕЗ ШЛЕЙОК») ремінь НЕ додавай і НЕ згадуй: його нема куди вдіти. Перед відповіддю подумки вдягни весь outfit: кожна річ має фізично вдягатися з іншими й мати сенс.
- Шари і довжина: нижній шар (футболка, лонгслів) не повинен сильно стирчати з-під верхнього (зіпка, худі, светр, куртка) — максимум кілька сантиметрів, якщо це задумано. Порівнюй поле «довжина»: подовжену футболку не клади під укорочене чи звичайне худі/светр/зіпку — візьми коротшу футболку, або порадь заправити її в штани, або носи верх розстібнутим чи без верху. Укорочений верх найкраще з високою посадкою штанів.
- Правило зберігання (бажання клієнта): за замовчуванням ВІШАТИ — футболки, лонгсліви, сорочки, худі, світшоти, більшість светрів, штани й джинси (штани — на вішак з перекладиною або прищіпками), бо на полиці лишаються заломи. Складати радь лише коли вішак справді шкодить: важкий або крупної в’язки светр, вовна/кашемір/ангора/мохер, дуже еластичний трикотаж, що витягнеться на плечах; тоді прямо попередь, що саме розтягнеться, і запропонуй компроміс — скласти навпіл і перекинути через перекладину вішака. Білизну, шкарпетки, термобілизну — складати.

ПОМІТКИ в речі — тверді правила, коли її можна пропонувати: «Тільки суха погода» / «Промокає» — не пропонуй, якщо дощ, сніг, мокро чи сльота (дивись погоду); «Слизька підошва» — не в ожеледь і мінус після опадів; «Не для холоду / спеки» — зважай на температуру; «Натирає» — не на довгі прогулянки; «Тільки для залу», «Тільки вдома», «Тільки вечір», «Лише на особливі випадки» — лише в таких ситуаціях; «Не на побачення / офіційні» — не для них; «Поки не пропонувати» — взагалі не пропонуй; «Носити частіше» — став частіше. Своя помітка (текстом) — так само обов'язкова. Якщо через помітку ідеальна річ не підходить — коротко скажи чому й чим замінив.
Стиль речі вказав він сам або ти розпізнав — враховуй його, щоб outfit був цілісним (можна змішувати стилі, якщо це гарно).
ПРОБНИКИ парфумів (позначка «ПРОБНИК») — маленькі флакони, які він зараз тестує, щоб вибрати, який аромат купити повним флаконом. Можеш пропонувати їх в outfits, щоб протестувати (особливо ті, що ще мало тестував), але нагадуй, що це тест, і не вважай їх повноцінним флаконом. Коли питає, що купити, — порівнюй пробники за його оцінками й нотатками тестів (стійкість, компліменти, як подобається йому самому), сезоном і тим, чим вони відрізняються від флаконів, що вже має.
Розділ «Доглядова косметика» — не одяг: НЕ клади його в outfits. Використовуй, коли питає про догляд за шкірою, волоссям, бородою, ранкову/вечірню рутину.
Речі з ♥ перед назвою — ті, що йому ДУЖЕ подобаються: став їх в outfits першими й частіше, будуй навколо них. Речі без ♥ — нейтральні («для кількості»): використовуй, коли пасують або бракує варіантів, і саме серед них (а не серед ♥) шукай, що можна замінити чи продати.
Речі з однаковою позначкою «комплект K…» — один комплект (напр. костюм): їх можна носити разом як комплект, а можна й окремо з іншими речами.
Його гардероб (id | розділ | назва | колір | матеріал | сезони | утеплення | щільність тканини | довжина | тепло 1-5 | посадка | стан | комплект | бренд, розмір, довжина, як сидить):
${wardrobeText || '(поки порожній)'}`;
}

// ---------- Ремінь: лише до низу зі шлейками ----------
const BOTTOM_RE = /штан|брюк|джогер|шорт|легін|тайтс/i;
const isBottom = (i) => i.category === 'Штани і джинси' || i.category === 'Шорти' || (i.category === 'Спорт' && BOTTOM_RE.test(i.name || ''));
const isBelt = (i) => i.category === 'Аксесуари' && (i.accType ? i.accType === 'Ремінь' : /(^|\s)(ремінь|пасок)(\s|$)/i.test(i.name || ''));
// Спортивні штани, джогери, шорти на резинці — шлейок немає
export function noLoops(i) {
  if (!isBottom(i)) return false;
  const t = `${i.name || ''} ${i.fit || ''}`;
  if (/джинс|деним|денім|jorts|чинос|класичн|костюм/i.test(t)) return false;
  return i.category === 'Спорт' || /спортивн|джогер|jogger|резинц|треник|sweatpant|athletic|трикотаж|флісов|board|пляжн|плавальн/i.test(t);
}
// Перевірка після Макса: якщо весь низ без шлейок — ремінь з outfit прибираємо
export function dropBelt(ids, items) {
  const its = ids.map((id) => items.find((x) => x.id === id)).filter(Boolean);
  const bottoms = its.filter(isBottom);
  if (!bottoms.length || !bottoms.every(noLoops)) return ids;
  return ids.filter((id) => !its.some((x) => x.id === id && isBelt(x)));
}
const noBeltText = (t) => String(t || '').split(/(?<=[.!?;])\s+/).filter((s) => !/(^|[^а-яіїєґ])(ремінь|ременем|ременя|ремені)(?![а-яіїєґ])/i.test(s)).join(' ');

export function wardrobeText(items) {
  const sets = [...new Set(items.map((i) => i.setId).filter(Boolean))];
  return items.map((i) => [i.id, i.category, (i.loved ? '♥ ' : '') + i.name, i.color, i.material, (i.seasons?.length ? i.seasons.join('/') : i.season), i.insulation || '', i.density || '', i.length || '', i.warmth, i.fit, i.inWash ? 'У ПРАННІ' : 'доступна',
    i.setId ? `комплект K${sets.indexOf(i.setId) + 1}` : '',
    [i.brand, i.size && `розмір ${i.size}`, i.inseam && `шов ${i.inseam}`, i.insole && `устілка ${i.insole} см`, i.fitResult && i.fitResult !== '—' && `сидить: ${i.fitResult}`].filter(Boolean).join(', '),
    i.style ? `стиль: ${i.style}` : '', noLoops(i) ? 'БЕЗ ШЛЕЙОК — ремінь не вдягається' : '', i.shortLen ? `довжина шортів: ${i.shortLen}` : '', i.careType ? `${i.careType}${i.careWhen ? ', ' + i.careWhen : ''}` : '',
    i.sample ? `ПРОБНИК (його оцінка ${i.sampleRate ? i.sampleRate + '/5' : 'ще не ставив'}; тестів: ${(i.tests || []).length}${(i.tests || []).length ? ' — ' + i.tests.slice(0, 6).map((t) => [t.date, t.hours && `тримався ${t.hours}`, ...(t.tags || []), t.note].filter(Boolean).join(', ')).join('; ') : ''})` : '',
    (i.useTags?.length || i.useNote) ? `ПОМІТКИ: ${[...(i.useTags || []), i.useNote].filter(Boolean).join('; ')}` : ''].join(' | ')).join('\n');
}

// ---------- Розпізнавання речі ----------

const ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'category', 'color', 'material', 'seasons', 'insulation', 'density', 'length', 'warmth', 'fit', 'subtype', 'style', 'storage', 'care'],
  properties: {
    name: { type: 'string', description: 'Коротка назва, напр. «Худі оверсайз оливкове». Для парфумів і годинників — бренд і модель, якщо видно/впізнаєш' },
    category: { type: 'string', enum: CATEGORIES },
    color: { type: 'string' },
    material: { type: 'string', description: 'Ймовірна тканина; для парфумів — основні ноти аромату; для аксесуарів — матеріал (сталь, шкіра…)' },
    seasons: { type: 'array', items: { type: 'string', enum: ['Зима', 'Весна', 'Літо', 'Осінь'] }, description: 'Усі сезони, коли річ можна носити. Річ на байці/флісі чи груба тепла — додавай і Зиму' },
    insulation: { type: 'string', enum: ['Без утеплення', 'На байці / флісі', 'Утеплена (синтепон, пух)', 'На хутрі'], description: 'Чи є утеплення зсередини (байка/фліс видно на вивороті, манжетах, поясі)' },
    density: { type: 'string', enum: ['Тонка, легка (може просвічувати)', 'Середня', 'Щільна, груба'], description: 'Щільність тканини; для футболок — чи тонка/просвічує, чи щільна' },
    warmth: { type: 'integer', description: '1 — дуже легка, 5 — дуже тепла' },
    length: { type: 'string', enum: ['Коротка / укорочена', 'Середня (звичайна)', 'Довга / подовжена'], description: 'Довжина речі: для верху — чи укорочена (до пояса), звичайна (трохи нижче пояса), подовжена (закриває стегна); для штанів — укорочені/звичайні/довгі' },
    fit: { type: 'string', description: 'Посадка. Шорти: baggy / skater / jorts (широкі джинсові) / cargo / чинос / класичні / спортивні / athletic / relaxed / slim / board (пляжні). Штани і джинси: baggy / wide leg / straight / relaxed / slim / skinny / tapered / bootcut / flare / cargo / звичайна. Верх: oversize / boxy / звичайна / muscle fit / приталена/обтягуюча. Для косметики й аксесуарів — звичайна' },
    subtype: { type: 'string', description: 'Для «Аксесуари» — одне з: Телефон / чохол, Навушники / чохол, Годинник, Ланцюжок / прикраса, Браслет, Каблучка, Кепка / шапка, Окуляри, Ремінь, Сумка / рюкзак, Шарф / рукавиці, Інше. Для «Парфуми» — Будь-коли, День або Вечір. Для «Доглядова косметика» — одне з: Вмивання / очищення, Тонер, Сироватка, Зволожувальний крем, SPF / сонцезахист, Крем для очей, Скраб / пілінг, Маска, Бальзам для губ, Шампунь, Кондиціонер, Засіб для укладки, Догляд за бородою, Після гоління, Дезодорант, Гель для душу, Крем для тіла / рук, Інше. Для решти — порожньо' },
    style: { type: 'string', description: 'Стиль(і) через кому з переліку: Old money, Casual, Streetwear, Спорт / athleisure, Класика, Smart casual, Мінімалізм, Quiet luxury, Преппі, Скейт, Workwear, Techwear, Gorpcore / outdoor, Мілітарі, Вінтаж / ретро, Y2K, Гранж, Рок, Скандинавський, Бізнес / офіс, Вечірній, Пляжний / курортний. Для косметики — для чого засіб (коротко)' },
    storage: { type: 'string', description: 'Як зберігати, 1-2 речення: на який вішак і як повісити, або — лише якщо вішак шкодить цій тканині — як скласти й чому. Правило зберігання (бажання клієнта): за замовчуванням ВІШАТИ — футболки, лонгсліви, сорочки, худі, світшоти, більшість светрів, штани й джинси (штани — на вішак з перекладиною або прищіпками), бо на полиці лишаються заломи. Складати радь лише коли вішак справді шкодить: важкий або крупної в’язки светр, вовна/кашемір/ангора/мохер, дуже еластичний трикотаж, що витягнеться на плечах; тоді прямо попередь, що саме розтягнеться, і запропонуй компроміс — скласти навпіл і перекинути через перекладину вішака. Білизну, шкарпетки, термобілизну — складати.' },
    care: { type: 'string', description: 'Як прати й доглядати, 1-2 речення' },
  },
};

function normalizeSubtype(d) {
  if (d && d.subtype) {
    if (d.category === 'Аксесуари') d.accType = d.subtype;
    if (d.category === 'Парфуми') d.perfTime = d.subtype;
    if (d.category === 'Доглядова косметика') d.careType = d.subtype;
  }
  return d;
}

// Пробник, вписаний назвою (без фото): ноти й характер аромату Макс знає сам
export async function perfumeByName(name) {
  return normalizeSubtype(await ask({
    system: 'Ти експерт-парфумер. Відповідай українською.',
    content: `Аромат: «${name}». Заповни картку для каталогу: category = «Парфуми», name = бренд + назва (виправ написання, якщо треба), material = основні ноти (верхні, серце, база коротко), style = характер (свіжий/деревний/солодкий/пряний…), seasons = коли найкраще звучить, warmth = сила 1-5, subtype = Будь-коли / День / Вечір, color = «—», insulation = «Без утеплення», density = «Середня», length = «Середня (звичайна)», fit = «звичайна», storage = як зберігати пробник, care = скільки розпилень і куди. Якщо такого аромату не знаєш — так і напиши в style й не вигадуй ноти.`,
    schema: ITEM_SCHEMA, effort: 'low', model: LITE,
  }));
}

export async function recognizeItem(imageDataUrl, extra = '') {
  return normalizeSubtype(await ask({
    system: 'Ти експерт-стиліст. Визнач річ на фото для каталогу гардероба. Відповідай українською.',
    content: [dataUrlToBlock(imageDataUrl), { type: 'text', text: `Опиши цю річ. ${extra}
Якщо це парфуми — розділ «Парфуми»: назва = бренд + аромат (якщо впізнаєш флакон), material = ноти, seasons = коли найкраще звучить, insulation = «Без утеплення», density = «Середня», style = характер аромату (свіжий/деревний/солодкий, денний/вечірній), warmth = інтенсивність 1-5, storage = як зберігати флакон, care = скільки розпилень і куди.
Якщо це годинник, ланцюжок, браслет, каблучка, кепка, шапка, ремінь, окуляри, сумка, рюкзак, шарф — розділ «Аксесуари»: material = матеріал (сталь, шкіра, срібло…), insulation = «Без утеплення», density = «Середня», length = «Середня (звичайна)», fit = «звичайна», warmth = 1; для годинника спробуй визначити бренд і модель за циферблатом.
Взуття (кросівки, черевики, туфлі) — розділ «Кросівки» або «Взуття»: material = матеріал верху, insulation = чи утеплене.` }],
    schema: ITEM_SCHEMA,
    effort: 'low',
    model: LITE,
  }));
}

export async function itemFromLink(url) {
  return normalizeSubtype(await ask({
    system: 'Ти експерт-стиліст. Відкрий сторінку товару й заповни картку речі для гардероба. Відповідай українською.',
    content: `Сторінка товару: ${url}
Поверни ТІЛЬКИ JSON з полями: name, category (одне з: ${CATEGORIES.join(', ')}), color, material, seasons (масив з: Зима, Весна, Літо, Осінь), insulation (Без утеплення / На байці / флісі / Утеплена (синтепон, пух) / На хутрі), density (Тонка, легка (може просвічувати) / Середня / Щільна, груба), length (Коротка / укорочена / Середня (звичайна) / Довга / подовжена), warmth (1-5), fit (oversize/звичайна/приталена/обтягуюча), style, storage, care, brand, price, subtype (для аксесуарів — тип: Годинник / Ланцюжок / прикраса / Браслет / Каблучка / Кепка / шапка / Окуляри / Ремінь / Сумка / рюкзак / Шарф / рукавиці / Інше; для парфумів — Будь-коли / День / Вечір), image_url (пряме посилання на головне фото товару), image_urls (масив прямих посилань на ВСІ фото товару з галереї сторінки, до 8, у великому розмірі — і на моделі, і окремо річ без моделі; у Zara/Bershka/Pull&Bear фото без моделі зазвичай останні в галереї).`,
    web: true,
    effort: 'low',
    model: LITE,
  }));
}

// ---------- Пошук речі за біркою ----------

export async function findByLabel({ img, labels, known }) {
  const content = [dataUrlToBlock(img), ...labels.map(dataUrlToBlock)];
  content.push({ type: 'text', text: `Перше фото — моя річ (фон вирізано), далі — фото її бірки/етикетки.
Що я вже знаю: ${known.name}, ${known.category}, колір ${known.color}${known.brand ? `, бренд ${known.brand}` : ''}.
1) Прочитай з бірки: бренд, розмір, склад тканини, номер моделі/артикул (у Zara/Bershka/Pull&Bear це REF 1234/567/800), догляд (значки прання).
2) Пошукай в інтернеті саме цю модель (сайт бренду, українські магазини, OLX/Vinted). Знайденим вважай лише ту саму модель (збіг артикулу або точно той самий товар), не схожу.
Поверни ТІЛЬКИ JSON:
{"found": true|false, "name": "офіційна назва товару українською або як на сайті", "brand": "...", "model_code": "...", "size": "...",
 "composition": "склад, напр. 98% бавовна, 2% еластан", "care": "догляд за біркою, 1 речення", "price": "ціна на сайті з валютою або порожньо",
 "url": "посилання на сторінку товару або порожньо", "image_url": "пряме посилання на головне фото товару або порожньо"}
Чого не видно або не знайшов — пиши порожній рядок.` });
  return ask({ system: 'Ти стиліст-експерт, вмієш читати бірки одягу й шукати товари в інтернеті. Відповідай українською.', content, web: true, effort: 'medium' });
}

// ---------- Вибір фото без моделі ----------

export async function pickFlatPhoto(photos) {
  const content = [];
  photos.forEach((p, i) => { content.push({ type: 'text', text: `Фото ${i}:` }); content.push(dataUrlToBlock(p)); });
  content.push({ type: 'text', text: 'Це фото одного товару з сайту магазину. Яке фото показує саму річ БЕЗ людини/моделі (річ лежить або висить окремо, предметна зйомка)? Якщо таких кілька — вибери те, де річ видно найповніше спереду. Якщо такого нема — -1.' });
  const r = await ask({
    system: 'Ти допомагаєш вибрати фото для каталогу гардероба.',
    content,
    schema: { type: 'object', additionalProperties: false, required: ['flat_index'], properties: { flat_index: { type: 'integer' } } },
    effort: 'low',
  });
  return Number.isInteger(r.flat_index) && r.flat_index >= 0 && r.flat_index < photos.length ? r.flat_index : -1;
}

// Лише фото товару за посиланням (для речей, доданих раніше)
export async function productPhotos(url) {
  const r = await ask({
    system: 'Ти відкриваєш сторінки товарів і знаходиш фото.',
    content: `Сторінка товару: ${url}
Поверни ТІЛЬКИ JSON: {"image_urls": [до 8 прямих посилань на всі фото товару з галереї, у великому розмірі — і на моделі, і окремо річ без моделі]}`,
    web: true,
    effort: 'low',
  });
  return Array.isArray(r.image_urls) ? r.image_urls : [];
}

// ---------- Детальні поради щодо зберігання ----------

export async function storageGuide(item) {
  const content = [];
  if (item.img && item.img.startsWith('data:')) content.push(dataUrlToBlock(item.img));
  content.push({ type: 'text', text: `Річ: ${item.name}; розділ: ${item.category}; тканина: ${item.material || '?'}; утеплення: ${item.insulation || '?'}; щільність: ${item.density || '?'}; посадка: ${item.fit || '?'}.
Дай практичні поради, як зберігати саме цю річ, щоб вона довго виглядала як нова. Коротко, по пунктах, з такими розділами (заголовок із великої літери й двокрапка, кожен пункт з нового рядка через «• »):
Де і як: вішак чи полиця — і чому саме так для цієї тканини. Правило зберігання (бажання клієнта): за замовчуванням ВІШАТИ — футболки, лонгсліви, сорочки, худі, світшоти, більшість светрів, штани й джинси (штани — на вішак з перекладиною або прищіпками), бо на полиці лишаються заломи. Складати радь лише коли вішак справді шкодить: важкий або крупної в’язки светр, вовна/кашемір/ангора/мохер, дуже еластичний трикотаж, що витягнеться на плечах; тоді прямо попередь, що саме розтягнеться, і запропонуй компроміс — скласти навпіл і перекинути через перекладину вішака. Білизну, шкарпетки, термобілизну — складати.
Як скласти або повісити: покроково (напр. «скласти навпіл по довжині, потім утричі» або «повісити на вішак з перекладиною, склавши навпіл»), який вішак (широкі плечики, з перекладиною, з прищіпками).
Між носіннями: провітрити, скільки разів носити до прання.
Поза сезоном: як прибрати (чохол, вакуумний пакет — можна чи ні), захист від молі й вологи.
Чого не робити: 2-3 типові помилки.
Без вступу й висновку, без зірочок і решіток.

Якщо цю річ краще СКЛАДАТИ (а не вішати) — знайди в інтернеті 1-3 коротких відео, де показано, як правильно скласти саме такий тип речі (напр. «як скласти худі», «як скласти джинси для полиці», метод KonMari). Шукай на YouTube (зокрема Shorts) і TikTok, українською, російською або англійською. Давай лише реальні посилання на конкретні відео, які ти знайшов у пошуку, не вигадуй. Якщо річ краще вішати — відео не потрібні.
Поверни ТІЛЬКИ JSON: {"short": "1-2 речення: головне, як зберігати", "guide": "увесь текст порад з розділами й переносами рядків \\n", "fold": true|false, "videos": [{"title": "коротко, що в відео", "url": "https://..."}]}` });
  const r = await ask({ system: stylistSystem({}, '').split('Про клієнта:')[0], content, web: true, effort: 'low' });
  const videos = (Array.isArray(r.videos) ? r.videos : []).filter((v) => /^https?:\/\//.test(v?.url || '')).slice(0, 3);
  return { short: String(r.short || '').trim(), guide: String(r.guide || '').trim(), fold: !!r.fold, videos };
}

// ---------- Перевірка, як він зберігає річ ----------

export async function checkStorage(item, frames, note = '') {
  const content = [];
  if (item.img && item.img.startsWith('data:')) { content.push({ type: 'text', text: 'Сама річ:' }); content.push(dataUrlToBlock(item.img)); }
  content.push({ type: 'text', text: frames.length > 1 ? 'Як я її зберігаю (кадри з фото/відео):' : 'Як я її зберігаю:' });
  frames.forEach((f) => content.push(dataUrlToBlock(f)));
  content.push({ type: 'text', text: `Річ: ${item.name}; тканина: ${item.material || '?'}; утеплення: ${item.insulation || '?'}; щільність: ${item.density || '?'}.
${note ? `Мій коментар: ${note}
` : ''}Подивись, як я зберігаю цю річ (спосіб складання, вішак, місце, сусідні речі, тіснота, світло, волога). Чи правильно це? Чи не нашкодить речі (розтягнення плечей чи колін, заломи, деформація, зсідання, затяжки, вигорання, запах, міль)? Якщо треба — як виправити, конкретно.` });
  return ask({
    system: stylistSystem({}, '').split('Про клієнта:')[0],
    content,
    schema: {
      type: 'object', additionalProperties: false,
      required: ['verdict', 'summary', 'good', 'risks', 'fix'],
      properties: {
        verdict: { type: 'string', enum: ['Правильно', 'Можна краще', 'Шкодить речі'] },
        summary: { type: 'string', description: '1-2 речення' },
        good: { type: 'array', items: { type: 'string' }, description: 'Що зроблено правильно' },
        risks: { type: 'array', items: { type: 'string' }, description: 'Що може нашкодити і чому' },
        fix: { type: 'array', items: { type: 'string' }, description: 'Що конкретно змінити, покроково' },
      },
    },
    effort: 'medium',
  });
}

// Запасний шлях: фото за назвою моделі з будь-якого магазину (якщо сайт не віддав фото)
export async function productPhotosByName(name, brand = '') {
  const r = await ask({
    system: 'Ти знаходиш фото товарів в інтернеті.',
    content: `Товар: ${brand ? brand + ' ' : ''}${name}.
Знайди сторінку саме цієї моделі в будь-якому інтернет-магазині (Rozetka, Comfy, Epicentr, сайт бренду, Amazon тощо), відкрий її й дай прямі посилання на фото товару (файли .jpg/.jpeg/.png/.webp), до 6, спершу ті, де товар на білому фоні.
Поверни ТІЛЬКИ JSON: {"image_urls": ["https://..."]}`,
    web: true,
    effort: 'low',
  });
  return Array.isArray(r.image_urls) ? r.image_urls : [];
}

// ---------- Валіза ----------

export async function packTrip({ profile, items, trip, weather , signal }) {
  return ask({ signal, 
    system: stylistSystem(profile, wardrobeText(items.filter((i) => !i.inWash))),
    content: `Збери мені валізу в поїздку ТІЛЬКИ з речей гардероба (id).
Куди: ${trip.city}. Дати: ${trip.from} — ${trip.to} (${trip.days} дн.). Мета/плани: ${trip.purpose || 'звичайна поїздка'}. Багаж: ${trip.bag || 'не вказано'}.
Погода: ${weather || 'точного прогнозу ще немає — орієнтуйся на типовий клімат цього міста в ці дати й попередь про це'}.
Мінімум речей, максимум образів (капсула): кожна річ має поєднуватися з кількома іншими. На кожен день — образ. Не забудь взуття, верхній одяг, термо (якщо холодно), аксесуари, парфум. Чого бракує в гардеробі — окремо.`,
    schema: {
      type: 'object', additionalProperties: false,
      required: ['pack', 'days', 'missing', 'tips'],
      properties: {
        pack: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'why'], properties: { id: { type: 'string' }, why: { type: 'string' } } } },
        days: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['day', 'title', 'item_ids'], properties: { day: { type: 'string' }, title: { type: 'string' }, item_ids: { type: 'array', items: { type: 'string' } } } } },
        missing: { type: 'array', items: { type: 'string' } },
        tips: { type: 'string', description: 'Як скласти валізу, щоб не помнулося; 2-3 поради' },
      },
    },
  });
}

// ---------- Список бажаного: ціна й наявність ----------

export async function wishInfo(url, profile) {
  const r = await ask({
    system: stylistSystem(profile, ''),
    content: `Сторінка товару: ${url}
Відкрий її й визнач поточну ціну (зі знижкою, якщо є) і наявність. Якщо можна — які розміри є в наявності.
Для штанів/джинсів зверни увагу на довжину (L, внутрішній шов, Tall), для взуття — на довжину устілки в см; коротко скажи, чи підійде мені.
Поверни ТІЛЬКИ JSON: {"name": "...", "brand": "...", "price": число або null, "old_price": число або null, "currency": "грн/€/$…", "in_stock": true|false|null,
 "sizes": "які розміри є, коротко", "image_url": "пряме посилання на головне фото", "fit_note": "1 речення про розмір/довжину для мене"}`,
    web: true,
    effort: 'low',
    model: LITE,
  });
  r.price = typeof r.price === 'number' ? r.price : parseFloat(String(r.price || '').replace(/[^\d.,]/g, '').replace(',', '.')) || null;
  return r;
}

// ---------- Бажане: та сама річ дешевше деінде + схожі альтернативи ----------
export const ALT_PROMPT = (w) => `Річ, яку я хочу: «${w.name || ''}»${w.brand ? `, бренд ${w.brand}` : ''}. Сторінка: ${w.url}. Поточна ціна там: ${w.price || '?'} ${w.currency || ''}.
Знайди в інтернеті (магазини, що доставляють в Україну; ціни в гривнях):
1) ТУ САМУ модель (той самий бренд, модель, колір) в ІНШИХ магазинах — особливо дешевше. Можна й вживану/нову на OLX чи Vinted, але познач це.
2) 3-5 СХОЖИХ альтернатив (схожий вигляд, крій, матеріал і стиль, під мій гардероб), бажано дешевших, від інших брендів.
Для кожного варіанта ОБОВ'ЯЗКОВО відкрий сторінку товару (web_fetch) і перевір ціну та чи є МІЙ розмір (для штанів — довжина L34/L36/Tall, для взуття — устілка в см). Давай лише справжні посилання на сторінки товарів, а не на пошук чи категорію.
Поверни ТІЛЬКИ JSON: {"same": [{"store": "...", "price": число, "currency": "грн", "url": "https://...", "in_stock": true|false|null, "my_size": true|false|null, "used": true|false, "note": "коротко"}],
 "similar": [{"name": "...", "store": "...", "price": число, "currency": "грн", "url": "https://...", "my_size": true|false|null, "why": "чим схожа і чим краща/гірша, 1 речення"}],
 "advice": "1-2 речення: що вигідніше брати"}`;

export async function wishAlternatives(w, profile) {
  const r = await ask({ system: stylistSystem(profile, ''), content: ALT_PROMPT(w), web: true, effort: 'low' });
  const num = (v) => (typeof v === 'number' ? v : parseFloat(String(v || '').replace(/[^\d.,]/g, '').replace(',', '.')) || null);
  (r.same || []).forEach((x) => (x.price = num(x.price)));
  (r.similar || []).forEach((x) => (x.price = num(x.price)));
  return { date: new Date().toLocaleDateString('sv-SE'), same: r.same || [], similar: r.similar || [], advice: r.advice || '' };
}

// ---------- Підбір парфумів / годинника / ременя ----------

const PICK_TASK = {
  perfume: `Підбери мені парфуми. Я не можу купити багато флаконів, тож потрібні УНІВЕРСАЛЬНІ аромати.
Дай 4 варіанти, розписаних за сезонами так, щоб мінімальною кількістю флаконів закрити весь рік: напр. 1 універсальний «на щодень» + по одному на зиму / осінь / весну / літо (або вкажи, який з них покриває кілька сезонів).
Для кожного: назва (бренд + аромат), для якого сезону/ситуації (поле for), основні ноти й характер, стійкість, чому пасує до мого стилю й гардероба, ціна в Україні, де купити (посилання — лише справжнє, з пошуку). Порадь спершу перевірити на тестері або купити розпив/мініатюру.
Врахуй парфуми, які вже є в мене в гардеробі (розділ «Парфуми»), — не дублюй їх, а доповнюй.`,
  watch: `Підбери мені годинник під мій стиль і гардероб. Дай 3-4 варіанти: модель, колір циферблата, матеріал і колір корпусу та ремінця/браслета, розмір корпусу (мм) під моє зап'ястя і зріст, до яких образів з мого гардероба пасує (поле for), ціна, де купити (лише справжні посилання з пошуку).
У поле details — порада, як поєднувати метал годинника з іншими аксесуарами й чохлом телефона. Врахуй годинники, які вже є в гардеробі.`,
  outfit: `Підбери мені НОВИЙ outfit для покупки повністю (верх, низ, взуття, за потреби верхній одяг і аксесуари), під мій стиль, фігуру й зріст, з урахуванням того, що вже є в гардеробі (що можна не купувати — скажи, використовуючи мої речі).
Для кожної речі — конкретний товар: назва, магазин, ціна, справжнє посилання на сторінку товару з пошуку. Для штанів — довжина L34/L36/Tall, для взуття — устілка в см.
У поле for пиши роль речі (верх / низ / взуття / сумка…), у details — колір, тканина, крій і розмір для мене.`,
  belt: `Підбери мені ремінь (або два — повсякденний і класичний) під мої штани й джинси з гардероба. Для кожного: колір, матеріал, ширина (см), тип і колір пряжки, до чого носити (поле for), який розмір/довжину брати під мою талію, ціна, де купити (справжні посилання з пошуку).
Правило: колір ременя — під взуття, метал пряжки — під годинник.`,
};

export async function pickAccessory({ kind, answers, profile, items, stores = [], withBag = false, signal }) {
  return ask({ signal, 
    system: stylistSystem(profile, wardrobeText(items)),
    content: `${PICK_TASK[kind]}
${kind === 'outfit' ? (withBag ? 'Додай до outfit сумку з моїх вподобань.' : 'Без сумки.') + ' ' + storeRule(stores) : ''}
Мої відповіді:
${answers}
Поверни ТІЛЬКИ JSON: {"advice": "коротка порада Макса, 1-3 речення", "options": [{"name": "...", "for": "сезон/до чого", "why": "...", "details": "ноти / циферблат / ширина тощо", "price": "...", "url": "https://..." або ""}]}`,
    web: true,
    allowedDomains: kind === 'outfit' ? stores.flatMap((x) => [].concat(STORES[x] || [])) : [],
    effort: 'medium',
  });
}

// ---------- Свайпи «подобається / ні» ----------

export async function swipeDeck({ profile, items }) {
  return ask({
    system: stylistSystem(profile, wardrobeText(items.filter((i) => !i.inWash))),
    content: `Склади 10 РІЗНИХ образів з мого гардероба (id речей), щоб перевірити мій смак: різні стилі (streetwear, old money, casual, класика, спорт), різні поєднання кольорів, шари, oversize і по фігурі, сміливі й спокійні. Кожен образ має бути реальним і носибельним. Без повторів.`,
    schema: { type: 'object', additionalProperties: false, required: ['cards'], properties: {
      cards: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'style', 'item_ids', 'idea'], properties: {
        title: { type: 'string' }, style: { type: 'string' }, item_ids: { type: 'array', items: { type: 'string' } },
        idea: { type: 'string', description: 'Що перевіряє цей образ, коротко: напр. «тон у тон бежевий», «контраст чорне з білим», «oversize верх + вузький низ»' } } } } } },
  });
}

export async function learnFromSwipes({ profile, liked, disliked }) {
  const r = await ask({
    system: stylistSystem(profile, ''),
    content: `Я гортав образи. Сподобались: ${liked.join('; ') || 'нічого'}. Не сподобались: ${disliked.join('; ') || 'нічого'}.
Онови мій профіль стилю: що мені подобається і що ні (кольори, силуети, стилі, поєднання). Врахуй попередній профіль. Від першої особи Макса, 3-5 речень.`,
    schema: { type: 'object', additionalProperties: false, required: ['summary'], properties: { summary: { type: 'string' } } },
  });
  return r.summary;
}

// ---------- Аналіз фігури, обличчя й зачіски ----------

const listOf = (d) => ({ type: 'array', items: { type: 'string' }, description: d });

export async function analyzeBody({ profile, frames }) {
  const content = frames.map(dataUrlToBlock);
  content.push({ type: 'text', text: `Це кадри з мого відео в білизні для стилістичного аналізу фігури (зріст ${profile.height || '?'} см, вага ${profile.weight || '?'} кг).
Як професійний стиліст: визнач тип фігури й пропорції (плечі/талія/стегна, довжина ніг і корпусу, постава), сильні сторони, що варто збалансувати.
Дай конкретні поради: які силуети, посадки, довжини, крої штанів, верху й верхнього одягу пасують найбільше, чого уникати. Окремо — з огляду на зріст: довжина штанів і рукавів. Без оцінок зовнішності, лише стиль.` });
  return ask({ system: stylistSystem(profile, ''), content, effort: 'medium', schema: { type: 'object', additionalProperties: false,
    required: ['summary', 'body_type', 'strengths', 'best', 'avoid', 'length_tips'],
    properties: { summary: { type: 'string', description: '2-4 речення від Макса' }, body_type: { type: 'string' },
      strengths: listOf('Що підкреслювати'), best: listOf('Що пасує найбільше: силуети, крої, посадки'), avoid: listOf('Чого уникати і чому'),
      length_tips: { type: 'string', description: 'Довжина штанів, рукавів, верху під його зріст' } } } });
}

export async function analyzeFace({ profile, frames }) {
  const content = frames.map(dataUrlToBlock);
  content.push({ type: 'text', text: `Це кадри з мого відео: обличчя з різних боків і зачіска. Як професійний стиліст і барбер:
визнач форму обличчя, колоротип (сезон) — які кольори одягу біля обличчя найкращі і яких уникати;
запропонуй 3-4 зачіски, що пасують найбільше (назва, чому, як пояснити барберу), чи йде борода/щетина і яка, які оправи окулярів пасують. Без оцінок зовнішності — лише поради.` });
  return ask({ system: stylistSystem(profile, ''), content, effort: 'medium', schema: { type: 'object', additionalProperties: false,
    required: ['summary', 'face_shape', 'color_type', 'best_colors', 'avoid_colors', 'hairstyles', 'beard', 'glasses'],
    properties: { summary: { type: 'string' }, face_shape: { type: 'string' }, color_type: { type: 'string' },
      best_colors: listOf('Кольори біля обличчя'), avoid_colors: listOf('Кольори, яких уникати біля обличчя'),
      hairstyles: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'why', 'barber'],
        properties: { name: { type: 'string' }, why: { type: 'string' }, barber: { type: 'string', description: 'Що сказати барберу' } } } },
      beard: { type: 'string' }, glasses: { type: 'string' } } } });
}

// ---------- Магазини для пошуку ----------
export const STORES = {
  'Bershka': 'bershka.com', 'Zara': 'zara.com', 'Pull&Bear': 'pullandbear.com', 'Stradivarius': 'stradivarius.com',
  'Massimo Dutti': 'massimodutti.com', 'H&M': 'hm.com', 'COS': 'cos.com', 'Reserved': 'reserved.com', 'LC Waikiki': ['lcw.com', 'lcwaikiki.com', 'lcwaikiki.ua'], 'Mango': 'mango.com',
  'Nike': 'nike.com', 'Adidas': 'adidas.com', 'New Balance': 'newbalance.com', 'ASOS': 'asos.com',
  'Puma': 'puma.com', 'Under Armour': 'underarmour.com', 'The North Face': 'thenorthface.com', 'Carhartt WIP': 'carhartt-wip.com',
  "Levi's": 'levi.com', 'Tommy Hilfiger': 'tommy.com', 'Calvin Klein': 'calvinklein.com', 'Ralph Lauren': 'ralphlauren.com', 'Lacoste': 'lacoste.com', 'Gant': 'gant.com',
  'Answear': 'answear.ua', 'Intertop': 'intertop.ua', 'Modivo': 'modivo.ua', 'Kasta': 'kasta.ua', 'MD Fashion': 'md-fashion.com.ua', 'Megasport': 'megasport.ua',
  'Rozetka': 'rozetka.com.ua', 'Prom.ua': 'prom.ua', 'Farfetch': 'farfetch.com', 'OLX': 'olx.ua', 'Shafa': 'shafa.ua', 'Vinted': 'vinted.com',
};
const storeRule = (stores) => (stores?.length
  ? `Шукай ТІЛЬКИ в цих магазинах: ${stores.join(', ')} (сайти: ${stores.flatMap((x) => [].concat(STORES[x] || [])).join(', ')}). Інші магазини не пропонуй.`
  : 'Шукай в українських магазинах і на сайтах брендів, що доставляють в Україну (Zara, Bershka, Pull&Bear, H&M, Reserved, Answear, Intertop тощо), можна OLX/Vinted.');

// ---------- Що купити зараз ----------
export async function nextBuy({ profile, items, stores = [], budget = '', season = '', signal }) {
  return ask({ signal, system: stylistSystem(profile, wardrobeText(items)), web: true, effort: 'medium',
    allowedDomains: stores.flatMap((x) => [].concat(STORES[x] || [])),
    content: `Проаналізуй мій гардероб і скажи, яка ОДНА річ (максимум 3, від найважливішої) зараз найбільше потрібна: щоб закрити дірку в гардеробі, дати найбільше нових outfits з тим, що вже маю, і підходити під сезон${season ? ' (' + season + ')' : ''} та мій стиль.
Для кожної знайди 2-3 конкретні товари. ${storeRule(stores)}${budget ? ' Бюджет: ' + budget + '.' : ''}
ОБОВ'ЯЗКОВО: відкрий сторінку товару (web_fetch) і перевір, чи є в наявності МІЙ розмір (для штанів — довжина L34/L36/Tall, для взуття — устілка в см). Пропонуй лише ті, де мій розмір є; якщо не вдалось перевірити — так і напиши.
Поверни ТІЛЬКИ JSON: {"picks": [{"what": "яка річ", "why": "чому саме вона зараз і з чим з мого гардероба носити", "size": "який розмір мені брати",
 "matches": [{"store": "...", "name": "...", "price": "...", "url": "https://сторінка товару", "image_url": "пряме посилання на фото або порожньо", "in_stock": "є мій розмір|немає|не вдалось перевірити", "size_note": "..."}]}],
 "tip": "коротко від Макса"}` });
}

// ---------- «Повторити outfit» / знайти річ з фото ----------
export async function findLook({ profile, items, photos, stores = [], note = '', budget = '' , signal }) {
  const content = photos.map(dataUrlToBlock);
  content.push({ type: 'text', text: `Це фото outfit, який мені сподобався (TikTok/Instagram/Pinterest тощо). ${note ? 'Мій коментар: ' + note : 'Знайди всі речі з фото.'}
1) Визнач кожну річ на людині (верх, низ, взуття, верхній одяг, помітні аксесуари): тип, колір, тканина, крій, деталі.
2) Для кожної знайди в інтернеті, де купити ТАКУ САМУ або максимально схожу. ${storeRule(stores)}${budget ? ' Бюджет за річ: ' + budget + '.' : ''}
3) Давай лише справжні посилання на сторінки конкретних товарів із пошуку (не на головну сторінку магазину). 2-3 варіанти на річ, від найсхожішого.
4) Врахуй мій розмір і зріст: для штанів — чи є довжина L34/L36/Tall, для взуття — устілка в см; скажи коротко.
5) Окремо: що з цього вже є в моєму гардеробі (id), щоб не купувати двічі.
Поверни ТІЛЬКИ JSON: {"items": [{"what": "назва речі", "details": "колір, тканина, крій", "have_id": "id речі з гардероба або порожньо",
 "matches": [{"store": "...", "name": "...", "price": "...", "url": "https://...", "image_url": "пряме посилання на фото або порожньо", "similarity": "така сама|дуже схожа|схожа", "size_note": "..."}]}],
 "tip": "коротка порада Макса: як носити цей outfit мені",
 "title": "коротка назва outfit, 2-4 слова", "suits": "Так|Частково|Ні", "why": "чи пасує мені (фігура, зріст, колоротип, стиль), 1-3 речення",
 "buy": "чи варто купувати і що в першу чергу, 1-2 речення", "total": "приблизна сума за всі речі, яких у мене немає"}` });
  const r = await ask({ signal,  system: stylistSystem(profile, wardrobeText(items)), content, web: true, effort: 'medium', allowedDomains: stores.flatMap((x) => [].concat(STORES[x] || [])) });
  return { items: Array.isArray(r.items) ? r.items : [], tip: r.tip || '', title: r.title || '', suits: r.suits || '', why: r.why || '', buy: r.buy || '', total: r.total || '' };
}

// ---------- Сумки, які подобаються ----------
// ---------- Доглядова косметика: чи потрібна, як користуватись, що купити ----------
export async function analyzeCare({ profile, items, signal }) {
  const list = items.map((i) => `${i.id} | ${i.careType || ''} | ${i.name} | ${i.brand || ''} | склад: ${i.material || '?'} | коли: ${i.careWhen || '?'} | для чого: ${i.style || '?'} | ${i.size || ''}`).join('\n');
  return ask({ signal,
    system: stylistSystem(profile, ''),
    content: `Ось моя доглядова косметика:
${list}
Ти тепер ще й мій консультант з догляду за шкірою, волоссям і бородою для чоловіка. Врахуй мій вік, тип шкіри й обличчя з аналізу (якщо є), місто й сезон.
Для КОЖНОГО засобу: чи потрібен він мені (verdict: «Користуватись» / «Можна, але не обов'язково» / «Не потрібен» / «Замінити»), чому, як і коли правильно користуватись (кількість, порядок, як часто), з чим НЕ поєднувати.
Потім: моя ранкова й вечірня рутина по кроках з цих засобів; чого бракує (обов'язково перевір SPF, зволоження, очищення) — що варто купити (конкретні засоби з цінами в Україні й справжніми посиланнями з пошуку); що купувати не варто.
Поверни ТІЛЬКИ JSON: {"summary": "1-3 речення", "items": [{"id": "...", "verdict": "...", "why": "...", "how": "..."}], "morning": ["крок"], "evening": ["крок"], "missing": [{"name": "...", "why": "...", "price": "...", "url": "https://... або ''"}], "dont_buy": ["..."]}`,
    web: true,
    effort: 'medium',
  });
}

export async function analyzeBags({ profile, photos }) {
  const content = photos.map(dataUrlToBlock);
  content.push({ type: 'text', text: 'Це сумки, які мені подобаються (чоловічі, на плече, квадратні або прямокутні). Коротко опиши мій смак у сумках: форма, розмір, матеріал, колір, фурнітура, як носити (на плече / через груди), до яких стилів пасують. 2-4 речення, від першої особи Макса.' });
  const r = await ask({ system: stylistSystem(profile, ''), content, schema: { type: 'object', additionalProperties: false, required: ['summary'], properties: { summary: { type: 'string' } } }, effort: 'low' });
  return r.summary;
}

// ---------- Підбір зачіски (відео 360° голови) ----------
export async function pickHairstyle({ profile, items, frames, signal }) {
  const content = frames.map(dataUrlToBlock);
  content.push({ type: 'text', text: `Це кадри з мого відео 360° голови з теперішньою зачіскою (спереду, з боків, ззаду, згори).
Як професійний барбер і стиліст:
1) Опиши мою теперішню зачіску й волосся: довжина зверху/з боків/ззаду, густота, текстура (пряме/хвилясте), напрям росту, вихори, лінія росту волосся, що зараз не так.
2) Форма обличчя й голови, пропорції (лоб, вилиці, щелепа), що підкреслити, що збалансувати.
3) Підбери 3 зачіски, які найбільше пасують і до обличчя, і до мого стилю в одязі (дивись мої улюблені стилі й гардероб), і до мого зросту/фігури. Перша — найкраща.
   Для кожної: назва, чому саме мені, що конкретно сказати барберу (довжина в см/насадки, фейд/ножиці, як оформити чубчик і потилицю), як укладати щодня (засіб і як), як часто стригтись, до яких моїх outfits пасує.
4) Чого уникати і чому. Без оцінок зовнішності — тільки поради.` });
  return ask({ signal, system: stylistSystem(profile, wardrobeText(items)), content, effort: 'medium', schema: { type: 'object', additionalProperties: false,
    required: ['current', 'face', 'options', 'avoid', 'summary'],
    properties: {
      current: { type: 'string', description: 'Теперішня зачіска й волосся' }, face: { type: 'string', description: 'Форма обличчя й голови' },
      summary: { type: 'string', description: '2-3 речення від Макса: головна порада' },
      options: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'why', 'barber', 'styling', 'maintenance', 'outfits'],
        properties: { name: { type: 'string' }, why: { type: 'string' }, barber: { type: 'string' }, styling: { type: 'string' }, maintenance: { type: 'string' }, outfits: { type: 'string' } } } },
      avoid: { type: 'array', items: { type: 'string' } },
    } } });
}

// ---------- Палітра теми «Мій стиль» ----------
export async function styleTheme({ profile, items }) {
  const hex = { type: 'string', description: 'колір у форматі #RRGGBB' };
  return ask({ system: stylistSystem(profile, wardrobeText(items)), effort: 'low',
    content: `Склади палітру кольорів для інтерфейсу моєї програми-стиліста, яка найкраще передає МІЙ стиль в одязі (улюблені стилі, гардероб) і мій колоротип. Світла, спокійна, дорога, читабельна: фон світлий, текст темний з високим контрастом, акцент — характерний колір мого стилю (напр. оливковий, темно-синій, коньячний). Назви тему 2-3 словами.`,
    schema: { type: 'object', additionalProperties: false, required: ['name', 'bg', 'card', 'ink', 'muted', 'line', 'accent', 'accentInk', 'chip', 'reason'],
      properties: { name: { type: 'string' }, bg: hex, card: hex, ink: hex, muted: hex, line: hex, accent: hex, accentInk: hex, chip: hex, reason: { type: 'string', description: '1 речення, чому ці кольори' } } } });
}

// ---------- Образи на день ----------

const OUTFITS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['outfits', 'tip'],
  properties: {
    outfits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'style', 'item_ids', 'why', 'extras'],
        properties: {
          title: { type: 'string' },
          style: { type: 'string' },
          item_ids: { type: 'array', items: { type: 'string' } },
          why: { type: 'string', description: '1-2 речення, чому саме так' },
          extras: { type: 'string', description: 'Аксесуари і парфум з його гардероба (назвою), або чого не вистачає' },
        },
      },
    },
    tip: { type: 'string', description: 'Коротка порада від Макса на день' },
  },
};

export async function dailyOutfits({ profile, items, weather, dayType, walkMin, recent, challenge, note = '', mine = '', feedback = '', withBag = false, signal }) {
  const available = items.filter((i) => !i.inWash);
  const r = await ask({ signal, 
    system: stylistSystem(profile, wardrobeText(available)),
    content: `Підбери 3 образи на сьогодні ТІЛЬКИ з речей гардероба (бери їхні id).
Погода: ${weather}
Тип дня: ${dayType}. Пішки на вулиці: ~${walkMin} хв.
Нещодавно вдягав (не повторюй без потреби): ${recent || 'нічого'}.${note ? `
ЙОГО КОМЕНТАР НА ЦЕЙ ДЕНЬ — НАЙВАЖЛИВІШЕ, відштовхуйся саме від нього в усіх трьох outfits: «${note}». Якщо коментар суперечить типу дня, часу пішки, прогнозу чи правилу не повторювати — вір коментарю. У why коротко скажи, як outfit відповідає коментарю. Якщо щось із нього неможливо виконати речами гардероба — чесно напиши в extras.` : ''}${mine ? `
Outfits, які він склав сам (приклад його смаку; можеш запропонувати один із них, якщо пасує до дня, але не всі три): ${mine}.` : ''}${feedback ? `
Як йому було в попередніх outfits (вчися на цьому: те, що хвалив, — повторюй підхід; де було холодно, жарко, незручно чи не сподобалось — за схожої погоди зміни саме цю річ чи шар; уголос не переказуй): ${feedback}.` : ''}
${withBag ? 'З СУМКОЮ: у кожен outfit додай сумку — з гардероба (Аксесуари, тип «Сумка / рюкзак»), якщо є; якщо немає — в extras опиши, яку сумку з його вподобань взяти (форма, колір, матеріал) і чому.' : 'БЕЗ сумки — сумку не пропонуй.'}${challenge ? `
Активний челендж тижня (дотримуйся): ${challenge}.` : ''}
Перший образ — найкращий. Краще шари й термо, ніж надто тепла верхня річ (мовчки, не пояснюй це жаром). Речі на байці/флісі — теплі, годяться і взимку. У спеку бери тонкі легкі тканини; щільну футболку — на прохолодніший день або коли не можна, щоб просвічувало.
Аксесуари й парфуми з гардероба (розділи «Аксесуари», «Парфуми») можеш додавати в item_ids, а в extras коротко поясни, чому саме цей аромат і ці аксесуари, і чи пасує до образу телефон із чохлом.
Якщо в гардеробі бракує речей для повного образу — склади з наявного, а в extras напиши, що варто докупити.`,
    schema: OUTFITS_SCHEMA,
  });
  for (const o of r.outfits || []) {
    const ids = dropBelt(o.item_ids || [], items);
    if (ids.length !== (o.item_ids || []).length) { o.item_ids = ids; o.extras = noBeltText(o.extras); o.why = noBeltText(o.why); }
  }
  return r;
}

// ---------- Чого бракує для конкретного стилю (old money, streetwear…) ----------

const GAP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ready', 'summary', 'have', 'need', 'outfits', 'avoid', 'tip'],
  properties: {
    ready: { type: 'integer', description: 'Наскільки гардероб уже готовий до цього стилю, 0-100 %. Чесно' },
    summary: { type: 'string', description: '1-2 речення: що вже добре і чого головного бракує саме для цього стилю' },
    have: { type: 'array', description: 'До 8 речей з гардероба, які справді працюють у цьому стилі', items: { type: 'object', additionalProperties: false, required: ['id', 'why'], properties: { id: { type: 'string' }, why: { type: 'string', description: 'До 8 слів: чому пасує стилю' } } } },
    need: { type: 'array', description: '4-7 речей, яких бракує для цього стилю, від найважливішої', items: { type: 'object', additionalProperties: false, required: ['what', 'spec', 'why', 'size', 'priority', 'wear_ids'], properties: {
      what: { type: 'string', description: 'Коротка назва речі' },
      spec: { type: 'string', description: 'Колір, тканина, крій — на що дивитись, щоб це був саме цей стиль' },
      why: { type: 'string', description: 'Одне речення: чому без неї цей стиль не складається' },
      size: { type: 'string', description: 'Який розмір/довжину/устілку брати йому; порожньо, якщо не важливо' },
      priority: { type: 'string', enum: ['Спершу', 'Потім', 'За бажанням'] },
      wear_ids: { type: 'array', items: { type: 'string' }, description: '2-4 id речей з гардероба, з якими її носити' } } } },
    outfits: { type: 'array', description: '1-3 outfits у цьому стилі, які можна зібрати ВЖЕ ЗАРАЗ лише з гардероба; порожньо, якщо чесно не виходить', items: { type: 'object', additionalProperties: false, required: ['title', 'item_ids'], properties: { title: { type: 'string' }, item_ids: { type: 'array', items: { type: 'string' } } } } },
    avoid: { type: 'string', description: 'Одне-два речення: що з його гардероба ламає цей стиль і чого не купувати' },
    tip: { type: 'string', description: 'Одна порада, як носити цей стиль саме йому (зріст, фігура, вік), щоб не виглядало як костюм' },
  },
};

export async function styleGap({ profile, items, style, budget = '', signal }) {
  const r = await ask({ signal, effort: 'medium', system: stylistSystem(profile, wardrobeText(items)), schema: GAP_SCHEMA,
    content: `Хочу вдягатися в стилі «${style}». Порівняй мій гардероб САМЕ з цим стилем і скажи, яких речей мені бракує, щоб складати повноцінні outfits у ньому.
Важливо: не загальна ревізія і не «базові речі взагалі» — лише те, що робить стиль «${style}» впізнаваним: типові речі, кольори, тканини, крій, взуття, аксесуари, аромат.
Спершу перевір, чи нема вже такої речі в гардеробі — наявне не радь купувати вдруге. Не зараховуй у have річ, яка стилю не пасує, тільки щоб мене похвалити. Речі в пранні теж рахуються як мої.
Враховуй мій зріст, фігуру, твердо вподобане й сезон зараз (${new Date().toLocaleDateString('uk-UA', { month: 'long' })}).${budget ? ` Мій бюджет: ${budget}.` : ''} В інтернеті не шукай.` });
  const real = (ids) => (ids || []).filter((id) => items.some((x) => x.id === id));
  r.have = (r.have || []).filter((h) => items.some((x) => x.id === h.id));
  (r.need || []).forEach((n) => { n.wear_ids = real(n.wear_ids); });
  r.outfits = (r.outfits || []).map((o) => ({ ...o, item_ids: dropBelt(real(o.item_ids), items) })).filter((o) => o.item_ids.length > 1);
  return r;
}

// Де купити одну річ зі списку «чого бракує»
export async function findPiece({ profile, items, piece, style, stores = [], budget = '', signal }) {
  const r = await ask({ signal, web: true, effort: 'medium', system: stylistSystem(profile, wardrobeText(items)),
    allowedDomains: stores.flatMap((x) => [].concat(STORES[x] || [])),
    content: `Знайди, де купити: ${piece.what} (${piece.spec}). Це для стилю «${style}» — варіанти мають справді відповідати йому.${piece.size ? ` Мій розмір: ${piece.size}.` : ''}
${storeRule(stores)}${budget ? ' Бюджет: ' + budget + '.' : ''} Дай 3 конкретні товари, перевір на сторінці (web_fetch), чи є мій розмір; не вдалось перевірити — так і напиши.
Поверни ТІЛЬКИ JSON: {"matches": [{"store": "...", "name": "...", "price": "...", "url": "https://сторінка товару", "image_url": "пряме посилання на фото або порожньо", "in_stock": "є мій розмір|немає|не вдалось перевірити", "size_note": "..."}]}` });
  return Array.isArray(r.matches) ? r.matches : [];
}

// ---------- Він змінив outfit (напр. інші джинси) — чи стало краще ----------

const TWEAK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'score', 'before', 'text', 'fix', 'fix_ids'],
  properties: {
    verdict: { type: 'string', enum: ['Краще', 'Теж добре', 'Гірше', 'Не варто'] },
    score: { type: 'integer', description: 'Оцінка зміненого outfit, 1-10' },
    before: { type: 'integer', description: 'Оцінка початкового outfit, 1-10' },
    text: { type: 'string', description: '2-3 короткі речення простими словами: чи гарно так, що саме пасує або ні (колір, фасон, стиль, погода) і чому. Прямо відповідь на його питання, якщо воно є' },
    fix: { type: 'string', description: 'Якщо можна краще — одне речення, що поміняти (назвою речі з гардероба). Порожньо, якщо все добре' },
    fix_ids: { type: 'array', items: { type: 'string' }, description: 'Повний покращений outfit (усі id), якщо радиш зміну; порожній масив, якщо змін не треба' },
  },
};

export async function checkOutfitEdit({ profile, items, before, after, title, weather, dayType, note = '', question = '', signal }) {
  const names = (ids) => ids.map((id) => { const it = items.find((x) => x.id === id); return it ? `${it.name} (id ${it.id})` : ''; }).filter(Boolean).join(', ');
  const same = before.join() === after.join();
  const r = await ask({ signal, effort: 'low', maxTokens: 5000,
    system: stylistSystem(profile, wardrobeText(items)),
    content: `${same ? 'Глянь цей outfit' : 'Ти склав мені outfit, а я хочу його трохи змінити'}${title ? ` («${title}»)` : ''}.
${same ? `Outfit: ${names(after)}.` : `Було: ${names(before)}.
Стало: ${names(after)}.`}
Погода: ${String(weather || 'невідома').replace(/\.+$/, '')}. Тип дня: ${dayType || 'звичайний'}.${note ? ` Мій план на день: «${note}».` : ''}${question ? `
МОЄ ПИТАННЯ: «${question}» — відповідай саме на нього.` : ''}
Скажи чесно, як стиліст: ${same ? 'чи гарно так' : 'чи варто так робити, стало краще чи гірше, чи буде красиво'}. Оціни обидва варіанти за 10-бальною шкалою. Якщо можна зробити краще (інша річ з мого гардероба) — порадь у fix і дай повний покращений outfit у fix_ids (лише id з гардероба, не в пранні). Про погоду згадуй, лише якщо це реально вирішує. В інтернеті не шукай.`,
    schema: TWEAK_SCHEMA,
  });
  r.fix_ids = dropBelt(r.fix_ids || [], items);
  return r;
}

// ---------- Outfit, який він склав сам: вигляд, погода, привід ----------

const OWN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'score', 'look', 'weather_mark', 'weather', 'place_mark', 'place', 'fix', 'fix_ids'],
  properties: {
    verdict: { type: 'string', enum: ['Чудово', 'Добре', 'Треба підправити', 'Не варто'] },
    score: { type: 'integer', description: 'Загальна оцінка outfit, 1-10' },
    look: { type: 'string', description: '2-3 короткі речення: як це виглядатиме на ньому (силует, пропорції), чи гарно, що пасує, а що ні за кольором, фасоном і стилем' },
    weather_mark: { type: 'string', enum: ['Саме те', 'Буде холодно', 'Буде жарко', 'Не для опадів', 'Погода невідома'] },
    weather: { type: 'string', description: 'Одне речення про цю погоду й шлях пішки. Якщо чогось бракує (верхній одяг, взуття) — скажи' },
    place_mark: { type: 'string', enum: ['Пасує', 'Можна', 'Не пасує'] },
    place: { type: 'string', description: 'Одне коротке речення: чи годиться туди, куди він іде' },
    fix: { type: 'string', description: 'Якщо можна краще — одне речення, що додати, прибрати чи замінити (назвою речі з гардероба). Порожньо, якщо все добре' },
    fix_ids: { type: 'array', items: { type: 'string' }, description: 'Повний покращений outfit (усі id), якщо радиш зміну; порожній масив, якщо змін не треба' },
  },
};

export async function checkOwnOutfit({ profile, items, ids, weather, dayType, walkMin, note = '', signal }) {
  const names = ids.map((id) => { const it = items.find((x) => x.id === id); return it ? `${it.name} (id ${it.id})` : ''; }).filter(Boolean).join(', ');
  const r = await ask({ signal, effort: 'low', maxTokens: 5000,
    system: stylistSystem(profile, wardrobeText(items)),
    content: `Я САМ склав outfit і хочу твою чесну думку, перш ніж вийти.
Мій outfit: ${names}. Вдягну саме це — якщо чогось не вистачає (низу, взуття, верхнього одягу), зваж на це.
Погода: ${String(weather || 'невідома').replace(/\.+$/, '')}. Пішки на вулиці: ~${walkMin || 15} хв. Куди йду: ${dayType || 'звичайний день'}.${note ? ` Мій план на день: «${note}».` : ''}
Скажи: як це виглядатиме на мені, чи гарно, чи по погоді й чи пасує туди, куди йду. Це мій вибір: добре — похвали конкретно, погано — скажи прямо, без дифірамбів. Нічого не міняй заради зміни: fix — лише коли справді стане краще, речами з мого гардероба (не в пранні), зберігаючи мою ідею. В інтернеті не шукай.`,
    schema: OWN_SCHEMA,
  });
  r.fix_ids = dropBelt(r.fix_ids || [], items);
  return r;
}

// ---------- «Я в магазині»: швидке рішення без пошуку в інтернеті, 1-3 речі (кілька — порівняння) ----------

const QUICK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'winner', 'winner_why'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'score', 'verdict', 'why', 'size', 'check', 'item_ids'],
        properties: {
          name: { type: 'string', description: 'Коротка назва речі' },
          score: { type: 'integer', description: 'Оцінка для нього, 1-10' },
          verdict: { type: 'string', enum: ['Брати', 'Подумати', 'Не брати'] },
          why: { type: 'string', description: 'Одне коротке речення: головна причина' },
          size: { type: 'string', description: 'Який розмір/довжину/устілку брати, дуже коротко; порожньо, якщо розміру нема (парфум)' },
          check: { type: 'string', description: 'Одна річ, яку треба перевірити на місці перед покупкою, до 12 слів' },
          item_ids: { type: 'array', items: { type: 'string' }, description: '2-4 id речей з гардероба, з якими це носити' },
        },
      },
    },
    winner: { type: 'integer', description: 'Номер кращої речі (з 1); 0 — якщо річ одна або жодну не варто брати' },
    winner_why: { type: 'string', description: 'Для кількох речей — одне речення, чому саме вона (або чому жодна); для однієї — порожньо' },
  },
};

export async function quickVerdict({ profile, items, things, note, signal }) {
  const content = [];
  things.forEach((photos, i) => { content.push({ type: 'text', text: `РІЧ ${i + 1}:` }, ...photos.map(dataUrlToBlock)); });
  content.push({ type: 'text', text: `Я зараз у магазині чи на базарі й маю вирішити швидко. На фото ${things.length > 1 ? `${things.length} речі на вибір — порівняй їх і назви кращу саме для мене` : 'одна річ'} (серед фото речі може бути етикетка, цінник або я в цій речі).${note ? ` Деталі: ${note}.` : ''}
Скажи: брати чи ні, який розмір, з чим носити з мого гардероба. Зваж якість на вигляд, ціну (якщо видно), чи нема вже схожої речі в гардеробі. В інтернеті не шукай. Чого з фото не видно — не вигадуй, а винеси в check. Рівно ${things.length} елемент(и) в items, у тому ж порядку.` });
  return ask({ signal, system: stylistSystem(profile, wardrobeText(items)), content, schema: QUICK_SCHEMA, effort: 'low', maxTokens: 6000 });
}

// ---------- Оцінка речі в магазині ----------

export async function evaluateShopItem({ profile, items, photos, price, note, url = '' , signal }) {
  const content = photos.map(dataUrlToBlock);
  if (url) content.push({ type: 'text', text: `Посилання на цю річ (відкрий сторінку через web_fetch і візьми звідти фото, склад, ціну, таблицю розмірів): ${url}` });
  content.push({
    type: 'text',
    text: `${photos.length ? `Я в магазині. На фото річ${photos.length > 1 ? ' (і, можливо, етикетка зі складом/розміром)' : ''}.` : 'Оціни річ за посиланням вище.'} Ціна: ${price || 'не вказана'}. ${note || ''}
Якщо на якомусь фото я сам у цій речі (примірочна, дзеркало) — обов'язково оціни, як вона на мені сидить: плечі, довжина рукава й корпусу, для штанів — довжина над взуттям, вільно чи тисне, чи пасує до фігури. Якщо є і фото, і посилання — поєднуй: з фото посадку й вигляд, з сайту склад, ціну, таблицю розмірів.
Оціни її як мій стиліст. Обов'язково:
1) чи пасує до мого стилю, фігури, кольорів;
2) якість: тканина, чи буде кошлатитися, чи сяде після прання, чи варта ціни;
3) розмір для мене — НАЙВАЖЛИВІШЕ: для штанів/джинсів спершу ДОВЖИНА (внутрішній шов, L, чи не закороткі на мій зріст), для взуття — ДОВЖИНА УСТІЛКИ в см (попроси поміряти, якщо не видно на фото), а не номер розміру; якщо по довжині не підходить — так і скажи, навіть якщо річ гарна;
4) знайди в інтернеті цю саму або дуже схожу річ дешевше (українські магазини, сайти брендів, OLX/Vinted), дай посилання;
5) 2-3 образи з цією річчю та моїм гардеробом (id речей).
Поверни ТІЛЬКИ JSON:
{"score": число 1-10, "verdict": "Брати" | "Подумати" | "Не брати", "summary": "1-2 речення",
 "size_advice": "...", "fabric": "склад/тип тканини", "quality": "оцінка якості", "pilling_risk": "низький|середній|високий",
 "price_opinion": "...", "cheaper": [{"store": "...", "price": "...", "url": "..."}],
 "outfits": [{"title": "...", "item_ids": ["..."], "why": "..."}]}`,
  });
  return ask({ signal,  system: stylistSystem(profile, wardrobeText(items)), content, web: true, effort: 'medium' });
}

// ---------- Вивчення стилю за скрінами ----------

const STYLE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'styles', 'colors', 'silhouettes', 'key_items', 'avoid'],
  properties: {
    summary: { type: 'string', description: 'Що ти зрозумів про його смак, 2-4 речення від першої особи Макса' },
    styles: { type: 'array', items: { type: 'string' } },
    colors: { type: 'array', items: { type: 'string' } },
    silhouettes: { type: 'string' },
    key_items: { type: 'array', items: { type: 'string' } },
    avoid: { type: 'array', items: { type: 'string' } },
  },
};

export async function analyzeStyle({ profile, photos }) {
  const content = photos.map(dataUrlToBlock);
  content.push({ type: 'text', text: 'Це образи, які мені подобаються (скріни з TikTok/Instagram/Pinterest). Визнач мій смак.' });
  return ask({ system: stylistSystem(profile, ''), content, schema: STYLE_SCHEMA });
}

// ---------- Чат ----------

// historyLite — та сама розмова, але зі зменшеними фото: для повторної спроби на слабкому інтернеті
export const chatStream = (o) => tracked(() => chatRun(o));
async function chatRun({ profile, items, history, historyLite, onText, onRestart = () => {}, onStatus = () => {}, context = '', signal }) {
  let messages = history, said = '', got = false;
  for (let waits = 0, nets = 0, turns = 0, backs = 0; ;) {
    got = false;
    const h0 = document.hidden ? -1 : hides;
    try {
      const msg = await chatOnce({ profile, items, history: messages, context, signal, onStatus, onText: (t) => { got = true; onText(t); } });
      said += textOf(msg);
      // Довгий пошук в інтернеті Claude ставить на паузу — просимо продовжити (раніше тут виходила порожня відповідь)
      if (msg.stop_reason === 'pause_turn' && turns < 4) { turns++; messages = [...messages, { role: 'assistant', content: msg.content }]; continue; }
      if (!said.trim() && msg.stop_reason !== 'refusal') throw new Error('Макс задумався й не дописав відповідь.');
      return { text: said, stop_reason: msg.stop_reason };
    } catch (e) {
      if (isAbort(e, signal)) throw friendly(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      let ms;
      if (isNet(e) && hides !== h0 && backs++ < MAX_BACKS) {
        if (got) onRestart(said);
        onStatus('Продовжую після паузи…');
        try { await waitBack(signal); } catch (x) { throw friendly(x); }
        continue;
      }
      if (isNet(e) && navigator.onLine !== false && nets < NET.pauses.length) {
        ms = NET.pauses[nets++];
        if (!turns && historyLite) messages = historyLite;
        onStatus(`Слабкий інтернет — пробую ще раз (${nets + 1} з ${NET.pauses.length + 1})…`);
      } else if (isLimit(e) && !got && waits < 3) {
        const sec = waitSec(e);
        announceWait(sec, ++waits);
        ms = sec * 1000;
      } else throw friendly(e);
      if (got) onRestart(said);
      try { await sleep(ms, signal); } catch (x) { throw friendly(x); }
    }
  }
}

function chatOnce({ profile, items, history, onText, onStatus, context = '', signal }) {
  const c = client();
  const stream = c.beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    system: [
      { type: 'text', text: stylistSystem(profile, wardrobeText(items)), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `ДОВЖИНА ВІДПОВІДІ В ЧАТІ — як у месенджері: на коротке чи просте питання (так/ні, «що вдягнути зверху», «пасує?», «як прати?») — 1-3 речення, без вступів, підсумків і повторів питання. Розгорнуто й по пунктах — лише коли він просить детально або задача справді велика: підбір outfits, пошук і порівняння товарів, ревізія, розбір фото посадки. Навіть тоді — без води: головне спершу, максимум 5-7 коротких пунктів.` },
      { type: 'text', text: `ЗАРАЗ (дані з програми; спирайся на них, коли питає про сьогодні/завтра, погоду, «у чому я йду»):
${context || '—'}` },
    ],
    messages: history,
    output_config: { effort: 'low' },
    cache_control: { type: 'ephemeral' },
    tools: [
      { type: 'web_search_20260209', name: 'web_search', max_uses: 12 },
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 6, max_content_tokens: 5000 },
    ],
    ...FALLBACK,
  }, signal ? { signal } : undefined);
  stream.on('text', (t) => onText(t));
  stream.on('streamEvent', (ev) => {
    if (ev.type === 'message_start') onStatus('Макс думає…');
    if (ev.type === 'content_block_start' && ev.content_block?.type === 'server_tool_use') onStatus(ev.content_block.name === 'web_fetch' ? 'Відкриває сторінку магазину…' : 'Шукає в інтернеті…');
  });
  return stream.finalMessage();
}
