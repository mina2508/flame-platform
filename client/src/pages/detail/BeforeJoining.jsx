import { useEffect, useState } from 'react';
import { api, fileUrl } from '../../api/client.js';

// Student documents are private (/api/files/private/…): fetch them with the
// sign-in token and open the result; older public files open as plain links.
async function openDoc(e, url) {
  if (!String(url || '').startsWith('/api/files/')) return; // public file: let the link work
  e.preventDefault();
  const win = window.open('', '_blank');
  try {
    const { data } = await api.get(url.replace(/^\/api/, ''), { responseType: 'blob' });
    const obj = URL.createObjectURL(data);
    if (win) win.location.href = obj; else window.location.href = obj;
    setTimeout(() => URL.revokeObjectURL(obj), 60000);
  } catch { if (win) win.close(); toast.error('You do not have access to this document.'); }
}
import { toast } from '../../components/Notify.jsx';

// Student page → "Before joining" (all OPTIONAL): previous school, ONE total
// grade (percentage, level A/B…, or out of N), documents that prove them, and a first-impression comment.
const EMPTY = { previousSchool: '', previousLevel: '', previousYear: '', totalGradeType: 'percent', totalGrade: '', totalGradeMax: '', documents: [], firstImpression: '' };
function gradeText(b) {
  if (b.totalGradeType === 'percent') return `${b.totalGrade}%`;
  if (b.totalGradeType === 'points') return `${b.totalGrade} / ${b.totalGradeMax}`;
  return b.totalGrade;
}
const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
const st = { borderColor: 'var(--line)' };

