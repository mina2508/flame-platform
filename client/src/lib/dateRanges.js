// Quick-filter date-range helpers for the school attendance view (§18.3, §18.4).
//
// Both helpers take a reference date `ref` (a Date, a parseable date string, or
// omitted for "today") and return an inclusive `{ from, to }` pair of local
// 'YYYY-MM-DD' strings. The ranges always CONTAIN the reference date:
//   - thisWeekRange: a 7-day span (Mon–Sun) whose start is a consistent week
//     start (Monday, matching the existing Reports view convention).
//   - thisMonthRange: the first day to the last day of the reference's month.

// Coerce the `ref` argument to a Date at local midnight. Invalid/absent input
// falls back to today so the helpers never throw for a view's quick filter.
function toDate(ref) {
  if (ref instanceof Date && !Number.isNaN(ref.getTime())) {
    return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  }
  if (ref != null && ref !== '') {
    const d = new Date(ref);
    if (!Number.isNaN(d.getTime())) return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

// Local 'YYYY-MM-DD' (avoids the UTC shift that toISOString can introduce).
function ymd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// "This week": the Monday–Sunday 7-day span that contains `ref`.
export function thisWeekRange(ref) {
  const d = toDate(ref);
  const js = d.getDay();              // 0 = Sun … 6 = Sat
  const back = js === 0 ? 6 : js - 1; // days since Monday (Mon-start week)
  const mon = new Date(d);
  mon.setDate(d.getDate() - back);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);     // 7-day span: Mon .. Mon+6 (Sun)
  return { from: ymd(mon), to: ymd(sun) };
}

// "This month": the first day to the last day of `ref`'s month.
export function thisMonthRange(ref) {
  const d = toDate(ref);
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0); // day 0 of next month = last day
  return { from: ymd(first), to: ymd(last) };
}
