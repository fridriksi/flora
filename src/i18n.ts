/**
 * Erlendu útgáfur vefsins (/en/… á ensku, /pl/… á pólsku): íslenska síðan er búin til eins og venjulega og
 * textinn í henni þýddur.
 *
 * - Hver textabútur (málsgrein, fyrirsögn, hnappur, valmyndaratriði …) er þýddur einu sinni með Workers AI
 *   og geymdur (translations fyrir ensku, translations_pl fyrir pólsku; lykill: SHA-256 af íslenska textanum).
 * - Pólska fer í tvö skref: þýðing úr íslensku og svo yfirferð sem ber pólskuna saman við íslenskuna, lagar
 *   villur og skilar enskri bakþýðingu, svo hægt sé að athuga merkinguna án þess að kunna pólsku.
 * - Nýtt eða breytt efni fær sjálfkrafa þýðingu. Þegar efni er vistað í vefumsjón er síðan þýdd strax (enska)
 *   eða sett í biðröð sem er unnin á mínútu fresti (pólska, því yfirferðin tekur lengri tíma).
 * - Þýðingum má breyta í vefumsjón; handvirk breyting (edited = 1) er ekki yfirskrifuð.
 * - Innri tenglar fá /en eða /pl fyrir framan svo gesturinn haldist á sama máli.
 */
import type { Env } from './lib';
import { FLAG_IS, LANG_UI, langPath, type Lang } from './views/flags';
export type { Lang } from './views/flags';
export { LANGS, LANG_UI, langPath } from './views/flags';

export const EN_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
/** Pólska: DeepSeek skilaði langbestu pólskunni í samanburði (des. 2026); Llama og gpt-oss gerðu merkingarvillur */
export const PL_MODEL = '@cf/deepseek-ai/deepseek-v4.1-flash-1214';

// ---------- Einfaldur HTML-þáttari (vefurinn býr sjálfur til HTML-ið, svo það er vel myndað) ----------

type Tx = { t: 'tx'; s: string };
type Raw = { t: 'raw'; s: string };
type El = { t: 'el'; tag: string; open: string; children: N[]; closed: boolean };
type Seg = { t: 'seg'; src: string; pre: string; post: string };
type N = Tx | Raw | El | Seg;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'param']);
const RAWTEXT = new Set(['script', 'style', 'textarea']);
/** Línueiningar: texti í þeim er þýddur sem ein heild með umlykjandi texta */
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'data', 'dfn', 'em', 'i', 'img', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr', 'del', 'ins']);
/** Aldrei þýtt */
const SKIP = new Set(['script', 'style', 'svg', 'textarea', 'code', 'pre', 'noscript', 'template', 'math']);
const TAG_RE = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][\w:-]*(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*\s*\/?>/g;

function parse(html: string): El {
  const root: El = { t: 'el', tag: '#root', open: '', children: [], closed: false };
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1];
  let i = 0;
  TAG_RE.lastIndex = 0;
  for (let m = TAG_RE.exec(html); m; m = TAG_RE.exec(html)) {
    if (m.index > i) top().children.push({ t: 'tx', s: html.slice(i, m.index) });
    const tok = m[0];
    i = m.index + tok.length;
    if (tok.startsWith('<!')) { top().children.push({ t: 'raw', s: tok }); continue; }
    const name = /^<\/?([a-zA-Z][\w:-]*)/.exec(tok)![1].toLowerCase();
    if (tok[1] === '/') {
      const at = stack.map((e) => e.tag).lastIndexOf(name);
      if (at > 0) {
        while (stack.length - 1 > at) stack.pop();
        stack.pop()!.closed = true;
      } else top().children.push({ t: 'raw', s: tok });
      continue;
    }
    const el: El = { t: 'el', tag: name, open: tok, children: [], closed: false };
    top().children.push(el);
    if (VOID.has(name) || tok.endsWith('/>')) continue;
    if (RAWTEXT.has(name)) {
      const end = html.toLowerCase().indexOf(`</${name}`, i);
      const stop = end < 0 ? html.length : end;
      if (stop > i) el.children.push({ t: 'raw', s: html.slice(i, stop) });
      const close = end < 0 ? '' : html.slice(end, html.indexOf('>', end) + 1);
      i = stop + close.length;
      el.closed = !!close;
      TAG_RE.lastIndex = i;
      continue;
    }
    stack.push(el);
  }
  if (i < html.length) top().children.push({ t: 'tx', s: html.slice(i) });
  return root;
}

function serialize(n: N, tr: (s: string) => string | undefined): string {
  switch (n.t) {
    case 'tx': case 'raw': return n.s;
    case 'seg': return n.pre + (tr(n.src) ?? n.src) + n.post;
    case 'el': return n.open + n.children.map((c) => serialize(c, tr)).join('') + (n.closed ? `</${n.tag}>` : '');
  }
}

