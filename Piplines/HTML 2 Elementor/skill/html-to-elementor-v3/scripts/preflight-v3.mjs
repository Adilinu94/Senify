#!/usr/bin/env node
/**
 * Stack/Build preflight for the HTML -> Elementor V3 pipeline (Phase 0 gate).
 *
 * Reads inventory.json (capture-v3-reference.mjs) + project.json (+ optional
 * tokens dir from inventory-to-tokens.mjs) and writes preflight.json with
 * counted checks - never estimates:
 *  - viewports sampled (>= 2 widths required)
 *  - chrome nodes still in the tree (script/style/meta/...; capture filters
 *    them since 10.12.2026, older inventories are flagged)
 *  - font families used by the source vs. fonts registered in project.json
 *    (missing without a register_missing plan = hard blocker)
 *  - share of absolutely positioned / animated nodes -> build mode:
 *    "generator" (normal flow page) or "agent-assisted" (scroll-sequence /
 *    heavily layered page: sections are built by the agent with the generator
 *    as evidence, not blindly flow-mapped - More-Nutrition finding 10.12.2026)
 *  - image sideload plan (unique sources without attachment_id in project.json)
 *  - fluid plugin state vs. available presets
 *  - H1 count in the source tree (SEO gate preview)
 *
 * Usage:
 *   node preflight-v3.mjs <inventory.json> <project.json> <out.json> [--tokens <tokensDir>]
 * Exit: 0 ready (warnings allowed) | 1 hard blockers | 2 input error
 */
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {resolveFontFamily, isVariableFontChain} from './lib/font-family.mjs';

const argv = process.argv.slice(2);
let tokensDir = null;
let setupPath = null;
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--tokens') tokensDir = argv[++i];
  else if (argv[i] === '--setup') setupPath = argv[++i];
  else positional.push(argv[i]);
}
const [inventoryPath, projectPath, outPath] = positional;
if (!inventoryPath || !projectPath || !outPath) {
  throw new Error('Usage: node preflight-v3.mjs <inventory.json> <project.json> <out.json> [--tokens <tokensDir>]');
}
const inv = JSON.parse(readFileSync(inventoryPath, 'utf8'));
const project = JSON.parse(readFileSync(projectPath, 'utf8'));
const tree = inv.tree || [];
const samples = inv.samples || {};
const widths = Object.keys(samples).map(Number).sort((a, b) => a - b);
if (!tree.length || !widths.length) { console.error('Inventory empty.'); process.exit(2); }
const deskWidth = widths[widths.length - 1];
const sampleAt = (idx, w) => (samples[w] || [])[idx] || null;

const blockers = [];
const warnings = [];

// --- live setup check (Phase 0, from novamira/elementor-check-setup) ---
// setup.json is captured live on the target (elementor-check-setup) and stored
// in the project dir. Hard-check it here so breakpoints/kit/atomic are never
// guessed: a mismatch between project.json breakpoints and the installed kit
// silently shifts every responsive emission.
let setupInfo = null;
{
  const candidates = [setupPath, join(dirnameOf(projectPath), 'setup.json')].filter(Boolean);
  let found = null;
  for (const c of candidates) {
    if (existsSync(c)) { try { found = {path: c, data: JSON.parse(readFileSync(c, 'utf8'))}; break; } catch {} }
  }
  if (found) {
    const s = found.data;
    const issues = [];
    const wantBp = ['desktop', 'tablet', 'mobile'];
    const haveBp = s.kit?.active_breakpoints || [];
    const bpOk = wantBp.every(b => haveBp.includes(b));
    if (!bpOk) issues.push(`kit breakpoints [${haveBp.join(',')}] missing one of desktop/tablet/mobile - responsive variants cannot emit`);
    const kitW = s.kit?.container_width?.size;
    if (typeof kitW === 'number' && kitW < 900) issues.push(`kit container_width ${kitW}px is unusually narrow - boxed content will squeeze`);
    if (s.elementor && !s.elementor.active) issues.push('elementor not active on target');
    if (s.elementor && s.elementor.active === false) blockers.push('setup: elementor inactive on target');
    const atomicAvail = s.atomic?.runtime_available === true;
    const wantMode = project.mode || project.build_mode || null;
    if (wantMode === 'v4' && !atomicAvail) issues.push('project wants v4 mode but atomic runtime unavailable on target');
    setupInfo = {
      path: found.path, checked_at: s.checked_at || null,
      elementor_version: s.elementor?.version || null,
      pro_version: s.elementor_pro?.version || null,
      breakpoints_ok: bpOk, kit_width: kitW ?? null,
      atomic_available: atomicAvail, issues,
    };
    for (const i of issues) blockers.push(`setup: ${i}`);
  } else {
    warnings.push('setup.json not found - live target setup not checked (run elementor-check-setup, save setup.json in project dir)');
  }
}
function dirnameOf(p) { const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i >= 0 ? p.slice(0, i) : '.'; }

