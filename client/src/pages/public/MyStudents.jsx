import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { useI18n } from '../../lib/i18n.jsx';
import MyMakeups from '../../components/MyMakeups.jsx';

// "My Students" — teacher sees students in the classes they teach; principal
// sees their whole school; priest and resident see every learner (schools and
// education centers) in their country. Grouped by class; links to student page.
export default function MyStudents() {
  const { t } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');

  useEffect(() => {
    api.get('/my/students')
      .then((r) => setData(r.data))
      .catch(() => setData({ students: [] }))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = data?.students || [];
    return term ? list.filter((s) => (s.fullName || '').toLowerCase().includes(term)) : list;
  }, [data, q]);

  const byClass = useMemo(() => {
    const m = new Map();
    for (const st of filtered) {
      const key = st.classId || '—';
      if (!m.has(key)) m.set(key, { className: st.className || t('Unassigned'), schoolName: st.schoolName, isCenter: st.isCenter, items: [] });
      m.get(key).items.push(st);
    }
    return [...m.values()];
  }, [filtered, t]);

  if (loading) return <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>;
  const total = (data?.students || []).length;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{t('My Place')}</p>
        <h1 className="font-serif text-ink text-2xl mb-1">{t('My Students')}</h1>
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>{t('Students in your scope.')} {total ? `(${total})` : ''}</p>
        {total > 8 && (
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search students…')}
            className="w-full px-3 py-2 rounded-xl text-sm" style={{ border: '1px solid var(--line)', background: 'transparent', color: 'var(--ink)' }} />
        )}
      </div>

      <MyMakeups />

      {!total ? (
        <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          {t('No students are linked to your account yet.')}
        </div>
      ) : !filtered.length ? (
        <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>{t('No matching students.')}</div>
      ) : (
        byClass.map((grp, i) => (
          <div key={i} className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
            <h3 className="font-serif text-ink text-lg mb-1">{grp.isCenter ? '🎓 ' : '🏫 '}{grp.className}</h3>
            {grp.schoolName ? <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>{grp.schoolName}</p> : null}
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
              {grp.items.map((st) => (
                <a key={st.id} href={`/student/${st.id}`} className="p-3 rounded-xl block font-bold text-ink text-sm" style={{ textDecoration: 'none', border: '1px solid var(--line)' }}>
                  {st.fullName}
                </a>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
