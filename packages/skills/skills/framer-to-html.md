# SKILL: Framer-Site → natives HTML

Ziel: eine veröffentlichte Framer-Site als reines statisches HTML/CSS/JS ohne Framer-Runtime nachbauen. Layout, Text, Assets, responsive Zustände und alle beobachtbaren Bewegungen müssen messbar sein; „sieht ähnlich aus“ ist kein Abschluss.

## Wann anwenden

- Eine Framer-URL soll ohne Framer-Abhängigkeiten lokal oder statisch ausgeliefert werden.
- SSR-Struktur, Unframer-Projektdaten, lokale Assets, Interaktionen und ein Live-Diff benötigt werden.
- Bewegung exakt genug ist, dass ein einzelner Settle-Screenshot nicht ausreicht.

## Definition of Ready

Vor dem ersten Build festlegen:

- Quell-URL und Umfang: Root-only oder alle verlinkten Seiten.
- Ausgabe: `Repos/<projektname>-html/`.
- Farbschema und Viewports; Standard 1440×900, 768×900, 390×844.
- Pixel-Gate, Text-Gate, Offline-Gate und Motion-Toleranz.
- Formularverhalten: visuell, mit Backend oder bewusst nicht funktional.
- Unframer-Root-Node, sofern Zugang besteht. Der Zugangslink kommt ausschließlich aus `UNFRAMER_MCP_URL`.

## Schnellstart

Eine neue Framer-Startseite mit einem Befehl anlegen:

```bash
UNFRAMER_MCP_URL='<zugangslink>' node scripts/framer-to-html/cli.mjs convert --url 'https://<projekt>.framer.app/'
```

`convert` leitet den Projektnamen von der Framer-URL ab, ermittelt den Root-Node aus SSR oder Unframer, schreibt `Repos/<projektname>-html/framer.config.json` und baut die statische Basis inklusive Appear-Effekten. Bei eigenen Domains oder gewünschtem Namen `--name <slug>` ergänzen. Die Defaults sind Root-only, visuelle Formulare und die drei Standard-Viewports; abweichende Anforderungen vor dem Build anpassen.

Eine bestehende Config wird nicht überschrieben. Für weitere Läufe `build --config <config>` verwenden. FAQ-, Menü-, Hover- und Scroll-Selektoren kommen aus der Live-Inspektion und dürfen nicht geraten werden.

## Werkzeugkasten

Voraussetzung: Playwright und Cheerio aus den Workspace-`node_modules`; keine globale Installation nötig.

| Befehl | Zweck |
|---|---|
| `node scripts/framer-to-html/cli.mjs convert --url <url> [--name <slug>]` | Neues Root-only-Projekt anlegen, Unframer-Root erkennen und statische Basis bauen |
| `node scripts/framer-to-html/cli.mjs build --config <config>` | SSR holen, optional Unframer lesen, Assets lokalisieren, Runtime entfernen, Appear-Spec anwenden |
| `node scripts/framer-to-html/cli.mjs appear --config <config>` | Deklarierte Framer-Appear-Effekte als CSS erzeugen |
| `node scripts/framer-to-html/cli.mjs interactions --config <config>` | FAQ-Antworten und ARIA-Markup aus `verification/source/faq.json` einbetten |
| `node scripts/framer-to-html/cli.mjs capture --config <config> --out <dir>` | Live-Motion-Matrix aufnehmen |
| `node scripts/framer-to-html/cli.mjs faq --config <config> --selector <row-selector>` | FAQ-Fragen, Antworten und Closed-Heights aus der Live-Interaktion extrahieren |
| `node scripts/framer-to-html/cli.mjs motion --config <config>` | Live- und Replica-Matrix aufnehmen und Timing vergleichen |
| `node scripts/framer-to-html/cli.mjs verify --config <config>` | Statisches, responsives, Offline-, Interaktions- und Reduced-Motion-Gate |
| `node --test scripts/framer-to-html/test/*.test.mjs` | Toolkit-Tests |
| `pnpm exec eslint scripts/framer-to-html` | Toolkit-Lint |

Beispielaufruf mit Unframer, ohne den Link zu speichern:

```bash
UNFRAMER_MCP_URL='<zugangslink>' node scripts/framer-to-html/cli.mjs build --config Repos/ferrovant-html/framer.config.json
```

## Quellenpriorität

