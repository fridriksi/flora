// Prófar helstu leiðir í gegnum vef og vefumsjón Flóru á staðbundnum þjóni (npm run dev).
// Krefst ADMIN_EMAILS=stjornandi@floragardyrkjustod.is og DEV_LOGIN_LINKS=true í .dev.vars,
// og að gagnagrunnurinn hafi verið fylltur með npm run setup (efni gamla vefsins).
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { createHmac } from 'node:crypto';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:8787';
const stamp = Date.now().toString(36);
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) failures++; };
const get = async (path) => { const r = await fetch(BASE + path, { redirect: 'manual' }); return { status: r.status, location: r.headers.get('location') ?? '', text: await r.text() }; };

async function gp_forged() {
  const body = new URLSearchParams({ felag: 'Fölsun', opnad: `${Date.now() - 60000}.000000000000000000000000`, netfang: 'f@example.com' });
  const r = await fetch(`${BASE}/umsokn`, { method: 'POST', body });
  return await r.text();
}
async function login(page, email) {
  await page.goto(`${BASE}/stjorn/innskraning`);
  await page.fill('#email', email);
  await page.click('button:has-text("Senda innskráningartengil")');
  const link = page.locator('.dev-box a');
  if (!(await link.count())) return false;
  await link.click();
  await page.click('form[action="/stjorn/innskra"] button');
  await page.waitForURL(`${BASE}/stjorn`);
  return true;
}

async function setRte(page, html) {
  await page.waitForFunction(() => window.tinymce && tinymce.activeEditor && tinymce.activeEditor.initialized);
  await page.evaluate((h) => { const eds = tinymce.get(); eds[eds.length - 1].setContent(h); }, html);
}

