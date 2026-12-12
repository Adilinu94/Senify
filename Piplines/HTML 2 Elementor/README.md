# HTML 2 Elementor — Pipeline

Lebende Pipeline: lokaler HTML/CSS/JS-Entwurf (oder Referenz-URL) → bearbeitbare Elementor-V3-Seite, **nativ im Elementor-Editor einstellbar**, mit automatischen SEO-Verbesserungen und selbstkritischer Abnahme-Schleife. Seit Runde 34 existiert ein zweiter Bauweg auf **Elementor V4 Atomic** (`build-v4-tree.mjs` + `check-v4-tree.mjs`, Golfclub-E2E #3255 belegt); V3 bleibt der ausgereiftere Pfad (Formulare/Nav/Motion nativ), V4 v1 degradiert diese zu Containern (Details: SKILL.md „V4-Generator").

## Fester Stack (immer in dieser Reihenfolge)

1. **Novamira** — Zugang, validierte Writes, Live-Schemas, Fluid-/WPCode-Abilities.
2. **Fluid Design System for Elementor** — flexible Maße als Presets (`fluid`), nie handgeschriebenes `clamp()`.
3. **PRO Elements** (Elementor-Pro-Funktionen: Theme Builder, Forms, Nav-Menu, Popups, Loop Builder, Dynamic Tags …) — Palette der nativen Widgets.
4. **WP GSAP Motion** — **alle** besonderen Effekte/Animationen als native Panel-Regler (`wpghr_*`), inkl. eigener Widgets (Marquee, Split Hero, Stacking Cards …). Kein eigenes GSAP-JS.
5. **WPCode Lite** — nur als letzte, einzeln benannte Ausnahme (z. B. PHP-Hook mit frühem Zeitpunkt, Schema-JSON-LD ohne SEO-Plugin). HTML-Widgets und Custom-CSS sind kein Regelwerkzeug.

Alles andere (fremde GSAP-Plugins, CSS-Dateien des Entwurfs, JS-Bibliotheken der Vorlage) wird in native Regler übersetzt oder als dokumentierte Lücke gemeldet.

> **PHP-Sicherheit (Pflicht):** Änderungen an PHP-Dateien nur über Schatten-Datei mit Lint-Gate (`token_get_all` mit `TOKEN_PARSE`) vor dem Ersetzen, mit Backup vorher und HTTP-200-Prüfung danach. Niemals Rohtext an PHP-Dateien anhängen. Details und Vorfall: SKILL.md Abschnitt 7 und CHANGELOG Runde 15.

## Struktur

```
HTML 2 Elementor/
  README.md                  diese Übersicht
  skill/html-to-elementor-v3/ kanonischer, lebender Skill (SKILL.md + references/ + scripts/)
  docs/
    stack-research.md        Rollen/Abl abilities der fünf Stack-Partner, Entscheidungsreihenfolge
    seo-automation.md        automatische SEO-Verbesserungen im Generator + Gates
    self-evaluation-loop.md  Kritische Selbstbewertung: Rubrik, Fehler-Taxonomie, Stoppkriterien
    pipeline-build-plan.md   vollständiger Bauplan v2 (Phasen, Schemas, Tests T1–T8)
  fixtures/                  Test-Fixtures (HTML + erwartete Inventar-/Token-Ergebnisse)
  projects/<projekt>/        pro Projekt: inventory.json, tokens, reports, tree.json, Screenshots
  templates/kit-export/      Manifest-/Template-Hüllen für den Kit-Export (aus analysierten Kits)
```

Der Skill in `skill/html-to-elementor-v3/` ist die **kanonische** Fassung; die installierte Kopie unter `~/.agents/skills/html-to-elementor-v3/` wird nach jeder Änderung von hier synchronisiert (und umgekehrt nur mit anschließendem Abgleich hierher). Änderungen folgen der Skill-Regel: Symptom → Ursache → Korrektur → Gegenprobe, keine Projekt-IDs/Zugangsdaten in wiederverwendbaren Scripts.

## Pipeline auf einen Blick

0. **Stack-Preflight** — Plugin-Versionen/Aktivierung, Fluid-Presets, GSAP-Scanner, WPCode-Inventar, SEO-Plugin-Erkennung.
1. **Inventar** — `capture-v3-reference.mjs`: Baum + Kaskade + Samples je Viewport (inkl. Animations-Inventar).
2. **Token** — `inventory-to-tokens.mjs` + Motion-Mapping (§stack-research) → Kit-Tokens, Fluid-Presets, SEO-Vorschläge.
3. **Bau** — `build-v3-tree.mjs`: Sections → V3-Bäume mit `__globals__`, Fluid-Vars, `wpghr_*`-Motion-Reglern, SEO-Semantik, Höhen-Approximation (`height`→`min_height` mit Protokoll), opt-in Varianten-Dedup und Single-Child-Kollaps, `evidence-hints.md` je Build.
4. **Apply** — Novamira (validiert, sectionweise, Hash-geschützt) oder Kit-Export. Vorher: Media-Sideload (`execute-php`, Chargen ≤8) und Font-Registrierung (`Custom_Fonts::save_meta()`), danach `project.images`/`fonts` im Projekt nachführen und neu bauen.
5. **Selbstprüfung** — Gates + Metriken + Motion-Zustandsmatrix + SEO-Gates + **Rendered-Gate im Frontend** (`check-rendered-seo.mjs`: H1 gerendert, Bilder, Anker) und Layout-Vergleich gegen die Vorlage; Fehler in Generator/Config fixen, Section regenerieren, erneut messen.
6. **Lernen** — Befund in Skill-Referenzen/Scripts zurückschreiben; Kit-Export als Bibliothek ablegen.

Details: `docs/pipeline-build-plan.md` (verbindlich), Stack: `docs/stack-research.md`, SEO: `docs/seo-automation.md`, Selbstprüfung: `docs/self-evaluation-loop.md`.
