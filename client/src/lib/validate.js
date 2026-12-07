// Shared validation helpers.

// Pragmatic email check: non-empty local part, single @, dotted domain.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value) {
  return EMAIL_RE.test(String(value || '').trim());
}

// Returns an error string if the (optional) email is present but malformed,
// otherwise null. Empty is allowed (callers requiring email check separately).
export function emailError(value) {
  const v = String(value || '').trim();
  if (!v) return null;
  return isValidEmail(v) ? null : 'Please enter a valid email address';
}

// ── Phone helpers (client mirror of api/src/phone.js) ─────────────────────────
// Keep digits and a single leading +. Mirrors normalizePhone on the server so
// the Resident create form can validate before submission and avoid a 400.
export function normalizePhone(raw) {
  if (!raw) return '';
  let s = String(raw).trim().replace(/[^\d+]/g, '');
  if (s.indexOf('+') > 0) s = s.replace(/\+/g, ''); // '+' only valid at start
  return s;
}

// Validate/normalize a phone against the same resident/priest rules the server
// enforces (see validatePhoneForPerson). `dialCode` is the chosen country's
// phoneCode (e.g. "+233") or null/empty when the country has none.
// `required` marks positions whose phone is mandatory (Resident/Priest/Servant).
// Returns { ok, value, error }.
export function validatePhone(value, dialCode, required = true) {
  const norm = normalizePhone(value);
  if (!norm) {
    if (required) return { ok: false, error: 'Phone is required for residents.' };
    return { ok: true, value: null };
  }
  const code = dialCode ? String(dialCode).trim() : '';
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
    const sub = v.replace(code, '').replace('+', '');
    if (sub.length < 6 || sub.length > 13) return { ok: false, error: 'Phone number length looks invalid.' };
    return { ok: true, value: v };
  }
  // No dial code configured for the country — accept as-is (just normalized).
  if (norm.replace('+', '').length < 6) return { ok: false, error: 'Phone number looks too short.' };
  return { ok: true, value: norm };
}

// Returns an error string if the phone is invalid for a required-phone position,
// otherwise null. Convenience wrapper over validatePhone.
export function phoneError(value, dialCode, required = true) {
  const r = validatePhone(value, dialCode, required);
  return r.ok ? null : r.error;
}

// Fallback dial codes by ISO country code, used only when a country has no
// phoneCode saved yet (Database → Countries). A saved phoneCode always wins.
const DEFAULT_DIAL = { GH: '+233', EG: '+20', BI: '+257', GA: '+241', FR: '+33', US: '+1', GB: '+44', KE: '+254', NG: '+234', UG: '+256', TZ: '+255', ZA: '+27', LB: '+961', DE: '+49', CA: '+1' };
export function dialCodeOf(country) {
  if (!country) return '';
  return country.phoneCode || DEFAULT_DIAL[String(country.code || '').toUpperCase()] || '';
}
