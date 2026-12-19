// Зберігає файли програми, щоб вона відкривалась швидко й без інтернету (гардероб і так лежить на пристрої).
const CACHE = 'fitly-v100';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'db.js', 'ai.js', 'images.js', 'weather.js', 'tryon.js', 'sync.js', 'body3d-view.js', 'body3d-fit.js', 'body3d.bin', 'max6.jpg', 'icon3.svg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== LIBS).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Сама програма (SHELL) відкривається одразу з телефона, навіть на слабкому інтернеті; нова версія ставиться у фоні (номер у CACHE).
// Бібліотеки (esm.sh, версії закріплені) і шрифти — теж з телефона. Решта своїх файлів: мережа, без неї — збережене.
const LIBS = 'fitly-libs-1';
const SHELL_URLS = new Set(SHELL.map((u) => new URL(u, self.registration.scope).href));
async function saved(name, req, key = req) {
  const c = await caches.open(name);
  const hit = await c.match(key);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) await c.put(key, r.clone());
  return r;
}
async function fonts(req) {
  const c = await caches.open(LIBS);
  const hit = await c.match(req);
  const net = fetch(req).then(async (r) => { if (r.ok || r.type === 'opaque') await c.put(req, r.clone()); return r; });
  if (hit) { net.catch(() => {}); return hit; }
  return net;
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.host === 'esm.sh') return e.respondWith(saved(LIBS, e.request));
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.host)) return e.respondWith(fonts(e.request));
  if (url.origin !== location.origin) return;
  const clean = url.origin + url.pathname;
  if (SHELL_URLS.has(clean)) return e.respondWith(saved(CACHE, e.request, clean));
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((r) => {
      const copy = r.clone();
      if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request))
  );
});

// Ранкові сповіщення
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'FITLY', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'FITLY', { body: d.body || '', icon: 'icon3-180.png', badge: 'icon3-180.png', data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) { if ('focus' in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
