// Abler: lesaðgangur að opinberum upplýsingum félagsins (deildir, hópar, námskeið með verði og lausum plássum,
// æfingar, leikir og viðburðir) og þjálfurum hópa. Hvorki iðkendur, áskriftir, greiðslur né mætingar eru sóttar
// (players/coaches eru aldrei beðin um í `include`). Úr þjálfaraskránni er AÐEINS nafn og hópur geymt; sími,
// netfang, mynd og annað sem Abler skilar er fellt burt um leið og svarið berst og fer aldrei í gagnagrunninn.
// Lykillinn er leyndarmálið ABLER_API_KEY í Cloudflare; slóðina má yfirskrifa með ABLER_API_BASE (t.d. prófunarþjónn).
// Gögnin eru sótt á klukkutíma fresti og geymd í abler_cache svo vefurinn bíði aldrei eftir Abler.
import { type Env, all, nowIso, run, sanitizeHtml, setSetting } from './lib';
import { featureFlags } from './features';

export const ABLER_BASE = 'https://www.abler.io';

export type AblerDivision = { id: number; clubId: number; name: string; label: string; logo: string; description?: string };
export type AblerGroup = { id: number; divisionId: number; name: string; ageStart: number | null; ageEnd: number | null; periodStart: string; periodEnd: string; department: string; subgroups: string[]; resources: string[] };
export type AblerOption = { name: string; price: number | null; registrationStart: string; registrationEnd: string; subscriptionStart: string; subscriptionEnd: string; capacity: number | null; reserved: number | null; waitingList: boolean };
export type AblerService = { id: number; divisionId: number; name: string; description: string; ageStart: number | null; ageEnd: number | null; gender: string; category: string; sportTypes: string[]; locations: string[]; options: AblerOption[] };
export type AblerEvent = {
  id: number; divisionId: number; groupId: number | null; name: string; type: string; status: string; start: string; end: string;
  description: string; location: string; locationLink: string; resources: string[];
  registration: { limit: number | null; start: string; end: string; closed: boolean } | null;
  match: { homeAway: string; teamName: string; opponent: string; result: string } | null;
};
/** Þjálfari hóps: aðeins nafn og hópur (agegroup) */
export type AblerCoach = { name: string; groupId: number | null };
export type AblerSnapshot = { divisions: AblerDivision[]; groups: AblerGroup[]; services: AblerService[]; events: AblerEvent[]; coaches: AblerCoach[] };

type Raw = Record<string, any>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const ablerReady = (env: Env) => !!env.ABLER_API_KEY;
const base = (env: Env) => (env.ABLER_API_BASE || ABLER_BASE).replace(/\/$/, '');

const ablerError = (status: number, path: string) =>
  new Error(`Abler svaraði ${status} fyrir ${path}${status === 401 || status === 403 ? ' (lykill ógildur eða án aðgangs)' : status === 429 ? ' (of margar fyrirspurnir; reynt aftur við næstu sjálfvirku sókn)' : ''}`);

/**
 * Viðburðir tímabils í einni beiðni: POST /clubs/{id}/events/export skilar slóð á JSONL-skrá (ein lína á viðburð).
 * GET /clubs/{id}/events leyfir aðeins 5 daga í senn og 10 beiðnir á mínútu, svo 4 vikur kostuðu 6 beiðnir;
 * útflutningurinn leyfir 3 mánuði í einu (3 beiðnir á mínútu). Slóðin gildir í 60 sekúndur og aðeins einu sinni.
 */
async function exportEvents(env: Env, clubId: number, body: Record<string, unknown>): Promise<Raw[]> {
  const path = `/rest-api/clubs/${clubId}/events/export`;
  const res = await fetch(base(env) + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.ABLER_API_KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw ablerError(res.status, path);
  const { link } = await res.json() as { link?: string };
  if (!link) throw new Error(`Abler skilaði engri slóð fyrir ${path}`);
  const file = await fetch(new URL(link, base(env)), { signal: AbortSignal.timeout(30_000) });
  if (!file.ok) throw new Error(`Abler svaraði ${file.status} þegar viðburðaskráin var sótt`);
  return (await file.text()).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Raw);
}

