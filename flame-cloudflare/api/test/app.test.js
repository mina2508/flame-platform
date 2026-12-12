// End-to-end tests of the real Worker app (src/index.js: routing, auth gate,
// CORS, idempotency, handlers) against the real schema in in-memory SQLite.
// Needs the API's npm packages (hono, bcryptjs): CI installs them; locally the
// file skips itself when they are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, ins } from './d1shim.js';

let worker = null; let signJwt = null;
try {
  await import('hono');
  worker = (await import('../src/index.js')).default;
  ({ signJwt } = await import('../src/auth.js'));
} catch (e) {
  if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e;
}
// In CI these tests must really run, never silently skip.
if (!worker && process.env.CI) throw new Error('End-to-end app tests need the API packages: run npm install in flame-cloudflare/api');
const skip = !worker && 'API packages not installed (npm install in flame-cloudflare/api)';

const ORIGIN = 'https://flame-platform-ppu3.vercel.app';
async function setup() {
  const db = makeDb();
  const env = { DB: db, JWT_SECRET: 'test-secret-0123456789' };
  ins(db, 'Country', { id: 'EG', name: 'Egypt' });
  ins(db, 'School', { id: 'S1', name: 'School 1', countryId: 'EG' });
  ins(db, 'ClassLevel', { id: 'C1', name: 'Grade 1', schoolId: 'S1' });
  ins(db, 'Subject', { id: 'sub1', schoolId: 'S1', name: 'Math' });
  ins(db, 'ClassSubject', { id: 'cs1', classId: 'C1', subjectId: 'sub1' });
  ins(db, 'Person', { id: 'pA', fullName: 'Teacher A', schoolId: 'S1', position: 'Teacher' });
  ins(db, 'Person', { id: 'pB', fullName: 'Teacher B', schoolId: 'S1', position: 'Teacher' });
  ins(db, 'User', { id: 'admin1', name: 'Admin', email: 'admin@x.test', passwordHash: 'x', role: 'admin' });
  const token = await signJwt({ id: 'admin1', email: 'admin@x.test', role: 'admin' }, env.JWT_SECRET);
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p), passThroughOnException() {} };
  const call = (method, path, { body, key, headers = {} } = {}) => worker.fetch(new Request(`https://api.test${path}`, {
    method,
    headers: { Origin: ORIGIN, Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  }), env, ctx);
  return { env, db, call, waits };
}

test('CORS preflight allows the headers the web app sends (X-Lang, Idempotency-Key)', { skip }, async () => {
  const { env } = await setup();
  const res = await worker.fetch(new Request('https://api.test/api/attention', {
    method: 'OPTIONS',
    headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization,x-lang' },
  }), env, { waitUntil() {} });
  const allowed = (res.headers.get('access-control-allow-headers') || '').toLowerCase();
  assert.ok(allowed.includes('x-lang'), allowed);
  assert.ok(allowed.includes('idempotency-key'), allowed);
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
});

test('a retried create with the same Idempotency-Key makes one row', { skip }, async () => {
  const { db, call } = await setup();
  const a = await call('POST', '/api/countries', { body: { name: 'Ghana', code: 'GH' }, key: 'retry-key-0001' });
  const b = await call('POST', '/api/countries', { body: { name: 'Ghana', code: 'GH' }, key: 'retry-key-0001' });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(await b.json(), await a.json());
  assert.equal(db._raw.prepare("SELECT COUNT(*) n FROM Country WHERE name = 'Ghana'").get().n, 1);
});

test('two morning assemblies for the same school and day at once: one saved, one 409', { skip }, async () => {
  const { db, call } = await setup();
  const body = { formType: 'morning_assembly', schoolId: 'S1', sessionDate: '2026-12-10', answers: [{ questionId: 'q1', questionLabel: 'Opening Prayer', answer: 'yes' }] };
  const [a, b] = await Promise.all([call('POST', '/api/forms', { body }), call('POST', '/api/forms', { body })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  const lost = a.status === 409 ? a : b;
  assert.equal((await lost.json()).error, 'already_logged');
  assert.equal(db._raw.prepare("SELECT COUNT(*) n FROM FormSubmission WHERE formType = 'morning_assembly'").get().n, 1);
  assert.equal(db._raw.prepare('SELECT COUNT(*) n FROM FormAnswer').get().n, 1, 'answers saved with their submission only');
});

test('assigning two different teachers to one subject at once leaves exactly one', { skip }, async () => {
  const { db, call } = await setup();
  await Promise.all([
    call('POST', '/api/class-subject-teachers', { body: { classSubjectId: 'cs1', teacherId: 'pA' } }),
    call('POST', '/api/class-subject-teachers', { body: { classSubjectId: 'cs1', teacherId: 'pB' } }),
  ]);
  assert.equal(db._raw.prepare("SELECT COUNT(*) n FROM ClassSubjectTeacher WHERE classSubjectId = 'cs1'").get().n, 1);
});

test('malformed JSON is a 400, not a 500', { skip }, async () => {
  const { call } = await setup();
  const res = await call('POST', '/api/countries', { body: '{"name": ' });
  assert.equal(res.status, 400);
});

test('sign-in rate limit answers 429 with Retry-After', { skip }, async () => {
  const { call } = await setup();
  let last;
  for (let i = 0; i < 11; i++) last = await call('POST', '/api/auth/login', { body: { login: 'nobody@x.test', password: 'wrong-password' }, headers: { Authorization: '' } });
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
});

test('every response carries a request id', { skip }, async () => {
  const { call } = await setup();
  const res = await call('GET', '/api/countries');
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('x-request-id'));
});
