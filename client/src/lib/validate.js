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
