// Abler í vefumsjón: staða tengingar, deildir í Abler tengdar deildum Hamars, og yfirlit yfir það sem er sótt
// (námskeið með verði og lausum plássum, næstu æfingar, leikir og viðburðir). Á vefnum birtast námskeið og næstu æfingar
// á síðum tengdra deilda (og tengdra síðna, t.d. Fjölgreinar) þegar kveikt er á tengingunni (sjá clubAbler í src/abler.ts).
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { featureFlags } from '../features';
import { type AppEnv, all, one, run, dateLong, fmtNum, getSetting, logRevision } from '../lib';
import { ABLER_BASE, type AblerService, ablerDivisionsOf, ablerGroupNames, groupEnded, activeGroupIds, ablerReady, ablerSnapshot, syncAbler } from '../abler';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;

const TYPE_LABEL: Record<string, string> = { TRAINING: 'Æfing', MATCH: 'Leikur', GENERAL: 'Viðburður' };
const STATUS_LABEL: Record<string, string> = { OPEN: 'Opin', CLOSED: 'Lokuð', CANCELED: 'Fellur niður' };
const DAYS = ['sun.', 'mán.', 'þri.', 'mið.', 'fim.', 'fös.', 'lau.'];
const MON = ['jan.', 'feb.', 'mar.', 'apr.', 'maí', 'jún.', 'júl.', 'ág.', 'sep.', 'okt.', 'nóv.', 'des.'];
/** Íslenskur tími (UTC allt árið) óháð því hvaða tungumál keyrsluumhverfið styður */
const when = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()}. ${MON[d.getUTCMonth()]} kl. ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
const ages = (a: number | null, b: number | null) => a == null && b == null ? '' : (a ?? 0) > 1900 || (b ?? 0) > 1900 ? `Fædd ${[a, b].filter((x) => x != null).join('–')}` : a != null && b != null ? (a === b ? `${a} ára` : `${a}–${b} ára`) : a != null ? `${a} ára og eldri` : `Allt að ${b} ára`;
const spots = (o: AblerService['options'][number]) => o.capacity == null || o.capacity < 0 ? '' : o.reserved == null ? `${o.capacity} pláss` : Math.max(0, o.capacity - o.reserved) === 0 ? (o.waitingList ? 'Fullt, biðlisti' : 'Fullt') : `${o.capacity - o.reserved} laus af ${o.capacity}`;
const price = (p: number | null) => (p == null ? '' : p === 0 ? 'Frítt' : `${fmtNum(p)} kr.`);

/** Hópur úr Abler í töflunni „Hópar á vefnum“ */
export type AblerGroupRow = { id: number; name: string; division: string; period: string; ended: boolean; coaches: string; webName: string; hidden: boolean };

/** Hópar í tilteknum Abler-deildum (eða öllum tengdum deildum ef divisionIds er null), með heiti á vefnum */
export async function ablerGroupRows(db: D1Database, divisionIds: number[] | null): Promise<AblerGroupRow[]> {
  const snap = await ablerSnapshot(db);
  let ids: Set<number>;
  if (divisionIds) ids = new Set(divisionIds);
  else {
    const rows = await all<{ abler_division_id: number | null; abler_extra_divisions: string }>(db,
      'SELECT abler_division_id, abler_extra_divisions FROM clubs WHERE abler_division_id IS NOT NULL UNION ALL SELECT abler_division_id, abler_extra_divisions FROM pages WHERE abler_division_id IS NOT NULL');
    ids = new Set(rows.flatMap(ablerDivisionsOf));
  }
  const names = await ablerGroupNames(db);
  const divName = new Map(snap.divisions.map((d) => [d.id, d.name]));
  const nowIso = new Date().toISOString();
  const active = activeGroupIds(snap, nowIso);
  return snap.groups.filter((g) => ids.has(g.divisionId))
    .sort((a, b) => (divName.get(a.divisionId) ?? '').localeCompare(divName.get(b.divisionId) ?? '', 'is') || a.name.localeCompare(b.name, 'is', { numeric: true }))
    .map((g) => {
      const ended = groupEnded(g, nowIso, active);
      return {
        id: g.id, name: g.name, division: divName.get(g.divisionId) ?? '', ended,
        period: [g.periodStart && dateLong(g.periodStart), g.periodEnd && dateLong(g.periodEnd)].filter(Boolean).join(' – ') + (ended ? ' · tímabili lokið' : ''),
        coaches: [...new Set(snap.coaches.filter((co) => co.groupId === g.id).map((co) => co.name))].join(', '),
        webName: names.get(g.id)?.name ?? '', hidden: !!names.get(g.id)?.hidden,
      };
    });
}

