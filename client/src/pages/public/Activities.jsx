import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fileUrl } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { SkeletonGrid } from '../../components/Loader.jsx';

export default function Activities() {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.get('/activities')
      .then(r => { if (active) setItems(r.data); })
      .catch(() => { if (active) setError('Could not load activities. Please try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <div className="space-y-6">
      <div className="fade-up">
        <p className="eyebrow">Latest Activities</p>
        <h1 className="font-serif text-ink" style={{ fontSize: 'clamp(1.8rem, 4vw, 2.8rem)' }}>Activities</h1>
        <p className="mt-2" style={{ color: 'var(--muted)' }}>Joyful moments from our function family.</p>
      </div>

      {loading ? (
        <SkeletonGrid count={6} />
      ) : error ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div>
      ) : items.length === 0 ? (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>No activities yet.</div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((a, i) => {
            const img = a.localPath || a.imageUrl;
            const inner = (
              <>
                {img && (
                  <div className="overflow-hidden h-52">
                    <img src={fileUrl(img)} alt={a.title || a.caption} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110" />
                  </div>
                )}
                <div className="p-4">
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>{String(a.activityDate || '').slice(0, 10)}</p>
                  <p className="font-bold text-sm mt-1 text-ink">{a.title || a.caption}</p>
                  {user && <span className="text-xs mt-1 inline-block" style={{ color: 'var(--flame)' }}>View details →</span>}
                </div>
              </>
            );
            const cls = 'glass-card overflow-hidden fade-up group transition-transform hover:-translate-y-1 block';
            const st = { borderRadius: 20, animationDelay: `${i * 0.06}s` };
            return user
              ? <Link key={a.id} to={`/activity/content/${a.id}`} className={cls} style={st}>{inner}</Link>
              : <div key={a.id} className={cls} style={st}>{inner}</div>;
          })}
        </div>
      )}
    </div>
  );
}
