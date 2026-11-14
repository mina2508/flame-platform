import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { canRecordTeamAttendance } from '../../lib/permissions.js';

// Team Member attendance (platform-enhancements-v2 §20). Daily recording of
// team-member attendance keyed on (personId, date). One submission per member
// per date; corrections go through the PUT workflow server-side. The record
// action is hidden entirely when the current role lacks the record permission
// (Req 20.5); viewing the range list is always available to permitted roles.

const TEAM_STATUSES = ['present', 'absent', 'excused'];
const today = () => new Date().toISOString().slice(0, 10);

// `view` selects which part of the FLAME Servants screen to render:
//   'record'  → the daily take-attendance panel only
//   'report'  → the date-range report only
//   'both'    → both (default)
export default function TeamAttendance({ view = 'both' }) {
  const { user } = useAuth();
  const roles = user?.roles || [];
  // role-based-views Req 9: only show the record action for an admin or a team
  // member carrying the Coordinator flag (user.coordinator).
  const canRecord = canRecordTeamAttendance(roles, user);
  const showRecord = view === 'record' || view === 'both';
  const showReport = view === 'report' || view === 'both';

  const [date, setDate] = useState(today());
  const [people, setPeople] = useState([]);       // servants (position = 'Servant')
  const [status, setStatus] = useState({});        // personId -> status
  const [note, setNote] = useState({});            // personId -> note
  const [existing, setExisting] = useState({});     // personId -> record (already recorded for the date)
  const [saving, setSaving] = useState(false);

  // Range list (Reports area view).
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [rows, setRows] = useState([]);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // FLAME Servants only: this area tracks attendance for the Servant people
  // added in the People tab (position = 'Servant'). Fetch servants directly so
  // the list never includes other staff.
  useEffect(() => {
    api.get('/people', { params: { type: 'Servant', perPage: 500 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setPeople(items);
    }).catch(() => setPeople([]));
  }, []);

  // When the date changes, load any existing records for that day so already-
  // recorded members show as locked (correction is a separate workflow).
  useEffect(() => {
    if (!date) return;
    api.get('/team-attendance', { params: { from: date, to: date } }).then((r) => {
      const map = {};
      for (const rec of (r.data?.records || [])) map[rec.personId] = rec;
      setExisting(map);
    }).catch(() => setExisting({}));
  }, [date]);

  async function loadRange() {
    try {
      const { data } = await api.get('/team-attendance', { params: { from, to } });
      setRows(data.records || []);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load team attendance.');
    }
  }
  useEffect(() => { loadRange(); /* eslint-disable-next-line */ }, []);

  const pending = useMemo(
    () => people.filter((p) => !existing[p.id]),
    [people, existing],
  );

  async function save() {
    const records = pending
      .filter((p) => status[p.id])
      .map((p) => ({ personId: p.id, status: status[p.id], note: note[p.id] || null }));
    if (!records.length) { toast.error('Mark at least one team member.'); return; }
    setSaving(true);
    try {
      const { data } = await api.post('/team-attendance', { date, records });
      toast.success(`Recorded ${data.saved.length} member${data.saved.length === 1 ? '' : 's'}`);
      // Refresh the day's existing map + the range list without a full reload.
      const map = { ...existing };
      for (const s of data.saved) map[s.personId] = { id: s.id, personId: s.personId, attDate: date, status: status[s.personId] };
      setExisting(map);
      setStatus({}); setNote({});
      loadRange();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not record team attendance.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Daily recording — hidden entirely when the role can't record (Req 20.5). */}
      {showRecord && canRecord && (
        <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="font-serif text-ink text-lg">Record servant attendance</h3>
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                One record per servant per day. Already-recorded servants are locked for the day.
              </p>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">Date</span>
              <input type="date" className={inp} style={st} max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>

          {people.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No servants found. Add them in the People tab (position = Servant).</p>
          ) : (
            <div className="space-y-2">
              {people.map((p) => {
                const rec = existing[p.id];
                return (
                  <div key={p.id} className="flex items-center justify-between gap-2 p-3 rounded-xl flex-wrap" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <span className="text-sm font-bold text-ink flex-1 truncate">
                      {p.fullName}
                      <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{p.position}</span>
                    </span>
                    {rec ? (
                      <span className="badge" style={{ background: 'rgba(31,45,61,0.08)', color: 'var(--ink)' }}>
                        Recorded: {rec.status}
                      </span>
                    ) : (
                      <>
                        <select
                          className={inp} style={{ ...st, width: 130 }}
                          value={status[p.id] || ''}
                          onChange={(e) => setStatus((s) => ({ ...s, [p.id]: e.target.value }))}
                        >
                          <option value="">—</option>
                          {TEAM_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                        <input
                          className={inp} style={{ ...st, width: 160 }}
                          placeholder="Note (optional)"
                          value={note[p.id] || ''}
                          onChange={(e) => setNote((n) => ({ ...n, [p.id]: e.target.value }))}
                        />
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
      )}

      {/* Range report — available to viewers. */}
      {showReport && (
      <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 20 }}>
        <div className="flex items-end gap-3 flex-wrap">
          <h3 className="font-serif text-ink text-lg flex-1">Servant attendance report</h3>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">From</span>
            <input type="date" className={inp} style={st} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">To</span>
            <input type="date" className={inp} style={st} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button onClick={loadRange} className="pill-btn">Apply</button>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No team attendance in this range.</p>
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
      )}
    </div>
  );
}

const cell = { padding: '8px 10px', fontSize: '0.88rem', color: 'var(--ink)', borderTop: '1px solid var(--line)' };
