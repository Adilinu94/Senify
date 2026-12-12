# T6-Vergleich: Generator-Vorschlag vs. WP-Ist-Stand

## Elementtypen (Vorschlag vs. WP)
- button: 16 vs. 65
- container: 251 vs. 205
- heading: 34 vs. 34
- icon: 0 vs. 3
- image: 13 vs. 28
- nav-menu: 2 vs. 2
- text-editor: 82 vs. 119
- video: 2 vs. 2
- wpghr-inline-svg: 7 vs. 0
- wpghr-marquee: 1 vs. 0

## Überschriften
- Nur im WP-Stand (fehlt im Vorschlag): 0 
- Nur im Vorschlag: 0 

## Bilder (URLs)
- Nur im WP-Stand: 0 
- Nur im Vorschlag: 0 

## Buttons
- Vorschlag: 16 | WP: 65

## Fluid-Presets
- Genutzt im Vorschlag: 40 | im WP-Stand: 41
- Nur im WP-Stand (Vorschlag nutzt sie nicht): gi-typo-1p8rem-2p65rem-3vw
- Nur im Vorschlag: keine

## Bewertung
- Keine fehlenden Überschriften/Bilder im Vorschlag gegenüber dem WP-Stand.

## Klassifikation der verbleibenden Deltas (2026-12-06)
- Buttons 16 vs. 65: Vorschlag belasst Inline-Links als Text/Links; WP-Builder machte Karten-Links zu Button-Widgets. Inhaltlich gleich (Headings/Bilder 0 Diff), Klassifikationsdifferenz.
- Container 251 vs. 205 / Text-Editor 82 vs. 119: Vorschlag spiegelt die Quell-Wrapperstruktur; WP-Builder hat mehr zusammengefasst.
- icon (WP 3) vs. wpghr-inline-svg (Vorschlag 17): unterschiedliche Icon-Strategie, SVG-Markup liegt im Bilder-Manifest.
- Fluid 40 vs. 41: gi-typo-1p46rem-2p55rem-2p65vw wird nur an Container-ererbten Schriftgroessen verwendet; Generator emittiert Typografie nur an Widgets. Akzeptiertes Delta.
- nav-menu (2=2): Menu-Slug im Vorschlag leer (Apply-Schritt, Fallback im Mapping-Report).
