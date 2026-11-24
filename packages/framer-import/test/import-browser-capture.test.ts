import { listenReachable } from "@senify/core/net";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { runImport } from "@senify/framer-import";

// `runImport({ capture: "browser" })`: die Quelle wird in Chromium geladen,
// statt ihr Server-HTML zu lesen. Das ist der einzige Weg, Inhalt zu bekommen,
// den erst ein Skript baut - an der veröffentlichten Earn-Seite gemessen (fünf
// leere `display:contents`-Platzhalter, die eine Framer-Code-Komponente im
// Browser füllt, `viewBox="0 0 256 256"` im SSR 0-mal, im DOM 5-mal).
//
// Der Test misst den Unterschied an einer Seite, die genau das tut, und prüft
// beide Wege: statisch fehlen die Grafiken, im Browser sind sie da. Dazu die
// beiden Wächter der Standard-Entscheidung (ADR-0027): ohne Angabe ist der
// Browser der Standard, und ein fehlender Browser fällt auf das SSR-HTML
// zurück - mit Fund und Schritt im Bericht. Ausdrückliches `browser` bleibt
// strikt und wirft.

const playwright = await import("playwright").catch(() => undefined);
const browserAvailable = (() => {
  if (playwright === undefined) return false;
  try {
    return existsSync(playwright.chromium.executablePath());
  } catch {
    return false;
  }
})();

// Die Sterne entstehen erst im Browser - genau die Form, die im SSR fehlt.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>JS-Inhalt</title></head>
<body><div id="main" data-framer-hydrate-v2>
  <div data-framer-name="Bewertung">
    <div class="slot" data-slot="1" style="display:contents"></div>
    <div class="slot" data-slot="2" style="display:contents"></div>
    <div class="slot" data-slot="3" style="display:contents"></div>
  </div>
  <p>Fester Text</p>
</div>
<script>
  for (const slot of document.querySelectorAll('.slot')) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 256 256');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M128 0 L158 90 L256 90 Z');
    svg.appendChild(path);
    slot.appendChild(svg);
  }
</script></body></html>`;

const SELECT_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Select-Zustand</title></head>
<body><div id="main" data-framer-hydrate-v2>
  <select name="Country"><option value="us">United States</option><option value="de">Germany</option></select>
  <select name="Team"><option value="1-10">1–10</option><option value="11-50">11–50</option></select>
</div>
<script>
  const country = document.querySelector('select[name="Country"]');
  const team = document.querySelector('select[name="Team"]');
  country.value = 'us';
  team.value = '1-10';
  document.querySelector('#main').insertBefore(team, country);
</script></body></html>`;

function startServer(page = PAGE): Promise<{ server: import("node:http").Server; origin: string }> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  return new Promise((done) => {
    listenReachable(server, 0, "127.0.0.1").then(() => {
      const address = server.address();
      done({ server, origin: `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}` });
    });
  });
}

const iconCount = (document: { nodes: Record<string, { primitive: string }> }): number =>
  Object.values(document.nodes).filter((node) => node.primitive === "icon").length;

const selectedByName = (document: { nodes: Record<string, { primitive: string; props: Record<string, unknown> }> }): Record<string, string> =>
  Object.fromEntries(
    Object.values(document.nodes)
      .filter((node) => node.primitive === "select")
      .map((node) => [String(node.props["name"] ?? ""), String(node.props["selected"] ?? "")]),
  );

describe.skipIf(!browserAvailable)("runImport mit Browser-Capture", () => {
  it("nimmt Inhalt mit, den erst ein Skript baut", async () => {
    const { server, origin } = await startServer();
    try {
      const statisch = await runImport({ source: { kind: "url", url: `${origin}/` }, mode: "fidelity", capture: "static" });
      const browser = await runImport({ source: { kind: "url", url: `${origin}/` }, mode: "fidelity", capture: "browser" });

      // Der statische Weg sieht die Platzhalter, aber nicht die Sterne.
      expect(iconCount(statisch.mapped.document)).toBe(0);
      // Der Browser-Weg sieht sie.
      expect(iconCount(browser.mapped.document)).toBe(3);
      // Und sagt, woher er kommt.
      expect(browser.document.source.kind).toBe("browser");
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }, 180_000);

  it("ordnet Laufzeit-Auswahl trotz geänderter DOM-Reihenfolge dem richtigen Select zu", async () => {
    const { server, origin } = await startServer(SELECT_PAGE);
    try {
      const browser = await runImport({ source: { kind: "url", url: `${origin}/` }, mode: "fidelity", capture: "browser" });
      expect(browser.document.source.kind).toBe("browser");
      expect(selectedByName(browser.mapped.document)).toEqual({ Country: "us", Team: "1-10" });
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }, 180_000);

  it("liest ohne Angabe im Browser, statisch nur auf Wunsch", async () => {
    const { server, origin } = await startServer();
    try {
      const standard = await runImport({ source: { kind: "url", url: `${origin}/` }, mode: "fidelity" });
      const statisch = await runImport({ source: { kind: "url", url: `${origin}/` }, mode: "fidelity", capture: "static" });
      // Ohne Angabe läuft der Browser-Weg: dieselben Grafiken wie im ersten
      // Fall, und der Bericht nennt den Lesepfad (ADR-0027).
      expect(standard.document.source.kind).toBe("browser");
      expect(standard.report.capture?.path).toBe("browser");
      expect(iconCount(standard.mapped.document)).toBe(3);
      // `static` bleibt der ausdrücklich gewählte Weg: SSR-HTML, keine Grafiken.
      expect(statisch.document.source.kind).toBe("html");
      expect(statisch.report.capture?.path).toBe("static");
      expect(iconCount(statisch.mapped.document)).toBe(0);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }, 180_000);
});

// Der Rückfall (ADR-0027): der Standard ist der Browser, aber ein fehlender
// Browser darf keinen Import verhindern. Der Fotograf ist injizierbar, also
// misst der Test den Zweig ohne kaputtes Chromium.
describe("runImport ohne verfügbaren Browser", () => {
  const failingCapturer = async (): Promise<never> => {
    throw new Error("Chromium fehlt (Test)");
  };

  it("fällt auf das SSR-HTML zurück und sagt es im Bericht", async () => {
    const { server, origin } = await startServer();
    try {
      const run = await runImport({
        source: { kind: "url", url: `${origin}/` },
        mode: "fidelity",
        capturer: failingCapturer,
      });
      // Der Import steht: gelesen wird das Server-HTML.
      expect(run.document.source.kind).toBe("html");
      expect(iconCount(run.mapped.document)).toBe(0);
      // Und der Bericht verschweigt den Rückfall nicht.
      const finding = run.report.findings.find((entry) => entry.kind === "capture-fallback");
      expect(finding?.severity).toBe("warn");
      expect(finding?.evidence).toContain("Chromium fehlt (Test)");
      expect(run.report.capture).toEqual({ path: "static", fallbackReason: "Chromium fehlt (Test)" });
      expect(run.report.steps[0]).toContain("Browser-Capture nicht möglich");
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }, 60_000);

  it("bleibt bei ausdrücklichem browser strikt", async () => {
    const { server, origin } = await startServer();
    try {
      await expect(
        runImport({
          source: { kind: "url", url: `${origin}/` },
          mode: "fidelity",
          capture: "browser",
          capturer: failingCapturer,
        }),
      ).rejects.toThrow("Chromium fehlt (Test)");
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }, 60_000);
});
