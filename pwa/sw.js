// 최소 서비스워커 — 설치 가능 조건 충족 + 화면 파일 캐시 (데이터는 항상 네트워크)
var CACHE = 'popup-upload-v16';
var SHELL = ['./', 'index.html', 'app.css', 'js/config.js', 'js/common.js', 'js/state.js', 'js/api.js', 'js/account.js', 'js/tasks.js', 'js/filters.js', 'js/list.js', 'js/sheet-pane.js', 'js/done.js', 'js/drawer.js', 'js/queue.js', 'js/bulk-ui.js', 'js/dragdrop.js', 'js/main.js', 'bulk.js', 'unzip.js', 'bridge-client.js', 'probe.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
// 같은 주소의 화면 파일만: 네트워크 우선, 실패 시 캐시 (구글 쪽 요청은 건드리지 않음)
self.addEventListener('fetch', function (e) {
  if (new URL(e.request.url).origin !== location.origin || e.request.method !== 'GET') return;
  // no-cache: 브라우저 HTTP 캐시(Pages 10분)를 쓰지 말고 매번 서버에 확인 — 바뀐 게 없으면 304라 가볍다
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(function (res) {
    var copy = res.clone();
    caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return res;
  }).catch(function () { return caches.match(e.request); }));
});
