// Viðbætur sem master (Friðrik) kveikir á fyrir Flóru. Hluti sem er slökkt á sést ekki í vefumsjón
// og slóðir hans svara „ekki virkt“. Stillt á /stjorn/master, sem aðeins netföng í MASTER_EMAILS sjá.
import type { Context } from 'hono';
import type { AppEnv, Env, User } from './lib';
import { all, allSettings, getSetting, setSetting } from './lib';

export type Feature = {
  key: string;
  label: string;
  help: string;
  /** Sjálfgefið kveikt (grunnverð) eða slökkt (aukaverkefni) */
  default: boolean;
  /** Slóðir í vefumsjón (undir /stjorn) sem tilheyra viðbótinni */
  paths: string[];
  /** Ekki tilbúið enn: birtist á master-síðunni en ekki hægt að kveikja á */
  soon?: boolean;
  /** Master getur skoðað og prófað viðbótina í vefumsjón þótt slökkt sé á henni */
  masterPreview?: boolean;
  /** Á ekki við Flóru (kemur úr grunni félagavefja): alltaf óvirkt og sést ekki á master-síðunni */
  hidden?: boolean;
};

export const FEATURES: Feature[] = [
  { key: 'samskipti', label: 'Fréttabréf og póstlistar', help: 'Samskipti: tengiliðir, útsendingar fjöldapósts með kubbaritli, póstsaga og niðurstöður. Master getur skoðað og prófað á meðan slökkt er.', default: false, paths: ['/samskipti'], masterPreview: true },
  { key: 'vefverslun', label: 'Vefverslun', help: 'Sala á pottum, gjafabréfum og plöntum með sótt á staðinn.', default: false, paths: [], soon: true },
  { key: 'leikir', hidden: true, label: 'Leikir frá sérsamböndum', help: '', default: false, paths: ['/leikir'] },
  { key: 'myticket', hidden: true, label: 'MyTicket', help: '', default: false, paths: ['/myticket'] },
  { key: 'abler', hidden: true, label: 'Tenging við Abler', help: '', default: false, paths: ['/abler'] },
  { key: 'sjodir', hidden: true, label: 'Sjóðir og úthlutun', help: '', default: false, paths: ['/sjodir'] },
  { key: 'skipulag', hidden: true, label: 'Skipulag æfinga', help: '', default: false, paths: ['/skipulag'] },
  { key: 'enska', hidden: true, label: 'Enskur vefur', help: '', default: false, paths: ['/enska'] },
  { key: 'polska', hidden: true, label: 'Pólskur vefur', help: '', default: false, paths: ['/polska'] },
  { key: 'umsoknir', hidden: true, label: 'Umsóknir um styrki', help: 'Umsóknarform á vefnum, afgreiðsla umsókna og úthlutunartafla.', default: false, paths: ['/umsoknir'] },
  { key: 'adalfundir', hidden: true, label: 'Aðalfundir', help: 'Aðalfundir með fundargögnum undir Félagið.', default: false, paths: ['/heradsthing'] },
  { key: 'auglysingar', label: 'Auglýsingar', help: 'Auglýsingaborðar og auglýsingadálkur á forsíðu, stillt undir Auglýsingar í vefumsjón.', default: true, paths: ['/auglysingar'] },
];

export type Flags = Record<string, boolean>;

/** MyTicket.is: miðasalan sem vefhlutar hennar (embed.js) eru sóttir frá. MYTICKET_URL breytir henni í þróun. */
export const MYTICKET_URL = 'https://myticket.is';

/** Auðkenni félagsins á MyTicket ef viðbótin er virk, annars tómt */
export async function myticketClub(db: D1Database): Promise<string> {
  if (!(await featureFlags(db)).myticket) return '';
  return (await getSetting(db, 'myticket_club', 'hamar')).trim() || 'hamar';
}

/** SQL-skilyrði sem felur leiki sóttir frá sérsamböndum þegar viðbótin „Leikir frá sérsamböndum“ er óvirk.
 *  Leikir úr Abler (game_id „abler:…“) fylgja tengingunni við Abler, ekki þessari viðbót.
 *  Skilar ' AND (game_id IS NULL OR …)' (eða með forskeyti töflu) eða tómum streng. */
export const NO_FED_GAMES = (alias = '') => `(${alias}game_id IS NULL OR ${alias}game_id LIKE 'abler:%')`;
export async function hideGamesSql(db: D1Database, alias = ''): Promise<string> {
  return (await featureFlags(db)).leikir ? '' : ` AND ${NO_FED_GAMES(alias)}`;
}

/** Hvaða viðbætur eru virkar (stillingar feature_<lykill>; annars sjálfgefið gildi) */
export async function featureFlags(db: D1Database): Promise<Flags> {
  const rows = [...(await allSettings(db))].filter(([k]) => k.startsWith('feature_'));
  const set = new Map(rows.map(([k, v]) => [k.slice('feature_'.length), v === '1']));
  return Object.fromEntries(FEATURES.map((f) => [f.key, !f.soon && !f.hidden && (set.get(f.key) ?? f.default)]));
}

export async function setFeature(db: D1Database, key: string, on: boolean) {
  await setSetting(db, 'feature_' + key, on ? '1' : '0');
}

/** Viðbótin sem slóð í vefumsjón tilheyrir (slóð án /stjorn) */
export function featureForPath(path: string): Feature | undefined {
  return FEATURES.find((f) => f.paths.some((p) => path === p || path.startsWith(p + '/')));
}

export function isMaster(env: Env, user: User | null | undefined): boolean {
  if (!user) return false;
  const masters = (env.MASTER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return masters.includes(user.email.toLowerCase());
}

/** Er notandinn master í þessari beiðni? Ekki þegar master skoðar vefumsjónina í annarri Sýn
 *  (stjórnandi, ritstjóri eða deild): þá sést hvorki master-síðan, skipulagið né prufuútgáfur. */
export function masterOf(c: Context<AppEnv>): boolean {
  if (c.get('realUser')) return false;
  return isMaster(c.env, c.get('user'));
}
