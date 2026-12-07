// Per-country holidays (spec: student-attendance). Holiday date-ranges are
// excluded from expected attendance for all schools in that country.
// Scope: managed/read within the user's country or school scope; admin all.
import { all, one, insert, del, uuid, nowIso } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, rolesOf } from './scope.js';
import { CAN_MANAGE_HOLIDAYS } from './permissions.js';

const hasAny = (roles, list) => roles.some((r) => list.includes(r));

// Countries the user may touch: all (global), their assigned countries, or the
// countries of their assigned schools.
async function allowedCountryIds(env, scope) {
  if (scope.all) return null; // null = no restriction
  const ids = new Set([...(scope.countryIds || [])]);
  if (scope.schoolIds && scope.schoolIds.size) {
    const placeholders = [...scope.schoolIds].map(() => '?').join(',');
    const rows = await all(env.DB, `SELECT DISTINCT countryId FROM School WHERE id IN (${placeholders})`, [...scope.schoolIds]);
    for (const r of rows) if (r.countryId) ids.add(r.countryId);
  }
  return ids;
}

export function registerHolidays(app) {
  app.get('/api/holidays', requireAuth(), async (c) => {
    const user = c.get('user');
    const scope = await resolveScope(c.env, user);
    const allowed = await allowedCountryIds(c.env, scope);
    const countryId = c.req.query('countryId');
    const params = []; const conds = [];
    if (countryId) { conds.push('countryId = ?'); params.push(countryId); }
    if (allowed) {
      const ids = [...allowed];
      conds.push(`countryId IN (${ids.length ? ids.map(() => '?').join(',') : "'__none__'"})`);
      params.push(...ids);
    }
    const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
    const rows = await all(c.env.DB,
      `SELECT h.*, co.name AS countryName FROM Holiday h LEFT JOIN Country co ON co.id = h.countryId${where} ORDER BY h.startDate DESC`, params);
    return c.json(rows);
  });

  app.post('/api/holidays', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_MANAGE_HOLIDAYS)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const allowed = await allowedCountryIds(c.env, scope);
    const body = await c.req.json();
    if (!body.countryId || !body.startDate) return c.json({ error: 'countryId and startDate are required' }, 400);
    if (allowed && !allowed.has(body.countryId)) return c.json({ error: 'Country outside your scope' }, 403);
    const endDate = body.endDate || body.startDate;
    if (endDate < body.startDate) return c.json({ error: 'End date must be on or after start date' }, 400);
    const id = uuid();
    await insert(c.env.DB, 'Holiday', { id, countryId: body.countryId, startDate: body.startDate, endDate, label: body.label || null, createdAt: nowIso() });
    return c.json(await one(c.env.DB, 'SELECT * FROM Holiday WHERE id = ?', [id]), 201);
  });

  app.delete('/api/holidays/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_MANAGE_HOLIDAYS)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const allowed = await allowedCountryIds(c.env, scope);
    const h = await one(c.env.DB, 'SELECT * FROM Holiday WHERE id = ?', [c.req.param('id')]);
    if (!h) return c.body(null, 204);
    if (allowed && !allowed.has(h.countryId)) return c.json({ error: 'Outside your scope' }, 403);
    await del(c.env.DB, 'Holiday', h.id);
    return c.body(null, 204);
  });
}
