# Fluid Design System for Elementor — korrekte Anwendung

Nachgewiesen an Plugin 2.7.1 (Artem Semkin) auf einer bestehenden V3-Seite (Elementor 4.4.1), die zuvor handgeschriebene `clamp()`-Werte in `custom`-Einheiten enthielt. Plugin-Doku: https://artkrsk.github.io/fluid-design-system-for-elementor/guide und `/developers`.

## Was das Plugin wirklich tut (und nicht tut)

- Es fügt Controls mit `custom` in `size_units` die Einheit `fluid` hinzu (`Managers\Units::modify_control_settings`, Hook `elementor/element/after_section_end`). Für `fluid`-Werte entfernt es `{{UNIT}}` aus den Selektoren (nur Control-Typen `slider`, `dimensions`, `gaps`), sodass als Größe nur der gespeicherte String ausgegeben wird.
- **Preset-Modus:** gespeicherter Wert ist `var(--arts-fluid-preset--{id})`, z. B. Slider `{"unit":"fluid","size":"var(--arts-fluid-preset--gi-typo-2rem-3p4rem-3p2vw)"}`; Dimensions/Gaps analog pro Seite (`top`/`row`/… = `var(--arts-fluid-preset--…)`, `unit:"fluid"` auf Control-Ebene).
- **Inline-Modus:** gespeicherter Wert ist die vom Plugin-Editor berechnete vollständige `clamp()`-Formel als String bei `unit:"fluid"`. Das ist nur marginally besser als handgeschriebenes `clamp()` — für Tokenisierung Presets verwenden.
- Presets liegen im aktiven Kit unter `fluid_spacing_presets` / `fluid_typography_presets` (Repeater: `_id`, `title`, `min{size,unit}`, `max{size,unit}`, optional `override_screen_width_enabled` + `overriden_min_screen_width` / `overriden_max_screen_width`). Sie werden als `:root`-Variablen in die Kit-CSS (`post-{kitId}.css`) geschrieben: `--arts-fluid-preset--{id}: clamp(min(min,max), calc(…100vw-Screen-Interpolation…), max(min,max))`.
- Globale Screen-Breiten: Kit-Settings `min_screen_width`/`max_screen_width` (Default 360/1920). Fehlen sie im Kit, emittiert das Plugin die `:root`-Variablen trotzdem mit den Defaults — im ausgelieferten Kit-CSS nachweisen statt anzunehmen.
- Formel (2.7.x): `min + (max-min) * (100vw − Smin) / (Smax − Smin)`, geklemmt auf `min(min,max)`/`max(min,max)` (funktioniert auch invertiert). Für Nicht-px-Einheiten (rem/em/%) läuft ein zweiter Term über typisierte CSS-Arithmetik (`@supports (width: calc(1px * (1px / 1px)))` setzt `--arts-fluid-typed`; das Plugin emittiert diese Inline-CSS an `elementor-frontend`). Browser ohne typisierte Arithmetik (ältere iOS/Firefox ESR) fallen auf den Legacy-Term zurück — der skaliert rem/em falsch. Im Skill-Kontext dokumentieren, nicht als Fehler des Builds werten.

## Der nachgewiesene Fehler: handgeschriebenes clamp() ist kein Fluid

Symptom → Ursache → Korrektur → Gegenprobe (Golfclub-Seite, 393 Elemente):
- Symptom: 0 Werte mit Einheit `fluid`, 0 Presets im Kit, dafür 1.157 `custom`-Werte; fast jede Formel lag identisch als Desktop/Tablet/Mobil-Kopie vor. Post-CSS: 495.597 Bytes.
- Ursache: Der Builder schrieb `clamp(64px, 8vw, 126px)` o. Ä. von Hand in Custom-Slider/Dimensions und duplizierte sie pro Breakpoint. Das Plugin war installiert, wurde aber nie benutzt — es kann handgeschriebene Custom-Strings weder erkennen noch zentral ändern.
- Korrektur: Jede distincte reine `vw`-Formel als Preset anlegen (min/max + abgeleitete Screen-Breiten, s. u.), Werte auf `var(--arts-fluid-preset--id)` mit Einheit `fluid` umstellen, identische Tablet/Mobil-Kopien entfernen (Vererbung). Skript: `scripts/fluid-clamp-to-presets.php` (Stufen `analyze`/`presets`/`transform`/`verify`, Ausführung über Novamira `execute-php` oder WP-CLI-Bootstrap außerhalb des Webroots).
- Gegenprobe: Berechnete Werte an 390/820/1024/1440/1920 px vor/nachher verglichen — identisch bis auf ≤0,02 px (gerundete Screen-Breiten). Post-CSS danach 249.686 Bytes (−50 %), Re-Readback der Daten und Element-ID-Abgleich ohne Verlust.

## Screen-Breiten ableiten (handgeschriebenes clamp exakt nachbilden)

Eine Formel `clamp(MIN, Cvw, MAX)` (MIN/MAX in px oder rem) wird vom Plugin nur dann an **jeder** Breite exakt getroffen, wenn das Preset eigene Screen-Breiten (`override_screen_width_enabled: "yes"`) bekommt:

```
minPx = MIN in px (rem × 16), maxPx = MAX in px
Smin = round(minPx × 100 / C)
Smax = round(Smin + (maxPx − minPx) × 100 / C)
```

