import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';
import { FilterPill, SchoolPick } from './EntityList.jsx';
import { useAuth } from '../../lib/auth.jsx';

// Mark entry (SCHOOLS). Pick school → class grade → school year → semester,
// then a grid of students × the class's subjects. Each cell is a score on that
// subject's scale (percent / points number, or a letter). Pass/fail shows live.
// Teachers may only save subjects they're assigned to (server-enforced).

// `institutionType` comes from the Schools ⇄ Centers switch when used standalone
// (Requirement 3.3). Subject mark entry is a school concept, so this defaults to
// 'school'; the switch drives which institution kind the `/schools` fetch targets.
// `schoolId` prop = fixed to that school (inside My School): no school picker.
export default function MarkEntry({ institutionType = 'school', schoolId: fixedSchool = '' }) {
  const isCenter = institutionType === 'education_center';
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(fixedSchool || '');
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
    if (fixedSchool) { setSchoolId(fixedSchool); return; }
    // Target the kind set by the switch; re-fetch when it flips (Req 3.3).
    api.get('/schools', { params: { kind: institutionType, paged: 0, scoped: '1' } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items); if (items[0]) setSchoolId(items[0].id); else setSchoolId('');
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [institutionType]);

  useEffect(() => {
    setClasses([]); setClassId(''); setYears([]); setSemesterId('');
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`, { latest: 'grades-classes' }).then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setClasses([]));
    api.get('/school-years', { latest: 'grades-years', params: { schoolId } }).then((r) => setYears(r.data || [])).catch(() => setYears([]));
  }, [schoolId]);

  const semesters = useMemo(() => years.flatMap((y) => (y.semesters || []).map((s) => ({ ...s, yearName: y.name }))), [years]);
  // Default to the semester whose dates cover today.
  const today = new Date().toISOString().slice(0, 10);
  const semState = (s) => (s.finalizedAt ? 'finalized' : (!s.startDate || !s.endDate) ? 'undated' : today < s.startDate ? 'upcoming' : today > s.endDate ? 'ended' : 'current');
  useEffect(() => {
    if (semesterId || !semesters.length) return;
    const cur = semesters.find((s) => semState(s) === 'current');
    if (cur) setSemesterId(cur.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [semesters]);
  const curSem = semesters.find((s) => s.id === semesterId) || null;
  const semLocked = !!curSem?.finalizedAt;
  const { user } = useAuth();
  const isAdmin = (user?.roles || []).includes('admin');
  // Not started → nothing can be entered. Ended → only missing grades can be
  // added; entered ones are locked (admin can still correct).
  const notStarted = !!curSem && semState(curSem) === 'upcoming';
  const endedLock = !!curSem && semState(curSem) === 'ended' && !isAdmin;
  // Grades are entered by teachers (and admin/resident/priest). A principal
  // without a teaching role views them read-only.
  const canEnter = (user?.roles || []).some((r) => ['admin', 'resident', 'priest', 'teacher'].includes(r));
  const readOnly = semLocked || notStarted || !canEnter;
  // Values that were already saved when the roster loaded (locked after the end date).
  const [savedKeys, setSavedKeys] = useState(new Set());

  useEffect(() => {
    if (classId && semesterId) loadRoster();
    else setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, semesterId]);

  async function loadRoster() {
    setLoading(true); setRoster(null);
    try {
      const { data } = await api.get('/marks/roster', { params: { classId, semesterId }, latest: 'grades-roster' });
      setRoster(data);
      const seed = {};
      for (const s of (data.students || [])) for (const m of s.marks) {
        seed[`${s.studentId}:${m.classSubjectId}`] = m.score != null ? String(m.score) : (m.letter || '');
      }
      setVals(seed);
      setSavedKeys(new Set(Object.entries(seed).filter(([, v]) => v !== '').map(([k]) => k)));
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
    } finally { setLoading(false); }
  }

  async function save() {
    const compCsIds = new Set(subjects.filter((s) => (s.components || []).length).map((s) => s.classSubjectId));
    const marks = [];
    for (const [k, v] of Object.entries(vals)) {
      if (v === '') continue;
      const [studentId, classSubjectId] = k.split(':');
      if (compCsIds.has(classSubjectId)) continue; // component subjects saved via breakdown
      marks.push({ studentId, classSubjectId, score: v });
    }
    if (!marks.length) { toast.error('Enter at least one single-score mark (component subjects save in their breakdown).'); return; }
    setSaving(true);
    try {
      const { data } = await api.post('/marks', { classId, semesterId, marks });
      toast.success(`Saved ${data.saved} mark${data.saved === 1 ? '' : 's'}`);
      if (data.locked) toast.error(data.note || `${data.locked} entered grade(s) are locked.`);
      loadRoster();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not save marks.');
    } finally { setSaving(false); }
  }

  const subjects = roster?.subjects || [];
  const [breakdown, setBreakdown] = useState(null); // { student, subject }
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
{!fixedSchool && (<SchoolPick icon={isCenter ? '🎓' : '🏫'} label={isCenter ? 'Center' : 'School'} schools={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type to search…" emptyLabel={isCenter ? 'No education centers' : 'No schools'} />)}
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Class Grade</span>
            <select className={inp} style={st} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? 'Select…' : 'No classes'}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Semester</span>
            <select className={inp} style={st} value={semesterId} onChange={(e) => setSemesterId(e.target.value)} disabled={!semesters.length}>
              <option value="">{semesters.length ? 'Select…' : 'No semesters'}</option>
              {semesters.map((s) => <option key={s.id} value={s.id}>{s.yearName} · {s.name}{semState(s) === 'current' ? ' (current)' : semState(s) === 'finalized' ? ' 🔒' : ''}</option>)}
            </select></label>
        </div>
        {curSem && (
          <p className="text-xs mt-1" style={{ color: semLocked ? '#555' : 'var(--muted)' }}>
            {curSem.startDate ? `${curSem.name}: ${curSem.startDate} → ${curSem.endDate}` : `${curSem.name}: no dates set`}
            {semLocked ? ' · 🔒 Finalized — grades are read-only.' : semState(curSem) === 'current' ? ' · current semester' : ''}
          </p>
        )}
        {!canEnter && (
          <div className="rounded-lg px-3 py-2 text-sm" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3', color: 'var(--ink)' }}>
            👀 View only — grades are entered by each subject's teacher.
          </div>
        )}
        {curSem && notStarted && !semLocked && (
          <div className="rounded-lg px-3 py-2 text-sm" style={{ background: '#eef4fb', border: '1px solid #cfe0f3', color: '#1d5fa8' }}>
            {`🗓️ ${curSem.name} hasn't started yet — grades can be entered from ${curSem.startDate}.`}
          </div>
        )}
        {curSem && semState(curSem) === 'ended' && !semLocked && (
          <div className="rounded-lg px-3 py-2 text-sm" style={{ background: '#fff4e0', border: '1px solid #f3d29a', color: '#7a4a00' }}>
            {isAdmin
              ? `⏰ ${curSem.name} ended on ${curSem.endDate}. Teachers can only add missing grades now; as an admin you can still correct entered ones.`
              : `⏰ ${curSem.name} ended on ${curSem.endDate} — grades already entered are locked 🔒. You can still add the missing ones.`}
          </div>
        )}
        {schoolId && !semesters.length && <p className="text-sm" style={{ color: '#9a6a00' }}>No school years/semesters yet — add them in School Academics.</p>}
      </div>

      {loading && <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading…</div>}

      {roster && !loading && (
        <div className="glass-card p-4 fade-up" style={{ borderRadius: 20, maxWidth: '100%', minWidth: 0 }}>
          {subjects.length === 0 ? (
            <p className="text-sm" style={{ color: '#9a6a00' }}>This class has no subjects attached. Add them in School Academics → Subjects per Class Grade.</p>
          ) : roster.students.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No students in this class grade.</p>
          ) : (
            <>
              <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', maxWidth: '100%' }}>
              <table className="text-sm" style={{ borderCollapse: 'collapse', minWidth: 500 }}>
                <thead>
                  <tr>
                    <th className="text-left p-2" style={{ position: 'sticky', left: 0, background: '#fff', color: 'var(--muted)' }}>Student</th>
                    {subjects.map((su) => (
                      <th key={su.classSubjectId} className="p-2 text-center" style={{ color: 'var(--ink)', minWidth: 110 }}>
                        {su.name}
                        <span className="block text-xs font-normal" style={{ color: 'var(--muted)' }}>
                          {su.effective.scaleType === 'points' ? `/${su.effective.maxScore}` : su.effective.scaleType}
                          {su.effective.affectsPromotion ? ' · Required to pass' : ''}
                        </span>
                        {su.canEdit === false && canEnter && <span className="block text-xs font-normal" style={{ color: '#9a5a00' }}>👀 not your subject</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {roster.students.map((s) => (
                    <tr key={s.studentId} style={{ borderTop: '1px solid var(--line)' }}>
                      <td className="p-2 font-bold" style={{ position: 'sticky', left: 0, background: '#fff', color: 'var(--ink)' }}>{s.fullName}
                        {s.joinedDate && curSem?.startDate && s.joinedDate > curSem.startDate && <span className="block text-xs font-normal" style={{ color: '#9a5a00' }} title="Joined during this semester">{`joined ${s.joinedDate}`}</span>}
                      </td>
                      {subjects.map((su) => {
                        const key = `${s.studentId}:${su.classSubjectId}`;
                        const v = vals[key] ?? '';
                        const pass = passFor(su.effective, v);
                        const isLetter = su.effective.scaleType === 'letter';
                        const hasComps = (su.components || []).length > 0;
                        if (hasComps) {
                          // component subject: show computed pct (from cached Mark) + open breakdown
                          const mk = (s.marks || []).find((x) => x.classSubjectId === su.classSubjectId);
                          const parts = mk?.parts || [];
                          const done = parts.filter((p) => p.pct != null);
                          const pts = su.weightMode === 'points';
                          const full = parts.reduce((n, p) => n + p.weight, 0) || 100;
                          const earned = Math.round(done.reduce((n, p) => n + (p.pct / 100) * p.weight, 0) * 10) / 10;
                          const complete = parts.length > 0 && done.length === parts.length;
                          const tip = parts.map((p) => `${p.name}: ${p.pct == null ? 'not graded' : `${Math.round(p.pct)}% → ${Math.round((p.pct / 100) * p.weight * 10) / 10}/${p.weight}`}`).join('\n');
                          return (
                            <td key={su.classSubjectId} className="p-1 text-center">
                              <button onClick={() => setBreakdown({ student: s, subject: su })} className="pill-btn text-xs" style={{ padding: '4px 10px', lineHeight: 1.25 }} title={tip}>
                                {!done.length ? 'enter ▸' : (
                                  <span className="inline-flex flex-col items-center">
                                    <span>{complete ? (pts ? `${earned}/${full} pts` : `${mk?.pct ?? earned}%`) : `${earned}/${full} so far`} ▸</span>
                                    <span className="font-normal" style={{ fontSize: 10, color: complete ? '#1a7f4b' : '#9a5a00' }}>
                                      {complete ? '✓ all parts' : `${done.length} of ${parts.length} parts · ${done.map((p) => p.name).join(', ')}`}
                                    </span>
                                  </span>
                                )}
                              </button>
                            </td>
                          );
                        }
                        return (
                          <td key={su.classSubjectId} className="p-1 text-center">
                            {isLetter ? (
                              <input className={inp} disabled={readOnly || su.canEdit === false || (endedLock && savedKeys.has(key))} title={su.canEdit === false ? 'Only the subject teacher enters this grade' : endedLock && savedKeys.has(key) ? 'Locked — the semester has ended' : undefined} style={{ ...st, width: 70, textAlign: 'center', borderColor: pass === false ? 'var(--danger)' : 'var(--line)' }}
                                placeholder="A–F" value={v} onChange={(e) => setVals((m) => ({ ...m, [key]: e.target.value.toUpperCase() }))} />
                            ) : (
                              <input type="number" min="0" step="0.5" className={inp} disabled={readOnly || su.canEdit === false || (endedLock && savedKeys.has(key))} title={su.canEdit === false ? 'Only the subject teacher enters this grade' : endedLock && savedKeys.has(key) ? 'Locked — the semester has ended' : undefined}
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
              </div>
              <div className="pt-3">
                <button disabled={saving || readOnly} onClick={save} className="pill-btn pill-btn-primary" style={{ opacity: saving || readOnly ? 0.6 : 1 }}>
                  {saving ? 'Saving…' : 'Save single-score marks'}
                </button>
                <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>Subjects with components (the ▸ cells) save inside their breakdown.</span>
              </div>
            </>
          )}
        </div>
      )}

      {breakdown && (
        <BreakdownModal
          student={breakdown.student}
          subject={breakdown.subject}
          semesterId={semesterId}
          locked={readOnly || breakdown.subject.canEdit === false}
          lockedReason={semLocked ? '🔒 Semester finalized — read-only.' : (!canEnter || breakdown.subject.canEdit === false) ? '👀 View only — grades are entered by the subject teacher.' : notStarted ? `🗓️ ${curSem?.name} hasn't started yet — grades can be entered from ${curSem?.startDate}.` : null}
          endedLock={endedLock}
          onClose={() => { setBreakdown(null); loadRoster(); }}
        />
      )}
    </div>
  );
}

// Per-student per-subject component breakdown: list each component, its entries,
// and add/edit entries. The subject % is recomputed server-side on each change.
function BreakdownModal({ student, subject, semesterId, onClose, locked = false, lockedReason = null, endedLock = false }) {
  const [data, setData] = useState({}); // componentId -> { students:[...] } roster for THIS student
  const [adding, setAdding] = useState({}); // componentId -> { label, score }
  const inp = 'px-2 py-1.5 rounded-lg border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const comps = subject.components || [];

  async function loadComp(componentId) {
    try {
      const { data } = await api.get('/component-marks/roster', { params: { componentId, semesterId }, latest: 'grades-comp-roster' });
      const row = (data.students || []).find((x) => x.studentId === student.studentId);
      setData((m) => ({ ...m, [componentId]: { component: data.component, items: row?.items || [], computedPct: row?.computedPct } }));
    } catch { /* ignore */ }
  }
  useEffect(() => { comps.forEach((c) => loadComp(c.id)); /* eslint-disable-next-line */ }, []);
  const [att, setAtt] = useState(undefined);
  useEffect(() => {
    api.get('/attendance/student-brief', { params: { studentId: student.studentId, semesterId, subject: subject.name } })
      .then((r) => setAtt(r.data)).catch(() => setAtt(null));
  }, [student.studentId, semesterId, subject.name]);

  async function addEntry(componentId) {
    const a = adding[componentId] || {};
    if (a.score === '' || a.score == null) { toast.error('Enter a score.'); return; }
    const comp = comps.find((x) => x.id === componentId);
    const max = Number(comp?.maxScore) || 100;
    if (Number(a.score) < 0 || Number(a.score) > max) { toast.error(`Score must be between 0 and ${max}.`); return; }
    try {
      await api.post('/component-marks', { componentId, studentId: student.studentId, semesterId, label: a.label || null, score: a.score });
      setAdding((m) => ({ ...m, [componentId]: { label: '', score: '' } }));
      loadComp(componentId);
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not add.'); }
  }
  async function removeEntry(componentId, id) { await api.delete(`/component-marks/${id}`); loadComp(componentId); }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} className="glass-card p-5" style={{ borderRadius: 20, background: '#fff', maxWidth: 640, width: '100%', maxHeight: '88vh', overflowY: 'auto' }}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-serif text-ink text-lg">{student.fullName} · {subject.name}{student.joinedDate && <span className="block text-xs font-sans" style={{ color: 'var(--muted)' }}>{`Joined ${student.joinedDate}`}</span>}</h3>
          <button onClick={onClose} className="pill-btn text-sm">Done</button>
        </div>
        <AttendanceBrief att={att} />
        {comps.length === 0 && <p className="text-sm" style={{ color: 'var(--muted)' }}>No components defined for this subject.</p>}
        {comps.length > 0 && (() => {
          const pts = subject.weightMode === 'points';
          const totalW = comps.reduce((n, x) => n + Number(x.weight || 0), 0);
          const done = comps.filter((x) => data[x.id]?.computedPct != null);
          const doneW = done.reduce((n, x) => n + Number(x.weight || 0), 0);
          const sofar = doneW ? done.reduce((n, x) => n + data[x.id].computedPct * Number(x.weight || 0), 0) / doneW : null;
          const full = totalW || 100;
          const earned = Math.round(done.reduce((n, x) => n + (data[x.id].computedPct / 100) * Number(x.weight || 0), 0) * 10) / 10;
          const complete = done.length === comps.length;
          return (
            <div className="rounded-xl px-3 py-2 mb-3 text-xs grid gap-1" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3' }}>
              <span><strong>Full grade:</strong> {pts ? `${totalW} points` : '100%'} = {comps.map((x) => `${x.name} ${pts ? `${x.weight} pts` : `${x.weight}%`}`).join(' + ')}</span>
              {!done.length ? <span><strong>Nothing graded yet.</strong></span> : complete ? (
                <span><strong>{`Final subject score: ${pts ? `${earned} / ${full} points` : `${Math.round(sofar)}%`}`}</strong>{` — all ${comps.length} parts graded.`}</span>
              ) : (
                <span>
                  <strong>{`Earned so far: ${earned} of ${full}`}</strong>
                  {` — ${done.length} of ${comps.length} parts graded (${done.map((x) => x.name).join(', ')}); ${Math.round((full - doneW) * 10) / 10} still to grade (${comps.filter((x) => !done.includes(x)).map((x) => x.name).join(', ')}).`}
                  <span className="block" style={{ color: 'var(--muted)' }}>{`On the graded parts only, the student is at ${Math.round(sofar)}%.`}</span>
                </span>
              )}
            </div>
          );
        })()}
        {comps.map((c) => {
          const d = data[c.id];
          const a = adding[c.id] || { label: '', score: '' };
          return (
            <div key={c.id} className="rounded-xl border p-3 mb-2" style={{ borderColor: 'var(--line)' }}>
              <div className="flex items-center justify-between">
                <strong className="text-sm text-ink">{c.name}</strong>
                <span className="text-xs text-right" style={{ color: 'var(--muted)' }}>
                  <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>{subject.weightMode === 'points' ? `${c.weight} pts` : `${c.weight}% of subject`}</span>{' '}
                  {c.entryMode === 'single' ? <>out of <strong className="text-ink">{c.maxScore ?? 100}</strong></> : <>each entry out of <strong className="text-ink">{c.maxScore ?? 100}</strong> · {c.entryMode === 'best' ? `best ${c.bestN}` : c.entryMode === 'latest' ? 'latest entry' : 'average of entries'}</>}
                  {d?.computedPct != null && <> · <strong style={{ color: '#1a7f4b' }}>{Math.round(d.computedPct)}%</strong></>}
                </span>
              </div>
              {c.entryMode === 'single' ? (
                <SingleValue c={c} items={d?.items || []} locked={locked} lockedReason={lockedReason} endedLock={endedLock} a={a}
                  setA={(v) => setAdding((m) => ({ ...m, [c.id]: v }))}
                  onSave={() => addEntry(c.id)} onClear={(id) => removeEntry(c.id, id)} inp={inp} st={st} />
              ) : (<>
              <div className="grid gap-1 mt-2">
                {(d?.items || []).map((it, idx) => (
                  <div key={it.id} className="flex items-center gap-2 text-xs">
                    <span className="font-bold" style={{ minWidth: 64 }}>#{idx + 1} · {it.score}/{c.maxScore ?? 100}</span>
                    <span className="flex-1 truncate" style={{ color: 'var(--muted)', fontStyle: it.label ? 'italic' : 'normal' }}>{it.label ? `💬 ${it.label}` : ''}</span>
                    {!locked && !endedLock && <button aria-label="Remove" onClick={() => removeEntry(c.id, it.id)} style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 900 }}>✕</button>}
                  </div>
                ))}
                {(d?.items || []).length === 0 && <span className="text-xs" style={{ color: 'var(--muted)' }}>No entries yet.</span>}
              </div>
              {locked ? <p className="text-xs mt-2" style={{ color: '#555' }}>{lockedReason || '🔒 Semester finalized — read-only.'}</p>
                : (endedLock && (d?.items || []).length) ? <p className="text-xs mt-2" style={{ color: '#7a4a00' }}>🔒 Semester ended — entered grades are locked.</p> : (
              <div className="flex items-end gap-2 mt-2 flex-wrap">
                <input type="number" min="0" max={c.maxScore ?? 100} className={inp} style={{ ...st, width: 100 }} placeholder={`out of ${c.maxScore ?? 100}`} value={a.score} onChange={(e) => setAdding((m) => ({ ...m, [c.id]: { ...a, score: e.target.value } }))} />
                <input className={inp} style={{ ...st, flex: 1, minWidth: 140 }} placeholder="Comment (optional)" maxLength={300} value={a.label} onChange={(e) => setAdding((m) => ({ ...m, [c.id]: { ...a, label: e.target.value } }))} />
                <button onClick={() => addEntry(c.id)} className="pill-btn pill-btn-primary text-xs">+ Add entry</button>
              </div>
              )}
              </>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}


// A one-value component: shows the saved grade with Edit / ✕, or the input to enter it.
function SingleValue({ c, items, locked, lockedReason, endedLock, a, setA, onSave, onClear, inp, st }) {
  const [editing, setEditing] = useState(false);
  const cur = items[items.length - 1] || null;
  const max = c.maxScore ?? 100;
  if (cur && !editing) {
    return (
      <div className="flex items-center gap-2 mt-2 text-sm flex-wrap">
        <strong>{`${cur.score}/${max}`}</strong>
        {cur.label && <span className="text-xs" style={{ color: 'var(--muted)', fontStyle: 'italic' }}>💬 {cur.label}</span>}
        {items.length > 1 && <span className="text-xs" style={{ color: '#9a5a00' }}>{`(${items.length} older entries — only this last one counts; saving replaces them)`}</span>}
        {(locked || endedLock) ? <span className="text-xs ml-auto" style={{ color: '#555' }}>{endedLock && !locked ? '🔒 locked — semester ended' : '🔒 read-only'}</span> : (
          <span className="ml-auto flex gap-1.5">
            <button onClick={() => { setA({ score: cur.score ?? '', label: cur.label || '' }); setEditing(true); }} className="pill-btn text-xs">✎ Edit</button>
            <button aria-label="Clear this grade" onClick={() => onClear(cur.id)} title="Clear this grade" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 900 }}>✕</button>
          </span>
        )}
      </div>
    );
  }
  if (locked) return <p className="text-xs mt-2" style={{ color: '#555' }}>{lockedReason || '🔒 Semester finalized — read-only. No grade entered.'}</p>;
  return (
    <div className="flex items-end gap-2 mt-2 flex-wrap">
      <input type="number" min="0" max={max} className={inp} style={{ ...st, width: 100 }} placeholder={`out of ${max}`} value={a.score} onChange={(e) => setA({ ...a, score: e.target.value })} />
      <input className={inp} style={{ ...st, flex: 1, minWidth: 140 }} placeholder="Comment (optional)" maxLength={300} value={a.label} onChange={(e) => setA({ ...a, label: e.target.value })} />
      <button onClick={async () => { await onSave(); setEditing(false); }} className="pill-btn pill-btn-primary text-xs">Save grade</button>
      {editing && <button onClick={() => setEditing(false)} className="pill-btn text-xs">Cancel</button>}
    </div>
  );
}

// Attendance brief shown while grading: overall + this subject, recent misses.
function AttendanceBrief({ att }) {
  if (att === undefined) return <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>Loading attendance…</p>;
  if (!att || !att.overall) {
    return <p className="text-xs mb-3 rounded-xl px-3 py-2" style={{ background: '#faf7f3', border: '1px solid var(--line)', color: 'var(--muted)' }}>🧮 No attendance recorded{att?.semesterName ? ` this ${att.semesterName}` : ''} yet.</p>;
  }
  const o = att.overall;
  const color = o.rate >= 90 ? '#1a7f4b' : o.rate >= 75 ? '#9a5a00' : '#b4231e';
  const bg = o.rate >= 90 ? '#e8f4ec' : o.rate >= 75 ? '#fff3e0' : '#fdeee6';
  const sub = att.subject && att.subject.total ? att.subject : null;
  const DAY = (d) => { try { return new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }); } catch { return d; } };
  return (
    <div className="rounded-xl px-3 py-2 mb-3 text-xs" style={{ background: bg, border: `1px solid ${color}33` }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong style={{ color }}>🧮 Attendance {o.rate}%</strong>
        <span>{o.present} present · {o.absent} absent · {o.late} late · {o.excused} excused <span style={{ color: 'var(--muted)' }}>(of {o.total}{att.semesterName ? `, ${att.semesterName}` : ''})</span></span>
        {sub && <span><strong>{sub.name}:</strong> {sub.rate}% · {sub.absent} absent of {sub.total}</span>}
      </div>
      {(att.recent || []).length > 0 && (
        <div className="mt-1" style={{ color: 'var(--muted)' }}>
          Recent: {att.recent.map((r, i) => (
            <span key={i}>{i ? ' · ' : ''}{DAY(r.date)}{r.period ? ` P${r.period}` : ''} {r.status}{r.reasonText || r.reason ? ` (${r.reasonText || r.reason})` : ''}</span>
          ))}
        </div>
      )}
    </div>
  );
}
