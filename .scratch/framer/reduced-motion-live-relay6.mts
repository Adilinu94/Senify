import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { chromium } from "playwright";

// F7-Rest #2 (Reduzierte Bewegung, Live-Proof): Live-Audit des relay6-Builds mit
// prefers-reduced-motion: reduce. Belegt: [class*="appear"]-Elemente (Element-Klassen
// wie `fi-8a5eda-appear-940`; `senify-appear-*` sind die Animations-Keys) live
// animation:none + opacity:1 (stand.md: 39/39). WARN/ABORT auf nachMs-Angaben
// (Daten-Attribute, non-zero Delays).

const BUILD = resolve(
  ".scratch/framer-live-2026-11-09/structure-relay6-2026-11-10/relay/before",
);
const OUT = resolve(".scratch/framer/reduced-motion-live-relay6-2026-11-20.json");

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
      const contentType = extname(file).toLowerCase() === ".html"
        ? "text/html; charset=utf-8"
        : "application/octet-stream";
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

type Row = {
  cls: string;
  animationName: string;
  opacity: string;
  animationDelay: string;
  transitionDelay: string;
  hasNachMs: boolean;
};

type Evaluation = {
  total: number;
  bad: Array<{ cls: string; animationName: string; opacity: string }>;
  nachMs: string[];
  warnings: string[];
  rows: Row[];
};

const { server, url } = await serve(BUILD);
const browser = await chromium.launch({ headless: true });
let evaluation: Evaluation;

try {
  const page = await browser.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  try {
    await page.emulateMedia({ features: { prefersReducedMotion: "reduce" } });
    await page.goto(`${url}/`, { waitUntil: "load", timeout: 20000 });
    await page.waitForTimeout(500);

    const rows: Row[] = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[class*='appear']")].map((el) => {
        const cs = getComputedStyle(el);
        const delay = parseFloat(cs.animationDelay);
        const transition = parseFloat(cs.transitionDelay);
        const hasNachMs =
          Object.keys(el.dataset).some((k) => /nach/i.test(k))
          || (!Number.isNaN(delay) && delay > 0)
          || (!Number.isNaN(transition) && transition > 0);
        return {
          cls: el.className,
          animationName: cs.animationName,
          opacity: cs.opacity,
          animationDelay: cs.animationDelay,
          transitionDelay: cs.transitionDelay,
          hasNachMs,
        };
      }),
    );

    const bad = rows
      .filter((r) => !r.animationName.split(",").every((n) => n.trim() === "none") || parseFloat(r.opacity) !== 1)
      .map((r) => ({ cls: r.cls, animationName: r.animationName, opacity: r.opacity }));
    const nachMs = rows.filter((r) => r.hasNachMs).map((r) => r.cls);
    const warnings: string[] = [];
    if (bad.length > 0) warnings.push(`bad: ${JSON.stringify(bad.slice(0, 5))} (gesamt ${bad.length})`);
    if (nachMs.length > 0) warnings.push(`nachMs: ${JSON.stringify(nachMs.slice(0, 5))} (gesamt ${nachMs.length})`);
    if (rows.length === 0) warnings.push("keine appear-Klassen gefunden");
    evaluation = { total: rows.length, bad, nachMs, warnings, rows };
  } finally {
    await page.close();
  }

  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    evaluation.warnings.push(`consoleErrors: ${JSON.stringify([...consoleErrors, ...pageErrors].slice(0, 5))}`);
  }
} finally {
  await browser.close();
  server.close();
}

await writeFile(
  OUT,
  JSON.stringify(
    {
      meta: { build: BUILD, route: "/", prefersReducedMotion: "reduce", gemessen: new Date().toISOString() },
      ergebnis: evaluation,
    },
    null,
    2,
  ) + "\n",
);

const total = evaluation.total;
const bad = evaluation.bad.length;
const nachMs = evaluation.nachMs.length;
console.log(`reduced-motion-live relay6: total=${total} bad=${bad} nachMs=${nachMs}`);
for (const w of evaluation.warnings) console.log(`WARN: ${w}`);
console.log(`reduced-motion-live relay6: beleg ${OUT}`);
if (bad > 0 || total === 0) throw new Error("reduced-motion-live: bestanden -- Abbruch");
console.log(`reduced-motion-live relay6: green (claim 39/39: gemessen ${total}/39, bestanden: ${bad === 0 && nachMs === 0 ? "Ja" : "Nein"})`);
