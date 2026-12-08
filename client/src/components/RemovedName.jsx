// Name of a learner/person who may have been deleted: shows their saved name
// (or a default) with a red "Removed" tag so history stays readable.
export default function RemovedName({ name, removed, kind = 'learner' }) {
  if (!removed) return <>{name}</>;
  return (
    <span style={{ color: 'var(--muted)' }}>
      {name || (kind === 'person' ? 'Removed person' : 'Removed learner')}
      <span className="ml-2 text-xs font-bold" style={{ background: '#fdecea', color: '#b4231e', border: '1px solid #f5c2bf', borderRadius: 999, padding: '1px 8px' }}>Removed</span>
    </span>
  );
}
