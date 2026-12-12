// ─────────────────────────────────────────────────────────────────────────
// School Academic Module (Model 2) — SCHOOLS ONLY (centers excluded).
//   Subjects (scale: percent | points | letter; pass threshold; weight;
//     affectsPromotion) → ClassSubject (attach to a class grade, per-class
//     overrides) → Marks (per student/subject/semester) → weighted
//     accumulative % → promotion engine (fails on a promotion-stopper block it).
//   SchoolYear + Semester organise the marks.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, run, insert, update, del, uuid, nowIso, txn } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, canSchool, rolesOf, denyWrite, schoolOf } from './scope.js';
import { schoolSemesters, validateSemesterDates, statusOf, CS_IN_SEM, defaultSemesterForSchool } from './semesters.js';
import { CAN_MARK_ATTENDANCE, CAN_VIEW_ATTENDANCE, CAN_EDIT_CONTENT } from './permissions.js';
import { classRoster } from './roster.js';

const has = (roles, list) => roles.some((r) => list.includes(r));

// Effective (per-class) config for a class-subject row, falling back to the
// subject's own defaults when the override column is null.
function effective(cs, subj) {
  const num = (v, d) => (v === null || v === undefined ? d : Number(v));
  return {
    // Option A: scale + max are decided per class/level; fall back to the
    // subject catalog default only when the class override is null.
    scaleType: cs.scaleType || subj.scaleType || 'percent',
    maxScore: num(cs.maxScore, Number(subj.maxScore ?? 100)),
    passThreshold: num(cs.passThreshold, Number(subj.passThreshold ?? 50)),
    affectsPromotion: cs.affectsPromotion === null || cs.affectsPromotion === undefined
      ? !!subj.affectsPromotion : !!cs.affectsPromotion,
    weight: num(cs.weight, Number(subj.weight ?? 1)),
    letterBands: cs.letterBands || subj.letterBands || null,
  };
}

// Parse letterBands JSON safely → [{label,min}], sorted high→low.
function parseBands(s) {
  try { const a = JSON.parse(s); if (Array.isArray(a)) return a.filter((b) => b && b.label).sort((x, y) => Number(y.min) - Number(x.min)); } catch {}
  return [];
}

// Normalize a raw score to 0..100 % + resolve letter + pass, on the effective config.
function normalize(raw, eff) {
  if (raw === null || raw === undefined || raw === '') return { pct: null, letter: null, passed: null };
  let pct, letter = null;
  if (eff.scaleType === 'percent') {
    pct = Number(raw);
  } else if (eff.scaleType === 'points') {
    pct = eff.maxScore > 0 ? (Number(raw) / eff.maxScore) * 100 : 0;
  } else { // letter: the raw IS a letter label; pct = midpoint of its band
    const bands = parseBands(eff.letterBands);
    letter = String(raw).trim().toUpperCase();
    const i = bands.findIndex((b) => String(b.label).toUpperCase() === letter);
    if (i >= 0) {
      const lo = Number(bands[i].min);
      const hi = i === 0 ? 100 : Number(bands[i - 1].min);
      pct = (lo + hi) / 2;
    } else { pct = 0; }
  }
  pct = Math.max(0, Math.min(100, Math.round(pct * 100) / 100));
  // pass: letter → pct>=threshold (threshold on the % scale); else raw-vs-threshold on its own scale
  let passed;
  if (eff.scaleType === 'letter') passed = pct >= eff.passThreshold ? 1 : 0;
  else passed = Number(raw) >= eff.passThreshold ? 1 : 0;
  return { pct, letter, passed };
}

async function schoolIsCenter(env, schoolId) {
  const s = await one(env.DB, 'SELECT kind FROM School WHERE id = ?', [schoolId]);
  return s?.kind === 'education_center';
}

// ─────────────────────────────────────────────────────────────────────────
// Center academic restructure — Course / Class_Group / Learner (Req 4).
//   A Course is a lightweight grouping row owned by a center. A Class_Group is
//   a ClassLevel row tagged with its parent Course (courseId) that REQUIRES an
//   assigned teacher and predefined timings. A Learner is a Student whose
//   classId points at its Class_Group.
// ─────────────────────────────────────────────────────────────────────────

// Normalize a Class_Group "timings" value to a non-empty trimmed string, else
// null. Accepts either a `timings` string or the legacy ClassLevel pair
// (schedule / timeSlot) collapsed to one of them.
export function normalizeTimings(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length ? s : null;
}

// Pure validator for a Class_Group create/update payload (Req 4.3, 4.5):
// a group is valid iff BOTH a teacher AND predefined timings are present.
// Returns { ok:true, timings } or { ok:false, error }.
export function validateClassGroup(input = {}) {
  const teacherId = input.teacherId != null ? String(input.teacherId).trim() : '';
  const timings = normalizeTimings(input.timings ?? input.schedule ?? input.timeSlot);
  if (!teacherId) return { ok: false, error: 'An assigned teacher is required for a class group.' };
  if (!timings) return { ok: false, error: 'Predefined timings are required for a class group.' };
  return { ok: true, teacherId, timings };
}

// Register the center Course / Class_Group / structure endpoints (Req 4).
//   GET    /api/courses?schoolId            Courses of a center + their groups + learner counts.
//   POST   /api/courses                     { schoolId, name } -> Course (centers only).
//   POST   /api/class-groups                { courseId, name, teacherId, timings } ; teacher + timings REQUIRED.
//   PATCH  /api/class-groups/:id            Edit timings/teacher (REQUIRED on the resulting row).
//   GET    /api/centers/:id/structure       Courses -> groups -> learner counts for the center view.
function registerCenterStructure(app) {
  // Serialize a Class_Group (ClassLevel row) with its teacher name + learner count.
  async function groupView(env, g) {
    const teacher = g.teacherId
      ? await one(env.DB, 'SELECT id, fullName FROM Person WHERE id = ?', [g.teacherId])
      : null;
    const lc = await one(env.DB, 'SELECT COUNT(*) AS n FROM Student WHERE classId = ?', [g.id]);
    return {
      id: g.id,
      courseId: g.courseId,
      name: g.name,
      teacherId: g.teacherId,
      teacherName: teacher?.fullName || null,
      timings: g.timeSlot ?? null,
      schedule: g.schedule ?? null,
      learnerCount: Number(lc?.n ?? 0),
    };
  }

  // Build the full center structure: courses -> groups (+ teacher, learner
  // count) -> and the center's total learner count (Req 4.6).
  async function centerStructure(env, schoolId) {
    const courses = await all(env.DB, 'SELECT * FROM Course WHERE schoolId = ? AND active = 1 ORDER BY "order" ASC, name ASC', [schoolId]);
    const out = [];
    for (const course of courses) {
      const groups = await all(env.DB, 'SELECT * FROM ClassLevel WHERE courseId = ? AND active = 1 ORDER BY "order" ASC, name ASC', [course.id]);
      const groupViews = [];
      for (const g of groups) groupViews.push(await groupView(env, g));
      out.push({
        id: course.id,
        name: course.name,
        order: course.order,
        gradeScaleMax: course.gradeScaleMax ?? null,
        gradePassMark: course.gradePassMark ?? null,
        groups: groupViews,
        learnerCount: groupViews.reduce((a, gv) => a + gv.learnerCount, 0),
      });
    }
    const total = out.reduce((a, co) => a + co.learnerCount, 0);
    return { schoolId, courses: out, learnerCount: total };
  }

  // ── Courses ──────────────────────────────────────────────────────────────
  app.get('/api/courses', requireAuth(), async (c) => {
    const schoolId = c.req.query('schoolId');
    if (!schoolId) return c.json({ error: 'schoolId required' }, 400);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const struct = await centerStructure(c.env, schoolId);
    return c.json(struct.courses);
  });

  app.post('/api/courses', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    if (!b.schoolId || !b.name) return c.json({ error: 'schoolId and name are required' }, 400);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, b.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    if (!(await schoolIsCenter(c.env, b.schoolId))) return c.json({ error: 'Courses are for education centers, not schools.' }, 400);
    const id = uuid();
    await insert(c.env.DB, 'Course', {
      id, schoolId: b.schoolId, name: String(b.name).trim(),
      order: b.order ?? 0, active: 1, createdAt: nowIso(),
    });
    return c.json(await one(c.env.DB, 'SELECT * FROM Course WHERE id = ?', [id]), 201);
  });

  // Per-course monthly-grade scale (centers). Empty values fall back to the
  // center's own scale, then to 20 / 10.
  app.patch('/api/courses/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const id = c.req.param('id');
    const course = await one(c.env.DB, 'SELECT * FROM Course WHERE id = ?', [id]);
    if (!course) return c.json({ error: 'Course not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, course.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const b = await c.req.json();
    const patch = {};
    const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
    if (b.name !== undefined) patch.name = String(b.name).trim() || course.name;
    if (b.gradeScaleMax !== undefined) patch.gradeScaleMax = num(b.gradeScaleMax);
    if (b.gradePassMark !== undefined) patch.gradePassMark = num(b.gradePassMark);
    const max = patch.gradeScaleMax !== undefined ? patch.gradeScaleMax : course.gradeScaleMax;
    const pass = patch.gradePassMark !== undefined ? patch.gradePassMark : course.gradePassMark;
    if (max != null && (!Number.isFinite(max) || max <= 0)) return c.json({ error: 'Grade max must be a positive number.' }, 400);
    if (pass != null && (!Number.isFinite(pass) || pass < 0)) return c.json({ error: 'Pass mark must be zero or more.' }, 400);
    if (max != null && pass != null && pass > max) return c.json({ error: 'Pass mark cannot be higher than the grade max.' }, 400);
    if (Object.keys(patch).length) await update(c.env.DB, 'Course', id, patch);
    return c.json(await one(c.env.DB, 'SELECT * FROM Course WHERE id = ?', [id]));
  });

  // ── Class_Groups (ClassLevel rows tagged with a courseId) ─────────────────
  app.post('/api/class-groups', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    if (!b.courseId || !b.name) return c.json({ error: 'courseId and name are required' }, 400);
    const course = await one(c.env.DB, 'SELECT * FROM Course WHERE id = ?', [b.courseId]);
    if (!course) return c.json({ error: 'Course not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, course.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    // Req 4.3, 4.5: a Class_Group REQUIRES both an assigned teacher and
    // predefined timings before it can be saved.
    const v = validateClassGroup(b);
    if (!v.ok) return c.json({ error: v.error }, 400);
    const id = uuid();
    await insert(c.env.DB, 'ClassLevel', {
      id, name: String(b.name).trim(), stage: b.stage || null,
      order: b.order ?? 0, active: 1,
      schoolId: course.schoolId, teacherId: v.teacherId,
      courseId: course.id,
      timeSlot: v.timings,
      schedule: normalizeTimings(b.schedule),
      createdAt: nowIso(),
    });
    return c.json(await groupView(c.env, await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [id])), 201);
  });

  app.patch('/api/class-groups/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const id = c.req.param('id');
    const g = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [id]);
    if (!g || g.courseId == null) return c.json({ error: 'Class group not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, g.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const b = await c.req.json();
    // The resulting row must still satisfy the teacher + timings requirement
    // (Req 4.3): merge the patch over the current row, then validate.
    const merged = {
      teacherId: b.teacherId !== undefined ? b.teacherId : g.teacherId,
      timings: b.timings !== undefined ? b.timings : (b.timeSlot !== undefined ? b.timeSlot : g.timeSlot),
    };
    const v = validateClassGroup(merged);
    if (!v.ok) return c.json({ error: v.error }, 400);
    const data = { teacherId: v.teacherId, timeSlot: v.timings };
    if (b.name !== undefined) data.name = String(b.name).trim();
    if (b.schedule !== undefined) data.schedule = normalizeTimings(b.schedule);
    if (b.order !== undefined) data.order = b.order;
    await update(c.env.DB, 'ClassLevel', id, data);
    return c.json(await groupView(c.env, await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [id])));
  });

  // ── Center structure view (courses -> groups -> learner counts) ───────────
  app.get('/api/centers/:id/structure', requireAuth(), async (c) => {
    const schoolId = c.req.param('id');
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    return c.json(await centerStructure(c.env, schoolId));
  });
}

