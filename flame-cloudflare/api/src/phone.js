// Phone helpers (requirements §2: phone required for priests, residents, team
// members). Validation is lenient but country-aware: if the person's country
// has a dial code, the number must start with it (local 0-prefix is accepted
// and normalized). Positions that require a phone are centralized here.
import { one } from './db.js';

// Positions whose Person records MUST have a phone.
export const PHONE_REQUIRED_POSITIONS = ['Priest', 'Resident', 'Servant'];

// Keep digits and a single leading +.
export function normalizePhone(raw) {
  if (!raw) return '';
  let s = String(raw).trim().replace(/[^\d+]/g, '');
  if (s.indexOf('+') > 0) s = s.replace(/\+/g, ''); // '+' only valid at start
  return s;
}

// Resolve the dial code for a person based on their country (priestCountryId
// for country-bound, else the school's country).
export async function countryDialCode(env, person) {
  let countryId = person.priestCountryId || null;
  if (!countryId && person.schoolId) {
    const s = await one(env.DB, 'SELECT countryId FROM School WHERE id = ?', [person.schoolId]);
    countryId = s?.countryId || null;
  }
  if (!countryId) return null;
  const c = await one(env.DB, 'SELECT phoneCode FROM Country WHERE id = ?', [countryId]);
  return c?.phoneCode || null;
}

// Validate/normalize a phone for a person. Returns { ok, value, error }.
export async function validatePhoneForPerson(env, person, phone) {
  const pos = person.position;
  const required = PHONE_REQUIRED_POSITIONS.includes(pos);
  const norm = normalizePhone(phone);
  if (!norm) {
    if (required) return { ok: false, error: `Phone is required for ${pos}s.` };
    return { ok: true, value: null };
  }
  const code = await countryDialCode(env, person); // e.g. "+233"
  if (code) {
    const digits = code.replace('+', '');
    let v = norm;
    if (v.startsWith('+')) {
      if (!v.startsWith(code)) return { ok: false, error: `Phone must start with ${code} for this country.` };
    } else if (v.startsWith('0')) {
      v = code + v.slice(1);               // local 0-prefix → full international
    } else if (v.startsWith(digits)) {
      v = '+' + v;                          // bare country digits → add +
    } else {
      v = code + v;                         // assume local subscriber number
    }
    // Reasonable length check: country code + 6..12 subscriber digits.
    const sub = v.replace(code, '').replace('+', '');
    if (sub.length < 6 || sub.length > 13) return { ok: false, error: 'Phone number length looks invalid.' };
    return { ok: true, value: v };
  }
  // No dial code configured for the country — accept as-is (just normalized).
  if (norm.replace('+', '').length < 6) return { ok: false, error: 'Phone number looks too short.' };
  return { ok: true, value: norm };
}