/** Tafla til að gefa hópum úr Abler heiti á vefnum og fela þá; notuð af master (allar deildir) og á síðu hverrar deildar */
export const AblerGroupsPanel = ({ rows, action, showDivision }: { rows: AblerGroupRow[]; action: string; showDivision?: boolean }) => (
  <section class="panel" id="hopar">
    <h2>Hópar á vefnum</h2>
    <p class="muted small">Hér má gefa hópum úr Abler heiti sem birtist á vefnum (við æfingar og á Þjálfarasíðu) og fela hópa sem eiga ekki að sjást, t.d. gömul námskeið. Engu er breytt í Abler. Snið heita: flokkur, kyn og aldur í sviga, t.d. „7.–8. flokkur drengja (10–11 ára)“ eða „Meistaraflokkur kvenna“; hópar sem eru ekki flokkar halda heiti sínu með aldri, t.d. „Krílakarfa (5–7 ára)“. Ekki ár eða önn í heiti. Tómt heiti þýðir að heitið úr Abler er notað. Hópar sem tímabilinu er lokið hjá eru faldir sjálfkrafa á Þjálfarasíðu.</p>
    <form method="post" action={action}>
      <div class="tbl-scroll"><table class="tbl abler-groups">
        <thead><tr><th>Hópur í Abler</th>{showDivision && <th>Deild í Abler</th>}<th>Þjálfarar</th><th>Heiti á vefnum</th><th>Fela</th></tr></thead>
        <tbody>{rows.map((g) => (
          <tr class={g.ended ? 'muted' : ''}>
            <td><strong>{g.name}</strong>{g.period && <div class="muted small">{g.period}</div>}</td>
            {showDivision && <td>{g.division}</td>}
            <td>{g.coaches}</td>
            <td><div class="field"><input type="text" name={`name_${g.id}`} value={g.webName} placeholder={g.name} maxlength={80} aria-label={`Heiti á vefnum fyrir ${g.name}`} /></div></td>
            <td><label class="check"><input type="checkbox" name={`hide_${g.id}`} checked={g.hidden} aria-label={`Fela ${g.name}`} /></label></td>
          </tr>
        ))}</tbody>
      </table></div>
      <div class="form-actions"><button class="btn">Vista heiti hópa</button></div>
    </form>
  </section>
);

/** Vistar heiti og felingu hópa úr formi; aðeins hópar í `allowed` (hópar deildarinnar) ef það er gefið */
async function saveGroupNames(db: D1Database, f: FormData, allowed: Set<number> | null) {
  const ids = new Set<number>();
  for (const k of f.keys()) { const m = k.match(/^(?:name|hide)_(\d+)$/); if (m && (!allowed || allowed.has(Number(m[1])))) ids.add(Number(m[1])); }
  const stmts: D1PreparedStatement[] = [];
  const saved: Record<string, { name: string; hidden: boolean }> = {};
  for (const id of ids) {
    const name = String(f.get(`name_${id}`) ?? '').trim().slice(0, 80);
    const hidden = f.has(`hide_${id}`);
    if (name || hidden) {
      stmts.push(db.prepare('INSERT INTO abler_group_names (group_id, name, hidden) VALUES (?, ?, ?) ON CONFLICT(group_id) DO UPDATE SET name = excluded.name, hidden = excluded.hidden').bind(id, name, hidden ? 1 : 0));
      saved[id] = { name, hidden };
    } else stmts.push(db.prepare('DELETE FROM abler_group_names WHERE group_id = ?').bind(id));
  }
  if (stmts.length) await db.batch(stmts);
  return saved;
}

