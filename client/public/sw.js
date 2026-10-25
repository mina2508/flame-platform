/* FLAME service worker (requirements §10 — installable + offline shell).
 * Strategy:
 *   - Navigations: network-first, fall back to cached shell when offline so
 *     the SPA still boots (and offline forms work from IndexedDB).
 *   - Static assets (same-origin GET, hashed by Vite): stale-while-revalidate.
 *   - API requests (/api/*): always network; never cached (writes go through
 *     the app's IndexedDB offline queue instead).
 */
const CACHE = 'flame-shell-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never cache API or cross-origin API calls.
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/uploads')) return;
  if (url.origin !== self.location.origin) return;

  // Navigations → network-first with shell fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/index.html').then((r) => r || caches.match('/')))
    );
    return;
  }

  // Static assets → stale-while-revalidate.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
