// Password hashing/verification for Cloudflare Workers.
//
// Root cause of intermittent login 503s: bcryptjs is a pure-JS, synchronous,
// CPU-heavy hash. Running bcrypt.compareSync on every login blew the Workers
// CPU budget and intermittently tripped Cloudflare's HTML 503.
//
// Fix: use native Web Crypto PBKDF2 (crypto.subtle) which is cheap and runs
// off the main CPU budget. We keep bcryptjs ONLY as a legacy fallback so that
// existing accounts (incl. admin@flame.org) keep working. On a successful
// legacy (bcrypt) login we transparently re-hash to PBKDF2 (lazy migration).
import bcrypt from 'bcryptjs';

const PBKDF2_PREFIX = 'pbkdf2$';
const ITERATIONS = 100000;
const SALT_BYTES = 16;
const HASH_BYTES = 32; // 256-bit derived key (SHA-256)

const enc = new TextEncoder();

function toB64(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}
function fromB64(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

// Constant-time comparison of two Uint8Arrays.
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function pbkdf2Derive(password, salt, iterations, length) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial, length * 8
  );
  return new Uint8Array(bits);
}

// Hash a password → PBKDF2 string: pbkdf2$<iterations>$<saltB64>$<hashB64>
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await pbkdf2Derive(password, salt, ITERATIONS, HASH_BYTES);
  return `${PBKDF2_PREFIX}${ITERATIONS}$${toB64(salt)}$${toB64(hash)}`;
}

export function isPbkdf2(stored) {
  return typeof stored === 'string' && stored.startsWith(PBKDF2_PREFIX);
}

// Verify a password against a stored hash (auto-detects scheme).
// Returns { ok: boolean, legacy: boolean } where legacy=true means the stored
// hash was bcrypt and the caller should lazily re-hash to PBKDF2 on success.
export async function verifyPassword(password, stored) {
  if (!stored) return { ok: false, legacy: false };
  if (isPbkdf2(stored)) {
    const parts = stored.split('$'); // ['pbkdf2', '<iter>', '<salt>', '<hash>']
    if (parts.length !== 4) return { ok: false, legacy: false };
    const iterations = parseInt(parts[1], 10) || ITERATIONS;
    const salt = fromB64(parts[2]);
    const expected = fromB64(parts[3]);
    const actual = await pbkdf2Derive(password, salt, iterations, expected.length);
    return { ok: timingSafeEqual(actual, expected), legacy: false };
  }
  // Legacy bcrypt verification (CPU-heavy but only for not-yet-migrated users).
  try {
    return { ok: bcrypt.compareSync(password, stored), legacy: true };
  } catch {
    return { ok: false, legacy: true };
  }
}
