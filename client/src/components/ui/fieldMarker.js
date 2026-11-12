// Shared, pure marker logic for the Optional_Field_Marker (Requirement 15).
//
// This is deliberately kept framework-free (plain JS, no JSX/React import) so
// that it can be exercised directly by a Node/fast-check property test
// (Property 33, task 18.2) without a React or JSX toolchain. The `Field`
// component (Field.jsx) consumes these helpers so the visual indicator stays
// in lockstep with the logic across every create/edit form (Req 15.2).

// The canonical text of the Optional_Field_Marker. One source of truth so the
// marker reads identically everywhere it appears.
export const OPTIONAL_MARKER_TEXT = '(optional)';

/**
 * Normalize an arbitrary `required` prop into a strict boolean.
 *
 * Forms pass `required` in many shapes (undefined, a boolean, the string
 * "true"/"false", 0/1). Treating anything that is not an explicit truthy
 * requirement as "not required" keeps the predicate total and side-effect free.
 *
 * @param {unknown} required
 * @returns {boolean} true when the field is required.
 */
export function isRequired(required) {
  if (required === true) return true;
  if (required === false || required == null) return false;
  if (typeof required === 'string') {
    const v = required.trim().toLowerCase();
    return v === 'true' || v === 'required' || v === '1' || v === 'yes';
  }
  if (typeof required === 'number') return required !== 0;
  return Boolean(required);
}

/**
 * The core predicate behind Requirement 15:
 *   - 15.1: optional fields show the marker,
 *   - 15.3: required fields do NOT show the marker.
 *
 * The marker is shown if and only if the field is not required.
 *
 * @param {unknown} required
 * @returns {boolean} true when the Optional_Field_Marker should be rendered.
 */
export function shouldShowOptionalMarker(required) {
  return !isRequired(required);
}
