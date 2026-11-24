import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { PNG } from "pngjs";
import { pixelDiff } from "../compare.mjs";
import { activityCurve, compareTrackTiming, findTimingOffset } from "../frame-compare.mjs";
import { summarizeAudit } from "../offline-audit.mjs";
import { imagesPass, interactionChecks, resolveRequestPath } from "../verify.mjs";
import { diffTextMultiset, textMultiset } from "../text-diff.mjs";
import { buildMotionChecks } from "../verify-motion.mjs";

test("diffTextMultiset meldet fehlende und zusätzliche Wörter", () => {
  const reference = textMultiset("one two two three");
  const clone = textMultiset("one two three four");
  assert.deepEqual(diffTextMultiset(reference, clone), {
    missing: [["two", 1]],
    extra: [["four", 1]],
  });
});

test("pixelDiff zählt nur Pixel über dem Kanalschwellwert", () => {
  const left = new PNG({ width: 2, height: 2 });
  const right = new PNG({ width: 2, height: 2 });
  for (let index = 0; index < left.data.length; index += 4) {
    left.data[index] = 100;
    left.data[index + 1] = 100;
    left.data[index + 2] = 100;
    left.data[index + 3] = 255;
    right.data[index] = 105;
    right.data[index + 1] = 100;
    right.data[index + 2] = 100;
    right.data[index + 3] = 255;
  }
  right.data[0] = 150;

  const result = pixelDiff(PNG.sync.write(left), PNG.sync.write(right), { threshold: 10 });
  assert.equal(result.differentPixels, 1);
  assert.equal(result.totalPixels, 4);
  assert.equal(result.ratio, 0.25);
});

test("activityCurve und compareTrackTiming messen Start, Ende und Dauer", () => {
  const track = (times) => ({
    selectors: [".box"],
    samples: times.map((t, index) => ({ t, els: { ".box": { opacity: [0, 0.2, 0.4, 0.6, 0.8, 1, 1][index] } } })),
  });
  const reference = track([0, 100, 200, 300, 400, 500, 600]);
  const clone = track([100, 200, 300, 400, 500, 600, 700]);

  assert.deepEqual(activityCurve(reference, ".box", "opacity"), [0, 0.2, 0.2, 0.2, 0.2, 0.2, 0]);
  const result = compareTrackTiming(reference, clone, ".box", "opacity");
  assert.equal(result.timingError.startMs, 100);
  assert.equal(result.timingError.endMs, 100);
  assert.equal(result.timingError.durationMs, 0);
  assert.equal(result.pass, false);
});

test("findTimingOffset findet eine bekannte zeitliche Verschiebung", () => {
  const reference = [0, 1, 1, 0, 0];
  const clone = [0, 0, 1, 1, 0];
  assert.equal(findTimingOffset(reference, clone, { stepMs: 100, maxShiftMs: 200 }), 100);
});

test("buildMotionChecks übernimmt nur Szenarien mit Verify-Regeln", () => {
  const checks = buildMotionChecks({
    viewports: [{ name: "desktop", width: 1440, height: 900 }],
    motion: {
      scenarios: [
        { name: "load", verify: [{ selector: ".headline", property: "transform" }] },
        { name: "idle" },
      ],
    },
  });
  assert.deepEqual(checks, [{
    viewport: { name: "desktop", width: 1440, height: 900 },
    scenario: { name: "load", verify: [{ selector: ".headline", property: "transform" }] },
  }]);
});

test("compareTrackTiming lehnt fehlende Bewegung standardmäßig ab", () => {
  const still = { selectors: [".box"], samples: [{ t: 0, els: { ".box": { opacity: 1 } } }, { t: 100, els: { ".box": { opacity: 1 } } }] };
  assert.equal(compareTrackTiming(still, still, ".box", "opacity").pass, false);
  assert.equal(compareTrackTiming(still, still, ".box", "opacity", { allowStatic: true }).pass, true);
  const moving = { selectors: [".box"], samples: [{ t: 0, els: { ".box": { opacity: 0 } } }, { t: 100, els: { ".box": { opacity: 1 } } }] };
  assert.equal(compareTrackTiming(still, moving, ".box", "opacity", { allowStatic: true }).pass, false);
});

test("resolveRequestPath blockiert Verzeichniswechsel", () => {
  const root = "C:/site";
  assert.equal(resolveRequestPath(root, "/index.html"), "C:\\site\\index.html");
  assert.throws(() => resolveRequestPath(root, "/../site-private/secret.txt"), /outside/);
});

test("imagesPass verlangt vollständig geladene Bilder", () => {
  assert.equal(imagesPass({ loaded: 2, total: 2 }), true);
  assert.equal(imagesPass({ loaded: 1, total: 2 }), false);
});

test("summarizeAudit trennt lokale und externe Requests", () => {
  const result = summarizeAudit({
    origin: "http://127.0.0.1:4322",
    requests: ["http://127.0.0.1:4322/", "http://127.0.0.1:4322/app.js", "https://framerusercontent.com/a.png"],
    consoleErrors: [],
    pageErrors: [],
    requestFailed: [],
  });
  assert.deepEqual(result.externalRequests, ["https://framerusercontent.com/a.png"]);
  assert.equal(result.pass, false);
});

test("interactionChecks prüft nur die konfigurierten Projektinteraktionen", async (t) => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const html = `<!doctype html><style>
    body{margin:0}.faq-item{min-height:60px;overflow:hidden}.answer-body{display:none;height:80px}
    .card{width:200px;height:160px}.card img{display:block;width:100px;height:100px;transition:width .1s,height .1s}
    .menu-panel{height:0;overflow:hidden}.menu-panel[data-menu-open=true]{height:120px}
  </style><div class="faq-item" data-faq-state="closed"><div class="question">Question?</div><div class="answer-body">Answer.</div></div>
  <div class="card"><img></div><div class="menu-trigger">Menu</div><div class="menu-panel" data-menu-open="false">Links</div>
  <form><button type="submit">Send</button></form><script>
    document.querySelector('.faq-item').addEventListener('click',(event)=>{const row=event.currentTarget;const open=row.dataset.faqState==='open';row.dataset.faqState=open?'closed':'open';row.querySelector('.answer-body').style.display=open?'none':'block'});
    document.querySelector('.card').addEventListener('mouseenter',()=>{const image=document.querySelector('.card img');image.style.width='120px';image.style.height='120px'});
    document.querySelector('.menu-trigger').addEventListener('click',()=>{document.querySelector('.menu-panel').dataset.menuOpen='true'});
    document.querySelector('form').addEventListener('submit',(event)=>event.preventDefault());
  </script>`;
  const config = {
    form: "visual-only",
    interactions: {
      faq: { rowSelector: ".faq-item", answerSelector: ".answer-body" },
      menu: { triggerSelector: ".menu-trigger", navSelector: ".menu-panel", openAttribute: "data-menu-open", openValue: "true" },
      hover: { targetSelector: ".card", measureSelector: "img", scale: 1.2 },
    },
  };
  const desktop = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await desktop.setContent(html);
  const desktopChecks = await interactionChecks(desktop, { name: "desktop" }, config);
  assert.equal(desktopChecks.faq.pass, true, JSON.stringify(desktopChecks.faq));
  assert.equal(desktopChecks.form.pass, true);
  assert.equal(desktopChecks.hover.pass, true);
  assert.equal(desktopChecks.menu, undefined);

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await mobile.setContent(html);
  const mobileChecks = await interactionChecks(mobile, { name: "mobile" }, config);
  assert.equal(mobileChecks.menu.pass, true);
});
