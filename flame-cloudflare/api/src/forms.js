// ─────────────────────────────────────────────────────────────────────────
// Structured log forms (FLAME Requirements v1 §6). The 8 forms:
//   morning_assembly, values, formation, medical_awareness, medical_checkup,
//   activity, classroom_visitation, follow_up
// Each is one submission (FormSubmission) with per-question answers
// (FormAnswer) and optional photos (FormPhoto). Checklist questions and option
// lists live in admin-editable tables (FormQuestion, ValueOption).
// ─────────────────────────────────────────────────────────────────────────
import { all, one, run, insert, update, del, uuid, nowIso, txn } from './db.js';
import { requireAuth, requireRole } from './auth.js';
import {
  FORM_SUBMITTERS, TEACHER_FLAG_FORMS, FORM_EDITORS, CAN_MANAGE_LISTS,
} from './permissions.js';
import { resolveScope, rolesOf, canSchool } from './scope.js';
import { loadFollowUpQuestions, validateFollowUpAnswers } from './followup.js';

const dt = (v) => (v ? new Date(v).toISOString().replace('T', ' ').slice(0, 19) : null);
const today = () => new Date().toISOString().slice(0, 10);

export const FORM_TYPES = [
  'morning_assembly', 'values', 'formation', 'medical_awareness',
  'medical_checkup', 'activity', 'classroom_visitation', 'follow_up',
];

// Forms that are built from a Yes/No checklist (questions from FormQuestion).
const CHECKLIST_FORMS = new Set(['morning_assembly', 'classroom_visitation', 'follow_up']);

// ── Default admin-editable content (requirements §6). Seeded once; admins edit. ──
const DEFAULT_QUESTIONS = {
  morning_assembly: [
    { label: 'Opening Prayer', optional: 0 },
    { label: 'Physical Exercises', optional: 0 },
    { label: 'Radio', optional: 0 },
    { label: 'National Anthem', optional: 0 },
    { label: 'Inspection', optional: 0 },
    { label: 'Announcements', optional: 1 },
  ],
  classroom_visitation: [
    { label: 'Preparation Book available and complete?', optional: 0 },
    { label: 'Follows the curriculum time plan?', optional: 0 },
    { label: 'Follows the official timetable?', optional: 0 },
  ],
  follow_up: [
    { label: 'Monthly staff meeting held?', optional: 0 },
    { label: "Parents' meeting held this term?", optional: 0 },
    { label: 'Monthly medical visit conducted?', optional: 0 },
  ],
};
const DEFAULT_VALUES = [
  'Encouragement', 'Honesty', 'Proactive', 'Respect',
  'Responsibility', 'Sharing', 'Commitment', 'Collaboration',
];

async function seedLists(db) {
  const existing = await one(db, 'SELECT COUNT(*) AS n FROM FormQuestion');
  if (!existing || existing.n === 0) {
    for (const [formType, qs] of Object.entries(DEFAULT_QUESTIONS)) {
      let order = 0;
      for (const q of qs) {
        await insert(db, 'FormQuestion', {
          id: uuid(), formType, label: q.label, kind: 'yesno',
          options: null, order: order++, active: 1, optional: q.optional, createdAt: nowIso(),
        });
      }
    }
  }
  const v = await one(db, 'SELECT COUNT(*) AS n FROM ValueOption');
  if (!v || v.n === 0) {
    let order = 0;
    for (const label of DEFAULT_VALUES) {
      await insert(db, 'ValueOption', { id: uuid(), label, order: order++, active: 1 });
    }
  }
}

// ── Scope / flag enforcement ──
async function teacherFlags(db, user) {
  // Teacher flags are linked to the person record (User.personId → TeacherFlag).
  const u = await one(db, 'SELECT personId FROM User WHERE id = ?', [user.id]);
  if (!u || !u.personId) return new Set();
  const rows = await all(db, 'SELECT flag FROM TeacherFlag WHERE personId = ?', [u.personId]);
  return new Set(rows.map((r) => r.flag));
}

