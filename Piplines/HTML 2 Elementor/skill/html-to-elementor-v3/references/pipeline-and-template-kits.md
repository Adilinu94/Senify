# Pipeline und Template-Kit-Lektionen

Der Skill ist ein prüfbarer Arbeitsablauf, keine Ein-Klick-Pipeline. Diese Referenz beschreibt die Pipeline-Stufen, die sich aus dem Arbeitsablauf ergeben, und was fünf analysierte kommerzielle Template-Kits (Aurelis, Conova, Elunar, Healtho, Unest; je `manifest.json` + `templates/*.json` + Screenshots) dafür hergeben. Die Kits wurden 2026-12-06 vollständig maschinell ausgewertet (6.250 Elemente, alle `global.json`/`manifest.json`).

## Was die Kits beweisen

| Befund (5 Kits) | Lehre für Build/Pipeline |
|---|---|
| Alle Kits V3 (`container`+`widget`), kein einziges Atomic-Element — auch das mit Elementor 4.2.4/4.4.0 gebaute | V3 bleibt das korrekte Zielmodell, unabhängig von der installierten Elementor-Hauptversion. |
| 0 HTML-Widgets, 0 Custom-CSS-Blöcke, 0 selbst gesetzte CSS-Klassen auf 6.250 Elementen | „Null HTML, null Projekt-CSS“ ist produktionsrealistisch. Als hartes Abnahme-Gate zählen: HTML-Widgets, `custom_css`-Settings und `_css_classes` im Export. |
| Keine einzige `clamp()`-/Container-Unit-/`var()`-Custom-Formel; Einheiten: px (dominant), %, em (Zeilenhöhe), deg, fr | Kommerzielle Kits nutzen klassische Breakpoint-px. Handgeschriebene clamp-Formeln pro Breakpoint (Golfclub-Befund) sind weder Kit-Standard noch Plugin-Nutzung. Fluid nur über das Fluid-Plugin als Preset (siehe [fluid-design-system.md](fluid-design-system.md)) oder gar nicht. |
| Global Kit in allen fünf mit identischem Gerüst: 4 System-Farben + 3–7 Custom-Farben, 4 System-Typografien + 6–14 Custom-Typografien mit semantischen Namen (H3–H6, Hero, Accent, Small Label, Count, 404 …), Kit-`__globals__` bindet Body/H1–H6/Button/Link/Formular an diese Token | Token zuerst als semantische Skala anlegen und an Kit-Defaults binden, erst dann Widgets mit `__globals__`-Referenzen füllen — nicht Widget für Widget Rohwerte setzen. Custom-Typografien: die System-Slots (Primary/Secondary/Text/Accent) als H1/H2/Body mitbenutzen statt alles doppelt anzulegen (drei Kits tun genau das). |
| Breakpoints überall unverändert 768/1025, Container-Breite 1280–1300 px | Globale Breakpoints nicht anfassen, außer die Referenz beweist eine eigene Grenze. Container-Breite ist Kit-Sache, keine Seiten-Sache. |
| Typografie-Größen im Kit in em/rem/px gemischt; Healtho/Unest definieren komplette px-/rem-Skalen, Aurelis/Elunar em-Skalen | Die Einheit der Skala folgt der Referenz; wichtige ist die Konsistenz (eine Skala, überall gebunden), nicht die Einheit. |
| Responsive Varianten: Aurelis/Elunar/Healtho speichern Varianten überwiegend **mit** Desktop-Basis, Conova überwiegend **ohne** Basis (10.312 Varianten-Keys, 83 % ohne Basis) | Editor-Verhalten: gerätenspezifische Edits erzeugen Varianten-Keys unabhängig von der Basis. Für die Pipeline gilt: Variante nur emittieren, wenn der berechnete Wert an diesem Breakpoint von der Vererbung abweicht (aus dem Inventar pro Viewport ableitbar). Alles andere ist Bloat (Gegenbefund Golfclub: 5.154 identische Varianten entfernt). |
| Widget-Palette: Kern (heading, text-editor, icon-list, button, icon, image, divider, counter, social-icons) + Plugin-Widgets. Pflicht-Plugins überall: ElementsKit Lite; dazu JeKit, MetForm, UAE/Header-Footer, Gum Addon, RTMKit, Skyboot Icons | Die Plugin-Abhängigkeit ist Teil des Builds, kein Nachgedanke: vor der Strukturentscheidung Widget-Palette gegen installierte/aktivierbare Plugins prüfen und im Manifest deklarieren (s. u.). Auf der Zielinstallation vorhandene, aber inaktive Plugins (ElementsKit/Jeg/MetForm) erst aktivieren oder deren Widgets vermeiden. |
| Formulare und wiederkehrende Blöcke als eigene Section-Templates (`form-contact.json`, `block-appointment-form.json` …); Header/Footer als `section-header`/`section-footer` | Wiederkehrende Komponenten als Sections bauen und wiederverwenden, nicht pro Seite kopieren. Formular-Aktion (MetForm o. ä.) ist Plugin-Entscheidung der Palette, keine HTML-Kopie. |
| `manifest.json`: `manifest_version`, `kit_version`, `templates[]` mit `name/screenshot/source/preview_url/type/category/metadata.template_type/elementor_pro_required`, `required_plugins[]` (name/version/file/author), `images[]` (27–53) | Das Kit-Format ist ein brauchbares Pipeline-Ausgabeformat: importierbar (Template Kit Import), mit Screenshots als QA-Referenz und Pflicht-Plugin-Deklaration als Preflight. |
| Template-JSON-Hülle: `{version:"0.4", title, type, metadata, content[, page_settings]}`; Kit-Settings liegen in `global.json → page_settings` | Beim Export/Import genau diese Hülle verwenden; Kit-Settings **nicht** in `content[0].settings` suchen. |

