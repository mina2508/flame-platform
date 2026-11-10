import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { useI18n } from '../../lib/i18n.jsx';

// "My Classes" — teacher sees the classes they teach (homeroom, subject
// assignment, timetable slots); principal sees their whole school; priest and
// resident see every class in their country. Grouped by school; each row links
// to the class detail page.
export default function MyClasses() {
  const { t } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/my/classes')
      .then((r) => setData(r.data))
      .catch(() => setData({ classes: [] }))
      .finally(() => setLoading(false));
  }, []);

  const bySchool = useMemo(() => {
    const m = new Map();
    for (const cl of (data?.classes || [])) {
      const key = cl.schoolId || '—';
      if (!m.has(key)) m.set(key, { name: cl.schoolName || t('Unassigned'), isCenter: cl.isCenter, items: [] });
      m.get(key).items.push(cl);
    }
    return [...m.values()];
  }, [data, t]);

  if (loading) return <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>;
  const total = (data?.classes || []).length;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{t('My Place')}</p>
        <h1 className="font-serif text-ink text-2xl mb-1">{t('My Classes')}</h1>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>{t('Classes in your scope — open one for subjects, timetable and grades.')}</p>
      </div>

      {!total ? (
        <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          {t('No classes are linked to your account yet.')}
        </div>
      ) : (
        bySchool.map((grp, i) => (
          <div key={i} className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
            <h3 className="font-serif text-ink text-lg mb-3">{grp.isCenter ? '🎓 ' : '🏫 '}{grp.name}</h3>
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
              {grp.items.map((cl) => (
                <a key={cl.id} href={`/class/${cl.id}`} className="p-3 rounded-xl block" style={{ textDecoration: 'none', border: '1px solid var(--line)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-ink text-sm">{cl.name}</span>
                    {cl.levelLabel ? <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'var(--line)', color: 'var(--muted)' }}>{cl.levelLabel}</span> : null}
                  </div>
                  <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>{cl.studentCount} {t('students')}</p>
                </a>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
