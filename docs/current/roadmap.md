# Roadmap Senify — was steht, was fehlt

> **Dokumenttyp: abgeleitet, nicht maßgeblich.** Diese Datei ist die lesbare Gesamtsicht.
> Verbindlich bleiben: `docs/fahrplan.md` (Reihenfolge, Gates, DoR/DoD, Risiken),
> `docs/current/stand.md` (Umsetzungsstand mit Beleg), `docs/current/module.md`
> (erzeugter Modulbestand), `docs/current/qualitaet.md` (einzige Stelle für Testzahlen),
> `docs/adr/` (Entscheidungen) und `CONTEXT.md` (Fachsprache).
>
> **Stand: 01.11.2026.** Basis: `master` (`41edc69`) plus der Branch
> `arbeit/offene-punkte-2026-10-30`; der jüngste Code-Commit ist `f301416`
> (Coverage-Test der Referenz-Werkzeuge), die Roadmap selbst wird als
> Doku-Commit nachgezogen.
>
> **Diese Datei enthält keine Testzahlen.** Wo Zahlen stehen, sind es Zeilenlängen von
> Quelldateien mit der Quelle `module.md`; alles, was Coverage, Testfälle oder
> Messläufe betrifft, steht ausschließlich in `docs/current/qualitaet.md`.

---

## 1. In einem Absatz

Senify ist funktional weit: Engine, Editor, Renderer, Bake, Release-Lebenszyklus,
Redesign aus Referenzen, Formulare, MCP-Fassade mit Manifest, Referenzbibliothek,
Site-Breakpoints und ein Framer-Import, der an echten Seiten gemessen ist. Was fehlt,
ist **keine fehlende Funktion mehr, sondern Restarbeit in drei Sorten**: (a) drei große
Dateien und eine Handvoll mittlere, die noch zu groß sind, ohne dass ein Schnitt sie
nachweislich verbessert; (b) zwei Fälle im Framer-Import, die teils an einer
Eigenschaft der Quelle hängen und teils eine eigene Messung brauchen; (c) Produktumfang:
das CMS-Mapping ist seit 01.11.2026 für das Schema und seit 02.11.2026 für die Einträge
umgesetzt, die Lokalisierung seit 02.11.2026 für Sprachfassungen und `lang`; offen sind
die Code-Sections; der menschliche E2E-Weg durch die
Baustein-Bibliothek ist seit 31.10.2026 belegt. Die CI ist dabei enger geworden: `verify.yml` läuft seit 16.10.2026 auch bei Pushes auf `master`, ein roter Direkt-Push bleibt also nicht mehr unbemerkt.

---

## 2. Wo das Projekt steht

### 2.1 Die Prioritätsblöcke aus `docs/fahrplan.md`

| Block | Inhalt | Zustand |
|---|---|---|
| **P0** | Arbeitsbaum gesichert, Lint, Idempotency-Completion, Build-Echtheit | erledigt (P0-1 historisch gesichert: `2a0afde`, `aad9550`, `0193fde`) |
| **P1** | CI beweist, was der Code behauptet: PostgreSQL-Lane, Coverage-Schwellen, Lint-Ziel, drei Scans (gitleaks, osv-scanner, dependency-cruiser) | erledigt (P1-1 bis P1-4) |
| **P2** | Redesign zu Ende: Sektions-Plan im Executor, Medienbedarfe operativ, Proposal-TTL, Design-Record | erledigt (P2-1 bis P2-4) |
| **P3-1** | Legacy-Editor abgelöst | erledigt |
| **P3-2** | God-Files aufteilen (R12) | **in Arbeit** — der einzige große offene Block |
| **P3-3** | MCP-Schema-first (Schema, Fehlerobjekt mit `retryable`, Pagination, Manifest-Paket) | geschlossen |
| **P3-4** | Release-Manifest mit Snapshots | erledigt |
| **P3-5** | Import-Asset-Kompensation | erledigt (mit dokumentierter Grenze) |
| **P3-6** | Doku-Prozesse und `.scratch/`-Hygiene | erledigt |
| **P3-7** | Framer-Import: Lücken der Live-Messung | **geschlossen (01.11.2026)** — 16 von 16 Punkten; Punkt 15 ist als Grenze des Browser-Captures belegt |

### 2.2 Risiko-Register (Kurzfassung; maßgeblich ist `docs/fahrplan.md`)

| Nr. | Thema | Zustand |
|---|---|---|
| R1–R9, R13, R15, R17–R21 | Build, TTL, Sektions-Plan, Design-Record, Legacy-Editor, Idempotency, Manifest, MCP, Style-Rename, Arbeitsbaum, Editor-Vokabular, Browser-Wächter, Route-Matrix, Bake-Lease, Lizenz | **geschlossen**, je mit Beleg |
| R10 | Import-Asset-Kompensation | Kompensationsvertrag geschlossen; Datei und DB sind **keine** gemeinsame Transaktion — eine benannte Grenze, kein TODO |
| R11 | CI: Postgres, Coverage, Fehlerpfade | implementierungsseitig geschlossen, Jobs vorhanden; die Doku-Grenze ist R12 (ungenutzte God-Files waren vorher ungemessen) |
| **R12** | **God-Files** | **offen / teilweise** — Block 1 |
| R14 | OSV-Ausnahmen (vitest, tinypool, `http-cache-semantics`) | **geschlossen 22.10.2026**, vor der Frist: `http-cache-semantics` 4.3.0, Runner auf 4.1.12, Ausnahmen entfernt |
| R16 | Vier Job-Queues teilen Lease-/Backoff-/Dedupe-Muster | **bewusst nicht vereinheitlicht** — Entscheidung, kein offener Punkt |

**Folgerung:** Von 21 Risiken sind 17 geschlossen, drei teilweise (R10, R11 mit
Doku-Grenze, R12), eines bewusst entschieden (R16). Offene *Arbeit* steckt in R12 und
P3-7, plus die Produktblöcke S3b/S4/S7/S9, die nicht im Risiko-Register stehen.

---

## 3. Die offene Arbeit in sieben Blöcken

### Block 1 — R12: God-Files (der größte offene Block)

