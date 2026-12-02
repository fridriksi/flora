# Flóra garðyrkjustöð

Nýr vefur Flóru garðyrkjustöðvar í Hveragerði (floragardyrkjustod.is) með eigin vefumsjón.
Byggður á sama grunni og útliti og nýr vefur Hamars: Cloudflare Workers (Hono), D1-gagnagrunnur og R2-skráageymsla.

Prufuvefur: https://flora-vefur.fridriksi.workers.dev

- **Plöntuskrá:** um 680 plöntur í níu flokkum (sumarblóm, fjölæringar, rósir, lauffellandi tré og runnar, barrtré og sígrænir runnar, ávaxtatré og berjarunnar, klifurjurtir, mat- og kryddjurtir, pottablóm). Leit og síur eftir flokki, birtu, „Til núna“, „Með mynd“ og steinhæðaplöntum. Hver planta á sína síðu (`/planta/<slóð>`).
- **Flokkasíður:** síður undir Plöntur með einingunni `plants` sýna plöntur í flokknum sem heitir sama og slóðin (t.d. `plontur/rosir`). `plontur/tre-og-runnar` sýnir alla fjóra trjáflokkana og `plontur` alla flokka.
- **Opnunartími** er stilltur á einum stað (Forsíða og stillingar) og birtist efst á öllum síðum, á forsíðu og í fæti.
- **Fréttir og tilboð, myndasöfn, síður og valmynd, myndir og skjöl, notendur og breytingasaga:** óbreytt úr Hamarsgrunninum.
- Viðbætur úr Hamarsgrunninum (fréttabréf, umsóknir, aðalfundir, auglýsingar) eru óvirkar en má virkja á `/stjorn/master`.

## Efni af gamla vefnum

Allt efni gamla Wix-vefsins var sótt 1. desember 2026: 18 síður, öll myndasöfn og 333 myndir í fullri upplausn.

- `scripts/wix-export/content.json`: síðugögn Wix (texti, myndasöfn, myndir) í þeirri röð sem þau birtust.
- `scripts/import-wix.py <frumskrár mynda> <úttaksmappa>`: býr til `seed/flora.sql` og minnkar myndir í mest 1600 px.
  Plöntulistarnir (texti í hástöfum með bandstrikum) eru brotnir upp í stakar plöntur, lýsingar („Lýsing / Hæð / Aðstæður“) fara í rétta reiti
  og myndir með heiti í skráarnafni (t.d. `acer.pseudoplatanus.gardahlynur`) eru paraðar við plöntur.
- `scripts/upload-media.mjs <mappa> [--remote]`: hleður myndum í R2 (`flora-media`, lyklar `wix/…`).
- Allar 17 gömlu slóðirnar vísa (301) á nýja staðinn, t.d. `/rosir` → `/plontur/rosir`.

Myndbandið „Innlit í Flóru 2019“ er hýst í Wix Video og náðist ekki. Það þarf að sækja úr Wix-stjórnborðinu og hlaða upp aftur.

## Hlutverk

| Hlutverk | Hverjir | Má gera |
|---|---|---|
| Stjórnandi | Netföng í `ADMIN_EMAILS` | Allt, þar á meðal notendur |
| Ritstjóri | Allir með netfang á `STAFF_DOMAIN` (floragardyrkjustod.is) | Allt efni og síður |

## Þróun

```bash
npm install
cp .dev.vars.example .dev.vars   # setur stjornandi@floragardyrkjustod.is sem stjórnanda
npm run setup                    # býr til gagnagrunn og setur inn efni gamla vefsins
npm run dev                      # http://localhost:8787
```

Myndir eru ekki í Git-safninu. Til að fá þær í þróun: keyra `scripts/import-wix.py` og `node scripts/upload-media.mjs <úttaksmappa>`.

```bash
npm run check   # tegundaprófun (TypeScript)
npm test        # prófar vef og vefumsjón frá enda til enda (þarf `npm run dev` í gangi)
```

## Uppsetning á Cloudflare

Gagnagrunnurinn `flora` og geymslan `flora-media` eru til, með efni og myndum gamla vefsins.

1. Leyndarmál:
   ```bash
   npx wrangler secret put ADMIN_EMAILS    # netföng stjórnenda, komma á milli
   npx wrangler secret put MASTER_EMAILS   # netföng sem sjá /stjorn/master
   npx wrangler secret put LOGIN_KEY       # langur slembilykill; <SITE_URL>/stjorn/lykill?k=… skráir fyrsta stjórnanda inn
   ```
2. Póstur: `RESEND_API_KEY` og `EMAIL_FROM` (innskráningartenglar í pósti).
3. Google-innskráning (valkvætt): `GOOGLE_CLIENT_ID` og `GOOGLE_CLIENT_SECRET`.
4. `npm run deploy`
5. Lénið floragardyrkjustod.is: flytja DNS frá Wix til Cloudflare, tengja lénið við Workerinn og breyta `SITE_URL`. Gæta þarf þess að MX-færslur netfangsins flora@ haldist.
