import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useI18n } from '../../lib/i18n.jsx';

// "My Schools" — the PICKER screen. Teacher/principal see their one school;
// priest/resident see every school and education center in their country,
// grouped by kind. Picking one opens the My School workspace (/my-school/:id);
// the picker and the workspace are two separate screens (role-based-views UX).
export default function MySchools() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/my/schools')
      .then((r) => setData(r.data))
      .catch(() => setData({ schools: [] }))
      .finally(() => setLoading(false));
  }, []);

  // Redirect from an effect (never navigate during render); hook sits above all early returns.
  const singleId = !loading && data?.schools?.length === 1 ? data.schools[0].id : null;
  useEffect(() => { if (singleId != null) navigate(`/my-school/${singleId}`, { replace: true }); }, [singleId, navigate]);

  if (loading) return <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>;

  const schools = data?.schools || [];
  const institutions = schools.filter((s) => !s.isCenter);
  const centers = schools.filter((s) => s.isCenter);

  // A single-institution user (teacher/principal) skips the picker entirely.
  if (singleId != null) return null;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{t('My Place')}</p>
        <h1 className="font-serif text-ink text-2xl mb-1">{t('My Schools')}</h1>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          {t('Pick an institution to open its workspace. You can switch between them from inside.')}
        </p>
      </div>

      {!schools.length ? (
        <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          {t('No schools are linked to your account yet.')}
        </div>
      ) : (
        <>
          <Group label={`🏫 ${t('Schools')}`} items={institutions} onOpen={(id) => navigate(`/my-school/${id}`)} />
          <Group label={`🎓 ${t('Education Centers')}`} items={centers} onOpen={(id) => navigate(`/my-school/${id}`)} />
        </>
      )}
    </div>
  );
}

function Group({ label, items, onOpen }) {
  if (!items.length) return null;
  return (
    <div className="fade-up">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs font-black uppercase" style={{ color: 'var(--muted)', letterSpacing: '0.06em' }}>{label}</span>
        <span className="flex-1 h-px" style={{ background: 'var(--line)' }} />
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
        {items.map((s) => (
          <button
            key={s.id}
            onClick={() => onOpen(s.id)}
            className="glass-card p-4 flex items-center gap-3 text-left transition-all"
            style={{ borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: '#fff' }}
            onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 8px 20px rgba(31,45,61,.08)'; e.currentTarget.style.borderColor = '#f0c8b8'; }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = ''; e.currentTarget.style.borderColor = 'var(--line)'; }}
          >
            <span className="flex items-center justify-center shrink-0"
              style={{ width: 40, height: 40, borderRadius: 11, fontSize: '1.25rem', background: s.isCenter ? '#eaf3fb' : '#fff2ec', border: `1px solid ${s.isCenter ? '#c9e0f3' : '#f3d6c9'}` }}>
              {s.isCenter ? '🎓' : '🏫'}
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-ink" style={{ fontSize: '.95rem', lineHeight: 1.1 }}>{s.name}</span>
              <span className="block text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                {s.isCenter ? 'Education Center' : 'School'}{s.region ? ` · ${s.region}` : ''}{s.country ? ` · ${s.country}` : ''} · {s.classCount} {s.isCenter ? 'courses' : 'classes'}
              </span>
            </span>
            <span className="ml-auto" style={{ color: 'var(--muted)' }}>›</span>
          </button>
        ))}
      </div>
    </div>
  );
}
