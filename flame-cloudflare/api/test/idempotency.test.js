// Idempotency middleware against the real schema (in-memory SQLite). A small
// request context stands in for Hono's; the middleware and DB are the real ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb } from './d1shim.js';
import { idempotency } from '../src/idempotency.js';

function ctx(env, { method = 'POST', path = '/api/things', key, user = { id: 'u1' } } = {}) {
  const headers = new Map(key ? [['idempotency-key', key]] : []);
  const out = { headers: new Headers() };
  const c = {
    env,
    req: { method, url: `https://api.test${path}`, header: (n) => headers.get(n.toLowerCase()) },
    get: (k) => (k === 'user' ? user : undefined),
    header: (k, v) => out.headers.set(k, v),
    json: (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...Object.fromEntries(out.headers) } }),
    res: null,
  };
  return c;
}
// Runs the middleware around a handler that counts its executions.
function runner(env) {
  let runs = 0;
  const mw = idempotency();
  const call = async (opts, handler = async (c) => { runs++; await new Promise((r) => setTimeout(r, 20)); return c.json({ id: `row-${runs}` }, 201); }) => {
    const c = ctx(env, opts);
    const early = await mw(c, async () => { c.res = await handler(c); });
    return early || c.res;
  };
  return { call, runs: () => runs };
}

test('same key twice: the work runs once and the stored answer is replayed', async () => {
  const env = { DB: makeDb() };
  const r = runner(env);
  const a = await r.call({ key: 'key-aaaaaaaa' });
  const b = await r.call({ key: 'key-aaaaaaaa' });
  assert.equal(r.runs(), 1);
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(b.headers.get('Idempotent-Replayed'), 'true');
  assert.deepEqual(await b.json(), { id: 'row-1' });
});

test('concurrent repeats: one runs, the other is told it is in progress', async () => {
  const env = { DB: makeDb() };
  const r = runner(env);
  const [a, b] = await Promise.all([r.call({ key: 'key-bbbbbbbb' }), r.call({ key: 'key-bbbbbbbb' })]);
  assert.equal(r.runs(), 1);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  const busy = a.status === 409 ? a : b;
  assert.equal(busy.headers.get('Retry-After'), '2');
});

test('server errors release the key so a retry really retries', async () => {
  const env = { DB: makeDb() };
  const r = runner(env);
  const fail = await r.call({ key: 'key-cccccccc' }, async (c) => c.json({ error: 'boom' }, 503));
  assert.equal(fail.status, 503);
  const ok = await r.call({ key: 'key-cccccccc' });
  assert.equal(ok.status, 201);
  assert.equal(r.runs(), 1);
});

test('keys are per user, and a key reused for another path is refused', async () => {
  const env = { DB: makeDb() };
  const r = runner(env);
  await r.call({ key: 'key-dddddddd', user: { id: 'u1' } });
  const other = await r.call({ key: 'key-dddddddd', user: { id: 'u2' } });
  assert.equal(other.headers.get('Idempotent-Replayed'), null);
  assert.equal(r.runs(), 2);
  const wrong = await r.call({ key: 'key-dddddddd', user: { id: 'u1' }, path: '/api/other' });
  assert.equal(wrong.status, 422);
});

test('GET and requests without a key are untouched', async () => {
  const env = { DB: makeDb() };
  const r = runner(env);
  await r.call({ method: 'GET', key: 'key-eeeeeeee' });
  await r.call({ method: 'GET', key: 'key-eeeeeeee' });
  await r.call({});
  await r.call({});
  assert.equal(r.runs(), 4);
});