**Prinzip (ADR-0019):** `Store` und der HTTP-Dispatcher bleiben die Fassade, die
Fachmodule tragen die Tabellen. Geschnitten wird nur an einer **Naht**, nicht an einer
Zeilenzahl. Jeder Schnitt braucht einen Beleg, dass die Grenze echt ist.

#### Gerade erledigt (30.10.–01.11.2026, Branch `arbeit/offene-punkte-2026-10-30`)

| Schritt | Ergebnis | Beleg |
|---|---|---|
| Vergleichs-Ablage der Referenzen-Seite | `app-refs-compare.js` (170 Zeilen), `app-references.js` 597 → 446 | Commit `7152f93`, `references-browser.test.ts` |
| Stil-Guide der Referenzen-Seite | `app-refs-styles.js` (83 Zeilen), `app-references.js` 446 → 378 | Commit `444607a`, `references-browser.test.ts`, `module-form.test.ts` |
| Filter- und Kopfblock der Referenzen-Seite | `app-refs-filter.js` (61 Zeilen: Suchparameter, Stil-Treffer, Fußzeilen- und Kopftexte, Standardfilter), `app-references.js` 378 → 346 | Commit `b14d866`; `app-refs-filter.test.ts` (7 Fälle ohne Browser), `references-browser.test.ts`, `module-form.test.ts`, `doku-konsistenz.test.ts`, `module:check`, `deps:check` |
| Bühne des Seiten-Editors | `app-editor-canvas.js` (774 Zeilen), `app-editor.js` 1 048 → 290 | committet 30.10.2026; `canvas-view-browser.test.ts`, `canvas-browser.test.ts`, `save-conflict-browser.test.ts` |
| Veröffentlichungs- und Betriebs-Werkzeuge der MCP-Fassade | `tools-release.ts` (307 Zeilen, 12 Werkzeuge), `tools.ts` 1 671 → 1 403 | Commit `a7f08b2`; `manifest:render` 109 Werkzeuge und leerer Manifest-Diff, `doku-konsistenz.test.ts`, `packages/mcp/test` |
| Komponenten-Werkzeuge der MCP-Fassade | `tools-komponenten.ts` (394 Zeilen, 6 Werkzeuge: Liste, Einzelnes, Override, Variante, Versionshub, Instanzen nachziehen), `tools.ts` 1 403 → 1 035 | Commit `700dfa5`; `manifest:render` 109 Werkzeuge und leerer Manifest-Diff, `doku-konsistenz.test.ts`, `packages/mcp/test` |
| Stil-Werkzeuge der MCP-Fassade | `tools-stile.ts` (252 Zeilen, 2 Werkzeuge: Stil-Deklarationen auf einen Knoten schreiben, Stil-Regeln anlegen, samt sechs Helfern), `tools.ts` 1 035 → 810 | committet 01.11.2026; `manifest:render` 109 Werkzeuge und leerer Manifest-Diff, `packages/mcp/test` (14 Dateien, 131 Fälle), `doku-konsistenz.test.ts` (22), `module:check` |
| Werkzeug-Module der MCP-Fassade — Abschluss | Die 27 verbliebenen Werkzeuge ziehen in sieben Fachmodule: `tools-sites.ts` (5), `tools-seiten.ts` (7, drei Listen), `tools-katalog.ts` (4, zwei Listen), `tools-theme.ts` (2, zwei Listen), `tools-doku.ts` (2), `tools-mutationen.ts` (4), `tools-import.ts` (2); `set_design_contract` zieht zu seinem Lese-Paar nach `tools-referenzen.ts` (31 → 32 Werkzeuge, 993 → 1 026 Zeilen). `tools.ts` 810 → **94 Zeilen und 0 Werkzeuge** — nur noch Typen, Spreizungen, zwei Nachschlagefunktionen. Der Generator liest jetzt mehrnamige Importe und setzt pro Spreizung **nur die genannte Liste** ein (vorher: das ganze Modul je Spreizung = 129 statt 109 Werkzeuge) | `manifest:render` 109 Werkzeuge und leerer Manifest-Diff, `typecheck`, `lint`, `module:check`, `packages/mcp/test` (14 Dateien, 131 Fälle), `doku-konsistenz.test.ts` (22) |
| CSV-Export der Formulare | `forms-csv.ts` (35 Zeilen: Trenner, RFC 4180, BOM, Formelanfang), `forms.ts` 1 313 → 1 285 | committet 31.10.2026; `forms-csv.test.ts` (2 Fälle ohne Engine), `forms.test.ts` (22), `coverage-gate.test.ts`, `doku-konsistenz.test.ts` |
| Typbruch auf `master` | fehlender `tsconfig`-Pfad `@senify/widget-engine/section-breakpoints` | Commit `5ee1c02`; `pnpm typecheck` war vorher rot |

#### Was noch offen ist — nach Aufwand und Risiko geordnet

