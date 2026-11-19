// Importiert eine Framer-Seite in den laufenden Haupt-Store (Portal auf 4322).
//
// Anders als die isolierten .scratch-Instanzen (pg-mem, nur im Prozessspeicher)
// legt dieses Skript das Projekt in der echten Datenbank an. Damit bleibt es
// nach einem Neustart im Projekte-Tab sichtbar.
//
// Voraussetzung: `start-senify.cmd` laeuft (Portal auf 4322).
//
// Aufruf:
//   npx tsx scripts/import-into-store.mts --name "Kunde" --url https://kunde.framer.app/
//   npx tsx scripts/import-into-store.mts --name "Kunde" --xml .scratch/projekt.xml --page / --style-url https://kunde.framer.app/
//   npx tsx scripts/import-into-store.mts --site <id> --url https://kunde.framer.app/
//
// Optionen:
//   --origin      Portal-Adresse (Standard http://127.0.0.1:4322)
//   --name        Projektname (Pflicht, ausser bei --site)
//   --site        Bestehendes Projekt (ID) statt neues anlegen
//   --url         Framer-Adresse fuer den Import
//   --xml         Projekt-XML aus einer Datei (statt --url)
//   --page        Seitenpfad im XML-Modus (Standard /)
//   --style-url   Quelladresse fuer Stile im XML-Modus
//   --assets      upload (Standard) oder skip
//   --mode        fidelity (Standard) oder structure
//   --no-theme    Theme nicht anwenden
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const argv = process.argv.slice(2);

function arg(name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  return argv[index + 1];
}

function flag(name: string): boolean {
  return argv.includes(name);
}

const origin = arg("--origin") ?? "http://127.0.0.1:4322";
const name = arg("--name");
const siteId = arg("--site");
const url = arg("--url");
const xmlFile = arg("--xml");
const page = arg("--page") ?? "/";
const styleUrl = arg("--style-url");
const assets = arg("--assets") ?? "upload";
const mode = arg("--mode") ?? "fidelity";
const applyTheme = !flag("--no-theme");

if (!name && !siteId) {
  console.error("Fehlt: --name <Projektname> oder --site <Projekt-ID>");
  process.exit(1);
}
if (!url && !xmlFile) {
  console.error("Fehlt: --url <Framer-Adresse> oder --xml <Datei>");
  process.exit(1);
}

const tokenFile = join(homedir(), ".senify", "program-token.json");
let secret: string;
try {
  secret = (JSON.parse(readFileSync(tokenFile, "utf8")) as { secret: string }).secret;
} catch {
  console.error(`Kein Programm-Token: ${tokenFile}`);
  console.error("Laeuft das Portal? Starte start-senify.cmd und versuche es erneut.");
  process.exit(1);
}

const headers = { "Content-Type": "application/json", Authorization: `Bearer ${secret}` };

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${origin}${path}`, { ...init, headers });
  const body = (await response.json()) as T & { error?: unknown };
  if (!response.ok) {
    console.error(`HTTP ${response.status} bei ${path}`);
    console.error(JSON.stringify(body.error ?? body, null, 2));
    process.exit(1);
  }
  return body;
}

await json("/api/sites");

let site: { id: string };
if (siteId) {
  site = { id: siteId };
  console.log(`Nutze Projekt: ${site.id}`);
} else {
  console.log(`Lege Projekt an: ${name}`);
  site = await json<{ id: string }>("/api/sites", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  console.log(`Projekt-ID: ${site.id}`);
}

const source = url
  ? { url }
  : {
      project: {
        xml: readFileSync(xmlFile as string, "utf8"),
        page,
        usage: "private",
        ...(styleUrl ? { styleUrl } : {}),
      },
    };

console.log(`Importiere (${mode}, Assets ${assets}) ...`);
const started = Date.now();
const result = await json<{
  report?: {
    pageId?: string;
    counts?: unknown;
    assets?: { downloaded?: number; failed?: number };
    findings?: { severity: string; kind: string; message: string }[];
  };
  error?: unknown;
}>(`/api/sites/${site.id}/imports/framer`, {
  method: "POST",
  body: JSON.stringify({
    source,
    pagePath: page,
    mode,
    assets,
    fonts: "rewrite",
    write: true,
    createOnly: true,
    applyTheme,
  }),
});

const report = result.report;
const seconds = Math.round((Date.now() - started) / 1000);
console.log(`Fertig in ${seconds} s`);
console.log(`PAGE_ID ${report?.pageId ?? "?"}`);
console.log(`COUNTS ${JSON.stringify(report?.counts)}`);
console.log(`ASSETS ${JSON.stringify(report?.assets)}`);
const findings = (report?.findings ?? []).filter((entry) => entry.severity !== "info");
for (const entry of findings.slice(0, 10)) {
  console.log(`${entry.severity.toUpperCase()} ${entry.kind}: ${entry.message}`);
}
console.log(`Projekt-Adresse: ${origin}/#/projects/${site.id}`);