export function registerAcademics(app) {
  registerCenterStructure(app);

  // ═══════════ SUBJECTS (catalog per school) ═══════════
  app.get('/api/subjects', requireAuth(), async (c) => {
    const schoolId = c.req.query('schoolId');
    if (!schoolId) return c.json({ error: 'schoolId required' }, 400);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const rows = await all(c.env.DB, 'SELECT * FROM Subject WHERE schoolId = ? AND active = 1 ORDER BY name ASC', [schoolId]);
    return c.json(rows);
  });

  app.post('/api/subjects', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: (await c.req.raw.clone().json()).schoolId }); if (deny) return deny; }
    const b = await c.req.json();
    if (!b.schoolId || !b.name) return c.json({ error: 'schoolId and name are required' }, 400);
    if (await schoolIsCenter(c.env, b.schoolId)) return c.json({ error: 'Subjects are for schools, not education centers.' }, 400);
    const id = uuid();
    await insert(c.env.DB, 'Subject', {
      id, schoolId: b.schoolId, name: b.name,
      scaleType: b.scaleType || 'percent', maxScore: b.maxScore ?? 100,
      passThreshold: b.passThreshold ?? 50,
      letterBands: b.letterBands ? (typeof b.letterBands === 'string' ? b.letterBands : JSON.stringify(b.letterBands)) : null,
      affectsPromotion: b.affectsPromotion === false ? 0 : 1,
      weight: b.weight ?? 1, active: 1, createdAt: nowIso(),
    });
    return c.json(await one(c.env.DB, 'SELECT * FROM Subject WHERE id = ?', [id]), 201);
  });

  app.patch('/api/subjects/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'subject', c.req.param('id')) }); if (deny) return deny; }
    const id = c.req.param('id'); const b = { ...(await c.req.json()) };
    if (b.letterBands && typeof b.letterBands !== 'string') b.letterBands = JSON.stringify(b.letterBands);
    if (b.affectsPromotion !== undefined) b.affectsPromotion = b.affectsPromotion ? 1 : 0;
    delete b.id; delete b.schoolId;
    await update(c.env.DB, 'Subject', id, b);
    return c.json(await one(c.env.DB, 'SELECT * FROM Subject WHERE id = ?', [id]));
  });

  app.delete('/api/subjects/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'subject', c.req.param('id')) }); if (deny) return deny; }
    // soft-delete so historical marks keep their subject reference
    await update(c.env.DB, 'Subject', c.req.param('id'), { active: 0 });
    return c.body(null, 204);
  });

  // ═══════════ CLASS-SUBJECTS (attach subject to a class grade) ═══════════
  // Returns the effective config merged from subject defaults + class overrides.
  app.get('/api/class-subjects', requireAuth(), async (c) => {
    const classId = c.req.query('classId');
    if (!classId) return c.json({ error: 'classId required' }, 400);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    // Subjects are set per SEMESTER (schools). ?semesterId, else the current one.
    const semesterId = c.req.query('semesterId') || await defaultSemesterForSchool(c.env, cls.schoolId);
    const rows = semesterId
      ? await all(c.env.DB, `SELECT * FROM ClassSubject cs WHERE cs.classId = ? AND ${CS_IN_SEM}`, [classId, semesterId])
      : await all(c.env.DB, 'SELECT * FROM ClassSubject WHERE classId = ?', [classId]);
    const out = [];
    for (const cs of rows) {
      const subj = await one(c.env.DB, 'SELECT * FROM Subject WHERE id = ?', [cs.subjectId]);
      if (!subj) continue;
      // Linked curriculum document (from the curriculum library), if any.
      const curriculum = cs.curriculumId
        ? await one(c.env.DB, 'SELECT id, title, fileUrl FROM Curriculum WHERE id = ?', [cs.curriculumId])
        : null;
      // The single assigned teacher (schools: one per subject per class).
      const t = await one(c.env.DB, 'SELECT p.id, p.fullName FROM ClassSubjectTeacher cst JOIN Person p ON p.id = cst.teacherId WHERE cst.classSubjectId = ? LIMIT 1', [cs.id]);
      out.push({ ...cs, subjectName: subj.name, subject: subj, curriculum, effective: effective(cs, subj), teacherId: t?.id || null, teacherName: t?.fullName || null });
    }
    out.sort((a, b2) => a.subjectName.localeCompare(b2.subjectName));
    return c.json(out);
  });

  app.post('/api/class-subjects', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', (await c.req.raw.clone().json()).classId) }); if (deny) return deny; }
    const b = await c.req.json();
    if (!b.classId || !b.subjectId) return c.json({ error: 'classId and subjectId are required' }, 400);
    const clsRow = await one(c.env.DB, 'SELECT schoolId FROM ClassLevel WHERE id = ?', [b.classId]);
    const semesterId = b.semesterId || await defaultSemesterForSchool(c.env, clsRow?.schoolId);
    if (semesterId) {
      const sm = await one(c.env.DB, 'SELECT name, finalizedAt FROM Semester WHERE id = ?', [semesterId]);
      if (sm?.finalizedAt) return c.json({ error: `${sm.name} is finalized — its subjects can no longer change.` }, 423);
    }
    // Whole-year subjects apply to every semester of the year; otherwise the
    // subject belongs to this semester only.
    const yearId = semesterId ? (await one(c.env.DB, 'SELECT schoolYearId FROM Semester WHERE id = ?', [semesterId]))?.schoolYearId : null;
    const wholeYear = !!b.wholeYear && !!yearId;
    const clash = await subjectClash(c.env, b.classId, b.subjectId, yearId, wholeYear ? null : semesterId);
    if (clash) return c.json({ error: clash }, 409);
    const id = uuid();
    await insert(c.env.DB, 'ClassSubject', {
      id, classId: b.classId, subjectId: b.subjectId, semesterId: wholeYear ? null : (semesterId || null), schoolYearId: yearId || null,
      scaleType: b.scaleType || null,
      maxScore: b.maxScore ?? null,
      curriculumId: b.curriculumId || null,
      passThreshold: b.passThreshold ?? null,
      affectsPromotion: b.affectsPromotion === undefined || b.affectsPromotion === null ? null : (b.affectsPromotion ? 1 : 0),
      weight: b.weight ?? null,
      letterBands: b.letterBands ? (typeof b.letterBands === 'string' ? b.letterBands : JSON.stringify(b.letterBands)) : null,
      createdAt: nowIso(),
    });
    return c.json(await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [id]), 201);
  });

  // Change a subject between "whole year" and "this semester only".
  app.post('/api/class-subjects/:id/scope', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'classSubject', c.req.param('id')) }); if (deny) return deny; }
    const cs = await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [c.req.param('id')]);
    if (!cs) return c.json({ error: 'Not found' }, 404);
    const b = await c.req.json();
    const res = await setSubjectScope(c.env, cs, !!b.wholeYear, b.semesterId || null);
    if (res.error) return c.json({ error: res.error }, res.status || 409);
    return c.json(await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [cs.id]));
  });

  // Make every "this semester only" subject of a class (in a semester) whole-year.
  app.post('/api/class-subjects/share-year', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    if (!b.classId || !b.semesterId) return c.json({ error: 'classId and semesterId required' }, 400);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', b.classId) }); if (deny) return deny; }
    const rows = await all(c.env.DB, 'SELECT * FROM ClassSubject WHERE classId = ? AND semesterId = ?', [b.classId, b.semesterId]);
    let shared = 0; const skipped = [];
    for (const cs of rows) {
      const r = await setSubjectScope(c.env, cs, true, null);
      if (r.error) { const su = await one(c.env.DB, 'SELECT name FROM Subject WHERE id = ?', [cs.subjectId]); skipped.push(`${su?.name || 'Subject'}: ${r.error}`); } else shared++;
    }
    return c.json({ shared, skipped });
  });

  // Copy a class's subject setup from one semester to another (settings,
  // curriculum, teacher and grade components — no grades). Existing subjects
  // in the target semester are left alone.
  app.post('/api/class-subjects/copy', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    if (!b.classId || !b.fromSemesterId || !b.toSemesterId) return c.json({ error: 'classId, fromSemesterId and toSemesterId required' }, 400);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', b.classId) }); if (deny) return deny; }
    const to = await one(c.env.DB, 'SELECT name, finalizedAt FROM Semester WHERE id = ?', [b.toSemesterId]);
    if (!to) return c.json({ error: 'Semester not found' }, 404);
    if (to.finalizedAt) return c.json({ error: `${to.name} is finalized.` }, 423);
    const src = await all(c.env.DB, 'SELECT * FROM ClassSubject WHERE classId = ? AND semesterId = ?', [b.classId, b.fromSemesterId]);
    let copied = 0, skipped = 0;
    for (const cs of src) {
      const ex = await one(c.env.DB, `SELECT cs.id FROM ClassSubject cs WHERE cs.classId = ? AND cs.subjectId = ? AND ${CS_IN_SEM}`, [b.classId, cs.subjectId, b.toSemesterId]);
      if (ex) { skipped++; continue; }
      const id = uuid();
      const { id: _o, createdAt: _c, ...rest } = cs;
      await insert(c.env.DB, 'ClassSubject', { ...rest, id, semesterId: b.toSemesterId, createdAt: nowIso() });
      for (const t of await all(c.env.DB, 'SELECT teacherId FROM ClassSubjectTeacher WHERE classSubjectId = ?', [cs.id])) {
        await insert(c.env.DB, 'ClassSubjectTeacher', { id: uuid(), classSubjectId: id, teacherId: t.teacherId, createdAt: nowIso() });
      }
      for (const gc of await all(c.env.DB, 'SELECT * FROM GradeComponent WHERE classSubjectId = ?', [cs.id])) {
        const { id: _g, createdAt: _gc, ...grest } = gc;
        await insert(c.env.DB, 'GradeComponent', { ...grest, id: uuid(), classSubjectId: id, createdAt: nowIso() });
      }
      copied++;
    }
    return c.json({ copied, skipped });
  });

  app.patch('/api/class-subjects/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'classSubject', c.req.param('id')) }); if (deny) return deny; }
    { const sm = await one(c.env.DB, 'SELECT sm.name, sm.finalizedAt FROM ClassSubject cs JOIN Semester sm ON sm.id = cs.semesterId WHERE cs.id = ?', [c.req.param('id')]); if (sm?.finalizedAt) return c.json({ error: `${sm.name} is finalized — its subjects can no longer change.` }, 423); }
    const id = c.req.param('id'); const b = { ...(await c.req.json()) };
    if (b.letterBands && typeof b.letterBands !== 'string') b.letterBands = JSON.stringify(b.letterBands);
    if (b.affectsPromotion !== undefined && b.affectsPromotion !== null) b.affectsPromotion = b.affectsPromotion ? 1 : 0;
    delete b.id; delete b.classId; delete b.subjectId; delete b.semesterId;
    await update(c.env.DB, 'ClassSubject', id, b);
    return c.json(await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [id]));
  });

  app.delete('/api/class-subjects/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'classSubject', c.req.param('id')) }); if (deny) return deny; }
    { const sm = await one(c.env.DB, 'SELECT sm.name, sm.finalizedAt FROM ClassSubject cs JOIN Semester sm ON sm.id = cs.semesterId WHERE cs.id = ?', [c.req.param('id')]); if (sm?.finalizedAt) return c.json({ error: `${sm.name} is finalized — its subjects can no longer change.` }, 423); }
    await del(c.env.DB, 'ClassSubject', c.req.param('id'));
    return c.body(null, 204);
  });

  // ═══════════ CLASS-SUBJECT TEACHERS (who teaches each subject in a class) ═══════════
  // A teacher can teach several subjects; a subject can have several teachers.
  app.get('/api/class-subject-teachers', requireAuth(), async (c) => {
    const classSubjectId = c.req.query('classSubjectId');
    if (!classSubjectId) return c.json({ error: 'classSubjectId required' }, 400);
    const rows = await all(c.env.DB, 'SELECT * FROM ClassSubjectTeacher WHERE classSubjectId = ?', [classSubjectId]);
    for (const r of rows) { const p = await one(c.env.DB, 'SELECT id, fullName FROM Person WHERE id = ?', [r.teacherId]); r.teacherName = p?.fullName || null; }
    return c.json(rows);
  });

  app.post('/api/class-subject-teachers', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'classSubject', (await c.req.raw.clone().json()).classSubjectId) }); if (deny) return deny; }
    const b = await c.req.json();
    if (!b.classSubjectId || !b.teacherId) return c.json({ error: 'classSubjectId and teacherId required' }, 400);
    { const tp = await one(c.env.DB, 'SELECT fullName, teacherLeftAt FROM Person WHERE id = ?', [b.teacherId]); if (tp?.teacherLeftAt) return c.json({ error: `${tp.fullName} is no longer a teacher.` }, 422); }
    // Schools: exactly ONE teacher per subject in a class — assigning replaces.
    // Remove-others + insert run as ONE batch, so two people assigning different
    // teachers at the same moment still end with exactly one teacher.
    const exists = await one(c.env.DB, 'SELECT * FROM ClassSubjectTeacher WHERE classSubjectId = ? AND teacherId = ?', [b.classSubjectId, b.teacherId]);
    await txn(c.env.DB)
      .run('DELETE FROM ClassSubjectTeacher WHERE classSubjectId = ? AND teacherId != ?', [b.classSubjectId, b.teacherId])
      .run('INSERT OR IGNORE INTO ClassSubjectTeacher (id, classSubjectId, teacherId, createdAt) VALUES (?, ?, ?, ?)', [uuid(), b.classSubjectId, b.teacherId, nowIso()])
      .commit();
    const row = await one(c.env.DB, 'SELECT * FROM ClassSubjectTeacher WHERE classSubjectId = ? AND teacherId = ?', [b.classSubjectId, b.teacherId]);
    return c.json(row, exists ? 200 : 201);
  });

  app.delete('/api/class-subject-teachers/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'classSubjectTeacher', c.req.param('id')) }); if (deny) return deny; }
    await del(c.env.DB, 'ClassSubjectTeacher', c.req.param('id'));
    return c.body(null, 204);
  });

  // ═══════════ GRADE COMPONENTS (per ClassSubject: exam, quizzes, ...) ═══════════
  app.get('/api/grade-components', requireAuth(), async (c) => {
    const classSubjectId = c.req.query('classSubjectId');
    if (!classSubjectId) return c.json({ error: 'classSubjectId required' }, 400);
    const cs = await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [classSubjectId]);
    if (!cs) return c.json({ error: 'Not found' }, 404);
    const comps = await all(c.env.DB, 'SELECT * FROM GradeComponent WHERE classSubjectId = ? ORDER BY "order" ASC, createdAt ASC', [classSubjectId]);
    return c.json({ weightMode: cs.weightMode || 'percent', components: comps });
  });

  // Set the weighting mode for a class-subject ('percent' | 'points').
  app.patch('/api/class-subjects/:id/weight-mode', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'classSubject', c.req.param('id')) }); if (deny) return deny; }
    const b = await c.req.json();
    const mode = b.weightMode === 'points' ? 'points' : 'percent';
    await update(c.env.DB, 'ClassSubject', c.req.param('id'), { weightMode: mode });
    return c.json({ weightMode: mode });
  });

  app.post('/api/grade-components', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'classSubject', (await c.req.raw.clone().json()).classSubjectId) }); if (deny) return deny; }
    const b = await c.req.json();
    if (!b.classSubjectId || !b.name) return c.json({ error: 'classSubjectId and name required' }, 400);
    // In percent mode, component weights may not exceed 100 in total.
    const csRow = await one(c.env.DB, 'SELECT weightMode FROM ClassSubject WHERE id = ?', [b.classSubjectId]);
    if ((csRow?.weightMode || 'percent') === 'percent') {
      const cur = (await one(c.env.DB, 'SELECT COALESCE(SUM(weight),0) AS t FROM GradeComponent WHERE classSubjectId = ?', [b.classSubjectId]))?.t || 0;
      const nw = Number(b.weight ?? 0);
      if (cur + nw > 100.001) return c.json({ error: `Percent weights can't exceed 100% (current ${cur}% + ${nw}% = ${cur + nw}%). Switch to Points mode or lower the weight.` }, 400);
    }
    const id = uuid();
    await insert(c.env.DB, 'GradeComponent', {
      id, classSubjectId: b.classSubjectId, name: b.name,
      weight: Number(b.weight ?? 0), maxScore: Number(b.maxScore ?? 100),
      // 'single' (default) = ONE value per student; average/best/latest = several entries.
      entryMode: ['single', 'average', 'best', 'latest'].includes(b.entryMode) ? b.entryMode : 'single',
      bestN: b.bestN != null ? Number(b.bestN) : null,
      order: b.order ?? 0, createdAt: nowIso(),
    });
    return c.json(await one(c.env.DB, 'SELECT * FROM GradeComponent WHERE id = ?', [id]), 201);
  });

  app.patch('/api/grade-components/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'component', c.req.param('id')) }); if (deny) return deny; }
    const b = { ...(await c.req.json()) }; delete b.id; delete b.classSubjectId;
    if (b.entryMode && !['single', 'average', 'best', 'latest'].includes(b.entryMode)) delete b.entryMode;
    // Percent-mode weight cap (excluding this component's own current weight).
    if (b.weight != null) {
      const gc = await one(c.env.DB, 'SELECT * FROM GradeComponent WHERE id = ?', [c.req.param('id')]);
      if (gc) {
        const csRow = await one(c.env.DB, 'SELECT weightMode FROM ClassSubject WHERE id = ?', [gc.classSubjectId]);
        if ((csRow?.weightMode || 'percent') === 'percent') {
          const others = (await one(c.env.DB, 'SELECT COALESCE(SUM(weight),0) AS t FROM GradeComponent WHERE classSubjectId = ? AND id != ?', [gc.classSubjectId, gc.id]))?.t || 0;
          if (others + Number(b.weight) > 100.001) return c.json({ error: `Percent weights can't exceed 100% (others ${others}% + ${b.weight}%).` }, 400);
        }
      }
    }
    await update(c.env.DB, 'GradeComponent', c.req.param('id'), b);
    const gc = await one(c.env.DB, 'SELECT * FROM GradeComponent WHERE id = ?', [c.req.param('id')]);
    // How the entries are counted changed → refresh every saved subject score that uses them.
    if (gc && ('entryMode' in b || 'bestN' in b || 'maxScore' in b || 'weight' in b)) {
      const pairs = await all(c.env.DB, 'SELECT DISTINCT studentId, semesterId FROM MarkItem WHERE componentId = ?', [gc.id]);
      for (const p of pairs) await recomputeSubjectMark(c.env, gc.classSubjectId, p.studentId, p.semesterId, c.get('user').id);
    }
    return c.json(gc);
  });

  app.delete('/api/grade-components/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'component', c.req.param('id')) }); if (deny) return deny; }
    const id = c.req.param('id');
    for (const mi of await all(c.env.DB, 'SELECT id FROM MarkItem WHERE componentId = ?', [id])) await del(c.env.DB, 'MarkItem', mi.id);
    await del(c.env.DB, 'GradeComponent', id);
    return c.body(null, 204);
  });

  // ═══════════ SCHOOL YEARS + SEMESTERS ═══════════
  app.get('/api/school-years', requireAuth(), async (c) => {
    let schoolId = c.req.query('schoolId');
    // ?classId= is accepted too (forms that only know the class).
    if (!schoolId && c.req.query('classId')) schoolId = (await one(c.env.DB, 'SELECT schoolId FROM ClassLevel WHERE id = ?', [c.req.query('classId')]))?.schoolId;
    if (!schoolId) return c.json({ error: 'schoolId required' }, 400);
    const years = await all(c.env.DB, 'SELECT * FROM SchoolYear WHERE schoolId = ? ORDER BY startDate DESC, name DESC', [schoolId]);
    for (const y of years) y.semesters = await all(c.env.DB, 'SELECT * FROM Semester WHERE schoolYearId = ? ORDER BY "order" ASC', [y.id]);
    return c.json(years);
  });

  app.post('/api/school-years', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: (await c.req.raw.clone().json()).schoolId }); if (deny) return deny; }
    const b = await c.req.json();
    if (!b.schoolId || !b.name) return c.json({ error: 'schoolId and name required' }, 400);
    // One school year per name per school, and no overlapping year dates.
    const name = String(b.name).trim();
    const dup = await one(c.env.DB, 'SELECT id FROM SchoolYear WHERE schoolId = ? AND LOWER(TRIM(name)) = LOWER(?) LIMIT 1', [b.schoolId, name]);
    if (dup) return c.json({ error: `This school already has a year named "${name}".` }, 409);
    if (b.startDate && b.endDate) {
      if (b.startDate > b.endDate) return c.json({ error: 'The end date must be after the start date.' }, 422);
      const ov = await one(c.env.DB,
        'SELECT name, startDate, endDate FROM SchoolYear WHERE schoolId = ? AND startDate IS NOT NULL AND endDate IS NOT NULL AND startDate <= ? AND endDate >= ? LIMIT 1',
        [b.schoolId, b.endDate, b.startDate]);
      if (ov) return c.json({ error: `These dates overlap the year ${ov.name} (${ov.startDate} → ${ov.endDate}).` }, 409);
    }
    b.name = name;
    const id = uuid();
    await insert(c.env.DB, 'SchoolYear', { id, schoolId: b.schoolId, name: b.name, startDate: b.startDate || null, endDate: b.endDate || null, active: b.active === false ? 0 : 1, createdAt: nowIso() });
    // optional: create semesters inline
    if (Array.isArray(b.semesters)) {
      // Each semester needs its own start/end dates (checked once the year exists).
      for (const sm of b.semesters) {
        if (!sm.startDate || !sm.endDate) { await del(c.env.DB, 'SchoolYear', id); return c.json({ error: 'Each semester needs a start and end date.' }, 422); }
      }
      let o = 1;
      for (const sm of b.semesters) {
        const bad = await validateSemesterDates(c.env, { schoolYearId: id, startDate: sm.startDate, endDate: sm.endDate });
        if (bad) { await run(c.env.DB, 'DELETE FROM Semester WHERE schoolYearId = ?', [id]); await del(c.env.DB, 'SchoolYear', id); return c.json({ error: `${sm.name || 'Semester'}: ${bad}` }, 422); }
        await insert(c.env.DB, 'Semester', { id: uuid(), schoolYearId: id, name: sm.name || `Semester ${o}`, order: sm.order ?? o++, startDate: sm.startDate || null, endDate: sm.endDate || null, createdAt: nowIso() });
      }
    }
    const y = await one(c.env.DB, 'SELECT * FROM SchoolYear WHERE id = ?', [id]);
    y.semesters = await all(c.env.DB, 'SELECT * FROM Semester WHERE schoolYearId = ? ORDER BY "order" ASC', [id]);
    return c.json(y, 201);
  });

  app.post('/api/semesters', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'year', (await c.req.raw.clone().json()).schoolYearId) }); if (deny) return deny; }
    const b = await c.req.json();
    if (!b.schoolYearId || !b.name) return c.json({ error: 'schoolYearId and name required' }, 400);
    const bad = await validateSemesterDates(c.env, { schoolYearId: b.schoolYearId, startDate: b.startDate, endDate: b.endDate });
    if (bad) return c.json({ error: bad }, 422);
    const id = uuid();
    await insert(c.env.DB, 'Semester', { id, schoolYearId: b.schoolYearId, name: b.name, order: b.order ?? 1, startDate: b.startDate || null, endDate: b.endDate || null, createdAt: nowIso() });
    await retagAttendance(c.env, id);
    return c.json(await one(c.env.DB, 'SELECT * FROM Semester WHERE id = ?', [id]), 201);
  });

  // Edit a semester's name / dates (not once finalized).
  app.patch('/api/semesters/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'semester', c.req.param('id')) }); if (deny) return deny; }
    const sm = await one(c.env.DB, 'SELECT * FROM Semester WHERE id = ?', [c.req.param('id')]);
    if (!sm) return c.json({ error: 'Not found' }, 404);
    if (sm.finalizedAt) return c.json({ error: 'This semester is finalized. Reopen it first.' }, 423);
    const b = await c.req.json();
    const startDate = 'startDate' in b ? (b.startDate || null) : sm.startDate;
    const endDate = 'endDate' in b ? (b.endDate || null) : sm.endDate;
    const bad = await validateSemesterDates(c.env, { schoolYearId: sm.schoolYearId, startDate, endDate, excludeId: sm.id });
    if (bad) return c.json({ error: bad }, 422);
    const data = { startDate, endDate };
    if (b.name) data.name = String(b.name).trim();
    await update(c.env.DB, 'Semester', sm.id, data);
    await retagAttendance(c.env, sm.id);
    return c.json(await one(c.env.DB, 'SELECT * FROM Semester WHERE id = ?', [sm.id]));
  });

  // Finalize: closes the semester (attendance + grades locked). Reopen undoes it.
  app.post('/api/semesters/:id/finalize', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'semester', c.req.param('id')) }); if (deny) return deny; }
    const sm = await one(c.env.DB, 'SELECT * FROM Semester WHERE id = ?', [c.req.param('id')]);
    if (!sm) return c.json({ error: 'Not found' }, 404);
    if (!sm.startDate || !sm.endDate) return c.json({ error: 'Set the semester dates first.' }, 422);
    // Every grade must be in — only an admin may finalize anyway (force).
    const b = await c.req.json().catch(() => ({}));
    const miss = await missingGrades(c.env, sm.id);
    if (miss && miss.total > 0) {
      const isAdmin = rolesOf(c.get('user')).includes('admin');
      if (!b.force) return c.json({ error: `${miss.total} grade(s) are still missing in ${sm.name}.`, missing: miss.total, classes: miss.classes.length, canForce: isAdmin }, 409);
      if (!isAdmin) return c.json({ error: 'Only an admin can finalize a semester with missing grades.' }, 403);
    }
    await update(c.env.DB, 'Semester', sm.id, { finalizedAt: nowIso(), finalizedById: c.get('user').id });
    return c.json(await one(c.env.DB, 'SELECT * FROM Semester WHERE id = ?', [sm.id]));
  });
  // Missing grades of a semester (per class → subject → students).
  app.get('/api/semesters/:id/missing-grades', requireAuth(), async (c) => {
    const res = await missingGrades(c.env, c.req.param('id'));
    if (!res) return c.json({ error: 'Not found' }, 404);
    const user = c.get('user'); const roles = rolesOf(user);
    // A teacher (with no wider role) sees ONLY the subjects they teach — in any
    // school where they teach, even one outside their assigned schools.
    const teacherOnly = roles.includes('teacher') && !roles.some((r) => ['admin', 'team_member', 'viewer', 'resident', 'priest', 'principal'].includes(r));
    const { subjectTeachers, ...out } = res;
    if (teacherOnly) {
      const pid = await personIdOf(c.env, user);
      out.classes = res.classes
        .map((cl) => ({ ...cl, subjects: cl.subjects.filter((su) => su.teacherId === pid) }))
        .filter((cl) => cl.subjects.length);
      out.total = out.classes.reduce((n, cl) => n + cl.subjects.reduce((m, su) => m + su.students.length, 0), 0);
      out.subjectCount = subjectTeachers.filter((t) => t === pid).length;
      out.mineOnly = true;
      const teachesHere = out.subjectCount > 0 || !!(await one(c.env.DB,
        `SELECT 1 FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId
          WHERE cst.teacherId = ? AND cl.schoolId = ? LIMIT 1`, [pid, res.semester.schoolId]));
      if (!teachesHere && !canSchool(await resolveScope(c.env, user), res.semester.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
      return c.json(out);
    }
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, res.semester.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    return c.json(out);
  });
  app.post('/api/semesters/:id/reopen', requireAuth(), async (c) => {
    if (!rolesOf(c.get('user')).includes('admin')) return c.json({ error: 'Only an admin can reopen a semester.' }, 403);
    await update(c.env.DB, 'Semester', c.req.param('id'), { finalizedAt: null, finalizedById: null });
    return c.json(await one(c.env.DB, 'SELECT * FROM Semester WHERE id = ?', [c.req.param('id')]));
  });

  // Flat semester list of a school with status (upcoming/current/ended/finalized).
  app.get('/api/schools/:id/semesters', requireAuth(), async (c) => {
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, c.req.param('id'))) return c.json({ error: 'Outside your scope' }, 403);
    const list = await schoolSemesters(c.env, c.req.param('id'));
    return c.json({ semesters: list, currentId: list.find((x) => x.status === 'current')?.id || null });
  });

  app.delete('/api/semesters/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'semester', c.req.param('id')) }); if (deny) return deny; }
    await del(c.env.DB, 'Semester', c.req.param('id'));
    return c.body(null, 204);
  });
  app.delete('/api/school-years/:id', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'year', c.req.param('id')) }); if (deny) return deny; }
    const id = c.req.param('id');
    for (const sm of await all(c.env.DB, 'SELECT id FROM Semester WHERE schoolYearId = ?', [id])) await del(c.env.DB, 'Semester', sm.id);
    await del(c.env.DB, 'SchoolYear', id);
    return c.body(null, 204);
  });

  registerMarks(app);
  registerComponentMarks(app);
  registerPromotion(app);
  registerGradeReports(app);
}

