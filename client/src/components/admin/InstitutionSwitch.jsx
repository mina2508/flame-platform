// InstitutionSwitch — the Schools ⇄ Centers toggle shown on shared operational
// screens used standalone from the top navigation. One screen can target either
// institution kind. Controlled: the host owns `value` and receives the selected
// kind through `onChange`. Inside an InstitutionHub the kind is fixed, so the
// hub does not render this switch (see Requirement 2.8).
//
// props:
//   value:    'school' | 'education_center'   — currently selected kind
//   onChange: (kind) => void                  — emitted on selection change

const OPTIONS = [
  { kind: 'school', label: 'Schools' },
  { kind: 'education_center', label: 'Centers' },
];

export default function InstitutionSwitch({ value = 'school', onChange }) {
  const pick = (kind) => {
    // Only emit when the selection actually changes.
    if (kind !== value && typeof onChange === 'function') onChange(kind);
  };

  return (
    <div
      role="group"
      aria-label="Institution type"
      className="inline-flex items-center gap-1 p-1 rounded-full"
      style={{ background: '#f7efe5', border: '1px solid var(--line)' }}
    >
      {OPTIONS.map((o) => {
        const active = value === o.kind;
        return (
          <button
            key={o.kind}
            type="button"
            onClick={() => pick(o.kind)}
            aria-pressed={active}
            className="px-4 py-1.5 rounded-full text-sm font-bold transition-all"
            style={
              active
                ? { background: 'var(--sky)', color: '#fff', border: 'none' }
                : { background: 'transparent', color: 'var(--muted)', border: 'none', cursor: 'pointer' }
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
