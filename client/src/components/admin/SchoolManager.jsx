import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import LocationPicker from './LocationPicker.jsx';
import { toast, confirmDialog } from '../Notify.jsx';
import { emailError, validatePhone, dialCodeOf } from '../../lib/validate.js';
import Pagination from './Pagination.jsx';
import StudentBrowser from '../ui/StudentBrowser.jsx';
import { CountrySelect } from './EntityList.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';

// Known school log types — mirrors the server's /logs/types/school response.
// Used as a safety fallback so the "Add Log / Task" dropdown is never empty
// even if that fetch is slow or momentarily fails.
const FALLBACK_LOG_TYPES = [
  { id: 'medical_log', label: 'Medical Log', icon: '🏥' },
  { id: 'principals_visit', label: 'Principals Visit', icon: '🏫' },
  { id: 'follow_up', label: 'Follow Up', icon: '✚' },
  { id: 'activities', label: 'Activities', icon: '🎉' },
  { id: 'values_class', label: 'Values Class', icon: '❤' },
  { id: 'task', label: 'Task', icon: '📋' },
];

// `kind` = 'school' (default) | 'education_center'. The Education Center tab
// renders this same manager with kind='education_center': it filters the list,
// stamps new records with that kind, and relabels the UI (Education Center,
// Courses/Levels, Learners) — centers reuse all the shared school machinery.
const KIND_LABELS = {
  school: { one: 'School', add: '+ Add School', nameph: 'School name *', save: 'Save school', empty: 'No schools found.', count: 'schools', sub: 'classes' },
  education_center: { one: 'Education Center', add: '+ Add Education Center', nameph: 'Education center name *', save: 'Save education center', empty: 'No education centers found.', count: 'centers', sub: 'courses' },
};

