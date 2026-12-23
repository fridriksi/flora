import { Hono, type Context } from 'hono';
import { placeClass } from '../skipulag';
import type { Child } from 'hono/jsx';
import {
  type AppEnv, all, one, slugify, formStamp, sentTooFast, rateLimited, clientIp, DEFAULT_TILES, DEFAULT_HOURS, getSetting, dateLong, today, plainText, weekday, timeOf, monthYear, escapeHtml,
  isLiveHost, sanitizeHtml, fmtNum, MONTHS,
  sized, srcset, IMG_WIDTHS, variantKey,
} from '../lib';
import {
  Layout, PageHead, SectionTabs, NewsCard, EventItem, ResultItem, type ResultRow, SportTag, Score, DateBox, Pager, Prose, Phone, Email,
  type MenuItem, type SiteChrome, type NewsRow, type EventRow,
} from '../views/site';
import { Icon, isIconName, type IconName } from '../views/icons';
import { LANGS, LANG_UI } from '../views/flags';
import { PLANT_CATEGORIES, LIGHT, HARDINESS, IN_STOCK } from '../content-types';
import { FilterField, YearFilter } from '../views/filters';
import { type GrantField, grantForm, saveGrant } from '../grant';
import { GrantAwards, grantPageIntro, type ExtraAward } from '../views/grant-awards';
import { asset } from '../static';
import { subscribeNewsletter } from '../campaigns';
import { trackSearch, trackDownload } from '../stats';
import { type FormField, type PageForm, formState, getPageForm, saveEntry } from '../page-forms';
import { featureFlags, myticketClub, MYTICKET_URL, hideGamesSql, NO_FED_GAMES } from '../features';
import { groupPeople, parsePeople, sortBoard, type Person } from '../people';
import { ageQuery, practiceAges } from '../skipulag';
import { searchWhere, fold } from '../leit';
import { type ClubAbler, type AblerGroup, type AblerEvent, clubAbler, ablerDivisionsOf, ablerGroupNames, registrationState, ablerRegistrations, ablerSnapshot, ablerCancellations, ablerDivisionInfo, pickDivisionInfo, isPlaceholderText } from '../abler';

const app = new Hono<AppEnv>();
const DEFAULT_DESCRIPTION = 'Flóra garðyrkjustöð, Heiðmörk 38 í Hveragerði. Sumarblóm, fjölæringar, rósir, tré og runnar, mat- og kryddjurtir, pottaplöntur, pottar og ker.';
const PER_PAGE = 12;
const EVENTS_PER_PAGE = 20;
const CLUB_NEWS_PER_PAGE = 6;

type PageRow = { id: number; parent_id: number | null; slug: string; path: string; title: string; body: string; module: string; sort: number; in_menu: number; status: string; abler_division_id: number | null; abler_extra_divisions: string; meta_description?: string };

// Merki Flóru á spjöldum sem hafa ekki eigið merki
const HAMAR_LOGO = '/img/flora-takn.png';