// Returns null if allowed to submit `formType` at `schoolId`, else an error {msg,status}.
async function canSubmit(env, user, formType, schoolId) {
  const roles = rolesOf(user);
  const allowed = FORM_SUBMITTERS[formType] || [];
  if (!roles.some((r) => allowed.includes(r))) return { msg: 'Your role cannot fill this form', status: 403 };
  // Teacher: must have the matching flag.
  if (roles.includes('teacher') && !roles.some((r) => r !== 'teacher' && allowed.includes(r))) {
    const flagNeeded = Object.keys(TEACHER_FLAG_FORMS).find((f) => TEACHER_FLAG_FORMS[f] === formType);
    const flags = await teacherFlags(env.DB, user);
    if (!flagNeeded || !flags.has(flagNeeded)) return { msg: 'This form is not enabled for your account', status: 403 };
  }
  // Scope: the school must be in the user's scope.
  const scope = await resolveScope(env, user);
  if (!canSchool(scope, schoolId)) return { msg: 'School is outside your assigned scope', status: 403 };
  return null;
}

export function registerForms(app) {
  // ── Admin-editable question lists (requirements §6) ──
  app.get('/api/form-questions', requireAuth(), async (c) => {
    await seedLists(c.env.DB);
    const formType = c.req.query('formType');
    const rows = formType
      ? await all(c.env.DB, 'SELECT * FROM FormQuestion WHERE formType = ? ORDER BY "order" ASC', [formType])
      : await all(c.env.DB, 'SELECT * FROM FormQuestion ORDER BY formType ASC, "order" ASC');
    return c.json(rows.map((r) => ({ ...r, active: !!r.active, optional: !!r.optional, options: r.options ? JSON.parse(r.options) : null })));
  });
  app.post('/api/form-questions', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    const b = await c.req.json();
    if (!b.formType || !FORM_TYPES.includes(b.formType)) return c.json({ error: 'Valid formType is required' }, 400);
    if (!b.label) return c.json({ error: 'Label is required' }, 400);
    const id = uuid();
    const n = await one(c.env.DB, 'SELECT COALESCE(MAX("order"), -1) AS m FROM FormQuestion WHERE formType = ?', [b.formType]);
    await insert(c.env.DB, 'FormQuestion', {
      id, formType: b.formType, label: b.label, kind: b.kind || 'yesno',
      options: b.options ? JSON.stringify(b.options) : null,
      order: b.order ?? (n.m + 1), active: b.active === false ? 0 : 1, optional: b.optional ? 1 : 0, createdAt: nowIso(),
    });
    return c.json(await one(c.env.DB, 'SELECT * FROM FormQuestion WHERE id = ?', [id]), 201);
  });
  app.patch('/api/form-questions/:id', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    const id = c.req.param('id'); const b = await c.req.json(); const data = {};
    if (b.label !== undefined) data.label = b.label;
    if (b.kind !== undefined) data.kind = b.kind;
    if (b.options !== undefined) data.options = b.options ? JSON.stringify(b.options) : null;
    if (b.order !== undefined) data.order = b.order;
    if (b.active !== undefined) data.active = b.active ? 1 : 0;
    if (b.optional !== undefined) data.optional = b.optional ? 1 : 0;
    if (Object.keys(data).length) await update(c.env.DB, 'FormQuestion', id, data);
    return c.json(await one(c.env.DB, 'SELECT * FROM FormQuestion WHERE id = ?', [id]));
  });
  app.delete('/api/form-questions/:id', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    await del(c.env.DB, 'FormQuestion', c.req.param('id')); return c.body(null, 204);
  });

  // ── Admin-editable value options (Values session) ──
  app.get('/api/value-options', requireAuth(), async (c) => {
    await seedLists(c.env.DB);
    const rows = await all(c.env.DB, 'SELECT * FROM ValueOption WHERE active = 1 ORDER BY "order" ASC');
    return c.json(rows.map((r) => ({ ...r, active: !!r.active })));
  });
  app.post('/api/value-options', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    const b = await c.req.json();
    if (!b.label) return c.json({ error: 'Label is required' }, 400);
    const id = uuid();
    const n = await one(c.env.DB, 'SELECT COALESCE(MAX("order"), -1) AS m FROM ValueOption');
    await insert(c.env.DB, 'ValueOption', { id, label: b.label, order: b.order ?? (n.m + 1), active: b.active === false ? 0 : 1 });
    return c.json(await one(c.env.DB, 'SELECT * FROM ValueOption WHERE id = ?', [id]), 201);
  });
  app.patch('/api/value-options/:id', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    const id = c.req.param('id'); const b = await c.req.json(); const data = {};
    if (b.label !== undefined) data.label = b.label;
    if (b.order !== undefined) data.order = b.order;
    if (b.active !== undefined) data.active = b.active ? 1 : 0;
    if (Object.keys(data).length) await update(c.env.DB, 'ValueOption', id, data);
    return c.json(await one(c.env.DB, 'SELECT * FROM ValueOption WHERE id = ?', [id]));
  });
  app.delete('/api/value-options/:id', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    await del(c.env.DB, 'ValueOption', c.req.param('id')); return c.body(null, 204);
  });

  // ────────────────────── Submissions ──────────────────────
  // List submissions, scoped + filterable (requirements §8 in-list search).
  app.get('/api/forms', requireAuth(), async (c) => {
    const user = c.get('user');
    const scope = await resolveScope(c.env, user);
    const roles = rolesOf(user);
    const q = c.req.query();
    const conds = []; const params = [];
    if (q.formType) { conds.push('fs.formType = ?'); params.push(q.formType); }
    if (q.schoolId) { conds.push('fs.schoolId = ?'); params.push(q.schoolId); }
    if (q.classId) { conds.push('fs.classId = ?'); params.push(q.classId); }
    if (q.from) { conds.push('fs.sessionDate >= ?'); params.push(dt(q.from)); }
    if (q.to) { const e = new Date(q.to); e.setHours(23, 59, 59, 999); conds.push('fs.sessionDate <= ?'); params.push(dt(e)); }
    // Follow Up is hidden from principals (requirements §6/§8).
    if (roles.includes('principal') && !roles.includes('admin')) { conds.push("fs.formType != 'follow_up'"); }
    // Teachers see only their own submissions.
    if (roles.includes('teacher') && !roles.some((r) => ['admin', 'resident', 'priest', 'team_member', 'principal'].includes(r))) {
      conds.push('fs.loggedById = ?'); params.push(user.id);
    }
    // Scope to accessible schools (global roles: no restriction).
    if (!scope.all) {
      const ids = [...scope.schoolIds];
      conds.push(`fs.schoolId IN (${ids.length ? ids.map(() => '?').join(',') : "'__none__'"})`);
      params.push(...ids);
    }
    const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
    // Pagination (requirements §8): default 20, allow 20/50/100.
    const perPage = [20, 50, 100].includes(Number(q.perPage)) ? Number(q.perPage) : 20;
    const page = Math.max(1, Number(q.page) || 1);
    const offset = (page - 1) * perPage;
    const totalRow = await one(c.env.DB, `SELECT COUNT(*) AS n FROM FormSubmission fs${where}`, params);
    const rows = await all(c.env.DB,
      `SELECT fs.* FROM FormSubmission fs${where} ORDER BY fs.sessionDate DESC, fs.createdAt DESC LIMIT ? OFFSET ?`,
      [...params, perPage, offset]);
    const items = [];
    for (const r of rows) items.push(await hydrate(c.env.DB, r, roles));
    return c.json({ items, total: totalRow.n, page, perPage });
  });

  app.get('/api/forms/:id', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const r = await one(c.env.DB, 'SELECT * FROM FormSubmission WHERE id = ?', [c.req.param('id')]);
    if (!r) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, r.schoolId)) return c.json({ error: 'Forbidden' }, 403);
    if (r.formType === 'follow_up' && roles.includes('principal') && !roles.includes('admin')) return c.json({ error: 'Forbidden' }, 403);
    return c.json(await hydrate(c.env.DB, r, roles));
  });

  // Check whether a morning assembly already exists for a school+date
  // (requirements §6: one per school per day, first submission wins).
  app.get('/api/forms/morning-assembly/exists', requireAuth(), async (c) => {
    const schoolId = c.req.query('schoolId'); const date = c.req.query('date');
    if (!schoolId || !date) return c.json({ exists: false });
    const row = await existingAssembly(c.env.DB, schoolId, date);
    if (!row) return c.json({ exists: false });
    const who = row.loggedById ? await one(c.env.DB, 'SELECT name FROM User WHERE id = ?', [row.loggedById]) : null;
    return c.json({ exists: true, id: row.id, by: who?.name || 'someone', at: row.createdAt });
  });

  // Create a submission for any of the 8 forms.
  app.post('/api/forms', requireAuth(), async (c) => {
    const user = c.get('user');
    const body = await c.req.json();
    const formType = body.formType;
    if (!FORM_TYPES.includes(formType)) return c.json({ error: 'Unknown form type' }, 400);
    if (!body.schoolId) return c.json({ error: 'School is required' }, 400);
    if (!body.sessionDate) return c.json({ error: 'Date is required' }, 400);

    const guard = await canSubmit(c.env, user, formType, body.schoolId);
    if (guard) return c.json({ error: guard.msg }, guard.status);

    // Per-form required-field validation (requirements §6).
    const v = validateForm(formType, body);
    if (v) return c.json({ error: v }, 400);

    // Follow-up (task 9.4, Req 6.5–6.7, 7.1–7.2): validate each submitted answer
    // against its question's type and required flag BEFORE saving, so a response
    // that mismatches a type or omits a required question never persists. The
    // response is stored against the teacher + institution (school or center) +
    // date already captured on the FormSubmission below.
    if (formType === 'follow_up') {
      if (!body.teacherId) return c.json({ error: 'Teacher is required' }, 400);
      const questions = await loadFollowUpQuestions(c.env.DB);
      const err = validateFollowUpAnswers(questions, followUpAnswers(body.answers));
      if (err) return c.json({ error: err.error, questionId: err.questionId }, 400);
    }

    // Morning assembly: first submission wins. If one exists, return it read-only.
    // (A unique index uq_fs_assembly_day also enforces this for two submissions
    // arriving at the same moment — the loser gets the same 409 below.)
    const alreadyLogged = async () => {
      const existing = await existingAssembly(c.env.DB, body.schoolId, body.sessionDate);
      if (!existing) return null;
      const who = existing.loggedById ? await one(c.env.DB, 'SELECT name FROM User WHERE id = ?', [existing.loggedById]) : null;
      return c.json({
        error: 'already_logged',
        message: `Already logged by ${who?.name || 'someone'} at ${String(existing.createdAt).slice(11, 16)}`,
        submission: await hydrate(c.env.DB, existing, rolesOf(user)),
      }, 409);
    };
    if (formType === 'morning_assembly') { const r409 = await alreadyLogged(); if (r409) return r409; }

    const id = uuid();
    // Submission + answers + photos in ONE batch (all-or-nothing).
    const t = txn(c.env.DB);
    await t.insert('FormSubmission', {
      id, formType, schoolId: body.schoolId,
      classId: body.classId || null,
      teacherId: body.teacherId || null,
      presenter: body.presenter || null,
      valueId: body.valueId || null,
      topic: body.topic || null,
      title: body.title || null,
      description: body.description || null,
      numAttended: body.numAttended != null && body.numAttended !== '' ? Number(body.numAttended) : null,
      sessionDate: dt(body.sessionDate),
      loggedById: user.id,
      createdAt: nowIso(),
    });

    // Checklist answers (Yes/No per question) for checklist forms.
    if (Array.isArray(body.answers)) {
      for (const a of body.answers) {
        t.run('INSERT INTO FormAnswer (id, submissionId, questionId, questionLabel, answer, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
          [uuid(), id, a.questionId || '', a.questionLabel || null, String(a.answer ?? ''), nowIso()]);
      }
    }
    // Photos (R2 keys already uploaded via /api/uploads or the photo route).
    if (Array.isArray(body.photoUrls)) {
      for (const url of body.photoUrls) {
        if (url) t.run('INSERT INTO FormPhoto (id, submissionId, fileUrl, createdAt) VALUES (?, ?, ?, ?)', [uuid(), id, url, nowIso()]);
      }
    }
    try { await t.commit(); } catch (e) {
      if (formType === 'morning_assembly' && /UNIQUE/i.test(String(e?.message))) { const r409 = await alreadyLogged(); if (r409) return r409; }
      throw e;
    }

    // Requirements §11: Activity / Values / Formation create a news DRAFT
    // (AI-written, template fallback). Never auto-published. Runs AFTER the
    // response (waitUntil) so a slow AI call never delays saving the form.
    if (['activity', 'values', 'formation'].includes(formType)) {
      const job = import('./ai.js').then(({ createNewsDraftFromSubmission }) => createNewsDraftFromSubmission(c.env, id))
        .catch((e) => console.error(JSON.stringify({ msg: 'news draft failed', submissionId: id, error: String(e?.message || e) })));
      try { c.executionCtx.waitUntil(job); } catch { await job; }
    }

    const r = await one(c.env.DB, 'SELECT * FROM FormSubmission WHERE id = ?', [id]);
    return c.json(await hydrate(c.env.DB, r, rolesOf(user)), 201);
  });

  // Edit a submission (requirements §3: scoped; teacher = own submissions only).
  app.patch('/api/forms/:id', requireAuth(), requireRole(...FORM_EDITORS), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const id = c.req.param('id');
    const r = await one(c.env.DB, 'SELECT * FROM FormSubmission WHERE id = ?', [id]);
    if (!r) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, r.schoolId)) return c.json({ error: 'Forbidden' }, 403);
    // Teacher / principal can only edit their own submissions.
    if ((roles.includes('teacher') || roles.includes('principal')) && !roles.includes('admin') &&
        !roles.some((x) => ['resident', 'priest', 'team_member'].includes(x)) && r.loggedById !== user.id) {
      return c.json({ error: 'You can only edit your own submissions' }, 403);
    }
    const body = await c.req.json(); const data = {};
    for (const k of ['classId', 'teacherId', 'presenter', 'valueId', 'topic', 'title', 'description']) {
      if (body[k] !== undefined) data[k] = body[k] || null;
    }
    if (body.numAttended !== undefined) data.numAttended = body.numAttended === '' || body.numAttended == null ? null : Number(body.numAttended);
    if (body.sessionDate !== undefined) data.sessionDate = dt(body.sessionDate);
    const t = txn(c.env.DB);
    if (Object.keys(data).length) await t.update('FormSubmission', id, data);
    if (Array.isArray(body.answers)) {
      t.run('DELETE FROM FormAnswer WHERE submissionId = ?', [id]);
      for (const a of body.answers) t.run('INSERT INTO FormAnswer (id, submissionId, questionId, questionLabel, answer, createdAt) VALUES (?, ?, ?, ?, ?, ?)', [uuid(), id, a.questionId || '', a.questionLabel || null, String(a.answer ?? ''), nowIso()]);
    }
    if (Array.isArray(body.photoUrls)) {
      t.run('DELETE FROM FormPhoto WHERE submissionId = ?', [id]);
      for (const url of body.photoUrls) if (url) t.run('INSERT INTO FormPhoto (id, submissionId, fileUrl, createdAt) VALUES (?, ?, ?, ?)', [uuid(), id, url, nowIso()]);
    }
    await t.commit();
    const out = await one(c.env.DB, 'SELECT * FROM FormSubmission WHERE id = ?', [id]);
    return c.json(await hydrate(c.env.DB, out, roles));
  });

  app.delete('/api/forms/:id', requireAuth(), requireRole(...FORM_EDITORS), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const id = c.req.param('id');
    const r = await one(c.env.DB, 'SELECT * FROM FormSubmission WHERE id = ?', [id]);
    if (!r) return c.body(null, 204);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, r.schoolId)) return c.json({ error: 'Forbidden' }, 403);
    if ((roles.includes('teacher') || roles.includes('principal')) && !roles.includes('admin') &&
        !roles.some((x) => ['resident', 'priest', 'team_member'].includes(x)) && r.loggedById !== user.id) {
      return c.json({ error: 'You can only remove your own submissions' }, 403);
    }
    await txn(c.env.DB).run('DELETE FROM FormAnswer WHERE submissionId = ?', [id]).run('DELETE FROM FormPhoto WHERE submissionId = ?', [id]).run('DELETE FROM FormSubmission WHERE id = ?', [id]).commit();
    return c.body(null, 204);
  });
}

