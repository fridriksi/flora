// Umferð um vefinn, talin á þjóninum án vafrakaka og án þess að geyma IP-tölur.
// Hver opin síða (HTML, svar 200) bætir einum við flettingar dagsins. Gestur dagsins er SHA-256 af
// dagssalti + IP + vafra; saltið er búið til á hverjum degi og eytt daginn eftir, svo hakkið verður
// ekki rakið til IP-tölu né borið saman milli daga. Vélmenni, forsækjur og vefumsjón eru ekki talin.
// Auk þess: tæki, vafri, stýrikerfi og land dagsgestsins, flettingar eftir klukkustund, inngangssíður
// eftir uppruna, síður sem fundust ekki (404), leit á vefnum, niðurhal skjala og smellir úr fréttabréfum.
import type { Context } from 'hono';
import type { AppEnv } from './lib';
import { one } from './lib';

const BOT = /bot|crawl|spider|slurp|facebookexternalhit|meta-externalagent|preview|monitor|curl|wget|python|httpclient|headless|lighthouse|playwright|scan|fetch|feed/i;

const SKIP = /^\/(stjorn|postur|css|js|img|media|api)(\/|$)|\.(xml|txt|json|ico|png|jpe?g|webp|svg|pdf|rss|ics)$/i;

let saltCache: { day: string; salt: string } | null = null;

async function daySalt(db: D1Database, day: string): Promise<string> {
  if (saltCache?.day === day) return saltCache.salt;
  const fresh = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await db.prepare('INSERT OR IGNORE INTO stats_salt (day, salt) VALUES (?, ?)').bind(day, fresh).run();
  const row = await one<{ salt: string }>(db, 'SELECT salt FROM stats_salt WHERE day = ?', day);
  // Eldri sölt eru felld svo ekki sé hægt að tengja gesti fyrri daga við IP-tölur; gestalistar eldri en 13 mánaða hverfa
  await db.batch([
    db.prepare('DELETE FROM stats_salt WHERE day <> ?').bind(day),
    db.prepare("DELETE FROM stats_visitors WHERE day < date(?, '-400 days')").bind(day),
    db.prepare("DELETE FROM stats_searches WHERE day < date(?, '-400 days')").bind(day),
    db.prepare("DELETE FROM stats_notfound WHERE day < date(?, '-400 days')").bind(day),
  ]);
  saltCache = { day, salt: row?.salt ?? fresh };
  return saltCache.salt;
}

/** Tegund tækis, vafri og stýrikerfi úr User-Agent (aðeins flokkar, ekki strengurinn sjálfur) */
export function deviceOf(ua: string): { device: string; browser: string; os: string } {
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? 'Spjaldtölva' : /Mobi|iPhone|iPod|Android/i.test(ua) ? 'Sími' : 'Tölva';
  const browser = /FBAN|FBAV|FB_IAB/.test(ua) ? 'Facebook-forrit' : /Instagram/.test(ua) ? 'Instagram-forrit' : /Edg(e|A|iOS)?\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS|Chromium/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Annað';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Annað';
  return { device, browser, os };
}

/** Netkerfi gestsins (AS-heiti frá Cloudflare) á læsilegu formi: „Síminn“, „Nova“ o.s.frv. */
export function networkOf(org: string): string {
  const s = org.trim();
  if (!s) return '';
  if (/s[ií]minn|siminn/i.test(s)) return 'Síminn';
  if (/\bnova\b/i.test(s)) return 'Nova';
  if (/vodafone|\bs[ýy]n\b/i.test(s)) return 'Vodafone (Sýn)';
  if (/hringi[ðd]an|vortex/i.test(s)) return 'Hringiðan';
  if (/rannsokna|rannsókna|rhnet|haskolanet|háskólanet/i.test(s)) return 'RHnet (háskólar og rannsóknastofnanir)';
  if (/ljosleidarinn|ljósleiðarinn|gagnaveita/i.test(s)) return 'Ljósleiðarinn';
  if (/^google/i.test(s)) return 'Google';
  if (/microsoft/i.test(s)) return 'Microsoft';
  if (/amazon/i.test(s)) return 'Amazon';
  if (/apple/i.test(s)) return 'Apple (iCloud Private Relay)';
  return s.slice(0, 80);
}

