import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';

// CenterManager (platform-enhancements-v2 §4). The education-center academic
// structure: Course → Class_Group (with REQUIRED teacher + timings) → learner
// counts. Creating a Class_Group captures its teacher and timings before it can
// be saved (Req 4.3/4.5). The center total equals the sum of group learner
// counts (Req 4.6).
export default function CenterManager({ schoolId: scopedSchoolId = '' }) {
  const preScoped = !!scopedSchoolId;
  const [centers, setCenters] = useState([]);
  const [schoolId, setSchoolId] = useState(scopedSchoolId || '');
  const [structure, setStructure] = useState(null); // { courses:[...], learnerCount }
  const [teachers, setTeachers] = useState([]);
  const [loading, setLoading] = useState(false);

  // New course + new group drafts.
  const [courseName, setCourseName] = useState('');
  const [group, setGroup] = useState({ courseId: '', name: '', teacherId: '', timings: '' });
  const [busy, setBusy] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    if (preScoped) { setSchoolId(scopedSchoolId); return; }
    api.get('/schools', { params: { kind: 'education_center', paged: 0 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setCenters(items);
      if (items[0]) setSchoolId(items[0].id);
    }).catch(() => {});
  }, [preScoped, scopedSchoolId]);

  // Teachers for the teacher picker (required on a group).
  useEffect(() => {
    api.get('/people', { params: { type: 'Teacher', perPage: 500 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setTeachers(items);
    }).catch(() => setTeachers([]));
  }, []);

  async function loadStructure() {
    if (!schoolId) { setStructure(null); return; }
    setLoading(true);
    try {
      const { data } = await api.get(`/centers/${schoolId}/structure`);
      setStructure(data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the center structure.');
      setStructure(null);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { loadStructure(); /* eslint-disable-next-line */ }, [schoolId]);

  async function addCourse(e) {
    e.preventDefault();
    if (!courseName.trim()) { toast.error('Course name is required.'); return; }
    setBusy(true);
    try {
      await api.post('/courses', { schoolId, name: courseName.trim() });
      setCourseName('');
      toast.success('Course added');
      loadStructure();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not add the course.');
    } finally { setBusy(false); }
  }

  async function addGroup(e) {
    e.preventDefault();
    if (!group.courseId) { toast.error('Pick a course.'); return; }
    if (!group.name.trim()) { toast.error('Group name is required.'); return; }
    // Req 4.3/4.5: a Class_Group REQUIRES a teacher and timings.
    if (!group.teacherId) { toast.error('A teacher is required for a class group.'); return; }
    if (!group.timings.trim()) { toast.error('Timings are required for a class group.'); return; }
    setBusy(true);
    try {
      await api.post('/class-groups', {
        courseId: group.courseId,
        name: group.name.trim(),
        teacherId: group.teacherId,
        timings: group.timings.trim(),
      });
      setGroup({ courseId: '', name: '', teacherId: '', timings: '' });
      toast.success('Class group added');
      loadStructure();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not add the class group.');
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div className="flex items-end gap-3 flex-wrap">
          <div className="flex-1">
            <h3 className="font-serif text-ink text-lg">Center structure</h3>
            <p className="text-sm" style={{ color: 'var(--muted)' }}>
              Courses hold class groups; each group has a teacher and timings and its own learners.
            </p>
          </div>
          {!preScoped && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">Education Center</span>
              <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
                {centers.length === 0 && <option value="">No education centers</option>}
                {centers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          )}
          {structure && (
            <span className="badge badge-info text-xs">{structure.learnerCount} learners total</span>
          )}
        </div>

        {/* Add a course */}
        <form onSubmit={addCourse} className="flex gap-2 flex-wrap">
          <input className={`${inp} flex-1 min-w-[160px]`} style={st} placeholder="New course name" value={courseName} onChange={(e) => setCourseName(e.target.value)} />
          <button disabled={busy || !schoolId} className="pill-btn pill-btn-primary text-sm" style={{ opacity: busy || !schoolId ? 0.6 : 1 }}>+ Course</button>
        </form>

        {/* Add a class group (teacher + timings REQUIRED) */}
        <form onSubmit={addGroup} className="grid gap-2 p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
          <div className="flex gap-2 flex-wrap">
            <select className={inp} style={st} value={group.courseId} onChange={(e) => setGroup({ ...group, courseId: e.target.value })}>
              <option value="">Course… *</option>
              {(structure?.courses || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input className={`${inp} flex-1 min-w-[140px]`} style={st} placeholder="Group name *" value={group.name} onChange={(e) => setGroup({ ...group, name: e.target.value })} />
          </div>
          <div className="flex gap-2 flex-wrap">
            <select className={inp} style={st} value={group.teacherId} onChange={(e) => setGroup({ ...group, teacherId: e.target.value })}>
              <option value="">Teacher… * (required)</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
            </select>
            <input className={`${inp} flex-1 min-w-[140px]`} style={st} placeholder="Timings * (e.g. Mon/Wed 16:00)" value={group.timings} onChange={(e) => setGroup({ ...group, timings: e.target.value })} />
          </div>
          <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>+ Class group</button>
        </form>
      </div>

      {loading && <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading…</div>}

      {structure && !loading && (
        <div className="space-y-3">
          {(structure.courses || []).length === 0 && (
            <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>No courses yet. Add one above.</div>
          )}
          {(structure.courses || []).map((course) => (
            <div key={course.id} className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
              <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                <strong className="text-ink">{course.name}</strong>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>{course.learnerCount} learners</span>
              </div>
              <div className="space-y-1">
                {(course.groups || []).length === 0 && (
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>No class groups in this course.</p>
                )}
                {(course.groups || []).map((g) => (
                  <div key={g.id} className="flex items-center justify-between gap-2 p-2 rounded-lg flex-wrap" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <span className="text-sm text-ink">{g.name}</span>
                    <span className="text-xs" style={{ color: 'var(--muted)' }}>
                      {g.teacherName || 'No teacher'}{g.timings ? ` · ${g.timings}` : ''} · {g.learnerCount} learners
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
