// Skipulag æfinga: hliðarverkefni sem aðeins master sér (/stjorn/skipulag).
// Drög að æfingatöflum eru geymd sér (plans, plan_groups, plan_items) og hafa engin áhrif á birtu töfluna á vefnum
// fyrr en þau eru birt. Birting skiptir aðeins út æfingum deildanna sem eru í töflunni og má afturkalla.
//
// Vinnuferlið:
//  1. Skrá hópa og þarfir: deild, heiti, aldur (ár), kyn, staður, fjöldi æfinga á viku, lengd og þjálfarar.
//  2. „Samþykkja og raða“: forritið raðar æfingunum sjálft inn í vikutöfluna (src/skipulag.ts, keyrt í vafranum).
//  3. Draga og sleppa æfingum á milli daga og tíma. Árekstrar (aldur, þjálfari, staður) birtast og hverfa jafnóðum.
import { Hono, type Context } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, all, one, run, dateTime, dateLong, logRevision } from '../lib';
import { masterOf, featureFlags } from '../features';
import { asset } from '../static';
import { ablerSnapshot, ablerDivisionsOf } from '../abler';
import { type PlanItem, type PlanGroup, SPACE, SPACE_SHORT, SPLIT, coachWindow, RULES, DAYS, DAYS_SHORT, GENDER, MAX_AGE, parseAges, findConflicts, conflictKey, SPACE_MAY, conflictsFor, ageLabel, gradeHint, coachList, toMin, toTime, placeClass, CLUB_DAYS, GROUP_DAYS, weekdaysOnlyOf, defaultDays, type AgeBand, DEFAULT_BANDS, bandLabel, bandName, bandFor } from '../skipulag';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;
type Plan = { id: number; name: string; note: string; created_at: string; updated_at: string; weekday_start: string; weekday_end: string; weekend_start: string; weekend_end: string; age_bands: string; day_windows: string; dismissed: string;
  step: number; default_duration: number; season_year: number | null; season_start: string | null; season_end: string | null; facilities: string; clubs: string;
  published_at: string | null; published_clubs: string; published_backup: string };
type Club = { id: number; slug: string; name: string };

const BASE = '/stjorn/skipulag';
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;
const pad = (t: string) => (TIME.test(t) ? t.padStart(5, '0') : t);
const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

