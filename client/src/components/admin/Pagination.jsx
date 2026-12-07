// Reusable pagination control for admin lists. The API returns
// { items, total, page, perPage } when ?page/?perPage are sent; this renders
// the page controls and a per-page selector. Hidden when there's a single page.
export default function Pagination({ page, perPage, total, onPage, onPerPage }) {
  const pages = Math.max(1, Math.ceil((total || 0) / (perPage || 20)));
  if (total == null) return null;
  if (pages <= 1 && !onPerPage) return null;
  const from = total === 0 ? 0 : (page - 1) * perPage + 1;
  const to = Math.min(total, page * perPage);

  const btn = (disabled) => ({
    cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.4 : 1,
    border: '1px solid var(--line)', background: '#fff', color: 'var(--ink)',
  });

  return (
    <div className="flex items-center justify-between gap-3 flex-wrap mt-3 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
      <span className="text-xs" style={{ color: 'var(--muted)' }}>
        Showing {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        {onPerPage && (
          <select value={perPage} onChange={(e) => onPerPage(Number(e.target.value))}
            className="border rounded-xl px-2 py-1 text-xs" style={{ borderColor: 'var(--line)' }}>
            {[20, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
          </select>
        )}
        <button onClick={() => onPage(page - 1)} disabled={page <= 1}
          className="px-3 py-1 rounded-xl text-xs font-bold" style={btn(page <= 1)}>Previous</button>
        <span className="text-xs font-bold" style={{ color: 'var(--ink)' }}>Page {page} / {pages}</span>
        <button onClick={() => onPage(page + 1)} disabled={page >= pages}
          className="px-3 py-1 rounded-xl text-xs font-bold" style={btn(page >= pages)}>Next</button>
      </div>
    </div>
  );
}
