# Pipeline-Build-Plan v2 (maximal): HTML → Elementor V3 mit Novamira · Fluid · PRO Elements · WP GSAP Motion · WPCode Lite

Stand: 2026-12-06. Ersetzt den früheren Plan (Stufen 4/5) vollständig. Stack und Regeln: `stack-research.md`; SEO: `seo-automation.md`; Selbstprüfung: `self-evaluation-loop.md`; Fluid im Detail: Skill `references/fluid-design-system.md`.

## 0. Unverhandelbare Vorgaben

1. **Nativ zuerst.** Jede Gestaltung kommt vom Elementor-/PRO-Elements-/Fluid-/GSAP-Regler. HTML-Widgets, Custom-CSS und Eigen-JS sind Ausnahmen mit Begründung im Report (Entscheidungsreihenfolge in `stack-research.md` §6).
2. **Bewegung nur über WP GSAP Motion** (Effekte/Widgets/Panel-Regler `wpghr_*` inkl. Dokument-Einstellungen). Kein zweites GSAP, keine fremde Animations-Library.
3. **Maße nur als Token:** Global-Kit-Farben/Typografien (`__globals__`) und Fluid-Presets. Handgeschriebenes `clamp()` in `custom` ist verboten, solange das Fluid-Plugin aktiv ist.
4. **SEO ist Generator-Pflicht**, kein Nachspiel: Heading-Hierarchie, Alt-Entscheidungen, Anker-Integrität, Meta-Vorschläge und Schema-Vorschläge entstehen mit dem Baum und werden gezählt.
5. **Selbstkritik ist Pflicht:** Keine Abnahme ohne Rubrik-Messung (`self-evaluation-loop.md`), keine Toleranz-Erhöhung nach dem Fix, keine stille Design-Änderung bei unklarer Referenzabsicht.
6. **Lernen ist Pflicht:** Jede behobene Fehlerklasse wandert als Symptom → Ursache → Korrektur → Gegenprobe in den Skill; der Skill in diesem Ordner ist die kanonische Fassung.

## 1. Phase 0 — Stack-Preflight (vor jeder Inventur)

Ausgabe: `projects/<projekt>/preflight.json` + Kurzbericht. Geprüft wird gegen die **Zielinstallation** (Novamira `execute-php` + Abilities), niemals gegen Annahmen:

| Prüfung | Methode | Hart/Weich |
|---|---|---|
| Plugin-Versionen aktiv: Elementor, PRO Elements (oder echtes Pro), Fluid Design System, WP GSAP Motion, WPCode Lite, Novamira | `get_plugins()` + `is_plugin_active` | Hart: Elementor + Novamira fehlen. Weich: übrige fehlen → Fallback-Regeln im Report (ohne Fluid: `custom`-Formeln erlaubt; ohne GSAP: Motion-Blocker; ohne PRO Elements: Paletten-Einschränkung) |
| Aktives Kit (ID) + vorhandene Fluid-Presets + globale Screen-Breiten | `fluid/list-presets`, Kit-Settings lesen | Weich: fremde Presets im Shared-Kit dokumentieren (nur neue Projekt-Preset-IDs anlegen) |
| Elementor-Experiments/Breakpoints aktiv | Kit-Settings `active_breakpoints` (Novamira `elementor-check-setup`) | Hart bei Abweichung zu `project.json`: Generator rechnet mit den **installierten** Grenzen |
| WP GSAP Motion: Version, globale Einstellungen (Kit), Dokument-Defaults, Effektnutzung (Dashboard-Scanner-Export oder DB-Zählung `wpghr_*`-Keys) | Settings lesen + Zählung | Weich: vorhandene Fremd-Effekte auf Zielseiten als Konfliktquelle notieren |
| WPCode: Snippet-Inventar (aktiv, Ort, Art) | `wpcode/list-snippets` | Hart: aktive projektfremde Snippets auf Zielseiten auflisten (Änderungsverbot fremder Snippets gilt weiter) |
| SEO-Plugin: Yoast / Rank Math / keins + welche Meta-Felder die installierte Version nutzt | Plugin-Aktivierung + Feld-Probe (Option/MetaKeys der Version) | Bestimmt den SEO-Schreibweg (`seo-automation.md` §4/§5) |
| Registrierte Fonts (Custom Fonts) vs. in der Vorlage verwendete Familien | Font-Manager/Taxonomie lesen | Fehlende Familie = Blocker für Stufe 3, nicht fürs Inventar |
| Ziel-Post(s) + Template-Typ + aktuellen Daten-Hash | Post-Meta lesen, Hash in `preflight.json` | Grundlage der Apply-Sicherung (§5) |

