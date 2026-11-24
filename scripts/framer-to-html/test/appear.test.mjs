/* global structuredClone */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { load } from "cheerio";
import { applyAppearAnimations, generateAppearCss } from "../appear.mjs";

const SPEC = {
  headline: {
    default: {
      initial: { opacity: 0.001, x: 0, y: 40, scale: 1, rotate: 0, rotateX: 0, rotateY: 0, skewX: 0, skewY: 0 },
      animate: {
        opacity: 1,
        x: 0,
        y: 0,
        scale: 1,
        rotate: 0,
        rotateX: 0,
        rotateY: 0,
        skewX: 0,
        skewY: 0,
        transition: { delay: 0.2, duration: 1, ease: [0.22, 1, 0.36, 1], type: "tween" },
      },
    },
  },
};

test("generateAppearCss übernimmt Initialzustand, Timing und Easing", () => {
  const css = generateAppearCss(SPEC);

  assert.ok(css.includes('[data-framer-appear-id="headline"]'));
  assert.ok(css.includes("animation: framer-appear-headline 1s cubic-bezier(0.22,1,0.36,1) 0.2s both"));
  assert.ok(css.includes("translate3d(0px, 40px, 0) scale(1) rotate(0deg) rotateX(0deg) rotateY(0deg) skew(0deg, 0deg)"));
  assert.ok(css.includes("translate3d(0px, 0px, 0) scale(1) rotate(0deg) rotateX(0deg) rotateY(0deg) skew(0deg, 0deg)"));
  assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));
  assert.ok(css.includes("animation: none !important"));
});

test("applyAppearAnimations entfernt versteckte Inline-Zustände und meldet unbekannte IDs", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "framer-html-appear-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const html = '<html><body><div data-framer-appear-id="headline" style="opacity:0.001;transform:translateY(40px)">Headline</div><div data-framer-appear-id="badge" style="opacity:0.001;transform:translateY(10px)">Badge</div></body></html>';

  const report = applyAppearAnimations({
    html,
    spec: { headline: { default: SPEC.headline.default, tablet: structuredClone(SPEC.headline.default) } },
    outputDir: dir,
  });

  const $ = load(readFileSync(join(dir, "index.html"), "utf8"));
  assert.equal($('[data-framer-appear-id="headline"]').attr("style"), undefined);
  assert.equal($('[data-framer-appear-id="badge"]').attr("style"), undefined);
  assert.deepEqual(report.mappedIds, ["headline"]);
  assert.deepEqual(report.unmappedIds, ["badge"]);
  assert.deepEqual(report.unsupportedVariants, []);
});
