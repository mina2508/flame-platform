import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast, confirmDialog } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import Pagination from './Pagination.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';

export default function MedicalTeamAdmin() {
  const [members, setMembers] = useState([]);
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ fullName: '', specialty: '', contact: '', email: '', birthdate: '' });
  const [showAdd, setShowAdd] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);

  async function load(pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ page: pg, perPage: pp });
    if (term) params.append('q', term);
    const { data } = await api.get('/medical-team?' + params.toString());
    if (Array.isArray(data)) { setMembers(data); setTotal(null); }
    else { setMembers(data.items || []); setTotal(data.total ?? null); }
  }
  useEffect(() => { load(); }, [page, perPage]);
  useListRefresh(() => load());
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else load(1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    const emErr = emailError(form.email);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/medical-team', { ...form, birthdate: form.birthdate || null });
      setMembers(prev => [...prev.filter(m => m.id !== data.id), data]);
      setForm({ fullName: '', specialty: '', contact: '', email: '', birthdate: '' });
      toast.success('Member added');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add member.');
    } finally {
      setBusy(false);
    }
  }
  async function toggleAvailable(m) {
    setMembers(prev => prev.map(x => (x.id === m.id ? { ...x, available: !x.available } : x)));
    try { await api.patch(`/medical-team/${m.id}`, { available: !m.available }); }
    catch { setMembers(prev => prev.map(x => (x.id === m.id ? { ...x, available: m.available } : x))); }
  }
  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this member? This can\u2019t be undone.' }))) return;
    const prev = members;
    setMembers(members.filter(m => m.id !== id));
    try { await api.delete(`/medical-team/${id}`); toast.success('Deleted'); }
    catch { setMembers(prev); toast.error('Could not delete.'); }
  }

  const [editId, setEditId] = useState(null);
  const [editF, setEditF] = useState({});
  function startEdit(m) {
    setEditId(m.id);
    setEditF({ fullName: m.fullName || '', specialty: m.specialty || '', contact: m.contact || '', email: m.email || '', birthdate: m.birthdate ? m.birthdate.slice(0,10) : '' });
  }
  async function saveEdit(id) {
    const emErr = emailError(editF.email);
    if (emErr) { toast.error(emErr); return; }
    try {
      const { data } = await api.patch(`/medical-team/${id}`, { ...editF, birthdate: editF.birthdate || null });
      setMembers(prev => prev.map(m => (m.id === id ? { ...m, ...data } : m)));
      setEditId(null);
      toast.success('Changes saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save changes.');
    }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm flex-1 min-w-[120px]";

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>Medical team members. Toggle availability — shown when selecting for missions.</p>
        <button type="button" onClick={() => setShowAdd(s => !s)} className="pill-btn pill-btn-primary text-sm">{showAdd ? 'Close' : '+ Add Member'}</button>
      </div>

      {showAdd && (
      <form onSubmit={add} className="flex gap-2 flex-wrap mb-4 p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <input placeholder="Full name *" value={form.fullName} onChange={e => setForm({ ...form, fullName: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required />
        <input placeholder="Specialty" value={form.specialty} onChange={e => setForm({ ...form, specialty: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
        <input placeholder="Contact" value={form.contact} onChange={e => setForm({ ...form, contact: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
        <input type="email" placeholder="Email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
        <DateField value={form.birthdate} onChange={v => setForm({ ...form, birthdate: v })} max={today} placeholder="Birthdate" />
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save member'}</button>
      </form>
      )}

      {/* Search */}
      <div className="flex items-center gap-3 flex-wrap mb-3">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Search by name or specialty…" className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        <span className="badge badge-info text-xs">{total != null ? total : members.length} members</span>
      </div>

      <div className="space-y-2">
        {members.map(m => (
          <div key={m.id} className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
            {editId === m.id ? (
              <div className="flex gap-2 flex-wrap items-center">
                <input value={editF.fullName} onChange={e => setEditF({ ...editF, fullName: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} placeholder="Full name" />
                <input value={editF.specialty} onChange={e => setEditF({ ...editF, specialty: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} placeholder="Specialty" />
                <input value={editF.contact} onChange={e => setEditF({ ...editF, contact: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} placeholder="Contact" />
                <input type="email" value={editF.email} onChange={e => setEditF({ ...editF, email: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} placeholder="Email" />
                <DateField value={editF.birthdate} onChange={v => setEditF({ ...editF, birthdate: v })} max={today} placeholder="Birthdate" />
                <button onClick={() => saveEdit(m.id)} className="pill-btn pill-btn-primary text-xs">Save</button>
                <button onClick={() => setEditId(null)} className="pill-btn text-xs">Cancel</button>
              </div>
            ) : (
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex-1 min-w-[150px]">
                  <strong className="text-ink text-sm">{m.fullName}</strong>
                  {m.specialty && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{m.specialty}</span>}
                  {m.contact && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>📞 {m.contact}</span>}
                </div>
                <button onClick={() => toggleAvailable(m)} className="px-3 py-1 rounded-full text-xs font-bold"
                  style={m.available
                    ? { background: 'rgba(39,149,106,0.12)', color: 'var(--good)', border: 'none', cursor: 'pointer' }
                    : { background: 'rgba(199,53,53,0.12)', color: 'var(--danger)', border: 'none', cursor: 'pointer' }}>
                  {m.available ? '🟢 Available' : '🔴 Unavailable'}
                </button>
                <button onClick={() => startEdit(m)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Edit</button>
                <button onClick={() => remove(m.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
              </div>
            )}
          </div>
        ))}
        {members.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No members found.</p>}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}
