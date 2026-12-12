// Minimal D1 stand-in for tests: an in-memory SQLite (node:sqlite) loaded with
// the production schema baseline, exposing the D1 prepare/bind/all/first/run
// and batch API that the Worker code uses.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

export function makeDb() {
  const db = new DatabaseSync(':memory:');
  // Baseline schema + every numbered migration, in order (same as production).
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async (col) => { const r = db.prepare(sql).get(...args) ?? null; return col && r ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    raw: async () => db.prepare(sql).all(...args).map((r) => Object.values(r)),
    _sql: sql, _args: args,
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (stmts) => {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(db.prepare(s._sql).run(...s._args));
        db.exec('COMMIT');
        return out;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    exec: async (sql) => db.exec(sql),
    _raw: db,
  };
}

// Insert helper for fixtures: ins(db, 'Table', {col: val, ...}).
export function ins(db, table, row) {
  const cols = Object.keys(row);
  db._raw.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(row));
}