Exit: Hart-Fehler stoppen vor Stufe 1. Der Preflight-Report ist Teil der Projektakte und wird bei jedem Apply-Lauf neu erzeugt (Installationen ändern sich).

## 2. Phase 1 — Inventar inkl. Motion-Inventar

Wie bisher (`capture-v3-reference.mjs`, Skill §1), zusätzlich verbindlich:

- **Animations-Inventar** (`projects/<projekt>/motion-map.md`, aus Inventar-Samples `transition/animation/transform` + Quell-CSS/JS lesen): je animiertem Knoten Zielknoten, Effekt-Art (Reveal/Scroll/Loop/Hover), Auslöser, Dauer, Delay, Easing, Stagger, Scroll-Start/-Ende, Scrub, Breakpoint-Verhalten, Reduced-Motion-Verhalten der Vorlage. Einträge ohne GSAP-Äquivalent sind sofort als Lücken markiert (Plugin-Erweiterung oder Eskalation — niemals Eigenbau).
- **SEO-Inventar** aus demselben Baum: Heading-Folge, Bilder inkl. `alt`/Dateinamen, Linktexte/Ankerziele, Landmarks, Tabellen/Listen — als Eingabe für `seo-automation.md`, keine zweite Erhebung.

## 3. Phase 2 — Token, Fluid und Motion-Mapping

Inputs: `inventory.json` + `motion-map.md`. Scripts: `inventory-to-tokens.mjs` (Farben/Typo/Fluid-Ableitungen/Sections) wie gehabt.

Zusätzlich **Motion-Mapping-Tabelle** (`motion-mapping.json`, vom Agenten aus `motion-map.md` befüllt, Generator prüft nur noch Form): je Eintrag `{source_index, gsap: {kind: "effect"|"widget", id, settings: {...}}}`. Verbindliche Ableitungsregeln:

- Text-Reveals → GSAP-Text-Effekte (Slide/Fade/Blur/Scale/3D, Zeilen-Maske, Mask Reveal); Wort-/Zeilen-Splitting wie in der Vorlage (Buchstaben nur, wenn die Vorlage buchstäblichst splittet).
- Scrollgebundene Bild-/Container-Effekte → Parallax Zoom/Pin/Horizontal Scroll/Scroll-Fortschritt; Pin und Horizontal nur mit Layout-Konsequenz-Check (Überbreite, Spacer) und niemals kombiniert mit Elementor-Sticky am selben Container.
- Laufbänder → Marquee-Widget (Pause bei Hover/Fokus ist Plugin-Standard, nicht nachbauen); Karten-Stapel → Stacking Cards; Vorher/Nachher → Vergleichs-Widget; Zähler → Odometer/Counter-Effekt.
- Timing kommt aus der Vorlage ins Panel (Dauer/Stagger/Delay/Start/Ende/Scrub pro Breakpoint). Fehlt eine Angabe, gilt der Plugin-Preset („ein Klick“), nicht ein geratenes Eigen-Timing; das wird im Report als „Preset übernommen“ markiert.
- Dokument-Ebene: Layout-Ergänzungen (Slideshow-Verhalten, Galerie-Buttons, Menü-Panel, Formular-Mailto) werden als Dokument-Settings der Zielseite gesetzt, wenn die Vorlage sie nutzt — das sind native `wpghr_document_*`-Werte, keine Snippets.

Fluid wie bisher: Presets per abgeleiteter Screen-Breiten (Gegenprobe an 5 Breiten Pflicht), Gruppen Typo/Spacing, deterministische IDs.

## 4. Phase 3 — Generator `build-v3-tree.mjs`

Wie Plan v1 (Klassifikation, Settings-Ableitung, Anti-Bloat-Varianten, deterministische IDs, Ausgabeartefakte, Exit-Codes), mit drei Erweiterungen:

