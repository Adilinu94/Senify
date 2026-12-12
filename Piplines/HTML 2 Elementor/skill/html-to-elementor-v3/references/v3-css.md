# V3: Daten und CSS-Kaskade

Nachgewiesen an einem V3-Nachbau unter Elementor 4.x. Control-Namen vor Anwendung anhand der aktuellen Installation prüfen.

## Datenmodell und Save/Read/Render

- Container speichern Klassen unter `css_classes`, klassische Widgets unter `_css_classes`; `_element_id` steuert die HTML-ID. Die Klasse im Frontend nachweisen.
- `elementor-set-content` verwendete `content`, nicht `elements`; `elementor-add-element` erwartete `tree` als einzelnes Objekt. Das sind Versionsbeobachtungen, kein Ersatz für Schema-Abfrage.
- Leere Switcher-Werte können beim Speichern entfallen, sodass der Default wieder greift. Besonders „Pin-Abstand aus“, responsive Deaktivierung und Marquee-Optionen zurücklesen und im gerenderten Payload prüfen.
- Grid-Container können zwei gleich hohe Zeilen als Default haben. Bei dynamischen Inhaltszeilen `auto` setzen; eine zweite leere Zeile verdoppelte die Höhe.
- Elementor-Daten bei direkten WordPress-Metadaten-Updates als `wp_slash(wp_json_encode($data))` übergeben. Danach `_elementor_data` zurücklesen, JSON dekodieren und die betroffenen Widgets im Frontend prüfen.
- Vollbreite und `isInner` prüfen. Ein Flex-Child mit `width:100%` bleibt trotz seitlicher Außenabstände zu breit. Intrinsische Breite für Nav/Buttons explizit modellieren.

## Stilregler zuverlässig auslesen und übertragen

- Registrierte Controls und deren Selektoren am tatsächlich installierten Widget abfragen. Im Elementor-Frontend kann `get_controls()` wegen optimierter Control-Stacks Stilregler auslassen. Den Editor-/REST-Kontext oder die CSS-Style-Control-Liste verwenden. Responsive Felder können als geerbte Controls registriert sein und in der vereinfachten Liste fehlen. Verfügbarkeit anhand der Editor-Registrierung und ausgegebener CSS-Regeln belegen.
- Native globale Farben an die passenden Color-Controls binden. Eine vorhandene Schrift mit registrierter variabler Gewichtsspanne in Benutzerdefinierte Schriften wiederverwenden. Erst nach einem Netz-/Font-Test eine redundante `@font-face`-Regel entfernen.
- Bei lokalen Schriften den benutzten Schriftschnitt im Browser überprüfen. Ein sichtbarer Familienname kann auf eine Ersatzschrift zeigen. Variablen Fonts eine eindeutige Familie im Elementor-Schriftmanager geben, wenn bereits ein gleichnamiger Google-Font registriert ist. Die Custom-Font-Taxonomie und den registrierten Fonttyp prüfen. Bei variablen Schriften kann der native Gewichts-Slider `<gruppe>_weight` anstelle des statischen Gewichts-Selects gelten. Falls der installierte Renderer trotz registrierter Achse den Bereich im ausgegebenen `@font-face` auslässt, darf eine einzelne Deklaration den Bereich ergänzen. Gewicht und Typografie bleiben an den Elementor-Reglern.
- Rich-Text-Styles wirken oft am Widget-Wrapper. Für verschachtelte Überschriften und Absätze die Vererbung vom Wrapper prüfen. Eine reduzierte Theme-Rücksetzung mit `inherit` behebt unterschiedliche Zielknoten, während Schriftgröße, Zeilenhöhe, Zeichenabstand und Farbe im Regler stehen. Darauf achten, dass ein äußerer Margin im Flex- oder Grid-Layout dieselbe Position erzeugt wie der vorherige innere Margin.
- `clamp()` in einem Slider mit `custom` und CSS-Einheiten passend zum Control speichern. Für gemischte Seitenabstände den nativen Dimensions-Control mit Einheit `custom` und vollständigen Seitenwerten prüfen. Autorwerte wie Prozent und `vw` erhalten. Eine berechnete Pixelzahl dient als Gegenprobe und kann auf anderen Breiten abweichen.
- Bei aktivem **Fluid Design System** ist handgeschriebenes `clamp()` in `custom` kein Zielzustand, sondern ein Inventarwert: distincte Formeln als Presets mit abgeleiteten Screen-Breiten anlegen, Werte als `{"unit":"fluid","size":"var(--arts-fluid-preset--id)"}` (Dimensions/Gaps pro Seite) speichern und identische Tablet/Mobil-Kopien entfernen. Vollständige Mechanik, Speicherformen und Abnahme: [fluid-design-system.md](fluid-design-system.md), Skript: `scripts/fluid-clamp-to-presets.php`.
- Nach Fluid-Preset-Writes über `KitRepeaterService` per PHP kann die Kit-CSS veraltet sein (globale Formel statt Override). Cache gezielt invalidieren (`files_manager->clear_cache()`), Seite regulär aufrufen und die erzeugte Datei lesen, bevor von falschen Preset-Werten ausgegangen wird.
- Identische Responsive-Varianten (`_tablet`/`_mobile` deep-equal zur Basis) sind reine Datenblähung: In einem Ausgangsimport waren es 5.154 Schlüssel bei 393 Elementen. Beim Neuerstellen Varianten nur setzen, wenn der berechnete Wert vom geerbten abweicht; beim Migrieren identische Varianten entfernen (Vererbung liefert dieselben Werte) und die Anzahl berichten.
- Unterschiedliche Header-Varianten können je ein natives Theme-Builder-Template mit getrennten Anzeigebedingungen erhalten. Theme-Builder-Bedingungen und den zugehörigen Cache über die vorhandene API aktualisieren und den tatsächlich gerenderten Template-Post prüfen.
- SVG-Pfeile aus dem Entwurf, die bisher über Masken und Pseudoelemente gerendert wurden, als Medien und im Elementor-Icon-Control speichern. Bei klassischen Button-Widgets kann die Größe des SVG an die Schriftgröße gekoppelt sein. Nur zusätzliche Geometrie oder Übergänge behalten, die der Regler nicht abdeckt.

