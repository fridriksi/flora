// Leit í vefumsjón (efsta stikan, Ctrl K): plöntur, fréttir, síður, viðburðir og námskeið, auglýsingar,
// myndasöfn, notendur og leiðbeiningar. Aðeins stjórnendur og ritstjórar.
// Leitin þolir íslenska stafi (sjá src/leit.ts): „korfubolti“ finnur „Körfubolti“.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, type User, all } from '../lib';
import { searchWhere } from '../leit';
import { Icon, type IconName } from '../views/icons';
import { helpIndex, fold as helpFold } from './hjalp';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;
type Hit = { id: number; t: string; sub: string | null };
type Source = { label: string; icon: IconName; table: string; title: string; fields: string[]; sub: string; order: string; href: (id: number) => string; adminOnly?: boolean };

export const isSearchUser = (u: User | undefined | null) => !!u && (u.role === 'admin' || u.role === 'editor');

const SOURCES: Source[] = [
  { label: 'Plöntur', icon: 'leaf', table: 'plants', title: 'name', fields: ['name', 'latin'], sub: 'latin', order: 'name', href: (id) => `/stjorn/plontur/${id}` },
  { label: 'Fréttir', icon: 'news', table: 'news', title: 'title', fields: ['title', 'author'], sub: 'substr(coalesce(published_at, created_at), 1, 10)', order: 'coalesce(published_at, created_at) DESC', href: (id) => `/stjorn/frettir/${id}` },
  { label: 'Síður', icon: 'layers', table: 'pages', title: 'title', fields: ['title', 'path'], sub: "'/' || path", order: 'title', href: (id) => `/stjorn/sidur/${id}` },
  { label: 'Viðburðir og námskeið', icon: 'calendar', table: 'events', title: 'title', fields: ['title', 'location'], sub: 'substr(starts_at, 1, 10)', order: 'starts_at DESC', href: (id) => `/stjorn/vidburdir/${id}` },
  { label: 'Auglýsingar', icon: 'star', table: 'sponsors', title: 'name', fields: ['name'], sub: "''", order: 'name', href: (id) => `/stjorn/auglysingar/${id}` },
  { label: 'Myndasöfn', icon: 'image', table: 'albums', title: 'title', fields: ['title'], sub: 'date', order: 'date DESC', href: (id) => `/stjorn/myndasofn/${id}` },
  { label: 'Notendur', icon: 'user', table: 'users', title: "coalesce(nullif(name, ''), email)", fields: ['name', 'email'], sub: 'email', order: 'name', href: (id) => `/stjorn/notendur/${id}`, adminOnly: true },
];
const LIMIT = 8;

export function registerVefleit(app: Hono<AppEnv>, page: PageFn) {
  app.get('/leit', async (c) => {
    const user = c.get('user');
    if (!isSearchUser(user)) return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const q = (c.req.query('q') ?? '').trim().slice(0, 80);
    const groups = q.length < 2 ? [] : (await Promise.all(SOURCES.filter((s) => !s.adminOnly || user!.role === 'admin').map(async (s) => {
      const where: string[] = [];
      const params: unknown[] = [];
      searchWhere(s.fields, q, where, params);
      const rows = await all<Hit>(c.env.DB, `SELECT id, ${s.title} AS t, ${s.sub} AS sub FROM ${s.table} WHERE ${where.join(' AND ')} ORDER BY ${s.order} LIMIT ${LIMIT + 1}`, ...params).catch(() => [] as Hit[]);
      return { s, rows };
    }))).filter((g) => g.rows.length);
    const fq = helpFold(q);
    const help = q.length < 2 ? [] : helpIndex(user!).filter((h) => fq.split(/\s+/).every((w) => h.text.includes(w))).slice(0, 5);
    const total = groups.reduce((n, g) => n + Math.min(g.rows.length, LIMIT), 0) + help.length;
    return page(c, q ? `Leit: ${q}` : 'Leit', 'leit', (
      <>
        <p class="admin-kicker">Leit</p>
        <h1>{q ? <>Niðurstöður fyrir „{q}“</> : 'Leit í vefumsjón'}</h1>
        <form class="toolbar filter-bar" method="get" action="/stjorn/leit" role="search">
          <div class="fb-field">
            <label for="leit-q">Leit</label>
            <input id="leit-q" type="search" name="q" value={q} placeholder="Planta, frétt, síða eða viðburður" autofocus={!q} />
          </div>
          <button class="btn small">Leita</button>
        </form>
        {q.length > 0 && q.length < 2 && <p class="muted">Sláðu inn að minnsta kosti tvo stafi.</p>}
        {q.length >= 2 && total === 0 && <p class="muted">Ekkert fannst. Prófaðu annað orð eða hluta úr heiti.</p>}
        {q.length >= 2 && total > 0 && <p class="muted">{total === 1 ? '1 niðurstaða' : `${total} niðurstöður`}</p>}
        <div class="search-groups">
          {groups.map(({ s, rows }) => (
            <section class="search-group">
              <h2><Icon name={s.icon} />{s.label}</h2>
              <ul>
                {rows.slice(0, LIMIT).map((r) => (
                  <li><a href={s.href(r.id)}><strong>{r.t}</strong>{r.sub ? <small>{r.sub}</small> : null}<Icon name="arrowRight" /></a></li>
                ))}
              </ul>
              {rows.length > LIMIT && <p class="muted small">Fleiri fundust. Þrengdu leitina til að sjá þær.</p>}
            </section>
          ))}
          {help.length > 0 && (
            <section class="search-group">
              <h2><Icon name="help" />Hjálp og leiðbeiningar</h2>
              <ul>{help.map((h) => <li><a href={`/stjorn/hjalp#${h.id}`}><strong>{h.title}</strong><small>{h.summary}</small><Icon name="arrowRight" /></a></li>)}</ul>
            </section>
          )}
        </div>
      </>
    ));
  });
}
