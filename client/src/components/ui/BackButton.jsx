// Shared, highly-visible Back button.
//
// The old back links were faint grey text tucked in a corner and easy to miss.
// This renders a clear flame-tinted pill with an arrow so "go back" is obvious
// and consistent on every screen that has one.
//
// Props:
//   onClick  {function}  required — what to do on click (close/pop/navigate back)
//   label    {string}    optional — defaults to "Back"
//   className{string}    optional — extra wrapper classes
export default function BackButton({ onClick, label = 'Back', className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 font-bold text-sm transition-all ${className}`}
      style={{
        background: '#fff2ec',
        color: 'var(--flame-deep, #b23a16)',
        border: '1px solid var(--flame, #e0532a)',
        borderRadius: 999,
        padding: '8px 16px',
        cursor: 'pointer',
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--flame, #e0532a)'; e.currentTarget.style.color = '#fff'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = '#fff2ec'; e.currentTarget.style.color = 'var(--flame-deep, #b23a16)'; }}
    >
      <span aria-hidden="true" style={{ fontSize: '1.05em', lineHeight: 1 }}>←</span>
      <span>{label}</span>
    </button>
  );
}
