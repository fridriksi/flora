// Aðgerðaskrá: allar skráðar aðgerðir í vefumsjón (úr töflunni revisions), með síum og síðuskiptingu.
// Yfirlitið sýnir aðeins 12 nýjustu; hér er allt. Aðeins stjórnendur.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, all, one, fmtNum, dateTime } from '../lib';
import { contentTypes } from '../content-types';
import { Icon } from '../views/icons';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;

const PER = 50;

/** Heiti töflu sem flokkur í skránni */
const EXTRA_LABELS: Record<string, string> = {
  pages: 'Síður', users: 'Notendur', settings: 'Stillingar', plans: 'Skipulag æfinga', assemblies: 'Aðalfundir',
};
export function entityLabel(entity: string) {
  return contentTypes.find((t) => t.table === entity)?.label ?? EXTRA_LABELS[entity] ?? entity;
}

export const ACTION_LABELS: Record<string, string> = {
  create: 'Stofnaði', update: 'Breytti', delete: 'Eyddi', approve: 'Samþykkti', reject: 'Hafnaði',
  restore: 'Endurheimti', submit: 'Sendi inn', login: 'Skráði sig inn',
};
const actionLabel = (a: string) => ACTION_LABELS[a] ?? a;

const NAME_COL: Record<string, string> = {
  news: 'title', pages: 'title', events: 'title', albums: 'title', results: 'title', practices: 'group_name',
  users: "coalesce(nullif(name, ''), email)",
};
const SAFE_TABLE = /^[a-z_]+$/;

type Row = { id: number; entity: string; entity_id: number; action: string; created_at: string; who: string | null; data: string };

