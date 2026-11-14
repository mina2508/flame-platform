import { useEffect, useMemo, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { toast } from '../Notify.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { can } from '../../lib/permissions.js';

// Servant attendance (FLAME Servants Management). Daily attendance for the
// FLAME Servants only (position='Servant') — the people added in the Servants
// list. Records to the team-attendance endpoint (one per person per date;
// duplicate → 409, existing row unchanged). The recording action is hidden
// when the role lacks the record permission.
const STATUSES = ['present', 'absent', 'excused'];
const today = () => new Date().toISOString().slice(0, 10);

export default function ServantAttendance() {
  const { user } = useAuth();
  const canRecord = can(user?.roles || [], 'markAttendance');

  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [date, setDate] = useState(today());
  const [servants, setServants] = useState([]);
  const [status, setStatus] = useState({});    // personId -> status
  const [note, setNote] = useState({});         // personId -> note
  const [existing, setExisting] = useState({}); // personId -> record for the date
  const [saving, setSaving] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    cachedGet('/countries').then((c) => setCountries(Array.isArray(c) ? c : [])).catch(() => setCountries([]));
  }, []);

  // Load ONLY servants (position='Servant'), optionally scoped to a country.
  async function loadServants() {
    const params = new URLSearchParams({ type: 'Servant', perPage: 500 });
    if (countryId) params.append('countryId', countryId);
    const { data } = await api.get('/people?' + params.toString());
    const items = Array.isArray(data) ? data : (data.items || []);
    setServants(items);
  }
  useEffect(() => { loadServants(); /* eslint-disable-next-line */ }, [countryId]);

  // Existing records for the chosen day so already-recorded servants show locked.
  useEffect(() => {
    if (!date) return;
    api.get('/team-attendance', { params: { from: date, to: date } }).then((r) => {
      const map = {};
      for (const rec of (r.data?.records || [])) map[rec.personId] = rec;
      setExisting(map);
    }).catch(() => setExisting({}));
  }, [date]);

  const pending = useMemo(() => servants.filter((p) => !existing[p.id]), [servants, existing]);

  async function save() {
    const records = pending
      .filter((p) => status[p.id])
      .map((p) => ({ personId: p.id, status: status[p.id], note: note[p.id] || null }));
    if (!records.length) { toast.error('Mark at least one servant.'); return; }
    setSaving(true);
    try {
      const { data } = await api.post('/team-attendance', { date, records });
      toast.success(`Recorded ${data.saved.length} servant${data.saved.length === 1 ? '' : 's'}`);
      const map = { ...existing };
      for (const s of data.saved) map[s.personId] = { id: s.id, personId: s.personId, attDate: date, status: status[s.personId] };
      setExisting(map);
      setStatus({}); setNote({});
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not record servant attendance.');
    } finally {
      setSaving(false);
    }
  }

  if (!canRecord) {
    return (
      <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>
        Your role can view servant attendance reports but not record attendance.
      </div>
    );
  }

  return (
    <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-serif text-ink text-lg">Take servant attendance</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            One record per servant per day. Already-recorded servants are locked for the day.
          </p>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Country</span>
            <select className={inp} style={st} value={countryId} onChange={(e) => setCountryId(e.target.value)}>
              <option value="">All countries</option>
              {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Date</span>
            <input type="date" className={inp} style={st} max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
      </div>

      {servants.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No servants found{countryId ? ' for this country' : ''}.</p>
      ) : (
        <div className="space-y-2">
          {servants.map((p) => {
            const rec = existing[p.id];
            return (
              <div key={p.id} className="flex items-center justify-between gap-2 p-3 rounded-xl flex-wrap" style={{ background: 'rgba(31,45,61,0.03)' }}>
                <span className="text-sm font-bold text-ink flex-1 truncate">🙏 {p.fullName}</span>
                {rec ? (
                  <span className="badge" style={{ background: 'rgba(31,45,61,0.08)', color: 'var(--ink)' }}>Recorded: {rec.status}</span>
                ) : (
                  <>
                    <select className={inp} style={{ ...st, width: 130 }} value={status[p.id] || ''} onChange={(e) => setStatus((s) => ({ ...s, [p.id]: e.target.value }))}>
                      <option value="">—</option>
                      {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <input className={inp} style={{ ...st, width: 160 }} placeholder="Note (optional)" value={note[p.id] || ''} onChange={(e) => setNote((n) => ({ ...n, [p.id]: e.target.value }))} />
                  </>
                )}
              </div>
            );
          })}
          <div className="pt-2">
            <button disabled={saving || pending.length === 0} onClick={save} className="pill-btn pill-btn-primary" style={{ opacity: saving || pending.length === 0 ? 0.6 : 1 }}>
              {saving ? 'Saving…' : 'Record attendance'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
