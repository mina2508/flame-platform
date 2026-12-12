// ─────────────────────────────────────────────────────────────────────────
// Adding / removing a role on an existing user (Users admin).
// Adding asks for what the role needs (teacher/principal → person + school,
// resident/priest → country, team member → countries). Removing shows the
// impact first, then cleans up and logs a RoleChange row so the right people
// get an alert (attention.js):
//   teacher removed  → person flagged "no longer teaching" (Person.teacherLeftAt),
//                      subject / course / timetable assignments cleared,
//                      principal + country residents/priests + admin alerted
//                      until every one of those subjects has a new teacher.
//   principal removed → school alert until it has a principal again.
// Removing the last role deactivates the account.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, run, insert, update, uuid, nowIso, txn } from './db.js';
import { requireAuth, requireRole } from './auth.js';
import { CAN_MANAGE_USERS } from './permissions.js';

const toArr = (role) => String(role || '').split(',').map((r) => r.trim()).filter(Boolean);
const COUNTRY_ROLES = ['resident', 'priest', 'team_member'];
const PERSON_POS = { teacher: 'Teacher', principal: 'Principal', resident: 'Resident', priest: 'Priest', team_member: 'Servant' };
const LABEL = { admin: 'Admin', viewer: 'Viewer', team_member: 'Team member', resident: 'Resident', priest: 'Priest', principal: 'Principal', teacher: 'Teacher' };

async function principalOf(env, schoolId) {
  return one(env.DB, "SELECT id, fullName FROM Person WHERE schoolId = ? AND (position = 'Principal' OR assignedRole = 'Principal') AND principalLeftAt IS NULL LIMIT 1", [schoolId]);
}

// Teaching assignments of a person (what removing "teacher" clears).
async function teachingOf(env, personId) {
  const subjects = await all(env.DB,
    `SELECT cst.id AS linkId, cs.id AS classSubjectId, su.name AS subject, cl.id AS classId, cl.name AS className, sc.id AS schoolId, sc.name AS schoolName
       FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId
       LEFT JOIN Subject su ON su.id = cs.subjectId JOIN ClassLevel cl ON cl.id = cs.classId LEFT JOIN School sc ON sc.id = cl.schoolId
      WHERE cst.teacherId = ? ORDER BY sc.name, cl.name, su.name`, [personId]);
  const courses = await all(env.DB,
    `SELECT cl.id AS classId, cl.name AS className, sc.id AS schoolId, sc.name AS schoolName FROM ClassTeacher ct JOIN ClassLevel cl ON cl.id = ct.classId LEFT JOIN School sc ON sc.id = cl.schoolId WHERE ct.teacherId = ?`, [personId]);
  const periods = (await one(env.DB,
    'SELECT COUNT(*) AS n FROM TimetableRow r JOIN Timetable t ON t.id = r.timetableId AND t.active = 1 WHERE r.teacherId = ?', [personId]))?.n || 0;
  return { subjects, courses, periods };
}

// Who gets told: the school's principal, the country's residents/priests, admins.
async function notifyList(env, schoolIds, countryIds) {
  const names = [];
  for (const sid of schoolIds) { const p = await principalOf(env, sid); if (p) names.push(`${p.fullName} (principal)`); }
  const cids = new Set(countryIds);
  for (const sid of schoolIds) { const s = await one(env.DB, 'SELECT countryId FROM School WHERE id = ?', [sid]); if (s?.countryId) cids.add(s.countryId); }
  if (cids.size) {
    const ph = [...cids].map(() => '?').join(',');
    const rows = await all(env.DB, `SELECT DISTINCT u.name, u.role FROM User u JOIN UserCountry uc ON uc.userId = u.id WHERE uc.countryId IN (${ph}) AND u.active = 1 AND (u.role LIKE '%resident%' OR u.role LIKE '%priest%')`, [...cids]);
    for (const r of rows) names.push(`${r.name} (${toArr(r.role).includes('priest') ? 'priest' : 'resident'})`);
  }
  names.push('Admins');
  return [...new Set(names)];
}

