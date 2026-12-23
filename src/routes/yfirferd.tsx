// Yfirferð gagna: allt sem þarf að fara yfir fyrir opnun á einni síðu (eins og hjá HSK).
// Misræmi í gögnum (skráð atriði sem eru staðfest eða merkt til leiðréttingar, og sjálfvirkar athuganir),
// mögulegar tvískráningar og hreinsun prufugagna. Síðuna má fela úr valmyndinni þegar allt er búið.
import { type Context, type Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { type AppEnv, type User, all, one, run, getSetting, setSetting, dateLong, fmtNum, deleteVariants } from '../lib';
import { openAthugasemdir, registerAthugasemdir } from './athugasemdir';
import { ablerSnapshot, ablerDivisionsOf, ablerGroupNames, groupEnded, activeGroupIds, ablerDivisionInfo, pickDivisionInfo, isPlaceholderText } from '../abler';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;
type MediaUses = (db: D1Database, key: string) => Promise<string[]>;

export type Misraemi = { id: number; section: string; title: string; body: string; status: string; note: string; sort: number; updated_by: string; created_at: string; updated_at: string };

export const MIS_STATUS: Record<string, string> = { opid: 'Opið', leidretta: 'Þarf að leiðrétta', stadfest: 'Staðfest: rétt eins og er', lokid: 'Leiðrétt / lokið' };
const STATUS_IS: Record<string, string> = { published: 'Birt', draft: 'Drög', pending: 'Bíður samþykktar', drog: 'Drög', sent: 'Sent', scheduled: 'Tímasett' };
const PILL: Record<string, string> = { opid: 'pending', leidretta: 'rejected', stadfest: 'published', lokid: 'published' };
const isStaff = (u: User) => u.role === 'admin' || u.role === 'editor';
const OPEN = "status IN ('opid', 'leidretta')";
const FILTERS: [string, string][] = [['', 'Óafgreitt'], ['opid', 'Opið'], ['leidretta', 'Þarf að leiðrétta'], ['stadfest', 'Staðfest'], ['lokid', 'Lokið'], ['allt', 'Allt']];
const TABS: [string, string][] = [['misraemi', 'Misræmi í gögnum'], ['athugasemdir', 'Athugasemdir'], ['tviskraning', 'Mögulegar tvískráningar'], ['hreinsun', 'Hreinsun prufugagna']];
const dt = (s: string | null | undefined) => (s ? s.slice(0, 16).replace('T', ' ') : '');
const PRUFA = "(lower(title) LIKE 'prufa%' OR lower(title) LIKE '%prufu%' OR lower(title) LIKE 'test %' OR title LIKE '%Prufa:%')";

/** Fjöldi óafgreiddra atriða fyrir valmyndina, eða null ef síðan hefur verið falin */
export async function yfirferdBadge(db: D1Database): Promise<number | null> {
  try {
    if ((await getSetting(db, 'yfirferd_falin', '0')) === '1') return null;
    return ((await one<{ n: number }>(db, `SELECT count(*) AS n FROM misraemi WHERE ${OPEN}`))?.n ?? 0) + await openAthugasemdir(db);
  } catch { return null; }
}

// ---------- Sjálfvirkar athuganir: reiknaðar úr gögnunum í hvert sinn ----------
type Check = { key: string; title: string; help: string; items: { label: string; href: string; detail?: string }[]; count?: number };

async function checks(db: D1Database): Promise<Check[]> {
  const out: Check[] = [];
  const clubs = await all<{ id: number; name: string; slug: string; description: string; email: string; logo: string; abler_division_id: number | null; abler_extra_divisions: string }>(db,
    'SELECT id, name, slug, description, email, logo, abler_division_id, abler_extra_divisions FROM clubs ORDER BY name');
  const plain = (h: string) => (h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  // Texti og merki úr Abler fylla í eyður á vefnum; deild telst þá ekki án þeirra
  const info = await ablerDivisionInfo(db);
  const fromAbler = (cl: (typeof clubs)[number]) => pickDivisionInfo(info, ablerDivisionsOf(cl));
  out.push({ key: 'kynning', title: 'Deildir án kynningartexta', help: 'Textinn „Um deildina“ er tómur eða enn bráðabirgðatexti og enginn kynningartexti er heldur skráður á deildina í Abler. Hann birtist efst á síðu deildarinnar.',
    items: clubs.filter((cl) => isPlaceholderText(cl.description) && !fromAbler(cl).description).map((cl) => ({ label: cl.name, href: `/stjorn/deildir/${cl.id}`, detail: plain(cl.description).slice(0, 80) || 'Tómt' })) });
  out.push({ key: 'netfang', title: 'Deildir án netfangs', help: 'Netfang deildarinnar birtist á síðu hennar og er notað til að hafa samband.',
    items: clubs.filter((cl) => !(cl.email || '').trim()).map((cl) => ({ label: cl.name, href: `/stjorn/deildir/${cl.id}` })) });
  out.push({ key: 'merki', title: 'Deildir án merkis', help: 'Merki deildarinnar birtist á síðu hennar og í lista deilda.',
    items: clubs.filter((cl) => !(cl.logo || '').trim() && !fromAbler(cl).logo).map((cl) => ({ label: cl.name, href: `/stjorn/deildir/${cl.id}` })) });
  const empty = await all<{ id: number; title: string; club: string; club_id: number }>(db,
    `SELECT p.id, p.title, c.name AS club, p.club_id FROM club_pages p JOIN clubs c ON c.id = p.club_id
     WHERE coalesce(p.status, 'published') = 'published' AND trim(coalesce(p.body, '')) IN ('', '<p></p>') AND coalesce(p.people, '') IN ('', '[]') ORDER BY c.name, p.sort`);
  out.push({ key: 'tomar', title: 'Tómar undirsíður deilda', help: 'Birtar undirsíður án texta og án fólks sýna „Efni kemur bráðlega“ á vefnum. Fylltu þær út eða settu í drög.',
    items: empty.map((p) => ({ label: `${p.club}: ${p.title}`, href: `/stjorn/deildarsidur/${p.id}` })) });
  const orphan = await all<{ id: number; title: string; starts_at: string }>(db,
    "SELECT id, title, starts_at FROM events WHERE status = 'published' AND club_id IS NULL AND game_id IS NULL AND substr(coalesce(ends_at, starts_at), 1, 10) >= date('now') ORDER BY starts_at LIMIT 50");
  out.push({ key: 'deildlaus', title: 'Viðburðir á dagskrá án deildar', help: 'Viðburðir sem eru ekki tengdir deild birtast ekki á síðu neinnar deildar.',
    items: orphan.map((e) => ({ label: e.title, href: `/stjorn/vidburdir/${e.id}`, detail: dateLong(e.starts_at) })) });
  // Hópar í Abler með ár eða önn í heiti sem eru enn sýnilegir (hvorki faldir, endurnefndir né liðnir)
  try {
    const snap = await ablerSnapshot(db);
    const names = await ablerGroupNames(db);
    const nowIso = new Date().toISOString();
    const active = activeGroupIds(snap, nowIso);
    const items: Check['items'] = [];
    for (const cl of clubs) {
      const ids = new Set(ablerDivisionsOf(cl));
      if (!ids.size) continue;
      for (const g of snap.groups) {
        if (!ids.has(g.divisionId) || groupEnded(g, nowIso, active) || names.get(g.id)?.hidden || names.get(g.id)?.name) continue;
        if (!snap.coaches.some((co) => co.groupId === g.id)) continue;
        if (/\b20\d\d\b|\b\d\d\/\d\d\b|\b(vor|haust|sumar)/i.test(g.name)) items.push({ label: `${cl.name}: ${g.name}`, href: `/stjorn/deildir/${cl.id}#hopar` });
      }
    }
    out.push({ key: 'abler', title: 'Hópar úr Abler með ár eða önn í heiti', help: 'Sjást á Þjálfarasíðu. Deildin getur gefið þeim heiti á vefnum (snið: flokkur, kyn og aldur) eða falið þá undir „Hópar á vefnum“.', items });
  } catch { /* Abler ekki tengt */ }
  const prufa = (await one<{ n: number }>(db, `SELECT (SELECT count(*) FROM news WHERE ${PRUFA}) + (SELECT count(*) FROM events WHERE ${PRUFA}) + (SELECT count(*) FROM results WHERE ${PRUFA}) + (SELECT count(*) FROM pages WHERE ${PRUFA}) AS n`))?.n ?? 0;
  out.push({ key: 'prufa', title: 'Efni merkt sem prufa', help: 'Fréttir, viðburðir, úrslit og síður með „Prufa“ í heiti. Þeim er eytt undir Hreinsun prufugagna.',
    items: prufa ? [{ label: `${prufa} atriði: fara í Hreinsun prufugagna`, href: '/stjorn/yfirferd?flipi=hreinsun' }] : [], count: prufa });
  return out;
}

// ---------- Mögulegar tvískráningar ----------
async function dupes(db: D1Database): Promise<{ title: string; help: string; groups: { label: string; rows: { label: string; href: string; detail: string }[] }[] }[]> {
  const norm = "lower(trim(replace(replace(title, '  ', ' '), '–', '-')))";
  const pick = async (table: string, key: string, dateCol: string, href: string, extra = '', having = '') => {
    const rows = await all<{ id: number; title: string; d: string; status: string }>(db,
      `SELECT id, title, substr(${dateCol}, 1, 10) AS d, status FROM ${table} WHERE (${norm}, substr(${dateCol}, 1, 10)) IN
        (SELECT ${norm}, substr(${dateCol}, 1, 10) FROM ${table} WHERE 1 ${extra} GROUP BY 1, 2 HAVING count(*) > 1 ${having}) ${extra} ORDER BY d DESC, title, id LIMIT 300`);
    const by = new Map<string, typeof rows>();
    for (const r of rows) { const k = r.title.trim().toLowerCase() + '|' + r.d; by.set(k, [...(by.get(k) ?? []), r]); }
    return [...by.values()].map((rs) => ({ label: `${rs[0].title} · ${rs[0].d ? dateLong(rs[0].d) : ''}`, rows: rs.map((r) => ({ label: `#${r.id}`, href: `/stjorn/${href}/${r.id}`, detail: STATUS_IS[r.status] ?? r.status })) }));
  };
  return [
    { title: 'Fréttir', help: 'Sama fyrirsögn sama dag.', groups: await pick('news', 'n', 'published_at', 'frettir', "AND status <> 'draft'") },
    // Leikir frá sérsamböndum með sama heiti sama dag eru ólíkir leikir (t.d. yngri flokkar); tvískráning er aðeins ef einn var skráður handvirkt
    { title: 'Leikir og viðburðir', help: 'Sama heiti sama dag, og a.m.k. eitt skráð í vefumsjón (leikir frá sérsamböndum með sama heiti eru oft ólíkir flokkar).', groups: await pick('events', 'e', 'starts_at', 'vidburdir', "AND status <> 'draft'", 'AND sum(game_id IS NULL) > 0') },
    { title: 'Úrslit', help: 'Sama heiti sama dag, og a.m.k. eitt skráð í vefumsjón.', groups: await pick('results', 'r', 'date', 'urslit', '', 'AND sum(game_id IS NULL) > 0') },
  ];
}

// ---------- Hreinsun prufugagna ----------
type Item = { id: string; label: string; detail?: string; href?: string; checked: boolean; note?: string };
type Group = { key: string; title: string; help: string; items: Item[] };
/** Gögn af gamla vefnum voru flutt inn í lok nóvember 2026; allt sem var búið til í vefumsjón eftir það kemur fram */
export const DEFAULT_FROM = '2026-11-29';
const CONFIRM = 'EYÐA';
const CONTENT: Record<string, [string, string]> = { news: ['Frétt', 'frettir'], events: ['Viðburður', 'vidburdir'], results: ['Úrslit', 'urslit'], pages: ['Síða', 'sidur'], club_pages: ['Undirsíða deildar', 'deildarsidur'] };
const validFrom = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : DEFAULT_FROM);

async function collect(db: D1Database, from: string, selfId: number, mediaUses: MediaUses): Promise<Group[]> {
  const groups: Group[] = [];
  const prufa: Item[] = [];
  for (const [table, [kind, key]] of Object.entries(CONTENT)) {
    if (table === 'club_pages') continue;
    for (const r of await all<{ id: number; title: string; status: string }>(db, `SELECT id, title, status FROM ${table} WHERE ${PRUFA} ORDER BY id`))
      prufa.push({ id: `efni:${table}:${r.id}`, label: r.title, detail: kind, href: `/stjorn/${key}/${r.id}`, checked: true });
  }
  groups.push({ key: 'prufa', title: 'Efni merkt sem prufa', help: '„Prufa“ í heiti. Valið sjálfgefið.', items: prufa });

  const seen = new Set(prufa.map((i) => i.id));
  const created = await all<{ entity: string; entity_id: number }>(db,
    `SELECT DISTINCT entity, entity_id FROM revisions WHERE action = 'create' AND created_at >= ? AND entity IN (${Object.keys(CONTENT).map(() => '?').join(',')})`, from, ...Object.keys(CONTENT));
  const content: Item[] = [];
  for (const r of created) {
    if (seen.has(`efni:${r.entity}:${r.entity_id}`)) continue;
    const row = await one<{ title: string }>(db, `SELECT title FROM ${r.entity} WHERE id = ?`, r.entity_id);
    if (!row) continue;
    const [kind, key] = CONTENT[r.entity];
    content.push({ id: `efni:${r.entity}:${r.entity_id}`, label: row.title, detail: kind, href: `/stjorn/${key}/${r.entity_id}`, checked: false });
  }
  groups.push({ key: 'efni', title: 'Nýtt efni úr vefumsjón', help: 'Fréttir, viðburðir, úrslit og síður sem voru búin til í vefumsjón. Hakaðu aðeins við það sem var prufa.', items: content });

  const entries = await all<{ page_id: number; title: string | null; n: number }>(db,
    'SELECT e.page_id, p.title, count(*) AS n FROM form_entries e LEFT JOIN pages p ON p.id = e.page_id WHERE e.created_at >= ? GROUP BY e.page_id ORDER BY p.title', from);
  groups.push({ key: 'skraningar', title: 'Skráningar í skráningarform', help: 'Allar skráningar á prufutímanum, eftir síðu.',
    items: entries.map((e) => ({ id: 'skraningar:' + e.page_id, label: e.title ?? 'Síða sem búið er að eyða', detail: `${fmtNum(e.n)} ${e.n === 1 ? 'skráning' : 'skráningar'}`, checked: true })) });

  const apps = await all<{ id: number; title: string; files: string; created_at: string }>(db, 'SELECT id, title, files, created_at FROM applications WHERE created_at >= ? ORDER BY created_at DESC', from);
  groups.push({ key: 'umsoknir', title: 'Umsóknir um styrki', help: 'Fylgiskjölum umsókna er eytt með.',
    items: apps.map((a) => ({ id: 'umsoknir:' + a.id, label: a.title, detail: dt(a.created_at), href: `/stjorn/umsoknir/${a.id}`, checked: true })) });

  const camps = await all<{ id: number; subject: string; internal_name: string; status: string; created_at: string }>(db,
    'SELECT id, subject, internal_name, status, created_at FROM campaigns WHERE created_at >= ? AND is_template = 0 ORDER BY created_at DESC', from);
  groups.push({ key: 'utsendingar', title: 'Útsendingar (Samskipti)', help: 'Fréttabréf og útsendingar. Sniðmát eru ekki á listanum.',
    items: camps.map((m) => ({ id: 'utsendingar:' + m.id, label: m.subject || m.internal_name || '(án titils)', detail: `${STATUS_IS[m.status] ?? m.status} · ${dt(m.created_at)}`, checked: m.status === 'drog' })) });

  const users = await all<{ id: number; name: string; email: string; role: string }>(db,
    'SELECT id, name, email, role FROM users WHERE created_at >= ? AND id != ? ORDER BY created_at DESC', from, selfId);
  groups.push({ key: 'notendur', title: 'Notendur', help: 'Notendur sem voru stofnaðir á prufutímanum. Þú sjálfur ert aldrei á listanum.',
    items: users.map((u) => ({ id: 'notendur:' + u.id, label: u.name || u.email, detail: `${u.email} · ${u.role}`, href: `/stjorn/notendur/${u.id}`,
      checked: /example\.(com|is)$/i.test(u.email), note: u.role === 'admin' ? 'Stjórnandi: athugaðu hvort aðgangurinn á að halda sér.' : undefined })) });

  const media = await all<{ id: number; key: string; filename: string; size: number; created_at: string }>(db,
    "SELECT id, key, filename, size, created_at FROM media WHERE created_at >= ? AND key NOT LIKE 'wp/%' AND key NOT LIKE 'old/%' ORDER BY created_at DESC", from);
  const files: Item[] = [];
  for (const m of media) {
    const uses = await mediaUses(db, m.key);
    files.push({ id: 'skrar:' + m.id, label: m.filename, detail: `${((m.size || 0) / 1048576).toFixed(1).replace('.', ',')} MB · ${dt(m.created_at)}`, href: '/media/' + m.key,
      checked: false, note: uses.length ? `Notuð á vefnum: ${uses.join(', ')}. Henni er ekki eytt nema hún sé fjarlægð þaðan fyrst.` : 'Hvergi notuð á vefnum.' });
  }
  groups.push({ key: 'skrar', title: 'Skrár sem var hlaðið upp', help: 'Myndir og skjöl sem hlaðið var upp í vefumsjón. Skrár af gamla vefnum eru ekki á listanum. Skrá sem er enn notuð er aldrei eytt.', items: files });
  return groups;
}

const cleanupScript = raw(`<script>(function(){var f=document.querySelector('[data-cleanup]');if(!f)return;var out=f.querySelector('[data-cleanup-count]');
function n(){out.textContent=f.querySelectorAll('input[name=x]:checked').length;f.querySelectorAll('[data-cleanup-all]').forEach(function(a){var bs=f.querySelectorAll('[data-cleanup-group="'+a.getAttribute('data-cleanup-all')+'"]');a.checked=bs.length>0&&Array.prototype.every.call(bs,function(b){return b.checked})})}
f.addEventListener('change',function(e){var g=e.target.getAttribute('data-cleanup-all');if(g!==null){f.querySelectorAll('[data-cleanup-group="'+g+'"]').forEach(function(b){b.checked=e.target.checked})}n()});n()})();</script>`);

export function registerYfirferd(app: Hono<AppEnv>, page: PageFn, mediaUses: MediaUses) {
  const deny = (c: Context<AppEnv>) => (isStaff(c.get('user')!) ? null : c.text('Þú hefur ekki aðgang að þessu.', 403));
  const who = (c: Context<AppEnv>) => { const u = c.get('user')!; return u.name || u.email; };

  // Haus með flipum; notaður líka á Athugasemdir (/stjorn/athugasemdir) þegar starfsmaður skoðar
  const head = async (c: Context<AppEnv>, tab = 'athugasemdir', lead = true) => {
    const db = c.env.DB;
    const admin = c.get('user')!.role === 'admin';
    const tabs = TABS.filter(([k]) => k !== 'hreinsun' || admin);
    const hidden = (await getSetting(db, 'yfirferd_falin', '0')) === '1';
    const counts: Record<string, number> = {
      misraemi: (await one<{ n: number }>(db, `SELECT count(*) AS n FROM misraemi WHERE ${OPEN}`))?.n ?? 0,
      athugasemdir: await openAthugasemdir(db),
    };
    return (
      <>
        <h1>Yfirferð gagna</h1>
        {lead && <p class="lead">Allt sem þarf að fara yfir áður en vefurinn opnar, á einum stað: misræmi og spurningar um gögnin, athugasemdir frá deildum, mögulegar tvískráningar og prufugögn sem á að eyða. Þegar allt hefur verið afgreitt má fela síðuna úr valmyndinni.</p>}
        {hidden && <div class="flash" role="status">Síðan er falin úr valmyndinni. Hún er áfram aðgengileg á slóðinni /stjorn/yfirferd.</div>}
        <nav class="subtabs">{tabs.map(([k, label]) => <a href={k === 'athugasemdir' ? '/stjorn/athugasemdir' : `/stjorn/yfirferd?flipi=${k}`} class={tab === k ? 'on' : ''}>{label}{counts[k] != null ? ` (${counts[k]})` : ''}</a>)}</nav>
      </>
    );
  };
  registerAthugasemdir(app, page, (c) => head(c, 'athugasemdir', false));

  app.get('/yfirferd', async (c) => {
    const d = deny(c); if (d) return d;
    const db = c.env.DB;
    const admin = c.get('user')!.role === 'admin';
    const tabs = TABS.filter(([k]) => k !== 'hreinsun' || admin);
    const flipi = c.req.query('flipi') || 'misraemi';
    if (flipi === 'athugasemdir') return c.redirect('/stjorn/athugasemdir');
    const tab = tabs.some(([k]) => k === flipi) ? flipi : 'misraemi';
    const hidden = (await getSetting(db, 'yfirferd_falin', '0')) === '1';
    let body: Child;
    if (tab === 'tviskraning') body = await tviskraningView(db);
    else if (tab === 'hreinsun') body = await hreinsunView(c);
    else body = await misraemiView(c);
    return page(c, 'Yfirferð gagna', 'yfirferd', (
      <>
        {await head(c, tab)}
        {body}
        {admin && (
          <section class="panel">
            <h2>{hidden ? 'Sýna síðuna aftur' : 'Búið að fara yfir allt?'}</h2>
            <p class="muted small">{hidden ? 'Síðan birtist aftur í valmynd starfsmanna með fjölda óafgreiddra atriða.'
              : 'Þegar allt misræmi er afgreitt, tvískráningar skoðaðar og prufugögnum eytt má fela síðuna úr valmyndinni. Ekkert eyðist við það.'}</p>
            <form method="post" action="/stjorn/yfirferd/fela"><input type="hidden" name="falin" value={hidden ? '0' : '1'} />
              <button class="btn small ghost">{hidden ? 'Sýna í valmynd' : 'Fela síðuna úr valmyndinni'}</button></form>
          </section>
        )}
      </>
    ));
  });

  async function misraemiView(c: Context<AppEnv>): Promise<Child> {
    const db = c.env.DB;
    const f = c.req.query('stada') || '';
    const filter = FILTERS.some(([k]) => k === f) ? f : '';
    const where = filter === '' ? `WHERE ${OPEN}` : filter === 'allt' ? '' : 'WHERE status = ?';
    const items = await all<Misraemi>(db, `SELECT * FROM misraemi ${where} ORDER BY sort, id`, ...(filter && filter !== 'allt' ? [filter] : []));
    const byStatus = new Map((await all<{ status: string; n: number }>(db, 'SELECT status, count(*) AS n FROM misraemi GROUP BY status')).map((r) => [r.status, r.n]));
    const total = [...byStatus.values()].reduce((a, b) => a + b, 0);
    const chipN = (k: string) => k === '' ? (byStatus.get('opid') ?? 0) + (byStatus.get('leidretta') ?? 0) : k === 'allt' ? total : byStatus.get(k) ?? 0;
    const sections = [...new Set(items.map((i) => i.section))];
    const allSections = (await all<{ section: string }>(db, "SELECT section FROM misraemi WHERE section <> '' GROUP BY section ORDER BY min(sort)")).map((r) => r.section);
    const msg = { 'mis-vistad': 'Vistað.', 'mis-nytt': 'Nýju atriði bætt við.', 'mis-eytt': 'Atriðinu var eytt.' }[c.req.query('m') ?? ''];
    const admin = c.get('user')!.role === 'admin';
    const auto = (await checks(db)).filter((ch) => ch.items.length);
    return (
      <>
        {msg && <div class="flash ok" role="status">{msg}</div>}
        <h2>Sjálfvirkar athuganir</h2>
        <p class="muted">Reiknað úr gögnunum í hvert sinn sem síðan er opnuð. Atriði hverfa af listanum þegar þau hafa verið löguð.</p>
        {auto.length === 0 ? <p class="muted">Ekkert fannst. Vel gert!</p> : auto.map((ch) => (
          <details class="panel mis-item" id={'a-' + ch.key}>
            <summary class="mis-head"><h3>{ch.title} <span class="muted small">({ch.count ?? ch.items.length})</span></h3></summary>
            <p class="muted small">{ch.help}</p>
            <ul class="mis-list">{ch.items.map((i) => <li><a href={i.href}>{i.label}</a>{i.detail && <span class="muted small"> · {i.detail}</span>}</li>)}</ul>
          </details>
        ))}
        <h2>Skráð misræmi og spurningar</h2>
        <p class="muted">Atriði þar sem gögnin stangast á eða svar vantar frá félaginu. Veldu <strong>Staðfest</strong> ef skráningin er rétt, <strong>Þarf að leiðrétta</strong> með athugasemd um hvað á að standa,
          og <strong>Lokið</strong> þegar leiðréttingin hefur verið gerð.</p>
        <nav class="chips">{FILTERS.map(([k, label]) => (
          <a href={`/stjorn/yfirferd?flipi=misraemi${k ? '&stada=' + k : ''}`} class={filter === k ? 'on' : ''}>{label} ({chipN(k)})</a>
        ))}</nav>
        {items.length === 0 && <p class="muted">{filter === '' ? 'Ekkert óafgreitt misræmi.' : 'Ekkert atriði í þessum flokki.'}</p>}
        {sections.map((sec) => (
          <section class="mis-section">
            {sec && <h3 class="mis-sec">{sec}</h3>}
            {items.filter((i) => i.section === sec).map((i) => (
              <article class={`panel mis-item mis-${i.status}`} id={`m${i.id}`}>
                <div class="mis-head"><h3>{i.title}</h3><span class={`pill ${PILL[i.status] ?? ''}`}>{MIS_STATUS[i.status] ?? i.status}</span></div>
                {i.body && <p class="mis-body">{i.body}</p>}
                {i.note && <p class="mis-note"><strong>Athugasemd:</strong> {i.note}</p>}
                <p class="muted small">{i.updated_by && !i.updated_by.startsWith('Flutt ') ? `Síðast breytt ${dateLong(i.updated_at)} · ${i.updated_by}` : 'Óyfirfarið'}</p>
                <details class="mis-edit">
                  <summary>Afgreiða eða breyta</summary>
                  <form method="post" action={`/stjorn/yfirferd/misraemi/${i.id}`}>
                    <input type="hidden" name="back" value={filter} />
                    <fieldset class="mis-status"><legend>Staða</legend>
                      {Object.entries(MIS_STATUS).map(([k, label]) => <label class="check"><input type="radio" name="status" value={k} checked={i.status === k} /> {label}</label>)}
                    </fieldset>
                    <div class="field"><label for={`n${i.id}`}>Athugasemd (t.d. hvað er rétt eða hver staðfesti)</label><textarea id={`n${i.id}`} name="note" rows={2}>{i.note}</textarea></div>
                    <details><summary class="small">Breyta texta atriðisins</summary>
                      <div class="field"><label for={`t${i.id}`}>Fyrirsögn</label><input id={`t${i.id}`} name="title" value={i.title} maxlength={300} /></div>
                      <div class="field"><label for={`b${i.id}`}>Lýsing</label><textarea id={`b${i.id}`} name="body" rows={4}>{i.body}</textarea></div>
                      <div class="field"><label for={`s${i.id}`}>Flokkur</label><input id={`s${i.id}`} name="section" value={i.section} list="mis-sections" /></div>
                    </details>
                    <div class="form-actions"><button class="btn small" name="action" value="save">Vista</button>
                      {admin && <button class="btn small ghost danger" name="action" value="delete" data-confirm-btn="Eyða þessu atriði?">Eyða</button>}</div>
                  </form>
                </details>
              </article>
            ))}
          </section>
        ))}
        <datalist id="mis-sections">{allSections.map((s) => <option value={s} />)}</datalist>
        <details class="panel">
          <summary><strong>Skrá nýtt misræmi</strong></summary>
          <form method="post" action="/stjorn/yfirferd/misraemi">
            <div class="field"><label for="mn-t">Fyrirsögn</label><input id="mn-t" name="title" required maxlength={300} /></div>
            <div class="field"><label for="mn-b">Lýsing: hvað stangast á og hvar</label><textarea id="mn-b" name="body" rows={4}></textarea></div>
            <div class="field"><label for="mn-s">Flokkur</label><input id="mn-s" name="section" list="mis-sections" placeholder="T.d. Deildir" /></div>
            <div class="form-actions"><button class="btn small">Bæta við</button></div>
          </form>
        </details>
      </>
    );
  }

  async function tviskraningView(db: D1Database): Promise<Child> {
    const sets = await dupes(db);
    const flagged = (await one<{ n: number }>(db, "SELECT (SELECT count(*) FROM news WHERE status = 'draft' AND (review_note LIKE 'Tvískráð%' OR review_note LIKE 'Tvítekin%')) + (SELECT count(*) FROM events WHERE status = 'draft' AND (review_note LIKE 'Tvískráð%' OR review_note LIKE 'Tvítekin%')) AS n"))?.n ?? 0;
    const total = sets.reduce((s, x) => s + x.groups.length, 0);
    return (
      <>
        <p class="muted">Efni með sama heiti sama dag. Opnaðu hvert atriði, haltu því sem er rétt og eyddu eða settu hitt í drög.
          {flagged > 0 && <> Auk þess voru {flagged} tvítekningar faldar sjálfkrafa við flutning af gamla vefnum; þær sjást með síunni „Tvítekið“ í <a href="/stjorn/frettir?stada=tvitekid">fréttum</a> og <a href="/stjorn/vidburdir?stada=tvitekid">viðburðum</a>.</>}</p>
        {total === 0 && <p class="muted">Engar mögulegar tvískráningar fundust.</p>}
        {sets.filter((s) => s.groups.length).map((s) => (
          <section class="panel">
            <h2>{s.title} <span class="muted small">({s.groups.length})</span></h2>
            <p class="muted small">{s.help}</p>
            <div class="tbl-scroll"><table class="tbl" data-no-sort>
              <thead><tr><th>Heiti og dagur</th><th>Færslur</th></tr></thead>
              <tbody>{s.groups.map((g) => (
                <tr><td>{g.label}</td><td>{g.rows.map((r, i) => <>{i > 0 && ' · '}<a href={r.href}>{r.label}</a> <span class="muted small">{r.detail}</span></>)}</td></tr>
              ))}</tbody>
            </table></div>
          </section>
        ))}
      </>
    );
  }

  async function hreinsunView(c: Context<AppEnv>): Promise<Child> {
    const from = validFrom(c.req.query('fra'));
    const groups = await collect(c.env.DB, from, c.get('user')!.id, mediaUses);
    const total = groups.reduce((s, g) => s + g.items.length, 0);
    const msg = c.req.query('m');
    const err = c.req.query('villa');
    return (
      <>
        <p class="muted">Allt sem var búið til í vefumsjón eftir flutninginn af gamla vefnum, og efni merkt sem prufa. Hakaðu við það sem á að eyða,
          skrifaðu <strong>{CONFIRM}</strong> neðst og staðfestu. Prufugögn eru valin sjálfgefið; efni sem gæti verið raunverulegt er ekki valið.</p>
        {msg && <div class="flash ok" role="status">{msg}</div>}
        {err && <div class="flash err" role="alert">{err}</div>}
        <form method="get" action="/stjorn/yfirferd" class="toolbar filter-bar"><input type="hidden" name="flipi" value="hreinsun" />
          <div class="fb-field"><label for="hr-fra">Gögn frá og með</label><input id="hr-fra" name="fra" type="date" value={from} /></div>
          <button class="btn small">Uppfæra lista</button>
        </form>
        <p class="muted">{total === 0 ? 'Ekkert fannst. Vefurinn er hreinn.' : `${fmtNum(total)} atriði á listanum.`}</p>
        {total > 0 && (
          <form method="post" action="/stjorn/yfirferd/hreinsa" data-cleanup>
            <input type="hidden" name="fra" value={from} />
            {groups.filter((g) => g.items.length).map((g) => (
              <section class="panel cleanup-group">
                <div class="cleanup-head"><h2>{g.title} <span class="muted small">({g.items.length})</span></h2>
                  <label class="check small"><input type="checkbox" data-cleanup-all={g.key} /> Velja allt</label></div>
                <p class="muted small">{g.help}</p>
                <div class="tbl-scroll"><table class="tbl cleanup-tbl" data-no-sort data-no-cards>
                  <tbody>{g.items.map((i) => (
                    <tr>
                      <td class="cleanup-check"><input type="checkbox" name="x" value={i.id} checked={i.checked} data-cleanup-group={g.key} id={'x-' + i.id} aria-label={`Eyða: ${i.label}`} /></td>
                      <td><label for={'x-' + i.id}><strong>{i.label}</strong></label>{i.href && <> <a href={i.href} target="_blank" class="small">Opna</a></>}
                        {i.note && <div class="muted small">{i.note}</div>}</td>
                      <td class="muted small">{i.detail}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              </section>
            ))}
            <section class="panel attention">
              <h2>Staðfesta eyðingu</h2>
              <p>Eyðingin er endanleg á vefnum. Cloudflare geymir þó endurheimtupunkta gagnagrunnsins í 30 daga (skrár sem eytt er úr geymslunni koma þó ekki til baka).</p>
              <p><span data-cleanup-count>0</span> atriði valin.</p>
              <div class="fb-field"><label for="hr-ok">Skrifaðu {CONFIRM} til að staðfesta</label><input id="hr-ok" name="stadfesta" autocomplete="off" required pattern={CONFIRM} /></div>
              <div class="form-actions"><button class="btn danger">Eyða völdum atriðum</button></div>
            </section>
          </form>
        )}
        {cleanupScript}
      </>
    );
  }

  app.post('/yfirferd/misraemi', async (c) => {
    const d = deny(c); if (d) return d;
    const f = await c.req.formData();
    const s = (k: string, max: number) => String(f.get(k) ?? '').trim().slice(0, max);
    const title = s('title', 300);
    if (!title) return c.redirect('/stjorn/yfirferd?flipi=misraemi');
    const sort = ((await one<{ m: number }>(c.env.DB, 'SELECT coalesce(max(sort), 0) AS m FROM misraemi'))?.m ?? 0) + 10;
    await run(c.env.DB, 'INSERT INTO misraemi (section, title, body, sort, updated_by) VALUES (?, ?, ?, ?, ?)', s('section', 200), title, s('body', 4000), sort, who(c));
    return c.redirect('/stjorn/yfirferd?flipi=misraemi&m=mis-nytt');
  });

  app.post('/yfirferd/misraemi/:id{[0-9]+}', async (c) => {
    const d = deny(c); if (d) return d;
    const db = c.env.DB;
    const id = Number(c.req.param('id'));
    const item = await one<Misraemi>(db, 'SELECT * FROM misraemi WHERE id = ?', id);
    if (!item) return c.notFound();
    const f = await c.req.formData();
    const back = String(f.get('back') ?? '');
    const to = (m: string, anchor = '') => c.redirect(`/stjorn/yfirferd?flipi=misraemi${FILTERS.some(([k]) => k && k === back) ? '&stada=' + back : ''}&m=${m}${anchor}`);
    if (f.get('action') === 'delete') {
      if (c.get('user')!.role !== 'admin') return c.text('Aðeins stjórnendur geta eytt atriðum.', 403);
      await run(db, 'DELETE FROM misraemi WHERE id = ?', id);
      return to('mis-eytt');
    }
    const s = (k: string, max: number, fallback: string) => (f.has(k) ? String(f.get(k) ?? '').trim().slice(0, max) : fallback);
    const status = String(f.get('status') ?? '');
    await run(db, "UPDATE misraemi SET status = ?, note = ?, title = ?, body = ?, section = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      MIS_STATUS[status] ? status : item.status, s('note', 2000, item.note), s('title', 300, item.title) || item.title, s('body', 4000, item.body), s('section', 200, item.section), who(c), id);
    return to('mis-vistad', `#m${id}`);
  });

  app.post('/yfirferd/fela', async (c) => {
    if (c.get('user')!.role !== 'admin') return c.text('Aðeins stjórnendur geta falið síðuna.', 403);
    const f = await c.req.formData();
    await setSetting(c.env.DB, 'yfirferd_falin', f.get('falin') === '1' ? '1' : '0');
    return c.redirect('/stjorn/yfirferd');
  });

  app.post('/yfirferd/hreinsa', async (c) => {
    if (c.get('user')!.role !== 'admin') return c.text('Aðeins stjórnendur hafa aðgang að þessu.', 403);
    const db = c.env.DB;
    const f = await c.req.formData();
    const from = validFrom(String(f.get('fra') ?? ''));
    const back = (q: Record<string, string>) => c.redirect('/stjorn/yfirferd?' + new URLSearchParams({ flipi: 'hreinsun', fra: from, ...q }));
    if (String(f.get('stadfesta') ?? '').trim().toUpperCase() !== CONFIRM) return back({ villa: `Skrifaðu ${CONFIRM} til að staðfesta. Engu var eytt.` });
    // Aðeins atriði sem eru á listanum núna má eyða
    const allowed = new Set((await collect(db, from, c.get('user')!.id, mediaUses)).flatMap((g) => g.items.map((i) => i.id)));
    const picked = [...new Set(f.getAll('x').map(String))].filter((x) => allowed.has(x));
    if (!picked.length) return back({ villa: 'Ekkert var valið. Engu var eytt.' });
    const ids = (prefix: string) => picked.filter((x) => x.startsWith(prefix + ':')).map((x) => x.slice(prefix.length + 1));
    const count: Record<string, number> = {};
    const add = (k: string, n = 1) => { count[k] = (count[k] ?? 0) + n; };
    for (const pid of ids('skraningar')) {
      const r = await db.prepare('DELETE FROM form_entries WHERE page_id = ? AND created_at >= ?').bind(pid, from).run();
      add('skráningum', r.meta.changes ?? 0);
    }
    for (const id of ids('umsoknir')) {
      const a = await one<{ files: string }>(db, 'SELECT files FROM applications WHERE id = ?', id);
      try { if (a) for (const file of JSON.parse(a.files || '[]') as { key: string }[]) if (file?.key) await c.env.MEDIA.delete(file.key); } catch { /* engin fylgiskjöl */ }
      await run(db, 'DELETE FROM applications WHERE id = ?', id); add('umsóknum');
    }
    for (const x of ids('efni')) {
      const [entity, id] = x.split(':');
      if (!CONTENT[entity]) continue;
      if (entity === 'pages') {
        await run(db, 'UPDATE pages SET parent_id = NULL WHERE parent_id = ?', id);
        await run(db, 'DELETE FROM form_entries WHERE page_id = ?', id);
        await run(db, 'DELETE FROM page_forms WHERE page_id = ?', id);
      }
      await run(db, `DELETE FROM ${entity} WHERE id = ?`, id);
      await run(db, 'DELETE FROM revisions WHERE entity = ? AND entity_id = ?', entity, id); add('efnisatriðum');
    }
    for (const id of ids('utsendingar')) {
      await run(db, 'DELETE FROM campaign_clicks WHERE campaign_id = ?', id);
      await run(db, 'DELETE FROM campaign_recipients WHERE campaign_id = ?', id);
      await run(db, 'DELETE FROM campaigns WHERE id = ?', id); add('útsendingum');
    }
    for (const id of ids('notendur')) {
      await run(db, 'DELETE FROM sessions WHERE user_id = ?', id);
      await run(db, 'DELETE FROM users WHERE id = ?', id); add('notendum');
    }
    // Skrár síðast, eftir að færslur sem vísa í þær eru farnar. Skrá sem er enn í notkun er ekki eytt.
    let kept = 0;
    for (const id of ids('skrar')) {
      const m = await one<{ key: string }>(db, 'SELECT key FROM media WHERE id = ?', id);
      if (!m) continue;
      if ((await mediaUses(db, m.key)).length) { kept++; continue; }
      await c.env.MEDIA.delete(m.key);
      await deleteVariants(c.env.MEDIA, m.key);
      await run(db, 'DELETE FROM media WHERE id = ?', id); add('skrám');
    }
    const parts = Object.entries(count).filter(([, n]) => n > 0).map(([k, n]) => `${fmtNum(n)} ${k}`);
    console.log('hreinsun', JSON.stringify({ from, count, kept }));
    return back({ m: `Eytt: ${parts.join(', ') || 'engu'}.${kept ? ` ${kept} ${kept === 1 ? 'skrá var' : 'skrám var'} ekki eytt af því að þær eru enn í notkun.` : ''}` });
  });
}
