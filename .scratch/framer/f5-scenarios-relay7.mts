import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { chromium } from "playwright";

// F5-Rest (Editor-Browser): Browser-Szenarien auf dem relay7-Build:
// echtes Scrollen (beide Richtungen, erneutes Auslösen), internes Navigieren
// wo vorhanden, Textlink-Hover (Live-Hover-Sample, fahrplan L130).
//GREEN-Kriterien: Scroll akzeptiert beide Richtungen, Hover ändert Farbe/Text-Decoration.

const BUILD = resolve(".scratch/framer-live-2026-11-09/structure-relay7-2026-11-11/relay/before");
const OUT = resolve(".scratch/framer/f5-scenarios-relay7-2026-11-20.json");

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

type State = { scrollY: number; linkCount: number; textlinkColor?: string; textlinkDecoration?: string };

const { server, url } = await serve(BUILD);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const consoleErrors: string[] = [];
const pageErrors: string[] = [];
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
page.on("pageerror", (err) => pageErrors.push(err.message));

const snapshot = async (): Promise<State> => ({
  scrollY: await page.evaluate(() => window.scrollY),
  linkCount: await page.evaluate(() => document.querySelectorAll("a[href]").length),
  ...(await page.evaluate(() => {
    const link = document.querySelector<HTMLAnchorElement>("a[href]");
    if (!link) return {};
    const cs = getComputedStyle(link);
    return { textlinkColor: cs.color, textlinkDecoration: cs.textDecorationLine };
  })),
});

const scenarioScroll = async (): Promise<{ start: State; mid: State; bottom: State; back: State; errors: string[] }> => {
  const errors: string[] = [];
  const start = await snapshot();
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(400);
  const mid = await snapshot();
  await page.mouse.wheel(0, 5000);
  await page.waitForTimeout(400);
  const bottom = await snapshot();
  await page.mouse.wheel(0, -9000);
  await page.waitForTimeout(400);
  const back = await snapshot();
  const scrolled = bottom.scrollY > mid.scrollY + 50;
  const backUp = bottom.scrollY > start.scrollY + 50 && back.scrollY < bottom.scrollY - 50;
  if (!scrolled) errors.push("scroll-down nicht belegt (scrollY nicht weit genug)");
  if (!backUp) errors.push("scroll-back nicht belegt (scrollY nicht wieder kleiner)");
  return { start, mid, bottom, back, errors };
};

const linkState = async (i: number): Promise<Record<string, string>> =>
  page.evaluate((idx) => {
    const a = document.querySelectorAll("a[href]")[idx];
    if (!a) return {};
    const cs = getComputedStyle(a);
    return {
      color: cs.color,
      textDecorationLine: cs.textDecorationLine,
      textDecorationColor: cs.textDecorationColor,
      textUnderlineOffset: cs.textUnderlineOffset,
      fontWeight: cs.fontWeight,
      fontStyle: cs.fontStyle,
      transform: cs.transform,
      backgroundColor: cs.backgroundColor,
    };
  }, i);

const hoverCssRules = async (): Promise<number> =>
  page.evaluate(() => {
    const rules = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r.cssText.includes(":hover"));
    return rules.length;
  });

const scenarioTextlinkHover = async (): Promise<{ hover: Record<string, unknown>; errors: string[] }> => {
  const errors: string[] = [];
  const links = page.locator("a[href]");
  const count = await links.count();
  const rules = await hoverCssRules();
  if (count === 0) return { hover: { links: count, hoverCssRules: rules }, errors: ["keine Textlinks im Build"] };
  const checked: Array<{ index: number; href: string | null; changed: Record<string, string> }> = [];
  let anyChanged = false;
  for (let i = 0; i < Math.min(count, 40); i++) {
    const before = await linkState(i);
    await links.nth(i).hover().catch(() => undefined);
    await page.waitForTimeout(120);
    const after = await linkState(i);
    const changed = Object.fromEntries(Object.entries(after).filter(([k, v]) => v !== before[k]));
    checked.push({ index: i, href: before.href ?? "", changed });
    if (Object.keys(changed).length > 0) { anyChanged = true; break; }
  }
  if (!anyChanged) errors.push("textlink-hover: kein Link (40) zeigt visuelle Änderung (Farbe/Decoration/Gewicht/Transform) — Build hat keine :hover-Regeln");
  return { hover: { links: count, hoverCssRules: rules, checked }, errors };
};

const scenarioNavigation = async (): Promise<{ links: number; errors: string[] }> => {
  const internal = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((a) => a.getAttribute("href") && !a.getAttribute("href")!.startsWith("http")).length,
  );
  return { links: internal, errors: internal === 0 ? ["navigation: keine internen Links im Build — Scenario inaktiv"] : [] };
};

let result: Record<string, unknown>;
let scroll: Awaited<ReturnType<typeof scenarioScroll>> | null = null;
let textlink: Awaited<ReturnType<typeof scenarioTextlinkHover>> | null = null;
let navigation: Awaited<ReturnType<typeof scenarioNavigation>> | null = null;
try {
  await page.goto(`${url}/`, { waitUntil: "load", timeout: 20000 });
  await page.waitForTimeout(500);
  scroll = await scenarioScroll();
  textlink = await scenarioTextlinkHover();
  navigation = await scenarioNavigation();
} catch (error) {
  result = { meta: { build: BUILD, route: "/", gemessen: new Date().toISOString() }, error: String((error as Error).message) };
  await writeFile(OUT, JSON.stringify(result, null, 2) + "\n");
  throw error;
}
const errors = [
  ...(scroll?.errors ?? []),
  ...(textlink?.errors ?? []),
  ...(navigation?.errors ?? []),
  ...consoleErrors.slice(0, 5),
  ...pageErrors.slice(0, 5),
];
result = {
  meta: { build: BUILD, route: "/", gemessen: new Date().toISOString() },
  scenarios: { scroll, textlinkHover: textlink, navigation },
  errors,
};
await writeFile(OUT, JSON.stringify(result, null, 2) + "\n");
console.log(`f5-scenarios relay7: scroll=${scroll!.errors.length === 0 ? "ok" : "FAIL"} hover=${textlink!.errors.length === 0 ? "ok" : "FAIL"} navLinks=${navigation!.links}${errors.length ? ` WARN: ${errors.join("; ").slice(0, 300)}` : ""}`);
if (errors.length > 0) throw new Error(`f5-scenarios: Warnungen/Fehler: ${errors.join("; ").slice(0, 300)}`);
console.log("f5-scenarios relay7: green");

await page.close();
await browser.close();
server.close();
