const CACHE_VERSION = 'e-brm-analisis-v1.0.0';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icons/favicon.svg',
  './css/tokens.css',
  './css/layout.css',
  './css/table.css',
  './css/print-a4.css',
  './js/config.js',
  './js/app.js',
  './js/core/admin-lock.js',
  './js/core/iframe-bridge.js',
  './js/core/grading.js',
  './js/core/student-identity.js',
  './js/services/firebase.js',
  './js/services/gas-client.js',
  './js/services/sync-engine.js',
  './js/ui/print-report.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('e-brm-analisis-') && key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

function isNetworkFirstRequest(request, url) {
  if (request.mode === 'navigate') return true;
  const path = url.pathname;
  return (
    path.endsWith('/') ||
    path.endsWith('.html') ||
    path.endsWith('/config.js') ||
    path.endsWith('.webmanifest') ||
    path.endsWith('.json')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-First untuk HTML & konfigurasi
  if (isNetworkFirstRequest(request, url)) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  // Cache-First untuk aset statik (CSS, JS modul, ikon)
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
        }
        return res;
      });
    })
  );
});
