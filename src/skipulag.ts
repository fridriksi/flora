// Skipulag æfinga: aldur, árekstrareglur og sjálfvirk röðun (hliðarverkefni, aðeins master sér það)
//
// Þessi eining keyrir bæði á þjóninum og í vafranum (draga og sleppa í vikutöflunni, sjálfvirk röðun),
// svo hún má ekki nota neitt sem er bara til í Workers.
//
// Aldur er í árum („aldur á árinu“, eins og árgangar í íþróttum): 1. bekkur = 6 ára, 5. bekkur = 10 ára,
// leikskóli = 2–5 ára, fullorðnir = 18 ára og eldri. Óþekktur aldur er null og þá er aldursreglan ekki prófuð.
// Reglurnar eru listi af föllum (RULES); nýjum þáttum er bætt við með því að bæta falli í listann.

export const ADULT_AGE = 18;
export const MAX_AGE = 99;

export function ageLabel(from: number | null, to: number | null): string {
  if (from == null || to == null) return 'Aldur óþekktur';
  if (from >= ADULT_AGE && to >= MAX_AGE) return 'Fullorðnir';
  if (to >= MAX_AGE) return `${from} ára og eldri`;
  if (from === to) return `${from} ára`;
  return `${from}–${to} ára`;
}
/** Bekkur sem samsvarar aldri á árinu (6 ára = 1. bekkur); til upplýsinga í viðmóti. */
export function gradeHint(from: number | null, to: number | null): string {
  if (from == null || to == null || from >= ADULT_AGE) return '';
  const g = (a: number) => a - 5;
  const lo = g(from), hi = g(Math.min(to, 15));
  if (hi < 1) return 'leikskóli';
  if (lo < 1) return `leikskóli – ${hi}. bekkur`;
  if (hi > 10) return lo > 10 ? 'framhaldsskóli' : `${lo}. bekkur – framhaldsskóli`;
  return lo === hi ? `${lo}. bekkur` : `${lo}.–${hi}. bekkur`;
}

// KSÍ: 8. fl = leikskóli, 7. fl = 1.–2. bekkur (6–7 ára) … 3. fl = 9.–10. bekkur (14–15 ára), 2. fl = framhaldsskóli
function ksiFlokkur(f: number): [number, number] | null {
  if (f === 8) return [4, 5];
  if (f >= 3 && f <= 7) return [20 - 2 * f, 21 - 2 * f];
  if (f === 2) return [16, 18];
  return null;
}

/** Þáttar aldurstexta („5.–7. bekkur“, „13 ára“, „5–7 ára“, „Leikskóli“, „Fullorðnir“) og, ef hann segir ekkert, heiti hópsins. Skilar aldri í árum. */
export function parseAges(age: string, group = '', sport = ''): [number, number] | null {
  const a = age.toLowerCase().replace(/\s+/g, ' ').trim();
  const g = group.toLowerCase();
  const dash = '\\s*[–—-]\\s*';
  let m: RegExpMatchArray | null;
  if ((m = a.match(new RegExp(`(\\d{1,2})\\.?${dash}(\\d{1,2})\\.? ?bekk`)))) return range(+m[1] + 5, +m[2] + 5);
  if ((m = a.match(/(\d{1,2})\.? ?bekk\w* og eldri/))) return range(+m[1] + 5, MAX_AGE);
  if ((m = a.match(/(\d{1,2})\.? ?bekk/))) return range(+m[1] + 5, +m[1] + 5);
  if ((m = a.match(new RegExp(`(\\d{1,2})${dash}(\\d{1,2}) ?ára`)))) return range(+m[1], +m[2]);
  if ((m = a.match(/(\d{1,2}) ?ára og eldri/))) return range(+m[1], MAX_AGE);
  if ((m = a.match(/(\d{1,2}) ?ára/))) return range(+m[1], +m[1]);
  if (/leiksk|krílí|kríli/.test(a)) return [2, 5];
  if (/fullorð|meistarafl|mfl|eldri borgar|60\+/.test(a)) return [ADULT_AGE, MAX_AGE];
  if (/framhaldssk/.test(a)) return [16, 18];
  if (a) return null; // texti sem við skiljum ekki: giskum ekki
  // Ekkert í aldursreit: reynum heiti hópsins
  if (/meistarafl|mfl|hamar b|\bb[- ]lið|blak b\b/.test(g)) return [ADULT_AGE, MAX_AGE];
  if (/krílakarfa|kríli|leiksk/.test(g)) return [2, 5];
  if ((m = g.match(/(\d)\.? ?fl/)) && sport === 'knattspyrna') return ksiFlokkur(+m[1]);
  return null;
}
/**
 * Finnur aldur í leitarorðum („10 ára“, „8–10 ára“, „4. bekkur“, „3.–4. bekk“, „f. 2016“ eða „2016“).
 * Skilar aldursbili í árum og leitarorðunum sem eftir standa.
 */
