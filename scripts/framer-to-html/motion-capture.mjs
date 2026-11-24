/* global window, document, location, innerWidth, innerHeight, scrollY, Buffer, performance */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { installMotionTracker, installVirtualClock } from "./inpage.mjs";

async function advance(page, clock, ms) {
  if (clock === "virtual") await page.evaluate((value) => window.__mcClock.advance(value), ms);
  else await page.waitForTimeout(ms);
}

async function scrollTo(page, selector) {
  await page.evaluate((value) => {
    const element = document.querySelector(value);
    if (!element) throw new Error(`Selector nicht gefunden: ${value}`);
    const top = element.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.25;
    window.scrollTo({ top, behavior: "instant" });
  }, selector);
}

async function pointAt(page, selector) {
  return page.evaluate((value) => {
    const element = document.querySelector(value);
    if (!element) throw new Error(`Selector nicht gefunden: ${value}`);
    const rect = element.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }, selector);
}

async function runTrigger(page, scenario) {
  if (scenario.preJs) await page.evaluate(scenario.preJs);
  if (scenario.trigger === "scroll") {
    await scrollTo(page, scenario.scrollTo ?? scenario.selector ?? scenario.target);
    return;
  }
  if (["hover", "click"].includes(scenario.trigger)) {
    const selector = scenario.target ?? scenario.selector;
    await page.evaluate((value) => document.querySelector(value)?.scrollIntoView({ block: "center", behavior: "instant" }), selector);
    await advance(page, scenario.clock, 100);
    const point = await pointAt(page, selector);
    await page.mouse.move(point.x, point.y);
    if (scenario.trigger === "click") await page.mouse.click(point.x, point.y);
  }
}

async function inspectPage(page, selector) {
  return page.evaluate((value) => {
    const keyframes = [];
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      const walk = (list) => {
        for (const rule of list) {
          if (rule.type === 7) keyframes.push({ name: rule.name, css: rule.cssText });
          else if (rule.cssRules) walk(rule.cssRules);
        }
      };
      walk(rules);
    }
    const animations = document.getAnimations().slice(0, 200).map((animation) => ({
      kind: animation.constructor.name,
      name: animation.animationName || animation.transitionProperty || animation.id || "",
      target: animation.effect?.target?.getAttribute("data-framer-name") || animation.effect?.target?.className || animation.effect?.target?.tagName || null,
      timing: animation.effect?.getTiming() ?? null,
      keyframes: animation.effect?.getKeyframes?.().slice(0, 24) ?? [],
      playState: animation.playState,
      currentTime: animation.currentTime,
    }));
    const fonts = [...new Set([...document.fonts].filter((font) => font.status === "loaded").map((font) => `${font.family} ${font.weight} ${font.style}`))];
    const libraries = [];
    if (document.querySelector("[data-framer-name],[data-framer-component-type]")) libraries.push("framer-sites");
    if (window.gsap) libraries.push("gsap");
    if (window.Lenis || document.documentElement.classList.contains("lenis")) libraries.push("lenis");
    const target = value ? document.querySelector(value) : null;
    const rect = target?.getBoundingClientRect();
    return {
      url: location.href,
      title: document.title,
      viewport: [innerWidth, innerHeight],
      scrollY,
      fonts,
      libraries,
      keyframes,
      animations,
      target: target ? { selector: value, rect: rect && [rect.x, rect.y, rect.width, rect.height] } : null,
    };
  }, selector);
}

