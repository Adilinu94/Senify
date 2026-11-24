---
name: framer-to-html
description: "Framer-Sites als natives HTML/CSS/JS reproduzieren, wenn im Senify-Projekt Unframer, Playwright, lokale Assets und ein visueller Live-Diff benötigt werden."
version: 1.2.0
---

# Framer to HTML

Dieser projektnahe Skill nutzt das Senify-Skill-Pack als verbindliche Quelle.

## Anleitung

- [Framer to HTML — vollständige Anleitung](../../packages/skills/skills/framer-to-html.md)
- [Toolkit-CLI](../../../scripts/framer-to-html/cli.mjs) für Build, Motion-Capture und Verifikation
- [Dokumentierte Quelle](../../docs/skills/framer-to-html/SKILL.md)

## Anwenden, wenn

- eine Framer-Site ohne Framer Runtime nachgebaut werden soll,
- SSR-Struktur, Assets und Interaktionen lokal reproduziert werden müssen,
- Live und Replica per Playwright verglichen werden.

## Projektgrenzen

- Ausgabe nach `Repos/<projektname>-html/`.
- Keine erfundenen Framer-Abhängigkeiten oder externen Runtime-Ressourcen.
- Vor Abschluss Browserfehler, Textdiff und Screenshotdiff prüfen.
