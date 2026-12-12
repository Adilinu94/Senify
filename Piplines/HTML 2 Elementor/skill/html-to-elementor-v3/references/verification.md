# Verifikation: Quelltreue statt Fehlerfreiheit

## Gleiche Bedingungen herstellen

1. Original und Ziel im selben Browser, Viewport und DPR öffnen; angemeldete Admin-Leiste separat berücksichtigen.
2. Für jede Designvariante eine eigene Sitzung verwenden. Vor jedem Interaktionstest denselben Ausgangszustand herstellen, z. B. erstes Akkordeon offen, Menü geschlossen, Marquee nicht manuell gestoppt.
3. Fonts laden lassen, sichtbare Bilder dekodieren und echte Dateiauflösung sowie `currentSrc` kontrollieren. Das falsche responsive Thumbnail kann den richtigen Bildausschnitt unscharf erscheinen lassen.
4. Statische Layoutmessung und Bewegung in je einem Durchlauf prüfen. Für Layoutbilder im aktiven Browser-Tab jeden zu prüfenden Bildbereich in den Viewport scrollen, Reveal-Animationen auslaufen lassen und Endlosschleifen auf den gleichen Startstand setzen. Scrollposition vor jedem Vergleich wiederherstellen. Für Bewegungsbilder definierte Fortschritte und dieselbe Scrollrichtung verwenden. Fehlende Inhalte in einer Aufnahme im Live-DOM und mit einer Wiederholungsaufnahme prüfen.
5. Pro Sektion Screenshot-Paare aufnehmen. Zusätzlich Positionsmessungen relativ zur Sektion und absolute Abschnittsgrenzen erfassen. Nur relativ ausgerichtete Bilder können eine zu lange Gesamtseite verschleiern.
6. Mindestens eine Breite ober-/unterhalb jedes relevanten Breakpoints prüfen, einschließlich Tablet und Reduced Motion.

## Messpunkte semantisch zuordnen

Heading mit Heading, Bildfläche mit Bildfläche, sichtbare Buttonfläche mit Buttonfläche vergleichen. Ein Text-Widget-Wrapper hat andere Maße als ein ursprünglicher Absatz. Quellknoten und Zielknoten pro Messpunkt ausdrücklich festlegen. Bei einem umgebauten Formular den entsprechenden Kartenrahmen auf beiden Seiten messen, die eigentlichen Eingaben separat. Interne Grid-/Flex-Abstände eines neuen Wrapper-Knotens haben nur dann eine visuelle Bedeutung, wenn sich sichtbare Positionen ändern.

Erfassen: x/y, Breite/Höhe, Font-Familie/-Größe/-Gewicht, Letter-Spacing, Zeilenhöhe, Farbe, Hintergrund, Radius, Padding, Gap, Bild-Object-Position und sichtbare Transform-/Opacity-/Clip-Werte. Bei mehrzeiligem Text zusätzlich die Wörter je Zeile oder deren Einzelpositionen vergleichen: Im Praxistest bestanden 40 Box-Messungen, obwohl das Wortreveal wegen doppelter Leerzeichen anders umbrach. Fehlende erwartete Elemente sind Fehler; auf einer Variante bewusst nicht vorhandene Elemente gar nicht in deren Messvertrag aufnehmen.

## Kaskade richtig untersuchen

CSSOM-Walker müssen Style-Regeln mit leeren `cssRules` weiterhin aufnehmen; moderne CSS-Nesting-Unterstützung kann auch normalen Regeln eine leere Regelliste geben. Aktive Media- und Supports-Bedingungen berücksichtigen. Cross-Origin-Stylesheets können CSSOM-Zugriff verbieten: diese Einschränkung melden, nicht als „keine Regeln“ interpretieren. Die berechneten Werte liefern das Resultat, die passenden Regeln erklären dessen Ursache.

## Prüfscript

[check-metrics.mjs](../scripts/check-metrics.mjs) liest eine JSON-Datei mit `metrics` und einen projektspezifischen Messvertrag:

```json
{
  "tolerance": 1,
  "pairs": [
    {
      "source": "original-desktop",
      "target": "elementor-desktop",
      "checks": [
        {"label": "hero", "properties": ["x", "y", "w", "h"]},
        {"label": "heading", "properties": ["fontSize", "fontWeight", "color"]}
      ]
    }
  ]
}
```

```sh
node scripts/check-metrics.mjs /absolute/report.json /absolute/rules.json
node --test scripts/check-metrics.test.mjs
```

Numerische Geometrie innerhalb der angegebenen Toleranz akzeptieren, Strings exakt vergleichen. Pro Eigenschaft kann ein `tolerances`-Objekt im einzelnen Check gesetzt werden. Toleranzen vor dem Fix definieren und sachlich begründen; nicht erhöhen, um Fehler zu verstecken. Leere Messverträge, fehlende Messpunkte oder ungültige Zahlen schlagen fehl. Exitcode 0 bedeutet nur: der gewählte Messvertrag stimmt, nicht: das gesamte Design stimmt.

