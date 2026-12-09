// ─────────────────────────────────────────────────────────────────────────
// Monthly Grades — Education Center academics.
// One holistic score per learner per month (NO subjects, NO promotion).
// Score is on the school's configurable scale (gradeScaleMax, default 20);
// a score >= gradePassMark is "gold" (passed), below is "red".
// Mirrors the center's real "Assessment Grades" sheet: class → learners →
// one score per month column (Oct, Nov, ...), with class/teacher/center averages.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, insert, update, uuid, nowIso } from './db.js';
import { JOINED_SQL } from './roster.js';
import { requireAuth } from './auth.js';
import { resolveScope, canSchool, rolesOf } from './scope.js';
import { CAN_MARK_ATTENDANCE, CAN_VIEW_ATTENDANCE } from './permissions.js';

const hasAny = (roles, list) => roles.some((r) => list.includes(r));
const MONTH_RE = /^\d{4}-\d{2}$/;

// Scale for a center course (a ClassLevel row; set in Academics → per course),
// else its legacy Course group, else the center's, else 20 / pass 10.
async function scaleFor(env, cls) {
  const course = cls.courseId ? await one(env.DB, 'SELECT gradeScaleMax, gradePassMark FROM Course WHERE id = ?', [cls.courseId]) : null;
  const school = await one(env.DB, 'SELECT gradeScaleMax, gradePassMark FROM School WHERE id = ?', [cls.schoolId]);
  return {
    scaleMax: Number(cls.gradeScaleMax ?? course?.gradeScaleMax ?? school?.gradeScaleMax ?? 20),
    passMark: Number(cls.gradePassMark ?? course?.gradePassMark ?? school?.gradePassMark ?? 10),
  };
}

function passedFor(score, passMark) {
  if (score == null || score === '') return null;
  return Number(score) >= Number(passMark) ? 1 : 0;
}

// ─────────────────────────────────────────────────────────────────────────
// Grades report composition (Req 19) — school academic model.
// Each subject's effective config falls back from the per-class override
// (ClassSubject) to the subject catalog default (Subject):
//   weight  = ClassSubject.weight ?? Subject.weight ?? 1
//   scaleType / maxScore likewise.
// ─────────────────────────────────────────────────────────────────────────

// The effective weight of a class-subject (Req 19.1). A null/undefined override
// inherits the Subject default; a missing Subject default falls back to 1.
export function effectiveWeight(cs = {}, subj = {}) {
  const pick = (v) => (v === null || v === undefined || v === '' ? undefined : Number(v));
  const over = pick(cs.weight);
  if (over !== undefined && !Number.isNaN(over)) return over;
  const base = pick(subj.weight);
  if (base !== undefined && !Number.isNaN(base)) return base;
  return 1;
}

// Effective scale type: 'percent' | 'points' | 'letter' (per-class override first).
export function effectiveScaleType(cs = {}, subj = {}) {
  return cs.scaleType || subj.scaleType || 'percent';
}

// Effective maximum score for points/percent scales (per-class override first).
export function effectiveMaxScore(cs = {}, subj = {}) {
  const pick = (v) => (v === null || v === undefined || v === '' ? undefined : Number(v));
  const over = pick(cs.maxScore);
  if (over !== undefined && !Number.isNaN(over)) return over;
  const base = pick(subj.maxScore);
  if (base !== undefined && !Number.isNaN(base)) return base;
  return 100;
}

// Compose a single grades-report cell for one mark on one class-subject
// (Req 19.1, 19.2, 19.3).
//
// Returns:
//   { subjectName, weight, scaleType, raw, native }
// where, for a scored mark:
//   - points/percent scales:  raw = { x: achieved, y: maximum }, native = null
//   - any non-points scale (e.g. 'letter'): native = the scale's own label
//       (letter/pass-fail), raw = null (NO numeric x/y conversion).
// A mark with no recorded score yields raw = null and native = null.
export function composeReportMark(mark = {}, cs = {}, subj = {}) {
  const weight = effectiveWeight(cs, subj);
  const scaleType = effectiveScaleType(cs, subj);
  const subjectName = subj.name ?? cs.subjectName ?? null;

  const score = mark.score;
  const hasScore = score !== null && score !== undefined && score !== '';

  if (scaleType === 'points' || scaleType === 'percent') {
    const y = scaleType === 'percent' ? 100 : effectiveMaxScore(cs, subj);
    const raw = hasScore ? { x: Number(score), y: Number(y) } : null;
    return { subjectName, weight, scaleType, raw, native: null };
  }

  // Non-points scale (letter / pass-fail): present the native representation,
  // never a numeric x/y. Prefer the resolved letter label, else the raw value.
  const nativeVal = mark.letter ?? (hasScore ? String(score) : null);
  return { subjectName, weight, scaleType, raw: null, native: nativeVal };
}

