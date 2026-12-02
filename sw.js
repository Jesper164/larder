// Offline shell. App files are network-first (so new deploys show up straight away)
// with the cache as offline fallback; the barcode/text readers (version-pinned CDN URLs) and fonts are cache-first.
const CACHE = 'larder-v5';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'datescan.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.hostname.endsWith('openfoodfacts.org')) return; // never cache product lookups
  const cacheable = url.origin === location.origin || url.hostname === 'cdnjs.cloudflare.com' || url.hostname.endsWith('jsdelivr.net') || url.hostname.startsWith('fonts.');
  const fromNetwork = () => fetch(e.request).then(res => {
    if (res.ok && cacheable) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  });
  const offline = () => caches.match(e.request).then(hit => hit || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()));
  e.respondWith(url.origin === location.origin
    ? fromNetwork().catch(offline)
    : caches.match(e.request).then(hit => hit || fromNetwork()).catch(offline));
});
