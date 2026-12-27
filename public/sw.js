const CACHE_NAME = 'retro-station-v22';
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './unrar.wasm',
  './melonds/pilas-melonds-core.js',
  './melonds/pilas-melonds-core.wasm',
  './melonds/audio-worklet.js',
  'https://cdn.emulatorjs.org/stable/data/loader.js',
  'https://cdn.emulatorjs.org/stable/data/emulator.min.js',
  'https://cdn.emulatorjs.org/stable/data/emulator.min.css'
];

function withIsolationHeaders(res, userAgent) {
  if (!res || res.status !== 200 || res.type === 'opaque') return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  const isAppleWebKitOnly =
    typeof userAgent === 'string' &&
    /Safari\//.test(userAgent) &&
    !/Chrome\/|Chromium\/|CriOS\/|Edg\//.test(userAgent);
  headers.set('Cross-Origin-Embedder-Policy', isAppleWebKitOnly ? 'require-corp' : 'credentialless');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_ASSETS.map((url) =>
            fetch(url, { mode: url.startsWith('http') ? 'cors' : 'same-origin', cache: 'reload' })
              .then((res) => (res && res.ok && res.status === 200 ? cache.put(url, res) : null))
              .catch(() => {})
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.map((k) => (k !== CACHE_NAME ? caches.delete(k) : null)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);

  // Never intercept Vite dev server or hot-reload requests
  if (
    reqUrl.port === '5173' ||
    reqUrl.pathname.startsWith('/@') ||
    reqUrl.pathname.startsWith('/src/') ||
    reqUrl.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Never intercept authenticated, range, Cloud Sync, Google OAuth/Drive, or GitHub API requests
  if (
    event.request.headers.has('authorization') ||
    event.request.headers.has('range') ||
    reqUrl.pathname.startsWith('/api/') ||
    reqUrl.hostname.includes('workers.dev') ||
    reqUrl.hostname.includes('googleapis.com') ||
    reqUrl.hostname.includes('accounts.google.com') ||
    reqUrl.hostname.includes('oauth2.googleapis.com') ||
    reqUrl.hostname.includes('api.github.com')
  ) {
    return;
  }

  // 1. Navigation requests (HTML pages): NETWORK-FIRST strategy
  if (event.request.mode === 'navigate') {
    const ua = (self.navigator && self.navigator.userAgent) || '';
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((networkRes) => {
          if (networkRes && networkRes.ok && networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return withIsolationHeaders(networkRes, ua);
        })
        .catch(() => {
          return caches
            .match('./index.html')
            .then((cached) => cached || caches.match('./'))
            .then((fallback) =>
              fallback
                ? withIsolationHeaders(fallback, ua)
                : new Response('Offline', { status: 503, statusText: 'Offline' })
            );
        })
    );
    return;
  }

  // 2a. Cross-origin requests (EmulatorJS CDN cores & runtime assets):
  // Runtime-cache cores on successful load so offline play works on the go
  if (reqUrl.origin !== self.location.origin) {
    if (reqUrl.hostname.includes('emulatorjs.org')) {
      event.respondWith(
        caches.match(event.request, { ignoreVary: true }).then((cached) => {
          if (cached) return cached;
          return fetch(event.request)
            .then((networkRes) => {
              if (networkRes && networkRes.ok && networkRes.status === 200) {
                const clone = networkRes.clone();
                caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
              }
              return networkRes;
            })
            .catch(() => cached || new Response('Offline', { status: 503, statusText: 'Offline' }));
        })
      );
      return;
    }

    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((networkRes) => {
          if (networkRes && networkRes.ok && networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkRes;
        })
        .catch(() =>
          caches
            .match(event.request, { ignoreVary: true })
            .then((cached) => cached || new Response('Offline', { status: 503, statusText: 'Offline' }))
        )
    );
    return;
  }

  // 2b. Local static assets: Cache-First / Stale-While-Revalidate strategy
  event.respondWith(
    caches.match(event.request, { ignoreVary: true }).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((networkRes) => {
          if (
            networkRes &&
            networkRes.ok &&
            networkRes.status === 200 &&
            (networkRes.type === 'basic' || networkRes.type === 'cors')
          ) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkRes;
        })
        .catch(() => new Response('Offline', { status: 503, statusText: 'Offline' }));

      return cached || fetchPromise;
    })
  );
});
