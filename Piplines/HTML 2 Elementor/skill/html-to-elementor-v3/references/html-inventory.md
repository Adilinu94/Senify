# Browser-Inventar für lokale HTML-Entwürfe

## Erhebung

`capture-v3-reference.mjs` im Skill-Ordner erfasst einen eingefrorenen Strukturbaum und liest die Stilkaskade je Viewport im Browser aus. Das Inventar speichert Geometrie, berechnete CSS-Werte und gefundene Autorwerte pro DOM-Knoten. Zahlen wie `clamp(42px,5vw,84px)` werden als native Custom-Einheit übernommen, wenn das konkrete Control sie unterstützt. Der bei 1440 px daraus errechnete Wert dient als Messpunkt.

```text
node <Skill>/scripts/capture-v3-reference.mjs <index.html> <inventory.json> <Pfad-zur-puppeteer-package.json-oder-> <Chrome-Pfad-oder-> 1440x1000,1100x1000,820x1000,390x844
```

Bei Breiten und Höhen die aktiven Layoutgrenzen der Vorlage abdecken. Die Kennung eines Knotens ist sein Index im Strukturbaum. Stile aus Inline-Regeln, Browser-Defaults, unzugänglichen Stylesheets und Kaskaden-Layern an den berechneten Werten und bei Bedarf in DevTools nachprüfen. `uncoveredStylesheets` zeigt Stylesheets, deren Regeln der Browser für JavaScript gesperrt hat. Die Erhebung arbeitet mit reduzierter Bewegung und braucht einen separaten Zustandsvergleich für Interaktionen und GSAP.

Die Erhebung enthält Quelltexte und URLs. Die JSON-Datei gehört in einen projektbezogenen Arbeitsordner.

## Übertragung

1. Jedes Inhaltselement einem klassischen V3-Widget oder Container zuordnen. Bei einem Toggle, Tab oder anderen Zustandswechseln mehrere native Widgets aufbauen. Steuerknoten und Inhaltsknoten markieren und nur Zustand, Fokus und ARIA per JavaScript synchronisieren, wenn kein natives Widget das Zusammenspiel erreicht.
2. Den Editor zuerst an einer Sektion kalibrieren. Bei CSS-Logikwerten wie `padding-inline` und `margin-block` die physische Achse vor der Übertragung zuordnen. Textstile am gerenderten Textknoten prüfen. Position, Abstände und Grid-Platzierung am äußeren Elementor-Widget prüfen. So bleiben Widget-Stilregler und Advanced-Layout zuständig.
3. Originalmedien über echte Attachment-IDs einbinden. Varianten eines gleichen Bildmotivs im Editor sichtbar halten. Bei einem nativen Formular mit E-Mail-Übergabe die Formularfelder und Feld-IDs beibehalten, den vorhandenen clientseitigen Ablauf erhalten und kontrollieren, dass kein Elementor-AJAX-Submit ausgelöst wird.
4. Bei gemeinsamem Hosting das aktive Kit sichern, neue Token mit stabilen Projekt-IDs ergänzen und prüfen, dass sämtliche vorhandenen Werte unverändert bleiben. Theme-Builder-Bedingungen auf die konkrete Projektseite beschränken. Separate Desktop- und Mobilansichten im Editor prüfen, wenn die Grenzen der Vorlage von der aktiven Website-Konfiguration abweichen.

## Fallstricke aus dem Browservergleich

- Eine `font-family` im Seiten-CSS belegt die Schriftregistrierung noch nicht. Bei programmgesteuert angelegten Elementor-Schriften das Format, die Variationen, die Custom-Font-Taxonomie, generierte Faces und den Font-Manager prüfen. Danach mit `document.fonts` und dem Netzwerkprotokoll verifizieren, dass die gewünschten Schnitte im Browser laden.
- Werte ohne Einheit können beim Schreiben in ein Elementor-Slider-Feld aus der erzeugten CSS-Datei verschwinden. Zeilenhöhen-Verhältnisse wie `1.65` im Typography-Regler mit `em` abbilden und den gerenderten Pixelwert prüfen.
- Browser-Flexcontainer beginnen mit Zeilenrichtung. Elementor-V3-Container können mit Spaltenrichtung starten. Die Richtung am gerenderten Knoten und die Breiten der Kinder prüfen. CSS Grid mit durch Inhalt bestimmten Zeilen im nativen Grid-Zeilenregler auf `auto` setzen, wenn Elementor sonst leere oder gleich hohe Zeilen hinzufügt.
- Bei Elementor 4 kann auch ein klassischer V3-Button oder Text-Editor den inneren `.elementor-widget-container` weglassen. Zustandslogik und Rest-CSS am tatsächlich gerenderten Anker oder Absatz prüfen. Auch identische Desktop- und Mobilwerte für Grid-Spalten explizit speichern, falls sonst die mobil voreingestellte einzelne Spalte greift.
- Dokumentbezogene Breakpoints ändern die generierten Dokumentstile. Formspalten und Standard-Flexregeln können außerdem aus statischen Elementor-Assets kommen. Beide Seiten der Projektgrenzen und der verbleibenden Standardgrenze messen. Beim Projektbreakpoint 680 px betraf das den Bereich 681–767 px. Datumsfelder und Footer im Zwischenbereich gezielt prüfen und nur eine nachgewiesene Lücke im Seiten-Scope ausgleichen.
- Das mobile Formular auch geöffnet abgleichen. Bei einem nicht responsiven Spaltenabstand des Formular-Widgets werden mobile Metawerte ignoriert. Für einen abweichenden Mobilabstand Innenabstand der Felder und negativen Außenabstand des Formular-Wrappers gemeinsam anpassen.

## Prüfung

Beginne mit dem Browser-Vergleich der Erstansicht. Prüfe anschließend pro Sektion Startposition, Höhe und Linienumbrüche, dann Fokus, Offen-/Geschlossen-Zustände, Formulare und Links. Für gestaffelte Bewegung am selben Scrollpunkt und nach derselben Wartezeit messen. Effekt-Dateien nur auf den zugehörigen Seiten und Layout-Dokumenten laden und eine benachbarte Seite als Gegenprobe auf das Scope prüfen.

Vor Ganzseiten-Screenshots unterhalb des ersten Viewports Lazy-Load-Bilder in beiden Vergleichsseiten im Browser laden und auf `img.decode()` warten. Vergleiche zusätzlich die natürliche Bildgröße jedes sichtbaren Bildes. Zwei leere Bildflächen können sonst wie ein Treffer aussehen.

Regulären Permalink und angemeldete Elementor-Editoransicht getrennt öffnen. Bei einer Ablehnung der Verbindung im eingebetteten Browser zuerst den regulären Permalink in einem Browser mit Zugriff auf die lokale Installation prüfen. WordPress-Vorschau-Links mit Nonce hängen an der Sitzung und können ablaufen. Bei einer Berechtigungsmeldung den Editor in der gültigen Sitzung öffnen. Vor Schreibzugriff veröffentlichte Daten und Autosave getrennt lesen und die vorhandene Revision erhalten.
