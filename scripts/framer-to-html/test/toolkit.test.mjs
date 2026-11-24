import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compareCaptureSetup } from "../capture-setup.mjs";
import { loadConfig } from "../config.mjs";
import { summarizeMotion } from "../motion.mjs";
import { writeReport } from "../report.mjs";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "framer-html-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("loadConfig liest eine Projektkonfiguration und setzt nur fehlende Defaults", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "framer.config.json");
  writeFileSync(path, JSON.stringify({
    name: "ferrovant",
    sourceUrl: "https://violet-moment-935321.framer.app/",
    outputDir: "Repos/ferrovant-html",
    gates: { topPixelDiff: 0.01 },
  }));

  const config = loadConfig(path);

  assert.equal(config.name, "ferrovant");
  assert.equal(config.sourceUrl, "https://violet-moment-935321.framer.app/");
  assert.equal(config.outputDir, "Repos/ferrovant-html");
  assert.equal(config.gates.topPixelDiff, 0.01);
  assert.equal(config.gates.fullPixelDiff, 0.05);
  assert.equal(config.gates.pixelThreshold, 10);
  assert.deepEqual(config.viewports.map((viewport) => viewport.name), ["desktop", "tablet", "mobile"]);
});

test("loadConfig lehnt einen absoluten Ausgabeordner ab", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "framer.config.json");
  writeFileSync(path, JSON.stringify({
    name: "ferrovant",
    sourceUrl: "https://violet-moment-935321.framer.app/",
    outputDir: "C:/outside",
  }));

  assert.throws(() => loadConfig(path), /outputDir/);
});

test("writeReport schreibt einen stabilen JSON-Bericht", (t) => {
  const dir = tempDir(t);
  const report = { ok: true, checks: [{ name: "text", missing: 0 }] };

  const path = writeReport(dir, report);

  assert.equal(path, join(dir, "report.json"));
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), report);
  assert.ok(readFileSync(path, "utf8").endsWith("\n"));
});

test("summarizeMotion erkennt erste und letzte Wertänderung je Selektor", () => {
  const summary = summarizeMotion({
    selectors: [".headline"],
    samples: [
      { t: 0, els: { ".headline": { opacity: 0, transform: "none" } } },
      { t: 100, els: { ".headline": { opacity: 0.5, transform: "none" } } },
      { t: 200, els: { ".headline": { opacity: 1, transform: "none" } } },
    ],
  });

  assert.equal(summary.sampleCount, 3);
  assert.equal(summary.timeSpanMs, 200);
  assert.deepEqual(summary.targets[".headline"].opacity, {
    changed: true,
    firstMs: 100,
    lastMs: 200,
    from: 0,
    to: 1,
  });
  assert.deepEqual(summary.targets[".headline"].transform, {
    changed: false,
    firstMs: null,
    lastMs: null,
    from: "none",
    to: "none",
  });
});

test("compareCaptureSetup meldet nur unterschiedliche Aufnahmeparameter", () => {
  const base = {
    viewport: "1440x900",
    fps: 25,
    trigger: "load",
    duration: 2500,
    clock: "virtual",
    seed: 1,
  };

  assert.deepEqual(compareCaptureSetup(base, { ...base }), []);
  assert.deepEqual(compareCaptureSetup(base, { ...base, fps: 30 }), [
    "fps: reference 25, clone 30",
  ]);
});
