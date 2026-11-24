import assert from "node:assert/strict";
/* global Response, Buffer */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { load } from "cheerio";
import { collectAssetUrls } from "../assets.mjs";
import { captureSource } from "../capture.mjs";
import { buildStaticReplica } from "../build.mjs";
import { captureUnframer } from "../unframer.mjs";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "framer-html-extract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("collectAssetUrls ignoriert Elemente ohne srcset", () => {
  const urls = collectAssetUrls('<img src="https://cdn.example/hero.png"><input name="name">', "https://example.framer.app/");
  assert.deepEqual(urls, ["https://cdn.example/hero.png"]);
});

test("captureSource gibt SSR-HTML und finale URL zurück", async () => {
  const result = await captureSource({
    url: "https://example.framer.app/",
    fetchImpl: async () => new Response("<html><body>ok</body></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
  });

  assert.equal(result.html, "<html><body>ok</body></html>");
  assert.equal(result.finalUrl, "https://example.framer.app/");
});

test("buildStaticReplica lokalisiert Assets und entfernt Framer-Runtime", async (t) => {
  const dir = tempDir(t);
  const html = `<!doctype html><html><head><link rel="icon" href="https://cdn.example/favicon.ico"><link rel="stylesheet" href="https://cdn.example/site.css"><style>@font-face{font-family:Inter;src:url(/fonts/inter.woff2)}</style><script>window.framer=true</script></head><body><div id="main"><img src="https://cdn.example/img/hero.png" srcset="https://cdn.example/img/hero.png 1x, https://cdn.example/img/hero@2x.png 2x"><form action="https://framer.example/submit" method="post"><input name="name"><input name="website"><button type="submit">Send</button></form><div id="__framer-badge-container">badge</div></div></body></html>`;
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url.endsWith("inter.woff2")) return new Response(Buffer.from("font"), { status: 200 });
    if (url.endsWith("site.css")) return new Response("body{background:url(/img/bg.png)}", { status: 200 });
    return new Response(Buffer.from("image"), { status: 200 });
  };

  const report = await buildStaticReplica({
    html,
    sourceUrl: "https://example.framer.app/",
    outputDir: dir,
    fetchImpl,
  });

  const output = readFileSync(join(dir, "index.html"), "utf8");
  const css = readFileSync(join(dir, "assets/css/styles.css"), "utf8");
  const $ = load(output);
  assert.ok(!output.includes("window.framer=true"));
  assert.equal($("script[src='assets/js/main.js']").length, 1);
  assert.equal($("img").attr("src"), "assets/img/hero.png");
  assert.ok(output.includes("assets/img/hero@2x.png 2x"));
  assert.ok(output.includes('href="assets/css/styles.css"'));
  assert.ok(css.includes("url(../fonts/inter.woff2)"));
  assert.equal($("link[rel='icon']").attr("href"), "assets/img/favicon.ico");
  assert.equal($("link[rel='stylesheet']").attr("href"), "assets/css/external-0.css");
  assert.ok(readFileSync(join(dir, "assets/css/external-0.css"), "utf8").includes("url(../img/bg.png)"));
  assert.ok(existsSync(join(dir, "assets/img/bg.png")));
  assert.ok(existsSync(join(dir, "assets/img/hero.png")));
  assert.ok(existsSync(join(dir, "assets/img/favicon.ico")));
  assert.ok(existsSync(join(dir, "assets/fonts/inter.woff2")));
  assert.ok(!output.includes('action="https://framer.example/submit"'));
  assert.ok(output.includes('type="button"'));
  assert.ok(!output.includes('name="website"'));
  assert.ok(output.includes('id="__framer-badge-container"'));
  assert.equal(report.scriptsRemoved, 1);
  assert.equal(report.honeypotFieldsRemoved, 1);
  assert.deepEqual(report.remainingExternalUrls, []);
});

test("captureUnframer speichert Projektstruktur ohne Zugangslink", async (t) => {
  const dir = tempDir(t);
  const project = `<Project><Pages><Page nodeId="root" path="/"/></Pages><Components><Component nodeId="button" name="Button"/></Components></Project>`;
  const client = {
    async connect() {},
    async close() {},
    async callTool({ name, arguments: args }) {
      const text = name === "getProjectWebsiteUrl"
        ? JSON.stringify({ production: { url: "https://example.framer.app" } })
        : name === "getProjectXml"
          ? project
          : name === "getNodeXml"
            ? `<Node nodeId="${args.nodeId}"/>`
            : "";
      return { content: [{ type: "text", text }] };
    },
  };

  const result = await captureUnframer({
    secretUrl: "https://mcp.unframer.co/mcp?id=dummy&secret=hidden",
    sourceUrl: "https://example.framer.app/",
    rootNodeId: "root",
    outputDir: dir,
    factory: () => client,
  });

  assert.equal(result.rootNodeId, "root");
  assert.equal(result.components, 1);
  const saved = readFileSync(join(dir, "unframer.json"), "utf8");
  assert.ok(saved.includes('"nodeId": "root"'));
  assert.ok(saved.includes('"name": "Button"'));
  assert.ok(!saved.includes("secret=hidden"));
  assert.ok(!saved.includes("dummy"));
});
