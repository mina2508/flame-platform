// "Before joining" — optional background a school can record for a student:
// previous school / level / year, ONE total grade (percent, level A/B…, or
// points out of N), supporting documents
// (uploaded via /api/uploads/file) and a first-impression comment.
// Table StudentBackground (one row per student). Everything is optional.
import { one, run, nowIso } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, canSchool, rolesOf, denyWrite } from './scope.js';

const EDITORS = ['admin', 'resident', 'priest', 'principal'];
const TEXT = ['previousSchool', 'previousLevel', 'previousYear', 'firstImpression'];

async function studentCtx(c) {
  const s = await one(c.env.DB, 'SELECT s.id, s.fullName, s.classId, s.enrolledDate, s.createdAt, cl.schoolId FROM Student s LEFT JOIN ClassLevel cl ON cl.id = s.classId WHERE s.id = ?', [c.req.param('id')]);
  if (!s) return { err: c.json({ error: 'Not found' }, 404) };
  const user = c.get('user'); const roles = rolesOf(user);
  if (roles.includes('viewer') && !roles.some((r) => r !== 'viewer')) return { err: c.json({ error: 'Forbidden' }, 403) };
  if (s.schoolId && !canSchool(await resolveScope(c.env, user), s.schoolId)) return { err: c.json({ error: 'Forbidden' }, 403) };
  return { s, roles };
}

const parseList = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

export function registerBackground(app) {
  app.get('/api/students/:id/background', requireAuth(), async (c) => {
    const { s, roles, err } = await studentCtx(c); if (err) return err;
    const b = await one(c.env.DB, 'SELECT * FROM StudentBackground WHERE studentId = ?', [s.id]);
    const by = b?.updatedById ? await one(c.env.DB, 'SELECT COALESCE(p.fullName, u.username) AS name FROM User u LEFT JOIN Person p ON p.id = u.personId WHERE u.id = ?', [b.updatedById]) : null;
    return c.json({
      joinedDate: s.enrolledDate || String(s.createdAt || '').slice(0, 10),
      canEdit: roles.some((r) => EDITORS.includes(r)),
      background: b ? {
        previousSchool: b.previousSchool, previousLevel: b.previousLevel, previousYear: b.previousYear,
        totalGradeType: b.totalGradeType, totalGrade: b.totalGrade, totalGradeMax: b.totalGradeMax, documents: parseList(b.documents),
        firstImpression: b.firstImpression, updatedAt: b.updatedAt, updatedBy: by?.name || null,
      } : null,
    });
  });

  app.put('/api/students/:id/background', requireAuth(), async (c) => {
    const { s, roles, err } = await studentCtx(c); if (err) return err;
    if (!roles.some((r) => EDITORS.includes(r))) return c.json({ error: 'Not allowed' }, 403);
    if (s.schoolId) { const deny = await denyWrite(c, { schoolId: s.schoolId }); if (deny) return deny; }
    const body = await c.req.json();
    const row = { studentId: s.id, updatedById: c.get('user').id, updatedAt: nowIso() };
    for (const k of TEXT) row[k] = body[k] != null && String(body[k]).trim() ? String(body[k]).trim().slice(0, k === 'firstImpression' ? 4000 : 200) : null;
    // Total grade: percent (0–100) | level (free text, e.g. A, B+, Excellent) | points (value out of max).
    const type = ['percent', 'level', 'points'].includes(body.totalGradeType) ? body.totalGradeType : null;
    const val = body.totalGrade != null ? String(body.totalGrade).trim().slice(0, 50) : '';
    row.totalGradeType = val ? type || 'level' : null;
    row.totalGrade = val || null;
    row.totalGradeMax = null;
    if (val && type === 'percent') {
      const n = Number(val); if (!Number.isFinite(n) || n < 0 || n > 100) return c.json({ error: 'Percentage must be a number from 0 to 100.' }, 400);
    }
    if (val && type === 'points') {
      const n = Number(val); const m = Number(body.totalGradeMax);
      if (!Number.isFinite(m) || m <= 0) return c.json({ error: 'Enter what the grade is out of (e.g. 50).' }, 400);
      if (!Number.isFinite(n) || n < 0 || n > m) return c.json({ error: `The grade must be between 0 and ${m}.` }, 400);
      row.totalGradeMax = m;
    }
    row.documents = JSON.stringify((Array.isArray(body.documents) ? body.documents : [])
      .filter((d) => d && typeof d.url === 'string' && d.url.startsWith('/uploads/'))
      .map((d) => ({ url: d.url, fileName: String(d.fileName || 'file').slice(0, 200), mimeType: String(d.mimeType || '').slice(0, 100), label: String(d.label || '').slice(0, 100) }))
      .slice(0, 30));
    const cols = Object.keys(row);
    await run(c.env.DB,
      `INSERT INTO StudentBackground (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
       ON CONFLICT(studentId) DO UPDATE SET ${cols.filter((k) => k !== 'studentId').map((k) => `${k} = excluded.${k}`).join(', ')}`,
      cols.map((k) => row[k]));
    return c.json({ ok: true });
  });
}