const LETTER = /\p{L}/u;
const attr = (open: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(open)?.[1];
const noTranslate = (el: El) => SKIP.has(el.tag) || /\stranslate\s*=\s*"no"/i.test(el.open) || /\sclass="[^"]*\bnotranslate\b/.test(el.open);
const inlineOnly = (n: N): boolean => n.t === 'tx' || n.t === 'raw' || (n.t === 'el' && INLINE.has(n.tag) && !noTranslate(n) && n.children.every(inlineOnly));
const textOf = (n: N): string => n.t === 'tx' ? n.s : n.t === 'el' ? n.children.map(textOf).join('') : '';

/** Textabútar sem á að þýða: keyrslur af línuefni með bókstöfum, auk þýðanlegra eigindagilda */
function collect(root: El, attrs: El[]): string[] {
  const out: string[] = [];
  const walk = (el: El) => {
    if (el.tag !== '#root') attrs.push(el);
    if (noTranslate(el)) return;
    const kids: N[] = [];
    let run: N[] = [];
    const flush = () => {
      if (!run.length) return;
      if (LETTER.test(run.map(textOf).join(''))) {
        const html = run.map((n) => serialize(n, () => undefined)).join('');
        const src = html.trim();
        const pre = html.slice(0, html.indexOf(src)), post = html.slice(pre.length + src.length);
        kids.push({ t: 'seg', src, pre, post });
        out.push(src);
      } else kids.push(...run);
      run = [];
    };
    for (const ch of el.children) {
      if (inlineOnly(ch)) { run.push(ch); continue; }
      flush();
      kids.push(ch);
      if (ch.t === 'el') walk(ch);
    }
    flush();
    el.children = kids;
  };
  walk(root);
  return out;
}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const TR_ATTRS = ['alt', 'title', 'placeholder', 'aria-label', 'label', 'data-share-title', 'data-empty'];
const META_TR = /^(description|og:title|og:description|og:image:alt|twitter:title|twitter:description)$/;

/** Íslenskur texti í eigindum (alt, title, aria-label …) og lýsingarmerkjum (meta) */
function attrTexts(el: El): string[] {
  if (noTranslate(el) && el.tag !== 'svg') return [];
  const out: string[] = [];
  for (const a of TR_ATTRS) { const v = attr(el.open, a); if (v && LETTER.test(v)) out.push(decode(v)); }
  if (el.tag === 'meta' && META_TR.test(attr(el.open, 'name') ?? attr(el.open, 'property') ?? '')) { const v = attr(el.open, 'content'); if (v && LETTER.test(v)) out.push(decode(v)); }
  if (el.tag === 'input' && /type="(submit|button)"/.test(el.open)) { const v = attr(el.open, 'value'); if (v && LETTER.test(v)) out.push(decode(v)); }
  return out;
}

// ---------- Slóðir ----------

/** Slóðir sem eru eins á öllum málum (skrár, vefumsjón, straumar) */
const SHARED = /^\/(media|css|js|img|vendor|stjorn|en(\/|$)|pl(\/|$)|rss\.xml|dagatal\.ics|sitemap\.xml|robots\.txt|skjal\/|web\/|postur\/|afskra)|\.ics$/;
export const enPath = (p: string) => langPath('en', p);
export function localizeHref(v: string, lang: Lang = 'en'): string {
  if (!v.startsWith('/') || v.startsWith('//')) return v;
  const path = v.split(/[?#]/)[0];
  const pre = LANG_UI[lang].prefix;
  return SHARED.test(path) ? v : (path === '/' ? pre + v.slice(1) : pre + v);
}

type Ctx = { path: string; origin: string; lang: Lang };

function rewriteOpen(el: El, tr: (s: string) => string | undefined, ctx: Ctx): string {
  let o = el.open;
  const L = LANGS_DEF[ctx.lang];
  if (el.tag === 'html') o = o.replace(/\slang="[^"]*"/, ` lang="${ctx.lang}"`);
  // Málhnappar: hnappur þessa máls verður „Íslenska“; hnappar annarra mála vísa þegar á rétta slóð
  const sw = attr(o, 'data-lang-switch');
  if (sw !== undefined) {
    if (sw !== ctx.lang) return o;
    return o.replace(/\shref="[^"]*"/, ` href="${escAttr(ctx.path)}"`).replace(/\shreflang="[^"]*"/, ' hreflang="is"').replace(/\slang="[^"]*"/, ' lang="is"').replace(/\stitle="[^"]*"/, ' title="Íslenska"').replace(/\saria-label="[^"]*"/, ' aria-label="Íslenska"');
  }
  if ((el.tag === 'a' || el.tag === 'form') && !/\shreflang=/.test(o)) {
    o = o.replace(/(\s(?:href|action)=")([^"]*)"/, (_, a, v) => `${a}${escAttr(localizeHref(decode(v), ctx.lang))}"`);
  }
  if (el.tag === 'link' && /rel="canonical"/.test(o)) o = o.replace(/href="[^"]*"/, `href="${escAttr(ctx.origin + langPath(ctx.lang, ctx.path))}"`);
  if (el.tag === 'meta') {
    if (/property="og:url"/.test(o)) o = o.replace(/content="[^"]*"/, `content="${escAttr(ctx.origin + langPath(ctx.lang, ctx.path))}"`);
    if (/property="og:locale"/.test(o)) o = o.replace(/content="[^"]*"/, `content="${L.locale}"`);
  }
  const swap = (name: string) => {
    o = o.replace(new RegExp(`(\\s${name}\\s*=\\s*")([^"]*)"`, 'i'), (m, a, v) => {
      const t = LETTER.test(v) ? tr(decode(v)) : undefined;
      return t ? `${a}${escAttr(t)}"` : m;
    });
  };
  if (!(noTranslate(el) && el.tag !== 'svg')) {
    for (const a of TR_ATTRS) swap(a);
    if (el.tag === 'meta' && META_TR.test(attr(o, 'name') ?? attr(o, 'property') ?? '')) swap('content');
    if (el.tag === 'input' && /type="(submit|button)"/.test(o)) swap('value');
  }
  return o;
}

