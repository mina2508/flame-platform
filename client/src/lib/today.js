// Today's date in the user's local time zone (YYYY-MM-DD) — toISOString() is
// UTC and gives yesterday's date in Cairo between midnight and 2 AM.
export function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
