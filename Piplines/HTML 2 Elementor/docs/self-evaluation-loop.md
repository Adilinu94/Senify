# Selbstbewertung, Vergleich und Eigenkorrektur

Die Pipeline bewertet jede Section und die fertige Seite kritisch selbst, vergleicht sie mit der Referenz und behebt Fehler eigenständig — nach einer festen Reihenfolge und mit Zähl-Gates statt Eindrucksurteilen. Dieser Text ist die verbindliche Rubrik; der Skill führt sie in `references/verification.md` aus.

## 1. Grundsatz

„Keine Konsolefehler“ und grüne Plugin-Assertions sind **kein** Abnahmebeweis (belegter Fehlschluss aus dem Ursprungsfehler dieser Pipeline). Abnahme heißt: Referenz und Ziel wurden unter gleichen Bedingungen vermessen, Abweichungen sind klassifiziert, und jede Klasse ist behoben oder als offene Design-Frage mit Bildpaar an den Auftraggeber gemeldet. Wo die Referenz Absicht nicht beweist (z. B. maskierte Hero-Titel), wird **nicht** still „verbessert“ — Befund + Optionen statt Eigenmächtigkeit.

## 2. Rubrik (pro Section, in dieser Reihenfolge)

1. **Äußere Geometrie:** Abschnittsgrenzen, x/y/Breite/Höhe relativ zur Section (nicht nur Gesamtseitenhöhe).
2. **Typografie:** Schriftfamilie/-schnitt (geladene Datei prüfen, nicht nur `fontFamily`), Größen an ≥5 Breiten, Zeilenumbrüche/Wörter je Zeile, Zeilenhöhe/Letter-Spacing/Farbe.
3. **Bilder/Farben/Radien:** `currentSrc` + natürliche Größe, Object-Position, gerenderte Token-Farben (Kit-Var wirklich gebunden).
4. **Komponenten:** Buttons (sichtbare Fläche), Formulare (Feldfläche ≠ Wrapper, Fokus-Zustand), FAQ/Menu-Zustände, Kartenränder.
5. **Bewegung:** Zustandsvergleich statt Endbild (Motion-Vertrag: Start/Mitte/Ende/Rückweg, Scrub-Fortschritt, Pin-Freigabe, Reduced Motion; GSAP-Transform-Zustand im Protokoll notieren).
6. **Interaktionen:** Menü offen/schließen/Escape/Fokusrückgabe, Anker unter Header, Formular gültig/ungültig + Versand-Semantik (kein unautorisiertes Absenden im Test), Marquee-Stopp.
7. **Stack-Treue:** Fluid (Vars definiert + benutzt, keine Hand-`clamp()`), PRO-Elements/GSAP nativ (kein Fremd-GSAP, keine Eigen-Animation), WPCode-Ausnahmen benannt.
8. **SEO/A11y:** Gates aus `seo-automation.md` (H1, Heading-Ordnung, Alt-Entscheidungen, tote Anker, Meta-Längen, Schema valid).

## 3. Fehler-Taxonomie (Ursachenklassen → Standard-Korrektur)

