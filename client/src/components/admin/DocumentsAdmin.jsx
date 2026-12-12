import { useEffect, useState } from 'react';
import { api, cachedGet, fileUrl } from '../../api/client.js';

// The API may return a plain array or a paged {items} object; never crash on either.
const asList = (d) => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : []);
import { toast, confirmDialog } from '../Notify.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';

// Validate a curriculum link client-side (Req 1.2 / 1.5): accept a string iff
// it parses as a well-formed URL whose scheme is http or https. Mirrors the
// API's validateCurriculumUrl so invalid links are caught before submitting.
function isValidHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

// Open a document in a new tab (Req 1.3 / 1.4). Link-based items already hold an
// absolute http(s) URL; legacy file-based items hold a relative upload path that
// must be resolved against the API origin via fileUrl().
function openDoc(url) {
  if (!url) return;
  const href = isValidHttpUrl(url) ? url : fileUrl(url);
  window.open(href, '_blank', 'noopener,noreferrer');
}

function DocManager({ title, endpoint, maxMB = 12, schools, classes, uploadOnly = false, onUploaded, linkMode = false }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ title: '', description: '', language: 'en', fileUrl: '' });
  const [file, setFile] = useState(null);
  const [schoolIds, setSchoolIds] = useState([]);
  const [classIds, setClassIds] = useState([]);
  const [busy, setBusy] = useState(false);

  async function load() {
    // Only the item list is per-manager; schools/classes are shared (passed in).
    setItems(asList((await api.get(endpoint)).data));
  }
  useEffect(() => { load(); }, []);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    // Link mode (Req 1.1 / 1.2): submit an external http(s) URL as the document
    // reference instead of uploading a file. Validate the link before saving.
    if (linkMode) {
      if (!isValidHttpUrl(form.fileUrl)) return toast.error('A valid link is required.');
      setBusy(true);
      try {
        await api.post(endpoint, {
          title: form.title,
          description: form.description,
          language: form.language,
          fileUrl: form.fileUrl.trim(),
          schoolIds,
          classIds,
        });
        setForm({ title: '', description: '', language: 'en', fileUrl: '' }); setSchoolIds([]); setClassIds([]); setShowAdd(false);
        load();
        toast.success(`${title} saved`);
        if (onUploaded) onUploaded();
      } catch (err) {
        toast.error(err?.response?.data?.error || err?.message || 'Could not save. Please try again.');
      } finally { setBusy(false); }
      return;
    }
    if (file && file.size > maxMB * 1024 * 1024) return toast.error(`File must be ≤ ${maxMB}MB`);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('title', form.title);
      fd.append('description', form.description);
      fd.append('language', form.language);
      fd.append('schoolIds', JSON.stringify(schoolIds));
      fd.append('classIds', JSON.stringify(classIds));
      if (file) fd.append('file', file);
      await api.post(`${endpoint}/upload`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setForm({ title: '', description: '', language: 'en', fileUrl: '' }); setFile(null); setSchoolIds([]); setClassIds([]); setShowAdd(false);
      load();
      toast.success(`${title} uploaded`);
      if (onUploaded) onUploaded();
    } catch (err) {
      toast.error(err?.response?.data?.error || err?.message || 'Upload failed. Please try again.');
    } finally { setBusy(false); }
  }
  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this document? This can\u2019t be undone.' }))) return;
    const prev = items;
    setItems(items.filter(it => it.id !== id));
    try { await api.delete(`${endpoint}/${id}`); toast.success('Deleted'); }
    catch { setItems(prev); toast.error('Could not delete.'); }
  }

  const toggle = (arr, set, id) => set(arr.includes(id) ? arr.filter(x => x !== id) : [...arr, id]);
  const inp = "border rounded-xl px-3 py-2 text-sm";

  // Inline editor for assigning an existing item to schools (and classes).
  const [showAdd, setShowAdd] = useState(false);
  const [q, setQ] = useState('');
  const [editId, setEditId] = useState(null);
  const [editSchools, setEditSchools] = useState([]);
  const [editClasses, setEditClasses] = useState([]);

  function startEdit(it) {
    setEditId(it.id);
    setEditSchools(asList(it.schools).map(s => s.schoolId || s.school?.id).filter(Boolean));
    setEditClasses(asList(it.classes).map(c => c.classId || c.classLevel?.id).filter(Boolean));
  }
  async function saveEdit(id) {
    try {
      await api.patch(`${endpoint}/${id}`, { schoolIds: editSchools, classIds: editClasses });
      setEditId(null); load();
      toast.success('Assignments saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save assignments.');
    }
  }

  const needle = q.trim().toLowerCase();
  const shownItems = items.filter(it => !needle || String(it.title || '').toLowerCase().includes(needle));
  const unassigned = items.filter(it => asList(it.schools).length === 0).length;

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <h2 className="font-serif text-lg text-ink mb-1">{title}</h2>
      <ListHeader
        hint={linkMode
          ? 'Paste an external link (http/https) and assign it to multiple classes and schools.'
          : `Upload a PDF (≤${maxMB}MB) and assign it to multiple classes and schools.`}
        addLabel={uploadOnly ? null : (linkMode ? '+ Add Link' : '+ Upload Document')} showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {(showAdd || uploadOnly) && (
      <form onSubmit={submit} className="grid gap-3 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Title *" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
          <select value={form.language} onChange={e => setForm({ ...form, language: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
            <option value="en">English</option><option value="ar">Arabic</option><option value="fr">French</option>
          </select>
        </div>
        <input placeholder="Description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
        {linkMode ? (
          <input type="url" inputMode="url" placeholder="Link (https://…) *" value={form.fileUrl} onChange={e => setForm({ ...form, fileUrl: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required />
        ) : (
          <input type="file" accept="application/pdf" onChange={e => setFile(e.target.files[0])} className="text-sm" />
        )}
        <div>
          <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Assign to Schools</span>
          <div className="flex gap-2 flex-wrap">
            {schools.map(s => (
              <button key={s.id} type="button" onClick={() => toggle(schoolIds, setSchoolIds, s.id)}
                className="px-2.5 py-1 rounded-full text-xs font-bold" style={schoolIds.includes(s.id) ? { background: 'var(--sky)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                {s.name}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Assign to Classes {schoolIds.length === 0 && <em style={{ textTransform: 'none', fontWeight: 400 }}>(select schools first)</em>}</span>
          <div className="flex gap-2 flex-wrap max-h-28 overflow-auto">
            {classes.filter(c => schoolIds.includes(c.schoolId)).map(c => (
              <button key={c.id} type="button" onClick={() => toggle(classIds, setClassIds, c.id)}
                className="px-2.5 py-1 rounded-full text-xs font-bold" style={classIds.includes(c.id) ? { background: 'var(--leaf)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                {c.name}{c.school ? ` (${c.school.name})` : ''}
              </button>
            ))}
          </div>
        </div>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? (linkMode ? 'Saving…' : 'Uploading…') : (linkMode ? '+ Add Link & Assign' : '+ Upload & Assign')}</button>
      </form>
      )}

      {!uploadOnly && (
      <div>
        <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search documents…'} count={shownItems.length} noun="items" />
        <Notice>{unassigned > 0 ? `${unassigned} item${unassigned === 1 ? '' : 's'} not assigned to any school` : ''}</Notice>
        {shownItems.map(it => (
          <EntityCard key={it.id}
            title={it.title}
            badges={it.language && <span className="badge badge-info text-xs ml-2">{it.language}</span>}
            warn={asList(it.schools).length === 0} warnLabel="Not assigned"
            meta={<>{asList(it.schools).length} schools · {asList(it.classes).length} classes{it.fileUrl && <> · <a href={fileUrl(it.fileUrl)} target="_blank" rel="noreferrer" style={{ color: 'var(--sky)' }}>📄 PDF</a></>}</>}
            actions={<button aria-label="Remove" type="button" onClick={() => remove(it.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>}
            onManage={() => editId === it.id ? setEditId(null) : startEdit(it)}>
            {editId === it.id && (
              <div className="px-3 pb-3"><div className="p-3 rounded-xl grid gap-3" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
                <div>
                  <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Schools</span>
                  <div className="flex gap-2 flex-wrap">
                    {schools.map(s => (
                      <button key={s.id} type="button" onClick={() => toggle(editSchools, setEditSchools, s.id)}
                        className="px-2.5 py-1 rounded-full text-xs font-bold" style={editSchools.includes(s.id) ? { background: 'var(--sky)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                        {s.name}
                      </button>
                    ))}
                  </div>
                </div>
                {endpoint !== '/formation' && (
                  <div>
                    <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Classes {editSchools.length === 0 && <em style={{ textTransform: 'none', fontWeight: 400 }}>(select schools first)</em>}</span>
                    <div className="flex gap-2 flex-wrap max-h-28 overflow-auto">
                      {classes.filter(c => editSchools.includes(c.schoolId)).map(c => (
                        <button key={c.id} type="button" onClick={() => toggle(editClasses, setEditClasses, c.id)}
                          className="px-2.5 py-1 rounded-full text-xs font-bold" style={editClasses.includes(c.id) ? { background: 'var(--leaf)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                          {c.name}{c.school ? ` (${c.school.name})` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <button onClick={() => saveEdit(it.id)} className="pill-btn pill-btn-primary text-xs justify-self-start">Save assignments</button>
              </div></div>
            )}
          </EntityCard>
        ))}
      </div>
      )}
    </div>
  );
}

export default function DocumentsAdmin({ uploadOnly = false, onUploaded, only = null }) {
  const [schools, setSchools] = useState([]);
  const [classes, setClasses] = useState([]);
  useEffect(() => {
    // Fetch the shared lists once (cached) instead of 3× per DocManager.
    Promise.all([cachedGet('/schools', { params: { paged: 0 } }), cachedGet('/classes')])
      .then(([s, c]) => { setSchools(asList(s)); setClasses(asList(c)); })
      .catch(() => {});
  }, []);
  return (
    <div className="space-y-4">
      {/* `only` = 'curriculum' | 'values' | 'formation' shows just that section's form. */}
      {(!only || only === 'curriculum') && <DocManager title="Curriculum" endpoint="/curriculum-docs" maxMB={12} schools={schools} classes={classes} uploadOnly={uploadOnly} onUploaded={onUploaded} linkMode />}
      {(!only || only === 'values') && <DocManager title="Values Classes" endpoint="/values-classes" maxMB={12} schools={schools} classes={classes} uploadOnly={uploadOnly} onUploaded={onUploaded} />}
      {(!only || only === 'formation') && <DocManager title="Formation" endpoint="/formation" maxMB={12} schools={schools} classes={classes} uploadOnly={uploadOnly} onUploaded={onUploaded} />}
    </div>
  );
}
