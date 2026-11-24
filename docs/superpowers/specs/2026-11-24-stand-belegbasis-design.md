# Stand und Belegbasis synchronisieren

- **Datum:** 24.11.2026
- **Status:** freigegeben 24.11.2026
- **Reihenfolge:** Arbeitspaket 1 von 4
- **Commit:** genau ein neuer Abschluss-Commit nach grünem Gate, kein Push

## Ziel

Der aktuelle Arbeitszweig erhält einen widerspruchsfreien Dokumentationsstand und eine lokale, nachvollziehbare Belegbasis. Die folgenden Arbeitspakete zu R22, F7 und Editor-Parität starten damit von einer sauberen Definition of Ready.

## Belegte Ausgangslage

- `docs/current/stand.md` und `docs/current/architektur.md` führen R8 teils als offen und teils als geschlossen.
- R14 ist in `stand.md` veraltet, in den übrigen Current-Dokumenten und im Code jedoch geschlossen.
- R22 ist code-seitig weiter als die Dokumentation: Select und Disclosure sind implementiert, die Abnahme bleibt offen.
- Die Manifestzahl weicht zwischen Dokumenten ab; maßgeblich ist die generierte Manifest-Quelle.
- Die Gelaf-Replica liegt nur unter `C:/Users/adini/projects/Senify/Repos/gelaf-html`.
- Die beiden Fluffy-XML-Fixtures liegen nur in Worktree-Kopien und sind nicht wohlgeformt.
- Die dokumentierten Chocolate-Verify-Skripte fehlen in beiden Repositories; die historischen Läufe sind deshalb nicht aus den genannten Pfaden reproduzierbar.

## Entscheidungen

1. **Dokumentation und lokale Belegbasis werden zusammen korrigiert.** Eine reine Doku-Korrektur wird nicht gewählt, weil die Belegpfade sonst weiterhin auf fehlende Dateien zeigen.
2. **Gelaf wird vollständig nach G: kopiert.** Die Replica bleibt ignoriertes, lokales Arbeitsmaterial und wird nicht versioniert.
3. **Die Fluffy-Fixtures werden repariert und nach `.scratch/` kopiert.** Sie bleiben lokales Arbeitsmaterial; keine neue Test-Fixture-Struktur entsteht.
4. **Fehlende Chocolate-Skripte werden nicht rekonstruiert.** Dokumentation und Skill kennzeichnen die betroffenen Nachweise als historische, derzeit nicht reproduzierbare Läufe.
5. **Testzahlen stehen nur in `docs/current/qualitaet.md`.** Andere Current-Dokumente verweisen auf diesen Messstand.

## Änderungen

### Dokumentation

- R8 auf einen kanonischen Status bringen: geschlossen am Integrations-Merge, aktueller Arbeitszweig separat gegatet.
- R14 eindeutig als geschlossen mit dem vorhandenen Code-Beleg führen.
- R22 als „Select/Disclosure implementiert, Abnahme offen“ formulieren und die Ticket-Labels angleichen.
- Manifestzahl aus der generierten Quelle übernehmen beziehungsweise auf diese verweisen.
- Datumsstände in Fahrplan und Qualitätsdokument aktualisieren.
- Die grünen Läufe vom 24.11.2026 mit Logpfaden in `qualitaet.md` aufnehmen.
- Chocolate- und Gelaf-Nachweise nach ihrer tatsächlichen Reproduzierbarkeit kennzeichnen.

### Lokale Artefakte

- `Repos/gelaf-html/` vollständig von C: nach G: kopieren.
- Dateizahl und SHA-256 jeder Datei zwischen Quelle und Ziel vergleichen.
- In `fluffy-project-clean.xml` das unescapte `&` korrigieren.
- In `fluffy-home-desktop.xml` den XML-Kommentar aus dem öffnenden Tag herausziehen.
- Beide XML-Dateien nach `G:/Senify/.scratch/` kopieren und parsbar prüfen.

### Skill-Dokumentation

- Verweise auf fehlende Chocolate-Skripte als historische Belege kennzeichnen.
- Keine neuen Dateipfade oder Gate-Ergebnisse behaupten, die nicht vorhanden beziehungsweise nicht ausgeführt sind.

## Nicht enthalten

- Neue Framer-Import-, Renderer- oder Editor-Funktionen.
- Rekonstruktion der fehlenden Chocolate-Skripte.
- Neubau der Chocolate-Replica oder neue visuelle Chocolate-Gates.
- Datenbankstart, Deploy, Credential-Änderungen oder Push.
- Änderungen am bereits vorhandenen Code-Diff außer den dokumentierten Spec-Dateien.

## Definition of Ready

- Quelle und Ziel der Gelaf-Kopie sind vorhanden und lesbar.
- Die XML-Fehlerstellen sind lokalisiert.
- Die zu korrigierenden Dokumentstellen sind bekannt.
- Der bestehende Code-Diff bleibt unverändert.
- Die Gate-Kommandos sind ausführbar; Browser- oder Datenbankdienste werden nicht benötigt.

## Umsetzungsschritte

1. Spec und Nutzerfreigabe abschließen.
2. Dokumentstatus und Belegpfade in den Current-Dokumenten, Tickets und Skill-Hinweisen angleichen.
3. Gelaf-Replica kopieren und Integrität stichprobenartig prüfen.
4. Fluffy-XML-Fixtures reparieren, kopieren und parsbar prüfen.
5. Diff prüfen und die festgelegten Gates ausführen.
6. Nach grünem Gate genau einen neuen Commit mit den Dateien dieses Arbeitspakets erstellen.

## Gates

- `git diff --check`
- XML-Parsing beider Fixtures
- Hash- und Dateizahlvergleich der Gelaf-Kopie
- `pnpm quality:check`
- Gezielte Doku-/Skill-Tests, insbesondere `packages/engine/test/doku-konsistenz.test.ts`, `packages/mcp/test/skills-tools.test.ts` und `packages/skills/test/skills.test.ts`

Die bereits bestandenen Fast-, Build- und Browser-Läufe werden für diese dokumentarische Scheibe nicht vollständig wiederholt.

## Done

- R8, R14 und R22 sind in allen Current-Dokumenten konsistent.
- Manifest- und Datumsstände sind synchron.
- Die Gelaf-Replica liegt vollständig unter G: und ist per Dateizahl und SHA-256 jeder Datei identisch.
- Beide XML-Fixtures liegen unter `.scratch/`, sind wohlgeformt und parsen.
- Fehlende Chocolate-Skripte werden nirgends als aktuell reproduzierbarer Beleg behauptet.
- Alle Gates sind grün.
- Genau ein neuer Commit sichert den ersten Schritt; kein Push erfolgt.

## Folgearbeitspakete

1. R22: Select-Abnahme, Disclosure-Roundtrip und knotengenaue Chocolate-Menü-Messung.
2. F7: Zustandsvertrag, determiniertes animiertes Full-Height-Fixture und CI-Artefakte.
3. Editor-Parität: Heading-Stil vollständig, danach Variablen-/Control-Parität und visueller Elementor-Vergleich.
