import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
/* global structuredClone */
import { load } from "cheerio";
import { DEFAULT_GATES, DEFAULT_VIEWPORTS } from "./config.mjs";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugFromSourceUrl(sourceUrl) {
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    throw new Error("sourceUrl muss eine gültige URL sein");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("sourceUrl muss http oder https verwenden");
  }
  const labels = url.hostname.split(".");
  const candidate = labels.length >= 3 && labels.at(-2) === "framer" && labels.at(-1) === "app"
    ? labels[0].replace(/-\d+$/, "")
    : undefined;
  if (!candidate || !SLUG.test(candidate)) {
    throw new Error("Projektname kann nicht aus der URL abgeleitet werden; --name <slug> angeben");
  }
  return candidate;
}

export function rootNodeIdFromHtml(html) {
  const value = load(html)("#main").first().attr("data-framer-hydrate-v2");
  if (!value) return undefined;
  try {
    return JSON.parse(value).routeId;
  } catch {
    return undefined;
  }
}

export function createProjectConfig({ name, sourceUrl, outputDir, rootNodeId }) {
  if (typeof name !== "string" || !SLUG.test(name)) {
    throw new Error("name muss ein kleingeschriebener Slug sein");
  }
  const url = new URL(sourceUrl);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("sourceUrl muss http oder https verwenden");
  }
  return {
    name,
    sourceUrl: url.href,
    outputDir,
    ...(rootNodeId ? { unframer: { rootNodeId } } : {}),
    viewports: structuredClone(DEFAULT_VIEWPORTS),
    gates: { ...DEFAULT_GATES },
    scope: "root-only",
    form: "visual-only",
  };
}

export function writeProjectConfig(config, workspaceDir = ".") {
  const path = join(workspaceDir, ...config.outputDir.split("/"), "framer.config.json");
  if (existsSync(path)) throw new Error(`Projektkonfiguration existiert bereits: ${path}`);
  mkdirSync(join(workspaceDir, ...config.outputDir.split("/")), { recursive: true });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  return path;
}
