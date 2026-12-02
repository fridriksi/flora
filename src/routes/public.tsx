import { Hono, type Context } from 'hono';
import type { Child } from 'hono/jsx';
import {
  type AppEnv, all, one, slugify, DEFAULT_TILES, DEFAULT_HOURS, getSetting, dateLong, today, plainText, weekday, timeOf, monthYear, escapeHtml,
} from '../lib';
import {
  Layout, PageHead, SectionTabs, NewsCard, EventItem, ResultItem, DateBox, Pager, Prose,
  type MenuItem, type SiteChrome, type NewsRow, type EventRow,
} from '../views/site';
import { Icon, type IconName } from '../views/icons';
import { PLANT_CATEGORIES, LIGHT, HARDINESS, IN_STOCK } from '../content-types';
import { FilterField, YearFilter } from '../views/filters';
import { type GrantField, grantForm, saveGrant } from '../grant';
import { GrantAwards, grantPageIntro, type ExtraAward } from '../views/grant-awards';
import { asset } from '../static';
import { featureFlags } from '../features';

const app = new Hono<AppEnv>();
const DEFAULT_DESCRIPTION = 'Flóra garðyrkjustöð, Heiðmörk 38 í Hveragerði. Sumarblóm, fjölæringar, rósir, tré og runnar, mat- og kryddjurtir, pottaplöntur, pottar og ker.';
const PER_PAGE = 12;

type PageRow = { id: number; parent_id: number | null; slug: string; path: string; title: string; body: string; module: string; sort: number; in_menu: number; status: string };

