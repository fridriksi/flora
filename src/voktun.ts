// Vöktun: skráir villur (beiðnir og tímasett verk) í error_log, heldur „hjartslætti“ tímasettra verka
// og sendir master tölvupóst aðeins þegar eitthvað alvarlegt gerist (mest einu sinni á klukkustund).
// Yfirlit í vefumsjón: /stjorn/vaktun og /heilsa, hvort tveggja aðeins fyrir master.
import { type Env, getSetting, setSetting, all, one } from './lib';
import { sendMail } from './mail';

export const HEARTBEAT_KEY = 'vaktun_hjartslattur';
export const NOTIFIED_KEY = 'vaktun_tilkynnt';
const SNAP_KEY = 'vaktun_stada';

/** Slóð án fyrirspurnar; löng auðkenni (innskráningar- og skráningartenglar) eru falin */
export function cleanPath(url: string) {
  let p = url;
  try { p = new URL(url).pathname; } catch { /* þegar slóð */ }
  return p.split('/').map((s) => (/^[A-Za-z0-9_-]{20,}$/.test(s) ? ':auðkenni' : s)).join('/').slice(0, 300);
}

/** Skráir villu. Má aldrei kasta villu sjálft. */
export async function logError(db: D1Database, kind: 'beidni' | 'verk', source: string, err: unknown) {
  try {
    const e = err instanceof Error ? err : new Error(String(err));
    const message = (e.message || e.name || 'Óþekkt villa').slice(0, 500);
    const detail = (e.stack ?? '').split('\n').slice(0, 8).join('\n').slice(0, 2000);
    await db.prepare(`INSERT INTO error_log (kind, source, message, detail) VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, source, message) DO UPDATE SET count = count + 1, last_at = datetime('now'), detail = excluded.detail`)
      .bind(kind, source.slice(0, 300), message, detail).run();
  } catch (x) { console.error('Vöktun: skráning villu mistókst', x); }
}

/** Keyrir tímasett verk og skráir villu ef það mistekst */
export function guarded(env: Env, name: string, p: Promise<unknown>) {
  return p.catch((e) => logError(env.DB, 'verk', name, e));
}

/** Viðtakendur tilkynninga: aðeins master (MASTER_EMAILS) */
export function alertRecipients(env: Env) {
  const list = (env.MASTER_EMAILS || '').split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  return [...new Set(list)];
}

/** Hvað telst alvarlegt (póstur sendur): */
export const SERIOUS = {
  verkRepeats: 3,     // sama villa í tímasettu verki 3 sinnum eða oftar frá síðustu athugun
  requestHits: 20,    // sama villa í beiðnum 20 sinnum eða oftar frá síðustu athugun
  distinctNew: 10,    // 10 eða fleiri mismunandi nýjar villur á klukkustund
  failedMail: 10,     // 10 eða fleiri tölvupóstar sem sendust ekki
};

type Row = { kind: string; source: string; message: string; count: number; first_at: string; last_at: string };

/** Á mínútu fresti úr scheduled(): hjartsláttur, athugun (á heila tímanum + 3 mín.) og hreinsun (kl. 03:10) */
export async function scheduledVoktun(env: Env, when: number) {
  const t = new Date(when);
  await setSetting(env.DB, HEARTBEAT_KEY, t.toISOString());
  if (t.getUTCHours() === 3 && t.getUTCMinutes() === 10) {
    await env.DB.prepare("DELETE FROM error_log WHERE last_at < datetime('now', '-90 days')").run();
  }
  if (t.getUTCMinutes() !== 3) return;
  const nowSql = t.toISOString().slice(0, 19).replace('T', ' ');
  const since = await getSetting(env.DB, NOTIFIED_KEY, '');
  if (!since) { await setSetting(env.DB, NOTIFIED_KEY, nowSql); return; }
  // Fjöldi frá síðustu athugun er metinn sem: count ef villan kom fyrst upp síðan, annars hækkunin frá síðustu athugun (geymd í snap)
  const fresh = await all<Row>(env.DB, 'SELECT kind, source, message, count, first_at, last_at FROM error_log WHERE last_at > ? ORDER BY last_at DESC LIMIT 200', since);
  const snap: Record<string, number> = JSON.parse(await getSetting(env.DB, SNAP_KEY, '{}') || '{}');
  const key = (r: Row) => `${r.kind}|${r.source}|${r.message}`;
  const delta = (r: Row) => (r.first_at > since ? r.count : r.count - (snap[key(r)] ?? Math.max(0, r.count - 1)));
  const newDistinct = fresh.filter((r) => r.first_at > since);
  const serious: string[] = [];
  for (const r of fresh) {
    const d = delta(r);
    if (r.kind === 'verk' && d >= SERIOUS.verkRepeats) serious.push(`• Tímasett verk ${r.source} mistekst ítrekað (${d} sinnum): ${r.message}`);
    if (r.kind === 'beidni' && d >= SERIOUS.requestHits) serious.push(`• Síða ${r.source} skilar villu ítrekað (${d} sinnum): ${r.message}`);
  }
  if (newDistinct.length >= SERIOUS.distinctNew) serious.push(`• ${newDistinct.length} mismunandi nýjar villur síðustu klukkustund`);
  const failedMail = (await one<{ n: number }>(env.DB,
    "SELECT count(*) AS n FROM mail_log WHERE status = 'failed' AND created_at > ?", since).catch(() => null))?.n ?? 0;
  if (failedMail >= SERIOUS.failedMail) serious.push(`• ${failedMail} tölvupóstar sendust ekki`);

  const nextSnap: Record<string, number> = {};
  for (const r of fresh) nextSnap[key(r)] = r.count;
  const save = async () => { await setSetting(env.DB, NOTIFIED_KEY, nowSql); await setSetting(env.DB, SNAP_KEY, JSON.stringify(nextSnap)); };
  if (!serious.length) { await save(); return; }
  const to = alertRecipients(env);
  if (!to.length) { await save(); return; }
  const base = (env.SITE_URL || '').replace(/\/$/, '');
  const text = `Vöktun á vef Flóru fann alvarlegt vandamál síðustu klukkustund:\n\n${serious.slice(0, 15).join('\n')}\n\nNánar: ${base}/stjorn/vaktun\n\nStakar villur eru aðeins skráðar á vöktunarsíðuna; póstur er aðeins sendur þegar eitthvað alvarlegt gerist.`;
  let sent = false;
  for (const addr of to) sent = (await sendMail(env, addr, 'Vöktun: alvarlegt vandamál á vef Flóru', text, undefined, { noTrack: true })) || sent;
  if (sent) await save();
}