// Re-attach a school's attendance sessions to the semester covering their date.
async function retagAttendance(env, semesterId) {
  const sm = await one(env.DB, 'SELECT sm.*, y.schoolId FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId WHERE sm.id = ?', [semesterId]);
  if (!sm || !sm.startDate || !sm.endDate) return;
  await run(env.DB, 'UPDATE AttendanceSession SET semesterId = NULL WHERE semesterId = ?', [sm.id]);
  await run(env.DB, 'UPDATE AttendanceSession SET semesterId = ? WHERE schoolId = ? AND sessionDate >= ? AND sessionDate <= ?', [sm.id, sm.schoolId, sm.startDate, sm.endDate]);
}

// Grades still missing in a semester for a school: every current student ×
// every subject of their class. A component subject counts as missing for a
// student when any of its components has no entry yet.
export async function missingGrades(env, semesterId) {
  const sm = await one(env.DB, 'SELECT sm.*, y.schoolId, y.name AS yearName FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId WHERE sm.id = ?', [semesterId]);
  if (!sm) return null;
  // Counts that explain an empty list (no subjects vs. no students that semester).
  let subjectCount = 0; const studentIds = new Set(); let subjectTeachers = [];
  const [rows, marks, comps, items] = await Promise.all([
    all(env.DB,
      `SELECT cl.id AS classId, cl.name AS className, cs.id AS classSubjectId, su.name AS subject,
              (SELECT p.fullName FROM ClassSubjectTeacher cst JOIN Person p ON p.id = cst.teacherId WHERE cst.classSubjectId = cs.id LIMIT 1) AS teacherName,
              (SELECT cst.teacherId FROM ClassSubjectTeacher cst WHERE cst.classSubjectId = cs.id LIMIT 1) AS teacherId
         FROM ClassLevel cl
         JOIN ClassSubject cs ON cs.classId = cl.id AND ${CS_IN_SEM}
         JOIN Subject su ON su.id = cs.subjectId AND su.active = 1
        WHERE cl.schoolId = ?
        ORDER BY cl."order", cl.name, su.name`, [semesterId, sm.schoolId]).then(async (subs) => {
      // Students who were in each class that semester and had joined by its end.
      const byClass = new Map();
      for (const r of subs) if (!byClass.has(r.classId)) byClass.set(r.classId, await classRoster(env, r.classId, { semesterId }));
      subjectCount = subs.length;
      subjectTeachers = subs.map((r) => r.teacherId || null);
      for (const list of byClass.values()) for (const st of list) studentIds.add(st.id);
      return subs.flatMap((r) => byClass.get(r.classId).map((st) => ({ ...r, studentId: st.id, studentName: st.fullName })));
    }),
    all(env.DB, "SELECT studentId, classSubjectId FROM Mark WHERE semesterId = ? AND (score IS NOT NULL OR pct IS NOT NULL OR (letter IS NOT NULL AND letter <> ''))", [semesterId]),
    all(env.DB, 'SELECT gc.id, gc.classSubjectId, gc.name FROM GradeComponent gc JOIN ClassSubject cs ON cs.id = gc.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE cl.schoolId = ?', [sm.schoolId]),
    all(env.DB, 'SELECT DISTINCT componentId, studentId FROM MarkItem WHERE semesterId = ? AND score IS NOT NULL', [semesterId]),
  ]);
  const hasMark = new Set(marks.map((m) => `${m.studentId}|${m.classSubjectId}`));
  const compsBySubject = new Map();
  for (const cp of comps) { if (!compsBySubject.has(cp.classSubjectId)) compsBySubject.set(cp.classSubjectId, []); compsBySubject.get(cp.classSubjectId).push(cp); }
  const hasItem = new Set(items.map((i) => `${i.componentId}|${i.studentId}`));
  const classes = new Map();
  let total = 0;
  for (const r of rows) {
    const cps = compsBySubject.get(r.classSubjectId) || [];
    let missingParts = null;
    if (cps.length) {
      const miss = cps.filter((cp) => !hasItem.has(`${cp.id}|${r.studentId}`)).map((cp) => cp.name);
      if (!miss.length) continue;
      missingParts = miss;
    } else if (hasMark.has(`${r.studentId}|${r.classSubjectId}`)) continue;
    total++;
    if (!classes.has(r.classId)) classes.set(r.classId, { classId: r.classId, className: r.className, subjects: new Map() });
    const cl = classes.get(r.classId);
    if (!cl.subjects.has(r.classSubjectId)) cl.subjects.set(r.classSubjectId, { classSubjectId: r.classSubjectId, subject: r.subject, teacherName: r.teacherName, teacherId: r.teacherId, students: [] });
    cl.subjects.get(r.classSubjectId).students.push({ studentId: r.studentId, name: r.studentName, missing: missingParts });
  }
  return {
    semester: { id: sm.id, name: sm.name, yearName: sm.yearName, startDate: sm.startDate, endDate: sm.endDate, finalizedAt: sm.finalizedAt, schoolId: sm.schoolId },
    total,
    subjectCount,
    subjectTeachers,
    studentCount: studentIds.size,
    classes: [...classes.values()].map((c) => ({ ...c, subjects: [...c.subjects.values()] })),
  };
}