## Breakpoints und erzeugte Dateien

- Breakpoints aus Referenz, Kit, Editor-Vorschau und Motion-Plugin getrennt erfassen. Einzelne Entwürfe dürfen die globalen Kit-Grenzen anderer Layouts nicht versehentlich verschieben. Falls projektbezogene Media-Grenzen nötig sind, dokumentbezogene CSS-Ausgabe prüfen. Der Hook `elementor/css-file/post/parse` kann die Maximalgrenzen der benannten Geräte im betreffenden Post-Stylesheet setzen. Globale Min-Grenzen und Live-Vorschau separat prüfen.
- Deklarationen aus zusätzlichen Media Queries brauchen nach der Migration eindeutig begrenzte Bereiche. Ein alter `max-width`-Override kann sonst neu native Tablet- und Mobilwerte überstimmen. Logische Eigenschaften wie `padding-inline` zusätzlich prüfen, wenn ein Kaskaden-Script die physischen Longhands ausliest.
- Daten-Roundtrip und CSS-Roundtrip sind getrennte Prüfungen. Metadaten können erfolgreich gespeichert sein, obwohl Elementor die vorhandene CSS-Datei wegen Dateirechten nicht schreiben kann. Zielgerichtet die CSS-Dateien der betroffenen Post-IDs regenerieren. Danach die Datei und die HTTP-Antwort prüfen, einschließlich Ziel-Selektor, tatsächlichem Wert und Media-Grenze.

### Elementor-CSS nach einer Cache-Regeneration

- Ein Dokument kann HTTP 200, Theme-Header und Container-Regeln liefern, während sein Post-Stylesheet große Teile der nativen Stilregeln verloren hat. Typografie und Container-Flächen anhand gespeicherter Widget-Werte und passender Selektoren im tatsächlich ausgelieferten CSS prüfen.
- Wenn Seitendaten und PHP-/CSS-Snippets stimmen, zuerst den CSS-Cache der betroffenen Dokumente sichern und gezielt invalidieren. Der erste normale HTTP-Aufruf muss das native Post-CSS vollständig neu erzeugen. Wiederhergestellte Stilregeln, richtige Media Queries und die Datei-URL im HTML nachlesen.
- PHP-Hooks zur CSS-Erzeugung vor dem Elementor-Renderer registrieren. Der WPCode-Einfügeort „Websiteweiter Header“ läuft an `wp_head` und kann für `elementor/css-file/post/parse` zu spät sein. „Überall ausführen“ registriert die PHP-Hooks in der geprüften Installation bereits an `plugins_loaded`. Nach einem programmatischen Wechsel den WPCode-Index der aktiven Snippets neu aufbauen und den neuen Einfügeort im Index nachlesen. Die Filter weiterhin auf die vorgesehenen Dokumente beschränken. CSS-Snippets behalten ihren Ausgabeort.

## Automatische Abstände

Elementor setzte im untersuchten Bestand 10px Container-Padding und 20px Widget-Abstände. Bei mehreren Ebenen wurden Karten schmaler, Seiten länger und Bildausschnitte falsch.

