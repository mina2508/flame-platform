// Request-layer tests: the real api/client.js with real axios against a real
// local HTTP server that misbehaves on purpose. CI installs axios; locally the
// file skips itself when axios is missing.  Run: node --test src/api/client.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Browser globals the client expects.
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const events = [];
globalThis.window = globalThis.window || new EventTarget();
const origDispatch = window.dispatchEvent.bind(window);
window.dispatchEvent = (e) => { events.push(e.type); return origDispatch(e); };
globalThis.CustomEvent = globalThis.CustomEvent || class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };

let client = null;
try { await import('axios'); client = await import('./client.js'); } catch (e) { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
if (!client && process.env.CI) throw new Error('client request tests need axios: npm install in client/');
const skip = !client && 'axios not installed';

// Scripted server: each route decides per hit what to do.
const hits = {}; const keys = {};
let routes = {};
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  hits[url] = (hits[url] || 0) + 1;
  (keys[url] ||= []).push(req.headers['idempotency-key'] || null);
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => (routes[url] || ((q, r) => { r.writeHead(404); r.end(); }))(req, res, hits[url], body));
});
const json = (res, status, obj, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };

test.before(async () => {
  if (skip) return;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  client.api.defaults.baseURL = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());
test.beforeEach(() => { for (const k of Object.keys(hits)) delete hits[k]; for (const k of Object.keys(keys)) delete keys[k]; events.length = 0; });

test('GET retries a 503 with backoff and then succeeds', { skip }, async () => {
  routes = { '/api/a': (q, r, n) => (n < 2 ? json(r, 503, { error: 'busy' }) : json(r, 200, { ok: true })) };
  const r = await client.api.get('/a');
  assert.deepEqual(r.data, { ok: true });
  assert.equal(hits['/api/a'], 2);
});

test('GET honours Retry-After on 429', { skip }, async () => {
  routes = { '/api/b': (q, r, n) => (n < 2 ? json(r, 429, { error: 'slow down' }, { 'Retry-After': '1' }) : json(r, 200, { ok: 1 })) };
  const t0 = Date.now();
  await client.api.get('/b');
  assert.ok(Date.now() - t0 >= 950, 'waited about Retry-After');
});

test('a write whose connection drops is retried with the SAME Idempotency-Key', { skip }, async () => {
  routes = { '/api/c': (q, r, n) => (n < 2 ? q.socket.destroy() : json(r, 201, { id: 'x' })) };
  const r = await client.api.post('/c', { a: 1 });
  assert.equal(r.status, 201);
  assert.equal(hits['/api/c'], 2);
  assert.ok(keys['/api/c'][0]);
  assert.equal(keys['/api/c'][0], keys['/api/c'][1]);
});

test('a write that gets a 400 is NOT retried', { skip }, async () => {
  routes = { '/api/d': (q, r) => json(r, 400, { error: 'bad' }) };
  await assert.rejects(client.api.post('/d', { a: 1 }));
  assert.equal(hits['/api/d'], 1);
});

test('double click: identical writes in flight share one request', { skip }, async () => {
  routes = { '/api/e': (q, r) => setTimeout(() => json(r, 201, { id: 'e' }), 80) };
  const [a, b] = await Promise.all([client.api.post('/e', { v: 1 }), client.api.post('/e', { v: 1 })]);
  assert.equal(hits['/api/e'], 1);
  assert.deepEqual(a.data, b.data);
  await client.api.post('/e', { v: 2 }); // different body → its own request
  assert.equal(hits['/api/e'], 2);
});

test('latest: a slow older request never overwrites the newer one', { skip }, async () => {
  routes = { '/api/f': (q, r, n) => setTimeout(() => json(r, 200, { n }), n === 1 ? 200 : 10) };
  let older = 'pending';
  client.api.get('/f', { latest: 'f' }).then(() => { older = 'resolved'; }, () => { older = 'rejected'; });
  await new Promise((r) => setTimeout(r, 20));
  const newer = await client.api.get('/f', { latest: 'f' });
  assert.equal(newer.data.n, 2);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(older, 'pending', 'superseded request stays silent');
});

test('a 401 on an authenticated call ends the session', { skip }, async () => {
  localStorage.setItem('flame_token', 't');
  routes = { '/api/g': (q, r) => json(r, 401, { error: 'Session ended — please sign in again' }) };
  await assert.rejects(client.api.get('/g'));
  assert.ok(events.includes('flame-session-ended'));
  localStorage.removeItem('flame_token');
});

test('requests time out instead of hanging', { skip }, async () => {
  routes = { '/api/h': () => { /* never answers */ } };
  await assert.rejects(client.api.post('/h', { z: 1 }, { timeout: 150, __noRetry: true }), (e) => e.code === 'ECONNABORTED');
  assert.equal(client.requestErrorMessage({ code: 'ECONNABORTED', message: 'timeout of 150ms exceeded' }), 'The server took too long to answer — please try again.');
});
