import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';
import { FilterPill } from './EntityList.jsx';
import DialogCard from '../ui/DialogCard.jsx';

// Pop-ups for adding / removing ONE role on an existing user (Users admin).
// Rendered in a portal so they always open in the middle of the screen.

const LABEL = { admin: 'Admin', viewer: 'Viewer', team_member: 'Team Member', resident: 'Resident', priest: 'Priest', principal: 'Principal', teacher: 'Teacher' };
const TFLAGS = [['morning_assembly', 'Morning Assembly'], ['values', 'Values'], ['activities', 'Activities']];
const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
const st = { borderColor: 'var(--line)', background: '#fff' };
const chip = (on) => (on
  ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
  : { background: '#fff', color: 'var(--muted)', border: '1px solid var(--line)', cursor: 'pointer' });

function Shell({ title, children, onClose }) {
  return createPortal(
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'grid', placeItems: 'center', padding: 16 }}>
      <DialogCard onClose={onClose} label={typeof title === 'string' ? title : undefined} onClick={(e) => e.stopPropagation()} className="glass-card p-6 space-y-3" style={{ borderRadius: 20, background: '#fff', maxWidth: 520, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 className="font-serif text-ink text-xl">{title}</h3>
        {children}
      </DialogCard>
    </div>, document.body,
  );
}
const Label = ({ children }) => <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{children}</label>;

