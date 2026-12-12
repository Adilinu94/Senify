#!/usr/bin/env node
/**
 * Per-breakpoint acceptance gate (pipeline stage 5): source HTML vs rendered
 * Elementor target at desktop/tablet/mobile widths. Per width it reports
 * visible headings (missing vs source, duplicates), broken images, page
 * heights + ratio, and the largest heading-segment height drifts (where does
 * the target grow/shrink vs the source). Exits 1 when any width has missing
 * or duplicate headings or broken images (unless --warn-only).
 *
 * The battery (test-generator.mjs) only inspects the built tree; this gate
 * measures the RENDERED page - breakpoint visibility gaps (variant dedupe
 * dropping tablet copies) and frontend render failures (256MB OOM on large
 * trees) are only visible here.
 *
 * Usage:
 *   node check-breakpoints.mjs <sourceIndexHtml> <targetUrl> [playwrightManifest|-]
 *                              [--widths desktop,tablet,mobile] [--warn-only]
 *                              [--fail-drift <px>]
 * Draft targets: published status, caller-supplied auth query params, or env
 * ACCESS_TOKEN + ACCESS_NONCE (novamira/create-admin-access-link - same flow
 * as check-rendered-seo.mjs; exchange URL derives from the target origin).
 * WP_COOKIE ("name=value" from a CLI session cookie) also works.
 */
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const positional = [];
let widthsArg = "desktop,tablet,mobile", warnOnly = false, failDriftPx = 0;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--widths") widthsArg = args[++i];
  else if (args[i] === "--warn-only") warnOnly = true;
  else if (args[i] === "--fail-drift") failDriftPx = parseInt(args[++i], 10) || 0;
  else positional.push(args[i]);
}
const [source, target, manifest] = positional;
if (!source || !target) throw new Error("Usage: node check-breakpoints.mjs <sourceIndexHtml> <targetUrl> [playwrightManifest|-] [--widths desktop,tablet,mobile] [--warn-only]");
const { chromium } = createRequire(manifest && manifest !== "-" ? resolve(manifest) : import.meta.url)("playwright");

const VIEWPORTS = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 820, height: 1000 },
  mobile: { width: 390, height: 844 },
};
// Normalization keeps a TERMINAL '.' as a distinguishing marker: servora
// has both "Tell us what you need" (card h3) and "Tell us what you need."
// (section h2) - collapsing the dot flagged one of them as a duplicate
// although only one copy rendered (Runde 37, gate false positive, no
// threshold change). Interior punctuation is still collapsed to spaces.
const norm = (s) => {
  const t = s.toLowerCase().trim();
  const terminalDot = t.endsWith(".") && !t.endsWith("..");
  return t.replace(/[^a-z0-9äöüß.]+/g, " ").replace(/\s*\.\s*$/g, terminalDot ? " ." : "").replace(/\s+/g, " ").trim();
};

