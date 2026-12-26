// 小账本 Service Worker：缓存应用外壳，支持离线打开。
// 以后修改了 app.js / styles.css 等资源时，请把 CACHE_NAME 的版本号加一。
const CACHE_NAME = 'pocket-ledger-v4';
const BASE = self.location.href.replace(/\/[^/]*$/, '/');
const INDEX_URL = new URL('index.html', BASE).href;
const APP_SHELL = [
  BASE,
  INDEX_URL,
  new URL('styles.css', BASE).href,
  new URL('app.js', BASE).href,
  new URL('ledger-core.js', BASE).href,
  new URL('manifest.webmanifest', BASE).href,
  new URL('icons/icon.svg', BASE).href,
  new URL('icons/icon-192.png', BASE).href,
  new URL('icons/icon-512.png', BASE).href,
  new URL('icons/icon-maskable-512.png', BASE).href,
  new URL('icons/apple-touch-icon.png', BASE).href,
  new URL('assets/bg-dream-view-landscape.jpg', BASE).href,
  new URL('assets/bg-dream-view-portrait.jpg', BASE).href,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：优先联网，断网时回退到缓存中的应用页面
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(INDEX_URL, copy));
          }
          return response;
        })
        .catch(() => caches.match(INDEX_URL, { ignoreSearch: true })),
    );
    return;
  }

  // 静态资源：先用缓存，同时后台更新
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
