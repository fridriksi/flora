import { FilterXSS } from 'xss';

export type Env = {
  DB: D1Database;
  MEDIA: R2Bucket;
  /** Cloudflare Images: minni útgáfur mynda (sjá /media/…?w=) */
  IMAGES?: ImagesBinding;
  SITE_URL: string;
  ADMIN_EMAILS: string;
  STAFF_DOMAIN: string;
  DEV_LOGIN_LINKS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  EMAIL?: SendEmail;
  EMAIL_FROM?: string;
  IMPORT_TOKEN?: string;
  LOGIN_KEY?: string;
  FORM_SECRET?: string;
  RESEND_API_KEY?: string;
  // Postmark: þjónslykill, leynilykill í slóð stöðutilkynninga og heiti strauma (kerfispóstur / fjöldapóstur)
  POSTMARK_SERVER_TOKEN?: string;
  POSTMARK_WEBHOOK_KEY?: string;
  POSTMARK_STREAM?: string;
  POSTMARK_BROADCAST_STREAM?: string;
  UNSUBSCRIBE_SECRET?: string;
  /** Lykill (whsec_…) sem Resend undirritar stöðutilkynningar með */
  RESEND_WEBHOOK_SECRET?: string;
  // Leikjadagskrá (KSÍ, KKÍ, BLÍ): þjónustutenging við Worker-inn leikjadagskra, eða slóð í þróun
  LEIKIR?: Fetcher;
  // Netföng sem sjá master-síðuna (/stjorn/master) og stilla hvaða viðbætur eru virkar
  MASTER_EMAILS?: string;
  GAMES_URL?: string;
  // Abler: lesaðgangur (leyndarmál) og slóð sem má yfirskrifa í þróun
  ABLER_API_KEY?: string;
  ABLER_API_BASE?: string;
  // Enskur vefur: Workers AI þýðir textann; TRANSLATE_FAKE=1 í prófunum (gervi-þýðing án gervigreindar)
  AI?: Ai;
  TRANSLATE_FAKE?: string;
  // MyTicket.is í þróun (t.d. http://localhost:8787); annars https://myticket.is
  MYTICKET_URL?: string;
};

export type Role = 'admin' | 'editor' | 'club';
/** areas: aðgangssvæði ef notandinn hefur hlutverk (takmarkaður ritstjóri); annars ekki til staðar */
export type User = { id: number; email: string; name: string; role: Role; club_id: number | null; areas?: string[]; roleName?: string };

// realUser: stjórnandi sem skoðar vefumsjónina sem annað hlutverk („Sýn“); user er þá takmarkaða hlutverkið
// asAdmin: master skoðar vefumsjónina sem venjulegur stjórnandi (án master-síðu og master-flipa)
export type AppEnv = { Bindings: Env; Variables: { user: User | null; realUser?: User | null; asAdmin?: boolean } };

// ---------- Texti og slóðir ----------

const IS_MAP: Record<string, string> = {
  á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', ý: 'y', ð: 'd', þ: 'th', æ: 'ae', ö: 'o',
};

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[áéíóúýðþæö]/g, (c) => IS_MAP[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'efni';
}

export const MONTHS = ['janúar', 'febrúar', 'mars', 'apríl', 'maí', 'júní', 'júlí', 'ágúst', 'september', 'október', 'nóvember', 'desember'];
const MONTHS_SHORT = ['jan', 'feb', 'mar', 'apr', 'maí', 'jún', 'júl', 'ágú', 'sep', 'okt', 'nóv', 'des'];
const DAYS = ['sunnudagur', 'mánudagur', 'þriðjudagur', 'miðvikudagur', 'fimmtudagur', 'föstudagur', 'laugardagur'];

function parse(d: string | null | undefined): Date | null {
  if (!d) return null;
  const x = new Date(d.length === 10 ? d + 'T00:00:00Z' : d.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? '' : 'Z'));
  return isNaN(x.getTime()) ? null : x;
}

