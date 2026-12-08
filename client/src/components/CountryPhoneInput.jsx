// Phone input that shows the country's dial code as a fixed prefix (e.g. +20).
// The user types the local number; withDialCode() builds the full number.
// No dial code (no country chosen) → a plain input that accepts any number.
export function withDialCode(local, dial) {
  const v = String(local || '').trim();
  if (!v) return '';
  if (v.startsWith('+') || !dial) return v;          // already international / no country
  const digits = dial.replace('+', '');
  if (v.replace(/\D/g, '').startsWith(digits) && v.replace(/\D/g, '').length > digits.length + 6) return '+' + v.replace(/\D/g, '');
  return dial + v.replace(/^0+/, '');
}

export default function CountryPhoneInput({ dial, value, onChange, placeholder = 'Phone', required, invalid, className = '' }) {
  const border = invalid ? 'var(--danger)' : 'var(--line)';
  return (
    <div className={`flex items-stretch rounded-xl border overflow-hidden ${className}`} style={{ borderColor: border, background: '#fff' }}>
      {dial && (
        <span className="px-3 py-2 text-sm font-bold flex items-center" style={{ background: '#f7efe5', color: 'var(--ink)', borderRight: `1px solid ${border}` }} title="Country phone code">{dial}</span>
      )}
      <input inputMode="tel" required={required} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={dial ? `${placeholder} (local number)` : `${placeholder} (choose a country first)`}
        className="flex-1 min-w-0 px-3 py-2 text-sm outline-none" />
    </div>
  );
}
