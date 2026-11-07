// Shows a person's platform-account status (spec: login-gated-platform §7):
//   none    → no user account linked
//   pending → account exists but temp password not yet changed
//   active  → account activated (user changed the temp password)
// The people API returns `accountStatus` (and hasAccount/accountActivated).
export default function AccountBadge({ person }) {
  const status = person?.accountStatus
    || (person?.hasAccount ? (person?.accountActivated ? 'active' : 'pending') : 'none');
  if (status === 'active')
    return <span className="badge text-xs ml-2" style={{ background: 'rgba(39,149,106,0.14)', color: 'var(--good)' }} title="Account activated">✅ Active account</span>;
  if (status === 'pending')
    return <span className="badge text-xs ml-2" style={{ background: '#fff2ec', color: 'var(--flame-deep)' }} title="Temp password not yet changed">⏳ Pending activation</span>;
  return <span className="badge text-xs ml-2" style={{ background: '#eef1f4', color: 'var(--muted)' }} title="No platform account">○ No account</span>;
}