export function ageQuery(term: string, year = new Date().getFullYear()): { ages: [number, number] | null; rest: string } {
  const dash = '\\s*[–—-]\\s*';
  const patterns: [RegExp, (m: RegExpMatchArray) => [number, number] | null][] = [
    [new RegExp(`(\\d{1,2})${dash}(\\d{1,2})\\s*ára\\b`, 'i'), (m) => range(+m[1], +m[2])],
    [/(\d{1,2})\s*ára\b/i, (m) => range(+m[1], +m[1])],
    [new RegExp(`(\\d{1,2})\\.?${dash}(\\d{1,2})\\.?\\s*bekk\\w*`, 'i'), (m) => range(+m[1] + 5, +m[2] + 5)],
    [/(\d{1,2})\.?\s*bekk\w*/i, (m) => range(+m[1] + 5, +m[1] + 5)],
    [/(?:\bf(?:ædd\w*)?\.?\s*)?\b((?:19|20)\d{2})\b/i, (m) => range(year - +m[1], year - +m[1])],
  ];
  for (const [re, toAges] of patterns) {
    const m = term.match(re);
    if (m) return { ages: toAges(m), rest: term.replace(m[0], ' ').replace(/\s+/g, ' ').trim() };
  }
  return { ages: null, rest: term };
}

/** Aldursbil æfingar: fyrst úr aldursreit, svo úr heiti hópsins. */
export function practiceAges(age: string, group: string, sport: string): [number, number] | null {
  return parseAges(age, group, sport) ?? (age ? parseAges(group, '', sport) ?? parseAges('', group, sport) : null);
}

function range(a: number, b: number): [number, number] | null {
  if (!(a >= 0 && b >= 0)) return null;
  return [Math.min(a, b), Math.min(Math.max(a, b), MAX_AGE)];
}

/** Æfingastaður sem flokkur fyrir lit (tákn --place-* í stadlar.css): gervigras, íþróttahús, Hamarsport, sund eða annað */
export const placeClass = (loc: string) => /gervigras|hamarshöll/i.test(loc) ? 'place-grass' : /íþróttahús|skólamörk/i.test(loc) ? 'place-hall' : /hamarsport/i.test(loc) ? 'place-gym'
  : /sund|laugaskarð/i.test(loc) ? 'place-swim' : loc ? 'place-other' : '';

/** Röð staða frá vinstri þegar æfingar skarast: gervigras, íþróttahús, sund, Hamarsport, annað */
export const placeRank = (loc: string) => ['place-grass', 'place-hall', 'place-swim', 'place-gym', 'place-other'].indexOf(placeClass(loc)) + 1 || 9;

export const GENDER: Record<string, string> = { '': 'Bæði kyn', kk: 'strákar', kvk: 'stelpur' };
export const DAYS = ['', 'Mánudagur', 'Þriðjudagur', 'Miðvikudagur', 'Fimmtudagur', 'Föstudagur', 'Laugardagur', 'Sunnudagur'];
export const DAYS_SHORT = ['', 'Mán', 'Þri', 'Mið', 'Fim', 'Fös', 'Lau', 'Sun'];

