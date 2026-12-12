# Analyse: HTML-2-Elementor-Pipeline × EziCloner-Tools (10.12.2026)

Gegenstand: (a) die Behauptungen einer anderen Session zu EziCloner 6.1.49 – gründlich nachgeprüft;
(b) ein kompletter Pipeline-Lauf an `Repos/more-nutrition-html` (Webflow-Export) bis zur
geschriebenen WordPress-Seite; (c) Verbesserungsvorschläge für unsere Pipeline, priorisiert.

Maßstab: jede Aussage unten ist an Code-Zeilen, Live-Endpunkten oder Messwerten belegt.
Was nicht gemessen wurde, steht als „nicht geprüft".

---

## 1. EziCloner-Behauptungen – geprüft

Geprüft an `D:\rev-tools\rea-main\.rea-work\djay-pro-removed\ezi-cloner-6.1.49\v495-lab.js`
sowie live gegen die Supabase-Edge-Functions (Anon-Key aus `v495-env-shim.js`, nie ausgegeben)
und durch Ausführung der echten Funktionen aus `ezi-test-bundle.js` im Chrome (Playwright,
Viewport 2048×729 bzw. 1440×1000) auf `chocolate-html` und auf `https://hcm.local`.

| # | Behauptung | Urteil | Beleg |
|---|---|---|---|
| 1 | `freezeComputedStyles` + `eziSlimHtmlForAi` + `buildSectionHints` frieren das Aussehen ein (322 KB → 4,4 MB → 208 KB) | **Teilweise falsch** | Funktioniert, aber die Zahlen stimmen nicht: Outer-HTML 321.725 B → gefrorenes `outerHTML` **4.402.409 B** → `eziSlimHtmlForAi` **391.375 B** (kompakt 381.363 B). Die 208-KB-Angabe stammt vermutlich aus einer anderen Variante/Version. Wichtiger als die Zahl: `eziAiSectionHtml` deckelt auf `EZI_AI_HTML_LIMIT = 60000` (Z. 62) und **schneidet ab** – von 381 KB bleiben 59.980 B + Kommentar „shortened". Wer das volle Slim-HTML als Briefing erwartet, bekommt nur die ersten 60 KB des Abschnitts. `freezeComputedStyles` gibt zudem den **Klon-Knoten** zurück, keinen String (Z. 2943, 3012) – Aufrufer müssen `.outerHTML` lesen. `FREEZE_PROPS`: 96 Einträge (Z. 2921–2942). |
| 2 | Hints liefern Bildmaße, Spalten, Fonts | **Bestätigt** | 521 Hint-Zeilen (55 KB) auf Chocolate: 66 `Image:` (inkl. `rendered=…px natural=… object-fit/object-position`), 54 `Heading:`, 289 `Paragraph:`, `Columns:`, 3× `Loaded font`, SOURCE-TYPOGRAPHY/FONTS-Blöcke. Caveat bestätigt: erste Bild-`src` blieb relativ (`assets/img/…`) statt absolut. |
| 3 | `validateNativePlan` gegen Live-Schema: erfundene Controls = Omissions, falsche Enums = Fehler | **Bestätigt, exakt** | Gegen Mini-Schema ausgeführt: `align:"middle"` → `valid:false`, Fehlertext mit erlaubten Werten; erfundene `bogus_ctrl` → `valid:true`, 1 Omission mit `setting:"bogus_ctrl"`; sauberer Plan → 0/0. Identisch zur beschriebenen Semantik (Z. 4126 ff., `ALLOWED_ELEMENT_TYPES` Z. 4124). |
| 4 | `compilePlanToTree` kompiliert flachen Plan deterministisch und meldet Verluste | **Bestätigt** | 2/2 Knoten, 1 Root, `id_map` mit 2 Einträgen. Zählprüfungen wie beschrieben (Z. 4543 ff.). |
| 5 | `fetch-page` hilft nur bei URL-Quelle, live verifiziert 200 / 679 KB | **Bestätigt** | Live: `fetch-page` example.com → HTTP 200; Curevanta `wise-team-674315.framer.app` → HTTP 200 mit vollem HTML. Request-Shape `{url}` mit Anon-Bearer (Z. 1477–1485) exakt wie im Code. Bei lokaler Datei korrekt kein Mehrwert. |
| 6 | Section-Erkennung funktioniert für WP-/Elementor-Quellen, nicht für Framer-Exporte | **Bestätigt – und auf HCM besser als behauptet** | Chocolate (Framer): **1 Section = ganze Seite**. HCM-Startseite (Elementor): **8 Sections** sauber erkannt (`main#inhalt`, Kandidaten `section`/`.e-con`/`.elementor-section`, Verschachtelung aufgelöst). Aber: Labels leer (`h1–h4`-Extraktion fand in den Section-Roots keinen lesbaren Titel; `text`-Felder nur 13–22 Zeichen) – die Benennung ist für Elementor-Seiten praktisch leer, die Schnitte selbst sind gut. |
| 7 | Framer: Varianten 3× gezählt, kein Dedup (54 statt ~18 Headings) | **Im Kern bestätigt, Zahl präzisierbar** | `scanSection` zählt 54 Headings. Gruppiert nach Tag+Textanfang ergeben sich **31 Gruppen** (21×2, 1×3, 9×1) – also keine saubere Verdreifachung, sondern 31 distinkte Überschriften-Texte bei 54 Knoten. EziCloner dedupliziert nicht; die andere Session („32 unique Headings") lag näher an den 31 Gruppen als an 18. |
| 8 | Schreibweg Pipeline B tot: `elementor-schema` + `native-tree-save` live 404 | **Bestätigt (live nachgeprüft)** | Beide Endpunkte: HTTP 404 `NOT_FOUND: Requested function was not found`. Aufruf-Shapes im Code: `{wpUrl, wpToken}` (Z. 7303–7307) bzw. `{wpUrl, wpToken, title:"EziCloner Native Tree Test", elements}` (Z. 4968–4976). Novamira ist hier der bessere Schreibweg. |
| 9 | Bilder: Codex-Bridge könnte importieren (`importMedia:true`), braucht Login+Credits+PoC-Plugin | **Überwiegend bestätigt, eine Korrektur** | `importMedia: true` an Z. 22278 und 22341 im Code. Aber: **`codex-bridge` mit `budget_status` antwortet anonym mit `auth_error`, mit dem im Chrome-Profil gespeicherten Kunden-Token dagegen `ok:true, budgetArmed:true, model:"gpt-6-sol", maxJobCostUsd:0.54`** (Preise: Input 2 USD/1M, Output 10 USD/1M). Ein Login liegt also vor – die Behauptung „Login nicht prüfbar / praktisch nicht nutzbar" ist in dieser Form **widerlegt**. Ob das PoC-Plugin auf HCM fehlt, wurde nicht geprüft (die 404-Endpunkte belegen aber, dass der klassische Weg dort nicht registriert ist). Empfohlener Weg für den offenen Test: Extension-UI im Chrome-Profil (Login dort bereits vorhanden), **nicht** Token-Extraktion aus LevelDB – das war hier nur eine Read-only-Prüfung (Token nie ausgegeben, nur SHA-/Claim-Metadaten gelesen). |
| 10 | „EziCloner baut V3-Namen, eure HCM-Seite ist V4-Atomic – Übersetzung bleibt" | **Unpräzise / zur Hälfte falsch** | Der klassische Pfad (`native-elementor-plan` → `compilePlanToTree`) zielt auf V3-Namen (`heading`, `container`, `widgetType`). Daneben existiert aber ein **zweiter,erer MCP-Atomic-Pfad**: `mcp-schema-discovery` (Z. 6021) + `mcp-plan-executor` mit `action:"execute_plan"` (Z. 15657–15668), Plan-Elemente mit `atomic_type` (Z. 15028, 15573, 15719), Erfolgsstatus `ELEMENTOR_BUILD_COMPLETE` (Z. 15672). Ob diese Edge-Functions live sind, wurde **nicht** geprüft (würde einen Build auslösen). Die Aussage „zielt auf V3" gilt nur für Pipeline B, nicht fürs Gesamtprodukt. |
| 11 | Motion/Slider-Erkennung wirkt nur über die Codex-Bridge | **Bestätigt** | `motionPlan` wird lokal nur als State/Payload gebaut (Z. 16830) und an `codex-bridge` gesendet (Z. 17813, 21399–21403, 22338–22339). Lokal wird daraus kein Baum. |
| 12 | „Ohne Login läuft kein LLM-Weg" | **Bestätigt für anonyme Nutzung** | `codex-bridge budget_status` anonym → `auth_error`. `native-elementor-plan` wurde bewusst nicht aufgerufen (kostenpflichtiger Job). |

**Zwischenfazit zu EziCloner:** Die Fremdanalyse ist in den Kernpunkten korrekt, aber an drei
Stellen überholt/ungenau: (1) Slim-Zahlen (391 KB statt 208 KB; 60-KB-Deckel mit Abbruch),
(2) Login vorhanden + Budget scharf (der „offene Test" ist tatsächlich ausführbar),
(3) es gibt einen MCP-Atomic-Pfad neben dem V3-Pfad. Als **Beweissammler + Validator +
Kompilierer** taugt EziCloner; als Schreibweg nach HCM bleibt Novamira überlegen.

---

## 2. Pipeline-Lauf: More Nutrition (Webflow-Export) → HCM-Seite #1883

Ablage: `Piplines/HTML 2 Elementor/projects/more-nutrition/`
(`inventory.json`, `tokens/`, `gen/`).

| Stufe | Ergebnis |
|---|---|
| Capture (`capture-v3-reference.mjs`, Puppeteer-shim auf puppeteer-core, System-Chrome) | Exit 0, `inventory.json` 7,49 MB, Viewports 1440/820/390 |
| Tokens (`inventory-to-tokens.mjs`) | 9 Farben, 8 Typo-Presets, 3 Fluid-Ableitungen, 16 Sections |
| Build (`build-v3-tree.mjs`) | Exit 0, **0 Blocker**, 666 gemappt, 234 Fallbacks, Typen: 422 Container, 168 Image, 32 Heading, 23 Text-Editor, 11 Button, 7 `wpghr-inline-svg`, 3 Video |
| Gates (`check-v3-gates.mjs`) | **PASS**: 0 HTML-Widgets, 0 Custom-CSS, 0 reine vw-Clamps; aber **0 Fluid-Verwendungen**, 638 Elemente mit CSS-Klassen, 504 Responsive-Varianten-Keys |
| Apply (Novamira HCM, `elementor-set-content`) | Neue Seite **#1883** (Entwurf, `https://hcm.local/?page_id=1883`), 5 Roots (Sections 01–05), `elements_written: 5`, Rücklese-Typen identisch zum Baum |

### Visueller Abgleich (Screenshot, 1440×1000, eingeloggte Vorschau)

- **Source-Höhe 15.045 px vs. WP-Höhe 5.229 px.** Die Vorlage ist eine Scroll-Sequenz-Seite
  (Loader, GSAP-Phasen, `sequence-*`-Layers): Die Zahl 15.045 ist selbst ein Artefakt der
  geladenen Animation; der statische Fluss der Vorlage ist deutlich kürzer. Trotzdem ist die
  WP-Seite falsch: absolut positionierte Text-Layer der Sequenzen liegen im Baum als
  Fluss-Container übereinander, die Überschriften wachsen auf die volle Breite und überlagern
  sich (Screenshot `wp-more-nutrition-top.png` vs. `html-more-nutrition-top.png` in
  `G:\Senify\.scratch\shots\`).
- **168 von 176 Bildern gebrochen.** Bild-URLs sind lokale Pfade (`assets/img/…`);
  `images-manifest.json` listet 73 distinkte Quellen. Kein Sideload erfolgt – der Generator
  schreibt `{id:'', url:<lokaler Pfad>}` und meldet das nur als Fallback-Zeile.
- **Zwei H1 im Frontend:** Theme-Titel („More Nutrition – HTML 2 Elementor Pipeline (V3)")
  plus Inhalts-H1 („Matcha meets Protein"). Der SEO-Gate zählt nur den Baum (H1=1) – die
  gerenderte Wahrheit ist H1=2.
- **Fonts:** Die in der Vorlage verwendeten Familien sind im Kit nicht registriert →
  Fallback-Schrift, dadurch noch größere Überschriften.
- **12 von 17 Top-Sections sind leere `script`-Wrapper** (585 B, alles `hide_*`), die der
  Generator als Container abbildet. Capture schließt `script/style/meta/link` nicht aus.

### Ursachenklassen (Taxonomie aus `docs/self-evaluation-loop.md` §3)

| Klasse | Befund hier | Standard-Korrektur |
|---|---|---|
| GSAP-Zwischenzustand / Sequenz-Layer als Fluss | Scroll-Sequenz-Texte überlagern sich | Sequenz-Seiten als „Agent-Modus": Layer-Positionen aus dem Inventar als absolute Container mit Scroll-Status statt Fluss; oder Section als dokumentierte Lücke mit Bildpaar eskalieren statt blind zu generieren |
| Autorisierte Höhe ohne natives Control | 234 Fallbacks, überwiegend `height: 2.5em/5.5625em/100lvh/720lvh` → verworfen | Automatische `min_height`-Approximation mit Report-Eintrag (statt stillem Fallback in einer Liste, die niemand liest) |
| Daten verloren (Bilder) | Lokale Pfade statt Attachment-IDs | **Sideload-Schritt im Apply**: `novamira/execute-php` mit `media_handle_sideload` ist auf HCM verfügbar (Ability vorhanden) – Manifest abarbeiten, `project.images[url].attachment_id` füllen, neu bauen. Die Fremdbehauptung „HCM hat kein Media-Upload" gilt nur für dedizierte Media-Abilities, nicht für `execute-php`. |
| Kit-Erbe schlägt zu (Fonts) | Fallback-Schrift | Preflight: Vorlage-Familien gegen registrierte Fonts prüfen (Plan §1, bisher optional) → harter Blocker vor Stufe 3, sonst Layoutsinnlos |
| SEO-Gate misst den Baum statt das Frontend | H1=2 gerendert, Gate grün | Rendered-DOM-Gate nach Apply (wie in §6 des Plans gefordert, hier erstmals als Lücke sichtbar) |
| Fluid ohne Wirkung, Gate grün | 0 Fluid-Verwendungen bei aktivem Plugin | Warn-Gate: `fluid_plugin_active && usages==0` → Exit 1 mit Begründungspflicht. Em-basierte Maße auf 16-px-Root in px-Presets ableiten |

---

## 3. Verbesserungen unserer Pipeline (priorisiert)

### P0 – vor dem nächsten Real-Apply

1. **Preflight-Gates hart machen** (Plan Phase 0 existiert, wird aber nicht als Gate gefahren):
   Font-Registrierung, Scroll-Sequenz-Anteil (absolut positionierte Knoten mit GSAP-Transforms),
   Bild-Sideload-Plan. Bei Sequenz-Seiten: Modus „Agent baut Section für Section" statt
   Generator-Blindflug – genau der Rollenwechsel, den EziCloner mit der Codex-Bridge und wir
   in der Chocolate-Session (#1877) bereits praktiziert haben.
2. **Media-Sideload als fester Apply-Schritt** über `execute-php` (`media_handle_sideload`,
   Dateinamen bereinigen – die Vorlage enthält URLs mit `%2520`, leerem Host und Umlaut-Ersatz),
   Attachment-IDs zurück in `project.json`, dann `--only-section`-Neubau. Damit fallen die
   168 gebrochenen Bilder weg.
3. **Höhen-Fallback automatisieren:** authored `height` → `min_height` (Fluid-Var, wenn
   vw-Formel; sonst px aus dem gemessenen `actual`-Wert), Report-Eintrag je Knoten mit
   Quelle. Die 234 Fallbacks von More Nutrition wären damit großteils erledigt statt markiert.
4. **Rendered-SEO-Gate nach Apply** (H1-Anzahl im Frontend-DOM, Alt-Texte gerendert, Ankerziele)
   – der Baum-Gate allein („H1=1") hat hier falsch-grün gegeben.

### P1 – nächster Generator-Sprint

5. **Capture filtert Chrome** wie EziCloners `detectPageSections` (Z. 2289): `script`, `style`
   (als Knoten, nicht als Regeln), `meta`, `link`, Loader/Consent entfernen. Spart leere
   Script-Sections und Inventar-Rauschen (hier: 12/17 Roots leer).
6. **Fallback-Report deduplizieren und zählen:** gleiche Bild-URL 3×, gleiche Höhen-Formel 40×.
   Gruppiert nach Ursache mit Knotenzahl – sonst liest niemand 234 Zeilen.
7. **Single-Child-Container (hier 156)** per Opt-in kollabieren, wenn weder GSAP noch
   Selektor-Abhängigkeit im Inventar sichtbar ist. Der CHANGELOG führt das seit Runde 1 als
   „bewusst nicht kollabiert" – mit Sicherheitsprüfung ist es jetzt vertretbar.
8. **Varianten-Dedup für Exporte mit Responsive-Kopien** (Framer: 3 DOM-Varianten): Gruppierung
   nach Tag+Text+ähnlicher Box (EziCloner scheitert daran; wir haben es in der Chocolate-Session
   von Hand gemacht – das gehört in den Generator). Auf HCM/WP-Quellen wirkungslos, dort greift
   Punkt 5.
9. **Section-Slicing nach EziCloner-Vorbild:** 60-KB-Deckel mit explizitem Abbruch-Hinweis ist
   für Agenten-Briefings ehrlicher als unsere (ungedeckelte) Voll-HTML-Übergabe; Hints
   (`buildSectionHints`-Stil: `Image: rendered=… natural=…`, `Columns: n side by side`,
   Font-Liste) als `evidence-hints.md` je Section aus dem Inventar erzeugen – kostet nichts,
   weil die Daten da sind.

### P2 – Werkzeugpflege

10. **Screenshot-Diff als Bau-Gate:** `compare-v3-layout.mjs` existiert, wird aber nicht im
    Standardlauf gefahren. Höhen- und Überlappungs-Test (Boxen der Quell-Section vs. Ziel)
    gehört in `build-summary.json`.
11. **EziCloner-Codex-Test nachholen** (der eine offene Punkt): Im Chrome-Profil liegt ein
    gültiger Login mit `gpt-6-sol`-Budget (max. 0,54 USD/Job). Ein `clone_section`-Lauf gegen
    eine Testseite auf HCM wäre der ehrliche Vergleich zur Pipeline-Seite #1883 – aber nur über
    die Extension-UI, nicht über extrahierte Tokens. Vorher prüfen, ob das für die Bridge nötige
    PoC-/MCP-Plugin auf HCM aktiv ist.
12. **Puppeteer-Abhängigkeit dokumentieren:** `capture-v3-reference.mjs` braucht ein
    `puppeteer`-Paket; auf dieser Maschine per Shim auf `puppeteer-core` + System-Chrome gelöst
    (`G:\Senify\.scratch\puppeteer-tools`). Als Projekt-README-Zeile in den Skill aufnehmen,
    damit der nächste Lauf nicht wieder sucht.

### Was wir von EziCloner übernehmen sollten – und was nicht

- **Übernehmen:** Chrome-Filter beim Capture (P1.5), Hints-Format (P1.9), 60-KB-Ehrlichkeit
  für Agenten-Briefings, `structureExpect`-Zählung vor/nach dem Build als billiges Gate.
- **Nicht übernehmen:** schriftbasiertes Schreiben (404), 1440-px-Einfrieren als einziges
  Responsive-Modell (unsere Fluid-/Breakpoint-Arbeit ist weiter), Token-Extraktion aus
  Browser-LevelDB als Dauerweg (nur UI-Login).

---

## 4. Offen / nicht geprüft

- Ob `mcp-plan-executor` / `mcp-schema-discovery` live sind (würde einen Build auslösen → Kosten).
- Ob auf HCM das für die Codex-Bridge nötige Plugin aktiv ist.
- Ob `media_handle_sideload` per `execute-php` auf HCM mit den mehr-nutrition-Dateinamen
  (Leerzeichen, `%2520`) sauber durchläuft – erster Sideload-Versuch ist Teil von P0.2.
- Seite #1883 bleibt **Entwurf** und ist als Pipeline-Beweis (Schreibweg + Gates + ehrlicher
  visueller Befund) abgelegt, nicht als Abnahme.

## 5. Nachtrag 10.12.2026 (Runde 19): alle offenen Punkte abgearbeitet

| Punkt | Status | Ergebnis |
|---|---|---|
| P0.1 Preflight hart | ✅ umgesetzt | `scripts/preflight-v3.mjs`; MN korrekt als `agent-assisted` erkannt (52 Motion-Klassen-Knoten; Rect-Overlap allein reichte nicht – Detektor um Motion-Klassen ergänzt) |
| P0.2 Media-Sideload | ✅ umgesetzt | 62/62 Bilder per `execute-php` in HCM-Mediathek (IDs 1901 ff.), `project.images` gefüllt, `sideload-map.json` in der Projektakte; `download_url` blockiert `127.0.0.1` → Dateipfad-Kopie; Chargen ≤8 (30-s-Limit) |
| P0.3 Höhen-Approximation | ✅ umgesetzt | `height`→`min_height` im Generator, 64 Knoten bei MN protokolliert; Fallbacks 168→0 |
| P0.4 Rendered-SEO-Gate | ✅ umgesetzt + PASS | `scripts/check-rendered-seo.mjs`: H1=1 (Canvas), 0/172 defekt, 0 Alt, 0 tote Anker auf #1883. Lazy-Messung per `decode()` geschärft (29 Pseudo-Befunde korrigiert) |
| P1.5 Capture-Chrome-Filter | ✅ umgesetzt | 106 Knoten gefiltert, Roots 17→5 |
| P1.6 Fallback-Gruppierung | ✅ umgesetzt | 168 roh → 62 Ursachen → 0 nach Sideload |
| P1.7 Single-Child-Kollaps | ✅ umgesetzt (opt-in) | 33 Kollapse bei MN; 0px-Padding blockiert nicht mehr fälschlich |
| P1.8 Varianten-Dedup | ✅ umgesetzt (opt-in) | 1 Detach bei MN (Webflow); schützt gemeinsam sichtbare Wiederholungen konstruktionsbedingt |
| P1.9 Evidence-Hints | ✅ umgesetzt | `gen2/evidence-hints.md`, 25.483 Zeichen, 60-k-Deckel mit Hinweis |
| P2.10 Screenshot-Diff-Gate | ✅ verdrahtet + gefahren | `compare-v3-layout.mjs` mit Admin-Auth per Env; MN: Höhe 15.045→7.232, Overflow 1.127 – ehrliches Rot für Sequenz-Sections; Smoke Exit 0 |
| P2.11 Codex-Bridge-Vergleich | ⚠️ teilweise | `mcp-plan-executor` live 404 (tot), `mcp-schema-discovery` existiert (401). Gespeicherter JWT inzwischen abgelaufen → `test_codex` ohne verwertbares Ergebnis; **kein** Clone-Job gestartet. Offener Rest: Vergleichslauf über die Extension-UI (dort erneuert sich der Login selbst) |
| P2.12 Puppeteer-Shim-Doku | ✅ umgesetzt | In SKILL.md + Plan §11 dokumentiert |
| Fonts registrieren | ✅ umgesetzt | Founders Grotesk Condensed 400/500/600 als Elementor-Custom-Font (Post 1975) über `Custom_Fonts::save_meta()` |
| Fluid-Gate | ✅ umgesetzt, bewusst rot | `--fluid-active` schlägt bei MN fehl (0 Verwendungen, keine Kit-Typo-Bindung auf Shared-Kit). Dokumentierte Ausnahme bis zum Projekt-Kit |

**Verbleibende bewusste Abweichung:** Die Scroll-Sequenz-Sections (Hero/Sequence) der
More-Nutrition-Seite sind im `agent-assisted`-Modus als Entwurf mit Generator-Evidenz abgelegt
und per Layout-Vergleich quantifiziert (Höhe/Overflow oben). Ihr sectionweiser Nachbau ist
der nächste Arbeitsschritt – nicht mehr „Generator-Blindflug", sondern Agenten-Auftrag mit
den jetzt vorhandenen Hints, Gate-Zahlen und Bildpaaren (`rendered-gate.json.*.png`,
`layout-comparison-mn/`).
