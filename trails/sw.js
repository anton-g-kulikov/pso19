/* Offline cache for all trail maps under /trails/ — one worker, so the panels' QR addresses
   (pso19.ru/trails/<trail>?p=1, without the trailing slash) still open the saved map with no signal.
   Bump VERSION when this file's caching rules change; the data itself is versioned by the page (?v=<build>). */
const VERSION = 'trails-v1';
const OLD = /^(togyz-az|abaza|sayanogorsk|trails)-v/;          // caches of the per-trail workers and older versions of this one
const TRAIL_PAGE = /^\/trails\/([a-z0-9-]+)\/?$/;             // /trails/<slug> or /trails/<slug>/ (not the /trails/ list itself)
const ASSETS = '/assets/trails/';
const LOGO = '/assets/images/logo/opso-logo.svg';

const pageKey = (url, slug) => `${url.origin}/trails/${slug}/`;
// code and data are saved without ?v=<build>, so one copy per file is kept
const assetKey = (url) => url.origin + url.pathname;
const isCode = (url) => url.origin === self.location.origin && url.pathname.startsWith(ASSETS) && /\.(css|js|json|svg)$/.test(url.pathname);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => OLD.test(k) && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// the page sends the files it needs offline (it knows its trail); missing optional files are skipped
self.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'cache' || !Array.isArray(e.data.urls)) return;
  e.waitUntil(caches.open(VERSION).then((ch) => Promise.all(e.data.urls.map((u) => {
    const url = new URL(u, self.location.href);
    const m = url.pathname.match(TRAIL_PAGE);
    const key = m ? pageKey(url, m[1]) : isCode(url) ? assetKey(url) : url.href;
    return fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' })
      .then((r) => (r.ok ? ch.put(key, r) : null)).catch(() => {});
  }))));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // trail page: network first; only a good page is saved, so an error page can't replace the saved map.
  // Offline, or on an error reply, the saved page is used — also for the QR address without the slash.
  if (req.mode === 'navigate') {
    const m = url.origin === self.location.origin && url.pathname.match(TRAIL_PAGE);
    if (!m) return;                                            // the /trails/ list and other pages: browser as usual
    const key = pageKey(url, m[1]);
    e.respondWith(caches.open(VERSION).then((ch) => fetch(req).then((r) => {
      if (r.ok && r.type === 'basic' && url.pathname.endsWith('/')) { ch.put(key, r.clone()); return r; }
      if (r.ok || r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) return r;   // e.g. the slash redirect
      return ch.match(key).then((hit) => hit || r);           // 404/503: keep showing the saved map
    }).catch(() => ch.match(key).then((hit) => hit || Response.error()))));
    return;
  }

  // code and data (css/js/json/svg): network first so a deploy shows up on the next load;
  // the saved copy is used offline, on an error reply, or when the network is too slow (4 s)
  if (isCode(url)) {
    const key = assetKey(url);
    e.respondWith(caches.open(VERSION).then(async (ch) => {
      const fresh = fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' });
      const hit = await ch.match(key);
      if (!hit) return fresh.then((r) => { if (r.ok) ch.put(key, r.clone()); return r; });
      const net = fresh.then((r) => { if (!r.ok) throw new Error(r.status); ch.put(key, r.clone()); return r; });
      net.catch(() => {});
      return Promise.race([net, new Promise((res) => setTimeout(() => res(hit), 4000))]).catch(() => hit);
    }));
    return;
  }

  // images (panoramas, photos, logo) and Google Fonts: saved copy first, refreshed in the background
  const sameOrigin = url.origin === self.location.origin;
  if ((sameOrigin && (url.pathname.startsWith(ASSETS) || url.pathname === LOGO))
      || url.host.endsWith('fonts.googleapis.com') || url.host.endsWith('fonts.gstatic.com')) {
    e.respondWith(caches.open(VERSION).then((ch) => ch.match(req).then((hit) => {
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') ch.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })));
  }
});