1. **SSR-HTML** liefert stabilen Markup, Klassen, Varianten und deklarierte Appear-Spezifikationen.
2. **Unframer** liefert Root-/Komponenten-IDs, Namen, Varianten und Projektstruktur.
3. **Hydratisiertes Live-DOM** liefert den visuellen Wahrheitszustand, Computed Styles, Asset-URLs und Interaktionsverhalten.
4. **Frame-Tracks** liefern Timing, Easing, Trigger und Zwischenzustände.

Bei Konflikten gilt: Live-DOM für sichtbare Maße, SSR/Unframer für Bedeutung und Struktur. Nichts raten.

## Pipeline

### 1. Basis bauen

- SSR sichern und Framer-Skripte, Hydration, Event-Tracker und Honeypot-Felder entfernen.
- Alle `src`, `srcset`, `link[rel=stylesheet|icon|manifest|preload]` und CSS-`url()`-Fonts/Bilder lokal sichern; relative CSS-URLs gegen ihre Quell-URL auflösen, Originalnamen bevorzugen, Kollisionen mit Hash präfixen.
- CSS nach `assets/css/styles.css` extrahieren. Font-Pfade darin auf `../fonts/...` umschreiben.
- Sichtbaren Framer-Badge statisch erhalten; Editorleiste (`__framer-editorbar-*`) ist keine Site und wird aus Text-/Pixel-Gates entfernt.
- Formular gemäß DoR behandeln. Bei reiner Darstellung Submit-Request verhindern und keine Erfolgsmeldung erfinden.

### 2. Deklarierte Bewegung übernehmen

- `__framer__appearAnimationsContent` vor dem Entfernen der Skripte lesen.
- Initial-/Finalzustand, Delay, Dauer und Easing exakt übernehmen.
- Transform-Reihenfolge: Translate → Scale → Rotate/Skew; Breakpoint-Varianten nur bei abweichenden Werten separat behandeln.
- Unbekannte Appear-IDs sichtbar in den Bericht aufnehmen und in den Finalzustand setzen.
- Reduced Motion: `animation:none`, Finalzustand sichtbar.

### 3. Laufzeitbewegung inventarisieren

- Viewports und Trigger-Matrix in `framer.config.json` definieren: Load, Scroll, Hover, Click, Menü, FAQ.
- Virtuelle Uhr für wiederholbare Transform-/Layout-Tracks nutzen.
- Echtzeit-Tracks für kontinuierliche Opacity-/Federbewegung ergänzen; CDP-Screencast nur für visuelle Aktivität, Timing kommt aus rAF-Tracks.
- Reanimate kann als unabhängiger Build-Time-Verifier dienen. Seine virtuelle Uhr und Track-/Compare-Methodik ist hilfreich; die fertige Site darf keine Reanimate-Abhängigkeit enthalten.
- Timing nach erstem Eigenschaftswechsel alignen, dann Start/Ende/Dauer vergleichen. Trigger-Verzögerungen sind Capture-Artefakte, keine Bewegungsdauer.

### 4. Interaktionen nativ implementieren

- **Scroll-Reveal:** alle Elemente mit verborgenem Initialzustand inventarisieren; IntersectionObserver, Threshold 0,15, Stagger aus Geschwistern. Initialzustand nicht aus Inline-Styles entfernen, bevor die Ersatzregel existiert.
- **FAQ:** Antworten fehlen oft im SSR. Mit `cli.mjs faq --selector <row-selector>` Fragen, Antworten und Closed-Heights nach `verification/source/faq.json` schreiben; danach `cli.mjs interactions` ausführen. Schema: `{ question, answer, closedHeights: { desktop, tablet, mobile }, closedPadding? }`. Geschlossene Antwort `display:none`, geöffnet natürliche Höhe messen. Icon und question-row-Feder aus Tracks übernehmen.
- **Mobile-Menü:** Desktop- und Phone-Nav liegen gleichzeitig im DOM. Immer `nav[data-framer-name="Phone"]` beziehungsweise `Phone Open` adressieren. Variantenklasse und `data-framer-name` wechseln.
- **Smooth Scroll:** Framer glättet Mausrad-Input. Native Wheel-Interpolation mit konstanter Geschwindigkeit implementieren; Anker nutzen denselben Pfad. Reduced Motion schaltet ihn ab.
- **Hover:** responsive Zielmaße messen. Ein beobachteter 1,06-Scale ist robuster als feste Desktop-Pixel. Button-Icon-Rotation und Background-Farben separat prüfen.
- **Fokus:** sichtbarer Fokusrahmen und Tastaturbedienung für FAQ/Menü erhalten.

