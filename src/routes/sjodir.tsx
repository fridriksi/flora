// Sjóðir og úthlutun til deilda skv. úthlutunarreglum aðalstjórnar Hamars:
// yfirlit og fjárhagsáætlun, umsóknir deilda, Barna- og unglingasjóður og forsendur úthlutunar
import { Hono, type Context } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, type User, all, one, run, dateLong, fmtNum, slugify, setSetting, getSetting, fmtKennitala, fmtBankAccount } from '../lib';
import { notifyAdmins } from '../mail';
import { Icon } from '../views/icons';
import { featureFlags } from '../features';
import {
  FUNDS, APPLY_FUNDS, RULE_SPLIT, TRAVEL, PAYOUTS, fundByKey, maxAmount, payoutRules, deadline, barnaShares,
} from '../sjodir';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;

/** Aðalstjórn: stjórnandi eða ritstjóri með hlutverk sem nær yfir umsóknir */
const isBoard = (u: User) => u.role === 'admin' || (u.role === 'editor' && !!u.areas?.includes('umsoknir'));
const kr = (n: number | null | undefined) => `${fmtNum(Math.round(n ?? 0))} kr.`;
const pctTxt = (x: number) => `${(x * 100).toFixed(2).replace('.', ',')}%`;
const toInt = (v: unknown) => Math.max(0, Math.round(Number(String(v ?? '').replace(/[^\d]/g, '')) || 0));
const thisYear = () => new Date().getUTCFullYear();
const STATUS: Record<string, [string, string]> = { ny: ['Í vinnslu', 'pending'], samthykkt: ['Samþykkt', 'published'], hafnad: ['Hafnað', 'rejected'] };

type Req = {
  id: number; year: number; fund: string; club_id: number | null; club: string | null; title: string; description: string; travel: string;
  cost: number; amount: number; max_amount: number | null; files: string; status: string; awarded: number; decision_note: string;
  paid_at: string | null; created_at: string; decided_at: string | null;
};
type FileRef = { key: string; name: string; type: string };
const FILE_TYPES = /^(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/vnd\.ms-excel|image\/(jpeg|png|heic))$/;

/** Flipar aðalstjórnar í Styrkjum og úthlutun: sjóðir og umsóknir deilda, og umsóknir sem berast af vefnum */
export const GrantTabs = ({ on, y, web = true }: { on: string; y?: number; web?: boolean }) => {
  const q = y ? `?ar=${y}` : '';
  const tabs: [string, string, string][] = [
    ['', 'Yfirlit', `/stjorn/sjodir${q}`],
    ['umsoknir', 'Umsóknir deilda', `/stjorn/sjodir/umsoknir${q}`],
    ['barna', 'Barna- og unglingasjóður', `/stjorn/sjodir/barna${q}`],
    ['forsendur', 'Forsendur deilda', `/stjorn/sjodir/forsendur${q}`],
  ];
  if (web) tabs.push(['vefur', 'Umsóknir af vef', '/stjorn/umsoknir']);
  return <nav class="subtabs">{tabs.map(([k, l, href]) => <a href={href} class={on === k ? 'on' : undefined}>{l}</a>)}</nav>;
};

