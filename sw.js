// Зберігає файли програми, щоб вона відкривалась швидко й без інтернету (гардероб і так лежить на пристрої).
const CACHE = 'fitly-v30';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'db.js', 'ai.js', 'images.js', 'weather.js', 'tryon.js', 'max.jpg', 'icon2.svg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Свої файли: спершу мережа (щоб оновлення приходили одразу), без мережі — з кешу.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request))
  );
});
