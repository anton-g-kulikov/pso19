/* Offline cache for /trails/togyz-az/ — bump VERSION when assets change */
const VERSION = 'togyz-az-v6';
const SCOPE = self.registration.scope;                      // …/trails/togyz-az/
const ASSETS = new URL('../../assets/trails/togyz-az/', SCOPE).href;
const PRECACHE = [SCOPE, ...['trail-map.css', 'trail-map.js', 'data.json', 'photos.json', 'map.svg', 'panorama-small.jpg', 'panorama.jpg'].map((f) => ASSETS + f)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('togyz-az-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // page: network first, fall back to cached page (any ?p= / ?s= variant)
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(VERSION).then((ch) => ch.put(SCOPE, c)); return r; })
      .catch(() => caches.match(SCOPE)));
    return;
  }
  // our assets + Google Fonts: stale-while-revalidate
  if (url.href.startsWith(ASSETS) || url.host.endsWith('fonts.googleapis.com') || url.host.endsWith('fonts.gstatic.com')) {
    e.respondWith(caches.open(VERSION).then((ch) => ch.match(req).then((hit) => {
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') ch.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })));
  }
});
