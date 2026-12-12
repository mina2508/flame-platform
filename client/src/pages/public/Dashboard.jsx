import { useState, useEffect } from 'react';
import { api, cachedGet } from '../../api/client.js';
import KpiCard from '../../components/KpiCard.jsx';
import VideoHero from '../../components/VideoHero.jsx';
import DateField from '../../components/DateField.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { roleLabel } from '../../lib/permissions.js';
import MyDay from '../../components/MyDay.jsx';
import NeedsAttention from '../../components/admin/NeedsAttention.jsx';

// Dashboard — reads the unified /dashboard/summary, which aggregates the same
// structured "Log a Form" submissions the Reports use. A school tracks a fixed
// set of activity areas (morning assembly, values, visitations, etc.); each
// area's status is DERIVED from the date + expected frequency:
//   expected  = nothing logged yet        (🕓 Not started)
//   pending   = some but not all logged   (🔄 In progress)
//   completed = all expected logged       (✅ Complete)
const STATUS_FLAG = {
  completed: { label: '✅ Complete', cls: 'badge-good' },
  pending: { label: '🔄 In progress', cls: 'badge-watch' },
  expected: { label: '🕓 Not started', cls: 'badge-info' },
};

// Local (not UTC) YYYY-MM-DD: toISOString() shifts the day for Africa/Cairo users after 22:00.
const localISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// First day of the service; the "all time" range starts here. Change in one place.
const SERVICE_START = '2026-06-15';

