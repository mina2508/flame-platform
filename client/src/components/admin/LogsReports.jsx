import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import DateField from '../../components/DateField.jsx';
import Reports from './Reports.jsx';
import { FilterPill, SchoolPick } from './EntityList.jsx';

// Requirements §3: viewers (and scoped roles) can see logs (date + data) and
// reports. This tab holds both, as a simple toggle.
const FORM_LABELS = {
  morning_assembly: 'Morning Assembly', values: 'Values Session', formation: 'Formation',
  medical_awareness: 'Medical Awareness', medical_checkup: 'Medical Checkup', activity: 'Activity',
  classroom_visitation: 'Classroom Visitation', follow_up: 'Follow Up',
};

export default function LogsReports() {
  const [tab, setTab] = useState('logs');
  return (
    <div className="space-y-4">
      <div className="flex gap-2 no-print">
        {[['logs', '📋 Logs'], ['reports', '📊 Reports']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className="px-4 py-2 rounded-xl text-sm font-bold" style={{
            cursor: 'pointer', border: '1px solid var(--line)',
            background: tab === k ? 'linear-gradient(135deg, var(--flame), var(--flame-deep))' : 'transparent',
            color: tab === k ? '#fff' : 'var(--ink)',
          }}>{l}</button>
        ))}
      </div>
      {tab === 'logs' ? <LogsBrowser /> : <Reports />}
    </div>
  );
}

function LogsBrowser() {
  const [schools, setSchools] = useState([]);
  const [formType, setFormType] = useState('');
  const [schoolId, setSchoolId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(false);

  useEffect(() => { api.get('/schools', { params: { paged: 0, scoped: '1' } }).then((r) => setSchools(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => {}); }, []);
  useEffect(() => { load(); }, [page, perPage]);

  function load(pageNum = page) {
    setLoading(true);
    const params = { page: pageNum, perPage };
    if (formType) params.formType = formType;
    if (schoolId) params.schoolId = schoolId;
    if (from) params.from = from;
    if (to) params.to = to;
    api.get('/forms', { params, latest: 'logs-list' })
      .then((r) => setData(r.data || { items: [], total: 0 }))
      .catch(() => setData({ items: [], total: 0 }))
      .finally(() => setLoading(false));
  }
  function applyFilters() { setPage(1); load(1); }

  const schoolName = (id) => schools.find((s) => s.id === id)?.name || '';
  const totalPages = Math.max(1, Math.ceil(data.total / perPage));
  const start = data.total === 0 ? 0 : (page - 1) * perPage + 1;
  const end = Math.min(page * perPage, data.total);
  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
      <h3 className="font-serif text-ink text-lg mb-3">Logs</h3>
      {/* Row 1: what + where. Row 2: when. Pills size to their text, so they
          get their own wrapping row instead of a fixed grid cell. */}
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <select className={inp} style={{ ...st, minWidth: 200 }} value={formType} onChange={(e) => setFormType(e.target.value)}>
          <option value="">All form types</option>
          {Object.entries(FORM_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <SchoolPick icon="🏫" label="School" schools={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type to search…" allLabel="All schools" />
      </div>
      <div className="grid gap-3 mb-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 240px))' }}>
        <DateField value={from} onChange={setFrom} max={to || undefined} placeholder="From" />
        <DateField value={to} onChange={setTo} min={from || undefined} placeholder="To" />
      </div>
      <div className="flex items-center gap-3 mb-4">
        <button onClick={applyFilters} className="pill-btn pill-btn-primary text-sm">Apply filters</button>
        <select className={`${inp}`} style={st} value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }}>
          {[20, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
        </select>
      </div>

      {loading ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
      ) : !data.items.length ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No logs match these filters.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full" style={{ borderCollapse: 'collapse' }}>
              <thead><tr>
                {['Form', 'School', 'Class', 'Date', 'Detail'].map((h) => <th key={h} className="text-left px-2 py-1.5 text-xs font-bold" style={{ color: 'var(--muted)', borderBottom: '1px solid var(--line)' }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="px-2 py-1.5 text-sm" style={{ borderBottom: '1px solid var(--line)' }}>{FORM_LABELS[r.formType] || r.formType}</td>
                    <td className="px-2 py-1.5 text-sm" style={{ borderBottom: '1px solid var(--line)' }}>{schoolName(r.schoolId)}</td>
                    <td className="px-2 py-1.5 text-sm" style={{ borderBottom: '1px solid var(--line)' }}>{r.class?.name || '—'}</td>
                    <td className="px-2 py-1.5 text-sm" style={{ borderBottom: '1px solid var(--line)' }}>{String(r.sessionDate).slice(0, 10)}</td>
                    <td className="px-2 py-1.5 text-sm" style={{ borderBottom: '1px solid var(--line)' }}>
                      {r.value?.label || r.title || r.topic || (r.answers?.length ? `${r.answers.filter((a) => String(a.answer).toLowerCase() === 'yes').length}/${r.answers.length} yes` : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between mt-3">
            <span className="text-xs" style={{ color: 'var(--muted)' }}>Showing {start}–{end} of {data.total}</span>
            <div className="flex gap-1">
              <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="pill-btn text-sm" style={{ opacity: page <= 1 ? 0.4 : 1 }}>‹ Prev</button>
              <span className="px-3 py-2 text-sm">Page {page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage(page + 1)} className="pill-btn text-sm" style={{ opacity: page >= totalPages ? 0.4 : 1 }}>Next ›</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
