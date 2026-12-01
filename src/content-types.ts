/**
 * Efnistegundir í vefumsjón. Hver tegund lýsir töflu, reitum og hverjir mega breyta.
 * Nýrri efnistegund er bætt við með því að bæta við færslu hér (og töflu í migrations/).
 */

export type FieldType = 'time' | 'text' | 'textarea' | 'richtext' | 'date' | 'datetime' | 'select' | 'multiselect' | 'image' | 'file' | 'number' | 'url' | 'email' | 'club' | 'event' | 'album';

export type Field = {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  help?: string;
  options?: Record<string, string>;
  /** Reitir sem aðeins aðalstjórn og ritstjórar sjá (ekki deildaraðgangur) */
  staffOnly?: boolean;
  wide?: boolean;
};

export type ContentType = {
  key: string;           // slóð í vefumsjón: /stjorn/<key>
  table: string;
  label: string;         // fleirtala
  singular: string;
  titleField: string;
  dateField?: string;
  order: string;
  fields: Field[];
  /** Hefur slug-dálk sem er búinn til úr titli */
  slug?: boolean;
  /** Hefur status-dálk (drög/birt) */
  status?: boolean;
  /** Deildaraðgangur má senda inn efni sem bíður samþykktar */
  clubSubmit?: boolean;
  /** Deildaraðgangur má breyta eigin færslu (eigin deild) án samþykktar */
  clubOwnRecord?: boolean;
  /** Deildaraðgangur má skrá, breyta og eyða færslum eigin deildar án samþykktar (t.d. æfingar) */
  clubManage?: boolean;
  publicUrl?: (row: Record<string, unknown>) => string;
  listColumns: { field: string; label: string; format?: 'date' | 'datetime' | 'status' | 'option' | 'club' }[];
  searchFields: string[];
  /** Síur í lista í vefumsjón: fellilisti fyrir hvern reit (valkostir úr reitnum eða gildum í töflunni) */
  filters?: { field: string; label: string }[];
  /** Röð stillt með því að draga línur í listanum (dálkurinn sort); reiturinn „Röð“ er ekki í forminu */
  dragSort?: boolean;
};

/** Plöntuflokkar Flóru. Lykillinn er líka slóð flokkasíðunnar (t.d. /plontur/rosir) */
export const PLANT_CATEGORIES: Record<string, string> = {
  sumarblom: 'Sumarblóm',
  fjolaeringar: 'Fjölæringar',
  rosir: 'Rósir',
  lauffellandi: 'Lauffellandi tré og runnar',
  barrtre: 'Barrtré og sígrænir runnar',
  avaxtatre: 'Ávaxtatré og berjarunnar',
  klifurjurtir: 'Klifurjurtir',
  kryddjurtir: 'Mat- og kryddjurtir',
  pottablom: 'Pottablóm',
};
export const LIGHT: Record<string, string> = { '': '—', sol: 'Sól', halfskuggi: 'Sól eða hálfskuggi', skuggi: 'Skuggi eða hálfskuggi' };
export const HARDINESS: Record<string, string> = { '': '—', mjog: 'Mjög harðgerð', hardgerd: 'Harðgerð', skjol: 'Þarf skjól', inni: 'Inniplanta / þolir ekki frost' };
export const IN_STOCK: Record<string, string> = { '': 'Óvíst', til: 'Til núna', vaentanleg: 'Væntanleg', ekki: 'Ekki til núna' };

/** Íþróttagreinar hjá Flóru; notaðar til að merkja leiki, viðburði og úrslit */
export const SPORTS = ['Badminton', 'Blak', 'Fimleikar', 'Knattspyrna', 'Körfubolti', 'Sund', 'Lyftingar', 'Almenningsíþróttir', 'Annað'];
const sportOptions = Object.fromEntries(SPORTS.map((s) => [s, s]));

/** Auglýsingapláss á forsíðu og stærð myndar sem passar í hvert */
export const AD_SLOTS: Record<string, string> = {
  'forsida-midja': 'Forsíða 1: borði milli frétta og Framundan (1200 × 200 px)',
  'forsida-hlid': 'Forsíða 2: hliðarborði meðfram síðunni, breiðir skjáir (160 × 600 px)',
  'forsida-nedri': 'Forsíða 3: borði neðar á síðunni (1200 × 200 px)',
};

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Drög', pending: 'Bíður samþykktar', published: 'Birt', rejected: 'Hafnað',
};

