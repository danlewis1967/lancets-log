/* Lancet's Log - service worker
   A "service worker" is a small helper script the browser keeps in the background.
   Ours saves a copy of every app file on the device the first time it is opened,
   so the app then works with no internet at all.

   IMPORTANT: when you change any app file, change CACHE_VERSION below too,
   so phones know to fetch the new copy. */

const CACHE_VERSION = 'lancets-log-v31-alpha';

const APP_FILES = [
  './',
  './index.html',
  './styles.css',
  './designed-by-claude.js',
  './designed-by-claude.css',
  './lancets-log-look.css',
  './fonts/atkinson-hyperlegible-latin-400-normal.woff2',
  './fonts/atkinson-hyperlegible-latin-700-normal.woff2',
  './app.js',
  './manifest.json',
  './vendor/chart.umd.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

/* Cloudflare redirects /index.html to /. A browser will not show a saved copy that came via a redirect, so make a plain one. */
const plain=r=>r&&r.redirected?new Response(r.body,{status:r.status,statusText:r.statusText,headers:r.headers}):r;
// Install: save all the app files.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_FILES)).then(() => self.skipWaiting())
  );
});

// Activate: throw away copies left over from older versions.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Fetch: use the saved copy first (fast and offline-proof), fall back to the internet.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch other websites

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return plain(cached);
      return fetch(req).catch(() => {
        // Offline and not saved: show the main page for page visits.
        if (req.mode === 'navigate') return caches.match('./index.html').then(plain);
        return new Response('', { status: 504, statusText: 'Offline' });
      });
    })
  );
});
