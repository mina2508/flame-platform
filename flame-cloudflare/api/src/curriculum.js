// Curriculum helpers (requirements §1: curriculum items reference external
// links instead of uploaded files). A link-based Curriculum_Item is a
// Curriculum row whose fileUrl holds an http/https URL, so the write path must
// validate that the provided value is a well-formed http(s) URL before saving.
// Validation is pure and self-contained (no DB access) so it can be reused on
// any curriculum write endpoint and exercised directly in tests.

// Error reported when a submitted curriculum link is not a valid http(s) URL
// (requirement 1.5).
export const CURRICULUM_URL_ERROR = 'A valid link is required.';

// Validate a curriculum link. Returns { ok, value, error } to match the
// project's helper convention (see phone.js).
//
// Accepts the input if and only if it is a string that parses as a well-formed
// URL whose scheme is http or https. Every other input (non-strings, blank
// strings, malformed URLs, or other schemes such as ftp/javascript/mailto) is
// rejected with CURRICULUM_URL_ERROR. On success `value` is the normalized URL
// string produced by the URL parser.
//
// Validates: Requirements 1.2, 1.5
export function validateCurriculumUrl(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: CURRICULUM_URL_ERROR };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: false, error: CURRICULUM_URL_ERROR };
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: CURRICULUM_URL_ERROR };
  }
  // URL protocols include the trailing colon, e.g. "http:" / "https:".
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: CURRICULUM_URL_ERROR };
  }
  return { ok: true, value: url.href };
}