Beispiel `clamp(2rem, 3.2vw, 3.4rem)`: Smin = 1000, Smax = 1700. Die globalen 360–1920 **nicht** als Ersatz verwenden — sie verändern die Werte bei mittleren Breiten deutlich (z. B. `clamp(64px,8vw,126px)` bei 820 px: handgeschrieben 65,6 px, global-linear 82,3 px). Globale Breiten sind für neue, freie Presets gedacht, nicht für die Übersetzung bestehender Formeln.

Nach der Umstellung trotzdem an mindestens fünf Breiten nachmessen (inkl. einer Breite knapp ober-/unterhalb Smin und Smax); Rundung der Screen-Breiten auf ganze px erzeugt Abweichungen < 0,1 px.

## Schreibweg und Fallen

- **Presets anlegen:** `fluid/create-preset` (MCP/Ability) kann **keine** Custom-Screen-Breiten (`additionalProperties: false`) und `fluid/update-preset` kann min/max gar nicht ändern — nur Titel/Gruppe. Für Presets mit Override den Plugin-eigenen Writer verwenden: `Arts\FluidDesignSystem\Services\KitRepeaterService::add_item($kit, 'fluid_typography_presets'|'fluid_spacing_presets', $item)` bzw. `update_item(...)` (merged Felder, spiegelt Autosave). Niemals Kit-Meta direkt per `update_post_meta` schreiben. Deterministische, sprechende `_id`s vergeben (`gi-typo-2rem-3p4rem-3p2vw`), damit Umstellungen reproduzierbar sind.
- **CSS-Cache-Falle:** Nach `KitRepeaterService`-Writes per PHP ist `post-{kitId}.css` nachgewiesenermaßen **veraltet** (globale Formel statt Override). Danach Files-Cache gezielt invalidieren (`\Elementor\Plugin::$instance->files_manager->clear_cache()`), Seite normal aufrufen (löst Regeneration aus) und die Datei selbst lesen: Override-Zahlen müssen in der `:root`-Var stehen. Novamira-Element-Writes regenerieren die Post-CSS dagegen zuverlässig.
- **Element-Werte setzen:** Slider `{"unit":"fluid","size":"var(--arts-fluid-preset--id)"}`; Dimensions/Gaps pro Seite den `var(...)`-String und `unit:"fluid"` auf Control-Ebene. Novamira `elementor-edit-element` akzeptiert beide Formen und validiert sie. Tablet/Mobil-Variante entfernen = Wert auf `null` setzen (Schlüssel bleibt leer und wird beim Rendern ignoriert → Vererbung vom Desktop). Im Bulk-Skript Schlüssel ganz entfernen und danach Deep-Equality mit der Basis prüfen.
- **Dimensions nur auf `fluid` stellen, wenn jede Seite ein eigenständiges CSS-Maß ist.** Nackte Zahlen ohne Einheit (`"10"`) brauchen das angehängte `{{UNIT}}` und würden bei `fluid` einheitenlos. Vor dem Setzen alle Seiten prüfen; bei nackten Zahlen `custom` behalten (Seiten mit `var(--arts-fluid-preset--…)` funktionieren dort genauso, nur ohne Token-Semantik im Editor).
- **Wrapper-Formeln:** `calc(0.04 * clamp(...))`, `var(--token, clamp(...))`, `min(1256px, 100% - clamp(...) * 2)` — inneren `clamp()` durch `var(--arts-fluid-preset--id)` ersetzen, Einheit `custom` behalten. Auf diese Weise bleiben komplexe Ausdrücke funktionsgleich, die gemeinsame Formel existiert aber nur noch als Preset.
- **Nicht konvertieren:** `clamp()` mit `vh`/`svh` (höhenbasiert, z. B. Hero-Höhen), Container-Units `cqw`/`cqh` (vom Query-Container abhängig), und Controls fremder Plugins (`wpghr_*` u. a.), deren Werte per JS gelesen werden — die Einheit `fluid` würde dort als String durchschlagen. Diese bleiben `custom` und sind im Bericht zu benennen.
- **Gruppen:** Typography-Gruppe für `typography_font_size*`, Spacing-Gruppe für Padding/Margin/Gaps/Slider-Abstände. Gemischt genutzte Formeln in eine Gruppe legen (Editor zeigt alle Presets), nicht doppelt anlegen.
- **Editor-Gegenprobe:** Nach der Umstellung ein umgestelltes Control im Editor öffnen — es muss `fluid` + Presetname zeigen (nicht den Formeltext). Ein Preset, das nur im Kit liegt, aber nirgends verwendet wird (oder umgekehrt eine `var()`-Referenz ohne `:root`-Definition in der Kit-CSS), ist ein Fehler: `fluid/list-presets` gegen `var(--arts-fluid-preset--…)`-Verwendungen in den Post-CSS-Dateien abgleichen.

## Abnahme-Checkliste Fluid

1. `fluid/list-presets`: Gruppen und Presets vorhanden, Custom-Screen-Breiten wie berechnet.
2. Kit-CSS enthält jede `--arts-fluid-preset--{id}`-Variable genau mit den berechneten Screen-Zahlen (Cache vorher invalidiert).
3. Keine reinen `vw`-`clamp()`-Strings mehr in Elementor-Daten — außer benannten Ausnahmen (`wpghr_*`, `vh`/`svh`, `cq*`).
4. Berechnete Werte (font-size/padding/gap) an ≥5 Breiten vor/nachher identisch.
5. Post-CSS-Bytes vorher/nachher notieren; identische Responsive-Kopien entfernt (Zahl der entfernten Varianten berichten — vierstellige Zahlen sind ein Bloat-Befund des Ausgangsimports, kein Fehler der Dedup).
6. Editor: ein Slider- und ein Dimensions-Control zeigen `fluid` + Preset.