export function registerRoles(app) {
  const guard = [requireAuth(), requireRole(...CAN_MANAGE_USERS)];

  // What the dialogs need about a user: roles, linked person, scope.
  app.get('/api/users/:id/role-info', ...guard, async (c) => {
    const u = await one(c.env.DB, 'SELECT id, name, role, personId, active FROM User WHERE id = ?', [c.req.param('id')]);
    if (!u) return c.json({ error: 'User not found' }, 404);
    const person = u.personId ? await one(c.env.DB, 'SELECT id, fullName, position, assignedRole, schoolId, priestCountryId, joinDate, teacherLeftAt, principalLeftAt FROM Person WHERE id = ?', [u.personId]) : null;
    const extraSchools = person ? (await all(c.env.DB, 'SELECT schoolId FROM PersonSchool WHERE personId = ?', [person.id])).map((r) => r.schoolId) : [];
    const countryIds = (await all(c.env.DB, 'SELECT countryId FROM UserCountry WHERE userId = ?', [u.id])).map((r) => r.countryId);
    return c.json({ id: u.id, name: u.name, roles: toArr(u.role), active: u.active !== 0, person, extraSchools, countryIds });
  });

  // ── ADD a role, with the details it needs ──
  app.post('/api/users/:id/roles/add', ...guard, async (c) => {
    const id = c.req.param('id');
    const b = await c.req.json();
    const role = String(b.role || '');
    if (!LABEL[role]) return c.json({ error: 'Unknown role' }, 400);
    const u = await one(c.env.DB, 'SELECT * FROM User WHERE id = ?', [id]);
    if (!u) return c.json({ error: 'User not found' }, 404);
    const roles = toArr(u.role);
    if (roles.includes(role)) return c.json({ error: `Already a ${LABEL[role].toLowerCase()}.` }, 409);

    let person = u.personId ? await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [u.personId]) : null;
    const needsPerson = ['teacher', 'principal', 'resident', 'priest'].includes(role);
    const schoolId = b.schoolId || null;
    let countryIds = Array.isArray(b.countryIds) ? b.countryIds.filter(Boolean) : [];

    if (['teacher', 'principal'].includes(role) && !schoolId) return c.json({ error: 'Pick the school.' }, 400);
    if (['resident', 'priest', 'team_member'].includes(role) && !countryIds.length) return c.json({ error: 'Pick the country.' }, 400);
    const school = schoolId ? await one(c.env.DB, 'SELECT id, name, countryId FROM School WHERE id = ?', [schoolId]) : null;
    if (schoolId && !school) return c.json({ error: 'School not found' }, 404);
    if (role === 'principal') {
      const cur = await principalOf(c.env, schoolId);
      if (cur && cur.id !== person?.id) return c.json({ error: `${school.name} already has a principal (${cur.fullName}). Remove that role first.` }, 409);
    }

    // Link or create the person record when the role needs one.
    if (needsPerson && !person) {
      if (b.personId) {
        person = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [b.personId]);
        if (!person) return c.json({ error: 'Person not found' }, 404);
        const taken = await one(c.env.DB, 'SELECT id FROM User WHERE personId = ? AND id != ?', [person.id, id]);
        if (taken) return c.json({ error: 'That person already has an account.' }, 409);
      } else {
        const pid = uuid();
        await insert(c.env.DB, 'Person', {
          id: pid, fullName: u.name, email: u.email && !u.email.includes('@flame.local') ? u.email : null, contact: u.phone || null,
          position: PERSON_POS[role], schoolId: schoolId || null,
          priestCountryId: ['resident', 'priest'].includes(role) ? countryIds[0] : (school?.countryId || null),
          isPriest: role === 'priest' ? 1 : 0, available: 1, joinDate: b.joinDate || null, createdAt: nowIso(),
        });
        person = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [pid]);
      }
      await update(c.env.DB, 'User', id, { personId: person.id });
    }

    // Role-specific person updates.
    if (role === 'teacher') {
      const pu = { teacherLeftAt: null };
      if (!person.position) pu.position = 'Teacher';
      else if (person.position !== 'Teacher' && person.assignedRole !== 'Teacher' && !person.assignedRole) pu.assignedRole = 'Teacher';
      if (!person.schoolId) pu.schoolId = schoolId;
      else if (person.schoolId !== schoolId) await run(c.env.DB, 'INSERT OR IGNORE INTO PersonSchool (id, personId, schoolId, createdAt) VALUES (?, ?, ?, ?)', [uuid(), person.id, schoolId, nowIso()]);
      if (b.joinDate && !person.joinDate) pu.joinDate = b.joinDate;
      await update(c.env.DB, 'Person', person.id, pu);
      for (const fl of (Array.isArray(b.teacherFlags) ? b.teacherFlags : []).filter((x) => ['morning_assembly', 'values', 'activities'].includes(x))) {
        await run(c.env.DB, 'INSERT OR IGNORE INTO TeacherFlag (personId, flag) VALUES (?, ?)', [person.id, fl]);
      }
    } else if (role === 'principal') {
      const pu = { principalLeftAt: null };
      if (!person.position || person.position === 'Principal') pu.position = 'Principal';
      else pu.assignedRole = 'Principal';
      if (person.schoolId && person.schoolId !== schoolId) {
        await run(c.env.DB, 'INSERT OR IGNORE INTO PersonSchool (id, personId, schoolId, createdAt) VALUES (?, ?, ?, ?)', [uuid(), person.id, person.schoolId, nowIso()]);
      }
      pu.schoolId = schoolId;
      await update(c.env.DB, 'Person', person.id, pu);
    } else if (role === 'team_member' && person) {
      // Keep the servant's own country list in step with the account.
      for (const cid of countryIds) await run(c.env.DB, 'INSERT OR IGNORE INTO PersonCountry (personId, countryId) VALUES (?, ?)', [person.id, cid]);
      if (!person.priestCountryId) await update(c.env.DB, 'Person', person.id, { priestCountryId: countryIds[0] });
    } else if (role === 'resident' || role === 'priest') {
      const pu = { priestCountryId: countryIds[0] };
      if (role === 'priest') pu.isPriest = 1;
      if (!person.position) pu.position = PERSON_POS[role];
      await update(c.env.DB, 'Person', person.id, pu);
    }

    // Scope: the school (and its country) / the countries.
    if (schoolId) await run(c.env.DB, 'INSERT OR IGNORE INTO UserSchool (userId, schoolId) VALUES (?, ?)', [id, schoolId]);
    if (school?.countryId) countryIds = [...new Set([...countryIds, school.countryId])];
    for (const cid of countryIds) await run(c.env.DB, 'INSERT OR IGNORE INTO UserCountry (userId, countryId) VALUES (?, ?)', [id, cid]);

    await update(c.env.DB, 'User', id, { role: [...roles, role].join(','), active: 1 });
    await insert(c.env.DB, 'RoleChange', {
      id: uuid(), userId: id, personId: person?.id || null, name: person?.fullName || u.name, role, action: 'added',
      schoolIds: JSON.stringify(schoolId ? [schoolId] : []), countryIds: JSON.stringify(countryIds), details: null,
      byUserId: c.get('user').id, createdAt: nowIso(),
    });
    return c.json({ ok: true, roles: [...roles, role] });
  });

  // ── What removing a role will do (shown before confirming) ──
  async function removalPlan(env, u, role) {
    const roles = toArr(u.role);
    const person = u.personId ? await one(env.DB, 'SELECT * FROM Person WHERE id = ?', [u.personId]) : null;
    const rest = roles.filter((r) => r !== role);
    const plan = { role, onlyRole: rest.length === 0, effects: [], notify: [], teaching: null, schoolIds: [], countryIds: [] };
    if (plan.onlyRole) plan.effects.push('This is their only role, so the account will be deactivated (they can no longer sign in).');
    if (role === 'teacher' && person) {
      const t = await teachingOf(env, person.id);
      plan.teaching = t;
      plan.schoolIds = [...new Set([person.schoolId, ...t.subjects.map((s) => s.schoolId), ...t.courses.map((x) => x.schoolId)].filter(Boolean))];
      plan.effects.push('Flagged in People as "no longer teaching" — kept on record, but can\'t be assigned to subjects.');
      if (t.subjects.length) plan.effects.push(`Unassigned from ${t.subjects.length} subject(s) — they will need a new teacher.`);
      if (t.courses.length) plan.effects.push(`Removed from ${t.courses.length} course(s).`);
      if (t.periods) plan.effects.push(`${t.periods} timetable period(s) will show no teacher until a new one is set.`);
      plan.effects.push('Can no longer take attendance or enter grades.');
    }
    if (role === 'principal' && person?.schoolId) {
      plan.schoolIds = [person.schoolId];
      const s = await one(env.DB, 'SELECT name FROM School WHERE id = ?', [person.schoolId]);
      plan.effects.push(`${s?.name || 'The school'} will have no principal until a new one is set.`);
    }
    if (COUNTRY_ROLES.includes(role)) {
      plan.countryIds = (await all(env.DB, 'SELECT countryId FROM UserCountry WHERE userId = ?', [u.id])).map((r) => r.countryId);
      if (!rest.some((r) => COUNTRY_ROLES.includes(r))) plan.effects.push('Loses access to the schools of their countries.');
      if (role === 'team_member' && u.coordinator) plan.effects.push('Coordinator flag removed.');
    }
    if (role === 'admin') plan.effects.push('Loses full access to administration.');
    if (['teacher', 'principal', 'resident', 'priest'].includes(role)) plan.notify = await notifyList(env, plan.schoolIds, plan.countryIds);
    else plan.notify = ['Admins'];
    return { plan, person, rest };
  }

  app.get('/api/users/:id/roles/remove-preview', ...guard, async (c) => {
    const u = await one(c.env.DB, 'SELECT * FROM User WHERE id = ?', [c.req.param('id')]);
    if (!u) return c.json({ error: 'User not found' }, 404);
    const role = String(c.req.query('role') || '');
    if (!toArr(u.role).includes(role)) return c.json({ error: 'The user does not have that role.' }, 400);
    return c.json((await removalPlan(c.env, u, role)).plan);
  });

  // ── REMOVE a role ──
  app.post('/api/users/:id/roles/remove', ...guard, async (c) => {
    const id = c.req.param('id');
    const { role } = await c.req.json();
    const u = await one(c.env.DB, 'SELECT * FROM User WHERE id = ?', [id]);
    if (!u) return c.json({ error: 'User not found' }, 404);
    if (!toArr(u.role).includes(role)) return c.json({ error: 'The user does not have that role.' }, 400);
    if (role === 'admin' && id === c.get('user').id) return c.json({ error: "You can't remove your own admin role." }, 400);
    const { plan, person, rest } = await removalPlan(c.env, u, role);
    let details = null;
    // Every change below happens together or not at all (one D1 transaction).
    const tx = txn(c.env.DB);
    const now = nowIso();

    if (role === 'teacher' && person) {
      const t = plan.teaching;
      details = { subjects: t.subjects.map((s) => ({ classSubjectId: s.classSubjectId, subject: s.subject, className: s.className, schoolId: s.schoolId })), courses: t.courses.length, periods: t.periods };
      tx.run('DELETE FROM ClassSubjectTeacher WHERE teacherId = ?', [person.id]);
      tx.run('DELETE FROM ClassTeacher WHERE teacherId = ?', [person.id]);
      tx.run('UPDATE ClassLevel SET teacherId = NULL WHERE teacherId = ?', [person.id]);
      tx.run('UPDATE TimetableRow SET teacherId = NULL, teacherName = NULL WHERE teacherId = ? AND timetableId IN (SELECT id FROM Timetable WHERE active = 1)', [person.id]);
      tx.run('UPDATE Person SET teacherLeftAt = ? WHERE id = ?', [now, person.id]);
    }
    if (role === 'principal' && person) {
      const assigned = person.assignedRole === 'Principal' ? null : person.assignedRole;
      const position = person.position === 'Principal' ? (rest.includes('teacher') ? 'Teacher' : null) : person.position;
      tx.run('UPDATE Person SET principalLeftAt = ?, assignedRole = ?, position = ? WHERE id = ?', [now, assigned, position, person.id]);
    }
    if (COUNTRY_ROLES.includes(role) && !rest.some((r) => COUNTRY_ROLES.includes(r))) {
      // Keep only the country of their own school (teachers/principals see country news).
      const keep = person?.schoolId ? (await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [person.schoolId]))?.countryId : null;
      tx.run('DELETE FROM UserCountry WHERE userId = ? AND countryId != ?', [id, keep || '__none__']);
    }
    tx.run(`UPDATE User SET role = ?${role === 'team_member' ? ', coordinator = 0' : ''}${!rest.length ? ', active = 0' : ''} WHERE id = ?`, [rest.join(','), id]);
    tx.run('INSERT INTO RoleChange (id, userId, personId, name, role, action, schoolIds, countryIds, details, byUserId, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [uuid(), id, person?.id || null, person?.fullName || u.name, role, 'removed', JSON.stringify(plan.schoolIds), JSON.stringify(plan.countryIds), details ? JSON.stringify(details) : null, c.get('user').id, now]);
    await tx.commit();
    return c.json({ ok: true, roles: rest, deactivated: !rest.length });
  });
}

