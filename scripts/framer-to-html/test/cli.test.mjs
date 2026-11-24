/* global Buffer */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const CLI = resolve("scripts/framer-to-html/cli.mjs");

function runCli(args, cwd) {
  return new Promise((done, reject) => {
    const env = { ...process.env };
    delete env.UNFRAMER_MCP_URL;
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env, encoding: "utf8" });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

test("Framer-Toolkit-CLI listet alle Workflow-Befehle", () => {
  const result = spawnSync(process.execPath, [resolve("scripts/framer-to-html/cli.mjs"), "--help"], {
    cwd: resolve("."),
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
  for (const command of ["convert", "build", "capture", "faq", "appear", "interactions", "motion", "verify"]) {
    assert.ok(result.stdout.includes(command), `CLI nennt ${command} nicht`);
  }
});

test("faq übernimmt alle Selektoren aus der Config", async (t) => {
  const html = '<!doctype html><style>.faq-row{min-height:60px}.answer{display:none}</style><div class="faq-row"><div class="question-row"><span class="question">Question?</span></div><div class="answer">Answer.</div></div><script>document.querySelector(".faq-row").addEventListener("click",()=>{document.querySelector(".answer").style.display="block"})</script>';
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const cwd = mkdtempSync(join(tmpdir(), "framer-html-faq-cli-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const outputDir = join(cwd, "Repos/test-site-html");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(outputDir, { recursive: true });
  const config = {
    name: "test-site",
    sourceUrl: `http://127.0.0.1:${server.address().port}/`,
    outputDir: "Repos/test-site-html",
    faq: {
      rowSelector: ".faq-row",
      questionSelector: ".question",
      questionRowSelector: ".question-row",
      answerSelector: ".answer",
    },
  };
  writeFileSync(join(outputDir, "framer.config.json"), JSON.stringify(config));

  const result = await runCli(["faq", "--config", `${config.outputDir}/framer.config.json`], cwd);

  assert.equal(result.status, 0, result.stderr);
  const saved = JSON.parse(readFileSync(join(outputDir, "verification/source/faq.json"), "utf8"));
  assert.equal(saved[0].question, "Question?");
  assert.equal(saved[0].answer, "Answer.");
});

test("interactions übernimmt Config-Selektoren auch ohne FAQ-Datei", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "framer-html-interactions-cli-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const config = {
    name: "test-site",
    sourceUrl: "https://example.framer.app/",
    outputDir: "Repos/test-site-html",
    interactions: {
      faq: { rowSelector: ".faq-item", questionSelector: ".question", answerClass: ".answer-body" },
      menu: { triggerSelector: ".menu-trigger", navSelector: 'nav[data-framer-name="Phone"]' },
    },
  };
  const outputDir = join(cwd, config.outputDir);
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, "framer.config.json"), JSON.stringify(config));
  writeFileSync(join(outputDir, "index.html"), '<div class="faq-item"><div class="question">Question?</div></div><nav data-framer-name="Phone"><div class="menu-trigger"></div></nav><form></form>');

  const result = await runCli(["interactions", "--config", `${config.outputDir}/framer.config.json`], cwd);

  assert.equal(result.status, 0, result.stderr);
  const output = readFileSync(join(outputDir, "index.html"), "utf8");
  assert.ok(output.includes('class="faq-item" data-faq-state="closed"'));
  assert.ok(output.includes('class="menu-trigger" role="button"'));
});

test("convert erzeugt aus einer URL eine vollständige statische Basis", async (t) => {
  const appear = {
    fade: {
      default: {
        initial: { opacity: 0, y: 20 },
        animate: { opacity: 1, y: 0, transition: { duration: 0.6, delay: 0.1, ease: [0.22, 1, 0.36, 1] } },
      },
    },
  };
  const html = `<!doctype html><html><head><title>Test</title><style>body{background:url(/bg.png)}</style><script id="__framer__appearAnimationsContent" type="application/json">${JSON.stringify(appear)}</script><script>window.framer=true</script></head><body><div id="main" data-framer-hydrate-v2="{&quot;routeId&quot;:&quot;root-123&quot;,&quot;localeId&quot;:&quot;default&quot;}"><h1 data-framer-appear-id="fade">Hello</h1><img src="/hero.png"><form action="https://framer.example/submit"><input name="website"><button type="submit">Send</button></form></div></body></html>`;
  const server = createServer((request, response) => {
    if (request.url === "/") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(html);
      return;
    }
    response.writeHead(200, { "content-type": "image/png" });
    response.end(Buffer.from("image"));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const cwd = mkdtempSync(join(tmpdir(), "framer-html-cli-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const result = await runCli(["convert", "--url", url, "--name", "test-site"], cwd);

  assert.equal(result.status, 0, result.stderr);
  const outputDir = join(cwd, "Repos/test-site-html");
  const config = JSON.parse(readFileSync(join(outputDir, "framer.config.json"), "utf8"));
  assert.equal(config.sourceUrl, url);
  assert.equal(config.unframer.rootNodeId, "root-123");
  assert.equal(config.scope, "root-only");
  assert.equal(config.form, "visual-only");
  const output = readFileSync(join(outputDir, "index.html"), "utf8");
  assert.ok(!output.includes("window.framer=true"));
  assert.ok(output.includes('src="assets/img/hero.png"'));
  assert.ok(output.includes('type="button"'));
  assert.ok(readFileSync(join(outputDir, "assets/css/motion.css"), "utf8").includes("@keyframes framer-appear-fade"));
});
