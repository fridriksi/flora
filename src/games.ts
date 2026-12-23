// Leikir frá sérsamböndum (KSÍ, KKÍ og BLÍ) settir sjálfkrafa inn í „Leikir og viðburðir“.
// Gögnin koma úr leikjadagskránni (Worker-inn leikjadagskra í midasala-verkefninu), sem sækir
// leikjadagskrá félagsliða af vefjum sambandanna á 15 mínútna fresti. Allir leikir félagsins eru
// teknir með, líka yngri flokkar. Leikur er tengdur deild eftir íþróttagrein.
// Úrslit leikja (leikjadagskráin geymir leiki síðustu 14 daga) eru vistuð á leiknum og sett sjálfkrafa á úrslitasíðuna.
import type { Env } from './lib';
import { all, getSetting, setSetting } from './lib';
import { featureFlags } from './features';
import { dropAblerDuplicates } from './abler';

export const GAMES_URL = 'https://leikjadagskra.fridriksi.workers.dev';

/** Íþróttagreinar leikjadagskrárinnar og samsvarandi grein deildar hjá Flóru */
export const GAME_SPORTS: Record<string, string> = { fotbolti: 'Knattspyrna', korfubolti: 'Körfubolti', blak: 'Blak' };

export type Match = {
  id: string; federation: string; sport: string; competition: string; start: string; timeKnown?: boolean;
  venue?: string; home: string; away: string; result?: string | null; url?: string;
};

/** Sækir leiki úr leikjadagskránni. Í þróun má setja GAMES_URL (t.d. á prófunarþjón); annars er
 *  notuð þjónustutenging (LEIKIR), því Worker getur ekki sótt workers.dev-slóð annars Workers á sama reikningi. */
