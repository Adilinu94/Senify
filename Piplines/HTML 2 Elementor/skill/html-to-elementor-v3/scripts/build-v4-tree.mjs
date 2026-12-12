#!/usr/bin/env node
/**
 * HTML inventory -> Elementor V4 Atomic tree (pipeline V4 path, Runde 34).
 *
 * Input/output shape proven on HCM (Elementor 4.4.3, atomic runtime):
 *  - containers: {id, elType:'e-flexbox'|'e-div-block', settings:{classes,tag,link}, styles, elements}
 *  - widgets:    {id, elType:'widget', widgetType:'e-heading'|'e-paragraph'|'e-button'|'e-image'|'e-svg'|'e-divider', settings, styles, elements:[]}
 *  - every style value is $$type-typed; text content is `escaped-html` with a
 *    plain string (inner HTML, no block wrappers - praxis Fehler 4).
 *  - e-image src: {$$type:'image', value:{src:{$$type:'image-src',
 *    value:{id:{$$type:'image-attachment-id', value:<id>}}}}} (post 2381/3226).
 *
 * Styles are LOCAL classes (s-*) per element with desktop/tablet/mobile
 * variants from the capture samples. Colors/fonts bind to Global Variables
 * when a variables map is supplied (--variables {colors:{#hex:'e-gv-..'},
 * fonts:{Family:'e-gv-..'}}); otherwise literals are emitted and listed in
 * variables-plan.json for the design-system step (create-variable abilities).
 *
 * Usage:
 *   node build-v4-tree.mjs <inventory.json> <outDir> [--project <project.json>]
 *                          [--variables <variables.json>] [--only-section <n>]
 * Exit 1 on hard problems (no roots, H1 != 1).
 */
import {readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pxVal, flexChildWidthPin, absFillFromChain, shouldHoistWrapper, variantSpanFor, stampedDisplay, gridPlacementProps, flexShrinkProps, parseLinearGradient, parseBackdropFilter, hasMultipleBackgroundLayers, isClosedDetailsSignature, isDescriptionItem, cascadeVariantEmission, formFieldCssId, formFieldWidget, selectOptionsProps, formSubmitProps, formLabelProps, degenerateImgPin, transformScaleOf, scaledFontSizes, isDegenerateGridCapture, alignItemsValue, objectFitFillIntent, flexOrderRanks} from './lib/v4-props.mjs';
export {pxVal};

const args = process.argv.slice(2);
let inventoryPath = null, outDir = null, projectPath = null, variablesPath = null, onlySection = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--project') projectPath = args[++i];
  else if (args[i] === '--variables') variablesPath = args[++i];
  else if (args[i] === '--only-section') onlySection = parseInt(args[++i], 10);
  else if (!inventoryPath) inventoryPath = args[i];
  else if (!outDir) outDir = args[i];
  else throw new Error(`Unexpected argument: ${args[i]}`);
}
if (!inventoryPath || !outDir) throw new Error('Usage: node build-v4-tree.mjs <inventory.json> <outDir> [--project <project.json>] [--variables <variables.json>] [--only-section <n>]');
inventoryPath = resolve(inventoryPath);
outDir = resolve(outDir);
mkdirSync(outDir, {recursive: true});

const inv = JSON.parse(readFileSync(inventoryPath, 'utf8'));
const tree = inv.tree || [];
const project = projectPath && existsSync(projectPath) ? JSON.parse(readFileSync(projectPath, 'utf8')) : {};
const variables = variablesPath && existsSync(variablesPath) ? JSON.parse(readFileSync(variablesPath, 'utf8')) : {colors: {}, fonts: {}};
const colorVars = variables.colors || {};
const fontVars = variables.fonts || {};

// ---- sample groups (same width mapping as the V3 generator) ----------------
const widths = Object.keys(inv.samples || {}).map(Number).filter(n => n > 0).sort((a, b) => b - a);
const groupOfWidth = w => (w > 1024 ? 'desktop' : w >= 768 ? 'tablet' : 'mobile');
const widthForGroup = {};
for (const g of ['desktop', 'tablet', 'mobile']) {
  const ws = widths.filter(w => groupOfWidth(w) === g);
  widthForGroup[g] = ws.length ? String(Math.max(...ws)) : null;
}
const sampleAt = (idx, g) => {
  const k = widthForGroup[g];
  return k ? inv.samples[k]?.[idx] : null;
};
const repVisible = (idx, g) => {
  const s = sampleAt(idx, g);
  if (!s) return false;
  const r = s.rect;
  return !!(r && r.w > 0 && r.h > 0) || (s.actual?.display && s.actual.display !== 'none');
};
const actOf = (idx, g) => sampleAt(idx, g)?.actual || {};

