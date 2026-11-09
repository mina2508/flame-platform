import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useI18n } from '../../lib/i18n.jsx';

// "Needs attention" panel (requirements §12), shown on the admin home after
// login. Role-specific, scope-limited items from /api/attention. Hidden when
// there's nothing to flag. Items are clickable: a per-school item opens that
// school; an admin country roll-up expands to list the exact schools (each
// clickable to its detail page).
export default function NeedsAttention() {
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  const [data, setData] = useState(null);
  const [openIdx, setOpenIdx] = useState(null);

  useEffect(() => {
    // Send the current UI language so server-generated alert text is localized
    // (admins have no country, so the server honors this header).
    api.get('/attention', { __noLoader: true, headers: { 'X-Lang': lang } })
      .then((r) => setData(r.data)).catch(() => setData(null));
  }, [lang]);

  if (!data || !data.count) return null;

  const colour = (sev) => (sev === 'warn' ? '#b26a00' : 'var(--sky)');
  const bg = (sev) => (sev === 'warn' ? 'rgba(178,106,0,0.08)' : 'rgba(52,169,214,0.08)');

  function onItem(it, i) {
    // If the item carries a school list (admin roll-up), expand it inline.
    if (Array.isArray(it.schools) && it.schools.length) {
      setOpenIdx(openIdx === i ? null : i);
      return;
    }
    if (it.to) navigate(it.to);
  }

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18, border: '1px solid var(--line)' }}>
      <div className="flex items-center gap-2 mb-2">
        <span style={{ fontSize: 18 }}>🔔</span>
        <h3 className="font-serif text-ink text-base">{t('Needs attention')}</h3>
        <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'var(--flame)', color: '#fff' }}>{data.count}</span>
      </div>
      <div className="space-y-1.5">
        {data.items.map((it, i) => {
          const expandable = Array.isArray(it.schools) && it.schools.length;
          const open = openIdx === i;
          return (
            <div key={i}>
              <button onClick={() => onItem(it, i)}
                className="w-full text-left px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                style={{ background: bg(it.severity), color: 'var(--ink)', border: 'none', cursor: 'pointer' }}>
                <span style={{ color: colour(it.severity) }}>●</span>
                <span className="flex-1">{it.text}</span>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>{expandable ? (open ? '▲' : '▼') : '→'}</span>
              </button>
              {/* Expanded school list for admin country roll-ups. */}
              {expandable && open && (
                <div className="mt-1 ml-6 flex flex-wrap gap-1.5">
                  {it.schools.map((s) => (
                    <button key={s.id} onClick={() => navigate(`/school/${s.id}`)}
                      className="text-xs rounded-full px-2.5 py-1"
                      style={{ background: '#fff2ec', color: 'var(--flame-deep)', border: '1px solid var(--line)', cursor: 'pointer' }}>
                      🏫 {s.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