Native Padding-/Gap-Regler ausdrücklich setzen, einschließlich Null. Bei einer vorhandenen komponentenbasierten CSS-Schicht deren Eigentümerschaft beachten: Container-Default-Padding und `--widgets-spacing`, `--widgets-spacing-row`, `--widgets-spacing-column`, `--kit-widget-spacing` nur im Seitenbereich neutralisieren, nicht das gesamte Kit ändern. Danach jeden beabsichtigten Abstand behalten und messen.

### Formular und FAQ

- Der Form-Style-Control für Label-Abstand setzt Padding am Label. Beim Wechsel von Flex-Gap zu diesem Regler den Abstand zwischen Text und Feld messen, etwa mit einer DOM-Range auf dem Labeltext. Die ganze Labelbox enthält jetzt den Abstand.
- Feldhintergrund, Farbe, Ränder, Label- und Button-Typografie über Formular-Controls setzen. Die generierten Selektoren treffen einen Select-Wrapper und das eigentliche Select teils unterschiedlich. Den Fokuszustand am sichtbaren Feld prüfen. Wenn der installierte Formular-Control keinen Fokus-Hintergrund anbietet, den fokussierten Zielknoten mit einer schmalen CSS-Regel abdecken.
- Elementor-Form-Gaps verwenden Feld-Padding und negative Wrapper-Margins. Alte CSS-Gaps und manuelle Spaltenbreiten erst entfernen, wenn Zeilen, schmale Ansichten und die rechte Kante der Felder stimmen. Ein Titel- und Inhalts-Control des Akkordeons sitzt oft auf einem anderen DOM-Knoten als die HTML-Referenz. Übertragene Innenabstände können bei gleicher Box andere Umbrüche erzeugen.

## Global Kit ist keine lokale Rücksetzung

Berechnete Regeln am sichtbaren Text- oder Formularelement prüfen. Ein Kit kann vorhandene Absatz-Defaults weitervererben. Wenn das Kit keine Absatzwerte setzt, kann die lokale Komponente Schrift, Zeilenhöhe und Abstand am echten Absatz definieren.

Ein Kit mit passenden neuen Token kann gleichzeitig alte globale Regeln weitervererben:

| Befund | Ursachenprüfung | Korrektur und Nachweis |
|---|---|---|
| H1 in falscher Schrift | berechnete Font-Familie direkt auf H1, nicht nur Body | globales RP- bzw. Projekt-Preset wirklich an H1 binden |
| Runde Logos/Bilder | Kit-Regel `img {border-radius:30px}` | projektspezifisch neutralisieren, Komponentencrop separat erhalten |
| Pillenförmige Eingaben | Kit-Selektor `input:not([type=button]):not([type=submit])` | gleichwertige Spezifität im Formularbereich, Fokus ebenfalls prüfen |
| Zu große Pause-Taste | geerbtes Button-Padding 16px 35px | Padding und Box-Sizing explizit anpassen, nicht nur Breite |
| Wortreveal zu hoch | inneres `p` hat eigene 1.5-Zeilenhöhe | passende Zeilenhöhe am echten Textknoten |
| Maximalbreite ignoriert | `.elementor.elementor .e-con > .elementor-widget` | Element-Regler oder gezielt gleich spezifische Regel verwenden |

Die generierten Widget-Regeln (`.elementor-<Post-ID> .elementor-element.elementor-element-<ID> …`) können den Seiten-Skin überstimmen. Vorrangig den zugehörigen Regler korrigieren, etwa Elementor-Formularabstände auf null setzen. Bei einer CSS-Korrektur die sichtbare Fläche gezielt adressieren. Formularfarbe gehört an das Feld. Die Wrapper um Label und Feld behalten den Kartenhintergrund. Den Fokuszustand mitprüfen.

`!important` nicht auf animierte Opacity/Transform-Werte legen. Sonst kann GSAP trotz korrekt laufender Timeline nichts sichtbar ändern.

## Wrapper-Semantik

- `display:contents` entfernt eine Box, keine DOM-Ebene: `.parent > a` trifft weiterhin nicht das `a` im HTML-Widget. Selektor auf die tatsächliche Struktur abstimmen.
- Pfeile als Inline-`span` besitzen trotz `width/height` keine bemessene Fläche. `display:block` oder `inline-block` mit Flex-Schrumpfung prüfen.
- Desktop-Menüfehler können von einem unsichtbaren Button in einem weiterhin sichtbaren Flex-Widget kommen. Den passenden Wrapper ausblenden.
- HTML-Widgets mit wenigen kleinen Elementen sind nicht automatisch intrinsisch breit: der Widget-Wrapper kann 100% beanspruchen.
- Klassische Button-Widgets mit leerem `text` können überhaupt keinen Link rendern. Für reine Icon-Buttons einen echten zugänglichen Namen hinterlegen und Text nur visuell ausblenden.
- Ein absolut positioniertes SVG kann am relativ positionierten HTML-Widget statt am gewünschten Abschnitt hängen. Den tatsächlichen Containing Block prüfen.
- CSS-Pseudoelemente, Hover und Fokus prüfen; zusätzliche Wrapper verändern auch Selektor- und Vererbungsregeln.

