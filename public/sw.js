// Keeps the app shell on the phone so Kaam Card opens with no network. API answers are never stored here:
// the app keeps its own data in IndexedDB. The public pages (/c, /r, /card) are not cached.
const VERSION = 'kaam-card-v10';
const V = '?v=10';
const SHELL = ['/app', '/css/site.css' + V, '/css/app.css' + V, '/js/strings/public.js' + V, '/js/strings/app.js' + V, '/js/core.js' + V, '/js/qr.js' + V,
  '/js/ui.js' + V, '/js/db.js' + V, '/js/sync.js' + V, '/js/cardview.js' + V, '/js/app.js' + V, '/img/icons.svg?v=2', '/img/logo.svg', '/img/icon-192.png', '/img/install-steps.svg', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  // Straight from the network: a new version must never store a copy the browser kept in its own cache,
  // or it would bring back the old file it is meant to replace.
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate' && (url.pathname === '/app' || url.pathname === '/app.html' || url.pathname === '/app/')) {
    // The network gets 3 seconds. On a weak signal the saved copy opens instead, and the fresh page still
    // updates the saved copy in the background for next time.
    const net = fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put('/app', copy)); }
      return res;
    });
    e.waitUntil(net.catch(() => {}));
    e.respondWith(caches.match('/app').then((saved) => {
      if (!saved) return net;
      const late = new Promise((resolve) => setTimeout(() => resolve(saved), 3000));
      return Promise.race([net.then((res) => (res.ok ? res : saved), () => saved), late]);
    }));
    return;
  }
  if (SHELL.includes(url.pathname + url.search)) {
    e.respondWith(caches.match(url.pathname + url.search).then((hit) => hit || fetch(e.request)));
  }
});
