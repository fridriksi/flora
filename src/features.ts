// Viðbætur sem master (Friðrik) kveikir á fyrir Flóru. Hluti sem er slökkt á sést ekki í vefumsjón
// og slóðir hans svara „ekki virkt“. Stillt á /stjorn/master, sem aðeins netföng í MASTER_EMAILS sjá.
import type { Env, User } from './lib';
import { all, setSetting } from './lib';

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
  /** Á ekki við Flóru (kemur úr grunni félagavefja): alltaf óvirkt og sést ekki á master-síðunni */
  hidden?: boolean;
};

export const FEATURES: Feature[] = [
  { key: 'samskipti', label: 'Fréttabréf og póstlistar', help: 'Samskipti: tengiliðir, útsendingar fjöldapósts og niðurstöður.', default: false, paths: ['/samskipti'] },
  { key: 'vefverslun', label: 'Vefverslun', help: 'Sala á pottum, gjafabréfum og plöntum með sótt á staðinn.', default: false, paths: [], soon: true },
  { key: 'umsoknir', hidden: true, label: 'Umsóknir um styrki', help: 'Umsóknarform á vefnum, afgreiðsla umsókna og úthlutunartafla.', default: false, paths: ['/umsoknir'] },
  { key: 'adalfundir', hidden: true, label: 'Aðalfundir', help: 'Aðalfundir með fundargögnum undir Félagið.', default: false, paths: ['/heradsthing'] },
  { key: 'auglysingar', label: 'Auglýsingar', help: 'Auglýsingaborðar og auglýsingadálkur á forsíðu, stillt undir Auglýsingar í vefumsjón.', default: true, paths: ['/auglysingar'] },
];

export type Flags = Record<string, boolean>;

/** Hvaða viðbætur eru virkar (stillingar feature_<lykill>; annars sjálfgefið gildi) */
export async function featureFlags(db: D1Database): Promise<Flags> {
  const rows = await all<{ key: string; value: string }>(db, "SELECT key, value FROM settings WHERE key LIKE 'feature_%'");
  const set = new Map(rows.map((r) => [r.key.slice('feature_'.length), r.value === '1']));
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
