// ─────────────────────────────────────────────────────────────────────────
// Timetables (FLAME Requirements v1 §13 / v2). A school uploads its class
// timetable per school year (CSV). We parse the rows, validate them against the
// country's Ministry rules (min periods per subject, period length, school
// start/end), and expose the parsed grid so Classroom Visitation can pre-fill
// the class/teacher/subject for the period being observed.
//
// Scope-checked: you may only manage/read timetables for schools in your scope.
// Upload is open to the same roles that may edit content within their schools.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, run, insert, del, uuid, nowIso, txn } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, canSchool, rolesOf } from './scope.js';
import { CAN_EDIT_CONTENT, CAN_FILL_VISITATION } from './permissions.js';
import { semesterForDate, hasDatedSemesters, todayIso, TT_FOR_DATE, CS_IN_SEM } from './semesters.js';

const DAY_NAMES = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday' };
const DAY_LOOKUP = {
  monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6, sunday: 7, sun: 7,
};

const hasAny = (roles, list) => roles.some((r) => list.includes(r));

// Attach the linked curriculum (from the subject's ClassSubject row) to each
// timetable row, matched by (classId + subject name). A teacher viewing their
// timetable can then open the curriculum document for the slot's subject.
// Mutates and returns the rows.
async function attachCurriculum(env, rows) {
  const placed = rows.filter((r) => r.classId && r.subject);
  if (!placed.length) return rows;
  const classIds = [...new Set(placed.map((r) => r.classId))];
  // Pull every class-subject (+ linked subject name + curriculum doc) for these classes.
  const csRows = await all(env.DB,
    `SELECT cs.curriculumId, cs.classId, sub.name AS subjectName,
            cu.id AS curId, cu.title AS curTitle, cu.fileUrl AS curFileUrl
       FROM ClassSubject cs
       JOIN Subject sub ON sub.id = cs.subjectId
       LEFT JOIN Curriculum cu ON cu.id = cs.curriculumId
      WHERE cs.classId IN (${classIds.map(() => '?').join(',')})`,
    classIds);
  // Key: `${classId}|${lower subject name}` → curriculum doc (or null).
  const map = new Map();
  for (const r of csRows) {
    if (!r.curId) continue;
    map.set(`${r.classId}|${String(r.subjectName).trim().toLowerCase()}`, {
      id: r.curId, title: r.curTitle, fileUrl: r.curFileUrl || null,
    });
  }
  for (const row of rows) {
    const key = row.classId && row.subject ? `${row.classId}|${String(row.subject).trim().toLowerCase()}` : null;
    row.curriculum = key && map.has(key) ? map.get(key) : null;
  }
  return rows;
}

// Parse a CSV string into row objects. Supports quoted fields and commas inside
// quotes. Expected headers (case-insensitive, flexible):
//   class, day, period, start, end, subject, teacher
function parseCsv(text) {
  const rows = [];
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim() !== '');
  if (!lines.length) return { headers: [], rows: [] };
  const splitLine = (line) => {
    const out = []; let cur = ''; let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
      else if (ch === ',' && !inQ) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  };
  const headers = splitLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, ''));
  for (let i = 1; i < lines.length; i++) {
    const cells = splitLine(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cells[idx] !== undefined ? cells[idx] : ''; });
    rows.push(obj);
  }
  return { headers, rows };
}

// Normalise a parsed CSV row into a TimetableRow shape. Returns { row, errors }.
function normaliseRow(raw, index) {
  const errors = [];
  const pick = (...keys) => { for (const k of keys) if (raw[k] !== undefined && raw[k] !== '') return raw[k]; return ''; };
  const className = pick('class', 'classname', 'classlevel', 'grade');
  const dayRaw = pick('day', 'weekday');
  const subject = pick('subject', 'course', 'lesson');
  const teacherName = pick('teacher', 'teachername', 'instructor');
  let period = pick('period', 'periodno', 'slot');

  let day = null;
  if (/^\d+$/.test(String(dayRaw))) day = Number(dayRaw);
  else if (dayRaw) day = DAY_LOOKUP[String(dayRaw).toLowerCase()] || null;
  if (!day || day < 1 || day > 7) errors.push(`Row ${index + 2}: invalid day "${dayRaw}"`);
  if (!className) errors.push(`Row ${index + 2}: missing class`);
  if (!subject) errors.push(`Row ${index + 2}: missing subject`);
  period = period && /^\d+$/.test(String(period)) ? Number(period) : null;

  // Timetables no longer carry start/end times (period is the slot key).
  return {
    row: { className, day, period, startTime: null, endTime: null, subject, teacherName: teacherName || null },
    errors,
  };
}

// Resolve className → classId (within school) and teacherName → teacherId
// (a Person in THAT school). Mutates rows with classId/teacherId and returns
// hard errors for any teacher that is not a registered teacher at the school.
// (Attendance spec: teacher must exist in the school before a timetable saves.)
async function resolveClassesAndTeachers(env, schoolId, rows) {
  const errors = [];
  const school = await one(env.DB, 'SELECT * FROM School WHERE id = ?', [schoolId]);
  const classes = await all(env.DB, 'SELECT id, name FROM ClassLevel WHERE schoolId = ?', [schoolId]);
  // Eligible teachers: teacher/worker of this school, OR priest/resident of its country.
  const people = await all(env.DB,
    `SELECT id, fullName FROM Person
       WHERE (position IN ('Teacher','Worker') AND schoolId = ?)
          OR id IN (SELECT personId FROM PersonSchool WHERE schoolId = ?)
          OR (position IN ('Priest','Resident') AND priestCountryId = ?)`,
    [schoolId, schoolId, school?.countryId || '__none__']);
  const classByName = new Map(classes.map((c) => [String(c.name).trim().toLowerCase(), c.id]));
  const personByName = new Map(people.map((p) => [String(p.fullName).trim().toLowerCase(), p.id]));
  rows.forEach((r, i) => {
    if (r.className) {
      const cid = classByName.get(String(r.className).trim().toLowerCase());
      if (cid) r.classId = cid;
      else errors.push(`Row ${i + 2}: class "${r.className}" does not exist at this school`);
    }
    if (r.teacherName) {
      const tid = personByName.get(String(r.teacherName).trim().toLowerCase());
      if (tid) r.teacherId = tid;
      else errors.push(`Row ${i + 2}: teacher "${r.teacherName}" is not a registered teacher at this school`);
    }
  });
  return errors;
}

