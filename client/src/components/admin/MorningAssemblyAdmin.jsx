import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';
import { toast, confirmDialog } from '../Notify.jsx';

const SECTIONS = [
  { key: 'openingPrayer', label: 'Opening Prayer' },
  { key: 'physicalExercise', label: 'Physical Exercise' },
  { key: 'radio', label: 'Radio' },
  { key: 'nationalAnthem', label: 'National Anthem' },
  { key: 'inspection', label: 'Inspection' },
  { key: 'announcement', label: 'Announcement' },
];

export default function MorningAssemblyAdmin() {
  const [items, setItems] = useState([]);
  const [q, setQ] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [schools, setSchools] = useState([]);
  const [form, setForm] = useState({ schoolId: '', date: '' });
  const [texts, setTexts] = useState({});
  const [files, setFiles] = useState({});

  async function load() {
    const [items, schools] = await Promise.all([
      api.get('/morning-assembly').then(r => r.data),
      cachedGet('/schools', { params: { paged: 0 } }),
    ]);
    const asList = (d) => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : []);
    setItems(asList(items)); setSchools(asList(schools));
  }
  useEffect(() => { load(); }, []);

  async function submit(e) {
    e.preventDefault();
    if (!form.schoolId) return toast.error('Select a school');
    const fd = new FormData();
    fd.append('schoolId', form.schoolId);
    fd.append('date', form.date || new Date().toISOString().slice(0, 10));
    let tooBig = false;
    SECTIONS.forEach(s => {
      if (texts[s.key]) fd.append(s.key, texts[s.key]);
      if (files[s.key]) {
        if (files[s.key].size > 2 * 1024 * 1024) { toast.error(`${s.label} file must be ≤ 2MB`); tooBig = true; return; }
        fd.append(`${s.key}File`, files[s.key]);
      }
    });
    if (tooBig) return;
    try {
      await api.post('/morning-assembly', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setForm({ schoolId: '', date: '' }); setTexts({}); setFiles({}); setShowAdd(false);
      load();
      toast.success('Morning assembly saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save.');
    }
  }
  async function remove(id) { if (await confirmDialog({ message: 'Delete this entry? This can\u2019t be undone.' })) { await api.delete(`/morning-assembly/${id}`); load(); toast.success('Deleted'); } }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const schoolName = (id) => schools.find(s => s.id === id)?.name || id;
  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter(a => String(schoolName(a.schoolId)).toLowerCase().includes(needle)) : items;

  return (
    <div>
      <ListHeader hint="Each section accepts text OR a file (≤2MB). Select a school and date, fill the sections, and submit."
        addLabel="+ Add Morning Assembly" showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {showAdd && (
      <form onSubmit={submit} className="grid gap-3 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <select value={form.schoolId} onChange={e => setForm({ ...form, schoolId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required>
            <option value="">School * ...</option>
            {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <DateField value={form.date} onChange={v => setForm({ ...form, date: v })} placeholder="Date" />
        </div>

        {SECTIONS.map(s => (
          <div key={s.key} className="rounded-xl p-3" style={{ background: '#fff', border: '1px solid var(--line)' }}>
            <label className="text-xs font-black uppercase block mb-2" style={{ color: 'var(--muted)' }}>{s.label}</label>
            <div className="flex gap-2 flex-wrap items-start">
              <textarea placeholder={`${s.label} text...`} value={texts[s.key] || ''} onChange={e => setTexts({ ...texts, [s.key]: e.target.value })}
                className={`${inp} flex-1 min-w-[200px]`} rows={2} style={{ borderColor: 'var(--line)' }} />
              <div className="text-xs" style={{ color: 'var(--muted)' }}>
                <span>or file (≤2MB):</span>
                <input type="file" onChange={e => setFiles({ ...files, [s.key]: e.target.files[0] })} className="block mt-1" />
              </div>
            </div>
          </div>
        ))}

        <button className="pill-btn pill-btn-primary text-sm justify-self-start">+ Create Morning Assembly</button>
      </form>
      )}

      <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search by school…'} count={shown.length} noun="entries" />

      <div className="space-y-2">
        {shown.map(a => (
          <EntityCard key={a.id}
            title={`☀ ${schoolName(a.schoolId)}`}
            meta={a.date?.slice(0, 10)}
            chips={SECTIONS.filter(s => a[s.key] || a[`${s.key}File`]).map(s => `${s.label}${a[`${s.key}File`] ? ' 📎' : ''}`)}
            actions={<button onClick={() => remove(a.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }} title="Delete entry">✕</button>} />
        ))}
        {items.length > 0 && shown.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No entries match your search.</p>}
        {items.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No morning assembly entries yet.</p>}
      </div>
    </div>
  );
}
