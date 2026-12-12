# Interaktive HTML-Entwürfe in Elementor V3

## Stile übernehmen

- Ein klassisches V3-Widget kann einen zusätzlichen inneren Wrapper ausgeben. Position und Außenabstand am Widget messen. Farbe, Bildzuschnitt und Button-Innenabstand am tatsächlich gezeichneten Knoten prüfen. Bei einer Bildkachel mit fester Höhe braucht `object-fit: contain` eine auflösbare Höhe für Bild und Zwischen-Wrapper. Bildgröße und Objektpassung im Bildregler belassen und bei Bedarf die Wrapper-Höhe ergänzen.
- CSS-Shorthands mit `var()` können leere Longhands im CSSOM liefern. Bei fehlenden Eckradien die berechneten Eckwerte je Breakpoint im nativen Dimensionsregler setzen. Unveränderte responsive Werte explizit speichern, wenn Elementor an einer Grenze einen eigenen Default setzt, etwa Breite `100%` für ein schrumpfendes Element.
- Bei `1fr 1fr` sind automatische Mindestbreiten relevant. Für den Test die breiteste Label-Zelle kennzeichnen und zusätzlich einen schmalen Viewport verwenden. Ein `min-inline-size: 0`-Reset kann eine zusätzliche Zeile erzeugen.
- Für Zwischenbreiten die Custom-Einheit eines Reglers als `var(--projekt-wert, <Basiswert>)` ablegen. Media Queries setzen die Variable. Eine neue Einstellung im Editor ersetzt den Wert samt Fallback. Teste auf beiden Seiten der zusätzlichen Schwelle.
- Häufige Quellklassen wie `.site-header` und `.site-footer` kollidieren mit Theme-Styles. Projektspezifische Klassen verwenden und Herkunft des abweichenden Computed Style prüfen.
- Bei registrierten variablen Fonts mit aktiver Weight-Achse das Live-Schema für `typography_weight` als Slider prüfen. Elementor 4.4 blendet dann `typography_font_weight` aus. In der generierten CSS-Regel muss `font-weight: <Zahl>` erscheinen. Gibt die Font-Registrierung `@font-face` ohne Gewichtsbereich aus, mit `document.fonts` und Textmaßen prüfen. Ein ergänzendes `@font-face` mit originalem Bereich auf die Projektfamilie beschränken. Familienauswahl und Gewicht bleiben native Regler.
- Elementor rendert einen leeren Text-Editor unter Umständen gar nicht. Animierte dekorative Flächen als kleine native Container mit Breite, Mindesthöhe, Farbe und Radius bauen. So erhält GSAP ein gerendertes Ziel.

## Zustände auf Widgets abbilden

| Quellenzustand | Elementor-Inhalt | Laufzeit-Stück bei fehlendem Regler |
|---|---|---|
| Video-Intro mit Standbild, Überspringen, Wiederholen und Ende | Bild, selbst gehosteter Video-Widget, Button und Überschrift | Das `video` aus dem Widget verwenden. `playing`, `ended`, Fehler, Start-Timeout, `playsInline`, Fokus und reduzierte Bewegung prüfen. |
| Aufklappbares Menü mit gemischten Links und Inhalten | Native Menü-/Accordion-Widgets prüfen. Bei individuellem Trigger native Container und Button-/Text-/Icon-Widgets kombinieren. | `details` und `summary` können passende Container-Tags sein, sofern die installierte Render-Whitelist sie unterstützt. Escape und Schließen außerhalb erhalten. |
| Auswahl mit einem sichtbaren Panel und Film pro Eintrag | Native Tabs prüfen. Bei abweichender Struktur native Buttons, benannte Panels und editierbare Medien. | Aktives Panel, `hidden` und `aria-pressed` setzen. Filme aus den Widget-Links öffnen. Dialog schließen, Video stoppen, Fokus zurückgeben. |
| Endloses Logo-Band mit Pause | Ein editierbarer Streifen aus Bild-Widgets | Zweite Kopie zur Laufzeit aus dem gerenderten Streifen bilden und aus Fokus und Accessibility Tree nehmen. Distanz nach dem Laden ausmessen. |

Bei individuellen Container-Tags den erlaubten Satz minimal und projektbezogen halten. In der Voransicht und im Frontend prüfen. Linkattribute wie `role`, `aria-pressed` und `aria-expanded` gehören auf das Element mit Tastaturfokus. Ein als Button genutzter Anker braucht Aktivierung über Enter und Leertaste.

An einem repräsentativen Widget prüfen, ob ein geänderter Titel, ein Bild oder ein Stilregler bis in die Ausgabe gelangt. In der Editor-Vorschau sollten versteckte Panels erreichbar bleiben und Animationen die Auswahl nicht abfangen.

## Vergleich

`scripts/compare-v3-layout.mjs` nimmt einen JSON-Plan und schreibt die Messwerte in `report.json`. Die Quelle kann lokales HTML oder eine URL sein. Desktop-, Tablet- und Mobilgrößen sowie Werte an zusätzlichen Grenzen eintragen. Die Selektorpaare dürfen auf einen inneren Heading- oder Bildknoten zeigen.

```json
{
  "source": "reference/index.html",
  "target": "https://project.local/preview/",
  "viewports": [[1440, 1000], [820, 1000], [390, 844]],
  "selectors": {
    "Titel": {"source": "#hero h1", "target": "#hero .elementor-heading-title"},
    "Footer": "#kontakt"
  },
  "tolerance": 2,
  "output": "layout-comparison",
  "screenshots": "full",
  "allowLocalCertificate": true
}
```

Optional `puppeteerManifest` und `chrome` als lokale Pfade setzen. `allowLocalCertificate` ist für lokale Testinstallationen gedacht. Ein einzelner Selektor gilt für beide Seiten. Für ein Paar kann `tolerance` in Pixeln abweichen, wenn die gemessenen Knoten unterschiedliche Außenwrapper haben.

Das Script prüft Einzelübereinstimmung, Geometrie, Bildfehler und horizontales Überlaufen. Es wartet auf Font- und Bilddekodierung. Ganzseitenaufnahmen können Lazy-Bilder sonst leer erfassen. Es startet mit reduzierter Bewegung. Bewegungsphasen separat bei normaler Bewegung prüfen. Einen einmaligen ScrollTrigger prüfen, bevor die Testfahrt ihn auslöst. Im Test `scrollIntoView({behavior:'instant'})` verwenden und die Sichtbarkeit vor dem Messen abwarten.
