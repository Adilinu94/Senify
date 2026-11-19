# ADR-0041: Dual-Farbschema: Writer für modes.light (importierte Sites)

**Status:** angenommen, 19.11.2026

**Betrifft:** `packages/framer-import`, `packages/tokens`

## Kontext

Importierte Sites tragen eine eigene Licht-Palette (heuristisch muss die Site
können, was der Export sich mitgibt). Senify-Dualer-Schema-Emission schreibt
immer `:root--<role>` aus `tokens.modes.light` (`emit.ts` L153-156) und baut
das `[data-theme="dark"]`-Block aus `tokens.modes.dark`. Writer für die
importierten Licht-Werte für eine Site war offen (Checkpoint C3): Ohne ihn
erbt die importierte Site bei fehlendem `modes.light` Senifys welt.

## Entscheidung

Writer `lightModesOf` (`packages/framer-import/src/mapper.ts`) bildet die
erkannten Seitenfarben (`IrColorToken.value`, `literalColor`) auf die Licht-
Ramp-Ankorge aus (wo die Site ist):

- `accent` = chromatischste erkannte Farbe (Vorläufer: `brandColorOf`,
  `MIN_CHROMA` 0.03)
- `fg.base` = dunkelste Farbe (Luminance < 0.40)
- `bg.base` = hellste Farbe (Luminance >= 0.30)

Two Kanäle schreibt der Writer:

1. `patch.modes.light` — die Rollen-Referenzen. `mergeThemePatch` mergt diese
   auf `theme.tokens.modes.light`; `emitCss(resolveTheme(theme))` schreibt
   sie als `:root--<role>` (da `emitCss` aus `tokens.modes.light` schreibt —
   `resolve.ts` L151-154).
2. `patch.tokens.primitive.color` — die Source-Palette als Senify-Primitive
   (Schlüssel = `token.id.toLowerCase()`, Wert = `literalColor(value)`);
   `resolveTheme` löst die `color.<key>`-Referenzen unter `tokens.primitive`
   ab (`resolve.ts` L84-85).

Design-Konsequenz: Der Writer ist bewusst **heuristisch-explizit** — die Seite
hat keine Rollen; uns „Rollen zuzuordnen“ bedeutet, zu raten.

## Grenzen (Rest)

- **Darks-Schemata:** keine Writer-Regeln; Senify-Default-Dark bleibt.
- Source-Farben ohne literalen Color (`var(`, opaquere Einträge, Gradienten,
  Transparenzen — `hexToRgb` erlaubt nur `#[0-9a-fA-F]{3,6}`): übersprungen —
  Site nimmt die Senify-Default.
- `accent`: unter `MIN_CHROMA` oder alles gleiche fart — Writer-Pick über
  sortiert Max-Chroma (stabile Order, Heurg JC).
- Writer-Handhabung: Primitive werden unter `theme.tokens.primitive.color`
  gemergt — `validateShape`/`validateTheme` prüfen sie (TypeBox-schema:
  `Record<string, Unknown>`).
- Verwendung: Writer bleibt der „Fidelity"-Channel; Dark bleibt Senifys
  Default.

## Beleg

- `packages/framer-import/src/mapper.ts` — `lightModesOf`,
  `ThemePatch.modes`/`tokens`, Writer-Call in `themePatchOf`.
- `packages/tokens/src/merge.ts` — `modes` → `theme.tokens.modes`.
- `packages/framer-import/test/mapper.test.ts` — „themePatchOf Modes (C3,
  ADR-0041)“ — greep: `modes.accent/fg.base/bg.base.$ref` + `tokens.primitive.color`.
- `packages/tokens/test/theme.test.ts` — „merge (C3 modes.light, ADR-0041)“.

## Gates

- `pnpm typecheck` — grün (`merged.tokens` unknown → Theme-Cast
  `merge.ts:16-18`).
- `pnpm exec vitest run packages/framer-import/test/mapper.test.ts
  packages/tokens/test/theme.test.ts` — 43/43 grün.

## Abhängigkeiten

- Nächste Punkte (offen): Dark-Writer; echte Import-Run auf einer Framer-Site
  (Ralkt-Colors: `_capture_` L1602-1615) + `update_theme`-Engine-Aufruf
  (`store-themes.ts:154-201`); Visual-Gate-Fixture; ADR-0042 bei Vertiefung
  (SemanticRefs-Commit, Report-Channel, Confidence-Schwelle).
