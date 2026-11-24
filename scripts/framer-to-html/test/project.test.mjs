import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createProjectConfig, rootNodeIdFromHtml, slugFromSourceUrl, writeProjectConfig } from "../project.mjs";

test("slugFromSourceUrl leitet einen kurzen Projektnamen von Framer-URLs ab", () => {
  assert.equal(
    slugFromSourceUrl("https://exhilarated-porcupine-483548.framer.app/"),
    "exhilarated-porcupine",
  );
  assert.equal(slugFromSourceUrl("https://violet-moment-935321.framer.app/about"), "violet-moment");
});

test("slugFromSourceUrl verlangt bei generischen Hosts einen expliziten Namen", () => {
  assert.throws(() => slugFromSourceUrl("https://www.example.com/"), /--name/);
  assert.throws(() => slugFromSourceUrl("not-a-url"), /URL/);
});

test("rootNodeIdFromHtml liest die SSR-Route aus dem hydratisierten Main-Element", () => {
  const html = '<div class="page" id="main" data-framer-hydrate-v2="{&quot;routeId&quot;:&quot;route-123&quot;,&quot;localeId&quot;:&quot;default&quot;}"></div>';
  assert.equal(rootNodeIdFromHtml(html), "route-123");
  assert.equal(rootNodeIdFromHtml("<div id=\"main\"></div>"), undefined);
});

test("createProjectConfig erzeugt einen sicheren Root-only-Standard ohne Secret", () => {
  const config = createProjectConfig({
    name: "riwa",
    sourceUrl: "https://exhilarated-porcupine-483548.framer.app/",
    outputDir: "Repos/riwa-html",
    rootNodeId: "root-123",
  });

  assert.equal(config.name, "riwa");
  assert.equal(config.sourceUrl, "https://exhilarated-porcupine-483548.framer.app/");
  assert.equal(config.outputDir, "Repos/riwa-html");
  assert.equal(config.unframer.rootNodeId, "root-123");
  assert.equal(config.scope, "root-only");
  assert.equal(config.form, "visual-only");
  assert.deepEqual(config.viewports.map((viewport) => viewport.name), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(config.gates, { topPixelDiff: 0.015, fullPixelDiff: 0.05, pixelThreshold: 10 });
  assert.ok(!JSON.stringify(config).includes("secret"));
});

test("writeProjectConfig legt eine neue Config an und überschreibt keine bestehende", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "framer-html-project-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = createProjectConfig({
    name: "riwa",
    sourceUrl: "https://example.framer.app/",
    outputDir: "Repos/riwa-html",
  });

  const path = writeProjectConfig(config, dir);
  assert.equal(path, join(dir, "Repos/riwa-html/framer.config.json"));
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), config);
  assert.throws(() => writeProjectConfig({ ...config, name: "other" }, dir), /existiert bereits/);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), config);
});
