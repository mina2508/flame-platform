// Login, accounts, user management with 7-role scope (requirements §4).
import { hashPassword, verifyPassword } from './pw.js';
import { all, one, run, insert, update, del, uuid, nowIso, b, txn } from './db.js';
import { signJwt, requireAuth, requireRole } from './auth.js';
import { hit, clear, clientIp, TOO_MANY, tooMany } from './ratelimit.js';
import { errJson } from './errors.js';
import { CAN_MANAGE_USERS } from './permissions.js';
import { resolveScope } from './scope.js';
import { validatePhoneForPerson } from './phone.js';
import { coercePerson } from './person.js';
import { sendEmail, emailEnabled, welcomeEmail, resetEmail } from './email.js';

// The public client URL (for links in emails); override with APP_URL env var.
const appUrl = (env) => env.APP_URL || 'https://flame-platform-ppu3.vercel.app';

const toArr = (role) => String(role || '').split(',').map(r => r.trim()).filter(Boolean);
const toStr = (roles) => (Array.isArray(roles) ? roles.join(',') : String(roles || ''));
const norm = (s) => String(s || '').trim().toLowerCase();

// Role → Person.position mapping (spec: login-gated-platform §6). These roles,
// when assigned to a NEW user, must be linked to a Person (existing or new) so
// the platform has a single record per human (no duplicate data).
const ROLE_TO_POSITION = {
  team_member: 'Servant',
  resident: 'Resident',
  priest: 'Priest',
  principal: 'Principal',
  teacher: 'Teacher',
};
// The first role (of the linkable set) determines which Person position to use.
function linkableRole(roles) {
  return (Array.isArray(roles) ? roles : toArr(roles)).find((r) => ROLE_TO_POSITION[r]) || null;
}
// Email must be unique across BOTH User and Person (spec §6). Returns an error
// string if the email is already taken, else null.
async function emailTaken(env, email, { excludeUserId } = {}) {
  const e = norm(email);
  if (!e) return null;
  const u = await one(env.DB, 'SELECT id FROM User WHERE lower(email) = ?', [e]);
  if (u && u.id !== excludeUserId) return 'Email already in use by a user account';
  const p = await one(env.DB, 'SELECT id FROM Person WHERE lower(email) = ?', [e]);
  if (p) return 'Email already in use by a person record';
  return null;
}
// Synthetic placeholder emails (for username-only accounts) are hidden from API output.
const realEmail = (e) => (e && !e.endsWith('@flame.local') ? e : null);

// Generate a short human-friendly temporary password.
function tempPassword() {
  // Cryptographically random (was Math.random).
  const a = 'ABCDEFGHJKMNPQRSTUVWXYZ', n = '23456789';
  const r = crypto.getRandomValues(new Uint32Array(7));
  let p = 'Flame-';
  for (let i = 0; i < 4; i++) p += a[r[i] % a.length];
  for (let i = 4; i < 7; i++) p += n[r[i] % n.length];
  return p;
}
const MIN_PASSWORD = 8;
// Reset tokens are stored as SHA-256 hashes, never in plain text.
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function userByLogin(env, login) {
  const l = norm(login);
  // match email (case-insensitive) OR username (case-insensitive)
  return await one(env.DB,
    'SELECT * FROM User WHERE lower(email) = ? OR lower(username) = ? LIMIT 1', [l, l]);
}

// Resolve a user's default UI language (requirements §5): their country's
// default language. admins default to English. Falls back to 'en'.
async function defaultLanguageFor(env, user) {
  const roles = toArr(user.role);
  if (roles.includes('admin')) return 'en';
  // Prefer an assigned country; else the linked person's country; else a school's country.
  let countryId = null;
  const uc = await one(env.DB, 'SELECT countryId FROM UserCountry WHERE userId = ? LIMIT 1', [user.id]);
  if (uc) countryId = uc.countryId;
  if (!countryId && user.personId) {
    const p = await one(env.DB, 'SELECT priestCountryId, schoolId FROM Person WHERE id = ?', [user.personId]);
    if (p?.priestCountryId) countryId = p.priestCountryId;
    else if (p?.schoolId) { const s = await one(env.DB, 'SELECT countryId FROM School WHERE id = ?', [p.schoolId]); countryId = s?.countryId || null; }
  }
  if (!countryId) {
    const us = await one(env.DB, 'SELECT schoolId FROM UserSchool WHERE userId = ? LIMIT 1', [user.id]);
    if (us) { const s = await one(env.DB, 'SELECT countryId FROM School WHERE id = ?', [us.schoolId]); countryId = s?.countryId || null; }
  }
  if (!countryId) return 'en';
  const c = await one(env.DB, 'SELECT defaultLanguage FROM Country WHERE id = ?', [countryId]);
  return (c?.defaultLanguage === 'fr') ? 'fr' : 'en';
}

