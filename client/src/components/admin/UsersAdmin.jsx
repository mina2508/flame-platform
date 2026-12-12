import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AddRoleDialog, RemoveRoleDialog } from './RoleDialogs.jsx';
import { api, cachedGet } from '../../api/client.js';
import Pagination from './Pagination.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';
import { toast, confirmDialog } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import { useListRefresh } from '../../lib/useListRefresh.js';
import DialogCard from '../ui/DialogCard.jsx';

// Small 📋 button that copies a value (username / temporary password).
function CopyBtn({ value, label = 'Copy' }) {
  const [done, setDone] = useState(false);
  async function copy(e) {
    e.stopPropagation();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else { const t = document.createElement('textarea'); t.value = value; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
      setDone(true); setTimeout(() => setDone(false), 1500);
    } catch { toast.error('Could not copy — select the text instead.'); }
  }
  return (
    <button type="button" onClick={copy} title={label} className="text-xs font-bold ml-1"
      style={{ color: done ? '#1a7f4b' : 'var(--flame-deep)', border: '1px solid var(--line)', borderRadius: 8, padding: '1px 7px', background: '#fff', cursor: 'pointer' }}>
      {done ? '✓ Copied' : '📋 Copy'}
    </button>
  );
}

// 7-role model (+ legacy roles kept visible so existing accounts still edit).
const ROLES = ['admin', 'viewer', 'team_member', 'resident', 'priest', 'principal', 'teacher'];
const ROLE_LABELS = {
  admin: 'Admin', viewer: 'Viewer', team_member: 'Team Member',
  resident: 'Resident', priest: 'Priest', principal: 'Principal', teacher: 'Teacher',
  content_editor: 'Content Editor', reviewer: 'Reviewer', form_manager: 'Form Manager',
};
// Roles that are scoped to schools/countries (others see everything).
const SCOPED = ['team_member', 'resident', 'priest', 'principal', 'teacher'];

// Roles that must be linked to a Person record (one human = one record), and
// the Person.position each maps to (spec: login-gated-platform §6).
const ROLE_TO_POSITION = { team_member: 'Servant', resident: 'Resident', priest: 'Priest', principal: 'Principal', teacher: 'Teacher' };
const POSITION_LABEL = { Servant: 'Team Member (Servant)', Resident: 'Resident', Priest: 'Priest', Principal: 'Principal', Teacher: 'Teacher' };
// First linkable role in the selection decides which Person position to use.
const linkableRole = (roles) => roles.find((r) => ROLE_TO_POSITION[r]) || null;

const blank = { name: '', email: '', username: '', phone: '', password: '', roles: ['viewer'], schoolIds: [], countryIds: [], sendWelcomeEmail: false, personId: null, person: null };

