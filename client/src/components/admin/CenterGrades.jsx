import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';

// Education Center — Monthly Grades.
// One holistic score per learner per month (NO subjects). Score is on the
// center's configurable scale (default /20); score >= pass mark is "gold",
// below is "red". Mirrors the center's Assessment Grades sheet.

const now = new Date();
const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

// `institutionType` comes from the Schools ⇄ Centers switch when used standalone
// (Requirement 3.3). Monthly grades are a center concept, so this screen
// defaults to 'education_center'; when the switch targets schools the `/schools`
// fetch follows suit so the institution list matches the selected kind.
//
// `schoolId` (optional) pre-scopes the screen to a single institution when it is
// hosted inside the InstitutionHub (Requirement 2.5). When supplied, the screen
// fixes on that institution and hides its own institution picker — the hub
// already fixes one institution of one kind.
export default function CenterGrades({ institutionType = 'education_center', schoolId: scopedSchoolId = '' }) {
  const isCenter = institutionType === 'education_center';
  const preScoped = !!scopedSchoolId;
  const [centers, setCenters] = useState([]);
  const [schoolId, setSchoolId] = useState(scopedSchoolId || '');
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [period, setPeriod] = useState(thisMonth);
  const [roster, setRoster] = useState(null); // { learners, scaleMax, passMark, average }
  const [scores, setScores] = useState({});   // studentId -> string
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false); // saved months open read-only until "Edit grades"

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // Pre-scoped inside the hub: lock onto the given institution and skip the
  // institution-list fetch that only feeds the (now hidden) picker.
  useEffect(() => {
    if (preScoped) { setSchoolId(scopedSchoolId); return; }
    // Target the kind set by the switch (defaults to education centers, the only
    // kind with monthly grades). Re-fetch whenever the switch flips (Req 3.3).
    api.get('/schools', { params: { kind: institutionType, paged: 0 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setCenters(items);
      if (items[0]) setSchoolId(items[0].id);
      else setSchoolId('');
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [institutionType, preScoped, scopedSchoolId]);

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
      // Nothing saved yet for this month → start in edit mode; otherwise show
      // the saved grades read-only until the user chooses to edit them.
      setEditing(!(data.learners || []).some((l) => l.score != null));
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
    } finally {
      setLoading(false);
    }
  }

  const scaleMax = roster?.scaleMax ?? 20;
  const passMark = roster?.passMark ?? 10;

  // A score must be between 0 and the course's grade max.
  const invalid = (v) => v !== '' && (Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > scaleMax);
  const badCount = Object.values(scores).filter(invalid).length;

  const liveAvg = useMemo(() => {
    const nums = Object.values(scores)
      .filter((v) => v !== '' && !invalid(v))
      .map((v) => Number(v));
    if (!nums.length) return null;
    return Math.round((nums.reduce((s, n) => s + n, 0) / nums.length) * 100) / 100;
  }, [scores]);

  async function save() {
    const grades = Object.entries(scores)
      .filter(([, v]) => v !== '')
      .map(([studentId, v]) => ({ studentId, score: Number(v) }));
    if (!grades.length) { toast.error('Enter at least one score.'); return; }
    if (badCount) { toast.error(`Scores must be between 0 and ${scaleMax}.`); return; }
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
          {!preScoped && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">{isCenter ? 'Education Center' : 'School'}</span>
              <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
                {centers.length === 0 && <option value="">{isCenter ? 'No education centers' : 'No schools'}</option>}
                {centers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          )}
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
                const bad = invalid(v);
                const isPass = v !== '' && !bad && n >= passMark;
                const isFail = v !== '' && !bad && n < passMark;
                return (
                  <div key={l.studentId} className="flex items-center justify-between gap-2 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <span className="text-sm font-bold text-ink flex-1 truncate">
                      {l.fullName}
                      {l.gender && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{l.gender}</span>}
                    </span>
                    {isPass && <span className="badge badge-good" style={{ background: '#caa63b', color: '#3a2d00' }}>Gold</span>}
                    {isFail && <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Red</span>}
                    {bad && <span className="text-xs font-bold" style={{ color: 'var(--danger)' }}>Max {scaleMax}</span>}
                    {!editing ? (
                      <span className="text-sm font-bold" style={{ minWidth: 110, textAlign: 'right', color: v === '' ? 'var(--muted)' : 'var(--ink)' }}>{v === '' ? 'Not graded' : `${v} / ${scaleMax}`}</span>
                    ) : (
                    <input
                      type="number" min="0" max={scaleMax} step="0.5"
                      className={inp} style={{ ...st, width: 110, ...(bad ? { borderColor: 'var(--danger)', background: '#fdecea' } : {}) }}
                      placeholder={`/ ${scaleMax}`}
                      value={v}
                      onChange={(e) => setScores((s) => ({ ...s, [l.studentId]: e.target.value }))}
                    />
                    )}
                  </div>
                );
              })}
              <div className="pt-2">
                {!editing ? (
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-sm font-bold" style={{ color: '#1a7f4b' }}>✓ Grades saved for this month</span>
                    <button onClick={() => setEditing(true)} className="pill-btn text-sm">✎ Edit grades</button>
                  </div>
                ) : (
                  <>
                    {badCount > 0 && <p className="text-xs mb-2" style={{ color: 'var(--danger)' }}>Scores must be between 0 and {scaleMax} — fix the red ones.</p>}
                    <div className="flex gap-2">
                      <button disabled={saving || badCount > 0} onClick={save} className="pill-btn pill-btn-primary" style={{ opacity: saving || badCount ? 0.5 : 1 }}>
                        {saving ? 'Saving…' : 'Save grades'}
                      </button>
                      {roster.learners.some((l) => l.score != null) && (
                        <button onClick={() => loadRoster()} className="pill-btn text-sm">Cancel</button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
