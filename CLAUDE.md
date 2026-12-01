# Reglur fyrir þetta verkefni

## Deiling á samfélagsmiðlum (Facebook, Messenger o.fl.)

Hver opinber síða verður að sýna mynd þegar henni er deilt. Gættu þess alltaf, líka þegar nýjum síðum eða leiðum er bætt við:

- `render()` í `src/routes/public.tsx` setur `og:image` með **fullri slóð** (`https://…`). Hlutfallsleg slóð (`/media/…`) virkar ekki í Messenger.
- Síða með eigin mynd (frétt, planta, albúm …) sendir hana í `opts.image`. Annars er sjálfgefna deilimyndin `public/img/deila.jpg` (1200 × 630 px) notuð.
- Ekki fjarlægja `og:url`, `og:site_name`, `og:description` eða `twitter:card` úr `Layout` í `src/views/site.tsx`.
- Ef ný síða er búin til utan `render()` þarf hún sömu merki.
- Eftir breytingar: skoða `og:image` í HTML-kóða síðunnar og að myndin svari 200. Facebook geymir gamlar upplýsingar; „Scrape Again“ í Sharing Debugger (developers.facebook.com/tools/debug) sækir þær upp á nýtt.