export function AddRoleDialog({ user, role, schools, countries, onClose, onDone }) {
  const [info, setInfo] = useState(null);
  const [f, setF] = useState({ schoolId: '', countryIds: [], joinDate: '', teacherFlags: [], personMode: 'auto', personId: '' });
  // Country filter for the school and person pickers.
  const [countryId, setCountryId] = useState('');
  const countryOfSchool = (sid) => schools.find((x) => x.id === sid)?.countryId || '';
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const needsSchool = role === 'teacher' || role === 'principal';
  const needsCountry = ['resident', 'priest', 'team_member'].includes(role);
  const multiCountry = role === 'team_member';

  useEffect(() => {
    api.get(`/users/${user.id}/role-info`).then((r) => {
      const d = r.data; setInfo(d);
      setCountryId(countryOfSchool(d.person?.schoolId) || d.person?.priestCountryId || (d.countryIds || [])[0] || '');
      setF((x) => ({
        ...x,
        schoolId: d.person?.schoolId || '',
        countryIds: d.person?.priestCountryId ? [d.person.priestCountryId] : (multiCountry ? d.countryIds : []),
      }));
      // No person yet: offer existing records of that type without an account.
      if (!d.person && ['teacher', 'principal', 'resident', 'priest'].includes(role)) {
        const type = { teacher: 'Teacher', principal: 'Principal', resident: 'Resident', priest: 'Priest' }[role];
        api.get('/people', { params: { type, light: 1, withAccount: 1 } }).then((p) => setPeople((p.data || []).filter((x) => !x.hasAccount))).catch(() => setPeople([]));
      }
    }).catch(() => setErr('Could not load this user.'));
  }, [user.id, role]); // eslint-disable-line react-hooks/exhaustive-deps

  const person = info?.person;
  const school = schools.find((s) => s.id === f.schoolId);
  async function save() {
    setErr('');
    if (needsSchool && !f.schoolId) return setErr('Pick the school.');
    if (needsCountry && !f.countryIds.length) return setErr('Pick the country.');
    if (!person && f.personMode === 'existing' && !f.personId) return setErr('Pick the person record, or create a new one.');
    setBusy(true);
    try {
      await api.post(`/users/${user.id}/roles/add`, {
        role, schoolId: f.schoolId || null, countryIds: f.countryIds, joinDate: f.joinDate || null,
        teacherFlags: f.teacherFlags, personId: f.personMode === 'existing' ? f.personId : null,
      });
      toast.success(`${user.name} is now ${role === 'admin' ? 'an' : 'a'} ${LABEL[role]}`);
      onDone();
    } catch (e) { setErr(e.response?.data?.error || 'Could not add the role.'); }
    finally { setBusy(false); }
  }

  return (
    <Shell title={`Make ${user.name} ${role === 'admin' ? 'an' : 'a'} ${LABEL[role]}`} onClose={onClose}>
      {!info ? <p className="text-sm" style={{ color: 'var(--muted)' }}>{err || 'Loading…'}</p> : (<>
        {role === 'viewer' && <p className="text-sm">Viewers see everything in the app, read only. Nothing else is needed.</p>}
        {role === 'admin' && <p className="text-sm">Admins have full access, including users, settings and changing grades after a semester ends.</p>}

        {/* Person record: one human = one record. */}
        {['teacher', 'principal', 'resident', 'priest'].includes(role) && (
          person ? (
            <p className="text-sm rounded-xl p-2" style={{ background: '#f6f1ea' }}>
              {`Linked person: ${person.fullName}${person.position ? ` · ${person.position}` : ''}`}
              {role === 'teacher' && person.teacherLeftAt && <span className="block text-xs mt-1" style={{ color: '#9a5a00' }}>Was marked "no longer teaching" — this makes them a teacher again.</span>}
            </p>
          ) : (
            <div>
              <Label>Person record</Label>
              <div className="flex gap-2 flex-wrap mb-2">
                <button type="button" onClick={() => setF({ ...f, personMode: 'auto', personId: '' })} className="px-3 py-1.5 rounded-full text-xs font-bold" style={chip(f.personMode === 'auto')}>Create from this account</button>
                <button type="button" onClick={() => setF({ ...f, personMode: 'existing' })} className="px-3 py-1.5 rounded-full text-xs font-bold" style={chip(f.personMode === 'existing')}>Link an existing record</button>
              </div>
              {f.personMode === 'existing' && (
                <select className={inp} style={st} value={f.personId} onChange={(e) => {
                  const p = people.find((x) => x.id === e.target.value);
                  setF({ ...f, personId: e.target.value, schoolId: p?.schoolId || f.schoolId, countryIds: p?.priestCountryId ? [p.priestCountryId] : f.countryIds });
                  if (p?.schoolId) setCountryId(countryOfSchool(p.schoolId));
                }}>
                  <option value="">{people.length ? 'Pick a person…' : 'No unlinked records of this type'}</option>
                  {people.filter((p) => !countryId || countryOfSchool(p.schoolId) === countryId || p.priestCountryId === countryId).map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                </select>
              )}
            </div>
          )
        )}

        {needsSchool && (
          <div>
            <Label>{role === 'teacher' ? 'School where they teach *' : 'School they lead *'}</Label>
            <div className="flex gap-2 flex-wrap">
              <FilterPill icon="🌍" label="Country" items={countries} value={countryId} allLabel="All countries" searchPlaceholder="Type a country…"
                onChange={(v) => { setCountryId(v); if (v && f.schoolId && countryOfSchool(f.schoolId) !== v) setF({ ...f, schoolId: '' }); }} />
              <FilterPill icon="🏫" label="School" items={schools.filter((x) => !countryId || x.countryId === countryId)} value={f.schoolId}
                searchPlaceholder="Type a school…" emptyLabel="Pick a school…"
                onChange={(v) => { setF({ ...f, schoolId: v }); if (v) setCountryId(countryOfSchool(v)); }} />
            </div>
            {role === 'teacher' && person?.schoolId && f.schoolId && f.schoolId !== person.schoolId && <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>Added as an extra school; their main school stays the same.</p>}
            {role === 'principal' && <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>A school has one principal. If it already has one, remove that role first.</p>}
          </div>
        )}

        {needsCountry && (
          <div>
            <Label>{multiCountry ? 'Countries they follow *' : 'Country they serve *'}</Label>
            {multiCountry ? (
              <div className="flex flex-wrap gap-1.5">
                {countries.map((c) => {
                  const on = f.countryIds.includes(c.id);
                  return <button key={c.id} type="button" onClick={() => setF({ ...f, countryIds: on ? f.countryIds.filter((x) => x !== c.id) : [...f.countryIds, c.id] })} className="px-2.5 py-1 rounded-full text-xs font-bold" style={chip(on)}>{c.name}</button>;
                })}
              </div>
            ) : (
              <FilterPill icon="🌍" label="Country" items={countries} value={f.countryIds[0] || ''} searchPlaceholder="Type a country…" emptyLabel="Pick a country…"
                onChange={(v) => { setF({ ...f, countryIds: v ? [v] : [] }); setCountryId(v); }} />
            )}
            <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>They will see every school in {multiCountry ? 'these countries' : 'this country'}.</p>
          </div>
        )}

        {role === 'teacher' && (<>
          {!person?.joinDate && (
            <div>
              <Label>Started teaching here (optional)</Label>
              <input type="date" className={inp} style={st} value={f.joinDate} onChange={(e) => setF({ ...f, joinDate: e.target.value })} />
            </div>
          )}
          <div>
            <Label>Forms this teacher fills (optional)</Label>
            <div className="flex gap-2 flex-wrap">
              {TFLAGS.map(([id, label]) => {
                const on = f.teacherFlags.includes(id);
                return <button key={id} type="button" onClick={() => setF({ ...f, teacherFlags: on ? f.teacherFlags.filter((x) => x !== id) : [...f.teacherFlags, id] })} className="px-2.5 py-1 rounded-full text-xs font-bold" style={chip(on)}>{on ? '✓ ' : ''}{label}</button>;
              })}
            </div>
          </div>
          <p className="text-xs rounded-xl p-2" style={{ background: '#eef4fb', color: '#1d5fa8' }}>{`Next: assign their subjects in Academics${school ? ` for ${school.name}` : ''}. Until then they can't take attendance or enter grades.`}</p>
        </>)}

        {err && <p className="text-sm" style={{ color: 'var(--danger)' }}>{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="button" disabled={busy} onClick={save} className="pill-btn pill-btn-primary text-sm" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : `Add ${LABEL[role]} role`}</button>
        </div>
      </>)}
    </Shell>
  );
}

export function RemoveRoleDialog({ user, role, onClose, onDone }) {
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/users/${user.id}/roles/remove-preview`, { params: { role } }).then((r) => setPlan(r.data)).catch((e) => setErr(e.response?.data?.error || 'Could not check this change.'));
  }, [user.id, role]);
  async function confirm() {
    setBusy(true); setErr('');
    try {
      const { data } = await api.post(`/users/${user.id}/roles/remove`, { role });
      toast.success(data.deactivated ? `${user.name} no longer has any role — account deactivated` : `${LABEL[role]} role removed from ${user.name}`);
      onDone();
    } catch (e) { setErr(e.response?.data?.error || 'Could not remove the role.'); }
    finally { setBusy(false); }
  }
  const subs = plan?.teaching?.subjects || [];
  return (
    <Shell title={`Remove ${LABEL[role]} from ${user.name}?`} onClose={onClose}>
      {!plan ? <p className="text-sm" style={{ color: err ? 'var(--danger)' : 'var(--muted)' }}>{err || 'Checking what this changes…'}</p> : (<>
        <div className="rounded-xl p-3 text-sm" style={{ background: '#fff3e0', border: '1px solid #f1c784', color: '#7a4a00' }}>
          <strong className="block mb-1">What happens</strong>
          <ul className="list-disc pl-5 space-y-0.5">{plan.effects.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
        {subs.length > 0 && (
          <div className="text-sm">
            <strong className="block mb-1">Subjects that will need a new teacher</strong>
            <ul className="pl-5 list-disc" style={{ color: 'var(--ink)' }}>
              {subs.slice(0, 10).map((s) => <li key={s.linkId}>{`${s.subject} · ${s.className} · ${s.schoolName}`}</li>)}
              {subs.length > 10 && <li>{`+${subs.length - 10} more`}</li>}
            </ul>
          </div>
        )}
        <p className="text-sm"><strong>Alert goes to: </strong>{plan.notify.join(', ')}</p>
        {err && <p className="text-sm" style={{ color: 'var(--danger)' }}>{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="button" disabled={busy} onClick={confirm} className="pill-btn text-sm" style={{ background: 'var(--danger)', color: '#fff', borderColor: 'transparent', opacity: busy ? 0.6 : 1 }}>{busy ? 'Removing…' : `Remove ${LABEL[role]} role`}</button>
        </div>
      </>)}
    </Shell>
  );
}
