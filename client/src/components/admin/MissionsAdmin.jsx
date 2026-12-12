import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, cachedGet, fileUrl } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';
import { toast, confirmDialog } from '../Notify.jsx';

// build marker: cachedGet-import-fix-2026-10-26 (forces a fresh chunk hash so a
// stale cached build of this lazy chunk can never be served again)
const _BUILD = 'missions-v2';

const asList = (d) => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : []);

export default function MissionsAdmin() {
  const navigate = useNavigate();
  const [missions, setMissions] = useState([]);
  const [countries, setCountries] = useState([]);
  const [schools, setSchools] = useState([]);
  const [people, setPeople] = useState([]);
  const [medics, setMedics] = useState([]);
  const [typeFilter, setTypeFilter] = useState('');

  const MISSION_TYPES = ['Medical', 'Follow-ups', 'Activities', 'Values', 'Formation', 'Other'];
  // 3-state model: expected = not started, pending = started/in progress, completed = done
  const MISSION_STATUSES = ['expected', 'pending', 'completed'];
  const STATUS_LABEL = { expected: 'Expected (not started)', pending: 'Pending (in progress)', completed: 'Completed' };
  const [form, setForm] = useState({ title: '', type: 'Medical', typeOther: '', status: 'expected', startDate: '', endDate: '', summary: '', numPeople: '', anonymousCount: 0 });
  const [q, setQ] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState(null); // {id, status, startDate, endDate, summary}
  const [missionCountries, setMissionCountries] = useState([]); // [{countryId,startDate,endDate}]
  const [schoolIds, setSchoolIds] = useState([]);
  const [personIds, setPersonIds] = useState([]);
  const [medicalMemberIds, setMedicalMemberIds] = useState([]);

  async function load() {
    // Missions list always fresh; reference lists come from the short-TTL cache
    // (and people in light mode) — all fetched in parallel.
    const q = typeFilter ? `?type=${typeFilter}` : '';
    const [m, c, s, p, md] = await Promise.all([
      api.get('/missions' + q).then(r => r.data),
      cachedGet('/countries'),
      cachedGet('/schools', { params: { paged: 0 } }),
      // Participants are Priests and Servants (team members) only. Medical team
      // is its own picker (for medical missions). Residents are NOT selected —
      // a resident sees a mission only when it falls in their territory.
      cachedGet('/people?light=1&withAccount=1'),
      cachedGet('/medical-team'),
    ]);
    const participantPeople = (Array.isArray(p) ? p : []).filter(x => ['Priest', 'Servant'].includes(x.position));
    setMissions(Array.isArray(m) ? m : (m?.items || [])); setCountries(asList(c)); setSchools(asList(s)); setPeople(participantPeople); setMedics(asList(md));
  }
  useEffect(() => { load(); }, [typeFilter]);

  const toggle = (arr, set, id) => set(arr.includes(id) ? arr.filter(x => x !== id) : [...arr, id]);

  function addCountryRow() { setMissionCountries([...missionCountries, { countryId: '', startDate: '', endDate: '' }]); }
  function updateCountryRow(i, k, v) { const c = [...missionCountries]; c[i][k] = v; setMissionCountries(c); }

  async function submit(e) {
    e.preventDefault();
    if (schoolIds.length === 0) { toast.error('Select at least one school to visit.'); return; }
    // Invalid date ranges are no longer blocked here. The server saves the
    // mission flagged as "pending correction" (invalidRange) per Req 3.5/3.6.
    const invalidRange = Boolean(form.startDate && form.endDate && form.endDate < form.startDate);
    const type = form.type === 'Other' ? (form.typeOther || 'Other') : form.type;
    try {
      await api.post('/missions', {
        title: form.title, type, status: form.status,
        startDate: form.startDate || null, endDate: form.endDate || null,
        summary: form.summary,
        numPeople: form.numPeople, anonymousCount: form.anonymousCount,
        countries: missionCountries.filter(c => c.countryId),
        schoolIds, personIds, medicalMemberIds,
      });
      setForm({ title: '', type: 'Medical', typeOther: '', status: 'expected', startDate: '', endDate: '', summary: '', numPeople: '', anonymousCount: 0 }); setShowAdd(false);
      setMissionCountries([]); setSchoolIds([]); setPersonIds([]); setMedicalMemberIds([]);
      load();
      toast[invalidRange ? 'info' : 'success'](invalidRange
        ? 'Mission saved as pending correction — the date range must be corrected.'
        : 'Mission created');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not create mission.');
    }
  }
  async function remove(id) { if (await confirmDialog({ message: 'Delete this mission? This can\u2019t be undone.' })) { await api.delete(`/missions/${id}`); load(); toast.success('Deleted'); } }

  const [schoolRows, setSchoolRows] = useState([]); // per-school [{schoolId, name, status, note}]

  const [schoolsLoading, setSchoolsLoading] = useState(false);
  const [rowSaving, setRowSaving] = useState(null); // schoolId currently saving

  async function startEdit(m) {
    const knownType = MISSION_TYPES.includes(m.type) ? m.type : 'Other';
    setEditing({
      id: m.id,
      title: m.title || '',
      type: knownType,
      typeOther: knownType === 'Other' ? (m.type || '') : '',
      status: m.status || 'expected',
      startDate: m.startDate ? m.startDate.slice(0, 10) : '',
      endDate: m.endDate ? m.endDate.slice(0, 10) : '',
      summary: m.summary || '',
    });
    setSchoolRows([]);
    setSchoolsLoading(true);
    // Load the full mission to get per-school status/notes.
    try {
      const full = (await api.get(`/missions/${m.id}`)).data;
      setSchoolRows((full.schools || []).map(s => ({
        schoolId: s.schoolId,
        name: s.school?.name || s.schoolId,
        status: s.status || 'expected',
        note: s.note || '',
      })));
    } catch {}
    finally { setSchoolsLoading(false); }
  }
  async function saveEdit() {
    const { id, type, typeOther, ...rest } = editing;
    const resolvedType = type === 'Other' ? (typeOther || 'Other') : type;
    try {
      await api.patch(`/missions/${id}`, { ...rest, type: resolvedType });
      setEditing(null);
      load();
      toast.success('Changes saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save changes.');
    }
  }
  // Save one school's status/note (per-school override). Updates in place.
  async function saveSchoolRow(missionId, row) {
    setRowSaving(row.schoolId);
    try {
      await api.patch(`/missions/${missionId}/school/${row.schoolId}`, { status: row.status, note: row.note });
      // keep the row as-is (already reflects the saved values)
      load(); // refresh list counts/statuses in the background
    } finally {
      setRowSaving(null);
    }
  }
  function updateSchoolRow(i, k, v) {
    const rows = [...schoolRows]; rows[i][k] = v; setSchoolRows(rows);
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const needle = q.trim().toLowerCase();
  const shownMissions = needle
    ? missions.filter(m => `${m.title || ''} ${m.summary || ''}`.toLowerCase().includes(needle))
    : missions;

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <div className="flex items-center justify-between mb-1 flex-wrap gap-2">
        <h2 className="font-serif text-lg text-ink">Missions</h2>
        <div className="flex gap-1 text-xs flex-wrap">
          {['', 'Medical', 'Follow-ups', 'Activities', 'Values', 'Formation'].map(t => (
            <button key={t} onClick={() => setTypeFilter(t)} className="px-3 py-1 rounded-full font-bold"
              style={typeFilter === t ? { background: 'var(--flame)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>
              {t === '' ? 'All' : t === 'Medical' ? '🏥 Medical' : t}
            </button>
          ))}
        </div>
      </div>

      <ListHeader hint="Missions group visits to schools. Open any mission to edit it, set per-school status and see participant logs."
        addLabel="+ Add Mission" showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {showAdd && (
      <form onSubmit={submit} className="grid gap-3 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Mission title *" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} className={`${inp} flex-1 min-w-[160px]`} style={{ borderColor: 'var(--line)' }} required />
          <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
            {MISSION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          {form.type === 'Other' && (
            <input placeholder="Enter mission type *" value={form.typeOther} onChange={e => setForm({ ...form, typeOther: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
          )}
          <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} title="Status" required>
            {MISSION_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <label className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>Start</label>
          <DateField value={form.startDate} onChange={v => setForm({ ...form, startDate: v })} placeholder="Start date" required />
          <label className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>End</label>
          <DateField value={form.endDate} onChange={v => setForm({ ...form, endDate: v })} min={form.startDate} placeholder="End date" required />
          <span className="text-xs" style={{ color: 'var(--muted)' }}>Ongoing missions mark their members as unavailable</span>
        </div>
        <div className="flex gap-2 flex-wrap">
          <input type="number" placeholder="Number of people" value={form.numPeople} onChange={e => setForm({ ...form, numPeople: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input type="number" placeholder="Anonymous count" value={form.anonymousCount} onChange={e => setForm({ ...form, anonymousCount: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <textarea placeholder="Mission summary" value={form.summary} onChange={e => setForm({ ...form, summary: e.target.value })} className={inp} rows={2} style={{ borderColor: 'var(--line)' }} />

        {/* Countries with dates */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>Countries (start / end per country)</span>
            <button type="button" onClick={addCountryRow} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>+ Add country</button>
          </div>
          {missionCountries.map((c, i) => (
            <div key={i} className="flex gap-2 flex-wrap mb-2">
              <select value={c.countryId} onChange={e => updateCountryRow(i, 'countryId', e.target.value)} className={inp} style={{ borderColor: 'var(--line)' }}>
                <option value="">Country...</option>
                {countries.map(co => <option key={co.id} value={co.id}>{co.name}</option>)}
              </select>
              <DateField value={c.startDate} onChange={v => updateCountryRow(i, 'startDate', v)} placeholder="Country start" />
              <DateField value={c.endDate} onChange={v => updateCountryRow(i, 'endDate', v)} min={c.startDate} placeholder="Country end" />
            </div>
          ))}
        </div>

        {/* Schools to visit */}
        <div>
          <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Schools to visit</span>
          <div className="flex gap-2 flex-wrap">
            {schools.map(s => (
              <button key={s.id} type="button" onClick={() => toggle(schoolIds, setSchoolIds, s.id)} className="px-2.5 py-1 rounded-full text-xs font-bold"
                style={schoolIds.includes(s.id) ? { background: 'var(--sky)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>{s.name}</button>
            ))}
          </div>
        </div>

        {/* Participants — Priests and Servants (team members) only.
            👤 = has a user account (can enter a mission log after completion). */}
        <div>
          <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>
            Participants — priests / servants (🟢 available · 👤 has account)
          </span>
          <div className="flex gap-2 flex-wrap max-h-28 overflow-auto">
            {people.map(p => (
              <button key={p.id} type="button" onClick={() => toggle(personIds, setPersonIds, p.id)} className="px-2.5 py-1 rounded-full text-xs font-bold"
                style={personIds.includes(p.id) ? { background: 'var(--leaf)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                {p.available ? '🟢' : '🔴'} {p.hasAccount ? '👤 ' : ''}{p.fullName}
              </button>
            ))}
            {!people.length && <span className="text-xs" style={{ color: 'var(--muted)' }}>No priests/servants found.</span>}
          </div>
        </div>

        {/* Medical team (only for medical missions) */}
        {form.type === 'Medical' && (
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Medical team (🟢 available / 🔴 not)</span>
            <div className="flex gap-2 flex-wrap">
              {medics.map(m => (
                <button key={m.id} type="button" onClick={() => toggle(medicalMemberIds, setMedicalMemberIds, m.id)} className="px-2.5 py-1 rounded-full text-xs font-bold"
                  style={medicalMemberIds.includes(m.id) ? { background: 'var(--flame)', color: '#fff', border: 'none' } : { background: '#fff', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                  {m.available ? '🟢' : '🔴'} {m.fullName}
                </button>
              ))}
            </div>
          </div>
        )}

        <button className="pill-btn pill-btn-primary text-sm justify-self-start">+ Create Mission</button>
      </form>
      )}

      {(() => {
        const n = missions.filter(m => m.invalidRange).length;
        return n > 0 ? <Notice>{n} {n === 1 ? 'mission has' : 'missions have'} a date range that needs correcting.</Notice> : null;
      })()}

      {/* Mission list */}
      <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search missions\u2026'} count={shownMissions.length} noun="missions" />
      <div className="space-y-2">
        {shownMissions.map(m => {
          const statusColor = { expected: 'badge-info', pending: 'badge-watch', completed: 'badge-good' }[m.status] || 'badge-info';
          // Count of selected people (Req 3.4). Prefer the server-provided
          // peopleCount; fall back to the embedded people array length.
          const peopleCount = m.peopleCount ?? m.people?.length ?? 0;
          const invalidRange = Boolean(m.invalidRange);
          return (
          <EntityCard key={m.id}
            title={m.title}
            badges={<>
              <span className={`badge ml-2 text-xs ${m.type === 'Medical' ? 'badge-danger' : 'badge-info'}`}>{m.type}</span>
              {!invalidRange && <span className={`badge ml-1 text-xs ${statusColor}`}>{m.status || 'expected'}</span>}
            </>}
            warn={invalidRange} warnLabel="Pending correction"
            meta={`${m.startDate?.slice(0,10) || '?'} \u2192 ${m.endDate?.slice(0,10) || '?'} \u00B7 ${peopleCount} ${peopleCount === 1 ? 'person' : 'people'}${m.countries?.length > 0 ? ` \u00B7 ${m.countries.map(c => `${c.country?.name}${c.startDate ? ` (${c.startDate.slice(0,10)}\u2192${c.endDate?.slice(0,10) || '?'})` : ''}`).join(', ')}` : ''}${m.schools?.length > 0 ? ` \u00B7 ${m.schools.length} schools` : ''}${m.anonymousCount > 0 ? ` + ${m.anonymousCount} anonymous` : ''}${m.medicalTeam?.length > 0 ? ` \u00B7 ${m.medicalTeam.length} medics` : ''}`}
            actions={<button aria-label="Delete mission" onClick={() => remove(m.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }} title="Delete mission">✕</button>}
            onTitleClick={() => navigate(`/mission/${m.id}`)} detailsHref={`/mission/${m.id}`}
            onManage={() => (editing?.id === m.id ? setEditing(null) : startEdit(m))}>
            <div className="px-3 pb-3">
            {m.summary && <p className="text-xs" style={{ color: 'var(--muted)' }}>{m.summary}</p>}

            {editing?.id === m.id && (
              <div className="mt-3 p-3 rounded-xl grid gap-2" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
                {/* Name + type */}
                <div className="flex gap-2 flex-wrap">
                  <input value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} className={`${inp} flex-1 min-w-[160px]`} style={{ borderColor: 'var(--line)' }} placeholder="Mission title" />
                  <select value={editing.type} onChange={e => setEditing({ ...editing, type: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
                    {MISSION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                  {editing.type === 'Other' && (
                    <input value={editing.typeOther} onChange={e => setEditing({ ...editing, typeOther: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} placeholder="Enter mission type" />
                  )}
                </div>
                <div className="flex gap-2 flex-wrap items-center">
                  <label className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>Status (all schools)</label>
                  <select value={editing.status} onChange={e => setEditing({ ...editing, status: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
                    {MISSION_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                  </select>
                  <label className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>Start</label>
                  <DateField value={editing.startDate} onChange={v => setEditing({ ...editing, startDate: v })} placeholder="Start date" />
                  <label className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>End</label>
                  <DateField value={editing.endDate} onChange={v => setEditing({ ...editing, endDate: v })} min={editing.startDate} placeholder="End date" />
                </div>
                <textarea value={editing.summary} onChange={e => setEditing({ ...editing, summary: e.target.value })} className={inp} rows={2} style={{ borderColor: 'var(--line)' }} placeholder="Summary" />
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  Saving below applies the mission status to <strong>every school</strong>. To track schools separately, set each school’s own status / note.
                </p>
                <div className="flex gap-2">
                  <button onClick={saveEdit} className="pill-btn pill-btn-primary text-xs">Save mission (applies to all schools)</button>
                  <button onClick={() => setEditing(null)} className="pill-btn text-xs">Cancel</button>
                </div>

                {/* Per-school status + note */}
                <div className="mt-2">
                  <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Per-school status &amp; mission log</span>
                  {schoolsLoading ? (
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>Loading schools…</p>
                  ) : schoolRows.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>No schools on this mission.</p>
                  ) : (
                    <div className="grid gap-2">
                      {schoolRows.map((row, i) => (
                        <div key={row.schoolId} className="rounded-lg border p-2 bg-white grid gap-1.5" style={{ borderColor: 'var(--line)' }}>
                          <div className="flex items-center gap-2 flex-wrap">
                            <strong className="text-xs text-ink flex-1 min-w-[120px]">🏫 {row.name}</strong>
                            <select value={row.status} onChange={e => updateSchoolRow(i, 'status', e.target.value)} className="border rounded-lg px-2 py-1 text-xs" style={{ borderColor: 'var(--line)' }}>
                              {MISSION_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                            </select>
                            <button onClick={() => saveSchoolRow(editing.id, row)} disabled={rowSaving === row.schoolId} className="text-xs font-bold" style={{ color: 'var(--good)', border: 'none', background: 'none', cursor: 'pointer', opacity: rowSaving === row.schoolId ? 0.5 : 1 }}>
                              {rowSaving === row.schoolId ? 'Saving…' : 'Save'}
                            </button>
                          </div>
                          <textarea value={row.note} onChange={e => updateSchoolRow(i, 'note', e.target.value)} className="border rounded-lg px-2 py-1 text-xs" rows={2} placeholder="Mission log — what happened at this school…" style={{ borderColor: 'var(--line)' }} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Participant mission logs (admin view: all participants). */}
                <ParticipantLogsAdmin missionId={editing.id} missionStatus={editing.status} />
              </div>
            )}
            </div>
          </EntityCard>
          );
        })}
        {missions.length > 0 && shownMissions.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No missions match your search.</p>}
      </div>
    </div>
  );
}

// Admin view of participant mission logs for one mission. Shows each
// participant's account status, whether they logged, and the log + attachments.
// Participants WITHOUT an account are highlighted (no alert needed).
function ParticipantLogsAdmin({ missionId, missionStatus }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.get(`/missions/${missionId}/participant-logs`)
      .then(r => { if (alive) setData(r.data); })
      .catch(() => { if (alive) setData(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [missionId]);

  return (
    <div className="mt-2">
      <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Participant mission logs</span>
      {missionStatus !== 'completed' && (
        <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>Participants can submit their logs once the mission is marked <strong>completed</strong>.</p>
      )}
      {loading ? (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>Loading…</p>
      ) : !data?.participants?.length ? (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>No priests/servants/residents on this mission.</p>
      ) : (
        <div className="grid gap-2">
          {data.participants.map((p) => {
            // Highlight style: no account (neutral), missing log (watch), logged (good).
            const state = !p.hasAccount ? 'noacct' : (p.logged ? 'logged' : 'missing');
            const badge = state === 'noacct'
              ? { cls: 'badge-neutral', label: 'No account' }
              : state === 'logged' ? { cls: 'badge-good', label: 'Log submitted' }
              : { cls: 'badge-watch', label: 'Log missing' };
            const rowBg = state === 'missing' && missionStatus === 'completed' ? 'rgba(198,150,33,0.08)'
              : state === 'noacct' ? 'rgba(105,115,131,0.06)' : '#fff';
            return (
              <div key={p.personId} className="rounded-lg border p-2" style={{ borderColor: 'var(--line)', background: rowBg }}>
                <div className="flex items-center gap-2 flex-wrap">
                  <strong className="text-xs text-ink flex-1 min-w-[120px]">{p.fullName} <span style={{ color: 'var(--muted)', fontWeight: 400 }}>· {p.position}</span></strong>
                  <span className={`badge ${badge.cls} text-xs`}>{badge.label}</span>
                </div>
                {p.log && (
                  <div className="mt-1.5 text-xs" style={{ color: 'var(--ink)' }}>
                    {p.log.summary && <p className="whitespace-pre-wrap">{p.log.summary}</p>}
                    {Array.isArray(p.log.attachments) && p.log.attachments.length > 0 && (
                      <div className="flex gap-2 flex-wrap mt-1">
                        {p.log.attachments.map((a) => (
                          <a key={a.id} href={fileUrl(a.fileUrl)} target="_blank" rel="noreferrer" className="pill-btn text-xs" style={{ minHeight: 30 }}>
                            📎 {a.fileName || 'Attachment'}
                          </a>
                        ))}
                      </div>
                    )}
                    <p className="mt-1" style={{ color: 'var(--muted)' }}>Submitted {String(p.log.createdAt || '').slice(0, 16).replace('T', ' ')}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
