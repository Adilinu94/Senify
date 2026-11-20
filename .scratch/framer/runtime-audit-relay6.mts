import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { auditFramerRuntime } from "../../packages/engine/src/runtime-audit.ts";

// Live-Audit des relay6-Builds: belegt, ob die Routen eine Framer-Runtime
// wirklich ausfuehren (verdict: confirmed/refuted/unknown) und inhaltliche
// Fokuspunkte der Network-Signale auf Framer-Domains. Der Lauf ist ein Proof:
// "confirmed" verhindert bestanden (F7-Rest kritische Routen).

const BUILD = resolve(".scratch/framer-live-2026-11-09/structure-relay6-2026-11-10/relay/before");
const OUT = resolve(".scratch/framer/runtime-audit-relay6-2026-11-19.json");

if (!existsSync(BUILD)) throw new Error(`Build fehlt: ${BUILD}`);
if (existsSync(OUT)) throw new Error(`Ausgabe existiert schon, nichts ueberschreiben: ${OUT}`);

function serve(root: string): Promise<{ server: ReturnType<typeof createServer>; url: string }> {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? "/", "http://local").pathname;
    const withIndex = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
    const file = normalize(join(root, decodeURIComponent(withIndex)));
    if (file !== root && !file.startsWith(root + sep)) {
      response.writeHead(403);
      response.end("forbidden");
      return;
    }
    try {
      const content = await readFile(file);
      const contentType = extname(file).toLowerCase() === ".html" ? "text/html; charset=utf-8" : "application/octet-stream";
      response.writeHead(200, { "content-type": contentType });
      response.end(content);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });
  return new Promise((complete) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("kein Port");
      complete({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

type Signal = { kind: string; strength: string; detail: string };
type RouteErgebnis = {
  route: string;
  verdict: string;
  signals: Signal[];
  openQuestions: string[];
  scriptCount: number;
  networkEntries: Array<{ url: string; resourceType?: string }>;
};

const { server, url } = await serve(BUILD);
const browser = await chromium.launch({ headless: true });
const routes: RouteErgebnis[] = [];
const consoleErrors: string[] = [];
const pageErrors: string[] = [];

try {
  for (const route of ["/", "/contact/"]) {
    const page = await browser.newPage();
    const netEntries: Array<{ url: string; resourceType?: string }> = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`${route}: ${msg.text()}`);
    });
    page.on("pageerror", (err) => pageErrors.push(`${route}: ${err.message}`));
    page.on("request", (req) => {
      const type = req.resourceType();
      if (["script", "fetch", "document", "iframe", "xhr"].includes(type)) {
        netEntries.push({ url: req.url(), resourceType: type });
      }
    });
    try {
      await page.goto(`${url}${route}`, { waitUntil: "load", timeout: 20000 });
      await page.waitForTimeout(500);
      const scripts = await page.evaluate(() => [...document.scripts].map((s) => ({ url: s.src ?? "", content: s.textContent ?? "" })));
      const html = await page.content();
      const audit = auditFramerRuntime({ html, scripts, network: netEntries });
      routes.push({ route, verdict: audit.verdict, signals: audit.signals, openQuestions: audit.openQuestions, scriptCount: scripts.length, networkEntries: netEntries });
    } catch (error) {
      routes.push({ route, verdict: "goto-error", signals: [], openQuestions: [String((error as Error).message).slice(0, 200)], scriptCount: 0, networkEntries: netEntries });
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

const confirmed = routes.filter((r) => r.verdict === "confirmed");
await writeFile(OUT, JSON.stringify({ meta: { build: BUILD, gemessen: new Date().toISOString() }, routes, consoleErrors, pageErrors }, null, 2) + "\n");
console.log(`runtime-audit relay6: verdicts = ${JSON.stringify(routes.map((r) => [r.route, r.verdict, `scripts=${r.scriptCount}`, `net=${r.networkEntries.length}`]))}`);
console.log(`runtime-audit relay6: beleg ${OUT}`);
if (confirmed.length > 0) throw new Error(`runtime-audit: kritisch belegt: ${JSON.stringify(confirmed.map((r) => r.route))}`);
console.log("runtime-audit relay6: green -- keine bestandene Framer-Runtime in den Routen");
