// Birthday view-model helpers (Platform Enhancements v2 — Req 2).
//
// Pure logic shared by the Birthday_View client. Kept free of React so it can
// be unit/property tested in isolation (see design Properties 2, 3, 4).
//
// Two concerns:
//   1. buildWhatsAppUrl(phone) — a well-formed wa.me link from any phone input.
//   2. toBirthdayRow(person, role) — a display row deriving country/school
//      presence, an explicit school-absence indicator, and a showWhatsApp flag
//      (phone available AND the role is permitted to see contact details).

import { can } from './permissions.js';

// Explicit marker the UI renders when a listed person has no associated school,
// so the school field is never blank or broken (Req 2.2).
export const NO_SCHOOL_LABEL = 'No school';

// ── WhatsApp link builder (Req 2.4 / Property 4) ──────────────────────────────
// Strip every non-digit character from the input and target wa.me. A '+' prefix,
// spaces, dashes and parentheses all collapse away, leaving only the digits
// wa.me expects. Returns null when no digits remain (no usable number).
export function buildWhatsAppUrl(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}`;
}

// Does this person expose a usable phone number? Any value with at least one
// digit counts; whitespace-only or empty values do not.
function hasPhone(phone) {
  return /\d/.test(String(phone ?? ''));
}

// Does the current user's role permit seeing a person's contact details?
// Reuses the single source of truth in permissions.js. The `seePeople`
// capability gates contact visibility (e.g. teachers/viewers are not permitted,
// so their birthday rows omit the WhatsApp CTA — Req 2.6).
export function rolePermitsContact(role) {
  return can(role, 'seePeople');
}

// Treat a value as "present" only when it is a non-empty, non-whitespace string
// (or any other truthy non-string scalar, e.g. a number id). Guards against the
// API returning '' / null / undefined for an absent association.
function present(value) {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

// ── Birthday row view-model (Req 2.1, 2.2, 2.3, 2.5, 2.6) ─────────────────────
// Derives, for a single listed person and the current user's role:
//   - country / hasCountry      → the person's country when the association exists
//   - school / hasSchool        → the person's school when the association exists
//   - schoolLabel               → the school name, or NO_SCHOOL_LABEL when absent
//   - phone                     → the person's contact/phone (as given)
//   - showWhatsApp              → phone available AND role permits contact
//   - whatsAppUrl               → the wa.me link when showWhatsApp, else null
//
// `person` tolerates the birthdays API shape (country/school may be plain
// strings or objects with a `name`; phone may arrive as `phone` or `contact`).
export function toBirthdayRow(person, role) {
  const p = person || {};

  const countryRaw = p.country ?? p.countryName ?? null;
  const country = nameOf(countryRaw);
  const hasCountry = present(country);

  const schoolRaw = p.school ?? p.schoolName ?? null;
  const school = nameOf(schoolRaw);
  const hasSchool = present(school);

  const phone = p.phone ?? p.contact ?? null;
  const phoneAvailable = hasPhone(phone);
  const canContact = rolePermitsContact(role);
  const showWhatsApp = phoneAvailable && canContact;

  return {
    id: p.id ?? null,
    name: p.name ?? p.fullName ?? '',
    country: hasCountry ? country : null,
    hasCountry,
    school: hasSchool ? school : null,
    hasSchool,
    // Explicit absence indicator — never a blank/broken field (Req 2.2).
    schoolLabel: hasSchool ? school : NO_SCHOOL_LABEL,
    schoolMissing: !hasSchool,
    phone: phone ?? null,
    showWhatsApp,
    whatsAppUrl: showWhatsApp ? buildWhatsAppUrl(phone) : null,
  };
}

// Accept either a bare string or an association object ({ name }) for
// country/school and return the display string (or '' when absent).
function nameOf(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return value.name ?? value.label ?? '';
  return String(value);
}
