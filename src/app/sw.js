// Váš Instalatér — service worker: works offline (shows last loaded data) and shows push notifications.
var SHELL = 'vi-shell-v34';
var DATA = 'vi-data-v1';
var FILES = [
  '/app/', '/app/app.css', '/app/i18n.js', '/app/lang-cs.js', '/app/app.js', '/app/norms.js', '/app/plan.js', '/app/tech.js', '/app/calc.js', '/app/vendor/qrcode.js', '/app/manifest.webmanifest',
  '/app/icon-192.png', '/app/icon-512.png',
  '/assets/fonts/manrope-cyrillic-wght-normal.woff2', '/assets/fonts/manrope-latin-wght-normal.woff2', '/assets/fonts/manrope-latin-ext-wght-normal.woff2'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== SHELL && k !== DATA; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  // App data: always fresh from the internet; without internet — the last saved copy.
  if (url.pathname.indexOf('/api/app/') === 0) {
    if (url.pathname.indexOf('/api/app/public/') === 0 || url.pathname.indexOf('/api/app/auth/') === 0 || url.pathname === '/api/app/backup' || url.pathname === '/api/app/export' || url.pathname === '/api/app/ares' || url.pathname.indexOf('/underlay/') > 0) return;   // plan photos live in IndexedDB
    e.respondWith(fetch(req).then(function (res) {
      if (res.ok) { var copy = res.clone(); caches.open(DATA).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () {
      return caches.open(DATA).then(function (c) { return c.match(req); }).then(function (hit) {
        if (!hit) return new Response(JSON.stringify({ error: 'Немає інтернету, а ці дані ще не завантажувались' }), { status: 503, headers: { 'content-type': 'application/json' } });
        var h = new Headers(hit.headers); h.set('x-offline', '1');
        return hit.blob().then(function (b) { return new Response(b, { status: 200, headers: h }); });
      });
    }));
    return;
  }

  // App files: from cache at once, refreshed in the background.
  if (url.pathname.indexOf('/app/') === 0 || url.pathname.indexOf('/assets/fonts/') === 0) {
    var key = url.pathname === '/app/index.html' ? '/app/' : req;
    e.respondWith(caches.open(SHELL).then(function (c) {
      return c.match(key, { ignoreSearch: true }).then(function (hit) {
        var net = fetch(req).then(function (res) { if (res.ok) c.put(key, res.clone()); return res; }).catch(function () { return hit; });
        return hit || net;
      });
    }));
  }
});

// Push without payload: ask the server what is new, then show it.
self.addEventListener('push', function (e) {
  e.waitUntil(fetch('/api/app/notify-latest', { credentials: 'include', cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .catch(function () { return { title: 'Váš Instalatér', body: 'Нова подія в програмі', url: '/app/' }; })
    .then(function (n) {
      return self.registration.showNotification(n.title || 'Váš Instalatér', {
        body: n.body || '', icon: '/app/icon-192.png', badge: '/app/icon-192.png', tag: n.tag || 'vi', renotify: true,
        vibrate: [200, 100, 200], data: { url: n.url || '/app/' }
      });
    }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || '/app/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url.indexOf('/app/') >= 0) { list[i].navigate(url); return list[i].focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
