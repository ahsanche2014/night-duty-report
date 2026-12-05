// Offline cache. Bump CACHE_VERSION whenever any app file changes.
const CACHE_VERSION = "ndr-v10";
const FILES = ["./", "index.html", "app.js", "config.js", "vendor/exceljs.min.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/creator.jpg"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first (gets updates when online), cache fallback (works offline)
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone(); caches.open(CACHE_VERSION).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
