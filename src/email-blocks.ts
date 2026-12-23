// Kubbaritill fyrir fjöldapóst (Samskipti): gerðir kubba, hönnun, sniðmát og HTML fyrir tölvupóst.
// Sama skrá er notuð á þjóni (sending, forskoðun) og í vafranum (ritillinn), svo pósturinn lítur eins út á báðum stöðum.

export type BlockType = 'header' | 'heading' | 'text' | 'image' | 'button' | 'divider' | 'spacer' | 'imageText' | 'news' | 'events' | 'results' | 'social';
export type Block = { id: string; type: BlockType; [k: string]: any };
export type Design = { bg: string; content: string; accent: string; text: string; font: string; radius: number };
export type EmailContent = { v: 1; preheader: string; design: Design; blocks: Block[] };
export type NewsItem = { title: string; excerpt: string; image: string; href: string; date?: string; /** Lokastaða leiks, t.d. 3:1 */ score?: string };
export type Social = { facebook?: string; instagram?: string; tiktok?: string; youtube?: string; web?: string };

export const FONTS: Record<string, [string, string]> = {
  arial: ['Arial', 'Arial,Helvetica,sans-serif'],
  verdana: ['Verdana', 'Verdana,Geneva,sans-serif'],
  trebuchet: ['Trebuchet', "'Trebuchet MS',Helvetica,sans-serif"],
  georgia: ['Georgia', "Georgia,'Times New Roman',serif"],
};

export const DEFAULT_DESIGN: Design = { bg: '#f2f7f6', content: '#ffffff', accent: '#0d7a77', text: '#1c2422', font: 'arial', radius: 8 };

export const BLOCK_LABELS: Record<BlockType, string> = {
  header: 'Haus', heading: 'Fyrirsögn', text: 'Texti', image: 'Mynd', button: 'Hnappur', divider: 'Lína', spacer: 'Bil',
  imageText: 'Mynd og texti', news: 'Fréttir af vefnum', events: 'Viðburðir og mót', results: 'Úrslit', social: 'Samfélagsmiðlar',
};

/** Kubbar sem sækja efni af vefnum (fréttir, viðburðir, úrslit): sama útlit, ólíkur tengiltexti og leiðbeiningar */
export type FeedType = 'news' | 'events' | 'results';
/** Sjálfgefin fyrirsögn kubba sem sækja efni af vefnum (má breyta eða tæma) */
export const FEED_TITLES: Record<FeedType, string> = { news: 'Nýjustu fréttir', events: 'Viðburðir og mót', results: 'Úrslit' };
export const FEEDS: Record<FeedType, { link: string; hint: string; pick: string; latest: string; empty: string }> = {
  news: { link: 'Lesa fréttina', hint: 'Fréttir af vefnum með mynd, inngangi og tengli. Veldu allt að sex.', pick: 'Bæta við frétt', latest: 'Nota 3 nýjustu fréttirnar', empty: 'Veldu fréttir af vefnum' },
  events: { link: 'Nánar um viðburðinn', hint: 'Viðburðir og mót af vefnum með dagsetningu, stað og tengli. Veldu allt að sex.', pick: 'Bæta við viðburði', latest: 'Nota 3 næstu viðburði', empty: 'Veldu viðburði eða mót' },
  results: { link: 'Sjá úrslit', hint: 'Nýjustu úrslit af vefnum með tengli á úrslitin. Veldu allt að sex.', pick: 'Bæta við úrslitum', latest: 'Nota 3 nýjustu úrslitin', empty: 'Veldu úrslit af vefnum' },
};
export const isFeed = (t: BlockType): t is FeedType => t === 'news' || t === 'events' || t === 'results';

export const SOCIAL_LABELS: [keyof Social, string][] = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['web', 'Vefurinn']];

let seq = 0;
export const newId = () => Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);

