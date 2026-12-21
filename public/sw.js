const VERSION = 'tablo-v3';
const STATIC_CACHE = `${VERSION}-static`;
const PRECACHE = [
  '/style.css',
  '/shell.css',
  '/core.js',
  '/client.js',
  '/staff.js',
  '/admin.js',
  '/vendor/supabase.js',
  '/manifest.json',
  '/icons/favicon.ico',
  '/icons/icon-96.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];
const CODE_PATTERN = /^\/(style\.css|shell\.css|core\.js|client\.js|staff\.js|admin\.js|manifest\.json)$/;
const ASSET_PATTERN = /^\/(favicon\.ico|vendor\/supabase\.js|icons\/[A-Za-z0-9._-]+\.(png|ico|svg))$/;
const OFFLINE_PAGE =
  '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Hors ligne - Tablo</title></head><body><h1>Vous êtes hors ligne</h1><p>Reconnectez-vous à Internet, puis rechargez la page.</p></body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== STATIC_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function cacheable(response) {
  return response && response.ok && response.status === 200 && response.type === 'basic';
}

async function networkFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
    ]);
    if (cacheable(response)) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return fetch(request);
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (cacheable(response)) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || (await refresh) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(
        () => new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
      )
    );
    return;
  }

  if (CODE_PATTERN.test(url.pathname)) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (ASSET_PATTERN.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
