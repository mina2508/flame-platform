import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';

// CenterAttendance (platform-enhancements-v2 §5). Per-session attendance for an
// education-center class group. A group AND a session ordinal are REQUIRED
// before records can be entered (Req 5.1/5.2). Submitting creates and LOCKS the
// session; a conflicting (already-submitted) session is shown read-only
// (Req 5.4). A duplicate submit is rejected by the server with 409 (Req 5.3/5.5).

const STATUSES = ['present', 'absent', 'late', 'excused'];
const REASONS = ['sick', 'unknown', 'other'];
const todayISO = () => new Date().toISOString().slice(0, 10);

export default function CenterAttendance({ schoolId: scopedSchoolId = '' }) {
  const preScoped = !!scopedSchoolId;
  const [centers, setCenters] = useState([]);
  const [schoolId, setSchoolId] = useState(scopedSchoolId || '');
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [date, setDate] = useState(todayISO());
  const [session, setSession] = useState('1');
  const [roster, setRoster] = useState(null); // { locked, students, sessionNo }
  const [marks, setMarks] = useState({});       // studentId -> { status, reason, reasonText }
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    if (preScoped) { setSchoolId(scopedSchoolId); return; }
    api.get('/schools', { params: { kind: 'education_center', paged: 0 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setCenters(items); if (items[0]) setSchoolId(items[0].id);
    }).catch(() => {});
  }, [preScoped, scopedSchoolId]);

  useEffect(() => {
    setClasses([]); setClassId('');
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`).then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setClasses([]));
  }, [schoolId]);

  // A group AND a session are both required before the roster loads (Req 5.1/5.2).
  async function loadRoster() {
    if (!classId || !date || !session) { setRoster(null); return; }
    setLoading(true); setRoster(null);
    try {
      const { data } = await api.get('/attendance/roster', { params: { classId, date, session } });
      setRoster(data);
      const seed = {};
      for (const s of (data.students || [])) {
        seed[s.studentId] = { status: s.status || 'present', reason: s.reason || '', reasonText: s.reasonText || '' };
      }
      setMarks(seed);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the session roster.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { loadRoster(); /* eslint-disable-next-line */ }, [classId, date, session]);

  const locked = !!roster?.locked;

  async function submit() {
    if (!classId || !session) { toast.error('A class group and a session are required.'); return; }
    const records = (roster?.students || []).map((s) => {
      const m = marks[s.studentId] || { status: 'present' };
      return {
        studentId: s.studentId,
        status: m.status || 'present',
        reason: m.status !== 'present' ? (m.reason || null) : null,
        reasonText: m.reason === 'other' ? (m.reasonText || null) : null,
      };
    });
    setSaving(true);
    try {
      await api.post('/attendance/session', { classId, sessionDate: date, session: Number(session), records });
      toast.success('Session recorded and locked');
      loadRoster();
    } catch (e) {
      const s = e.response?.status;
      if (s === 409) toast.error('Attendance already submitted for this group and session.');
      else toast.error(e.response?.data?.error || 'Could not submit the session.');
      loadRoster();
    } finally {
      setSaving(false);
    }
  }

  function setMark(id, patch) {
    setMarks((m) => ({ ...m, [id]: { ...(m[id] || {}), ...patch } }));
  }

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Center attendance (per session)</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Pick a class group and session. Submitting locks the session; a submitted session is read-only.
          </p>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          {!preScoped && (
            <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Education Center</span>
              <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
                {centers.length === 0 && <option value="">No education centers</option>}
                {centers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
          )}
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Class Group *</span>
            <select className={inp} style={st} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? 'Select group…' : 'No groups'}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.timeSlot ? ` · ${c.timeSlot}` : ''}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Date</span>
            <input type="date" className={inp} style={st} max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Session *</span>
            <input type="number" min="1" step="1" className={inp} style={{ ...st, width: 90 }} value={session} onChange={(e) => setSession(e.target.value)} /></label>
        </div>
      </div>

      {loading && <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading…</div>}

      {roster && !loading && (
        <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 20 }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-serif text-ink text-lg">
              Session {roster.sessionNo} — {(roster.students || []).length} learners
            </h3>
            {locked && <span className="badge" style={{ background: 'rgba(31,45,61,0.1)', color: 'var(--ink)' }}>🔒 Submitted — read-only</span>}
          </div>

          {(roster.students || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No learners in this group.</p>
          ) : (
            <div className="space-y-2">
              {roster.students.map((s) => {
                const m = marks[s.studentId] || { status: 'present' };
                return (
                  <div key={s.studentId} className="flex items-center justify-between gap-2 p-3 rounded-xl flex-wrap" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <span className="text-sm font-bold text-ink flex-1 truncate">{s.fullName}</span>
                    <select className={inp} style={{ ...st, width: 120 }} value={m.status} disabled={locked}
                      onChange={(e) => setMark(s.studentId, { status: e.target.value })}>
                      {STATUSES.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                    {m.status !== 'present' && (
                      <select className={inp} style={{ ...st, width: 120 }} value={m.reason || ''} disabled={locked}
                        onChange={(e) => setMark(s.studentId, { reason: e.target.value })}>
                        <option value="">reason…</option>
                        {REASONS.map((x) => <option key={x} value={x}>{x}</option>)}
                      </select>
                    )}
                    {m.status !== 'present' && m.reason === 'other' && (
                      <input className={inp} style={{ ...st, width: 160 }} placeholder="details" value={m.reasonText || ''} disabled={locked}
                        onChange={(e) => setMark(s.studentId, { reasonText: e.target.value })} />
                    )}
                  </div>
                );
              })}
              {!locked && (
                <div className="pt-2">
                  <button disabled={saving} onClick={submit} className="pill-btn pill-btn-primary" style={{ opacity: saving ? 0.6 : 1 }}>
                    {saving ? 'Submitting…' : 'Submit & lock session'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
