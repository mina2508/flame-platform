import axios from 'axios';

// In production (deployed), set VITE_API_BASE_URL to the server origin, e.g.
//   https://flame-api.onrender.com
// Locally it falls back to '' so the Vite dev proxy handles '/api' and '/uploads'.
export const API_ORIGIN = import.meta.env?.VITE_API_BASE_URL || ''; // ?. so tests can import this file outside Vite
// 30 s timeout: a hung request used to keep the spinner up forever. Uploads
// get longer (see the request interceptor below).
export const api = axios.create({ baseURL: `${API_ORIGIN}/api`, timeout: 30000 });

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


// ──────────────────────────────────────────────────────────────
// Request reliability (API audit 2026-12-12)
//  • Every write gets an Idempotency-Key (kept on retries): the server applies
//    it once and replays its answer to a repeat.
//  • Identical writes already in flight (double click / double tap) share ONE
//    request instead of sending two.
//  • Automatic retries with exponential backoff + jitter:
//      reads  — network error, timeout, 502/503/504, 429 (Retry-After honoured), up to 2×
//      writes — only with an Idempotency-Key (safe): network error, timeout,
//               502/503/504, or "already being processed" (409), up to 2×
//  • `latest: 'name'` in a request's config cancels the previous still-running
//    request with the same name; the superseded one never resolves, so a slow
//    old response can't overwrite newer results (filters, pickers, reports).
//  • A 401 on an authenticated call (session ended / account disabled) signs
//    the user out with a message instead of failing every screen.
// ──────────────────────────────────────────────────────────────
const WRITE_METHODS = new Set(['post', 'put', 'patch', 'delete']);
const newKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
const isFormData = (d) => typeof FormData !== 'undefined' && d instanceof FormData;
const latestCtl = new Map(); // name -> AbortController

api.interceptors.request.use((config) => {
  const m = (config.method || 'get').toLowerCase();
  if (WRITE_METHODS.has(m) && !String(config.url || '').startsWith('/auth/')) {
    const h = config.headers;
    if (!(h.get ? h.get('Idempotency-Key') : h['Idempotency-Key'])) {
      if (h.set) h.set('Idempotency-Key', newKey()); else h['Idempotency-Key'] = newKey();
    }
  }
  if (isFormData(config.data) && (!config.timeout || config.timeout === 30000)) config.timeout = 120000;
  if (config.latest && !config.__retry) {
    latestCtl.get(config.latest)?.abort();
    const ctl = new AbortController();
    latestCtl.set(config.latest, ctl);
    config.signal = ctl.signal;
  }
  return config;
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function retryDelay(error, attempt) {
  const ra = Number(error?.response?.headers?.['retry-after']);
  if (Number.isFinite(ra) && ra > 0) return Math.min(ra * 1000, 10000);
  return Math.min(500 * 2 ** attempt, 4000) + Math.random() * 300; // 0.5s, 1s, … + jitter
}
function shouldRetry(error) {
  const cfg = error?.config;
  if (!cfg || cfg.__noRetry || axios.isCancel(error)) return false;
  const attempt = cfg.__retry || 0;
  if (attempt >= 2) return false;
  const m = (cfg.method || 'get').toLowerCase();
  const status = error.response?.status;
  const network = !error.response; // offline, DNS, CORS failure, timeout
  if (m === 'get' || m === 'head') return network || status === 429 || status === 502 || status === 503 || status === 504;
  const h = cfg.headers || {};
  const hasKey = !!(h.get ? h.get('Idempotency-Key') : h['Idempotency-Key']);
  if (!hasKey) return false;
  if (status === 409 && /already being processed/i.test(error.response?.data?.error || '')) return true;
  return network || status === 502 || status === 503 || status === 504;
}
function sessionEnded(error) {
  const cfg = error?.config;
  if (error?.response?.status !== 401 || !cfg) return false;
  const url = String(cfg.url || '');
  if (/^\/auth\/(login|me|change-password|forgot|reset)/.test(url)) return false;
  return !!localStorage.getItem('flame_token');
}

api.interceptors.response.use((response) => {
  const name = response.config?.latest;
  if (name && latestCtl.get(name)?.signal === response.config.signal) latestCtl.delete(name);
  return response;
}, async (error) => {
  // Superseded by a newer request with the same `latest` name: stay pending.
  if (axios.isCancel(error) && error.config?.latest) return new Promise(() => {});
  if (shouldRetry(error)) {
    const cfg = error.config;
    cfg.__retry = (cfg.__retry || 0) + 1;
    await sleep(retryDelay(error, cfg.__retry - 1));
    if (cfg.signal?.aborted) return new Promise(() => {});
    return api(cfg);
  }
  if (sessionEnded(error) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('flame-session-ended', { detail: { message: error.response?.data?.error } }));
  }
  return Promise.reject(error);
});

// Double-click protection: the same write (method + url + body) already on
// its way is shared instead of being sent again.
const inflightWrites = new Map();
for (const m of ['post', 'put', 'patch', 'delete']) {
  const orig = api[m].bind(api);
  api[m] = (url, ...args) => {
    const data = m === 'delete' ? args[0]?.data : args[0];
    if (isFormData(data)) return orig(url, ...args);
    let key;
    try { key = `${m} ${url} ${JSON.stringify(data ?? null)}`; } catch { return orig(url, ...args); }
    if (inflightWrites.has(key)) return inflightWrites.get(key);
    const p = orig(url, ...args).finally(() => inflightWrites.delete(key));
    inflightWrites.set(key, p);
    return p;
  };
}

// Human message for a failed request (network / timeout / server / 429).
export function requestErrorMessage(e, fallback = 'Something went wrong — please try again.') {
  if (e?.response?.data?.error) return e.response.data.error;
  if (e?.code === 'ECONNABORTED' || /timeout/i.test(e?.message || '')) return 'The server took too long to answer — please try again.';
  if (!e?.response) return typeof navigator !== 'undefined' && navigator.onLine === false ? 'You are offline — check your connection.' : 'Could not reach the server — please try again.';
  if (e.response.status === 429) return 'Too many requests — please wait a moment.';
  return fallback;
}
