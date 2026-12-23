// Umferð um vefinn: flettingar, gestir, síður, uppruni, tæki, leit, síður sem fundust ekki og niðurhal skjala
// (gögn úr src/stats.ts). Aðeins starfsfólk (stjórnendur og ritstjórar). Engar vafrakökur og engar IP-tölur; gestur er talinn einu sinni á dag.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, all, one, run, fmtNum, dateLong } from '../lib';
import { Icon } from '../views/icons';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;

const PERIODS: [string, string][] = [['7', 'Síðustu 7 dagar'], ['30', 'Síðustu 30 dagar'], ['90', 'Síðustu 90 dagar'], ['365', 'Síðustu 12 mánuðir'], ['sjalf', 'Velja dagsetningar']];
const TABS: [string, string][] = [['', 'Yfirlit'], ['sidur', 'Síður'], ['uppruni', 'Uppruni'], ['gestir', 'Gestir og tæki'], ['leit', 'Leit'], ['villur', 'Brotnir tenglar og skjöl']];
const WEEKDAYS = ['Sunnudagur', 'Mánudagur', 'Þriðjudagur', 'Miðvikudagur', 'Fimmtudagur', 'Föstudagur', 'Laugardagur'];
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
/** Hlutfall sem texti: „<1%“ þegar það er lítið en ekki núll */
const share = (a: number, b: number) => (a && b && a / b < 0.005 ? '<1%' : `${pct(a, b)}%`);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Breyting frá fyrra tímabili, t.d. „+12% frá fyrra tímabili“ */
const change = (now: number, before: number) => {
  if (!before) return now ? 'Engin gögn frá fyrra tímabili' : '';
  const d = Math.round(((now - before) / before) * 100);
  return `${d > 0 ? '+' : ''}${d}% frá fyrra tímabili`;
};
/** Stutt breyting í töflu: „+12%“, „ný“ eða „–“ */
const delta = (now: number, before: number) => {
  if (!before) return now ? 'Ný' : '–';
  const d = Math.round(((now - before) / before) * 100);
  return `${d > 0 ? '+' : ''}${d}%`;
};

type Range = { from: string; to: string; days: number; key: string; prevFrom: string; prevTo: string; label: string };

function rangeOf(c: Context<AppEnv>): Range {
  const today = isoDay(new Date());
  const fra = c.req.query('fra') ?? '', til = c.req.query('til') ?? '';
  const key0 = PERIODS.find(([k]) => k === c.req.query('timabil') && k !== 'sjalf')?.[0] ?? '30';
  const presetFrom = addDays(today, -(Number(key0) - 1));
  // Sjálfvaldar dagsetningar gilda ef þær eru valdar eða ef þeim var breytt frá forstilltu tímabili
  if (DAY_RE.test(fra) && DAY_RE.test(til) && fra <= til && (c.req.query('timabil') === 'sjalf' || fra !== presetFrom || til !== today)) {
    const to = til > today ? today : til;
    const days = Math.max(1, daysBetween(fra, to));
    return { from: fra, to, days, key: 'sjalf', prevFrom: addDays(fra, -days), prevTo: addDays(fra, -1), label: `${dateLong(fra)}–${dateLong(to)}` };
  }
  const key = key0;
  const days = Number(key);
  const from = addDays(today, -(days - 1));
  return { from, to: today, days, key, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), label: PERIODS.find(([k]) => k === key)![1].toLowerCase() };
}

/** Fyrirspurnastrengur tímabilsins, til að halda því þegar skipt er um flipa */
const rangeQs = (r: Range) => (r.key === 'sjalf' ? `timabil=sjalf&fra=${r.from}&til=${r.to}` : `timabil=${r.key}`);

/** Efnisflokkur slóðar */
export function categoryOf(path: string): string {
  if (path === '/') return 'Forsíða';
  if (/^\/(frett|frettir)(\/|$)/.test(path)) return 'Fréttir og greinar';
  if (/^\/(urslit|leikur)(\/|$)|^\/dagskra\/urslit/.test(path)) return 'Leikir og úrslit';
  if (/^\/dagskra\/aefingar/.test(path)) return 'Æfingar';
  if (/^\/(vidburdur|dagskra)(\/|$)/.test(path)) return 'Viðburðir og dagskrá';
  if (/^\/(deild|deildarsida|deildir)(\/|$)/.test(path)) return 'Deildir';
  if (/^\/album(\/|$)|\/myndir(\/|$)/.test(path)) return 'Myndir';
  if (/^\/skjal(\/|$)|fundargerd|\/log(\/|$)|arsskyrsl/.test(path)) return 'Skjöl, lög og fundargerðir';
  if (/^\/(postlisti|skraning)(\/|$)/.test(path)) return 'Skráningar';
  if (/^\/leit(\/|$)/.test(path)) return 'Leit';
  if (/^\/(en|pl)(\/|$)/.test(path)) return 'Önnur tungumál';
  if (/^\/felagid(\/|$)/.test(path)) return 'Félagið';
  return 'Aðrar síður';
}