export default function SchoolManager({ open: openProp, onToggle, kind = 'school', standalone = false }) {
  const LBL = KIND_LABELS[kind] || KIND_LABELS.school;
  const isCenter = kind === 'education_center';
  const [schools, setSchools] = useState([]);
  const [countries, setCountries] = useState([]);
  const [openState, setOpenState] = useState(false);
  const isControlled = openProp !== undefined;
  // Standalone (dedicated Schools/Centers screen) is always expanded — no toggle.
  const open = standalone ? true : (isControlled ? openProp : openState);
  const toggleOpen = () => { if (isControlled) onToggle?.(); else setOpenState(o => !o); };
  const [expanded, setExpanded] = useState(null);
  const [form, setForm] = useState({ name: '', city: '', address: '', phone: '', email: '', countryId: '', latitude: null, longitude: null });
  const [assignFor, setAssignFor] = useState(null); // school whose principal is being assigned (popup)
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  // filter + search + pagination
  const [fCountry, setFCountry] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);
  // `loaded` gates the "No schools found." message so the empty state never
  // flashes before the first fetch resolves.
  const [loaded, setLoaded] = useState(false);

  async function loadSchools(country = fCountry, pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ page: pg, perPage: pp, kind });
    if (country) params.append('countryId', country);
    if (term) params.append('q', term);
    try {
      const { data } = await api.get('/schools?' + params.toString());
      if (Array.isArray(data)) { setSchools(data); setTotal(null); }
      else { setSchools(data.items || []); setTotal(data.total ?? null); }
    } finally {
      setLoaded(true);
    }
  }
  async function loadCountries() { const d = await cachedGet('/countries'); setCountries(Array.isArray(d) ? d : (d?.items || [])); }
  const load = () => { loadSchools(); loadCountries(); };
  useEffect(() => { loadCountries(); }, []);
  useEffect(() => { loadSchools(); }, [fCountry, page, perPage]);
  useListRefresh(() => loadSchools());
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadSchools(fCountry, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  async function addSchool(e) {
    e.preventDefault();
    if (busy) return;
    if (!form.countryId) { toast.error(isCenter ? 'A country is required for an education center.' : 'A country is required for a school.'); return; }
    const emErr = emailError(form.email);
    if (emErr) { toast.error(emErr); return; }
    const dial = dialCodeOf(countries.find((c) => c.id === form.countryId));
    const raw = String(form.phone || '').trim();
    const ph = validatePhone(raw && dial && !raw.startsWith('+') ? dial + raw.replace(/^0+/, '') : raw, dial, false);
    if (!ph.ok) { toast.error(ph.error); return; }
    setBusy(true);
    try {
      const payload = { ...form, kind, phone: ph.value || '' };
      // Only send grade-scale when it's a center and a value was entered.
      if (!isCenter || payload.gradeScaleMax == null) delete payload.gradeScaleMax;
      if (!isCenter || payload.gradePassMark == null) delete payload.gradePassMark;
      const { data } = await api.post('/schools', payload);
      setSchools(prev => [data, ...prev.filter(s => s.id !== data.id)]);
      setForm({ name: '', city: '', address: '', phone: '', email: '', countryId: '', latitude: null, longitude: null });
      loadSchools(fCountry, 1, perPage, q); // background reconcile (brings nested relations / classes)
      toast.success(isCenter ? 'Education center created' : 'School created');
    } catch (err) {
      toast.error(err?.response?.data?.error || (isCenter ? 'Could not create education center.' : 'Could not create school.'));
    } finally {
      setBusy(false);
    }
  }
  const filteredSchools = schools;
  const inp = "border rounded-xl px-3 py-2 text-sm";

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      {/* Collapsible header only when embedded (accordion). Standalone = the
          dedicated Schools/Centers screen, so no redundant toggle. */}
      {!standalone && (
        <button onClick={toggleOpen} className="w-full text-left font-serif text-lg text-ink flex justify-between items-center" style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
          <span>{isCenter ? 'Education Centers' : 'Schools'}</span>
          <span className="text-sm" style={{ color: 'var(--muted)' }}>{total ?? schools.length} items {open ? '▲' : '▼'}</span>
        </button>
      )}

      {open && (
        <div className={`${standalone ? '' : 'mt-4 '}space-y-4`}>
          <div className="flex items-center justify-end">
            <button type="button" onClick={() => setShowAdd(s => !s)} className="pill-btn pill-btn-primary text-sm">{showAdd ? 'Close' : LBL.add}</button>
          </div>
          {/* Add school (toggled) */}
          {showAdd && (
          <form onSubmit={addSchool} className="grid gap-2 p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
            <div className="flex gap-2 flex-wrap">
              <input placeholder={LBL.nameph} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
              <select value={form.countryId} onChange={e => setForm({ ...form, countryId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required>
                <option value="">Country * (required)...</option>
                {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="flex gap-2 flex-wrap">
              <input placeholder="City" value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} className={`${inp} flex-1 min-w-[100px]`} style={{ borderColor: 'var(--line)' }} />
              <input placeholder="Exact address" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} className={`${inp} flex-1 min-w-[100px]`} style={{ borderColor: 'var(--line)' }} />
            </div>
            <div className="flex gap-2 flex-wrap">
              {(() => {
                const dial = dialCodeOf(countries.find((c) => c.id === form.countryId));
                return (
                  <div className="flex items-stretch flex-1 min-w-[140px] rounded-xl border overflow-hidden" style={{ borderColor: 'var(--line)' }}>
                    {dial && <span className="px-3 py-2 text-sm font-bold flex items-center" style={{ background: '#f7efe5', color: 'var(--ink)', borderRight: '1px solid var(--line)' }}>{dial}</span>}
                    <input placeholder={dial ? 'Phone (local number)' : 'Phone (choose a country first)'} inputMode="tel" value={form.phone}
                      onChange={e => setForm({ ...form, phone: e.target.value })} className="flex-1 min-w-0 px-3 py-2 text-sm outline-none" />
                  </div>
                );
              })()}
              <input type="email" placeholder="Email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={`${inp} flex-1 min-w-[100px]`} style={{ borderColor: 'var(--line)' }} />
            </div>
            {/* Grade max / pass mark are now set per course in the center's Academics tab. */}
            <LocationPicker
              value={{ latitude: form.latitude, longitude: form.longitude }}
              onChange={(lat, lng) => setForm({ ...form, latitude: lat, longitude: lng })}
              nameHint={form.name}
              cityHint={form.city}
              countryHint={countries.find(c => c.id === form.countryId)?.name || ''}
            />
            <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : LBL.save}</button>
          </form>
          )}

          {/* Search + searchable country filter (scales to hundreds of countries) */}
          <div className="flex items-center gap-3 flex-wrap">
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Search by name, city, region…" className={`${inp} flex-1 min-w-[180px]`} style={{ borderColor: 'var(--line)' }} />
            <CountrySelect countries={countries} value={fCountry} onChange={(id) => { setFCountry(id); setPage(1); }} />
            <span className="badge badge-info text-xs">{total != null ? total : filteredSchools.length} {LBL.count}</span>
          </div>

          {/* No-principal summary: count schools missing a principal so the gap
              is visible at a glance (role-based-views). Schools only. */}
          {!isCenter && (() => {
            const missing = filteredSchools.filter(s => s.hasPrincipal === false).length;
            return missing > 0 ? (
              <div className="text-xs px-3 py-2 rounded-xl" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784' }}>
                ⚠ {missing} {missing === 1 ? 'school has' : 'schools have'} no principal assigned.
              </div>
            ) : null;
          })()}

          {/* School list */}
          {filteredSchools.map(s => {
            const noPrincipal = s.hasPrincipal === false; // schools only; centers are null
            return (
            <div key={s.id} className="rounded-xl border bg-white" style={{ borderColor: noPrincipal ? '#f3c7a0' : 'var(--line)', background: noPrincipal ? 'linear-gradient(180deg,#fff8ef,#fff)' : '#fff' }}>
              <div className="flex items-center justify-between p-3 gap-2 flex-wrap">
                <button onClick={() => setExpanded(expanded === s.id ? null : s.id)} className="text-left flex-1 min-w-[140px]" style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                  <strong className="text-ink">{s.name}</strong>
                  {noPrincipal && (
                    <span className="ml-2 text-xs font-bold" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784', borderRadius: 999, padding: '2px 8px' }}>⚠ No principal</span>
                  )}
                  <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                    {s.city} · {s.classes?.length || 0} {LBL.sub}
                    {s.latitude != null && s.longitude != null ? ' · 📍 located' : ' · 📍 no location'}
                    {' '}{expanded === s.id ? '▲' : '▼'}
                  </span>
                </button>
                <div className="flex items-center gap-3 shrink-0">
                  {/* Quick-fix entry: jump into the hub's Principal module. */}
                  {noPrincipal && (
                    <button type="button" onClick={() => setAssignFor(s)} className="text-xs font-bold" style={{ color: 'var(--flame-deep)', border: '1px solid var(--flame)', borderRadius: 999, padding: '5px 11px', background: '#fff', cursor: 'pointer' }}>
                      Assign principal
                    </button>
                  )}
                  {/* Open the single-institution management surface (InstitutionHub)
                      via ?manage=<kind>:<id> (Requirement 1.5). AdminHome reads
                      this param on mount and mounts the hub for this institution.
                      We keep ?tab so dismissing the hub returns to this list. */}
                  <a
                    href={`/admin?tab=${isCenter ? 'centers' : 'schools'}&manage=${kind}:${s.id}`}
                    className="pill-btn pill-btn-primary text-xs"
                  >
                    Manage →
                  </a>
                  <a href={`/school/${s.id}`} className="text-xs font-bold" style={{ color: 'var(--sky)' }}>Details →</a>
                </div>
              </div>
              {expanded === s.id && <SchoolDetail school={s} onChange={load} isCenter={isCenter} />}
            </div>
          );})}
          {/* Only show the empty message AFTER the first fetch, so it never
              flashes over the (not-yet-loaded) list. */}
          {!loaded && filteredSchools.length === 0 && (
            <div className="flex items-center justify-center py-8"><span className="flame-spinner" /></div>
          )}
          {loaded && filteredSchools.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>{LBL.empty}</p>}

          <Pagination page={page} perPage={perPage} total={total}
            onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
        </div>
      )}
      {assignFor && (
        <AssignPrincipalPopup school={assignFor} onClose={() => setAssignFor(null)}
          onDone={() => { setAssignFor(null); loadSchools(); }} />
      )}
    </div>
  );
}

