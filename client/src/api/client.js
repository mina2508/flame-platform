import axios from 'axios';

// In production (deployed), set VITE_API_BASE_URL to the server origin, e.g.
//   https://flame-api.onrender.com
// Locally it falls back to '' so the Vite dev proxy handles '/api' and '/uploads'.
export const API_ORIGIN = import.meta.env.VITE_API_BASE_URL || '';
export const api = axios.create({ baseURL: `${API_ORIGIN}/api` });

// Build an absolute URL for uploaded files (PDFs, images).
export const fileUrl = (path) => (path ? `${API_ORIGIN}${path}` : path);

// ──────────────────────────────────────────────────────────────
// Global loading tracker.
// Every request increments an in-flight counter; the counter drives
// a top progress bar + subtle overlay (see GlobalLoader) across the
// whole app, so no page needs its own loading boilerplate.
// ──────────────────────────────────────────────────────────────
let inFlight = 0;
const listeners = new Set();

function emit() {
  const active = inFlight > 0;
  listeners.forEach((fn) => fn(active, inFlight));
}

export function onLoadingChange(fn) {
  listeners.add(fn);
  // push current state immediately
  fn(inFlight > 0, inFlight);
  return () => listeners.delete(fn);
}

function start() { inFlight += 1; emit(); }
function done() { inFlight = Math.max(0, inFlight - 1); emit(); }

// attach token + start loading
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('flame_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  if (!config.__noLoader) start();
  config.__counted = !config.__noLoader;
  return config;
}, (error) => {
  return Promise.reject(error);
});

api.interceptors.response.use((response) => {
  if (response.config?.__counted) done();
  // Broadcast a "data changed" signal after any successful write so that
  // mounted list screens can refetch (fixes stale lists after a delete/edit
  // performed on a different screen, e.g. an entity detail page).
  const m = (response.config?.method || 'get').toLowerCase();
  if (m !== 'get' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('flame-data-changed', { detail: { url: response.config?.url, method: m } }));
  }
  return response;
}, (error) => {
  if (error.config?.__counted) done();
  return Promise.reject(error);
});

// Explicitly broadcast a "data changed" signal. The response interceptor above
// already fires this automatically after any successful write, but callers can
// use this to signal a change from code paths that want to re-fetch open lists
// or hubs in place (e.g. after creating a student) without a full page reload.
export function emitDataChanged(detail = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('flame-data-changed', { detail }));
}

// Subscribe to the "data changed" signal. Returns an unsubscribe fn.
// Usage in a list component:
//   useEffect(() => onDataChanged(() => reload()), []);
export function onDataChanged(fn) {
  if (typeof window === 'undefined') return () => {};
  const h = (e) => fn(e.detail);
  window.addEventListener('flame-data-changed', h);
  return () => window.removeEventListener('flame-data-changed', h);
}

// ──────────────────────────────────────────────────────────────
// Lightweight GET cache with in-flight dedup.
// Use `cachedGet(url, { ttl })` for reference lists that rarely change
// (schools, countries, people, log-types). Returns the parsed data.
// Any POST/PUT/PATCH/DELETE automatically clears the cache so the next
// read is fresh. This removes the dozens of redundant list refetches
// that happen as the user moves between admin sections.
// ──────────────────────────────────────────────────────────────
const _cache = new Map();   // key -> { at, data }
const _inflight = new Map(); // key -> Promise

export function clearApiCache() { _cache.clear(); _inflight.clear(); }

export async function cachedGet(url, { ttl = 30000, params } = {}) {
  const key = url + (params ? '?' + new URLSearchParams(params).toString() : '');
  const hit = _cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  if (_inflight.has(key)) return _inflight.get(key);
  const p = api.get(url, { params })
    .then((r) => { _cache.set(key, { at: Date.now(), data: r.data }); _inflight.delete(key); return r.data; })
    .catch((e) => { _inflight.delete(key); throw e; });
  _inflight.set(key, p);
  return p;
}

// Invalidate the cache on any write so lists stay correct after edits.
api.interceptors.request.use((config) => {
  const m = (config.method || 'get').toLowerCase();
  if (m !== 'get') clearApiCache();
  return config;
});

// Invalidate the reference-data cache on every data-changed signal
// (Requirement 17.3). The request interceptor above only clears on writes that
// go through this client; an explicit `emitDataChanged()` (e.g. after an inline
// Add-Student) would otherwise leave cached reference lists (countries, levels,
// schools, …) stale. Clearing here guarantees the next cachedGet re-fetches.
onDataChanged(() => { clearApiCache(); });

// ──────────────────────────────────────────────────────────────
// Global-search result cache (requirements §15.3).
// GlobalSearch caches `/search` responses per query so repeated keystrokes
// don't refetch. A newly created school (or any write) must be visible on the
// next search, so the cache is invalidated on every data-changed event. This
// prevents stale results (e.g. a just-created school missing) across creates.
// ──────────────────────────────────────────────────────────────
const _searchCache = new Map(); // key (normalized query) -> groups

// Invalidate all cached search results so subsequent searches hit the API.
export function invalidateSearchCache() { _searchCache.clear(); }

// Fetch search results for a term, serving from cache when available.
export async function searchQuery(term, { ttl = 30000 } = {}) {
  const key = (term || '').trim().toLowerCase();
  const hit = _searchCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.groups;
  const r = await api.get('/search', { params: { q: term }, __noLoader: true });
  const groups = r.data?.groups || [];
  _searchCache.set(key, { at: Date.now(), groups });
  return groups;
}

// Clear stale search results after any successful write (create/update/delete),
// so the next search reflects the latest data instead of a cached snapshot.
onDataChanged(() => { invalidateSearchCache(); });