## Pipeline-Stufen (Zielbild)

0. **Intake:** HTML-Quellen einfrieren, Varianten benennen, Referenzen pro Breakpoint sichern (Skill §1).
1. **Inventar:** `scripts/capture-v3-reference.mjs` — Strukturbaum, aufgelöste Kaskade, wirksame Werte je Viewport (Skill §1, `html-inventory.md`).
2. **Token-Extraktion:** Farben, Typo-Skala (semantisch), Container-Breite → Global-Kit-`page_settings` im Kit-Format oben; Fluid-Presets für clamp-artige Muster nach `fluid-design-system.md` (Screen-Breiten ableiten).
3. **Paletten-Preflight:** Erforderliche Widgets/Plugins gegen die Zielinstallation prüfen; `required_plugins`-Liste aus dem Manifest führen. Fehlt ein Plugin, Widget durch Kern-Äquivalent ersetzen oder Lücke melden — niemals still ein anderes Plugin-Widget mit gleichem Namen annehmen.
4. **Struktur:** Seiten in Sections zerlegen; wiederkehrende Komponenten als Section-Templates; Header/Footer getrennt (Theme Builder bzw. Section-Templates). Zuerst eine repräsentative Section kalibrieren (Skill §4).
5. **Build:** V3-Bäume mit `__globals__`-Bindungen und Fluid-Vars; Responsive-Varianten nur bei nachgewiesener Abweichung; **keine** handgeschriebenen `clamp()`-Strings in `custom`, keine HTML-Widgets, kein Projekt-CSS. Bilder vorher in die Mediathek übernehmen (Attachment-IDs), URLs im Manifest als `images[]` führen.
6. **Übertragung:** Novamira-Writes (validiert) oder Kit-Import; nach jedem Schreibschritt Daten zurücklesen und Post-CSS prüfen (Daten-Roundtrip ≠ CSS-Roundtrip, `v3-css.md`).
7. **Vergleichsschleife:** `compare-v3-layout.mjs` + `check-metrics.mjs` + berechnete-Werte-Tabellen an ≥5 Breiten; Fluid-Abnahme nach `fluid-design-system.md`.
8. **Abnahme-Gates (zählen, nicht schätzen):** HTML-Widgets = 0 (Ausnahmen benannt), Custom-CSS-Blöcke = 0 (Ausnahmen benannt), Fluid-`var()`-Referenzen ohne `:root`-Definition = 0, reine `vw`-clamps in `custom` = 0 (Ausnahmen benannt), Post-CSS-Bytes notiert, Editor-Roundtrip bestanden.
9. **Export:** Optional als Template-Kit ablegen (`manifest.json` mit Screenshots, `required_plugins`, `images[]`; `templates/global.json` mit `page_settings`) — damit wird ein Kundenbuild zur wiederverwendbaren Bibliothek statt zum Einzelartefakt.