// Is this subject already on the class for the year (whole-year) or for the
// given semester? Returns an error message or null. excludeId skips a row.
async function subjectClash(env, classId, subjectId, yearId, semesterId, excludeId = null) {
  const rows = await all(env.DB,
    `SELECT cs.id, cs.semesterId, sm.name AS semName FROM ClassSubject cs LEFT JOIN Semester sm ON sm.id = cs.semesterId
      WHERE cs.classId = ? AND cs.subjectId = ? AND cs.id <> ?
        AND (cs.semesterId IS NULL AND (cs.schoolYearId IS NULL OR cs.schoolYearId = ?)
             OR cs.semesterId IN (SELECT id FROM Semester WHERE schoolYearId = ?))`,
    [classId, subjectId, excludeId || '__none__', yearId || '__none__', yearId || '__none__']);
  if (!rows.length) return null;
  const whole = rows.find((r) => !r.semesterId);
  if (whole) return 'That subject is already on this class for the whole year.';
  if (!semesterId) return `That subject is already set separately in ${rows.map((r) => r.semName).join(', ')} — remove those first to make it whole-year.`;
  const same = rows.find((r) => r.semesterId === semesterId);
  return same ? 'That subject is already attached to this class for this semester.' : null;
}

// Switch a class-subject between whole-year and one semester.
async function setSubjectScope(env, cs, wholeYear, semesterId) {
  const yearId = cs.schoolYearId || (cs.semesterId ? (await one(env.DB, 'SELECT schoolYearId FROM Semester WHERE id = ?', [cs.semesterId]))?.schoolYearId : null)
    || (semesterId ? (await one(env.DB, 'SELECT schoolYearId FROM Semester WHERE id = ?', [semesterId]))?.schoolYearId : null);
  if (!yearId) return { error: 'Set up the school year and semesters first.', status: 422 };
  if (wholeYear) {
    if (!cs.semesterId && cs.schoolYearId) return { ok: true };
    const clash = await subjectClash(env, cs.classId, cs.subjectId, yearId, null, cs.id);
    if (clash) return { error: clash };
    await update(env.DB, 'ClassSubject', cs.id, { semesterId: null, schoolYearId: yearId });
    return { ok: true };
  }
  if (!semesterId) return { error: 'Pick the semester.', status: 400 };
  const other = await one(env.DB,
    `SELECT (SELECT COUNT(*) FROM Mark WHERE classSubjectId = ? AND semesterId <> ?) +
            (SELECT COUNT(*) FROM MarkItem mi JOIN GradeComponent gc ON gc.id = mi.componentId WHERE gc.classSubjectId = ? AND mi.semesterId <> ?) AS n`,
    [cs.id, semesterId, cs.id, semesterId]);
  if ((other?.n || 0) > 0) return { error: 'This subject already has grades in another semester, so it must stay whole-year.' };
  await update(env.DB, 'ClassSubject', cs.id, { semesterId, schoolYearId: yearId });
  return { ok: true };
}

