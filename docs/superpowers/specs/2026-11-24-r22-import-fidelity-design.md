# R22 — Select- und Disclosure-Abnahme

- **Datum:** 24.11.2026
- **Status:** umgesetzt und gegatet 24.11.2026
- **Reihenfolge:** Arbeitspaket 2 von 4
- **Commit:** genau ein neuer Abschluss-Commit nur nach grünem Gate und ausdrücklicher Freigabe, kein Push

## Ziel

Die bereits implementierten nativen Selects und Disclosures werden end-to-end abgenommen. Das Chocolate-Mobilmenü wird als statisches, editierbares Disclosure abgebildet oder erhält bei nicht messbarem Zustand einen expliziten Befund.

## Ausgangslage

- Select-Capture, IR, Mapper, Katalog und Markup existieren bereits. Es fehlen ein Browser-Fixture für Laufzeit-Vorauswahl und ein Renderer-Bake-Nachweis.
- `menu-disclosure` existiert im Katalog und Markup, aber Capture, IR und Mapper extrahieren noch keinen Trigger und keine Menüpunkte.
- Menüpunkte tragen aktuell nur `label`, kein `href` oder `target`.
- Der Katalog verspricht Escape-Schließen, obwohl das native Markup dafür keinen Handler besitzt.
- Das Chocolate-Mobilmenü ist eine JS-Zustandsmaschine; der bisherige Import öffnet es nicht.

## Entscheidungen

1. **Natives Disclosure statt JS-Zustandsmaschine.** Trigger, Panel, Links und Sichtbarkeit werden gemessen und auf `menu-disclosure` abgebildet.
2. **Kein Escape-Versprechen.** Native `details/summary` bleibt ohne JavaScript; Katalog und Dokumentation nennen nur das tatsächliche Verhalten.
3. **Links bleiben Links.** Menüpunkte übernehmen `href` und optional `target`; fehlende Ziele bleiben nicht navigierbar und werden nicht erfunden.
4. **Keine stille Erfolgsmeldung.** Nicht eindeutig zuordenbare Zustände werden als Finding beziehungsweise `untested` sichtbar.

## Änderungen

### Select

- Browser-Fixture mit zwei Selects, deren Werte erst nach SSR per Skript gesetzt werden.
- Assert auf IR-`selected`, Mapper-Props und gebackenes `selected`-Attribut.
- Bei rotem Test wird die Zuordnung der Live-Werte zu den statisch gelesenen Selects minimal korrigiert.
- Der doppelte Select-Props-Block im Mapper wird dabei entfernt.

### Disclosure

- IR-Felder für `trigger` und `items` mit `label`, `href`, `target`.
- Capture nativer `details/summary`-Strukturen samt Links.
- Mapper-Props für `menu-disclosure`.
- Markup gibt navigierbare `<a href>`-Punkte aus.
- Katalogbeschreibung ohne Escape-Versprechen.
- Browser-Test: geschlossen → Klick → offen → Link sichtbar und navigierbar.

### Chocolate-Menü

- Bei 390 px Trigger, Panel, Links, `href`, Sichtbarkeit und relevante Styles vor/nach dem Klick messen.
- Stabile Zustandszuordnung über Quell-IR-Schlüssel beziehungsweise Datenattribute, nicht über DOM-Ordinals allein.
- Bei eindeutiger Zuordnung auf `menu-disclosure` abbilden.
- Bei unklarer Zuordnung einen expliziten Befund erzeugen und den Zustand nicht als bestanden werten.

## Nicht enthalten

- Eine neue JavaScript-Zustandsmaschine im Bake.
- Vollständige Formularsemantik wie `optgroup`, `disabled` oder Submit-Verhalten.
- Escape-Schließen per Skript.
- Änderungen an Icon-, Karten- oder Motion-Pfaden.
- Datenbank-, Deploy- oder Credential-Arbeiten.

## Definition of Ready

- Arbeitsbaum ist sauber.
- Select- und Disclosure-Schnittstellen sowie bestehende Tests sind lokalisiert.
- Die Produktentscheidung „natives Disclosure“ ist getroffen.
- Die roten Teststellen sind benannt.
- Chromium ist für die Browser-Gates verfügbar.

## Umsetzungsschritte

1. Select-Browser- und Bake-Tests als RED ergänzen.
2. Nur bei Bedarf Capture/Mapper korrigieren und RED→GRÜN zeigen.
3. Disclosure-Capture-, IR-, Mapper-, Markup- und Katalogtests als RED ergänzen.
4. Disclosure-Roundtrip minimal implementieren und RED→GRÜN zeigen.
5. Chocolate-Menü bei 390 px messen und die native Abbildung beziehungsweise Grenze umsetzen.
6. Gates ausführen, R22 und Tickets aktualisieren.
7. Nach ausdrücklicher Freigabe genau einen Commit ohne Push erstellen.

## Tests und Gates

- `packages/framer-import/test/import-browser-capture.test.ts`
- `packages/framer-import/test/capture.test.ts`
- `packages/framer-import/test/mapper.test.ts`
- `packages/widget-engine/test/markup.test.ts`
- `packages/renderer/test/widget-bake.test.ts`
- neuer `packages/renderer/test/menu-disclosure-browser.test.ts`
- `pnpm verify:import`
- `pnpm typecheck`
- `pnpm lint`
- `pnpm check:patch`
- `pnpm deps:check`
- `pnpm quality:check`
- Chocolate-Reimport und `.scratch/choc-interaction.mts` mit `neueLinks=["Home"]`
- Mobile-Visual und Release-Checks

## Done

- Laufzeit-Vorauswahl und gebackenes `selected` sind browser- und bake-seitig belegt.
- Disclosure übernimmt Trigger und navigierbare Punkte aus Capture/IR/Mapper bis in den Bake.
- Das Katalogversprechen entspricht dem tatsächlichen nativen Verhalten.
- Das Chocolate-Menü ist als Disclosure abgebildet oder als explizite, benannte Grenze im Bericht sichtbar.
- Alle Pflichtgates sind grün.
- R22, Fahrplan, Stand, Architektur und Tickets sind konsistent.
- Genau ein neuer Commit sichert den Schritt; kein Push erfolgt.
