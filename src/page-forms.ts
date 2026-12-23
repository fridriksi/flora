// Skráningarform á síðum: síða með efnislistann „form“ birtir form sem stillt er í vefumsjón
// (Síður og valmynd › síða › Reitir formsins). Skráningar vistast í form_entries og stjórnendur fá tilkynningu.
import type { Env } from './lib';
import { slugify, all, one, sentTooFast, rateLimited } from './lib';
import { sendMail, notifyAdmins } from './mail';
import type { GrantField, GrantFieldType } from './grant';
import type { IconName } from './views/icons';

export type FormField = GrantField;
export type FormFieldType = Exclude<GrantFieldType, 'file'>;

export const FORM_FIELD_TYPES: Record<FormFieldType, string> = {
  text: 'Texti (ein lína)', textarea: 'Texti (margar línur)', email: 'Netfang', tel: 'Sími', number: 'Tala', date: 'Dagsetning',
  select: 'Fellilisti', checkbox: 'Hak (já/nei)',
};

export type PageForm = {
  page_id: number; fields: FormField[]; intro: string; button: string; thanks: string; closed_text: string;
  is_open: number; closes_at: string | null; max_entries: number | null; notify_email: string; confirm_email: number;
};

/** Reitir sem nýtt skráningarform byrjar með; þeim má breyta eða eyða */
export const DEFAULT_FORM_FIELDS: FormField[] = [
  { name: 'nafn', label: 'Nafn', type: 'text', required: true },
  { name: 'netfang', label: 'Netfang', type: 'email', required: true, half: true },
  { name: 'simi', label: 'Sími', type: 'tel', required: false, half: true },
  { name: 'deild', label: 'Deild eða hópur', type: 'text', required: false },
  { name: 'athugasemdir', label: 'Athugasemdir', type: 'textarea', required: false },
];

export async function getPageForm(db: D1Database, pageId: number): Promise<PageForm> {
  const r = await one<Omit<PageForm, 'fields'> & { fields: string }>(db, 'SELECT * FROM page_forms WHERE page_id = ?', pageId);
  let fields: FormField[] = DEFAULT_FORM_FIELDS;
  try { if (r) { const f = JSON.parse(r.fields); if (Array.isArray(f) && f.length) fields = f; } } catch { /* sjálfgefnir reitir */ }
  return {
    page_id: pageId, intro: '', button: '', thanks: '', closed_text: '', is_open: 1, closes_at: null, max_entries: null, notify_email: '', confirm_email: 1,
    ...(r ?? {}), fields,
  } as PageForm;
}

export const entryCount = async (db: D1Database, pageId: number) =>
  (await one<{ n: number }>(db, 'SELECT count(*) AS n FROM form_entries WHERE page_id = ?', pageId))?.n ?? 0;

/** Dagsetning í dag á Íslandi (UTC) sem YYYY-MM-DD */
const todayIso = () => new Date().toISOString().slice(0, 10);

/** Hvort tekið er við skráningum, og ástæðan ef ekki */
export async function formState(db: D1Database, f: PageForm): Promise<{ open: boolean; reason?: string; count: number }> {
  const count = await entryCount(db, f.page_id);
  if (!f.is_open) return { open: false, reason: 'closed', count };
  if (f.closes_at && f.closes_at < todayIso()) return { open: false, reason: 'deadline', count };
  if (f.max_entries && count >= f.max_entries) return { open: false, reason: 'full', count };
  return { open: true, count };
}

/** Les reitina úr formsmiðnum í vefumsjón (sömu nöfn og í umsóknarformi Verkefnasjóðs) */
export function fieldsFromForm(f: FormData): FormField[] {
  const col = (k: string) => f.getAll(k).map(String);
  const names = col('field_name'), labels = col('field_label'), types = col('field_type'), req = col('field_required'),
    half = col('field_half'), help = col('field_help'), opts = col('field_options');
  const used = new Set(['vefsida', 'opnad']);
  const out: FormField[] = [];
  labels.forEach((label, i) => {
    label = label.trim().slice(0, 200);
    if (!label) return;
    let name = names[i] || slugify(label).replace(/-/g, '_').slice(0, 40) || 'reitur';
    if (!names[i]) { const base = name; let n = 2; while (used.has(name)) name = `${base}_${n++}`; }
    if (used.has(name)) return;
    used.add(name);
    const type = (types[i] in FORM_FIELD_TYPES ? types[i] : 'text') as FormFieldType;
    const field: FormField = { name, label, type, required: req[i] === '1', half: half[i] === '1' };
    if (help[i]?.trim()) field.help = help[i].trim().slice(0, 300);
    if (type === 'select') field.options = (opts[i] ?? '').split(/\r?\n/).map((o) => o.trim()).filter(Boolean).slice(0, 100);
    out.push(field);
  });
  return out.slice(0, 60);
}