## WPCode und Transport

Frontend-Einfügepositionen heißen `site_wide_header` und `site_wide_footer`, nicht bloß `header`/`footer`. Aktivierungszustand, Taxonomie und Cache separat verifizieren.

Zum Speichern die installierte WPCode-API verwenden. Im untersuchten Bestand wandelt direktes `wp_update_post` CSS-Kindselektoren `>` zu `&gt;` um. `WPCode_Snippet` mit `id` und `wp_slash($code)`, anschließend `save()`, nutzt die Plugin-eigenen Content-Filter. Konstruktor erwartet ein Argument. Den gespeicherten Rohinhalt byteweise mit der Quelle vergleichen und danach das wirklich ausgegebene Stylesheet prüfen.

Autorisierte lokale Dateiverarbeitung darf den dokumentierten Trusted-Writer-Kontext verwenden; keine Berechtigungsprüfungen oder Verbindungskonfigurationen verändern. Diagnosescripts außerhalb des Webroots speichern.

Bei einem neuen PHP-Snippet kann der WPCode-Aktivierungstest direkt den Wert von `code` ausführen. `wp_slash()` ist für den Datenbanktransport bestimmt. In der geprüften Installation wurde der PHP-Code erst unverändert mit `run_activation_checks()` geprüft und danach für den Save mit Slashes versehen. Der dokumentierte Filter `wpcode_skip_activation_checks` galt nur für dasselbe, in diesem Request bereits erfolgreich geprüfte Snippet. Rohinhalt, Status und Einfügeort nach dem Save zurücklesen.


### Absolute Position und Messursache

Bei absolut positionierten klassischen Widgets erzeugen die Steuerwerte für horizontale und vertikale Ausrichtung zusammen mit den zugehörigen Offset-Reglern das Post-CSS. Ein Element kann je Achse nur eine native Ankerseite setzen. Wenn dabei Breite oder Höhe weiterhin aus zwei Gegenkanten entstehen soll, den fehlenden zweiten Abstand über einen zweckgebundenen Größenregler abbilden. Die gespeicherte Einstellung, das erzeugte CSS und den Containing Block über beide Seiten des Breakpoints abgleichen.

Wenn mehrere Bereiche in der Y-Position abweichen, zuerst die früheste veränderte Box und ihren Laufzeitzustand messen. Ein natives Akkordeon hatte am Mobil-Breakpoint vor der Initialisierung 300 px Höhe und mit geöffnetem erstem Eintrag 396 px. Derselbe Unterschied verschob alle folgenden Abschnitte. Für die Sichtprüfung auf den erwarteten aktiven Titel, sichtbaren Antwortinhalt und das Ende einer eventuellen Öffnungsanimation warten. Eine reine Wartezeit oder kurzfristig stabile Seitenhöhe bestätigt diesen Zustand nicht. Kalte und warme Aufrufe unter identischen Bedingungen vergleichen.

### Nativer Container für äußere Widget-Ausrichtung

Beim klassischen Button kann der erweiterte Margin-Regler CSS für den inneren `elementor-widget-container` erzeugen. Ein gewünschtes `margin-left:auto` am gesamten Flex-Kind verteilt den Platz dadurch anders. Wenn das Flex-Kind äußerlich ausgerichtet werden muss, zuerst einen inhaltsbreiten nativen Container mit leerem Padding und Gap um den Button prüfen. Das Auto-Margin und mobile Außenabstände am Container einstellen. Widget-Box, Zeilenumbruch und Abstand der Nachbar-Widgets in derselben Flex-Zeile vergleichen.

### Effektive Bildposition bestimmen

Der klassische Bildregler für den Bildausschnitt kann feste Anker wie Mitte und Ecke anbieten, während eine Referenz einen Prozentwert verwendet. Für Zwischenpositionen die berechnete `object-position` am echten `img` je Breite nachlesen. Eine vorhandene native Regel kann den Wert eines Projekt-Stylesheets bereits überstimmen. Zwischenwerte nur bei Bedarf mit zwei responsiven Prozentreglern am Widget abbilden. Die Bildgröße, beide Achsen, `object-fit` und das tatsächlich angezeigte Bild nach dem Wechsel prüfen.