export default function UsersAdmin() {
  const [users, setUsers] = useState([]);
  const [schools, setSchools] = useState([]);
  const [countries, setCountries] = useState([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(blank);
  const [notice, setNotice] = useState(null); // {name, tempPassword, emailed}
  const [showAdd, setShowAdd] = useState(false);
  const [q, setQ] = useState('');
  const [fRole, setFRole] = useState('');
  // Server-side pagination (the /users endpoint returns {items,total,page,perPage}
  // when ?page/?perPage are sent).
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);

  // User↔Person linking (spec §6).
  const [people, setPeople] = useState([]);        // candidates for the current linkable position
  const [personMode, setPersonMode] = useState('existing'); // 'existing' | 'new'
  const [newPersonOpen, setNewPersonOpen] = useState(false);

  const needPos = linkableRole(form.roles);         // 'Servant' source role → position
  const linkPosition = needPos ? ROLE_TO_POSITION[needPos] : null;

  // Load candidate people whenever the linkable position changes.
  useEffect(() => {
    if (!linkPosition) { setPeople([]); return; }
    api.get('/people', { params: { type: linkPosition, light: 1, withAccount: 1 } })
      .then((r) => setPeople((r.data || []).filter((p) => !p.hasAccount)))
      .catch(() => setPeople([]));
  }, [linkPosition]);

  async function load(pg = page, pp = perPage, term = q, role = fRole) {
    const params = { page: pg, perPage: pp };
    if (term) params.q = term;
    if (role) params.role = role;
    const [u, s, co] = await Promise.all([
      api.get('/users', { params }).then(r => r.data),
      cachedGet('/schools'),
      cachedGet('/countries'),
    ]);
    // Support both shapes (paginated object or plain array for back-compat).
    if (Array.isArray(u)) { setUsers(u); setTotal(null); }
    else { setUsers(u.items || []); setTotal(u.total ?? null); }
    // /schools (and occasionally /countries) may return a paginated object
    // `{items,...}` rather than a bare array; normalize so the later
    // `schools.find(...)` / `countries.find(...)` never run on a non-array
    // (the "R.find is not a function" crash).
    setSchools(Array.isArray(s) ? s : (s?.items || []));
    setCountries(Array.isArray(co) ? co : (co?.items || []));
  }
  useEffect(() => { load(); }, [page, perPage, fRole]);
  useListRefresh(() => load());
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else load(1, perPage, q, fRole); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  const needsScope = form.roles.some(r => SCOPED.includes(r));

  function toggle(list, v) { return list.includes(v) ? list.filter(x => x !== v) : [...list, v]; }

  async function add(e) {
    e.preventDefault();
    if (!form.roles.length) return toast.error('Select at least one role');
    if (!form.email && !form.username) return toast.error('Provide an email or a username');
    if (form.sendWelcomeEmail && !form.email) return toast.error('Email is required to send a welcome email');
    const emErr = emailError(form.email);
    if (emErr) return toast.error(emErr);
    // Linkable roles must be tied to a person (existing selection or a new one).
    if (linkPosition) {
      if (personMode === 'existing' && !form.personId) return toast.error(`Select the existing ${POSITION_LABEL[linkPosition]} to link, or create a new one`);
      if (personMode === 'new' && !form.person) return toast.error('Fill in the new person details first');
      if (personMode === 'new' && form.person?.email) {
        const pe = emailError(form.person.email);
        if (pe) return toast.error('Person: ' + pe);
      }
    }
    // Build the payload: when linking an existing person, send only personId;
    // when creating a new one, send the person object.
    const payload = { ...form };
    if (!linkPosition) { payload.personId = null; payload.person = null; }
    else if (personMode === 'existing') payload.person = null;
    else payload.personId = null;
    setBusy(true); setNotice(null);
    try {
      const { data } = await api.post('/users', payload);
      // Build a clear notice. Explain exactly why the password was/wasn't
      // emailed so the admin knows whether they must share it manually.
      if (data.tempPassword || data.emailed) {
        let reason = null;
        if (!data.emailed) {
          if (!form.email) reason = 'No email was entered, so the password could not be sent. Share it with the user manually.';
          else if (!form.sendWelcomeEmail) reason = 'The "send welcome email" option was off, so the password was not sent. Share it manually or re-create with the option on.';
          else if (data.emailError) reason = 'Email could not be sent: ' + data.emailError + '. Share the password manually.';
          else reason = 'The password was not emailed. Share it with the user manually.';
        }
        setNotice({
          name: form.name || form.username || form.email,
          tempPassword: data.tempPassword,
          emailed: data.emailed,
          reason,
        });
      }
      const createdWithEmail = data.emailed;
      setForm(blank); setPersonMode('existing');
      load();
      toast.success(createdWithEmail
        ? 'User created and welcome email sent'
        : 'User created — share the temporary password manually');
    } catch (err) { toast.error(err.response?.data?.error || 'Could not create user.'); }
    finally { setBusy(false); }
  }

  // Adding a role asks for what it needs; removing shows the impact first.
  const [roleDlg, setRoleDlg] = useState(null); // { user, role, mode: 'add'|'remove' }
  function toggleUserRole(user, r) {
    setRoleDlg({ user, role: r, mode: user.roles.includes(r) ? 'remove' : 'add' });
  }
  async function toggleActive(user) { await api.patch(`/users/${user.id}`, { active: !user.active }); load(); toast.success(user.active ? 'User deactivated' : 'User reactivated'); }

  // role-based-views Req 9.5: set/clear the Coordinator flag on a team-member
  // user. Only coordinators may record team-member attendance.
  async function toggleCoordinator(user) {
    const next = !user.coordinator;
    await api.patch(`/users/${user.id}`, { coordinator: next });
    load();
    toast.success(next ? 'Marked as Coordinator' : 'Coordinator flag removed');
  }
  // Admin kill-switch: allow/block this user from opting in to (and receiving) subscription emails.
  async function toggleSubscriptions(user) {
    const nextAllowed = !!user.subscriptionsBlocked; // if currently blocked → allow
    await api.patch(`/users/${user.id}`, { subscriptionsAllowed: nextAllowed });
    load();
    toast.success(nextAllowed ? 'Subscriptions enabled for user' : 'Subscriptions disabled for user');
  }
  const [rowPw, setRowPw] = useState(null);
  async function resetPw(user) {
    if (!(await confirmDialog({ title: 'Reset password?', message: `Reset password for ${user.name}?`, danger: false, confirmLabel: 'Reset' }))) return;
    const { data } = await api.post(`/users/${user.id}/reset-password`, {});
    setNotice({ name: user.name, tempPassword: data.tempPassword, emailed: false, userId: user.id });
    // Also show it right under that user's card (the top notice is off-screen when scrolled down).
    setRowPw({ userId: user.id, tempPassword: data.tempPassword });
    toast.success('Password reset — shown under the user');
  }
  async function remove(id) { if (await confirmDialog({ message: 'Delete this user? This can\u2019t be undone.' })) { await api.delete(`/users/${id}`); load(); toast.success('Deleted'); } }

  const inp = "border rounded-xl px-3 py-2 text-sm flex-1 min-w-[120px]";
  const chip = (on) => on
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
    : { background: '#fff', color: 'var(--muted)', border: '1px solid var(--line)', cursor: 'pointer' };

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <h2 className="font-serif text-lg text-ink mb-1">Users & Roles</h2>
      <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
        Create accounts with a role and scope. Scoped roles (resident, priest, principal, teacher, team member) are limited to their assigned schools/countries. A country assignment covers every school in that country.
      </p>

      {/* Temp-password / email notice */}
      {notice && (
        <div className="rounded-xl p-3 mb-4 text-sm" style={{ background: '#fff2ec', border: '1px solid var(--flame)' }}>
          {notice.emailed
            ? <span>✅ Welcome email sent to <strong>{notice.name}</strong> with their temporary password.</span>
            : <>
                <div>🔑 Temporary password for <strong>{notice.name}</strong> (share it securely — shown once):</div>
                {notice.tempPassword && <><code style={{ fontSize: 16, fontWeight: 'bold', color: 'var(--flame-deep)', userSelect: 'all' }}>{notice.tempPassword}</code><CopyBtn value={notice.tempPassword} label="Copy password" /></>}
                {notice.reason && (
                  <div className="text-xs mt-1" style={{ color: 'var(--danger)' }}>⚠ Not emailed — {notice.reason}</div>
                )}
              </>}
          <button onClick={() => setNotice(null)} className="text-xs ml-3" style={{ color: 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }}>dismiss</button>
        </div>
      )}

      <ListHeader hint="Accounts, roles and access. Open a user's roles below to change what they can do."
        addLabel="+ Add User" showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {showAdd && (
      <form onSubmit={add} className="p-4 rounded-2xl mb-4 space-y-3" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Full name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required />
          <input placeholder="Username (optional if email)" value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
          <input placeholder="Email (optional if username)" type="email" value={form.email}
            onChange={e => {
              const email = e.target.value;
              // Default the welcome-email option ON once a (non-empty) email is
              // entered and there's no manual password; clear it when email is removed.
              setForm(f => ({ ...f, email, sendWelcomeEmail: email.trim() && !f.password ? true : (email.trim() ? f.sendWelcomeEmail : false) }));
            }}
            className={inp} style={{ borderColor: 'var(--line)' }} />
          <input placeholder="Phone" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
        </div>

        {/* Roles */}
        <div className="flex flex-wrap gap-2">
          {ROLES.map(r => (
            <button key={r} type="button" onClick={() => setForm({ ...form, roles: toggle(form.roles, r) })}
              className="px-3 py-1.5 rounded-full text-xs font-bold" style={chip(form.roles.includes(r))}>
              {form.roles.includes(r) ? '✓ ' : ''}{ROLE_LABELS[r]}
            </button>
          ))}
        </div>

        {/* Person link (spec §6): linkable roles map to a Person record so the
            platform keeps one record per human (no duplicate data). */}
        {linkPosition && (
          <div className="rounded-xl p-3 space-y-2" style={{ background: '#fff', border: '1px solid var(--flame)' }}>
            <div className="text-xs font-black uppercase" style={{ color: 'var(--flame-deep)' }}>
              Link to {POSITION_LABEL[linkPosition]} record
            </div>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              This {POSITION_LABEL[linkPosition]} user must be tied to a person. Pick an existing one or create a new record.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => { setPersonMode('existing'); setForm((f) => ({ ...f, person: null })); }}
                className="px-3 py-1.5 rounded-full text-xs font-bold" style={chip(personMode === 'existing')}>Select existing</button>
              <button type="button" onClick={() => { setPersonMode('new'); setForm((f) => ({ ...f, personId: null })); setNewPersonOpen(true); }}
                className="px-3 py-1.5 rounded-full text-xs font-bold" style={chip(personMode === 'new')}>Create new…</button>
            </div>
            {personMode === 'existing' && (
              <select className={inp} style={{ borderColor: 'var(--line)', width: '100%' }} value={form.personId || ''}
                onChange={(e) => {
                  const pid = e.target.value || null;
                  const p = people.find((x) => x.id === pid);
                  // Prefill the account's name from the chosen person.
                  setForm((f) => ({ ...f, personId: pid, name: p?.fullName || f.name }));
                }}>
                <option value="">Select a {POSITION_LABEL[linkPosition]}…</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                {!people.length && <option value="" disabled>No unlinked {POSITION_LABEL[linkPosition]} records</option>}
              </select>
            )}
            {personMode === 'new' && form.person && (
              <div className="text-xs flex items-center gap-2 flex-wrap" style={{ color: 'var(--ink)' }}>
                <span className="badge" style={{ background: 'rgba(39,149,106,0.12)', color: 'var(--good)' }}>New: {form.person.fullName}</span>
                <button type="button" onClick={() => setNewPersonOpen(true)} className="text-xs" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Edit details</button>
              </div>
            )}
          </div>
        )}

        {/* Scope note: for person-linked roles the scope is derived from the
            person's own school/country — no need to pick it again. */}
        {linkPosition && (
          <p className="text-xs rounded-xl p-2" style={{ background: 'rgba(31,45,61,0.04)', color: 'var(--muted)', border: '1px solid var(--line)' }}>
            🔒 Access is set automatically from the {POSITION_LABEL[linkPosition]}'s school/country — no need to choose it here.
          </p>
        )}

        {/* Scope pickers (only for scoped roles that are NOT person-linked) */}
        {needsScope && !linkPosition && (
          <div className="space-y-2">
            <div>
              <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Assigned countries (= all their schools)</span>
              <div className="flex flex-wrap gap-1.5">
                {countries.map(co => (
                  <button key={co.id} type="button" onClick={() => setForm({ ...form, countryIds: toggle(form.countryIds, co.id) })}
                    className="px-2.5 py-1 rounded-full text-xs" style={chip(form.countryIds.includes(co.id))}>{co.name}</button>
                ))}
              </div>
            </div>
            <div>
              <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Assigned schools</span>
              <div className="flex flex-wrap gap-1.5">
                {schools.map(s => (
                  <button key={s.id} type="button" onClick={() => setForm({ ...form, schoolIds: toggle(form.schoolIds, s.id) })}
                    className="px-2.5 py-1 rounded-full text-xs" style={chip(form.schoolIds.includes(s.id))}>{s.name}</button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Password + email option */}
        <div className="flex gap-2 flex-wrap items-center">
          <input placeholder="Password (leave blank = auto temp password)" type="text" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
          <label className="flex items-center gap-2 text-sm" style={{ color: form.email ? 'var(--ink)' : 'var(--muted)' }}>
            <input type="checkbox" checked={form.sendWelcomeEmail} disabled={!form.email || !!form.password}
              onChange={e => setForm({ ...form, sendWelcomeEmail: e.target.checked })} />
            Send welcome email with credentials
          </label>
        </div>
        {form.sendWelcomeEmail && <p className="text-xs" style={{ color: 'var(--muted)' }}>An email with the username and temporary password will be sent. The user sets a new password on first login.</p>}

        <button disabled={busy} className="pill-btn pill-btn-primary text-sm" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save user'}</button>
      </form>
      )}

      <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search by name, username or email…'}
        count={total != null ? total : users.length} noun="users">
        <select value={fRole} onChange={e => { setFRole(e.target.value); setPage(1); }} className="border rounded-xl px-3 py-2 text-sm" style={{ borderColor: 'var(--line)' }}>
          <option value="">All roles</option>
          {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>)}
        </select>
      </ListToolbar>

      {(() => {
        const n = users.filter(u => u.mustChangePassword).length;
        return n > 0 ? <Notice>{n} {n === 1 ? 'user has' : 'users have'} not signed in for the first time yet.</Notice> : null;
      })()}

      {/* User list */}
      <div className="space-y-2">
        {users.map(u => {
          const uScoped = u.roles.some(r => SCOPED.includes(r));
          return (
            <div key={u.id} style={{ opacity: u.active ? 1 : 0.55 }}>
              <EntityCard
                title={u.name}
                badges={<>
                  {u.username && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{'username: '}<span style={{ userSelect: 'all', color: 'var(--ink)' }}>{u.username}</span><CopyBtn value={u.username} label="Copy username" /></span>}
                  {u.email && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{u.email}</span>}
                  {!u.active && <span className="badge badge-warn text-xs ml-2">Inactive</span>}
                </>}
                warn={!!u.mustChangePassword} warnLabel="Pending first login"
                actions={<div className="flex gap-2 flex-wrap">
                  <button onClick={() => resetPw(u)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Reset password</button>
                  <button onClick={() => toggleActive(u)} className="text-xs font-bold" style={{ color: 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }}>{u.active ? 'Deactivate' : 'Reactivate'}</button>
                  <button onClick={() => toggleSubscriptions(u)} className="text-xs font-bold" style={{ color: u.subscriptionsBlocked ? 'var(--leaf)' : '#9a6a00', border: 'none', background: 'none', cursor: 'pointer' }} title="Allow or block this user from email subscriptions">{u.subscriptionsBlocked ? '🔔 Enable subs' : '🔕 Disable subs'}</button>
                  {u.roles.includes('team_member') && (
                    <button onClick={() => toggleCoordinator(u)} className="text-xs font-bold" style={{ color: u.coordinator ? 'var(--flame-deep)' : 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }} title="Coordinator can record team-member attendance">{u.coordinator ? '⭐ Coordinator' : '☆ Make coordinator'}</button>
                  )}
                  <button aria-label="Remove" onClick={() => remove(u.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
                </div>}>
                <div className="px-3 pb-3">
              <div className="flex flex-wrap gap-1.5 mt-2">
                {ROLES.map(r => (
                  <button key={r} type="button" onClick={() => toggleUserRole(u, r)}
                    className="px-2.5 py-1 rounded-full text-xs font-bold"
                    style={u.roles.includes(r) ? { background: 'rgba(39,149,106,0.12)', color: 'var(--good)', border: 'none', cursor: 'pointer' } : { background: '#f7efe5', color: 'var(--muted)', border: 'none', cursor: 'pointer' }}>
                    {u.roles.includes(r) ? '✓ ' : '+ '}{ROLE_LABELS[r]}
                  </button>
                ))}
              </div>
              {/* Scope is derived from the linked person — show only THIS user's
                  own assigned country/school (read-only), and only if set. */}
              {uScoped && ((u.countryIds || []).length > 0 || (u.schoolIds || []).length > 0) && (
                <div className="mt-2 flex flex-wrap gap-1.5 items-center">
                  {(u.countryIds || []).map(cid => {
                    const co = countries.find(c => c.id === cid);
                    return co ? (
                      <span key={cid} className="px-2 py-0.5 rounded-full text-xs" style={{ background: '#eef3f6', color: 'var(--ink)' }}>🌍 {co.name}</span>
                    ) : null;
                  })}
                  {(u.schoolIds || []).map(sid => {
                    const s = schools.find(x => x.id === sid);
                    return s ? (
                      <span key={sid} className="px-2 py-0.5 rounded-full text-xs" style={{ background: '#eef3f6', color: 'var(--ink)' }}>🏫 {s.name}</span>
                    ) : null;
                  })}
                </div>
              )}
                </div>
              </EntityCard>
              {rowPw?.userId === u.id && rowPw.tempPassword && (
                <div className="rounded-xl px-3 py-2 mt-1 text-sm flex items-center gap-2 flex-wrap" style={{ background: '#fff2ec', border: '1px solid var(--flame)' }}>
                  <span>🔑 Temporary password (shown once):</span>
                  <code style={{ fontSize: 16, fontWeight: 'bold', color: 'var(--flame-deep)', userSelect: 'all' }}>{rowPw.tempPassword}</code>
                  <CopyBtn value={rowPw.tempPassword} label="Copy password" />
                  <button onClick={() => setRowPw(null)} className="text-xs ml-auto" style={{ color: 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }}>dismiss</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />

      {roleDlg?.mode === 'add' && (
        <AddRoleDialog user={roleDlg.user} role={roleDlg.role} schools={schools} countries={countries}
          onClose={() => setRoleDlg(null)} onDone={() => { setRoleDlg(null); load(); }} />
      )}
      {roleDlg?.mode === 'remove' && (
        <RemoveRoleDialog user={roleDlg.user} role={roleDlg.role}
          onClose={() => setRoleDlg(null)} onDone={() => { setRoleDlg(null); load(); }} />
      )}

      {/* New-person popup for inline person creation when linking a new user. */}
      {newPersonOpen && linkPosition && (
        <NewPersonModal
          position={linkPosition}
          roles={form.roles}
          schools={schools}
          countries={countries}
          initial={form.person}
          defaults={{ fullName: form.name, email: form.email, phone: form.phone }}
          onCancel={() => { setNewPersonOpen(false); if (!form.person) setPersonMode('existing'); }}
          onSave={(person) => {
            setForm((f) => ({ ...f, person, personId: null, name: f.name || person.fullName, email: f.email || person.email || '' }));
            setNewPersonOpen(false);
          }}
        />
      )}
    </div>
  );
}

// Inline person-creation popup. Captures the minimum fields for the mapped
// position; the server fills createdAt/isPriest and enforces email uniqueness.
function NewPersonModal({ position, roles = [], schools, countries, initial, defaults, onCancel, onSave }) {
  // Which binding the role REQUIRES. Teachers/principals/servants need a school;
  // priests/residents need a country. We still show BOTH selectors for every
  // person-linked role so combined roles (e.g. a priest who also teaches, or a
  // resident who serves in a school) can be captured in one place. The required
  // one is validated; the other is optional.
  // Required fields follow EVERY selected role (e.g. a priest who also teaches
  // needs both a country and a school).
  const schoolRequired = position === 'Teacher' || position === 'Servant' || position === 'Principal' || roles.includes('teacher') || roles.includes('principal');
  const countryRequired = position === 'Resident' || position === 'Priest' || roles.includes('resident') || roles.includes('priest');
  const [p, setP] = useState(initial || {
    fullName: defaults?.fullName || '', email: defaults?.email || '', contact: defaults?.phone || '',
    nationality: '', birthdate: '', schoolId: '', priestCountryId: '',
  });
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  // When a school is chosen, its country is implied — preselect it so the
  // record is consistent and the admin doesn't have to pick it twice.
  function onSchool(schoolId) {
    const sch = schools.find((s) => s.id === schoolId);
    setP((prev) => ({ ...prev, schoolId, priestCountryId: sch?.countryId || prev.priestCountryId }));
  }
  function submit(e) {
    e.preventDefault();
    if (!p.fullName.trim()) return toast.error('Full name is required');
    if (p.email) { const er = emailError(p.email); if (er) return toast.error(er); }
    if (schoolRequired && !p.schoolId) return toast.error('A school is required for this role');
    if (countryRequired && !p.priestCountryId) return toast.error('A country is required for this role');
    onSave({
      fullName: p.fullName.trim(), email: p.email || null, contact: p.contact || null,
      nationality: p.nationality || null, birthdate: p.birthdate || null,
      schoolId: p.schoolId || null,
      priestCountryId: p.priestCountryId || null,
      teacherFlags: position === 'Teacher' ? (p.teacherFlags || []) : undefined,
    });
  }
  const TFLAGS = [
    { id: 'morning_assembly', label: 'Morning Assembly' },
    { id: 'values', label: 'Values' },
    { id: 'activities', label: 'Activities' },
  ];
  const tChip = (on) => on
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
    : { background: '#fff', color: 'var(--muted)', border: '1px solid var(--line)', cursor: 'pointer' };
  // Portal: inside the (animated) admin card a "fixed" pop-up was pinned to the
  // card and opened far down the page.
  return createPortal(
    <div className="fixed inset-0 grid place-items-center p-4" style={{ background: 'rgba(0,0,0,0.35)', zIndex: 1000 }}>
      <DialogCard as="form" onClose={onCancel} label={`New ${POSITION_LABEL[position]}`} onSubmit={submit} className="glass-card p-6 w-full max-w-md space-y-3" style={{ borderRadius: 20, maxHeight: '90vh', overflowY: 'auto', background: '#fff' }}>
        <h3 className="font-serif text-ink text-lg">New {POSITION_LABEL[position]}</h3>
        <input className={inp} style={st} placeholder="Full name" value={p.fullName} onChange={(e) => setP({ ...p, fullName: e.target.value })} />
        <input className={inp} style={st} type="email" placeholder="Email (optional)" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} />
        <input className={inp} style={st} placeholder="Contact / phone (optional)" value={p.contact} onChange={(e) => setP({ ...p, contact: e.target.value })} />
        <input className={inp} style={st} placeholder="Nationality (optional)" value={p.nationality} onChange={(e) => setP({ ...p, nationality: e.target.value })} />
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Birthdate (optional)</label>
          <input type="date" className={inp} style={st} max={new Date().toISOString().slice(0, 10)} value={p.birthdate || ''} onChange={(e) => setP({ ...p, birthdate: e.target.value })} />
        </div>
        {/* Country — required for priest/resident, optional otherwise. Auto-filled
            from the chosen school's country when a school is picked. */}
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>
            Country {countryRequired ? '*' : <span style={{ fontWeight: 400 }}>(narrows the schools)</span>}
          </label>
          <select className={inp} style={st} value={p.priestCountryId} onChange={(e) => { const v = e.target.value; const sc = schools.find((x) => x.id === p.schoolId); setP({ ...p, priestCountryId: v, schoolId: sc && v && sc.countryId !== v ? '' : p.schoolId }); }}>
            <option value="">{countryRequired ? 'Select a country…' : 'No country'}</option>
            {countries.map((cn) => <option key={cn.id} value={cn.id}>{cn.name}</option>)}
          </select>
        </div>
        {/* School — required for teacher/principal/servant, optional otherwise
            (so e.g. a priest/resident who also serves in a school is captured). */}
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>
            School {schoolRequired ? '*' : <span style={{ fontWeight: 400 }}>(optional)</span>}
          </label>
          <select className={inp} style={st} value={p.schoolId} onChange={(e) => onSchool(e.target.value)}>
            <option value="">{schoolRequired ? 'Select a school…' : 'No school'}</option>
            {schools.filter((s) => !p.priestCountryId || s.countryId === p.priestCountryId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        {position === 'Teacher' && (
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Form flags (which forms this teacher may fill)</label>
            <div className="flex gap-2 flex-wrap">
              {TFLAGS.map((fl) => {
                const on = (p.teacherFlags || []).includes(fl.id);
                return (
                  <button key={fl.id} type="button"
                    onClick={() => setP({ ...p, teacherFlags: on ? (p.teacherFlags || []).filter((x) => x !== fl.id) : [...(p.teacherFlags || []), fl.id] })}
                    className="px-2.5 py-1 rounded-full text-xs font-bold" style={tChip(on)}>
                    {on ? '✓ ' : ''}{fl.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="flex gap-2 justify-end pt-2">
          <button type="button" onClick={onCancel} className="pill-btn text-sm">Cancel</button>
          <button type="submit" className="pill-btn pill-btn-primary text-sm">Use this person</button>
        </div>
      </DialogCard>
    </div>, document.body,
  );
}
