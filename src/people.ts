// Fólk á undirsíðum deilda (stjórn, þjálfarar): geymt sem JSON í club_pages.people
/** group: undirhópur, t.d. „Barna- og unglingaráð“ eða „Meistaraflokksráð“ (tómt = aðalstjórn / aðalhópur) */
export type Person = { role: string; name: string; address: string; phone: string; email: string; group?: string };

export const BOARD_ROLES = ['Formaður', 'Varaformaður', 'Gjaldkeri', 'Ritari', 'Meðstjórnandi', 'Varamaður'];
export const COACH_ROLES = ['Yfirþjálfari', 'Þjálfari', 'Aðstoðarþjálfari', 'Markmannsþjálfari', 'Styrktarþjálfari'];

/** Fólk flokkað í hópa í þeirri röð sem hóparnir koma fyrst fyrir; aðalhópurinn (enginn hópur) fyrst */
export function groupPeople(people: Person[]): { group: string; people: Person[] }[] {
  const order = ['', ...new Set(people.map((p) => (p.group ?? '').trim()).filter(Boolean))];
  return order.map((g) => ({ group: g, people: people.filter((p) => (p.group ?? '').trim() === g) })).filter((g) => g.people.length);
}

export function parsePeople(json: string | null | undefined): Person[] {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v.filter((p) => p && p.name) : [];
  } catch { return []; }
}

/** Stjórn raðað eftir stöðu (formaður fyrst); annars óbreytt röð */
export function sortBoard(people: Person[]): Person[] {
  const order = BOARD_ROLES.map((r) => r.toLowerCase());
  // „Formaður yngri flokka ráðs“ o.þ.h. raðast næst á eftir aðalhlutverkinu sem það byrjar á
  const rank = (r: string) => {
    const role = r.trim().toLowerCase();
    const i = order.indexOf(role);
    if (i >= 0) return i;
    const j = order.findIndex((o) => role.startsWith(o + ' '));
    return j >= 0 ? j + 0.5 : order.length;
  };
  return people.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p.role) - rank(b.p.role) || a.i - b.i).map((x) => x.p);
}
