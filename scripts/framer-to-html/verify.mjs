/* global document, window, Event, getComputedStyle */
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { loadConfig } from "./config.mjs";
import { pixelDiff } from "./compare.mjs";
import { summarizeAudit } from "./offline-audit.mjs";
import { writeReport } from "./report.mjs";
import { diffTextMultiset, textMultiset } from "./text-diff.mjs";

const CONTENT_TYPES = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

export function resolveRequestPath(root, pathname) {
  const path = resolve(root, `.${decodeURIComponent(pathname)}`);
  const fromRoot = relative(root, path);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) throw new Error("outside");
  return path;
}

export function imagesPass(state) {
  return state.total > 0 && state.loaded === state.total;
}

export function startStaticServer(root) {
  const server = createServer(async (request, response) => {
    try {
      const path = resolveRequestPath(root, new URL(request.url, "http://127.0.0.1").pathname);
      const target = path === root ? join(root, "index.html") : path;
      const info = await stat(target);
      if (!info.isFile()) throw new Error("missing");
      response.writeHead(200, { "content-type": CONTENT_TYPES[extname(target)] ?? "application/octet-stream" });
      response.end(await readFile(target));
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });
  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => resolveServer(server));
  });
}

function attachAudit(page, origin) {
  const audit = { origin, requests: [], consoleErrors: [], pageErrors: [], requestFailed: [] };
  page.on("request", (request) => audit.requests.push(request.url()));
  page.on("console", (message) => { if (message.type() === "error") audit.consoleErrors.push(message.text()); });
  page.on("pageerror", (error) => audit.pageErrors.push(error.message));
  page.on("requestfailed", (request) => audit.requestFailed.push(request.url()));
  return audit;
}

async function settlePage(page, { reveal = true } = {}) {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(2200);
  if (reveal) {
    const height = await page.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y <= height; y += 650) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
      await page.waitForTimeout(90);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(1000);
  }
  await page.evaluate(() => {
    document.querySelectorAll("#__framer-editorbar-button, #__framer-editorbar-label").forEach((element) => element.remove());
  });
}

async function pageText(page, config) {
  return page.evaluate((faq) => {
    const faqSelector = faq?.rowSelector && faq.answerSelector
      ? `${faq.rowSelector}[data-faq-state='closed'] ${faq.answerSelector}`
      : null;
    const hidden = [
      ...document.querySelectorAll("#__framer-editorbar-button, #__framer-editorbar-label"),
      ...(faqSelector ? document.querySelectorAll(faqSelector) : []),
    ];
    const previous = hidden.map((element) => [element, element.style.visibility]);
    for (const element of hidden) element.style.visibility = "hidden";
    const text = document.body.innerText;
    for (const [element, value] of previous) element.style.visibility = value;
    return text;
  }, config.interactions?.faq);
}

export async function interactionChecks(page, viewport, config) {
  const checks = {};
  const interactions = config.interactions ?? {};
  if (interactions.faq?.rowSelector) {
    const row = page.locator(interactions.faq.rowSelector).first();
    if (!await row.count()) {
      checks.faq = { pass: false, error: "FAQ-Zeile nicht gefunden" };
    } else {
      await row.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      const closedHeight = (await row.boundingBox())?.height ?? 0;
      await row.click();
      await page.waitForTimeout(interactions.faq.waitMs ?? 500);
      const openHeight = (await row.boundingBox())?.height ?? 0;
      const answer = interactions.faq.answerSelector ? row.locator(interactions.faq.answerSelector) : null;
      checks.faq = {
        pass: (await row.getAttribute(interactions.faq.stateAttribute ?? "data-faq-state")) === (interactions.faq.openValue ?? "open") && openHeight > closedHeight,
        closedHeight,
        openHeight,
        answer: answer?.count() ? await answer.innerText() : null,
      };
    }
  }
  const formSelector = interactions.form?.selector ?? "form";
  if (interactions.form || (config.form === "visual-only" && await page.locator(formSelector).count())) {
    const form = page.locator(formSelector).first();
    checks.form = {
      pass: await form.evaluate((element) => {
        const event = new Event("submit", { cancelable: true });
        element.dispatchEvent(event);
        return event.defaultPrevented;
      }),
    };
  }
  if (viewport.name === "mobile" && interactions.menu?.triggerSelector) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    const trigger = page.locator(interactions.menu.triggerSelector).first();
    const nav = page.locator(interactions.menu.navSelector).first();
    if (!await trigger.count() || !await nav.count()) {
      checks.menu = { pass: false, error: "Menü-Trigger oder Panel nicht gefunden" };
    } else {
      await trigger.click();
      await page.waitForTimeout(interactions.menu.waitMs ?? 900);
      const box = await nav.boundingBox();
      checks.menu = {
        pass: (await nav.getAttribute(interactions.menu.openAttribute ?? "data-menu-open")) === (interactions.menu.openValue ?? "true") && Boolean(box?.height),
        name: await nav.getAttribute("data-framer-name"),
        height: box?.height ?? 0,
      };
    }
  } else if (viewport.name !== "mobile" && interactions.hover?.targetSelector) {
    const card = page.locator(interactions.hover.targetSelector).first();
    const measure = card.locator(interactions.hover.measureSelector ?? "img").first();
    if (!await card.count() || !await measure.count()) {
      checks.hover = { pass: false, error: "Hover-Ziel oder Messziel nicht gefunden" };
    } else {
      await card.scrollIntoViewIfNeeded();
      await page.waitForTimeout(800);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(600);
      const before = await measure.boundingBox();
      await card.hover();
      await page.waitForTimeout(interactions.hover.waitMs ?? 450);
      const image = await measure.boundingBox();
      const scale = interactions.hover.scale ?? 1.06;
      checks.hover = {
        pass: Boolean(before && image) && Math.abs(image.width - before.width * scale) < 1 && Math.abs(image.height - before.height * scale) < 1,
        width: image?.width ?? 0,
        height: image?.height ?? 0,
        baseWidth: before?.width ?? 0,
        baseHeight: before?.height ?? 0,
        scale,
      };
    }
  }
  return checks;
}

