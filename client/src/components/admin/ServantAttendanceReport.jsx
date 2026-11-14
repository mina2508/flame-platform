import { useEffect, useMemo, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { toast } from '../Notify.jsx';

// Servant attendance report (FLAME Servants Management). A date-range report of
// attendance for the FLAME Servants only (position='Servant'). Records come
// from the shared team-attendance store; this view restricts them to the
// servant people set (optionally scoped to a country) so it never mixes in
// other team members.
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };
const today = () => new Date().toISOString().slice(0, 10);

export default function ServantAttendanceReport() {
  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [servantIds, setServantIds] = useState(new Set());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    cachedGet('/countries').then((c) => setCountries(Array.isArray(c) ? c : [])).catch(() => setCountries([]));
  }, []);

  // Load the servant id set (scoped to country) so we can keep only their rows.
  async function loadServants() {
    const params = new URLSearchParams({ type: 'Servant', perPage: 500 });
    if (countryId) params.append('countryId', countryId);
    const { data } = await api.get('/people?' + params.toString());
    const items = Array.isArray(data) ? data : (data.items || []);
    return new Set(items.map((p) => p.id));
  }

  async function run() {
    setLoading(true);
    try {
      const ids = await loadServants();
      setServantIds(ids);
      const { data } = await api.get('/team-attendance', { params: { from, to } });
      // Keep only servant rows (the team store may also hold other members).
      setRows((data.records || []).filter((r) => ids.has(r.personId)));
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load servant attendance.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { run(); /* eslint-disable-next-line */ }, []);

  const summary = useMemo(() => {
    const s = { present: 0, absent: 0, excused: 0 };
    for (const r of rows) if (s[r.status] != null) s[r.status]++;
    const denom = s.present + s.absent; // excused excluded from the rate
    const rate = denom > 0 ? Math.round((s.present / denom) * 1000) / 10 : null;
    return { ...s, rate };
  }, [rows]);

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg">Servant attendance report</h3>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Country</span>
            <select className={inp} style={st} value={countryId} onChange={(e) => setCountryId(e.target.value)}>
              <option value="">All countries</option>
              {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">From</span>
            <input type="date" className={inp} style={st} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">To</span>
            <input type="date" className={inp} style={st} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button onClick={run} className="pill-btn pill-btn-primary text-sm">Generate</button>
        </div>
      </div>

      <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
        <div className="flex items-center gap-6 flex-wrap">
          <div>
            <div className="text-xs font-bold" style={{ color: 'var(--muted)' }}>Attendance rate</div>
            <div className="font-serif" style={{ fontSize: 'clamp(1.8rem, 5vw, 2.6rem)', color: 'var(--flame)', lineHeight: 1 }}>
              {summary.rate != null ? `${summary.rate}%` : '—'}
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            <span className="badge" style={{ background: 'var(--good, #1a7f4b)', color: '#fff' }}>Present {summary.present}</span>
            <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Absent {summary.absent}</span>
            <span className="badge" style={{ background: 'var(--sky)', color: '#fff' }}>Excused {summary.excused}</span>
          </div>
        </div>
      </div>

      <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
        {loading ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No servant attendance in this range.</p>
        ) : (
          <div className="overflow-x-auto">
            <table style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead>
                <tr>
                  {['Date', 'Servant', 'Status', 'Note', 'Corrected'].map((h) => (
                    <th key={h} style={{ textAlign: 'left', padding: '8px 10px', fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--muted)', borderBottom: '1px solid var(--line)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={cell}>{r.attDate}</td>
                    <td style={cell}>{r.personName || r.personId}</td>
                    <td style={cell}>{r.status}</td>
                    <td style={cell}>{r.note || '—'}</td>
                    <td style={cell}>{r.correctedAt ? '✓' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const cell = { padding: '8px 10px', fontSize: '0.88rem', color: 'var(--ink)', borderTop: '1px solid var(--line)' };
