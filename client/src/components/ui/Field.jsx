// Shared Field wrapper (Requirement 15).
//
// A single, reusable label+control wrapper so every create/edit form marks
// optional fields consistently (Req 15.2). The Optional_Field_Marker is
// rendered if and only if the field is NOT required (Req 15.1 / 15.3); the
// predicate itself lives in the framework-free `fieldMarker.js` helper so the
// visual indicator stays in lockstep with the tested logic (Property 33).

import {
  OPTIONAL_MARKER_TEXT,
  isRequired,
  shouldShowOptionalMarker,
} from './fieldMarker.js';

/**
 * Field — wraps a form control with a consistent label and, when the field is
 * optional, the shared Optional_Field_Marker.
 *
 * Props:
 *   label      {React.ReactNode} the field label text (optional; omit for bare controls)
 *   required   {unknown}         truthy when the field is required (marker hidden)
 *   htmlFor    {string}          associates the <label> with an input id
 *   hint       {React.ReactNode} optional helper text shown under the control
 *   error      {React.ReactNode} optional error text shown under the control
 *   className  {string}          extra classes for the wrapper
 *   labelClassName {string}      override the default label styling
 *   style      {object}          inline style for the wrapper
 *   children   {React.ReactNode} the control(s) to render
 *
 * The component is presentation-only and holds no state, so it is safe to drop
 * into any existing form in place of an ad-hoc `<div><label/>…</div>` block.
 */
export default function Field({
  label,
  required,
  htmlFor,
  hint,
  error,
  className = '',
  labelClassName = 'block text-xs font-bold mb-1',
  labelStyle = { color: 'var(--muted)' },
  children,
  ...rest
}) {
  const showMarker = shouldShowOptionalMarker(required);

  return (
    <div className={className} {...rest}>
      {label != null && label !== '' && (
        <label htmlFor={htmlFor} className={labelClassName} style={labelStyle}>
          {label}
          {showMarker && (
            <span
              className="ml-1 font-normal"
              style={{ color: 'var(--muted)', opacity: 0.8 }}
              data-optional-marker="true"
            >
              {OPTIONAL_MARKER_TEXT}
            </span>
          )}
        </label>
      )}
      {children}
      {hint != null && hint !== '' && (
        <div className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
          {hint}
        </div>
      )}
      {error != null && error !== '' && (
        <div className="mt-1 text-xs" style={{ color: 'var(--flame, #a71914)' }}>
          {error}
        </div>
      )}
    </div>
  );
}

// Re-export the marker helpers so consumers can import everything from the
// Field module if they prefer a single entry point.
export { OPTIONAL_MARKER_TEXT, isRequired, shouldShowOptionalMarker };
