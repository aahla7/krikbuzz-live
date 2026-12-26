// Offline support: keeps the app page and the last scoreboard so fans still see a score with no connection.
const CACHE = 'krikbuzz-v1';
const APP_FILES = ['/', '/index.html', '/pitch.jpg', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/ws')) return; // WebSockets are not cached

  const isScoreboard = url.pathname.endsWith('/scoreboard');
  const isApi = url.pathname.startsWith('/api/');
  if (isApi && !isScoreboard) return; // other API data is always live

  // Try the network first, and keep a copy. If the network fails, use the copy.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