// The Person a login account belongs to (ClassSubjectTeacher.teacherId is a
// Person id, not a User id).
async function personIdOf(env, user) {
  const u = await one(env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
  return u?.personId || user.id;
}

// A finalized semester is closed for grading.
async function semesterClosed(env, semesterId) {
  if (!semesterId) return null;
  const sm = await one(env.DB, 'SELECT name, finalizedAt FROM Semester WHERE id = ?', [semesterId]);
  return sm?.finalizedAt ? `${sm.name} is finalized — grades can no longer be changed.` : null;
}

// Grade-entry window (dated school semesters):
//   upcoming  → no grades yet (the semester hasn't started);
//   current   → enter / change freely;
//   ended     → only MISSING grades may be added; a grade already entered is
//               locked (an admin can still correct it);
//   finalized → read-only (semesterClosed).
async function gradeWindow(env, semesterId) {
  const sm = semesterId ? await one(env.DB, 'SELECT name, startDate, endDate, finalizedAt FROM Semester WHERE id = ?', [semesterId]) : null;
  return { sm, status: sm ? statusOf(sm) : null };
}
const notStartedMsg = (sm) => `${sm.name} hasn't started yet — grades can be entered from ${sm.startDate}.`;
const endedLockedMsg = (sm) => `${sm.name} has ended (${sm.endDate}) — grades already entered are locked. Only missing grades can still be added; ask an admin to correct one.`;
const isAdminUser = (c) => rolesOf(c.get('user')).includes('admin');

// ═══════════ MARKS ═══════════
function registerMarks(app) {
  // Roster: learners of a class + their marks for (semester) across the class's subjects.
  app.get('/api/marks/roster', requireAuth(), async (c) => {
    const classId = c.req.query('classId'); const semesterId = c.req.query('semesterId');
    if (!classId || !semesterId) return c.json({ error: 'classId and semesterId required' }, 400);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

    const csRows = await all(c.env.DB, `SELECT * FROM ClassSubject cs WHERE cs.classId = ? AND ${CS_IN_SEM}`, [classId, semesterId]);
    const subjects = [];
    for (const cs of csRows) {
      const subj = await one(c.env.DB, 'SELECT * FROM Subject WHERE id = ?', [cs.subjectId]);
      if (subj && subj.active) {
        const comps = await all(c.env.DB, 'SELECT id, name, weight, maxScore, entryMode, bestN FROM GradeComponent WHERE classSubjectId = ? ORDER BY "order" ASC, createdAt ASC', [cs.id]);
        subjects.push({ classSubjectId: cs.id, name: subj.name, subject: subj, effective: effective(cs, subj), weightMode: cs.weightMode || 'percent', components: comps });
      }
    }
    subjects.sort((a, b) => a.name.localeCompare(b.name));
    // Same rule as POST /api/marks: non-staff may only edit subjects they teach.
    {
      const roles = rolesOf(c.get('user'));
      const isStaff = roles.some((r) => ['admin', 'resident', 'priest'].includes(r));
      if (isStaff) subjects.forEach((su) => { su.canEdit = true; });
      else {
        const pid = await personIdOf(c.env, c.get('user'));
        const mine = new Set((await all(c.env.DB, `SELECT cst.classSubjectId FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId WHERE cst.teacherId = ? AND cs.classId = ?`, [pid, classId])).map((r) => r.classSubjectId));
        subjects.forEach((su) => { su.canEdit = mine.has(su.classSubjectId); });
      }
    }
    const students = (await classRoster(c.env, classId, { semesterId })).map((s) => ({ studentId: s.studentId, fullName: s.fullName, joinedDate: s.joinedDate }));
    const marks = await all(c.env.DB, 'SELECT * FROM Mark WHERE classId = ? AND semesterId = ?', [classId, semesterId]);
    const byKey = {}; for (const m of marks) byKey[`${m.studentId}:${m.classSubjectId}`] = m;
    // Component subjects: each part's score per student, so the grid can show
    // "earned so far out of the full grade" + how many parts are graded.
    const compIds = subjects.flatMap((su) => (su.components || []).map((cp) => cp.id));
    const itemsBy = {};
    if (compIds.length) {
      const items = await all(c.env.DB,
        `SELECT componentId, studentId, score, createdAt FROM MarkItem WHERE semesterId = ? AND componentId IN (${compIds.map(() => '?').join(',')}) ORDER BY createdAt ASC`,
        [semesterId, ...compIds]);
      for (const it of items) (itemsBy[`${it.studentId}:${it.componentId}`] ||= []).push(it);
    }
    const rows = students.map((st) => ({
      ...st,
      marks: subjects.map((su) => {
        const m = byKey[`${st.studentId}:${su.classSubjectId}`];
        const parts = (su.components || []).length
          ? su.components.map((cp) => ({ name: cp.name, weight: Number(cp.weight) || 0, pct: componentPct(cp, itemsBy[`${st.studentId}:${cp.id}`] || []) }))
          : null;
        return { classSubjectId: su.classSubjectId, score: m?.score ?? null, pct: m?.pct ?? null, letter: m?.letter ?? null, passed: m?.passed ?? null, parts };
      }),
    }));
    return c.json({ classId, semesterId, subjects, students: rows });
  });

  // Bulk upsert marks: { classId, semesterId, marks:[{studentId, classSubjectId, score}] }
  app.post('/api/marks', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_MARK_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    const { classId, semesterId, marks } = b;
    if (!classId || !semesterId || !Array.isArray(marks)) return c.json({ error: 'classId, semesterId and marks[] required' }, 400);
    { const closed = await semesterClosed(c.env, semesterId); if (closed) return c.json({ error: closed }, 423); }
    const win = await gradeWindow(c.env, semesterId);
    if (win.status === 'upcoming') return c.json({ error: notStartedMsg(win.sm) }, 423);
    const endedLock = win.status === 'ended' && !isAdminUser(c);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

    // A plain teacher (not admin/resident/priest) may only enter marks for the
    // subjects they are assigned to teach in this class. Staff roles bypass this.
    const roles = rolesOf(c.get('user'));
    const isStaff = roles.some((r) => ['admin', 'resident', 'priest'].includes(r));
    let allowedCs = null;
    if (!isStaff) {
      const rows = await all(c.env.DB,
        `SELECT cst.classSubjectId FROM ClassSubjectTeacher cst
         JOIN ClassSubject cs ON cs.id = cst.classSubjectId
         WHERE cst.teacherId = ? AND cs.classId = ?`,
        [await personIdOf(c.env, c.get('user')), classId]);
      allowedCs = new Set(rows.map((r) => r.classSubjectId));
    }

    // cache effective config per classSubjectId
    const effCache = {};
    async function effFor(csId) {
      if (effCache[csId]) return effCache[csId];
      const cs = await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [csId]);
      if (!cs || cs.classId !== classId) return null;
      const subj = await one(c.env.DB, 'SELECT * FROM Subject WHERE id = ?', [cs.subjectId]);
      if (!subj) return null;
      return (effCache[csId] = effective(cs, subj));
    }

    // Subjects that use grade components are computed from entries — reject a
    // direct single-score save for those.
    const compCache = {};
    async function hasComponents(csId) {
      if (compCache[csId] !== undefined) return compCache[csId];
      const n = (await one(c.env.DB, 'SELECT COUNT(*) AS n FROM GradeComponent WHERE classSubjectId = ?', [csId])).n || 0;
      return (compCache[csId] = n > 0);
    }

    let saved = 0; let locked = 0;
    for (const m of marks) {
      if (!m.studentId || !m.classSubjectId) continue;
      if (allowedCs && !allowedCs.has(m.classSubjectId)) {
        return c.json({ error: 'You can only enter marks for subjects you teach.' }, 403);
      }
      if (await hasComponents(m.classSubjectId)) {
        return c.json({ error: 'This subject uses grade components — enter marks via its components, not a single score.' }, 400);
      }
      const eff = await effFor(m.classSubjectId);
      if (!eff) return c.json({ error: `Subject not attached to this class: ${m.classSubjectId}` }, 400);
      const { pct, letter, passed } = normalize(m.score, eff);
      const existing = await one(c.env.DB, 'SELECT id, score, letter, pct FROM Mark WHERE studentId = ? AND classSubjectId = ? AND semesterId = ?', [m.studentId, m.classSubjectId, semesterId]);
      const had = existing && (existing.score != null || (existing.letter != null && existing.letter !== '') || existing.pct != null);
      if (had) {
        const same = eff.scaleType === 'letter' ? String(existing.letter || '') === String(letter || '') : Number(existing.score) === Number(m.score);
        if (same) continue;                 // unchanged → nothing to do
        if (endedLock) { locked++; continue; } // ended semester: entered grades are locked
      }
      const data = { schoolId: cls.schoolId, classId, classSubjectId: m.classSubjectId, studentId: m.studentId, semesterId, score: (m.score === '' || m.score == null) ? null : (eff.scaleType === 'letter' ? null : Number(m.score)), pct, letter, passed, enteredById: c.get('user').id, enteredAt: nowIso() };
      if (eff.scaleType === 'letter') data.score = null, data.letter = letter;
      if (existing) await update(c.env.DB, 'Mark', existing.id, data);
      else await insert(c.env.DB, 'Mark', { id: uuid(), ...data });
      saved++;
    }
    if (locked && !saved) return c.json({ error: endedLockedMsg(win.sm), locked }, 423);
    return c.json({ saved, locked, ...(locked ? { note: endedLockedMsg(win.sm) } : {}) });
  });
}