/** Titlar síðna úr gagnagrunni: „Héraðsmót í frjálsum“ í stað /urslit/123 */
async function titlesFor(db: D1Database, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>([['/', 'Forsíða']]);
  const groups: Record<string, { sql: string; keys: Map<string, string> }> = {
    frett: { sql: 'SELECT slug AS k, title AS t FROM news WHERE slug IN', keys: new Map() },
    urslit: { sql: 'SELECT id AS k, title AS t FROM results WHERE id IN', keys: new Map() },
    vidburdur: { sql: 'SELECT id AS k, title AS t FROM events WHERE id IN', keys: new Map() },
    skjal: { sql: 'SELECT id AS k, title AS t FROM documents WHERE id IN', keys: new Map() },
    deild: { sql: 'SELECT slug AS k, name AS t FROM clubs WHERE slug IN', keys: new Map() },
    album: { sql: 'SELECT slug AS k, title AS t FROM albums WHERE slug IN', keys: new Map() },
    sida: { sql: 'SELECT path AS k, title AS t FROM pages WHERE path IN', keys: new Map() },
  };
  for (const p of paths) {
    if (out.has(p)) continue;
    const m = p.match(/^\/(frett|urslit|vidburdur|skjal|deild|album)\/([^/]+)$/);
    if (m) groups[m[1]].keys.set(m[2], p);
    else groups.sida.keys.set(p.replace(/^\//, ''), p);
  }
  // Undirsíður deilda: „Körfuknattleiksdeild: Þjálfarar“
  const subs = paths.filter((p) => !out.has(p) && /^\/deild\/[^/]+\/[^/]+$/.test(p));
  for (let i = 0; i < subs.length; i += 45) {
    const chunk = subs.slice(i, i + 45).map((p) => p.split('/'));
    const rows = await all<{ club: string; slug: string; name: string; title: string }>(db,
      `SELECT cl.slug AS club, p.slug, cl.name, p.title FROM club_pages p JOIN clubs cl ON cl.id = p.club_id WHERE ${chunk.map(() => '(cl.slug = ? AND p.slug = ?)').join(' OR ')}`,
      ...chunk.flatMap((x) => [x[2], x[3]]));
    for (const r of rows) out.set(`/deild/${r.club}/${r.slug}`, `${r.name}: ${r.title}`);
  }
  for (const p of subs) groups.sida.keys.delete(p.replace(/^\//, ''));
  for (const g of Object.values(groups)) {
    const keys = [...g.keys.keys()];
    for (let i = 0; i < keys.length; i += 90) {
      const chunk = keys.slice(i, i + 90);
      const rows = await all<{ k: string | number; t: string }>(db, `${g.sql} (${chunk.map(() => '?').join(',')})`, ...chunk);
      for (const r of rows) { const p = g.keys.get(String(r.k)); if (p && r.t) out.set(p, r.t); }
    }
  }
  return out;
}

// Algengustu lönd á íslensku (Workers hefur ekki alltaf íslensk landaheiti í Intl)
const COUNTRIES: Record<string, string> = {
  IS: 'Ísland', US: 'Bandaríkin', GB: 'Bretland', DK: 'Danmörk', NO: 'Noregur', SE: 'Svíþjóð', FI: 'Finnland', FO: 'Færeyjar', GL: 'Grænland',
  DE: 'Þýskaland', NL: 'Holland', BE: 'Belgía', FR: 'Frakkland', ES: 'Spánn', PT: 'Portúgal', IT: 'Ítalía', IE: 'Írland', PL: 'Pólland',
  LT: 'Litháen', LV: 'Lettland', EE: 'Eistland', CZ: 'Tékkland', AT: 'Austurríki', CH: 'Sviss', CA: 'Kanada', AU: 'Ástralía', UA: 'Úkraína',
  RU: 'Rússland', CN: 'Kína', IN: 'Indland', JP: 'Japan', BR: 'Brasilía', SG: 'Singapúr', TH: 'Taíland', PH: 'Filippseyjar', HU: 'Ungverjaland', RO: 'Rúmenía',
};
let regionNames: Intl.DisplayNames | null | undefined;
function countryName(code: string): string {
  if (!code || code === 'XX' || code === 'T1') return 'Óþekkt';
  if (COUNTRIES[code]) return COUNTRIES[code];
  if (regionNames === undefined) { try { regionNames = new Intl.DisplayNames(['is'], { type: 'region' }); } catch { regionNames = null; } }
  try { return regionNames?.of(code) ?? code; } catch { return code; }
}

const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (head: string[], rows: unknown[][]) => '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');

/** Súlur í dálkum (klukkustundir, vikudagar) með heiti undir */
const ColBars = ({ items, unit }: { items: { label: string; short: string; value: number }[]; unit: string }) => {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div class="col-bars" style={`--n:${items.length}`} role="img" aria-label={items.map((i) => `${i.label}: ${fmtNum(i.value)} ${unit}`).join(', ')}>
      {items.map((i) => (
        <div class="cb">
          <div class="cb-bar"><i style={`height:${Math.max(i.value ? 2 : 0, Math.round((i.value / max) * 100))}%`} title={`${i.label}: ${fmtNum(i.value)} ${unit}`} /></div>
          <span>{i.short}</span>
        </div>
      ))}
    </div>
  );
};

/** Tafla með hlutfallsstiku (tæki, vafrar, uppruni o.fl.) */
const ShareTable = ({ head, rows, total, empty }: { head: [string, string]; rows: { label: Child; n: number }[]; total: number; empty: string }) => (
  <table class="tbl" data-no-cards>
    <thead><tr><th>{head[0]}</th><th class="num">{head[1]}</th><th class="num">Hlutfall</th></tr></thead>
    <tbody>{rows.length ? rows.map((r) => (
      <tr><td>{r.label}<span class="pct-bar"><i style={`width:${Math.max(1, pct(r.n, total))}%`} /></span></td><td class="num">{fmtNum(r.n)}</td><td class="num">{share(r.n, total)}</td></tr>
    )) : <tr><td colspan={3} class="muted">{empty}</td></tr>}</tbody>
  </table>
);

const CsvLink = ({ r, table }: { r: Range; table: string }) => (
  <a class="btn small ghost" href={`/stjorn/umferd/csv?tafla=${table}&${rangeQs(r)}`}><Icon name="download" />Sækja (CSV)</a>
);

const PanelHead = ({ title, children }: { title: string; children?: Child }) => (
  <div class="panel-head"><h2>{title}</h2>{children}</div>
);

export function registerUmferd(app: Hono<AppEnv>, page: PageFn) {
  const allowed = (c: Context<AppEnv>) => { const u = c.get('user')!; return u.role === 'admin' || u.role === 'editor'; };

  // Gögn sem fleiri en ein sýn nota
  const q = {
    pages: (db: D1Database, a: string, b: string, limit = 500) => all<{ path: string; views: number }>(db, `SELECT path, sum(views) AS views FROM stats_pages WHERE day BETWEEN ? AND ? GROUP BY path ORDER BY views DESC LIMIT ${limit}`, a, b),
    sources: (db: D1Database, a: string, b: string) => all<{ source: string; views: number }>(db, 'SELECT source, sum(views) AS views FROM stats_sources WHERE day BETWEEN ? AND ? GROUP BY source ORDER BY views DESC LIMIT 50', a, b),
    entries: (db: D1Database, a: string, b: string) => all<{ source: string; path: string; views: number }>(db, 'SELECT source, path, sum(views) AS views FROM stats_entries WHERE day BETWEEN ? AND ? GROUP BY source, path ORDER BY views DESC LIMIT 100', a, b),
    searches: (db: D1Database, a: string, b: string, zero: boolean) => all<{ term: string; n: number; results: number; last: string }>(db,
      `SELECT term, sum(n) AS n, (SELECT s2.results FROM stats_searches s2 WHERE s2.term = s.term AND s2.day BETWEEN ? AND ? ORDER BY s2.day DESC LIMIT 1) AS results, max(day) AS last
       FROM stats_searches s WHERE day BETWEEN ? AND ? GROUP BY term ${zero ? 'HAVING results = 0' : ''} ORDER BY n DESC LIMIT 100`, a, b, a, b),
    notfound: (db: D1Database, a: string, b: string) => all<{ path: string; hits: number; last: string; refs: string | null; redirect: string | null }>(db,
      `SELECT n.path, sum(n.hits) AS hits, max(n.day) AS last, group_concat(DISTINCT nullif(n.referer, '')) AS refs,
         (SELECT r.new_path FROM redirects r WHERE r.old_key = 'path:' || trim(n.path, '/')) AS redirect
       FROM stats_notfound n WHERE n.day BETWEEN ? AND ? GROUP BY n.path ORDER BY hits DESC LIMIT 100`, a, b),
    downloads: (db: D1Database, a: string, b: string) => all<{ path: string; n: number; title: string | null }>(db,
      `SELECT d.path, sum(d.n) AS n, (SELECT nullif(x.title, '') FROM documents x WHERE x.file = d.path LIMIT 1) AS title
       FROM stats_downloads d WHERE d.day BETWEEN ? AND ? GROUP BY d.path ORDER BY n DESC LIMIT 100`, a, b),
    visitorsBy: (db: D1Database, col: 'device' | 'browser' | 'os' | 'country' | 'network', a: string, b: string) => all<{ k: string; n: number }>(db,
      `SELECT ${col} AS k, count(*) AS n FROM stats_visitors WHERE day BETWEEN ? AND ? AND ${col} <> '' GROUP BY ${col} ORDER BY n DESC LIMIT 30`, a, b),
    // Bæjarfélag með landi, svo „London“ og „Selfoss“ ruglist ekki saman
    cities: (db: D1Database, a: string, b: string) => all<{ city: string; country: string; n: number }>(db,
      "SELECT city, country, count(*) AS n FROM stats_visitors WHERE day BETWEEN ? AND ? AND city <> '' GROUP BY city, country ORDER BY n DESC LIMIT 40", a, b),
    campaigns: (db: D1Database, a: string, b: string) => all<{ id: number; subject: string | null; sent_at: string | null; views: number }>(db,
      `SELECT s.campaign_id AS id, k.subject, k.sent_at, sum(s.views) AS views FROM stats_campaigns s LEFT JOIN campaigns k ON k.id = s.campaign_id
       WHERE s.day BETWEEN ? AND ? GROUP BY s.campaign_id ORDER BY views DESC LIMIT 50`, a, b),
  };

  app.get('/umferd', async (c) => {
    if (!allowed(c)) return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const u = c.get('user')!;
    const db = c.env.DB;
    const r = rangeOf(c);
    const tab = TABS.find(([k]) => k === (c.req.query('flipi') ?? ''))?.[0] ?? '';
    const sida = (c.req.query('sida') ?? '').slice(0, 200);
    const today = isoDay(new Date());
    const qs = rangeQs(r);

    const totals = async (a: string, b: string, path?: string) => ({
      views: (await one<{ n: number }>(db, `SELECT coalesce(sum(views), 0) AS n FROM stats_pages WHERE day BETWEEN ? AND ?${path ? ' AND path = ?' : ''}`, a, b, ...(path ? [path] : [])))?.n ?? 0,
      visitors: (await one<{ n: number; m: number }>(db, 'SELECT count(*) AS n, coalesce(sum(mobile), 0) AS m FROM stats_visitors WHERE day BETWEEN ? AND ?', a, b)) ?? { n: 0, m: 0 },
    });

    // Súlurit: dagar (eða vikur ef tímabilið er lengra en 90 dagar)
    const dayChart = async (path?: string) => {
      const perDay = new Map((await all<{ day: string; views: number }>(db, `SELECT day, sum(views) AS views FROM stats_pages WHERE day BETWEEN ? AND ?${path ? ' AND path = ?' : ''} GROUP BY day`, r.from, r.to, ...(path ? [path] : []))).map((x) => [x.day, x.views]));
      const visDay = path ? new Map<string, number>() : new Map((await all<{ day: string; n: number }>(db, 'SELECT day, count(*) AS n FROM stats_visitors WHERE day BETWEEN ? AND ? GROUP BY day', r.from, r.to)).map((x) => [x.day, x.n]));
      const step = r.days > 90 ? 7 : 1;
      const bars: { label: string; views: number; visitors: number }[] = [];
      for (let d = r.from; d <= r.to; d = addDays(d, step)) {
        let v = 0, g = 0;
        for (let i = 0; i < step; i++) { const x = addDays(d, i); if (x > r.to) break; v += perDay.get(x) ?? 0; g += visDay.get(x) ?? 0; }
        bars.push({ label: step > 1 ? `Vika frá ${dateLong(d)}` : dateLong(d), views: v, visitors: g });
      }
      const max = Math.max(1, ...bars.map((b) => b.views));
      const total = bars.reduce((s, b) => s + b.views, 0);
      const W = 720, H = 160, gap = bars.length > 60 ? 1 : 2, bw = W / bars.length;
      return (
        <section class="panel">
          <h2>{step > 1 ? 'Flettingar á viku' : 'Flettingar á dag'}</h2>
          {total ? (
            <svg class="traffic-chart" viewBox={`0 0 ${W} ${H + 4}`} role="img" aria-label={`Flettingar, ${r.label}, mest ${fmtNum(max)}`} preserveAspectRatio="none">
              {bars.map((b, i) => {
                const h = Math.round((b.views / max) * H);
                return <rect x={(i * bw + gap / 2).toFixed(1)} y={H - h} width={Math.max(1, bw - gap).toFixed(1)} height={Math.max(h, b.views ? 2 : 0)} rx="1"><title>{`${b.label}: ${fmtNum(b.views)} flettingar${path ? '' : `, ${fmtNum(b.visitors)} gestir`}`}</title></rect>;
              })}
              <line x1="0" x2={W} y1={H + 1} y2={H + 1} />
            </svg>
          ) : <p class="muted">Engar flettingar skráðar á tímabilinu.</p>}
          {total > 0 && <p class="help">{bars[0].label} til {dateLong(r.to)}. Mest {fmtNum(max)} flettingar {step > 1 ? 'á viku' : 'á dag'}. Haltu músinni yfir súlu til að sjá tölurnar.</p>}
        </section>
      );
    };

    const filter = (
      <form method="get" class="toolbar filter-bar" data-period-form>
        {tab && <input type="hidden" name="flipi" value={tab} />}
        {sida && <input type="hidden" name="sida" value={sida} />}
        <div class="fb-field"><label for="u-t">Tímabil</label>
          <select id="u-t" name="timabil">{PERIODS.map(([k, l]) => <option value={k} selected={k === r.key}>{l}</option>)}</select>
        </div>
        <div class="fb-field"><label for="u-fra">Frá</label><input id="u-fra" name="fra" type="date" value={r.from} max={today} /></div>
        <div class="fb-field"><label for="u-til">Til</label><input id="u-til" name="til" type="date" value={r.to} max={today} /></div>
        <button class="btn small">Sía</button>
      </form>
    );
    const tabs = (
      <nav class="subtabs" aria-label="Hlutar umferðar">
        {TABS.map(([k, l]) => <a href={`/stjorn/umferd?${k ? `flipi=${k}&` : ''}${qs}`} class={k === tab && !sida ? 'on' : undefined} aria-current={k === tab && !sida ? 'page' : undefined}>{l}</a>)}
      </nav>
    );
    const intro = <p class="lead">Flettingar og gestir á opna vefnum, {r.label}. Talið án vafrakaka og án þess að geyma IP-tölur: hver gestur er talinn einu sinni á dag. Vélmenni leitarvéla og vefumsjónin eru ekki talin.</p>;
    const shell = (body: Child) => page(c, 'Umferð', 'umferd', (
      <>
        <div class="title-row"><h1>Umferð um vefinn</h1></div>
        {intro}{filter}{tabs}{body}
      </>
    ), { error: c.req.query('villa') === 'tilvisun' ? 'Tilvísun var ekki vistuð. Skrifaðu nýja slóð á vefnum, t.d. /frettir, eða fulla slóð sem byrjar á https://.' : undefined });

    // ---------- Ein síða ----------
    if (sida) {
      const now = await totals(r.from, r.to, sida);
      const before = await totals(r.prevFrom, r.prevTo, sida);
      const title = (await titlesFor(db, [sida])).get(sida);
      const entries = await all<{ source: string; views: number }>(db, 'SELECT source, sum(views) AS views FROM stats_entries WHERE day BETWEEN ? AND ? AND path = ? GROUP BY source ORDER BY views DESC', r.from, r.to, sida);
      const entTotal = entries.reduce((s, x) => s + x.views, 0);
      const all404 = (await one<{ n: number }>(db, 'SELECT coalesce(sum(views), 0) AS n FROM stats_pages WHERE day BETWEEN ? AND ?', r.from, r.to))?.n ?? 0;
      return shell(
        <>
          <p><a href={`/stjorn/umferd?flipi=sidur&${qs}`}><Icon name="chevronLeft" />Allar síður</a></p>
          <div class="panel-head"><h2>{title ?? sida}</h2><a class="btn small ghost" href={sida} target="_blank"><Icon name="external" />Skoða á vef</a></div>
          <p class="muted">{sida} · {categoryOf(sida)}</p>
          <div class="kpi-row">
            <div class="kpi"><span>Flettingar</span><strong>{fmtNum(now.views)}</strong><small>{change(now.views, before.views)}</small></div>
            <div class="kpi"><span>Hlutfall af vefnum</span><strong>{share(now.views, all404)}</strong><small>af öllum flettingum</small></div>
            <div class="kpi"><span>Komu beint á síðuna</span><strong>{fmtNum(entTotal)}</strong><small>utan af vefnum (inngangur)</small></div>
          </div>
          {await dayChart(sida)}
          <section class="panel">
            <h2>Hvaðan komu þeir sem lentu á síðunni?</h2>
            <ShareTable head={['Uppruni', 'Heimsóknir']} rows={entries.map((x) => ({ label: x.source, n: x.views }))} total={entTotal} empty="Enginn kom beint á þessa síðu utan af vefnum á tímabilinu." />
          </section>
        </>,
      );
    }

    // ---------- Yfirlit ----------
    if (tab === '') {
      const now = await totals(r.from, r.to);
      const before = await totals(r.prevFrom, r.prevTo);
      const todayViews = (await one<{ n: number }>(db, 'SELECT coalesce(sum(views), 0) AS n FROM stats_pages WHERE day = ?', today))?.n ?? 0;
      const hours = new Map((await all<{ hour: number; views: number }>(db, 'SELECT hour, sum(views) AS views FROM stats_hours WHERE day BETWEEN ? AND ? GROUP BY hour', r.from, r.to)).map((x) => [x.hour, x.views]));
      const perDay = await all<{ day: string; views: number }>(db, 'SELECT day, sum(views) AS views FROM stats_pages WHERE day BETWEEN ? AND ? GROUP BY day', r.from, r.to);
      const wd = [0, 0, 0, 0, 0, 0, 0];
      for (const d of perDay) wd[new Date(d.day + 'T00:00:00Z').getUTCDay()] += d.views;
      const order = [1, 2, 3, 4, 5, 6, 0];
      const pages = await q.pages(db, r.from, r.to, 10);
      const titles = await titlesFor(db, pages.map((p) => p.path));
      const sources = (await q.sources(db, r.from, r.to)).slice(0, 10);
      const srcTotal = sources.reduce((s, x) => s + x.views, 0);
      const nf = (await one<{ n: number }>(db, 'SELECT coalesce(sum(hits), 0) AS n FROM stats_notfound WHERE day BETWEEN ? AND ?', r.from, r.to))?.n ?? 0;
      const zero = (await one<{ n: number }>(db, 'SELECT coalesce(sum(n), 0) AS n FROM stats_searches WHERE day BETWEEN ? AND ? AND results = 0', r.from, r.to))?.n ?? 0;
      const dl = (await one<{ n: number }>(db, 'SELECT coalesce(sum(n), 0) AS n FROM stats_downloads WHERE day BETWEEN ? AND ?', r.from, r.to))?.n ?? 0;
      const busiest = [...hours.entries()].sort((a, b) => b[1] - a[1])[0];
      return shell(
        <>
          <div class="kpi-row">
            <div class="kpi"><span>Flettingar</span><strong>{fmtNum(now.views)}</strong><small>{change(now.views, before.views)}</small></div>
            <div class="kpi"><span>Gestir</span><strong>{fmtNum(now.visitors.n)}</strong><small>{change(now.visitors.n, before.visitors.n)}</small></div>
            <div class="kpi"><span>Flettingar á gest</span><strong>{now.visitors.n ? (now.views / now.visitors.n).toFixed(1).replace('.', ',') : '0'}</strong><small>að meðaltali</small></div>
            <div class="kpi"><span>Í síma</span><strong>{pct(now.visitors.m, now.visitors.n)}%</strong><small>af gestum</small></div>
            <div class="kpi"><span>Í dag</span><strong>{fmtNum(todayViews)}</strong><small>flettingar hingað til</small></div>
          </div>
          <div class="kpi-row">
            <a class={nf ? 'kpi over' : 'kpi'} href={`/stjorn/umferd?flipi=villur&${qs}`}><span>Síður sem fundust ekki</span><strong>{fmtNum(nf)}</strong><small>skipti sem gestur lenti á 404</small></a>
            <a class="kpi" href={`/stjorn/umferd?flipi=leit&${qs}`}><span>Leitir án niðurstöðu</span><strong>{fmtNum(zero)}</strong><small>leitir sem skiluðu engu</small></a>
            <a class="kpi" href={`/stjorn/umferd?flipi=villur&${qs}#skjol`}><span>Skjöl sótt</span><strong>{fmtNum(dl)}</strong><small>PDF, Word og Excel</small></a>
            <div class="kpi"><span>Mest umferð</span><strong>{busiest ? `kl. ${busiest[0]}–${busiest[0] + 1}` : '–'}</strong><small>{busiest ? `${share(busiest[1], [...hours.values()].reduce((s, v) => s + v, 0))} flettinga á þeim tíma` : 'engin gögn enn'}</small></div>
          </div>
          {await dayChart()}
          <div class="traffic-grid">
            <section class="panel">
              <h2>Tími dags</h2>
              {hours.size ? <ColBars unit="flettingar" items={Array.from({ length: 24 }, (_, h) => ({ label: `Kl. ${h}–${h + 1}`, short: h % 3 === 0 ? String(h) : '', value: hours.get(h) ?? 0 }))} /> : <p class="muted">Engin gögn enn. Talning eftir klukkustundum hófst í desember 2026.</p>}
              <p class="help">Flettingar eftir klukkustund (íslenskur tími).</p>
            </section>
            <section class="panel">
              <h2>Vikudagar</h2>
              {perDay.length ? <ColBars unit="flettingar" items={order.map((d) => ({ label: WEEKDAYS[d], short: WEEKDAYS[d].slice(0, 3), value: wd[d] }))} /> : <p class="muted">Engar flettingar á tímabilinu.</p>}
              <p class="help">Samtals flettingar hvern vikudag á tímabilinu.</p>
            </section>
          </div>
          <div class="traffic-grid">
            <section class="panel">
              <PanelHead title="Vinsælustu síður"><a class="btn small ghost" href={`/stjorn/umferd?flipi=sidur&${qs}`}>Allar síður</a></PanelHead>
              <table class="tbl" data-no-cards>
                <thead><tr><th>Síða</th><th class="num">Flettingar</th><th class="num">Hlutfall</th></tr></thead>
                <tbody>{pages.length ? pages.map((p) => (
                  <tr><td><a href={`/stjorn/umferd?sida=${encodeURIComponent(p.path)}&${qs}`}>{titles.get(p.path) ?? p.path}</a></td><td class="num">{fmtNum(p.views)}</td><td class="num">{share(p.views, now.views)}</td></tr>
                )) : <tr><td colspan={3} class="muted">Engar flettingar enn.</td></tr>}</tbody>
              </table>
            </section>
            <section class="panel">
              <PanelHead title="Hvaðan koma gestir?"><a class="btn small ghost" href={`/stjorn/umferd?flipi=uppruni&${qs}`}>Nánar</a></PanelHead>
              <ShareTable head={['Uppruni', 'Heimsóknir']} rows={sources.map((s) => ({ label: s.source, n: s.views }))} total={srcTotal} empty="Engar heimsóknir enn." />
              <p class="help">„Beint“: slóðin slegin inn, bókamerki eða tengill úr tölvupósti eða smáforriti (t.d. Messenger).</p>
            </section>
          </div>
        </>,
      );
    }

    // ---------- Síður ----------
    if (tab === 'sidur') {
      const pages = await q.pages(db, r.from, r.to, 500);
      const prev = new Map((await all<{ path: string; views: number }>(db, 'SELECT path, sum(views) AS views FROM stats_pages WHERE day BETWEEN ? AND ? GROUP BY path', r.prevFrom, r.prevTo)).map((x) => [x.path, x.views]));
      const total = pages.reduce((s, p) => s + p.views, 0);
      const cats = new Map<string, { views: number; pages: number; before: number }>();
      for (const p of pages) { const k = categoryOf(p.path); const e = cats.get(k) ?? { views: 0, pages: 0, before: 0 }; e.views += p.views; e.pages++; cats.set(k, e); }
      for (const [path, v] of prev) { const e = cats.get(categoryOf(path)); if (e) e.before += v; }
      const top = pages.slice(0, 100);
      const titles = await titlesFor(db, top.map((p) => p.path));
      const rising = top.filter((p) => (prev.get(p.path) ?? 0) >= 5 || p.views >= 10).map((p) => ({ ...p, before: prev.get(p.path) ?? 0 }))
        .filter((p) => p.views > p.before).sort((a, b) => (b.views - b.before) - (a.views - a.before)).slice(0, 8);
      return shell(
        <>
          <div class="traffic-grid">
            <section class="panel">
              <PanelHead title="Eftir efnisflokkum"><CsvLink r={r} table="flokkar" /></PanelHead>
              <table class="tbl" data-no-cards>
                <thead><tr><th>Flokkur</th><th class="num">Síður</th><th class="num">Flettingar</th><th class="num">Hlutfall</th><th class="num">Breyting</th></tr></thead>
                <tbody>{cats.size ? [...cats.entries()].sort((a, b) => b[1].views - a[1].views).map(([k, v]) => (
                  <tr><td>{k}<span class="pct-bar"><i style={`width:${Math.max(1, pct(v.views, total))}%`} /></span></td><td class="num">{fmtNum(v.pages)}</td><td class="num">{fmtNum(v.views)}</td><td class="num">{share(v.views, total)}</td><td class="num">{delta(v.views, v.before)}</td></tr>
                )) : <tr><td colspan={5} class="muted">Engar flettingar á tímabilinu.</td></tr>}</tbody>
              </table>
            </section>
            <section class="panel">
              <h2>Á uppleið</h2>
              <table class="tbl" data-no-cards>
                <thead><tr><th>Síða</th><th class="num">Nú</th><th class="num">Áður</th></tr></thead>
                <tbody>{rising.length ? rising.map((p) => (
                  <tr><td><a href={`/stjorn/umferd?sida=${encodeURIComponent(p.path)}&${qs}`}>{titles.get(p.path) ?? p.path}</a></td><td class="num">{fmtNum(p.views)}</td><td class="num">{fmtNum(p.before)}</td></tr>
                )) : <tr><td colspan={3} class="muted">Engin síða hefur bætt verulega við sig frá fyrra tímabili.</td></tr>}</tbody>
              </table>
              <p class="help">Síður sem fengu flestar flettingar umfram fyrra tímabil af sömu lengd.</p>
            </section>
          </div>
          <section class="panel">
            <PanelHead title={`Allar síður (${fmtNum(pages.length)})`}><CsvLink r={r} table="sidur" /></PanelHead>
            <table class="tbl">
              <thead><tr><th>Síða</th><th>Flokkur</th><th class="num">Flettingar</th><th class="num">Hlutfall</th><th class="num">Fyrra tímabil</th><th class="num">Breyting</th></tr></thead>
              <tbody>{top.length ? top.map((p) => (
                <tr>
                  <td><a href={`/stjorn/umferd?sida=${encodeURIComponent(p.path)}&${qs}`}>{titles.get(p.path) ?? p.path}</a>{titles.has(p.path) && p.path !== '/' && <small class="muted path-sub">{p.path}</small>}</td>
                  <td>{categoryOf(p.path)}</td><td class="num">{fmtNum(p.views)}</td><td class="num">{share(p.views, total)}</td><td class="num">{fmtNum(prev.get(p.path) ?? 0)}</td><td class="num">{delta(p.views, prev.get(p.path) ?? 0)}</td>
                </tr>
              )) : <tr><td colspan={6} class="muted">Engar flettingar á tímabilinu.</td></tr>}</tbody>
            </table>
            {pages.length > top.length && <p class="help">Sýndar eru 100 mest skoðuðu síðurnar. Allar {fmtNum(pages.length)} eru í CSV-skránni.</p>}
          </section>
        </>,
      );
    }

    // ---------- Uppruni ----------
    if (tab === 'uppruni') {
      const sources = await q.sources(db, r.from, r.to);
      const srcTotal = sources.reduce((s, x) => s + x.views, 0);
      const entries = await q.entries(db, r.from, r.to);
      const titles = await titlesFor(db, entries.map((e) => e.path));
      const camps = await q.campaigns(db, r.from, r.to);
      return shell(
        <>
          <div class="traffic-grid">
            <section class="panel">
              <PanelHead title="Hvaðan koma gestir?"><CsvLink r={r} table="uppruni" /></PanelHead>
              <ShareTable head={['Uppruni', 'Heimsóknir']} rows={sources.map((s) => ({ label: s.source, n: s.views }))} total={srcTotal} empty="Engar heimsóknir á tímabilinu." />
              <p class="help">„Beint“: slóðin slegin inn, bókamerki eða tengill úr tölvupósti eða smáforriti (t.d. Messenger). „Fréttabréf“: smellt á tengil í pósti úr Samskiptum.</p>
            </section>
            <section class="panel">
              <PanelHead title="Fréttabréf"><CsvLink r={r} table="frettabref" /></PanelHead>
              <table class="tbl" data-no-cards>
                <thead><tr><th>Útsending</th><th>Send</th><th class="num">Heimsóknir</th></tr></thead>
                <tbody>{camps.length ? camps.map((k) => (
                  <tr><td>{k.subject ? <a href={`/stjorn/samskipti/${k.id}`}>{k.subject}</a> : `Útsending ${k.id}`}</td><td>{k.sent_at ? dateLong(k.sent_at.slice(0, 10)) : '–'}</td><td class="num">{fmtNum(k.views)}</td></tr>
                )) : <tr><td colspan={3} class="muted">Engar heimsóknir úr fréttabréfum á tímabilinu. Tenglar á vefinn í útsendingum eru merktir frá desember 2026.</td></tr>}</tbody>
              </table>
              <p class="help">Heimsóknir á vefinn sem hófust á tengli í útsendingu. Opnanir og smellir á aðra vefi eru á síðu útsendingarinnar.</p>
            </section>
          </div>
          <section class="panel">
            <PanelHead title="Inngangssíður eftir uppruna"><CsvLink r={r} table="inngangur" /></PanelHead>
            <p class="help">Síðan sem gestur lenti fyrst á þegar hann kom utan af vefnum.</p>
            <table class="tbl">
              <thead><tr><th>Uppruni</th><th>Síða</th><th class="num">Heimsóknir</th></tr></thead>
              <tbody>{entries.length ? entries.map((e) => (
                <tr><td>{e.source}</td><td><a href={`/stjorn/umferd?sida=${encodeURIComponent(e.path)}&${qs}`}>{titles.get(e.path) ?? e.path}</a></td><td class="num">{fmtNum(e.views)}</td></tr>
              )) : <tr><td colspan={3} class="muted">Engin gögn enn. Talning inngangssíðna hófst í desember 2026.</td></tr>}</tbody>
            </table>
          </section>
        </>,
      );
    }

    // ---------- Gestir og tæki ----------
    if (tab === 'gestir') {
      const [dev, br, os, co, net] = await Promise.all((['device', 'browser', 'os', 'country', 'network'] as const).map((k) => q.visitorsBy(db, k, r.from, r.to)));
      const cities = await q.cities(db, r.from, r.to);
      const cityLabel = (x: { city: string; country: string }) => (x.country === 'IS' || !x.country ? x.city : `${x.city} (${countryName(x.country)})`);
      const sum = (rows: { n: number }[]) => rows.reduce((s, x) => s + x.n, 0);
      const note = <p class="help">Hver gestur talinn einu sinni á dag. Gestir frá því fyrir desember 2026 eru ekki flokkaðir.</p>;
      return shell(
        <>
          <div class="traffic-grid">
            <section class="panel"><PanelHead title="Tæki"><CsvLink r={r} table="taeki" /></PanelHead><ShareTable head={['Tæki', 'Gestir']} rows={dev.map((x) => ({ label: x.k, n: x.n }))} total={sum(dev)} empty="Engin gögn enn." />{note}</section>
            <section class="panel"><h2>Vafrar</h2><ShareTable head={['Vafri', 'Gestir']} rows={br.map((x) => ({ label: x.k, n: x.n }))} total={sum(br)} empty="Engin gögn enn." /><p class="help">„Facebook-forrit“: síðan opnuð úr Facebook eða Messenger í símanum.</p></section>
            <section class="panel"><h2>Stýrikerfi</h2><ShareTable head={['Stýrikerfi', 'Gestir']} rows={os.map((x) => ({ label: x.k, n: x.n }))} total={sum(os)} empty="Engin gögn enn." /></section>
            <section class="panel"><h2>Lönd</h2><ShareTable head={['Land', 'Gestir']} rows={co.map((x) => ({ label: countryName(x.k), n: x.n }))} total={sum(co)} empty="Engin gögn enn." /><p class="help">Land eftir netþjónustu gestsins, eins og Cloudflare gefur það upp.</p></section>
            <section class="panel"><PanelHead title="Bæjarfélög"><CsvLink r={r} table="svaedi" /></PanelHead><ShareTable head={['Staður', 'Gestir']} rows={cities.map((x) => ({ label: cityLabel(x), n: x.n }))} total={sum(cities)} empty="Engin gögn enn. Talning bæjarfélaga hófst í desember 2026." /><p class="help">Áætlað út frá nettengingu. Í farsímaneti birtist oft Reykjavík, hvar sem gesturinn er staddur.</p></section>
            <section class="panel"><h2>Netkerfi og stofnanir</h2><ShareTable head={['Netkerfi', 'Gestir']} rows={net.map((x) => ({ label: x.k, n: x.n }))} total={sum(net)} empty="Engin gögn enn. Talning netkerfa hófst í desember 2026." /><p class="help">Netþjónusta eða stofnun sem gesturinn tengist um, t.d. Síminn, Nova eða skóli. Heimilistengingar sýna aðeins netþjónustuna.</p></section>
          </div>
        </>,
      );
    }

    // ---------- Leit ----------
    if (tab === 'leit') {
      const [terms, zero] = await Promise.all([q.searches(db, r.from, r.to, false), q.searches(db, r.from, r.to, true)]);
      const total = terms.reduce((s, x) => s + x.n, 0);
      return shell(
        <>
          <div class="kpi-row">
            <div class="kpi"><span>Leitir</span><strong>{fmtNum(total)}</strong><small>á tímabilinu</small></div>
            <div class="kpi"><span>Ólík leitarorð</span><strong>{fmtNum(terms.length)}{terms.length >= 100 ? '+' : ''}</strong><small>&nbsp;</small></div>
            <div class={zero.length ? 'kpi over' : 'kpi'}><span>Án niðurstöðu</span><strong>{share(zero.reduce((s, x) => s + x.n, 0), total)}</strong><small>leita skiluðu engu</small></div>
          </div>
          <div class="traffic-grid">
            <section class="panel">
              <PanelHead title="Leitir án niðurstöðu"><CsvLink r={r} table="leit-tom" /></PanelHead>
              <p class="help">Það sem fólk leitar að en finnur ekki. Vantar efni, eða er það kallað öðru nafni á vefnum?</p>
              <table class="tbl" data-no-cards>
                <thead><tr><th>Leitarorð</th><th class="num">Skipti</th><th>Síðast</th></tr></thead>
                <tbody>{zero.length ? zero.map((t) => (
                  <tr><td><a href={`/leit?q=${encodeURIComponent(t.term)}`} target="_blank">{t.term}</a></td><td class="num">{fmtNum(t.n)}</td><td>{dateLong(t.last)}</td></tr>
                )) : <tr><td colspan={3} class="muted">Engar leitir án niðurstöðu á tímabilinu.</td></tr>}</tbody>
              </table>
            </section>
            <section class="panel">
              <PanelHead title="Algengustu leitir"><CsvLink r={r} table="leit" /></PanelHead>
              <table class="tbl" data-no-cards>
                <thead><tr><th>Leitarorð</th><th class="num">Skipti</th><th class="num">Niðurstöður</th></tr></thead>
                <tbody>{terms.length ? terms.slice(0, 50).map((t) => (
                  <tr><td><a href={`/leit?q=${encodeURIComponent(t.term)}`} target="_blank">{t.term}</a></td><td class="num">{fmtNum(t.n)}</td><td class="num">{fmtNum(t.results)}</td></tr>
                )) : <tr><td colspan={3} class="muted">Engar leitir enn. Talning leita hófst í desember 2026.</td></tr>}</tbody>
              </table>
            </section>
          </div>
        </>,
      );
    }

    // ---------- Brotnir tenglar og skjöl ----------
    const [nf, dls] = await Promise.all([q.notfound(db, r.from, r.to), q.downloads(db, r.from, r.to)]);
    const open = nf.filter((x) => !x.redirect);
    const canRedirect = u.role === 'admin';
    return shell(
      <>
        <section class="panel">
          <PanelHead title="Síður sem fundust ekki"><CsvLink r={r} table="404" /></PanelHead>
          <p class="help">Gestir sem lentu á síðu sem er ekki til (404). Oft gamlir tenglar af eldri vef eða úr Facebook-færslum. {canRedirect ? 'Skráðu nýja slóð til að vísa gestum áfram á rétta síðu.' : 'Stjórnandi getur vísað slóðunum áfram á rétta síðu.'}</p>
          <table class="tbl">
            <thead><tr><th>Slóð</th><th class="num">Skipti</th><th>Síðast</th><th>Vísað frá</th>{canRedirect && <th>Vísa á</th>}</tr></thead>
            <tbody>{nf.length ? nf.map((x, i) => (
              <tr>
                <td class="path-cell">{x.path}</td><td class="num">{fmtNum(x.hits)}</td><td>{dateLong(x.last)}</td>
                <td>{x.refs ? x.refs.split(',').slice(0, 3).join(', ') : <span class="muted">Beint eða óþekkt</span>}</td>
                {canRedirect && <td>{x.redirect ? <span class="pill published">Vísað á {x.redirect}</span> : x.path.includes('?') ? <span class="muted">Slóð með fyrirspurn</span> : (
                  <form method="post" action="/stjorn/umferd/tilvisun" class="inline-form redirect-form">
                    <input type="hidden" name="old" value={x.path} />
                    <input type="hidden" name="back" value={qs} />
                    <label class="sr-only" for={`tv-${i}`}>Ný slóð fyrir {x.path}</label>
                    <input id={`tv-${i}`} name="new" type="text" placeholder="T.d. /frettir" required />
                    <button class="btn small">Vista</button>
                  </form>
                )}</td>}
              </tr>
            )) : <tr><td colspan={canRedirect ? 5 : 4} class="muted">Engar síður sem fundust ekki á tímabilinu. Talning hófst í desember 2026.</td></tr>}</tbody>
          </table>
          {nf.length > 0 && <p class="help">{fmtNum(open.length)} slóðir án tilvísunar.</p>}
        </section>
        <section class="panel" id="skjol">
          <PanelHead title="Niðurhal skjala"><CsvLink r={r} table="skjol" /></PanelHead>
          <p class="help">Hve oft skjöl (PDF, Word, Excel o.fl.) voru opnuð eða sótt. Myndir eru ekki taldar. Sami vafri sem opnar skjal aftur er yfirleitt ekki talinn aftur.</p>
          <table class="tbl">
            <thead><tr><th>Skjal</th><th class="num">Sótt</th></tr></thead>
            <tbody>{dls.length ? dls.map((d) => (
              <tr><td><a href={d.path} target="_blank">{d.title ?? decodeURIComponent(d.path.split('/').pop() ?? d.path)}</a></td><td class="num">{fmtNum(d.n)}</td></tr>
            )) : <tr><td colspan={2} class="muted">Engin skjöl sótt á tímabilinu. Talning hófst í desember 2026.</td></tr>}</tbody>
          </table>
        </section>
      </>,
    );
  });

  // Tilvísun af slóð sem fannst ekki á rétta síðu (aðeins stjórnendur)
  app.post('/umferd/tilvisun', async (c) => {
    const u = c.get('user')!;
    if (!allowed(c) || u.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const f = await c.req.formData();
    const old = String(f.get('old') ?? '').trim().replace(/^\/+|\/+$/g, '').slice(0, 200);
    let target = String(f.get('new') ?? '').trim().slice(0, 300);
    const back = String(f.get('back') ?? '').replace(/[^a-z0-9=&-]/gi, '').slice(0, 80);
    const go = (p: string) => c.redirect(`/stjorn/umferd?flipi=villur${back ? '&' + back : ''}&${p}`, 303);
    const fail = () => go('villa=tilvisun');
    if (!old || old.includes('?') || !target) return fail();
    if (/^https?:\/\//i.test(target)) {
      try { const t = new URL(target); if (t.origin === new URL(c.env.SITE_URL).origin) target = t.pathname + t.search + t.hash; else if (t.protocol !== 'https:') return fail(); } catch { return fail(); }
    } else if (!target.startsWith('/')) target = '/' + target;
    if (/\s/.test(target) || target.replace(/^\/+|\/+$/g, '') === old) return fail();
    await run(c.env.DB, 'INSERT OR REPLACE INTO redirects (old_key, new_path) VALUES (?, ?)', 'path:' + old, target);
    return go('m=tilvisun');
  });

  // Töflur sem CSV (semikomma, svo þær opnist beint í Excel á íslensku)
  app.get('/umferd/csv', async (c) => {
    if (!allowed(c)) return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const db = c.env.DB;
    const r = rangeOf(c);
    const t = c.req.query('tafla') ?? '';
    let head: string[] = [], rows: unknown[][] = [];
    if (t === 'sidur' || t === 'flokkar') {
      const pages = await q.pages(db, r.from, r.to, 5000);
      const prev = new Map((await all<{ path: string; views: number }>(db, 'SELECT path, sum(views) AS views FROM stats_pages WHERE day BETWEEN ? AND ? GROUP BY path', r.prevFrom, r.prevTo)).map((x) => [x.path, x.views]));
      if (t === 'sidur') {
        const titles = await titlesFor(db, pages.map((p) => p.path));
        head = ['Slóð', 'Titill', 'Flokkur', 'Flettingar', 'Fyrra tímabil'];
        rows = pages.map((p) => [p.path, titles.get(p.path) ?? '', categoryOf(p.path), p.views, prev.get(p.path) ?? 0]);
      } else {
        const cats = new Map<string, [number, number, number]>();
        for (const p of pages) { const e = cats.get(categoryOf(p.path)) ?? [0, 0, 0]; e[0]++; e[1] += p.views; cats.set(categoryOf(p.path), e); }
        for (const [path, v] of prev) { const e = cats.get(categoryOf(path)); if (e) e[2] += v; }
        head = ['Flokkur', 'Síður', 'Flettingar', 'Fyrra tímabil'];
        rows = [...cats.entries()].sort((a, b) => b[1][1] - a[1][1]).map(([k, v]) => [k, ...v]);
      }
    } else if (t === 'uppruni') { head = ['Uppruni', 'Heimsóknir']; rows = (await q.sources(db, r.from, r.to)).map((x) => [x.source, x.views]); }
    else if (t === 'inngangur') { head = ['Uppruni', 'Slóð', 'Heimsóknir']; rows = (await q.entries(db, r.from, r.to)).map((x) => [x.source, x.path, x.views]); }
    else if (t === 'frettabref') { head = ['Útsending', 'Send', 'Heimsóknir']; rows = (await q.campaigns(db, r.from, r.to)).map((x) => [x.subject ?? `Útsending ${x.id}`, x.sent_at?.slice(0, 10) ?? '', x.views]); }
    else if (t === 'taeki') {
      head = ['Flokkur', 'Gildi', 'Gestir'];
      for (const [k, l] of [['device', 'Tæki'], ['browser', 'Vafri'], ['os', 'Stýrikerfi'], ['country', 'Land'], ['network', 'Netkerfi']] as const) rows.push(...(await q.visitorsBy(db, k, r.from, r.to)).map((x) => [l, k === 'country' ? countryName(x.k) : x.k, x.n]));
    } else if (t === 'svaedi') { head = ['Staður', 'Land', 'Gestir']; rows = (await q.cities(db, r.from, r.to)).map((x) => [x.city, countryName(x.country), x.n]); }
    else if (t === 'leit' || t === 'leit-tom') { head = ['Leitarorð', 'Skipti', 'Niðurstöður', 'Síðast']; rows = (await q.searches(db, r.from, r.to, t === 'leit-tom')).map((x) => [x.term, x.n, x.results, x.last]); }
    else if (t === '404') { head = ['Slóð', 'Skipti', 'Síðast', 'Vísað frá', 'Tilvísun']; rows = (await q.notfound(db, r.from, r.to)).map((x) => [x.path, x.hits, x.last, x.refs ?? '', x.redirect ?? '']); }
    else if (t === 'skjol') { head = ['Skjal', 'Slóð', 'Sótt']; rows = (await q.downloads(db, r.from, r.to)).map((x) => [x.title ?? '', x.path, x.n]); }
    else return c.text('Óþekkt tafla', 404);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="umferd-${t}-${r.from}-${r.to}.csv"`);
    c.header('Cache-Control', 'no-store');
    return c.body(toCsv(head, rows));
  });
}
