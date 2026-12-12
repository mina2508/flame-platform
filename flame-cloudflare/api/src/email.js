// Email sending via Brevo (https://brevo.com) — free tier, works on Workers.
// Configured by two Worker secrets/vars:
//   BREVO_API_KEY  — your Brevo API key (starts with "xkeysib-")
//   EMAIL_FROM     — verified sender. Accepts either "FLAME <email@x>" or a
//                    bare "email@x". The address MUST be a verified sender in
//                    Brevo (Senders list), otherwise Brevo rejects the send.
// Back-compat: if BREVO_API_KEY is unset but the legacy RESEND_API_KEY is set,
// we fall back to Resend so nothing breaks during the switch.
// If neither is configured, sending is skipped and the caller falls back to
// showing the temp password on screen — so the app never breaks.

export function emailEnabled(env) {
  return !!(env.BREVO_API_KEY || env.RESEND_API_KEY);
}

// Parse "Name <email@x>" or "email@x" into { name, email }.
function parseFrom(raw) {
  const s = String(raw || '').trim();
  const m = /^(.*?)\s*<([^>]+)>$/.exec(s);
  if (m) return { name: m[1].replace(/^"|"$/g, '').trim() || 'FLAME', email: m[2].trim() };
  return { name: 'FLAME', email: s || 'flamefunction@gmail.com' };
}

// One outbound call with a timeout, retried once on 429 / 5xx / network error
// (after Retry-After or ~1 s). Email providers are slow or rate-limited at
// times; without a timeout one hung call held the whole request open.
async function postWithRetry(url, init, { timeoutMs = 10000, retries = 1 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const ra = Number(res.headers.get('retry-after'));
        await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000, 5000)));
        continue;
      }
      return res;
    } catch (e) {
      if (attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, 800 + Math.random() * 400));
    }
  }
}

export async function sendEmail(env, { to, subject, html, text }) {
  if (!to) return { sent: false, reason: 'no_recipient' };

  // Preferred: Brevo.
  if (env.BREVO_API_KEY) {
    const sender = parseFrom(env.EMAIL_FROM);
    try {
      const res = await postWithRetry('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', 'accept': 'application/json' },
        body: JSON.stringify({
          sender,
          to: [{ email: to }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
      });
      if (!res.ok) {
        let detail = ''; try { detail = JSON.stringify(await res.json()); } catch {}
        return { sent: false, reason: `brevo_http_${res.status}${detail ? ':' + detail : ''}` };
      }
      return { sent: true };
    } catch (e) {
      return { sent: false, reason: String(e) };
    }
  }

  // Legacy fallback: Resend.
  if (env.RESEND_API_KEY) {
    const from = env.EMAIL_FROM || 'FLAME <onboarding@resend.dev>';
    try {
      const res = await postWithRetry('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, html, text }),
      });
      if (!res.ok) return { sent: false, reason: `resend_http_${res.status}` };
      return { sent: true };
    } catch (e) {
      return { sent: false, reason: String(e) };
    }
  }

  return { sent: false, reason: 'not_configured' };
}

// ── Templates ──
const wrap = (title, body) => `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;border:1px solid #eee;border-radius:12px;overflow:hidden">
    <div style="background:#1F2D3D;color:#fff;padding:18px 24px;font-size:20px;font-weight:bold">FLAME</div>
    <div style="padding:24px;color:#222;line-height:1.6">
      <h2 style="margin:0 0 12px;color:#1F2D3D">${title}</h2>
      ${body}
    </div>
    <div style="padding:14px 24px;background:#faf7f2;color:#888;font-size:12px">FLAME Platform · This is an automated message.</div>
  </div>`;

export function welcomeEmail({ name, loginId, tempPassword, appUrl }) {
  const safeName = name || 'there';
  const body = `
    <p>Hello ${safeName},</p>
    <p>An account has been created for you on the FLAME platform.</p>
    <table style="margin:14px 0;border-collapse:collapse">
      <tr><td style="padding:4px 12px 4px 0;color:#888">Login</td><td style="font-weight:bold">${loginId}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#888">Temporary password</td><td style="font-weight:bold">${tempPassword}</td></tr>
    </table>
    <p>For your security, you will be asked to set a new password the first time you sign in.</p>
    ${appUrl ? `<p><a href="${appUrl}" style="background:#E8622C;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Sign in</a></p>` : ''}
  `;
  return { subject: 'Your FLAME account', html: wrap('Welcome to FLAME', body), text: `Hello ${safeName}, your FLAME login is ${loginId} and temporary password is ${tempPassword}. You'll set a new password on first sign-in.` };
}

export function resetEmail({ name, resetUrl }) {
  const body = `
    <p>Hello ${name || 'there'},</p>
    <p>We received a request to reset your FLAME password. Click below to choose a new one. This link expires in 1 hour.</p>
    <p><a href="${resetUrl}" style="background:#E8622C;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Reset password</a></p>
    <p style="color:#888;font-size:13px">If you didn't request this, you can ignore this email.</p>
  `;
  return { subject: 'Reset your FLAME password', html: wrap('Password reset', body), text: `Reset your FLAME password: ${resetUrl} (expires in 1 hour).` };
}
