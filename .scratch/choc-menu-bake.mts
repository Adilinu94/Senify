import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { chromium } from "playwright";
import { runImport } from "../packages/framer-import/src/import.ts";
import { bakeSite } from "../packages/renderer/src/index.ts";
import { defaultTheme, emitCss, resolveTheme } from "../packages/tokens/src/index.ts";
import type { NodeTree } from "../packages/section-sdk/src/index.ts";

const SOURCE = "https://chocolate-attributes-385353.framer.app/";
const OUT = resolve(".scratch/choc-menu-bake.json");
const CACHE = resolve(".scratch/choc-menu-node.json");
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };

function serve(root: string): Promise<{ server: ReturnType<typeof createServer>; origin: string }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    let file = normalize(join(root, url.pathname));
    if (!file.startsWith(root)) file = root;
    if (!url.pathname.endsWith("/") && existsSync(file) && statSync(file).isDirectory()) {
      response.statusCode = 301;
      response.setHeader("location", `${url.pathname}/`);
      response.end();
      return;
    }
    if (url.pathname.endsWith("/")) file = join(file, "index.html");
    if (!existsSync(file)) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("content-type", MIME[extname(file)] ?? "application/octet-stream");
    response.end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("kein Port");
    done({ server, origin: `http://127.0.0.1:${address.port}` });
  }));
}

let menu: { id: string; props: Record<string, unknown> } | undefined;
if (process.env["SENIFY_MENU_CACHE"] === "1" && existsSync(CACHE)) {
  menu = JSON.parse(readFileSync(CACHE, "utf8")) as { id: string; props: Record<string, unknown> };
} else {
  const run = await runImport({ source: { kind: "url", url: SOURCE }, mode: "fidelity", capture: "browser" });
  const measured = Object.values(run.mapped.document.nodes).find((node) => node.primitive === "menu-disclosure");
  if (measured !== undefined) {
    menu = { id: measured.id, props: measured.props };
    writeFileSync(CACHE, JSON.stringify(menu, null, 2));
  }
}
if (menu === undefined) throw new Error("Chocolate-Menü wurde nicht als Disclosure gemessen.");
const tree: NodeTree = {
  rootNodeId: "root",
  nodes: {
    root: { id: "root", type: "page", props: {}, children: [menu.id] },
    [menu.id]: { id: menu.id, type: "menu-disclosure", props: menu.props },
  },
};
const workDir = mkdtempSync(join(tmpdir(), "senify-choc-menu-"));
const resolved = resolveTheme(defaultTheme());
let server: ReturnType<typeof createServer> | undefined;
const browser = await chromium.launch({ headless: true });
try {
  const baked = await bakeSite({
    siteName: "Chocolate Menü",
    baseUrl: SOURCE,
    pages: [{ id: "start", path: "/", title: "Start", tree }],
    themeCss: emitCss(resolved),
    motionTokens: { ease: resolved.motion.ease, baseDurationMs: 300, baseStaggerMs: 80 },
    profile: "standard",
  }, { outDir: join(workDir, "dist") });
  const served = await serve(baked.outDir);
  server = served.server;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${served.origin}/`, { waitUntil: "load" });
  const details = page.locator("details");
  const home = details.locator(".w-menu-disclosure__item-link").filter({ hasText: "Home" });
  const closed = await details.getAttribute("open") === null;
  const hidden = await home.isVisible() === false;
  await details.locator("summary").click();
  await page.waitForFunction("document.querySelector('details')?.open === true");
  const opened = await details.getAttribute("open") !== null;
  const visible = await home.isVisible();
  const href = await home.getAttribute("href");
  const result = { source: SOURCE, menu: { id: menu.id, props: menu.props }, closed, hidden, opened, visible, href, errors };
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ closed, hidden, opened, visible, href, errors }, null, 2));
  if (!closed || !hidden || !opened || !visible || href !== "/" || errors.length > 0) throw new Error("Chocolate-Menü-Gate rot");
} finally {
  await browser.close();
  if (server) await new Promise<void>((done) => server?.close(() => done()));
  rmSync(workDir, { recursive: true, force: true });
}