// ---------- Þýðing með geymslu ----------

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SYSTEM_EN = `You translate text from the website of Íþróttafélagið Hamar, a multi-sport club in Hveragerði, Iceland, from Icelandic into natural British English.
The input is a JSON array of strings. Return ONLY a JSON array with exactly the same number of strings, each the translation of the string at the same position.
The strings contain markers like <g0>…</g0> and <g3/> (formatting): keep every marker exactly once, properly nested, and translate only the text. Keep HTML entities.
Keep unchanged: names of people, teams, leagues, competitions, buildings and places (Hamar, Hveragerði, Frystikistan, Unbrokendeild …), random codes, numbers, scores, times, phone numbers and e-mail addresses.
Glossary: Íþróttafélagið Hamar = Hamar Sports Club; Körfubolti = Basketball; Knattspyrna = Football; Blak = Volleyball; Fimleikar = Gymnastics; Sund = Swimming; Lyftingar = Weightlifting; Badminton = Badminton; Almenningsíþróttir = Recreational sports; Fjölgreinar = Multi-sport; Deildir = Divisions; deild = division; the names of the divisions are just the sport, without any word for division (Körfuknattleiksdeild = Basketball, Knattspyrnudeild = Football, Blakdeild = Volleyball, Fimleikadeild = Gymnastics, Sunddeild = Swimming, Lyftingadeild = Weightlifting, Badmintondeild = Badminton, Almenningsdeild = Recreational sports, Allar deildir = All divisions); never use the word "department"; Aðalstjórn = Executive board; Meistaraflokkur karla/kvenna = Men's/Women's first team; "11. flokkur" = "11th age group"; "1.–4. bekkur" = "grades 1–4"; æfing = practice; æfingatafla = training schedule; æfingagjöld = training fees; frístundastyrkur = leisure grant; Íþróttahúsið / íþróttahúsið = Sports hall (a common noun, not a name: always translate it, e.g. "Íþróttahúsið · Þjálfari: X" = "Sports hall · Coach: X"); Sundlaugin Laugaskarði = Laugaskarð swimming pool; Leikur / mót = Game / tournament; Úrslit = Results; Styrktaraðilar = Sponsors; Innskráning = Log in; Leita = Search; Lesa meira = Read more; kl. 14:00 = 14:00. Dates: "16. desember 2026" = "16 December 2026", "feb" = "Feb".
Keep UI labels short. Never add explanations.`;

