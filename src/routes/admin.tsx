import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Child } from 'hono/jsx';
import {
  type AppEnv, type User, all, one, run, sanitizeHtml, uniqueSlug, slugify, logRevision, getSetting, setSetting,
  dateLong, dateTime, nowIso, plainText, fmtNum, ownPath, clientIp, rateLimited,
} from '../lib';
import {
  loadUser, requireUser, VIEW_COOKIE, resolveLoginUser, createLoginToken, consumeLoginToken, peekLoginToken, startSession, endSession, endOtherSessions, can,
  googleEnabled, googleAuthUrl, googleEmailFromCode, randomId, passwordLogin, hashPassword, verifyPassword,
} from '../auth';
import { sendMail, notifyAdmins } from '../mail';
import { scoreText, syncGames, syncResults } from '../games';
import { previewPage } from './public';
import { parsePeople } from '../people';
import { FEATURES, featureFlags, featureForPath, isMaster, masterOf, setFeature, hideGamesSql, NO_FED_GAMES } from '../features';
import { mtConnection, mtSignIn, mtRole, mtBase, mtGames, mtStatus } from '../myticket';
import { type GrantField, type GrantFieldType, GRANT_FIELD_TYPES, GRANT_CORE, DEFAULT_GRANT_FORM, grantForm } from '../grant';
import { DEFAULT_TILES, DEFAULT_HOURS, fmtKennitala, fmtBankAccount, deleteVariants } from '../lib';
import { contentTypes, getType, STATUS_LABELS, PLANT_CATEGORIES, type ContentType, type Field } from '../content-types';
import { AdminLayout, FieldInput, StatusPill } from '../views/admin';
import { Icon } from '../views/icons';
import { phoneList } from '../views/site';
import { raw } from 'hono/html';
import { asset } from '../static';
import { samskiptiRoutes } from './samskipti';
import { sjodirRoutes, GrantTabs } from './sjodir';
import { skipulagRoutes } from './skipulag';
import { registerEnska, warmAfterSave } from './enska';
import { searchWhere } from '../leit';
import { registerUmferd } from './umferd';
import { registerAdgerdir, ACTION_LABELS } from './adgerdir';
import { registerVaktun } from './vaktun';
import { registerVefleit } from './vefleit';
import { registerHjalp } from './hjalp';
import { registerAbler, ablerGroupRows, AblerGroupsPanel } from './abler';
import { registerYfirferd, yfirferdBadge } from './yfirferd';
import { ablerDivisionsOf } from '../abler';
import { AREAS, areaAllows, parseAreas } from '../access';
import { docxToHtml } from '../docx';
import { FORM_FIELD_TYPES, PAGE_TYPES, type FormField, entryCount, fieldsFromForm, formEntries, formState, getPageForm } from '../page-forms';
import { DashHead, DashSection, Spark, MonthBars, IdkendurCard, greeting, MONTHS, MONTHS_SHORT } from '../views/dash';

const app = new Hono<AppEnv>();
type Row = Record<string, unknown> & { id: number };

const MESSAGES: Record<string, string> = {
  vistad: 'Vistað.', 'nytt-lykilord': 'Nýja lykilorðið hefur verið vistað.', birt: 'Birt á vefnum.', eytt: 'Eytt.', sent: 'Sent til samþykktar. Stjórnendur fá tilkynningu.',
  samthykkt: 'Samþykkt og birt.', hafnad: 'Hafnað. Sendandi fær athugasemdina.', endurheimt: 'Eldri útgáfa endurheimt.',
  bodid: 'Notandi stofnaður og boð sent.', stofnadur: 'Notandi stofnaður. Láttu hann fá netfangið og lykilorðið til að skrá sig inn á /stjorn.', myndir: 'Myndir uppfærðar.',
  tilvisun: 'Tilvísun vistuð. Gestir sem fara á gömlu slóðina lenda nú á nýju síðunni.',
  'notanda-eytt': 'Notandanum var eytt.',
  'bodid-ekki': 'Notandinn var stofnaður en ekki tókst að senda boðspóst. Hann getur samt skráð sig inn á /stjorn með netfanginu sínu.',
};

function isStaff(u: User) { return u.role === 'admin' || u.role === 'editor'; }
// Myndasöfn og allar skrár eru ein síða í vefumsjón, með flipum (stjórnendur)
function MediaTabs({ user, on }: { user: User; on: 'myndasofn' | 'skrar' }) {
  if (!isStaff(user)) return null;
  return <nav class="subtabs"><a href="/stjorn/myndasofn" class={on === 'myndasofn' ? 'on' : undefined} aria-current={on === 'myndasofn' ? 'page' : undefined}>Myndasöfn</a><a href="/stjorn/skrar" class={on === 'skrar' ? 'on' : undefined} aria-current={on === 'skrar' ? 'page' : undefined}>Allar myndir og skjöl</a></nav>;
}

async function page(c: Context<AppEnv>, title: string, active: string, body: Child, opts: { error?: string; status?: number } = {}) {
  const user = c.get('user');
  let pending = 0;
  let applications = 0;
  if (canGrants(user) && (await featureFlags(c.env.DB)).umsoknir) {
    applications = (await one<{ n: number }>(c.env.DB, "SELECT count(*) AS n FROM applications WHERE status = 'ny'"))?.n ?? 0;
  }
  if (user?.role === 'admin') {
    const r = await one<{ n: number }>(c.env.DB, "SELECT (SELECT count(*) FROM news WHERE status = 'pending') + (SELECT count(*) FROM events WHERE status = 'pending') AS n");
    pending = r?.n ?? 0;
  }
  // Starfsmenn sjá fjölda óafgreiddra atriða; aðrir fá aðeins tengil á Athugasemdir meðan yfirferðin er í gangi (0 = enginn fjöldi)
  // Yfirferð gagna og athugasemdir um vefinn (úr Hamri/HSK) eru ekki notaðar á vef Flóru
  const yfirferd: number | null = null;
  // Sýn: aðeins raunverulegur stjórnandi fær valið
  const realUser = c.get('realUser') ?? null;
  let viewAs: { current: string; label: string; clubs: { id: number; name: string }[]; master?: boolean } | undefined;
  if (realUser || user?.role === 'admin') {
    const asAdmin = !!c.get('asAdmin');
    const current = !realUser ? '' : asAdmin ? 'admin' : 'editor';
    const label = !realUser ? '' : asAdmin ? 'stjórnandi (án master)' : 'ritstjóri';
    viewAs = { current, label, clubs: [], master: isMaster(c.env, realUser ?? user) };
  }
  const features = user ? await featureFlags(c.env.DB) : {};
  const master = masterOf(c);
  const flash = MESSAGES[c.req.query('m') || ''];
  c.header('Cache-Control', 'no-store');
  return c.html('<!doctype html>' + (
    <AdminLayout title={title} user={user} active={active} flash={flash} error={opts.error} pending={pending} applications={applications} yfirferd={yfirferd} features={features} master={master} viewAs={viewAs}>{body}</AdminLayout>
  ).toString(), (opts.status ?? 200) as 200);
}

// Innflutningur af gamla vefnum: tekur við skrám í R2. Virkar aðeins ef IMPORT_TOKEN er stillt.
app.put('/innflutningur/*', async (c) => {
  const token = c.env.IMPORT_TOKEN;
  if (!token || c.req.header('authorization') !== `Bearer ${token}`) return c.text('Óheimilt', 401);
  const key = decodeURIComponent(new URL(c.req.url).pathname.slice('/stjorn/innflutningur/'.length));
  if (!key.startsWith('old/') || key.includes('..')) return c.text('Ógildur lykill', 400);
  await c.env.MEDIA.put(key, c.req.raw.body, { httpMetadata: { contentType: c.req.header('content-type') || 'application/octet-stream' } });
  return c.text('ok');
});

app.use('*', loadUser);

// ---------- Innskráning ----------

app.get('/innskraning', async (c) => {
  if (c.get('user')) return c.redirect('/stjorn');
  const err = c.req.query('villa');
  return page(c, 'Innskráning', '', (
    <div class="login-box">
      <img src="/img/flora-takn.png" alt="" width="64" />
      <h1>Vefumsjón Flóru</h1>
      {err && <p class="flash err">{LOGIN_ERRORS[err] ?? LOGIN_ERRORS.adgangur}</p>}
      <form method="post" action="/stjorn/innskraning/lykilord">
        <label for="pw-email">Netfang</label>
        <input id="pw-email" name="email" type="email" required autocomplete="username" />
        <label for="pw">Lykilorð</label>
        <input id="pw" name="password" type="password" required autocomplete="current-password" />
        <button class="btn">Skrá inn</button>
        <a class="forgot" href="/stjorn/gleymt">Gleymdirðu lykilorðinu?</a>
      </form>
      {(googleEnabled(c.env) || c.env.DEV_LOGIN_LINKS === 'true') && <p class="or"><span>eða</span></p>}
      {googleEnabled(c.env) && <a class="btn google" href="/stjorn/google"><GoogleLogo />Skrá inn með Google</a>}
      {/* Innskráningartengill í tölvupósti er aðeins sýndur í þróun (sjálfvirk próf); á vefnum er notað lykilorð eða Google */}
      {c.env.DEV_LOGIN_LINKS === 'true' && <form method="post" action="/stjorn/innskraning">
        <label for="email">Fá innskráningartengil í tölvupósti</label>
        <input id="email" name="email" type="email" required autocomplete="email" placeholder="nafn@floragardyrkjustod.is" />
        <button class="btn">Senda innskráningartengil</button>
      </form>}
      <p class="muted small">Notaðu netfangið sem þér var boðið með.</p>
    </div>
  ));
});

