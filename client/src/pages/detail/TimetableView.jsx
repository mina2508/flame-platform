import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, fileUrl } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { capScope } from '../../lib/permissions.js';
import { toast, confirmDialog } from '../../components/Notify.jsx';
import { Rows, EntityLink } from './DetailShared.jsx';

const TT_DAYS = [
  { v: 1, label: 'Monday' }, { v: 2, label: 'Tuesday' }, { v: 3, label: 'Wednesday' },
  { v: 4, label: 'Thursday' }, { v: 5, label: 'Friday' }, { v: 6, label: 'Saturday' }, { v: 7, label: 'Sunday' },
];
const DAY_OF = { 0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat' };
// Format an "added" timestamp as "2026-11-08 (Sun)".
function fmtAdded(iso) {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (isNaN(dt)) return String(iso).slice(0, 10);
  return `${String(iso).slice(0, 10)} (${DAY_OF[dt.getUTCDay()]})`;
}

// Timetable detail + inline editor. Self-contained (own state, effects and
// row CRUD), so it is code-split into its own chunk and loaded on demand under
// the DetailPage <Suspense> boundary.
export default function TimetableView({ d }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const roles = user?.roles || [];
  const scope = capScope(roles, 'uploadTimetable');
  const canManage = scope === true || scope === 'own' || scope === 'all';
  const schoolId = d.school?.id || d.schoolId;

  const [rows, setRows] = useState(d.rows || []);
  const [teachers, setTeachers] = useState([]);
  const [subjects, setSubjects] = useState(null); // null=loading, []=none attached, [{name}]=choices
  const [recent, setRecent] = useState(new Set()); // row ids just added/updated (highlight)
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ day: 1, period: '', subject: '', teacherId: '' });
  const [editId, setEditId] = useState(null);
  const [editF, setEditF] = useState({});
  const [history, setHistory] = useState(null); // null=not loaded, []=loaded empty

  // Eligible teachers for this school (teacher/worker here, or priest/resident of its country).
  useEffect(() => {
    if (!schoolId) return;
    api.get(`/schools/${schoolId}/eligible-teachers`)
      .then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setTeachers([]));
  }, [schoolId]);

  // Subjects attached to THIS timetable's class — the subject picker is limited
  // to these (server also enforces it). A class with none → free-text fallback.
  useEffect(() => {
    const cid = d.class?.id;
    if (!cid) { setSubjects([]); return; }
    api.get('/class-subjects', { params: { classId: cid } })
      .then((r) => setSubjects((r.data || []).map((cs) => ({ id: cs.subjectId, name: cs.subjectName }))))
      .catch(() => setSubjects([]));
  }, [d.class?.id]);

  // Render the subject field as a dropdown of the class's subjects (or a hint
  // when none are attached). Shared by the add-row and edit-row forms.
  function SubjectField({ value, onChange }) {
    if (subjects === null) return <select className={cell} style={{ ...cst, minWidth: 140 }} disabled value=""><option>Loading…</option></select>;
    if (subjects.length) {
      return (
        <select className={cell} style={{ ...cst, minWidth: 140 }} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Select subject…</option>
          {subjects.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
        </select>
      );
    }
    return <input className={cell} style={{ ...cst, minWidth: 140 }} placeholder="e.g. Mathematics" value={value} onChange={(e) => onChange(e.target.value)} />;
  }

  async function reload() {
    try { const { data } = await api.get(`/timetables/${d.id}`); setRows(data.rows || []); }
    catch { /* keep current */ }
    if (history != null) loadHistory();
  }
  async function loadHistory() {
    try { const { data } = await api.get(`/timetables/${d.id}/history`); setHistory(Array.isArray(data) ? data : []); }
    catch { setHistory([]); }
  }
  const flash = (id) => { setRecent((s) => new Set([...s, id])); setTimeout(() => setRecent((s) => { const n = new Set(s); n.delete(id); return n; }), 4000); };

  // Post a row; on a 409 conflict, alert the user and (if they confirm) retry
  // with confirm:true. Replaced rows are archived to history server-side.
  async function postRow(payload, confirm = false) {
    return api.post(`/timetables/${d.id}/rows`, { ...payload, confirm });
  }
  async function addRow(e) {
    e?.preventDefault?.();
    if (!draft.subject || !draft.teacherId) { toast.error('Subject and teacher are required.'); return; }
    const payload = { ...draft, period: draft.period === '' ? null : Number(draft.period) };
    try {
      const { data } = await postRow(payload, false);
      toast.success(data.updated ? 'Slot updated' : 'Row added');
      setDraft({ day: draft.day, period: '', subject: '', teacherId: '' });
      await reload(); if (data.id) flash(data.id); setAdding(false);
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.conflict) {
        const msg = err.response.data.message || 'This teacher or class is already booked at that day and period.';
        if (await confirmDialog({ title: 'Scheduling conflict', message: `${msg}\n\nDo you want to proceed anyway? The previous entry is kept as history.`, confirmLabel: 'Proceed', danger: true })) {
          try {
            const { data } = await postRow(payload, true);
            toast.success(data.updated ? 'Slot updated' : 'Row added');
            setDraft({ day: draft.day, period: '', subject: '', teacherId: '' });
            await reload(); if (data.id) flash(data.id); setAdding(false);
          } catch (e2) { toast.error(e2.response?.data?.error || 'Could not add row.'); }
        }
      } else { toast.error(err.response?.data?.error || 'Could not add row.'); }
    }
  }
  function startEdit(r) { setEditId(r.id); setEditF({ day: r.day, period: r.period ?? '', subject: r.subject || '', teacherId: r.teacherId || '' }); }
  async function saveEdit(id) {
    const payload = { ...editF, period: editF.period === '' ? '' : Number(editF.period) };
    try {
      await api.patch(`/timetables/rows/${id}`, payload);
      toast.success('Row updated'); setEditId(null); await reload(); flash(id);
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.conflict) {
        const msg = err.response.data.message || 'This teacher or class is already booked at that day and period.';
        if (await confirmDialog({ title: 'Scheduling conflict', message: `${msg}\n\nProceed anyway? The previous entry is kept as history.`, confirmLabel: 'Proceed', danger: true })) {
          try { await api.patch(`/timetables/rows/${id}`, { ...payload, confirm: true }); toast.success('Row updated'); setEditId(null); await reload(); flash(id); }
          catch (e2) { toast.error(e2.response?.data?.error || 'Could not update row.'); }
        }
      } else { toast.error(err.response?.data?.error || 'Could not update row.'); }
    }
  }
  async function removeRow(id) {
    if (!(await confirmDialog({ title: 'Delete row?', message: 'Remove this timetable row?', confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/timetables/rows/${id}`); setRows((rs) => rs.filter((r) => r.id !== id)); toast.success('Row deleted'); }
    catch (err) { toast.error(err.response?.data?.error || 'Could not delete row.'); }
  }
  async function removeTimetable() {
    if (!(await confirmDialog({ title: 'Delete timetable?', message: `Delete this timetable (${d.class?.name || d.school?.name})? This can\u2019t be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/timetables/${d.id}`); toast.success('Timetable deleted'); navigate(-1); }
    catch (e) { toast.error(e.response?.data?.error || 'Could not delete timetable.'); }
  }

  const th = { padding: '8px 10px', fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--muted)', fontWeight: 800, textAlign: 'left' };
  const td = { padding: '8px 10px', fontSize: '0.88rem', color: 'var(--ink)', borderTop: '1px solid var(--line)', verticalAlign: 'middle' };
  const cell = 'px-2 py-1 rounded-lg border text-sm outline-none';
  const cst = { borderColor: 'var(--line)' };
  const teacherName = (t) => `${t.fullName || t.name}${t.position ? ` (${t.position})` : ''}`;

  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">Timetable</p>
        <h1 className="font-serif text-ink text-2xl mb-3">
          {d.school?.name || 'School'}{d.class?.name ? ` · ${d.class.name}` : ''}
          {d.active ? <span className="badge badge-good text-xs ml-2">Active</span> : <span className="badge text-xs ml-2">Inactive</span>}
        </h1>
        <Rows rows={[
          ['School', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
          ['Class', d.class ? <EntityLink to={`/class/${d.class.id}`} label={d.class.name} /> : 'Unassigned'],
          ['Status', d.active ? 'Active' : 'Inactive'],
          ['Periods', rows.length],
          ['Created', d.createdAt ? String(d.createdAt).slice(0, 10) : null],
        ]} />
        {canManage && (
          <div className="flex gap-2 mt-4 flex-wrap">
            <button onClick={() => setAdding((v) => !v)} className="pill-btn pill-btn-primary text-sm">{adding ? 'Close' : '+ Add row'}</button>
            <button onClick={removeTimetable} className="pill-btn text-sm" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}>🗑 Delete timetable</button>
          </div>
        )}
      </div>

      {/* Inline add-row form */}
      {canManage && adding && (
        <form onSubmit={addRow} className="glass-card p-4 fade-up flex items-end gap-2 flex-wrap" style={{ borderRadius: 18, background: '#fffaf4' }}>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Day</span>
            <select className={cell} style={cst} value={draft.day} onChange={(e) => setDraft({ ...draft, day: Number(e.target.value) })}>
              {TT_DAYS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Period</span>
            <input type="number" min={1} className={cell} style={{ ...cst, width: 80 }} value={draft.period} onChange={(e) => setDraft({ ...draft, period: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Subject</span>
            <SubjectField value={draft.subject} onChange={(v) => setDraft({ ...draft, subject: v })} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Teacher</span>
            <select className={cell} style={cst} value={draft.teacherId} onChange={(e) => setDraft({ ...draft, teacherId: e.target.value })}>
              <option value="">Select…</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{teacherName(t)}</option>)}
            </select>
          </label>
          <button type="submit" className="pill-btn pill-btn-primary text-sm">Save row</button>
          <p className="text-xs w-full" style={{ color: 'var(--muted)' }}>Same day + period updates the existing slot instead of duplicating it.</p>
        </form>
      )}

      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <h3 className="font-serif text-ink text-lg mb-3">🗓️ Schedule</h3>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead>
                <tr>
                  <th style={th}>Day</th>
                  <th style={th}>Period</th>
                  <th style={th}>Subject</th>
                  <th style={th}>Curriculum</th>
                  <th style={th}>Teacher</th>
                  <th style={th}>Added</th>
                  {canManage && <th style={th}></th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const hot = recent.has(r.id);
                  const rowStyle = hot ? { background: 'rgba(240,74,24,0.10)', transition: 'background 0.6s' } : undefined;
                  if (editId === r.id) {
                    return (
                      <tr key={r.id} style={rowStyle}>
                        <td style={td}>
                          <select className={cell} style={cst} value={editF.day} onChange={(e) => setEditF({ ...editF, day: Number(e.target.value) })}>
                            {TT_DAYS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
                          </select>
                        </td>
                        <td style={td}><input type="number" min={1} className={cell} style={{ ...cst, width: 64 }} value={editF.period} onChange={(e) => setEditF({ ...editF, period: e.target.value })} /></td>
                        <td style={td}><SubjectField value={editF.subject} onChange={(v) => setEditF({ ...editF, subject: v })} /></td>
                        <td style={td}><span className="text-xs" style={{ color: 'var(--muted)' }}>—</span></td>
                        <td style={td}>
                          <select className={cell} style={cst} value={editF.teacherId} onChange={(e) => setEditF({ ...editF, teacherId: e.target.value })}>
                            <option value="">Select…</option>
                            {teachers.map((t) => <option key={t.id} value={t.id}>{teacherName(t)}</option>)}
                          </select>
                        </td>
                        <td style={td}>{fmtAdded(r.addedAt)}</td>
                        <td style={td}>
                          <button onClick={() => saveEdit(r.id)} className="text-xs font-bold mr-2" style={{ color: 'var(--good)', border: 'none', background: 'none', cursor: 'pointer' }}>Save</button>
                          <button onClick={() => setEditId(null)} className="text-xs font-bold" style={{ color: 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }}>Cancel</button>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={r.id} style={rowStyle}>
                      <td style={td}>{r.dayName || r.day}{hot && <span className="badge badge-good text-xs ml-2">new</span>}</td>
                      <td style={td}>{r.period}</td>
                      <td style={td}>{r.subject}</td>
                      <td style={td}>
                        {r.curriculum
                          ? <a href={fileUrl(r.curriculum.fileUrl)} target="_blank" rel="noreferrer" className="text-xs font-bold" style={{ color: 'var(--flame-deep)' }} title={r.curriculum.title}>📘 {r.curriculum.title}</a>
                          : <span className="text-xs" style={{ color: 'var(--muted)' }}>—</span>}
                      </td>
                      <td style={td}>
                        {r.teacherMissing
                          ? <span style={{ color: 'var(--danger)' }}>{r.teacherName || '—'} <span className="badge text-xs" style={{ background: 'rgba(199,53,53,0.12)', color: 'var(--danger)' }}>deleted</span></span>
                          : (r.teacherId ? <EntityLink to={`/person/${r.teacherId}`} label={r.teacherName} /> : (r.teacherName || '—'))}
                      </td>
                      <td style={td}>{fmtAdded(r.addedAt)}</td>
                      {canManage && (
                        <td style={td}>
                          <button onClick={() => startEdit(r)} className="text-xs font-bold mr-2" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Edit</button>
                          <button aria-label="Remove" onClick={() => removeRow(r.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm" style={{ color: 'var(--muted)' }}>No periods yet. {canManage ? 'Use "+ Add row" above.' : ''}</p>}
      </div>

      {/* History — previous slot values kept when overwritten/replaced/deleted. */}
      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-serif text-ink text-lg">🕓 Change history</h3>
          <button onClick={() => (history == null ? loadHistory() : setHistory(null))} className="pill-btn text-xs">
            {history == null ? 'Show history' : 'Hide'}
          </button>
        </div>
        {history != null && (
          history.length ? (
            <div className="overflow-x-auto mt-3">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead>
                  <tr>
                    <th style={th}>Day</th><th style={th}>Period</th><th style={th}>Subject</th>
                    <th style={th}>Teacher</th><th style={th}>Reason</th><th style={th}>Archived</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td style={td}>{h.dayName || h.day}</td>
                      <td style={td}>{h.period}</td>
                      <td style={td}>{h.subject}</td>
                      <td style={td}>{h.teacherName || '—'}</td>
                      <td style={td}><span className="badge text-xs" style={{ background: 'rgba(31,45,61,0.06)', color: 'var(--muted)' }}>{h.reason || 'overwrite'}</span></td>
                      <td style={td}>{fmtAdded(h.archivedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm mt-3" style={{ color: 'var(--muted)' }}>No history yet.</p>
        )}
      </div>
    </div>
  );
}
