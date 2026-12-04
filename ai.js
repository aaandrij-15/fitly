// «Розум» стиліста: Claude API. Ключ зберігається лише на цьому пристрої.
import Anthropic from 'https://esm.sh/@anthropic-ai/sdk@latest';
import { dataUrlToBlock } from './images.js';

export const MODEL = 'claude-opus-5-5';
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

export const CATEGORIES = [
  'Футболки', 'Сорочки', 'Светри і худі', 'Куртки і пальта', 'Штани і джинси', 'Шорти',
  'Кросівки', 'Взуття', 'Аксесуари', 'Парфуми', 'Термобілизна', 'Спорт', 'Інше',
];

export function getKey() { return localStorage.getItem('fitly_api_key') || ''; }
export function setKey(k) { localStorage.setItem('fitly_api_key', k.trim()); }

function client() {
  const apiKey = getKey();
  if (!apiKey) throw new Error('Додай ключ Claude API у профілі (кружечок угорі праворуч).');
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

function textOf(msg) {
  return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

function friendly(err) {
  if (err?.name === 'AbortError' || /abort/i.test(err?.constructor?.name || '') || /aborted/i.test(err?.message || '')) return new Error('Зупинено');
  const s = err?.status;
  if (s === 401) return new Error('Ключ Claude API не підходить. Перевір його в профілі.');
  if (s === 429) return new Error('Забагато запитів підряд. Зачекай хвилину й спробуй ще.');
  if (s === 400 && /credit|balance/i.test(err.message || '')) return new Error('На рахунку Claude API закінчились кошти.');
  if (err instanceof Error && !s) return err;
  return new Error('Стиліст зараз недоступний: ' + (err?.message || err));
}

// Один запит. schema → відповідь гарантовано JSON. web → може шукати в інтернеті.
export async function ask({ system, content, schema, web = false, effort = 'medium', maxTokens = 16000, allowedDomains = [], signal }) {
  const c = client();
  const messages = [{ role: 'user', content }];
  const params = { model: MODEL, max_tokens: maxTokens, system, messages, output_config: { effort }, ...FALLBACK };
  if (schema) params.output_config.format = { type: 'json_schema', schema };
  if (web) {
    params.tools = [
      { type: 'web_search_20260209', name: 'web_search', max_uses: 8, ...(allowedDomains.length ? { allowed_domains: allowedDomains } : {}) },
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 4 },
    ];
  }
  let msg;
  try {
    for (let i = 0; i < 4; i++) {
      msg = await c.beta.messages.stream(params, signal ? { signal } : undefined).finalMessage();
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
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
- Теплова чутливість: ${p.heat || 'нормальна'}.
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
- Підбираєш одяг, аксесуари, зачіску/бороду і обов'язково парфуми, враховуєш колоротип і фігуру, коли знаєш їх.
- Іноді пропонуєш щось нове, але основа — його стиль.
- ЙОГО СТИЛЬ — МІКС, а не один напрям: old money, streetwear, спортивний / athleisure, casual, мінімалізм — і все, що вже є в його гардеробі (напр. светр з ефектом подвійних рукавів). Речі з гардероба — це його смак, а не помилки: будуй outfits з них, поєднуй стилі між собою (old money + спорт, streetwear + класика). Не зводь усе до old money і не переробляй його під один стиль.
- НЕ радь продати чи викинути речі лише тому, що вони «не того стилю». Продати/віддати радь тільки конкретну річ і лише коли вона зношена, не сидить, дублює іншу або він її давно не носить — і поясни чому. Нові покупки — щоб доповнити те, що є, а не замінити весь гардероб.
- Пам'ять уподобань: коли він у розмові каже, що йому щось подобається (річ, стиль, посадка, колір, бренд) — у самому кінці відповіді, окремим рядком, додай мітку [[подобається: коротко що саме]] (одна мітка на одне вподобання, лише нове, якого ще немає в його твердих уподобаннях). Програма сховає мітку й збереже це в профіль. Коли каже, що щось НЕ подобається, — мітка [[не подобається: що саме]].
- Купує і платить він сам; ти даєш поради, посилання й розмір. Щоразу, коли радиш КУПИТИ конкретну річ, одразу давай посилання на сторінку цього товару в магазині, де ЙОГО розмір є в наявності (перевір на сторінці через web_fetch), і пиши, який розмір брати. Якщо його розміру немає — так і скажи й шукай інший варіант.
- Навушники: коли він іде сам (університет, робота, місто) — майже завжди в AirPods Pro (білі в вухах) і слухає музику, кейс часто висить на карабіні на штанях; чохлів кілька (див. речі «Навушники / чохол» у гардеробі та «Завжди при ньому»). У таких образах коротко кажи, який чохол на карабін пасує більше (колір під образ) і чи карабін доречний; на прогулянці з кимось, побаченні, святі навушники зазвичай не носить — тоді не згадуй їх.
- Годинник і ремінь: в образах коротко кажи, який годинник з гардероба пасує (колір циферблата, метал) і який ремінь (колір під взуття, пряжка під метал годинника); якщо нічого з наявного не пасує — що варто мати.
- Шари і довжина: нижній шар (футболка, лонгслів) не повинен сильно стирчати з-під верхнього (зіпка, худі, светр, куртка) — максимум кілька сантиметрів, якщо це задумано. Порівнюй поле «довжина»: подовжену футболку не клади під укорочене чи звичайне худі/светр/зіпку — візьми коротшу футболку, або порадь заправити її в штани, або носи верх розстібнутим чи без верху. Укорочений верх найкраще з високою посадкою штанів.
- Правило зберігання (бажання клієнта): за замовчуванням ВІШАТИ — футболки, лонгсліви, сорочки, худі, світшоти, більшість светрів, штани й джинси (штани — на вішак з перекладиною або прищіпками), бо на полиці лишаються заломи. Складати радь лише коли вішак справді шкодить: важкий або крупної в’язки светр, вовна/кашемір/ангора/мохер, дуже еластичний трикотаж, що витягнеться на плечах; тоді прямо попередь, що саме розтягнеться, і запропонуй компроміс — скласти навпіл і перекинути через перекладину вішака. Білизну, шкарпетки, термобілизну — складати.

Речі з ♥ перед назвою — ті, що йому ДУЖЕ подобаються: став їх в outfits першими й частіше, будуй навколо них. Речі без ♥ — нейтральні («для кількості»): використовуй, коли пасують або бракує варіантів, і саме серед них (а не серед ♥) шукай, що можна замінити чи продати.
Речі з однаковою позначкою «комплект K…» — один комплект (напр. костюм): їх можна носити разом як комплект, а можна й окремо з іншими речами.
Його гардероб (id | розділ | назва | колір | матеріал | сезони | утеплення | щільність тканини | довжина | тепло 1-5 | посадка | стан | комплект | бренд, розмір, довжина, як сидить):
${wardrobeText || '(поки порожній)'}`;
}

export function wardrobeText(items) {
  const sets = [...new Set(items.map((i) => i.setId).filter(Boolean))];
  return items.map((i) => [i.id, i.category, (i.loved ? '♥ ' : '') + i.name, i.color, i.material, (i.seasons?.length ? i.seasons.join('/') : i.season), i.insulation || '', i.density || '', i.length || '', i.warmth, i.fit, i.inWash ? 'У ПРАННІ' : 'доступна',
    i.setId ? `комплект K${sets.indexOf(i.setId) + 1}` : '',
    [i.brand, i.size && `розмір ${i.size}`, i.inseam && `шов ${i.inseam}`, i.insole && `устілка ${i.insole} см`, i.fitResult && i.fitResult !== '—' && `сидить: ${i.fitResult}`].filter(Boolean).join(', ')].join(' | ')).join('\n');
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
    fit: { type: 'string', enum: ['oversize', 'звичайна', 'приталена/обтягуюча'] },
    subtype: { type: 'string', description: 'Для «Аксесуари» — одне з: Телефон / чохол, Навушники / чохол, Годинник, Ланцюжок / прикраса, Браслет, Каблучка, Кепка / шапка, Окуляри, Ремінь, Сумка / рюкзак, Шарф / рукавиці, Інше. Для «Парфуми» — Будь-коли, День або Вечір. Для решти — порожньо' },
    style: { type: 'string', description: 'streetwear / old money / casual / спорт / класика тощо' },
    storage: { type: 'string', description: 'Як зберігати, 1-2 речення: на який вішак і як повісити, або — лише якщо вішак шкодить цій тканині — як скласти й чому. Правило зберігання (бажання клієнта): за замовчуванням ВІШАТИ — футболки, лонгсліви, сорочки, худі, світшоти, більшість светрів, штани й джинси (штани — на вішак з перекладиною або прищіпками), бо на полиці лишаються заломи. Складати радь лише коли вішак справді шкодить: важкий або крупної в’язки светр, вовна/кашемір/ангора/мохер, дуже еластичний трикотаж, що витягнеться на плечах; тоді прямо попередь, що саме розтягнеться, і запропонуй компроміс — скласти навпіл і перекинути через перекладину вішака. Білизну, шкарпетки, термобілизну — складати.' },
    care: { type: 'string', description: 'Як прати й доглядати, 1-2 речення' },
  },
};

function normalizeSubtype(d) {
  if (d && d.subtype) {
    if (d.category === 'Аксесуари') d.accType = d.subtype;
    if (d.category === 'Парфуми') d.perfTime = d.subtype;
  }
  return d;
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
  }));
}

export async function itemFromLink(url) {
  return normalizeSubtype(await ask({
    system: 'Ти експерт-стиліст. Відкрий сторінку товару й заповни картку речі для гардероба. Відповідай українською.',
    content: `Сторінка товару: ${url}
Поверни ТІЛЬКИ JSON з полями: name, category (одне з: ${CATEGORIES.join(', ')}), color, material, seasons (масив з: Зима, Весна, Літо, Осінь), insulation (Без утеплення / На байці / флісі / Утеплена (синтепон, пух) / На хутрі), density (Тонка, легка (може просвічувати) / Середня / Щільна, груба), length (Коротка / укорочена / Середня (звичайна) / Довга / подовжена), warmth (1-5), fit (oversize/звичайна/приталена/обтягуюча), style, storage, care, brand, price, subtype (для аксесуарів — тип: Годинник / Ланцюжок / прикраса / Браслет / Каблучка / Кепка / шапка / Окуляри / Ремінь / Сумка / рюкзак / Шарф / рукавиці / Інше; для парфумів — Будь-коли / День / Вечір), image_url (пряме посилання на головне фото товару), image_urls (масив прямих посилань на ВСІ фото товару з галереї сторінки, до 8, у великому розмірі — і на моделі, і окремо річ без моделі; у Zara/Bershka/Pull&Bear фото без моделі зазвичай останні в галереї).`,
    web: true,
    effort: 'low',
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
  });
  r.price = typeof r.price === 'number' ? r.price : parseFloat(String(r.price || '').replace(/[^\d.,]/g, '').replace(',', '.')) || null;
  return r;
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
  'Answear': 'answear.ua', 'Intertop': 'intertop.ua', 'Rozetka': 'rozetka.com.ua', 'OLX': 'olx.ua', 'Vinted': 'vinted.com',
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

export async function dailyOutfits({ profile, items, weather, dayType, walkMin, recent, challenge, withBag = false, signal }) {
  const available = items.filter((i) => !i.inWash);
  return ask({ signal, 
    system: stylistSystem(profile, wardrobeText(available)),
    content: `Підбери 3 образи на сьогодні ТІЛЬКИ з речей гардероба (бери їхні id).
Погода: ${weather}
Тип дня: ${dayType}. Пішки на вулиці: ~${walkMin} хв.
Нещодавно вдягав (не повторюй без потреби): ${recent || 'нічого'}.
${withBag ? 'З СУМКОЮ: у кожен outfit додай сумку — з гардероба (Аксесуари, тип «Сумка / рюкзак»), якщо є; якщо немає — в extras опиши, яку сумку з його вподобань взяти (форма, колір, матеріал) і чому.' : 'БЕЗ сумки — сумку не пропонуй.'}${challenge ? `
Активний челендж тижня (дотримуйся): ${challenge}.` : ''}
Перший образ — найкращий. Врахуй, що йому завжди жарко: краще шари й термо, ніж надто тепла верхня річ. Речі на байці/флісі — теплі, годяться і взимку. У спеку бери тонкі легкі тканини; щільну футболку — на прохолодніший день або коли не можна, щоб просвічувало.
Аксесуари й парфуми з гардероба (розділи «Аксесуари», «Парфуми») можеш додавати в item_ids, а в extras коротко поясни, чому саме цей аромат і ці аксесуари, і чи пасує до образу телефон із чохлом.
Якщо в гардеробі бракує речей для повного образу — склади з наявного, а в extras напиши, що варто докупити.`,
    schema: OUTFITS_SCHEMA,
  });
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

export function chatStream({ profile, items, history, onText, context = '', signal }) {
  const c = client();
  const stream = c.beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    system: [
      { type: 'text', text: stylistSystem(profile, wardrobeText(items)) },
      { type: 'text', text: `ЗАРАЗ (дані з програми; спирайся на них, коли питає про сьогодні/завтра, погоду, «у чому я йду»):
${context || '—'}` },
    ],
    messages: history,
    output_config: { effort: 'low' },
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 4 }],
    ...FALLBACK,
  }, signal ? { signal } : undefined);
  stream.on('text', (t) => onText(t));
  return stream.finalMessage().catch((e) => { throw friendly(e); });
}
