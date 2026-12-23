/**
 * Leit sem þolir íslenska stafi.
 *
 * SQLite (D1) breytir aðeins ensku stöfunum A–Z í lágstafi, og LIKE gerir það sama.
 * Því fann „KÖRFUBOLTI“ ekki „körfubolti“. Hér er textinn „flattur“ bæði í gagnagrunninum
 * og í leitarorðunum: lágstafir og kommulausir stafir (á→a, ö→o, ð→d, þ→th, æ→ae).
 * Þá finnur „korfubolti“ líka „körfubolti“, sem hjálpar þeim sem skrifa á erlendu lyklaborði.
 */
const MAP: [string, string][] = [
  ['á', 'a'], ['é', 'e'], ['í', 'i'], ['ó', 'o'], ['ú', 'u'], ['ý', 'y'], ['ö', 'o'], ['æ', 'ae'], ['ð', 'd'], ['þ', 'th'],
];

/** Flatur texti í JavaScript: lágstafir, engar kommur. */
export function fold(s: string): string {
  let t = s.toLowerCase();
  for (const [a, b] of MAP) t = t.split(a).join(b);
  return t; // sama og foldSql gerir í gagnagrunninum, svo orðin passi saman
}

/** Sama flötun í SQL fyrir dálk eða samsetta segð. */
export function foldSql(expr: string): string {
  let sql = expr;
  for (const [a, b] of MAP) sql = `replace(replace(${sql}, '${a.toUpperCase()}', '${b}'), '${a}', '${b}')`;
  return `lower(${sql})`;
}

/**
 * Bætir við skilyrði fyrir hvert orð í leitinni: orðið þarf að koma fyrir í einhverjum reitanna.
 * Skilar flötu orðunum (tómt ef engin leit).
 */
export function searchWhere(fields: string[], term: string, where: string[], params: unknown[]): string[] {
  const words = fold(term).split(/\s+/).filter(Boolean);
  if (!words.length) return words;
  const text = foldSql(fields.map((f) => `coalesce(${f}, '')`).join(" || ' ' || "));
  for (const w of words) { where.push(`instr(${text}, ?) > 0`); params.push(w); }
  return words;
}
