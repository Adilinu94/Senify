import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

async function defaultFactory(url) {
  const require = createRequire(new URL("../../packages/mcp/package.json", import.meta.url));
  const clientPath = require.resolve("@modelcontextprotocol/sdk/client/index.js");
  const transportPath = require.resolve("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import(pathToFileURL(clientPath).href),
    import(pathToFileURL(transportPath).href),
  ]);
  const client = new Client({ name: "senify-framer-to-html", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(url));
  return client;
}

function textOf(result) {
  if (result.isError) throw new Error("Unframer-Toolaufruf fehlgeschlagen");
  const text = result.content.filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n");
  if (!text) throw new Error("Leere Unframer-Antwort");
  return text;
}

function nodesIn(xml, section, element, nameAttribute) {
  const block = new RegExp(`<${section}\\b[^>]*>([\\s\\S]*?)</${section}>`).exec(xml)?.[1];
  if (!block) return [];
  return [...block.matchAll(new RegExp(`<${element}\\b([^>]*)\\/?>`, "g"))].map((match) => {
    const attrs = match[1] ?? "";
    return {
      nodeId: /\bnodeId="([^"]+)"/.exec(attrs)?.[1],
      name: new RegExp(`\\b${nameAttribute}="([^"]+)"`).exec(attrs)?.[1],
    };
  }).filter((node) => node.nodeId && node.name);
}

export async function captureUnframer({ secretUrl, sourceUrl, rootNodeId, outputDir, factory = defaultFactory }) {
  const endpoint = new URL(secretUrl);
  const source = new URL(sourceUrl);
  if (endpoint.protocol !== "https:" || endpoint.hostname !== "mcp.unframer.co" || endpoint.pathname !== "/mcp") {
    throw new Error("Ungültiger Unframer-Endpunkt");
  }
  const client = await factory(endpoint);
  try {
    const call = async (name, args = {}) => textOf(await client.callTool({ name, arguments: args }));
    const website = JSON.parse(await call("getProjectWebsiteUrl"));
    const published = [website.production?.url, website.staging?.url].filter(Boolean);
    if (!published.some((url) => new URL(url).origin === source.origin)) {
      throw new Error("Framer-URL und Unframer-Projekt passen nicht zusammen");
    }
    const project = await call("getProjectXml");
    const pages = nodesIn(project, "Pages", "Page", "path");
    const components = nodesIn(project, "Components", "Component", "name");
    const root = pages.find((page) => page.nodeId === rootNodeId) ?? pages.find((page) => page.name === "/");
    if (!root) throw new Error("Unframer-Root-Node fehlt");
    const rootXml = await call("getNodeXml", { nodeId: root.nodeId });
    const componentData = [];
    for (const component of components) {
      componentData.push({ ...component, xml: await call("getNodeXml", { nodeId: component.nodeId }) });
    }
    const snapshot = {
      version: 1,
      source: source.origin,
      capturedAt: new Date().toISOString(),
      root,
      pages,
      components: componentData,
      rootXml,
    };
    mkdirSync(outputDir, { recursive: true });
    const path = join(outputDir, "unframer.json");
    writeFileSync(path, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    return { path, rootNodeId: root.nodeId, pages: pages.length, components: components.length };
  } finally {
    await client.close?.();
  }
}