export type PlanItem = {
  id: number; plan_id: number; club_id: number; club?: string; group_id: number | null; group_name: string; age: string;
  age_from: number | null; age_to: number | null; gender: string; day: number;
  start_time: string; end_time: string; location: string; coach: string; note: string;
};
/** Þörf: hópur sem á að fá ákveðinn fjölda æfinga á viku. Röðunin býr til æfingar (PlanItem) úr henni. */
export type PlanGroup = {
  id: number; plan_id: number; club_id: number; club?: string; group_name: string;
  age_from: number | null; age_to: number | null; gender: string; location: string;
  sessions: number; duration: number; coaches: string; earliest: string; latest: string; note: string;
  /** Æskilegur tími (t.d. 16:00–17:00): röðunin reynir hann fyrst. Tómt = enginn. */
  pref_from?: string; pref_to?: string;
  /** Hve mikið af staðnum hópurinn þarf: 0 (sjálfgefið) = allan staðinn, 2 = hálfan, 3 = þriðjung, 4 = fjórðung. */
  space?: number;
  /** Æfingadagar: 0 = eins og deildin, 1 = aðeins virka daga, 2 = helgar ef þarf. */
  days?: number;
};
/** level 'hint' = ábending (ekki villa): æfingin verður ekki rauð */
export type Conflict = { rule: string; label: string; ids: number[]; message: string; level?: 'hint' };
/** Lykill athugasemdar til að hundsa hana; breytist ef einhver æfinganna er færð, og þá kemur hún aftur */
export function conflictKey(c: Conflict, items: PlanItem[]): string {
  const at = (id: number) => { const i = items.find((x) => x.id === id); return i ? `${id}@${i.day}${i.start_time}-${i.end_time}` : String(id); };
  return `${c.rule}:${[...c.ids].sort((a, b) => a - b).map(at).join(',')}`;
}