// ── Helpers ──
// Normalize submitted follow-up answers into the { questionId, answer } shape
// validateFollowUpAnswers expects (the submit body already uses this shape, but
// this tolerates missing/extra fields and non-array input).
function followUpAnswers(answers) {
  if (!Array.isArray(answers)) return [];
  return answers
    .filter((a) => a && a.questionId != null)
    .map((a) => ({ questionId: a.questionId, answer: a.answer }));
}

async function existingAssembly(db, schoolId, date) {
  const d = String(date).slice(0, 10);
  return await one(db,
    "SELECT * FROM FormSubmission WHERE formType = 'morning_assembly' AND schoolId = ? AND substr(sessionDate,1,10) = ? LIMIT 1",
    [schoolId, d]);
}

// Per-form required-field checks (requirements §6). Returns an error string or null.
function validateForm(formType, b) {
  const need = (field, msg) => (b[field] == null || b[field] === '' ? msg : null);
  switch (formType) {
    case 'morning_assembly':
      return (Array.isArray(b.answers) && b.answers.length) ? null : 'Assembly items are required';
    case 'values':
      return need('classId', 'Class is required') || need('valueId', 'Value is required') || need('presenter', 'Presenter is required');
    case 'formation':
      return need('topic', 'Topic is required') || need('presenter', 'Presenter is required') || need('numAttended', 'Number of teachers attended is required');
    case 'medical_awareness':
      return need('topic', 'Topic is required') || need('numAttended', 'Number attended is required');
    case 'medical_checkup':
      return need('numAttended', 'Number of children checked is required');
    case 'activity':
      return need('title', 'Title is required') || need('description', 'Description is required') ||
             ((Array.isArray(b.photoUrls) && b.photoUrls.filter(Boolean).length) ? null : 'At least one photo is required');
    case 'classroom_visitation':
      return need('classId', 'Class is required') || need('teacherId', 'Teacher is required') ||
             ((Array.isArray(b.answers) && b.answers.length) ? null : 'Visitation questions are required');
    case 'follow_up':
      // Required/type validation for follow-up is handled by
      // validateFollowUpAnswers against the configurable question set
      // (task 9.4). No blanket "answers required" check here, so a form whose
      // questions are all optional can be submitted with no answers.
      return null;
    default:
      return null;
  }
}

