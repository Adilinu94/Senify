import { deepMergeUnknown } from "./resolve.ts";
import type { Theme } from "./schema.ts";

export function mergeThemePatch(base: Theme, patch: unknown): Theme {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new Error("Theme patch must be a JSON object");
  }
  // Dual-Farbschema (C3): `modes` ist der Writer-Zweig des ThemePatch
  // (`themePatchOf`, ADR-0041) — gemergt wird auf `theme.tokens.modes`,
  // damit `emitCss` sie als light/dark Mode ausgibt (modes sind ein
  // Channel innerhalb des Themes, kein Root-Zweig).
  const { modes, ...rest } = patch as Record<string, unknown>;
  const merged = deepMergeUnknown(
    base as unknown as Record<string, unknown>,
    rest,
  );
  if (modes && typeof modes === "object" && !Array.isArray(modes)) {
    const mergedTheme = merged as Theme;
    mergedTheme.tokens.modes = deepMergeUnknown(
      mergedTheme.tokens.modes as Record<string, unknown>,
      modes as Record<string, unknown>,
    ) as unknown as Theme["tokens"]["modes"];
  }
  return merged as unknown as Theme;
}
