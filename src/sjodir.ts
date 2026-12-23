// Sjóðir Hamars samkvæmt úthlutunarreglum aðalstjórnar: sjóðirnir, hámörk styrkja og
// reikniregla Barna- og unglingasjóðs (50% æfingagjöld, 30% iðkendafjöldi, 20% jafnt)
import { getSetting } from './lib';

export type FundKind = 'umsokn' | 'formula' | 'beint';
export type Fund = {
  key: string; name: string; kind: FundKind;
  /** Reglur sjóðsins í stuttu máli (birt á umsóknarformi og yfirliti) */
  rule: string;
  /** Deild þarf að uppfylla forsendur (Felix, aðalfundur, fréttamiðlun) */
  forsendur?: boolean;
  /** Fylgiskjal skylda (t.d. reikningar/kvittanir) */
  fileRequired?: string;
};

export const FUNDS: Fund[] = [
  { key: 'barna', name: 'Barna- og unglingasjóður', kind: 'formula', forsendur: true,
    rule: '50% miðast við æfingagjöld, 30% við iðkendafjölda og 20% skiptist jafnt milli deilda sem skila gögnum. Greitt út 1. maí, 15. nóvember og lokauppgjör 1. febrúar árið eftir.' },
  { key: 'meistara', name: 'Meistaraflokkssjóður', kind: 'umsokn', rule: 'Styrkur til meistaraflokka. Aðalstjórn metur umsóknir og gætir sanngjarnrar dreifingar milli deilda.' },
  { key: 'taekja', name: 'Tækjasjóður', kind: 'umsokn', forsendur: true, fileRequired: 'Tilboð eða reikningur',
    rule: 'Styrkur fyrir allt að 60% af kaupverði tækja.' },
  { key: 'ferda', name: 'Ferðasjóður', kind: 'umsokn', forsendur: true, fileRequired: 'Ljósrit af reikningum eða kvittunum',
    rule: 'Styrkur fyrir allt að 40% af ferðakostnaði, þó að hámarki 50.000 kr., vegna ferða lengri en 200 km (eða til Vestmannaeyja). Einnig vegna æfinga sem sækja þarf utan Hveragerðis vegna aðstöðuleysis. Reikningar eða kvittanir fylgja.' },
  { key: 'afreks', name: 'Afrekssjóður', kind: 'umsokn', rule: 'Styrkur vegna afreksíþróttafólks og afreksverkefna. Aðalstjórn metur umsóknir.' },
  { key: 'domara', name: 'Dómara- og mótskostnaður', kind: 'umsokn', rule: 'Styrkur vegna dómara- og mótskostnaðar. Aðalstjórn metur umsóknir.' },
  { key: 'fjolgreina', name: 'Fjölgreinaverkefni', kind: 'beint', rule: 'Úthlutun og styrkur til fjölgreinaverkefnis. Aðalstjórn ákveður úthlutun.' },
  { key: 'vidbot', name: 'Viðbótarúthlutun', kind: 'beint', rule: 'Viðbótarúthlutun aðalstjórnar til deilda.' },
];
export const fundByKey = (k: string) => FUNDS.find((f) => f.key === k);
export const APPLY_FUNDS = FUNDS.filter((f) => f.kind === 'umsokn');

/** Skipting milli sjóða skv. reglum (af samtölu þessara fjögurra sjóða) */
export const RULE_SPLIT: Record<string, number> = { taekja: 10, ferda: 10, meistara: 30, barna: 50 };

export const TRAVEL: Record<string, string> = {
  keppni: 'Ferð lengri en 200 km eða til Vestmannaeyja',
  aefingar: 'Æfingar utan Hveragerðis vegna aðstöðuleysis',
};
export const FERDA_MAX = 50000;

/** Hámarksstyrkur skv. reglum, eða null ef sjóðurinn hefur ekkert reiknað hámark */
export function maxAmount(fund: string, cost: number, travel = ''): number | null {
  if (fund === 'taekja') return Math.floor(cost * 0.6);
  if (fund === 'ferda') return travel === 'keppni' ? Math.min(Math.floor(cost * 0.4), FERDA_MAX) : Math.floor(cost * 0.4);
  return null;
}

