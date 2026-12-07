// Shared presentational helpers for DetailPage and its code-split sub-views.
// Extracted so lazily-loaded sub-views (ClassView, TimetableView) can reuse
// them without pulling the whole DetailPage module into their chunk (which
// would defeat the code split and risk a circular import).

// Key/value rows table used across every detail card. Empty values are hidden.
export function Rows({ rows }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%' }}>
      <tbody>
        {shown.map(([k, v]) => (
          <tr key={k}>
            <td style={{ padding: '6px 16px 6px 0', color: 'var(--muted)', fontSize: '0.85rem', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{k}</td>
            <td style={{ padding: '6px 0', fontSize: '0.9rem', color: 'var(--ink)' }}>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// An internal link rendered in the FLAME accent style.
export function EntityLink({ to, label }) {
  return <a href={to} style={{ color: 'var(--sky)', fontWeight: 600 }}>{label}</a>;
}

// A drill-down list card with an optional "+ Add related" action. Prefer
// `onAdd` (opens an inline modal) over `addTo` (a link) when provided.
export function RelatedList({ title, items, to, sub, addTo, addLabel, onAdd, empty, badges, id }) {
  return (
    <div id={id} className="glass-card p-5 fade-up" style={{ borderRadius: 18, scrollMarginTop: 80 }}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="font-serif text-ink text-lg">{title} <span className="text-sm" style={{ color: 'var(--muted)' }}>({(items || []).length})</span></h3>
        {onAdd ? <button onClick={onAdd} className="pill-btn text-xs">{addLabel}</button>
          : addTo && <a href={addTo} className="pill-btn text-xs">{addLabel}</a>}
      </div>
      {(items || []).length ? (
        <div className="flex flex-wrap gap-2">
          {items.map((x) => (
            <a key={x.id} href={to(x)} className="rounded-full border px-3 py-1 text-sm transition-colors hover:bg-black/5 inline-flex items-center gap-1.5"
              style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}>
              <span>{x.fullName || x.title || x.name}{sub && sub(x) ? <span style={{ color: 'var(--muted)' }}> · {sub(x)}</span> : null}</span>
              {badges ? badges(x) : null}
            </a>
          ))}
        </div>
      ) : <p className="text-sm" style={{ color: 'var(--muted)' }}>{empty}</p>}
    </div>
  );
}
