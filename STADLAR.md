# Staðlar Flóru: útlit vefsins og vefumsjónarinnar

Vefurinn (floragardyrkjustod.is) og vefumsjónin (/stjorn) nota sömu einingar (hnappa, reiti, töflur, merki) og hegða sér eins.

## Útlit opna vefsins („gróðurhús“)

Opni vefurinn hefur eigið útlit sem er ólíkt vefjum Hamars og HSK. Það er aftast í `site.css` (kaflinn „Útlit Flóru“) og virkar aðeins innan `<body class="site">`:

- **Grunnur:** kremlitur (`--cream`), síðuhaus og fliparöð í `--cream-2`, línur í `--sand`.
- **Litir Flóru:** grænblár (`--blue`, `--blue-dark`), vínrauður (`--navy`) og appelsínugulur (`--green`). Texti á appelsínugulu er `--on-orange`.
- **Letur:** Fraunces í fyrirsögnum, Figtree í texta. Engir hástafir í fyrirsögnum eða valmynd.
- **Form:** bogar eins og gróðurskálinn í merkinu (`--arch`) á forsíðumynd, flokkum og myndum; hylki (`border-radius: 999px`) á hnöppum, flipum og tenglum í fyrirsögnum hluta; stór ávöl horn (`--radius-lg`) á spjöldum.
- Vefumsjónin heldur sínu útliti (dökkgrænblá hliðarvalmynd) og fær ekki þessar reglur.
Allar sameiginlegar reglur eru í **`public/css/stadlar.css`**. Sú skrá er hlaðin síðast á báðum stöðum, á eftir `site.css` og `admin.css`, svo hún ræður.

Lifandi sýnishorn af öllum einingum er á `/stjorn/stadlar` (aðeins master).

## Reglur

1. **Litir, letur og stærðir eru aðeins skilgreind í `stadlar.css`** (`:root`). Ekki setja föst litagildi (`#3672d3` …) í `site.css`, `admin.css` eða `style=""`. Notaðu táknin (`var(--blue)` …).
2. Nýjar einingar (hnappar, reitir, töflur, merki) nota klasana hér að neðan. Ekki búa til nýja útgáfu af hnappi eða fellilista.
3. Sama atriði heitir það sama á vefnum og í vefumsjón (t.d. „Deild“, „Dagur“, „Kyn“, „Leit“, „Öll ár“).

## Litir

| Tákn | Gildi | Notkun |
|---|---|---|
| `--blue` | #0d7a77 | Grænblár Flóru: tenglar, hnappar, virkt val |
| `--blue-2` | #095f5c | Tengill þegar bendill fer yfir, fókushringur |
| `--blue-dark` | #0a5654 | Dökkgrænblár: fyrirsagnir, borðar, fótur |
| `--navy` / `--navy-2` | #7a1a3a / #5c1129 | Vínrauður Flóru (í vefumsjón dökkgrænblár #0a4846): fyrirsagnir hluta, spjöld |
| `--green` | #f6a623 | Appelsínugulur Flóru (áherslur, línur, merki „Til núna“) |
| `--ink` | #1c2422 | Meginmál og fyrirsagnir |
| `--muted` | #5a6764 | Aukatexti, hjálpartexti |
| `--line` | #e2ebe9 | Línur og rammar |
| `--tint` | #e3f1ef | Ljós flötur, haus taflna |
| `--bg` | #f5f8f7 | Bakgrunnur vefumsjónar |
| `--control-border` | #cfdedb | Rammi um reiti og fellilista |
| `--ok`, `--warn`, `--danger` (+ `-bg`, `-line`) | | Staða: birt / bíður / villa |
| `--green-dark` | #d98f12 | Dekkri appelsínugulur |
| `--cream` / `--cream-2` / `--sand` | #fbf7ef / #f3ebdc / #e6d8bf | Opni vefurinn: grunnur, síðuhaus, línur |
| `--blue-tint` | #e8eefc | Ljósblár flötur: valið atriði, dregið yfir |
| `--on-dark` / `--on-dark-muted` | #e3ecfb / #b6cbef | Texti á bláum eða dökkum fleti (haus, fótur, valmynd vefumsjónar) |