// --- viewports ---
if (widths.length < 2) blockers.push(`only ${widths.length} viewport sampled - need desktop+tablet+mobile for variant emission`);

// --- chrome nodes in tree ---
const CHROME_TAGS = new Set(['script','style','meta','link','title','noscript','template','base']);
const chromeNodes = tree.filter(n => CHROME_TAGS.has(n.tag)).length;
if (chromeNodes > 0) warnings.push(`${chromeNodes} chrome nodes (script/style/meta/...) still in inventory tree - re-capture with the current capture script (chrome filter)`);

// --- fonts ---
let families = [];
const unresolvedChains = new Set();
if (tokensDir && existsSync(join(tokensDir, 'tokens.json'))) {
  const t = JSON.parse(readFileSync(join(tokensDir, 'tokens.json'), 'utf8'));
  const seen = new Set();
  for (const f of (t.fonts || [])) {
    const resolved = resolveFontFamily(f.family);
    if (resolved && !isVariableFontChain(resolved)) seen.add(resolved);
    else unresolvedChains.add(String(f.family || '').trim());
  }
  families = [...seen];
}
if (!families.length) {
  const seen = new Set();
  tree.forEach((n, i) => {
    const first = resolveFontFamily(sampleAt(i, deskWidth)?.actual?.['font-family'] || '');
    if (first && !isVariableFontChain(first)) seen.add(first);
  });
  families = [...seen];
}
const GENERIC = new Set(['inherit','initial','unset','sans-serif','serif','monospace','system-ui','arial','helvetica','-apple-system','blinkmacsystemfont','segoe ui','roboto','inter','open sans']);
const registered = new Set((project.fonts?.registered || []).map(f => String(f).toLowerCase()));
const registerMissing = new Set((project.fonts?.register_missing || []).map(f => String(f).toLowerCase()));
const missingFonts = families.filter(f => !GENERIC.has(f.toLowerCase()) && !registered.has(f.toLowerCase()));
for (const f of missingFonts) {
  if (registerMissing.has(f.toLowerCase())) warnings.push(`font "${f}" used but not registered - listed in register_missing (register before build)`);
  else blockers.push(`font "${f}" used by source but neither registered nor in fonts.register_missing - register the font files (Custom Fonts) or add to register_missing explicitly`);
}
for (const chain of unresolvedChains) {
  warnings.push(`font var-chain without concrete fallback in token report ("${chain.slice(0, 70)}") - no registrable font; the generator resolves it via the computed value at build time`);
}

// --- sequence/animation share -> build mode ---
let absCount = 0, animCount = 0;
tree.forEach((n, i) => {
  const s = sampleAt(i, deskWidth);
  const pos = s?.actual?.position;
  if (pos === 'absolute' || pos === 'fixed') absCount++;
  const css = s?.css || {};
  const anim = css.animation || '', trans = css.transition || '';
  if ((anim && anim !== 'none') || (trans && trans !== 'none')) animCount++;
});
const shareAbs = absCount / tree.length;
const shareAnim = animCount / tree.length;
// Overlap clusters (10.12.2026): visible text-leaf nodes whose rects cover
// each other >60% come from scroll-sequence layers captured in one static
// state (Webflow IX2 / GSAP timelines). Flow-mapping them stacks overlays
// (More-Nutrition hero). >=5 overlapping pairs -> agent-assisted mode.
const textRects = [];
tree.forEach((n, i) => {
  const s = sampleAt(i, deskWidth);
  const r = s?.rect; const t = String(n.text || '').trim();
  if (r && t.length > 2 && !(n.children || []).length && s?.actual?.display !== 'none' && r.w > 10 && r.h > 5) textRects.push(r);
});
let overlapPairs = 0;
for (let a = 0; a < textRects.length; a++) for (let b = a + 1; b < textRects.length; b++) {
  const A = textRects[a], B = textRects[b];
  const ix = Math.max(0, Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x));
  const iy = Math.max(0, Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y));
  const minArea = Math.min(A.w * A.h, B.w * B.h);
  if (minArea > 0 && (ix * iy) / minArea > 0.6) overlapPairs++;
}
const overlapCluster = overlapPairs >= 5;
// Motion-suspect classes (10.12.2026): IX2/GSAP-driven layers carry tells in
// class/id names (sequence, scrub, pin, parallax, marquee, ticker, stacking).
// Under the reduced-motion capture their rects do NOT overlap (they lay out
// sequentially), so rect-overlap alone misses them - the overlap only appears
// after flow-mapping. >=10 such nodes -> agent-assisted mode.
const MOTION_CLASS_RE = /sequence|scrub|pinned|parallax|marquee|ticker|stacking/i;
const motionClassNodes = tree.filter(n => MOTION_CLASS_RE.test(`${n.attrs?.class || ''} ${n.attrs?.id || ''}`)).length;
const mode = (shareAbs > 0.25 || shareAnim > 0.4 || overlapCluster || motionClassNodes >= 10) ? 'agent-assisted' : 'generator';
if (mode === 'agent-assisted') warnings.push(`build mode "agent-assisted": ${(shareAbs*100).toFixed(1)}% absolute/fixed nodes, ${(shareAnim*100).toFixed(1)}% animated, ${overlapPairs} overlapping text-layer pairs, ${motionClassNodes} motion-suspect class nodes - flow-mapping the whole page collapses scroll sequences (build section by section, keep generator output as evidence)`);

