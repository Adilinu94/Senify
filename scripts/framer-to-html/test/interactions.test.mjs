/* global window, Event, getComputedStyle */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { load } from "cheerio";
import { chromium } from "playwright";
import { prepareInteractionMarkup } from "../interactions.mjs";

const FAQ_ITEMS = [
  { question: "First question?", answer: "First answer." },
  { question: "Second question?", answer: "Second answer." },
];

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "framer-html-interactions-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("prepareInteractionMarkup ergänzt FAQ-Antworten und ARIA-Zustände", () => {
  const html = '<div class="framer-16ewk66"><div class="framer-1yk302b">First question?</div></div><div class="framer-16ewk66"><div class="framer-1yk302b">Second question?</div></div><nav data-framer-name="Desktop"></nav><nav data-framer-name="Phone"><div class="framer-1cjha5s"></div></nav><form><button type="submit">Send</button></form>';
  const $ = load(prepareInteractionMarkup(html, FAQ_ITEMS));

  assert.equal($(".framer-16ewk66").length, 2);
  assert.equal($(".framer-1nkupcn").length, 2);
  assert.equal($(".framer-1nkupcn").first().text(), "First answer.");
  assert.equal($(".framer-16ewk66").first().attr("data-faq-state"), "closed");
  assert.equal($(".framer-1yk302b").first().attr("aria-expanded"), "false");
  assert.equal($(".framer-1cjha5s").attr("role"), "button");
  assert.equal($('nav[data-framer-name="Phone"]').attr("id"), "site-navigation");
  assert.equal($('nav[data-framer-name="Desktop"]').attr("id"), undefined);
  assert.equal($("form").attr("data-visual-only"), "true");
});

test("prepareInteractionMarkup nutzt konfigurierbare FAQ- und Menü-Selektoren", () => {
  const html = '<div class="faq-item"><div class="question">First question?</div><div class="answer-host"></div></div><nav data-framer-name="Phone"><div class="menu-trigger"></div></nav><form></form>';
  const $ = load(prepareInteractionMarkup(html, [FAQ_ITEMS[0]], {
    faq: {
      rowSelector: ".faq-item",
      questionSelector: ".question",
      answerContainerSelector: ".answer-host",
      answerClass: ".answer-body",
    },
    menu: { triggerSelector: ".menu-trigger", navSelector: 'nav[data-framer-name="Phone"]' },
  }));

  assert.equal($(".faq-item").attr("data-faq-state"), "closed");
  assert.equal($(".question").attr("aria-expanded"), "false");
  assert.equal($(".answer-body").text(), "First answer.");
  assert.equal($(".menu-trigger").attr("role"), "button");
  assert.equal($('nav[data-framer-name="Phone"]').attr("id"), "site-navigation");
});

test("Mausrad-Scroll wird statt harten Sprungs interpoliert", async (t) => {
  const dir = tempDir(t);
  const fixture = join(dir, "wheel.html");
  const mainJs = pathToFileURL(resolve("Repos/ferrovant-html/assets/js/main.js")).href;
  writeFileSync(fixture, `<!doctype html><style>body{height:3000px}</style><script src="${mainJs}"></script>`);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(pathToFileURL(fixture).href);
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(80);
  const intermediate = await page.evaluate(() => window.scrollY);
  assert.ok(intermediate > 0 && intermediate < 600, `ScrollY war ${intermediate}`);
  await page.waitForTimeout(900);
  assert.ok((await page.evaluate(() => window.scrollY)) > intermediate);
});

test("Ferrovant-Interaktionen funktionieren ohne Framer-Runtime", async (t) => {
  const dir = tempDir(t);
  const extraCss = pathToFileURL(resolve("Repos/ferrovant-html/assets/css/extra.css")).href;
  const mainJs = pathToFileURL(resolve("Repos/ferrovant-html/assets/js/main.js")).href;
  const markup = prepareInteractionMarkup(`
    <div class="framer-html-reveal reveal">Reveal</div>
    <div class="framer-16ewk66"><div class="framer-1yk302b"><span>First question?</span></div></div>
    <nav data-framer-name="Desktop"></nav><nav data-framer-name="Phone"><div class="framer-1cjha5s">Menu</div></nav>
    <div class="framer-c6n6af"><img width="380" height="250"></div>
    <form><button type="submit">Send</button></form>
  `, [FAQ_ITEMS[0]]);
  const fixture = join(dir, "fixture.html");
  writeFileSync(fixture, `<!doctype html><html><head><link rel="stylesheet" href="${extraCss}"><style>
    body{margin:0;font:16px/1.5 sans-serif}.reveal{opacity:0;transform:translateY(40px)}
    .framer-16ewk66{height:80px;overflow:hidden;background:#eee}.framer-1yk302b{height:80px;display:flex;align-items:center;padding:0 24px;box-sizing:border-box}
    .framer-1nkupcn{padding:0 24px 24px;box-sizing:border-box;min-height:63.19px}.framer-1nkupcn p{margin:0}nav{height:68px;overflow:hidden;background:#111;color:#fff}.framer-1cjha5s{padding:20px}
    .framer-c6n6af{width:400px;height:500px;overflow:hidden}.framer-c6n6af img{display:block;width:380px;height:250px;transition:width .35s ease,height .35s ease}
  </style></head><body>${markup}<script src="${mainJs}"></script></body></html>`);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(pathToFileURL(fixture).href);
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".framer-1nkupcn").evaluate((element) => element.classList.contains("framer-html-reveal")), false);
  assert.equal(await page.locator(".framer-16ewk66").evaluate((element) => element.scrollHeight), await page.locator(".framer-16ewk66").evaluate((element) => element.clientHeight));

  await page.locator(".framer-16ewk66").click();
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".framer-16ewk66").getAttribute("data-faq-state"), "open");
  const faqHeight = (await page.locator(".framer-16ewk66").boundingBox()).height;
  assert.ok(Math.abs(faqHeight - 143.19) < 1, `FAQ-Höhe war ${faqHeight}`);

  await page.locator(".framer-1cjha5s").click();
  await page.waitForTimeout(900);
  assert.equal(await page.locator("#site-navigation").getAttribute("data-menu-open"), "true");
  assert.equal(Math.round((await page.locator("#site-navigation").boundingBox()).height), 348);

  await page.locator(".framer-c6n6af").hover();
  await page.waitForTimeout(450);
  const image = await page.locator(".framer-c6n6af img").boundingBox();
  assert.ok(Math.abs(image.width - 402.8) < 1);
  assert.ok(Math.abs(image.height - 265) < 1);

  const prevented = await page.locator("form").evaluate((form) => {
    const event = new Event("submit", { cancelable: true });
    form.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(prevented, true);

  const reduced = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  await reduced.goto(pathToFileURL(fixture).href);
  await reduced.waitForTimeout(50);
  assert.equal(await reduced.locator(".reveal").evaluate((element) => getComputedStyle(element).opacity), "1");
});