export const toMin = (t: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec((t || '').trim()); return m ? +m[1] * 60 + +m[2] : NaN; };
export const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Lokatími í mínútum; vanti hann reiknum við með klukkustund. */
export const endMin = (i: PlanItem) => (Number.isFinite(toMin(i.end_time)) && toMin(i.end_time) > toMin(i.start_time) ? toMin(i.end_time) : toMin(i.start_time) + 60);
export const overlaps = (a: PlanItem, b: PlanItem) => a.day === b.day && toMin(a.start_time) < endMin(b) && toMin(b.start_time) < endMin(a);
export const coachList = (s: string) => (s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const genderOk = (a: string, b: string) => !a || !b || a === b;
const norm = (s: string) => s.trim().toLowerCase();
const who = (i: PlanItem) => `${i.club ? i.club + ': ' : ''}${i.group_name}`;
const when = (i: PlanItem) => `${DAYS[i.day]} kl. ${i.start_time}–${i.end_time || '?'}`;

/**
 * Tímabil eftir aldri (virka daga): yngri flokkar æfa fyrr eftir skóla, eldri flokkar seinni partinn og á kvöldin.
 * Hópur fellur í fyrsta tímabilið þar sem yngsti aldur hópsins er ≤ upTo.
 */
export type AgeBand = { upTo: number; from: string; until: string };
/** Yngri flokkar strax eftir skóla, unglingar þar á eftir, meistaraflokkar og eldri seinni partinn. */
export const DEFAULT_BANDS: AgeBand[] = [
  { upTo: 12, from: '13:30', until: '16:30' },
  { upTo: 17, from: '16:00', until: '19:30' },
  { upTo: MAX_AGE, from: '18:30', until: '22:00' },
];
/** Heiti tímabils: Yngri flokkar, Unglingar, Meistaraflokkar og eldri (annars aldursbilið). */
export function bandName(bands: AgeBand[], i: number): string {
  const sorted = [...bands].sort((x, y) => x.upTo - y.upTo);
  const lo = i === 0 ? 0 : sorted[i - 1].upTo + 1, hi = sorted[i].upTo;
  if (i === 0 && hi <= 13) return 'Yngri flokkar';
  if (hi >= MAX_AGE && lo >= 16) return 'Meistaraflokkar og eldri';
  if (lo >= 10 && hi <= 19) return 'Unglingar';
  return bandLabel(bands, i);
}
/** Tímabil hóps eða æfingar á tilteknum degi (aðeins virka daga), sem [frá, til] í mínútum. */
export function bandFor(bands: AgeBand[], ageFrom: number | null, day: number): [number, number] | null {
  if (ageFrom == null || day >= 6 || !bands.length) return null;
  const b = [...bands].sort((x, y) => x.upTo - y.upTo).find((x) => ageFrom <= x.upTo);
  return b && Number.isFinite(toMin(b.from)) && Number.isFinite(toMin(b.until)) ? [toMin(b.from), toMin(b.until)] : null;
}
export function bandLabel(bands: AgeBand[], i: number): string {
  const sorted = [...bands].sort((x, y) => x.upTo - y.upTo);
  const lo = i === 0 ? null : sorted[i - 1].upTo + 1, hi = sorted[i].upTo;
  return lo == null ? `${hi} ára og yngri` : hi >= MAX_AGE ? `${lo} ára og eldri` : `${lo}–${hi} ára`;
}

/** coachHours: hvenær þjálfari getur þjálfað virka daga, [frá, til] í mínútum, eftir nafni í lágstöfum. */
export type Ctx = { capacity: (location: string) => number; bands?: AgeBand[]; coachHours?: Record<string, [number, number]>;
  /** Hve mikið af staðnum hópur þarf (hópur → 2, 3 eða 4 = hálfan, þriðjung, fjórðung); vantar = allan staðinn */
  space?: Record<number, number>;
  /** Hópar sem æfa aðeins virka daga (mán.–fös.) */
  weekdaysOnly?: Record<number, boolean> };
/** Æfingadagar deildar (0, 1) og hóps (0 = eins og deildin, 1, 2) */
export const CLUB_DAYS: Record<number, string> = { 0: 'Helst virka daga', 1: 'Aðeins virka daga' };
export const GROUP_DAYS: Record<number, string> = { 0: 'Eins og deildin', 1: 'Aðeins virka daga', 2: 'Helst virka daga' };
/** Hópar sem eiga aðeins að æfa virka daga, eftir stillingu hóps og deildar. */
export function weekdaysOnlyOf(groups: { id: number; club_id: number; days?: number }[], clubDays: Map<number, number>): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (const g of groups) if (g.days === 1 || ((g.days ?? 0) === 0 && clubDays.get(g.club_id) === 1)) out[g.id] = true;
  return out;
}
/** Nýir hópar fjölgreina æfa sjálfgefið aðeins virka daga. */
export const defaultDays = (name: string) => (/^\s*fjölgrein/i.test(name) ? 1 : 0);
export const SPACE: Record<number, string> = { 1: 'Allan staðinn', 2: 'Hálfan', 3: 'Þriðjung', 4: 'Fjórðung' };
/** Val í Deildir og hópar: hópurinn má deila staðnum */
export const SPACE_MAY: Record<number, string> = { 2: 'Má vera hálfur', 3: 'Má vera þriðjungur', 4: 'Má vera fjórðungur' };
export const SPLIT: Record<number, string> = { 1: 'Ekki skipt', 2: 'Í tvennt', 3: 'Í þrennt', 4: 'Í fjóra hluta' };
export const SPACE_SHORT: Record<number, string> = { 2: '½', 3: '⅓', 4: '¼' };
/** Hluti af stað sem æfing tekur (1 = allur staðurinn). Sjálfgefið allur staðurinn; hluti aðeins ef hann er valinn fyrir hópinn. */
export const share = (i: { group_id: number | null; location: string }, ctx: Ctx) => {
  const n = i.group_id != null ? ctx.space?.[i.group_id] ?? 0 : 0;
  return n >= 2 && n <= 4 ? 1 / n : 1;
};
/** Samanlagt pláss æfinga samtímis; smá vikmörk svo þrír þriðjungar teljist heill staður. */
const load = (at: PlanItem[], ctx: Ctx) => at.reduce((n, y) => n + share(y, ctx), 0) - 1e-9;

/** Tími sem allir þjálfarar æfingar eða hóps eru lausir virka daga (sniðmengi), eða null ef engin takmörk. */
export function coachWindow(coaches: string, hours: Record<string, [number, number]> | undefined): [number, number] | null {
  if (!hours) return null;
  let w: [number, number] | null = null;
  for (const name of coachList(coaches)) {
    const h = hours[norm(name)];
    if (!h) continue;
    w = w ? [Math.max(w[0], h[0]), Math.min(w[1], h[1])] : [h[0], h[1]];
  }
  return w;
}
type Rule = { key: string; label: string; help: string; check: (items: PlanItem[], ctx: Ctx) => Conflict[] };