/** Sækir eina eða fleiri síður (bendill í X-Abler-Page-After) úr REST-viðmóti Abler */
async function get(env: Env, path: string, params: Record<string, string | number | string[] | undefined> = {}, maxPages = 10): Promise<Raw[]> {
  const out: Raw[] = [];
  let after = '';
  for (let i = 0; i < maxPages; i++) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === '') continue;
      for (const x of Array.isArray(v) ? v : [v]) q.append(k, String(x));
    }
    if (after) q.set('after', after);
    const res = await fetch(`${base(env)}${path}${q.size ? '?' + q : ''}`, {
      headers: { Authorization: `Bearer ${env.ABLER_API_KEY}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw ablerError(res.status, path);
    const body = await res.json() as Raw | Raw[];
    const items = Array.isArray(body) ? body : Array.isArray(body.events) ? body.events : Array.isArray(body.coaches) ? body.coaches : [body];
    out.push(...items);
    after = res.headers.get('X-Abler-Page-After') ?? '';
    if (!after || !items.length) break;
  }
  return out;
}

const location = (l: Raw | null | undefined) => str(l?.address);

export async function fetchSnapshot(env: Env, now = new Date()): Promise<Omit<AblerSnapshot, 'events' | 'coaches'> & { events: AblerEvent[] | null; eventsError: string; coaches: AblerCoach[] | null; coachesError: string }> {
  const divisions: AblerDivision[] = (await get(env, '/rest-api/divisions')).map((d) => ({
    id: Number(d.id), clubId: Number(d.clubId), name: str(d.name), label: str(d.label), logo: str(d.logo || d.picture), description: str(d.description).trim(),
  })).filter((d) => d.id);
  const groups: AblerGroup[] = [];
  const services: AblerService[] = [];
  for (const d of divisions) {
    for (const g of await get(env, '/rest-api/agegroups', { divisionId: d.id }, 1)) {
      if (g.isActive === false) continue;
      groups.push({
        id: Number(g.id), divisionId: d.id, name: str(g.name), ageStart: num(g.ageStart), ageEnd: num(g.ageEnd),
        periodStart: str(g.periodStart), periodEnd: str(g.periodEnd), department: str(g.department?.name),
        subgroups: (g.groups ?? []).map((s: Raw) => str(s.name)).filter(Boolean),
        resources: (g.resources ?? []).map((r: Raw) => str(r.label || r.name)).filter(Boolean),
      });
    }
    for (const s of await get(env, '/rest-api/club-services', { divisionId: d.id, status: 'PUBLIC', first: 100 }, 5)) {
      if (s.status && s.status !== 'PUBLIC') continue;
      services.push({
        id: Number(s.id), divisionId: d.id, name: str(s.name), description: str(s.description),
        ageStart: num(s.ageStart), ageEnd: num(s.ageEnd), gender: str(s.gender), category: str(s.category),
        sportTypes: (s.sportTypes ?? []).map(str),
        locations: (s.locations ?? []).map((l: Raw) => location(l.location) || str(l.locationAddress)).filter(Boolean),
        options: (s.productOptions ?? []).filter((o: Raw) => !o.status || o.status === 'PUBLIC').map((o: Raw) => ({
          name: str(o.name), price: num(o.price), registrationStart: str(o.registrationStart), registrationEnd: str(o.registrationEnd),
          subscriptionStart: str(o.subscriptionStart), subscriptionEnd: str(o.subscriptionEnd),
          capacity: num(o.capacity), reserved: num(o.reserved), waitingList: !!o.waitingList,
        })),
      });
    }
  }
  // Viðburðir næstu 4 vikna, ein útflutningsbeiðni á félag. Aðeins opinberir viðburðir; ekkert um iðkendur eða þjálfara.
  // Ef Abler hafnar (t.d. of margar beiðnir) haldast síðustu viðburðir og villan er skráð.
  const events: AblerEvent[] = [];
  let eventsError = '';
  const clubIds = [...new Set(divisions.map((d) => d.clubId).filter(Boolean))];
  try {
    for (const clubId of clubIds) {
      const rows = await exportEvents(env, clubId, {
        // Frá upphafi dags svo aflýsingar fyrr í dag haldist á æfingatöflunni allan daginn
        from: now.toISOString().slice(0, 10) + 'T00:00:00.000Z', to: new Date(now.getTime() + 28 * 24 * 3600_000).toISOString(),
        divisionIds: divisions.filter((d) => d.clubId === clubId).map((d) => d.id),
        types: ['TRAINING', 'MATCH', 'GENERAL'], statuses: ['OPEN', 'CLOSED', 'CANCELED'],
        include: ['registration', 'match', 'resources'],
      });
      for (const e of rows) {
        if (e.privacy && e.privacy !== 'PUBLIC') continue;
        events.push({
          id: Number(e.id), divisionId: Number(e.divisionId), groupId: num(e.groupId), name: str(e.name), type: str(e.type), status: str(e.status),
          start: str(e.start), end: str(e.end), description: str(e.description),
          location: [str(e.locationAddress), str(e.locationDetails)].filter(Boolean).join(', '), locationLink: str(e.locationLink),
          resources: (e.resources ?? []).map((r: Raw) => str(r.name)).filter(Boolean),
          registration: e.registrationStart || e.attendanceLimit != null
            ? { limit: num(e.attendanceLimit), start: str(e.registrationStart), end: str(e.registrationEnd), closed: !!e.registrationClosed } : null,
          match: e.match ? { homeAway: str(e.match.homeAway), teamName: str(e.match.teamName), opponent: str(e.match.opponent), result: str(e.match.result) } : null,
        });
      }
    }
  } catch (e) {
    eventsError = e instanceof Error ? e.message : String(e);
  }
  // Þjálfarar: aðeins nafn og hópur. Abler skilar líka síma, netfangi og mynd; því er hent hér og aldrei geymt.
  let coaches: AblerCoach[] | null = [];
  let coachesError = '';
  try {
    const keys = new Set<string>();
    for (const clubId of clubIds) {
      for (const c of await get(env, `/rest-api/clubs/${clubId}/coaches`, { first: 100 }, 20)) {
        const name = (str(c.displayName).trim() || `${str(c.firstName)} ${str(c.lastName)}`.trim()).replace(/\s+/g, ' ');
        const groupId = num(c.ageGroupId);
        if (!name || keys.has(`${name}|${groupId}`)) continue;
        keys.add(`${name}|${groupId}`);
        coaches.push({ name, groupId });
      }
    }
  } catch (e) {
    coaches = null;
    coachesError = e instanceof Error ? e.message : String(e);
  }
  const seen = new Set<number>();
  return { divisions, groups, services, events: eventsError ? null : events.filter((e) => !seen.has(e.id) && !!seen.add(e.id)).sort((a, b) => a.start.localeCompare(b.start)), eventsError, coaches, coachesError };
}

/** Sækir öll gögn og geymir í abler_cache. Skilar fjölda eða villu. */
export async function syncAbler(env: Env): Promise<{ ok: boolean; error?: string; counts?: Record<string, number> }> {
  if (!ablerReady(env)) return { ok: false, error: 'Lykill (ABLER_API_KEY) hefur ekki verið settur.' };
  try {
    const { eventsError, coachesError, ...snap } = await fetchSnapshot(env);
    const t = nowIso();
    for (const [k, v] of Object.entries(snap)) {
      if (!v) continue; // viðburðir eða þjálfarar sem tókst ekki að sækja: síðustu gögn haldast
      await run(env.DB, 'INSERT INTO abler_cache (key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at', k, JSON.stringify(v), t);
    }
    // Leikir sem eru aðeins í Abler (ekki ef viðburðir náðust ekki: þá haldast fyrri leikir)
    if (snap.events) await syncAblerGames(env.DB, snap.events);
    await setSetting(env.DB, 'abler_synced_at', t);
    await setSetting(env.DB, 'abler_error', [eventsError && `Viðburðir: ${eventsError}`, coachesError && `Þjálfarar: ${coachesError}`].filter(Boolean).map((x) => `${t} ${x}`).join(' · '));
    return { ok: !eventsError, error: eventsError ? `Deildir, hópar og námskeið sótt, en ekki viðburðir: ${eventsError}` : undefined,
      counts: Object.fromEntries(Object.entries(snap).filter(([, v]) => v).map(([k, v]) => [k, v!.length])) };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await setSetting(env.DB, 'abler_error', `${nowIso()} ${error}`);
    return { ok: false, error };
  }
}

/** Síðustu gögn úr Abler (tómt ef aldrei hefur verið sótt) */
export async function ablerSnapshot(db: D1Database): Promise<AblerSnapshot & { fetchedAt: string }> {
  const rows = await all<{ key: string; data: string; fetched_at: string }>(db, 'SELECT key, data, fetched_at FROM abler_cache');
  const get = <T>(k: string): T[] => { try { return JSON.parse(rows.find((r) => r.key === k)?.data ?? '[]'); } catch { return []; } };
  return { divisions: get('divisions'), groups: get('groups'), services: get('services'), events: get('events'), coaches: get('coaches'), fetchedAt: rows[0]?.fetched_at ?? '' };
}

/** Á klukkutíma fresti (mínúta 7) ef viðbótin er virk og lykill settur */
export async function scheduledAbler(env: Env, when: number) {
  if (new Date(when).getUTCMinutes() !== 7 || !ablerReady(env)) return;
  if (!(await featureFlags(env.DB)).abler) return;
  const r = await syncAbler(env);
  // Kastað svo vöktun skrái villuna (sjá guarded í src/voktun.ts)
  if (!r.ok) throw new Error('Samstilling við Abler mistókst: ' + r.error);
}

// ---------- Birting á vefnum (deildarsíður) ----------

/** Skráningarsíða deildar í Abler (merki deildar í Abler er t.d. „hamar/badminton“) */
export const ablerShopUrl = (label: string) => (/^[\w-]+\/[\w-]+$/.test(label) ? `${ABLER_BASE}/shop/${label}` : '');

/**
 * Valkostur námskeiðs sem á erindi á vefinn: skráning stendur yfir eða er fram undan, eða tímabilið er ekki liðið.
 * Abler skilar líka gömlum valkostum (t.d. haustönn í fyrra) sem eiga ekki að sjást.
 */
export function activeOption(o: AblerOption, nowIso: string): boolean {
  const today = nowIso.slice(0, 10);
  if (o.subscriptionEnd && o.subscriptionEnd.slice(0, 10) >= today) return true;
  if (o.registrationEnd) return o.registrationEnd >= nowIso;
  return !o.subscriptionEnd;
}

/** Staða skráningar í valkosti: opin, hefst síðar eða lokið */
export function registrationState(o: AblerOption, nowIso: string): 'open' | 'soon' | 'closed' {
  if (o.registrationStart && o.registrationStart > nowIso) return 'soon';
  if (o.registrationEnd && o.registrationEnd < nowIso) return 'closed';
  return 'open';
}

/** Allar Abler-deildir sem tengjast deild eða síðu á vefnum: aðaldeildin og aukadeildir */
export const ablerDivisionsOf = (r: { abler_division_id: number | null; abler_extra_divisions?: string | null }): number[] =>
  [r.abler_division_id, ...(r.abler_extra_divisions ?? '').split(',').map(Number)].filter((n): n is number => !!n);

/** Tölur flokka í heiti („8. flokkur yngri“, „Fótb. 8.fl.kv“, „9.–10. bekkur“ → 8 / 8 / 9, 10); ártöl eru ekki með */
const flokkNums = (s: string) => new Set([...s.matchAll(/(?<!\d)(\d{1,2})\s*\./g)].map((m) => m[1]));
const toMin = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + (m || 0); };

/**
 * Æfingar í vikutöflunni sem er aflýst í Abler næstu 7 daga (í dag meðtalinn).
 * Æfing telst aflýst ef æfingu í sömu Abler-deild er aflýst sama dag og hún hefst innan 15 mínútna frá sama tíma.
 * Ef deildin er með fleiri en eina æfingu á þeim tíma þarf flokkurinn líka að passa (t.d. 8. flokkur), annars er ekkert merkt.
 */
export function ablerCancellations(
  snap: { events: AblerEvent[]; groups: AblerGroup[] },
  practices: { id: number; day: number; start_time: string; group_name: string; divisions: number[] }[],
  now = new Date(),
): Map<number, { date: string; reason: string }> {
  const out = new Map<number, { date: string; reason: string }>();
  const today = now.toISOString().slice(0, 10);
  const todayDay = now.getUTCDay() || 7;
  const dateOf = (day: number) => new Date(Date.parse(today) + ((day - todayDay + 7) % 7) * 86400_000).toISOString().slice(0, 10);
  const groupName = new Map(snap.groups.map((g) => [g.id, g.name]));
  for (const e of snap.events) {
    if (e.type !== 'TRAINING' || e.status !== 'CANCELED') continue;
    const date = e.start.slice(0, 10);
    const startMin = toMin(e.start.slice(11, 16));
    let cands = practices.filter((p) => p.divisions.includes(e.divisionId) && /^\d\d:\d\d/.test(p.start_time)
      && dateOf(p.day) === date && Math.abs(toMin(p.start_time) - startMin) <= 15);
    const label = (x: AblerEvent) => `${x.name} ${x.groupId ? groupName.get(x.groupId) ?? '' : ''}`;
    const hits = (x: AblerEvent, p: { group_name: string }) => { const nums = flokkNums(label(x)); return [...flokkNums(p.group_name)].some((n) => nums.has(n)); };
    // Önnur æfing í deildinni á sama tíma sem er ekki aflýst (t.d. strákar þegar stelpum er aflýst): þá þarf flokkurinn að passa
    const stillOn = snap.events.filter((o) => o.type === 'TRAINING' && o.status !== 'CANCELED' && o.divisionId === e.divisionId
      && o.start.slice(0, 10) === date && Math.abs(toMin(o.start.slice(11, 16)) - startMin) <= 15);
    if (cands.length > 1 || stillOn.length) cands = cands.filter((p) => hits(e, p) && !stillOn.some((o) => hits(o, p)));
    if (cands.length !== 1) continue;
    out.set(cands[0].id, { date, reason: e.description.split('\n')[0].trim().slice(0, 120) });
  }
  return out;
}

/** Heiti hópa á vefnum og faldir hópar (stillt í vefumsjón; breytir engu í Abler) */
export async function ablerGroupNames(db: D1Database): Promise<Map<number, { name: string; hidden: boolean }>> {
  const rows = await all<{ group_id: number; name: string; hidden: number }>(db, 'SELECT group_id, name, hidden FROM abler_group_names');
  return new Map(rows.map((r) => [r.group_id, { name: r.name.trim(), hidden: !!r.hidden }]));
}

/** Tímabili hóps er lokið (Abler geymir gamla hópa, t.d. „Vor 2025“) */
/** Hópar með æfingar eða viðburði á dagskrá í Abler (frá og með núna) */
export const activeGroupIds = (snap: { events: AblerEvent[] }, nowIso: string) =>
  new Set(snap.events.filter((e) => e.groupId != null && e.end >= nowIso).map((e) => e.groupId as number));
/**
 * Tímabili hóps er lokið. Margir hópar í Abler eru með gamalt tímabil (t.d. 2023–2024) en æfa enn;
 * hópur með æfingar á dagskrá telst því alltaf virkur.
 */
export const groupEnded = (g: AblerGroup, nowIso: string, active?: Set<number>) => !!g.periodEnd && g.periodEnd < nowIso && !active?.has(g.id);

/** Texti sem er aðeins staðgengill („… koma hér“) eða of stuttur til að vera kynning */
export const isPlaceholderText = (html: string | null | undefined) => {
  const t = (html ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length < 80 || /koma hér/i.test(t);
};

/**
 * Kynningartexti og merki deilda úr Abler (aðaldeild fyrst). Merki er aðeins notað ef það er sérstakt fyrir deildina,
 * ekki sameiginlega merki félagsins sem Abler setur á allar deildir.
 */
export async function ablerDivisionInfo(db: D1Database): Promise<Map<number, { description: string; logo: string }>> {
  const out = new Map<number, { description: string; logo: string }>();
  try {
    if (!(await featureFlags(db)).abler) return out;
    const snap = await ablerSnapshot(db);
    const uses = new Map<string, number>();
    for (const d of snap.divisions) if (d.logo) uses.set(d.logo, (uses.get(d.logo) ?? 0) + 1);
    for (const d of snap.divisions) out.set(d.id, { description: d.description ?? '', logo: d.logo && uses.get(d.logo) === 1 ? d.logo : '' });
  } catch { /* Abler ekki tengt */ }
  return out;
}

/** Fyrsti kynningartexti / merki sem til er í Abler-deildum deildar á vefnum */
export const pickDivisionInfo = (info: Map<number, { description: string; logo: string }>, ids: number[]) => ({
  description: ids.map((id) => info.get(id)?.description ?? '').find((x) => !isPlaceholderText(x)) ?? '',
  logo: ids.map((id) => info.get(id)?.logo ?? '').find(Boolean) ?? '',
});

export type ClubAbler = {
  shopUrl: string;
  services: AblerService[];
  trainings: (AblerEvent & { group: string; coaches: string[] })[];
  /** Þjálfarar deildarinnar í stafrófsröð með hópunum sínum (aðeins nöfn) */
  coaches: { name: string; groups: string[] }[];
};

/**
 * Námskeið og næstu æfingar deildar úr Abler, ef tengingin er virk og deildin tengd deild í Abler.
 * Æfingar næstu 7 daga (líka þær sem falla niður, svo það sjáist). Leikir úr Abler eru ekki sýndir:
 * sömu leikir koma frá sérsamböndunum (KKÍ, KSÍ …) með betri heitum og úrslitum.
 */
export async function clubAbler(db: D1Database, divisionIds: number[], now = new Date()): Promise<ClubAbler | null> {
  if (!divisionIds.length || !(await featureFlags(db)).abler) return null;
  const snap = await ablerSnapshot(db);
  const ids = new Set(divisionIds.filter((id) => snap.divisions.some((d) => d.id === id)));
  const division = snap.divisions.find((d) => d.id === divisionIds[0]) ?? snap.divisions.find((d) => ids.has(d.id));
  if (!division) return null;
  const nowIso = now.toISOString();
  const weekIso = new Date(now.getTime() + 7 * 24 * 3600_000).toISOString();
  const names = await ablerGroupNames(db);
  const groupName = new Map(snap.groups.map((g) => [g.id, names.get(g.id)?.name || g.name]));
  const services = [...ids].flatMap((id) => activeServices(snap, id, nowIso));
  const coachesOf = (groupId: number | null) => groupId == null ? [] : snap.coaches.filter((c) => c.groupId === groupId).map((c) => c.name);
  const trainings = snap.events
    .filter((e) => ids.has(e.divisionId) && e.type === 'TRAINING' && e.end >= nowIso && e.start <= weekIso)
    .map((e) => ({ ...e, group: e.groupId ? groupName.get(e.groupId) ?? '' : '', coaches: coachesOf(e.groupId) }));
  // Þjálfarar í stafrófsröð, hver með sína hópa; faldir hópar og hópar sem tímabilinu er lokið hjá sleppa
  const collator = new Intl.Collator('is', { sensitivity: 'base', numeric: true });
  const byCoach = new Map<string, Set<string>>();
  const active = activeGroupIds(snap, nowIso);
  for (const g of snap.groups) {
    if (!ids.has(g.divisionId) || names.get(g.id)?.hidden || groupEnded(g, nowIso, active)) continue;
    for (const name of coachesOf(g.id)) byCoach.set(name, (byCoach.get(name) ?? new Set()).add(groupName.get(g.id) ?? g.name));
  }
  const coaches = [...byCoach].map(([name, groups]) => ({ name, groups: [...groups].sort(collator.compare) }))
    .sort((a, b) => collator.compare(a.name, b.name));
  return { shopUrl: ablerShopUrl(division.label), services, trainings, coaches };
}

/** Námskeið deildar sem eiga erindi á vefinn, aðeins með valkostum sem eru í gangi eða fram undan */
function activeServices(snap: AblerSnapshot, divisionId: number, nowIso: string): AblerService[] {
  return snap.services
    .filter((s) => s.divisionId === divisionId)
    .map((s) => ({ ...s, options: s.options.filter((o) => activeOption(o, nowIso)) }))
    .filter((s) => s.options.length > 0);
}

export type AblerOffer = { id: number; name: string; href: string; shopUrl: string; services: AblerService[] };

/**
 * Allar skráningar í boði í Abler, flokkaðar eftir deildum (síðan „Skráning“). Deild í Abler sem er tengd deild
 * eða síðu á vefnum fær nafn hennar og tengil; aðrar halda nafninu úr Abler. Deildir án opinna námskeiða sleppa.
 */
export async function ablerRegistrations(db: D1Database, now = new Date()): Promise<AblerOffer[] | null> {
  if (!(await featureFlags(db)).abler) return null;
  const snap = await ablerSnapshot(db);
  const [clubs, pages] = await Promise.all([
    all<{ slug: string; name: string; abler_division_id: number; abler_extra_divisions: string }>(db, 'SELECT slug, name, abler_division_id, abler_extra_divisions FROM clubs WHERE abler_division_id IS NOT NULL'),
    all<{ path: string; title: string; abler_division_id: number; abler_extra_divisions: string }>(db, "SELECT path, title, abler_division_id, abler_extra_divisions FROM pages WHERE abler_division_id IS NOT NULL AND status = 'published'"),
  ]);
  const nowIso = now.toISOString();
  const offers = snap.divisions
    .map((d) => {
      const club = clubs.find((c) => ablerDivisionsOf(c).includes(d.id));
      const page = pages.find((p) => ablerDivisionsOf(p).includes(d.id));
      return { id: d.id, name: club?.name ?? page?.title ?? d.name, href: club ? '/deild/' + club.slug : page ? '/' + page.path : '',
        shopUrl: ablerShopUrl(d.label), services: activeServices(snap, d.id, nowIso) };
    })
    .filter((o) => o.services.length > 0);
  // Fleiri Abler-deildir tengdar sömu deild á vefnum birtast saman undir einu heiti
  const merged: AblerOffer[] = [];
  for (const o of offers) {
    const same = o.href ? merged.find((m) => m.href === o.href) : undefined;
    if (same) same.services.push(...o.services); else merged.push(o);
  }
  return merged
    .sort((a, b) => a.name.localeCompare(b.name, 'is'));
}

// ---------- Leikir sem eru aðeins í Abler ----------
//
// Flestir leikir koma frá sérsamböndunum (src/games.ts) með betri heitum og úrslitum. Abler hefur sömu leiki
// (oft á sömu mínútu, stundum tvisvar, einu sinni fyrir hvern hóp) en líka leiki sem sérsamböndin birta ekki.
// Þeir síðarnefndu fara í „Leikir og viðburðir“ með game_id „abler:<auðkenni>“. Leikur úr Abler telst sá sami
// og leikur sérsambands ef greinin er sú sama, tíminn innan klukkustundar og mótherjinn í heiti leiksins.

export const ABLER_GAME = 'abler:';

const norm = (s: string) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Fyrsta orð mótherja sem greinir hann frá öðrum (t.d. „Breiðablik“ úr „Breiðablik B“) */
const keyWord = (s: string) => norm(s).split(' ').find((w) => w.length >= 3 && w !== 'hamar') ?? '';
const toMs = (s: string) => Date.parse(s.length <= 10 ? s + 'T12:00:00Z' : s.slice(0, 19).replace(' ', 'T') + 'Z');

/** Sami leikur? Grein, tími (innan klst.; aðeins dagsetning ef tími sambandsleiks er óþekktur) og mótherji */
export function sameGame(ab: { starts_at: string; sport: string; opponent: string }, fed: { starts_at: string; sport: string; title: string }): boolean {
  if (ab.sport !== fed.sport) return false;
  const close = fed.starts_at.length <= 10 ? ab.starts_at.slice(0, 10) === fed.starts_at : Math.abs(toMs(ab.starts_at) - toMs(fed.starts_at)) <= 3600_000;
  if (!close) return false;
  const w = keyWord(ab.opponent);
  return !w || norm(fed.title).includes(w);
}

/** Heiti leiks úr Abler: lið Hamars og mótherji, heimalið fyrst. Abler kallar hópa stundum „ALLIR“. */
function ablerGameTitle(m: NonNullable<AblerEvent['match']>): { title: string; team: string } {
  const t = m.teamName.trim();
  const team = /hamar/i.test(t) ? t : t && !/^allir$/i.test(t) ? `Hamar ${t}` : 'Hamar';
  return { title: m.homeAway === 'AWAY' ? `${m.opponent} – ${team}` : `${team} – ${m.opponent}`, team };
}

type GameRow = { id: number; game_id: string; title: string; starts_at: string; ends_at: string | null; sport: string; age_groups: string; location: string; club_id: number | null; organizer: string; kind: string; description: string };
const opponentOf = (r: Pick<GameRow, 'title' | 'age_groups'>) => r.title.split(' – ').find((p) => p !== r.age_groups) ?? '';

/** Fjarlægir leiki úr Abler sem sérsamband hefur síðan birt (kallað eftir hverja uppfærslu sérsambandsleikja) */
export async function dropAblerDuplicates(db: D1Database): Promise<number> {
  const rows = await all<GameRow>(db, "SELECT id, game_id, title, starts_at, sport, age_groups FROM events WHERE game_id IS NOT NULL AND substr(starts_at, 1, 10) >= date('now', '-1 day')");
  const fed = rows.filter((r) => !r.game_id.startsWith(ABLER_GAME));
  const dup = rows.filter((r) => r.game_id.startsWith(ABLER_GAME) && r.age_groups && fed.some((f) => sameGame({ ...r, opponent: opponentOf(r) }, f)));
  if (dup.length) await db.batch(dup.map((r) => db.prepare('DELETE FROM events WHERE id = ?').bind(r.id)));
  return dup.length;
}

/**
 * Setur inn, uppfærir og fjarlægir leiki, mót og viðburði sem eru aðeins í Abler. Aðeins frá deildum sem eru
 * tengdar Abler, ekki liðið og ekki fellt niður. Viðburðir með sama heiti og tíma (einn fyrir hvern hóp) birtast einu sinni. Ef slökkt er á tengingunni eru framtíðarleikir úr Abler fjarlægðir.
 */
export async function syncAblerGames(db: D1Database, events: AblerEvent[], now = new Date()): Promise<number> {
  const nowIso = now.toISOString();
  const existing = await all<GameRow>(db, `SELECT id, game_id, title, starts_at, ends_at, sport, age_groups, location, club_id, organizer, kind, description FROM events WHERE game_id LIKE '${ABLER_GAME}%'`);
  const keep = new Set<string>();
  const stmts: D1PreparedStatement[] = [];
  if ((await featureFlags(db)).abler) {
    const clubs = await all<{ id: number; sports: string; abler_division_id: number | null; abler_extra_divisions: string }>(db, 'SELECT id, sports, abler_division_id, abler_extra_divisions FROM clubs WHERE abler_division_id IS NOT NULL');
    const fed = await all<GameRow>(db, `SELECT id, game_id, title, starts_at, sport FROM events WHERE game_id IS NOT NULL AND game_id NOT LIKE '${ABLER_GAME}%' AND substr(starts_at, 1, 10) >= date('now', '-1 day')`);
    // Viðburðir sem sett eru inn á vefnum (ekki sóttir): mót í Abler með sama heiti sama dag birtist ekki aftur
    const manual = await all<{ title: string; starts_at: string }>(db, "SELECT title, starts_at FROM events WHERE game_id IS NULL AND substr(starts_at, 1, 10) >= date('now', '-1 day')");
    const seen = new Set<string>();
    for (const e of events) {
      const isMatch = e.type === 'MATCH' && !!e.match;
      if (!(isMatch || e.type === 'GENERAL') || e.status === 'CANCELED' || e.start < nowIso) continue;
      const club = clubs.find((c) => ablerDivisionsOf(c).includes(e.divisionId));
      if (!club) continue;
      const sport = club.sports.split(/\s*,\s*/)[0] ?? '';
      const startsAt = e.start.slice(0, 16).replace('T', ' ') + ':00';
      const endsAt = e.end && e.end > e.start ? e.end.slice(0, 16).replace('T', ' ') + ':00' : null;
      // Sami leikur eða mót oft í Abler (einu sinni fyrir hvern hóp): aðeins einn
      const dupKey = `${club.id}|${startsAt}|${norm(isMatch ? e.match!.opponent : e.name)}`;
      if (seen.has(dupKey)) continue;
      seen.add(dupKey);
      let title: string, team = '', kind: string;
      if (isMatch) {
        if (fed.some((f) => sameGame({ starts_at: startsAt, sport, opponent: e.match!.opponent }, f))) continue;
        ({ title, team } = ablerGameTitle(e.match!));
        kind = 'mot';
      } else {
        title = e.name.trim();
        if (!title || manual.some((m) => m.starts_at.slice(0, 10) === startsAt.slice(0, 10) && norm(m.title) === norm(title))) continue;
        // Mót, keppnir og leikir eru merkt sem slík, annað (fundir, uppskeruhátíðir …) sem viðburðir
        kind = /m[óo]t\b|m[óo]t[ií]ð|keppni|leikur|cup|open/i.test(title) ? 'mot' : 'vidburdur';
      }
      const gameId = ABLER_GAME + e.id;
      keep.add(gameId);
      const location = e.resources[0] || e.location.replace(/,\s*Iceland\b/i, '').replace(/\s*,\s*$/, '').trim();
      const vals = [title, startsAt, endsAt, location, sport, team, 'Abler', club.id, kind, isMatch ? '' : sanitizeHtml(e.description || '')];
      const old = existing.find((r) => r.game_id === gameId);
      if (!old) {
        stmts.push(db.prepare(`INSERT INTO events (title, starts_at, ends_at, location, sport, age_groups, organizer, club_id, kind, description, status, game_id, synced_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, datetime('now'))`).bind(...vals, gameId));
      } else if ([old.title, old.starts_at, old.ends_at, old.location, old.sport, old.age_groups, old.organizer, old.club_id, old.kind, old.description].some((v, i) => String(v ?? '') !== String(vals[i] ?? ''))) {
        stmts.push(db.prepare(`UPDATE events SET title = ?, starts_at = ?, ends_at = ?, location = ?, sport = ?, age_groups = ?, organizer = ?, club_id = ?, kind = ?, description = ?,
          updated_at = datetime('now'), synced_at = datetime('now') WHERE id = ?`).bind(...vals, old.id));
      }
    }
  }
  // Horfnir, felldir niður eða orðnir tvítekningar: aðeins leikir sem eru ekki liðnir
  for (const r of existing) {
    if (!keep.has(r.game_id) && r.starts_at >= nowIso.slice(0, 16).replace('T', ' ')) stmts.push(db.prepare('DELETE FROM events WHERE id = ?').bind(r.id));
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return keep.size;
}