// Attention items from recent role removals (used by attention.js).
// schoolSet: schools in the viewer's scope; flags: viewer's roles.
export async function roleChangeAlerts(env, { isAdmin, isPrincipal, isResidentPriest, schoolSet, countrySet, adminLink }) {
  const out = [];
  if (!isAdmin && !isPrincipal && !isResidentPriest) return out;
  const since = new Date(Date.now() - 60 * 86400e3).toISOString();
  const rows = await all(env.DB, "SELECT * FROM RoleChange WHERE action = 'removed' AND createdAt >= ? ORDER BY createdAt DESC LIMIT 50", [since]);
  for (const r of rows) {
    const sids = JSON.parse(r.schoolIds || '[]'); const cids = JSON.parse(r.countryIds || '[]');
    const mine = isAdmin || sids.some((s) => schoolSet.has(s)) || (isResidentPriest && cids.some((x) => countrySet.has(x)));
    if (!mine) continue;
    if (r.role === 'teacher') {
      const subs = (JSON.parse(r.details || '{}').subjects || []);
      const open = [];
      for (const s of subs) {
        const has = await one(env.DB, 'SELECT 1 FROM ClassSubjectTeacher WHERE classSubjectId = ? LIMIT 1', [s.classSubjectId]);
        const still = await one(env.DB, 'SELECT 1 FROM ClassSubject WHERE id = ?', [s.classSubjectId]);
        if (!has && still && (isAdmin || schoolSet.has(s.schoolId))) open.push(s);
      }
      if (open.length) {
        const names = open.slice(0, 3).map((s) => `${s.subject} (${s.className})`).join(', ') + (open.length > 3 ? ` +${open.length - 3}` : '');
        const sid = open[0].schoolId;
        out.push({ severity: 'warn', text: `${r.name} is no longer a teacher — ${open.length} subject(s) need a new teacher: ${names}`, to: isAdmin || isResidentPriest ? adminLink('academics', sid) : `/school/${sid}` });
      } else if (Date.parse(r.createdAt) > Date.now() - 7 * 86400e3) {
        out.push({ severity: 'info', text: `${r.name} is no longer a teacher`, to: r.personId ? `/person/${r.personId}` : '/' });
      }
    } else if (r.role === 'principal') {
      for (const sid of sids) {
        const p = await principalOf(env, sid);
        if (p) continue;
        const s = await one(env.DB, 'SELECT name FROM School WHERE id = ?', [sid]);
        out.push({ severity: 'warn', text: `${s?.name || 'A school'} has no principal — ${r.name} is no longer the principal`, to: `/school/${sid}` });
      }
    } else if (Date.parse(r.createdAt) > Date.now() - 7 * 86400e3 && (isAdmin || isResidentPriest)) {
      out.push({ severity: 'info', text: `${r.name} is no longer a ${LABEL[r.role]?.toLowerCase() || r.role}`, to: isAdmin ? '/admin?tab=users' : '/' });
    }
  }
  return out;
}