/** Nýr kubbur með sjálfgefnum gildum */
export function newBlock(type: BlockType, ctx: { unit?: string; social?: Social } = {}): Block {
  const id = newId();
  switch (type) {
    case 'header': return { id, type, logo: HAMAR_LOGO, title: ctx.unit === undefined || ctx.unit === 'Hamar' || ctx.unit === 'Flóra' ? 'Flóra garðyrkjustöð' : ctx.unit, align: 'left', bg: '' };
    case 'heading': return { id, type, text: 'Fyrirsögn', size: 'h1', align: 'left' };
    case 'text': return { id, type, html: '<p>Skrifaðu textann hér. Smelltu á textann til að breyta honum.</p>' };
    case 'image': return { id, type, src: '', alt: '', href: '', full: false };
    case 'button': return { id, type, text: 'Lesa meira', href: '/', align: 'left', color: '' };
    case 'divider': return { id, type };
    case 'spacer': return { id, type, height: 24 };
    case 'imageText': return { id, type, src: '', alt: '', href: '', side: 'left', html: '<h3>Millifyrirsögn</h3><p>Stuttur texti við hlið myndarinnar.</p>' };
    case 'news': case 'events': case 'results': return { id, type, title: FEED_TITLES[type], items: [] as NewsItem[], layout: 'list' };
    case 'social': return { id, type, links: { ...(ctx.social ?? {}) }, align: 'center' };
  }
}

export type TemplateKey = 'autt' | 'frettabref' | 'tilkynning' | 'vidburdur';
export const TEMPLATES: { key: TemplateKey; label: string; help: string }[] = [
  { key: 'frettabref', label: 'Fréttabréf', help: 'Inngangur, nýjustu fréttir af vefnum og samfélagsmiðlar' },
  { key: 'tilkynning', label: 'Tilkynning', help: 'Fyrirsögn, texti og hnappur' },
  { key: 'vidburdur', label: 'Viðburður', help: 'Mynd, upplýsingar um stað og stund og skráningarhnappur' },
  { key: 'autt', label: 'Autt', help: 'Haus og einn textakubbur' },
];

export function templateBlocks(key: TemplateKey, ctx: { unit?: string; social?: Social; news?: NewsItem[] } = {}): Block[] {
  const b = (type: BlockType, extra: Record<string, unknown> = {}) => ({ ...newBlock(type, ctx), ...extra }) as Block;
  switch (key) {
    case 'frettabref': return [
      b('header'),
      b('heading', { text: 'Fréttabréf Flóru' }),
      b('text', { html: '<p>Kæru viðskiptavinir,</p><p>hér er það helsta frá Flóru undanfarið.</p>' }),
      b('news', { items: (ctx.news ?? []).slice(0, 3) }),
      b('button', { text: 'Fleiri fréttir á vefnum', href: '/frettir', align: 'center' }),
    ];
    case 'tilkynning': return [
      b('header'),
      b('heading', { text: 'Tilkynning' }),
      b('text', { html: '<p>Skrifaðu tilkynninguna hér.</p>' }),
      b('button', { text: 'Nánar' }),
      b('text', { html: '<p>Kveðja,<br>starfsfólk Flóru</p>' }),
    ];
    case 'vidburdur': return [
      b('header'),
      b('image'),
      b('heading', { text: 'Heiti viðburðar' }),
      b('text', { html: '<p><strong>Hvenær:</strong> laugardaginn 1. janúar kl. 10<br><strong>Hvar:</strong> Hveragerði</p><p>Stutt lýsing á viðburðinum.</p>' }),
      b('button', { text: 'Skrá mig', align: 'center' }),
    ];
    default: return [b('header'), b('text', { html: '<p></p>' })];
  }
}

export const emptyContent = (): EmailContent => ({ v: 1, preheader: '', design: { ...DEFAULT_DESIGN }, blocks: [] });

const HEX = /^#[0-9a-f]{6}$/i;
const color = (v: unknown, fallback: string) => typeof v === 'string' && HEX.test(v) ? v : fallback;

