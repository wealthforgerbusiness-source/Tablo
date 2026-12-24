const VERSION = 'tablo-v15';
const STATIC_CACHE = `${VERSION}-static`;
const NETWORK_TIMEOUT_MS = 4000;

const PRECACHE = [
  '/style.css',
  '/shell.css',
  '/red.css',
  '/menu.css',
  '/home.css',
  '/core.js',
  '/client.js',
  '/home.js',
  '/staff.js',
  '/caisse.js',
  '/admin.js',
  '/vendor/supabase.js',
  '/manifest.json',
  '/icons/favicon.ico',
  '/icons/icon-96.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

const CODE_PATTERN = /^\/(style\.css|shell\.css|red\.css|menu\.css|home\.css|core\.js|client\.js|home\.js|staff\.js|caisse\.js|admin\.js|manifest\.json)$/;
const ASSET_PATTERN = /^\/(favicon\.ico|vendor\/supabase\.js|icons\/[A-Za-z0-9._-]+\.(png|ico|svg))$/;
const OFFLINE_PAGE =
  '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Hors ligne - Tablo</title><style>body{font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center;color:#111;background:#fafafa}h1{font-size:1.25rem;margin:0 0 8px}p{color:#555;margin:0}</style></head><body><main><h1>Vous êtes hors ligne</h1><p>Reconnectez-vous à Internet, puis rechargez la page.</p></main></body></html>';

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

async function networkFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;

  try {
    if (controller) {
      timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
    }
    const fetchPromise = controller ? fetch(request, { signal: controller.signal }) : fetch(request);
    const response = await fetchPromise;
    safeCachePut(cache, request, response);
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return Response.error();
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
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(OFFLINE_PAGE, {
            status: 503,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store'
            }
          })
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