export async function captureMotion({
  url,
  outputDir,
  viewport = { width: 1440, height: 900 },
  fps = 25,
  duration = 2500,
  track = [],
  selector,
  trigger = "none",
  target,
  scrollTo: scrollTarget,
  preJs,
  preRoll = trigger === "load" ? 0 : 800,
  clock = "virtual",
  seed = 1,
  colorScheme = "light",
  reducedMotion = "no-preference",
  browser: suppliedBrowser,
}) {
  const ownedBrowser = suppliedBrowser ? null : await chromium.launch({ headless: true });
  const browser = suppliedBrowser ?? ownedBrowser;
  try {
    const page = await browser.newPage({ viewport, colorScheme, reducedMotion });
    await page.addInitScript(installVirtualClock, { virtual: clock === "virtual", seed, rafHz: 60, freezeAtStart: clock === "virtual" });
    const selectors = track.length ? track : selector ? [selector] : [];
    await page.addInitScript(installMotionTracker, { selectors, auto: clock === "real" });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
    if (selector) await page.waitForSelector(selector, { state: "attached", timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    if (preRoll > 0) await advance(page, clock, preRoll);
    await runTrigger(page, { preJs, trigger, selector, target, scrollTo: scrollTarget, clock });

    mkdirSync(join(outputDir, "frames"), { recursive: true });
    const frameMs = 1000 / fps;
    let frameCount;
    let captureStart = 0;
    if (clock === "virtual") {
      frameCount = Math.round(duration / frameMs) + 1;
      for (let index = 0; index < frameCount; index += 1) {
        if (index > 0) await advance(page, clock, frameMs);
        await page.evaluate(() => window.__framerHtmlMotion.sampleNow());
        await page.screenshot({ path: join(outputDir, "frames", `${String(index).padStart(4, "0")}.png`) });
      }
    } else {
      const client = await page.context().newCDPSession(page);
      let lastTimestamp = Number.NEGATIVE_INFINITY;
      let index = 0;
      const onFrame = async (event) => {
        const timestamp = event.metadata.timestamp;
        if (timestamp - lastTimestamp >= frameMs / 1000 - 0.002) {
          lastTimestamp = timestamp;
          writeFileSync(join(outputDir, "frames", `${String(index).padStart(4, "0")}.png`), Buffer.from(event.data, "base64"));
          index += 1;
        }
        await client.send("Page.screencastFrameAck", { sessionId: event.sessionId });
      };
      client.on("Page.screencastFrame", onFrame);
      captureStart = await page.evaluate(() => performance.now());
      await client.send("Page.startScreencast", { format: "png", maxWidth: viewport.width, maxHeight: viewport.height, everyNthFrame: 1 });
      await page.waitForTimeout(duration);
      await client.send("Page.stopScreencast");
      await page.waitForTimeout(50);
      client.off("Page.screencastFrame", onFrame);
      await client.detach();
      frameCount = index;
    }

    const rawSamples = await page.evaluate(() => window.__framerHtmlMotion ? window.__framerHtmlMotion.samples : []);
    const capturedSamples = clock === "real" ? rawSamples.filter((sample) => sample.t >= captureStart) : rawSamples;
    const start = capturedSamples[0]?.t ?? 0;
    const samples = capturedSamples.map((sample) => ({ ...sample, t: +(sample.t - start).toFixed(2) }));
    const trackData = { selectors, playbackRate: 1, note: "t in ms, 0 = first captured frame", samples };
    const capture = {
      url,
      viewport: `${viewport.width}x${viewport.height}`,
      scale: 1,
      fps,
      trigger,
      target: target ?? selector ?? null,
      selector: selector ?? null,
      duration,
      preRoll,
      clock,
      seed,
      gpu: "software",
      colorScheme,
      reducedMotion,
      capturedAt: new Date().toISOString(),
    };
    const inspect = await inspectPage(page, selector);
    writeFileSync(join(outputDir, "track.json"), `${JSON.stringify(trackData, null, 2)}\n`, "utf8");
    writeFileSync(join(outputDir, "frames.json"), `${JSON.stringify({ fps, count: frameCount, clock, viewport }, null, 2)}\n`, "utf8");
    writeFileSync(join(outputDir, "capture.json"), `${JSON.stringify(capture, null, 2)}\n`, "utf8");
    writeFileSync(join(outputDir, "inspect.json"), `${JSON.stringify(inspect, null, 2)}\n`, "utf8");
    return { outputDir, frames: frameCount, trackSamples: samples.length, animations: inspect.animations.length, keyframes: inspect.keyframes.length };
  } finally {
    await ownedBrowser?.close();
  }
}
