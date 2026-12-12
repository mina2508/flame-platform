import { shrinkImages } from '../../lib/imageResize.js';
import { useEffect, useMemo, useState } from 'react';
import { api, fileUrl } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { capScope } from '../../lib/permissions.js';
import DateField from '../../components/DateField.jsx';
import { enqueue, OFFLINE_FORMS } from '../../lib/offlineQueue.js';
import { toast, confirmDialog } from '../../components/Notify.jsx';
import Field from '../../components/ui/Field.jsx';
import BackButton from '../../components/ui/BackButton.jsx';
import { FilterPill, SchoolPick } from './EntityList.jsx';

// The 8 forms (requirements §6). `roles` = who may fill (teachers also need the
// matching flag, enforced by the server). `fields` drives the dynamic form.
const FORMS = [
  { type: 'morning_assembly',     label: 'Morning Assembly',   icon: '🌅', checklist: true,  needs: ['school', 'date'] },
  { type: 'values',               label: 'Values Session',      icon: '❤️', checklist: false, needs: ['school', 'date', 'class', 'value', 'presenter', 'photos'] },
  { type: 'formation',            label: 'Formation Session',   icon: '📖', checklist: false, needs: ['school', 'date', 'topic', 'presenter', 'numAttended', 'photos'] },
  { type: 'medical_awareness',    label: 'Medical Awareness',   icon: '🩺', checklist: false, needs: ['school', 'date', 'topic', 'numAttended', 'presenterOpt', 'photos'] },
  { type: 'medical_checkup',      label: 'Medical Checkup',     icon: '🏥', checklist: false, needs: ['school', 'date', 'numAttended', 'photos'] },
  { type: 'activity',             label: 'Activity',            icon: '🎒', checklist: false, needs: ['school', 'date', 'title', 'description', 'photosReq'] },
  { type: 'classroom_visitation', label: 'Classroom Visitation', icon: '🏫', checklist: true,  needs: ['school', 'date', 'class', 'teacher'] },
  { type: 'follow_up',            label: 'Follow Up',           icon: '✅', checklist: true,  needs: ['school', 'date'] },
];

const LABELS = {
  numAttended: { formation: 'Teachers attended', medical_awareness: 'Number attended', medical_checkup: 'Children checked' },
};

const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
const stBorder = { borderColor: 'var(--line)' };
const today = () => new Date().toISOString().slice(0, 10);

export default function LogForms() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const scope = user?.scope; // from /auth/me: 'all' | { schools:[], countries:[] }

  // Forms this user may fill (server also enforces; this trims the menu).
  const myForms = useMemo(() => FORMS.filter((f) => {
    // map form → capability used in permissions.js
    const capByForm = {
      morning_assembly: 'fillAssemblyValuesActivities', values: 'fillAssemblyValuesActivities',
      activity: 'fillAssemblyValuesActivities', formation: 'fillFormation',
      medical_awareness: 'fillFollowUpMedical', medical_checkup: 'fillFollowUpMedical',
      follow_up: 'fillFollowUpMedical', classroom_visitation: 'fillVisitation',
    };
    return capScope(roles, capByForm[f.type]) !== false;
  }), [roles]);

  const [active, setActive] = useState(null);     // selected form def
  const [schools, setSchools] = useState([]);
  const [recent, setRecent] = useState([]);
  const [loadingRecent, setLoadingRecent] = useState(false);

  useEffect(() => {
    api.get('/schools', { params: { paged: 0, scoped: '1' } }).then((r) => setSchools(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setSchools([]));
    loadRecent();
  }, []);

  function loadRecent() {
    setLoadingRecent(true);
    api.get('/forms', { params: { perPage: 20, page: 1 } })
      .then((r) => setRecent(r.data?.items || []))
      .catch(() => setRecent([]))
      .finally(() => setLoadingRecent(false));
  }

  if (!myForms.length) {
    return (
      <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>
        Your role doesn't fill any log forms. You can still view logs and reports.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!active ? (
        <>
          <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
            <h3 className="font-serif text-ink text-lg mb-1">Log a form</h3>
            <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>Choose what you want to record.</p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {myForms.map((f) => (
                <button key={f.type} onClick={() => setActive(f)}
                  className="glass-card p-4 text-left transition-transform hover:-translate-y-0.5"
                  style={{ borderRadius: 16, cursor: 'pointer', border: '1px solid var(--line)' }}>
                  <div className="text-2xl mb-1">{f.icon}</div>
                  <div className="font-bold text-sm text-ink">{f.label}</div>
                </button>
              ))}
            </div>
          </div>
          <RecentList recent={recent} loading={loadingRecent} schools={schools} onChanged={loadRecent} roles={roles} />
        </>
      ) : (
        <FormEditor def={active} schools={schools} scope={scope}
          onClose={() => setActive(null)}
          onSaved={() => { setActive(null); loadRecent(); }} />
      )}
    </div>
  );
}