/** Er beiðnin frá manneskju (ekki vélmenni eða forsókn)? */
function human(c: Context<AppEnv>): string | null {
  const ua = c.req.header('user-agent') ?? '';
  if (!ua || BOT.test(ua)) return null;
  const purpose = c.req.header('sec-purpose') ?? c.req.header('purpose') ?? '';
  if (/prefetch|prerender/i.test(purpose)) return null;
  return ua;
}

const today = () => new Date().toISOString().slice(0, 10); // Ísland er á UTC

function later(c: Context<AppEnv>, label: string, fn: () => Promise<unknown>) {
  const work = fn().catch((e) => console.error(label, e));
  try { c.executionCtx.waitUntil(work); } catch { /* utan Workers (próf) */ }
}

/** Hvaðan kom gesturinn: leitarvél, samfélagsmiðill, annar vefur eða beint */
export function sourceOf(referer: string | undefined, ownHost: string): string | null {
  if (!referer) return 'Beint';
  let host: string;
  try { host = new URL(referer).hostname.replace(/^www\./, '').toLowerCase(); } catch { return 'Beint'; }
  if (!host || host === ownHost.replace(/^www\./, '') || host === 'floragardyrkjustod.is') return null; // flakk innan vefsins
  if (/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/.test(host)) return 'Facebook';
  if (/(^|\.)instagram\.com$/.test(host)) return 'Instagram';
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'Google';
  if (/(^|\.)bing\.com$/.test(host)) return 'Bing';
  if (/(^|\.)duckduckgo\.com$/.test(host)) return 'DuckDuckGo';
  if (host === 't.co' || /(^|\.)(x|twitter)\.com$/.test(host)) return 'X (Twitter)';
  if (/(^|\.)tiktok\.com$/.test(host)) return 'TikTok';
  if (/(^|\.)youtube\.com$/.test(host)) return 'YouTube';
  return host.slice(0, 80);
}

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Skráir flettingu ef svarið er opin HTML-síða. Keyrir eftir að svarið er sent. */
export function trackView(c: Context<AppEnv>): void {
  if (c.req.method !== 'GET' || c.res.status !== 200) return;
  if (!(c.res.headers.get('content-type') ?? '').includes('text/html')) return;
  const url = new URL(c.req.url);
  if (SKIP.test(url.pathname)) return;
  const ua = human(c);
  if (!ua) return;
  let path = url.pathname.replace(/\/+$/, '') || '/';
  try { path = decodeURIComponent(path); } catch { /* óbreytt */ }
  path = path.slice(0, 200);
  // Tenglar í fréttabréfum bera ?utm_source=postur&utm_campaign=<númer útsendingar>
  const campaign = url.searchParams.get('utm_source') === 'postur' ? Number(url.searchParams.get('utm_campaign')) || 0 : 0;
  const source = campaign || url.searchParams.get('utm_source') === 'postur' ? 'Fréttabréf' : sourceOf(c.req.header('referer'), url.hostname);
  const ip = c.req.header('cf-connecting-ip') ?? '';
  const { device, browser, os } = deviceOf(ua);
  const mobile = device === 'Sími' ? 1 : 0;
  const cf = (c.req.raw as { cf?: { country?: string; city?: string; asOrganization?: string } }).cf;
  const country = String(cf?.country ?? c.req.header('cf-ipcountry') ?? '').slice(0, 2).toUpperCase();
  const city = String(cf?.city ?? '').normalize('NFC').slice(0, 60);
  const network = networkOf(String(cf?.asOrganization ?? ''));
  const db = c.env.DB;
  later(c, 'umferð', async () => {
    const day = today();
    const hour = new Date().getUTCHours();
    const hash = await sha(`${await daySalt(db, day)}|${ip}|${ua}`);
    const stmts = [
      db.prepare('INSERT INTO stats_pages (day, path, views) VALUES (?, ?, 1) ON CONFLICT(day, path) DO UPDATE SET views = views + 1').bind(day, path),
      db.prepare('INSERT OR IGNORE INTO stats_visitors (day, hash, mobile, device, browser, os, country, city, network) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(day, hash, mobile, device, browser, os, country, city, network),
      db.prepare('INSERT INTO stats_hours (day, hour, views) VALUES (?, ?, 1) ON CONFLICT(day, hour) DO UPDATE SET views = views + 1').bind(day, hour),
    ];
    if (source) {
      stmts.push(db.prepare('INSERT INTO stats_sources (day, source, views) VALUES (?, ?, 1) ON CONFLICT(day, source) DO UPDATE SET views = views + 1').bind(day, source));
      stmts.push(db.prepare('INSERT INTO stats_entries (day, source, path, views) VALUES (?, ?, ?, 1) ON CONFLICT(day, source, path) DO UPDATE SET views = views + 1').bind(day, source, path));
    }
    if (campaign) stmts.push(db.prepare('INSERT INTO stats_campaigns (day, campaign_id, views) VALUES (?, ?, 1) ON CONFLICT(day, campaign_id) DO UPDATE SET views = views + 1').bind(day, campaign));
    await db.batch(stmts);
  });
}

// Algengar slóðir sem vélmenni prófa (WordPress, PHP, leynilegar skrár): ekki taldar sem brotnir tenglar
const JUNK = /\.(php\d?|aspx?|cgi|env|ini|bak|sql|ya?ml|git)(\/|$)|wp-|xmlrpc|\/\.|cgi-bin|phpmyadmin|\/vendor\//i;

/** Skráir síðu sem fannst ekki (404), með því hvaðan var vísað á hana */
export function trackNotFound(c: Context<AppEnv>): void {
  if (c.req.method !== 'GET' || c.res.status !== 404) return;
  const url = new URL(c.req.url);
  if (/^\/(stjorn|postur|css|js)(\/|$)/.test(url.pathname) || JUNK.test(url.pathname)) return;
  if (!human(c)) return;
  let path = url.pathname + url.search;
  try { path = decodeURIComponent(path); } catch { /* óbreytt */ }
  path = path.slice(0, 200);
  let referer = '';
  const ref = c.req.header('referer');
  if (ref) {
    try {
      const r = new URL(ref);
      referer = (r.hostname === url.hostname ? r.pathname : r.hostname.replace(/^www\./, '')).slice(0, 120);
    } catch { /* óþekkt */ }
  }
  const db = c.env.DB;
  later(c, 'umferð 404', () => db.prepare('INSERT INTO stats_notfound (day, path, referer, hits) VALUES (?, ?, ?, 1) ON CONFLICT(day, path, referer) DO UPDATE SET hits = hits + 1').bind(today(), path, referer).run());
}

/** Skráir leit á vefnum og hve margar niðurstöður hún gaf */
export function trackSearch(c: Context<AppEnv>, q: string, results: number): void {
  if (!human(c)) return;
  const term = q.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 100);
  if (term.length < 2) return;
  const db = c.env.DB;
  later(c, 'umferð leit', () => db.prepare('INSERT INTO stats_searches (day, term, results, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, term) DO UPDATE SET n = n + 1, results = excluded.results').bind(today(), term, results).run());
}