function pairs(items: PlanItem[], test: (a: PlanItem, b: PlanItem) => string | null, key: string, label: string): Conflict[] {
  const out: Conflict[] = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i], b = items[j];
    if (!overlaps(a, b)) continue;
    const msg = test(a, b);
    if (msg) out.push({ rule: key, label, ids: [a.id, b.id], message: msg });
  }
  return out;
}

export const RULES: Rule[] = [
  {
    key: 'aldur', label: 'Aldursflokkar skarast',
    help: 'Tvær æfingar á sama tíma fyrir sama aldur og kyn (t.d. körfubolti og badminton fyrir 13 ára stelpur). Á ekki við um fullorðna.',
    check: (items) => pairs(items, (a, b) => {
      if (a.age_from == null || a.age_to == null || b.age_from == null || b.age_to == null) return null;
      if (!genderOk(a.gender, b.gender)) return null;
      if (a.group_id != null && a.group_id === b.group_id) return null; // sami hópur: sést sem „tvöföld æfing“ ef þarf
      const lo = Math.max(a.age_from, b.age_from), hi = Math.min(a.age_to, b.age_to);
      if (lo > hi || lo >= ADULT_AGE) return null;
      const g = a.gender || b.gender;
      return `${DAYS[a.day]} kl. ${a.start_time > b.start_time ? a.start_time : b.start_time}: ${who(a)} og ${who(b)} æfa á sama tíma – sami aldur (${ageLabel(lo, Math.min(hi, ADULT_AGE - 1))}${g ? ', ' + GENDER[g] : ''}).`;
    }, 'aldur', 'Aldursflokkar skarast'),
  },
  {
    key: 'thjalfari', label: 'Þjálfari á tveimur æfingum',
    help: 'Sami þjálfari skráður á tvær æfingar sem skarast.',
    check: (items) => pairs(items, (a, b) => {
      const bs = new Set(coachList(b.coach).map(norm));
      const both = coachList(a.coach).filter((x) => bs.has(norm(x)));
      return both.length ? `${when(a)}: ${both.join(' og ')} ${both.length > 1 ? 'eru skráðir' : 'er skráður'} þjálfari bæði hjá ${who(a)} og ${who(b)}.` : null;
    }, 'thjalfari', 'Þjálfari á tveimur æfingum'),
  },
  {
    key: 'timabil', label: 'Utan tíma aldursflokks',
    help: 'Æfing virka daga utan þess tíma sem er stilltur fyrir aldur hópsins (t.d. yngri flokkar eftir skóla, eldri flokkar á kvöldin).',
    check: (items, ctx) => items.flatMap((i) => {
      const b = bandFor(ctx.bands ?? [], i.age_from, i.day);
      if (!b || (toMin(i.start_time) >= b[0] && endMin(i) <= b[1])) return [];
      return [{ rule: 'timabil', label: 'Utan tíma aldursflokks', ids: [i.id], message: `${when(i)}: ${who(i)} (${ageLabel(i.age_from, i.age_to)}) á að æfa milli kl. ${toTime(b[0])} og ${toTime(b[1])} virka daga.` }];
    }),
  },
  {
    key: 'thjalfari_laus', label: 'Þjálfari ekki laus',
    help: 'Æfing virka daga utan þess tíma sem þjálfari getur þjálfað (t.d. í annarri vinnu til kl. 15). Tíminn er skráður í skrefinu Þjálfarar.',
    check: (items, ctx) => items.flatMap((i) => {
      if (i.day >= 6 || !ctx.coachHours) return [];
      const bad = coachList(i.coach).filter((n) => {
        const h = ctx.coachHours![norm(n)];
        return h && (toMin(i.start_time) < h[0] || endMin(i) > h[1]);
      });
      if (!bad.length) return [];
      const h = ctx.coachHours![norm(bad[0])];
      return [{ rule: 'thjalfari_laus', label: 'Þjálfari ekki laus', ids: [i.id], message: `${when(i)}: ${bad.join(' og ')} ${bad.length > 1 ? 'geta' : 'getur'} þjálfað virka daga kl. ${toTime(h[0])}–${toTime(h[1])} (${who(i)}).` }];
    }),
  },
  {
    key: 'helgi', label: 'Æfing um helgi',
    help: 'Hópur sem á aðeins að æfa virka daga (t.d. fjölgreinar) er með æfingu á laugardegi eða sunnudegi. Æfingadagar eru stilltir í skrefinu Æfingatímar.',
    check: (items, ctx) => items.flatMap((i) => (i.day >= 6 && i.group_id != null && ctx.weekdaysOnly?.[i.group_id]
      ? [{ rule: 'helgi', label: 'Æfing um helgi', ids: [i.id], message: `${when(i)}: ${who(i)} á aðeins að æfa virka daga.` }] : [])),
  },
  {
    key: 'stadur', label: 'Staður yfirbókaður',
    help: 'Fleiri æfingar samtímis á sama stað en plássið leyfir. Hópur tekur allan staðinn nema valið sé „Má vera hálfur“ (eða minni hluti) í Deildir og hópar; þá kemur ábending en ekki villa. Í hve marga hluta má skipta stað er stillt í Aðstöðu.',
    check: (items, ctx) => {
      const out: Conflict[] = [];
      const seen = new Set<string>();
      for (const x of items) {
        if (!norm(x.location)) continue;
        const same = items.filter((y) => norm(y.location) === norm(x.location) && overlaps(x, y));
        if (load(same, ctx) <= 1) continue;
        // Mesti fjöldi samtímis innan tíma x: athugum upphaf hverrar æfingar sem skarast
        for (const t of same.map((y) => Math.max(toMin(y.start_time), toMin(x.start_time)))) {
          const at = same.filter((y) => toMin(y.start_time) <= t && t < endMin(y));
          if (load(at, ctx) > 1) {
            const ids = at.map((y) => y.id).sort((p, q) => p - q);
            const k = ids.join(',');
            if (!seen.has(k)) {
              seen.add(k);
              out.push({ rule: 'stadur', label: 'Staður yfirbókaður', ids, message: `${DAYS[x.day]} kl. ${toTime(t)}: ${at.length} æfingar samtímis í ${x.location}: ${at.map(who).join(', ')}. Ef hóparnir mega vera á hluta af staðnum (t.d. hálfur salur) er það valið í Deildir og hópar.` });
            }
          }
        }
      }
      // Ef {1,2,3} er yfirbókað þarf ekki líka {1,2}
      return out.filter((c) => !out.some((d) => d !== c && d.ids.length > c.ids.length && c.ids.every((id) => d.ids.includes(id))));
    },
  },
];