// Merki Google (fjórlitt G) á innskráningarhnappnum
const GoogleLogo = () => (
  <svg class="g-logo" viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

const LOGIN_ERRORS: Record<string, string> = {
  tengill: 'Innskráningartengillinn er útrunninn eða hefur þegar verið notaður. Biddu um nýjan.',
  adgangur: 'Þetta netfang hefur ekki aðgang að vefumsjón. Hafðu samband við starfsfólk Flóru.',
  lykilord: 'Netfang eða lykilorð er rangt. Eftir 5 rangar tilraunir er innskráningu með lykilorði lokað í 15 mínútur.',
  laest: 'Of margar rangar tilraunir. Reyndu aftur eftir 15 mínútur, skráðu þig inn með Google eða veldu nýtt lykilorð með „Gleymdirðu lykilorðinu?“.',
};

app.post('/innskraning/lykilord', async (c) => {
  const form = await c.req.formData();
  // Takmörkun á IP-tölu (auk læsingar á hvern aðgang): einn aðili getur ekki prófað mörg netföng eða læst mörgum
  if (c.env.DEV_LOGIN_LINKS !== 'true' && await rateLimited(c.env.DB, `lykilord-ip:${clientIp((n) => c.req.header(n))}`, 30, 900))
    return c.redirect('/stjorn/innskraning?villa=laest');
  const r = await passwordLogin(c.env, String(form.get('email') || ''), String(form.get('password') || ''));
  // Sama svar hvort sem aðgangi er læst eða lykilorð rangt, svo ekki sjáist hvaða netföng eru skráð
  if (!r.user) return c.redirect('/stjorn/innskraning?villa=lykilord');
  await startSession(c, r.user);
  return c.redirect('/stjorn');
});

/** Takmörkun á innskráningar- og endurstillingarpóstum: 5 á netfang og 30 á IP-tölu á 15 mínútum.
 *  Svarið er það sama hvort sem póstur fór eða ekki, svo ekki sést hvaða netföng eru skráð. Í þróun er engin takmörkun. */
async function loginMailAllowed(c: Context<AppEnv>, email: string) {
  if (c.env.DEV_LOGIN_LINKS === 'true' || !email) return true;
  const ip = clientIp((n) => c.req.header(n));
  return !(await rateLimited(c.env.DB, `innskra-ip:${ip}`, 30, 900)) && !(await rateLimited(c.env.DB, `innskra:${email}`, 5, 900));
}

app.post('/innskraning', async (c) => {
  const form = await c.req.formData();
  const email = String(form.get('email') || '').trim().toLowerCase();
  const user = await loginMailAllowed(c, email) ? await resolveLoginUser(c.env, email, false) : null;
  let devLink = '';
  if (user) {
    const token = await createLoginToken(c.env, email);
    const link = `${c.env.SITE_URL}/stjorn/innskra?t=${encodeURIComponent(token)}`;
    const sent = await sendMail(c.env, email, 'Innskráning á vef Flóru',
      `Smelltu á tengilinn til að skrá þig inn í vefumsjón Flóru:\n\n${link}\n\nTengillinn gildir í 20 mínútur. Ef þú baðst ekki um þetta máttu hunsa póstinn.`, undefined, { noTrack: true });
    if (!sent && c.env.DEV_LOGIN_LINKS === 'true') devLink = link;
  }
  return page(c, 'Athugaðu tölvupóstinn', '', (
    <div class="login-box">
      <img src="/img/flora-takn.png" alt="" width="64" />
      <h1>Athugaðu tölvupóstinn</h1>
      <p>Ef <strong>{email}</strong> hefur aðgang að vefumsjón fær það innskráningartengil á næstu mínútum.</p>
      {devLink && (
        <div class="dev-box">
          <strong>Þróunarhamur:</strong> póstur er ekki stilltur, svo hér er tengillinn:
          <a href={devLink}>Skrá inn</a>
        </div>
      )}
      <p><a class="back" href="/stjorn/innskraning"><Icon name="chevronLeft" />Til baka</a></p>
    </div>
  ));
});

// ---------- Gleymt lykilorð: tengill í tölvupósti til að velja nýtt lykilorð ----------
const RESET_MINUTES = 60;

app.get('/gleymt', (c) => page(c, 'Gleymt lykilorð', '', (
  <div class="login-box">
    <img src="/img/flora-takn.png" alt="" width="64" />
    <h1>Gleymt lykilorð</h1>
    <p>Skráðu netfangið þitt og við sendum þér tengil til að velja nýtt lykilorð.</p>
    <form method="post" action="/stjorn/gleymt">
      <label for="reset-email">Netfang</label>
      <input id="reset-email" name="email" type="email" required autocomplete="email" />
      <button class="btn">Senda tengil</button>
    </form>
    <p><a class="back" href="/stjorn/innskraning"><Icon name="chevronLeft" />Til baka</a></p>
  </div>
)));

app.post('/gleymt', async (c) => {
  const email = String((await c.req.formData()).get('email') || '').trim().toLowerCase();
  const user = await loginMailAllowed(c, email) ? await resolveLoginUser(c.env, email, false) : null;
  let devLink = '';
  if (user) {
    const token = await createLoginToken(c.env, email, RESET_MINUTES);
    const link = `${c.env.SITE_URL}/stjorn/nytt-lykilord?t=${encodeURIComponent(token)}`;
    const sent = await sendMail(c.env, email, 'Nýtt lykilorð á vef Flóru',
      `Beðið var um nýtt lykilorð fyrir vefumsjón Flóru. Smelltu á tengilinn til að velja nýtt lykilorð:\n\n${link}\n\nTengillinn gildir í ${RESET_MINUTES} mínútur og aðeins einu sinni. Ef þú baðst ekki um þetta máttu hunsa póstinn; lykilorðið þitt breytist ekki.`, undefined, { noTrack: true });
    if (!sent && c.env.DEV_LOGIN_LINKS === 'true') devLink = link;
  }
  // Sama svar hvort sem netfangið er skráð eða ekki, svo ekki sé hægt að kanna hverjir hafa aðgang
  return page(c, 'Athugaðu tölvupóstinn', '', (
    <div class="login-box">
      <img src="/img/flora-takn.png" alt="" width="64" />
      <h1>Athugaðu tölvupóstinn</h1>
      <p>Ef netfangið <strong>{email}</strong> hefur aðgang að vefumsjón færðu póst með tengli til að velja nýtt lykilorð. Tengillinn gildir í {RESET_MINUTES} mínútur. Kíktu líka í ruslpóstinn.</p>
      {devLink && <div class="dev-box"><strong>Þróunarhamur:</strong> póstur er ekki stilltur, svo hér er tengillinn: <a href={devLink}>Velja nýtt lykilorð</a></div>}
      <p><a class="back" href="/stjorn/innskraning"><Icon name="chevronLeft" />Til baka</a></p>
    </div>
  ));
});

const RESET_ERRORS: Record<string, string> = {
  stutt: 'Lykilorðið þarf að vera að minnsta kosti 10 stafir.',
  'ekki-eins': 'Lykilorðin eru ekki eins.',
};

app.get('/nytt-lykilord', async (c) => {
  const token = c.req.query('t') || '';
  const email = await peekLoginToken(c.env, token);
  if (!email) return page(c, 'Tengill útrunninn', '', (
    <div class="login-box">
      <img src="/img/flora-takn.png" alt="" width="64" />
      <h1>Tengillinn virkar ekki</h1>
      <p>Tengillinn er útrunninn eða hefur þegar verið notaður.</p>
      <a class="btn" href="/stjorn/gleymt">Fá nýjan tengil</a>
    </div>
  ));
  const err = c.req.query('villa');
  return page(c, 'Nýtt lykilorð', '', (
    <div class="login-box">
      <img src="/img/flora-takn.png" alt="" width="64" />
      <h1>Nýtt lykilorð</h1>
      <p>Veldu nýtt lykilorð fyrir <strong>{email}</strong>.</p>
      {err && <p class="flash err">{RESET_ERRORS[err] ?? RESET_ERRORS.stutt}</p>}
      <form method="post" action="/stjorn/nytt-lykilord">
        <input type="hidden" name="t" value={token} />
        <input type="text" name="username" value={email} autocomplete="username" hidden readonly />
        <label for="new-pw">Nýtt lykilorð</label>
        <input id="new-pw" name="new" type="password" required minlength={10} autocomplete="new-password" />
        <label for="new-pw2">Endurtaktu lykilorðið</label>
        <input id="new-pw2" name="again" type="password" required minlength={10} autocomplete="new-password" />
        <p class="muted small">Að minnsta kosti 10 stafir.</p>
        <button class="btn">Vista og skrá inn</button>
      </form>
    </div>
  ));
});

app.post('/nytt-lykilord', async (c) => {
  const f = await c.req.formData();
  const token = String(f.get('t') || '');
  const pw = String(f.get('new') || '');
  const back = (v: string) => c.redirect(`/stjorn/nytt-lykilord?t=${encodeURIComponent(token)}&villa=${v}`);
  if (!(await peekLoginToken(c.env, token))) return c.redirect('/stjorn/nytt-lykilord?t=');
  if (pw.length < 10) return back('stutt');
  if (pw !== String(f.get('again') || '')) return back('ekki-eins');
  const email = await consumeLoginToken(c.env, token);
  const user = email ? await resolveLoginUser(c.env, email, true) : null;
  if (!user) return c.redirect('/stjorn/innskraning?villa=adgangur');
  await run(c.env.DB, 'UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', await hashPassword(pw), user.id);
  // Nýtt lykilorð lokar öllum eldri innskráningum (t.d. ef lykilorðinu var stolið)
  await run(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?', user.id);
  await startSession(c, user);
  return c.redirect('/stjorn?m=nytt-lykilord');
});

// Tengillinn í póstinum opnar síðu með hnappi; innskráningin sjálf er POST. Póstsíur (t.d. í Microsoft 365)
// opna tengla sjálfkrafa til að kanna þá, og ef GET notaði tengilinn væri hann útrunninn þegar fólk smellir.
app.get('/innskra', async (c) => {
  const t = c.req.query('t') || '';
  const email = await peekLoginToken(c.env, t);
  if (!email) return c.redirect('/stjorn/innskraning?villa=tengill');
  return page(c, 'Skrá inn', '', (
    <div class="login-box">
      <img src="/img/flora-takn.png" alt="" width="64" />
      <h1>Skrá inn í vefumsjón</h1>
      <p>Þú ert að skrá þig inn sem <strong>{email}</strong>.</p>
      <form method="post" action="/stjorn/innskra">
        <input type="hidden" name="t" value={t} />
        <button class="btn">Skrá inn</button>
      </form>
    </div>
  ));
});

app.post('/innskra', async (c) => {
  const email = await consumeLoginToken(c.env, String((await c.req.formData()).get('t') || ''));
  if (!email) return c.redirect('/stjorn/innskraning?villa=tengill');
  const user = await resolveLoginUser(c.env, email, true);
  if (!user) return c.redirect('/stjorn/innskraning?villa=adgangur');
  await startSession(c, user);
  return c.redirect('/stjorn');
});

app.get('/google', (c) => {
  if (!googleEnabled(c.env)) return c.redirect('/stjorn/innskraning');
  const state = randomId(16);
  setCookie(c, 'flora_oauth', state, { httpOnly: true, sameSite: 'Lax', path: '/stjorn', maxAge: 600, secure: c.env.SITE_URL.startsWith('https') });
  return c.redirect(googleAuthUrl(c.env, state));
});

app.get('/google/callback', async (c) => {
  const state = getCookie(c, 'flora_oauth');
  deleteCookie(c, 'flora_oauth', { path: '/stjorn' });
  if (!state || state !== c.req.query('state') || !c.req.query('code')) return c.redirect('/stjorn/innskraning?villa=adgangur');
  const g = await googleEmailFromCode(c.env, c.req.query('code')!);
  if (!g) return c.redirect('/stjorn/innskraning?villa=adgangur');
  const user = await resolveLoginUser(c.env, g.email, true);
  if (!user) return c.redirect('/stjorn/innskraning?villa=adgangur');
  if (g.name && (!user.name || user.name === g.email.split('@')[0] || /Ã|Â/.test(user.name))) await run(c.env.DB, 'UPDATE users SET name = ? WHERE id = ?', g.name, user.id);
  await startSession(c, user);
  return c.redirect('/stjorn');
});

// Bráðabirgðainnskráning fyrir eiganda á meðan póstur og Google eru ekki komin upp.
// Virkar aðeins ef leyndarmálið LOGIN_KEY er stillt; skráir inn fyrsta netfangið í ADMIN_EMAILS.
app.get('/lykill', async (c) => {
  const key = c.env.LOGIN_KEY;
  const given = c.req.query('k') || '';
  if (!key || key.length < 24 || given.length !== key.length) return c.redirect('/stjorn/innskraning');
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ given.charCodeAt(i);
  if (diff) return c.redirect('/stjorn/innskraning');
  const email = (c.env.ADMIN_EMAILS || '').split(',')[0]?.trim();
  const user = email ? await resolveLoginUser(c.env, email, true) : null;
  if (!user) return c.redirect('/stjorn/innskraning?villa=adgangur');
  await startSession(c, user);
  return c.redirect('/stjorn');
});

app.post('/utskra', async (c) => {
  await endSession(c);
  return c.redirect('/stjorn/innskraning');
});

// Allt hér fyrir neðan krefst innskráningar
// Stjórnendaborði á vefnum: site.js spyr hvaða síðu í vefumsjón á að opna fyrir þá slóð sem verið er að skoða
app.get('/stika', async (c) => {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user');
  if (!user) return c.json({ ok: false }, 401);
  const db = c.env.DB;
  let slod = c.req.query('slod') || '/';
  try { slod = decodeURIComponent(slod); } catch { /* ógild slóð */ }
  const path = slod.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/';
  let edit: { href: string; label: string; club_id?: number | null } | null = null;
  let m: RegExpMatchArray | null;
  if (path === '/') edit = { href: '/stjorn/stillingar', label: 'Breyta forsíðu' };
  else if ((m = path.match(/^\/frett\/([^/]+)$/))) {
    const r = await one<{ id: number; club_id: number | null }>(db, 'SELECT id, club_id FROM news WHERE slug = ?', m[1]);
    if (r) edit = { href: `/stjorn/frettir/${r.id}`, label: 'Breyta frétt', club_id: r.club_id };
  } else if ((m = path.match(/^\/vidburdur\/(\d+)$/))) {
    const r = await one<{ id: number; club_id: number | null }>(db, 'SELECT id, club_id FROM events WHERE id = ?', Number(m[1]));
    if (r) edit = { href: `/stjorn/vidburdir/${r.id}`, label: 'Breyta viðburði', club_id: r.club_id };
  } else if ((m = path.match(/^\/urslit\/(\d+)$/))) {
    const r = await one<{ id: number; club_id: number | null }>(db, 'SELECT id, NULL AS club_id FROM results WHERE id = ?', Number(m[1]));
    if (r) edit = { href: `/stjorn/urslit/${r.id}`, label: 'Breyta úrslitum', club_id: r.club_id };
  } else if ((m = path.match(/^\/album\/([^/]+)$/))) {
    const r = await one<{ id: number; club_id: number | null }>(db, 'SELECT id, NULL AS club_id FROM albums WHERE slug = ?', m[1]);
    if (r) edit = { href: `/stjorn/myndasofn/${r.id}`, label: 'Breyta albúmi', club_id: r.club_id };
  } else if ((m = path.match(/^\/planta\/([^/]+)$/))) {
    const r = await one<{ id: number }>(db, 'SELECT id FROM plants WHERE slug = ?', m[1]);
    if (r) edit = { href: `/stjorn/plontur/${r.id}`, label: 'Breyta plöntu' };
  } else {
    const r = await one<{ id: number }>(db, 'SELECT id FROM pages WHERE path = ?', path.replace(/^\//, ''));
    if (r) edit = { href: `/stjorn/sidur/${r.id}`, label: 'Breyta síðu' };
  }
  // Deildaraðgangur fær aðeins tengil á eigið efni
  if (edit && user.role === 'club' && (edit.club_id == null || edit.club_id !== user.club_id)) edit = null;
  if (edit && user.areas && !areaAllows(user.areas, edit.href.replace(/^\/stjorn/, ''))) edit = null;
  const allAdd = isStaff(user)
    ? [{ href: '/stjorn/plontur/nytt', label: 'Plöntu' }, { href: '/stjorn/frettir/nytt', label: 'Frétt' }, { href: '/stjorn/vidburdir/nytt', label: 'Viðburð eða námskeið' }, { href: '/stjorn/myndasofn/nytt', label: 'Albúm' }]
    : [{ href: '/stjorn/frettir/nytt', label: 'Frétt' }, { href: '/stjorn/vidburdir/nytt', label: 'Viðburð' }];
  const add = user.areas ? allAdd.filter((a) => areaAllows(user.areas!, a.href.replace(/^\/stjorn/, ''))) : allAdd;
  return c.json({ ok: true, name: (user.name || user.email).split(/\s+/)[0], edit: edit && { href: edit.href, label: edit.label }, add });
});

app.use('*', requireUser);

// Notandi með hlutverk (t.d. Ljósmyndari) sér aðeins svæði hlutverksins; yfirlitið vísar á fyrsta svæðið
app.use('*', async (c, next) => {
  const u = c.get('user');
  if (!u?.areas) return next();
  const path = new URL(c.req.url).pathname.replace(/^\/stjorn/, '') || '/';
  if (path === '/') {
    const first = AREAS.find((a) => u.areas!.includes(a.key));
    return first ? c.redirect(first.href) : page(c, 'Enginn aðgangur', 'home', <p class="lead">Hlutverkið þitt nær ekki yfir neitt svæði í vefumsjón. Hafðu samband við stjórnanda vefsins.</p>);
  }
  if (!areaAllows(u.areas, path)) return c.text('Þú hefur ekki aðgang að þessu.', 403);
  return next();
});

// Viðbætur sem er slökkt á (master-síðan) svara „ekki virkt“
app.use('*', async (c, next) => {
  const f = featureForPath(new URL(c.req.url).pathname.replace(/^\/stjorn/, ''));
  // Master getur skoðað viðbót í undirbúningi (masterPreview) þótt slökkt sé á henni
  const preview = f?.masterPreview && masterOf(c);
  if (f && !preview && !(await featureFlags(c.env.DB))[f.key]) return page(c, 'Ekki virkt', '', <><h1>Ekki virkt</h1><p>{f.label} er ekki virkt fyrir þennan vef.</p></>, { status: 404 });
  await next();
});

// ---------- Master: hvaða viðbætur eru virkar ----------

function masterOnly(c: Context<AppEnv>) {
  return masterOf(c) ? null : c.text('Þú hefur ekki aðgang að þessu.', 403);
}

app.get('/master', async (c) => {
  const deny = masterOnly(c); if (deny) return deny;
  const flags = await featureFlags(c.env.DB);
  return page(c, 'Master', 'master', (
    <>
      <h1>Master</h1>
      <p class="lead">Veldu hvaða viðbætur eru virkar á vefnum. Það sem er ekki hakað við sést hvorki í vefumsjón né á vefnum. Aðeins þú sérð þessa síðu.</p>
      <form method="post" action="/stjorn/master" class="panel">
        <table class="tbl">
          <thead><tr><th>Virkt</th><th>Viðbót</th><th>Lýsing</th></tr></thead>
          <tbody>{FEATURES.filter((f) => !f.hidden).map((f) => (
            <tr>
              <td><input type="checkbox" id={'feat_' + f.key} name={'feat_' + f.key} value="1" checked={flags[f.key]} disabled={f.soon} aria-label={f.label} /></td>
              <td><label for={'feat_' + f.key}><strong>{f.label}</strong></label>{f.soon && <> <span class="pill">Væntanlegt</span></>}{!f.default && !f.soon && <> <span class="pill draft">Aukaverkefni</span></>}</td>
              <td class="muted">{f.help}</td>
            </tr>
          ))}</tbody>
        </table>
        <div class="form-actions"><button class="btn">Vista</button></div>
      </form>
      <section class="panel">
        <h2>Hliðarverkefni</h2>
        <p><a href="/stjorn/stadlar"><strong>Staðlar</strong></a><br /><span class="muted">Litir, letur, hnappar, reitir, fellilistar, töflur og dálkar sem gilda bæði á vefnum og í vefumsjón.</span></p>
      </section>
    </>
  ));
});

app.post('/master', async (c) => {
  const deny = masterOnly(c); if (deny) return deny;
  const form = await c.req.formData();
  for (const f of FEATURES) if (!f.soon) await setFeature(c.env.DB, f.key, !!form.get('feat_' + f.key));
  await logRevision(c.env.DB, 'settings', 0, (c.get('realUser') ?? c.get('user'))!.id, 'update', Object.fromEntries(form));
  return c.redirect('/stjorn/master?m=vistad');
});

// Staðlar: lifandi sýnishorn af sameiginlegu útliti vefs og vefumsjónar (sjá STADLAR.md og public/css/stadlar.css)
app.get('/stadlar', async (c) => {
  const deny = masterOnly(c); if (deny) return deny;
  const colors: [string, string][] = [['--blue', 'Aðallitur'], ['--blue-2', 'Tengill, fókus'], ['--blue-dark', 'Hnappur, yfir'], ['--navy', 'Dökkir fletir'], ['--green', 'Áherslulína'], ['--ink', 'Meginmál'], ['--muted', 'Aukatexti'], ['--line', 'Línur'], ['--tint', 'Ljós flötur'], ['--bg', 'Bakgrunnur vefumsjónar'], ['--control-border', 'Rammi reita'], ['--ok', 'Birt'], ['--warn', 'Bíður'], ['--danger', 'Villa']];
  return page(c, 'Staðlar', 'master', (
    <>
      <p class="crumbs"><a href="/stjorn/master">Master</a> / Staðlar</p>
      <h1>Staðlar</h1>
      <p class="lead">Þetta útlit gildir bæði á vefnum og í vefumsjón. Reglurnar eru í <code>public/css/stadlar.css</code> og lýsingin í <code>STADLAR.md</code>. Breyttu litum og stærðum þar, ekki á einstökum síðum.</p>
      <section class="panel"><h2>Litir</h2>
        <ul class="std-swatches">{colors.map(([v, l]) => <li><i style={`background:var(${v})`}></i><span><strong>{l}</strong><br /><code>{v}</code></span></li>)}</ul>
      </section>
      <section class="panel"><h2>Letur</h2>
        <h1>Fyrirsögn 1 (Montserrat)</h1><h2>Fyrirsögn 2</h2><h3>Fyrirsögn 3</h3>
        <p>Meginmál í Inter. <a href="#">Tengill í texta</a> er með daufa undirstrikun. <span class="muted">Aukatexti er grár.</span></p>
        <p class="help">Hjálpartexti undir reit.</p>
        <p>Dagsetning: {dateTime('2026-11-27T13:00:00')}</p>
      </section>
      <section class="panel"><h2>Hnappar</h2>
        <div class="std-row"><button class="btn" type="button">Vista</button><button class="btn ghost" type="button">Hætta við</button><button class="btn danger" type="button">Eyða</button><button class="btn small" type="button">Lítill</button><button class="btn" type="button" disabled>Óvirkur</button></div>
      </section>
      <section class="panel"><h2>Slóð og fellivalmynd</h2>
        <p class="crumbs"><a href="/stjorn/master">Master</a> / <a href="/stjorn/stadlar">Staðlar</a> / Síðan sjálf</p>
        <details class="menu">
          <summary class="btn small ghost">Aðgerðir</summary>
          <div class="menu-items"><button type="button" class="linklike">Afrita</button><a href="/stjorn/stadlar">Opna</a><button type="button" class="linklike danger">Eyða</button></div>
        </details>
        <p class="help">Slóðin er dauf og án undirstrikunar; liðir í fellivalmynd eru dökkir og verða bláir við bendil. Notaðu <code>.crumbs</code> og <code>.menu-items</code>, ekki nýja útgáfu.</p>
      </section>
      <section class="panel"><h2>Síuröð</h2>
        <form class="toolbar filter-bar" onsubmit="return false">
          <div class="fb-field"><label for="std-q">Leit</label><input id="std-q" type="search" placeholder="T.d. 3. bekkur, minnibolti eða sund" /></div>
          <div class="fb-field"><label for="std-d">Deild</label><select id="std-d"><option>Allar deildir</option><option>Körfuknattleiksdeild</option></select></div>
          <div class="fb-field"><label for="std-y">Ár</label><select id="std-y"><option>Öll ár</option><option>2026</option></select></div>
          <button class="btn" type="button">Sía</button>
        </form>
      </section>
      <section class="panel"><h2>Form (tveir dálkar)</h2>
        <form class="form-grid" onsubmit="return false">
          <div class="field"><label for="std-a">Textareitur</label><input id="std-a" placeholder="Skráðu texta" /><span class="help">Hjálpartexti</span></div>
          <div class="field"><label for="std-b">Fellilisti</label><select id="std-b"><option>Veldu</option></select></div>
          <div class="field"><label for="std-c">Tími</label><input id="std-c" type="time" /></div>
          <div class="field"><label for="std-e">Dagsetning</label><input id="std-e" type="date" /></div>
          <div class="field wide"><label for="std-f">Textasvæði</label><textarea id="std-f"></textarea></div>
          <div class="field wide"><label><input type="checkbox" checked /> Hakreitur</label></div>
          <div class="form-actions wide"><button class="btn" type="button">Vista</button><button class="btn ghost" type="button">Hætta við</button></div>
        </form>
      </section>
      <section class="panel"><h2>Tafla og merki</h2>
        <table class="tbl"><thead><tr><th>Heiti</th><th>Dagsetning</th><th class="num">Fjöldi</th><th>Staða</th></tr></thead>
          <tbody>
            <tr><td><a href="#"><strong>Frétt sem er birt</strong></a></td><td>{dateLong('2026-11-27')}</td><td class="num">1.234</td><td><span class="pill published">Birt</span></td></tr>
            <tr><td><a href="#"><strong>Frétt í bið</strong></a></td><td>{dateLong('2026-11-26')}</td><td class="num">56</td><td><span class="pill pending">Bíður</span></td></tr>
            <tr><td><a href="#"><strong>Hafnað</strong></a></td><td>{dateLong('2026-11-25')}</td><td class="num">7</td><td><span class="pill rejected">Hafnað</span></td></tr>
          </tbody></table>
      </section>
      <section class="panel"><h2>Skilaboð</h2>
        <div class="flash ok">Vistað.</div><div class="flash err">Eitthvað fór úrskeiðis.</div>
      </section>
    </>
  ));
});

// Samskipti: fjöldapóstur (útsendingar, tengiliðir, niðurstöður)
app.route('/samskipti', samskiptiRoutes(page));

// Sjóðir: úthlutun aðalstjórnar til deilda skv. úthlutunarreglum
app.route('/sjodir', sjodirRoutes(page));

// Skipulag æfinga: hliðarverkefni, aðeins master (ekki í valmynd vefumsjónar)
app.route('/skipulag', skipulagRoutes(page));
registerUmferd(app, page);
registerAdgerdir(app, page);
registerVaktun(app, page);
registerEnska(app, page);
registerVefleit(app, page);
registerHjalp(app, page);
registerAbler(app, page);
registerYfirferd(app, page, mediaUses);

// „Sýn“: stjórnandi skoðar vefumsjónina sem ritstjóri eða deildaraðgangur tiltekins félags
app.post('/syn', async (c) => {
  const real = c.get('realUser') ?? c.get('user')!;
  if (real.role !== 'admin') return c.text('Þú hefur ekki aðgang að þessu.', 403);
  const v = String((await c.req.formData()).get('syn') ?? '');
  const club = v.match(/^club:(\d+)$/);
  if (v === 'editor' || (v === 'admin' && isMaster(c.env, real)) || (club && await one(c.env.DB, 'SELECT id FROM clubs WHERE id = ?', Number(club[1])))) {
    setCookie(c, VIEW_COOKIE, v, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 60 * 60 * 8, secure: c.env.SITE_URL.startsWith('https') });
  } else deleteCookie(c, VIEW_COOKIE, { path: '/' });
  return c.redirect('/stjorn');
});

// ---------- Yfirlit ----------

app.get('/', async (c) => {
  const user = c.get('user')!;
  const db = c.env.DB;
  if (!isStaff(user)) {
    const mine = await all<{ t: string; id: number; title: string; status: string; review_note: string; created_at: string }>(db,
      `SELECT 'frettir' AS t, id, title, status, review_note, created_at FROM news WHERE club_id = ?
       UNION ALL SELECT 'vidburdir', id, title, status, review_note, created_at FROM events WHERE club_id = ?
       ORDER BY created_at DESC LIMIT 30`, user.club_id ?? 0, user.club_id ?? 0);
    const waiting = mine.filter((r) => r.status === 'pending').length;
    return page(c, 'Yfirlit', 'home', (
      <div class="dash">
        <DashHead title={greeting(user.name)} lead={waiting ? `${waiting === 1 ? '1 innsending bíður' : `${waiting} innsendingar bíða`} samþykktar stjórnanda.` : 'Fréttir og viðburðir sem þú sendir inn birtast eftir að stjórnandi hefur samþykkt þau.'} />
        <div class="dash-body">
          <div class="dash-main">
            <DashSection n={1} title="Senda inn">
              <ul class="dash-actions">
                <li><a href="/stjorn/frettir/nytt"><Icon name="news" /><span><strong>Senda inn frétt</strong><small>Birtist eftir samþykki stjórnanda</small></span><Icon name="arrowRight" /></a></li>
                <li><a href="/stjorn/vidburdir/nytt"><Icon name="calendar" /><span><strong>Senda inn viðburð</strong><small>Viðburður eða námskeið</small></span><Icon name="arrowRight" /></a></li>
              </ul>
            </DashSection>
            <DashSection n={2} title="Innsent efni">
              {mine.length === 0 ? <p class="muted">Ekkert innsent efni enn.</p> : (
                <table class="tbl">
                  <thead><tr><th>Heiti</th><th>Sent</th><th>Staða</th><th>Athugasemd</th></tr></thead>
                  <tbody>{mine.map((r) => (
                    <tr><td><a href={`/stjorn/${r.t}/${r.id}`}>{r.title}</a></td><td>{dateLong(r.created_at)}</td><td><StatusPill status={r.status} /></td><td>{r.review_note}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </DashSection>
          </div>
        </div>
      </div>
    ));
  }
  const pending = await all<{ t: string; id: number; title: string; club: string | null; created_at: string }>(db,
    `SELECT 'frettir' AS t, n.id, n.title, cl.name AS club, n.created_at FROM news n LEFT JOIN clubs cl ON cl.id = n.club_id WHERE n.status = 'pending'
     UNION ALL SELECT 'vidburdir', e.id, e.title, cl.name, e.created_at FROM events e LEFT JOIN clubs cl ON cl.id = e.club_id WHERE e.status = 'pending'
     ORDER BY created_at`);
  const counts = await one<Record<string, number>>(db, `SELECT
    (SELECT count(*) FROM plants WHERE status = 'published') AS plants,
    (SELECT count(*) FROM plants WHERE status = 'published' AND in_stock = 'til') AS instock,
    (SELECT count(*) FROM news WHERE status = 'published') AS news,
    (SELECT count(*) FROM news WHERE status = 'published' AND published_at >= date('now', '-30 days')) AS news30,
    (SELECT count(*) FROM events WHERE status = 'published' AND starts_at >= date('now')) AS upcoming,
    (SELECT count(*) FROM ads WHERE active = 'birt' AND (active_to IS NULL OR active_to = '' OR active_to >= date('now'))) AS ads,
    (SELECT count(*) FROM pages) AS pages, (SELECT count(*) FROM photos) AS photos`);
  const newApps = canGrants(user) && (await featureFlags(db)).umsoknir ? await all<{ id: number; title: string; created_at: string }>(db, "SELECT id, title, created_at FROM applications WHERE status = 'ny' ORDER BY created_at") : [];
  const wished = await all<{ id: number; name: string; adds: number }>(db,
    `SELECT p.id, p.name, count(*) AS adds FROM wishlist_events w JOIN plants p ON p.id = w.plant_id
     WHERE w.delta > 0 AND w.created_at >= datetime('now', '-30 days') GROUP BY p.id ORDER BY adds DESC LIMIT 5`);
  const recent = await all<{ entity: string; entity_id: number; action: string; created_at: string; who: string | null; data: string }>(db,
    'SELECT r.entity, r.entity_id, r.action, r.created_at, coalesce(nullif(u.name, \'\'), u.email) AS who, r.data FROM revisions r LEFT JOIN users u ON u.id = r.user_id WHERE r.action != \'login\' ORDER BY r.id DESC LIMIT 12');
  // Heiti úr töflunni sjálfri þegar sagan geymir það ekki (t.d. breyting á deild eða notanda)
  const NAME_TABLES = new Set(['clubs', 'users', 'albums', 'events', 'news', 'pages', 'results', 'practices', 'sponsors']);
  const NAME_COL: Record<string, string> = { news: 'title', pages: 'title', events: 'title', albums: 'title', results: 'title', practices: 'group_name', users: "coalesce(nullif(name, ''), email)" };
  const recentNames = new Map<string, string>();
  for (const r of recent) {
    let has = false;
    try { const d = JSON.parse(r.data) ?? {}; has = !!(d.title || d.name); } catch { /* tómt */ }
    if (has || !NAME_TABLES.has(r.entity)) continue;
    const row = await one<{ n: string }>(db, `SELECT ${NAME_COL[r.entity] ?? 'name'} AS n FROM ${r.entity} WHERE id = ?`, r.entity_id).catch(() => null);
    if (row?.n) recentNames.set(`${r.entity}:${r.entity_id}`, row.n);
  }
  // Atriði sem hefur verið eytt fær ekki tengil (hann myndi enda á „Síða fannst ekki“)
  const KNOWN = new Set([...contentTypes.map((t) => t.table), 'pages', 'users']);
  const gone = new Set<string>();
  for (const r of recent) {
    if (!KNOWN.has(r.entity)) continue;
    const exists = await one<{ x: number }>(db, `SELECT 1 AS x FROM ${r.entity} WHERE id = ?`, r.entity_id).catch(() => ({ x: 1 }));
    if (!exists) gone.add(`${r.entity}:${r.entity_id}`);
  }
  // Umferð: gestir á dag síðustu 60 daga (tveir 30 daga gluggar til samanburðar)
  const visits = await all<{ day: string; n: number }>(db, "SELECT day, count(*) AS n FROM stats_visitors WHERE day >= date('now', '-59 days') GROUP BY day").catch(() => []);
  const vmap = new Map(visits.map((v) => [v.day, v.n]));
  const days = Array.from({ length: 60 }, (_, i) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - 59 + i); return vmap.get(d.toISOString().slice(0, 10)) ?? 0; });
  const v30 = days.slice(30).reduce((x, y) => x + y, 0), vPrev = days.slice(0, 30).reduce((x, y) => x + y, 0);
  const v7 = days.slice(53).reduce((x, y) => x + y, 0);
  // Fréttir birtar á mánuði, síðustu 12 mánuði
  const monthly = await all<{ m: string; n: number }>(db, "SELECT substr(published_at, 1, 7) AS m, count(*) AS n FROM news WHERE status = 'published' AND published_at >= date('now', 'start of month', '-11 months') GROUP BY m");
  const mmap = new Map(monthly.map((r) => [r.m, r.n]));
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 11 + i); return { label: MONTHS_SHORT[d.getUTCMonth()], name: MONTHS[d.getUTCMonth()], n: mmap.get(d.toISOString().slice(0, 7)) ?? 0 }; });
  const newsYear = months.reduce((x, m) => x + m.n, 0);
  const best = months.reduce((x, m) => (m.n > x.n ? m : x), months[0]);
  const next = await all<{ id: number; title: string; starts_at: string }>(db, `SELECT id, title, starts_at FROM events WHERE status = 'published' AND starts_at >= date('now')${await hideGamesSql(db)} ORDER BY starts_at LIMIT 4`);
  const latest = await all<{ id: number; title: string; published_at: string; author: string }>(db, "SELECT id, title, published_at, author FROM news WHERE status = 'published' ORDER BY published_at DESC LIMIT 3");
  const oldest = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso.replace(' ', 'T') + (iso.includes('Z') ? '' : 'Z'))) / 86400000));
  const tasks = (pending.length ? 1 : 0) + (newApps.length ? 1 : 0);
  const diff = v30 - vPrev;
  return page(c, 'Yfirlit', 'home', (
    <div class="dash">
      <DashHead title={greeting(user.name)} lead={tasks === 0 ? 'Ekkert bíður þín í dag.' : tasks === 1 ? '1 mál bíður þín.' : `${tasks} mál bíða þín.`} aside={(
        <a class="dash-card" href="/stjorn/umferd">
          <span class="dash-card-k">Gestir á vefnum</span>
          <strong>{fmtNum(v7)}</strong>
          <span class="dash-card-s">síðustu 7 daga</span>
          <Spark values={days.slice(30)} label={`Gestir á dag síðustu 30 daga, ${fmtNum(v30)} alls`} w={120} h={36} />
          <img src="/img/flora-takn.png" alt="" width="34" class="dash-card-logo" />
        </a>
      )} />
      <div class="dash-body">
        <div class="dash-main">
          <DashSection n={1} title="Bíður þín" link={pending.length ? undefined : { href: '/stjorn/frettir', label: 'Allar fréttir' }}>
            <ul class="dash-tasks">
              {pending.length > 0 && (
                <li>
                  <span class="dash-big">{pending.length}</span>
                  <div><strong>Innsent efni bíður samþykktar</strong><small>Elsta: {oldest(pending[0].created_at)} {oldest(pending[0].created_at) === 1 ? 'dagur' : 'dagar'}</small>
                    <ul class="dash-items">{pending.slice(0, 5).map((p) => (
                      <li><a href={`/stjorn/${p.t}/${p.id}`}>{p.title}</a> <span class="muted">· {p.t === 'frettir' ? 'Frétt' : 'Viðburður'}</span></li>
                    ))}</ul>
                    {user.role !== 'admin' && <small>Aðeins stjórnendur geta samþykkt innsent efni.</small>}
                  </div>
                  <a class="dash-open" href={`/stjorn/${pending[0].t}/${pending[0].id}`}>Opna<Icon name="arrowRight" /></a>
                </li>
              )}
              {newApps.length > 0 && (
                <li>
                  <span class="dash-big">{newApps.length}</span>
                  <div><strong>Nýjar umsóknir um styrki</strong><small>Elsta: {oldest(newApps[0].created_at)} {oldest(newApps[0].created_at) === 1 ? 'dagur' : 'dagar'}</small></div>
                  <a class="dash-open" href="/stjorn/umsoknir">Opna<Icon name="arrowRight" /></a>
                </li>
              )}
            </ul>
            <p class="dash-done"><Icon name="check" />{tasks === 0 ? 'Allt afgreitt: ekkert innsent efni eða umsóknir bíða.' : `Annað er afgreitt${pending.length ? '' : ': ekkert innsent efni bíður samþykktar'}.`}</p>
          </DashSection>

          <DashSection n={2} title="Staðan" link={{ href: '/stjorn/umferd', label: 'Umferð' }}>
            <div class="dash-stats">
              <a href="/stjorn/umferd">
                <span class="dash-k">Gestir síðustu 30 daga</span>
                <span class="dash-row"><strong>{fmtNum(v30)}</strong><Spark values={days.slice(30)} label="Gestir á dag síðustu 30 daga" /></span>
                <small>{vPrev ? <><span class={diff >= 0 ? 'up' : 'down'}>{diff >= 0 ? '+' : '−'}{fmtNum(Math.abs(diff))}</span> frá 30 dögum þar á undan</> : 'Talning hófst nýlega'}</small>
              </a>
              <a href="/stjorn/plontur">
                <span class="dash-k">Plöntur í plöntuskrá</span>
                <span class="dash-row"><strong>{fmtNum(counts?.plants ?? 0)}</strong></span>
                <small>{fmtNum(counts?.instock ?? 0)} merktar „Til núna“</small>
              </a>
              <a href="/stjorn/frettir">
                <span class="dash-k">Birtar fréttir</span>
                <span class="dash-row"><strong>{fmtNum(counts?.news ?? 0)}</strong><Spark values={months.map((m) => m.n)} label="Birtar fréttir á mánuði síðustu 12 mánuði" /></span>
                <small>{counts?.news30 ?? 0} síðustu 30 daga</small>
              </a>
            </div>
            <dl class="dash-facts">
              <div><dt>Viðburðir framundan</dt><dd><a href="/stjorn/vidburdir">{fmtNum(counts?.upcoming ?? 0)}</a></dd></div>
              <div><dt>Virkar auglýsingar</dt><dd><a href="/stjorn/auglysingar">{fmtNum(counts?.ads ?? 0)}</a></dd></div>
              <div><dt>Síður</dt><dd><a href="/stjorn/sidur">{fmtNum(counts?.pages ?? 0)}</a></dd></div>
              <div><dt>Myndir í söfnum</dt><dd><a href="/stjorn/myndasofn">{fmtNum(counts?.photos ?? 0)}</a></dd></div>
            </dl>
            <figure class="dash-chart">
              <figcaption>
                <h3>{newsYear === 0 ? 'Engar fréttir birtar síðustu 12 mánuði' : `${fmtNum(newsYear)} ${newsYear % 10 === 1 && newsYear % 100 !== 11 ? 'frétt birt' : 'fréttir birtar'} síðustu 12 mánuði, flestar í ${best.name}`}</h3>
                <p class="muted small">Birtar fréttir á mánuði</p>
              </figcaption>
              <MonthBars data={months} label="Birtar fréttir á mánuði síðustu 12 mánuði" />
            </figure>
          </DashSection>

          <DashSection n={3} title="Vinsælast á óskalistum" link={{ href: '/stjorn/oskalistar', label: 'Sjá allt' }}>
            {wished.length === 0 ? <p class="muted">Enginn hefur merkt plöntu á óskalista síðustu 30 daga.</p> : (
              <ol class="wish-top">{wished.map((w) => <li><a href={`/stjorn/plontur/${w.id}`}>{w.name}</a> <span class="muted">{w.adds} {w.adds % 10 === 1 && w.adds % 100 !== 11 ? 'merking' : 'merkingar'} síðustu 30 daga</span></li>)}</ol>
            )}
          </DashSection>

          <DashSection n={4} title="Nýlegar breytingar" link={user.role === 'admin' ? { href: '/stjorn/adgerdir', label: 'Aðgerðaskrá' } : undefined}>
            <table class="tbl dash-log">
              <thead><tr><th>Hvenær</th><th>Hver</th><th>Hvað</th></tr></thead>
              <tbody>{recent.map((r) => {
                if (r.entity === 'settings') {
                  let keys: string[] = [];
                  try { keys = Object.keys(JSON.parse(r.data) ?? {}); } catch { /* tómt */ }
                  return <tr><td>{dateTime(r.created_at)}</td><td>{r.who ?? '—'}</td><td>{actionLabel(r.action)} <a href="/stjorn/stillingar">{keys.length ? 'stillingum' : 'stillingum'}</a></td></tr>;
                }
                const t = contentTypes.find((x) => x.table === r.entity);
                let title = '';
                try { const d = JSON.parse(r.data); title = d.title || d.name || d.group_name || ''; } catch { /* tómt */ }
                title ||= recentNames.get(`${r.entity}:${r.entity_id}`) ?? '';
                if (gone.has(`${r.entity}:${r.entity_id}`)) return <tr><td>{dateTime(r.created_at)}</td><td>{r.who ?? '—'}</td><td>{actionLabel(r.action)} {title || `#${r.entity_id}`} <span class="muted">(eytt)</span></td></tr>;
                const href = r.entity === 'pages' ? `/stjorn/sidur/${r.entity_id}` : r.entity === 'users' ? `/stjorn/notendur/${r.entity_id}` : t ? `/stjorn/${t.key}/${r.entity_id}` : '#';
                return <tr><td>{dateTime(r.created_at)}</td><td>{r.who ?? '—'}</td><td>{actionLabel(r.action)} <a href={href}>{title || `#${r.entity_id}`}</a></td></tr>;
              })}</tbody>
            </table>
          </DashSection>
        </div>

        <aside class="dash-aside">
          <section>
            <h2 class="dash-aside-h">Skrá nýtt</h2>
            <ul class="dash-quick">
              <li><a href="/stjorn/plontur/nytt"><Icon name="leaf" />Skrá plöntu</a></li>
              <li><a href="/stjorn/frettir/nytt"><Icon name="news" />Skrá frétt</a></li>
              <li><a href="/stjorn/vidburdir/nytt"><Icon name="calendar" />Skrá viðburð eða námskeið</a></li>
              <li><a href="/stjorn/auglysingar/nytt"><Icon name="star" />Skrá auglýsingu</a></li>
              <li><a href="/stjorn/myndasofn/nytt"><Icon name="image" />Skrá myndaalbúm</a></li>
              <li><a href="/stjorn/sidur/nytt"><Icon name="layers" />Skrá síðu</a></li>
              <li><a href="/stjorn/stillingar"><Icon name="clock" />Opnunartími og forsíða</a></li>
            </ul>
          </section>
          {latest.length > 0 && (
            <section>
              <h2 class="dash-aside-h">Nýjast á vefnum</h2>
              <ul class="dash-news">{latest.map((n) => (
                <li><a href={`/stjorn/frettir/${n.id}`}>{n.title}</a><small>{[n.author, dateLong(n.published_at)].filter(Boolean).join(' · ')}</small></li>
              ))}</ul>
              <a class="dash-more" href="/stjorn/frettir">Allar fréttir<Icon name="arrowRight" /></a>
            </section>
          )}
          {next.length > 0 && (
            <section>
              <h2 class="dash-aside-h">Næstu viðburðir og námskeið</h2>
              <ul class="dash-news">{next.map((e) => (
                <li><a href={`/stjorn/vidburdir/${e.id}`}>{e.title}</a><small>{dateLong(e.starts_at)}</small></li>
              ))}</ul>
              <a class="dash-more" href="/stjorn/vidburdir">Allir viðburðir<Icon name="arrowRight" /></a>
            </section>
          )}
        </aside>
      </div>
    </div>
  ));
});

function actionLabel(a: string) {
  return ACTION_LABELS[a] ?? a;
}

// ---------- Upphleðsla ----------

