import type { Env } from './lib';

const FROM_NAME = 'Vefur Flóru';

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

/** Einfalt HTML-snið fyrir póst úr kerfinu: haus með heiti Flóru og tenglar gerðir virkir */
function htmlFromText(text: string): string {
  const body = esc(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.55">${p.replace(/\n/g, '<br>')
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#0d7a77">$1</a>')}</p>`)
    .join('');
  return `<!doctype html><html lang="is"><body style="margin:0;background:#f5f8f7;font-family:Arial,Helvetica,sans-serif;color:#1c2422">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e3e8f2;border-radius:8px">
<tr><td style="background:#0d7a77;color:#ffffff;padding:16px 24px;font-weight:bold;font-size:16px;border-radius:8px 8px 0 0">Flóra garðyrkjustöð</td></tr>
<tr><td style="padding:24px;font-size:15px">${body}</td></tr>
</table>
<p style="font-size:12px;color:#5b6582;margin:14px 0 0">Þessi póstur var sendur sjálfvirkt af vef Flóru.</p>
</td></tr></table></body></html>`;
}

/**
 * Sendir tölvupóst úr kerfinu (boð, innskráningartenglar, tilkynningar).
 * Notar Postmark ef POSTMARK_SERVER_TOKEN er stillt, annars Resend (RESEND_API_KEY),
 * annars Cloudflare Email Service (binding "EMAIL").
 * Ef hvorugt er stillt skilar fallið false, og í þróun birtist tengillinn þá á skjánum.
 */
export async function sendMail(env: Env, to: string, subject: string, text: string, html?: string, opts: { noTrack?: boolean } = {}): Promise<boolean> {
  const r = await deliver(env, to, subject, text, html, opts);
  await logMail(env.DB, to, subject, 'kerfi', r);
  return r.ok;
}

type Delivery = { ok: boolean; provider: string; id?: string; error?: string };

/** Skráir póst í póstsöguna (mail_log): aðeins viðtakandi og efnislína. Villa í skráningu má aldrei stöðva sendinguna. */
export async function logMail(db: D1Database, to: string, subject: string, kind: string, r: Delivery) {
  try {
    await db.prepare('INSERT INTO mail_log (to_email, subject, kind, provider, message_id, status, error) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(to.trim().toLowerCase(), subject.slice(0, 300), kind, r.provider, r.id ?? null, r.ok ? 'sent' : r.provider ? 'failed' : 'not_sent', (r.error ?? '').slice(0, 500)).run();
  } catch (e) { console.error('Póstsaga: skráning mistókst', e); }
}

/** Stöðutilkynning (á sniði Postmark) uppfærir póstsöguna */
export async function logMailEvent(db: D1Database, e: Record<string, unknown>) {
  const mid = String(e.MessageID ?? '');
  if (!mid) return;
  const sql: Record<string, string> = {
    Delivery: "UPDATE mail_log SET status = CASE WHEN status = 'sent' THEN 'delivered' ELSE status END, delivered_at = COALESCE(delivered_at, datetime('now')) WHERE message_id = ?",
    Bounce: `UPDATE mail_log SET status = '${e.Type === 'Blocked' ? 'suppressed' : 'bounced'}', error = ? WHERE message_id = ?`,
    SpamComplaint: "UPDATE mail_log SET status = 'complained' WHERE message_id = ?",
    Open: "UPDATE mail_log SET opened_at = COALESCE(opened_at, datetime('now')), status = CASE WHEN status = 'sent' THEN 'delivered' ELSE status END WHERE message_id = ?",
    Click: "UPDATE mail_log SET clicked_at = COALESCE(clicked_at, datetime('now')), opened_at = COALESCE(opened_at, datetime('now')), status = CASE WHEN status = 'sent' THEN 'delivered' ELSE status END WHERE message_id = ?",
  };
  const q = sql[String(e.RecordType)];
  if (!q) return;
  try {
    const args = e.RecordType === 'Bounce' ? [`${e.Type ?? ''}: ${e.Description ?? ''}`.slice(0, 500), mid] : [mid];
    await db.prepare(q).bind(...args).run();
  } catch (err) { console.error('Póstsaga: uppfærsla mistókst', err); }
}

async function deliver(env: Env, to: string, subject: string, text: string, html: string | undefined, opts: { noTrack?: boolean }): Promise<Delivery> {
  const content = html ?? htmlFromText(text);
  // Innskráningar-, boðs- og lykilorðstenglar mega ekki fara um smellirakningu póstþjónustunnar:
  // þá liggur aðgangslykillinn hjá þriðja aðila og innskráning bregst ef rakningarlénið svarar ekki.
  // Resend rekur aðeins tengla í HTML, svo slíkur póstur er sendur sem hreinn texti.
  if (env.POSTMARK_SERVER_TOKEN && env.EMAIL_FROM) {
    try {
      const res = await fetch('https://api.postmarkapp.com/email', {
        signal: AbortSignal.timeout(10000),
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN },
        body: JSON.stringify({ From: `${FROM_NAME} <${env.EMAIL_FROM}>`, To: to, Subject: subject, TextBody: text, HtmlBody: content, MessageStream: env.POSTMARK_STREAM || 'outbound', ...(opts.noTrack ? { TrackLinks: 'None', TrackOpens: false } : {}) }),
      });
      if (!res.ok) {
        const err = await res.text();
        console.error('Póstsending (Postmark) mistókst', res.status, err);
        return { ok: false, provider: 'postmark', error: `${res.status}: ${err}` };
      }
      return { ok: true, provider: 'postmark', id: ((await res.json().catch(() => ({}))) as { MessageID?: string }).MessageID };
    } catch (e) {
      console.error('Póstsending (Postmark) mistókst', e);
      return { ok: false, provider: 'postmark', error: String(e) };
    }
  }
  if (env.RESEND_API_KEY && env.EMAIL_FROM) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        signal: AbortSignal.timeout(10000),
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: `${FROM_NAME} <${env.EMAIL_FROM}>`, to: [to], subject, text, ...(opts.noTrack ? {} : { html: content }) }),
      });
      if (!res.ok) {
        const err = await res.text();
        console.error('Póstsending (Resend) mistókst', res.status, err);
        return { ok: false, provider: 'resend', error: `${res.status}: ${err}` };
      }
      return { ok: true, provider: 'resend', id: ((await res.json().catch(() => ({}))) as { id?: string }).id };
    } catch (e) {
      console.error('Póstsending (Resend) mistókst', e);
      return { ok: false, provider: 'resend', error: String(e) };
    }
  }
  if (env.EMAIL && env.EMAIL_FROM) {
    try {
      await env.EMAIL.send({ to, from: { email: env.EMAIL_FROM, name: FROM_NAME }, subject, text, html: content });
      return { ok: true, provider: 'cloudflare' };
    } catch (e) {
      console.error('Póstsending mistókst', e);
      return { ok: false, provider: 'cloudflare', error: String(e) };
    }
  }
  // Í raunumhverfi fer texti pósts (tenglar, persónuupplýsingar) ekki í atvikaskrá
  console.log(env.DEV_LOGIN_LINKS === 'true' ? `[póstur ekki stilltur] Til: ${to} | ${subject}\n${text}` : `[póstur ekki stilltur] Til: ${to} | ${subject}`);
  return { ok: false, provider: '' };
}

/** Lætur stjórnendur vita þegar formaður sendir inn efni til samþykktar */
export async function notifyAdmins(env: Env, subject: string, text: string) {
  const { results } = await env.DB.prepare("SELECT email FROM users WHERE role = 'admin' AND active = 1").all<{ email: string }>();
  for (const r of results ?? []) await sendMail(env, r.email, subject, text);
}
