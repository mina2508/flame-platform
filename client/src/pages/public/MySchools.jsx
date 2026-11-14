import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useI18n } from '../../lib/i18n.jsx';

// "My School(s)" — teacher/principal see their own school; priest/resident see
// every school and education center in their country. Read-only; each card deep
// links into the (already scope-guarded) school detail page.
export default function MySchools() {
  const { t } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/my/schools')
      .then((r) => setData(r.data))
      .catch(() => setData({ schools: [] }))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>;
  const schools = data?.schools || [];
  const single = schools.length === 1;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{t('My Place')}</p>
        <h1 className="font-serif text-ink text-2xl mb-1">{t('My Schools')}</h1>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          {single ? t('Your school — open it for full details.') : t('Schools and education centers in your scope.')}
        </p>
      </div>

      {!schools.length ? (
        <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          {t('No schools are linked to your account yet.')}
        </div>
      ) : (
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {schools.map((s) => (
            <a key={s.id} href={`/my-school/${s.id}`} className="glass-card p-5 fade-up block" style={{ borderRadius: 18, textDecoration: 'none' }}>
              <div className="flex items-center gap-2 mb-1">
                <span style={{ fontSize: '1.3rem' }}>{s.isCenter ? '🎓' : '🏫'}</span>
                <h3 className="font-serif text-ink text-lg">{s.name}</h3>
              </div>
              <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>
                {s.isCenter ? t('Education Center') : t('School')}{s.region ? ` · ${s.region}` : ''}{s.country ? ` · ${s.country}` : ''}
              </p>
              <div className="flex gap-4 text-sm" style={{ color: 'var(--ink)' }}>
                <span>{s.classCount} {t('classes')}</span>
                <span>{s.studentCount} {t('students')}</span>
              </div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
