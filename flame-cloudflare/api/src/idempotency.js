// Idempotency keys for writes (API reliability audit 2026-12-12).
//
// The web app sends an `Idempotency-Key` header with every POST/PUT/PATCH/
// DELETE (one key per user action; the same key on a retry). The first request
// with a key claims it in table IdempotencyKey and runs normally; its response
// is stored. A repeat with the same key (a retry after a lost response, the
// offline queue re-sending, a double click) gets the stored response back
// instead of doing the work twice. While the first one is still running, a
// repeat gets 409 + Retry-After.
//
// Keys are scoped per user, kept 24 h (cleaned by the nightly job), and only
// final answers are stored: 5xx / 401 / 408 / 429 release the key so a retry
// really retries. If the table is missing the request just runs (fail open).
import { one } from './db.js';
import { clientIp } from './ratelimit.js';

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
const MAX_BODY = 256 * 1024; // larger responses are replayed as status only
const RELEASE = (status) => status >= 500 || status === 401 || status === 408 || status === 429;
export const IDEMPOTENCY_TTL_MS = 24 * 3600 * 1000;

export function idempotency() {
  return async (c, next) => {
    const raw = c.req.header('idempotency-key');
    if (!raw || !WRITE.has(c.req.method)) return next();
    // Never store sign-in / password answers (they carry tokens).
    if (new URL(c.req.url).pathname.startsWith('/api/auth/')) return next();
    if (!KEY_RE.test(raw)) return c.json({ error: 'Invalid Idempotency-Key header' }, 400);
    const owner = c.get('user')?.id || `ip:${clientIp(c)}`;
    const key = `${owner}:${raw}`;
    const method = c.req.method;
    const path = new URL(c.req.url).pathname;
    const db = c.env.DB;

    let claimed = false;
    try {
      const r = await db.prepare('INSERT OR IGNORE INTO IdempotencyKey (key, method, path, createdAt) VALUES (?, ?, ?, ?)')
        .bind(key, method, path, Date.now()).run();
      claimed = (r?.meta?.changes || 0) === 1;
    } catch { return next(); } // table not there yet: behave as before

    if (!claimed) {
      const row = await one(db, 'SELECT method, path, status, body, contentType, createdAt FROM IdempotencyKey WHERE key = ?', [key]);
      if (!row) return next(); // released between the two statements
      if (row.method !== method || row.path !== path) {
        return c.json({ error: 'This Idempotency-Key was already used for a different request.' }, 422);
      }
      if (row.status == null) {
        // Still running (or the worker died mid-request: free it after 2 min).
        if (Date.now() - Number(row.createdAt) > 120000) {
          await db.prepare('DELETE FROM IdempotencyKey WHERE key = ? AND status IS NULL').bind(key).run();
        }
        c.header('Retry-After', '2');
        return c.json({ error: 'This request is already being processed.' }, 409);
      }
      const headers = { 'Idempotent-Replayed': 'true' };
      if (row.contentType) headers['Content-Type'] = row.contentType;
      return new Response(row.status === 204 ? null : (row.body ?? null), { status: row.status, headers });
    }

    try {
      await next();
    } catch (e) {
      await db.prepare('DELETE FROM IdempotencyKey WHERE key = ?').bind(key).run().catch(() => {});
      throw e;
    }
    const res = c.res;
    try {
      if (!res || RELEASE(res.status)) {
        await db.prepare('DELETE FROM IdempotencyKey WHERE key = ?').bind(key).run();
      } else {
        let body = null;
        if (res.status !== 204) {
          const text = await res.clone().text();
          body = text.length <= MAX_BODY ? text : null;
        }
        await db.prepare('UPDATE IdempotencyKey SET status = ?, body = ?, contentType = ? WHERE key = ?')
          .bind(res.status, body, res.headers.get('content-type'), key).run();
      }
    } catch (e) {
      console.error(JSON.stringify({ msg: 'idempotency store failed', path, error: String(e?.message || e) }));
    }
  };
}