// SVG er ekki leyft: það getur innihaldið skriftu sem keyrir á léni vefsins þegar skráin er opnuð beint
const ALLOWED_UPLOAD = /^(image\/(jpeg|png|gif|webp)|application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.[a-z.]+|application\/vnd\.ms-(excel|powerpoint))$/;

const EXT_MIME: Record<string, string> = {
  pdf: 'application/pdf', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
};

app.post('/upload', async (c) => {
  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return c.json({ error: 'Engin skrá' }, 400);
  const mb = (n: number) => (n / 1024 / 1024).toLocaleString('is-IS', { maximumFractionDigits: 1 });
  if (file.size > 25 * 1024 * 1024) return c.json({ error: `Skráin „${file.name}“ er ${mb(file.size)} MB en hámarkið er 25 MB.` }, 400);
  // Sumar tölvur (t.d. Windows án Office) senda enga skráartegund; þá er hún ráðin af endingunni
  const ext = (file.name.match(/\.([a-zA-Z0-9]+)$/)?.[1] ?? '').toLowerCase();
  const mime = ALLOWED_UPLOAD.test(file.type) ? file.type : (EXT_MIME[ext] ?? file.type);
  if (!ALLOWED_UPLOAD.test(mime)) return c.json({ error: `Skráartegundin er ekki leyfð (${ext ? '.' + ext : 'óþekkt'}). Leyfðar eru myndir, PDF, Word, Excel og PowerPoint.` }, 400);
  const d = new Date();
  const safe = slugify(file.name.replace(/\.[^.]+$/, '')) + (file.name.match(/\.[a-zA-Z0-9]+$/)?.[0].toLowerCase() ?? '');
  const key = `uploads/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${randomId(6)}-${safe}`;
  await c.env.MEDIA.put(key, file.stream(), { httpMetadata: { contentType: mime } });
  await run(c.env.DB, 'INSERT INTO media (key, filename, content_type, size, uploaded_by) VALUES (?, ?, ?, ?, ?)', key, file.name, mime, file.size, c.get('user')!.id);
  return c.json({ location: '/media/' + key });
});

// Hvar skrá er notuð á vefnum: skrá sem er í notkun er ekki eytt svo myndir og tenglar brotni ekki
const MEDIA_USES: [string, string, string, string[]][] = [
  ['Síða', 'pages', 'title', ['body']],
  ['Planta', 'plants', 'name', ['image', 'description']],
  ['Frétt', 'news', 'title', ['body', 'image']],
  ['Viðburður', 'events', 'title', ['description', 'image', 'attachment']],
  ['Auglýsing', 'ads', 'title', ['image']],
  ['Samstarfsaðili', 'sponsors', 'name', ['logo']],
  ['Myndasafn', 'albums', 'title', ['description', 'cover']],
  ['Stilling', 'settings', 'key', ['value']],
];
async function mediaUses(db: D1Database, key: string): Promise<string[]> {
  const url = '/media/' + key;
  const out: string[] = [];
  for (const [label, table, name, cols] of MEDIA_USES) {
    const hits = await all<{ n: string }>(db, `SELECT ${name} AS n FROM ${table} WHERE ${cols.map((col) => `instr(${col}, ?) > 0`).join(' OR ')} LIMIT 3`, ...cols.map(() => url));
    for (const h of hits) out.push(`${label} „${h.n}“`);
  }
  const photos = await all<{ n: string }>(db, 'SELECT a.title AS n FROM photos p JOIN albums a ON a.id = p.album_id WHERE instr(p.src, ?) > 0 LIMIT 3', url);
  for (const h of photos) out.push(`Myndasafn „${h.n}“`);
  return out;
}

// Eyða skrám: ein eða fleiri í einu. Deildaraðgangur getur aðeins eytt eigin skrám.
app.post('/skrar/eyda', async (c) => {
  const user = c.get('user')!;
  const f = await c.req.formData();
  const keys = [...new Set((f.getAll('key').length ? f.getAll('key') : f.getAll('keys')).map(String))].slice(0, 200);
  let deleted = 0;
  const kept: string[] = [];
  for (const key of keys) {
    const m = await one<{ id: number; uploaded_by: number | null }>(c.env.DB, 'SELECT id, uploaded_by FROM media WHERE key = ?', key);
    if (!m || (!isStaff(user) && m.uploaded_by !== user.id)) continue;
    if ((await mediaUses(c.env.DB, key)).length) { kept.push(key); continue; }
    await c.env.MEDIA.delete(key);
    await deleteVariants(c.env.MEDIA, key);
    await run(c.env.DB, 'DELETE FROM media WHERE id = ?', m.id);
    deleted++;
  }
  const back = new URLSearchParams(String(f.get('back') || ''));
  back.set('eytt', String(deleted));
  back.delete('notad');
  for (const k of kept.slice(0, 10)) back.append('notad', k);
  if (kept.length > 10) back.set('fleiri', String(kept.length - 10));
  return c.redirect('/stjorn/skrar?' + back);
});

// Myndaval: JSON-listi úr myndasafninu fyrir „Velja úr safni“ í mynda- og skjalareitum
app.get('/skrar/json', async (c) => {
  const user = c.get('user')!;
  const q = (c.req.query('q') || '').trim();
  const pageNo = Math.max(1, parseInt(c.req.query('s') || '1', 10) || 1);
  const PER = 48;
  const where = ['1 = 1'];
  const params: unknown[] = [];
  searchWhere(['filename'], q, where, params);
  if (!isStaff(user)) { where.push('uploaded_by = ?'); params.push(user.id); }
  if (c.req.query('tegund') === 'myndir') where.push("content_type LIKE 'image/%'");
  const rows = await all<{ key: string; filename: string; content_type: string }>(c.env.DB,
    `SELECT key, filename, content_type FROM media WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...params, PER + 1, (pageNo - 1) * PER);
  return c.json({
    items: rows.slice(0, PER).map((r) => ({ url: '/media/' + r.key, name: r.filename, image: r.content_type.startsWith('image/') })),
    more: rows.length > PER,
  });
});

app.get('/skrar', async (c) => {
  const user = c.get('user')!;
  const q = (c.req.query('q') || '').trim();
  const kind = c.req.query('tegund') || '';
  const source = c.req.query('uppruni') || '';
  const pageNo = Math.max(1, parseInt(c.req.query('s') || '1', 10) || 1);
  const PER = 120;
  const where = ['1 = 1'];
  const params: unknown[] = [];
  searchWhere(['filename'], q, where, params);
  if (!isStaff(user)) { where.push('uploaded_by = ?'); params.push(user.id); }
  if (kind === 'myndir') where.push("content_type LIKE 'image/%'");
  if (kind === 'skjol') where.push("content_type NOT LIKE 'image/%'");
  // Skrár af gamla vefnum eru geymdar undir old/
  if (source === 'gamli') where.push("key LIKE 'old/%'");
  if (source === 'nyjar') where.push("key NOT LIKE 'old/%'");
  const w = where.join(' AND ');
  const total = (await one<{ n: number }>(c.env.DB, `SELECT count(*) AS n FROM media WHERE ${w}`, ...params))?.n ?? 0;
  const rows = await all<{ key: string; filename: string; content_type: string; size: number; created_at: string }>(c.env.DB,
    `SELECT key, filename, content_type, size, created_at FROM media WHERE ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...params, PER, (pageNo - 1) * PER);
  const qs = (extra: Record<string, string>) => '?' + new URLSearchParams(Object.entries({ q, tegund: kind, uppruni: source, ...extra }).filter(([, v]) => v));
  const pages = Math.max(1, Math.ceil(total / PER));
  // Niðurstaða eyðingar: fjöldi eyddra og skrár sem voru ekki eyddar af því þær eru í notkun
  const deletedN = c.req.query('eytt');
  const keptKeys = c.req.queries('notad') ?? [];
  const kept = await Promise.all(keptKeys.map(async (k) => ({
    name: (await one<{ filename: string }>(c.env.DB, 'SELECT filename FROM media WHERE key = ?', k))?.filename ?? k,
    uses: await mediaUses(c.env.DB, k),
  })));
  const more = Number(c.req.query('fleiri') || 0);
  const backQs = new URLSearchParams(Object.entries({ q, tegund: kind, uppruni: source, s: pageNo > 1 ? String(pageNo) : '' }).filter(([, v]) => v)).toString();
  return page(c, 'Myndir og skjöl', 'skrar', (
    <>
      <h1>Myndir og skjöl</h1>
      <MediaTabs user={user} on="skrar" />
      {deletedN !== undefined && (
        <div class={kept.length ? 'flash err' : 'flash ok'} role="status">
          {Number(deletedN) === 1 ? '1 skrá eytt.' : `${fmtNum(Number(deletedN))} skrám eytt.`}
          {kept.length > 0 && <>
            {' '}{kept.length + more === 1 ? 'Einni skrá var ekki eytt' : `${kept.length + more} skrám var ekki eytt`} af því að {kept.length + more === 1 ? 'hún er' : 'þær eru'} notuð á vefnum. Fjarlægðu þær þaðan fyrst:
            <ul class="kept-list">{kept.map((k) => <li><strong>{k.name}</strong>: {k.uses.join(', ')}</li>)}</ul>
            {more > 0 && <p>…og {more} í viðbót.</p>}
          </>}
        </div>
      )}
      <div class="upload-drop" data-library>
        <p><strong>Dragðu skrár hingað</strong> eða <label class="linklike">veldu skrár<input type="file" multiple hidden /></label>. Myndir eru minnkaðar sjálfkrafa.</p>
        <progress hidden max="100" value="0"></progress>
      </div>
      <form method="get" class="toolbar filter-bar">
        <div class="fb-field"><label for="sk-q">Leit</label><input id="sk-q" name="q" type="search" value={q} placeholder="Leita að skráarheiti…" /></div>
        <div class="fb-field"><label for="sk-t">Tegund</label><select id="sk-t" name="tegund" data-autosubmit>
          <option value="">Allt</option><option value="myndir" selected={kind === 'myndir'}>Myndir</option><option value="skjol" selected={kind === 'skjol'}>Skjöl</option>
        </select></div>
        <div class="fb-field"><label for="sk-u">Uppruni</label><select id="sk-u" name="uppruni" data-autosubmit>
          <option value="">Allt</option><option value="nyjar" selected={source === 'nyjar'}>Hlaðið upp á nýja vefnum</option><option value="gamli" selected={source === 'gamli'}>Af gamla vefnum</option>
        </select></div>
        <button class="btn">Leita</button>
      </form>
      <p class="muted">{fmtNum(total)} {total === 1 ? 'skrá' : 'skrár'}{pages > 1 && ` · síða ${pageNo} af ${pages}`}</p>
      <form method="post" action="/stjorn/skrar/eyda" id="media-form" data-media-delete>
        <input type="hidden" name="back" value={backQs} />
        <div class="media-select-bar" hidden>
          <span data-selected-count>0 valdar</span>
          <button type="button" class="btn small ghost" data-select-none>Afvelja</button>
          <button class="btn small danger" name="bulk" value="1">Eyða völdum</button>
        </div>
        <div class="media-grid">
          {rows.map((m) => (
            <figure>
              <label class="media-check" title="Velja"><input type="checkbox" name="keys" value={m.key} aria-label={`Velja ${m.filename}`} /></label>
              {m.content_type.startsWith('image/') ? <a href={'/media/' + m.key} target="_blank"><img src={'/media/' + m.key} alt="" loading="lazy" /></a> : <a class="file-icon" href={'/media/' + m.key} target="_blank">{m.filename.split('.').pop()?.toUpperCase()}</a>}
              <figcaption>
                <span title={m.filename}>{m.filename}</span>
                <div class="media-actions">
                  <button type="button" class="btn small ghost" data-copy={'/media/' + m.key}>Afrita slóð</button>
                  <button class="btn small ghost danger" name="key" value={m.key} data-name={m.filename}>Eyða</button>
                </div>
              </figcaption>
            </figure>
          ))}
        </div>
      </form>
      {pages > 1 && (
        <nav class="pager-admin">
          {pageNo > 1 ? <a class="btn small ghost" href={qs({ s: String(pageNo - 1) })}>Fyrri síða</a> : <span></span>}
          <span class="muted">Síða {pageNo} af {pages}</span>
          {pageNo < pages ? <a class="btn small ghost" href={qs({ s: String(pageNo + 1) })}>Næsta síða</a> : <span></span>}
        </nav>
      )}
    </>
  ));
});

// ---------- Síður og valmynd ----------

type PageRow = { id: number; parent_id: number | null; slug: string; path: string; title: string; body: string; module: string; sort: number; in_menu: number; status: string; updated_at: string; meta_description?: string };

// Efnislistar sem eru ekki lengur notaðir á vefnum (sameinaðir öðrum); birtast ekki í vali fyrir nýjar síður
const RETIRED_MODULES = ['competitions', 'submitted', 'articles', 'results', 'schedule', 'clubs', 'committees', 'documents', 'laws', 'grant', 'assemblies', 'archive'];
const MYTICKET_MODULES: Record<string, string> = {};
const MODULES: Record<string, string> = {
  '': 'Engin (venjuleg síða)', plants: 'Plöntur úr plöntuskrá (flokkur eftir slóð síðunnar, t.d. plontur/rosir)', news: 'Fréttalisti',
  events: 'Viðburðir og námskeið', albums: 'Myndasöfn', contact: 'Hafa samband: upplýsingar og kort', sponsors: 'Samstarfsaðilar',
  subpages: 'Listi yfir undirsíður', form: 'Skráningarform (t.d. skráning á námskeið)', handbook: 'Handbók: ein síða með leit og efnisyfirliti', sections: 'Undirsíður á einni síðu, hver í felliglugga', first: 'Vísa beint á fyrstu undirsíðu',
  // Úr eldri grunni; aðeins sýnt ef síða notar það nú þegar
  articles: 'Greinar', submitted: 'Aðsendar greinar', competitions: 'Mótaskrá', results: 'Úrslit', schedule: 'Æfingatafla', clubs: 'Deildir',
  committees: 'Stjórn og nefndir', documents: 'Skjöl', laws: 'Lög og reglugerðir', grant: 'Umsóknarform', assemblies: 'Aðalfundir', archive: 'Safn undirsíðna',
};

function staffOnly(c: Context<AppEnv>) {
  return isStaff(c.get('user')!) ? null : c.text('Þú hefur ekki aðgang að þessu.', 403);
}

/** Umsóknir um styrki innihalda kennitölur og bankaupplýsingar: aðeins stjórnendur og ritstjórar
 *  með hlutverk sem nær sérstaklega yfir umsóknir. Almennur ritstjóraaðgangur dugar ekki. */
export const canGrants = (u: { role: string; areas?: string[] } | null | undefined) => !!u && (u.role === 'admin' || (u.role === 'editor' && !!u.areas?.includes('umsoknir')));
function grantsOnly(c: Context<AppEnv>) {
  return canGrants(c.get('user')) ? null : c.text('Aðeins stjórnendur og umsóknafulltrúar hafa aðgang að umsóknum um styrki.', 403);
}

app.get('/sidur', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const pages = await all<PageRow>(c.env.DB, 'SELECT id, parent_id, title, path, module, sort, in_menu, status FROM pages ORDER BY sort, title');
  // Undirsíður sem birtast sem felligluggar á yfirsíðunni eru faldar þar til smellt er á „Sýna kafla“
  const FOLDED = ['sections', 'archive', 'laws'];
  const tree = (parent: number | null, depth: number, folded = false): Child[] => pages.filter((p) => p.parent_id === parent).flatMap((p, i, arr) => {
    const kids = pages.filter((k) => k.parent_id === p.id).length;
    const folds = FOLDED.includes(p.module) && kids > 0;
    return [
      <tr class={folded ? `fold-${parent}` : ''} hidden={folded}>
        <td style={`padding-left:${0.75 + depth * 1.75}rem`} class={depth ? 'child' : ''}>
          <a href={`/stjorn/sidur/${p.id}`}><strong>{p.title}</strong></a>
          <div class="muted small">/{p.path}{p.module && ` · ${MODULES[p.module] ?? MYTICKET_MODULES[p.module] ?? p.module}`}</div>
          {folds && <button type="button" class="linklike small" data-unfold={`fold-${p.id}`} aria-expanded="false">Sýna {kids} kafla</button>}
        </td>
        <td>{folded ? <span class="muted">Felligluggi</span> : p.in_menu ? 'Í valmynd' : <span class="muted">Falin</span>}</td>
        <td><StatusPill status={p.status} /></td>
        <td class="row-actions">
          <form method="post" action={`/stjorn/sidur/${p.id}/faera`} class="inline">
            <button name="att" value="upp" class="icon-btn" title="Færa upp" aria-label="Færa upp" disabled={i === 0}><Icon name="chevronUp" /></button>
            <button name="att" value="nidur" class="icon-btn" title="Færa niður" aria-label="Færa niður" disabled={i === arr.length - 1}><Icon name="chevronDown" /></button>
          </form>
          {!folded && <a class="btn small ghost" href={`/stjorn/sidur/nytt?foreldri=${p.id}${FOLDED.includes(p.module) ? '&gerd=sida' : ''}`}>{FOLDED.includes(p.module) ? 'Bæta við kafla' : 'Bæta við undirsíðu'}</a>}
          <a class="btn small ghost" href={`/stjorn/sidur/${p.id}`}>Breyta</a>
        </td>
      </tr>,
      ...tree(p.id, depth + 1, folds),
    ];
  });
  return page(c, 'Síður og valmynd', 'sidur', (
    <>
      <div class="title-row"><h1>Síður og valmynd</h1><a class="btn" href="/stjorn/sidur/nytt">Ný síða</a></div>
      <p class="lead">Efstu síðurnar sem eru „í valmynd“ mynda aðalvalmynd vefsins og undirsíður þeirra birtast sem flipar. Síður sem sýna undirsíður sínar sem felliglugga hafa hnappinn „Sýna kafla“. Notaðu örvarnar til að raða.</p>
      <table class="tbl tree">
        <thead><tr><th>Síða</th><th>Valmynd</th><th>Staða</th><th></th></tr></thead>
        <tbody>{tree(null, 0)}</tbody>
      </table>
    </>
  ));
});

async function pageForm(c: Context<AppEnv>, p: Partial<PageRow>, error?: string) {
  const pages = await all<PageRow>(c.env.DB, 'SELECT id, title, path FROM pages ORDER BY path');
  const isNew = !p.id;
  const modules = { ...MODULES, ...((await featureFlags(c.env.DB)).myticket || (p.module ?? '').startsWith('myticket-') ? MYTICKET_MODULES : {}) };
  return page(c, isNew ? 'Ný síða' : p.title!, 'sidur', (
    <>
      <div class="title-row">
        <h1>{isNew ? 'Ný síða' : p.title}</h1>
        {!isNew && <a class="btn ghost" href={'/' + p.path} target="_blank">Skoða á vef</a>}
      </div>
      {!isNew && p.module === 'form' && (
        <div class="form-panel">
          <div><strong>Skráningarform</strong><div class="muted small">{await entryCount(c.env.DB, p.id!)} skráningar hafa borist</div></div>
          <a class="btn small" href={`/stjorn/sidur/${p.id}/form`}>Reitir og stillingar formsins</a>
          <a class="btn small ghost" href={`/stjorn/sidur/${p.id}/skraningar`}>Skoða skráningar</a>
        </div>
      )}
      <form method="post" class="edit-form">
        <div class="form-grid">
          <div class="field wide"><label for="title">Titill <span class="req">*</span></label><input id="title" name="title" value={p.title ?? ''} required data-slug-source /></div>
          <div class="field"><label for="slug">Slóð</label><input id="slug" name="slug" value={p.slug ?? ''} data-slug-target placeholder="búin til úr titli" /><small class="help">Aðeins litlir stafir, tölur og bandstrik.</small></div>
          <div class="field"><label for="parent_id">Yfirsíða</label>
            <select id="parent_id" name="parent_id">
              <option value="">— Efsta stig —</option>
              {pages.filter((x) => x.id !== p.id && !(p.path && x.path.startsWith(p.path + '/'))).map((x) => <option value={String(x.id)} selected={x.id === p.parent_id}>{x.title} (/{x.path})</option>)}
            </select>
          </div>
          <div class="field"><label for="module">Efnislisti á síðunni</label>
            <select id="module" name="module">{Object.entries(modules).filter(([k]) => !RETIRED_MODULES.includes(k) || k === p.module).map(([k, l]) => <option value={k} selected={k === (p.module ?? '')}>{l}</option>)}</select>
            <small class="help">Birtir t.d. plöntur, fréttir eða viðburði fyrir neðan texta síðunnar.</small>
          </div>
          <div class="field"><label class="check"><input type="checkbox" name="in_menu" value="1" checked={p.in_menu !== 0} /> Sýna í valmynd</label></div>
          <div class="field wide"><label for="body">Texti</label><textarea id="body" name="body" class="rte" rows={16}>{p.body ?? ''}</textarea></div>
          <div class="field wide"><label for="meta_description">Lýsing fyrir leitarvélar og deilingu</label><textarea id="meta_description" name="meta_description" rows={2} maxlength={300}>{p.meta_description ?? ''}</textarea><small class="help">Valfrjálst, best um 150–160 stafir. Birtist í leitarniðurstöðum Google og þegar síðunni er deilt á Facebook. Ef tómt er byrjun textans notuð.</small></div>
        </div>
        <div class="form-actions">
          <button class="btn" name="status" value="published">{isNew ? 'Birta síðu' : 'Vista og birta'}</button>
          <button class="btn ghost" name="status" value="draft">Vista sem drög</button>
          {!isNew && <a class="btn ghost" href={`/stjorn/saga/pages/${p.id}`}>Breytingasaga</a>}
          <a class="btn ghost cancel" href="/stjorn/sidur" data-back>Hætta við</a>
        </div>
      </form>
      {!isNew && (
        <form method="post" action={`/stjorn/sidur/${p.id}/eyda`} class="danger-zone" data-confirm="Eyða síðunni? Undirsíður færast á efsta stig.">
          <button class="btn danger small">Eyða síðu</button>
        </form>
      )}
    </>
  ), { error });
}

app.get('/sidur/nytt', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const parentId = c.req.query('foreldri') ? parseInt(c.req.query('foreldri')!, 10) : null;
  const type = PAGE_TYPES.find((t) => t.key === c.req.query('gerd'));
  if (type) return pageForm(c, { parent_id: parentId, in_menu: 1, module: type.module, body: type.body });
  // Fyrst er valið hvers konar síða þetta á að vera; síðan opnast venjulega síðuformið með réttum stillingum
  const parent = parentId ? await one<PageRow>(c.env.DB, 'SELECT title FROM pages WHERE id = ?', parentId) : null;
  const q = parentId ? `&foreldri=${parentId}` : '';
  return page(c, 'Ný síða', 'sidur', (
    <>
      <p class="back-row"><a class="back-link" href="/stjorn/sidur" data-back><Icon name="chevronLeft" />Síður og valmynd</a></p>
      <h1>Ný síða{parent ? ` undir „${parent.title}“` : ''}</h1>
      <p class="lead">Hvers konar síðu viltu búa til? Þú getur alltaf breytt þessu síðar undir „Efnislisti á síðunni“.</p>
      <div class="type-grid">
        {PAGE_TYPES.map((t) => (
          <a class="type-card" href={`/stjorn/sidur/nytt?gerd=${t.key}${q}`}>
            <Icon name={t.icon} />
            <strong>{t.title}</strong>
            <span>{t.text}</span>
          </a>
        ))}
      </div>
    </>
  ));
});
app.get('/sidur/:id{[0-9]+}', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const p = await one<PageRow>(c.env.DB, 'SELECT * FROM pages WHERE id = ?', c.req.param('id'));
  return p ? pageForm(c, p) : c.notFound();
});

async function savePage(c: Context<AppEnv>, id: number | null) {
  const db = c.env.DB;
  const f = await c.req.formData();
  const user = c.get('user')!;
  const title = String(f.get('title') || '').trim();
  const parentId = f.get('parent_id') ? parseInt(String(f.get('parent_id')), 10) : null;
  const slug = slugify(String(f.get('slug') || '') || title);
  const parent = parentId ? await one<PageRow>(db, 'SELECT id, path FROM pages WHERE id = ?', parentId) : null;
  const path = parent ? `${parent.path}/${slug}` : slug;
  const data = {
    title, slug, path, parent_id: parent?.id ?? null, module: String(f.get('module') || ''), in_menu: f.get('in_menu') ? 1 : 0,
    status: f.get('status') === 'draft' ? 'draft' : 'published', body: sanitizeHtml(String(f.get('body') || '')),
    meta_description: String(f.get('meta_description') || '').replace(/\s+/g, ' ').trim().slice(0, 300),
  };
  const RESERVED = ['stjorn', 'frett', 'vidburdur', 'urslit', 'felag', 'album', 'media', 'leit', 'web', 'css', 'js', 'img', 'vendor'];
  const clash = await one<{ id: number }>(db, 'SELECT id FROM pages WHERE path = ? AND id != ?', path, id ?? -1);
  if (!title || clash || (!parent && RESERVED.includes(slug))) {
    return pageForm(c, { ...data, id: id ?? undefined }, !title ? 'Titil vantar.' : `Slóðin /${path} er þegar í notkun. Veldu aðra slóð.`);
  }
  if (id) {
    const old = await one<PageRow>(db, 'SELECT path FROM pages WHERE id = ?', id);
    await run(db, "UPDATE pages SET title=?, slug=?, path=?, parent_id=?, module=?, in_menu=?, status=?, body=?, meta_description=?, updated_at=datetime('now'), updated_by=? WHERE id=?",
      data.title, data.slug, data.path, data.parent_id, data.module, data.in_menu, data.status, data.body, data.meta_description, user.id, id);
    if (old && old.path !== path) {
      // Uppfæra slóðir undirsíðna og vísa gömlu slóðinni á nýja
      await run(db, 'UPDATE pages SET path = ? || substr(path, ?) WHERE path LIKE ?', path, old.path.length + 1, old.path + '/%');
      await run(db, 'INSERT OR REPLACE INTO redirects (old_key, new_path) VALUES (?, ?)', 'path:' + old.path, '/' + path);
    }
    await logRevision(db, 'pages', id, user.id, 'update', data);
  } else {
    const maxSort = await one<{ s: number }>(db, 'SELECT coalesce(max(sort), 0) + 10 AS s FROM pages WHERE parent_id IS ?', data.parent_id);
    const r = await run(db, 'INSERT INTO pages (title, slug, path, parent_id, module, in_menu, status, body, meta_description, sort, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      data.title, data.slug, data.path, data.parent_id, data.module, data.in_menu, data.status, data.body, data.meta_description, maxSort?.s ?? 10, user.id);
    id = Number(r.meta.last_row_id);
    await logRevision(db, 'pages', id, user.id, 'create', data);
    // Nýtt skráningarform: beint í reitina
    if (data.module === 'form') return c.redirect(`/stjorn/sidur/${id}/form?ny=1`);
  }
  if (data.status === 'published') await warmAfterSave(c, '/' + path);
  return c.redirect(`/stjorn/sidur/${id}?m=vistad`);
}
app.post('/sidur/nytt', async (c) => staffOnly(c) ?? savePage(c, null));
app.post('/sidur/:id{[0-9]+}', async (c) => staffOnly(c) ?? savePage(c, parseInt(c.req.param('id'), 10)));

app.post('/sidur/:id{[0-9]+}/faera', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const db = c.env.DB;
  const p = await one<PageRow>(db, 'SELECT id, parent_id FROM pages WHERE id = ?', c.req.param('id'));
  if (!p) return c.notFound();
  const sibs = await all<PageRow>(db, 'SELECT id FROM pages WHERE parent_id IS ? ORDER BY sort, title', p.parent_id);
  const i = sibs.findIndex((s) => s.id === p.id);
  const j = (await c.req.formData()).get('att') === 'upp' ? i - 1 : i + 1;
  if (j >= 0 && j < sibs.length) [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
  await db.batch(sibs.map((s, k) => db.prepare('UPDATE pages SET sort = ? WHERE id = ?').bind((k + 1) * 10, s.id)));
  return c.redirect('/stjorn/sidur');
});

app.post('/sidur/:id{[0-9]+}/eyda', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const id = parseInt(c.req.param('id'), 10);
  const p = await one<PageRow>(c.env.DB, 'SELECT * FROM pages WHERE id = ?', id);
  if (!p) return c.notFound();
  await logRevision(c.env.DB, 'pages', id, c.get('user')!.id, 'delete', p);
  await run(c.env.DB, 'UPDATE pages SET parent_id = NULL WHERE parent_id = ?', id);
  await run(c.env.DB, 'DELETE FROM pages WHERE id = ?', id);
  return c.redirect('/stjorn/sidur?m=eytt');
});