export function registerGrades(app) {
  // ── Roster of a class's learners + their grade for a given month ──
  // GET /api/grades/roster?classId=&period=YYYY-MM
  app.get('/api/grades/roster', requireAuth(), async (c) => {
    const user = c.get('user');
    const scope = await resolveScope(c.env, user);
    const classId = c.req.query('classId');
    const period = c.req.query('period');
    if (!classId || !period) return c.json({ error: 'classId and period are required' }, 400);
    if (!MONTH_RE.test(period)) return c.json({ error: 'period must be YYYY-MM' }, 400);

    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const { scaleMax, passMark } = await scaleFor(c.env, cls);

    const learners = await all(c.env.DB,
      `SELECT id AS studentId, fullName, gender FROM Student WHERE classId = ? AND ${JOINED_SQL('Student')} <= ? ORDER BY fullName ASC`, [classId, `${period}-31`]);
    const grades = await all(c.env.DB,
      'SELECT studentId, score, passed FROM MonthlyGrade WHERE classId = ? AND period = ?', [classId, period]);
    const byStudent = Object.fromEntries(grades.map((g) => [g.studentId, g]));

    const rows = learners.map((l) => ({ ...l, score: byStudent[l.studentId]?.score ?? null, passed: byStudent[l.studentId]?.passed ?? null }));
    const scored = rows.filter((r) => r.score != null);
    const avg = scored.length ? Math.round((scored.reduce((s, r) => s + Number(r.score), 0) / scored.length) * 100) / 100 : null;
    return c.json({ classId, period, scaleMax, passMark, learners: rows, average: avg, scoredCount: scored.length });
  });

  // ── Save grades for a class/month (bulk upsert) ──
  // POST /api/grades  { classId, period, grades:[{studentId, score}] }
  app.post('/api/grades', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_MARK_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const body = await c.req.json();
    const { classId, period, grades } = body;
    if (!classId || !period || !Array.isArray(grades)) return c.json({ error: 'classId, period and grades[] are required' }, 400);
    if (!MONTH_RE.test(period)) return c.json({ error: 'period must be YYYY-MM' }, 400);

    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const { scaleMax, passMark } = await scaleFor(c.env, cls);

    let saved = 0;
    for (const g of grades) {
      if (!g.studentId) continue;
      const raw = g.score;
      const hasScore = raw != null && raw !== '';
      const score = hasScore ? Number(raw) : null;
      if (hasScore && (Number.isNaN(score) || score < 0 || score > scaleMax)) {
        return c.json({ error: `Score for ${g.studentId} must be between 0 and ${scaleMax}` }, 400);
      }
      const passed = passedFor(score, passMark);
      const existing = await one(c.env.DB, 'SELECT id FROM MonthlyGrade WHERE studentId = ? AND period = ?', [g.studentId, period]);
      if (existing) {
        await update(c.env.DB, 'MonthlyGrade', existing.id, { classId, schoolId: cls.schoolId, score, passed, enteredById: user.id, enteredAt: nowIso() });
      } else {
        await insert(c.env.DB, 'MonthlyGrade', { id: uuid(), schoolId: cls.schoolId, classId, studentId: g.studentId, period, score, passed, enteredById: user.id, enteredAt: nowIso() });
      }
      saved++;
    }
    return c.json({ saved });
  });

  // ── Grade report drill-down: all | country | school | class | student ──
  // GET /api/grades/report?level=&id=&from=YYYY-MM&to=YYYY-MM
  app.get('/api/grades/report', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_VIEW_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const level = c.req.query('level') || 'all';
    const id = c.req.query('id') || null;
    const from = c.req.query('from') || '0000-00';
    const to = c.req.query('to') || '9999-99';

    const params = [from, to];
    let where = 'g.period >= ? AND g.period <= ?';
    if (!scope.all) {
      const ids = [...scope.schoolIds];
      where += ids.length ? ` AND g.schoolId IN (${ids.map(() => '?').join(',')})` : " AND g.schoolId IN ('__none__')";
      params.push(...ids);
    }
    if (level === 'country' && id) { where += ' AND s.countryId = ?'; params.push(id); }
    if (level === 'school' && id) { where += ' AND g.schoolId = ?'; params.push(id); }
    if (level === 'class' && id) { where += ' AND g.classId = ?'; params.push(id); }

    let studentClause = '';
    const sp = [...params];
    if (level === 'student' && id) { studentClause = ' AND g.studentId = ?'; sp.push(id); }

    // Summary: avg score + pass/fail counts.
    const summary = await one(c.env.DB,
      `SELECT AVG(g.score) AS avgScore, AVG(g.score * 100.0 / COALESCE(gx.gradeScaleMax, s.gradeScaleMax, 20)) AS avgPct,
              SUM(CASE WHEN g.passed = 1 THEN 1 ELSE 0 END) AS gold,
              SUM(CASE WHEN g.passed = 0 THEN 1 ELSE 0 END) AS red,
              COUNT(g.score) AS scored
       FROM MonthlyGrade g JOIN School s ON s.id = g.schoolId
       LEFT JOIN ClassLevel gx ON gx.id = g.classId
       WHERE ${where}${studentClause}`, sp);

    const breakdown = await gradeDrilldown(c.env, level, id, where, params, studentClause, sp);
    const avg = summary?.avgScore != null ? Math.round(summary.avgScore * 100) / 100 : null;

    // School academic model (Req 19): when the report targets a specific class,
    // include a per-subject table carrying each subject's effective weight and
    // the raw x/y score (points/percent) or native representation (letter).
    let subjects = [];
    if (level === 'class' && id) {
      subjects = await classSubjectReport(c.env, id);
    }

    return c.json({ level, id, from, to, average: avg, averagePct: summary?.avgPct != null ? Math.round(summary.avgPct * 10) / 10 : null, gold: summary?.gold || 0, red: summary?.red || 0, scored: summary?.scored || 0, breakdown, subjects });
  });
}