/** 27. nóvember 2026 */
export function dateLong(d: string | null | undefined): string {
  const x = parse(d);
  return x ? `${x.getUTCDate()}. ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}` : '';
}
/** 27. nóvember 2026 kl. 13:00 (tíma sleppt ef hann er enginn). Allar dagsetningar á vef og í vefumsjón nota þetta snið. */
export function dateTime(d: string | null | undefined): string {
  return [dateLong(d), timeOf(d)].filter(Boolean).join(' ');
}
export function monthShort(d: string | null | undefined): string {
  const x = parse(d);
  return x ? MONTHS_SHORT[x.getUTCMonth()] : '';
}
export function dayNum(d: string | null | undefined): string {
  const x = parse(d);
  return x ? String(x.getUTCDate()) : '';
}
export function monthYear(d: string | null | undefined): string {
  const x = parse(d);
  return x ? `${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}` : '';
}
export function weekday(d: string | null | undefined): string {
  const x = parse(d);
  return x ? DAYS[x.getUTCDay()] : '';
}
/** kl. 13:00, eða tómt ef enginn tími */
export function timeOf(d: string | null | undefined): string {
  if (!d || d.length <= 10) return '';
  const x = parse(d);
  if (!x) return '';
  const hm = `${String(x.getUTCHours()).padStart(2, '0')}:${String(x.getUTCMinutes()).padStart(2, '0')}`;
  return hm === '00:00' ? '' : `kl. ${hm}`;
}
export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
export function nowIso(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

/** Hreinn texti úr HTML, t.d. fyrir útdrátt */
export function plainText(html: string, max = 0): string {
  const t = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  if (!max || t.length <= max) return t;
  const cut = t.slice(0, t.lastIndexOf(' ', max) > max * 0.6 ? t.lastIndexOf(' ', max) : max);
  return cut.replace(/[\s.,;:–-]+$/, '') + '…';
}

// ---------- Hreinsun á HTML úr ritli ----------

const common = ['class', 'style'];
const MT_ATTRS = ['event', 'game', 'deild', 'limit', 'label', 'layout', 'empty', 'image'];
const sanitizer = new FilterXSS({
  whiteList: {
    p: common, br: [], strong: [], b: [], em: [], i: [], u: [], s: [], del: [], sub: [], sup: [], span: common, div: common,
    // id á fyrirsögnum: tenglar á kafla (t.d. /felagid/styrkir#uthlutunarreglur)
    h2: [...common, 'id'], h3: [...common, 'id'], h4: [...common, 'id'], h5: [], blockquote: [], pre: [], code: [], hr: [],
    ul: common, ol: ['start', 'type'], li: [],
    a: ['href', 'title', 'target', 'rel', 'class', 'data-myticket'],
    img: ['src', 'alt', 'title', 'width', 'height', 'style', 'loading'],
    figure: common, figcaption: [],
    table: ['class', 'style', 'border', 'cellpadding', 'cellspacing', 'width'], thead: [], tbody: [], tfoot: [], tr: ['style'],
    th: ['colspan', 'rowspan', 'style', 'scope'], td: ['colspan', 'rowspan', 'style'], caption: [], colgroup: [], col: ['span', 'style', 'width'],
    iframe: ['src', 'width', 'height', 'allowfullscreen', 'frameborder', 'allow', 'title'],
    // MyTicket.is: vefhlutar sem embed.js teiknar (miðasala, vefverslun, styrktaraðild, árskort)
    'myticket-events': MT_ATTRS, 'myticket-buy': MT_ATTRS, 'myticket-shop': MT_ATTRS, 'myticket-support': MT_ATTRS, 'myticket-passes': MT_ATTRS, 'myticket-account': MT_ATTRS,
  },
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'style'],
  onTagAttr(tag, name, value) {
    // Aðeins myndbönd frá YouTube/Vimeo í iframe
    if (tag === 'iframe' && name === 'src' && !/^https:\/\/(www\.youtube(-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\/)/.test(value)) return '';
    return undefined;
  },
  css: {
    whiteList: {
      'text-align': true, 'text-decoration': true, 'font-weight': true, 'font-style': true,
      width: true, height: true, 'max-width': true, float: true, margin: true, 'margin-left': true, 'margin-right': true,
      'border-collapse': true, 'vertical-align': true, color: true, 'background-color': true, 'list-style-type': true,
    },
  },
});
/** Tenglar á vef Flóru sjálfan (floragardyrkjustod.is eða prufulénið á workers.dev) verða hlutfallslegir,
 *  svo þeir haldi áfram að virka þegar lénið breytist. */
/** Raunlén vefsins. Á öllum öðrum lénum (prufulén á workers.dev, localhost) er leitarvélum bannað að skrá vefinn. */
export const isLiveHost = (host: string | undefined): boolean => /(^|\.)floragardyrkjustod\.is$/i.test((host ?? '').split(':')[0]);

const OWN_HOST = /^https?:\/\/(?:www\.)?(?:floragardyrkjustod\.is|flora-vefur\.[\w-]+\.workers\.dev)(?=[/?#]|$)/i;
export function ownPath(url: string): string {
  const v = String(url ?? '').trim();
  if (!OWN_HOST.test(v)) return v;
  return v.replace(OWN_HOST, '') || '/';
}
export function sanitizeHtml(html: string): string {
  return sanitizer.process(html || '').replace(/\b(href|src)="(https?:\/\/[^"]+)"/g, (m, attr: string, url: string) => `${attr}="${ownPath(url)}"`);
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// ---------- Gagnagrunnur ----------

export async function all<T = Record<string, unknown>>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  const r = await db.prepare(sql).bind(...params).all<T>();
  return r.results ?? [];
}
export async function one<T = Record<string, unknown>>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...params).first<T>()) ?? null;
}
export async function run(db: D1Database, sql: string, ...params: unknown[]) {
  if (!/\bsettings\b/i.test(sql)) return db.prepare(sql).bind(...params).run();
  settingsCache.delete(db);
  try { return await db.prepare(sql).bind(...params).run(); } finally { settingsCache.delete(db); }
}

