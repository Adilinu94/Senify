# Sammelbefinde Relay — F7 Rest (Stand: 20.11.2026)

Scope: Offline-Navigation-Proof des F7-Rest-Pack (Pass A). Beleg: `.scratch/framer/offline-nav-check.mts` (Proof-Lauf),
`.scratch/framer/offline-nav-result.json` (gemessen `2026-11-19T20:49:05Z`, `pass: true`).

## Beweisumfang: GREEN

- Routen (Sitemap `/`, `/contact/`): `/` → 200, 196 518 B, 32 Links; `/contact/` → 200, 41 304 B, 20 Links. Kritische Routen: 0. (`pass: true`, Assets 75/75, fehlgeschlagen 0 — `offline-nav-result.json`)
- Referenz-Assets 75/75 existieren — fonts `inter-400/500/600.woff2`, `sora-400/500/600/700.woff2`;
  CSS `theme/style-rules/sections/components.css`; `assets/vendor/lenis.min.js`, `assets/page.js`, `_astro/client.DjHPOnZk.js` —
  alle lokal im Build (keine Remote-Referenzen, `?v=`-Suffixe abgeschnitten).

## Sammelbefunde (informativ, keine kritischen Befunde)

- Client-Routes ohne statische Datei: `/blogs`, `/blogs/a-checklist-for-shipping-a-branded-client-portal-in-a-week`,
  `/blogs/custom-domains-done-right-ssl-dns-and-a-seamless-client-handoff`, `/blogs/your-customers-should-never-meet-your-vendors`.
  Client-Routing ohne statische Seite; Vertiefung im Rest (F6/F7-Rest).

## Status — 20.11.2026

- **F7-Rest (Live-Browser-Nachweis `prefers-reduced-motion: reduce`) — gelöst (20.11.).** Live auf relay6: `page.emulateMedia({features:{prefersReducedMotion:"reduce"}})`; `[...document.querySelectorAll("[class*='appear']")]` geprüft: 39/39 `*-appear-*`-Elemente, alle `animationName: none` + `opacity: 1`, 0 `nachMs`-Angaben (Beleg: `reduced-motion-live-relay6-2026-11-20.json`, Script `reduced-motion-live-relay6.mts`).
- **Kritische-Routen-Fehler verhindern `automatisch bestanden`** — visual-settle2/3-Beleg (`buildSettle`: unendlich 0, fehlgeschlagen 0) + runtime-audit-Beleg (`/` und `/contact/`: Verdict `refuted`, keine Konsole-Fehler).

## Rest — offen (F7-Rest-Scheibe)

- Textlink-Hover/Scroll, Embeds, Data-URL-Grafiken, eigene Skripte (F2/F3-Rest-Items).