// ---------- Skráningarform á síðum ----------

async function formPage(c: Context<AppEnv>) {
  const deny = staffOnly(c); if (deny) return { deny };
  const p = await one<PageRow>(c.env.DB, 'SELECT id, title, path, module FROM pages WHERE id = ?', c.req.param('id'));
  return { p };
}

app.get('/sidur/:id{[0-9]+}/form', async (c) => {
  const { deny, p } = await formPage(c); if (deny) return deny;
  if (!p) return c.notFound();
  const f = await getPageForm(c.env.DB, p.id);
  const state = await formState(c.env.DB, f);
  const msg = c.req.query('m') || (c.req.query('ny') ? 'Síðan var búin til. Nú getur þú stillt reitina í forminu.' : '');
  const Row = ({ f }: { f: FormField }) => (
    <fieldset class="ff-row" data-ff-row>
      <input type="hidden" name="field_name" value={f.name} />
      <div class="ff-main">
        <div class="field"><label>Heiti reits</label><input name="field_label" value={f.label} required /></div>
        <div class="field"><label>Tegund</label>
          <select name="field_type" data-ff-type>{Object.entries(FORM_FIELD_TYPES).map(([k, l]) => <option value={k} selected={(f.type ?? 'text') === k}>{l}</option>)}</select></div>
        <div class="field"><label>Skylda</label><select name="field_required"><option value="1" selected={!!f.required}>Já</option><option value="0" selected={!f.required}>Nei</option></select></div>
        <div class="field"><label>Breidd</label><select name="field_half"><option value="0" selected={!f.half}>Heil lína</option><option value="1" selected={!!f.half}>Hálf lína</option></select></div>
        <div class="field wide"><label>Hjálpartexti (valfrjálst)</label><input name="field_help" value={f.help ?? ''} /></div>
        <div class="field wide" data-ff-options hidden={f.type !== 'select'}><label>Valmöguleikar (einn í hverri línu)</label><textarea name="field_options" rows={3}>{(f.options ?? []).join('\n')}</textarea></div>
      </div>
      <div class="ff-tools">
        <button type="button" class="btn small ghost" data-ff-up aria-label="Færa upp" title="Færa upp"><Icon name="chevronUp" /></button>
        <button type="button" class="btn small ghost" data-ff-down aria-label="Færa niður" title="Færa niður"><Icon name="chevronDown" /></button>
        <button type="button" class="btn small ghost danger" data-ff-remove>Eyða</button>
      </div>
    </fieldset>
  );
  return page(c, `Skráningarform: ${p.title}`, 'sidur', (
    <>
      <p class="back-row"><a class="back-link" href={`/stjorn/sidur/${p.id}`}><Icon name="chevronLeft" />{p.title}</a></p>
      <div class="title-row"><h1>Skráningarform</h1><a class="btn ghost" href={`/stjorn/sidur/${p.id}/skraningar`}>Skráningar ({state.count})</a></div>
      {msg && <div class="flash ok" role="status">{msg}</div>}
      {p.module !== 'form' && <div class="flash err">Formið birtist ekki á vefnum því síðan er ekki stillt sem skráningarform. Veldu „Skráningarform“ undir „Efnislisti á síðunni“.</div>}
      <p class="lead">Formið birtist fyrir neðan texta síðunnar <a href={'/' + p.path} target="_blank">/{p.path}</a>. Hver skráning berst í tölvupósti og vistast hér í vefumsjón. Ef formið er með netfangsreit fær sá sem skráir staðfestingu.</p>
      <form method="post" class="ff-form">
        <h2>Stillingar</h2>
        <div class="form-grid">
          <div class="field"><label class="check"><input type="checkbox" name="is_open" value="1" checked={!!f.is_open} /> Opið fyrir skráningu</label></div>
          <div class="field"><label for="closes_at">Síðasti skráningardagur</label><input id="closes_at" name="closes_at" type="date" value={f.closes_at ?? ''} /><small class="help">Tómt = engin tímamörk</small></div>
          <div class="field"><label for="max_entries">Hámarksfjöldi skráninga</label><input id="max_entries" name="max_entries" type="number" min="1" value={f.max_entries ?? ''} /><small class="help">Tómt = ótakmarkað</small></div>
          <div class="field"><label for="notify_email">Tilkynning um skráningar berst til</label><input id="notify_email" name="notify_email" value={f.notify_email} placeholder="Stjórnenda vefsins" /><small class="help">Eitt eða fleiri netföng, aðskilin með kommu</small></div>
          <div class="field wide"><label class="check"><input type="checkbox" name="confirm_email" value="1" checked={!!f.confirm_email} /> Senda staðfestingu í tölvupósti til þess sem skráir sig</label></div>
          <div class="field wide"><label for="intro">Texti fyrir ofan formið</label><input id="intro" name="intro" value={f.intro} placeholder="Reitir merktir * eru nauðsynlegir." /></div>
          <div class="field"><label for="button">Texti á hnappi</label><input id="button" name="button" value={f.button} placeholder="Senda skráningu" /></div>
          <div class="field wide"><label for="thanks">Skilaboð eftir skráningu</label><textarea id="thanks" name="thanks" rows={2} placeholder="Takk fyrir. Skráningin hefur borist.">{f.thanks}</textarea></div>
          <div class="field wide"><label for="closed_text">Skilaboð þegar lokað er fyrir skráningu</label><textarea id="closed_text" name="closed_text" rows={2} placeholder="Lokað hefur verið fyrir skráningu.">{f.closed_text}</textarea></div>
        </div>
        <h2>Reitir</h2>
        <div class="ff-list" data-ff-list>{f.fields.map((x) => <Row f={x} />)}</div>
        <template data-ff-template><Row f={{ name: '', label: '', type: 'text' }} /></template>
        <p><button type="button" class="btn ghost" data-ff-add><Icon name="plus" />Bæta við reit</button></p>
        <div class="form-actions">
          <button class="btn">Vista form</button>
          <a class="btn ghost" href={'/' + p.path} target="_blank">Skoða á vef</a>
          <a class="btn ghost cancel" href={`/stjorn/sidur/${p.id}`} data-back>Hætta við</a>
        </div>
      </form>
    </>
  ));
});

app.post('/sidur/:id{[0-9]+}/form', async (c) => {
  const { deny, p } = await formPage(c); if (deny) return deny;
  if (!p) return c.notFound();
  const f = await c.req.formData();
  const fields = fieldsFromForm(f);
  const str = (k: string, n: number) => String(f.get(k) ?? '').trim().slice(0, n);
  const closes = str('closes_at', 10);
  const max = parseInt(str('max_entries', 6), 10);
  const data = {
    fields: JSON.stringify(fields), intro: str('intro', 500), button: str('button', 60), thanks: str('thanks', 1000), closed_text: str('closed_text', 1000),
    is_open: f.get('is_open') ? 1 : 0, closes_at: /^\d{4}-\d{2}-\d{2}$/.test(closes) ? closes : null, max_entries: max > 0 ? max : null,
    notify_email: str('notify_email', 300), confirm_email: f.get('confirm_email') ? 1 : 0,
  };
  await run(c.env.DB, `INSERT INTO page_forms (page_id, fields, intro, button, thanks, closed_text, is_open, closes_at, max_entries, notify_email, confirm_email, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, datetime('now'))
    ON CONFLICT(page_id) DO UPDATE SET fields=excluded.fields, intro=excluded.intro, button=excluded.button, thanks=excluded.thanks, closed_text=excluded.closed_text,
      is_open=excluded.is_open, closes_at=excluded.closes_at, max_entries=excluded.max_entries, notify_email=excluded.notify_email, confirm_email=excluded.confirm_email, updated_at=excluded.updated_at`,
    p.id, data.fields, data.intro, data.button, data.thanks, data.closed_text, data.is_open, data.closes_at, data.max_entries, data.notify_email, data.confirm_email);
  await logRevision(c.env.DB, 'page_forms', p.id, c.get('user')!.id, 'update', { ...data, fields });
  return c.redirect(`/stjorn/sidur/${p.id}/form?m=` + encodeURIComponent(fields.length ? 'Formið var vistað og birtist strax á vefnum.' : 'Formið var vistað en það hefur enga reiti.'));
});

/** Dálkar skráningalistans: reitir formsins í núverandi röð og reitir sem hafa verið fjarlægðir en eru í eldri skráningum */
function entryColumns(fields: FormField[], entries: { data: Record<string, string> }[]) {
  const cols = fields.map((f) => ({ name: f.name, label: f.label }));
  for (const e of entries) for (const k of Object.keys(e.data)) if (!cols.some((x) => x.name === k)) cols.push({ name: k, label: k });
  return cols;
}

app.get('/sidur/:id{[0-9]+}/skraningar', async (c) => {
  const { deny, p } = await formPage(c); if (deny) return deny;
  if (!p) return c.notFound();
  const f = await getPageForm(c.env.DB, p.id);
  const entries = await formEntries(c.env.DB, p.id);
  const cols = entryColumns(f.fields, entries);
  const msg = c.req.query('m');
  return page(c, `Skráningar: ${p.title}`, 'sidur', (
    <>
      <p class="back-row"><a class="back-link" href={`/stjorn/sidur/${p.id}`}><Icon name="chevronLeft" />{p.title}</a></p>
      <div class="title-row"><h1>Skráningar ({entries.length})</h1>
        <div class="btn-row"><a class="btn ghost" href={`/stjorn/sidur/${p.id}/form`}>Reitir og stillingar</a>{entries.length > 0 && <a class="btn" href={`/stjorn/sidur/${p.id}/skraningar.csv`}>Sækja skráningar (CSV)</a>}</div></div>
      {msg && <div class="flash ok" role="status">{msg}</div>}
      {entries.length === 0
        ? <p class="lead">Engar skráningar hafa borist enn.</p>
        : (
          <div class="tbl-scroll"><table class="tbl">
            <thead><tr><th>#</th><th>Skráð</th>{cols.map((x) => <th>{x.label}</th>)}<th></th></tr></thead>
            <tbody>{entries.map((e, i) => (
              <tr><td>{i + 1}</td><td class="nowrap">{dateTime(e.created_at)}</td>{cols.map((x) => <td>{e.data[x.name] ?? ''}</td>)}
                <td><form method="post" action={`/stjorn/sidur/${p.id}/skraningar/${e.id}/eyda`} data-confirm="Eyða þessari skráningu?"><button class="btn small ghost danger">Eyða</button></form></td></tr>
            ))}</tbody>
          </table></div>
        )}
    </>
  ));
});

app.get('/sidur/:id{[0-9]+}/skraningar.csv', async (c) => {
  const { deny, p } = await formPage(c); if (deny) return deny;
  if (!p) return c.notFound();
  const f = await getPageForm(c.env.DB, p.id);
  const entries = await formEntries(c.env.DB, p.id);
  const cols = entryColumns(f.fields, entries);
  // Semíkomma og BOM svo íslenskir stafir og dálkar opnist rétt í Excel
  const cell = (v: string) => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const lines = [['Skráð', ...cols.map((x) => x.label)], ...entries.map((e) => [e.created_at, ...cols.map((x) => e.data[x.name] ?? '')])].map((r) => r.map(cell).join(';'));
  return c.body('﻿' + lines.join('\r\n'), 200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="skraningar-${slugify(p.title) || p.id}.csv"`,
  });
});

app.post('/sidur/:id{[0-9]+}/skraningar/:eid{[0-9]+}/eyda', async (c) => {
  const { deny, p } = await formPage(c); if (deny) return deny;
  if (!p) return c.notFound();
  const e = await one<{ id: number; data: string }>(c.env.DB, 'SELECT id, data FROM form_entries WHERE id = ? AND page_id = ?', c.req.param('eid'), p.id);
  if (e) {
    await logRevision(c.env.DB, 'form_entries', e.id, c.get('user')!.id, 'delete', JSON.parse(e.data));
    await run(c.env.DB, 'DELETE FROM form_entries WHERE id = ?', e.id);
  }
  return c.redirect(`/stjorn/sidur/${p.id}/skraningar?m=` + encodeURIComponent('Skráningu eytt.'));
});

// ---------- Stillingar ----------

app.get('/stillingar', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const db = c.env.DB;
  const s = async (k: string, d = '') => getSetting(db, k, d);
  const tilesRaw = await s('home_tiles', DEFAULT_TILES);
  // Síður sem hægt er að velja fyrir flýtireiti (birtar síður, efstu tvö stigin)
  const tilePages = await all<{ path: string; title: string }>(db, "SELECT path, title FROM pages WHERE status = 'published' AND (parent_id IS NULL OR parent_id IN (SELECT id FROM pages WHERE parent_id IS NULL)) ORDER BY path");
  const heroEvents = await all<{ id: number; title: string; starts_at: string }>(db, `SELECT id, title, starts_at FROM events WHERE COALESCE(ends_at, starts_at) >= date('now')${await hideGamesSql(db)} ORDER BY starts_at LIMIT 40`);
  return page(c, 'Forsíða og stillingar', 'stillingar', (
    <>
      <h1>Forsíða og stillingar</h1>
      <form method="post" class="edit-form">
        <div class="form-grid">
          <div class="field wide"><h2 class="sub-h">Stóra myndin efst á forsíðu</h2><small class="help">Skildu fyrirsögn eftir tóma til að fela stóru myndina.</small></div>
          <div class="field"><label for="hero_title">Fyrirsögn</label><input id="hero_title" name="hero_title" value={await s('hero_title')} placeholder="T.d. Sumarblómin eru komin" /></div>
          <div class="field"><label for="hero_button">Texti á hnappi</label><input id="hero_button" name="hero_button" value={await s('hero_button')} placeholder="Nánar" /></div>
          <div class="field wide"><label for="hero_text">Stuttur texti</label><textarea id="hero_text" name="hero_text" rows={2}>{await s('hero_text')}</textarea></div>
          <div class="field"><label for="hero_link">Slóð hnapps</label><input id="hero_link" name="hero_link" value={await s('hero_link')} list="hero-links" placeholder="Veldu síðu eða viðburð, eða skrifaðu slóð" />
            <datalist id="hero-links">{heroEvents.map((e) => <option value={'/vidburdur/' + e.id}>{e.title} ({e.starts_at.slice(8, 10)}.{e.starts_at.slice(5, 7)}.{e.starts_at.slice(0, 4)})</option>)}{tilePages.map((p) => <option value={'/' + p.path}>{p.title}</option>)}</datalist>
            <small class="help">Veldu úr listanum eða skrifaðu slóð, t.d. https://…</small></div>
          <div class="field wide"><label for="hero_image">Mynd</label>
            <div class="upload-field" data-kind="image" data-min-width="1600">
              <img class="preview" src={(await s('hero_image')) || undefined} alt="" hidden={!(await s('hero_image'))} />
              <p class="size-warn" hidden></p>
              <div class="upload-row">
                <input id="hero_image" name="hero_image" type="text" value={await s('hero_image')} placeholder="Slóð á mynd" />
                <label class="btn small ghost">Hlaða upp<input type="file" accept="image/*" hidden /></label>
                <button type="button" class="btn small ghost" data-clear>Fjarlægja</button>
              </div>
            </div>
            <small class="help">Breið ljósmynd (helst 2000 px á breidd). Texti birtist neðst á myndinni.</small>
          </div>
          <div class="field wide"><label for="notice">Tilkynningaborði efst á öllum síðum</label>
            <textarea id="notice" name="notice" class="rte rte-small" rows={3}>{await s('notice')}</textarea>
            <small class="help">Skildu eftir tómt til að fela borðann. T.d. „Vetrarlokun frá 6. október“.</small>
          </div>
          <div class="field wide"><h2 class="sub-h">Opnunartími</h2></div>
          <div class="field wide"><label for="opening_hours_short">Stutt lína efst á öllum síðum</label><input id="opening_hours_short" name="opening_hours_short" value={await s('opening_hours_short', 'Opið alla daga kl. 10–18')} placeholder="T.d. Opið alla daga kl. 10–18" /></div>
          <div class="field wide"><label for="opening_hours">Opnunartími í fæti og á forsíðu</label><textarea id="opening_hours" name="opening_hours" rows={4}>{await s('opening_hours', DEFAULT_HOURS)}</textarea>
            <small class="help">Ein lína fyrir hvert tímabil: heiti, lóðrétt strik og tími. T.d. „Sumar (maí–september) | Alla daga kl. 10–18“.</small></div>
          <div class="field wide"><label for="visit_image">Mynd í „Komdu í heimsókn“ á forsíðu</label>
            <div class="upload-field" data-kind="image">
              <img class="preview" src={(await s('visit_image')) || undefined} alt="" hidden={!(await s('visit_image'))} />
              <div class="upload-row">
                <input id="visit_image" name="visit_image" type="text" value={await s('visit_image')} placeholder="Slóð á mynd" />
                <label class="btn small ghost">Hlaða upp<input type="file" accept="image/*" hidden /></label>
                <button type="button" class="btn small ghost" data-clear>Fjarlægja</button>
              </div>
            </div>
          </div>
          <div class="field"><label for="contact_address">Heimilisfang</label><input id="contact_address" name="contact_address" value={await s('contact_address', 'Heiðmörk 38, 810 Hveragerði')} /></div>
          <div class="field"><label for="contact_phone">Sími</label><input id="contact_phone" name="contact_phone" value={await s('contact_phone', '')} /></div>
          <div class="field"><label for="contact_email">Netfang</label><input id="contact_email" name="contact_email" type="email" value={await s('contact_email', 'flora@floragardyrkjustod.is')} /></div>
          <div class="field wide"><h3 style="margin: 12px 0 0">Samfélagsmiðlar</h3><small class="help">Slóðir á miðla Flóru. Röð með tenglum birtist neðst á öllum síðum, fyrir ofan fótinn, um leið og a.m.k. ein slóð er skráð.</small></div>
          <div class="field"><label for="social_facebook">Facebook</label><input id="social_facebook" name="social_facebook" type="url" placeholder="https://www.facebook.com/…" value={await s('social_facebook')} /></div>
          <div class="field"><label for="social_instagram">Instagram</label><input id="social_instagram" name="social_instagram" type="url" placeholder="https://www.instagram.com/…" value={await s('social_instagram')} /></div>
          <div class="field"><label for="social_tiktok">TikTok</label><input id="social_tiktok" name="social_tiktok" type="url" placeholder="https://www.tiktok.com/@…" value={await s('social_tiktok')} /></div>
          <div class="field"><label for="social_youtube">YouTube</label><input id="social_youtube" name="social_youtube" type="url" placeholder="https://www.youtube.com/@…" value={await s('social_youtube')} /></div>
        </div>
        <div class="form-actions"><button class="btn">Vista</button><a class="btn ghost cancel" href="/stjorn" data-back>Hætta við</a></div>
      </form>
    </>
  ));
});

app.post('/stillingar', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const f = await c.req.formData();
  // Flýtireitir: ein lína á reit, „Fyrirsögn | texti | slóð“
  const tt = f.getAll('tile_title').map(String), tx = f.getAll('tile_text').map(String), tu = f.getAll('tile_url').map(String);
  if (tt.length) {
    const clean = (v: string) => v.replace(/\|/g, '/').trim();
    await setSetting(c.env.DB, 'home_tiles', tt.map((t, i) => [clean(t), clean(tx[i] ?? ''), clean(tu[i] ?? '')]).filter(([t, , u]) => t && u).map((r) => r.join(' | ')).join('\n'));
  }
  // Slóðir: aðeins http(s), mailto, tel eða slóðir á vefnum (aldrei javascript: eða data:)
  const URL_KEYS = new Set(['hero_image', 'hero_link', 'visit_image', 'social_facebook', 'social_instagram', 'social_tiktok', 'social_youtube']);
  const safeUrl = (v: string) => !v || /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(v) ? v : /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(v) ? 'https://' + v : '';
  for (const k of ['hero_title', 'hero_text', 'hero_image', 'hero_link', 'hero_button', 'opening_hours_short', 'opening_hours', 'visit_image', 'contact_address', 'contact_phone', 'contact_email', 'social_facebook', 'social_instagram', 'social_tiktok', 'social_youtube']) {
    const v = String(f.get(k) ?? '').trim();
    await setSetting(c.env.DB, k, URL_KEYS.has(k) ? safeUrl(v) : v);
  }
  const notice = sanitizeHtml(String(f.get('notice') ?? '')).trim();
  await setSetting(c.env.DB, 'notice', plainText(notice) ? notice : '');
  await logRevision(c.env.DB, 'settings', 0, c.get('user')!.id, 'update', Object.fromEntries(f));
  return c.redirect('/stjorn/stillingar?m=vistad');
});



// ---------- Minn aðgangur: lykilorð ----------

app.get('/adgangur', async (c) => {
  const user = c.get('user')!;
  const row = await one<{ password_hash: string | null }>(c.env.DB, 'SELECT password_hash FROM users WHERE id = ?', user.id);
  const has = !!row?.password_hash;
  const err = c.req.query('villa');
  return page(c, 'Minn aðgangur', 'adgangur', (
    <>
      <h1>Minn aðgangur</h1>
      <p class="lead">{user.email}</p>
      <section class="panel">
        <h2>{has ? 'Breyta lykilorði' : 'Setja lykilorð'}</h2>
        {err && <p class="flash err">{err === 'rangt' ? 'Núverandi lykilorð er rangt.' : err === 'stutt' ? 'Nýja lykilorðið þarf að vera að minnsta kosti 10 stafir.' : 'Lykilorðin tvö eru ekki eins.'}</p>}
        <form method="post" action="/stjorn/adgangur" class="form-grid">
          {has && <div class="field wide"><label for="current">Núverandi lykilorð</label><input id="current" name="current" type="password" required autocomplete="current-password" /></div>}
          <div class="field"><label for="new">Nýtt lykilorð</label><input id="new" name="new" type="password" required minlength={10} autocomplete="new-password" /><small class="help">Að minnsta kosti 10 stafir.</small></div>
          <div class="field"><label for="again">Nýtt lykilorð aftur</label><input id="again" name="again" type="password" required minlength={10} autocomplete="new-password" /></div>
          <div class="form-actions wide"><button class="btn">Vista lykilorð</button></div>
        </form>
      </section>
    </>
  ));
});

app.post('/adgangur', async (c) => {
  const user = c.get('user')!;
  const f = await c.req.formData();
  const row = await one<{ password_hash: string | null }>(c.env.DB, 'SELECT password_hash FROM users WHERE id = ?', user.id);
  if (row?.password_hash && !(await verifyPassword(String(f.get('current') || ''), row.password_hash))) return c.redirect('/stjorn/adgangur?villa=rangt');
  const pw = String(f.get('new') || '');
  if (pw.length < 10) return c.redirect('/stjorn/adgangur?villa=stutt');
  if (pw !== String(f.get('again') || '')) return c.redirect('/stjorn/adgangur?villa=ekki-eins');
  await run(c.env.DB, 'UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', await hashPassword(pw), user.id);
  await endOtherSessions(c, user.id);
  return c.redirect('/stjorn/adgangur?m=vistad');
});

// ---------- Aðalfundir ----------

type Assembly = { id: number; slug: string; title: string; date: string | null; location: string; intro: string; status: string };

app.get('/heradsthing', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const rows = await all<Assembly & { docs: number }>(c.env.DB,
    'SELECT a.*, (SELECT count(*) FROM assembly_docs d WHERE d.assembly_id = a.id) AS docs FROM assemblies a ORDER BY a.date IS NOT NULL, a.date DESC, a.id DESC');
  return page(c, 'Aðalfundir', 'heradsthing', (
    <>
      <div class="title-row"><h1>Aðalfundir</h1><a class="btn" href="/stjorn/heradsthing/nytt">Skrá nýjan aðalfund</a></div>
      <p class="lead">Aðalfundirnir birtast á síðunni <a href="/felagid/adalfundir" target="_blank">Aðalfundir</a>, nýjasti fundurinn efst eftir dagsetningu og eldri fundir í felligluggum.</p>
      <table class="tbl">
        <thead><tr><th>Fundur</th><th>Dagsetning</th><th>Fundargögn</th><th>Staða</th></tr></thead>
        <tbody>{rows.map((a) => (
          <tr>
            <td><a href={`/stjorn/heradsthing/${a.id}`}><strong>{a.title}</strong></a>{a.location && <div class="muted small">{a.location}</div>}</td>
            <td>{a.date ? dateLong(a.date) : <span class="muted">Vantar</span>}</td>
            <td>{a.docs}</td>
            <td><StatusPill status={a.status} /></td>
          </tr>
        ))}</tbody>
      </table>
    </>
  ));
});

async function assemblyForm(c: Context<AppEnv>, a: Partial<Assembly>, docs: { title: string; file: string }[], error?: string) {
  const isNew = !a.id;
  const docRow = (d: { title: string; file: string }) => (
    <div class="doc-row">
      <input name="doc_title" value={d.title} placeholder="Heiti skjals, t.d. Dagskrá aðalfundar" aria-label="Heiti skjals" />
      <a class="doc-file" href={d.file} target="_blank">{decodeURIComponent(d.file.split('/').pop() ?? '')}</a>
      <input type="hidden" name="doc_file" value={d.file} />
      <button type="button" class="icon-btn" data-doc-up title="Færa upp" aria-label="Færa upp"><Icon name="chevronUp" /></button>
      <button type="button" class="icon-btn" data-doc-down title="Færa niður" aria-label="Færa niður"><Icon name="chevronDown" /></button>
      <button type="button" class="btn small ghost" data-doc-remove>Fjarlægja</button>
    </div>
  );
  return page(c, isNew ? 'Nýr aðalfundur' : a.title!, 'heradsthing', (
    <>
      <p><a href="/stjorn/heradsthing">← Allir aðalfundir</a></p>
      <h1>{isNew ? 'Nýr aðalfundur' : a.title}</h1>
      <form method="post" class="edit-form" action={isNew ? '/stjorn/heradsthing/nytt' : `/stjorn/heradsthing/${a.id}`}>
        <div class="form-grid">
          <div class="field wide"><label for="title">Heiti <span class="req">*</span></label><input id="title" name="title" value={a.title ?? ''} required placeholder="T.d. Aðalfundur Flóru 18. mars 2027" /></div>
          <div class="field"><label for="date">Fundardagur <span class="req">*</span></label><input id="date" name="date" type="date" value={a.date ?? ''} required /><small class="help">Ræður röðinni: nýjasti fundurinn birtist efst.</small></div>
          <div class="field"><label for="location">Staður</label><input id="location" name="location" value={a.location ?? ''} placeholder="Hveragerði" /></div>
          <div class="field wide"><label for="intro">Inngangur (valfrjálst)</label><textarea id="intro" name="intro" class="rte rte-small" rows={3}>{a.intro ?? ''}</textarea></div>
          <div class="field wide">
            <label>Fundargögn</label>
            <div class="doc-rows" data-doc-rows>{docs.map(docRow)}</div>
            <template id="doc-row-tpl">{docRow({ title: '', file: '' })}</template>
            <div class="upload-drop" data-doc-upload>
              <p><strong>Dragðu skjöl hingað</strong> eða <label class="linklike">veldu skjöl<input type="file" multiple hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,image/*" /></label>. Heiti skjals er búið til úr skráarnafninu og má breyta.</p>
              <progress hidden max="100" value="0"></progress>
            </div>
          </div>
          <div class="field"><label class="check"><input type="checkbox" name="published" value="1" checked={(a.status ?? 'published') === 'published'} /> Birta á vefnum</label></div>
        </div>
        {error && <p class="flash err">{error}</p>}
        <div class="form-actions"><button class="btn">Vista</button>{!isNew && <a class="btn ghost" href={`/felagid/adalfundir#${a.slug}`} target="_blank">Skoða á vef</a>}<a class="btn ghost cancel" href="/stjorn/heradsthing" data-back>Hætta við</a></div>
      </form>
      {!isNew && (
        <form method="post" action={`/stjorn/heradsthing/${a.id}/eyda`} class="danger-zone" data-confirm="Eyða þessum aðalfundi af vefnum? Skjölin sjálf haldast í „Myndir og skjöl“.">
          <button class="btn danger small">Eyða aðalfundi</button>
        </form>
      )}
    </>
  ));
}

