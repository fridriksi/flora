// Erlendar útgáfur vefsins (/en og /pl): yfirlit yfir þýðingar, „Þýða allan vefinn“ og handvirkar leiðréttingar.
// Þýðingin sjálf er í src/i18n.ts. Aðeins stjórnendur; viðbæturnar „Enskur vefur“ og „Pólskur vefur“ (master-síðan) stýra aðgangi.
// Pólska síðan sýnir líka enska bakþýðingu og athugasemdir sjálfvirku yfirferðarinnar, og þar má samþykkja þýðingar.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { type AppEnv, all, one, run, fmtNum, dateTime, sanitizeHtml } from '../lib';
import { featureFlags, masterOf } from '../features';
import { sitePaths, warmLang, enPath, enqueue, queueSize, backTranslate, LANGS, LANG_UI, langPath, type Lang } from '../i18n';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;
type Tr = { h: string; src: string; t: string; back: string; issue: string; reviewed: number; edited: number; updated_at: string };
const PER_PAGE = 50;
const plain = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

const CFG = {
  en: { base: 'enska', tab: 'Enska', title: 'Enskur vefur', name: 'Enska', nameGen: 'ensku', table: 'translations', col: 'en' },
  pl: { base: 'polska', tab: 'Pólska', title: 'Pólskur vefur', name: 'Pólska', nameGen: 'pólsku', table: 'translations_pl', col: 'pl' },
} as const;