// Schools: each subject of a class has exactly one assigned teacher (School
// Academics). A timetable row for that subject must use that teacher.
// Centers are skipped (a course can have several teachers).
async function subjectTeacherErrors(env, school, rows, rowLabelOffset = 1, semesterId = null) {
  if (!school || school.kind === 'education_center') return [];
  const links = await all(env.DB,
    `SELECT cs.classId, LOWER(TRIM(s.name)) AS subj, s.name AS subjectName, cl.name AS className,
            cst.teacherId, p.fullName AS teacherName
       FROM ClassSubject cs JOIN Subject s ON s.id = cs.subjectId JOIN ClassLevel cl ON cl.id = cs.classId
       LEFT JOIN ClassSubjectTeacher cst ON cst.classSubjectId = cs.id LEFT JOIN Person p ON p.id = cst.teacherId
      WHERE cl.schoolId = ? AND (? = '' OR ${CS_IN_SEM})
      ORDER BY CASE WHEN cs.semesterId IS NULL THEN 0 ELSE 1 END`, [school.id, semesterId || '', semesterId || '']);
  const byKey = new Map(links.map((l) => [`${l.classId}|${l.subj}`, l]));
  const errors = [];
  rows.forEach((r, i) => {
    if (!r.classId || !r.subject) return;
    const l = byKey.get(`${r.classId}|${String(r.subject).trim().toLowerCase()}`);
    if (!l) return;
    if (!l.teacherId) errors.push(`Row ${i + rowLabelOffset}: ${l.subjectName} in ${l.className} has no teacher yet. Assign one in School Academics first.`);
    else if (r.teacherId && r.teacherId !== l.teacherId) errors.push(`Row ${i + rowLabelOffset}: ${l.subjectName} in ${l.className} is taught by ${l.teacherName || 'another teacher'}.`);
  });
  return errors;
}

// Schools: which semester a timetable save goes into. Explicit body.semesterId
// (must belong to the school and not be finalized), else the current one.
async function resolveTimetableSemester(env, school, requested) {
  if (!school || school.kind === 'education_center') return { semesterId: null };
  if (requested) {
    const sm = await one(env.DB, 'SELECT sm.*, y.schoolId FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId WHERE sm.id = ?', [requested]);
    if (!sm || sm.schoolId !== school.id) return { error: 'That semester is not part of this school.' };
    if (sm.finalizedAt) return { error: `${sm.name} is finalized — its timetable can no longer change.` };
    return { semesterId: sm.id };
  }
  if (!(await hasDatedSemesters(env, school.id))) return { semesterId: null };
  const cur = await semesterForDate(env, school.id, todayIso());
  if (!cur) return { error: 'No current semester — pick the semester this timetable is for.' };
  if (cur.finalizedAt) return { error: `${cur.name} is finalized — pick the next semester.` };
  return { semesterId: cur.id };
}

// Validate normalised rows against the Ministry rules for a country.
// Returns { errors:[], warnings:[], summary:{} }.
async function validate(env, countryId, rows) {
  const errors = [];
  const warnings = [];
  const rules = countryId ? await all(env.DB, 'SELECT * FROM MinistryRule WHERE countryId = ?', [countryId]) : [];

  // Timetables are slot-based (day + period) with no start/end times, so the
  // old period-length and school-window time checks no longer apply. Only the
  // minimum-periods-per-subject rule (counted across the week) remains.

  // Minimum-periods-per-subject check (per subject rules, counted across week).
  const subjectRules = rules.filter((r) => r.subject && r.minPeriods);
  if (subjectRules.length) {
    const counts = {};
    for (const r of rows) { const k = (r.subject || '').toLowerCase(); counts[k] = (counts[k] || 0) + 1; }
    for (const rule of subjectRules) {
      const k = (rule.subject || '').toLowerCase();
      const got = counts[k] || 0;
      if (got < rule.minPeriods) {
        errors.push(`Subject "${rule.subject}" has ${got} period(s)/week, Ministry requires ${rule.minPeriods}`);
      }
    }
  }

  const byDay = {};
  for (const r of rows) { const d = DAY_NAMES[r.day] || `Day ${r.day}`; byDay[d] = (byDay[d] || 0) + 1; }
  return { errors, warnings, summary: { totalRows: rows.length, byDay, rulesApplied: rules.length } };
}

