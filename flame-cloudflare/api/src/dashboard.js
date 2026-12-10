// ─────────────────────────────────────────────────────────────────────────
// Unified dashboard aggregation (FLAME). Single source of truth shared with
// Reports: both read the structured "Log a Form" submissions (FormSubmission).
//
// Status is DERIVED from the date, never entered by the user:
//   expected  — none of the expected sessions have been logged yet
//   pending   — some but not all expected sessions logged
//   completed — all expected sessions logged (actual >= expected)
//
// Expected frequencies (requirements §8):
//   morning_assembly     = every school day
//   classroom_visitation = every class every school day
//   values               = once per class per week
//   activity             = once per school per week
//   formation / medical  = counts only (no target → status by presence)
//   follow_up            = counts only
//
// Missions (admin-managed) are included as their own category + KPI.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, chunk } from './db.js';
import { resolveScope } from './scope.js';

const parse = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const dtStart = (s) => `${String(s).slice(0, 10)} 00:00:00`;
const dtEnd = (s) => `${String(s).slice(0, 10)} 23:59:59`;

function workingDaysInRange(from, to, workingDays = '1,2,3,4,5') {
  const set = new Set(String(workingDays).split(',').map((x) => parseInt(x, 10)).filter(Boolean));
  const start = parse(from); const end = parse(to);
  if (end < start) return 0;
  // O(1) math: full weeks contribute |set| working days each; then add the
  // remainder days. Avoids a day-by-day loop (which could run for huge ranges).
  const totalDays = Math.floor((end.getTime() - start.getTime()) / 86400e3) + 1;
  const fullWeeks = Math.floor(totalDays / 7);
  let n = fullWeeks * set.size;
  const rem = totalDays - fullWeeks * 7;
  let js = start.getUTCDay();
  for (let i = 0; i < rem; i++) {
    const isoDay = js === 0 ? 7 : js;
    if (set.has(isoDay)) n++;
    js = (js + 1) % 7;
  }
  return n;
}
function weeksInRange(from, to) {
  const weekStart = (d) => { const x = new Date(d); const js = x.getUTCDay(); const back = js === 0 ? 6 : js - 1; x.setUTCDate(x.getUTCDate() - back); return x; };
  const first = weekStart(parse(from)).getTime();
  const last = weekStart(parse(to)).getTime();
  return Math.max(1, Math.round((last - first) / (7 * 86400e3)) + 1);
}

// The dashboard categories, mapped from the structured form types.
const CATEGORIES = [
  { id: 'morning_assembly',     label: 'Morning Assembly',    icon: '🌅', freq: 'daily' },
  { id: 'classroom_visitation', label: 'Classroom Visitation', icon: '🏫', freq: 'daily_per_class' },
  { id: 'values',               label: 'Values',               icon: '❤', freq: 'weekly_per_class' },
  { id: 'activity',             label: 'Activities',           icon: '🎒', freq: 'weekly' },
  { id: 'formation',            label: 'Formation',            icon: '📖', freq: 'count' },
  { id: 'medical_awareness',    label: 'Medical Awareness',    icon: '🩺', freq: 'count' },
  { id: 'medical_checkup',      label: 'Medical Checkup',      icon: '🏥', freq: 'count' },
  { id: 'follow_up',            label: 'Follow Up',            icon: '✅', freq: 'count' },
];

// Expected number of sessions for a school/category in the range.
function expectedCount(cat, school, from, to) {
  const days = workingDaysInRange(from, to, school.workingDays);
  const weeks = weeksInRange(from, to);
  const classes = school._classCount || 0;
  switch (cat.freq) {
    case 'daily': return days;                       // 1 assembly per school day
    case 'daily_per_class': return days * classes;   // visitation: every class every school day
    case 'weekly_per_class': return weeks * classes; // values: once per class per week
    case 'weekly': return weeks;                     // activity: once per school per week
    default: return 0;                               // count-only categories
  }
}

// Derive status from actual vs expected.
function deriveStatus(actual, expected) {
  if (expected <= 0) return actual > 0 ? 'completed' : 'expected'; // count-only: done if anything logged
  if (actual <= 0) return 'expected';
  if (actual >= expected) return 'completed';
  return 'pending';
}