export default function Dashboard() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const firstName = (user?.name || '').split(' ')[0] || '';

  // Role-aware quick-links shown in the welcome strip at the top of the dashboard
  // (this is the landing page after login). The old flat quick-launcher grid was
  // removed: navigation now lives in the grouped navbar area menus + personal
  // workspace, so the launcher duplicated them (and reintroduced the "wall of
  // items" we moved away from).

  const [from, setFrom] = useState(SERVICE_START);
  const [to, setTo] = useState(localISO(new Date()));
  const [data, setData] = useState(null);
  const [schools, setSchools] = useState([]);
  const [filterSchool, setFilterSchool] = useState('');
  // Country filter (shown when the schools span several countries).
  const [filterCountry, setFilterCountry] = useState('');
  const [allCountries, setAllCountries] = useState([]);
  useEffect(() => { cachedGet('/countries').then((d) => setAllCountries(Array.isArray(d) ? d : (d?.items || []))).catch(() => {}); }, []);
  const [filterType, setFilterType] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterPeriod, setFilterPeriod] = useState('custom');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const todayStr = () => localISO(new Date());
  const minusDays = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return localISO(d); };
  // The widest sensible "all time" start for this service.
  const ALL_FROM = SERVICE_START;

  // Period → date range. Selecting a period drives the From/To fields.
  function rangeForPeriod(period) {
    const end = todayStr();
    if (period === 'today') return { from: end, to: end };
    if (period === '7') return { from: minusDays(7), to: end };
    if (period === '30') return { from: minusDays(30), to: end };
    if (period === 'all') return { from: ALL_FROM, to: end };
    return null; // custom → leave dates as-is
  }

  // When the user picks a Period, update From/To to match.
  function applyPeriod(period) {
    setFilterPeriod(period);
    const r = rangeForPeriod(period);
    if (r) { setFrom(r.from); setTo(r.to); }
  }

  // When the user edits a date, the selection is "Custom" (unless it happens to
  // match a preset exactly).
  function matchPeriodFor(f, t) {
    for (const p of ['today', '7', '30', 'all']) {
      const r = rangeForPeriod(p);
      if (r && r.from === f && r.to === t) return p;
    }
    return 'custom';
  }
  function setFromDate(v) { setFrom(v); setFilterPeriod(matchPeriodFor(v, to)); }
  function setToDate(v) { setTo(v); setFilterPeriod(matchPeriodFor(from, v)); }

  async function load() {
    setLoading(true); setLoadError('');
    try {
      const params = { from, to };
      if (filterSchool) params.schoolId = filterSchool;
      else if (filterCountry) params.countryId = filterCountry;
      if (filterType) params.typeId = filterType;
      if (filterStatus) params.status = filterStatus;
      const [d, s] = await Promise.allSettled([
        api.get('/dashboard/summary', { params, latest: 'dashboard-summary' }),
        api.get('/schools', { params: { scoped: 1 } }),
      ]);
      if (d.status === 'fulfilled') setData(d.value.data);
      if (s.status === 'fulfilled') setSchools(Array.isArray(s.value.data) ? s.value.data : (s.value.data?.items || []));
      if (d.status === 'rejected') setLoadError('Could not load the dashboard summary. Please try Refresh.');
    } catch (e) {
      setLoadError('Something went wrong loading the dashboard. Please try Refresh.');
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [from, to, filterType, filterSchool, filterStatus, filterCountry]);

  // Category options for the filter come from the live summary.
  const categoryOptions = data?.byCategory || [];

  const dashCountries = allCountries.filter((c) => schools.some((x) => x.countryId === c.id));
  return (
    <div className="space-y-5">
      {/* Welcome + role-aware launcher (landing page after login). */}
      <section className="glass-card sheen p-6 lg:p-8 pop-in" style={{ borderRadius: 24 }}>
        <p className="eyebrow">Welcome back</p>
        <h1 className="font-serif font-bold gradient-text" style={{ fontSize: 'clamp(2rem, 5vw, 3.4rem)', lineHeight: 1.02, display: 'inline-block' }}>
          {firstName ? `Hello, ${firstName}` : 'Hello'}
        </h1>
        <p className="mt-2 text-base" style={{ color: 'var(--muted)' }}>
          Signed in as <strong style={{ color: 'var(--ink)' }}>{roleLabel(roles)}</strong>. Use the top navigation to get where you need.
        </p>
      </section>

      {/* What needs doing: alerts for every role + "Today" for school staff. */}
      <NeedsAttention />
      <MyDay roles={roles} />

      {/* Hero */}
      <VideoHero compact>
        <div className="flex flex-col lg:flex-row lg:items-center gap-6">
          <div className="flame-logo-hero shrink-0" style={{ width: 'clamp(86px, 10vw, 120px)', aspectRatio: '1/1' }}>
            <img src="/flame-logo.png" alt="FLAME" className="w-full h-full object-contain rounded-full" />
          </div>
          <div className="flex-1">
            <p className="eyebrow">Public Service Progress</p>
            <h1 className="font-serif font-bold text-ink" style={{ fontSize: 'clamp(2rem, 5vw, 4rem)', lineHeight: 0.95 }}>
              FLAME Missions Story
            </h1>
            <p className="mt-3 max-w-xl leading-relaxed" style={{ color: 'var(--muted)' }}>
              A simple visual window into actual school life: prayer, values, medical care,
              formation, and pastoral follow-up moving together across the service.
            </p>
            <div className="flex flex-wrap gap-3 mt-4">
              <span className="inline-flex items-center gap-2">
                <strong className="eyebrow" style={{ margin: 0, fontSize: '0.65rem' }}>FROM</strong>
                <DateField value={from} onChange={setFromDate} placeholder="From" />
              </span>
              <span className="inline-flex items-center gap-2">
                <strong className="eyebrow" style={{ margin: 0, fontSize: '0.65rem' }}>TO</strong>
                <DateField value={to} onChange={setToDate} min={from} placeholder="To" />
              </span>
              <button onClick={load} disabled={loading} className="pill-btn pill-btn-primary text-sm">{loading ? 'Refreshing…' : 'Refresh Live Data'}</button>
              <button onClick={() => window.print()} className="pill-btn text-sm">Print Story</button>
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {[{to:'/activities',l:'Activities'},{to:'/news',l:'Last News'},{to:'/birthdays',l:'Birthdays'},{to:'/curriculum',l:'Curriculum'}].map(a => (
                <a key={a.to} href={a.to} className="pill-btn text-xs">{a.l}</a>
              ))}
            </div>
          </div>
          <div className="p-5 rounded-3xl border grid gap-2 shrink-0" style={{ borderColor: 'rgba(52,169,214,0.24)', background: 'linear-gradient(135deg, rgba(255,255,255,0.88), rgba(52,169,214,0.08))', minWidth: 220 }}>
            <div className="live-dot" />
            <strong className="text-sm">Live from logged forms</strong>
            <small style={{ color: 'var(--muted)' }}>Last updated {new Date().toLocaleString()}</small>
          </div>
        </div>
      </VideoHero>

      {/* Filters */}
      <section className="glass-card p-5 fade-up" style={{ borderRadius: 20, animationDelay: '0.1s' }}>
        <div className="grid lg:grid-cols-[0.3fr_1fr] gap-5">
          <div>
            <p className="eyebrow">Simple View</p>
            <h2 className="font-serif text-ink" style={{ fontSize: '1.4rem' }}>Focus the public story</h2>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <label className="grid gap-1.5 text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>
              Period
              <select value={filterPeriod} onChange={e => applyPeriod(e.target.value)} className="pill-btn text-sm font-normal w-full justify-start px-4">
                <option value="all">All Time</option>
                <option value="today">Today</option>
                <option value="7">Last 7 Days</option>
                <option value="30">Last 30 Days</option>
                <option value="custom">Custom Range</option>
              </select>
            </label>
            <label className="grid gap-1.5 text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>
              Area
              <select value={filterType} onChange={e => setFilterType(e.target.value)} className="pill-btn text-sm font-normal w-full justify-start px-4">
                <option value="">All</option>
                {categoryOptions.map(t => <option key={t.typeId} value={t.typeId}>{t.label}</option>)}
              </select>
            </label>
            {dashCountries.length > 1 && (
            <label className="grid gap-1.5 text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>
              Country
              <select value={filterCountry} onChange={e => { setFilterCountry(e.target.value); setFilterSchool(''); }} className="pill-btn text-sm font-normal w-full justify-start px-4">
                <option value="">All</option>
                {dashCountries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            )}
            <label className="grid gap-1.5 text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>
              School
              <select value={filterSchool} onChange={e => setFilterSchool(e.target.value)} className="pill-btn text-sm font-normal w-full justify-start px-4">
                <option value="">All</option>
                {schools.filter(s => !filterCountry || s.countryId === filterCountry).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>
              Status
              <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="pill-btn text-sm font-normal w-full justify-start px-4">
                <option value="">All</option>
                <option value="completed">Complete</option>
                <option value="expected">Not started</option>
                <option value="pending">In progress</option>
              </select>
            </label>
            <div className="flex items-end">
              <button onClick={load} disabled={loading} className="pill-btn pill-btn-primary text-sm w-full">{loading ? 'Loading…' : 'Apply'}</button>
            </div>
          </div>
        </div>
      </section>

      {loadError && (
        <div className="glass-card p-4 fade-up" style={{ borderRadius: 16, borderColor: 'var(--danger)', background: 'rgba(199,53,53,0.06)' }}>
          <span style={{ color: 'var(--danger)', fontWeight: 700 }}>⚠ {loadError}</span>
          <button onClick={load} className="pill-btn text-sm ml-3">Retry</button>
        </div>
      )}

      {data && (
        <>
          {/* KPI Strip */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <KpiCard icon="🎯" value={data.kpis.totalMissions} label="Tracked Areas" note="School × activity areas in the period" accent="rgba(240,74,24,0.10)" />
            <KpiCard icon="🏫" value={data.kpis.activeSchools} label="Active Schools" note="Schools with at least one logged form" accent="rgba(52,169,214,0.12)" />
            <KpiCard icon="✅" value={data.kpis.completed} label="Complete" note="All expected sessions logged" accent="rgba(39,149,106,0.12)" />
            <KpiCard icon="🕓" value={data.kpis.expected} label="Not started" note="Nothing logged yet" accent="rgba(52,169,214,0.10)" />
            <KpiCard icon="🔄" value={data.kpis.pending} label="In progress" note="Some but not all sessions logged" accent="rgba(198,150,33,0.14)" />
          </div>

          {/* Schools × Areas Table */}
          <section className="glass-card p-5 fade-up" style={{ borderRadius: 20, animationDelay: '0.2s' }}>
            <p className="eyebrow">Public Summary</p>
            <h2 className="font-serif text-ink mb-1" style={{ fontSize: '1.4rem' }}>Schools × Areas summary</h2>
            <p className="mb-4 text-xs" style={{ color: 'var(--muted)' }}>
              Each school is tracked on 8 activity areas. An area's status compares logged sessions to the expected
              number for the period: <strong>Complete</strong> = all expected logged · <strong>In progress</strong> = some logged · <strong>Not started</strong> = none yet.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-sm">
                <thead>
                  <tr style={{ background: '#fffaf4' }}>
                    <th className="text-left p-3 font-black text-xs uppercase" style={{ color: 'var(--muted)', letterSpacing: '0.08em' }}>School</th>
                    <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Areas</th>
                    <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Complete</th>
                    <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>In progress</th>
                    <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Not started</th>
                    <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Progress</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bySchool.map(s => (
                    <tr key={s.schoolId} className="border-t" style={{ borderColor: 'var(--line)' }}>
                      <td className="p-3 font-bold">{s.school}</td>
                      <td className="p-3 text-center">{s.totalMissions}</td>
                      <td className="p-3 text-center">{s.completed}</td>
                      <td className="p-3 text-center">{s.pending}</td>
                      <td className="p-3 text-center">{s.expected}</td>
                      <td className="p-3 text-center">
                        <span className={`badge ${s.status === 'Strong' ? 'badge-good' : 'badge-watch'}`}>{s.completionPct}%</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Schools × Missions table (admin-managed missions, same structure) */}
          {Array.isArray(data.missionsBySchool) && data.missionsBySchool.length > 0 && (
            <section className="glass-card p-5 fade-up" style={{ borderRadius: 20, animationDelay: '0.25s' }}>
              <p className="eyebrow">Missions</p>
              <h2 className="font-serif text-ink mb-4" style={{ fontSize: '1.4rem' }}>Schools × Missions summary</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] border-collapse text-sm">
                  <thead>
                    <tr style={{ background: '#fffaf4' }}>
                      <th className="text-left p-3 font-black text-xs uppercase" style={{ color: 'var(--muted)', letterSpacing: '0.08em' }}>School</th>
                      <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Missions</th>
                      <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Complete</th>
                      <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>In progress</th>
                      <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Not started</th>
                      <th className="p-3 font-black text-xs uppercase text-center" style={{ color: 'var(--muted)' }}>Progress</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.missionsBySchool.map(s => (
                      <tr key={s.schoolId} className="border-t" style={{ borderColor: 'var(--line)' }}>
                        <td className="p-3 font-bold">{s.school}</td>
                        <td className="p-3 text-center">{s.total}</td>
                        <td className="p-3 text-center">{s.completed}</td>
                        <td className="p-3 text-center">{s.pending}</td>
                        <td className="p-3 text-center">{s.expected}</td>
                        <td className="p-3 text-center">
                          <span className={`badge ${s.status === 'Strong' ? 'badge-good' : 'badge-watch'}`}>{s.completionPct}%</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Detailed Story — per school × area, from the unified source */}
          <section className="glass-card p-5 fade-up" style={{ borderRadius: 20, animationDelay: '0.3s' }}>
            <p className="eyebrow">Detailed Story</p>
            <h2 className="font-serif text-ink mb-1" style={{ fontSize: '1.4rem' }}>What happened & what did not happen?</h2>
            <p className="mb-4 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
              Grouped by school. Open any school to see each activity area: how many sessions were logged versus expected.
            </p>
            <div className="grid gap-3">
              {data.bySchool.map(s => (
                <details key={s.schoolId} className="rounded-2xl border overflow-hidden bg-white" style={{ borderColor: 'var(--line)' }}>
                  <summary className="grid grid-cols-[auto_1fr_auto] gap-3 items-center p-4 cursor-pointer hover:bg-[#fffaf4] transition-colors">
                    <span className="grid place-items-center w-9 h-9 rounded-full text-white font-black text-sm"
                      style={{ background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', boxShadow: '0 10px 22px rgba(167,25,20,0.14)' }}>+</span>
                    <div>
                      <strong className="text-ink">{s.school}</strong>
                      <small className="block mt-0.5" style={{ color: 'var(--muted)' }}>
                        {s.completed} complete · {s.pending} in progress · {s.expected} not started{s.latest ? ` · latest ${s.latest}` : ''}
                      </small>
                    </div>
                    <span className={`badge ${s.status === 'Strong' ? 'badge-good' : 'badge-watch'}`}>{s.completionPct}%</span>
                  </summary>
                  <div className="grid gap-2 p-4 pl-16">
                    {(s.categories || []).map(cat => {
                      const flag = STATUS_FLAG[cat.status] || STATUS_FLAG.expected;
                      return (
                        <div key={cat.typeId} className="rounded-xl border p-3 bg-white flex items-center justify-between gap-3 flex-wrap" style={{ borderColor: 'var(--line)' }}>
                          <span className="flex items-center gap-2 text-sm">
                            <span className="grid place-items-center w-8 h-8 rounded-xl font-black" style={{ color: 'var(--flame-deep)', background: '#fff2ec' }}>{cat.icon}</span>
                            <strong className="text-ink">{cat.label}</strong>
                          </span>
                          <span className="flex items-center gap-3 text-xs" style={{ color: 'var(--muted)' }}>
                            {cat.countOnly
                              ? <span>{cat.actual} logged</span>
                              : <span>{cat.actual} / {cat.expected} sessions</span>}
                            <span className={`badge ${flag.cls} text-xs`}>{flag.label}</span>
                          </span>
                        </div>
                      );
                    })}
                    {(!s.categories || s.categories.length === 0) && (
                      <p className="text-xs" style={{ color: 'var(--muted)' }}>No activity areas tracked.</p>
                    )}
                  </div>
                </details>
              ))}
            </div>
          </section>

          {/* Activity Areas */}
          <section>
            <p className="eyebrow">Activity Areas</p>
            <h2 className="font-serif text-ink mb-4" style={{ fontSize: '1.4rem' }}>What is moving in the service?</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
              {data.byCategory.map((c, i) => (
                <div key={c.typeId} className="glass-card gradient-stripe relative overflow-hidden p-5 fade-up transition-transform hover:-translate-y-1"
                  style={{ borderRadius: 20, minHeight: 200, animationDelay: `${i * 0.06}s` }}>
                  <div className="grid place-items-center w-12 h-12 rounded-2xl mb-3 font-black text-xl" style={{ color: 'var(--flame-deep)', background: '#fff2ec' }}>
                    {c.icon}
                  </div>
                  <h3 className="font-bold text-ink">{c.label}</h3>
                  <div className="font-black mt-3" style={{ color: 'var(--flame-deep)', fontSize: '2.5rem', letterSpacing: '-0.05em' }}>{c.total}</div>
                  <div className="progress-track mt-2">
                    <div className="progress-fill" style={{ width: `${c.total ? Math.round(c.completed / c.total * 100) : 0}%` }} />
                  </div>
                  <div className="flex flex-wrap gap-1 mt-2">
                    <span className="badge badge-good text-xs">✅ {c.completed} complete</span>
                    {c.pending > 0 && <span className="badge badge-watch text-xs">🔄 {c.pending}</span>}
                    {c.expected > 0 && <span className="badge badge-info text-xs">🕓 {c.expected}</span>}
                  </div>
                  <p className="text-xs mt-2 leading-relaxed" style={{ color: 'var(--muted)' }}>
                    across {c.schools} school{c.schools !== 1 ? 's' : ''}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Schools Progress */}
          <section className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
            <p className="eyebrow">Schools</p>
            <h2 className="font-serif text-ink mb-4" style={{ fontSize: '1.4rem' }}>Progress by school</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.bySchool.map((s, i) => {
                const typesTouched = (s.categories || []).filter(c => c.actual > 0).length;
                return (
                  <div key={s.schoolId} className="rounded-2xl border p-4 bg-white transition-transform hover:-translate-y-1 hover:shadow-lg fade-up"
                    style={{ borderColor: 'var(--line)', animationDelay: `${i * 0.06}s` }}>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-bold text-ink text-sm">{s.school}</h3>
                      <span className={`badge ${s.status === 'Strong' ? 'badge-good' : 'badge-watch'}`}>{s.status}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 mt-3">
                      <span className="rounded-xl p-2 text-center text-xs" style={{ background: '#fff9f2', color: 'var(--muted)' }}>
                        <strong className="block text-ink">{s.totalMissions}</strong>areas
                      </span>
                      <span className="rounded-xl p-2 text-center text-xs" style={{ background: '#fff9f2', color: 'var(--muted)' }}>
                        <strong className="block text-ink">{typesTouched}</strong>active
                      </span>
                      <span className="rounded-xl p-2 text-center text-xs" style={{ background: '#fff9f2', color: 'var(--muted)' }}>
                        <strong className="block text-ink">{s.completionPct}%</strong>signal
                      </span>
                    </div>
                    <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>Latest movement: {s.latest || 'N/A'}</p>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
