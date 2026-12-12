// ─────────────────────────────────────────────────────────────────────────
// Offline queue (requirements §10 — PWA / offline). Morning Assembly and
// Classroom Visitation can be filled with no connection; submissions are
// stored in IndexedDB and flushed automatically when the device comes back
// online (or when flush() is called). These two forms are checklist-only and
// don't require photo uploads, so they queue cleanly.
//
// Each queued item: { id, form, payload, token, createdAt, tries }.
// ─────────────────────────────────────────────────────────────────────────

import { API_ORIGIN } from '../api/client.js';

const DB_NAME = 'flame-offline';
const STORE = 'queue';
const API_BASE = `${API_ORIGIN}/api`;

// Which forms are allowed to be queued offline.
export const OFFLINE_FORMS = ['morning_assembly', 'classroom_visitation'];

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

export async function enqueue(form, payload, token, endpoint = '/forms') {
  const db = await openDb();
  const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, form, payload, token, endpoint, createdAt: new Date().toISOString(), tries: 0 };
  await new Promise((resolve, reject) => {
    const r = tx(db, 'readwrite').put(item);
    r.onsuccess = resolve; r.onerror = () => reject(r.error);
  });
  db.close();
  notify();
  return item;
}

export async function list() {
  const db = await openDb();
  const items = await new Promise((resolve, reject) => {
    const r = tx(db, 'readonly').getAll();
    r.onsuccess = () => resolve(r.result || []); r.onerror = () => reject(r.error);
  });
  db.close();
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function count() {
  return (await list()).length;
}

async function removeItem(id) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const r = tx(db, 'readwrite').delete(id);
    r.onsuccess = resolve; r.onerror = () => reject(r.error);
  });
  db.close();
}

async function bump(item) {
  const db = await openDb();
  item.tries = (item.tries || 0) + 1;
  item.nextTryAt = Date.now() + backoffMs(item.tries);
  await new Promise((resolve) => { const r = tx(db, 'readwrite').put(item); r.onsuccess = resolve; r.onerror = resolve; });
  db.close();
}

// Flush the queue. Returns { sent, failed, dropped, remaining }.
//  • Each item is sent with its own id as Idempotency-Key, so an item whose
//    response was lost (sent, but the connection dropped) is not saved twice
//    when it is re-sent.
//  • Uses the CURRENT sign-in token (the stored one may have ended).
//  • Failed items back off (30 s, 1, 2, 4 … up to 30 min) instead of being
//    re-sent on every flush; a 4xx other than 408/429 can't succeed by
//    retrying, so the item is dropped and reported (onDropped listeners).
//  • 401 keeps the item until the user signs in again.
const MAX_TRIES = 12;
const backoffMs = (tries) => Math.min(30000 * 2 ** Math.max(0, tries - 1), 30 * 60000);
let flushing = false;
export async function flush({ force = false } = {}) {
  if (flushing || !navigator.onLine) return { sent: 0, failed: 0, dropped: 0, remaining: await count() };
  flushing = true;
  let sent = 0, failed = 0, dropped = 0;
  try {
    const items = await list();
    for (const item of items) {
      if (!force && item.nextTryAt && Date.now() < item.nextTryAt) continue;
      const token = localStorage.getItem('flame_token') || item.token;
      let res = null;
      try {
        res = await fetch(`${API_BASE}${item.endpoint || '/forms'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `offline-${item.id}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify(item.payload),
          signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined,
        });
      } catch { /* network error / timeout: retry later */ }
      // 409 is a terminal state — "already logged" (forms) / "already submitted"
      // (attendance) — unless it is "still being processed", which retries.
      let body = null;
      if (res && res.status === 409) { try { body = await res.clone().json(); } catch { /* not JSON */ } }
      const busy = res?.status === 409 && /already being processed/i.test(body?.error || '');
      if (res && (res.ok || (res.status === 409 && !busy))) { await removeItem(item.id); sent++; continue; }
      const permanent = res && res.status >= 400 && res.status < 500 && ![401, 408, 409, 429].includes(res.status);
      if (permanent || (item.tries || 0) + 1 >= MAX_TRIES) {
        let reason = '';
        try { reason = (await res?.json())?.error || ''; } catch { /* ignore */ }
        await removeItem(item.id); dropped++;
        droppedListeners.forEach((fn) => { try { fn({ item, status: res?.status || 0, reason }); } catch { /* ignore */ } });
        continue;
      }
      await bump(item); failed++;
    }
  } finally {
    flushing = false;
    notify();
  }
  return { sent, failed, dropped, remaining: await count() };
}

// Items given up on (validation error, no permission, too many tries).
const droppedListeners = new Set();
export function onDropped(fn) { droppedListeners.add(fn); return () => droppedListeners.delete(fn); }

// Simple pub/sub so the badge updates when the queue changes.
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() { count().then((n) => listeners.forEach((fn) => fn(n))).catch(() => {}); }

// Auto-flush when connectivity returns.
if (typeof window !== 'undefined') {
  // Coming back online is a good moment to try everything again now.
  window.addEventListener('online', () => { flush({ force: true }); });
}