app.get('/heradsthing/nytt', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  return assemblyForm(c, {}, []);
});

app.get('/heradsthing/:id{[0-9]+}', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const a = await one<Assembly>(c.env.DB, 'SELECT * FROM assemblies WHERE id = ?', c.req.param('id'));
  if (!a) return c.notFound();
  const docs = await all<{ title: string; file: string }>(c.env.DB, 'SELECT title, file FROM assembly_docs WHERE assembly_id = ? ORDER BY sort, id', a.id);
  return assemblyForm(c, a, docs);
});

async function saveAssembly(c: Context<AppEnv>, id: number | null) {
  const f = await c.req.formData();
  const title = String(f.get('title') ?? '').trim();
  const date = String(f.get('date') ?? '').trim();
  const titles = f.getAll('doc_title').map(String);
  const docs = f.getAll('doc_file').map(String).map((file, i) => ({ file, title: (titles[i] ?? '').trim() || decodeURIComponent(file.split('/').pop() ?? 'Skjal') })).filter((d) => d.file);
  const a: Partial<Assembly> = { id: id ?? undefined, title, date: date || null, location: String(f.get('location') ?? '').trim(), intro: sanitizeHtml(String(f.get('intro') ?? '')), status: f.get('published') ? 'published' : 'draft' };
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return assemblyForm(c, a, docs, 'Heiti og fundardagur eru nauðsynleg.');
  const db = c.env.DB;
  if (id) {
    await run(db, "UPDATE assemblies SET title = ?, date = ?, location = ?, intro = ?, status = ?, updated_at = datetime('now') WHERE id = ?", title, date, a.location, a.intro, a.status, id);
  } else {
    const slug = await uniqueSlug(db, 'assemblies', title);
    id = Number((await run(db, 'INSERT INTO assemblies (slug, title, date, location, intro, status) VALUES (?, ?, ?, ?, ?, ?)', slug, title, date, a.location, a.intro, a.status)).meta.last_row_id);
  }
  await run(db, 'DELETE FROM assembly_docs WHERE assembly_id = ?', id);
  for (const [i, d] of docs.entries()) await run(db, 'INSERT INTO assembly_docs (assembly_id, title, file, sort) VALUES (?, ?, ?, ?)', id, d.title, d.file, i * 10);
  await logRevision(db, 'assemblies', id, c.get('user')!.id, 'update', { ...a, docs });
  return c.redirect(`/stjorn/heradsthing/${id}?m=vistad`);
}

app.post('/heradsthing/nytt', async (c) => { const deny = staffOnly(c); if (deny) return deny; return saveAssembly(c, null); });
app.post('/heradsthing/:id{[0-9]+}', async (c) => { const deny = staffOnly(c); if (deny) return deny; return saveAssembly(c, Number(c.req.param('id'))); });
app.post('/heradsthing/:id{[0-9]+}/eyda', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  await run(c.env.DB, 'DELETE FROM assemblies WHERE id = ?', c.req.param('id'));
  return c.redirect('/stjorn/heradsthing?m=eytt');
});

// ---------- Umsóknir um styrki ----------

type AppRow = {
  id: number; kind: string; title: string; data: string; files: string; status: string; note: string; created_at: string;
  decision: string; award_recipient: string; award_project: string; award_amount: number; award_year: number | null; award_round: string;
  award_published: number; decided_at: string | null;
};
const GRANT_ROUNDS: Record<string, string> = { fyrri: 'Fyrri úthlutun', seinni: 'Seinni úthlutun', serstok: 'Sérstök úthlutun', arleg: 'Árleg úthlutun' };
const DECISION_TABS: [string, string][] = [['', 'Óafgreiddar'], ['samthykkt', 'Samþykktar'], ['hafnad', 'Hafnaðar'], ['allar', 'Allar']];
const DecisionPill = ({ d }: { d: string }) => d === 'samthykkt' ? <span class="pill published">Samþykkt</span>
  : d === 'hafnad' ? <span class="pill rejected">Hafnað</span> : <span class="pill pending">Óafgreidd</span>;

app.get('/umsoknir', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const db = c.env.DB;
  const tab = c.req.query('flipi') ?? '';
  const where = tab === 'allar' ? '1 = 1' : 'decision = ?';
  const rows = await all<AppRow>(db, `SELECT * FROM applications WHERE ${where} ORDER BY created_at DESC LIMIT 500`, ...(tab === 'allar' ? [] : [tab]));
  const counts = Object.fromEntries((await all<{ decision: string; n: number }>(db, 'SELECT decision, count(*) AS n FROM applications GROUP BY decision')).map((r) => [r.decision, r.n]));
  const open = (await getSetting(db, 'grant_open', '1')) === '1';
  const closedText = await getSetting(db, 'grant_closed_text', '');
  const msg = c.req.query('m');
  // Sjóðir aðalstjórnar og umsóknir af vef eru á sama stað (Styrkir og úthlutun); sjóðir sjást aðeins ef þeir eru virkir eða master skoðar
  const funds = (await featureFlags(db)).sjodir || masterOf(c);
  return page(c, 'Umsóknir af vef', 'umsoknir', (
    <>
      <h1>{funds ? 'Styrkir og úthlutun' : 'Umsóknir um styrki'}</h1>
      {funds && <GrantTabs on="vefur" />}
      {funds && <p class="lead">Umsóknir sem berast í gegnum umsóknarformið á síðunni Styrkir og umsóknir.</p>}
      {msg && <div class="flash ok" role="status">{msg}</div>}
      <section class={open ? 'panel' : 'panel attention'}>
        <h2>Móttaka umsókna: {open ? 'opin' : 'lokuð'}</h2>
        <form method="post" action="/stjorn/umsoknir/mottaka" class="grant-open-form">
          <label class="check"><input type="radio" name="open" value="1" checked={open} /> <strong>Opið fyrir umsóknir.</strong> Umsóknaformið birtist á síðunni Styrkir og umsóknir.</label>
          <label class="check"><input type="radio" name="open" value="0" checked={!open} /> <strong>Lokað fyrir umsóknir.</strong> Í stað formsins birtast skilaboðin hér fyrir neðan.</label>
          <div class="field wide"><label for="closed_text">Skilaboð þegar lokað er</label>
            <textarea id="closed_text" name="closed_text" rows={2} placeholder="Ekki er tekið við umsóknum eins og er. Opnað verður fyrir umsóknir fyrir næstu úthlutun og það auglýst hér á vefnum.">{closedText}</textarea></div>
          <div class="form-actions"><button class="btn">Vista</button><a class="btn ghost" href="/stjorn/umsoknir/form">Breyta umsóknarformi</a><a class="btn ghost" href="/felagid/styrkir#umsokn" target="_blank">Skoða á vef</a></div>
        </form>
      </section>
      <nav class="subtabs">{DECISION_TABS.map(([k, l]) => (
        <a href={`/stjorn/umsoknir${k ? '?flipi=' + k : ''}`} class={tab === k ? 'on' : ''}>{l}{k !== 'allar' && ` (${counts[k] ?? 0})`}</a>
      ))}</nav>
      {rows.length === 0 ? <p class="muted">Engar umsóknir hér.</p> : (
        <table class="tbl">
          <thead><tr><th>Umsókn</th><th>Sótt um</th><th>Veitt</th><th>Barst</th><th>Staða</th></tr></thead>
          <tbody>{rows.map((r) => {
            const d = JSON.parse(r.data) as Record<string, string>;
            return (
              <tr>
                <td><a href={`/stjorn/umsoknir/${r.id}`}><strong>{d.felag}</strong></a><div class="muted small">{d.verkefni}</div></td>
                <td>{fmtNum(Number(d.upphaed || 0))} kr.</td>
                <td>{r.decision === 'samthykkt' ? `${fmtNum(r.award_amount)} kr.` : '—'}{r.decision === 'samthykkt' && !r.award_published && <div class="muted small">Ekki birt</div>}</td>
                <td>{dateLong(r.created_at)}</td>
                <td><DecisionPill d={r.decision} /></td>
              </tr>
            );
          })}</tbody>
        </table>
      )}
    </>
  ));
});

// ---------- Umsóknarform: reitir stilltir í vefumsjón ----------
app.get('/umsoknir/form', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const fields = await grantForm(c.env.DB);
  const intro = await getSetting(c.env.DB, 'grant_form_intro', '');
  const msg = c.req.query('m');
  const Row = ({ f }: { f: GrantField }) => {
    const core = f.name in GRANT_CORE;
    return (
      <fieldset class="ff-row" data-ff-row>
        <input type="hidden" name="field_name" value={f.name} />
        <div class="ff-main">
          <div class="field"><label>Heiti reits</label><input name="field_label" value={f.label} required /></div>
          <div class="field"><label>Tegund</label>
            {core
              ? <><input type="hidden" name="field_type" value={GRANT_CORE[f.name]} /><select disabled aria-label="Tegund"><option>{GRANT_FIELD_TYPES[GRANT_CORE[f.name]]}</option></select></>
              : <select name="field_type" data-ff-type>{Object.entries(GRANT_FIELD_TYPES).map(([k, l]) => <option value={k} selected={(f.type ?? 'text') === k}>{l}</option>)}</select>}
          </div>
          <div class="field"><label>Skylda</label><select name="field_required"><option value="1" selected={!!f.required}>Já</option><option value="0" selected={!f.required}>Nei</option></select></div>
          <div class="field"><label>Breidd</label><select name="field_half"><option value="0" selected={!f.half}>Heil lína</option><option value="1" selected={!!f.half}>Hálf lína</option></select></div>
          <div class="field wide"><label>Hjálpartexti (valfrjálst)</label><input name="field_help" value={f.help ?? ''} /></div>
          <div class="field wide" data-ff-options hidden={f.type !== 'select'}><label>Valmöguleikar (einn í hverri línu)</label><textarea name="field_options" rows={3}>{(f.options ?? []).join('\n')}</textarea></div>
        </div>
        <div class="ff-tools">
          <button type="button" class="btn small ghost" data-ff-up aria-label="Færa upp">↑</button>
          <button type="button" class="btn small ghost" data-ff-down aria-label="Færa niður">↓</button>
          {core ? <span class="muted small" title="Kerfið notar þennan reit">Fastur reitur</span> : <button type="button" class="btn small ghost danger" data-ff-remove>Eyða</button>}
        </div>
      </fieldset>
    );
  };
  return page(c, 'Umsóknarform', 'umsoknir', (
    <>
      <p><a href="/stjorn/umsoknir">← Umsóknir um styrki</a></p>
      <h1>Umsóknarform</h1>
      {msg && <div class="flash ok" role="status">{msg}</div>}
      <p class="lead">Reitirnir birtast í þessari röð á síðunni Styrkir og umsóknir. Breytingar hafa ekki áhrif á umsóknir sem hafa þegar borist. Fastir reitir eru notaðir í kerfinu (heiti umsóknar, upphæð og tölvupóstur til umsækjanda) og þeim er ekki hægt að eyða.</p>
      <form method="post" action="/stjorn/umsoknir/form" class="ff-form">
        <div class="field wide"><label for="intro">Texti fyrir ofan formið</label>
          <input id="intro" name="intro" value={intro} placeholder="Reitir merktir * eru nauðsynlegir. Umsóknin berst starfsfólk Flóru." /></div>
        <div class="ff-list" data-ff-list>{fields.map((f) => <Row f={f} />)}</div>
        <template data-ff-template><Row f={{ name: '', label: '', type: 'text' }} /></template>
        <p><button type="button" class="btn ghost" data-ff-add>+ Bæta við reit</button></p>
        <div class="form-actions">
          <button class="btn">Vista form</button>
          <a class="btn ghost" href="/felagid/styrkir#umsokn" target="_blank">Skoða á vef</a>
          <button class="btn ghost" name="reset" value="1" formnovalidate data-confirm-btn="Setja formið aftur í upphaflega útgáfu? Reitir sem þú hefur bætt við hverfa úr forminu.">Endurstilla sjálfgefið form</button>
          <a class="btn ghost cancel" href="/stjorn/umsoknir" data-back>Hætta við</a>
        </div>
      </form>
    </>
  ));
});

app.post('/umsoknir/form', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const f = await c.req.formData();
  await setSetting(c.env.DB, 'grant_form_intro', String(f.get('intro') ?? '').trim().slice(0, 500));
  if (f.get('reset')) {
    await setSetting(c.env.DB, 'grant_form_fields', '');
    return c.redirect('/stjorn/umsoknir/form?m=' + encodeURIComponent('Formið var endurstillt.'));
  }
  const col = (k: string) => f.getAll(k).map(String);
  const names = col('field_name'), labels = col('field_label'), types = col('field_type'), req = col('field_required'),
    half = col('field_half'), help = col('field_help'), opts = col('field_options');
  const used = new Set(['vefsida', 'opnad']);
  const out: GrantField[] = [];
  labels.forEach((label, i) => {
    label = label.trim().slice(0, 200);
    if (!label) return;
    let name = names[i] || slugify(label).replace(/-/g, '_').slice(0, 40) || 'reitur';
    if (!names[i]) { const base = name; let n = 2; while (used.has(name) || name in GRANT_CORE) name = `${base}_${n++}`; }
    if (used.has(name)) return;
    used.add(name);
    const type = (GRANT_CORE[name] ?? (types[i] in GRANT_FIELD_TYPES ? types[i] : 'text')) as GrantFieldType;
    const field: GrantField = { name, label, type, required: req[i] === '1', half: half[i] === '1' };
    if (help[i]?.trim()) field.help = help[i].trim().slice(0, 300);
    if (type === 'select') field.options = (opts[i] ?? '').split(/\r?\n/).map((o) => o.trim()).filter(Boolean).slice(0, 50);
    out.push(field);
  });
  // Fastir reitir mega ekki hverfa
  for (const core of Object.keys(GRANT_CORE)) if (!out.some((x) => x.name === core)) out.push(DEFAULT_GRANT_FORM.find((x) => x.name === core)!);
  await setSetting(c.env.DB, 'grant_form_fields', JSON.stringify(out));
  return c.redirect('/stjorn/umsoknir/form?m=' + encodeURIComponent('Formið var vistað og birtist strax á vefnum.'));
});

app.post('/umsoknir/mottaka', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const f = await c.req.formData();
  const open = f.get('open') === '0' ? '0' : '1';
  await setSetting(c.env.DB, 'grant_open', open);
  await setSetting(c.env.DB, 'grant_closed_text', String(f.get('closed_text') ?? '').trim().slice(0, 1000));
  return c.redirect('/stjorn/umsoknir?m=' + encodeURIComponent(open === '1' ? 'Opið fyrir umsóknir. Formið birtist á vefnum.' : 'Lokað fyrir umsóknir. Formið er falið á vefnum.'));
});

app.get('/umsoknir/:id{[0-9]+}', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const r = await one<AppRow>(c.env.DB, 'SELECT * FROM applications WHERE id = ?', c.req.param('id'));
  if (!r) return c.notFound();
  const d = JSON.parse(r.data) as Record<string, string>;
  const files = JSON.parse(r.files) as { key: string; name: string; label: string }[];
  const decided = r.decision !== '';
  const year = r.award_year ?? new Date().getUTCFullYear();
  // Reitir eins og formið er núna, og reitir sem voru í forminu þegar umsóknin barst en hafa síðan verið fjarlægðir
  const current = (await grantForm(c.env.DB)).filter((f) => f.type !== 'file');
  const fieldList: GrantField[] = [...current, ...Object.keys(d).filter((k) => !current.some((f) => f.name === k))
    .map((k) => ({ name: k, label: DEFAULT_GRANT_FORM.find((f) => f.name === k)?.label ?? k }))];
  const msg = c.req.query('m');
  const awardFields = (
    <div class="form-grid">
      <div class="field"><label for="award_recipient">Styrkþegi</label><input id="award_recipient" name="award_recipient" value={r.award_recipient || d.felag} required /></div>
      <div class="field"><label for="award_amount">Veitt upphæð (kr.)</label><input id="award_amount" name="award_amount" inputmode="numeric" value={String(r.award_amount || Number(String(d.upphaed || '0').replace(/\D/g, '')) || '')} required /></div>
      <div class="field wide"><label for="award_project">Verkefni (eins og það birtist á vefnum)</label><input id="award_project" name="award_project" value={r.award_project || d.verkefni} required /></div>
      <div class="field"><label for="award_year">Ár úthlutunar</label><input id="award_year" name="award_year" inputmode="numeric" value={String(year)} required /></div>
      <div class="field"><label for="award_round">Úthlutun</label><select id="award_round" name="award_round">
        {Object.entries(GRANT_ROUNDS).map(([k, l]) => <option value={k} selected={(r.award_round || 'fyrri') === k}>{l}</option>)}</select></div>
      <div class="field wide"><label class="check"><input type="checkbox" name="award_published" value="1" checked={!decided || !!r.award_published} /> Birta úthlutunina á vefnum (Úthlutanir fyrri ára á síðunni Styrkir og umsóknir)</label></div>
    </div>
  );
  return page(c, r.title, 'umsoknir', (
    <>
      <p><a href="/stjorn/umsoknir">← Allar umsóknir</a></p>
      {msg && <div class="flash ok" role="status">{msg}</div>}
      <h1>{d.verkefni}</h1>
      <p class="lead">{d.felag} · barst {dateLong(r.created_at)} · <DecisionPill d={r.decision} />{r.decided_at && ` ${dateLong(r.decided_at)}`}</p>
      <dl class="app-data">
        {fieldList.map((f) => <><dt>{f.label}</dt><dd style="white-space: pre-wrap">{f.type === 'number' && d[f.name] ? `${fmtNum(Number(d[f.name] || 0))}${f.name === 'upphaed' ? ' kr.' : ''}` : d[f.name] || '—'}</dd></>)}
        <dt>Fylgiskjöl</dt>
        <dd>{files.length ? files.map((f, i) => <div><a href={`/stjorn/umsoknir/${r.id}/skra/${i}`}>{f.name}</a> <span class="muted small">({f.label})</span></div>) : '—'}</dd>
      </dl>

      <form method="post" action={`/stjorn/umsoknir/${r.id}/akvordun`} class="edit-form decision-form">
        <h2>{decided ? 'Ákvörðun' : 'Afgreiða umsókn'}</h2>
        {r.decision === 'hafnad' ? (
          <p>Umsókninni var hafnað {r.decided_at && dateLong(r.decided_at)}. Hún birtist ekki á vefnum.</p>
        ) : (
          <>
            {!decided && <p class="muted">Ef umsóknin er samþykkt bætist úthlutunin í töfluna „Úthlutanir fyrri ára“ á síðunni Styrkir og umsóknir (ef hakað er við að birta hana).</p>}
            {awardFields}
          </>
        )}
        {!decided && (
          <div class="field wide"><label for="reason">Ástæða höfnunar (valfrjálst, fer í póstinn til umsækjanda ef hafnað er)</label><textarea id="reason" name="reason" rows={2}></textarea></div>
        )}
        {!decided && d.netfang && <div class="field wide"><label class="check"><input type="checkbox" name="notify" value="1" checked /> Senda umsækjanda tölvupóst um niðurstöðuna ({d.netfang})</label></div>}
        <div class="form-actions">
          {!decided ? (
            <>
              <button class="btn" name="action" value="samthykkja">Samþykkja umsókn</button>
              <button class="btn danger" name="action" value="hafna" formnovalidate data-confirm-btn="Hafna umsókninni?">Hafna umsókn</button>
            </>
          ) : (
            <>
              {r.decision === 'samthykkt' && <button class="btn" name="action" value="vista">Vista breytingar</button>}
              <button class="btn ghost" name="action" value="afturkalla" formnovalidate data-confirm-btn="Afturkalla ákvörðunina? Umsóknin verður aftur óafgreidd og úthlutunin hverfur af vefnum.">Afturkalla ákvörðun</button>
            </>
          )}
          <a class="btn ghost cancel" href="/stjorn/umsoknir" data-back>Til baka</a>
        </div>
      </form>

      <form method="post" action={`/stjorn/umsoknir/${r.id}/stada`} class="edit-form">
        <div class="field wide"><label for="note">Athugasemd starfsfólks (sést ekki opinberlega)</label><textarea id="note" name="note" rows={3}>{r.note}</textarea></div>
        <div class="form-actions"><button class="btn ghost" name="status" value={r.status}>Vista athugasemd</button></div>
      </form>
      <form method="post" action={`/stjorn/umsoknir/${r.id}/eyda`} class="danger-zone" data-confirm="Eyða umsókninni og fylgiskjölum hennar fyrir fullt og allt?">
        <button class="btn danger">Eyða umsókn</button>
      </form>
    </>
  ));
});

app.post('/umsoknir/:id{[0-9]+}/akvordun', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const r = await one<AppRow>(db, 'SELECT * FROM applications WHERE id = ?', id);
  if (!r) return c.notFound();
  const d = JSON.parse(r.data) as Record<string, string>;
  const f = await c.req.formData();
  const action = String(f.get('action') || '');
  const user = c.get('user')!;
  const back = (m: string) => c.redirect(`/stjorn/umsoknir/${id}?m=${encodeURIComponent(m)}`);
  const award = () => ({
    recipient: String(f.get('award_recipient') || d.felag || '').trim().slice(0, 200),
    project: String(f.get('award_project') || d.verkefni || '').trim().slice(0, 500),
    amount: Number(String(f.get('award_amount') || '0').replace(/\D/g, '')) || 0,
    year: Number(String(f.get('award_year') || '').replace(/\D/g, '')) || new Date().getUTCFullYear(),
    round: GRANT_ROUNDS[String(f.get('award_round'))] ? String(f.get('award_round')) : 'fyrri',
    published: f.get('award_published') ? 1 : 0,
  });
  if (action === 'samthykkja' || action === 'vista') {
    const a = award();
    await run(db, `UPDATE applications SET decision = 'samthykkt', status = 'afgreidd', award_recipient = ?, award_project = ?, award_amount = ?,
      award_year = ?, award_round = ?, award_published = ?, decided_at = COALESCE(decided_at, datetime('now')), decided_by = COALESCE(decided_by, ?) WHERE id = ?`,
      a.recipient, a.project, a.amount, a.year, a.round, a.published, user.id, id);
    if (action === 'samthykkja' && f.get('notify') && d.netfang) {
      await sendMail(c.env, d.netfang, `Umsókn um styrk frá Flóru samþykkt: ${a.project}`,
        `Sæl/l,\n\nFlóra hefur samþykkt umsókn ${a.recipient} um styrk vegna verkefnisins „${a.project}“. Veittur styrkur er ${fmtNum(a.amount)} kr.\n\nTil hamingju og gangi ykkur vel með verkefnið. Nánari upplýsingar veitir starfsfólk Flóru.\n\nKveðja,\nFlóra garðyrkjustöð`);
    }
    return back(action === 'vista' ? 'Breytingar vistaðar.' : a.published ? 'Umsókn samþykkt og úthlutunin birt á vefnum.' : 'Umsókn samþykkt. Úthlutunin er ekki birt á vefnum.');
  }
  if (action === 'hafna') {
    await run(db, "UPDATE applications SET decision = 'hafnad', status = 'afgreidd', award_published = 0, decided_at = datetime('now'), decided_by = ? WHERE id = ?", user.id, id);
    if (f.get('notify') && d.netfang) {
      const reason = String(f.get('reason') || '').trim();
      await sendMail(c.env, d.netfang, `Umsókn um styrk frá Flóru: ${d.verkefni}`,
        `Sæl/l,\n\nTakk fyrir umsókn ${d.felag} um styrk vegna verkefnisins „${d.verkefni}“. Því miður var ekki unnt að verða við umsókninni að þessu sinni.${reason ? `\n\n${reason}` : ''}\n\nNánari upplýsingar veitir starfsfólk Flóru.\n\nKveðja,\nFlóra garðyrkjustöð`);
    }
    return back('Umsókn hafnað.');
  }
  if (action === 'afturkalla') {
    await run(db, "UPDATE applications SET decision = '', status = 'ny', award_published = 0, decided_at = NULL, decided_by = NULL WHERE id = ?", id);
    return back('Ákvörðun afturkölluð. Umsóknin er aftur óafgreidd.');
  }
  return back('Engin breyting.');
});

app.get('/umsoknir/:id{[0-9]+}/skra/:n{[0-9]+}', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const r = await one<AppRow>(c.env.DB, 'SELECT files FROM applications WHERE id = ?', c.req.param('id'));
  const f = r ? (JSON.parse(r.files) as { key: string; name: string; type: string }[])[Number(c.req.param('n'))] : undefined;
  const obj = f && await c.env.MEDIA.get(f.key);
  if (!f || !obj) return c.notFound();
  return new Response(obj.body, { headers: {
    'content-type': f.type || 'application/octet-stream',
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    'cache-control': 'private, no-store',
  } });
});

app.post('/umsoknir/:id{[0-9]+}/stada', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const f = await c.req.formData();
  const status = f.get('status') === 'afgreidd' ? 'afgreidd' : 'ny';
  await run(c.env.DB, 'UPDATE applications SET status = ?, note = ? WHERE id = ?', status, String(f.get('note') ?? '').slice(0, 5000), c.req.param('id'));
  return c.redirect(`/stjorn/umsoknir/${c.req.param('id')}?m=vistad`);
});

app.post('/umsoknir/:id{[0-9]+}/eyda', async (c) => {
  const deny = grantsOnly(c); if (deny) return deny;
  const r = await one<AppRow>(c.env.DB, 'SELECT files FROM applications WHERE id = ?', c.req.param('id'));
  if (r) for (const f of JSON.parse(r.files) as { key: string }[]) await c.env.MEDIA.delete(f.key);
  await run(c.env.DB, 'DELETE FROM applications WHERE id = ?', c.req.param('id'));
  return c.redirect('/stjorn/umsoknir?m=eytt');
});

// ---------- Notendur ----------

function adminOnly(c: Context<AppEnv>) {
  return can(c.get('user'), 'admin') ? null : c.text('Aðeins stjórnendur hafa aðgang að þessu.', 403);
}

