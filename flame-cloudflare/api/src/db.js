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

// INSERT a row from an object; returns the inserted row's data (as given).
export async function insert(db, table, data) {
  const cols = Object.keys(data);
  const placeholders = cols.map(() => '?').join(', ');
  const names = cols.map(q).join(', ');
  await db.prepare(`INSERT INTO ${table} (${names}) VALUES (${placeholders})`)
    .bind(...cols.map(c => data[c])).run();
  return data;
}

// UPDATE a row by id; returns nothing (caller re-selects if needed).
export async function update(db, table, id, data) {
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