## Letur

- **Fyrirsagnir:** `var(--display)` = Montserrat, 700, **ekki hástafir** (nema í hnöppum).
- **Meginmál:** `var(--body)` = Inter. Vefurinn 17 px, vefumsjón 16 px (þéttari).
- **Hnappar:** Montserrat, 700, HÁSTAFIR, bil `.03em`.
- Tölur í töflum: klasinn `num` (jafnbreiðar tölur, hægrijafnaðar).
- Dagsetningar alls staðar á forminu **27. nóvember 2026** (`dateLong`) og **27. nóvember 2026 kl. 13:00** (`dateTime`) úr `src/lib.ts`.

## Stærðir og horn

| Tákn | Gildi | Notkun |
|---|---|---|
| `--control-h` | 44 px | Hæð reita, fellilista og hnappa (snertiflötur) |
| `--control-h-small` | 34 px | `.btn.small` í línum taflna |
| `--radius` | 10 px | Spjöld, myndir, kassar (`.panel`) |
| `--radius-control` | 8 px | Reitir, fellilistar, skilaboð |
| `--radius-small` | 4 px | Smáatriði: smámyndir, lyklar (`kbd`), litlir táknhnappar |
| `--radius-pill` | 999 px | Hnappar, merki (`.pill`, `.kind-tag`), flögur |
| `--filter-width` | 12 rem | Breidd fellilista í síuröð |

## Tenglar

- Litur `--blue`, `--blue-2` þegar bendill fer yfir.
- Tenglar inni í texta eru með daufa undirstrikun sem skerpist við bendil.
- Tenglar í listum og töflum eru án undirstrikunar (feitletraðir í fyrsta dálki).
- Stakir tenglar utan texta („Nánar um …“, „Öll úrslit“, „Allir leikir“) nota `.more`: feitletraðir, ör (`chevronRight`) á eftir, undirstrikun aðeins þegar bendill fer yfir.
- Texti sem opnast á sömu síðu (`<details>`, t.d. „Nánar um námskeiðið“) er eins, nema örin vísar niður (`chevronDown`) og snýst þegar hann opnast. Ekki þríhyrningur vafrans.
- Fókus: 3 px hringur í `--blue-2` (`:focus-visible`) alls staðar.
- **Slóð (brauðmolar) í vefumsjón:** `<p class="crumbs">` fyrir ofan `h1`, liðir aðskildir með „ / “. Tenglar eru daufir (`--muted`) án undirstrikunar og verða bláir og undirstrikaðir við bendil. Síðasti liðurinn (síðan sjálf) er ekki tengill.
- **Tillögulistar við textareit** (t.d. þjálfarar, staðir, starfsheiti): `<input list="…">` með `<datalist>`. Vefumsjónin (`admin.js`) sýnir listann sjálfkrafa sem `.combo-list` í sama útliti og fellivalmyndir, ekki innbyggða lista vafrans.
- **Fellivalmyndir** (notandavalmynd, „Aðgerðir“): liðir eru dökkir (`--ink`) án undirstrikunar, ljós bakgrunnur og blár texti við bendil. Eyðing er rauð. Í vefumsjón: `<details>` með `.menu-items` og `button.linklike` eða `a` í hverjum lið.

## Hnappar

| Klasi | Útlit |
|---|---|
| `.btn` | Blár, hvítur texti (aðalaðgerð: Vista, Skrá, Sía) |
| `.btn.ghost` | Hvítur með bláum ramma (aukaaðgerð: Hætta við) |
| `.btn.danger` | Hvítur með rauðum ramma (Eyða) |
| `.btn.small` | Lægri hnappur, t.d. í töflulínum |

