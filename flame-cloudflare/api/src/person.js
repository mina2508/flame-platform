// Person helpers (requirements: resident creation fix §9.2/§9.3, Residence
// removal §10.2).
//
// The Person create/update forms send extra fields that are NOT Person columns
// (e.g. a resident's free-text `address`, which used to belong on the linked
// Residence). Because insert()/update() turn every object key into a column,
// any stray key would reach the SQL and D1 rejects it ("table Person has no
// column named address"). `coercePerson` whitelists to the real columns so
// only genuine Person fields persist.
//
// Residence is being removed from the platform (§10): `residenceId` is
// deliberately NOT in the allow-list, so it is never written even though the
// column still physically exists on the table. A stray `residenceId` (or any
// other residence field) is simply dropped like any other non-Person key.
import { b } from './db.js';

// The real, writable columns on the Person table (see schema.sql) that the
// create/update path may persist. `residenceId` is intentionally excluded per
// the Residence-removal design (§10.2) even though the column still exists.
export const PERSON_COLUMNS = [
  'id', 'fullName', 'birthdate', 'nationality', 'position', 'contact', 'email',
  'isPriest', 'available', 'dob', 'schoolId', 'priestCountryId', 'createdAt',
  // Dual-role: the base identity lives in `position`; an optional school role
  // (Teacher/Principal) assigned to a resident/priest lives in `assignedRole`.
  'assignedRole',
  // When they started working at our school (YYYY-MM-DD) — info only.
  'joinDate',
];

// Normalize a date input to SQLite's `YYYY-MM-DD HH:MM:SS` form. Returns null
// for empty/invalid values rather than throwing, so coercePerson stays total.
function normDate(v) {
  if (!v) return null;
  const x = new Date(v);
  const t = x.getTime();
  if (Number.isNaN(t)) return null;
  return x.toISOString().replace('T', ' ').slice(0, 19);
}

// Coerce an arbitrary input object into a safe Person row payload.
//
// Guarantees (so resident creation can never fail on stray input — §9.3):
//   - Returns ONLY keys that are real Person columns; every other key
//     (including `residenceId` and any residence field) is dropped.
//   - NEVER throws for any input object. Non-object input yields {}.
//   - Boolean-ish fields are coerced to 0/1; date fields are normalized (an
//     invalid/missing date becomes null rather than an error).
export function coercePerson(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const k of PERSON_COLUMNS) {
    if (!(k in src)) continue;
    const v = src[k];
    if (k === 'birthdate' || k === 'dob') {
      out[k] = normDate(v);
    } else if (k === 'joinDate') {
      out[k] = v ? String(v).slice(0, 10) : null;
    } else if (k === 'available' || k === 'isPriest') {
      out[k] = b(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}
