import { asset } from '../static';
import type { Child, FC } from 'hono/jsx';
import { raw } from 'hono/html';
import { Icon } from './icons';
import { LANG_UI, langPath, type Lang } from './flags';
import { dateLong, dayNum, monthShort, timeOf, plainText, sized, srcset } from '../lib';

export type MenuItem = { id: number; title: string; path: string; children: MenuItem[] };
export type Sponsor = { name: string; logo: string; url: string; tier: string };
export type SiteChrome = {
  menu: MenuItem[];
  sponsors: Sponsor[];
  notice: string;
  contact: { address: string; phone: string; email: string };
  /** Stuttur opnunartími í efstu línu, t.d. „Opið alla daga kl. 10–18“ */
  hours: string;
  /** Opnunartími í fæti (ein lína á tímabil) */
  hoursFull: string;
  /** Slóð persónuverndarsíðu ef hún er birt (tengill í síðufæti) */
  privacy?: string;
  social: { name: string; url: string; icon: 'facebook' | 'instagram' | 'youtube' | 'tiktok' }[];
  /** MyTicket.is ef viðbótin er virk: auðkenni félagsins og slóð miðasölunnar */
  myticket?: { club: string; url: string };
  /** Erlendar útgáfur sem eru virkar (eða síðan er sótt fyrir): fánahnappar til að skipta um mál */
  langs?: Lang[];
};

