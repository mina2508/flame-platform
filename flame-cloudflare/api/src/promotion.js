// Year-end promotion for SCHOOLS (centers have no levels/promotion).
//
// A student who passes every "Required to pass" subject moves to the class of
// the next level at the same school (KG1 → KG2 …; the last level "graduates").
// Students who fail are HELD; an admin then decides:
//   promote      — promote anyway
//   repeat       — stay in the same level next year
//   conditional  — promote now, carry the failed subjects into next year
//                  (a per-student make-up exam must be passed later)
//   summer       — stay until summer make-up exams (dates) are passed; passing
//                  all of them promotes automatically
// Make-up exams live in `Remediation` (one per student × failed subject), each
// with its own dates, max/pass mark and teacher (same subject teacher or a new
// one from the same school).
import { all, one, run, insert, update, uuid, nowIso } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, canSchool, rolesOf, denyWrite } from './scope.js';
import { computeAccumulative, missingGrades } from './academics.js';
import { classRoster, isHistoryYear, studentClassInYear } from './roster.js';

const today = () => new Date().toISOString().slice(0, 10);

// Promotion view of a student's year: a REQUIRED subject with no grade at all
// counts as not passed (so a student can't move up on missing grades).
async function evaluate(env, studentId, classId, schoolYearId) {
  const acc = await computeAccumulative(env, studentId, classId, schoolYearId);
  const noGrade = (acc.perSubject || []).filter((p) => p.affectsPromotion && p.pct == null && p.classSubjectId)
    .map((p) => ({ classSubjectId: p.classSubjectId, subject: `${p.subject} (no grade)`, pct: null, passPct: 50 }));
  return { ...acc, failed: [...(acc.failed || []), ...noGrade] };
}
const isAdminRole = (roles) => roles.includes('admin');

// The class of the next level at the same school (by global Level ordinal,
// falling back to the legacy integer `level`).
export async function nextClassOf(env, cls) {
  const lv = cls.levelId ? await one(env.DB, 'SELECT ordinal FROM Level WHERE id = ?', [cls.levelId]) : null;
  if (lv) {
    return one(env.DB,
      `SELECT cl.* FROM ClassLevel cl JOIN Level l ON l.id = cl.levelId
        WHERE cl.schoolId = ? AND l.ordinal > ? AND IFNULL(cl.active, 1) = 1
        ORDER BY l.ordinal ASC, cl."order" ASC LIMIT 1`, [cls.schoolId, lv.ordinal]);
  }
  if (cls.level != null) return one(env.DB, 'SELECT * FROM ClassLevel WHERE schoolId = ? AND level = ? LIMIT 1', [cls.schoolId, cls.level + 1]);
  return null;
}