// ═══════════ ACCUMULATIVE % + PROMOTION ═══════════
// Weighted accumulative % for a student across a year's semesters.
// Exported so the platform-enhancements-v2 promotions flow (promotions.js,
// §13) can reuse the exact same marks→outcome derivation.
export async function computeAccumulative(env, studentId, classId, schoolYearId) {
  const sems = await all(env.DB, 'SELECT id FROM Semester WHERE schoolYearId = ?', [schoolYearId]);
  const semIds = sems.map((s) => s.id);
  if (!semIds.length) return { pct: null, perSubject: [], blockers: [], failed: [] };
  // Subjects are set per semester: gather the year's class-subjects (plus legacy
  // rows with no semester) and treat each SUBJECT once, using the latest
  // semester's settings and every semester's marks.
  const phS = semIds.map(() => '?').join(',');
  const allCs = await all(env.DB,
    `SELECT cs.*, IFNULL(sm.startDate, '') AS semStart FROM ClassSubject cs LEFT JOIN Semester sm ON sm.id = cs.semesterId
      WHERE cs.classId = ? AND (cs.semesterId IN (${phS}) OR (cs.semesterId IS NULL AND (cs.schoolYearId IS NULL OR cs.schoolYearId = ?))) ORDER BY semStart ASC`, [classId, ...semIds, schoolYearId]);
  const bySubject = new Map();
  for (const cs of allCs) { const g = bySubject.get(cs.subjectId) || { ids: [], cs: null }; g.ids.push(cs.id); g.cs = cs; bySubject.set(cs.subjectId, g); }
  const csRows = [...bySubject.values()].map((g) => ({ ...g.cs, _ids: g.ids }));
  const perSubject = []; const blockers = []; const failed = [];
  let wSum = 0, wPct = 0;
  for (const cs of csRows) {
    const subj = await one(env.DB, 'SELECT * FROM Subject WHERE id = ?', [cs.subjectId]);
    if (!subj) continue;
    const eff = effective(cs, subj);
    const ph = semIds.map(() => '?').join(',');
    const idPh = cs._ids.map(() => '?').join(',');
    const marks = await all(env.DB, `SELECT pct, passed FROM Mark WHERE studentId = ? AND classSubjectId IN (${idPh}) AND semesterId IN (${ph}) AND pct IS NOT NULL`, [studentId, ...cs._ids, ...semIds]);
    if (!marks.length) { perSubject.push({ classSubjectId: cs.id, subject: subj.name, pct: null, passed: null, affectsPromotion: eff.affectsPromotion, weight: eff.weight }); continue; }
    const avgPct = marks.reduce((a, m) => a + Number(m.pct), 0) / marks.length;
    // subject passes the year if its average pct meets the threshold on the % scale
    const threshPct = eff.scaleType === 'percent' ? eff.passThreshold
      : eff.scaleType === 'points' ? (eff.maxScore > 0 ? (eff.passThreshold / eff.maxScore) * 100 : 50)
      : eff.passThreshold; // letter threshold already on % scale
    // A component subject whose parts are not all graded keeps Mark.passed NULL:
    // its % is only "so far", so it can't pass or fail the year yet.
    const partial = marks.some((m) => m.passed == null);
    if (partial) {
      perSubject.push({ classSubjectId: cs.id, subject: subj.name, pct: Math.round(avgPct * 100) / 100, passed: null, partial: true, affectsPromotion: eff.affectsPromotion, weight: eff.weight, passPct: Math.round(threshPct * 100) / 100 });
      if (eff.affectsPromotion) { blockers.push(subj.name); failed.push({ classSubjectId: cs.id, subject: `${subj.name} (not all parts graded)`, pct: Math.round(avgPct * 100) / 100, passPct: Math.round(threshPct * 100) / 100, partial: true }); }
      continue;
    }
    const passed = avgPct >= threshPct ? 1 : 0;
    perSubject.push({ classSubjectId: cs.id, subject: subj.name, pct: Math.round(avgPct * 100) / 100, passed, affectsPromotion: eff.affectsPromotion, weight: eff.weight, passPct: Math.round(threshPct * 100) / 100 });
    wSum += eff.weight; wPct += eff.weight * avgPct;
    if (!passed && eff.affectsPromotion) { blockers.push(subj.name); failed.push({ classSubjectId: cs.id, subject: subj.name, pct: Math.round(avgPct * 100) / 100, passPct: Math.round(threshPct * 100) / 100 }); }
  }
  return { pct: wSum > 0 ? Math.round((wPct / wSum) * 100) / 100 : null, perSubject, blockers, failed };
}

// ═══════════ GRADE COMPONENTS: entries + roll-up into the cached Mark ═══════════
// Component score (0..100%) from its entries, per entryMode.
function componentPct(comp, items) {
  const vals = items.filter((x) => x.score != null && x.score !== '').map((x) => (comp.maxScore > 0 ? (Number(x.score) / comp.maxScore) * 100 : 0));
  if (!vals.length) return null;
  let picked = vals;
  if (comp.entryMode === 'latest' || comp.entryMode === 'single') picked = [vals[vals.length - 1]];
  else if (comp.entryMode === 'best') { const n = Math.max(1, Number(comp.bestN || 1)); picked = [...vals].sort((a, b) => b - a).slice(0, n); }
  const avg = picked.reduce((a, b) => a + b, 0) / picked.length;
  return Math.max(0, Math.min(100, avg));
}

