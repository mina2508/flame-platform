// Permission tests for the list-scoping helpers in src/scope.js, run against
// the real schema in an in-memory SQLite. Run: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, ins } from './d1shim.js';
import { resolveScope, studentListScope, peopleListScope, canSeeContacts, canSchool } from '../src/scope.js';
import { txn } from '../src/db.js';

function fixture() {
  const db = makeDb();
  for (const [id, name] of [['EG', 'Egypt'], ['GH', 'Ghana']]) ins(db, 'Country', { id, name });
  for (const [id, countryId] of [['S1', 'EG'], ['S2', 'EG'], ['S3', 'GH']]) ins(db, 'School', { id, name: id, countryId });
  for (const [id, schoolId] of [['C1', 'S1'], ['C2', 'S1'], ['C3', 'S2'], ['C4', 'S3']]) ins(db, 'ClassLevel', { id, name: id, schoolId });
  for (const [id, classId] of [['st1', 'C1'], ['st2', 'C2'], ['st3', 'C3'], ['st4', 'C4']]) ins(db, 'Student', { id, fullName: id, classId });
  ins(db, 'Person', { id: 'pT', fullName: 'Teacher', schoolId: 'S1', position: 'Teacher' });
  ins(db, 'Person', { id: 'pP', fullName: 'Principal', schoolId: 'S2', position: 'Principal' });
  ins(db, 'Person', { id: 'pR', fullName: 'Resident', position: 'Resident', priestCountryId: 'EG' });
  ins(db, 'Person', { id: 'pG', fullName: 'Priest GH', position: 'Priest', isPriest: 1, priestCountryId: 'GH' });
  ins(db, 'Person', { id: 'pW', fullName: 'Worker', schoolId: 'S3', position: 'Worker' });
  ins(db, 'Subject', { id: 'sub1', schoolId: 'S1', name: 'Math' });
  ins(db, 'ClassSubject', { id: 'cs1', classId: 'C1', subjectId: 'sub1' });
  ins(db, 'ClassSubjectTeacher', { id: 'cst1', classSubjectId: 'cs1', teacherId: 'pT' });
  const users = {
    admin: { id: 'uA', role: 'admin' },
    viewer: { id: 'uV', role: 'viewer' },
    teacher: { id: 'uT', role: 'teacher', personId: 'pT' },
    principal: { id: 'uP', role: 'principal', personId: 'pP' },
    resident: { id: 'uR', role: 'resident', personId: 'pR' },
    team: { id: 'uG', role: 'team_member' },
    teacherNoPerson: { id: 'uX', role: 'teacher' },
  };
  for (const u of Object.values(users)) {
    ins(db, 'User', { id: u.id, name: u.id, email: `${u.id}@x`, passwordHash: 'x', role: u.role, personId: u.personId || null });
    u.roles = u.role.split(',');
  }
  ins(db, 'UserSchool', { userId: 'uP', schoolId: 'S2' });
  ins(db, 'UserCountry', { userId: 'uR', countryId: 'EG' });
  ins(db, 'UserCountry', { userId: 'uG', countryId: 'GH' });
  ins(db, 'UserCountry', { userId: 'uT', countryId: 'EG' }); // country for news only
  return { env: { DB: db }, users };
}

async function students(env, user) {
  const sc = await studentListScope(env, user);
  if (sc.none) return [];
  const where = sc.all ? '' : `WHERE ${sc.sql}`;
  const r = await env.DB.prepare(`SELECT s.id FROM Student s LEFT JOIN ClassLevel cl ON cl.id = s.classId ${where} ORDER BY s.id`).bind(...(sc.params || [])).all();
  return r.results.map((x) => x.id);
}
async function people(env, user) {
  const sc = await peopleListScope(env, user);
  if (sc.none) return [];
  const where = sc.all ? '' : `WHERE ${sc.sql}`;
  const r = await env.DB.prepare(`SELECT id FROM Person ${where} ORDER BY id`).bind(...(sc.params || [])).all();
  return r.results.map((x) => x.id);
}

test('students: each role lists only the students it may see', async () => {
  const { env, users } = fixture();
  assert.deepEqual(await students(env, users.admin), ['st1', 'st2', 'st3', 'st4']);
  assert.deepEqual(await students(env, users.viewer), []);
  assert.deepEqual(await students(env, users.teacher), ['st1'], 'teacher: only classes taught');
  assert.deepEqual(await students(env, users.teacherNoPerson), []);
  assert.deepEqual(await students(env, users.principal), ['st3'], 'principal: own school');
  assert.deepEqual(await students(env, users.resident), ['st1', 'st2', 'st3'], 'resident: country schools');
  assert.deepEqual(await students(env, users.team), ['st4']);
});

test('students: roles add up (teacher + principal)', async () => {
  const { env, users } = fixture();
  const both = { ...users.principal, roles: ['principal', 'teacher'] };
  env.DB._raw.prepare("INSERT INTO ClassTeacher (id, classId, teacherId) VALUES ('ct1', 'C4', 'pP')").run();
  assert.deepEqual(await students(env, both), ['st3', 'st4']);
});

test('people: staff lists follow school / country scope', async () => {
  const { env, users } = fixture();
  assert.deepEqual(await people(env, users.admin), ['pG', 'pP', 'pR', 'pT', 'pW']);
  assert.deepEqual(await people(env, users.viewer), []);
  assert.deepEqual(await people(env, users.teacher), ['pR', 'pT'], 'teacher: own school + country leaders');
  assert.deepEqual(await people(env, users.principal), ['pP', 'pR']);
  assert.deepEqual(await people(env, users.resident), ['pP', 'pR', 'pT']);
  assert.deepEqual(await people(env, users.team), ['pG', 'pW']);
});

test('resolveScope: a teacher linked to a country does not get the whole country', async () => {
  const { env, users } = fixture();
  const sc = await resolveScope(env, users.teacher);
  assert.equal(canSchool(sc, 'S1'), true);
  assert.equal(!!canSchool(sc, 'S2'), false);
  const res = await resolveScope(env, users.resident);
  assert.equal(canSchool(res, 'S2'), true);
  assert.equal(!!canSchool(res, 'S3'), false);
});

test('contacts: only contact roles see phones and emails', () => {
  for (const r of ['admin', 'content_editor', 'team_member', 'resident', 'priest']) assert.equal(canSeeContacts({ roles: [r] }), true, r);
  for (const r of ['viewer', 'teacher', 'principal', 'reviewer']) assert.equal(canSeeContacts({ roles: [r] }), false, r);
  assert.equal(canSeeContacts({ role: 'teacher,resident' }), true);
});

test('txn: a failing statement rolls back the whole batch', async () => {
  const { env } = fixture();
  const t = txn(env.DB);
  t.run("UPDATE Student SET fullName = 'changed' WHERE id = 'st1'");
  t.run("INSERT INTO Country (id, name) VALUES ('X', 'Egypt')"); // UNIQUE(name) violation
  await assert.rejects(() => t.commit());
  const r = await env.DB.prepare("SELECT fullName FROM Student WHERE id = 'st1'").first();
  assert.equal(r.fullName, 'st1');
});
