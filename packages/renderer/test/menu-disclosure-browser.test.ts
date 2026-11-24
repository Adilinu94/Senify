import { listenReachable } from "@senify/core/net";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultTheme, emitCss, resolveTheme } from "@senify/tokens";
import { chromium } from "playwright";
import { bakeSite } from "@senify/renderer";
import type { NodeTree } from "@senify/section-sdk";

const BROWSER_REQUIRED = process.env["SENIFY_REQUIRE_BROWSER"] === "1";
const browserAvailable = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();
const describeBrowser = browserAvailable || BROWSER_REQUIRED ? describe : describe.skip;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
};

function serve(root: string): Promise<{ server: Server; origin: string }> {
  return new Promise((resolveServer) => {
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
    listenReachable(server, 0, "127.0.0.1").then(() => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolveServer({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

function tree(): NodeTree {
  return {
    rootNodeId: "root",
    nodes: {
      root: { id: "root", type: "page", props: {}, children: ["menu"] },
      menu: {
        id: "menu",
        type: "menu-disclosure",
        props: {
          trigger: "Menü",
          items: [
            { label: "Home", href: "/", target: "_blank" },
            { label: "Über uns", href: "/ueber" },
          ],
        },
      },
    },
  };
}

describeBrowser("menu disclosure (browser)", () => {
  it("opens on click and navigates through its native links", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "senify-menu-disclosure-"));
    const resolved = resolveTheme(defaultTheme());
    let server: Server | undefined;
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      const baked = await bakeSite(
        {
          siteName: "Menü",
          baseUrl: "https://beispiel.de",
          pages: [
            { id: "start", path: "/", title: "Start", tree: tree() },
            {
              id: "about",
              path: "/ueber",
              title: "Über uns",
              tree: {
                rootNodeId: "root",
                nodes: {
                  root: { id: "root", type: "page", props: {}, children: ["heading"] },
                  heading: { id: "heading", type: "heading", props: { level: "h1", text: "Über uns" } },
                },
              },
            },
          ],
          themeCss: emitCss(resolved),
          motionTokens: { ease: resolved.motion.ease, baseDurationMs: 300, baseStaggerMs: 80 },
          profile: "standard",
        },
        { outDir: join(workDir, "dist") },
      );
      const served = await serve(baked.outDir);
      server = served.server;
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage();
      await page.goto(`${served.origin}/`, { waitUntil: "load" });

      const details = page.locator('details[data-node-id="menu"]');
      const home = details.locator(".w-menu-disclosure__item-link").filter({ hasText: "Home" });
      const about = details.locator(".w-menu-disclosure__item-link").filter({ hasText: "Über uns" });
      expect(await details.getAttribute("open")).toBeNull();
      expect(await home.isVisible()).toBe(false);
      expect(await home.getAttribute("href")).toBe("/");
      expect(await home.getAttribute("target")).toBe("_blank");

      await details.locator("summary").click();
      await page.waitForFunction("document.querySelector('details')?.open === true");
      expect(await details.getAttribute("open")).not.toBeNull();
      expect(await home.isVisible()).toBe(true);
      await Promise.all([page.waitForURL("**/ueber/"), about.click()]);
      expect(await page.getByRole("heading", { name: "Über uns" }).isVisible()).toBe(true);
    } finally {
      await browser?.close();
      if (server) await new Promise<void>((done) => server?.close(() => done()));
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 180000);
});
