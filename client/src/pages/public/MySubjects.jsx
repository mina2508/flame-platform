import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { useI18n } from '../../lib/i18n.jsx';
import MyMakeups from '../../components/MyMakeups.jsx';

// "My Subjects" — teacher only. The class-subjects they are assigned to teach
// (ClassSubjectTeacher), with the linked curriculum document when one is set.
// Each card links to the class detail page; the curriculum opens in a new tab.
export default function MySubjects() {
  const { t } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/my/subjects')
      .then((r) => setData(r.data))
      .catch(() => setData({ subjects: [] }))
      .finally(() => setLoading(false));
  }, []);

  const byClass = useMemo(() => {
    const m = new Map();
    for (const sj of (data?.subjects || [])) {
      const key = sj.classId || '—';
      if (!m.has(key)) m.set(key, { classId: sj.classId, className: sj.className || t('Unassigned'), schoolName: sj.schoolName, items: [] });
      m.get(key).items.push(sj);
    }
    return [...m.values()];
  }, [data, t]);

  if (loading) return <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>;
  const total = (data?.subjects || []).length;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{t('My Place')}</p>
        <h1 className="font-serif text-ink text-2xl mb-1">{t('My Subjects')}</h1>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>{t('Subjects you are assigned to teach, with their curriculum.')}</p>
      </div>

      <MyMakeups />

      {!total ? (
        <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          {t('You have no assigned subjects yet.')}
        </div>
      ) : (
        byClass.map((grp, i) => (
          <div key={i} className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-serif text-ink text-lg">
                {grp.classId ? <a href={`/class/${grp.classId}`} style={{ color: 'var(--sky)', textDecoration: 'none' }}>{grp.className}</a> : grp.className}
              </h3>
              {grp.schoolName ? <span className="text-xs" style={{ color: 'var(--muted)' }}>{grp.schoolName}</span> : null}
            </div>
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
              {grp.items.map((sj) => (
                <div key={sj.classSubjectId} className="p-3 rounded-xl" style={{ border: '1px solid var(--line)' }}>
                  <div className="font-bold text-ink text-sm mb-1">{sj.subjectName}
                    {sj.semester && <span className="badge ml-1" style={{ background: sj.semester.finalized ? '#f1f1f1' : '#eef3f7', color: 'var(--ink)', fontWeight: 600 }}>{sj.semester.name}{sj.semester.finalized ? ' 🔒' : ''}</span>}
                  </div>
                  {sj.curriculum ? (
                    sj.curriculum.fileUrl ? (
                      <a href={sj.curriculum.fileUrl} target="_blank" rel="noreferrer" className="text-xs" style={{ color: 'var(--sky)' }}>
                        📄 {sj.curriculum.title || t('Curriculum')}
                      </a>
                    ) : (
                      <span className="text-xs" style={{ color: 'var(--muted)' }}>📄 {sj.curriculum.title || t('Curriculum')}</span>
                    )
                  ) : (
                    <span className="text-xs" style={{ color: 'var(--muted)' }}>{t('No curriculum linked')}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
