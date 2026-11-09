import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';

// Education Center — Monthly Grades.
// One holistic score per learner per month (NO subjects). Score is on the
// center's configurable scale (default /20); score >= pass mark is "gold",
// below is "red". Mirrors the center's Assessment Grades sheet.

const now = new Date();
const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

export default function CenterGrades() {
  const [centers, setCenters] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [period, setPeriod] = useState(thisMonth);
  const [roster, setRoster] = useState(null); // { learners, scaleMax, passMark, average }
  const [scores, setScores] = useState({});   // studentId -> string
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // Only education centers have monthly grades.
  useEffect(() => {
    api.get('/schools', { params: { kind: 'education_center', perPage: 200 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setCenters(items);
      if (items[0] && !schoolId) setSchoolId(items[0].id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setClasses([]); setClassId('');
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`)
      .then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setClasses([]));
  }, [schoolId]);

  useEffect(() => {
    if (classId && period) loadRoster();
    else setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, period]);

  async function loadRoster() {
    setLoading(true); setRoster(null);
    try {
      const { data } = await api.get('/grades/roster', { params: { classId, period } });
      setRoster(data);
      const seed = {};
      for (const l of (data.learners || [])) seed[l.studentId] = l.score != null ? String(l.score) : '';
      setScores(seed);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
    } finally {
      setLoading(false);
    }
  }

  const scaleMax = roster?.scaleMax ?? 20;
  const passMark = roster?.passMark ?? 10;

  const liveAvg = useMemo(() => {
    const vals = Object.values(scores).map((v) => Number(v)).filter((n) => !Number.isNaN(n) && v !== '');
    const nums = Object.entries(scores).filter(([, v]) => v !== '' && !Number.isNaN(Number(v))).map(([, v]) => Number(v));
    if (!nums.length) return null;
    return Math.round((nums.reduce((s, n) => s + n, 0) / nums.length) * 100) / 100;
  }, [scores]);

  async function save() {
    const grades = Object.entries(scores)
      .filter(([, v]) => v !== '')
      .map(([studentId, v]) => ({ studentId, score: Number(v) }));
    if (!grades.length) { toast.error('Enter at least one score.'); return; }
    setSaving(true);
    try {
      const { data } = await api.post('/grades', { classId, period, grades });
      toast.success(`Saved ${data.saved} grade${data.saved === 1 ? '' : 's'}`);
      loadRoster();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not save grades.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Monthly grades</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            One score per learner per month for a course. Scale is /{scaleMax}; {passMark} or above is a pass (gold), below is red.
          </p>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Education Center</span>
            <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              {centers.length === 0 && <option value="">No education centers</option>}
              {centers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Course / Level</span>
            <select className={inp} style={st} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? 'Select course…' : 'No courses'}</option>
              {classes.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}{cl.timeSlot ? ` · ${cl.timeSlot}` : ''}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Month</span>
            <input type="month" className={inp} style={st} value={period} onChange={(e) => setPeriod(e.target.value)} />
          </label>
        </div>
      </div>

      {loading && <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading…</div>}

      {roster && !loading && (
        <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 20 }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-serif text-ink text-lg">Learners ({roster.learners?.length || 0})</h3>
            <span className="text-sm" style={{ color: 'var(--muted)' }}>
              Class average: <strong>{liveAvg != null ? `${liveAvg} / ${scaleMax}` : '—'}</strong>
            </span>
          </div>
          {(roster.learners || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No learners in this course.</p>
          ) : (
            <div className="space-y-2">
              {roster.learners.map((l) => {
                const v = scores[l.studentId] ?? '';
                const n = Number(v);
                const isPass = v !== '' && !Number.isNaN(n) && n >= passMark;
                const isFail = v !== '' && !Number.isNaN(n) && n < passMark;
                return (
                  <div key={l.studentId} className="flex items-center justify-between gap-2 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <span className="text-sm font-bold text-ink flex-1 truncate">
                      {l.fullName}
                      {l.gender && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{l.gender}</span>}
                    </span>
                    {isPass && <span className="badge badge-good" style={{ background: '#caa63b', color: '#3a2d00' }}>Gold</span>}
                    {isFail && <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Red</span>}
                    <input
                      type="number" min="0" max={scaleMax} step="0.5"
                      className={inp} style={{ ...st, width: 110 }}
                      placeholder={`/ ${scaleMax}`}
                      value={v}
                      onChange={(e) => setScores((s) => ({ ...s, [l.studentId]: e.target.value }))}
                    />
                  </div>
                );
              })}
              <div className="pt-2">
                <button disabled={saving} onClick={save} className="pill-btn pill-btn-primary" style={{ opacity: saving ? 0.6 : 1 }}>
                  {saving ? 'Saving…' : 'Save grades'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