async function chrome(c: Context<AppEnv>): Promise<SiteChrome> {
  const db = c.env.DB;
  const d = today();
  // Neðst á síðum: styrktaraðilar deildarinnar á síðum hennar (/deild/<slóð>), auk aðila sem eiga við félagið í heild
  const clubSlug = /^\/deild\/([^/]+)/.exec(c.req.path)?.[1] ?? '';
  // Sent samhliða: valmynd, deildir, styrktaraðilar og stillingar
  const [pages, allClubs, sponsors, mtClub, flags] = await Promise.all([
    all<PageRow>(db, "SELECT id, parent_id, path, title, module, sort, in_menu FROM pages WHERE status = 'published' AND in_menu = 1 ORDER BY sort, title"),
    all<{ id: number; slug: string; name: string }>(db, 'SELECT id, slug, name FROM clubs ORDER BY name'),
    all<SiteChrome['sponsors'][number]>(db,
      `SELECT name, logo, url, tier FROM sponsors WHERE (active_from IS NULL OR active_from = '' OR active_from <= ?) AND (active_to IS NULL OR active_to = '' OR active_to >= ?)
         AND (club_id IS NULL OR club_id = (SELECT id FROM clubs WHERE slug = ?))
       ORDER BY club_id IS NULL, sort, name`, d, d, decodeURIComponent(clubSlug)),
    myticketClub(db),
    featureFlags(db),
  ]);
  const byParent = new Map<number | null, MenuItem[]>();
  for (const p of pages) {
    const list = byParent.get(p.parent_id) ?? [];
    list.push({ id: p.id, title: p.title, path: p.path, children: [] });
    byParent.set(p.parent_id, list);
  }
  // Síða deildalistans fær allar deildir sem undirvalmynd, í stafrófsröð ásamt undirsíðum hennar (t.d. Fjölgreinar)
  const clubsPage = pages.find((p) => p.module === 'clubs' && p.parent_id === null);
  const divisions = clubsPage ? allClubs : [];
  const collator = new Intl.Collator('is', { sensitivity: 'base' });
  const menu = (byParent.get(null) ?? []).map((m) => ({
    ...m,
    children: m.id === clubsPage?.id
      ? [...(byParent.get(m.id) ?? []), ...divisions.map((d) => ({ id: -d.id, title: d.name, path: 'deild/' + d.slug, children: [] }))]
          .sort((a, b) => collator.compare(a.title, b.title))
      : byParent.get(m.id) ?? [],
  }));
  return {
    menu,
    sponsors,
    myticket: mtClub ? { club: mtClub, url: (c.env.MYTICKET_URL || MYTICKET_URL).replace(/\/+$/, '') } : undefined,
    notice: await getSetting(db, 'notice'),
    hours: await getSetting(db, 'opening_hours_short', 'Opið alla daga kl. 10–18'),
    hoursFull: await getSetting(db, 'opening_hours', DEFAULT_HOURS),
    // Persónuverndarsíða (slóð personuvernd, eða síða sem heitir „Persónuvernd…“) fær tengil í síðufæti þegar hún er birt
    privacy: pages.find((p) => p.path === 'personuvernd' || /^persónuvernd/i.test(p.title))?.path.replace(/^/, '/')
      ?? ((await one<{ path: string }>(db, "SELECT path FROM pages WHERE status = 'published' AND (path = 'personuvernd' OR title LIKE 'Persónuvernd%') LIMIT 1"))?.path.replace(/^/, '/')),
    contact: {
      address: await getSetting(db, 'contact_address', 'Heiðmörk 38, 810 Hveragerði'),
      phone: await getSetting(db, 'contact_phone', ''),
      email: await getSetting(db, 'contact_email', 'flora@floragardyrkjustod.is'),
    },
    // Samfélagsmiðlar Flóru (stillt í Forsíða og stillingar); röðin birtist aðeins ef einhver slóð er skráð
    social: (await Promise.all(([['Facebook', 'facebook'], ['Instagram', 'instagram'], ['TikTok', 'tiktok'], ['YouTube', 'youtube']] as const)
      .map(async ([name, icon]) => ({ name, icon, url: (await getSetting(db, 'social_' + icon)).trim() }))))
      .filter((x) => /^https?:\/\//.test(x.url)),
  };
}

async function render(c: Context<AppEnv>, title: string, body: Child, opts: { description?: string; image?: string; status?: number; lang?: string; fresh?: boolean; preview?: boolean; jsonLd?: Record<string, unknown> } = {}) {
  const ch = await chrome(c);
  // Deilimyndir þurfa fulla slóð; síður án eigin myndar fá sjálfgefnu deilimyndina
  const reqUrl = new URL(c.req.url);
  const image = new URL(opts.image || '/img/deila.jpg', reqUrl.origin).href;
  const description = opts.description || DEFAULT_DESCRIPTION;
  const html = (
    <Layout title={title} chrome={ch} path={reqUrl.pathname} description={description} image={image} url={reqUrl.origin + reqUrl.pathname} jsonLd={opts.jsonLd} lang={opts.lang}>
      {opts.preview && <div class="wrap preview-note"><p class="flash warn" role="status">Forskoðun: svona mun þetta líta út á vefnum. Það hefur ekki verið vistað eða birt. Lokaðu flipanum til að halda áfram að breyta.</p></div>}
      {body}
    </Layout>
  );
  if (opts.preview) { c.header('Cache-Control', 'no-store'); c.header('X-Robots-Tag', 'noindex'); }
  else c.header('Cache-Control', opts.fresh ? 'public, max-age=0, must-revalidate' : 'public, max-age=60');
  return c.html('<!doctype html>' + html.toString(), (opts.status ?? 200) as 200);
}

/** Síðan sem sýnir tiltekinn efnislista (t.d. fréttir eða myndasöfn): heiti og slóð eins og þau eru í Síður og valmynd */
async function modulePage(db: D1Database, module: string, fallback: { title: string; path: string }): Promise<{ title: string; path: string }> {
  const p = await one<{ title: string; path: string }>(db, "SELECT title, path FROM pages WHERE module = ? AND status = 'published' ORDER BY parent_id IS NOT NULL, sort LIMIT 1", module);
  return p ? { title: p.title, path: '/' + p.path } : fallback;
}

function pageNum(c: Context<AppEnv>) {
  return Math.max(1, parseInt(c.req.query('s') || '1', 10) || 1);
}

// ---------- Forsíða ----------

/** Ókomnir eða yfirstandandi viðburðir: leikur með úrslitum er búinn, og tímasettur viðburður án lokatíma telst búinn 2 klst. eftir upphaf.
 *  Viðburður með dagsetningu en engum tíma stendur út daginn. */
const UPCOMING_SQL = `coalesce(result, '') = '' AND (CASE WHEN length(coalesce(ends_at, starts_at)) <= 10 THEN substr(coalesce(ends_at, starts_at), 1, 10) >= date('now')
  ELSE coalesce(ends_at, datetime(starts_at, '+2 hours')) >= datetime('now') END)`;

app.get('/forsida-ny', (c) => c.redirect('/', 301));

app.get('/', async (c) => {
  const db = c.env.DB;
  const s = (k: string) => getSetting(db, k, '');
  const news = await all<NewsRow & { id: number }>(db, "SELECT id, slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE status = 'published' AND published_at <= datetime('now') AND (expires_at IS NULL OR expires_at > datetime('now')) ORDER BY published_at DESC LIMIT 4");
  const hero = { title: await s('hero_title'), text: await s('hero_text'), image: await s('hero_image'), link: await s('hero_link'), button: await s('hero_button') };
  // Flokkar plöntuskrárinnar: síðurnar undir Plöntur, með mynd úr flokknum
  const cats = await all<{ path: string; title: string; slug: string }>(db,
    "SELECT path, title, slug FROM pages WHERE status = 'published' AND in_menu = 1 AND parent_id = (SELECT id FROM pages WHERE path = 'plontur') ORDER BY sort, title");
  const catImages = await all<{ category: string; image: string; n: number }>(db,
    "SELECT category, (SELECT image FROM plants p2 WHERE p2.category = p.category AND p2.image <> '' AND p2.status = 'published' ORDER BY random() LIMIT 1) AS image, count(*) AS n FROM plants p WHERE status = 'published' GROUP BY category");
  const catInfo = (slug: string) => {
    const keys = plantCategoriesFor(slug);
    const rows = catImages.filter((r) => keys.includes(r.category));
    return { n: rows.reduce((a, r) => a + r.n, 0), image: rows.find((r) => r.image)?.image ?? '' };
  };
  const inStock = await all<PlantCardRow>(db, `SELECT ${PLANT_COLS} FROM plants WHERE status = 'published' AND in_stock = 'til' ORDER BY random() LIMIT 8`);
  const featured = inStock.length >= 4 ? inStock : await all<PlantCardRow>(db, `SELECT ${PLANT_COLS} FROM plants WHERE status = 'published' AND image <> '' ORDER BY random() LIMIT 8`);
  const photos = await all<{ src: string; slug: string; title: string }>(db, "SELECT coalesce(nullif(a.cover, ''), (SELECT src FROM photos p WHERE p.album_id = a.id ORDER BY sort LIMIT 1)) AS src, a.slug, a.title FROM albums a ORDER BY a.date DESC, a.id DESC LIMIT 6").then((r) => r.filter((x) => x.src));
  const visitImage = await s('visit_image');
  const newsPage = await modulePage(db, 'news', { title: 'Fréttir', path: '/frettir' });
  const albumsPage = await modulePage(db, 'albums', { title: 'Myndir', path: '/frettir/myndir' });
  const plantsPage = await modulePage(db, 'plants', { title: 'Plöntur', path: '/plontur' });
  // Auglýsingar: ein af handahófi í hverju plássi af þeim sem eru virkar í dag
  const adRows = await all<Ad & { slot: string }>(db,
    `SELECT slot, title, image, url FROM ads WHERE active = 'birt' AND image <> ''
       AND (active_from IS NULL OR active_from = '' OR active_from <= ?) AND (active_to IS NULL OR active_to = '' OR active_to >= ?)
     ORDER BY random()`, today(), today());
  const adsOn = (await featureFlags(db)).auglysingar;
  const ad = (slot: string) => adsOn ? adRows.find((a) => a.slot === slot) : undefined;
  const ch = { address: await getSetting(db, 'contact_address', 'Heiðmörk 38, 810 Hveragerði'), phone: await s('contact_phone'), email: await getSetting(db, 'contact_email', 'flora@floragardyrkjustod.is') };
  const hoursFull = await getSetting(db, 'opening_hours', DEFAULT_HOURS);

  return render(c, 'Forsíða', (
    <div class="home2">
      {hero.title && (
        <section class="fl-hero">
          <div class="wrap fl-hero-in">
            <div class="fl-hero-txt">
              <p class="fl-kicker">Garðyrkjustöð í Hveragerði</p>
              <h1>{hero.title}</h1>
              {hero.text && <p class="fl-hero-lead">{hero.text}</p>}
              <div class="fl-hero-actions">
                {hero.link && <a class="btn-hero solid" href={hero.link}>{hero.button || 'Nánar'}<Icon name="chevronRight" /></a>}
                <a class="fl-hero-hours" href="#heimsokn"><Icon name="clock" />{await getSetting(db, 'opening_hours_short', 'Opið alla daga kl. 10–18')}</a>
              </div>
            </div>
            {hero.image && (
              <figure class="fl-hero-img">
                <img src={sized(hero.image, 960)} srcset={srcset(hero.image, [640, 960, 1280])} sizes="(max-width: 860px) 100vw, 50vw" alt="" />
              </figure>
            )}
          </div>
        </section>
      )}

      <div class="home2-body">
        {ad('forsida-hlid') && <aside class="ad-side" aria-label="Auglýsing"><div class="ad-side-in"><AdBanner ad={ad('forsida-hlid')!} /></div></aside>}
        {news.length > 0 && (
          <section class="wrap h2-block">
            <div class="h2-head"><h2>{newsPage.title}</h2><a href={newsPage.path}>Allar fréttir</a></div>
            <div class="news-grid">{news.map((n) => <NewsCard n={n} />)}</div>
          </section>
        )}

        {cats.length > 0 && (
          <section class="wrap h2-block">
            <div class="h2-head"><h2>Úrvalið</h2><a href={plantsPage.path}>Öll plöntuskráin</a></div>
            <ul class="cat-grid">
              {cats.map((k) => {
                const info = catInfo(k.slug);
                return (
                  <li><a href={'/' + k.path}>
                    <span class="cat-img">{info.image ? <img src={info.image} alt="" loading="lazy" /> : <img class="ph" src="/img/flora-takn.png" alt="" />}</span>
                    <strong>{k.title}<Icon name="chevronRight" /></strong>
                    {info.n > 0 && <small>{info.n} {info.n % 10 === 1 && info.n % 100 !== 11 ? 'tegund' : 'tegundir'}</small>}
                  </a></li>
                );
              })}
            </ul>
          </section>
        )}

        {ad('forsida-midja') && <div class="wrap ad-row"><AdBanner ad={ad('forsida-midja')!} /></div>}


        {featured.length > 0 && (
          <section class="h2-band">
            <div class="wrap h2-block">
              <div class="h2-head"><h2>{inStock.length >= 4 ? 'Til núna' : 'Úr plöntuskránni'}</h2><a href={inStock.length >= 4 ? plantsPage.path + '?til=1' : plantsPage.path}>Sjá fleiri plöntur</a></div>
              <ul class="plant-grid">{featured.map((pl) => <PlantCard p={pl} />)}</ul>
            </div>
          </section>
        )}

        <section class="wrap h2-block visit" id="heimsokn">
          <div class="visit-txt">
            <h2>Komdu í heimsókn</h2>
            <p class="visit-lead">Gróðurskáli, útisvæði og ræktun í hjarta Hveragerðis. Starfsfólkið okkar aðstoðar þig við að velja réttu plönturnar.</p>
            <dl class="visit-facts">
              <div><dt><Icon name="pin" />Heimilisfang</dt><dd>{ch.address}<br /><a href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Flóra garðyrkjustöð ' + ch.address)} rel="noopener" target="_blank">Sjá á korti</a></dd></div>
              <div><dt><Icon name="clock" />Opnunartími</dt><dd>{hoursFull.split('\n').filter((l) => l.trim()).map((l) => { const [x, y] = l.split('|').map((v) => v.trim()); return <span class="hours-row">{y !== undefined ? <>{x}: <b>{y}</b></> : x}</span>; })}</dd></div>
              <div><dt><Icon name="phone" />Sími og netfang</dt><dd>{ch.phone && <><a href={'tel:' + ch.phone.replace(/\s/g, '')}>{ch.phone}</a><br /></>}<a href={'mailto:' + ch.email}>{ch.email}</a></dd></div>
            </dl>
          </div>
          {visitImage && <figure class="visit-img"><img src={visitImage} alt="Gróðurskáli Flóru" loading="lazy" /></figure>}
        </section>

        {ad('forsida-nedri') && <div class="wrap ad-row"><AdBanner ad={ad('forsida-nedri')!} /></div>}

        {photos.length > 0 && (
          <section class="wrap h2-block">
            <div class="h2-head"><h2>{albumsPage.title}</h2><a href={albumsPage.path}>Öll myndasöfn</a></div>
            <div class="h2-photos">
              {photos.map((p) => <a href={'/album/' + p.slug} title={p.title}><img src={p.src} alt="" loading="lazy" /></a>)}
            </div>
          </section>
        )}
      </div>
    </div>
  ), { description: 'Flóra garðyrkjustöð, Heiðmörk 38 í Hveragerði. Sumarblóm, fjölæringar, rósir, tré og runnar, mat- og kryddjurtir, pottaplöntur, pottar og ker.', image: '/img/deila.jpg', jsonLd: await storeJsonLd(c) });
});

// ---------- Plöntuskrá ----------

type PlantCardRow = { slug: string; name: string; latin: string; category: string; image: string; height: string; light: string; in_stock: string; rock: string };
const PLANT_COLS = 'slug, name, latin, category, image, height, light, in_stock, rock';
const TREE_CATS = ['lauffellandi', 'barrtre', 'avaxtatre', 'klifurjurtir'];

/** Flokkar sem síða í plöntuhlutanum sýnir: síða með slóð flokks sýnir hann, „tre-og-runnar“ fjóra, annars alla */
function plantCategoriesFor(slug: string): string[] {
  if (slug in PLANT_CATEGORIES) return [slug];
  if (slug === 'tre-og-runnar') return TREE_CATS;
  return Object.keys(PLANT_CATEGORIES);
}

/** Hjarta á plöntuspjaldi og plöntusíðu: setur plöntuna á óskalista gestsins (site.js sér um ástandið) */
const WishButton = ({ slug, name, big }: { slug: string; name: string; big?: boolean }) => (
  <button type="button" class={big ? 'wish-btn big' : 'wish-btn'} data-wish={slug} aria-pressed="false" aria-label={`Setja ${name} á óskalistann`} title="Setja á óskalistann">
    <Icon name="heart" />{big && <span data-wish-text>Setja á óskalistann</span>}
  </button>
);

const PlantCard = ({ p }: { p: PlantCardRow }) => (
  <li class="plant-card">
    <WishButton slug={p.slug} name={p.name} />
    <a href={'/planta/' + p.slug}>
      <span class="plant-img">{p.image ? <img src={p.image} alt="" loading="lazy" /> : <img class="ph" src="/img/flora-takn.png" alt="" />}
        {p.in_stock === 'til' && <span class="stock-tag">Til núna</span>}</span>
      <span class="plant-txt">
        <strong>{p.name}</strong>
        {p.latin && <em>{p.latin}</em>}
        <small>{[PLANT_CATEGORIES[p.category], p.height].filter(Boolean).join(' · ')}</small>
      </span>
    </a>
  </li>
);

const PLANT_PER_PAGE = 48;

async function plantList(c: Context<AppEnv>, categories: string[]) {
  const page = pageNum(c);
  const where = ["status = 'published'"];
  const params: unknown[] = [];
  const flokkur = c.req.query('flokkur') ?? '';
  const cats = flokkur && categories.includes(flokkur) ? [flokkur] : categories;
  where.push(`category IN (${cats.map(() => '?').join(',')})`); params.push(...cats);
  const birta = c.req.query('birta') ?? '';
  if (birta && birta in LIGHT) { where.push('light = ?'); params.push(birta); }
  const til = c.req.query('til') === '1';
  if (til) where.push("in_stock = 'til'");
  const steinhaed = c.req.query('steinhaed') === '1';
  if (steinhaed) where.push("rock = '1'");
  const myndir = c.req.query('myndir') === '1';
  if (myndir) where.push("image <> ''");
  const term = sectionSearch(c, ['name', 'latin', 'description', 'bloom'], where, params);
  const total = (await one<{ n: number }>(c.env.DB, `SELECT count(*) AS n FROM plants WHERE ${where.join(' AND ')}`, ...params))?.n ?? 0;
  // Plöntur með mynd og lýsingu fyrst, síðan í stafrófsröð
  const rows = await all<PlantCardRow>(c.env.DB, `SELECT ${PLANT_COLS} FROM plants WHERE ${where.join(' AND ')} ORDER BY (image = '') , name COLLATE NOCASE LIMIT ? OFFSET ?`, ...params, PLANT_PER_PAGE + 1, (page - 1) * PLANT_PER_PAGE);
  return { rows: rows.slice(0, PLANT_PER_PAGE), hasNext: rows.length > PLANT_PER_PAGE, page, total, term, flokkur: cats.length === 1 && categories.length > 1 ? flokkur : '', birta, til, steinhaed, myndir, categories };
}

const PlantListing = ({ data, base }: { data: Awaited<ReturnType<typeof plantList>>; base: string }) => (
  <>
    <form action={base} method="get" class="filter-row plant-filters" role="search" aria-label="Leita í plöntuskrá" data-section-search>
      <SectionSearchField term={data.term} placeholder="Heiti, latneskt heiti eða litur" />
      {data.categories.length > 1 && (
        <FilterField id="pf-flokkur" label="Flokkur">
          <select id="pf-flokkur" name="flokkur">
            <option value="">Allir flokkar</option>
            {data.categories.map((k) => <option value={k} selected={data.flokkur === k}>{PLANT_CATEGORIES[k]}</option>)}
          </select>
        </FilterField>
      )}
      <FilterField id="pf-birta" label="Birta">
        <select id="pf-birta" name="birta">
          <option value="">Öll birta</option>
          {Object.entries(LIGHT).filter(([k]) => k).map(([k, v]) => <option value={k} selected={data.birta === k}>{v}</option>)}
        </select>
      </FilterField>
      <div class="filter-checks">
        <label class="check"><input type="checkbox" name="til" value="1" checked={data.til} /> Til núna</label>
        <label class="check"><input type="checkbox" name="myndir" value="1" checked={data.myndir} /> Með mynd</label>
        {data.categories.includes('fjolaeringar') && <label class="check"><input type="checkbox" name="steinhaed" value="1" checked={data.steinhaed} /> Steinhæðaplöntur</label>}
      </div>
      <button class="btn">Sía</button>
    </form>
    <div id="section-results" data-count={data.rows.length}>
      <p class="muted small">{data.total === 1 ? '1 planta' : `${data.total.toLocaleString('de-DE')} plöntur`}</p>
      {data.rows.length ? <ul class="plant-grid">{data.rows.map((pl) => <PlantCard p={pl} />)}</ul> : <p class="muted">Engar plöntur fundust. Prófaðu aðra leit eða færri síur.</p>}
      <Pager page={data.page} hasNext={data.hasNext} base={sectionUrl(base, { q: data.term, flokkur: data.flokkur, birta: data.birta, til: data.til ? '1' : '', steinhaed: data.steinhaed ? '1' : '', myndir: data.myndir ? '1' : '' })} />
    </div>
    <p class="muted small plant-note">Úrvalið breytist eftir árstíðum og við getum ekki ábyrgst að allar plöntur í skránni séu alltaf til. Hafðu samband ef þú leitar að ákveðinni tegund eða sort.</p>
  </>
);

/** Hafa samband: upplýsingaspjöld og Google-kort með staðsetningu (allt úr Forsíða og stillingar) */
async function contactView(c: Context<AppEnv>) {
  const db = c.env.DB;
  const address = await getSetting(db, 'contact_address', 'Heiðmörk 38, 810 Hveragerði');
  const phone = await getSetting(db, 'contact_phone', '');
  const email = await getSetting(db, 'contact_email', 'flora@floragardyrkjustod.is');
  const hours = (await getSetting(db, 'opening_hours', DEFAULT_HOURS)).split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((l) => l[0]);
  const social = (await Promise.all(([['Facebook', 'facebook'], ['Instagram', 'instagram']] as const)
    .map(async ([name, icon]) => ({ name, icon, url: (await getSetting(db, 'social_' + icon)).trim() })))).filter((x) => /^https?:\/\//.test(x.url));
  const place = 'Flóra garðyrkjustöð, ' + address;
  const q = encodeURIComponent(place);
  return (
    <div class="contact">
      <div class="contact-cards">
        <section class="contact-card">
          <h2><Icon name="pin" />Heimilisfang</h2>
          <p><strong>Flóra garðyrkjustöð</strong>{address.split(',').map((l) => <><br />{l.trim()}</>)}</p>
          <p class="contact-links"><a href={'https://www.google.com/maps/dir/?api=1&destination=' + q} rel="noopener" target="_blank">Leiðarlýsing<Icon name="chevronRight" /></a></p>
        </section>
        <section class="contact-card">
          <h2><Icon name="phone" />Sími og netfang</h2>
          <p>{phone && <><a class="contact-big" href={'tel:' + phone.replace(/\s/g, '')}>{phone}</a><br /></>}<a href={'mailto:' + email}>{email}</a></p>
        </section>
        <section class="contact-card">
          <h2><Icon name="clock" />Opnunartími</h2>
          <dl class="contact-hours">{hours.map(([a, b]) => b !== undefined ? <div><dt>{a}</dt><dd>{b}</dd></div> : <div><dd>{a}</dd></div>)}</dl>
        </section>
        {social.length > 0 && (
          <section class="contact-card">
            <h2><Icon name="leaf" />Fylgstu með okkur</h2>
            <p class="contact-social">{social.map((x) => <a href={x.url} rel="noopener" target="_blank"><Icon name={x.icon} />{x.name}</a>)}</p>
          </section>
        )}
      </div>
      <figure class="contact-map">
        <iframe title={'Kort: ' + place} src={'https://www.google.com/maps?q=' + q + '&z=15&output=embed'} loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
        <figcaption><a href={'https://www.google.com/maps/search/?api=1&query=' + q} rel="noopener" target="_blank">Opna í Google Maps</a></figcaption>
      </figure>
    </div>
  );
}

/** Upplýsingar um Flóru fyrir leitarvélar (schema.org GardenStore), allt úr Forsíða og stillingar */
async function storeJsonLd(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const db = c.env.DB;
  const origin = new URL(c.req.url).origin;
  const address = await getSetting(db, 'contact_address', 'Heiðmörk 38, 810 Hveragerði');
  const [street, rest = ''] = address.split(',').map((x) => x.trim());
  const m = rest.match(/^(\d{3})\s+(.+)$/);
  const phone = (await getSetting(db, 'contact_phone', '')).replace(/\s/g, '');
  const social = (await Promise.all(['facebook', 'instagram'].map((k) => getSetting(db, 'social_' + k)))).map((x) => x.trim()).filter((x) => /^https?:\/\//.test(x));
  return {
    '@context': 'https://schema.org',
    '@type': 'GardenStore',
    name: 'Flóra garðyrkjustöð',
    url: origin + '/',
    logo: origin + '/img/flora-merki.png',
    image: origin + '/img/deila.jpg',
    description: DEFAULT_DESCRIPTION,
    ...(phone ? { telephone: phone.startsWith('+') ? phone : '+354' + phone } : {}),
    email: await getSetting(db, 'contact_email', 'flora@floragardyrkjustod.is'),
    address: { '@type': 'PostalAddress', streetAddress: street, ...(m ? { postalCode: m[1], addressLocality: m[2] } : {}), addressCountry: 'IS' },
    ...(social.length ? { sameAs: social } : {}),
  };
}

// ---------- Óskalisti ----------
// Listinn sjálfur er geymdur í vafra gestsins (localStorage). Hver merking er skráð nafnlaust svo starfsfólk sjái vinsældir.

app.get('/oskalisti', async (c) => render(c, 'Óskalistinn minn', (
  <>
    <PageHead title="Óskalistinn minn" lead="Plönturnar sem þér líst vel á" />
    <div class="wrap block">
      <p class="wish-intro">Smelltu á hjartað á plöntu til að setja hana á óskalistann. Listinn er geymdur í þessum vafra, svo þú getur skoðað hann aftur seinna eða sýnt starfsfólkinu hann í símanum þegar þú kemur í Flóru.</p>
      <div data-wish-list>
        <p class="muted" data-wish-empty>Óskalistinn er tómur. Skoðaðu <a href="/plontur">plöntuskrána</a> og smelltu á hjartað á plöntum sem þér líst vel á.</p>
        <ul class="plant-grid" data-wish-items></ul>
        <p class="wish-actions" data-wish-actions hidden><button type="button" class="btn ghost" data-wish-clear>Tæma óskalistann</button></p>
      </div>
    </div>
  </>
), { description: 'Óskalistinn þinn í Flóru: plönturnar sem þér líst vel á.', fresh: true }));

app.get('/api/oskalisti', async (c) => {
  const slugs = (c.req.query('s') ?? '').split(',').map((x) => x.trim()).filter((x) => /^[a-z0-9-]{1,120}$/.test(x)).slice(0, 200);
  if (!slugs.length) return c.json([]);
  const rows = await all<PlantCardRow>(c.env.DB, `SELECT ${PLANT_COLS} FROM plants WHERE status = 'published' AND slug IN (${slugs.map(() => '?').join(',')})`, ...slugs);
  const order = new Map(slugs.map((x, i) => [x, i]));
  rows.sort((a, b) => (order.get(a.slug) ?? 0) - (order.get(b.slug) ?? 0));
  c.header('Cache-Control', 'no-store');
  return c.json(rows.map((r) => ({ ...r, category: PLANT_CATEGORIES[r.category] ?? '' })));
});

app.post('/api/oskalisti', async (c) => {
  let body: { slug?: unknown; on?: unknown };
  try { body = await c.req.json(); } catch { return c.json({ ok: false }, 400); }
  const slug = typeof body.slug === 'string' && /^[a-z0-9-]{1,120}$/.test(body.slug) ? body.slug : '';
  const plant = slug ? await one<{ id: number }>(c.env.DB, "SELECT id FROM plants WHERE slug = ? AND status = 'published'", slug) : null;
  if (!plant) return c.json({ ok: false }, 404);
  await c.env.DB.prepare('INSERT INTO wishlist_events (plant_id, delta) VALUES (?, ?)').bind(plant.id, body.on === false ? -1 : 1).run();
  return c.json({ ok: true });
});

// ---------- Leitarvélar: robots.txt og vefkort ----------

// Á prufuléni (workers.dev) er leitarvélum bannað að skrá vefinn svo hann keppi ekki við floragardyrkjustod.is,
// en forskoðunarvélar (sjá PREVIEW_BOTS) mega sækja síður svo deiling sýni mynd
app.get('/robots.txt', (c) => {
  const origin = new URL(c.req.url).origin;
  const body = isLiveHost(new URL(c.req.url).hostname)
    ? `User-agent: *\nAllow: /\nDisallow: /stjorn\nDisallow: /api/\nDisallow: /oskalisti\n\nSitemap: ${origin}/sitemap.xml\n`
    : `${PREVIEW_BOTS.map((b) => `User-agent: ${b}`).join('\n')}\nDisallow: /stjorn\n\nUser-agent: *\nDisallow: /\n`;
  return c.text(body, 200, { 'Cache-Control': 'public, max-age=3600' });
});

app.get('/sitemap.xml', async (c) => {
  const db = c.env.DB;
  const origin = new URL(c.req.url).origin;
  const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : '');
  const [pages, plants, news, albums, events] = await Promise.all([
    all<{ path: string; updated_at: string }>(db, "SELECT path, updated_at FROM pages WHERE status = 'published' ORDER BY sort"),
    all<{ slug: string; updated_at: string }>(db, "SELECT slug, updated_at FROM plants WHERE status = 'published' ORDER BY name"),
    all<{ slug: string; published_at: string }>(db, "SELECT slug, published_at FROM news WHERE status = 'published' AND published_at <= datetime('now') ORDER BY published_at DESC"),
    all<{ slug: string; updated_at: string }>(db, 'SELECT slug, updated_at FROM albums ORDER BY date DESC'),
    all<{ id: number; updated_at: string }>(db, "SELECT id, updated_at FROM events WHERE status = 'published' ORDER BY starts_at DESC"),
  ]);
  const urls: [string, string][] = [
    ['/', ''],
    ...pages.map((p) => ['/' + p.path, day(p.updated_at)] as [string, string]),
    ...plants.map((p) => ['/planta/' + p.slug, day(p.updated_at)] as [string, string]),
    ...news.map((n) => ['/frett/' + n.slug, day(n.published_at)] as [string, string]),
    ...albums.map((a) => ['/album/' + a.slug, day(a.updated_at)] as [string, string]),
    ...events.map((e) => ['/vidburdur/' + e.id, day(e.updated_at)] as [string, string]),
  ];
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(([u, d]) => `<url><loc>${escapeHtml(origin + encodeURI(u))}</loc>${d ? `<lastmod>${d}</lastmod>` : ''}</url>`).join('\n') + '\n</urlset>\n';
  return c.body(body, 200, { 'content-type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
});

app.get('/planta/:slug', async (c) => {
  const p = await one<PlantCardRow & { id: number; description: string; bloom: string; hardiness: string; conditions: string; uses: string; price: string }>(c.env.DB,
    "SELECT * FROM plants WHERE slug = ? AND status = 'published'", c.req.param('slug'));
  if (!p) return notFound(c);
  const catPage = await one<{ path: string; title: string }>(c.env.DB, "SELECT path, title FROM pages WHERE slug = ? AND status = 'published'", p.category)
    ?? (TREE_CATS.includes(p.category) ? await one<{ path: string; title: string }>(c.env.DB, "SELECT path, title FROM pages WHERE slug = 'tre-og-runnar' AND status = 'published'") : null);
  const catUrl = catPage ? '/' + catPage.path + (TREE_CATS.includes(p.category) && catPage.path.endsWith('tre-og-runnar') ? '?flokkur=' + p.category : '') : '/plontur';
  const related = await all<PlantCardRow>(c.env.DB, `SELECT ${PLANT_COLS} FROM plants WHERE status = 'published' AND category = ? AND id <> ? AND image <> '' ORDER BY random() LIMIT 4`, p.category, p.id);
  const facts: [IconName, string, string][] = ([
    ['ruler', 'Hæð', p.height],
    ['flower', 'Blóm', p.bloom],
    ['sun', 'Birta', p.light ? LIGHT[p.light] : ''],
    ['leaf', 'Harðgerð', p.hardiness ? HARDINESS[p.hardiness] : ''],
  ] as [IconName, string, string][]).filter((f) => f[2]);
  return render(c, p.name, (
    <article class="plant-page">
      <PageHead title={p.name} lead={p.latin || undefined} />
      <div class="wrap block plant-layout">
        <figure class="plant-hero">{p.image ? <img src={p.image} alt={p.name} /> : <img class="ph" src="/img/flora-takn.png" alt="" />}</figure>
        <div class="plant-info">
          <p class="plant-meta">
            <a class="kind-tag" href={catUrl}>{PLANT_CATEGORIES[p.category] ?? 'Plöntur'}</a>
            {p.rock === '1' && <span class="kind-tag">Steinhæðaplanta</span>}
            {p.in_stock && <span class={'kind-tag stock-' + p.in_stock}>{IN_STOCK[p.in_stock]}</span>}
          </p>
          {facts.length > 0 && (
            <dl class="plant-facts">
              {facts.map(([icon, label, value]) => <div><dt><Icon name={icon} />{label}</dt><dd>{value}</dd></div>)}
            </dl>
          )}
          {p.description && <Prose html={p.description} />}
          {p.conditions && <><h2 class="plant-h">Aðstæður</h2><p>{p.conditions}</p></>}
          {p.uses && <><h2 class="plant-h">Hentar í</h2><p>{p.uses}</p></>}
          {p.price && <p class="plant-price">Verð: <b>{p.price}</b></p>}
          <p><WishButton slug={p.slug} name={p.name} big /></p>
          <p class="plant-ask">Viltu vita hvort plantan er til? Hringdu í okkur eða <a href="/um-floru/hafa-samband">sendu okkur línu</a>.</p>
          <p><a href={catUrl}><Icon name="chevronLeft" />{catPage?.title ?? 'Plöntuskráin'}</a></p>
        </div>
      </div>
      {related.length > 0 && (
        <section class="wrap block">
          <h2>Fleiri í sama flokki</h2>
          <ul class="plant-grid">{related.map((r) => <PlantCard p={r} />)}</ul>
        </section>
      )}
    </article>
  ), { description: plainText(p.description, 160) || [p.latin, p.bloom, p.height].filter(Boolean).join('. ') || undefined, image: p.image || undefined });
});

type Ad = { title: string; image: string; url: string };

/** Auglýsing: mynd með tengli (merkt sem auglýsing fyrir skjálesara, ekki sýnilega) */
const AdBanner = ({ ad }: { ad: Ad }) => (
  <div class="ad" role="complementary" aria-label="Auglýsing">
    {ad.url
      ? <a href={ad.url} target="_blank" rel="noopener sponsored"><img src={ad.image} alt={ad.title} loading="lazy" /></a>
      : <img src={ad.image} alt={ad.title} loading="lazy" />}
  </div>
);

// ---------- Fréttir ----------

// Deilihnappar (fréttir, viðburðir, albúm, úrslit): Facebook, afrita hlekk og (í síma) deiliglugga tækisins
const ShareBar = ({ url, title }: { url: string; title: string }) => (
  <div class="share-bar" data-share-url={url} data-share-title={title}>
    <span class="share-label">Deila</span>
    <a class="share-btn fb" href={'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url)} target="_blank" rel="noopener" data-share-fb><Icon name="facebook" />Facebook</a>
    <button type="button" class="share-btn" data-share-copy><Icon name="link" /><span>Afrita hlekk</span></button>
    <button type="button" class="share-btn" data-share-native hidden><Icon name="share" />Deila…</button>
  </div>
);
/** Til baka á yfirlit: texti með ör í hring */
const BackLink = ({ href, label }: { href: string; label: string }) => (
  <p class="back-row"><a class="back-link" href={href}><Icon name="chevronLeft" />{label}</a></p>
);

app.get('/frett/:slug', async (c) => {
  const n = await one<NewsRow & { id: number; club_name: string | null; album_slug: string | null }>(c.env.DB,
    `SELECT n.*, cl.name AS club_name, a.slug AS album_slug FROM news n LEFT JOIN clubs cl ON cl.id = n.club_id LEFT JOIN albums a ON a.id = n.album_id
     WHERE n.slug = ? AND n.status = 'published' AND n.published_at <= datetime('now')`, c.req.param('slug'));
  if (!n) return notFound(c);
  // Útrunnin frétt („Birtist til“ liðið): vísað á forsíðuna í stað þess að sýna gamla frétt
  const exp = (n as { expires_at?: string | null }).expires_at;
  if (exp && exp <= new Date().toISOString().slice(0, 19).replace('T', ' ')) return c.redirect('/', 302);
  return newsPage(c, n);
});

type NewsFull = NewsRow & { club_name: string | null; album_slug: string | null; event_id?: number | null; result_id?: number | null };

/** Mót/viðburður og úrslit sem frétt er tengd. Ef aðeins mót er valið fylgja úrslit þess sjálfkrafa. */
async function newsLinks(db: D1Database, eventId: number | null, resultId: number | null) {
  const hide = await hideGamesSql(db);
  const events = eventId ? await all<EventRow>(db, `SELECT id, kind, title, starts_at, ends_at, location, sport, image, game_id, result, age_groups FROM events WHERE id = ? AND status = 'published'${hide}`, eventId) : [];
  const results = resultId
    ? await all<ResultRow>(db, `SELECT id, title, date, sport, score FROM results WHERE id = ? AND status = 'published'${hide}`, resultId)
    : events.length ? await all<ResultRow>(db, `SELECT id, title, date, sport, score FROM results WHERE event_id = ? AND status = 'published'${hide} ORDER BY date, id`, eventId) : [];
  return { events, results };
}

/** Fréttir sem tengjast móti/viðburði eða úrslitum (aðeins þær sem eru í birtingu) */
async function linkedNews(db: D1Database, where: string, ...params: unknown[]) {
  return all<{ slug: string; title: string; published_at: string }>(db,
    `SELECT slug, title, published_at FROM news WHERE status = 'published' AND published_at <= datetime('now') AND (expires_at IS NULL OR expires_at > datetime('now')) AND (${where}) ORDER BY published_at DESC LIMIT 10`, ...params);
}
const NewsLinks = ({ news }: { news: { slug: string; title: string; published_at: string }[] }) => news.length > 0
  ? <><h2>Fréttir</h2><ul class="news-link-list">{news.map((x) => <li><a href={'/frett/' + x.slug}>{x.title}</a> <time class="muted" datetime={x.published_at}>{dateLong(x.published_at)}</time></li>)}</ul></>
  : null;
async function newsPage(c: Context<AppEnv>, n: NewsFull, preview = false) {
  const linked = await newsLinks(c.env.DB, Number(n.event_id) || null, Number(n.result_id) || null);
  const crumb = await modulePage(c.env.DB, 'news', { title: 'Fréttir', path: '/frettir' });
  return render(c, n.title, (
    <article class="article">
      <PageHead title={n.title} crumbs={[crumb]} kicker={n.kind === 'grein' ? 'Grein' : 'Frétt'} />
      <div class="wrap article-body">
        <p class="meta">
          <time datetime={n.published_at}>{dateLong(n.published_at)}</time>
          {n.club_name && <> · {n.club_name}</>}
        </p>
        {n.image && <figure class="lead-img"><img src={sized(n.image, 1280)} srcset={srcset(n.image, [640, 960, 1280, 1920])} sizes="(max-width: 1200px) 100vw, 1200px" alt="" /></figure>}
        <Prose html={n.body} />
        {n.author && <p class="meta article-author">Höfundur: {n.author}</p>}
        {n.album_slug && <p><a class="btn" href={'/album/' + n.album_slug}>Skoða myndir<Icon name="chevronRight" /></a></p>}
        {(linked.events.length > 0 || linked.results.length > 0) && <section class="news-links" aria-label="Tengt efni">
          {linked.events.length > 0 && <><h2>{linked.events[0].kind === 'mot' ? 'Námskeiðið' : 'Viðburðurinn'}</h2><ul class="event-list">{linked.events.map((e) => <EventItem e={e} />)}</ul></>}
          {linked.results.length > 0 && <><h2>Úrslit</h2><ul class="event-list">{linked.results.map((r) => <ResultItem r={r} />)}</ul></>}
        </section>}
        <ShareBar url={`${c.env.SITE_URL}/frett/${n.slug}`} title={n.title} />
        <BackLink href={crumb.path} label="Allar fréttir" />
      </div>
    </article>
  ), { description: (n as { meta_description?: string }).meta_description || n.excerpt || plainText(n.body, 160), image: n.image || undefined, preview });
}

function sectionSearch(c: Context<AppEnv>, fields: string[], where: string[], params: unknown[], words?: string) {
  const term = (c.req.query('q') ?? '').trim().slice(0, 100);
  // Íslenskir hástafir og kommulaus leit („korfubolti“ finnur „Körfubolti“): sjá src/leit.ts
  searchWhere(fields, words ?? term, where, params);
  return term;
}

function sectionUrl(base: string, filters: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  return query.size ? `${base}?${query}` : base;
}

function SectionSearchField({ term, placeholder }: { term: string; placeholder: string }) {
  return <>
    <FilterField id="section-search" label="Leit">
      <input id="section-search" name="q" type="search" value={term} maxlength={100} placeholder={placeholder} />
    </FilterField>
    <span class="sr" role="status" data-section-status></span>
  </>;
}

async function newsList(c: Context<AppEnv>, kind?: string | string[]) {
  const kinds = kind ? ([] as string[]).concat(kind) : [];
  const page = pageNum(c);
  const ar = c.req.query('ar');
  const year = ar && /^\d{4}$/.test(ar) ? ar : undefined;
  const where = ["status = 'published'", "published_at <= datetime('now')", "(expires_at IS NULL OR expires_at > datetime('now'))"];
  const params: unknown[] = [];
  if (kinds.length) { where.push(`kind IN (${kinds.map(() => '?').join(',')})`); params.push(...kinds); }
  if (year) { where.push("substr(published_at, 1, 4) = ?"); params.push(year); }
  const term = sectionSearch(c, ['title', 'excerpt', 'body', 'author'], where, params);
  const rows = await all<NewsRow>(c.env.DB, `SELECT slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE ${where.join(' AND ')} ORDER BY published_at DESC LIMIT ? OFFSET ?`, ...params, PER_PAGE + 1, (page - 1) * PER_PAGE);
  const years = await all<{ y: string }>(c.env.DB, `SELECT DISTINCT substr(published_at, 1, 4) AS y FROM news WHERE status = 'published' AND published_at <= datetime('now') AND (expires_at IS NULL OR expires_at > datetime('now')) ${kinds.length ? `AND kind IN (${kinds.map(() => '?').join(',')})` : ''} ORDER BY y DESC`, ...kinds);
  return { rows: rows.slice(0, PER_PAGE), hasNext: rows.length > PER_PAGE, page, years: years.map((y) => y.y).filter(Boolean), year, term };
}

const NewsListing = ({ data, base }: { data: Awaited<ReturnType<typeof newsList>>; base: string }) => (
  <>
    <form action={base} method="get" class="filter-row" role="search" aria-label="Leita í fréttum og greinum" data-section-search>
      <SectionSearchField term={data.term} placeholder="Titill, efni eða höfundur" />
      {data.years.length > 0 && <YearFilter id="news-year" years={data.years} year={data.year} />}
      <button class="btn">Leita</button>
    </form>
    <div id="section-results" data-count={data.rows.length}>
      {data.rows.length ? <div class="news-grid">{data.rows.map((n) => <NewsCard n={n} />)}</div> : <p class="muted">Engar fréttir fundust.</p>}
      <Pager page={data.page} hasNext={data.hasNext} base={sectionUrl(base, { ar: data.year, q: data.term })} />
    </div>
  </>
);

// ---------- Viðburðir, mót, úrslit ----------

// Leikur eftir auðkenni í leikjadagskránni: MyTicket.is vísar hingað af sölusíðu leiksins
app.get('/leikur/:game', async (c) => {
  const e = await one<{ id: number }>(c.env.DB, `SELECT id FROM events WHERE game_id = ? AND status = 'published'${await hideGamesSql(c.env.DB)}`, c.req.param('game'));
  return e ? c.redirect('/vidburdur/' + e.id, 302) : notFound(c);
});

app.get('/vidburdur/:id{[0-9]+}', async (c) => {
  const e = await one<EventRow & { description: string; url: string; age_groups: string; organizer: string; reg_deadline: string | null; attachment: string; club_name: string | null }>(c.env.DB,
    `SELECT e.*, cl.name AS club_name FROM events e LEFT JOIN clubs cl ON cl.id = e.club_id WHERE e.id = ? AND e.status = 'published'${await hideGamesSql(c.env.DB, 'e.')}`, c.req.param('id'));
  if (!e) return notFound(c);
  return eventPage(c, e);
});

type EventFull = EventRow & { description: string; url: string; age_groups: string; organizer: string; reg_deadline: string | null; attachment: string; club_name: string | null };
async function eventPage(c: Context<AppEnv>, e: EventFull, preview = false) {
  const results = e.id ? await all<ResultRow>(c.env.DB, "SELECT id, title, date, sport, score FROM results WHERE event_id = ? AND status = 'published' AND game_id IS NULL", e.id) : [];
  const albums = e.id ? await all<{ slug: string; title: string }>(c.env.DB, 'SELECT slug, title FROM albums WHERE event_id = ?', e.id) : [];
  const news = e.id ? await linkedNews(c.env.DB, 'event_id = ? OR result_id IN (SELECT id FROM results WHERE event_id = ?)', e.id, e.id) : [];
  const isMot = e.kind === 'mot';
  const when = e.ends_at && e.ends_at.slice(0, 10) !== e.starts_at.slice(0, 10)
    ? `${dateLong(e.starts_at)} – ${dateLong(e.ends_at)}`
    : `${weekday(e.starts_at)} ${dateLong(e.starts_at)} ${timeOf(e.starts_at)}`;
  return render(c, e.title, (
    <article class="article">
      <PageHead title={e.title} crumbs={[await modulePage(c.env.DB, 'events', { title: 'Viðburðir', path: '/vidburdir' })]} />
      <div class="wrap article-body">
        <dl class="facts-list">
          {e.result && <div><dt>Úrslit</dt><dd><Score s={e.result} /></dd></div>}
          <div><dt>Hvenær</dt><dd>{when}</dd></div>
          {e.location && <div><dt>Hvar</dt><dd>{e.location}</dd></div>}
          {e.sport && <div><dt>Íþróttagrein</dt><dd>{e.sport}</dd></div>}
          {e.age_groups && <div><dt>Aldursflokkar</dt><dd>{e.age_groups}</dd></div>}
          {(e.organizer || e.club_name) && <div><dt>Umsjón</dt><dd>{e.organizer || e.club_name}</dd></div>}
          {e.reg_deadline && <div><dt>Skráningarfrestur</dt><dd>{dateLong(e.reg_deadline)}</dd></div>}
        </dl>
        {e.image && <figure class="lead-img"><img src={sized(e.image, 1280)} srcset={srcset(e.image, [640, 960, 1280, 1920])} sizes="(max-width: 1200px) 100vw, 1200px" alt="" /></figure>}
        <Prose html={e.description} />
        <p class="btn-row">
          {e.game_id && !e.game_id.startsWith('abler:') && !e.result && <myticket-buy game={e.game_id}></myticket-buy>}
          {/* Leikir frá sérsamböndum (KKÍ, KSÍ, BLÍ) þurfa ekki skráningarhnapp */}
          {e.url && !(e.game_id && !e.game_id.startsWith('abler:')) && <a class="btn" href={e.url} rel="noopener">Skráning og nánari upplýsingar</a>}
          {e.attachment && <a class="btn ghost" href={e.attachment}><Icon name="file" />{isMot ? 'Boðsbréf og reglugerð' : 'Fylgiskjal'}</a>}
          <a class="btn ghost" href={`/vidburdur/${e.id}.ics`}><Icon name="calendar" />Bæta í dagatal</a>
        </p>
        {results.length > 0 && <><h2>Úrslit</h2><ul class="event-list">{results.map((r) => <ResultItem r={r} />)}</ul></>}
        <NewsLinks news={news} />
        {albums.length > 0 && <><h2>Myndir</h2><ul>{albums.map((a) => <li><a href={'/album/' + a.slug}>{a.title}</a></li>)}</ul></>}
        <ShareBar url={`${c.env.SITE_URL}/vidburdur/${e.id}`} title={e.title} />
        <BackLink href="/dagskra/vidburdir" label="Allir leikir og viðburðir" />
      </div>
    </article>
  ), { description: (e as { meta_description?: string }).meta_description || plainText(e.description, 160) || `${e.title}, ${when}`, image: e.image || undefined, preview });
}

/** Forskoðun úr vefumsjón: frétt eða viðburður eins og það mun birtast, úr óvistuðum gildum formsins */
export async function previewPage(c: Context<AppEnv>, table: string, row: Record<string, unknown>) {
  const db = c.env.DB;
  const str = (k: string) => (row[k] == null ? '' : String(row[k]));
  const club = row.club_id ? (await one<{ name: string }>(db, 'SELECT name FROM clubs WHERE id = ?', row.club_id))?.name ?? null : null;
  if (table === 'news') {
    const album = row.album_id ? (await one<{ slug: string }>(db, 'SELECT slug FROM albums WHERE id = ?', row.album_id))?.slug ?? null : null;
    return newsPage(c, { ...(row as unknown as NewsRow), title: str('title') || '(Án fyrirsagnar)', kind: str('kind') || 'frett', body: str('body'), image: str('image'),
      excerpt: str('excerpt'), author: str('author'), slug: str('slug'), published_at: str('published_at') || new Date().toISOString().slice(0, 16).replace('T', ' ') + ':00',
      club_name: club, album_slug: album, event_id: Number(row.event_id) || null, result_id: Number(row.result_id) || null }, true);
  }
  return eventPage(c, { ...(row as unknown as EventFull), id: Number(row.id) || 0, title: str('title') || '(Án heitis)', kind: str('kind') || 'vidburdur',
    starts_at: str('starts_at') || new Date().toISOString().slice(0, 10), ends_at: str('ends_at') || null, location: str('location'), sport: str('sport'),
    image: str('image'), game_id: str('game_id') || null, result: str('result'), description: str('description'), url: str('url'), age_groups: str('age_groups'),
    organizer: str('organizer'), reg_deadline: str('reg_deadline') || null, attachment: str('attachment'), club_name: club }, true);
}

function icsDate(d: string) {
  if (d.length <= 10) return `;VALUE=DATE:${d.replace(/-/g, '')}`;
  return ':' + d.replace(' ', 'T').replace(/[-:]/g, '').slice(0, 15) + 'Z';
}
function icsEscape(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}
function icsEvent(site: string, e: EventRow & { description?: string }) {
  return [
    'BEGIN:VEVENT', `UID:flora-${e.id}@floragardyrkjustod.is`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART${icsDate(e.starts_at)}`, ...(e.ends_at ? [`DTEND${icsDate(e.ends_at)}`] : []),
    `SUMMARY:${icsEscape(e.title)}`, ...(e.location ? [`LOCATION:${icsEscape(e.location)}`] : []),
    `URL:${site}/vidburdur/${e.id}`, ...(e.description ? [`DESCRIPTION:${icsEscape(plainText(e.description, 500))}`] : []), 'END:VEVENT',
  ];
}
/** Línur lengri en 75 bæti eru brotnar eins og RFC 5545 segir til um (án þess að skipta UTF-8 staf) */
function icsFold(line: string) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
function ics(lines: string[]) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Flora//Vefur//IS', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Flóra', ...lines, 'END:VCALENDAR'].map(icsFold).join('\r\n');
}
app.get('/vidburdur/:id{[0-9]+\\.ics}', async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  const e = await one<EventRow & { description: string }>(c.env.DB, `SELECT * FROM events WHERE id = ? AND status = 'published'${await hideGamesSql(c.env.DB)}`, id);
  if (!e) return notFound(c);
  return c.body(ics(icsEvent(c.env.SITE_URL, e)), 200, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="flora-${id}.ics"` });
});
app.get('/dagatal.ics', async (c) => {
  const rows = await all<EventRow & { description: string }>(c.env.DB, `SELECT * FROM events WHERE status = 'published' AND starts_at >= date('now', '-60 days')${await hideGamesSql(c.env.DB)} ORDER BY starts_at`);
  return c.body(ics(rows.flatMap((e) => icsEvent(c.env.SITE_URL, e))), 200, { 'content-type': 'text/calendar; charset=utf-8' });
});

/** Árgangar sem heiti æfingar nær til: „8.fl 2023“ → 2023, „8.fl 2021-2022“ → 2021 og 2022. Tómt ef ekkert ártal.
 *  Ártöl síðustu tveggja ára og framtíðar eru ártöl móta („Orkumótið 2027“), ekki fæðingarár, og teljast ekki með. */
function eventYears(name: string): Set<number> {
  const out = new Set<number>();
  const latest = new Date().getUTCFullYear() - 2;
  for (const m of name.matchAll(/(?<!\d)((?:19|20)\d\d)(?:\s*[-–]\s*((?:19|20)\d\d))?(?!\d)/g)) {
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let y = Math.min(a, b); y <= Math.max(a, b) && y - Math.min(a, b) < 10; y++) if (y <= latest) out.add(y);
  }
  return out;
}

/**
 * Æfingar hóps sem dagatal til áskriftar: /dagskra/aefingar/hopur/647.ics (?ar=2023 sýnir aðeins æfingar þess árgangs),
 * eða fleiri hópar saman: /dagskra/aefingar.ics?hopar=647:2023,1473. Æfingar án ártals í heiti eru alltaf með.
 * Aðeins opin gögn úr Abler (tími, staður, heiti hóps); aflýstar æfingar fá STATUS:CANCELLED.
 * Dagatalsforrit sækja slóðina reglulega, svo breytingar í Abler skila sér sjálfar.
 */
async function groupCalendar(c: Context<AppEnv>, wanted: { id: number; year: number | null }[]) {
  if (!wanted.length || wanted.length > 12 || !(await featureFlags(c.env.DB)).abler) return notFound(c);
  const snap = await ablerSnapshot(c.env.DB);
  const names = await ablerGroupNames(c.env.DB);
  const groups = wanted.map((w) => ({ w, g: snap.groups.find((g) => g.id === w.id) }))
    .filter((x): x is { w: { id: number; year: number | null }; g: AblerGroup } => !!x.g && !names.get(x.g.id)?.hidden);
  if (!groups.length) return notFound(c);
  const label = (g: AblerGroup) => names.get(g.id)?.name || g.name;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const dt = (iso: string) => iso.replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const match = (e: AblerEvent) => groups.find(({ w }) => {
    if (w.id !== e.groupId) return false;
    if (!w.year) return true;
    const ys = eventYears(e.name);
    return !ys.size || ys.has(w.year);
  });
  const lines = snap.events.flatMap((e) => {
    const hit = e.groupId ? match(e) : undefined;
    if (!hit) return [];
    const canceled = e.status === 'CANCELED';
    const reason = canceled ? e.description.split('\n')[0].trim().slice(0, 200) : '';
    return [
      'BEGIN:VEVENT', `UID:abler-${e.id}@hamarsport.is`, `DTSTAMP:${stamp}`, `DTSTART:${dt(e.start)}`, ...(e.end ? [`DTEND:${dt(e.end)}`] : []),
      `SUMMARY:${icsEscape(`${canceled ? 'Aflýst: ' : ''}${e.name}`)}`, `LOCATION:${icsEscape(ablerPlace(e))}`,
      `DESCRIPTION:${icsEscape([label(hit.g), reason].filter(Boolean).join('\n'))}`,
      ...(canceled ? ['STATUS:CANCELLED'] : []), `URL:${c.env.SITE_URL}/dagskra/aefingar`, 'END:VEVENT',
    ];
  });
  const one0 = groups.length === 1 ? groups[0] : null;
  const name = one0 ? `Hamar: ${label(one0.g)}${one0.w.year ? ` (${one0.w.year})` : ''}` : 'Hamar: æfingar';
  const body = ics(lines).replace('X-WR-CALNAME:Hamar', `X-WR-CALNAME:${icsEscape(name)}\r\nREFRESH-INTERVAL;VALUE=DURATION:PT1H\r\nX-PUBLISHED-TTL:PT1H`);
  return c.body(body, 200, { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'public, max-age=900' });
}
const calYear = (s: string | undefined) => { const y = parseInt(s ?? '', 10); return y >= 1900 && y <= 2100 ? y : null; };
app.get('/dagskra/aefingar/hopur/:id{[0-9]+\\.ics}', (c) => groupCalendar(c, [{ id: parseInt(c.req.param('id'), 10), year: calYear(c.req.query('ar')) }]));
app.get('/dagskra/aefingar.ics', (c) => groupCalendar(c, (c.req.query('hopar') ?? '').split(',').map((s) => s.trim().split(':'))
  .map(([id, y]) => ({ id: parseInt(id, 10), year: calYear(y) })).filter((w) => w.id > 0)));

async function eventList(c: Context<AppEnv>, fixed: 'vidburdur' | 'mot' | null) {
  const t = c.req.query('tegund');
  const kind = fixed ?? (t === 'mot' || t === 'vidburdur' ? t : null);
  const past = c.req.query('lidid') === '1';
  const page = pageNum(c);
  const sport = c.req.query('grein') || '';
  const where = ["status = 'published'", past ? "substr(coalesce(ends_at, starts_at), 1, 10) < ?" : "substr(coalesce(ends_at, starts_at), 1, 10) >= ?"];
  const params: unknown[] = [today()];
  if (kind) { where.push('kind = ?'); params.push(kind); }
  if (sport) { where.push('sport = ?'); params.push(sport); }
  const noGames = await hideGamesSql(c.env.DB);
  if (noGames) where.push(NO_FED_GAMES());
  const term = sectionSearch(c, ['title', 'description', 'sport', 'location', 'organizer'], where, params);
  const rows = await all<EventRow>(c.env.DB, `SELECT id, kind, title, starts_at, ends_at, location, sport, image, game_id, result, age_groups FROM events WHERE ${where.join(' AND ')} ORDER BY starts_at ${past ? 'DESC' : 'ASC'}, id LIMIT ? OFFSET ?`, ...params, EVENTS_PER_PAGE + 1, (page - 1) * EVENTS_PER_PAGE);
  const sports = await all<{ sport: string }>(c.env.DB, `SELECT DISTINCT sport FROM events WHERE sport != '' ${kind ? 'AND kind = ?' : ''}${noGames} ORDER BY sport`, ...(kind ? [kind] : []));
  return { rows: rows.slice(0, EVENTS_PER_PAGE), hasNext: rows.length > EVENTS_PER_PAGE, page, past, sport, kind, fixed: !!fixed, sports: sports.map((s) => s.sport), term };
}

const EventListing = ({ data, base }: { data: Awaited<ReturnType<typeof eventList>>; base: string }) => {
  const groups = new Map<string, EventRow[]>();
  for (const e of data.rows) {
    const k = monthYear(e.starts_at);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  return (
    <>
      <form action={base} method="get" class="filter-row" role="search" aria-label="Leita í viðburðum og námskeiðum" data-section-search>
        <SectionSearchField term={data.term} placeholder="Heiti eða staður" />
        <FilterField id="event-period" label="Tímabil">
          <select id="event-period" name="lidid">
            <option value="">Framundan</option>
            <option value="1" selected={data.past}>Liðið</option>
          </select>
        </FilterField>
        {!data.fixed && (
          <FilterField id="event-kind" label="Tegund">
            <select id="event-kind" name="tegund">
              <option value="">Allar tegundir</option>
              <option value="mot" selected={data.kind === 'mot'}>Námskeið</option>
              <option value="vidburdur" selected={data.kind === 'vidburdur'}>Viðburðir</option>
            </select>
          </FilterField>
        )}
        {data.sports.length > 0 && <FilterField id="grein" label="Íþróttagrein">
          <select id="grein" name="grein" data-refresh-options>
            <option value="">Allar greinar</option>
            {data.sport && !data.sports.includes(data.sport) && <option value={data.sport} selected>{data.sport}</option>}
            {data.sports.map((s) => <option value={s} selected={s === data.sport}>{s}</option>)}
          </select>
        </FilterField>}
        <a class="ics-link" href="/dagatal.ics"><Icon name="calendar" />Bæta við dagatali</a>
        <button class="btn">Leita</button>
      </form>
      <div id="section-results" data-count={data.rows.length}>
        {data.rows.length === 0 && <p class="muted">{data.term ? 'Engir viðburðir eða námskeið fundust.' : 'Ekkert skráð.'}</p>}
        {[...groups].map(([month, list]) => (
          <section class="month-group">
            <h2>{month}</h2>
            <ul class="event-list wide">{list.map((e) => <EventItem e={e} />)}</ul>
          </section>
        ))}
        <Pager page={data.page} hasNext={data.hasNext} prevLabel={data.past ? 'Nýrri' : 'Fyrri'} nextLabel={data.past ? 'Eldri' : 'Næstu'}
          base={sectionUrl(base, { q: data.term, lidid: data.past ? '1' : undefined, tegund: data.fixed ? undefined : data.kind ?? undefined, grein: data.sport || undefined })} />
      </div>
    </>
  );
};

// ---------- Skjal: texti fundargerðar eða annars skjals á vefnum ----------
// Opnast í glugga í skjalalistanum (?brot=1 skilar aðeins textanum) eða sem sérsíða með deilitengli.
const DOC_CATS: Record<string, string> = { fundargerd: 'Fundargerð', arsskyrsla: 'Ársskýrsla', arsreikningur: 'Ársreikningur', log: 'Lög og reglur', eydublad: 'Eyðublað', aaetlun: 'Stefna eða áætlun', utgafa: 'Blað eða leikskrá', annad: 'Skjal' };
const fileKind = (f: string) => /\.pdf$/i.test(f) ? 'PDF' : /\.docx?$/i.test(f) ? 'Word' : /\.xlsx?$/i.test(f) ? 'Excel' : 'skjal';

app.get('/skjal/:id{[0-9]+}', async (c) => {
  const d = await one<{ id: number; title: string; category: string; date: string; file: string; body: string; content: string }>(c.env.DB,
    'SELECT id, title, category, date, file, body, content FROM documents WHERE id = ?', c.req.param('id'));
  if (!d) return notFound(c);
  if (!d.content) return d.file ? c.redirect(d.file, 302) : notFound(c);
  const download = d.file ? <a class="btn ghost" href={d.file} download><Icon name="download" />Sækja frumskjal ({fileKind(d.file)})</a> : null;
  if (c.req.query('brot') === '1') {
    c.header('Cache-Control', 'no-store');
    return c.html((<div class="doc-view"><Prose html={d.content} />{download && <p class="doc-actions">{download}</p>}</div>).toString());
  }
  const list = await modulePage(c.env.DB, 'documents', { title: 'Lög og skjöl', path: '/felagid/log-og-skjol' });
  return render(c, d.title, (
    <article class="article">
      <PageHead title={d.title} crumbs={[{ title: list.title, path: list.path }]} kicker={DOC_CATS[d.category] ?? 'Skjal'} />
      <div class="wrap article-body reading">
        <p class="meta">{dateLong(d.date)}</p>
        <div class="doc-view table-wrap"><Prose html={d.content} /></div>
        {download && <p class="doc-actions">{download}</p>}
        <ShareBar url={`${c.env.SITE_URL}/skjal/${d.id}`} title={d.title} />
        <p class="back-row"><a class="back-link" href={list.path}><Icon name="chevronLeft" />Öll skjöl</a></p>
      </div>
    </article>
  ), { description: `${DOC_CATS[d.category] ?? 'Skjal'}: ${d.title}, ${dateLong(d.date)}` });
});

app.get('/urslit/:id{[0-9]+}', async (c) => {
  const r = await one<{ id: number; title: string; date: string; sport: string; body: string; attachment: string; event_id: number | null; score: string; game_id: string | null; competition: string | null; organizer: string | null; location: string | null; url: string | null }>(c.env.DB,
    `SELECT r.*, e.age_groups AS competition, e.organizer, e.location, e.url FROM results r LEFT JOIN events e ON e.id = r.event_id
     WHERE r.id = ? AND r.status = 'published'${await hideGamesSql(c.env.DB, 'r.')}`, c.req.param('id'));
  if (!r) return notFound(c);
  const auto = !!r.game_id;
  const news = await linkedNews(c.env.DB, r.event_id ? 'result_id = ? OR (result_id IS NULL AND event_id = ?)' : 'result_id = ?', r.id, ...(r.event_id ? [r.event_id] : []));
  const title = r.score ? `${r.title} ${r.score}` : r.title;
  return render(c, title, (
    <article class="article">
      <PageHead title={r.title} crumbs={[{ title: 'Dagskrá', path: '/dagskra' }, { title: 'Úrslit', path: '/dagskra/urslit' }]} kicker="Úrslit" />
      <div class="wrap article-body wide">
        {auto ? <>
          <p class="result-score"><Score s={r.score} /></p>
          <dl class="facts-list">
            <div><dt>Dagsetning</dt><dd>{dateLong(r.date)}</dd></div>
            {r.sport && <div><dt>Íþróttagrein</dt><dd><SportTag sport={r.sport} /></dd></div>}
            {r.competition && <div><dt>Keppni</dt><dd>{r.competition}</dd></div>}
            {r.location && <div><dt>Staður</dt><dd>{r.location}</dd></div>}
          </dl>
          <p class="btn-row">
            {r.event_id && <a class="btn ghost" href={'/vidburdur/' + r.event_id}>Um leikinn</a>}
            {/^https:\/\//i.test(r.url ?? '') && <a class="btn ghost" href={r.url!} rel="noopener"><Icon name="external" />Á vef {r.organizer || 'sérsambandsins'}</a>}
          </p>
          {r.body && <Prose html={r.body} />}
          <p class="muted small">Úrslitin eru sótt sjálfkrafa af vef {r.organizer || 'sérsambandsins'}.</p>
        </> : <>
          <p class="meta">{dateLong(r.date)}{r.sport && <> · {r.sport}</>}{r.event_id && <> · <a href={'/vidburdur/' + r.event_id}>Um mótið</a></>}</p>
          {r.score && <p class="result-score"><Score s={r.score} /></p>}
          {r.body && <div class="table-wrap"><Prose html={r.body} /></div>}
          {r.attachment && <p><a class="btn ghost" href={r.attachment}><Icon name="file" />Úrslit í skjali</a></p>}
        </>}
        <NewsLinks news={news} />
        <ShareBar url={`${c.env.SITE_URL}/urslit/${r.id}`} title={title} />
        <BackLink href="/dagskra/urslit" label="Öll úrslit" />
      </div>
    </article>
  ), { description: auto ? `${r.title} ${r.score}${r.competition ? ` (${r.competition})` : ''}, ${dateLong(r.date)}` : undefined });
});

async function resultList(c: Context<AppEnv>) {
  const page = pageNum(c);
  const sport = c.req.query('grein') || '';
  const noGames = await hideGamesSql(c.env.DB);
  const years = (await all<{ y: string }>(c.env.DB, `SELECT DISTINCT substr(date, 1, 4) AS y FROM results WHERE status = 'published'${noGames} ORDER BY y DESC`)).map((y) => y.y);
  // Sjálfgefið nýjasta árið; „oll“ sýnir öll ár
  const year = c.req.query('ar') || (sport ? 'oll' : years[0] || 'oll');
  const where = ["status = 'published'" + noGames];
  const params: unknown[] = [];
  if (sport) { where.push('sport = ?'); params.push(sport); }
  if (/^\d{4}$/.test(year)) { where.push('substr(date, 1, 4) = ?'); params.push(year); }
  const term = sectionSearch(c, ['title', 'sport', 'body', '(SELECT age_groups FROM events e WHERE e.id = results.event_id)'], where, params);
  const rows = await all<ResultRow>(c.env.DB, `SELECT id, title, date, sport, score, (SELECT age_groups FROM events e WHERE e.id = results.event_id AND results.game_id IS NOT NULL) AS competition FROM results WHERE ${where.join(' AND ')} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`, ...params, EVENTS_PER_PAGE + 1, (page - 1) * EVENTS_PER_PAGE);
  const sports = (await all<{ sport: string }>(c.env.DB, `SELECT DISTINCT sport FROM results WHERE sport != ''${noGames} ORDER BY sport`)).map((s) => s.sport);
  return { rows: rows.slice(0, EVENTS_PER_PAGE), hasNext: rows.length > EVENTS_PER_PAGE, page, sport, year, sports, years, term };
}

// ---------- Æfingar: sameiginleg stundaskrá og tafla hverrar deildar ----------

const DAYS = ['', 'Mánudagur', 'Þriðjudagur', 'Miðvikudagur', 'Fimmtudagur', 'Föstudagur', 'Laugardagur', 'Sunnudagur'];
const GENDERS: Record<string, string> = { kk: 'Strákar / karlar', kvk: 'Stelpur / konur' };
type PracticeRow = { id: number; club_id: number; club_name: string; club_slug: string; club_abler: string; group_name: string; age: string; gender: string; day: number; start_time: string; end_time: string; location: string; coach: string; abler_url: string; note: string; abler_division_id: number | null; abler_extra_divisions: string; cancel?: { date: string; reason: string } };

const PRACTICE_SQL = `SELECT p.*, cl.name AS club_name, cl.slug AS club_slug, cl.abler_url AS club_abler, cl.abler_division_id, cl.abler_extra_divisions FROM practices p JOIN clubs cl ON cl.id = p.club_id`;

/** Merkir æfingar sem er aflýst í Abler næstu 7 daga (gögn úr Abler eru sótt á klukkutíma fresti) */
async function withCancellations(db: D1Database, rows: PracticeRow[]): Promise<PracticeRow[]> {
  if (!rows.some((p) => p.abler_division_id)) return rows;
  try {
    const snap = await ablerSnapshot(db);
    if (!snap.fetchedAt || Date.now() - Date.parse(snap.fetchedAt.replace(' ', 'T') + 'Z') > 2 * 86400_000) return rows;
    const map = ablerCancellations(snap, rows.map((p) => ({ id: p.id, day: p.day, start_time: p.start_time, group_name: p.group_name, divisions: ablerDivisionsOf(p) })));
    return map.size ? rows.map((p) => (map.has(p.id) ? { ...p, cancel: map.get(p.id) } : p)) : rows;
  } catch { return rows; }
}
const shortDate = (d: string) => dateLong(d).replace(/ \d{4}$/, '');

/** Staður úr Abler á vefnum: Skólamörk er íþróttahúsið, annars heiti salar eða fyrsti hluti heimilisfangs */
const ablerPlace = (e: { resources: string[]; location: string }) => {
  const raw = e.resources.join(', ') || e.location.split(',')[0].trim();
  return /^skólamörk$/i.test(raw) ? 'Íþróttahúsið' : /^laugaskarð/i.test(raw) ? 'Sundlaugin Laugaskarði' : raw;
};

/**
 * Æfingar deilda sem fá æfingatöfluna úr Abler (Abler-síðan í vefumsjón): æfingar næstu 7 daga, ein vika.
 * Skilar líka hvaða deildir þetta á við, svo handskráðum æfingum þeirra sé sleppt. Ef slökkt er á Abler
 * eða gögnin eru meira en tveggja daga gömul gildir handskráða taflan áfram.
 */
async function ablerPractices(db: D1Database, now = new Date()): Promise<{ clubIds: Set<number>; rows: PracticeRow[] }> {
  const none = { clubIds: new Set<number>(), rows: [] };
  if (!(await featureFlags(db)).abler) return none;
  const clubs = await all<{ id: number; name: string; slug: string; abler_url: string; abler_division_id: number | null; abler_extra_divisions: string }>(db,
    'SELECT id, name, slug, abler_url, abler_division_id, abler_extra_divisions FROM clubs WHERE practices_abler = 1 AND abler_division_id IS NOT NULL');
  if (!clubs.length) return none;
  const snap = await ablerSnapshot(db);
  if (!snap.fetchedAt || now.getTime() - Date.parse(snap.fetchedAt.replace(' ', 'T') + 'Z') > 2 * 86400_000) return none;
  const names = await ablerGroupNames(db);
  const groupName = new Map(snap.groups.map((g) => [g.id, names.get(g.id)?.name || g.name]));
  // Aldur og kyn úr handskráðu töflunni ef sami hópur er skráður þar (Abler geymir það ekki með æfingunni)
  const manual = await all<{ club_id: number; group_name: string; age: string; gender: string }>(db, 'SELECT club_id, group_name, age, gender FROM practices');
  const today = now.toISOString().slice(0, 10);
  const end = new Date(Date.parse(today) + 7 * 86400_000).toISOString().slice(0, 10);
  const rows: PracticeRow[] = [];
  for (const cl of clubs) {
    const divs = ablerDivisionsOf(cl);
    for (const e of snap.events) {
      if (e.type !== 'TRAINING' || !divs.includes(e.divisionId)) continue;
      const date = e.start.slice(0, 10);
      if (date < today || date >= end) continue;
      if (e.groupId && names.get(e.groupId)?.hidden) continue;
      const group = (e.groupId ? groupName.get(e.groupId) : '') || e.name;
      const m = manual.find((x) => x.club_id === cl.id && fold(x.group_name) === fold(group));
      const f = fold(group);
      const gender = m?.gender || (/stelp|stulk|kvenna|kvk/.test(f) ? 'kvk' : /strak|drengi|karla/.test(f) ? 'kk' : '');
      rows.push({
        id: -e.id, club_id: cl.id, club_name: cl.name, club_slug: cl.slug, club_abler: cl.abler_url, group_name: group, age: m?.age ?? '', gender,
        day: new Date(date + 'T12:00:00Z').getUTCDay() || 7, start_time: e.start.slice(11, 16), end_time: e.end.slice(11, 16),
        location: ablerPlace(e), coach: e.groupId ? [...new Set(snap.coaches.filter((co) => co.groupId === e.groupId).map((co) => co.name))].join(', ') : '',
        abler_url: '', note: '', abler_division_id: cl.abler_division_id, abler_extra_divisions: cl.abler_extra_divisions,
        cancel: e.status === 'CANCELED' ? { date, reason: e.description.split('\n')[0].trim().slice(0, 120) } : undefined,
      });
    }
  }
  return { clubIds: new Set(clubs.map((c) => c.id)), rows };
}

/** Allar æfingar vikunnar: handskráðar (með aflýsingum úr Abler) og úr Abler fyrir deildir sem nota það */
async function weekPractices(db: D1Database, clubId?: number): Promise<PracticeRow[]> {
  const ab = await ablerPractices(db);
  const manual = await all<PracticeRow>(db, `${PRACTICE_SQL}${clubId ? ' WHERE p.club_id = ?' : ''}`, ...(clubId ? [clubId] : []));
  const rows = [...await withCancellations(db, manual.filter((p) => !ab.clubIds.has(p.club_id))), ...ab.rows.filter((p) => !clubId || p.club_id === clubId)];
  const collator = new Intl.Collator('is', { sensitivity: 'base', numeric: true });
  return rows.sort((a, b) => a.day - b.day || a.start_time.localeCompare(b.start_time) || collator.compare(a.club_name, b.club_name) || collator.compare(a.group_name, b.group_name));
}

async function practiceList(c: Context<AppEnv>) {
  const deild = c.req.query('deild') || '';
  const dayQ = parseInt(c.req.query('dagur') || '', 10);
  const day = dayQ >= 1 && dayQ <= 7 ? dayQ : 0;
  const gender = c.req.query('kyn') === 'kk' || c.req.query('kyn') === 'kvk' ? c.req.query('kyn')! : '';
  const term = (c.req.query('q') ?? '').trim().slice(0, 100);
  // Aldur í leitinni („10 ára“, „4. bekkur“, „2016“) er borinn saman við aldursbil æfingarinnar, ekki texta
  const { ages, rest } = ageQuery(term);
  const words = fold(rest).split(/\s+/).filter(Boolean);
  const week = await weekPractices(c.env.DB);
  const rows = week.filter((p) => (!deild || p.club_slug === deild) && (!day || p.day === day)
    // Kyn: æfingar fyrir öll kyn birtast alltaf með
    && (!gender || p.gender === gender || p.gender === '')
    && words.every((w) => fold([p.group_name, p.age, p.location, p.coach, p.club_name].join(' ')).includes(w))
    && (!ages || (() => { const r = practiceAges(p.age, p.group_name, p.club_slug); return !!r && r[0] <= ages[1] && ages[0] <= r[1]; })()));
  const collator = new Intl.Collator('is', { sensitivity: 'base' });
  const clubs = [...new Map(week.map((p) => [p.club_slug, p.club_name])).entries()].map(([slug, name]) => ({ slug, name })).sort((a, b) => collator.compare(a.name, b.name));
  return { rows, clubs, deild, day, gender, term };
}

const timeSpan = (p: { start_time: string; end_time: string }) => p.end_time ? `${p.start_time}–${p.end_time}` : p.start_time;
const signupUrl = (p: PracticeRow) => p.abler_url || p.club_abler;

/** Ein æfing í lista: tími, hópur, aldur, deild, staður og skráning. Lokin æfing (í dag) er dempuð. */
const PracticeItem = ({ p, showClub, done }: { p: PracticeRow; showClub: boolean; done?: boolean }) => (
  <li class={['practice', placeClass(p.location), done && !p.cancel ? 'done' : '', p.cancel ? 'cancelled' : ''].filter(Boolean).join(' ')}>
    <span class="practice-time">{p.cancel ? <s>{timeSpan(p)}</s> : timeSpan(p)}</span>
    <span class="practice-txt">
      {p.cancel && <span class="practice-cancel"><span class="pill rejected">{p.cancel.date === nowLocal().date ? 'Aflýst' : `Aflýst ${shortDate(p.cancel.date)}`}</span>{p.cancel.reason && <small> {p.cancel.reason}</small>}</span>}
      <strong>{p.group_name}</strong>
      <small>{[p.age, GENDERS[p.gender], showClub ? p.club_name : '', p.location, p.coach && `Þjálfari: ${p.coach}`].filter(Boolean).join(' · ')}</small>
      {p.note && <small class="practice-note">{p.note}</small>}
    </span>
    {signupUrl(p) && <a class="practice-signup" href={signupUrl(p)} rel="noopener" target="_blank">Skráning</a>}
  </li>
);

/** Æfingar flokkaðar eftir vikudögum */
const PracticeWeek = ({ rows, showClub }: { rows: PracticeRow[]; showClub: boolean }) => {
  const byDay = new Map<number, PracticeRow[]>();
  for (const p of rows) byDay.set(p.day, [...(byDay.get(p.day) ?? []), p]);
  return (
    <div class="practice-week">
      {[...byDay].map(([d, list]) => (
        <section class="practice-day">
          <h3>{DAYS[d]}</h3>
          <ul class="practice-list">{list.map((p) => <PracticeItem p={p} showClub={showClub} />)}</ul>
        </section>
      ))}
    </div>
  );
};

/** Hlutar dags í „Æfingar í dag“ */
const DAY_PARTS = [
  { title: 'Fyrir hádegi', from: '00:00', to: '12:00' },
  { title: 'Eftir hádegi', from: '12:00', to: '17:00' },
  { title: 'Síðdegis og kvöld', from: '17:00', to: '99:99' },
];

const PlaceLegend = ({ rows }: { rows: { location: string }[] }) => (
  <p class="place-legend" aria-hidden="true">
    <span class="place-grass">Gervigras / Hamarshöllin</span><span class="place-hall">Íþróttahúsið</span><span class="place-gym">Hamarsport</span>{rows.some((p) => placeClass(p.location) === 'place-swim') && <span class="place-swim">Sundlaug</span>}{rows.some((p) => placeClass(p.location) === 'place-other') && <span class="place-other">Annars staðar</span>}
  </p>
);

/** Vikudagur (1 = mánudagur), dagsetning og klukka núna; Ísland er á UTC allt árið */
const nowLocal = () => { const d = new Date(); return { day: d.getUTCDay() || 7, date: d.toISOString().slice(0, 10), hm: d.toISOString().slice(11, 16) }; };

/** Æfingar dagsins með öllum upplýsingum; æfingar sem er lokið eru dempaðar */
const PracticesToday = ({ rows, showClub }: { rows: PracticeRow[]; showClub: boolean }) => {
  const now = nowLocal();
  const list = rows.filter((p) => p.day === now.day);
  const parts = DAY_PARTS.map((part) => ({ ...part, list: list.filter((p) => p.start_time >= part.from && p.start_time < part.to) })).filter((x) => x.list.length);
  return (
    <section class="today-practices">
      <h2>Æfingar í dag <span class="today-date">{DAYS[now.day]} {dateLong(now.date)}</span></h2>
      {list.length ? parts.map((part) => (
        <div class="today-part">
          <h3>{part.title}</h3>
          <ul class="practice-list today-list">{part.list.map((p) => <PracticeItem p={p} showClub={showClub} done={(p.end_time || p.start_time) < now.hm} />)}</ul>
        </div>
      )) : <p class="muted">Engar æfingar eru á dagskrá í dag.</p>}
      <PlaceLegend rows={rows} />
    </section>
  );
};

/** Þétt vikutafla: einn dálkur fyrir hvern dag (raðast í línur á mjórri skjám), dagurinn í dag merktur */
const WeekGrid = ({ rows, showClub }: { rows: PracticeRow[]; showClub: boolean }) => {
  const today = nowLocal().day;
  return (
    <div class="week-grid">
      {[1, 2, 3, 4, 5, 6, 7].map((d) => {
        const list = rows.filter((p) => p.day === d);
        return (
          <section class={'week-col' + (d === today ? ' today' : '') + (list.length ? '' : ' empty')} aria-label={DAYS[d]}>
            <h3>{DAYS[d]}{d === today && <span class="pill">Í dag</span>}</h3>
            {list.length ? (
              <ul>{list.map((p) => (
                <li class={[placeClass(p.location), p.cancel ? 'cancelled' : ''].filter(Boolean).join(' ') || undefined} title={[p.cancel && `Aflýst ${shortDate(p.cancel.date)}${p.cancel.reason ? ': ' + p.cancel.reason : ''}`, p.location, p.coach && `Þjálfari: ${p.coach}`].filter(Boolean).join(' · ') || undefined}>
                  <span class="wk-time">{p.cancel ? <s>{timeSpan(p)}</s> : timeSpan(p)}</span>
                  {p.cancel && <span class="pill rejected">{p.cancel.date === nowLocal().date ? 'Aflýst' : `Aflýst ${shortDate(p.cancel.date)}`}</span>}
                  <strong>{p.group_name}</strong>
                  <small>{[showClub ? p.club_name : '', p.age, GENDERS[p.gender]].filter(Boolean).join(' · ')}</small>
                </li>
              ))}</ul>
            ) : <p class="muted small">Engar æfingar</p>}
          </section>
        );
      })}
    </div>
  );
};

const ScheduleView = ({ data, base }: { data: Awaited<ReturnType<typeof practiceList>>; base: string }) => (
  <>
    <form action={base} method="get" class="filter-row" role="search" aria-label="Finna æfingu" data-section-search>
      <SectionSearchField term={data.term} placeholder="T.d. 3. bekkur, minnibolti eða sund" />
      <FilterField id="practice-deild" label="Deild">
        <select id="practice-deild" name="deild">
          <option value="">Allar deildir</option>
          {data.clubs.map((cl) => <option value={cl.slug} selected={cl.slug === data.deild}>{cl.name}</option>)}
        </select>
      </FilterField>
      <FilterField id="practice-dagur" label="Dagur">
        <select id="practice-dagur" name="dagur">
          <option value="">Allir dagar</option>
          {DAYS.slice(1).map((d, i) => <option value={String(i + 1)} selected={data.day === i + 1}>{d}</option>)}
        </select>
      </FilterField>
      <FilterField id="practice-kyn" label="Kyn">
        <select id="practice-kyn" name="kyn">
          <option value="">Öll</option>
          {Object.entries(GENDERS).map(([k, l]) => <option value={k} selected={data.gender === k}>{l}</option>)}
        </select>
      </FilterField>
      <button class="btn">Leita</button>
    </form>
    <div id="section-results" data-count={data.rows.length}>
      {data.rows.length === 0
        ? <p class="muted">{data.term || data.deild || data.day || data.gender ? 'Engar æfingar fundust.' : 'Engar æfingar skráðar enn.'}</p>
        : data.day ? <PracticeWeek rows={data.rows} showClub={!data.deild} />
        : <>
          <PracticesToday rows={data.rows} showClub={!data.deild} />
          <h2 class="week-title">Æfingatafla vikunnar</h2>
          <PlaceLegend rows={data.rows} />
          <WeekGrid rows={data.rows} showClub={!data.deild} />
        </>}
    </div>
  </>
);

// ---------- Deildir, myndir ----------

// Síða deildar: flipar (Um deildina, Æfingatafla, Leikir og viðburðir + undirsíður deildarinnar) á bláum borða
type ClubRow = { id: number; slug: string; name: string; logo: string; sports: string; contact_name: string; email: string; phone: string; website: string; facebook: string; instagram: string; tiktok: string; youtube: string; abler_url: string; abler_division_id: number | null; abler_extra_divisions: string; description: string };
type ClubPageRow = { slug: string; title: string; icon: string; body: string; kind: string; people: string };

/** Stjórn eða þjálfarar deildar: spjald fyrir hvern, stjórn raðað eftir stöðu */
const PeopleCards = ({ people }: { people: Person[] }) => (
  <ul class="people-grid">
    {people.map((p) => (
      <li>
        {p.role && <span class="role">{p.role}</span>}
        <strong>{p.name}</strong>
        {p.address && <span>{p.address}</span>}
        <Phone value={p.phone} />
        <Email value={p.email} />
      </li>
    ))}
  </ul>
);

// Varastjórn og varamenn birtast aðskilin frá aðalstjórn, undir eigin fyrirsögn
const ALT_ROLES = ['Varastjórn', 'Varamaður', 'Varamenn'];

// Hópar (t.d. Barna- og unglingaráð) birtast hver undir sinni fyrirsögn á eftir aðalhópnum
const PeopleGrid = ({ json, kind, empty }: { json: string; kind: string; empty?: string | null }) => {
  const people = parsePeople(json);
  if (!people.length) return empty === null ? null : <p class="muted">{empty ?? (kind === 'stjorn' ? 'Upplýsingar um stjórn deildarinnar koma hér.' : 'Upplýsingar um þjálfara deildarinnar koma hér.')}</p>;
  return <>{groupPeople(people).map((g) => {
    const list = kind === 'stjorn' ? sortBoard(g.people) : g.people;
    const cards = kind !== 'stjorn' ? <PeopleCards people={list} /> : <>
      {list.some((p) => !ALT_ROLES.includes(p.role)) && <PeopleCards people={list.filter((p) => !ALT_ROLES.includes(p.role))} />}
      {list.some((p) => ALT_ROLES.includes(p.role)) && <div class="people-alt"><h3>{list.filter((p) => ALT_ROLES.includes(p.role)).every((p) => p.role === 'Varastjórn') ? 'Varastjórn' : 'Varamenn'}</h3><PeopleCards people={list.filter((p) => ALT_ROLES.includes(p.role))} /></div>}
    </>;
    return g.group ? <section class="people-group"><h3>{g.group}</h3>{cards}</section> : cards;
  })}</>;
};

// ---------- Abler á deildarsíðum: námskeið og næstu æfingar ----------

const AB_DAYS = ['Sunnudagur', 'Mánudagur', 'Þriðjudagur', 'Miðvikudagur', 'Fimmtudagur', 'Föstudagur', 'Laugardagur'];
const AB_GENDER: Record<string, string> = { MALE: 'Strákar / karlar', FEMALE: 'Stelpur / konur' };
const hm = (iso: string) => iso.slice(11, 16);
// Abler: aldur er ýmist í árum (10–11) eða fæðingarárum (2019–2020)
const abAges = (a: number | null, b: number | null) => {
  if (a == null && b == null) return '';
  // Abler setur 1900 eða 1930 sem neðri mörk þegar námskeið er opið öllum fullorðnum
  if (a != null && b != null && Math.min(a, b) < 1940 && Math.max(a, b) > 1900) return `Fædd ${Math.max(a, b)} og fyrr`;
  if ((a ?? 0) > 1900 || (b ?? 0) > 1900) return a != null && b != null ? (a === b ? `Fædd ${a}` : `Fædd ${Math.min(a, b)}–${Math.max(a, b)}`) : `Fædd ${a ?? b}`;
  return a != null && b != null ? (a === b ? `${a} ára` : `${a}–${b} ára`) : a != null ? `${a} ára og eldri` : `Allt að ${b} ára`;
};
// Heiti í hástöfum úr Abler („HAMARSPORT KARLAR“) fá venjulega há- og lágstafi eins og aðrar fyrirsagnir
const abName = (t: string) => /[A-ZÁÐÉÍÓÚÝÞÆÖ]{3}/.test(t) && !/[a-záðéíóúýþæö]/.test(t) ? t.charAt(0) + t.slice(1).toLowerCase() : t;
// Lýsingar úr Abler: litir og letur úr ritli Ablers víkja fyrir staðli vefsins
const abProse = (h: string) => sanitizeHtml(h).replace(/\s*(?:background-)?(?:color|font-family|font-size)\s*:[^;"]*;?/gi, '').replace(/\sstyle="\s*"/g, '');
const abPlace = (l: string) => l.replace(/,\s*Iceland$/i, '');
const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-záðéíóúýþæö0-9]/g, '') === b.toLowerCase().replace(/[^a-záðéíóúýþæö0-9]/g, '');
const abSpots = (o: ClubAbler['services'][number]['options'][number]) => {
  if (o.capacity == null || o.capacity < 0) return '';
  const free = Math.max(0, o.capacity - (o.reserved ?? 0));
  return free === 0 ? (o.waitingList ? 'Fullt, hægt að fara á biðlista' : 'Fullt') : `${free} laus pláss af ${o.capacity}`;
};
const abPrice = (p: number | null) => (p == null ? '' : p === 0 ? 'Frítt' : `${fmtNum(p)} kr.`);

/** Námskeið deildar úr Abler: verð, laus pláss og staða skráningar; skráning fer fram í Abler */
const AblerCourses = ({ ab, signup }: { ab: ClubAbler; signup: string }) => {
  const now = new Date().toISOString();
  return (
    <div class="course-list">
      {ab.services.map((s) => (
        <article class="course">
          <h3>{abName(s.name)}</h3>
          {[abAges(s.ageStart, s.ageEnd), AB_GENDER[s.gender], s.locations.map(abPlace).join(' · ')].some(Boolean) && (
            <p class="course-meta">{[abAges(s.ageStart, s.ageEnd), AB_GENDER[s.gender], s.locations.map(abPlace).join(' · ')].filter(Boolean).join(' · ')}</p>
          )}
          <ul class="course-options">{s.options.map((o) => {
            const st = registrationState(o, now);
            return (
              <li>
                <span class="course-opt-name">{sameName(o.name, s.name) ? 'Verð' : abName(o.name)}</span>
                <strong class="course-price">{abPrice(o.price)}</strong>
                <small>{[
                  st === 'soon' ? `Skráning hefst ${dateLong(o.registrationStart)}` : st === 'closed' ? 'Skráningu lokið' : o.registrationEnd ? `Skráning til ${dateLong(o.registrationEnd)}` : 'Skráning opin',
                  o.subscriptionStart && o.subscriptionEnd ? `Tímabil ${dateLong(o.subscriptionStart)} – ${dateLong(o.subscriptionEnd)}` : '',
                  abSpots(o),
                ].filter(Boolean).join(' · ')}</small>
              </li>
            );
          })}</ul>
          {s.description && plainText(s.description, 10) && (
            <details class="course-more"><summary>Nánar um námskeiðið<Icon name="chevronDown" /></summary><Prose html={abProse(s.description)} /></details>
          )}
          {signup && <a class="btn" href={signup} rel="noopener" target="_blank">Skrá í Abler</a>}
        </article>
      ))}
    </div>
  );
};

/** Æfingar næstu 7 daga úr Abler, flokkaðar eftir dögum; æfingar sem falla niður eru merktar */
const AblerTrainings = ({ ab }: { ab: ClubAbler }) => {
  const byDay = new Map<string, ClubAbler['trainings']>();
  for (const e of ab.trainings) byDay.set(e.start.slice(0, 10), [...(byDay.get(e.start.slice(0, 10)) ?? []), e]);
  return (
    <div class="practice-week">
      {[...byDay].map(([d, list]) => (
        <section class="practice-day">
          <h3>{AB_DAYS[new Date(d + 'T12:00:00Z').getUTCDay()]} {Number(d.slice(8, 10))}. {MONTHS[Number(d.slice(5, 7)) - 1]}</h3>
          <ul class="practice-list">{list.map((e) => (
            <li class={'practice' + (e.status === 'CANCELED' ? ' canceled' : '')}>
              <span class="practice-time">{hm(e.start)}{e.end && '–' + hm(e.end)}</span>
              <span class="practice-txt">
                <strong>{e.group || e.name}</strong>
                <small>{[e.group && e.name !== e.group ? e.name : '', e.resources.join(', ') || abPlace(e.location), e.coaches.length ? (e.coaches.length > 1 ? 'Þjálfarar: ' : 'Þjálfari: ') + e.coaches.join(', ') : ''].filter(Boolean).join(' · ')}</small>
              </span>
              {e.status === 'CANCELED' && <span class="pill rejected">Fellur niður</span>}
            </li>
          ))}</ul>
        </section>
      ))}
    </div>
  );
};

/** Þjálfarar hópa úr Abler (aðeins nöfn) í stafrófsröð, hver með sína hópa */
const AblerCoaches = ({ ab }: { ab: ClubAbler }) => (
  <section class="abler-coaches">
    <h3>Þjálfarar hópa</h3>
    <dl class="coach-groups">{ab.coaches.map((co) => <div><dt>{co.name}</dt>{co.groups.map((g) => <dd>{g}</dd>)}</div>)}</dl>
    <p class="muted small">Úr Abler; uppfærist sjálfkrafa.</p>
  </section>
);

/** Texti úr Abler getur verið HTML eða hreinn texti; hreinum texta er breytt í málsgreinar */
const textToHtml = (t: string) => /<\/?(p|br|ul|ol|li|strong|em|h\d|a)\b/i.test(t) ? t
  : t.split(/\n\s*\n/).map((para) => `<p>${para.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`).join('');

async function clubPage(c: Context<AppEnv>, sub: string) {
  const db = c.env.DB;
  const row = await one<ClubRow>(db, 'SELECT * FROM clubs WHERE slug = ?', c.req.param('slug'));
  if (!row) return notFound(c);
  // Kynningartexti og merki úr Abler ef ekkert hefur verið skráð í vefumsjón (texti í vefumsjón gengur alltaf fyrir)
  const fromAbler = pickDivisionInfo(await ablerDivisionInfo(db), ablerDivisionsOf(row));
  const f: ClubRow = { ...row,
    description: isPlaceholderText(row.description) && fromAbler.description ? sanitizeHtml(textToHtml(fromAbler.description)) : row.description,
    logo: row.logo || fromAbler.logo };
  const base = '/deild/' + f.slug;
  const ab = await clubAbler(db, ablerDivisionsOf(f));
  const signup = f.abler_url || ab?.shopUrl || '';
  // Nýleg úrslit deildarinnar: leikir hennar frá sérsamböndum og úrslit skráð á grein hennar
  const recentResults = sub === '' || sub === 'leikir'
    ? await all<ResultRow>(db, `SELECT r.id, r.title, r.date, r.sport, r.score, CASE WHEN r.game_id IS NOT NULL THEN e.age_groups END AS competition FROM results r LEFT JOIN events e ON e.id = r.event_id
        WHERE r.status = 'published'${await hideGamesSql(db, 'r.')} AND (e.club_id = ? OR (r.game_id IS NULL AND instr(',' || replace(?, ', ', ',') || ',', ',' || r.sport || ',') > 0))
        ORDER BY r.date DESC, r.id DESC LIMIT ?`, f.id, f.sports, sub === 'leikir' ? 10 : 3)
    : [];
  const [practices, events, allPages] = await Promise.all([
    weekPractices(db, f.id),
    all<EventRow>(db, `SELECT id, kind, title, starts_at, ends_at, location, sport, image, game_id, result, age_groups FROM events WHERE club_id = ? AND status = 'published' AND ${UPCOMING_SQL}${await hideGamesSql(db)} ORDER BY starts_at, id LIMIT ? OFFSET ?`, f.id, (sub === 'leikir' ? EVENTS_PER_PAGE : 3) + 1, sub === 'leikir' ? (pageNum(c) - 1) * EVENTS_PER_PAGE : 0),
    all<ClubPageRow & { status: string }>(db, 'SELECT slug, title, icon, body, kind, people, status FROM club_pages WHERE club_id = ? ORDER BY sort, title', f.id),
  ]);
  // Undirsíða í drögum: gamlir tenglar vísa á forsíðu deildarinnar
  if (sub && allPages.some((pg) => pg.slug === sub && pg.status !== 'published')) return c.redirect(base, 302);
  const pages = allPages.filter((pg) => pg.status === 'published');
  const tabs: { key: string; title: string; icon: IconName; path: string }[] = [
    { key: '', title: 'Um deildina', icon: 'info', path: base },
    { key: 'aefingatafla', title: 'Æfingatafla', icon: 'clock', path: base + '/aefingatafla' },
    ...(ab?.services.length ? [{ key: 'namskeid', title: 'Námskeið og skráning', icon: 'ticket' as IconName, path: base + '/namskeid' }] : []),
    { key: 'leikir', title: 'Leikir og viðburðir', icon: 'calendar', path: base + '/leikir' },
    ...pages.filter((pg) => pg.slug !== 'aefingatafla' && pg.slug !== 'leikir' && pg.slug !== 'namskeid').map((pg) => ({ key: pg.slug, title: pg.title, icon: (isIconName(pg.icon) ? pg.icon : 'info') as IconName, path: base + '/' + pg.slug })),
  ];
  const tab = tabs.find((t) => t.key === sub);
  if (!tab) return notFound(c);
  const custom = pages.find((pg) => pg.slug === sub);
  let body: Child;
  let description = plainText(f.description, 160);
  if (sub === '') {
    const newsPage = pageNum(c);
    const news = await all<NewsRow>(db, "SELECT slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE club_id = ? AND status = 'published' AND published_at <= datetime('now') AND (expires_at IS NULL OR expires_at > datetime('now')) ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?", f.id, CLUB_NEWS_PER_PAGE + 1, (newsPage - 1) * CLUB_NEWS_PER_PAGE);
    body = <>
      <Prose html={f.description} />
      {(events.length > 0 || recentResults.length > 0) && <div class={events.length > 0 && recentResults.length > 0 ? 'club-two' : ''}>
        {events.length > 0 && <div><h2>Næst á dagskrá</h2><ul class="event-list">{events.slice(0, 3).map((e) => <EventItem e={e} />)}</ul>
          {events.length > 3 && <p><a class="more" href={base + '/leikir'}>Allir leikir og viðburðir<Icon name="chevronRight" /></a></p>}</div>}
        {recentResults.length > 0 && <div><h2>Nýjustu úrslit</h2><ul class="event-list">{recentResults.map((r) => <ResultItem r={r} />)}</ul>
          <p><a class="more" href={base + '/leikir#urslit'}>Fleiri úrslit<Icon name="chevronRight" /></a></p></div>}
      </div>}
      {(news.length > 0 || newsPage > 1) && <section id="frettir"><h2>Fréttir frá deildinni</h2>
        {news.length ? <div class="news-grid">{news.slice(0, CLUB_NEWS_PER_PAGE).map((n) => <NewsCard n={n} />)}</div>
          : <p class="muted">Engar fleiri fréttir. <a href={base + '#frettir'}>Aftur á nýjustu fréttir</a>.</p>}
        <Pager page={newsPage} hasNext={news.length > CLUB_NEWS_PER_PAGE} base={base} hash="#frettir" /></section>}
    </>;
  } else if (sub === 'aefingatafla') {
    const fromAbler = !!ab && !!(f as { practices_abler?: number }).practices_abler && practices.every((p) => p.id < 0);
    body = <>
      {/* Deild sem fær æfingatöfluna úr Abler sýnir hana eina; annars næstu 7 daga úr Abler fyrir ofan handskráðu töfluna */}
      {fromAbler ? <p class="muted small">Æfingar næstu 7 daga, beint úr Abler. Þar sjást líka breytingar og æfingar sem falla niður.</p>
        : ab && ab.trainings.length > 0 && <section class="abler-week">
        <h3 class="abler-week-title">Næstu 7 dagar</h3>
        <p class="muted small">Beint úr Abler. Þar sjást líka breytingar og æfingar sem falla niður.</p>
        <AblerTrainings ab={ab} />
        {practices.length > 0 && <h3 class="abler-week-title">Vikuleg æfingatafla</h3>}
      </section>}
      {practices.length ? <PracticeWeek rows={practices} showClub={false} />
        : fromAbler ? <p class="muted">Engar æfingar eru skráðar í Abler næstu 7 daga.{signup && <> Skráning fer fram í <a href={signup} rel="noopener">Abler</a>.</>}</p>
        : !ab?.trainings.length && <p class="muted">Æfingatafla deildarinnar kemur hér.{signup && <> Skráning fer fram í <a href={signup} rel="noopener">Abler</a>.</>}</p>}
    </>;
    description = `Æfingatafla ${f.name.toLowerCase()} Flóru.`;
  } else if (sub === 'namskeid' && ab) {
    body = <>
      <p class="lead">Námskeið og æfingagjöld deildarinnar. Skráning og greiðsla fer fram í Abler.</p>
      <AblerCourses ab={ab} signup={signup} />
    </>;
    description = `Námskeið, verð og skráning hjá ${f.name.toLowerCase()} Flóru.`;
  } else if (sub === 'leikir') {
    const page = pageNum(c);
    body = events.length ? <><ul class="event-list">{events.slice(0, EVENTS_PER_PAGE).map((e) => <EventItem e={e} />)}</ul>
      <Pager page={page} hasNext={events.length > EVENTS_PER_PAGE} base={base + '/leikir'} prevLabel="Fyrri" nextLabel="Næstu" /></>
      : page > 1 ? <p class="muted">Engir fleiri leikir. <a href={base + '/leikir'}>Aftur á fyrstu síðu</a>.</p>
      : <p class="muted">Engir leikir eða viðburðir eru á dagskrá á næstunni. Sjá <a href="/dagskra/vidburdir">alla leiki og viðburði Flóru</a>.</p>;
    // Leikir og úrslit hlið við hlið (einn dálkur undir 900 px)
    if (recentResults.length && page === 1) body = <div class="club-two"><section><h3>Á dagskrá</h3>{body}</section><section id="urslit"><h3>Nýleg úrslit</h3><ul class="event-list">{recentResults.map((r) => <ResultItem r={r} />)}</ul>
      <p><a class="more" href={'/dagskra/urslit?grein=' + encodeURIComponent(recentResults[0].sport || '')}>Öll úrslit<Icon name="chevronRight" /></a></p></section></div>;
    description = `Leikir og viðburðir framundan hjá ${f.name.toLowerCase()} Flóru.`;
  } else {
    const ablerCoaches = (custom!.kind === 'thjalfarar' || custom!.slug === 'thjalfarar') && ab?.coaches.length ? <AblerCoaches ab={ab} /> : null;
    body = custom!.kind
      ? <><PeopleGrid json={custom!.people} kind={custom!.kind} empty={ablerCoaches ? null : undefined} />{custom!.body && <Prose html={custom!.body} />}{ablerCoaches}</>
      : ablerCoaches ? <>{custom!.body && <Prose html={custom!.body} />}{ablerCoaches}</>
      : custom!.body ? <Prose html={custom!.body} /> : <p class="muted">Efni kemur bráðlega.</p>;
    description = plainText(custom!.body, 160) || description;
  }
  const hasCard = !!(f.logo || f.contact_name || f.email || f.phone || f.website || f.facebook || f.instagram || f.tiktok || f.youtube);
  return render(c, sub ? `${tab.title} – ${f.name}` : f.name, (
    <article class="article">
      <PageHead title={f.name} crumbs={[{ title: 'Deildir', path: '/deildir' }]} />
      <nav class="club-tabs" aria-label={f.name}>
        <div class="wrap"><ul>{tabs.map((t) => (
          <li><a href={t.path} class={t === tab ? 'on' : ''} aria-current={t === tab ? 'page' : undefined}><Icon name={t.icon} /><span>{t.title}</span></a></li>
        ))}</ul></div>
      </nav>
      <div class={hasCard ? 'wrap club-layout' : 'wrap club-layout no-card'}>
        {hasCard && <aside class="club-card">
          {f.logo && <img src={f.logo} alt="" />}
          <dl class="facts-list">
            {f.contact_name && <div><dt>Formaður / tengiliður</dt><dd>{f.contact_name}</dd></div>}
            {f.email && <div><dt>Netfang</dt><dd><Email value={f.email} plain /></dd></div>}
            {f.phone && <div><dt>Sími</dt><dd><Phone value={f.phone} plain /></dd></div>}
            {f.website && <div><dt>Vefur</dt><dd><a href={f.website} rel="noopener">{f.website.replace(/^https?:\/\//, '')}</a></dd></div>}
            {(f.facebook || f.instagram || f.tiktok || f.youtube) && (
              <div><dt>Samfélagsmiðlar</dt><dd class="social">
                {[['Facebook', f.facebook], ['Instagram', f.instagram], ['TikTok', f.tiktok], ['YouTube', f.youtube]].filter(([, u]) => u).map(([l, u]) => <a href={u} rel="noopener">{l}</a>)}
              </dd></div>
            )}
          </dl>
        </aside>}
        <div class="article-body">
          {sub && <h2 class="club-sub-title">{tab.title}</h2>}
          {body}
        </div>
      </div>
    </article>
  ), { description: description || undefined });
}

// Tengill „Skoða á vef“ úr vefumsjón: undirsíða deildar eftir auðkenni
app.get('/deildarsida/:id{[0-9]+}', async (c) => {
  const r = await one<{ club: string; slug: string }>(c.env.DB, 'SELECT cl.slug AS club, p.slug FROM club_pages p JOIN clubs cl ON cl.id = p.club_id WHERE p.id = ?', c.req.param('id'));
  return r ? c.redirect(`/deild/${r.club}/${r.slug}`, 302) : notFound(c);
});
app.get('/deild/:slug', (c) => clubPage(c, ''));
app.get('/deild/:slug/:sub', (c) => clubPage(c, c.req.param('sub')));

app.get('/album/:slug', async (c) => {
  const a = await one<{ id: number; slug: string; title: string; date: string; description: string }>(c.env.DB, 'SELECT * FROM albums WHERE slug = ?', c.req.param('slug'));
  if (!a) return notFound(c);
  const photos = await all<{ src: string; caption: string }>(c.env.DB, 'SELECT src, caption FROM photos WHERE album_id = ? ORDER BY sort, id', a.id);
  return render(c, a.title, (
    <>
      <PageHead title={a.title} crumbs={[await modulePage(c.env.DB, 'albums', { title: 'Myndir', path: '/frettir/myndir' })]} lead={a.date.slice(0, 4)} />
      <div class="wrap block">
        {a.description && <Prose html={a.description} />}
        <div class="gallery" data-gallery>
          {photos.map((p, i) => (
            <a href={p.src} data-index={i} data-caption={p.caption}>
              <img src={sized(p.src, 640)} srcset={srcset(p.src, [320, 480, 640, 960])} sizes="(max-width: 720px) 50vw, 300px" alt={p.caption} loading="lazy" />
            </a>
          ))}
        </div>
        {photos.length === 0 && <p class="muted">Engar myndir í þessu albúmi enn.</p>}
        <ShareBar url={`${c.env.SITE_URL}/album/${a.slug}`} title={a.title} />
      </div>
    </>
  ), { image: photos[0]?.src });
});

// ---------- Leit ----------

app.get('/leit', async (c) => {
  const q = (c.req.query('q') || '').trim().slice(0, 100);
  type Hit = { type: string; title: string; url: string; date: string; snippet: string };
  // Flokkar leitarniðurstaðna: slóðarheiti, birt heiti og hámarksfjöldi (fimmfalt þegar flokkur er valinn)
  const TYPES: [string, string, number][] = [['planta', 'Planta', 60], ['frett', 'Frétt', 40], ['sida', 'Síða', 20], ['vidburdur', 'Viðburður', 20], ['skjal', 'Skjal', 20]];
  const chosen = c.req.queries('flokkur')?.filter((f) => TYPES.some(([k]) => k === f)) ?? [];
  const max = (k: string) => { const b = TYPES.find(([t]) => t === k)![2]; return chosen.includes(k) ? b * 5 : b; };
  const labelOf = (k: string) => TYPES.find(([t]) => t === k)![1];
  let hits: Hit[] = [];
  if (q.length >= 2) {
    const db = c.env.DB;
    // Hvert orð þarf að finnast; íslenskir stafir með og án kommu, hástafir og lágstafir
    const match = (fields: string[]) => { const w: string[] = []; const p: unknown[] = []; searchWhere(fields, q, w, p); return { sql: w.join(' AND '), p }; };
    const [mN, mP, mE, mL, mD] = [['title', 'body'], ['title', 'body'], ['title', 'description'], ['name', 'latin', 'description', 'bloom'], ['title', 'body', 'content']].map(match);
    const [n, p, e, pl, d] = await Promise.all([
      all<{ slug: string; title: string; published_at: string; body: string }>(db, `SELECT slug, title, published_at, body FROM news WHERE status = 'published' AND published_at <= datetime('now') AND (expires_at IS NULL OR expires_at > datetime('now')) AND ${mN.sql} ORDER BY published_at DESC LIMIT ${max('frett')}`, ...mN.p),
      all<{ path: string; title: string; body: string }>(db, `SELECT path, title, body FROM pages WHERE status = 'published' AND ${mP.sql} LIMIT ${max('sida')}`, ...mP.p),
      all<{ id: number; title: string; starts_at: string; description: string }>(db, `SELECT id, title, starts_at, description FROM events WHERE status = 'published' AND ${mE.sql} ORDER BY starts_at DESC LIMIT ${max('vidburdur')}`, ...mE.p),
      all<{ slug: string; name: string; latin: string; category: string; description: string }>(db, `SELECT slug, name, latin, category, description FROM plants WHERE status = 'published' AND ${mL.sql} ORDER BY (image = ''), name LIMIT ${max('planta')}`, ...mL.p),
      all<{ id: number; title: string; date: string; file: string; body: string; content: string }>(db, `SELECT id, title, date, file, body, content FROM documents WHERE ${mD.sql} ORDER BY date DESC LIMIT ${max('skjal')}`, ...mD.p),
    ]);
    hits = [
      ...pl.map((x) => ({ type: 'Planta', title: x.name, url: '/planta/' + x.slug, date: '', snippet: [x.latin, PLANT_CATEGORIES[x.category], plainText(x.description, 140)].filter(Boolean).join(' · ') })),
      ...p.map((x) => ({ type: 'Síða', title: x.title, url: '/' + x.path, date: '', snippet: plainText(x.body, 160) })),
      ...n.map((x) => ({ type: 'Frétt', title: x.title, url: '/frett/' + x.slug, date: x.published_at, snippet: plainText(x.body, 160) })),
      ...e.map((x) => ({ type: 'Viðburður', title: x.title, url: '/vidburdur/' + x.id, date: x.starts_at, snippet: plainText(x.description, 160) })),
      ...d.map((x) => ({ type: 'Skjal', title: x.title, url: x.content ? '/skjal/' + x.id : x.file || '/', date: x.date, snippet: plainText(x.body || x.content, 120) })),
    ];
    // Leit talin einu sinni (ekki aftur þegar flokkur er valinn)
    if (!chosen.length) trackSearch(c, q, hits.length);
  }
  const shown = chosen.length ? hits.filter((h) => chosen.some((k) => labelOf(k) === h.type)) : hits;
  const searchHref = (set: string[]) => `/leit?q=${encodeURIComponent(q)}${set.map((f) => `&flokkur=${f}`).join('')}`;
  return render(c, 'Leit', (
    <>
      <PageHead title="Leit" />
      <div class="wrap block">
        <form action="/leit" method="get" class="filter-row search-big" role="search" aria-label="Leita á vefnum">
          <FilterField id="q" label="Leit"><input id="q" name="q" type="search" value={q} placeholder="Hverju ertu að leita að?" autofocus /></FilterField>
          {chosen.map((f) => <input type="hidden" name="flokkur" value={f} />)}
          <button class="btn">Leita</button>
        </form>
        {q.length >= 2 && hits.length > 0 && (
          <nav class="chip-row search-filter" aria-label="Sía eftir flokki">
            <a class={chosen.length ? 'chip' : 'chip on'} href={searchHref([])} aria-current={chosen.length ? undefined : 'true'}>Allt<span class="n">{hits.length}</span></a>
            {TYPES.map(([k, label]) => {
              const n = hits.filter((h) => h.type === label).length;
              if (!n) return null;
              const on = chosen.includes(k);
              return <a class={on ? 'chip on' : 'chip'} href={searchHref(on ? chosen.filter((f) => f !== k) : [...chosen, k])} aria-pressed={on ? 'true' : 'false'}>{label}<span class="n">{n >= max(k) ? `${n}+` : n}</span></a>;
            })}
          </nav>
        )}
        {q.length >= 2 && <p class="muted">{shown.length} {shown.length === 1 ? 'niðurstaða' : 'niðurstöður'} fyrir „{q}“{chosen.length > 0 && ` í flokknum ${chosen.map(labelOf).join(', ')}`}</p>}
        <ol class="search-hits">
          {shown.map((h) => (
            <li>
              <span class="hit-type">{h.type}</span>
              <a href={h.url}><strong>{h.title}</strong></a>
              {h.date && <time> · {dateLong(h.date)}</time>}
              {h.snippet && <p>{h.snippet}</p>}
            </li>
          ))}
        </ol>
      </div>
    </>
  ));
});

// ---------- Vefkort fyrir leitarvélar ----------

// Vélar sem sækja forskoðun (mynd, titil) þegar tengli er deilt á Facebook, Messenger, X, LinkedIn, Slack o.fl.
// Þær virða robots.txt og verða að fá aðgang, annars birtist aðeins slóðin.
const PREVIEW_BOTS = ['facebookexternalhit', 'Facebot', 'Twitterbot', 'LinkedInBot', 'Slackbot', 'Slackbot-LinkExpanding',
  'WhatsApp', 'TelegramBot', 'Discordbot', 'SkypeUriPreview', 'Pinterestbot'];

// ---------- RSS ----------

app.get('/rss.xml', async (c) => {
  const rows = await all<NewsRow>(c.env.DB, "SELECT slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE status = 'published' AND published_at <= datetime('now') AND (expires_at IS NULL OR expires_at > datetime('now')) ORDER BY published_at DESC LIMIT 30");
  const site = c.env.SITE_URL;
  // Opnað beint í vafra: læsileg síða í stað hrás XML (fréttalesarar senda ekki Sec-Fetch-Dest: document)
  c.header('Vary', 'Sec-Fetch-Dest');
  if (c.req.header('sec-fetch-dest') === 'document') {
    return render(c, 'Fréttaveita Flóru (RSS)', (
      <>
        <PageHead title="Fréttaveita Flóru (RSS)" lead="Nýjustu fréttir Flóru beint í fréttalesarann þinn." />
        <div class="wrap block">
          <div class="rss-about">
            <p><strong>Svona gerist þú áskrifandi:</strong> afritaðu slóðina hér fyrir neðan og settu hana inn í fréttalesara, t.d. Feedly, Inoreader eða Outlook. Nýjar fréttir birtast þar sjálfkrafa.</p>
            <p><code>{site}/rss.xml</code></p>
          </div>
          <h2>Nýjustu fréttir í veitunni</h2>
          <ul class="rss-list">{rows.slice(0, 12).map((n) => <li><a href={'/frett/' + n.slug}>{n.title}</a> <time class="muted" datetime={n.published_at}>{dateLong(n.published_at)}</time></li>)}</ul>
          <BackLink href="/frettir" label="Allar fréttir" />
        </div>
      </>
    ), { description: 'Fréttaveita Flóru (RSS) fyrir fréttalesara.' });
  }
  const items = rows.map((n) => `<item><title>${escapeHtml(n.title)}</title><link>${site}/frett/${n.slug}</link><guid>${site}/frett/${n.slug}</guid><pubDate>${new Date(n.published_at.replace(' ', 'T') + 'Z').toUTCString()}</pubDate><description>${escapeHtml(n.excerpt || plainText(n.body, 300))}</description></item>`).join('');
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Fréttir Flóru</title><link>${site}</link><description>Fréttir frá Flóru garðyrkjustöð</description><language>is</language>${items}</channel></rss>`, 200, { 'content-type': 'application/rss+xml; charset=utf-8' });
});

// ---------- Myndir og skjöl úr R2 ----------

app.get('/media/*', async (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.slice('/media/'.length));
  if (key.startsWith('private/')) return c.text('Skrá fannst ekki', 404);
  // Minni útgáfa (?w=640): búin til einu sinni með Cloudflare Images og geymd í R2; mistakist það er frumskráin send
  const w = Number(c.req.query('w'));
  if (w && (IMG_WIDTHS as readonly number[]).includes(w) && /\.(jpe?g|png|webp|avif)$/i.test(key) && !key.startsWith('_v/')) {
    const vk = variantKey(key, w);
    const cached = await c.env.MEDIA.get(vk);
    const vHeaders = (etag: string) => new Headers({ 'content-type': 'image/webp', etag, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
    if (cached) return new Response(cached.body, { headers: vHeaders(cached.httpEtag) });
    if (c.env.IMAGES) {
      const src = await c.env.MEDIA.get(key);
      if (!src) return c.text('Skrá fannst ekki', 404);
      try {
        const out = await c.env.IMAGES.input(src.body).transform({ width: w, fit: 'scale-down' }).output({ format: 'image/webp', quality: 82 });
        const bytes = await out.response().arrayBuffer();
        const put = await c.env.MEDIA.put(vk, bytes, { httpMetadata: { contentType: 'image/webp' } });
        return new Response(bytes, { headers: vHeaders(put?.httpEtag ?? '') });
      } catch (e) { console.error('Minni útgáfa myndar mistókst', key, e); }
    }
  }
  const obj = await c.env.MEDIA.get(key);
  if (!obj) return c.text('Skrá fannst ekki', 404);
  trackDownload(c, key);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('x-content-type-options', 'nosniff');
  // Aðeins myndir og PDF birtast í vafranum. Allt annað (t.d. SVG, HTML eða óþekkt snið úr eldri innflutningi)
  // er sótt sem skrá og fær lokaða öryggisstefnu, svo virkt efni getur ekki keyrt á léni vefsins.
  const ct = (headers.get('content-type') ?? '').toLowerCase().split(';')[0].trim();
  if (!/^(image\/(jpeg|png|gif|webp|avif)|application\/pdf)$/.test(ct)) {
    headers.set('content-security-policy', "default-src 'none'; sandbox");
    headers.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(key.split('/').pop() ?? 'skra')}`);
  }
  return new Response(obj.body, { headers });
});

// ---------- Umsókn um styrk ----------

const GrantForm = ({ fields, intro, values = {}, error, stamp }: { fields: GrantField[]; intro?: string; values?: Record<string, string>; error?: string; stamp: string }) => (
  <section class="grant" id="umsokn">
    <h2>Sækja um styrk</h2>
    <p class="muted">{intro || 'Reitir merktir * eru nauðsynlegir. Umsóknin berst starfsfólk Flóru.'}</p>
    {error && <p class="form-error" role="alert">{error}</p>}
    <form method="post" action="/umsokn" enctype="multipart/form-data" class="grant-form">
      {fields.map((f) => {
        const id = 'g-' + f.name;
        const label = <label for={id}>{f.label}{f.required && ' *'}</label>;
        let input;
        switch (f.type) {
          case 'textarea': input = <textarea id={id} name={f.name} rows={6} required={f.required}>{values[f.name] ?? ''}</textarea>; break;
          case 'select': input = (
            <select id={id} name={f.name} required={f.required}>
              <option value="">Veldu</option>
              {(f.options ?? []).map((o) => <option value={o} selected={values[f.name] === o}>{o}</option>)}
            </select>
          ); break;
          case 'checkbox': return (
            <div class={'gf' + (f.half ? ' half' : '')}>
              <label class="gf-check"><input id={id} name={f.name} type="checkbox" value="1" checked={!!values[f.name]} required={f.required} /> {f.label}{f.required && ' *'}</label>
              {f.help && <small>{f.help}</small>}
            </div>
          );
          case 'file': input = <input id={id} name={f.name} type="file" required={f.required} accept=".pdf,.doc,.docx,.xls,.xlsx,.odt,.ods,.jpg,.jpeg,.png" />; break;
          default: input = <input id={id} name={f.name} type={f.type === 'number' ? 'text' : (f.type ?? 'text')} inputmode={f.type === 'number' || f.name === 'kennitala' ? 'numeric' : undefined} value={values[f.name] ?? ''} required={f.required} />;
        }
        return (
          <div class={'gf' + (f.half ? ' half' : '')}>
            {label}{input}
            {f.help && <small>{f.help}</small>}
          </div>
        );
      })}
      <div class="gf hp" aria-hidden="true"><label for="g-vefsida">Vefsíða</label><input id="g-vefsida" name="vefsida" tabindex={-1} autocomplete="off" /></div>
      {/* Ruslpóstvörn án reikningsdæmis: falinn reitur (ofan) og tími frá því síðan opnaðist */}
      <input type="hidden" name="opnad" value={stamp} />
      <div class="gf"><button class="btn">Senda umsókn</button></div>
    </form>
  </section>
);

/** Skiptir texta síðu við <h2 id="…">: textinn á undan birtist efst, fyrirsögnin og það sem á eftir kemur í felliglugga */
function splitFold(html: string, id: string): [string, { id: string; title: string; html: string } | null] {
  const m = new RegExp(`<h2\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</h2>`).exec(html);
  if (!m) return [html, null];
  const rest = html.slice(m.index + m[0].length).trim();
  return [html.slice(0, m.index).trim(), rest ? { id, title: plainText(m[1], 200) || 'Nánar', html: rest } : null];
}

/** Tengill sem stendur einn í málsgrein og vísar á kafla á annarri síðu (t.d. reglugerð í Lögum og reglugerðum,
 *  „/felagid/log#reglur-…“) birtist sem fellilisti með texta kaflans á staðnum. */
async function inlineSections(db: D1Database, html: string): Promise<string> {
  const re = /<p>\s*<a href="\/([^"#?]+?)\/?#([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/p>/g;
  const hits = [...html.matchAll(re)];
  if (!hits.length) return html;
  const chevron = (<Icon name="chevronDown" />).toString();
  for (const m of hits) {
    const ch = await one<{ body: string }>(db, "SELECT body FROM pages WHERE path = ? AND status = 'published'", `${m[1]}/${m[2]}`);
    if (!ch?.body) continue;
    html = html.replace(m[0], `<div class="accordion inline-acc"><details class="acc" id="${m[2]}"><summary>${m[3]}${chevron}</summary><div class="acc-body">${ch.body}</div></details></div>`);
  }
  return html;
}

/** Úthlutanir sem voru samþykktar og birtar í vefumsjón */
async function grantExtras(db: D1Database): Promise<ExtraAward[]> {
  return all<ExtraAward>(db,
    `SELECT award_recipient AS recipient, award_project AS project, award_amount AS amount, award_year AS year, award_round AS roundId
     FROM applications WHERE decision = 'samthykkt' AND award_published = 1 AND award_year IS NOT NULL`);
}

const GrantClosed = ({ text }: { text: string }) => (
  <section class="grant" id="umsokn">
    <h2>Lokað fyrir umsóknir</h2>
    <p>{text || 'Ekki er tekið við umsóknum eins og er. Opnað verður fyrir umsóknir fyrir næstu úthlutun og það auglýst hér á vefnum.'}</p>
  </section>
);

app.post('/umsokn', async (c) => {
  if (!(await featureFlags(c.env.DB)).umsoknir) return notFound(c);
  if ((await getSetting(c.env.DB, 'grant_open', '1')) !== '1') return c.redirect('/felagid/styrkir#umsokn', 303);
  const form = await c.req.formData();
  const r = await saveGrant(c.env, form, clientIp((n) => c.req.header(n)));
  if (!r.error) return c.redirect('/felagid/styrkir?umsokn=send#umsokn', 303);
  return render(c, 'Umsókn um styrk', (
    <>
      <PageHead title="Umsókn um styrk" />
      <div class="wrap block"><GrantForm fields={await grantForm(c.env.DB)} intro={await getSetting(c.env.DB, 'grant_form_intro', '')} values={r.values} error={r.error} stamp={await formStamp(c.env)} /></div>
    </>
  ), { status: 400 });
});

// ---------- Skráningarform á síðum ----------

const PageFormView = ({ pageId, f, values = {}, error, stamp }: { pageId: number; f: PageForm; values?: Record<string, string>; error?: string; stamp: string }) => (
  <section class="grant" id="skraning">
    <h2>Skráning</h2>
    <p class="muted">{f.intro || 'Reitir merktir * eru nauðsynlegir.'}</p>
    {error && <p class="form-error" role="alert">{error}</p>}
    <form method="post" action={`/skraning/${pageId}`} class="grant-form">
      {f.fields.map((x: FormField) => {
        const id = 's-' + x.name;
        if (x.type === 'checkbox') return (
          <div class={'gf' + (x.half ? ' half' : '')}>
            <label class="gf-check"><input id={id} name={x.name} type="checkbox" value="1" checked={!!values[x.name]} required={x.required} /> {x.label}{x.required && ' *'}</label>
            {x.help && <small>{x.help}</small>}
          </div>
        );
        const input = x.type === 'textarea' ? <textarea id={id} name={x.name} rows={5} required={x.required}>{values[x.name] ?? ''}</textarea>
          : x.type === 'select' ? (
            <select id={id} name={x.name} required={x.required}>
              <option value="">Veldu</option>
              {(x.options ?? []).map((o) => <option value={o} selected={values[x.name] === o}>{o}</option>)}
            </select>
          )
          : <input id={id} name={x.name} type={x.type === 'number' ? 'text' : (x.type ?? 'text')} inputmode={x.type === 'number' ? 'numeric' : undefined}
              autocomplete={x.type === 'email' ? 'email' : x.type === 'tel' ? 'tel' : x.name === 'nafn' ? 'name' : undefined} value={values[x.name] ?? ''} required={x.required} />;
        return <div class={'gf' + (x.half ? ' half' : '')}><label for={id}>{x.label}{x.required && ' *'}</label>{input}{x.help && <small>{x.help}</small>}</div>;
      })}
      <div class="gf hp" aria-hidden="true"><label for="s-vefsida">Vefsíða</label><input id="s-vefsida" name="vefsida" tabindex={-1} autocomplete="off" /></div>
      <input type="hidden" name="opnad" value={stamp} />
      <div class="gf"><button class="btn">{f.button || 'Senda skráningu'}</button></div>
    </form>
  </section>
);

async function pageFormSection(c: Context<AppEnv>, pageId: number): Promise<Child> {
  const f = await getPageForm(c.env.DB, pageId);
  if (c.req.query('skraning') === 'send') {
    return <section class="grant" id="skraning"><h2>Skráning móttekin</h2><p class="form-ok" role="status">{f.thanks || 'Takk fyrir. Skráningin hefur borist.'}</p></section>;
  }
  const st = await formState(c.env.DB, f);
  if (!st.open) {
    const text = f.closed_text || (st.reason === 'full' ? 'Því miður er orðið fullt og ekki tekið við fleiri skráningum.' : 'Lokað hefur verið fyrir skráningu.');
    return <section class="grant" id="skraning"><h2>Skráningu lokið</h2><p>{text}</p></section>;
  }
  return <PageFormView pageId={pageId} f={f} stamp={await formStamp(c.env)} />;
}

app.post('/skraning/:id{[0-9]+}', async (c) => {
  const p = await one<PageRow>(c.env.DB, "SELECT id, title, path, module FROM pages WHERE id = ? AND status = 'published'", c.req.param('id'));
  if (!p || p.module !== 'form') return notFound(c);
  const r = await saveEntry(c.env, p, await c.req.formData(), clientIp((n) => c.req.header(n)));
  if (!r.error) return c.redirect(`/${p.path}?skraning=send#skraning`, 303);
  return render(c, p.title, (
    <>
      <PageHead title={p.title} />
      <div class="wrap block"><PageFormView pageId={p.id} f={await getPageForm(c.env.DB, p.id)} values={r.values} error={r.error} stamp={await formStamp(c.env)} /></div>
    </>
  ), { status: 400 });
});

// ---------- Póstlisti (forsíða) ----------
// Skráningin fer beint í Tengiliði (hlutverk „Á póstlista“); afskráningartengill er neðst í hverjum pósti.
// Ruslvörn: falinn reitur, lágmarkstími á síðunni og takmörkun á IP-tölu og netfangi.

const NewsletterSignup = ({ stamp, values = {}, error }: { stamp: string; values?: Record<string, string>; error?: string }) => (
  <section class="signup-band" id="postlisti">
    <div class="wrap signup">
      <div class="signup-text">
        <h2>Póstlistaskráning</h2>
        <p>Skráðu þig á póstlistann og fáðu helstu fréttir og tilkynningar beint í innhólfið.</p>
      </div>
      <form method="post" action="/postlisti" class="signup-form">
        {error && <p class="flash err" role="alert">{error}</p>}
        <div class="field"><label for="pl-netfang">Netfang</label><input id="pl-netfang" name="netfang" type="email" autocomplete="email" required value={values.netfang ?? ''} /></div>
        <div class="field"><label for="pl-nafn">Nafn</label><input id="pl-nafn" name="nafn" autocomplete="name" placeholder="Fullt nafn" value={values.nafn ?? ''} /></div>
        <div class="gf hp" aria-hidden="true"><label for="pl-vefsida">Vefsíða</label><input id="pl-vefsida" name="vefsida" tabindex={-1} autocomplete="off" /></div>
        <input type="hidden" name="opnad" value={stamp} />
        <button class="btn">Skrá mig</button>
      </form>
    </div>
  </section>
);

const signupPage = (c: Context<AppEnv>, title: string, inner: Child, status = 200) => render(c, title, (
  <>
    <PageHead title={title} />
    <div class="wrap block prose">{inner}</div>
  </>
), { status, fresh: true });

app.post('/postlisti', async (c) => {
  const f = await c.req.formData();
  const email = String(f.get('netfang') ?? '').trim().toLowerCase();
  const name = String(f.get('nafn') ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const values = { netfang: email, nafn: name };
  const again = async (error: string) => render(c, 'Póstlistaskráning', (
    <><PageHead title="Póstlistaskráning" /><NewsletterSignup stamp={await formStamp(c.env)} values={values} error={error} /></>
  ), { status: 400, fresh: true });
  // Vélmenni fá sama svar og fólk, svo þau læri ekki hvað stöðvaði þau
  if (String(f.get('vefsida') ?? '') || await sentTooFast(c.env, f)) return c.redirect('/postlisti?stada=skrad', 303);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) return again('Netfangið virðist ekki rétt. Athugaðu það og reyndu aftur.');
  const ip = clientIp((n) => c.req.header(n));
  if (await rateLimited(c.env.DB, `postlisti:${ip}`, 5, 3600) || await rateLimited(c.env.DB, `postlisti:${email}`, 3, 86400)) {
    return again('Of margar skráningar hafa borist. Reyndu aftur síðar.');
  }
  await subscribeNewsletter(c.env.DB, email, name);
  return c.redirect('/postlisti?stada=skrad', 303);
});

app.get('/postlisti', async (c) => {
  if (c.req.query('stada') === 'skrad') return signupPage(c, 'Takk fyrir skráninguna', (
    <><p>Skráningin tókst og nú færðu helstu fréttir og tilboð Flóru í tölvupósti.</p>
      <p>Neðst í hverjum pósti er tengill til að afskrá sig.</p>
      <p><a href="/">Aftur á forsíðu</a></p></>
  ));
  return c.redirect('/#postlisti', 302);
});

// ---------- Síður úr veftré (allar aðrar slóðir) ----------

async function sectionPages(db: D1Database, path: string) {
  return all<{ title: string; path: string }>(db,
    "SELECT title, path FROM pages WHERE parent_id = (SELECT id FROM pages WHERE path = ?) AND in_menu = 1 AND status = 'published' ORDER BY sort, title COLLATE NOCASE", path);
}

/** Handbók: texti síðunnar skiptur í kafla eftir <h2>. Inngangur er textinn á undan fyrsta kafla. */
export function handbookSections(html: string) {
  const parts = html.split(/(?=<h2[\s>])/i);
  const intro = /^\s*<h2[\s>]/i.test(parts[0] ?? '') ? '' : parts.shift() ?? '';
  const used = new Set<string>();
  const sections = parts.map((part) => {
    const m = part.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const title = plainText(m?.[1] ?? '').trim();
    let id = slugify(title) || 'kafli';
    for (let n = 2; used.has(id); n++) id = `${slugify(title) || 'kafli'}-${n}`;
    used.add(id);
    return { id, title, html: m ? part.replace(m[0], '') : part };
  });
  return { intro, sections };
}

app.get('/*', async (c) => {
  const path = decodeURIComponent(new URL(c.req.url).pathname).replace(/^\/+|\/+$/g, '');
  if (!path || path.includes('.')) return notFound(c);
  const p = await one<PageRow>(c.env.DB, "SELECT * FROM pages WHERE path = ? AND status = 'published'", path);
  if (!p) return notFound(c);
  if (p.parent_id) {
    // Undirsíður sem birtast á yfirsíðunni sjálfri vísa á sinn kafla þar
    const par = await one<{ path: string; module: string }>(c.env.DB, 'SELECT path, module FROM pages WHERE id = ?', p.parent_id);
    if (par && ['sections', 'archive', 'laws'].includes(par.module)) return c.redirect(`/${par.path}#${p.slug}`, 301);
    // Undirsíða skjalasafns er inngangur að samnefndum flokki (t.d. Verkefnasjóður)
    if (par && par.module === 'documents') return c.redirect(`/${par.path}?flokkur=${p.slug}`, 301);
  }
  if (p.module === 'first') {
    const first = await one<{ path: string }>(c.env.DB, "SELECT path FROM pages WHERE parent_id = ? AND in_menu = 1 AND status = 'published' ORDER BY sort, title COLLATE NOCASE LIMIT 1", p.id);
    if (first) return c.redirect('/' + first.path, 302);
  }
  const crumbs: { title: string; path: string }[] = [];
  let parentId = p.parent_id;
  while (parentId) {
    const par = await one<PageRow>(c.env.DB, 'SELECT id, parent_id, title, path FROM pages WHERE id = ?', parentId);
    if (!par) break;
    crumbs.unshift({ title: par.title, path: '/' + par.path });
    parentId = par.parent_id;
  }
  const children = await all<PageRow>(c.env.DB, "SELECT title, slug, path, body FROM pages WHERE parent_id = ? AND status = 'published' ORDER BY sort, title COLLATE NOCASE", p.id);
  const base = '/' + p.path;
  let moduleView: Child = null;
  switch (p.module) {
    case 'contact': moduleView = await contactView(c); break;
    case 'plants': moduleView = <PlantListing data={await plantList(c, plantCategoriesFor(p.slug))} base={base} />; break;
    case 'news': moduleView = <NewsListing data={await newsList(c)} base={base} />; break;
    case 'articles': moduleView = <NewsListing data={await newsList(c, ['grein', 'adsend'])} base={base} />; break;
    case 'submitted': moduleView = <NewsListing data={await newsList(c, 'adsend')} base={base} />; break;
    case 'events': moduleView = <EventListing data={await eventList(c, null)} base={base} />; break;
    case 'form': moduleView = await pageFormSection(c, p.id); break;
    case 'competitions': moduleView = <EventListing data={await eventList(c, 'mot')} base={base} />; break;
    case 'results': {
      const d = await resultList(c);
      const groups = new Map<string, typeof d.rows>();
      for (const r of d.rows) { const k = monthYear(r.date); groups.set(k, [...(groups.get(k) ?? []), r]); }
      moduleView = (
        <>
          <form action={base} method="get" class="filter-row" role="search" aria-label="Leita í úrslitum" data-section-search>
            <SectionSearchField term={d.term} placeholder="Mót, íþróttagrein eða nafn" />
            <YearFilter id="ar" years={d.years} year={d.year} all="oll" />
            <FilterField id="grein" label="Íþróttagrein">
              <select id="grein" name="grein">
                <option value="">Allar greinar</option>
                {d.sports.map((s) => <option selected={s === d.sport}>{s}</option>)}
              </select>
            </FilterField>
            <button class="btn">Leita</button>
          </form>
          <div id="section-results" data-count={d.rows.length}>
            {d.rows.length === 0 && <p class="muted">Engin úrslit fundust.</p>}
            {[...groups].map(([month, list]) => (
              <section class="month-group">
                <h2>{month}</h2>
                <ul class="event-list wide">{list.map((r) => <ResultItem r={r} />)}</ul>
              </section>
            ))}
            <Pager page={d.page} hasNext={d.hasNext} prevLabel="Nýrri" nextLabel="Eldri" base={sectionUrl(base, { q: d.term, ar: d.year, grein: d.sport || undefined })} />
          </div>
        </>
      );
      break;
    }
    case 'grant': {
      if (!(await featureFlags(c.env.DB)).umsoknir) break;
      // Opið eða lokað fyrir umsóknir er stillt í vefumsjón (Umsóknir um styrki)
      const open = (await getSetting(c.env.DB, 'grant_open', '1')) === '1';
      const application = c.req.query('umsokn') === 'send'
        ? <section class="grant" id="umsokn"><h2>Umsókn móttekin</h2><p class="form-ok" role="status">Takk fyrir. Umsóknin hefur borist starfsfólk Flóru og verður tekin fyrir við næstu úthlutun.</p></section>
        : open ? <GrantForm fields={await grantForm(c.env.DB)} intro={await getSetting(c.env.DB, 'grant_form_intro', '')} stamp={await formStamp(c.env)} /> : <GrantClosed text={await getSetting(c.env.DB, 'grant_closed_text', '')} />;
      moduleView = <><GrantAwards params={c.req.query()} script={asset('/js/grant-awards.js')} extra={await grantExtras(c.env.DB)} />{application}</>;
      break;
    }
    case 'assemblies': {
      if (!(await featureFlags(c.env.DB)).adalfundir) break;
      // Aðalfundir úr vefumsjón: nýjasti fundurinn opinn efst, eldri fundir í felligluggum
      const list = await all<{ id: number; slug: string; title: string; date: string | null; location: string; intro: string }>(c.env.DB,
        "SELECT id, slug, title, date, location, intro FROM assemblies WHERE status = 'published' ORDER BY date DESC, id DESC");
      const docs = await all<{ assembly_id: number; title: string; file: string }>(c.env.DB, 'SELECT assembly_id, title, file FROM assembly_docs ORDER BY sort, id');
      const body = (a: (typeof list)[number]) => {
        const mine = docs.filter((d) => d.assembly_id === a.id);
        return (
          <>
            {a.date && <p class="muted">{dateLong(a.date)}{a.location && ` · ${a.location}`}</p>}
            {a.intro && <Prose html={a.intro} />}
            {mine.length > 0
              ? <div class="prose"><ul class="link-list">{mine.map((d) => <li><a href={d.file}>{d.title}</a></li>)}</ul></div>
              : <p class="muted">Fundargögn verða birt hér.</p>}
          </>
        );
      };
      const [latest, ...older] = list;
      moduleView = latest ? (
        <>
          <section class="merged" id={latest.slug}><h2>{latest.title}</h2>{body(latest)}</section>
          {older.length > 0 && <h2 class="older-h">Eldri aðalfundir</h2>}
          <div class="accordion">{older.map((a) => <details class="acc" id={a.slug}><summary>{a.title}<Icon name="chevronDown" /></summary><div class="acc-body">{body(a)}</div></details>)}</div>
        </>
      ) : null;
      break;
    }
    case 'sections':
    case 'archive': {
      // Undirsíður birtar á einni síðu: „sections“ með efnisyfirliti, „archive“ með nýjasta opið og eldra í felligluggum
      if (p.module === 'sections') {
        // Hver kafli opnast í felliglugga þegar smellt er á hann
        moduleView = (
          <div class="accordion">
            {children.map((ch) => <details class="acc" id={ch.slug}><summary>{ch.title}<Icon name="chevronDown" /></summary><div class="acc-body"><Prose html={ch.body} /></div></details>)}
          </div>
        );
      } else {
        const [latest, ...older] = children;
        moduleView = latest ? (
          <>
            <section class="merged" id={latest.slug}><h2>{latest.title}</h2><Prose html={latest.body} /></section>
            {older.length > 0 && <h2 class="older-h">Eldri þing</h2>}
            <div class="accordion">{older.map((ch) => <details class="acc" id={ch.slug}><summary>{ch.title}<Icon name="chevronDown" /></summary><div class="acc-body"><Prose html={ch.body} /></div></details>)}</div>
          </>
        ) : null;
      }
      break;
    }
    case 'handbook': {
      // Ein löng síða: leit sem síar kafla og efnisyfirlit með tenglum niður á hvern kafla
      const { sections } = handbookSections(p.body);
      moduleView = (
        <div class="handbook" data-handbook>
          <form class="filter-row hb-search" role="search" aria-label={`Leita í ${p.title}`}>
            <FilterField id="hb-q" label="Leita á síðunni"><input id="hb-q" type="search" placeholder="Orð, nafn eða ártal" autocomplete="off" /></FilterField>
          </form>
          <p class="muted hb-status" data-hb-status aria-live="polite" hidden></p>
          <nav class="toc hb-toc" id="efnisyfirlit" aria-label="Efnisyfirlit">
            <h2>Efnisyfirlit</h2>
            <ol class={sections.some((s) => /^\d+\.\s/.test(s.title)) ? 'numbered' : undefined}>{sections.map((s, i) => <li value={i + 1}><a href={'#' + s.id}>{s.title}</a></li>)}</ol>
          </nav>
          {sections.map((s) => (
            <section class="merged hb-section" id={s.id}>
              <h2>{s.title}</h2>
              <Prose html={s.html} />
            </section>
          ))}
          <a class="back-link hb-totop" href="#efnisyfirlit" data-hb-totop hidden><Icon name="chevronUp" />Efnisyfirlit</a>
        </div>
      );
      break;
    }
    case 'schedule': moduleView = <ScheduleView data={await practiceList(c)} base={base} />; break;
    case 'registration': {
      // Öll námskeið í Abler eftir deildum, flýtileiðir efst
      const offers = await ablerRegistrations(c.env.DB);
      const ab = (o: NonNullable<typeof offers>[number]): ClubAbler => ({ shopUrl: o.shopUrl, services: o.services, trainings: [], coaches: [] });
      moduleView = !offers?.length ? <p class="muted">Skráning í námskeið og æfingar fer fram í Abler. Upplýsingar um námskeið birtast hér fljótlega.</p> : (
        <>
          <nav class="chip-row" aria-label="Deildir">{offers.map((o) => <a class="chip" href={`#d${o.id}`}>{o.name}<span class="n">{o.services.length}</span></a>)}</nav>
          {offers.map((o) => (
            <section class="reg-division" id={`d${o.id}`}>
              <h2>{o.name}</h2>
              {o.href && <p class="reg-more"><a class="more" href={o.href}>Nánar um {o.name}<Icon name="chevronRight" /></a></p>}
              <AblerCourses ab={ab(o)} signup={o.shopUrl} />
            </section>
          ))}
        </>
      );
      break;
    }
    case 'clubs': {
      const info = await ablerDivisionInfo(c.env.DB);
      const rows = (await all<{ slug: string; name: string; logo: string; sports: string; abler_division_id: number | null; abler_extra_divisions: string }>(c.env.DB, 'SELECT slug, name, logo, sports, abler_division_id, abler_extra_divisions FROM clubs ORDER BY name'))
        .map((r) => ({ ...r, logo: r.logo || pickDivisionInfo(info, ablerDivisionsOf(r)).logo }));
      moduleView = (
        <>
          <div class="club-grid">
            {rows.map((f) => (
              <a href={'/deild/' + f.slug}>
                <span class="club-logo"><img src={f.logo || HAMAR_LOGO} alt="" loading="lazy" /></span>
                <span><strong>{f.name}</strong><small>{f.sports}</small></span>
              </a>
            ))}
            {/* Undirsíður deildalistans (t.d. Fjölgreinar, sameiginlegt starf deildanna) fá líka spjald */}
            {children.map((ch) => (
              <a href={'/' + ch.path}>
                <span class="club-logo"><img src={HAMAR_LOGO} alt="" loading="lazy" /></span>
                <span><strong>{ch.title}</strong><small>{plainText(ch.body, 60)}</small></span>
              </a>
            ))}
          </div>
        </>
      );
      break;
    }
    case 'committees': {
      let clubBoards: { name: string; slug: string; page: string | null; people: string | null }[] = [];
      const rows = await all<{ name: string; body: string; auto: string; people: string }>(c.env.DB, 'SELECT name, body, auto, people FROM committees ORDER BY sort, name');
      // „Stjórnir deilda“ er tekin sjálfkrafa úr stjórn hverrar deildar (undirsíðan Stjórn á síðu deildarinnar)
      if (rows.some((r) => r.auto === 'deildir')) {
        const boards = await all<{ name: string; slug: string; page: string | null; people: string | null }>(c.env.DB,
          "SELECT c.name, c.slug, p.slug AS page, p.people FROM clubs c LEFT JOIN club_pages p ON p.club_id = c.id AND p.kind = 'stjorn' AND p.status = 'published' ORDER BY c.name");
        clubBoards = boards;
        // Nöfnin fara í leitartextann svo leit að einstaklingi opni „Stjórnir deilda“
        for (const r of rows) if (r.auto === 'deildir') r.people = JSON.stringify(boards.flatMap((b) => parsePeople(b.people)));
      }
      moduleView = (
        <>
          <div class="filter-row" role="search" aria-label="Leita í stjórn, nefndum og ráðum">
            <FilterField id="nefnd-leit" label="Leit">
              <input id="nefnd-leit" type="search" placeholder="Nafn nefndar eða einstaklings" data-filter=".committee-list > details" data-empty="#nefnd-tomt" />
            </FilterField>
          </div>
          <p id="nefnd-tomt" class="filter-empty" hidden>Engin nefnd eða manneskja fannst.</p>
          {/* Hver nefnd opnast í felliglugga; leit opnar þær sem passa */}
          <div class="accordion committee-list">{rows.map((r) => (
            <details class="acc" id={slugify(r.name)} data-text={`${r.name} ${parsePeople(r.people).map((p) => `${p.role} ${p.name}`).join(' ')} ${plainText(r.body)}`.toLowerCase()}>
              <summary>{r.name}<Icon name="chevronDown" /></summary>
              <div class="acc-body">
                {r.auto !== 'deildir' && <PeopleGrid json={r.people} kind="stjorn" empty={r.body ? null : 'Upplýsingar koma hér.'} />}
                {r.auto === 'deildir' && clubBoards.map((b) => (
                  <section class="club-board">
                    <h3><a href={`/deild/${b.slug}/${b.page ?? ''}`.replace(/\/$/, '')}>{b.name}<Icon name="chevronRight" /></a></h3>
                    <PeopleGrid json={b.people ?? '[]'} kind="stjorn" empty="Stjórn deildarinnar hefur ekki verið skráð." />
                  </section>
                ))}
                {r.body && <Prose html={r.body} />}
              </div>
            </details>
          ))}</div>
        </>
      );
      break;
    }
    case 'documents': {
      // Fundargerðir og skjöl: leit í titli og lýsingu, ár og flokkur; skjöl flokkuð eftir árum
      const cat = c.req.query('flokkur') || '';
      const term = (c.req.query('q') || '').trim().slice(0, 100);
      const year = /^\d{4}$/.test(c.req.query('ar') || '') ? c.req.query('ar')! : '';
      const where: string[] = [];
      const params: unknown[] = [];
      if (cat) { where.push('category = ?'); params.push(cat); }
      if (year) { where.push("substr(date, 1, 4) = ?"); params.push(year); }
      searchWhere(['title', 'body', 'content'], term, where, params);
      const rows = await all<{ id: number; title: string; category: string; date: string; file: string; body: string; has_content: number }>(c.env.DB,
        `SELECT id, title, category, date, file, body, content <> '' AS has_content FROM documents ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC LIMIT 500`, ...params);
      const cats: Record<string, string> = { fundargerd: 'Fundargerðir', arsskyrsla: 'Ársskýrslur', arsreikningur: 'Ársreikningar', log: 'Lög og reglugerðir', eydublad: 'Eyðublöð', aaetlun: 'Stefnur og áætlanir', met: 'Metaskrár', utgafa: 'Blöð og leikskrár', annad: 'Annað' };
      // Inngangstexti flokks: undirsíða skjalasafnsins með sama slóðarheiti og flokkurinn
      const intro = cat ? children.find((ch) => ch.slug === cat) : undefined;
      // Aðeins flokkar og ár sem innihalda skjöl eru í boði
      const used = new Set((await all<{ category: string }>(c.env.DB, 'SELECT DISTINCT category FROM documents')).map((r) => r.category));
      const shown = Object.entries(cats).filter(([k]) => used.has(k));
      const years = (await all<{ y: string }>(c.env.DB, "SELECT DISTINCT substr(date, 1, 4) AS y FROM documents WHERE date IS NOT NULL AND date <> '' ORDER BY y DESC")).map((r) => r.y).filter(Boolean);
      const byYear = new Map<string, typeof rows>();
      for (const d of rows) { const y = (d.date || '').slice(0, 4) || 'Án dagsetningar'; byYear.set(y, [...(byYear.get(y) ?? []), d]); }
      moduleView = (
        <>
          <form action={base} method="get" class="filter-row" role="search" aria-label="Leita í fundargerðum og skjölum" data-section-search>
            <SectionSearchField term={term} placeholder="T.d. aðalfundur, ársskýrsla eða lög" />
            <YearFilter id="ar" years={years} year={year} />
            {shown.length > 1 && <FilterField id="document-category" label="Flokkur">
              <select id="document-category" name="flokkur">
                <option value="">Allir flokkar</option>
                {shown.map(([key, title]) => <option value={key} selected={cat === key}>{title}</option>)}
              </select>
            </FilterField>}
            <button class="btn">Leita</button>
          </form>
          <div id="section-results" data-count={rows.length}>
            {intro && <div class="cat-intro"><Prose html={intro.body} /></div>}
            {rows.length === 0 && <p class="muted">Engin skjöl fundust. Prófaðu annað leitarorð eða veldu „Öll ár“.</p>}
            {[...byYear].map(([y, list]) => (
              <section class="month-group">
                <h2>{y}</h2>
                <ul class="doc-list">
                  {list.map((d) => (
                    <li>
                      <time>{dateLong(d.date)}</time>
                      {d.file || d.has_content ? (
                        // Texti skjalsins opnast í glugga á síðunni; PDF opnast í sama glugga á breiðum skjá. Frumskjalið má sækja.
                        <div class="doc-main">
                          {d.has_content
                            ? <a href={'/skjal/' + d.id} data-doc-open={'/skjal/' + d.id + '?brot=1'} data-doc-title={d.title}><Icon name="file" />{d.title}</a>
                            : /\.pdf$/i.test(d.file)
                              ? <a href={d.file} data-doc-pdf={d.file} data-doc-title={d.title}><Icon name="file" />{d.title}</a>
                              : <a href={d.file}><Icon name="file" />{d.title}</a>}
                          {d.body && <div class="doc-desc"><Prose html={d.body} /></div>}
                        </div>
                      ) : <details><summary>{d.title}</summary><Prose html={d.body} /></details>}
                      <span class="muted small">{cats[d.category] ?? d.category}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      );
      break;
    }
    case 'albums': {
      // Myndasöfn: leit í heiti og lýsingu og ár, með leit við innslátt
      const page = pageNum(c);
      const term = (c.req.query('q') || '').trim().slice(0, 100);
      const year = /^\d{4}$/.test(c.req.query('ar') || '') ? c.req.query('ar')! : '';
      const where: string[] = [];
      const params: unknown[] = [];
      if (year) { where.push('substr(date, 1, 4) = ?'); params.push(year); }
      searchWhere(['title', 'description'], term, where, params);
      const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const rows = await all<{ slug: string; title: string; cover: string; date: string }>(c.env.DB,
        `SELECT slug, title, coalesce(nullif(cover, ''), (SELECT src FROM photos p WHERE p.album_id = albums.id ORDER BY sort LIMIT 1), '') AS cover, date FROM albums ${w} ORDER BY date DESC LIMIT ? OFFSET ?`,
        ...params, 25, (page - 1) * 24);
      const total = (await one<{ n: number }>(c.env.DB, `SELECT count(*) AS n FROM albums ${w}`, ...params))?.n ?? 0;
      const years = (await all<{ y: string }>(c.env.DB, "SELECT DISTINCT substr(date, 1, 4) AS y FROM albums WHERE date <> '' ORDER BY y DESC")).map((r) => r.y).filter(Boolean);
      moduleView = (
        <>
          <form action={base} method="get" class="filter-row" role="search" aria-label="Leita í myndasöfnum" data-section-search>
            <SectionSearchField term={term} placeholder="T.d. rósir, gróðurskálinn eða vor" />
            <YearFilter id="ar" years={years} year={year} />
            <button class="btn">Leita</button>
          </form>
          <div id="section-results" data-count={total}>
            <p class="muted small">{total === 1 ? '1 myndasafn' : `${total.toLocaleString('de-DE')} myndasöfn`}</p>
            {rows.length === 0 && <p class="muted">Engin myndasöfn fundust. Prófaðu annað leitarorð eða veldu „Öll ár“.</p>}
            <div class="album-grid">
              {rows.slice(0, 24).map((a) => (
                <a class="album-card" href={'/album/' + a.slug}>
                  <div class="thumb">{a.cover ? <img src={sized(a.cover, 640)} srcset={srcset(a.cover, [320, 480, 640, 960])} sizes="(max-width: 720px) 100vw, 400px" alt="" loading="lazy" /> : <img class="ph" src="/img/flora-takn.png" alt="" />}</div>
                  <strong>{a.title}</strong><small>{/-01-01/.test(a.date) ? a.date.slice(0, 4) : dateLong(a.date)}</small>
                </a>
              ))}
            </div>
            <Pager page={page} hasNext={rows.length > 24} base={sectionUrl(base, { ar: year, q: term })} />
          </div>
        </>
      );
      break;
    }
    case 'subpages':
    case 'laws': {
      // Sjálfvirkur tenglalisti yfir undirsíður. „laws“ flokkar í Lög, Reglugerðir og Aðrar reglur eftir upphafi titils.
      const list = (items: PageRow[]) => (
        <ul class="link-list">{items.map((ch) => <li><a href={'/' + ch.path}>{ch.title}</a></li>)}</ul>
      );
      if (p.module === 'subpages') {
        moduleView = <div class="prose">{list(children)}</div>;
      } else {
        const groups: [string, PageRow[]][] = [
          ['Lög', children.filter((ch) => /^lög\b/i.test(ch.title))],
          ['Reglugerðir', children.filter((ch) => /^reglugerð/i.test(ch.title))],
        ];
        groups.push(['Aðrar reglur', children.filter((ch) => !groups.some(([, g]) => g.includes(ch)))]);
        // Hver regla opnast í felliglugga innan síns flokks
        moduleView = groups.filter(([, g]) => g.length).map(([title, g]) => (
          <section class="acc-group">
            <h2>{title}</h2>
            <div class="accordion">{g.map((ch) => <details class="acc" id={ch.slug}><summary>{ch.title}<Icon name="chevronDown" /></summary><div class="acc-body"><Prose html={ch.body} /></div></details>)}</div>
          </section>
        ));
      }
      break;
    }
    // MyTicket.is: síða í valmynd sem sýnir miðasölu, vefverslun, styrktaraðild eða árskort félagsins
    case 'myticket-events': case 'myticket-shop': case 'myticket-support': case 'myticket-passes': {
      if (!(await featureFlags(c.env.DB)).myticket) break;
      const Tag = p.module as 'myticket-events';
      moduleView = <div class="myticket-block"><Tag></Tag></div>;
      break;
    }
    case 'sponsors': {
      // Félagið í heild fyrst (eftir flokki), síðan hver deild með sína styrktaraðila
      const d = today();
      const rows = await all<{ name: string; logo: string; url: string; tier: string; club: string | null; slug: string | null }>(c.env.DB,
        `SELECT s.name, s.logo, s.url, s.tier, cl.name AS club, cl.slug FROM sponsors s LEFT JOIN clubs cl ON cl.id = s.club_id
         WHERE (s.active_from IS NULL OR s.active_from = '' OR s.active_from <= ?) AND (s.active_to IS NULL OR s.active_to = '' OR s.active_to >= ?)
         ORDER BY CASE s.tier WHEN 'adalstyrktaradili' THEN 0 WHEN 'styrktaradili' THEN 1 ELSE 2 END, s.sort, s.name`, d, d);
      const tiers: Record<string, string> = { adalstyrktaradili: 'Aðalstyrktaraðilar', styrktaradili: 'Styrktaraðilar', samstarfsadili: 'Samstarfsaðilar' };
      const grid = (list: typeof rows) => <div class="sponsor-grid">{list.map((s) => <a href={s.url || undefined} rel="noopener">{s.logo ? <img src={s.logo} alt={s.name} loading="lazy" /> : <strong>{s.name}</strong>}</a>)}</div>;
      const general = rows.filter((r) => !r.club);
      const clubs = [...new Set(rows.filter((r) => r.club).map((r) => r.club!))].sort((a, b) => a.localeCompare(b, 'is'));
      moduleView = (
        <>
          {Object.entries(tiers).map(([k, label]) => {
            const list = general.filter((r) => r.tier === k);
            return list.length ? <section class="sponsor-section"><h2>{label}</h2>{grid(list)}</section> : null;
          })}
          {clubs.map((name) => {
            const list = rows.filter((r) => r.club === name);
            return <section class="sponsor-section"><h2><a href={'/deild/' + list[0].slug}>{name}</a></h2>{grid(list)}</section>;
          })}
        </>
      );
      break;
    }
  }
  // Hliðarvalmynd hlutans (t.d. allt undir „Félagið“): síður sem eru í valmynd, núverandi síða merkt
  const top = p.parent_id ? crumbs[0] : { title: p.title, path: '/' + p.path };
  const sectionPath = top.path.slice(1);
  const section = await sectionPages(c.env.DB, sectionPath);
  const topModule = p.parent_id ? (await one<{ module: string }>(c.env.DB, 'SELECT module FROM pages WHERE path = ?', sectionPath))?.module : p.module;
  // Undirsíður sem eru hvorki í valmynd né tengdar í textanum birtast sem listi neðst
  const linked = new Set([...p.body.matchAll(/href="\/?([^"#?]+)/g)].map((m) => m[1].replace(/\/$/, '')));
  const inNav = new Set(section.map((x) => x.path));
  const extra = p.module && p.module !== 'committees' ? [] : children.filter((ch) => !linked.has(ch.path) && !inNav.has(ch.path));
  // Styrkir og umsóknir: kaflinn sem hefst á <h2 id="uthlutunarreglur"> fer í felliglugga neðan við umsóknarformið
  const [bodyTop, rules] = p.module === 'grant' ? splitFold(p.body, 'uthlutunarreglur') : [p.module === 'handbook' ? handbookSections(p.body).intro : p.body, null];
  let body = await inlineSections(c.env.DB, p.module === 'grant' ? grantPageIntro(bodyTop) : bodyTop);
  // Stjórnir á síðu með eigin texta (t.d. Félagið): listinn birtist strax á eftir <h2 id="stjornir"> og restin af textanum fyrir neðan
  let bodyAfter = '';
  if (p.module === 'committees') {
    const h = body.match(/<h2[^>]*\bid="stjornir"[^>]*>[\s\S]*?<\/h2>/i);
    if (h) { const i = body.indexOf(h[0]) + h[0].length; bodyAfter = body.slice(i); body = body.slice(0, i); }
  }
  // Síða tengd deild í Abler (t.d. Fjölgreinar, Laugasport): námskeið og næstu æfingar fyrir neðan textann
  const ab = await clubAbler(c.env.DB, ablerDivisionsOf(p));
  return render(c, p.title, (
    <>
      <PageHead title={p.title} crumbs={crumbs} />
      {/* Deildalistinn sýnir undirsíður sínar sem spjöld, svo flipar myndu tvítaka þær */}
      {topModule !== 'clubs' && <SectionTabs title={top.title} path={'/' + p.path} tabs={section.map((tab) => ({ ...tab, path: '/' + tab.path }))}
        overview={topModule !== 'first' ? top.path : undefined} />}
      <div class="wrap block page-layout">
        <div class="page-main">
          {body && <Prose html={body} />}
          {moduleView}
          {bodyAfter.trim() && <Prose html={bodyAfter} />}
          {rules && <div class="accordion page-fold"><details class="acc" id={rules.id}><summary>{rules.title}<Icon name="chevronDown" /></summary><div class="acc-body"><Prose html={rules.html} /></div></details></div>}
          {ab && ab.services.length > 0 && <section class="abler-page"><h2>Námskeið og skráning</h2><AblerCourses ab={ab} signup={ab.shopUrl} /></section>}
          {ab && ab.trainings.length > 0 && <section class="abler-page"><h2>Næstu 7 dagar</h2><AblerTrainings ab={ab} /></section>}
          {extra.length > 0 && <div class="prose"><ul class="link-list">{extra.map((ch) => <li><a href={'/' + ch.path}>{ch.title}</a></li>)}</ul></div>}
        </div>
      </div>
    </>
  ), { description: p.meta_description || plainText(p.body, 160) || undefined, lang: p.path === 'en' ? 'en' : undefined, jsonLd: p.module === 'contact' ? await storeJsonLd(c) : undefined });
});

export async function notFound(c: Context<AppEnv>) {
  return render(c, 'Síða fannst ekki', (
    <>
      <PageHead title="Síða fannst ekki" />
      <div class="wrap block">
        <p>Síðan sem þú leitaðir að er ekki til eða hefur verið færð.</p>
        <form action="/leit" method="get" class="filter-row search-big" role="search" aria-label="Leita á vefnum">
          <FilterField id="q404" label="Leit"><input id="q404" name="q" type="search" placeholder="Leita á vefnum…" /></FilterField>
          <button class="btn">Leita</button>
        </form>
        <p><a href="/"><Icon name="chevronLeft" />Forsíða</a></p>
      </div>
    </>
  ), { status: 404 });
}

export default app;
