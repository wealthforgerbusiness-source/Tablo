const VERSION = 'tablo-v18';
const STATIC_CACHE = `${VERSION}-static`;
const NETWORK_TIMEOUT_MS = 4000;

const PRECACHE = [
  '/app.html',
  '/offline.js',
  '/vendor/supabase.js',
  '/style.css',
  '/shell.css',
  '/red.css',
  '/menu.css',
  '/home.css',
  '/core.js',
  '/client.js',
  '/home.js',
  '/staff.js',
  '/admin.js',
  '/manifest.json',
  '/icons/favicon.ico',
  '/icons/icon-96.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

const CODE_PATTERN = /^\/(style\.css|shell\.css|red\.css|menu\.css|home\.css|core\.js|client\.js|home\.js|staff\.js|admin\.js|offline\.js|manifest\.json)$/;
const ASSET_PATTERN = /^\/(favicon\.ico|vendor\/supabase\.js|icons\/[A-Za-z0-9._-]+\.(png|ico|svg))$/;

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
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== STATIC_CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

function cacheable(response) {
  return Boolean(response && response.ok && response.status === 200 && response.type === 'basic');
}

function safeCachePut(cache, request, response) {
  if (!cacheable(response)) return;
  cache.put(request, response.clone()).catch(() => {});
}

async function networkFirst(request, key = request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = (await cache.match(key)) || (await cache.match(key, { ignoreSearch: true }));
  const controller = cached && typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS) : null;

  try {
    const response = controller ? await fetch(request, { signal: controller.signal }) : await fetch(request);
    if (cached && response.status >= 500) return cached;
    safeCachePut(cache, key, response);
    return response;
  } catch (error) {
    return cached || Response.error();
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      safeCachePut(cache, request, response);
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
  if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  if (request.mode === 'navigate') {
    if (url.pathname === '/app.html') event.respondWith(networkFirst(request, '/app.html'));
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
  if (!event || !event.source) return;
  if (event.source.url) {
    try {
      if (new URL(event.source.url).origin !== self.location.origin) return;
    } catch (_) {
      return;
    }
  }
  if (event.data === 'skip-waiting') {
    self.skipWaiting();
  }
});
