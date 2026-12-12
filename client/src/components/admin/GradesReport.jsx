import { useEffect, useMemo, useRef, useState } from 'react';
import RemovedName from '../RemovedName.jsx';
import { api, cachedGet } from '../../api/client.js';
import { toast } from '../Notify.jsx';
import { CountrySelect, FilterPill } from './EntityList.jsx';

// Grades report & analysis (SCHOOLS). Class × subjects grid of pass/fail +
// per-subject averages & pass %, each student's weighted accumulative % and
// at-risk flag, with PDF export. A Country filter scopes the school picker so
// you report on one school at a time rather than all schools at once.
const colour = (p) => (p == null ? 'var(--muted)' : p >= 75 ? '#1a7f4b' : p >= 50 ? '#b26a00' : '#b4231e');

export default function GradesReport({ institutionType = 'school', schoolId: fixedSchool = '' }) {
  const isCenter = institutionType === 'education_center';
  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(fixedSchool || '');
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [years, setYears] = useState([]);
  const [schoolYearId, setYearId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const reportRef = useRef(null);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    cachedGet('/countries').then((c) => setCountries(Array.isArray(c) ? c : [])).catch(() => setCountries([]));
  }, []);

  useEffect(() => {
    if (fixedSchool) return;
    const params = { paged: 0, scoped: '1', kind: institutionType };
    if (countryId) params.countryId = countryId;
    api.get('/schools', { params }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      setSchoolId(items[0] ? items[0].id : '');
    }).catch(() => { setSchools([]); setSchoolId(''); });
  }, [countryId, institutionType]);

  useEffect(() => {
    setClasses([]); setClassId(''); setYears([]); setYearId(''); setSemesterId(''); setData(null);
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`, { latest: 'gradereport-classes' }).then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setClasses([]));
    api.get('/school-years', { latest: 'gradereport-years', params: { schoolId } }).then((r) => setYears(r.data || [])).catch(() => setYears([]));
  }, [schoolId]);

  const semesters = useMemo(() => {
    const y = years.find((x) => x.id === schoolYearId);
    return y ? (y.semesters || []) : [];
  }, [years, schoolYearId]);

  async function run() {
    if (!classId || !schoolYearId) { toast.error('Pick a class and school year.'); return; }
    setLoading(true); setData(null);
    try {
      const params = { classId, schoolYearId };
      if (semesterId) params.semesterId = semesterId;
      const { data } = await api.get('/reports/grades', { params, latest: 'gradereport-data' });
      setData(data);
    } catch (e) { toast.error(e.response?.data?.error || 'Could not build report.'); }
    finally { setLoading(false); }
  }

  async function downloadPdf() {
    if (!reportRef.current) return;
    setDownloading(true);
    try {
      const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
      const canvas = await html2canvas(reportRef.current, { scale: 2, backgroundColor: '#ffffff' });
      const img = canvas.toDataURL('image/png');
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth(); const margin = 24;
      const imgW = pageW - margin * 2; const imgH = (canvas.height * imgW) / canvas.width;
      pdf.addImage(img, 'PNG', margin, margin, imgW, imgH);
      pdf.save(`FLAME_Grades_${(data?.class || 'class').replace(/\s+/g, '')}_${schoolYearId.slice(0, 6)}.pdf`);
    } catch { window.print(); }
    finally { setDownloading(false); }
  }

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg">Grades report &amp; analysis</h3>
        <div className="flex items-end gap-3 flex-wrap">
          {!fixedSchool && (<><CountrySelect countries={countries} value={countryId} onChange={setCountryId} />
          <FilterPill icon={isCenter ? '🎓' : '🏫'} label={isCenter ? 'Center' : 'School'} items={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type to search…" emptyLabel="No schools" /></>)}
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Class Grade</span>
            <select className={inp} style={st} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? 'Select…' : 'No classes'}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">School Year</span>
            <select className={inp} style={st} value={schoolYearId} onChange={(e) => { setYearId(e.target.value); setSemesterId(''); }} disabled={!years.length}>
              <option value="">{years.length ? 'Select…' : 'No years'}</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Semester (optional)</span>
            <select className={inp} style={st} value={semesterId} onChange={(e) => setSemesterId(e.target.value)} disabled={!semesters.length}>
              <option value="">Whole year</option>
              {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}{s.startDate ? ` (${s.startDate} → ${s.endDate})` : ''}{s.finalizedAt ? ' 🔒' : ''}</option>)}
            </select></label>
          <button onClick={run} className="pill-btn pill-btn-primary text-sm">Generate</button>
          {data && <button onClick={downloadPdf} disabled={downloading} className="pill-btn text-sm">{downloading ? 'Preparing…' : '⬇ PDF'}</button>}
        </div>
      </div>

      {loading && <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading…</div>}

      {data && !loading && (
        <div ref={reportRef} className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20, maxWidth: '100%', minWidth: 0, background: '#fff' }}>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="font-serif text-ink text-lg">{data.class} — grades {(() => {
              const sm = semesters.find((x) => x.id === data.semesterId);
              const yr = years.find((x) => x.id === schoolYearId);
              if (sm) return `· ${yr?.name ? `${yr.name} · ` : ''}${sm.name}${sm.startDate ? ` (${sm.startDate} → ${sm.endDate})` : ''}${sm.finalizedAt ? ' · 🔒 finalized' : ''}`;
              return `· whole year${yr?.name ? ` ${yr.name}` : ''} (all semesters)`;
            })()}</h3>
            <div className="text-sm" style={{ color: 'var(--muted)' }}>
              Class accumulative avg: <strong style={{ color: 'var(--ink)' }}>{data.classAccumulativeAvg != null ? `${data.classAccumulativeAvg}%` : '—'}</strong>
              {data.atRisk > 0 && <span className="ml-2" style={{ color: 'var(--danger)' }}>· {data.atRisk} at risk</span>}
            </div>
          </div>

          {/* Per-subject summary */}
          <div>
            <h4 className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>Subjects</h4>
            <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', maxWidth: '100%' }}>
            <table className="text-sm" style={{ borderCollapse: 'collapse', minWidth: 480 }}>
              <thead><tr>
                <th className="text-left p-2" style={{ color: 'var(--muted)' }}>Subject</th>
                <th className="p-2" style={{ color: 'var(--muted)' }}>Avg %</th>
                <th className="p-2" style={{ color: 'var(--muted)' }}>Pass %</th>
                <th className="p-2" style={{ color: 'var(--muted)' }}>Graded</th>
                <th className="p-2" style={{ color: 'var(--muted)' }} title="Failing blocks the student's promotion.">Required to pass</th>
              </tr></thead>
              <tbody>
                {data.subjectSummary.map((su) => (
                  <tr key={su.subject} style={{ borderTop: '1px solid var(--line)' }}>
                    <td className="p-2 font-bold" style={{ color: 'var(--ink)' }}>{su.subject}</td>
                    <td className="p-2 text-center" style={{ color: colour(su.avgPct), fontWeight: 700 }}>{su.avgPct ?? '—'}</td>
                    <td className="p-2 text-center" style={{ color: colour(su.passPct) }}>{su.passPct != null ? `${su.passPct}%` : '—'}</td>
                    <td className="p-2 text-center" style={{ color: 'var(--muted)' }}>{su.graded}</td>
                    <td className="p-2 text-center">{su.affectsPromotion ? '✓' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>

          {/* Per-student grid */}
          <div>
            <h4 className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>Students</h4>
            <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', maxWidth: '100%' }}>
            <table className="text-sm" style={{ borderCollapse: 'collapse', minWidth: 560 }}>
              <thead><tr>
                <th className="text-left p-2" style={{ color: 'var(--muted)' }}>Student</th>
                {data.subjects.map((s) => <th key={s.name} className="p-2 text-center" style={{ color: 'var(--ink)', minWidth: 70 }}>{s.name}{s.affectsPromotion ? ' *' : ''}</th>)}
                <th className="p-2 text-center" style={{ color: 'var(--muted)' }}>Accum.</th>
                <th className="p-2 text-center" style={{ color: 'var(--muted)' }}>Status</th>
              </tr></thead>
              <tbody>
                {data.perStudent.map((st2) => (
                  <tr key={st2.studentId} style={{ borderTop: '1px solid var(--line)' }}>
                    <td className="p-2 font-bold" style={{ color: 'var(--ink)' }}><RemovedName name={st2.fullName} removed={st2.removed} /></td>
                    {st2.cells.map((c, i) => (
                      <td key={i} className="p-2 text-center" title={c.partial ? 'Not all parts graded yet — score so far' : undefined} style={{ color: c.pct == null || c.partial ? 'var(--muted)' : (c.passed ? '#1a7f4b' : '#b4231e'), fontWeight: 700 }}>
                        {c.letter || (c.pct != null ? `${c.pct}` : '—')}
                        {c.partial && <div style={{ fontSize: 10, fontWeight: 600 }}>so far</div>}
                      </td>
                    ))}
                    <td className="p-2 text-center" style={{ color: colour(st2.accumulativePct), fontWeight: 700 }}>{st2.accumulativePct != null ? `${st2.accumulativePct}%` : '—'}</td>
                    <td className="p-2 text-center">
                      {st2.blockers.length && (st2.pending || []).length === st2.blockers.length
                        ? <span className="badge" style={{ background: '#b7791f', color: '#fff' }} title={`Not all parts graded: ${st2.pending.join(', ')}`}>in progress</span>
                        : st2.blockers.length
                        ? <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }} title={`Fails: ${st2.blockers.join(', ')}`}>at risk</span>
                        : <span className="badge badge-good" style={{ background: '#1a7f4b', color: '#fff' }}>on track</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>* = required-to-pass subject (failing blocks promotion). Numbers are normalized %, letters shown for letter-scale subjects. "At risk" = failing a required-to-pass subject.</p>
          </div>
        </div>
      )}
    </div>
  );
}
