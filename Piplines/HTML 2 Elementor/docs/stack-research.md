# Stack-Recherche: Novamira · Fluid · PRO Elements · WP GSAP Motion · WPCode Lite

Stand 2026-12-06, verifiziert an der Installation `hcm.local` (Elementor 4.4.1, PRO Elements 4.4.0, Fluid Design System 2.7.1, WP GSAP Motion 4.3.0, WPCode Lite 2.4.2, Novamira 1.12.16/Pro 1.14.0) plus Plugin-Dokumentationen im Code.

## 1. Novamira — Zugang und Schreibweg

- Abilities: Elementor (Schema lesen, Content lesen/schreiben/editieren, Templates, Bedingungen, v3 Global Colors/Typography, Cache leeren), Fluid (`fluid/list-presets`, `create-preset` u. a.), WPCode (Snippets listen/prüfen), `execute-php`, Datei-Zugriff.
- Schreibregeln: Server validiert gegen das Live-Schema und liefert bei Fehlern das kompakte Schema inline — **vor** dem ersten Write der Widgettypen Schema lesen. Nach jedem Write Daten zurücklesen (`not_persisted` beachten, fehlende Keys ≠ gespeicherte Werte).
- Fallen (belegt): Session kann ablaufen (`Session not found`) → Nutzer reconnectet, kein Workaround über Zugangsdaten. Parallele Sessions auf derselben Seite möglich → Hash-Vergleich des Datenstands vor Apply (Plan §3.4).
- Fluid-Presets mit Custom-Screen-Breiten lassen sich per Ability **nicht** anlegen (`create-preset` ohne Override-Felder; `update-preset` ohne min/max). Dafür Plugin-Writer `KitRepeaterService` per `execute-php` verwenden (Details im Skill `references/fluid-design-system.md`).

## 2. Fluid Design System for Elementor — Maße als Tokens

- Presets im Kit (`fluid_spacing_presets`/`fluid_typography_presets`), Anwendung als Einheit `fluid` mit Wert `var(--arts-fluid-preset--id)`; globale Screen-Breiten 360–1920 (Default), pro Preset überschreibbar.
- Pipeline-Regel: Jede flexible Vorlage-Formel (`clamp(...vw...)`) wird per abgeleiteter Screen-Breiten exakt nachgebildet (`scripts/fluid-clamp-to-presets.php` / `inventory-to-tokens.mjs`), niemals als Hand-String in `custom` übernommen.
- Keine Fluid-Anwendung auf `vh/svh`, `cqw/cqh`, Prozent-Compounds oder fremde JS-gelesene Controls (`wpghr_*`) — Ausnahmen im Mapping-Report.
- Kit-CSS nach PHP-Writes invalidieren und Datei lesen (belegte Cache-Falle).

## 3. PRO Elements — die native Widget-Palette

PRO Elements definiert `ELEMENTOR_PRO_VERSION`, sobald kein echtes Elementor Pro aktiv ist, und bringt die Pro-Module als native Widgets/Features mit (Module u. a.): `forms`, `nav-menu`, `theme-builder`, `popup`, `posts`, `gallery`, `carousel`/`nested-carousel`, `pricing`, `countdown`, `share-buttons`, `social`, `sticky`, `motion-fx`, `custom-css`, `dynamic-tags`, `loop-builder`/`collection-loop`, `mega-menu`, `flip-box`, `hotspot`, `table-of-contents`, `video-playlist`, `off-canvas`, `floating-buttons`, `animated-headline`, `lottie`, `search`, `code-highlight`, `blockquote`, `global-widget`, `display-conditions`, `custom-attributes`, `page-transitions`, `scroll-snap`, `variables`.

Pipeline-Folgerungen:
- **Palette = Elementor + PRO Elements.** Formulare (echte Aktionen statt Mailto-Fake), Theme-Builder-Header/Footer mit Bedingungen, Nav-Menu mit Dropdown, Post-Listen und Popups sind **native** Werkzeuge und stehen über jedem HTML-Eigenbau.
- Preflight muss prüfen: PRO Elements aktiv? (Bei aktivem echten Pro bleibt es inaktiv.) Version zum Elementor-Stand passend? (Header: Requires WP ≥ 6.8 hier beachten.)
- `custom-css`-Modul existiert, ist aber **kein** Freibrief: Skill-Regel bleibt „Stilregler als Eigentümer“; Custom CSS nur mit konkreter Reglerlücke als benannte Ausnahme.

## 4. WP GSAP Motion — alle Effekte nativ

Eigenes Plugin (Ordner `wp-gsap-heading-reveal`, v4.3.0): 38 Effekte in 4 Gruppen + 8 eigene Widgets, GSAP 3.15.0 lokal, Presets im Panel, Timing pro Breakpoint, Dashboard mit Nutzungs-Scanner.

