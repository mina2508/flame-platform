// Semester helpers (SCHOOLS only — education centers have no semesters).
//
// Every school semester has a start and end date. Attendance sessions,
// timetables and marks are attached to the semester whose dates cover them.
// A FINALIZED semester is closed: no new/edited attendance or marks.
import { all, one } from './db.js';

export const todayIso = () => new Date().toISOString().slice(0, 10);

// All semesters of a school, flattened with their year and a status:
// 'upcoming' | 'current' | 'ended' | 'finalized'.
export async function schoolSemesters(env, schoolId, today = todayIso()) {
  const rows = await all(env.DB,
    `SELECT sm.id, sm.name, sm."order", sm.startDate, sm.endDate, sm.finalizedAt, sm.schoolYearId,
            y.name AS yearName, y.startDate AS yearStart, y.endDate AS yearEnd
       FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId
      WHERE y.schoolId = ?
      ORDER BY COALESCE(sm.startDate, y.startDate, '') ASC, sm."order" ASC`, [schoolId]);
  return rows.map((s) => ({ ...s, status: statusOf(s, today) }));
}

export function statusOf(s, today = todayIso()) {
  if (s.finalizedAt) return 'finalized';
  if (!s.startDate || !s.endDate) return 'undated';
  if (today < s.startDate) return 'upcoming';
  if (today > s.endDate) return 'ended';
  return 'current';
}

// The semester of a school whose dates cover `date` (YYYY-MM-DD), or null.
export async function semesterForDate(env, schoolId, date) {
  if (!schoolId || !date) return null;
  const s = await one(env.DB,
    `SELECT sm.*, y.name AS yearName FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId
      WHERE y.schoolId = ? AND sm.startDate IS NOT NULL AND sm.endDate IS NOT NULL
        AND sm.startDate <= ? AND sm.endDate >= ?
      ORDER BY sm.startDate DESC LIMIT 1`, [schoolId, date, date]);
  return s ? { ...s, status: statusOf(s) } : null;
}

// Does this school use dated semesters at all? (If not, nothing is enforced —
// keeps schools that haven't set up years working.)
export async function hasDatedSemesters(env, schoolId) {
  const r = await one(env.DB,
    `SELECT COUNT(*) AS n FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId
      WHERE y.schoolId = ? AND sm.startDate IS NOT NULL AND sm.endDate IS NOT NULL`, [schoolId]);
  return (r?.n || 0) > 0;
}

// For a school attendance date: { semester } when allowed, or { error, status }.
export async function semesterGate(env, school, date) {
  if (!school || school.kind === 'education_center') return { semester: null };
  // Nothing can be recorded ahead of time (a future date / upcoming semester).
  // "Today" anywhere in the world: the server clock is UTC, so allow up to
  // UTC+14h (e.g. Cairo after midnight is already the next day).
  if (date && date > new Date(Date.now() + 14 * 3600 * 1000).toISOString().slice(0, 10)) return { error: `${date} is in the future — attendance can only be taken for today or earlier.`, status: 422, reason: 'future' };
  if (!(await hasDatedSemesters(env, school.id))) return { semester: null };
  const sem = await semesterForDate(env, school.id, date);
  if (!sem) return { error: 'This date is not inside any semester of this school. Check the semester dates in Academics.', status: 422, reason: 'outside' };
  if (sem.finalizedAt) return { error: `${sem.name} (${sem.yearName}) is finalized — attendance and grades are closed.`, status: 423, reason: 'finalized', semester: sem };
  return { semester: sem };
}

// Validate a semester's dates: required, start ≤ end, inside its year (when the
// year has dates) and not overlapping another semester of the same school.
export async function validateSemesterDates(env, { schoolYearId, startDate, endDate, excludeId = null }) {
  if (!startDate || !endDate) return 'Start and end dates are required.';
  if (startDate > endDate) return 'The end date must be after the start date.';
  const year = await one(env.DB, 'SELECT * FROM SchoolYear WHERE id = ?', [schoolYearId]);
  if (!year) return 'School year not found.';
  if (year.startDate && startDate < year.startDate) return `The semester starts before its school year (${year.startDate}).`;
  if (year.endDate && endDate > year.endDate) return `The semester ends after its school year (${year.endDate}).`;
  const clash = await one(env.DB,
    `SELECT sm.name, y.name AS yearName, sm.startDate, sm.endDate FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId
      WHERE y.schoolId = ? AND sm.id <> ? AND sm.startDate IS NOT NULL AND sm.endDate IS NOT NULL
        AND sm.startDate <= ? AND sm.endDate >= ? LIMIT 1`,
    [year.schoolId, excludeId || '__none__', endDate, startDate]);
  if (clash) return `Dates overlap ${clash.name} (${clash.yearName}, ${clash.startDate} → ${clash.endDate}).`;
  return null;
}

// SQL condition (alias t = Timetable) picking timetables that apply on a date:
// timetables of the covering semester, or legacy ones without a semester.
export const TT_FOR_DATE = `(t.semesterId IS NULL OR t.semesterId IN (
  SELECT id FROM Semester WHERE startDate IS NOT NULL AND endDate IS NOT NULL AND startDate <= ? AND endDate >= ?))`;

// The active timetable of a class that applies on `date` (semester-specific
// first, then a legacy one without semester).
export async function timetableForClassOn(env, classId, date = todayIso(), schoolId = null) {
  return one(env.DB,
    `SELECT t.* FROM Timetable t
      WHERE t.classId = ? AND t.active = 1 ${schoolId ? 'AND t.schoolId = ?' : ''} AND ${TT_FOR_DATE}
      ORDER BY CASE WHEN t.semesterId IS NULL THEN 1 ELSE 0 END, t.version DESC LIMIT 1`,
    schoolId ? [classId, schoolId, date, date] : [classId, date, date]);
}

// Class subjects belong to a semester (ClassSubject.semesterId). Rows without
// a semester are legacy and apply to every semester. Alias cs = ClassSubject.
// A class-subject applies to semester ? when it belongs to that semester, or it
// is a WHOLE-YEAR subject (semesterId NULL) of that semester's school year (or
// a legacy row with neither set). One placeholder: the semester id.
export const CS_IN_SEM = `cs.id IN (SELECT c2.id FROM ClassSubject c2, Semester s2 WHERE s2.id = ?
  AND (c2.semesterId = s2.id OR (c2.semesterId IS NULL AND (c2.schoolYearId IS NULL OR c2.schoolYearId = s2.schoolYearId))))`;

// The semester to use for a class when none is given: the one covering today,
// else the latest non-finalized one, else the latest one (null if none).
export async function defaultSemesterForSchool(env, schoolId) {
  const cur = await semesterForDate(env, schoolId, todayIso());
  if (cur) return cur.id;
  const list = await schoolSemesters(env, schoolId);
  const open = list.filter((x) => !x.finalizedAt);
  return (open[open.length - 1] || list[list.length - 1])?.id || null;
}
