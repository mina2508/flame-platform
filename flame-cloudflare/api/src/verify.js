// ─────────────────────────────────────────────────────────────────────────
// Email verification (prerequisite for subscription opt-in).
// Flow: user requests verification → we email a one-click link + a 6-digit
// code (30-min expiry) → they click the link OR enter the code → User.emailVerified=1.
// Login is NOT gated by this (accounts use temp-password invitations); only
// subscription opt-in requires a verified email.
// ─────────────────────────────────────────────────────────────────────────
import { one, run, nowIso } from './db.js';
import { requireAuth } from './auth.js';
import { sendEmail, emailEnabled } from './email.js';

const appUrl = (env) => env.APP_URL || 'https://flame-platform-ppu3.vercel.app';
const isPlaceholder = (e) => !e || e.endsWith('@flame.local');

// 6-digit numeric code + an opaque URL token.
function gen() {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  return { code, token };
}
function expiryIso(mins = 30) {
  return new Date(Date.now() + mins * 60000).toISOString().slice(0, 19).replace('T', ' ');
}
function notExpired(iso) {
  if (!iso) return false;
  const t = new Date(String(iso).replace(' ', 'T') + 'Z').getTime();
  return Number.isFinite(t) && t > Date.now();
}

function verifyEmailTpl({ name, link, code }) {
  const safe = name || 'there';
  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;border:1px solid #eee;border-radius:12px;overflow:hidden">
    <div style="background:#1F2D3D;color:#fff;padding:18px 24px;font-size:20px;font-weight:bold">FLAME</div>
    <div style="padding:24px;color:#222;line-height:1.6">
      <h2 style="margin:0 0 12px;color:#1F2D3D">Verify your email</h2>
      <p>Hello ${safe},</p>
      <p>To receive FLAME report emails, please confirm this address. Click the button below, or enter the 6-digit code in the app.</p>
      <p><a href="${link}" style="background:#E8622C;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Verify my email</a></p>
      <p style="margin-top:18px">Your verification code:</p>
      <p style="font-size:28px;font-weight:bold;letter-spacing:6px;color:#1F2D3D">${code}</p>
      <p style="color:#888;font-size:13px">This link and code expire in 30 minutes. If you didn't request this, you can ignore this email.</p>
    </div>
    <div style="padding:14px 24px;background:#faf7f2;color:#888;font-size:12px">FLAME Platform · This is an automated message.</div>
  </div>`;
  const text = `Hello ${safe}, verify your FLAME email: ${link}  (or enter code ${code}). Expires in 30 minutes.`;
  return { subject: 'Verify your FLAME email', html, text };
}

export function registerVerify(app) {
  // Current email + verification status for the logged-in user.
  app.get('/api/account/email-status', requireAuth(), async (c) => {
    const u = await one(c.env.DB, 'SELECT email, emailVerified, subscriptionsBlocked FROM User WHERE id = ?', [c.get('user').id]);
    const email = u?.email || null;
    return c.json({
      email: isPlaceholder(email) ? null : email,
      hasEmail: !isPlaceholder(email),
      verified: !!u?.emailVerified,
      blocked: !!u?.subscriptionsBlocked,
      emailConfigured: emailEnabled(c.env),
    });
  });

  // Send (or resend) the verification email.
  app.post('/api/account/send-verification', requireAuth(), async (c) => {
    const u = await one(c.env.DB, 'SELECT id, name, email, emailVerified FROM User WHERE id = ?', [c.get('user').id]);
    if (isPlaceholder(u?.email)) return c.json({ error: 'Add a real email to your profile first.' }, 400);
    if (u.emailVerified) return c.json({ ok: true, alreadyVerified: true });
    if (!emailEnabled(c.env)) return c.json({ error: 'Email sending is not configured on the server.' }, 503);
    const { code, token } = gen();
    await run(c.env.DB, 'UPDATE User SET emailVerifyCode = ?, emailVerifyToken = ?, emailVerifyExpires = ? WHERE id = ?',
      [code, token, expiryIso(30), u.id]);
    const link = `${appUrl(c.env)}/verify-email?token=${token}`;
    const tpl = verifyEmailTpl({ name: u.name, link, code });
    const r = await sendEmail(c.env, { to: u.email, ...tpl });
    if (!r.sent) return c.json({ error: 'Could not send the verification email. ' + (r.reason || '') }, 502);
    return c.json({ ok: true, sentTo: u.email });
  });

  // Verify by 6-digit code (in-app path).
  app.post('/api/account/verify-code', requireAuth(), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const code = String(body.code || '').trim();
    const u = await one(c.env.DB, 'SELECT id, emailVerifyCode, emailVerifyExpires FROM User WHERE id = ?', [c.get('user').id]);
    if (!u?.emailVerifyCode) return c.json({ error: 'Request a verification email first.' }, 400);
    if (!notExpired(u.emailVerifyExpires)) return c.json({ error: 'Code expired — request a new one.' }, 400);
    if (code !== String(u.emailVerifyCode)) return c.json({ error: 'Incorrect code.' }, 400);
    await run(c.env.DB, 'UPDATE User SET emailVerified = 1, emailVerifyCode = NULL, emailVerifyToken = NULL, emailVerifyExpires = NULL WHERE id = ?', [u.id]);
    return c.json({ ok: true, verified: true });
  });

  // Verify by one-click link token (public — no auth; token is the proof).
  // Returns a small HTML page and (optionally) redirects back into the app.
  app.get('/api/account/verify', async (c) => {
    const token = c.req.query('token');
    let ok = false;
    if (token) {
      const u = await one(c.env.DB, 'SELECT id, emailVerifyExpires FROM User WHERE emailVerifyToken = ?', [token]);
      if (u && notExpired(u.emailVerifyExpires)) {
        await run(c.env.DB, 'UPDATE User SET emailVerified = 1, emailVerifyCode = NULL, emailVerifyToken = NULL, emailVerifyExpires = NULL WHERE id = ?', [u.id]);
        ok = true;
      }
    }
    const msg = ok ? 'Your email is verified. You can now subscribe to FLAME reports.'
                   : 'This verification link is invalid or has expired. Please request a new one in the app.';
    const title = ok ? 'Email verified ✓' : 'Verification failed';
    return c.html(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
      <div style="font-family:Arial;max-width:520px;margin:60px auto;padding:28px;border:1px solid #eee;border-radius:14px;text-align:center">
        <div style="font-size:22px;font-weight:bold;color:#1F2D3D">FLAME</div>
        <h2 style="color:${ok ? '#1a7f4b' : '#c23'}">${title}</h2>
        <p style="color:#444;line-height:1.6">${msg}</p>
        <p><a href="${appUrl(c.env)}/admin?tab=subs" style="background:#E8622C;color:#fff;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Go to Subscriptions</a></p>
      </div>`);
  });
}

export { isPlaceholder };