export function registerEnska(app: Hono<AppEnv>, page: PageFn) {
  // Tungumál: einn flipi í valmynd vefumsjónar; fyrsta útgáfan sem notandinn hefur aðgang að opnast
  app.get('/tungumal', async (c) => {
    if (c.get('user')?.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const tabs = await langTabs(c);
    return c.redirect(`/stjorn/${CFG[tabs[0] ?? 'en'].base}`);
  });
  for (const lang of LANGS) registerLang(app, page, lang);
}

/** Útgáfur sem notandinn sér: virkar, eða allar fyrir master (sem getur prófað meðan slökkt er) */
async function langTabs(c: Context<AppEnv>): Promise<Lang[]> {
  const flags = await featureFlags(c.env.DB);
  const master = masterOf(c);
  return LANGS.filter((l) => master || flags[LANG_UI[l].feature]);
}

/** Flipar efst á síðu hvers tungumáls */
async function langNav(c: Context<AppEnv>, on: Lang) {
  const flags = await featureFlags(c.env.DB);
  const tabs = await langTabs(c);
  return (
    <nav class="subtabs">{tabs.map((l) => (
      <a href={`/stjorn/${CFG[l].base}`} class={l === on ? 'on' : undefined} aria-current={l === on ? 'page' : undefined}>{CFG[l].tab}{flags[LANG_UI[l].feature] ? '' : ' (óvirkt)'}</a>
    ))}</nav>
  );
}

function registerLang(app: Hono<AppEnv>, page: PageFn, lang: Lang) {
  const K = CFG[lang];
  const base = '/' + K.base;
  const admin = `/stjorn/${K.base}`;
  const pl = lang === 'pl';
  const sel = `h, src, ${K.col} AS t, ${pl ? 'back, issue, reviewed' : "'' AS back, '' AS issue, 0 AS reviewed"}, edited, updated_at`;
  const guard = async (c: Context<AppEnv>, next: () => Promise<void>) => (c.get('user')?.role === 'admin' ? next() : c.text('Þú hefur ekki aðgang að þessu.', 403));
  app.use(base, guard);
  app.use(base + '/*', guard);

  app.get(base, async (c) => {
    const db = c.env.DB;
    const on = (await featureFlags(db))[LANG_UI[lang].feature];
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    const shows = pl ? ['breytt', 'athugasemd', 'osamthykkt', 'samthykkt'] : ['breytt'];
    const only = shows.includes(c.req.query('synd') ?? '') ? c.req.query('synd')! : '';
    const pg = Math.max(1, Number(c.req.query('s')) || 1);
    const where: string[] = [], params: unknown[] = [];
    if (q) { where.push(`(src LIKE ? OR ${K.col} LIKE ?${pl ? ' OR back LIKE ?' : ''})`); params.push(`%${q}%`, `%${q}%`, ...(pl ? [`%${q}%`] : [])); }
    if (only === 'breytt') where.push('edited = 1');
    if (only === 'athugasemd') where.push("issue <> '' AND reviewed = 0");
    if (only === 'osamthykkt') where.push('reviewed = 0');
    if (only === 'samthykkt') where.push('reviewed = 1');
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const stats = await one<{ n: number; e: number; i: number; r: number }>(db, `SELECT count(*) AS n, coalesce(sum(edited), 0) AS e, ${pl ? "coalesce(sum(issue <> '' AND reviewed = 0), 0) AS i, coalesce(sum(reviewed), 0) AS r" : '0 AS i, 0 AS r'} FROM ${K.table}`);
    const rows = await all<Tr>(db, `SELECT ${sel} FROM ${K.table} ${w} ORDER BY updated_at DESC, rowid DESC LIMIT ? OFFSET ?`, ...params, PER_PAGE + 1, (pg - 1) * PER_PAGE);
    const queued = pl ? await queueSize(c.env, lang) : 0;
    const more = rows.length > PER_PAGE;
    const link = (s: number) => `${admin}?` + new URLSearchParams({ ...(q ? { q } : {}), ...(only ? { synd: only } : {}), ...(s > 1 ? { s: String(s) } : {}) });
    const flash = c.req.query('m');
    const nav = await langNav(c, lang);
    const msg: Record<string, string> = {
      vistad: 'Þýðingin var vistuð.',
      samthykkt: 'Þýðingin var samþykkt.',
      eytt: 'Þýðingunni var eytt. Textinn verður þýddur upp á nýtt næst þegar síðan er opnuð.',
      rod: 'Allar síður vefsins eru komnar í biðröð og þýðast á næstu mínútum. Endurhlaðið síðuna til að sjá stöðuna.',
    };
    return page(c, K.title, K.base, (
      <>
        <p class="crumbs"><a href="/stjorn">Vefumsjón</a> / <a href="/stjorn/tungumal">Tungumál</a> / {K.title}</p>
        <h1>Tungumál</h1>
        {nav}
        <h2>{K.title} {on ? <span class="pill published">Virkur</span> : <span class="pill draft">Slökkt (aðeins master sér hann)</span>}</h2>
        {flash && <div class="flash ok" role="status">{msg[flash] ?? flash}</div>}
        {pl
          ? <p class="lead">Allur vefurinn er til á pólsku undir <a href="/pl" target="_blank">/pl</a>, og pólski fáninn í valmyndinni skiptir um mál. Hver texti er þýddur í tveimur skrefum: fyrst úr íslensku og svo fer sjálfvirk yfirferð yfir þýðinguna, ber hana saman við íslenskuna og lagar villur. Enska bakþýðingin sýnir hvað pólski textinn segir, svo hægt sé að athuga merkinguna án þess að kunna pólsku. Best er að láta pólskumælandi manneskju fara yfir og samþykkja þýðingarnar.</p>
          : <p class="lead">Allur vefurinn er til á ensku undir <a href="/en" target="_blank">/en</a>, og breski fáninn í valmyndinni skiptir á milli mála. Hver texti er þýddur sjálfkrafa með gervigreind einu sinni og þýðingin geymd. Nýjar síður og fréttir þýðast um leið og þær eru vistaðar. Hér má laga þýðingar sem eru ekki nógu góðar.</p>}
        <div class="kpi-row">
          <div class="kpi"><span>Þýddir textar</span><strong>{fmtNum(stats?.n ?? 0)}</strong><small>Fyrirsagnir, málsgreinar, hnappar o.fl.</small></div>
          {pl && <div class="kpi"><span>Yfirferð lagaði</span><strong>{fmtNum(stats?.i ?? 0)}</strong><small>Fyrsta þýðingin var röng og var löguð; gott að skoða</small></div>}
          {pl && <div class="kpi"><span>Samþykktar</span><strong>{fmtNum(stats?.r ?? 0)}</strong><small>Manneskja hefur farið yfir</small></div>}
          <div class="kpi"><span>Lagfærðar þýðingar</span><strong>{fmtNum(stats?.e ?? 0)}</strong><small>Breytt handvirkt, haldast óbreyttar</small></div>
          {pl && <div class="kpi"><span>Síður í biðröð</span><strong>{fmtNum(queued)}</strong><small>Þýðast á næstu mínútum</small></div>}
        </div>
        <section class="panel">
          <h2>Þýða allan vefinn</h2>
          {pl ? <>
            <p class="help">Setur allar síður vefsins (vefkortið) í biðröð. Þær þýðast í bakgrunni á næstu mínútum, hvort sem þessi síða er opin eða ekki. Fyrsta sinn tekur það um klukkustund; eftir það þýðist aðeins nýtt efni.</p>
            <form method="post" action={`${admin}/allt`} class="btn-row"><button class="btn">Þýða allan vefinn</button> <a class="btn ghost" href="/pl" target="_blank">Skoða pólska vefinn</a></form>
          </> : <>
            <p class="help">Fer í gegnum allar síður vefsins (vefkortið) og þýðir texta sem hefur ekki verið þýddur. Það tekur nokkrar mínútur í fyrsta sinn; eftir það þýðist aðeins nýtt efni. Hafðu síðuna opna á meðan.</p>
            <p class="btn-row"><button type="button" class="btn" data-en-all>Þýða allan vefinn</button> <a class="btn ghost" href="/en" target="_blank">Skoða enska vefinn</a></p>
            <p class="help" data-en-status role="status" aria-live="polite"></p>
          </>}
        </section>
        <section class="panel">
          <h2>Þýðingar</h2>
          <form method="get" class="toolbar filter-bar">
            <div class="fb-field"><label for="tr-q">Leit</label><input id="tr-q" name="q" type="search" value={q} placeholder={`Íslenskur eða ${pl ? 'pólskur' : 'enskur'} texti`} /></div>
            <div class="fb-field"><label for="tr-s">Sýna</label>
              <select id="tr-s" name="synd" data-autosubmit>
                <option value="">Allar þýðingar</option>
                {pl && <option value="athugasemd" selected={only === 'athugasemd'}>Lagaðar í yfirferð (ósamþykktar)</option>}
                {pl && <option value="osamthykkt" selected={only === 'osamthykkt'}>Ósamþykktar</option>}
                {pl && <option value="samthykkt" selected={only === 'samthykkt'}>Samþykktar</option>}
                <option value="breytt" selected={only === 'breytt'}>Aðeins lagfærðar</option>
              </select>
            </div>
            <button class="btn small">Leita</button>
          </form>
          {rows.length === 0 ? <p class="help">{q || only ? 'Engar þýðingar fundust.' : 'Engar þýðingar enn. Smelltu á „Þýða allan vefinn“.'}</p> : (
            <div class="table-wrap"><table class="tbl">
              <thead><tr><th>Íslenska</th><th>{K.name}</th>{pl && <th>Bakþýðing (enska)</th>}<th>Uppfært</th><th></th></tr></thead>
              <tbody>{rows.slice(0, PER_PAGE).map((r) => (
                <tr>
                  <td>{plain(r.src).slice(0, 220)}</td>
                  <td lang={lang}>{plain(r.t).slice(0, 220)} {r.edited ? <span class="pill published">Lagfært</span> : null}{r.reviewed ? <span class="pill published">Samþykkt</span> : null}</td>
                  {pl && <td>{plain(r.back).slice(0, 220)}{r.issue && !r.reviewed ? <> <span class="pill pending" title={r.issue}>Lagað í yfirferð</span></> : null}</td>}
                  <td>{dateTime(r.updated_at)}</td>
                  <td><a href={`${admin}/${r.h}`}>{pl && !r.reviewed ? 'Skoða' : 'Breyta'}</a></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {(pg > 1 || more) && <p class="btn-row">{pg > 1 && <a class="btn ghost small" href={link(pg - 1)}>Fyrri síða</a>}{more && <a class="btn ghost small" href={link(pg + 1)}>Næsta síða</a>}</p>}
        </section>
      </>
    ));
  });

  // Slóðir allra síðna (fyrir „Þýða allan vefinn“)
  app.get(base + '/slodir', async (c) => c.json(await sitePaths(c.env, c.executionCtx as unknown as ExecutionContext)));

  // Þýðir eina síðu (sækir þýddu útgáfuna)
  app.post(base + '/thyda', async (c) => {
    const path = String((await c.req.parseBody()).path ?? '');
    if (!path.startsWith('/') || path.startsWith('//')) return c.json({ error: 'Ógild slóð' }, 400);
    return c.json({ n: await warmLang(c.env, c.executionCtx as unknown as ExecutionContext, lang, path) });
  });

  // Allar síður í biðröð (pólska: þýðing með yfirferð tekur of langan tíma til að bíða eftir í vafra)
  app.post(base + '/allt', async (c) => {
    const paths = await sitePaths(c.env, c.executionCtx as unknown as ExecutionContext);
    for (const p of paths) await enqueue(c.env, lang, p);
    return c.redirect(`${admin}?m=rod`);
  });

  app.get(base + '/:h{[0-9a-f]{64}}', async (c) => {
    const r = await one<Tr>(c.env.DB, `SELECT ${sel} FROM ${K.table} WHERE h = ?`, c.req.param('h'));
    if (!r) return page(c, 'Fannst ekki', K.base, <><h1>Fannst ekki</h1><p><a href={admin}>Til baka</a></p></>, { status: 404 });
    const html = /<[a-z]/i.test(r.src);
    return page(c, 'Breyta þýðingu', K.base, (
      <>
        <p class="crumbs"><a href="/stjorn">Vefumsjón</a> / <a href="/stjorn/tungumal">Tungumál</a> / <a href={admin}>{K.title}</a> / Breyta þýðingu</p>
        <h1>{pl ? 'Þýðing' : 'Breyta þýðingu'} {r.reviewed ? <span class="pill published">Samþykkt</span> : null}</h1>
        {pl && r.issue && <div class="flash warn" role="status">Sjálfvirka yfirferðin lagaði fyrstu þýðinguna: {r.issue}</div>}
        <form method="post" class="form-grid">
          <div class="field wide"><span class="label">Íslenska</span><div>{raw(sanitizeHtml(r.src))}</div></div>
          {pl && <div class="field wide"><span class="label">Bakþýðing pólska textans (enska)</span><div>{r.back ? r.back : <span class="help">Engin bakþýðing.</span>}</div><p class="help">Svona skilur gervigreindin pólska textann. Ef merkingin er sú sama og í íslenskunni er þýðingin líklega rétt.</p></div>}
          <div class="field wide"><label for={K.col}>{K.name}</label>
            <textarea id={K.col} name="t" lang={lang} rows={Math.min(14, 3 + Math.ceil(r.t.length / 90))} required>{r.t}</textarea>
            <p class="help">{html ? 'Textinn inniheldur HTML-merki (t.d. <strong> eða tengla). Haltu þeim óbreyttum og breyttu aðeins textanum á milli.' : `Þýðingin birtist alls staðar þar sem íslenski textinn kemur fyrir á vefnum.${pl ? ' Eftir vistun er ný bakþýðing búin til.' : ''}`}</p>
          </div>
          <div class="form-actions">
            <button class="btn">Vista{pl ? ' og samþykkja' : ''}</button>
            <a class="btn ghost" href={admin}>Hætta við</a>
          </div>
        </form>
        {pl && !r.reviewed && <form method="post" action={`${admin}/${r.h}/samthykkja`} class="btn-row"><button class="btn ghost">Samþykkja óbreytta</button></form>}
        <form method="post" action={`${admin}/${r.h}/eyda`} class="danger-zone" data-confirm="Eyða þýðingunni? Textinn verður þýddur sjálfkrafa upp á nýtt.">
          <button class="btn danger">Þýða upp á nýtt</button>
        </form>
      </>
    ));
  });

  app.post(base + '/:h{[0-9a-f]{64}}', async (c) => {
    const t = String((await c.req.parseBody()).t ?? '').trim();
    if (!t) return c.redirect(admin);
    if (pl) {
      const back = await backTranslate(c.env, t).catch(() => '');
      await run(c.env.DB, "UPDATE translations_pl SET pl = ?, back = ?, issue = '', edited = 1, reviewed = 1, updated_at = datetime('now') WHERE h = ?", t, back, c.req.param('h'));
    } else await run(c.env.DB, "UPDATE translations SET en = ?, edited = 1, updated_at = datetime('now') WHERE h = ?", t, c.req.param('h'));
    return c.redirect(`${admin}?m=vistad`);
  });

  if (pl) app.post(base + '/:h{[0-9a-f]{64}}/samthykkja', async (c) => {
    await run(c.env.DB, "UPDATE translations_pl SET reviewed = 1, updated_at = datetime('now') WHERE h = ?", c.req.param('h'));
    // Næsta ósamþykkta þýðing sem yfirferðin lagaði, svo hægt sé að fara yfir þær hverja á eftir annarri
    const next = await one<{ h: string }>(c.env.DB, "SELECT h FROM translations_pl WHERE reviewed = 0 AND issue <> '' ORDER BY updated_at DESC, rowid DESC LIMIT 1");
    return c.redirect(next ? `${admin}/${next.h}` : `${admin}?m=samthykkt`);
  });

  app.post(base + '/:h{[0-9a-f]{64}}/eyda', async (c) => {
    await run(c.env.DB, `DELETE FROM ${K.table} WHERE h = ?`, c.req.param('h'));
    return c.redirect(`${admin}?m=eytt`);
  });
}

/** Eftir vistun í vefumsjón: þýddar útgáfur síðunnar búnar til (ef viðkomandi útgáfa er virk).
 *  Enska er þýdd strax; pólska fer í biðröð því yfirferðin tekur lengri tíma en bakgrunnsvinna má taka. */
export async function warmAfterSave(c: Context<AppEnv>, path: string | null | undefined) {
  if (!path) return;
  const flags = await featureFlags(c.env.DB);
  for (const lang of LANGS) {
    if (!flags[LANG_UI[lang].feature]) continue;
    if (lang === 'pl') { await enqueue(c.env, 'pl', path); continue; }
    try { c.executionCtx.waitUntil(warmLang(c.env, c.executionCtx as unknown as ExecutionContext, lang, path)); } catch { /* engin executionCtx í prófunum */ }
  }
}
export { enPath, langPath };
