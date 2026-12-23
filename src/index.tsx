import { Hono } from 'hono';
import type { AppEnv } from './lib';
import { isLiveHost, one, requestDb } from './lib';
import admin from './routes/admin';
import site, { notFound } from './routes/public';
import postur from './routes/postur';
import { processQueue } from './campaigns';
import { logError, guarded, scheduledVoktun, cleanPath } from './voktun';
import { staticFile } from './static';
import { trackView, trackNotFound } from './stats';
import { requestIsMaster } from './auth';

const app = new Hono<AppEnv>();

// Á öðrum lénum en floragardyrkjustod.is (prufulén, localhost) vísa tenglar, innskráning og póstur á lénið sem beiðnin kom á.
// Nýtt env-hlutur fyrir hverja beiðni svo sameiginlegt env breytist ekki.
app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  // Aðeins þekkt prufulén og vélin sjálf; aldrei hvaða lén sem er (tenglar í pósti mega ekki benda annað)
  if (!isLiveHost(url.hostname) && /^(localhost|127\.0\.0\.1|flora-vefur\.[\w-]+\.workers\.dev)$/i.test(url.hostname)) c.env = { ...c.env, SITE_URL: url.origin };
  await next();
});

app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'SAMEORIGIN');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  // HTTPS alltaf á raunléninu (eitt ár); ekki á localhost
  if (new URL(c.req.url).protocol === 'https:') c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // Grunnstefna sem brýtur ekkert: engin innfelling á öðrum vefjum, engin <base>- eða <object>-brögð.
  // Fyrir síður með eigin stefnu (t.d. /media/*) er hún látin standa.
  if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  // Prufulén: leitarvélar mega hvorki skrá síður né myndir
  if (!isLiveHost(new URL(c.req.url).hostname)) c.header('X-Robots-Tag', 'noindex, nofollow');
});

// Leitarstrengir á sama Unicode-formi: sumir vafrar/lyklaborð senda „ö“ sem „o“ + tvípunkt (NFD)
// eða ósýnilega stafi, og þá finnst ekkert. Vísað er á sömu slóð með hreinsuðum gildum.
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;
app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  if (c.req.method === 'GET' && url.search) {
    let changed = false;
    const params = new URLSearchParams();
    for (const [k, v] of url.searchParams) {
      const clean = v.normalize('NFC').replace(INVISIBLE, '');
      if (clean !== v) changed = true;
      params.append(k, clean);
    }
    // Slóð sem byrjar á // yrði túlkuð sem annað lén (opin áframsending): henni er breytt í eitt /
    if (changed) return c.redirect('/' + url.pathname.replace(/^\/+/, '') + '?' + params.toString(), 302);
  }
  await next();
});

// Síður sem hafa verið færðar í veftré (og gamlar slóðir sem eru skráðar sem tilvísanir) vísa á nýja slóð.
app.use('*', async (c, next) => {
  await next();
  if (c.res.status === 404 && c.req.method === 'GET') {
    const url = new URL(c.req.url);
    const path = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!path) { trackNotFound(c); return; }
    const lookup = async (p: string) => (await one<{ new_path: string }>(c.env.DB, 'SELECT new_path FROM redirects WHERE old_key = ?', 'path:' + p))?.new_path;
    const to = await lookup(path);
    if (!to) { trackNotFound(c); return; }
    // Markslóð getur endað á #kafla: fyrirspurn fer á undan honum
    const [p, hash] = to.split('#');
    const search = to.includes('?') ? '' : url.search;
    c.res = c.redirect(p + search + (hash ? '#' + hash : ''), 301);
  }
});

// Umferð: flettingar opinna síðna taldar án vafrakaka (sjá src/stats.ts)
app.use('*', async (c, next) => {
  await next();
  trackView(c);
});

app.get('/css/*', (c) => staticFile(new URL(c.req.url).pathname) ?? c.notFound());
app.get('/js/*', (c) => staticFile(new URL(c.req.url).pathname) ?? c.notFound());
app.get('/img/*', (c) => staticFile(new URL(c.req.url).pathname) ?? c.notFound());

// Fyrir utanaðkomandi vöktun (t.d. UptimeRobot): 200 ef vefurinn og gagnagrunnurinn svara
app.get('/heilsa', async (c) => {
  // Aðeins fyrir master; öðrum svarar slóðin eins og hún sé ekki til
  if (!(await requestIsMaster(c.env, c.req.raw).catch(() => false))) return notFound(c);
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  try { await c.env.DB.prepare('SELECT 1').first(); return c.text('í lagi'); }
  catch { return c.text('gagnagrunnur svarar ekki', 503); }
});
app.route('/stjorn', admin);
app.route('/', postur);
app.route('/', site);
app.notFound((c) => notFound(c));
app.onError((err, c) => {
  // Gölluð slóð (t.d. /% eða /media/%) er ekki villa í vefnum heldur ógild beiðni
  if (err instanceof URIError) return c.text('Ógild slóð', 400);
  console.error(err);
  // Vöktun: villan sést á /stjorn/vaktun og stjórnendur fá tilkynningu (sjá src/voktun.ts)
  const logged = logError(c.env.DB, 'beidni', `${c.req.method} ${cleanPath(c.req.url)}`, err);
  try { c.executionCtx.waitUntil(logged); } catch { /* utan beiðni */ }
  return c.text('Villa kom upp. Reyndu aftur eftir smá stund.', 500);
});

export default {
  // Hver beiðni fær eigin gagnagrunnstengingu svo stillingar séu lesnar einu sinni í beiðni (sjá requestDb)
  fetch: (req, env, ctx) => app.fetch(req, { ...env, DB: requestDb(env.DB) }, ctx),
  // Á mínútu fresti: sendir tímasettar útsendingar og næstu lotur úr biðröð; vöktun
  async scheduled(event: ScheduledController, env: AppEnv['Bindings'], ctx: ExecutionContext) {
    // Villur í verkunum eru skráðar í vöktun (src/voktun.ts)
    ctx.waitUntil(guarded(env, 'Útsendingar', processQueue(env)));
    ctx.waitUntil(guarded(env, 'Vöktun', scheduledVoktun(env, event.scheduledTime)));
    // Póstsaga er geymd í eitt ár (einu sinni á sólarhring, kl. 03:00 UTC)
    const t = new Date(event.scheduledTime);
    if (t.getUTCHours() === 3 && t.getUTCMinutes() === 0) ctx.waitUntil(env.DB.prepare("DELETE FROM mail_log WHERE created_at < datetime('now', '-1 year')").run().catch(() => {}));
  },
} satisfies ExportedHandler<AppEnv['Bindings']>;