export async function dashboardSummary(c) {
  const q = c.req.query();
  // Default range = last 12 months → today. The OLD default (1970–2999) made
  // workingDaysInRange() iterate ~380k days PER school PER category, blowing the
  // Worker CPU limit (503 exceededCpu). A bounded default keeps it cheap even
  // when the client omits from/to.
  const todayStr = new Date().toISOString().slice(0, 10);
  const yearAgo = new Date(Date.now() - 366 * 86400e3).toISOString().slice(0, 10);
  const from = (q.from || yearAgo).slice(0, 10);
  const to = (q.to || todayStr).slice(0, 10);
  const schoolFilter = q.schoolId || null;
  const typeFilter = q.typeId || null;       // restrict to one category id
  const statusFilter = q.status || null;      // expected|pending|completed

  // Role scoping (spec): admin & team_member see every school; resident/priest
  // see their country's schools; teacher/principal see only their school(s).
  // resolveScope already expands a country assignment to all its schools.
  const user = c.get('user');
  const scope = await resolveScope(c.env, user);

  // Schools (+ class counts for per-class expectations).
  // Education centers (kind='education_center') have no morning assembly /
  // values / activities / timetable, so they are excluded from dashboard metrics.
  let schools = schoolFilter
    ? await all(c.env.DB, 'SELECT * FROM School WHERE id = ?', [schoolFilter])
    : await all(c.env.DB, 'SELECT * FROM School');
  schools = schools.filter((s) => s.kind !== 'education_center');
  if (q.countryId && !schoolFilter) schools = schools.filter((s) => s.countryId === q.countryId);
  // Restrict to the schools this user may see (unless they're global).
  if (!scope.all) schools = schools.filter((s) => scope.schoolIds.has(s.id));
  const schoolIds = schools.map((s) => s.id);
  // Per-school class counts in ONE grouped query (was N+1 — a per-school COUNT
  // loop that exhausted the Worker's subrequest/CPU budget and 503'd).
  const classCounts = {};
  // D1 allows 100 bound parameters per statement, so large school lists are
  // queried in chunks (results are per-school, so merging is exact).
  for (const part of chunk(schoolIds)) {
    const ph = part.map(() => '?').join(',');
    const rows = await all(c.env.DB,
      `SELECT schoolId, COUNT(*) AS n FROM ClassLevel WHERE schoolId IN (${ph}) GROUP BY schoolId`,
      part);
    for (const r of rows) classCounts[r.schoolId] = r.n || 0;
  }
  for (const s of schools) s._classCount = classCounts[s.id] || 0;

  // Aggregate submissions in SQL (D1 does the counting in native code) instead
  // of pulling every row and tallying in JS — the JS loop over thousands of
  // rows was the main CPU cost that tripped the Worker "exceededCpu" limit.
  const actualOf = {}; // `${schoolId}:${formType}` -> count
  const latestOf = {}; // schoolId -> latest date
  let activeSchoolSet = new Set();
  for (const part of chunk(schoolIds, 80)) {
    const ph = part.map(() => '?').join(',');
    const counts = await all(c.env.DB,
      `SELECT schoolId, formType, COUNT(*) AS n, MAX(sessionDate) AS latest FROM FormSubmission
       WHERE schoolId IN (${ph}) AND sessionDate >= ? AND sessionDate <= ?
       GROUP BY schoolId, formType`,
      [...part, dtStart(from), dtEnd(to)]);
    for (const r of counts) {
      actualOf[`${r.schoolId}:${r.formType}`] = r.n || 0;
      const d = String(r.latest).slice(0, 10);
      if (!latestOf[r.schoolId] || d > latestOf[r.schoolId]) latestOf[r.schoolId] = d;
      if (r.n > 0) activeSchoolSet.add(r.schoolId);
    }
  }

  const cats = typeFilter ? CATEGORIES.filter((x) => x.id === typeFilter) : CATEGORIES;
  const matchStatus = (st) => !statusFilter || st === statusFilter;

  // by-school (+ per-category detail for the "Detailed Story" drill-down)
  const bySchool = schools.map((s) => {
    let total = 0, completed = 0, pending = 0, expected = 0;
    const categories = [];
    for (const cat of cats) {
      const actual = actualOf[`${s.id}:${cat.id}`] || 0;
      const exp = expectedCount(cat, s, from, to);
      const st = deriveStatus(actual, exp);
      categories.push({
        typeId: cat.id, label: cat.label, icon: cat.icon,
        actual, expected: exp, status: st,
        countOnly: cat.freq === 'count',
      });
      if (!matchStatus(st)) continue;
      total++;
      if (st === 'completed') completed++;
      else if (st === 'pending') pending++;
      else expected++;
    }
    const signal = total ? completed / total : 0;
    return {
      schoolId: s.id, school: s.name,
      totalMissions: total, completed, pending, expected,
      completionPct: total ? Math.round(signal * 100) : 0,
      status: signal >= 0.85 ? 'Strong' : 'Growing',
      latest: latestOf[s.id] || null,
      categories,
    };
  });

  // by-category (across all in-scope schools)
  const byCategory = cats.map((cat) => {
    let completed = 0, pending = 0, expected = 0, schoolsTouched = 0;
    for (const s of schools) {
      const actual = actualOf[`${s.id}:${cat.id}`] || 0;
      const exp = expectedCount(cat, s, from, to);
      const st = deriveStatus(actual, exp);
      if (actual > 0) schoolsTouched++;
      if (!matchStatus(st)) continue;
      if (st === 'completed') completed++;
      else if (st === 'pending') pending++;
      else expected++;
    }
    const total = completed + pending + expected;
    return { typeId: cat.id, label: cat.label, icon: cat.icon, total, completed, pending, expected, schools: schoolsTouched };
  }).filter((x) => x.total > 0);

  // ── Missions (admin-managed) as their own category + KPI ──
  const mConds = []; const mParams = [];
  // Mission overlaps the range if it starts on/before `to` and ends on/after `from`.
  mConds.push('date(startDate) <= ?'); mParams.push(to);
  mConds.push('date(endDate) >= ?'); mParams.push(from);
  const missions = await all(c.env.DB, `SELECT m.* FROM Mission m WHERE ${mConds.join(' AND ')}`, mParams);
  // Keep only missions that touch a school this user may see. When a school
  // filter is set, narrow to that school; otherwise narrow to the in-scope set.
  const inScopeSchoolIds = new Set(schoolIds); // schoolIds already scope-filtered above
  // Fetch all mission→school links for the in-range missions in ONE query
  // (was two separate per-mission loops → N+1 that helped 503 this route).
  const missionSchoolsByMission = {};
  for (const part of chunk(missions.map((m) => m.id))) {
    const mph = part.map(() => '?').join(',');
    const links = await all(c.env.DB,
      `SELECT missionId, schoolId FROM MissionSchool WHERE missionId IN (${mph})`,
      part);
    for (const r of links) {
      (missionSchoolsByMission[r.missionId] ||= []).push(r.schoolId);
    }
  }
  let missionList = missions.filter((m) => {
    const rows = missionSchoolsByMission[m.id] || [];
    return rows.some((sid) => (schoolFilter ? sid === schoolFilter : inScopeSchoolIds.has(sid)));
  });
  const mState = (m) => (m.status === 'completed' ? 'completed' : m.status === 'expected' ? 'expected' : 'pending');
  const mCompleted = missionList.filter((m) => mState(m) === 'completed').length;
  const mPending = missionList.filter((m) => mState(m) === 'pending').length;
  const mExpected = missionList.filter((m) => mState(m) === 'expected').length;
  const missionsSummary = {
    typeId: 'missions', label: 'Missions', icon: '🚩',
    total: missionList.length, completed: mCompleted, pending: mPending, expected: mExpected,
    // Distinct in-scope schools touched by the listed missions (was always 0).
    schools: new Set(missionList.flatMap((m) => (missionSchoolsByMission[m.id] || [])
      .filter((sid) => (schoolFilter ? sid === schoolFilter : inScopeSchoolIds.has(sid))))).size,
  };
  if (missionList.length && (!typeFilter || typeFilter === 'missions')) byCategory.push(missionsSummary);

  // missionSchoolsByMission is already built above (single batched query).

  // Per-school missions breakdown (for the Schools × Missions table).
  const missionsBySchool = schools.map((s) => {
    const sm = missionList.filter((m) => (missionSchoolsByMission[m.id] || []).includes(s.id));
    const completed = sm.filter((m) => mState(m) === 'completed').length;
    const pending = sm.filter((m) => mState(m) === 'pending').length;
    const expected = sm.filter((m) => mState(m) === 'expected').length;
    const total = sm.length;
    const signal = total ? completed / total : 0;
    return {
      schoolId: s.id, school: s.name,
      total, completed, pending, expected,
      completionPct: total ? Math.round(signal * 100) : 0,
      status: signal >= 0.85 ? 'Strong' : 'Growing',
    };
  }).filter((x) => x.total > 0);

  // Add a "Missions" row into each school's Detailed-Story categories so the
  // drill-down lists missions alongside the 8 activity areas.
  if (!typeFilter || typeFilter === 'missions') {
    for (const s of bySchool) {
      const sm = missionList.filter((m) => (missionSchoolsByMission[m.id] || []).includes(s.schoolId));
      if (!sm.length) continue;
      const done = sm.filter((m) => mState(m) === 'completed').length;
      const st = done === sm.length ? 'completed' : done > 0 ? 'pending' : 'expected';
      s.categories.push({
        typeId: 'missions', label: 'Missions', icon: '🚩',
        actual: done, expected: sm.length, status: st, countOnly: false, isMissions: true,
      });
    }
  }

  // KPIs — totals across categories (+ missions).
  const kTotal = byCategory.reduce((n, x) => n + x.total, 0);
  const kCompleted = byCategory.reduce((n, x) => n + x.completed, 0);
  const kPending = byCategory.reduce((n, x) => n + x.pending, 0);
  const kExpected = byCategory.reduce((n, x) => n + x.expected, 0);
  const activeSchools = activeSchoolSet.size;
  const completionSignal = kTotal ? Math.round((kCompleted / kTotal) * 100) : 0;

  return c.json({
    range: { from, to },
    kpis: {
      totalMissions: kTotal, activeSchools, completionSignal,
      completed: kCompleted, pending: kPending, expected: kExpected,
      missions: missionList.length,
    },
    bySchool,
    byCategory,
    missionsBySchool,
    missions: { total: missionList.length, completed: mCompleted, pending: mPending, expected: mExpected },
  });
}