function FormEditor({ def, schools, scope, onClose, onSaved }) {
  // School auto-select when the user has exactly one accessible school.
  const accessibleSchools = useMemo(() => {
    if (scope === 'all' || !scope) return schools;
    const ids = new Set(scope.schools || []);
    return schools.filter((s) => ids.has(s.id));
  }, [schools, scope]);

  const [schoolId, setSchoolId] = useState(accessibleSchools.length === 1 ? accessibleSchools[0].id : '');
  const [date, setDate] = useState(today());
  const [classId, setClassId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [valueId, setValueId] = useState('');
  const [presenter, setPresenter] = useState('');
  const [topic, setTopic] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [numAttended, setNumAttended] = useState('');
  const [answers, setAnswers] = useState({});   // questionId → 'yes'|'no'
  const [photoUrls, setPhotoUrls] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [values, setValues] = useState([]);
  const [classes, setClasses] = useState([]);
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [noSchool, setNoSchool] = useState(false);
  const [alreadyLogged, setAlreadyLogged] = useState(null);
  const needs = (k) => def.needs.includes(k);

  // Load admin-editable lists for this form.
  useEffect(() => {
    if (def.checklist) api.get('/form-questions', { params: { formType: def.type } }).then((r) => setQuestions(r.data || [])).catch(() => setQuestions([]));
    if (needs('value')) api.get('/value-options').then((r) => setValues(r.data || [])).catch(() => setValues([]));
  }, [def.type]);

  // Load classes + teachers for the chosen school.
  useEffect(() => {
    if (!schoolId) { setClasses([]); setPeople([]); return; }
    api.get(`/schools/${schoolId}`).then((r) => setClasses(r.data?.classes || [])).catch(() => setClasses([]));
    if (needs('teacher')) api.get('/people', { params: { schoolId, paged: '0' } }).then((r) => setPeople(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setPeople([]));
  }, [schoolId]);

  // Morning assembly: check if already logged for this school+date.
  useEffect(() => {
    setAlreadyLogged(null);
    if (def.type === 'morning_assembly' && schoolId && date) {
      api.get('/forms/morning-assembly/exists', { params: { schoolId, date } })
        .then((r) => { if (r.data?.exists) setAlreadyLogged(r.data); })
        .catch(() => {});
    }
  }, [def.type, schoolId, date]);

  async function uploadPhotos(files) {
    const fd = new FormData();
    try {
      for (const f of await shrinkImages(files)) fd.append('file', f);
      const { data } = await api.post('/uploads/photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setPhotoUrls((p) => [...p, ...(data.urls || [])]);
    } catch { setError('Photo upload failed'); }
  }

  async function submit(e) {
    e.preventDefault(); setError('');
    if (!schoolId) { setNoSchool(true); setError('Pick a school first.'); toast.error('Pick a school first.'); return; }
    const payload = {
      formType: def.type, schoolId, sessionDate: date,
      classId: classId || undefined, teacherId: teacherId || undefined,
      valueId: valueId || undefined, presenter: presenter || undefined,
      topic: topic || undefined, title: title || undefined, description: description || undefined,
      numAttended: numAttended !== '' ? numAttended : undefined,
      photoUrls,
    };
    if (def.checklist) {
      payload.answers = questions.filter((q) => q.active).map((q) => ({
        questionId: q.id, questionLabel: q.label, answer: answers[q.id] || 'no',
      }));
    }
    // Offline support (§10): Morning Assembly & Classroom Visitation can be
    // queued with no connection and synced later. We queue proactively if the
    // browser reports offline, and also as a fallback if the POST fails due to
    // a network error.
    const offlineEligible = OFFLINE_FORMS.includes(def.type);
    if (offlineEligible && !navigator.onLine) {
      try {
        await enqueue(def.type, payload, localStorage.getItem('flame_token'));
        onSaved();
        toast.success('Saved offline — will sync when back online');
      } catch { setError('Could not save offline. Please try again.'); toast.error('Could not save offline. Please try again.'); }
      return;
    }

    setBusy(true);
    try {
      await api.post('/forms', payload);
      onSaved();
      toast.success('Log saved');
    } catch (err) {
      const d = err.response?.data;
      if (err.response?.status === 409 && d?.error === 'already_logged') { setAlreadyLogged({ exists: true, message: d.message }); }
      else if (offlineEligible && !err.response) {
        // No HTTP response = network failure → queue it for later sync.
        try { await enqueue(def.type, payload, localStorage.getItem('flame_token')); onSaved(); toast.success('Saved offline — will sync when back online'); }
        catch { setError('Could not save this form'); toast.error('Could not save this form.'); }
      } else { setError(d?.error || 'Could not save this form'); toast.error(d?.error || 'Could not save this form.'); }
    } finally { setBusy(false); }
  }

  const label = (k) => LABELS.numAttended?.[def.type] || 'Number';
  const maBlocked = def.type === 'morning_assembly' && alreadyLogged;

  return (
    <form onSubmit={submit} className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
      <div className="flex items-center justify-between">
        <h3 className="font-serif text-ink text-lg">{def.icon} {def.label}</h3>
        <BackButton onClick={onClose} label="Back to forms" />
      </div>

      {/* School */}
      <Field label="School" required>
        {accessibleSchools.length === 1 ? (
          <div className="text-sm px-3 py-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)' }}>{accessibleSchools[0].name}</div>
        ) : (
          <SchoolPick icon="🏫" label="School" schools={accessibleSchools} value={schoolId} onChange={(v) => { setSchoolId(v); if (v) { setNoSchool(false); setError(''); } }} searchPlaceholder="Type to search…" emptyLabel="Select a school…" />
        )}
        {noSchool && !schoolId && <p className="text-xs mt-1 font-bold" style={{ color: 'var(--danger)' }}>Pick a school first.</p>}
      </Field>

      {/* Date */}
      <Field required label={def.type === 'values' || def.type === 'formation' || def.type === 'medical_awareness' ? 'Session date' : 'Date'}>
        <DateField value={date} onChange={setDate} max={today()} />
      </Field>

      {maBlocked && (
        <div className="text-sm p-3 rounded-xl" style={{ background: 'rgba(232,98,44,0.08)', color: 'var(--flame-deep)' }}>
          {alreadyLogged.message || `Already logged by ${alreadyLogged.by} at ${String(alreadyLogged.at).slice(11, 16)}`}. Morning assembly is one per school per day.
        </div>
      )}

      {!maBlocked && (
        <>
          {needs('class') && (
            <Field label="Class" required>
              <select className={inp} style={stBorder} value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">Select a class…</option>
                {classes.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
              </select>
            </Field>
          )}
          {needs('teacher') && (
            <Field label="Teacher" required>
              <select className={inp} style={stBorder} value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
                <option value="">Select a teacher…</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
              </select>
            </Field>
          )}
          {needs('value') && (
            <Field label="Value" required>
              <select className={inp} style={stBorder} value={valueId} onChange={(e) => setValueId(e.target.value)}>
                <option value="">Select a value…</option>
                {values.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
            </Field>
          )}
          {(needs('presenter') || needs('presenterOpt')) && (
            <Field label="Presenter" required={!needs('presenterOpt')}>
              <input className={inp} style={stBorder} value={presenter} onChange={(e) => setPresenter(e.target.value)} placeholder="Name of presenter" />
            </Field>
          )}
          {needs('topic') && (
            <Field label="Topic" required>
              <input className={inp} style={stBorder} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Session topic" />
            </Field>
          )}
          {needs('title') && (
            <Field label="Title" required>
              <input className={inp} style={stBorder} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Activity title" />
            </Field>
          )}
          {needs('description') && (
            <Field label="Description" required>
              <textarea className={inp} style={stBorder} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What happened" />
            </Field>
          )}
          {needs('numAttended') && (
            <Field label={label()} required>
              <input type="number" min="0" className={inp} style={stBorder} value={numAttended} onChange={(e) => setNumAttended(e.target.value)} />
            </Field>
          )}

          {/* Checklist (Yes/No per question) */}
          {def.checklist && (
            <Field label="Checklist" required>
              <div className="space-y-2">
                {questions.filter((q) => q.active).map((q) => (
                  <div key={q.id} className="flex items-center justify-between gap-3 p-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <span className="text-sm text-ink">{q.label}{q.optional ? <span style={{ color: 'var(--muted)' }}> (optional)</span> : null}</span>
                    <div className="flex gap-1 shrink-0">
                      {['yes', 'no'].map((v) => (
                        <button key={v} type="button" onClick={() => setAnswers((a) => ({ ...a, [q.id]: v }))}
                          className="px-3 py-1 rounded-full text-xs font-bold" style={{
                            cursor: 'pointer', border: '1px solid var(--line)',
                            background: answers[q.id] === v ? (v === 'yes' ? 'var(--flame)' : 'var(--ink)') : 'transparent',
                            color: answers[q.id] === v ? '#fff' : 'var(--ink)',
                          }}>{v === 'yes' ? 'Yes' : 'No'}</button>
                      ))}
                    </div>
                  </div>
                ))}
                {!questions.length && <p className="text-xs" style={{ color: 'var(--muted)' }}>No questions configured yet.</p>}
              </div>
            </Field>
          )}

          {/* Photos */}
          {(needs('photos') || needs('photosReq')) && (
            <Field label={needs('photosReq') ? 'Photos (at least one required)' : 'Photos'} required={needs('photosReq')}>
              <input type="file" accept="image/*" multiple onChange={(e) => uploadPhotos([...e.target.files])} className="text-sm" />
              {photoUrls.length > 0 && (
                <div className="flex gap-2 flex-wrap mt-2">
                  {photoUrls.map((u, i) => (
                    <div key={i} className="relative">
                      <img src={fileUrl(u)} alt="" className="w-16 h-16 object-cover rounded-lg" />
                      <button aria-label="Remove" type="button" onClick={() => setPhotoUrls((p) => p.filter((_, j) => j !== i))}
                        className="absolute -top-1 -right-1 w-5 h-5 rounded-full text-xs" style={{ background: 'var(--danger)', color: '#fff', border: 'none', cursor: 'pointer' }}>×</button>
                    </div>
                  ))}
                </div>
              )}
            </Field>
          )}
        </>
      )}

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}

      {!maBlocked && (
        <button disabled={busy} className="pill-btn pill-btn-primary w-full text-sm">
          {busy ? 'Saving…' : 'Save log'}
        </button>
      )}
    </form>
  );
}

function RecentList({ recent, loading, schools, onChanged, roles }) {
  const schoolName = (id) => schools.find((s) => s.id === id)?.name || '';
  const canDelete = roles.some((r) => ['admin', 'resident', 'priest', 'team_member', 'principal', 'teacher'].includes(r));
  async function remove(id) {
    if (!(await confirmDialog({ title: 'Remove log?', message: 'This log will be removed.', confirmLabel: 'Remove' }))) return;
    try { await api.delete(`/forms/${id}`); onChanged(); toast.success('Removed'); } catch { toast.error('Could not remove log.'); }
  }
  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
      <h3 className="font-serif text-ink text-lg mb-3">Recent logs</h3>
      {loading ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
      ) : !recent.length ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No logs yet.</p>
      ) : (
        <div className="space-y-2">
          {recent.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
              <div className="min-w-0">
                <div className="text-sm font-bold text-ink truncate">
                  {FORMS.find((f) => f.type === r.formType)?.label || r.formType}
                  {r.value?.label ? ` · ${r.value.label}` : ''}{r.title ? ` · ${r.title}` : ''}{r.topic ? ` · ${r.topic}` : ''}
                </div>
                <div className="text-xs" style={{ color: 'var(--muted)' }}>
                  {schoolName(r.schoolId)}{r.class?.name ? ` · ${r.class.name}` : ''} · {String(r.sessionDate).slice(0, 10)}
                  {r.loggedBy?.name ? ` · by ${r.loggedBy.name}` : ''}
                </div>
              </div>
              {canDelete && (
                <button onClick={() => remove(r.id)} className="text-xs shrink-0" style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer' }}>Remove</button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


