// Thin D1 query helpers. Keep routes concise and consistent when porting from
// Prisma. `db` is the D1 binding (env.DB).
//
// Conventions:
//   - Booleans are stored as INTEGER 0/1; use b() when writing, and the read
//     helpers coerce known boolean columns back to true/false via `bools`.
//   - IDs are TEXT uuids; use uuid() to generate when the app didn't supply one.

export function uuid() {
  return crypto.randomUUID();
}

export function b(v) {
  return v ? 1 : 0;
}

export function nowIso() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

// D1 allows at most 100 bound parameters per statement, so any `IN (?, ?, …)`
// list must be split. Use chunk() + allIn() instead of one giant IN clause.
export const IN_CHUNK = 90;
export function chunk(arr, n = IN_CHUNK) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
// Run `sqlWithIn` (containing the literal token {IN}) once per chunk of `ids`
// and concatenate the rows. `extra` params are bound AFTER the ids.
export async function allIn(db, sqlWithIn, ids, extra = []) {
  const rows = [];
  for (const part of chunk([...new Set(ids)])) {
    const sql = sqlWithIn.replace('{IN}', part.map(() => '?').join(','));
    rows.push(...await all(db, sql, [...part, ...extra]));
  }
  return rows;
}

// Run a SELECT returning many rows.
export async function all(db, sql, params = []) {
  const { results } = await db.prepare(sql).bind(...params).all();
  return results || [];
}

// Run a SELECT returning one row (or null).
export async function one(db, sql, params = []) {
  const row = await db.prepare(sql).bind(...params).first();
  return row || null;
}

// Run a write (INSERT/UPDATE/DELETE). Returns D1 meta.
export async function run(db, sql, params = []) {
  const res = await db.prepare(sql).bind(...params).run();
  return res;
}

// Column allow-list: insert()/update() take column names from the request body
// in several routes, so only identifiers that are real columns of the table are
// ever placed in SQL (blocks SQL injection through key names and mass-assignment
// of unknown fields). The table's columns are read once per Worker instance.
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const _colCache = new Map();
async function tableCols(db, table) {
  if (!IDENT.test(table)) throw new Error('Invalid table name');
  let s = _colCache.get(table);
  if (!s) {
    const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
    s = new Set((results || []).map((r) => r.name));
    _colCache.set(table, s);
  }
  return s;
}
async function onlyColumns(db, table, data, { allowId = true } = {}) {
  const known = await tableCols(db, table);
  const out = {};
  for (const k of Object.keys(data || {})) {
    if (!IDENT.test(k) || !known.has(k)) continue;
    if (!allowId && k === 'id') continue;
    out[k] = data[k];
  }
  return out;
}

// INSERT a row from an object; returns the inserted row's data (as given).
export async function insert(db, table, rawData) {
  const data = await onlyColumns(db, table, rawData);
  const cols = Object.keys(data);
  if (!cols.length) throw new Error('No valid columns to insert');
  const placeholders = cols.map(() => '?').join(', ');
  const names = cols.map(q).join(', ');
  await db.prepare(`INSERT INTO ${table} (${names}) VALUES (${placeholders})`)
    .bind(...cols.map(c => data[c])).run();
  return data;
}

// UPDATE a row by id; returns nothing (caller re-selects if needed).
export async function update(db, table, id, rawData) {
  const data = await onlyColumns(db, table, rawData, { allowId: false });
  const cols = Object.keys(data);
  if (!cols.length) return;
  const set = cols.map(c => `${q(c)} = ?`).join(', ');
  await db.prepare(`UPDATE ${table} SET ${set} WHERE id = ?`)
    .bind(...cols.map(c => data[c]), id).run();
}

// DELETE a row by id.
export async function del(db, table, id) {
  await db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
}

// Quote identifiers that are SQLite reserved words.
const RESERVED = new Set(['order', 'values']);
export function q(col) {
  return RESERVED.has(col) ? `"${col}"` : col;
}

// Coerce given integer columns on a row to booleans (D1 returns 0/1).
export function bools(row, cols) {
  if (!row) return row;
  for (const c of cols) if (c in row) row[c] = !!row[c];
  return row;
}
export function boolsAll(rows, cols) {
  for (const r of rows) bools(r, cols);
  return rows;
}

// All-or-nothing writes: collect statements, then run them as ONE D1 batch
// (a transaction — if any statement fails, none are applied).
export function txn(db) {
  const stmts = [];
  return {
    run(sql, params = []) { stmts.push(db.prepare(sql).bind(...params)); return this; },
    // Same column whitelist as insert()/update(), queued into the batch.
    async insert(table, rawData) {
      const data = await onlyColumns(db, table, rawData);
      const cols = Object.keys(data);
      if (!cols.length) throw new Error('No valid columns to insert');
      stmts.push(db.prepare(`INSERT INTO ${table} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((c) => data[c])));
      return data;
    },
    async update(table, id, rawData) {
      const data = await onlyColumns(db, table, rawData, { allowId: false });
      const cols = Object.keys(data);
      if (cols.length) stmts.push(db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${q(c)} = ?`).join(', ')} WHERE id = ?`).bind(...cols.map((c) => data[c]), id));
    },
    get size() { return stmts.length; },
    async commit() { if (stmts.length) await db.batch(stmts); },
  };
}
