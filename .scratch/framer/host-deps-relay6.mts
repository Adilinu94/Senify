import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { chromium } from "playwright";

// F7-Rest-Rest (Own-Script-Item): Framer-Host-Abhaengigkeiten der Routen
// (Bilder/Schriften/CSS) live belegen. GRUEN = 0 externe Browser-Requests,
// 0 Failures, 0 nicht decodierte imgs nach Scroll-Algorithmus. DOM/CSS
// Referenzen (img/link/script/iframe/source src, url() in den Stylesheets,
// meta og/twitter) werden klassifiziert (local/external/data/hash).
// Beide page.evaluate-Funktionen: String-Basis (tsx-keepNames-Issue).

const BUILD = resolve(
  ".scratch/framer-live-2026-11-09/structure-relay6-2026-11-10/relay/before",
);
const OUT = resolve(".scratch/framer/host-deps-relay6-2026-11-20.json");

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
      const lower = extname(file).toLowerCase();
      const contentType = lower === ".html"
        ? "text/html; charset=utf-8"
        : { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon", ".avif": "image/avif" }[lower] ?? "application/octet-stream";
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

type Ref = { kind: string; rel: string | null; url: string };
type RouteResult = {
  route: string;
  domExternal: Ref[];
  domLocal: string[];
  externalRequests: { url: string; resourceType: string }[];
  failedRequests: { url: string; resourceType: string }[];
  nonOkResponses: { url: string; status: number }[];
  imgsNotDecoded: Array<{ src: string; w: number; h: number; srcset: boolean }>;
};

const ROUTES = ["/", "/contact/"];

// DOM-Messung (String-Form): img/link/script/iframe/source src/href, meta og/twitter
// content, url() in allen Stylesheets und style-Attributen. loca/extern/data/hash.
const domEvalJs = `
((origin) => {
  const external = [];
  const local = [];
  const classify = (value, kind, rel) => {
    if (value === null || value === undefined || value === "") return;
    if (value.startsWith("data:")) { local.push(value); return; }
    if (value.startsWith("#")) return;
    if (value.startsWith("//") || value.startsWith("http://") || value.startsWith("https://")) {
      external.push({ kind, rel: rel || null, url: value });
      return;
    }
    local.push(origin + (value.startsWith("/") ? value : "/" + value));
  };
  for (const el of document.querySelectorAll("img[src],link[href],script[src],iframe[src],source[src]")) {
    classify(el.getAttribute("src") ?? el.getAttribute("href"), el.tagName, el.getAttribute("rel"));
  }
  for (const el of document.querySelectorAll("img[srcset]")) {
    for (const cand of el.getAttribute("srcset").split(",")) classify(cand.trim().split(/\\s+/)[0], "img", undefined);
  }
  for (const el of document.querySelectorAll("meta[property],meta[name]")) {
    const name = el.getAttribute("property") || el.getAttribute("name") || "";
    const c = el.getAttribute("content");
    classify(c, "META:" + name, el.getAttribute("rel"));
  }
  const URL_RE = /url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g;
  for (const sheet of [...document.styleSheets]) {
    const texts = [];
    try { for (const rule of [...sheet.cssRules]) texts.push(rule.cssText); }
    catch { continue; }
    for (const text of texts) {
      for (const m of text.matchAll(URL_RE)) classify(m[2], "css", null);
      const imp = text.match(/@import\\s+url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/);
      if (imp) classify(imp[2], "css", null);
    }
  }
  for (const style of document.querySelectorAll("style")) {
    for (const m of style.textContent?.matchAll(URL_RE) ?? []) classify(m[2], "style", null);
  }
  for (const el of document.querySelectorAll("[style]")) {
    for (const m of el.getAttribute("style")?.matchAll(URL_RE) ?? []) classify(m[2], "style", null);
  }
  return { domExternal: external, domLocal: local };
})
`;

// Img-Decodierungs-Messung (nach Scroll): filter() im Browser (String-Form).
// Img-Decodierungs-Messung: alle Images in sicht klicken + wieder messen.
// Playwright evaluate unterstuetzt async-Funktionen (String-Form).
const imgsEvalJs = `
(async () => {
  const imgs = [...document.querySelectorAll("img")].filter((i) => i.src && !i.src.startsWith("data:"));
  const notDecoded = [];
  for (const el of imgs.slice(0, 80)) {
    if (el.naturalWidth === 0) notDecoded.push({ el });
  }
  for (const { el } of notDecoded.slice(0, 30)) {
    try { el.scrollIntoViewIfNeeded(true); } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  const result = notDecoded.slice(0, 30).filter(({ el }) => el.naturalWidth === 0).map(({ el }) => ({ src: el.src, w: el.naturalWidth, h: el.naturalHeight }));
  return result;
})()
`;

const scrollProbeEvalJs = `(() => ({ scrollY: window.scrollY, docHeight: document.documentElement.scrollHeight, innerHeight: window.innerHeight, imgs: document.querySelectorAll("img").length }))()`;

const { server, url } = await serve(BUILD);
const browser = await chromium.launch({ headless: true });
const routes: RouteResult[] = [];
const consoleErrors: string[] = [];

try {
  for (const route of ROUTES) {
    const page = await browser.newPage();
    page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(`${route}: ${msg.text()}`); });
    const externalRequests: { url: string; resourceType: string }[] = [];
    const failedRequests: { url: string; resourceType: string }[] = [];
    const nonOkResponses: { url: string; status: number }[] = [];
    page.on("request", (req) => {
      const target = req.url();
      if (!target.startsWith(url + "/")) externalRequests.push({ url: target, resourceType: req.resourceType() });
    });
    page.on("requestfailed", (req) => failedRequests.push({ url: req.url(), resourceType: req.resourceType() }));
    page.on("response", (res) => { const s = res.status(); if (s >= 400) nonOkResponses.push({ url: res.url(), status: s }); });

    await page.goto(`${url}${route}`, { waitUntil: "load", timeout: 20000 });
    await page.waitForTimeout(600);
    const { domExternal, domLocal } = await page.evaluate(`${domEvalJs}(${JSON.stringify(url)})`) as { domExternal: Ref[]; domLocal: string[] };

    // Bis zum Seitenende scrollen wie ein Nutzer: mehrere Rad-Schritte + scrollTo unten
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 2500);
      await page.waitForTimeout(350);
    }
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(700);
    const probe = await page.evaluate(scrollProbeEvalJs) as { scrollY: number; docHeight: number; innerHeight: number; imgs: number };

    const imgsNotDecoded = await page.evaluate(imgsEvalJs) as Array<{ src: string; w: number; h: number }>;

    routes.push({ route, domExternal, domLocal, externalRequests, failedRequests, nonOkResponses, imgsNotDecoded });
    console.log(`  probe ${route}: scrollY=${probe.scrollY} docHeight=${probe.docHeight} innerHeight=${probe.innerHeight} imgsInDom=${probe.imgs} imgsNotDecoded=${imgsNotDecoded.length}`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

await writeFile(OUT, JSON.stringify({ meta: { build: BUILD, routes: ROUTES, gemessen: new Date().toISOString() }, routes, consoleErrors }, null, 2) + "\n");

const external = routes.flatMap((r) => r.externalRequests);
const domExternal = routes.flatMap((r) => r.domExternal);
const imgsNotDecoded = routes.flatMap((r) => r.imgsNotDecoded);
const failures = routes.flatMap((r) => r.failedRequests);
const nonOk = routes.flatMap((r) => r.nonOkResponses);
const green = external.length === 0 && imgsNotDecoded.length === 0 && failures.length === 0 && nonOk.length === 0;

console.log(`host-deps relay6: routes=${ROUTES.join(",")} externalRequests=${external.length} domExternal(SEO/OG)=${domExternal.length} nonOkResponses=${nonOk.length} failed=${failures.length} imgsNotDecoded(afterScroll)=${imgsNotDecoded.length}`);
for (const r of external.slice(0, 10)) console.log(`  EXT [${r.resourceType}] ${r.url}`);
for (const r of domExternal.slice(0, 10)) console.log(`  DOM-EXT [${r.kind}${r.rel ? "/" + r.rel : ""}] ${r.url}`);
for (const r of imgsNotDecoded.slice(0, 10)) console.log(`  IMG ${r.src.slice(0, 110)} w=${r.w} h=${r.h} complete=${r.w > 0 || r.h > 0 ? "yes" : "no"}`);
for (const r of nonOk.slice(0, 10)) console.log(`  NON-OK ${r.status} ${r.url}`);
for (const r of failures.slice(0, 10)) console.log(`  FAIL ${r.url}`);
for (const m of consoleErrors.slice(0, 5)) console.log(`  CONSOLE ${m}`);
console.log(`host-deps relay6: beleg ${OUT}`);
if (!green) throw new Error("host-deps: bestanden -- Abbruch");
console.log("host-deps relay6: green (0 externe Browser-Requests, 0 Failures, 0 nicht decodierte imgs)");