const SYSTEM_PL = `You are a professional Icelandic-to-Polish translator for the website of Íþróttafélagið Hamar, a multi-sport club in Hveragerði, Iceland. Many readers are Polish families living in Iceland.
Translate each string from Icelandic into natural, correct Polish (correct cases, gender agreement and diacritics). Understand the Icelandic precisely before translating; do not guess, do not add or leave out anything.
The input is a JSON array of strings. Return ONLY a JSON array with exactly the same number of strings, each the translation of the string at the same position.
The strings contain markers like <g0>…</g0> and <g3/> (formatting): keep every marker exactly once, properly nested, and translate only the text. Keep HTML entities.
Keep unchanged: names of people, teams, leagues, competitions, buildings and places (Hamar, Hveragerði, Hamarsport, Frystikistan, Laugaskarð, Abler, KA …), random codes, numbers, scores, times, prices (kr.), phone numbers and e-mail addresses.
Glossary: Íþróttafélagið Hamar = Klub Sportowy Hamar; Hamar is inflected as a Polish masculine noun (genitive "Hamaru", e.g. "zawodnicy Hamaru", "sekcje Hamaru"); deild = sekcja; Deildir = Sekcje; Allar deildir = Wszystkie sekcje; division names: Körfuknattleiksdeild = Sekcja koszykówki, Knattspyrnudeild = Sekcja piłki nożnej, Blakdeild = Sekcja siatkówki, Fimleikadeild = Sekcja gimnastyki, Sunddeild = Sekcja pływania, Lyftingadeild = Sekcja podnoszenia ciężarów, Badmintondeild = Sekcja badmintona, Almenningsdeild = Sekcja sportu rekreacyjnego; Körfubolti/karfa = koszykówka; Knattspyrna/fótbolti = piłka nożna; Blak = siatkówka; Fimleikar = gimnastyka; Sund = pływanie; Lyftingar = podnoszenie ciężarów; Almenningsíþróttir = sport rekreacyjny; Fjölgreinar = zajęcia wielosportowe; Greinar = Dyscypliny; æfing = trening; æfingatafla = plan treningów; æfingagjöld = opłaty za treningi; námskeið = kurs; Þjálfari = Trener; Skráning = Zapisy; Fréttir = Aktualności; Dagskrá = Harmonogram; Viðburðir = Wydarzenia; Leikir = Mecze; Úrslit = Wyniki; Félagið = Klub; Aðalstjórn = Zarząd główny; Stjórn = Zarząd; Styrktaraðilar = Sponsorzy; Myndir = Zdjęcia; Innskráning = Logowanie; Leita = Szukaj; Lesa meira = Czytaj więcej; Íþróttahúsið = hala sportowa; Sundlaugin Laugaskarði = basen Laugaskarð; búningsklefi = szatnia; skápur = szafka; vatnsleikfimi = aqua aerobik; frístundastyrkur = dofinansowanie zajęć (frístundastyrkur); Meistaraflokkur karla/kvenna = pierwsza drużyna mężczyzn/kobiet; "11. flokkur" = "11. grupa wiekowa"; "1.–4. bekkur" = "klasy 1–4"; stelpur = dziewczęta; strákar = chłopcy; Karlar = Mężczyźni; Konur = Kobiety.
Dates and times: months janúar–desember = stycznia, lutego, marca, kwietnia, maja, czerwca, lipca, sierpnia, września, października, listopada, grudnia ("16. desember 2026" = "16 grudnia 2026"); weekdays mánudagur–sunnudagur = poniedziałek, wtorek, środa, czwartek, piątek, sobota, niedziela; "kl. 13:00" = "o godz. 13:00"; short month names (jan, feb …) = (sty, lut, mar, kwi, maj, cze, lip, sie, wrz, paź, lis, gru).
Address readers politely and neutrally in sentences (impersonal forms or "Pan/Pani"; plural "Państwo" for groups); never use the informal "ty" in sentences. Short buttons and links use the standard imperative as usual on Polish websites ("Szukaj", "Czytaj więcej", "Dodaj do kalendarza", "Zapisz się"). Keep UI labels (buttons, menu items, headings) short. Never add explanations.`;

const REVIEW_PL = `You are a senior Polish editor and Icelandic expert reviewing machine translations for the website of a sports club in Iceland (Íþróttafélagið Hamar). Readers are Polish families living in Iceland.
Input: a JSON array of objects {"is": Icelandic source, "pl": Polish translation}. The strings may contain markers like <g0>…</g0> and <g3/>: the final Polish must contain exactly the same markers as the Icelandic.
For each item, check the Polish against the Icelandic very carefully: meaning (nothing added, missing or changed; numbers, dates, times, prices and names identical), sport names, grammar (cases, gender, agreement), diacritics, natural idiomatic Polish, and polite neutral address (no informal "ty").
Short buttons and links may use the standard imperative as usual on Polish websites ("Szukaj", "Czytaj więcej", "Dodaj do kalendarza"); that is not informal "ty". Hamar is inflected as a Polish masculine noun (genitive "Hamaru").
Glossary: deild = sekcja (Körfuknattleiksdeild = Sekcja koszykówki, Almenningsdeild = Sekcja sportu rekreacyjnego etc.); Dagskrá = Harmonogram; Körfubolti/karfa = koszykówka; Knattspyrna = piłka nożna; Blak = siatkówka; Fimleikar = gimnastyka; Sund = pływanie; Lyftingar = podnoszenie ciężarów; Almenningsíþróttir = sport rekreacyjny; æfing = trening; Þjálfari = trener; Skráning = zapisy; Íþróttahúsið = hala sportowa.
Return ONLY a JSON array with exactly one object per input item, in the same order: {"pl": the final Polish (corrected if needed, otherwise unchanged), "en": a faithful English back-translation of that final Polish, "issue": "" if the original translation was correct, otherwise a short English description of what was wrong}.`;

/** Föst orðanotkun óháð því hvað vélþýðingin velur: deildir heita eftir greininni („Basketball“, ekki
 *  „Basketball department“), orðið „department“ verður „division“ og „Íþróttahúsið“ verður „Sports hall“ */