- **Text** (Heading, Site/Page/Post-Titel, Text-Editor): Text Reveal (8 Bewegungen, optional Maske), Zeilen-Maske, Farbwechsel beim Scrollen, Farbverlauf-Sweep, Textmarker, Focus Reveal, Mask Reveal (6 Richtungen), Wipe, Scramble, Schreibmaschine, Letter-Spacing, 3D Letter Flip, Glitch, Liquid Wave, Counter.
- **Bild**: Mask Reveal (gegenläufig, Bild steht optisch still), Clip-Path Reveal (8 Formen), Parallax Zoom, Blinds (2–24), Grauwert→Farbe, Tilt, Ken Burns.
- **Container**: Kinder-Stagger (8 Bewegungen), Parallax, Pin (+Ausblenden/Zoom/Kinder-Reveal), Horizontal Scroll, Velocity Skew/Blur, Scroll-Fortschritt (Balken/Ring), SVG-Linie zeichnen.
- **Interaktion** (Erweitert-Tab jedes Widgets): Magnetisch, Shimmer, Spotlight, Scroll-Zustand (Header-Presets), Icon Roll.
- **Eigene Widgets**: Marquee (Pause/Speed/ziehbar), Split Hero, Stacking Cards, Odometer, Flip Gallery, Scroll Sequence (Canvas, Ladefenster ±8 Frames), Inline SVG (animierbar, sanitized), Vorher/Nachher (Draggable/Tastatur).
- **Dokument-Einstellungen** (Seiteneinstellungen → WP GSAP Motion · Dokument): Layout-Ergänzungen, Mobile/Tablet-Grenzen für Post-Stylesheet **und** Motion-Erkennung — pro Dokument (Header/Footer getrennt). Ergänzungen: native Slideshow behalten, Galerie-Index-Buttons per CSS-ID-Link, Menü-Panel-Verweis, Formular-`mailto:`-Aktion aus gespeicherter Empfängeradresse.
- **Globale Einstellungen** (Site Settings Tab): Standard-Easing/Dauer, Reduced-Motion-Verhalten (Standard: überspringen, Inhalt sichtbar), Split-Aufräumen, Mobile-Not-Aus, Scroll-Marker; Extras Lenis Smooth Scroll + Custom Cursor (opt-in, Dashboard gewinnt, nie bei Reduced Motion).
- **Schutzmechanismen**, die der Build respektieren muss: FOUC-`wpghr-pending`-Klasse mit 1,6-s-Failsafe; Scrubs nur mit `ease:'none'`; SplitText `aria:'auto'`; Marquee pausiert bei Fokus (WCAG 2.2.2); GSAP-Reconciliation mit Fremd-Cores (`Assets::reconcile`, `wpghr_conflicting_handles`, adoptierte Konsumenten) — **kein zweites GSAP** auf der Seite einführen.
- **Bekannte Grenzen**: Pin vs. Elementor-Sticky am selben Container; Horizontal Scroll braucht Überbreite; Scroll Sequence max. 90 Frames.
- **Nutzungs-Scanner** im Dashboard (Verwendungen je Effekt/Widget/Dokument) ist ein fertiges Audit-Werkzeug für die Selbstprüfung: nicht genutzte Effekte per Performance-Modus deaktivieren statt sie mitzuschleppen.

Pipeline-Regel: Jede Vorlage-Animation wird im Motion-Inventar (Stufe 1) mit Zielknoten, Trigger, Dauer/Delay/Easing/Stagger, Scroll-Start/-Ende, Scrub und Breakpoints erfasst und auf **genau einen** GSAP-Effekt/Widget + Panel-Werte abgebildet. Eigene JS/CSS-Animation ist nur zulässig, wenn ein Effekt nachweislich fehlt — dann Plugin-Erweiterung (Effektklasse + Runner + Editor-Payload, siehe Plugin-README „Einen Effekt hinzufügen“) **vor** WPCode-Eigenbau.

## 5. WPCode Lite — letzte Ausnahme, nie Regelwerkzeug

- Snippet-Typen (CSS/JS/HTML/PHP), Frontend-Positionen heißen `site_wide_header`/`site_wide_footer`, Aktivierung/Taxonomie/Cache getrennt verifizieren.
- Zulässige Gründe im Pipeline-Standard: (1) PHP-Hook, der vor dem Elementor-Renderer laufen muss (Einfügeort „Überall ausführen“ registriert an `plugins_loaded`; „Websiteweiter Header“ an `wp_head` ist dafür zu spät), (2) Schema-/Meta-Ausgabe, wenn kein SEO-Plugin vorhanden ist, (3) zwingende Drittanbieter-Einbettung ohne natives Widget.
- Nie zulässig als Ersatz für: Layout-CSS, Animationen (→ WP GSAP Motion), Maße (→ Fluid), Formularlogik (→ PRO-Elements-Form).
- Transport-Fallen (belegt, Skill `v3-css.md`): Code per `WPCode_Snippet` + `wp_slash()` + `save()` schreiben (direktes `wp_update_post` escaped `>` zu `&gt;`); PHP-Snippets unverändert `run_activation_checks()` prüfen, erst danach slashed speichern; gespeicherten Rohinhalt byteweise zurücklesen.
- Jede WPCode-Ausnahme wird im Projekt-Report mit Grund, Snippet-ID und Abnahmetest (Seite mit deaktiviertem Snippet muss brechen oder gleich aussehen — je nach Zweck) geführt. Zielzustand des Standards: **0 projektspezifische WPCode-Snippets** bei „ohne WPCode“-Aufträgen (siehe bestehende Referenz `without-wpcode.md`).

## 6. Entscheidungsreihenfolge (verbindlich)

Für jedes Gestaltungselement, in dieser Reihenfolge, bis ein Treffer eintritt:
1. Elementor-Kern-Widget/-Container-Regler (inkl. Global Kit/`__globals__`).
2. PRO-Elements-Widget/-Modul (Theme Builder, Form, Nav-Menu, Loop, Popup …).
3. Fluid-Preset für flexible Maße (statt `custom`-clamp).
4. WP-GSAP-Motion-Effekt/Widget für Bewegung (statt Eigen-JS/CSS).
5. Vorhandene Plugin-Erweiterung um optionale Regler (WP GSAP Motion Filter/Controls, Fluid-Filter).
6. WPCode-Snippet als benannte Ausnahme mit Abnahmetest.
7. HTML-Widget — nur dokumentierte letzte Ausnahme; zählt ins Gate.

Was diese Reihenfolge verletzt (z. B. Marquee als Eigen-`html` statt GSAP-Marquee-Widget, Sticky-CSS statt Scroll-Zustand), ist ein **Fehler** und wird von der Selbstprüfung als solcher gemeldet.
