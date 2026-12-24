// Keeps the app shell available underground. Network first, so updates arrive when online.
const CACHE = 'tsugi-shell-v5';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'data/metro/index.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // train data is cached by the app itself
  e.respondWith(
    // 'no-cache' makes the browser check the server for a newer copy instead of trusting its own 10-minute cache.
    fetch(e.request.mode === 'navigate' ? e.request : new Request(e.request.url, { cache: 'no-cache' })).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
