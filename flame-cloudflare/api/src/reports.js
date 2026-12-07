// ─────────────────────────────────────────────────────────────────────────
// Reports (FLAME Requirements v1 §8). 11 reports, each with a required date
// range (max one school year). Aggregates the 8 structured forms
// (FormSubmission/FormAnswer) into the layouts shown in the sample PDFs.
//
// Expected frequencies for % (requirements §8):
//   morning assembly = every school day
//   values           = once per class per week
//   activities       = weekly per school
//   classroom visit  = every class every school day (principal visits only)
//   formation/medical= counts only
// School days = each school's workingDays (default Mon-Fri) within the range.
// Colour key handled client-side: green >=90, amber 75-89, red <75.
// ─────────────────────────────────────────────────────────────────────────
import { all, one } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, rolesOf, canSchool } from './scope.js';

const iso = (d) => d.toISOString().slice(0, 10);
const parse = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const dtStart = (s) => `${String(s).slice(0, 10)} 00:00:00`;
const dtEnd = (s) => `${String(s).slice(0, 10)} 23:59:59`;

// Count working days in [from,to] for a school (workingDays like "1,2,3,4,5",
// where 1=Mon..7=Sun; JS getUTCDay: 0=Sun..6=Sat).
function workingDaysInRange(from, to, workingDays = '1,2,3,4,5') {
  const set = new Set(String(workingDays).split(',').map((x) => parseInt(x, 10)).filter(Boolean));
  let n = 0; const cur = parse(from); const end = parse(to);
  while (cur <= end) {
    const jsDay = cur.getUTCDay();            // 0..6 (Sun..Sat)
    const isoDay = jsDay === 0 ? 7 : jsDay;    // 1..7 (Mon..Sun)
    if (set.has(isoDay)) n++;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return n;
}

// Weeks touching the range (ISO-ish: count distinct Mon-anchored weeks).
function weeksInRange(from, to) {
  const start = parse(from), end = parse(to);
  const weekStart = (d) => { const x = new Date(d); const js = x.getUTCDay(); const back = js === 0 ? 6 : js - 1; x.setUTCDate(x.getUTCDate() - back); return x; };
  const first = weekStart(start).getTime();
  const last = weekStart(end).getTime();
  return Math.round((last - first) / (7 * 86400e3)) + 1;
}
// Which 0-based week index a date falls in, relative to the range start's week.
function weekIndex(from, date) {
  const weekStart = (d) => { const x = new Date(d); const js = x.getUTCDay(); const back = js === 0 ? 6 : js - 1; x.setUTCDate(x.getUTCDate() - back); return x; };
  const base = weekStart(parse(from)).getTime();
  const wk = weekStart(parse(date)).getTime();
  return Math.round((wk - base) / (7 * 86400e3));
}

const pct = (num, den) => (den > 0 ? Math.round((num / den) * 100) : 0);
const dayLabel = (s) => { const d = parse(s); return `${d.getUTCDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]}`; };

// Resolve the schools in scope for a (country-filtered) report.
// Education centers (kind='education_center') are EXCLUDED: the FLAME activity
// reports (assembly/values/activities/visitations/formation/medical/follow-up)
// are all school-only concepts. Centers have their own attendance + grade
// reports (/api/attendance/report, /api/grades/report).
async function scopedSchools(env, user, countryId) {
  const scope = await resolveScope(env, user);
  let schools = countryId
    ? await all(env.DB, "SELECT * FROM School WHERE countryId = ? AND (kind IS NULL OR kind != 'education_center') ORDER BY name ASC", [countryId])
    : await all(env.DB, "SELECT * FROM School WHERE (kind IS NULL OR kind != 'education_center') ORDER BY name ASC");
  if (!scope.all) schools = schools.filter((s) => scope.schoolIds.has(s.id));
  return schools;
}

// Load submissions of a form type for a set of schools within the range.
async function subs(env, formType, schoolIds, from, to) {
  if (!schoolIds.length) return [];
  const ph = schoolIds.map(() => '?').join(',');
  return await all(env.DB,
    `SELECT * FROM FormSubmission WHERE formType = ? AND schoolId IN (${ph}) AND sessionDate >= ? AND sessionDate <= ? ORDER BY sessionDate ASC`,
    [formType, ...schoolIds, dtStart(from), dtEnd(to)]);
}
async function answersFor(env, submissionIds) {
  if (!submissionIds.length) return {};
  // D1 limits bound parameters per query (~100). Batch the IN(...) list so
  // reports with many submissions (e.g. daily visitations) don't 500.
  const byId = {};
  const CHUNK = 90;
  for (let i = 0; i < submissionIds.length; i += CHUNK) {
    const slice = submissionIds.slice(i, i + CHUNK);
    const ph = slice.map(() => '?').join(',');
    const rows = await all(env.DB, `SELECT * FROM FormAnswer WHERE submissionId IN (${ph})`, slice);
    for (const r of rows) (byId[r.submissionId] ||= []).push(r);
  }
  return byId;
}

export function registerReports(app) {
  // Catalogue of reports the current user may open (for the client picker).
  app.get('/api/reports/catalogue', requireAuth(), (c) => {
    const roles = rolesOf(c.get('user'));
    const isPrincipal = roles.includes('principal') && !roles.includes('admin');
    const list = [
      { id: 'school', label: 'School report', scope: 'school' },
      { id: 'teacher', label: 'Teacher report', scope: 'teacher' },
      { id: 'country', label: 'Country overview', scope: 'country' },
      { id: 'morning_assembly', label: 'Morning assembly', scope: 'country' },
      { id: 'values', label: 'Values', scope: 'country' },
      { id: 'activities', label: 'Activities', scope: 'country' },
      { id: 'formation', label: 'Formation', scope: 'country' },
      { id: 'medical', label: 'Medical', scope: 'country' },
      { id: 'classroom_visitations', label: 'Classroom visitations', scope: 'country' },
      { id: 'follow_up', label: 'Follow up', scope: 'country' },
      { id: 'birthdays', label: 'Birthdays', scope: 'system' },
    ].filter((r) => !(isPrincipal && r.id === 'follow_up')); // principals: no Follow Up
    return c.json(list);
  });

  // Common query parsing: ?from&to&countryId&schoolId&teacherId
  const range = (c) => {
    const q = c.req.query();
    return { from: q.from, to: q.to, countryId: q.countryId || null, schoolId: q.schoolId || null, teacherId: q.teacherId || null };
  };
  const guardRange = (r) => (!r.from || !r.to) ? 'A date range is required' : (parse(r.to) < parse(r.from) ? 'End date must be after start date' : null);

  // ── Morning Assembly (country) ──
  app.get('/api/reports/morning_assembly', requireAuth(), async (c) => {
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const rows = await subs(c.env, 'morning_assembly', ids, r.from, r.to);
    const ansBy = await answersFor(c.env, rows.map((x) => x.id));
    const items = await all(c.env.DB, "SELECT DISTINCT label FROM FormQuestion WHERE formType='morning_assembly' AND active=1 ORDER BY \"order\" ASC");
    const itemLabels = items.map((i) => i.label);

    const perSchool = schools.map((s) => {
      const srows = rows.filter((x) => x.schoolId === s.id);
      const days = workingDaysInRange(r.from, r.to, s.workingDays);
      const loggedDates = new Set(srows.map((x) => String(x.sessionDate).slice(0, 10)));
      const itemDone = {}; for (const l of itemLabels) itemDone[l] = { done: 0, total: 0 };
      for (const sr of srows) for (const a of (ansBy[sr.id] || [])) {
        if (itemDone[a.questionLabel]) { itemDone[a.questionLabel].total++; if (String(a.answer).toLowerCase() === 'yes') itemDone[a.questionLabel].done++; }
      }
      // days not logged
      const notLogged = [];
      const cur = parse(r.from), end = parse(r.to);
      const wd = new Set(String(s.workingDays || '1,2,3,4,5').split(',').map((x) => parseInt(x, 10)));
      while (cur <= end) { const isoD = cur.getUTCDay() === 0 ? 7 : cur.getUTCDay(); if (wd.has(isoD)) { const ds = iso(cur); if (!loggedDates.has(ds)) notLogged.push(dayLabel(ds)); } cur.setUTCDate(cur.getUTCDate() + 1); }
      return {
        schoolId: s.id, school: s.name, daysLogged: loggedDates.size, schoolDays: days,
        loggedPct: pct(loggedDates.size, days), daysNotLogged: notLogged,
        items: itemLabels.map((l) => ({ label: l, donePct: pct(itemDone[l].done, itemDone[l].total) })),
      };
    });
    const totalLogged = perSchool.reduce((a, s) => a + s.daysLogged, 0);
    const totalDays = perSchool.reduce((a, s) => a + s.schoolDays, 0);
    return c.json({
      report: 'morning_assembly', from: r.from, to: r.to,
      schools: schools.length, itemLabels,
      kpis: { loggedAcross: `${totalLogged}/${totalDays}`, loggedPct: pct(totalLogged, totalDays),
              best: Math.max(0, ...perSchool.map((s) => s.loggedPct)), lowest: perSchool.length ? Math.min(...perSchool.map((s) => s.loggedPct)) : 0 },
      perSchool,
    });
  });

  // ── Activities (country) ──
  app.get('/api/reports/activities', requireAuth(), async (c) => {
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const rows = await subs(c.env, 'activity', ids, r.from, r.to);
    const weeks = weeksInRange(r.from, r.to);
    const photosFor = await answersFor(c.env, []); // not needed; photos counted separately
    const perSchool = schools.map((s) => {
      const srows = rows.filter((x) => x.schoolId === s.id);
      const covered = new Set(srows.map((x) => weekIndex(r.from, x.sessionDate)));
      return { schoolId: s.id, school: s.name, weeks: [...Array(weeks)].map((_, i) => covered.has(i)),
               coveredCount: covered.size, totalWeeks: weeks, coveredPct: pct(covered.size, weeks),
               activities: srows.length };
    });
    const list = [];
    for (const x of rows) {
      const ph = await one(c.env.DB, 'SELECT COUNT(*) AS n FROM FormPhoto WHERE submissionId = ?', [x.id]);
      list.push({ date: String(x.sessionDate).slice(0, 10), school: schools.find((s) => s.id === x.schoolId)?.name || '', title: x.title, photos: ph.n });
    }
    const coveredTotal = perSchool.reduce((a, s) => a + s.coveredCount, 0);
    const weekTotal = perSchool.reduce((a, s) => a + s.totalWeeks, 0);
    let photoTotal = 0; for (const it of list) photoTotal += it.photos;
    return c.json({ report: 'activities', from: r.from, to: r.to, schools: schools.length,
      kpis: { coverage: `${coveredTotal}/${weekTotal}`, coveragePct: pct(coveredTotal, weekTotal), activities: rows.length, photos: photoTotal },
      perSchool, list });
  });

  // ── Medical (country) ──
  app.get('/api/reports/medical', requireAuth(), async (c) => {
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const aware = await subs(c.env, 'medical_awareness', ids, r.from, r.to);
    const checkup = await subs(c.env, 'medical_checkup', ids, r.from, r.to);
    const perSchool = schools.map((s) => {
      const aw = aware.filter((x) => x.schoolId === s.id); const ck = checkup.filter((x) => x.schoolId === s.id);
      return { schoolId: s.id, school: s.name, awarenessSessions: aw.length,
               attended: aw.reduce((a, x) => a + (x.numAttended || 0), 0),
               checkupDays: ck.length, childrenChecked: ck.reduce((a, x) => a + (x.numAttended || 0), 0) };
    });
    const awarenessList = aware.map((x) => ({ date: String(x.sessionDate).slice(0, 10), school: schools.find((s) => s.id === x.schoolId)?.name || '', topic: x.topic, presenter: x.presenter || '-', attended: x.numAttended || 0 }));
    return c.json({ report: 'medical', from: r.from, to: r.to, schools: schools.length,
      kpis: { awarenessSessions: aware.length, attended: perSchool.reduce((a, s) => a + s.attended, 0), checkupDays: checkup.length, childrenChecked: perSchool.reduce((a, s) => a + s.childrenChecked, 0) },
      perSchool, awarenessList });
  });

  // ── Formation (country) ──
  app.get('/api/reports/formation', requireAuth(), async (c) => {
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const rows = await subs(c.env, 'formation', ids, r.from, r.to);
    const perSchool = schools.map((s) => { const sr = rows.filter((x) => x.schoolId === s.id); return { schoolId: s.id, school: s.name, sessions: sr.length, teachers: sr.reduce((a, x) => a + (x.numAttended || 0), 0) }; });
    const list = rows.map((x) => ({ date: String(x.sessionDate).slice(0, 10), school: schools.find((s) => s.id === x.schoolId)?.name || '', topic: x.topic, presenter: x.presenter || '-', teachers: x.numAttended || 0 }));
    return c.json({ report: 'formation', from: r.from, to: r.to, schools: schools.length,
      kpis: { sessions: rows.length, teachers: perSchool.reduce((a, s) => a + s.teachers, 0) }, perSchool, list });
  });

  // ── Follow Up (country) — not available to principals ──
  app.get('/api/reports/follow_up', requireAuth(), async (c) => {
    const roles = rolesOf(c.get('user'));
    if (roles.includes('principal') && !roles.includes('admin')) return c.json({ error: 'Not available to principals' }, 403);
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const rows = await subs(c.env, 'follow_up', ids, r.from, r.to);
    const ansBy = await answersFor(c.env, rows.map((x) => x.id));
    const questions = (await all(c.env.DB, "SELECT label FROM FormQuestion WHERE formType='follow_up' AND active=1 ORDER BY \"order\" ASC")).map((x) => x.label);
    // latest per school
    const latest = {};
    for (const x of rows) { if (!latest[x.schoolId] || x.sessionDate > latest[x.schoolId].sessionDate) latest[x.schoolId] = x; }
    const perSchool = schools.filter((s) => latest[s.id]).map((s) => {
      const sub = latest[s.id]; const ans = ansBy[sub.id] || [];
      const who = sub.loggedById;
      const answers = questions.map((q) => ({ q, a: (ans.find((x) => x.questionLabel === q)?.answer) || '-' }));
      return { schoolId: s.id, school: s.name, date: String(sub.sessionDate).slice(0, 10), loggedById: who, answers };
    });
    // KPI: how many schools answered yes to each question (latest)
    const kpis = { withFollowUp: `${perSchool.length}/${schools.length}` };
    questions.forEach((q, i) => { kpis[`q${i}`] = `${perSchool.filter((p) => String(p.answers[i].a).toLowerCase() === 'yes').length}/${schools.length}`; });
    return c.json({ report: 'follow_up', from: r.from, to: r.to, schools: schools.length, questions, kpis, perSchool });
  });

  // ── Values (country) ──
  app.get('/api/reports/values', requireAuth(), async (c) => {
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const rows = await subs(c.env, 'values', ids, r.from, r.to);
    const weeks = weeksInRange(r.from, r.to);
    const valueOpts = await all(c.env.DB, 'SELECT id, label FROM ValueOption');
    const perSchool = [];
    for (const s of schools) {
      const classes = await all(c.env.DB, 'SELECT id, name FROM ClassLevel WHERE schoolId = ? ORDER BY "order" ASC', [s.id]);
      const srows = rows.filter((x) => x.schoolId === s.id);
      const classWeeks = classes.length * weeks;
      const covered = new Set();
      for (const x of srows) if (x.classId) covered.add(`${x.classId}:${weekIndex(r.from, x.sessionDate)}`);
      // per value counts
      const perValue = {}; for (const v of valueOpts) perValue[v.label] = 0;
      for (const x of srows) { const v = valueOpts.find((vo) => vo.id === x.valueId); if (v) perValue[v.label]++; }
      perSchool.push({ schoolId: s.id, school: s.name, classes: classes.length, classWeeks, covered: covered.size, coveredPct: pct(covered.size, classWeeks), perValue });
    }
    const totCovered = perSchool.reduce((a, s) => a + s.covered, 0);
    const totCW = perSchool.reduce((a, s) => a + s.classWeeks, 0);
    return c.json({ report: 'values', from: r.from, to: r.to, schools: schools.length, weeks, values: valueOpts.map((v) => v.label),
      kpis: { coverage: `${totCovered}/${totCW}`, coveragePct: pct(totCovered, totCW) }, perSchool });
  });

  // ── Classroom Visitations (country) ──
  app.get('/api/reports/classroom_visitations', requireAuth(), async (c) => {
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const rows = await subs(c.env, 'classroom_visitation', ids, r.from, r.to);
    const ansBy = await answersFor(c.env, rows.map((x) => x.id));
    const questions = (await all(c.env.DB, "SELECT label FROM FormQuestion WHERE formType='classroom_visitation' AND active=1 ORDER BY \"order\" ASC")).map((x) => x.label);
    const perSchool = [];
    let totVisits = 0, totExpected = 0;
    const qYes = questions.map(() => ({ yes: 0, total: 0 }));
    for (const s of schools) {
      const classRow = await one(c.env.DB, 'SELECT COUNT(*) AS n FROM ClassLevel WHERE schoolId = ?', [s.id]);
      const classCount = (classRow && classRow.n) || 0;
      const days = workingDaysInRange(r.from, r.to, s.workingDays);
      const expected = classCount * days;
      // principal visits count toward the target
      const srows = rows.filter((x) => x.schoolId === s.id);
      const principalVisits = srows.length; // visitorRole stored; target = all visits logged here
      const qstat = questions.map(() => ({ yes: 0, total: 0 }));
      for (const x of srows) for (const a of (ansBy[x.id] || [])) { const qi = questions.indexOf(a.questionLabel); if (qi >= 0) { qstat[qi].total++; qYes[qi].total++; if (String(a.answer).toLowerCase() === 'yes') { qstat[qi].yes++; qYes[qi].yes++; } } }
      totVisits += principalVisits; totExpected += expected;
      perSchool.push({ schoolId: s.id, school: s.name, classes: classCount, visits: principalVisits, expected, donePct: pct(principalVisits, expected),
        questions: questions.map((q, i) => ({ q, yesPct: pct(qstat[i].yes, qstat[i].total) })) });
    }
    return c.json({ report: 'classroom_visitations', from: r.from, to: r.to, schools: schools.length, questions,
      kpis: { visits: `${totVisits}/${totExpected}`, donePct: pct(totVisits, totExpected), qYes: questions.map((q, i) => ({ q, yesPct: pct(qYes[i].yes, qYes[i].total) })) },
      perSchool });
  });

  // ── School report (one school, all forms) ──
  app.get('/api/reports/school', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    if (!r.schoolId) return c.json({ error: 'A school is required' }, 400);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, r.schoolId)) return c.json({ error: 'Forbidden' }, 403);
    const s = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [r.schoolId]);
    if (!s) return c.json({ error: 'Not found' }, 404);
    // The school report covers assembly/values/activities/visitations, none of
    // which apply to an education center. Centers use attendance + grade reports.
    if (s.kind === 'education_center') {
      return c.json({ error: 'This is an education center. Use the Center Attendance and Center Grades reports instead.' }, 400);
    }
    const country = s.countryId ? await one(c.env.DB, 'SELECT name FROM Country WHERE id = ?', [s.countryId]) : null;
    const classes = await all(c.env.DB, 'SELECT id, name FROM ClassLevel WHERE schoolId = ? ORDER BY "order" ASC', [s.id]);
    const days = workingDaysInRange(r.from, r.to, s.workingDays);
    const weeks = weeksInRange(r.from, r.to);
    const isPrincipal = roles.includes('principal') && !roles.includes('admin');

    // Morning assembly
    const ma = await subs(c.env, 'morning_assembly', [s.id], r.from, r.to);
    const maAns = await answersFor(c.env, ma.map((x) => x.id));
    const maItems = (await all(c.env.DB, "SELECT label, optional FROM FormQuestion WHERE formType='morning_assembly' AND active=1 ORDER BY \"order\" ASC"));
    const maLoggedDates = new Set(ma.map((x) => String(x.sessionDate).slice(0, 10)));
    const maItemStat = maItems.map((it) => { let done = 0, total = 0; const notDates = [];
      for (const sub of ma) { const a = (maAns[sub.id] || []).find((x) => x.questionLabel === it.label); if (a) { total++; if (String(a.answer).toLowerCase() === 'yes') done++; else notDates.push(dayLabel(String(sub.sessionDate))); } }
      return { label: it.label, optional: !!it.optional, done, notDone: total - done, donePct: pct(done, total), daysNotDone: notDates }; });

    // Values grid (class × week)
    const vals = await subs(c.env, 'values', [s.id], r.from, r.to);
    const valueOpts = await all(c.env.DB, 'SELECT id, label FROM ValueOption');
    const valueGrid = classes.map((cl) => {
      const cells = [...Array(weeks)].map(() => null);
      let covered = 0;
      for (const x of vals.filter((v) => v.classId === cl.id)) { const wi = weekIndex(r.from, x.sessionDate); if (wi >= 0 && wi < weeks && !cells[wi]) { cells[wi] = valueOpts.find((v) => v.id === x.valueId)?.label || '✓'; covered++; } }
      return { class: cl.name, cells, covered, coveredPct: pct(covered, weeks) };
    });
    const valuesCovered = valueGrid.reduce((a, c2) => a + c2.covered, 0);
    const valuesClassWeeks = classes.length * weeks;

    // Formation & medical
    const formation = await subs(c.env, 'formation', [s.id], r.from, r.to);
    const medAware = await subs(c.env, 'medical_awareness', [s.id], r.from, r.to);
    const medCheck = await subs(c.env, 'medical_checkup', [s.id], r.from, r.to);
    const fmRows = [
      ...formation.map((x) => ({ type: 'Formation', date: String(x.sessionDate).slice(0, 10), topic: x.topic, presenter: x.presenter || '-', count: `${x.numAttended || 0} teachers` })),
      ...medAware.map((x) => ({ type: 'Medical Awareness', date: String(x.sessionDate).slice(0, 10), topic: x.topic, presenter: x.presenter || '-', count: `${x.numAttended || 0} attended` })),
      ...medCheck.map((x) => ({ type: 'Medical Checkup', date: String(x.sessionDate).slice(0, 10), topic: '-', presenter: '-', count: `${x.numAttended || 0} children checked` })),
    ].sort((a, b) => a.date.localeCompare(b.date));

    // Activities by week
    const acts = await subs(c.env, 'activity', [s.id], r.from, r.to);
    const actList = [];
    for (const x of acts) { const ph = await one(c.env.DB, 'SELECT COUNT(*) AS n FROM FormPhoto WHERE submissionId = ?', [x.id]); actList.push({ week: weekIndex(r.from, x.sessionDate) + 1, date: String(x.sessionDate).slice(0, 10), title: x.title, photos: ph.n }); }
    const actWeeksCovered = new Set(acts.map((x) => weekIndex(r.from, x.sessionDate))).size;

    // Visitations per class
    const vis = await subs(c.env, 'classroom_visitation', [s.id], r.from, r.to);
    const visAns = await answersFor(c.env, vis.map((x) => x.id));
    const visQuestions = (await all(c.env.DB, "SELECT label FROM FormQuestion WHERE formType='classroom_visitation' AND active=1 ORDER BY \"order\" ASC")).map((x) => x.label);
    const visPerClass = classes.map((cl) => {
      const cr = vis.filter((v) => v.classId === cl.id);
      const noCounts = visQuestions.map(() => 0);
      for (const x of cr) for (const a of (visAns[x.id] || [])) { const qi = visQuestions.indexOf(a.questionLabel); if (qi >= 0 && String(a.answer).toLowerCase() === 'no') noCounts[qi]++; }
      return { class: cl.name, visits: cr.length, ofDays: days, donePct: pct(cr.length, days), noCounts };
    });
    const visTotal = visPerClass.reduce((a, c2) => a + c2.visits, 0);
    const visExpected = classes.length * days;

    // Follow up (omitted for principals)
    let followUp = null;
    if (!isPrincipal) {
      const fu = await subs(c.env, 'follow_up', [s.id], r.from, r.to);
      const fuAns = await answersFor(c.env, fu.map((x) => x.id));
      const fuQ = (await all(c.env.DB, "SELECT label FROM FormQuestion WHERE formType='follow_up' AND active=1 ORDER BY \"order\" ASC")).map((x) => x.label);
      followUp = { questions: fuQ, rows: fu.map((x) => ({ date: String(x.sessionDate).slice(0, 10), answers: fuQ.map((q) => (fuAns[x.id] || []).find((a) => a.questionLabel === q)?.answer || '-') })) };
    }

    return c.json({
      report: 'school', from: r.from, to: r.to, school: s.name, country: country?.name || s.country || '',
      schoolDays: days, schoolWeeks: weeks, classes: classes.length, isPrincipal,
      kpis: {
        assembly: `${maLoggedDates.size}/${days}`, assemblyPct: pct(maLoggedDates.size, days),
        values: `${valuesCovered}/${valuesClassWeeks}`, valuesPct: pct(valuesCovered, valuesClassWeeks),
        activities: `${actWeeksCovered}/${weeks}`, activitiesPct: pct(actWeeksCovered, weeks),
        formation: formation.length,
        visitations: `${visTotal}/${visExpected}`, visitationsPct: pct(visTotal, visExpected),
      },
      assembly: { loggedDays: maLoggedDates.size, schoolDays: days, items: maItemStat },
      values: { grid: valueGrid, weeks, covered: valuesCovered, classWeeks: valuesClassWeeks, coveredPct: pct(valuesCovered, valuesClassWeeks) },
      formationMedical: fmRows,
      activities: { weeksCovered: actWeeksCovered, totalWeeks: weeks, list: actList },
      visitations: { questions: visQuestions, perClass: visPerClass, total: visTotal, expected: visExpected },
      followUp,
    });
  });

  // ── Teacher report (one teacher, from visitations) ──
  app.get('/api/reports/teacher', requireAuth(), async (c) => {
    const user = c.get('user'); const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    if (!r.teacherId) return c.json({ error: 'A teacher is required' }, 400);
    const teacher = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [r.teacherId]);
    if (!teacher) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, user);
    if (teacher.schoolId && !canSchool(scope, teacher.schoolId)) return c.json({ error: 'Forbidden' }, 403);
    const s = teacher.schoolId ? await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [teacher.schoolId]) : null;
    const country = s?.countryId ? await one(c.env.DB, 'SELECT name FROM Country WHERE id = ?', [s.countryId]) : null;
    const days = workingDaysInRange(r.from, r.to, s?.workingDays);
    const weeks = weeksInRange(r.from, r.to);
    const vis = await all(c.env.DB,
      `SELECT * FROM FormSubmission WHERE formType='classroom_visitation' AND teacherId = ? AND sessionDate >= ? AND sessionDate <= ? ORDER BY sessionDate ASC`,
      [r.teacherId, dtStart(r.from), dtEnd(r.to)]);
    const ansBy = await answersFor(c.env, vis.map((x) => x.id));
    const questions = (await all(c.env.DB, "SELECT label FROM FormQuestion WHERE formType='classroom_visitation' AND active=1 ORDER BY \"order\" ASC")).map((x) => x.label);
    const classesVisited = [...new Set(vis.map((x) => x.classId).filter(Boolean))];
    const classNames = [];
    for (const cid of classesVisited) { const cl = await one(c.env.DB, 'SELECT name FROM ClassLevel WHERE id = ?', [cid]); if (cl) classNames.push(cl.name); }
    // per-question
    const qStat = questions.map(() => ({ yes: 0, no: 0, noDates: [] }));
    for (const x of vis) for (const a of (ansBy[x.id] || [])) { const qi = questions.indexOf(a.questionLabel); if (qi >= 0) { if (String(a.answer).toLowerCase() === 'yes') qStat[qi].yes++; else { qStat[qi].no++; qStat[qi].noDates.push(dayLabel(String(x.sessionDate))); } } }
    // per class
    const perClass = classesVisited.map((cid) => {
      const cr = vis.filter((x) => x.classId === cid);
      const name = classNames[classesVisited.indexOf(cid)];
      const qy = questions.map((q) => { let y = 0, t = 0; for (const x of cr) for (const a of (ansBy[x.id] || [])) if (a.questionLabel === q) { t++; if (String(a.answer).toLowerCase() === 'yes') y++; } return pct(y, t); });
      return { class: name, visits: cr.length, qYesPct: qy };
    });
    // trend by week
    const trend = [...Array(weeks)].map((_, wi) => { const wr = vis.filter((x) => weekIndex(r.from, x.sessionDate) === wi); let y = 0, t = 0; for (const x of wr) for (const a of (ansBy[x.id] || [])) { t++; if (String(a.answer).toLowerCase() === 'yes') y++; } return { week: wi + 1, visits: wr.length, allYesPct: pct(y, t) }; });
    return c.json({ report: 'teacher', from: r.from, to: r.to, teacher: teacher.fullName, school: s?.name || '', country: country?.name || '',
      schoolDays: days, schoolWeeks: weeks,
      kpis: { visitations: vis.length, classesVisited: classNames, perQuestionYesPct: questions.map((q, i) => ({ q, yesPct: pct(qStat[i].yes, qStat[i].yes + qStat[i].no) })) },
      questions: questions.map((q, i) => ({ q, yes: qStat[i].yes, no: qStat[i].no, yesPct: pct(qStat[i].yes, qStat[i].yes + qStat[i].no), noDates: qStat[i].noDates })),
      perClass, trend });
  });

  // ── Country overview (one country, all schools, all forms) ──
  app.get('/api/reports/country', requireAuth(), async (c) => {
    const r = range(c); const err = guardRange(r); if (err) return c.json({ error: err }, 400);
    const schools = await scopedSchools(c.env, c.get('user'), r.countryId);
    const ids = schools.map((s) => s.id);
    const weeks = weeksInRange(r.from, r.to);
    const perSchool = [];
    for (const s of schools) {
      const days = workingDaysInRange(r.from, r.to, s.workingDays);
      const ma = await subs(c.env, 'morning_assembly', [s.id], r.from, r.to);
      const vals = await subs(c.env, 'values', [s.id], r.from, r.to);
      const acts = await subs(c.env, 'activity', [s.id], r.from, r.to);
      const form = await subs(c.env, 'formation', [s.id], r.from, r.to);
      const med = (await subs(c.env, 'medical_awareness', [s.id], r.from, r.to)).length + (await subs(c.env, 'medical_checkup', [s.id], r.from, r.to)).length;
      const vis = await subs(c.env, 'classroom_visitation', [s.id], r.from, r.to);
      const classesN = (await one(c.env.DB, 'SELECT COUNT(*) AS n FROM ClassLevel WHERE schoolId = ?', [s.id])).n;
      perSchool.push({ school: s.name,
        assemblyPct: pct(new Set(ma.map((x) => String(x.sessionDate).slice(0, 10))).size, days),
        valuesPct: pct(new Set(vals.filter((x) => x.classId).map((x) => `${x.classId}:${weekIndex(r.from, x.sessionDate)}`)).size, classesN * weeks),
        activities: acts.length, formation: form.length, medical: med,
        visitationsPct: pct(vis.length, classesN * days) });
    }
    return c.json({ report: 'country', from: r.from, to: r.to, schools: schools.length,
      country: r.countryId ? (await one(c.env.DB, 'SELECT name FROM Country WHERE id = ?', [r.countryId]))?.name : 'All countries',
      perSchool });
  });

  // ── Birthdays (whole system; date-range rule does not apply) ──
  app.get('/api/reports/birthdays', requireAuth(), async (c) => {
    const month = c.req.query('month'); // optional 1..12
    const scope = await resolveScope(c.env, c.get('user'));
    const people = await all(c.env.DB, 'SELECT id, fullName, position, schoolId, birthdate, dob FROM Person WHERE birthdate IS NOT NULL OR dob IS NOT NULL');
    const students = await all(c.env.DB, 'SELECT s.id, s.fullName, s.birthday, cl.name AS className, cl.schoolId FROM Student s LEFT JOIN ClassLevel cl ON cl.id = s.classId WHERE s.birthday IS NOT NULL');
    const out = [];
    const push = (name, role, schoolId, cls, raw) => {
      if (!raw) return; const d = parse(raw); const m = d.getUTCMonth() + 1;
      if (month && Number(month) !== m) return;
      if (!scope.all && schoolId && !scope.schoolIds.has(schoolId)) return;
      out.push({ name, role, class: cls || null, schoolId, day: d.getUTCDate(), month: m });
    };
    for (const p of people) push(p.fullName, p.position || 'Person', p.schoolId, null, p.birthdate || p.dob);
    for (const s of students) push(s.fullName, 'Student', s.schoolId, s.className, s.birthday);
    // attach school names
    const schoolMap = {}; for (const s of await all(c.env.DB, 'SELECT id, name FROM School')) schoolMap[s.id] = s.name;
    out.forEach((o) => { o.school = schoolMap[o.schoolId] || ''; });
    out.sort((a, b) => a.month - b.month || a.day - b.day);
    return c.json({ report: 'birthdays', month: month || 'all', items: out });
  });
}

// Shared export for the route-building parts below.
export const _helpers = {
  iso, parse, dtStart, dtEnd, workingDaysInRange, weeksInRange, weekIndex,
  pct, dayLabel, scopedSchools, subs, answersFor,
};
