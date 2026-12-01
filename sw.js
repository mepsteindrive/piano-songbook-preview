const CACHE_NAME = 'piano-songbook-v4';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './pdf-viewer.mjs'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch('./vendor/pdfjs/assets.json', { cache: 'reload' });
    if (!response.ok) throw new Error('PDF.js asset list could not be loaded.');
    const pdfAssets = await response.json();
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll([...ASSETS, ...pdfAssets]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  // Network-first for HTML to pick up updates faster
  if (event.request.mode === 'navigate' || event.request.destination === 'document') {
    event.respondWith(
      fetch(event.request).then(response => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        return response;
      }).catch(() => caches.match(event.request))
    );
    return;
  }

  // Cache-first for other assets
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
