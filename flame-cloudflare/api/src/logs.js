// Logs, dashboard summary, and missions — the complex, inter-related routes.
import { all, one, run, insert, update, del, uuid, nowIso, b, allIn, txn } from './db.js';
import { requireAuth, requireRole } from './auth.js';
import { CAN_EDIT_CONTENT, CAN_VIEW_MISSIONS, CAN_MANAGE_MISSIONS } from './permissions.js';
import { resolveScope, isGlobal, denyWrite } from './scope.js';

const dt = (v) => (v ? new Date(v).toISOString().replace('T', ' ').slice(0, 19) : null);

const SCHOOL_LOG_TYPES = {
  medical_log: { label: 'Medical Log', icon: '🏥' },
  principals_visit: { label: 'Principals Visit', icon: '🏫' },
  follow_up: { label: 'Follow Up', icon: '✚' },
  activities: { label: 'Activities', icon: '🎉' },
  values_class: { label: 'Values Class', icon: '❤' },
  task: { label: 'Task', icon: '📋' },
};

const TYPE_TO_LOGTYPE = {
  Medical: { id: 'medical_log', label: 'Medical Log', icon: '🏥' },
  'Follow-ups': { id: 'follow_up', label: 'Follow Up', icon: '✚' },
  Activities: { id: 'activities', label: 'Activities', icon: '🎉' },
  Values: { id: 'values_class', label: 'Values Class', icon: '❤' },
  Formation: { id: 'formation', label: 'Formation', icon: '📖' },
};

async function ensureLogType(db, id, label, icon) {
  const existing = await one(db, 'SELECT id FROM LogType WHERE id = ?', [id]);
  if (!existing) await run(db, 'INSERT OR IGNORE INTO LogType (id, key, label, icon, expectedPerWorkingDay) VALUES (?, ?, ?, ?, 0)', [id, id, label, icon]);
}

