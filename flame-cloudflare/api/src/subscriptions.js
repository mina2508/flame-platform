// ─────────────────────────────────────────────────────────────────────────
// Email subscriptions (FLAME Requirements v1 §12 / v2). Off by default; users
// with an email opt in. Four kinds: news, school_report, country_report,
// birthdays. Every email carries an Unsubscribe link (tokenised, no login).
// Scope-checked: you can only subscribe to a school/country you may see.
// Weekly delivery is driven by a Cloudflare Cron Trigger (see index.scheduled).
// ─────────────────────────────────────────────────────────────────────────
import { all, one, run, insert, del, uuid, nowIso } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, rolesOf, canSchool } from './scope.js';

const KINDS = ['news', 'school_report', 'country_report', 'birthdays'];

// Stable unsubscribe token per subscription (so links in emails keep working).
function subToken(id) { return id; }

export function registerSubscriptions(app) {
  // List the current user's subscriptions.
  app.get('/api/subscriptions', requireAuth(), async (c) => {
    const user = c.get('user');
    const rows = await all(c.env.DB, 'SELECT * FROM Subscription WHERE userId = ? ORDER BY kind ASC', [user.id]);
    return c.json(rows.map((r) => ({ ...r, active: r.active !== 0 })));
  });

  // Create / toggle a subscription (opt-in). Requires the user to have an email.
  app.post('/api/subscriptions', requireAuth(), async (c) => {
    const user = c.get('user');
    const me = await one(c.env.DB, 'SELECT email, emailVerified, subscriptionsBlocked FROM User WHERE id = ?', [user.id]);
    if (!me?.email || me.email.endsWith('@flame.local')) {
      return c.json({ error: 'Add an email to your profile to subscribe' }, 400);
    }
    // Admin kill-switch: blocked users cannot opt in (and get no emails).
    if (me.subscriptionsBlocked) {
      return c.json({ error: 'An administrator has disabled email subscriptions for your account.' }, 403);
    }
    // Email must be verified before opting in to reports.
    if (!me.emailVerified) {
      return c.json({ error: 'Please verify your email before subscribing.' }, 403);
    }
    const b = await c.req.json();
    if (!KINDS.includes(b.kind)) return c.json({ error: 'Invalid subscription type' }, 400);
    const frequency = b.frequency === 'monthly' ? 'monthly' : 'weekly';

    // Scope checks for targeted reports.
    const scope = await resolveScope(c.env, user);
    if (b.kind === 'school_report') {
      if (!b.targetId) return c.json({ error: 'School is required' }, 400);
      if (!canSchool(scope, b.targetId)) return c.json({ error: 'That school is outside your scope' }, 403);
    }
    if (b.kind === 'country_report') {
      if (!b.targetId) return c.json({ error: 'Country is required' }, 400);
      if (!scope.all && !scope.countryIds.has(b.targetId)) {
        // allow if the user has at least one school in that country
        const s = await all(c.env.DB, 'SELECT id FROM School WHERE countryId = ?', [b.targetId]);
        const anyInScope = s.some((x) => canSchool(scope, x.id));
        if (!anyInScope) return c.json({ error: 'That country is outside your scope' }, 403);
      }
    }

    // One row per (user, kind, target). Toggle off if it already exists.
    const existing = await one(c.env.DB,
      'SELECT * FROM Subscription WHERE userId = ? AND kind = ? AND IFNULL(targetId,\'\') = IFNULL(?,\'\')',
      [user.id, b.kind, b.targetId || null]);
    if (existing) {
      const next = existing.active ? 0 : 1;
      await run(c.env.DB, 'UPDATE Subscription SET active = ?, frequency = ? WHERE id = ?', [next, frequency, existing.id]);
      return c.json({ id: existing.id, active: !!next });
    }
    const id = uuid();
    await insert(c.env.DB, 'Subscription', { id, userId: user.id, kind: b.kind, targetId: b.targetId || null, frequency, active: 1, createdAt: nowIso() });
    return c.json({ id, active: true }, 201);
  });

  app.delete('/api/subscriptions/:id', requireAuth(), async (c) => {
    const user = c.get('user'); const id = c.req.param('id');
    const s = await one(c.env.DB, 'SELECT * FROM Subscription WHERE id = ?', [id]);
    if (s && s.userId === user.id) await del(c.env.DB, 'Subscription', id);
    return c.body(null, 204);
  });

  // Public unsubscribe via tokenised link (no auth) — flips the sub off.
  app.get('/api/unsubscribe', async (c) => {
    const token = c.req.query('token');
    if (token) await run(c.env.DB, 'UPDATE Subscription SET active = 0 WHERE id = ?', [token]);
    return c.html('<div style="font-family:Arial;padding:40px;text-align:center"><h2>Unsubscribed</h2><p>You will no longer receive these emails. You can re-enable them anytime in your FLAME profile.</p></div>');
  });
}

export { KINDS, subToken };