export function sjodirRoutes(page: PageFn) {
  const app = new Hono<AppEnv>();

  // Aðeins aðalstjórn og deildir (deildaraðgangur sér aðeins eigin deild)
  app.use('*', async (c, next) => {
    const u = c.get('user')!;
    if (!isBoard(u) && !(u.role === 'club' && u.club_id)) return c.text('Aðeins aðalstjórn og deildir hafa aðgang að sjóðum félagsins.', 403);
    webOn.set(c.req.raw, (await featureFlags(c.env.DB)).umsoknir);
    await next();
  });

  const year = (c: Context<AppEnv>) => { const y = Number(c.req.query('ar')); return y >= 2000 && y <= 2100 ? y : thisYear(); };
  const clubsOf = (db: D1Database) => all<{ id: number; name: string }>(db, 'SELECT id, name FROM clubs ORDER BY name');

  // Greiðsluupplýsingar eru skráðar á deildina sjálfa (Deildir í vefumsjón) og sóttar þaðan alls staðar í sjóðum
  type Pay = { id: number; kennitala: string; bank_account: string };
  const payOf = (db: D1Database, clubId: number) => one<Pay>(db, 'SELECT id, kennitala, bank_account FROM clubs WHERE id = ?', clubId);
  const PayInfo = ({ pay }: { pay: Pay | null }) => !pay ? null : (
    <span class="pay-info">
      {pay.bank_account ? <>Reikningur <strong>{pay.bank_account}</strong></> : <span class="pill pending">Reikning vantar</span>}
      {' · '}
      {pay.kennitala ? <>kt. <strong>{pay.kennitala}</strong></> : <span class="pill pending">Kennitölu vantar</span>}
      {' · '}<a href={`/stjorn/deildir/${pay.id}`}>{pay.bank_account && pay.kennitala ? 'Breyta' : 'Skrá á deildina'}</a>
    </span>
  );

  // Flipinn „Umsóknir af vef“ aðeins ef sú viðbót er virk (geymt fyrir hverja beiðni)
  const webOn = new WeakMap<Request, boolean>();
  const Tabs = ({ on, y, board, web }: { on: string; y: number; board: boolean; web?: boolean }) => board
    ? <GrantTabs on={on} y={y} web={!!web} />
    : (
      <nav class="subtabs">
        {[['', 'Yfirlit'], ['umsoknir', 'Umsóknir'], ['barna', 'Barna- og unglingasjóður'], ['forsendur', 'Forsendur']].map(([k, l]) =>
          <a href={`/stjorn/sjodir${k ? '/' + k : ''}?ar=${y}`} class={on === k ? 'on' : undefined}>{l}</a>)}
      </nav>
    );
  /** Úthlutunarár sem eru til í kerfinu (auk yfirstandandi árs), nýjast fyrst */
  async function yearsOf(db: D1Database) {
    const r = await all<{ year: number }>(db, `SELECT year FROM fund_years UNION SELECT year FROM fund_requests UNION SELECT year FROM fund_awards UNION SELECT year FROM fund_reports`);
    return [...new Set([thisYear(), ...r.map((x) => x.year)])].sort((a, b) => b - a);
  }
  const YearPick = ({ y, years, extra }: { y: number; years: number[]; extra?: Child }) => (
    <form method="get" class="toolbar filter-bar">
      <div class="fb-field"><label for="s-ar">Úthlutunarár</label><select id="s-ar" name="ar" data-autosubmit>
        {[...new Set([y, ...years])].sort((a, b) => b - a).map((v) => <option value={String(v)} selected={v === y}>{v}</option>)}
      </select></div>
      {extra}
    </form>
  );

  /** Úthlutað á árinu eftir sjóðum: samþykktar umsóknir + bein úthlutun + staðfestar útborganir */
  async function awardedBy(db: D1Database, y: number, clubId?: number) {
    const cf = clubId ? ' AND club_id = ?' : '';
    const p = clubId ? [y, clubId] : [y];
    const a = await all<{ fund: string; n: number }>(db, `SELECT fund, SUM(awarded) AS n FROM fund_requests WHERE year = ? AND status = 'samthykkt'${cf} GROUP BY fund`, ...p);
    const b = await all<{ fund: string; n: number }>(db, `SELECT fund, SUM(amount) AS n FROM fund_awards WHERE year = ?${cf} GROUP BY fund`, ...p);
    const out: Record<string, number> = {};
    for (const r of [...a, ...b]) out[r.fund] = (out[r.fund] ?? 0) + (r.n ?? 0);
    return out;
  }

  // ---------- Yfirlit ----------
  app.get('/', async (c) => {
    const user = c.get('user')!;
    const db = c.env.DB;
    const y = year(c);
    const board = isBoard(user);
    const msg = c.req.query('m');
    if (!board) {
      const club = await one<{ name: string }>(db, 'SELECT name FROM clubs WHERE id = ?', user.club_id);
      const got = await awardedBy(db, y, user.club_id!);
      const reqs = await all<Req>(db, 'SELECT r.*, NULL AS club FROM fund_requests r WHERE club_id = ? AND year = ? ORDER BY created_at DESC', user.club_id, y);
      return page(c, 'Sjóðir Hamars', 'sjodir', (
        <>
          <div class="title-row"><h1>Sjóðir Hamars</h1><a class="btn" href={`/stjorn/sjodir/umsoknir/ny?ar=${y}`}>Ný umsókn</a></div>
          <Tabs on="" y={y} board={false} />
          {msg && <div class="flash ok" role="status">{msg}</div>}
          <p class="lead">Aðalstjórn úthlutar úr sjóðum félagsins til deilda samkvæmt <a href="/felagid/styrkir#uthlutunarreglur">úthlutunarreglum</a>. Hér sækir {club?.name ?? 'deildin'} um styrki og skilar gögnum í Barna- og unglingasjóð.</p>
          <YearPick y={y} years={await yearsOf(db)} />
          <table class="tbl">
            <thead><tr><th>Sjóður</th><th>Hvernig er úthlutað</th><th class="num">Úthlutað {y}</th></tr></thead>
            <tbody>{FUNDS.map((f) => (
              <tr><td><strong>{f.name}</strong></td><td class="muted small">{f.rule}</td><td class="num">{kr(got[f.key])}</td></tr>
            ))}</tbody>
            <tfoot><tr><th colspan={2}>Samtals</th><th class="num">{kr(Object.values(got).reduce((s, n) => s + n, 0))}</th></tr></tfoot>
          </table>
          <h2>Umsóknir {y}</h2>
          <ReqTable rows={reqs} board={false} />
        </>
      ));
    }
    if (!c.req.query('ar')) return yearList(c);
    const years = await all<{ year: number; fund: string; budget: number; carry: number; actual: number | null }>(db, 'SELECT year, fund, budget, carry, actual FROM fund_years WHERE year BETWEEN ? AND ?', y - 2, y);
    const cell = (yy: number, f: string) => years.find((r) => r.year === yy && r.fund === f);
    const got = await awardedBy(db, y);
    const prev = [y - 1, y - 2];
    const prevGot = { [y - 1]: await awardedBy(db, y - 1), [y - 2]: await awardedBy(db, y - 2) };
    const used = (yy: number, f: string) => cell(yy, f)?.actual ?? (yy === y ? got[f] : prevGot[yy]?.[f]) ?? 0;
    const budget = (f: string) => cell(y, f)?.budget ?? 0;
    const carry = (f: string) => cell(y, f)?.carry ?? 0;
    const totalBudget = FUNDS.reduce((s, f) => s + budget(f.key), 0);
    const totalCarry = FUNDS.reduce((s, f) => s + carry(f.key), 0);
    const totalGot = Object.values(got).reduce((s, n) => s + n, 0);
    const ruleBase = Object.keys(RULE_SPLIT).reduce((s, k) => s + budget(k), 0);
    const pending = (await one<{ n: number; s: number }>(db, "SELECT count(*) AS n, SUM(amount) AS s FROM fund_requests WHERE year = ? AND status = 'ny'", y));
    return page(c, 'Sjóðir og úthlutun', 'sjodir', (
      <>
        <p class="crumbs"><a href="/stjorn/sjodir">Styrkir og úthlutun</a> / {y}</p>
        <div class="title-row"><h1>Úthlutun {y}</h1><a class="btn" href={`/stjorn/sjodir/umsoknir/ny?ar=${y}`}>Ný umsókn</a></div>
        <Tabs on="" y={y} board web={webOn.get(c.req.raw)} />
        {msg && <div class="flash ok" role="status">{msg}</div>}
        <p class="lead">Úthlutun aðalstjórnar til deilda samkvæmt <a href="/felagid/styrkir#uthlutunarreglur">úthlutunarreglum</a>. Fjárhagsáætlun hvers árs, það sem hefur verið úthlutað og samanburður við fyrri ár.</p>
        <YearPick y={y} years={await yearsOf(db)} />
        {(pending?.n ?? 0) > 0 && <div class="flash warn" role="status"><a href={`/stjorn/sjodir/umsoknir?ar=${y}&stada=ny`}>{pending!.n} {pending!.n === 1 ? 'umsókn bíður' : 'umsóknir bíða'} afgreiðslu</a> ({kr(pending!.s)} samtals).</div>}
        <form method="post" action={`/stjorn/sjodir/aaetlun?ar=${y}`}>
          <div class="tbl-scroll"><table class="tbl">
            <thead><tr><th>Sjóður</th><th class="num">Fjárhagsáætlun {y}</th><th class="num">Eftirstöðvar fyrri ára</th><th class="num">Úthlutað {y}</th><th class="num">Óráðstafað</th>{prev.map((p) => <th class="num">Úthlutað {p}</th>)}</tr></thead>
            <tbody>{FUNDS.map((f) => {
              const left = budget(f.key) + carry(f.key) - (got[f.key] ?? 0);
              return (
                <tr>
                  <td><a href={`/stjorn/sjodir/sjodur/${f.key}?ar=${y}`}><strong>{f.name}</strong></a></td>
                  <td class="num"><input class="num-input" name={`b_${f.key}`} inputmode="numeric" aria-label={`Fjárhagsáætlun ${f.name} ${y}`} value={budget(f.key) ? fmtNum(budget(f.key)) : ''} placeholder="0" /></td>
                  <td class="num"><input class="num-input" name={`c_${f.key}`} inputmode="numeric" aria-label={`Eftirstöðvar ${f.name}`} value={carry(f.key) ? fmtNum(carry(f.key)) : ''} placeholder="0" /></td>
                  <td class="num">{kr(got[f.key])}</td>
                  <td class={`num${left < 0 ? ' neg' : ''}`}>{kr(left)}</td>
                  {prev.map((p) => <td class="num">{kr(used(p, f.key))}</td>)}
                </tr>
              );
            })}</tbody>
            <tfoot><tr><th>Samtals</th><th class="num">{kr(totalBudget)}</th><th class="num">{kr(totalCarry)}</th><th class="num">{kr(totalGot)}</th>
              <th class="num">{kr(totalBudget + totalCarry - totalGot)}</th>{prev.map((p) => <th class="num">{kr(FUNDS.reduce((s, f) => s + used(p, f.key), 0))}</th>)}</tr></tfoot>
          </table></div>
          <div class="form-actions"><button class="btn">Vista fjárhagsáætlun {y}</button></div>
        </form>
        {ruleBase > 0 && (
          <section class="panel">
            <h2>Skipting skv. reglum</h2>
            <p class="muted">Reglurnar gera ráð fyrir þessari skiptingu milli fjögurra sjóða. Hér er hún borin saman við fjárhagsáætlun {y} ({kr(ruleBase)} í þessum sjóðum).</p>
            <table class="tbl">
              <thead><tr><th>Sjóður</th><th class="num">Skv. reglum</th><th class="num">Skv. reglum (kr.)</th><th class="num">Fjárhagsáætlun</th><th class="num">Hlutfall í áætlun</th></tr></thead>
              <tbody>{Object.entries(RULE_SPLIT).map(([k, p]) => (
                <tr><td>{fundByKey(k)!.name}</td><td class="num">{p}%</td><td class="num">{kr(ruleBase * p / 100)}</td><td class="num">{kr(budget(k))}</td><td class="num">{Math.round(budget(k) / ruleBase * 100)}%</td></tr>
              ))}</tbody>
            </table>
          </section>
        )}
        <p class="muted small">Upphæðir fyrri ára eru úr ársreikningi þegar þær hafa verið skráðar, annars samtala úthlutana í kerfinu.</p>
      </>
    ));
  });

  /** Forsíða aðalstjórnar: öll úthlutunarár og stofnun nýs árs */
  async function yearList(c: Context<AppEnv>) {
    const db = c.env.DB;
    const years = await yearsOf(db);
    const fy = await all<{ year: number; budget: number; carry: number; actual: number | null; n: number }>(db,
      'SELECT year, SUM(budget) AS budget, SUM(carry) AS carry, SUM(actual) AS actual, COUNT(actual) AS n FROM fund_years GROUP BY year');
    const pend = await all<{ year: number; n: number }>(db, "SELECT year, count(*) AS n FROM fund_requests WHERE status = 'ny' GROUP BY year");
    const rows = await Promise.all(years.map(async (yy) => {
      const f = fy.find((r) => r.year === yy);
      const got = Object.values(await awardedBy(db, yy)).reduce((a, n) => a + n, 0);
      const used = f && f.n > 0 ? (f.actual ?? 0) : got;
      const budget = (f?.budget ?? 0) + (f?.carry ?? 0);
      return { yy, budget, used, actualOnly: !!f && f.n > 0 && !f.budget, pending: pend.find((r) => r.year === yy)?.n ?? 0 };
    }));
    const next = Math.max(thisYear(), ...years) + 1;
    const msg = c.req.query('m'); const err = c.req.query('e');
    return page(c, 'Styrkir og úthlutun', 'sjodir', (
      <>
        <h1>Styrkir og úthlutun</h1>
        <GrantTabs on="" web={webOn.get(c.req.raw)} />
        {msg && <div class="flash ok" role="status">{msg}</div>}
        {err && <div class="flash err" role="alert">{err}</div>}
        <p class="lead">Úthlutun aðalstjórnar til deilda samkvæmt <a href="/felagid/styrkir#uthlutunarreglur">úthlutunarreglum</a>. Veldu úthlutunarár til að skrá fjárhagsáætlun, afgreiða umsóknir og reikna Barna- og unglingasjóð.</p>
        <table class="tbl">
          <thead><tr><th>Úthlutunarár</th><th class="num">Fjárhagsáætlun</th><th class="num">Úthlutað</th><th class="num">Óráðstafað</th><th>Umsóknir</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr>
              <td><a href={`/stjorn/sjodir?ar=${r.yy}`}><strong>{r.yy}</strong></a>{r.yy === thisYear() && <> <span class="pill published">Yfirstandandi</span></>}</td>
              <td class="num">{r.budget ? kr(r.budget) : '–'}</td>
              <td class="num">{kr(r.used)}{r.actualOnly && <div class="muted small">skv. ársreikningi</div>}</td>
              <td class={`num${r.budget && r.budget - r.used < 0 ? ' neg' : ''}`}>{r.budget ? kr(r.budget - r.used) : '–'}</td>
              <td>{r.pending > 0 ? <a href={`/stjorn/sjodir/umsoknir?ar=${r.yy}&stada=ny`}><span class="pill pending">{r.pending} bíða</span></a> : <span class="muted">–</span>}</td>
            </tr>
          ))}</tbody>
        </table>
        <section class="panel">
          <h2>Nýtt úthlutunarár</h2>
          <p class="muted">Fjárhagsáætlun síðasta árs og hlutföll útborgana í Barna- og unglingasjóði eru afrituð sem upphafspunktur. Þú yfirferð og breytir tölunum á síðu ársins.</p>
          <form method="post" action="/stjorn/sjodir/ar" class="toolbar filter-bar">
            <div class="fb-field"><label for="n-ar">Ár</label><input id="n-ar" name="ar" inputmode="numeric" value={String(next)} required /></div>
            <div class="fb-field"><label for="n-fra">Afrita fjárhagsáætlun frá</label><select id="n-fra" name="fra">
              {years.map((v) => <option value={String(v)} selected={v === next - 1}>{v}</option>)}<option value="">Ekkert, byrja á núlli</option>
            </select></div>
            <button class="btn">Stofna úthlutunarár</button>
          </form>
        </section>
      </>
    ));
  }

  app.post('/ar', async (c) => {
    if (!isBoard(c.get('user')!)) return c.text('Aðeins aðalstjórn.', 403);
    const db = c.env.DB;
    const f = await c.req.formData();
    const y = Number(f.get('ar'));
    const from = Number(f.get('fra')) || 0;
    if (!(y >= 2000 && y <= 2100)) return c.redirect('/stjorn/sjodir?e=' + encodeURIComponent('Sláðu inn gilt ár.'));
    const exists = await one<{ n: number }>(db, 'SELECT count(*) AS n FROM fund_years WHERE year = ?', y);
    if (exists?.n) return c.redirect(`/stjorn/sjodir?ar=${y}&m=` + encodeURIComponent(`Úthlutunarárið ${y} er þegar til.`));
    const src = from ? await all<{ fund: string; budget: number }>(db, 'SELECT fund, budget FROM fund_years WHERE year = ?', from) : [];
    for (const fund of FUNDS) await run(db, 'INSERT INTO fund_years (year, fund, budget, carry) VALUES (?, ?, ?, 0)', y, fund.key, src.find((r) => r.fund === fund.key)?.budget ?? 0);
    if (from) { const pct = await getSetting(db, `sjodir_pct_${from}`, ''); if (pct) await setSetting(db, `sjodir_pct_${y}`, pct); }
    const copied = src.some((r) => r.budget > 0);
    return c.redirect(`/stjorn/sjodir?ar=${y}&m=` + encodeURIComponent(`Úthlutunarárið ${y} stofnað.${copied ? ` Fjárhagsáætlun ${from} var afrituð; yfirfarðu tölurnar og skráðu eftirstöðvar fyrri ára.` : ''}`));
  });

  app.post('/aaetlun', async (c) => {
    if (!isBoard(c.get('user')!)) return c.text('Aðeins aðalstjórn.', 403);
    const y = year(c);
    const f = await c.req.formData();
    for (const fund of FUNDS) {
      await run(c.env.DB, 'INSERT INTO fund_years (year, fund, budget, carry) VALUES (?, ?, ?, ?) ON CONFLICT(year, fund) DO UPDATE SET budget = excluded.budget, carry = excluded.carry',
        y, fund.key, toInt(f.get(`b_${fund.key}`)), toInt(f.get(`c_${fund.key}`)));
    }
    return c.redirect(`/stjorn/sjodir?ar=${y}&m=` + encodeURIComponent(`Fjárhagsáætlun ${y} vistuð.`));
  });

  // ---------- Sjóður: úthlutanir og bein úthlutun ----------
  app.get('/sjodur/:key', async (c) => {
    const user = c.get('user')!;
    if (!isBoard(user)) return c.redirect('/stjorn/sjodir');
    const fund = fundByKey(c.req.param('key'));
    if (!fund) return c.notFound();
    const db = c.env.DB;
    const y = year(c);
    const reqs = await all<Req>(db, "SELECT r.*, cl.name AS club FROM fund_requests r LEFT JOIN clubs cl ON cl.id = r.club_id WHERE r.year = ? AND r.fund = ? ORDER BY r.created_at DESC", y, fund.key);
    const awards = await all<{ id: number; club: string | null; amount: number; note: string; source: string; created_at: string }>(db,
      'SELECT a.id, cl.name AS club, a.amount, a.note, a.source, a.created_at FROM fund_awards a LEFT JOIN clubs cl ON cl.id = a.club_id WHERE a.year = ? AND a.fund = ? ORDER BY a.created_at DESC', y, fund.key);
    const clubs = await clubsOf(db);
    const budget = (await one<{ budget: number }>(db, 'SELECT budget FROM fund_years WHERE year = ? AND fund = ?', y, fund.key))?.budget ?? 0;
    const got = (await awardedBy(db, y))[fund.key] ?? 0;
    const SRC: Record<string, string> = { beint: 'Bein úthlutun', vor: 'Vorúthlutun', haust: 'Haustúthlutun', lok: 'Lokauppgjör' };
    return page(c, fund.name, 'sjodir', (
      <>
        <p class="crumbs"><a href={`/stjorn/sjodir?ar=${y}`}>Sjóðir</a> / {fund.name}</p>
        <h1>{fund.name} {y}</h1>
        <p class="lead">{fund.rule}</p>
        <dl class="app-data"><dt>Fjárhagsáætlun</dt><dd>{kr(budget)}</dd><dt>Úthlutað</dt><dd>{kr(got)}</dd><dt>Óráðstafað</dt><dd>{kr(budget - got)}</dd></dl>
        {fund.kind === 'formula' && <p><a class="more" href={`/stjorn/sjodir/barna?ar=${y}`}>Skil deilda og útreikningur</a></p>}
        {fund.kind === 'umsokn' && <><h2>Umsóknir</h2><ReqTable rows={reqs} board /></>}
        <h2>{fund.kind === 'formula' ? 'Staðfestar útborganir' : 'Úthlutanir'}</h2>
        {awards.length ? (
          <table class="tbl">
            <thead><tr><th>Deild</th><th>Tegund</th><th>Skýring</th><th>Skráð</th><th class="num">Upphæð</th><th></th></tr></thead>
            <tbody>{awards.map((a) => (
              <tr><td>{a.club ?? 'Aðalstjórn'}</td><td>{SRC[a.source] ?? a.source}</td><td>{a.note}</td><td>{dateLong(a.created_at)}</td><td class="num">{kr(a.amount)}</td>
                <td>{a.source === 'beint' && <form method="post" action={`/stjorn/sjodir/uthlutun/${a.id}/eyda?ar=${y}`} class="inline" data-confirm="Eyða þessari úthlutun?"><button class="btn small ghost danger">Eyða</button></form>}</td></tr>
            ))}</tbody>
          </table>
        ) : <p class="muted">Engin {fund.kind === 'formula' ? 'útborgun hefur verið staðfest' : 'bein úthlutun'} á árinu.</p>}
        {fund.kind !== 'formula' && (
          <section class="panel">
            <h2>Skrá úthlutun</h2>
            <form method="post" action={`/stjorn/sjodir/sjodur/${fund.key}/uthlutun?ar=${y}`} class="form-grid">
              <div class="field"><label for="a-club">Deild</label><select id="a-club" name="club_id"><option value="">Aðalstjórn (engin deild)</option>{clubs.map((cl) => <option value={String(cl.id)}>{cl.name}</option>)}</select></div>
              <div class="field"><label for="a-amount">Upphæð (kr.)</label><input id="a-amount" name="amount" inputmode="numeric" required /></div>
              <div class="field wide"><label for="a-note">Skýring</label><input id="a-note" name="note" placeholder="T.d. ákvörðun aðalstjórnar 12. mars" /></div>
              <div class="form-actions"><button class="btn">Skrá úthlutun</button></div>
            </form>
          </section>
        )}
      </>
    ));
  });

  app.post('/sjodur/:key/uthlutun', async (c) => {
    const user = c.get('user')!;
    if (!isBoard(user)) return c.text('Aðeins aðalstjórn.', 403);
    const fund = fundByKey(c.req.param('key'));
    if (!fund || fund.kind === 'formula') return c.notFound();
    const y = year(c);
    const f = await c.req.formData();
    const amount = toInt(f.get('amount'));
    if (amount > 0) await run(c.env.DB, "INSERT INTO fund_awards (year, fund, club_id, amount, note, source, created_by) VALUES (?, ?, ?, ?, ?, 'beint', ?)",
      y, fund.key, Number(f.get('club_id')) || null, amount, String(f.get('note') ?? '').trim().slice(0, 500), user.id);
    return c.redirect(`/stjorn/sjodir/sjodur/${fund.key}?ar=${y}`);
  });

  app.post('/uthlutun/:id{[0-9]+}/eyda', async (c) => {
    if (!isBoard(c.get('user')!)) return c.text('Aðeins aðalstjórn.', 403);
    const a = await one<{ fund: string }>(c.env.DB, "SELECT fund FROM fund_awards WHERE id = ? AND source = 'beint'", Number(c.req.param('id')));
    if (a) await run(c.env.DB, 'DELETE FROM fund_awards WHERE id = ?', Number(c.req.param('id')));
    return c.redirect(`/stjorn/sjodir/sjodur/${a?.fund ?? ''}?ar=${year(c)}`);
  });

  // ---------- Umsóknir ----------
  const ReqTable = ({ rows, board }: { rows: Req[]; board: boolean }) => rows.length ? (
    <table class="tbl">
      <thead><tr><th>Umsókn</th>{board && <th>Deild</th>}<th>Sjóður</th><th>Barst</th><th class="num">Sótt um</th><th class="num">Úthlutað</th><th>Staða</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr>
          <td><a href={`/stjorn/sjodir/umsoknir/${r.id}`}><strong>{r.title}</strong></a></td>
          {board && <td>{r.club ?? 'Aðalstjórn'}</td>}
          <td>{fundByKey(r.fund)?.name ?? r.fund}</td><td>{dateLong(r.created_at)}</td>
          <td class="num">{kr(r.amount)}</td><td class="num">{r.status === 'samthykkt' ? kr(r.awarded) : '—'}</td>
          <td><span class={`pill ${STATUS[r.status]?.[1] ?? ''}`}>{STATUS[r.status]?.[0] ?? r.status}</span>{r.paid_at && <div class="muted small">Greitt {dateLong(r.paid_at)}</div>}</td>
        </tr>
      ))}</tbody>
    </table>
  ) : <p class="muted">Engar umsóknir.</p>;

  app.get('/umsoknir', async (c) => {
    const user = c.get('user')!;
    const db = c.env.DB;
    const y = year(c);
    const board = isBoard(user);
    const fund = c.req.query('sjodur') || '';
    const stada = c.req.query('stada') || '';
    const club = board ? Number(c.req.query('deild')) || 0 : user.club_id!;
    const where = ['r.year = ?']; const p: unknown[] = [y];
    if (fund) { where.push('r.fund = ?'); p.push(fund); }
    if (stada) { where.push('r.status = ?'); p.push(stada); }
    if (club) { where.push('r.club_id = ?'); p.push(club); }
    const rows = await all<Req>(db, `SELECT r.*, cl.name AS club FROM fund_requests r LEFT JOIN clubs cl ON cl.id = r.club_id WHERE ${where.join(' AND ')} ORDER BY r.status = 'ny' DESC, r.created_at DESC`, ...p);
    const clubs = board ? await clubsOf(db) : [];
    const msg = c.req.query('m');
    return page(c, 'Umsóknir úr sjóðum', 'sjodir', (
      <>
        <div class="title-row"><h1>{board ? 'Umsóknir deilda' : 'Umsóknir úr sjóðum'}</h1><a class="btn" href={`/stjorn/sjodir/umsoknir/ny?ar=${y}`}>Ný umsókn</a></div>
        <Tabs on="umsoknir" y={y} board={board} web={webOn.get(c.req.raw)} />
        {msg && <div class="flash ok" role="status">{msg}</div>}
        <YearPick y={y} years={await yearsOf(db)} extra={<>
          <div class="fb-field"><label for="u-s">Sjóður</label><select id="u-s" name="sjodur" data-autosubmit><option value="">Allir sjóðir</option>{APPLY_FUNDS.map((f) => <option value={f.key} selected={fund === f.key}>{f.name}</option>)}</select></div>
          {board && <div class="fb-field"><label for="u-d">Deild</label><select id="u-d" name="deild" data-autosubmit><option value="">Allar deildir</option>{clubs.map((cl) => <option value={String(cl.id)} selected={club === cl.id}>{cl.name}</option>)}</select></div>}
          <div class="fb-field"><label for="u-st">Staða</label><select id="u-st" name="stada" data-autosubmit><option value="">Allar stöður</option>{Object.entries(STATUS).map(([k, [l]]) => <option value={k} selected={stada === k}>{l}</option>)}</select></div>
        </>} />
        <ReqTable rows={rows} board={board} />
      </>
    ));
  });

  app.get('/umsoknir/ny', async (c) => newForm(c));

  async function newForm(c: Context<AppEnv>, error?: string, v: Record<string, string> = {}) {
    const user = c.get('user')!;
    const y = year(c);
    const board = isBoard(user);
    const clubs = board ? await clubsOf(c.env.DB) : [];
    const pay = board || !user.club_id ? null : await payOf(c.env.DB, user.club_id);
    const sel = v.fund || c.req.query('sjodur') || APPLY_FUNDS[0].key;
    return page(c, 'Ný umsókn', 'sjodir', (
      <>
        <p class="crumbs"><a href={`/stjorn/sjodir?ar=${y}`}>Sjóðir</a> / <a href={`/stjorn/sjodir/umsoknir?ar=${y}`}>Umsóknir</a> / Ný umsókn</p>
        <h1>Ný umsókn um styrk</h1>
        {error && <div class="flash err" role="alert">{error}</div>}
        <form method="post" action={`/stjorn/sjodir/umsoknir?ar=${y}`} enctype="multipart/form-data" class="panel form-grid fund-form">
          <div class="field"><label for="n-fund">Sjóður</label>
            <select id="n-fund" name="fund" data-fund-select>{APPLY_FUNDS.map((f) => <option value={f.key} selected={sel === f.key}>{f.name}</option>)}</select></div>
          {board
            ? <div class="field"><label for="n-club">Deild</label><select id="n-club" name="club_id" required><option value="">Veldu deild</option>{clubs.map((cl) => <option value={String(cl.id)} selected={v.club_id === String(cl.id)}>{cl.name}</option>)}</select></div>
            : <div class="field"><label for="n-year">Ár</label><input id="n-year" value={String(y)} disabled /></div>}
          {!board && <div class="field wide"><label>Greitt inn á</label><p><PayInfo pay={pay} /></p>
            <small class="help">Sótt sjálfkrafa úr upplýsingum deildarinnar.</small></div>}
          <div class="field wide fund-rules">{APPLY_FUNDS.map((f) => <p class="help" data-fund-rule={f.key} hidden={f.key !== sel}>{f.rule}{f.fileRequired && <> <strong>Fylgiskjal: {f.fileRequired.toLowerCase()}.</strong></>}</p>)}</div>
          <div class="field wide"><label for="n-title">Heiti umsóknar</label><input id="n-title" name="title" required value={v.title ?? ''} placeholder="T.d. Keppnisferð 4. flokks á Akureyri" /></div>
          <div class="field wide" data-fund-only="ferda" hidden={sel !== 'ferda'}><label for="n-travel">Tegund ferðar</label>
            <select id="n-travel" name="travel">{Object.entries(TRAVEL).map(([k, l]) => <option value={k} selected={v.travel === k}>{l}</option>)}</select></div>
          <div class="field wide"><label for="n-desc">Lýsing</label><textarea id="n-desc" name="description" rows={5} required placeholder="Hvað á að gera eða kaupa, hverjir njóta þess og hvenær">{v.description ?? ''}</textarea></div>
          <div class="field"><label for="n-cost">Heildarkostnaður (kr.)</label><input id="n-cost" name="cost" inputmode="numeric" value={v.cost ?? ''} data-max-cost />
            <small class="help">Kaupverð tækja eða ferðakostnaður samtals.</small></div>
          <div class="field"><label for="n-amount">Upphæð sem sótt er um (kr.)</label><input id="n-amount" name="amount" inputmode="numeric" required value={v.amount ?? ''} />
            <small class="help" data-max-out aria-live="polite"></small></div>
          <div class="field wide"><label for="n-files">Fylgiskjöl</label><input id="n-files" name="files" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.heic" />
            <small class="help">PDF, Word, Excel eða mynd, hámark 10 MB hvert skjal.</small></div>
          <div class="form-actions"><button class="btn">Senda umsókn</button><a class="btn ghost" href={`/stjorn/sjodir/umsoknir?ar=${y}`}>Hætta við</a></div>
        </form>
      </>
    ), { status: error ? 400 : 200 });
  }

  app.post('/umsoknir', async (c) => {
    const user = c.get('user')!;
    const db = c.env.DB;
    const y = year(c);
    const f = await c.req.formData();
    const v: Record<string, string> = {};
    for (const k of ['fund', 'club_id', 'title', 'travel', 'description', 'cost', 'amount']) v[k] = String(f.get(k) ?? '').trim().slice(0, 5000);
    const fund = APPLY_FUNDS.find((x) => x.key === v.fund);
    if (!fund) return newForm(c, 'Veldu sjóð.', v);
    const clubId = isBoard(user) ? Number(v.club_id) || null : user.club_id!;
    if (!clubId) return newForm(c, 'Veldu deild.', v);
    if (!v.title || !v.description) return newForm(c, 'Fylltu út heiti og lýsingu.', v);
    const cost = toInt(v.cost), amount = toInt(v.amount);
    if (!amount) return newForm(c, 'Skráðu upphæðina sem sótt er um.', v);
    const travel = fund.key === 'ferda' ? (TRAVEL[v.travel] ? v.travel : 'keppni') : '';
    if ((fund.key === 'taekja' || fund.key === 'ferda') && !cost) return newForm(c, `Skráðu heildarkostnað. ${fund.rule}`, v);
    const max = maxAmount(fund.key, cost, travel);
    if (max != null && amount > max) return newForm(c, `Hámark skv. reglum er ${kr(max)} (${fund.rule}) Lækkaðu upphæðina.`, v);
    const files = f.getAll('files').filter((x): x is File => x instanceof File && x.size > 0);
    if (fund.fileRequired && !files.length) return newForm(c, `Með umsókn úr ${fund.name.toLowerCase()} þarf að fylgja: ${fund.fileRequired.toLowerCase()}.`, v);
    for (const file of files) {
      if (file.size > 10 * 1024 * 1024) return newForm(c, `${file.name}: skráin er of stór (hámark 10 MB).`, v);
      if (!FILE_TYPES.test(file.type)) return newForm(c, `${file.name}: sendu PDF-, Word- eða Excel-skjal eða mynd.`, v);
    }
    const res = await db.prepare('INSERT INTO fund_requests (year, fund, club_id, title, description, travel, cost, amount, max_amount, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(y, fund.key, clubId, v.title.slice(0, 200), v.description, travel, cost, amount, max, user.id).first<{ id: number }>();
    const id = res!.id;
    const stored: FileRef[] = [];
    for (const [i, file] of files.slice(0, 10).entries()) {
      const safe = slugify(file.name.replace(/\.[^.]+$/, '')) + (file.name.match(/\.[a-zA-Z0-9]+$/)?.[0].toLowerCase() ?? '');
      const key = `private/sjodir/${id}/${i + 1}-${safe}`;
      await c.env.MEDIA.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
      stored.push({ key, name: file.name, type: file.type });
    }
    if (stored.length) await run(db, 'UPDATE fund_requests SET files = ? WHERE id = ?', JSON.stringify(stored), id);
    const club = await one<{ name: string }>(db, 'SELECT name FROM clubs WHERE id = ?', clubId);
    if (!isBoard(user)) await notifyAdmins(c.env, `Ný umsókn úr ${fund.name.toLowerCase()}: ${club?.name ?? ''}`,
      `${club?.name ?? 'Deild'} sækir um ${kr(amount)} úr ${fund.name.toLowerCase()}.\n\n${v.title}\n\nSjá umsóknina: ${c.env.SITE_URL}/stjorn/sjodir/umsoknir/${id}`);
    return c.redirect(`/stjorn/sjodir/umsoknir/${id}?m=` + encodeURIComponent('Umsóknin hefur borist aðalstjórn.'));
  });

  async function loadReq(c: Context<AppEnv>) {
    const user = c.get('user')!;
    const r = await one<Req>(c.env.DB, 'SELECT r.*, cl.name AS club FROM fund_requests r LEFT JOIN clubs cl ON cl.id = r.club_id WHERE r.id = ?', Number(c.req.param('id')));
    if (!r || (!isBoard(user) && r.club_id !== user.club_id)) return null;
    return r;
  }

  app.get('/umsoknir/:id{[0-9]+}', async (c) => {
    const user = c.get('user')!;
    const r = await loadReq(c);
    if (!r) return c.notFound();
    const board = isBoard(user);
    const fund = fundByKey(r.fund);
    const files = JSON.parse(r.files || '[]') as FileRef[];
    const pre = fund?.forsendur && r.club_id ? await forsendurFor(c.env.DB, r.year, r.club_id) : null;
    const pay = r.club_id ? await payOf(c.env.DB, r.club_id) : null;
    const msg = c.req.query('m');
    return page(c, r.title, 'sjodir', (
      <>
        <p class="crumbs"><a href={`/stjorn/sjodir?ar=${r.year}`}>Sjóðir</a> / <a href={`/stjorn/sjodir/umsoknir?ar=${r.year}`}>Umsóknir</a> / {r.title}</p>
        <div class="title-row"><h1>{r.title}</h1><span class={`pill ${STATUS[r.status]?.[1] ?? ''}`}>{STATUS[r.status]?.[0]}</span></div>
        {msg && <div class="flash ok" role="status">{msg}</div>}
        <dl class="app-data">
          <dt>Deild</dt><dd>{r.club ?? 'Aðalstjórn'}</dd>
          <dt>Sjóður</dt><dd>{fund?.name ?? r.fund} ({r.year})</dd>
          {r.travel && <><dt>Tegund ferðar</dt><dd>{TRAVEL[r.travel]}</dd></>}
          <dt>Barst</dt><dd>{dateLong(r.created_at)}</dd>
          {r.cost > 0 && <><dt>Heildarkostnaður</dt><dd>{kr(r.cost)}</dd></>}
          <dt>Sótt um</dt><dd><strong>{kr(r.amount)}</strong>{r.max_amount != null && <span class="muted"> · hámark skv. reglum {kr(r.max_amount)}</span>}</dd>
          <dt>Lýsing</dt><dd class="pre">{r.description}</dd>
          <dt>Fylgiskjöl</dt><dd>{files.length ? files.map((x, i) => <div><a href={`/stjorn/sjodir/umsoknir/${r.id}/skra/${i}`}>{x.name}</a></div>) : '—'}</dd>
          {r.status !== 'ny' && <><dt>Ákvörðun</dt><dd>{STATUS[r.status][0]}{r.status === 'samthykkt' && <> · <strong>{kr(r.awarded)}</strong></>}{r.decided_at && ` · ${dateLong(r.decided_at)}`}{r.decision_note && <div class="pre">{r.decision_note}</div>}</dd></>}
          {pay && <><dt>Greiðist inn á</dt><dd><PayInfo pay={pay} /></dd></>}
          {r.paid_at && <><dt>Greitt</dt><dd>{dateLong(r.paid_at)}</dd></>}
        </dl>
        {pre && <ForsendurBox pre={pre} year={r.year} />}
        {board && (
          <section class="panel">
            <h2>Afgreiðsla aðalstjórnar</h2>
            <form method="post" action={`/stjorn/sjodir/umsoknir/${r.id}/akvordun`} class="form-grid">
              <div class="field"><label for="d-status">Ákvörðun</label><select id="d-status" name="status">{Object.entries(STATUS).map(([k, [l]]) => <option value={k} selected={r.status === k}>{l}</option>)}</select></div>
              <div class="field"><label for="d-awarded">Úthlutuð upphæð (kr.)</label><input id="d-awarded" name="awarded" inputmode="numeric" value={fmtNum(r.status === 'samthykkt' ? r.awarded : r.amount)} /></div>
              <div class="field"><label for="d-paid">Greitt</label><input id="d-paid" name="paid_at" type="date" value={r.paid_at ?? ''} /></div>
              <div class="field wide"><label for="d-note">Rökstuðningur eða athugasemd til deildar</label><textarea id="d-note" name="decision_note" rows={3}>{r.decision_note}</textarea></div>
              <div class="form-actions"><button class="btn">Vista afgreiðslu</button></div>
            </form>
          </section>
        )}
        {(board || r.status === 'ny') && (
          <form method="post" action={`/stjorn/sjodir/umsoknir/${r.id}/eyda`} class="inline" data-confirm={`Eyða umsókninni „${r.title}“?`}><button class="btn ghost danger">Eyða umsókn</button></form>
        )}
      </>
    ));
  });

  app.post('/umsoknir/:id{[0-9]+}/akvordun', async (c) => {
    const user = c.get('user')!;
    if (!isBoard(user)) return c.text('Aðeins aðalstjórn.', 403);
    const r = await loadReq(c);
    if (!r) return c.notFound();
    const f = await c.req.formData();
    const status = STATUS[String(f.get('status'))] ? String(f.get('status')) : 'ny';
    const paid = /^\d{4}-\d{2}-\d{2}$/.test(String(f.get('paid_at'))) ? String(f.get('paid_at')) : null;
    await run(c.env.DB, "UPDATE fund_requests SET status = ?, awarded = ?, decision_note = ?, paid_at = ?, decided_at = CASE WHEN ? = 'ny' THEN NULL ELSE datetime('now') END, decided_by = ? WHERE id = ?",
      status, status === 'samthykkt' ? toInt(f.get('awarded')) : 0, String(f.get('decision_note') ?? '').trim().slice(0, 5000), paid, status, user.id, r.id);
    return c.redirect(`/stjorn/sjodir/umsoknir/${r.id}?m=` + encodeURIComponent('Afgreiðsla vistuð.'));
  });

  app.get('/umsoknir/:id{[0-9]+}/skra/:n{[0-9]+}', async (c) => {
    const r = await loadReq(c);
    const x = r ? (JSON.parse(r.files || '[]') as FileRef[])[Number(c.req.param('n'))] : undefined;
    const obj = x && await c.env.MEDIA.get(x.key);
    if (!x || !obj) return c.notFound();
    return new Response(obj.body, { headers: {
      'content-type': x.type || 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(x.name)}`,
      'cache-control': 'private, no-store',
    } });
  });

  app.post('/umsoknir/:id{[0-9]+}/eyda', async (c) => {
    const r = await loadReq(c);
    if (!r) return c.notFound();
    if (!isBoard(c.get('user')!) && r.status !== 'ny') return c.text('Aðeins er hægt að eyða umsókn sem hefur ekki verið afgreidd.', 403);
    for (const x of JSON.parse(r.files || '[]') as FileRef[]) await c.env.MEDIA.delete(x.key);
    await run(c.env.DB, 'DELETE FROM fund_requests WHERE id = ?', r.id);
    return c.redirect(`/stjorn/sjodir/umsoknir?ar=${r.year}&m=` + encodeURIComponent('Umsókn eytt.'));
  });

  // ---------- Forsendur úthlutunar ----------
  type Pre = { felix: number; adalfundur: string | null; frettir_ok: number; note: string; months: { m: string; n: number }[] };
  async function forsendurFor(db: D1Database, y: number, clubId: number): Promise<Pre> {
    const row = await one<{ felix: number; adalfundur: string | null; frettir_ok: number; note: string }>(db, 'SELECT felix, adalfundur, frettir_ok, note FROM fund_club_year WHERE year = ? AND club_id = ?', y, clubId);
    const months = await newsMonths(db, y, clubId);
    return { felix: row?.felix ?? 0, adalfundur: row?.adalfundur ?? null, frettir_ok: row?.frettir_ok ?? 0, note: row?.note ?? '', months };
  }
  /** Birtar fréttir deildar eftir mánuðum á árinu (til viðmiðunar: a.m.k. tvær á mánuði þegar starfsemi er í gangi) */
  async function newsMonths(db: D1Database, y: number, clubId: number) {
    const rows = await all<{ m: string; n: number }>(db, "SELECT substr(published_at, 1, 7) AS m, count(*) AS n FROM news WHERE status = 'published' AND club_id = ? AND published_at >= ? AND published_at < ? GROUP BY m", clubId, `${y}-01-01`, `${y + 1}-01-01`);
    const last = y === thisYear() ? new Date().getUTCMonth() + 1 : 12;
    return Array.from({ length: last }, (_, i) => { const m = `${y}-${String(i + 1).padStart(2, '0')}`; return { m, n: rows.find((r) => r.m === m)?.n ?? 0 }; });
  }
  const preOk = (p: Pre) => !!p.felix && !!p.adalfundur && !!p.frettir_ok;
  const MON = ['jan', 'feb', 'mar', 'apr', 'maí', 'jún', 'júl', 'ágú', 'sep', 'okt', 'nóv', 'des'];
  const NewsCells = ({ months }: { months: Pre['months'] }) => (
    <span class="news-months">{months.map((x) => <span class={x.n >= 2 ? 'ok' : x.n ? 'low' : 'none'} title={`${MON[Number(x.m.slice(5)) - 1]}: ${x.n} fréttir`}>{MON[Number(x.m.slice(5)) - 1]} {x.n}</span>)}</span>
  );
  const ForsendurBox = ({ pre, year: y }: { pre: Pre; year: number }) => (
    <section class="panel">
      <h2>Forsendur úthlutunar {y}</h2>
      <ul class="checklist">
        {([[!!pre.felix, 'ÍSÍ-iðkendalistar skráðir í Felix'], [!!pre.adalfundur, `Aðalfundur haldinn${pre.adalfundur ? ` ${dateLong(pre.adalfundur)}` : ''}`],
          [!!pre.frettir_ok, 'Fréttamiðlun á hamarsport.is (a.m.k. tvær fréttir eða mánaðarskýrsla í mánuðum sem starfsemi fer fram)']] as [boolean, string][]).map(([ok, t]) => (
          <li class={ok ? 'ok' : 'todo'}><span class="dot"><Icon name={ok ? 'check' : 'info'} /></span><div>{t}{!ok && <div class="muted small">Ekki staðfest af aðalstjórn</div>}</div></li>
        ))}
      </ul>
      <p class="muted small">Birtar fréttir deildarinnar eftir mánuðum: <NewsCells months={pre.months} /></p>
      {pre.note && <p class="pre">{pre.note}</p>}
    </section>
  );

  app.get('/forsendur', async (c) => {
    const user = c.get('user')!;
    const db = c.env.DB;
    const y = year(c);
    const board = isBoard(user);
    const clubs = board ? await clubsOf(db) : await all<{ id: number; name: string }>(db, 'SELECT id, name FROM clubs WHERE id = ?', user.club_id);
    const rows = await Promise.all(clubs.map(async (cl) => ({ ...cl, pre: await forsendurFor(db, y, cl.id), pay: await payOf(db, cl.id) })));
    const msg = c.req.query('m');
    return page(c, 'Forsendur úthlutunar', 'sjodir', (
      <>
        <h1>Forsendur úthlutunar</h1>
        <Tabs on="forsendur" y={y} board={board} web={webOn.get(c.req.raw)} />
        {msg && <div class="flash ok" role="status">{msg}</div>}
        <p class="lead">Til að deild fái úthlutað úr tækja-, ferða- eða Barna- og unglingasjóði þarf hún að hafa skráð iðkendalista í Felix, haldið aðalfund og miðlað fréttum á hamarsport.is. Aðalstjórn metur fréttamiðlun; fjöldi birtra frétta í hverjum mánuði er sýndur til viðmiðunar.</p>
        <YearPick y={y} years={await yearsOf(db)} />
        {board ? (
          <form method="post" action={`/stjorn/sjodir/forsendur?ar=${y}`}>
            <div class="tbl-scroll"><table class="tbl fund-pre">
              <thead><tr><th>Deild</th><th>Felix</th><th>Aðalfundur</th><th>Fréttamiðlun</th><th>Fréttir á mánuði</th><th>Kennitala deildar</th><th>Bankareikningur</th><th>Staða</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr>
                  <td><strong>{r.name}</strong></td>
                  <td><input type="checkbox" name={`felix_${r.id}`} checked={!!r.pre.felix} aria-label={`Felix: ${r.name}`} /></td>
                  <td><input type="date" name={`adal_${r.id}`} value={r.pre.adalfundur ?? ''} aria-label={`Aðalfundur ${r.name}`} /></td>
                  <td><input type="checkbox" name={`frett_${r.id}`} checked={!!r.pre.frettir_ok} aria-label={`Fréttamiðlun: ${r.name}`} /></td>
                  <td><NewsCells months={r.pre.months} /></td>
                  <td><input name={`kt_${r.id}`} value={r.pay?.kennitala ?? ''} inputmode="numeric" aria-label={`Kennitala ${r.name}`} placeholder="000000-0000" /></td>
                  <td><input name={`rn_${r.id}`} value={r.pay?.bank_account ?? ''} inputmode="numeric" aria-label={`Reikningur ${r.name}`} placeholder="0000-00-000000" /></td>
                  <td>{preOk(r.pre) ? <span class="pill published">Uppfyllt</span> : <span class="pill pending">Vantar</span>}</td>
                </tr>
              ))}</tbody>
            </table></div>
            <p class="help">Kennitala og bankareikningur eru þau sömu og á deildinni sjálfri (Deildir í vefumsjón). Breyting hér breytir þeim þar líka.</p>
            <div class="form-actions"><button class="btn">Vista forsendur {y}</button></div>
          </form>
        ) : rows.map((r) => <><ForsendurBox pre={r.pre} year={y} /><section class="panel"><h2>Greiðsluupplýsingar deildar</h2><p><PayInfo pay={r.pay} /></p><p class="muted small">Úthlutanir úr sjóðum eru greiddar inn á þennan reikning. Upplýsingarnar eru skráðar á deildina og birtast ekki á vefnum.</p></section></>)}
      </>
    ));
  });

  app.post('/forsendur', async (c) => {
    if (!isBoard(c.get('user')!)) return c.text('Aðeins aðalstjórn.', 403);
    const db = c.env.DB;
    const y = year(c);
    const f = await c.req.formData();
    for (const cl of await clubsOf(db)) {
      const adal = /^\d{4}-\d{2}-\d{2}$/.test(String(f.get(`adal_${cl.id}`))) ? String(f.get(`adal_${cl.id}`)) : null;
      await run(db, `INSERT INTO fund_club_year (year, club_id, felix, adalfundur, frettir_ok) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(year, club_id) DO UPDATE SET felix = excluded.felix, adalfundur = excluded.adalfundur, frettir_ok = excluded.frettir_ok`,
        y, cl.id, f.get(`felix_${cl.id}`) ? 1 : 0, adal, f.get(`frett_${cl.id}`) ? 1 : 0);
      if (f.has(`kt_${cl.id}`) && f.has(`rn_${cl.id}`)) {
        const kt = fmtKennitala(String(f.get(`kt_${cl.id}`) ?? ''));
        const rn = fmtBankAccount(String(f.get(`rn_${cl.id}`) ?? ''));
        await run(db, "UPDATE clubs SET kennitala = ?, bank_account = ?, updated_at = datetime('now') WHERE id = ? AND (kennitala <> ? OR bank_account <> ?)", kt, rn, cl.id, kt, rn);
      }
    }
    return c.redirect(`/stjorn/sjodir/forsendur?ar=${y}&m=` + encodeURIComponent(`Forsendur ${y} vistaðar.`));
  });

  // ---------- Barna- og unglingasjóður ----------
  type Report = { club_id: number; idkendur: number; aefingagjold: number; submitted_at: string; accepted: number | null };

  app.get('/barna', async (c) => {
    const user = c.get('user')!;
    const db = c.env.DB;
    const y = year(c);
    const board = isBoard(user);
    const budget = (await one<{ budget: number }>(db, "SELECT budget FROM fund_years WHERE year = ? AND fund = 'barna'", y))?.budget ?? 0;
    const rules = await payoutRules(db, y);
    const clubs = board ? await clubsOf(db) : await all<{ id: number; name: string }>(db, 'SELECT id, name FROM clubs WHERE id = ?', user.club_id);
    const pre = Object.fromEntries(await Promise.all(clubs.map(async (cl) => [cl.id, await forsendurFor(db, y, cl.id)] as const)));
    const reports = await all<Report & { payout: string }>(db, 'SELECT payout, club_id, idkendur, aefingagjold, submitted_at, accepted FROM fund_reports WHERE year = ?', y);
    const confirmed = await all<{ source: string; club_id: number; amount: number }>(db, "SELECT source, club_id, amount FROM fund_awards WHERE year = ? AND fund = 'barna'", y);
    const bank = board ? await all<{ club_id: number; kennitala: string; reikningur: string }>(db, 'SELECT id AS club_id, kennitala, bank_account AS reikningur FROM clubs') : [];
    const myPay = !board && user.club_id ? await payOf(db, user.club_id) : null;
    const today = new Date().toISOString().slice(0, 10);
    const msg = c.req.query('m');
    const err = c.req.query('e');
    return page(c, 'Barna- og unglingasjóður', 'sjodir', (
      <>
        <h1>Barna- og unglingasjóður</h1>
        <Tabs on="barna" y={y} board={board} web={webOn.get(c.req.raw)} />
        {msg && <div class="flash ok" role="status">{msg}</div>}
        {err && <div class="flash err" role="alert">{err}</div>}
        <p class="lead">{fundByKey('barna')!.rule} Deild sem skilar ekki fullnægjandi gögnum í síðasta lagi 14 dögum fyrir útborgun fær ekki hlut í þeirri útborgun.</p>
        <YearPick y={y} years={await yearsOf(db)} />
        {myPay && <p>Greitt inn á: <PayInfo pay={myPay} /></p>}
        <p>Fjárhagsáætlun {y}: <strong>{kr(budget)}</strong>{board && !budget && <> · <a href={`/stjorn/sjodir?ar=${y}`}>skrá fjárhagsáætlun</a></>}</p>
        {PAYOUTS.map((po) => {
          const date = po.date(y);
          const due = deadline(date);
          const rule = rules[po.key];
          const pot = Math.round(budget * rule.pct / 100);
          const rep = (id: number) => reports.find((r) => r.payout === po.key && r.club_id === id);
          // Lokauppgjör: iðkendafjöldi haustsins gildir
          const players = (id: number) => po.key === 'lok' ? (reports.find((r) => r.payout === 'haust' && r.club_id === id)?.idkendur ?? 0) : (rep(id)?.idkendur ?? 0);
          const w = { fees: rule.fees, players: rule.players, equal: rule.equal };
          const onTime = (r?: Report) => !!r && r.submitted_at.slice(0, 10) <= due;
          const eligible = (id: number) => { const r = rep(id); return !!r && (r.accepted === 1 || (r.accepted == null && onTime(r) && preOk(pre[id]))); };
          const shares = barnaShares(pot, clubs.map((cl) => ({ club_id: cl.id, idkendur: players(cl.id), aefingagjold: rep(cl.id)?.aefingagjold ?? 0, eligible: eligible(cl.id) })), w);
          const done = confirmed.filter((x) => x.source === po.key);
          const open = today <= due;
          return (
            <section class="panel fund-payout">
              <h2>{po.label} {rule.pct}% · {dateLong(date)}</h2>
              <p class="muted">Skilafrestur {dateLong(due)}. {po.help} {pot > 0 && <>Til úthlutunar: <strong>{kr(pot)}</strong></>}</p>
              {done.length > 0 && <div class="flash ok" role="status">Útborgun staðfest: {kr(done.reduce((s, x) => s + x.amount, 0))}</div>}
              {board && done.length > 0 && (
                <details class="fund-report">
                  <summary>Greiðslulisti ({done.length} deildir)</summary>
                  <table class="tbl">
                    <thead><tr><th>Deild</th><th>Reikningur</th><th>Kennitala</th><th class="num">Upphæð</th></tr></thead>
                    <tbody>{done.map((d) => { const b = bank.find((x) => x.club_id === d.club_id); return (
                      <tr><td>{clubs.find((cl) => cl.id === d.club_id)?.name ?? '—'}</td><td>{b?.reikningur || <span class="muted">Vantar</span>}</td><td>{b?.kennitala || <span class="muted">Vantar</span>}</td><td class="num">{kr(d.amount)}</td></tr>
                    ); })}</tbody>
                  </table>
                  <p class="muted small">Reikningar og kennitölur eru sóttar úr upplýsingum hverrar deildar (<a href="/stjorn/deildir">Deildir</a>).</p>
                </details>
              )}
              {board ? (
                <div class="tbl-scroll">
                  <table class="tbl fund-calc">
                    <thead>
                      <tr><th rowspan={2}>Deild og skil</th><th colspan={3}>Vegna æfingagjalda ({rule.fees}%)</th><th colspan={3}>Vegna iðkendafjölda ({rule.players}%)</th><th rowspan={2} class="num">Jafnt ({rule.equal}%)</th><th rowspan={2} class="num">Úthlutun</th></tr>
                      <tr><th class="num">Æfingagjöld</th><th class="num">Hlutfall</th><th class="num">Styrkur</th><th class="num">Iðkendur</th><th class="num">Hlutfall</th><th class="num">Styrkur</th></tr>
                    </thead>
                    <tbody>{shares.map((s) => {
                      const cl = clubs.find((x) => x.id === s.club_id)!;
                      const r = rep(s.club_id);
                      return (
                        <tr class={s.total ? '' : 'muted'}>
                          <td><strong>{cl.name}</strong><div class="fund-skil small">{!r ? <span class="pill draft">Ekki skilað</span> : <>
                            {onTime(r) ? <span class="pill published">{dateLong(r.submitted_at)}</span> : <span class="pill rejected">Of seint: {dateLong(r.submitted_at)}</span>}
                            {!preOk(pre[s.club_id]) && <div><a href={`/stjorn/sjodir/forsendur?ar=${y}`}>Forsendur vantar</a></div>}
                            <form method="post" action={`/stjorn/sjodir/barna/gilt?ar=${y}`} class="inline">
                              <input type="hidden" name="payout" value={po.key} /><input type="hidden" name="club_id" value={String(s.club_id)} />
                              <select name="accepted" aria-label={`Taka skil ${cl.name} gild`} data-autosubmit>
                                <option value="" selected={r.accepted == null}>Sjálfvirkt</option><option value="1" selected={r.accepted === 1}>Tekið gilt</option><option value="0" selected={r.accepted === 0}>Ekki tekið gilt</option>
                              </select>
                            </form></>}</div></td>
                          <td class="num">{r ? kr(s.aefingagjold) : '—'}</td><td class="num">{pctTxt(s.feesPct)}</td><td class="num">{kr(s.fees)}</td>
                          <td class="num">{r || po.key === 'lok' ? fmtNum(s.idkendur) : '—'}</td><td class="num">{pctTxt(s.playersPct)}</td><td class="num">{kr(s.players)}</td>
                          <td class="num">{kr(s.equal)}</td><td class="num"><strong>{kr(s.total)}</strong></td>
                          
                        </tr>
                      );
                    })}</tbody>
                    <tfoot><tr><th>Samtals</th>
                      <th class="num">{kr(shares.filter((s) => s.total).reduce((a, s) => a + s.aefingagjold, 0))}</th><th class="num">100%</th><th class="num">{kr(shares.reduce((a, s) => a + s.fees, 0))}</th>
                      <th class="num">{fmtNum(shares.filter((s) => s.total).reduce((a, s) => a + s.idkendur, 0))}</th><th class="num">100%</th><th class="num">{kr(shares.reduce((a, s) => a + s.players, 0))}</th>
                      <th class="num">{kr(shares.reduce((a, s) => a + s.equal, 0))}</th><th class="num">{kr(shares.reduce((a, s) => a + s.total, 0))}</th></tr></tfoot>
                  </table>
                </div>
              ) : null}
              <ReportForm y={y} po={po.key} clubs={clubs} board={board} rep={board ? undefined : rep(user.club_id!)} open={open || board} lok={po.key === 'lok'} />
              {board && pot > 0 && (
                <form method="post" action={`/stjorn/sjodir/barna/stadfesta?ar=${y}`} class="inline" data-confirm={`Staðfesta ${po.label.toLowerCase()} ${y}, ${kr(shares.reduce((a, s) => a + s.total, 0))}? ${done.length ? 'Fyrri staðfesting verður leyst af hólmi.' : ''}`}>
                  <input type="hidden" name="payout" value={po.key} />
                  <button class="btn">{done.length ? 'Staðfesta aftur' : 'Staðfesta útborgun'}</button>
                </form>
              )}
            </section>
          );
        })}
        {board && (
          <section class="panel">
            <h2>Skipting útborgana {y}</h2>
            <form method="post" action={`/stjorn/sjodir/barna/hlutfall?ar=${y}`}>
              <table class="tbl">
                <thead><tr><th>Útborgun</th><th class="num">Hlutfall af sjóðnum</th><th class="num">Æfingagjöld</th><th class="num">Iðkendafjöldi</th><th class="num">Jafnt milli deilda</th></tr></thead>
                <tbody>{PAYOUTS.map((po) => (
                  <tr><td>{po.label}</td>{(['pct', 'fees', 'players', 'equal'] as const).map((k) => (
                    <td class="num"><input class="num-input" name={`${po.key}_${k}`} inputmode="numeric" value={String(rules[po.key][k])} aria-label={`${po.label}: ${k}`} /> %</td>
                  ))}</tr>
                ))}</tbody>
              </table>
              <p class="help">Skv. reglum 40% 1. maí, 50% 15. nóvember og 10% lokauppgjör 1. febrúar; 50% æfingagjöld, 30% iðkendafjöldi og 20% jafnt. Í lokauppgjöri er ekki skilað iðkendalista og þá skiptist 80% eftir æfingagjöldum og 20% jafnt, eins og í úthlutun 2015. Útborganirnar eiga samtals að vera 100% og hver lína líka.</p>
              <div class="form-actions"><button class="btn ghost">Vista hlutföll</button></div>
            </form>
          </section>
        )}
      </>
    ));
  });

  const ReportForm = ({ y, po, clubs, board, rep, open, lok }: { y: number; po: string; clubs: { id: number; name: string }[]; board: boolean; rep?: Report; open: boolean; lok: boolean }) => !open ? (
    rep ? <p>Skilað {dateLong(rep.submitted_at)}: {fmtNum(rep.idkendur)} iðkendur, {kr(rep.aefingagjold)}.</p> : <p class="muted">Skilafrestur er liðinn og deildin skilaði ekki gögnum.</p>
  ) : (
    <details class="fund-report" open={!board && !rep}>
      <summary>{board ? 'Skrá skil fyrir deild' : rep ? `Skilað ${dateLong(rep.submitted_at)}: ${fmtNum(rep.idkendur)} iðkendur, ${kr(rep.aefingagjold)}. Breyta` : 'Skila gögnum'}</summary>
      <form method="post" action={`/stjorn/sjodir/barna/skil?ar=${y}`} class="form-grid">
        <input type="hidden" name="payout" value={po} />
        {board && <div class="field"><label for={`r-date-${po}`}>Gögn bárust</label><input id={`r-date-${po}`} name="submitted" type="date" /><small class="help">Dagurinn sem gjaldkeri fékk gögnin. Tómt = í dag.</small></div>}
        {board && <div class="field"><label for={`r-club-${po}`}>Deild</label><select id={`r-club-${po}`} name="club_id" required><option value="">Veldu deild</option>{clubs.map((cl) => <option value={String(cl.id)}>{cl.name}</option>)}</select></div>}
        {!lok && (
          <div class="field wide count-list">
            <label for={`r-list-${po}`}>Reikna úr iðkendalista (valfrjálst)</label>
            {/* Enginn name-eiginleiki: kennitölurnar eru aðeins taldar í vafranum og fara aldrei á vefþjóninn */}
            <textarea id={`r-list-${po}`} rows={4} data-count-list placeholder="Límdu dálkana Kennitala og Æfingagjald úr Excel" />
            <small class="help">Kennitölurnar eru aðeins taldar hér í vafranum og eru ekki sendar. Hver kennitala er talin einu sinni og gjöldin lögð saman. Iðkendalistanum sjálfum er skilað til gjaldkera aðalstjórnar eins og áður.</small>
            <small class="help" data-count-out aria-live="polite"></small>
          </div>
        )}
        {!lok && <div class="field"><label for={`r-idk-${po}`}>Fjöldi iðkenda</label><input id={`r-idk-${po}`} name="idkendur" inputmode="numeric" required value={rep ? String(rep.idkendur) : ''} data-count-idk /></div>}
        <div class="field"><label for={`r-gj-${po}`}>{lok ? 'Æfingagjöld ársins skv. ársreikningi (kr.)' : 'Greidd æfingagjöld (kr.)'}</label><input id={`r-gj-${po}`} name="aefingagjold" inputmode="numeric" required value={rep ? fmtNum(rep.aefingagjold) : ''} data-count-sum /></div>
        <div class="form-actions"><button class="btn">{rep ? 'Uppfæra skil' : 'Skila'}</button></div>
      </form>
    </details>
  );

  app.post('/barna/skil', async (c) => {
    const user = c.get('user')!;
    const db = c.env.DB;
    const y = year(c);
    const f = await c.req.formData();
    const po = PAYOUTS.find((p) => p.key === f.get('payout'));
    if (!po) return c.redirect(`/stjorn/sjodir/barna?ar=${y}`);
    const board = isBoard(user);
    const clubId = board ? Number(f.get('club_id')) || 0 : user.club_id!;
    if (!clubId) return c.redirect(`/stjorn/sjodir/barna?ar=${y}&e=` + encodeURIComponent('Veldu deild.'));
    if (!board && new Date().toISOString().slice(0, 10) > deadline(po.date(y))) return c.redirect(`/stjorn/sjodir/barna?ar=${y}&e=` + encodeURIComponent('Skilafrestur er liðinn. Hafðu samband við gjaldkera aðalstjórnar.'));
    // Aðalstjórn getur skráð daginn sem gögnin bárust; deildir skila alltaf með deginum í dag
    const day = String(f.get('submitted') ?? '');
    const submitted = board && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day} 12:00:00` : new Date().toISOString().slice(0, 19).replace('T', ' ');
    await run(db, `INSERT INTO fund_reports (year, payout, club_id, idkendur, aefingagjold, submitted_at, submitted_by) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(year, payout, club_id) DO UPDATE SET idkendur = excluded.idkendur, aefingagjold = excluded.aefingagjold, submitted_at = excluded.submitted_at, submitted_by = excluded.submitted_by`,
      y, po.key, clubId, po.key === 'lok' ? 0 : toInt(f.get('idkendur')), toInt(f.get('aefingagjold')), submitted, user.id);
    return c.redirect(`/stjorn/sjodir/barna?ar=${y}&m=` + encodeURIComponent(`Skil vegna ${po.label.toLowerCase()} vistuð.`));
  });

  app.post('/barna/gilt', async (c) => {
    if (!isBoard(c.get('user')!)) return c.text('Aðeins aðalstjórn.', 403);
    const y = year(c);
    const f = await c.req.formData();
    const v = f.get('accepted') === '1' ? 1 : f.get('accepted') === '0' ? 0 : null;
    await run(c.env.DB, 'UPDATE fund_reports SET accepted = ? WHERE year = ? AND payout = ? AND club_id = ?', v, y, String(f.get('payout')), Number(f.get('club_id')));
    return c.redirect(`/stjorn/sjodir/barna?ar=${y}`);
  });

  app.post('/barna/hlutfall', async (c) => {
    if (!isBoard(c.get('user')!)) return c.text('Aðeins aðalstjórn.', 403);
    const y = year(c);
    const f = await c.req.formData();
    const v = Object.fromEntries(PAYOUTS.map((p) => [p.key, Object.fromEntries((['pct', 'fees', 'players', 'equal'] as const).map((k) => [k, Math.min(100, toInt(f.get(`${p.key}_${k}`)))]))])) as Record<string, Record<string, number>>;
    const sum = PAYOUTS.reduce((s, p) => s + v[p.key].pct, 0);
    if (sum !== 100) return c.redirect(`/stjorn/sjodir/barna?ar=${y}&e=` + encodeURIComponent(`Útborganirnar eru samtals ${sum}% af sjóðnum en eiga að vera 100%. Ekkert var vistað.`));
    const bad = PAYOUTS.find((p) => v[p.key].fees + v[p.key].players + v[p.key].equal !== 100);
    if (bad) return c.redirect(`/stjorn/sjodir/barna?ar=${y}&e=` + encodeURIComponent(`${bad.label}: æfingagjöld, iðkendafjöldi og jafn hlutur eiga samtals að vera 100%. Ekkert var vistað.`));
    await setSetting(c.env.DB, `sjodir_pct_${y}`, JSON.stringify(v));
    return c.redirect(`/stjorn/sjodir/barna?ar=${y}&m=` + encodeURIComponent('Hlutföll vistuð.'));
  });

  app.post('/barna/stadfesta', async (c) => {
    const user = c.get('user')!;
    if (!isBoard(user)) return c.text('Aðeins aðalstjórn.', 403);
    const db = c.env.DB;
    const y = year(c);
    const f = await c.req.formData();
    const po = PAYOUTS.find((p) => p.key === f.get('payout'));
    if (!po) return c.redirect(`/stjorn/sjodir/barna?ar=${y}`);
    const budget = (await one<{ budget: number }>(db, "SELECT budget FROM fund_years WHERE year = ? AND fund = 'barna'", y))?.budget ?? 0;
    const rule = (await payoutRules(db, y))[po.key];
    const pot = Math.round(budget * rule.pct / 100);
    const clubs = await clubsOf(db);
    const reports = await all<Report & { payout: string }>(db, 'SELECT payout, club_id, idkendur, aefingagjold, submitted_at, accepted FROM fund_reports WHERE year = ?', y);
    const due = deadline(po.date(y));
    const rows = await Promise.all(clubs.map(async (cl) => {
      const r = reports.find((x) => x.payout === po.key && x.club_id === cl.id);
      const ok = !!r && (r.accepted === 1 || (r.accepted == null && r.submitted_at.slice(0, 10) <= due && preOk(await forsendurFor(db, y, cl.id))));
      const idk = po.key === 'lok' ? (reports.find((x) => x.payout === 'haust' && x.club_id === cl.id)?.idkendur ?? 0) : (r?.idkendur ?? 0);
      return { club_id: cl.id, idkendur: idk, aefingagjold: r?.aefingagjold ?? 0, eligible: ok };
    }));
    const shares = barnaShares(pot, rows, rule).filter((s) => s.total > 0);
    await run(db, "DELETE FROM fund_awards WHERE year = ? AND fund = 'barna' AND source = ?", y, po.key);
    for (const s of shares) await run(db, "INSERT INTO fund_awards (year, fund, club_id, amount, note, source, created_by) VALUES (?, 'barna', ?, ?, ?, ?, ?)",
      y, s.club_id, s.total, `${po.label} ${y}`, po.key, user.id);
    return c.redirect(`/stjorn/sjodir/barna?ar=${y}&m=` + encodeURIComponent(`${po.label} ${y} staðfest: ${kr(shares.reduce((a, s) => a + s.total, 0))} til ${shares.length} deilda.`));
  });

  return app;
}
