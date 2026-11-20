# Ungetestete Zustände — F7-Rest, 20.11.2026

Offene Zustände der Routen, die die F7-Audits nicht liefern konnten; je Zeile: Zustand, Beleg, Grenze des Belegs.

- **Marquee, relay7** — Point-verification: Marquee-Positionen sind point-verglichen (gleiche Größe, keine size-Mismatches) (Beleg: `.scratch/framer-live-2026-11-09/visual-settle3-2026-11-11/result.json`). Grenze: Marquee-Zustand beim Scrollen/Under load und Full-Page-Screenshot bei Marquee-Ausgang unbekannt — visual-settle3 paddelt echte Scroll-Zustände, Full-Page bei Marquee unverifiable (Grenze visual-settle3 — Issue 06, Roadmap L154). Zugeordnet: Issue 06.
- **Full-page animierte Zustände (allgemein)** — `visual-settle2/3` endliche Animationen werden vor jedem Bild abgeschlossen; unendliche pausiert (Grenze — visual-settle2 result.json meta). Zustände während der Performance/Neulade-Phase (F2/F3) nicht gemessen.
- **Textlink-Hover** — nicht bewirkungsfähig (0 `:hover`-Regeln in den Builds) — F5-Rest 20.11., Beleg `.scratch/framer/f5-scenarios-relay7-2026-11-20.json`.
- **Eigene Skripte** — `assets/vendor/lenis.min.js` (Lenis 1.3.26, Vendor-Bundle) + `assets/page.js` (own runtime — GSAP-`quickTo`-Hover-Behaviors für `magnetic-button`/`tilt-card` auf `a, button` und Cards; sonst kein JS-Hover). Beleg: `.scratch/framer/runtime-audit-relay6-2026-11-19.json` (Signale `own-motion-loader`, `script-inspected`). Framer-Host-Abhängigkeiten (Bilder/Schriften/CSS der Routen) als offene Frage führbar (runtime-audit-Skript docstring L11) — nicht belegt.
