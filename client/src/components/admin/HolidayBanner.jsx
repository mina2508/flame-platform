// Shown instead of the roster when the chosen date is a holiday for the
// institution's country: attendance can't be taken on that date.
export default function HolidayBanner({ holiday }) {
  if (!holiday) return null;
  const range = holiday.startDate && holiday.endDate && holiday.startDate !== holiday.endDate
    ? ` (${holiday.startDate} → ${holiday.endDate})` : '';
  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 20, background: '#fff3e0', border: '1px solid #f1c784', color: '#9a5a00' }}>
      <div className="font-bold">🎉 Holiday — {holiday.label}{range}</div>
      <div className="text-sm mt-1">Attendance can't be taken on this date. Pick another date.</div>
    </div>
  );
}