### 5. Responsive und Inhalt

- Desktop-, Tablet- und Mobile-Varianten aus dem SSR erhalten; keine versteckten Varianten per Textdiff entfernen.
- Textdiff auf sichtbaren Inhalt anwenden. Geschlossene FAQ-Antworten und Framer-Editorleiste ausblenden.
- Mobile Menülinks, Telefon-/Mail-Links und Anker separat prüfen.
- Root-only: Links auf nicht umgebaute Seiten bleiben unverändert und werden als Scope-Grenze berichtet.

## Verifikation

Vor Abschluss alle Gates ausführen:

- **Browser:** 0 Konsolenfehler, 0 Page Errors, 0 Failed Requests.
- **Offline:** 0 externe Requests nach Load; alle Bilder/Fonts/CSS/JS lokal.
- **Text:** 0 fehlende und 0 zusätzliche sichtbare Tokens je Viewport.
- **Pixel:** nach Settle, vergleichbarem Theme und Crop. Statische Screenshots mit `animations:"disabled"` stabilisieren. Manuellen Pixel-Diff mit Schwellwert 10 verwenden; `pixelmatch` aus diesem Workspace kann falsche 0-Werte liefern.
- **Bewegung:** jede erfasste Eigenschaft einer nativen Umsetzung zuordnen. Unbekannte Effekte blockieren die Vollständigkeitsaussage.
- **Reduced Motion:** alle Reveals sichtbar, keine laufenden Appear-Animationen.
- **Interaktion:** FAQ auf/zu, Menü, Anker, Hover/Fokus und Formularverhalten automatisiert prüfen.
- **Unabhängiger Beweis:** Reanimate-Tracks zusätzlich nach Eigenschaft vergleichen. Wenn der eigene Capture eine Federphase verkürzt, `verifyBy: "reanimate"` im Szenario dokumentieren.

## Secret-Handling

- Unframer-Zugangslink nur aus der Umgebung lesen.
- Link nie in `framer.config.json`, HTML, Snapshots, Logs oder Dokumentation schreiben.
- Snapshot speichert nur Quelle, Node-IDs, XML und Zeitstempel.

## Fallstricke

- **Editorleiste:** „Edit Content“ gehört zur Framer-Oberfläche, nicht zur Website.
- **FAQ:** Antworten erst nach Klick im DOM; geschlossene Antworten dürfen keine Seitenhöhe erzeugen.
- **Navigation:** `document.querySelector("nav")` kann die versteckte Desktop-Nav treffen.
- **Hover:** feste Pixel brechen auf Tablet/Mobil; Scale oder gemessene Zielmaße verwenden.
- **Smooth Scroll:** Lenis-Standardkurve kann früh auslösen und spät enden; an echten Tracks kalibrieren.
- **Menü-Feder:** Bounding Height kann über 760 ms weiterlaufen, obwohl die CSS-Höhe früher settle; Transform mitmessen.
- **Assets:** `srcset` alle Kandidaten laden; relative CSS-Font-Pfade korrekt auflösen.
- **Dark Theme:** Live und Replica mit derselben `colorScheme`-Emulation messen.
- **Textdiff:** `innerText` enthält überlaufende, geschlossene FAQ-Antworten; vor dem Vergleich ausblenden.

## Ferrovant-Proof (24.11.2026)

- Statik: Desktop 0,44 % Top / 0,38 % Fullpage; Tablet 1,18 % / 4,64 %; Mobil 1,31 % / 0,43 %.
- Text: 0 fehlend, 0 zusätzlich; Offline: 0 externe Requests; 19/19 Bilder.
- Motion: eigene Matrix maximale Timing-Abweichung 40 ms; unabhängige Reanimate-Dauern maximal 56,4 ms.
- FAQ: 80 → 143,19 px; Mobile-Menü: 362×348 px mit 760-ms-Feder; Service-Hover: 1,06 Scale.
- Beleg: `Repos/ferrovant-html/verification/gate-summary.json`.

## Reanimate-Learning

- Stärke: deterministische virtuelle Uhr, Frame-Tracks, Activity-Curve und iterativer Pixel-/Timing-Vergleich.
- Grenze: offiziell macOS/Linux; `ffmpeg-static`-Postinstall kann unter Windows scheitern. Temporär mit System-FFmpeg testen, nicht als feste Projektabhängigkeit übernehmen.
- SSV/Appear-Spezifikation bleibt für deklarierte Effekte exakter als nachträgliches Kurven-Fitting.
