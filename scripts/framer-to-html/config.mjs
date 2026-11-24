/* global structuredClone */
import { readFileSync } from "node:fs";
import { isAbsolute, normalize, sep } from "node:path";

export const DEFAULT_VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

export const DEFAULT_GATES = {
  topPixelDiff: 0.015,
  fullPixelDiff: 0.05,
  pixelThreshold: 10,
};

export function loadConfig(path) {
  const input = JSON.parse(readFileSync(path, "utf8"));
  if (typeof input.name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.name)) {
    throw new Error("name muss ein kleingeschriebener Slug sein");
  }
  const source = new URL(input.sourceUrl);
  if (!["http:", "https:"].includes(source.protocol)) {
    throw new Error("sourceUrl muss http oder https verwenden");
  }
  const outputDir = input.outputDir.replaceAll("\\", "/");
  const normalized = normalize(outputDir);
  if (isAbsolute(normalized) || normalized === ".." || normalized.startsWith(`..${sep}`)) {
    throw new Error("outputDir muss ein relativer Workspace-Pfad sein");
  }
  return {
    ...input,
    outputDir,
    viewports: input.viewports ?? structuredClone(DEFAULT_VIEWPORTS),
    gates: { ...DEFAULT_GATES, ...input.gates },
  };
}
