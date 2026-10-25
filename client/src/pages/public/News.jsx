import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fileUrl } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { SkeletonList } from '../../components/Loader.jsx';

export default function News() {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.get('/news')
      .then(r => { if (active) setItems(r.data); })
      .catch(() => { if (active) setError('Could not load news. Please try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <div className="space-y-6">
      <div className="fade-up">
        <p className="eyebrow">Latest Updates</p>
        <h1 className="font-serif text-ink" style={{ fontSize: 'clamp(1.8rem, 4vw, 2.8rem)' }}>Last News</h1>
        <p className="mt-2" style={{ color: 'var(--muted)' }}>Service updates for our function family.</p>
      </div>

      {loading ? (
        <SkeletonList count={4} />
      ) : error ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div>
      ) : items.length === 0 ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>No news yet.</div>
      ) : (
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
                  {user && <span className="text-xs mt-2 inline-block" style={{ color: 'var(--flame)' }}>View details →</span>}
                </div>
              </div>
            );
            const cls = 'glass-card overflow-hidden fade-up transition-transform hover:-translate-y-1 block';
            const st = { borderRadius: 20, animationDelay: `${i * 0.06}s` };
            return user
              ? <Link key={n.id} to={`/news/${n.id}`} className={cls} style={st}>{inner}</Link>
              : <article key={n.id} className={cls} style={st}>{inner}</article>;
          })}
        </div>
      )}
    </div>
  );
}