async function collect(browser, url, vp, opts = {}) {
  const page = opts.context ? await opts.context.newPage() : await browser.newPage({ viewport: vp, ignoreHTTPSErrors: true, ...opts });
  await page.setViewportSize(vp);
  await page.goto(url, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(1500);
  // Union scroll pass (identical protocol on source and target): snapshot
  // the VISIBLE headings at every scroll step and merge by DOM index.
  // Measuring only at scroll 0 misses (a) below-fold headings held at
  // opacity:0 by scroll-reveals (servora V3: 36 statt 69) and (b)
  // toggle-reverse GSAP headings that are visible in view but return to
  // their from-state at scroll 0 (servora testimonials: measured visible
  // 362x24 in view, invisible at scroll 0 even after settling - Runde 37).
  // Variant copies (display:none at this width) never enter the union.
  // Positions: final scroll-0 snapshot wins where visible there; headings
  // only seen mid-scroll keep their last seen y.
  const snap = () => {
    const vis = (e) => {
      const cs = getComputedStyle(e), r = e.getBoundingClientRect();
      return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0 && r.height > 0 && r.width > 0;
    };
    return [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h, idx) => vis(h)
      // Accessible-name fallback: split/responsive headings keep the full
      // semantic heading in aria-label while rendering separate spans.
      ? { idx, t: (h.getAttribute("aria-label") || h.textContent).trim().replace(/\s+/g, " "), y: Math.round(h.getBoundingClientRect().top + window.scrollY) }
      : null).filter(Boolean);
  };
  const seen = new Map();
  const step = Math.max(400, Math.floor(vp.height / 2));
  for (let y = 0; y < await page.evaluate(() => document.documentElement.scrollHeight); y += step) {
    await page.evaluate((yy) => scrollTo(0, yy), y);
    await page.waitForTimeout(120);
    for (const h of await page.evaluate(snap)) seen.set(h.idx, h);
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(1500);
  for (const h of await page.evaluate(snap)) seen.set(h.idx, h);
  // Broken-image count after a settle: lazy images triggered by the scroll
  // pass can still be in flight (complete && naturalWidth === 0 is also
  // true mid-retry); permanently broken (404) images stay broken.
  await page.waitForTimeout(1000);
  const d = await page.evaluate(() => ({
    brokenSrcs: [...document.querySelectorAll("img")].filter((i) => i.complete && i.naturalWidth === 0).map((i) => (i.getAttribute("src") || "").slice(0, 120)),
    height: document.documentElement.scrollHeight,
    fatal: /Fatal error/.test(document.body.innerText.slice(0, 200)),
  }));
  d.broken = d.brokenSrcs.length;
  d.heads = [...seen.values()].sort((a, b) => a.idx - b.idx).map(({ t, y }) => ({ t, y }));
  await page.close();
  return d;
}

const browser = await chromium.launch({ headless: true });
let failed = false;
const summary = [];
// Auth context for draft targets (same flows as check-rendered-seo.mjs):
// ACCESS_TOKEN/NONCE exchange (origin derived from the target URL) or a
// WP_COOKIE session cookie. Source pages always collect without auth.
let authContext = null;
// Wiederverwendbare Sitzung (lib/admin-session.mjs): Cache im Projektordner
// oder ACCESS_TOKEN/NONCE-Tausch. Ein Link pro Sitzung statt pro Lauf.
let adminLoginUrl = null;
try {
  const {getAdminLoginUrl} = await import('./lib/admin-session.mjs');
  const projDir = process.env.H2E_PROJECT_DIR || null;
  const r = await getAdminLoginUrl({origin: new URL(target).origin, projectDir: projDir});
  adminLoginUrl = r.loginUrl;
} catch { /* ohne Anmeldung weiter (Published-Ziele) */ }
if (adminLoginUrl) {
  const loginUrl = adminLoginUrl;
  authContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const loginPage = await authContext.newPage();
  await loginPage.goto(loginUrl, { waitUntil: 'load', timeout: 60000 });
  await loginPage.close();
} else if (process.env.WP_COOKIE) {
  authContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const [cName, ...rest] = process.env.WP_COOKIE.split('=');
  await authContext.addCookies([{ name: cName.trim(), value: rest.join('=').trim(), domain: new URL(target).hostname, path: '/' }]);
}
for (const name of widthsArg.split(",").map((s) => s.trim()).filter(Boolean)) {
  const vp = VIEWPORTS[name];
  if (!vp) throw new Error(`Unknown width group: ${name}`);
  const src = await collect(browser, pathToFileURL(resolve(source)).href, vp);
  const tgt = await collect(browser, target, vp, authContext ? { context: authContext } : {});
  const sSet = new Set(src.heads.map((h) => norm(h.t)));
  const sCounts = {};
  for (const h of src.heads) sCounts[norm(h.t)] = (sCounts[norm(h.t)] || 0) + 1;
  const tCounts = {};
  for (const h of tgt.heads) tCounts[norm(h.t)] = (tCounts[norm(h.t)] || 0) + 1;
  const missing = [...sSet].filter((h) => !tCounts[h]);
  // Duplicate = target multiplicity EXCEEDS the source's: legitimate
  // repeated headings exist in sources (more-nutrition renders
  // "MatchameetsProtein" twice - H1 hero + H3 product - and the target
  // correctly renders both; flagging count>1 alone was a false positive).
  const dups = Object.entries(tCounts).filter(([k, v]) => v > (sCounts[k] || 0)).map(([k]) => k);
  // Segment drift: distance to next distinct heading, source vs target.
  const seq = (heads) => {
    const seen = new Set(), out = [];
    for (const h of heads) { const k = norm(h.t); if (!seen.has(k)) { seen.add(k); out.push(h); } }
    return out;
  };
  const S = seq(src.heads), T = seq(tgt.heads);
  const tY = new Map(T.map((h) => [norm(h.t), h.y]));
  const drifts = [];
  for (let i = 0; i < S.length; i++) {
    const t = tY.get(norm(S[i].t));
    if (t === undefined) continue;
    const sNext = i + 1 < S.length ? S[i + 1].y : src.height;
    const tIdx = T.findIndex((h) => norm(h.t) === (S[i + 1] ? norm(S[i + 1].t) : ""));
    const tNext = tIdx >= 0 ? T[tIdx].y : tgt.height;
    const d = (tNext - t) - (sNext - S[i].y);
    if (Math.abs(d) > 80) drifts.push({ delta: d, after: S[i].t.slice(0, 45) });
  }
  drifts.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  // Default: drifts are report-only (animation-heavy pages legitimately
  // exceed 80px). --fail-drift <px> (Runde 43, MN font-fallback case: PASS
  // verdicts hid +1225/-864px segment drifts) turns them into failures.
  const driftFail = failDriftPx > 0 && drifts.some(d => Math.abs(d.delta) > failDriftPx);
  const ok = !tgt.fatal && missing.length === 0 && dups.length === 0 && tgt.broken === 0 && !driftFail;
  if (!ok) failed = true;
  const row = {
    width: name,
    source: { headings: src.heads.length, height: src.height },
    target: { headings: tgt.heads.length, height: tgt.height, heightRatio: src.height ? +(tgt.height / src.height).toFixed(2) : null, brokenImgs: tgt.broken, brokenSample: (tgt.brokenSrcs || []).slice(0, 3), fatal: tgt.fatal },
    headingsMissing: missing.length,
    missingSample: missing.slice(0, 5),
    duplicateHeadings: dups.length,
    dupSample: dups.slice(0, 5),
    topSegmentDrifts: drifts.slice(0, 5),
    driftFail,
    verdict: ok ? "PASS" : "FAIL",
  };
  summary.push(row);
  console.log(JSON.stringify(row));
}
await browser.close();
console.log(JSON.stringify({ verdict: failed ? "FAIL" : "PASS", widths: summary.map((s) => s.width) }));
process.exit(failed && !warnOnly ? 1 : 0);
