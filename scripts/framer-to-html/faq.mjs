import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

export async function extractFaq({
  url,
  rowSelector,
  outputDir,
  viewports = [{ name: "desktop", width: 1440, height: 900 }],
  questionSelector = '[data-framer-name="Question"]',
  questionRowSelector = '[data-framer-name="Question Row"]',
  answerSelector = '[data-framer-name="Answer"]',
  browser: suppliedBrowser,
}) {
  const ownedBrowser = suppliedBrowser ? null : await chromium.launch({ headless: true });
  const browser = suppliedBrowser ?? ownedBrowser;
  try {
    const measurements = [];
    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport });
      await page.goto(url, { waitUntil: "networkidle", timeout: 120000 });
      await page.waitForTimeout(800);
      const rows = await page.locator(rowSelector).evaluateAll((elements, selectors) => elements.map((element) => {
        const rowHeight = element.getBoundingClientRect().height;
        const questionRow = element.querySelector(selectors.questionRowSelector);
        const questionHeight = questionRow?.getBoundingClientRect().height ?? rowHeight;
        return { closedHeight: +rowHeight.toFixed(2), closedPadding: +(rowHeight - questionHeight).toFixed(2) };
      }), { questionRowSelector });
      measurements.push({ viewport, rows });
      await page.close();
    }

    const page = await browser.newPage({ viewport: viewports[0] });
    await page.goto(url, { waitUntil: "networkidle", timeout: 120000 });
    await page.waitForTimeout(800);
    const rows = page.locator(rowSelector);
    const count = await rows.count();
    const items = [];
    for (let index = 0; index < count; index += 1) {
      const row = rows.nth(index);
      await row.scrollIntoViewIfNeeded();
      await row.click();
      await page.waitForTimeout(250);
      const content = await row.evaluate((element, selectors) => ({
        question: element.querySelector(selectors.questionSelector)?.innerText.trim() ?? "",
        answer: element.querySelector(selectors.answerSelector)?.innerText.trim() ?? "",
      }), { questionSelector, answerSelector });
      if (!content.question || !content.answer) throw new Error(`FAQ-Zeile ${index + 1} ohne Frage oder Antwort`);
      items.push(content);
    }
    await page.close();

    for (let index = 0; index < items.length; index += 1) {
      const closedHeights = {};
      const paddings = [];
      for (const measurement of measurements) {
        const row = measurement.rows[index];
        if (!row) continue;
        closedHeights[measurement.viewport.name] = row.closedHeight;
        paddings.push(row.closedPadding);
      }
      items[index].closedHeights = closedHeights;
      if (paddings.length && paddings.every((value) => Math.abs(value - paddings[0]) < 0.1)) {
        items[index].closedPadding = paddings[0];
      }
    }

    mkdirSync(outputDir, { recursive: true });
    const path = join(outputDir, "faq.json");
    writeFileSync(path, `${JSON.stringify(items, null, 2)}\n`, "utf8");
    return { path, items: items.length };
  } finally {
    await ownedBrowser?.close();
  }
}
