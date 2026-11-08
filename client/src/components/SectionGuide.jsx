import { useState } from 'react';
import { roleLabel } from '../lib/permissions.js';
import { guideFor } from '../lib/guides.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n } from '../lib/i18n.jsx';

// Role-aware "What you can do here" manual, shown at the top of each tab/page.
// Content comes from lib/guides.js and is filtered by the SAME capability map
// the UI uses to show/hide actions — so the manual can never contradict reality.
// Dismissible + remembered per-section in localStorage (with a small re-show
// toggle), matching the Database setup-guide pattern.
export default function SectionGuide({ section }) {
  const { user } = useAuth();
  const { lang } = useI18n();
  const roles = user?.roles || [];
  const guide = guideFor(section, roles, lang);
  const L = lang === 'fr'
    ? { role: 'Votre rôle :', hide: 'Masquer', show: '❔ Afficher ce que vous pouvez faire ici' }
    : { role: 'Your role:', hide: 'Hide', show: '❔ Show what you can do here' };
  const storeKey = `flame_guide_hidden_${section}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(storeKey) === '1');

  if (!guide) return null;

  function hide() { localStorage.setItem(storeKey, '1'); setHidden(true); }
  function show() { localStorage.removeItem(storeKey); setHidden(false); }

  if (hidden) {
    return (
      <button onClick={show} className="text-xs font-bold fade-up" style={{ color: 'var(--sky)', background: 'none', border: 'none', cursor: 'pointer' }}>
        {L.show}
      </button>
    );
  }

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18, borderLeft: '4px solid var(--flame)' }}>
      <div className="flex justify-between items-start gap-3">
        <div className="flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-serif text-ink" style={{ fontSize: '1.05rem' }}>{guide.icon} {guide.title}</h3>
            <span className="badge text-xs" style={{ background: 'rgba(52,169,214,0.12)', color: 'var(--sky)' }}>{L.role} {roleLabel(roles)}</span>
          </div>
          {guide.intro && <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>{guide.intro}</p>}
          <ul className="mt-2 text-sm space-y-1" style={{ color: 'var(--ink)', paddingLeft: '1.1rem', listStyle: 'disc' }}>
            {guide.canDo.map((line, i) => <li key={`y${i}`}>{line}</li>)}
          </ul>
          {guide.cantDo.length > 0 && (
            <ul className="mt-2 text-xs space-y-1" style={{ color: 'var(--muted)', paddingLeft: '1.1rem', listStyle: 'disc' }}>
              {guide.cantDo.map((line, i) => <li key={`n${i}`}>🔒 {line}</li>)}
            </ul>
          )}
        </div>
        <button onClick={hide} className="text-xs font-bold shrink-0" style={{ color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer' }}>{L.hide}</button>
      </div>
    </div>
  );
}