export const Layout: FC<{
  title: string;
  chrome: SiteChrome;
  path: string;
  description?: string;
  /** Full slóð myndar fyrir deilingu (og:image); render() setur sjálfgefna mynd ef engin er */
  image?: string;
  /** Full slóð síðunnar (og:url) */
  url?: string;
  /** Skipuleg gögn fyrir leitarvélar (schema.org), sett í <script type="application/ld+json"> */
  jsonLd?: Record<string, unknown>;
  lang?: string;
  children?: Child;
}> = ({ title, chrome, path, description, image, url, jsonLd, lang, children }) => {
  const fullTitle = title === 'Forsíða' ? 'Flóra garðyrkjustöð' : `${title} – Flóra`;
  // Stakar færslur (frétt, viðburður …) merkja sinn hluta í valmyndinni
  const SECTION: Record<string, string> = { frett: 'frettir', album: 'frettir', vidburdur: 'frettir', planta: 'plontur' };
  const sec = SECTION[path.split('/')[1]];
  const active = (p: string) => path === '/' + p || path.startsWith('/' + p + '/') || sec === p;
  return (
    <html lang={lang ?? 'is'}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{fullTitle}</title>
        {description && <meta name="description" content={description} />}
        {/* Deiling á Facebook, Messenger o.fl.: alltaf mynd með fullri slóð */}
        <meta property="og:type" content={path === '/' ? 'website' : 'article'} />
        <meta property="og:site_name" content="Flóra garðyrkjustöð" />
        <meta property="og:locale" content="is_IS" />
        <meta property="og:title" content={fullTitle} />
        {description && <meta property="og:description" content={description} />}
        {url && <meta property="og:url" content={url} />}
        {url && <link rel="canonical" href={url} />}
        {image && <meta property="og:image" content={image} />}
        {image?.endsWith('/img/deila.jpg') && <><meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" /></>}
        <meta property="og:image:alt" content={title === 'Forsíða' ? 'Flóra garðyrkjustöð' : title} />
        <meta name="twitter:card" content="summary_large_image" />
        {jsonLd && <script type="application/ld+json">{raw(JSON.stringify(jsonLd).replace(/</g, '\\u003c'))}</script>}
        {image && <meta name="twitter:image" content={image} />}
        <link rel="icon" href="/img/favicon.png" type="image/png" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600;0,9..144,700;1,9..144,500&family=Figtree:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap" />
        <link rel="stylesheet" href={asset('/css/site.css')} />
        <link rel="stylesheet" href={asset('/css/stadlar.css')} />
        <link rel="alternate" type="application/rss+xml" title="Fréttir Flóru" href="/rss.xml" />
      </head>
      <body class="site">
        <a class="skip" href="#efni">Fara í efni</a>
        <div class="topbar">
          <div class="wrap topbar-inner">
            <span><Icon name="clock" />{chrome.hours}</span>
            <span class="topbar-contact">
              <span><Icon name="pin" />{chrome.contact.address}</span>
              {chrome.contact.phone && <a href={'tel:' + chrome.contact.phone.replace(/\s/g, '')}><Icon name="phone" />{chrome.contact.phone}</a>}
            </span>
          </div>
        </div>
        <header class="site-header">
          <div class="wrap header-inner">
            <a class="brand" href="/" aria-label="Flóra garðyrkjustöð, forsíða">
              <img class="brand-logo" src="/img/flora-merki-480.png" alt="Flóra garðyrkjustöð" width="240" height="81" />
            </a>
            <a href="/oskalisti" class="wish-mobile" title="Óskalistinn minn" aria-label="Óskalistinn minn"><Icon name="heart" /><b class="wish-count" data-wish-count hidden>0</b></a>
            <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="valmynd">
              <Icon name="menu" /><span>Valmynd</span>
            </button>
            <nav id="valmynd" class="main-nav" aria-label="Aðalvalmynd">
              <ul>
                {chrome.menu.map((m) => (
                  <li class={m.children.length ? 'has-sub' : ''}>
                    <a href={'/' + m.path} class={active(m.path) ? 'on' : ''} aria-current={path === '/' + m.path ? 'page' : undefined}>{m.title}</a>
                    {m.children.length > 0 && (
                      <>
                        <button type="button" class="sub-toggle" aria-expanded="false" aria-label={`Undirsíður: ${m.title}`}><Icon name="chevronDown" /></button>
                        <ul class="sub">
                          {m.children.map((s) => <li><a href={'/' + s.path} class={path === '/' + s.path ? 'on' : undefined}>{s.title}</a></li>)}
                        </ul>
                      </>
                    )}
                  </li>
                ))}
                <li class="wish-li">
                  <a href="/oskalisti" class={'wish-link' + (path === '/oskalisti' ? ' on' : '')} title="Óskalistinn minn">
                    <Icon name="heart" /><span class="wish-label">Óskalisti</span><b class="wish-count" data-wish-count hidden>0</b>
                  </a>
                </li>
                <li class="search-li">
                  <form action="/leit" method="get" class="nav-search" role="search">
                    <label class="sr" for="leit-q">Leita</label>
                    <Icon name="search" />
                    <input class="filter-input" id="leit-q" name="q" type="search" placeholder="Leita" />
                  </form>
                </li>
                {(chrome.langs ?? []).map((l) => <li class="lang-li"><a class="lang-switch" data-lang-switch={l} translate="no" href={langPath(l, path)} hreflang={l} lang={l} title={LANG_UI[l].label} aria-label={LANG_UI[l].label}>{raw(LANG_UI[l].flag)}</a></li>)}
              </ul>
            </nav>
          </div>
        </header>
        {chrome.notice && (
          <div class="notice"><div class="wrap">{raw(chrome.notice)}</div></div>
        )}
        <main id="efni">{children}</main>
        <DocDialog />
        <footer class="site-footer">
          {chrome.sponsors.length > 0 && (
            <section class="sponsors" aria-label="Styrktaraðilar">
              <div class="wrap">
                <h2 class="eyebrow">Samstarfsaðilar</h2>
                <ul>
                  {chrome.sponsors.map((s) => (
                    <li>
                      <a href={s.url || '/styrktaradilar'} rel="noopener" target={s.url ? '_blank' : undefined} title={s.name}>
                        {s.logo ? <img src={s.logo} alt={s.name} loading="lazy" /> : <span>{s.name}</span>}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
          {chrome.social.length > 0 && (
            <section class="social-band" aria-label="Samfélagsmiðlar">
              <div class="wrap">
                <h2 class="social-title">Fylgstu með Flóru</h2>
                <ul>
                  {chrome.social.map((s) => (
                    <li><a href={s.url} rel="noopener" target="_blank"><Icon name={s.icon} />{s.name}</a></li>
                  ))}
                </ul>
              </div>
            </section>
          )}
          <div class="footer-main">
            <div class="wrap footer-grid">
              <div class="footer-brand">
                <a href="/" class="footer-logo">
                  <span class="footer-badge"><img src="/img/flora-merki-480.png" alt="Flóra garðyrkjustöð" width="240" height="81" /></span>
                </a>
                <p class="footer-address"><Icon name="pin" />{chrome.contact.address}</p>
                {chrome.contact.address && <p class="footer-map"><a href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Flóra garðyrkjustöð ' + chrome.contact.address)} rel="noopener" target="_blank">Sjá á korti</a></p>}
              </div>
              <div>
                <h2 class="footer-h">Hafðu samband</h2>
                <ul class="footer-list">
                  {chrome.contact.phone && <li><Icon name="phone" />{phoneList(chrome.contact.phone).map((p) => <a href={'tel:' + p.tel}>{p.text}</a>)}</li>}
                  {chrome.contact.email && <li><Icon name="mail" /><a href={'mailto:' + chrome.contact.email.trim().toLowerCase()}>{chrome.contact.email.trim().toLowerCase()}</a></li>}
                </ul>
              </div>
              <div>
                <h2 class="footer-h">Opnunartími</h2>
                <ul class="footer-list footer-hours">
                  {chrome.hoursFull.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
                    const [a, b] = l.split('|').map((x) => x.trim());
                    return <li>{b !== undefined ? <><span>{a}</span><b>{b}</b></> : <span>{a}</span>}</li>;
                  })}
                </ul>
              </div>
              <nav aria-label="Flýtileiðir">
                <h2 class="footer-h">Flýtileiðir</h2>
                <ul class="footer-list footer-links">
                  {chrome.menu.map((m) => <li><a href={'/' + m.path}>{m.title}</a></li>)}
                </ul>
              </nav>
            </div>
            <div class="wrap">
              <div class="footer-bottom">
                <span>© {new Date().getUTCFullYear()} Flóra garðyrkjustöð</span>
                <span class="footer-meta"><a href="/english">English</a><a href="/rss.xml">RSS</a>{chrome.privacy && <a href={chrome.privacy}>Persónuvernd</a>}<a href="/stjorn">Innskráning</a></span>
                <span class="footer-credit"><a href="https://hotsprings.is" rel="noopener">Vefur hannaður af HotSprings</a></span>
              </div>
            </div>
          </div>
        </footer>
        <script src={asset('/js/site.js')} defer></script>
      </body>
    </html>
  );
};

// Brauðmolar eru ekki sýndir: aðalvalmyndin og fliparöðin sýna hvar maður er
/** kicker: tegund síðunnar fyrir ofan heitið (Frétt, Viðburður, Úrslit …) */
export const PageHead: FC<{ title: string; crumbs?: { title: string; path: string }[]; lead?: string; kicker?: string }> = ({ title, lead, kicker }) => (
  <div class="page-head">
    <div class="wrap">
      {kicker && <p class="kind-tag page-kicker">{kicker}</p>}
      <h1>{title}</h1>
      {lead && <p class="lead">{lead}</p>}
    </div>
  </div>
);

export const SectionTabs: FC<{ title: string; path: string; tabs: { title: string; path: string }[]; overview?: string }> = ({ title, path, tabs, overview }) => tabs.length ? (
  <nav class="section-tabs" aria-label={title}>
    <div class="wrap">
      <ul>{overview && <li><a href={overview} class={path === overview ? 'on' : ''} aria-current={path === overview ? 'page' : undefined}>{title}</a></li>}{tabs.map((tab) => {
        const current = path === tab.path;
        const active = current || path.startsWith(tab.path + '/');
        return <li><a href={tab.path} class={active ? 'on' : ''} aria-current={current ? 'page' : active ? 'location' : undefined}>{tab.title}</a></li>;
      })}</ul>
    </div>
  </nav>
) : null;

export type NewsRow = { slug: string; title: string; excerpt: string; body: string; image: string; published_at: string; kind: string; author: string };

export const NewsCard: FC<{ n: NewsRow; big?: boolean }> = ({ n, big }) => (
  <article class={big ? 'news-card big' : 'news-card'}>
    <a href={'/frett/' + n.slug}>
      <div class="thumb">{n.image ? <img src={sized(n.image, 640)} srcset={srcset(n.image, [320, 480, 640, 960])} sizes="(max-width: 720px) 100vw, 400px" alt="" loading="lazy" /> : <img class="ph" src="/img/flora-takn.png" alt="" />}</div>
      <div class="txt">
        <time datetime={n.published_at}>{dateLong(n.published_at)}{n.kind === 'grein' && <span class="card-kind"> · Tilboð</span>}</time>
        <h3>{n.title}</h3>
        {big && <p>{n.excerpt || plainText(n.body, 180)}</p>}
      </div>
    </a>
  </article>
);

export type EventRow = { id: number; kind: string; title: string; starts_at: string; ends_at: string | null; location: string; sport: string; image: string; game_id?: string | null; result?: string; age_groups?: string };

/** Dagsetningarreitur: sama útlit fyrir mót, viðburði og úrslit alls staðar á vefnum */
export const DateBox: FC<{ d: string }> = ({ d }) => (
  <time class="datebox" datetime={d.slice(0, 10)}><b>{dayNum(d)}</b>{monthShort(d)}</time>
);

/** „Körfubolti“ → „korfubolti“: lykill fyrir lit greinarinnar (--sport-…) */
export const sportKey = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');

/** Merki íþróttagreinar: heiti greinarinnar með lit hennar, svo greinin sjáist strax í listum */
export const SportTag: FC<{ sport: string }> = ({ sport }) => <span class="sport-tag" data-sport={sportKey(sport)}>{sport}</span>;

/** Úrslit leiks, t.d. „3:1“ */
export const Score: FC<{ s: string }> = ({ s }) => <span class="score" aria-label={`Úrslit ${s}`}>{s}</span>;

export const EventItem: FC<{ e: EventRow }> = ({ e }) => (
  <li class={'event-item' + (e.kind === 'mot' ? ' is-mot' : '')} data-sport={e.sport ? sportKey(e.sport) : undefined}>
    <a href={'/vidburdur/' + e.id}>
      <DateBox d={e.starts_at} />
      <span class="ev-txt">
        <span class={'kind-tag' + (e.kind === 'mot' ? ' mot' : '')}>{e.kind === 'mot' ? 'Námskeið' : 'Viðburður'}</span>
        <strong>{e.title}</strong>
        <small>{[e.age_groups && e.game_id ? e.age_groups : '', e.location, timeOf(e.starts_at)].filter(Boolean).join(' · ')}</small>
      </span>
      {e.result && <Score s={e.result} />}
    </a>
    {/* Leikur úr leikjadagskránni: „Kaupa miða“ ef MyTicket selur miða á hann (annars ekkert) */}
    {e.game_id && !e.game_id.startsWith('abler:') && !e.result && <myticket-buy game={e.game_id}></myticket-buy>}
  </li>
);

export type ResultRow = { id: number; title: string; date: string; sport: string; score?: string; competition?: string | null };
export const ResultItem: FC<{ r: ResultRow }> = ({ r }) => (
  <li class="event-item" data-sport={r.sport ? sportKey(r.sport) : undefined}>
    <a href={'/urslit/' + r.id}>
      <DateBox d={r.date} />
      <span class="ev-txt">
        {r.sport && <span class="ev-tags"><SportTag sport={r.sport} /></span>}
        <strong>{r.title}</strong>
        {r.competition && <small>{r.competition}</small>}
      </span>
      {r.score && <Score s={r.score} />}
    </a>
  </li>
);

export const Pager: FC<{ page: number; hasNext: boolean; base: string; prevLabel?: string; nextLabel?: string; hash?: string }> = ({ page, hasNext, base, prevLabel = 'Nýrra', nextLabel = 'Eldra', hash = '' }) => {
  if (page <= 1 && !hasNext) return null;
  const sep = base.includes('?') ? '&' : '?';
  return (
    <nav class="pager" aria-label="Síður">
      {page > 1 ? <a href={`${base}${sep}s=${page - 1}${hash}`}><Icon name="chevronLeft" />{prevLabel}</a> : <span></span>}
      <span>Síða {page}</span>
      {hasNext ? <a href={`${base}${sep}s=${page + 1}${hash}`}>{nextLabel}<Icon name="chevronRight" /></a> : <span></span>}
    </nav>
  );
};

/** Símanúmer á einu formi: 7 stafa íslensk númer „483 4000“, +354 framan við haldið. Fleiri númer aðskilin með „/“ eða „,“. */
export function phoneList(raw: string | null | undefined): { text: string; tel: string }[] {
  return String(raw ?? '').split(/\s*[\/,;]\s*|\s+(?:og|eða)\s+/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const d = p.replace(/[^\d+]/g, '');
    const local = d.replace(/^(\+|00)354/, '');
    if (/^\d{7}$/.test(local)) return { text: (d.length > 7 ? '+354 ' : '') + local.slice(0, 3) + ' ' + local.slice(3), tel: '+354' + local };
    return { text: p, tel: d };
  });
}

/** Sími og netfang: alltaf tengill (tel:/mailto:), blár og feitletraður, með tákni nema `plain` (þegar fyrirsögn „Sími“ stendur við) */
export const Phone: FC<{ value: string | null | undefined; plain?: boolean; class?: string }> = ({ value, plain, class: cls }) => (
  <>{phoneList(value).map((p) => <a class={'contact-link' + (cls ? ' ' + cls : '')} href={'tel:' + p.tel}>{!plain && <Icon name="phone" />}{p.text}</a>)}</>
);
export const Email: FC<{ value: string | null | undefined; plain?: boolean; class?: string }> = ({ value, plain, class: cls }) => {
  const e = String(value ?? '').trim().toLowerCase();
  if (!e) return null;
  const at = e.indexOf('@');
  // Línuskil leyfð á eftir @ svo langt netfang brotni ekki í miðju orði
  return <a class={'contact-link' + (cls ? ' ' + cls : '')} href={'mailto:' + e}>{!plain && <Icon name="mail" />}<span>{at > 0 ? <>{e.slice(0, at + 1)}<wbr />{e.slice(at + 1)}</> : e}</span></a>;
};

/** Netföng og símanúmer í texta: alltaf sami framsetningarháttur (lágstafa netfang, „786 8092“) og tengill.
 *  Kennitölur (6-4), reikningsnúmer og ártöl falla ekki undir símanúmeramynstrið. */
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// „555 1234“, „555-1234“, „+354 555 1234“ og samfellt „5551234“ (íslensk númer byrja á 4–8; ekki upphæðir „… kr.“)
const PHONE_RE = /(?<![\d\w.,-])(?:\+354[ -]?)?(?:(\d{3})[ -](\d{4})|([4-8]\d{2})(\d{4}))(?![\d-]|[.,]\d)(?!\s*kr)/g;
export function normalizeContacts(html: string): string {
  const phoneLink = (a: string, b: string) => `<a class="contact-link" href="tel:+354${a}${b}">${a} ${b}</a>`;
  return html.split(/(<a\b[\s\S]*?<\/a>|<[^>]+>)/i).map((part) => {
    if (part.startsWith('<a')) {
      const mail = part.match(/href=["']mailto:([^"'?]+)/i);
      if (mail) {
        const e = decodeURIComponent(mail[1]).trim().toLowerCase();
        return part.replace(/href=["']mailto:[^"']*["']/i, `href="mailto:${e}"`).replace(/>([^<]*)<\/a>$/, (m, t: string) => '>' + (/^\s*[\w.+-]+@[\w-]+(?:\.[\w-]+)+\s*$/.test(t) ? t.toLowerCase().trim() : t) + '</a>').replace(/^<a\b(?![^>]*class=)/, '<a class="contact-link"');
      }
      const tel = part.match(/href=["']tel:([^"']+)/i);
      if (tel) {
        const local = tel[1].replace(/[^\d+]/g, '').replace(/^(\+|00)354/, '');
        if (/^\d{7}$/.test(local)) return `<a class="contact-link" href="tel:+354${local}">${local.slice(0, 3)} ${local.slice(3)}</a>`;
      }
      return part;
    }
    if (part.startsWith('<')) return part;
    return part.replace(EMAIL_RE, (e) => `<a class="contact-link" href="mailto:${e.toLowerCase()}">${e.toLowerCase()}</a>`)
      .replace(PHONE_RE, (m, a: string, b: string, c2: string, d2: string) => phoneLink(a ?? c2, b ?? d2));
  }).join('');
}

// Myndir í efni af gamla vefnum vantar stundum alt; tómt alt segir skjálesurum að myndin sé skraut og sleppa henni
const withAlt = (html: string) => html.replace(/<img\b(?![^>]*\balt=)/gi, '<img alt=""');

/**
 * Listi þar sem hver liður er einn tengill á skjal (PDF, Word, Excel …) verður skjalalisti eins og í Lög og skjöl:
 * skjalatákn, heiti og skráargerð. PDF opnast í skjalaglugganum á breiðum skjá (data-doc-pdf), annars beint.
 */
const FILE_RE = /\.(pdf|docx?|xlsx?|pptx?)(?:[?#][^"]*)?$/i;
export function fileLists(html: string): string {
  return html.replace(/<ul>((?:\s*<li>[\s\S]*?<\/li>)+)\s*<\/ul>/gi, (ul, inner: string) => {
    const items = [...inner.matchAll(/<li>\s*<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/li>/gi)];
    const count = (inner.match(/<li>/gi) ?? []).length;
    if (!items.length || items.length !== count || !items.every((m) => FILE_RE.test(m[1]))) return ul;
    const icon = (<Icon name="file" />).toString();
    return '<ul class="link-list file-list">' + items.map(([, href, label]) => {
      const ext = FILE_RE.exec(href)![1].toLowerCase();
      const type = ext === 'pdf' ? 'PDF' : ext.startsWith('doc') ? 'Word' : ext.startsWith('xls') ? 'Excel' : 'PowerPoint';
      const title = plainText(label, 200).replace(/"/g, '&quot;');
      const pdf = ext === 'pdf' ? ` data-doc-pdf="${href}" data-doc-title="${title}"` : '';
      return `<li><a href="${href}"${pdf}>${icon}<span class="file-name">${label}</span><span class="file-type">${type}</span></a></li>`;
    }).join('') + '</ul>';
  });
}

/** Stakir PDF-tenglar í texta (utan skjalalista) opnast líka í skjalaglugganum; heitið er tengiltextinn án „(PDF)“ */
export function pdfLinks(html: string): string {
  return html.replace(/<a\s+([^>]*?)href="(\/(?!\/)[^"]+\.pdf)(?:[?#][^"]*)?"([^>]*)>([\s\S]*?)<\/a>/gi, (a, pre: string, href: string, post: string, label: string) => {
    if (/data-doc-pdf/i.test(pre + post)) return a;
    const title = plainText(label, 200).replace(/\s*\(pdf\)\s*$/i, '').replace(/^\p{Ll}/u, (ch) => ch.toUpperCase()).replace(/"/g, '&quot;');
    return a.replace(/^<a\s/i, `<a data-doc-pdf="${href}" data-doc-title="${title}" `);
  });
}

export const Prose: FC<{ html: string }> = ({ html }) => <div class="prose">{raw(pdfLinks(fileLists(normalizeContacts(withAlt(html)))))}</div>;

/** Skjalagluggi: texti skjals eða PDF opnast hér (public/js/site.js); er á öllum síðum svo skjalalistar í texta virki */
export const DocDialog: FC = () => (
  <dialog class="doc-dialog" data-doc-dialog aria-labelledby="doc-dialog-title">
    <div class="doc-dialog-head">
      <h2 id="doc-dialog-title" data-doc-dialog-title></h2>
      <a class="btn ghost small" href="#" target="_blank" data-doc-dialog-page>Opna sem síðu</a>
      <button type="button" class="btn ghost small" data-doc-dialog-close aria-label="Loka"><Icon name="close" /></button>
    </div>
    <div class="doc-dialog-body" data-doc-dialog-body tabindex={-1}></div>
  </dialog>
);
