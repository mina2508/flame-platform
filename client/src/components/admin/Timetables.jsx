import { useEffect, useMemo, useRef, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { capScope } from '../../lib/permissions.js';
import { toast, confirmDialog } from '../Notify.jsx';
import TimetableBuilder from './TimetableBuilder.jsx';
import HolidaysPanel from './HolidaysPanel.jsx';
import { CountrySelect, FilterPill } from './EntityList.jsx';
import { useSchoolSemesters, SemesterPill, semesterRange } from './SemesterPicker.jsx';

// Timetables (requirements §13). Upload a school's weekly timetable as CSV,
// validate it against the country's Ministry rules, then save a versioned
// timetable. The active timetable powers Classroom Visitation pre-fill. Roles
// with only 'view' scope (principal) see the grids but cannot upload.
const DAY_NAMES = { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun' };
// The CSV header is FIXED and shown as a static, non-editable field. The user
// only edits the data rows; we prepend this header before sending to the API.
const CSV_HEADER = 'class,day,period,subject,teacher';
// Sample = data rows only (no header — the header is the static field).
const SAMPLE = `JHS 1,Monday,1,Mathematics,Ama Darko
JHS 1,Monday,2,English,Ama Darko
JHS 1,Tuesday,1,Science,Kofi Mensah`;

// Drop a leading header line from pasted/uploaded CSV (so a user who includes
// the header by habit doesn't get it duplicated — we always add our own).
function stripHeader(text) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (lines.length && /^\s*class\s*,/i.test(lines[0])) lines.shift();
  return lines.join('\n');
}

// `institutionType` is set by the Schools ⇄ Centers switch when the screen is
// used standalone from the top nav (Requirement 3.3); inside the hub it is the
// hub's fixed kind. It drives which institution kind the `/schools` fetch
// targets and the center/school operating labels. Defaults to 'school'.
//
// `schoolId` (optional) pre-scopes the screen to a single institution when it is
// hosted inside the InstitutionHub (Requirement 2.5). When supplied, the screen
// fixes on that institution and hides its own institution picker.
export default function Timetables({ institutionType = 'school', schoolId: scopedSchoolId = '' }) {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const scope = capScope(roles, 'uploadTimetable'); // 'own' | true | 'view' | false
  const canUpload = scope === true || scope === 'own' || scope === 'all';
  const isCenter = institutionType === 'education_center';
  const preScoped = !!scopedSchoolId;

  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(scopedSchoolId || '');
  // Schools: timetables belong to a semester (defaults to the current one).
  const { semesters, semesterId, setSemesterId, semester } = useSchoolSemesters(schoolId, institutionType !== 'education_center');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState(null);
  const [list, setList] = useState([]);
  const [grid, setGrid] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const fileRef = useRef(null);

  // Load the country list once for the filter (skipped when pre-scoped in the hub).
  useEffect(() => {
    if (preScoped) return;
    cachedGet('/countries').then((c) => setCountries(Array.isArray(c) ? c : [])).catch(() => setCountries([]));
  }, [preScoped]);

  useEffect(() => {
    // Pre-scoped inside the hub: lock onto the given institution and skip the
    // list fetch that only feeds the (now hidden) picker.
    if (preScoped) { setSchoolId(scopedSchoolId); return; }
    // Optional deep-link: /admin?tab=timetables&school=<id> preselects a school
    // (used by the "Edit rows" action on the timetable detail page).
    const preselect = new URLSearchParams(window.location.search).get('school');
    // Fetch the institutions of this kind, scoped to the selected country when
    // one is chosen so the picker isn't flooded with every school/center.
    const params = { kind: institutionType, paged: 0, scoped: '1' };
    if (countryId) params.countryId = countryId;
    api.get('/schools', { params }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      if (preselect && items.some((s) => s.id === preselect)) setSchoolId(preselect);
      else if (items[0]) setSchoolId(items[0].id);
      else setSchoolId('');
    }).catch(() => {});
    // Re-fetch whenever the institution kind or the country filter changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [institutionType, countryId, preScoped, scopedSchoolId]);

  function loadList(sid) {
    if (!sid) { setList([]); return; }
    api.get(`/timetables?schoolId=${sid}`).then((r) => setList(r.data || [])).catch(() => setList([]));
  }
  useEffect(() => { loadList(schoolId); setGrid(null); setPreview(null); }, [schoolId]);

  function onFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { setCsv(stripHeader(String(reader.result || ''))); setPreview(null); };
    reader.readAsText(f);
  }

  // Combine the fixed header with the user's data rows for the API.
  const fullCsv = () => `${CSV_HEADER}\n${csv}`;

  async function doPreview() {
    setErr(''); setMsg(''); setBusy(true); setPreview(null);
    try {
      const { data } = await api.post('/timetables/preview', { schoolId, csv: fullCsv() });
      setPreview(data);
    } catch (e) { setErr(e.response?.data?.error || 'Preview failed'); }
    finally { setBusy(false); }
  }

  async function doSave(confirm = false) {
    setErr(''); setMsg(''); setBusy(true);
    try {
      const { data } = await api.post('/timetables', { schoolId, csv: fullCsv(), confirm, semesterId: semesterId || undefined });
      setMsg(`Saved: ${data.saved || 0} new, ${data.updated || 0} updated.${data.warnings?.length ? ` ${data.warnings.length} warning(s).` : ''}`);
      toast.success(`Timetable saved (${data.saved || 0} new, ${data.updated || 0} updated)`);
      setCsv(''); setPreview(null); if (fileRef.current) fileRef.current.value = '';
      loadList(schoolId);
    } catch (e) {
      const d = e.response?.data;
      if (e.response?.status === 409 && d?.conflict) {
        const ok = await confirmDialog({ title: 'Scheduling conflict', message: `${d.message || 'A teacher or class is double-booked at the same day & period.'}\n\nProceed anyway? Previous entries are kept as history.`, confirmLabel: 'Proceed', danger: true });
        setBusy(false);
        if (ok) return doSave(true);
        return;
      }
      if (d?.errors?.length || d?.parseErrors?.length) {
        setPreview({ rows: [], parseErrors: d.parseErrors || [], errors: d.errors || [], warnings: d.warnings || [], summary: {} });
        setErr('Validation failed — fix the errors below, then Save.');
      } else setErr(d?.error || 'Save failed');
    } finally { setBusy(false); }
  }

  async function remove(id) {
    if (!(await confirmDialog({ title: 'Delete timetable version?', message: 'This timetable version will be removed.' }))) return;
    try { await api.delete(`/timetables/${id}`); if (grid?.id === id) setGrid(null); loadList(schoolId); toast.success('Deleted'); }
    catch (e) { setErr(e.response?.data?.error || 'Delete failed'); toast.error(e.response?.data?.error || 'Delete failed.'); }
  }

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const hasErrors = preview && (preview.parseErrors?.length || preview.errors?.length);

  return (
    <div className="space-y-4">
      {/* UI builder — dropdown-driven alternative to the CSV uploader. */}
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Build timetable (UI)</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Add rows with dropdowns for class and teacher — no CSV needed.
          </p>
        </div>
        {/* Pass the hub's pre-scope (schoolId) and the switch's kind through so
            the builder targets the right institution and tags center builds
            (Requirements 2.5, 3.3, 10.1). */}
        <TimetableBuilder
          onSaved={(sid) => { if (sid && sid !== schoolId) setSchoolId(sid); else loadList(schoolId); }}
          schoolId={scopedSchoolId}
          institutionType={institutionType}
        />
      </div>

      {/* Saved versions */}
      <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg mb-2">Saved timetables</h3>
        {list.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>{isCenter ? 'No timetables for this center yet.' : 'No timetables uploaded for this school yet.'}</p>
        ) : (
          <ul className="text-sm space-y-2">
            {list.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 p-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
                <span style={{ color: 'var(--ink)' }}>
                  <strong>{isCenter ? '🎓' : '🏫'} {t.schoolName || (isCenter ? 'Center' : 'School')}</strong> · {t.className || (isCenter ? 'Unassigned course' : 'Unassigned class')}
                  <span className="ml-2" style={{ color: 'var(--muted)' }}>{t.rowCount} slots</span>
                  {t.semesterName && <span className="badge ml-2" style={{ background: t.semesterFinalizedAt ? '#f1f1f1' : '#eef3f7', color: 'var(--ink)' }}>🗓️ {t.semesterName}{t.semesterStart ? ` · ${t.semesterStart} → ${t.semesterEnd}` : ''}{t.semesterFinalizedAt ? ' 🔒' : ''}</span>}
                  {t.active && <span className="ml-2 px-2 py-0.5 rounded-full text-xs" style={{ background: 'var(--flame)', color: '#fff' }}>Active</span>}
                </span>
                <span className="flex gap-2">
                  <a href={`/timetable/${t.id}`} className="text-xs underline" style={{ color: 'var(--flame)' }}>View</a>
                  {canUpload && <button onClick={() => remove(t.id)} className="text-xs underline" style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer' }}>Delete</button>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {grid && (
          <div className="mt-4">
            <GridTable rows={grid.rows} title={`${grid.school?.name || ''} — v${grid.version}`} />
          </div>
        )}
      </div>
      {/* Holidays — per-country date ranges that block attendance. */}
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Holidays</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Mark country holidays. Attendance can't be submitted on these dates.
          </p>
        </div>
        <HolidaysPanel />
      </div>

      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Upload CSV</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Columns: <code>class, day, period, subject, teacher</code>. Rows are merged into each class's timetable — a row with the same class + day + period updates the existing slot.
          </p>
        </div>

        {!preScoped && (
          <div className="flex items-center gap-2 flex-wrap">
            {/* Country filter: scope the institution picker to one country so
                it isn't flooded with every school/center at once. */}
            <CountrySelect countries={countries} value={countryId} onChange={setCountryId} />
            <FilterPill icon={isCenter ? '🎓' : '🏫'} label={isCenter ? 'Center' : 'School'} items={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type to search…" emptyLabel={isCenter ? 'No education centers' : 'No schools'} />
          </div>
        )}
      {!isCenter && semesters.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          <SemesterPill semesters={semesters} value={semesterId} onChange={setSemesterId} />
          <span className="text-xs" style={{ color: semester?.status === 'finalized' ? 'var(--danger)' : 'var(--muted)' }}>
            {semester ? `Saved into ${semester.name} (${semesterRange(semester)})${semester.status === 'finalized' ? ' — finalized, pick another semester' : ''}` : 'Pick the semester this timetable is for.'}
          </span>
        </div>
      )}

        {canUpload && (
          <div className="space-y-3 p-3 rounded-xl" style={{ background: '#fff6ef', border: '2px solid var(--flame)' }}>
            <div className="flex items-center gap-2 flex-wrap">
              <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={onFile} className="text-sm" />
              <button className="text-xs underline" style={{ color: 'var(--muted)', cursor: 'pointer', background: 'none', border: 'none' }}
                onClick={() => setCsv(SAMPLE)}>Insert sample</button>
            </div>
            {/* Fixed, non-editable header. Users only edit the data rows below. */}
            <div>
              <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--flame-deep)' }}>Columns (fixed)</span>
              <div className="w-full font-mono text-sm px-3 py-2 rounded-xl select-none"
                style={{ background: 'rgba(240,74,24,0.10)', border: '1px solid var(--flame)', color: 'var(--flame-deep)', fontWeight: 700 }}
                aria-readonly="true">
                {CSV_HEADER}
              </div>
            </div>
            <div>
              <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Data rows</span>
              <textarea className={inp + ' w-full font-mono'} style={{ ...st, minHeight: 120 }} value={csv}
                onChange={(e) => { setCsv(e.target.value); setPreview(null); }}
                placeholder={'JHS 1,Monday,1,Mathematics,Ama Darko'} />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button disabled={!csv || !schoolId || busy} onClick={doPreview}
                className="px-4 py-2 rounded-xl text-sm font-bold" style={{ cursor: 'pointer', border: '1px solid var(--line)', background: 'transparent', color: 'var(--ink)', opacity: (!csv || busy) ? 0.5 : 1 }}>
                Validate
              </button>
              <button disabled={!csv || !schoolId || busy || hasErrors} onClick={() => doSave(false)}
                className="px-4 py-2 rounded-xl text-sm font-bold" style={{ cursor: 'pointer', border: 'none', background: 'var(--flame)', color: '#fff', opacity: (!csv || busy || hasErrors) ? 0.5 : 1 }}>
                Save timetable
              </button>
            </div>
          </div>
        )}
        {!canUpload && scope === 'view' && (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>You can view timetables for your school but not upload them.</p>
        )}

        {msg && <p className="text-sm" style={{ color: 'var(--good, #1a7f4b)' }}>{msg}</p>}
        {err && <p className="text-sm" style={{ color: 'var(--danger)' }}>{err}</p>}

        {preview && (
          <div className="space-y-2">
            {preview.parseErrors?.length > 0 && (
              <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(200,40,40,0.08)', color: 'var(--danger)' }}>
                <b>Parse errors:</b>
                <ul className="list-disc ml-5">{preview.parseErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
              </div>
            )}
            {preview.errors?.length > 0 && (
              <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(200,40,40,0.08)', color: 'var(--danger)' }}>
                <b>Ministry rule errors:</b>
                <ul className="list-disc ml-5">{preview.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
              </div>
            )}
            {preview.warnings?.length > 0 && (
              <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(210,150,20,0.1)', color: '#9a6a00' }}>
                <b>Warnings:</b>
                <ul className="list-disc ml-5">{preview.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </div>
            )}
            {preview.rows?.length > 0 && <GridTable rows={preview.rows} title={`Preview — ${preview.rows.length} rows`} />}
          </div>
        )}
      </div>

    </div>
  );
}

// Weekly grid rendered as a simple table grouped by day.
function GridTable({ rows, title }) {
  const byDay = useMemo(() => {
    const m = {};
    for (const r of rows) { (m[r.day] ||= []).push(r); }
    return m;
  }, [rows]);
  const days = Object.keys(byDay).map(Number).sort((a, b) => a - b);
  return (
    <div>
      {title && <div className="text-sm font-bold text-ink mb-2">{title}</div>}
      <div className="overflow-x-auto">
        <table className="text-xs w-full" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
              <th className="p-1">Day</th><th className="p-1">Period</th>
              <th className="p-1">Class</th><th className="p-1">Subject</th><th className="p-1">Teacher</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => byDay[d].map((r, i) => (
              <tr key={`${d}-${i}`} style={{ borderTop: '1px solid var(--line)' }}>
                <td className="p-1">{i === 0 ? (r.dayName || DAY_NAMES[d] || d) : ''}</td>
                <td className="p-1">{r.period ?? ''}</td>
                <td className="p-1">{r.className}</td>
                <td className="p-1">{r.subject}</td>
                <td className="p-1">{r.teacherName || ''}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
