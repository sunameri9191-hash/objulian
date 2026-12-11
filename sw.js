// オブジュリアン：アプリの部品をとっておく（ノートの中身は IndexedDB）
const V = "objulian-v8";
const FILES = ["./", "index.html", "style.css", "app.js", "md.js", "sources.js", "config.js", "manifest.json", "icon.svg", "icon-192.png", "icon-512.png", "icon-180.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;
  // 新しい版があればそちら、つながらなければとっておいたもの
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(V).then((s) => s.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