export const contentTypes: ContentType[] = [
  {
    // Plöntuskrá: hver planta birtist á /planta/<slug>, á síðu síns flokks og í leit og síum á /plontur
    key: 'plontur', table: 'plants', label: 'Plöntur', singular: 'plöntu', titleField: 'name', order: 'name COLLATE NOCASE', slug: true, status: true,
    publicUrl: (r) => `/planta/${r.slug}`,
    fields: [
      { name: 'name', label: 'Íslenskt heiti', type: 'text', required: true, wide: true, help: 'T.d. „Bóndarós“ eða „Rós – Ingrid Bergman“' },
      { name: 'latin', label: 'Latneskt heiti', type: 'text', help: 'T.d. Paeonia lactiflora' },
      { name: 'category', label: 'Flokkur', type: 'select', required: true, options: PLANT_CATEGORIES },
      { name: 'in_stock', label: 'Framboð', type: 'select', options: IN_STOCK, help: '„Til núna“ birtist sem merki á plöntunni og hægt er að sía eftir því.' },
      { name: 'image', label: 'Mynd', type: 'image' },
      { name: 'description', label: 'Lýsing', type: 'richtext', wide: true },
      { name: 'height', label: 'Hæð', type: 'text', help: 'T.d. 30–50 sm eða 1–2 m' },
      { name: 'bloom', label: 'Blóm og blómgunartími', type: 'text', help: 'T.d. Bleik blóm í júlí–ágúst' },
      { name: 'light', label: 'Birta', type: 'select', options: LIGHT },
      { name: 'hardiness', label: 'Harðgerð', type: 'select', options: HARDINESS },
      { name: 'conditions', label: 'Aðstæður', type: 'textarea', wide: true, help: 'Jarðvegur, skjól, vökvun o.s.frv.' },
      { name: 'uses', label: 'Hentar í', type: 'text', wide: true, help: 'T.d. beð, ker, hengipotta, limgerði' },
      { name: 'rock', label: 'Steinhæðaplanta', type: 'select', options: { '': 'Nei', '1': 'Já' } },
      { name: 'price', label: 'Verð', type: 'text', help: 'Valfrjálst, t.d. „990 kr.“' },
    ],
    listColumns: [{ field: 'name', label: 'Heiti' }, { field: 'category', label: 'Flokkur', format: 'option' }, { field: 'in_stock', label: 'Framboð', format: 'option' }, { field: 'status', label: 'Staða', format: 'status' }],
    searchFields: ['name', 'latin'],
    filters: [{ field: 'category', label: 'Flokkur' }, { field: 'in_stock', label: 'Framboð' }],
  },
  {
    key: 'frettir', table: 'news', label: 'Fréttir og tilboð', singular: 'frétt', titleField: 'title', dateField: 'published_at',
    order: 'coalesce(published_at, created_at) DESC', slug: true, status: true, clubSubmit: true,
    publicUrl: (r) => `/frett/${r.slug}`,
    fields: [
      { name: 'title', label: 'Fyrirsögn', type: 'text', required: true, wide: true },
      { name: 'kind', label: 'Tegund', type: 'select', options: { frett: 'Frétt', grein: 'Tilboð' }, staffOnly: true, help: 'Tilboð eru merkt sérstaklega á vefnum.' },
      { name: 'published_at', label: 'Birtingartími', type: 'datetime', help: 'Ef tíminn er í framtíðinni birtist fréttin þá.', staffOnly: true },
      { name: 'image', label: 'Forsíðumynd', type: 'image' },
      { name: 'excerpt', label: 'Inngangur', type: 'textarea', help: 'Stutt samantekt sem birtist í fréttalistum. Ef tómt er byrjun textans notuð.', wide: true },
      { name: 'body', label: 'Texti', type: 'richtext', wide: true },
      { name: 'author', label: 'Höfundur', type: 'text' },
      { name: 'album_id', label: 'Tengt myndaalbúm', type: 'album' },
    ],
    listColumns: [{ field: 'title', label: 'Fyrirsögn' }, { field: 'published_at', label: 'Birt', format: 'datetime' }, { field: 'status', label: 'Staða', format: 'status' }],
    searchFields: ['title', 'body'],
  },
  {
    key: 'vidburdir', table: 'events', label: 'Viðburðir og námskeið', singular: 'viðburð eða námskeið', titleField: 'title', dateField: 'starts_at',
    order: 'starts_at DESC', status: true, clubSubmit: true,
    publicUrl: (r) => `/vidburdur/${r.id}`,
    fields: [
      { name: 'title', label: 'Heiti', type: 'text', required: true, wide: true },
      { name: 'kind', label: 'Tegund', type: 'select', options: { vidburdur: 'Viðburður', mot: 'Námskeið' } },
      { name: 'starts_at', label: 'Hefst', type: 'datetime', required: true },
      { name: 'ends_at', label: 'Lýkur', type: 'datetime' },
      { name: 'location', label: 'Staðsetning', type: 'text' },
      { name: 'reg_deadline', label: 'Skráningarfrestur', type: 'date' },
      { name: 'url', label: 'Tengill á skráningu eða nánari upplýsingar', type: 'url', wide: true },
      { name: 'image', label: 'Mynd', type: 'image' },
      { name: 'attachment', label: 'Skjal (PDF)', type: 'file' },
      { name: 'description', label: 'Lýsing', type: 'richtext', wide: true },
    ],
    listColumns: [{ field: 'title', label: 'Heiti' }, { field: 'kind', label: 'Tegund', format: 'option' }, { field: 'starts_at', label: 'Hefst', format: 'datetime' }, { field: 'status', label: 'Staða', format: 'status' }],
    searchFields: ['title', 'location'],
  },
  {
    key: 'urslit', table: 'results', label: 'Úrslit', singular: 'úrslit', titleField: 'title', dateField: 'date',
    order: 'date DESC', status: true, publicUrl: (r) => `/urslit/${r.id}`,
    fields: [
      { name: 'event_id', label: 'Leikur eða mót úr dagatalinu', type: 'event', wide: true, help: 'Veldu leikinn eða mótið og heiti, dagsetning og grein fyllast út sjálfkrafa. Ef það var ekki skráð í dagatalið skaltu skilja þetta eftir autt og fylla reitina út sjálf/ur.' },
      { name: 'title', label: 'Heiti leiks eða móts', type: 'text', required: true, wide: true },
      { name: 'date', label: 'Dagsetning', type: 'date', required: true },
      { name: 'sport', label: 'Íþróttagrein', type: 'select', options: { '': '—', ...sportOptions } },
      { name: 'body', label: 'Úrslit', type: 'richtext', help: 'Hægt er að líma töflu beint úr Excel inn í ritilinn.', wide: true },
      { name: 'attachment', label: 'Úrslit sem PDF', type: 'file' },
    ],
    listColumns: [{ field: 'title', label: 'Mót' }, { field: 'sport', label: 'Grein' }, { field: 'date', label: 'Dags.', format: 'date' }, { field: 'status', label: 'Staða', format: 'status' }],
    searchFields: ['title', 'sport'],
  },
  {
    // Deildir Flóru (taflan heitir clubs). Formaður deildar getur haft deildaraðgang og uppfært eigin deild.
    key: 'deildir', table: 'clubs', label: 'Deildir', singular: 'deild', titleField: 'name', order: 'name', slug: true, clubOwnRecord: true,
    publicUrl: (r) => `/deild/${r.slug}`,
    fields: [
      { name: 'name', label: 'Heiti deildar', type: 'text', required: true, wide: true, staffOnly: true, help: 'T.d. Körfuknattleiksdeild' },
      { name: 'sports', label: 'Grein', type: 'select', options: { '': '—', ...sportOptions }, staffOnly: true },
      { name: 'logo', label: 'Mynd eða merki', type: 'image' },
      { name: 'abler_url', label: 'Skráning í Abler', type: 'url', wide: true, help: 'Slóð á skráningu deildarinnar í Abler, t.d. https://www.abler.io/shop/hamar/…' },
      { name: 'contact_name', label: 'Formaður / tengiliður', type: 'text' },
      { name: 'email', label: 'Netfang deildar', type: 'email' },
      { name: 'phone', label: 'Sími', type: 'text' },
      { name: 'website', label: 'Vefsíða', type: 'url', wide: true },
      { name: 'facebook', label: 'Facebook', type: 'url', help: 'Slóð á síðu eða hóp deildarinnar' },
      { name: 'instagram', label: 'Instagram', type: 'url' },
      { name: 'tiktok', label: 'TikTok', type: 'url' },
      { name: 'youtube', label: 'YouTube', type: 'url' },
      { name: 'description', label: 'Um deildina', type: 'richtext', wide: true, help: 'Kynning, æfingatímar, æfingagjöld, stjórn og þjálfarar.' },
    ],
    listColumns: [{ field: 'name', label: 'Deild' }, { field: 'contact_name', label: 'Tengiliður' }, { field: 'updated_at', label: 'Uppfært', format: 'datetime' }],
    searchFields: ['name', 'sports', 'contact_name'],
  },
  {
    // Æfingatafla: ein lína fyrir hverja æfingu. Birtist á síðu deildarinnar og í sameiginlegri stundaskrá.
    key: 'aefingar', table: 'practices', label: 'Æfingatöflur', singular: 'æfingu', titleField: 'group_name',
    order: '(SELECT name FROM clubs WHERE clubs.id = practices.club_id), day, start_time, group_name', clubManage: true,
    publicUrl: () => '/aefingar',
    fields: [
      { name: 'club_id', label: 'Deild', type: 'club', required: true, staffOnly: true },
      { name: 'group_name', label: 'Hópur', type: 'text', required: true, help: 'T.d. „Minnibolti“, „5. flokkur kvenna“ eða „Meistaraflokkur karla“' },
      { name: 'age', label: 'Aldur', type: 'text', help: 'T.d. „1.–2. bekkur“, „11–12 ára“ eða „Fullorðnir“' },
      { name: 'gender', label: 'Kyn', type: 'select', options: { '': 'Öll', kk: 'Strákar / karlar', kvk: 'Stelpur / konur' } },
      { name: 'day', label: 'Vikudagur', type: 'select', required: true, options: { '1': 'Mánudagur', '2': 'Þriðjudagur', '3': 'Miðvikudagur', '4': 'Fimmtudagur', '5': 'Föstudagur', '6': 'Laugardagur', '7': 'Sunnudagur' } },
      { name: 'start_time', label: 'Hefst', type: 'time', required: true },
      { name: 'end_time', label: 'Lýkur', type: 'time' },
      { name: 'location', label: 'Staður', type: 'text', help: 'T.d. „Íþróttahúsið“ eða „Sundlaugin Laugaskarði“' },
      { name: 'coach', label: 'Þjálfari', type: 'text' },
      { name: 'abler_url', label: 'Skráning í Abler', type: 'url', wide: true, help: 'Ef tómt er notaður skráningartengill deildarinnar.' },
      { name: 'note', label: 'Athugasemd', type: 'text', wide: true, help: 'Valfrjálst, t.d. „Hefst 8. september“' },
    ],
    listColumns: [{ field: 'group_name', label: 'Hópur' }, { field: 'club_id', label: 'Deild', format: 'club' }, { field: 'day', label: 'Dagur', format: 'option' }, { field: 'start_time', label: 'Hefst' }, { field: 'location', label: 'Staður' }],
    searchFields: ['group_name', 'age', 'location', 'coach'],
    filters: [{ field: 'club_id', label: 'Deild' }, { field: 'day', label: 'Dagur' }],
  },
  {
    key: 'nefndir', table: 'committees', label: 'Stjórnir og ráð', singular: 'stjórn eða ráð', titleField: 'name', order: 'sort, name', dragSort: true,
    fields: [
      { name: 'name', label: 'Heiti', type: 'text', required: true, wide: true },
      { name: 'body', label: 'Fólk og hlutverk', type: 'richtext', wide: true },
    ],
    listColumns: [{ field: 'name', label: 'Heiti' }, { field: 'updated_at', label: 'Uppfært', format: 'datetime' }],
    searchFields: ['name', 'body'],
  },
  {
    key: 'skjol', table: 'documents', label: 'Lög, ársskýrslur og skjöl', singular: 'skjal', titleField: 'title', dateField: 'date', order: 'date DESC',
    fields: [
      { name: 'title', label: 'Heiti', type: 'text', required: true, wide: true },
      { name: 'category', label: 'Flokkur', type: 'select', options: { log: 'Lög og reglur', arsskyrsla: 'Ársskýrsla', fundargerd: 'Fundargerð', eydublad: 'Eyðublað', aaetlun: 'Stefna eða áætlun', annad: 'Annað' } },
      { name: 'date', label: 'Dagsetning', type: 'date', required: true },
      { name: 'file', label: 'Skjal', type: 'file' },
      { name: 'body', label: 'Lýsing eða texti', type: 'richtext', help: 'Ef skjal fylgir birtist textinn sem stutt lýsing undir heiti þess.', wide: true },
    ],
    listColumns: [{ field: 'title', label: 'Heiti' }, { field: 'category', label: 'Flokkur', format: 'option' }, { field: 'date', label: 'Dags.', format: 'date' }],
    searchFields: ['title'],
  },
  {
    key: 'styrktaradilar', table: 'sponsors', label: 'Styrktaraðilar', singular: 'styrktaraðila', titleField: 'name', order: 'sort, name', dragSort: true,
    fields: [
      { name: 'name', label: 'Nafn', type: 'text', required: true },
      { name: 'tier', label: 'Flokkur', type: 'select', options: { adalstyrktaradili: 'Aðalstyrktaraðili', styrktaradili: 'Styrktaraðili', samstarfsadili: 'Samstarfsaðili' } },
      { name: 'logo', label: 'Merki', type: 'image', help: 'Helst SVG eða PNG með gegnsæjum bakgrunni.' },
      { name: 'url', label: 'Vefsíða', type: 'url' },
      { name: 'active_from', label: 'Birtist frá', type: 'date' },
      { name: 'active_to', label: 'Birtist til', type: 'date', help: 'Tómt = ótímabundið' },
    ],
    listColumns: [{ field: 'name', label: 'Nafn' }, { field: 'tier', label: 'Flokkur', format: 'option' }, { field: 'active_to', label: 'Til', format: 'date' }],
    searchFields: ['name'],
  },
  {
    key: 'auglysingar', table: 'ads', label: 'Auglýsingar', singular: 'auglýsingu', titleField: 'title', order: 'slot, title',
    fields: [
      { name: 'title', label: 'Heiti (sést ekki á vefnum)', type: 'text', required: true, help: 'T.d. „Styrktaraðili – vetur 2026“' },
      { name: 'slot', label: 'Auglýsingapláss', type: 'select', options: AD_SLOTS, help: 'Myndin þarf að vera í stærðinni sem plássið gefur upp, eða í sömu hlutföllum. Ef fleiri en ein auglýsing er í sama plássi birtist ein þeirra af handahófi.' },
      { name: 'image', label: 'Auglýsing (mynd)', type: 'image', required: true },
      { name: 'url', label: 'Tengill', type: 'url', help: 'Slóð sem opnast þegar smellt er á auglýsinguna.' },
      { name: 'active', label: 'Birta', type: 'select', options: { birt: 'Já', falin: 'Nei (falin)' } },
      { name: 'active_from', label: 'Birtist frá', type: 'date' },
      { name: 'active_to', label: 'Birtist til', type: 'date', help: 'Tómt = ótímabundið' },
    ],
    listColumns: [{ field: 'title', label: 'Heiti' }, { field: 'slot', label: 'Pláss', format: 'option' }, { field: 'active', label: 'Birt', format: 'option' }, { field: 'active_to', label: 'Til', format: 'date' }],
    searchFields: ['title'],
  },
  {
    key: 'myndasofn', table: 'albums', label: 'Myndasöfn', singular: 'albúm', titleField: 'title', dateField: 'date', order: 'date DESC', slug: true,
    publicUrl: (r) => `/album/${r.slug}`,
    fields: [
      { name: 'title', label: 'Heiti', type: 'text', required: true, wide: true },
      { name: 'date', label: 'Dagsetning', type: 'date', required: true },
      { name: 'event_id', label: 'Tengt mót / viðburður', type: 'event' },
      { name: 'cover', label: 'Forsíðumynd', type: 'image', help: 'Ef tómt er fyrsta myndin notuð.' },
      { name: 'description', label: 'Lýsing', type: 'richtext', wide: true },
    ],
    listColumns: [{ field: 'title', label: 'Heiti' }, { field: 'date', label: 'Dags.', format: 'date' }],
    searchFields: ['title'],
  },
];

export function getType(key: string) {
  return contentTypes.find((t) => t.key === key);
}