export async function verifyReplica({ config, sourceUrl = config.sourceUrl, outputDir = config.outputDir, browser: suppliedBrowser }) {
  const root = resolve(outputDir);
  const server = await startStaticServer(root);
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const ownedBrowser = suppliedBrowser ? null : await chromium.launch({ headless: true });
  const browser = suppliedBrowser ?? ownedBrowser;
  const results = [];
  mkdirSync(join(outputDir, "verification/screenshots"), { recursive: true });
  try {
    for (const viewport of config.viewports) {
      const source = await browser.newPage({ viewport, colorScheme: "light" });
      const replica = await browser.newPage({ viewport, colorScheme: "light" });
      const audit = attachAudit(replica, origin);
      await source.goto(sourceUrl, { waitUntil: "networkidle", timeout: 120000 });
      await replica.goto(`${origin}/`, { waitUntil: "networkidle", timeout: 120000 });
      await settlePage(source);
      await settlePage(replica);

      const sourceText = await pageText(source, config);
      const replicaText = await pageText(replica, config);
      const textDiff = diffTextMultiset(textMultiset(sourceText), textMultiset(replicaText));
      const sourceSize = await source.evaluate(() => ({ width: document.body.scrollWidth, height: document.body.scrollHeight }));
      const replicaSize = await replica.evaluate(() => ({ width: document.body.scrollWidth, height: document.body.scrollHeight }));
      const imageState = await replica.evaluate(() => ({ loaded: [...document.images].filter((image) => image.complete && image.naturalWidth > 0).length, total: document.images.length }));

      const screenshotDir = join(outputDir, "verification/screenshots");
      const sourceTop = await source.screenshot({ animations: "disabled", path: join(screenshotDir, `${viewport.name}-source-top.png`) });
      const replicaTop = await replica.screenshot({ animations: "disabled", path: join(screenshotDir, `${viewport.name}-replica-top.png`) });
      const topDiff = pixelDiff(sourceTop, replicaTop, { threshold: config.gates.pixelThreshold });
      await writeFile(join(screenshotDir, `${viewport.name}-top-diff.png`), topDiff.diff);

      const sourceFull = await source.screenshot({ animations: "disabled", path: join(screenshotDir, `${viewport.name}-source-full.png`), fullPage: true });
      const replicaFull = await replica.screenshot({ animations: "disabled", path: join(screenshotDir, `${viewport.name}-replica-full.png`), fullPage: true });
      let fullDiff;
      try {
        fullDiff = pixelDiff(sourceFull, replicaFull, { threshold: config.gates.pixelThreshold });
        await writeFile(join(screenshotDir, `${viewport.name}-full-diff.png`), fullDiff.diff);
      } catch (error) {
        fullDiff = { ratio: 1, error: error.message };
      }

      const interactions = await interactionChecks(replica, viewport, config);
      const offline = summarizeAudit(audit);
      const result = {
        viewport,
        sourceSize,
        replicaSize,
        imageState,
        textDiff,
        topDiff: { ratio: topDiff.ratio, differentPixels: topDiff.differentPixels, totalPixels: topDiff.totalPixels },
        fullDiff: { ratio: fullDiff.ratio, differentPixels: fullDiff.differentPixels, totalPixels: fullDiff.totalPixels, error: fullDiff.error },
        interactions,
        offline,
        pass: textDiff.missing.length === 0 && textDiff.extra.length === 0
          && imagesPass(imageState)
          && topDiff.ratio <= config.gates.topPixelDiff
          && fullDiff.ratio <= config.gates.fullPixelDiff
          && Object.values(interactions).every((check) => check.pass)
          && offline.pass,
      };
      results.push(result);
      await source.close();
      await replica.close();
    }

    const reduced = await browser.newPage({ viewport: config.viewports[0], reducedMotion: "reduce", colorScheme: "light" });
    await reduced.goto(`${origin}/`, { waitUntil: "networkidle" });
    await reduced.waitForTimeout(250);
    const reducedMotion = await reduced.evaluate((selector) => ({
      reveals: document.querySelectorAll(selector).length,
      visibleReveals: [...document.querySelectorAll(selector)].filter((element) => Number(getComputedStyle(element).opacity) === 1).length,
      runningAppearAnimations: [...document.querySelectorAll("[data-framer-appear-id]")].filter((element) => getComputedStyle(element).animationName !== "none").length,
    }), config.interactions?.revealSelector ?? ".framer-html-reveal");
    await reduced.close();

    const report = {
      version: 1,
      sourceUrl,
      replicaUrl: origin,
      capturedAt: new Date().toISOString(),
      gates: config.gates,
      results,
      reducedMotion,
      pass: results.every((result) => result.pass) && reducedMotion.visibleReveals === reducedMotion.reveals && reducedMotion.runningAppearAnimations === 0,
    };
    writeReport(join(outputDir, "verification"), report);
    return report;
  } finally {
    await ownedBrowser?.close();
    await new Promise((resolveServer) => server.close(resolveServer));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const configIndex = process.argv.indexOf("--config");
  const configPath = configIndex >= 0 ? process.argv[configIndex + 1] : "Repos/ferrovant-html/framer.config.json";
  const config = loadConfig(configPath);
  const report = await verifyReplica({ config });
  console.log(JSON.stringify(report, null, 2));
  if (!report.pass) process.exitCode = 1;
}
