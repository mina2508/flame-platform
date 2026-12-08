// Server-paged student/learner browser. Loads only one page at a time from
// GET /api/schools/:id/students (name search + class filter on the server), so
// a school with thousands of students stays light.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';

const PAGE = 24;
const initials = (s) => String(s || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export default function StudentBrowser({ schoolId, classId: fixedClassId = '', center = false, refreshKey = 0, empty }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [classId, setClassId] = useState(fixedClassId);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reqId = useRef(0);
  const noun = center ? 'learners' : 'students';

  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setClassId(fixedClassId); }, [fixedClassId]);

  async function load(offset) {
    if (!schoolId) return;
    const my = ++reqId.current;
    setLoading(true); setError('');
    try {
      const r = await api.get(`/schools/${schoolId}/students`, { params: { classId: classId || undefined, q: debounced || undefined, limit: PAGE, offset } });
      if (my !== reqId.current) return;
      const d = r.data || {};
      setItems((prev) => (offset ? [...prev, ...(d.items || [])] : (d.items || [])));
      setTotal(d.total || 0);
      if (Array.isArray(d.classes)) setClasses(d.classes);
    } catch (e) {
      if (my === reqId.current) setError(e?.response?.data?.error || `Could not load ${noun}.`);
    } finally {
      if (my === reqId.current) setLoading(false);
    }
  }

  useEffect(() => { load(0); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [schoolId, classId, debounced, refreshKey]);

  const allCount = classes.reduce((n, c) => n + (c.count || 0), 0);
  const withStudents = classes.filter((c) => c.count > 0);
  const pill = (active) => ({
    borderColor: active ? 'var(--flame, #d8431b)' : 'var(--line)',
    background: active ? 'rgba(216,67,27,0.08)' : '#fff',
    color: active ? 'var(--flame, #d8431b)' : 'var(--ink)',
  });

  if (!loading && !error && allCount === 0 && !debounced && !classId) {
    return <p className="text-sm" style={{ color: 'var(--muted)' }}>{empty || `No ${noun} yet.`}</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={center ? 'Search learners…' : 'Search students…'}
          className="border rounded-full px-3 py-1.5 text-sm outline-none bg-white" style={{ borderColor: 'var(--line)', flex: '1 1 200px', maxWidth: 320 }} />
        {!fixedClassId && withStudents.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setClassId('')} className="rounded-full border px-2.5 py-1 text-xs font-bold" style={pill(!classId)}>
              All <span style={{ opacity: 0.7 }}>{allCount}</span>
            </button>
            {withStudents.map((c) => (
              <button type="button" key={c.id} onClick={() => setClassId(c.id === classId ? '' : c.id)} className="rounded-full border px-2.5 py-1 text-xs font-bold" style={pill(classId === c.id)}>
                {c.name} <span style={{ opacity: 0.7 }}>{c.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      {!error && !loading && items.length === 0 && <p className="text-sm" style={{ color: 'var(--muted)' }}>No matches.</p>}

      {items.length > 0 && (
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
          {items.map((it) => (
            <a key={it.id} href={`/student/${it.id}`} className="flex items-center gap-2 rounded-xl border px-2.5 py-2 bg-white transition-colors hover:bg-black/5 min-w-0"
              style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}>
              <span className="flex-none grid place-items-center rounded-full text-xs font-black"
                style={{ width: 30, height: 30, background: 'rgba(31,45,61,0.06)' }}>{initials(it.fullName)}</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold truncate">{it.fullName}</span>
                {!classId && it.className && <span className="block text-xs truncate" style={{ color: 'var(--muted)' }}>{it.className}</span>}
              </span>
            </a>
          ))}
        </div>
      )}

      <div className="flex items-center gap-3 mt-3 text-xs" style={{ color: 'var(--muted)' }}>
        {items.length > 0 && <span>Showing {items.length} of {total}</span>}
        {loading && <span>Loading…</span>}
        {!loading && items.length < total && (
          <button type="button" onClick={() => load(items.length)} className="pill-btn text-xs">Show more</button>
        )}
      </div>
    </div>
  );
}

// Card wrapper matching the detail pages' RelatedList look.
export function StudentsCard({ id, title, count, schoolId, classId, center, onAdd, addLabel, empty }) {
  return (
    <div id={id} className="glass-card p-5 fade-up" style={{ borderRadius: 18, scrollMarginTop: 80 }}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="font-serif text-ink text-lg">{title} <span className="text-sm" style={{ color: 'var(--muted)' }}>({count || 0})</span></h3>
        {onAdd && <button onClick={onAdd} className="pill-btn text-xs">{addLabel}</button>}
      </div>
      <StudentBrowser schoolId={schoolId} classId={classId} center={center} refreshKey={count} empty={empty} />
    </div>
  );
}