| Rang | Datei | Zeilen | Zustand | Nächster Schritt und Bedingung |
|---|---|---|---|---|
| 1 | `packages/engine/src/store.ts` | 2 794 | `module.md`: **inhaltlich fertig** — vier fachübergreifende Transaktionen, `replaceTables`, Fassade; 203 von 245 Methoden sind Delegaten (gemessen) | **Kein Schnitt geplant.** Was bleibt, ist die Entscheidung (ADR-0019 Punkt 4). Wer hier schneidet, teilt eine Transaktion. |
| 2 | `packages/editor/src/inspector/inspector.ts` | 1 884 | `module.md`: eine Closure mit 22 Renderern; `renderFieldRow` allein nennt elf Fremdnamen und zehn Geschwister-Renderer | **Schnitt am 26.10.2026 gemessen und verworfen.** Eine Fabrik mit elf Rückrufen ist eine Verschiebung, keine Naht. Nur mit einer anderen Idee (z. B. Renderer-Registry mit deklarierten Abhängigkeiten) neu bewerten. |
| 3 | `packages/framer-import/src/capture-html.ts` | 2 768 | `module.md`: CSS-Block am Dateiende wurde als eigener Schnitt **versucht und verworfen** (15 Importe aus der Quelldatei wären keine Senke) | Nur mit einem anderen Zuschnitt (z. B. CSS-Auflösung als eigene Stufe mit klarer Eingabe/Ausgabe) neu bewerten. |
| 4 | `packages/framer-import/src/mapper.ts` | 2 047 | `module.md`: 57 Funktionen, `mapNode` allein 336 Zeilen, teilt Tabellen mit `mapDocument` | Ein Schnitt müsste die Tabellen als Parameter durchreichen — derzeit keine Naht. Wächst seit dem Browser-Abgriff der Animationen. |
| 5 | `packages/engine/src/content.ts` | 1 703 | `module.md`: „Sammlungen, Einträge und ihre Suche in einem Fachgebiet" | Fachlich begründet; ein Schnitt würde Suche und Schreibpfade trennen, die denselben Zustand lesen. |
| 6 | `packages/editor/src/inspector/model.ts` | 1 490 | `module.md`: „das Modell des Inspektors" | Prüfen, ob es eine reine Rechnung ohne DOM ist (dann testbar ohne Browser) — aber kein Schnitt ohne gemessene Naht. |
| 7 | `packages/engine/src/types.ts` | 1 479 | `module.md`: öffentliche Typen, keine Logik | Kein Schnitt nötig; eine Aufteilung nach Fachgebiet wäre Kosmetik. |
| 8 | `packages/editor/src/canvas/canvas.ts` | 1 336 | `module.md`: „die Bühne des Editors" | Kandidat für eine Messung, nicht für einen Schnitt auf Verdacht. |
| 9 | `packages/engine/src/forms.ts` | 1 285 | Formulare, Einsendungen und die Einsendungs-Ansicht; der CSV-Export ist am 31.10.2026 als reine Formatierung nach `forms-csv.ts` gewandert | Der billigste Schnitt ist getan. Was bleibt, ist ein Fachgebiet (Snapshot, Token, Spam-Schutz, Benachrichtigungen, Sammlung aus dem Formular) — ein weiterer Schnitt bräuchte erst eine Messung, die eine Naht zeigt. |
| 10 | `packages/editor/src/state/operations.ts` | 1 240 | Dispatcher plus Prüfer, die Katalog und Fehlerform teilen | `module.md` begründet das Bleiben. |
| 11 | `packages/engine/src/lifecycle.ts` | 1 190 | Revision, Re-Bake, Publish, Preview, Review | Ein Release entsteht nicht ohne die anderen drei; ein Schnitt müsste die gemeinsame Transaktion teilen. |
| 12 | `packages/renderer/src/motion.ts` | 1 149 | zwei Laufzeit-Skripte als Text in Template-Literalen | Kein Quellcode-Schnitt möglich, ohne ausgelieferten Code zu zerteilen. |
| 13 | `packages/engine/src/mutations/apply.ts` | 1 144 | Dispatcher plus Platzierungsprüfer, gemeinsamer `ApplierState` | Begründet; der Zustand ist der Grund. |
| 14 | `packages/engine/src/media.ts` | 1 107 | Assets, Ableitungen, Ordner | Kandidat: Ableitungen (Leiter, Blurhash) sind reine Rechnung. |
| 15 | `packages/mcp/src/tools-referenzen.ts` | 1 026 | 32 Werkzeuge in drei verwandten Fachgebieten (24 Referenz, 4 Redesign, 4 Design); am 01.11.2026 mit `set_design_contract` über die Schwelle gewachsen | Kandidat für eine Messung (Design-Werkzeuge trennen?), aber kein Schnitt auf Verdacht: `module.md` begründet das Bleiben. |
| 16 | `packages/engine/src/references-lifecycle.ts` | 1 046 | Referenz-Pipeline, Capture-Treiber 250 Zeilen | Capture-Treiber teilt Zustand mit dem Job-Lauf — gemessen, nicht geschnitten. |
| 17 | `packages/renderer/src/bake.ts` | 1 021 | `bakeSite` hält Warnungen, Manifest, Flags über alle Seiten | Der geteilte Zustand **ist** der Grund für den einen Durchgang. |
| 18 | `packages/engine/src/http-routes-sites.ts` | 270 | zehn Schnitte, 1 205 → 270 Zeilen; Betriebsgruppe **gemessen und verworfen** | **An der fachlichen Grenze.** Nicht weiter teilen. |
| 19 | `packages/manifest/src/tools.ts` | 1 796 | **erzeugt** aus `tools.ts` (`pnpm manifest:check`) | Kein Schnitt — die Länge ist die Folge von 109 Werkzeugen. |

**Wichtig für die Bewertung:** Von den 18 Dateien über der 1 000-Zeilen-Schwelle sind
zwei erzeugt oder reine Typen (das Manifest und `types.ts`); für jede andere steht in
`module.md` eine Entscheidung, die meisten mit einer Messung. Geschnitten wurden am
30.10.2026 `app-references.js` (446 → 378) und `tools.ts` (1 671 → 1 403 mit
`tools-release.ts`), am 31.10.2026 der Filter- und Kopfblock der Referenzen-Seite
(378 → 346 mit `app-refs-filter.js`), die Komponenten-Werkzeuge der MCP-Fassade
(1 403 → 1 035 mit `tools-komponenten.ts`) und der CSV-Export der Formulare
(1 313 → 1 285 mit `forms-csv.ts`; die vier Regeln einer Tabellenkalkulation stehen
jetzt in einer eigenen Datei mit eigenem Test). Am 01.11.2026 folgten die
Stil-Werkzeuge (1 035 → 810 mit `tools-stile.ts`) und die restlichen 27 Werkzeuge in
sieben Fachmodulen — **`tools.ts` ist mit 94 Zeilen und 0 Werkzeugen der Komponist,
der MCP-Zuschnitt ist abgeschlossen** (Manifest bei jedem Schritt 109 Werkzeuge,
Diff leer). Die Referenzen-Seite steht nicht mehr im Zuschnitt — was bleibt, ist die
Seitenfunktion, und die ist die Naht, keine Datei. Offen bleiben `media.ts` und
`model.ts`; `forms.ts` liegt mit 1 285 Zeilen weiter über der Schwelle. Der Rest ist
keine Arbeit, die noch ansteht, sondern eine Entscheidung, die steht.

---

### Block 2 — P3-7: Framer-Import-Treue (16 von 16 Punkten geschlossen)

Der Import ist an veröffentlichten Framer-Seiten gemessen, nicht geschätzt. Alle 16
Punkte sind geschlossen; was bleibt, sind zwei benannte Grenzen: der Messweg und die
`capture: "browser"`-Grenze aus Punkt 15.

