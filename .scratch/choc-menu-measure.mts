import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const ORIGIN = process.env["SENIFY_MENU_SOURCE"] ?? "https://chocolate-attributes-385353.framer.app/";
const OUT = resolve(".scratch/choc-menu-measure.json");
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(ORIGIN, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(3_000);

  const readLinks = async (): Promise<{ text: string; href: string }[]> => page.evaluate(`(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    return [...document.querySelectorAll("a[href]")]
      .filter(visible)
      .map((link) => ({ text: link.textContent?.trim() ?? "", href: link.getAttribute("href") ?? "" }));
  })()`);

  const triggerElement = await page.locator('[data-framer-name="Closed"]').first().elementHandle().catch(() => null);
  const triggerInfo = await page.evaluate(`(() => {
    const element = document.querySelector('[data-framer-name="Closed"]');
    if (element === null) return null;
    return {
      tag: element.tagName,
      class: element.className,
      attrs: Object.fromEntries([...element.attributes].map((attr) => [attr.name, attr.value])),
      rect: element.getBoundingClientRect().toJSON(),
    };
  })()`);
  const before = await readLinks();
  if (triggerElement !== null) {
    await triggerElement.click({ timeout: 3_000 });
    await page.waitForTimeout(800);
  }
  const after = await readLinks();
  const known = new Set(before.map((link) => `${link.text}|${link.href}`));
  const neueLinks = after.filter((link) => !known.has(`${link.text}|${link.href}`));
  const details = await page.evaluate(`(() => {
    const labels = ${JSON.stringify(neueLinks)};
    return labels.map((wanted) => {
      const link = [...document.querySelectorAll("a[href]")].find((element) => element.textContent?.trim() === wanted.text && element.getAttribute("href") === wanted.href);
      if (link === undefined) return null;
      const chain = [];
      let current = link;
      for (let depth = 0; current !== null && depth < 6; depth += 1, current = current.parentElement) {
        chain.push({
          tag: current.tagName,
          class: current.className,
          attrs: Object.fromEntries([...current.attributes].filter((attr) => attr.name.startsWith("data-") || attr.name === "class").map((attr) => [attr.name, attr.value])),
          rect: current.getBoundingClientRect().toJSON(),
        });
      }
      return { link: wanted, chain };
    });
  })()`);
  const result = { source: ORIGIN, viewport: { width: 390, height: 844 }, trigger: triggerInfo ?? null, before, after, neueLinks, details: details ?? [] };
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ trigger: triggerInfo, beforeCount: before.length, afterCount: after.length, neueLinks, details }, null, 2));
} finally {
  await browser.close();
}
