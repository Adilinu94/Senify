# SKILL: Framer-Site → natives HTML

Ziel: eine Site, die auf framer.app läuft (SSR-HTML + Unframer-MCP + Framer-Laufzeit),
als reines statisches HTML/CSS/JS nachbauen — ohne Framer-Abhängigkeiten.
**Konvention (alle Framer-Projekte):** Ausgabe-Verzeichnis `Repos/<projektname>-html/` (Beispiele: `Repos/gelaf-html/` für `numerous-course-813590.framer.app`; `Repos/chocolate-html/` für `chocolate-attributes-385353.framer.app`). Live-Diff-Ziel: Rep-Top (1440, Dark-Theme beachten): Gelaf ~6 %, Chocolate ~1.6 %.

## Wann anwenden
Wenn ein Framer-Projekt in natives HTML konvertiert werden soll und Folgendes benötigt wird:
Visuellen Vergleich (Screenshot Live vs Replica), Textinhalt, DOM-Struktur, Interaktionen.

## Werkzeuge im Senify-Workspace

- **Playwright** (`node_modules/playwright` im Workspace-Root) — Browser-Automatisierung, DOM-Inspektion, Screenshots, Skripte in eigener Datei laufen.
- **cheerio** (`node_modules/cheerio` im Workspace-Root) — DOM-Parsing/Manipulation (SSR-Text, Style-Extraktion).
- **pngjs + pixelmatch** (`node_modules/` im Workspace-Root) — Screenshot-Analyse (siehe Pitfall: pixelmatch-Import liefert Broken; manuelle Diff verwenden, siehe `compare4.mjs`).
- **Unframer-MCP** — per HTTP (falls nicht als MCP registriert: direkt `curl`/`node` POST an die MCP-URL, siehe `mcp.mjs`), oder als registriertes MCP.
- **Node-Skripte**: eigene Datei pro Schritt im Command Code-Scratchpad (Pattern: `const { chromium } = await import('playwright');`).

## Pipeline

### 1. SSR-HTML holen
```
curl https://numerous-course-813590.framer.app/ -o live.html
```

### 2. MCP-Extraktion
- Root-Node: `getNodeXml` mit der Root-Node-ID aus der SSR-HTML (`<div id="main" ...>` → NodeId).
- Per Komponente: `getNodeXml(nodeId)` — Namen aus `data-framer-name`-Attributen sind nicht eindeutig; bevorzugt bei Namens-Duplikaten die Tool-IDs.
- Komponenten-IDs sammeln (`fetch-all.mjs`).
- Appear-Animationen: `#__framer__appearAnimationsContent` (`snippets.mjs`) + breakpoints-Scripts.
- Page-Bundles (`framer.*.mjs`): Scroll/Parallax-Keyframes per Breakpoint (`findkey2.mjs`, `__framer__transformTargets`).

### 3. Assets extrahieren
- `build.mjs`: Cheerio-Parse von `live.html` → `index.html` (Elementstruktur mit `framer-v-*`-Varianten, `framer-*-container`-Klassen, `hidden-*`-Varianten, `data-framer-name`) + `assets/css/styles.css` (extrahierte Inline-Styles und `<style>`-Blöcke).
- `urls-img.txt` + `download-assets.mjs`: alle IMG-URLs lokal nach `assets/img/<original-name>` herunterladen; bei 404/Fallback originale framer-URLs (`framer.app`/`framerusercontent.com`) ebenfalls lokal sichern.
- **Fonts CAUTION**: `assets/fonts/` liefert 67 woff2-Dateien. Der CSS-Link lebt in `assets/css/` → `url(assets/fonts/X)` auflöst sich zu `assets/css/assets/fonts/` (falsch). Rewrite zu `url(../fonts/X)` in `styles.css` + `extra.css` (`fix-fonts.mjs`, Pattern `url(assets/fonts/` → `url(../fonts/`). Ohne Rewrite: ERR_FILE_NOT_FOUND für 4 Schriftdateien (Gelaf: `7AHDUZ4A7LFLVFUIFSARGIWCRQJHISQP.woff2`, `UjlFhCnUjxhNfep4oYBPqnEssyo.woff2`, `KFIAZD4RUMEZIYV6FQ3T3GP5PDBDB6JY.woff2`, `GrgcKwrN6d3Uz8EwcLHZxwEfC4.woff2`).

### 4. Interaktionen re-implementieren (`main.js`)