## Änderbarkeit der Gestaltung nachweisen

Für jeden benutzten Widget-Typ eine repräsentative Eigenschaft vom Editor-Control bis zur sichtbaren DOM-Regel verfolgen. Native Einstellungen zurücklesen, das generierte Post-CSS kontrollieren und die berechnete Eigenschaft messen. Vor Übergabe auf einer Vorschau eine native Änderung testen, etwa Schriftgröße, Buttonfarbe, Bildradius oder Formularfeldfarbe. Prüfen, ob eine verbliebene Skin-Regel den geänderten Wert verdeckt. Jede Ausnahme mit konkreter Reglerlücke und messbarem Verhalten begründen.

Für einen Test ohne Speichern die vorhandene Regel im Post-Stylesheet im Browser ändern und denselben sichtbaren Knoten erneut messen. Bei vererbten Werten kann die Regel auf einem Vorfahren stehen. Beispielsweise stylt das klassische Texteditor-Widget seinen Wrapper und das innere `h1` erbt die Schriftgröße. Bei klassischen Formularen die berechneten Farben im Normal- und Fokuszustand prüfen. Der Fokus-Selektor einer optionalen Ergänzung muss die Spezifität der nativen Regel für das Grunddesign erreichen und den Fokuszustand berücksichtigen.

Bei Schriften sowohl die geladene Datei als auch den Gewichtsbereich prüfen. `getComputedStyle().fontFamily` zeigt die angeforderte Familie und `document.fonts.check()` kann auch bei einer Ersatzschrift erfolgreich sein. Die tatsächlich registrierte, geladene `FontFace` und Textbreiten an den betroffenen Überschriften und Absätzen prüfen. Wenn mehrere Sektionen trotz gleicher CSS-Werte andere Umbrüche haben, die gewählte Schrift vor weiteren Layoutanpassungen untersuchen.

Masken und Reveal-Effekte können bei der Aufnahme große Bereiche leer erscheinen lassen, auch wenn die Geometrie stimmt. Eine auffällig große Abweichung in einem isolierten Durchlauf bei aktivem Tab wiederholen. Animationsziel und berechnete Sichtbarkeit zur selben Scrollposition erfassen.

### Kaltstart und gewöhnlicher Seitenaufruf

Die unveränderte Seitenadresse im Browser prüfen. Nach einer Elementor-CSS-Änderung auch einen gewöhnlichen Seitenaufruf mit leerem CSS-Cache und den folgenden Aufruf mit aufgebautem Cache testen. Die CSS-HTTP-Antwort auf einen repräsentativen Typografie-Selektor, eine native Hintergrundfarbe und die passenden Media Queries prüfen. Dazu die sichtbare Hero-Überschrift und die erste farbige Fläche mit der Referenz vergleichen. Ein Cache-Buster und die Gesamthöhe allein würden eine fehlende Stilgruppe übersehen.

Testbreiten auf beide Seiten relevanter Grenzwerte legen, besonders wenn Layout-CSS und natives Post-CSS unterschiedliche Grenzen verwenden können. Bei Vorlagen mit mehreren Varianten den Seitentest pro normaler URL ausführen.

## Header-Navigation

Bei gleichen Einträgen ein Menü-Widget mit responsivem Dropdown nutzen. Wenn Mobil zusätzliche Links wie Kontakt oder Telefon braucht, zwei native Menü-Widgets mit jeweils eigener Menüquelle und passender responsiver Sichtbarkeit verwenden. Beim klassischen Widget `nav-menu` die Menüquelle aus dem tatsächlichen WordPress-Menü-Slug übernehmen und das vollständige Editor-Schema prüfen.

Das Header-Template frisch im Elementor-Editor öffnen. Im Desktop-Modus müssen die Desktop-Links sichtbar sein. Im Mobilmodus muss das Dropdown bis zum Betätigen des Toggles geschlossen sein. Desktop → Mobil → Desktop im selben Editor testen. Das geschlossene Menü darf weder Platz belegen noch per Tab erreichbar sein. Die Zustände im Vorschau-Frame direkt prüfen. Ein funktionierendes Frontend belegt den Editor-Zustand nicht.

Auf das Widget-Markup im Vorschau-Frame warten. Wenn sich die Geräteumschaltung nicht automatisieren lässt, die tatsächliche Vorschau auf die mobile Breite setzen. Dort `innerWidth`, Sichtbarkeit, `aria-expanded` und `aria-hidden` prüfen. Das bestätigt den Zustand in der schmalen Vorschau. Das Umschalten in der Toolbar bleibt ein eigener Test.