export type Payout = { key: 'vor' | 'haust' | 'lok'; label: string; date: (y: number) => string; help: string };
export const PAYOUTS: Payout[] = [
  { key: 'vor', label: 'Vorúthlutun', date: (y) => `${y}-05-01`, help: 'Iðkendur og greidd æfingagjöld á vorönn.' },
  { key: 'haust', label: 'Haustúthlutun', date: (y) => `${y}-11-15`, help: 'Iðkendur og greidd æfingagjöld bæði á vor- og haustönn. Hver kennitala er talin einu sinni.' },
  { key: 'lok', label: 'Lokauppgjör', date: (y) => `${y + 1}-02-01`, help: 'Æfingagjöld ársins skv. ársreikningi. Ekki þarf að skila iðkendalista.' },
];
/** Skipting einnar útborgunar: hlutfall af sjóðnum og vægi æfingagjalda, iðkendafjölda og jafns hlutar */
export type PayoutRule = { pct: number; fees: number; players: number; equal: number };
/** Skv. reglum 40/50/10 og 50/30/20. Lokauppgjör án iðkendalista: 80% æfingagjöld og 20% jafnt (eins og í úthlutun 2015). */
export const DEFAULT_RULES: Record<string, PayoutRule> = {
  vor: { pct: 40, fees: 50, players: 30, equal: 20 },
  haust: { pct: 50, fees: 50, players: 30, equal: 20 },
  lok: { pct: 10, fees: 80, players: 0, equal: 20 },
};

/** Reglur útborgana á árinu (sjálfgefnar skv. reglum; aðalstjórn getur breytt fyrir hvert ár) */
export async function payoutRules(db: D1Database, year: number): Promise<Record<string, PayoutRule>> {
  const out: Record<string, PayoutRule> = JSON.parse(JSON.stringify(DEFAULT_RULES));
  try {
    const raw = await getSetting(db, `sjodir_pct_${year}`, '');
    const v = raw ? JSON.parse(raw) : null;
    if (v && typeof v === 'object') for (const k of Object.keys(out)) if (v[k] && typeof v[k] === 'object') out[k] = { ...out[k], ...v[k] };
  } catch { /* sjálfgefið */ }
  return out;
}

/** Skilafrestur: 14 dögum fyrir útborgun */
export function deadline(date: string): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 14);
  return d.toISOString().slice(0, 10);
}

export type ShareRow = { club_id: number; idkendur: number; aefingagjold: number; eligible: boolean };
export type Share = ShareRow & { fees: number; feesPct: number; players: number; playersPct: number; equal: number; total: number };

/**
 * Skipting einnar útborgunar úr Barna- og unglingasjóði.
 * Aðeins deildir sem uppfylla skilyrði og skila tímanlega fá hlut, líka í jafna hlutnum.
 * Deild með engin æfingagjöld og enga iðkendur fær engan hlut.
 */
export function barnaShares(pot: number, rows: ShareRow[], w: { fees: number; players: number; equal: number } = { fees: 50, players: 30, equal: 20 }): Share[] {
  const ok = rows.filter((r) => r.eligible && (r.aefingagjold > 0 || r.idkendur > 0));
  const sumFees = ok.reduce((s, r) => s + r.aefingagjold, 0);
  const sumPlayers = ok.reduce((s, r) => s + r.idkendur, 0);
  const equal = ok.length ? (pot * w.equal / 100) / ok.length : 0;
  return rows.map((r) => {
    const inn = ok.includes(r);
    const feesPct = inn && sumFees ? r.aefingagjold / sumFees : 0;
    const playersPct = inn && sumPlayers ? r.idkendur / sumPlayers : 0;
    const fees = Math.round(pot * w.fees / 100 * feesPct);
    const players = Math.round(pot * w.players / 100 * playersPct);
    const eq = inn ? Math.round(equal) : 0;
    return { ...r, fees, feesPct, players, playersPct, equal: eq, total: fees + players + eq };
  });
}