const SPORTS_EN = 'Recreational sports|Multi-sport|Badminton|Volleyball|Gymnastics|Football|Basketball|Weightlifting|Swimming';
export function polish(t: string): string {
  return t
    .replace(new RegExp(`\\b(${SPORTS_EN}) [Dd]epartments?\\b`, 'g'), '$1')
    .replace(/\bDepartments\b/g, 'Divisions').replace(/\bdepartments\b/g, 'divisions')
    .replace(/\bDepartment\b/g, 'Division').replace(/\bdepartment\b/g, 'division')
    // „Íþróttahúsið“ er ekki sérnafn þótt vélþýðingin haldi því stundum óþýddu
    .replace(/(?<!\p{L})[Íí]þróttahúsið(?!\p{L})/gu, 'Sports hall');
}

/** Gervi-þýðing í prófunum og þróun (TRANSLATE_FAKE=1): „[en] “ fyrir framan fyrsta textabútinn */

type LangDef = { locale: string; table: string; col: string; model: string; system: string; polish: (s: string) => string; review: boolean; batchChars: number; batchItems: number; maxTokens: number };
const LANGS_DEF: Record<Lang, LangDef> = {
  en: { locale: 'en_GB', table: 'translations', col: 'en', model: EN_MODEL, system: SYSTEM_EN, polish, review: false, batchChars: 3000, batchItems: 40, maxTokens: 4096 },
  pl: { locale: 'pl_PL', table: 'translations_pl', col: 'pl', model: PL_MODEL, system: SYSTEM_PL, polish: (s) => s, review: true, batchChars: 2000, batchItems: 25, maxTokens: 8000 },
};

/** Gervi-þýðing í prófunum og þróun (TRANSLATE_FAKE=1): „[en] “ eða „[pl] “ fyrir framan fyrsta textabútinn */
const fake = (s: string, lang: Lang) => s.replace(/(^|>)([^<]*\p{L}[^<]*)/u, (_, a, b) => `${a}[${lang}] ${b}`);

const tagsOf = (s: string) => (s.match(/<\/?g\d+\/?>/g) ?? []).sort().join(' ');

/** HTML-merki → <g0>…</g0> og <g1/> svo vélþýðingin geti ekki breytt tenglum eða eigindum */
function mask(s: string): { text: string; tags: string[] } {
  const tags: string[] = [];
  const stack: { name: string; i: number }[] = [];
  const text = s.replace(/<(\/?)([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g, (m, close, name) => {
    const n = name.toLowerCase();
    if (close) {
      const at = stack.map((x) => x.name).lastIndexOf(n);
      if (at < 0) { tags.push(m); return `<g${tags.length - 1}/>`; }
      const { i } = stack.splice(at)[0];
      return `</g${i}>`;
    }
    tags.push(m);
    const i = tags.length - 1;
    if (VOID.has(n) || m.endsWith('/>')) return `<g${i}/>`;
    stack.push({ name: n, i });
    return `<g${i}>`;
  });
  return { text, tags };
}
function unmask(s: string, tags: string[]): string {
  return s.replace(/<(\/?)g(\d+)(\/?)>/g, (m, close, n) => {
    const t = tags[Number(n)];
    if (!t) return m;
    return close ? `</${/^<([a-zA-Z][\w:-]*)/.exec(t)![1]}>` : t;
  });
}

/** Kallar á líkanið og skilar JSON-fylkinu úr svarinu (eða null) */
async function ask(env: Env, model: string, system: string, input: unknown, maxTokens: number): Promise<unknown[] | null> {
  try {
    const r = await env.AI!.run(model as never, { messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }], max_tokens: maxTokens, temperature: 0.1 } as never) as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
    let v: unknown = r.response ?? r.choices?.[0]?.message?.content;
    if (typeof v === 'string') {
      const s = v.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
      v = JSON.parse(s.slice(s.indexOf('['), s.lastIndexOf(']') + 1));
    }
    return Array.isArray(v) ? v : null;
  } catch (e) {
    console.error('Þýðing mistókst', model, e);
    return null;
  }
}

/** Fyrsta skref: þýðir grímuklædda texta. Svar sem týnir eða ruglar merkjum er reynt aftur eitt og sér. */
async function translateMasked(env: Env, L: LangDef, texts: string[]): Promise<(string | null)[]> {
  const parsed = await ask(env, L.model, L.system, texts, L.maxTokens);
  if (parsed && parsed.length === texts.length) {
    const res = parsed.map((t, i) => (typeof t === 'string' && t.trim() && tagsOf(t) === tagsOf(texts[i]) ? t : null));
    const bad = res.flatMap((t, i) => (t === null ? [i] : []));
    if (bad.length && texts.length > 1) {
      const again = await Promise.all(bad.map((i) => translateMasked(env, L, [texts[i]])));
      bad.forEach((i, k) => { res[i] = again[k][0]; });
    }
    return res;
  }
  // Rangur fjöldi: skipt í tvennt og reynt aftur
  if (texts.length > 1) {
    const h = Math.ceil(texts.length / 2);
    return [...await translateMasked(env, L, texts.slice(0, h)), ...await translateMasked(env, L, texts.slice(h))];
  }
  return [null];
}