| Punkt | Zustand | Was fehlt / was es bräuchte |
|---|---|---|
| **15 — `unifiersofjapan` über 20 %** | **geschlossen 01.11.2026 — als Grenze des Browser-Captures belegt.** Fit-Text, Badge, die transparente Textfarbe, die Groß-/Kleinschreibung des Fit-Texts, der Schriftschnitt ohne `font-weight` und die `hidden-`-Klassen der Seitenschienen sind behoben; die Papiertextur und die 10°-Drehung sind widerlegt. Auf dem Struktur-Baum 16,98 / 16,34 / 21,26 % (31.10.2026); mit allen Korrekturen neu gemessen **17,44 / 15,92 / 8,74 %** (Desktop / Tablet / Mobil, Höhen 7699 → 7699 / 7796 → 7881 / 8233 → 8233); auf dem Release-Pfad (mit Original-Runtime) 1,05 / 2,15 / 2,03 %, alle Höhen exakt | Drei belegte Ursachen (alle behoben) und zwei widerlegte: Fit-Text mit dem Faktor 1,3345 (Höhe 923,4 statt 253,2 px, Verschiebung +670,2 px; **behoben 01.11.2026**, `fit-text-box.test.ts` 3/3, `oda` trifft die Quellhöhe), ein beim Backen verlorenes Badge (Icon-Sanitizer; **behoben 01.11.2026**, `svg-markup.test.ts` 18/18, am gesicherten SSR belegt), ein unsichtbares Wort — `strategy` kam mit `color: transparent` ohne seine `background … text`-Füllung an (**behoben 01.11.2026**, `inline-style.test.ts` 8/8, live `rgb(228, 0, 56)` bei 1040,25 × 260 px). Drei weitere Befunde derselben Messung waren Code und sind behoben: die Groß-/Kleinschreibung des Fit-Texts (`fit-text-transform.test.ts` 2/2), ein Schriftschnitt ohne `font-weight` (F37 Blanka, Regular 400; `imports.test.ts` 1 Fall) und `hidden-<hash>` an einem Element ohne `ssr-variant`-Hülle (die zwei 8-%-Seitenschienen der Momente-Sektion; `device-fold.test.ts` 2 Fälle). **Was bleibt, ist eine Grenze des `capture: "browser"`-Weges:** (1) y 1000–1400 — die statische `rotate(30deg)` der Hero-Dekoration steht im SSR, der 1440er Capture liest die Prozent-Variante ohne Transform; (2) y 7000–7400 — die „Explore“-Illustration trägt `matrix(1, 0, 0, 1, ±223.485, 0)` als Laufzeit-Transform (nicht im SSR), der Bake die Identität; (3) `nobu` / `naga` existieren nur im Mobil-Bau, die Geräte-Faltung übernimmt telefon-exklusiven Inhalt nur für Sektionen. Der statische Bake derselben Adresse trägt `nobu` 10× / `naga` 29× und die SSR-Drehung. Die „fehlende 10°-Drehung“ ist **keine** Ursache: scroll-gekoppelte Einblendung der Laufzeit mit dem Endzustand Identität, der dTop-Versatz war ein `fullPage`-Artefakt bei scrollY = 0. Die Papiertextur ist ebenfalls **keine** Ursache (01.11.2026): beidseitig `background-position: 0% 0%`, `background-size: auto`, `repeat`; die −1062 / −1800 px sind Box-Oberkanten aus `details.mjs`, die Differenz ist die scroll-gekoppelte Laufzeit-Transformation, Deckkraft 0,1 × 0,4 und Stapel sind gleich, das Bild ist byte-gleich, und Ausblenden **erhöht** die Differenz (15,20 → 16,74 %). Die leeren Karten im Band 3950–4450 sind Lottie-Laufzeitinhalt (SSR 0×). Protokoll in `docs/current/qualitaet.md`; der Grid-Zweig ist verworfen. |
| **1 — Sterne der Bewertung** | **geschlossen 31.10.2026 (ADR-0027).** Der Browser-Capture ist der Standard für URL-Importe und fällt ohne funktionierenden Browser auf das SSR-HTML zurück — mit Fund `capture-fallback`, `report.capture` und dem Grund im ersten Berichtsschritt; `capture: "static"` bleibt wählbar, `capture: "browser"` ist strikt | Die Grenze der Quelle ist damit nicht weg, aber bewusst überwunden: derselbe Lauf holt die Sterne (5 statt 0, live gemessen) und die Gerätevarianten der anderen Builds (auf `rare-works` sonst 2 680 px zu kurz auf dem Handy). Beleg: `import-browser-capture.test.ts` (4 Fälle) |
| **Punkt 13 — CSS-Bildadressen** | **geschlossen 31.10.2026.** Drei Lücken geschlossen: Bilder, die nur eine Klassenregel nennt, kommen in die Asset-Liste; `rewriteVisual` schreibt sie in Knotenstil und Interaktionen um; die eingebetteten Stylesheets laufen durch `rewriteCss`. Beleg: `assets.test.ts` (13), `capture.test.ts` (16), `runtime-payload.test.ts` (16) | Eine Asset-**Eintragung** behält die Quelladresse als Herkunft — nur Seitenwerte und Payload werden umgeschrieben. Das ist Absicht, nicht Rest |
| **Restabweichung** | Rasterung + Framer-Werbe-Badge | `docs/agents/framer-import-restabweichung.md`: die Boxen liegen auf dem Pixel, die Höhen sind gleich. Wer die Zahl drücken will, maskiert den **Vergleich**, nicht den Import. |

**Nicht offen, aber oft verwechselt:** die „0,98 %"-Zahl gilt für die Earn-Seite mit
Quellschriften. Andere Seiten haben andere Reste; die Tabelle in
`docs/current/qualitaet.md` ist die einzige Quelle.

---

### Block 3 — S3b/S4: Fremdcode und Island-Payloads (entschieden, Umsetzung offen)

