import { useEffect, useRef, useState, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, fileUrl } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { useI18n } from '../../lib/i18n.jsx';
import { SkeletonList } from '../../components/Loader.jsx';
import { can } from '../../lib/permissions.js';
import SectionGuide from '../../components/SectionGuide.jsx';

// Creating/editing opens in a modal via the "+ New" button or an ?edit=<id>
// link from the detail page — the page itself stays a clean browse view.
const EditorModal = lazy(() => import('../../components/admin/EditorModal.jsx'));

const PER_PAGE = 10;

export default function News() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const canManage = can(roles, 'postNews');
  const { t } = useI18n();
  const [sp, setSp] = useSearchParams();
  // Editor modal: { editId } (edit) or { editId:null } (new); null = closed.
  const [editor, setEditor] = useState(null);
  // Open editor in edit mode when arriving with ?edit=<id> (from detail page).
  useEffect(() => {
    const id = sp.get('edit');
    if (id && canManage) setEditor({ editId: id });
    // eslint-disable-next-line
  }, []);
  function closeEditor() {
    setEditor(null);
    if (sp.get('edit')) { sp.delete('edit'); setSp(sp, { replace: true }); }
    setPage(1);
    load(1, q, false);
  }
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const timer = useRef(null);

  function load(pageNum, term, append) {
    // Clear any prior error on a fresh load so a stale failure never flashes.
    if (append) setLoadingMore(true); else { setLoading(true); setError(null); }
    api.get('/news', { params: { page: pageNum, perPage: PER_PAGE, q: term || undefined } })
      .then((r) => {
        const data = r.data || {};
        const newItems = data.items || [];
        setTotal(data.total || 0);
        setItems((prev) => (append ? [...prev, ...newItems] : newItems));
      })
      .catch(() => setError('Could not load news. Please try again.'))
      .finally(() => { setLoading(false); setLoadingMore(false); });
  }

  // One fetch on mount (handled by the debounced effect, which runs the first
  // load immediately) — no separate mount fetch, to avoid a double-fetch race
  // that could flash the error branch.
  const firstRun = useRef(true);
  useEffect(() => {
    clearTimeout(timer.current);
    const run = () => { setPage(1); load(1, q, false); };
    if (firstRun.current) { firstRun.current = false; run(); }
    else { timer.current = setTimeout(run, 300); }
    return () => clearTimeout(timer.current);
  }, [q]);

  function loadMore() { const next = page + 1; setPage(next); load(next, q, true); }

  const inp = 'px-3 py-2 rounded-full border text-sm outline-none';

  return (
    <div className="space-y-6">
      <SectionGuide section="news" />

      <div className="fade-up flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Latest Updates</p>
          <h1 className="font-serif text-ink" style={{ fontSize: 'clamp(1.8rem, 4vw, 2.8rem)' }}>{t('News')}</h1>
          <p className="mt-2" style={{ color: 'var(--muted)' }}>{t('Announcements and updates from across the schools.')}</p>
        </div>
        <div className="flex items-center gap-2">
          <input className={inp} style={{ borderColor: 'var(--line)', minWidth: 220 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search')} />
          {canManage && (
            <button onClick={() => setEditor({ editId: null })} className="pill-btn pill-btn-primary text-sm whitespace-nowrap">+ New</button>
          )}
        </div>
      </div>

      {editor && (
        <Suspense fallback={null}>
          <EditorModal kind="news" startInEditId={editor.editId} onClose={closeEditor} />
        </Suspense>
      )}

      {loading ? (
        <SkeletonList count={4} />
      ) : error ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div>
      ) : items.length === 0 ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>No news found.</div>
      ) : (
        <>
          <div className="space-y-5">
            {items.map((n, i) => {
              const inner = (
                <div className="grid md:grid-cols-[auto_1fr]">
                  {n.imageUrl && (
                    <img src={fileUrl(n.imageUrl)} alt={n.title} loading="lazy" decoding="async" className="w-full md:w-64 h-52 md:h-full object-cover" />
                  )}
                  <div className="p-5">
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>{n.postDate?.slice(0, 10)}</p>
                    <h2 className="font-serif font-bold text-ink mt-1" style={{ fontSize: '1.3rem' }}>{n.title}</h2>
                    <p className="text-sm mt-3 leading-relaxed" style={{ color: 'var(--muted)' }}>{n.body}</p>
                    <span className="text-xs mt-2 inline-block" style={{ color: 'var(--flame)' }}>View details →</span>
                  </div>
                </div>
              );
              const cls = 'glass-card overflow-hidden fade-up transition-transform hover:-translate-y-1 block';
              const st = { borderRadius: 20, animationDelay: `${(i % PER_PAGE) * 0.05}s` };
              return <Link key={n.id} to={`/news/${n.id}`} className={cls} style={st}>{inner}</Link>;
            })}
          </div>
          <div className="text-center">
            <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>Showing {items.length} of {total}</p>
            {items.length < total && (
              <button onClick={loadMore} disabled={loadingMore} className="pill-btn text-sm">{loadingMore ? 'Loading…' : 'Load more'}</button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