// Recompute a student's subject % for a semester from its components, and
// write it into the cached Mark row (so reports/promotion stay unchanged).
async function recomputeSubjectMark(env, classSubjectId, studentId, semesterId, userId) {
  const cs = await one(env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [classSubjectId]);
  if (!cs) return;
  const subj = await one(env.DB, 'SELECT * FROM Subject WHERE id = ?', [cs.subjectId]);
  const eff = effective(cs, subj);
  const comps = await all(env.DB, 'SELECT * FROM GradeComponent WHERE classSubjectId = ?', [classSubjectId]);
  if (!comps.length) return; // no components → single-score Mark is managed elsewhere
  const mode = cs.weightMode || 'percent';
  let finalPct = null; let graded = 0;
  if (mode === 'points') {
    let earned = 0, max = 0;
    for (const comp of comps) {
      const items = await all(env.DB, 'SELECT * FROM MarkItem WHERE componentId = ? AND studentId = ? AND semesterId = ? ORDER BY createdAt ASC', [comp.id, studentId, semesterId]);
      const cp = componentPct(comp, items);
      if (cp == null) continue;            // ungraded component contributes nothing yet
      graded++;
      earned += (cp / 100) * Number(comp.weight);
      max += Number(comp.weight);
    }
    finalPct = max > 0 ? (earned / max) * 100 : null;
  } else {
    let wSum = 0, wAcc = 0;
    for (const comp of comps) {
      const items = await all(env.DB, 'SELECT * FROM MarkItem WHERE componentId = ? AND studentId = ? AND semesterId = ? ORDER BY createdAt ASC', [comp.id, studentId, semesterId]);
      const cp = componentPct(comp, items);
      if (cp == null) continue;
      graded++;
      wSum += Number(comp.weight); wAcc += Number(comp.weight) * cp;
    }
    finalPct = wSum > 0 ? wAcc / wSum : null;
  }
  if (finalPct == null) return;
  finalPct = Math.round(finalPct * 100) / 100;
  // pass judged on the subject's effective threshold, normalized to %
  const threshPct = eff.scaleType === 'percent' ? eff.passThreshold
    : eff.scaleType === 'points' ? (eff.maxScore > 0 ? (eff.passThreshold / eff.maxScore) * 100 : 50)
    : eff.passThreshold;
  // Pass/fail is only decided once EVERY part is graded (one part alone can't pass a subject).
  const passed = graded < comps.length ? null : (finalPct >= threshPct ? 1 : 0);
  const existing = await one(env.DB, 'SELECT id FROM Mark WHERE studentId = ? AND classSubjectId = ? AND semesterId = ?', [studentId, classSubjectId, semesterId]);
  const data = { schoolId: cs ? (await one(env.DB, 'SELECT schoolId FROM ClassLevel WHERE id = ?', [cs.classId]))?.schoolId : null, classId: cs.classId, classSubjectId, studentId, semesterId, score: null, pct: finalPct, letter: null, passed, enteredById: userId, enteredAt: nowIso() };
  if (existing) await update(env.DB, 'Mark', existing.id, data);
  else await insert(env.DB, 'Mark', { id: uuid(), ...data });
}

function registerComponentMarks(app) {
  // Roster for component-based entry: students × this component's entries for a semester.
  app.get('/api/component-marks/roster', requireAuth(), async (c) => {
    const componentId = c.req.query('componentId'); const semesterId = c.req.query('semesterId');
    if (!componentId || !semesterId) return c.json({ error: 'componentId and semesterId required' }, 400);
    const comp = await one(c.env.DB, 'SELECT * FROM GradeComponent WHERE id = ?', [componentId]);
    if (!comp) return c.json({ error: 'Component not found' }, 404);
    const cs = await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [comp.classSubjectId]);
    const scope = await resolveScope(c.env, c.get('user'));
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [cs.classId]);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const students = (await classRoster(c.env, cls, { semesterId })).map((s) => ({ studentId: s.studentId, fullName: s.fullName, joinedDate: s.joinedDate }));
    const rows = [];
    for (const st of students) {
      const items = await all(c.env.DB, 'SELECT id, label, score FROM MarkItem WHERE componentId = ? AND studentId = ? AND semesterId = ? ORDER BY createdAt ASC', [componentId, st.studentId, semesterId]);
      rows.push({ ...st, items, computedPct: componentPct(comp, items) });
    }
    return c.json({ component: comp, students: rows });
  });

  // Add one entry (e.g. "Quiz 2") for a student in a component.
  app.post('/api/component-marks', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!has(rolesOf(user), CAN_MARK_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    if (!b.componentId || !b.studentId || !b.semesterId) return c.json({ error: 'componentId, studentId, semesterId required' }, 400);
    { const closed = await semesterClosed(c.env, b.semesterId); if (closed) return c.json({ error: closed }, 423); }
    const win = await gradeWindow(c.env, b.semesterId);
    if (win.status === 'upcoming') return c.json({ error: notStartedMsg(win.sm) }, 423);
    if (win.status === 'ended' && !isAdminUser(c)) {
      const had = await one(c.env.DB, 'SELECT id FROM MarkItem WHERE componentId = ? AND studentId = ? AND semesterId = ? AND score IS NOT NULL LIMIT 1', [b.componentId, b.studentId, b.semesterId]);
      if (had) return c.json({ error: endedLockedMsg(win.sm) }, 423);
    }
    const comp = await one(c.env.DB, 'SELECT * FROM GradeComponent WHERE id = ?', [b.componentId]);
    if (!comp) return c.json({ error: 'Component not found' }, 404);
    const cs = await one(c.env.DB, 'SELECT * FROM ClassSubject WHERE id = ?', [comp.classSubjectId]);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [cs.classId]);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    // teacher gating: non-staff must teach this class-subject
    const roles = rolesOf(user);
    if (!roles.some((r) => ['admin', 'resident', 'priest'].includes(r))) {
      const t = await one(c.env.DB, 'SELECT id FROM ClassSubjectTeacher WHERE classSubjectId = ? AND teacherId = ?', [comp.classSubjectId, await personIdOf(c.env, user)]);
      if (!t) return c.json({ error: 'You can only enter marks for subjects you teach.' }, 403);
    }
    const max = Number(comp.maxScore) || 100;
    if (b.score !== '' && b.score != null) {
      const sc = Number(b.score);
      if (!Number.isFinite(sc) || sc < 0 || sc > max) return c.json({ error: `Score must be between 0 and ${max}.` }, 422);
    }
    // One-value component: saving replaces whatever was there.
    // (delete + insert in one batch: a double-click can't leave two values)
    const id = uuid();
    const t = txn(c.env.DB);
    if (comp.entryMode === 'single') t.run('DELETE FROM MarkItem WHERE componentId = ? AND studentId = ? AND semesterId = ?', [b.componentId, b.studentId, b.semesterId]);
    await t.insert('MarkItem', { id, componentId: b.componentId, studentId: b.studentId, semesterId: b.semesterId, label: b.label || null, score: (b.score === '' || b.score == null) ? null : Number(b.score), enteredById: user.id, enteredAt: nowIso(), createdAt: nowIso() });
    await t.commit();
    await recomputeSubjectMark(c.env, comp.classSubjectId, b.studentId, b.semesterId, user.id);
    return c.json(await one(c.env.DB, 'SELECT * FROM MarkItem WHERE id = ?', [id]), 201);
  });

  // Update or delete one entry.
  app.patch('/api/component-marks/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!has(rolesOf(user), CAN_MARK_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const mi = await one(c.env.DB, 'SELECT * FROM MarkItem WHERE id = ?', [c.req.param('id')]);
    if (!mi) return c.json({ error: 'Not found' }, 404);
    { const closed = await semesterClosed(c.env, mi.semesterId); if (closed) return c.json({ error: closed }, 423); }
    { const win = await gradeWindow(c.env, mi.semesterId); if (win.status === 'ended' && !isAdminUser(c)) return c.json({ error: endedLockedMsg(win.sm) }, 423); }
    {
      const roles = rolesOf(user);
      if (roles.some((r) => ['admin', 'resident', 'priest'].includes(r))) {
        const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'markItem', mi.id) }); if (deny) return deny;
      } else {
        const gc = await one(c.env.DB, 'SELECT classSubjectId FROM GradeComponent WHERE id = ?', [mi.componentId]);
        const t = await one(c.env.DB, 'SELECT id FROM ClassSubjectTeacher WHERE classSubjectId = ? AND teacherId = ?', [gc?.classSubjectId, await personIdOf(c.env, user)]);
        if (!t) return c.json({ error: 'You can only change marks for subjects you teach.' }, 403);
      }
    }
    const b = await c.req.json();
    const data = {};
    const comp = await one(c.env.DB, 'SELECT classSubjectId, maxScore FROM GradeComponent WHERE id = ?', [mi.componentId]);
    if ('score' in b) data.score = (b.score === '' || b.score == null) ? null : Number(b.score);
    if (data.score != null && (!Number.isFinite(data.score) || data.score < 0 || data.score > (Number(comp?.maxScore) || 100))) {
      return c.json({ error: `Score must be between 0 and ${Number(comp?.maxScore) || 100}.` }, 422);
    }
    if ('label' in b) data.label = b.label || null;
    await update(c.env.DB, 'MarkItem', mi.id, data);
    await recomputeSubjectMark(c.env, comp.classSubjectId, mi.studentId, mi.semesterId, user.id);
    return c.json(await one(c.env.DB, 'SELECT * FROM MarkItem WHERE id = ?', [mi.id]));
  });

  app.delete('/api/component-marks/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!has(rolesOf(user), CAN_MARK_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const mi = await one(c.env.DB, 'SELECT * FROM MarkItem WHERE id = ?', [c.req.param('id')]);
    if (!mi) return c.body(null, 204);
    { const closed = await semesterClosed(c.env, mi.semesterId); if (closed) return c.json({ error: closed }, 423); }
    { const win = await gradeWindow(c.env, mi.semesterId); if (win.status === 'ended' && !isAdminUser(c)) return c.json({ error: endedLockedMsg(win.sm) }, 423); }
    {
      const roles = rolesOf(user);
      if (roles.some((r) => ['admin', 'resident', 'priest'].includes(r))) {
        const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'markItem', mi.id) }); if (deny) return deny;
      } else {
        const gc = await one(c.env.DB, 'SELECT classSubjectId FROM GradeComponent WHERE id = ?', [mi.componentId]);
        const t = await one(c.env.DB, 'SELECT id FROM ClassSubjectTeacher WHERE classSubjectId = ? AND teacherId = ?', [gc?.classSubjectId, await personIdOf(c.env, user)]);
        if (!t) return c.json({ error: 'You can only change marks for subjects you teach.' }, 403);
      }
    }
    const comp = await one(c.env.DB, 'SELECT classSubjectId FROM GradeComponent WHERE id = ?', [mi.componentId]);
    await del(c.env.DB, 'MarkItem', mi.id);
    await recomputeSubjectMark(c.env, comp.classSubjectId, mi.studentId, mi.semesterId, user.id);
    return c.body(null, 204);
  });
}

