const CACHE_NAME = 'trendpulse-shell-v2';
const APP_SHELL_URLS = [
  '/',
  '/manifest.json',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

const OFFLINE_HTML = `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>TrendPulse Chat — Offline</title>
  <style>
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #0A0F16; color: #F1F5F9; font-family: system-ui, -apple-system, sans-serif;
      padding: 24px; box-sizing: border-box; text-align: center;
    }
    .card {
      max-width: 380px; border: 1px solid #223041; background: #101720; border-radius: 16px; padding: 28px;
    }
    h1 { margin: 0 0 8px; font-size: 24px; color: #fff; }
    h1 span { color: #34D399; }
    p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #94A3B8; }
    button {
      background: #10B981; color: #05080D; border: 0; border-radius: 8px; padding: 10px 18px;
      font-weight: 700; font-size: 13px; cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>TrendPulse <span>Chat</span></h1>
    <p>You appear to be offline. Reconnect to run live trends or Gemini prompts, or reload to open cached chats.</p>
    <button onclick="location.reload()">Try Again</button>
  </div>
</body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(APP_SHELL_URLS.map((url) => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never cache dynamic API responses or Vite dev module URLs
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/__vite') ||
    url.searchParams.has('v') ||
    url.searchParams.has('t') ||
    url.searchParams.has('import')
  ) {
    return;
  }
  if (url.origin !== self.location.origin) {
    // Allow Google Fonts caching for crisp offline typography
    if (
      url.hostname === 'fonts.googleapis.com' ||
      url.hostname === 'fonts.gstatic.com'
    ) {
      event.respondWith(
        caches.match(request).then(
          (cached) =>
            cached ||
            fetch(request)
              .then((resp) => {
                if (resp && (resp.ok || resp.type === 'opaque')) {
                  const clone = resp.clone();
                  caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
                }
                return resp;
              })
              .catch(() => cached || Response.error())
        )
      );
    }
    return;
  }

  // Navigation requests: network-first, fall back to cached app shell or offline page
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp && resp.ok) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', clone));
          }
          return resp;
        })
        .catch(() =>
          caches.match('/').then(
            (cached) =>
              cached ||
              new Response(OFFLINE_HTML, {
                status: 200,
                headers: { 'Content-Type': 'text/html; charset=utf-8' },
              })
          )
        )
    );
    return;
  }

  // Static same-origin assets: stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((resp) => {
          if (resp && resp.ok && resp.type === 'basic') {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return resp;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