// Starfsheiti sem stungið er upp á (hægt að skrifa annað)
const JOB_TITLES = ['Framkvæmdastjóri', 'Fjármálastjóri', 'Rekstrarstjóri', 'Verslunarstjóri', 'Ræktunarstjóri', 'Garðyrkjufræðingur', 'Starfsmaður í verslun', 'Markaðsmál', 'Bókhald'];
const USER_ROLES: Record<string, string> = { admin: 'Stjórnandi', editor: 'Ritstjóri' };
const USER_ERRORS: Record<string, string> = {
  netfang: 'Sláðu inn gilt netfang.',
  til: 'Notandi með þetta netfang er þegar til.',
  stutt: 'Lykilorðið þarf að vera að minnsta kosti 10 stafir.',
  'ekki-eins': 'Lykilorðin eru ekki eins.',
  lykilord: 'Settu lykilorð, því tölvupóstur er ekki tengdur og notandinn fær því ekki boðspóst.',
  sjalfur: 'Þú getur ekki eytt eigin aðgangi.',
  sidasti: 'Ekki er hægt að eyða síðasta virka stjórnandanum.',
};
type StaffRow = { id: number; email: string; name: string; phone: string; job_title: string; role: string; club_id: number | null; club: string | null; active: number; last_login_at: string | null; last_seen_at: string | null; has_password: number; access_role_id: number | null; role_name: string | null; expires_at: string | null };
/** Símanúmer á sama formi og á vefnum („483 4000“); fleiri en eitt aðskilin með „ / “ */
const cleanPhone = (raw: unknown) => phoneList(String(raw ?? '').slice(0, 60)).map((x) => x.text).join(' / ');
const STAFF_SQL = "SELECT u.id, u.email, u.name, u.phone, u.job_title, u.role, u.club_id, cl.name AS club, u.active, u.last_login_at, u.last_seen_at, u.password_hash IS NOT NULL AND u.password_hash <> '' AS has_password, u.access_role_id, ar.name AS role_name, u.expires_at FROM users u LEFT JOIN clubs cl ON cl.id = u.club_id LEFT JOIN access_roles ar ON ar.id = u.access_role_id AND u.role = 'editor'";
type AccessRole = { id: number; name: string; areas: string; users: number };
const accessRoles = (db: D1Database) => all<AccessRole>(db, "SELECT r.id, r.name, r.areas, (SELECT count(*) FROM users u WHERE u.access_role_id = r.id AND u.role = 'editor' AND u.active = 1) AS users FROM access_roles r ORDER BY r.name");
/** Gildi í „Aðgangur“: admin, editor, club eða r:<id> fyrir hlutverk (ritstjóri sem sér aðeins svæði hlutverksins) */
const accessValue = (u: { role: string; access_role_id: number | null }) => u.role === 'editor' && u.access_role_id ? `r:${u.access_role_id}` : u.role;
async function readAccess(db: D1Database, v: string): Promise<{ role: string; roleId: number | null }> {
  const m = v.match(/^r:(\d+)$/);
  if (m && await one(db, 'SELECT id FROM access_roles WHERE id = ?', m[1])) return { role: 'editor', roleId: Number(m[1]) };
  return { role: v === 'admin' ? 'admin' : 'editor', roleId: null };
}
const AccessSelect = ({ roles, value, disabled }: { roles: AccessRole[]; value: string; disabled?: boolean }) => (
  <select id="role" name="role" disabled={disabled}>
    {Object.entries(USER_ROLES).map(([k, l]) => <option value={k} selected={k === value}>{l}</option>)}
    {roles.length > 0 && <optgroup label="Hlutverk (takmarkaður aðgangur)">{roles.map((r) => <option value={`r:${r.id}`} selected={value === `r:${r.id}`}>{r.name}</option>)}</optgroup>}
  </select>
);
const ExpiryField = ({ value }: { value?: string | null }) => (
  <div class="field"><label for="expires_at">Aðgangur gildir til</label><input id="expires_at" name="expires_at" type="date" value={value ?? ''} />
    <small class="help">Fyrir tímabundinn aðgang, t.d. sumarstarfsfólk. Tómt = ótímabundið.</small></div>
);
const readExpiry = (f: FormData) => { const d = String(f.get('expires_at') || ''); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null; };
const RoleChips = ({ areas }: { areas: string[] }) => (
  <div class="chips">{AREAS.filter((a) => areas.includes(a.key)).map((a) => <span class="chip">{a.label}</span>)}{!areas.length && <span class="muted small">Engin svæði</span>}</div>
);
const mailReady = (env: AppEnv['Bindings']) => !!((env.RESEND_API_KEY && env.EMAIL_FROM) || env.POSTMARK_SERVER_TOKEN);

/** Lykilorð úr formi: tómt = ekki breytt; annars a.m.k. 10 stafir og eins í báðum reitum */
function readNewPassword(f: FormData): { pw?: string; error?: string } {
  const pw = String(f.get('password') || '');
  if (!pw) return {};
  if (pw.length < 10) return { error: 'stutt' };
  if (pw !== String(f.get('password2') || '')) return { error: 'ekki-eins' };
  return { pw };
}

const PasswordFields = ({ required }: { required?: boolean }) => (
  <>
    <div class="field"><label for="password">{required ? 'Lykilorð' : 'Nýtt lykilorð'}</label><input id="password" name="password" type="password" autocomplete="new-password" minlength={10} placeholder="Að minnsta kosti 10 stafir" />
      <small class="help">{required ? 'Láttu starfsmanninn fá lykilorðið. Hann getur breytt því sjálfur undir „Lykilorð“.' : 'Skildu eftir tómt til að halda núverandi lykilorði.'}</small></div>
    <div class="field"><label for="password2">Endurtaka lykilorð</label><input id="password2" name="password2" type="password" autocomplete="new-password" minlength={10} /></div>
  </>
);

app.get('/notendur', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const users = await all<StaffRow>(c.env.DB, STAFF_SQL + ' ORDER BY u.active DESC, u.role, u.name, u.email');
  const roles = await accessRoles(c.env.DB);
  const mail = mailReady(c.env);
  const v = (k: string) => c.req.query(k) ?? '';
  const today = new Date().toISOString().slice(0, 10);
  return page(c, 'Notendur', 'notendur', (
    <>
      <h1>Notendur</h1>
      <p class="lead">Starfsfólk Flóru sem hefur aðgang að vefumsjón. <strong>Stjórnendur</strong> hafa fullan aðgang, þar á meðal að notendum og stillingum. <strong>Ritstjórar</strong> sjá um plöntur, fréttir, auglýsingar, myndir og síður. <strong>Hlutverk</strong> gefa aðgang að völdum svæðum, t.d. starfsmanni sem sér aðeins um plöntuskrána.</p>
      <section class="panel">
        <h2>Nýr starfsmaður</h2>
        <form method="post" action="/stjorn/notendur/nytt" class="form-grid">
          <div class="field"><label for="name">Nafn</label><input id="name" name="name" required value={v('name')} autocomplete="off" /></div>
          <div class="field"><label for="email">Netfang</label><input id="email" name="email" type="email" required value={v('email')} placeholder={`nafn@${c.env.STAFF_DOMAIN}`} autocomplete="off" /></div>
          <div class="field"><label for="phone">Sími</label><input id="phone" name="phone" type="tel" value={v('phone')} placeholder="T.d. 483 4000" autocomplete="off" /></div>
          <div class="field"><label for="job_title">Starfsheiti</label><input id="job_title" name="job_title" list="job-titles" value={v('job_title')} placeholder="T.d. Framkvæmdastjóri" /></div>
          <div class="field"><label for="role">Aðgangur</label><AccessSelect roles={roles} value={v('role') || 'editor'} /></div>
          <ExpiryField value={v('expires_at')} />
          <PasswordFields required />
          {mail && <div class="field wide"><label class="check"><input type="checkbox" name="send" value="1" /> Senda líka boð í tölvupósti</label></div>}
          <div class="form-actions wide"><button class="btn">Stofna notanda</button></div>
        </form>
        <datalist id="job-titles">{JOB_TITLES.map((t) => <option value={t} />)}</datalist>
      </section>
      <section class="panel roles" id="hlutverk">
        <div class="title-row"><div><h2>Hlutverk</h2><p class="muted small">Hlutverk er safn aðgangssvæða sem þú gefur fólki. Breyttu hlutverki og allir sem hafa það fá breytinguna strax.</p></div>
          <a class="btn ghost" href="/stjorn/notendur/hlutverk/nytt">Nýtt hlutverk</a></div>
        {roles.length === 0 && <p class="muted">Engin hlutverk enn.</p>}
        {roles.map((r) => (
          <div class="role-row">
            <div class="role-main"><strong>{r.name}</strong> <span class="muted small">{r.users} {r.users === 1 ? 'notandi' : 'notendur'}</span><RoleChips areas={parseAreas(r.areas)} /></div>
            <div class="row-actions">
              <a class="btn small ghost" href={`/stjorn/notendur/hlutverk/${r.id}`}>Breyta</a>
              <form method="post" action={`/stjorn/notendur/hlutverk/${r.id}/eyda`} class="inline" data-confirm={r.users ? `Eyða hlutverkinu? ${r.users} ${r.users === 1 ? 'notanda með það verður lokað' : 'notendum með það verður lokað'} þar til þú gefur þeim annan aðgang.` : 'Eyða hlutverkinu?'}><button class="btn small ghost danger">Eyða</button></form>
            </div>
          </div>
        ))}
      </section>
      <table class="tbl">
        <thead><tr><th>Starfsmaður</th><th>Aðgangur</th><th>Lykilorð</th><th>Síðast á ferðinni</th><th></th></tr></thead>
        <tbody>{users.map((u) => {
          const gone = !!u.expires_at && u.expires_at < today;
          return (
          <tr class={u.active && !gone ? '' : 'inactive'}>
            <td><a href={`/stjorn/notendur/${u.id}`}><strong>{u.name || u.email}</strong></a>{u.job_title && <span class="muted"> · {u.job_title}</span>}<div class="muted small">{u.email}{u.phone && <> · {u.phone}</>}</div></td>
            <td>{!u.active ? <span class="muted">Lokaður</span> : <>{u.role_name ?? USER_ROLES[u.role] ?? u.role}{u.role === 'club' && u.club && <div class="muted small">{u.club}</div>}
              {u.expires_at && <div class={gone ? 'small err-text' : 'muted small'}>{gone ? 'Rann út' : 'Gildir til'} {dateLong(u.expires_at)}</div>}</>}</td>
            <td>{u.has_password ? 'Sett' : <span class="muted">Ekki sett</span>}</td>
            <td>{u.last_seen_at || u.last_login_at ? dateTime(u.last_seen_at || u.last_login_at) : <span class="muted">Aldrei</span>}</td>
            <td class="row-actions"><a class="btn small ghost" href={`/stjorn/notendur/${u.id}`}>Breyta</a>
              {u.id !== c.get('user')!.id && <DeleteUser u={u} small />}</td>
          </tr>
        ); })}</tbody>
      </table>
    </>
  ), { error: USER_ERRORS[c.req.query('villa') ?? ''] });
});

// ---------- Hlutverk ----------

const RoleForm = ({ r, action }: { r?: { name: string; areas: string }; action: string }) => {
  const areas = parseAreas(r?.areas);
  return (
    <form method="post" action={action} class="edit-form">
      <div class="form-grid">
        <div class="field wide"><label for="rname">Heiti hlutverks</label><input id="rname" name="name" value={r?.name ?? ''} required maxlength={60} placeholder="T.d. Ljósmyndari" /></div>
        <div class="field wide"><label>Aðgangur að</label>
          <div class="area-grid">{AREAS.map((a) => <label class="check area-opt"><input type="checkbox" name="areas" value={a.key} checked={areas.includes(a.key)} /> <Icon name={a.icon} /> {a.label}</label>)}</div>
          <small class="help">Notendur með hlutverkið sjá aðeins þessi svæði í vefumsjón og geta birt efni þar beint. Notendur, Samskipti og breytingasaga eru alltaf undanskilin.</small></div>
      </div>
      <div class="form-actions"><button class="btn">Vista hlutverk</button><a class="btn ghost cancel" href="/stjorn/notendur#hlutverk">Hætta við</a></div>
    </form>
  );
};
const readRole = (f: FormData) => ({
  name: String(f.get('name') || '').trim().slice(0, 60),
  areas: JSON.stringify(f.getAll('areas').map(String).filter((k) => AREAS.some((a) => a.key === k))),
});

app.get('/notendur/hlutverk/nytt', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  return page(c, 'Nýtt hlutverk', 'notendur', <><p class="back-row"><a class="back-link" href="/stjorn/notendur#hlutverk"><Icon name="chevronLeft" />Notendur</a></p><h1>Nýtt hlutverk</h1><RoleForm action="/stjorn/notendur/hlutverk/nytt" /></>);
});
app.post('/notendur/hlutverk/nytt', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const r = readRole(await c.req.formData());
  if (!r.name) return c.redirect('/stjorn/notendur/hlutverk/nytt');
  const res = await run(c.env.DB, 'INSERT INTO access_roles (name, areas) VALUES (?, ?)', r.name, r.areas);
  await logRevision(c.env.DB, 'access_roles', Number(res.meta.last_row_id), c.get('user')!.id, 'create', r);
  return c.redirect('/stjorn/notendur?m=vistad#hlutverk');
});
app.get('/notendur/hlutverk/:id{[0-9]+}', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const r = await one<{ id: number; name: string; areas: string }>(c.env.DB, 'SELECT * FROM access_roles WHERE id = ?', c.req.param('id'));
  if (!r) return c.notFound();
  const holders = await all<{ id: number; name: string; email: string }>(c.env.DB, "SELECT id, name, email FROM users WHERE access_role_id = ? AND role = 'editor' AND active = 1 ORDER BY name", r.id);
  return page(c, r.name, 'notendur', (
    <>
      <p class="back-row"><a class="back-link" href="/stjorn/notendur#hlutverk"><Icon name="chevronLeft" />Notendur</a></p>
      <h1>{r.name}</h1>
      <p class="lead">{holders.length ? <>Með þetta hlutverk: {holders.map((h, i) => <>{i > 0 && ', '}<a href={`/stjorn/notendur/${h.id}`}>{h.name || h.email}</a></>)}</> : 'Enginn notandi hefur þetta hlutverk.'}</p>
      <RoleForm r={r} action={`/stjorn/notendur/hlutverk/${r.id}`} />
    </>
  ), { error: USER_ERRORS[c.req.query('villa') ?? ''] });
});
app.post('/notendur/hlutverk/:id{[0-9]+}', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const id = Number(c.req.param('id'));
  const r = readRole(await c.req.formData());
  if (!r.name) return c.redirect(`/stjorn/notendur/hlutverk/${id}`);
  await run(c.env.DB, 'UPDATE access_roles SET name = ?, areas = ? WHERE id = ?', r.name, r.areas, id);
  await logRevision(c.env.DB, 'access_roles', id, c.get('user')!.id, 'update', r);
  return c.redirect('/stjorn/notendur?m=vistad#hlutverk');
});
app.post('/notendur/hlutverk/:id{[0-9]+}/eyda', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const id = Number(c.req.param('id'));
  // Notendur með hlutverkið eru lokaðir frekar en að fá óvart fullan ritstjóraaðgang
  await run(c.env.DB, "UPDATE users SET active = 0 WHERE access_role_id = ? AND role = 'editor'", id);
  await run(c.env.DB, "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE access_role_id = ?)", id);
  await run(c.env.DB, 'UPDATE users SET access_role_id = NULL WHERE access_role_id = ?', id);
  await run(c.env.DB, 'DELETE FROM access_roles WHERE id = ?', id);
  await logRevision(c.env.DB, 'access_roles', id, c.get('user')!.id, 'delete', {});
  return c.redirect('/stjorn/notendur?m=vistad#hlutverk');
});

app.post('/notendur/nytt', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const f = await c.req.formData();
  const email = String(f.get('email') || '').trim().toLowerCase();
  const name = String(f.get('name') || '').trim().slice(0, 120);
  const jobTitle = String(f.get('job_title') || '').trim().slice(0, 80);
  const phone = cleanPhone(f.get('phone'));
  const { role, roleId } = await readAccess(c.env.DB, String(f.get('role') || ''));
  const expires = readExpiry(f);
  const back = (villa: string) => c.redirect('/stjorn/notendur?' + new URLSearchParams({ villa, email, name, phone, job_title: jobTitle, role: roleId ? `r:${roleId}` : role, expires_at: expires ?? '' }) + '#email');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return back('netfang');
  if (await one(c.env.DB, 'SELECT id FROM users WHERE email = ?', email)) return back('til');
  const { pw, error } = readNewPassword(f);
  if (error) return back(error);
  const send = !!f.get('send') && mailReady(c.env);
  if (!pw && !send) return back('lykilord');
  await run(c.env.DB, 'INSERT INTO users (email, name, phone, job_title, role, club_id, access_role_id, expires_at, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    email, name, phone, jobTitle, role, null, roleId, expires, pw ? await hashPassword(pw) : null);
  if (send) {
    // Boðstengill gildir í 7 daga svo fólk nái að opna póstinn
    const token = await createLoginToken(c.env, email, 7 * 24 * 60);
    const sent = await sendMail(c.env, email, 'Þér hefur verið boðinn aðgangur að vef Flóru',
      `Halló,\n\nÞér hefur verið boðinn aðgangur að vefumsjón Flóru garðyrkjustöðvar.\n\nSkráðu þig inn hér:\n${c.env.SITE_URL}/stjorn/innskra?t=${encodeURIComponent(token)}\n\nTengillinn gildir í 7 daga og aðeins einu sinni. Eftir það getur þú alltaf skráð þig inn á ${c.env.SITE_URL}/stjorn með þessu netfangi.${expires ? `\n\nAðgangurinn gildir til ${dateLong(expires)}.` : ''}`, undefined, { noTrack: true });
    return c.redirect(`/stjorn/notendur?m=${sent ? 'bodid' : 'bodid-ekki'}`);
  }
  return c.redirect('/stjorn/notendur?m=stofnadur');
});

app.get('/notendur/:id{[0-9]+}', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const u = await one<StaffRow>(c.env.DB, STAFF_SQL + ' WHERE u.id = ?', c.req.param('id'));
  if (!u) return c.notFound();
  const roles = await accessRoles(c.env.DB);
  const self = u.id === c.get('user')!.id;
  return page(c, u.name || u.email, 'notendur', (
    <>
      <p><a class="back" href="/stjorn/notendur"><Icon name="chevronLeft" />Allir notendur</a></p>
      <h1>{u.name || u.email}</h1>
      <p class="lead">{u.email} · {u.last_login_at ? `Síðast á ferðinni ${dateTime(u.last_seen_at || u.last_login_at)} · Skráði sig síðast inn ${dateLong(u.last_login_at)}` : 'Hefur aldrei skráð sig inn'} · Lykilorð {u.has_password ? 'sett' : 'ekki sett'}</p>
      <form method="post" class="edit-form">
        <div class="form-grid">
          <div class="field"><label for="name">Nafn</label><input id="name" name="name" value={u.name} required /></div>
          <div class="field"><label for="phone">Sími</label><input id="phone" name="phone" type="tel" value={u.phone} placeholder="T.d. 483 4000" /></div>
          <div class="field"><label for="job_title">Starfsheiti</label><input id="job_title" name="job_title" value={u.job_title} list="job-titles" placeholder="T.d. Fjármálastjóri" /></div>
          <div class="field"><label for="role">Aðgangur</label>
            <AccessSelect roles={roles} value={accessValue(u)} disabled={self} />
            {self && <small class="help">Þú getur ekki breytt eigin aðgangi.</small>}</div>
          <div class="field"><label for="active">Staða</label>
            <select id="active" name="active" disabled={self}><option value="1" selected={!!u.active}>Virkur</option><option value="0" selected={!u.active}>Lokaður (getur ekki skráð sig inn)</option></select></div>
          {!self && <ExpiryField value={u.expires_at} />}
          <div class="field wide"><h2 class="sub-h">Lykilorð</h2></div>
          <PasswordFields />
        </div>
        <datalist id="job-titles">{JOB_TITLES.map((t) => <option value={t} />)}</datalist>
        <div class="form-actions"><button class="btn">Vista</button><a class="btn ghost cancel" href="/stjorn/notendur">Hætta við</a></div>
      </form>
      {!self && <section class="panel">
        <h2>Eyða notanda</h2>
        <p>Notandinn getur ekki lengur skráð sig inn. Efni sem hann hefur skrifað eða breytt helst á vefnum. Ef hann á aðeins að missa aðganginn tímabundið er betra að velja „Lokaður“ hér fyrir ofan.</p>
        <DeleteUser u={u} />
      </section>}
    </>
  ), { error: USER_ERRORS[c.req.query('villa') ?? ''] });
});

const DeleteUser = ({ u, small }: { u: { id: number; name: string; email: string }; small?: boolean }) => (
  <form method="post" action={`/stjorn/notendur/${u.id}/eyda`} class="inline" data-confirm={`Eyða notandanum ${u.name || u.email}? Þetta er ekki hægt að afturkalla.`}>
    <button class={small ? 'btn small ghost danger' : 'btn danger'} aria-label={`Eyða ${u.name || u.email}`}>{small ? 'Eyða' : 'Eyða notanda'}</button>
  </form>
);

app.post('/notendur/:id{[0-9]+}/eyda', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const id = parseInt(c.req.param('id'), 10);
  const me = c.get('user')!;
  if (id === me.id) return c.redirect(`/stjorn/notendur?villa=sjalfur`);
  const u = await one<{ id: number; email: string; name: string; role: string; active: number }>(c.env.DB, 'SELECT id, email, name, role, active FROM users WHERE id = ?', id);
  if (!u) return c.notFound();
  if (u.role === 'admin' && u.active) {
    const admins = (await one<{ n: number }>(c.env.DB, "SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?", id))?.n ?? 0;
    if (!admins) return c.redirect(`/stjorn/notendur?villa=sidasti`);
  }
  // Innskráningar og opnar lotur fara með; efni sem notandinn bjó til helst (vísanir verða tómar)
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM login_tokens WHERE lower(email) = lower(?)').bind(u.email),
    c.env.DB.prepare('UPDATE athugasemdir SET user_id = NULL WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
  await logRevision(c.env.DB, 'users', id, (c.get('realUser') ?? me).id, 'delete', { name: u.name, email: u.email, role: u.role });
  return c.redirect('/stjorn/notendur?m=notanda-eytt');
});