/* Stillingar eru lesnar í einni fyrirspurn í hverri beiðni (taflan er lítil) í stað einnar fyrirspurnar á hverja
 * stillingu. Það á aðeins við um gagnagrunnstengingu beiðnar (requestDb), svo tímasett verk lesi alltaf nýjustu gildi. */
const perRequest = new WeakSet<object>();
const settingsCache = new WeakMap<object, Promise<Map<string, string>>>();
/** Gagnagrunnstenging sem gildir aðeins fyrir eina beiðni (sjá stillingaminnið hér fyrir ofan) */
export function requestDb(db: D1Database): D1Database {
  const p = new Proxy(db, { get(t, k) { const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v; } });
  perRequest.add(p);
  return p;
}
export function allSettings(db: D1Database): Promise<Map<string, string>> {
  const load = () => all<{ key: string; value: string }>(db, 'SELECT key, value FROM settings').then((r) => new Map(r.map((x) => [x.key, x.value])));
  if (!perRequest.has(db)) return load();
  let p = settingsCache.get(db);
  if (!p) { p = load(); settingsCache.set(db, p); p.catch(() => settingsCache.delete(db)); }
  return p;
}
export async function getSetting(db: D1Database, key: string, fallback = ''): Promise<string> {
  if (!perRequest.has(db)) {
    const r = await one<{ value: string }>(db, 'SELECT value FROM settings WHERE key = ?', key);
    return r?.value ?? fallback;
  }
  return (await allSettings(db)).get(key) ?? fallback;
}
export async function setSetting(db: D1Database, key: string, value: string) {
  await run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export async function logRevision(db: D1Database, entity: string, id: number, userId: number | null, action: string, data: unknown) {
  await run(db, 'INSERT INTO revisions (entity, entity_id, user_id, action, data) VALUES (?, ?, ?, ?, ?)', entity, id, userId, action, JSON.stringify(data));
}

/** Finnur einkvæma slóð í töflu, t.d. "frett", "frett-2" */
export async function uniqueSlug(db: D1Database, table: string, base: string, exceptId?: number, scope?: { column: string; value: unknown }): Promise<string> {
  let slug = slugify(base);
  for (let i = 2; ; i++) {
    const hit = scope
      ? await one(db, `SELECT id FROM ${table} WHERE slug = ? AND id != ? AND ${scope.column} = ?`, slug, exceptId ?? -1, scope.value)
      : await one(db, `SELECT id FROM ${table} WHERE slug = ? AND id != ?`, slug, exceptId ?? -1);
    if (!hit) return slug;
    slug = `${slugify(base)}-${i}`;
  }
}

/** Reitir neðst á forsíðu ef ekkert hefur verið stillt (Fyrirsögn | texti | slóð) */
export const DEFAULT_TILES = [
  'Plöntuskráin | Leitaðu að plöntum eftir heiti, birtu og flokki | /plontur',
  'Ráð og umhirða | Gróðursetning, klipping og kryddjurtir | /rad-og-umhirda',
  'Um Flóru | Saga stöðvarinnar frá 1953 | /um-floru',
].join('\n');

/** Opnunartími: ein lína á tímabil, „Tímabil | tími“. Stillt í Forsíða og stillingar. */
export const DEFAULT_HOURS = [
  'Sumar (maí–september) | Alla daga kl. 10–18',
  'Vetur | Vetrarlokun frá 6. október',
].join('\n');

/** 6345 → „6.345“ (íslensk þúsundaskil, óháð stillingum þjónsins) */
export function fmtNum(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Kennitala á forminu 000000-0000 þegar hún er tíu tölustafir; annars óbreytt (svo ekkert týnist) */
export function fmtKennitala(v: string): string {
  const d = v.replace(/\D/g, '');
  return d.length === 10 ? `${d.slice(0, 6)}-${d.slice(6)}` : v.trim().slice(0, 20);
}

/** Bankareikningur á forminu 0000-00-000000 (banki, höfuðbók, reikningsnúmer). Styttri númer eru fyllt með núllum
 *  í hverjum hluta þegar þau eru slegin inn með bandstrikum (t.d. 152-26-1234 → 0152-26-001234). */
export function fmtBankAccount(v: string): string {
  const parts = v.trim().split(/[\s.-]+/).filter(Boolean);
  if (parts.length === 3 && parts.every((x) => /^\d+$/.test(x)) && parts[0].length <= 4 && parts[1].length <= 2 && parts[2].length <= 6)
    return `${parts[0].padStart(4, '0')}-${parts[1].padStart(2, '0')}-${parts[2].padStart(6, '0')}`;
  const d = v.replace(/\D/g, '');
  return d.length === 12 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : v.trim().slice(0, 30);
}

/** Ruslpóstvörn á opinberum formum: róbótar senda formið strax, fólk tekur sér nokkrar sekúndur.
 *  Tíminn er undirritaður af þjóninum svo ekki er hægt að senda gamlan tíma sjálfur. */
export const FORM_MIN_MS = 3000;
const FORM_MAX_MS = 24 * 3600_000;
async function formSig(env: Env, t: string): Promise<string> {
  const secret = env.FORM_SECRET || env.LOGIN_KEY || env.RESEND_API_KEY || 'throun-form';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('form:' + t)));
  return [...sig.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function formStamp(env: Env, now = Date.now()): Promise<string> {
  const t = String(now);
  return `${t}.${await formSig(env, t)}`;
}
export async function sentTooFast(env: Env, form: FormData, now = Date.now()): Promise<boolean> {
  const [t, sig] = String(form.get('opnad') ?? '').split('.');
  if (!t || !sig || sig !== await formSig(env, t)) return true;
  const age = now - Number(t);
  return !(age >= FORM_MIN_MS && age <= FORM_MAX_MS);
}

/** IP-tala gests (Cloudflare), notuð til að takmarka fjölda beiðna */
export const clientIp = (h: (n: string) => string | undefined) => h('cf-connecting-ip') || h('x-forwarded-for')?.split(',')[0].trim() || 'stadbundid';

/** Skilar true ef lykillinn hefur þegar náð hámarki í glugganum; annars er beiðnin skráð og false skilað. */
export async function rateLimited(db: D1Database, key: string, max: number, windowSec: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  // Ein skipun: talið og skráð í sama skrefi, svo samhliða beiðnir komist ekki yfir mörkin
  const [ins] = await db.batch([
    db.prepare('INSERT INTO rate_hits (key, at) SELECT ?, ? WHERE (SELECT count(*) FROM rate_hits WHERE key = ? AND at > ?) < ?').bind(key, now, key, now - windowSec, max),
    db.prepare('DELETE FROM rate_hits WHERE at < ?').bind(now - 86400),
  ]);
  return !ins.meta.changes;
}

// ---------- Myndir í réttri stærð ----------
// /media/<skrá>?w=640 skilar WebP-útgáfu í þeirri breidd (búin til einu sinni og geymd í R2 undir _v/).
// Aðeins þessar breiddir eru leyfðar svo ekki sé hægt að búa til ótal útgáfur.
export const IMG_WIDTHS = [320, 480, 640, 960, 1280, 1920] as const;
const RESIZABLE = /^\/media\/(?!_v\/).+\.(jpe?g|png|webp|avif)$/i;

/** Slóð á mynd í tiltekinni breidd; aðrar slóðir (merki, gif, utanaðkomandi) óbreyttar */
export function sized(src: string | null | undefined, w: number): string {
  if (!src) return '';
  return RESIZABLE.test(src) ? `${src}?w=${w}` : src;
}
/** srcset fyrir <img>, t.d. srcset(n.image, [320, 640, 960]); tómt ef ekki er hægt að minnka myndina */
export function srcset(src: string | null | undefined, widths: number[]): string | undefined {
  if (!src || !RESIZABLE.test(src)) return undefined;
  return widths.map((w) => `${src}?w=${w} ${w}w`).join(', ');
}
/** Lykill minni útgáfu í R2 */
export const variantKey = (key: string, w: number) => `_v/w${w}/${key}.webp`;
/** Eyðir minni útgáfum myndar (þegar frumskránni er eytt) */
export async function deleteVariants(media: R2Bucket, key: string) {
  await media.delete(IMG_WIDTHS.map((w) => variantKey(key, w))).catch(() => {});
}
