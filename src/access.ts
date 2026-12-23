// Hlutverk og aðgangssvæði í vefumsjón. Notandi með hlutverk er ritstjóri sem sér aðeins þau svæði
// sem hlutverkið nær yfir; breyting á hlutverki gildir strax fyrir alla sem hafa það.
import type { IconName } from './views/icons';

export type Area = { key: string; label: string; href: string; prefixes: string[]; icon: IconName };

export const AREAS: Area[] = [
  { key: 'plontur', label: 'Plöntuskrá', href: '/stjorn/plontur', prefixes: ['/plontur', '/oskalistar'], icon: 'leaf' },
  { key: 'frettir', label: 'Fréttir', href: '/stjorn/frettir', prefixes: ['/frettir'], icon: 'news' },
  { key: 'myndasofn', label: 'Myndasöfn', href: '/stjorn/myndasofn', prefixes: ['/myndasofn'], icon: 'image' },
  { key: 'vidburdir', label: 'Viðburðir og námskeið', href: '/stjorn/vidburdir', prefixes: ['/vidburdir'], icon: 'calendar' },
  { key: 'skrar', label: 'Myndir og skjöl', href: '/stjorn/skrar', prefixes: ['/skrar'], icon: 'folder' },
  { key: 'sidur', label: 'Síður og valmynd', href: '/stjorn/sidur', prefixes: ['/sidur'], icon: 'layers' },
  { key: 'stillingar', label: 'Forsíða og stillingar', href: '/stjorn/stillingar', prefixes: ['/stillingar'], icon: 'sliders' },
  { key: 'auglysingar', label: 'Auglýsingar', href: '/stjorn/auglysingar', prefixes: ['/auglysingar', '/styrktaradilar'], icon: 'star' },
  { key: 'umferd', label: 'Umferð', href: '/stjorn/umferd', prefixes: ['/umferd'], icon: 'chart' },
];

/** Slóðir sem allir innskráðir mega nota (innskráning, eigið lykilorð, hjálp, myndaupphleðsla og myndaval í reitum) */
const ALWAYS = ['/adgangur', '/utskra', '/upload', '/skrar/json', '/stika', '/innskra', '/innskraning', '/lykill', '/google', '/hjalp', '/athugasemdir', '/gleymt', '/nytt-lykilord'];

export function parseAreas(raw: string | null | undefined): string[] {
  try { const a = JSON.parse(raw ?? '[]'); return Array.isArray(a) ? a.filter((k) => AREAS.some((x) => x.key === k)) : []; } catch { return []; }
}

const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + '/');

/** Má notandi með þessi svæði opna slóðina (innan /stjorn)? */
export function areaAllows(areas: string[], path: string): boolean {
  if (ALWAYS.some((p) => under(path, p))) return true;
  return AREAS.some((a) => areas.includes(a.key) && a.prefixes.some((p) => under(path, p)));
}
