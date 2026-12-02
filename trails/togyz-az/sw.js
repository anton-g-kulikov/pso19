/* Retired: the trail maps now share one offline worker at /trails/sw.js (it also covers the QR
   addresses without the trailing slash). A browser still running this per-trail worker picks up this
   version on its next update check, clears the old cache and unregisters it. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => /^(togyz-az|abaza|sayanogorsk)-v/.test(k)).map((k) => caches.delete(k))))
    .then(() => self.registration.unregister()));
});
