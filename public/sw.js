// Keeps the app shell on the phone so Kaam Card opens with no network. API answers are never stored here:
// the app keeps its own data in IndexedDB. The public pages (/c, /r, /card) are not cached.
const VERSION = 'kaam-card-v5';
const V = '?v=5';
const SHELL = ['/app', '/css/site.css' + V, '/css/app.css' + V, '/js/strings/public.js' + V, '/js/strings/app.js' + V, '/js/core.js' + V, '/js/qr.js' + V,
  '/js/ui.js' + V, '/js/db.js' + V, '/js/sync.js' + V, '/js/cardview.js' + V, '/js/app.js' + V, '/img/icons.svg?v=1', '/img/logo.svg', '/img/icon-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate' && (url.pathname === '/app' || url.pathname === '/app.html' || url.pathname === '/app/')) {
    e.respondWith(fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put('/app', copy)); }
      return res;
    }).catch(() => caches.match('/app')));
    return;
  }
  if (SHELL.includes(url.pathname + url.search)) {
    e.respondWith(caches.match(url.pathname + url.search).then((hit) => hit || fetch(e.request)));
  }
});
