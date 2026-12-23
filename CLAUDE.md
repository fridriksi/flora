# Reglur fyrir þetta verkefni

## Deiling á samfélagsmiðlum (Facebook, Messenger o.fl.)

Hver opinber síða verður að sýna mynd þegar henni er deilt. Gættu þess alltaf, líka þegar nýjum síðum eða leiðum er bætt við:

- `render()` í `src/routes/public.tsx` setur `og:image` með **fullri slóð** (`https://…`). Hlutfallsleg slóð (`/media/…`) virkar ekki í Messenger.
- Síða með eigin mynd (frétt, planta, albúm …) sendir hana í `opts.image`. Annars er sjálfgefna deilimyndin `public/img/deila.jpg` (1200 × 630 px) notuð.
- Ekki fjarlægja `og:url`, `og:site_name`, `og:description` eða `twitter:card` úr `Layout` í `src/views/site.tsx`.
- Ef ný síða er búin til utan `render()` þarf hún sömu merki.
- `robots.txt` má aldrei loka á forskoðunarvélar (`facebookexternalhit`, `Twitterbot` o.fl., sjá `PREVIEW_BOTS` í `public.tsx`). Þær virða robots.txt og án aðgangs birtist aðeins slóðin, líka á prufuléninu.
- Eftir breytingar: skoða `og:image` í HTML-kóða síðunnar og að myndin svari 200. Facebook geymir gamlar upplýsingar; „Scrape Again“ í Sharing Debugger (developers.facebook.com/tools/debug) sækir þær upp á nýtt.

## Staðlar í útliti (vefur og vefumsjón)

Vefurinn og vefumsjónin nota sömu staðla. Lestu `STADLAR.md` áður en þú breytir útliti eða býrð til nýja síðu.

- Litir, letur, stærðir, hnappar, reitir, fellilistar, síuraðir, töflur og merki eru skilgreind í `public/css/stadlar.css`. Hún er hlaðin síðast í báðum útlitum.
- Ekki setja föst litagildi eða nýjar útgáfur af hnöppum eða reitum í `site.css`, `admin.css` eða `style=""`. Notaðu tákn eins og `var(--blue)` og klasana úr staðlinum.
- Breidd: allt efni nær út í hægri brún (`--wrap` á vefnum, allur aðalhlutinn í vefumsjón) á öllum síðum, líka nýjum. Það á líka við um texta (málsgreinar, inngangstexta, hjálpartexta). Ekki setja `max-width` á ílát, dálka, lista, form eða texta.
- Slóð (brauðmolar) í vefumsjón er alltaf `<p class="crumbs">` með „ / “ á milli, og fellivalmyndir nota `<details class="menu">` með `.menu-items`. Ekki búa til nýja útgáfu (t.d. `class="muted"` með „›“).
- Þegar eitthvað nýtt er smíðað: nota alltaf fyrirliggjandi klasa úr staðlinum og bera saman við `/stjorn/stadlar` áður en því er skilað.
- Síuröð: merking fyrir ofan hvern reit og leit fyrst. Á vefnum er notað `filter-row`/`filter-field`, í vefumsjón `toolbar filter-bar`/`fb-field`.
- Sýnishorn af öllu er á `/stjorn/stadlar` (aðeins master).