1. **GSAP-Settings-Emission:** Für gemappte Knoten werden die `wpghr_*`-Settings des gewählten Effekts/Widgets in den Baum geschrieben. Die erlaubten Schlüssel stammen aus einer versionierten Allowlist (`templates/gsap-settings-map.json`, aus dem installierten Plugin abgeleitet und im Preflight gegen die Plugin-Version abgeglichen), nicht aus freien Annahmen. Kontrollen, die der Generator nicht sicher kennt, bleiben weg und stehen als offener Posten im Report.
2. **SEO-Emission (Pflicht, kein Opt-in):** Heading-Tags aus der validierten Hierarchie; Container-`html_tag` aus Landmarks; Alt-Texte nach `seo-automation.md` §2 (mit Entscheidungsquelle im Report); `aria-label` an Icon-only-Controls; keine Floskel-Linktexte ohne Posten. Zusätzlich schreibt der Generator `seo-report.md` (alle Gates aus `seo-automation.md` §7, gezählt).
3. **Schema-Snapshot:** Vor dem ersten Lauf einer Zielinstallation liest der Apply-Schritt die Live-Schemas der Paletten-Widgets (inkl. GSAP-Erweiterungen an Heading/Text-Editor/Containern) und speichert sie als `projects/<projekt>/schema-snapshot.json`. Der Generator validiert seine Setting-Keys gegen diesen Snapshot — unbekannte Keys sind ein harter Fehler (Exit 2), keine stillen Einträge.

Ausgaben wie v1, plus `motion-applied.json` (welche GSAP-Effekte/Widgets auf welchen Elementen mit welchen Timing-Werten landen) als Abnahme-Grundlage für Stufe 5.

## 5. Phase 4 — Apply (Novamira, sectionweise)

Wie v1 §3.4, mit Stack-Präzisierungen:

- Header/Footer bei Theme-Builder-Wunsch als PRO-Elements-Theme-Templates mit engen Bedingungen + Seitenvorlage `elementor_header_footer`; Canvas unterdrückt Theme-Builder-Ausgabe (bestehende Skill-Regel bleibt).
- Formulare: PRO-Elements-Formular-Widget, Aktionen aus der Vorlage (Mailto ist kein Serverversand); Empfänger/Felder aus dem Inventar, Aktions-Semantik im Report.
- Nach jedem Write: Daten zurücklesen, betroffene Post-CSS prüfen, bei Kit-Änderungen Files-Cache invalidieren + Kit-CSS-Datei lesen (Fluid-Falle).
- Hash-Guard aus Preflight: Ändert sich der Datenstand der Ziel-Posts zwischen Preflight und Apply, ist der Lauf ungültig (parallele Session) — neu preflighten statt überschreiben.

## 6. Phase 5 — Selbstprüfung (Rubrik, Gates, Motion-Matrix)

Wie `self-evaluation-loop.md`, mit verbindlichen Zusatzprüfungen:

- **Gates:** `check-v3-gates.mjs` (html 0, Custom-CSS 0 oder benannt, Fluid-Lücken 0) **plus** SEO-Gates (`seo-report.md` aus Stufe 3, im Frontend gegengeprüft: genau eine H1 gerendert, Alt-Texte gerendert, Ankerziele vorhanden) **plus** Meta-Prüfung (geschriebene Titel/Beschreibung im Frontend-`<head>` nachlesen, nicht nur in der DB).
- **Motion-Abnahme:** Pro gemapptem Effekt Zustandsbilder/-messungen (vor Start, 25/50/75/100 % bei Scrub, Endzustand, Rückweg, Reduced Motion, je Breakpoint-Seite). GSAP-Scanner-Zählung des Plugins muss die erwarteten Verwendungen zeigen (Effekt kommt im Panel vor ≠ Effekt läuft).
- **WPCode-Abnahme:** Jede Ausnahme funktioniert mit deaktiviertem Snippet entweder gar nicht (dokumentiert) oder der Effekt ist als Verzicht vermerkt; ein versehentlicher WPCode, der Layout trägt, ist ein Fehler der Stufe 3/4.
- **Fehlerloop:** max. 3 Kreisläufe je Ursachenklasse, dann Eskalation mit Bildpaaren und Optionen. Toleranzen vor dem Fix festlegen.

