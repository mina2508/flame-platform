import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { CenterCourseList, ClassCreateForm } from '../../pages/admin/InstitutionHub.jsx';

// Center menu → Courses: pick a center, then add/edit its courses (name, one
// teacher, one curriculum, its own grade scale). Same editor as
// Education Centers → Manage → Courses. Times come from the Timetable.
export default function CenterCourses() {
  const [centers, setCenters] = useState(null);
  const [centerId, setCenterId] = useState('');
  const [classes, setClasses] = useState([]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api.get('/schools', { params: { kind: 'education_center', paged: 0, scoped: '1' } })
      .then((r) => {
        const list = Array.isArray(r.data) ? r.data : (r.data?.items || []);
        setCenters(list);
        if (list[0]) setCenterId((cur) => cur || list[0].id);
      })
      .catch(() => setCenters([]));
  }, []);

  useEffect(() => {
    if (!centerId) { setClasses([]); return; }
    api.get(`/schools/${centerId}`)
      .then((r) => setClasses(r.data?.classes || []))
      .catch(() => setClasses([]));
  }, [centerId, reload]);

  const onChanged = () => setReload((n) => n + 1);
  const inp = 'border rounded-xl px-3 py-2 text-sm outline-none';

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
      <div className="flex items-end justify-between gap-3 flex-wrap mb-3">
        <div>
          <h2 className="font-serif text-ink text-xl">📘 Courses</h2>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Each course has one teacher, one curriculum and its own grade scale. Times are set in Timetables.</p>
        </div>
        {centers && centers.length > 0 && (
          <label className="text-xs font-bold" style={{ color: 'var(--muted)' }}>
            Education Center
            <select value={centerId} onChange={(e) => setCenterId(e.target.value)} className={`${inp} block mt-1`} style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}>
              {centers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {centers === null ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
      ) : centers.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No education centers yet. Add one in Education Centers first.</p>
      ) : centerId && (
        <>
          <CenterCourseList key={centerId} schoolId={centerId} classes={classes} onChanged={onChanged} />
          <ClassCreateForm key={'f' + centerId} schoolId={centerId} center classes={classes} onChanged={onChanged} />
        </>
      )}
    </div>
  );
}
