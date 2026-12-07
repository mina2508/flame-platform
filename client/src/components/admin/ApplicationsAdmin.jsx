import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';

export default function ApplicationsAdmin() {
  const [q, setQ] = useState('');
  const [apps, setApps] = useState([]);
  const [fields, setFields] = useState([]);

  async function load() {
    const [a, f] = await Promise.all([api.get('/applications'), api.get('/form-fields/all')]);
    setApps(a.data); setFields(f.data);
  }
  useEffect(() => { load(); }, []);

  async function remove(id) { if (await confirmDialog({ message: 'Delete this application? This can\u2019t be undone.' })) { await api.delete(`/applications/${id}`); load(); toast.success('Deleted'); } }

  function renderVal(v) {
    if (v === true) return '✓ Yes';
    if (v === false) return '✗ No';
    return String(v ?? '—');
  }

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? apps.filter(a => fields.some(f => String(renderVal(a.values?.[f.key])).toLowerCase().includes(needle)))
    : apps;

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <ListHeader hint="Submissions from the public Apply form. Review them here." />

      {apps.length === 0 ? (
        <div className="p-6 rounded-2xl border text-center" style={{ borderColor: 'var(--line)', borderStyle: 'dashed', color: 'var(--muted)' }}>
          No applications yet. Submissions from the public "Apply" form will appear here.
        </div>
      ) : (
        <>
          <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search applications\u2026'} count={shown.length} noun="applications" />
          <div className="space-y-2">
            {shown.map(a => (
              <EntityCard key={a.id}
                title={String(renderVal(a.values?.[fields[0]?.key]))}
                meta={new Date(a.submittedAt).toLocaleString()}
                actions={<button onClick={() => remove(a.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕ Delete</button>}>
                <div className="px-3 pb-3 grid sm:grid-cols-2 gap-2">
                  {fields.map(f => (
                    <div key={f.id} className="text-sm">
                      <span className="text-xs font-black uppercase block" style={{ color: 'var(--muted)' }}>{f.label}</span>
                      <span className="text-ink">{renderVal(a.values?.[f.key])}</span>
                    </div>
                  ))}
                </div>
              </EntityCard>
            ))}
            {shown.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No applications match your search.</p>}
          </div>
        </>
      )}
    </div>
  );
}