const browser = await chromium.launch();
async function newPage() {
  const ctx = await browser.newContext();
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  // Ritillinn kemur af jsDelivr; í prófunum er staðbundið afrit notað (sama útgáfa)
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/tinymce@6\.8\.5\//, (r) => {
    const file = 'node_modules/tinymce/' + new URL(r.request().url()).pathname.split('/tinymce@6.8.5/')[1];
    return existsSync(file) ? r.fulfill({ path: file }) : r.fulfill({ status: 404 });
  });
  // Staðfestingargluggi vefumsjónar (dialog.confirm-dlg): samþykktur sjálfkrafa eins og gluggar vafrans
  await ctx.addInitScript(() => {
    new MutationObserver(() => {
      const d = document.querySelector('dialog.confirm-dlg[open]');
      if (d && !d.dataset.autoOk) { d.dataset.autoOk = '1'; setTimeout(() => { delete d.dataset.autoOk; d.querySelector('[data-cd-ok]')?.click(); }, 50); }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  });
  return ctx.newPage();
}

try {
  // 1. Opni vefurinn: efni gamla vefsins er komið
  const home = await get('/');
  ok(home.status === 200 && home.text.includes('Velkomin í Flóru') && home.text.includes('Úrvalið'), 'Forsíða með stóru myndinni og flokkum');
  ok(home.text.includes('Heiðmörk 38') && home.text.includes('Opnunartími'), 'Heimilisfang og opnunartími á forsíðu');
  const roses = await get('/plontur/rosir');
  ok(roses.status === 200 && roses.text.includes('Ingrid Bergman') && parseInt(roses.text.match(/(\d+) plöntur/)?.[1] ?? '0', 10) >= 37, 'Rósasíðan sýnir allar rósirnar af gamla vefnum (37)');
  const perennials = await get('/plontur/fjolaeringar?q=bóndarós');
  ok(perennials.text.includes('/planta/bondaros'), 'Leit í fjölæringum finnur bóndarós');
  const rock = await get('/plontur/fjolaeringar?steinhaed=1');
  ok(rock.text.includes('Steinhæðaplöntur') && /(\d+) plöntur/.test(rock.text) && parseInt(rock.text.match(/(\d+) plöntur/)[1], 10) > 50, 'Sía fyrir steinhæðaplöntur');
  const trees = await get('/plontur/tre-og-runnar?flokkur=barrtre');
  ok(trees.text.includes('Fjallaþinur') && !trees.text.includes('Garðahlynur'), 'Flokkasía í trjám og runnum');
  const plant = await get('/planta/allgold');
  ok(plant.status === 200 && plant.text.includes('Klasarós') && plant.text.includes('0,5 – 1 m'), 'Plöntusíða með lýsingu og hæð');
  const search = await get('/leit?q=' + encodeURIComponent('bergflétta'));
  ok(search.text.includes('/planta/bergfletta'), 'Leit á vefnum finnur plöntur');
  ok((await get('/um-floru')).text.includes('Garðyrkjustöð Ingibjargar'), 'Saga stöðvarinnar á Um Flóru');
  ok((await get('/frettir')).text.includes('Heimsending á blómum'), 'Fréttir og tilboð af gamla vefnum');
  const old = await get('/barrtreogsigraenir');
  ok(old.status === 301 && old.location.endsWith('/plontur/tre-og-runnar?flokkur=barrtre'), 'Gamlar slóðir vísa á nýja staðinn (301)');

  // 1b. Óskalisti: gestur merkir við plöntur með hjarta, listinn geymist í vafranum og vinsældir sjást í vefumsjón
  const guest = await newPage();
  await guest.goto(`${BASE}/plontur/rosir`);
  await guest.click('[data-wish="ingrid-bergman"]');
  await guest.click('[data-wish="allgold"]');
  ok((await guest.textContent('[data-wish-count]')) === '2', 'Hjarta setur plöntur á óskalistann og teljari í haus sýnir fjöldann');
  await guest.goto(`${BASE}/planta/allgold`);
  ok((await guest.getAttribute('.wish-btn.big', 'aria-pressed')) === 'true', 'Plöntusíða sýnir að plantan er á óskalistanum');
  await guest.goto(`${BASE}/oskalisti`);
  await guest.waitForSelector('[data-wish-items] li');
  ok((await guest.locator('[data-wish-items] li').count()) === 2 && (await guest.textContent('[data-wish-items]')).includes('Ingrid Bergman'), 'Óskalistasíðan sýnir plönturnar');
  await guest.click('[data-wish-items] [data-wish="allgold"]');
  ok((await guest.locator('[data-wish-items] li').count()) === 1 && (await guest.textContent('[data-wish-count]')) === '1', 'Planta tekin af óskalistanum');
  const robots = await get('/robots.txt');
  // Prufulén: leitarvélum bannað að skrá vefinn en forskoðunarvélar (Facebook o.fl.) mega sækja síður
  ok(robots.text.includes('User-agent: facebookexternalhit') && robots.text.includes('Disallow: /stjorn') && !/facebookexternalhit[\s\S]*?\nDisallow: \/\n[\s\S]*User-agent: \*/.test(robots.text), 'robots.txt hleypir forskoðunarvélum að og lokar á vefumsjón');
  const sitemap = await get('/sitemap.xml');
  ok(sitemap.text.includes('/planta/allgold') && sitemap.text.includes('/plontur/rosir'), 'Vefkort með síðum og plöntum');
  ok(home.text.includes('"@type":"GardenStore"'), 'Skipuleg gögn um Flóru á forsíðu');

  // 2. Vefumsjón: stjórnandi bætir við plöntu, merkir hana „Til núna“ og hún birtist á vefnum
  const admin = await newPage();
  admin.on('dialog', (d) => d.accept());
  ok(await login(admin, 'stjornandi@floragardyrkjustod.is'), 'Stjórnandi skráir sig inn með tengli');
  ok(await admin.locator('.side a:has-text("Plöntuskrá")').count() > 0, 'Plöntuskrá í valmynd vefumsjónar');
  await admin.goto(`${BASE}/stjorn/plontur?q=Ingrid`);
  ok(await admin.locator('text=Ingrid Bergman').count() > 0, 'Plöntulisti í vefumsjón');
  await admin.goto(`${BASE}/stjorn/plontur/nytt`);
  const name = `Prufurós ${stamp}`;
  await admin.fill('#f_name', name);
  await admin.fill('#f_latin', 'Rosa prufa');
  await admin.selectOption('#f_category', 'rosir');
  await admin.selectOption('#f_in_stock', 'til');
  await admin.fill('#f_height', '40–60 sm');
  await setRte(admin, '<p>Ilmandi prufurós.</p>');
  const publish = admin.locator('[name="status"][value="published"]');
  if (await publish.count()) await publish.first().check().catch(() => publish.first().click());
  await Promise.all([admin.waitForURL(/\/stjorn\/plontur\/\d+/), admin.click('.form-actions button.btn:not(.ghost)')]);
  const listed = await get('/plontur/rosir?til=1');
  ok(listed.text.includes(name), 'Ný planta merkt „Til núna“ birtist í síu á vefnum');

  await admin.goto(`${BASE}/stjorn/oskalistar`);
  ok((await admin.content()).includes('Ingrid Bergman'), 'Vinsælast á óskalistum sést í vefumsjón');

  // 2b. Notendur: stjórnandi stofnar starfsmann með lykilorði (enginn tölvupóstur), starfsmaðurinn skráir sig inn, aðgangi lokað
  await admin.goto(`${BASE}/stjorn/notendur`);
  const staffEmail = `prufa.${stamp}@floragardyrkjustod.is`;
  await admin.fill('#email', staffEmail);
  await admin.fill('#name', `Prufa ${stamp}`);
  await admin.fill('#job_title', 'Fjármálastjóri');
  await admin.fill('#password', 'Gardyrkja-2026');
  await admin.fill('#password2', 'Gardyrkja-2026');
  await Promise.all([admin.waitForURL(/m=stofnadur/), admin.click('button:has-text("Stofna notanda")')]);
  ok((await admin.content()).includes('Fjármálastjóri'), 'Stjórnandi stofnar starfsmann með starfsheiti og lykilorði');
  const staff = await newPage();
  await staff.goto(`${BASE}/stjorn/innskraning`);
  await staff.fill('#pw-email', staffEmail);
  await staff.fill('#pw', 'Gardyrkja-2026');
  await staff.click('form:has(#pw) button.btn');
  await staff.waitForLoadState();
  ok(staff.url().endsWith('/stjorn'), 'Starfsmaður skráir sig inn með lykilorðinu');
  await admin.click(`a:has-text("Prufa ${stamp}")`);
  await admin.selectOption('#active', '0');
  await Promise.all([admin.waitForURL(/m=vistad/), admin.click('.form-actions button.btn')]);
  await staff.goto(`${BASE}/stjorn`);
  ok(staff.url().includes('innskraning'), 'Lokaður starfsmaður er skráður út');

  // 3. Opnunartími stilltur í vefumsjón birtist efst á öllum síðum
  await admin.goto(`${BASE}/stjorn/stillingar`);
  const before = await admin.inputValue('#opening_hours_short');
  await admin.fill('#opening_hours_short', `Opið kl. 10–18 (${stamp})`);
  await Promise.all([admin.waitForURL(/m=vistad/), admin.click('.form-actions button.btn')]);
  ok((await get('/plontur')).text.includes(`Opið kl. 10–18 (${stamp})`), 'Opnunartími úr stillingum birtist efst á síðum');
  await admin.goto(`${BASE}/stjorn/stillingar`);
  await admin.fill('#opening_hours_short', before);
  await Promise.all([admin.waitForURL(/m=vistad/), admin.click('.form-actions button.btn')]);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} prófanir mistókust` : '\nAllar prófanir stóðust');
process.exit(failures ? 1 : 0);