// Shared per-(school, class) upsert. Both the UI builder and the CSV upload use
// this so they behave identically: rows are appended into each class's single
// active timetable, and a row with the same (day, period) UPDATES the existing
// slot instead of duplicating it. Each touched row records addedAt.
// `rows` must already be resolved (classId required; className/teacherName set).
// `kind` tags each NEWLY created Timetable with its institution kind
// ('school' | 'education_center') so center timetables are queryable/flagged.
async function upsertRows(env, schoolId, schoolYearId, rows, { confirm = false, userId = null, kind = null, semesterId = null } = {}) {
  const now = nowIso();
  let saved = 0, updated = 0;
  const byClass = new Map();
  const touched = [];
  // Every write below is queued and committed as ONE batch at the end, so a
  // failure part-way (or a timeout) can't leave a half-saved timetable.
  const t = txn(env.DB);
  const pendingSlot = new Map(); // slot key -> row id created earlier in this batch

  async function timetableForClass(classId) {
    if (byClass.has(classId)) return byClass.get(classId);
    // One active timetable per (class, semester); centers/legacy use no semester.
    let tt = await one(env.DB,
      "SELECT * FROM Timetable WHERE schoolId = ? AND classId = ? AND active = 1 AND IFNULL(semesterId, '') = ? ORDER BY version DESC LIMIT 1",
      [schoolId, classId, semesterId || '']);
    if (!tt) {
      const prev = await one(env.DB, 'SELECT MAX(version) AS v FROM Timetable WHERE schoolId = ? AND classId = ?', [schoolId, classId]);
      const id = uuid();
      tt = await t.insert('Timetable', { id, schoolId, classId, schoolYearId: schoolYearId || null, version: (prev?.v || 0) + 1, active: 1, kind: kind || null, semesterId: semesterId || null, createdAt: now });
    }
    byClass.set(classId, tt);
    return tt;
  }

  const placed = rows.filter((r) => r.classId); // rows we can actually place

  // ── Pre-scan for conflicts BEFORE writing anything (so CSV/builder behave
  // like the inline add/edit). Checks each incoming row against the existing
  // schedule AND against the other rows in the same batch. ──
  if (!confirm) {
    const conflicts = [];
    const seenTeacher = new Map(); // `${day}|${period}|${teacherId}` -> classId
    for (const r of placed) {
      if (r.period == null) continue;
      if (r.teacherId) {
        const key = `${r.day}|${r.period}|${r.teacherId}`;
        const other = seenTeacher.get(key);
        if (other && other !== r.classId) {
          conflicts.push({ type: 'teacher', teacherId: r.teacherId, teacherName: r.teacherName, className: r.className, subject: r.subject, day: r.day, period: r.period, inBatch: true });
        } else seenTeacher.set(key, r.classId);
      }
      const found = await findSlotConflicts(env, schoolId, r.day, r.period, r.teacherId || null, r.classId, null, semesterId);
      // Centers may run the same course twice at the same time with different
      // teachers (parallel sessions) — that is not a class conflict there.
      for (const cf of found) {
        if (kind === 'education_center' && cf.type === 'class') continue;
        conflicts.push({ ...cf, day: r.day, period: r.period, incomingClass: r.className, incomingSubject: r.subject });
      }
    }
    if (conflicts.length) {
      return { conflict: true, conflicts, message: conflictMessage(conflicts) };
    }
  }

  for (const r of placed) {
    const tt = await timetableForClass(r.classId);
    // A second row for a slot already written in this batch updates that row.
    const slotKey = r.period == null ? null : `${tt.id}|${r.day}|${r.period}|${kind === 'education_center' ? (r.teacherId || '') : ''}`;
    if (slotKey && pendingSlot.has(slotKey)) {
      const pid = pendingSlot.get(slotKey);
      t.run('UPDATE TimetableRow SET className = ?, subject = ?, teacherId = ?, teacherName = ?, startTime = ?, endTime = ?, addedAt = ? WHERE id = ?',
        [r.className, r.subject, r.teacherId || null, r.teacherName || null, r.startTime || null, r.endTime || null, now, pid]);
      updated++; touched.push({ id: pid, classId: r.classId });
      continue;
    }
    // Schools: one lesson per (day, period). Centers: one per (day, period,
    // teacher), so a second teacher at the same time adds a parallel session.
    const existing = (r.period == null) ? null
      : (kind === 'education_center' && r.teacherId)
        ? await one(env.DB, 'SELECT * FROM TimetableRow WHERE timetableId = ? AND day = ? AND period = ? AND (teacherId = ? OR teacherId IS NULL) ORDER BY teacherId IS NULL ASC LIMIT 1', [tt.id, r.day, r.period, r.teacherId])
        : await one(env.DB, 'SELECT * FROM TimetableRow WHERE timetableId = ? AND day = ? AND period = ?', [tt.id, r.day, r.period]);
    if (existing) {
      await archiveRow(env, { ...existing, schoolId }, 'overwrite', userId, t);
      t.run(
        'UPDATE TimetableRow SET className = ?, subject = ?, teacherId = ?, teacherName = ?, startTime = ?, endTime = ?, addedAt = ? WHERE id = ?',
        [r.className, r.subject, r.teacherId || null, r.teacherName || null, r.startTime || null, r.endTime || null, now, existing.id]);
      if (slotKey) pendingSlot.set(slotKey, existing.id);
      updated++; touched.push({ id: existing.id, classId: r.classId });
    } else {
      if (confirm && r.period != null && r.teacherId) {
        const found = await findSlotConflicts(env, schoolId, r.day, r.period, r.teacherId, r.classId, null, semesterId);
        for (const cf of found.filter((x) => x.type === 'teacher')) {
          const crow = await one(env.DB, 'SELECT * FROM TimetableRow WHERE id = ?', [cf.rowId]);
          if (crow) await archiveRow(env, { ...crow, schoolId }, 'teacher_conflict', userId, t);
        }
      }
      const rid = uuid();
      await t.insert('TimetableRow', { id: rid, timetableId: tt.id, classId: r.classId, className: r.className, day: r.day, period: r.period, startTime: r.startTime || null, endTime: r.endTime || null, subject: r.subject, teacherId: r.teacherId || null, teacherName: r.teacherName || null, addedAt: now });
      if (slotKey) pendingSlot.set(slotKey, rid);
      saved++; touched.push({ id: rid, classId: r.classId });
    }
  }
  await t.commit();
  const timetableIds = [...new Set([...byClass.values()].map((t) => t.id))];
  const first = byClass.size ? [...byClass.values()][0] : null;
  return { saved, updated, touched, timetableIds, first };
}

// Find scheduling conflicts for a candidate (school, day, period) slot across
// ALL classes' active timetables at the school:
//   - teacher conflict: the same teacher is already booked elsewhere
//   - class conflict:   another active timetable for the SAME class already has
//                       this day+period (shouldn't normally happen with the
//                       per-class model, but guards against stale data)
// `ignoreRowId` excludes the row currently being edited. Returns an array of
// conflict descriptors (empty = no conflict).
async function findSlotConflicts(env, schoolId, day, period, teacherId, classId, ignoreRowId, semesterId = null) {
  if (period == null) return [];
  const rows = await all(env.DB,
    `SELECT tr.*, cl.name AS clsName
       FROM TimetableRow tr
       JOIN Timetable t ON t.id = tr.timetableId
       LEFT JOIN ClassLevel cl ON cl.id = tr.classId
      WHERE t.schoolId = ? AND t.active = 1 AND tr.day = ? AND tr.period = ?
        AND (? = '' OR t.semesterId IS NULL OR t.semesterId = ?)`,
    [schoolId, day, period, semesterId || '', semesterId || '']);
  const conflicts = [];
  for (const row of rows) {
    if (ignoreRowId && row.id === ignoreRowId) continue;
    if (teacherId && row.teacherId === teacherId && row.classId !== classId) {
      conflicts.push({ type: 'teacher', rowId: row.id, teacherId: row.teacherId, teacherName: row.teacherName, classId: row.classId, className: row.clsName || row.className, subject: row.subject });
    }
    if (classId && row.classId === classId && row.timetableId) {
      // same class already has this slot (the normal upsert target) — flag only
      // if it's a DIFFERENT teacher/subject so the user knows they're replacing.
      if (row.teacherId !== teacherId) {
        conflicts.push({ type: 'class', rowId: row.id, teacherId: row.teacherId, teacherName: row.teacherName, classId: row.classId, className: row.clsName || row.className, subject: row.subject });
      }
    }
  }
  return conflicts;
}