/** Vistar skráningu. Skilar villuboðum eða engu ef hún var vistuð. */
export async function saveEntry(env: Env, page: { id: number; title: string; path: string }, form: FormData, ip = ''): Promise<{ error?: string; values: Record<string, string> }> {
  const f = await getPageForm(env.DB, page.id);
  const values: Record<string, string> = {};
  for (const x of f.fields) {
    const v = x.type === 'checkbox' ? (form.get(x.name) ? 'Já' : '') : String(form.get(x.name) ?? '').trim().slice(0, 5000);
    values[x.name] = x.type === 'select' && x.options?.length && v && !x.options.includes(v) ? '' : v;
  }
  if (String(form.get('vefsida') ?? '')) return { error: 'Skráningin var ekki send.', values };
  if (await sentTooFast(env, form)) return { error: 'Skráningin var send of fljótt eftir að síðan opnaðist, eða síðan er orðin of gömul. Endurhlaðið síðuna, bíddu augnablik og sendu aftur.', values };
  const state = await formState(env.DB, f);
  if (!state.open) return { error: state.reason === 'full' ? 'Því miður er orðið fullt.' : 'Lokað hefur verið fyrir skráningu.', values };
  const missing = f.fields.filter((x) => x.required && !values[x.name]).map((x) => x.label);
  if (missing.length) return { error: `Vinsamlegast fylltu út: ${missing.join(', ')}.`, values };
  for (const x of f.fields) {
    if (x.type === 'email' && values[x.name] && !/^\S+@\S+\.\S+$/.test(values[x.name])) return { error: `${x.label}: netfangið virðist ekki rétt.`, values };
  }
  if (ip && await rateLimited(env.DB, `form:${ip}`, 8, 600)) return { error: 'Of margar skráningar hafa borist frá þessari tengingu. Reyndu aftur eftir nokkrar mínútur.', values };
  // Hámarksfjöldi er athugaður í sömu aðgerð og skráningin er vistuð, svo tveir geta ekki fengið síðasta plássið
  const ins = await env.DB.prepare(`INSERT INTO form_entries (page_id, data) SELECT ?, ?
    WHERE ? IS NULL OR (SELECT count(*) FROM form_entries WHERE page_id = ?) < ?`)
    .bind(page.id, JSON.stringify(values), f.max_entries || null, page.id, f.max_entries || 0).run();
  if (!ins.meta.changes) return { error: 'Því miður er orðið fullt.', values };
  const summary = f.fields.filter((x) => values[x.name]).map((x) => `${x.label}: ${values[x.name]}`).join('\n');
  const subject = `Ný skráning: ${page.title}`;
  const text = `Ný skráning hefur borist á síðunni ${page.title}.\n\n${summary}\n\nAllar skráningar: ${env.SITE_URL}/stjorn/sidur/${page.id}/skraningar`;
  if (f.notify_email) for (const to of f.notify_email.split(/[,;\s]+/).filter((e) => /^\S+@\S+\.\S+$/.test(e)).slice(0, 5)) await sendMail(env, to, subject, text);
  else await notifyAdmins(env, subject, text);
  const mailField = f.fields.find((x) => x.type === 'email' && values[x.name]);
  if (f.confirm_email && mailField) {
    await sendMail(env, values[mailField.name], `Skráning móttekin: ${page.title}`,
      // Innsláttur sendanda er ekki endursendur: annars mætti nota formið til að senda hvaða texta sem er á hvaða netfang sem er
      `${f.thanks || 'Takk fyrir. Skráningin hefur borist.'}\n\n${env.SITE_URL}/${page.path}\n\nFlóra garðyrkjustöð`);
  }
  return { values };
}

export async function formEntries(db: D1Database, pageId: number) {
  const rows = await all<{ id: number; data: string; created_at: string }>(db, 'SELECT id, data, created_at FROM form_entries WHERE page_id = ? ORDER BY created_at, id', pageId);
  return rows.map((r) => { let d: Record<string, string> = {}; try { d = JSON.parse(r.data); } catch { /* ógilt */ } return { id: r.id, created_at: r.created_at, data: d }; });
}

/** Tegundir nýrra síðna sem boðið er upp á þegar smellt er á „Ný síða“: efnislisti og byrjunartexti */
export type PageType = { key: string; title: string; text: string; icon: IconName; module: string; body: string };
export const PAGE_TYPES: PageType[] = [
  { key: 'sida', title: 'Venjuleg síða', text: 'Texti, myndir og tenglar. Hentar fyrir upplýsingar, reglur og kynningar.', icon: 'file', module: '', body: '' },
  { key: 'skraning', title: 'Skráningarform', text: 'Fólk skráir sig á námskeið, mót, viðburð eða annað. Skráningar berast hingað og í tölvupósti.', icon: 'clipboard', module: 'form',
    body: '<p>Hér getur þú skráð þig. Fylltu út formið hér fyrir neðan og þú færð staðfestingu í tölvupósti.</p>' },
  { key: 'undirsidur', title: 'Yfirlitssíða með undirsíðum', text: 'Listi yfir undirsíður, t.d. fyrir verkefni eða nefndir.', icon: 'layers', module: 'subpages', body: '' },
  { key: 'kaflar', title: 'Kaflar í felligluggum', text: 'Undirsíður birtast á einni síðu, hver í sínum felliglugga. Hentar fyrir spurningar og svör.', icon: 'chevronDown', module: 'sections', body: '' },
  { key: 'frettir', title: 'Fréttalisti', text: 'Nýjustu fréttir fyrir neðan texta síðunnar.', icon: 'news', module: 'news', body: '' },
  { key: 'vidburdir', title: 'Leikir og viðburðir', text: 'Leikir, mót og viðburðir sem eru fram undan.', icon: 'calendar', module: 'events', body: '' },
  { key: 'skjol', title: 'Fundargerðir og skjöl', text: 'Skjalasafn með flokkum og leit.', icon: 'folder', module: 'documents', body: '' },
  { key: 'myndir', title: 'Myndasöfn', text: 'Myndasöfn af vefnum.', icon: 'image', module: 'albums', body: '' },
];