async function upsertEnrollment(env, studentId, schoolYearId, data) {
  const ex = await one(env.DB, 'SELECT id FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [studentId, schoolYearId]);
  if (ex) await update(env.DB, 'Enrollment', ex.id, data);
  else await insert(env.DB, 'Enrollment', { id: uuid(), studentId, schoolYearId, createdAt: nowIso(), ...data });
}

// Statuses that are already decided and must not be overwritten by a re-run.
const DECIDED = new Set(['repeating', 'conditional', 'summer', 'promoted_manual']);

// Run promotion for every class of a school for a year. Students are snapshot
// per class BEFORE anyone moves, so a promoted KG1 student is not re-evaluated
// as a KG2 student in the same run.
export async function runSchoolPromotion(env, schoolId, schoolYearId, userId = 'system') {
  const classes = await all(env.DB, 'SELECT * FROM ClassLevel WHERE schoolId = ?', [schoolId]);
  const year = await one(env.DB, 'SELECT * FROM SchoolYear WHERE id = ?', [schoolYearId]);
  // Past year (backdated / already promoted): record the outcome only — the
  // students already sit in their current classes, nobody moves.
  const recordOnly = isHistoryYear(year);
  const plan = [];
  for (const cls of classes) {
    const students = await classRoster(env, cls, { schoolYearId });
    if (!students.length) continue;
    const next = await nextClassOf(env, cls);
    for (const st of students) plan.push({ st, cls, next });
  }
  let promoted = 0, held = 0, graduated = 0, skipped = 0;
  for (const { st, cls, next } of plan) {
    const en = await one(env.DB, 'SELECT * FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [st.id, schoolYearId]);
    if (en && (DECIDED.has(en.status) || en.status === 'promoted' || en.status === 'passed')) { skipped++; continue; }
    const acc = await evaluate(env, st.id, cls.id, schoolYearId);
    const base = { classId: cls.id, accumulativePct: acc.pct, blockedBy: acc.failed.length ? JSON.stringify(acc.failed) : null, decidedBy: userId, decidedAt: nowIso() };
    if (acc.failed.length) {
      await upsertEnrollment(env, st.id, schoolYearId, { ...base, status: 'failed', promotedToClassId: null, note: 'held — failed required subjects' });
      held++;
    } else if (next) {
      await upsertEnrollment(env, st.id, schoolYearId, { ...base, status: 'promoted', promotedToClassId: next.id, note: recordOnly ? 'passed (past year — recorded)' : 'promoted automatically' });
      if (!recordOnly) await update(env.DB, 'Student', st.id, { classId: next.id });
      promoted++;
    } else {
      await upsertEnrollment(env, st.id, schoolYearId, { ...base, status: 'passed', promotedToClassId: null, note: 'completed the last level' });
      graduated++;
    }
  }
  return { promoted, held, graduated, skipped, recordOnly };
}

// After a make-up score changes: summer make-ups all passed → promote.
async function resolveStudentMakeups(env, studentId, schoolYearId, userId) {
  const en = await one(env.DB, 'SELECT * FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [studentId, schoolYearId]);
  if (!en || en.status !== 'summer') return;
  const rems = await all(env.DB, "SELECT * FROM Remediation WHERE studentId = ? AND schoolYearId = ? AND kind = 'summer'", [studentId, schoolYearId]);
  if (!rems.length || rems.some((r) => r.status !== 'passed')) return;
  const cls = await one(env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [en.classId]);
  const next = cls ? await nextClassOf(env, cls) : null;
  await update(env.DB, 'Enrollment', en.id, { status: next ? 'promoted' : 'passed', promotedToClassId: next?.id || null, decidedBy: userId, decidedAt: nowIso(), note: 'passed summer make-up exams' });
  if (next) await update(env.DB, 'Student', studentId, { classId: next.id });
}

// Daily job: auto-finalize ended semesters with no missing grades; run
// promotion for ended years whose semesters are all finalized; fail summer
// make-ups whose window closed without a passing score.
// Backdated years (created after they had already ended, e.g. 2025/2026 entered
// in Dec 2026) are never auto-finalized or auto-promoted: their students are
// already placed in their current classes, so an automatic run would move them
// up a second time. Those years are handled by hand.
export async function dailyAcademicJob(env) {
  const t = today();
  const ended = await all(env.DB,
    `SELECT sm.id FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId JOIN School s ON s.id = y.schoolId
      WHERE IFNULL(s.kind, 'school') <> 'education_center' AND sm.finalizedAt IS NULL AND sm.endDate IS NOT NULL AND sm.endDate < ?
        AND NOT (substr(IFNULL(y.createdAt, ''), 1, 10) > y.endDate)`, [t]);
  for (const sm of ended) {
    const miss = await missingGrades(env, sm.id);
    if (miss && miss.total === 0) await update(env.DB, 'Semester', sm.id, { finalizedAt: nowIso(), finalizedById: 'system' });
  }
  const years = await all(env.DB,
    `SELECT y.* FROM SchoolYear y JOIN School s ON s.id = y.schoolId
      WHERE IFNULL(s.kind, 'school') <> 'education_center' AND y.promotedAt IS NULL AND y.endDate IS NOT NULL AND y.endDate < ?
        AND NOT (substr(IFNULL(y.createdAt, ''), 1, 10) > y.endDate)`, [t]);
  for (const y of years) {
    const open = await one(env.DB, 'SELECT COUNT(*) AS n FROM Semester WHERE schoolYearId = ? AND finalizedAt IS NULL', [y.id]);
    if ((open?.n || 0) > 0) continue;
    await runSchoolPromotion(env, y.schoolId, y.id, 'system');
    await update(env.DB, 'SchoolYear', y.id, { promotedAt: nowIso() });
  }
  await run(env.DB,
    "UPDATE Remediation SET status = 'failed', passed = 0 WHERE kind = 'summer' AND status = 'open' AND endDate IS NOT NULL AND endDate < ?", [t]);
}

async function remediationView(env, where, params) {
  return all(env.DB,
    `SELECT r.*, st.fullName AS studentName, cl.name AS fromClassName, cur.name AS currentClassName, st.classId AS currentClassId,
            p.fullName AS teacherName, y.name AS yearName, s.name AS schoolName
       FROM Remediation r
       LEFT JOIN Student st ON st.id = r.studentId
       LEFT JOIN ClassLevel cl ON cl.id = r.fromClassId
       LEFT JOIN ClassLevel cur ON cur.id = st.classId
       LEFT JOIN Person p ON p.id = r.teacherId
       LEFT JOIN SchoolYear y ON y.id = r.schoolYearId
       LEFT JOIN School s ON s.id = r.schoolId
      WHERE ${where}
      ORDER BY r.status = 'open' DESC, r.endDate ASC, st.fullName ASC`, params);
}

async function myPersonId(env, user) {
  const u = await one(env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
  return u?.personId || null;
}

export function registerPromotionV2(app) {
  // Overview for a school + year: every class, its next class and each
  // student's outcome (saved Enrollment, or a preview when not run yet).
  app.get('/api/promotion/overview', requireAuth(), async (c) => {
    const schoolId = c.req.query('schoolId');
    if (!schoolId) return c.json({ error: 'schoolId required' }, 400);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const years = await all(c.env.DB, 'SELECT id, schoolId, name, startDate, endDate, createdAt, promotedAt FROM SchoolYear WHERE schoolId = ? ORDER BY startDate DESC, name DESC', [schoolId]);
    const yearId = c.req.query('schoolYearId') || years[0]?.id;
    const year = years.find((y) => y.id === yearId) || null;
    if (!year) return c.json({ years, year: null, classes: [], summary: {} });
    const sems = await all(c.env.DB, 'SELECT id, name, startDate, endDate, finalizedAt FROM Semester WHERE schoolYearId = ? ORDER BY "order"', [year.id]);
    const enrollments = await all(c.env.DB, 'SELECT * FROM Enrollment WHERE schoolYearId = ?', [year.id]);
    const enBy = new Map(enrollments.map((e) => [e.studentId, e]));
    const rems = await remediationView(c.env, 'r.schoolYearId = ?', [year.id]);
    const classes = await all(c.env.DB,
      `SELECT cl.* FROM ClassLevel cl LEFT JOIN Level l ON l.id = cl.levelId WHERE cl.schoolId = ? ORDER BY IFNULL(l.ordinal, cl."order"), cl.name`, [schoolId]);
    const out = []; const summary = { promoted: 0, held: 0, repeating: 0, conditional: 0, summer: 0, graduated: 0, pending: 0 };
    const seen = new Set();
    for (const cls of classes) {
      const next = await nextClassOf(c.env, cls);
      // Students belonging to this class for that year: enrolled from it, or still sitting in it.
      const sitting = await classRoster(c.env, cls, { schoolYearId: year.id });
      const ids = new Set(sitting.map((s) => s.id));
      const students = [];
      for (const sid of ids) {
        if (seen.has(sid)) continue; seen.add(sid);
        const st = sitting.find((x) => x.id === sid) || await one(c.env.DB, 'SELECT id, fullName FROM Student WHERE id = ?', [sid]);
        if (!st) continue;
        const en = enBy.get(sid);
        let status; let failed; let pct;
        if (en && en.status !== 'in_progress') {
          status = en.status; pct = en.accumulativePct; failed = en.blockedBy ? (() => { try { const v = JSON.parse(en.blockedBy); return Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? { subject: x } : x)) : []; } catch { return []; } })() : [];
        } else {
          const acc = await evaluate(c.env, sid, cls.id, year.id);
          status = acc.failed.length ? 'will_hold' : 'will_promote'; pct = acc.pct; failed = acc.failed;
        }
        const key = status === 'failed' || status === 'will_hold' ? 'held' : status === 'promoted' || status === 'promoted_manual' ? 'promoted' : status === 'passed' ? 'graduated' : status === 'will_promote' ? 'pending' : status;
        if (summary[key] != null) summary[key]++;
        students.push({ studentId: sid, fullName: st.fullName, status, pct, failed, note: en?.note || null, promotedToClassId: en?.promotedToClassId || null, makeups: rems.filter((r) => r.studentId === sid) });
      }
      if (students.length) out.push({ classId: cls.id, className: cls.name, nextClass: next ? { id: next.id, name: next.name } : null, students });
    }
    return c.json({ years, year: { ...year, history: isHistoryYear(year) }, semesters: sems, classes: out, summary, canDecide: isAdminRole(rolesOf(c.get('user'))) });
  });

  // Run promotion for a whole school/year now (admin). Same rules as the daily job.
  app.post('/api/promotion/run-school', requireAuth(), async (c) => {
    if (!isAdminRole(rolesOf(c.get('user')))) return c.json({ error: 'Only an admin can run promotion.' }, 403);
    const b = await c.req.json();
    if (!b.schoolId || !b.schoolYearId) return c.json({ error: 'schoolId and schoolYearId required' }, 400);
    const open = await all(c.env.DB, 'SELECT id FROM Semester WHERE schoolYearId = ? AND finalizedAt IS NULL', [b.schoolYearId]);
    if (open.length && !b.force) return c.json({ error: `${open.length} semester(s) of this year are not finalized yet.`, canForce: true }, 409);
    const res = await runSchoolPromotion(c.env, b.schoolId, b.schoolYearId, c.get('user').id);
    await update(c.env.DB, 'SchoolYear', b.schoolYearId, { promotedAt: nowIso() });
    return c.json(res);
  });

  // Admin decision for a held student.
  app.post('/api/promotion/decide-v2', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!isAdminRole(rolesOf(user))) return c.json({ error: 'Only an admin can decide promotions.' }, 403);
    const b = await c.req.json();
    const { studentId, schoolYearId, decision } = b;
    if (!studentId || !schoolYearId || !['promote', 'repeat', 'conditional', 'summer'].includes(decision)) return c.json({ error: 'studentId, schoolYearId and a valid decision are required' }, 400);
    const st = await one(c.env.DB, 'SELECT * FROM Student WHERE id = ?', [studentId]);
    if (!st) return c.json({ error: 'Student not found' }, 404);
    const en = await one(c.env.DB, 'SELECT * FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [studentId, schoolYearId]);
    const yr = await one(c.env.DB, 'SELECT * FROM SchoolYear WHERE id = ?', [schoolYearId]);
    const recordOnly = isHistoryYear(yr);
    if (recordOnly && !['promote', 'repeat'].includes(decision)) return c.json({ error: 'This is a past year — record "promote" or "repeat" only; make-up exams are for the current year.' }, 422);
    const fromClassId = en?.classId || (recordOnly ? await studentClassInYear(c.env, st, yr) : st.classId);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [fromClassId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const next = await nextClassOf(c.env, cls);
    const acc = await evaluate(c.env, studentId, cls.id, schoolYearId);
    const failed = acc.failed;
    const base = { classId: cls.id, accumulativePct: acc.pct, blockedBy: failed.length ? JSON.stringify(failed) : null, decidedBy: user.id, decidedAt: nowIso() };

    if (decision === 'repeat') {
      await upsertEnrollment(c.env, studentId, schoolYearId, { ...base, status: 'repeating', promotedToClassId: null, note: b.note || 'repeats the level' });
      if (!recordOnly && st.classId !== cls.id) await update(c.env.DB, 'Student', studentId, { classId: cls.id });
      return c.json({ ok: true });
    }
    if (decision === 'promote') {
      if (!next) return c.json({ error: 'There is no next level at this school.' }, 422);
      await upsertEnrollment(c.env, studentId, schoolYearId, { ...base, status: 'promoted_manual', promotedToClassId: next.id, note: b.note || 'promoted anyway by admin' });
      if (!recordOnly) await update(c.env.DB, 'Student', studentId, { classId: next.id });
      return c.json({ ok: true });
    }
    // conditional / summer → make-up exams for each failed subject.
    if (!failed.length) return c.json({ error: 'This student has no failed required subjects.' }, 422);
    if (decision === 'summer' && (!b.startDate || !b.endDate || b.startDate > b.endDate)) return c.json({ error: 'Set the summer make-up start and end dates.' }, 422);
    if (decision === 'conditional' && !next) return c.json({ error: 'There is no next level at this school.' }, 422);
    const teacherFor = Object.fromEntries((b.subjects || []).map((x) => [x.classSubjectId, x.teacherId || null]));
    const maxScore = Number(b.maxScore) > 0 ? Number(b.maxScore) : 100;
    for (const f of failed) {
      let teacherId = teacherFor[f.classSubjectId];
      if (teacherId === undefined || teacherId === null || teacherId === '') {
        const t = await one(c.env.DB, 'SELECT teacherId FROM ClassSubjectTeacher WHERE classSubjectId = ? LIMIT 1', [f.classSubjectId]);
        teacherId = t?.teacherId || null;
      } else {
        // A new teacher must belong to the same school (main or extra school).
        const p = await one(c.env.DB, 'SELECT id FROM Person WHERE id = ? AND (schoolId = ? OR id IN (SELECT personId FROM PersonSchool WHERE schoolId = ?) OR priestCountryId = (SELECT countryId FROM School WHERE id = ?))', [teacherId, cls.schoolId, cls.schoolId, cls.schoolId]);
        if (!p) return c.json({ error: 'The chosen teacher is not part of this school.' }, 422);
      }
      await run(c.env.DB, "DELETE FROM Remediation WHERE studentId = ? AND schoolYearId = ? AND classSubjectId = ? AND status = 'open'", [studentId, schoolYearId, f.classSubjectId]);
      await insert(c.env.DB, 'Remediation', {
        id: uuid(), studentId, schoolId: cls.schoolId, schoolYearId, fromClassId: cls.id, classSubjectId: f.classSubjectId, subjectName: f.subject,
        kind: decision === 'summer' ? 'summer' : 'carry', startDate: b.startDate || null, endDate: b.endDate || null, teacherId,
        maxScore, passMark: Math.round((f.passPct / 100) * maxScore * 100) / 100, status: 'open', createdById: user.id, createdAt: nowIso(),
      });
    }
    if (decision === 'summer') {
      await upsertEnrollment(c.env, studentId, schoolYearId, { ...base, status: 'summer', promotedToClassId: null, note: b.note || `summer make-up ${b.startDate} → ${b.endDate}` });
      if (st.classId !== cls.id) await update(c.env.DB, 'Student', studentId, { classId: cls.id });
    } else {
      await upsertEnrollment(c.env, studentId, schoolYearId, { ...base, status: 'conditional', promotedToClassId: next.id, note: b.note || 'promoted with subjects to pass next year' });
      await update(c.env.DB, 'Student', studentId, { classId: next.id });
    }
    return c.json({ ok: true });
  });

  // Which class a student was in during a PAST year (backdated / promoted):
  // by default the level below their current class; admin/resident/priest can
  // change it (classId) or reset to the default (classId null). Only for years
  // whose promotion hasn't recorded a result for the student yet.
  app.post('/api/history/student-class', requireAuth(), async (c) => {
    const roles = rolesOf(c.get('user'));
    if (!roles.some((r) => ['admin', 'resident', 'priest'].includes(r))) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    if (!b.studentId || !b.schoolYearId) return c.json({ error: 'studentId and schoolYearId required' }, 400);
    const yr = await one(c.env.DB, 'SELECT * FROM SchoolYear WHERE id = ?', [b.schoolYearId]);
    if (!yr) return c.json({ error: 'Year not found' }, 404);
    if (!isHistoryYear(yr)) return c.json({ error: 'Only past years can be changed here — for the current year move the student to another class.' }, 422);
    { const deny = await denyWrite(c, { schoolId: yr.schoolId }); if (deny) return deny; }
    const st = await one(c.env.DB, 'SELECT * FROM Student WHERE id = ?', [b.studentId]);
    if (!st) return c.json({ error: 'Student not found' }, 404);
    const en = await one(c.env.DB, 'SELECT * FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [st.id, yr.id]);
    if (en && en.status !== 'in_progress') return c.json({ error: 'This year already has a promotion result for the student — change it in Promotion.' }, 409);
    if (!b.classId) {
      if (en) await run(c.env.DB, 'DELETE FROM Enrollment WHERE id = ?', [en.id]);
    } else {
      const cls = await one(c.env.DB, 'SELECT id FROM ClassLevel WHERE id = ? AND schoolId = ?', [b.classId, yr.schoolId]);
      if (!cls) return c.json({ error: 'That class is not in this school.' }, 422);
      await upsertEnrollment(c.env, st.id, yr.id, { classId: cls.id, status: 'in_progress', note: 'class set for a past year', decidedBy: c.get('user').id, decidedAt: nowIso() });
    }
    return c.json({ ok: true, classId: await studentClassInYear(c.env, st, yr) });
  });

  // Make-up exams list: ?schoolId (staff) or ?mine=1 (the signed-in teacher).
  app.get('/api/remediations', requireAuth(), async (c) => {
    const user = c.get('user');
    if (c.req.query('mine')) {
      const pid = await myPersonId(c.env, user);
      if (!pid) return c.json([]);
      return c.json(await remediationView(c.env, 'r.teacherId = ?', [pid]));
    }
    const schoolId = c.req.query('schoolId');
    const studentId = c.req.query('studentId');
    const scope = await resolveScope(c.env, user);
    if (studentId) {
      const rows = await remediationView(c.env, 'r.studentId = ?', [studentId]);
      return c.json(rows.filter((r) => canSchool(scope, r.schoolId)));
    }
    if (!schoolId || !canSchool(scope, schoolId)) return c.json({ error: 'schoolId required / outside your scope' }, 403);
    return c.json(await remediationView(c.env, 'r.schoolId = ?', [schoolId]));
  });

  // Enter / change a make-up score (assigned teacher, or staff).
  app.patch('/api/remediations/:id', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const r = await one(c.env.DB, 'SELECT * FROM Remediation WHERE id = ?', [c.req.param('id')]);
    if (!r) return c.json({ error: 'Not found' }, 404);
    const staff = roles.some((x) => ['admin', 'resident', 'priest'].includes(x));
    if (!staff) {
      const pid = await myPersonId(c.env, user);
      if (!pid || pid !== r.teacherId) return c.json({ error: 'Only the assigned teacher can enter this make-up grade.' }, 403);
    } else {
      const scope = await resolveScope(c.env, user);
      if (!canSchool(scope, r.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    }
    const b = await c.req.json();
    const data = {};
    if ('teacherId' in b) {
      if (!isAdminRole(roles)) return c.json({ error: 'Only an admin can change the teacher.' }, 403);
      data.teacherId = b.teacherId || null;
    }
    if ('score' in b) {
      if (r.kind === 'summer' && r.startDate && today() < r.startDate) return c.json({ error: `The make-up opens on ${r.startDate}.` }, 422);
      if (b.score === '' || b.score == null) { data.score = null; data.passed = null; data.status = 'open'; }
      else {
        const sc = Number(b.score);
        if (!Number.isFinite(sc) || sc < 0 || sc > r.maxScore) return c.json({ error: `Score must be between 0 and ${r.maxScore}.` }, 422);
        data.score = sc; data.passed = sc >= r.passMark ? 1 : 0; data.status = sc >= r.passMark ? 'passed' : 'failed';
      }
      data.enteredById = user.id; data.enteredAt = nowIso();
    }
    if ('note' in b) data.note = b.note || null;
    await update(c.env.DB, 'Remediation', r.id, data);
    if ('score' in b) await resolveStudentMakeups(c.env, r.studentId, r.schoolYearId, user.id);
    return c.json((await remediationView(c.env, 'r.id = ?', [r.id]))[0]);
  });
}
