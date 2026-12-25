/* sw.js — Service Worker SIA SMA N 1 Muntilan (PWA)
   Strategi: cache-first untuk aset statis; network-only untuk /api & /media. */
const CACHE = 'siabsensi-v3';
const SHELL = ['/', '/index.html', '/siswa.html', '/admin.html', '/css/style.css', '/js/config.js', '/js/common.js', '/js/login.js', '/js/siswa.js', '/js/admin.js', '/manifest.json', '/assets/logo-smanda.png', '/assets/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return; // selalu online
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok && url.origin === location.origin) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match('/')))
  );
});
