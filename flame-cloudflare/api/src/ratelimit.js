// Fixed-window rate limiting backed by D1 (table RateLimit). Used on sign-in,
// password reset and the public application form (security audit 2026-12-12).
import { one, run } from './db.js';

// Counts one hit for `key`; returns true while the count is within `limit` for
// the current `windowSec` window. Fails open if the table is unavailable so a
// database hiccup never locks everyone out.
export async function hit(env, key, limit, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  const expired = now - windowSec;
  try {
    const row = await one(env.DB,
      `INSERT INTO RateLimit (key, count, windowStart) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN windowStart <= ?3 THEN 1 ELSE count + 1 END,
         windowStart = CASE WHEN windowStart <= ?3 THEN ?2 ELSE windowStart END
       RETURNING count`, [key, now, expired]);
    return (row?.count || 1) <= limit;
  } catch { return true; }
}

export async function clear(env, key) {
  try { await run(env.DB, 'DELETE FROM RateLimit WHERE key = ?', [key]); } catch { /* ignore */ }
}

export const clientIp = (c) => c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
export const TOO_MANY = { error: 'Too many attempts — please wait a few minutes and try again.' };

// 429 with a Retry-After header (seconds). `windowSec` is the limiter window,
// an upper bound on how long the caller has to wait.
export function tooMany(c, windowSec) {
  c.header('Retry-After', String(windowSec));
  return c.json(TOO_MANY, 429);
}
