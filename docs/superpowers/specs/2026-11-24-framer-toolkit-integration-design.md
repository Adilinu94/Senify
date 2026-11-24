# Framer-Toolkit: Multi-Page, Reanimate und CI

## Ziel

Der bestehende Framer-to-HTML-Skill wird von einer Root-only-Anleitung zu einem prüfbaren Toolkit für explizit benannte Routen. Statische builds, seitenweise Verifikation und der unabhängige Reanimate-Vergleich werden automatisiert. Formulare bleiben bewusst rein visuell.

## Definition of Ready

- Quell-URL, Projektname, Ausgabeordner und Viewports sind bekannt.
- Zusatzseiten werden als explizite Routenliste benannt; ein Crawler ist nicht vorgesehen.
- Pixel-, Text-, Offline- und Motion-Toleranzen sind konfigurierbar.
- Formulare sind `visual-only`; es gibt kein Backend, keine Credentials und keine Erfolgsmeldung.
- Der F7-Zweig stellt den vendorisierten Reanimate-Verifier bereit.
- Bestehende uncommittierte Toolkit-Änderungen werden vor der Feature-Arbeit gesichert.

## Entscheidungen

1. Zusatzrouten stehen in `pages`; der Root bleibt implizit.
2. Alle Seiten teilen sich einen Asset-Pool.
3. Verify läuft je Seite und Viewport; Interaktionen kommen aus der Config.
4. Reanimate vergleicht vorhandene Frame-Sets über einen dünnen Adapter.
5. Die Toolkit-Tests erhalten einen eigenen CI-Schritt.
6. Weitere Commits über den freigegebenen Baseline-Commit hinaus brauchen separate Freigabe.

## Architektur

### Routen und Build

Neues Modul `scripts/framer-to-html/pages.mjs`:

- `resolvePages(config)` liefert Root plus Zusatzseiten.
- Zusatzseiten besitzen `sourcePath` und `outputPath`.
- `sourcePath` muss ohne Query/Hash auf denselben HTTP(S)-Origin zeigen.
- `outputPath` muss relativ, innerhalb des Ausgabeordners und frei von Traversal sein.
- Doppelte Quellen oder Ziele sind Fehler.
- Die Seite-ID wird aus dem Zielpfad abgeleitet und muss eindeutig sein.

`buildStaticReplica()` erhält optional einen gemeinsamen `assetState` aus URL-Mapping und vergebenen Dateinamen. Der CLI-Build iteriert über die Seiten und schreibt:

- HTML und gemeinsame Assets in den Projektausgabeordner;
- Root-Quellen wie bisher;
- Zusatzseiten-Quellen unter `verification/pages/<pageId>/source/`;
- einen aggregierten Build-Bericht unter `verification/pages.json`.

Bekannte interne Links werden auf lokale Zielpfade umgeschrieben. Unbekannte Links bleiben unverändert und werden als Scope-Grenze berichtet. Der Static Server unterstützt Verzeichnis-`index.html`.

### Konfig-gesteuerte Interaktionen

Die bisherigen Ferrovant-Selektoren wandern aus `verify.mjs` in die Projekt-Config. Regeln beschreiben FAQ, Mobile-Menü und Hover mit Selektoren, Viewports und erwarteten Assertionswerten. Seiten können globale Regeln überschreiben.

- FAQ: geschlossene Höhe, geöffnete Höhe und ARIA-Zustand.
- Menü: Trigger, sichtbare Phone-Nav, ARIA-Zustand und konfigurierte Zielhöhe.
- Hover: Ziel, Bild und konfigurierter Scale.
- Formular: `data-visual-only` und verhinderter Submit; keine fachliche Erfolgsprüfung.

Fehlt eine Regel, wird die Interaktion als `not-applicable` mit Grund berichtet. Eine konfigurierte, aber fehlschlagende Regel macht die Seite rot.

### Seitweise Verifikation

`verifyReplica()` nutzt einen neuen `verify-page.mjs`-Schritt. Je Seite und Viewport entstehen Text-, Pixel-, Bild-, Offline-, Interaktions- und Reduced-Motion-Ergebnisse. Der Gesamtbericht ist grün, wenn alle konfigurierten Seiten grün sind und keine Seite fehlt.

