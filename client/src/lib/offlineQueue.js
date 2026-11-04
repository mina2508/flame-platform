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
  await new Promise((resolve) => { const r = tx(db, 'readwrite').put(item); r.onsuccess = resolve; r.onerror = resolve; });
  db.close();
}

// Flush the queue. Returns { sent, failed, remaining }.
let flushing = false;
export async function flush() {
  if (flushing || !navigator.onLine) return { sent: 0, failed: 0, remaining: await count() };
  flushing = true;
  let sent = 0, failed = 0;
  try {
    const items = await list();
    for (const item of items) {
      try {
        const res = await fetch(`${API_BASE}${item.endpoint || '/forms'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(item.token ? { Authorization: `Bearer ${item.token}` } : {}) },
          body: JSON.stringify(item.payload),
        });
        // 409 is a terminal state — drop it so it doesn't retry forever.
        // For forms that's "already_logged"; for attendance it's "already submitted".
        if (res.ok || res.status === 409) { await removeItem(item.id); sent++; }
        else { await bump(item); failed++; }
      } catch {
        await bump(item); failed++;
      }
    }
  } finally {
    flushing = false;
    notify();
  }
  return { sent, failed, remaining: await count() };
}

// Simple pub/sub so the badge updates when the queue changes.
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() { count().then((n) => listeners.forEach((fn) => fn(n))).catch(() => {}); }

// Auto-flush when connectivity returns.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { flush(); });
}