/** Les og hreinsar efni úr JSON (frá ritli eða gagnagrunni). sanitize hreinsar HTML í textakubbum. */
export function parseContent(raw: string | null | undefined, sanitize: (h: string) => string = (h) => h): EmailContent | null {
  if (!raw) return null;
  let j: any;
  try { j = JSON.parse(raw); } catch { return null; }
  if (!j || typeof j !== 'object' || !Array.isArray(j.blocks)) return null;
  const d = j.design ?? {};
  const design: Design = {
    bg: color(d.bg, DEFAULT_DESIGN.bg), content: color(d.content, DEFAULT_DESIGN.content), accent: color(d.accent, DEFAULT_DESIGN.accent),
    text: color(d.text, DEFAULT_DESIGN.text), font: FONTS[d.font] ? d.font : DEFAULT_DESIGN.font, radius: d.radius ? 8 : 0,
  };
  const str = (v: unknown, max = 2000) => typeof v === 'string' ? v.slice(0, max) : '';
  const blocks: Block[] = [];
  for (const x of j.blocks.slice(0, 80)) {
    if (!x || !BLOCK_LABELS[x.type as BlockType]) continue;
    const b: Block = { id: str(x.id, 40) || newId(), type: x.type };
    switch (b.type) {
      case 'header': Object.assign(b, { logo: str(x.logo), title: str(x.title, 200), align: x.align === 'center' ? 'center' : 'left', bg: HEX.test(x.bg) ? x.bg : '' }); break;
      case 'heading': Object.assign(b, { text: str(x.text, 300), size: x.size === 'h2' ? 'h2' : 'h1', align: ['center', 'right'].includes(x.align) ? x.align : 'left' }); break;
      case 'text': Object.assign(b, { html: sanitize(str(x.html, 50000)) }); break;
      case 'image': Object.assign(b, { src: str(x.src), alt: str(x.alt, 300), href: str(x.href), full: !!x.full }); break;
      case 'button': Object.assign(b, { text: str(x.text, 100), href: str(x.href), align: ['center', 'right'].includes(x.align) ? x.align : 'left', color: HEX.test(x.color) ? x.color : '' }); break;
      case 'spacer': Object.assign(b, { height: Math.max(8, Math.min(120, Number(x.height) || 24)) }); break;
      case 'imageText': Object.assign(b, { src: str(x.src), alt: str(x.alt, 300), href: str(x.href), side: x.side === 'right' ? 'right' : 'left', html: sanitize(str(x.html, 20000)) }); break;
      case 'news': case 'events': case 'results': Object.assign(b, {
        layout: x.layout === 'cards' ? 'cards' : 'list',
        title: typeof x.title === 'string' ? str(x.title, 200) : FEED_TITLES[x.type as FeedType],
        items: (Array.isArray(x.items) ? x.items : []).slice(0, 6).map((i: any) => ({ title: str(i?.title, 300), excerpt: str(i?.excerpt, 600), image: str(i?.image), href: str(i?.href), date: str(i?.date, 40), score: str(i?.score, 20) })),
      }); break;
      case 'social': Object.assign(b, { align: x.align === 'left' ? 'left' : 'center', links: Object.fromEntries(SOCIAL_LABELS.map(([k]) => [k, str(x.links?.[k])])) }); break;
    }
    blocks.push(b);
  }
  return { v: 1, preheader: str(j.preheader, 200), design, blocks };
}

/** Eldri póstar (hausmynd + meginmál) sem kubbar */
export function legacyContent(headerImage: string, bodyHtml: string, unit: string): EmailContent {
  const head: Block = headerImage
    ? { id: newId(), type: 'image', src: headerImage, alt: '', href: '', full: true }
    : { id: newId(), type: 'header', logo: '', title: unit === 'Hamar' || unit === 'Flóra' ? 'Flóra garðyrkjustöð' : unit, align: 'left', bg: '' };
  return { v: 1, preheader: '', design: { ...DEFAULT_DESIGN }, blocks: [head, { id: newId(), type: 'text', html: bodyHtml || '<p></p>' }] };
}

// ---------- HTML fyrir tölvupóst ----------

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** Aðeins öruggar slóðir: http(s), mailto, tel eða slóð á vefnum */
export function safeUrl(u: string, site = ''): string {
  const v = String(u ?? '').trim();
  if (!v) return '';
  if (/^\/(?!\/)/.test(v)) return site + v;
  if (/^(https?:|mailto:|tel:)/i.test(v)) return v;
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(v)) return 'https://' + v;
  return '';
}

export type RenderCtx = { site: string; editor?: boolean };

const PAD = '0 32px';