export function registerLogs(app) {
  // ── /logs ──
  app.get('/api/logs', requireAuth(), async (c) => {
    const q = c.req.query(); const conds = []; const params = [];
    if (q.from) { conds.push('ml.logDate >= ?'); params.push(dt(q.from)); }
    if (q.to) { const e = new Date(q.to); e.setHours(23, 59, 59, 999); conds.push('ml.logDate <= ?'); params.push(dt(e)); }
    if (q.schoolId) { conds.push('ml.schoolId = ?'); params.push(q.schoolId); }
    if (q.typeId) { conds.push('ml.logTypeId = ?'); params.push(q.typeId); }
    if (q.status) { conds.push('ml.status = ?'); params.push(q.status); }
    // Role scoping: non-global users only see logs for schools in their scope
    // (teacher/principal → own school; resident/priest → own country's schools;
    // admin/team_member → all). Empty scope → no rows.
    const scope = await resolveScope(c.env, c.get('user'));
    if (!scope.all) {
      const ids = [...scope.schoolIds];
      if (!ids.length) { conds.push("ml.schoolId IN ('__none__')"); }
      else { conds.push(`ml.schoolId IN (${ids.map(() => '?').join(',')})`); params.push(...ids); }
    }
    const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
    const rows = await all(c.env.DB, `SELECT ml.* FROM MissionLog ml${where} ORDER BY ml.logDate DESC`, params);
    for (const r of rows) {
      r.showOnDashboard = !!r.showOnDashboard;
      r.tasks = await all(c.env.DB, 'SELECT * FROM TaskRecord WHERE missionLogId = ?', [r.id]);
      for (const t of r.tasks) t.performed = !!t.performed;
      r.logType = await one(c.env.DB, 'SELECT * FROM LogType WHERE id = ?', [r.logTypeId]);
      r.school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [r.schoolId]);
      const m = /^mission:([0-9a-f-]+)\s*\|\s*(.*)$/is.exec(r.notes || '');
      r.missionId = m ? m[1] : null;
      r.notes = m ? m[2].trim() : (r.notes || '');
    }
    return c.json(rows);
  });

  app.get('/api/logs/types/school', (c) => c.json(Object.entries(SCHOOL_LOG_TYPES).map(([id, v]) => ({ id, ...v }))));

  app.get('/api/logs/:id', async (c) => {
    const l = await one(c.env.DB, 'SELECT * FROM MissionLog WHERE id = ?', [c.req.param('id')]);
    if (!l) return c.json({ error: 'Not found' }, 404);
    l.showOnDashboard = !!l.showOnDashboard;
    l.tasks = await all(c.env.DB, 'SELECT * FROM TaskRecord WHERE missionLogId = ?', [l.id]);
    l.logType = await one(c.env.DB, 'SELECT * FROM LogType WHERE id = ?', [l.logTypeId]);
    l.school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [l.schoolId]);
    return c.json(l);
  });

  app.post('/api/logs', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
    { const nb = await c.req.raw.clone().json().catch(() => ({})); const deny = await denyWrite(c, { schoolId: nb.schoolId || null }); if (deny) return deny; }
    const user = c.get('user');
    const { tasks, summary, logTypeId, schoolId, logDate, status = 'expected', responsiblePersonId, showOnDashboard } = await c.req.json();
    if (!schoolId) return c.json({ error: 'School is required' }, 400);
    if (!logTypeId) return c.json({ error: 'Type is required' }, 400);
    if (!summary || !summary.trim()) return c.json({ error: 'Summary is required' }, 400);
    if (!logDate) return c.json({ error: 'Date is required' }, 400);
    const map = SCHOOL_LOG_TYPES[logTypeId]; if (map) await ensureLogType(c.env.DB, logTypeId, map.label, map.icon);
    const id = uuid();
    await insert(c.env.DB, 'MissionLog', {
      id, logTypeId, schoolId, status, logDate: dt(logDate),
      responsiblePersonId: responsiblePersonId || null,
      showOnDashboard: showOnDashboard === undefined ? 1 : b(showOnDashboard),
      notes: summary, createdById: user.id, createdAt: nowIso(),
    });
    await run(c.env.DB, 'INSERT INTO TaskRecord (id, missionLogId, question, performed) VALUES (?, ?, ?, ?)', [uuid(), id, `Summary: ${summary}`, b(status === 'completed')]);
    if (Array.isArray(tasks)) for (const t of tasks) await run(c.env.DB, 'INSERT INTO TaskRecord (id, missionLogId, question, performed, responsible) VALUES (?, ?, ?, ?, ?)', [uuid(), id, t.question, b(t.performed), t.responsible || null]);
    return c.json(await one(c.env.DB, 'SELECT * FROM MissionLog WHERE id = ?', [id]), 201);
  });

  app.patch('/api/logs/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
    { const l = await one(c.env.DB, 'SELECT schoolId FROM MissionLog WHERE id = ?', [c.req.param('id')]); if (l?.schoolId) { const deny = await denyWrite(c, { schoolId: l.schoolId }); if (deny) return deny; } }
    const id = c.req.param('id');
    const { summary, logDate, status, logTypeId, responsiblePersonId, showOnDashboard } = await c.req.json();
    const data = {};
    if (logTypeId !== undefined) data.logTypeId = logTypeId;
    if (status !== undefined) data.status = status;
    if (responsiblePersonId !== undefined) data.responsiblePersonId = responsiblePersonId || null;
    if (showOnDashboard !== undefined) data.showOnDashboard = b(showOnDashboard);
    if (logDate !== undefined && logDate) data.logDate = dt(logDate);
    if (summary !== undefined) data.notes = summary;
    if (data.logTypeId && SCHOOL_LOG_TYPES[data.logTypeId]) await ensureLogType(c.env.DB, data.logTypeId, SCHOOL_LOG_TYPES[data.logTypeId].label, SCHOOL_LOG_TYPES[data.logTypeId].icon);
    await update(c.env.DB, 'MissionLog', id, data);
    if (summary !== undefined) {
      const st = await one(c.env.DB, "SELECT * FROM TaskRecord WHERE missionLogId = ? AND question LIKE 'Summary:%'", [id]);
      if (st) await run(c.env.DB, 'UPDATE TaskRecord SET question = ? WHERE id = ?', [`Summary: ${summary}`, st.id]);
      else await run(c.env.DB, 'INSERT INTO TaskRecord (id, missionLogId, question, performed) VALUES (?, ?, ?, ?)', [uuid(), id, `Summary: ${summary}`, b((status) === 'completed')]);
    }
    return c.json(await one(c.env.DB, 'SELECT * FROM MissionLog WHERE id = ?', [id]));
  });

  app.delete('/api/logs/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
    { const l = await one(c.env.DB, 'SELECT schoolId FROM MissionLog WHERE id = ?', [c.req.param('id')]); if (l?.schoolId) { const deny = await denyWrite(c, { schoolId: l.schoolId }); if (deny) return deny; } }
    const id = c.req.param('id');
    await run(c.env.DB, 'DELETE FROM TaskRecord WHERE missionLogId = ?', [id]);
    await del(c.env.DB, 'MissionLog', id);
    return c.body(null, 204);
  });

  // ── /dashboard/summary ──
  // Unified source of truth: the dashboard now aggregates the SAME structured
  // "Log a Form" submissions (FormSubmission) that the Reports use, so the two
  // screens are always consistent. Status is DERIVED from the date + expected
  // frequency per school×category×period (not a manually-entered field):
  //   expected  ("haven't started")   → 0 of the expected sessions logged
  //   pending   ("started not done")  → some but not all expected sessions
  //   completed ("finished")          → all expected sessions logged
  // Missions (admin-managed) are included as their own category.
  // Short per-user cache (20 s, per Worker instance): the dashboard is the heaviest
  // read and many people open it at once. The key includes the user and the full
  // URL (filters), so scoping is never shared between users.
  const DASH_TTL_MS = 20000;
  const dashCache = new Map(); // key -> { at, data }
  app.get('/api/dashboard/summary', requireAuth(), async (c) => {
    const user = c.get('user');
    const key = `${user?.id || ''}|${c.req.header('x-lang') || ''}|${c.req.url}`;
    const hit = dashCache.get(key);
    if (hit && Date.now() - hit.at < DASH_TTL_MS) return c.json(hit.data);
    const { dashboardSummary } = await import('./dashboard.js');
    const res = await dashboardSummary(c);
    if (res.status === 200) {
      try {
        const data = await res.clone().json();
        if (dashCache.size >= 200) dashCache.delete(dashCache.keys().next().value);
        dashCache.set(key, { at: Date.now(), data });
      } catch { /* not JSON — just don't cache */ }
    }
    return res;
  });

  // ── /missions ──
  // Create/edit/delete = admin only. View = admin + team_member (all) and
  // resident/priest (scoped to missions touching their country's schools).
  // Helper: the set of school ids whose missions this viewer may see, or null
  // when the viewer sees everything (admin / team_member / global).
  async function missionScopeSchoolIds(c) {
    const user = c.get('user');
    const roles = Array.isArray(user?.roles) ? user.roles : String(user?.role || '').split(',').map((r) => r.trim());
    // admin + team_member (+ any global role) → unrestricted.
    if (isGlobal(user) || roles.includes('admin') || roles.includes('team_member')) return null;
    // resident/priest → the schools in their scope (country-expanded).
    const scope = await resolveScope(c.env, user);
    if (scope.all) return null;
    return scope.schoolIds; // a Set
  }

  app.get('/api/missions', requireAuth(), requireRole(...CAN_VIEW_MISSIONS), async (c) => {
    const q = c.req.query();
    const conds = []; const params = [];
    if (q.type) { conds.push('type = ?'); params.push(q.type); }
    if (q.q) { conds.push('(lower(title) LIKE ? OR lower(summary) LIKE ?)'); const t = `%${String(q.q).toLowerCase()}%`; params.push(t, t); }
    const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';

    // Scope: resident/priest only see missions that touch a school in their area.
    const allowed = await missionScopeSchoolIds(c);
    const scopeOk = async (missionId) => {
      if (allowed === null) return true;
      if (!allowed.size) return false;
      const rows = await all(c.env.DB, 'SELECT schoolId FROM MissionSchool WHERE missionId = ?', [missionId]);
      return rows.some((r) => allowed.has(r.schoolId));
    };

    // Fetch candidates (unpaginated), scope-filter, then paginate the result so
    // totals/pages reflect what the viewer may actually see.
    const candidates = await all(c.env.DB, `SELECT * FROM Mission${where} ORDER BY createdAt DESC`, params);
    let visible = [];
    if (allowed === null) visible = candidates;
    else if (allowed.size) {
      // One batched read of the mission→school links (was one query per mission).
      const links = await allIn(c.env.DB, 'SELECT missionId, schoolId FROM MissionSchool WHERE missionId IN ({IN})', candidates.map((m) => m.id));
      const ok = new Set(links.filter((r) => allowed.has(r.schoolId)).map((r) => r.missionId));
      visible = candidates.filter((m) => ok.has(m.id));
    }

    const paging = q.page !== undefined || q.perPage !== undefined;
    let pg = null; let missions = visible;
    if (paging) {
      const perPage = [20, 50, 100].includes(Number(q.perPage)) ? Number(q.perPage) : 20;
      const page = Math.max(1, Number(q.page) || 1);
      pg = { page, perPage, total: visible.length };
      missions = visible.slice((page - 1) * perPage, (page - 1) * perPage + perPage);
    }
    // Batched hydration: 4 grouped queries for the whole page instead of 4 per mission.
    const mids = missions.map((m) => m.id);
    const countBy = async (table) => {
      const rows = await allIn(c.env.DB, `SELECT missionId, COUNT(*) AS n FROM ${table} WHERE missionId IN ({IN}) GROUP BY missionId`, mids);
      return Object.fromEntries(rows.map((r) => [r.missionId, r.n]));
    };
    const [schoolN, personN, medicalN] = await Promise.all([countBy('MissionSchool'), countBy('MissionPerson'), countBy('MissionMedical')]);
    const countryRows = await allIn(c.env.DB, 'SELECT mc.*, co.name AS countryName FROM MissionCountry mc JOIN Country co ON co.id = mc.countryId WHERE mc.missionId IN ({IN})', mids);
    const countriesBy = {};
    for (const x of countryRows) (countriesBy[x.missionId] ||= []).push({ ...x, country: { id: x.countryId, name: x.countryName } });
    for (const m of missions) {
      // Req 3.3: durationDays is retired — never expose it in responses.
      delete m.durationDays;
      const sc = { n: schoolN[m.id] || 0 };
      const pc = { n: personN[m.id] || 0 };
      const mc = { n: medicalN[m.id] || 0 };
      m.countries = countriesBy[m.id] || [];
      m.schools = Array.from({ length: sc.n });
      m.people = Array.from({ length: pc.n });
      // Req 3.4: expose the count of selected people for display.
      m.peopleCount = pc.n;
      m.medicalTeam = Array.from({ length: mc.n });
    }
    return c.json(pg ? { items: missions, total: pg.total, page: pg.page, perPage: pg.perPage } : missions);
  });

  app.get('/api/missions/:id', requireAuth(), requireRole(...CAN_VIEW_MISSIONS), async (c) => {
    const m = await one(c.env.DB, 'SELECT * FROM Mission WHERE id = ?', [c.req.param('id')]);
    if (!m) return c.json({ error: 'Not found' }, 404);
    // Resident/priest may only open a mission that touches their area.
    const allowed = await missionScopeSchoolIds(c);
    if (allowed !== null) {
      const rows = await all(c.env.DB, 'SELECT schoolId FROM MissionSchool WHERE missionId = ?', [m.id]);
      if (!allowed.size || !rows.some((r) => allowed.has(r.schoolId))) return c.json({ error: 'Forbidden' }, 403);
    }
    m.countries = (await all(c.env.DB, 'SELECT mc.*, co.name AS countryName FROM MissionCountry mc JOIN Country co ON co.id = mc.countryId WHERE mc.missionId = ?', [m.id])).map(x => ({ ...x, country: { id: x.countryId, name: x.countryName } }));
    m.schools = (await all(c.env.DB, 'SELECT ms.*, s.name AS schoolName FROM MissionSchool ms JOIN School s ON s.id = ms.schoolId WHERE ms.missionId = ?', [m.id])).map(x => ({ ...x, school: { id: x.schoolId, name: x.schoolName } }));
    m.people = (await all(c.env.DB, 'SELECT mp.*, p.fullName FROM MissionPerson mp JOIN Person p ON p.id = mp.personId WHERE mp.missionId = ?', [m.id])).map(x => ({ ...x, person: { id: x.personId, fullName: x.fullName } }));
    m.medicalTeam = (await all(c.env.DB, 'SELECT mm.*, mt.fullName FROM MissionMedical mm JOIN MedicalTeamMember mt ON mt.id = mm.memberId WHERE mm.missionId = ?', [m.id])).map(x => ({ ...x, member: { id: x.memberId, fullName: x.fullName } }));
    // Req 3.3/3.4: never expose durationDays; expose the selected-people count.
    delete m.durationDays;
    m.peopleCount = m.people.length;
    return c.json(m);
  });

  app.post('/api/missions', requireAuth(), requireRole(...CAN_MANAGE_MISSIONS), async (c) => {
    const body = await c.req.json();
    // Req 3.1/3.3: a mission is start date + end date + selected people.
    // durationDays is no longer read from the body (ignored if sent).
    const { title, type = 'other', status, startDate, endDate, summary, numPeople, anonymousCount = 0, countries = [], schoolIds = [], personIds = [], medicalMemberIds = [] } = body;
    if (!title) return c.json({ error: 'Title is required' }, 400);
    if (!status) return c.json({ error: 'Status is required' }, 400);
    if (!startDate) return c.json({ error: 'Start date is required' }, 400);
    if (!endDate) return c.json({ error: 'End date is required' }, 400);
    if (!Array.isArray(schoolIds) || !schoolIds.length) return c.json({ error: 'At least one school is required' }, 400);
    // Req 3.5/3.6: an end date earlier than the start date no longer rejects the
    // submission. Instead the mission is saved in an unconfirmed (pending) state
    // flagged with invalidRange=1, and we report that the range must be corrected.
    const invalidRange = new Date(endDate) < new Date(startDate);
    const effectiveStatus = invalidRange ? 'pending' : status;
    const id = uuid();
    // One transaction: a failure part-way no longer leaves half a mission.
    const map = TYPE_TO_LOGTYPE[type];
    if (map) await ensureLogType(c.env.DB, map.id, map.label, map.icon);
    const tx = txn(c.env.DB);
    tx.run('INSERT INTO Mission (id, title, type, status, summary, startDate, endDate, numPeople, invalidRange, anonymousCount, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, title, type, effectiveStatus, summary || null, dt(startDate), dt(endDate), numPeople ? Number(numPeople) : null, invalidRange ? 1 : 0, Number(anonymousCount) || 0, nowIso()]);
    for (const co of countries) tx.run('INSERT INTO MissionCountry (id, missionId, countryId, startDate, endDate) VALUES (?, ?, ?, ?, ?)', [uuid(), id, co.countryId, dt(co.startDate), dt(co.endDate)]);
    for (const sid of schoolIds) tx.run('INSERT OR IGNORE INTO MissionSchool (missionId, schoolId, status) VALUES (?, ?, ?)', [id, sid, status]);
    for (const pid of personIds) tx.run('INSERT OR IGNORE INTO MissionPerson (missionId, personId) VALUES (?, ?)', [id, pid]);
    for (const mid of medicalMemberIds) tx.run('INSERT OR IGNORE INTO MissionMedical (missionId, memberId) VALUES (?, ?)', [id, mid]);
    if (status === 'pending') {
      for (const pid of personIds) tx.run('UPDATE Person SET available = 0 WHERE id = ?', [pid]);
      for (const mid of medicalMemberIds) tx.run('UPDATE MedicalTeamMember SET available = 0 WHERE id = ?', [mid]);
    }
    if (map) {
      const logDate = dt(startDate) || nowIso();
      const responsiblePersonId = personIds[0] || null;
      for (const sid of schoolIds) {
        const logId = uuid();
        tx.run('INSERT INTO MissionLog (id, logTypeId, schoolId, responsiblePersonId, logDate, status, notes, showOnDashboard, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)',
          [logId, map.id, sid, responsiblePersonId, logDate, status, `mission:${id} | ${title}`, nowIso()]);
        tx.run('INSERT INTO TaskRecord (id, missionLogId, question, performed) VALUES (?, ?, ?, ?)', [uuid(), logId, `Status: ${status}`, b(status === 'completed')]);
        if (summary) tx.run('INSERT INTO TaskRecord (id, missionLogId, question, performed) VALUES (?, ?, ?, 1)', [uuid(), logId, `Summary: ${summary}`]);
      }
    }
    await tx.commit();
    // Req 3.3: never expose durationDays. Req 3.4: expose selected-people count.
    // Req 3.5: when the range is invalid, report that it must be corrected.
    const created = await one(c.env.DB, 'SELECT * FROM Mission WHERE id = ?', [id]);
    delete created.durationDays;
    created.peopleCount = (await one(c.env.DB, 'SELECT COUNT(*) AS n FROM MissionPerson WHERE missionId = ?', [id])).n;
    if (invalidRange) created.message = 'The end date is before the start date — the range must be corrected.';
    return c.json(created, 201);
  });

  app.patch('/api/missions/:id', requireAuth(), requireRole(...CAN_MANAGE_MISSIONS), async (c) => {
    const id = c.req.param('id'); const body = await c.req.json();
    const data = {};
    for (const k of ['title', 'type', 'summary']) if (body[k] !== undefined) data[k] = body[k];
    if (body.startDate !== undefined) data.startDate = dt(body.startDate);
    if (body.endDate !== undefined) data.endDate = dt(body.endDate);
    if (body.numPeople !== undefined) data.numPeople = body.numPeople ? Number(body.numPeople) : null;
    // Req 3.3: durationDays is retired — never written on update (ignored if sent).
    if (body.anonymousCount !== undefined) data.anonymousCount = Number(body.anonymousCount) || 0;

    // Req 3.5/3.6: re-evaluate the date range against the effective start/end
    // (incoming values fall back to the stored ones). An end date earlier than
    // the start date flags the mission invalid and forces a pending status
    // instead of rejecting the update.
    const existing = await one(c.env.DB, 'SELECT * FROM Mission WHERE id = ?', [id]);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    const effStart = body.startDate !== undefined ? dt(body.startDate) : existing.startDate;
    const effEnd = body.endDate !== undefined ? dt(body.endDate) : existing.endDate;
    let invalidRange = false;
    if (effStart && effEnd) {
      invalidRange = new Date(effEnd) < new Date(effStart);
      data.invalidRange = invalidRange ? 1 : 0;
    }
    let effectiveStatus = body.status;
    if (invalidRange) effectiveStatus = 'pending';
    if (effectiveStatus !== undefined) data.status = effectiveStatus;

    if (Object.keys(data).length) await update(c.env.DB, 'Mission', id, data);
    if (effectiveStatus !== undefined) {
      await run(c.env.DB, "UPDATE MissionLog SET status = ? WHERE notes LIKE ?", [effectiveStatus, `%mission:${id}%`]);
      await run(c.env.DB, 'UPDATE MissionSchool SET status = ? WHERE missionId = ?', [effectiveStatus, id]);
      const avail = effectiveStatus !== 'pending' ? 1 : 0;
      await run(c.env.DB, `UPDATE Person SET available = ? WHERE id IN (SELECT personId FROM MissionPerson WHERE missionId = ?)`, [avail, id]);
      await run(c.env.DB, `UPDATE MedicalTeamMember SET available = ? WHERE id IN (SELECT memberId FROM MissionMedical WHERE missionId = ?)`, [avail, id]);
    }
    if (body.startDate !== undefined && body.startDate) await run(c.env.DB, 'UPDATE MissionLog SET logDate = ? WHERE notes LIKE ?', [dt(body.startDate), `%mission:${id}%`]);
    const updated = await one(c.env.DB, 'SELECT * FROM Mission WHERE id = ?', [id]);
    delete updated.durationDays;
    updated.peopleCount = (await one(c.env.DB, 'SELECT COUNT(*) AS n FROM MissionPerson WHERE missionId = ?', [id])).n;
    if (invalidRange) updated.message = 'The end date is before the start date — the range must be corrected.';
    return c.json(updated);
  });

  app.patch('/api/missions/:id/school/:schoolId', requireAuth(), requireRole(...CAN_MANAGE_MISSIONS), async (c) => {
    const missionId = c.req.param('id'); const schoolId = c.req.param('schoolId');
    const { status, note } = await c.req.json();
    if (status === undefined && note === undefined) return c.json({ error: 'Nothing to update' }, 400);
    const existing = await one(c.env.DB, 'SELECT * FROM MissionSchool WHERE missionId = ? AND schoolId = ?', [missionId, schoolId]);
    if (existing) {
      const sets = []; const params = [];
      if (status !== undefined) { sets.push('status = ?'); params.push(status); }
      if (note !== undefined) { sets.push('note = ?'); params.push(note); }
      await run(c.env.DB, `UPDATE MissionSchool SET ${sets.join(', ')} WHERE missionId = ? AND schoolId = ?`, [...params, missionId, schoolId]);
    } else {
      await run(c.env.DB, 'INSERT INTO MissionSchool (missionId, schoolId, status, note) VALUES (?, ?, ?, ?)', [missionId, schoolId, status ?? 'expected', note ?? null]);
    }
    if (status !== undefined) await run(c.env.DB, 'UPDATE MissionLog SET status = ? WHERE schoolId = ? AND notes LIKE ?', [status, schoolId, `%mission:${missionId}%`]);
    if (note !== undefined) await run(c.env.DB, 'UPDATE MissionLog SET notes = ? WHERE schoolId = ? AND notes LIKE ?', [`mission:${missionId} | ${note || ''}`, schoolId, `%mission:${missionId}%`]);
    return c.json(await one(c.env.DB, 'SELECT * FROM MissionSchool WHERE missionId = ? AND schoolId = ?', [missionId, schoolId]));
  });

  app.delete('/api/missions/:id', requireAuth(), requireRole(...CAN_MANAGE_MISSIONS), async (c) => {
    const id = c.req.param('id');
    const logs = await all(c.env.DB, 'SELECT id FROM MissionLog WHERE notes LIKE ?', [`%mission:${id}%`]);
    for (const l of logs) await run(c.env.DB, 'DELETE FROM TaskRecord WHERE missionLogId = ?', [l.id]);
    await run(c.env.DB, 'DELETE FROM MissionLog WHERE notes LIKE ?', [`%mission:${id}%`]);
    const pids = await all(c.env.DB, 'SELECT personId FROM MissionPerson WHERE missionId = ?', [id]);
    for (const p of pids) await run(c.env.DB, 'UPDATE Person SET available = 1 WHERE id = ?', [p.personId]);
    const mids = await all(c.env.DB, 'SELECT memberId FROM MissionMedical WHERE missionId = ?', [id]);
    for (const m of mids) await run(c.env.DB, 'UPDATE MedicalTeamMember SET available = 1 WHERE id = ?', [m.memberId]);
    await run(c.env.DB, 'DELETE FROM MissionCountry WHERE missionId = ?', [id]);
    await run(c.env.DB, 'DELETE FROM MissionSchool WHERE missionId = ?', [id]);
    await run(c.env.DB, 'DELETE FROM MissionPerson WHERE missionId = ?', [id]);
    await run(c.env.DB, 'DELETE FROM MissionMedical WHERE missionId = ?', [id]);
    await del(c.env.DB, 'Mission', id);
    return c.body(null, 204);
  });

  // ───────────────────────── Participant mission logs ─────────────────────────
  // A participant = a Person on the mission (MissionPerson) whose record has a
  // linked user account (User.personId). After the mission is COMPLETED each
  // participant may submit ONE log (summary + attachments: pdf/word/image).
  // Editable by the participant for 24h after creation, then locked; admin may
  // edit anytime. Participants see only their OWN log; admin sees ALL.
  const isAdminUser = (c) => {
    const u = c.get('user');
    const roles = Array.isArray(u?.roles) ? u.roles : String(u?.role || '').split(',').map((r) => r.trim());
    return roles.includes('admin');
  };
  // The Person linked to the current user (or null).
  async function myPerson(c) {
    const u = c.get('user');
    if (!u?.id) return null;
    const row = await one(c.env.DB, 'SELECT personId FROM User WHERE id = ?', [u.id]);
    if (!row?.personId) return null;
    return await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [row.personId]);
  }
  async function attachmentsFor(c, logId) {
    return await all(c.env.DB, 'SELECT id, fileUrl, fileName, mimeType, sortOrder FROM MissionLogAttachment WHERE logId = ? ORDER BY sortOrder ASC', [logId]);
  }

  // Mission participants + their account/log status (admin: all; participant: self).
  app.get('/api/missions/:id/participant-logs', requireAuth(), requireRole(...CAN_VIEW_MISSIONS), async (c) => {
    const missionId = c.req.param('id');
    const mission = await one(c.env.DB, 'SELECT * FROM Mission WHERE id = ?', [missionId]);
    if (!mission) return c.json({ error: 'Not found' }, 404);
    const admin = isAdminUser(c);
    // Scope guard for resident/priest viewers.
    const allowed = await missionScopeSchoolIds(c);
    if (!admin && allowed !== null) {
      const rows = await all(c.env.DB, 'SELECT schoolId FROM MissionSchool WHERE missionId = ?', [missionId]);
      if (!allowed.size || !rows.some((r) => allowed.has(r.schoolId))) return c.json({ error: 'Forbidden' }, 403);
    }
    const me = await myPerson(c);

    // Participants = people SELECTED onto the mission (Priest/Servant). These are
    // the ones whose log is expected (alert if missing).
    const participants = await all(c.env.DB,
      `SELECT p.id, p.fullName, p.position FROM MissionPerson mp
         JOIN Person p ON p.id = mp.personId
        WHERE mp.missionId = ?
          AND p.position IN ('Priest','Servant')
        ORDER BY p.fullName ASC`, [missionId]);

    const out = [];
    for (const p of participants) {
      const account = await one(c.env.DB, 'SELECT id FROM User WHERE personId = ?', [p.id]);
      const log = await one(c.env.DB, 'SELECT * FROM MissionParticipantLog WHERE missionId = ? AND personId = ?', [missionId, p.id]);
      // A participant only sees their own row in detail; others are hidden unless admin.
      const isMe = me && me.id === p.id;
      if (!admin && !isMe) continue;
      const entry = {
        personId: p.id, fullName: p.fullName, position: p.position,
        hasAccount: !!account,
        logged: !!log,
        log: null,
      };
      if (log) entry.log = { ...log, attachments: await attachmentsFor(c, log.id) };
      out.push(entry);
    }

    // Also surface any VOLUNTARY logs from residents-in-territory (they're not
    // selected participants, so there's no alert, but their logs still count).
    const partIds = new Set(participants.map((p) => p.id));
    const extraLogs = await all(c.env.DB,
      `SELECT mpl.*, p.fullName, p.position FROM MissionParticipantLog mpl
         JOIN Person p ON p.id = mpl.personId
        WHERE mpl.missionId = ?`, [missionId]);
    for (const l of extraLogs) {
      if (partIds.has(l.personId)) continue; // already included above
      const isMe = me && me.id === l.personId;
      if (!admin && !isMe) continue;
      out.push({
        personId: l.personId, fullName: l.fullName, position: l.position,
        hasAccount: true, logged: true, voluntary: true,
        log: { ...l, attachments: await attachmentsFor(c, l.id) },
      });
    }

    return c.json({
      missionId, missionStatus: mission.status, missionTitle: mission.title,
      isAdmin: admin,
      participants: out,
    });
  });

  // Create my participant log (only after completion; one per person).
  app.post('/api/missions/:id/participant-logs', requireAuth(), async (c) => {
    const missionId = c.req.param('id');
    const mission = await one(c.env.DB, 'SELECT * FROM Mission WHERE id = ?', [missionId]);
    if (!mission) return c.json({ error: 'Not found' }, 404);
    if (mission.status !== 'completed') return c.json({ error: 'You can only add your log after the mission is completed.' }, 409);
    const me = await myPerson(c);
    if (!me) return c.json({ error: 'Your account is not linked to a person record.' }, 403);
    // Eligible to log if EITHER (a) a selected participant of the mission, OR
    // (b) a resident/priest whose area (scope) covers a school on the mission —
    // area viewers may optionally add a log even if not selected. Logging is
    // never mandatory for area viewers (no "missed log" alert for them).
    const part = await one(c.env.DB, 'SELECT 1 AS n FROM MissionPerson WHERE missionId = ? AND personId = ?', [missionId, me.id]);
    let eligible = !!part;
    if (!eligible) {
      const allowed = await missionScopeSchoolIds(c);
      if (allowed === null) eligible = true; // admin/team_member (global)
      else if (allowed.size) {
        const rows = await all(c.env.DB, 'SELECT schoolId FROM MissionSchool WHERE missionId = ?', [missionId]);
        eligible = rows.some((r) => allowed.has(r.schoolId));
      }
    }
    if (!eligible) return c.json({ error: 'You do not have access to log for this mission.' }, 403);
    const existing = await one(c.env.DB, 'SELECT id FROM MissionParticipantLog WHERE missionId = ? AND personId = ?', [missionId, me.id]);
    if (existing) return c.json({ error: 'You already submitted your log for this mission.' }, 409);

    const body = await c.req.json();
    const id = uuid();
    const now = new Date();
    const lockAt = new Date(now.getTime() + 24 * 3600e3); // editable for 24h
    await insert(c.env.DB, 'MissionParticipantLog', {
      id, missionId, personId: me.id, userId: c.get('user').id,
      summary: body.summary || null,
      createdAt: nowIso(), updatedAt: nowIso(),
      lockAt: lockAt.toISOString().replace('T', ' ').slice(0, 19),
    });
    const atts = Array.isArray(body.attachments) ? body.attachments.slice(0, 10) : [];
    for (let i = 0; i < atts.length; i++) {
      const a = atts[i];
      await run(c.env.DB, 'INSERT INTO MissionLogAttachment (id, logId, fileUrl, fileName, mimeType, sortOrder) VALUES (?, ?, ?, ?, ?, ?)',
        [uuid(), id, a.url || a.fileUrl, a.fileName || null, a.mimeType || null, i]);
    }
    const saved = await one(c.env.DB, 'SELECT * FROM MissionParticipantLog WHERE id = ?', [id]);
    return c.json({ ...saved, attachments: await attachmentsFor(c, id) }, 201);
  });

  // Edit a participant log. Participant: only within 24h of creation. Admin: anytime.
  app.patch('/api/missions/:id/participant-logs/:logId', requireAuth(), async (c) => {
    const { logId } = c.req.param();
    const log = await one(c.env.DB, 'SELECT * FROM MissionParticipantLog WHERE id = ?', [logId]);
    if (!log) return c.json({ error: 'Not found' }, 404);
    const admin = isAdminUser(c);
    if (!admin) {
      const me = await myPerson(c);
      if (!me || me.id !== log.personId) return c.json({ error: 'Forbidden' }, 403);
      if (new Date() > new Date(log.lockAt)) return c.json({ error: 'Editing is closed (the 24-hour window has passed).' }, 409);
    }
    const body = await c.req.json();
    const data = { updatedAt: nowIso() };
    if (body.summary !== undefined) data.summary = body.summary || null;
    await update(c.env.DB, 'MissionParticipantLog', logId, data);
    if (Array.isArray(body.attachments)) {
      await run(c.env.DB, 'DELETE FROM MissionLogAttachment WHERE logId = ?', [logId]);
      const atts = body.attachments.slice(0, 10);
      for (let i = 0; i < atts.length; i++) {
        const a = atts[i];
        await run(c.env.DB, 'INSERT INTO MissionLogAttachment (id, logId, fileUrl, fileName, mimeType, sortOrder) VALUES (?, ?, ?, ?, ?, ?)',
          [uuid(), logId, a.url || a.fileUrl, a.fileName || null, a.mimeType || null, i]);
      }
    }
    const saved = await one(c.env.DB, 'SELECT * FROM MissionParticipantLog WHERE id = ?', [logId]);
    return c.json({ ...saved, attachments: await attachmentsFor(c, logId) });
  });

  // "Missed logs" alert feed for the current user: completed missions they are a
  // participant of, have an account for, and haven't logged yet.
  app.get('/api/my/mission-log-reminders', requireAuth(), async (c) => {
    const me = await myPerson(c);
    if (!me) return c.json({ missions: [] });
    const rows = await all(c.env.DB,
      `SELECT m.id, m.title, m.endDate FROM MissionPerson mp
         JOIN Mission m ON m.id = mp.missionId
        WHERE mp.personId = ? AND m.status = 'completed'
        ORDER BY m.endDate DESC`, [me.id]);
    const missions = [];
    for (const m of rows) {
      const log = await one(c.env.DB, 'SELECT id FROM MissionParticipantLog WHERE missionId = ? AND personId = ?', [m.id, me.id]);
      if (!log) missions.push({ id: m.id, title: m.title, endDate: m.endDate });
    }
    return c.json({ missions });
  });
}