Ein aðalaðgerð (`.btn`) á hverju formi; aðrar eru `.ghost`.

Í vefumsjón (innan `.admin`) eru hnappar og reitir þéttari: hæð 40 px (`.small` 32 px), meginletur (Inter) 600 með venjulegum há- og lágstöfum. Á vefnum eru hnappar 44 px, Montserrat og HÁSTAFIR.

## Reitir og fellilistar

- Textabox stækka aðeins niður á við (`resize: vertical`) og aldrei út fyrir dálkinn sinn.

- Allir reitir, fellilistar og textasvæði eru 44 px há, með 1 px ramma (`--control-border`), 8 px horn og hvítan grunn.
- Fókus: blár rammi og ljós blár hringur.
- Fellilistar hafa sömu bláu örina alls staðar (ekki útlit vafrans).
- Merking (`<label>`) er **fyrir ofan** reitinn, feitletruð (600), og tengd með `for`/`id`.
- Hjálpartexti undir reit: `.help` (grár, minni).
- Reitir og fellilistar inni í töflum (`.tbl`) hafa sama útlit en eru lægri (34 px, eins og `.btn.small`).

## Síuröð (leit og fellilistar fyrir ofan lista)

Eins á vefnum og í vefumsjón:

```html
<form class="filter-row">               <!-- vefumsjón: class="toolbar filter-bar" -->
  <div class="filter-field">             <!-- vefumsjón: class="fb-field" -->
    <label for="q">Leit</label><input id="q" name="q" type="search" />
  </div>
  <div class="filter-field"><label for="d">Deild</label><select id="d" name="deild">…</select></div>
</form>
```

- Röð: **Leit** fyrst, svo fellilistar (Deild, Dagur/Ár, Kyn/Staða).
- Leitarreitur er breiðari (22–34 rem); fellilistar jafnbreiðir (`--filter-width`).
- Fyrsti valkostur fellilista er „Allar deildir“, „Allir dagar“, „Öll ár“, „Allar stöður“ o.s.frv.
- Fellilistar sía strax (`data-autosubmit` í vefumsjón, sjálfvirkt á vefnum); hnappur má fylgja.
- Í síma fer hver reitur í sína línu.

## Dálkar

- Form: `.form-grid` = tveir jafnbreiðir dálkar (bil 18 × 22 px), einn dálkur undir 700 px. Reitur yfir báða dálka: `.field.wide`.
- **Allt efni nær út í hægri brún.** Á vefnum er hámarksbreidd efnis `--wrap` (1160 px, sama og haus; rúmar þrjá dálka í línu) á öllum síðum og undirsíðum, líka hjá deildum. Í vefumsjón nær efnið yfir allan aðalhlutann við hlið valmyndarinnar. Dálkar, spjöld, listar, töflur, felliköflar og form fá aldrei minni hámarksbreidd.
- Þetta gildir líka um nýjar síður: ekki setja `max-width` á ílát, dálka eða lista (hvorki í CSS né `style=""`).
- Þetta gildir líka um texta: málsgreinar, inngangstexti (`.lead`), hjálpartexti og textalistar ná alveg út í enda. Engin hámarksbreidd á texta.
- Einu undantekningarnar eru leitarreitir (`filter-field`/`fb-field` með leit) og texti ofan á mynd í borða (hero).
- Tveir hlutar hlið við hlið (t.d. Næst á dagskrá og Nýjustu úrslit): `.club-two` á vefnum, einn dálkur undir 900 px.

## Fyrirsagnir á deildarsíðum

- `h1`: heiti deildar í borða. `h2.club-sub-title`: heiti flipa (Æfingatafla, Stjórn …). `h3`: kaflar innan flipa (Barna- og unglingaráð, Þjálfarar hópa, Á dagskrá), allir 1,25 rem.
- Kafli er aldrei stærri en heiti flipans.

