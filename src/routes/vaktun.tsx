// Vöktun í vefumsjón: staða tímasettra verka, villur og viðtakendur tilkynninga (sjá src/voktun.ts). Aðeins master.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, all, one, run, fmtNum, dateTime, getSetting } from '../lib';
import { HEARTBEAT_KEY, NOTIFIED_KEY, SERIOUS, alertRecipients } from '../voktun';
import { masterOf } from '../features';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;

const minutesSince = (iso: string) => (iso ? Math.floor((Date.now() - Date.parse(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z')) / 60000) : Infinity);

export function registerVaktun(app: Hono<AppEnv>, page: PageFn) {
  app.get('/vaktun', async (c) => {
    if (!masterOf(c)) return c.notFound();
    const db = c.env.DB;
    const beat = await getSetting(db, HEARTBEAT_KEY, '');
    const notified = await getSetting(db, NOTIFIED_KEY, '');
    const recipients = alertRecipients(c.env);
    const n24 = (await one<{ n: number }>(db, "SELECT coalesce(sum(count), 0) AS n FROM error_log WHERE last_at >= datetime('now', '-1 day')"))?.n ?? 0;
    const n7 = (await one<{ n: number }>(db, "SELECT count(*) AS n FROM error_log WHERE last_at >= datetime('now', '-7 days')"))?.n ?? 0;
    const mailFail = (await one<{ n: number }>(db, "SELECT count(*) AS n FROM mail_log WHERE status = 'failed' AND created_at >= datetime('now', '-7 days')").catch(() => null))?.n ?? 0;
    const errors = await all<{ id: number; kind: string; source: string; message: string; detail: string; count: number; first_at: string; last_at: string }>(db,
      'SELECT * FROM error_log ORDER BY last_at DESC LIMIT 100');
    const mins = minutesSince(beat);
    const beatOk = mins <= 5;
    const cleared = c.req.query('hreinsad') === '1';

    return page(c, 'Vöktun', 'vaktun', (
      <>
        <div class="title-row"><h1>Vöktun</h1></div>
        <p class="lead">Fylgist með villum á vefnum og í vefumsjón og hvort tímasett verk (útsendingar, leikjadagskrá, Abler og þýðingar) keyra. Aðeins þú sérð þessa síðu. Stakar villur eru bara skráðar hér; tölvupóstur er aðeins sendur ef eitthvað alvarlegt gerist, í mesta lagi einu sinni á klukkustund.</p>
        {cleared && <p class="flash ok">Villuskráin var hreinsuð.</p>}

        <h2>Staðan</h2>
        <table class="tbl vaktun-stada" data-no-sort data-no-cards>
          <tbody>
            <tr><th scope="row">Tímasett verk</th><td><span class={`pill ${beatOk ? 'published' : 'rejected'}`}>{beatOk ? 'Keyra' : 'Keyra ekki'}</span> {beat ? `Síðast ${dateTime(beat)}` : 'Hafa ekki keyrt enn'}</td></tr>
            <tr><th scope="row">Villur síðasta sólarhring</th><td>{n24 ? <span class="pill rejected">{fmtNum(n24)}</span> : <span class="pill published">Engar</span>}</td></tr>
            <tr><th scope="row">Mismunandi villur síðustu 7 daga</th><td>{fmtNum(n7)}</td></tr>
            <tr><th scope="row">Tölvupóstar sem sendust ekki (7 dagar)</th><td>{mailFail ? <span class="pill rejected">{fmtNum(mailFail)}</span> : 'Engir'}</td></tr>
            <tr><th scope="row">Síðast athugað hvort eitthvað alvarlegt hafi gerst</th><td>{notified ? dateTime(notified) : 'Aldrei'}</td></tr>
          </tbody>
        </table>

        <h2>Hvenær er póstur sendur?</h2>
        <p>Á klukkustundar fresti er athugað hvort eitthvað af þessu hafi gerst frá síðustu athugun. Þá fær <strong>{recipients.length ? recipients.join(', ') : 'enginn (MASTER_EMAILS er tómt)'}</strong> tölvupóst:</p>
        <ul>
          <li>Sama villa í tímasettu verki {SERIOUS.verkRepeats} sinnum eða oftar (t.d. útsendingar eða Abler hætta að virka).</li>
          <li>Sama villa á síðu {SERIOUS.requestHits} sinnum eða oftar.</li>
          <li>{SERIOUS.distinctNew} eða fleiri mismunandi nýjar villur.</li>
          <li>{SERIOUS.failedMail} eða fleiri tölvupóstar sem sendust ekki.</li>
        </ul>

        <h2>Villur</h2>
        {errors.length === 0 ? <p class="muted">Engar villur skráðar.</p> : (
          <>
            <table class="tbl vaktun-villur" data-no-sort>
              <thead><tr><th>Síðast</th><th>Hvar</th><th>Villa</th><th>Fjöldi</th></tr></thead>
              <tbody>{errors.map((e) => (
                <tr>
                  <td>{dateTime(e.last_at)}</td>
                  <td>{e.kind === 'verk' ? 'Tímasett verk: ' : ''}{e.source}</td>
                  <td>{e.message}{e.detail && <details><summary>Nánar</summary><pre>{e.detail}</pre></details>}</td>
                  <td>{fmtNum(e.count)}{e.count > 1 && <small class="muted"> frá {dateTime(e.first_at)}</small>}</td>
                </tr>
              ))}</tbody>
            </table>
            <form method="post" action="/stjorn/vaktun/hreinsa" data-confirm="Hreinsa allar skráðar villur? Það breytir engu á vefnum sjálfum.">
              <div class="form-actions"><button class="btn ghost danger">Hreinsa villuskrá</button></div>
            </form>
          </>
        )}

        <h2>Utanaðkomandi vöktun</h2>
        <p>Vefurinn getur ekki sjálfur látið vita ef hann liggur alveg niðri. <a href="/heilsa">/heilsa</a> sýnir hvort vefurinn og gagnagrunnurinn svara, en aðeins þér; öðrum svarar hún „fannst ekki“. Utanaðkomandi þjónusta eins og UptimeRobot getur því aðeins fylgst með forsíðunni.</p>
      </>
    ));
  });

  app.post('/vaktun/hreinsa', async (c) => {
    if (!masterOf(c)) return c.notFound();
    await run(c.env.DB, 'DELETE FROM error_log');
    return c.redirect('/stjorn/vaktun?hreinsad=1');
  });
}
