// Turn an exception into a safe JSON error (security audit 2026-12-12):
// errors thrown on purpose carry `status` and a user-facing message; anything
// else (database text, stack details) is logged, not sent to the browser.
export function errJson(c, e, fallbackStatus = 500) {
  if (e && e.status) return c.json({ error: e.message }, e.status);
  const msg = String(e?.message || '');
  // A malformed request body is the caller's mistake, not a server error.
  if (e instanceof SyntaxError || /JSON/i.test(msg)) return c.json({ error: 'Invalid JSON body' }, 400);
  if (/UNIQUE constraint failed/i.test(msg)) return c.json({ error: 'That record already exists.' }, 409);
  console.error('Request failed:', c.req.method, c.req.path, e?.stack || e);
  return c.json({ error: 'Something went wrong — please try again.' }, fallbackStatus);
}