// --- images / sideload plan ---
const imgNodes = tree.filter(n => n.tag === 'img');
const imgSrcs = [...new Set(imgNodes.map(n => n.attrs?.src).filter(Boolean))];
const projectImages = project.images || {};
const sideloadPlan = imgSrcs.filter(s => !projectImages[s]?.attachment_id);
if (sideloadPlan.length) warnings.push(`${sideloadPlan.length} unique image sources without attachment_id - sideload at Apply (media_handle_sideload via execute-php), then fill project.images`);

// --- fluid ---
let fluidPresets = 0;
if (tokensDir && existsSync(join(tokensDir, 'fluid-presets.json'))) {
  try { fluidPresets = JSON.parse(readFileSync(join(tokensDir, 'fluid-presets.json'), 'utf8')).length; } catch {}
}
const fluidActive = project.fluid_plugin_active === true;
if (fluidActive && fluidPresets === 0) warnings.push('fluid plugin active in project.json but tokens contain 0 fluid presets - every vw-clamp stays a hand-written custom value or px; check inventory-to-tokens derivation');

// --- SEO preview: H1 count in source ---
const h1Count = tree.filter(n => n.tag === 'h1').length;
if (h1Count !== 1) warnings.push(`source tree has ${h1Count} <h1> - generator SEO gate will fail the build (exactly 1 required); decide the heading map in project.json before Apply`);

const report = {
  generated_from: {inventory: inventoryPath, project: projectPath, tokens_dir: tokensDir || null},
  widths, nodes: tree.length, roots: tree.filter(n => n.parent === null).length,
  chrome_filtered_at_capture: inv.chromeFiltered ?? null, chrome_nodes_in_tree: chromeNodes,
  fonts: {used: families, registered: [...registered], register_missing: [...registerMissing], missing: missingFonts},
  layout: {absolute_fixed: absCount, share_absolute: Math.round(shareAbs * 1000) / 1000, animated: animCount, share_animated: Math.round(shareAnim * 1000) / 1000, overlap_pairs: overlapPairs, motion_class_nodes: motionClassNodes},
  build_mode: mode,
  images: {img_nodes: imgNodes.length, unique_srcs: imgSrcs.length, with_attachment_id: imgSrcs.length - sideloadPlan.length, sideload_plan: sideloadPlan},
  fluid: {plugin_active: fluidActive, presets_in_tokens: fluidPresets},
  seo_preview: {h1_in_source: h1Count},
  setup: setupInfo,
  blockers, warnings,
};
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`preflight: mode=${mode} | nodes=${tree.length} roots=${report.roots} | fonts missing=${missingFonts.length} | absolute=${absCount} (${(shareAbs*100).toFixed(1)}%) animated=${animCount} (${(shareAnim*100).toFixed(1)}%) | images=${imgSrcs.length} unique, sideload=${sideloadPlan.length} | fluid presets=${fluidPresets} | h1=${h1Count}`);
for (const b of blockers) console.log(`  BLOCKER: ${b}`);
for (const w of warnings) console.log(`  warn: ${w}`);
if (blockers.length) { console.error('Preflight FAILED - hard blockers above.'); process.exit(1); }
console.log('Preflight OK (warnings allowed).');