// ---- small parsers ----------------------------------------------------------
// pxVal lives in lib/v4-props.mjs (unit-tested there); re-exported above.
const numVal = v => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};
function hexOf(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^transparent$/i.test(s)) return '#00000000'; // r72: gradient stops named 'transparent' must not be dropped (shifts the gradient)
  let m = s.match(/^#([0-9a-f]{3,8})$/i);
  if (m) return '#' + m[1].toLowerCase();
  m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (m) {
    const h = n => Number(n).toString(16).padStart(2, '0');
    const rgb = `#${h(m[1])}${h(m[2])}${h(m[3])}`;
    if (m[4] !== undefined && parseFloat(m[4]) < 1) {
      const a = Math.round(parseFloat(m[4]) * 255).toString(16).padStart(2, '0');
      return rgb + a;
    }
    return rgb;
  }
  return null;
}
const firstFamily = fam => String(fam || '').split(',')[0].replace(/['"]/g, '').trim();
const isTransparent = v => !v || /transparent/i.test(v) || /^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(String(v).trim());

// ---- $$type builders --------------------------------------------------------
const tSize = (size, unit = 'px') => ({$$type: 'size', value: {size: Math.round(size * 100) / 100, unit}});
const tStr = v => ({$$type: 'string', value: String(v)});
const tColor = hex => (colorVars[hex] ? {$$type: 'global-color-variable', value: colorVars[hex]} : {$$type: 'color', value: hex});
// font-family: the literal form ({$$type:'font-family'}) PASSES validation
// (probe-verified) but does not load the font file in the atomic frontend -
// headings rendered in the serif fallback on the first golfclub V4 apply.
// V4 loads fonts through Global Font Variables, so an unmapped family is
// dropped here (and listed in variables-plan.json) instead of emitted broken.
const tFont = fam => (fontVars[fam] ? {$$type: 'global-font-variable', value: fontVars[fam]} : null);
const tDims = sides => ({
  $$type: 'dimensions',
  value: {
    'block-start': tSize(sides[0]), 'inline-end': tSize(sides[1]),
    'block-end': tSize(sides[2]), 'inline-start': tSize(sides[3]),
  },
});
const tRadius = sides => ({
  $$type: 'border-radius-v2',
  value: {'start-start': tSize(sides[0]), 'start-end': tSize(sides[1]), 'end-start': tSize(sides[3]), 'end-end': tSize(sides[2])},
});
const tBg = hex => ({$$type: 'background', value: {color: tColor(hex)}});
// Gradient overlay node (server-probed 12.12.2026, probe page 4728):
// background-overlay list -> background-gradient-overlay with color-stop
// items; offsets are %-numbers (0..100) as probed.
const tLinearGradient = grad => ({$$type: 'background-gradient-overlay', value: {
  type: {$$type: 'string', value: 'linear'},
  angle: {$$type: 'number', value: grad.angle},
  stops: grad.stops.filter(s => hexOf(s.color)).map(s => ({$$type: 'color-stop', value: {color: tColor(hexOf(s.color)), offset: {$$type: 'number', value: s.offset}}})),
}});
// Backdrop-filter node (same probe): css-filter-func list; blur args are
// a blur size node, intensity funcs (saturate & its family) an intensity
// size with unit 'custom' holding the factor (1.35 renders saturate(1.35)).
const tBackdrop = funcs => ({$$type: 'backdrop-filter', value: funcs.map(f => f.func === 'blur'
  ? {$$type: 'css-filter-func', value: {func: {$$type: 'string', value: 'blur'}, args: {$$type: 'blur', value: {size: {$$type: 'size', value: {size: f.size, unit: 'px'}}}}}}
  : {$$type: 'css-filter-func', value: {func: {$$type: 'string', value: f.func}, args: {$$type: 'intensity', value: {size: {$$type: 'size', value: {size: f.size, unit: 'custom'}}}}}})});
const tLinkEmpty = () => ({$$type: 'link', value: []});
const tLink = href => (href ? {$$type: 'link', value: {href: tStr(href), isTargetBlank: {$$type: 'boolean', value: false}, tag: tStr('a')}} : tLinkEmpty());
const tEscaped = html => ({$$type: 'escaped-html', value: String(html ?? '')});

// ---- style props per element ------------------------------------------------
const SIDES = ['top', 'right', 'bottom', 'left'];
function dimsOf(act, prop) {
  const v = SIDES.map(sd => pxVal(act[`${prop}-${sd}`]) ?? 0);
  return v.some(x => x !== 0) ? v : null;
}
function radiusOf(act) {
  const v = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(sd => pxVal(act[`border-${sd}-radius`]) ?? 0);
  return v.some(x => x > 0) ? v : null;
}
function typoProps(act) {
  const p = {};
  const fam = firstFamily(act['font-family']);
  if (fam && fam !== 'inherit') { const f = tFont(fam); if (f) p['font-family'] = f; }
  // Sequence-scale compensation (Runde 42, MN quiz h2 matrix(0.7,…)): the
  // computed metrics are LAYOUT sizes under the element's own scaled
  // transform; the visual size is metric × scale (140px → 98px at 0.7).
  // Own-transform only - containers never emit typoProps, so scaled
  // container descendants keep their own computed metrics untouched.
  const scale = transformScaleOf(act.transform);
  const scaled = scale ? scaledFontSizes({fontSize: pxVal(act['font-size']), lineHeight: pxVal(act['line-height']), letterSpacing: pxVal(act['letter-spacing'])}, scale) : null;
  const fs = scaled?.fontSize ?? pxVal(act['font-size']);
  if (fs) p['font-size'] = tSize(fs);
  const fw = String(act['font-weight'] || '').trim();
  // Style schema enum: 100..900 step 100 + normal/bold/bolder/lighter.
  // Variable-font computed weights (650/850/660 on golfclub) snap to the
  // nearest enum hundred instead of failing the whole write.
  const FW_ENUM = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];
  if (FW_ENUM.includes(fw) || ['normal', 'bold', 'bolder', 'lighter'].includes(fw)) p['font-weight'] = tStr(fw);
  else if (/^\d+$/.test(fw)) p['font-weight'] = tStr(String(Math.min(900, Math.max(100, Math.round(parseInt(fw, 10) / 100) * 100))));
  const lh = scaled?.lineHeight ?? pxVal(act['line-height']);
  if (lh) p['line-height'] = tSize(lh);
  else if (act['line-height'] && numVal(act['line-height']) !== null) p['line-height'] = tSize(numVal(act['line-height']), 'em');
  const ls = scaled?.letterSpacing ?? pxVal(act['letter-spacing']);
  if (ls) p['letter-spacing'] = tSize(ls);
  const col = hexOf(act.color || '');
  if (col) p.color = tColor(col);
  const ta = String(act['text-align'] || '').trim();
  if (ta && ta !== 'start') p['text-align'] = tStr(ta === 'left' ? 'start' : ta === 'right' ? 'end' : ta);
  const tt = String(act['text-transform'] || '').trim();
  if (tt && tt !== 'none') p['text-transform'] = tStr(tt);
  if (String(act['font-style'] || '').trim() === 'italic') p['font-style'] = tStr('italic');
  return p;
}
function boxProps(act, authored = {}, onFallback = null) {
  // Absolute insets prefer the AUTHORED declaration (sample css): computed
  // left/top resolve %/calc against the capture viewport (scene left:50%
  // became 710px, hero title 757px) and strand the element off-center.
  // Simple px/% authored values survive; calc()/cq units fall back to the
  // computed px (documented approximation, rect pins still apply).
  const simpleInset = (v) => {
    if (typeof v !== 'string') return null;
    const s = v.trim();
    const px = pxVal(s);
    if (px !== null) return tSize(px);
    const rem = s.match(/^(-?[\d.]+)(rem|em)$/);
    if (rem) { const root = pxVal(inv.body?.fontSize || '') || 16; return tSize(parseFloat(rem[1]) * root); }
    const m = s.match(/^(-?[\d.]+)%$/);
    return m ? tSize(parseFloat(m[1]), '%') : null;
  };
  const p = {};
  const pad = dimsOf(act, 'padding');
  if (pad) p.padding = tDims(pad);
  const mar = dimsOf(act, 'margin');
  if (mar) p.margin = tDims(mar);
  const rad = radiusOf(act);
  if (rad) p['border-radius'] = tRadius(rad);
  const bg = hexOf(act['background-color'] || '');
  if (bg && !isTransparent(act['background-color'])) p.background = tBg(bg);
  // Gradient background-image (glass cards/scrims): computed
  // background-image carries linear gradients over a transparent
  // background-color - the solid path drops them and the card renders
  // transparent (golfclub .status/.hours, measured live 12.12.2026).
  const bgImage = act['background-image'] || '';
  const grad = parseLinearGradient(bgImage);
  if (grad) {
    const overlay = {$$type: 'background-overlay', value: [tLinearGradient(grad)]};
    if (p.background && p.background.value) p.background.value['background-overlay'] = overlay;
    else p.background = {$$type: 'background', value: {'background-overlay': overlay}};
    // r72: layers past the first are dropped by the parser - never silently.
    if (hasMultipleBackgroundLayers(bgImage) && onFallback) onFallback(`multiple background-image layers - only the first (linear-gradient) emitted, rest dropped: ${String(bgImage).slice(0, 90)}`);
  } else if (onFallback && /gradient\(/i.test(bgImage)) {
    // r72: radial/repeating/conic gradients have no probed atomic shape -
    // report instead of dropping the painted area without a trace.
    onFallback(`unsupported background-image gradient (radial/repeating/conic - no probed V4 shape) dropped: ${String(bgImage).slice(0, 90)}`);
  }
  const bf = parseBackdropFilter(act['backdrop-filter'] || '');
  if (bf) p['backdrop-filter'] = tBackdrop(bf);
  const bw = SIDES.map(sd => pxVal(act[`border-${sd}-width`]) ?? 0);
  if (bw.some(x => x > 0)) {
    const bs = act['border-top-style'] || 'solid';
    p['border-style'] = tStr(['solid', 'dashed', 'dotted', 'double'].includes(bs) ? bs : 'solid');
    // border-width-v2 sides form (probe-verified); uniform size and the
    // radius-style keys are both rejected by the server validator.
    p['border-width'] = {$$type: 'border-width-v2', value: {'block-start': tSize(bw[0]), 'block-end': tSize(bw[2]), 'inline-start': tSize(bw[3]), 'inline-end': tSize(bw[1])}};
    const bc = hexOf(act['border-top-color'] || '');
    if (bc) p['border-color'] = tColor(bc);
  }
  const pos = String(act.position || '').trim();
  if (pos && pos !== 'static') {
    p.position = tStr(pos);
    // End insets first (authored only - see below): when an axis is
    // end-anchored, the computed start inset is derived geometry and must
    // NOT be emitted next to it (left+width+right over-constrains the box
    // and strands right-anchored absolutes ~40px off, golfclub summary
    // labels measured live 12.12.2026).
    const rightI = simpleInset(authored.right);
    const botI = simpleInset(authored.bottom);
    const topI = simpleInset(authored.top) || (!botI && pxVal(act.top || '') !== null ? tSize(pxVal(act.top)) : null);
    if (topI) p['inset-block-start'] = topI;
    const leftI = simpleInset(authored.left) || (!rightI && pxVal(act.left || '') !== null ? tSize(pxVal(act.left)) : null);
    if (leftI) p['inset-inline-start'] = leftI;
    // End insets only from AUTHORED values (right/bottom-anchored absolutes
    // like the golfclub summary labels): a computed end inset is derived
    // geometry - emitting it next to a start inset stretches shrink-to-fit
    // boxes. Server-probed 12.12.2026 (inset-inline-end/block-end valid).
    if (rightI) p['inset-inline-end'] = rightI;
    if (botI) p['inset-block-end'] = botI;
    const zi = parseInt(act['z-index'], 10);
    if (Number.isFinite(zi)) p['z-index'] = {$$type: 'number', value: zi};
    // Pure-translate transforms (centering idioms): authored translate()
    // first (% kept), else a computed matrix with a==d==1, b==c==0.
    const authT = String(authored.transform || '').trim();
    const tm = authT.match(/^translate\(\s*(-?[\d.]+)(px|%)\s*,\s*(-?[\d.]+)(px|%)\s*\)$/);
    let move = null;
    if (tm) move = {x: tSize(parseFloat(tm[1]), tm[2]), y: tSize(parseFloat(tm[3]), tm[4])};
    else {
      const mm = String(act.transform || '').match(/^matrix\(1,\s*0,\s*0,\s*1,\s*(-?[\d.]+),\s*(-?[\d.]+)\)$/);
      if (mm) move = {x: tSize(parseFloat(mm[1])), y: tSize(parseFloat(mm[2]))};
    }
    if (move) p.transform = {$$type: 'transform', value: {'transform-functions': [{$$type: 'transform-move', value: move}]}};
  }
  // Display for ALL kinds (responsive text swaps like span.full/span.short
  // hide per breakpoint via computed display; variant emission in
  // localStyle only fires on cross-breakpoint diffs).
  const dsp = String(act.display || '').trim();
  const DISP_ENUM2 = ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'flow-root', 'none', 'contents'];
  if (dsp && DISP_ENUM2.includes(dsp)) p.display = tStr(dsp);
  const ov = String(act.overflow || '').split(' ')[0].trim();
  // 'clip' maps to 'hidden' (Runde 41): the atomic overflow enum rejects
  // 'clip' server-side (76 invalid_value errors on golfclub, probed);
  // dropping the clip entirely let hero scenes paint past the viewport.
  if (['hidden', 'auto', 'clip'].includes(ov)) p.overflow = tStr(ov === 'clip' ? 'hidden' : ov);
  const of = String(act['object-fit'] || '').trim();
  if (['cover', 'contain', 'fill', 'none', 'scale-down'].includes(of)) p['object-fit'] = tStr(of);
  return p;
}
function flexProps(act) {
  const p = {};
  const disp = String(act.display || '').trim();
  // Style-schema display enum only; table*/list-item/contents map to block
  // (the atomic container model has no table layout - golfclub <dl>/<table>
  // rows measured table-row/table-cell and failed validation, 11.12.2026).
  const DISP_ENUM = ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'flow-root', 'none', 'contents'];
  if (disp) p.display = tStr(DISP_ENUM.includes(disp) ? disp : 'block');
  const fd = String(act['flex-direction'] || '').trim();
  if (['row', 'row-reverse', 'column', 'column-reverse'].includes(fd)) p['flex-direction'] = tStr(fd);
  const jc = String(act['justify-content'] || '').trim();
  // flow-end/flow-start are the logical-axis equivalents modern CSS
  // computes (framer hero: flow-end); the atomic enum only knows the
  // physical flex values - map, don't drop (curevanta hero content sat
  // 163px too high without this).
  const jcMap = {'flex-start': 'start', 'flex-end': 'end', 'flow-start': 'start', 'flow-end': 'end', start: 'start', end: 'end', center: 'center', 'space-between': 'space-between', 'space-around': 'space-around', 'space-evenly': 'space-around'};
  if (jcMap[jc]) p['justify-content'] = tStr(jcMap[jc]);
  const aiVal = alignItemsValue(act['align-items']);
  if (aiVal) p['align-items'] = tStr(aiVal);
  const fw = String(act['flex-wrap'] || '').trim();
  if (['wrap', 'nowrap', 'wrap-reverse'].includes(fw)) p['flex-wrap'] = tStr(fw);
  const rg = pxVal(act['row-gap'] || ''), cg = pxVal(act['column-gap'] || '');
  if (rg !== null || cg !== null) {
    const r = rg ?? cg ?? 0, c = cg ?? rg ?? 0;
    if (r === c) p.gap = tSize(r);
    // layout-direction keys are the CSS gap axes (live-probed inversion
    // 12.12.2026: {column:0,row:22.4} rendered row-gap 22.4px column-gap 0
    // - the previous mapping swapped them and glues grid columns shut).
    else p.gap = {$$type: 'layout-direction', value: {column: tSize(c), row: tSize(r)}};
  }
  const gtc = String(act['grid-template-columns'] || '').trim();
  if (gtc && gtc !== 'none') p['grid-template-columns'] = tStr(gtc);
  const gtr = String(act['grid-template-rows'] || '').trim();
  if (gtr && gtr !== 'none') p['grid-template-rows'] = tStr(gtr);
  return p;
}

// Responsive-variant span (Runde 37): Framer ssr-variant subtrees render
// at one or two breakpoint groups only. The span of a node is the
// intersection of its ancestors' spans with its own computed display
// pattern; every element inside a restricted span stamps display:none
// into the style variants of the foreign groups (see variantSpanFor /
// stampedDisplay in lib/v4-props.mjs). Without this, non-container
// descendants (buttons, text leaves, images) leak their variant copy
// into every breakpoint (chocolate V4: desktop heading missing because
// the gate's vis filter saw the stack, mobile duplicates, +40% height).
const subtreeMaxCache = new Map();
function subtreeMaxRectH(idx, g) {
  const key = `${idx}:${g}`;
  if (subtreeMaxCache.has(key)) return subtreeMaxCache.get(key);
  let max = 0;
  const stack = [idx];
  while (stack.length) {
    const i = stack.pop();
    const r = sampleAt(i, g)?.rect;
    if (r && r.h > max) max = r.h;
    for (const c of tree[i]?.children || []) stack.push(c);
  }
  subtreeMaxCache.set(key, max);
  return max;
}
const spanCache = new Map();
function variantSpanOf(idx) {
  if (spanCache.has(idx)) return spanCache.get(idx);
  spanCache.set(idx, null); // cycle guard (parent pointers are a tree, cheap insurance)
  const n = tree[idx];
  let span = null;
  const parent = n?.parent;
  if (parent !== null && parent !== undefined) {
    const ps = variantSpanOf(parent);
    if (ps) span = new Set(ps);
  }
  const own = variantSpanFor(
    {desktop: actOf(idx, 'desktop').display, tablet: actOf(idx, 'tablet').display, mobile: actOf(idx, 'mobile').display},
    {}
  );
  if (own) span = span ? new Set([...span].filter(g => own.has(g))) : own;
  spanCache.set(idx, span);
  return span;
}