export function findConflicts(items: PlanItem[], ctx: Ctx): Conflict[] {
  return RULES.flatMap((r) => r.check(items, ctx));
}
/** Ábendingar (ekki villur): hópar sem mega vera á hluta af stað deila honum á sama tíma */
export function findHints(items: PlanItem[], ctx: Ctx): Conflict[] {
  const out: Conflict[] = [];
  const seen = new Set<string>();
  for (const x of items) {
    if (!norm(x.location) || share(x, ctx) >= 1) continue;
    const same = items.filter((y) => norm(y.location) === norm(x.location) && overlaps(x, y));
    for (const t of same.map((y) => Math.max(toMin(y.start_time), toMin(x.start_time)))) {
      const at = same.filter((y) => toMin(y.start_time) <= t && t < endMin(y));
      if (at.length < 2 || load(at, ctx) > 1) continue; // yfirbókað er villa, ekki ábending
      const ids = at.map((y) => y.id).sort((p, q) => p - q), k = ids.join(',');
      if (seen.has(k)) continue;
      seen.add(k);
      const part = (y: PlanItem) => { const n = Math.round(1 / share(y, ctx)); return n > 1 ? SPACE_SHORT[n] ?? '' : 'allur'; };
      out.push({ rule: 'deila', label: 'Deila stað', level: 'hint', ids,
        message: `${DAYS[x.day]} kl. ${toTime(t)}: ${at.map((y) => `${who(y)} (${part(y)})`).join(' og ')} deila staðnum (${x.location}).` });
    }
  }
  return out.filter((c) => !out.some((d) => d !== c && d.ids.length > c.ids.length && c.ids.every((id) => d.ids.includes(id))));
}
/** Árekstrar sem tiltekin æfing lendir í (aðeins borið saman við æfingar sama dag). */
export function conflictsFor(item: PlanItem, items: PlanItem[], ctx: Ctx): Conflict[] {
  const day = items.filter((o) => o.day === item.day && o.id !== item.id);
  return findConflicts([...day, item], ctx).filter((k) => k.ids.includes(item.id));
}