// Human-readable summary of conflicts for the confirmation dialog.
function conflictMessage(conflicts) {
  const parts = [];
  for (const cf of conflicts) {
    if (cf.type === 'teacher') parts.push(`${cf.teacherName || 'This teacher'} is already teaching ${cf.subject || 'a class'} for ${cf.className || 'another class'} at this day & period.`);
    else if (cf.type === 'class') parts.push(`${cf.className || 'This class'} already has ${cf.subject || 'a lesson'}${cf.teacherName ? ` with ${cf.teacherName}` : ''} at this day & period — saving will replace it.`);
  }
  return parts.join(' ');
}

// Archive a live row into TimetableRowHistory before it is overwritten/replaced.
async function archiveRow(env, row, reason, userId, tx = null) {
  if (!row) return;
  await (tx ? tx.insert.bind(tx) : (table, data) => insert(env.DB, table, data))('TimetableRowHistory', {
    id: uuid(), timetableId: row.timetableId, rowId: row.id, schoolId: row.schoolId || null,
    classId: row.classId || null, className: row.className || null,
    day: row.day, period: row.period, subject: row.subject || null,
    teacherId: row.teacherId || null, teacherName: row.teacherName || null,
    reason: reason || 'overwrite', replacedByUserId: userId || null,
    addedAt: row.addedAt || null, archivedAt: nowIso(),
  });
}

// Copy check (schools): a class's timetable can be copied from one semester to
// another only when the class has the SAME subjects in both semesters.
async function copyPlan(env, schoolId, fromSemesterId, toSemesterId) {
  const classes = await all(env.DB, 'SELECT id, name FROM ClassLevel WHERE schoolId = ? ORDER BY "order", name', [schoolId]);
  const subjNames = async (classId, semId) => (await all(env.DB,
    `SELECT LOWER(TRIM(s.name)) AS n FROM ClassSubject cs JOIN Subject s ON s.id = cs.subjectId WHERE cs.classId = ? AND s.active = 1 AND ${CS_IN_SEM}`,
    [classId, semId])).map((r) => r.n).sort();
  const out = [];
  for (const cl of classes) {
    const src = await one(env.DB, 'SELECT id FROM Timetable WHERE classId = ? AND active = 1 AND semesterId = ? ORDER BY version DESC LIMIT 1', [cl.id, fromSemesterId]);
    const srcRows = src ? (await one(env.DB, 'SELECT COUNT(*) AS n FROM TimetableRow WHERE timetableId = ?', [src.id]))?.n || 0 : 0;
    const dst = await one(env.DB, 'SELECT id FROM Timetable WHERE classId = ? AND active = 1 AND semesterId = ? ORDER BY version DESC LIMIT 1', [cl.id, toSemesterId]);
    const dstRows = dst ? (await one(env.DB, 'SELECT COUNT(*) AS n FROM TimetableRow WHERE timetableId = ?', [dst.id]))?.n || 0 : 0;
    const a = await subjNames(cl.id, fromSemesterId); const b = await subjNames(cl.id, toSemesterId);
    let reason = null;
    if (!srcRows) reason = 'No timetable in the previous semester.';
    else if (dstRows) reason = 'Already has a timetable in this semester.';
    else if (!b.length) reason = 'No subjects set for this semester yet.';
    else if (a.join('|') !== b.join('|')) reason = 'Subjects differ between the two semesters.';
    out.push({ classId: cl.id, className: cl.name, periods: srcRows, canCopy: !reason, reason, sourceTimetableId: src?.id || null });
  }
  return out;
}

