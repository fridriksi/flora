// Samskipti: val á viðtakendum, biðröð, sending í gegnum Resend eða Postmark og vinnsla á stöðutilkynningum (webhooks)
import { logMail } from './mail';
import { tagCampaignLinks } from './stats';
import { type Env, all, one, run, getSetting } from './lib';
import { type EmailContent, type FooterInfo, parseContent, legacyContent, emptyContent, renderEmail, contentText } from './email-blocks';

export type Audience = {
  all?: boolean;           // allir tengiliðir (innan einingar sendanda ef félag sendir)
  clubs?: number[];        // tengiliðir þessara félaga
  kinds?: string[];        // hlutverk (tengiliður getur haft mörg): formadur, stjorn, thjalfari, idkandi, forradamadur, felagi, annad
  areas?: string[];        // sveitarfélag félags
  sports?: string[];       // íþróttagrein félags
  notOpened?: number;      // aðeins þeir sem fengu útsendingu X en opnuðu ekki
  newDays?: number;        // aðeins tengiliðir skráðir síðustu N daga
};

export type Campaign = {
  id: number; type: string; status: string; is_template: number; internal_name: string; notes: string; description: string;
  sender_club_id: number | null; subject: string; header_image: string; body_html: string; content_json?: string | null; reply_to: string; track_clicks: number;
  audience: string; test_sent_at: string | null; scheduled_at: string | null; sent_at: string | null;
  recipient_count: number; sendable_count: number; parent_id: number | null; created_by: number | null; owner_id: number | null;
  approved_by: number | null; created_at: string; updated_at: string; deleted_at: string | null;
};

export const KINDS: Record<string, string> = {
  felagi: 'Viðskiptavinur', fyrirtaeki: 'Fyrirtæki', samstarf: 'Samstarfsaðili', starfsmadur: 'Starfsmaður', postlisti: 'Á póstlista', annad: 'Annað',
};

export const STATUS: Record<string, string> = {
  drog: 'Drög', bidur_samthykktar: 'Bíður samþykktar', timasett: 'Tímasett', i_sendingu: 'Í sendingu', sent: 'Sent', rusl: 'Rusl',
};

/** Fastar ástæður fyrir því að viðtakandi fékk ekki póst. Hrátt villuboð er aldrei notað til flokkunar. */
export const REASONS: Record<string, string> = {
  ekkert_netfang: 'Ekkert netfang',
  ogilt_netfang: 'Ógilt netfang',
  afthakkad: 'Hefur afþakkað',
  ovirkt: 'Óvirkt netfang (skopp eða ruslpóstskvörtun)',
  villa: 'Óþekkt villa',
};

/** Útsendingar yfir þessum fjölda frá deild fara í samþykkt hjá aðalstjórn */
export const APPROVAL_LIMIT = 150;

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function parseAudience(s: string | null | undefined): Audience {
  try { return JSON.parse(s || '{}') as Audience; } catch { return {}; }
}

export function audienceEmpty(a: Audience): boolean {
  return !a.all && !a.clubs?.length && !a.kinds?.length && !a.areas?.length && !a.sports?.length && !a.notOpened;
}

type Person = { contact_id: number; name: string; email: string; unsubscribed_at: string | null; suppressed: string | null };