type Reviewed = { pl: string; en: string; issue: string };
/** Annað skref (pólska): yfirferð ber þýðinguna saman við íslenskuna, lagar og bakþýðir á ensku */
async function reviewMasked(env: Env, src: string[], tr: string[]): Promise<(Reviewed | null)[]> {
  const parsed = await ask(env, PL_MODEL, REVIEW_PL, src.map((s, i) => ({ is: s, pl: tr[i] })), 8000);
  if (parsed && parsed.length === src.length) {
    return parsed.map((o) => {
      const r = o as Partial<Reviewed> | null;
      return r && typeof r.pl === 'string' && r.pl.trim() ? { pl: r.pl, en: typeof r.en === 'string' ? r.en : '', issue: typeof r.issue === 'string' ? r.issue.trim() : '' } : null;
    });
  }
  if (src.length > 1) {
    const h = Math.ceil(src.length / 2);
    return [...await reviewMasked(env, src.slice(0, h), tr.slice(0, h)), ...await reviewMasked(env, src.slice(h), tr.slice(h))];
  }
  return [null];
}

type Out = { t: string; back?: string; issue?: string };
/** Bakþýðing er aðeins til skoðunar: merkin (<g0> …) eru tekin burt og hún er geymd sem hreinn texti */
const stripMarkers = (s: string) => s.replace(/<\/?g\d+\/?>/g, '').replace(/\s+/g, ' ').trim();
async function machine(env: Env, lang: Lang, items: string[]): Promise<(Out | null)[]> {
  if (env.TRANSLATE_FAKE === '1') return items.map((s) => ({ t: fake(s, lang), back: lang === 'pl' ? '[back] ' + s : undefined, issue: '' }));
  if (!env.AI) return items.map(() => null);
  const L = LANGS_DEF[lang];
  const masked = items.map(mask);
  const first = await translateMasked(env, L, masked.map((m) => m.text));
  if (!L.review) return first.map((t, i) => (t ? { t: unmask(L.polish(t), masked[i].tags) } : null));
  const ok = first.flatMap((t, i) => (t ? [i] : []));
  const rev = ok.length ? await reviewMasked(env, ok.map((i) => masked[i].text), ok.map((i) => first[i]!)) : [];
  const res: (Out | null)[] = items.map(() => null);
  ok.forEach((i, k) => {
    const r = rev[k];
    // Yfirferð sem ruglar merkjum er ekki notuð; þá stendur fyrsta þýðingin og er merkt til skoðunar
    const good = r && tagsOf(r.pl) === tagsOf(masked[i].text) ? r : null;
    res[i] = good
      ? { t: unmask(L.polish(good.pl), masked[i].tags), back: stripMarkers(good.en), issue: good.issue }
      : { t: unmask(L.polish(first[i]!), masked[i].tags), back: '', issue: 'Sjálfvirk yfirferð tókst ekki; þýðingin hefur ekki verið yfirfarin.' };
  });
  return res;
}

/** Ensk bakþýðing eins pólsks texta (eftir handvirka breytingu í vefumsjón) */
export async function backTranslate(env: Env, pl: string): Promise<string> {
  if (env.TRANSLATE_FAKE === '1') return '[back] ' + pl;
  if (!env.AI) return '';
  const m = mask(pl);
  const r = await ask(env, PL_MODEL, 'Translate each Polish string in the JSON array into faithful English. Keep markers like <g0>…</g0> unchanged. Return ONLY a JSON array of the same length.', [m.text], 2000);
  return typeof r?.[0] === 'string' ? stripMarkers(r[0]) : '';
}

export type Budget = { ms: number; waitUntil: (p: Promise<unknown>) => void };
/** Íslenskur texti → þýddur: úr geymslu, annars vélþýtt og geymt.
 *  budget: hámarkstími sem gestur bíður. Enska: ef þýðingin tekur lengri tíma birtist síðan með því sem til er og
 *  þýðingunni er lokið í bakgrunni. Pólska (með yfirferð) er aldrei vélþýdd meðan gestur bíður; síðan fer í biðröð.
 *  missing: fjöldi texta sem vantar enn þýðingu í svarinu. */