1. **Scroll-Reveal**: `[data-init]` → `IntersectionObserver` (threshold 0.15, rootMargin `-8%`) → `.revealed`.
2. **Word-by-word Reveal**: `[data-word-init]`-Elemente gruppieren via `closest('[data-framer-component-type="RichTextContainer"]')` oder `parentElement` → IO (threshold 0.3) → pro Wort `transitionDelay (j*0.06)s` + `.revealed`.
3. **ImageDrop-Covers**: `.framer-v2NSn figure.framer-2scb3f` → `.dropped` (IO threshold 0.2).
   - **Pitfall ImageDrop-Base**: Live-Matching — Covers bei Ruhe = `perspective(1200px)` (kein Lift). Replica-Default (alte Extraction) hat den Lift (`translateY(-267px) scaleY(0.794)`) → About-Bilder erscheinen lifted/missing (Gelaf: Cover-Transform `matrix3d(1, 0, 0, 0, 0, 0.794, 0, 0, 0, 0, 1, -0.000833, 0, -267, 0, 1)`, img y≈1172 h≈187 vs Live y=1390 h=236). Fix: `extra.css` Base-Rule → `transform: perspective(1200px)`; `.dropped`-Regel bleibt `perspective(1200px)`. Verifikation: `about13.mjs` — replica About-Imgs `[351,1390,239,236]`, `[600,1390,239,236]`, `[850,1390,239,236]` (identisch mit Live).
4. **Rolling Hover**: `p[class*="rolling-text-inner-"]` → Spans über `translateY(calc(-1 * --line-height-abs))`, Stagger `i*0.035s`, `0.55s cubic-bezier(0.22, 1.4, 0.36, 1)`; Height 0→auto beim Hover.
5. **Parallax (Team)**: `parClasses`-Klassen (`framer-ft9rwi-container`, `framer-gbxh27-container`, …), Anchor `#team`, per-Breakpoint-Maps `DESK`/`TAB` (gelblich gemessen mit Playwright: z.B. `'Image 6': [535, 400]`, `'Image 4': [-535, 380]`), `t = clamp((scrollY + vh - anchorTop)/vh)` → `translate(-50%, -50%) translate(tx, ty)`.
6. **Marquee**: `ul` mit `getComputedStyle(u).gap === '60px'` und `figure` darin → Duplikate anhängen für nahtlose Schleife (`period = items[k].innerHTML === items[0].innerHTML`), `setWidth = items[period].offsetLeft - items[0].offsetLeft`, RAF-Scroll `x -= 50*dt`, Pause `mouseenter/leave` auf closest `section`/parent.
   - **Pitfall About-UL-Marquee**: Live About UL: `kids=28`, transform 0; Replica: `kids=14`, transform `translateX(-176.655)` — Marquee-Dup/Phase unterscheidet sich (JS-`tickerUl` = erstes `ul` mit gap 60px + figure; Dup via `innerHTML`-Vergleich; `x` rastet bei `x <= -setWidth` auf 0 zurück). Kein klares Bug — bei Diff-Check Proben (`about12.mjs`: UL kids + tr).
7. **FAQ-Accordion**: `.framer-z99ey` Items; offen: `framer-v-1tt6y1u`; geschlossen: `framer-v-y0vxup`; `data-framer-name` "Desktop - Open/Closed"; WAAPI `answer.animate` Height-Shapr `fromH→toH`, `cubic-bezier(.22,1,.36,1)`; Icon `.framer-na607s-container` → `rotate(180deg)`.
8. **Mobile-Menu**: `phoneNav = nav.framer-1JBso.framer-v-15538ep` (Live-Verifikation: `document.querySelectorAll('nav').length === 1` bei 390 px); `setMenu(o)`: `framer-v-15538ep`/`framer-v-1n4189e` auf Nav, `framer-v-16ei5rp`/`framer-v-u5gs6i` auf Button (`.framer-GweWl`), `data-framer-name` "Phone"/"Phone Open"; Menupunkte setzen Menu zurück.
9. **prefers-reduced-motion**: `reduce`-Flag über `matchMedia('(prefers-reduced-motion: reduce)').matches`; IO/RAF/WAAPI/Scroll-Handler falls offensichtlich; `defer` auf `main.js`.
10. **Hero-Light-Badge (Live-only)**: Live zeigt den "Made with Framer"-Badge: `div#__framer-badge-container` @ [0,822,1440,78] (Name `null`) mit A `Light` @ [1280,842,140,38] → Backdrop (D, `framer-13yxzio`) @ [1281,843,138,36], Content (D, `framer-19yaanm`) @ [1291,853,119,16] → Logo (D, `framer-hcsc7 framer-e50co`) @ [1291,851,12,20], Text (D, `framer-g7oZR framer-1um7t9d`) @ [1313,856,97,10], + Bottom (D, `framer-j4ugry`), Border (D, `framer-jnuwbw`). **REPLICA: MISSING** — CSS-Classes (`framer-6jWyo` etc.) sind in `styles.css`/`extra.css` MISSING. Einschätzung: kompletter Badge, nicht einzelne "drei Bilder" — wenn wichtig: Markup via `about16.mjs` (`bar.outerHTML`) extrahieren und Badge-CSS aus Live holen. Verifikation: `about14.mjs` — Live-Band y780–900 (Light/Backdrop/Content/Logo/Text/Border) vs Replica-Band (leer).