/** Tengiliðir sem passa við hópinn. senderClub takmarkar við eigin deild þegar deild sendir. */
export async function resolveAudience(db: D1Database, a: Audience, senderClub: number | null): Promise<Person[]> {
  if (audienceEmpty(a)) return [];
  const where: string[] = [];
  const p: unknown[] = [];
  if (senderClub) { where.push('c.club_id = ?'); p.push(senderClub); }
  if (!a.all && a.clubs?.length) { where.push(`c.club_id IN (${a.clubs.map(() => '?').join(',')})`); p.push(...a.clubs); }
  if (a.kinds?.length) { where.push(`(${a.kinds.map(() => 'c.roles LIKE ?').join(' OR ')})`); p.push(...a.kinds.map((k) => `%,${k},%`)); }
  if (a.areas?.length) { where.push(`(${a.areas.map(() => "(', ' || cl.area || ', ') LIKE ?").join(' OR ')})`); p.push(...a.areas.map((x) => `%, ${x}, %`)); }
  if (a.sports?.length) { where.push(`(${a.sports.map(() => "(', ' || cl.sports || ', ') LIKE ?").join(' OR ')})`); p.push(...a.sports.map((x) => `%, ${x}, %`)); }
  if (a.newDays) { where.push("c.created_at >= datetime('now', ?)"); p.push(`-${Math.max(1, a.newDays)} days`); }
  if (a.notOpened) {
    where.push("lower(c.email) IN (SELECT lower(email) FROM campaign_recipients WHERE campaign_id = ? AND status IN ('sent', 'delivered') AND opened_at IS NULL)");
    p.push(a.notOpened);
  }
  const rows = await all<Person>(db,
    `SELECT c.id AS contact_id, c.name, c.email, c.unsubscribed_at, s.reason AS suppressed
     FROM contacts c LEFT JOIN clubs cl ON cl.id = c.club_id LEFT JOIN suppressions s ON s.email = c.email
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.name`, ...p);
  // Sami einstaklingur getur verið skráður í fleiri en eitt félag: einn póstur á hvert netfang
  const seen = new Set<string>();
  return rows.filter((r) => {
    const key = r.email.trim().toLowerCase() || `#${r.contact_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Hvort hægt sé að senda á tengilið, og annars hvers vegna ekki (staðlaður kóði) */
export function skipReason(p: Person): string {
  if (!p.email.trim()) return 'ekkert_netfang';
  if (!EMAIL_RE.test(p.email.trim())) return 'ogilt_netfang';
  if (p.unsubscribed_at) return 'afthakkad';
  if (p.suppressed) return 'ovirkt';
  return '';
}

export async function audienceCounts(db: D1Database, a: Audience, senderClub: number | null) {
  const people = await resolveAudience(db, a, senderClub);
  return { total: people.length, sendable: people.filter((x) => !skipReason(x)).length };
}

// ---------- Afskráning: undirritað tákn, engin innskráning ----------

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Lykill afskráningartengla: aðeins UNSUBSCRIBE_SECRET. Fastur lykill er bara notaður í prófunarumhverfi. */
function unsubscribeSecret(env: Env): string | null {
  return env.UNSUBSCRIBE_SECRET || (env.DEV_LOGIN_LINKS === 'true' ? 'flora-afskraning-prof' : null);
}

/** Má senda fjöldapóst? Póstþjónusta þarf að vera tengd og lykill afskráningartengla settur. */
export function campaignBlocker(env: Env): string | null {
  if (!mailReady(env)) return 'Póstþjónusta er ekki tengd. Ekki er hægt að senda.';
  if (!unsubscribeSecret(env)) return 'Lykil afskráningartengla (UNSUBSCRIBE_SECRET) vantar á vefinn. Ekki er hægt að senda fjöldapóst fyrr en hann er settur.';
  return null;
}

async function hmac(env: Env, msg: string): Promise<string> {
  const secret = unsubscribeSecret(env);
  if (!secret) throw new Error('UNSUBSCRIBE_SECRET vantar');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg))).slice(0, 22);
}

export async function unsubscribeToken(env: Env, email: string, campaignId: number): Promise<string> {
  const payload = b64url(new TextEncoder().encode(`${email.toLowerCase()}|${campaignId}`));
  return `${payload}.${await hmac(env, payload)}`;
}

export async function readUnsubscribeToken(env: Env, token: string): Promise<{ email: string; campaignId: number } | null> {
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !unsubscribeSecret(env) || sig !== await hmac(env, payload)) return null;
  try {
    const raw = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const text = new TextDecoder().decode(Uint8Array.from(raw, (ch) => ch.charCodeAt(0)));
    const [email, id] = text.split('|');
    return email ? { email, campaignId: Number(id) || 0 } : null;
  } catch { return null; }
}

// ---------- Póstlisti á forsíðu (staðfest skráning) ----------
/** Bætir netfangi á póstlista aðalstjórnar (Tengiliðir, hlutverk „Á póstlista“).
 *  Afskráning gildir fyrir allan fjölpóst Flóru (sjá unsubscribe), svo ef netfangið var afskráð er hún felld
 *  niður við nýja skráningu. Hægt er að afskrá sig aftur með tenglinum neðst í hverjum pósti. */
export async function subscribeNewsletter(db: D1Database, email: string, name: string): Promise<'nytt' | 'uppfaert'> {
  const ex = await one<{ id: number; roles: string }>(db, 'SELECT id, roles FROM contacts WHERE email = ? AND club_id IS NULL', email);
  let result: 'nytt' | 'uppfaert' = 'nytt';
  if (ex) {
    const roles = ex.roles.includes(',postlisti,') ? ex.roles : (ex.roles || ',') + 'postlisti,';
    await run(db, "UPDATE contacts SET roles = ?, name = CASE WHEN name = '' THEN ? ELSE name END, updated_at = datetime('now') WHERE id = ?", roles, name, ex.id);
    result = 'uppfaert';
  } else {
    await run(db, "INSERT INTO contacts (name, email, club_id, kind, roles, source) VALUES (?, ?, NULL, 'postlisti', ',postlisti,', 'vefur')", name, email);
  }
  await run(db, "UPDATE contacts SET unsubscribed_at = NULL WHERE email = ? AND unsubscribed_at IS NOT NULL", email);
  await run(db, 'DELETE FROM unsubscribes WHERE email = ?', email);
  return result;
}

export async function unsubscribe(db: D1Database, email: string, campaignId: number) {
  const already = await one<{ n: number }>(db, 'SELECT count(*) AS n FROM contacts WHERE email = ? AND unsubscribed_at IS NULL', email);
  await run(db, "UPDATE contacts SET unsubscribed_at = datetime('now') WHERE email = ? AND unsubscribed_at IS NULL", email);
  if (already?.n) await run(db, 'INSERT INTO unsubscribes (email, campaign_id) VALUES (?, ?)', email, campaignId || null);
}

// ---------- Efni póstsins ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

export async function senderName(db: D1Database, clubId: number | null): Promise<string> {
  if (!clubId) return 'Flóra';
  return (await one<{ name: string }>(db, 'SELECT name FROM clubs WHERE id = ?', clubId))?.name ?? 'Flóra';
}

/** HTML póstsins: hausmynd, meginmál og fastur fótur með afskráningartengli */
/** Efni útsendingar sem kubbar (eldri póstar án kubba eru færðir yfir í kubba) */
export function campaignContent(c: Campaign, unit: string): EmailContent {
  const parsed = parseContent(c.content_json);
  if (parsed) return parsed;
  // Nýr póstur án efnis byrjar á vali sniðmáts
  if (!c.header_image && !c.body_html.replace(/<[^>]*>|&nbsp;|\s/g, '')) return emptyContent();
  return legacyContent(c.header_image, c.body_html, unit);
}

/** Hlutverk tengiliðs úr reitnum roles (',formadur,idkandi,') */
export const rolesOf = (roles: string | null | undefined) => String(roles ?? '').split(',').filter((k) => k);
/** Hlutverk sem texti, t.d. „Viðskiptavinur, Fyrirtæki“ */
export const rolesText = (roles: string | null | undefined) => rolesOf(roles).map((k) => KINDS[k] ?? k).join(', ');
/** Listi hlutverka á geymslusniði */
export const rolesValue = (keys: string[]) => keys.length ? ',' + [...new Set(keys)].join(',') + ',' : '';

/** „Flóru“: heiti póstlistans í fæti */
const listName = (unit: string) => unit === 'Flóra' || unit === 'Hamar' ? 'Flóru' : `${unit} Flóru`;

/** Fótur póstsins: upplýsingar og samfélagsmiðlar sendanda (Flóru) */
export async function footerInfo(env: Env, clubId: number | null, unit: string, unsubUrl: string): Promise<FooterInfo> {
  const site = env.SITE_URL.replace(/\/$/, '');
  const reason = `Þú færð þennan póst því þú ert skráð/ur á póstlista ${listName(unit)}.`;
  if (clubId) {
    const cl = await one<{ name: string; email: string; phone: string; website: string; facebook: string; instagram: string; tiktok: string; youtube: string }>(env.DB,
      'SELECT name, email, phone, website, facebook, instagram, tiktok, youtube FROM clubs WHERE id = ?', clubId);
    if (cl) return { name: cl.name, contact: [cl.phone, cl.email], reason, unsubUrl,
      social: { facebook: cl.facebook, instagram: cl.instagram, tiktok: cl.tiktok, youtube: cl.youtube, web: cl.website } };
  }
  const set = (k: string, d = '') => getSetting(env.DB, k, d);
  return {
    name: 'Flóra garðyrkjustöð',
    contact: [await set('contact_address', 'Heiðmörk 38, 810 Hveragerði'), await set('contact_phone', ''), await set('contact_email', 'flora@floragardyrkjustod.is')],
    social: { facebook: await set('social_facebook'), instagram: await set('social_instagram'), tiktok: await set('social_tiktok'), youtube: await set('social_youtube'), web: site },
    reason, unsubUrl,
  };
}

export async function emailHtml(env: Env, c: Campaign, unit: string, unsubUrl: string): Promise<string> {
  const site = env.SITE_URL.replace(/\/$/, '');
  return renderEmail(campaignContent(c, unit), { site, subject: c.subject, footer: await footerInfo(env, c.sender_club_id, unit, unsubUrl) });
}

export function htmlToText(html: string): string {
  return html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)')
    .replace(/<\/(p|h[1-6]|li|div)>/gi, '\n\n').replace(/<br\s*\/?>/gi, '\n').replace(/<li>/gi, '• ')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- Sending ----------

export function mailReady(env: Env): 'postmark' | 'resend' | 'dev' | null {
  if (env.POSTMARK_SERVER_TOKEN && env.EMAIL_FROM) return 'postmark';
  if (env.RESEND_API_KEY && env.EMAIL_FROM) return 'resend';
  if (env.DEV_LOGIN_LINKS === 'true') return 'dev';
  return null;
}

type PostmarkMessage = Record<string, unknown>;
type PostmarkResult = { ErrorCode: number; Message: string; MessageID?: string; To?: string };

async function postmarkBatch(env: Env, messages: PostmarkMessage[]): Promise<PostmarkResult[]> {
  const res = await fetch('https://api.postmarkapp.com/email/batch', {
    signal: AbortSignal.timeout(30000),
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN! },
    body: JSON.stringify(messages),
  });
  if (!res.ok) throw new Error(`Postmark ${res.status}: ${await res.text()}`);
  return res.json();
}

/**
 * Resend: allt að 100 póstar í beiðni. „Permissive“: gildir póstar fara þótt einn sé ógildur,
 * og svarið segir hvaða númer mistókust. Svarið er þýtt yfir á sama form og frá Postmark.
 * Idempotency-Key kemur í veg fyrir tvísendingu ef sama lota er reynd aftur.
 */
async function resendBatch(env: Env, messages: PostmarkMessage[], key: string): Promise<PostmarkResult[]> {
  const out: PostmarkResult[] = [];
  for (let i = 0; i < messages.length; i += 100) {
    if (i) await new Promise((r) => setTimeout(r, 600)); // Resend leyfir 2 beiðnir á sekúndu
    const chunk = messages.slice(i, i + 100);
    const res = await fetch('https://api.resend.com/emails/batch', {
      signal: AbortSignal.timeout(30000),
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'x-batch-validation': 'permissive', 'Idempotency-Key': `${key}-${i}` },
      body: JSON.stringify(chunk.map(toResend)),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
    const body = await res.json() as { data?: { id: string }[]; errors?: { index: number; message: string }[] };
    const failed = new Map((body.errors ?? []).map((e) => [e.index, e.message]));
    const ids = [...(body.data ?? [])];
    chunk.forEach((m, j) => {
      const err = failed.get(j);
      out.push(err ? { ErrorCode: /email|address|to/i.test(err) ? 300 : -1, Message: err, To: String(m.To) }
        : { ErrorCode: 0, Message: 'OK', MessageID: ids.shift()?.id, To: String(m.To) });
    });
  }
  return out;
}

/** Sama póstskeyti á sniði Resend */
function toResend(m: PostmarkMessage) {
  const meta = (m.Metadata ?? {}) as Record<string, string>;
  return {
    from: m.From, to: [m.To], subject: m.Subject, html: m.HtmlBody, text: m.TextBody,
    ...(m.ReplyTo ? { reply_to: m.ReplyTo } : {}),
    headers: Object.fromEntries(((m.Headers ?? []) as { Name: string; Value: string }[]).map((h) => [h.Name, h.Value])),
    tags: Object.entries(meta).filter(([, v]) => v).map(([name, value]) => ({ name, value: String(value).replace(/[^\w-]/g, '_') })),
  };
}

const sendBatch = (env: Env, messages: PostmarkMessage[], key: string) =>
  mailReady(env) === 'resend' ? resendBatch(env, messages, key) : postmarkBatch(env, messages);

/** Villukóðar Postmark → staðlaðar ástæður */
function reasonFromPostmark(code: number): string {
  if (code === 406) return 'ovirkt';      // Inactive recipient (skopp eða kvörtun áður)
  if (code === 300) return 'ogilt_netfang';
  return 'villa';
}

async function buildMessage(env: Env, c: Campaign, unit: string, to: { name: string; email: string }, opts: { test?: boolean; recipientId?: number } = {}): Promise<PostmarkMessage> {
  const token = await unsubscribeToken(env, to.email, opts.test ? 0 : c.id);
  const unsubUrl = `${env.SITE_URL.replace(/\/$/, '')}/afskra?t=${token}`;
  const html0 = await emailHtml(env, c, unit, unsubUrl);
  // Tenglar á vefinn merktir útsendingunni svo smellir sjáist í Umferð (ekki í prufupóstum)
  const html = opts.test ? html0 : tagCampaignLinks(html0, env.SITE_URL, c.id);
  const footer = `\n\n—\nÞú færð þennan póst því þú ert skráð/ur á póstlista ${listName(unit)}.\nAfskrá af póstlista: ${unsubUrl}`;
  return {
    From: `${unit} <${env.EMAIL_FROM}>`,
    To: to.name ? `"${to.name.replace(/"/g, '')}" <${to.email}>` : to.email,
    Subject: (opts.test ? '[Prufa] ' : '') + c.subject,
    HtmlBody: html,
    TextBody: contentText(campaignContent(c, unit), env.SITE_URL.replace(/\/$/, '')) + footer,
    ReplyTo: c.reply_to || undefined,
    MessageStream: opts.test ? (env.POSTMARK_STREAM || 'outbound') : (env.POSTMARK_BROADCAST_STREAM || 'broadcast'),
    TrackOpens: !opts.test,
    TrackLinks: !opts.test && c.track_clicks ? 'HtmlAndText' : 'None',
    Headers: [
      { Name: 'List-Unsubscribe', Value: `<${unsubUrl}>` },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ],
    Metadata: opts.test ? { prufa: '1' } : { campaign: String(c.id), recipient: String(opts.recipientId ?? '') },
  };
}