export function registerAdgerdir(app: Hono<AppEnv>, page: PageFn) {
  app.get('/adgerdir', async (c) => {
    const u = c.get('user')!;
    if (u.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const db = c.env.DB;
    const q = (c.req.query('q') ?? '').trim();
    const who = c.req.query('hver') ?? '';
    const ent = c.req.query('tegund') ?? '';
    const act = c.req.query('adgerd') ?? '';
    const from = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('fra') ?? '') ? c.req.query('fra')! : '';
    const to = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('til') ?? '') ? c.req.query('til')! : '';
    const pageNo = Math.max(1, Number(c.req.query('s')) || 1);

    const where: string[] = [];
    const params: unknown[] = [];
    if (who === 'kerfi') where.push('r.user_id IS NULL');
    else if (/^\d+$/.test(who)) { where.push('r.user_id = ?'); params.push(Number(who)); }
    if (ent) { where.push('r.entity = ?'); params.push(ent); }
    if (act) { where.push('r.action = ?'); params.push(act); }
    if (from) { where.push('r.created_at >= ?'); params.push(from); }
    if (to) { where.push("r.created_at < date(?, '+1 day')"); params.push(to); }
    if (q) { where.push('r.data LIKE ?'); params.push(`%${q.replace(/[%_]/g, '')}%`); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';

    const total = (await one<{ n: number }>(db, `SELECT count(*) AS n FROM revisions r ${w}`, ...params))?.n ?? 0;
    const rows = await all<Row>(db,
      `SELECT r.id, r.entity, r.entity_id, r.action, r.created_at, coalesce(nullif(u.name, ''), u.email) AS who, r.data
       FROM revisions r LEFT JOIN users u ON u.id = r.user_id ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
      ...params, PER, (pageNo - 1) * PER);
    const pages = Math.max(1, Math.ceil(total / PER));

    // Valkostir í síum: aðeins það sem kemur fyrir í skránni
    const people = await all<{ id: number; n: string }>(db,
      "SELECT DISTINCT u.id, coalesce(nullif(u.name, ''), u.email) AS n FROM revisions r JOIN users u ON u.id = r.user_id ORDER BY n");
    const entities = (await all<{ entity: string }>(db, 'SELECT DISTINCT entity FROM revisions')).map((r) => r.entity)
      .sort((a, b) => entityLabel(a).localeCompare(entityLabel(b), 'is'));
    const actions = (await all<{ action: string }>(db, 'SELECT DISTINCT action FROM revisions')).map((r) => r.action);

    // Heiti og hvort atriðið er enn til, í einni fyrirspurn á hverja töflu
    const titles = new Map<string, string>();
    const exists = new Set<string>();
    const byTable = new Map<string, Set<number>>();
    for (const r of rows) {
      if (!SAFE_TABLE.test(r.entity) || r.entity === 'settings') continue;
      if (!byTable.has(r.entity)) byTable.set(r.entity, new Set());
      byTable.get(r.entity)!.add(r.entity_id);
    }
    for (const [table, ids] of byTable) {
      const list = [...ids];
      const col = NAME_COL[table] ?? 'name';
      const found = await all<{ id: number; n: string | null }>(db,
        `SELECT id, ${col} AS n FROM ${table} WHERE id IN (${list.map(() => '?').join(',')})`, ...list)
        .catch(() => all<{ id: number; n: null }>(db, `SELECT id, NULL AS n FROM ${table} WHERE id IN (${list.map(() => '?').join(',')})`, ...list).catch(() => null));
      if (!found) { list.forEach((id) => exists.add(`${table}:${id}`)); continue; } // óþekkt tafla: ekki merkja sem eytt
      for (const f of found) { exists.add(`${table}:${f.id}`); if (f.n) titles.set(`${table}:${f.id}`, f.n); }
    }

    const qs = (over: Record<string, string>) => {
      const p = new URLSearchParams({ q, hver: who, tegund: ent, adgerd: act, fra: from, til: to, ...over });
      for (const [k, v] of [...p]) if (!v || (k === 's' && v === '1')) p.delete(k);
      const s = p.toString();
      return '/stjorn/adgerdir' + (s ? '?' + s : '');
    };

    const what = (r: Row) => {
      if (r.entity === 'settings') {
        let keys: string[] = [];
        try { keys = Object.keys(JSON.parse(r.data) ?? {}); } catch { /* tómt */ }
        const abl = keys.length > 0 && keys.every((k) => k.startsWith('abler'));
        return <>{actionLabel(r.action)} <a href={abl ? '/stjorn/abler' : '/stjorn/stillingar'}>{abl ? 'Abler-tengingu' : 'stillingum'}</a></>;
      }
      if (r.action === 'login') return <>Skráði sig inn</>;
      let title = '';
      try { const d = JSON.parse(r.data); title = d.title || d.name || d.group_name || ''; } catch { /* tómt */ }
      const key = `${r.entity}:${r.entity_id}`;
      title = titles.get(key) || title || `#${r.entity_id}`;
      const t = contentTypes.find((x) => x.table === r.entity);
      const href = r.entity === 'pages' ? `/stjorn/sidur/${r.entity_id}` : r.entity === 'users' ? `/stjorn/notendur/${r.entity_id}` : t ? `/stjorn/${t.key}/${r.entity_id}` : '';
      if (!exists.has(key)) return <>{actionLabel(r.action)} {title} <span class="muted">(eytt)</span></>;
      return <>{actionLabel(r.action)} {href ? <a href={href}>{title}</a> : title}</>;
    };

    return page(c, 'Aðgerðaskrá', 'adgerdir', (
      <>
        <p class="crumbs"><a href="/stjorn">Yfirlit</a> / Aðgerðaskrá</p>
        <div class="title-row"><h1>Aðgerðaskrá</h1></div>
        <p class="lead">Allar skráðar aðgerðir í vefumsjón: hver stofnaði, breytti, eyddi eða samþykkti efni og hvenær, og innskráningar. Eldri útgáfur efnis eru opnaðar úr breytingasögu hvers atriðis.</p>
        <form method="get" class="toolbar filter-bar">
          <div class="fb-field"><label for="ad-q">Leit</label><input id="ad-q" name="q" type="search" value={q} placeholder="Leita að heiti eða texta…" /></div>
          <div class="fb-field"><label for="ad-hver">Hver</label><select id="ad-hver" name="hver" data-autosubmit>
            <option value="">Allir</option>
            {people.map((p) => <option value={String(p.id)} selected={who === String(p.id)}>{p.n}</option>)}
            <option value="kerfi" selected={who === 'kerfi'}>Kerfið eða eyddir notendur</option>
          </select></div>
          <div class="fb-field"><label for="ad-teg">Tegund</label><select id="ad-teg" name="tegund" data-autosubmit>
            <option value="">Allt</option>
            {entities.map((e) => <option value={e} selected={ent === e}>{entityLabel(e)}</option>)}
          </select></div>
          <div class="fb-field"><label for="ad-adg">Aðgerð</label><select id="ad-adg" name="adgerd" data-autosubmit>
            <option value="">Allar</option>
            {actions.map((a) => <option value={a} selected={act === a}>{actionLabel(a)}</option>)}
          </select></div>
          <div class="fb-field"><label for="ad-fra">Frá</label><input id="ad-fra" name="fra" type="date" value={from} /></div>
          <div class="fb-field"><label for="ad-til">Til</label><input id="ad-til" name="til" type="date" value={to} /></div>
          <button class="btn">Leita</button>
        </form>
        <p class="muted">{fmtNum(total)} {total === 1 ? 'aðgerð' : 'aðgerðir'}{pages > 1 && ` · síða ${pageNo} af ${pages}`}</p>
        <table class="tbl adgerdir" data-no-sort>
          <thead><tr><th>Hvenær</th><th>Hver</th><th>Tegund</th><th>Hvað</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr><td>{dateTime(r.created_at)}</td><td>{r.who ?? (r.action === 'login' ? 'Eyddur notandi' : 'Kerfið eða eyddur notandi')}</td><td>{entityLabel(r.entity)}</td><td>{what(r)}</td></tr>
          ))}</tbody>
        </table>
        {rows.length === 0 && <p class="muted">Engar aðgerðir passa við leitina.</p>}
        {pages > 1 && (
          <nav class="pager">
            {pageNo > 1 ? <a href={qs({ s: String(pageNo - 1) })}><Icon name="chevronLeft" />Fyrri</a> : <span></span>}
            <span>Síða {pageNo} af {pages}</span>
            {pageNo < pages ? <a href={qs({ s: String(pageNo + 1) })}>Næsta<Icon name="chevronRight" /></a> : <span></span>}
          </nav>
        )}
      </>
    ));
  });
}
