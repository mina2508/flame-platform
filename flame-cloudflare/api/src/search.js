// ─────────────────────────────────────────────────────────────────────────
// Global search (FLAME Requirements v1 §8). Searches People, Schools, News and
// Activities, grouped by type, limited to what the user may see (scope). The
// navigation search (pages/features by name) is handled client-side since it's
// just the app's own route list filtered by role.
// ─────────────────────────────────────────────────────────────────────────
import { all } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope } from './scope.js';

const like = (s) => `%${String(s).trim().toLowerCase()}%`;

export function registerSearch(app) {
  app.get('/api/search', requireAuth(), async (c) => {
    const user = c.get('user');
    const q = (c.req.query('q') || '').trim();
    if (q.length < 2) return c.json({ query: q, groups: [] });
    const scope = await resolveScope(c.env, user);
    const term = like(q);
    const perType = Math.min(Number(c.req.query('limit')) || 8, 20);

    // Optional explicit institution-kind filter for the Schools block. When
    // omitted, both schools and centers match (Req 15.4); when supplied, only
    // institutions of that kind are returned (Req 15.5).
    const kindRaw = (c.req.query('kind') || '').trim().toLowerCase();
    const kind = (kindRaw === 'school' || kindRaw === 'education_center') ? kindRaw : null;

    // Scope clause for school-bound tables.
    const inSchools = (col) => {
      if (scope.all) return { clause: '', params: [] };
      const ids = [...scope.schoolIds];
      if (!ids.length) return { clause: ` AND ${col} IN ('__none__')`, params: [] };
      return { clause: ` AND ${col} IN (${ids.map(() => '?').join(',')})`, params: ids };
    };

    const groups = [];

    const roles = Array.isArray(user.roles) ? user.roles : [];
    // Staff (Person): admin/team/resident/priest/principal. Not viewer/teacher.
    const canPeople = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest') || roles.includes('principal');
    // Students: everyone except viewer (teachers included, view-only).
    const canStudents = !(roles.includes('viewer') && !roles.some((r) => r !== 'viewer'));

    // Schools — name/city/region. Scoped by id. No implicit `kind` filter, so
    // both schools and centers match (Req 15.4) unless an explicit `kind` query
    // param narrows the results to a single institution kind (Req 15.5).
    {
      const sc = inSchools('id');
      const kindClause = kind ? ' AND kind = ?' : '';
      const kindParams = kind ? [kind] : [];
      const rows = await all(c.env.DB,
        `SELECT id, name, city, region FROM School WHERE (lower(name) LIKE ? OR lower(city) LIKE ? OR lower(region) LIKE ?)${sc.clause}${kindClause} ORDER BY name ASC LIMIT ?`,
        [term, term, term, ...sc.params, ...kindParams, perType]);
      if (rows.length) groups.push({ type: 'schools', label: 'Schools', items: rows.map(r => ({ id: r.id, title: r.name, subtitle: [r.city, r.region].filter(Boolean).join(', '), to: `/school/${r.id}` })) });
    }

    // Classes / Levels — name. Scoped by the class's school. Each result shows
    // its school + country so identically-named classes across schools are
    // distinguishable (e.g. "KG1" at several schools).
    if (canStudents) {
      const sc = inSchools('cl.schoolId');
      // Space-insensitive match so "Level1" finds "Level 1" (and vice versa):
      // compare both the name and a space-stripped name against a space-stripped
      // term, in addition to the normal LIKE.
      const termNoSpace = `%${String(q).trim().toLowerCase().replace(/\s+/g, '')}%`;
      const rows = await all(c.env.DB,
        `SELECT cl.id, cl.name, cl.levelId, s.name AS schoolName, s.id AS schoolId, co.name AS countryName
           FROM ClassLevel cl
           LEFT JOIN School s ON s.id = cl.schoolId
           LEFT JOIN Country co ON co.id = s.countryId
          WHERE (lower(cl.name) LIKE ? OR replace(lower(cl.name), ' ', '') LIKE ?)${sc.clause}
          ORDER BY co.name ASC, s.name ASC, cl.name ASC LIMIT ?`,
        [term, termNoSpace, ...sc.params, perType]);
      if (rows.length) groups.push({
        type: 'classes', label: 'Classes / Levels',
        items: rows.map(r => ({
          id: r.id, title: r.name,
          subtitle: [r.schoolName, r.countryName].filter(Boolean).join(' · ') || 'Class',
          to: `/class/${r.id}`,
        })),
      });
    }

    // People — fullName. A person is visible if their schoolId is in the user's
    // school scope OR their priestCountryId is in the user's country scope — so
    // residents/priests/team_members can find (and see each other as) staff
    // across their whole country, not only school-bound people. Principals stay
    // school-scoped (no country); admins/global see everyone.
    if (canPeople) {
      let clause = ''; let pparams = [term];
      if (!scope.all) {
        const sids = [...scope.schoolIds];
        const cids = [...(scope.countryIds || [])];
        const parts = [];
        if (sids.length) { parts.push(`schoolId IN (${sids.map(() => '?').join(',')})`); pparams.push(...sids); }
        if (cids.length) { parts.push(`priestCountryId IN (${cids.map(() => '?').join(',')})`); pparams.push(...cids); }
        clause = parts.length ? ` AND (${parts.join(' OR ')})` : " AND id IN ('__none__')";
      }
      const rows = await all(c.env.DB,
        `SELECT id, fullName, position, schoolId FROM Person WHERE lower(fullName) LIKE ?${clause} ORDER BY fullName ASC LIMIT ?`,
        [...pparams, perType]);
      if (rows.length) groups.push({ type: 'people', label: 'People', items: rows.map(r => ({ id: r.id, title: r.fullName, subtitle: r.position || '', to: `/person/${r.id}` })) });
    }

    // Students — fullName. Scoped via class → school. Visible to all but viewer.
    if (canStudents) {
      let clause = '', sparams = [term];
      if (!scope.all) {
        const ids = [...scope.schoolIds];
        clause = ids.length ? ` AND cl.schoolId IN (${ids.map(() => '?').join(',')})` : ` AND cl.schoolId IN ('__none__')`;
        sparams = [term, ...ids];
      }
      const rows = await all(c.env.DB,
        `SELECT s.id, s.fullName, cl.name AS className FROM Student s LEFT JOIN ClassLevel cl ON cl.id = s.classId WHERE lower(s.fullName) LIKE ?${clause} ORDER BY s.fullName ASC LIMIT ?`,
        [...sparams, perType]);
      if (rows.length) groups.push({ type: 'students', label: 'Students', items: rows.map(r => ({ id: r.id, title: r.fullName, subtitle: r.className || 'Student', to: `/student/${r.id}` })) });
    }

    // News — title/body. Visible to all logged-in roles.
    {
      const rows = await all(c.env.DB,
        `SELECT id, title, postDate FROM NewsPost WHERE lower(title) LIKE ? OR lower(body) LIKE ? ORDER BY postDate DESC LIMIT ?`,
        [term, term, perType]);
      if (rows.length) groups.push({ type: 'news', label: 'News', items: rows.map(r => ({ id: r.id, title: r.title, subtitle: String(r.postDate || '').slice(0, 10), to: `/news/${r.id}` })) });
    }

    // Activities — legacy content rows (caption/title/summary). Scoped by schoolId.
    const actItems = [];
    {
      const sc = inSchools('schoolId');
      const rows = await all(c.env.DB,
        `SELECT id, caption, title, summary, activityDate, schoolId FROM Activity WHERE (lower(caption) LIKE ? OR lower(title) LIKE ? OR lower(summary) LIKE ?)${sc.clause} ORDER BY activityDate DESC LIMIT ?`,
        [term, term, term, ...sc.params, perType]);
      for (const r of rows) actItems.push({ id: r.id, title: r.title || r.caption || 'Activity', subtitle: String(r.activityDate || '').slice(0, 10), to: `/activity/content/${r.id}` });
    }
    // Activities — form submissions (Slice 2; have multiple photos). Scoped.
    {
      const sc = inSchools('schoolId');
      const rows = await all(c.env.DB,
        `SELECT id, title, description, sessionDate, schoolId FROM FormSubmission WHERE formType='activity' AND (lower(title) LIKE ? OR lower(description) LIKE ?)${sc.clause} ORDER BY sessionDate DESC LIMIT ?`,
        [term, term, ...sc.params, perType]);
      for (const r of rows) actItems.push({ id: r.id, title: r.title || 'Activity', subtitle: String(r.sessionDate || '').slice(0, 10) + ' · logged', to: `/activity/log/${r.id}` });
    }
    if (actItems.length) groups.push({ type: 'activities', label: 'Activities', items: actItems.slice(0, perType) });

    return c.json({ query: q, groups });
  });
}
