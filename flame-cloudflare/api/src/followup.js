// ─────────────────────────────────────────────────────────────────────────
// Configurable follow-up form question management (platform-enhancements-v2
// Req 6.1–6.3). These endpoints operate over the existing `FormQuestion` table
// scoped to the `follow_up` form type, reusing the admin-editable question
// machinery already present in forms.js rather than inventing a new table.
//
//   GET    /api/followup-questions        Ordered follow-up questions.
//   POST   /api/followup-questions        (admin) add {label,type,options?,required}.
//   PATCH  /api/followup-questions/:id     (admin) edit / reorder (explicit `order`).
//   DELETE /api/followup-questions/:id     (admin) remove.
//
// The follow-up question TYPE set is a CLOSED set (Req 6.2); any type outside
// it is rejected. A `single_select` question carries `options:string[]`; all
// other types ignore options. The type lives in the `FormQuestion.kind`
// column. The `required` flag is the inverse of the existing `optional` column
// (required === optional=0).
// ─────────────────────────────────────────────────────────────────────────
import { all, one, insert, update, del, uuid, nowIso } from './db.js';
import { requireAuth, requireRole } from './auth.js';
import { CAN_MANAGE_LISTS } from './permissions.js';

// The closed set of follow-up question types (Req 6.2). No type outside this
// set is accepted. Exported so other modules (e.g. follow-up response
// validation in task 9.4) can share the single source of truth.
export const FOLLOWUP_TYPES = ['short_text', 'long_text', 'yesno', 'rating', 'single_select'];

// A follow-up question is a FormQuestion with this form type.
const FORM_TYPE = 'follow_up';

// ─────────────────────────────────────────────────────────────────────────
// Follow-up response validation (task 9.4, Req 6.5, 6.6). A submitted answer
// must match its question's type, and every REQUIRED question must have an
// answer. Validation happens BEFORE saving, so a bad response never persists.
//
// This is a pure function (no DB/IO) so it can be unit/property-tested in
// isolation and reused from the forms.js submit route. It returns `null` when
// the answer set is valid, or an error object { error, questionId? } otherwise.
// Error shapes match the design's error table:
//   - unknown type       -> { error: 'Unsupported question type', questionId }
//   - required omitted    -> { error: 'Missing answer for a required question', questionId }
//   - type mismatch       -> { error: 'Invalid answer for question type', questionId }
//
// @param {Array} questions normalized follow-up questions
//   ({ id, type, options, required, active }).
// @param {Array} answers   submitted answers ({ questionId, answer }).
// ─────────────────────────────────────────────────────────────────────────
export function validateFollowUpAnswers(questions, answers) {
  const list = Array.isArray(questions) ? questions : [];
  const given = Array.isArray(answers) ? answers : [];

  // Index submitted answers by questionId (last write wins for duplicates).
  const byQuestion = new Map();
  for (const a of given) {
    if (a && a.questionId != null) byQuestion.set(String(a.questionId), a.answer);
  }

  for (const q of list) {
    // Inactive questions are not part of the live form; skip them.
    if (q.active === false) continue;

    const has = byQuestion.has(String(q.id));
    const raw = has ? byQuestion.get(String(q.id)) : undefined;
    const isEmpty = raw == null || String(raw).trim() === '';

    // Required questions must have a non-empty answer (Req 6.6).
    if (q.required && (!has || isEmpty)) {
      return { error: 'Missing answer for a required question', questionId: q.id };
    }

    // Optional + omitted/empty answers need no further type checking.
    if (!has || isEmpty) continue;

    if (!isAnswerValidForType(q, raw)) {
      return { error: 'Invalid answer for question type', questionId: q.id };
    }
  }

  return null;
}

// Validate a single (non-empty) answer against its question's type (Req 6.5).
// Returns false for an unknown type too, but that is reported separately by the
// caller when a question itself carries an unsupported type.
function isAnswerValidForType(question, answer) {
  const value = String(answer);
  switch (question.type) {
    case 'short_text':
    case 'long_text':
      // Any non-empty string is a valid text answer.
      return true;
    case 'yesno':
      // Accept common yes/no encodings case-insensitively.
      return ['yes', 'no', 'true', 'false'].includes(value.trim().toLowerCase());
    case 'rating': {
      // A rating is a whole number (scale constrained client-side).
      const n = Number(value);
      return Number.isInteger(n);
    }
    case 'single_select': {
      // The answer must be one of the configured options.
      const opts = Array.isArray(question.options) ? question.options.map((o) => String(o)) : [];
      return opts.includes(value);
    }
    default:
      // Type is outside the closed set — not a valid answer.
      return false;
  }
}

// Serialize a stored FormQuestion row into the follow-up question shape the
// client expects: expose the type as `type`, decode JSON options, and surface
// a `required` boolean derived from the `optional` column.
function toFollowUpQuestion(r) {
  return {
    id: r.id,
    type: r.kind,
    label: r.label,
    options: r.options ? JSON.parse(r.options) : null,
    order: r.order,
    required: !r.optional,
    active: !!r.active,
    createdAt: r.createdAt,
  };
}

