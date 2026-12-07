// Weekly email sender, driven by the Worker's scheduled (cron) handler.
// Builds a digest per active subscription and sends via Brevo (email.js).
// Kept lightweight: news digest, birthdays list, and a link to the full
// in-app report for school/country subscriptions (the report engine stays in
// reports.js; emails link to it rather than recomputing heavy aggregates).
import { all, one } from './db.js';
import { sendEmail, emailEnabled } from './email.js';

const appUrl = (env) => env.APP_URL || 'https://flame-platform-ppu3.vercel.app';
const wrap = (title, body, unsubUrl) => `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;border:1px solid #eee;border-radius:12px;overflow:hidden">
    <div style="background:#1F2D3D;color:#fff;padding:16px 24px;font-size:20px;font-weight:bold">FLAME</div>
    <div style="padding:24px;color:#222;line-height:1.6"><h2 style="margin:0 0 12px;color:#1F2D3D">${title}</h2>${body}</div>
    <div style="padding:14px 24px;background:#faf7f2;color:#888;font-size:12px">
      FLAME Platform · weekly update. <a href="${unsubUrl}" style="color:#888">Unsubscribe</a>
    </div>
  </div>`;

async function userEmail(env, userId) {
  const u = await one(env.DB, 'SELECT name, email, emailVerified, subscriptionsBlocked FROM User WHERE id = ?', [userId]);
  if (!u?.email || u.email.endsWith('@flame.local')) return null;
  // Only deliver to verified emails that aren't blocked by an admin.
  if (!u.emailVerified) return null;
  if (u.subscriptionsBlocked) return null;
  return { name: u.name, email: u.email };
}

// Build the HTML body for one subscription kind.
async function buildBody(env, sub) {
  const base = appUrl(env);
  if (sub.kind === 'news') {
    const since = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 19).replace('T', ' ');
    const news = await all(env.DB, 'SELECT id, title, postDate FROM NewsPost WHERE postDate >= ? ORDER BY postDate DESC LIMIT 15', [since]);
    if (!news.length) return null;
    const items = news.map((n) => `<li><a href="${base}/news/${n.id}" style="color:#E8622C">${n.title}</a> <span style="color:#999">${String(n.postDate).slice(0, 10)}</span></li>`).join('');
    return { subject: 'This week on FLAME — News', html: `<p>The week's published news:</p><ul>${items}</ul>` };
  }
  if (sub.kind === 'birthdays') {
    const now = new Date(); const m = now.getUTCMonth() + 1;
    const ppl = await all(env.DB, 'SELECT fullName, position, birthdate, dob FROM Person WHERE birthdate IS NOT NULL OR dob IS NOT NULL');
    const rows = ppl.map((p) => { const d = new Date(p.birthdate || p.dob); return { name: p.fullName, role: p.position || 'Person', day: d.getUTCDate(), month: d.getUTCMonth() + 1 }; })
      .filter((x) => x.month === m).sort((a, b) => a.day - b.day);
    if (!rows.length) return null;
    const items = rows.map((r) => `<li>${r.name} — ${r.role} (${r.day}/${r.month})</li>`).join('');
    return { subject: 'FLAME — Birthdays this month', html: `<p>Birthdays this month:</p><ul>${items}</ul>` };
  }
  if (sub.kind === 'school_report' && sub.targetId) {
    const s = await one(env.DB, 'SELECT name FROM School WHERE id = ?', [sub.targetId]);
    if (!s) return null;
    const link = `${base}/admin?tab=logs`;
    return { subject: `FLAME — Weekly school report: ${s.name}`, html: `<p>Your weekly report for <b>${s.name}</b> is ready.</p><p><a href="${link}" style="background:#E8622C;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Open the full report</a></p>` };
  }
  if (sub.kind === 'country_report' && sub.targetId) {
    const co = await one(env.DB, 'SELECT name FROM Country WHERE id = ?', [sub.targetId]);
    if (!co) return null;
    const link = `${base}/admin?tab=logs`;
    return { subject: `FLAME — Weekly country report: ${co.name}`, html: `<p>Your weekly country report for <b>${co.name}</b> is ready.</p><p><a href="${link}" style="background:#E8622C;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Open the full report</a></p>` };
  }
  return null;
}

// Run the weekly digest. `freq` lets the cron run weekly vs monthly batches.
export async function runWeeklyEmails(env, { freq = 'weekly' } = {}) {
  if (!emailEnabled(env)) return { sent: 0, reason: 'email_not_configured' };
  const subs = await all(env.DB, 'SELECT * FROM Subscription WHERE active = 1 AND frequency = ?', [freq]);
  let sent = 0;
  for (const sub of subs) {
    const to = await userEmail(env, sub.userId);
    if (!to) continue;
    const body = await buildBody(env, sub);
    if (!body) continue;
    const unsub = `${appUrl(env)}/api/unsubscribe?token=${sub.id}`;
    const r = await sendEmail(env, { to: to.email, subject: body.subject, html: wrap(body.subject, body.html, unsub), text: body.subject });
    if (r.sent) sent++;
  }
  return { sent, total: subs.length };
}