function registerPromotion(app) {
  // Preview promotion decisions for a class in a school year (no writes).
  app.get('/api/promotion/preview', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_VIEW_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const classId = c.req.query('classId'); const schoolYearId = c.req.query('schoolYearId');
    if (!classId || !schoolYearId) return c.json({ error: 'classId and schoolYearId required' }, 400);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const nextClass = cls.level != null ? await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE schoolId = ? AND level = ?', [cls.schoolId, cls.level + 1]) : null;
    const students = await all(c.env.DB, 'SELECT id, fullName FROM Student WHERE classId = ? ORDER BY fullName ASC', [classId]);
    const rows = [];
    for (const st of students) {
      const acc = await computeAccumulative(c.env, st.id, classId, schoolYearId);
      rows.push({ studentId: st.id, fullName: st.fullName, accumulativePct: acc.pct, blockers: acc.blockers, decision: acc.blockers.length ? 'hold' : 'promote', perSubject: acc.perSubject });
    }
    return c.json({ classId, schoolYearId, nextClass: nextClass ? { id: nextClass.id, name: nextClass.name } : null, students: rows });
  });

  // Commit: auto-promote the clear passes; failures recorded as 'hold' for manual decision.
  app.post('/api/promotion/run', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), ['admin', 'team_member'])) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    const { classId, schoolYearId, apply } = b;
    if (!classId || !schoolYearId) return c.json({ error: 'classId and schoolYearId required' }, 400);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const nextClass = cls.level != null ? await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE schoolId = ? AND level = ?', [cls.schoolId, cls.level + 1]) : null;
    const students = await all(c.env.DB, 'SELECT id, fullName FROM Student WHERE classId = ?', [classId]);
    let promoted = 0, held = 0;
    for (const st of students) {
      const acc = await computeAccumulative(c.env, st.id, classId, schoolYearId);
      const blocked = acc.blockers.length > 0;
      const status = blocked ? 'failed' : (nextClass ? 'promoted' : 'passed');
      const existing = await one(c.env.DB, 'SELECT id FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [st.id, schoolYearId]);
      const data = { classId, status, accumulativePct: acc.pct, promotedToClassId: (!blocked && nextClass && apply) ? nextClass.id : null, blockedBy: acc.blockers.length ? JSON.stringify(acc.blockers) : null, decidedBy: c.get('user').id, decidedAt: nowIso() };
      if (existing) await update(c.env.DB, 'Enrollment', existing.id, data);
      else await insert(c.env.DB, 'Enrollment', { id: uuid(), studentId: st.id, schoolYearId, ...data });
      // Only move the student record when applying AND not blocked AND there is a next class.
      if (apply && !blocked && nextClass) { await update(c.env.DB, 'Student', st.id, { classId: nextClass.id }); promoted++; }
      else if (blocked) held++;
    }
    return c.json({ promoted, held, applied: !!apply });
  });

  // Manual override for a held/failed student (repeat / promote-anyway).
  app.post('/api/promotion/decide', requireAuth(), async (c) => {
    const roles = rolesOf(c.get('user'));
    if (!has(roles, ['admin', 'team_member'])) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    const { studentId, schoolYearId, decision, toClassId, note } = b; // decision: 'promote' | 'repeat'
    if (!studentId || !schoolYearId || !decision) return c.json({ error: 'studentId, schoolYearId, decision required' }, 400);
    // "Promote anyway" overrides a held/failed student's decision and is
    // restricted to admins; team_member may still record a repeat.
    if (decision === 'promote' && !has(roles, ['admin'])) {
      return c.json({ error: 'Only an admin can promote a failed student (override).' }, 403);
    }
    const en = await one(c.env.DB, 'SELECT * FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [studentId, schoolYearId]);
    if (!en) return c.json({ error: 'No enrollment to decide' }, 404);
    if (decision === 'promote' && toClassId) {
      await update(c.env.DB, 'Enrollment', en.id, { status: 'promoted', promotedToClassId: toClassId, decidedBy: c.get('user').id, decidedAt: nowIso(), note: note || 'manual promote' });
      await update(c.env.DB, 'Student', studentId, { classId: toClassId });
    } else {
      await update(c.env.DB, 'Enrollment', en.id, { status: 'repeating', decidedBy: c.get('user').id, decidedAt: nowIso(), note: note || 'repeat grade' });
    }
    return c.json({ ok: true });
  });

  // Student academic history (enrollments + per-year accumulative, with blockers).
  app.get('/api/students/:id/academic-history', requireAuth(), async (c) => {
    const studentId = c.req.param('id');
    const st = await one(c.env.DB, 'SELECT * FROM Student WHERE id = ?', [studentId]);
    if (!st) return c.json({ error: 'Not found' }, 404);
    const cls = st.classId ? await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [st.classId]) : null;
    const scope = await resolveScope(c.env, c.get('user'));
    if (cls && !canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const enr = await all(c.env.DB, 'SELECT * FROM Enrollment WHERE studentId = ? ORDER BY createdAt DESC', [studentId]);
    for (const e of enr) {
      e.blockers = e.blockedBy ? JSON.parse(e.blockedBy) : [];
      const y = await one(c.env.DB, 'SELECT name FROM SchoolYear WHERE id = ?', [e.schoolYearId]);
      e.yearName = y?.name || null;
      const cl = await one(c.env.DB, 'SELECT name FROM ClassLevel WHERE id = ?', [e.classId]);
      e.className = cl?.name || null;
    }
    return c.json({ studentId, enrollments: enr });
  });
}

// ═══════════ GRADE REPORTS & ANALYSIS ═══════════
function registerGradeReports(app) {
  // Class grade report: all students × subjects for a semester (or whole year
  // if semesterId omitted), with per-subject pass %, class averages, and each
  // student's weighted accumulative % + promotion flag.
  app.get('/api/reports/grades', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), CAN_VIEW_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const classId = c.req.query('classId'); const schoolYearId = c.req.query('schoolYearId'); const semesterId = c.req.query('semesterId') || null;
    if (!classId || !schoolYearId) return c.json({ error: 'classId and schoolYearId required' }, 400);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

    // Subjects are per semester: for a semester report use that semester's
    // subjects; for a year report merge each subject across its semesters.
    const semList = semesterId ? [semesterId] : (await all(c.env.DB, 'SELECT id FROM Semester WHERE schoolYearId = ?', [schoolYearId])).map((x) => x.id);
    const phR = semList.length ? semList.map(() => '?').join(',') : "'__none__'";
    const rawCs = await all(c.env.DB, `SELECT cs.*, IFNULL(sm.startDate, '') AS semStart FROM ClassSubject cs LEFT JOIN Semester sm ON sm.id = cs.semesterId WHERE cs.classId = ? AND (cs.semesterId IN (${phR}) OR (cs.semesterId IS NULL AND (cs.schoolYearId IS NULL OR cs.schoolYearId = ?))) ORDER BY semStart ASC`, [classId, ...semList, schoolYearId]);
    const grp = new Map();
    for (const cs of rawCs) { const g = grp.get(cs.subjectId) || { ids: [], cs: null }; g.ids.push(cs.id); g.cs = cs; grp.set(cs.subjectId, g); }
    const csRows = [...grp.values()].map((g) => ({ ...g.cs, _ids: g.ids }));
    const subjects = [];
    for (const cs of csRows) { const subj = await one(c.env.DB, 'SELECT * FROM Subject WHERE id = ?', [cs.subjectId]); if (subj) subjects.push({ classSubjectIds: cs._ids, classSubjectId: cs.id, name: subj.name, eff: effective(cs, subj) }); }
    subjects.sort((a, b) => a.name.localeCompare(b.name));
    // A "points" x/y raw score is meaningful only for numeric scales.
    // Req 19.2: points/percent → raw x/y (achieved over maximum).
    // Req 19.3: non-points scales (letter) → native label, no numeric x/y.
    const isNumericScale = (st) => st === 'points' || st === 'percent';

    const sems = semesterId ? [{ id: semesterId }] : await all(c.env.DB, 'SELECT id FROM Semester WHERE schoolYearId = ?', [schoolYearId]);
    const semIds = sems.map((s) => s.id);
    const students = await classRoster(c.env, classId, semesterId ? { semesterId } : { schoolYearId });
    // Students who were REMOVED but still have marks in this class stay in the
    // report (their saved name, flagged as removed).
    const gone = await all(c.env.DB,
      `SELECT DISTINCT m.studentId AS id, rm.name AS fullName FROM Mark m
         LEFT JOIN RemovedEntity rm ON rm.id = m.studentId
        WHERE m.classId = ? AND m.studentId NOT IN (SELECT id FROM Student)`, [classId]).catch(() => []);
    for (const g of gone) students.push({ ...g, removed: true });

    const perStudent = [];
    const subjAgg = subjects.map(() => ({ sumPct: 0, n: 0, pass: 0 }));
    for (const st of students) {
      const cells = [];
      for (let i = 0; i < subjects.length; i++) {
        const su = subjects[i];
        let pct = null, passed = null, letter = null, partial = false;
        if (semIds.length) {
          const ph = semIds.map(() => '?').join(',');
          const ms = await all(c.env.DB, `SELECT pct, passed, letter FROM Mark WHERE studentId = ? AND classSubjectId IN (${su.classSubjectIds.map(() => '?').join(',')}) AND semesterId IN (${ph}) AND pct IS NOT NULL`, [st.id, ...su.classSubjectIds, ...semIds]);
          if (ms.length && ms.some((m) => m.passed == null)) { pct = Math.round((ms.reduce((a, m) => a + Number(m.pct), 0) / ms.length) * 100) / 100; partial = true; }
          else if (ms.length) { pct = Math.round((ms.reduce((a, m) => a + Number(m.pct), 0) / ms.length) * 100) / 100; letter = ms[0].letter || null; const th = su.eff.scaleType === 'points' && su.eff.maxScore > 0 ? (su.eff.passThreshold / su.eff.maxScore) * 100 : su.eff.passThreshold; passed = pct >= th ? 1 : 0; subjAgg[i].sumPct += pct; subjAgg[i].n++; if (passed) subjAgg[i].pass++; }
        }
        cells.push({ pct, passed, letter, partial, affectsPromotion: su.eff.affectsPromotion });
      }
      const acc = await computeAccumulative(c.env, st.id, classId, schoolYearId);
      perStudent.push({ studentId: st.id, fullName: st.fullName, removed: !!st.removed, cells, accumulativePct: acc.pct, blockers: acc.blockers, pending: acc.failed.filter((f) => f.partial).map((f) => f.subject), status: acc.blockers.length ? 'at risk' : 'on track' });
    }
    const subjectSummary = subjects.map((su, i) => ({ subject: su.name, avgPct: subjAgg[i].n ? Math.round((subjAgg[i].sumPct / subjAgg[i].n) * 100) / 100 : null, passPct: subjAgg[i].n ? Math.round((subjAgg[i].pass / subjAgg[i].n) * 100) : null, graded: subjAgg[i].n, affectsPromotion: su.eff.affectsPromotion }));
    const classAvg = perStudent.filter((s) => s.accumulativePct != null);
    const classAccAvg = classAvg.length ? Math.round((classAvg.reduce((a, s) => a + s.accumulativePct, 0) / classAvg.length) * 100) / 100 : null;
    return c.json({ classId, class: cls.name, schoolYearId, semesterId, subjects: subjects.map((s) => ({ name: s.name, affectsPromotion: s.eff.affectsPromotion })), perStudent, subjectSummary, classAccumulativeAvg: classAccAvg, atRisk: perStudent.filter((s) => s.blockers.length).length });
  });
}