### 5. HTML-Anfangszustände setzen (`patch2.mjs`)
- Reveal-Container: `opacity`/`transform`-Rauschen aus Inline-Styles streichen, `data-init` setzen.
- `data-word-init`-Spans identifizieren (CSS kennt `[data-word-init]`), `data-init` für `html` ergaBasic-Script.

### 6. Verifikation (`verify.mjs` + Extrastripes)

**Browser-Load**: 0 `console-error`, 0 `pageerror`, 0 `requestfailed` (Nach Font-Fix: Probe-Output hat keine `[failed]`-Zeilen).

**Browser-Interaktionen** (pattern: evaluate → wait → assert):
- FAQ: ein geschlossenes Item (`framer-v-y0vxup`) klicken → `framer-v-1tt6y1u`, `.framer-1bwbrjx` animiert auf (~41.6 px), Icon rotiert.
- Parallax: `#team` in Sicht → Transform `translate(-50%, -50%) translate(535px, 400px)` (match Live).
- Rolling Hover: `mouseenter` auf `a.framer-CHf9f` → Span-Transform `translateY(calc(-120px))`.
- Marquee: `moved: true`, `li: 14`.
- About-Sektion: Covers/Imgs `[351,1390,239,236]`, `[600,1390,239,236]`, `[850,1390,239,236]` (identisch mit Live) — Beleg `about13.mjs`.
- Phone Menu: `nav.framer-v-15538ep` → `framer-v-1n4189e`, `data-framer-name: "Phone Open"`.

**Screenshot-Diff Live vs Replica** (`compare4.mjs`, manuelles Diff in pxthreshold 10 — pixelmatch liefert Broken-0; akzeptierte Bracket: rep-top 4.13 %, rep-full 6.45 %):
- Diff-Regionen bei Gelaf: Hero-Headline (y 37–150), Events-Sektion (y ~3600–5100), Blogs-Sektion (y ~10300–10900), Hero-rechte-Seite (y 750–900). Sonstiges: About-UL-Marquee-Phase, Hero-Light-Badge (Live-only, missing in Replica).
- Ursachen: original-Bilder vs framer-optimierte, Schrift-AA, Animations-Timing.

**Text-Diff** (`textdiff.mjs`): Multiset-Vergleich von `[data-framer-name]|tag|text` Live vs Replica → MISSING/EXTRA-Listen reviewen.

## Chocolate-Importtest (12.11.2026) — Learnings für alle Projekte

Beleg: Chocolate-Project `chocolate-attributes-385353.framer.app`, "Astra — People Operations Platform", Root-Sitemap, 9 Seiten, Seite "Security Certification Grid" in About, "Trusted Companies Logo Ticker", Kontaktseite.

**Reproduzierbarkeit (24.11.2026):** Die unten genannten Chocolate-Skripte (`verify-chocolate.mjs`, `probe-rep-fail-chocolate.mjs`, `textdiff-chocolate.mjs`, `build-chocolate.mjs`, `patch-chocolate.mjs`, `compare4-chocolate.mjs`) fehlen in beiden Repositories. Die Werte bleiben historische lokale Messergebnisse, kein aktuell reproduzierbares Gate.

