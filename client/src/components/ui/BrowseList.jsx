// Compact, searchable, paged list for long people lists (a school can have
// hundreds of students). Optional group filter pills (e.g. by class), a
// responsive grid of small cards, and "Show more" paging.
import { useMemo, useState } from 'react';

const initials = (s) => String(s || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export default function BrowseList({ items = [], empty = 'Nothing yet.', pageSize = 24, searchPlaceholder = 'Search by name…', showGroupOnCard = true }) {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [limit, setLimit] = useState(pageSize);

  const groups = useMemo(() => {
    const m = new Map();
    for (const it of items) if (it.group) m.set(it.group, (m.get(it.group) || 0) + 1);
    return [...m.entries()];
  }, [items]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((it) => (!group || it.group === group)
      && (!needle || String(it.label || '').toLowerCase().includes(needle) || String(it.sub || '').toLowerCase().includes(needle)));
  }, [items, q, group]);

  if (!items.length) return <p className="text-sm" style={{ color: 'var(--muted)' }}>{empty}</p>;

  const shown = filtered.slice(0, limit);
  const pill = (active) => ({
    borderColor: active ? 'var(--flame, #d8431b)' : 'var(--line)',
    background: active ? 'rgba(216,67,27,0.08)' : '#fff',
    color: active ? 'var(--flame, #d8431b)' : 'var(--ink)',
  });

  return (
    <div>
      {(items.length > 8 || groups.length > 1) && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {items.length > 8 && (
            <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(pageSize); }} placeholder={searchPlaceholder}
              className="border rounded-full px-3 py-1.5 text-sm outline-none bg-white" style={{ borderColor: 'var(--line)', minWidth: 200, flex: '1 1 200px', maxWidth: 320 }} />
          )}
          {groups.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => { setGroup(''); setLimit(pageSize); }} className="rounded-full border px-2.5 py-1 text-xs font-bold" style={pill(!group)}>
                All <span style={{ opacity: 0.7 }}>{items.length}</span>
              </button>
              {groups.map(([g, n]) => (
                <button type="button" key={g} onClick={() => { setGroup(g === group ? '' : g); setLimit(pageSize); }} className="rounded-full border px-2.5 py-1 text-xs font-bold" style={pill(group === g)}>
                  {g} <span style={{ opacity: 0.7 }}>{n}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!filtered.length ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No matches.</p>
      ) : (
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
          {shown.map((it) => (
            <a key={it.id} href={it.to} className="flex items-center gap-2 rounded-xl border px-2.5 py-2 bg-white transition-colors hover:bg-black/5 min-w-0"
              style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}>
              <span className="flex-none grid place-items-center rounded-full text-xs font-black"
                style={{ width: 30, height: 30, background: 'rgba(31,45,61,0.06)', color: 'var(--ink)' }}>{initials(it.label)}</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold truncate">{it.label}</span>
                {(it.sub || (showGroupOnCard && it.group && !group)) && (
                  <span className="block text-xs truncate" style={{ color: 'var(--muted)' }}>
                    {[showGroupOnCard && !group ? it.group : null, it.sub].filter(Boolean).join(' · ')}
                  </span>
                )}
              </span>
              {it.badge ? <span className="ml-auto flex-none">{it.badge}</span> : null}
            </a>
          ))}
        </div>
      )}

      {filtered.length > 0 && (
        <div className="flex items-center gap-3 mt-3 text-xs" style={{ color: 'var(--muted)' }}>
          <span>Showing {shown.length} of {filtered.length}</span>
          {filtered.length > shown.length && (
            <button type="button" onClick={() => setLimit((l) => l + pageSize * 2)} className="pill-btn text-xs">Show more</button>
          )}
        </div>
      )}
    </div>
  );
}