async function loadItems(db: D1Database, planId: number) {
  return all<PlanItem>(db, `SELECT i.*, c.name AS club FROM plan_items i JOIN clubs c ON c.id = i.club_id WHERE i.plan_id = ? ORDER BY i.day, i.start_time, c.name`, planId);
}
async function loadGroups(db: D1Database, planId: number) {
  return all<PlanGroup>(db, `SELECT g.*, c.name AS club FROM plan_groups g JOIN clubs c ON c.id = g.club_id WHERE g.plan_id = ? ORDER BY c.name, g.age_from, g.group_name`, planId);
}
async function capacities(db: D1Database, planId: number, bands: AgeBand[] = []) {
  const [rows, coaches, links, gdays, cdays] = await Promise.all([
    all<{ name: string; capacity: number }>(db, 'SELECT name, capacity FROM plan_locations WHERE plan_id = ? ORDER BY name', planId),
    all<{ name: string; available_from: string; available_until: string }>(db, 'SELECT name, available_from, available_until FROM plan_coaches WHERE plan_id = ?', planId),
    all<{ id: number; space: number }>(db, 'SELECT id, space FROM plan_groups WHERE plan_id = ? AND space BETWEEN 2 AND 4', planId),
    all<{ id: number; club_id: number; days: number }>(db, 'SELECT id, club_id, days FROM plan_groups WHERE plan_id = ?', planId),
    all<{ club_id: number; days: number }>(db, 'SELECT club_id, days FROM plan_clubs WHERE plan_id = ?', planId),
  ]);
  const weekdaysOnly = weekdaysOnlyOf(gdays, new Map(cdays.map((x) => [x.club_id, x.days])));
  const space: Record<number, number> = Object.fromEntries(links.map((l) => [l.id, l.space]));
  const map = new Map(rows.map((r) => [r.name.trim().toLowerCase(), r.capacity]));
  const coachHours = coachHoursOf(coaches);
  return { rows, coachHours, space, weekdaysOnly, ctx: { capacity: (loc: string) => map.get(loc.trim().toLowerCase()) ?? 1, bands, coachHours, space, weekdaysOnly } };
}
/** Hvenær þjálfarar geta þjálfað virka daga; aðeins þeir sem hafa skráðan tíma. */
function coachHoursOf(rows: { name: string; available_from: string; available_until: string }[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const r of rows) {
    if (!TIME.test(r.available_from) && !TIME.test(r.available_until)) continue;
    const a = TIME.test(r.available_from) ? toMin(r.available_from) : 0, b = TIME.test(r.available_until) ? toMin(r.available_until) : 24 * 60;
    if (b > a) out[r.name.trim().toLowerCase()] = [a, b];
  }
  return out;
}
/** Tryggir að allir staðir í skipulaginu séu í staðatöflunni (sjálfgefið rúma þeir eina æfingu). */
async function syncLocations(db: D1Database, planId: number) {
  await run(db, `INSERT OR IGNORE INTO plan_locations (plan_id, name, capacity)
    SELECT DISTINCT ?, trim(location), 1 FROM (SELECT location FROM plan_items WHERE plan_id = ? UNION SELECT location FROM plan_groups WHERE plan_id = ?) WHERE trim(location) <> ''`, planId, planId, planId);
}
function parseBands(raw: string): AgeBand[] {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((b) => b && Number.isFinite(Number(b.upTo)) && TIME.test(b.from) && TIME.test(b.until)).map((b) => ({ upTo: Number(b.upTo), from: b.from, until: b.until })).sort((a, b) => a.upTo - b.upTo) : [];
  } catch { return []; }
}
/** Hlutar sem hægt er að velja í Deildir og hópar: á skiptum stað aðeins upp að skiptingunni (t.d. ½ ef skipt í tvennt). */
const spaceOptions = (cap: number, current: number) => [2, 3, 4].filter((v) => cap <= 1 || v <= cap || v === current);
/** Tímarammi hvers dags: úr day_windows ef hann er skráður, annars virkir dagar / helgar */
function dayTimes(p: Plan): [string, string][] {
  let v: Record<string, [string, string]> = {};
  try { v = JSON.parse(p.day_windows || '{}') ?? {}; } catch { /* tómt */ }
  return [1, 2, 3, 4, 5, 6, 7].map((d) => {
    const w = v[d];
    return w && TIME.test(w[0]) && TIME.test(w[1]) && toMin(w[1]) > toMin(w[0]) ? [w[0], w[1]] : d >= 6 ? [p.weekend_start, p.weekend_end] : [p.weekday_start, p.weekday_end];
  });
}
function planWindow(p: Plan) {
  const t = dayTimes(p);
  return { weekday: [toMin(p.weekday_start), toMin(p.weekday_end)], weekend: [toMin(p.weekend_start), toMin(p.weekend_end)],
    days: Object.fromEntries(t.map(([a, b], i) => [i + 1, [toMin(a), toMin(b)]])) };
}
/** Texti eins og „Mán, Mið kl. 13:00–22:00 · Þri, Fim, Fös kl. 14:00–22:00 · Lau, Sun kl. 09:00–20:00“ */
function windowText(p: Plan) {
  const groups = new Map<string, number[]>();
  dayTimes(p).forEach(([a, b], i) => { const k = `${a}–${b}`; groups.set(k, [...(groups.get(k) ?? []), i + 1]); });
  return [...groups].map(([k, ds]) => `${ds.length === 5 && ds[4] === 5 && ds[0] === 1 ? 'Virka daga' : ds.length === 2 && ds[0] === 6 ? 'Um helgar' : ds.length === 7 ? 'Alla daga' : ds.map((d) => DAYS_SHORT[d]).join(', ')} kl. ${k}`).join(' · ');
}
function dismissedOf(p: Plan): string[] {
  try { const v = JSON.parse(p.dismissed || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}
/** Villur (ekki ábendingar) sem hafa ekki verið hundsaðar */
function activeConflicts(p: Plan, items: PlanItem[], ctx: Parameters<typeof findConflicts>[1]) {
  const d = new Set(dismissedOf(p));
  return findConflicts(items, ctx).filter((k) => !d.has(conflictKey(k, items)));
}
const touch = (db: D1Database, planId: number) => run(db, "UPDATE plans SET updated_at = datetime('now') WHERE id = ?", planId);

// ---------- Ferlið: sameiginlegt ----------
const STEPS: [number, string][] = [[1, 'Stofna'], [2, 'Lengd æfinga'], [3, 'Aðstaða'], [4, 'Deildir og hópar'], [5, 'Þjálfarar'], [6, 'Æfingatímar'], [7, 'Raða og stilla']];
const DURATIONS = [40, 45, 50, 60, 75, 90];
/** Næsta haust: eftir maí er miðað við næsta ár */
function defaultSeason(now = new Date()) { return now.getMonth() < 5 ? now.getFullYear() : now.getFullYear() + 1; }
function seasonFrom(v: unknown) { const y = Math.round(Number(v)); return y >= 2000 && y <= 2100 ? y : defaultSeason(); }
const ISO_DATE = /^(20\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Upphaf og lok tímabils úr formi. Sjálfgefið 1. september til 31. maí. Aldur miðast við árið sem tímabilið hefst. */
function seasonDates(f: FormData) {
  const s = String(f.get('season_start') ?? ''), e = String(f.get('season_end') ?? '');
  const start = ISO_DATE.test(s) ? s : `${seasonFrom(f.get('season_year'))}-09-01`;
  const year = Number(start.slice(0, 4));
  const end = ISO_DATE.test(e) && e > start ? e : `${start.slice(5) <= '05-31' ? year : year + 1}-${start.slice(5) <= '05-31' ? '12-31' : '05-31'}`;
  return { start, end, year };
}
const seasonText = (p: Pick<Plan, 'season_start' | 'season_end'>) => p.season_start ? `${dateLong(p.season_start)} – ${dateLong(p.season_end)}` : '';

function Stepper({ p, current }: { p?: Plan; current: number }) {
  const reached = p?.step ?? 1;
  return (
    <nav class="sk-steps" aria-label="Skref við gerð æfingatöflu">
      <ol>{STEPS.map(([n, label]) => {
        const cls = n === current ? 'on' : n < current || n <= reached ? 'done' : '';
        const inner = <><span class="n">{n}</span>{label}</>;
        return <li class={cls}>{p && n <= Math.max(reached, current) && n !== current ? <a href={n >= 7 ? `${BASE}/${p.id}` : `${BASE}/${p.id}/skref/${n}`}>{inner}</a> : <span aria-current={n === current ? 'step' : undefined}>{inner}</span>}</li>;
      })}</ol>
    </nav>
  );
}

type Suggestion = { group_name: string; age: string; age_from: number | null; age_to: number | null; gender: string; location: string; sessions: number; duration: number; coaches: string };
/** Tillögur að hópum úr birtu æfingatöflunni: einn hópur á hvert heiti í hverri deild, með fjölda æfinga, stað og lengd. */
async function suggestions(db: D1Database): Promise<Map<number, Suggestion[]>> {
  const rows = await all<{ club_id: number; slug: string; group_name: string; age: string; gender: string; location: string; start_time: string; end_time: string; coach: string }>(db,
    'SELECT p.club_id, c.slug, p.group_name, p.age, p.gender, p.location, p.start_time, p.end_time, p.coach FROM practices p JOIN clubs c ON c.id = p.club_id ORDER BY c.name, p.group_name, p.day');
  const most = <T,>(xs: T[]) => { const n = new Map<T, number>(); for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1); return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const groups = new Map<string, typeof rows>();
  for (const r of rows) { const k = r.club_id + '|' + r.group_name.trim().toLowerCase(); groups.set(k, [...(groups.get(k) ?? []), r]); }
  const out = new Map<number, Suggestion[]>();
  for (const list of groups.values()) {
    const r = list[0];
    const ages = parseAges(list.find((x) => x.age)?.age ?? '', r.group_name, r.slug);
    const lens = list.map((x) => toMin(x.end_time) - toMin(x.start_time)).filter((m) => m > 0);
    out.set(r.club_id, [...(out.get(r.club_id) ?? []), {
      group_name: r.group_name.trim(), age: list.find((x) => x.age)?.age ?? '', age_from: ages?.[0] ?? null, age_to: ages?.[1] ?? null, gender: r.gender,
      location: most(list.map((x) => x.location.trim()).filter(Boolean)) ?? '', sessions: Math.min(7, list.length), duration: most(lens) ?? 0,
      coaches: [...new Set(list.flatMap((x) => coachList(x.coach)))].join(', '),
    }]);
  }
  return out;
}

/** Fæðingarár hóps út frá aldri: [elsta ár, yngsta ár]; fullorðnir fá aðeins yngsta ár. */
function birthYears(g: { age_from: number | null; age_to: number | null }, season: number): [string, string] {
  if (g.age_from == null) return ['', ''];
  return [g.age_to == null || g.age_to >= MAX_AGE ? '' : String(season - g.age_to), String(season - g.age_from)];
}
/** Aldur út frá fæðingarárum. Aðeins „til“ = og eldri (fullorðnir). Tómt = óþekkt. */
function agesFromYears(yfrom: string, yto: string, season: number, fallback: { age_from: number | null; age_to: number | null }): [number | null, number | null] {
  const a = /^\d{4}$/.test(yfrom.trim()) ? Number(yfrom) : null, b = /^\d{4}$/.test(yto.trim()) ? Number(yto) : null;
  if (a == null && b == null) return yfrom.trim() || yto.trim() ? [fallback.age_from, fallback.age_to] : [null, null];
  const clamp = (x: number) => Math.min(MAX_AGE, Math.max(2, x));
  if (a == null) return [clamp(season - b!), MAX_AGE];
  if (b == null) return [clamp(season - a), clamp(season - a)];
  const lo = clamp(season - Math.max(a, b)), hi = clamp(season - Math.min(a, b));
  return [lo, hi];
}

/** Staðir sem koma til greina: úr síðustu æfingatöflu, sundlaugin og það sem skipulagið hefur þegar. */
async function knownFacilities(db: D1Database, planId: number) {
  const [live, planLocs] = await Promise.all([
    all<{ location: string; n: number }>(db, "SELECT trim(location) AS location, count(*) AS n FROM practices WHERE trim(location) <> '' GROUP BY trim(location) ORDER BY n DESC"),
    all<{ name: string }>(db, 'SELECT name FROM plan_locations WHERE plan_id = ? ORDER BY name', planId),
  ]);
  const out = live.map((l) => ({ name: l.location, hint: `${l.n} æfingar í síðustu æfingatöflu` }));
  if (!out.some((o) => /sund|laug/i.test(o.name))) out.push({ name: 'Sundlaugin', hint: '' });
  for (const l of planLocs) if (!out.some((o) => o.name === l.name)) out.push({ name: l.name, hint: '' });
  return out;
}

/** Þjálfarar sem þekkjast: úr Abler (aðeins nafn) og úr síðustu æfingatöflu. */
async function knownCoaches(db: D1Database) {
  const abler = (await ablerSnapshot(db)).coaches.map((c) => String(c.name ?? '').trim()).filter(Boolean);
  const tafla = (await all<{ coach: string }>(db, "SELECT DISTINCT coach FROM practices WHERE coach <> ''")).flatMap((r) => coachList(r.coach));
  const names = new Map<string, { name: string; source: string }>();
  for (const n of abler) names.set(n.toLowerCase(), { name: n, source: 'abler' });
  for (const n of tafla) if (!names.has(n.toLowerCase())) names.set(n.toLowerCase(), { name: n, source: 'tafla' });
  return { names: [...names.values()].sort((a, b) => a.name.localeCompare(b.name, 'is')), abler: new Set(abler.map((x) => x.toLowerCase())).size, tafla: new Set(tafla.map((x) => x.toLowerCase())).size };
}
/** Þjálfarar hverrar deildar: úr Abler (hópar í Abler-deildum hennar), úr síðustu æfingatöflu og þeir sem eru þegar á hópum hennar í skipulaginu. */
async function coachesByClub(db: D1Database, planId: number) {
  const [snap, clubs, tafla, mine] = await Promise.all([
    ablerSnapshot(db),
    all<{ id: number; abler_division_id: number | null; abler_extra_divisions: string | null }>(db, 'SELECT id, abler_division_id, abler_extra_divisions FROM clubs'),
    all<{ club_id: number; coach: string }>(db, "SELECT DISTINCT club_id, coach FROM practices WHERE coach <> ''"),
    all<{ club_id: number; coaches: string }>(db, "SELECT club_id, coaches FROM plan_groups WHERE plan_id = ? AND coaches <> ''", planId),
  ]);
  const divClub = new Map<number, number>();
  for (const cl of clubs) for (const d of ablerDivisionsOf(cl)) divClub.set(d, cl.id);
  const groupClub = new Map(snap.groups.map((g) => [g.id, divClub.get(g.divisionId)]));
  const out = new Map<number, Map<string, string>>();
  const add = (club: number | undefined, name: string) => {
    const n = name.trim(); if (!club || !n) return;
    const m = out.get(club) ?? new Map<string, string>(); if (!m.has(n.toLowerCase())) m.set(n.toLowerCase(), n); out.set(club, m);
  };
  for (const co of snap.coaches) add(groupClub.get(co.groupId ?? -1), String(co.name ?? ''));
  for (const r of tafla) for (const n of coachList(r.coach)) add(r.club_id, n);
  for (const r of mine) for (const n of coachList(r.coaches)) add(r.club_id, n);
  return new Map([...out].map(([k, m]) => [k, [...m.values()].sort((a, b) => a.localeCompare(b, 'is'))]));
}
/** Allir þjálfarar sem eru á hópum eru í þjálfaralista skipulagsins; þeir sem eru hvergi og hafa engan tíma detta út. */
async function syncCoaches(db: D1Database, planId: number) {
  const groups = await all<{ coaches: string }>(db, 'SELECT coaches FROM plan_groups WHERE plan_id = ?', planId);
  const used = new Map<string, string>();
  for (const g of groups) for (const n of coachList(g.coaches)) used.set(n.toLowerCase(), n);
  const have = await all<{ name: string; available_from: string; available_until: string }>(db, 'SELECT name, available_from, available_until FROM plan_coaches WHERE plan_id = ?', planId);
  const known = used.size ? await knownCoaches(db) : { names: [] as { name: string; source: string }[] };
  const stmts: D1PreparedStatement[] = [];
  for (const [k, n] of used) if (!have.some((h) => h.name.toLowerCase() === k)) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO plan_coaches (plan_id, name, source) VALUES (?, ?, ?)').bind(planId, n, known.names.find((x) => x.name.toLowerCase() === k)?.source ?? ''));
  }
  for (const h of have) if (!used.has(h.name.toLowerCase()) && !h.available_from && !h.available_until) stmts.push(db.prepare('DELETE FROM plan_coaches WHERE plan_id = ? AND name = ?').bind(planId, h.name));
  if (stmts.length) await db.batch(stmts);
}
/** Hópar með æskilegum tíma deildar þar sem hópurinn hefur ekki eigin tíma (fyrir röðunina). */
async function effectiveGroups(db: D1Database, planId: number, groups: PlanGroup[]) {
  const prefs = new Map((await all<{ club_id: number; pref_from: string; pref_to: string }>(db, 'SELECT * FROM plan_clubs WHERE plan_id = ?', planId)).map((x) => [x.club_id, x]));
  return groups.map((g) => (g.pref_from && g.pref_to) || !prefs.get(g.club_id)?.pref_from ? g : { ...g, pref_from: prefs.get(g.club_id)!.pref_from, pref_to: prefs.get(g.club_id)!.pref_to });
}

export function skipulagRoutes(page: PageFn) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    // Master alltaf; stjórnendur þegar kveikt er á viðbótinni á master-síðunni
    const ok = masterOf(c) || (c.get('user')?.role === 'admin' && (await featureFlags(c.env.DB)).skipulag);
    if (!ok) return c.text('Þú hefur ekki aðgang að þessu.', 403);
    await next();
  });

  async function plan(c: Context<AppEnv>) {
    return one<Plan>(c.env.DB, 'SELECT * FROM plans WHERE id = ?', Number(c.req.param('id')));
  }
  const notFound = (c: Context<AppEnv>) => page(c, 'Fannst ekki', 'skipulag', <><h1>Fannst ekki</h1><p><a href={BASE}>Til baka í skipulag</a></p></>, { status: 404 });
  const crumbs = (p?: Plan) => <p class="crumbs"><a href={BASE}>Skipulag æfinga</a>{p && <> / <a href={`${BASE}/${p.id}`}>{p.name}</a></>}</p>;

  // ---------- Yfirlit ----------
  app.get('/', async (c) => {
    const plans = await all<Plan & { n: number; g: number }>(c.env.DB, 'SELECT p.*, (SELECT count(*) FROM plan_items i WHERE i.plan_id = p.id) AS n, (SELECT count(*) FROM plan_groups g WHERE g.plan_id = p.id) AS g FROM plans p ORDER BY p.updated_at DESC');
    const live = (await one<{ n: number }>(c.env.DB, 'SELECT count(*) AS n FROM practices'))?.n ?? 0;
    return page(c, 'Skipulag æfinga', 'skipulag', (
      <>
        <h1>Skipulag æfinga <span class="pill draft">Í prófun</span></h1>
        <p class="lead">Búðu til æfingatöflu skref fyrir skref: lengd æfinga, aðstaða, deildir og hópar, þjálfarar og hentugir tímar. Svo raðar forritið töflunni án árekstra og þú stillir hana með því að draga æfingar til. Drögin hafa engin áhrif á æfingatöfluna á vefnum ({live} æfingar) fyrr en þú birtir þau. Þá víkja aðeins æfingar deildanna í skipulaginu.</p>
        <p><a class="btn" href={`${BASE}/ny`}>+ Ný æfingatafla</a></p>
        {plans.length > 0 && (
          <table class="tbl">
            <thead><tr><th>Æfingatafla</th><th>Tímabil</th><th>Skref</th><th class="num">Hópar</th><th class="num">Æfingar</th><th>Síðast breytt</th></tr></thead>
            <tbody>{plans.map((p) => <tr><td><a href={p.step >= 7 ? `${BASE}/${p.id}` : `${BASE}/${p.id}/skref/${p.step}`}><strong>{p.name}</strong></a>{p.published_at && <> <span class="pill published">Á vefnum</span></>}{p.note && <div class="help">{p.note}</div>}</td><td>{seasonText(p) || '—'}</td><td>{Math.min(p.step, 7)}. {STEPS[Math.min(p.step, 7) - 1][1]}</td><td class="num">{p.g}</td><td class="num">{p.n}</td><td>{dateTime(p.updated_at)}</td></tr>)}</tbody>
          </table>
        )}
        <section class="panel">
          <h2>Hvað er athugað</h2>
          <ul>{RULES.map((r) => <li><strong>{r.label}.</strong> {r.help}</li>)}</ul>
          <p class="help">Fleiri atriði (t.d. ferðatími milli staða, hvíld milli æfinga eða skólatími) má bæta við síðar.</p>
        </section>
      </>
    ));
  });

  app.post('/', async (c) => {
    const db = c.env.DB;
    const f = await c.req.formData();
    const name = String(f.get('name') || '').trim().slice(0, 120) || 'Nýtt skipulag';
    const sd = seasonDates(f);
    const id = (await one<{ id: number }>(db, 'INSERT INTO plans (name, note, season_year, season_start, season_end, step, age_bands, weekday_start) VALUES (?, ?, ?, ?, ?, 2, ?, ?) RETURNING id', name, String(f.get('note') || '').trim().slice(0, 300), sd.year, sd.start, sd.end, JSON.stringify(DEFAULT_BANDS), '13:30'))!.id;
    if (f.get('afrita')) {
      const live = await all<{ club_id: number; slug: string; group_name: string; age: string; gender: string; day: number; start_time: string; end_time: string; location: string; coach: string; note: string }>(db,
        'SELECT p.*, c.slug FROM practices p JOIN clubs c ON c.id = p.club_id');
      const stmts = live.map((p) => {
        const a = parseAges(p.age, p.group_name, p.slug);
        return db.prepare(`INSERT INTO plan_items (plan_id, club_id, group_name, age, age_from, age_to, gender, day, start_time, end_time, location, coach, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id, p.club_id, p.group_name, p.age, a?.[0] ?? null, a?.[1] ?? null, p.gender, p.day, p.start_time, p.end_time, p.location, p.coach, p.note);
      });
      for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
      await syncLocations(db, id);
      await run(db, 'UPDATE plans SET step = 7 WHERE id = ?', id);
      return c.redirect(`${BASE}/${id}`);
    }
    return c.redirect(`${BASE}/${id}/skref/2`);
  });

  // ---------- Eitt skipulag: hópar, vikutafla og árekstrar ----------
  app.get('/:id{[0-9]+}', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const bands = parseBands(p.age_bands);
    const [items, groups, cap, clubs] = await Promise.all([loadItems(db, p.id), loadGroups(db, p.id).then((g) => effectiveGroups(db, p.id, g)), capacities(db, p.id, bands), all<Club>(db, 'SELECT id, slug, name FROM clubs ORDER BY name')]);
    if (p.step < 7) await goStep(db, p, 7);
    const others = await overlapping(db, p);
    const undo = await canUndo(db, p);
    const pubIds = new Set(p.published_clubs.split(',').map(Number));
    const publishedNames = clubs.filter((cl) => pubIds.has(cl.id)).map((cl) => cl.name);
    const m = c.req.query('m');
    const count = new Map<number, number>();
    for (const i of items) if (i.group_id != null) count.set(i.group_id, (count.get(i.group_id) ?? 0) + 1);
    const missing = groups.reduce((n, g) => n + Math.max(0, g.sessions - (count.get(g.id) ?? 0)), 0);
    const conflicts = activeConflicts(p, items, cap.ctx);
    const radad = c.req.query('radad');
    const data = {
      plan: { id: p.id, window: planWindow(p) },
      items, groups, bands, dismissed: dismissedOf(p), coachHours: cap.coachHours, space: cap.space, weekdaysOnly: cap.weekdaysOnly, capacities: Object.fromEntries(cap.rows.map((r) => [r.name.trim().toLowerCase(), r.capacity])),
      slugs: Object.fromEntries(clubs.map((cl) => [cl.id, cl.slug])),
    };
    const locations = [...new Set([...items, ...groups].map((i) => i.location.trim()).filter(Boolean))].sort();
    return page(c, p.name, 'skipulag', (
      <>
        {crumbs()}
        <h1>{p.name}</h1>
        {p.season_start && <p class="help">Tímabil: {seasonText(p)}</p>}
        <Stepper p={{ ...p, step: 7 }} current={7} />
        <OverlapNote others={others} />
        {p.note && <p class="lead">{p.note}</p>}
        {groups.length > 0 && items.length === 0 && radad == null && (
          <div class="flash warn" role="status">
            Allt er tilbúið: {groups.length} hópar með {groups.reduce((n, g) => n + g.sessions, 0)} æfingar á viku.
            {(() => { const noCoach = groups.filter((g) => !coachList(g.coaches).length).length, noAge = groups.filter((g) => g.age_from == null).length;
              return (noCoach || noAge) ? ` Athugaðu: ${[noCoach && `${noCoach} án þjálfara`, noAge && `${noAge} án aldurs`].filter(Boolean).join(', ')}.` : ''; })()}
            {' '}Smelltu á „Samþykkja og raða í töflu“ hér fyrir neðan.
          </div>
        )}
        {m === 'birt' && <div class="flash ok" role="status">Taflan er komin á vefinn. Aðeins æfingum deildanna í henni var skipt út.</div>}
        {m === 'afturkallad' && <div class="flash ok" role="status">Birtingin var afturkölluð og fyrri æfingar komnar aftur á vefinn.</div>}
        {radad != null && <div class="flash ok" role="status">{radad === '0' ? 'Engu þurfti að raða: allir hópar eru með þann fjölda æfinga sem þeir þurfa.' : `${radad} ${radad === '1' ? 'æfingu' : 'æfingum'} raðað í töfluna.`}{Number(c.req.query('arekstrar')) > 0 && ` ${c.req.query('arekstrar')} fundu engan tíma án árekstra og eru merktar rauðar; dragðu þær á annan tíma.`}</div>}

        <section class="panel" id="tafla">
          <div class="sk-head">
            <h2>Vikutafla</h2>
            <a class="btn ghost small" href={`${BASE}/${p.id}/ny`}>+ Stök æfing</a>
          </div>
          <p class="help">Dragðu æfingu á annan dag eða tíma. Athugasemdir um árekstra birtast strax og hverfa þegar árekstrinum er eytt. Smelltu á æfingu til að breyta henni.</p>
          {groups.length > 0 && (
            <div class="form-actions">
              <button class="btn" type="button" data-sk-rada disabled={missing === 0}>Samþykkja og raða í töflu{missing > 0 && ` (${missing})`}</button>
              <button class="btn ghost" type="button" data-sk-rada-allt>Raða öllu upp á nýtt</button>
              <span class="help">{missing > 0 ? `${missing} ${missing === 1 ? 'æfingu vantar' : 'æfingar vantar'} í töfluna. Æfingar sem eru þegar í töflunni haldast þar sem þær eru.` : 'Allir hópar eru komnir í töfluna.'}</span>
            </div>
          )}
          <div class="toolbar filter-bar">
            <div class="fb-field"><label for="sk-st">Staður</label><select id="sk-st" data-sk-filter="location"><option value="">Allir staðir</option>{locations.map((l) => <option value={l}>{l}</option>)}</select></div>
            <div class="fb-field"><label for="sk-d">Deild</label><select id="sk-d" data-sk-filter="club"><option value="">Allar deildir</option>{clubs.map((cl) => <option value={String(cl.id)}>{cl.name}</option>)}</select></div>
          </div>
          <p class="place-legend" aria-label="Litir eftir stað">{locations.map((l) => <span class={placeClass(l)}>{l}</span>)}</p>
          <div class="sk-board" data-sk-board></div>
          <p class="sk-status help" data-sk-status role="status"></p>
          <div class="sk-summary" data-sk-summary aria-live="polite">
            {/* Fyllt af skipulag.js; þetta sést ef JavaScript keyrir ekki */}
            <h3>{conflicts.length ? `${conflicts.length} athugasemdir` : 'Engar athugasemdir'}</h3>
            <ul class="sk-conflicts">{conflicts.map((k) => <li><span class="pill rejected">{k.label}</span> {k.message}</li>)}</ul>
          </div>
        </section>
        <section class="panel" id="hopar">
          <div class="sk-head"><h2>Hópar og þarfir</h2><a class="btn ghost small" href={`${BASE}/${p.id}/skref/4`}>Breyta hópum</a></div>
          {groups.length ? (
            <div class="tbl-scroll"><table class="tbl sk-groups">
              <thead><tr><th>Hópur</th><th>Aldur</th><th>Kyn</th><th>Staður</th><th class="num">Æfingar á viku</th><th class="num">Lengd</th><th>Þjálfarar</th></tr></thead>
              <tbody>{groups.map((g) => {
                const n = count.get(g.id) ?? 0;
                return (
                  <tr>
                    <td><a href={`${BASE}/${p.id}/hopur/${g.id}`}><strong>{g.group_name}</strong></a><div class="help">{g.club}</div></td>
                    <td>{ageLabel(g.age_from, g.age_to)}<div class="help">{gradeHint(g.age_from, g.age_to)}{(() => { const b = bandFor(bands, g.age_from, 1); return b ? `${gradeHint(g.age_from, g.age_to) ? ' · ' : ''}virka daga ${toTime(b[0])}–${toTime(b[1])}` : ''; })()}</div></td>
                    <td>{GENDER[g.gender]}</td><td>{g.location}{g.space && g.space >= 2 && g.space <= 4 ? <span class="help"> ({SPACE_SHORT[g.space]})</span> : null}</td>
                    <td class="num">{n === g.sessions ? g.sessions : <span class="pill pending" title="Í töflu / þörf">{n} / {g.sessions}</span>}</td>
                    <td class="num">{g.duration} mín.</td><td>{coachList(g.coaches).join(', ')}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : <p>Engir hópar skráðir enn. Byrjaðu á að <a href={`${BASE}/${p.id}/hopur/ny`}>bæta við hópi</a>, t.d. „Badmintondeild, 10–12 ára, 3 æfingar á viku í Íþróttahúsinu“.</p>}
        </section>


        <section class="panel">
          <h2>Tímar</h2>
          <p>{windowText(p)}.{bands.length > 0 && <> {bands.map((b, i) => `${bandName(bands, i)} ${b.from}–${b.until}`).join(', ')}.</>}</p>
          <p><a class="btn ghost small" href={`${BASE}/${p.id}/skref/6`}>Breyta tímum</a></p>
        </section>
        <section class="panel" id="birta">
          <h2>Birta á vefnum</h2>
          {p.published_at
            ? <p>Taflan var birt {dateTime(p.published_at)}. Æfingar {publishedNames.join(', ')} á vefnum koma úr henni. Breytingar sem þú gerir hér eftir fara ekki á vefinn fyrr en þú birtir aftur.</p>
            : <p>Þegar taflan er tilbúin víkja æfingar deildanna í henni á vefnum fyrir nýju æfingunum. Æfingatafla annarra deilda breytist ekki.</p>}
          <div class="form-actions">
            <a class="btn" href={`${BASE}/${p.id}/birta`}>{p.published_at ? 'Birta aftur' : 'Birta á vefnum'}</a>
            {undo && <form method="post" action={`${BASE}/${p.id}/afturkalla`} data-confirm="Setja fyrri æfingar þessara deilda aftur á vefinn?"><button class="btn ghost">Afturkalla birtingu</button></form>}
          </div>
        </section>
        <section class="panel">
          <h2>Eyða skipulagi</h2>
          <form method="post" action={`${BASE}/${p.id}/eyda`} data-confirm={`Eyða skipulaginu „${p.name}“? ${p.published_at ? 'Æfingarnar sem voru birtar haldast á vefnum.' : 'Birta æfingataflan breytist ekki.'}`}><button class="btn danger">Eyða skipulagi</button></form>
        </section>
        <script type="application/json" id="sk-data" dangerouslySetInnerHTML={{ __html: json(data) }} />
        <script type="module" src={asset('/js/skipulag.js')}></script>
      </>
    ));
  });

  /** Tímarammi vikunnar og tímar eftir aldri (skref 6) */
  async function saveTimes(db: D1Database, p: Plan, f: FormData) {
    const t = (k: keyof Plan) => { const v = pad(String(f.get(k) ?? '').trim()); return TIME.test(v) ? v : (p[k] as string); };
    const ups = f.getAll('band_upto'), froms = f.getAll('band_from'), untils = f.getAll('band_until');
    const bands: AgeBand[] = f.get('bands_on') ? ups.map((u, i) => ({ upTo: Math.round(Number(u)), from: pad(String(froms[i] ?? '')), until: pad(String(untils[i] ?? '')) }))
      .map((b) => ({ ...b, upTo: Math.min(b.upTo, MAX_AGE) })).filter((b) => b.upTo >= 2 && TIME.test(b.from) && TIME.test(b.until) && toMin(b.until) > toMin(b.from)) : [];
    const seen = new Set<number>();
    const clean = bands.sort((a, b) => a.upTo - b.upTo).filter((b) => (seen.has(b.upTo) ? false : (seen.add(b.upTo), true)));
    // Tímarammi hvers dags; virkir dagar / helgar (fyrir eldri hluta) = fyrsti og síðasti tími
    const old = dayTimes(p), dfrom = f.getAll('day_from'), dto = f.getAll('day_to');
    const days = old.map(([a, b], i) => {
      const x = pad(String(dfrom[i] ?? '').trim()), y = pad(String(dto[i] ?? '').trim());
      return f.has('day_from') && TIME.test(x) && TIME.test(y) && toMin(y) > toMin(x) ? [x, y] as [string, string] : [a, b] as [string, string];
    });
    const span = (ds: [string, string][]) => [ds.map((d) => d[0]).sort()[0], ds.map((d) => d[1]).sort().at(-1)!];
    const [wdS, wdE] = f.has('day_from') ? span(days.slice(0, 5)) : [t('weekday_start'), t('weekday_end')];
    const [weS, weE] = f.has('day_from') ? span(days.slice(5)) : [t('weekend_start'), t('weekend_end')];
    await run(db, 'UPDATE plans SET weekday_start = ?, weekday_end = ?, weekend_start = ?, weekend_end = ?, day_windows = ?, age_bands = ? WHERE id = ?',
      wdS, wdE, weS, weE, f.has('day_from') ? JSON.stringify(Object.fromEntries(days.map((d, i) => [i + 1, d]))) : p.day_windows, JSON.stringify(clean), p.id);
  }

  app.post('/:id{[0-9]+}/eyda', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    await run(c.env.DB, 'DELETE FROM plans WHERE id = ?', p.id);
    return c.redirect(`${BASE}?m=eytt`);
  });

  // ---------- Röðun og færslur (kallað úr skipulag.js) ----------
  /** Vistar æfingar sem röðunin í vafranum bjó til. replace = eyða fyrst öllum æfingum sem tilheyra hópum. */
  /** Hundsa athugasemd eða ábendingu ({ key }), eða sýna allar aftur ({ clear: true }) */
  app.post('/:id{[0-9]+}/hundsa', async (c) => {
    const p = await plan(c); if (!p) return c.json({ error: 'Fannst ekki' }, 404);
    const body = await c.req.json<{ key?: string; clear?: boolean }>().catch(() => null);
    const list = body?.clear ? [] : [...new Set([...dismissedOf(p), String(body?.key ?? '').slice(0, 400)].filter(Boolean))].slice(-500);
    await run(c.env.DB, 'UPDATE plans SET dismissed = ? WHERE id = ?', JSON.stringify(list), p.id);
    return c.json({ ok: true });
  });

  app.post('/:id{[0-9]+}/rada', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return c.json({ error: 'Fannst ekki' }, 404);
    const body = await c.req.json<{ replace?: boolean; items?: { group_id: number; day: number; start_time: string }[] }>().catch(() => null);
    if (!body || !Array.isArray(body.items)) return c.json({ error: 'Ógild beiðni' }, 400);
    const groups = new Map((await loadGroups(db, p.id)).map((g) => [g.id, g]));
    const stmts: D1PreparedStatement[] = [];
    if (body.replace) stmts.push(db.prepare('DELETE FROM plan_items WHERE plan_id = ? AND group_id IS NOT NULL').bind(p.id));
    for (const it of body.items.slice(0, 500)) {
      const g = groups.get(Number(it.group_id));
      const day = Math.round(Number(it.day)), start = toMin(String(it.start_time));
      if (!g || !(day >= 1 && day <= 7) || !Number.isFinite(start)) continue;
      stmts.push(db.prepare(`INSERT INTO plan_items (plan_id, club_id, group_id, group_name, age, age_from, age_to, gender, day, start_time, end_time, location, coach, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(p.id, g.club_id, g.id, g.group_name, ageLabel(g.age_from, g.age_to), g.age_from, g.age_to, g.gender, day, toTime(start), toTime(start + g.duration), g.location, coachList(g.coaches).join(', '), g.note));
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    await syncLocations(db, p.id);
    await touch(db, p.id);
    return c.json({ ok: true, saved: stmts.length - (body.replace ? 1 : 0) });
  });

  /** Draga og sleppa: ný staðsetning æfingar. Lengdin helst óbreytt. */
  app.post('/:id{[0-9]+}/:item{[0-9]+}/faera', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return c.json({ error: 'Fannst ekki' }, 404);
    const it = await one<PlanItem>(db, 'SELECT * FROM plan_items WHERE id = ? AND plan_id = ?', Number(c.req.param('item')), p.id);
    if (!it) return c.json({ error: 'Æfingin fannst ekki' }, 404);
    const body = await c.req.json<{ day?: number; start_time?: string }>().catch(() => ({} as { day?: number; start_time?: string }));
    const day = Math.round(Number(body.day)), start = toMin(String(body.start_time ?? ''));
    if (!(day >= 1 && day <= 7) || !Number.isFinite(start) || start < 0 || start > 23 * 60 + 45) return c.json({ error: 'Ógildur dagur eða tími' }, 400);
    const len = Number.isFinite(toMin(it.end_time)) && toMin(it.end_time) > toMin(it.start_time) ? toMin(it.end_time) - toMin(it.start_time) : 60;
    const end = Math.min(start + len, 24 * 60 - 1);
    await run(db, "UPDATE plan_items SET day = ?, start_time = ?, end_time = ?, updated_at = datetime('now') WHERE id = ?", day, toTime(start), toTime(end), it.id);
    await touch(db, p.id);
    return c.json({ ok: true, day, start_time: toTime(start), end_time: toTime(end) });
  });

  // ---------- Hópur (þörf) ----------
  async function groupForm(c: Context<AppEnv>, p: Plan, g: Partial<PlanGroup>, error?: string) {
    const db = c.env.DB;
    const [clubs, groups, items] = await Promise.all([all<Club>(db, 'SELECT id, slug, name FROM clubs ORDER BY name'), loadGroups(db, p.id), loadItems(db, p.id)]);
    const existing = (g.id ?? 0) > 0;
    const knownCoaches = [...new Set([...groups.flatMap((x) => coachList(x.coaches)), ...items.flatMap((x) => coachList(x.coach))])].sort((a, b) => a.localeCompare(b, 'is'));
    const knownLocs = [...new Set([...groups, ...items].map((x) => x.location.trim()).filter(Boolean))].sort();
    const coaches = coachList(g.coaches ?? '');
    return page(c, existing ? 'Breyta hópi' : 'Nýr hópur', 'skipulag', (
      <>
        {crumbs(p)}
        <h1>{existing ? 'Breyta hópi' : 'Nýr hópur'}</h1>
        <form method="post" action={existing ? `${BASE}/${p.id}/hopur/${g.id}` : `${BASE}/${p.id}/hopur/ny`} class="form-grid panel">
          <div class="field"><label for="g_club">Deild</label><select id="g_club" name="club_id" required>{clubs.map((cl) => <option value={String(cl.id)} selected={cl.id === g.club_id}>{cl.name}</option>)}</select></div>
          <div class="field"><label for="g_name">Heiti hóps</label><input id="g_name" name="group_name" required value={g.group_name ?? ''} placeholder="T.d. 5. flokkur stelpur, Minnibolti" /></div>
          <div class="field"><label for="g_af">Aldur frá (ár)</label><input id="g_af" name="age_from" type="number" min="2" max="99" value={g.age_from ?? ''} placeholder="T.d. 5" /></div>
          <div class="field"><label for="g_at">Aldur til (ár)</label><input id="g_at" name="age_to" type="number" min="2" max="99" value={g.age_to ?? ''} placeholder="T.d. 7" /><span class="help">99 = og eldri. Aldur á árinu: 6 ára = 1. bekkur.</span></div>
          <div class="field"><label for="g_gender">Kyn</label><select id="g_gender" name="gender">{Object.entries(GENDER).map(([k, l]) => <option value={k} selected={(g.gender ?? '') === k}>{l}</option>)}</select></div>
          <div class="field"><label for="g_loc">Staður</label><input id="g_loc" name="location" required list="sk-locs" value={g.location ?? ''} placeholder="T.d. Íþróttahúsið, Gervigrasvöllurinn" /></div>
          <div class="field"><label for="g_sess">Æfingar á viku</label><input id="g_sess" name="sessions" type="number" min="1" max="7" required value={String(g.sessions ?? 2)} /><span class="help">Hver æfing fer á sinn dag.</span></div>
          <div class="field"><label for="g_dur">Lengd æfingar (mín.)</label><input id="g_dur" name="duration" type="number" min="15" max="240" step="5" required value={String(g.duration ?? 60)} /></div>
          <div class="field"><label for="g_e">Ekki fyrr en</label><input id="g_e" name="earliest" type="time" value={g.earliest ?? ''} /><span class="help">Valfrjálst, t.d. 15:00 vegna skóla.</span></div>
          <div class="field"><label for="g_l">Lokið í síðasta lagi</label><input id="g_l" name="latest" type="time" value={g.latest ?? ''} /><span class="help">Valfrjálst, t.d. 19:00 fyrir yngstu börnin.</span></div>
          <div class="field"><label for="g_pf">Æskilegur tími frá</label><input id="g_pf" name="pref_from" type="time" value={g.pref_from ?? ''} /><span class="help">Röðunin reynir þennan tíma fyrst.</span></div>
          <div class="field"><label for="g_pt">Æskilegur tími til</label><input id="g_pt" name="pref_to" type="time" value={g.pref_to ?? ''} /></div>
          <fieldset class="field wide sk-coaches" data-sk-coaches>
            <legend>Þjálfarar</legend>
            {(coaches.length ? coaches : ['']).map((name, n) => <input name="coach" list="sk-coach-list" value={name} aria-label={`Þjálfari ${n + 1}`} placeholder="Nafn þjálfara" />)}
            <button type="button" class="btn ghost small" data-sk-add-coach>+ Bæta við þjálfara</button>
            <span class="help">Ef sami þjálfari er á tveimur æfingum á sama tíma birtist athugasemd.</span>
          </fieldset>
          <div class="field wide"><label for="g_note">Athugasemd</label><input id="g_note" name="note" value={g.note ?? ''} /></div>
          <div class="form-actions wide"><button class="btn">Vista hóp</button> <a class="btn ghost" href={`${BASE}/${p.id}`}>Hætta við</a></div>
        </form>
        <datalist id="sk-locs">{knownLocs.map((l) => <option value={l} />)}</datalist>
        <datalist id="sk-coach-list">{knownCoaches.map((l) => <option value={l} />)}</datalist>
        {existing && <form method="post" action={`${BASE}/${p.id}/hopur/${g.id}/eyda`} data-confirm="Eyða hópnum og öllum æfingum hans úr skipulaginu?"><button class="btn danger small">Eyða hópi</button></form>}
        <script type="module" src={asset('/js/skipulag.js')}></script>
      </>
    ), { error });
  }

  app.get('/:id{[0-9]+}/hopur/ny', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    return groupForm(c, p, {});
  });
  app.get('/:id{[0-9]+}/hopur/:gid{[0-9]+}', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    const g = await one<PlanGroup>(c.env.DB, 'SELECT * FROM plan_groups WHERE id = ? AND plan_id = ?', Number(c.req.param('gid')), p.id);
    return g ? groupForm(c, p, g) : notFound(c);
  });

  async function saveGroup(c: Context<AppEnv>, gid: number | null) {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    if (gid && !(await one(db, 'SELECT id FROM plan_groups WHERE id = ? AND plan_id = ?', gid, p.id))) return notFound(c);
    const f = await c.req.formData();
    const s = (k: string, max = 120) => String(f.get(k) ?? '').trim().slice(0, max);
    const n = (k: string) => (s(k) === '' ? null : Math.round(Number(s(k))));
    const club = await one<Club>(db, 'SELECT id, slug, name FROM clubs WHERE id = ?', Number(f.get('club_id')));
    let af = n('age_from'), at = n('age_to');
    if (af != null && at == null) at = af;
    if (at != null && af == null) af = at;
    if (af != null && at != null && af > at) [af, at] = [at, af];
    const g: PlanGroup = {
      id: gid ?? 0, plan_id: p.id, club_id: club?.id ?? 0, group_name: s('group_name'), age_from: af, age_to: at == null ? null : Math.min(at, MAX_AGE),
      gender: ['kk', 'kvk'].includes(s('gender')) ? s('gender') : '', location: s('location', 80),
      sessions: Math.min(7, Math.max(1, n('sessions') ?? 2)), duration: Math.min(240, Math.max(15, n('duration') ?? 60)),
      coaches: [...new Set(f.getAll('coach').map((x) => String(x).trim()).filter(Boolean))].join(', ').slice(0, 300),
      earliest: pad(s('earliest', 5)), latest: pad(s('latest', 5)), note: s('note', 200),
      pref_from: TIME.test(pad(s('pref_from', 5))) ? pad(s('pref_from', 5)) : '', pref_to: TIME.test(pad(s('pref_to', 5))) ? pad(s('pref_to', 5)) : '',
    };
    const errors: string[] = [];
    if (!club) errors.push('Veldu deild.');
    if (!g.group_name) errors.push('Skráðu heiti hóps.');
    if (!g.location) errors.push('Skráðu stað.');
    if (af != null && (af < 2 || af > 99)) errors.push('Aldur þarf að vera á bilinu 2–99 ár.');
    if ((g.earliest && !TIME.test(g.earliest)) || (g.latest && !TIME.test(g.latest))) errors.push('Tímar þurfa að vera á forminu HH:MM.');
    if (g.earliest && g.latest && toMin(g.latest) - toMin(g.earliest) < g.duration) errors.push('Tímaramminn er styttri en æfingin.');
    if (errors.length) return groupForm(c, p, g, errors.join(' '));

    const vals = [g.club_id, g.group_name, g.age_from, g.age_to, g.gender, g.location, g.sessions, g.duration, g.coaches, g.earliest, g.latest, g.note, g.pref_from, g.pref_to];
    if (gid) {
      await run(db, 'UPDATE plan_groups SET club_id=?, group_name=?, age_from=?, age_to=?, gender=?, location=?, sessions=?, duration=?, coaches=?, earliest=?, latest=?, note=?, pref_from=?, pref_to=? WHERE id = ?', ...vals, gid);
      // Æfingar hópsins fylgja breytingunum; tími helst en lengd breytist
      const items = await all<PlanItem>(db, 'SELECT * FROM plan_items WHERE group_id = ? ORDER BY id', gid);
      const stmts = items.map((i) => db.prepare(`UPDATE plan_items SET club_id=?, group_name=?, age=?, age_from=?, age_to=?, gender=?, location=?, coach=?, note=?, end_time=?, updated_at=datetime('now') WHERE id = ?`)
        .bind(g.club_id, g.group_name, ageLabel(g.age_from, g.age_to), g.age_from, g.age_to, g.gender, g.location, coachList(g.coaches).join(', '), g.note, toTime(Math.min(toMin(i.start_time) + g.duration, 24 * 60 - 1)), i.id));
      // Færri æfingar en áður: nýjustu æfingarnar teknar úr töflunni
      for (const i of items.slice(g.sessions)) stmts.push(db.prepare('DELETE FROM plan_items WHERE id = ?').bind(i.id));
      if (stmts.length) await db.batch(stmts);
    } else {
      gid = (await one<{ id: number }>(db, 'INSERT INTO plan_groups (club_id, group_name, age_from, age_to, gender, location, sessions, duration, coaches, earliest, latest, note, pref_from, pref_to, plan_id, space, days) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?) RETURNING id', ...vals, p.id, defaultDays(String(vals[1]))))!.id;
    }
    await syncLocations(db, p.id);
    await syncCoaches(db, p.id);
    await touch(db, p.id);
    return c.redirect(`${BASE}/${p.id}?m=vistad#hopar`);
  }
  app.post('/:id{[0-9]+}/hopur/ny', (c) => saveGroup(c, null));
  app.post('/:id{[0-9]+}/hopur/:gid{[0-9]+}', (c) => saveGroup(c, Number(c.req.param('gid'))));
  app.post('/:id{[0-9]+}/hopur/:gid{[0-9]+}/eyda', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    const gid = Number(c.req.param('gid'));
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM plan_items WHERE group_id = ? AND plan_id = ?').bind(gid, p.id), c.env.DB.prepare('DELETE FROM plan_groups WHERE id = ? AND plan_id = ?').bind(gid, p.id)]);
    await touch(c.env.DB, p.id);
    return c.redirect(`${BASE}/${p.id}?m=eytt#hopar`);
  });

  // ---------- Stök æfing í skipulagi ----------
  async function itemForm(c: Context<AppEnv>, p: Plan, it: Partial<PlanItem>, others: PlanItem[], error?: string) {
    const clubs = await all<Club>(c.env.DB, 'SELECT id, slug, name FROM clubs ORDER BY name');
    const existing = (it.id ?? 0) > 0;
    const { ctx } = await capacities(c.env.DB, p.id, parseBands(p.age_bands));
    const mine = existing && it.day ? conflictsFor(it as PlanItem, others, ctx) : [];
    const fromGroup = it.group_id != null;
    return page(c, existing ? 'Breyta æfingu' : 'Stök æfing', 'skipulag', (
      <>
        {crumbs(p)}
        <h1>{existing ? 'Breyta æfingu' : 'Stök æfing'}</h1>
        {fromGroup && <p class="lead">Þessi æfing tilheyrir hópnum <a href={`${BASE}/${p.id}/hopur/${it.group_id}`}>{it.group_name}</a>. Heiti, aldri, stað og þjálfurum er breytt í hópnum; hér er aðeins dagur og tími.</p>}
        {mine.length > 0 && (
          <section class="panel sk-summary has">
            <h2>Athugasemdir</h2>
            <ul class="sk-conflicts">{mine.map((k) => <li><span class="pill rejected">{k.label}</span> {k.message}</li>)}</ul>
          </section>
        )}
        <form method="post" action={existing ? `${BASE}/${p.id}/${it.id}` : `${BASE}/${p.id}/ny`} class="form-grid panel">
          {!fromGroup && <>
            <div class="field"><label for="f_club_id">Deild</label><select id="f_club_id" name="club_id" required>{clubs.map((cl) => <option value={String(cl.id)} selected={cl.id === it.club_id}>{cl.name}</option>)}</select></div>
            <div class="field"><label for="f_group_name">Hópur</label><input id="f_group_name" name="group_name" required value={it.group_name ?? ''} placeholder="T.d. 7. flokkur stelpur" /></div>
            <div class="field"><label for="f_af">Aldur frá (ár)</label><input id="f_af" name="age_from" type="number" min="2" max="99" value={it.age_from ?? ''} /></div>
            <div class="field"><label for="f_at">Aldur til (ár)</label><input id="f_at" name="age_to" type="number" min="2" max="99" value={it.age_to ?? ''} /><span class="help">99 = og eldri. Tómt = óþekkt.</span></div>
            <div class="field"><label for="f_gender">Kyn</label><select id="f_gender" name="gender">{Object.entries(GENDER).map(([k, l]) => <option value={k} selected={(it.gender ?? '') === k}>{l}</option>)}</select></div>
            <div class="field"><label for="f_location">Staður</label><input id="f_location" name="location" value={it.location ?? ''} placeholder="T.d. Íþróttahúsið" /></div>
            <div class="field"><label for="f_coach">Þjálfarar</label><input id="f_coach" name="coach" value={it.coach ?? ''} placeholder="Aðskildir með kommu" /></div>
            <div class="field"><label for="f_note">Athugasemd</label><input id="f_note" name="note" value={it.note ?? ''} /></div>
          </>}
          <div class="field"><label for="f_day">Dagur</label><select id="f_day" name="day">{[1, 2, 3, 4, 5, 6, 7].map((d) => <option value={String(d)} selected={it.day === d}>{DAYS[d]}</option>)}</select></div>
          <div class="field"><label for="f_start_time">Hefst</label><input id="f_start_time" name="start_time" type="time" required value={it.start_time ?? ''} /></div>
          <div class="field"><label for="f_end_time">Lýkur</label><input id="f_end_time" name="end_time" type="time" value={it.end_time ?? ''} /></div>
          <div class="form-actions wide"><button class="btn">Vista</button> <a class="btn ghost" href={`${BASE}/${p.id}#tafla`}>Hætta við</a></div>
        </form>
        {existing && <form method="post" action={`${BASE}/${p.id}/${it.id}/eyda`} data-confirm="Eyða þessari æfingu úr skipulaginu?"><button class="btn danger small">Eyða æfingu</button></form>}
      </>
    ), { error });
  }

  app.get('/:id{[0-9]+}/ny', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    return itemForm(c, p, { day: Number(c.req.query('dagur')) || 1, group_id: null }, await loadItems(c.env.DB, p.id));
  });
  app.get('/:id{[0-9]+}/:item{[0-9]+}', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    const items = await loadItems(c.env.DB, p.id);
    const it = items.find((i) => i.id === Number(c.req.param('item')));
    return it ? itemForm(c, p, it, items) : notFound(c);
  });

  async function saveItem(c: Context<AppEnv>, itemId: number | null) {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const items = await loadItems(db, p.id);
    const old = itemId ? items.find((i) => i.id === itemId) : null;
    if (itemId && !old) return notFound(c);
    const f = await c.req.formData();
    const s = (k: string, max = 200) => String(f.get(k) ?? '').trim().slice(0, max);
    const n = (k: string) => (s(k) === '' ? null : Math.round(Number(s(k))));
    const it: PlanItem = old ? { ...old } : { id: -1, plan_id: p.id, club_id: 0, group_id: null, group_name: '', age: '', age_from: null, age_to: null, gender: '', day: 1, start_time: '', end_time: '', location: '', coach: '', note: '' };
    if (it.group_id == null) {
      const club = await one<Club>(db, 'SELECT id, slug, name FROM clubs WHERE id = ?', Number(f.get('club_id')));
      let af = n('age_from'), at = n('age_to');
      if (af != null && at == null) at = af;
      if (at != null && af == null) af = at;
      if (af != null && at != null && af > at) [af, at] = [at, af];
      Object.assign(it, { club_id: club?.id ?? 0, club: club?.name, group_name: s('group_name', 120), age_from: af, age_to: at, age: ageLabel(af, at),
        gender: ['kk', 'kvk'].includes(s('gender')) ? s('gender') : '', location: s('location', 80), coach: coachList(s('coach', 300)).join(', '), note: s('note') });
      if (!club) return itemForm(c, p, it, items, 'Veldu deild.');
      if (!it.group_name) return itemForm(c, p, it, items, 'Skráðu heiti hóps.');
    }
    it.day = Math.min(7, Math.max(1, Number(f.get('day')) || 1));
    it.start_time = pad(s('start_time', 5)); it.end_time = pad(s('end_time', 5));
    if (!TIME.test(it.start_time)) return itemForm(c, p, it, items, 'Upphafstími þarf að vera á forminu HH:MM.');
    if (it.end_time && (!TIME.test(it.end_time) || toMin(it.end_time) <= toMin(it.start_time))) return itemForm(c, p, it, items, 'Lokatími þarf að vera á eftir upphafstíma.');
    const vals = [it.club_id, it.group_name, it.age, it.age_from, it.age_to, it.gender, it.day, it.start_time, it.end_time, it.location, it.coach, it.note];
    if (itemId) await run(db, `UPDATE plan_items SET club_id=?, group_name=?, age=?, age_from=?, age_to=?, gender=?, day=?, start_time=?, end_time=?, location=?, coach=?, note=?, updated_at=datetime('now') WHERE id = ?`, ...vals, itemId);
    else itemId = (await one<{ id: number }>(db, `INSERT INTO plan_items (club_id, group_name, age, age_from, age_to, gender, day, start_time, end_time, location, coach, note, plan_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`, ...vals, p.id))!.id;
    await syncLocations(db, p.id);
    await touch(db, p.id);
    return c.redirect(`${BASE}/${p.id}?m=vistad#tafla`);
  }
  app.post('/:id{[0-9]+}/ny', (c) => saveItem(c, null));
  app.post('/:id{[0-9]+}/:item{[0-9]+}', (c) => saveItem(c, Number(c.req.param('item'))));
  app.post('/:id{[0-9]+}/:item{[0-9]+}/eyda', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    await run(c.env.DB, 'DELETE FROM plan_items WHERE id = ? AND plan_id = ?', Number(c.req.param('item')), p.id);
    await touch(c.env.DB, p.id);
    return c.redirect(`${BASE}/${p.id}?m=eytt#tafla`);
  });

  // ==================== Ferlið: skref fyrir skref ====================
  // 1. Stofna  2. Lengd æfinga  3. Aðstaða  4. Deildir og hópar  5. Þjálfarar  6. Æfingatímar  7. Raða og stilla (vikutaflan)
  const stepUrl = (p: Plan, n: number) => (n >= 7 ? `${BASE}/${p.id}` : `${BASE}/${p.id}/skref/${n}`);
  const listOf = <T,>(raw: string, fallback: T[] = []): T[] => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : fallback; } catch { return fallback; } };
  const seasonOf = (p: Plan) => p.season_year ?? defaultSeason();

  async function goStep(db: D1Database, p: Plan, n: number) {
    if (n > p.step) await run(db, 'UPDATE plans SET step = ? WHERE id = ?', Math.min(7, n), p.id);
    await touch(db, p.id);
  }
  /** Hvert á „Vista“ / „Áfram“ / „Til baka“ að fara eftir vistun skrefs */
  async function after(c: Context<AppEnv>, p: Plan, n: number, f: FormData, anchor = '') {
    const go = String(f.get('go') ?? '');
    const to = go === 'next' ? n + 1 : go === 'back' ? n - 1 : n;
    await goStep(c.env.DB, p, to);
    return c.redirect(to === n ? `${stepUrl(p, n)}?m=vistad${anchor}` : stepUrl(p, to));
  }
  const NavButtons = ({ n, nextLabel }: { n: number; nextLabel?: string }) => (
    <div class="form-actions sk-step-nav">
      {n > 1 && <button class="btn ghost" name="go" value="back">‹ Til baka</button>}
      <button class="btn ghost" name="go" value="stay">Vista</button>
      <span class="help sk-saved" data-sk-saved aria-live="polite">Allt vistast sjálfkrafa</span>
      <button class="btn" name="go" value="next">{nextLabel ?? `Áfram: ${STEPS[n][1]}`} ›</button>
    </div>
  );

  /** Aðrar æfingatöflur sem ná yfir sama tímabil (sjálfstæð drög, en gott að vita af þeim) */
  async function overlapping(db: D1Database, p: Plan) {
    if (!p.season_start || !p.season_end) return [];
    return all<{ id: number; name: string; season_start: string; season_end: string }>(db,
      'SELECT id, name, season_start, season_end FROM plans WHERE id <> ? AND season_start <= ? AND season_end >= ? ORDER BY updated_at DESC', p.id, p.season_end, p.season_start);
  }
  const OverlapNote = ({ others }: { others: { id: number; name: string; season_start: string; season_end: string }[] }) => others.length ? (
    <div class="flash warn" role="status">
      {others.length === 1 ? 'Önnur æfingatafla er' : `${others.length} aðrar æfingatöflur eru`} fyrir sama tímabil: {others.map((o, i) => <>{i > 0 && ', '}<a href={`${BASE}/${o.id}`}>{o.name}</a> ({seasonText(o)})</>)}.
      {' '}Töflurnar eru sjálfstæð drög og hafa ekki áhrif hvor á aðra. Aðeins sú sem þú birtir fer á vefinn. Gott er að eyða þeirri sem ekki á að nota.
    </div>
  ) : null;

  async function stepPage(c: Context<AppEnv>, p: Plan, n: number, lead: string, body: Child, error?: string) {
    const others = n === 1 ? await overlapping(c.env.DB, p) : [];
    return page(c, `${p.name}: ${STEPS[n - 1][1]}`, 'skipulag', (
      <>
        {crumbs(p)}
        <h1>{p.name}</h1>
        {p.season_start && n > 1 && <p class="help">Tímabil: {seasonText(p)}</p>}
        <Stepper p={p} current={n} />
        <h2 class="sk-step-title">{n}. {STEPS[n - 1][1]}</h2>
        <p class="lead">{lead}</p>
        {c.req.query('m') === 'vistad' && <div class="flash ok" role="status">Vistað.</div>}
        <OverlapNote others={others} />
        {body}
        <script type="module" src={asset('/js/skipulag.js')}></script>
      </>
    ), { error });
  }

  // ---------- 1. Stofna ----------
  const createForm = (p: Partial<Plan>, action: string, withNav: boolean) => (
    <form method="post" action={action} class="form-grid panel" data-sk-auto={withNav ? true : undefined}>
      <div class="field"><label for="sk-name">Heiti æfingatöflu</label><input id="sk-name" name="name" required value={p.name ?? ''} placeholder="T.d. Vetur 2027–28" /></div>
      <div class="field"><label for="sk-note">Athugasemd</label><input id="sk-note" name="note" value={p.note ?? ''} /></div>
      <div class="field"><label for="sk-start">Tímabilið hefst</label><input id="sk-start" name="season_start" type="date" required value={p.season_start ?? `${p.season_year ?? defaultSeason()}-09-01`} /><span class="help">Aldur hópa miðast við árið sem tímabilið hefst (t.d. fædd 2018 eru 9 ára á árinu 2027).</span></div>
      <div class="field"><label for="sk-end">Tímabilinu lýkur</label><input id="sk-end" name="season_end" type="date" required value={p.season_end ?? `${(p.season_year ?? defaultSeason()) + 1}-05-31`} /></div>
      {withNav ? <NavButtons n={1} /> : <div class="form-actions wide"><button class="btn">Stofna og halda áfram ›</button></div>}
    </form>
  );
  app.get('/ny', (c) => page(c, 'Ný æfingatafla', 'skipulag', (
    <>
      {crumbs()}
      <h1>Ný æfingatafla</h1>
      <Stepper current={1} />
      <h2 class="sk-step-title">1. {STEPS[0][1]}</h2>
      <p class="lead">Gefðu æfingatöflunni heiti og veldu hvenær tímabilið hefst og lýkur. Í næstu skrefum velur þú lengd æfinga, aðstöðu, deildir og hópa, þjálfara og hentuga tíma, og svo raðar forritið töflunni.</p>
      {createForm({}, BASE, false)}
    </>
  )));
  app.get('/:id{[0-9]+}/skref/1', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    return stepPage(c, p, 1, 'Heiti æfingatöflunnar og hvenær tímabilið hefst og lýkur. Aldur hópa miðast við árið sem það hefst.', createForm(p, `${BASE}/${p.id}/skref/1`, true));
  });
  app.post('/:id{[0-9]+}/skref/1', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    const f = await c.req.formData();
    const sd = seasonDates(f);
    await run(c.env.DB, 'UPDATE plans SET name = ?, note = ?, season_year = ?, season_start = ?, season_end = ? WHERE id = ?',
      String(f.get('name') || '').trim().slice(0, 120) || p.name, String(f.get('note') || '').trim().slice(0, 300), sd.year, sd.start, sd.end, p.id);
    return after(c, p, 1, f);
  });

  // ---------- 2. Lengd æfinga ----------
  app.get('/:id{[0-9]+}/skref/2', async (c) => {
    const p = await plan(c); if (!p) return notFound(c);
    const preset = DURATIONS.includes(p.default_duration);
    return stepPage(c, p, 2, 'Hve langar eru æfingarnar yfirleitt? Þetta verður sjálfgefin lengd allra hópa; einstökum hópum má breyta síðar.', (
      <form method="post" action={`${BASE}/${p.id}/skref/2`} class="panel" data-sk-auto>
        <fieldset class="sk-choices">
          <legend>Lengd æfingar</legend>
          {DURATIONS.map((d) => <label class="sk-choice"><input type="radio" name="duration" value={String(d)} checked={p.default_duration === d} /> <strong>{d} mínútur</strong></label>)}
          <label class="sk-choice"><input type="radio" name="duration" value="annad" checked={!preset} /> <strong>Annað:</strong> <input type="number" class="filter-input" name="duration_other" min="15" max="240" step="5" value={preset ? '' : String(p.default_duration)} aria-label="Lengd í mínútum" /> mín.</label>
        </fieldset>
        <NavButtons n={2} />
      </form>
    ));
  });
  app.post('/:id{[0-9]+}/skref/2', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const f = await c.req.formData();
    const v = String(f.get('duration') ?? '');
    const d = Math.min(240, Math.max(15, Math.round(Number(v === 'annad' ? f.get('duration_other') : v)) || p.default_duration));
    // Hópar sem voru með gömlu sjálfgefnu lengdina fylgja nýju lengdinni
    await db.batch([
      db.prepare('UPDATE plan_groups SET duration = ? WHERE plan_id = ? AND duration = ?').bind(d, p.id, p.default_duration),
      db.prepare('UPDATE plans SET default_duration = ? WHERE id = ?').bind(d, p.id),
    ]);
    return after(c, p, 2, f);
  });

  // ---------- 3. Aðstaða ----------
  app.get('/:id{[0-9]+}/skref/3', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const chosen = listOf<string>(p.facilities);
    const known = await knownFacilities(db, p.id);
    const caps = new Map((await all<{ name: string; capacity: number }>(db, 'SELECT name, capacity FROM plan_locations WHERE plan_id = ?', p.id)).map((r) => [r.name, r.capacity]));
    return stepPage(c, p, 3, 'Hvað ertu að skipuleggja? Veldu einn stað eða fleiri. Æfingar fara aðeins á þá staði sem eru valdir hér.', (
      <form method="post" action={`${BASE}/${p.id}/skref/3`} class="panel" data-sk-auto>
        <div class="tbl-scroll"><table class="tbl sk-facilities">
          <thead><tr><th>Skipuleggja</th><th>Staður</th><th>Má skipta</th></tr></thead>
          <tbody>{known.map((k, i) => (
            <tr>
              <td><input type="checkbox" id={'fa' + i} name="facility" value={k.name} checked={chosen.includes(k.name)} /></td>
              <td><label for={'fa' + i}><strong>{k.name}</strong></label>{k.hint && <div class="help">{k.hint}</div>}</td>
              <td><select name={'cap:' + k.name} aria-label={`${k.name}: má skipta`}>{Object.entries(SPLIT).map(([v, l]) => <option value={v} selected={(caps.get(k.name) ?? 1) === Number(v)}>{l}</option>)}</select></td>
            </tr>
          ))}</tbody>
        </table></div>
        <div class="form-grid">
          <div class="field"><label for="fa-new">Annar staður</label><input id="fa-new" name="facility_new" placeholder="T.d. Grunnskólinn, Skólalóðin" /><span class="help">Bætist við listann og er valinn.</span></div>
        </div>
        <p class="help">„Má skipta“: t.d. í tvennt ef tveir flokkar geta æft samtímis á gervigrasvellinum eða í sitt hvorum helmingi salarins. Hópar taka sjálfgefið allan staðinn. Í næsta skrefi, Deildir og hópar, velur þú hvaða hópar mega vera á hluta (t.d. „Má vera hálfur völlur“).</p>
        <NavButtons n={3} />
      </form>
    ));
  });
  app.post('/:id{[0-9]+}/skref/3', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const f = await c.req.formData();
    const chosen = [...new Set([...f.getAll('facility').map((x) => String(x).trim()), String(f.get('facility_new') ?? '').trim()].filter(Boolean).map((x) => x.slice(0, 80)))];
    const stmts = [db.prepare('UPDATE plans SET facilities = ? WHERE id = ?').bind(JSON.stringify(chosen), p.id)];
    for (const name of chosen) {
      const cap = Math.min(4, Math.max(1, Math.round(Number(f.get('cap:' + name))) || 1));
      stmts.push(db.prepare('INSERT INTO plan_locations (plan_id, name, capacity) VALUES (?, ?, ?) ON CONFLICT(plan_id, name) DO UPDATE SET capacity = excluded.capacity').bind(p.id, name, cap));
    }
    await db.batch(stmts);
    if (!chosen.length && f.get('go') === 'next') return c.redirect(`${stepUrl(p, 3)}?villa=stadur`);
    return after(c, p, 3, f);
  });

  // ---------- 4. Deildir og hópar ----------
  app.get('/:id{[0-9]+}/skref/4', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const season = seasonOf(p);
    const facilities = listOf<string>(p.facilities);
    const chosenClubs = listOf<number>(p.clubs);
    const [clubs, groups, sugg] = await Promise.all([all<Club>(db, 'SELECT id, slug, name FROM clubs ORDER BY name'), loadGroups(db, p.id), suggestions(db)]);
    const byClub = (id: number) => groups.filter((g) => g.club_id === id);
    const locs = [...new Set([...facilities, ...groups.map((g) => g.location)].filter(Boolean))];
    const capOf = new Map((await all<{ name: string; capacity: number }>(db, 'SELECT name, capacity FROM plan_locations WHERE plan_id = ?', p.id)).map((r) => [r.name, r.capacity]));
    return stepPage(c, p, 4, 'Veldu deildirnar sem eru með æfingar og hópana í hverri deild. Tillögur koma úr síðustu æfingatöflu: smelltu á hóp til að bæta honum við og breyttu svo því sem þarf.', (
      <form method="post" action={`${BASE}/${p.id}/skref/4`} data-sk-smooth data-sk-auto>
        <fieldset class="panel sk-clubs" id="sk-deildir">
          <legend>Deildir með æfingar</legend>
          <div class="sk-club-picks">{clubs.map((cl) => (
            <label class="sk-choice"><input type="checkbox" name="club" value={String(cl.id)} checked={chosenClubs.includes(cl.id)} data-sk-autosave /> {cl.name}{(sugg.get(cl.id)?.length ?? 0) > 0 && <span class="help"> ({sugg.get(cl.id)!.length} hópar í síðustu töflu)</span>}</label>
          ))}</div>
          <noscript><button class="btn ghost small" name="go" value="stay">Uppfæra deildir</button></noscript>
        </fieldset>
        {clubs.filter((cl) => chosenClubs.includes(cl.id)).map((cl) => {
          const mine = byClub(cl.id);
          const have = new Set(mine.map((g) => g.group_name.trim().toLowerCase()));
          const ideas = (sugg.get(cl.id) ?? []).map((s, i) => ({ ...s, i })).filter((s) => !have.has(s.group_name.trim().toLowerCase()));
          return (
            <section class="panel sk-club" id={'deild-' + cl.id}>
              <h3>{cl.name}</h3>
              {mine.length ? (
                <div class="tbl-scroll"><table class="tbl sk-group-rows">
                  <thead><tr><th>Hópur</th><th>Fædd</th><th>Kyn</th><th>Staður</th><th class="num">Á viku</th><th class="num">Mín.</th><th></th></tr></thead>
                  <tbody>{mine.map((g) => {
                    const [yFrom, yTo] = birthYears(g, season);
                    const k = (f: string) => `g.${g.id}.${f}`;
                    return (
                      <tr>
                        <td><input name={k('name')} value={g.group_name} required aria-label="Heiti hóps" /><div class="help">{ageLabel(g.age_from, g.age_to)}{gradeHint(g.age_from, g.age_to) && ` · ${gradeHint(g.age_from, g.age_to)}`}</div></td>
                        <td class="sk-years"><input type="number" name={k('yfrom')} min="1920" max="2100" value={yFrom} placeholder="Frá" aria-label="Fædd frá (elsta ár)" />–<input type="number" name={k('yto')} min="1920" max="2100" value={yTo} placeholder="Til" aria-label="Fædd til (yngsta ár)" /></td>
                        <td><select name={k('gender')} aria-label="Kyn">{Object.entries(GENDER).map(([v, l]) => <option value={v} selected={g.gender === v}>{l}</option>)}</select></td>
                        <td class="sk-loc-cell"><select name={k('location')} aria-label="Staður">{locs.map((l) => <option value={l} selected={g.location === l}>{l}</option>)}</select>
                          <select name={k('space')} aria-label={`${g.group_name}: hve mikið af staðnum`}>
                            <option value="0" selected={!g.space || g.space === 1}>Allan staðinn</option>
                            {spaceOptions(capOf.get(g.location) ?? 1, g.space ?? 0).map((v) => <option value={v} selected={g.space === v}>{`${SPACE_MAY[v]} ${/völl/i.test(g.location) ? 'völlur' : 'salur'} (${SPACE_SHORT[v]})`}</option>)}
                          </select></td>
                        <td class="num"><input type="number" name={k('sessions')} min="1" max="7" value={String(g.sessions)} aria-label="Æfingar á viku" /></td>
                        <td class="num"><input type="number" name={k('duration')} min="15" max="240" step="5" value={String(g.duration)} aria-label="Lengd í mínútum" /></td>
                        <td><button class="btn ghost small" name="action" value={`remove:${g.id}`} aria-label={`Fjarlægja ${g.group_name}`}>Fjarlægja</button></td>
                      </tr>
                    );
                  })}</tbody>
                </table></div>
              ) : <p class="muted">Engir hópar enn.</p>}
              {ideas.length > 0 && (
                <div class="sk-ideas">
                  <p class="help"><strong>Tillögur úr síðustu æfingatöflu:</strong></p>
                  <div class="sk-idea-list">
                    {ideas.map((s) => <button class="btn ghost small" name="action" value={`add:${cl.id}:${s.i}`} title={`${s.age || 'aldur óþekktur'} · ${s.sessions} æfingar á viku · ${s.location}`}>+ {s.group_name}<span class="help"> · {s.location}</span></button>)}
                    {ideas.length > 1 && <button class="btn ghost small" name="action" value={`addall:${cl.id}`}>+ Allir {ideas.length}</button>}
                  </div>
                </div>
              )}
              <p><button class="btn ghost small" name="action" value={`new:${cl.id}`}>+ Nýr hópur</button></p>
            </section>
          );
        })}
        <p class="help">Undir staðnum velur þú hve mikið pláss hópurinn þarf. Sjálfgefið er allur staðurinn. Hópar sem mega vera á hluta (t.d. „Má vera hálfur salur“) mega æfa saman hvaða dag sem er og með hvaða hópi sem er. Þá kemur ábending, ekki villa, og röðunin reynir að setja þá saman svo staðurinn nýtist. Á stað sem er skipt í Aðstöðu sjást aðeins þeir hlutar sem passa.</p>
        <p class="help">Fædd: elsta og yngsta fæðingarár hópsins, t.d. 2015–2016. Fyrir fullorðna: skildu „Frá“ eftir autt og settu yngsta árið í „Til“ (t.d. –2008 = 18 ára og eldri). Aldur miðast við haustið {season}.</p>
        <NavButtons n={4} />
      </form>
    ));
  });
  app.post('/:id{[0-9]+}/skref/4', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const f = await c.req.formData();
    const season = seasonOf(p);
    const clubIds = (await all<{ id: number }>(db, 'SELECT id FROM clubs')).map((x) => x.id);
    const chosenClubs = [...new Set(f.getAll('club').map(Number))].filter((id) => clubIds.includes(id));
    const facilities = listOf<string>(p.facilities);
    const groups = await loadGroups(db, p.id);
    const stmts: D1PreparedStatement[] = [db.prepare('UPDATE plans SET clubs = ? WHERE id = ?').bind(JSON.stringify(chosenClubs), p.id)];
    // Vista breytingar á hópum
    for (const g of groups) {
      const v = (k: string) => f.get(`g.${g.id}.${k}`);
      if (v('name') == null) continue;
      const [af, at] = agesFromYears(String(v('yfrom') ?? ''), String(v('yto') ?? ''), season, g);
      stmts.push(db.prepare('UPDATE plan_groups SET group_name = ?, age_from = ?, age_to = ?, gender = ?, location = ?, sessions = ?, duration = ?, space = ? WHERE id = ?').bind(
        String(v('name')).trim().slice(0, 120) || g.group_name, af, at, ['kk', 'kvk'].includes(String(v('gender'))) ? String(v('gender')) : '',
        String(v('location') ?? g.location).trim().slice(0, 80), Math.min(7, Math.max(1, Math.round(Number(v('sessions'))) || g.sessions)),
        Math.min(240, Math.max(15, Math.round(Number(v('duration'))) || g.duration)), v('space') == null ? (g.space ?? 0) : Math.min(4, Math.max(0, Math.round(Number(v('space'))) || 0)), g.id));
    }
    // Hópar deilda sem voru teknar af listanum eru fjarlægðir
    for (const g of groups) if (!chosenClubs.includes(g.club_id)) stmts.push(db.prepare('DELETE FROM plan_groups WHERE id = ?').bind(g.id));
    const action = String(f.get('action') ?? '');
    let anchor = '';
    const insert = (clubId: number, s: Suggestion) => {
      const loc = facilities.includes(s.location) ? s.location : facilities[0] ?? s.location;
      return db.prepare('INSERT INTO plan_groups (plan_id, club_id, group_name, age_from, age_to, gender, location, sessions, duration, coaches, space, days) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)')
        .bind(p.id, clubId, s.group_name, s.age_from, s.age_to, s.gender, loc, s.sessions, s.duration || p.default_duration, s.coaches, defaultDays(s.group_name));
    };
    const m = /^(add|addall|new|remove):(\d+)(?::(\d+))?$/.exec(action);
    if (m) {
      const id = Number(m[2]);
      if (m[1] === 'remove') stmts.push(db.prepare('DELETE FROM plan_groups WHERE id = ? AND plan_id = ?').bind(id, p.id));
      else if (chosenClubs.includes(id)) {
        anchor = '#deild-' + id;
        const have = new Set(groups.filter((g) => g.club_id === id).map((g) => g.group_name.trim().toLowerCase()));
        const list = (await suggestions(db)).get(id) ?? [];
        if (m[1] === 'add' && list[Number(m[3])] && !have.has(list[Number(m[3])].group_name.trim().toLowerCase())) stmts.push(insert(id, list[Number(m[3])]));
        if (m[1] === 'addall') for (const s of list) if (!have.has(s.group_name.trim().toLowerCase())) stmts.push(insert(id, s));
        if (m[1] === 'new') stmts.push(insert(id, { group_name: 'Nýr hópur', age: '', age_from: null, age_to: null, gender: '', location: facilities[0] ?? '', sessions: 2, duration: p.default_duration, coaches: '' }));
      }
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    // Æfingar hópa sem eru horfnir
    await run(db, 'DELETE FROM plan_items WHERE plan_id = ? AND group_id IS NOT NULL AND group_id NOT IN (SELECT id FROM plan_groups WHERE plan_id = ?)', p.id, p.id);
    await syncLocations(db, p.id);
    await syncCoaches(db, p.id);
    if (m) { await touch(db, p.id); return c.redirect(stepUrl(p, 4) + anchor); }
    return after(c, p, 4, f);
  });

  // ---------- 5. Þjálfarar ----------
  app.get('/:id{[0-9]+}/skref/5', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const [groups, coaches, known, perClub] = await Promise.all([loadGroups(db, p.id), all<{ name: string; available_from: string; available_until: string; source: string }>(db, 'SELECT * FROM plan_coaches WHERE plan_id = ? ORDER BY name', p.id), knownCoaches(db), coachesByClub(db, p.id)]);
    const used = new Map<string, { name: string; groups: string[] }>();
    for (const g of groups) for (const n of coachList(g.coaches)) {
      const u = used.get(n.toLowerCase()) ?? { name: n, groups: [] };
      u.groups.push(g.group_name); used.set(n.toLowerCase(), u);
    }
    // Aðeins þjálfarar sem eru á hópum hér fyrir ofan, í stafrófsröð
    const rows = [...used.values()].sort((a, b) => a.name.localeCompare(b.name, 'is')).map((u) => ({ ...u, saved: coaches.find((co) => co.name.toLowerCase() === u.name.toLowerCase()) }));
    const srcLabel: Record<string, string> = { abler: 'Abler', tafla: 'Síðasta tafla', '': 'Skráður hér' };
    const clubIds = [...new Set(groups.map((g) => g.club_id))];
    const listId = (clubId: number) => (perClub.get(clubId)?.length ? `sk-coach-${clubId}` : 'sk-coach-all');
    return stepPage(c, p, 5, 'Settu þjálfara á hvern hóp. Þegar þú skrifar birtast þjálfarar deildarinnar (úr Abler og síðustu æfingatöflu), eða þú skráir nýjan þjálfara. Ef þjálfari getur aðeins þjálfað á ákveðnum tíma (t.d. í annarri vinnu til kl. 15) skráir þú það í listanum fyrir neðan. Allt vistast sjálfkrafa.', (
      <form method="post" action={`${BASE}/${p.id}/skref/5`} data-sk-auto>
        <section class="panel">
          <h3>Þjálfarar hópa</h3>
          {groups.length ? <div class="tbl-scroll"><table class="tbl">
            <thead><tr><th>Hópur</th><th>Þjálfarar</th></tr></thead>
            <tbody>{groups.map((g) => (
              <tr>
                <td><strong>{g.group_name}</strong><div class="help">{g.club} · {ageLabel(g.age_from, g.age_to)}</div></td>
                <td class="sk-coach-cell">{[...coachList(g.coaches), ''].map((n, i) => <input name={`c.${g.id}`} list={listId(g.club_id)} autocomplete="off" value={n} placeholder={i ? 'Bæta við þjálfara' : 'Nafn þjálfara'} aria-label={`Þjálfari ${i + 1} hjá ${g.group_name}`} />)}</td>
              </tr>
            ))}</tbody>
          </table></div> : <p class="muted">Engir hópar enn. Farðu í <a href={stepUrl(p, 4)}>Deildir og hópar</a>.</p>}
        </section>
        <section class="panel" id="sk-coach-hours" data-sk-live>
          <h3>Hvenær geta þjálfarar þjálfað?</h3>
          <p class="help">Virka daga. Hér eru þjálfararnir sem eru á hópum hér fyrir ofan. Skildu eftir autt ef þjálfarinn getur hvenær sem er. Röðunin setur æfingar hópsins aðeins á tíma sem allir þjálfarar hans geta, og annars birtist athugasemd.</p>
          {rows.length ? <div class="tbl-scroll"><table class="tbl">
            <thead><tr><th>Þjálfari</th><th>Hópar</th><th>Getur frá kl.</th><th>Til kl.</th><th>Uppruni</th></tr></thead>
            <tbody>{rows.map((co) => (
              <tr>
                <td><strong>{co.name}</strong><input type="hidden" name="coach_name" value={co.name} /></td>
                <td>{co.groups.join(', ')}</td>
                <td><input type="time" name="coach_from" value={co.saved?.available_from ?? ''} aria-label={`${co.name}: getur frá`} /></td>
                <td><input type="time" name="coach_until" value={co.saved?.available_until ?? ''} aria-label={`${co.name}: til`} /></td>
                <td>{srcLabel[co.saved?.source ?? known.names.find((k) => k.name.toLowerCase() === co.name.toLowerCase())?.source ?? ''] ?? co.saved?.source}</td>
              </tr>
            ))}</tbody>
          </table></div> : <p class="muted">Settu þjálfara á hópana hér fyrir ofan og þá birtast þeir hér.</p>}
          <p class="help">{known.abler} þjálfarar úr Abler og {known.tafla} úr síðustu æfingatöflu eru þekktir. Aðeins nöfn eru sótt.</p>
        </section>
        {clubIds.map((id) => perClub.get(id)?.length ? <datalist id={`sk-coach-${id}`}>{perClub.get(id)!.map((n) => <option value={n} />)}</datalist> : null)}
        <datalist id="sk-coach-all">{known.names.map((n) => <option value={n.name} />)}</datalist>
        <NavButtons n={5} />
      </form>
    ));
  });
  app.post('/:id{[0-9]+}/skref/5', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const f = await c.req.formData();
    const groups = await loadGroups(db, p.id);
    const stmts: D1PreparedStatement[] = [];
    for (const g of groups) {
      if (!f.has(`c.${g.id}`)) continue;
      const names = [...new Set(f.getAll(`c.${g.id}`).map((x) => String(x).trim().replace(/\s+/g, ' ')).filter(Boolean))].join(', ').slice(0, 300);
      stmts.push(db.prepare('UPDATE plan_groups SET coaches = ? WHERE id = ?').bind(names, g.id));
      stmts.push(db.prepare('UPDATE plan_items SET coach = ? WHERE group_id = ?').bind(names, g.id));
    }
    const names = f.getAll('coach_name').map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, 80));
    const froms = f.getAll('coach_from'), untils = f.getAll('coach_until');
    const known = await knownCoaches(db);
    names.forEach((name, i) => {
      if (!name) return;
      const a = pad(String(froms[i] ?? '').trim()), b = pad(String(untils[i] ?? '').trim());
      const src = known.names.find((k) => k.name.toLowerCase() === name.toLowerCase())?.source ?? '';
      stmts.push(db.prepare(`INSERT INTO plan_coaches (plan_id, name, available_from, available_until, source) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(plan_id, name) DO UPDATE SET available_from = excluded.available_from, available_until = excluded.available_until`).bind(p.id, name, TIME.test(a) ? a : '', TIME.test(b) ? b : '', src));
    });
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    await syncCoaches(db, p.id);
    return after(c, p, 5, f);
  });

  // ---------- 6. Æfingatímar ----------
  app.get('/:id{[0-9]+}/skref/6', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const bands = parseBands(p.age_bands);
    const [groups, clubPrefs, cap] = await Promise.all([loadGroups(db, p.id), all<{ club_id: number; pref_from: string; pref_to: string; days: number }>(db, 'SELECT * FROM plan_clubs WHERE plan_id = ?', p.id), capacities(db, p.id, bands)]);
    const cp = new Map(clubPrefs.map((x) => [x.club_id, x]));
    const clubs = [...new Map(groups.map((g) => [g.club_id, g.club ?? ''])).entries()];
    return stepPage(c, p, 6, 'Hvenær hentar best að hver deild eða hópur æfi? T.d. 5. flokkur kl. 16–17. Röðunin reynir þessa tíma fyrst. Tími hóps gildir fram yfir tíma deildar; autt = enginn sérstakur tími.', (
      <form method="post" action={`${BASE}/${p.id}/skref/6`} data-sk-auto>
        <section class="panel">
          <h3>Tímar eftir aldri</h3>
          <p class="help">Virka daga. Yngri flokkar æfa strax eftir skóla, unglingar þar á eftir og meistaraflokkar og aðrir eldri flokkar seinni partinn. Yngsti aldur hóps ræður hvaða tími gildir. Röðunin velur fyrst tíma innan hans og æfing utan hans fær athugasemd.</p>
          <label class="check"><input type="checkbox" name="bands_on" value="1" checked={bands.length > 0} /> Raða eftir aldri</label>
          <div class="tbl-scroll"><table class="tbl sk-band-rows">
            <thead><tr><th>Flokkar</th><th>Til og með aldri</th><th>Frá kl.</th><th>Til kl.</th></tr></thead>
            <tbody>{[...(bands.length ? bands : DEFAULT_BANDS), { upTo: NaN, from: '', until: '' }].map((b, n, arr) => {
              const real = arr.filter((x) => Number.isFinite(x.upTo));
              return (
                <tr>
                  <td>{Number.isFinite(b.upTo) ? <><strong>{bandName(real, n)}</strong><div class="help">{bandLabel(real, n)}</div></> : <span class="help">Bættu við flokki</span>}</td>
                  <td><input type="number" min="2" max="99" name="band_upto" value={Number.isFinite(b.upTo) ? String(b.upTo) : ''} aria-label={`Tímabil ${n + 1}: til og með aldri`} placeholder="Nýtt" /></td>
                  <td><input type="time" name="band_from" value={b.from} aria-label={`Tímabil ${n + 1}: frá`} /></td>
                  <td><input type="time" name="band_until" value={b.until} aria-label={`Tímabil ${n + 1}: til`} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <p class="help">99 = og eldri. Fyrir helgar gildir tímaramminn hér fyrir neðan.</p>
          <h3>Tímarammi vikunnar</h3>
          <div class="tbl-scroll"><table class="tbl sk-times sk-window">
            <colgroup><col class="sk-c-name" /><col class="sk-c-time" /><col class="sk-c-time" /><col /></colgroup>
            <thead><tr><th>Dagur</th><th>Frá kl.</th><th>Til kl.</th><th></th></tr></thead>
            <tbody>{dayTimes(p).map(([a, b], i) => (
              <tr>
                <td><strong>{DAYS[i + 1]}</strong></td>
                <td><input type="time" name="day_from" value={a} aria-label={`${DAYS[i + 1]}: frá`} /></td>
                <td><input type="time" name="day_to" value={b} aria-label={`${DAYS[i + 1]}: til`} /></td>
                <td></td>
              </tr>
            ))}</tbody>
          </table></div>
          <p class="help">Fyrr en þetta og seinna raðar forritið engum æfingum þann dag, t.d. ef skóla lýkur kl. 13:00 suma daga og kl. 14:00 aðra. Tímar eftir aldri gilda innan rammans. Æfingar fara á laugardag eða sunnudag aðeins ef enginn tími finnst virka daga. Hópar sem eiga aldrei að æfa um helgar fá „Aðeins virka daga“ í dálkinum Dagar hér fyrir neðan.</p>
        </section>
        {clubs.map(([clubId, clubName]) => (
          <section class="panel">
            <h3>{clubName}</h3>
            <div class="tbl-scroll"><table class="tbl sk-times">
              <colgroup><col class="sk-c-name" /><col class="sk-c-time" /><col class="sk-c-time" /><col class="sk-c-days" /><col /></colgroup>
              <thead><tr><th>Hópur</th><th>Æskilegur tími frá</th><th>Til</th><th>Dagar</th><th>Til upplýsinga</th></tr></thead>
              <tbody>
                <tr class="sk-club-row">
                  <td><strong>Öll deildin</strong><div class="help">Gildir fyrir hópa sem hafa ekki eigin tíma</div></td>
                  <td><input type="time" name={`club.${clubId}.from`} value={cp.get(clubId)?.pref_from ?? ''} aria-label={`${clubName}: hentugur tími frá`} /></td>
                  <td><input type="time" name={`club.${clubId}.to`} value={cp.get(clubId)?.pref_to ?? ''} aria-label={`${clubName}: til`} /></td>
                  <td><select name={`club.${clubId}.days`} aria-label={`${clubName}: æfingadagar`}>{Object.entries(CLUB_DAYS).map(([v, l]) => <option value={v} selected={Number(v) === (cp.get(clubId)?.days ?? 0)}>{l}</option>)}</select></td>
                  <td class="help">—</td>
                </tr>
                {groups.filter((g) => g.club_id === clubId).map((g) => {
                const band = bandFor(bands, g.age_from, 1);
                const bi = band ? [...bands].sort((x, y) => x.upTo - y.upTo).findIndex((x) => g.age_from! <= x.upTo) : -1;
                const cw = coachWindow(g.coaches, cap.coachHours);
                return (
                  <tr>
                    <td><strong>{g.group_name}</strong><div class="help">{ageLabel(g.age_from, g.age_to)}</div></td>
                    <td><input type="time" name={`g.${g.id}.from`} value={g.pref_from ?? ''} aria-label={`${g.group_name}: æskilegur tími frá`} /></td>
                    <td><input type="time" name={`g.${g.id}.to`} value={g.pref_to ?? ''} aria-label={`${g.group_name}: til`} /></td>
                    <td><select name={`g.${g.id}.days`} aria-label={`${g.group_name}: æfingadagar`}>{Object.entries(GROUP_DAYS).map(([v, l]) => <option value={v} selected={Number(v) === (g.days ?? 0)}>{l}</option>)}</select></td>
                    <td class="help">{[band && `${bandName(bands, bi)}: ${toTime(band[0])}–${toTime(band[1])}`, cw && `Þjálfari getur ${toTime(cw[0])}–${toTime(cw[1])}`].filter(Boolean).join(' · ') || '—'}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          </section>
        ))}
        {!groups.length && <p class="muted panel">Engir hópar enn. Farðu í <a href={stepUrl(p, 4)}>Deildir og hópar</a>.</p>}
        <NavButtons n={6} nextLabel="Áfram: Raða töflunni" />
      </form>
    ));
  });
  app.post('/:id{[0-9]+}/skref/6', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const f = await c.req.formData();
    const t = (k: string) => { const v = pad(String(f.get(k) ?? '').trim()); return TIME.test(v) ? v : ''; };
    const num = (k: string, max: number) => Math.min(max, Math.max(0, Math.round(Number(f.get(k))) || 0));
    const groups = await loadGroups(db, p.id);
    const stmts: D1PreparedStatement[] = [];
    for (const clubId of new Set(groups.map((g) => g.club_id))) {
      stmts.push(db.prepare('INSERT INTO plan_clubs (plan_id, club_id, pref_from, pref_to, days) VALUES (?, ?, ?, ?, ?) ON CONFLICT(plan_id, club_id) DO UPDATE SET pref_from = excluded.pref_from, pref_to = excluded.pref_to, days = excluded.days')
        .bind(p.id, clubId, t(`club.${clubId}.from`), t(`club.${clubId}.to`), num(`club.${clubId}.days`, 1)));
    }
    for (const g of groups) if (f.has(`g.${g.id}.from`)) stmts.push(db.prepare('UPDATE plan_groups SET pref_from = ?, pref_to = ?, days = ? WHERE id = ?').bind(t(`g.${g.id}.from`), t(`g.${g.id}.to`), f.has(`g.${g.id}.days`) ? num(`g.${g.id}.days`, 2) : (g.days ?? 0), g.id));
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    if (f.has('band_upto')) await saveTimes(db, p, f);
    return after(c, p, 6, f);
  });

  // ---------- Birting á vefnum: aðeins deildir skipulagsins ----------
  type Live = { id: number; club_id: number; group_name: string; age: string; gender: string; day: number; start_time: string; end_time: string; location: string; coach: string; abler_url: string; note: string };
  /** Deildir sem eru með æfingar í vikutöflu skipulagsins; aðeins þeim er skipt út. */
  async function publishScope(db: D1Database, p: Plan) {
    const items = await loadItems(db, p.id);
    const ids = [...new Set(items.map((i) => i.club_id))];
    const q = ids.map(() => '?').join(',') || 'NULL';
    const [clubs, live, total, selected] = await Promise.all([
      all<Club & { practices_abler: number }>(db, `SELECT id, slug, name, practices_abler FROM clubs WHERE id IN (${q}) ORDER BY name`, ...ids),
      all<Live>(db, `SELECT * FROM practices WHERE club_id IN (${q})`, ...ids),
      one<{ n: number }>(db, 'SELECT count(*) AS n FROM practices'),
      all<Club>(db, `SELECT id, slug, name FROM clubs WHERE id IN (SELECT club_id FROM plan_groups WHERE plan_id = ? UNION SELECT club_id FROM plan_clubs WHERE plan_id = ?) AND id NOT IN (${q}) ORDER BY name`, p.id, p.id, ...ids),
    ]);
    return { items, clubs, live, others: (total?.n ?? 0) - live.length, empty: selected };
  }
  /** Er þetta nýjasta birtingin? Aðeins hana má afturkalla, annars gæti eldri tafla skrifað yfir nýrri. */
  async function canUndo(db: D1Database, p: Plan) {
    if (!p.published_at || !p.published_backup) return false;
    const later = await one<{ id: number }>(db, 'SELECT id FROM plans WHERE id <> ? AND published_at > ? LIMIT 1', p.id, p.published_at);
    return !later;
  }
  const cleanAge = (a: string) => (a === 'Aldur óþekktur' ? '' : a);

  app.get('/:id{[0-9]+}/birta', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const s = await publishScope(db, p);
    const bands = parseBands(p.age_bands);
    const cap = await capacities(db, p.id, bands);
    const conflicts = activeConflicts(p, s.items, cap.ctx);
    const per = (id: number, rows: { club_id: number }[]) => rows.filter((r) => r.club_id === id).length;
    const abler = s.clubs.filter((cl) => cl.practices_abler);
    return page(c, `Birta ${p.name}`, 'skipulag', (
      <>
        <p class="crumbs"><a href={BASE}>Skipulag æfinga</a> / <a href={`${BASE}/${p.id}`}>{p.name}</a> / Birta á vefnum</p>
        <h1>Birta á vefnum</h1>
        <p class="lead">Æfingar deildanna hér fyrir neðan á vefnum víkja fyrir æfingunum í „{p.name}“. Æfingatafla annarra deilda breytist ekki ({s.others} æfingar).</p>
        {!s.items.length ? <div class="flash warn" role="status">Engar æfingar eru í vikutöflunni enn. Raðaðu fyrst í töfluna.</div> : <>
          {conflicts.length > 0 && <div class="flash warn" role="status">{conflicts.length} {conflicts.length === 1 ? 'athugasemd er' : 'athugasemdir eru'} enn í töflunni. Þú getur samt birt hana, en <a href={`${BASE}/${p.id}#tafla`}>skoðaðu þær fyrst</a>.</div>}
          {abler.length > 0 && <div class="flash warn" role="status">{abler.map((cl) => cl.name).join(', ')} {abler.length === 1 ? 'sýnir' : 'sýna'} æfingatöfluna úr Abler. Þar birtist nýja taflan ekki fyrr en slökkt er á því á <a href="/stjorn/abler">Abler-síðunni</a>.</div>}
          <div class="tbl-scroll"><table class="tbl" id="sk-birta">
            <thead><tr><th>Deild</th><th class="num">Á vefnum núna</th><th class="num">Eftir birtingu</th></tr></thead>
            <tbody>{s.clubs.map((cl) => <tr><td>{cl.name}</td><td class="num">{per(cl.id, s.live)}</td><td class="num">{per(cl.id, s.items)}</td></tr>)}</tbody>
          </table></div>
          {s.empty.length > 0 && <p class="help">Engar æfingar eru í töflunni fyrir {s.empty.map((cl) => cl.name).join(', ')}, svo æfingatafla {s.empty.length === 1 ? 'hennar' : 'þeirra'} á vefnum helst óbreytt.</p>}
          <form method="post" action={`${BASE}/${p.id}/birta`} data-confirm={`Skipta út æfingum ${s.clubs.length} ${s.clubs.length === 1 ? 'deildar' : 'deilda'} á vefnum?`}>
            <div class="form-actions"><button class="btn">Birta á vefnum</button><a class="btn ghost" href={`${BASE}/${p.id}`}>Hætta við</a></div>
          </form>
          <p class="help">Æfingarnar sem víkja eru geymdar, svo hægt er að afturkalla birtinguna á síðu skipulagsins.</p>
        </>}
      </>
    ));
  });

  app.post('/:id{[0-9]+}/birta', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    const s = await publishScope(db, p);
    if (!s.items.length) return c.redirect(`${BASE}/${p.id}/birta`);
    const ids = s.clubs.map((cl) => cl.id);
    // Tengill á skráningu í Abler fylgir hópnum ef hann var skráður á sama nafni áður
    const links = new Map(s.live.filter((r) => r.abler_url).map((r) => [`${r.club_id}|${r.group_name.trim().toLowerCase()}`, r.abler_url]));
    const stmts: D1PreparedStatement[] = [db.prepare(`DELETE FROM practices WHERE club_id IN (${ids.map(() => '?').join(',')})`).bind(...ids)];
    for (const i of s.items) {
      stmts.push(db.prepare('INSERT INTO practices (club_id, group_name, age, gender, day, start_time, end_time, location, coach, abler_url, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(i.club_id, i.group_name, cleanAge(i.age), i.gender, i.day, i.start_time, i.end_time, i.location, i.coach, links.get(`${i.club_id}|${i.group_name.trim().toLowerCase()}`) ?? '', i.note));
    }
    stmts.push(db.prepare("UPDATE plans SET published_at = datetime('now'), published_clubs = ?, published_backup = ? WHERE id = ?").bind(ids.join(','), JSON.stringify(s.live), p.id));
    await db.batch(stmts); // allt eða ekkert
    await logRevision(db, 'plans', p.id, c.get('user')?.id ?? null, 'publish', { clubs: ids, removed: s.live.length, added: s.items.length });
    return c.redirect(`${BASE}/${p.id}?m=birt`);
  });

  app.post('/:id{[0-9]+}/afturkalla', async (c) => {
    const db = c.env.DB;
    const p = await plan(c); if (!p) return notFound(c);
    if (!(await canUndo(db, p))) return c.redirect(`${BASE}/${p.id}`);
    const ids = p.published_clubs.split(',').map(Number).filter((n) => n > 0);
    let rows: Live[] = [];
    try { rows = JSON.parse(p.published_backup); } catch { return c.redirect(`${BASE}/${p.id}`); }
    const stmts: D1PreparedStatement[] = [];
    if (ids.length) stmts.push(db.prepare(`DELETE FROM practices WHERE club_id IN (${ids.map(() => '?').join(',')})`).bind(...ids));
    for (const r of rows) {
      stmts.push(db.prepare('INSERT INTO practices (club_id, group_name, age, gender, day, start_time, end_time, location, coach, abler_url, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(r.club_id, r.group_name, r.age, r.gender, r.day, r.start_time, r.end_time, r.location, r.coach, r.abler_url, r.note));
    }
    stmts.push(db.prepare("UPDATE plans SET published_at = NULL, published_clubs = '', published_backup = '' WHERE id = ?").bind(p.id));
    await db.batch(stmts);
    await logRevision(db, 'plans', p.id, c.get('user')?.id ?? null, 'unpublish', { clubs: ids, restored: rows.length });
    return c.redirect(`${BASE}/${p.id}?m=afturkallad`);
  });

  return app;
}