export function registerTimetables(app) {
  // Which classes can have their timetable copied from one semester to another.
  app.get('/api/timetables/copy-check', requireAuth(), async (c) => {
    const scope = await resolveScope(c.env, c.get('user'));
    const { schoolId, fromSemesterId, toSemesterId } = c.req.query();
    if (!schoolId || !fromSemesterId || !toSemesterId) return c.json({ error: 'schoolId, fromSemesterId, toSemesterId required' }, 400);
    if (!canSchool(scope, schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    return c.json({ classes: await copyPlan(c.env, schoolId, fromSemesterId, toSemesterId) });
  });

  // Copy the chosen classes' timetables into the target semester (teacher =
  // the subject's teacher in the target semester).
  app.post('/api/timetables/copy-semester', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    if (!b.schoolId || !b.fromSemesterId || !b.toSemesterId) return c.json({ error: 'schoolId, fromSemesterId, toSemesterId required' }, 400);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, b.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const to = await one(c.env.DB, 'SELECT sm.*, y.schoolId FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId WHERE sm.id = ?', [b.toSemesterId]);
    if (!to || to.schoolId !== b.schoolId) return c.json({ error: 'That semester is not part of this school.' }, 422);
    if (to.finalizedAt) return c.json({ error: `${to.name} is finalized.` }, 423);
    const plan = await copyPlan(c.env, b.schoolId, b.fromSemesterId, b.toSemesterId);
    const want = Array.isArray(b.classIds) && b.classIds.length ? new Set(b.classIds) : null;
    const results = [];
    for (const p of plan) {
      if (want && !want.has(p.classId)) continue;
      if (!p.canCopy) { results.push({ className: p.className, copied: 0, reason: p.reason }); continue; }
      const src = await all(c.env.DB, 'SELECT * FROM TimetableRow WHERE timetableId = ? ORDER BY day, period', [p.sourceTimetableId]);
      // Teacher per subject in the TARGET semester.
      const tmap = new Map((await all(c.env.DB,
        `SELECT LOWER(TRIM(s.name)) AS n, cst.teacherId, pe.fullName FROM ClassSubject cs JOIN Subject s ON s.id = cs.subjectId
           LEFT JOIN ClassSubjectTeacher cst ON cst.classSubjectId = cs.id LEFT JOIN Person pe ON pe.id = cst.teacherId
          WHERE cs.classId = ? AND ${CS_IN_SEM}`, [p.classId, b.toSemesterId])).map((r) => [r.n, r]));
      const rows = src.map((r) => {
        const t = tmap.get(String(r.subject || '').trim().toLowerCase());
        return { classId: p.classId, className: p.className, day: r.day, period: r.period, startTime: r.startTime, endTime: r.endTime,
          subject: r.subject, teacherId: t?.teacherId || r.teacherId || null, teacherName: t?.fullName || r.teacherName || null };
      });
      const res = await upsertRows(c.env, b.schoolId, to.schoolYearId, rows, { confirm: true, userId: user.id, kind: 'school', semesterId: b.toSemesterId });
      results.push({ className: p.className, copied: (res.saved || 0) + (res.updated || 0) });
    }
    return c.json({ results });
  });

  // List timetables for a school (or all in scope). Returns the active one flagged.
  app.get('/api/timetables', requireAuth(), async (c) => {
    const user = c.get('user');
    const scope = await resolveScope(c.env, user);
    const schoolId = c.req.query('schoolId');
    if (schoolId && !canSchool(scope, schoolId)) return c.json({ error: 'School outside your scope' }, 403);

    const conds = []; const params = [];
    if (schoolId) { conds.push('t.schoolId = ?'); params.push(schoolId); }
    if (!scope.all) {
      const ids = [...scope.schoolIds];
      conds.push(`t.schoolId IN (${ids.length ? ids.map(() => '?').join(',') : "'__none__'"})`);
      params.push(...ids);
    }
    const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
    // Return BOTH school and center timetables for the institution. A center is
    // a School row with kind='education_center', so filtering by schoolId alone
    // already spans both kinds — no kind filter is applied here. We surface a
    // resolved `kind` on each row: the Timetable's own `kind` (tagged at build
    // time) when present, otherwise the School's `kind`, defaulting to 'school'
    // for legacy rows. Ordering groups center timetables alongside school ones.
    const rows = await all(c.env.DB,
      `SELECT t.*, s.name AS schoolName, s.kind AS schoolKind, cl.name AS className,
              sm.name AS semesterName, sm.startDate AS semesterStart, sm.endDate AS semesterEnd, sm.finalizedAt AS semesterFinalizedAt,
              (SELECT COUNT(*) FROM TimetableRow WHERE timetableId = t.id) AS rowCount
       FROM Timetable t
       LEFT JOIN School s ON s.id = t.schoolId
       LEFT JOIN Semester sm ON sm.id = t.semesterId
       LEFT JOIN ClassLevel cl ON cl.id = t.classId${where}
       ORDER BY COALESCE(t.kind, s.kind, 'school') ASC, t.createdAt DESC`, params);
    return c.json(rows.map((r) => {
      const { schoolKind, ...rest } = r;
      return { ...rest, active: r.active !== 0, kind: r.kind || schoolKind || 'school' };
    }));
  });

  // Full timetable grid (rows) for one timetable.
  app.get('/api/timetables/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    const scope = await resolveScope(c.env, user);
    const id = c.req.param('id');
    const tt = await one(c.env.DB, 'SELECT * FROM Timetable WHERE id = ?', [id]);
    if (!tt) return c.json({ error: 'Not found' }, 404);
    if (!canSchool(scope, tt.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const rows = await all(c.env.DB, 'SELECT * FROM TimetableRow WHERE timetableId = ? ORDER BY day ASC, period ASC, startTime ASC', [id]);
    const school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [tt.schoolId]);
    const klass = tt.classId ? await one(c.env.DB, 'SELECT id, name FROM ClassLevel WHERE id = ?', [tt.classId]) : null;
    // Flag rows whose teacher has since been deleted. The row keeps a snapshot
    // of teacherName (stored at save time), but teacherId no longer resolves to
    // a live Person — the UI marks these "(deleted)".
    const teacherIds = [...new Set(rows.map((r) => r.teacherId).filter(Boolean))];
    const live = new Set();
    if (teacherIds.length) {
      const found = await all(c.env.DB, `SELECT id FROM Person WHERE id IN (${teacherIds.map(() => '?').join(',')})`, teacherIds);
      for (const p of found) live.add(p.id);
    }
    await attachCurriculum(c.env, rows);
    return c.json({
      ...tt, active: tt.active !== 0, school, class: klass,
      rows: rows.map((r) => ({ ...r, dayName: DAY_NAMES[r.day] || r.day, teacherMissing: !!(r.teacherId && !live.has(r.teacherId)) })),
    });
  });

  // Preview (validate only) — accepts { schoolId, csv } and returns parsed rows
  // + validation without saving. Lets the UI show problems before committing.
  app.post('/api/timetables/preview', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    if (!hasAny(roles, CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const body = await c.req.json();
    if (!body.schoolId || !canSchool(scope, body.schoolId)) return c.json({ error: 'School required / outside your scope' }, 403);
    const school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [body.schoolId]);
    const { rows: rawRows } = parseCsv(body.csv || '');
    if (!rawRows.length) return c.json({ error: 'No data rows found. Expected headers: class, day, period, start, end, subject, teacher' }, 400);
    const parsed = rawRows.map((r, i) => normaliseRow(r, i));
    const parseErrors = parsed.flatMap((p) => p.errors);
    const rows = parsed.map((p) => p.row);
    // Hard: class/teacher must exist in this school.
    const linkErrors = await resolveClassesAndTeachers(c.env, body.schoolId, rows);
    { const sp = await resolveTimetableSemester(c.env, school, body.semesterId); linkErrors.push(...await subjectTeacherErrors(c.env, school, rows, 2, sp.semesterId || null)); }
    parseErrors.push(...linkErrors);
    const result = await validate(c.env, school?.countryId, rows);
    return c.json({ rows: rows.map((r) => ({ ...r, dayName: DAY_NAMES[r.day] || r.day })), parseErrors, ...result });
  });

  // Commit an upload — parses, validates, and saves a NEW timetable version
  // (marks it active; previous versions kept but inactive). Blocks on hard
  // validation errors unless ?force=1.
  app.post('/api/timetables', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    if (!hasAny(roles, CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const body = await c.req.json();
    if (!body.schoolId || !canSchool(scope, body.schoolId)) return c.json({ error: 'School required / outside your scope' }, 403);
    const school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [body.schoolId]);
    const { rows: rawRows } = parseCsv(body.csv || '');
    if (!rawRows.length) return c.json({ error: 'No data rows found' }, 400);
    const parsed = rawRows.map((r, i) => normaliseRow(r, i));
    const parseErrors = parsed.flatMap((p) => p.errors);
    const rows = parsed.map((p) => p.row);
    // Hard: class/teacher must exist in this school. These are NON-forceable
    // (even with ?force=1) — a timetable must never reference an unknown teacher.
    const linkErrors = await resolveClassesAndTeachers(c.env, body.schoolId, rows);
    { const sp = await resolveTimetableSemester(c.env, school, body.semesterId); linkErrors.push(...await subjectTeacherErrors(c.env, school, rows, 2, sp.semesterId || null)); }
    const result = await validate(c.env, school?.countryId, rows);
    // Validation is always enforced — no "save anyway" bypass. A timetable must
    // never reference an unknown class/teacher or fail Ministry rules.
    if (linkErrors.length) {
      return c.json({ error: 'Some classes or teachers are not registered at this school', parseErrors: [...parseErrors, ...linkErrors], errors: result.errors, warnings: result.warnings, forceable: false }, 422);
    }
    if (parseErrors.length || result.errors.length) {
      return c.json({ error: 'Validation failed', parseErrors, errors: result.errors, warnings: result.warnings, forceable: false }, 422);
    }

    // Same per-(school, class) append/upsert as the UI builder: rows go into
    // each class's single active timetable; same (day, period) updates in place.
    // Conflicts (teacher/class double-booking) require confirm (?confirm=1 or
    // body.confirm) — same as the inline add/edit.
    const confirm = body.confirm === true || c.req.query('confirm') === '1';
    // Tag newly created timetables with the institution kind so center CSV
    // builds are flagged the same way as UI builds (Requirement 10.2). The
    // School row's own kind is authoritative; fall back to a client hint.
    const kind = school?.kind || body.kind || 'school';
    const semR = await resolveTimetableSemester(c.env, school, body.semesterId);
    if (semR.error) return c.json({ error: semR.error, parseErrors: [semR.error], forceable: false }, 422);
    const res = await upsertRows(c.env, body.schoolId, body.schoolYearId, rows, { confirm, userId: user.id, kind, semesterId: semR.semesterId });
    if (res.conflict) return c.json({ conflict: true, conflicts: res.conflicts, message: res.message }, 409);
    const { saved, updated, touched, timetableIds, first } = res;
    return c.json({ id: first?.id || null, version: first?.version || null, timetableIds, saved, updated, touched, parseErrors, errors: result.errors, warnings: result.warnings }, 201);
  });

  // ── UI-builder save: structured rows with real classId/teacherId already
  // chosen from dropdowns. Still validates teacher-in-school server-side. ──
  app.post('/api/timetables/build', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    if (!hasAny(roles, CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const body = await c.req.json();
    if (!body.schoolId || !canSchool(scope, body.schoolId)) return c.json({ error: 'School required / outside your scope' }, 403);
    const inRows = Array.isArray(body.rows) ? body.rows : [];
    if (!inRows.length) return c.json({ error: 'No rows provided' }, 400);

    // Validate each class belongs to this school; each teacher is eligible
    // (teacher/worker of the school, or priest/resident of its country).
    const schoolRec = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [body.schoolId]);
    const classes = await all(c.env.DB, 'SELECT id, name FROM ClassLevel WHERE schoolId = ?', [body.schoolId]);
    const people = await all(c.env.DB,
      `SELECT id, fullName FROM Person
         WHERE (position IN ('Teacher','Worker') AND schoolId = ?)
            OR id IN (SELECT personId FROM PersonSchool WHERE schoolId = ?)
            OR (position IN ('Priest','Resident') AND priestCountryId = ?)`,
      [body.schoolId, body.schoolId, schoolRec?.countryId || '__none__']);
    const classIds = new Set(classes.map((x) => x.id));
    const personIds = new Set(people.map((x) => x.id));
    const classNameById = new Map(classes.map((x) => [x.id, x.name]));
    const personNameById = new Map(people.map((x) => [x.id, x.fullName]));
    // Subject validation: if a class has subjects attached (ClassSubject), the
    // row's subject must be one of them. Classes with NO attached subjects keep
    // accepting free-text (backward compatible with pre-academics timetables).
    const subjectsByClass = {}; // classId -> Set(lowercased subject names) | null (free-text allowed)
    const semPre = (await resolveTimetableSemester(c.env, schoolRec, body.semesterId)).semesterId || '';
    for (const clsId of classIds) {
      const names = await all(c.env.DB,
        `SELECT s.name AS name FROM ClassSubject cs JOIN Subject s ON s.id = cs.subjectId WHERE cs.classId = ? AND s.active = 1 AND (? = '' OR ${CS_IN_SEM})`,
        [clsId, semPre, semPre]);
      subjectsByClass[clsId] = names.length ? new Set(names.map((n) => String(n.name).trim().toLowerCase())) : null;
    }
    const errors = [];
    const rows = inRows.map((r, i) => {
      if (r.classId && !classIds.has(r.classId)) errors.push(`Row ${i + 1}: class not at this school`);
      if (r.teacherId && !personIds.has(r.teacherId)) errors.push(`Row ${i + 1}: teacher not registered at this school`);
      if (r.classId && r.subject && subjectsByClass[r.classId] && !subjectsByClass[r.classId].has(String(r.subject).trim().toLowerCase())) {
        errors.push(`Row ${i + 1}: "${r.subject}" is not a subject of ${classNameById.get(r.classId) || 'this class'}. Add it in School Academics first.`);
      }
      const day = Number(r.day);
      if (!day || day < 1 || day > 7) errors.push(`Row ${i + 1}: invalid day`);
      return {
        classId: r.classId || null, className: r.classId ? classNameById.get(r.classId) : (r.className || null),
        day, period: r.period != null && r.period !== '' ? Number(r.period) : null,
        startTime: r.startTime || null, endTime: r.endTime || null, subject: r.subject || null,
        teacherId: r.teacherId || null, teacherName: r.teacherId ? personNameById.get(r.teacherId) : (r.teacherName || null),
      };
    });
    errors.push(...await subjectTeacherErrors(c.env, schoolRec, rows, 1, semPre || null));
    if (errors.length) return c.json({ error: 'Validation failed', parseErrors: errors, forceable: false }, 422);

    // Institution kind: schools and education centers both build here. The
    // authoritative kind is the School row's `kind` ('school' | 'education_center');
    // fall back to any kind the client sent, then default to 'school' for legacy
    // rows. Each newly created Timetable is tagged with this kind so center
    // timetables are queryable alongside school timetables.
    const kind = schoolRec?.kind || body.kind || 'school';

    // Same per-(school, class) append/upsert as the CSV upload. Conflicts
    // require confirm (?confirm=1 or body.confirm).
    const confirmB = body.confirm === true || c.req.query('confirm') === '1';
    const semB = await resolveTimetableSemester(c.env, schoolRec, body.semesterId);
    if (semB.error) return c.json({ error: semB.error, parseErrors: [semB.error], forceable: false }, 422);
    const resB = await upsertRows(c.env, body.schoolId, body.schoolYearId, rows, { confirm: confirmB, userId: user.id, kind, semesterId: semB.semesterId });
    if (resB.conflict) return c.json({ conflict: true, conflicts: resB.conflicts, message: resB.message }, 409);
    const { saved, updated, touched, timetableIds, first } = resB;
    return c.json({ id: first?.id || null, version: first?.version || null, timetableIds, saved, updated, touched }, 201);
  });

  // ── In-place row editing of an existing timetable (detail-page editor) ──
  // Add one row to a timetable (upsert by day+period). Validates class+teacher.
  app.post('/api/timetables/:id/rows', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    if (!hasAny(roles, CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const tt = await one(c.env.DB, 'SELECT * FROM Timetable WHERE id = ?', [c.req.param('id')]);
    if (!tt) return c.json({ error: 'Not found' }, 404);
    if (!canSchool(scope, tt.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const r = await c.req.json();
    const day = Number(r.day);
    if (!day || day < 1 || day > 7) return c.json({ error: 'Invalid day' }, 400);
    // The row's class is the timetable's class (per-class model).
    const classId = tt.classId || r.classId || null;
    const cls = classId ? await one(c.env.DB, 'SELECT id, name FROM ClassLevel WHERE id = ? AND schoolId = ?', [classId, tt.schoolId]) : null;
    if (classId && !cls) return c.json({ error: 'Class not at this school' }, 400);
    let teacherName = r.teacherName || null;
    if (r.teacherId) {
      const sch = await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [tt.schoolId]);
      const p = await one(c.env.DB,
        `SELECT fullName FROM Person WHERE id = ? AND ((position IN ('Teacher','Worker') AND schoolId = ?) OR (position IN ('Priest','Resident') AND priestCountryId = ?))`,
        [r.teacherId, tt.schoolId, sch?.countryId || '__none__']);
      if (!p) return c.json({ error: 'Teacher not registered at this school' }, 400);
      teacherName = p.fullName;
    }
    const now = nowIso();
    const periodNum = (r.period != null && r.period !== '') ? Number(r.period) : null;
    const existing = periodNum != null
      ? await one(c.env.DB, 'SELECT * FROM TimetableRow WHERE timetableId = ? AND day = ? AND period = ?', [tt.id, day, periodNum])
      : null;

    // Detect double-booking (same teacher elsewhere, or same class slot taken by
    // a different teacher). Unless the caller confirms, return the conflicts so
    // the UI can alert and ask to proceed. Nothing is deleted — replaced rows
    // are archived into history.
    const conflicts = await findSlotConflicts(c.env, tt.schoolId, day, periodNum, r.teacherId || null, classId, existing?.id, tt.semesterId);
    if (conflicts.length && !r.confirm) {
      return c.json({ conflict: true, conflicts, message: conflictMessage(conflicts) }, 409);
    }

    if (existing) {
      // Archive the row we're about to overwrite, then update in place.
      await archiveRow(c.env, { ...existing, schoolId: tt.schoolId }, 'overwrite', user.id);
      await run(c.env.DB, 'UPDATE TimetableRow SET className = ?, subject = ?, teacherId = ?, teacherName = ?, startTime = ?, endTime = ?, addedAt = ? WHERE id = ?',
        [cls?.name || null, r.subject || null, r.teacherId || null, teacherName, r.startTime || null, r.endTime || null, now, existing.id]);
      return c.json({ id: existing.id, updated: true });
    }
    // When confirming over a teacher conflict in ANOTHER class, archive those
    // conflicting rows too (kept as history) but leave them live — the admin
    // chose to double-book knowingly; history records the prior state.
    for (const cf of conflicts.filter((x) => x.type === 'teacher')) {
      const crow = await one(c.env.DB, 'SELECT * FROM TimetableRow WHERE id = ?', [cf.rowId]);
      if (crow) await archiveRow(c.env, { ...crow, schoolId: tt.schoolId }, 'teacher_conflict', user.id);
    }
    const rid = uuid();
    await insert(c.env.DB, 'TimetableRow', { id: rid, timetableId: tt.id, classId, className: cls?.name || null, day, period: periodNum, startTime: r.startTime || null, endTime: r.endTime || null, subject: r.subject || null, teacherId: r.teacherId || null, teacherName, addedAt: now });
    return c.json({ id: rid, added: true }, 201);
  });

  // Adjust a single row.
  app.patch('/api/timetables/rows/:rowId', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    if (!hasAny(roles, CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const row = await one(c.env.DB, 'SELECT * FROM TimetableRow WHERE id = ?', [c.req.param('rowId')]);
    if (!row) return c.json({ error: 'Not found' }, 404);
    const tt = await one(c.env.DB, 'SELECT * FROM Timetable WHERE id = ?', [row.timetableId]);
    if (!tt || !canSchool(scope, tt.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const r = await c.req.json();
    let teacherName = row.teacherName;
    if (r.teacherId !== undefined && r.teacherId !== row.teacherId) {
      if (r.teacherId) {
        const sch = await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [tt.schoolId]);
        const p = await one(c.env.DB,
          `SELECT fullName FROM Person WHERE id = ? AND ((position IN ('Teacher','Worker') AND schoolId = ?) OR (position IN ('Priest','Resident') AND priestCountryId = ?))`,
          [r.teacherId, tt.schoolId, sch?.countryId || '__none__']);
        if (!p) return c.json({ error: 'Teacher not registered at this school' }, 400);
        teacherName = p.fullName;
      } else teacherName = null;
    }
    const day = r.day !== undefined ? Number(r.day) : row.day;
    const period = r.period !== undefined ? (r.period === '' ? null : Number(r.period)) : row.period;
    const newTeacherId = r.teacherId !== undefined ? (r.teacherId || null) : row.teacherId;

    // Re-check for double-booking when the slot/teacher changed.
    const conflicts = await findSlotConflicts(c.env, tt.schoolId, day, period, newTeacherId, row.classId, row.id, tt.semesterId);
    if (conflicts.length && !r.confirm) {
      return c.json({ conflict: true, conflicts, message: conflictMessage(conflicts) }, 409);
    }
    // Archive the current state before editing (history), then update.
    await archiveRow(c.env, { ...row, schoolId: tt.schoolId }, 'overwrite', user.id);
    await run(c.env.DB,
      'UPDATE TimetableRow SET day = ?, period = ?, subject = ?, teacherId = ?, teacherName = ?, startTime = ?, endTime = ?, addedAt = ? WHERE id = ?',
      [day, period, r.subject !== undefined ? r.subject : row.subject, newTeacherId, teacherName, r.startTime !== undefined ? (r.startTime || null) : row.startTime, r.endTime !== undefined ? (r.endTime || null) : row.endTime, nowIso(), row.id]);
    return c.json({ id: row.id, updated: true });
  });

  // Delete a single row (archived to history first — we keep a trail).
  app.delete('/api/timetables/rows/:rowId', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    if (!hasAny(roles, CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const row = await one(c.env.DB, 'SELECT * FROM TimetableRow WHERE id = ?', [c.req.param('rowId')]);
    if (!row) return c.body(null, 204);
    const tt = await one(c.env.DB, 'SELECT * FROM Timetable WHERE id = ?', [row.timetableId]);
    if (!tt || !canSchool(scope, tt.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    await archiveRow(c.env, { ...row, schoolId: tt.schoolId }, 'deleted', user.id);
    await run(c.env.DB, 'DELETE FROM TimetableRow WHERE id = ?', [row.id]);
    return c.body(null, 204);
  });

  // Row history for a timetable (newest first) — for the "kept as history" view.
  app.get('/api/timetables/:id/history', requireAuth(), async (c) => {
    const user = c.get('user');
    const scope = await resolveScope(c.env, user);
    const tt = await one(c.env.DB, 'SELECT * FROM Timetable WHERE id = ?', [c.req.param('id')]);
    if (!tt) return c.json({ error: 'Not found' }, 404);
    if (!canSchool(scope, tt.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    const rows = await all(c.env.DB,
      'SELECT * FROM TimetableRowHistory WHERE timetableId = ? ORDER BY archivedAt DESC', [tt.id]);
    return c.json(rows.map((r) => ({ ...r, dayName: DAY_NAMES[r.day] || r.day })));
  });

  // ── Teacher's own calendar: every slot assigned to the logged-in teacher
  // (their linked Person), across all classes at their school(s). ──
  app.get('/api/my/timetable', requireAuth(), async (c) => {
    const user = c.get('user');
    const u = await one(c.env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
    if (!u?.personId) return c.json({ rows: [], person: null });
    const person = await one(c.env.DB, 'SELECT id, fullName FROM Person WHERE id = ?', [u.personId]);
    const rows = await all(c.env.DB,
      `SELECT tr.*, s.name AS schoolName, cl.name AS clsName
         FROM TimetableRow tr
         JOIN Timetable t ON t.id = tr.timetableId AND t.active = 1
         LEFT JOIN School s ON s.id = t.schoolId
         LEFT JOIN ClassLevel cl ON cl.id = tr.classId
        WHERE tr.teacherId = ? AND ${TT_FOR_DATE}
        ORDER BY tr.day ASC, tr.period ASC`, [u.personId, todayIso(), todayIso()]);
    await attachCurriculum(c.env, rows);
    return c.json({
      person: person ? { id: person.id, fullName: person.fullName } : null,
      rows: rows.map((r) => ({ ...r, dayName: DAY_NAMES[r.day] || r.day, className: r.clsName || r.className })),
    });
  });

  app.delete('/api/timetables/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    if (!hasAny(roles, CAN_EDIT_CONTENT)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const id = c.req.param('id');
    const tt = await one(c.env.DB, 'SELECT * FROM Timetable WHERE id = ?', [id]);
    if (!tt) return c.body(null, 204);
    if (!canSchool(scope, tt.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    await txn(c.env.DB).run('DELETE FROM TimetableRow WHERE timetableId = ?', [id]).run('DELETE FROM Timetable WHERE id = ?', [id]).commit();
    return c.body(null, 204);
  });

  // Classroom-visitation pre-fill: given schoolId + day + time, return the
  // class/teacher/subject scheduled, so the visitation form can pre-populate.
  // (requirements §13 — timetable drives visitation.)
  app.get('/api/timetables/prefill/lookup', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    if (!hasAny(roles, CAN_FILL_VISITATION)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const schoolId = c.req.query('schoolId');
    if (!schoolId || !canSchool(scope, schoolId)) return c.json({ error: 'School required / outside your scope' }, 403);
    const tt = await one(c.env.DB, 'SELECT * FROM Timetable WHERE schoolId = ? AND active = 1 ORDER BY version DESC LIMIT 1', [schoolId]);
    if (!tt) return c.json({ timetable: null, matches: [] });

    // day: 1..7 (defaults to today, UTC). time: "HH:MM" (defaults to now).
    const now = new Date();
    const day = Number(c.req.query('day')) || (now.getUTCDay() === 0 ? 7 : now.getUTCDay());
    const time = c.req.query('time') || `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
    const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
    const t = toMin(time);
    const rows = await all(c.env.DB, 'SELECT * FROM TimetableRow WHERE timetableId = ? AND day = ? ORDER BY period ASC, startTime ASC', [tt.id, day]);
    const matches = rows.filter((r) => {
      const s = toMin(r.startTime); const e = toMin(r.endTime);
      if (t == null || s == null) return false;
      return e != null ? t >= s && t < e : t >= s;
    }).map((r) => ({ ...r, dayName: DAY_NAMES[r.day] || r.day }));
    return c.json({ timetable: { id: tt.id, version: tt.version }, day, dayName: DAY_NAMES[day], time, matches, allForDay: rows.map((r) => ({ ...r, dayName: DAY_NAMES[r.day] || r.day })) });
  });
}
