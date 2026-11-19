# Senify

## Agent skills

### Issue tracker

Issues live as local markdown files under `.scratch/<feature>/` in this repo. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Arbeitsweise

- Fragen an den Nutzer immer über den interaktiven Frage-Dialog (anklickbare Optionen) stellen — nie als Freitext-Runden.
- Antworten und Artefakte auf Deutsch (Fachbegriffe Englisch).
- Testläufe nach Änderung und Risiko wählen; für die Entwicklung gilt die Teststrategie in `docs/fahrplan.md`.

## Haupt-Store und sichtbare Projekte

- Die sichtbare Projektliste liegt in der echten Datenbank `~/.senify` (PostgreSQL 18, Port 5433). `start-senify.cmd` startet Datenbank und Portal auf http://127.0.0.1:4322.
- Importe für diese Liste laufen über `scripts/import-into-store.mts` gegen das laufende Portal. Die Instanzen unter `.scratch/` nutzen pg-mem und sind Wegwerf-Tests: Ihr Seitenstand verschwindet mit dem Prozess.
- Die Datenbank nie aus einer Agent-Shell starten. Deren Job-Objekt verhindert die Reservierung des Shared Memory für die Backends (Fehler 487, teils 0xC0000142). Start über `start-senify.cmd`, ein eigenes Terminal oder WMI.
- Nach einem Absturz der Datenbank erst `pg_ctl status` prüfen; die automatische Wiederherstellung schreibt ihren Verlauf nach `~/.senify/pg.log`.

## Dokumentationsvertrag

- `CONTEXT.md` ist für Fachbegriffe und Domäneninvarianten maßgeblich.
- `docs/adr/` ist für angenommene Entscheidungen maßgeblich.
- `docs/fahrplan.md` ist für die priorisierte Reihenfolge der offenen Arbeit, ihre Gates und das Risiko-Register maßgeblich.
- `docs/current/stand.md` ist für den aktuellen Umsetzungsstand maßgeblich.
- `docs/current/qualitaet.md` ist für aktuelle Test- und Gate-Zahlen maßgeblich.
- `docs/history/umbauplan.md` ist abgelöst durch `docs/fahrplan.md` und gilt als historischer Planungsstand.
- Historische oder geplante Dokumente werden nicht als aktueller Truth-Stand zitiert.
- Testzahlen nicht manuell in mehrere Dokumente kopieren.
- Jede Aussage `umgesetzt` oder `belegt` braucht einen Code- oder Testbeleg.
- ADR-Nummern werden nicht nachträglich für ein anderes Thema wiederverwendet.
- Jeder Arbeitsschritt startet mit `Definition of Ready` und endet mit einem ausgeführten Gate aus `docs/fahrplan.md`.
