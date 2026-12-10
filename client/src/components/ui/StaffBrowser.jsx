// Server-paged staff lists (teachers / workers / everyone) for a school or
// center: GET /api/schools/:id/staff?kind&q&limit&offset. Only one page of
// light rows is loaded at a time.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';

const PAGE = 24;
const initials = (s) => String(s || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

// Shared hook: debounced server search + "load more" paging.
export function usePagedStaff(schoolId, kind, refreshKey = 0, pageSize = PAGE) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reqId = useRef(0);

  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 300); return () => clearTimeout(t); }, [q]);

  async function load(offset) {
    if (!schoolId) return;
    const my = ++reqId.current;
    setLoading(true); setError('');
    try {
      const r = await api.get(`/schools/${schoolId}/staff`, { params: { kind, q: debounced || undefined, limit: pageSize, offset } });
      if (my !== reqId.current) return;
      const d = r.data || {};
      setItems((prev) => (offset ? [...prev, ...(d.items || [])] : (d.items || [])));
      setTotal(d.total || 0);
      if (d.counts) setCounts(d.counts);
    } catch (e) {
      if (my === reqId.current) setError(e?.response?.data?.error || 'Could not load the list.');
    } finally {
      if (my === reqId.current) setLoading(false);
    }
  }
  useEffect(() => { load(0); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [schoolId, kind, debounced, refreshKey]);

  return { q, setQ, searching: !!debounced, items, total, counts, loading, error, more: () => load(items.length), reload: () => load(0) };
}

export function SearchBox({ value, onChange, placeholder }) {
  return (
    <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
      className="border rounded-full px-3 py-1.5 text-sm outline-none bg-white" style={{ borderColor: 'var(--line)', flex: '1 1 200px', maxWidth: 320 }} />
  );
}

export function PagerFooter({ shown, total, loading, onMore }) {
  return (
    <div className="flex items-center gap-3 mt-3 text-xs" style={{ color: 'var(--muted)' }}>
      {shown > 0 && <span>Showing {shown} of {total}</span>}
      {loading && <span>Loading…</span>}
      {!loading && shown < total && <button type="button" onClick={onMore} className="pill-btn text-xs">Show more</button>}
    </div>
  );
}

const subOf = (p, kind) => {
  const bits = [];
  if (p.teacherLeftAt) bits.push(`⛔ no longer teaching since ${String(p.teacherLeftAt).slice(0, 10)}`);
  if (kind !== 'teacher' || p.position !== 'Teacher') bits.push(p.isPriest && p.position !== 'Priest' ? `${p.position} · Priest` : p.position);
  if (p.assignedRole && p.assignedRole !== p.position) bits.push(`as ${p.assignedRole}`);
  if (p.alsoHere) bits.push('also at another school');
  if (p.contact) bits.push(p.contact);
  return bits.filter(Boolean).join(' · ');
};

export default function StaffBrowser({ schoolId, kind = 'teacher', refreshKey = 0, empty = 'No one yet.', badge }) {
  const s = usePagedStaff(schoolId, kind, refreshKey);
  if (!s.loading && !s.error && s.total === 0 && !s.searching) {
    return <p className="text-sm" style={{ color: 'var(--muted)' }}>{empty}</p>;
  }
  return (
    <div>
      {(s.total > 8 || s.searching) && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <SearchBox value={s.q} onChange={s.setQ} placeholder="Search by name…" />
        </div>
      )}
      {s.error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{s.error}</p>}
      {!s.error && !s.loading && s.items.length === 0 && <p className="text-sm" style={{ color: 'var(--muted)' }}>No matches.</p>}
      {s.items.length > 0 && (
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
          {s.items.map((p) => (
            <a key={p.id} href={`/person/${p.id}`} className="flex items-center gap-2 rounded-xl border px-2.5 py-2 bg-white transition-colors hover:bg-black/5 min-w-0"
              style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}>
              <span className="flex-none grid place-items-center rounded-full text-xs font-black"
                style={{ width: 30, height: 30, background: 'rgba(31,45,61,0.06)' }}>{initials(p.fullName)}</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold truncate">{p.fullName}</span>
                {subOf(p, kind) && <span className="block text-xs truncate" style={{ color: 'var(--muted)' }}>{subOf(p, kind)}</span>}
              </span>
              {badge ? <span className="ml-auto flex-none">{badge(p)}</span> : null}
            </a>
          ))}
        </div>
      )}
      <PagerFooter shown={s.items.length} total={s.total} loading={s.loading} onMore={s.more} />
    </div>
  );
}

// Card wrapper matching the detail pages' RelatedList look.
export function StaffCard({ id, title, count, schoolId, kind, onAdd, addLabel, empty, badge }) {
  return (
    <div id={id} className="glass-card p-5 fade-up" style={{ borderRadius: 18, scrollMarginTop: 80 }}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="font-serif text-ink text-lg">{title} <span className="text-sm" style={{ color: 'var(--muted)' }}>({count || 0})</span></h3>
        {onAdd && <button onClick={onAdd} className="pill-btn text-xs">{addLabel}</button>}
      </div>
      <StaffBrowser schoolId={schoolId} kind={kind} refreshKey={count} empty={empty} badge={badge} />
    </div>
  );
}