Auf der normalen Seitenadresse beide Seiten des Menü-Breakpoints prüfen. Menü mit Maus und Tastatur öffnen und schließen, an die Zielsektion springen und Links auf Erreichbarkeit prüfen. Escape und Fokusrückgabe anhand der tatsächlichen Widget-Version prüfen. Die native Dropdown-Sichtbarkeit soll schon beim Rendern greifen. Ein eigener Container, den erst ein Frontend-Skript versteckt, kann im Editor aufgeklappt erscheinen.

Menü- und Layout-Breakpoints separat erfassen. Ein umfangreiches Desktop-Menü kann viel früher auf den Hamburger wechseln als der Seiteninhalt. Beide Zwischenbereiche prüfen. Bei einem mehrstufigen WordPress-Menü die Eltern-Kind-Zuordnung, die Untermenüs auf Desktop und Touch sowie den Ankersprung erhalten. WordPress kann Sonderzeichen in Menü-Titeln als HTML-Entities zurückgeben. Beim Datenvergleich die Titel dekodieren.

## Bewegungs- und Interaktionsmatrix

- Intro: vor Start, früher/mittlerer Zustand, abgeschlossen.
- Wortreveal: vor Start, 25/50/75/100% Scrollfortschritt und Rückweg.
- Stack/Pin: Eintritt, Überlagerung, Endfreigabe, erneuter Rückweg und Resize.
- Bildmaske: Inset/Radius/Scale am Eintritt und geöffnet; Bild-Opacity/Zoom beim Verlassen.
- Marquee: Loop-Naht, Geschwindigkeit, Hover, manueller Stopp mit anschließendem Scrollen/Fokus.
- Navigation: Mobilmenü öffnen, Link wählen, Escape, Fokus; Anker unter dem Header.
- Formular: gültige und ungültige Daten, Projekt-Vorauswahl, tatsächliche Mailto-/Versand-Semantik ohne unautorisiertes Absenden.
- Reduced Motion: keine versteckten Inhalte, statischer Loop, keine unerwarteten Pin-Spacer.

## Maskierte und containerbezogene Hero-Titel

- Symptom → Ursache → Korrektur → Gegenprobe (Golfclub-Hero): Die H1 nutzt `min(17.35cqw, 42cqh)` (Desktop) bzw. `min(37vw, 43cqh)` (Tablet/Mobil) unterhalb eines Vorfahren mit `mask-image`. Auf Tablet/Mobil wird der Titel zweizeilig; die zweite Zeile ragt in den maskierten Bereich und wird von der Masken-Kontur mitten im Buchstaben abgeschnitten — obwohl Font-Größe, Zeilenhöhe und Box-Maße für sich stimmen. Ursache ist das Zusammenwirken aus Zeilenumbruch-Verhalten pro Breakpoint und der Maske, nicht ein einzelner falscher Wert.
- `cqw`/`cqh` hängen am nächsten Query-Container des Zielknotens, nicht am Viewport. Vor jeder Aussage über die „tatsächliche“ Schriftgröße den wirksamen Container benennen (nächster Vorfahr mit `container-type`, sonst Viewport) und dessen Breite/Höhe messen; die berechnete Font-Größe allein erklärt die Bindung nicht.
- GSAP-Choreografien (Pin/Scrub/Parallax-Layer) verfälschen `getBoundingClientRect()` und Screenshots: Layer-Fenster, Text und Maske können in einem Zwischenzustand aufgenommen worden sein. Für Hero-/Intro-Abgleiche frisch laden, an Scrollposition 0 den Ausgangszustand abwarten und erst dann messen; Transform-Werte der Layer im Messprotokoll mitnotieren.
- Ob ein abgeschnittener mehrzeiliger Titel Absicht (Layering hinter Vordergrund-Ebene) oder Fehler ist, entscheidet die Referenz (CSS der Vorlage: z. B. Overline-Regeln wie `.36em` für das erste Wort bei kleinen Breiten), nicht die Screenshot-Anmutung allein. Bei Unklarheit Ausgangswerte unverändert lassen, Befund mit Bildpaar melden und die Entscheidung dem Auftraggeber überlassen — ein „Fix“ per anderer Formel ist eine Designänderung.

## Abschluss

Original, aktuelles Ergebnis und Differenzbilder erhalten. Pixelvergleich als Detektor verwenden, anschließend jede relevante Region ansehen. Unvermeidbare Rendering-Differenzen benennen; falsche Schriften, Ausschnitte, Maße und fehlende Bewegung gelten nicht als Rauschen.

Nach dem letzten Fix Browserprüfung wiederholen und Editor-Speichern testen. Erst dann Ergebnisse melden. „Keine Konsolefehler“ und tausende grüne Plugin-Assertions ersetzten im ursprünglichen Fehlversuch fälschlich den tatsächlichen Referenzvergleich.
