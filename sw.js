// Offline support: cache the app shell and map data, serve from cache, refresh in the background.
// Bump CACHE when files change so returning players get the new version.

const CACHE = 'carte-blanche-v2';
const FILES = [
  './',
  'index.html',
  'css/style.css',
  'js/main.js',
  'js/map.js',
  'js/game.js',
  'js/geo.js',
  'js/projection.js',
  'js/progress.js',
  'js/challenges.js',
  'data/world.json',
  'data/us-states.json',
  'data/fr-departements.json',
  'data/themes.json',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      const network = fetch(event.request)
        .then((res) => {
          if (res.ok) cache.put(event.request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached ?? network;
    }),
  );
});
