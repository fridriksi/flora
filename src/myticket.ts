// Tenging við MyTicket.is: miðasala, vefverslun, styrktaraðild og árskort félagsins.
// Tengt einu sinni úr stillingum (Tengja við MyTicket): stjórnandi félagsins á MyTicket staðfestir og
// MyTicket afhendir sameiginlegan lykil, sem er geymdur í stillingunni myticket_key.
// Með lyklinum skráir vefumsjónin starfsfólk inn í stjórnborð MyTicket (innfellt undir MyTicket í
// valmyndinni) og les stöðu miðasölu hvers leiks (sama game_id úr leikjadagskránni).
import type { Env, User } from './lib';
import { getSetting } from './lib';
import { MYTICKET_URL } from './features';

const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const mtBase = (env: Env) => (env.MYTICKET_URL || MYTICKET_URL).replace(/\/+$/, '');

async function signed(key: string, payload: Record<string, unknown>): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return body + '.' + b64u(await crypto.subtle.sign('HMAC', k, enc.encode(body)));
}

export type MtConn = { key: string; club: string };
export async function mtConnection(db: D1Database): Promise<MtConn | null> {
  const key = await getSetting(db, 'myticket_key');
  return key ? { key, club: (await getSetting(db, 'myticket_club', 'hamar')) || 'hamar' } : null;
}

/** Hver má opna MyTicket úr vefumsjóninni: stjórnendur (stjórnandi þar) og ritstjórar (miðasala, verslun, styrkir) */
export const mtRole = (u: User | null | undefined): 'admin' | 'editor' | null => (u?.role === 'admin' ? 'admin' : u?.role === 'editor' ? 'editor' : null);

/** Slóð sem skráir notandann inn í stjórnborð MyTicket (gildir í 2 mínútur, einu sinni) */
export async function mtSignIn(env: Env, conn: MtConn, user: User, section = ''): Promise<string | null> {
  const r = mtRole(user);
  if (!r) return null;
  const t = await signed(conn.key, { o: conn.club, e: user.email, n: user.name, r, x: Date.now() + 120000, j: crypto.randomUUID() });
  return `${mtBase(env)}/auth/cms?t=${encodeURIComponent(t)}${section ? '&s=' + encodeURIComponent(section) : ''}`;
}

export type MtEvent = { id: string; game_id: string | null; title: string; starts_at: string; status: string; capacity: number; sold: number; sale_from: string | null; url: string };

/** Viðburðir félagsins á MyTicket eftir game_id (null ef ekki tengt eða MyTicket svarar ekki) */
export async function mtGames(env: Env, conn: MtConn | null): Promise<Map<string, MtEvent> | null> {
  if (!conn) return null;
  try {
    const t = await signed(conn.key, { o: conn.club, x: Date.now() + 60000, r: 'read' });
    const res = await fetch(mtBase(env) + '/api/cms/events', { headers: { Authorization: 'MyTicket ' + t, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const d = await res.json<{ events?: MtEvent[] }>();
    return new Map((d.events ?? []).filter((e) => e.game_id).map((e) => [String(e.game_id), e]));
  } catch {
    return null;
  }
}

/** Staða miðasölu leiks, stutt */
export function mtStatus(e: MtEvent | undefined): { label: string; on: boolean } {
  if (!e) return { label: 'Ekki í sölu', on: false };
  if (e.status === 'hidden') return { label: 'Í undirbúningi', on: false };
  if (e.status === 'cancelled') return { label: 'Aflýst', on: false };
  return { label: `Í sölu · ${e.sold} / ${e.capacity} seldir`, on: true };
}
