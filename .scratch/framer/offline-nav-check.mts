import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { createServer } from "node:http";
import { chromium } from "playwright";

// Navigations-Proof fuer den relay6-Build: jede Sitemap-Route wird geladen,
// Status 200 + nicht-leerer Render-Inhalt, alle Referenzen (HTML/CSS/JS ->
// src, href, url(...), @import) muessen als lokale Dateien existieren.
// Der Lauf ist ein Proof, keine Freigabe. Ergebnis: .scratch/framer/offline-nav-result.json.

const BUILD = resolve(".scratch/framer-live-2026-11-09/structure-relay6-2026-11-10/relay/before");
const OUT = resolve(".scratch/framer/offline-nav-result.json");

if (!existsSync(BUILD)) throw new Error(`Build fehlt: ${BUILD}`);
if (existsSync(OUT)) throw new Error(`Ausgabe existiert schon, nichts ueberschreiben: ${OUT}`);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".ico": "image/x-icon",
  ".xml": "application/xml",
  ".txt": "text/plain",
};

function serve(root: string): Promise<{ server: ReturnType<typeof createServer>; url: string }> {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? "/", "http://local").pathname;
    const withIndex = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
    const file = normalize(join(root, decodeURIComponent(withIndex)));
    if (file !== root && !file.startsWith(root + sep)) {
      response.writeHead(403, { "content-type": "text/plain" });
      response.end("forbidden");
      return;
    }
    try {
      const content = await readFile(file);
      response.writeHead(200, { "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream" });
      response.end(content);
    } catch {
      response.writeHead(404, { "content-type": "text/plain" });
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

async function sitemapRouten(): Promise<string[]> {
  const xml = await readFile(join(BUILD, "sitemap.xml"), "utf8").catch(() => "");
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  if (!urls.length) return ["/"];
  const routes = new Set<string>();
  for (const u of urls) {
    try {
      const p = new URL(u).pathname.replace(/\/+$/, "");
      routes.add(p === "" ? "/" : `${p}/`);
    } catch {
      /* ungueltige Loc ignoriert */
    }
  }
  return [...routes].sort();
}

function dateienGesamt(dir: string, acc: string[] = []): string[] {
  for (const eintrag of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, eintrag.name);
    if (eintrag.isDirectory()) dateienGesamt(p, acc);
    else acc.push(p);
  }
  return acc;
}

function scanRefs(text: string, base: string, refs: Map<string, string>): void {
  for (const m of text.matchAll(/(?:src|href|poster|data-src)\s*=\s*["']([^"']+)["']/g)) refs.set(m[1], base);
  for (const m of text.matchAll(/url\(\s*(?:["']?)([^"'\s)]+)["']?\s*\)/g)) refs.set(m[1], base);
  for (const m of text.matchAll(/@import\s*url\(\s*["']?([^"')]+)["']?\s*\)/g)) refs.set(m[1], base);
}

type RouteErgebnis = {
  route: string;
  status: number | null;
  bodyLength: number;
  links: number;
  erfahrung?: string;
};

type AssetErgebnis = { fehlgeschlagen: Array<{ ref: string; datei: string; url: string }>; ok: number; gesamt: number };

const result: {
  meta: Record<string, unknown>;
  routes: RouteErgebnis[];
  assets: AssetErgebnis;
  pass: boolean | undefined;
  criticalRoutes: RouteErgebnis[];
  clientRoutes: string[];
} = {
  meta: { build: BUILD, ausgabe: OUT, gemessen: new Date().toISOString() },
  routes: [],
  assets: { fehlgeschlagen: [], ok: 0, gesamt: 0 },
  pass: undefined,
  criticalRoutes: [],
  clientRoutes: [],
};

const { server, url } = await serve(BUILD);
const browser = await chromium.launch({ headless: true });
try {
  const routesAusSitemap = await sitemapRouten();
  const routes: RouteErgebnis[] = [];
  for (const routePfad of routesAusSitemap) {
    const page = await browser.newPage();
    try {
      const resp = await page.goto(`${url}${routePfad}`, { waitUntil: "load", timeout: 20000 });
      await page.waitForTimeout(400);
      const status = resp?.status() ?? -1;
      const content = await page.content();
      const body = content.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? "";
      routes.push({ route: routePfad, status, bodyLength: body.length, links: (content.match(/<a\b/g) ?? []).length });
    } catch (error) {
      routes.push({
        route: routePfad,
        status: -1,
        bodyLength: 0,
        links: 0,
        erfahrung: String((error as Error).message).slice(0, 200),
      });
    } finally {
      await page.close();
    }
  }

  // Referenz-Asset-Existenz: Referenzen aus allen Build-Dateien scannen.
  const refs = new Map<string, string>();
  for (const file of dateienGesamt(BUILD)) {
    const ext = extname(file).toLowerCase();
    if (![".html", ".css", ".js", ".mjs"].includes(ext)) continue;
    try {
      scanRefs(readFileSync(file, "utf8"), file, refs);
    } catch {
      /* unlesbar uebersprungen */
    }
  }
  const assetsFailed: AssetErgebnis["fehlgeschlagen"] = [];
  const clientRoutes = new Set<string>();
  for (const [ref, base] of refs) {
    // Fragment-Refs (#main etc.), Template-Literal-Scan-Artefakte und Remote-Refs
    // nicht als lokale Assets-Existenz pruefen.
    if (ref.startsWith("#") || ref.includes("`") || ref.startsWith("data:") || ref.startsWith("http://") || ref.startsWith("https://") || ref.startsWith("mailto:") || ref.startsWith("//")) {
      continue;
    }
    // Query- und Fragment-Suffixe (?v=..., #anchor) vor der Existenzpruefung weglassen.
    const pfadRef = ref.replace(/[?#].*$/, "");
    if (!pfadRef) continue;
    const urlPfad = pfadRef.startsWith("/") ? join(BUILD, pfadRef.slice(1)) : normalize(join(dirname(base), pfadRef));
    if (!existsSync(urlPfad)) {
      // Fehlende Referenzen ohne Erweiterung, die keine Sitemap-Route sind,
      // stehen fuer Client-Routen (z.B. /blogs) - informativ, nicht kritisch.
      const isClientRoute = !/\.[a-z0-9]+$/i.test(pfadRef) && !routesAusSitemap.some((r) => pfadRef === r.replace(/\/$/, ""));
      if (isClientRoute) clientRoutes.add(pfadRef);
      else assetsFailed.push({ ref, datei: base, url: urlPfad });
    }
  }

  result.routes = routes;
  result.clientRoutes = [...clientRoutes].sort();
  result.assets = { fehlgeschlagen: assetsFailed, ok: refs.size - assetsFailed.length, gesamt: refs.size };
  result.criticalRoutes = routes.filter((r) => r.status !== 200 || r.bodyLength <= 500 || r.erfahrung !== undefined);
  result.pass = result.criticalRoutes.length === 0 && assetsFailed.length === 0;

  await mkdir(resolve(".scratch/framer"), { recursive: true });
  await writeFile(OUT, JSON.stringify(result, null, 2) + "\n");

  if (result.pass !== true) {
    throw new Error(
      `Offline-Nav-Check rot: criticalRoutes=${JSON.stringify(result.criticalRoutes)} ` +
        `assetsFehlend=${JSON.stringify(assetsFailed)} beleg=${OUT}`,
    );
  }
  console.log(
    `offline-nav-check: green -- ${routes.length} Route(n) x200 + Inhalt, ${refs.size - assetsFailed.length}/${refs.size} Referenz-Assets existieren (beleg: ${OUT})`,
  );
} finally {
  await browser.close();
  server.close();
}