- **Dark-Theme-Match (Pitfall):** Chocolate rendert Im Live dunkel (Body-Bg `rgb(15,14,13)`, Navs dunkel). Replica baut Standardhell (`body #fafaf9`). Fit:
  1. `patch-chocolate.mjs` hängt an `Repos/chocolate-html/assets/css/styles.css` den Theme-Match-Block (`html body { background-color: rgb(15, 14, 13); }` + Nav-Regeln `nav[data-framer-name="hero page header"]`, `nav[data-framer-name="Phone"]`).
  2. Rep-Screenshots mit `emulateMedia({ colorScheme: 'dark' })` erstellen (Live-Screenshots sind dunkel — der headless-Browser rendert Standardhell).
  Ergebnis: rep-top vs live-top **1.55 % Diff** (vorher 69 %), rep-full 6.09 % (vorher 90 %).
- **Badge (Made with Framer):** Im Live sichtbar: `div#__framer-badge-container` → `a.Light` @ [1280,842,140×38] (Live-Browser Dark; Bar @ [0,822,1440,78]). Build-Treiber (`build-chocolate.mjs`) behält den Container. Patch (`patch-chocolate.mjs`): `a.Light` → `position: fixed; right: 20px; top: 842px; width: 140px; height: 38px;` (Viewport-relativ; Chocolate @1440 messbar), `Backdrop` → `absolute; left:1px; top:1px; 138×36`, inner `p` → `position: static` (Live-Settled).
- **Security Certification Grid Dup (Pitfall):** Live: 3× `Security Section` (vis) + 1 unsichtbares unnamtes D-`EU dataresidency`; Replica hat 2 D-Duplikate. Patch-Regel (`patch-chocolate.mjs`): alle unsichtbaren unnamten D-Kinder mit Text `EU dataresidency` bis auf 1 remove (Live-Parity).
- **Historische Verifikationsbelege Chocolate:** `verify-chocolate.mjs`: `PHONE MENU: {"navName":"Phone Open","navHasOpen":true,"toggleName":"Open","toggleHasOpen":true,"menuKids":3}`, `ERRORS: []`. `probe-rep-fail-chocolate.mjs`: 0 `[failed]`, 0 `[console-error]`. `textdiff-chocolate.mjs`: `MISSING: 0, EXTRA: 0`.
- **Screenshot-Zustand:** rep-phone vs live-phone 4.20 %, rep-phone-menu vs live-phone-menu 4.30 % (mit Dark-Emulation). rep-phone vs rep-phone-menu 41 % — erwartet: Menu öffnet.

## Artifacts (Projektordner)

```
index.html                    # SSR-Struktur (framer-v-*-Varianten, data-framer-name, ...)
assets/css/styles.css         # extrahierte Inline-Styles
assets/css/extra.css          # Replica-Interaktionslayer (Reveal/Parallax/FAQ/…)
assets/js/main.js             # Interaction-Layer (Reveal/IO, FAQ, Marquee, Mobile-Menu, …)
assets/img/*                  # lokale Images (Original-Namen)
assets/fonts/*.woff2          # 67 lokale Fonts
SKILL.md                      # dieses Dokument
```

## Verifikationsbelege (Gelaf, 2026-11-22)

- `verify.mjs`: `FAQ: {nowOpen:true, answerH:41.59, icon: rotate(180deg)}`; `PARALLAX: translate(535px, 400px)`; `ROLLING: translateY(calc(-120px))`; `TICKER: moved=true li=14`; `PHONE MENU: framer-v-1n4189e "Phone Open"`; `ERRORS: []`.
- `probe-rep-fail.mjs`: 0 `[failed]` Ressourcen (nach Font-Path-Fix).
- `layoutinv2.mjs`: Diff-Report Live vs Replica (546 DIFF-Zeilen, hängt der Sho-Korrektur).
- `textdiff.mjs`: MISSING/EXTRA-Listen, hängt auf Review.

## Pitfalls & Gotchas (Lessons Learned)

1. `element.closest('a')` → `null` guard; dann `TypeError` (live phone nav hat nur Logo-Link als A, aber kein Menü-Toggle wie Docs vermuten).
2. Live: `nav` bei 390 px = 1 Element (Phone) — nicht per `nav[0]` annehmen.
3. Cheerio normalisiert style-Attribute (`gap: 60px` → `gap:60px`); CSS-Datei-Relativpfade (`assets/fonts/` in `assets/css/` → `../fonts/`).
4. `pixelmatch` aus `Senify/node_modules` liefert für alle Paare 0 → mit manuellem Diff (`compare4.mjs`) arbeiten.
5. Word-Spans haben vorhergehendes `opacity:0.001`/`blur` noise; via IO `.revealed` (`html.js-anim [data-init]`-Regeln in extra.css).
6. OG-Meta zeigt auf Live-URL (`og:url`) — bei Deployen auf native HTML anpassen.