export async function translateAll(env: Env, lang: Lang, texts: string[], allowMachine = true, budget?: Budget): Promise<{ map: Map<string, string>; missing: number }> {
  const L = LANGS_DEF[lang];
  const uniq = [...new Set(texts)];
  const hashes = await Promise.all(uniq.map(sha));
  const byHash = new Map(uniq.map((t, i) => [hashes[i], t]));
  const map = new Map<string, string>();
  for (let i = 0; i < hashes.length; i += 90) {
    const part = hashes.slice(i, i + 90);
    const rows = await env.DB.prepare(`SELECT h, ${L.col} AS t FROM ${L.table} WHERE h IN (${part.map(() => '?').join(',')})`).bind(...part).all<{ h: string; t: string }>();
    for (const r of rows.results) map.set(byHash.get(r.h)!, r.t);
  }
  const missing = uniq.filter((t) => !map.has(t));
  if (!missing.length || !allowMachine) return { map, missing: missing.length };
  if (L.review && budget && env.TRANSLATE_FAKE !== '1') return { map, missing: missing.length };
  // Lotur: takmarkaður fjöldi stafa og búta í hverri, fjórar í einu
  const batches: string[][] = [];
  let cur: string[] = [], len = 0;
  for (const t of missing) {
    if (cur.length && (len + t.length > L.batchChars || cur.length >= L.batchItems)) { batches.push(cur); cur = []; len = 0; }
    cur.push(t); len += t.length;
  }
  if (cur.length) batches.push(cur);
  const job = (async () => {
    const fresh: [string, Out][] = [];
    for (let i = 0; i < batches.length; i += 4) {
      const res = await Promise.all(batches.slice(i, i + 4).map((b) => machine(env, lang, b)));
      batches.slice(i, i + 4).forEach((b, bi) => b.forEach((t, ti) => { const o = res[bi][ti]; if (o) fresh.push([t, o]); }));
    }
    if (fresh.length) {
      const stmts = await Promise.all(fresh.map(async ([src, o]) => lang === 'pl'
        ? env.DB.prepare('INSERT OR IGNORE INTO translations_pl (h, src, pl, back, issue) VALUES (?, ?, ?, ?, ?)').bind(await sha(src), src, o.t, o.back ?? '', o.issue ?? '')
        : env.DB.prepare(`INSERT OR IGNORE INTO ${L.table} (h, src, ${L.col}) VALUES (?, ?, ?)`).bind(await sha(src), src, o.t)));
      for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    }
    return fresh;
  })();
  let fresh: [string, Out][] | null;
  if (budget) {
    fresh = await Promise.race([job, new Promise<null>((r) => setTimeout(() => r(null), budget.ms))]);
    if (!fresh) budget.waitUntil(job.catch((e) => console.error('Þýðing í bakgrunni mistókst', e)));
  } else fresh = await job;
  for (const [src, o] of fresh ?? []) map.set(src, o.t);
  return { map, missing: uniq.filter((t) => !map.has(t)).length };
}

/** Málhnappurinn á þýddu síðunni: íslenski fáninn og „Íslenska“ */
function toIcelandic(el: El) {
  el.children = el.children.map((ch): N => {
    if (ch.t === 'tx') return LETTER.test(ch.s) ? { t: 'tx', s: 'Íslenska' } : ch;
    if (ch.t === 'el' && ch.tag === 'svg') return { t: 'raw', s: FLAG_IS };
    if (ch.t === 'el') toIcelandic(ch);
    return ch;
  });
}

/** Íslensk HTML-síða → þýdd. path er íslenska slóðin (án /en eða /pl). Ef þýðingu vantar enn á gestasíðu
 *  (budget) fer síðan í biðröð og þýðist á næstu mínútum. */