| Klasse | Typische Symptome | Standard-Korrektur (in dieser Reihenfolge) |
|---|---|---|
| Daten verloren | Werte im Editor sichtbar, Frontend anders | Readback + Post-CSS lesen; CSS-Cache gezielt invalidieren; `wp_slash(wp_json_encode)` beim Schreiben |
| CSS-Kaskade verloren | Seite nackt trotz gespeicherter Daten | Post-CSS der betroffenen IDs regenerieren, HTTP-Antwort + Datei prüfen, Kaltstart + Warmaufruf testen |
| Kit-Erbe schlägt zu | Falsche Schrift/Radien/Paddings trotz lokaler Settings | Sichtbaren Knoten + berechnete Werte prüfen; Token an H1/Body/Formular wirklich binden oder projektspezifisch neutralisieren |
| Automatische Abstände | Karten zu schmal, Seite zu lang | Container-Padding/Gaps explizit (inkl. 0) an nativen Reglern setzen |
| Responsive-Duplikat-Blähung | Riesige Post-CSS, Wartungsfehler | Identische Varianten entfernen (Vererbung), Varianten nur bei Abweichung emittieren |
| Hand-`clamp()` statt Fluid | Plugin ohne Wirkung, Formeltext im Editor | Preset mit abgeleiteten Screens anlegen, Wert auf `var()` umstellen, an 5 Breiten nachmessen |
| Maske/Container-Units | Titel mitten im Buchstaben abgeschnitten | Query-Container + Masken-Vorfahren benennen; Ausgangszustand bei Scroll 0 prüfen; Absicht aus Referenz klären |
| GSAP-Zwischenzustand | Screenshot zeigt halbe Animation, falsche Maße | Frisch laden, Ziel-Scroll-Position definieren, Fortschritt + Transform notieren; Layout- und Motion-Durchlauf trennen |
| Selektor-Ziel verfehlt | Messung „grün“, Bild falsch | Quell-/Zielknoten pro Messpunkt semantisch zuordnen (Heading↔Heading, Feld↔Feld), nie Wrapper↔Inhalt mischen |
| Parallele Bearbeitung | Änderungen verschwinden | Hash des Datenstands vor Apply; bei Mismatch abbrechen und neu migrieren |
| Session-/Cache-Race | Leere Screenshots, alte Styles | Wiederholungsaufnahme im aktiven Tab, Lazy-Bilder dekodieren + `img.decode()` abwarten, Cache-Buster allein genügt nicht |

## 4. Der Kreislauf (pro Section, dann seitenweit)

```
messen (Rubrik 1–8) → Abweichungen klassifizieren (§3)
  → Korrektur an Generator-Regel / project.json / Token (nie nur im Baum)
  → Section regenerieren (--only-section)
  → erneut messen (gleiche Bedingungen, gleiche Scroll-/Animationszustände)
  → Fortschritt zählen (Gates + Metrik-Abweichungen vorher/nachher)
```

Stoppkriterien: alle harten Gates grün (HTML-Widgets 0 bzw. benannt, undefinierte Fluid-Variablen 0, H1 = 1, keine toten Anker durch den Build), Metriken innerhalb der vor dem Fix festgelegten Toleranz, keine unerklärten wesentlichen Abweichungen im Bildpaar. Toleranzen werden **vor** dem Fix definiert und begründet — nie nachträglich erhöht, um Fehler zu verstecken. Maximal 3 Kreisläufe pro Ursachenklasse; danach Eskalation mit Befund (Bildpaare + Messwerte + Optionen) an den Auftraggeber statt weiterem Raten. Jede behobene Klasse wird als Symptom → Ursache → Korrektur → Gegenprobe in die passende Skill-Referenz geschrieben (das ist der Lernschritt, der die Pipeline beim nächsten Projekt besser macht).

## 5. Werkzeuge der Selbstprüfung

- `check-v3-gates.mjs` — Zähl-Gates (Stack, Fluid, Duplikate).
- `compare-v3-layout.mjs` + `check-metrics.mjs` — Geometrie/Metrik-Abgleich mit festem Messvertrag (Exit 0 heißt nur: *dieser* Vertrag stimmt).
- WP-GSAP-Motion-Dashboard-Scanner — Effektnutzung je Dokument; ungenutzte Effekte deaktivieren statt mitschleppen.
- Browser-Vergleich Original↔Ziel in derselben Sitzung: gleiche Viewports, DPR, Ausgangszustände; Motiv-Screenshots pro Section als Bildpaare archivieren (Reference, Ausgangsvergleich, Diff), nicht nur Endzustand.
- Professionelle Schärfe: Jede Rubrik-Zeile wird mit Messwert oder „nicht vorhanden in dieser Variante“ beantwortet — eine leere Rubrik ist ein offener Punkt, kein Pass.