Motion-Szenarien können optional eine `pageId` tragen. Ohne Angabe gelten sie für den Root. Job-Schlüssel enthalten Seite, Viewport und Szenario.

### Reanimate-Adapter

Neues Modul `scripts/framer-to-html/reanimate.mjs`:

- ruft `tools/reanimate/adapter.mjs compare` für Szenarien mit `verifyBy: "reanimate"` auf;
- verwendet die bereits aufgenommenen Source-/Replica-Frames;
- schreibt den Vergleich unter `verification/motion/reanimate/`;
- liest `report.json` und verlangt leere Setup-Warnungen sowie grüne Pixel- und Timing-Prüfungen;
- behandelt fehlende Jobs, Frames oder Berichte als Fehler;
- erzeugt standardmäßig keine großen Diff-Bildserien.

Der Adapter ist eine unabhängige Vergleichslogik, keine zweite Capture-Pipeline.

### CI

`package.json` erhält `test:framer-toolkit` für `node --test scripts/framer-to-html/test/*.test.mjs`. Der Verify-Workflow führt diesen Befehl als eigenen Schritt aus. Temporäre Testdaten werden bereinigt; zusätzliche Dauerartefakte sind nicht vorgesehen.

## Fehlerverhalten

- Ungültige Config, Route, Zielpfad, Duplikat oder fehlende Seite bricht den Lauf ab.
- Fehlgeschlagener Asset-Abruf bricht den Build ab.
- Ein fehlgeschlagener Seiten-Build darf keinen Gesamterfolg melden.
- Unbekannte interne Links sind Scope-Grenzen, keine automatische Crawl-Aufforderung.
- Externe Ressourcen im fertigen Build lassen das Offline-Gate scheitern.
- Reanimate-Setup-Abweichungen oder fehlende Bewegung lassen das Motion-Gate scheitern.

## Tests

### Unit und Integration

- Routen-Normalisierung, Same-Origin, Duplikate und Traversal.
- Gemeinsamer Asset-Pool und interne Link-Umschreibung.
- Static Server mit Verzeichnis-Index.
- Config-gesteuerte Interaktionen inklusive `not-applicable`.
- Reanimate-Adapter mit echten kleinen Frame-Fixtures und Negativfällen.

### Browser-Fixture

Ein lokales Zwei-Seiten-Fixture prüft:

- Root und About-Build;
- interne Navigation;
- Text, Bilder und Offline-Verhalten;
- rein visuelles Formular;
- Reduced Motion.

### Gates

- `pnpm test:framer-toolkit`
- Skill-Pack-Tests
- Typecheck
- Lint
- Dependency-, Patch-, Modul-, Qualitäts- und Doku-Wächter
- Workflow-YAML

Testzahlen werden ausschließlich in `docs/current/qualitaet.md` gepflegt.

## Auslieferung und Commits

1. Diese Spezifikation wird nach Freigabe als eigener Commit gesichert.
2. Der bestehende Toolkit-Stand wird geprüft und als Baseline-Commit gesichert.
3. Ein neuer Worktree entsteht auf F7-Basis und übernimmt Spezifikations- und Baseline-Commit.
4. Die Feature-Scheiben werden dort testgetrieben umgesetzt.
5. Skill-Quelle, Skill-Pack und installierte Qoder-Kopie werden synchronisiert.
6. Weitere Commits und jeder Push bleiben freigabepflichtig.

## Außerhalb des Umfangs

- automatischer Crawler;
- echte Backend-Formulare oder Credentials;
- Reanimate-Capture-Pipeline;
- Deployment oder Push;
- Änderungen an der Senify-Import-Engine.

## Abnahmekriterien

- Alle konfigurierten Routen bauen deterministisch in einen gemeinsamen Asset-Pool.
- Verify berichtet jede Seite einzeln und aggregiert korrekt.
- Reanimate-Szenarien werden tatsächlich ausgeführt und können das Gate rot machen.
- Der Toolkit-Testbefehl läuft in CI.
- Skill, Skill-Pack und Qoder-Kopie sind inhaltlich synchron.
- Alle genannten Gates sind grün; offene Grenzen sind dokumentiert.
