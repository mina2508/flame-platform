import { useEffect, useMemo, useRef, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../../components/DateField.jsx';

// Colour key (requirements §8): green >=90, amber 75-89, red <75.
const colour = (p) => (p >= 90 ? '#1a7f4b' : p >= 75 ? '#b26a00' : '#b4231e');
const bg = (p) => (p >= 90 ? 'rgba(26,127,75,0.10)' : p >= 75 ? 'rgba(178,106,0,0.10)' : 'rgba(180,35,30,0.10)');

const slug = (s) => String(s || '').replace(/[^A-Za-z0-9]+/g, '').replace(/^-+|-+$/g, '') || 'All';

function thisWeek() {
  const now = new Date(); const js = now.getDay(); const back = js === 0 ? 6 : js - 1;
  const mon = new Date(now); mon.setDate(now.getDate() - back);
  return { from: mon.toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) };
}
function thisMonth() {
  const now = new Date();
  return { from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) };
}

export default function Reports() {
  const [catalogue, setCatalogue] = useState([]);
  const [reportId, setReportId] = useState('');
  const [preset, setPreset] = useState('month');
  const [from, setFrom] = useState(thisMonth().from);
  const [to, setTo] = useState(thisMonth().to);
  const [countries, setCountries] = useState([]);
  const [schools, setSchools] = useState([]);
  const [people, setPeople] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [schoolId, setSchoolId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const reportRef = useRef(null);

  useEffect(() => {
    api.get('/reports/catalogue').then((r) => { setCatalogue(r.data || []); if (r.data?.[0]) setReportId(r.data[0].id); }).catch(() => setCatalogue([]));
    cachedGet('/countries').then((d) => setCountries(Array.isArray(d) ? d : (d?.items || []))).catch(() => {});
    api.get('/schools', { params: { paged: 0 } }).then((r) => setSchools(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => {});
  }, []);

  const current = catalogue.find((r) => r.id === reportId);
  const scopeKind = current?.scope; // school | teacher | country | system

  // load teachers when a school is picked (teacher report)
  useEffect(() => {
    if (scopeKind === 'teacher' && schoolId) api.get('/people', { params: { schoolId, paged: '0' } }).then((r) => setPeople(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setPeople([]));
  }, [scopeKind, schoolId]);

  function applyPreset(p) {
    setPreset(p);
    if (p === 'week') { const w = thisWeek(); setFrom(w.from); setTo(w.to); }
    else if (p === 'month') { const m = thisMonth(); setFrom(m.from); setTo(m.to); }
  }

  async function run() {
    setError(''); setData(null);
    if (!from || !to) return setError('Pick a date range');
    if (scopeKind === 'school' && !schoolId) return setError('Pick a school');
    if (scopeKind === 'teacher' && !teacherId) return setError('Pick a teacher');
    setBusy(true);
    try {
      const params = { from, to };
      if (countryId) params.countryId = countryId;
      if (scopeKind === 'school') params.schoolId = schoolId;
      if (scopeKind === 'teacher') params.teacherId = teacherId;
      const { data } = await api.get(`/reports/${reportId}`, { params });
      setData(data);
    } catch (e) { setError(e.response?.data?.error || 'Could not generate the report'); }
    finally { setBusy(false); }
  }

  // Build the required filename (requirements §8), without extension.
  function fileName() {
    const place = data?.school ? `${slug(data.school)}${data.country ? '-' + slug(data.country) : ''}`
      : data?.teacher ? `${slug(data.teacher)}${data.school ? '-' + slug(data.school) : ''}`
      : data?.country ? slug(data.country) : 'All';
    return `FLAME_${reportTitle(reportId).replace(/\s+/g, '')}_${place}_${from}_to_${to}`;
  }

  // Option A: true one-click download — render the report node to a real PDF
  // using html2canvas + jsPDF, no print dialog.
  async function downloadPdf() {
    if (!reportRef.current) return;
    setDownloading(true);
    try {
      const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([
        import('jspdf'), import('html2canvas'),
      ]);
      const node = reportRef.current;
      const canvas = await html2canvas(node, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
      const img = canvas.toDataURL('image/png');
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 24;
      const imgW = pageW - margin * 2;
      const imgH = (canvas.height * imgW) / canvas.width;
      // Slice the tall canvas across multiple A4 pages.
      let remaining = imgH;
      let position = margin;
      if (imgH <= pageH - margin * 2) {
        pdf.addImage(img, 'PNG', margin, margin, imgW, imgH);
      } else {
        // multi-page: draw the same image shifted up each page
        let y = margin;
        while (remaining > 0) {
          pdf.addImage(img, 'PNG', margin, y, imgW, imgH);
          remaining -= (pageH - margin * 2);
          if (remaining > 0) { pdf.addPage(); y = margin - (imgH - remaining); }
        }
      }
      pdf.save(`${fileName()}.pdf`);
    } catch (e) {
      // Fall back to the browser print dialog if canvas rendering fails.
      printPdf();
    } finally { setDownloading(false); }
  }

  // Option B: open the browser's print dialog ("Save as PDF" or print).
  function printPdf() {
    const prev = document.title; document.title = fileName();
    window.print();
    setTimeout(() => { document.title = prev; }, 500);
  }

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  return (
    <div className="space-y-4">
      {/* Controls (hidden when printing) */}
      <div className="glass-card p-5 fade-up no-print" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg mb-3">Reports</h3>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <Labeled label="Report">
            <select className={`${inp} w-full`} style={st} value={reportId} onChange={(e) => { setReportId(e.target.value); setData(null); }}>
              {catalogue.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </Labeled>

          {scopeKind !== 'system' && (
            <Labeled label="Country">
              <select className={`${inp} w-full`} style={st} value={countryId} onChange={(e) => setCountryId(e.target.value)}>
                <option value="">All countries</option>
                {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Labeled>
          )}

          {(scopeKind === 'school' || scopeKind === 'teacher') && (
            <Labeled label="School">
              <select className={`${inp} w-full`} style={st} value={schoolId} onChange={(e) => { setSchoolId(e.target.value); setTeacherId(''); }}>
                <option value="">Select a school…</option>
                {schools.filter((s) => !countryId || s.countryId === countryId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Labeled>
          )}
          {scopeKind === 'teacher' && (
            <Labeled label="Teacher">
              <select className={`${inp} w-full`} style={st} value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
                <option value="">Select a teacher…</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
              </select>
            </Labeled>
          )}

          {reportId !== 'birthdays' && (
            <>
              <Labeled label="Period">
                <div className="flex gap-1">
                  {[['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']].map(([k, l]) => (
                    <button key={k} onClick={() => applyPreset(k)} className="px-3 py-2 rounded-xl text-xs font-bold" style={{
                      cursor: 'pointer', border: '1px solid var(--line)',
                      background: preset === k ? 'var(--flame)' : 'transparent', color: preset === k ? '#fff' : 'var(--ink)',
                    }}>{l}</button>
                  ))}
                </div>
              </Labeled>
              {preset === 'custom' && (
                <>
                  <Labeled label="From"><DateField value={from} onChange={(v) => { setFrom(v); setPreset('custom'); }} max={to} /></Labeled>
                  <Labeled label="To"><DateField value={to} onChange={(v) => { setTo(v); setPreset('custom'); }} min={from} /></Labeled>
                </>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-3 mt-4 flex-wrap">
          <button onClick={run} disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Generating…' : 'Generate report'}</button>
          {data && <button onClick={downloadPdf} disabled={downloading} className="pill-btn text-sm">{downloading ? 'Preparing…' : '⬇ Download PDF'}</button>}
          {data && <button onClick={printPdf} className="pill-btn text-sm">🖨 Print</button>}
          {error && <span className="text-sm" style={{ color: 'var(--danger)' }}>{error}</span>}
        </div>
      </div>

      {/* The report (viewable in-app; downloadable as PDF or printable) */}
      {data && (
        <div ref={reportRef} className="glass-card p-6 report-print" style={{ borderRadius: 20, background: '#fff' }}>
          <ReportView id={reportId} data={data} from={from} to={to} />
          <div className="mt-6 pt-3 text-xs" style={{ borderTop: '1px solid var(--line)', color: 'var(--muted)' }}>
            Colour key: <b style={{ color: colour(95) }}>green ≥90%</b> · <b style={{ color: colour(80) }}>amber 75–89%</b> · <b style={{ color: colour(50) }}>red &lt;75%</b>
          </div>
        </div>
      )}
    </div>
  );
}

function reportTitle(id) {
  return ({ school: 'SchoolReport', teacher: 'TeacherReport', country: 'CountryOverview', morning_assembly: 'MorningAssembly',
    values: 'Values', activities: 'Activities', formation: 'Formation', medical: 'Medical',
    classroom_visitations: 'ClassroomVisitations', follow_up: 'FollowUp', birthdays: 'Birthdays' })[id] || 'Report';
}

// ── Report renderers ──
function ReportView({ id, data, from, to }) {
  const header = (
    <div className="mb-4">
      <p className="eyebrow">FLAME Report</p>
      <h2 className="font-serif text-ink text-xl">{titleLine(id, data)}</h2>
      <p className="text-sm" style={{ color: 'var(--muted)' }}>
        Period: {from} – {to}
        {data.schoolDays != null && ` · School days: ${data.schoolDays}`}
        {data.schoolWeeks != null && ` · Weeks: ${data.schoolWeeks}`}
        {data.classes != null && ` · Classes: ${data.classes}`}
        {data.schools != null && ` · Schools: ${data.schools}`}
      </p>
    </div>
  );
  return (
    <div>
      {header}
      {id === 'morning_assembly' && <MorningAssemblyReport d={data} />}
      {id === 'activities' && <ActivitiesReport d={data} />}
      {id === 'medical' && <MedicalReport d={data} />}
      {id === 'formation' && <FormationReport d={data} />}
      {id === 'follow_up' && <FollowUpReport d={data} />}
      {id === 'values' && <ValuesReport d={data} />}
      {id === 'classroom_visitations' && <VisitationsReport d={data} />}
      {id === 'school' && <SchoolReport d={data} />}
      {id === 'teacher' && <TeacherReport d={data} />}
      {id === 'country' && <CountryReport d={data} />}
      {id === 'birthdays' && <BirthdaysReport d={data} />}
    </div>
  );
}

function titleLine(id, d) {
  if (id === 'school') return `School Report — ${d.school}${d.country ? ', ' + d.country : ''}`;
  if (id === 'teacher') return `Teacher Report — ${d.teacher}${d.school ? ', ' + d.school : ''}`;
  if (id === 'country') return `Country Overview — ${d.country}`;
  return `${reportTitle(id).replace(/([A-Z])/g, ' $1').trim()} Report${d.country ? ' — ' + d.country : ''}`;
}

const Tiles = ({ tiles }) => (
  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
    {tiles.map((t, i) => (
      <div key={i} className="p-3 rounded-xl text-center" style={{ background: t.pct != null ? bg(t.pct) : 'rgba(31,45,61,0.04)' }}>
        <div className="font-bold text-lg" style={{ color: t.pct != null ? colour(t.pct) : 'var(--ink)' }}>{t.value}</div>
        <div className="text-xs" style={{ color: 'var(--muted)' }}>{t.label}</div>
      </div>
    ))}
  </div>
);

const Pct = ({ p }) => <span style={{ color: colour(p), fontWeight: 700 }}>{p}%</span>;
const Th = ({ children }) => <th className="text-left px-2 py-1.5 text-xs font-bold" style={{ color: 'var(--muted)', borderBottom: '1px solid var(--line)' }}>{children}</th>;
const Td = ({ children }) => <td className="px-2 py-1.5 text-sm" style={{ borderBottom: '1px solid var(--line)' }}>{children}</td>;
const Table = ({ children }) => <div className="overflow-x-auto"><table className="w-full" style={{ borderCollapse: 'collapse' }}>{children}</table></div>;
const Section = ({ n, title, children }) => (<div className="mb-5"><h3 className="font-bold text-ink text-sm mb-2">{n}. {title}</h3>{children}</div>);

function MorningAssemblyReport({ d }) {
  return (
    <>
      <Tiles tiles={[{ value: d.kpis.loggedAcross, label: 'Assemblies logged', pct: d.kpis.loggedPct }, { value: d.kpis.best + '%', label: 'Best school' }, { value: d.kpis.lowest + '%', label: 'Lowest school' }, { value: d.schools, label: 'Schools' }]} />
      <Section n="1" title="Days logged per school">
        <Table><thead><tr><Th>School</Th><Th>Logged</Th><Th>Of days</Th><Th>%</Th><Th>Days not logged</Th></tr></thead>
          <tbody>{d.perSchool.map((s) => (<tr key={s.schoolId}><Td>{s.school}</Td><Td>{s.daysLogged}</Td><Td>{s.schoolDays}</Td><Td><Pct p={s.loggedPct} /></Td><Td>{s.daysNotLogged.join(', ') || '—'}</Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="2" title="Items done, % of logged assemblies">
        <Table><thead><tr><Th>Item</Th>{d.perSchool.map((s) => <Th key={s.schoolId}>{s.school}</Th>)}</tr></thead>
          <tbody>{d.itemLabels.map((lab) => (<tr key={lab}><Td>{lab}</Td>{d.perSchool.map((s) => { const it = s.items.find((x) => x.label === lab); return <Td key={s.schoolId}><Pct p={it?.donePct || 0} /></Td>; })}</tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function ActivitiesReport({ d }) {
  return (
    <>
      <Tiles tiles={[{ value: d.kpis.coverage, label: 'School-weeks with an activity', pct: d.kpis.coveragePct }, { value: d.kpis.activities, label: 'Activities logged' }, { value: d.kpis.photos, label: 'Photos uploaded' }, { value: d.schools, label: 'Schools' }]} />
      <Section n="1" title="Weekly coverage per school">
        <Table><thead><tr><Th>School</Th>{d.perSchool[0]?.weeks.map((_, i) => <Th key={i}>Week {i + 1}</Th>)}<Th>Covered</Th><Th>Activities</Th></tr></thead>
          <tbody>{d.perSchool.map((s) => (<tr key={s.schoolId}><Td>{s.school}</Td>{s.weeks.map((w, i) => <Td key={i}>{w ? 'Yes' : 'No'}</Td>)}<Td><Pct p={s.coveredPct} /></Td><Td>{s.activities}</Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="2" title="Activity list">
        <Table><thead><tr><Th>Date</Th><Th>School</Th><Th>Title</Th><Th>Photos</Th></tr></thead>
          <tbody>{d.list.map((a, i) => (<tr key={i}><Td>{a.date}</Td><Td>{a.school}</Td><Td>{a.title}</Td><Td>{a.photos}</Td></tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function MedicalReport({ d }) {
  return (
    <>
      <Tiles tiles={[{ value: d.kpis.awarenessSessions, label: 'Awareness sessions' }, { value: d.kpis.attended, label: 'Attended' }, { value: d.kpis.checkupDays, label: 'Checkup days' }, { value: d.kpis.childrenChecked, label: 'Children checked' }]} />
      <Section n="1" title="Per school">
        <Table><thead><tr><Th>School</Th><Th>Awareness</Th><Th>Attended</Th><Th>Checkup days</Th><Th>Children checked</Th></tr></thead>
          <tbody>{d.perSchool.map((s) => (<tr key={s.schoolId}><Td>{s.school}</Td><Td>{s.awarenessSessions}</Td><Td>{s.attended}</Td><Td>{s.checkupDays}</Td><Td>{s.childrenChecked}</Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="2" title="Awareness sessions">
        <Table><thead><tr><Th>Date</Th><Th>School</Th><Th>Topic</Th><Th>Presenter</Th><Th>Attended</Th></tr></thead>
          <tbody>{d.awarenessList.map((a, i) => (<tr key={i}><Td>{a.date}</Td><Td>{a.school}</Td><Td>{a.topic}</Td><Td>{a.presenter}</Td><Td>{a.attended}</Td></tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function FormationReport({ d }) {
  return (
    <>
      <Tiles tiles={[{ value: d.kpis.sessions, label: 'Formation sessions' }, { value: d.kpis.teachers, label: 'Teachers attended' }, { value: d.schools, label: 'Schools' }]} />
      <Section n="1" title="Per school">
        <Table><thead><tr><Th>School</Th><Th>Sessions</Th><Th>Teachers attended</Th></tr></thead>
          <tbody>{d.perSchool.map((s) => (<tr key={s.schoolId}><Td>{s.school}</Td><Td>{s.sessions}</Td><Td>{s.teachers}</Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="2" title="Session list">
        <Table><thead><tr><Th>Date</Th><Th>School</Th><Th>Topic</Th><Th>Presenter</Th><Th>Teachers</Th></tr></thead>
          <tbody>{d.list.map((a, i) => (<tr key={i}><Td>{a.date}</Td><Td>{a.school}</Td><Td>{a.topic}</Td><Td>{a.presenter}</Td><Td>{a.teachers}</Td></tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function FollowUpReport({ d }) {
  return (
    <>
      <Section n="1" title="Latest follow-up per school">
        <Table><thead><tr><Th>School</Th><Th>Date</Th>{d.questions.map((q, i) => <Th key={i}>{q}</Th>)}</tr></thead>
          <tbody>{d.perSchool.map((s) => (<tr key={s.schoolId}><Td>{s.school}</Td><Td>{s.date}</Td>{s.answers.map((a, i) => <Td key={i}>{a.a}</Td>)}</tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function ValuesReport({ d }) {
  return (
    <>
      <Tiles tiles={[{ value: d.kpis.coverage, label: 'Class-weeks covered', pct: d.kpis.coveragePct }, { value: d.weeks, label: 'Weeks' }, { value: d.schools, label: 'Schools' }]} />
      <Section n="1" title="Class-weeks covered per school">
        <Table><thead><tr><Th>School</Th><Th>Classes</Th><Th>Covered</Th><Th>%</Th></tr></thead>
          <tbody>{d.perSchool.map((s) => (<tr key={s.schoolId}><Td>{s.school}</Td><Td>{s.classes}</Td><Td>{s.covered}/{s.classWeeks}</Td><Td><Pct p={s.coveredPct} /></Td></tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function VisitationsReport({ d }) {
  return (
    <>
      <Tiles tiles={[{ value: d.kpis.visits, label: 'Class visits done', pct: d.kpis.donePct }, ...d.kpis.qYes.map((q) => ({ value: q.yesPct + '%', label: q.q, pct: q.yesPct }))]} />
      <Section n="1" title="Per school">
        <Table><thead><tr><Th>School</Th><Th>Classes</Th><Th>Visits</Th><Th>Expected</Th><Th>Done %</Th>{d.questions.map((q, i) => <Th key={i}>{q} Yes %</Th>)}</tr></thead>
          <tbody>{d.perSchool.map((s) => (<tr key={s.schoolId}><Td>{s.school}</Td><Td>{s.classes}</Td><Td>{s.visits}</Td><Td>{s.expected}</Td><Td><Pct p={s.donePct} /></Td>{s.questions.map((q, i) => <Td key={i}><Pct p={q.yesPct} /></Td>)}</tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function SchoolReport({ d }) {
  return (
    <>
      <Tiles tiles={[
        { value: d.kpis.assembly, label: 'Morning assembly days', pct: d.kpis.assemblyPct },
        { value: d.kpis.values, label: 'Class-weeks with values', pct: d.kpis.valuesPct },
        { value: d.kpis.activities, label: 'Weeks with an activity', pct: d.kpis.activitiesPct },
        { value: d.kpis.visitations, label: 'Class visitations', pct: d.kpis.visitationsPct },
      ]} />
      <Section n="1" title="Morning Assembly">
        <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>Logged on {d.assembly.loggedDays} of {d.assembly.schoolDays} school days.</p>
        <Table><thead><tr><Th>Item</Th><Th>Done</Th><Th>Not done</Th><Th>Done %</Th></tr></thead>
          <tbody>{d.assembly.items.map((it) => (<tr key={it.label}><Td>{it.label}{it.optional ? ' (optional)' : ''}</Td><Td>{it.done}</Td><Td>{it.notDone}</Td><Td><Pct p={it.donePct} /></Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="2" title="Values sessions">
        <Table><thead><tr><Th>Class</Th>{[...Array(d.values.weeks)].map((_, i) => <Th key={i}>Week {i + 1}</Th>)}<Th>Covered</Th></tr></thead>
          <tbody>{d.values.grid.map((row) => (<tr key={row.class}><Td>{row.class}</Td>{row.cells.map((c, i) => <Td key={i}>{c || '—'}</Td>)}<Td><Pct p={row.coveredPct} /></Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="3" title="Formation and medical">
        <Table><thead><tr><Th>Type</Th><Th>Date</Th><Th>Topic</Th><Th>Presenter</Th><Th>Count</Th></tr></thead>
          <tbody>{d.formationMedical.map((r, i) => (<tr key={i}><Td>{r.type}</Td><Td>{r.date}</Td><Td>{r.topic}</Td><Td>{r.presenter}</Td><Td>{r.count}</Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="4" title="Activities">
        <Table><thead><tr><Th>Week</Th><Th>Date</Th><Th>Title</Th><Th>Photos</Th></tr></thead>
          <tbody>{d.activities.list.map((a, i) => (<tr key={i}><Td>{a.week}</Td><Td>{a.date}</Td><Td>{a.title}</Td><Td>{a.photos}</Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="5" title="Classroom visitations (by the principal)">
        <Table><thead><tr><Th>Class</Th><Th>Visits</Th><Th>Of days</Th><Th>Done %</Th>{d.visitations.questions.map((q, i) => <Th key={i}>{q}: No</Th>)}</tr></thead>
          <tbody>{d.visitations.perClass.map((r) => (<tr key={r.class}><Td>{r.class}</Td><Td>{r.visits}</Td><Td>{r.ofDays}</Td><Td><Pct p={r.donePct} /></Td>{r.noCounts.map((n, i) => <Td key={i}>{n}</Td>)}</tr>))}</tbody>
        </Table>
      </Section>
      {d.followUp ? (
        <Section n="6" title="Follow Up">
          <Table><thead><tr><Th>Date</Th>{d.followUp.questions.map((q, i) => <Th key={i}>{q}</Th>)}</tr></thead>
            <tbody>{d.followUp.rows.map((r, i) => (<tr key={i}><Td>{r.date}</Td>{r.answers.map((a, j) => <Td key={j}>{a}</Td>)}</tr>))}</tbody>
          </Table>
        </Section>
      ) : (
        <Section n="6" title="Follow Up"><p className="text-xs" style={{ color: 'var(--muted)' }}>Not included in the principal's version of this report.</p></Section>
      )}
    </>
  );
}

function TeacherReport({ d }) {
  return (
    <>
      <Tiles tiles={[
        { value: d.kpis.visitations, label: 'Visitations' },
        { value: d.kpis.classesVisited.join(', ') || '—', label: 'Classes visited' },
        ...d.kpis.perQuestionYesPct.map((q) => ({ value: q.yesPct + '%', label: q.q, pct: q.yesPct })),
      ]} />
      <Section n="1" title="Answers per question">
        <Table><thead><tr><Th>Question</Th><Th>Yes</Th><Th>No</Th><Th>Yes %</Th><Th>Dates answered No</Th></tr></thead>
          <tbody>{d.questions.map((q, i) => (<tr key={i}><Td>{q.q}</Td><Td>{q.yes}</Td><Td>{q.no}</Td><Td><Pct p={q.yesPct} /></Td><Td>{q.noDates.join(', ') || '—'}</Td></tr>))}</tbody>
        </Table>
      </Section>
      <Section n="2" title="Per class">
        <Table><thead><tr><Th>Class</Th><Th>Visits</Th>{d.questions.map((q, i) => <Th key={i}>{q.q} Yes %</Th>)}</tr></thead>
          <tbody>{d.perClass.map((r, i) => (<tr key={i}><Td>{r.class}</Td><Td>{r.visits}</Td>{r.qYesPct.map((p, j) => <Td key={j}><Pct p={p} /></Td>)}</tr>))}</tbody>
        </Table>
      </Section>
      <Section n="3" title="Trend by week">
        <Table><thead><tr><Th>Week</Th><Th>Visits</Th><Th>All answers Yes %</Th></tr></thead>
          <tbody>{d.trend.map((r) => (<tr key={r.week}><Td>Week {r.week}</Td><Td>{r.visits}</Td><Td><Pct p={r.allYesPct} /></Td></tr>))}</tbody>
        </Table>
      </Section>
    </>
  );
}

function CountryReport({ d }) {
  return (
    <Section n="1" title="Per school summary">
      <Table><thead><tr><Th>School</Th><Th>Assembly %</Th><Th>Values %</Th><Th>Activities</Th><Th>Formation</Th><Th>Medical</Th><Th>Visitations %</Th></tr></thead>
        <tbody>{d.perSchool.map((s, i) => (<tr key={i}><Td>{s.school}</Td><Td><Pct p={s.assemblyPct} /></Td><Td><Pct p={s.valuesPct} /></Td><Td>{s.activities}</Td><Td>{s.formation}</Td><Td>{s.medical}</Td><Td><Pct p={s.visitationsPct} /></Td></tr>))}</tbody>
      </Table>
    </Section>
  );
}

function BirthdaysReport({ d }) {
  return (
    <Section n="1" title="Birthdays">
      <Table><thead><tr><Th>Name</Th><Th>Role / Class</Th><Th>School</Th><Th>Day</Th><Th>Month</Th></tr></thead>
        <tbody>{d.items.map((b, i) => (<tr key={i}><Td>{b.name}</Td><Td>{b.class || b.role}</Td><Td>{b.school}</Td><Td>{b.day}</Td><Td>{b.month}</Td></tr>))}</tbody>
      </Table>
    </Section>
  );
}

function Labeled({ label, children }) {
  return <div><label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{label}</label>{children}</div>;
}