/** props for one breakpoint group sample */
function propsFor(idx, g, kind) {
  const sample = sampleAt(idx, g);
  const act = sample?.actual || {};
  // Span-restricted elements with NO sample in this group still need the
  // hiding stamp (their variant copy exists only in the other groups);
  // every other node keeps the historical empty return.
  if (!Object.keys(act).length) {
    const span = variantSpanOf(idx);
    if (span && !span.has(g)) return {display: tStr('none')};
    return {};
  }
  const p = {...boxProps(act, sample.css || {}, bgFallbackFor(idx)), ...(kind === 'container' ? flexProps(act) : {}), ...(kind === 'text' ? typoProps(act) : {}), ...gridPlacementProps(act), ...flexShrinkProps(act)};
  // Authored max-width (curevanta content containers: width 100% +
  // max-width 1104px): without it the box stretches to the parent and
  // every centered section grows (source 1104, target 1344 -> heading
  // row re-flowed +51px per section).
  if (kind === 'container') {
    const mwRaw = String(sample.css?.['max-width'] ?? act['max-width'] ?? '').trim();
    const mwPx = pxVal(mwRaw);
    const mwPct = mwRaw.match(/^(-?\d+(?:\.\d+)?)%$/);
    if (mwPx !== null && mwPx > 0) p['max-width'] = tSize(mwPx);
    else if (mwPct) p['max-width'] = tSize(parseFloat(mwPct[1]), '%');
  }
  // Single-line preservation (curevanta H2 46px: Inter is wider than the
  // source's unavailable "Inter Display", so a 575px line wraps inside the
  // authored 600px box and adds +50px of section height). The atomic style
  // schema drops white-space, so pin one-line headings with enough width
  // for the substituted font instead; the extra width stays inside the
  // section gap and keeps the source line count.
  if (kind === 'text' && /^h[1-6]$/.test(String(tree[idx]?.tag || ''))) {
    const r = sampleAt(idx, g)?.rect;
    const lh = pxVal(act['line-height'] || '');
    const ws = String(act['white-space'] || 'normal').trim();
    const txt = String(tree[idx]?.text || '').trim();
    if (r && r.w > 0 && r.h > 0 && lh && lh > 0 && txt.length > 1 && /\s/.test(txt) && r.h <= lh * 1.6 && (ws === 'normal' || ws === 'nowrap')) {
      // Cap at the nearest wider ancestor box: the pin may exceed the
      // direct parent when a row/section above has room (curevanta H2
      // 600px in a 1104px row absorbs the wider substitute font), but a
      // heading already wider than every ancestor (golfclub mobile H2
      // 738px in a 390px viewport, clipped by the section) must pin DOWN
      // to the parent width - and explicitly, or the desktop pin cascades
      // into mobile (822px overflow at 390px).
      let parW = 0, ancW = 0;
      let parIdx = tree[idx]?.parent;
      let hops = 0;
      while (parIdx !== null && parIdx !== undefined && hops++ < 8) {
        const aw = sampleAt(parIdx, g)?.rect?.w || 0;
        if (hops === 1) parW = aw;
        if (aw > r.w) { ancW = aw; break; }
        parIdx = tree[parIdx]?.parent;
      }
      const pinW = Math.ceil(r.w * 1.1 + 10);
      if (ancW > 0) p.width = tSize(Math.min(pinW, ancW));
      else if (parW > 0 && r.w > parW + 1) p.width = tSize(Math.round(parW * 100) / 100);
      else p.width = tSize(pinW);
    } else if (r && r.w > 0) {
      // Cascade reset: a wider group pinned its width above (one-line
      // there) but this group wraps - without an explicit width the wide
      // pin inherits down (golfclub tablet 820px pin flooded mobile).
      const wider = g === 'mobile' ? ['desktop', 'tablet'] : g === 'tablet' ? ['desktop'] : [];
      const qualifies = (wg) => {
        const wr = sampleAt(idx, wg)?.rect;
        const wlh = pxVal(actOf(idx, wg)['line-height'] || '');
        const wws = String(actOf(idx, wg)['white-space'] || 'normal').trim();
        return wr && wr.w > 0 && wr.h > 0 && wlh && wlh > 0 && txt.length > 1 && /\s/.test(txt) && wr.h <= wlh * 1.6 && (wws === 'normal' || wws === 'nowrap');
      };
      if (wider.some(qualifies)) {
        const parIdx2 = tree[idx]?.parent;
        const parW2 = parIdx2 !== null && parIdx2 !== undefined ? sampleAt(parIdx2, g)?.rect?.w || 0 : 0;
        p.width = tSize(Math.round((parW2 > 0 && parW2 < r.w ? parW2 : r.w) * 100) / 100);
      }
    }
  }
  // Clipped-content height pin (Runde 44): capture records scrollHeight vs
  // clientHeight - when content exceeds the box (fixed-height text wrappers
  // with overflow clip, e.g. curevanta card paragraphs: 96px content in a
  // 72px box, the 4th line painted clipped), the atomic auto height would
  // grow and show the hidden line (+24px per affected card). Pin the
  // measured box height and clip, mirroring the source box. Text leaves
  // always; containers only when their own overflow already clips.
  {
    const excess = (sample.scrollH || 0) - (sample.clientH || 0);
    const rh = sample.rect?.h || 0;
    const ov0 = String(act.overflow || '').split(' ')[0].trim();
    if (excess > 6 && rh > 0 && (kind === 'text' || ov0 === 'clip' || ov0 === 'hidden')) {
      if (!p.height) p.height = tSize(Math.round(rh * 100) / 100);
      p.overflow = tStr('hidden');
    }
  }
  // Pseudo scrim background (golfclub .bento-main/.last-call ::after
  // gradients): the pseudo paints inset:0 over the host, so its gradient
  // rides on the host background when the host's own background-image is
  // not already a gradient (Runde 40, same overlay shape as boxProps).
  if (!p.background?.value?.['background-overlay']) {
    const pb = sample.pseudoBoxAfter || sample.pseudoBoxBefore;
    const pgrad = pb && parseLinearGradient(pb.backgroundImage || '');
    if (pgrad) {
      const overlay = {$$type: 'background-overlay', value: [tLinearGradient(pgrad)]};
      if (p.background && p.background.value) p.background.value['background-overlay'] = overlay;
      else p.background = {$$type: 'background', value: {'background-overlay': overlay}};
    }
  }
  // Variant-span display stamp (Runde 37): overrides the computed display
  // inside the local-style variants of groups this element must not
  // render at. boxProps/flexProps already write `display` for containers;
  // text/box kinds get it here when the span restricts them OR when the
  // computed display differs from the desktop base (localStyle emits
  // tablet/mobile variants only on diff, so per-group stamping must live
  // in the per-group props).
  const span = variantSpanOf(idx);
  const stamped = stampedDisplay({group: g, allowed: span, computedDisplay: act.display});
  if (stamped !== null) p.display = tStr(stamped);
  // Degenerate grid capture (Runde 42, chocolate checklist #1555): authored
  // repeat() template + majority-crushed kids at this group mean the capture
  // froze the pre-hydration flex-column state - restore the authored grid.
  // Runs AFTER the span stamp (foreign groups keep display:none; their kids
  // measure 0 wide there and never match the signature anyway).
  if (kind === 'container' && p.display?.value !== 'none') {
    const authored = String(sample.css?.['grid-template-columns'] || act['grid-template-columns'] || '');
    if (/^\s*repeat\(\s*[2-9]/.test(authored)) {
      const kidInfos = [];
      for (const k of tree[idx]?.children || []) {
        const kr = sampleAt(k, g)?.rect;
        if (!kr || !(kr.w > 0)) continue;
        kidInfos.push({h: kr.h || 0, subtreeMaxH: subtreeMaxRectH(k, g)});
      }
      if (isDegenerateGridCapture({templateCols: authored, display: act.display, kids: kidInfos})) p.display = tStr('grid');
    }
  }
  // Flex-item order (Runde 43, chocolate checklist kid2): source items carry
  // computed `order` (capture tracks it since Runde 43; older inventories do
  // not - there the visual ranks from sibling rects are inferred). Only for
  // flex items; hidden-at-this-group items keep the span stamp above.
  if (p.display?.value !== 'none') {
    const parentIdx0 = tree[idx]?.parent;
    if (parentIdx0 !== null && parentIdx0 !== undefined) {
      const pact0 = actOf(parentIdx0, g);
      const pdisp = String(pact0.display || '').trim();
      if (pdisp === 'flex' || pdisp === 'inline-flex') {
        const trackedOrder = 'order' in act ? parseInt(String(act.order), 10) : NaN;
        if (Number.isFinite(trackedOrder) && trackedOrder !== 0) {
          p.order = {$$type: 'number', value: trackedOrder};
        } else if (!('order' in act)) {
          const pdir = String(pact0['flex-direction'] || 'row').trim();
          const axis = (pdir === 'row' || pdir === 'row-reverse') ? 'x' : 'y';
          const coords = [];
          let myRank = -1;
          for (const k of tree[parentIdx0]?.children || []) {
            const kr = sampleAt(k, g)?.rect;
            if (!kr || !(kr.w > 0) || !(kr.h > 0)) continue;
            if (k === idx) myRank = coords.length;
            coords.push({x: kr.x || 0, y: kr.y || 0});
          }
          if (myRank >= 0) {
            const ranks = flexOrderRanks(coords, axis, pdir.endsWith('-reverse'));
            if (ranks && ranks[myRank] !== undefined) p.order = {$$type: 'number', value: ranks[myRank]};
          }
        }
      }
    }
  }
  // Rect-height pin (V3 heightApprox analog): containers whose source height
  // is authored px, or absolute fill layers, collapse to content height in
  // Elementor without it (hero media layers measured 852px in source and
  // rendered as a strip in the first V4 apply).
  // Absolute text widgets need the measured width or nowrap hero titles
  // wrap inside the shrink-to-fit box (golfclub H1 246px: source one line
  // 1297px, target wrapped at content width).
  if (kind === 'text') {
    const r = sampleAt(idx, g)?.rect;
    const pos = String(act.position || '').trim();
    if (r && r.w > 0 && (pos === 'absolute' || pos === 'fixed')) p.width = tSize(Math.round(r.w * 100) / 100);
    // Sequence-scaled text (Runde 42/43): pin the LAYOUT width (rect/scale)
    // - with the font scaled by the same factor the glyphs land on the
    // captured visual positions, but the box must keep the layout width
    // or lines wrap early ("Matcha, just the" at 607px/98px wrapped to 6
    // lines = 447px instead of 3 lines = 223px, MN quiz live-probed).
    else if (r && r.w > 0 && transformScaleOf(act.transform)) p.width = tSize(Math.round((r.w / transformScaleOf(act.transform)) * 100) / 100);
    // dt/dd in flex rows (golfclub dl.status-rows: dt label + dd value,
    // space-between): without the rect pin the label wraps/shrink-wraps
    // differently than source (r72 - container branch pins containers
    // only; restricted to dt/dd so normal text leaves are untouched).
    else if (r && r.w > 0 && isDescriptionItem(tree[idx]?.tag) && (pos === 'static' || pos === 'relative' || pos === '')) {
      const parentIdx = tree[idx]?.parent;
      const pact = parentIdx !== null && parentIdx !== undefined ? actOf(parentIdx, g) : {};
      const prect = parentIdx !== null && parentIdx !== undefined ? sampleAt(parentIdx, g)?.rect : null;
      const pin = flexChildWidthPin({
        rectW: r.w,
        parentRectW: prect ? prect.w : 0,
        parentDisplay: pact.display,
        parentDirection: pact['flex-direction'] || 'row',
        grow: parseFloat(act['flex-grow']),
        basis: act['flex-basis'],
        position: pos,
        authoredWidth: sample.css?.width,
      });
      if (pin) p.width = pin.unit === 'px'
        // Tolerance pad (Runde 43): the pin equals the captured text width
        // exactly - any font-metric variance wraps the label (golfclub
        // "Bahn 1-9" at 62.44px pin vs 64px live metrics). Space-between
        // rows absorb the slack in the middle gap.
        ? tSize(Math.round((pin.value * 1.03 + 4) * 100) / 100)
        : tSize(pin.value, pin.unit);
    }
  }
  if (kind === 'container') {
    // Atomic containers carry a 10px default padding per side: without an
    // explicit value every wrapper level steals 20px of content width
    // (curevanta tablet: headings 312px statt 352px, +35-70% je Sektion).
    // Source padding 0 must be emitted as explicit 0.
    if (!('padding' in p)) p.padding = tDims([0, 0, 0, 0]);
    const r = sampleAt(idx, g)?.rect;
    const pos = String(act.position || '').trim();
    if (r && r.h > 0 && (pxVal(act.height || '') !== null || pos === 'absolute' || pos === 'fixed')) {
      p['min-height'] = tSize(Math.round(r.h * 100) / 100);
    }
    // Clipping containers (Runde 43): overflow clip/hidden with content
    // taller than the box (mobile nav: 64px bar clips the 228px menu
    // panel) - a min-height pin lets the box grow and the clipped
    // content shows (curevanta mobile menu rendered statically open).
    // Pin the measured height when descendants actually overflow.
    const ovRaw = String(act.overflow || '').split(' ')[0].trim();
    if (r && r.h > 0 && (ovRaw === 'clip' || ovRaw === 'hidden')) {
      let extent = 0;
      for (const c of tree[idx]?.children || []) { const cr = sampleAt(c, g)?.rect; if (cr) extent = Math.max(extent, cr.y + cr.h); }
      if (extent > (r.y || 0) + r.h + 2) p.height = tSize(Math.round(r.h * 100) / 100);
    }
    // Absolute fill layers with complex authored widths (max()/cq units on
    // the hero scene) get the measured rect width instead of collapsing.
    if (r && r.w > 0 && (pos === 'absolute' || pos === 'fixed')) {
      const aw = String(sample.css?.width || '').trim();
      if (!aw || !(pxVal(aw) !== null || /^-?[\d.]+%$/.test(aw))) {
        // Cap at a clipping containing block (Runde 41): a 1515px scene
        // inside a 1420px overflow-clip media kept document scrollWidth
        // at +37 even with overflow:hidden emitted (the positioned box
        // itself contributes scrollable overflow) - pin to the CB width;
        // the object-fit cover crop stays identical.
        const parentIdx3 = tree[idx]?.parent;
        const pact3 = parentIdx3 !== null && parentIdx3 !== undefined ? actOf(parentIdx3, g) : {};
        const pov = String(pact3.overflow || '').split(' ')[0].trim();
        const prect3 = parentIdx3 !== null && parentIdx3 !== undefined ? sampleAt(parentIdx3, g)?.rect : null;
        const capW = (pov === 'clip' || pov === 'hidden') && prect3 && prect3.w > 0
          ? Math.min(Math.round(r.w * 100) / 100, Math.max(0, Math.round((prect3.w - Math.max(0, (r.x || 0) - (prect3.x || 0))) * 100) / 100))
          : Math.round(r.w * 100) / 100;
        p.width = tSize(capW);
      }
    }
    // Flex-row children without grow: their source width comes from authored
    // width (min(100%,460px)) or shrink-to-fit content sizing - neither
    // survives the atomic flexbox (golfclub overlays #424/#514 collapsed to
    // padding width and squeezed their headings to 0px in the first V4
    // apply). Pin the measured rect width per breakpoint; flex-shrink can
    // still reduce it inside narrower viewports of the same breakpoint.
    // A simple authored % width is emitted as-is instead of a px pin.
    if (r && r.w > 0 && (pos === 'static' || pos === 'relative' || pos === '')) {
      const parentIdx = tree[idx]?.parent;
      const pact = parentIdx !== null && parentIdx !== undefined ? actOf(parentIdx, g) : {};
      const prect = parentIdx !== null && parentIdx !== undefined ? sampleAt(parentIdx, g)?.rect : null;
      const pin = flexChildWidthPin({
        rectW: r.w,
        parentRectW: prect ? prect.w : 0,
        parentDisplay: pact.display,
        parentDirection: pact['flex-direction'] || 'row',
        grow: parseFloat(act['flex-grow']),
        basis: act['flex-basis'],
        position: pos,
        authoredWidth: sample.css?.width,
      });
      if (pin) p.width = tSize(pin.value, pin.unit);
    }
    // Block-level width (Runde 41, server-probed): atomic containers
    // default to width:100% of the containing block, so a source box
    // narrower than its parent (auto-margin wrappers, max-width boxes)
    // overflows by its horizontal margins (golfclub .wrap/feature:
    // 1440px wide at x92, page scrollW 1532). Authored px/% widths emit
    // as-is; otherwise shrink by the sampled margins via calc(100% - L+R)
    // (probed: renders exact auto behavior; unit 'auto' renders 0px).
    // Flex-ROW items keep the pin path above (shrink-to-fit must not
    // stretch); flex-column items stretch cross-axis like block boxes.
    if (!p.width && r && r.w > 0 && (pos === 'static' || pos === 'relative' || pos === '')) {
      const parentIdx2 = tree[idx]?.parent;
      const pact2 = parentIdx2 !== null && parentIdx2 !== undefined ? actOf(parentIdx2, g) : {};
      const pd2 = String(pact2.display || '').trim();
      const pfd2 = String(pact2['flex-direction'] || 'row').trim();
      const isFlexRowParent = (pd2 === 'flex' || pd2 === 'inline-flex') && (pfd2 === 'row' || pfd2 === 'row-reverse');
      if (!isFlexRowParent) {
        const aw2 = String(sample.css?.width || '').trim();
        const pxw = pxVal(aw2);
        const pctw = aw2.match(/^(-?[\d.]+)%$/);
        const msum = (pxVal(act['margin-left'] || '') || 0) + (pxVal(act['margin-right'] || '') || 0);
        if (pxw !== null && pxw > 0) p.width = tSize(pxw);
        else if (pctw && msum > 0) {
          // Authored % width plus horizontal margins overflows the same
          // way the default does - shrink by the margins instead.
          p.width = {$$type: 'size', value: {size: `calc(${pctw[1]}% - ${Math.round(msum * 100) / 100}px)`, unit: 'custom'}};
        }
        else if (pctw) p.width = tSize(parseFloat(pctw[1]), '%');
        else {
          const prect2 = parentIdx2 !== null && parentIdx2 !== undefined ? sampleAt(parentIdx2, g)?.rect : null;
          if (prect2 && r.w < prect2.w - 1 && msum > 0) {
            p.width = {$$type: 'size', value: {size: `calc(100% - ${Math.round(msum * 100) / 100}px)`, unit: 'custom'}};
          }
        }
      }
    }
  }
  return p;
}
function sameProps(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** local style object (desktop base + differing tablet/mobile variants) */
function localStyle(idx, kind, styleId) {
  const base = propsFor(idx, 'desktop', kind);
  const variants = [{meta: {breakpoint: 'desktop', state: null}, props: base, custom_css: null}];
  const groupProps = [];
  for (const g of ['tablet', 'mobile']) {
    if (!widthForGroup[g]) continue;
    groupProps.push({group: g, props: propsFor(idx, g, kind)});
  }
  // Cascade-safe emission (Runde 41): dedupe against the effective wider
  // variant, not the desktop base - a restamp equal to base must still emit
  // when an intermediate variant differs (overtake tablet footer leaked
  // into mobile, +1854px). See cascadeVariantEmission in lib/v4-props.mjs.
  for (const {group, props} of cascadeVariantEmission(base, groupProps)) {
    variants.push({meta: {breakpoint: group, state: null}, props, custom_css: null});
  }
  // Delta-cascade resets (Runde 41): variants are cascades - a prop the
  // desktop base sets but this group does not would inherit at this
  // breakpoint. Measured leaks: grid-row span 2 (bento-main mobile
  // +174px), margin (hero section 10px desktop margin shifted every
  // mobile box +10px - dimsOf returns null for all-zero margins so the
  // variant omits it), calc-custom block widths, min-height pins.
  // Reset each to its neutral value.
  for (const v of variants.slice(1)) {
    for (const k of ['grid-row', 'grid-column']) {
      if (base[k] && !v.props[k]) v.props[k] = {$$type: 'span', value: 'auto'};
    }
    if (base.margin && !v.props.margin) v.props.margin = tDims([0, 0, 0, 0]);
    if (base.width?.value?.unit === 'custom' && !v.props.width) v.props.width = tSize(100, '%');
    if (base['min-height'] && !v.props['min-height']) v.props['min-height'] = tSize(0);
  }
  // Span-restricted elements (Runde 37) must keep their variants even with
  // an empty desktop base - the display:none stamps live in them.
  const span = variantSpanOf(idx);
  if (variants.length === 1 && !Object.keys(base).length && !span) return null;
  const id = styleId;
  return {id, type: 'class', label: 'Base', variants};
}

// ---- tree walking -------------------------------------------------------------
const report = {mapped: [], fallbacks: [], variablesPlan: {colors: {}, fonts: {}}};
// Deduped background-fallback reporter (r72): boxProps runs per breakpoint
// group, so identical notes must land once per tree node.
const bgFallbackSeen = new Set();
const bgFallbackFor = idx => msg => {
  const k = `${idx}|${msg}`;
  if (bgFallbackSeen.has(k)) return;
  bgFallbackSeen.add(k);
  report.fallbacks.push(`tree ${idx}: ${msg}`);
};
let seq = 0;
const elId = idx => `v4-${idx}`;
function registerVars(props) {
  for (const v of Object.values(props || {})) {
    if (v?.$$type === 'color' && !colorVars[v.value]) report.variablesPlan.colors[v.value] = `c-${v.value.slice(1)}`;
    if (v?.$$type === 'string' && props['font-family'] === v) { /* handled below */ }
  }
}
function noteFont(fam) {
  if (fam && !fontVars[fam]) report.variablesPlan.fonts[fam] = `f-${fam.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}
const hasElementChildren = n => (n.children || []).some(c => tree[c] && !['script', 'style', 'template'].includes(tree[c].tag));
const subtreeHasTag = (i, tags) => {
  const stack = [i];
  while (stack.length) {
    const n = tree[stack.pop()];
    if (!n) continue;
    if (tags.includes(n.tag)) return true;
    for (const c of n.children || []) stack.push(c);
  }
  return false;
};
// ---- V4 native forms (Runde 41) ---------------------------------------------
// A <form> with real field nodes becomes an e-form element; its fields
// become e-form-* primitives (probe #4779: server-validated, renders a
// wired <form> with input name/id from _cssid and label for=input-id). A
// fieldless form stays a container (V3 rule). Field mapping decisions live
// in lib/v4-props.mjs (unit-tested); this is the tree-walk glue.
let formFieldCounter = 0;
const FORM_FIELD_TAGS = ['input', 'select', 'textarea'];
const FORM_SKIP_TEXT_TAGS = ['select', 'textarea', 'input', 'option', 'button'];
function countFormFields(idx) {
  let count = 0;
  const walk = i => {
    const n = tree[i];
    if (!n) return;
    if (FORM_FIELD_TAGS.includes(n.tag) && String(n.attrs?.type || '').toLowerCase() !== 'hidden') count++;
    for (const c of n.children || []) walk(c);
  };
  walk(idx);
  return count;
}
function firstLeafText(idx) {
  let found = '';
  const dfs = i => {
    if (found) return;
    const n = tree[i];
    if (!n || FORM_SKIP_TEXT_TAGS.includes(n.tag)) return;
    if (!(n.children || []).length) {
      const t = (n.text || '').replace(/\s+/g, ' ').trim();
      if (t) found = t;
      return;
    }
    for (const c of n.children || []) dfs(c);
  };
  dfs(idx);
  return found;
}
const labelForCache = new Map();
function labelTextForField(idx) {
  let p = tree[idx]?.parent;
  let guard = 0;
  while (p !== null && p !== undefined && guard++ < 8) {
    if (tree[p]?.tag === 'label') return firstLeafText(p);
    p = tree[p]?.parent;
  }
  let formIdx = -1;
  p = tree[idx]?.parent;
  guard = 0;
  while (p !== null && p !== undefined && guard++ < 12) {
    if (tree[p]?.tag === 'form') { formIdx = p; break; }
    p = tree[p]?.parent;
  }
  if (formIdx < 0) return '';
  if (!labelForCache.has(formIdx)) {
    const map = new Map();
    const walk = i => {
      const n = tree[i];
      if (!n) return;
      if (n.tag === 'label' && n.attrs?.for) map.set(n.attrs.for, firstLeafText(i) || (n.text || '').replace(/\s+/g, ' ').trim());
      for (const c of n.children || []) walk(c);
    };
    walk(formIdx);
    labelForCache.set(formIdx, map);
  }
  return labelForCache.get(formIdx).get(tree[idx]?.attrs?.id || '') || '';
}
function isFormSubmitNode(n) {
  return n.tag === 'button' || (n.tag === 'input' && ['submit', 'button', 'image'].includes(String(n.attrs?.type || '').toLowerCase()));
}
function formFieldsInSubtree(idx) {
  const out = [];
  const walk = i => {
    const n = tree[i];
    if (!n) return;
    if (isFormSubmitNode(n)) { out.push(i); return; }
    if (FORM_FIELD_TAGS.includes(n.tag) && String(n.attrs?.type || '').toLowerCase() !== 'hidden') { out.push(i); return; }
    for (const c of n.children || []) walk(c);
  };
  for (const c of tree[idx]?.children || []) walk(c);
  return out;
}
function textLeafHtml(n) {
  // inner HTML without block wrappers (praxis Fehler 4: no <p> inside e-paragraph)
  let html = String(n.html || '').trim();
  if (!html) html = String(n.text || '').replace(/\s+/g, ' ').trim();
  return html.replace(/^\s*<p[^>]*>/i, '').replace(/<\/p>\s*$/i, '');
}
function pseudoDotData(idx) {
  // Inline-block painted ::before dot geometry (golfclub status rows).
  // Atomic styles have no pseudo channel and the escaped-html sanitizer
  // strips inline style attributes (measured live: dot span rendered at
  // 0px width), so the dot becomes a real flex item next to the text -
  // see the text-leaf branch in buildNode.
  const pb = sampleAt(idx, 'desktop')?.pseudoBoxBefore;
  if (!pb) return null;
  const disp = String(pb.display || '').trim();
  if (disp !== 'inline-block' && disp !== 'inline') return null;
  const w = pxVal(pb.width || ''), h = pxVal(pb.height || '');
  const bg = String(pb.backgroundColor || '');
  if (!(w > 0) || !(h > 0) || !bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') return null;
  return {w, h, bg, rad: String(pb.borderTopLeftRadius || '0px'), mr: pxVal(pb.marginRight || '')};
}
function subtreeHasHeading(idx) {
  const stack = [idx];
  while (stack.length) {
    const c = stack.pop();
    const cn = tree[c];
    if (!cn) continue;
    if (/^h[1-6]$/.test(cn.tag)) return true;
    for (const ch of cn.children || []) stack.push(ch);
  }
  return false;
}
function isTextLeaf(n) {
  if (!hasElementChildren(n)) return !!(n.text || '').trim();
  // Framer/RichText leaves: element children are inline-only (span/a/em/strong…)
  const INLINE = new Set(['span', 'a', 'em', 'strong', 'b', 'i', 'u', 's', 'small', 'sub', 'sup', 'br', 'svg', 'use', 'path']);
  if (!(n.children || []).every(c => INLINE.has(tree[c]?.tag))) return false;
  // A text leaf must never swallow a real heading: Framer brand anchors
  // (logo-mark <a> wrapping an SVG div + a RichText <h3>) satisfy the
  // inline test (only <a> children) but flattening them into a paragraph
  // deletes the heading element (chocolate desktop: "Astra" h3 missing,
  // gate FAIL - a heading inside a paragraph is also invalid HTML).
  const idx = tree.indexOf(n);
  return idx === -1 || !subtreeHasHeading(idx);
}
const BLOCK_TAGS = new Set(['div', 'section', 'article', 'header', 'footer', 'main', 'nav', 'ul', 'ol', 'li', 'form', 'table', 'figure', 'blockquote', 'details', 'dialog', 'aside', 'fieldset']);

function buildNode(idx, depth, inNav = false, inForm = false) {
  const n = tree[idx];
  if (!n) return null;
  const tag = n.tag;
  const styleId = `s-${idx}`;
  const mk = (elType, widgetType, settings, kind, extraProps = {}, styleIdOverride = null) => {
    const sid = styleIdOverride || styleId;
    const style = localStyle(idx, kind, sid);
    const props = style ? style.variants[0].props : {};
    registerVars(props);
    const famSrc = firstFamily(actOf(idx, 'desktop')['font-family']);
    if (famSrc && famSrc !== 'inherit') noteFont(famSrc);
    const el = widgetType
      ? {id: elId(idx), elType: 'widget', widgetType, settings, elements: []}
      : {id: elId(idx), elType, settings, elements: []};
    if (style) {
      el.settings.classes = {$$type: 'classes', value: [sid]};
      el.styles = {[sid]: style};
    } else {
      // No computed props at any group (e.g. mobile-variant images without a
      // desktop sample): still emit an (empty) local class - a class-less
      // element fails the tree gate, and the img fill-sizing merge needs a
      // styles object to land on (chocolate V4: 16 unstyled e-images).
      const emptyStyle = {id: sid, type: 'class', label: 'Base', variants: [{meta: {breakpoint: 'desktop', state: null}, props: {}, custom_css: null}]};
      el.settings.classes = {$$type: 'classes', value: [sid]};
      el.styles = {[sid]: emptyStyle};
    }
    // Source element id -> _cssid (probe-verified: renders as the DOM id;
    // without it in-page anchors like #hero/#platzstatus die - the rendered
    // gate flagged #hero on the first V4 golfclub apply).
    const srcId = typeof n.attrs?.id === 'string' && /^[A-Za-z][\w-]*$/.test(n.attrs.id) ? n.attrs.id : null;
    if (srcId) el.settings._cssid = tStr(srcId);
    Object.assign(el, extraProps);
    report.mapped.push({idx, tag, to: widgetType || elType});
    return el;
  };

  // headings
  if (/^h[1-6]$/.test(tag)) {
    // Inline-span divergence split (Runde 44): a descendant whose
    // font-size/display diverges per breakpoint (golfclub .club-name
    // 79.7px/block at tablet, 51.9px/block at mobile vs root 221/144px)
    // cannot ride the heading string - atomic styles have no span
    // channel and inline styles are sanitized away (probed: unreferenced
    // span styles never generate). Split into a flex wrap: divergent
    // span as its own paragraph block (own typo samples) + rest as the
    // heading; row where the span is inline, column where it is block.
    // Positioning migrates to the wrap; the rest heading keeps the tag
    // (H1 count unchanged). Bail-out to the plain heading on any mismatch.
    const INLINE3 = ['span', 'a', 'em', 'strong', 'b', 'i', 'u', 'small', 'sup', 'sub'];
    let divChild = null;
    const findDiv = (i2, depth) => {
      if (divChild !== null || depth > 3) return;
      for (const c of tree[i2]?.children || []) {
        const cn = tree[c];
        if (cn && INLINE3.includes(cn.tag)) {
          let div = false;
          for (const g of ['desktop', 'tablet', 'mobile']) {
            if (!widthForGroup[g] && g !== 'desktop') continue;
            const fs = pxVal(actOf(c, g)['font-size'] || ''), rfs = pxVal(actOf(idx, g)['font-size'] || '');
            if (fs !== null && rfs !== null && Math.abs(fs - rfs) > 0.5) { div = true; break; }
            if (g !== 'desktop' && String(actOf(c, g).display || '').trim() !== String(actOf(c, 'desktop').display || '').trim()) { div = true; break; }
          }
          if (div) { divChild = c; return; }
        }
        findDiv(c, depth + 1);
        if (divChild !== null) return;
      }
    };
    findDiv(idx, 0);
    if (divChild !== null) {
      const spanNode = tree[divChild];
      const spanText = String(spanNode.text || '').replace(/\s+/g, ' ').trim();
      const fullHtml = textLeafHtml(n);
      let restHtml = null;
      if (spanText) {
        const esc = spanText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`<${spanNode.tag}\\b[^>]*>${esc}</${spanNode.tag}>`, 'i');
        if (re.test(fullHtml)) restHtml = fullHtml.replace(re, '').replace(/\s+/g, ' ').trim();
      }
      if (restHtml && spanText) {
        const headText = String(n.text || '').replace(/\s+/g, ' ').trim();
        const spanFirst = headText.indexOf(spanText) <= headText.length / 2;
        // Accessible-name repair: the split leaves two visual blocks, but the
        // heading must stay ONE semantic heading with the full source text
        // (screen readers + the breakpoint gate's aria-label fallback).
        const attrKv = (key, value) => ({$$type: 'key-value', value: {key: {$$type: 'string', value: key}, value: {$$type: 'string', value}}});
        const restAttrs = {$$type: 'attributes', value: [attrKv('aria-label', headText)]};
        const restEl = mk(null, 'e-heading', {tag: tStr(tag), title: tEscaped(restHtml), link: tLinkEmpty(), attributes: restAttrs}, 'text', {}, `${styleId}r`);
        restEl.id = `${elId(idx)}r`;
        const spanStyleId = `${styleId}s`;
        let spanStyle = localStyle(divChild, 'text', spanStyleId);
        if (!spanStyle) spanStyle = {id: spanStyleId, type: 'class', label: 'Base', variants: [{meta: {breakpoint: 'desktop', state: null}, props: {}, custom_css: null}]};
        const spanAttrs = {$$type: 'attributes', value: [attrKv('aria-hidden', 'true')]};
        const spanEl = {
          id: `${elId(idx)}s`, elType: 'widget', widgetType: 'e-paragraph',
          settings: {paragraph: tEscaped(spanText), tag: tStr('p'), link: tLinkEmpty(), attributes: spanAttrs, classes: {$$type: 'classes', value: [spanStyleId]}},
          elements: [],
          styles: {[spanStyleId]: spanStyle},
        };
        registerVars(spanStyle.variants[0]?.props || {});
        const wrapStyleId = `${styleId}w`;
        const posKeys = ['position', 'inset-block-start', 'inset-inline-start', 'inset-inline-end', 'inset-block-end', 'transform', 'z-index'];
        const sibs = tree[spanNode.parent]?.children || [];
        const restNodeIdx = sibs.find(s => s !== divChild && INLINE3.includes(tree[s]?.tag)) ?? null;
        const wrapVariants = ['desktop', 'tablet', 'mobile'].filter(g => g === 'desktop' || widthForGroup[g]).map(g => {
          const rv = (restEl.styles?.[`${styleId}r`]?.variants || []).find(v => v.meta.breakpoint === g) || (restEl.styles?.[`${styleId}r`]?.variants || [])[0];
          const props = {display: tStr('flex'), 'flex-wrap': tStr('nowrap')};
          for (const k of posKeys) if (rv?.props?.[k]) props[k] = rv.props[k];
          const sDisp = String(actOf(divChild, g).display || '').trim();
          const isCol = sDisp === 'block' || sDisp === 'flex';
          props['flex-direction'] = tStr(isCol ? 'column' : 'row');
          // No align-items baseline: the atomic enum rejects 'baseline'
          // (server-probed 12.12.2026) - stretch default aligns the row
          // items' boxes; same-line typos share the row height anyway.
          const sr = sampleAt(divChild, g)?.rect;
          const rr2 = restNodeIdx !== null ? sampleAt(restNodeIdx, g)?.rect : null;
          let gapv = 0;
          if (sr && rr2) gapv = isCol
            ? (spanFirst ? rr2.y - (sr.y + sr.h) : sr.y - (rr2.y + rr2.h))
            : (spanFirst ? rr2.x - (sr.x + sr.w) : sr.x - (rr2.x + rr2.w));
          props.gap = tSize(Math.max(0, Math.round(gapv * 100) / 100));
          return {meta: {breakpoint: g, state: null}, props, custom_css: null};
        });
        const wrap = {
          id: `${elId(idx)}w`, elType: 'e-flexbox',
          settings: {tag: tStr('div'), link: tLinkEmpty(), classes: {$$type: 'classes', value: [wrapStyleId]}},
          elements: spanFirst ? [spanEl, restEl] : [restEl, spanEl],
          styles: {[wrapStyleId]: {id: wrapStyleId, type: 'class', label: 'Base', variants: wrapVariants}},
        };
        const rst = restEl.styles?.[`${styleId}r`];
        if (rst) for (const v of rst.variants) { for (const k of [...posKeys, 'width']) delete v.props[k]; }
        report.fallbacks.push(`heading tree ${idx}: inline span divergence split into wrap (span block + rest heading)`);
        return wrap;
      }
    }
    const settings = {tag: tStr(tag), title: tEscaped(textLeafHtml(n)), link: tLinkEmpty()};
    return mk(null, 'e-heading', settings, 'text');
  }
  // images
  if (tag === 'img') {
    const src = n.attrs?.src || '';
    const mapped = project.images?.[src];
    const attId = mapped?.attachment_id ? Number(mapped.attachment_id) : null;
    let image;
    if (attId) image = {$$type: 'image', value: {src: {$$type: 'image-src', value: {id: {$$type: 'image-attachment-id', value: attId}}}}};
    else {
      report.fallbacks.push(`image tree ${idx}: no attachment_id for "${src}" in project.json (sideload first - import-media.mjs)`);
      image = {$$type: 'image', value: {src: {$$type: 'image-src', value: {id: {$$type: 'image-attachment-id', value: 0}}}}};
    }
    const settings = {image, link: tLinkEmpty()};
    const el = mk(null, 'e-image', settings, 'box');
    // Fill sizing (ground truth #3226 bg image): without width/height 100%
    // an absolutely-positioned hero <img> renders at natural size in a
    // corner. Flow images only get the fill when large or object-fit cover
    // (small icons/logos keep their natural size).
    const imgAct = actOf(idx, 'desktop');
    const rect = sampleAt(idx, 'desktop')?.rect;
    const fillProps = {};
    fillProps.width = tSize(100, '%');
    // object-fit 'fill' is the DEFAULT rendering, not fill intent (Runde 43):
    // small absolute decorations must not become 100%x100% section fills.
    const fitIntent = objectFitFillIntent(imgAct['object-fit']);
    if (String(imgAct.position || '').trim() === 'absolute' && fitIntent) {
      fillProps.height = tSize(100, '%');
      fillProps['object-fit'] = tStr(imgAct['object-fit']);
    }
    // Size-based fill intent for absolute imgs only when the rect actually
    // covers the parent box (hero layers); a 389px decoration inside a
    // 1440px section is not a fill layer (Runde 43, MN #225).
    const parentRect0 = tree[idx]?.parent !== null && tree[idx]?.parent !== undefined ? sampleAt(tree[idx].parent, 'desktop')?.rect : null;
    const rectFillsParent = !!(rect && parentRect0 && Math.abs(rect.w - parentRect0.w) <= 2 && Math.abs(rect.h - parentRect0.h) <= 2);
    const wantFill = fitIntent || (rect && rect.w >= 300 && (String(imgAct.position || '').trim() !== 'absolute' || rectFillsParent));
    // Absolute-fill ancestor inheritance: a <figure class="photo"> wrapper
    // (position:absolute inset:0, single <img> child) is hoisted away by the
    // single-child promotion in collect(), leaving the img static in the
    // flex flow - it then starves its overlay siblings (golfclub #422/#512:
    // headings squeezed to 0px). If an ancestor with the img's own rect is
    // absolutely positioned, the img itself becomes the fill layer.
    let absAnc = null;
    const absAncByGroup = {};
    // The ancestor chain must be evaluated PER GROUP: variant copies have
    // 0x0 desktop rects, and the desktop-only chain stops at the first
    // mismatched ancestor - tablet/mobile copies then never inherit the
    // absolute fill (chocolate: 756x322 box became an 802px natural image).
    for (const g of ['desktop', 'tablet', 'mobile']) {
      const gRect = sampleAt(idx, g)?.rect;
      if (!gRect || !(gRect.w > 0) || String(actOf(idx, g).position || '').trim() === 'absolute') continue;
      const chain = [];
      let pIdx = tree[idx]?.parent;
      while (pIdx !== null && pIdx !== undefined) {
        const pSample = sampleAt(pIdx, g);
        const pCss = pSample?.css || {};
        chain.push({
          rectW: pSample?.rect?.w || 0,
          rectH: pSample?.rect?.h || 0,
          position: actOf(pIdx, g).position,
          cssTop: pCss.top,
          cssLeft: pCss.left,
        });
        pIdx = tree[pIdx]?.parent;
      }
      absAncByGroup[g] = absFillFromChain(chain, gRect);
      if (!absAnc && absAncByGroup[g]) absAnc = absAncByGroup[g];
    }
    if (absAnc) {
      fillProps.position = tStr('absolute');
      fillProps['inset-block-start'] = tSize(absAnc.top);
      fillProps['inset-inline-start'] = tSize(absAnc.left);
      fillProps.height = tSize(100, '%');
      if (fitIntent) fillProps['object-fit'] = tStr(imgAct['object-fit']);
      // Rect-size pins per group: when the absolute wrapper was hoisted
      // away the img must take the wrapper's measured box size, otherwise
      // it renders at natural size inside the (relative) frame container
      // (chocolate cards: 756x322 source box became a 756x802 image,
      // +480px per card at tablet/mobile). The pinned group is the
      // ancestor chain's rect in that group's sample - and only groups
      // whose own chain resolved an absolute ancestor get a pin.
      for (const g of ['desktop', 'tablet', 'mobile']) {
        if (!absAncByGroup[g]) continue;
        const gRect = sampleAt(idx, g)?.rect;
        const byGroup = {};
        byGroup[g] = {width: gRect?.w || 0, height: gRect?.h || 0};
        fillProps[`__pin_${g}`] = byGroup;
      }
    }
    // Degenerate-rect pin (Runde 42, MN smiley img measured 0x89): folded
    // into the same per-group __pin_ machinery as the absolute-fill case
    // below - without it the img renders at natural size (459x459).
    const degenPins = {};
    {
      const pIdx0 = tree[idx]?.parent;
      for (const g of ['desktop', 'tablet', 'mobile']) {
        const gr = sampleAt(idx, g)?.rect;
        const pr = pIdx0 !== null && pIdx0 !== undefined ? sampleAt(pIdx0, g)?.rect : null;
        if (!gr || !pr) continue;
        const pin = degenerateImgPin({rectW: gr.w, rectH: gr.h, parentRectW: pr.w, parentRectH: pr.h});
        if (pin) degenPins[g] = pin;
      }
      // Small absolute decorations without fill intent (Runde 43, MN
      // cookie/strawberry imgs): pin their measured rect per group instead
      // of leaving them at natural size inside the section.
      if (!wantFill && !absAnc) {
        for (const g of ['desktop', 'tablet', 'mobile']) {
          if (!widthForGroup[g] || degenPins[g]) continue;
          if (String(actOf(idx, g).position || '').trim() !== 'absolute') continue;
          const gr = sampleAt(idx, g)?.rect;
          if (gr && gr.w > 0 && gr.h > 0) {
            degenPins[g] = {width: Math.round(gr.w * 100) / 100, height: Math.round(gr.h * 100) / 100};
          }
        }
      }
      // Groups without a resolved pin (parent box 0x0 there - the element
      // is invisible in source at that breakpoint) inherit the resolved
      // pin instead of the baseline width:100%, which would explode the
      // moment the wrapper renders at that breakpoint (MN #155 tablet).
      if (Object.keys(degenPins).length) {
        const fbPin = degenPins.desktop || degenPins[Object.keys(degenPins)[0]];
        for (const g of ['desktop', 'tablet', 'mobile']) {
          if (widthForGroup[g] && !degenPins[g]) degenPins[g] = fbPin;
        }
      }
      for (const g of Object.keys(degenPins)) fillProps[`__pin_${g}`] = {[g]: degenPins[g]};
    }
    const hasFillPins = wantFill || absAnc || Object.keys(degenPins).length > 0;
    // Fill props land in EVERY breakpoint variant, not just desktop:
    // span-stamped images (mobile/tablet variant copies) carry per-group
    // variants whose props would otherwise lack the 100% sizing and render
    // at natural size (chocolate tablet cards: 322px source box became an
    // 802px natural image, +480px per card).
    // Variant-suppression guard (Runde 41): localStyle drops breakpoint
    // variants whose propsFor output equals the desktop base - but the
    // fill pins are per-group rects, so a suppressed mobile variant
    // inherits the DESKTOP px pin (golfclub bento-main: 697px image at a
    // 390px viewport, measured live). Force variants for every group that
    // resolved an absolute-fill ancestor.
    if (hasFillPins && el.styles?.[styleId]) {
      for (const g of ['desktop', 'tablet', 'mobile']) {
        if ((!absAncByGroup[g] && !degenPins[g]) || !widthForGroup[g]) continue;
        if (!el.styles[styleId].variants.some(v => v.meta.breakpoint === g)) {
          el.styles[styleId].variants.push({meta: {breakpoint: g, state: null}, props: propsFor(idx, g, 'box'), custom_css: null});
        }
      }
    }
    if (hasFillPins && el.styles) {
      for (const v of el.styles[styleId].variants) {
        const bp = v.meta.breakpoint;
        const props = {...fillProps};
        // Per-group rect pins for the absolute-fill case (see above): the
        // fillProps carry __pin_<group> markers that must not reach the
        // tree - convert them into width/height of THIS variant only.
        for (const k of Object.keys(props)) {
          if (k.startsWith('__pin_')) {
            const pin = props[k][k.slice(6)];
            delete props[k];
            if (k.slice(6) === bp && pin && pin.width > 0 && pin.height > 0) {
              props.width = tSize(Math.round(pin.width * 100) / 100);
              props.height = tSize(Math.round(pin.height * 100) / 100);
              props['max-width'] = tSize(Math.round(pin.width * 100) / 100);
              props['max-height'] = tSize(Math.round(pin.height * 100) / 100);
            }
          }
        }
        Object.assign(v.props, props);
      }
    }
    return el;
  }
  // svg-only leaves (inline svg code without element children)
  if (!hasElementChildren(n) && (n.html || '').includes('<svg') && !(n.text || '').trim()) {
    const url = project.images?.[`inline-svg-tree-${idx}`]?.url;
    if (url) {
      const settings = {svg: {$$type: 'svg-src', value: {id: null, url: {$$type: 'url', value: url}}}, link: tLinkEmpty()};
      return mk(null, 'e-svg', settings, 'box');
    }
    report.fallbacks.push(`svg tree ${idx}: inline <svg> has no sideloaded attachment URL in project.json - element skipped (media step for svg files needed)`);
    return null;
  }
  if (tag === 'hr') return mk(null, 'e-divider', {}, 'box');
  // Never-visible subtrees (closed <details> flyouts, popovers, hidden
  // variant shells) stay out entirely - V4 has no interaction to open them
  // in v1; rendering them visible broke the golfclub header (flyout link
  // boxes stacked in the bar). display:none at EVERY captured group is the
  // gate; a node hidden at one breakpoint (variant copy) is kept.
  if (widths.length && ['desktop', 'tablet', 'mobile'].every(g => !widthForGroup[g] || String(actOf(idx, g).display || '').trim() === 'none')) {
    report.fallbacks.push(`tree ${idx} <${tag}>: display:none at all breakpoints (closed details/popover) - skipped in V4 v1`);
    return null;
  }
  // Native V4 forms (Runde 41): fields inside a form become e-form-*
  // primitives; the form element itself is built in the container path
  // below (elType e-form) when it carries real field nodes.
  const act = actOf(idx, 'desktop');
  const nativeForm = tag === 'form' && countFormFields(idx) > 0;
  if (inForm && FORM_FIELD_TAGS.includes(tag) && !isFormSubmitNode(n)) {
    const cssid = formFieldCssId({id: n.attrs?.id, name: n.attrs?.name, labelText: labelTextForField(idx)}, formFieldCounter++);
    const KNOWN_TYPES = ['text', 'email', 'tel', 'url', 'search', 'password', 'number', 'date', 'time', 'file', 'checkbox', 'radio', 'hidden'];
    if (tag === 'input' && n.attrs?.type && !KNOWN_TYPES.includes(String(n.attrs.type).toLowerCase())) {
      report.fallbacks.push(`input tree ${idx}: unknown type "${n.attrs.type}" - mapped to e-form-input type=text`);
    }
    const attrs = {...(n.attrs || {})};
    if (tag === 'textarea' && !attrs.rows) {
      const th = sampleAt(idx, 'desktop')?.rect?.h || sampleAt(idx, 'mobile')?.rect?.h || 0;
      if (th >= 120) attrs.rows = 5;
    }
    if (attrs.required === undefined && attrs['aria-required'] === 'true') attrs.required = true;
    const {widgetType, settings} = formFieldWidget(tag, attrs, cssid);
    if (tag === 'select') {
      const opts = [];
      const collectOpts = oi => {
        const on = tree[oi];
        if (!on) return;
        if (on.tag === 'option') {
          const lab = (on.attrs?.label || on.text || on.attrs?.value || '').trim();
          if (lab) opts.push({label: lab, value: (on.attrs?.value || lab).trim(), selected: 'selected' in (on.attrs || {})});
        }
        for (const c of on.children || []) collectOpts(c);
      };
      for (const c of n.children || []) collectOpts(c);
      if (opts.length) {
        settings.options = selectOptionsProps(opts);
        const sel = opts.find(o => o.selected);
        if (sel) {
          settings.value = {$$type: 'string', value: sel.value};
          settings['has-default-value'] = {$$type: 'boolean', value: true};
        }
      } else {
        report.fallbacks.push(`select tree ${idx}: no <option> children in inventory - options empty`);
      }
    }
    const el = mk(null, widgetType, settings, 'text');
    const box = boxProps(act, sampleAt(idx, 'desktop')?.css || {}, bgFallbackFor(idx));
    if (el.styles && Object.keys(box).length) Object.assign(el.styles[styleId].variants[0].props, box);
    return el;
  }
  if (inForm && tag === 'label') {
    const lt = firstLeafText(idx);
    const wrapped = formFieldsInSubtree(idx);
    if (lt && wrapped.length) {
      const firstField = tree[wrapped[0]];
      const firstCssid = formFieldCssId({id: firstField.attrs?.id, name: firstField.attrs?.name, labelText: lt}, formFieldCounter);
      const labEl = mk(null, 'e-form-label', formLabelProps(lt, firstCssid), 'text');
      labEl.id = `${elId(idx)}l`;
      const fieldEls = wrapped.map(fi => buildNode(fi, depth + 1, false, true)).filter(Boolean);
      if (subtreeHasTag(idx, ['img', 'svg'])) {
        report.fallbacks.push(`label tree ${idx}: media inside the wrapped label is not carried by e-form-label - verify the rendered field`);
      }
      const wrapDisp = String(act.display || '').trim();
      const wrap = mk(wrapDisp === 'flex' || wrapDisp === 'inline-flex' || wrapDisp === 'grid' ? 'e-flexbox' : 'e-div-block', null, {tag: tStr('div'), link: tLinkEmpty()}, 'container');
      wrap.elements = [labEl, ...fieldEls];
      return wrap;
    }
    if (!wrapped.length && (lt || n.attrs?.for)) {
      const inputId = n.attrs?.for ? formFieldCssId({id: n.attrs.for}, formFieldCounter) : '';
      return mk(null, 'e-form-label', formLabelProps(lt || (n.text || '').trim(), inputId), 'text');
    }
    // Textless wrapping label (placeholder-only field): fall through to the
    // container path so the wrapped field still builds (no phantom row).
  }
  if (inForm && isFormSubmitNode(n) && !(tag === 'button' && String(n.attrs?.type || '').toLowerCase() === 'reset')) {
    const btext = (n.text || '').trim() || (n.attrs?.value || '').trim();
    const settings = formSubmitProps(btext);
    if (!btext) {
      settings.attributes = {$$type: 'attributes', value: [{$$type: 'key-value', value: {key: {$$type: 'string', value: 'aria-label'}, value: {$$type: 'string', value: 'Submit'}}}]};
      report.fallbacks.push(`submit tree ${idx}: button without text (icon-only) - e-form-submit-button text empty, aria-label set`);
    }
    const el = mk(null, 'e-form-submit-button', settings, 'text');
    const box = boxProps(act, sampleAt(idx, 'desktop')?.css || {}, bgFallbackFor(idx));
    if (el.styles && Object.keys(box).length) Object.assign(el.styles[styleId].variants[0].props, box);
    return el;
  }
  // button-like anchors/leaves
  // Anchors inside <nav> never become buttons (nav links carry padding too:
  // golfclub's 19 flyout links rendered as dark pill buttons in the header).
  const looksButton = !inNav && (tag === 'button' || (tag === 'a' && ((pxVal(act['padding-top'] || '') || 0) > 4 || /(btn|cta|button)/i.test(n.attrs?.class || ''))));
  if (looksButton && isTextLeaf(n) && !subtreeHasTag(idx, ['img', 'video'])) {
    const settings = {
      text: tEscaped(textLeafHtml(n)),
      link: tLink(tag === 'a' ? (n.attrs?.href || '') : ''),
      tag: tStr(tag === 'a' ? 'a' : 'button'),
    };
    const el = mk(null, 'e-button', settings, 'text');
    // button chrome props (padding/bg/radius) live in boxProps but kind text
    // skips them: merge box props into the local style when present.
    const box = boxProps(act, sampleAt(idx, 'desktop')?.css || {}, bgFallbackFor(idx));
    if (el.styles && Object.keys(box).length) Object.assign(el.styles[styleId].variants[0].props, box);
    return el;
  }
  // navs/tables/videos stay container recursion in V4 (no native atomic
  // equivalents); a fieldless form joins them. Children stay editable.
  if (['nav', 'table', 'video'].includes(tag) || (tag === 'form' && !nativeForm)) {
    report.fallbacks.push(tag === 'form'
      ? `form tree ${idx}: no field nodes in inventory - built as container, not an e-form (capture after interaction if fields are JS-generated)`
      : `${tag} tree ${idx}: V4 has no native equivalent yet - built as container (children preserved)`);
  }
  // text leaves (p and inline-rich divs)
  if ((!BLOCK_TAGS.has(tag) || isTextLeaf(n)) && isTextLeaf(n) && !subtreeHasTag(idx, ['img', 'video', 'svg'])) {
    // Wrapped-anchor button chrome (Runde 42): Framer nests the painted
    // pill <a> inside a text-leaf wrapper div - flattening to a paragraph
    // kept the raw anchor HTML but lost the pill chrome entirely
    // (curevanta hero buttons rendered text-only). Route to e-button with
    // the anchor's computed chrome when the leaf wraps exactly one
    // painted anchor.
    const anchorKidIdx = (n.children || []).length === 1 ? (n.children || [])[0] : null;
    const anchorKid = anchorKidIdx !== null ? tree[anchorKidIdx] : null;
    if (anchorKid && anchorKid.tag === 'a') {
      const aAct = actOf(anchorKidIdx, 'desktop');
      const aBg = aAct['background-color'] || '';
      const aRad = pxVal(aAct['border-top-left-radius'] || '');
      if (aBg && !isTransparent(aBg) && (aRad === null || aRad > 0)) {
        const btnText = String(anchorKid.text || n.text || '').replace(/\s+/g, ' ').trim();
        const el = mk(null, 'e-button', {text: tEscaped(btnText), link: tLink(anchorKid.attrs?.href || ''), tag: tStr('a')}, 'text');
        // Force breakpoint variants (Runde 43): a suppressed mobile
        // variant inherits tablet/desktop button props (min-height +
        // stretch row) and renders as a tall oval - emit per-group
        // variants from the wrapper sample like the fill-pin guard.
        if (el.styles?.[styleId]) {
          for (const g of ['tablet', 'mobile']) {
            if (!widthForGroup[g]) continue;
            if (!el.styles[styleId].variants.some(v => v.meta.breakpoint === g)) {
              el.styles[styleId].variants.push({meta: {breakpoint: g, state: null}, props: propsFor(idx, g, 'text'), custom_css: null});
            }
          }
        }
        // Chrome per variant (not desktop-only): the atomic button
        // stretches to container width in column layouts. Pinning the
        // capture rect width is font-labile (curevanta mobile anchor
        // measured 146px at capture vs 243px live - text width depends on
        // webfont arrival), so shrink-to-fit via align-self instead
        // (source computed width IS min-content), plus a min-height pin
        // from the anchor rect (icon circle drives source height).
        if (el.styles) for (const v of el.styles[styleId].variants) {
          const g = v.meta.breakpoint;
          Object.assign(v.props, boxProps(actOf(anchorKidIdx, g), sampleAt(anchorKidIdx, g)?.css || {}));
          const ar = sampleAt(anchorKidIdx, g)?.rect;
          if (ar && ar.h > 0) v.props['min-height'] = tSize(Math.round(ar.h * 100) / 100);
          if (g !== 'desktop') v.props['align-self'] = tStr('flex-start');
        }
        return el;
      }
    }
    const dot = pseudoDotData(idx);
    if (dot) {
      // Dot + text as a flex row (the dot is a real element - inline
      // styles are stripped by the escaped-html sanitizer, measured live).
      const para = mk(null, 'e-paragraph', {paragraph: tEscaped(textLeafHtml(n)), tag: tStr('p'), link: tLinkEmpty()}, 'text', {}, `${styleId}p`);
      para.id = `${elId(idx)}t`; // mk stamps elId(idx) on both wrap and para
      const radPct = String(dot.rad).match(/^(-?[\d.]+)%$/);
      const radPx = pxVal(dot.rad);
      const dotProps = {
        width: tSize(dot.w), height: tSize(dot.h),
        // Atomic base class forces min-width:30px + padding:10px on every
        // e-div-block (frontend base-desktop.css, live-probed 12.12.2026) -
        // an 8.47px dot renders 30x20 without these overrides.
        'min-width': tSize(0),
        padding: tDims([0, 0, 0, 0]),
        flex: {$$type: 'flex', value: {flexGrow: 0, flexShrink: 0, flexBasis: {$$type: 'size', value: {unit: 'auto', size: 0}}}},
        background: tBg(hexOf(dot.bg) || dot.bg),
      };
      if (radPct) dotProps['border-radius'] = tRadius([0, 0, 0, 0]) && {$$type: 'border-radius-v2', value: {'start-start': tSize(parseFloat(radPct[1]), '%'), 'start-end': tSize(parseFloat(radPct[1]), '%'), 'end-start': tSize(parseFloat(radPct[1]), '%'), 'end-end': tSize(parseFloat(radPct[1]), '%')}};
      else if (radPx) dotProps['border-radius'] = tRadius([radPx, radPx, radPx, radPx]);
      const dotEl = {
        id: `${elId(idx)}-dot`, elType: 'e-div-block',
        settings: {tag: tStr('div'), link: tLinkEmpty(), classes: {$$type: 'classes', value: [`${styleId}d`]}},
        elements: [],
        styles: {[`${styleId}d`]: {id: `${styleId}d`, type: 'class', label: 'Dot', variants: [{meta: {breakpoint: 'desktop', state: null}, props: dotProps, custom_css: null}]}},
      };
      registerVars(dotProps);
      const wrap = mk('e-flexbox', null, {tag: tStr('div'), link: tLinkEmpty()}, 'container');
      const wst = wrap.styles?.[styleId];
      if (wst) for (const v of wst.variants) {
        v.props.display = tStr('inline-flex');
        v.props['flex-direction'] = tStr('row');
        v.props['align-items'] = tStr('center');
        v.props['flex-wrap'] = tStr('nowrap');
        if (dot.mr) v.props.gap = tSize(dot.mr);
      }
      wrap.elements = [dotEl, para];
      return wrap;
    }
    const settings = {paragraph: tEscaped(textLeafHtml(n)), tag: tStr('p'), link: tLinkEmpty()};
    return mk(null, 'e-paragraph', settings, 'text');
  }
  // container path: flex/grid/block by computed display; flatten
  // display:contents and single-child wrappers (promote children).
  const disp = String(act.display || '').trim();
  const kids = [];
  // Closed-details signature (also used for the CB repair below): the
  // details box collapses to <= summary height at every MEASURED
  // breakpoint. V3-twin guards (r72, lib/v4-props isClosedDetailsSignature):
  // an `open` attribute disqualifies, and zero measured groups (no rects
  // at all) must not read as "closed" - the panel then stays visible
  // instead of being emptied on missing evidence.
  const summaryChild = tag === 'details' ? (tree[idx]?.children || []).find(c => tree[c]?.tag === 'summary') : undefined;
  const closedDetails = tag === 'details' && isClosedDetailsSignature({
    hasOpenAttr: 'open' in (tree[idx]?.attrs || {}),
    hasSummary: summaryChild !== undefined,
    measurements: ['desktop', 'tablet', 'mobile'].flatMap(g => {
      if (!widthForGroup[g]) return [];
      const dr = sampleAt(idx, g)?.rect, sr = sampleAt(summaryChild, g)?.rect;
      return dr && sr ? [{detailsH: dr.h, summaryH: sr.h}] : [];
    }),
  });
  const collect = (i, forceHidden = false) => {
    // V4 nav flyouts + closed <details> (Runde 41): panels have no
    // interaction widget in V4 yet - rendering them statically stacks dark
    // link boxes in the header bar (golfclub first V4 apply) or panel text
    // over glass cards (content-visibility hides the panel in source while
    // computed display stays block, so the never-visible gate misses it).
    // Panels are now BUILT but stamped display:none at every breakpoint:
    // preserved and editable (unhide in the editor when wiring a dropdown),
    // summary stays visible. forceHidden propagates through hoisted
    // wrappers so grandchildren of a hoisted panel stay hidden too.
    const navDetailsFlyout = inNav && tag === 'details';
    const stampHidden = el => {
      const walkEl = e => {
        for (const st of Object.values(e.styles || {})) for (const v of st.variants || []) v.props.display = tStr('none');
        for (const ch of e.elements || []) walkEl(ch);
      };
      walkEl(el);
    };
    for (const c of tree[i].children || []) {
      const panelChild = !forceHidden && (navDetailsFlyout || closedDetails) && tree[c]?.tag !== 'summary';
      const hidden = forceHidden || panelChild;
      if (panelChild) {
        report.fallbacks.push(navDetailsFlyout
          ? `nav details tree ${idx}: flyout panel preserved hidden in V4 (display:none at all breakpoints; no dropdown interaction widget yet) - unhide in editor to wire the flyout links`
          : `details tree ${idx}: closed at all breakpoints (box <= summary) - panel preserved hidden in V4 (display:none at all breakpoints)`);
      }
      const cn = tree[c];
      if (!cn) continue;
      const singleChildWrap = (cn.children || []).length === 1 && !['a', 'button', 'img', 'svg'].includes(cn.tag) && !hasElementChildren(tree[cn.children[0]] || {});
      // Framer ssr-variant wrappers are display:contents at their own group
      // and display:none at the others - hoisting would drop the hiding and
      // stack both variant copies (curevanta V4 mobile: 85 statt 56
      // Headings). shouldHoistWrapper keeps such wrappers as containers
      // whose style variants carry the per-group display.
      if (shouldHoistWrapper({
        displayByGroup: {desktop: actOf(c, 'desktop').display, tablet: actOf(c, 'tablet').display, mobile: actOf(c, 'mobile').display},
        isSingleChildWrap: singleChildWrap,
        tag: cn.tag,
      })) {
        collect(c, hidden);
        continue;
      }
      const built = buildNode(c, depth + 1, inNav || tag === 'nav', inForm || nativeForm);
      if (built) {
        if (hidden) stampHidden(built);
        kids.push(built);
      }
    }
  };
  collect(idx);
  if (!kids.length) {
    if ((n.text || '').trim()) {
      return mk(null, 'e-paragraph', {paragraph: tEscaped(textLeafHtml(n)), tag: tStr('p'), link: tLinkEmpty()}, 'text');
    }
    // Painted empty layers (Runde 42): an empty absolute div carrying a
    // gradient/solid background is a real paint layer (hero scrims) -
    // dropping it loses the darkening (curevanta idx118 overlay div,
    // measured live: hero photo bright, headline unreadable).
    const hasPaint = parseLinearGradient(act['background-image'] || '') || (act['background-color'] && !isTransparent(act['background-color']));
    if (hasPaint) {
      const elType2 = disp === 'flex' || disp === 'inline-flex' ? 'e-flexbox' : 'e-div-block';
      return mk(elType2, null, {tag: tStr('div'), link: tLinkEmpty()}, 'container');
    }
    report.fallbacks.push(`container tree ${idx} <${tag}>: no buildable children - skipped`);
    return null;
  }
  let elType = 'e-div-block';
  if (disp === 'flex' || disp === 'inline-flex') elType = 'e-flexbox';
  const settings = {tag: tStr(BLOCK_TAGS.has(tag) ? (tag === 'section' || tag === 'header' || tag === 'footer' || tag === 'main' || tag === 'nav' ? tag : 'div') : 'div'), link: tLinkEmpty()};
  if (nativeForm) {
    // e-form element (Runde 41, probe #4779): computed <form> tag, email
    // action by default (server default recipient); a mailto: action maps
    // to the email recipient, http(s) actions become a redirect.
    elType = 'e-form';
    settings.tag = tStr('form');
    settings['form-name'] = tStr(n.attrs?.id || n.attrs?.name || 'Form');
    const action = String(n.attrs?.action || '').trim();
    const mailto = action.match(/^mailto:([^?\s]+)/i);
    if (mailto) {
      settings['actions-after-submit'] = {$$type: 'string-array', value: [tStr('email')]};
      settings.email = {$$type: 'emails', value: {to: {$$type: 'string-array', value: [tStr(mailto[1])]}, message: tStr('[all-fields]')}};
    } else if (/^https?:\/\//i.test(action)) {
      settings['actions-after-submit'] = {$$type: 'string-array', value: [tStr('redirect')]};
      settings.redirect_url = tStr(action);
      report.fallbacks.push(`form tree ${idx}: action "${action}" mapped to redirect (source handler not reproduced)`);
    } else {
      settings['actions-after-submit'] = {$$type: 'string-array', value: [tStr('email')]};
      report.fallbacks.push(`form tree ${idx}: no mailto/action in source - e-form email action uses the site default recipient`);
    }
  }
  const el = mk(elType, null, settings, 'container');
  // Closed-details CB repair (Runde 40, V3 twin): the .e-con base makes
  // every atomic container position:relative, so an absolutely positioned
  // <summary> would anchor to the 0-height details box instead of the
  // card section (measured: Hinweis label 45px low, overlapping row 1).
  // Source details are static - pin it explicitly on closed ones.
  if (closedDetails) {
    const st = el.styles?.[styleId];
    if (st) for (const v of st.variants) v.props.position = tStr('static');
  }
  el.elements = kids;
  return el;
}

// ---- roots --------------------------------------------------------------------
const roots = [];
let sectionIdx = 0;
for (const n of tree) {
  if (n.parent !== null && n.parent !== undefined) continue;
  const idx = tree.indexOf(n);
  if (onlySection !== null && sectionIdx !== onlySection) { sectionIdx++; continue; }
  if (['script', 'style', 'template', 'link', 'meta'].includes(n.tag)) { sectionIdx++; continue; }
  const built = buildNode(idx, 0);
  if (built) roots.push(built);
  sectionIdx++;
}

const h1Count = JSON.stringify(roots).match(/"value":\s*"h1"/g)?.length || 0;
writeFileSync(join(outDir, 'tree-v4.json'), JSON.stringify(roots, null, 2));
writeFileSync(join(outDir, 'v4-report.json'), JSON.stringify({
  roots: roots.length,
  h1: h1Count,
  mapped: report.mapped.length,
  fallbacks: report.fallbacks,
  variablesPlan: report.variablesPlan,
}, null, 2));
const types = {};
(function count(els) { for (const e of els || []) { const t = e.widgetType || e.elType; types[t] = (types[t] || 0) + 1; count(e.elements); } })(roots);
console.log(`built V4: ${roots.length} roots, types=${JSON.stringify(types)}, h1-tagged=${h1Count}, fallbacks=${report.fallbacks.length}`);
if (!roots.length) { console.error('no roots built'); process.exit(1); }
if (h1Count !== 1) console.error(`WARNING: expected exactly 1 h1 tag, found ${h1Count}`);