async function fetchMatches(env: Env, club: string): Promise<Match[]> {
  const path = `/api/leikir?felag=${encodeURIComponent(club)}&fjoldi=500&lokid=1`;
  const url = (env.GAMES_URL || GAMES_URL) + path;
  const res = !env.GAMES_URL && env.LEIKIR
    ? await env.LEIKIR.fetch(new Request(url, { signal: AbortSignal.timeout(20000) }))
    : await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Leikjadagskráin svaraði með villu (${res.status}).`);
  const data = await res.json<{ matches?: Match[] }>();
  return Array.isArray(data.matches) ? data.matches : [];
}

/** „2026-12-02T19:00:00Z“ → „2026-12-02 19:00:00“ (íslenskur tími er sami og UTC); aðeins dagsetning ef tími er óþekktur */
function startsAt(m: Match): string {
  const s = String(m.start || '');
  return m.timeKnown === false ? s.slice(0, 10) : s.slice(0, 16).replace('T', ' ') + ':00';
}

/** „3-1“ → „3:1“; tómt ef úrslit vantar */
export function scoreText(r: string | null | undefined): string {
  const m = /^(\d+)\s*[-:]\s*(\d+)$/.exec(String(r ?? '').trim());
  return m ? `${m[1]}:${m[2]}` : '';
}

export type SyncResult = { added: number; updated: number; removed: number; total: number; results: number };

/** Uppfærir leiki í gagnagrunninum. Leikir sem eru horfnir úr dagskránni (og eru ekki liðnir) eru fjarlægðir.
 *  Leik sem hefur verið settur í drög í vefumsjón er haldið í drögum. */
export async function syncGames(env: Env): Promise<SyncResult> {
  const db = env.DB;
  const club = (await getSetting(db, 'games_club', 'hamar')).trim() || 'hamar';
  try {
    const matches = await fetchMatches(env, club);
    const clubs = await all<{ id: number; sports: string }>(db, 'SELECT id, sports FROM clubs');
    const clubFor = (sport: string) => clubs.find((c) => c.sports.split(/\s*,\s*/).includes(sport))?.id ?? null;
    type Existing = { id: number; game_id: string; title: string; starts_at: string; location: string; sport: string; age_groups: string; organizer: string; url: string; club_id: number | null; result: string };
    const rows = await all<Existing>(db, "SELECT id, game_id, title, starts_at, location, sport, age_groups, organizer, url, club_id, result FROM events WHERE game_id IS NOT NULL AND game_id NOT LIKE 'abler:%'");
    const existing = new Map(rows.map((r) => [r.game_id, r.id]));
    const current = new Map(rows.map((r) => [r.game_id, [r.title, r.starts_at, r.location, r.sport, r.age_groups, r.organizer, r.url, r.club_id, r.result]]));
    const stmts: D1PreparedStatement[] = [];
    let added = 0, updated = 0;
    for (const m of matches) {
      if (!m.id || !m.start || !m.home || !m.away) continue;
      const sport = GAME_SPORTS[m.sport] ?? '';
      const id = existing.get(m.id);
      // Úrslit sem hafa einu sinni borist eru ekki þurrkuð út þótt sambandið birti þau ekki lengur
      const result = scoreText(m.result) || String(current.get(m.id)?.[8] ?? '');
      const vals = [`${m.home} – ${m.away}`, startsAt(m), m.venue ?? '', sport, m.competition ?? '', m.federation ?? '', m.url ?? '', clubFor(sport), result];
      if (id) {
        // Aðeins uppfært ef eitthvað breyttist (t.d. leiktími eða völlur); synced_at sýnir hvenær það gerðist síðast
        const was = current.get(m.id) ?? [];
        if (vals.every((v, i) => String(v ?? '') === String(was[i] ?? ''))) continue;
        stmts.push(db.prepare(`UPDATE events SET title = ?, starts_at = ?, location = ?, sport = ?, age_groups = ?, organizer = ?, url = ?, club_id = ?, result = ?,
          updated_at = datetime('now'), synced_at = datetime('now') WHERE id = ?`).bind(...vals, id));
        updated++;
      } else {
        stmts.push(db.prepare(`INSERT INTO events (title, starts_at, location, sport, age_groups, organizer, url, club_id, result, kind, status, game_id, synced_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'mot', 'published', ?, datetime('now'))`).bind(...vals, m.id));
        added++;
      }
    }
    // Leikir sem eru ekki lengur í dagskránni. Ekkert er fjarlægt ef dagskráin er tóm (t.d. bilun hjá sambandi).
    let removed = 0;
    if (matches.length) {
      const ids = new Set(matches.map((m) => m.id));
      const today = new Date().toISOString().slice(0, 10);
      for (const r of rows) {
        // Liðnir leikir eru ekki fjarlægðir (og ekki taldir með) þótt sambandið hætti að birta þá
        if (ids.has(r.game_id) || r.starts_at.slice(0, 10) < today) continue;
        stmts.push(db.prepare('DELETE FROM events WHERE id = ?').bind(r.id));
        removed++;
      }
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    const results = await syncResults(db);
    // Leikur úr Abler sem sambandið hefur nú birt líka: sambandsleikurinn gildir
    await dropAblerDuplicates(db);
    await setSetting(db, 'games_synced_at', new Date().toISOString());
    await setSetting(db, 'games_error', '');
    return { added, updated, removed, total: matches.length, results };
  } catch (e) {
    await setSetting(db, 'games_error', e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** Úrslit leikja á úrslitasíðuna: ein færsla á hvern leik með úrslitum (tengd leiknum). Færsla sem er sett í drög
 *  í vefumsjón helst í drögum; stigin eru uppfærð ef sambandið leiðréttir úrslit. Skilar fjölda nýrra færslna. */
export async function syncResults(db: D1Database): Promise<number> {
  const games = "e.game_id IS NOT NULL AND e.game_id NOT LIKE 'abler:%' AND e.result <> ''";
  const [ins] = await db.batch([
    db.prepare(`INSERT INTO results (title, date, sport, event_id, score, game_id, status)
      SELECT e.title, substr(e.starts_at, 1, 10), e.sport, e.id, e.result, e.game_id, 'published' FROM events e
      WHERE ${games} AND NOT EXISTS (SELECT 1 FROM results r WHERE r.game_id = e.game_id)`),
    db.prepare(`UPDATE results SET score = (SELECT e.result FROM events e WHERE e.game_id = results.game_id), updated_at = datetime('now')
      WHERE game_id IS NOT NULL AND EXISTS (SELECT 1 FROM events e WHERE e.game_id = results.game_id AND ${games} AND e.result <> results.score)`),
  ]);
  return ins.meta.changes ?? 0;
}

/** Keyrt úr cron (á mínútu fresti): uppfærir leiki á 15 mínútna fresti ef kveikt er á því */
export async function scheduledGames(env: Env, when: number) {
  if (new Date(when).getUTCMinutes() % 15 !== 0) return;
  if (!(await featureFlags(env.DB)).leikir || (await getSetting(env.DB, 'games_enabled', '1')) !== '1') return;
  try { await syncGames(env); } catch (e) { console.error('Leikir', e); }
}