export async function translatePage(env: Env, lang: Lang, html: string, ctx: { path: string; origin: string; cachedOnly?: boolean }, budget?: Budget): Promise<string> {
  const root = parse(html);
  const els: El[] = [];
  const segs = collect(root, els);
  const attrs = els.flatMap(attrTexts);
  // Síður með texta úr fyrirspurn gests (t.d. leit) nota aðeins vistaðar þýðingar: gestir mega ekki geta
  // keyrt gervigreindarþýðingar eða fyllt þýðingatöfluna með eigin texta
  const { map, missing } = await translateAll(env, lang, [...segs, ...attrs], !ctx.cachedOnly, ctx.cachedOnly ? undefined : budget);
  if (missing && budget && !ctx.cachedOnly) budget.waitUntil(enqueue(env, lang, ctx.path));
  const tr = (s: string) => map.get(s);
  const c: Ctx = { ...ctx, lang };
  const fix = (n: N) => {
    if (n.t !== 'el') return;
    n.open = rewriteOpen(n, tr, c);
    const sw = attr(n.open, 'data-lang-switch');
    if (sw !== undefined) { if (/\shreflang="is"/.test(n.open)) toIcelandic(n); return; }
    n.children.forEach(fix);
  };
  fix(root);
  // Tenglar innan textabúta (þýddra eða ekki) fá líka /en eða /pl
  const links = (s: string) => s.replace(/(<a\b[^>]*\shref=")([^"]*)"/g, (_, a, v) => `${a}${escAttr(localizeHref(decode(v), lang))}"`);
  return serialize(root, (s) => { const t = map.get(s); return links(t === undefined ? s : safeSegment(s, t)); });
}

/** Þýðing (frá líkani eða handvirk) má aðeins innihalda sömu HTML-merki og frumtextinn. Öll önnur merki
 *  (t.d. <script> eða <img onerror=…>) eru birt sem texti, svo ekkert nýtt getur keyrt á /en eða /pl. */
export function safeSegment(src: string, out: string): string {
  const allowed = new Set(src.match(/<[^<>]*>/g) ?? []);
  const names = new Set([...allowed].map((t) => /^<([a-zA-Z][\w:-]*)/.exec(t)?.[1]?.toLowerCase()).filter(Boolean));
  return out.replace(/<[^<>]*>?/g, (t) => {
    if (allowed.has(t)) return t;
    const close = /^<\/([a-zA-Z][\w:-]*)\s*>$/.exec(t);
    if (close && names.has(close[1].toLowerCase())) return t;
    return t.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  });
}

// ---------- Sækja þýdda síðu innan Workers (vistun í vefumsjón, „Þýða allan vefinn“, biðröð) ----------

type Handler = (req: Request, env: Env, ctx: ExecutionContext) => Promise<Response> | Response;
let handler: Handler | null = null;
/** Forþýðing innan Workers: leyniorð sem aðeins þetta eintak þekkir, svo hún virki líka meðan slökkt er */
let WARM = '';
const warmKey = () => (WARM ||= crypto.randomUUID());
export const isWarm = (req: Request) => !!WARM && req.headers.get('x-hamar-warm') === WARM;
export const setEnglishHandler = (h: Handler) => { handler = h; };

/** Allar opinberar slóðir vefsins (úr vefkortinu) */
export async function sitePaths(env: Env, ctx: ExecutionContext): Promise<string[]> {
  if (!handler) return [];
  const xml = await (await handler(new Request(env.SITE_URL.replace(/\/$/, '') + '/sitemap.xml'), env, ctx)).text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => { const u = new URL(decode(m[1])); return decodeURIComponent(u.pathname); });
}

/** Sækir þýddu útgáfu síðunnar svo textinn hennar sé þýddur og geymdur. Skilar fjölda nýrra þýðinga. */
export async function warmLang(env: Env, ctx: ExecutionContext, lang: Lang, path: string): Promise<number> {
  if (!handler || !path.startsWith('/')) return 0;
  const count = async () => (await env.DB.prepare(`SELECT count(*) AS n FROM ${LANGS_DEF[lang].table}`).first<{ n: number }>())?.n ?? 0;
  const before = await count();
  try { await handler(new Request(env.SITE_URL.replace(/\/$/, '') + langPath(lang, path), { headers: { 'x-hamar-warm': warmKey() } }), env, ctx); } catch (e) { console.error('warmLang', lang, path, e); }
  return (await count()) - before;
}
export const warmEnglish = (env: Env, ctx: ExecutionContext, path: string) => warmLang(env, ctx, 'en', path);

/** Setur síðu í biðröð þýðinga */
export async function enqueue(env: Env, lang: Lang, path: string): Promise<void> {
  if (path !== '*' && (!path.startsWith('/') || path.startsWith('//'))) return;
  try { await env.DB.prepare('INSERT INTO translate_queue (lang, path) VALUES (?, ?) ON CONFLICT DO NOTHING').bind(lang, path).run(); } catch (e) { console.error('enqueue', e); }
}

/** Á mínútu fresti: þýðir síður úr biðröðinni, eina í einu, í allt að 10 mínútur (tímasett verk mega taka 15) */
export async function processTranslateQueue(env: Env, ctx: ExecutionContext): Promise<void> {
  if (!handler) return;
  const until = Date.now() + 10 * 60_000;
  while (Date.now() < until) {
    const row = await env.DB.prepare(`UPDATE translate_queue SET claimed_at = datetime('now'), tries = tries + 1
      WHERE rowid = (SELECT rowid FROM translate_queue WHERE claimed_at IS NULL OR claimed_at < datetime('now', '-20 minutes') ORDER BY added_at, rowid LIMIT 1)
      RETURNING lang, path, tries`).first<{ lang: Lang; path: string; tries: number }>();
    if (!row) return;
    // „*“: allur vefurinn (allar síður vefkortsins settar í biðröð)
    if (row.path === '*') { for (const p of await sitePaths(env, ctx)) await enqueue(env, row.lang, p); }
    else if (row.tries <= 3 && row.lang in LANGS_DEF) await warmLang(env, ctx, row.lang, row.path);
    await env.DB.prepare('DELETE FROM translate_queue WHERE lang = ? AND path = ?').bind(row.lang, row.path).run();
  }
}

/** Fjöldi síðna sem bíða þýðingar */
export async function queueSize(env: Env, lang: Lang): Promise<number> {
  return (await env.DB.prepare('SELECT count(*) AS n FROM translate_queue WHERE lang = ?').bind(lang).first<{ n: number }>())?.n ?? 0;
}
