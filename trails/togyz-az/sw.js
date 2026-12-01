/* Offline cache for /trails/togyz-az/ — bump VERSION when assets change */
const VERSION = 'togyz-az-v12';
const SCOPE = self.registration.scope;                      // …/trails/togyz-az/
const COMMON = new URL('../../assets/trails/', SCOPE).href;   // map code shared by all trails
const ASSETS = COMMON + 'togyz-az/';
const LOGO = new URL('../../assets/images/logo/opso-logo.svg', SCOPE).href;
const PRECACHE = [SCOPE, COMMON + 'trail-map.css', COMMON + 'trail-map.js', LOGO,
  ...['data.json', 'map.svg', 'panorama-small.jpg', 'panorama.jpg'].map((f) => ASSETS + f)];
const OPTIONAL = [ASSETS + 'photos.json'];   // cached if present; never blocks the install

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(PRECACHE).then(() => Promise.all(OPTIONAL.map((u) => c.add(u).catch(() => {})))))
    .then(() => self.skipWaiting()));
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
  // code and data (css/js/json/svg): network first so a deploy shows up on the next load;
  // the saved copy is used offline or when the network is too slow (4 s)
  const ours = url.href.startsWith(ASSETS) || url.href === COMMON + 'trail-map.css' || url.href === COMMON + 'trail-map.js';
  if (ours && /\.(css|js|json|svg)$/.test(url.pathname)) {
    // saved under the address without ?v=<build>, so one copy per file is kept and the precached one is found
    const key = url.origin + url.pathname;
    e.respondWith(caches.open(VERSION).then(async (ch) => {
      const fresh = fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' });
      const hit = await ch.match(key);
      // nothing saved yet: save a good reply for next time, pass any reply through as it is
      if (!hit) return fresh.then((r) => { if (r.ok) ch.put(key, r.clone()); return r; });
      // an error reply (404/503…) counts as a failure, so the saved copy is used instead
      const net = fresh.then((r) => { if (!r.ok) throw new Error(r.status); ch.put(key, r.clone()); return r; });
      net.catch(() => {});
      return Promise.race([net, new Promise((res) => setTimeout(() => res(hit), 4000))]).catch(() => hit);
    }));
    return;
  }
  // images + Google Fonts: stale-while-revalidate
  if (url.href.startsWith(ASSETS) || url.href === LOGO || url.host.endsWith('fonts.googleapis.com') || url.host.endsWith('fonts.gstatic.com')) {
    e.respondWith(caches.open(VERSION).then((ch) => ch.match(req).then((hit) => {
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') ch.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })));
  }
});