## Töflur

- `.tbl` (vefumsjón), `.list-table` og töflur í `.prose` (vefur) eru eins: haus með `--tint` grunni, feitletraður 0,88 rem; línur 10 × 12 px með línu á milli.
- Tölur: `class="num"`. Breiðar töflur skrunast lárétt í síma (líka töflur inni í texta síðna).
- Listar eftir árum í texta (t.d. viðurkenningar): `<table class="arlisti">` með dálkunum Ár, Nafn og valfrjálst þriðja dálki (Grein, Flokkur). Dálkabreiddir eru eins í öllum töflum síðunnar og taflan skrunast ekki í síma. Mánaðalistar (t.d. dósalisti) fá `class="arlisti manudir"` með breiðari fyrsta dálki. Ekki nota `<br>`-runur með feitletruðu ártali.

## Merki og skilaboð

- `.pill` (vefumsjón) og `.kind-tag` (vefur): ávöl merki, 0,78 rem feitletrað. Staða: `.published` (grænt), `.pending`/`.draft` (gult), `.rejected` (rautt).
- Skilaboð: `.flash.ok` / `.form-ok` (grænt), `.flash.err` / `.form-error` (rautt).

## Gluggar og spjöld

- **Skjal í glugga** (Lög og skjöl): skjal með texta (`documents.content`) opnast í `<dialog class="doc-dialog">` á listasíðunni. Tengillinn vísar á `/skjal/:id` svo hann virkar án JavaScript og má deila. PDF opnast í sama glugga á breiðum skjá. Frumskjalið má alltaf sækja. Í síma fyllir glugginn skjáinn. Bakgrunnur glugga er `var(--backdrop)`.
- **Skjalalistar í texta:** listi (`<ul>`) þar sem hver liður er einn tengill á skjal (PDF, Word, Excel, PowerPoint) birtist sjálfkrafa eins og listinn í Lög og skjöl: skjalatákn, heiti og skráargerð (`.link-list.file-list`). PDF opnast í skjalaglugganum á breiðum skjá. Í ritlinum er nóg að setja tenglana í venjulegan punktalista.
- **Valspjöld** í vefumsjón (`.type-grid` > `.type-card`): tákn, heiti og ein til tvær línur af skýringu. Notuð þegar velja þarf tegund áður en form opnast, t.d. „Ný síða“.
- **Spjöld í texta** (vefur, efni úr ritli): `<div class="cards">` með `<div class="card">` fyrir hvert atriði: valfrjáls tala `<p class="card-stat">50%<span>skýring</span></p>`, `<h3>` heiti, texti eða listi og valfrjáls neðanmálslína `<p class="card-note">`. Dæmi: sjóðir á Styrkir og umsóknir.
- **Aðgangssvæði** (`.chips` > `.chip`) sýna hvaða svæði hlutverk nær yfir.

## Heiti hópa og flokka

Heiti hópa á vefnum (líka hópa úr Abler, sem eru endurnefndir undir Abler → Hópar á vefnum) eru samræmd milli deilda:

- Snið: **flokkur, kyn, aldur í sviga**, t.d. `7.–8. flokkur drengja (10–11 ára)`, `9.–10. flokkur stúlkna (14–15 ára)`.
- Kyn: `drengja`, `stúlkna`; blandaðir hópar án kyns, t.d. `7. flokkur (7–8 ára)`. Fullorðnir: `Meistaraflokkur karla`, `Meistaraflokkur kvenna`.
- Hópar sem eru ekki flokkar (krílar, fimleikahópar, sundhópar, almenningsíþróttir) halda sínu heiti með aldri í sviga, t.d. `Krílakarfa (5–7 ára)`.
- Bil: hálfstrik (–) milli talna, punktur á eftir raðtölu og bil á undan „flokkur“. Ekki ár, önn eða tímabil í heiti (ekki „Vor 2025“); gamlir hópar eru faldir.

