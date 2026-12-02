// Leikir frá sérsamböndum (KSÍ, KKÍ og BLÍ) settir sjálfkrafa inn í „Leikir og viðburðir“.
// Gögnin koma úr leikjadagskránni (Worker-inn leikjadagskra í midasala-verkefninu), sem sækir
// leikjadagskrá félagsliða af vefjum sambandanna á 15 mínútna fresti. Allir leikir félagsins eru
// teknir með, líka yngri flokkar. Leikur er tengdur deild eftir íþróttagrein.
import type { Env } from './lib';
import { all, getSetting, setSetting } from './lib';
import { featureFlags } from './features';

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
  const path = `/api/leikir?felag=${encodeURIComponent(club)}&fjoldi=500`;
  const url = (env.GAMES_URL || GAMES_URL) + path;
  const res = !env.GAMES_URL && env.LEIKIR
    ? await env.LEIKIR.fetch(new Request(url))
    : await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Leikjadagskráin svaraði með villu (${res.status}).`);
  const data = await res.json<{ matches?: Match[] }>();
  return Array.isArray(data.matches) ? data.matches : [];
}

/** „2026-12-02T19:00:00Z“ → „2026-12-02 19:00:00“ (íslenskur tími er sami og UTC); aðeins dagsetning ef tími er óþekktur */
function startsAt(m: Match): string {
  const s = String(m.start || '');
  return m.timeKnown === false ? s.slice(0, 10) : s.slice(0, 16).replace('T', ' ') + ':00';
}

export type SyncResult = { added: number; updated: number; removed: number; total: number };

/** Uppfærir leiki í gagnagrunninum. Leikir sem eru horfnir úr dagskránni (og eru ekki liðnir) eru fjarlægðir.
 *  Leik sem hefur verið settur í drög í vefumsjón er haldið í drögum. */
export async function syncGames(env: Env): Promise<SyncResult> {
  const db = env.DB;
  const club = (await getSetting(db, 'games_club', 'hamar')).trim() || 'hamar';
  try {
    const matches = await fetchMatches(env, club);
    const clubs = await all<{ id: number; sports: string }>(db, 'SELECT id, sports FROM clubs');
    const clubFor = (sport: string) => clubs.find((c) => c.sports.split(/\s*,\s*/).includes(sport))?.id ?? null;
    const existing = new Map((await all<{ id: number; game_id: string }>(db, 'SELECT id, game_id FROM events WHERE game_id IS NOT NULL')).map((r) => [r.game_id, r.id]));
    const stmts: D1PreparedStatement[] = [];
    let added = 0, updated = 0;
    for (const m of matches) {
      if (!m.id || !m.start || !m.home || !m.away) continue;
      const sport = GAME_SPORTS[m.sport] ?? '';
      const vals = [`${m.home} – ${m.away}`, startsAt(m), m.venue ?? '', sport, m.competition ?? '', m.federation ?? '', m.url ?? '', clubFor(sport)];
      const id = existing.get(m.id);
      if (id) {
        stmts.push(db.prepare(`UPDATE events SET title = ?, starts_at = ?, location = ?, sport = ?, age_groups = ?, organizer = ?, url = ?, club_id = ?,
          updated_at = datetime('now') WHERE id = ?`).bind(...vals, id));
        updated++;
      } else {
        stmts.push(db.prepare(`INSERT INTO events (title, starts_at, location, sport, age_groups, organizer, url, club_id, kind, status, game_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'mot', 'published', ?)`).bind(...vals, m.id));
        added++;
      }
    }
    // Leikir sem eru ekki lengur í dagskránni. Ekkert er fjarlægt ef dagskráin er tóm (t.d. bilun hjá sambandi).
    let removed = 0;
    if (matches.length) {
      const ids = new Set(matches.map((m) => m.id));
      for (const [gameId, id] of existing) {
        if (ids.has(gameId)) continue;
        stmts.push(db.prepare("DELETE FROM events WHERE id = ? AND substr(starts_at, 1, 10) >= date('now')").bind(id));
        removed++;
      }
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    await setSetting(db, 'games_synced_at', new Date().toISOString());
    await setSetting(db, 'games_error', '');
    return { added, updated, removed, total: matches.length };
  } catch (e) {
    await setSetting(db, 'games_error', e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** Keyrt úr cron (á mínútu fresti): uppfærir leiki á 15 mínútna fresti ef kveikt er á því */
export async function scheduledGames(env: Env, when: number) {
  if (new Date(when).getUTCMinutes() % 15 !== 0) return;
  if (!(await featureFlags(env.DB)).leikir || (await getSetting(env.DB, 'games_enabled', '1')) !== '1') return;
  try { await syncGames(env); } catch (e) { console.error('Leikir', e); }
}