export function registerAbler(app: Hono<AppEnv>, page: PageFn) {
  app.get('/abler', async (c) => {
    if (c.get('user')!.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const db = c.env.DB;
    const off = !(await featureFlags(db)).abler;
    const ready = ablerReady(c.env);
    const snap = await ablerSnapshot(db);
    const synced = await getSetting(db, 'abler_synced_at');
    const error = await getSetting(db, 'abler_error');
    const clubs = await all<{ id: number; name: string; abler_division_id: number | null; abler_extra_divisions: string; practices_abler: number }>(db, 'SELECT id, name, abler_division_id, abler_extra_divisions, practices_abler FROM clubs ORDER BY name');
    // Venjulegar síður sem má líka tengja (efstu tvö stig, ekki einingasíður), og síður sem eru þegar tengdar
    const pages = await all<{ id: number; title: string; path: string; abler_division_id: number | null; abler_extra_divisions: string }>(db,
      "SELECT id, title, path, abler_division_id, abler_extra_divisions FROM pages WHERE (status = 'published' AND coalesce(module, '') = '' AND path NOT LIKE '%/%/%') OR abler_division_id IS NOT NULL ORDER BY title COLLATE NOCASE");
    const divName = new Map(snap.divisions.map((d) => [d.id, d.name]));
    const groupName = new Map(snap.groups.map((g) => [g.id, g.name]));
    const upcoming = snap.events.filter((e) => e.end >= new Date().toISOString()).slice(0, 40);
    const msg = c.req.query('m');
    // Hópar í Abler-deildum sem eru tengdar vefnum: heiti á vefnum og faldir hópar
    const groupRows = await ablerGroupRows(db, null);
    return page(c, 'Abler', 'abler', (
      <>
        <h1>Abler</h1>
        {off && <div class="flash warn" role="status">Slökkt er á tengingunni við Abler fyrir félagið. Aðeins master sér þessa síðu; gögn eru ekki sótt sjálfkrafa, en „Sækja gögn núna“ virkar. Kveikt er á henni á <a href="/stjorn/master">master-síðunni</a>.</div>}
        <p class="lead">Opinberar upplýsingar úr Abler: deildir, hópar, námskeið með verði og lausum plássum, æfingar, leikir og viðburðir, auk þjálfara hópa. Gögnin eru sótt á klukkutíma fresti. Af þjálfurum er aðeins nafn og hópur geymt; sími, netfang og mynd eru aldrei vistuð. Engar upplýsingar um iðkendur, áskriftir, greiðslur eða mætingar eru sóttar. Þjálfarar birtast á Þjálfarasíðu tengdrar deildar og við æfingar næstu 7 daga. Þegar kveikt er á tengingunni birtast námskeið sem eru í gangi eða opin fyrir skráningu, og æfingar næstu 7 daga, á síðum deilda sem eru tengdar hér að neðan. Leikir, mót og viðburðir úr Abler sem sérsamböndin (KKÍ, KSÍ o.fl.) birta ekki bætast við „Leikir og viðburðir“ (mót sem er skráð á marga hópa birtist einu sinni). Leikur sem sérsamband birtir líka (sama grein, sami tími innan klukkustundar og sami mótherji) birtist aðeins einu sinni, með upplýsingum sérsambandsins.</p>
        {msg && <div class={msg.startsWith('Villa') ? 'flash err' : 'flash ok'} role="status">{msg}</div>}
        <section class="panel">
          <h2>Tenging</h2>
          <dl class="abler-status">
            <dt>Lykill</dt><dd>{ready ? <span class="pill published">Settur</span> : <span class="pill pending">Vantar</span>}</dd>
            <dt>Slóð</dt><dd>{c.env.ABLER_API_BASE || ABLER_BASE}</dd>
            <dt>Síðast sótt</dt><dd>{synced ? dateLong(synced) + ' kl. ' + synced.slice(11, 16) : 'Aldrei'}</dd>
            {error && <><dt>Síðasta villa</dt><dd class="err-text">{error}</dd></>}
          </dl>
          {!ready && <p class="muted small">Lykillinn er settur sem leyndarmál í Cloudflare: Workers &amp; Pages → hamar-vefur → Settings → Variables and Secrets → Add → Secret, heiti <code>ABLER_API_KEY</code>. Hann á aldrei að fara í tölvupóst eða spjall.</p>}
          <form method="post" action="/stjorn/abler/saekja" class="form-actions"><button class="btn" disabled={!ready}>Sækja gögn núna</button></form>
        </section>

        {snap.divisions.length > 0 && (
          <section class="panel">
            <h2>Deildir í Abler</h2>
            <p class="muted small">Tengdu hverja deild í Abler við deild eða síðu á vefnum. Fleiri deildir í Abler mega tengjast sömu deild (t.d. Almenningsíþróttir og Heldri borgarar við Almenningsdeild); þá birtist efni þeirra allra saman. Deildarsíðan (eða síðan, t.d. Fjölgreinar eða Laugasport) námskeið og næstu æfingar úr Abler.</p>
            <form method="post" action="/stjorn/abler/deildir">
              <div class="tbl-scroll"><table class="tbl abler-divs">
                <thead><tr><th>Deild í Abler</th><th>Hópar</th><th>Námskeið</th><th>Viðburðir</th><th>Þjálfarar</th><th>Deild á vefnum</th></tr></thead>
                <tbody>{snap.divisions.map((d) => (
                  <tr>
                    <td><strong>{d.name}</strong>{d.label && <div class="muted small">{d.label}</div>}</td>
                    <td>{snap.groups.filter((g) => g.divisionId === d.id).length}</td>
                    <td>{snap.services.filter((s) => s.divisionId === d.id).length}</td>
                    <td>{snap.events.filter((e) => e.divisionId === d.id).length}</td>
                    <td>{new Set(snap.coaches.filter((co) => snap.groups.some((g) => g.id === co.groupId && g.divisionId === d.id)).map((co) => co.name)).size}</td>
                    <td><div class="field"><select name={`div_${d.id}`} aria-label={`Deild á vefnum fyrir ${d.name}`}>
                      <option value="">Ótengd</option>
                      <optgroup label="Deildir">
                        {clubs.map((cl) => <option value={String(cl.id)} selected={ablerDivisionsOf(cl).includes(d.id)}>{cl.name}</option>)}
                      </optgroup>
                      <optgroup label="Síður">
                        {pages.map((pg) => <option value={'p:' + pg.id} selected={ablerDivisionsOf(pg).includes(d.id)}>{pg.title} (/{pg.path})</option>)}
                      </optgroup>
                    </select></div></td>
                  </tr>
                ))}</tbody>
              </table></div>
              <div class="form-actions"><button class="btn">Vista tengingar</button></div>
            </form>
          </section>
        )}

        {clubs.some((cl) => cl.abler_division_id) && (
          <section class="panel">
            <h2>Æfingatafla úr Abler</h2>
            <p class="muted small">Hakaðar deildir fá æfingatöfluna sína beint úr Abler: æfingar næstu 7 daga, með breytingum og æfingum sem falla niður. Handskráðar æfingar deildarinnar eru þá ekki sýndar á vefnum (þær geymast). Sleppið haki ef æfingar deildarinnar eru ekki allar skráðar í Abler.</p>
            <form method="post" action="/stjorn/abler/aefingar">
              <div class="abler-checks">{clubs.filter((cl) => cl.abler_division_id).map((cl) => (
                <label class="check"><input type="checkbox" name="club" value={String(cl.id)} checked={!!cl.practices_abler} /> {cl.name}</label>
              ))}</div>
              <div class="form-actions"><button class="btn">Vista</button></div>
            </form>
          </section>
        )}

        {groupRows.length > 0 && <AblerGroupsPanel rows={groupRows} action="/stjorn/abler/hopar" showDivision />}

        {snap.services.length > 0 && (
          <section class="panel">
            <h2>Námskeið og æfingagjöld ({snap.services.length})</h2>
            <div class="tbl-scroll"><table class="tbl">
              <thead><tr><th>Námskeið</th><th>Deild</th><th>Aldur</th><th>Valkostir</th></tr></thead>
              <tbody>{snap.services.map((s) => (
                <tr>
                  <td><strong>{s.name}</strong>{s.locations.length > 0 && <div class="muted small">{s.locations.join(' · ')}</div>}</td>
                  <td>{divName.get(s.divisionId) ?? ''}</td>
                  <td class="nowrap">{ages(s.ageStart, s.ageEnd)}</td>
                  <td>{s.options.map((o) => (
                    <div class="abler-opt"><span>{o.name}</span> <strong class="nowrap">{price(o.price)}</strong>
                      <div class="muted small">{[spots(o), o.registrationEnd && `Skráning til ${dateLong(o.registrationEnd)}`].filter(Boolean).join(' · ')}</div></div>
                  ))}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </section>
        )}

        {snap.fetchedAt && (
          <section class="panel">
            <h2>Næstu æfingar, leikir og viðburðir</h2>
            {upcoming.length === 0 ? <p class="muted">Engir opinberir viðburðir næstu fjórar vikur.</p> : (
              <div class="tbl-scroll"><table class="tbl">
                <thead><tr><th>Hvenær</th><th>Hvað</th><th>Hópur</th><th>Staður</th><th>Staða</th></tr></thead>
                <tbody>{upcoming.map((e) => (
                  <tr>
                    <td class="nowrap">{when(e.start)}</td>
                    <td><span class="muted small">{TYPE_LABEL[e.type] ?? e.type}</span><div><strong>{e.match ? `${e.match.homeAway === 'HOME' ? e.match.teamName + ' – ' + e.match.opponent : e.match.opponent + ' – ' + e.match.teamName}` : e.name}</strong></div></td>
                    <td>{e.groupId ? groupName.get(e.groupId) ?? '' : ''}<div class="muted small">{divName.get(e.divisionId) ?? ''}</div></td>
                    <td>{e.resources.join(', ') || e.location}</td>
                    <td>{STATUS_LABEL[e.status] ?? e.status}{e.registration?.closed && <div class="muted small">Fullt</div>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        )}
      </>
    ));
  });

  app.post('/abler/saekja', async (c) => {
    if (c.get('user')!.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const r = await syncAbler(c.env);
    const m = r.ok ? `Sótt: ${r.counts!.divisions} deildir, ${r.counts!.groups} hópar, ${r.counts!.services} námskeið og ${r.counts!.events} viðburðir${r.counts!.coaches != null ? `; þjálfarar hópa: ${r.counts!.coaches}` : ''}.` : `Villa: ${r.error}`;
    return c.redirect('/stjorn/abler?m=' + encodeURIComponent(m));
  });

  app.post('/abler/hopar', async (c) => {
    const u = c.get('user')!;
    if (u.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const saved = await saveGroupNames(c.env.DB, await c.req.formData(), null);
    await logRevision(c.env.DB, 'settings', 0, u.id, 'update', { abler_group_names: saved });
    return c.redirect('/stjorn/abler?m=' + encodeURIComponent('Heiti hópa vistuð.') + '#hopar');
  });

  // Deildin sjálf (deildaraðgangur) eða starfsfólk: heiti hópa deildarinnar á síðu hennar í vefumsjón
  app.post('/deildir/:id{[0-9]+}/abler-hopar', async (c) => {
    const u = c.get('user')!;
    const clubId = Number(c.req.param('id'));
    if (u.role === 'club' ? u.club_id !== clubId : u.role !== 'admin' && u.role !== 'editor') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const club = await one<{ abler_division_id: number | null; abler_extra_divisions: string }>(c.env.DB, 'SELECT abler_division_id, abler_extra_divisions FROM clubs WHERE id = ?', clubId);
    if (!club) return c.notFound();
    const allowed = new Set((await ablerGroupRows(c.env.DB, ablerDivisionsOf(club))).map((g) => g.id));
    const saved = await saveGroupNames(c.env.DB, await c.req.formData(), allowed);
    await logRevision(c.env.DB, 'clubs', clubId, u.id, 'update', { abler_group_names: saved });
    return c.redirect(`/stjorn/deildir/${clubId}?vistad=hopar#hopar`);
  });

  app.post('/abler/aefingar', async (c) => {
    const u = c.get('user')!;
    if (u.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const ids = (await c.req.formData()).getAll('club').map(Number).filter((n) => n > 0);
    await run(c.env.DB, `UPDATE clubs SET practices_abler = CASE WHEN id IN (${ids.map(() => '?').join(',') || 'NULL'}) THEN 1 ELSE 0 END`, ...ids);
    await logRevision(c.env.DB, 'settings', 0, u.id, 'update', { practices_abler: ids });
    return c.redirect('/stjorn/abler?m=' + encodeURIComponent('Æfingatöflur vistaðar.'));
  });

  app.post('/abler/deildir', async (c) => {
    const u = c.get('user')!;
    if (u.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const f = await c.req.formData();
    const map: Record<string, string> = {};
    await run(c.env.DB, "UPDATE clubs SET abler_division_id = NULL, abler_extra_divisions = ''");
    await run(c.env.DB, "UPDATE pages SET abler_division_id = NULL, abler_extra_divisions = '' WHERE abler_division_id IS NOT NULL OR abler_extra_divisions <> ''");
    // Fleiri Abler-deildir mega tengjast sömu deild eða síðu: sú fyrsta er aðaldeildin, hinar bætast við
    const targets = new Map<string, number[]>();
    for (const [k, v] of f.entries()) {
      const m = k.match(/^div_(\d+)$/);
      if (!m || typeof v !== 'string' || !v) continue;
      targets.set(v, [...(targets.get(v) ?? []), Number(m[1])]);
      map[m[1]] = String(v);
    }
    for (const [v, [main, ...extra]] of targets) {
      const pg = v.match(/^p:(\d+)$/);
      await run(c.env.DB, `UPDATE ${pg ? 'pages' : 'clubs'} SET abler_division_id = ?, abler_extra_divisions = ? WHERE id = ?`, main, extra.join(','), Number(pg ? pg[1] : v));
    }
    await logRevision(c.env.DB, 'settings', 0, u.id, 'update', { abler_divisions: map });
    return c.redirect('/stjorn/abler?m=' + encodeURIComponent('Tengingar vistaðar.'));
  });
}
