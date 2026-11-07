import { useNavigate } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { can, hasRole, roleLabel } from '../../lib/permissions.js';
import { adminSectionsFor } from '../../lib/adminSections.js';

// Embedded live dashboard (same component used by the /dashboard page). Its
// VideoHero is the single Home header.
const Dashboard = lazy(() => import('./Dashboard.jsx'));

const stats = [
  { n: '01', text: 'Major dashboard access button' },
  { n: '05', text: 'Public summary mission tables' },
  { n: 'Live', text: 'Published service data view' },
];

const areas = [
  { n: '01', title: 'Morning Assembly', desc: 'Prayer, movement, inspection, announcements, anthem, and daily school start follow-up.', icon: '🌅' },
  { n: '02', title: 'Principals Visits', desc: 'Class visits, teacher checks, preparation notes, and leadership follow-up.', icon: '🏫' },
  { n: '03', title: 'Follow-Up', desc: 'Priest-led follow-up actions and service care records across schools.', icon: '🤝' },
  { n: '04', title: 'Values, Medical & Activities', desc: 'Values lessons, medical care, formation, and activity movement summarized clearly.', icon: '💗' },
];

export default function Home() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const roles = user?.roles || [];
  const firstName = (user?.name || '').split(' ')[0] || '';

  // Role-aware quick-links. Former public pages gated by capability, plus the
  // management sections this role can reach (deep-linked into the admin portal).
  const quick = [];
  quick.push({ label: 'Dashboard', to: '/dashboard', icon: '📊' });
  if (can(roles, 'seeActivities')) quick.push({ label: 'Activities', to: '/activities', icon: '🎒' });
  if (can(roles, 'seeNews')) quick.push({ label: 'News', to: '/news', icon: '📰' });
  if (can(roles, 'seeCurriculum')) quick.push({ label: 'Curriculum', to: '/curriculum', icon: '📚' });
  if (can(roles, 'seeBirthdays')) quick.push({ label: 'Birthdays', to: '/birthdays', icon: '🎂' });
  if (hasRole(roles, 'admin')) quick.push({ label: 'Missions', to: '/missions', icon: '🚩' });
  // Management sections (same list the nav uses). Skip the always-on "subs" noise.
  for (const s of adminSectionsFor(roles)) {
    if (s.id === 'subs') continue;
    quick.push({ label: s.label, to: `/admin?tab=${s.id}`, raw: true });
  }

  return (
    <div className="space-y-6">
      {/* 1 — Live dashboard header (video hero + KPIs): the main event, on top. */}
      <section className="pop-in">
        <Suspense fallback={<div className="glass-card p-6 text-center text-sm" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading dashboard…</div>}>
          <Dashboard />
        </Suspense>
      </section>

      {/* 2 — Personal welcome + role-aware launcher cards. */}
      <section className="glass-card sheen p-5 lg:p-6 pop-in" style={{ borderRadius: 22, animationDelay: '0.08s' }}>
        <p className="eyebrow">Welcome{firstName ? `, ${firstName}` : ''}</p>
        <h2 className="font-serif gradient-text" style={{ fontSize: 'clamp(1.4rem, 3vw, 2.1rem)' }}>Your FLAME workspace</h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>Signed in as {roleLabel(roles)}. Jump straight to what you need.</p>
        <div className="stagger grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mt-5">
          {quick.map((q) => (
            <button key={q.to} onClick={() => navigate(q.to)}
              className="launch-card stagger-item p-4 text-left">
              <span className="launch-icon block text-2xl">{q.icon || '✨'}</span>
              <span className="block font-bold text-sm mt-2 text-ink">{q.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 3 — Service Areas. */}
      <section className="pop-in" style={{ animationDelay: '0.16s' }}>
        <p className="eyebrow">Service Areas</p>
        <h2 className="font-serif text-ink mb-5" style={{ fontSize: 'clamp(1.5rem, 3vw, 2.2rem)' }}>Daily care made visible.</h2>
        <div className="stagger grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {areas.map((a) => (
            <article
              key={a.n}
              className="glass-card gradient-stripe sheen stagger-item relative overflow-hidden p-5 transition-all hover:-translate-y-1.5 hover:shadow-xl"
              style={{ borderRadius: 20 }}
            >
              <div className="flex items-center justify-between">
                <span className="text-2xl">{a.icon}</span>
                <span className="font-black text-sm" style={{ color: 'var(--flame-deep)' }}>{a.n}</span>
              </div>
              <h3 className="font-bold mt-3 text-ink text-lg">{a.title}</h3>
              <p className="text-sm mt-2 leading-relaxed" style={{ color: 'var(--muted)' }}>{a.desc}</p>
            </article>
          ))}
        </div>
      </section>

      {/* 4 — Public Story / mission stats (supporting info, at the bottom). */}
      <section className="glass-card sheen p-6 lg:p-8 pop-in grid lg:grid-cols-[1.2fr_1fr] gap-8 items-center" style={{ borderRadius: 24, animationDelay: '0.24s' }}>
        <div>
          <p className="eyebrow">Public Story</p>
          <h2 className="font-serif text-ink" style={{ fontSize: 'clamp(1.5rem, 3vw, 2.2rem)' }}>
            One clear entrance to the service dashboard.
          </h2>
          <p className="mt-4 leading-relaxed" style={{ color: 'var(--muted)' }}>
            This page gives visitors a simple path to the live public dashboard, where missions
            are grouped by school, category, period, and completion signals.
          </p>
        </div>
        <div className="stagger grid grid-cols-3 gap-3">
          {stats.map((s) => (
            <div key={s.n} className="launch-card stagger-item p-4 text-center">
              <span className="block font-black text-2xl gradient-text">{s.n}</span>
              <p className="text-xs mt-2 leading-relaxed" style={{ color: 'var(--muted)' }}>{s.text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