// Normalize + validate the options payload for a given type. Returns
// { ok:true, value } where value is a JSON string or null, or { ok:false, error }.
function normalizeOptions(type, options) {
  if (type !== 'single_select') return { ok: true, value: null };
  if (!Array.isArray(options) || options.length === 0) {
    return { ok: false, error: 'A single-select question requires at least one option' };
  }
  const cleaned = options.map((o) => String(o)).filter((o) => o.trim() !== '');
  if (!cleaned.length) return { ok: false, error: 'A single-select question requires at least one option' };
  return { ok: true, value: JSON.stringify(cleaned) };
}

// Load the live (active) follow-up questions in their configured order,
// normalized into the shape `validateFollowUpAnswers` expects. Shared with the
// forms.js submit route (task 9.4) so response validation uses the same
// single source of truth as the question-management endpoints.
export async function loadFollowUpQuestions(db) {
  const rows = await all(
    db,
    'SELECT * FROM FormQuestion WHERE formType = ? ORDER BY "order" ASC',
    [FORM_TYPE],
  );
  return rows.map(toFollowUpQuestion);
}

export function registerFollowup(app) {
  // ── List the ordered follow-up questions (Req 6.1) ──
  app.get('/api/followup-questions', requireAuth(), async (c) => {
    const rows = await all(
      c.env.DB,
      'SELECT * FROM FormQuestion WHERE formType = ? ORDER BY "order" ASC',
      [FORM_TYPE],
    );
    return c.json(rows.map(toFollowUpQuestion));
  });

  // ── Add a follow-up question (Req 6.1, 6.2, 6.3) ──
  app.post('/api/followup-questions', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    const b = await c.req.json();
    if (!b.label || String(b.label).trim() === '') {
      return c.json({ error: 'Label is required' }, 400);
    }
    const type = b.type ?? b.kind;
    if (!FOLLOWUP_TYPES.includes(type)) {
      return c.json({ error: `Type must be one of: ${FOLLOWUP_TYPES.join(', ')}` }, 400);
    }
    const opt = normalizeOptions(type, b.options);
    if (!opt.ok) return c.json({ error: opt.error }, 400);

    const id = uuid();
    // Place new questions at the end unless an explicit order is provided.
    const n = await one(
      c.env.DB,
      'SELECT COALESCE(MAX("order"), -1) AS m FROM FormQuestion WHERE formType = ?',
      [FORM_TYPE],
    );
    // `required` is the inverse of the stored `optional` column.
    const required = b.required === undefined ? true : !!b.required;
    await insert(c.env.DB, 'FormQuestion', {
      id,
      formType: FORM_TYPE,
      label: b.label,
      kind: type,
      options: opt.value,
      order: b.order ?? (n.m + 1),
      active: b.active === false ? 0 : 1,
      optional: required ? 0 : 1,
      createdAt: nowIso(),
    });
    const saved = await one(c.env.DB, 'SELECT * FROM FormQuestion WHERE id = ?', [id]);
    return c.json(toFollowUpQuestion(saved), 201);
  });

  // ── Edit / reorder a follow-up question (Req 6.1, 6.2, 6.3) ──
  app.patch('/api/followup-questions/:id', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    const id = c.req.param('id');
    const existing = await one(
      c.env.DB,
      'SELECT * FROM FormQuestion WHERE id = ? AND formType = ?',
      [id, FORM_TYPE],
    );
    if (!existing) return c.json({ error: 'Not found' }, 404);

    const b = await c.req.json();
    const data = {};

    if (b.label !== undefined) {
      if (String(b.label).trim() === '') return c.json({ error: 'Label is required' }, 400);
      data.label = b.label;
    }

    // Determine the effective type (new or existing) to validate options against.
    const effectiveType = (b.type ?? b.kind) !== undefined ? (b.type ?? b.kind) : existing.kind;
    if ((b.type ?? b.kind) !== undefined) {
      if (!FOLLOWUP_TYPES.includes(effectiveType)) {
        return c.json({ error: `Type must be one of: ${FOLLOWUP_TYPES.join(', ')}` }, 400);
      }
      data.kind = effectiveType;
    }

    // Options are (re)validated whenever either the type or options change, so a
    // type switch keeps the single_select ⇄ options invariant consistent.
    if ((b.type ?? b.kind) !== undefined || b.options !== undefined) {
      const providedOptions = b.options !== undefined
        ? b.options
        : (existing.options ? JSON.parse(existing.options) : null);
      const opt = normalizeOptions(effectiveType, providedOptions);
      if (!opt.ok) return c.json({ error: opt.error }, 400);
      data.options = opt.value;
    }

    if (b.order !== undefined) data.order = b.order;
    if (b.required !== undefined) data.optional = b.required ? 0 : 1;
    if (b.active !== undefined) data.active = b.active ? 1 : 0;

    if (Object.keys(data).length) await update(c.env.DB, 'FormQuestion', id, data);
    const saved = await one(c.env.DB, 'SELECT * FROM FormQuestion WHERE id = ?', [id]);
    return c.json(toFollowUpQuestion(saved));
  });

  // ── Remove a follow-up question (Req 6.1) ──
  app.delete('/api/followup-questions/:id', requireAuth(), requireRole(...CAN_MANAGE_LISTS), async (c) => {
    const id = c.req.param('id');
    const existing = await one(
      c.env.DB,
      'SELECT id FROM FormQuestion WHERE id = ? AND formType = ?',
      [id, FORM_TYPE],
    );
    if (!existing) return c.body(null, 204);
    await del(c.env.DB, 'FormQuestion', id);
    return c.body(null, 204);
  });
}