export default function BeforeJoining({ studentId, studentName }) {
  const [data, setData] = useState(null);
  const [f, setF] = useState(EMPTY);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  function load() {
    api.get(`/students/${studentId}/background`, { params: { _: Date.now() } })
      .then((r) => { setData(r.data); setF({ ...EMPTY, ...(r.data.background || {}) }); })
      .catch(() => setData(null));
  }
  useEffect(() => { if (studentId) load(); /* eslint-disable-next-line */ }, [studentId]);
  if (!data) return null;

  const b = data.background;
  const has = b && (b.previousSchool || b.previousLevel || b.previousYear || b.totalGrade || b.documents?.length || b.firstImpression);

  async function upload(files) {
    const fd = new FormData();
    for (const x of [...files]) fd.append('file', x);
    setUploading(true);
    try {
      const { data: r } = await api.post('/uploads/file?private=1', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setF((p) => ({ ...p, documents: [...p.documents, ...(r.files || []).map((d) => ({ ...d, label: '' }))] }));
    } catch (e) { toast.error(e?.response?.data?.error || 'Upload failed.'); } finally { setUploading(false); }
  }
  async function save() {
    setBusy(true);
    try { await api.put(`/students/${studentId}/background`, f); toast.success('Saved'); setEditing(false); load(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not save.'); } finally { setBusy(false); }
  }

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="font-serif text-ink text-lg">🎒 Before joining</h3>
        <span className="badge" style={{ background: '#eef4fb', color: '#1d5fa8' }}>Optional</span>
        {data.canEdit && !editing && (
          <button type="button" onClick={() => { setF({ ...EMPTY, ...(b || {}) }); setEditing(true); }} className="pill-btn text-xs ml-auto">{has ? '✎ Edit' : '+ Add background'}</button>
        )}
      </div>
      <div className="rounded-lg px-3 py-2 text-xs mt-2" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3', color: 'var(--ink)', lineHeight: 1.5 }}>
        <div className="font-bold">{`📅 ${studentName || 'This student'} joined our school on ${data.joinedDate}.`}</div>
        <div style={{ color: 'var(--muted)' }}>Nothing before that date is required. If useful, you can record where they studied before, their total grade there, documents that prove it, and a first impression — all optional.</div>
      </div>

      {!editing && (has ? (
        <div className="mt-3 grid gap-2 text-sm">
          {(b.previousSchool || b.previousLevel || b.previousYear) && (
            <div><span className="text-xs font-bold" style={{ color: 'var(--muted)' }}>Previous school: </span>
              {[b.previousSchool, b.previousLevel, b.previousYear].filter(Boolean).join(' · ')}</div>
          )}
          {b.totalGrade && (
            <div><span className="text-xs font-bold" style={{ color: 'var(--muted)' }}>Total grade: </span>
              <strong>{gradeText(b)}</strong></div>
          )}
          {b.documents?.length > 0 && (
            <div>
              <p className="text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Documents</p>
              <div className="flex flex-wrap gap-1.5">
                {b.documents.map((d, i) => <a key={i} href={fileUrl(d.url)} onClick={(e) => openDoc(e, d.url)} target="_blank" rel="noreferrer" className="badge" style={{ background: '#eef4fb', color: '#1d5fa8' }}>📎 {d.label || d.fileName}</a>)}
              </div>
            </div>
          )}
          {b.firstImpression && (
            <div>
              <p className="text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>First impression</p>
              <p className="whitespace-pre-wrap rounded-lg p-2" style={{ background: '#fbf8f3' }}>{b.firstImpression}</p>
            </div>
          )}
          {b.updatedAt && <p className="text-xs" style={{ color: 'var(--muted)' }}>{`Last updated ${String(b.updatedAt).slice(0, 10)}${b.updatedBy ? ` by ${b.updatedBy}` : ''}`}</p>}
        </div>
      ) : (
        <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>No background recorded.</p>
      ))}

      {editing && (
        <div className="mt-3 grid gap-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="sm:col-span-1">
              <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Previous school</label>
              <input className={inp} style={st} value={f.previousSchool || ''} onChange={(e) => setF({ ...f, previousSchool: e.target.value })} placeholder="School name" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Level there</label>
              <input className={inp} style={st} value={f.previousLevel || ''} onChange={(e) => setF({ ...f, previousLevel: e.target.value })} placeholder="e.g. KG1" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Year(s)</label>
              <input className={inp} style={st} value={f.previousYear || ''} onChange={(e) => setF({ ...f, previousYear: e.target.value })} placeholder="e.g. 2025/2026" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Total grade</label>
            <div className="flex gap-2 flex-wrap items-center">
              <select className={inp} style={{ ...st, maxWidth: 170 }} value={f.totalGradeType || 'percent'} onChange={(e) => setF({ ...f, totalGradeType: e.target.value })}>
                <option value="percent">Percentage (%)</option>
                <option value="level">Level (A, B…)</option>
                <option value="points">Out of a number</option>
              </select>
              <input className={inp} style={{ ...st, maxWidth: 140 }} value={f.totalGrade ?? ''} onChange={(e) => setF({ ...f, totalGrade: e.target.value })}
                inputMode={f.totalGradeType === 'level' ? 'text' : 'decimal'}
                placeholder={f.totalGradeType === 'percent' ? 'e.g. 85' : f.totalGradeType === 'level' ? 'e.g. A, B+, Excellent' : 'e.g. 42'} />
              {f.totalGradeType === 'percent' && <span className="text-sm font-bold">%</span>}
              {f.totalGradeType === 'points' && (
                <>
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>out of</span>
                  <input className={inp} style={{ ...st, maxWidth: 100 }} inputMode="decimal" value={f.totalGradeMax ?? ''} onChange={(e) => setF({ ...f, totalGradeMax: e.target.value })} placeholder="e.g. 50" />
                </>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Documents (certificate, report card…)</label>
            <div className="grid gap-1.5">
              {f.documents.map((d, i) => (
                <div key={i} className="flex gap-2 items-center">
                  <a href={fileUrl(d.url)} onClick={(e) => openDoc(e, d.url)} target="_blank" rel="noreferrer" className="text-xs font-bold truncate" style={{ color: '#1d5fa8', maxWidth: 220 }}>📎 {d.fileName}</a>
                  <input className={inp} style={st} value={d.label || ''} onChange={(e) => setF({ ...f, documents: f.documents.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} placeholder="What is it? (optional)" />
                  <button aria-label="Remove" type="button" onClick={() => setF({ ...f, documents: f.documents.filter((_, j) => j !== i) })} className="text-xs font-bold" style={{ color: '#b42318', background: 'none', border: 'none', cursor: 'pointer' }} title="Remove">✕</button>
                </div>
              ))}
              <label className="pill-btn text-xs justify-self-start" style={{ cursor: uploading ? 'wait' : 'pointer' }}>
                {uploading ? 'Uploading…' : '📎 Attach files (PDF, Word, image)'}
                <input type="file" multiple accept=".pdf,.doc,.docx,image/*" style={{ display: 'none' }} disabled={uploading} onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ''; }} />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>First impression</label>
            <textarea className={inp} style={{ ...st, minHeight: 90 }} value={f.firstImpression || ''} onChange={(e) => setF({ ...f, firstImpression: e.target.value })} placeholder="How did the student seem on joining? Level, behaviour, needs…" />
          </div>

          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={busy || uploading} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setEditing(false)} className="pill-btn text-sm">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
