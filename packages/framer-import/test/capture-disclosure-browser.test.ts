import { listenReachable } from "@senify/core/net";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { runImport } from "@senify/framer-import";

const playwright = await import("playwright").catch(() => undefined);
const browserAvailable = (() => {
  if (playwright === undefined) return false;
  try {
    return existsSync(playwright.chromium.executablePath());
  } catch {
    return false;
  }
})();

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Klick-Menü</title></head>
<body><div id="main" data-framer-hydrate-v2>
  <nav data-framer-name="Phone">
    <a class="trigger" data-framer-name="Closed" href="#" aria-expanded="false">Menü</a>
    <div class="panel" data-framer-name="Nav Menu" hidden>
      <a href="/home">Home</a>
      <a href="/about">Über uns</a>
      <a href="/contact">Kontakt</a>
    </div>
  </nav>
</div>
<script>
  const trigger = document.querySelector('.trigger');
  const panel = document.querySelector('.panel');
  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  });
</script></body></html>`;

function startServer(): Promise<{ server: import("node:http").Server; origin: string }> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
  });
  return new Promise((done) => {
    listenReachable(server, 0, "127.0.0.1").then(() => {
      const address = server.address();
      done({ server, origin: `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}` });
    });
  });
}

describe.skipIf(!browserAvailable)("Klick-Menü im Browser-Capture", () => {
  it("misst Trigger und Panel und baut daraus ein natives Disclosure", async () => {
    const { server, origin } = await startServer();
    try {
      const run = await runImport({ source: { kind: "url", url: `${origin}/` }, mode: "fidelity", capture: "browser" });
      const menus = Object.values(run.mapped.document.nodes).filter((node) => node.primitive === "menu-disclosure");
      expect(menus).toHaveLength(1);
      expect(menus[0]?.props["trigger"]).toBe("Menü");
      expect(menus[0]?.props["items"]).toEqual([
        { label: "Home", href: "/home", target: null },
        { label: "Über uns", href: "/about", target: null },
        { label: "Kontakt", href: "/contact", target: null },
      ]);
      expect(run.report.findings.some((finding) => finding.kind === "disclosure-mapped")).toBe(true);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }, 180000);
});