app.post('/notendur/:id{[0-9]+}', async (c) => {
  const deny = adminOnly(c); if (deny) return deny;
  const id = parseInt(c.req.param('id'), 10);
  const u = await one<{ id: number; role: string; club_id: number | null; access_role_id: number | null; expires_at: string | null }>(c.env.DB, 'SELECT id, role, club_id, access_role_id, expires_at FROM users WHERE id = ?', id);
  if (!u) return c.notFound();
  const f = await c.req.formData();
  const self = id === c.get('user')!.id;
  const { pw, error } = readNewPassword(f);
  if (error) return c.redirect(`/stjorn/notendur/${id}?villa=${error}`);
  // Stjórnandi getur hvorki breytt eigin aðgangi né lokað honum
  const { role, roleId } = self ? { role: u.role, roleId: u.access_role_id } : await readAccess(c.env.DB, String(f.get('role') || ''));
  const expires = self ? u.expires_at : readExpiry(f);
  const clubId = null;
  const active = self ? 1 : f.get('active') === '0' ? 0 : 1;
  await run(c.env.DB, 'UPDATE users SET name = ?, phone = ?, job_title = ?, role = ?, club_id = ?, active = ?, access_role_id = ?, expires_at = ? WHERE id = ?',
    String(f.get('name') || '').trim().slice(0, 120), cleanPhone(f.get('phone')), String(f.get('job_title') || '').trim().slice(0, 80), role, clubId, active, roleId, expires, id);
  if (pw) {
    await run(c.env.DB, 'UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', await hashPassword(pw), id);
    if (self) await endOtherSessions(c, id); else await run(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?', id);
  }
  // Lokaður notandi er skráður út strax
  if (!active) await run(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?', id);
  return c.redirect('/stjorn/notendur?m=vistad');
});

// ---------- Breytingasaga ----------

app.get('/saga/:table/:id{[0-9]+}', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const table = c.req.param('table');
  const id = parseInt(c.req.param('id'), 10);
  const revs = await all<{ id: number; action: string; created_at: string; who: string | null; data: string }>(c.env.DB,
    'SELECT r.id, r.action, r.created_at, u.email AS who, r.data FROM revisions r LEFT JOIN users u ON u.id = r.user_id WHERE r.entity = ? AND r.entity_id = ? AND r.action != \'login\' ORDER BY r.id DESC LIMIT 100', table, id);
  const t = contentTypes.find((x) => x.table === table);
  const back = table === 'pages' ? `/stjorn/sidur/${id}` : t ? `/stjorn/${t.key}/${id}` : '/stjorn';
  return page(c, 'Breytingasaga', t?.key ?? 'sidur', (
    <>
      <h1>Breytingasaga</h1>
      <p><a class="back" href={back}><Icon name="chevronLeft" />Til baka</a></p>
      <table class="tbl">
        <thead><tr><th>Hvenær</th><th>Hver</th><th>Aðgerð</th><th>Útgáfa</th><th></th></tr></thead>
        <tbody>{revs.map((r, i) => {
          let d: Record<string, unknown> = {};
          try { d = JSON.parse(r.data); } catch { /* tómt */ }
          return (
            <tr>
              <td>{dateTime(r.created_at)}</td><td>{r.who ?? '—'}</td><td>{actionLabel(r.action)}</td>
              <td><details><summary>{String(d.title ?? d.name ?? 'Skoða')}</summary><div class="rev-preview">{plainText(String(d.body ?? d.description ?? ''), 600)}</div></details></td>
              <td>{i > 0 && r.action !== 'delete' && (
                <form method="post" action={`/stjorn/saga/${r.id}/endurheimta`} data-confirm="Endurheimta þessa útgáfu? Núverandi útgáfa geymist í sögunni.">
                  <button class="btn small ghost">Endurheimta</button>
                </form>
              )}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </>
  ));
});

app.post('/saga/:rev{[0-9]+}/endurheimta', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const db = c.env.DB;
  const rev = await one<{ entity: string; entity_id: number; data: string }>(db, 'SELECT entity, entity_id, data FROM revisions WHERE id = ?', c.req.param('rev'));
  if (!rev) return c.notFound();
  const data = JSON.parse(rev.data) as Record<string, unknown>;
  const allowed = rev.entity === 'pages'
    ? ['title', 'body', 'module', 'in_menu', 'status']
    : contentTypes.find((t) => t.table === rev.entity)?.fields.map((f) => f.name) ?? [];
  const cols = allowed.filter((k) => k in data);
  if (!cols.length) return c.redirect('/stjorn');
  await run(db, `UPDATE ${rev.entity} SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...cols.map((k) => data[k] as never), rev.entity_id);
  await logRevision(db, rev.entity, rev.entity_id, c.get('user')!.id, 'restore', data);
  const t = contentTypes.find((x) => x.table === rev.entity);
  return c.redirect((rev.entity === 'pages' ? `/stjorn/sidur/${rev.entity_id}` : `/stjorn/${t?.key}/${rev.entity_id}`) + '?m=endurheimt');
});

// ---------- Almennar efnistegundir ----------

export type RefOption = { id: number; label: string; group?: string; data?: Record<string, string> };

/** Mót og viðburðir til að tengja við: birt atriði síðustu tveggja ára og fram undan, auk þess sem þegar er tengt.
 *  Hverju fylgja heiti, dagsetning og grein svo formið geti fyllt þau út. */
// Úrslit: aðeins leikir og mót sem eru ekki komin með úrslit (hvorki staða á leiknum né úrslitafærsla tengd honum)
const NO_RESULT_YET = " AND coalesce(result, '') = '' AND NOT EXISTS (SELECT 1 FROM results r WHERE r.event_id = events.id OR (r.game_id IS NOT NULL AND r.game_id = events.game_id))";
async function eventOptions(db: D1Database, current?: number, onlyMot = false): Promise<RefOption[]> {
  const rows = await all<{ id: number; title: string; starts_at: string; sport: string; kind: string; result: string }>(db,
    `SELECT id, title, starts_at, sport, kind, result FROM events
     WHERE (status = 'published' AND starts_at >= date('now', '-2 years')${onlyMot ? " AND kind = 'mot'" : ''}${await hideGamesSql(db)}${onlyMot ? NO_RESULT_YET : ''}) OR id = ? ORDER BY starts_at DESC`, current ?? 0);
  const today = new Date().toISOString().slice(0, 10);
  const opt = (r: typeof rows[number], group: string): RefOption => ({
    id: r.id, group, label: `${dateLong(r.starts_at)} – ${r.title}${r.kind === 'vidburdur' ? ' (viðburður)' : ''}`,
    data: { title: r.title, date: r.starts_at.slice(0, 10), sport: r.sport || '', score: r.result || '' },
  });
  // Liðin mót fyrst (nýjast efst), svo það sem er fram undan (næst efst)
  return [
    ...rows.filter((r) => r.starts_at.slice(0, 10) <= today).map((r) => opt(r, onlyMot ? 'Liðin mót' : 'Liðin mót og viðburðir')),
    ...rows.filter((r) => r.starts_at.slice(0, 10) > today).reverse().map((r) => opt(r, 'Fram undan')),
  ];
}

async function refOptions(c: Context<AppEnv>, t: ContentType, row?: Partial<Row> | null) {
  const db = c.env.DB;
  const need = new Set(t.fields.map((f) => f.type));
  return {
    club: need.has('club') ? (await all<{ id: number; name: string }>(db, 'SELECT id, name FROM clubs ORDER BY name')).map((r) => ({ id: r.id, label: r.name })) : [],
    event: need.has('event') ? await eventOptions(db, Number(row?.event_id) || undefined, t.key === 'urslit') : [],
    result: need.has('result') ? (await all<{ id: number; title: string; date: string; score: string }>(db,
      "SELECT id, title, date, score FROM results WHERE (status = 'published' AND date >= date('now', '-2 years')) OR id = ? ORDER BY date DESC, id DESC LIMIT 400", Number(row?.result_id) || 0))
      .map((r) => ({ id: r.id, label: `${dateLong(r.date)} – ${r.title}${r.score ? ` (${r.score})` : ''}` })) : [],
    album: need.has('album') ? (await all<{ id: number; title: string; date: string }>(db, 'SELECT id, title, date FROM albums ORDER BY date DESC LIMIT 300')).map((r) => ({ id: r.id, label: `${dateLong(r.date)} – ${r.title}` })) : [],
  };
}

function visibleFields(t: ContentType, user: User): Field[] {
  return t.fields.filter((f) => isStaff(user) || !f.staffOnly);
}

/** Má notandinn skoða / breyta þessari færslu? */
function canEdit(t: ContentType, user: User, row: Row | null): boolean {
  if (isStaff(user)) return true;
  if (t.clubOwnRecord) return !!row && row.id === user.club_id;
  if (t.clubManage) return !row || row.club_id === user.club_id;
  if (!t.clubSubmit) return false;
  if (!row) return true; // nýtt innsent efni
  return row.club_id === user.club_id && row.status !== 'published';
}

// ---------- Óskalistar: hvaða plöntur gestir merkja við ----------

const WISH_PERIODS: Record<string, [string, string | null]> = { '30': ['Síðustu 30 dagar', '-30 days'], '7': ['Síðustu 7 dagar', '-7 days'], '365': ['Síðasta ár', '-365 days'], alls: ['Frá upphafi', null] };

app.get('/oskalistar', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const period = c.req.query('timabil') && c.req.query('timabil')! in WISH_PERIODS ? c.req.query('timabil')! : '30';
  const [label, since] = WISH_PERIODS[period];
  const cat = c.req.query('flokkur') && c.req.query('flokkur')! in PLANT_CATEGORIES ? c.req.query('flokkur')! : '';
  const where = cat ? 'AND p.category = ?' : '';
  const rows = await all<{ id: number; name: string; slug: string; category: string; image: string; in_stock: string; now: number; adds: number }>(c.env.DB,
    `SELECT p.id, p.name, p.slug, p.category, p.image, p.in_stock,
       SUM(w.delta) AS now,
       SUM(CASE WHEN w.delta > 0 ${since ? "AND w.created_at >= datetime('now', ?)" : ''} THEN 1 ELSE 0 END) AS adds
     FROM wishlist_events w JOIN plants p ON p.id = w.plant_id
     WHERE 1 = 1 ${where}
     GROUP BY p.id HAVING adds > 0 OR now > 0
     ORDER BY adds DESC, now DESC, p.name COLLATE NOCASE LIMIT 100`, ...(since ? [since] : []), ...(cat ? [cat] : []));
  const totals = await one<{ adds: number; plants: number }>(c.env.DB,
    `SELECT count(*) AS adds, count(DISTINCT plant_id) AS plants FROM wishlist_events WHERE delta > 0 ${since ? "AND created_at >= datetime('now', ?)" : ''}`, ...(since ? [since] : []));
  const byCat = await all<{ category: string; adds: number }>(c.env.DB,
    `SELECT p.category, count(*) AS adds FROM wishlist_events w JOIN plants p ON p.id = w.plant_id WHERE w.delta > 0 ${since ? "AND w.created_at >= datetime('now', ?)" : ''} GROUP BY p.category ORDER BY adds DESC`, ...(since ? [since] : []));
  const max = Math.max(1, ...rows.map((r) => r.adds));
  return page(c, 'Vinsælast á óskalistum', 'oskalistar', (
    <>
      <h1>Vinsælast á óskalistum</h1>
      <p class="lead">Gestir vefsins geta merkt við plöntur með hjarta og safnað þeim á óskalista. Hér sést hvaða plöntur eru oftast merktar. Engar persónuupplýsingar eru skráðar, aðeins hvaða planta var merkt og hvenær.</p>
      <form method="get" class="toolbar filter-bar">
        <div class="fb-field"><label for="timabil">Tímabil</label><select id="timabil" name="timabil" data-autosubmit>{Object.entries(WISH_PERIODS).map(([k, [l]]) => <option value={k} selected={k === period}>{l}</option>)}</select></div>
        <div class="fb-field"><label for="flokkur">Flokkur</label><select id="flokkur" name="flokkur" data-autosubmit><option value="">Allir flokkar</option>{Object.entries(PLANT_CATEGORIES).map(([k, l]) => <option value={k} selected={k === cat}>{l}</option>)}</select></div>
        <noscript><button class="btn">Sía</button></noscript>
      </form>
      <div class="stats">
        <div><b>{totals?.adds ?? 0}</b><span>merkingar · {label.toLowerCase()}</span></div>
        <div><b>{totals?.plants ?? 0}</b><span>ólíkar plöntur merktar</span></div>
        {byCat[0] && <div><b>{PLANT_CATEGORIES[byCat[0].category] ?? '—'}</b><span>vinsælasti flokkurinn</span></div>}
      </div>
      {rows.length === 0 ? <p class="muted">Engar plöntur hafa verið merktar á þessu tímabili.</p> : (
        <table class="tbl">
          <thead><tr><th>#</th><th>Planta</th><th>Flokkur</th><th>Merkingar · {label.toLowerCase()}</th><th>Á óskalistum núna</th><th></th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr>
              <td class="muted">{i + 1}</td>
              <td><a href={`/stjorn/plontur/${r.id}`}><strong>{r.name}</strong></a>{r.in_stock === 'til' && <span class="muted small"> · Til núna</span>}</td>
              <td>{PLANT_CATEGORIES[r.category] ?? '—'}</td>
              <td><span class="wish-bar"><i style={`width:${Math.round((r.adds / max) * 100)}%`}></i></span> {r.adds}</td>
              <td>{Math.max(0, r.now)}</td>
              <td class="row-actions"><a class="btn small ghost" href={`/stjorn/plontur/${r.id}`}>Breyta</a></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p class="muted small">„Á óskalistum núna“ er fjöldi merkinga að frádregnum þeim sem hafa verið teknar af listum. Sami gestur getur aðeins haft hverja plöntu einu sinni á sínum lista.</p>
    </>
  ));
});

app.get('/:type', async (c) => {
  const t = getType(c.req.param('type'));
  if (!t) return c.notFound();
  const user = c.get('user')!;
  if (!isStaff(user)) {
    if (t.clubOwnRecord) return c.redirect(`/stjorn/${t.key}/${user.club_id ?? 0}`);
    if (!t.clubSubmit && !t.clubManage) return c.text('Þú hefur ekki aðgang að þessu.', 403);
  }
  const q = (c.req.query('q') || '').trim();
  const status = c.req.query('stada') || '';
  const pageNo = Math.max(1, parseInt(c.req.query('s') || '1', 10) || 1);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q) searchWhere(t.searchFields, q, where, params);
  // Tvítekningar sem voru faldar við flutning af gamla vefnum sjást aðeins ef beðið er um þær
  const DUP = "(status = 'draft' AND (review_note LIKE 'Tvískráð%' OR review_note LIKE 'Tvítekin%'))";
  if (status === 'tvitekid' && t.status) where.push(DUP);
  else if (status && t.status) { where.push('status = ?'); params.push(status); }
  if (status !== 'tvitekid' && t.status && (t.table === 'events' || t.table === 'news')) where.push('NOT ' + DUP);
  if (!isStaff(user)) { where.push('club_id = ?'); params.push(user.club_id ?? 0); }
  // Leikir frá sérsamböndum sjást ekki í vefumsjón þegar viðbótin er óvirk
  if (t.table === 'events' && (await hideGamesSql(c.env.DB))) where.push(NO_FED_GAMES());
  // Síur (t.d. flokkur og ár): valkostir úr skilgreiningu reitsins eða gildum sem eru til í töflunni
  const filterVals: Record<string, string> = {};
  const filterOpts: Record<string, [string, string][]> = {};
  // Deildaraðgangur sér aðeins eigin deild: deildasía og deildardálkur eiga ekki við
  const clubCol = (field: string) => t.fields.find((f) => f.name === field)?.type === 'club';
  const filters = (t.filters ?? []).filter((fl) => isStaff(user) || !clubCol(fl.field));
  const columns = t.listColumns.filter((col) => isStaff(user) || col.format !== 'club');
  for (const fl of filters) {
    // Uppruni leikja og viðburða: sérsambönd, Abler eða skráð í vefumsjón (ekki dálkur heldur reiknað úr game_id)
    if (fl.field === 'uppruni') {
      const SRC: Record<string, [string, string]> = {
        sersamband: ['Sérsambönd (KKÍ, KSÍ, BLÍ)', "game_id IS NOT NULL AND game_id NOT LIKE 'abler:%'"],
        abler: ['Abler', "game_id LIKE 'abler:%'"],
        vefumsjon: ['Skráð í vefumsjón', 'game_id IS NULL'],
      };
      filterOpts.uppruni = Object.entries(SRC).map(([k, [l]]) => [k, l]);
      const val = c.req.query('uppruni') ?? '';
      if (SRC[val]) { filterVals.uppruni = val; where.push(SRC[val][1]); }
      continue;
    }
    const def = t.fields.find((f) => f.name === fl.field);
    const present = (await all<{ v: string }>(c.env.DB, `SELECT DISTINCT ${fl.field} AS v FROM ${t.table} WHERE ${fl.field} IS NOT NULL AND ${fl.field} <> '' ORDER BY ${fl.field} ${fl.field === 'year' ? 'DESC' : ''}`)).map((r) => String(r.v));
    const clubNames = def?.type === 'club' ? new Map((await all<{ id: number; name: string }>(c.env.DB, 'SELECT id, name FROM clubs')).map((r) => [String(r.id), r.name])) : null;
    filterOpts[fl.field] = present.map((v) => [v, clubNames?.get(v) ?? def?.options?.[v] ?? v]);
    const val = c.req.query(fl.field) ?? '';
    if (val && present.includes(val)) { filterVals[fl.field] = val; where.push(`${fl.field} = ?`); params.push(val); }
  }
  // Dráttarröðun: aðeins þegar allur listinn sést (engin leit eða sía)
  const dragging = !!t.dragSort && !q && !Object.keys(filterVals).length && pageNo === 1;
  const per = dragging ? 1000 : 50;
  const rows = await all<Row>(c.env.DB, `SELECT * FROM ${t.table} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${t.order} LIMIT ? OFFSET ?`, ...params, per + 1, (pageNo - 1) * per);
  const clubMap = t.listColumns.some((col) => col.format === 'club')
    ? new Map((await all<{ id: number; name: string }>(c.env.DB, 'SELECT id, name FROM clubs')).map((r) => [r.id, r.name])) : null;
  const fmt = (col: ContentType['listColumns'][number], r: Row): Child => {
    const v = r[col.field];
    if (col.format === 'club') return clubMap?.get(Number(v)) ?? (t.table === 'sponsors' ? 'Félagið í heild' : '—');
    if (col.format === 'status') return <StatusPill status={String(v)} />;
    // Leikir frá sérsamböndum (sóttir sjálfkrafa) eða skráð handvirkt í vefumsjón
    if (col.format === 'source') return !v ? <span class="muted">Skráð í vefumsjón</span> : String(v).startsWith('abler:') ? 'Abler' : `Vefur ${String(r.organizer || 'sérsambands')}`;
    if (col.format === 'date') return v ? dateLong(String(v)) : '—';
    if (col.format === 'datetime') return v ? dateTime(String(v)) : '—';
    if (col.format === 'option') return t.fields.find((f) => f.name === col.field)?.options?.[String(v)] ?? String(v ?? '');
    return String(v ?? '');
  };
  const qs = (extra: Record<string, string>) => '?' + new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { stada: status } : {}), ...filterVals, ...extra });
  // Leikir: staða miðasölu á MyTicket (sama game_id), ef vefurinn er tengdur
  const mt = t.table === 'events' && (await featureFlags(c.env.DB)).myticket ? await mtGames(c.env, await mtConnection(c.env.DB)) : null;
  const mtCell = (r: Row): Child => {
    if (!r.game_id || String(r.game_id).startsWith('abler:')) return <span class="muted">—</span>;
    const e = mt!.get(String(r.game_id)), st = mtStatus(e);
    return <a class={'mt-sale ' + (st.on ? 'on' : 'off')} href="/stjorn/myticket?s=vidburdir">{st.on ? st.label : e ? st.label : 'Setja í sölu'}</a>;
  };
  return page(c, t.label, t.key, (
    <>
      {t.key === 'auglysingar' ? (
        <>
          <div class="title-row"><h1>Auglýsingar</h1><a class="btn" href="/stjorn/auglysingar/nytt">Skrá auglýsingu</a></div>
          <p class="lead">Auglýsingar birtast á forsíðunni: borðar þvert yfir síðuna og dálkur meðfram henni á breiðum skjám. Veldu pláss og hladdu upp mynd í stærðinni sem plássið gefur upp. Ef fleiri en ein auglýsing er í sama plássi birtist ein af handahófi.</p>
        </>
      ) : t.key === 'styrktaradilar' ? (
        // Samstarfsaðilar (ekki í valmynd hjá Flóru): merki neðst á öllum síðum ef einhver eru skráð
        <>
          <div class="title-row"><h1>Samstarfsaðilar</h1><a class="btn" href="/stjorn/styrktaradilar/nytt">Skrá samstarfsaðila</a></div>
          <p class="lead">Merki samstarfsaðila birtast neðst á öllum síðum vefsins, í þeirri röð sem hér er.</p>
        </>
      ) : (
        <>
          <div class="title-row"><h1>{t.key === 'myndasofn' && isStaff(user) ? 'Myndir og skjöl' : t.label}</h1><a class="btn" href={`/stjorn/${t.key}/nytt`}>{isStaff(user) || t.clubManage ? `Skrá ${t.singular}` : `Senda inn ${t.singular}`}</a></div>
          {t.key === 'myndasofn' && <MediaTabs user={user} on="myndasofn" />}
        </>
      )}
      <form method="get" class="toolbar filter-bar">
        <div class="fb-field"><label for="tb-q">Leit</label><input id="tb-q" name="q" type="search" value={q} placeholder={`Leita í ${t.label.toLowerCase()}…`} /></div>
        {filters.map((fl) => (
          <div class="fb-field"><label for={'tb-' + fl.field}>{fl.label}</label>
            <select id={'tb-' + fl.field} name={fl.field} data-autosubmit>
              <option value="">{fl.field === 'year' ? 'Öll ár' : `Allt`}</option>
              {filterOpts[fl.field].map(([v, l]) => <option value={v} selected={filterVals[fl.field] === v}>{l}</option>)}
            </select>
          </div>
        ))}
        {t.status && (
          <div class="fb-field"><label for="tb-stada">Staða</label>
            <select id="tb-stada" name="stada" data-autosubmit>
              <option value="">Allar stöður</option>
              {Object.entries(STATUS_LABELS).map(([k, l]) => <option value={k} selected={k === status}>{l}</option>)}
              {(t.table === 'events' || t.table === 'news') && <option value="tvitekid" selected={status === 'tvitekid'}>Tvítekið (falið)</option>}
            </select>
          </div>
        )}
        <button class="btn">Sía</button>
      </form>
      {dragging && <p class="muted small sort-hint">Dragðu línu í handfanginu <span aria-hidden="true">⋮⋮</span> til að breyta röðinni, eða notaðu örvarnar. Röðin vistast strax og birtist eins á vefnum. <span role="status" data-sort-status></span></p>}
      <table class="tbl">
        <thead><tr>{dragging && <th class="drag-col"><span class="sr">Röð</span></th>}{columns.map((col) => <th>{col.label}</th>)}{mt && <th>Miðasala</th>}</tr></thead>
        <tbody data-sortable={dragging ? `/stjorn/${t.key}/rod` : undefined}>
          {rows.slice(0, per).map((r) => (
            <tr data-id={dragging ? String(r.id) : undefined} draggable={dragging ? 'true' : undefined}>
              {dragging && <td class="drag-col"><span class="drag-handle" title="Dragðu til að raða" aria-hidden="true">⋮⋮</span>
                <button type="button" class="sort-btn" data-move="-1" aria-label={`Færa ${String(r[t.titleField] ?? '')} upp`}>↑</button>
                <button type="button" class="sort-btn" data-move="1" aria-label={`Færa ${String(r[t.titleField] ?? '')} niður`}>↓</button></td>}
              {columns.map((col, i) => <td>{i === 0 ? <a href={`/stjorn/${t.key}/${r.id}`}><strong>{fmt(col, r)}</strong></a> : fmt(col, r)}</td>)}
              <td class="row-actions"><a class="btn small ghost" href={`/stjorn/${t.key}/${r.id}`}>Breyta</a></td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p class="muted">Ekkert fannst.</p>}
      <nav class="pager">
        {pageNo > 1 ? <a href={qs({ s: String(pageNo - 1) })}><Icon name="chevronLeft" />Fyrri</a> : <span></span>}
        <span>Síða {pageNo}</span>
        {rows.length > per ? <a href={qs({ s: String(pageNo + 1) })}>Næsta<Icon name="chevronRight" /></a> : <span></span>}
      </nav>
    </>
  ));
});

// Ný röð úr dráttarröðun: listi af auðkennum í réttri röð → sort 1, 2, 3 …
app.post('/:type/rod', async (c) => {
  const t = getType(c.req.param('type'));
  if (!t || !t.dragSort) return c.notFound();
  const user = c.get('user')!;
  // Deildaraðgangur má raða eigin færslum í töflum sem deildir sjá um (t.d. undirsíðum deildarinnar)
  if (!(t.clubManage && user.role === 'club')) { const deny = staffOnly(c); if (deny) return deny; }
  const body = await c.req.json<{ ids?: unknown[] }>().catch(() => ({ ids: [] as unknown[] }));
  const ids = (body.ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) return c.json({ error: 'Engin röð' }, 400);
  if (!isStaff(user)) {
    const own = await one<{ n: number }>(c.env.DB, `SELECT count(*) AS n FROM ${t.table} WHERE club_id = ? AND id IN (${ids.map(() => '?').join(',')})`, user.club_id ?? 0, ...ids);
    if ((own?.n ?? 0) !== ids.length) return c.json({ error: 'Þú hefur ekki aðgang að þessu.' }, 403);
  }
  await c.env.DB.batch(ids.map((id, i) => c.env.DB.prepare(`UPDATE ${t.table} SET sort = ? WHERE id = ?`).bind(i + 1, id)));
  return c.json({ ok: true });
});

// Undirsíður deildar, sýndar á síðu deildarinnar í vefumsjón (flipar á síðu deildarinnar á vefnum)
// Æfingatafla deildarinnar á síðu deildarinnar í vefumsjón
const WEEKDAYS = ['', 'Mánudagur', 'Þriðjudagur', 'Miðvikudagur', 'Fimmtudagur', 'Föstudagur', 'Laugardagur', 'Sunnudagur'];
type PracticeAdminRow = { id: number; group_name: string; age: string; day: number; start_time: string; end_time: string; location: string; coach: string };
function ClubPractices({ rows, clubId }: { rows: PracticeAdminRow[]; clubId: number }) {
  return (
    <section class="panel" id="aefingatafla">
      <div class="title-row"><h2>Æfingatafla deildarinnar</h2><a class="btn" href={`/stjorn/aefingar/nytt?deild=${clubId}`}>Ný æfing</a></div>
      <p class="muted small">Birtist í flipanum „Æfingatafla“ á síðu deildarinnar og í sameiginlegri stundaskrá Hamars. Smelltu á hóp til að breyta eða eyða æfingu.</p>
      {rows.length ? (
        <table class="tbl">
          <thead><tr><th>Dagur</th><th>Tími</th><th>Hópur</th><th>Staður</th><th>Þjálfari</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr>
                <td>{WEEKDAYS[r.day] ?? ''}</td>
                <td>{r.start_time}{r.end_time && `–${r.end_time}`}</td>
                <td><a href={`/stjorn/aefingar/${r.id}?fra=deild`}><strong>{r.group_name}</strong></a>{r.age && <span class="muted small"> · {r.age}</span>}</td>
                <td>{r.location}</td>
                <td>{r.coach}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p class="muted">Engar æfingar skráðar enn.</p>}
    </section>
  );
}

type SubpageRow = { id: number; title: string; slug: string; status: string; updated_at: string };
function ClubSubpages({ pages, clubId, slug }: { pages: SubpageRow[]; clubId: number; slug: string }) {
  return (
    <section class="panel" id="undirsidur">
      <div class="title-row"><h2>Undirsíður deildarinnar</h2><a class="btn" href={`/stjorn/deildarsidur/nytt?deild=${clubId}`}>Ný undirsíða</a></div>
      <p class="muted small">Birtast sem flipar á síðu deildarinnar á eftir „Um deildina“, „Æfingatafla“, „Námskeið og skráning“ og „Leikir og viðburðir“. Síður í drögum sjást ekki á vefnum. Dragðu línu eða notaðu örvarnar til að breyta röðinni. <span role="status" data-sort-status></span></p>
      {pages.length ? (
        <table class="tbl">
          <thead><tr><th class="drag-col"><span class="sr">Röð</span></th><th>Undirsíða</th><th>Staða</th><th>Uppfært</th></tr></thead>
          <tbody data-sortable="/stjorn/deildarsidur/rod">
            {pages.map((p) => (
              <tr data-id={String(p.id)} draggable="true">
                <td class="drag-col"><span class="drag-handle" title="Dragðu til að raða" aria-hidden="true">⋮⋮</span>
                  <button type="button" class="sort-btn" data-move="-1" aria-label={`Færa ${p.title} upp`}>↑</button>
                  <button type="button" class="sort-btn" data-move="1" aria-label={`Færa ${p.title} niður`}>↓</button></td>
                <td><a href={`/stjorn/deildarsidur/${p.id}`}><strong>{p.title}</strong></a></td>
                <td><StatusPill status={p.status} /></td>
                <td>{dateTime(p.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p class="muted">Engar undirsíður enn.</p>}
    </section>
  );
}

async function editForm(c: Context<AppEnv>, t: ContentType, row: Partial<Row> | null, error?: string) {
  const user = c.get('user')!;
  const opts = await refOptions(c, t, row);
  const isNew = !row?.id;
  const status = String(row?.status ?? '');
  const title = isNew ? (isStaff(user) ? `Skrá ${t.singular}` : `Senda inn ${t.singular}`) : String(row![t.titleField] ?? '');
  const photos = t.table === 'albums' && row?.id ? await all<{ id: number; src: string; caption: string; sort: number }>(c.env.DB, 'SELECT * FROM photos WHERE album_id = ? ORDER BY sort, id', row.id) : [];
  // Önnur albúm sem hægt er að færa myndir í, flokkuð eftir ári
  const otherAlbums = t.table === 'albums' && row?.id ? await all<{ id: number; title: string; date: string | null }>(c.env.DB, 'SELECT id, title, date FROM albums WHERE id <> ? ORDER BY date DESC, id DESC', row.id) : [];
  // Albúm næst í tíma: birtast sem reitir sem hægt er að draga myndir á
  const nearAlbums = (() => {
    const d = String(row?.date ?? '');
    const t0 = d ? Date.parse(d.slice(0, 10)) : NaN;
    if (!Number.isFinite(t0)) return otherAlbums.slice(0, 8);
    return [...otherAlbums].filter((a) => a.date).sort((a, b) => Math.abs(Date.parse(a.date!.slice(0, 10)) - t0) - Math.abs(Date.parse(b.date!.slice(0, 10)) - t0)).slice(0, 8);
  })();
  const isPending = status === 'pending';
  // Opnað af síðu deildarinnar í vefumsjón: vistun, „Hætta við“ og eyðing fara aftur á deildina
  const fromClub = t.key === 'aefingar' && (c.req.query('fra') === 'deild' || !!c.req.query('deild'));
  const autoBoards = t.key === 'nefndir' && row?.auto === 'deildir'
    ? await all<{ club_id: number; name: string; page_id: number | null; people: string | null }>(c.env.DB,
      "SELECT c.id AS club_id, c.name, p.id AS page_id, p.people FROM clubs c LEFT JOIN club_pages p ON p.club_id = c.id AND p.kind = 'stjorn' ORDER BY c.name")
    : null;
  const practices = t.key === 'deildir' && row?.id ? await all<PracticeAdminRow>(c.env.DB, 'SELECT id, group_name, age, day, start_time, end_time, location, coach FROM practices WHERE club_id = ? ORDER BY day, start_time, group_name', row.id) : [];
  // Leikur úr leikjadagskránni: miðasalan á MyTicket (sama game_id)
  const mtGame = t.table === 'events' && row?.game_id && (await featureFlags(c.env.DB)).myticket
    ? await mtGames(c.env, await mtConnection(c.env.DB)).then((m) => (m ? { e: m.get(String(row.game_id)) } : null)) : null;
  // Hópar deildarinnar í Abler: deildin gefur þeim heiti á vefnum og felur gamla hópa
  const ablerGroups = t.key === 'deildir' && row?.id && row.abler_division_id && (await featureFlags(c.env.DB)).abler
    ? await ablerGroupRows(c.env.DB, ablerDivisionsOf(row as { abler_division_id: number; abler_extra_divisions: string })) : [];
  const subpages = t.key === 'deildir' && row?.id ? await all<SubpageRow>(c.env.DB, 'SELECT id, title, slug, status, updated_at FROM club_pages WHERE club_id = ? ORDER BY sort, title', row.id) : [];
  return page(c, title, t.key, (
    <>
      <div class="title-row">
        <h1>{title}</h1>
        {t.status && !isNew && <StatusPill status={status} />}
        {!isNew && t.publicUrl && (!t.status || status === 'published') && row?.status !== 'draft' && <a class="btn ghost" href={t.publicUrl(row as Row)} target="_blank">Skoða á vef</a>}
      </div>
      {row?.review_note && status === 'rejected' && <div class="flash err">Athugasemd frá stjórnanda: {String(row.review_note)}</div>}
      {isPending && user.role === 'admin' && (
        <section class="panel attention">
          <h2>Bíður samþykktar</h2>
          <p>Farðu yfir efnið, lagaðu ef þarf og vistaðu, og samþykktu svo eða hafnaðu.</p>
          <div class="approve-row">
            <form method="post" action={`/stjorn/${t.key}/${row!.id}/samthykkja`}><button class="btn">Samþykkja og birta</button></form>
            <form method="post" action={`/stjorn/${t.key}/${row!.id}/hafna`} class="reject-form">
              <input name="note" placeholder="Ástæða (send til sendanda)" aria-label="Ástæða höfnunar" />
              <button class="btn ghost">Hafna</button>
            </form>
          </div>
        </section>
      )}
      <form method="post" action={isNew ? `/stjorn/${t.key}/nytt` : `/stjorn/${t.key}/${row!.id}`} class="edit-form"
>
        {fromClub && <input type="hidden" name="fra" value="deild" />}
        <div class="form-grid">
          {t.slug && isStaff(user) && !isNew && (
            <div class="field"><label for="f_slug">Slóð</label><input id="f_slug" name="slug" value={String(row?.slug ?? '')} /></div>
          )}
          {visibleFields(t, user).filter((f) => (isNew || !f.createOnly) && !(autoBoards && f.type === 'people')).map((f) => <FieldInput f={f} value={row?.[f.name]} options={opts[f.type as 'club' | 'event' | 'result' | 'album']} />)}
        </div>
        <div class="form-actions">
          {isStaff(user) ? (
            t.status ? (
              <>
                <button class="btn" name="status" value="published">{status === 'published' ? 'Vista' : 'Birta'}</button>
                <button class="btn ghost" name="status" value="draft">{status === 'published' ? 'Taka úr birtingu' : 'Vista sem drög'}</button>
              </>
            ) : <button class="btn">Vista</button>
          ) : t.clubOwnRecord || t.clubManage ? <button class="btn">Vista</button> : (
            <>
              <button class="btn" name="status" value="pending">Senda til samþykktar</button>
              <button class="btn ghost" name="status" value="draft">Vista sem drög</button>
            </>
          )}
          {['news', 'events'].includes(t.table) && <button class="btn ghost" formaction={`/stjorn/${t.key}/${isNew ? 'forskoda' : `${row!.id}/forskoda`}`} formtarget="_blank" formnovalidate data-preview><Icon name="eye" />Forskoða</button>}
          {!isNew && isStaff(user) && <a class="btn ghost" href={`/stjorn/saga/${t.table}/${row!.id}`}>Breytingasaga</a>}
          <a class="btn ghost cancel" href={fromClub ? `/stjorn/deildir/${row?.club_id ?? user.club_id ?? 0}#aefingatafla` : t.key === 'deildarsidur' ? `/stjorn/deildir/${row?.club_id ?? user.club_id ?? 0}#undirsidur` : isStaff(user) || !t.clubOwnRecord ? `/stjorn/${t.key}` : '/stjorn'} data-back>Hætta við</a>
        </div>
      </form>
      {t.table === 'albums' && row?.id && (
        <section class="panel">
          <h2>Myndir í albúminu ({photos.length})</h2>
          {c.req.query('m') === 'fluttar' && c.req.query('til') && (
            <p class="moved-note">{c.req.query('n')} {c.req.query('n') === '1' ? 'mynd var færð' : 'myndir voru færðar'}. <a href={`/stjorn/myndasofn/${parseInt(c.req.query('til') ?? '0', 10)}`}>Opna albúmið sem þær fóru í</a></p>
          )}
          <div class="upload-drop" data-album={String(row.id)}>
            <p><strong>Dragðu myndir hingað</strong> eða <label class="linklike">veldu myndir<input type="file" accept="image/*" multiple hidden /></label>. Hægt er að velja margar í einu. Myndir eru minnkaðar sjálfkrafa.</p>
            <progress hidden max="100" value="0"></progress>
          </div>
          {photos.length > 0 && (
            <form method="post" action={`/stjorn/myndasofn/${row.id}/myndir`}>
              <div class="photo-grid">
                {photos.map((p, i) => (
                  <figure draggable="true" data-pid={String(p.id)}>
                    <img src={p.src} alt="" loading="lazy" draggable="false" />
                    <input type="hidden" name="id" value={String(p.id)} />
                    <div class="photo-fields">
                      <input class="photo-caption" name={`caption_${p.id}`} value={p.caption} placeholder="Myndatexti" aria-label={`Myndatexti myndar ${i + 1}`} />
                      <div class="photo-tools">
                        <label class="photo-order">Röð <input name={`sort_${p.id}`} type="number" step="any" value={String(i + 1)} aria-label={`Röð myndar ${i + 1}`} /></label>
                        <label class="check small"><input type="checkbox" name={`move_${p.id}`} value="1" data-move-pick /> Færa</label>
                        <label class="check small"><input type="checkbox" name={`delete_${p.id}`} value="1" /> Eyða</label>
                      </div>
                    </div>
                  </figure>
                ))}
              </div>
              <p class="help" data-reorder-hint hidden>Röðinni hefur verið breytt. Smelltu á „Vista myndatexta og röð“ til að vista hana.</p>
              <div class="form-actions"><button class="btn">Vista myndatexta og röð</button></div>
              {otherAlbums.length > 0 && (
                <div class="move-bar" data-move-bar>
                  <h3>Færa myndir í annað albúm</h3>
                  <p class="help">Dragðu mynd á albúm hér fyrir neðan, eða hakaðu við „Færa“ á myndunum, veldu albúm og smelltu á Færa. Ef dregin mynd er hökuð fara allar hakaðar myndir með. Myndirnar bætast aftast í hitt albúmið.</p>
                  {nearAlbums.length > 0 && (
                    <ul class="move-targets" aria-label="Albúm næst í tíma">
                      {nearAlbums.map((a) => <li data-drop-album={String(a.id)}><strong>{a.title}</strong><span>{a.date ? dateLong(a.date) : ''}</span></li>)}
                    </ul>
                  )}
                  <div class="move-row">
                    <label class="sr" for="move_to">Albúm</label>
                    <select id="move_to" name="move_to">
                      <option value="">Veldu albúm…</option>
                      {[...new Set(otherAlbums.map((a) => (a.date ?? '').slice(0, 4) || 'Án ártals'))].map((y) => (
                        <optgroup label={y}>{otherAlbums.filter((a) => ((a.date ?? '').slice(0, 4) || 'Án ártals') === y).map((a) => <option value={String(a.id)}>{a.title}</option>)}</optgroup>
                      ))}
                    </select>
                    <button class="btn ghost" name="action" value="move" data-move-btn>Færa valdar myndir</button>
                    <span class="muted small" data-move-count></span>
                  </div>
                </div>
              )}
            </form>
          )}
        </section>
      )}
      {!isNew && (isStaff(user) || t.clubManage) && (
        <form method="post" action={`/stjorn/${t.key}/${row!.id}/eyda`} class="danger-zone" data-confirm={`Eyða þessu (${t.singular})? Afrit geymist í breytingasögu.`}>
          {fromClub && <input type="hidden" name="fra" value="deild" />}
          <button class="btn danger small">Eyða</button>
        </form>
      )}
    </>
  ), { error });
}

app.get('/:type/nytt', async (c) => {
  const t = getType(c.req.param('type'));
  if (!t) return c.notFound();
  const user = c.get('user')!;
  if (!canEdit(t, user, null) || (t.clubOwnRecord && !isStaff(user))) return c.text('Þú hefur ekki aðgang að þessu.', 403);
  const defaults: Partial<Row> = {};
  for (const f of t.fields) if (f.type === 'select' && f.options) defaults[f.name] = Object.keys(f.options)[0];
  if (t.dateField === 'date') defaults.date = new Date().toISOString().slice(0, 10);
  // Höfundur er sjálfgefið sá sem er innskráður; hægt er að breyta honum í forminu
  const me = c.get('realUser') ?? user;
  if (t.fields.some((f) => f.name === 'author') && me.name) defaults.author = me.name;
  const deild = Number(c.req.query('deild'));
  if (t.fields.some((f) => f.name === 'club_id') && deild > 0) defaults.club_id = deild;
  return editForm(c, t, defaults);
});

app.get('/:type/:id{[0-9]+}', async (c) => {
  const t = getType(c.req.param('type'));
  if (!t) return c.notFound();
  const row = await one<Row>(c.env.DB, `SELECT * FROM ${t.table} WHERE id = ?`, c.req.param('id'));
  const user = c.get('user')!;
  if (!row) return t.clubOwnRecord && !isStaff(user) ? c.text('Aðgangurinn þinn er ekki tengdur við félag. Hafðu samband við aðalstjórn.', 404) : c.notFound();
  if (!canEdit(t, user, row)) {
    if (!isStaff(user) && row.club_id === user.club_id) return editFormReadOnly(c, t, row);
    return c.text('Þú hefur ekki aðgang að þessu.', 403);
  }
  return editForm(c, t, row);
});

async function editFormReadOnly(c: Context<AppEnv>, t: ContentType, row: Row) {
  return page(c, String(row[t.titleField]), t.key, (
    <>
      <div class="title-row"><h1>{String(row[t.titleField])}</h1><StatusPill status={String(row.status)} /></div>
      <p>Þetta efni hefur verið birt. Hafðu samband við starfsfólk Flóru ef breyta þarf því.</p>
      {t.publicUrl && <p><a class="btn" href={t.publicUrl(row)} target="_blank">Skoða á vef</a></p>}
    </>
  ));
}

function readFields(t: ContentType, user: User, f: FormData, isNew = true): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of visibleFields(t, user).filter((x) => isNew || !x.createOnly)) {
    const raw = f.get(field.name);
    const v = raw === null ? '' : String(raw).trim();
    switch (field.type) {
      case 'text': data[field.name] = t.table === 'clubs' && field.name === 'kennitala' ? fmtKennitala(v) : t.table === 'clubs' && field.name === 'bank_account' ? fmtBankAccount(v)
        : (t.table === 'events' && field.name === 'result') || (t.table === 'results' && field.name === 'score') ? scoreText(v) || v : v; break;
      case 'richtext': data[field.name] = sanitizeHtml(v); break;
      case 'number': data[field.name] = v === '' ? 0 : parseInt(v, 10) || 0; break;
      case 'club': case 'event': case 'result': case 'album': data[field.name] = v ? parseInt(v, 10) : null; break;
      case 'datetime': data[field.name] = v ? (v.length === 10 ? v : v.replace('T', ' ').slice(0, 16) + ':00') : null; break;
      case 'date': data[field.name] = v ? v.slice(0, 10) : null; break;
      case 'select': data[field.name] = field.options && v in field.options ? v : Object.keys(field.options ?? { '': '' })[0]; break;
      case 'people': {
        const col = (k: string) => f.getAll('people_' + k).map((x) => String(x).trim());
        const names = col('name'), role = col('role'), address = col('address'), phone = col('phone'), email = col('email'), group = col('group');
        data[field.name] = JSON.stringify(names.map((name, i) => ({ role: role[i] ?? '', name, address: address[i] ?? '', phone: phone[i] ?? '', email: (email[i] ?? '').toLowerCase(), ...(group[i] ? { group: group[i] } : {}) })).filter((p) => p.name));
        break;
      }
      case 'multiselect': data[field.name] = f.getAll(field.name).map((x) => String(x).trim()).filter(Boolean).join(', '); break;
      case 'url': data[field.name] = ownPath(v && !/^(https?:|mailto:|\/)/.test(v) ? 'https://' + v : v); break;
      default: data[field.name] = v;
    }
  }
  return data;
}

async function saveItem(c: Context<AppEnv>, t: ContentType, id: number | null) {
  const db = c.env.DB;
  const user = c.get('user')!;
  const existing = id ? await one<Row>(db, `SELECT * FROM ${t.table} WHERE id = ?`, id) : null;
  if (id && !existing) return c.notFound();
  if (!canEdit(t, user, existing) || (!id && t.clubOwnRecord && !isStaff(user))) return c.text('Þú hefur ekki aðgang að þessu.', 403);
  const f = await c.req.formData();
  const data = readFields(t, user, f, !id);
  // Word-skjal (.docx): textinn er lesinn úr skjalinu svo það opnist á vefnum, nema texti hafi verið skrifaður
  if (t.table === 'documents') {
    const file = String(data.file ?? '');
    const newFile = file !== String(existing?.file ?? '');
    const typed = String(data.content ?? '').replace(/<[^>]*>|&nbsp;/g, '').trim();
    // Aðeins skrár úr myndasafninu; aldrei lokaðar skrár (private/, t.d. viðhengi umsókna)
    const key = file.startsWith('/media/') ? decodeURIComponent(file.slice('/media/'.length)) : '';
    if (/\.docx$/i.test(file) && key && !key.startsWith('private/') && !key.includes('..') && (newFile || !typed)
      && await one(db, 'SELECT 1 FROM media WHERE key = ?', key)) {
      const obj = await c.env.MEDIA.get(key);
      const html = obj ? await docxToHtml(await obj.arrayBuffer()) : '';
      if (html) data.content = sanitizeHtml(html);
    }
  }
  if (t.clubManage && !isStaff(user)) data.club_id = user.club_id;
  const missing = t.fields.filter((x) => x.required && visibleFields(t, user).includes(x) && !data[x.name]);
  if (missing.length) return editForm(c, t, { ...existing, ...data }, `Fylla þarf út: ${missing.map((m) => m.label).join(', ')}`);
  if (data.ends_at && data.starts_at && String(data.ends_at) < String(data.starts_at)) {
    return editForm(c, t, { ...existing, ...data }, 'Lokatími getur ekki verið á undan upphafstíma.');
  }

  let action = id ? 'update' : 'create';
  if (t.status) {
    const wanted = String(f.get('status') || 'draft');
    if (isStaff(user)) {
      data.status = wanted === 'published' ? 'published' : 'draft';
      if (existing?.status === 'pending' && wanted === 'published' && user.role !== 'admin') data.status = 'pending';
    } else {
      data.status = wanted === 'pending' ? 'pending' : 'draft';
      data.club_id = user.club_id;
      if (data.status === 'pending') action = 'submit';
    }
    if (t.table === 'news' && data.status === 'published' && !data.published_at) data.published_at = existing?.published_at || nowIso();
    if (t.table === 'news' && !isStaff(user)) data.kind = existing?.kind ?? 'frett';
  }
  if (t.slug) {
    const wantSlug = isStaff(user) && f.get('slug') ? String(f.get('slug')) : existing?.slug ? String(existing.slug) : String(data[t.titleField]);
    data.slug = await uniqueSlug(db, t.table, wantSlug, id ?? undefined, t.slugScope ? { column: t.slugScope, value: data[t.slugScope] ?? existing?.[t.slugScope] } : undefined);
  }
  // Ný færsla í lista sem raðað er með því að draga fer aftast
  if (t.dragSort && !id) data.sort = ((await one<{ s: number }>(db, `SELECT coalesce(max(sort), 0) + 1 AS s FROM ${t.table}`))?.s ?? 1);
  const cols = Object.keys(data);
  const hasUpdated = ['plants', 'news', 'events', 'results', 'practices', 'club_pages', 'clubs', 'committees', 'documents', 'sponsors', 'albums'].includes(t.table);
  if (id) {
    await run(db, `UPDATE ${t.table} SET ${cols.map((k) => `${k} = ?`).join(', ')}${hasUpdated ? ", updated_at = datetime('now')" : ''} WHERE id = ?`, ...cols.map((k) => data[k] as never), id);
    // Greiðsluupplýsingar deildar eru notaðar við útborgun úr sjóðum: aðalstjórn fær póst þegar þeim er breytt
    if (t.table === 'clubs' && existing && (['kennitala', 'bank_account'] as const).some((k) => k in data && String(data[k] ?? '') !== String(existing[k] ?? ''))) {
      const line = (k: string, label: string) => `${label}: ${String(existing[k] ?? '') || '(tómt)'} → ${String(data[k] ?? '') || '(tómt)'}`;
      c.executionCtx.waitUntil(notifyAdmins(c.env, `Greiðsluupplýsingum breytt: ${existing.name}`,
        `${user.name || user.email} breytti greiðsluupplýsingum ${existing.name}.\n\n${line('kennitala', 'Kennitala')}\n${line('bank_account', 'Bankareikningur')}\n\nStaðfestu breytinguna áður en greitt er út: ${c.env.SITE_URL}/stjorn/deildir/${id}`).catch(() => {}));
    }
  } else {
    const extra = t.clubSubmit ? { created_by: user.id } : {};
    const all = { ...data, ...extra };
    const keys = Object.keys(all);
    const r = await run(db, `INSERT INTO ${t.table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => all[k as keyof typeof all] as never));
    id = Number(r.meta.last_row_id);
  }
  await logRevision(db, t.table, id, user.id, action, data);
  // Úrslit leiks: staða sem er skráð á úrslitafærslu leiks úr leikjadagskránni fer líka á leikinn, og staða sem er skráð
  // á leikinn fer á úrslitasíðuna (syncResults býr til eða uppfærir færsluna þar)
  if (t.table === 'results' && existing?.game_id && 'score' in data) await run(db, 'UPDATE events SET result = ? WHERE game_id = ?', String(data.score ?? ''), existing.game_id as string);
  if (t.table === 'events' || (t.table === 'results' && existing?.game_id)) await syncResults(db);
  if (action === 'submit') {
    const club = await one<{ name: string }>(db, 'SELECT name FROM clubs WHERE id = ?', user.club_id ?? 0);
    await notifyAdmins(c.env, `Nýtt efni bíður samþykktar: ${data[t.titleField]}`,
      `${user.name || user.email} (${club?.name ?? 'deild'}) sendi inn ${t.singular}:\n\n${data[t.titleField]}\n\nFarðu yfir það hér: ${c.env.SITE_URL}/stjorn/${t.key}/${id}`);
  }
  const msg = action === 'submit' ? 'sent' : data.status === 'published' ? 'birt' : 'vistad';
  // Enskur vefur: birt efni þýtt strax
  if (t.publicUrl && (!t.status || data.status === 'published')) await warmAfterSave(c, t.publicUrl({ ...existing, ...data, id }));
  return c.redirect(`/stjorn/${t.key}/${id}?m=${msg}${f.get('fra') === 'deild' ? '&fra=deild' : ''}`);
}

// Forskoðun fréttar eða viðburðar úr óvistuðu formi (opnast í nýjum flipa, ekkert er vistað)
const PREVIEW_TABLES = ['news', 'events'];
async function previewItem(c: Context<AppEnv>, t: ContentType, id: number | null) {
  if (!PREVIEW_TABLES.includes(t.table)) return c.notFound();
  const user = c.get('user')!;
  const existing = id ? await one<Row>(c.env.DB, `SELECT * FROM ${t.table} WHERE id = ?`, id) : null;
  if (id && !existing) return c.notFound();
  if (!canEdit(t, user, existing)) return c.text('Þú hefur ekki aðgang að þessu.', 403);
  const data = readFields(t, user, await c.req.formData(), !id);
  return previewPage(c, t.table, { ...(existing ?? {}), ...data, id: id ?? 0, club_id: data.club_id ?? existing?.club_id ?? user.club_id ?? null });
}
app.post('/:type/forskoda', async (c) => {
  const t = getType(c.req.param('type'));
  return t ? previewItem(c, t, null) : c.notFound();
});
app.post('/:type/:id{[0-9]+}/forskoda', async (c) => {
  const t = getType(c.req.param('type'));
  return t ? previewItem(c, t, parseInt(c.req.param('id'), 10)) : c.notFound();
});

app.post('/:type/nytt', async (c) => {
  const t = getType(c.req.param('type'));
  return t ? saveItem(c, t, null) : c.notFound();
});
app.post('/:type/:id{[0-9]+}', async (c) => {
  const t = getType(c.req.param('type'));
  return t ? saveItem(c, t, parseInt(c.req.param('id'), 10)) : c.notFound();
});

app.post('/:type/:id{[0-9]+}/eyda', async (c) => {
  const t = getType(c.req.param('type'));
  if (!t) return c.notFound();
  const id = parseInt(c.req.param('id'), 10);
  const row = await one<Row>(c.env.DB, `SELECT * FROM ${t.table} WHERE id = ?`, id);
  if (!row) return c.notFound();
  // Deildaraðgangur má eyða færslum eigin deildar í töflum sem deildir sjá um (t.d. æfingum)
  if (!(t.clubManage && canEdit(t, c.get('user')!, row))) { const deny = staffOnly(c); if (deny) return deny; }
  await logRevision(c.env.DB, t.table, id, c.get('user')!.id, 'delete', row);
  await run(c.env.DB, `DELETE FROM ${t.table} WHERE id = ?`, id);
  if (t.key === 'deildarsidur') return c.redirect(`/stjorn/deildir/${row.club_id}?m=eytt#undirsidur`);
  if (t.key === 'aefingar' && (await c.req.formData().catch(() => null))?.get('fra') === 'deild') return c.redirect(`/stjorn/deildir/${row.club_id}?m=eytt#aefingatafla`);
  return c.redirect(`/stjorn/${t.key}?m=eytt`);
});

async function review(c: Context<AppEnv>, approve: boolean) {
  const t = getType(c.req.param('type') ?? '');
  if (!t || !t.clubSubmit) return c.notFound();
  const deny = adminOnly(c); if (deny) return deny;
  const db = c.env.DB;
  const id = parseInt(c.req.param('id') ?? '0', 10);
  const row = await one<Row>(db, `SELECT t.*, u.email AS submitter FROM ${t.table} t LEFT JOIN users u ON u.id = t.created_by WHERE t.id = ?`, id);
  if (!row) return c.notFound();
  const note = approve ? '' : String((await c.req.formData()).get('note') || '').trim();
  if (approve) {
    await run(db, `UPDATE ${t.table} SET status = 'published', review_note = ''${t.table === 'news' ? ", published_at = coalesce(published_at, datetime('now'))" : ''} WHERE id = ?`, id);
  } else {
    await run(db, `UPDATE ${t.table} SET status = 'rejected', review_note = ? WHERE id = ?`, note, id);
  }
  await logRevision(db, t.table, id, c.get('user')!.id, approve ? 'approve' : 'reject', { title: row[t.titleField], note });
  if (row.submitter) {
    await sendMail(c.env, String(row.submitter), approve ? `Birt á vef Flóru: ${row[t.titleField]}` : `Ekki birt á vef Flóru: ${row[t.titleField]}`,
      approve
        ? `Efnið sem þú sendir inn hefur verið samþykkt og birt:\n\n${row[t.titleField]}\n${c.env.SITE_URL}${t.publicUrl?.(row) ?? ''}`
        : `Efnið sem þú sendir inn var ekki birt:\n\n${row[t.titleField]}\n\nAthugasemd: ${note || '(engin)'}\n\nÞú getur lagað það og sent aftur: ${c.env.SITE_URL}/stjorn/${t.key}/${id}`);
  }
  return c.redirect(`/stjorn/${t.key}/${id}?m=${approve ? 'samthykkt' : 'hafnad'}`);
}
app.post('/:type/:id{[0-9]+}/samthykkja', (c) => review(c, true));
app.post('/:type/:id{[0-9]+}/hafna', (c) => review(c, false));

// ---------- Myndir í albúmum ----------

app.post('/myndasofn/:id{[0-9]+}/baeta', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const id = parseInt(c.req.param('id'), 10);
  const { src, caption } = await c.req.json<{ src: string; caption?: string }>();
  if (!src || !src.startsWith('/media/')) return c.json({ error: 'Ógild slóð' }, 400);
  const max = await one<{ s: number }>(c.env.DB, 'SELECT coalesce(max(sort), 0) + 1 AS s FROM photos WHERE album_id = ?', id);
  await run(c.env.DB, 'INSERT INTO photos (album_id, src, caption, sort) VALUES (?, ?, ?, ?)', id, src, caption ?? '', max?.s ?? 1);
  await run(c.env.DB, "UPDATE albums SET cover = ? WHERE id = ? AND cover = ''", src, id);
  return c.json({ ok: true });
});

app.post('/myndasofn/:id{[0-9]+}/myndir', async (c) => {
  const deny = staffOnly(c); if (deny) return deny;
  const db = c.env.DB;
  const albumId = parseInt(c.req.param('id'), 10);
  const f = await c.req.formData();
  const stmts: D1PreparedStatement[] = [];
  const deleted: string[] = [];
  // Röð: raðað eftir tölunum sem voru slegnar inn (jafnar tölur halda fyrri röð) og síðan númerað 1, 2, 3 …
  const keep: { pid: number; n: number; idx: number }[] = [];
  // Færa valdar myndir í annað albúm (aftast í það), en vista myndatexta þeirra fyrst
  const moveTo = f.get('action') === 'move' ? parseInt(String(f.get('move_to') || ''), 10) : NaN;
  const target = Number.isFinite(moveTo) && moveTo !== albumId ? await one<{ id: number; title: string; cover: string }>(db, 'SELECT id, title, cover FROM albums WHERE id = ?', moveTo) : null;
  const moved: string[] = [];
  let next = target ? ((await one<{ s: number }>(db, 'SELECT coalesce(max(sort), 0) AS s FROM photos WHERE album_id = ?', target.id))?.s ?? 0) : 0;
  for (const [idx, raw] of f.getAll('id').entries()) {
    const pid = parseInt(String(raw), 10);
    if (target && f.get(`move_${pid}`) && !f.get(`delete_${pid}`)) {
      const ph = await one<{ src: string }>(db, 'SELECT src FROM photos WHERE id = ? AND album_id = ?', pid, albumId);
      if (!ph) continue;
      moved.push(ph.src);
      stmts.push(db.prepare('UPDATE photos SET album_id = ?, sort = ?, caption = ? WHERE id = ? AND album_id = ?').bind(target.id, ++next, String(f.get(`caption_${pid}`) || ''), pid, albumId));
      continue;
    }
    if (f.get(`delete_${pid}`)) {
      const ph = await one<{ src: string }>(db, 'SELECT src FROM photos WHERE id = ? AND album_id = ?', pid, albumId);
      if (ph) deleted.push(ph.src);
      stmts.push(db.prepare('DELETE FROM photos WHERE id = ? AND album_id = ?').bind(pid, albumId));
    } else {
      const n = parseFloat(String(f.get(`sort_${pid}`) ?? '').replace(',', '.'));
      keep.push({ pid, n: Number.isFinite(n) ? n : idx + 1, idx });
    }
  }
  keep.sort((a, b) => a.n - b.n || a.idx - b.idx).forEach(({ pid }, rank) => {
    stmts.push(db.prepare('UPDATE photos SET caption = ?, sort = ? WHERE id = ? AND album_id = ?').bind(String(f.get(`caption_${pid}`) || ''), rank + 1, pid, albumId));
  });
  if (stmts.length) await db.batch(stmts);
  // Ef forsíðumynd var eytt er fyrsta mynd notuð
  const album = await one<{ cover: string }>(db, 'SELECT cover FROM albums WHERE id = ?', albumId);
  if (album && (deleted.includes(album.cover) || moved.includes(album.cover))) {
    await run(db, "UPDATE albums SET cover = coalesce((SELECT src FROM photos WHERE album_id = ? ORDER BY sort, id LIMIT 1), '') WHERE id = ?", albumId, albumId);
  }
  if (target && moved.length) {
    if (!target.cover) await run(db, 'UPDATE albums SET cover = ? WHERE id = ?', moved[0], target.id);
    await logRevision(db, 'albums', albumId, c.get('user')!.id, 'update', { moved_to: target.title, photos: moved });
    return c.redirect(`/stjorn/myndasofn/${albumId}?m=fluttar&n=${moved.length}&til=${target.id}`);
  }
  return c.redirect(`/stjorn/myndasofn/${albumId}?m=myndir`);
});

export default app;

/** Iðkendafjöldi fyrir yfirlitsspjaldið. clubId 0 = félagið allt (súlur eftir deildum), annars ein deild (súlur eftir hópum).
 *  Aðeins heildartölur. Skilar null ef engar tölur eru komnar, þá sýnir yfirlitið gestafjöldann í staðinn. */
export async function idkendurFor(db: D1Database, clubId: number) {
  const rows = clubId === 0
    ? await all<{ name: string; n: number; timabil: string; updated_at: string }>(db,
      `SELECT coalesce(cl.name, '') AS name, i.fjoldi AS n, i.timabil, i.updated_at FROM idkendur i LEFT JOIN clubs cl ON cl.id = i.club_id
       WHERE i.group_name = '' ORDER BY i.club_id = 0 DESC, i.fjoldi DESC`).catch(() => [])
    : await all<{ name: string; n: number; timabil: string; updated_at: string }>(db,
      `SELECT group_name AS name, fjoldi AS n, timabil, updated_at FROM idkendur WHERE club_id = ? ORDER BY group_name = '' DESC, fjoldi DESC`, clubId).catch(() => []);
  if (!rows.length) return null;
  const head = rows[0].name === '' ? rows[0] : null;
  const parts = (head ? rows.slice(1) : rows).filter((r) => r.n > 0 && r.name);
  const total = head ? head.n : parts.reduce((x, r) => x + r.n, 0);
  if (!total) return null;
  const timabil = rows.find((r) => r.timabil)?.timabil;
  return { total, rows: parts, sub: timabil ? `á tímabilinu ${timabil}` : 'samkvæmt Abler' };
}
