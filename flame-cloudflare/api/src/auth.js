// JWT (HS256) sign/verify using Web Crypto — no Node 'jsonwebtoken' needed.
// Mirrors the old server's payload: { id, roles, name }, 7-day expiry.
// Also provides requireAuth / requireRole middleware for Hono.

function b64url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (const byte of arr) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlToBytes(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const enc = new TextEncoder();

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw', enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign', 'verify'],
  );
}

export async function signJwt(payload, secret, expiresInSec = 7 * 24 * 3600) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSec };
  const h = b64url(enc.encode(JSON.stringify(header)));
  const p = b64url(enc.encode(JSON.stringify(body)));
  const data = `${h}.${p}`;
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return `${data}.${b64url(sig)}`;
}

export async function verifyJwt(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('bad token');
  const data = `${parts[0]}.${parts[1]}`;
  const key = await hmacKey(secret);
  const ok = await crypto.subtle.verify('HMAC', key, b64urlToBytes(parts[2]), enc.encode(data));
  if (!ok) throw new Error('bad signature');
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) throw new Error('expired');
  return payload;
}

// Hono middleware: require a valid Bearer token; sets c.set('user', payload).
export function requireAuth() {
  return async (c, next) => {
    // The global /api/* middleware already verified the token and loaded the
    // user's CURRENT roles from the database — keep that user.
    if (c.get('user')) return next();
    const header = c.req.header('authorization');
    if (!header?.startsWith('Bearer ')) return c.json({ error: 'Not authenticated' }, 401);
    if (!c.env.JWT_SECRET) return c.json({ error: 'Server misconfigured' }, 500);
    let user;
    try { user = await verifyJwt(header.slice(7), c.env.JWT_SECRET); }
    catch { return c.json({ error: 'Invalid token' }, 401); }
    c.set('user', user);
    // Errors thrown by the route itself are not "invalid token" errors.
    return next();
  };
}

// Hono middleware: require ANY of the given roles.
export function requireRole(...allowed) {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Not authenticated' }, 401);
    const roles = Array.isArray(user.roles) ? user.roles
      : String(user.role || '').split(',').map(r => r.trim()).filter(Boolean);
    if (!roles.some(r => allowed.includes(r))) return c.json({ error: 'Forbidden' }, 403);
    await next();
  };
}
