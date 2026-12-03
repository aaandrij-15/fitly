// Робота з фото: стиснення і вирізання фону (прямо в браузері, безкоштовно).

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не вдалося відкрити фото'));
    img.src = src;
  });
}

// Будь-яке фото → JPEG не більше maxSide пікселів (для збереження й для ШІ).
export async function fileToJpeg(file, maxSide = 1280, quality = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

let bgLib;
async function lib() {
  if (!bgLib) bgLib = import('https://cdn.jsdelivr.net/npm/@imgly/background-removal@1/+esm');
  return bgLib;
}

// Вирізає фон і кладе річ по центру квадрата на білому фоні.
// Якість: працюємо з фото до 2400 px, результат до 1600 px, річ ніколи не розтягується більше за оригінал.
export async function cutoutOnWhite(file, onProgress) {
  const { removeBackground } = await lib();
  const src = await limitSize(file, 2400);
  const blob = await removeBackground(src, {
    output: { format: 'image/png', quality: 1 },
    progress: (key, cur, total) => onProgress && total && onProgress(Math.round((cur / total) * 100)),
  });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    // Обрізаємо прозорі краї
    const t = document.createElement('canvas');
    t.width = img.width; t.height = img.height;
    const tctx = t.getContext('2d');
    tctx.drawImage(img, 0, 0);
    const data = tctx.getImageData(0, 0, t.width, t.height).data;
    let x0 = t.width, y0 = t.height, x1 = 0, y1 = 0;
    for (let y = 0; y < t.height; y += 2) {
      for (let x = 0; x < t.width; x += 2) {
        if (data[(y * t.width + x) * 4 + 3] > 20) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 <= x0 || y1 <= y0) { x0 = 0; y0 = 0; x1 = t.width; y1 = t.height; }
    const w = x1 - x0 + 2, h = y1 - y0 + 2;
    const pad = 0.07;
    // Розмір полотна підбираємо під річ, щоб не збільшувати її (саме збільшення дає розмиття)
    const size = Math.max(600, Math.min(1600, Math.round(Math.max(w, h) / (1 - 2 * pad))));
    const k = Math.min((size * (1 - 2 * pad)) / w, (size * (1 - 2 * pad)) / h);
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(t, x0, y0, w, h, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k);
    return c.toDataURL('image/jpeg', 0.93);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Дуже великі фото з камери (12+ Мп) зменшуємо до maxSide — швидше і без вильотів на телефоні.
async function limitSize(file, maxSide) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    if (Math.max(img.width, img.height) <= maxSide) return file;
    const k = maxSide / Math.max(img.width, img.height);
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function dataUrlToBlock(dataUrl) {
  const [head, data] = dataUrl.split(',');
  const media = head.slice(5, head.indexOf(';'));
  return { type: 'image', source: { type: 'base64', media_type: media, data } };
}

// Скачує фото з сайту магазину й зберігає в програмі, щоб воно не зникло, коли товар знімуть з продажу.
// Сайти магазинів зазвичай не дають браузеру скачати фото напряму, тому запасний шлях — через сервіс wsrv.nl.
export async function downloadImage(url) {
  const tries = [url, `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=1600&output=jpg`];
  for (const u of tries) {
    try {
      const r = await fetch(u, { mode: 'cors' });
      if (!r.ok) continue;
      const blob = await r.blob();
      if (!blob.type.startsWith('image/')) continue;
      return await fileToJpeg(blob, 1600, 0.92);
    } catch { /* пробуємо наступний шлях */ }
  }
  throw new Error('Фото з сайту не скачалось');
}

// Відео → кілька кадрів (Claude дивиться на фото, не на відео). Беремо n рівномірних кадрів.
// iPhone (Safari) віддає чорні кадри, якщо відео жодного разу не «програвалось» і не стоїть у сторінці,
// тому: ставимо відео в сторінку, коротко програємо, чекаємо справжній кадр і перевіряємо, що він не чорний.
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
function isDark(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 97) { sum += d[i] + d[i + 1] + d[i + 2]; n++; }
  return sum / (n * 3) < 8;
}
const waitFrame = (v) => new Promise((res) => {
  if (v.requestVideoFrameCallback) { v.requestVideoFrameCallback(() => res()); setTimeout(res, 1500); }
  else setTimeout(res, 350);
});

export async function videoFrames(file, n = 5, maxSide = 1280) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = 'auto';
  v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
  document.body.appendChild(v);
  v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('Не вдалося відкрити відео')); setTimeout(res, 8000); });
    try { await v.play(); await tick(150); v.pause(); } catch { /* без звуку дозволено, але якщо ні — пробуємо далі */ }
    const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 1;
    const k = Math.min(1, maxSide / Math.max(v.videoWidth || 1, v.videoHeight || 1));
    const c = document.createElement('canvas');
    c.width = Math.round((v.videoWidth || 720) * k); c.height = Math.round((v.videoHeight || 1280) * k);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const frames = [];
    for (let i = 0; i < n; i++) {
      v.currentTime = Math.min(dur - 0.1, (dur * (i + 0.5)) / n);
      await new Promise((res) => { v.onseeked = res; setTimeout(res, 3000); });
      await waitFrame(v);
      ctx.drawImage(v, 0, 0, c.width, c.height);
      if (isDark(ctx, c.width, c.height)) {
        // ще одна спроба: коротко програти з цієї точки
        try { await v.play(); await tick(250); v.pause(); await waitFrame(v); } catch { /* */ }
        ctx.drawImage(v, 0, 0, c.width, c.height);
        if (isDark(ctx, c.width, c.height)) continue;
      }
      frames.push(c.toDataURL('image/jpeg', 0.85));
    }
    if (!frames.length) throw new Error('Не вдалося взяти кадри з цього відео (iPhone інколи так робить з HDR-відео). Вибери замість нього 3–4 фото: спереду, боком, спиною — або зроби скріншоти з відео.');
    return frames;
  } finally {
    v.pause(); v.removeAttribute('src'); v.load(); v.remove();
    URL.revokeObjectURL(url);
  }
}