// Build the full submission object the client/report code expects.
async function hydrate(db, r, roles = []) {
  const out = { ...r };
  out.answers = await all(db, 'SELECT * FROM FormAnswer WHERE submissionId = ? ORDER BY createdAt ASC', [r.id]);
  out.photos = await all(db, 'SELECT * FROM FormPhoto WHERE submissionId = ?', [r.id]);
  out.school = r.schoolId ? await one(db, 'SELECT id, name, countryId FROM School WHERE id = ?', [r.schoolId]) : null;
  out.class = r.classId ? await one(db, 'SELECT id, name FROM ClassLevel WHERE id = ?', [r.classId]) : null;
  out.teacher = r.teacherId ? await one(db, 'SELECT id, fullName FROM Person WHERE id = ?', [r.teacherId]) : null;
  out.value = r.valueId ? await one(db, 'SELECT id, label FROM ValueOption WHERE id = ?', [r.valueId]) : null;
  // "See who entered a log" is hidden from viewers/teachers (requirements §3).
  const canSeeWho = roles.includes('admin') || roles.includes('team_member') ||
                    roles.includes('resident') || roles.includes('priest') || roles.includes('principal');
  if (canSeeWho && r.loggedById) {
    const u = await one(db, 'SELECT id, name, role FROM User WHERE id = ?', [r.loggedById]);
    out.loggedBy = u ? { id: u.id, name: u.name, role: u.role } : null;
    // Visitation: who made it drives the report target (principal visits count).
    if (r.formType === 'classroom_visitation') out.visitorRole = u?.role || null;
  } else {
    delete out.loggedById;
  }
  return out;
}

