// ─────────────────────────────────────────────────────────────────────────
// "Needs attention" panel (FLAME Requirements v1 §12). Shown on the home page
// after login; items are role-specific and scope-limited. Each item links to
// the form/report to act on.
//   resident/priest: morning assembly not logged today (own schools);
//                     no values/formation in the last N weeks
//   team member:     same for assigned schools
//   principal:       classes not visited today (own school)
//   teacher:         flagged forms not logged today
//   admin:           rolled up per country (schools missing assembly today)
// ─────────────────────────────────────────────────────────────────────────
import { all, one } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, rolesOf } from './scope.js';
import { missingGrades } from './academics.js';
import { roleChangeAlerts } from './roles.js';

const todayStr = () => new Date().toISOString().slice(0, 10);
const weeksAgoStr = (n) => new Date(Date.now() - n * 7 * 86400e3).toISOString().slice(0, 10);

// Resolve the requesting user's UI language (same rule as login/§5): their
// country's defaultLanguage; admins default to English. Falls back to 'en'.
async function userLang(env, user) {
  const roles = rolesOf(user);
  if (roles.includes('admin')) {
    // Admin can still prefer FR via the explicit header the client sends.
    return null; // decided by header below
  }
  let countryId = null;
  const uc = await one(env.DB, 'SELECT countryId FROM UserCountry WHERE userId = ? LIMIT 1', [user.id]);
  if (uc) countryId = uc.countryId;
  if (!countryId) {
    const full = await one(env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
    if (full?.personId) {
      const p = await one(env.DB, 'SELECT priestCountryId, schoolId FROM Person WHERE id = ?', [full.personId]);
      if (p?.priestCountryId) countryId = p.priestCountryId;
      else if (p?.schoolId) { const s = await one(env.DB, 'SELECT countryId FROM School WHERE id = ?', [p.schoolId]); countryId = s?.countryId || null; }
    }
  }
  if (!countryId) return 'en';
  const co = await one(env.DB, 'SELECT defaultLanguage FROM Country WHERE id = ?', [countryId]);
  return co?.defaultLanguage === 'fr' ? 'fr' : 'en';
}

// Localized alert text builders.
const T = {
  en: {
    missedCountry: (n, country) => `${n} school${n > 1 ? 's' : ''} missed morning assembly today${country ? ` in ${country}` : ''}`,
    missedSchool: (name) => `Morning assembly not logged today at ${name}`,
    noValues: (weeks, name) => `No values or formation session in ${weeks} weeks at ${name}`,
    notVisited: (cls, school) => `${cls} not visited today (${school})`,
    notVisitedN: (n, names, school) => `${n} classes not visited today (${school}): ${names}`,
    flagNotLogged: (flag) => `${flag} not logged today`,
  },
  fr: {
    missedCountry: (n, country) => `${n} école${n > 1 ? 's' : ''} sans assemblée du matin aujourd'hui${country ? ` au ${country}` : ''}`,
    missedSchool: (name) => `Assemblée du matin non saisie aujourd'hui à ${name}`,
    noValues: (weeks, name) => `Aucune séance de valeurs ou de formation depuis ${weeks} semaines à ${name}`,
    notVisited: (cls, school) => `${cls} non visitée aujourd'hui (${school})`,
    notVisitedN: (n, names, school) => `${n} classes non visitées aujourd'hui (${school}) : ${names}`,
    flagNotLogged: (flag) => `${flag} non saisi aujourd'hui`,
  },
};
const FR_FLAG = { 'morning assembly': "assemblée du matin", 'values': 'valeurs', 'activity': 'activité' };

// Schools in the user's scope (array of {id,name,countryId}).
// Education centers are excluded: they have no morning assembly / activities,
// so none of the attention checks (which are assembly/activity based) apply.
async function scopedSchoolRows(env, user) {
  const scope = await resolveScope(env, user);
  const all1 = await all(env.DB, "SELECT id, name, countryId FROM School WHERE kind IS NULL OR kind != 'education_center'");
  return scope.all ? all1 : all1.filter((s) => scope.schoolIds.has(s.id));
}

// Set of schoolIds that have at least one FormSubmission matching `where` —
// a single grouped query instead of one COUNT(*) per school.
async function schoolIdsWith(env, where, params) {
  const rows = await all(env.DB, `SELECT DISTINCT schoolId FROM FormSubmission WHERE ${where}`, params);
  return new Set(rows.map((r) => r.schoolId));
}

export function registerAttention(app) {
  app.get('/api/attention', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    // Language: country default for scoped users; for admins (no country) honor
    // the client's X-Lang header (the UI sends its current language).
    // Language and scope are independent lookups: fetch them together.
    let [lang, schools] = await Promise.all([userLang(c.env, user), scopedSchoolRows(c.env, user)]);
    if (!lang) { const h = (c.req.header('x-lang') || '').toLowerCase(); lang = h === 'fr' ? 'fr' : 'en'; }
    const L = T[lang] || T.en;
    // Each check below is independent: they run in PARALLEL (was one after the
    // other) and their alerts are joined in the original order at the end.
    const section = (fn) => (async () => { const out = []; await fn(out); return out; })();
    const weeksN = 2; // "last N weeks" — default 2 (requirements §14 open question)

    const isAdmin = roles.includes('admin');
    const isResidentPriest = roles.includes('resident') || roles.includes('priest');
    const isTeam = roles.includes('team_member');
    const isPrincipal = roles.includes('principal');
    const isTeacher = roles.includes('teacher');

    // Morning assembly not logged today (resident/priest/team/admin).
    const sAssembly = section(async (items) => { if (isResidentPriest || isTeam || isAdmin) {
      const missing = [];
      // ONE grouped query for all schools (was one query per school).
      const logged = await schoolIdsWith(c.env, "formType='morning_assembly' AND substr(sessionDate,1,10) = ?", [todayStr()]);
      for (const s of schools) { if (!logged.has(s.id)) missing.push(s); }
      if (isAdmin) {
        // roll up per country; clicking shows the specific schools that missed.
        const byCountry = {};
        for (const s of missing) { const cid = s.countryId || 'none'; (byCountry[cid] ||= []).push(s); }
        const countryNames = Object.fromEntries((await all(c.env.DB, 'SELECT id, name FROM Country')).map((x) => [x.id, x.name]));
        for (const [cid, list] of Object.entries(byCountry)) {
          const co = cid !== 'none' ? { name: countryNames[cid] } : null;
          const n = list.length;
          items.push({
            severity: 'warn',
            text: L.missedCountry(n, co?.name),
            // Deep-link to the dashboard filtered to this country (shows the
            // schools × areas), and carry the exact schools for a detail view.
            to: cid !== 'none' ? `/?country=${cid}` : '/',
            schools: list.map((s) => ({ id: s.id, name: s.name })),
          });
        }
      } else {
        for (const s of missing) items.push({ severity: 'warn', text: L.missedSchool(s.name), to: `/school/${s.id}` });
      }
    } });

    // No values or formation session in the last N weeks (resident/priest/team).
    const sValues = section(async (items) => { if (isResidentPriest || isTeam) {
      const since = weeksAgoStr(weeksN);
      const has = await schoolIdsWith(c.env, "formType IN ('values','formation') AND substr(sessionDate,1,10) >= ?", [since]);
      for (const s of schools) {
        if (!has.has(s.id)) items.push({ severity: 'info', text: L.noValues(weeksN, s.name), to: `/school/${s.id}` });
      }
    } });

    // Principal: classes not visited today (own school).
    const sVisits = section(async (items) => { if (isPrincipal && !isAdmin) {
      // Two queries total: all classes of the principal's schools + the set visited today.
      const ids = schools.map((s) => s.id);
      const classes = ids.length ? await all(c.env.DB, `SELECT id, name, schoolId FROM ClassLevel WHERE schoolId IN (${ids.map(() => '?').join(',')})`, ids) : [];
      const visited = new Set((await all(c.env.DB,
        "SELECT DISTINCT classId FROM FormSubmission WHERE formType='classroom_visitation' AND substr(sessionDate,1,10) = ?",
        [todayStr()])).map((r) => r.classId));
      const byId = Object.fromEntries(schools.map((s) => [s.id, s]));
      // One alert per school, listing the classes not visited yet.
      const bySchool = {};
      for (const cl of classes) if (!visited.has(cl.id)) (bySchool[cl.schoolId] ||= []).push(cl.name);
      for (const [sid, names] of Object.entries(bySchool)) {
        const shown = names.length > 4 ? `${names.slice(0, 4).join(', ')} +${names.length - 4}` : names.join(', ');
        items.push({ severity: 'info', text: names.length === 1 ? L.notVisited(names[0], byId[sid].name) : L.notVisitedN(names.length, shown, byId[sid].name), to: `/school/${sid}` });
      }
    } });

    // Teacher: flagged forms not logged today.
    const sFlags = section(async (items) => { if (isTeacher && !isResidentPriest && !isTeam && !isAdmin) {
      const u = await one(c.env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
      const flags = u?.personId ? (await all(c.env.DB, 'SELECT flag FROM TeacherFlag WHERE personId = ?', [u.personId])).map((f) => f.flag) : [];
      const map = { morning_assembly: 'morning_assembly', values: 'values', activities: 'activity' };
      const counts = await Promise.all(flags.map((flag) => (map[flag] ? one(c.env.DB,
        'SELECT COUNT(*) AS n FROM FormSubmission WHERE formType = ? AND loggedById = ? AND substr(sessionDate,1,10) = ?',
        [map[flag], user.id, todayStr()]) : null)));
      flags.forEach((flag, i) => {
        const r = counts[i]; if (!r) return;
        if (r.n === 0) { const fl = flag.replace('_', ' '); const flTxt = lang === 'fr' ? (FR_FLAG[fl] || fl) : fl; items.push({ severity: 'info', text: L.flagNotLogged(flTxt), to: '/admin?tab=logforms' }); }
      });
    } });

    // Semesters whose end date passed but that couldn't auto-finalize because
    // grades are missing (admin, country resident/priest, the school's
    // principal, and each teacher for their own subjects).
    const sGrades = section(async (items) => { if (isAdmin || isResidentPriest || isPrincipal || isTeacher) {
      const schoolIds = new Set(schools.map((s) => s.id));
      const today = new Date().toISOString().slice(0, 10);
      const ended = await all(c.env.DB,
        `SELECT sm.id, sm.name, y.schoolId, s.name AS schoolName FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId JOIN School s ON s.id = y.schoolId
          WHERE sm.finalizedAt IS NULL AND sm.endDate IS NOT NULL AND sm.endDate < ? AND IFNULL(s.kind, 'school') <> 'education_center'`, [today]);
      let myPid = null;
      if (isTeacher && !isAdmin && !isResidentPriest && !isPrincipal) {
        const u = await one(c.env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
        myPid = u?.personId || '__none__';
      }
      const relevant = ended.filter((sm) => isAdmin || schoolIds.has(sm.schoolId) || myPid);
      const misses = await Promise.all(relevant.map((sm) => missingGrades(c.env, sm.id)));
      for (const [i, sm] of relevant.entries()) {
        const miss = misses[i];
        if (!miss || miss.total === 0) continue;
        let n = miss.total;
        if (myPid) n = miss.classes.flatMap((cl) => cl.subjects).filter((su) => su.teacherId === myPid).reduce((a, su) => a + su.students.length, 0);
        if (!n) continue;
        items.push({
          severity: 'warn',
          text: myPid
            ? (lang === 'fr'
              ? `${sm.name} (${sm.schoolName}) est terminé — saisissez vos ${n} note(s) manquante(s)`
              : `${sm.name} at ${sm.schoolName} has ended — please enter your ${n} missing grade(s)`)
            : (lang === 'fr'
              ? `${sm.name} (${sm.schoolName}) est terminé — ${n} note(s) manquante(s) avant la clôture`
              : `${sm.name} at ${sm.schoolName} has ended — ${n} grade(s) still missing before it can close`),
          to: `/admin?tab=missinggrades&school=${sm.schoolId}&semester=${sm.id}`,
        });
      }
    } });
    // Admin: held students waiting for a promotion decision, and failed summer make-ups.
    const sPromotion = section(async (items) => { if (isAdmin) {
      const held = await all(c.env.DB,
        `SELECT y.schoolId, s.name AS schoolName, COUNT(*) AS n FROM Enrollment e JOIN SchoolYear y ON y.id = e.schoolYearId JOIN School s ON s.id = y.schoolId
          WHERE e.status = 'failed' GROUP BY y.schoolId`);
      for (const h of held) items.push({ severity: 'warn', text: lang === 'fr' ? `${h.n} élève(s) en attente d'une décision de passage — ${h.schoolName}` : `${h.n} student(s) waiting for a promotion decision at ${h.schoolName}`, to: `/admin?tab=promotion&school=${h.schoolId}` });
      const sumFail = await all(c.env.DB,
        `SELECT r.schoolId, s.name AS schoolName, COUNT(DISTINCT r.studentId) AS n FROM Remediation r JOIN School s ON s.id = r.schoolId JOIN Enrollment e ON e.studentId = r.studentId AND e.schoolYearId = r.schoolYearId
          WHERE r.kind = 'summer' AND r.status = 'failed' AND e.status = 'summer' GROUP BY r.schoolId`);
      for (const h of sumFail) items.push({ severity: 'warn', text: lang === 'fr' ? `${h.n} élève(s) ont échoué au rattrapage d'été — ${h.schoolName}` : `${h.n} student(s) failed summer make-up at ${h.schoolName} — decide repeat or promote`, to: `/admin?tab=promotion&school=${h.schoolId}` });
    } });
    // Scheduled jobs (admin): a failed or missed nightly run shows here.
    const sJobs = section(async (items) => { if (isAdmin) {
      try {
        const rows = await all(c.env.DB, "SELECT key, value FROM Setting WHERE key LIKE 'job:%'");
        for (const r of rows) {
          const v = JSON.parse(r.value || '{}'); const name = r.key.slice(4);
          if (v.ok === false) items.unshift({ severity: 'warn', text: `The ${name} scheduled job failed on ${String(v.at || '').slice(0, 10)}: ${v.error || 'unknown error'}`, to: '/admin' });
        }
        const daily = rows.find((r) => r.key === 'job:daily');
        const at = daily ? Date.parse(JSON.parse(daily.value || '{}').at || '') : NaN;
        if (daily && Date.now() - at > 36 * 3600e3) items.unshift({ severity: 'warn', text: 'The nightly academic job has not run for over 36 hours', to: '/admin' });
      } catch { /* Setting table unavailable */ }
    } });
    // Recent role removals: subjects left without a teacher, schools without a principal.
    const sRoles = section(async (items) => {
      try {
        const countrySet = new Set(schools.map((s) => s.countryId).filter(Boolean));
        items.push(...await roleChangeAlerts(c.env, { isAdmin, isPrincipal, isResidentPriest, schoolSet: new Set(schools.map((s) => s.id)), countrySet, adminLink: (tab, sid) => `/admin?tab=${tab}&school=${sid}` }));
      } catch (e) { /* RoleChange table missing on an old DB: no alerts */ }
    });
    const [aRoles, aJobs, ...rest] = await Promise.all([sRoles, sJobs, sAssembly, sValues, sVisits, sFlags, sGrades, sPromotion]);
    // Same order as before: role alerts, job alerts, then the checks in order.
    const items = [...aRoles, ...aJobs, ...rest.flat()];
    return c.json({ count: items.length, items: items.slice(0, 30) });
  });
}
