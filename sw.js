// Offline support: cache the app shell and map data, serve from cache, refresh in the background.
// Bump CACHE when files change so returning players get the new version.

const CACHE = 'carte-blanche-v14';
/** Street photos the player saved (js/offline.js): never deleted by an update. */
const PHOTO_CACHE = 'carte-blanche-photos';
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
  'js/effects.js',
  'js/sound.js',
  'js/street.js',
  'js/offline.js',
  'js/config.js',
  'data/world.json',
  'data/us-states.json',
  'data/fr-departements.json',
  'data/themes.json',
  'data/themes-more.json',
  'data/street-photos.json',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  // 'reload' skips the browser's HTTP cache (GitHub Pages allows 10 minutes), so a new version
  // never gets filled with the previous version's files.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PHOTO_CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      // 'no-cache' asks the server whether the file changed instead of trusting the HTTP cache.
      const network = fetch(new Request(event.request.url, { cache: 'no-cache' }))
        .then((res) => {
          if (res.ok) cache.put(event.request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached ?? network;
    }),
  );
});
