// ─────────────────────────────────────────────────────────────────────────
// Automatic promotions flow (platform-enhancements-v2 §13 / task 13.1).
//
// Two endpoints drive a compute → review → confirm → apply flow:
//
//   POST /api/promotions/compute { classId, period }
//     Derives exactly ONE outcome per enrolled student from recorded marks:
//       - 'flagged' : grades are incomplete for the period (a graded subject of
//                     the class has no recorded mark for the student) — never a
//                     silent promote or fail (Req 13.5).
//       - 'fail'    : the student failed at least one Required_To_Pass_Subject
//                     (a promotion blocker) (Req 13.2), or did not meet the pass
//                     bar overall.
//       - 'pass'    : complete grades and no blockers.
//     The computation reads marks only and performs NO writes (Req 13.1, 13.3).
//
//   POST /api/promotions/apply { classId, period, outcomes[] }
//     Records the confirmed Enrollment result for each student (Req 13.4).
//     Rejects an apply that carries no reviewed/confirmed outcomes with 409
//     ("Review and confirm computed outcomes first"): apply requires a prior
//     compute/confirm step.
//
// `period` is the school year the marks are organised under (schoolYearId);
// `schoolYearId` is accepted as an alias.  The marks→subject-outcome derivation
// reuses academics.js `computeAccumulative` so compute matches the rest of the
// academic engine exactly.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, insert, update, uuid, nowIso } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, canSchool, rolesOf } from './scope.js';
import { computeAccumulative } from './academics.js';

const has = (roles, list) => roles.some((r) => list.includes(r));

// The closed set of outcomes a computation can assign to a student.
export const PROMOTION_OUTCOMES = ['pass', 'fail', 'flagged'];

/**
 * Derive exactly one promotion outcome for a student from their accumulative
 * grade summary (as returned by `computeAccumulative`).
 *
 * Pure: depends only on its input, so it is unit/property testable in isolation.
 *
 * Rules (Req 13.1, 13.2, 13.5):
 *   - If the student has ANY graded subject with no recorded mark (pct == null),
 *     grades are incomplete → 'flagged' (never silently pass/fail).
 *   - Else if the student failed at least one Required_To_Pass_Subject
 *     (acc.blockers is non-empty) → 'fail'.
 *   - Else → 'pass'.
 *
 * A class with no subjects at all yields 'flagged' (nothing to judge on).
 *
 * @param {{ perSubject?: Array<{pct: number|null}>, blockers?: string[] }} acc
 * @returns {'pass'|'fail'|'flagged'}
 */
export function deriveOutcome(acc) {
  const perSubject = Array.isArray(acc?.perSubject) ? acc.perSubject : [];
  const blockers = Array.isArray(acc?.blockers) ? acc.blockers : [];

  // Incomplete: no subjects to judge, or some subject has no recorded mark.
  if (perSubject.length === 0) return 'flagged';
  const incomplete = perSubject.some((s) => s.pct === null || s.pct === undefined);
  if (incomplete) return 'flagged';

  // A failed Required_To_Pass_Subject blocks promotion (Req 13.2).
  if (blockers.length > 0) return 'fail';

  return 'pass';
}

// Map a computed outcome to the Enrollment.status recorded on apply.
// status enum (per alters-school-academics.sql):
//   in_progress | passed | failed | promoted | repeating | graduated
function statusForOutcome(outcome, nextClass) {
  if (outcome === 'pass') return nextClass ? 'promoted' : 'passed';
  if (outcome === 'fail') return 'failed';
  return 'flagged'; // flagged is recorded verbatim so the review state is auditable
}

export function registerPromotions(app) {
  // ── Compute outcomes (read-only; no side effects) ──
  // POST /api/promotions/compute { classId, period }
  app.post('/api/promotions/compute', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), ['admin', 'team_member'])) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    const classId = b.classId;
    const period = b.period || b.schoolYearId;
    if (!classId || !period) return c.json({ error: 'classId and period are required' }, 400);

    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

    const nextClass = cls.level != null
      ? await one(c.env.DB, 'SELECT id, name FROM ClassLevel WHERE schoolId = ? AND level = ?', [cls.schoolId, cls.level + 1])
      : null;

    const students = await all(c.env.DB, 'SELECT id, fullName FROM Student WHERE classId = ? ORDER BY fullName ASC', [classId]);
    const outcomes = [];
    for (const st of students) {
      const acc = await computeAccumulative(c.env, st.id, classId, period);
      const outcome = deriveOutcome(acc);
      outcomes.push({
        studentId: st.id,
        fullName: st.fullName,
        outcome,
        accumulativePct: acc.pct,
        blockers: acc.blockers,
        perSubject: acc.perSubject,
      });
    }

    return c.json({
      classId,
      period,
      nextClass,
      counts: {
        pass: outcomes.filter((o) => o.outcome === 'pass').length,
        fail: outcomes.filter((o) => o.outcome === 'fail').length,
        flagged: outcomes.filter((o) => o.outcome === 'flagged').length,
      },
      outcomes,
    });
  });

  // ── Apply confirmed outcomes (records one Enrollment per student) ──
  // POST /api/promotions/apply { classId, period, outcomes:[{studentId, outcome}] }
  app.post('/api/promotions/apply', requireAuth(), async (c) => {
    if (!has(rolesOf(c.get('user')), ['admin', 'team_member'])) return c.json({ error: 'Not allowed' }, 403);
    const b = await c.req.json();
    const classId = b.classId;
    const period = b.period || b.schoolYearId;
    if (!classId || !period) return c.json({ error: 'classId and period are required' }, 400);

    // Apply requires a prior compute/confirm: without reviewed outcomes there is
    // nothing confirmed to record (Req 13.4).
    if (!Array.isArray(b.outcomes) || b.outcomes.length === 0) {
      return c.json({ error: 'Review and confirm computed outcomes first' }, 409);
    }

    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

    const nextClass = cls.level != null
      ? await one(c.env.DB, 'SELECT id, name FROM ClassLevel WHERE schoolId = ? AND level = ?', [cls.schoolId, cls.level + 1])
      : null;

    const userId = c.get('user').id;
    let recorded = 0;
    const applied = [];
    for (const row of b.outcomes) {
      if (!row || !row.studentId) continue;
      const outcome = PROMOTION_OUTCOMES.includes(row.outcome) ? row.outcome : 'flagged';
      // Re-derive the accumulative % so the stored result reflects the marks.
      const acc = await computeAccumulative(c.env, row.studentId, classId, period);
      const status = statusForOutcome(outcome, nextClass);
      const promotedToClassId = outcome === 'pass' && nextClass ? nextClass.id : null;
      const data = {
        classId,
        status,
        accumulativePct: acc.pct,
        promotedToClassId,
        blockedBy: acc.blockers.length ? JSON.stringify(acc.blockers) : null,
        decidedBy: userId,
        decidedAt: nowIso(),
      };
      const existing = await one(c.env.DB, 'SELECT id FROM Enrollment WHERE studentId = ? AND schoolYearId = ?', [row.studentId, period]);
      if (existing) await update(c.env.DB, 'Enrollment', existing.id, data);
      else await insert(c.env.DB, 'Enrollment', { id: uuid(), studentId: row.studentId, schoolYearId: period, ...data });
      recorded++;
      applied.push({ studentId: row.studentId, outcome, status });
    }

    return c.json({ classId, period, recorded, applied });
  });
}
