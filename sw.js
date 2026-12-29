// sw.js - PWA 離線快取:只快取網站本身的靜態檔(網路優先),Google API 與檔案資料一律走網路
const CACHE_NAME = 'atk-resume-dev';
const APP_SHELL = [
  './', './index.html', './css/style.css', './js/config.js', './js/store.js', './js/export.js', './js/pm-store.js', './js/gantt.js',
  './js/drive.js', './js/worklist-io.js', './js/worklist-gantt.js', './js/worklist.js', './js/perms.js', './js/staff.js', './js/track-stage.js', './js/hours.js', './js/dev-store.js', './js/dev.js', './js/app.js', './manifest.webmanifest', './icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) =>
    Promise.all(APP_SHELL.map((url) => fetch(url, { cache: 'reload' }).then((r) => r.ok && cache.put(url, r)).catch(() => {})))
  ));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // 帶版本碼(?v=<commit 前 8 碼>,部署時寫入)的靜態檔內容固定:有快取就直接用,不必每次重新下載;沒有才連網並存起來
  // (index.html 與 version.json 不帶版本碼,仍然每次連網,所以新版一定會被發現)
  if (/[?&]v=[0-9a-f]{8}(&|$)/.test(url.search)) {
    event.respondWith(caches.open(CACHE_NAME).then(async (cache) => {
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const resp = await fetch(event.request);
      if (resp && resp.ok) cache.put(event.request, resp.clone());
      return resp;
    }));
    return;
  }
  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then((resp) => {
        if (resp && resp.ok) { const c = resp.clone(); caches.open(CACHE_NAME).then((cache) => cache.put(event.request, c)); }
        return resp;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