## 7. Phase 6 — Lernen und Export

- Jede behobene Fehlerklasse → Skill-Referenz (Symptom → Ursache → Korrektur → Gegenprobe) + ggf. Script-Verbesserung (Generalisierung ohne Projekt-IDs).
- Projektakte schließen: `preflight.json`, `inventory.json`, Tokens, `tree.json`, Reports, Gates-Ausgaben, Screenshots (Referenz/Vorher/Nachher), Schema-JSON-LD-Belege.
- Optional Kit-Export (`templates/kit-export/`-Hülle): `manifest.json` mit Screenshots, `required_plugins` (inkl. der fünf Stack-Partner mit Mindestversionen), `images[]`; `global.json` mit `page_settings`. Damit wird das Projekt zur wiederverwendbaren Bibliothek.

## 8. Tests (verbindlich, zusätzlich zu T1–T6 aus v1)

| Test | Erwartung |
|---|---|
| T7 Motion-Fixture: Vorlage mit Scroll-Reveal + Marquee + Pin | Baum enthält GSAP-Effekt bzw. Marquee-Widget mit Timing aus der Vorlage; Frontend bewegt sich an den definierten Fortschritten; Reduced Motion zeigt Inhalt sofort; Scanner zählt die Verwendungen |
| T8 SEO-Fixture: zwei H1, Bild ohne Alt, toter Anker, Floskel-Linktext | `seo-report.md` meldet alle vier mit Inventar-Index; Generator-Exit 1 erst im Apply-Gate (H1≠1/toter Anker), nie stilles „Fixen“ der Hierarchie |

## 9. Meilensteine

| MS | Inhalt | Fertig wenn |
|---|---|---|
| M0 | Preflight-Script + Report-Schema | Preflight gegen `hcm.local` erzeugt `preflight.json` mit allen 8 Prüfungen |
| M1 | `project.json` + Generator-Gerüst + Section-Slicing | T1-Teil (4 Sections, Exit-Codes) |
| M2 | Klassifikation + Settings (Typo/Farbe/Abstand/Fluid) | T1/T2/T4a/d |
| M3 | GSAP-Emission + SEO-Emission + Schema-Snapshot-Validierung | T7/T8 grün |
| M4 | Berichte + Kit-Export + Apply-Leitfaden im Report | T5 grün, Kit importierbar (Stichprobe) |
| M5 | QA-Verdrahtung (Gates+SEO+Motion) + Fixture-Realwrite per Novamira | T3/T6 grün, eine Section real nachgemessen |
| M6 | Skill-Verdrahtung + Versionsbump + Projektakte-Template | Alle Tests grün, Doku in beiden Skill-Kopien synchron |

## Stand (2026-12-06, nach Testrunde am Golfclub-HTML)

Entscheidungen umgesetzt: Apply = Novamira direkt; Ablage = `projects/<projekt>/`; `project.json` wird vom Generator vorgefüllt. Gebaut und getestet: Generator `build-v3-tree.mjs` (M1 + M2 vollständig; M3: GSAP-Allowlist aus Live-Schema + validiertes Motion-Mapping inkl. Widget-Override `wpghr-marquee` mit Item-Dedupe, Formular-Emission, Inline-SVG-Emission, `min_height`-Emission), Scripts `inventory-to-tokens.mjs` + `check-v3-gates.mjs` (Tests T1/T2/T3/T4/T7/T8 grün). **M5 nachgewiesen:** generierte Section per Novamira-Ability auf Testseite geschrieben (Validator fand und der Generator behob dabei echte Key-Fehler: `flex_*`-Keys, `hidden-*`-Werte, `baseline`-Fallback), Frontend + Rücklese-Gates geprüft, Testseite restlos entfernt. Offen: T6-Regressionslauf, GSAP-Widget-Auto-Erkennung, JS-Motion aus `hero.js`. Details: `CHANGELOG.md` im Pipeline-Root.

## 10. Entscheidungen vor M1 (Vorschlag des Plans)

1. Apply-Standard: Novamira-Direkt-Write (empfohlen), Kit-Export als Zweitweg.
2. Projektablage: `projects/<projekt>/` in diesem Ordner (empfohlen).
3. `project.json`: vom Generator vorfüllen lassen (`tokens.json`/`sections.json`/`motion-mapping.json` als Templates), Mensch ergänzt nur Ziel-IDs, Kit-Token-IDs nach dem Anlegen im Kit und Bild-Zuordnungen.

