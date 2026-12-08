/* FLAME service worker (requirements §10 — installable + offline shell).
 * Strategy:
 *   - Navigations / HTML: NETWORK-ONLY (never serve a cached index.html, so a
 *     new Vercel deploy is picked up immediately). Falls back to the cached
 *     shell ONLY when the network is unavailable (offline).
 *   - Static assets (same-origin GET, hashed by Vite): stale-while-revalidate.
 *     Hashed filenames change per build, so this is always safe.
 *   - API requests (/api/*): always network; never cached (writes go through
 *     the app's IndexedDB offline queue instead).
 *
 * IMPORTANT: bump CACHE whenever caching behaviour changes so activate() purges
 * every older cache and stale shells can never pin an old bundle.
 */
const CACHE = 'flame-shell-v4';
const SHELL = ['/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never cache API or cross-origin calls.
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/uploads')) return;
  if (url.origin !== self.location.origin) return;

  // Navigations + any HTML → NETWORK-ONLY (fall back to cache only when offline).
  const isHtml = request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');
  if (isHtml) {
    event.respondWith(
      fetch(request).catch(() => caches.match(request).then((r) => r || caches.match('/')))
    );
    return;
  }

  // Static (hashed) assets → stale-while-revalidate.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((res) => {
        // Only cache real assets: a missing old chunk must not be stored as the
        // SPA's index.html (that pins a broken module until the cache is purged).
        if (res && res.status === 200 && !(res.headers.get('content-type') || '').includes('text/html')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