async function chrome(c: Context<AppEnv>): Promise<SiteChrome> {
  const db = c.env.DB;
  const pages = await all<PageRow>(db, "SELECT id, parent_id, path, title, module, sort, in_menu FROM pages WHERE status = 'published' AND in_menu = 1 ORDER BY sort, title");
  const byParent = new Map<number | null, MenuItem[]>();
  for (const p of pages) {
    const list = byParent.get(p.parent_id) ?? [];
    list.push({ id: p.id, title: p.title, path: p.path, children: [] });
    byParent.set(p.parent_id, list);
  }
  // Síða deildalistans fær allar deildir sem undirvalmynd (á eftir undirsíðum hennar, ef einhverjar eru)
  const clubsPage = pages.find((p) => p.module === 'clubs' && p.parent_id === null);
  const divisions = clubsPage ? await all<{ id: number; slug: string; name: string }>(db, 'SELECT id, slug, name FROM clubs ORDER BY name') : [];
  const menu = (byParent.get(null) ?? []).map((m) => ({
    ...m,
    children: [...(byParent.get(m.id) ?? []), ...(m.id === clubsPage?.id ? divisions.map((d) => ({ id: -d.id, title: d.name, path: 'deild/' + d.slug, children: [] })) : [])],
  }));
  const d = today();
  const sponsors = await all<SiteChrome['sponsors'][number]>(db,
    `SELECT name, logo, url, tier FROM sponsors WHERE (active_from IS NULL OR active_from = '' OR active_from <= ?) AND (active_to IS NULL OR active_to = '' OR active_to >= ?)
     ORDER BY sort, name`, d, d);
  return {
    menu,
    sponsors,
    notice: await getSetting(db, 'notice'),
    hours: await getSetting(db, 'opening_hours_short', 'Opið alla daga kl. 10–18'),
    hoursFull: await getSetting(db, 'opening_hours', DEFAULT_HOURS),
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

async function render(c: Context<AppEnv>, title: string, body: Child, opts: { description?: string; image?: string; status?: number; lang?: string; fresh?: boolean; jsonLd?: Record<string, unknown> } = {}) {
  const ch = await chrome(c);
  // Deilimyndir þurfa fulla slóð; síður án eigin myndar fá sjálfgefnu deilimyndina
  const reqUrl = new URL(c.req.url);
  const image = new URL(opts.image || '/img/deila.jpg', reqUrl.origin).href;
  const description = opts.description || DEFAULT_DESCRIPTION;
  const html = (
    <Layout title={title} chrome={ch} path={reqUrl.pathname} description={description} image={image} url={reqUrl.origin + reqUrl.pathname} jsonLd={opts.jsonLd} lang={opts.lang}>
      {body}
    </Layout>
  );
  c.header('Cache-Control', opts.fresh ? 'public, max-age=0, must-revalidate' : 'public, max-age=60');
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

app.get('/forsida-ny', (c) => c.redirect('/', 301));

app.get('/', async (c) => {
  const db = c.env.DB;
  const s = (k: string) => getSetting(db, k, '');
  const news = await all<NewsRow & { id: number }>(db, "SELECT id, slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE status = 'published' AND published_at <= datetime('now') ORDER BY published_at DESC LIMIT 4");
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
  const ad = (slot: string) => adRows.find((a) => a.slot === slot);
  const ch = { address: await getSetting(db, 'contact_address', 'Heiðmörk 38, 810 Hveragerði'), phone: await s('contact_phone'), email: await getSetting(db, 'contact_email', 'flora@floragardyrkjustod.is') };
  const hoursFull = await getSetting(db, 'opening_hours', DEFAULT_HOURS);

  return render(c, 'Forsíða', (
    <div class="home2">
      {hero.title && (
        <section class="h2-hero">
          {hero.image && <img src={hero.image} alt="" />}
          <div class="wrap h2-hero-txt">
            <div>
              <h1>{hero.title}</h1>
              {hero.text && <p>{hero.text}</p>}
              {hero.link && <a class="btn-hero solid" href={hero.link}>{hero.button || 'Nánar'}<Icon name="chevronRight" /></a>}
            </div>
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

        <section class="wrap h2-block visit">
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

app.get('/robots.txt', (c) => {
  const origin = new URL(c.req.url).origin;
  return c.text(`User-agent: *\nAllow: /\nDisallow: /stjorn\nDisallow: /api/\nDisallow: /oskalisti\n\nSitemap: ${origin}/sitemap.xml\n`, 200, { 'Cache-Control': 'public, max-age=3600' });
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

/** Auglýsing: mynd með tengli, merkt sem auglýsing */
const AdBanner = ({ ad }: { ad: Ad }) => (
  <div class="ad">
    <span class="ad-label">Auglýsing</span>
    {ad.url
      ? <a href={ad.url} target="_blank" rel="noopener sponsored"><img src={ad.image} alt={ad.title} loading="lazy" /></a>
      : <img src={ad.image} alt={ad.title} loading="lazy" />}
  </div>
);

// ---------- Fréttir ----------

app.get('/frett/:slug', async (c) => {
  const n = await one<NewsRow & { id: number; club_name: string | null; album_slug: string | null }>(c.env.DB,
    `SELECT n.*, cl.name AS club_name, a.slug AS album_slug FROM news n LEFT JOIN clubs cl ON cl.id = n.club_id LEFT JOIN albums a ON a.id = n.album_id
     WHERE n.slug = ? AND n.status = 'published'`, c.req.param('slug'));
  if (!n) return notFound(c);
  const crumb = await modulePage(c.env.DB, 'news', { title: 'Fréttir', path: '/frettir' });
  return render(c, n.title, (
    <article class="article">
      <PageHead title={n.title} crumbs={[crumb]} />
      <div class="wrap article-body">
        <p class="meta">
          <time datetime={n.published_at}>{dateLong(n.published_at)}</time>
          {n.author && <> · {n.author}</>}
          {n.club_name && <> · {n.club_name}</>}
        </p>
        {n.image && <figure class="lead-img"><img src={n.image} alt="" /></figure>}
        <Prose html={n.body} />
        {n.album_slug && <p><a class="btn" href={'/album/' + n.album_slug}>Skoða myndir<Icon name="chevronRight" /></a></p>}
        <p><a href={crumb.path}><Icon name="chevronLeft" />Allar fréttir</a></p>
      </div>
    </article>
  ), { description: n.excerpt || plainText(n.body, 160), image: n.image || undefined });
});

function sectionSearch(c: Context<AppEnv>, fields: string[], where: string[], params: unknown[]) {
  const term = (c.req.query('q') ?? '').trim().slice(0, 100);
  if (term) {
    // SQLite lower() only covers ASCII. Fold the uppercase Icelandic letters first.
    const text = [...'ÁÐÉÍÓÚÝÞÆÖ'].reduce((sql, letter) =>
      `replace(${sql}, '${letter}', '${letter.toLowerCase()}')`, fields.join(" || ' ' || "));
    for (const word of term.toLowerCase().split(/\s+/)) {
      where.push(`instr(lower(${text}), ?) > 0`);
      params.push(word);
    }
  }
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
  const where = ["status = 'published'", "published_at <= datetime('now')"];
  const params: unknown[] = [];
  if (kinds.length) { where.push(`kind IN (${kinds.map(() => '?').join(',')})`); params.push(...kinds); }
  if (year) { where.push("substr(published_at, 1, 4) = ?"); params.push(year); }
  const term = sectionSearch(c, ['title', 'excerpt', 'body', 'author'], where, params);
  const rows = await all<NewsRow>(c.env.DB, `SELECT slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE ${where.join(' AND ')} ORDER BY published_at DESC LIMIT ? OFFSET ?`, ...params, PER_PAGE + 1, (page - 1) * PER_PAGE);
  const years = await all<{ y: string }>(c.env.DB, `SELECT DISTINCT substr(published_at, 1, 4) AS y FROM news WHERE status = 'published' ${kinds.length ? `AND kind IN (${kinds.map(() => '?').join(',')})` : ''} ORDER BY y DESC`, ...kinds);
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

app.get('/vidburdur/:id{[0-9]+}', async (c) => {
  const e = await one<EventRow & { description: string; url: string; age_groups: string; organizer: string; reg_deadline: string | null; attachment: string; club_name: string | null }>(c.env.DB,
    "SELECT e.*, cl.name AS club_name FROM events e LEFT JOIN clubs cl ON cl.id = e.club_id WHERE e.id = ? AND e.status = 'published'", c.req.param('id'));
  if (!e) return notFound(c);
  const results = await all<{ id: number; title: string; date: string; sport: string }>(c.env.DB, "SELECT id, title, date, sport FROM results WHERE event_id = ? AND status = 'published'", e.id);
  const albums = await all<{ slug: string; title: string }>(c.env.DB, 'SELECT slug, title FROM albums WHERE event_id = ?', e.id);
  const isMot = e.kind === 'mot';
  const when = e.ends_at && e.ends_at.slice(0, 10) !== e.starts_at.slice(0, 10)
    ? `${dateLong(e.starts_at)} – ${dateLong(e.ends_at)}`
    : `${weekday(e.starts_at)} ${dateLong(e.starts_at)} ${timeOf(e.starts_at)}`;
  return render(c, e.title, (
    <article class="article">
      <PageHead title={e.title} crumbs={[await modulePage(c.env.DB, 'events', { title: 'Viðburðir', path: '/vidburdir' })]} />
      <div class="wrap article-body">
        <dl class="facts-list">
          <div><dt>Hvenær</dt><dd>{when}</dd></div>
          {e.location && <div><dt>Hvar</dt><dd>{e.location}</dd></div>}
          {e.sport && <div><dt>Íþróttagrein</dt><dd>{e.sport}</dd></div>}
          {e.age_groups && <div><dt>Aldursflokkar</dt><dd>{e.age_groups}</dd></div>}
          {(e.organizer || e.club_name) && <div><dt>Umsjón</dt><dd>{e.organizer || e.club_name}</dd></div>}
          {e.reg_deadline && <div><dt>Skráningarfrestur</dt><dd>{dateLong(e.reg_deadline)}</dd></div>}
        </dl>
        {e.image && <figure class="lead-img"><img src={e.image} alt="" /></figure>}
        <Prose html={e.description} />
        <p class="btn-row">
          {e.url && <a class="btn" href={e.url} rel="noopener">Skráning og nánari upplýsingar</a>}
          {e.attachment && <a class="btn ghost" href={e.attachment}><Icon name="file" />{isMot ? 'Boðsbréf og reglugerð' : 'Fylgiskjal'}</a>}
          <a class="btn ghost" href={`/vidburdur/${e.id}.ics`}><Icon name="calendar" />Bæta í dagatal</a>
        </p>
        {results.length > 0 && <><h2>Úrslit</h2><ul class="event-list">{results.map((r) => <ResultItem r={r} />)}</ul></>}
        {albums.length > 0 && <><h2>Myndir</h2><ul>{albums.map((a) => <li><a href={'/album/' + a.slug}>{a.title}</a></li>)}</ul></>}
      </div>
    </article>
  ), { description: plainText(e.description, 160) || `${e.title}, ${when}` });
});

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
function ics(lines: string[]) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Flora//Vefur//IS', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Flóra', ...lines, 'END:VCALENDAR'].join('\r\n');
}
app.get('/vidburdur/:id{[0-9]+\\.ics}', async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  const e = await one<EventRow & { description: string }>(c.env.DB, "SELECT * FROM events WHERE id = ? AND status = 'published'", id);
  if (!e) return notFound(c);
  return c.body(ics(icsEvent(c.env.SITE_URL, e)), 200, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="hamar-${id}.ics"` });
});
app.get('/dagatal.ics', async (c) => {
  const rows = await all<EventRow & { description: string }>(c.env.DB, "SELECT * FROM events WHERE status = 'published' AND starts_at >= date('now', '-60 days') ORDER BY starts_at");
  return c.body(ics(rows.flatMap((e) => icsEvent(c.env.SITE_URL, e))), 200, { 'content-type': 'text/calendar; charset=utf-8' });
});

async function eventList(c: Context<AppEnv>, fixed: 'vidburdur' | 'mot' | null) {
  const t = c.req.query('tegund');
  const kind = fixed ?? (t === 'mot' || t === 'vidburdur' ? t : null);
  const past = c.req.query('lidid') === '1';
  const sport = c.req.query('grein') || '';
  const where = ["status = 'published'", past ? "substr(coalesce(ends_at, starts_at), 1, 10) < ?" : "substr(coalesce(ends_at, starts_at), 1, 10) >= ?"];
  const params: unknown[] = [today()];
  if (kind) { where.push('kind = ?'); params.push(kind); }
  if (sport) { where.push('sport = ?'); params.push(sport); }
  const term = sectionSearch(c, ['title', 'description', 'sport', 'location', 'organizer'], where, params);
  const rows = await all<EventRow>(c.env.DB, `SELECT id, kind, title, starts_at, ends_at, location, sport, image FROM events WHERE ${where.join(' AND ')} ORDER BY starts_at ${past ? 'DESC' : 'ASC'} LIMIT 200`, ...params);
  const sports = await all<{ sport: string }>(c.env.DB, `SELECT DISTINCT sport FROM events WHERE sport != '' ${kind ? 'AND kind = ?' : ''} ORDER BY sport`, ...(kind ? [kind] : []));
  return { rows, past, sport, kind, fixed: !!fixed, sports: sports.map((s) => s.sport), term };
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
      </div>
    </>
  );
};

app.get('/urslit/:id{[0-9]+}', async (c) => {
  const r = await one<{ id: number; title: string; date: string; sport: string; body: string; attachment: string; event_id: number | null }>(c.env.DB,
    "SELECT * FROM results WHERE id = ? AND status = 'published'", c.req.param('id'));
  if (!r) return notFound(c);
  return render(c, r.title, (
    <article class="article">
      <PageHead title={r.title} crumbs={[{ title: 'Leikir og viðburðir', path: '/vidburdir' }, { title: 'Úrslit', path: '/vidburdir/urslit' }]} />
      <div class="wrap article-body wide">
        <p class="meta">{dateLong(r.date)}{r.sport && <> · {r.sport}</>}{r.event_id && <> · <a href={'/vidburdur/' + r.event_id}>Um mótið</a></>}</p>
        <div class="table-wrap"><Prose html={r.body} /></div>
        {r.attachment && <p><a class="btn ghost" href={r.attachment}><Icon name="file" />Úrslit í skjali</a></p>}
      </div>
    </article>
  ));
});

async function resultList(c: Context<AppEnv>) {
  const sport = c.req.query('grein') || '';
  const years = (await all<{ y: string }>(c.env.DB, "SELECT DISTINCT substr(date, 1, 4) AS y FROM results WHERE status = 'published' ORDER BY y DESC")).map((y) => y.y);
  // Sjálfgefið nýjasta árið; „oll“ sýnir öll ár
  const year = c.req.query('ar') || (sport ? 'oll' : years[0] || 'oll');
  const where = ["status = 'published'"];
  const params: unknown[] = [];
  if (sport) { where.push('sport = ?'); params.push(sport); }
  if (/^\d{4}$/.test(year)) { where.push('substr(date, 1, 4) = ?'); params.push(year); }
  const term = sectionSearch(c, ['title', 'sport', 'body'], where, params);
  const rows = await all<{ id: number; title: string; date: string; sport: string }>(c.env.DB, `SELECT id, title, date, sport FROM results WHERE ${where.join(' AND ')} ORDER BY date DESC LIMIT 300`, ...params);
  const sports = (await all<{ sport: string }>(c.env.DB, "SELECT DISTINCT sport FROM results WHERE sport != '' ORDER BY sport")).map((s) => s.sport);
  return { rows, sport, year, sports, years, term };
}

// ---------- Æfingar: sameiginleg stundaskrá og tafla hverrar deildar ----------

const DAYS = ['', 'Mánudagur', 'Þriðjudagur', 'Miðvikudagur', 'Fimmtudagur', 'Föstudagur', 'Laugardagur', 'Sunnudagur'];
const GENDERS: Record<string, string> = { kk: 'Strákar / karlar', kvk: 'Stelpur / konur' };
type PracticeRow = { id: number; club_id: number; club_name: string; club_slug: string; club_abler: string; group_name: string; age: string; gender: string; day: number; start_time: string; end_time: string; location: string; coach: string; abler_url: string; note: string };

const PRACTICE_SQL = `SELECT p.*, cl.name AS club_name, cl.slug AS club_slug, cl.abler_url AS club_abler FROM practices p JOIN clubs cl ON cl.id = p.club_id`;

async function practiceList(c: Context<AppEnv>) {
  const deild = c.req.query('deild') || '';
  const dayQ = parseInt(c.req.query('dagur') || '', 10);
  const day = dayQ >= 1 && dayQ <= 7 ? dayQ : 0;
  const gender = c.req.query('kyn') === 'kk' || c.req.query('kyn') === 'kvk' ? c.req.query('kyn')! : '';
  const where: string[] = ['1 = 1'];
  const params: unknown[] = [];
  if (deild) { where.push('cl.slug = ?'); params.push(deild); }
  if (day) { where.push('p.day = ?'); params.push(day); }
  // Kyn: æfingar fyrir öll kyn birtast alltaf með
  if (gender) { where.push("(p.gender = ? OR p.gender = '')"); params.push(gender); }
  const term = sectionSearch(c, ['p.group_name', 'p.age', 'p.location', 'p.coach', 'cl.name'], where, params);
  const rows = await all<PracticeRow>(c.env.DB, `${PRACTICE_SQL} WHERE ${where.join(' AND ')} ORDER BY p.day, p.start_time, cl.name, p.group_name`, ...params);
  const clubs = await all<{ slug: string; name: string }>(c.env.DB, 'SELECT DISTINCT cl.slug, cl.name FROM clubs cl JOIN practices p ON p.club_id = cl.id ORDER BY cl.name');
  return { rows, clubs, deild, day, gender, term };
}

const timeSpan = (p: { start_time: string; end_time: string }) => p.end_time ? `${p.start_time}–${p.end_time}` : p.start_time;
const signupUrl = (p: PracticeRow) => p.abler_url || p.club_abler;

/** Ein æfing í lista: tími, hópur, aldur, deild, staður og skráning */
const PracticeItem = ({ p, showClub }: { p: PracticeRow; showClub: boolean }) => (
  <li class="practice">
    <span class="practice-time">{timeSpan(p)}</span>
    <span class="practice-txt">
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
        : <PracticeWeek rows={data.rows} showClub={!data.deild} />}
    </div>
  </>
);

// ---------- Deildir, myndir ----------

app.get('/deild/:slug', async (c) => {
  const f = await one<{ id: number; name: string; logo: string; sports: string; contact_name: string; email: string; phone: string; website: string; facebook: string; instagram: string; tiktok: string; youtube: string; abler_url: string; description: string }>(c.env.DB,
    'SELECT * FROM clubs WHERE slug = ?', c.req.param('slug'));
  if (!f) return notFound(c);
  const news = await all<NewsRow>(c.env.DB, "SELECT slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE club_id = ? AND status = 'published' AND published_at <= datetime('now') ORDER BY published_at DESC LIMIT 6", f.id);
  const events = await all<EventRow>(c.env.DB, "SELECT id, kind, title, starts_at, ends_at, location, sport, image FROM events WHERE club_id = ? AND status = 'published' AND substr(coalesce(ends_at, starts_at), 1, 10) >= ? ORDER BY starts_at LIMIT 6", f.id, today());
  const practices = await all<PracticeRow>(c.env.DB, `${PRACTICE_SQL} WHERE p.club_id = ? ORDER BY p.day, p.start_time, p.group_name`, f.id);
  return render(c, f.name, (
    <article class="article">
      <PageHead title={f.name} crumbs={[{ title: 'Deildir', path: '/deildir' }]} />
      <div class="wrap club-layout">
        <aside class="club-card">
          {f.logo && <img src={f.logo} alt="" />}
          {f.abler_url && <a class="btn-hero solid" href={f.abler_url} rel="noopener" target="_blank">Skráning í Abler<Icon name="chevronRight" /></a>}
          <dl class="facts-list">
            {f.contact_name && <div><dt>Formaður / tengiliður</dt><dd>{f.contact_name}</dd></div>}
            {f.email && <div><dt>Netfang</dt><dd><a href={'mailto:' + f.email}>{f.email}</a></dd></div>}
            {f.phone && <div><dt>Sími</dt><dd>{f.phone}</dd></div>}
            {f.website && <div><dt>Vefur</dt><dd><a href={f.website} rel="noopener">{f.website.replace(/^https?:\/\//, '')}</a></dd></div>}
            {(f.facebook || f.instagram || f.tiktok || f.youtube) && (
              <div><dt>Samfélagsmiðlar</dt><dd class="social">
                {[['Facebook', f.facebook], ['Instagram', f.instagram], ['TikTok', f.tiktok], ['YouTube', f.youtube]].filter(([, u]) => u).map(([l, u]) => <a href={u} rel="noopener">{l}</a>)}
              </dd></div>
            )}
          </dl>
        </aside>
        <div class="article-body">
          <Prose html={f.description} />
          {practices.length > 0 && <><h2 id="aefingar">Æfingatafla</h2><PracticeWeek rows={practices} showClub={false} /></>}
          {events.length > 0 && <><h2>Á döfinni</h2><ul class="event-list">{events.map((e) => <EventItem e={e} />)}</ul></>}
          {news.length > 0 && <><h2>Fréttir frá deildinni</h2><div class="news-grid">{news.map((n) => <NewsCard n={n} />)}</div></>}
        </div>
      </div>
    </article>
  ), { description: plainText(f.description, 160) || undefined });
});

app.get('/album/:slug', async (c) => {
  const a = await one<{ id: number; title: string; date: string; description: string }>(c.env.DB, 'SELECT * FROM albums WHERE slug = ?', c.req.param('slug'));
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
              <img src={p.src} alt={p.caption} loading="lazy" />
            </a>
          ))}
        </div>
        {photos.length === 0 && <p class="muted">Engar myndir í þessu albúmi enn.</p>}
      </div>
    </>
  ), { image: photos[0]?.src });
});

// ---------- Leit ----------

app.get('/leit', async (c) => {
  const q = (c.req.query('q') || '').trim().slice(0, 100);
  type Hit = { type: string; title: string; url: string; date: string; snippet: string };
  let hits: Hit[] = [];
  if (q.length >= 2) {
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const db = c.env.DB;
    const [n, p, e, pl, d] = await Promise.all([
      all<{ slug: string; title: string; published_at: string; body: string }>(db, "SELECT slug, title, published_at, body FROM news WHERE status = 'published' AND (title LIKE ? OR body LIKE ?) ORDER BY published_at DESC LIMIT 40", like, like),
      all<{ path: string; title: string; body: string }>(db, "SELECT path, title, body FROM pages WHERE status = 'published' AND (title LIKE ? OR body LIKE ?) LIMIT 20", like, like),
      all<{ id: number; title: string; starts_at: string; description: string }>(db, "SELECT id, title, starts_at, description FROM events WHERE status = 'published' AND (title LIKE ? OR description LIKE ?) ORDER BY starts_at DESC LIMIT 20", like, like),
      all<{ slug: string; name: string; latin: string; category: string; description: string }>(db, "SELECT slug, name, latin, category, description FROM plants WHERE status = 'published' AND (name LIKE ? OR latin LIKE ? OR description LIKE ? OR bloom LIKE ?) ORDER BY (image = ''), name LIMIT 60", like, like, like, like),
      all<{ id: number; title: string; date: string; file: string; body: string }>(db, 'SELECT id, title, date, file, body FROM documents WHERE title LIKE ? OR body LIKE ? ORDER BY date DESC LIMIT 20', like, like),
    ]);
    hits = [
      ...pl.map((x) => ({ type: PLANT_CATEGORIES[x.category] ?? 'Planta', title: x.name, url: '/planta/' + x.slug, date: '', snippet: [x.latin, plainText(x.description, 140)].filter(Boolean).join(' · ') })),
      ...p.map((x) => ({ type: 'Síða', title: x.title, url: '/' + x.path, date: '', snippet: plainText(x.body, 160) })),
      ...n.map((x) => ({ type: 'Frétt', title: x.title, url: '/frett/' + x.slug, date: x.published_at, snippet: plainText(x.body, 160) })),
      ...e.map((x) => ({ type: 'Viðburður', title: x.title, url: '/vidburdur/' + x.id, date: x.starts_at, snippet: plainText(x.description, 160) })),
      ...d.map((x) => ({ type: 'Skjal', title: x.title, url: x.file || '/', date: x.date, snippet: plainText(x.body, 120) })),
    ];
  }
  return render(c, 'Leit', (
    <>
      <PageHead title="Leit" />
      <div class="wrap block">
        <form action="/leit" method="get" class="filter-row search-big" role="search" aria-label="Leita á vefnum">
          <FilterField id="q" label="Leit"><input id="q" name="q" type="search" value={q} placeholder="Hverju ertu að leita að?" autofocus /></FilterField>
          <button class="btn">Leita</button>
        </form>
        {q.length >= 2 && <p class="muted">{hits.length} niðurstöður fyrir „{q}“</p>}
        <ol class="search-hits">
          {hits.map((h) => (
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

// ---------- RSS ----------

app.get('/rss.xml', async (c) => {
  const rows = await all<NewsRow>(c.env.DB, "SELECT slug, title, excerpt, body, image, published_at, kind, author FROM news WHERE status = 'published' AND published_at <= datetime('now') ORDER BY published_at DESC LIMIT 30");
  const site = c.env.SITE_URL;
  const items = rows.map((n) => `<item><title>${escapeHtml(n.title)}</title><link>${site}/frett/${n.slug}</link><guid>${site}/frett/${n.slug}</guid><pubDate>${new Date(n.published_at.replace(' ', 'T') + 'Z').toUTCString()}</pubDate><description>${escapeHtml(n.excerpt || plainText(n.body, 300))}</description></item>`).join('');
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Fréttir Flóru</title><link>${site}</link><description>Fréttir frá Flóru garðyrkjustöð</description><language>is</language>${items}</channel></rss>`, 200, { 'content-type': 'application/rss+xml; charset=utf-8' });
});

// ---------- Myndir og skjöl úr R2 ----------

app.get('/media/*', async (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.slice('/media/'.length));
  if (key.startsWith('private/')) return c.text('Skrá fannst ekki', 404);
  const obj = await c.env.MEDIA.get(key);
  if (!obj) return c.text('Skrá fannst ekki', 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  return new Response(obj.body, { headers });
});

// ---------- Umsókn um styrk ----------

const GrantForm = ({ fields, intro, values = {}, error }: { fields: GrantField[]; intro?: string; values?: Record<string, string>; error?: string }) => (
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
      <div class="gf half">
        <label for="g-daemi">Hver er summan af tveimur og þremur? *</label>
        <input id="g-daemi" name="daemi" inputmode="numeric" required autocomplete="off" />
        <small>Svaraðu með tölustöfum. Þetta ver formið gegn ruslpósti.</small>
      </div>
      <div class="gf"><button class="btn-hero solid">Senda umsókn</button></div>
    </form>
  </section>
);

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
  const r = await saveGrant(c.env, form);
  if (!r.error) return c.redirect('/felagid/styrkir?umsokn=send#umsokn', 303);
  return render(c, 'Umsókn um styrk', (
    <>
      <PageHead title="Umsókn um styrk" />
      <div class="wrap block"><GrantForm fields={await grantForm(c.env.DB)} intro={await getSetting(c.env.DB, 'grant_form_intro', '')} values={r.values} error={r.error} /></div>
    </>
  ), { status: 400 });
});

// ---------- Síður úr veftré (allar aðrar slóðir) ----------

async function sectionPages(db: D1Database, path: string) {
  return all<{ title: string; path: string }>(db,
    "SELECT title, path FROM pages WHERE parent_id = (SELECT id FROM pages WHERE path = ?) AND in_menu = 1 AND status = 'published' ORDER BY sort, title COLLATE NOCASE", path);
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
        : open ? <GrantForm fields={await grantForm(c.env.DB)} intro={await getSetting(c.env.DB, 'grant_form_intro', '')} /> : <GrantClosed text={await getSetting(c.env.DB, 'grant_closed_text', '')} />;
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
    case 'schedule': moduleView = <ScheduleView data={await practiceList(c)} base={base} />; break;
    case 'clubs': {
      const rows = await all<{ slug: string; name: string; logo: string; sports: string }>(c.env.DB, 'SELECT slug, name, logo, sports FROM clubs ORDER BY name');
      moduleView = (
        <>
          <div class="club-grid">
            {rows.map((f) => (
              <a href={'/deild/' + f.slug}>
                <span class="club-logo">{f.logo ? <img src={f.logo} alt="" loading="lazy" /> : f.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3)}</span>
                <span><strong>{f.name}</strong><small>{f.sports}</small></span>
              </a>
            ))}
          </div>
        </>
      );
      break;
    }
    case 'committees': {
      const rows = await all<{ name: string; body: string }>(c.env.DB, 'SELECT name, body FROM committees ORDER BY sort, name');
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
            <details class="acc" id={slugify(r.name)} data-text={`${r.name} ${plainText(r.body)}`.toLowerCase()}>
              <summary>{r.name}<Icon name="chevronDown" /></summary>
              <div class="acc-body"><Prose html={r.body} /></div>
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
      for (const w of term.split(/\s+/).filter(Boolean)) { where.push('(title LIKE ? OR body LIKE ?)'); params.push(`%${w}%`, `%${w}%`); }
      const rows = await all<{ id: number; title: string; category: string; date: string; file: string; body: string }>(c.env.DB,
        `SELECT * FROM documents ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC LIMIT 500`, ...params);
      const cats: Record<string, string> = { fundargerd: 'Fundargerðir', arsskyrsla: 'Ársskýrslur', log: 'Lög og reglugerðir', eydublad: 'Eyðublöð', aaetlun: 'Stefnur og áætlanir', met: 'Metaskrár', annad: 'Annað' };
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
                      {d.file ? <div class="doc-main"><a href={d.file}><Icon name="file" />{d.title}</a>{d.body && <div class="doc-desc"><Prose html={d.body} /></div>}</div> : <details><summary>{d.title}</summary><Prose html={d.body} /></details>}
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
      for (const w of term.split(/\s+/).filter(Boolean)) { where.push('(title LIKE ? OR description LIKE ?)'); params.push(`%${w}%`, `%${w}%`); }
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
                  <div class="thumb">{a.cover ? <img src={a.cover} alt="" loading="lazy" /> : <img class="ph" src="/img/flora-takn.png" alt="" />}</div>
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
    case 'sponsors': {
      const rows = await all<{ name: string; logo: string; url: string; tier: string }>(c.env.DB, "SELECT name, logo, url, tier FROM sponsors ORDER BY CASE tier WHEN 'adalstyrktaradili' THEN 0 WHEN 'styrktaradili' THEN 1 ELSE 2 END, sort, name");
      const tiers: Record<string, string> = { adalstyrktaradili: 'Aðalstyrktaraðilar', styrktaradili: 'Styrktaraðilar', samstarfsadili: 'Samstarfsaðilar' };
      moduleView = Object.entries(tiers).map(([k, label]) => {
        const list = rows.filter((r) => r.tier === k);
        return list.length ? (
          <section class="sponsor-section"><h2>{label}</h2>
            <div class="sponsor-grid">{list.map((s) => <a href={s.url || undefined} rel="noopener">{s.logo ? <img src={s.logo} alt={s.name} /> : <strong>{s.name}</strong>}</a>)}</div>
          </section>
        ) : null;
      });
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
  const extra = p.module ? [] : children.filter((ch) => !linked.has(ch.path) && !inNav.has(ch.path));
  const body = await inlineSections(c.env.DB, p.module === 'grant' ? grantPageIntro(p.body) : p.body);
  return render(c, p.title, (
    <>
      <PageHead title={p.title} crumbs={crumbs} />
      <SectionTabs title={top.title} path={'/' + p.path} tabs={section.map((tab) => ({ ...tab, path: '/' + tab.path }))}
        overview={topModule !== 'first' ? top.path : undefined} />
      <div class="wrap block page-layout">
        <div class="page-main">
          {body && <Prose html={body} />}
          {moduleView}
          {extra.length > 0 && <div class="prose"><ul class="link-list">{extra.map((ch) => <li><a href={'/' + ch.path}>{ch.title}</a></li>)}</ul></div>}
        </div>
      </div>
    </>
  ), { description: plainText(p.body, 160) || undefined, lang: p.path === 'en' ? 'en' : undefined, jsonLd: p.module === 'contact' ? await storeJsonLd(c) : undefined });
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