## 11. Werkzeugstand 2026-12-10 (Runde 18/19, More-Nutrition-Lauf + EziCloner-Gegenprobe)

Umgesetzt und gegen Fixtures + Real-Lauf geprüft (Befunde: `projects/more-nutrition/analyse-pipeline-und-ezicloner-2026-12-10.md`, `CHANGELOG.md` Runde 18/19):

- **Preflight-Gate** (`scripts/preflight-v3.mjs`): zählt Viewports/Chrome-Knoten/Fonts/Bilder/Fluid und bestimmt den Build-Modus (`generator` vs. `agent-assisted` über Absolut-/Animationsanteile, Overlap-Paare und Motion-Klassen-Zählung). Fehlende Fonts sind harte Blocker, wenn sie nicht in `fonts.register_missing` deklariert sind.
- **Capture-Chrome-Filter**: `script/style/meta/link/template`-Knoten werden nicht inventarisiert (`chromeFiltered` im Inventar).
- **Höhen-Approximation**: authored `height` → `min_height` mit Protokoll (`height_approximations`); Background-Bilder nutzen Attachment-IDs.
- **Fallback-Gruppierung** (`fallbacks_grouped`), **Opt-in-Optionen** `dedupe_responsive_variants` und `collapse_single_child`, **Evidence-Hints** mit 60-k-Deckel (`evidence-hints.md`).
- **Rendered-Gate** (`scripts/check-rendered-seo.mjs`): H1/Alt/Anker/defekte Bilder im echten Frontend; `check-v3-gates.mjs --fluid-active` als Fehl-Gate bei 0 Fluid-Verwendungen trotz aktivem Plugin.
- **Apply-Schritte**: Media-Sideload per `execute-php` (Chargen ≤8, Dateipfad-Kopie, Reuse-Guard) und Font-Registrierung über `Custom_Fonts::save_meta()`; Canvas-Template gegen doppelte Theme-H1.
- **Layout-Vergleich** mit Admin-Auth per Env für Entwurfsziele; Puppeteer-Shim auf `puppeteer-core` als dokumentierter Fallback.