| Punkt | Zustand | Warum es nicht weitergeht |
|---|---|---|
| S3b Island-Payloads | teilweise: Original-Markup, Original-CSS und gebündelte Runtime in **einem** ESM-Modul; Mirror-Quellen und wenige Adapter | „nicht generisch" — die generische Extraktion brauchte eine Quelle, die es in echten Exporten nicht gibt |
| S4 Fremdcode | teilweise: Klasse-C-Strecke in der Oberfläche belegt (Nachbau-Hinweis, Platte als letzter Ausweg, Befund mit Belegstelle) | `data-framer-module` kommt in **keinem** echten Export vor. Was fehlt, hängt an derselben fehlenden Quelle |
| Poster für den Editor | **geschlossen 23.10.2026** — der Capture nimmt das Social Image der Quelle (`og:image`) als Asset auf, der Träger nennt es als `poster`; der Rückfall lautet Payload → Poster → Platte | Das Bild **der Quelle** zeigt, was die Seite zeigt — kein Screenshot nötig, keine Vermutung. Beleg: `payload-poster.test.ts` (4), `payload-page.test.ts` (7) |

**Entschieden am 01.11.2026 (ADR-0028):** Der Unframer-MCP wird die zweite
Quelle. Er liefert die Projektstruktur (benannte Komponenten, Stapel-Layout,
Token-Pfade, Code-Dateien, CMS-Sammlungen, wenn vorhanden), aber **nicht** die
Zeitsteuerung (`appear`/`transition` 0-mal im XML) und **nicht** die
Original-Runtime. Der URL-Weg bleibt der Standard für veröffentlichte Seiten
(ADR-0027); der Projekt-Weg ist opt-in, liest nur und scheitert sichtbar ohne
Zugang. **Lizenz:** kein `license`-Feld im Manifest, belegt ist nur private
Nutzung — der Pfad bleibt für Kundenarbeit gesperrt, bis die Lizenz schriftlich
geklärt ist.

**Die Umsetzung ist eine eigene Strecke, kein Nebenprodukt der Entscheidung:**

1. Client zum Unframer-MCP (nur lesende Werkzeuge), mit injizierbarem
   Transport und Fixtures — ohne laufendes Framer testbar.
   **Umgesetzt und committet (01.11.2026):** die Werkzeugliste ist
   geschlossen, die Lizenz sperrt vor dem Transport. Beleg:
   `unframer-client.test.ts`.
2. Projekt-XML und Seiten-XML in das IR abbilden (Namen, Stapel, Tokens);
   die Laufzeitwirkung bleibt beim Capture.
   **Umgesetzt (01.11.2026):** `unframer-ir.ts` liest Projekt- und
   Seiten-XML (toleranter Parser, harte Fehler statt halbem Dokument),
   bildet Seiten, Komponenten, Stapel, Boxen, Text-Presets, Farb-Token,
   Links und Assets auf das IR ab; fehlende Zeitsteuerung wird als Fund
   `motion-absent` gemeldet statt stillschweigend verworfen. Beleg:
   `unframer-ir.test.ts` inklusive der Kette `normalize` + `mapDocument`
   bis zum Editor-Dokument.
3. Eigener Dialog-/CLI-Pfad „Framer-Projekt" samt Anleitung und
   Lizenzbedingung; kein stiller Rückfall auf den URL-Weg.
   **Umgesetzt (01.11.2026):** Die Engine nimmt `source.project`
   (Projekt-XML, Seiten-XML, Projektpfad, `usage`) als eigenen Quell-Kind
   an; `usage` ungleich `private` ist ein Guardrail-Fehler **vor** dem
   Lesen der XML, und die Quelle ist mit den anderen exklusiv. Der Dialog
   hat den vierten Modus „Framer-Projekt (Unframer)" mit zwei
   Dateifeldern, Projektpfad und Lizenz-Häkchen; Vorschau und „weitere
   Seiten" entfallen dort, die Vorschau-Route lehnt das Projekt ab. Die
   CLI hat `import framer-project` mit Pflicht-`--usage` (nur `private`).
   Der Bericht nennt die Quelle „Framer-Projekt-XML" statt SSR und trägt
   `motion-absent`; eine kaputte oder nicht passende XML wirft. Belege:
   `imports-project.test.ts` (6), `import-project.test.ts` (4), der
   Projekt-Fall in `framer-import-browser.test.ts`, `cli.test.ts`; die
   Anleitung steht in `packages/docs-portal/content/docs/framer-import.md`.
4. CMS-Mapping als erster Punkt von Block 4 auf dieser Grundlage.
   **Umgesetzt (01.11.2026):** `getCMSCollections` wird von einem Parser
   gelesen, der die dokumentierte Form als JSON wie XML nimmt und alles
   andere als Fehler behandelt. Die Engine bildet Sammlungen und
   Felddefinitionen auf das Senify-Schema ab (eingebautes Titelfeld,
   Options-Listen, Medienart, aufgelöste Verweise), legt sie im selben
   Commit wie die Seite an und lässt eine Sammlung, die die Site unter dem
   selben Slug schon hat, unberührt; ein Feld, das Senify nicht halten
   kann, fällt mit einem Fund weg. Der Bericht trägt einen
   `cms`-Abschnitt und eine Schritt-Zeile, die CMS-Antwort ist Teil des
   Idempotenz-Schlüssels. Dialog und CLI haben das optionale Feld `--cms`.
   **Umgesetzt (02.11.2026):** `getCMSItems` wird von einem Parser gelesen,
   der die Einträge über Feld-Ids, Sammlungsangabe oder den Namen in der
   Antwort seiner Sammlung zuordnet und unbekannte Felder, unpassende
   Werte und fremde Sammlungen mit einem Fund verwirft. Die Engine
   schreibt die Einträge als Entwürfe der Version 1 im selben Commit wie
   Seite und Schema, löst Verweise über Sammlungen hinweg auf, lädt
   Bildwerte durch dieselbe Medienablage wie die Seiten-Assets, lässt
   vorhandene Slugs stehen und vergibt für doppelte Slugs einer Antwort
   `-2`/`-3`. Der Bericht trägt `cms.items` und `cms.media` samt
   Schritt-Zeilen; Dialog (Mehrfachauswahl) und CLI (wiederholbares
   `--cms-items`) tragen das Feld. Belege: `cms-items.test.ts`,
   `imports-cms.test.ts` (17, davon 10 zu Einträgen), der Projekt-Fall in
   `framer-import-browser.test.ts`; die Anleitung steht in
   `packages/docs-portal/content/docs/framer-import.md`. **Gemessen
   (02.11.2026, MCP 1.8.0):** die echten Antworten von
   `getCMSCollections` (Markdown-Einleitung plus JSON) und `getCMSItems`
   (reines JSON, `fieldData` mit `{ type, value }`, ohne
   Sammlungsangabe am Eintrag). **Ehrliche Grenze:** der vollständige
   Import eines solchen Projekts in eine Senify-Site bleibt der erste
   echte Lauf.

