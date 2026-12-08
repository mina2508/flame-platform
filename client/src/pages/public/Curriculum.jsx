import { useEffect, useState, lazy, Suspense } from 'react';
import { api, fileUrl } from '../../api/client.js';
import { SkeletonGrid } from '../../components/Loader.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { can, hasRole } from '../../lib/permissions.js';
import SectionGuide from '../../components/SectionGuide.jsx';
import { toast, confirmDialog } from '../../components/Notify.jsx';

// Managing documents is folded into this page for content roles (no separate
// "Curriculum" entry in the Database tab anymore).
const DocumentsAdmin = lazy(() => import('../../components/admin/DocumentsAdmin.jsx'));

const LANG = { en: 'English', ar: 'Arabic', fr: 'French' };
const TABS = [
  { id: 'curriculum', label: '📚 Curriculum', endpoint: '/curriculum-docs', add: '+ Add curriculum link' },
  { id: 'values', label: '❤ Values Classes', endpoint: '/values-classes', add: '+ Upload values class' },
  { id: 'formation', label: '📖 Formation', endpoint: '/formation', add: '+ Upload formation document' },
];

export default function Curriculum() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const canManage = hasRole(roles, 'admin') || can(roles, 'postNews');
  const [tab, setTab] = useState('curriculum');
  const [items, setItems] = useState([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showUpload, setShowUpload] = useState(false);
  const [openId, setOpenId] = useState(null); // expanded card

  const currentEndpoint = TABS.find(t => t.id === tab)?.endpoint;

  function reload() {
    if (!currentEndpoint) return;
    setLoading(true); setError(null);
    api.get(currentEndpoint)
      .then(r => setItems(Array.isArray(r.data) ? r.data : Array.isArray(r.data?.items) ? r.data.items : []))
      .catch(() => setError('Could not load this category. Please try again.'))
      .finally(() => setLoading(false));
  }
  useEffect(() => { reload(); setOpenId(null); /* eslint-disable-next-line */ }, [tab]);

  async function removeDoc(id) {
    if (!(await confirmDialog({ message: 'Delete this document? This can\u2019t be undone.' }))) return;
    try { await api.delete(`${currentEndpoint}/${id}`); toast.success('Deleted'); reload(); }
    catch { toast.error('Could not delete.'); }
  }

  const filtered = q
    ? items.filter(c => (c.description || c.title || '').toLowerCase().includes(q.toLowerCase()))
    : items;

  return (
    <div className="space-y-6">
      <SectionGuide section="curriculum" />

      <div className="fade-up">
        <p className="eyebrow">FLAME Public Library</p>
        <h1 className="font-serif text-ink" style={{ fontSize: 'clamp(1.8rem, 4vw, 2.8rem)' }}>Library</h1>
        <p className="mt-2" style={{ color: 'var(--muted)' }}>Browse curriculum, values classes, and formation materials.</p>
      </div>

      {/* Tabs */}
      <div className="glass-card p-2 flex gap-2 flex-wrap fade-up" style={{ borderRadius: 16 }}>
        {TABS.map(t => (
          <button key={t.id} onClick={() => { setTab(t.id); setQ(''); setShowUpload(false); }}
            className="px-4 py-2 rounded-xl text-sm font-bold transition-all"
            style={tab === t.id
              ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
              : { background: 'transparent', color: 'var(--ink)', border: 'none', cursor: 'pointer' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Add button for the CURRENT tab only — opens just that section's form. */}
      {canManage && (
        <div className="fade-up">
          <button onClick={() => setShowUpload((s) => !s)} className="pill-btn pill-btn-primary text-sm">
            {showUpload ? 'Cancel' : TABS.find((t) => t.id === tab)?.add}
          </button>
          {showUpload && (
            <div className="mt-3">
              <Suspense fallback={<div className="glass-card p-4 text-center text-sm" style={{ borderRadius: 16, color: 'var(--muted)' }}>Loading…</div>}>
                <DocumentsAdmin uploadOnly only={tab} onUploaded={() => { setShowUpload(false); reload(); }} />
              </Suspense>
            </div>
          )}
        </div>
      )}

      {/* Search */}
      <div className="glass-card p-4 fade-up flex items-center gap-4 flex-wrap" style={{ borderRadius: 20, animationDelay: '0.1s' }}>
        <input placeholder="🔍 Search by title or description..." value={q} onChange={e => setQ(e.target.value)}
          className="flex-1 min-w-[200px] px-4 py-2.5 rounded-full border text-sm outline-none focus:ring-2 focus:ring-sky/30"
          style={{ borderColor: 'var(--line)', background: '#fff' }} />
        {q && <button onClick={() => setQ('')} className="text-sm font-bold" style={{ color: 'var(--danger)' }}>Clear</button>}
        <div className="text-xs" style={{ color: 'var(--muted)' }}>
          <strong className="text-ink">{filtered.length}</strong> files
        </div>
      </div>

      {/* List */}
      {loading && <SkeletonGrid count={6} />}

      {!loading && error && (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div>
      )}

      {!loading && !error && filtered.length === 0 && (
        <div className="p-6 rounded-2xl border text-center" style={{ borderColor: 'var(--line)', borderStyle: 'dashed', color: 'var(--muted)' }}>
          No files yet in this category.
        </div>
      )}

      {!loading && !error && (
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((c, i) => {
          const open = openId === c.id;
          return (
          <div key={c.id} className="glass-card p-5 fade-up transition-transform"
            style={{ borderRadius: 20, animationDelay: `${i * 0.04}s` }}>
            <button onClick={() => setOpenId(open ? null : c.id)} className="w-full text-left" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
              <span className="badge text-xs" style={{ color: 'var(--flame-deep)', background: '#fff2ec' }}>PDF</span>
              <h3 className="font-bold mt-3 text-ink">{c.title}</h3>
              {c.language && <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>{LANG[c.language] || c.language}</p>}
              {!open && c.description && <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--muted)' }}>{c.description}</p>}
              <span className="text-xs mt-2 inline-block" style={{ color: 'var(--flame)' }}>{open ? 'Hide details ▲' : 'View details ▼'}</span>
            </button>

            {open && (
              <div className="mt-3 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
                {c.description && <p className="text-sm" style={{ color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>{c.description}</p>}
                {(Array.isArray(c.schools) && c.schools.length > 0 || Array.isArray(c.classes) && c.classes.length > 0) && (
                  <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
                    {Array.isArray(c.schools) ? c.schools.length : 0} schools · {Array.isArray(c.classes) ? c.classes.length : 0} classes
                  </p>
                )}
                {c.fileUrl && (
                  <a href={fileUrl(c.fileUrl)} target="_blank" rel="noopener noreferrer" className="inline-block mt-3 pill-btn text-sm">Open PDF →</a>
                )}
                {canManage && (
                  <div className="flex gap-2 mt-3">
                    <DocEdit endpoint={currentEndpoint} doc={c} onSaved={reload} />
                    <button onClick={() => removeDoc(c.id)} className="pill-btn text-sm" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}>🗑 Delete</button>
                  </div>
                )}
              </div>
            )}
          </div>
          );
        })}
      </div>
      )}
    </div>
  );
}

// Inline edit for a document's title/description/language (content roles).
function DocEdit({ endpoint, doc, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ title: doc.title || '', description: doc.description || '', language: doc.language || 'en' });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  async function save() {
    if (!f.title.trim()) return toast.error('Title is required');
    setBusy(true);
    try { await api.patch(`${endpoint}/${doc.id}`, f); toast.success('Changes saved'); setEditing(false); onSaved?.(); }
    catch (e) { toast.error(e.response?.data?.error || 'Could not save.'); }
    finally { setBusy(false); }
  }

  if (!editing) return <button onClick={() => setEditing(true)} className="pill-btn text-sm">✎ Edit</button>;

  return (
    <div className="glass-card p-3 mt-1 w-full space-y-2" style={{ borderRadius: 14 }}>
      <input className={inp} style={st} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Title" />
      <textarea className={inp} style={st} rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Description" />
      <select className={inp} style={st} value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>
        <option value="en">English</option>
        <option value="ar">Arabic</option>
        <option value="fr">French</option>
      </select>
      <div className="flex gap-2">
        <button onClick={save} disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : 'Save'}</button>
        <button onClick={() => setEditing(false)} className="pill-btn text-sm">Cancel</button>
      </div>
    </div>
  );
}
