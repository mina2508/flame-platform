import { useEffect, useRef, useState, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, fileUrl } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { useI18n } from '../../lib/i18n.jsx';
import { SkeletonGrid } from '../../components/Loader.jsx';
import { can } from '../../lib/permissions.js';
import SectionGuide from '../../components/SectionGuide.jsx';

// Creating/editing opens in a modal via "+ New" or an ?edit=<id> link.
const EditorModal = lazy(() => import('../../components/admin/EditorModal.jsx'));

const PER_PAGE = 12;

export default function Activities() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const canManage = can(roles, 'postNews');
  const { t } = useI18n();
  const [sp, setSp] = useSearchParams();
  const [editor, setEditor] = useState(null);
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

  // Load a page; append when page>1, replace otherwise. Always clears any prior
  // error at the start so a stale failure never flashes over a successful load.
  function load(pageNum, term, append) {
    if (append) setLoadingMore(true); else { setLoading(true); setError(null); }
    api.get('/activities', { params: { page: pageNum, perPage: PER_PAGE, q: term || undefined }, latest: 'activities' })
      .then((r) => {
        const data = r.data || {};
        const newItems = data.items || [];
        setTotal(data.total || 0);
        setItems((prev) => (append ? [...prev, ...newItems] : newItems));
      })
      .catch(() => setError('Could not load activities. Please try again.'))
      .finally(() => { setLoading(false); setLoadingMore(false); });
  }

  // Single source of loading: the debounced effect below fires on mount too, so
  // we don't add a separate mount fetch (that caused a double-fetch race that
  // could momentarily flash the error branch).
  // Debounced in-list search → resets to page 1. Runs immediately on mount
  // (no debounce for the first load) and after 300ms on subsequent keystrokes.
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
      <SectionGuide section="activities" />

      <div className="fade-up flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Latest Activities</p>
          <h1 className="font-serif text-ink" style={{ fontSize: 'clamp(1.8rem, 4vw, 2.8rem)' }}>{t('Activities')}</h1>
          <p className="mt-2" style={{ color: 'var(--muted)' }}>{t('News and happenings from across the schools.')}</p>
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
          <EditorModal kind="activity" startInEditId={editor.editId} onClose={closeEditor} />
        </Suspense>
      )}

      {loading ? (
        <SkeletonGrid count={6} />
      ) : error ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div>
      ) : items.length === 0 ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>No activities found.</div>
      ) : (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((a, i) => {
              const img = a.localPath || a.imageUrl;
              const inner = (
                <>
                  {img && (
                    <div className="overflow-hidden h-52">
                      <img src={fileUrl(img)} alt={a.title || a.caption} loading="lazy" decoding="async" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110" />
                    </div>
                  )}
                  <div className="p-4">
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>{String(a.activityDate || '').slice(0, 10)}</p>
                    <p className="font-bold text-sm mt-1 text-ink">{a.title || a.caption}</p>
                    <span className="text-xs mt-1 inline-block" style={{ color: 'var(--flame)' }}>View details →</span>
                  </div>
                </>
              );
              const cls = 'glass-card overflow-hidden fade-up group transition-transform hover:-translate-y-1 block';
              const st = { borderRadius: 20, animationDelay: `${(i % PER_PAGE) * 0.04}s` };
              return <Link key={a.id} to={`/activity/content/${a.id}`} className={cls} style={st}>{inner}</Link>;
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
