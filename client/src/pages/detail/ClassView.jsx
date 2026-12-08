import { useState } from 'react';
import { api, fileUrl, emitDataChanged } from '../../api/client.js';
import { toast } from '../../components/Notify.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';
import { Rows, EntityLink, RelatedList } from './DetailShared.jsx';
import { StudentsCard } from '../../components/ui/StudentBrowser.jsx';

// Class / course detail: summary, students, subjects, timetable and grades
// tables. Table-heavy, so it is code-split into its own chunk and loaded on
// demand under the DetailPage <Suspense> boundary.
export default function ClassView({ d: initial }) {
  // Hold the class detail locally so an inline add-student refreshes this card
  // in place (no full page reload). Seed from the prop, then re-fetch the
  // class payload whenever a data-changed event fires (e.g. a student is added
  // from the card below). DetailPage owns the route-level fetch; this keeps the
  // sub-view self-refreshing without needing a reload prop from the parent.
  const [d, setD] = useState(initial);
  const reload = () => {
    if (!d?.id) return;
    api.get(`/details/class/${d.id}`)
      .then((r) => setD(r.data))
      .catch(() => { /* keep current view on a transient refresh failure */ });
  };
  useListRefresh(reload);

  const [adding, setAdding] = useState(false);
  const scaleText = (s) => s.scaleType === 'points' ? `/${s.maxScore}` : (s.scaleType === 'letter' ? 'letter' : 'percent');
  // Group grades by student for a compact summary table.
  const gradesByStudent = {};
  for (const g of (d.grades || [])) {
    (gradesByStudent[g.studentName] ||= []).push(g);
  }
  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{d.isCenter ? 'Course' : 'Level'}</p>
        <h1 className="font-serif text-ink text-2xl mb-3">
          {d.name}
          {d.level?.label && <span className="badge text-sm ml-2" style={{ background: 'rgba(240,74,24,0.12)', color: 'var(--flame-deep)' }}>{d.level.label}</span>}
        </h1>
        {d.isCenter && (!(d.teachers || []).length || !(d.curricula || []).length) && (
          <div className="mb-3 rounded-xl px-3 py-2 text-sm flex items-center justify-between gap-2 flex-wrap" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784' }}>
            <span>⚠ {[!(d.teachers || []).length && 'No teacher assigned', !(d.curricula || []).length && 'not linked to a curriculum'].filter(Boolean).join(' · ').replace(/^n/, 'N')}</span>
            {d.canManage && <a href="/admin?tab=centercourses" className="font-bold" style={{ color: '#9a5a00' }}>Fix in Courses →</a>}
          </div>
        )}
        <Rows rows={d.isCenter ? [
          ['Center', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
          ['Country', d.country ? <EntityLink to={`/country/${d.country.id}`} label={d.country.name} /> : null],
          ['Teachers', (d.teachers || []).length
            ? <span className="flex flex-wrap gap-x-3">{d.teachers.map((t) => <EntityLink key={t.id} to={`/person/${t.id}`} label={t.fullName} />)}</span>
            : <span style={{ color: '#9a5a00', fontWeight: 700 }}>⚠ Not assigned</span>],
          ['Curricula', (d.curricula || []).length
            ? <span className="flex flex-wrap gap-x-3">{d.curricula.map((cu) => (cu.fileUrl
                ? <a key={cu.id} href={cu.fileUrl.startsWith('http') ? cu.fileUrl : fileUrl(cu.fileUrl)} target="_blank" rel="noreferrer" style={{ color: 'var(--sky)', fontWeight: 700 }}>{cu.title}</a>
                : <span key={cu.id}>{cu.title}</span>))}</span>
            : <span style={{ color: '#9a5a00', fontWeight: 700 }}>⚠ Not linked</span>],
          ['Grade scale', `Out of ${d.gradeScaleMax ?? 20} · pass ${d.gradePassMark ?? 10}`],
          ['Learners', d.counts?.students],
        ] : [
          ['Level', d.level?.label || d.stage || '—'],
          ['School', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
          ['Country', d.country ? <EntityLink to={`/country/${d.country.id}`} label={d.country.name} /> : null],
          ['Teacher', d.teacher ? <EntityLink to={`/person/${d.teacher.id}`} label={d.teacher.fullName} /> : null],
          ['Students', d.counts?.students],
          ['Subjects', d.counts?.subjects],
        ]} />
      </div>

      {/* Inline add-student is scoped to THIS class: the card opens the modal
          (classId pre-filled) and refreshes in place on success. Falls back to
          the people admin link when the user can't manage this institution. */}
      {d.canListStudents !== false && d.school?.id && (
        <StudentsCard title={d.isCenter ? '🎒 Learners' : '🎒 Students'} count={d.counts?.students} schoolId={d.school.id} classId={d.id} center={d.isCenter}
          onAdd={d.canManage ? () => setAdding(true) : null}
          addLabel={d.isCenter ? '+ Add learner' : '+ Add student'} empty={d.isCenter ? 'No learners in this course.' : 'No students in this class.'} />
      )}

      {/* Subjects attached to this class with their per-class config + curriculum. */}
      {!d.isCenter && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
          <h3 className="font-serif text-ink text-lg mb-2">📚 Subjects <span className="text-sm" style={{ color: 'var(--muted)' }}>({(d.subjects || []).length})</span></h3>
          {(d.subjects || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No subjects attached yet. Add them in School Academics → Subjects per Class Grade.</p>
          ) : (
            <div className="overflow-x-auto">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead><tr>
                  {['Subject', 'Scale', 'Pass', 'Weight', 'Required to pass', 'Curriculum'].map((h) => (
                    <th key={h} style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {d.subjects.map((s) => (
                    <tr key={s.id}>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)', fontWeight: 700 }}>{s.subjectName}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{scaleText(s)}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{s.passThreshold}{s.scaleType === 'letter' ? '%' : ''}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{s.weight}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }} title="Failing this subject blocks the student's promotion.">{s.affectsPromotion ? '🚫 Required to pass' : '—'}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>
                        {s.curriculum ? <a href={fileUrl(s.curriculum.fileUrl)} target="_blank" rel="noreferrer" style={{ color: 'var(--flame-deep)', fontWeight: 700 }}>📘 {s.curriculum.title}</a> : <span style={{ color: 'var(--muted)' }}>—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Timetable slots for this class / course. */}
      {(
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
          <h3 className="font-serif text-ink text-lg mb-2">🗓️ Timetable <span className="text-sm" style={{ color: 'var(--muted)' }}>({(d.timetable || []).length})</span></h3>
          {(d.timetable || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No timetable yet. Build it in the Timetables tab.</p>
          ) : (
            <div className="overflow-x-auto">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead><tr>
                  {['Day', 'Period', 'Subject', 'Teacher', 'Curriculum'].map((h) => (
                    <th key={h} style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {d.timetable.map((r) => (
                    <tr key={r.id}>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{r.dayName}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{r.period}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)', fontWeight: 700 }}>{r.subject}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{r.teacherId ? <EntityLink to={`/person/${r.teacherId}`} label={r.teacherName} /> : (r.teacherName || '—')}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>
                        {r.curriculum ? <a href={fileUrl(r.curriculum.fileUrl)} target="_blank" rel="noreferrer" style={{ color: 'var(--flame-deep)', fontWeight: 700 }}>📘 {r.curriculum.title}</a> : <span style={{ color: 'var(--muted)' }}>—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Grades summary (schools). */}
      {!d.isCenter && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
          <h3 className="font-serif text-ink text-lg mb-2">📊 Grades <span className="text-sm" style={{ color: 'var(--muted)' }}>({Object.keys(gradesByStudent).length} students)</span></h3>
          {Object.keys(gradesByStudent).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No marks recorded yet. Enter them in the Mark Entry tab.</p>
          ) : (
            <div className="overflow-x-auto">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead><tr>
                  <th style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>Student</th>
                  <th style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>Subject marks (%)</th>
                </tr></thead>
                <tbody>
                  {Object.entries(gradesByStudent).map(([name, gs]) => (
                    <tr key={name}>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)', fontWeight: 700 }}>{name}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>
                        {gs.map((g, i) => (
                          <span key={i} className="badge text-xs mr-1" style={{ background: g.passed ? 'rgba(26,127,75,0.12)' : 'rgba(199,53,53,0.12)', color: g.passed ? 'var(--leaf)' : 'var(--danger)' }}>
                            {g.subjectName}: {g.letter || (g.pct != null ? `${Math.round(g.pct)}%` : '—')}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {adding && (
        <AddStudentToClassModal cls={d} onClose={() => setAdding(false)} onSaved={reload} />
      )}
    </div>
  );
}

// Inline add-student modal scoped to a single class/course. The class (and its
// school) is pre-filled from context, so the only required field is the name.
// On success it emits a data-changed event and refreshes the card in place.
function AddStudentToClassModal({ cls, onClose, onSaved }) {
  const isCenter = cls.isCenter;
  const [f, setF] = useState({ fullName: '', birthday: '', phone: '', fatherName: '', fatherContact: '', motherName: '', motherContact: '' });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) return toast.error(isCenter ? 'Learner name is required' : 'Student name is required');
    setBusy(true);
    try {
      await api.post('/students', { ...f, fullName: f.fullName.trim(), classId: cls.id, birthday: f.birthday || null });
      // Signal open lists/hubs to re-fetch in place (no full page reload).
      emitDataChanged({ url: '/students', method: 'post' });
      toast.success(isCenter ? 'Learner added' : 'Student added');
      onSaved?.();
      onClose?.();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add student.'); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center p-4" style={{ background: 'rgba(0,0,0,0.35)' }}>
      <div className="glass-card p-6 w-full max-w-md space-y-3" style={{ borderRadius: 20, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 className="font-serif text-ink text-lg">{isCenter ? 'Add learner' : 'Add student'} · {cls.name}</h3>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{isCenter ? 'Course' : 'Class'}</label>
            <input className={inp} style={{ ...st, background: '#f7efe5' }} value={cls.name} disabled />
          </div>
          <input className={inp} style={st} placeholder={isCenter ? 'Learner name *' : 'Student name *'} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
          <div className="flex gap-2">
            <div className="flex-1">
              <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Birthday</label>
              <input type="date" className={inp} style={st} max={new Date().toISOString().slice(0, 10)} value={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.value })} />
            </div>
            <div className="flex-1">
              <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Phone</label>
              <input className={inp} style={st} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </div>
          </div>
          <div className="flex gap-2">
            <input className={inp} style={st} placeholder="Father name" value={f.fatherName} onChange={(e) => setF({ ...f, fatherName: e.target.value })} />
            <input className={inp} style={st} placeholder="Father contact" value={f.fatherContact} onChange={(e) => setF({ ...f, fatherContact: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <input className={inp} style={st} placeholder="Mother name" value={f.motherName} onChange={(e) => setF({ ...f, motherName: e.target.value })} />
            <input className={inp} style={st} placeholder="Mother contact" value={f.motherContact} onChange={(e) => setF({ ...f, motherContact: e.target.value })} />
          </div>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
            <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : (isCenter ? 'Add learner' : 'Add student')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
