# Architecture Decision Records

## Index

| ADR | Thema | Status |
|---|---|---|
| [ADR-0001](0001-json-first-bau-modell.md) | JSON-first Bau-Modell und Registry | angenommen |
| [ADR-0002](0002-astro-als-site-renderer.md) | Astro als Site-Renderer | angenommen |
| [ADR-0003](0003-gsap-als-choreografie-kern.md) | GSAP und ScrollTrigger als Motion-Kern | angenommen |
| [ADR-0004](0004-postgres-only-bis-phase-5.md) | PostgreSQL-only bis mindestens Phase 5 | angenommen |
| [ADR-0005](0005-offenes-css-statt-whitelist.md) | offener CSS-Property-Raum mit Wert-Grammatik | angenommen |
| [ADR-0006](0006-motion-authoring.md) | Motion-Spec und Preset-Registry | angenommen |
| [ADR-0007](0007-puck-abschied.md) | Puck-Abschied | angenommen |
| [ADR-0008](0008-lokale-bildgenerierung.md) | Provider-Kette für Bildgenerierung | angenommen |
| [ADR-0009](0009-kein-mcp-sampling.md) | kein MCP-Sampling | angenommen |
| [ADR-0010](0010-island-payload-fuer-importierten-fremd-code.md) | Island-Payload für importierten Fremdcode | angenommen |
| [ADR-0012](0012-persistente-redesign-proposals.md) | Persistente Redesign Proposals mit menschlicher Direction Decision | angenommen |
| [ADR-0013](0013-direction-card-sektionsplan-als-handoff.md) | Direction Card mit Sektions-Plan und Medienbedarf als Handoff | angenommen |
| [ADR-0014](0014-atomarer-redesign-apply.md) | Atomarer Redesign-Apply ohne Zwischenzustand | angenommen |
| [ADR-0015](0015-site-inhalte-auf-eigener-origin.md) | Site-Inhalte auf der Engine-Origin, nie unter der Dashboard-Origin | angenommen |
| [ADR-0016](0016-abrufe-fremder-urls-nur-oeffentlich.md) | Abrufe fremder URLs gehen nur an öffentliche Adressen | angenommen |
| [ADR-0017](0017-schluessel-ausserhalb-der-datenbank.md) | Der Schlüssel für gespeicherte Zugangsdaten liegt außerhalb der Datenbank und des Backups | angenommen |
| [ADR-0018](0018-oeffentliche-adresse-je-projekt.md) | Jedes Projekt trägt seine öffentliche Adresse | angenommen |
| [ADR-0019](0019-store-als-fassade-ueber-fach-module.md) | Der Store wird Fassade über Fach-Module | angenommen |
| [ADR-0020](0020-breakpoints-je-site.md) | Breakpoints je Site einstellbar | angenommen |
| [ADR-0021](0021-framer-import-medien-aus-der-quelle.md) | Framer-Import: Medien aus der Quelle, Bildgenerierung nur auf Zuruf | angenommen |
| [ADR-0022](0022-der-browser-holt-nur-oeffentliche-adressen.md) | Der Browser holt nur öffentliche Adressen | angenommen |
| [ADR-0023](0023-framer-motion-nur-ueber-die-registry.md) | Framer-Import: Motion nur über die geschlossene Preset-Registry | angenommen |
| [ADR-0024](0024-seitenuebergaenge-bleiben-draussen.md) | Seitenübergänge bleiben draußen: sie sind im SSR nicht vorhanden | angenommen |
| [ADR-0025](0025-cms-daten-als-handover-skript.md) | CMS-Daten kommen als Handover-Skript mit, nicht als Nachladen | angenommen |
| [ADR-0026](0026-struktur-baum-als-vollwertige-seite.md) | Der Struktur-Baum ist die vollwertige Seite, der Payload nur eine Zugabe | angenommen |
| [ADR-0027](0027-browser-capture-als-standard.md) | Der Browser-Capture ist der Standard für URL-Importe, mit Rückfall auf das SSR-HTML | angenommen |
| [ADR-0028](0028-unframer-als-zweite-quelle.md) | Der Unframer-MCP wird die zweite Import-Quelle für Projektstruktur | angenommen |
| [ADR-0029](0029-deklarative-import-animationen.md) | Deklarative Framer-Importanimationen | angenommen |
| [ADR-0030](0030-historische-tokenmigration-bei-umbenennung.md) | Historische Tokenverweise bei einer Umbenennung | angenommen |
| [ADR-0031](0031-lokale-stile-vor-globalen-klassen.md) | Bedingung vor Herkunft, lokal vor global bei gleicher Bedingung | angenommen |
| [ADR-0032](0032-ausgabeart-framer-import.md) | Ausgabeart beim Framer-Import | angenommen |
| [ADR-0033](0033-hover-messung-im-browser-capture.md) | Hover-Zustände aus dem Browser-Capture | angenommen |
| [ADR-0034](0034-hover-uebergangszeit-im-browser-capture.md) | Übergangszeit der Hover-Zustände aus dem Browser-Capture | angenommen |
| [ADR-0035](0035-native-widget-klassen-fuer-framer-code-komponenten.md) | Native Widget-Klassen für Framer-Code-Komponenten | angenommen |
| [ADR-0036](0036-import-portierte-code-komponenten-als-widgets.md) | Der Import bildet portierte Code-Komponenten als native Widgets ab | angenommen |
| [ADR-0037](0037-effekt-widgets-im-design-canvas.md) | Effekt-Widgets im Design-Canvas | angenommen |
| [ADR-0038](0038-dom-widgets-fuer-framer-komponenten.md) | DOM-Widgets für Framer-Komponenten ohne XML-Innenleben | angenommen |
| [ADR-0039](0039-offene-import-punkte.md) | Offene Import-Punkte nach den DOM-Widgets | angenommen |
| [ADR-0040](0040-projekt-xml-abdeckung.md) | Projekt-XML-Abdeckung, Textfarben und Modul-Limit | angenommen |
| [ADR-0041](0041-framer-light-writer-modes-light.md) | Dual-Farbschema: Writer für modes.light (importierte Sites) | angenommen |

## Nächste Nummer

Die nächste freie Nummer ist `ADR-0041`. `ADR-0011` ist für die Entscheidung reserviert, ob und wann `EditorDocument` das interne kanonische Modell wird.

## Regeln

- Eine angenommene ADR-Nummer wird nie für ein anderes Thema wiederverwendet.
- Historische Plantexte ohne angenommene ADR führen keine reservierte Nummer.
- Statusänderungen und Supersession werden in der jeweiligen ADR dokumentiert.