---

### Block 4 — S9: Erweiterung des Imports (Produktumfang, teilweise)

Der Mehrseiten-Import ist **gebaut und im Browser belegt** (bis zu 40 verlinkte Seiten,
Einzel- und Sammelimport) — die frühere Einordnung „geplant" war falsch. Offen ist nur noch:

| Thema | Zustand | Was es braucht |
|---|---|---|
| CMS-Mapping | **Umgesetzt (Schema 01.11.2026, Einträge 02.11.2026)** | Sammlungen samt Felddefinitionen und Einträge entstehen im selben Commit wie die Seite; Einträge kommen über `getCMSItems` (Bildfelder, Duplikatregel, Verweise über Sammlungen hinweg). Grenze: der erste vollständige Lauf gegen eine echte Senify-Site |
| Lokalisierung | **Umgesetzt (02.11.2026)** | Die `<link rel="alternate" hreflang>` des Kopfs werden gelesen: gleiche Herkunft wird zur Sprachfassung, eine fremde Site ist ein Befund `locale`; die Fassungen stehen als `alternates` im Seiten-Meta, werden als weitere Seiten angeboten und im Bake als `<link rel="alternate" hreflang>` ausgegeben — nur für Pfade, die der Release wirklich enthält. Die Seitensprache kommt aus `<html lang>`. Grenzen: kein Sprachumschalter in der Oberfläche, keine CMS-Felder je Sprache |
| Code-Sections | offen | Framer-Code-Komponenten als eigene Senify-Sections; heute gibt es den Befund `code-component` statt einer Section |

---

### Block 5 — S5/S7: Bibliothek und Visual Gate (teilweise)

| Punkt | Zustand | Was fehlt |
|---|---|---|
| S5 Visual Gate | teilweise | Das Gate läuft auf den drei echten Export-Fixtures mit Ratchet-Grenzen (Pixeldifferenz, Texthöhe, Links). Die Tablet-Messung läuft bei 900 px, weil Senifys Tablet bei 1023,98 px endet und Framer bei 1199 — eine bewusste Abweichung, die dokumentiert bleiben muss |
| S7 Bibliotheks-UI | **geschlossen 31.10.2026.** `library-browser.test.ts` fährt den ganzen Weg in Chromium: Liste → Suche → Detail (Lizenz, Herkunft) → Installieren → Explorer-Reiter → Instanz im Draft → Lösen → Wiederanheften → Definition v2 → „Aktualisieren" → Bühne zeigt „Aus der zweiten Fassung" | Die Probe hängt an dem, was ein Mensch sieht (Bühne im iframe), nicht am Statusfeld: der Store-Abonnent überschreibt es sofort mit dem Speicherstand. Erster Anlauf rot, weil die Fixture das erfundene Primitive `block` trug — der Editor verweigert dann das ganze Dokument; jetzt `frame` + `heading` |

---

### Block 6 — R16: vier Job-Queues (bewusst offen, nichts zu tun)

Bake-, Bild-, Import- und Referenz-Queue teilen Muster, sind aber **nicht** zu
vereinheitlichen: nur zwei haben eine Lease, zwei laufen über `listDue`, und die
Fehlersemantik unterscheidet sich. Eine gemeinsame Klasse müsste SQL aus Strings bauen
und würde ADR-0019 widersprechen. **Diese Zeile steht hier, damit sie niemand wieder
aufmacht.**

---

### Block 7 — Prozess, CI und Doku-Tore