const DOCS = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|rtf|txt|csv|zip)$/i;

/** Skráir niðurhal skjals úr /media (myndir eru ekki taldar) */
export function trackDownload(c: Context<AppEnv>, key: string): void {
  if (!DOCS.test(key) || !human(c)) return;
  const db = c.env.DB;
  later(c, 'umferð niðurhal', () => db.prepare('INSERT INTO stats_downloads (day, path, n) VALUES (?, ?, 1) ON CONFLICT(day, path) DO UPDATE SET n = n + 1').bind(today(), ('/media/' + key).slice(0, 300)).run());
}

/** Merkir tengla á eigin vef í fréttabréfi svo smellir sjáist í Umferð */
export function tagCampaignLinks(html: string, site: string, campaignId: number): string {
  const base = site.replace(/\/$/, '');
  return html.replace(/href="([^"]+)"/g, (m, href: string) => {
    const plain = href.replace(/&amp;/g, '&');
    if (!(plain === base || plain.startsWith(base + '/') || plain.startsWith(base + '?') || plain.startsWith(base + '#')) || plain.includes('/afskra')) return m;
    const [beforeHash, hash = ''] = plain.split('#');
    const sep = beforeHash.includes('?') ? '&' : '?';
    const out = `${beforeHash}${sep}utm_source=postur&utm_campaign=${campaignId}${hash ? '#' + hash : ''}`;
    return `href="${out.replace(/&/g, '&amp;')}"`;
  });
}