export function registerAccounts(app) {
  // ── LOGIN (username OR email) ──
  app.post('/api/auth/login', async (c) => {
    const body = (await c.req.json()) || {};
    const login = body.email || body.username || body.login;
    if (typeof login !== 'string' || !login || login.length > 200) return c.json({ error: 'Invalid credentials' }, 401);
    // Rate limits: 30 attempts per IP and 10 per account per 15 minutes.
    const loginKey = `login:${login.trim().toLowerCase()}`;
    if (!(await hit(c.env, `ip:${clientIp(c)}`, 30, 900)) || !(await hit(c.env, loginKey, 10, 900))) return tooMany(c, 900);
    const password = body.password;
    const user = await userByLogin(c.env, login);
    if (!user) return c.json({ error: 'Invalid credentials' }, 401);
    if (typeof password !== 'string' || !password || password.length > 200) return c.json({ error: 'Invalid credentials' }, 401);
    const v = await verifyPassword(password, user.passwordHash);
    if (!v.ok) return c.json({ error: 'Invalid credentials' }, 401);
    if (user.active === 0) return c.json({ error: 'Account deactivated' }, 403);
    await clear(c.env, loginKey); // a successful sign-in resets the account counter
    // Lazy migration: a legacy bcrypt hash that just verified is transparently
    // re-hashed to PBKDF2 so the next login skips the CPU-heavy bcrypt path.
    if (v.legacy) {
      try { await run(c.env.DB, 'UPDATE User SET passwordHash = ? WHERE id = ?', [await hashPassword(password), user.id]); }
      catch { /* non-fatal: login still succeeds, migrate next time */ }
    }
    const roles = toArr(user.role);
    if (!c.env.JWT_SECRET) return c.json({ error: 'Server misconfigured' }, 500);
    const token = await signJwt({ id: user.id, roles, name: user.name }, c.env.JWT_SECRET);
    const defaultLanguage = await defaultLanguageFor(c.env, user);
    return c.json({
      token,
      user: { id: user.id, name: user.name, email: realEmail(user.email), username: user.username, roles,
              mustChangePassword: !!user.mustChangePassword, coordinator: !!user.coordinator, defaultLanguage },
    });
  });

  // ── First-login / self password change ──
  app.post('/api/auth/change-password', requireAuth(), async (c) => {
    const { currentPassword, newPassword } = await c.req.json();
    const u = await one(c.env.DB, 'SELECT * FROM User WHERE id = ?', [c.get('user').id]);
    if (!u || !(await verifyPassword(currentPassword, u.passwordHash)).ok) return c.json({ error: 'Current password is incorrect' }, 400);
    if (!newPassword || newPassword.length < MIN_PASSWORD) return c.json({ error: `New password must be at least ${MIN_PASSWORD} characters` }, 400);
    // passwordChangedAt ends every other session; this one gets a fresh token.
    await run(c.env.DB, 'UPDATE User SET passwordHash = ?, mustChangePassword = 0, passwordChangedAt = ? WHERE id = ?', [await hashPassword(newPassword), nowIso(), u.id]);
    const roles = String(u.role || '').split(',').map((r) => r.trim()).filter(Boolean);
    const token = await signJwt({ id: u.id, roles, name: u.name }, c.env.JWT_SECRET);
    return c.json({ ok: true, token });
  });

  // ── Forgot password: issue a reset token (email delivery wired in v2) ──
  app.post('/api/auth/forgot', async (c) => {
    const { login } = await c.req.json();
    // 5 reset requests per IP and 3 per account per hour.
    if (!(await hit(c.env, `forgot-ip:${clientIp(c)}`, 5, 3600)) || !(await hit(c.env, `forgot:${String(login || '').trim().toLowerCase()}`, 3, 3600))) return tooMany(c, 3600);
    const u = await userByLogin(c.env, login);
    // Always return ok (don't reveal whether the account exists).
    if (u && u.email && !u.email.endsWith('@flame.local')) {
      const token = uuid();
      const expiresAt = new Date(Date.now() + 3600e3).toISOString().slice(0, 19).replace('T', ' ');
      await insert(c.env.DB, 'PasswordReset', { id: uuid(), userId: u.id, token: await sha256Hex(token), expiresAt, used: 0, createdAt: nowIso() });
      if (emailEnabled(c.env)) {
        const resetUrl = `${appUrl(c.env)}/admin/reset?token=${token}`;
        const tpl = resetEmail({ name: u.name, resetUrl });
        await sendEmail(c.env, { to: u.email, ...tpl });
      }
    }
    return c.json({ ok: true });
  });

  // ── Reset with token ──
  app.post('/api/auth/reset', async (c) => {
    const { token, newPassword } = await c.req.json();
    if (!(await hit(c.env, `reset-ip:${clientIp(c)}`, 10, 3600))) return tooMany(c, 3600);
    if (!token) return c.json({ error: 'Invalid or expired token' }, 400);
    const pr = await one(c.env.DB, 'SELECT * FROM PasswordReset WHERE token = ? AND used = 0', [await sha256Hex(token)]);
    if (!pr || new Date(String(pr.expiresAt).replace(' ', 'T') + 'Z') < new Date()) return c.json({ error: 'Invalid or expired token' }, 400);
    if (!newPassword || newPassword.length < MIN_PASSWORD) return c.json({ error: `New password must be at least ${MIN_PASSWORD} characters` }, 400);
    await run(c.env.DB, 'UPDATE User SET passwordHash = ?, mustChangePassword = 0, passwordChangedAt = ? WHERE id = ?', [await hashPassword(newPassword), nowIso(), pr.userId]);
    await run(c.env.DB, 'UPDATE PasswordReset SET used = 1 WHERE id = ?', [pr.id]);
    return c.json({ ok: true });
  });

  // ── me (includes scope) ──
  app.get('/api/auth/me', requireAuth(), async (c) => {
    const user = c.get('user');
    const scope = await resolveScope(c.env, user);
    // Full user row (for personId + default language + coordinator resolution).
    const full = await one(c.env.DB, 'SELECT id, role, personId, coordinator, mustChangePassword FROM User WHERE id = ?', [user.id]);
    const defaultLanguage = full ? await defaultLanguageFor(c.env, full) : 'en';
    return c.json({ ...user, coordinator: !!(full && full.coordinator), mustChangePassword: !!(full && full.mustChangePassword), defaultLanguage, scope: scope.all ? 'all' : { schools: [...scope.schoolIds], countries: [...scope.countryIds] } });
  });

  // ── USER MANAGEMENT (admin) ── with opt-in pagination + search
  app.get('/api/users', requireAuth(), requireRole(...CAN_MANAGE_USERS), async (c) => {
    const q = c.req.query();
    const conds = []; const params = [];
    if (q.q) { conds.push('(lower(name) LIKE ? OR lower(username) LIKE ? OR lower(email) LIKE ?)'); const t = `%${String(q.q).toLowerCase()}%`; params.push(t, t, t); }
    if (q.role) { conds.push('role LIKE ?'); params.push(`%${q.role}%`); }
    const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
    const paging = q.page !== undefined || q.perPage !== undefined;
    let limitSql = ''; let pg = null;
    if (paging) {
      const perPage = [20, 50, 100].includes(Number(q.perPage)) ? Number(q.perPage) : 20;
      const page = Math.max(1, Number(q.page) || 1);
      const total = (await one(c.env.DB, `SELECT COUNT(*) AS n FROM User${where}`, params)).n;
      limitSql = ` LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`;
      pg = { page, perPage, total };
    }
    const users = await all(c.env.DB, `SELECT * FROM User${where} ORDER BY name ASC${limitSql}`, params);
    const out = [];
    for (const u of users) {
      const schools = (await all(c.env.DB, 'SELECT schoolId FROM UserSchool WHERE userId = ?', [u.id])).map(r => r.schoolId);
      const countries = (await all(c.env.DB, 'SELECT countryId FROM UserCountry WHERE userId = ?', [u.id])).map(r => r.countryId);
      out.push({ id: u.id, name: u.name, email: realEmail(u.email), username: u.username, phone: u.phone,
                 roles: toArr(u.role), active: u.active !== 0, mustChangePassword: !!u.mustChangePassword,
                 personId: u.personId || null,
                 emailVerified: !!u.emailVerified, subscriptionsBlocked: !!u.subscriptionsBlocked,
                 coordinator: !!u.coordinator,
                 schoolIds: schools, countryIds: countries, createdAt: u.createdAt });
    }
    return c.json(pg ? { items: out, total: pg.total, page: pg.page, perPage: pg.perPage } : out);
  });

  // Create a user with scope + optional generated temp password.
  // Spec §6 (login-gated-platform): when a NEW user's role is one of
  // team_member/resident/priest/principal/teacher it must be linked to a Person
  // (one human = one record). The admin either selects an existing Person
  // (personId) or supplies an inline `person` object to create a new one. The
  // resulting Person id is stored on User.personId. Email is unique across BOTH
  // User and Person.
  app.post('/api/users', requireAuth(), requireRole(...CAN_MANAGE_USERS), async (c) => {
    const body = await c.req.json();
    const { name, email, username, phone, roles = ['viewer'], password, schoolIds = [], countryIds = [], sendWelcomeEmail = false } = body;
    let { personId = null, person = null } = body;
    // The new person (if any), the account and its scope rows are written in
    // ONE batch at the end, so a failure (e.g. a duplicate email from a
    // concurrent request) can't leave an orphan person without an account.
    const t = txn(c.env.DB);

    // Duplicate checks: username on User; email on BOTH User and Person.
    if (username && await one(c.env.DB, 'SELECT id FROM User WHERE lower(username) = ?', [norm(username)])) return c.json({ error: 'Username already in use' }, 409);
    if (!email && !username) return c.json({ error: 'Email or username is required' }, 400);

    const needPos = linkableRole(roles);
    let linkedPerson = null;

    if (needPos) {
      if (personId) {
        // Link an existing Person. Validate it matches the role's position.
        linkedPerson = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [personId]);
        if (!linkedPerson) return c.json({ error: 'Selected person not found' }, 404);
        const already = await one(c.env.DB, 'SELECT id FROM User WHERE personId = ?', [personId]);
        if (already) return c.json({ error: 'That person already has a user account' }, 409);
      } else if (person && (person.fullName || name)) {
        // Create a NEW Person inline with the role-matched position.
        const pEmail = person.email || email || null;
        const pErr = await emailTaken(c.env, pEmail);
        if (pErr) return c.json({ error: pErr }, 409);
        const pid = uuid();
        const pos = ROLE_TO_POSITION[needPos];
        // Route the inline Person through `coercePerson` so only real Person
        // columns persist. Non-Person keys the form may send (e.g.
        // `residenceId` from removed Residence, `jobDescription`) are dropped
        // rather than hitting "table Person has no column named ..." at insert
        // (requirements §9.2, §9.3, §10.2).
        const pbody = coercePerson({
          id: pid, createdAt: nowIso(), position: pos,
          fullName: person.fullName || name || '',
          email: pEmail, contact: person.contact || phone || null,
          nationality: person.nationality || null,
          birthdate: person.birthdate || null,
          schoolId: person.schoolId || null,
          priestCountryId: person.priestCountryId || null,
          isPriest: pos === 'Priest' ? 1 : 0,
          available: person.available === undefined ? 1 : b(person.available),
        });
        // Exactly 1 principal per school (requirements §2).
        if (pos === 'Principal' && pbody.schoolId) {
          const other = await one(c.env.DB, "SELECT fullName FROM Person WHERE schoolId = ? AND position = 'Principal' LIMIT 1", [pbody.schoolId]);
          if (other) return c.json({ error: `That school already has a principal (${other.fullName}).` }, 409);
        }
        // Phone required + country-format for priest/resident/servant (§2).
        const ph = await validatePhoneForPerson(c.env, pbody, pbody.contact);
        if (!ph.ok) return c.json({ error: ph.error }, 400);
        if (ph.value !== undefined) pbody.contact = ph.value;
        await t.insert('Person', pbody);
        // Teacher form flags (requirements §4.7), if provided with the new person.
        if (pos === 'Teacher' && Array.isArray(person.teacherFlags)) {
          const valid = ['morning_assembly', 'values', 'activities'];
          for (const fl of person.teacherFlags.filter((x) => valid.includes(x))) {
            // TeacherFlag has a composite PK (personId, flag) — no `id` column.
            t.run('INSERT OR IGNORE INTO TeacherFlag (personId, flag) VALUES (?, ?)', [pid, fl]);
          }
        }
        linkedPerson = pbody; personId = pid;
      } else {
        return c.json({ error: `A ${needPos.replace('_', ' ')} user must be linked to a person (select an existing one or create a new one)` }, 400);
      }
    }

    // Email uniqueness for the User's own email (across User + Person), but the
    // Person we just linked/created is allowed to share this email.
    if (email) {
      const eErr = await emailTaken(c.env, email, {});
      // If the only clash is the linked person's own email, that's fine.
      if (eErr && !(linkedPerson && norm(linkedPerson.email) === norm(email))) {
        return c.json({ error: eErr }, 409);
      }
    }

    const id = uuid();
    const tmp = password || tempPassword();
    const tmpHash = await hashPassword(tmp);
    {
      await t.insert('User', {
        id, name: name || linkedPerson?.fullName || '',
        // email column is NOT NULL UNIQUE in the original schema; username-only
        // users get a synthetic unique placeholder so the constraint is satisfied.
        email: email || linkedPerson?.email || `no-email+${id}@flame.local`,
        username: username || null, phone: phone || null,
        passwordHash: tmpHash, role: toStr(roles),
        personId: personId || null,
        active: 1, mustChangePassword: password ? 0 : 1, createdAt: nowIso(),
      });
    }

    // Scope: for a person-linked role (teacher/priest/resident/principal/team
    // member) the account's scope is DERIVED from the person's own school /
    // country — no need to re-enter it. A teacher/principal is scoped to the
    // person's school; a priest/resident to their country via `priestCountryId`.
    // (Residence removal §10.2: `residenceId` is no longer read; a resident's
    // country comes directly from `priestCountryId`.) Any explicitly-passed
    // scope is merged on top.
    const derivedSchoolIds = new Set(schoolIds);
    const derivedCountryIds = new Set(countryIds);
    if (linkedPerson) {
      if (linkedPerson.schoolId) derivedSchoolIds.add(linkedPerson.schoolId);
      let countryId = linkedPerson.priestCountryId || null;
      // A school also implies its country (so the user can see country-level data).
      if (!countryId && linkedPerson.schoolId) {
        const sch = await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [linkedPerson.schoolId]);
        countryId = sch?.countryId || null;
      }
      if (countryId) derivedCountryIds.add(countryId);
    }
    for (const sid of derivedSchoolIds) t.run('INSERT OR IGNORE INTO UserSchool (userId, schoolId) VALUES (?, ?)', [id, sid]);
    for (const cid of derivedCountryIds) t.run('INSERT OR IGNORE INTO UserCountry (userId, countryId) VALUES (?, ?)', [id, cid]);
    try { await t.commit(); } catch (e) { return errJson(c, e); }

    // Requirements §4.3: optionally email the temp password (admin's choice via
    // the "Send welcome email" checkbox). Falls back to showing it on screen.
    let emailed = false, emailError = null;
    if (!password && sendWelcomeEmail && email) {
      if (!emailEnabled(c.env)) {
        emailError = 'Email not configured on the server';
      } else {
        const tpl = welcomeEmail({ name, loginId: email, tempPassword: tmp, appUrl: appUrl(c.env) });
        const r = await sendEmail(c.env, { to: email, ...tpl });
        emailed = r.sent;
        if (!r.sent) emailError = r.reason;
      }
    }
    return c.json({
      id, name, email, username, roles: toArr(toStr(roles)),
      emailed, emailError,
      // Reveal the temp password on screen unless it was successfully emailed.
      tempPassword: (password || emailed) ? undefined : tmp,
    }, 201);
  });

  app.patch('/api/users/:id', requireAuth(), requireRole(...CAN_MANAGE_USERS), async (c) => {
    const id = c.req.param('id'); const body = await c.req.json();
    const existingU = await one(c.env.DB, 'SELECT * FROM User WHERE id = ?', [id]);
    const data = {};
    if (body.name !== undefined) data.name = body.name;
    if (body.email !== undefined && body.email) {
      // Unique across User + Person, but allow the user's own linked person's email.
      const eErr = await emailTaken(c.env, body.email, { excludeUserId: id });
      const linked = existingU?.personId ? await one(c.env.DB, 'SELECT email FROM Person WHERE id = ?', [existingU.personId]) : null;
      if (eErr && !(linked && norm(linked.email) === norm(body.email))) return c.json({ error: eErr }, 409);
    }
    if (body.email !== undefined) {
      data.email = body.email || null;
      // Changing the email invalidates any prior verification — must re-verify.
      if (norm(existingU?.email) !== norm(body.email || '')) {
        data.emailVerified = 0; data.emailVerifyCode = null; data.emailVerifyToken = null; data.emailVerifyExpires = null;
      }
    }
    if (body.username !== undefined) data.username = body.username || null;
    if (body.phone !== undefined) data.phone = body.phone || null;
    if (body.roles !== undefined) data.role = toStr(body.roles);
    if (body.active !== undefined) data.active = b(body.active);
    // Admin kill-switch for subscription opt-in (true = allowed, false = blocked).
    if (body.subscriptionsAllowed !== undefined) data.subscriptionsBlocked = b(body.subscriptionsAllowed) ? 0 : 1;
    if (body.subscriptionsBlocked !== undefined) data.subscriptionsBlocked = b(body.subscriptionsBlocked);
    // role-based-views Req 9.5: admin sets/clears the Coordinator flag (team-member attendance).
    if (body.coordinator !== undefined) data.coordinator = b(body.coordinator);
    if (body.password) { data.passwordHash = await hashPassword(body.password); data.mustChangePassword = 0; data.passwordChangedAt = nowIso(); }
    // One batch: the account and its schools/countries change together.
    const t = txn(c.env.DB);
    if (Object.keys(data).length) await t.update('User', id, data);
    if (Array.isArray(body.schoolIds)) {
      t.run('DELETE FROM UserSchool WHERE userId = ?', [id]);
      for (const sid of body.schoolIds) t.run('INSERT OR IGNORE INTO UserSchool (userId, schoolId) VALUES (?, ?)', [id, sid]);
    }
    if (Array.isArray(body.countryIds)) {
      t.run('DELETE FROM UserCountry WHERE userId = ?', [id]);
      for (const cid of body.countryIds) t.run('INSERT OR IGNORE INTO UserCountry (userId, countryId) VALUES (?, ?)', [id, cid]);
    }
    await t.commit();
    const u = await one(c.env.DB, 'SELECT * FROM User WHERE id = ?', [id]);
    return c.json({ id: u.id, name: u.name, email: u.email, username: u.username, roles: toArr(u.role), active: u.active !== 0, emailVerified: !!u.emailVerified, subscriptionsBlocked: !!u.subscriptionsBlocked, coordinator: !!u.coordinator });
  });

  // Reset a user's password → new temp password (admin, or resident/priest for own teachers later).
  app.post('/api/users/:id/reset-password', requireAuth(), requireRole(...CAN_MANAGE_USERS), async (c) => {
    const id = c.req.param('id');
    const tmp = tempPassword();
    // Resetting also signs the account out everywhere.
    await run(c.env.DB, 'UPDATE User SET passwordHash = ?, mustChangePassword = 1, passwordChangedAt = ? WHERE id = ?', [await hashPassword(tmp), nowIso(), id]);
    return c.json({ ok: true, tempPassword: tmp });
  });

  app.delete('/api/users/:id', requireAuth(), requireRole(...CAN_MANAGE_USERS), async (c) => {
    const id = c.req.param('id');
    await txn(c.env.DB).run('DELETE FROM UserSchool WHERE userId = ?', [id]).run('DELETE FROM UserCountry WHERE userId = ?', [id]).run('DELETE FROM User WHERE id = ?', [id]).commit();
    return c.body(null, 204);
  });

  // Roles catalogue for the admin UI.
  app.get('/api/roles', requireAuth(), (c) => {
    const { ROLES, ROLE_LABELS } = c.get('perm') || {};
    return c.json(['admin', 'viewer', 'team_member', 'resident', 'priest', 'principal', 'teacher'].map(r => ({ id: r })));
  });
}
