import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';

// Mark entry (SCHOOLS). Pick school → class grade → school year → semester,
// then a grid of students × the class's subjects. Each cell is a score on that
// subject's scale (percent / points number, or a letter). Pass/fail shows live.
// Teachers may only save subjects they're assigned to (server-enforced).

export default function MarkEntry() {
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [years, setYears] = useState([]);
  const [semesterId, setSemesterId] = useState('');
  const [roster, setRoster] = useState(null); // { subjects, students }
  const [vals, setVals] = useState({});        // `${studentId}:${csId}` -> string
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    api.get('/schools', { params: { perPage: 200 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items); if (items[0] && !schoolId) setSchoolId(items[0].id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setClasses([]); setClassId(''); setYears([]); setSemesterId('');
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`).then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setClasses([]));
    api.get('/school-years', { params: { schoolId } }).then((r) => setYears(r.data || [])).catch(() => setYears([]));
  }, [schoolId]);

  const semesters = useMemo(() => years.flatMap((y) => (y.semesters || []).map((s) => ({ ...s, yearName: y.name }))), [years]);

  useEffect(() => {
    if (classId && semesterId) loadRoster();
    else setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, semesterId]);

  async function loadRoster() {
    setLoading(true); setRoster(null);
    try {
      const { data } = await api.get('/marks/roster', { params: { classId, semesterId } });
      setRoster(data);
      const seed = {};
      for (const s of (data.students || [])) for (const m of s.marks) {
        seed[`${s.studentId}:${m.classSubjectId}`] = m.score != null ? String(m.score) : (m.letter || '');
      }
      setVals(seed);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
    } finally { setLoading(false); }
  }

  async function save() {
    const marks = [];
    for (const [k, v] of Object.entries(vals)) {
      if (v === '') continue;
      const [studentId, classSubjectId] = k.split(':');
      marks.push({ studentId, classSubjectId, score: v });
    }
    if (!marks.length) { toast.error('Enter at least one mark.'); return; }
    setSaving(true);
    try {
      const { data } = await api.post('/marks', { classId, semesterId, marks });
      toast.success(`Saved ${data.saved} mark${data.saved === 1 ? '' : 's'}`);
      loadRoster();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not save marks.');
    } finally { setSaving(false); }
  }

  const subjects = roster?.subjects || [];
  function passFor(eff, v) {
    if (v === '' || v == null) return null;
    if (eff.scaleType === 'letter') return null; // pass for letters resolved server-side
    const n = Number(v); if (Number.isNaN(n)) return null;
    const th = eff.passThreshold;
    return n >= th ? true : false;
  }

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Mark entry</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Pick a school, class grade, year and semester, then enter each student's mark per subject. Teachers can only enter subjects they teach.</p>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">School</span>
            <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              {schools.length === 0 && <option value="">No schools</option>}
              {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Class Grade</span>
            <select className={inp} style={st} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? 'Select…' : 'No classes'}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Semester</span>
            <select className={inp} style={st} value={semesterId} onChange={(e) => setSemesterId(e.target.value)} disabled={!semesters.length}>
              <option value="">{semesters.length ? 'Select…' : 'No semesters'}</option>
              {semesters.map((s) => <option key={s.id} value={s.id}>{s.yearName} · {s.name}</option>)}
            </select></label>
        </div>
        {schoolId && !semesters.length && <p className="text-sm" style={{ color: '#9a6a00' }}>No school years/semesters yet — add them in School Academics.</p>}
      </div>

      {loading && <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading…</div>}

      {roster && !loading && (
        <div className="glass-card p-4 fade-up" style={{ borderRadius: 20, overflowX: 'auto' }}>
          {subjects.length === 0 ? (
            <p className="text-sm" style={{ color: '#9a6a00' }}>This class has no subjects attached. Add them in School Academics → Subjects per Class Grade.</p>
          ) : roster.students.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No students in this class grade.</p>
          ) : (
            <>
              <table className="text-sm" style={{ borderCollapse: 'collapse', minWidth: 500 }}>
                <thead>
                  <tr>
                    <th className="text-left p-2" style={{ position: 'sticky', left: 0, background: '#fff', color: 'var(--muted)' }}>Student</th>
                    {subjects.map((su) => (
                      <th key={su.classSubjectId} className="p-2 text-center" style={{ color: 'var(--ink)', minWidth: 110 }}>
                        {su.name}
                        <span className="block text-xs font-normal" style={{ color: 'var(--muted)' }}>
                          {su.effective.scaleType === 'points' ? `/${su.effective.maxScore}` : su.effective.scaleType}
                          {su.effective.affectsPromotion ? ' · stopper' : ''}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {roster.students.map((s) => (
                    <tr key={s.studentId} style={{ borderTop: '1px solid var(--line)' }}>
                      <td className="p-2 font-bold" style={{ position: 'sticky', left: 0, background: '#fff', color: 'var(--ink)' }}>{s.fullName}</td>
                      {subjects.map((su) => {
                        const key = `${s.studentId}:${su.classSubjectId}`;
                        const v = vals[key] ?? '';
                        const pass = passFor(su.effective, v);
                        const isLetter = su.effective.scaleType === 'letter';
                        return (
                          <td key={su.classSubjectId} className="p-1 text-center">
                            {isLetter ? (
                              <input className={inp} style={{ ...st, width: 70, textAlign: 'center', borderColor: pass === false ? 'var(--danger)' : 'var(--line)' }}
                                placeholder="A–F" value={v} onChange={(e) => setVals((m) => ({ ...m, [key]: e.target.value.toUpperCase() }))} />
                            ) : (
                              <input type="number" min="0" step="0.5" className={inp}
                                style={{ ...st, width: 80, textAlign: 'center', borderColor: pass === false ? 'var(--danger)' : (pass === true ? 'var(--good, #1a7f4b)' : 'var(--line)') }}
                                value={v} onChange={(e) => setVals((m) => ({ ...m, [key]: e.target.value }))} />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="pt-3">
                <button disabled={saving} onClick={save} className="pill-btn pill-btn-primary" style={{ opacity: saving ? 0.6 : 1 }}>
                  {saving ? 'Saving…' : 'Save marks'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