/** Prufupóstur á allt að 5 netföng */
export async function sendTest(env: Env, c: Campaign, emails: string[]): Promise<{ ok: number; errors: string[] }> {
  const mode = mailReady(env);
  const blocked = campaignBlocker(env);
  if (!mode || blocked) return { ok: 0, errors: [blocked || 'Póstþjónusta er ekki tengd.'] };
  const unit = await senderName(env.DB, c.sender_club_id);
  const valid = emails.map((e) => e.trim()).filter((e) => EMAIL_RE.test(e)).slice(0, 5);
  if (mode === 'dev') return { ok: valid.length, errors: [] };
  const results = await sendBatch(env, await Promise.all(valid.map((email) => buildMessage(env, c, unit, { name: '', email }, { test: true }))), `prufa-${c.id}-${Date.now()}`);
  for (const [i, r] of results.entries()) await logMail(env.DB, valid[i], `[Prufa] ${c.subject}`, 'prufa', { ok: r.ErrorCode === 0, provider: mode, id: r.MessageID, error: r.ErrorCode ? r.Message : '' });
  return { ok: results.filter((r) => r.ErrorCode === 0).length, errors: results.filter((r) => r.ErrorCode !== 0).map((r) => `${r.To}: ${r.Message}`) };
}

/** Býr til viðtakendalista útsendingar og setur hana í sendingu */
export async function queueCampaign(env: Env, id: number) {
  const c = await one<Campaign>(env.DB, 'SELECT * FROM campaigns WHERE id = ?', id);
  if (!c) return;
  const existing = await one<{ n: number }>(env.DB, 'SELECT count(*) AS n FROM campaign_recipients WHERE campaign_id = ?', id);
  if (!existing?.n) {
    const people = await resolveAudience(env.DB, parseAudience(c.audience), c.sender_club_id);
    const stmts = people.map((p) => {
      const reason = skipReason(p);
      // OR IGNORE + einkvæmur lykill (útsending, netfang): tvær samtímis keyrslur bæta engum við tvisvar
      return env.DB.prepare('INSERT OR IGNORE INTO campaign_recipients (campaign_id, contact_id, name, email, status, reason) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, p.contact_id, p.name, p.email.trim(), reason ? 'skipped' : 'queued', reason);
    });
    for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
    await run(env.DB, 'UPDATE campaigns SET recipient_count = ?, sendable_count = ? WHERE id = ?',
      people.length, people.filter((p) => !skipReason(p)).length, id);
  }
  await run(env.DB, "UPDATE campaigns SET status = 'i_sendingu', updated_at = datetime('now') WHERE id = ?", id);
}

/** Sendir næstu lotu úr biðröð (500 í Postmark-beiðni, 100 í Resend). Kallað strax og á mínútu fresti (cron). */
export async function processQueue(env: Env, maxBatches = 4) {
  const mode = mailReady(env);
  if (!mode || campaignBlocker(env)) return;
  // Tímasettar útsendingar sem komið er að (viðtakendur fara aðeins einu sinni í biðröð, sjá queueCampaign)
  const due = await all<{ id: number }>(env.DB, "SELECT id FROM campaigns WHERE status = 'timasett' AND scheduled_at <= datetime('now') AND deleted_at IS NULL");
  for (const d of due) await queueCampaign(env, d.id);
  // Lota sem var tekin frá en kláraðist ekki (keyrslan stöðvaðist í miðri sendingu), eldri en 15 mínútna:
  // Resend: sett aftur í biðröð; Idempotency-Key kemur í veg fyrir að póstar sem fóru fari aftur.
  // Postmark hefur enga slíka vörn: merkt mistókst svo enginn fái póstinn tvisvar; starfsmenn sjá það í útsendingunni.
  if (mode === 'resend' || mode === 'dev') await run(env.DB, "UPDATE campaign_recipients SET claim = NULL, claimed_at = NULL WHERE status = 'queued' AND claim IS NOT NULL AND claimed_at < datetime('now', '-15 minutes')");
  else await run(env.DB, "UPDATE campaign_recipients SET status = 'failed', reason = 'villa', raw_error = 'Sending rofnaði; óvíst hvort pósturinn fór' WHERE status = 'queued' AND claim IS NOT NULL AND claimed_at < datetime('now', '-15 minutes')");
  for (let b = 0; b < maxBatches; b++) {
    const c = await one<Campaign>(env.DB, "SELECT * FROM campaigns WHERE status = 'i_sendingu' AND deleted_at IS NULL ORDER BY updated_at LIMIT 1");
    if (!c) return;
    // Afskráning og óvirk netföng eru athuguð aftur við sendingu, ekki aðeins þegar listinn varð til
    await run(env.DB, `UPDATE campaign_recipients SET status = 'skipped', reason = 'afthakkad' WHERE campaign_id = ? AND status = 'queued' AND claim IS NULL
      AND (lower(email) IN (SELECT lower(email) FROM unsubscribes) OR lower(email) IN (SELECT lower(email) FROM contacts WHERE unsubscribed_at IS NOT NULL))`, c.id);
    await run(env.DB, `UPDATE campaign_recipients SET status = 'skipped', reason = 'ovirkt' WHERE campaign_id = ? AND status = 'queued' AND claim IS NULL
      AND lower(email) IN (SELECT lower(email) FROM suppressions)`, c.id);
    // Taka lotuna frá í einni aðgerð: tvær keyrslur á sama tíma fá aldrei sömu viðtakendur
    const claim = crypto.randomUUID();
    const batch = (await all<{ id: number; name: string; email: string }>(env.DB,
      `UPDATE campaign_recipients SET claim = ?, claimed_at = datetime('now') WHERE id IN (
         SELECT id FROM campaign_recipients WHERE campaign_id = ? AND status = 'queued' AND claim IS NULL ORDER BY id LIMIT ?)
       AND claim IS NULL RETURNING id, name, email`, claim, c.id, mode === 'resend' ? 100 : 500)).sort((x, y) => x.id - y.id);
    if (!batch.length) {
      // Önnur keyrsla er enn að senda síðustu lotuna: útsendingin klárast þegar hún lýkur
      const pending = await one<{ n: number }>(env.DB, "SELECT count(*) AS n FROM campaign_recipients WHERE campaign_id = ? AND status = 'queued'", c.id);
      if (pending?.n) return;
      await run(env.DB, "UPDATE campaigns SET status = 'sent', sent_at = COALESCE(sent_at, datetime('now')), updated_at = datetime('now') WHERE id = ?", c.id);
      continue;
    }
    const unit = await senderName(env.DB, c.sender_club_id);
    const stmts: D1PreparedStatement[] = [];
    if (mode === 'dev') {
      // Þróun: enginn póstur fer út, en allt er merkt afhent svo hægt sé að prófa viðmótið
      for (const r of batch) stmts.push(env.DB.prepare("UPDATE campaign_recipients SET status = 'delivered', message_id = ?, sent_at = datetime('now'), delivered_at = datetime('now') WHERE id = ?").bind(`dev-${r.id}`, r.id));
    } else {
      let results: PostmarkResult[];
      try {
        results = await sendBatch(env, await Promise.all(batch.map((r) => buildMessage(env, c, unit, r, { recipientId: r.id }))), `utsending-${c.id}-${batch[0].id}`);
      } catch (e) {
        console.error('Póstlota mistókst', e);
        // Þjónustan hafnaði beiðninni (villukóði) eða Resend (Idempotency-Key): lotunni sleppt og reynt aftur í næstu keyrslu.
        // Annars (t.d. samband rofnaði við Postmark) er óvíst hvort póstarnir fóru: lotan er áfram frátekin og tekin fyrir eftir 15 mínútur.
        // Eftir þrjár hafnanir er lotan merkt mistókst með villuboðunum, og útsendingin fer aftast svo aðrar komist að.
        if (mode === 'resend' || /^Postmark \d+:/.test(String((e as Error)?.message ?? ''))) {
          const msg = String((e as Error)?.message ?? 'Óþekkt villa').slice(0, 500);
          await env.DB.batch([
            env.DB.prepare("UPDATE campaign_recipients SET status = 'failed', reason = 'villa', raw_error = ?, claim = NULL, claimed_at = NULL WHERE claim = ? AND attempts >= 2").bind(msg, claim),
            env.DB.prepare('UPDATE campaign_recipients SET attempts = attempts + 1, claim = NULL, claimed_at = NULL WHERE claim = ?').bind(claim),
            env.DB.prepare("UPDATE campaigns SET updated_at = datetime('now') WHERE id = ?").bind(c.id),
          ]);
        }
        return;
      }
      batch.forEach((r, i) => {
        const res = results[i];
        if (res && res.ErrorCode === 0) stmts.push(env.DB.prepare("UPDATE campaign_recipients SET status = 'sent', message_id = ?, sent_at = datetime('now') WHERE id = ?").bind(res.MessageID ?? null, r.id));
        else stmts.push(env.DB.prepare("UPDATE campaign_recipients SET status = 'failed', reason = ?, raw_error = ? WHERE id = ?").bind(reasonFromPostmark(res?.ErrorCode ?? -1), res?.Message ?? 'Ekkert svar', r.id));
      });
    }
    for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  }
}

/** Stöðutilkynningar frá Resend (email.delivered, email.bounced …) þýddar yfir á snið Postmark */
export function fromResendEvent(e: { type?: string; data?: Record<string, any> }): Record<string, unknown> | null {
  const d = e.data ?? {};
  const base = { MessageID: String(d.email_id ?? ''), Email: Array.isArray(d.to) ? d.to[0] : d.to };
  switch (e.type) {
    case 'email.delivered': return { ...base, RecordType: 'Delivery' };
    case 'email.bounced': return { ...base, RecordType: 'Bounce', Type: d.bounce?.type === 'Permanent' ? 'HardBounce' : 'SoftBounce', Description: d.bounce?.message ?? '' };
    case 'email.failed': return { ...base, RecordType: 'Bounce', Type: 'SoftBounce', Description: d.failed?.reason ?? 'Sending mistókst' };
    case 'email.suppressed': return { ...base, RecordType: 'Bounce', Type: 'Blocked', Description: 'Netfangið er á bannlista Resend' };
    case 'email.complained': return { ...base, RecordType: 'SpamComplaint' };
    case 'email.opened': return { ...base, RecordType: 'Open' };
    case 'email.clicked': return { ...base, RecordType: 'Click', OriginalLink: d.click?.link ?? '' };
    default: return null;
  }
}

/** Undirskrift Resend (Svix): HMAC-SHA256 af „id.tími.efni“ með lykli úr RESEND_WEBHOOK_SECRET (whsec_…) */
export async function verifyResend(secret: string, id: string, ts: string, body: string, sigHeader: string): Promise<boolean> {
  if (!id || !ts || !sigHeader || Math.abs(Date.now() / 1000 - Number(ts)) > 600) return false;
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  const expected = btoa(String.fromCharCode(...mac));
  return sigHeader.split(' ').some((p) => p.split(',')[1] === expected);
}

/** Stöðutilkynningar frá Postmark: afhent, skopp, opnað, smellt, kvörtun, afskráning */
export async function handleWebhook(env: Env, e: Record<string, any>) {
  const db = env.DB;
  const mid = String(e.MessageID ?? '');
  switch (e.RecordType) {
    case 'Delivery':
      await run(db, "UPDATE campaign_recipients SET status = 'delivered', delivered_at = COALESCE(delivered_at, datetime('now')) WHERE message_id = ? AND status IN ('sent', 'delivered')", mid);
      break;
    case 'Bounce': {
      const hard = ['HardBounce', 'BadEmailAddress', 'ManuallyDeactivated', 'SpamNotification', 'Blocked'].includes(String(e.Type));
      await run(db, "UPDATE campaign_recipients SET status = 'failed', reason = ?, raw_error = ? WHERE message_id = ?",
        hard ? 'ovirkt' : 'villa', `${e.Type ?? ''}: ${e.Description ?? ''}`.slice(0, 500), mid);
      if (hard && e.Email) await run(db, "INSERT OR IGNORE INTO suppressions (email, reason) VALUES (?, 'hard_bounce')", String(e.Email));
      break;
    }
    case 'SpamComplaint':
      await run(db, "UPDATE campaign_recipients SET status = 'failed', reason = 'ovirkt', raw_error = 'Ruslpóstskvörtun' WHERE message_id = ?", mid);
      if (e.Email) await run(db, "INSERT OR IGNORE INTO suppressions (email, reason) VALUES (?, 'complaint')", String(e.Email));
      break;
    case 'Open':
      await run(db, "UPDATE campaign_recipients SET opened_at = COALESCE(opened_at, datetime('now')), status = CASE WHEN status = 'sent' THEN 'delivered' ELSE status END WHERE message_id = ?", mid);
      break;
    case 'Click': {
      const r = await one<{ id: number; campaign_id: number }>(db, 'SELECT id, campaign_id FROM campaign_recipients WHERE message_id = ?', mid);
      if (r) {
        await run(db, 'INSERT INTO campaign_clicks (campaign_id, recipient_id, url) VALUES (?, ?, ?)', r.campaign_id, r.id, String(e.OriginalLink ?? ''));
        await run(db, "UPDATE campaign_recipients SET clicked_at = COALESCE(clicked_at, datetime('now')), opened_at = COALESCE(opened_at, datetime('now')) WHERE id = ?", r.id);
      }
      break;
    }
    case 'SubscriptionChange':
      if (e.SuppressSending && e.Recipient) {
        const r = await one<{ campaign_id: number }>(db, 'SELECT campaign_id FROM campaign_recipients WHERE message_id = ?', mid);
        await unsubscribe(db, String(e.Recipient), r?.campaign_id ?? 0);
      }
      break;
  }
}