// ---------- Sjálfvirk röðun ----------

/** Tímarammi: hvenær dags má raða æfingum, virka daga og um helgar (mínútur frá miðnætti). */
export type Window = { weekday: [number, number]; weekend: [number, number];
  /** Tímarammi einstakra daga (1 = mánudagur … 7 = sunnudagur), t.d. þegar skóla lýkur kl. 13 suma daga og kl. 14 aðra */
  days?: Record<number, [number, number]> };
/** Tímarammi tiltekins dags */
export const dayWindow = (win: Window, day: number): [number, number] => win.days?.[day] ?? (day >= 6 ? win.weekend : win.weekday);
export const DEFAULT_WINDOW: Window = { weekday: [toMin('13:30'), toMin('22:00')], weekend: [toMin('09:00'), toMin('20:00')] };

export function groupItem(g: PlanGroup, day: number, start: number, id: number): PlanItem {
  return {
    id, plan_id: g.plan_id, club_id: g.club_id, club: g.club, group_id: g.id, group_name: g.group_name,
    age: ageLabel(g.age_from, g.age_to), age_from: g.age_from, age_to: g.age_to, gender: g.gender, day,
    start_time: toTime(start), end_time: toTime(start + g.duration), location: g.location, coach: coachList(g.coaches).join(', '), note: g.note,
  };
}

/** Upphafstímar sem koma til greina fyrir hópinn á tilteknum degi, í þeirri röð sem reynt er. */
export function slotsFor(g: PlanGroup, day: number, win: Window, step = 15, band: [number, number] | null | ([number, number] | null)[] = null): number[] {
  let [lo, hi] = dayWindow(win, day);
  // Einn eða fleiri tímarammar sem allir þurfa að gilda (t.d. aldurstímabil, æskilegur tími, tími þjálfara)
  const ranges: ([number, number] | null)[] = band && typeof band[0] === 'number' ? [band as [number, number]] : ((band ?? []) as ([number, number] | null)[]);
  for (const r of ranges) if (r) { lo = Math.max(lo, r[0]); hi = Math.min(hi, r[1]); }
  if (Number.isFinite(toMin(g.earliest))) lo = Math.max(lo, toMin(g.earliest));
  if (Number.isFinite(toMin(g.latest))) hi = Math.min(hi, toMin(g.latest));
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t + g.duration <= hi; t += step) out.push(t);
  // Börn sem fyrst eftir skóla, fullorðnir sem seinast á kvöldin
  return g.age_from != null && g.age_from >= ADULT_AGE ? out.reverse() : out;
}

export type ScheduleResult = { placed: PlanItem[]; withConflicts: number; failed: { group: PlanGroup; reason: string }[] };

/**
 * Raðar þeim æfingum sem vantar upp á fjölda hvers hóps inn í vikutöfluna.
 * Æfingar sem eru þegar í töflunni haldast þar sem þær eru. Hver hópur fær æfingarnar á ólíkum dögum,
 * dreift yfir vikuna. Valinn er fyrsti tími án árekstra; finnist enginn er valinn sá tími sem veldur fæstum
 * árekstrum og æfingin merkt.
 */