// Build the per-subject grades-report table for a school class (Req 19):
// each row carries the subject, its effective weight, scale type, and either
// a raw x/y score (points/percent) or the native label (letter), composed via
// composeReportMark(). One row per (classSubject, mark). ClassSubjects with no
// marks still appear (raw/native null) so the weight is always visible.
async function classSubjectReport(env, classId) {
  const rows = await all(env.DB,
    `SELECT cs.id AS classSubjectId, cs.weight AS csWeight, cs.scaleType AS csScaleType,
            cs.maxScore AS csMaxScore, cs.letterBands AS csLetterBands,
            sub.name AS subjectName, sub.weight AS subjWeight, sub.scaleType AS subjScaleType,
            sub.maxScore AS subjMaxScore, sub.letterBands AS subjLetterBands
       FROM ClassSubject cs
       JOIN Subject sub ON sub.id = cs.subjectId
      WHERE cs.classId = ?
      ORDER BY sub.name ASC`, [classId]).catch(() => []);

  const out = [];
  for (const r of rows) {
    const cs = { weight: r.csWeight, scaleType: r.csScaleType, maxScore: r.csMaxScore, letterBands: r.csLetterBands };
    const subj = { name: r.subjectName, weight: r.subjWeight, scaleType: r.subjScaleType, maxScore: r.subjMaxScore, letterBands: r.subjLetterBands };
    const marks = await all(env.DB,
      `SELECT m.studentId, m.score, m.pct, m.letter, m.passed,
              COALESCE(st.fullName, rm.name) AS studentName, (st.id IS NULL) AS removed
         FROM Mark m LEFT JOIN Student st ON st.id = m.studentId
         LEFT JOIN RemovedEntity rm ON rm.id = m.studentId
        WHERE m.classSubjectId = ?
        ORDER BY (st.id IS NULL), COALESCE(st.fullName, rm.name) ASC`, [r.classSubjectId]).catch(() => []);
    if (!marks.length) {
      out.push({ classSubjectId: r.classSubjectId, studentId: null, studentName: null, ...composeReportMark({}, cs, subj) });
      continue;
    }
    for (const m of marks) {
      out.push({ classSubjectId: r.classSubjectId, studentId: m.studentId, studentName: m.studentName, removed: !!m.removed, ...composeReportMark(m, cs, subj) });
    }
  }
  return out;
}