| Thema | Zustand | Was fehlt |
|---|---|---|
| CI-Auslöser | **geschlossen 16.10.2026** | `verify.yml` läuft bei Pushes auf `master`, bei Pull Requests und von Hand |
| Browser-Gate | geschlossen | `SENIFY_REQUIRE_BROWSER=1` im CI-Job: ohne Chromium wird der Lauf rot statt grün ohne Test |
| Drift-Tore | geschlossen | `manifest:check`, `route-matrix:check`, `module:check`, `quality:check`, dazu `doku-konsistenz.test.ts` für Risiko-Nummern und Zeilenzahlen |
| Working-Tree-Hygiene | **DoFertig-DoR (19.11.)** | Tree aufgeräumt und DoFertig-DoR-Re-Check: `git status --short == 0` erfüllt (0 Einträge). Gelöscht: `mount/` (0 B), `$null/`, Ribbon-Gallery-Scratch-Queueleer: `.scratch/Ribbon_Gallery.tsx` (Port-Kern committed & getestet: `packages/widgets/src/ribbon-gallery.ts`, `packages/widgets/test/ribbon-gallery.test.ts` 3/3 grün — Parität belegt), `docs/superpowers`-Drafts (Ribbon-Pilot ist abgeschlossen & dokumentiert: `packages/widgets/src/ribbon-gallery.ts`, Arbeitsstand fahrplan.md 14.11.), 30 WIP-Artefakte (Unframer-Dumps, chocolate-Snapshots, Experiment-Sources). Stale: `scripts/import-into-store.mts` ist mittlerweile committed (`e3a2223`) — die Roadmap-Behauptung "Arbeitsbaum leer" ist nicht mehr wahr. Intentional Diff committed: `AGENTS.md` (Haupt-Store/Import-Regeln), `.gitignore` (+2: `.worktrees/`), `start-senify.cmd` (PATH-Bereinigung) als `8f03282`. Gate: DoR-Staat des Contradiction dokumentiert; DoFertig-DoFertig ausgeführt. |
| Alte Branches | **geschlossen 31.10.2026** | Neun Linien lokal gelöscht: die fünf gemergten (`claude/vitest-4-*`, `docs/framer-import-bauplan-2026-10-21`, `feat/framer-motion-zeitmassstab`, `fix/framer-import-schriften`), die drei überholten Routen-Branches (#133/#135/#136) und `wip/projektanalyse-2026-10-19` (ältere Fassung; `master` hat 682 statt 458 Zeilen). Zwei Linien bleiben bewusst: `refactor/r12-editor-reste` (offener PR #147) und `feat/geraete-sichtbarkeit` (sechs eigene Commits, kein PR, nur lokal) — entgegen der früheren Annahme sind sie weder gemergt noch überholt |

---

## 4. Abhängigkeiten zwischen den Blöcken

```
Block 1 (R12)  ──  unabhängig, jeder Schnitt ist ein eigener Commit
Block 2 (P3-7) ──  alle 16 Punkte geschlossen; Punkt 15 ist als Grenze des Browser-Captures belegt
                   (01.11.2026, 17,44 / 15,92 / 8,74 %), die 10°-Drehung und die Papiertextur sind
                   widerlegt; offen bleibt der Messweg
                   Punkt 1 ist entschieden und umgesetzt (Browser-Standard, ADR-0027)
Block 3 (S3b/S4) ─ entschieden (ADR-0028): Unframer wird die zweite Quelle; Client, Mapper,
                   Dialog-/CLI-Pfad und CMS-Schema sind umgesetzt
Block 4 (S9)   ──  CMS-Schema und Einträge stehen; Lokalisierung ist umgesetzt (02.11.2026),
                   Code-Sections bauen auf der entschiedenen Quelle auf
Block 5 (S5/S7) ──  S7 braucht keinen Vorbau, ist reine UI-Arbeit
Block 7 (Prozess) ── Voraussetzung für alles: ohne sauberen Baum kein DoR
```

**Die einzige harte Abhängigkeit ist aufgelöst:** Die Entscheidung „zweite Quelle
(Unframer) ja oder nein" ist am 01.11.2026 gefallen. Block 3 und der CMS-Teil von
Block 4 sind damit offen; sie warten jetzt auf ihre Umsetzung, nicht mehr auf eine
Entscheidung.

---

## 5. Vorgeschlagene Reihenfolge (nächste zehn Schritte)

Jeder Schritt beginnt mit **Definition of Ready** (Gate des Vorgängers grün, `git status
--short` leer, keine fremde Linie in denselben Dateien, Zieldateien benannt, Ausgangsfehler
belegt) und endet mit einem **ausgeführten Gate** aus `docs/fahrplan.md`.

| # | Schritt | Warum jetzt | Gate |
|---|---|---|---|
| 1 | ~~Den gestagten `mountCanvasView`-Schnitt committen~~ **erledigt 30.10.2026** | Der Diff war geprüft und blockierte als offener Baum jeden Folgeschritt (DoR 2) | `pnpm lint`, `module:check`, `doku-konsistenz.test.ts`, drei Browser-Suiten |
| 2 | ~~`app-references.js` weiter teilen (Stil-Guide-Karten, Filter-/Kopfblock)~~ **erledigt 30./31.10.2026** | Kleinster echter Schnitt, hohe Browser-Abdeckung — 446 → 378 → 346 Zeilen | `references-browser.test.ts` (2 Fälle), `app-refs-filter.test.ts` (7), `module-form.test.ts`, `doku-konsistenz.test.ts` |
| 3 | ~~`tools.ts` um eine Werkzeuggruppe schneiden~~ **erledigt 30.10.–01.11.2026** | Der Manifest-Diff war der harte, billige Beweis: 12 Release-Werkzeuge nach `tools-release.ts` (1 671 → 1 403), dann 6 Komponenten-Werkzeuge nach `tools-komponenten.ts` (1 403 → 1 035), am 01.11. die 2 Stil-Werkzeuge samt sechs Helfern nach `tools-stile.ts` (1 035 → 810), zuletzt die restlichen 27 Werkzeuge in sieben Fachmodulen (810 → 94; `tools.ts` ist der Komponist mit 0 Werkzeugen) | `manifest:render` (109 Werkzeuge, leerer Diff), `typecheck`, `lint`, `module:check`, `doku-konsistenz.test.ts`, `packages/mcp/test` (131) |
| 4 | ~~P3-7 Punkt 15 messen (`unifiersofjapan`)~~ **erledigt 31.10.2026** | Der einzige offene Treuepunkt mit unbekannter Ursache ist gemessen | Blindtest 16,98 / 16,34 / 21,26 %, Bandsumme 14,67 %, vier Ursachen benannt; Messprotokoll in `qualitaet.md`, kein Code geändert |
| 5 | ~~Entscheidung Punkt 1 (Capture-Standard) herbeiführen~~ **erledigt 31.10.2026** | Ohne sie blieb eine Grenze unentschieden statt bewusst — entschieden: Browser mit Rückfall (ADR-0027) | Frage-Dialog, ADR-0027, `import-browser-capture.test.ts` (4 Fälle), `typecheck`, `lint`, API-Schema |
| 6 | ~~`forms.ts`: CSV-Export als Rechnung herausziehen~~ **erledigt 31.10.2026** | Der billigste echte Schnitt: eine reine Formatierung mit vier Regeln, die eine Tabelle brechen können — `forms.ts` 1 313 → 1 285, `forms-csv.ts` (35 Zeilen) | `forms-csv.test.ts` (2 Fälle ohne Engine), `forms.test.ts` (22), `coverage-gate.test.ts`, `doku-konsistenz.test.ts` |
| 7 | ~~S7: menschlicher E2E-Weg der Bibliothek~~ **erledigt 31.10.2026** | Größter Produktnutzen ohne Produktentscheidung | `library-browser.test.ts` (1 Fall, 11,1 s) über den ganzen Weg in Chromium |
| 8 | ~~Punkt 13: CSS-Bildadressen der Quelle umschreiben~~ **erledigt 31.10.2026** | Schließt eine benannte Lücke der Runtime-Payload | `assets.test.ts` (13), `capture.test.ts` (16), `runtime-payload.test.ts` (16) |
| 9 | ~~Entscheidung Block 3 (Unframer als zweite Quelle)~~ **erledigt 01.11.2026** | Öffnet Block 4 (CMS); entschieden: Unframer wird die zweite Quelle | Frage-Dialog (Antwort „Unframer jetzt bauen"), ADR-0028, ADR-Index auf 0029 nachgezogen |
| 10 | ~~Unframer-Schritte 1–3 (Client, XML→IR, Dialog/CLI) und Schritt 4 (CMS-Schema)~~ **erledigt 01.11.2026** | Die entschiedene Quelle bekommt einen begehbaren Pfad und den ersten Block-4-Punkt | `unframer-client.test.ts`, `unframer-ir.test.ts`, `imports-project.test.ts`, `import-project.test.ts`, `cms.test.ts`, `imports-cms.test.ts`, Projekt-Fall in `framer-import-browser.test.ts`, `cli.test.ts`; `typecheck`, `lint`, `module:check` |

**Nicht in dieser Liste:** `store.ts`, `inspector.ts`, `capture-html.ts`, `mapper.ts`,
`bake.ts`, `motion.ts`, `apply.ts`, `lifecycle.ts`, `operations.ts` — sie stehen mit
Messung in `module.md` als „bleibt so". Ein Schnitt dort braucht zuerst eine **neue
Idee**, nicht einen neuen Anlauf.

---

## 6. Was ausdrücklich NICHT offen ist

Damit es nicht wieder aufgemacht wird:

1. **Der Import-Zyklus in der Oberfläche** (`app.js` → `app-projects.js` → `app-review.js`)
   ist **keine Lücke**. `.dependency-cruiser.js` erlaubt Zyklen innerhalb eines Pakets
   ausdrücklich als Frage der Dateiorganisation; die Regel `no-new-package-cycle` gilt auf
   Ordnerebene. `pnpm deps:check` ist grün.
2. **`store.ts` ist inhaltlich fertig.** 203 von 245 Methoden sind Delegaten; was bleibt,
   sind vier fachübergreifende Transaktionen und die Fassade.
3. **`inspector.ts`, `capture-html.ts`, `mapper.ts`** sind am 26.10.2026 **gemessen**
   geprüft und mit Begründung verworfen.
4. **`http-routes-sites.ts` (270 Zeilen)** ist an seiner fachlichen Grenze; die
   Betriebsgruppe wurde gemessen und verworfen.
5. **R14 (OSV-Frist 30.11.2026)** ist seit 22.10. geschlossen, ohne Ausnahme.
6. **R21 (Lizenz)** ist entschieden: alle Rechte vorbehalten, `LICENSE` liegt vor.
7. **R16 (Job-Queues)** ist eine Entscheidung, kein Rückstand.

---

## 7. Risiken und Grenzen, die bleiben

| Grenze | Was sie bedeutet | Wo sie steht |
|---|---|---|
| Datei und DB sind keine gemeinsame Transaktion (Import, Restore) | Bricht der zweite Schritt ab, sind Tabellen und Dateien auseinander; benannt statt weggeschraubt | R10, `docs/current/stand.md` |
| Framer-SSR als Grenze | Was eine Code-Komponente erst im Browser baut, fehlt im Server-HTML; der Browser-Capture holt es als Standard, ein Rückfall auf `static` bleibt als Fund sichtbar | P3-7, Punkt 1, ADR-0027 |
| Rasterung im Pixelvergleich | Die Boxen liegen auf dem Pixel; die Restdifferenz ist Kantenglättung und ein Fremd-Widget | `docs/agents/framer-import-restabweichung.md` |
| Tablet-Messung bei 900 px | Senifys Tablet endet bei 1023,98 px, Framer bei 1199 — bewusste Abweichung | S5 |
| Ein roter `master` wird erst nach dem Lauf sichtbar | Der Lauf ist der Wächter, nicht die Verhinderung: es gibt keinen Branch-Schutz und keine Merge-Queue | Block 7 |
| Ein Dokument wie dieses driftet | Deshalb ist es abgeleitet: bei Widerspruch gewinnen Code, ADR, Fahrplan, Stand | `docs/README.md` |

---

## 8. Belege und Wächter: was welche Aussage hält

| Aussage | Wächter / Beleg |
|---|---|
| Der Modulbestand stimmt mit dem Code | `pnpm module:check` gegen `scripts/render-modules.mjs`, `doku-konsistenz.test.ts` |
| Keine Quelldatei fehlt im Suchraum | `doku-konsistenz.test.ts` gegen `git ls-files` (die Datei muss **versioniert** sein) |
| Jede große Datei ist begründet | `doku-konsistenz.test.ts` läuft selbst durch `packages` und meldet jede Datei über 1 000 Zeilen ohne Eintrag |
| Risiko-Nummern sind synchron und Zeilenzahlen stimmen | `doku-konsistenz.test.ts` über `fahrplan.md`, `stand.md`, `architektur.md` |
| Jeder Routen-Schnitt steht im Arbeitsstand | `doku-konsistenz.test.ts` gegen alle `http-routes-*.ts` und `tools-*.ts` |
| Werkzeugzahl und Routen stimmen | `manifest:check`, `route-matrix:check` |
| Paketgrenzen | `pnpm deps:check` (`.dependency-cruiser.js`, jede Regel mit Grund) |
| Testzahlen | **nur** `docs/current/qualitaet.md`, erzeugt von `scripts/render-quality.mjs` |
| Browser-Tore laufen wirklich | `SENIFY_REQUIRE_BROWSER=1` im CI-Job `verify` |

---

## 9. Pflege dieses Dokuments

- **Nach jedem abgeschlossenen Schritt** wird hier nur die betroffene Zeile geändert; die
  ausführliche Begründung gehört in `docs/fahrplan.md` (Abschnitt „Arbeitsstand dieses
  Dokuments") und in `docs/current/stand.md`.
- **Keine Testzahlen, keine Coverage-Werte, keine Messläufe** in dieser Datei — sie
  würden beim nächsten Lauf falsch sein.
- **Bei Widerspruch** gilt die Rangfolge aus `docs/README.md`: Code und Tests, dann ADRs,
  dann `docs/fahrplan.md`, dann `docs/current/stand.md`, dann
  `docs/current/qualitaet.md`. Diese Datei steht darunter.
- **Wenn ein Block schließt**, wird er nicht gelöscht, sondern auf „erledigt (Datum,
  Commit)" gesetzt — die Frage „warum ist das so?" soll man später noch beantworten
  können.