## Scripts zu den Stufen

| Stufe | Script | Eingabe → Ausgabe |
|---|---|---|
| 0/1 Inventar | `scripts/capture-v3-reference.mjs` (vorhanden) | HTML/URL → `inventory.json` (Baum + Kaskade + Samples je Viewport). Läuft auch mit `puppeteer-core` als `puppeteer`-Alias + System-Chrome (getestet). |
| 2 Token-Extraktion | `scripts/inventory-to-tokens.mjs` | `inventory.json` → `tokens.json` (Kit-Fragmente: semantische Typo-Skala, Farben nach Häufigkeit/Kontext), `fluid-presets.json` (Formeln mit abgeleiteten Screen-Breiten — IDs/Vergleichswerte identisch zum WP-Umbau-Skript), `sections.json` (Section-Gerüst), `report.md`. Body-eigene Styles fehlen im Inventar (nur `body *`) und sind gesondert zu übernehmen. |
| 2/6 Fluid-Umbau | `scripts/fluid-clamp-to-presets.php` | Bestehende WP-Seiten: handgeschriebenes `clamp()` → Presets (siehe [fluid-design-system.md](fluid-design-system.md)). |
| 7/8 Abnahme-Gates | `scripts/check-v3-gates.mjs` | Exportierte Elementor-Daten (+ optional Kit-CSS) → Zählbericht: HTML-Widgets, Custom-CSS, Klassen, reine `vw`-Clamps, Fluid-Nutzungen vs. Definitionen (Exit 1 bei HTML-Widgets oder undefinierten Fluid-Variablen), Dedup-Kandidaten, Einheiten. Getestet am Golfclub-Vorher/Nachher: 442 → 17 (nur `wpghr_*`-Ausnahmen) Vorkommen, 4.491 → 0 Dedup-Kandidaten, 188 Fluid-Nutzungen / 41 Definitionen ohne Lücke. |
| 7 Vergleich | `scripts/compare-v3-layout.mjs`, `scripts/check-metrics.mjs` (vorhanden) | Geometrie-/Metrik-Abgleich Original↔Ziel. |

Nicht skriptiert bleibt Stufe 4/5 (Section-Gerüst → konkrete V3-Bäume): Das ist die kalibrierte Handarbeit des Skills (§4), gespeist aus `sections.json` + Tokens statt aus Rohwerten. Ein Generator, der Bäume ohne diese Kalibrierung schreibt, würde genau die Fehler erzeugen, die die Gates danach zählen.

## Grenzen

- Die Kits sind Envato-Template-Kits (B2C-Demos mit Lorem-Inhalten und Fremdbildern). Sie beweisen Struktur-Disziplin, nicht Inhalts- oder Barrierefreiheitsqualität. Bilder, Texte und Plugin-Lizenzen (ElementsKit Pro, MetForm Pro o. ä.) sind pro Projekt neu zu klären.
- Fluid ist in keinem der fünf Kits vorhanden. Die Fluid-Entscheidung folgt der Referenz (clamp-/vw-basierte HTML-Entwürfe → Fluid-Presets; klassische Breakpoint-Entwürfe → px/Breakpoints wie in den Kits). Beides ist legitim; illegitim ist nur handgeschriebenes `clamp()` ohne Token.
