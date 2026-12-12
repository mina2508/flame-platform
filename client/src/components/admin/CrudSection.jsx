import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import Pagination from './Pagination.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';
import { toast, confirmDialog } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import { useListRefresh } from '../../lib/useListRefresh.js';

export default function CrudSection({ title, endpoint, fields, open: openProp, onToggle, detailBase, searchable = true }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({});
  const [showState, setShowState] = useState(false);
  const isControlled = openProp !== undefined;
  const show = isControlled ? openProp : showState;
  const toggleShow = () => { if (isControlled) onToggle?.(); else setShowState(s => !s); };
  const [editId, setEditId] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [q, setQ] = useState('');
  // Server-side pagination (endpoint returns {items,total,page,perPage} when
  // ?page/?perPage are sent; falls back to a plain array otherwise).
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);
  // When detailBase is set, rows link to a detail page instead of inline edit/delete.
  const hasDetail = !!detailBase;

  async function load(pg = page, pp = perPage, term = q) {
    const params = { page: pg, perPage: pp };
    if (term) params.q = term;
    const { data } = await api.get(endpoint, { params });
    if (Array.isArray(data)) { setItems(data); setTotal(null); }
    else { setItems(data.items || []); setTotal(data.total ?? null); }
  }
  useEffect(() => { load(); }, [page, perPage]);
  useListRefresh(() => load());
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => { if (page !== 1) setPage(1); else load(1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  // Validate any field whose key looks like an email.
  function emailFieldError(obj) {
    for (const f of fields) {
      if (/email/i.test(f.key)) {
        const err = emailError(obj[f.key]);
        if (err) return err;
      }
    }
    return null;
  }

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    const emErr = emailFieldError(form);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const { data: created } = await api.post(endpoint, form);
      if (created && created.id) setItems(prev => [...prev, created]);
      else await load();
      setForm({});
      toast.success(`${title.replace(/s$/, '')} added`);
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this item? This can\u2019t be undone.' }))) return;
    const prev = items;
    setItems(items.filter(it => it.id !== id));
    try { await api.delete(`${endpoint}/${id}`); toast.success('Deleted'); }
    catch { setItems(prev); toast.error('Could not delete.'); }
  }

  function startEdit(item) {
    setEditId(item.id);
    const seed = {};
    fields.forEach(f => { seed[f.key] = item[f.key] ?? ''; });
    setEditForm(seed);
  }

  async function saveEdit(id) {
    if (busy) return;
    const emErr = emailFieldError(editForm);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const { data: updated } = await api.patch(`${endpoint}/${id}`, editForm);
      if (updated && updated.id) setItems(prev => prev.map(it => (it.id === id ? { ...it, ...updated } : it)));
      else await load();
      setEditId(null);
      toast.success('Changes saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save changes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      <button onClick={toggleShow} className="w-full text-left font-bold text-ink flex justify-between items-center"
        style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
        <span className="font-serif text-lg">{title}</span>
        <span className="text-sm" style={{ color: 'var(--muted)' }}>{total ?? items.length} items {show ? '▲' : '▼'}</span>
      </button>
      {show && (
        <div className="mt-4 space-y-3">
          <ListHeader hint={hasDetail ? 'Open any item for full details, edit and delete.' : 'Add, edit or remove items.'}
            addLabel={`+ Add ${title.replace(/^\S+\s/, '').replace(/ies$/, 'y').replace(/s$/, '')}`} showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />
          {showAdd && (
          <form onSubmit={add} className="flex gap-2 flex-wrap p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
            {fields.map(f => (
              f.type === 'select' ? (
                <select key={f.key} value={form[f.key] ?? ''} onChange={e => setForm({ ...form, [f.key]: e.target.value })}
                  className="border rounded-xl px-3 py-2 text-sm flex-1 min-w-[120px]" style={{ borderColor: 'var(--line)' }}>
                  <option value="">{f.label}…</option>
                  {f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <input key={f.key} placeholder={f.label} value={form[f.key] || ''}
                  onChange={e => setForm({ ...form, [f.key]: e.target.value })}
                  className="border rounded-xl px-3 py-2 text-sm flex-1 min-w-[120px]" style={{ borderColor: 'var(--line)' }} />
              )
            ))}
            <button disabled={busy} className="pill-btn pill-btn-primary text-sm" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save'}</button>
          </form>
          )}
          {searchable && (
            <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search…'} count={total ?? items.length} noun="items" />
          )}
          {(() => {
            const first = fields[0]?.key;
            const codeKey = fields.find(f => f.key === 'code')?.key;
            const n = codeKey ? items.filter(i => !i[codeKey]).length : 0;
            return n > 0 ? <Notice>{n} {n === 1 ? 'item has' : 'items have'} no {fields.find(f => f.key === codeKey)?.label.toLowerCase()}.</Notice> : null;
          })()}
          <div className="space-y-2">
            {items.map(item => (
              <EntityCard key={item.id}
                title={String(item[fields[0]?.key] ?? '')}
                warn={fields.some(f => f.key === 'code') && !item.code} warnLabel="No code"
                meta={fields.slice(1).map(f => (item[f.key] ? `${f.label}: ${String(item[f.key]).slice(0, 40)}` : '')).filter(Boolean).join(' · ')}
                manageHref={hasDetail ? `${detailBase}/${item.id}` : undefined}
                onManage={!hasDetail ? () => (editId === item.id ? setEditId(null) : startEdit(item)) : undefined}
                actions={!hasDetail ? (
                  <button aria-label="Delete" onClick={() => remove(item.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }} title="Delete">✕</button>
                ) : null}>
                {editId === item.id && (
                  <div className="px-3 pb-3 flex gap-2 flex-wrap items-center">
                    {fields.map(f => (
                      f.type === 'select' ? (
                        <select key={f.key} value={editForm[f.key] ?? ''} onChange={e => setEditForm({ ...editForm, [f.key]: e.target.value })}
                          className="border rounded-lg px-2 py-1 text-sm" style={{ borderColor: 'var(--line)' }}>
                          <option value="">{f.label}…</option>
                          {f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      ) : (
                        <input key={f.key} placeholder={f.label} value={editForm[f.key] ?? ''} onChange={e => setEditForm({ ...editForm, [f.key]: e.target.value })}
                          className="border rounded-lg px-2 py-1 text-sm" style={{ borderColor: 'var(--line)' }} />
                      )
                    ))}
                    <button onClick={() => saveEdit(item.id)} className="pill-btn pill-btn-primary text-xs">Save</button>
                    <button onClick={() => setEditId(null)} className="pill-btn text-xs">Cancel</button>
                  </div>
                )}
              </EntityCard>
            ))}
            {items.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>Nothing here yet.</p>}
          </div>
          <Pagination page={page} perPage={perPage} total={total}
            onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
        </div>
      )}
    </div>
  );
}