export function schedule(groups: PlanGroup[], items: PlanItem[], ctx: Ctx, win: Window = DEFAULT_WINDOW): ScheduleResult {
  const all = [...items];
  const placed: PlanItem[] = [];
  const failed: ScheduleResult['failed'] = [];
  let withConflicts = 0;
  let nextId = -1;
  // Erfiðustu hóparnir fyrst: þrengstur tímarammi, flestar æfingar, yngstir
  const width = (g: PlanGroup) => (Number.isFinite(toMin(g.latest)) ? toMin(g.latest) : 1440) - (Number.isFinite(toMin(g.earliest)) ? toMin(g.earliest) : 0);
  const order = [...groups].sort((a, b) => width(a) - width(b) || b.sessions - a.sessions || (a.age_from ?? 99) - (b.age_from ?? 99) || a.id - b.id);
  order.forEach((g, gi) => {
    const mine = all.filter((i) => i.group_id === g.id);
    const need = Math.max(0, g.sessions - mine.length);
    const used = new Set(mine.map((i) => i.day));
    // Helgar aðeins ef enginn tími finnst virka daga; sumir hópar (t.d. fjölgreinar) aldrei um helgar
    const allowed = ctx.weekdaysOnly?.[g.id] ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6, 7];
    for (let k = 0; k < need; k++) {
      const free = allowed.filter((d) => !used.has(d));
      const days = (free.length ? free : allowed).sort((a, b) => score(a) - score(b) || ((a + gi) % 7) - ((b + gi) % 7));
      function score(d: number) {
        let s = 0;
        if (used.has(d - 1) || used.has(d + 1) || (d === 1 && used.has(7)) || (d === 7 && used.has(1))) s += 2; // ekki dag eftir dag ef hægt er
        return s;
      }
      let best: PlanItem | null = null;
      let fallback: { item: PlanItem; n: number } | null = null;
      // Reynt í þessari röð: æskilegur tími innan tímabils aldurs, æskilegur tími, tímabil aldurs, hvar sem er.
      // Tími þjálfara (virka daga) gildir í öllum umferðum nema þeirri síðustu (sem fær þá athugasemd).
      const pref: [number, number] | null = Number.isFinite(toMin(g.pref_from ?? '')) && Number.isFinite(toMin(g.pref_to ?? '')) && toMin(g.pref_to!) > toMin(g.pref_from!) ? [toMin(g.pref_from!), toMin(g.pref_to!)] : null;
      const coach = coachWindow(g.coaches, ctx.coachHours);
      const passes: { pref: boolean; band: boolean; coach: boolean }[] = [];
      for (const pr of pref ? [true, false] : [false]) for (const bd of ctx.bands?.length ? [true, false] : [false]) passes.push({ pref: pr, band: bd, coach: true });
      if (coach) passes.push({ pref: false, band: false, coach: false });
      // Hópur sem þarf hluta af staðnum: reynum fyrst tíma þar sem annar slíkur hópur er þegar, svo staðurinn nýtist
      if (share({ group_id: g.id, location: g.location }, ctx) < 1) {
        const near = all.filter((i) => i.day <= 5 && !used.has(i.day) && share(i, ctx) < 1 && norm(i.location) === norm(g.location))
          .sort((a, b) => score(a.day) - score(b.day));
        for (const p of near) {
          const cand = groupItem(g, p.day, toMin(p.start_time), nextId);
          if (conflictsFor(cand, all, ctx).length === 0) { best = cand; break; }
        }
      }
      // Fyrst allar umferðir á virkum dögum, svo helgar
      const rounds = [days.filter((d) => d <= 5), days.filter((d) => d >= 6)];
      if (!best) outer: for (const dayset of rounds) for (const ps of passes) {
        for (const d of dayset) {
          const ranges: ([number, number] | null)[] = [
            ps.band ? bandFor(ctx.bands!, g.age_from, d) : null,
            // Æskilegur tími miðast við upphaf: æfingin má hefjast innan hans
            ps.pref && pref ? [pref[0], Math.max(pref[1], pref[0] + g.duration)] : null,
            ps.coach && d <= 5 ? coach : null,
          ];
          for (const t of slotsFor(g, d, win, 15, ranges)) {
            const cand = groupItem(g, d, t, nextId);
            const found = conflictsFor(cand, all, ctx);
            // Í umferð þar sem tími aldurs eða þjálfara er gefinn eftir teljast þær athugasemdir ekki með;
            // virkur dagur utan aldurstíma er betri en helgi
            const n = found.filter((k) => !(k.rule === 'timabil' && !ps.band) && !(k.rule === 'thjalfari_laus' && !ps.coach)).length;
            if (n === 0) { best = cand; if (found.length) withConflicts++; break outer; }
            if (!fallback || found.length < fallback.n) fallback = { item: cand, n: found.length };
          }
        }
      }
      if (!best && fallback) { best = fallback.item; withConflicts++; }
      if (!best) { failed.push({ group: g, reason: 'Enginn tími passar innan tímarammans' }); break; }
      nextId--;
      all.push(best); placed.push(best); used.add(best.day);
    }
  });
  return { placed, withConflicts, failed };
}