async function gradeDrilldown(env, level, id, where, params, studentClause, sp) {
  if (level === 'all') {
    return all(env.DB,
      `SELECT s.countryId AS id, co.name AS name, AVG(g.score) AS avgScore, AVG(g.score * 100.0 / COALESCE(gx.gradeScaleMax, s.gradeScaleMax, 20)) AS avgPct,
              SUM(CASE WHEN g.passed=1 THEN 1 ELSE 0 END) AS gold,
              SUM(CASE WHEN g.passed=0 THEN 1 ELSE 0 END) AS red, COUNT(g.score) AS scored
       FROM MonthlyGrade g JOIN School s ON s.id = g.schoolId
       LEFT JOIN ClassLevel gx ON gx.id = g.classId
       LEFT JOIN Country co ON co.id = s.countryId
       WHERE ${where} GROUP BY s.countryId ORDER BY co.name`, params);
  }
  if (level === 'country') {
    return all(env.DB,
      `SELECT g.schoolId AS id, s.name AS name, AVG(g.score) AS avgScore, AVG(g.score * 100.0 / COALESCE(gx.gradeScaleMax, s.gradeScaleMax, 20)) AS avgPct,
              SUM(CASE WHEN g.passed=1 THEN 1 ELSE 0 END) AS gold,
              SUM(CASE WHEN g.passed=0 THEN 1 ELSE 0 END) AS red, COUNT(g.score) AS scored
       FROM MonthlyGrade g JOIN School s ON s.id = g.schoolId
       LEFT JOIN ClassLevel gx ON gx.id = g.classId
       WHERE ${where} GROUP BY g.schoolId ORDER BY s.name`, params);
  }
  if (level === 'school') {
    return all(env.DB,
      `SELECT g.classId AS id, cl.name AS name, p.fullName AS teacher, cl.timeSlot AS timeSlot,
              AVG(g.score) AS avgScore, AVG(g.score * 100.0 / COALESCE(gx.gradeScaleMax, s.gradeScaleMax, 20)) AS avgPct,
              SUM(CASE WHEN g.passed=1 THEN 1 ELSE 0 END) AS gold,
              SUM(CASE WHEN g.passed=0 THEN 1 ELSE 0 END) AS red, COUNT(g.score) AS scored
       FROM MonthlyGrade g JOIN School s ON s.id = g.schoolId
       LEFT JOIN ClassLevel gx ON gx.id = g.classId
       LEFT JOIN ClassLevel cl ON cl.id = g.classId
       LEFT JOIN Person p ON p.id = cl.teacherId
       WHERE ${where} GROUP BY g.classId ORDER BY cl.name`, params);
  }
  if (level === 'class' || (level === 'student' && !id)) {
    return all(env.DB,
      `SELECT g.studentId AS id, COALESCE(st.fullName, rm.name) AS name, (st.id IS NULL) AS removed, st.gender AS gender,
              AVG(g.score) AS avgScore, AVG(g.score * 100.0 / COALESCE(gx.gradeScaleMax, s.gradeScaleMax, 20)) AS avgPct,
              SUM(CASE WHEN g.passed=1 THEN 1 ELSE 0 END) AS gold,
              SUM(CASE WHEN g.passed=0 THEN 1 ELSE 0 END) AS red, COUNT(g.score) AS scored
       FROM MonthlyGrade g JOIN School s ON s.id = g.schoolId
       LEFT JOIN ClassLevel gx ON gx.id = g.classId
       LEFT JOIN Student st ON st.id = g.studentId
       LEFT JOIN RemovedEntity rm ON rm.id = g.studentId
       WHERE ${where} GROUP BY g.studentId ORDER BY (st.id IS NULL), COALESCE(st.fullName, rm.name)`, params);
  }
  if (level === 'student') {
    return all(env.DB,
      `SELECT g.period AS period, g.score AS score, g.passed AS passed, cl.name AS className,
              COALESCE(gx.gradeScaleMax, s.gradeScaleMax, 20) AS scaleMax
       FROM MonthlyGrade g JOIN School s ON s.id = g.schoolId
       LEFT JOIN ClassLevel gx ON gx.id = g.classId
       LEFT JOIN ClassLevel cl ON cl.id = g.classId
       WHERE ${where}${studentClause} ORDER BY g.period DESC`, sp);
  }
  return [];
}