Offen bleibt (bewusst, mit Gate-Belegen statt Behauptungen): Scroll-Sequenz-Sections im `agent-assisted`-Modus sectionweise nachbauen (Generator liefert Evidenz, keine Endabnahme); Fluid-Typo-Bindung über Kit-Tokens auf geteilten Installationen (eigenes Projekt-Kit statt Shared-Kit-Edits) – bis dahin ist `--fluid-active` für solche Projekte ein dokumentiertes Rot-Gate. **Entscheidungen 11.12.2026 (Nutzer via Frage-Dialog):** Fluid bleibt dokumentierte Ausnahme (kein Projekt-Kit); der EziCloner-/Codex-Bridge-Vergleichslauf wird **nicht** weiterverfolgt — unsere Pipeline (`Piplines/HTML 2 Elementor`) ist der einzige Weg (die „Offen: Codex-Bridge"-Zeilen in §12/§13 sind historische Schnappschüsse, keine offenen Aufgaben mehr).

## 12. Werkzeugstand 2026-12-10 (Runde 3/4, Curevanta + Apply-Härtung)

Umgesetzt und gegen Curevanta-Lauf (#1988, Re-Apply) + Chocolate-Lokallauf geprüft (Details: `CHANGELOG.md` Runde 3/4):

- **Heading-Erhaltung**: `<a>`/`<button>` werden nicht mehr zu Buttons kollabiert, wenn der Subtree Headings/Medien/Listen/Formulare oder >1 Textblock enthält (`wrapsRichContent()`); der Wrapper wird aufgelöst, die Ganzkarten-Verlinkung auf das erste Heading (`link`) und erste Bild (`link_to:'custom'` + `link`) restauriert (Live-Schema + Testseite verifiziert). Navs mit Marken-Heading/Bild werden partitioniert (Marke rekursiert als Widget, brandfreie Linkgruppen ≥2 werden nav-menu-Widgets).
- **Apply-Scripts**: `prepare-apply.mjs` (Hash-Guard Preflight↔Apply inkl. Ist-Hash der Zielseite, Backup nach `uploads/h2e-backups/` vor jedem Write), `import-media.mjs` (Manifest → PHP → Merge; `wp_upload_bits`-Weg, Reuse-Guard), `assign-nav-menus.mjs` (Menü-Erstellung idempotent per Slug aus `gen/nav-menus.json`, Zuweisung per Element-ID, Selbstprüfung + Rollback), `test-generator.mjs` (Regression: Blocker/H1/Heading-Erhaltung/Medienabdeckung; Curevanta + Chocolate grün).
- **Zwei harte Regeln (Vorfall #1988, 10.12.2026)**: `_elementor_data` nur mit `wp_slash($json)` per `update_post_meta` schreiben (plain entschärft `\"`-Escapes im JSON → ungültiges JSON, Seite 103k px/Fatal); Post-CSS nie löschen (Frontend-Regeneration OOM bei 256 MB) — im Hochspeicher-Request per `\Elementor\Core\Files\CSS\Post::create($id)->update()` regenerieren. Generator schreibt `gen/nav-menus.json` (Items mit URLs) statt nur Textlisten.

Offen: Codex-Bridge-Test (Login/Guthaben beim Nutzer), Scroll-Sequenzen/Fluid-Kit-Bindung wie §11.

## 13. Werkzeugstand 2026-12-10 (Runde 6, Härtung + Breakpoint-Gate)

Umgesetzt und gegen Curevanta (#1988) + Chocolate (#1878) geprüft (Details: `CHANGELOG.md` Runde 5/6):

- **Dedupe pro Sichtbarkeitsgruppe** (`build-v3-tree.mjs`): eine Kopie je (Inhalts- × Sichtbarkeits-Signatur) bleibt, `hide_*`-Emission bei gruppenweise unterschiedlicher Quell-Sichtbarkeit wiederhergestellt (Ability erhält Container-`hide_*` – DB-/DOM-Beleg #1878; die ältere Strip-Aussage betraf den `Document::save`-Pfad). Auf Wegwerf-Seite verifiziert: Desktop+Mobile PASS (0 fehlend/duplikatfrei), Tablet weiter mit Nested-Variant-Lücke (23/31 Headings) – agent-assisted Rest. Der große Baum (1378 Elemente) wurde **nicht** auf #1878 übernommen (Frontend-256MB-Risiko, Desktop-Höhe schlechter).
- **Element-Cache-Priming** in `prepare-apply.mjs`/`assign-nav-menus.mjs`: nach jedem Write Cache löschen + per `print_elements` im 1024M-Request neu füllen, Rückgabewerte `element_cache_primed`/`css_exists` als Render-Probe; Element-Zähler-Warnung >1000. **Lint-Gate** (`php -l` auf gewrappter Kopie) in allen drei Apply-Scripts.
- **`check-breakpoints.mjs`** (neu): Abnahme je Breakpoint (1440/820/390) Quelle vs. gerendertes Ziel – fehlende/doppelte Headings, defekte Bilder, Höhen + Segment-Drift, Exit-Codes. Curevanta PASS an allen drei Breiten.
- **Batterie + Provenienz**: SVG-Größen-Assertion (zählend, pro Code), `generator_sha256`/`generated_at` im `build-summary.json`; `import-media` füllt Attachment-width/height (inkl. Backfill im Reuse-Pfad).
- **Vorfall synchronisiert**: `clear_cache()` der Parallel-Session hatte alle Post-CSS gelöscht → alle 9–10 fehlenden Post-CSS im Hochspeicher-Request regeneriert + Caches #1878/#1988 geprimt; Regel „nie clear_cache ohne sofortige Regeneration" im Skill verankert.

(Runde 7, Chocolate #1878): Dedupe pro Sichtbarkeitsgruppe + `hide_*`-Emission + Width-Plausibilitätsgrenze + Container-`overflow`-Emission behoben die Nested-Variant-Lücken – `check-breakpoints.mjs` PASS an 1440/820/390 (0 fehlend/duplikatfrei/defekt). Details: `CHANGELOG.md` Runde 7.)

Offen: Codex-Bridge (Nutzer-Login), Scroll-Sequenzen/Fluid-Kit wie §11.