// Quick "Assign principal" popup from the Schools list — no need to open Manage.
// Same rules as the hub: pick from the school's eligible people (teachers/workers
// of the school, priests/residents of its country); one principal per school.
function AssignPrincipalPopup({ school, onClose, onDone }) {
  const [eligible, setEligible] = useState(null);
  const [personId, setPersonId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/schools/${school.id}/eligible-teachers`)
      .then((r) => setEligible(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setEligible([]));
  }, [school.id]);
  async function save(e) {
    e.preventDefault();
    if (!personId) { toast.error('Please pick a person.'); return; }
    setBusy(true);
    try {
      await api.post(`/schools/${school.id}/principal`, { personId });
      toast.success('Principal assigned');
      onDone();
    } catch (err) { toast.error(err?.response?.data?.error || 'Could not assign.'); setBusy(false); }
  }
  const none = eligible !== null && eligible.length === 0;
  // Portal to <body> so the popup centres on screen (an animated ancestor's
  // transform would otherwise trap position:fixed inside the list card).
  return createPortal(
    <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4" style={{ background: 'rgba(15,23,42,0.45)' }} onClick={onClose}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="glass-card p-5 w-full max-w-md space-y-3" style={{ borderRadius: 18, background: '#fff' }}>
        <h3 className="font-serif text-ink text-lg">Assign principal · {school.name}</h3>
        {eligible === null ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
        ) : eligible.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No eligible people yet. Add a teacher or worker to this school (or a priest/resident in its country) first.</p>
        ) : (
          <div className="space-y-1.5 max-h-72 overflow-auto pr-1" role="radiogroup" aria-label="Pick a person">
            <p className="text-xs" style={{ color: 'var(--muted)' }}>Pick who will be the principal:</p>
            {eligible.map((p) => {
              const on = personId === p.id;
              return (
                <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => setPersonId(p.id)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-sm"
                  style={{ border: `1.5px solid ${on ? 'var(--flame)' : 'var(--line)'}`, background: on ? '#fff3ec' : '#fff', cursor: 'pointer' }}>
                  <span className="font-bold" style={{ color: 'var(--ink)' }}>{on ? '● ' : '○ '}{p.fullName}</span>
                  {p.position && <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'rgba(31,45,61,0.06)', color: 'var(--muted)' }}>{p.position}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} className="pill-btn text-sm">{none ? 'Close' : 'Cancel'}</button>
          {!none && (
            <button type="submit" disabled={busy || !personId} className="pill-btn pill-btn-primary text-sm" style={{ opacity: busy || !personId ? 0.5 : 1 }}>{busy ? 'Saving…' : 'Assign'}</button>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}

function SchoolDetail({ school, isCenter = false }) {
  // For education centers, class-grades are "Courses / Levels" and learners
  // don't have a per-class timetable, so we relabel and drop the timetable hint.
  const UNIT = isCenter ? 'Course / Level' : 'Level';
  const UNITS = isCenter ? 'Courses / Levels' : 'Levels';
  const [classes, setClasses] = useState([]);
  const [levels, setLevels] = useState([]); // global level catalog (schools)
  const [newClass, setNewClass] = useState({ name: '', stage: '', levelId: '', teacherId: '', timeSlot: '', schedule: 'weekday' });
  const [studentFor, setStudentFor] = useState(null);
  const [board, setBoard] = useState(null);
  const [schoolLogTypes, setSchoolLogTypes] = useState([]);
  const [logForm, setLogForm] = useState({ logTypeId: 'medical_log', summary: '', logDate: '', status: 'expected', valuesClassId: '', showOnDashboard: true });
  const [editingLog, setEditingLog] = useState(null); // { id, logTypeId, summary, logDate, status, showOnDashboard }
  const [schoolPeople, setSchoolPeople] = useState([]);
  const [allPeople, setAllPeople] = useState([]);
  const [assignPersonId, setAssignPersonId] = useState('');
  const [assignRole, setAssignRole] = useState('Principal');
  const SCHOOL_ROLES = ['Principal', 'Teacher', 'Worker', 'Resident', 'Priest', 'Other'];
  // Values classes available to pick when logging a Values Class at this school.
  const [valuesClasses, setValuesClasses] = useState([]);

  async function load() {
    // All six reads in parallel; people in light mode (dropdowns only need names).
    // Each read is independent — one slow/failing call must NOT blank the rest.
    // (A single rejected promise in Promise.all would leave every dropdown empty.)
    const [cls, brd, slt, sp, ap, vc, lv] = await Promise.allSettled([
      api.get(`/classes?schoolId=${school.id}`).then(r => r.data),
      api.get(`/schools/${school.id}/tasks`).then(r => r.data),
      cachedGet('/logs/types/school'),
      api.get(`/people?schoolId=${school.id}&light=1`).then(r => r.data),
      // Only people in THIS school's country are eligible for a role here
      // (requirements §4.1). Fall back to all people if the school has no country.
      cachedGet(school.countryId ? `/people?light=1&countryId=${school.countryId}` : '/people?light=1'),
      cachedGet('/values-classes'),
      cachedGet('/levels'),
    ]);
    const val = (r, fallback) => (r.status === 'fulfilled' && r.value ? r.value : fallback);
    setClasses(val(cls, []));
    setBoard(val(brd, null));
    // Never let the log-type dropdown be empty — fall back to the known set.
    setSchoolLogTypes(val(slt, FALLBACK_LOG_TYPES));
    setSchoolPeople(val(sp, []));
    setAllPeople(val(ap, []));
    setValuesClasses(val(vc, []));
    setLevels(val(lv, []));
  }
  useEffect(() => { load(); }, []);

  // Assign an existing person to THIS school with a role (Principal/Worker/Resident...).
  async function assignPerson(e) {
    e.preventDefault();
    if (!assignPersonId) { toast.error('Select a person.'); return; }
    try {
      const picked = allPeople.find((p) => p.id === assignPersonId);
      const isTeacher = picked && (picked.position === 'Teacher' || picked.assignedRole === 'Teacher');
      if (assignRole === 'Teacher' && isTeacher && picked.schoolId && picked.schoolId !== school.id) {
        // A teacher can work at several schools: add this one, keep the main school.
        await api.post(`/schools/${school.id}/extra-teachers`, { personId: assignPersonId });
        setAssignPersonId(''); setAssignRole('Principal');
        load();
        toast.success('Teacher added to this school too');
        return;
      }
      await api.patch(`/people/${assignPersonId}`, { schoolId: school.id, position: assignRole });
      setAssignPersonId(''); setAssignRole('Principal');
      load();
      toast.success('Person assigned');
    } catch (err) {
      // Server enforces the country-match rule (409) — surface it clearly.
      toast.error(err.response?.data?.error || 'Could not assign this person to the school.');
    }
  }
  // Change a school person's role, or remove them from the school.
  async function setPersonRole(personId, position) {
    await api.patch(`/people/${personId}`, { position });
    load();
  }
  async function removeExtra(personId) {
    if (await confirmDialog({ title: 'Remove from this school?', message: 'The teacher stays at their main school.', confirmLabel: 'Remove' })) {
      await api.delete(`/schools/${school.id}/extra-teachers/${personId}`); load();
    }
  }
  async function removeFromSchool(personId) {
    if (await confirmDialog({ title: 'Remove from school?', message: 'This person will be unassigned from the school.', confirmLabel: 'Remove' })) { await api.patch(`/people/${personId}`, { schoolId: null }); load(); toast.success('Removed from school'); }
  }

  async function createLog(e) {
    e.preventDefault();
    if (!logForm.summary.trim()) { toast.error('Summary is required.'); return; }
    if (!logForm.logDate) { toast.error('Date is required.'); return; }
    if (logForm.logTypeId === 'values_class' && !logForm.valuesClassId) { toast.error('Select a values class.'); return; }

    // When logging a Values Class, (a) record which values class in the summary,
    // and (b) make sure that values class is assigned to this school.
    let summary = logForm.summary;
    if (logForm.logTypeId === 'values_class' && logForm.valuesClassId) {
      const vc = valuesClasses.find(v => v.id === logForm.valuesClassId);
      if (vc) summary = `[${vc.title}] ${summary}`;
      // Ensure assignment to this school (idempotent — adds if not already assigned).
      const assignedSchoolIds = (vc?.schools || []).map(s => s.schoolId || s.school?.id).filter(Boolean);
      if (!assignedSchoolIds.includes(school.id)) {
        await api.patch(`/values-classes/${logForm.valuesClassId}`, { schoolIds: [...assignedSchoolIds, school.id] }).catch(() => {});
      }
      // Reflect the log status onto the per-school values-class status.
      await api.patch(`/values-classes/${logForm.valuesClassId}/school/${school.id}`, { status: logForm.status }).catch(() => {});
    }

    try {
      await api.post('/logs', {
        logTypeId: logForm.logTypeId, summary, logDate: logForm.logDate,
        status: logForm.status, schoolId: school.id, showOnDashboard: logForm.showOnDashboard,
      });
      setLogForm({ logTypeId: 'medical_log', summary: '', logDate: '', status: 'expected', valuesClassId: '', showOnDashboard: true });
      load();
      toast.success('Log added');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add log.');
    }
  }
  async function saveLogEdit() {
    if (!editingLog.summary.trim()) { toast.error('Summary is required.'); return; }
    if (!editingLog.logDate) { toast.error('Date is required.'); return; }
    const { id, ...data } = editingLog;
    try {
      await api.patch(`/logs/${id}`, data);
      setEditingLog(null);
      load();
      toast.success('Changes saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save changes.');
    }
  }
  async function deleteLog(id) {
    if (await confirmDialog({ message: 'Delete this entry? This can\u2019t be undone.' })) { await api.delete(`/logs/${id}`); load(); toast.success('Deleted'); }
  }

  // Update the per-school status of a task item (expected|pending|completed).
  async function setStatus(item, status) {
    if (item.kind === 'log') await api.patch(`/logs/${item.id}`, { status });
    else if (item.kind === 'values') await api.patch(`/values-classes/${item.id}/school/${school.id}`, { status });
    else if (item.kind === 'curriculum') await api.patch(`/curriculum-docs/${item.id}/school/${school.id}`, { status });
    else if (item.kind === 'formation') await api.patch(`/formation/${item.id}/school/${school.id}`, { status });
    load();
  }

  async function addClass(e) {
    e.preventDefault();
    try {
      if (!isCenter && !newClass.levelId) { toast.error('Please pick a level.'); return; }
      await api.post('/classes', { ...newClass, schoolId: school.id, order: classes.length + 1 });
      setNewClass({ name: '', stage: '', levelId: '', teacherId: '', timeSlot: '', schedule: 'weekday' });
      load();
      toast.success(isCenter ? 'Course / level created' : 'Class grade created');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not create class.');
    }
  }
  async function removeClass(id) { if (await confirmDialog({ message: 'Delete this class grade? This can\u2019t be undone.' })) { await api.delete(`/classes/${id}`); load(); toast.success('Deleted'); } }

  const inp = "border rounded-lg px-3 py-2 text-sm";

  const STATUSES = ['expected', 'pending', 'completed'];
  const STATUS_LABEL = { expected: 'Expected', pending: 'Pending', completed: 'Completed' };
  const STATUS_COLOR = { expected: 'badge-info', pending: 'badge-watch', completed: 'badge-good' };

  const today = new Date().toISOString().slice(0, 10);
  const inpSm = "border rounded-lg px-2 py-1.5 text-sm";

  // Read-only items (assigned content: values/curriculum/formation) — status only
  function AssignRow({ item }) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border p-2 bg-white text-xs" style={{ borderColor: 'var(--line)' }}>
        <span className="flex-1 truncate">
          <span className={`badge ${STATUS_COLOR[item.status]} mr-2`}>{STATUS_LABEL[item.status] || item.status}</span>
          <span className="font-bold capitalize" style={{ color: 'var(--muted)' }}>{item.kind}</span> · {item.title}
        </span>
        <select value={item.status} onChange={e => setStatus(item, e.target.value)} className="border rounded-lg px-2 py-1 text-xs" style={{ borderColor: 'var(--line)' }}>
          {STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </div>
    );
  }

  // Editable school-level logs (medical log, principals visit, task, etc.)
  function LogRow({ item }) {
    const isEditing = editingLog?.id === item.id;
    if (isEditing) {
      return (
        <div className="rounded-lg border p-2 bg-white grid gap-2 text-xs" style={{ borderColor: 'var(--sky)' }}>
          <div className="flex gap-2 flex-wrap">
            <select value={editingLog.logTypeId} onChange={e => setEditingLog({ ...editingLog, logTypeId: e.target.value })} className={inpSm} style={{ borderColor: 'var(--line)' }}>
              {schoolLogTypes.map(t => <option key={t.id} value={t.id}>{t.icon} {t.label}</option>)}
            </select>
            <DateField value={editingLog.logDate} onChange={v => setEditingLog({ ...editingLog, logDate: v })} placeholder="Date" />
            <select value={editingLog.status} onChange={e => setEditingLog({ ...editingLog, status: e.target.value })} className={inpSm} style={{ borderColor: 'var(--line)' }}>
              {STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </div>
          <textarea value={editingLog.summary} onChange={e => setEditingLog({ ...editingLog, summary: e.target.value })} className={inpSm} rows={2} placeholder="Summary *" style={{ borderColor: 'var(--line)' }} />
          <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--muted)' }}>
            <input type="checkbox" checked={editingLog.showOnDashboard !== false} onChange={e => setEditingLog({ ...editingLog, showOnDashboard: e.target.checked })} />
            Show on dashboard
          </label>
          <div className="flex gap-2">
            <button onClick={saveLogEdit} className="pill-btn pill-btn-primary text-xs">Save</button>
            <button onClick={() => setEditingLog(null)} className="pill-btn text-xs">Cancel</button>
          </div>
        </div>
      );
    }
    return (
      <div className="rounded-lg border p-2 bg-white text-xs" style={{ borderColor: 'var(--line)' }}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex-1">
            <span className={`badge ${STATUS_COLOR[item.status]} mr-2`}>{STATUS_LABEL[item.status] || item.status}</span>
            <strong>{item.title}</strong>
            {item.logDate && <span className="ml-1" style={{ color: 'var(--muted)' }}>· {String(item.logDate).slice(0, 10)}</span>}
            {item.showOnDashboard === false && <span className="ml-2" title="Hidden from dashboard" style={{ color: 'var(--muted)' }}>🚫📊</span>}
          </span>
          <div className="flex gap-2">
            <button onClick={() => setEditingLog({ id: item.id, logTypeId: schoolLogTypes.find(t => t.label === item.title)?.id || 'task', summary: item.notes || '', logDate: String(item.logDate || '').slice(0, 10), status: item.status, showOnDashboard: item.showOnDashboard !== false })} className="font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Edit</button>
            <button onClick={() => deleteLog(item.id)} className="font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
          </div>
        </div>
        {item.notes && <p className="mt-1" style={{ color: 'var(--muted)' }}>{item.notes}</p>}
      </div>
    );
  }

  const assigned = board ? [...board.values, ...board.curriculum, ...board.formation] : [];

  return (
    <div className="p-3 pt-0 space-y-3">
      {/* Daily logging now happens ONLY through the "Log a Form" tab (the 8
          structured forms). The old free-text "Add Log / Task" entry has been
          retired so Dashboard and Reports share one source of truth. Any legacy
          entries below stay viewable/removable.
          Education centers have no morning assembly / values / activities, so
          this activity-logging hint is hidden for them. */}
      {!isCenter && (
        <div className="text-xs px-3 py-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', color: 'var(--muted)', border: '1px solid var(--line)' }}>
          To record school activity (morning assembly, values, visitations, medical, activities, follow-ups), use the <strong>Log a Form</strong> tab. The dashboard and reports are built from those entries.
        </div>
      )}

      {/* Legacy school-level logs — view/delete only (no new entries) */}
      {board && board.logs.length > 0 && (
        <div>
          <h4 className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>Legacy logs ({board.logs.length})</h4>
          {board.logs.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--muted)' }}>No logs or tasks yet.</p>
          ) : (
            <div className="grid gap-1.5">
              {board.logs.map(i => <LogRow key={`log-${i.id}`} item={i} />)}
            </div>
          )}
        </div>
      )}

      {/* Assigned content (values / curriculum / formation) — status only.
          Education centers don't run values/curriculum/formation, so hidden. */}
      {!isCenter && assigned.length > 0 && (
        <div>
          <h4 className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>Assigned Content ({assigned.length})</h4>
          <div className="grid gap-1.5">
            {board.values.map(i => <AssignRow key={`val-${i.id}`} item={i} />)}
            {board.curriculum.map(i => <AssignRow key={`cur-${i.id}`} item={i} />)}
            {board.formation.map(i => <AssignRow key={`form-${i.id}`} item={i} />)}
          </div>
        </div>
      )}

      {/* People & Roles — assign principal / worker / resident from existing people */}
      <div>
        <h4 className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>People & Roles ({schoolPeople.length})</h4>
        <form onSubmit={assignPerson} className="flex gap-2 flex-wrap items-center p-3 rounded-xl mb-2" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
          <select value={assignPersonId} onChange={e => setAssignPersonId(e.target.value)} className={inpSm} style={{ borderColor: 'var(--line)' }}>
            <option value="">Select a person (this country only)...</option>
            {allPeople.map(p => {
              // Mark people who already hold a role, with their current role.
              const hasRole = !!(p.position && p.position !== 'Other');
              const here = p.schoolId === school.id || schoolPeople.some((x) => x.id === p.id);
              const roleLabel = hasRole ? ` — ${p.position}${here ? ' (here)' : (p.schoolId ? (p.position === 'Teacher' ? ' (another school — can also teach here)' : ' (another school)') : '')}` : '';
              return (
                <option key={p.id} value={p.id}>
                  {hasRole ? '● ' : ''}{p.fullName}{roleLabel}
                </option>
              );
            })}
          </select>
          <select value={assignRole} onChange={e => setAssignRole(e.target.value)} className={inpSm} style={{ borderColor: 'var(--line)' }}>
            {SCHOOL_ROLES.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
          <button className="pill-btn pill-btn-primary text-xs">Assign to school</button>
        </form>
        <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>Only people in this school's country are listed. ● marks people who already hold a role (shown next to their name).</p>
        {schoolPeople.length > 0 && (
          <PeopleRolesList people={schoolPeople} roles={SCHOOL_ROLES}
            onRole={setPersonRole} onRemove={(p) => (p.alsoHere ? removeExtra(p.id) : removeFromSchool(p.id))} />
        )}
      </div>

      <h4 className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>{UNITS}</h4>
      <form onSubmit={addClass} className="grid gap-2 p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          {isCenter ? (
            <input placeholder="Course / level name *" value={newClass.name} onChange={e => setNewClass({ ...newClass, name: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} required />
          ) : (
            <>
              {/* Level is a required pick from the GLOBAL catalog, unique per
                  school (levels already used here are disabled). */}
              <select value={newClass.levelId}
                onChange={e => {
                  const lv = levels.find(l => l.id === e.target.value);
                  setNewClass({ ...newClass, levelId: e.target.value, name: newClass.name || (lv?.label || '') });
                }}
                className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} required>
                <option value="">Level * (required)…</option>
                {levels.map(l => {
                  const used = classes.some(c => c.levelId === l.id);
                  return <option key={l.id} value={l.id} disabled={used}>{l.label || `Level ${l.ordinal}`}{used ? ' — already added' : ''}</option>;
                })}
              </select>
              <input placeholder="Display name (optional — defaults to level)" value={newClass.name} onChange={e => setNewClass({ ...newClass, name: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
            </>
          )}
        </div>
        {isCenter && (
          <div className="flex gap-2 flex-wrap">
            <select value={newClass.teacherId} onChange={e => setNewClass({ ...newClass, teacherId: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }}>
              <option value="">Teacher...</option>
              {schoolPeople.map(p => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
            <input placeholder="Time slot (e.g. 9:00-10:00am)" value={newClass.timeSlot} onChange={e => setNewClass({ ...newClass, timeSlot: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
            <select value={newClass.schedule} onChange={e => setNewClass({ ...newClass, schedule: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
              <option value="weekday">Weekdays (Mon–Fri)</option>
              <option value="weekend">Weekend (Sat–Sun)</option>
            </select>
          </div>
        )}
        {!isCenter && <p className="text-xs" style={{ color: 'var(--muted)' }}>Each level is a global grade (KG1, Grade 1, …), unique per school. Teachers are assigned per period in the Timetable.</p>}
        {isCenter && <p className="text-xs" style={{ color: 'var(--muted)' }}>A course meets on its schedule at the set time with its teacher. Attendance is taken once per day — no timetable needed.</p>}
        <button className="pill-btn pill-btn-primary text-sm justify-self-start">+ Add {UNIT}</button>
      </form>

      {classes.map(c => (
        <div key={c.id} className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
          <div className="flex items-center justify-between">
            <div>
              <strong className="text-ink text-sm">{c.name}</strong>
              {!isCenter && c.levelId && (() => { const lv = levels.find(l => l.id === c.levelId); return lv ? <span className="badge text-xs ml-2" style={{ background: 'rgba(240,74,24,0.12)', color: 'var(--flame-deep)' }}>{lv.label || `Level ${lv.ordinal}`}</span> : null; })()}
              <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>· {c.studentCount || 0} {isCenter ? 'learners' : 'students'}</span>
              {isCenter && (c.timeSlot || c.teacher || c.schedule) && (
                <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                  {c.teacher?.fullName ? `· ${c.teacher.fullName}` : ''}{c.timeSlot ? ` · ${c.timeSlot}` : ''}{c.schedule ? ` · ${c.schedule === 'weekend' ? 'Weekend' : 'Weekdays'}` : ''}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <button onClick={() => setStudentFor(studentFor === c.id ? null : c.id)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>{isCenter ? '+ Learner' : '+ Student'}</button>
              <button onClick={() => removeClass(c.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
            </div>
          </div>
          {studentFor === c.id && <StudentForm classId={c.id} onDone={load} isCenter={isCenter} />}
          {(c.studentCount || 0) > 0 && (
            <details className="mt-2">
              <summary className="text-xs font-bold cursor-pointer" style={{ color: 'var(--sky)' }}>View {isCenter ? 'learners' : 'students'} ({c.studentCount})</summary>
              <div className="mt-2"><StudentBrowser schoolId={school.id} classId={c.id} center={isCenter} refreshKey={c.studentCount} /></div>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

function StudentForm({ classId, onDone, isCenter = false }) {
  const [f, setF] = useState({ fullName: '', gender: '', birthday: '', phone: '', enrolledDate: '', fatherName: '', fatherContact: '', motherName: '', motherContact: '' });
  const inp = "border rounded-lg px-2 py-1.5 text-sm";
  async function submit(e) {
    e.preventDefault();
    await api.post('/students', { ...f, classId });
    setF({ fullName: '', gender: '', birthday: '', phone: '', enrolledDate: '', fatherName: '', fatherContact: '', motherName: '', motherContact: '' });
    onDone();
  }
  return (
    <form onSubmit={submit} className="grid gap-2 mt-2 p-3 rounded-xl" style={{ background: '#fff', border: '1px solid var(--line)' }}>
      <div className="flex gap-2 flex-wrap">
        <input placeholder={isCenter ? 'Learner name *' : 'Student name *'} value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} required />
        <select value={f.gender} onChange={e => setF({ ...f, gender: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
          <option value="">Gender</option>
          <option value="Male">Male</option>
          <option value="Female">Female</option>
        </select>
        <DateField value={f.birthday} onChange={v => setF({ ...f, birthday: v })} max={new Date().toISOString().slice(0,10)} placeholder="Birthday" />
        <input placeholder={isCenter ? 'Phone *' : 'Phone'} value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
      </div>
      {isCenter && (
        <div className="flex gap-2 flex-wrap items-center">
          <label className="text-xs" style={{ color: 'var(--muted)' }}>Enrolled</label>
          <DateField value={f.enrolledDate} onChange={v => setF({ ...f, enrolledDate: v })} max={new Date().toISOString().slice(0,10)} placeholder="Enrolled date" />
        </div>
      )}
      {!isCenter && (
        <>
          <div className="flex gap-2 flex-wrap">
            <input placeholder="Father name" value={f.fatherName} onChange={e => setF({ ...f, fatherName: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
            <input placeholder="Father contact" value={f.fatherContact} onChange={e => setF({ ...f, fatherContact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          </div>
          <div className="flex gap-2 flex-wrap">
            <input placeholder="Mother name" value={f.motherName} onChange={e => setF({ ...f, motherName: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
            <input placeholder="Mother contact" value={f.motherContact} onChange={e => setF({ ...f, motherContact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          </div>
        </>
      )}
      <button className="pill-btn pill-btn-primary text-sm justify-self-start">{isCenter ? '+ Add Learner' : '+ Add Student'}</button>
    </form>
  );
}


// Compact, searchable, paged People & Roles list (schools can have many staff).
function PeopleRolesList({ people, roles, onRole, onRemove }) {
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [limit, setLimit] = useState(12);
  const roleOf = (p) => (p.alsoHere ? 'Teacher' : (p.isPriest ? 'Priest' : (p.position || 'Other')));
  const counts = {};
  for (const p of people) counts[roleOf(p)] = (counts[roleOf(p)] || 0) + 1;
  const needle = q.trim().toLowerCase();
  const filtered = people.filter((p) => (!role || roleOf(p) === role) && (!needle || String(p.fullName || '').toLowerCase().includes(needle)));
  const shown = filtered.slice(0, limit);
  const pill = (active) => ({ borderColor: active ? 'var(--flame, #d8431b)' : 'var(--line)', background: active ? 'rgba(216,67,27,0.08)' : '#fff', color: active ? 'var(--flame, #d8431b)' : 'var(--ink)' });
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        {people.length > 6 && (
          <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(12); }} placeholder="Search people…"
            className="border rounded-full px-3 py-1.5 text-xs outline-none bg-white" style={{ borderColor: 'var(--line)', flex: '1 1 180px', maxWidth: 280 }} />
        )}
        <button type="button" onClick={() => { setRole(''); setLimit(12); }} className="rounded-full border px-2.5 py-1 text-xs font-bold" style={pill(!role)}>All <span style={{ opacity: 0.7 }}>{people.length}</span></button>
        {Object.entries(counts).map(([r, n]) => (
          <button type="button" key={r} onClick={() => { setRole(r === role ? '' : r); setLimit(12); }} className="rounded-full border px-2.5 py-1 text-xs font-bold" style={pill(role === r)}>{r} <span style={{ opacity: 0.7 }}>{n}</span></button>
        ))}
      </div>
      {!filtered.length ? <p className="text-xs" style={{ color: 'var(--muted)' }}>No matches.</p> : (
        <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
          {shown.map((p) => (
            <div key={p.id} className="flex items-center gap-2 rounded-lg border px-2 py-1.5 bg-white text-xs min-w-0" style={{ borderColor: 'var(--line)' }}>
              <span className="flex-1 truncate min-w-0">
                <strong>{p.fullName}</strong>
                {p.assignedRole && p.assignedRole !== p.position && <span style={{ color: 'var(--muted)' }}> · as {p.assignedRole}</span>}
              </span>
              {p.alsoHere ? (
                <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>Teacher · also at another school</span>
              ) : (
                <select value={p.position || 'Other'} onChange={(e) => onRole(p.id, e.target.value)} className="border rounded-lg px-1.5 py-0.5 text-xs" style={{ borderColor: 'var(--line)' }}>
                  {roles.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              )}
              <button type="button" onClick={() => onRemove(p)} title="Remove" className="font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
            </div>
          ))}
        </div>
      )}
      {filtered.length > 0 && (
        <div className="flex items-center gap-3 mt-2 text-xs" style={{ color: 'var(--muted)' }}>
          <span>Showing {shown.length} of {filtered.length}</span>
          {filtered.length > shown.length && <button type="button" onClick={() => setLimit((l) => l + 24)} className="pill-btn text-xs">Show more</button>}
        </div>
      )}
    </div>
  );
}
