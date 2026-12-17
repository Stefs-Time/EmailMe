// Service worker for the optional installable app (PWA_ENABLED=true). It caches the app's own static files only:
// pages and data always come from the server, so nobody sees stale or someone else's data offline.
var CACHE = 'axiom-static-v2';
var PRECACHE = ['/css/app.css', '/css/motion.css', '/css/charts.css', '/js/boot.js', '/js/app.js', '/js/motion.js', '/js/charts.js', '/img/emblem.webp', '/vendor/bootstrap/css/bootstrap.min.css'];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(PRECACHE); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!/^\/(css|js|img|vendor)\//.test(url.pathname)) return;
  event.respondWith(caches.match(event.request).then(function (hit) {
    return hit || fetch(event.request).then(function (res) {
      if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(event.request, copy); }); }
      return res;
    });
  }));
});
