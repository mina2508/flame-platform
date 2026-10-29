import { useEffect, useState } from 'react';
import { api, fileUrl } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';

// News / Activities editor with real image UPLOADS to R2 (max 5), not URLs.
// `kind` = 'news' | 'activity'. Lists existing items with edit/delete.
const MAX_IMAGES = 5;

export default function ContentEditor({ kind }) {
  const isNews = kind === 'news';
  const endpoint = isNews ? '/news' : '/activities';
  const [items, setItems] = useState([]);
  const [schools, setSchools] = useState([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  // form state
  const [editId, setEditId] = useState(null); // null = create mode
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [schoolId, setSchoolId] = useState('');
  const [images, setImages] = useState([]); // R2 paths
  const [isPublic, setIsPublic] = useState(true); // "Publish to public" — default on

  const [drafts, setDrafts] = useState([]);
  function load() { api.get(endpoint).then((r) => setItems(r.data || [])).catch(() => setItems([])); }
  function loadDrafts() { if (isNews) api.get('/news/drafts').then((r) => setDrafts(r.data || [])).catch(() => setDrafts([])); }
  useEffect(() => { load(); loadDrafts(); if (!isNews) api.get('/schools').then((r) => setSchools(r.data || [])).catch(() => {}); }, [kind]);

  async function publishDraft(d, title, body) {
    try { await api.post(`/news/${d.id}/publish`, { title, body }); loadDrafts(); load(); } catch {}
  }
  async function discardDraft(id) {
    if (!(await confirmDialog({ title: 'Discard draft?', message: 'This draft will be removed.', confirmLabel: 'Discard' }))) return;
    try { await api.delete(`/news/${id}`); loadDrafts(); toast.success('Draft discarded'); } catch { toast.error('Could not discard draft.'); }
  }

  async function pickImages(files) {
    setError('');
    const room = MAX_IMAGES - images.length;
    if (room <= 0) { setError(`Maximum ${MAX_IMAGES} images.`); return; }
    const toUpload = [...files].slice(0, room);
    const fd = new FormData();
    for (const f of toUpload) fd.append('file', f);
    setUploading(true);
    try {
      const { data } = await api.post('/uploads/photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setImages((p) => [...p, ...(data.urls || [])].slice(0, MAX_IMAGES));
    } catch { setError('Upload failed. Try a smaller image.'); }
    finally { setUploading(false); }
  }

  function reset() { setEditId(null); setTitle(''); setBody(''); setDate(new Date().toISOString().slice(0, 10)); setSchoolId(''); setImages([]); setIsPublic(true); setError(''); }

  // Load an existing item into the form for editing (incl. its images).
  async function startEdit(it) {
    setError('');
    setEditId(it.id);
    setTitle(it.title || it.caption || '');
    setDate(String(it.postDate || it.activityDate || new Date().toISOString()).slice(0, 10));
    if (!isNews) setSchoolId(it.schoolId || '');
    // Reflect the item's current public state in the toggle.
    setIsPublic(isNews ? (it.status ? it.status === 'published' : true) : (it.public === undefined || it.public === null ? true : !!it.public));
    try {
      const path = isNews ? `/details/news/${it.id}` : `/details/activity/content/${it.id}`;
      const { data } = await api.get(path);
      setBody(isNews ? (data.body || '') : (data.description || ''));
      setImages((data.images || []).filter(Boolean).slice(0, MAX_IMAGES));
    } catch { setBody(it.body || it.summary || ''); setImages([]); }
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function save(e) {
    e.preventDefault(); setError('');
    if (!title.trim()) return setError('Title is required');
    if (!isNews && !schoolId) return setError('School is required');
    if (!isNews && images.length === 0) return setError('At least one photo is required for an activity');
    const payload = isNews
      ? { title, body, postDate: date, imageUrls: images, isPublic }
      : { title, summary: body, activityDate: date, schoolId, scope: 'school', imageUrls: images, public: isPublic };
    setBusy(true);
    try {
      if (editId) await api.patch(`${endpoint}/${editId}`, payload);
      else await api.post(endpoint, payload);
      const verb = editId ? 'Changes saved' : (isNews ? 'News published' : 'Activity saved');
      reset(); load();
      toast.success(verb);
    }
    catch (err) { setError(err.response?.data?.error || 'Could not save'); toast.error(err.response?.data?.error || 'Could not save'); }
    finally { setBusy(false); }
  }

  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this item? This can\u2019t be undone.' }))) return;
    try { await api.delete(`${endpoint}/${id}`); load(); toast.success('Deleted'); } catch { toast.error('Could not delete.'); }
  }

  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  return (
    <div className="space-y-4">
      <form onSubmit={save} className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 18 }}>
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-ink text-lg">{editId ? (isNews ? 'Edit News' : 'Edit Activity') : (isNews ? 'Post News' : 'Log an Activity')}</h3>
          {editId && <button type="button" onClick={reset} className="text-sm" style={{ color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer' }}>Cancel edit</button>}
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Title</label>
          <input className={inp} style={st} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isNews ? 'News headline' : 'Activity title'} />
        </div>
        {!isNews && (
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>School</label>
            <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              <option value="">Select a school…</option>
              {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{isNews ? 'Body' : 'Description'}</label>
          <textarea className={inp} style={st} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Date</label>
          <input type="date" className={inp} style={st} value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>
            Photos (upload, max {MAX_IMAGES}){!isNews ? ' — at least one required' : ''}
          </label>
          <input type="file" accept="image/*" multiple disabled={uploading || images.length >= MAX_IMAGES}
            onChange={(e) => { pickImages(e.target.files); e.target.value = ''; }} className="text-sm" />
          {uploading && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>Uploading…</span>}
          {images.length > 0 && (
            <div className="flex gap-2 flex-wrap mt-2">
              {images.map((u, i) => (
                <div key={i} className="relative">
                  <img src={fileUrl(u)} alt="" className="w-16 h-16 object-cover rounded-lg" />
                  <button type="button" onClick={() => setImages((p) => p.filter((_, j) => j !== i))}
                    className="absolute -top-1 -right-1 w-5 h-5 rounded-full text-xs" style={{ background: 'var(--danger)', color: '#fff', border: 'none', cursor: 'pointer' }}>×</button>
                </div>
              ))}
            </div>
          )}
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>{images.length}/{MAX_IMAGES} uploaded</p>
        </div>
        <label className="flex items-center gap-2 cursor-pointer text-sm" style={{ color: 'var(--ink)' }}>
          <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
          <span><strong>Publish to public</strong> — {isPublic ? 'visible to everyone (including logged-out visitors)' : 'hidden from the public; only the team can see it'}</span>
        </label>
        {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
        <button disabled={busy || uploading} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : editId ? 'Save changes' : (isNews ? 'Publish' : 'Save activity')}</button>
      </form>

      {isNews && drafts.length > 0 && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18, border: '1px solid var(--line)' }}>
          <h3 className="font-serif text-ink text-lg mb-1">AI drafts awaiting review ({drafts.length})</h3>
          <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>Auto-generated from logged activities/values/formation. Review, edit, then publish.</p>
          <div className="space-y-3">
            {drafts.map((d) => <DraftCard key={d.id} d={d} onPublish={publishDraft} onDiscard={discardDraft} />)}
          </div>
        </div>
      )}

      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <h3 className="font-serif text-ink text-lg mb-3">{isNews ? 'Published news' : 'Activities'} ({items.length})</h3>
        <div className="space-y-2">
          {items.map((it) => (
            <div key={it.id} className="flex items-center justify-between gap-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
              <div className="flex items-center gap-3 min-w-0">
                {(it.imageUrl || it.localPath) && <img src={fileUrl(it.localPath || it.imageUrl)} alt="" className="w-12 h-12 object-cover rounded-lg shrink-0" />}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-ink truncate">
                    {it.title || it.caption || 'Untitled'}
                    {((isNews && it.status && it.status !== 'published') || (!isNews && (it.public === 0 || it.public === false))) && (
                      <span className="badge badge-watch text-xs ml-2">Hidden from public</span>
                    )}
                  </div>
                  <div className="text-xs" style={{ color: 'var(--muted)' }}>{String(it.postDate || it.activityDate || '').slice(0, 10)}</div>
                </div>
              </div>
              <div className="flex gap-3 shrink-0">
                <button onClick={() => startEdit(it)} className="text-xs" style={{ color: 'var(--sky)', background: 'none', border: 'none', cursor: 'pointer' }}>Edit</button>
                <button onClick={() => remove(it.id)} className="text-xs" style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer' }}>Delete</button>
              </div>
            </div>
          ))}
          {!items.length && <p className="text-sm" style={{ color: 'var(--muted)' }}>Nothing yet.</p>}
        </div>
      </div>
    </div>
  );
}

function DraftCard({ d, onPublish, onDiscard }) {
  const [title, setTitle] = useState(d.title || '');
  const [body, setBody] = useState(d.body || '');
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const imgs = (d.images || []).filter(Boolean);
  return (
    <div className="p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
      <input className={`${inp} mb-2 font-bold`} style={st} value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className={inp} style={st} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
      {imgs.length > 0 && (
        <div className="flex gap-2 flex-wrap mt-2">
          {imgs.map((u, i) => <img key={i} src={fileUrl(u)} alt="" className="w-14 h-14 object-cover rounded-lg" />)}
        </div>
      )}
      <div className="flex gap-3 mt-2">
        <button onClick={() => onPublish(d, title, body)} className="pill-btn pill-btn-primary text-sm">Publish</button>
        <button onClick={() => onDiscard(d.id)} className="text-sm" style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer' }}>Discard</button>
      </div>
    </div>
  );
}
