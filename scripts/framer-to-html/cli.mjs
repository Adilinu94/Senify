import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { applyAppearAnimations } from "./appear.mjs";
import { buildStaticReplica } from "./build.mjs";
import { captureSource } from "./capture.mjs";
import { loadConfig } from "./config.mjs";
import { prepareInteractionMarkup } from "./interactions.mjs";
import { captureMatrix } from "./motion-matrix.mjs";
import { extractFaq } from "./faq.mjs";
import { createProjectConfig, rootNodeIdFromHtml, slugFromSourceUrl, writeProjectConfig } from "./project.mjs";
import { captureUnframer } from "./unframer.mjs";
import { compareMotionReports } from "./verify-motion.mjs";
import { startStaticServer, verifyReplica } from "./verify.mjs";

const HELP = `Framer → static HTML Toolkit

  node scripts/framer-to-html/cli.mjs convert --url <framer-url> [--name <slug>]
  node scripts/framer-to-html/cli.mjs build --config <framer.config.json>
  node scripts/framer-to-html/cli.mjs capture --config <framer.config.json> [--out <dir>]
  node scripts/framer-to-html/cli.mjs faq --config <framer.config.json> --selector <row-selector>
  node scripts/framer-to-html/cli.mjs appear --config <framer.config.json>
  node scripts/framer-to-html/cli.mjs interactions --config <framer.config.json>
  node scripts/framer-to-html/cli.mjs motion --config <framer.config.json>
  node scripts/framer-to-html/cli.mjs verify --config <framer.config.json>

Unframer wird nur mit UNFRAMER_MCP_URL aus der Umgebung gelesen.
`;

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function buildFromSource(config, source, { unframerCaptured = false } = {}) {
  const outputDir = config.outputDir;
  if (!unframerCaptured && process.env.UNFRAMER_MCP_URL && config.unframer?.rootNodeId) {
    await captureUnframer({
      secretUrl: process.env.UNFRAMER_MCP_URL,
      sourceUrl: source.finalUrl,
      rootNodeId: config.unframer.rootNodeId,
      outputDir: join(outputDir, "verification/source"),
    });
  }
  const report = await buildStaticReplica({ html: source.html, sourceUrl: source.finalUrl, outputDir });
  const appearPath = join(outputDir, "verification/source/appear.json");
  if (existsSync(appearPath)) {
    const html = readFileSync(join(outputDir, "index.html"), "utf8");
    const spec = JSON.parse(readFileSync(appearPath, "utf8"));
    const appear = applyAppearAnimations({ html, spec, outputDir });
    writeFileSync(join(outputDir, "verification/source/appear-report.json"), `${JSON.stringify(appear, null, 2)}\n`);
  }
  return report;
}

async function convertProject() {
  const sourceUrl = option("--url");
  if (!sourceUrl) throw new Error("--url <framer-url> fehlt");
  const name = option("--name") ?? slugFromSourceUrl(sourceUrl);
  const outputDir = `Repos/${name}-html`;
  const configPath = join(outputDir, "framer.config.json");
  if (existsSync(configPath)) throw new Error(`Projektkonfiguration existiert bereits: ${configPath}`);
  const source = await captureSource({ url: sourceUrl });
  let rootNodeId = rootNodeIdFromHtml(source.html);
  let unframerCaptured = false;
  if (process.env.UNFRAMER_MCP_URL) {
    const captured = await captureUnframer({
      secretUrl: process.env.UNFRAMER_MCP_URL,
      sourceUrl: source.finalUrl,
      rootNodeId,
      outputDir: join(outputDir, "verification/source"),
    });
    rootNodeId = captured.rootNodeId;
    unframerCaptured = true;
  }
  const config = createProjectConfig({ name, sourceUrl: source.finalUrl, outputDir, rootNodeId });
  writeProjectConfig(config);
  const report = await buildFromSource(config, source, { unframerCaptured });
  return { configPath, ...report };
}

async function main() {
  const command = process.argv[2];
  if (!command || command === "--help" || command === "help") {
    console.log(HELP.trim());
    return;
  }
  if (command === "convert") {
    console.log(JSON.stringify(await convertProject(), null, 2));
    return;
  }
  const config = loadConfig(option("--config", "Repos/ferrovant-html/framer.config.json"));
  const outputDir = config.outputDir;
  if (command === "build") {
    const source = await captureSource({ url: config.sourceUrl });
    console.log(JSON.stringify(await buildFromSource(config, source), null, 2));
    return;
  }
  if (command === "capture") {
    const out = option("--out", join(outputDir, "verification/motion/source"));
    const report = await captureMatrix({ config, url: config.sourceUrl, outputDir: out });
    console.log(JSON.stringify({ jobs: report.jobs.length, outputDir: out }, null, 2));
    return;
  }
  if (command === "faq") {
    const rowSelector = option("--selector", config.faq?.rowSelector);
    if (!rowSelector) throw new Error("FAQ-Zeilenselektor fehlt; --selector oder config.faq.rowSelector setzen");
    const result = await extractFaq({
      url: config.sourceUrl,
      rowSelector,
      questionSelector: option("--question-selector", config.faq?.questionSelector),
      questionRowSelector: option("--question-row-selector", config.faq?.questionRowSelector),
      answerSelector: option("--answer-selector", config.faq?.answerSelector),
      outputDir: join(outputDir, "verification/source"),
      viewports: config.viewports,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === "appear") {
    const html = readFileSync(join(outputDir, "index.html"), "utf8");
    const spec = JSON.parse(readFileSync(join(outputDir, "verification/source/appear.json"), "utf8"));
    console.log(JSON.stringify(applyAppearAnimations({ html, spec, outputDir }), null, 2));
    return;
  }
  if (command === "interactions") {
    const html = readFileSync(join(outputDir, "index.html"), "utf8");
    const faqPath = join(outputDir, "verification/source/faq.json");
    const faq = existsSync(faqPath) ? JSON.parse(readFileSync(faqPath, "utf8")) : [];
    writeFileSync(join(outputDir, "index.html"), prepareInteractionMarkup(html, faq, config.interactions), "utf8");
    console.log(JSON.stringify({ faqItems: faq.length }, null, 2));
    return;
  }
  if (command === "motion") {
    const sourceDir = join(outputDir, "verification/motion/source");
    const replicaDir = join(outputDir, "verification/motion/replica");
    const source = await captureMatrix({ config, url: config.sourceUrl, outputDir: sourceDir });
    const server = await startStaticServer(resolve(outputDir));
    try {
      const replica = await captureMatrix({ config, url: `http://127.0.0.1:${server.address().port}/`, outputDir: replicaDir });
      const report = compareMotionReports({ config, sourceReport: source, replicaReport: replica, outputDir });
      console.log(JSON.stringify(report, null, 2));
      if (!report.pass) process.exitCode = 1;
    } finally {
      await new Promise((done) => server.close(done));
    }
    return;
  }
  if (command === "verify") {
    const report = await verifyReplica({ config });
    console.log(JSON.stringify(report, null, 2));
    if (!report.pass) process.exitCode = 1;
    return;
  }
  throw new Error(`Unbekannter Befehl: ${command}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
