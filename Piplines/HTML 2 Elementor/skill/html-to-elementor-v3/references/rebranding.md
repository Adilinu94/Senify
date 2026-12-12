# Bestehende Elementor-V3-Seite für eine neue Marke

## Umfang aus dem gerenderten Original ableiten

Die aktuellen Elementor-Daten der Seiten und der tatsächlich gerenderten Header-/Footer-Templates zusammen sichern. Bei einem Live-Export die rohen Daten hashen. Ein JSON-Roundtrip kann numerisch gleichwertige Werte wie `0.0` als `0` serialisieren und damit strikte PHP-Vergleiche verfälschen. Die Hashes eignen sich für die Gegenprobe nach der Duplizierung.

Kanäle der alten Marke durchgehen: Rich Text, Wiederholungsfelder (FAQ, Formulare, Laufband), Bildregler und separate Alt-Texte, SVG-Unterziele, Links, Telefon, E-Mail, SEO-Text, Sprungmarken und Variantenwechsel. Im Projektordner die Herkunft der Kontaktdaten prüfen. Eine DOCX-Firmenvorstellung kann die entscheidenden Angaben im Fußbereich enthalten.

## Dokumente und Verhalten getrennt duplizieren

- Neue Dokumente und Widget-IDs erzeugen. Wenn ein Snippet Anker, Widget-IDs oder Klassen adressiert, dieselbe Zuordnung dort anwenden. Kopf und Fuß nur dem neuen Seitendokument zuweisen. Das ursprüngliche Theme-Builder-Template kann mehreren Seiten gemeinsam gehören.
- Auf einer geteilten Installation nur neue, eindeutige Farb- und Typografie-IDs im aktiven Kit ergänzen. Die neu gespeicherten Widget-Regler auf diese IDs umstellen. Die CSS-Variablen für verbleibende Spezialeffekte ebenfalls aktualisieren. Generiertes Kit-CSS und berechnete Farbe im Frontend nachlesen.
- Markeneigene CSS-/JS- und PHP-Ergänzungen auf das Zieldokument samt seiner Elementor-Vorschauen begrenzen. Variantenregeln und projektspezifische Sprunglinks aus der Vorlage überprüfen. Einen gewöhnlichen Aufruf der alten Seite zur Gegenprobe öffnen.
- Kombinierte CSS-Selektoren pro Zweig auswerten. Bei `:is(...)` kann eine entfallene Klasse die Regel für weiterhin vorhandene Buttons fälschlich mit entfernen. Die sichtbare SVG-Größe und den Buttonrahmen getrennt messen.
- Karten und Formular über stabile Optionswerte verbinden, beispielsweise `Fensterreinigung|fenster` und `data-projekt|fenster` im nativen Link-Control. Im E-Mail-Entwurf die sichtbare Bezeichnung ausgeben. Empfänger und Nachricht vor dem Verlassen der Seite im Browser prüfen.

## Bildmaterial in seinem tatsächlichen Ausschnitt prüfen

Originale anhand einer Kontaktübersicht zuordnen. Bei einem Hochkantfoto für einen breiten Hero die Blickrichtung, erkennbaren Werkzeuge, Raumöffnungen und Oberflächen beim Reframing vorgeben. Ein unverändertes Original kann bei einer Projektkarte mehr Aussagekraft haben. Quellmotiv, bearbeitete Variante und Bildrolle getrennt halten. Auch Startbild, Textkontrast, mobile Cover-Zentrierung und die Übergabe an die Galerie zusammen prüfen.

Nach dem Wechsel einer SVG-Datei den Zielselektor und den Ursprung eines Teilanimations-Effekts im neuen SVG kontrollieren. Den tatsächlich gerenderten SVG-Knoten prüfen. Ein gespeicherter Media-Regler allein belegt weder den Import noch die Bewegung.
