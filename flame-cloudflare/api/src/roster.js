// Who belongs to a class at a point in time (SCHOOLS; centers use the plain
// current-class roster filtered by joining date).
//
// Joining date: Student.enrolledDate (falls back to the day the record was
// created). A student only counts for a date / semester on or after joining.
//
// Past ("history") years — a school year typed in after it had already ended
// (backdated, e.g. 2025/2026 entered in Dec 2026), or one whose promotion has
// already run — no longer match today's Student.classId. For those years:
//   1. an Enrollment row for (student, year) says the class explicitly
//      (admin override, or what promotion recorded);
//   2. otherwise the student is assumed to have been N levels below their
//      current class, N = how many school years separate that year from the
//      year students are currently placed in (2025/2026 → 1 level below).
import { all, one } from './db.js';

export const JOINED_SQL = (alias = 'st') => `COALESCE(NULLIF(${alias}.enrolledDate, ''), substr(${alias}.createdAt, 1, 10))`;

export function isBackdated(year) {
  return !!(year?.endDate && year?.createdAt && String(year.createdAt).slice(0, 10) > String(year.endDate).slice(0, 10));
}

// A year whose students are not (or no longer) sitting in it: backdated, or promoted already.
export function isHistoryYear(year) {
  return isBackdated(year) || !!year?.promotedAt;
}

// How many levels below today's placement a year is (0 = current placement).
export async function yearOffset(env, year) {
  if (!year || !isHistoryYear(year)) return 0;
  const years = await all(env.DB, 'SELECT id, startDate, endDate, createdAt, promotedAt FROM SchoolYear WHERE schoolId = ? ORDER BY startDate ASC, name ASC', [year.schoolId]);
  const placement = years.find((y) => !isHistoryYear(y));
  const later = years.filter((y) => String(y.startDate || '') > String(year.startDate || ''));
  if (!placement) return later.length + 1;
  return later.filter((y) => String(y.startDate || '') <= String(placement.startDate || '')).length;
}

// School classes ordered by level: [{ id, name, ord }] (ord = Level ordinal, or legacy level).
async function levelledClasses(env, schoolId) {
  const rows = await all(env.DB,
    `SELECT cl.id, cl.name, COALESCE(l.ordinal, cl.level) AS ord FROM ClassLevel cl LEFT JOIN Level l ON l.id = cl.levelId
      WHERE cl.schoolId = ?`, [schoolId]);
  return rows.filter((r) => r.ord != null);
}

// Current classes whose students were in `classId` `offset` years ago.
async function currentClassesFor(env, cls, offset) {
  if (!offset) return [cls.id];
  const list = await levelledClasses(env, cls.schoolId);
  const me = list.find((r) => r.id === cls.id);
  if (!me) return [];
  const ords = [...new Set(list.map((r) => Number(r.ord)))].sort((a, b) => a - b);
  const target = ords[ords.indexOf(Number(me.ord)) + offset];
  if (target == null) return [];
  return list.filter((r) => Number(r.ord) === target).map((r) => r.id);
}

// Context for a semester / date: { year, semester, cutoff }.
export async function periodOf(env, cls, { semesterId, date } = {}) {
  let sm = null;
  if (semesterId) sm = await one(env.DB, 'SELECT * FROM Semester WHERE id = ?', [semesterId]);
  else if (date && cls?.schoolId) {
    sm = await one(env.DB,
      `SELECT sm.* FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId
        WHERE y.schoolId = ? AND sm.startDate <= ? AND sm.endDate >= ? LIMIT 1`, [cls.schoolId, date, date]);
  }
  const year = sm ? await one(env.DB, 'SELECT * FROM SchoolYear WHERE id = ?', [sm.schoolYearId]) : null;
  return { semester: sm, year, cutoff: date || sm?.endDate || null };
}

// Students of a class for a period. Options: { semesterId, date, schoolYearId, cols }.
// `cols` = extra Student columns (SQL, alias st). Returns rows with
// id, studentId, fullName, joinedDate (+ cols), sorted by name.
export async function classRoster(env, classId, opts = {}) {
  const cls = typeof classId === 'object' ? classId : await one(env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
  if (!cls) return [];
  const extra = opts.cols ? `, ${opts.cols}` : '';
  const sel = `SELECT st.id, st.id AS studentId, st.fullName, ${JOINED_SQL('st')} AS joinedDate${extra} FROM Student st`;
  let year = null; let cutoff = opts.date || null;
  if (opts.schoolYearId) {
    year = await one(env.DB, 'SELECT * FROM SchoolYear WHERE id = ?', [opts.schoolYearId]);
    cutoff = cutoff || year?.endDate || null;
  } else if (opts.semesterId || opts.date) {
    const p = await periodOf(env, cls, opts);
    year = p.year; cutoff = p.cutoff;
  }
  const joinWhere = cutoff ? ` AND ${JOINED_SQL('st')} <= ?` : '';
  const joinArgs = cutoff ? [cutoff] : [];
  if (!year) {
    return all(env.DB, `${sel} WHERE st.classId = ?${joinWhere} ORDER BY st.fullName ASC`, [cls.id, ...joinArgs]);
  }
  const offset = await yearOffset(env, year);
  const fromClasses = await currentClassesFor(env, cls, offset);
  const ph = fromClasses.map(() => '?').join(',');
  // Explicit Enrollment for that year wins; otherwise the level-offset default.
  const rows = await all(env.DB,
    `${sel}
      LEFT JOIN Enrollment en ON en.studentId = st.id AND en.schoolYearId = ?
      WHERE ((en.id IS NOT NULL AND en.classId = ?)
         ${fromClasses.length ? `OR (en.id IS NULL AND st.classId IN (${ph}))` : ''})${joinWhere}
      ORDER BY st.fullName ASC`,
    [year.id, cls.id, ...fromClasses, ...joinArgs]);
  return rows;
}

// The class a student belonged to in a given year (null = not at the school then).
export async function studentClassInYear(env, student, year) {
  const en = await one(env.DB, 'SELECT classId FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [student.id, year.id]);
  if (en) return en.classId;
  const joined = student.enrolledDate || String(student.createdAt || '').slice(0, 10);
  if (year.endDate && joined && joined > year.endDate) return null;
  const offset = await yearOffset(env, year);
  if (!offset) return student.classId;
  const cur = await one(env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [student.classId]);
  if (!cur) return null;
  const list = await levelledClasses(env, cur.schoolId);
  const me = list.find((r) => r.id === cur.id);
  if (!me) return null;
  const ords = [...new Set(list.map((r) => Number(r.ord)))].sort((a, b) => a - b);
  const target = ords[ords.indexOf(Number(me.ord)) - offset];
  if (target == null) return null;
  return list.filter((r) => Number(r.ord) === target).sort((a, b) => a.name.localeCompare(b.name))[0]?.id || null;
}