/** Einn kubbur sem röð (<tr>) í 600 px töflu */
export function renderBlock(b: Block, d: Design, ctx: RenderCtx): string {
  const font = FONTS[d.font]?.[1] ?? FONTS.arial[1];
  const url = (u: string) => esc(safeUrl(u, ctx.site));
  const img = (src: string) => esc(safeUrl(src, ctx.site));
  const ed = (attr: string) => ctx.editor ? ` data-edit="${attr}"` : '';
  const row = (inner: string, style = '') => `<tr><td style="padding:${PAD};${style}">${inner}</td></tr>`;
  switch (b.type) {
    case 'header': {
      const bg = b.bg || d.accent;
      // Merki Flóru (131 × 88): föst stærð 66 × 44. Önnur merki halda hlutföllum sínum.
      const src = b.logo;
      const logo = !src ? '' : src === HAMAR_LOGO
        ? `<img src="${img(src)}" width="66" height="44" alt="Flóra" style="display:inline-block;vertical-align:middle;width:66px;height:44px;background:#ffffff;border-radius:4px;border:0;margin-right:12px">`
        : `<img src="${img(src)}" height="44" alt="" style="display:inline-block;vertical-align:middle;height:44px;width:auto;max-width:132px;border:0;margin-right:12px">`;
      return `<tr><td style="background:${bg};padding:18px 32px;text-align:${b.align};${d.radius ? `border-radius:${d.radius}px ${d.radius}px 0 0;` : ''}">${logo}<span style="display:inline-block;vertical-align:middle;color:#ffffff;font-family:${font};font-size:18px;font-weight:bold;line-height:1.3">${esc(b.title)}</span></td></tr>`;
    }
    case 'heading': {
      const size = b.size === 'h2' ? 22 : 28;
      return row(`<${b.size}${ed('text')} style="margin:24px 0 8px;font-family:${font};font-size:${size}px;line-height:1.25;color:${d.text};text-align:${b.align}">${esc(b.text)}</${b.size}>`);
    }
    case 'text':
      return row(`<div class="txt"${ed('html')} style="font-family:${font};font-size:16px;line-height:1.6;color:${d.text}">${b.html || (ctx.editor ? '<p></p>' : '')}</div>`, 'padding-top:8px;padding-bottom:8px;');
    case 'image': {
      if (!b.src) return ctx.editor ? row('<div class="eb-empty">Veldu mynd</div>', 'padding-top:12px;padding-bottom:12px;') : '';
      const tag = `<img src="${img(b.src)}" alt="${esc(b.alt)}" width="${b.full ? 600 : 536}" style="display:block;width:100%;height:auto;border:0${b.full ? '' : `;border-radius:${d.radius ? 6 : 0}px`}">`;
      const linked = safeUrl(b.href, ctx.site) ? `<a href="${url(b.href)}">${tag}</a>` : tag;
      return b.full ? `<tr><td style="padding:0">${linked}</td></tr>` : row(linked, 'padding-top:12px;padding-bottom:12px;');
    }
    case 'button': {
      const bg = b.color || d.accent;
      return row(`<table role="presentation" cellpadding="0" cellspacing="0" align="${b.align === 'left' ? 'left' : b.align}" style="margin:${b.align === 'center' ? '0 auto' : '0'}"><tr><td style="background:${bg};border-radius:6px"><a href="${url(b.href) || '#'}" style="display:inline-block;padding:13px 26px;font-family:${font};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none">${esc(b.text)}</a></td></tr></table>`, 'padding-top:14px;padding-bottom:14px;');
    }
    case 'divider':
      return row('<div style="border-top:1px solid #e3e8f2;font-size:0;line-height:0">&nbsp;</div>', 'padding-top:16px;padding-bottom:16px;');
    case 'spacer':
      return `<tr><td style="height:${b.height}px;font-size:0;line-height:0">&nbsp;</td></tr>`;
    case 'imageText': {
      const pic = b.src ? `<img src="${img(b.src)}" alt="${esc(b.alt)}" width="250" style="display:block;width:100%;height:auto;border:0;border-radius:${d.radius ? 6 : 0}px">` : (ctx.editor ? '<div class="eb-empty">Veldu mynd</div>' : '');
      const picCell = `<td class="col" width="50%" valign="top" style="padding:${b.side === 'left' ? '0 12px 0 0' : '0 0 0 12px'}">${safeUrl(b.href, ctx.site) && b.src ? `<a href="${url(b.href)}">${pic}</a>` : pic}</td>`;
      const txtCell = `<td class="col" width="50%" valign="top" style="padding:${b.side === 'left' ? '0 0 0 12px' : '0 12px 0 0'}"><div class="txt"${ed('html')} style="font-family:${font};font-size:16px;line-height:1.55;color:${d.text}">${b.html}</div></td>`;
      return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${b.side === 'left' ? picCell + txtCell : txtCell + picCell}</tr></table>`, 'padding-top:14px;padding-bottom:14px;');
    }
    case 'news': case 'events': case 'results': {
      const items = (b.items as NewsItem[]) ?? [];
      const feed = FEEDS[b.type as FeedType];
      const title = b.title || ctx.editor ? row(`<h2${ed('title')} style="margin:24px 0 4px;font-family:${font};font-size:22px;line-height:1.25;color:${d.text}${b.title ? '' : ';opacity:.45'}">${esc(b.title || (ctx.editor ? 'Fyrirsögn (valfrjáls)' : ''))}</h2>`, 'padding-bottom:0;') : '';
      if (!items.length) return ctx.editor ? title + row(`<div class="eb-empty">${feed.empty}</div>`, 'padding-top:12px;padding-bottom:12px;') : '';
      const one = (n: NewsItem) => {
        const pic = n.image ? `<a href="${url(n.href)}"><img src="${img(n.image)}" alt="" width="180" style="display:block;width:100%;height:auto;border:0;border-radius:${d.radius ? 6 : 0}px"></a>` : '';
        const txt = `${n.date ? `<div style="font-family:${font};font-size:13px;color:#5b6582;margin:0 0 4px">${esc(n.date)}</div>` : ''}<a href="${url(n.href)}" style="display:block;font-family:${font};font-size:18px;font-weight:bold;line-height:1.3;color:${d.text};text-decoration:none;margin:0 0 6px">${esc(n.title)}</a>${n.score ? `<div style="font-family:${font};font-size:24px;font-weight:bold;line-height:1.2;color:${d.accent};margin:0 0 6px">${esc(n.score)}</div>` : ''}${n.excerpt ? `<p style="font-family:${font};font-size:15px;line-height:1.5;color:${d.text};margin:0 0 8px">${esc(n.excerpt)}</p>` : ''}<a href="${url(n.href)}" style="font-family:${font};font-size:15px;font-weight:bold;color:${d.accent};text-decoration:none">${feed.link} →</a>`;
        return pic
          ? `<tr><td style="padding:12px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="col" width="34%" valign="top" style="padding:0 16px 0 0">${pic}</td><td class="col" valign="top">${txt}</td></tr></table></td></tr>`
          : `<tr><td style="padding:12px 0">${txt}</td></tr>`;
      };
      return title + row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${items.map(one).join('<tr><td style="border-top:1px solid #e3e8f2;font-size:0;line-height:0">&nbsp;</td></tr>')}</table>`, 'padding-top:8px;padding-bottom:8px;');
    }
    case 'social': {
      const links = SOCIAL_LABELS.filter(([k]) => safeUrl(b.links?.[k], ctx.site));
      if (!links.length) return ctx.editor ? row('<div class="eb-empty">Settu inn slóðir á samfélagsmiðla</div>', 'padding-top:12px;padding-bottom:12px;') : '';
      const icons = links.map(([k, l]) => socialIcon(k, l, url(b.links[k]), ctx.site, d.accent)).join('');
      return row(`<div style="text-align:${b.align}">${icons}</div>`, 'padding-top:16px;padding-bottom:16px;');
    }
  }
  return '';
}

export const HAMAR_LOGO = '/img/postur/flora-merki.png';
const ICON_FILE: Record<keyof Social, string> = { facebook: 'facebook', instagram: 'instagram', tiktok: 'tiktok', youtube: 'youtube', web: 'vefur' };
/** Teal-litur Flóru (--blue í stadlar.css), litur fótarins í öllum póstum */
export const FOOTER_BLUE = '#0a4846';

/** Tákn samfélagsmiðils sem PNG (póstforrit sýna ekki SVG): hvítur hringur með dökkbláu tákni, 32 × 32 */
function socialIcon(k: keyof Social, label: string, href: string, site: string, ring = FOOTER_BLUE) {
  return `<a href="${href}" title="${label}" style="display:inline-block;margin:0 6px;text-decoration:none"><img src="${esc(site)}/img/postur/${ICON_FILE[k]}.png" width="32" height="32" alt="${label}" style="display:block;width:32px;height:32px;border:0;border-radius:50%;${ring === FOOTER_BLUE ? '' : `box-shadow:0 0 0 1px ${ring};`}"></a>`;
}

/** Fastur fótur allra útsendinga: blár flötur með nafni, heimilisfangi, samfélagsmiðlum og afskráningu */
export type FooterInfo = { name: string; contact: string[]; social: Social; reason: string; unsubUrl: string };

export function renderFooter(f: FooterInfo, font: string, site: string, radius: number): string {
  const links = SOCIAL_LABELS.filter(([k]) => safeUrl(f.social?.[k] ?? '', site));
  const icons = links.length ? `<div style="margin:0 0 16px">${links.map(([k, l]) => socialIcon(k, l, esc(safeUrl(f.social[k]!, site)), site)).join('')}</div>` : '';
  const contact = f.contact.filter(Boolean).map((x) => /@/.test(x) && !/\s/.test(x)
    ? `<a href="mailto:${esc(x)}" style="color:#ffffff;text-decoration:underline">${esc(x)}</a>` : esc(x)).join(' &middot; ');
  return `<tr><td style="background:${FOOTER_BLUE};padding:28px 32px;text-align:center;font-family:${font};color:#ffffff;${radius ? `border-radius:0 0 ${radius}px ${radius}px;` : ''}">
${icons}<div style="font-size:15px;font-weight:bold;line-height:1.4;margin:0 0 4px">${esc(f.name)}</div>
${contact ? `<div style="font-size:13px;line-height:1.6;color:#d6e0f5">${contact}</div>` : ''}
<div style="font-size:12px;line-height:1.6;color:#c7d3ee;margin:16px 0 0">${esc(f.reason)}<br><a href="${esc(f.unsubUrl)}" style="color:#ffffff;text-decoration:underline">Afskrá af póstlista</a></div>
</td></tr>`;
}

/** Allur pósturinn. footer er fastur fótur (samfélagsmiðlar, heimilisfang, afskráning) sem bætist alltaf við. */
export function renderEmail(content: EmailContent, opts: { site: string; subject: string; footer: FooterInfo; editor?: boolean }): string {
  const d = content.design;
  const font = FONTS[d.font]?.[1] ?? FONTS.arial[1];
  const rows = content.blocks.map((b) => renderBlock(b, d, { site: opts.site, editor: opts.editor })).join('\n');
  const pre = content.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(content.preheader)}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>` : '';
  return `<!doctype html><html lang="is"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(opts.subject)}</title>
<style>.txt p{margin:0 0 14px}.txt p:last-child{margin-bottom:0}.txt h2,.txt h3{margin:16px 0 8px}.txt img{max-width:100%;height:auto}.txt a{color:${d.accent}}.txt ul,.txt ol{margin:0 0 14px;padding-left:22px}
@media (max-width:620px){.wrap{padding:0!important}.col{display:block!important;width:100%!important;padding:0 0 12px 0!important}}</style></head>
<body style="margin:0;padding:0;background:${d.bg};font-family:${font};color:${d.text}">${pre}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${d.bg}"><tr><td class="wrap" align="center" style="padding:24px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${d.content};border-radius:${d.radius}px;overflow:hidden">
${rows}
<tr><td style="height:28px;font-size:0;line-height:0">&nbsp;</td></tr>
${renderFooter(opts.footer, font, opts.site, d.radius)}
</table>
</td></tr></table></body></html>`;
}

/** Textaútgáfa (fyrir póstforrit sem sýna ekki HTML) */
export function contentText(content: EmailContent, site: string): string {
  const t = (h: string) => h.replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)').replace(/<\/(p|h[1-6]|li|div)>/gi, '\n\n').replace(/<br\s*\/?>/gi, '\n').replace(/<li>/gi, '• ')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
  const out: string[] = [];
  for (const b of content.blocks) {
    if (b.type === 'header') out.push(b.title);
    else if (b.type === 'heading') out.push(b.text.toUpperCase());
    else if (b.type === 'text' || b.type === 'imageText') out.push(t(b.html));
    else if (b.type === 'button' && safeUrl(b.href, site)) out.push(`${b.text}: ${safeUrl(b.href, site)}`);
    else if (b.type === 'image' && b.alt) out.push(`[${b.alt}]`);
    else if (b.type === 'divider') out.push('—');
    else if (isFeed(b.type)) out.push(...(b.title && b.items.length ? [b.title.toUpperCase()] : []), ...(b.items as NewsItem[]).map((n) => `${n.title}${n.score ? ' ' + n.score : ''}\n${n.excerpt ? n.excerpt + '\n' : ''}${safeUrl(n.href, site)}`));
    else if (b.type === 'social') out.push(SOCIAL_LABELS.filter(([k]) => safeUrl(b.links?.[k], site)).map(([k, l]) => `${l}: ${safeUrl(b.links[k], site)}`).join('\n'));
  }
  return out.filter(Boolean).join('\n\n').replace(/\n{3,}/g, '\n\n');
}
