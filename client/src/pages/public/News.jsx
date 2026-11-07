import { useEffect, useRef, useState, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { api, fileUrl } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { useI18n } from '../../lib/i18n.jsx';
import { SkeletonList } from '../../components/Loader.jsx';
import { can } from '../../lib/permissions.js';
import SectionGuide from '../../components/SectionGuide.jsx';

// Managing (create/edit/delete) is folded into this page for content roles —
// there is no separate "Post News" admin tab anymore.
const ContentEditor = lazy(() => import('../../components/admin/ContentEditor.jsx'));

const PER_PAGE = 10;

export default function News() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const canManage = can(roles, 'postNews');
  const { t } = useI18n();
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const timer = useRef(null);

  function load(pageNum, term, append) {
    if (append) setLoadingMore(true); else setLoading(true);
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

  useEffect(() => { load(1, '', false); }, []);
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setPage(1); load(1, q, false); }, 300);
    return () => clearTimeout(timer.current);
  }, [q]);

  function loadMore() { const next = page + 1; setPage(next); load(next, q, true); }

  const inp = 'px-3 py-2 rounded-full border text-sm outline-none';

  return (
    <div className="space-y-6">
      <SectionGuide section="news" />

      {/* Content roles manage news right here (create/edit/delete + AI drafts). */}
      {canManage && (
        <Suspense fallback={<div className="glass-card p-4 text-center text-sm" style={{ borderRadius: 16, color: 'var(--muted)' }}>Loading editor…</div>}>
          <ContentEditor kind="news" />
        </Suspense>
      )}

      <div className="fade-up flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Latest Updates</p>
          <h1 className="font-serif text-ink" style={{ fontSize: 'clamp(1.8rem, 4vw, 2.8rem)' }}>{t('page.news.title')}</h1>
          <p className="mt-2" style={{ color: 'var(--muted)' }}>{t('page.news.subtitle')}</p>
        </div>
        <input className={inp} style={{ borderColor: 'var(--line)', minWidth: 220 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('nav.search')} />
      </div>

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
                    <img src={fileUrl(n.imageUrl)} alt={n.title} className="w-full md:w-64 h-52 md:h-full object-cover" />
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
