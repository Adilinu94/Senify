#!/usr/bin/env node
/**
 * Inventory -> Elementor V3 tree proposal (pipeline stage 3, plan M1-M3).
 *
 * Reads inventory.json (capture-v3-reference.mjs) + tokens dir
 * (inventory-to-tokens.mjs: tokens.json, fluid-presets.json, sections.json)
 * and writes a proposal tree: tree.json, sections/*.json, mapping-report.md,
 * seo-report.md, motion-suggestions.md, images-manifest.json, build-summary.json.
 * Optionally prefills project.json (see docs/pipeline-build-plan.md §2).
 *
 * The generator NEVER writes to WordPress. Apply happens via Novamira (validated)
 * section by section after schema check - see plan §5. GSAP settings are never
 * invented: without --motion they are only reported in motion-suggestions.md;
 * with --motion <motion-mapping.json> entries ({treeIndex, settings}) are applied
 * after validation against scripts/gsap-settings-map.json (live-schema allowlist).
 *
 * Usage:
 *   node build-v3-tree.mjs <inventory.json> <tokensDir> <outDir>
 *                          [--project project.json] [--only-section <n>]
 * Exit: 0 ok | 1 tree built but hard blockers in report | 2 input/config error
 */
import {readFileSync, writeFileSync, writeFileSync as wf, mkdirSync, existsSync} from 'node:fs';
import {join, dirname, basename} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {backgroundSizeForObjectFit, bgPositionKeyword, liftBackgroundLayers} from './lib/lift-background-layers.mjs';
import {createAccordionBuilder} from './lib/accordion.mjs';
import {matrixParts, parseAuthoredTranslate, transitionSeconds} from './lib/hover.mjs';
import {ancestorHoverClassName, ancestorHoverDeclarations, buildResidualCss, isIdentityTransform, residualClassName, residualDeclarations, siblingRelationMismatch} from './lib/residual-css.mjs';
import {fixInlineSvgIcons, uniquifySvgIds} from './lib/inline-svg.mjs';
import {buildOverrideIndex, overrideHash, unmatchedOverrideKeys} from './lib/override-key.mjs';
import {stripBlockEndWhitespace} from './lib/html-space.mjs';
import {pseudoBoxDeclarations} from './lib/pseudo-decls.mjs';
import {pickNavDirectionNode, isCtaSplitGroup, partitionFlexPatch, countLinks as navCountLinks} from './lib/nav-partition.mjs';
import {shrinkPadByBorder, iconCompensationExtra, stretchLeftoverExtra, withVerticalExtra} from './lib/button-chrome-calc.mjs';
import {dedupeResponsiveVariants, dedupeRollingText} from './lib/dedupe-rules.mjs';

const argv = process.argv.slice(2);
const positional = [];
let projectPath = null, onlySection = null, motionPath = null;
for (let i=0;i<argv.length;i++) {
  if (argv[i] === '--project') projectPath = argv[++i];
  else if (argv[i] === '--only-section') onlySection = Number(argv[++i]);
  else if (argv[i] === '--motion') motionPath = argv[++i];
  else positional.push(argv[i]);
}
const [inventoryPath, tokensDir, outDir] = positional;
if (!inventoryPath || !tokensDir || !outDir) {
  throw new Error('Usage: node build-v3-tree.mjs <inventory.json> <tokensDir> <outDir> [--project project.json] [--only-section <n>]');
}
const inv = JSON.parse(readFileSync(inventoryPath,'utf8'));
const tokens = JSON.parse(readFileSync(join(tokensDir,'tokens.json'),'utf8'));
const fluidPresets = JSON.parse(readFileSync(join(tokensDir,'fluid-presets.json'),'utf8'));
// Optional: written by inventory-to-tokens.mjs (repeat detection). Older token
// dirs do not have it - the build must not depend on the file.
const repeatsPath = join(tokensDir,'repeats.json');
const repeats = existsSync(repeatsPath) ? JSON.parse(readFileSync(repeatsPath,'utf8')) : [];
const tree = inv.tree || [];
const samples = inv.samples || {};
const svgSymbols = inv.svgSymbols || {};
// Hover diffs and accordion groups are captured once per page (capture-v3-reference.mjs)
// and keyed by tree index; older inventories simply have no such keys. New
// captures store the self-hover map under `hover` and ancestor-hover entries
// under `hoverAncestor`; accept the transitional {self, ancestor} shape too.
const hoverByIndex = inv.hover?.self && typeof inv.hover.self === 'object' ? inv.hover.self : (inv.hover || {});
const hoverAncestorEntries = Array.isArray(inv.hoverAncestor) ? inv.hoverAncestor
  : (Array.isArray(inv.hover?.ancestor) ? inv.hover.ancestor : []);
const hoverAncestorByTarget = new Map();
const hoverAncestorIdxs = new Set();
for (const e of hoverAncestorEntries) {
  if (!e || !Number.isInteger(e.targetIdx) || !Number.isInteger(e.ancestorIdx) || !e.diff) continue;
  if (!hoverAncestorByTarget.has(e.targetIdx)) hoverAncestorByTarget.set(e.targetIdx, []);
  hoverAncestorByTarget.get(e.targetIdx).push(e);
  hoverAncestorIdxs.add(e.ancestorIdx);
}
const accordionsByRoot = new Map();
for (const acc of inv.accordions || []) {
  if (acc && Number.isInteger(acc.rootIdx)) accordionsByRoot.set(acc.rootIdx, acc);
}
const widths = Object.keys(samples).map(Number).sort((a,b)=>a-b);
if (!tree.length || !widths.length) { console.error('Inventory empty.'); process.exit(2); }

// ---------- project config (prefill when missing) ----------
const fluidByFormula = new Map(fluidPresets.map(p=>[p.source_formula.replace(/\s+/g,''), p]));
const allFamilies = (tokens.fonts||[]).map(f=>f.family).filter(f=>f && f!=='inherit');
let project;
if (projectPath && existsSync(projectPath)) {
  project = JSON.parse(readFileSync(projectPath,'utf8'));
} else {
  project = {
    project: basename(outDir),
    breakpoints: {mobile_max: 767, tablet_max: 1024},
    fluid_plugin_active: true,
    palette: {allowed_widgets: ['heading','text-editor','image','button','icon-list','icon','video','divider','spacer','nav-menu'],
              plugin_widgets: {form: null}},
    kit_token_ids: {colors: {}, typography: {}},
    fonts: {registered: allFamilies, register_missing: []},
    images: {},
    _prefilled: 'Review target ids, kit_token_ids (after creating tokens in the kit) and images before Apply. See docs/pipeline-build-plan.md §2.',
  };
  mkdirSync(dirname(projectPath || join(outDir,'project.json')), {recursive:true});
  wf(projectPath || join(outDir,'project.json'), JSON.stringify(project,null,2));
  console.error('[build-v3-tree] project.json prefilled (review before Apply).');
}
project.kit_token_ids = project.kit_token_ids || {colors:{}, typography:{}};
project.images = project.images || {};
project.palette = project.palette || {};
const allowed = new Set(project.palette.allowed_widgets || []);
const mobileMax = project.breakpoints?.mobile_max ?? 767;
const tabletMax = project.breakpoints?.tablet_max ?? 1024;
const groupOf = w => w <= mobileMax ? 'mobile' : (w <= tabletMax ? 'tablet' : 'desktop');
const repWidth = {desktop: Math.max(...widths.filter(w=>groupOf(w)==='desktop'), widths[widths.length-1]),
                  tablet:  Math.max(...widths.filter(w=>groupOf(w)==='tablet'), -1),
                  mobile:  Math.max(...widths.filter(w=>groupOf(w)==='mobile'), -1)};

// ---------- helpers ----------
const sampleAt = (idx, group) => {
  const w = repWidth[group];
  if (!w) return null;
  return (samples[w]||[])[idx] || null;
};
const cssOf = (idx, group) => sampleAt(idx, group)?.css || {};
const actOf = (idx, group) => sampleAt(idx, group)?.actual || {};
const rectOf = (idx, group) => sampleAt(idx, group)?.rect || null;
const pxVal = v => { const m = typeof v==='string' && v.trim().match(/^(-?[\d.]+)px$/); return m ? parseFloat(m[1]) : null; };
// Unified width-pin rounding (gen-r44): ceil to 2dp everywhere a measured width is pinned, so copy selection in dedupe cannot flip values between ceil/round spellings.
const pinPx = (v) => Math.ceil(v * 100) / 100;
const unitlessPx = v => typeof v === 'string' && /^-?[\d.]+px$/.test(v.trim());
const hexOf = v => {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s==='transparent' || s==='rgba(0, 0, 0, 0)') return null;
  let m = s.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  if (m) return '#'+[m[1],m[2],m[3]].map(n=>Number(n).toString(16).padStart(2,'0')).join('');
  // Translucent colors (glass cards, gradient stops) keep their alpha -
  // dropping them to null lost e.g. Servora's white 12% card backgrounds.
  m = s.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/);
  if (m) {
    if (parseFloat(m[4]) >= 1) return '#'+[m[1],m[2],m[3]].map(n=>Number(n).toString(16).padStart(2,'0')).join('');
    return `rgba(${m[1]},${m[2]},${m[3]},${m[4]})`;
  }
  m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) return '#'+m[1].toLowerCase();
  // 3-digit hex (#fff) is a real paint (Framer token values) - missing it
  // made per-instance white paint invisible to every hexOf caller (gen-r40).
  m = s.match(/^#([0-9a-f]{3})$/i);
  return m ? '#'+[...m[1]].map(c => c + c).join('').toLowerCase() : null;
};
const CLAMP_RE = /^clamp\(\s*(-?[\d.]+)(px|rem)\s*,\s*(-?[\d.]+)vw\s*,\s*(-?[\d.]+)(px|rem)\s*\)$/;
const fluidVarFor = authored => {
  if (typeof authored !== 'string') return null;
  const key = authored.trim().replace(/\s+/g,'');
  const p = fluidByFormula.get(key);
  return p ? `var(--arts-fluid-preset--${p.id})` : null;
};
const svgFixSeen = new Set();
const cleanHtml = (html, idx = null) => {
  if (!html) return '';
  let out = html
    .replace(/\sstyle="[^"]*"/gi, () => { report.inlineStylesRemoved++; return ''; })
    .replace(/\sclass="[^"]*"/gi, () => { report.inlineStylesRemoved++; return ''; })
    // <img> inside rich text (chocolate run 10.12.2026: 8 SVG icons in editor
    // HTML pointed at local paths and rendered broken on HCM): record them in
    // the media manifest and rewrite to the mapped attachment URL when known.
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const srcM = tag.match(/\ssrc="([^"]+)"/i);
      if (!srcM) return tag;
      const src = srcM[1];
      if (/^(https?:|data:|blob:)/i.test(src)) return tag;
      const altM = tag.match(/\salt="([^"]*)"/i);
      recordImage(src, altM ? altM[1] : null, 'inline-html-image');
      const mappedUrl = project.images?.[src]?.url;
      if (mappedUrl) return tag.replace(srcM[0], ` src="${mappedUrl}"`);
      report.fallbacks.push(`inline-html-image ${src} without url mapping (project.images url) - run scripts/import-media.mjs`);
      return tag;
    })
    // Framer word-split spans are adjacent without whitespace
    // (</span><span>word</span>): the whole run becomes one unbreakable
    // token (Servora ScrollText overflowed the desktop viewport by 474px
    // and mobile by 654px). Insert a space between multi-character span
    // siblings; per-letter spans (single chars) stay joined so words
    // whose letters are individual spans do not break apart.
    .replace(/(<span[^>]*>([^<]{2,})<\/span>)(\s*)(?=<span[^>]*>[^<]{2,})/gi, (m, whole, _t, ws) => ws ? m : `${whole} `);
  // Inline <svg> icons in text HTML (capture folds svgs into the parent
  // html): the markup carries no width/height/viewBox, so browsers render
  // the 300x150 default box - golfclub CTA arrows (19x19 in source) inflated
  // every entry card by ~287px. Size from the first svgRect in the node's
  // subtree (or nearest ancestor), and inline <use href="#id"> glyphs from
  // the captured sprite symbols (svgSymbols) - the fragment reference alone
  // resolves to nothing on the WordPress page.
  if (/<svg\b[^>]*>/i.test(out)) {
    let size = null;
    if (idx !== null && idx !== undefined) {
      const queue = [idx];
      while (queue.length && !size) {
        const i = queue.shift();
        const sr = sampleAt(i, 'desktop')?.svgRect;
        if (sr && sr.w > 0 && sr.h > 0) { size = sr; break; }
        for (const c of tree[i]?.children || []) queue.push(c);
      }
      let p = tree[idx]?.parent;
      while (!size && p !== null && p !== undefined) {
        const sr = sampleAt(p, 'desktop')?.svgRect;
        if (sr && sr.w > 0 && sr.h > 0) size = sr;
        p = tree[p]?.parent;
      }
    }
    out = fixInlineSvgIcons(out, {
      svgSize: size,
      symbols: svgSymbols,
      // Per-node suffix: breakpoint variant copies repeat the same svg
      // markup (clip/mask ids) - unique ids keep hidden copies from
      // breaking url(#id) resolution in the visible copy.
      idSuffix: idx !== null && idx !== undefined ? `t${idx}` : null,
      onUnresolved: id => {
        if (svgFixSeen.has(id)) return;
        svgFixSeen.add(id);
        report.fallbacks.push(`inline-svg <use href="#${id}"> without captured symbol definition (older inventory - re-capture to inline the glyph; the empty svg box keeps its measured size)`);
      },
    });
  }
  // Block-end trailing space (Framer `<a>Pricing </a>`): invisible in flow
  // but counted by Range measurement in the source only - phantom width
  // delta per link (r72 footer probe). Strip at fragment end/closers only.
  return stripBlockEndWhitespace(out);
};
const INLINE_TAGS = new Set(['span','em','strong','b','i','small','br','a','code','abbr','mark','sub','sup','u','s']);
const replaceInnerClamp = s => typeof s === 'string'
  ? s.replace(/clamp\(\s*(-?[\d.]+)(px|rem)\s*,\s*(-?[\d.]+)vw\s*,\s*(-?[\d.]+)(px|rem)\s*\)/g, (m) => {
      const p = fluidByFormula.get(m.trim().replace(/\s+/g,''));
      if (!p) return m;
      const id = p.id;
      report.fluidUsages[id] = (report.fluidUsages[id]||0)+1;
      return `var(--arts-fluid-preset--${id})`;
    })
  : s;
const slugify = t => String(t||'').toLowerCase().replace(/[^a-z0-9äöüß]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,60) || 'element';
const makeId = (sectionIdx, treeIdx) => createHash('sha256').update(`${sectionIdx}:${treeIdx}`).digest('hex').slice(0,7);

// ---------- report collectors ----------
const report = {mapped:[], fallbacks:[], blockers:[], unboundColors:new Set(), unboundTypo:0, variantsEmitted:0, variantsSuppressed:0, inlineStylesRemoved:0, fluidUsages:{}, images:new Map(), motion:[], heightApprox:[], variantDedupes:0, singleChildCollapsed:0, navMenus:[], overridesApplied:[], hover:{mapped:0, captured:Object.keys(hoverByIndex).length, ancestor_captured:hoverAncestorEntries.length, ancestor_mapped:0}, accordions:[], residual:{entries:[], reasons:{}}, seo:{headings:[], imagesMissingAlt:[], deadAnchors:[], floskelLinks:[], anchorHrefs:[]}};
const recordImage = (url, alt, kind) => {
  if (!url) return;
  if (!report.images.has(url)) report.images.set(url, {source:url, alt:alt||null, kind, attachment_id: project.images[url]?.attachment_id ?? null, sideload: !!project.images[url]?.sideload});
  else if (alt && !report.images.get(url).alt) report.images.get(url).alt = alt;
};
// Runde 43 (MN footer logos, measured): lazy <img> nodes capture at
// h=0 (820x0 tablet / 390x0 mobile) although they paint at intrinsic
// aspect (820x810 live) - every rect-derived pin downstream collapses
// and the footer loses ~810px. Intrinsic-ratio sources, in order: a
// positive rect of the same src anywhere in the tree, else the asset
// header (SVG width/height/viewBox, PNG/GIF/JPEG dims) under the
// source root (inv.source). Used by the degenerate-img pin in the
// image-widget branch.
const imgRatioCache = new Map();
let imgSrcRectCache = null;
function imgHeaderRatio(fp) {
  try {
    const head = readFileSync(fp);
    const svg = head.subarray(0, 4096).toString('utf8').match(/<svg\b[^>]*>/i)?.[0];
    if (svg) {
      const wm = svg.match(/\bwidth="([\d.]+)/i), hm = svg.match(/\bheight="([\d.]+)/i);
      if (wm && hm && +wm[1] > 0) return (+hm[1]) / (+wm[1]);
      const vb = svg.match(/viewBox="([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)"/i);
      if (vb && +vb[3] > 0) return (+vb[4]) / (+vb[3]);
    }
    if (head.length >= 24 && head.readUInt32BE(0) === 0x89504e47) return head.readUInt32BE(20) / head.readUInt32BE(16);
    if (head.length >= 10 && head.subarray(0, 3).toString('ascii') === 'GIF') return head.readUInt16LE(8) / head.readUInt16LE(6);
    if (head.length >= 4 && head[0] === 0xff && head[1] === 0xd8) {
      let off = 2;
      while (off + 4 <= head.length) {
        const mark = head.readUInt16BE(off), len = head.readUInt16BE(off + 2);
        if (mark >= 0xffc0 && mark <= 0xffcf && mark !== 0xffc4 && mark !== 0xffc8 && mark !== 0xffcc) return head.readUInt16BE(off + 5) / head.readUInt16BE(off + 7);
        if (!(len >= 2)) break;
        off += 2 + len;
      }
    }
  } catch { /* unreadable asset: no ratio */ }
  return null;
}
function intrinsicImgRatio(src) {
  if (!src) return null;
  if (imgRatioCache.has(src)) return imgRatioCache.get(src);
  let out = null;
  if (!imgSrcRectCache) {
    imgSrcRectCache = new Map();
    for (let i = 0; i < tree.length; i++) {
      const n = tree[i];
      if (!n || n.tag !== 'img' || !n.attrs?.src || imgSrcRectCache.has(n.attrs.src)) continue;
      for (const g of ['desktop', 'tablet', 'mobile']) {
        const r = sampleAt(i, g)?.rect;
        if (r && r.w > 1 && r.h > 1) { imgSrcRectCache.set(n.attrs.src, r); break; }
      }
    }
  }
  const rr = imgSrcRectCache.get(src);
  if (rr) out = rr.h / rr.w;
  if (!out && inv?.source && String(inv.source).startsWith('file:') && !/^(https?:|\/\/|data:)/i.test(src)) {
    try {
      const root = dirname(fileURLToPath(inv.source));
      const rel = src.split(/[?#]/)[0];
      let dec = rel;
      try { dec = decodeURIComponent(rel); } catch { /* keep raw src */ }
      for (const cand of [rel, dec]) {
        const fp = join(root, cand);
        if (existsSync(fp)) { out = imgHeaderRatio(fp); if (out) break; }
      }
    } catch { /* source path unusable: no ratio */ }
  }
  imgRatioCache.set(src, out || null);
  return out || null;
}
function dimsSetting(idx, prefix) {
  // prefix: 'padding' | 'margin' | 'gap' handled separately. Returns {desktop, tablet?, mobile?} values or null.
  const sides = prefix==='gap' ? ['row-gap','column-gap'] : [`${prefix}-top`,`${prefix}-right`,`${prefix}-bottom`,`${prefix}-left`];
  const perGroup = {};
  let anyFluid = false, anyValue = false, anyBare = false;
  for (const g of ['desktop','tablet','mobile']) {
    const css = cssOf(idx,g), act = actOf(idx,g);
    const vals = {};
    let fluidHere = false;
    for (const side of sides) {
      const authored = css[side];
      const fv = fluidVarFor(authored);
      if (fv) { vals[side] = fv; fluidHere = true; anyValue = true; continue; }
      const label = prefix==='gap' ? (side==='row-gap'?'row':'column') : side.split('-')[1];
      const pv = pxVal(act[side]);
      // Authored auto horizontal margins (golfclub .wrap margin:auto +
      // width:min(...)): capture sometimes records the used margin as
      // 0px while the box demonstrably sits offset (wraps 333/415: live
      // x=92 with computed margin-left:0px in the source) - emitting 0
      // put the target wraps at x=0 (r73). Derive the used margin from
      // rect geometry (parent content box) when computed is 0/absent.
      // Guarded to block parents or single-child parents: in a flex row
      // with siblings the rect offset also includes preceding items.
      if (prefix === 'margin' && (label === 'left' || label === 'right') && String(authored || '').trim() === 'auto' && (pv === null || pv === 0)) {
        const pIdx = tree[idx]?.parent;
        const pr = (pIdx !== null && pIdx !== undefined) ? sampleAt(pIdx, g)?.rect : null;
        const r = sampleAt(idx, g)?.rect;
        const pAct = (pIdx !== null && pIdx !== undefined) ? actOf(pIdx, g) : {};
        if (pr && r && pr.w > 0 && r.w > 0 && ((tree[pIdx]?.children || []).length === 1 || pAct['display'] === 'block')) {
          const padL = pxVal(pAct['padding-left']) ?? 0;
          const padR = pxVal(pAct['padding-right']) ?? 0;
          const bL = pxVal(pAct['border-left-width']) ?? 0;
          const bR = pxVal(pAct['border-right-width']) ?? 0;
          const geo = label === 'left'
            ? r.x - pr.x - padL - bL
            : (pr.x + pr.w - padR - bR) - (r.x + r.w);
          if (geo > 0.5) { vals[label] = `${Math.round(geo * 100) / 100}px`; anyValue = true; continue; }
        }
      }
      if (pv !== null) { vals[label] = `${Math.round(pv*100)/100}px`; anyValue = true; }
      // Gap "normal" computes to 0: without a value here an all-normal gap
      // returned null and Elementor's 20px default gap took over (overtake
      // sec3 stat row wrapped: 149+20+149 > 298, +39px per mobile card).
      else if (prefix === 'gap' && String(act[side] || '').trim() === 'normal') { vals[label] = '0px'; anyValue = true; }
      else if (typeof authored === 'string' && authored.trim()) { vals[label] = replaceInnerClamp(authored.trim()); anyValue = true; if (/^-?[\d.]+$/.test(authored.trim())) anyBare = true; }
    }
    if (prefix==='gap') { perGroup[g] = {row: vals['row-gap'] ?? vals.row ?? '0', column: vals['column-gap'] ?? vals.column ?? '0'}; }
    else perGroup[g] = {top: vals[`${prefix}-top`] ?? vals.top ?? '0', right: vals[`${prefix}-right`] ?? vals.right ?? '0', bottom: vals[`${prefix}-bottom`] ?? vals.bottom ?? '0', left: vals[`${prefix}-left`] ?? vals.left ?? '0'};
    if (fluidHere) anyFluid = true;
  }
  if (!anyValue) return null;
  const unit = (anyFluid && !anyBare) ? 'fluid' : 'custom';
  if (anyFluid) for (const g of Object.keys(perGroup)) for (const k of Object.keys(perGroup[g])) { const id = (perGroup[g][k].match(/--arts-fluid-preset--([\w-]+)/)||[])[1]; if (id) report.fluidUsages[id] = (report.fluidUsages[id]||0)+1; }
  const wrap = v => {
    const purePx = Object.values(v).every(x => /^-?[\d.]+px$/.test(String(x).trim()));
    const u = unit !== 'fluid' && purePx ? 'px' : unit;
    // Runde 20 (Chocolate): px dimensions must be NUMBERS - the string form
    // ("8px" with unit:"px") produced invalid CSS ("8pxpx") that browsers drop.
    if (u === 'px') for (const k of Object.keys(v)) {
      const m = String(v[k]).trim().match(/^(-?[\d.]+)(px)?$/);
      if (m) v[k] = Math.round(parseFloat(m[1]) * 100) / 100;
    }
    return prefix==='gap' ? {unit:u, size:null, ...v, isLinked:false} : {unit:u, ...v, isLinked: v.top===v.right && v.right===v.bottom && v.bottom===v.left};
  };
  const out = {desktop: wrap(perGroup.desktop)};
  for (const g of ['tablet','mobile']) {
    if (repWidth[g] < 0) continue;
    if (JSON.stringify(perGroup[g]) === JSON.stringify(perGroup.desktop)) report.variantsSuppressed++;
    else { out[g] = wrap(perGroup[g]); report.variantsEmitted++; }
  }
  return out;
}
function typoSettings(idx, base) {
  // base.styleIndex: sample typography from a descendant instead of the node
  // itself (Framer buttons: <a> computes to UA link blue/12px while the real
  // text styles sit on the inner <p> - Servora hero buttons rendered blue).
  const srcIdx = Number.isInteger(base.styleIndex) ? base.styleIndex : idx;
  const act = actOf(srcIdx,'desktop'), css = cssOf(srcIdx,'desktop');
  const out = {};
  // Framer SSR leaves unresolved var() chains in authored values (e.g.
  // font-family: var(--framer-font-family-preview,…)): the computed value is
  // the resolved truth, so prefer it whenever the authored value is a var().
  let fam = (/var\(/.test(String(css['font-family'] || '')) ? String(act['font-family'] || '') : String(css['font-family'] || '') || String(act['font-family'] || ''))
    .split(',')[0].replace(/['"]/g,'').trim();
  // Runde 30: component copies whose stylesheet did not settle at capture
  // author a bare generic family (Servora word-reveal text: authored
  // sans-serif, computed Inter) - the computed stack's first real family
  // is the truth whenever the authored pick is generic but computed is not.
  if (['sans-serif','serif','monospace'].includes(fam)) {
    const realTok = String(act['font-family'] || '').split(',').map(t => t.replace(/['"]/g,'').trim()).find(t => t && !['sans-serif','serif','monospace'].includes(t));
    if (realTok) fam = realTok;
  }
  const sizePx = pxVal(act['font-size']);
  const fv = fluidVarFor(css['font-size']);
  // Token binding guard (Runde 28): a bound global typography token wins
  // over ALL local sub-settings in the frontend - responsive size variants
  // and letter-spacing emitted alongside are silently ignored (kit tokens
  // cannot carry font_size_mobile via the API). Servora H4 bound to the
  // 18px token rendered 18px at mobile (source 17px, ls -0.17) and wrapped
  // price lines (+25..46px per service card). Bind only on exact matches:
  // size, no per-breakpoint size diffs, letter-spacing and line-height
  // equal to the preset - otherwise fall through to local custom settings.
  const lsNow = pxVal(act['letter-spacing']);
  const bpSizeDiff = ['tablet','mobile'].some(g => {
    const s = pxVal(actOf(srcIdx, g)['font-size']);
    return !!(s && sizePx && Math.abs(s - sizePx) > 0.5);
  });
  // Runde 29: same guard for letter-spacing / line-height - a bound token
  // also overrides local ls/lh variants in the frontend, so per-breakpoint
  // ls/lh diffs must prevent binding (badge ls 1.32 mobile vs 1.44 desktop,
  // FAQ paragraph lh 1.55 mobile vs 1.35 desktop).
  const bpLsDiff = ['tablet','mobile'].some(g => {
    const gls = pxVal(actOf(srcIdx, g)['letter-spacing']);
    if (gls === null) return false;
    return lsNow === null || Math.abs(gls - lsNow) > 0.005;
  });
  const bpLhDiff = !fv && ['tablet','mobile'].some(g => {
    const lhNow = pxVal(act['line-height']);
    const gSize = pxVal(actOf(srcIdx, g)['font-size']) || sizePx;
    const glh = pxVal(actOf(srcIdx, g)['line-height']);
    return !!(lhNow && glh && gSize && sizePx && Math.abs(glh / gSize - lhNow / sizePx) > 0.005);
  });
  const tokId = sizePx && !bpSizeDiff && !bpLsDiff && !bpLhDiff ? Object.entries(project.kit_token_ids.typography||{}).find(([t,v]) => {
    const preset = (tokens.custom_typography||[]).find(p=>p.title===t);
    if (!preset) return false;
    if (Math.abs((preset.typography_font_size?.size||0) - sizePx) > 0.01) return false;
    if (preset.typography_font_family && preset.typography_font_family !== fam) return false;
    const pLs = preset.typography_letter_spacing?.size;
    if (lsNow && (pLs === undefined || Math.abs(pLs - lsNow) > 0.01)) return false;
    const pLh = preset.typography_line_height?.size;
    const lhNow = pxVal(act['line-height']);
    if (pLh !== undefined && lhNow && sizePx && Math.abs(pLh - lhNow / sizePx) > 0.02) return false;
    return true;
  })?.[1] : null;
  if (tokId) {
    out.__globals__ = {...(out.__globals__||{}), typography_typography: `globals/typography?id=${tokId}`};
  } else {
    // Runde 20 (Chocolate): individual typography keys only generate CSS when
    // the group is switched to "custom" - buttons inherited the kit button
    // font (16px wrap on mobile). Heading branch set this separately; do it
    // centrally for every typoSettings caller.
    out.typography_typography = 'custom';
    if (fam && fam !== 'inherit') out.typography_font_family = fam;
    if (fv) out.typography_font_size = {unit:'fluid', size: fv};
    else if (sizePx) out.typography_font_size = {unit:'px', size: Math.round(sizePx*100)/100};
    const wtRaw = String(css['font-weight'] || act['font-weight'] || '').trim();
    let wt = /var\(/.test(wtRaw) ? String(act['font-weight'] || '').trim() : wtRaw;
    if (/var\(/.test(wt) || !wt) {
      // Last numeric fallback of the var chain is the effective weight.
      const nums = [...wtRaw.matchAll(/\b([1-9]00)\b/g)].map(m => m[1]);
      wt = nums.length ? nums[nums.length-1] : '';
    }
    if (wt && wt !== 'inherit') out.typography_font_weight = wt;
    const lh = pxVal(act['line-height']);
    if (lh && sizePx) out.typography_line_height = {unit:'em', size: Math.round((lh/sizePx)*1000)/1000};
    // Runde 20 (Chocolate): authored text-transform must be emitted even when
    // "none" - otherwise kit heading styles leak in (capitalize turned
    // "Run the company." into "Run The Company." on the shared HCM kit).
    // Live schema enum is none/uppercase/lowercase/capitalize only: an
    // unresolved var() chain (Framer token) aborts the whole set-content
    // write - keep its last fallback word when valid, else omit the key.
    const TT_ALLOWED = ['none', 'uppercase', 'lowercase', 'capitalize'];
    let tt = act['text-transform'];
    if (tt && tt !== 'inherit') {
      if (!TT_ALLOWED.includes(tt)) {
        const fb = (String(tt).match(/([a-z]+)\s*\)*\s*$/) || [])[1];
        tt = fb && TT_ALLOWED.includes(fb) ? fb : '';
      }
      if (tt) out.typography_text_transform = tt;
    }
    if (sizePx) report.unboundTypo++;
    if (fv) { const id = (fv.match(/--arts-fluid-preset--([\w-]+)/)||[])[1]; if (id) report.fluidUsages[id] = (report.fluidUsages[id]||0)+1; }
  }
  // responsive size variants only on real diffs (fluid vars are width-dependent themselves -> never variant)
  if (!fv) {
    for (const g of ['tablet','mobile']) {
      if (repWidth[g] < 0) continue;
      const s = pxVal(actOf(srcIdx,g)['font-size']);
      if (s && sizePx && Math.abs(s-sizePx) > 0.5) { out[`typography_font_size_${g}`] = {unit:'px', size: Math.round(s*100)/100}; report.variantsEmitted++; }
      else if (s) report.variantsSuppressed++;
    }
  }
  const ls = pxVal(act['letter-spacing']);
  if (ls) out.typography_letter_spacing = {unit:'px', size: Math.round(ls*10000)/10000};
  // Responsive letter-spacing / line-height variants (Runde 29): desktop-only
  // emission made Servora badges render ls 1.44 at mobile (source 1.32 ->
  // 123px badge text wrapped, +15px per badge) and the FAQ paragraph lh 1.35
  // at mobile (source 1.55 -> -7px). Mirrors the font-size variants above:
  // emit only on real diffs vs the inherited value. Skipped when token-bound
  // (the guard above prevents binding when per-breakpoint diffs exist).
  if (!tokId) {
    let inheritedLs = out.typography_letter_spacing?.size;
    let inheritedLhRatio = null;
    if (!fv && sizePx) { const lhD = pxVal(act['line-height']); inheritedLhRatio = lhD ? lhD / sizePx : null; }
    for (const g of ['tablet','mobile']) {
      if (repWidth[g] < 0) continue;
      const gls = pxVal(actOf(srcIdx, g)['letter-spacing']);
      if (gls !== null && (inheritedLs === undefined || Math.abs(gls - inheritedLs) > 0.005)) {
        out[`typography_letter_spacing_${g}`] = {unit:'px', size: Math.round(gls*10000)/10000};
        inheritedLs = gls; report.variantsEmitted++;
      }
      if (!fv && inheritedLhRatio !== null) {
        const gSize = pxVal(actOf(srcIdx, g)['font-size']) || sizePx;
        const glh = pxVal(actOf(srcIdx, g)['line-height']);
        if (glh && gSize) {
          const ratio = glh / gSize;
          if (Math.abs(ratio - inheritedLhRatio) > 0.005) {
            out[`typography_line_height_${g}`] = {unit:'em', size: Math.round(ratio*1000)/1000};
            inheritedLhRatio = ratio; report.variantsEmitted++;
          }
        }
      }
    }
  }
  if (fam && fam !== 'inherit') out.typography_font_family = out.typography_font_family || fam;
  const col = hexOf(act['color']);
  if (col) {
    const cid = project.kit_token_ids.colors?.[col];
    if (cid) out.__globals__ = {...(out.__globals__||{}), [base.colorControl]: `globals/colors?id=${cid}`};
    else { out[base.colorControl] = col; if (base.colorControl !== 'title_color' || true) report.unboundColors.add(col); }
  }
  return out;
}
// Deepest descendant carrying visible text (Framer button structure
// a > div > p): its computed samples carry the real font/color/weight
// while the <a> itself computes to UA defaults (Servora: rgb(0,0,238)
// 12px sans-serif instead of Inter 15/600 white on the inner <p>).
function deepestTextIdx(rootIdx) {
  let best = rootIdx, bestDepth = -1;
  const walk = (i, depth) => {
    const n = tree[i]; if (!n) return;
    if ((n.text || '').trim() && depth > bestDepth) { best = i; bestDepth = depth; }
    for (const c of n.children || []) walk(c, depth + 1);
  };
  walk(rootIdx, 0);
  return best;
}
// Anchors inside editor HTML inherit the theme/kit link color (core
// `a { color }` beats the widget's inherited text_color), so Framer nav
// links rendered in the HCM kit green instead of the source ink color.
// Stamp the source computed link color as an inline style (cleanHtml has
// already stripped authored styles, so this is the only style present).
function colorizeEditorAnchors(html, idx) {
  if (!html || !/<a\b/i.test(html)) return html;
  const anchors = [];
  const walkA = (i) => { const n = tree[i]; if (!n) return; if (n.tag === 'a') anchors.push(i); for (const c of n.children || []) walkA(c); };
  walkA(idx);
  let ai = 0;
  return html.replace(/<a(\s[^>]*)?>/gi, (m, attrs) => {
    const aIdx = anchors[ai++];
    if (aIdx === undefined || /style\s*=/i.test(attrs || '')) return m;
    const col = hexOf(actOf(aIdx, 'desktop')['color']);
    return col ? `<a style="color:${col}"${attrs || ''}>` : m;
  });
}
// Inline <svg> in editor HTML (icon spans inside links/buttons) renders at
// the 300x150 replaced default unless sized: classic-HTML captures carry no
// svgRect and the svg tags no width/height attrs, so every such icon
// exploded its line (golfclub rates card: 36px arrows -> +485px section
// height, 11.12.2026). Size each inline svg from the rect of the leaf-most
// inventory descendant whose html contains it (the icon span - svg nodes
// never enter the capture tree) when the occurrence count matches the
// candidate count 1:1, or when a single candidate carries all occurrences
// (overlapping sprite icons in one span); otherwise leave HTML untouched.
function sizeInlineSvgs(html, idx) {
  if (typeof html !== 'string' || !html.includes('<svg')) return html;
  const candidates = [];
  const walkC = (i) => {
    const n = tree[i]; if (!n) return;
    const kids = n.children || [];
    const selfHasSvg = String(n.html || '').includes('<svg');
    const kidHasSvg = kids.some(c => String(tree[c]?.html || '').includes('<svg'));
    if (selfHasSvg && !kidHasSvg) candidates.push(i);
    for (const c of kids) walkC(c);
  };
  walkC(idx);
  const occurrences = [...html.matchAll(/<svg\b[^>]*>/gi)];
  if (!candidates.length || (occurrences.length !== candidates.length && candidates.length !== 1)) return html;
  const rectOf = (i) => {
    for (const g of ['desktop', 'tablet', 'mobile']) {
      const s = sampleAt(i, g);
      if (s?.svgRect && s.svgRect.w > 0) return s.svgRect;
      const r = s?.rect;
      if (r && r.w >= 8 && r.h > 0) return r;
    }
    return null;
  };
  let si = 0;
  return html.replace(/<svg\b[^>]*>/gi, (tag) => {
    const candIdx = candidates.length === 1 ? candidates[0] : candidates[si];
    si++;
    let r = candIdx === undefined ? null : rectOf(candIdx);
    // Root-is-candidate with own text (summary chevrons: "Hinweis <svg>"):
    // the root rect is the whole text box, not the glyph - pinning it sized
    // the icon to the full line width (81px). Line-height square is the
    // bounded approximation for direct inline icons without svgRect.
    if (r && candIdx === idx && candidates.length === 1 && String(tree[idx]?.text || '').trim()) r = {w: r.h, h: r.h};
    if (!r || /\s(width|height)\s*=/i.test(tag)) return tag;
    const attrs = ` width="${Math.round(r.w * 100) / 100}" height="${Math.round(r.h * 100) / 100}"`;
    return tag.endsWith('/>') ? tag.slice(0, -2) + attrs + '/>' : tag.slice(0, -1) + attrs + '>';
  });
}
// Border-radius from computed corner radii (overtake run): containers and
// images never emitted radius - pills rendered square, dot grids as squares
// instead of circles (50% act value), icon tiles lost their disc shape.
function radiusSetting(idx) {
  const corners = ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'];
  const parsed = corners.map((c) => {
    const m = String(actOf(idx, 'desktop')[c] || '').trim().match(/^(-?[\d.]+)(px|%)$/);
    return m ? {n: parseFloat(m[1]), u: m[2]} : null;
  });
  if (!parsed.some((p) => p && p.n > 0)) return null;
  const unit = (parsed.find((p) => p) || {}).u || 'px';
  const [tl, tr, br, bl] = parsed.map((p) => (p ? p.n : 0));
  return {unit, top: tl, right: tr, bottom: br, left: bl, isLinked: tl === tr && tr === br && br === bl};
}
// Framer nowrap texts never wrap in the source; in Elementor they break at
// spaces whenever the rendered text is a hair wider than the pinned box
// (overtake "Paid media," chip + hero chip). Join single-line nowrap texts
// with NBSP so they overflow/clip like the source instead of wrapping.
function isNowrapSingleLine(idx) {
  // Runde 29: check every breakpoint sample, not just desktop - responsive
  // variant subtrees (Servora service cards) are hidden at desktop (0x0
  // rect), so the mobile hours/price texts never got the NBSP join and
  // wrapped in Elementor (+20..43px per card at 390px).
  for (const g of ['desktop','tablet','mobile']) {
    if (repWidth[g] < 0) continue;
    const a = actOf(idx, g);
    const ws = a['white-space'], tw = a['text-wrap'];
    if (!(ws === 'nowrap' || ws === 'pre' || tw === 'nowrap')) continue;
    const r = sampleAt(idx, g)?.rect;
    const lh = pxVal(a['line-height']);
    if (r && lh && r.h > 0 && r.h <= lh * 1.5) return true;
  }
  return false;
}
function nbspJoinHtml(html) {
  // Runde 29: normalize whitespace runs (incl. pre-existing NBSP/space mixes
  // from capture html) to a single NBSP between words - a leftover regular
  // space next to an NBSP is a line-break opportunity that made Servora
  // "1–2 hours" wrap despite the join. Edge whitespace stays a regular
  // space (collapses at render, unlike a leading NBSP). Dash characters are
  // also line-break opportunities (Chrome breaks after U+2013: range rects
  // proved "1–" / "3 hours" at 58px) - swapped to U+2011 non-breaking hyphen
  // (same glyph cut in Inter et al., no break opportunity).
  return String(html).split(/(<[^>]+>)/g).map((seg, i) => {
    if (i % 2 === 1) return seg;
    const lead = /^\s/.test(seg) ? ' ' : '';
    const trail = /\s$/.test(seg) ? ' ' : '';
    const core = seg.trim().replace(/\s+/g, '&nbsp;').replace(/[\u2010-\u2015-]/g, '\u2011');
    return lead + core + trail;
  }).join('');
}
function nbspJoinPlain(text) {
  return String(text).replace(/\s+/g, '\u00A0').replace(/[\u2010-\u2015-]/g, '\u2011');
}
// Computed text-wrap travels as widget CSS: the kit resets headings to
// `text-wrap: wrap`, while balanced source headings (golfclub CTA
// "Eine Runde in Issum?", text-wrap: balance) split into even lines instead
// of the greedy last-word wrap (r73).
function textWrapRules(idx, selector) {
  const out = [];
  let inherited = 'wrap';
  for (const g of ['desktop', 'tablet', 'mobile']) {
    if (repWidth[g] < 0) continue;
    const raw = actOf(idx, g)['text-wrap'];
    const v = ['balance', 'stable', 'nowrap'].includes(raw) ? raw : 'wrap';
    if (v === inherited) continue;
    out.push({g, rule: `${selector}{text-wrap:${v};}`});
    inherited = v;
  }
  return out;
}
// Button chrome (Runde 24): transparent source backgrounds must be emitted
// explicitly as rgba(0,0,0,0) - otherwise the kit default button background
// (secondary color; green on the HCM kit) shows through (Servora secondary
// hero button rendered as a solid green pill). Borders were dropped entirely.
function buttonChrome(idx, settings) {
  const a = actOf(idx, 'desktop');
  const bgRaw = String(a['background-color'] || '').trim().toLowerCase();
  const hasBg = settings.background_color || settings.__globals__?.background_color;
  if (!hasBg && (bgRaw === 'transparent' || /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0(?:\.0+)?\s*\)$/.test(bgRaw))) {
    settings.background_color = 'rgba(0,0,0,0)';
  }
  const bStyle = a['border-top-style'];
  const bWidth = pxVal(a['border-top-width'] || '');
  if (bStyle && bStyle !== 'none' && bWidth !== null && bWidth > 0) {
    // UA chrome styles (outset/inset/ridge on native <button>) are not valid
    // Elementor enum values - they abort the whole set-content write. Map any
    // visible border style Elementor cannot name to solid.
    settings.border_border = ['solid', 'double', 'dotted', 'dashed', 'groove'].includes(bStyle) ? bStyle : 'solid';
    settings.border_width = {unit:'px', top:String(bWidth), right:String(bWidth), bottom:String(bWidth), left:String(bWidth), isLinked:true};
    const bc = hexOf(a['border-top-color'] || '');
    if (bc) {
      const cid = project.kit_token_ids.colors?.[bc];
      if (cid) settings.__globals__ = {...(settings.__globals__||{}), border_color: `globals/colors?id=${cid}`};
      else settings.border_color = bc;
    }
  } else if (bStyle === 'none' || bWidth === 0) {
    // Runde 47 (Chocolate r46 hero CTA 48 vs 46px): borderless source
    // buttons inherited the kit default 1px solid button border (+2px
    // height/width everywhere). Emit none explicitly - same pattern as
    // the transparent background above (Runde 24).
    if (!settings.border_border) settings.border_border = 'none';
  }
}
// ---------- borders: element computed + pseudo-element (Runde 49) ----------
// Framer paints shared-edge rules (card grids, section tops, FAQ rows) as
// ::after borders - they never appear in element computed style, so the
// capture records pseudoBefore/pseudoAfter per sample. Emit native container
// borders (element wins per side, pseudo fills the rest) and compensate the
// box growth pseudo-sourced sides would add: shrink padding first, then
// margin by the remainder (the pseudo overlay added no layout size).
const BORDER_SIDES = ['top','right','bottom','left'];
// Container border_color is NOT responsive in Elementor (no _tablet/_mobile
// controls - the server tree validation rejects them as unknown keys,
// proven on more-nutrition gen-r37: 10 unknown border_color_tablet keys,
// apply aborted 12.12.2026). Per-breakpoint deviations collected here ship
// as media-scoped residual CSS in the residual pass (applyBorders fills it).
const borderColorOverrides = new Map(); // idx -> {tablet?: cssColor, mobile?: cssColor}
function pseudoBorderOf(idx, group) {
  const s = sampleAt(idx, group);
  if (!s) return null;
  let out = null;
  for (const src of [s.pseudoBefore, s.pseudoAfter]) {
    if (!src?.w) continue;
    const widths = {};
    let any = false;
    for (const sd of BORDER_SIDES) { widths[sd] = src.w[sd] ?? 0; if (widths[sd] > 0) any = true; }
    if (!any) continue;
    if (!out) out = {widths, style: src.style, color: src.color};
    else for (const sd of BORDER_SIDES) out.widths[sd] = Math.max(out.widths[sd], widths[sd]);
  }
  return out;
}
// Painted pseudo boxes (capture pseudoBoxBefore/After, 12.12.2026): status
// dots (dd::before circles, background via --dot), gradient scrims
// (.bento-main::after). Border-only boxes return null by default -
// applyBorders above already emits those as native container borders;
// emitting both paths would double-draw (lib/pseudo-decls.mjs holds the
// pure declaration builder; includeBorderOnly is for heading/text-editor
// widgets, which have no native pseudo-border path - r72).
function pseudoDeclsOf(idx, group, which, includeBorderOnly = false) {
  const s = sampleAt(idx, group);
  const box = s && (which === 'before' ? s.pseudoBoxBefore : s.pseudoBoxAfter);
  return pseudoBoxDeclarations(box, {includeBorderOnly});
}
function applyBorders(el, idx) {
  if (!el || el.elType !== 'container') return;
  const settings = el.settings || (el.settings = {});
  const mapStyle = (st) => ['solid','double','dotted','dashed','groove'].includes(st) ? st : 'solid';
  let inheritedW = null, inheritedC = null;
  // Snapshot the padding/margin settings emitted before borders: compensation
  // writes must read the ORIGINAL effective values per breakpoint, never the
  // already-compensated desktop key (double subtraction), and must overwrite
  // uncompensated variant keys dimsSetting emitted (r49 tablet drift).
  const origPad = {}, origMar = {}, origMinH = {};
  for (const g of ['desktop','tablet','mobile']) {
    const s2 = g === 'desktop' ? '' : `_${g}`;
    origPad[g] = settings[`padding${s2}`]; origMar[g] = settings[`margin${s2}`]; origMinH[g] = settings[`min_height${s2}`];
  }
  for (const g of ['desktop','tablet','mobile']) {
    if (repWidth[g] < 0) continue;
    const a = actOf(idx, g);
    const suf = g === 'desktop' ? '' : `_${g}`;
    const effDims = (snap, prop) => BORDER_SIDES.map(sd => {
      const emitted = snap[g] || snap.desktop;
      const v = emitted && (emitted.unit === 'px' || emitted.unit === undefined) ? parseFloat(emitted[sd]) : NaN;
      return Number.isFinite(v) ? v : (pxVal(a[`${prop}-${sd}`]) ?? 0);
    });
    const padEff = effDims(origPad, 'padding');
    const marEff = effDims(origMar, 'margin');
    const ew = BORDER_SIDES.map(sd => pxVal(a[`border-${sd}-width`]) ?? 0);
    const pw = pseudoBorderOf(idx, g);
    const useW = BORDER_SIDES.map((sd, i) => ew[i] > 0 ? ew[i] : (pw?.widths?.[sd] ?? 0));
    if (!useW.some(w => w > 0)) continue;
    let style = 'solid', colorRaw = null;
    for (let i = 0; i < 4; i++) if (ew[i] > 0) { style = a[`border-${BORDER_SIDES[i]}-style`] || 'solid'; colorRaw = a[`border-${BORDER_SIDES[i]}-color`]; break; }
    if (colorRaw === null && pw) { style = pw.style || 'solid'; colorRaw = pw.color; }
    if (!settings.border_border) settings.border_border = mapStyle(style);
    const box = {unit: 'px', top: String(useW[0]), right: String(useW[1]), bottom: String(useW[2]), left: String(useW[3]), isLinked: useW.every(w => w === useW[0])};
    if (JSON.stringify(box) !== JSON.stringify(inheritedW)) {
      settings[`border_width${suf}`] = box;
      if (g !== 'desktop' && inheritedW) report.variantsEmitted++;
    }
    inheritedW = box;
    if (colorRaw) {
      const chex = hexOf(colorRaw);
      const cid = chex ? project.kit_token_ids.colors?.[chex] : null;
      const cval = cid ? `globals/colors?id=${cid}` : (chex || colorRaw);
      if (cval !== inheritedC) {
        if (g === 'desktop') {
          settings.border_color = cval;
        } else {
          // No responsive border_color control on containers: queue the
          // deviation for media-scoped residual CSS (see map declaration).
          const ov = borderColorOverrides.get(idx) || {};
          ov[g] = chex || colorRaw;
          borderColorOverrides.set(idx, ov);
        }
        if (g !== 'desktop' && inheritedC !== null) report.variantsEmitted++;
      }
      inheritedC = cval;
    }
    // Compensation for pseudo-sourced sides: padding first, then margin.
    const padNew = [...padEff], marNew = [...marEff];
    let changed = false;
    for (let i = 0; i < 4; i++) {
      const sd = BORDER_SIDES[i];
      if (ew[i] > 0 || !(pw?.widths?.[sd] > 0)) continue;
      const need = useW[i];
      // With an effective min-height pin the border sits INSIDE the pinned
      // box (border-box) exactly like the source pseudo overlay - any
      // compensation double-counts (r51 invoice rows: pin 37 -> advance
      // dropped 1px/row). Only unpinned boxes grow by the border width.
      const mhSnap = origMinH[g] || origMinH.desktop;
      const hasMinPin = mhSnap && mhSnap.unit === 'px' && Number.isFinite(parseFloat(mhSnap.size));
      if ((sd === 'top' || sd === 'bottom') && hasMinPin) continue;
      const take = Math.min(Math.max(padNew[i], 0), need);
      padNew[i] = Math.round((padNew[i] - take) * 100) / 100;
      const rem = Math.round((need - take) * 100) / 100;
      if (rem > 0) marNew[i] = Math.round((marNew[i] - rem) * 100) / 100;
      changed = true;
    }
    const dimsObj = (vals) => ({unit: 'px', top: vals[0], right: vals[1], bottom: vals[2], left: vals[3], isLinked: vals.every(v => v === vals[0])});
    // Write whenever compensation changed this group's effective dims -
    // including overwriting an uncompensated dimsSetting variant key.
    if (changed && JSON.stringify(padNew) !== JSON.stringify(padEff)) {
      settings[`padding${suf}`] = dimsObj(padNew);
      if (g !== 'desktop') report.variantsEmitted++;
    }
    if (changed && JSON.stringify(marNew) !== JSON.stringify(marEff)) {
      settings[`margin${suf}`] = dimsObj(marNew);
      if (g !== 'desktop') report.variantsEmitted++;
    }
  }
}
// Computed linear/radial gradient -> two stops (first/last; Elementor carries
// exactly two) plus angle. Returns null when fewer than two stops parse.
function parseGradient(bgImg) {
  const open = bgImg.indexOf('('), close = bgImg.lastIndexOf(')');
  if (!(open > 0 && close > open)) return null;
  const inner = bgImg.slice(open + 1, close);
  const parts = []; let depth = 0, cur = '';
  for (const ch of inner) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  const isRadial = /radial-gradient/.test(bgImg);
  let angle = 180, start = 0;
  const first = parts[0] || '';
  const deg = first.match(/^(-?[\d.]+)deg$/);
  if (deg) { angle = parseFloat(deg[1]); start = 1; }
  else if (/^to\s/.test(first)) {
    angle = {'to top':0,'to top right':45,'to right top':45,'to right':90,'to bottom right':135,'to right bottom':135,'to bottom':180,'to bottom left':225,'to left bottom':225,'to left':270,'to top left':315,'to left top':315}[first.replace(/\s+/g,' ')] ?? 180;
    start = 1;
  } else if (isRadial && /^(circle|ellipse|closest|farthest|at\s)/.test(first)) start = 1;
  const stops = [];
  for (const part of parts.slice(start)) {
    const cm = part.match(/^(rgba?\([^)]+\)|#[0-9a-fA-F]{3,8})/);
    if (!cm) continue;
    const colr = hexOf(cm[1]);
    if (!colr) continue;
    const rest = part.slice(cm[0].length).trim();
    const pm = rest.match(/^(-?[\d.]+)%$/);
    stops.push({color: colr, pos: pm ? parseFloat(pm[1]) : null});
  }
  return stops.length >= 2 ? {from: stops[0], to: stops[stops.length - 1], angle, isRadial} : null;
}
function bgSettings(idx, settings, prefix='', allowGradient=false) {
  // display:contents nodes generate no box - their background never paints
  // in the source. Emitting it painted Servora's contents page-wrapper white
  // over the beige page background, hiding transparent sections (contact
  // form card invisible on white, gen-r44). Background LIFTING below is
  // unaffected (it deliberately turns a covering layer into this box).
  const measuredBg = ['desktop', 'tablet', 'mobile'].filter(g => repWidth[g] >= 0);
  const contentsAll = measuredBg.length > 0 && measuredBg.every(g => actOf(idx, g)['display'] === 'contents');
  const col = contentsAll ? null : hexOf(actOf(idx,'desktop')['background-color']);
  if (col) {
    const cid = project.kit_token_ids.colors?.[col];
    if (cid) settings.__globals__ = {...(settings.__globals__||{}), [`${prefix}background_color`]: `globals/colors?id=${cid}`};
    else settings[`${prefix}background_color`] = col;
  }
  const bgImg = contentsAll ? '' : (cssOf(idx,'desktop')['background-image'] || actOf(idx,'desktop')['background-image']);
  const m = typeof bgImg === 'string' && bgImg.match(/url\(["']?([^"')]+)["']?\)/);
  if (m) { recordImage(m[1], null, 'background'); const att = project.images[m[1]]?.attachment_id; settings.background_image = att ? {id: att, url: project.images[m[1]]?.url || m[1]} : {url: m[1]}; if (!att) report.fallbacks.push(`background-image ${m[1]} needs media registry (sideload/attachment)`); }
  // Background-Lifting (Ai2Kit-Konzept, 11.12.2026): Framer hero images are
  // not CSS backgrounds - a wrapper div with data-framer-background-image-wrapper
  // holds an <img> covering the box, siblings carry the content. Without
  // lifting, the img becomes a flow widget and the hero collapses (Servora:
  // 1416x780 img as image widget, card transparent). Lift the first such img
  // to the container background_image; the wrapper subtree is dropped by the
  // caller (buildNodeCore skips bg-wrapper subtrees, see container branch).
  if (!m && !settings.background_image) {
    const findBgImg = (i, depth = 0) => {
      const n = tree[i]; if (!n) return null;
      if (n.attrs?.['data-framer-background-image-wrapper'] !== undefined) {
        // Runde 35 (Chocolate): the wrapper must COVER this container - an
        // unbounded depth-2 search let a section grab a half-width column's
        // backdrop as its own background (onboarding halftone behind the
        // left text column too; the column itself lifts it correctly).
        // Runde 54: evaluate the cover test per breakpoint group. A desktop-
        // only check treated a mobile variant copy (desktop rects 0x0) as
        // covering and lifted a card image onto the whole section too.
        const coverChecks = ['desktop', 'tablet', 'mobile']
          .filter((g) => repWidth[g] >= 0)
          .map((g) => {
            const wr = sampleAt(i, g)?.rect;
            const ir = sampleAt(idx, g)?.rect;
            if (!wr || !ir || !(wr.w > 0 && wr.h > 0 && ir.w > 0 && ir.h > 0)) return null;
            return wr.x <= ir.x + 2 && wr.y <= ir.y + 2 && wr.x + wr.w >= ir.x + ir.w - 2 && wr.y + wr.h >= ir.y + ir.h - 2;
          })
          .filter((v) => v !== null);
        const coversSelf = coverChecks.length === 0 || coverChecks.every(Boolean);
        if (!coversSelf) return null;
        const stack = [i];
        while (stack.length) {
          const x = stack.pop();
          if (tree[x]?.tag === 'img' && tree[x].attrs?.src) {
            // Size gate (overtake run): lifting EVERY bg-wrapper img turned
            // 130 real image widgets (logos, icons, card thumbs - alt/link
            // semantics lost) into container backgrounds. The lift exists
            // for large hero/backdrop images whose flow-widget rendering
            // collapses the card - keep it to those (>= 400x200 at desktop).
            const rects = {desktop: sampleAt(x, 'desktop')?.rect || null, tablet: sampleAt(x, 'tablet')?.rect || null, mobile: sampleAt(x, 'mobile')?.rect || null};
            const bigAt = (g, mw, mh) => { const rr = rects[g]; return rr && rr.w >= mw && rr.h >= mh; };
            // Per-group gate (overtake sec3 mobile copies): breakpoint-variant
            // copies measure 0 at desktop, so a desktop-only gate never lifts
            // them and their cover layer collapses to 1px at mobile. Accept a
            // large rect at any group (mobile threshold lower: 390px viewport).
            if (bigAt('desktop', 400, 200) || bigAt('tablet', 400, 200) || bigAt('mobile', 300, 150)) return {src: tree[x].attrs.src, rects, imgIdx: x};
            continue;
          }
          for (const c of tree[x]?.children || []) stack.push(c);
        }
        return null;
      }
      // Depth gate (overtake run): only wrappers at this container's direct
      // child/grandchild level lift - an unbounded subtree search let the
      // SECTION container grab the hero photo as its own background (blue
      // sky bleeding behind the header, photo duplicated as section bg).
      if (depth >= 2) return null;
      for (const c of n.children || []) { const r = findBgImg(c, depth + 1); if (r) return r; }
      return null;
    };
    const lifted = findBgImg(idx);
    if (lifted) {
      const liftedSrc = lifted.src;
      recordImage(liftedSrc, null, 'background');
      const att = project.images[liftedSrc]?.attachment_id;
      settings.background_image = att ? {id: att, url: project.images[liftedSrc]?.url || liftedSrc} : {url: liftedSrc};
      settings.background_background = 'classic';
      captureLiftedImgMeta(tree[idx], lifted.imgIdx);
      if (!att) report.fallbacks.push(`background-image ${liftedSrc} needs media registry (sideload/attachment)`);
      report.fallbacks.push(`container tree ${idx}: background-image lifted from data-framer-background-image-wrapper img ${liftedSrc.split('/').pop()}`);
      // Lift min-height (overtake sec3 live find, 11.12.2026): an absolute
      // cover layer gets no height from content - without a min_height from
      // the lifted img rect the box collapses to ~1px and the photo is
      // invisible (selected-work cards: 1px layer instead of 556px). Only
      // fill gaps the authored-height block left open; variants follow the
      // same inherit-unless-different rule as heightApprox. Groups emit
      // independently: a mobile-only variant copy has no desktop rect, so
      // its min_height lands on the _mobile key only (overtake sec3 cards).
      const liftMinFree = (v) => !v || (v.unit === 'px' && typeof v.size === 'number' && v.size <= 1);
      if (settings.container_type && liftMinFree(settings.min_height)) {
        const rh = (g) => { const rr = lifted.rects?.[g]; return rr && rr.h >= 8 ? Math.round(rr.h) : null; };
        let inherited = null;
        for (const g of ['desktop', 'tablet', 'mobile']) {
          const v = rh(g);
          if (!v) continue;
          if (inherited === null && g === 'desktop') {
            settings.min_height = {unit: 'px', size: v};
            report.heightApprox.push({treeIndex: idx, from: 'bg-lift', emitted: 'min_height', value: settings.min_height});
          } else if (v !== inherited && liftMinFree(settings[`min_height_${g}`])) {
            settings[`min_height_${g}`] = {unit: 'px', size: v}; report.variantsEmitted++;
            if (inherited === null) report.heightApprox.push({treeIndex: idx, from: 'bg-lift', emitted: `min_height_${g}`, value: settings[`min_height_${g}`]});
          }
          inherited = v;
        }
      }
    }
  }
  // Gradient backgrounds (Framer overlays: hero scrim, card veils) map to the
  // container gradient controls (live schema: background_background=gradient
  // + color/color_b stops; Elementor gradients carry 2 stops, extra source
  // stops collapse to first/last). Servora hero: linear-gradient(90deg,
  // rgba(14,21,28,.92) 0%, .7 42%, .12 100%) was dropped entirely before.
  if (allowGradient && !m && typeof bgImg === 'string' && /gradient\(/.test(bgImg)) {
    const g = parseGradient(bgImg);
    if (g) {
      settings.background_background = 'gradient';
      settings.background_color = g.from.color;
      settings.background_color_stop = {unit: '%', size: g.from.pos ?? 0};
      settings.background_color_b = g.to.color;
      settings.background_color_b_stop = {unit: '%', size: g.to.pos ?? 100};
      settings.background_gradient_type = g.isRadial ? 'radial' : 'linear';
      if (!g.isRadial) settings.background_gradient_angle = {unit: 'deg', size: g.angle};
    } else {
      report.fallbacks.push(`container tree ${idx}: gradient background "${bgImg.slice(0, 80)}" could not be parsed into 2 stops - verify visually at Apply`);
    }
  }
}
// Lifted background images: object-fit maps onto background-size. Elementor's
// select only knows auto/cover/contain, so fill ships as 100% 100% residual
// CSS while the native control gets the closest valid fallback.
const BG_SIZE_NATIVE = new Set(['auto', 'cover', 'contain', 'initial']);
function captureLiftedImgMeta(node, imgIdx) {
  const sizes = {}, positions = {};
  for (const g of ['desktop', 'tablet', 'mobile']) {
    const r = sampleAt(imgIdx, g)?.rect;
    if (!r || !(r.w > 0 && r.h > 0)) continue;
    const a = actOf(imgIdx, g);
    sizes[g] = backgroundSizeForObjectFit(a['object-fit'], a['background-size']);
    const pos = bgPositionKeyword(a['object-position'] || a['background-position']);
    if (pos) positions[g] = pos;
  }
  node._bgImageMeta = {...(node._bgImageMeta || {}), sizes, positions};
}

// Lifted background layers (see lib/lift-background-layers.mjs): the image
// meta (size/position/repeat) and the overlay ride on the node, because the
// sample rows carry only the CSS declarations.
function bgLiftSettings(node, settings) {
  const meta = node?._bgImageMeta;
  if (meta) {
    settings.background_background = 'classic';
    const sizes = meta.sizes || {desktop: meta.size || 'cover'};
    const positions = meta.positions || {desktop: meta.position || 'center center'};
    const baseSize = sizes.desktop || sizes.tablet || sizes.mobile || 'cover';
    const nativeOf = (v) => BG_SIZE_NATIVE.has(v) ? v : 'auto';
    const baseNative = nativeOf(baseSize);
    settings.background_size = baseNative;
    for (const g of ['tablet', 'mobile']) {
      if (sizes[g] === undefined) continue;
      const nv = nativeOf(sizes[g]);
      if (nv !== baseNative) settings[`background_size_${g}`] = nv;
    }
    const effective = {};
    for (const g of ['desktop', 'tablet', 'mobile']) effective[g] = sizes[g] ?? sizes.desktop ?? baseSize;
    if (Object.values(effective).some((v) => !BG_SIZE_NATIVE.has(v))) node._bgSizeResidual = effective;
    else delete node._bgSizeResidual;
    const basePos = positions.desktop || positions.tablet || positions.mobile || 'center center';
    settings.background_position = basePos;
    for (const g of ['tablet', 'mobile']) {
      if (positions[g] && positions[g] !== basePos) settings[`background_position_${g}`] = positions[g];
    }
    settings.background_repeat = meta.repeat || 'no-repeat';
  }
  const ov = node?._bgOverlay;
  if (!ov) return;
  if (ov.gradient) {
    const g = parseGradient(ov.gradient);
    if (!g) {
      report.fallbacks.push(`background overlay "${String(ov.gradient).slice(0, 80)}" could not be parsed into 2 stops - verify visually at Apply`);
      return;
    }
    settings.background_overlay_background = 'gradient';
    settings.background_overlay_color = g.from.color;
    settings.background_overlay_color_stop = {unit: '%', size: g.from.pos ?? 0};
    settings.background_overlay_color_b = g.to.color;
    settings.background_overlay_color_b_stop = {unit: '%', size: g.to.pos ?? 100};
    settings.background_overlay_gradient_type = g.isRadial ? 'radial' : 'linear';
    if (!g.isRadial) settings.background_overlay_gradient_angle = {unit: 'deg', size: g.angle};
  } else if (ov.color) {
    const col = hexOf(ov.color);
    if (!col) return;
    settings.background_overlay_background = 'classic';
    settings.background_overlay_color = col;
  } else {
    return;
  }
  // Elementor's overlay opacity slider is 0..1 (default 0.5) - always state it.
  settings.background_overlay_opacity = {unit: 'px', size: Math.round((ov.opacity ?? 1) * 100) / 100};
}
// ---------- hover (ported from Ai2Kit emit/v3.ts hoverSettings) ----------
// Captured hover diffs live on the desktop sample row (`hover`); every widget
// maps the subset of controls it actually exposes. Containers get background,
// border, shadow and transform hover; buttons their own hover group.
function parseShadow(v) {
  const s = String(v ?? '').trim();
  if (!s) return undefined;
  if (s === 'none') return null;
  const color = s.match(/(rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}|transparent)/);
  if (!color) return undefined;
  const rest = s.replace(color[0], '').trim();
  const nums = (rest.match(/-?[\d.]+px/g) || []).map(parseFloat);
  if (nums.length < 3) return undefined;
  return {
    horizontal: Math.round(nums[0] * 100) / 100,
    vertical: Math.round(nums[1] * 100) / 100,
    blur: Math.round(nums[2] * 100) / 100,
    spread: Math.round((nums[3] ?? 0) * 100) / 100,
    color: hexOf(color[0]) || color[0],
    inset: /\binset\b/.test(s),
  };
}
const hoverOf = (idx) => hoverByIndex[idx] || sampleAt(idx, 'desktop')?.hover || null;
// Text widgets swallow their inline children (a <p> containing the <a> is one
// editor node), so the captured hover lives on the descendant anchor, not on
// the node that becomes the widget.
const descendantHover = (idx, depth = 0) => {
  if (depth > 8) return null;
  for (const c of tree[idx]?.children || []) {
    const h = hoverByIndex[c] || sampleAt(c, 'desktop')?.hover || descendantHover(c, depth + 1);
    if (h) return h;
  }
  return null;
};
const hoverForText = (idx) => hoverOf(idx) || descendantHover(idx);

// Residual values (lib/residual-css.mjs) are emitted once per tree node into a
// scoped stylesheet; the element only carries the marker class.
const residualSeen = new Set();
// Img boxes pinned via residual CSS instead of Elementor custom dimensions
// (non-default object-position; see the img branch in buildNodeCore).
const fitBoxPins = new Map();
const hoverResidualSeen = new Set();
const taggedAncestorIdxs = new Set();
const taggedHoverTargets = new Set();
const genParentByTreeIdx = new Map();
function residualFor(idx) {
  const {declarations, reasons} = residualDeclarations(actOf(idx, 'desktop'), {authored: cssOf(idx, 'desktop'), rect: rectOf(idx, 'desktop')});
  // System-font stacks are NEVER dropped against the inventory body font
  // (12.12.2026): the kit body font is not set from inv.body.fontFamily
  // and typography controls emit only the first family ('Source'), so the
  // fallback stack ('Source, system-ui, sans-serif') must travel as
  // residual - dropping it drifted golfclub text metrics by -184px when
  // the capture started recording body.fontFamily.
  // Fixed-height clipping (Runde 37, Chocolate onboarding card): Elementor
  // containers have no height control (live schema: min_height only), so a
  // measured card whose in-flow content is taller than its box (Framer
  // absolute rows inside a 376px card; flow emission grows it to 535px and
  // recenters the wrapper) needs an explicit height+overflow clip. Fires
  // only when nothing PAINTED (text/img/svg descendants) exceeds the box -
  // overflowing decoration that must stay visible blocks the clip.
  {
    const node = tree[idx];
    if (node && (node.children || []).length) {
      // Every measured group must agree (one CSS height serves all of them):
      // in-flow content taller than the box at every group, while nothing
      // painted (leaf text/img/svg boxes, incl. absolute subtrees) exceeds
      // the smallest measured box height. Absolute subtrees do not count
      // toward the extent - they never grew the source box either, and
      // clipping sections for stray absolute overflow would cut content.
      const groups = ['desktop', 'tablet', 'mobile'].filter((g) => {
        if (repWidth[g] < 0) return false;
        const b = sampleAt(idx, g)?.rect;
        return b && b.w > 0 && b.h > 0;
      });
      if (groups.length) {
        let hMin = Infinity;
        const perGroup = groups.map((g) => {
          const base = sampleAt(idx, g).rect;
          hMin = Math.min(hMin, base.h);
          let extent = 0, painted = 0;
          const walkD = (i2, inFlow) => {
            const n2 = tree[i2];
            if (!n2) return;
            const a2 = actOf(i2, g);
            const flow = inFlow && a2.position !== 'absolute' && a2.position !== 'fixed';
            const r2 = sampleAt(i2, g)?.rect;
            if (r2 && r2.w > 0 && r2.h > 0) {
              if (flow) extent = Math.max(extent, r2.y + r2.h);
              // Painted = LEAF boxes only (container text is aggregated from
              // descendants and would always count the container's own bottom).
              if (!(n2.children || []).length && ((n2.text || '').trim() || ['img', 'svg', 'picture', 'video'].includes(n2.tag))) painted = Math.max(painted, r2.y + r2.h);
            }
            for (const c of n2.children || []) walkD(c, flow);
          };
          for (const c of node.children) walkD(c, true);
          return {base, extent, painted};
        });
        const fires = perGroup.every(({base, extent, painted}) =>
          extent > base.y + hMin + 8 && painted - base.y <= hMin + 2);
        if (fires) {
          declarations.height = `${Math.round(hMin * 100) / 100}px`;
          declarations.overflow = 'hidden';
          reasons.push('fixed-height');
        }
      }
    }
    // Fill-image parent clip (Runde 38, logo strip): a lone <img> that
    // exactly fills its wrapper (source box 100x29.34) renders at intrinsic
    // aspect in Elementor (100x49) and stretches every ancestor. Pin the
    // wrapper to its measured box; the img's own object-fit residual crops
    // inside it. Only fires when the img covers the wrapper at every
    // measured group (painted content cannot be lost - source paints the
    // img only inside this box).
    if (node && (node.children || []).length === 1 && tree[node.children[0]]?.tag === 'img' && !declarations.height) {
      const imgIdx = node.children[0];
      const groups = ['desktop', 'tablet', 'mobile'].filter((g) => {
        if (repWidth[g] < 0) return false;
        const b = sampleAt(idx, g)?.rect;
        return b && b.w > 0 && b.h > 0;
      });
      if (groups.length) {
        let hMin = Infinity;
        const covers = groups.every((g) => {
          const b = sampleAt(idx, g).rect;
          const ir = sampleAt(imgIdx, g)?.rect;
          if (!ir || !(ir.w > 0) || !(ir.h > 0)) return false;
          hMin = Math.min(hMin, b.h);
          return ir.w >= b.w - 2 && ir.h >= b.h - 2 && ir.x <= b.x + 2 && ir.y <= b.y + 2;
        });
        if (covers) {
          declarations.height = `${Math.round(hMin * 100) / 100}px`;
          declarations.overflow = 'hidden';
          reasons.push('fixed-height');
        }
      }
    }
  }
  const kept = reasons.filter((r) => r !== 'system-font' || declarations['font-family']);
  if (!Object.keys(declarations).length) return null;
  return {declarations, reasons: kept};
}
const hoverBorderColor = (h) => h['border-top-color'] ?? h['border-bottom-color'] ?? h['border-left-color'] ?? h['border-right-color'];
function hoverBackground(settings, prefix, h) {
  const img = h['background-image'];
  if (typeof img === 'string' && /gradient\(/.test(img)) {
    const g = parseGradient(img);
    if (g) {
      settings[`${prefix}_background`] = 'gradient';
      settings[`${prefix}_color`] = g.from.color;
      settings[`${prefix}_color_stop`] = {unit: '%', size: g.from.pos ?? 0};
      settings[`${prefix}_color_b`] = g.to.color;
      settings[`${prefix}_color_b_stop`] = {unit: '%', size: g.to.pos ?? 100};
      settings[`${prefix}_gradient_type`] = g.isRadial ? 'radial' : 'linear';
      if (!g.isRadial) settings[`${prefix}_gradient_angle`] = {unit: 'deg', size: g.angle};
      return;
    }
  }
  if (h['background-color'] === undefined && img === undefined) return;
  settings[`${prefix}_background`] = 'classic';
  // Transparent on hover (ghost buttons) is a real value, not "unset".
  settings[`${prefix}_color`] = hexOf(h['background-color']) || 'rgba(0,0,0,0)';
}
function hoverShadow(settings, prefix, h) {
  if (h['box-shadow'] === undefined) return;
  const sh = parseShadow(h['box-shadow']);
  if (sh?.inset) return;
  settings[`${prefix}_box_shadow_type`] = 'yes';
  settings[`${prefix}_box_shadow`] = sh
    ? {horizontal: sh.horizontal, vertical: sh.vertical, blur: sh.blur, spread: sh.spread, color: sh.color}
    : {horizontal: 0, vertical: 0, blur: 0, spread: 0, color: 'rgba(0,0,0,0)'};
}
function hoverTransform(settings, h, seconds) {
  if (h.transform === undefined && !h._authoredTransform) return;
  const t = matrixParts(h.transform);
  // Authored percentage translates stay percentages (the computed matrix
  // freezes them to the sampled viewport's px); px authored values take the
  // same path and produce the identical px settings as the matrix.
  const authored = parseAuthoredTranslate(h._authoredTransform);
  if (authored?.x) {
    settings._transform_translate_popover_hover = 'transform';
    settings._transform_translateX_effect_hover = {unit: authored.x.unit, size: Math.round(authored.x.value * 100) / 100};
  }
  if (authored?.y) {
    settings._transform_translate_popover_hover = 'transform';
    settings._transform_translateY_effect_hover = {unit: authored.y.unit, size: Math.round(authored.y.value * 100) / 100};
  }
  if (!authored && t) {
    if (Math.abs(t.x) > 0.01 || Math.abs(t.y) > 0.01) {
      settings._transform_translate_popover_hover = 'transform';
      if (Math.abs(t.x) > 0.01) settings._transform_translateX_effect_hover = {unit: 'px', size: Math.round(t.x * 100) / 100};
      if (Math.abs(t.y) > 0.01) settings._transform_translateY_effect_hover = {unit: 'px', size: Math.round(t.y * 100) / 100};
    }
  }
  if (t && Math.abs(t.rotate) > 0.01) {
    settings._transform_rotate_popover_hover = 'transform';
    settings._transform_rotateZ_effect_hover = {unit: 'deg', size: Math.round(t.rotate * 100) / 100};
  }
  if (t && Math.abs(t.scaleX - 1) > 0.001) {
    settings._transform_scale_popover_hover = 'transform';
    settings._transform_scale_effect_hover = {unit: 'px', size: Math.round(t.scaleX * 1000) / 1000};
  }
  if (seconds !== null) settings._transform_transition_hover = {unit: 'ms', size: Math.round(seconds * 1000)};
}
function hoverSettings(settings, idx, kind, opts = {}) {
  const h = opts.hover || hoverOf(idx);
  if (!h) return;
  const before = Object.keys(settings).length;
  const sec = transitionSeconds(h['transition-duration']);
  switch (kind) {
    case 'button':
      if (hexOf(h.color)) settings.hover_color = hexOf(h.color);
      hoverBackground(settings, 'button_background_hover', h);
      if (hexOf(hoverBorderColor(h)) && settings.border_border) settings.button_hover_border_color = hexOf(hoverBorderColor(h));
      hoverShadow(settings, 'button_hover_box_shadow', h);
      if (sec !== null) settings.button_hover_transition_duration = {unit: 's', size: sec};
      break;
    case 'heading':
      // The heading's hover color targets its link.
      if ((opts.html || '').includes('<a') && hexOf(h.color)) {
        settings.title_hover_color = hexOf(h.color);
        if (sec !== null) settings.title_hover_color_transition_duration = {unit: 's', size: sec};
      }
      break;
    case 'text':
      if ((opts.html || '').includes('<a') && hexOf(h.color)) {
        settings.link_hover_color = hexOf(h.color);
        if (sec !== null) settings.link_hover_color_transition_duration = {unit: 's', size: sec};
      }
      break;
    case 'image':
      if (h.opacity !== undefined) settings.opacity_hover = {unit: '', size: Math.round(parseFloat(h.opacity) * 100) / 100};
      if (sec !== null) settings.background_hover_transition = {unit: 'px', size: sec};
      break;
    case 'container': {
      hoverBackground(settings, 'background_hover', h);
      const bc = hexOf(hoverBorderColor(h));
      const a = actOf(idx, 'desktop');
      const side = ['top','bottom','left','right'].find((sd) => (pxVal(a[`border-${sd}-width`]) ?? 0) > 0 && (a[`border-${sd}-style`] ?? 'none') !== 'none');
      if (bc && side) {
        const style = a[`border-${side}-style`];
        settings.border_hover_border = ['solid','double','dotted','dashed','groove'].includes(style) ? style : 'solid';
        const w = ['top','right','bottom','left'].map((sd) => pxVal(a[`border-${sd}-width`]) ?? 0);
        settings.border_hover_width = {unit: 'px', top: w[0], right: w[1], bottom: w[2], left: w[3], isLinked: w.every((x) => x === w[0])};
        settings.border_hover_color = bc;
      }
      hoverShadow(settings, 'box_shadow_hover', h);
      if (sec !== null) {
        settings.background_hover_transition = {unit: 'px', size: sec};
        settings.border_hover_transition = {unit: 'px', size: sec};
      }
      break;
    }
  }
  hoverTransform(settings, h, sec);
  if (Object.keys(settings).length > before) {
    report.hover.mapped++;
    report.mapped.push({idx, tag: kind, to: `hover:${kind}`, id: settings._id || ''});
  }
}

// ---------- accordion (emission in lib/accordion.mjs) ----------
const accordionElement = createAccordionBuilder({
  tree, actOf, hoverOf, deepestTextIdx, makeId, typoSettings, hexOf, cleanHtml,
  hoverAncestorByTarget, pseudoBorderOf,
  colorTokenIds: project.kit_token_ids?.colors || {},
  onFallback: (m) => report.fallbacks.push(m),
});

function motionNote(idx, node) {
  const css = cssOf(idx,'desktop');
  const bits = [];
  if (css['transition'] && css['transition'] !== 'none') bits.push(`transition: ${css['transition']}`);
  if (css['animation'] && css['animation'] !== 'none') bits.push(`animation: ${css['animation']}`);
  if (bits.length) report.motion.push({treeIndex: idx, tag: node.tag, class: node.attrs?.class||'', note: bits.join(' | ')});
}
function classesOf(node) { return (node.attrs?.class||'').trim(); }

// ---------- recursive builder ----------
const usedIds = new Set();
// SVG sprite pre-pass (overtake run 10.12.2026): Framer defines shared icons
// once in a hidden <svg id="..."> and instances reference them via
// <use href="#id">. The generator must inline the definition into each
// instance (the definition alone would become a stray 300px widget/root)
// and drop definition-only svgs. var(--token, fallback) fills resolve to
// their fallback (balanced one level of parens, e.g. rgb(...)).
const svgDefs = {};
const svgReferencedIds = new Set();
for (const n of tree) {
  const html = n.html || '';
  for (const m of html.matchAll(/<use[^>]*href="#([\w-]+)"/g)) svgReferencedIds.add(m[1]);
  for (const m of html.matchAll(/<svg([^>]*)>([\s\S]*?)<\/svg>/g)) {
    const idMatch = m[1].match(/\bid="([\w-]+)"/);
    if (idMatch && !svgDefs[idMatch[1]]) {
      svgDefs[idMatch[1]] = {viewBox: (m[1].match(/viewBox="([^"]+)"/) || [])[1] || null, inner: m[2]};
    }
  }
}
const resolveUseRef = (svg) => {
  const use = svg.match(/<use[^>]*href="#([\w-]+)"/);
  if (!use || !svgDefs[use[1]]) return svg;
  const def = svgDefs[use[1]];
  const resolved = `<svg${def.viewBox ? ` viewBox="${def.viewBox}"` : ''} width="100%" height="100%">${def.inner}</svg>`;
  // No var() fallback substitution here: the caller resolves vars against
  // the captured instance custom properties (svgFills.vars) first and only
  // then falls back - substituting fallbacks here loses the instance paint
  // (Framer stars: fill-opacity var=1 / fill var=#ff5a1f vs fallbacks 0/black).
  return resolved;
};

// Masked-icon nodes (Chocolate r35): Framer icon components paint via
// background-color + mask-image:url("data:image/svg+xml,...glyph...") - the
// glyph paths carry fill="var(--hash, rgb(dark))" and the element's own
// background-color is the real paint. Emitting the background alone renders
// a solid white square (measured: 12 slack tiles). Decode the mask svg and
// paint it with the element background color as an inline-svg widget.
const maskSvgOf = (i) => {
  for (const g of ['desktop', 'tablet', 'mobile']) {
    if (repWidth[g] < 0) continue;
    const mi = actOf(i, g)['mask-image'] || '';
    // The URI carries escaped quotes and rgb() parens - cut at the LAST
    // </svg> instead of the first quote/paren.
    const start = mi.indexOf('data:image/svg+xml,');
    if (start < 0) continue;
    const rest = mi.slice(start + 'data:image/svg+xml,'.length);
    const end = rest.lastIndexOf('</svg>');
    if (end < 0) continue;
    let dec = rest.slice(0, end + 6);
    try { dec = decodeURIComponent(dec); } catch {}
    dec = dec.replace(/\\"/g, '"').replace(/%23/g, '#');
    if (!dec.includes('<svg')) continue;
    const bg = hexOf(actOf(i, g)['background-color'] || '');
    if (bg) dec = dec.replace(/var\((--[\w-]+)(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g, bg);
    dec = dec.replace(/<svg[^>]*>/i, '<svg width="100%" height="100%">');
    return dec;
  }
  return null;
};

// Leading inline-SVG pre-pass (Chocolate r35): Framer icon components place
// the <svg> as a direct child before the text block (security badge tiles,
// payroll card icons) - capture keeps it in the parent's html only (no tree
// node), so the container branch dropped the icon entirely (each badge row
// lost its 24px icon + 24px gap). Synthesize one leaf node per leading <svg>
// appended at the inventory end (original indices - hover/accordions - stay
// valid) with sample rows cloned from the parent (svgRect/svgFills carry the
// icon geometry and instance vars), so the svg branch builds it normally.
{
  const leading = [];
  tree.forEach((n, idx) => {
    if (!n || !(n.children || []).length) return;
    const html = String(n.html || '').trimStart();
    if (!html.startsWith('<svg')) return;
    const svgs = [];
    let pos = 0;
    for (const m of html.matchAll(/<svg[\s\S]*?<\/svg>/gi)) {
      if (m.index !== pos) break;
      svgs.push(m[0]);
      pos += m[0].length;
      while (html[pos] === ' ' || html[pos] === '\t' || html[pos] === '\n' || html[pos] === '\r') pos++;
    }
    if (svgs.length) leading.push({idx, svgs});
  });
  let synthesized = 0;
  for (const {idx, svgs} of leading) {
    const parent = tree[idx];
    const synth = svgs.map((markup, svgIndex) => {
      const newIdx = tree.length;
      tree.push({tag: 'div', attrs: {}, text: '', html: markup, children: [], parent: idx});
      for (const w of widths) {
        const rows = samples[w] || (samples[w] = []);
        const src = rows[idx];
        const clone = src ? JSON.parse(JSON.stringify(src)) : {css: {}, actual: {}, rect: null};
        const sr = clone.svgRect;
        if (sr && sr.w > 0 && sr.h > 0) clone.rect = {x: sr.x, y: sr.y, w: sr.w, h: sr.h};
        else if (svgs.length === 1 && src?.rect && src.rect.w > 0) {
          // Runde 38 (Servora list rows, measured): inventories without a
          // captured svgRect would pin the synthesized icon to the whole
          // row box (344x21 instead of the 18px glyph). Derive the icon
          // box from flex-row arithmetic on the parent sample: content
          // width minus visible sibling widths minus the gaps between
          // them (icon is the leading item). Height follows the viewBox
          // ratio. Only for flex-row parents - anything else keeps the
          // parent-rect fallback above.
          const pAct = src.actual || {};
          const pDisp = pAct.display || '';
          const pDir = pAct['flex-direction'] || 'row';
          if ((pDisp === 'flex' || pDisp === 'inline-flex') && pDir.startsWith('row')) {
            const padL = pxVal(pAct['padding-left'] || '') || 0;
            const padR = pxVal(pAct['padding-right'] || '') || 0;
            const padT = pxVal(pAct['padding-top'] || '') || 0;
            const gapC = pxVal(pAct['column-gap'] || '') || 0;
            let sibW = 0, sibN = 0;
            for (const c of parent.children || []) {
              const cr = rows[c]?.rect;
              if (cr && cr.w > 0) { sibW += cr.w; sibN++; }
            }
            const iconW = src.rect.w - padL - padR - sibW - gapC * sibN;
            const vb = String(markup).match(/viewBox="([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)"/);
            const ratio = vb ? (parseFloat(vb[4]) / parseFloat(vb[3])) : 1;
            if (iconW >= 4 && iconW <= src.rect.w * 0.6 && Number.isFinite(ratio) && ratio > 0) {
              const derived = {x: src.rect.x + padL, y: src.rect.y + padT, w: Math.round(iconW * 100) / 100, h: Math.round(iconW * ratio * 100) / 100};
              clone.rect = derived;
              clone.svgRect = derived;
            }
          }
        }
        clone.actual = clone.actual || {};
        if (!clone.actual.display || clone.actual.display === 'none') clone.actual.display = 'block';
        clone.actual.position = 'static';
        // The parent box chrome (badge tile padding/background) must not leak
        // into the icon widget: the chrome re-wrap read the cloned padding
        // and added 48px per badge row (r36 measured).
        for (const o of [clone.actual, clone.css]) {
          if (!o) continue;
          for (const k of Object.keys(o)) if (k.startsWith('padding-')) o[k] = '0px';
          if ('background-color' in o) o['background-color'] = 'rgba(0, 0, 0, 0)';
          if ('border-top-left-radius' in o) o['border-top-left-radius'] = '0px';
        }
        // The cloned parent sample carries svgFills for EVERY svg in the
        // parent (capture order = document order); a synthesized leaf is
        // ONE of them - slice to its own entry so mixed-color sibling
        // icons do not inherit the first sibling's paint (gen-r41).
        if (Array.isArray(clone.svgFills) && svgs.length > 1 && clone.svgFills.length === svgs.length) {
          clone.svgFills = clone.svgFills[svgIndex] ? [clone.svgFills[svgIndex]] : [];
        }
        rows[newIdx] = clone;
      }
      synthesized++;
      return newIdx;
    });
    parent.children = [...synth, ...parent.children];
  }
  if (synthesized) report.fallbacks.push(`leading-svg pre-pass: ${synthesized} icon(s) synthesized from parent html (container-direct <svg> without tree node)`);
}

function buildNodeCore(idx, sectionIdx, depth) {
  const node = tree[idx];
  if (!node) return null;
  motionNote(idx, node);
  // SEO scans on text-bearing nodes only (links nested in paragraphs/headings are not visited as elements;
  // restricting by tag avoids counting the same link once per ancestor, since node.html is subtree markup)
  if (['a','p','li','h1','h2','h3','h4','h5','h6','button','span'].includes(node.tag)) {
    const htmlNoSvg = String(node.html||'').replace(/<svg[\s\S]*?<\/svg>/gi,''); // <use href="#…"> are icon refs, not page anchors
    for (const m of htmlNoSvg.matchAll(/href="#([\w-]+)"/g)) report.seo.anchorHrefs.push('#'+m[1]);
    if (typeof node.attrs?.href === 'string' && node.attrs.href.startsWith('#')) report.seo.anchorHrefs.push(node.attrs.href);
    for (const m of String(node.html||'').matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)) {
      const lt = m[1].replace(/<[^>]+>/g,'').trim();
      if (/^(hier|klick|click|mehr erfahren|read more|learn more)/i.test(lt)) report.seo.floskelLinks.push({idx, text: lt.slice(0,40)});
    }
  }
  const act = actOf(idx,'desktop');
  const display = act['display'] || '';
  // Accordion roots are emitted as one nested-accordion widget (items from the
  // captured panels); their internal trigger/panel nodes never rebuild.
  {
    const acc = accordionsByRoot.get(idx);
    if (acc) {
      const accEl = accordionElement(idx, acc, sectionIdx);
      if (accEl) {
        report.accordions.push({treeIndex: idx, items: accEl.settings.items.length, multiple: acc.multiple});
        report.mapped.push({idx, tag: node.tag, to: 'nested-accordion', id: accEl.id});
        return accEl;
      }
      report.fallbacks.push(`accordion tree ${idx}: ${acc.items?.length || 0} captured item(s) below the minimum, rebuilding as container`);
    }
  }
  const el = {id: makeId(sectionIdx, idx), elType:'container', settings:{}, elements:[], _treeIndex: idx};
  if (usedIds.has(el.id)) { let n=1; while (usedIds.has(el.id+n)) n++; el.id = el.id + n; }
  usedIds.add(el.id);
  const tag = node.tag;
  const addDims = (settings, key, prefix) => {
    const d = dimsSetting(idx, prefix);
    if (!d) return;
    settings[key] = d.desktop;
    if (d.tablet) settings[`${key}_tablet`] = d.tablet;
    if (d.mobile) settings[`${key}_mobile`] = d.mobile;
  };
  // Runde 29: Framer pill buttons size to their circled icon (38px) while the
  // button widget only carries text (18px line) - the unmapped icon chrome
  // collapsed every Servora button from 52px to 34px at all breakpoints.
  // Compensate the height loss via text_padding so total button height and
  // vertical centering match the source; the circle glyph itself stays
  // unmapped (existing fallback note). Icon chrome = square-ish text-less
  // descendant taller than the text line-height.
  const compensateButtonIconPadding = () => {
    // Pseudo-element border buttons (Framer button components paint the
    // pill outline as ::after border - invisible to element computed
    // style, recorded as pseudoAfter): buttonChrome emitted 'none' from
    // the element border; re-emit the pseudo border natively and shrink
    // text_padding by the border widths so the box stays identical (the
    // pseudo overlay added no layout size - chocolate nav CTA pill).
    {
      const pw = (!el.settings.border_border || el.settings.border_border === 'none') ? pseudoBorderOf(idx, 'desktop') : null;
      if (pw && BORDER_SIDES.some(sd => (pw.widths[sd] || 0) > 0)) {
        const w = pw.widths;
        el.settings.border_border = ['solid','double','dotted','dashed','groove'].includes(pw.style) ? pw.style : 'solid';
        el.settings.border_width = {unit:'px', top:String(w.top || 0), right:String(w.right || 0), bottom:String(w.bottom || 0), left:String(w.left || 0), isLinked: BORDER_SIDES.every(sd => (w[sd] || 0) === (w.top || 0))};
        const bc = hexOf(pw.color || '');
        if (bc) {
          const cid = project.kit_token_ids.colors?.[bc];
          if (cid) el.settings.__globals__ = {...(el.settings.__globals__ || {}), border_color: `globals/colors?id=${cid}`};
          else el.settings.border_color = bc;
        }
        for (const g of ['desktop', 'tablet', 'mobile']) {
          const key = g === 'desktop' ? 'text_padding' : `text_padding_${g}`;
          const pad = el.settings[key];
          if (!pad) continue;
          el.settings[key] = shrinkPadByBorder(pad, w);
        }
        report.fallbacks.push(`button tree ${idx}: pill outline is a ::after pseudo border (${pw.widths.top || 0}px ${pw.style || 'solid'} ${bc || pw.color || ''}) - emitted as native border, text_padding shrunk by the border widths`);
      }
    }
    const textIdx = deepestTextIdx(idx);
    const perGroup = {};
    const iconHByGroup = {};
    for (const g of ['desktop','tablet','mobile']) {
      if (repWidth[g] < 0) continue;
      const lh = pxVal(actOf(textIdx, g)['line-height']);
      let iconH = 0;
      const walkIcon = (i) => {
        const n = tree[i]; if (!n) return;
        const r = sampleAt(i, g)?.rect;
        if (r && r.h > 0 && r.w > 0 && Math.abs(r.w - r.h) <= 2 && !(n.text || '').trim()) iconH = Math.max(iconH, r.h);
        for (const c of n.children || []) walkIcon(c);
      };
      for (const c of node.children || []) walkIcon(c);
      iconHByGroup[g] = iconH;
      // Runde 30: only circled-icon chrome (>=28px, clearly taller than the
      // text line) triggers compensation - small inline arrow icons (~20-23px
      // in text-link buttons) inflated Servora "Read Article" buttons by 2px.
      const iconExtra = iconCompensationExtra(iconH, lh);
      if (iconExtra) perGroup[g] = iconExtra;
      // Stretch-to-row buttons (chocolate nav CTA: anchor stretched to the
      // 40px nav row, content only 34px): the measured rect exceeds
      // padding + one text line - distribute the leftover into the
      // vertical padding so the button keeps its measured height (same
      // rule as the nav item padding compensation). Single-line texts
      // only (wrapped two-line buttons measure taller for real).
      {
        const lhSet = el.settings[`typography_line_height${g === 'desktop' ? '' : `_${g}`}`] || el.settings.typography_line_height;
        const fsSet = el.settings[`typography_font_size${g === 'desktop' ? '' : `_${g}`}`] || el.settings.typography_font_size;
        // Fluid font sizes (unit 'fluid') yield no settings px - fall back
        // to the computed px values or the stretch estimate never fires
        // (golfclub tab buttons 42px authored height stayed 26.6px, r73).
        const fsPx = fsSet && fsSet.unit === 'px' ? Number(fsSet.size) : pxVal(actOf(textIdx, g)['font-size']);
        const lhPx = (lhSet && fsPx ? (lhSet.unit === 'em' ? Number(lhSet.size) * fsPx : lhSet.unit === 'px' ? Number(lhSet.size) : null) : null) ?? pxVal(actOf(textIdx, g)['line-height']);
        const rectH = sampleAt(idx, g)?.rect?.h;
        // Native <button> text sits on the button node itself (textIdx ===
        // idx): its rect IS the button height, so the single-line guard
        // must compare against the line height, not the box height.
        const textH = textIdx === idx ? lhPx : sampleAt(textIdx, g)?.rect?.h;
        const padT = pxVal(actOf(idx, g)['padding-top']) ?? 0;
        const padB = pxVal(actOf(idx, g)['padding-bottom']) ?? 0;
        const bwT = pxVal(actOf(idx, g)['border-top-width']) ?? 0;
        const bwB = pxVal(actOf(idx, g)['border-bottom-width']) ?? 0;
        const extra = stretchLeftoverExtra({lhPx, rectH, textH, padT, padB, borderT: bwT, borderB: bwB});
        if (extra && (!perGroup[g] || extra > perGroup[g])) perGroup[g] = extra;
        // Authored fixed height (golfclub tabs: height:42px) sizes the box
        // outright - distribute the full leftover (no 24px cap) so the
        // pill keeps its authored height.
        const authoredH = pxVal(cssOf(idx, g)['height']) ?? pxVal(cssOf(idx, g)['min-height']);
        if (authoredH !== null && rectH >= authoredH - 1 && lhPx) {
          const left = authoredH - padT - padB - bwT - bwB - lhPx;
          if (left > 1) {
            const e2 = Math.round((left / 2) * 100) / 100;
            if (!perGroup[g] || e2 > perGroup[g]) perGroup[g] = e2;
          }
        }
      }
    }
    if (!Object.keys(perGroup).length) return;
    const padKey = (g) => g === 'desktop' ? 'text_padding' : `text_padding_${g}`;
    const rawBase = (g) => el.settings[padKey(g)] || el.settings.text_padding || {unit:'px', top:0, right:0, bottom:0, left:0, isLinked:false};
    const bases = {desktop: rawBase('desktop'), tablet: rawBase('tablet'), mobile: rawBase('mobile')};
    const withExtra = withVerticalExtra;
    if (perGroup.desktop) el.settings.text_padding = withExtra(bases.desktop, perGroup.desktop);
    for (const g of ['tablet','mobile']) {
      if (!perGroup[g]) continue;
      const adj = withExtra(bases[g], perGroup[g]);
      const inherited = perGroup.desktop ? withExtra(bases.desktop, perGroup.desktop) : bases[g];
      // Runde 29: addDims may have already emitted _tablet/_mobile padding
      // variants with UNcompensated values - those override the inherited
      // desktop value at that breakpoint, so an existing variant key must
      // always be overwritten with the compensated one.
      if (padKey(g) in el.settings || JSON.stringify(adj) !== JSON.stringify(inherited) || !el.settings.text_padding) el.settings[padKey(g)] = adj;
    }
    const lhD = pxVal(actOf(textIdx, 'desktop')['line-height']);
    if ((iconHByGroup.desktop || 0) >= 28) report.fallbacks.push(`button tree ${idx}: icon chrome ${iconHByGroup.desktop || iconHByGroup.mobile || 0}px taller than text line ${lhD || '?'}px - compensated via text_padding (circle icon itself unmapped)`);
    else report.fallbacks.push(`button tree ${idx}: measured height exceeds padding + text line (stretch) - compensated via text_padding`);
  };
  // Authored fixed button width (golfclub tabs: width:43px on <button>):
  // the button widget shrink-wraps text+padding (31.5px measured live) -
  // pin the authored px width where the measured rect sits on it (r73).
  // The width only takes effect with the _element_width:'initial'
  // companion (the form-widget pattern: a bare _element_custom_width
  // emits CSS the frontend width control never picks up - proven live
  // 31.5px with the pin alone, r73).
  const authoredButtonWidth = () => {
    let inheritedW = null;
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      const aw = pxVal(cssOf(idx, g)['width']);
      const r = sampleAt(idx, g)?.rect;
      if (aw === null || !r || Math.abs(r.w - aw) > 2) continue;
      if (inheritedW !== null && Math.abs(aw - inheritedW) <= 0.5) continue;
      el.settings[g === 'desktop' ? '_element_custom_width' : `_element_custom_width_${g}`] = {unit: 'px', size: aw};
      el.settings._element_width = 'initial';
      inheritedW = aw;
    }
  };
  // Runde 30: text-link buttons (transparent pill-less links, Servora "Read
  // Article") render as inline-level boxes in Elementor - the line-box
  // strut of the inherited 17px/25.5px font adds ~5px vs the block-level
  // source link. Block-level flex removes the strut (full-width like source).
  const textLinkFlexCss = () => {
    const p = el.settings.text_padding;
    if (p && (p.top || 0) === 0 && el.settings.background_color === 'rgba(0,0,0,0)' && !el.settings.custom_css) {
      el.settings.custom_css = '.elementor-button{display:flex}';
    }
  };
  const visibleText = (node.text||'').trim();
  const hasElementChildren = (node.children||[]).length > 0;
  const onlyInlineChildren = hasElementChildren && (node.children||[]).every(c => INLINE_TAGS.has(tree[c]?.tag));
  const isTextLeaf = (!hasElementChildren || onlyInlineChildren) && visibleText;
  // Helpers for the link/button collapse guards below: a button widget can
  // only carry one text (+ optional icon). Wrapping richer content (curevanta
  // run 10.12.2026: Framer cards are <a> around img + h3 + p + span) into a
  // button swallowed the heading landmark and the card image entirely.
  const subtreeHasTag = (tags) => {
    const rec = (i) => { const n = tree[i]; if (!n) return false; if (tags.includes(n.tag)) return true; return (n.children||[]).some(rec); };
    return (node.children||[]).some(rec);
  };
  const subtreeBlockTextCount = () => {
    let count = 0;
    const rec = (i) => { const n = tree[i]; if (!n) return; if (['p','h1','h2','h3','h4','h5','h6','li'].includes(n.tag)) count++; for (const c of n.children||[]) rec(c); };
    for (const c of node.children||[]) rec(c);
    return count;
  };
  const wrapsRichContent = () => subtreeHasTag(['h1','h2','h3','h4','h5','h6','img','video','picture','ul','ol','table','form']) || subtreeBlockTextCount() > 1;
  // Circled-icon CTA composition (Runde 31, Servora belegt): Framer pill
  // buttons carry [text div, icon div] - the icon div is a >=28px square
  // holding the ring+arrow svg glyph (38x38 in Servora, all breakpoints).
  // Collapsing to the button widget drops the glyph (selected_icon has no
  // inline SVG, only padding compensation or nothing). Dissolving into the
  // generic container path keeps both children real: text recurses as
  // text-editor, the icon div as wpghr-inline-svg with its 38px pin, and
  // the anchor chrome (bg/padding/radius/gap) lands on the container -
  // the same trade-off as the icon-only/rich link cases (href recorded
  // as lost in the fallback note).
  const circledIconChild = (() => {
    const kids = node.children || [];
    if (kids.length !== 2) return null;
    const isTextKid = (c) => !!(tree[c]?.text || '').trim();
    const isIconKid = (c) => !(tree[c]?.text || '').trim() && (tree[c]?.html || '').includes('<svg');
    const iconKid = kids.find(isIconKid);
    if (!iconKid || !kids.some(isTextKid)) return null;
    for (const g of ['desktop','tablet','mobile']) {
      if (repWidth[g] < 0) continue;
      const r = sampleAt(iconKid, g)?.rect;
      if (r && r.w >= 28 && r.h >= 28 && Math.abs(r.w - r.h) <= 2) return iconKid;
    }
    return null;
  })();
  const headingMatch = tag.match(/^h([1-6])$/);
  const classes = classesOf(node);
  const sourceId = typeof node.attrs?.id === 'string' && /^[A-Za-z][\w-]*$/.test(node.attrs.id) ? node.attrs.id : null;
  if (sourceId) el._sourceId = sourceId;
  // Framer badge chrome (overtake run: capture filter now excludes it, but
  // older inventories still carry the __framer-badge node) - never a widget.
  if (classes.includes('__framer-badge')) {
    report.fallbacks.push(`badge tree ${idx}: Framer __framer-badge dropped (page chrome, not content)`);
    return null;
  }
  // SEO-only heading wrappers (overtake run): Framer parks the semantic <h1>
  // in an invisible 1x1 opacity-0 absolute wrapper while the visible title
  // is a row of word chips. Emitting the wrapper faithfully renders the h1
  // as a 1px word column next to the chips. Instead surface the heading
  // alone with Elementor's screen-only class (keeps exactly-one-h1 semantics).
  {
    const myAct = actOf(idx, 'desktop');
    const myRect = sampleAt(idx, 'desktop')?.rect;
    if (parseFloat(myAct.opacity || '1') < 0.05 && myRect && myRect.w <= 2 && myRect.h <= 2 && subtreeHasTag(['h1'])) {
      let h1TreeIdx = null;
      const findH1 = (i) => { const n = tree[i]; if (!n || h1TreeIdx !== null) return; if (n.tag === 'h1') { h1TreeIdx = i; return; } for (const c of n.children || []) findH1(c); };
      findH1(idx);
      const h = h1TreeIdx !== null ? buildNodeCore(h1TreeIdx, sectionIdx, depth) : null;
      if (h && h.widgetType === 'heading') {
        h.settings._css_classes = `${h.settings._css_classes || ''} elementor-screen-only`.trim();
        report.fallbacks.push(`seo-h1 tree ${idx}: invisible 1px/opacity-0 wrapper replaced by screen-only h1 (source tree ${h1TreeIdx})`);
        return h;
      }
    }
  }

  // ---- widget leaves ----
  if (headingMatch && (isTextLeaf || true)) {
    const titleHtml = cleanHtml(node.html || visibleText);
    el.elType = 'widget'; el.widgetType = 'heading';
    el.settings = {title: titleHtml.includes('<') ? titleHtml : visibleText, header_size: tag, _css_classes: classes};
    if (isNowrapSingleLine(idx) && typeof el.settings.title === 'string') el.settings.title = nbspJoinHtml(el.settings.title);
    Object.assign(el.settings, typoSettings(idx, {colorControl:'title_color'}));
    if (el.settings.typography_font_family) el.settings.typography_typography = 'custom';
    addDims(el.settings, '_padding', 'padding');
    addDims(el.settings, '_margin', 'margin');
    for (const {g, rule} of textWrapRules(idx, 'selector .elementor-heading-title')) {
      addCustomCss(el.settings, g === 'desktop' ? rule : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rule}}`);
    }
    if (typeof el.settings.title === 'string' && el.settings.title.includes('<')) {
      for (const r of inlineDivergenceRules(idx, tag)) addCustomCss(el.settings, r);
    }
    hoverSettings(el.settings, idx, 'heading', {html: node.html, hover: hoverForText(idx)});
    report.seo.headings.push({level:+headingMatch[1], text: visibleText.slice(0,60), idx});
    report.mapped.push({idx, tag, to:'heading', id: el.id});
    return el;
  }
  if (tag === 'img') {
    const src = node.attrs?.src || '';
    recordImage(src, node.attrs?.alt || null, 'image');
    if (!node.attrs?.alt) report.seo.imagesMissingAlt.push({idx, src});
    el.elType = 'widget'; el.widgetType = 'image';
    const att = project.images[src]?.attachment_id;
    el.settings = {image: att ? {id: att, url: project.images[src]?.url || src} : {id: '', url: src}, _css_classes: classes, width: {unit: '%', size: 100}};
    // Runde 37 (logo strip): Framer crops <img> into a measured box via
    // object-fit (100x29 box, intrinsic svg 100x49) - the widget's auto
    // height follows the intrinsic aspect and the strip grows +20px. Pin
    // the measured box as custom dimensions; the object-fit itself travels
    // as a residual declaration (residualFor). Per-breakpoint variants only
    // where the measured box differs.
    // Runde 58 (Chocolate avatars): a non-default object-position (50% 0%)
    // cannot be expressed by Elementor's server-side custom-dimension crop
    // (it always crops center) - the thumb then shows the middle slice
    // while the source shows the top slice. Skip custom dimensions there
    // and pin the img box via residual CSS instead (fitBoxPins), so the
    // browser object-fit crops exactly like the source.
    {
      const fitAt = (g) => actOf(idx, g)['object-fit'];
      const hasFit = ['desktop', 'tablet', 'mobile'].some((g) => repWidth[g] >= 0 && (fitAt(g) === 'cover' || fitAt(g) === 'contain'));
      // Runde 38 (Servora service cards): variant copies measure 0x0 at
      // desktop - a desktop-only rect lookup left tablet/mobile cover
      // images at natural aspect. Seed the custom dimension from the
      // first positive rect across breakpoints (the copy is hidden
      // outside its own group, so the base key inheriting there is
      // harmless). No responsive variants: the validator rejects
      // image_custom_dimension_tablet/mobile as unknown keys (measured
      // on the r37 test apply) - a multi-breakpoint element must accept
      // the first measured box at every breakpoint.
      const rectAt = (g) => sampleAt(idx, g)?.rect;
      const baseG = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && rectAt(g)?.w > 0 && rectAt(g)?.h > 0);
      const r0 = baseG ? rectAt(baseG) : null;
      const posAt = (g) => String(actOf(idx, g)['object-position'] || '50% 50%').trim();
      const posNonDefault = ['desktop', 'tablet', 'mobile'].some((g) => repWidth[g] >= 0 && rectAt(g)?.w > 0 && rectAt(g)?.h > 0 && posAt(g) !== '50% 50%');
      if (hasFit && r0 && !posNonDefault) {
        el.settings.image_size = 'custom';
        el.settings.image_custom_dimension = {width: String(Math.round(r0.w)), height: String(Math.round(r0.h))};
      } else if (hasFit && r0 && posNonDefault) {
        fitBoxPins.set(idx, {desktop: rectAt('desktop') || null, tablet: rectAt('tablet') || null, mobile: rectAt('mobile') || null});
      }
    }
    // Runde 43 degenerate-rect pin (see intrinsicImgRatio): visible,
    // in-flow breakpoints whose capture rect is 820x0-style (lazy image
    // not yet loaded at capture time) get the intrinsic height derived
    // from rect width x ratio (MN tablet 820x810, mobile 390x385 -
    // without it the footer loses ~810px). Absolute/fixed boxes are
    // skipped: they never affect flow height (MN desktop logo 1448x0
    // absolute) and a height pin there is pure risk.
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      const r = sampleAt(idx, g)?.rect;
      if (!r || !(r.w >= 8) || !(r.h <= 1)) continue;
      const disp = String(actOf(idx, g)['display'] || '').trim();
      if (!disp || disp === 'none') continue;
      const pos = String(actOf(idx, g)['position'] || '').trim();
      if (pos === 'absolute' || pos === 'fixed') continue;
      const ratio = intrinsicImgRatio(src);
      if (!ratio) continue;
      const H = Math.round(r.w * ratio);
      // selector targets the widget wrapper div, not the <img> inside
      // it (only the img carries the intrinsic box) - pin the img
      // itself (width 100% of the wrapper + derived height).
      const rule = `selector img{width:100%;height:${H}px;}`;
      addCustomCss(el.settings, g === 'desktop' ? rule : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rule}}`);
      report.heightApprox.push({treeIndex: idx, from: 'degenerate-img-ratio', group: g, emitted: 'custom_css height', value: H});
    }
    { const rad = radiusSetting(idx); if (rad) el.settings.image_border_radius = rad; }
    hoverSettings(el.settings, idx, 'image');
    if (!att) report.fallbacks.push(`image ${src} without attachment_id (sideload needed; alt="${node.attrs?.alt||''}")`);
    report.mapped.push({idx, tag, to:'image', id: el.id});
    return el;
  }
  if (tag === 'video') {
    const src = node.attrs?.src || node.children?.map(c=>tree[c]?.attrs?.src).find(Boolean) || '';
    recordImage(src, null, 'video');
    el.elType = 'widget'; el.widgetType = 'video';
    el.settings = {video_type:'hosted', hosted_url: src, _css_classes: classes};
    report.mapped.push({idx, tag, to:'video', id: el.id});
    return el;
  }
  if (tag === 'hr') { el.elType='widget'; el.widgetType='divider'; el.settings={_css_classes:classes}; return el; }
  if (tag === 'button' && visibleText && !wrapsRichContent() && !circledIconChild) {
    // Native <button> leaves previously fell through to the generic container
    // path (empty container for direct text, text-editor child for spans),
    // losing the button semantics: map simple ones like link-buttons.
    el.elType = 'widget'; el.widgetType = 'button';
    el.settings = {text: isNowrapSingleLine(deepestTextIdx(idx)) ? nbspJoinPlain(visibleText) : visibleText, _css_classes: classes};
    Object.assign(el.settings, typoSettings(idx, {colorControl:'button_text_color', styleIndex: deepestTextIdx(idx)}));
    bgSettings(idx, el.settings);
    buttonChrome(idx, el.settings);
    addDims(el.settings, 'text_padding', 'padding');
    compensateButtonIconPadding();
    authoredButtonWidth();
    textLinkFlexCss();
    const radBtn = pxVal(act['border-top-left-radius']);
    if (radBtn !== null) el.settings.border_radius = {unit:'px', top:String(radBtn), right:String(radBtn), bottom:String(radBtn), left:String(radBtn), isLinked:true};
    hoverSettings(el.settings, idx, 'button');
    report.mapped.push({idx, tag, to:'button', id: el.id});
    return el;
  }
  if (tag === 'button' && wrapsRichContent()) {
    report.fallbacks.push(`button tree ${idx}: wraps heading/media/multi-block content ("${visibleText.slice(0,60)}") - dissolved into container so descendants stay real widgets`);
  }
  if (tag === 'button' && circledIconChild !== null && visibleText) {
    report.fallbacks.push(`button tree ${idx}: circled-icon CTA ("${visibleText.slice(0,30)}") not collapsed to button widget - dissolved into container composition (text + inline-svg icon keep their chrome; recorded for Apply)`);
  }
  if (tag === 'a') {
    const href = node.attrs?.href || '';
    const looksButton = /(btn|cta|button)/i.test(classes) || (pxVal(act['padding-top'])||0) > 4;
    const parent = tree[idx]?.parent !== null && tree[idx]?.parent !== undefined ? tree[tree[idx].parent] : null;
    const standalone = parent && (parent.children||[]).length === 1;
    // Icon-only anchors (social icons): collapsing to an empty-text button
    // drops the <svg> entirely (the button branch only sets icon_indent).
    // Keep them as containers so the svg recurses as an inline-svg widget.
    const svgOnly = !visibleText && (node.html || '').includes('<svg');
    // Visual-only anchors without svg either (mobile burger: three sized
    // bar divs inside the <a>): collapsing to an empty button widget
    // swallows the sized descendants and the icon collapses to 0px
    // (chocolate mobile header burger missing, 12.12.2026).
    const visualOnly = !visibleText && (node.children || []).some((c) => {
      let f = false;
      const recV = (j) => { for (const g of ['desktop', 'tablet', 'mobile']) { const r = sampleAt(j, g)?.rect; if (r && r.w > 0 && r.h > 0) { f = true; return; } } for (const k of tree[j]?.children || []) { recV(k); if (f) return; } };
      recV(c);
      return f;
    });
    if ((looksButton || standalone) && !wrapsRichContent() && !svgOnly && !visualOnly && circledIconChild === null) {
      el.elType = 'widget'; el.widgetType = 'button';
      el.settings = {text: isNowrapSingleLine(deepestTextIdx(idx)) ? nbspJoinPlain(visibleText) : visibleText, link: {url: href, is_external: /^https?:/.test(href)?'yes':'', nofollow:''}, _css_classes: classes};
      // The classic button widget names its color control button_text_color
      // (not text_color like heading/text-editor) - server validation rejects
      // the wrong key instead of silently dropping it.
      Object.assign(el.settings, typoSettings(idx, {colorControl:'button_text_color', styleIndex: deepestTextIdx(idx)}));
      bgSettings(idx, el.settings);
      buttonChrome(idx, el.settings);
      addDims(el.settings, 'text_padding', 'padding');
      compensateButtonIconPadding();
      authoredButtonWidth();
      textLinkFlexCss();
      const rad = pxVal(act['border-top-left-radius']);
      if (rad !== null) el.settings.border_radius = {unit:'px', top:String(rad), right:String(rad), bottom:String(rad), left:String(rad), isLinked:true};
      if ((node.html||'').includes('<svg')) {
        const gapA = cssOf(idx,'desktop')['column-gap'] || cssOf(idx,'desktop')['gap'];
        const gfv = fluidVarFor(gapA);
        if (gfv) el.settings.icon_indent = {unit:'fluid', size: gfv};
        else if (pxVal(gapA) !== null) el.settings.icon_indent = {unit:'px', size: pxVal(gapA)};
        // Inline-SVG im Button (oft Pfeil im Kreis): als natives
        // selected_icon abbilden statt fallen lassen (Servora-Befund
        // 12.12.2026: Hero-Buttons ohne Pfeil). Pfeil rechts, sonst Text
        // links. Die Kreis-Fläche selbst bleibt CSS-Sache des Buttons.
        const svgHtml = String(node.html || '');
        const isArrow = /arrow|↗|→|➔|➜/i.test(svgHtml) || /arrow/i.test(visibleText);
        // fa-arrow-up-right-from-square ist PRO und fehlt im freien Font
        // Awesome -> PHP-Warnungen im Frontend (Servora-Befund 12.12.2026).
        // Frei und immer vorhanden: fa-arrow-right. Fuer den Diagonal-
        // Look zusaetzlich rotate 45deg ueber iconRotate setzen, wenn die
        // Quelle diagonal ist (isDiagonal unten), statt ein fehlendes
        // Icon zu schreiben.
        const isDiagonal = /↗|up-right|diagonal/i.test(svgHtml);
        const iconValue = 'fas fa-arrow-right';
        el.settings.selected_icon = {value: iconValue, library: 'fa-solid'};
        el.settings.icon_align = 'row-reverse';
        if (!el.settings.icon_indent) el.settings.icon_indent = {unit: 'px', size: 10};
        report.fallbacks.push(`button tree ${idx}: inline svg icon ("${visibleText.slice(0,30)}") -> selected_icon ${iconValue} (row-reverse)`);
      }
      if (/^(hier|click|mehr erfahren|read more)/i.test(visibleText)) report.seo.floskelLinks.push({idx, text: visibleText});
      hoverSettings(el.settings, idx, 'button');
      report.mapped.push({idx, tag, to:'button', id: el.id});
      return el;
    } else if (circledIconChild !== null && visibleText) {
      report.fallbacks.push(`a tree ${idx}: circled-icon CTA ("${visibleText.slice(0,30)}", href="${href}") not collapsed to button widget - dissolved into container composition so text and the inline-svg icon keep their chrome (link itself is lost, recorded for Apply)`);
    } else if (svgOnly) {
      report.fallbacks.push(`a tree ${idx}: icon-only link (href="${href}") not collapsed to an empty button - dissolved so the svg stays a real inline-svg widget (link itself is lost, recorded for Apply)`);
    } else if (visualOnly) {
      report.fallbacks.push(`a tree ${idx}: visual-only link (href="${href}") not collapsed to an empty button - dissolved so the sized descendants (bars/icon divs) stay real elements (link itself is lost, recorded for Apply)`);
    } else if (looksButton || standalone) {
      // Rich link (card): collapsing to a button would drop headings/images.
      // Dissolve the wrapper - children recurse as container content below;
      // the whole-card link itself is lost (recorded here for the Apply step).
      report.fallbacks.push(`a tree ${idx}: link wraps heading/media/multi-block content ("${visibleText.slice(0,60)}", href="${href}") - not collapsed to a button; wrapper dissolved so descendants stay real widgets (card link is restored on the first heading/image in the container step below)`);
    }
    // inline link inside a container-flow: fall through to text-editor below
  }
  // div.framer-text leaves (overtake sec2/sec3 stat numbers "8.1x"/"-41%"/"189%"):
  // Framer renders some RichTextContainer texts as <div class="framer-text ...">
  // instead of <p> - without this branch they fell through to the container path
  // and became empty containers (text lost, tiles 57px short at desktop).
  // Description-list leaves (golfclub course-facts/hole-stats, 11.12.2026):
  // dt/dd fell through to the generic container path and rendered as empty
  // rows - all fact labels/values were lost. They are pure text leaves.
  // <summary> labels are the same leaf class (golfclub booking pill +
  // glass-card "Hinweis" text was lost into empty containers, 12.12.2026) -
  // nav/accordion summaries never reach here (their builders return first).
  if ((tag === 'p' || tag === 'a' || tag === 'span' || tag === 'li' || tag === 'dt' || tag === 'dd' || tag === 'summary' || (tag === 'div' && classes.includes('framer-text'))) && isTextLeaf) {
    el.elType = 'widget'; el.widgetType = 'text-editor';
    el.settings = {editor: cleanHtml(node.html || visibleText, idx), _css_classes: classes};
    if (isNowrapSingleLine(idx)) el.settings.editor = nbspJoinHtml(el.settings.editor);
    Object.assign(el.settings, typoSettings(idx, {colorControl:'text_color'}));
    if (el.settings.typography_font_family) el.settings.typography_typography = 'custom';
    addDims(el.settings, '_padding', 'padding');
    addDims(el.settings, '_margin', 'margin');
    for (const {g, rule} of textWrapRules(idx, 'selector,selector .elementor-widget-container')) {
      addCustomCss(el.settings, g === 'desktop' ? rule : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rule}}`);
    }
    // Anchor-leaf padding belongs on the <a>, not the widget wrapper
    // (golfclub cta--leaf: _padding 5px/5px on the text-editor inflated
    // the 48px pill to a 58px widget - the source padding sits INSIDE
    // the anchor's border-box, the widget padding stacks outside it,
    // r73). Per-group: a nonzero variant travels as its media rule and
    // the widget key is dropped; margins stay on the widget (flex-item
    // margins must not move inside the widget container).
    if (tag === 'a') {
      const padFmt = (v) => (typeof v === 'number' ? `${v}px` : String(v ?? 0));
      const padZero = (v) => (typeof v === 'number' ? v === 0 : ['0', '0px', ''].includes(String(v ?? '').trim()));
      for (const [g, key] of [['desktop', '_padding'], ['tablet', '_padding_tablet'], ['mobile', '_padding_mobile']]) {
        const p = el.settings[key];
        if (!p) continue;
        const sides = [p.top ?? 0, p.right ?? 0, p.bottom ?? 0, p.left ?? 0];
        if (sides.every(padZero)) continue;
        const rule = `selector a{padding:${sides.map(padFmt).join(' ')};}`;
        addCustomCss(el.settings, g === 'desktop' ? rule : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rule}}`);
        delete el.settings[key];
      }
    }
    if (tag === 'a') { el.settings.editor = `<a href="${node.attrs?.href||''}">${cleanHtml(node.html||visibleText, idx)}</a>`; }
    el.settings.editor = colorizeEditorAnchors(el.settings.editor, idx);
    hoverSettings(el.settings, idx, 'text', {html: node.html, hover: hoverForText(idx)});
    // Painted text-leaf chrome (golfclub booking <summary> pill, 12.12.2026):
    // the text-editor widget has no background/border-radius control for
    // the leaf box, so a leaf whose computed background is painted carries
    // bg+radius as widget CSS; a single painted inline child (the arrow
    // span) gets the same treatment via a span rule, guarded to exactly
    // one span child so the selector cannot hit text spans.
    {
      const paintOf = (i2, g) => { const b = actOf(i2, g)['background-color']; return b && b !== 'rgba(0, 0, 0, 0)' && b !== 'transparent' ? b : ''; };
      const radOf = (i2, g) => { const a = actOf(i2, g); return ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'].map((c) => a[c] || '0px').join(' '); };
      const g0 = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && paintOf(idx, g));
      if (g0) addCustomCss(el.settings, `selector{background-color:${paintOf(idx, g0)};border-radius:${radOf(idx, g0)};}`);
      // The leaf <a> itself is a flex row in source (text + arrow box,
      // space-between): without the flex rule the grid arrow span drops
      // under the text in the editor flow. Carry the computed flex
      // alignment when the leaf link computes to flex.
      if (tag === 'a' && g0) {
        const la = actOf(idx, g0);
        if (la['display'] === 'flex' || la['display'] === 'inline-flex') {
          let flexDecls = 'display:flex;';
          if (la['align-items'] && la['align-items'] !== 'normal' && la['align-items'] !== 'stretch') flexDecls += `align-items:${la['align-items']};`;
          if (la['justify-content'] && la['justify-content'] !== 'normal') flexDecls += `justify-content:${la['justify-content']};`;
          const lg = pxVal(la['column-gap'] || la['gap']);
          if (lg) flexDecls += `gap:${lg}px;`;
          addCustomCss(el.settings, `selector a{${flexDecls}}`);
        }
      }
      const kidPainted = (node.children || []).filter((c) => ['desktop', 'tablet', 'mobile'].some((g) => repWidth[g] >= 0 && paintOf(c, g)));
      // The painted child (cta-arrow span, booking arrow) is targeted by a
      // structural path - a bare `selector span` would hit text spans when
      // the leaf carries several. Grid arrows get their computed box
      // (size/centering/clip); a duplicated slide-animation svg (source
      // hover pairs) is hidden after the first, matching the static frame.
      if (kidPainted.length === 1) {
        const c0 = kidPainted[0];
        const gb = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && paintOf(c0, g));
        if (gb) {
          const sibs = (node.children || []).filter((x) => tree[x]?.tag === tree[c0]?.tag);
          // Descendant combinators, not child: the editor HTML may sit
          // inside an Elementor <p> wrapper, so `> a` misses (measured
          // live on the golfclub CTA pills, 12.12.2026).
          const path = `${tag === 'a' ? 'a ' : ''}${tree[c0].tag}:nth-of-type(${sibs.indexOf(c0) + 1})`;
          const ca = actOf(c0, gb);
          let decls = `background-color:${paintOf(c0, gb)};border-radius:${radOf(c0, gb)};`;
          // Arrow glyphs stroke currentColor: the painted span's own color
          // (cream on the dark box) must ride along or the arrow renders
          // dark-on-dark invisible.
          if (ca['color']) decls += `color:${ca['color']};`;
          if (ca['display'] && ca['display'] !== 'inline') decls += `display:${ca['display']};`;
          const cw = pxVal(ca['width']), ch = pxVal(ca['height']);
          if (cw) decls += `width:${cw}px;`;
          if (ch) decls += `height:${ch}px;`;
          if (ca['display'] === 'grid' || ca['display'] === 'inline-grid') decls += `place-items:${ca['align-items'] === 'center' ? 'center' : (ca['align-items'] || 'center')};`;
          else if (ca['align-items'] && ca['align-items'] !== 'normal') decls += `align-items:${ca['align-items']};`;
          if (ca['overflow'] === 'clip' || ca['overflow'] === 'hidden') decls += 'overflow:hidden;';
          addCustomCss(el.settings, `selector ${path}{${decls}}`);
          const svgCount = ((tree[c0].html || '').match(/<svg/g) || []).length;
          if (svgCount >= 2) addCustomCss(el.settings, `selector ${path} svg:nth-of-type(n+2){display:none;}`);
        }
      }
      if (tag !== 'a' && typeof el.settings.editor === 'string' && el.settings.editor.includes('<')) {
        for (const r of inlineDivergenceRules(idx, '')) addCustomCss(el.settings, r);
      }
    }
    report.mapped.push({idx, tag, to:'text-editor', id: el.id});
    return el;
  }
  if (tag === 'ul' || tag === 'ol') {
    const items = (node.children||[]).map(c=>tree[c]?.text?.trim()).filter(Boolean);
    const hasSvg = (node.children||[]).some(c => (tree[c]?.html||'').includes('<svg'));
    // rich lists (headings/paragraphs inside items) must not collapse into icon-list/media items
    const subtreeHas = (i, tags) => { const n = tree[i]; if (!n) return false; if (tags.includes(n.tag)) return true; return (n.children||[]).some(c=>subtreeHas(c,tags)); };
    // Any-depth img detection: Framer marquee/logo lists nest the <img> five
    // levels deep (li > div > div > bg-wrapper > img); a depth<=2 check misses
    // them and the whole marquee collapses into one text-editor of stacked
    // <li> rows (overtake trusted strip).
    const hasImgTree = (node.children||[]).some(c => subtreeHas(c, ['img']));
    const rich = (node.children||[]).some(c => subtreeHas(c, ['h1','h2','h3','h4','h5','h6','p','table','form']));
    // Grid media lists (partner-logo auto-fit grids) must keep their grid
    // tracks: the flex path below reads flex-wrap=nowrap from a grid's
    // computed style and stacks every item in one overflowing row (golfclub
    // ticker: 15x131px items, +752px document overflow, mobile grid rows
    // lost, 11.12.2026). Fall through like rich lists; the generic grid
    // branch emits authored columns + per-breakpoint rect clustering.
    const listIsGrid = ['desktop','tablet','mobile'].some(g => repWidth[g] >= 0 && actOf(idx, g)['display'] === 'grid' && (sampleAt(idx, g)?.rect?.w || 0) > 0);
    if (rich || listIsGrid) {
      // fall through to generic container handling below (ul/li become div containers, children recurse)
    } else if (hasImgTree) {
      // Media list (e.g. partner logos): direction/wrap inherited from the
      // source list (marquee tracks are nowrap rows; feature lists are
      // columns) - hardcoding row+wrap stacked column lists into wrapped
      // rows and vice versa. Row items get a width pin from the visible
      // group's rect, which also blocks the single-child collapse from
      // replacing the item wrapper with a content_width:full container
      // (every item 100% wide -> vertical stack).
      const listDir = ['row','column','row-reverse','column-reverse'].includes(act['flex-direction']) ? act['flex-direction'] : 'row';
      const listWrap = ['nowrap','wrap','wrap-reverse'].includes(act['flex-wrap']) ? act['flex-wrap'] : (listDir.startsWith('row') ? 'wrap' : 'nowrap');
      el.settings = {html_tag: ['div','header','footer','main','article','section','aside','nav','a','details','summary','figure','dialog'].includes(tag) ? tag : 'div', css_classes: classes, content_width:'full', container_type:'flex', flex_direction: listDir, flex_wrap: listWrap};
      addDims(el.settings, 'padding', 'padding');
      addDims(el.settings, 'margin', 'margin');
      addDims(el.settings, 'flex_gap', 'gap');
      el.elements = (node.children||[]).map(c => {
        const li = tree[c];
        const liEl = {id: makeId(sectionIdx, c), elType:'container', settings:{container_type:'flex', flex_direction:'column', content_width:'full'}, elements:[], _treeIndex: c};
        // Runde 38: media-list items bypass the container branch - without
        // explicit padding the kit default (10px via the boxed e-con-inner)
        // inflates every logo row by 20px (strip 108 -> 128 measured).
        { const pd = dimsSetting(c, 'padding'); if (pd) { liEl.settings.padding = pd.desktop; if (pd.tablet) liEl.settings.padding_tablet = pd.tablet; if (pd.mobile) liEl.settings.padding_mobile = pd.mobile; } }
        if (listDir.startsWith('row')) {
          const lg = ['desktop','tablet','mobile'].find(g => { const r = sampleAt(c, g)?.rect; return r && r.w >= 8; });
          const lr = lg ? sampleAt(c, lg)?.rect : null;
          if (lr) {
            liEl.settings.width = {unit:'px', size: pinPx(lr.w)};
            // Pinned ticker/marquee items must overflow, not shrink: source
            // tracks are wider than their clip container by design (overtake
            // sec1 logo strip + hero marquee collapsed 101px items to 20px
            // and doubled the strip height; same lesson as the Trusted-Label
            // _flex_shrink override). Size must be "custom" or Elementor
            // ignores the shrink control (measured: items stayed 20px).
            liEl.settings._flex_size = 'custom';
            liEl.settings._flex_shrink = 0;
            liEl.settings._flex_grow = 0;
          }
        }
        for (const gc of li?.children || []) { const built = buildNode(gc, sectionIdx, depth+1); if (built) liEl.elements.push(built); }
        const liText = (li?.text||'').trim();
        if (liText && !liEl.elements.some(e=>e.widgetType==='text-editor')) {
          liEl.elements.push({id: makeId(sectionIdx, c+'t'), elType:'widget', widgetType:'text-editor', settings:{editor: cleanHtml(liText)}, elements:[], _treeIndex: c});
        }
        return liEl;
      });
      report.mapped.push({idx, tag, to:'container(media-list)', id: el.id});
      return el;
    }
    if (!rich && !listIsGrid && hasSvg && allowed.has('icon-list')) {
      el.elType = 'widget'; el.widgetType = 'icon-list';
      el.settings = {icon_list: items.map(t=>({text:t})), _css_classes: classes};
      Object.assign(el.settings, typoSettings(idx, {colorControl:'text_color'}));
      (node.children||[]).forEach((c, i) => {
        const svg = ((tree[c]?.html||'').match(/<svg[\s\S]*?<\/svg>/)||[])[0];
        if (svg) report.images.set(`icon-list-${idx}-item-${i}`, {source:`icon-list-${idx}-item-${i}`, alt:null, kind:'svg-inline', attachment_id:null, sideload:false, svg});
      });
      report.fallbacks.push(`icon-list at tree ${idx}: svg markup captured in images-manifest (kind svg-inline); icon assignment (media/library) happens at Apply`);
    } else if (!rich && !listIsGrid) {
      el.elType = 'widget'; el.widgetType = 'text-editor';
      // node.html is the list's INNER html - without the <ul>/<ol> wrapper
      // the bare <li> fragments lose list semantics (and the li margins
      // below have no list to hang on): golfclub plain-list rendered its
      // items margin-less, 28.8px short (r73).
      el.settings = {editor: `<${tag}>${cleanHtml(node.html||'', idx)}</${tag}>`, _css_classes: classes};
      Object.assign(el.settings, typoSettings(idx, {colorControl:'text_color'}));
      addDims(el.settings, '_padding', 'padding');
      addDims(el.settings, '_margin', 'margin');
      // The list's own margin/padding lives on the widget wrapper via
      // addDims; the theme's editor rule `.entry-content ul{padding-left:
      // 40px}` otherwise indents the inner list and wraps the golfclub
      // footer "Wettspiele & Meldungen" onto a second line (r73).
      addCustomCss(el.settings, `selector ${tag}{margin:0;padding:0;}`);
      // li spacing (plain-list li+li margin-top) is reset by the widget
      // stylesheet - carry the captured li margins as descendant rules.
      {
        const lis = node.children || [];
        const liRuleFor = (g) => {
          const mts = lis.slice(1).map((c, j) => pxVal(actOf(c, g)['margin-top']));
          if (!mts.length || mts.some(v => v === null)) return '';
          if (mts.every(v => v === mts[0])) return mts[0] > 0 ? `selector li+li{margin-top:${mts[0]}px;}` : '';
          return mts.map((v, j) => (v > 0 ? `selector li:nth-of-type(${j + 2}){margin-top:${v}px;}` : '')).join('');
        };
        let inheritedRule = '';
        for (const g of ['desktop', 'tablet', 'mobile']) {
          if (repWidth[g] < 0) continue;
          const rule = liRuleFor(g);
          if (rule === inheritedRule) continue;
          if (rule) addCustomCss(el.settings, g === 'desktop' ? rule : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rule}}`);
          inheritedRule = rule;
        }
      }
    }
    if (!rich && !listIsGrid) {
      report.mapped.push({idx, tag, to: el.widgetType, id: el.id});
      return el;
    }
    // rich list: fall through to generic container handling (children recurse, headings preserved)
  }
  if (tag === 'nav' && allowed.has('nav-menu')) {
    const collectItems = (root) => {
      // Items carry a `parent` item index (null = top level) so dropdown
      // structure survives: <details><summary>Label</summary><div>links</div>
      // and classic <li><a>..</a><ul>..</ul></li> nesting both map the nested
      // links to their section item. Flattening them (golfclub-issum header:
      // 19 flat items wrapping to 190px instead of a 59px dropdown bar)
      // breaks the rendered nav - assign-nav-menus.mjs turns parent indices
      // into _menu_item_menu_item_parent. Parents always precede children
      // (DFS), which the battery asserts.
      const its = [];
      const pushItem = (n, parent) => {
        let t = (n.text || '').trim();
        if (!t) return null;
        // Rolling-text anchors carry the label twice in DOM text (Saro
        // "ProductProduct" - both hover layers captured): exact double
        // halves collapse to one (widget rolling-dedupe never sees menu
        // titles).
        if (t.length >= 4 && t.length % 2 === 0) {
          const half = t.slice(0, t.length / 2);
          if (half + half === t) t = half;
        }
        const idx = its.length;
        its.push({title: t, url: n.tag === 'a' ? (n.attrs?.href || '') : '', parent: parent ?? null});
        return idx;
      };
      const isAnnouncementBar = (ci) => {
        const r = sampleAt(ci,'desktop')?.rect;
        const rr = sampleAt(root,'desktop')?.rect;
        if (!r || !rr || r.h <= 0 || r.h > 56 || r.w < rr.w * 0.8) return false;
        let hasClose = false;
        const rec = (i) => { const x = tree[i]; if (!x || hasClose) return; const t = (x.text || '').trim(); if ((x.tag === 'button' || x.tag === 'a') && /^(✕|×|✖|X|close)$/i.test(t)) hasClose = true; if (String(x.attrs?.['aria-label'] || '').toLowerCase().includes('close')) hasClose = true; for (const ch of x.children || []) rec(ch); };
        rec(ci);
        return hasClose;
      };
      // Text-only dropdown triggers (Plumbo "Pages", 12.12.2026): a nav-row
      // child subtree with no <a>/<button>/<summary> inside, exactly one
      // short text leaf, and pointer cursor on the trigger (Framer div
      // dropdowns carry cursor:pointer + a chevron svg; the <a> variants
      // are already items above). Without this the label never reaches
      // the menu (Plumbo desktop nav rendered Home/About/Service only).
      const usedTriggerLeaves = new Set();
      const textTriggerOf = (ci) => {
        let leaf = null, leafCount = 0, hasInteractive = false, hasPointer = false;
        const recT = (i) => {
          const x = tree[i]; if (!x) return;
          if (x.tag === 'a' || x.tag === 'button' || x.tag === 'summary') hasInteractive = true;
          if (actOf(i, 'desktop').cursor === 'pointer' || cssOf(i, 'desktop').cursor === 'pointer') hasPointer = true;
          const t = (x.text || '').trim();
          const childHasText = (x.children || []).some(c => (tree[c]?.text || '').trim());
          if (t && !childHasText) { leafCount++; leaf = i; }
          for (const c of x.children || []) recT(c);
        };
        recT(ci);
        if (hasInteractive || leafCount !== 1 || leaf === null || usedTriggerLeaves.has(leaf) || !hasPointer) return null;
        const title = (tree[leaf].text || '').trim().replace(/\s+/g, ' ');
        if (!title || title.length < 2 || title.length > 40 || title.split(' ').length > 5) return null;
        if (/^(✕|×|✖|X|close)$/i.test(title)) return null;
        return {leaf, title};
      };
      const walkNode = (n, parent) => {
        if (!n) return;
        // <button> dropdown triggers (Aveno Features/Company, 12.12.2026)
        // are menu items too - text guard in pushItem drops icon buttons.
        if (n.tag === 'summary' || n.tag === 'a' || n.tag === 'button') { pushItem(n, parent); return; }
        if (n.tag === 'li') {
          let liParent = parent;
          for (const c of n.children || []) {
            const cn = tree[c]; if (!cn) continue;
            if (cn.tag === 'a') { const idx = pushItem(cn, liParent); if (idx !== null) liParent = idx; }
            else walkNode(cn, liParent);
          }
          return;
        }
        // Sequential children: a <summary> becomes the running section parent
        // for the following siblings inside its <details> (flyout links).
        let running = parent;
        let lastTopIdx = null;
        for (const c of n.children || []) {
          const cn = tree[c]; if (!cn) continue;
          // Announcement bar above the header row (Aveno live find,
          // 12.12.2026): slim full-width bar carrying a dismiss control -
          // its links ("NEW ..." promo) are not nav items and used to land
          // in the menu as item 1. Skip the whole subtree.
          if (isAnnouncementBar(c)) { report.fallbacks.push(`nav ${root}: announcement bar subtree ${c} skipped (dismiss control present)`); continue; }
          if (cn.tag === 'summary') { const idx = pushItem(cn, running); if (idx !== null) { running = idx; lastTopIdx = idx; } continue; }
          if (cn.tag === 'details') { walkNode(cn, running); continue; }
          if (cn.tag === 'a') { const idx = pushItem(cn, running); if (idx !== null && running === parent) lastTopIdx = idx; continue; }
          // Absolutely-positioned panel right after a top-level link
          // (Plumbo "Pages" dropdown live find, 12.12.2026): its links
          // are children of that link, not top-level items.
          const cPos = actOf(c,'desktop')['position'] || '';
          if ((cPos === 'absolute' || cPos === 'fixed') && lastTopIdx !== null) { walkNode(cn, lastTopIdx); continue; }
          const trig = textTriggerOf(c);
          if (trig) {
            usedTriggerLeaves.add(trig.leaf);
            const idx = its.length;
            its.push({title: trig.title, url: '', parent: running ?? null});
            if (running === parent) lastTopIdx = idx;
            walkNode(cn, idx);
            continue;
          }
          walkNode(cn, running);
        }
      };
      walkNode(tree[root], null);
      return its;
    };
    const navMenuWidgetFor = (root, existingId) => {
      const its = collectItems(root);
      const w = existingId
        ? el
        : {id: makeId(sectionIdx, root), elType: 'widget', widgetType: 'nav-menu', settings: {}, elements: [], _treeIndex: root};
      if (!existingId) { if (usedIds.has(w.id)) { let nn = 1; while (usedIds.has(w.id + nn)) nn++; w.id += nn; } usedIds.add(w.id); }
      w.elType = 'widget'; w.widgetType = 'nav-menu';
      // No `menu: ''` placeholder: '' is not a valid menu option in the live
      // schema and aborts the write; assign-nav-menus sets it by element id.
      w.settings = {_css_classes: classesOf(tree[root])};
      // Link-container direction (Saro live find, 12.12.2026): the nav ROOT
      // is often a column WRAPPER (<nav> flex-column) around the actual
      // link row (<div> flex-row holding the items) - reading direction/
      // gap from the root made the desktop bar render as a vertical stack.
      // Use the deepest flex descendant that still contains >=80% of the
      // root's links (the element that lays out the items); roots that ARE
      // the list (<ul> row/column) match themselves via the fallback.
      // Widest coverage first, deepest on ties (see lib/nav-partition.mjs
      // pickNavDirectionNode - extracted r72, logic verbatim).
      const {dirNode} = pickNavDirectionNode(root, {tree, actOf});
      const dirIsColumn = String(actOf(dirNode,'desktop')['flex-direction'] || '').startsWith('column');
      const gapKey = dirIsColumn ? 'row-gap' : 'column-gap';
      const g = cssOf(dirNode,'desktop')[gapKey] || cssOf(dirNode,'desktop')['gap'] || cssOf(dirNode,'desktop')['column-gap'];
      const fv = fluidVarFor(g);
      if (fv) w.settings.menu_space_between = {unit:'fluid', size: fv};
      else if (pxVal(g) !== null) w.settings.menu_space_between = {unit:'px', size: pxVal(g)};
      // Nav styling from the first link's computed sample (live-schema keys:
      // layout/color_menu_item/menu_typography_*/pointer). Without these the
      // widget inherits kit link color/layout (overtake header rendered
      // vertical kit-green links).
      // First link OUTSIDE flyout panels: flyout anchors carry the panel's
      // cream-on-dark colors (golfclub nav rendered #f8faf4 on the sky
      // instead of the summary ink rgb(16,37,27), 12.12.2026).
      const firstLinkIdx = (() => {
        let f = null;
        const rec = (i, inFlyout) => {
          const n = tree[i]; if (!n || f !== null) return;
          const fly = inFlyout || /flyout/.test(String(n.attrs?.class || ''));
          if (n.tag === 'a' && (n.text || '').trim() && !fly) { f = i; return; }
          for (const c of n.children || []) rec(c, fly);
        };
        rec(root, false);
        if (f === null) { const recAny = i => { const n = tree[i]; if (!n || f !== null) return; if (n.tag === 'a' && (n.text || '').trim()) { f = i; return; } for (const c of n.children || []) recAny(c); }; recAny(root); }
        return f;
      })();
      const navFlexDir = actOf(dirNode,'desktop')['flex-direction'];
      w.settings.layout = navFlexDir && navFlexDir.startsWith('column') ? 'vertical' : 'horizontal';
      // Geometry override (Aveno live find, 12.12.2026): the deepest
      // >=80% flex ancestor can still be a column mega-menu wrapper
      // while the rendered links sit in a horizontal row (or the
      // reverse). Measure the links themselves - desktop rects of all
      // text anchors under the root; a dominant row band (median
      // y-center) or column band (median x-center) wins over the
      // container read, with the gap taken from the band geometry.
      {
        const rects = [];
        const recG = (i) => { const n = tree[i]; if (!n) return; if (n.tag === 'a' && (n.text || '').trim()) { const r = sampleAt(i,'desktop')?.rect; if (r && r.w > 4 && r.h > 4) rects.push(r); } for (const c of n.children || []) recG(c); };
        recG(root);
        if (rects.length >= 3) {
          const med = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
          const cys = rects.map(r => r.y + r.h / 2), cxs = rects.map(r => r.x + r.w / 2);
          const medCy = med(cys), medCx = med(cxs), medH = med(rects.map(r => r.h));
          const bandTol = Math.max(10, medH * 0.75);
          const rowBand = rects.filter((r, i) => Math.abs(cys[i] - medCy) <= bandTol);
          const colBand = rects.filter((r, i) => Math.abs(cxs[i] - medCx) <= bandTol);
          const rowWide = rowBand.length >= 2 && rowBand.length >= Math.ceil(rects.length * 0.5);
          const colTall = colBand.length >= 2 && colBand.length >= Math.ceil(rects.length * 0.5);
          if (rowWide && !colTall && w.settings.layout !== 'horizontal') {
            w.settings.layout = 'horizontal';
            const sorted = [...rowBand].sort((a, b) => a.x - b.x);
            const gaps = [];
            for (let i = 1; i < sorted.length; i++) { const gp = Math.round((sorted[i].x - (sorted[i - 1].x + sorted[i - 1].w)) * 100) / 100; if (gp >= 0 && gp <= 100) gaps.push(gp); }
            // >100px band gaps are structural splits (links vs actions),
            // not item spacing - exclude them so one 336px nav-to-CTA
            // jump cannot become the uniform item spacing.
            if (gaps.length) w.settings.menu_space_between = {unit:'px', size: Math.round(med(gaps))};
            report.fallbacks.push(`nav ${w.id}: link geometry is a horizontal row (${rowBand.length}/${rects.length} in median band) - layout horizontal overrides container direction`);
          } else if (colTall && !rowWide && w.settings.layout !== 'vertical') {
            w.settings.layout = 'vertical';
            report.fallbacks.push(`nav ${w.id}: link geometry is a vertical column (${colBand.length}/${rects.length} in median band) - layout vertical overrides container direction`);
          } else if (rowWide && !colTall && w.settings.layout === 'horizontal' && w.settings.menu_space_between === undefined) {
            // Item-spacing fallback (Runde 43): authored gap unreadable
            // (Framer gap via CSS var/shorthand) left items glued at 0px
            // (curevanta desktop nav). Derive from band geometry.
            const sorted = [...rowBand].sort((a, b) => a.x - b.x);
            const gaps = [];
            for (let i = 1; i < sorted.length; i++) { const gp = Math.round((sorted[i].x - (sorted[i - 1].x + sorted[i - 1].w)) * 100) / 100; if (gp >= 0 && gp <= 100) gaps.push(gp); }
            if (gaps.length) w.settings.menu_space_between = {unit:'px', size: Math.round(med(gaps))};
          } else if (colTall && !rowWide && w.settings.layout === 'vertical' && w.settings.menu_space_between === undefined) {
            const sorted = [...colBand].sort((a, b) => a.y - b.y);
            const gaps = [];
            for (let i = 1; i < sorted.length; i++) { const gp = Math.round((sorted[i].y - (sorted[i - 1].y + sorted[i - 1].h)) * 100) / 100; if (gp >= 0 && gp <= 100) gaps.push(gp); }
            if (gaps.length) w.settings.menu_space_between = {unit:'px', size: Math.round(med(gaps))};
          }
        }
      }
      w.settings.pointer = 'none';
      const navJc = actOf(dirNode,'desktop')['justify-content'];
      const jcMap = {center:'center','flex-start':'start','flow-start':'start','flex-end':'end','flow-end':'end'};
      if (jcMap[navJc]) w.settings.align_items = jcMap[navJc];
      // Width pin for nav widgets inside flex rows (same shrink-wrap failure
      // as containers): pin measured rect via the widget width keys.
      {
        const navRect = (g) => { const s = sampleAt(root, g); return s?.rect; };
        const nr0 = navRect('desktop');
        if (nr0 && nr0.w >= 40) {
          w.settings._element_width = 'initial';
          w.settings._element_custom_width = {unit:'px', size: pinPx(nr0.w)};
          for (const g of ['tablet','mobile']) {
            const r = navRect(g);
            if (r && r.w >= 40 && Math.round(r.w) !== Math.round(nr0.w)) w.settings[`_element_custom_width_${g}`] = {unit:'px', size: pinPx(r.w)};
          }
        }
      }
      if (firstLinkIdx !== null) {
        const navTypo = typoSettings(firstLinkIdx, {colorControl:'color_menu_item', styleIndex: deepestTextIdx(firstLinkIdx)});
        for (const [k, v] of Object.entries(navTypo)) {
          if (k === '__globals__') continue;
          if (k.startsWith('typography_')) w.settings[`menu_${k}`] = v;
          else w.settings[k] = v;
        }
        // Item padding from the source link's computed padding: unset
        // sliders fall back to Elementor's frontend defaults (~15px),
        // which inflated every item and wrapped the golfclub desktop nav
        // to two rows inside its measured 924px (12.12.2026). Emit the
        // source values explicitly - including 0 (horizontal here).
        const itemPad = (group) => {
          const a = actOf(firstLinkIdx, group);
          const pl = pxVal(a['padding-left']), pt = pxVal(a['padding-top']);
          if (pl === null && pt === null) return null;
          return {h: pl, v: pt};
        };
        const pad0 = itemPad('desktop');
        if (pad0) {
          if (pad0.h !== null) w.settings.padding_horizontal_menu_item = {unit: 'px', size: pad0.h};
          if (pad0.v !== null) w.settings.padding_vertical_menu_item = {unit: 'px', size: pad0.v};
          for (const g of ['tablet', 'mobile']) {
            if (repWidth[g] < 0) continue;
            const pg = itemPad(g);
            if (!pg) continue;
            if (pad0.h !== null && pg.h !== null && pg.h !== pad0.h) w.settings[`padding_horizontal_menu_item_${g}`] = {unit: 'px', size: pg.h};
            if (pad0.v !== null && pg.v !== null && pg.v !== pad0.v) w.settings[`padding_vertical_menu_item_${g}`] = {unit: 'px', size: pg.v};
          }
        }
        // Authored-height links (height:40px with padding-top 0 - the
        // Framer component anchor stretches to the row height): Elementor
        // menu items size from line-height + vertical padding, so convert
        // the leftover (authored height - line-height) into vertical
        // padding or the items shrink (chocolate nav links 40px -> 30px).
        if (pad0 && pad0.v === 0) {
          const lhSetting = w.settings.menu_typography_line_height;
          const fsSetting = w.settings.menu_typography_font_size;
          const fsPx = fsSetting && fsSetting.unit === 'px' ? Number(fsSetting.size) : null;
          const lhPx = lhSetting && fsPx ? (lhSetting.unit === 'em' ? Number(lhSetting.size) * fsPx : lhSetting.unit === 'px' ? Number(lhSetting.size) : null) : null;
          if (lhPx) {
            const h0 = pxVal(cssOf(firstLinkIdx, 'desktop')['height']);
            if (h0 !== null && h0 > lhPx + 1) {
              const padV = Math.round(((h0 - lhPx) / 2) * 100) / 100;
              if (padV > 0) w.settings.padding_vertical_menu_item = {unit: 'px', size: padV};
            }
          }
        }
      }
      report.navMenus.push({treeIndex: root, widgetId: w.id, items: its});
      report.fallbacks.push(`nav-menu at tree ${root}: WP menu slug needed at Apply (scripts/assign-nav-menus.mjs creates it from gen/nav-menus.json); source items: ${its.slice(0,12).map(x => x.title).join(' | ')}`);
      report.mapped.push({idx: root, tag: tree[root].tag, to: 'nav-menu', id: w.id});
      return w;
    };
    // A nav that also carries brand content (logo heading/image - chocolate
    // run: h3 "Astra" inside the header nav) must not collapse wholesale into
    // the menu widget: the heading landmark would be swallowed (same failure
    // class as rich <a> cards). Partition instead: brand subtrees recurse as
    // real widgets (heading/button via the normal paths), brand-free link
    // groups (>= 2 links) become the nav-menu widget(s).
    // Brand links without <img>/heading (Saro/Aveno logo = svg-div inside
    // <a>, 12.12.2026): the first <a> of a group whose subtree carries a
    // >=24px svg/img icon is a brand link - collapsing the group would
    // swallow the logo (and, for Aveno, the announcement bar row above
    // it plus the CTA group) into the menu widget. Groups whose text
    // links ALL carry chrome (Saro/Aveno CTA rows: Log in / Start for
    // free) likewise partition child by child instead of collapsing.
    const isBrandLinkA = (aIdx) => {
      const ar = sampleAt(aIdx, 'desktop')?.rect;
      if (!ar || ar.h < 20 || ar.w < 20) return false;
      let found = false;
      const recB = (i) => {
        if (found) return;
        const x = tree[i]; if (!x) return;
        if (x.tag === 'img' || x.tag === 'svg' || String(x.html || '').includes('<svg')) {
          const r = sampleAt(i, 'desktop')?.rect;
          if (r && r.w >= 24 && r.h >= 24) { found = true; return; }
        }
        for (const c of x.children || []) { recB(c); if (found) return; }
      };
      // Children only: the anchor's own outer html always contains any
      // descendant svg markup (Saro "Product" chevron matched itself).
      for (const c of tree[aIdx]?.children || []) { recB(c); if (found) break; }
      return found;
    };
    const hasBrandLink = (i) => {
      let firstA = null;
      const recF = (j) => {
        if (firstA !== null) return;
        const x = tree[j]; if (!x) return;
        if (x.tag === 'a') { firstA = j; return; }
        for (const c of x.children || []) { recF(c); if (firstA !== null) return; }
      };
      recF(i);
      return firstA !== null && isBrandLinkA(firstA);
    };
    const linkChromed = (aIdx) => {
      for (const g of ['desktop', 'tablet', 'mobile']) {
        if (repWidth[g] < 0) continue;
        const a = actOf(aIdx, g);
        const borderPainted = (side) => (pxVal(a[`border-${side}-width`]) ?? 0) > 0 && !/transparent|rgba\(0, 0, 0, 0\)/.test(a[`border-${side}-color`] || '');
        if (borderPainted('top') || borderPainted('bottom')) return true;
        // padding-top alone is NOT chrome either: Framer pads plain nav
        // anchors to a 38px hit area (Saro center links descended into
        // per-link buttons, 12.12.2026).
        const bg = a['background-color'] || '';
        // White bg is the pill/bar surface itself (Saro/Aveno plain links
        // compute rgb(255,255,255)) - chrome bg must differ from white.
        const isWhiteBg = /^rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(?:,\s*1\s*)?\)$/.test(bg.trim());
        if (bg && !isWhiteBg && !/transparent|rgba\(0, 0, 0, 0\)/.test(bg)) return true;
        const bsh = a['box-shadow'] || '';
        if (bsh && bsh !== 'none') return true;
        // border-radius alone is NOT chrome: Framer authors a radius on
        // plain nav links too (Saro/Aveno center links descended into
        // per-link buttons and lost the nav-menu widget, 12.12.2026).
      }
      return false;
    };
    const allLinksChromed = (i) => {
      const ls = [];
      const recL = (j) => { const x = tree[j]; if (!x) return; if (x.tag === 'a' && (x.text || '').trim()) ls.push(j); for (const c of x.children || []) recL(c); };
      recL(i);
      return ls.length >= 1 && ls.every(linkChromed);
    };
    const hasAnnouncementChild = (rootIdx) => {
      const rr = sampleAt(rootIdx, 'desktop')?.rect;
      for (const c of tree[rootIdx]?.children || []) {
        const r = sampleAt(c, 'desktop')?.rect;
        if (!r || !rr || r.h <= 0 || r.h > 56 || r.w < rr.w * 0.8) continue;
        let hasClose = false;
        const recC = (j) => { const x = tree[j]; if (!x || hasClose) return; const t = (x.text || '').trim(); if ((x.tag === 'button' || x.tag === 'a') && /^(✕|×|✖|X|close)$/i.test(t)) hasClose = true; if (String(x.attrs?.['aria-label'] || '').toLowerCase().includes('close')) hasClose = true; for (const ch of x.children || []) recC(ch); };
        recC(c);
        if (hasClose) return true;
      }
      return false;
    };
    if (subtreeHasTag(['h1','h2','h3','h4','h5','h6','img']) || hasBrandLink(idx) || hasAnnouncementChild(idx)) {
      const hasBrand = (i) => { let f = false; const rec = j => { const n = tree[j]; if (!n || f) return; if (/^h[1-6]$/.test(n.tag) || n.tag === 'img') { f = true; return; } for (const k of n.children||[]) rec(k); }; rec(i); return f; };
      // A nav group that mixes plain text links with a pill CTA (a direct
      // child subtree holding a single link whose anchor carries vertical
      // padding/border the plain links lack - chocolate header: plain
      // links padding-top 0, the "Book a demo" component anchor 6px):
      // absorbing the CTA into the nav-menu widget loses its chrome and
      // the group's own layout (end alignment, larger gap), so the group
      // partitions child by child instead (plain subgroup -> nav-menu,
      // CTA child -> normal buildNode button path).
      // CTA-split grouping + partition flex emission live in
      // lib/nav-partition.mjs (extracted r72, logic verbatim): a mixed
      // group partitions child by child (plain subgroup -> nav-menu, CTA
      // child -> button path); wraps/root get justify/align parity.
      const ctaSplitGroup = (i) => isCtaSplitGroup(i, {tree, actOf, repWidth, pxVal});
      const emitPartitionFlex = (settings, nodeIdx, baseGroup) => { Object.assign(settings, partitionFlexPatch(nodeIdx, baseGroup, {actOf, repWidth})); };
      // Leaf returns below bypass the wrap width pin: a 1px divider/spacer
      // built via buildNode takes the 100% row-child default and steals
      // the header row (Saro pill wrapped to 3 rows, 12.12.2026). Pin any
      // partition result sitting in a flex row to its measured rect.
      const pinPartitionWidth = (built, i) => {
        if (!built || !built.settings) return built;
        const pIdx = tree[i]?.parent;
        const pAct = pIdx !== null && pIdx !== undefined && tree[pIdx] ? actOf(pIdx, 'desktop') : null;
        if (!pAct || !(pAct['display'] === 'flex' || pAct['display'] === 'inline-flex') || !(pAct['flex-direction'] === 'row' || pAct['flex-direction'] === 'row-reverse')) return built;
        const r0 = sampleAt(i, 'desktop')?.rect;
        if (!r0 || r0.w <= 0 || r0.h < 8) return built;
        if (built.elType === 'container') {
          if (!built.settings.width) {
            built.settings.width = {unit: 'px', size: pinPx(r0.w)};
            for (const g of ['tablet', 'mobile']) {
              const r = sampleAt(i, g)?.rect;
              if (r && r.w > 0 && r.h >= 8 && Math.round(r.w) !== Math.round(r0.w)) built.settings[`width_${g}`] = {unit: 'px', size: pinPx(r.w)};
            }
          }
        } else if (!built.settings._element_custom_width) {
          built.settings._element_width = 'initial';
          built.settings._element_custom_width = {unit: 'px', size: pinPx(r0.w)};
        }
        return built;
      };
      const partition = (i) => {
        if (/^h[1-6]$/.test(tree[i].tag) || tree[i].tag === 'img') return pinPartitionWidth(buildNode(i, sectionIdx, depth + 1), i);
        if (!hasBrand(i) && !hasBrandLink(i) && !allLinksChromed(i) && navCountLinks(i, tree) >= 2 && !ctaSplitGroup(i)) return navMenuWidgetFor(i, null);
      // Links and inline-only text leaves go through buildNode: the manual
      // wrap below loses bgSettings/button-collapse and splits rolling-text
      // char spans into per-character widgets (overtake header CTA pill).
      if (tree[i].tag === 'a') return pinPartitionWidth(buildNode(i, sectionIdx, depth + 1), i);
      { const ch = tree[i].children || []; if (ch.length && ch.every(c => INLINE_TAGS.has(tree[c]?.tag)) && (tree[i].text || '').trim()) return pinPartitionWidth(buildNode(i, sectionIdx, depth + 1), i); }
        const n = tree[i];
        if (!(n.children||[]).length) return pinPartitionWidth(buildNode(i, sectionIdx, depth + 1), i);
        const wrap = {id: makeId(sectionIdx, i), elType: 'container', settings: {content_width: 'full', container_type: 'flex'}, elements: [], _treeIndex: i};
        if (usedIds.has(wrap.id)) { let nn = 1; while (usedIds.has(wrap.id + nn)) nn++; wrap.id += nn; }
        usedIds.add(wrap.id);
        if (classesOf(n)) wrap.settings.css_classes = classesOf(n);
        bgSettings(i, wrap.settings, '', true);
        if (wrap.settings.background_background !== 'gradient' && (wrap.settings.background_color || wrap.settings.background_image || wrap.settings.__globals__?.background_color)) wrap.settings.background_background = 'classic';
        { const rad = radiusSetting(i); if (rad) wrap.settings.border_radius = rad; }
        // Direction + dims from the group where this subtree is actually
        // visible: phone/tablet variant nodes rect 0 at desktop, so the
        // desktop sample carries no layout (overtake mobile header stacked
        // vertically and vanished under the hero).
        const subVisG = ['desktop', 'tablet', 'mobile'].find((g) => {
          let found = false;
          const rec = (j) => { const r = sampleAt(j, g)?.rect; if (r && r.w > 0 && r.h > 0) { found = true; return; } for (const c of tree[j]?.children || []) { rec(c); if (found) return; } };
          rec(i);
          return found;
        }) || 'desktop';
        const dir = actOf(i, subVisG)['flex-direction'];
        if (['row','column','row-reverse','column-reverse'].includes(dir)) wrap.settings.flex_direction = dir;
        emitPartitionFlex(wrap.settings, i, subVisG);
        // Partition wraps bypassed the container builder's dims: without
        // explicit padding Elementor's 10px default eats pinned widths
        // level by level (overtake logo 166 -> 124 over 3 wrappers).
        for (const [key, prefix] of [['padding', 'padding'], ['margin', 'margin']]) {
          const d = dimsSetting(i, prefix);
          if (d) { wrap.settings[key] = d.desktop; if (d.tablet) wrap.settings[`${key}_tablet`] = d.tablet; if (d.mobile) wrap.settings[`${key}_mobile`] = d.mobile; }
        }
        { const d = dimsSetting(i, 'gap'); if (d) { wrap.settings.flex_gap = d.desktop; if (d.tablet) wrap.settings.flex_gap_tablet = d.tablet; if (d.mobile) wrap.settings.flex_gap_mobile = d.mobile; } }
        // Same flex-row width pinning as the container builder: partition
        // wraps bypass it and shrink-wrap (overtake header logo/nav/cta).
        {
          const pIdx = n.parent;
          const pAct = pIdx !== null && pIdx !== undefined && tree[pIdx] ? actOf(pIdx,'desktop') : null;
          if (pAct && (pAct['display'] === 'flex' || pAct['display'] === 'inline-flex') && (pAct['flex-direction'] === 'row' || pAct['flex-direction'] === 'row-reverse')) {
            const r0 = sampleAt(i,'desktop')?.rect;
            // Pin visible slivers too (Saro 1x20 divider, spacers): unpinned
            // they take Elementor's 100% row-child default, steal the row
            // width and shrink/wrap the nav-menu widget (12.12.2026).
            if (r0 && r0.w > 0 && r0.h >= 8) {
              wrap.settings.width = {unit:'px', size: pinPx(r0.w)};
              for (const g of ['tablet','mobile']) {
                const r = sampleAt(i,g)?.rect;
                if (r && r.w > 0 && r.h >= 8 && Math.round(r.w) !== Math.round(r0.w)) wrap.settings[`width_${g}`] = {unit:'px', size: pinPx(r.w)};
              }
            }
          }
        }
        for (const c of n.children || []) { const built = partition(c); if (built) wrap.elements.push(built); }
        // Partition recursion bypasses buildNode, so positioning (source
        // absolute/fixed + z-index + per-group width pins) never ran on the
        // wrap itself - apply it here (overtake header wrappers).
        applyPositioning(wrap, i);
        report.mapped.push({idx: i, tag: n.tag, to: 'container(nav-partition)', id: wrap.id});
        return wrap;
      };
      el.settings = {html_tag: 'nav', css_classes: classes, content_width: 'full', container_type: 'flex'};
      const navDir = act['flex-direction'];
      if (['row','column','row-reverse','column-reverse'].includes(navDir)) el.settings.flex_direction = navDir;
      emitPartitionFlex(el.settings, idx, 'desktop');
      addDims(el.settings, 'padding', 'padding');
      addDims(el.settings, 'margin', 'margin');
      addDims(el.settings, 'flex_gap', 'gap');
      bgSettings(idx, el.settings, '', true);
      bgLiftSettings(node, el.settings);
      if (el.settings.background_background !== 'gradient' && (el.settings.background_color || el.settings.background_image || el.settings.__globals__?.background_color)) el.settings.background_background = 'classic';
      { const rad = radiusSetting(idx); if (rad) el.settings.border_radius = rad; }
      for (const c of node.children || []) { if (tree[c]?._absorbed) continue; const built = partition(c); if (built) el.elements.push(built); }
      report.fallbacks.push(`nav tree ${idx}: brand heading/media inside nav - partitioned (brand recurses as widgets, link groups become nav-menu widgets) instead of collapsing the whole nav`);
      report.mapped.push({idx, tag, to: 'container(nav-partition)', id: el.id});
      return el;
    }
    navMenuWidgetFor(idx, el.id);
    // Bar chrome (Runde 43): the <nav> element itself often carries the
    // painted bar (bg/radius/padding - curevanta rgba(17,17,17,.78) pill);
    // the nav-menu widget has no bar controls, so wrap it in a container
    // with the nav chrome when the nav paints (partition path already
    // emits the same chrome on its root container).
    const navBg9 = actOf(idx, 'desktop')['background-color'] || '';
    const navRad9 = radiusSetting(idx);
    const navPad9 = dimsSetting(idx, 'padding');
    const hasBarChrome = (navBg9 && !/transparent|rgba\(0, 0, 0, 0\)/.test(navBg9)) || navRad9 || (navPad9 && (parseFloat(navPad9.desktop.top) > 0 || parseFloat(navPad9.desktop.left) > 0));
    if (!hasBarChrome) return el;
    const barWrap = {id: makeId(sectionIdx, idx) + 'b', elType: 'container', settings: {content_width: 'full', container_type: 'flex', flex_direction: 'row'}, elements: [el], _treeIndex: idx};
    if (usedIds.has(barWrap.id)) { let nn = 1; while (usedIds.has(barWrap.id + nn)) nn++; barWrap.id += nn; }
    usedIds.add(barWrap.id);
    if (classesOf(tree[idx])) barWrap.settings.css_classes = classesOf(tree[idx]);
    bgSettings(idx, barWrap.settings, '', true);
    if (barWrap.settings.background_background !== 'gradient' && (barWrap.settings.background_color || barWrap.settings.background_image || barWrap.settings.__globals__?.background_color)) barWrap.settings.background_background = 'classic';
    if (navRad9) barWrap.settings.border_radius = navRad9;
    addDims(barWrap.settings, 'padding', 'padding');
    addDims(barWrap.settings, 'margin', 'margin');
    applyPositioning(barWrap, idx);
    report.mapped.push({idx, tag, to: 'container(nav-bar)', id: barWrap.id});
    return barWrap;
  }
  if (tag === 'table') {
    el.elType = 'widget'; el.widgetType = 'text-editor';
    // node.html is the table's INNER html - emitting it bare flattened
    // the golfclub rates table into a 51px text line (source 172px):
    // keep the <table> wrapper and carry the captured table chrome
    // (cell padding/borders, td font, caption) as descendant rules (r73).
    el.settings = {editor: `<table>${cleanHtml(node.html||'', idx)}</table>`, _css_classes: classes};
    Object.assign(el.settings, typoSettings(idx, {colorControl:'text_color'}));
    if (el.settings.typography_font_family) el.settings.typography_typography = 'custom';
    addDims(el.settings, '_padding', 'padding');
    addDims(el.settings, '_margin', 'margin');
    {
      const findDesc = (tags) => {
        let found = null;
        const walkT = (i) => { if (found !== null) return; for (const c of tree[i]?.children || []) { if (tags.includes(tree[c]?.tag)) { found = c; return; } walkT(c); } };
        walkT(idx);
        return found;
      };
      const firstTd = findDesc(['td']);
      const firstCell = firstTd !== null ? firstTd : findDesc(['th']);
      const captionIdx = findDesc(['caption']);
      const famOf = (i, g) => String(actOf(i, g)['font-family'] || '').split(',')[0].replace(/['"]/g, '').trim();
      const cellRulesFor = (g) => {
        let out = '';
        const ta = actOf(idx, g);
        // The table's captured margins are already emitted on the
        // widget wrapper (_margin); the theme's editor rule
        // `.entry-content table{margin:0 0 1.5em}` otherwise survives on
        // the inner table and pads the wrapper by 15px (golfclub rates
        // sheet, tablet section +15.9 drift, r73).
        let tableDecls = 'margin:0;';
        const pIdx = tree[idx]?.parent;
        const pr = (pIdx !== null && pIdx !== undefined) ? sampleAt(pIdx, g)?.rect : null;
        const tr = sampleAt(idx, g)?.rect;
        const pAct = (pIdx !== null && pIdx !== undefined) ? actOf(pIdx, g) : {};
        const parentContentW = pr ? pr.w - (pxVal(pAct['padding-left']) ?? 0) - (pxVal(pAct['padding-right']) ?? 0) : null;
        if (parentContentW && tr && tr.w >= parentContentW - 1) tableDecls += 'width:100%;';
        if (ta['border-collapse'] && ta['border-collapse'] !== 'separate') tableDecls += `border-collapse:${ta['border-collapse']};`;
        if (ta['table-layout'] && ta['table-layout'] !== 'auto') tableDecls += `table-layout:${ta['table-layout']};`;
        if (tableDecls) out += `selector table{${tableDecls}}`;
        if (firstCell !== null) {
          const ca = actOf(firstCell, g);
          let cellDecls = '';
          const pads = ['top', 'right', 'bottom', 'left'].map(s => pxVal(ca[`padding-${s}`]));
          if (pads.every(v => v !== null) && pads.some(v => v > 0)) cellDecls += `padding:${pads.map(v => `${v}px`).join(' ')};`;
          for (const s of ['top', 'bottom', 'left', 'right']) {
            const bw = pxVal(ca[`border-${s}-width`]);
            if (bw && bw > 0) cellDecls += `border-${s}:${bw}px ${ca[`border-${s}-style`] || 'solid'} ${ca[`border-${s}-color`] || 'currentColor'};`;
          }
          if (ca['text-align'] && ca['text-align'] !== 'start') cellDecls += `text-align:${ca['text-align']};`;
          if (cellDecls) out += `selector :is(th,td){${cellDecls}}`;
          if (firstTd !== null) {
            const da = actOf(firstTd, g);
            let tdDecls = '';
            if (famOf(firstTd, g) && famOf(firstTd, g) !== famOf(idx, g)) tdDecls += `font-family:'${famOf(firstTd, g)}';`;
            const fsT = pxVal(da['font-size']), fsB = pxVal(ta['font-size']);
            if (fsT !== null && (fsB === null || Math.abs(fsT - fsB) > 0.5)) tdDecls += `font-size:${fsT}px;`;
            if (da['font-weight'] && da['font-weight'] !== ta['font-weight']) tdDecls += `font-weight:${da['font-weight']};`;
            const lhT = pxVal(da['line-height']), lhB = pxVal(ta['line-height']);
            if (lhT !== null && (lhB === null || Math.abs(lhT - lhB) > 0.5)) tdDecls += `line-height:${lhT}px;`;
            if (tdDecls) out += `selector td{${tdDecls}}`;
          }
          // First-column share from the first row's rects (fixed-layout
          // tables pin it: golfclub rates first column 49%).
          const firstTr = findDesc(['tr']);
          if (firstTr !== null && tr && tr.w > 0) {
            const cells = (tree[firstTr]?.children || []).filter(c => ['td', 'th'].includes(tree[c]?.tag));
            const fr = cells.length ? sampleAt(cells[0], g)?.rect : null;
            if (cells.length > 1 && fr && fr.w > 0) {
              const share = fr.w / tr.w, even = 1 / cells.length;
              if (Math.abs(share - even) > 0.03) out += `selector :is(th,td):first-child{width:${Math.round(share * 10000) / 100}%;}`;
            }
          }
        }
        if (captionIdx !== null) {
          const pa = actOf(captionIdx, g);
          let capDecls = '';
          const capMb = pxVal(pa['margin-bottom']);
          if (capMb) capDecls += `margin-bottom:${capMb}px;`;
          if (pa['text-align'] && pa['text-align'] !== 'start') capDecls += `text-align:${pa['text-align']};`;
          if (pa['font-weight'] && pa['font-weight'] !== ta['font-weight']) capDecls += `font-weight:${pa['font-weight']};`;
          if (capDecls) out += `selector caption{${capDecls}}`;
        }
        return out;
      };
      let inheritedRules = '';
      for (const g of ['desktop', 'tablet', 'mobile']) {
        if (repWidth[g] < 0) continue;
        const rules = cellRulesFor(g);
        if (rules === inheritedRules) continue;
        if (rules) addCustomCss(el.settings, g === 'desktop' ? rules : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rules}}`);
        inheritedRules = rules;
      }
    }
    report.mapped.push({idx, tag, to:'text-editor(table)', id: el.id});
    return el;
  }
  // A <form> shell without any field node in the inventory is not a data
  // form (golfclub-issum tree 608: method="dialog" close panel with a single
  // submit button - zero input/select/textarea in the whole page). Emitting
  // an empty form widget + blocker aborted the whole build; fall through to
  // the container path so the children (close button etc.) survive. A form
  // whose fields are JS-generated after interaction has no field nodes
  // either - the fallback note names that remedy.
  const formFieldCount = (() => {
    if (tag !== 'form') return -1;
    let n = 0;
    const walkF = (i) => {
      const nn = tree[i]; if (!nn) return;
      if (['input', 'select', 'textarea'].includes(nn.tag) && (nn.attrs?.type || '') !== 'hidden') n++;
      for (const c of nn.children || []) walkF(c);
    };
    walkF(idx);
    return n;
  })();
  if (tag === 'form' && formFieldCount === 0) {
    report.fallbacks.push(`form tree ${idx}: no field nodes in inventory (method="${node.attrs?.method || ''}") - treated as container, not a form widget (if fields are JS-generated, capture after interaction)`);
  }
  if (tag === 'form' && formFieldCount > 0) {
    if (project.palette?.plugin_widgets?.form) {
      // collect fields from descendants
      const labels = new Map();
      const collectLabels = i => { const n = tree[i]; if (!n) return; if (n.tag==='label') labels.set(n.attrs?.for || '', (n.text||'').trim()); for (const c of n.children||[]) collectLabels(c); };
      collectLabels(idx);
      // Runde 29: Framer fields nest inside their <label> (no for/id linkage),
      // so the map above resolved every Servora field to the last label
      // ("Project Details" on all live fields). Resolve via ancestor label.
      const labelTextFor = (i) => {
        let p = tree[i]?.parent; let guard = 0;
        while (p !== null && p !== undefined && guard++ < 8) {
          const pn = tree[p]; if (!pn) break;
          if (pn.tag === 'label') {
            // First leaf text under the label (the label-text row) - the
            // label's own text concat includes select <option> texts.
            let found = '';
            const dfs = (j) => {
              if (found) return;
              const n = tree[j]; if (!n) return;
              if (['select','textarea','input','option'].includes(n.tag)) return;
              if (!(n.children || []).length) {
                const t = (n.text || '').replace(/\s+/g, ' ').trim();
                if (t) found = t;
                return;
              }
              for (const c of n.children || []) dfs(c);
            };
            dfs(p);
            return found || (pn.text || '').replace(/\s+/g, ' ').trim();
          }
          p = pn.parent;
        }
        return '';
      };
      // Field column widths snapped to the widget's SELECT options, per
      // breakpoint (`width` is a responsive repeater control): Servora pairs
      // fields 2-up at desktop/tablet (268/552 ≈ 50%) and stacks at mobile -
      // the old flat '100' made the desktop form ~216px taller than source.
      const WIDTH_OPTS = [100,80,75,70,66,60,50,40,33,30,25,20];
      const snapWidthOpt = (pct) => { let best = WIDTH_OPTS[0], bd = Infinity; for (const o of WIDTH_OPTS) { const d = Math.abs(o - pct); if (d < bd) { bd = d; best = o; } } return String(best); };
      const formContentW = (g) => {
        const r = sampleAt(idx, g)?.rect; if (!r || !r.w) return 0;
        const a = actOf(idx, g);
        return r.w - (pxVal(a['padding-left']) || 0) - (pxVal(a['padding-right']) || 0);
      };
      const fieldColumnW = (i, g) => {
        // Column width = the <label> ancestor rect (input rects are inset
        // by their wrapper padding and would snap one option too small).
        let colIdx = i;
        let p = tree[i]?.parent; let guard = 0;
        while (p !== null && p !== undefined && guard++ < 6) {
          const pn = tree[p]; if (!pn) break;
          if (pn.tag === 'label') { colIdx = p; break; }
          p = pn.parent;
        }
        return sampleAt(colIdx, g)?.rect?.w || 0;
      };
      const widthVariants = (i) => {
        const outW = {};
        let inherited = null;
        for (const g of ['desktop','tablet','mobile']) {
          if (repWidth[g] < 0) continue;
          const cw = formContentW(g), colW = fieldColumnW(i, g);
          if (!(cw > 0 && colW > 0)) continue;
          const snapped = snapWidthOpt(colW / cw * 100);
          if (inherited === null || snapped !== inherited) { outW[g] = snapped; inherited = snapped; }
        }
        return outW;
      };
      const fields = [];
      const fieldIdxs = [];
      let buttonText = '';
      let submitIdx = -1;
      const collectFields = i => {
        const n = tree[i]; if (!n) return;
        if (n.tag === 'button' || (n.tag === 'input' && (n.attrs?.type||'') === 'submit')) {
          buttonText = (n.text || n.attrs?.value || '').trim();
          if (submitIdx < 0) submitIdx = i;
        } else if (['input','select','textarea'].includes(n.tag) && (n.attrs?.type||'') !== 'hidden') {
          const type = n.tag === 'textarea' ? 'textarea' : n.tag === 'select' ? 'select' : (n.attrs?.type || 'text');
          const cid = n.attrs?.name || n.attrs?.id || slugify(labelTextFor(i) || labels.get(n.attrs?.id||'') || n.attrs?.placeholder || `field-${fields.length+1}`);
          // Placeholder-only fields (source label wraps the input, no visible
          // label text) must not gain a visible label row from the placeholder
          // fallback (overtake footer newsletter: +23px phantom label).
          const label = labelTextFor(i) || labels.get(n.attrs?.id||'') || labels.get(n.attrs?.name||'') || '';
          const f = {custom_id: cid.replace(/[^a-zA-Z0-9_-]/g,'_'), field_type: type, field_label: label, placeholder: n.attrs?.placeholder || '', width: '100'};
          const wv = widthVariants(i);
          if (wv.desktop) f.width = wv.desktop;
          if (wv.tablet) f.width_tablet = wv.tablet;
          if (wv.mobile) f.width_mobile = wv.mobile;
          if (n.tag === 'textarea') {
            const th = sampleAt(i, 'desktop')?.rect?.h || sampleAt(i, 'mobile')?.rect?.h || 0;
            if (th >= 120) f.rows = 5;
          }
          if (n.attrs && 'required' in n.attrs) f.required = 'true';
          if (n.tag === 'select') {
            // Elementor form select options are a newline-joined STRING.
            // The array-of-{value} form passes validation but fatals at
            // render (proven on HCM 10.12.2026: preg_split on array).
            const opts = [];
            const collectOptions = (oi) => { const on = tree[oi]; if (!on) return; if (on.tag === 'option') { const t = (on.text || on.attrs?.label || on.attrs?.value || '').trim(); if (t && !opts.includes(t)) opts.push(t); } for (const c of on.children || []) collectOptions(c); };
            for (const c of n.children || []) collectOptions(c);
            if (opts.length) { f.field_options = opts.join('\n'); f.options = opts.join('\n'); }
            else report.fallbacks.push(`form tree ${idx}: select field "${cid}" has no <option> children in inventory - options empty`);
          }
          fields.push(f); fieldIdxs.push(i);
        }
        for (const c of n.children||[]) collectFields(c);
      };
      collectFields(idx);
      el.elType = 'widget'; el.widgetType = 'form';
      el.settings = {form_name: node.attrs?.id || node.attrs?.name || 'form', form_fields: fields, button_text: buttonText || 'Send', _css_classes: classes};
      // Full-width form in a center-aligned parent (overtake footer): the
      // source form fills its column while align-items:center shrink-to-fits
      // the widget (114px measured). Pin the measured px width per group
      // (the svg/nav pattern - a %100 custom width emits no CSS at all).
      {
        const pIdx = tree[idx]?.parent;
        let inheritedW = null;
        for (const g of ['desktop', 'tablet', 'mobile']) {
          if (repWidth[g] < 0) continue;
          const fr2 = sampleAt(idx, g)?.rect, pr2 = pIdx !== null && pIdx !== undefined ? sampleAt(pIdx, g)?.rect : null;
          if (!fr2 || !pr2 || !(pr2.w > 0) || fr2.w < pr2.w * 0.98) continue;
          const wpx = Math.ceil(fr2.w * 100) / 100;
          if (inheritedW === null || Math.round(wpx) !== Math.round(inheritedW)) {
            el.settings[g === 'desktop' ? '_element_custom_width' : `_element_custom_width_${g}`] = {unit:'px', size: wpx};
            el.settings._element_width = 'initial';
            inheritedW = wpx;
          }
        }
      }
      // Runde 29: form chrome from computed samples - Elementor defaults
      // (row gap 10, no padding, stretch submit at 100%) cost ~110px at
      // mobile and ~216px at desktop vs the source. row/column gap are
      // non-responsive sliders in the widget; the mobile row gap wins
      // because the stacked layout multiplies it per field (10 rows)
      // while desktop pairs fields (~6 rows).
      const rowGap = (repWidth.mobile >= 0 && pxVal(actOf(idx, 'mobile')['row-gap'])) || pxVal(actOf(idx, 'desktop')['row-gap']);
      if (rowGap) el.settings.row_gap = {unit:'px', size: rowGap};
      // Runde 30: Elementor's form CSS pulls the widget up by the row gap
      // (negative fields-wrapper margin). At tablet the paired layout has
      // no field-height overshoot to absorb it (Servora contact -16px);
      // compensate bottom margin at tablet only - desktop/mobile balances
      // measured without it must not shift.
      if (rowGap && repWidth.tablet >= 0) {
        el.settings._margin_tablet = {unit:'px', top:0, right:0, bottom: rowGap, left:0, isLinked:false};
        // Mobile inherits the tablet margin in Elementor's cascade - pin it
        // back to 0 or the tablet compensation leaks into the mobile layout
        // (measured +16px contact segment on the r31 test draft).
        if (repWidth.mobile >= 0) el.settings._margin_mobile = {unit:'px', top:0, right:0, bottom:0, left:0, isLinked:false};
      }
      const colGap = pxVal(actOf(idx, 'desktop')['column-gap']);
      if (colGap) el.settings.column_gap = {unit:'px', size: colGap};
      addDims(el.settings, '_padding', 'padding');
      if (submitIdx >= 0) {
        const sw = widthVariants(submitIdx);
        if (sw.desktop) el.settings.button_width = sw.desktop;
        if (sw.tablet) el.settings.button_width_tablet = sw.tablet;
        if (sw.mobile) el.settings.button_width_mobile = sw.mobile;
        if (sw.desktop && sw.desktop !== '100') el.settings.button_align = 'start';
        // Inline submit in the field row (overtake footer newsletter form):
        // the source submit sits beside the input (48px circle at the row's
        // right edge) - size the first field to the button's left edge so
        // field + button share one flex row instead of stacking (+77px).
        if (fields.length && fieldIdxs.length) {
          let inheritedFw = null;
          for (const g of ['desktop', 'tablet', 'mobile']) {
            if (repWidth[g] < 0) continue;
            const fr = sampleAt(fieldIdxs[0], g)?.rect, sr = sampleAt(submitIdx, g)?.rect, formR = sampleAt(idx, g)?.rect;
            const cwI = formContentW(g);
            if (!fr || !sr || !formR || !(cwI > 0)) continue;
            if (!(sr.y < fr.y + fr.h && fr.y < sr.y + sr.h)) continue;
            if (sr.w >= cwI * 0.5) continue;
            const snappedI = snapWidthOpt(Math.max(20, Math.min(95, (sr.x - formR.x) / cwI * 100)));
            // Mobile always explicit: form field/button widths do not inherit
            // the tablet value (desktop 100 wins at 390px - measured stacked).
            if (inheritedFw === null || snappedI !== inheritedFw || g === 'mobile') {
              if (g === 'desktop') fields[0].width = snappedI; else fields[0][`width_${g}`] = snappedI;
              inheritedFw = snappedI;
            }
            if (g === 'mobile') el.settings.button_width_mobile = snapWidthOpt(Math.max(20, Math.min(95, sr.w / cwI * 100)));
          }
        }
        // Submit chrome (Runde 29): the kit-default form button rendered
        // 76px tall at mobile (source 52px). Emit padding + typography
        // from the submit node (button_typography_* group naming), with
        // the same icon-circle height compensation as the button widget.
        const sp = dimsSetting(submitIdx, 'padding');
        if (sp) {
          // button_text_padding is NOT responsive in the form widget
          // (validator rejects _tablet/_mobile keys, proven at Apply) -
          // desktop padding only, icon compensation likewise desktop-only.
          el.settings.button_text_padding = sp.desktop;
          const subTextIdx = deepestTextIdx(submitIdx);
          for (const g of ['desktop']) {
            if (repWidth[g] < 0) continue;
            const lh = pxVal(actOf(subTextIdx, g)['line-height']);
            let iconH = 0;
            const walkSub = (i2) => {
              const nn = tree[i2]; if (!nn) return;
              const rr = sampleAt(i2, g)?.rect;
              if (rr && rr.h > 0 && rr.w > 0 && Math.abs(rr.w - rr.h) <= 2 && !(nn.text || '').trim()) iconH = Math.max(iconH, rr.h);
              for (const c of nn.children || []) walkSub(c);
            };
            for (const c of tree[submitIdx].children || []) walkSub(c);
            if (lh && iconH >= 28 && iconH > lh + 6) {
              const extra = Math.round(((iconH - lh) / 2) * 100) / 100;
              const key = g === 'desktop' ? 'button_text_padding' : `button_text_padding_${g}`;
              const basePad = el.settings[key] || el.settings.button_text_padding;
              if (basePad) el.settings[key] = {unit: basePad.unit || 'px', top: Math.round(((basePad.top || 0) + extra) * 100) / 100, right: basePad.right || 0, bottom: Math.round(((basePad.bottom || 0) + extra) * 100) / 100, left: basePad.left || 0, isLinked: false};
            }
          }
        }
        // Submit background (gen-r45): the form branch emitted typography +
        // text color only, so the button fell back to the kit-default dark
        // pill (Servora submit is the orange measured bg, 12.12.2026).
        const subBg = hexOf(actOf(submitIdx, 'desktop')['background-color'] || '');
        if (subBg) {
          el.settings.button_background_color = subBg;
          const cidB = project.kit_token_ids?.colors?.[subBg];
          if (cidB) el.settings.__globals__ = {...(el.settings.__globals__ || {}), button_background_color: `globals/colors?id=${cidB}`};
        }
        const subTypo = typoSettings(submitIdx, {colorControl:'button_text_color', styleIndex: deepestTextIdx(submitIdx)});
        for (const [k, v] of Object.entries(subTypo)) {
          if (k === '__globals__') {
            const mappedGlobals = {};
            for (const [gk, gv] of Object.entries(v)) mappedGlobals[gk.replace(/^typography_/, 'button_typography_')] = gv;
            if (Object.keys(mappedGlobals).length) el.settings.__globals__ = {...(el.settings.__globals__ || {}), ...mappedGlobals};
          } else if (k === 'button_text_color') el.settings.button_text_color = v;
          else if (k.startsWith('typography_')) el.settings[k.replace(/^typography_/, 'button_typography_')] = v;
        }
        // Submit chip (gen-r47): Framer CTA submits carry a circled arrow
        // chip inside the pill (Servora: 38px white circle, dark arrow,
        // 7px inset). The form widget HAS a native button icon
        // (selected_button_icon, pro-elements form.php) - glyph natively
        // (button-widget pattern), circle chrome via custom_css on the
        // icon span. Detection: square solid-bg circle node with an svg
        // inside the submit subtree.
        {
          let chipIdx = -1;
          const walkChip = (i2) => {
            if (chipIdx >= 0 || !tree[i2]) return;
            const rC = sampleAt(i2, 'desktop')?.rect;
            const bgC = hexOf(actOf(i2, 'desktop')['background-color'] || '');
            const radC = pxVal(actOf(i2, 'desktop')['border-top-left-radius'] || '') || 0;
            const hasSvgC = ((tree[i2].html || '').includes('<svg')) || (sampleAt(i2, 'desktop')?.svgFills || []).length > 0;
            if (rC && rC.w >= 20 && Math.abs(rC.w - rC.h) <= 2 && bgC && radC >= rC.w / 2 - 2 && hasSvgC && !(tree[i2].text || '').trim()) { chipIdx = i2; return; }
            for (const c of tree[i2].children || []) { walkChip(c); if (chipIdx >= 0) return; }
          };
          for (const c of tree[submitIdx].children || []) { walkChip(c); if (chipIdx >= 0) break; }
          if (chipIdx >= 0) {
            const chipR = sampleAt(chipIdx, 'desktop').rect;
            const chipBg = hexOf(actOf(chipIdx, 'desktop')['background-color'] || '');
            let arrowCol = null;
            for (const g of ['desktop', 'tablet', 'mobile']) {
              if (arrowCol) break;
              for (const sf of sampleAt(chipIdx, g)?.svgFills || []) {
                for (const v of Object.values(sf.vars || {})) { const hx = hexOf(v || ''); if (hx) { arrowCol = hx; break; } }
                if (arrowCol) break;
              }
            }
            const txtR = sampleAt(deepestTextIdx(submitIdx), 'desktop')?.rect;
            const gapC = (txtR && chipR) ? Math.round((chipR.x - (txtR.x + txtR.w)) * 100) / 100 : null;
            el.settings.selected_button_icon = {value: 'fas fa-arrow-right', library: 'fa-solid'};
            el.settings.button_icon_align = 'row-reverse';
            el.settings.button_icon_indent = {unit: 'px', size: (gapC !== null && gapC > 0) ? gapC : (pxVal(actOf(submitIdx, 'desktop')['column-gap'] || '') || 10)};
            // Button width must carry text + gap + chip: the label-column
            // widthVariants value (33% desktop = 182px vs source pill
            // 190.7px) wrapped the text to two lines once the icon joined
            // (gen-r47 screenshot). Re-derive per group from the measured
            // submit rect over the form content width - PRECISE percent,
            // not snapWidthOpt: its column options (33) round 34.54% down
            // to 182px and re-break the line (gen-r48 still 33/25/60).
            for (const g of ['desktop', 'tablet', 'mobile']) {
              if (repWidth[g] < 0) continue;
              const srW = sampleAt(submitIdx, g)?.rect, cwW = formContentW(g);
              if (srW && srW.w > 0 && cwW > 0) el.settings[g === 'desktop' ? 'button_width' : `button_width_${g}`] = String(Math.round(srW.w / cwW * 10000) / 100);
            }
            const chipSize = Math.round(chipR.w * 100) / 100;
            let chipCss = `selector .elementor-button-icon{display:inline-flex;align-items:center;justify-content:center;width:${chipSize}px;height:${chipSize}px;border-radius:50%;background-color:${chipBg};flex:none;}`;
            // Path-level fill: Elementor's own button CSS paints the icon
            // PATH white (measured live: pathFill rgb(255,255,255) while the
            // svg element carried the dark fill) - an svg-level fill rule
            // never reaches the glyph (gen-r47, rendered white-on-white).
            // !important is load-bearing: a plain path rule in the same
            // compiled post CSS still lost the cascade live (gen-r49
            // screenshot empty circle; injected !important flipped it).
            if (arrowCol) chipCss += `selector .elementor-button-icon{color:${arrowCol};}selector .elementor-button-icon svg path{fill:${arrowCol} !important;}`;
            addCustomCss(el.settings, chipCss);
            for (const g of ['tablet', 'mobile']) {
              const gr = sampleAt(chipIdx, g)?.rect;
              if (gr && Math.abs(gr.w - chipSize) > 0.5) addCustomCss(el.settings, `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){selector .elementor-button-icon{width:${Math.round(gr.w * 100) / 100}px;height:${Math.round(gr.h * 100) / 100}px;}}`);
            }
            report.fallbacks.push(`form tree ${idx}: submit chip circle (${chipSize}px, bg ${chipBg}) -> native selected_button_icon fas fa-arrow-right + custom_css circle${arrowCol ? `, arrow ${arrowCol}` : ''}`);
          }
        }
      }
      if (!fields.length) report.blockers.push(`form tree ${idx}: no fields found in inventory (fields may be JS-generated - capture after interaction or inspect source JS)`);
      const action = node.attrs?.action || '';
      if (/^mailto:/i.test(action)) report.fallbacks.push(`form tree ${idx}: mailto action "${action}" - native form cannot mailto; WP GSAP Motion document mailto option or server action needed at Apply`);
      // Field chrome (gen-r43): Framer fields are <label> wrappers whose inner
      // div carries the visible box (bg/radius, borderless); the bare input
      // is transparent, so without this the fields float on the card with no
      // boxes (Servora contact form, 12.12.2026). The widget has no
      // field-padding control (schema-verified), so only paint is emitted:
      // background + radius + explicit zero border from the majority wrapper
      // style (heights already balance via gaps/padding above).
      {
        const wrapStyles = new Map();
        for (const fi of fieldIdxs) {
          const wp = tree[fi]?.parent;
          if (wp === null || wp === undefined || !tree[wp]) continue;
          const wa = actOf(wp, 'desktop');
          const bg = hexOf(wa['background-color'] || '') || '';
          const rad = pxVal(wa['border-top-left-radius'] || '') || 0;
          const bw = pxVal(wa['border-top-width'] || '') || 0;
          const key = `${bg}|${rad}|${bw}`;
          wrapStyles.set(key, (wrapStyles.get(key) || 0) + 1);
        }
        if (wrapStyles.size) {
          const [key] = [...wrapStyles.entries()].sort((a, b) => b[1] - a[1])[0];
          const [bgHex, radStr, bwStr] = key.split('|');
          if (bgHex) {
            el.settings.field_background_color = bgHex;
            const cid = project.kit_token_ids?.colors?.[bgHex];
            if (cid) el.settings.__globals__ = {...(el.settings.__globals__ || {}), field_background_color: `globals/colors?id=${cid}`};
          }
          const rad = parseFloat(radStr);
          if (rad > 0) el.settings.field_border_radius = {unit:'px', top:String(rad), right:String(rad), bottom:String(rad), left:String(rad), isLinked:true};
          const bw = parseFloat(bwStr);
          el.settings.field_border_width = {unit:'px', top:String(bw), right:String(bw), bottom:String(bw), left:String(bw), isLinked:true};
          report.fallbacks.push(`form tree ${idx}: field chrome from wrapper majority (bg ${bgHex || 'none'}, radius ${radStr}px, border-width ${bwStr}px)`);
        }
      }
      // Card chrome (gen-r43): the <form> element itself is the white card in
      // Framer (measured bg + radius on the form node), but the form WIDGET
      // rejects background_*/border_radius keys (validator unknown_key,
      // probe-proven 12.12.2026) - re-wrap the widget in a chrome container
      // (the svg-wrapper pattern) whose box is pinned to the measured form
      // rect per breakpoint, so the card paints without touching the
      // widget's own padding/gap/field layout.
      const cardBg = hexOf(actOf(idx, 'desktop')['background-color'] || '');
      const cardRad = radiusSetting(idx);
      if (cardBg || cardRad) {
        const widgetEl = el;
        const wrap = {id: makeId(sectionIdx, `${idx}:formcard`), elType:'container', settings:{content_width:'full', container_type:'flex', flex_direction:'column', flex_wrap:'nowrap'}, elements:[widgetEl]};
        if (cardBg) {
          wrap.settings.background_background = 'classic';
          wrap.settings.background_color = cardBg;
          const cid = project.kit_token_ids?.colors?.[cardBg];
          if (cid) wrap.settings.__globals__ = {background_color: `globals/colors?id=${cid}`};
        }
        if (cardRad) wrap.settings.border_radius = cardRad;
        for (const k of Object.keys(widgetEl.settings)) {
          if (k === '_element_width' || k.startsWith('_element_custom_width')) delete widgetEl.settings[k];
        }
        // Container width pins (width/_flex_size - the _element_custom_width
        // widget keys are unknown_key on __container__, validator-proven).
        let inheritedW2 = null;
        for (const g of ['desktop', 'tablet', 'mobile']) {
          if (repWidth[g] < 0) continue;
          const fr = sampleAt(idx, g)?.rect;
          if (!fr || !(fr.w > 0)) continue;
          const wpx = Math.ceil(fr.w * 100) / 100;
          if (inheritedW2 === null || Math.round(wpx) !== Math.round(inheritedW2)) {
            wrap.settings[g === 'desktop' ? 'width' : `width_${g}`] = {unit:'px', size: wpx};
            wrap.settings._flex_size = 'custom';
            inheritedW2 = wpx;
          }
        }
        report.mapped.push({idx, tag, to:'container(form-card)', id: wrap.id});
        report.mapped.push({idx, tag, to:'form', id: widgetEl.id, fields: fields.length});
        return wrap;
      }
      report.mapped.push({idx, tag, to:'form', id: el.id, fields: fields.length});
      return el;
    }
    report.blockers.push(`form at tree ${idx}: no form palette configured (project.json palette.plugin_widgets.form)`);
    el.settings = {_css_classes: classes};
    el.elements = (node.children||[]).map(c=>buildNode(c, sectionIdx, depth+1)).filter(Boolean);
    report.mapped.push({idx, tag, to:'container(form-blocker)', id: el.id});
    return el;
  }
  // Wrapper chrome guard (Runde 24): a wrapper div carrying its own
  // background/radius/padding around the svg (Servora logo tile: 34x34
  // orange rounded div around the wrench svg) must stay a container - the
  // wpghr-inline-svg widget exposes no background/border controls (schema
  // verified on HCM), so collapsing loses the tile chrome entirely.
  const maskSvg = !hasElementChildren ? maskSvgOf(idx) : null;
  // Masked icons: the "chrome" background IS the glyph paint - re-wrapping
  // would repaint the solid square behind the widget.
  const svgWrapperChrome = maskSvg ? false : (() => {
    const a = actOf(idx, 'desktop');
    if (hexOf(a['background-color'] || '')) return true;
    const rad = pxVal(a['border-top-left-radius'] || '');
    if (rad !== null && rad > 0) return true;
    const pad = ['padding-top','padding-right','padding-bottom','padding-left'].reduce((sum, p) => sum + Math.abs(pxVal(a[p] || '') || 0), 0);
    return pad > 0;
  })();
  if (!hasElementChildren && ((node.html||'').includes('<svg') || maskSvg)) {
    const svgMatches = maskSvg ? [maskSvg] : [...(node.html || '').matchAll(/<svg[\s\S]*?<\/svg>/g)].map(m => m[0]);
    let svg = svgMatches[0] || '';
    // Sprite definition only (referenced elsewhere via <use>): drop it - the
    // instances get the inlined definition via resolveUseRef. Without this a
    // hidden defs svg became a visible 300px widget (overtake root).
    const ownId = (svg.match(/<svg[^>]*\bid="([\w-]+)"/) || [])[1];
    if (ownId && svgReferencedIds.has(ownId) && !svg.includes('<use')) {
      report.fallbacks.push(`svg tree ${idx}: sprite definition #${ownId} dropped (inlined into <use> instances)`);
      return null;
    }
    // Resolve var() against the instance custom properties captured per svg
    // (svgFills.vars) before falling back: Framer sprite defs encode the real
    // paint as var(--hash, placeholder) e.g. stars fill-opacity var + orange
    // fill var - the fallback (opacity 0 / black) renders empty outlines.
    const resolveVarsWith = (s, vars) => s.replace(/var\((--[\w-]+)(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g, (m0, name, fb) => vars[name] ?? (fb !== undefined ? fb : m0));
    const fillsOf = (g) => sampleAt(idx, g)?.svgFills || [];
    // Instance vars for ONE svg (entry i of this node's svgFills, desktop ->
    // tablet -> mobile first-wins per var name - later groups only fill vars
    // the earlier group missed). Never merge sibling svg entries: the first
    // sibling's paint would win for every icon in mixed-color rows.
    const varsForInstance = (i) => {
      const vars = {};
      for (const g of ['desktop','tablet','mobile']) {
        const sf = fillsOf(g)[i];
        if (sf?.vars) for (const [k, v] of Object.entries(sf.vars)) if (v && !(k in vars)) vars[k] = v;
      }
      return vars;
    };
    // Per-attribute var resolution (gen-r41): Framer icon defs encode the
    // silhouette path as fill-opacity="var(--o,0)" fill="var(--p,black)" and
    // the visible glyph as stroke="var(--p,black)" / fill="var(--p,black)".
    // The var NAMED in each attribute is authoritative for that attribute
    // only (fill var != stroke var in general). Resolved values are kept
    // verbatim - in particular fill-opacity="0" is a deliberate outline
    // style (silhouette OFF, stroke glyph visible), NOT a placeholder:
    // stripping it (gen-r40) turned Servora's orange outline checks into
    // solid discs whose same-color check stroke vanished (white-on-orange
    // wrapper checks only survived because hexOf missed #fff entirely).
    // Only when the named var was not captured at all may a black/missing
    // fill/stroke fallback be repaired, and then only with this instance's
    // single unambiguous paint color (all captured color vars agree) -
    // never a first-arbitrary color across siblings or groups.
    let svgPaintUnresolved = false;
    const isBlackPaint = (v) => typeof v === 'string' && /^(?:rgb\(\s*0\s*,\s*0\s*,\s*0\s*\)|#0{3}(?:0{3})?|black)$/i.test(v.trim());
    const resolveSvgPaint = (s, vars) => {
      const paintColors = [...new Set(Object.values(vars).map(v => hexOf(String(v))).filter(hc => hc && hc !== '#000000'))];
      const singlePaint = paintColors.length === 1 ? Object.values(vars).find(v => hexOf(String(v)) === paintColors[0]) : null;
      const perAttr = s.replace(/\b(fill|stroke|fill-opacity|stroke-width)\s*=\s*"var\((--[\w-]+)(?:,\s*((?:[^()]|\([^()]*\))*))?\)"/g, (m0, attr, name, fb) => {
        if (vars[name]) return `${attr}="${vars[name]}"`;
        if ((attr === 'fill' || attr === 'stroke') && (fb === undefined || isBlackPaint(fb))) {
          if (singlePaint) return `${attr}="${singlePaint}"`;
          svgPaintUnresolved = true;
        }
        return fb !== undefined ? `${attr}="${fb}"` : m0;
      });
      return resolveVarsWith(perAttr, vars);
    };
    if (svgMatches.length > 1) {
      // Multiple sibling <svg> instances (Framer icon rows, e.g. 5 stars):
      // the widget holds ONE svg. Keeping only the first instance renders a
      // single clipped icon; combine instances side by side (per-instance
      // var resolution, widened viewBox) instead.
      const inners = [];
      let vbW = 24, vbH = 24;
      svgMatches.forEach((one, i) => {
        const r = resolveSvgPaint(resolveUseRef(one), varsForInstance(i));
        const vm = r.match(/\bviewBox="([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)"/);
        if (i === 0 && vm) { vbW = parseFloat(vm[3]) || vbW; vbH = parseFloat(vm[4]) || vbH; }
        inners.push(r.replace(/^<svg[^>]*>/i, '').replace(/<\/svg>$/i, ''));
      });
      svg = `<svg viewBox="0 0 ${vbW * svgMatches.length} ${vbH}" width="100%" height="100%">` + inners.map((p, i) => `<g transform="translate(${i * vbW} 0)">${p}</g>`).join('') + '</svg>';
    } else {
      svg = resolveSvgPaint(resolveUseRef(svg), varsForInstance(0));
    }
    // No placeholder post-repair (gen-r41): resolveSvgPaint above already
    // substituted each attribute's named var. Anything still carrying a
    // black fill/stroke placeholder had its paint var uncaptured AND an
    // ambiguous instance paint - surface it instead of guessing a color.
    if (svgPaintUnresolved) {
      report.fallbacks.push(`svg tree ${idx}: fill/stroke paint var not captured and instance paint ambiguous - black placeholder left as-is (verify visually)`);
    }
    // No-viewBox SVGs (width/height attrs only) clip instead of scaling when
    // the widget box differs from the attr size - inject viewBox from the
    // intrinsic size (same fix as the media sideload in import-media.mjs).
    if (!/\bviewBox\s*=/.test(svg)) {
      const wm = svg.match(/<svg[^>]*\bwidth="([\d.]+)"/i), hm = svg.match(/<svg[^>]*\bheight="([\d.]+)"/i);
      if (wm && hm) svg = svg.replace(/<svg\b/i, `<svg viewBox="0 0 ${wm[1]} ${hm[1]}"`);
    }
    el.elType = 'widget'; el.widgetType = 'wpghr-inline-svg';
    // Uniquify clip/mask/gradient ids per widget instance: Framer variant
    // copies repeat the identical svg markup, and a url(#id) resolving to
    // a hidden copy drops the clip (Chocolate flags square, 12.12.2026).
    el.settings = {source: 'code', svg_code: uniquifySvgIds(svg, el.id), svg_alt: node.attrs?.['aria-label'] || node.attrs?.alt || '', _css_classes: classes};
    // Runde 20 (Chocolate): the plugin renders SVGs without width settings at
    // 300x300 (card icons exploded to 2100px). Small authored rects get an
    // explicit element width (live-schema keys, verified on HCM).
    // Framer breakpoint variants (Servora, measured 10.12.2026): each variant
    // copy measures 0x0 at the other breakpoints and >0 only at its own, so
    // the desktop sample alone misses tablet/mobile copies (29 of 72 small
    // SVGs in the Servora battery) - take the first positive rect across
    // desktop/tablet/mobile instead.
    // Overtake run: prefer the captured <svg> element rect (svgRect) over the
    // wrapper node rect - wrappers can be far larger than the icon itself
    // (4px dot inside a 555px card) or 0 for sprite instances.
    const rectFor = (g) => {
      const s = sampleAt(idx, g);
      if (s?.svgRect && s.svgRect.w > 0) return s.svgRect;
      const r = s?.rect;
      // <8px node rects are hidden-variant measurement artifacts (same
      // floor as the authored-width guard) - fall through to the next
      // group. The floor must NOT reject svgRect: a genuine 4px sprite
      // dot has svgRect 4x4 and needs exactly that pin (overtake blog
      // meta dot exploded to 191px unpinned).
      return r && r.w >= 8 ? r : null;
    };
    let svgRect = null;
    for (const g of ['desktop','tablet','mobile']) {
      const r = rectFor(g);
      if (r) { svgRect = r; break; }
    }
    // Combined multi-instance svg: the pin must span the whole row (node
    // rect), not the first instance's svgRect.
    if (svgMatches.length > 1) {
      const nr = sampleAt(idx, 'desktop')?.rect;
      if (nr && nr.w > 0) svgRect = {w: nr.w, h: nr.h};
    }
    if (svgRect) {
      el.settings._element_width = 'initial';
      el.settings._element_custom_width = {unit: 'px', size: pinPx(svgRect.w)};
      if (svgRect.h > 0) el.settings.wpghr_extra_svg_height = {unit: 'px', size: Math.round(svgRect.h * 100) / 100};
      for (const g of ['tablet', 'mobile']) {
        const r = svgMatches.length > 1 ? sampleAt(idx, g)?.rect : rectFor(g);
        if (r && Math.round(r.w) !== Math.round(svgRect.w)) el.settings[`_element_custom_width_${g}`] = {unit: 'px', size: pinPx(r.w)};
        // Height variants mirror the width variants (MN stage-logo/bg SVGs,
        // 11.12.2026): a desktop-only px height kept the logo 315px tall at
        // mobile (source 122px) and stretched the stage-bg layer to 851px
        // in a 579px box.
        if (r && r.h > 0 && Math.round(r.h) !== Math.round(svgRect.h)) el.settings[`wpghr_extra_svg_height_${g}`] = {unit: 'px', size: Math.round(r.h * 100) / 100};
      }
    }
    report.images.set(`inline-svg-tree-${idx}`, {source:`inline-svg-tree-${idx}`, alt: el.settings.svg_alt || null, kind:'svg-inline', attachment_id:null, sideload:false});
    if (svgWrapperChrome) {
      // Re-wrap: el becomes the chrome container, the widget moves into a
      // child element (fresh id; _treeIndex/_sourceId stamps travel with it
      // so motion mapping still targets the widget itself).
      const widgetEl = {id: makeId(sectionIdx, `${idx}:svg`), elType: 'widget', widgetType: 'wpghr-inline-svg', settings: el.settings, elements: [], _treeIndex: el._treeIndex};
      if (el._sourceId) { widgetEl._sourceId = el._sourceId; delete el._sourceId; }
      el.elType = 'container';
      delete el.widgetType;
      delete el._treeIndex;
      el.settings = {css_classes: classes, content_width:'full', container_type:'flex', flex_direction:'row', flex_justify_content:'center', flex_align_items:'center', flex_wrap:'nowrap'};
      el.elements = [widgetEl];
      bgSettings(idx, el.settings, '', true);
      // Containers only paint a background with type classic/gradient set
      // (same rule as the container branch) - without it the tile chrome
      // (logo tile) stays transparent in the frontend.
      if (el.settings.background_background !== 'gradient' && (el.settings.background_color || el.settings.background_image || el.settings.__globals__?.background_color)) el.settings.background_background = 'classic';
      addDims(el.settings, 'padding', 'padding');
      const wrapRad = pxVal(actOf(idx, 'desktop')['border-top-left-radius'] || '');
      if (wrapRad !== null && wrapRad > 0) el.settings.border_radius = {unit:'px', top:String(wrapRad), right:String(wrapRad), bottom:String(wrapRad), left:String(wrapRad), isLinked:true};
      report.mapped.push({idx, tag, to:'wpghr-inline-svg', id: widgetEl.id});
      report.mapped.push({idx, tag, to:'container', id: el.id});
      return el;
    }
    report.mapped.push({idx, tag, to:'wpghr-inline-svg', id: el.id});
    return el;
  }

  // ---- container (structural node) ----
  el.settings = {};
  if (['section','header','footer','main','article','nav','aside'].includes(tag)) el.settings.html_tag = tag;
  if (classes) el.settings.css_classes = classes;
  el.settings.content_width = 'full';
  el.settings.container_type = (display === 'grid') ? 'grid' : 'flex';
  // Grid item placement is emitted centrally in buildNode (gridPlacementSettings)
  // for ALL element kinds: the container-only block that used to live here
  // missed widget children of grid parents (MN insider-heading: span 6 at
  // tablet collapsed to one 73px column, +295px section height, 12.12.2026).
  if (display === 'grid') {
    const authoredCols = cssOf(idx,'desktop')['grid-template-columns'];
    const cols = (typeof authoredCols === 'string' && authoredCols.trim()) ? authoredCols.trim() : (act['grid-template-columns'] || '');
    const n = cols.split(/\s+/).filter(Boolean).length;
    if (cols && /fr|%|minmax|auto/.test(cols)) el.settings.grid_columns_grid = {unit:'custom', size: cols.replace(/\s+/g,' ')};
    else if (n > 0) el.settings.grid_columns_grid = {unit:'fr', size: n};
    el.settings.grid_rows_grid = {unit:'custom', size:'auto'}; // proven pattern: avoid Elementor's equal-row default
    // Runde 30: per-breakpoint column counts from measured child rects -
    // tablet layouts reflow grids (Servora services 2->1, steps/team/stats
    // 4->2, testimonials 3->1); desktop-only emission kept the desktop
    // count at 768-1024px (tablet drift -2043px before the live patch).
    // Authored/computed templates of a variant copy keep the DESKTOP count
    // at every breakpoint (measured: services authored repeat(2) at tablet
    // while the visible tablet copy stacks in 1 column), so templates are
    // useless here - cluster visible descendant rects by x instead.
    // Mobile: emit only when >1 columns are measured - Elementor stacks
    // grids single-column at mobile by default, and an explicit desktop
    // count there collapsed Servora steps/stats at 390px (r31 test).
    {
      const colsAtRect = (g) => {
        let level = [...(node.children || [])];
        for (let depth = 0; depth < 4 && level.length; depth++) {
          const rects = [];
          for (const c of level) {
            const r = sampleAt(c, g)?.rect;
            // Runde 35: narrow columns count too (56px slack icon columns
            // fell under the old 80px floor - no mobile column count was
            // measured and Elementor stacked the grid single-column).
            if (r && r.w > 8 && r.h > 0) rects.push(r);
          }
          if (rects.length >= 2) return new Set(rects.map(r => Math.round(r.x / 20))).size;
          const next = level.flatMap(c => tree[c]?.children || []);
          if (rects.length === 1 && !next.length) return 1;
          level = next;
        }
        return null;
      };
      let inheritedCols = (el.settings.grid_columns_grid?.unit === 'fr') ? el.settings.grid_columns_grid.size : n;
      for (const g of ['tablet','mobile']) {
        if (repWidth[g] < 0) continue;
        const cn = colsAtRect(g);
        if (!cn) continue;
        if (g === 'mobile' && cn === 1) continue;
        // Runde 35: Elementor resets grids to one column at mobile unless an
        // explicit _mobile count exists - a measured multi-column mobile
        // layout must emit even when it equals the desktop count (slack icon
        // grid: 4 measured columns at 390px were skipped as "inherited").
        if (cn !== inheritedCols || g === 'mobile') {
          el.settings[`grid_columns_grid_${g}`] = {unit:'fr', size: cn};
          inheritedCols = cn; report.variantsEmitted++;
        }
      }
    }
    // Runde 42 (tablet payroll grid): fixed-pitch rows (3 x 306px at 820px)
    // shrink to content height (282px) under auto rows. When the measured
    // items form regular rows at tablet/mobile, pin the measured row
    // heights as explicit grid rows. Desktop keeps the proven auto pattern; absolute
    // items are excluded from the measurement (overlap layers).
    for (const g of ['tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      const items = [];
      for (const c of node.children || []) {
        const a = actOf(c, g);
        if (a.position === 'absolute' || a.position === 'fixed') continue;
        const r = sampleAt(c, g)?.rect;
        if (r && r.w > 8 && r.h > 4) items.push(r);
      }
      if (items.length < 2 || items.length < (node.children || []).length * 0.8) continue;
      // Cluster row tops with tolerance (fractional rects: 9599.4/9905.x/
      // 10210.x bucket differently under /4 rounding - pitches read 304/308
      // for a true uniform 306 measured at r42 debug).
      const sortedYs = items.map(r => r.y).sort((a, b) => a - b);
      const rowYs = [];
      for (const y of sortedYs) {
        if (!rowYs.length || y - rowYs[rowYs.length - 1] > 4) rowYs.push(y);
      }
      if (rowYs.length < 2) continue;
      const pitches = [];
      for (let i = 1; i < rowYs.length; i++) pitches.push(rowYs[i] - rowYs[i - 1]);
      // Non-uniform rows must only be pinned where an inherited fixed row
      // setting would otherwise leak into this breakpoint (footer-grid
      // mobile inherits its tablet tracks). Pinning every non-uniform mobile
      // grid over-constrains auto-placed bento layouts (club-bento: +246px,
      // r73) whose used tracks only exist after the target's own placement.
      const uniformPitch = pitches.every(p => Math.abs(p - pitches[0]) <= 4);
      if (!uniformPitch && !(g === 'mobile' && el.settings.grid_rows_grid_tablet)) continue;
      // Row height = tallest measured item in the row. Uniform rows keep
      // the Runde-42 pitch emission; non-uniform rows (footer-grid mobile,
      // r73) emit their used tracks / measured heights per row - abstaining
      // there let the tablet fixed rows cascade into mobile and shifted the
      // following row by 15px.
      const rowHeights = rowYs.map(y => Math.round(Math.max(...items.filter(r => Math.abs(r.y - y) <= 4).map(r => r.h))));
      if (rowHeights.some((h, i) => pitches[i] !== undefined && pitches[i] < h - 4)) continue;
      // Runde 43 (MN testimonial grid): rect heights UNDERSTATE authored
      // rows when a row track is taller than its item (644.8px track vs
      // 328px big-title item - target section lost 316px). Prefer the
      // computed authored template when it is an explicit px track list
      // with the same track count; rect heights stay the fallback.
      const authoredTracks = String(actOf(idx, g)['grid-template-rows'] || '').trim().split(/\s+/).filter(Boolean);
      const useAuthored = authoredTracks.length === rowYs.length && authoredTracks.every(t => /^-?[\d.]+px$/.test(t));
      el.settings[`grid_rows_grid_${g}`] = {unit: 'custom', size: useAuthored ? authoredTracks.join(' ') : rowHeights.map(h => `${h}px`).join(' ')};
      report.variantsEmitted++;
    }
    // Runde 43c (MN footer grid, measured): a lazy img child captures
    // at h=0, so its row's computed track is 0px - and Chrome sizes the
    // auto row to 0 even though the item paints its intrinsic height
    // (810px overflow, zero flow height; H4 segment drift -819). When
    // the computed template is clean (px tracks + gaps = parent rect)
    // and an in-flow img child sits in a <=1px track with a known
    // intrinsic ratio, pin the row template with that track corrected
    // to the derived height. Live-verified: 0px -> 810px track moves
    // the page height by exactly the missing segment.
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      const tpl = String(actOf(idx, g)['grid-template-rows'] || '').trim().split(/\s+/).filter(Boolean);
      if (!tpl.length || !tpl.every((t) => /^-?[\d.]+px$/.test(t))) continue;
      const tracks = tpl.map((t) => parseFloat(t));
      if (!tracks.some((t) => t <= 1)) continue;
      const pr = sampleAt(idx, g)?.rect;
      if (!pr || !(pr.h > 0)) continue;
      const gap = parseFloat(actOf(idx, g)['row-gap']) || 0;
      const total = tracks.reduce((a, b) => a + b, 0) + gap * (tracks.length - 1);
      if (Math.abs(total - pr.h) > Math.max(4, 0.02 * pr.h)) continue;
      const fixed = [...tracks];
      let changed = false;
      for (const c of node.children || []) {
        const cn = tree[c];
        if (!cn || cn.tag !== 'img') continue;
        const posA = String(actOf(c, g)['position'] || '').trim();
        if (posA === 'absolute' || posA === 'fixed') continue;
        if (String(actOf(c, g)['display'] || '').trim() === 'none') continue;
        const r = sampleAt(c, g)?.rect;
        if (!r || !(r.w >= 8) || !(r.h <= 1)) continue;
        const ratio = intrinsicImgRatio(cn.attrs?.src || '');
        if (!ratio) continue;
        const H = Math.round(r.w * ratio);
        const pos = r.y - pr.y;
        let cur = 0, best = -1, bestDist = Infinity;
        tracks.forEach((t, i) => {
          const dist = pos < cur ? cur - pos : pos > cur + t ? pos - (cur + t) : 0;
          if (dist < bestDist) { bestDist = dist; best = i; }
          cur += t + gap;
        });
        if (best < 0 || bestDist > Math.max(2, gap)) continue;
        if (H > fixed[best]) { fixed[best] = H; changed = true; }
      }
      if (!changed) continue;
      const key = g === 'desktop' ? 'grid_rows_grid' : `grid_rows_grid_${g}`;
      el.settings[key] = {unit: 'custom', size: fixed.map((h) => `${Math.round(h)}px`).join(' ')};
      report.heightApprox.push({treeIndex: idx, from: 'degenerate-grid-row', group: g, emitted: key, value: fixed.map((h) => Math.round(h))});
    }
    addDims(el.settings, 'grid_gaps', 'gap');
    // Grid alignment (r73, golfclub): Elementor grid containers have no
    // native align-items/align-content/justify-content controls (their
    // frontend defaults are align-content/justify-content:start), so the
    // authored grid alignment was silently lost: section-lead headers
    // (align-items:end) aligned start, and auto rows stayed at content
    // height instead of stretching to the container (entry-feature row
    // 360px vs 463px measured live). Carry the computed alignment as
    // container CSS; authored "normal" behaves as stretch for grid
    // tracks/items, so normal/stretch emit an explicit stretch.
    {
      const gaMap = {start: 'start', 'flow-start': 'start', end: 'end', 'flow-end': 'end', center: 'center', stretch: 'stretch', baseline: 'baseline', 'first baseline': 'first baseline', 'last baseline': 'last baseline'};
      const gaOf = (g) => {
        if (repWidth[g] < 0) return {ai: undefined, ac: undefined, jc: undefined, ji: undefined};
        const ai = actOf(idx, g)['align-items'];
        const ac = actOf(idx, g)['align-content'];
        const jc = actOf(idx, g)['justify-content'];
        const ji = actOf(idx, g)['justify-items'];
        const mapV = (v) => gaMap[v] || (/^space-/.test(v || '') ? v : null);
        return {
          ai: (ai === 'normal' || ai === 'stretch' || !ai) ? 'normal' : mapV(ai),
          // align-content is not in the capture property list (capture-
          // v3-reference.mjs) - measured groups report undefined there,
          // so the CSS initial (normal -> stretch) is assumed.
          ac: (ac === undefined || ac === 'normal' || ac === 'stretch') ? 'stretch' : mapV(ac),
          jc: (jc === 'normal' || jc === 'stretch') ? 'stretch' : mapV(jc),
          ji: (ji === 'normal' || ji === 'stretch' || !ji) ? 'normal' : mapV(ji),
        };
      };
      const gd = gaOf('desktop'), gt = gaOf('tablet'), gm = gaOf('mobile');
      const gaEmit = (vals, prop, elDefault) => {
        let inherited = elDefault;
        const rules = [[vals[0], 'base'], [vals[1], 'tablet'], [vals[2], 'mobile']];
        for (const [v, target] of rules) {
          if (v === undefined) continue;
          const desired = v ?? elDefault;
          if (desired === inherited) continue;
          addCustomCss(el.settings, target === 'base' ? `selector{${prop}:${desired};}` : target === 'tablet' ? `@media (max-width: ${tabletMax}px){selector{${prop}:${desired};}}` : `@media (max-width: ${mobileMax}px){selector{${prop}:${desired};}}`);
          inherited = desired;
        }
      };
      gaEmit([gd.ai, gt.ai, gm.ai], 'align-items', 'normal');
      if (repWidth.desktop >= 0 && actOf(idx, 'desktop')['align-content'] === undefined) report.fallbacks.push(`container tree ${idx}: align-content not in capture property list - assumed normal (stretch) for grid alignment`);
      gaEmit([gd.ac, gt.ac, gm.ac], 'align-content', 'start');
      gaEmit([gd.jc, gt.jc, gm.jc], 'justify-content', 'start');
      gaEmit([gd.ji, gt.ji, gm.ji], 'justify-items', 'normal');
    }
  } else {
    // Runde 20 (Chocolate): only real flex/inline-flex containers carry the
    // computed flex-direction. Block containers report "row" (the initial
    // value) in Chrome and were emitted as row wrappers (page wrapper became
    // a shrinking row, content shifted -397px).
    const dir = act['flex-direction'];
    if (['flex', 'inline-flex'].includes(display)) { if (dir) el.settings.flex_direction = dir; }
    else el.settings.flex_direction = 'column';
    // Responsive direction (Servora round-22): Framer hero/service rows flip
    // row -> column at tablet/mobile, but only the desktop direction was
    // emitted - mobile kept the row, text columns shrank to min-content
    // (H1 141px instead of 334px) and card rows overflowed the viewport.
    // Emit per-breakpoint direction when the computed value differs.
    {
      const normDir = (d) => ['row','column','row-reverse','column-reverse'].includes(d) ? d : null;
      // Compare against the inherited predecessor, not desktop: Elementor
      // mobile inherits the tablet value when unset, so a mobile direction
      // equal to desktop but different from tablet (Servora #1318:
      // column/row/column) must still be emitted explicitly.
      let inherited = el.settings.flex_direction;
      for (const g of ['tablet','mobile']) {
        if (repWidth[g] < 0) continue;
        const gd = actOf(idx, g)['display'];
        if (!['flex','inline-flex'].includes(gd)) continue;
        const d = normDir(actOf(idx, g)['flex-direction']);
        if (d && d !== inherited) { el.settings[`flex_direction_${g}`] = d; inherited = d; }
      }
    }
    // Computed alignment keywords differ from Elementor's enums: Chrome reports
    // flow-start/flow-end (and start/end) for flex containers, Elementor only
    // knows flex-start/center/flex-end/space-*. Normalize instead of emitting
    // invalid values that abort the server-side write.
    const jc = act['justify-content'];
    const jcMap = {start:'flex-start', 'flow-start':'flex-start', left:'flex-start', end:'flex-end', 'flow-end':'flex-end', right:'flex-end', normal:null, stretch:'flex-start'};
    if (jc && jc !== 'normal') {
      const mapped = jcMap[jc] || jc;
      if (['flex-start','center','flex-end','space-between','space-around','space-evenly'].includes(mapped)) el.settings.flex_justify_content = mapped;
      else report.fallbacks.push(`container tree ${idx}: justify-content "${jc}" not in container opts - setting omitted, verify visually at Apply`);
    }
    const ai = act['align-items'];
    const aiMap = {start:'flex-start', 'flow-start':'flex-start', end:'flex-end', 'flow-end':'flex-end', normal:null};
    if (ai && ai !== 'normal') {
      const mapped = aiMap[ai] || ai;
      if (['flex-start','center','flex-end','stretch'].includes(mapped)) el.settings.flex_align_items = mapped;
      else report.fallbacks.push(`container tree ${idx}: align-items "${ai}" not in container opts (flex-start/center/flex-end/stretch) - setting omitted, verify visually at Apply`);
    }
    if (act['flex-wrap']) el.settings.flex_wrap = act['flex-wrap'];
    // Per-breakpoint wrap variants (Servora footer columns: nowrap at
    // desktop/tablet, wrap 2x2 at mobile - desktop-only emission crammed
    // the four columns into one shrunk row at 390px, -231px segment).
    // Compare against the inherited value, mirroring flex_direction.
    {
      let inheritedWrap = el.settings.flex_wrap || 'nowrap';
      for (const g of ['tablet','mobile']) {
        if (repWidth[g] < 0) continue;
        const w = actOf(idx, g)['flex-wrap'];
        if (w && w !== inheritedWrap) { el.settings[`flex_wrap_${g}`] = w; inheritedWrap = w; }
      }
    }
    // Per-breakpoint align/justify variants (Chocolate r37): media queries
    // flip align-items center -> flow-start at mobile; desktop-only emission
    // centered the 400px onboarding card inside its 354px wrapper (page
    // x=-5 instead of the source padding-left offset at x=42).
    {
      const variantOf = (kind) => {
        const prop = kind === 'align' ? 'align-items' : 'justify-content';
        const map = kind === 'align' ? aiMap : jcMap;
        const valid = kind === 'align' ? ['flex-start', 'center', 'flex-end', 'stretch'] : ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'];
        const key = kind === 'align' ? 'flex_align_items' : 'flex_justify_content';
        let inherited = el.settings[key];
        for (const g of ['tablet', 'mobile']) {
          if (repWidth[g] < 0) continue;
          const raw = actOf(idx, g)[prop];
          if (!raw || raw === 'normal') continue;
          const mapped = map[raw] || raw;
          if (!valid.includes(mapped)) continue;
          if (mapped !== inherited) { el.settings[`${key}_${g}`] = mapped; inherited = mapped; }
        }
      };
      variantOf('align');
      variantOf('justify');
    }
    addDims(el.settings, 'flex_gap', 'gap');
  }
  addDims(el.settings, 'padding', 'padding');
  addDims(el.settings, 'margin', 'margin');
  // Height handling (P0.3, 10.12.2026): Elementor containers have no native
  // `height` control, only `min_height`. Authored heights were previously
  // dropped into a fallback list (More Nutrition: 234 fallbacks, page height
  // collapsed 15.045px -> 5.229px). Now an authored height is approximated as
  // min_height (same value pipeline as min-height) and recorded in
  // report.heightApprox so the approximation stays auditable. vh/svh/lvh/%/
  // calc/min/max/clamp/var go out as `custom`; em is converted with the node's
  // computed font-size; pure vw-clamps become Fluid vars when a preset exists.
  {
    const dimVal = (prop, g) => {
      const a = cssOf(idx,g)[prop];
      if (typeof a !== 'string' || !a.trim() || a.trim() === 'auto' || a.trim() === '100%') return null;
      // Intrinsic sizes mean "no authored height/width" in the source layout:
      // min-content/max-content/fit-content must not become a min_height
      // approximation nor a fallback entry (Servora: 494 grouped fallbacks,
      // all of them `height: min-content` from Framer's box model).
      const t = a.trim();
      if (t === 'min-content' || t === 'max-content' || t === 'fit-content' || t.startsWith('fit-content(')) return null;
      const fv = fluidVarFor(a);
      if (fv) { const id = (fv.match(/--arts-fluid-preset--([\w-]+)/)||[])[1]; if (id) report.fluidUsages[id] = (report.fluidUsages[id]||0)+1; return {unit:'fluid', size: fv}; }
      const replaced = replaceInnerClamp(a.trim());
      // Container-query units (r72, golfclub hero scene max(100cqh,56.25cqw)):
      // cqw resolves against the media container's pinned width, but cqh
      // needs a DEFINITE container height - Elementor containers carry
      // min-height only (indefinite), so 100cqh evaluated to ~0 in the
      // target (scene 799px instead of 852px at desktop). Pin the measured
      // rect height per breakpoint instead of emitting the cq formula.
      if (/\dcq[whbi]\b/i.test(replaced)) {
        const rh = sampleAt(idx, g)?.rect?.h;
        if (rh > 0) return {unit:'px', size: Math.round(rh * 100) / 100};
      }
      if (/clamp\(|calc\(|min\(|max\(|var\(|vh|%/.test(replaced)) return {unit:'custom', size: replaced};
      // 0px/0em min-height means "no authored min height" (Framer default on
      // variant containers with an authored height, e.g. Servora #554 mobile
      // image block: min-height:0px + height:200px). Emitting min_height:0
      // would short-circuit the height->min_height approximation below and
      // collapse the block to 0px.
      if (/^0(?:\.0+)?(?:px|em|rem)$/.test(t)) return null;
      const em = replaced.match(/^(-?[\d.]+)em$/);
      if (em) { const fs = parseFloat(actOf(idx,g)['font-size']) || 16; const sz = Math.round(parseFloat(em[1]) * fs * 100) / 100; return sz === 0 ? null : {unit:'px', size: sz}; }
      const pv = pxVal(replaced);
      return pv !== null && pv !== 0 ? {unit:'px', size: pv} : null;
    };
    // Per-breakpoint resolution (Runde 23): Framer variant containers often
    // author height/min-height only at tablet/mobile (desktop auto/min-content,
    // e.g. Servora stats tiles height:203px at 390px, feature image wrapper
    // height:360px at 390px). Desktop-first emission dropped those entirely
    // (measured -295px hero segment, -217px feature segment at 390px).
    // Resolve min-height ?? height (approx) per breakpoint; Elementor
    // tablet/mobile inherit the previous emitted value, overrides only when
    // the resolved value differs from the inherited one.
    // display:contents nodes generate no box in the source (Framer page
    // wrappers, e.g. Servora #117): their css width/height/overflow are
    // meaningless - pinning them on the Elementor container creates a real
    // box that clips full-bleed children (hero photo painted only inside a
    // 1200px clip box, measured 10.12.2026). Skip box sizing per breakpoint
    // where the source computes to contents.
    const combinedVal = g => actOf(idx,g)['display'] === 'contents' ? null : (dimVal('min-height', g) || dimVal('height', g));
    const heightAuthoredAt = g => {
      if (actOf(idx,g)['display'] === 'contents') return false;
      const hv = cssOf(idx,g)['height'];
      const t = typeof hv === 'string' ? hv.trim() : '';
      return !!t && !['auto','100%'].includes(t) && t !== 'min-content' && t !== 'max-content' && t !== 'fit-content' && !t.startsWith('fit-content(');
    };
    {
      const vals = {desktop: combinedVal('desktop')};
      for (const g of ['tablet','mobile']) if (repWidth[g] >= 0) vals[g] = combinedVal(g);
      // Runde 32 (Servora GoodWork cards, measured): a flex item with
      // flex-grow >= 1 and basis 0 in a column is stretched to its rect
      // height (280px in the 580px column), while its authored height is
      // a 1px hidden-variant artifact / auto - emitting the content
      // height (240px) collapsed every card by 40px (heading segments
      // -40/-73; the section total stayed masked by the row min_height).
      // Pin the measured rect height per breakpoint where the stretch
      // applies; authored formulas (custom/fluid) and larger authored
      // px pins win. Effective parent walks through display:contents
      // ancestors (Framer ssr-variant wrappers between item and column).
      {
        const effParentIdx = (g) => {
          let p = node.parent;
          for (let d = 0; p !== null && p !== undefined && p >= 0 && d < 6; d++) {
            if (actOf(p, g)['display'] !== 'contents') return p;
            p = tree[p]?.parent;
          }
          return null;
        };
        for (const g of ['desktop','tablet','mobile']) {
          if (repWidth[g] < 0) continue;
          const grow = parseFloat(actOf(idx, g)['flex-grow']);
          if (!(grow >= 1)) continue;
          const basis = String(cssOf(idx, g)['flex-basis'] || '').trim();
          if (!['0px', '0%', '0'].includes(basis)) continue;
          const ep = effParentIdx(g);
          if (ep === null) continue;
          const pAct = actOf(ep, g);
          if (pAct['display'] !== 'flex' && pAct['display'] !== 'inline-flex') continue;
          if (!String(pAct['flex-direction'] || 'row').startsWith('column')) continue;
          const r = sampleAt(idx, g)?.rect;
          if (!r || !(r.h >= 8)) continue;
          const cur = vals[g];
          if (cur && cur.unit !== 'px') continue;
          const size = Math.round(r.h);
          if (cur && cur.size >= size - 1) continue;
          vals[g] = {unit: 'px', size};
          report.heightApprox.push({treeIndex: idx, from: 'flex-grow-stretch', group: g, emitted: 'min_height', value: vals[g]});
        }
        // Runde 43 (MN footer-content-wrapper, measured): authored
        // height:100% is skipped by dimVal (intrinsic assumption), but
        // when the parent box is definite (grid/flex stretch context) the
        // item really paints at its rect height (704 of 880px) - without
        // the pin the space-between parent drops it to content height
        // (281px) and a 423px void opens above it (H4 segment drift -423).
        // Pin the rect height per breakpoint (same pattern as R32 grow).
        for (const g of ['desktop', 'tablet', 'mobile']) {
          if (repWidth[g] < 0) continue;
          const hv = String(cssOf(idx, g)['height'] || '').trim();
          const mhv = String(cssOf(idx, g)['min-height'] || '').trim();
          if (hv !== '100%' && mhv !== '100%') continue;
          const ep = effParentIdx(g);
          if (ep === null) continue;
          const pd = String(actOf(ep, g)['display'] || '').trim();
          if (pd !== 'flex' && pd !== 'inline-flex' && pd !== 'grid' && pd !== 'inline-grid') continue;
          const r = sampleAt(idx, g)?.rect;
          const pr = sampleAt(ep, g)?.rect;
          if (!r || !pr || !(r.h >= 8) || !(pr.h > 0) || r.h < 0.5 * pr.h) continue;
          const cur = vals[g];
          if (cur && cur.unit !== 'px') continue;
          const size = Math.round(r.h);
          if (cur && cur.size >= size - 1) continue;
          vals[g] = {unit: 'px', size};
          report.heightApprox.push({treeIndex: idx, from: 'height-100pct-stretch', group: g, emitted: 'min_height', value: vals[g]});
        }
      }
      // Runde 32 (Servora GoodWork cards, measured): the stretched wrapper
      // alone does not fix the inner card - the card (single child, rect
      // height == wrapper rect height at every breakpoint, i.e. height:
      // 100%-coupled) carries its own authored min-height (240px) while
      // painting at 280px desktop, and its space-between layout anchors
      // the text block to the card bottom (headings sat 40px high).
      // Raise the px min-height to the measured rect height when the
      // single parent box is exactly as tall at that breakpoint.
      {
        const pIdx = node.parent;
        const pNode = pIdx !== null && pIdx !== undefined && pIdx >= 0 ? tree[pIdx] : null;
        if (pNode && (pNode.children || []).length === 1) {
          for (const g of ['desktop','tablet','mobile']) {
            if (repWidth[g] < 0) continue;
            const cur = vals[g];
            if (!cur || cur.unit !== 'px') continue;
            const r = sampleAt(idx, g)?.rect;
            const pr = sampleAt(pIdx, g)?.rect;
            if (!r || !pr || !(r.h >= 8) || Math.abs(pr.h - r.h) > 2) continue;
            if (!(r.h > cur.size + 2)) continue;
            vals[g] = {unit: 'px', size: Math.round(r.h)};
            report.heightApprox.push({treeIndex: idx, from: 'single-child-height-coupling', group: g, emitted: 'min_height', value: vals[g]});
          }
        }
      }
      let emitted = false;
      if (vals.desktop) {
        el.settings.min_height = vals.desktop;
        emitted = true;
        if (!dimVal('min-height', 'desktop') && heightAuthoredAt('desktop')) {
          report.heightApprox.push({treeIndex: idx, from: 'height', authored: cssOf(idx,'desktop')['height'], emitted: 'min_height', value: vals.desktop});
        }
      }
      let inherited = vals.desktop || null;
      for (const g of ['tablet','mobile']) {
        if (repWidth[g] < 0) continue;
        const v = vals[g];
        if (v && JSON.stringify(v) !== JSON.stringify(inherited)) { el.settings[`min_height_${g}`] = v; report.variantsEmitted++; emitted = true; }
        else if (v) report.variantsSuppressed++;
        else if (inherited && (inherited.unit === 'px' || inherited.unit === 'custom')) {
          // Runde 30: no authored height at this breakpoint (auto/content) -
          // the desktop pin must not inherit when the measured source box
          // is smaller (Servora hero frame: 780px desktop pin centered the
          // 732px tablet frame +48px low). Shrink-only override to the
          // measured rect height; growth stays governed by content.
          // Runde 37: a CUSTOM inherited value (tablet 100vh) must not
          // cascade into a breakpoint whose measured box is px (hero image
          // box: 814px mobile inherited tablet 100vh = 844px, +30 drift).
          const inhPx = inherited.unit === 'px' ? inherited.size : null;
          const r = sampleAt(idx, g)?.rect;
          if (r && r.h > 0 && (inhPx === null || r.h < inhPx - 1)) {
            el.settings[`min_height_${g}`] = {unit:'px', size: Math.round(r.h)};
            inherited = el.settings[`min_height_${g}`];
            report.variantsEmitted++; emitted = true;
          }
        }
        if (v) inherited = v;
      }
      if (!emitted && ['desktop','tablet','mobile'].some(g => repWidth[g] >= 0 && heightAuthoredAt(g))) {
        report.fallbacks.push(`container tree ${idx}: authored height could not be approximated as min_height - verify visually at Apply`);
      }
    }
  }
  const authoredWidth = cssOf(idx,'desktop')['width'];
  // display:contents wrappers have no box - their authored css width must
  // not pin the Elementor container (Servora #117: width:1200px on a
  // contents wrapper clipped the 1416px hero to a 1200px column).
  if (actOf(idx,'desktop')['display'] !== 'contents' && typeof authoredWidth === 'string' && authoredWidth.trim() && authoredWidth.trim() !== 'auto') {
    const w = replaceInnerClamp(authoredWidth.trim());
    // Runde 20 (Chocolate): full-viewport widths as % instead of px/custom -
    // "{unit:'custom',size:'100%'}" and px==viewport widths overflowed or
    // collapsed inside flex parents (measured -397px content shift).
    if (w === '100%') el.settings.width = {unit: '%', size: 100};
    else if (/clamp\(|min\(|max\(|%|var\(--arts-fluid/.test(w)) el.settings.width = {unit:'custom', size: w};
    else if (unitlessPx(w)) {
      let pxW = parseFloat(w);
      // Runde 35 (Chocolate): authored px can disagree with the measured box
      // (page root authored 1200px but flex-stretched to a measured 1440px -
      // pinning 1200 boxed the whole page at kit width). When the measured
      // rect is wider and covers the parent, trust the rect.
      const rectW = sampleAt(idx, 'desktop')?.rect?.w;
      const parentRectW = node.parent !== null && node.parent !== undefined ? sampleAt(node.parent, 'desktop')?.rect?.w : null;
      if (rectW > 4 && rectW > pxW + 4 && (parentRectW === null || parentRectW <= 4 || rectW >= parentRectW * 0.98)) pxW = Math.ceil(rectW * 100) / 100;
      // Plausibility floor: Framer exports carry width:1px on containers that
      // are hidden in the desktop variant (measured rect 0) - pinning that
      // collapses the whole subtree to 0 width at tablet/mobile (chocolate
      // run: it4ufk section, tablet headings present but 0px wide).
      // Exception: absolutely positioned slivers keep the pin (their content
      // paints out-of-flow in the source; without it they explode to auto
      // width x content height - 1fa8x03 measured 361x54511px in target).
      if (pxW < 8 && actOf(idx,'desktop')['position'] !== 'absolute') report.fallbacks.push(`container tree ${idx}: authored width "${w}" below 8px plausibility floor - ignored (hidden-variant artifact)`);
      else el.settings.width = pxW >= (repWidth.desktop || Infinity) - 1 ? {unit: '%', size: 100} : {unit:'px', size: pxW};
    }
    // Runde 30: per-breakpoint widths from measured rects - Framer changes
    // box widths at tablet/mobile (Servora FAQ intro 420px desktop / 756px
    // tablet; blog/project cards 350px / 241px). Desktop-only emission kept
    // tablet at desktop widths (+28..46px segments). Authored CSS widths
    // do not carry the responsive change (flex-basis driven), rects do.
    if (el.settings.width?.unit === 'px') {
      let inheritedPx = el.settings.width.size;
      for (const g of ['tablet','mobile']) {
        if (repWidth[g] < 0) continue;
        const r = sampleAt(idx, g)?.rect;
        if (!r || !(r.w >= 8)) continue;
        const pw = Math.ceil(r.w * 100) / 100;
        if (Math.abs(pw - inheritedPx) > 2) {
          el.settings[`width_${g}`] = {unit:'px', size: pw};
          inheritedPx = pw; report.variantsEmitted++;
        }
      }
    }
  }
  // Flex-row children without authored width (overtake header run): Framer
  // sizes row items by layout (actual rect), not CSS width - Elementor
  // shrink-wraps them (nav widget collapsed to 168px, items wrapped
  // vertical; logo clipped). Pin the measured rect width per breakpoint
  // when the parent is a flex row and no width was emitted above.
  if (!el.settings.width) {
    const pIdx = node.parent;
    const pNode = pIdx !== null && pIdx !== undefined ? tree[pIdx] : null;
    if (pNode) {
      const pAct = actOf(pIdx, 'desktop');
      const pDir = pAct['flex-direction'] || '';
      if ((pAct['display'] === 'flex' || pAct['display'] === 'inline-flex') && (pDir === 'row' || pDir === 'row-reverse')) {
        const rowRect = (g) => { const s = sampleAt(idx, g); return s?.svgRect && s.svgRect.w > 0 ? s.svgRect : s?.rect; };
        // Dot/marker exception (overtake sec8 meta row): tiny square items
        // (4x4 separator dots) miss the 40px floor, grow across the row and
        // push siblings into wraps - pin them like any other measured item.
        const isDot = (r) => r && r.w >= 2 && r.h >= 2 && r.w <= 24 && Math.abs(r.w - r.h) <= 4;
        const pinnable = (r) => r && (r.w >= 40 || isDot(r));
        const r0 = rowRect('desktop');
        if (pinnable(r0)) {
          // Ceil, not round: a pin 0.5px below the rendered text width wraps
          // nowrap source texts (overtake "Paid media," chip at mobile).
          el.settings.width = {unit:'px', size: pinPx(r0.w)};
          for (const g of ['tablet','mobile']) {
            const r = rowRect(g);
            if (pinnable(r) && Math.round(r.w) !== Math.round(r0.w)) el.settings[`width_${g}`] = {unit:'px', size: pinPx(r.w)};
          }
          report.fallbacks.push(`container tree ${idx}: flex-row child width pinned from measured rect (${Math.round(r0.w)}px desktop) - no authored width`);
        } else if (!r0 || !(r0.w > 0)) {
          // Visible only at smaller breakpoints (variant copy): pin from the
          // first measured group instead of dropping the item's width.
          // Mirror a tablet pin to mobile explicitly - width controls do not
          // inherit tablet->mobile in the emitted CSS (measured: 4px dot
          // stayed 252px wide at 390px with tablet-only pin).
          // Runde 44 (Chocolate regression): the fallback must pin the NODE
          // box, not rowRect's svgRect - a variant-copy card whose first
          // captured svg is a 24px icon got width_tablet/mobile=24 and the
          // whole card collapsed (solutions cards 354px -> 24px). Box rects
          // per breakpoint; svgRect only as last resort for svg-leaf boxes.
          for (const g of ['tablet','mobile']) {
            const s = sampleAt(idx, g);
            const r = s?.rect && s.rect.w > 0 ? s.rect : (s?.svgRect && s.svgRect.w >= 40 ? s.svgRect : null);
            if (r && r.w >= 40) {
              el.settings[`width_${g}`] = {unit:'px', size: pinPx(r.w)};
              el.settings._flex_size = 'custom'; el.settings._flex_grow = 0; el.settings._flex_shrink = 0;
              report.fallbacks.push(`container tree ${idx}: flex-row child width pinned from measured rect (${Math.round(r.w)}px ${g}, no desktop rect) - no authored width`);
            }
          }
        }
      }
    }
  }
  bgSettings(idx, el.settings, '', true);
  // Runde 30: containers invisible at EVERY breakpoint sample (Framer menu
  // panels / template overlays measured 0x0 everywhere) must stay hidden in
  // Elementor too - without responsive hiding they render expanded at
  // tablet (Servora menu panels +481px hero segment at 820px; empty
  // overlay container gained a 20px box from the empty-element CSS rule).
  {
    // Subtree-wide invisibility (map built before the run loop): wrappers
    // whose descendants render at some breakpoint are protected, only
    // genuinely invisible subtrees (panels/overlays) qualify here.
    // Fully-clipped subtrees qualify too (Servora drawers, gen-r42): the
    // mobile-menu Drawer has a real rect (449px at 820px) but sits entirely
    // below its overflow:clip Phone wrapper (68px), so the source never
    // paints it - yet without hiding it rendered expanded in flow and made
    // the whole page +449px taller at tablet/mobile (the exact +481px hero
    // segment Runde 30 chased with the all-samples rule, which misses this
    // because the drawer IS measured visible). A node qualifies when it has
    // a visible rect at some breakpoint and at EVERY such breakpoint an
    // ancestor with a real box and overflow hidden/clip on that axis clips
    // it completely (outside on either side). Partially clipped (peeking)
    // nodes stay visible - clipping by overflow ancestors is emitted
    // separately and faithfully.
    const fullyClipped = fullyClippedAtAllVisible(idx);
    if (!subtreeVisible[idx] || fullyClipped) {
      el.settings.hide_desktop = 'hidden-desktop';
      el.settings.hide_tablet = 'hidden-tablet';
      el.settings.hide_mobile = 'hidden-mobile';
      report.fallbacks.push(fullyClipped && subtreeVisible[idx]
        ? `container tree ${idx}: fully clipped by overflow ancestor at every visible breakpoint - hidden at all breakpoints (closed drawer/menu-panel pattern)`
        : `container tree ${idx}: invisible at all breakpoint samples - hidden at all breakpoints (menu panel/overlay pattern)`);
    }
  }
  bgLiftSettings(node, el.settings);
  { const rad = radiusSetting(idx); if (rad) el.settings.border_radius = rad; }
  // Runde 20 (Chocolate): containers only render a background when the
  // background type is "classic" - without it every section background was
  // transparent in the frontend (light text on white). Buttons use their own
  // background control and must NOT get this key. Gradient backgrounds set
  // their own type in bgSettings and must not be overwritten to classic.
  if (el.settings.background_background !== 'gradient' && (el.settings.background_color || el.settings.background_image || el.settings.__globals__?.background_color)) el.settings.background_background = 'classic';
  // Overflow from source computed style (live-schema verified 10.12.2026:
  // container `overflow` select '',hidden,auto + plugin wpghr_extra_overflow
  // '',clip). Without it, clipped ancestors (Framer sections with
  // overflow:clip) let absolutely positioned overflow content inflate the
  // document height (1fa8x03 sliver subtree measured 54k px in target).
  {
    // display:contents elements have no box to clip with - overflow there
    // is a no-op in the source and must not become a clip box in Elementor.
    const ovOf = g => actOf(idx,g)['display'] === 'contents' ? 'visible' : actOf(idx,g)['overflow'];
    const emitOv = (suffix, val) => {
      if (!val || val === 'visible') return;
      // Computed overflow can be two-valued ("clip visible" when
      // overflow-x/y differ); the Elementor select cannot express per-axis
      // values and the Novamira validator rejects the raw string (measured
      // on MN trees 201/226, 10.12.2026: apply wrote nothing). Single-value
      // behavior is unchanged; for differing axes the clipping token wins
      // (clip -> wpghr_extra_overflow, else first hidden/auto/scroll token).
      const toks = String(val).split(/\s+/).filter(Boolean);
      const pick = toks.includes('clip') ? 'clip' : (toks.find(t => t === 'hidden' || t === 'auto' || t === 'scroll') || toks[0]);
      if (!pick || pick === 'visible') return;
      if (pick === 'clip') el.settings[`wpghr_extra_overflow${suffix}`] = 'clip';
      else el.settings[`overflow${suffix}`] = pick === 'scroll' ? 'auto' : pick;
    };
    emitOv('', ovOf('desktop'));
    for (const g of ['tablet','mobile']) if (repWidth[g] >= 0 && ovOf(g) !== ovOf('desktop')) emitOv('_'+g, ovOf(g));
  }
  // Breakpoint visibility via native hide_<g> controls, emitted only when
  // source visibility differs per group. Measured on #1878 (10.12.2026): the
  // Novamira ability DOES preserve container hide_* keys in _elementor_data
  // and the frontend honors them per breakpoint (desktop/tablet/mobile
  // wrappers each showed only in their group). The earlier empty-page case
  // was the direct Document::save path, not the ability path. With dedupe
  // keeping one copy per visibility group, each kept copy must hide outside
  // its own group(s) or the copies stack visibly at every breakpoint.
  {
    const measured = ['desktop','tablet','mobile'].filter(g => repWidth[g] >= 0);
    // Framer ssr-variant wrappers measure display:contents (never "none")
    // with 0x0 rects at other breakpoints - visibility must come from
    // descendant rects, otherwise tablet/mobile copies render at desktop
    // (overtake header logo doubled). Non-variant nodes keep display logic.
    const isSsrVariant = (classesOf(node) || '').includes('ssr-variant');
    const subtreeHasRect = (g) => {
      let found = false;
      const rec = (i) => { const r = sampleAt(i, g)?.rect; if (r && r.w > 0 && r.h > 0) { found = true; return; } for (const c of tree[i]?.children || []) { rec(c); if (found) return; } };
      rec(idx);
      return found;
    };
    const vis = measured.filter(g => actOf(idx,g)['display'] !== 'none' && (!isSsrVariant || subtreeHasRect(g)));
    if (isSsrVariant && vis.length === 0) {
      // Never-visible variant copy (overtake header #78: rect 0 at every
      // sampled breakpoint but display:block - a duplicate for an unsampled
      // breakpoint range). Hide everywhere instead of rendering it as a
      // duplicate section at every breakpoint.
      for (const g of measured) el.settings[`hide_${g}`] = 'hidden-' + g;
      report.fallbacks.push(`container tree ${idx}: ssr-variant never visible at sampled breakpoints - hidden everywhere (duplicate variant artifact)`);
    } else if (vis.length > 0 && vis.length < measured.length) {
      for (const g of measured) if (!vis.includes(g)) el.settings[`hide_${g}`] = 'hidden-' + g;
    }
  }
  // Closed <details> (golfclub glass cards, 12.12.2026): the details box
  // measures h=0 at every sampled breakpoint while its <summary> renders -
  // the content subtree is collapsed in the source. Without this, the
  // content flows expanded into the container (+68px per card). Nav
  // dropdowns never reach this branch (nav-menu builder) and captured
  // accordions return earlier, so only plain closed details are affected.
  const detailsGroups = ['desktop', 'tablet', 'mobile'].filter(g => repWidth[g] >= 0);
  const summaryChildIdx = (node.children || []).find(c => tree[c]?.tag === 'summary');
  // Collapsed signature: no `open` attribute AND the details box is no
  // taller than its summary at every measured group (booking flyout,
  // mobile menu), or h=0 everywhere (glass cards). CSS-opened details
  // (box taller than summary) stay visible.
  const detailsClosed = tag === 'details'
    && summaryChildIdx !== undefined
    && !('open' in (node.attrs || {}))
    && detailsGroups.length > 0
    && detailsGroups.every(g => !(sampleAt(idx, g)?.rect?.h > 0) || (sampleAt(idx, g)?.rect?.h || 0) <= (sampleAt(summaryChildIdx, g)?.rect?.h || 0) + 2);
  // The summary's absolute offsets are authored against the nearest
  // positioned ancestor in the source (the card section, not the static
  // <details>). Elementor containers are position:relative by default, so
  // without this the summary anchored to the details box mid-card and
  // overlapped the status rows (golfclub "Hinweis", 12.12.2026).
  if (detailsClosed) addCustomCss(el.settings, 'selector{position:static;}');
  for (const c of node.children || []) {
    // Layer re-homed as this container's background (lib/lift-background-layers.mjs).
    if (tree[c]?._absorbed) continue;
    // Background-lifted subtree (see bgSettings): the wrapper and its img
    // became this container's background_image - do not also flow them in.
    if (el.settings.background_image && tree[c]?.attrs?.['data-framer-background-image-wrapper'] !== undefined) {
      report.fallbacks.push(`container tree ${idx}: background wrapper child ${c} dropped (image lifted to background_image)`);
      continue;
    }
    const child = buildNode(c, sectionIdx, depth+1);
    if (child && detailsClosed && tree[c]?.tag !== 'summary' && child.settings) {
      for (const g of ['desktop', 'tablet', 'mobile']) child.settings[`hide_${g}`] = 'hidden-' + g;
      report.fallbacks.push(`container tree ${idx}: closed <details> (h=0 at all sampled breakpoints) - content child ${c} hidden at all breakpoints`);
    }
    if (child) el.elements.push(child);
  }
  // Runde 35 (Chocolate reviews): Framer flex DOM order can differ from the
  // visual order (the Ramp card precedes the text block in DOM but renders
  // below it at mobile - emitting DOM order pushed the whole section down
  // by the card height). Replay the measured order for flex containers.
  // Wrap containers are exempt: a single-axis sort interleaves wrapped lines
  // (overtake hero chips idx113: x-sort yielded "knew What exactly if every
  // where..." and a third chip line) - their DOM order is the reading order.
  if (el.settings.container_type === 'flex' && el.elements.length > 1 && el.settings.flex_wrap !== 'wrap' && el.settings.flex_wrap !== 'wrap-reverse') {
    // Group: the SMALLEST breakpoint where this container itself is measured
    // (a tablet+mobile variant copy must replay its mobile column order -
    // sorting by the tablet row axis kept DOM order and misplaced whole
    // blocks; desktop-only copies still find their own group via rects).
    // Axis from that group's own flex-direction (row at tablet, column at
    // mobile for the same copy).
    const groupsAsc = ['mobile', 'tablet', 'desktop'].filter((g) => repWidth[g] >= 0)
      .sort((a, b) => repWidth[a] - repWidth[b]);
    for (const g of groupsAsc) {
      const selfRect = sampleAt(idx, g)?.rect;
      if (!selfRect || !(selfRect.w > 0) || !(selfRect.h > 0)) continue;
      // All-absolute children of a non-flex source container paint in DOM
      // order (stacking), not flow order - replaying measured positions
      // would restack them (mobile avatar stack: the center avatar must
      // stay front-most). Source flex containers keep the replay (their
      // flow order is load-bearing, e.g. the mobile CTA stack).
      const srcDisp = actOf(idx, g)['display'];
      // Block/grid source containers paint in-flow children in DOM order -
      // only real flex sources carry a visual order that can differ from
      // DOM. The computed flex-direction of a block container is the
      // initial "row", so an axis sort there orders children by x and
      // flips flow (golfclub footer: wordmark p at x=0 sorted before the
      // wrap at x=92, pushing the footer content down 280px - r73).
      if (!['flex', 'inline-flex'].includes(srcDisp)) continue;
      const allAbsChildren = el.elements.length > 0 && el.elements.every((c) => {
        const ti = c._treeIndex;
        if (ti === undefined) return false;
        const p = actOf(ti, g)['position'];
        return p === 'absolute' || p === 'fixed';
      });
      if (allAbsChildren) continue;
      const axis = String(actOf(idx, g)['flex-direction'] || el.settings.flex_direction || '').startsWith('column') ? 'y' : 'x';
      const keys = el.elements.map((c) => {
        const ti = c._treeIndex;
        const r = ti !== undefined ? sampleAt(ti, g)?.rect : null;
        return r && r.w > 0 && r.h > 0 ? r[axis] : null;
      });
      // Only replay when EVERY child is measured at this group: ssr-variant
      // wrappers measure 0x0 (display:contents) and would sort to the end,
      // dragging measured sections (security/faq direct children) to the
      // front of the page (measured r35: security -5181px).
      if (keys.some((k) => k === null)) continue;
      const decorated = el.elements.map((c, i) => ({c, i, k: keys[i]}));
      const sorted = [...decorated].sort((a, b) => (a.k - b.k) || (a.i - b.i));
      if (sorted.some((d, i) => d.i !== i)) el.elements = sorted.map((d) => d.c);
      break;
    }
  }
  // Dissolved rich <a> wrapper (see the a-branch guard above): restore the
  // whole-card link on the first heading and first image inside. Live schema
  // verified on HCM 10.12.2026: heading exposes only `link` (url control),
  // image exposes `link_to:'custom'` + `link`; both render an <a> around the
  // content (test page 2019, deleted after the probe).
  if (tag === 'a' && node.attrs?.href && node.attrs.href !== '#' && wrapsRichContent()) {
    const href = node.attrs.href;
    const urlSetting = {url: href, is_external: /^https?:/.test(href) ? 'yes' : '', nofollow: ''};
    let headingDone = false, imageDone = false;
    const relink = (e) => {
      if (!e) return;
      if (e.widgetType === 'heading' && !headingDone) { e.settings = e.settings || {}; e.settings.link = urlSetting; headingDone = true; }
      else if (e.widgetType === 'image' && !imageDone) { e.settings = e.settings || {}; e.settings.link_to = 'custom'; e.settings.link = urlSetting; imageDone = true; }
      for (const c of e.elements || []) relink(c);
    };
    for (const c of el.elements) relink(c);
    const targets = [headingDone ? 'heading' : null, imageDone ? 'image' : null].filter(Boolean).join('+');
    report.fallbacks.push(`a tree ${idx}: card link href="${href}" restored on ${targets || 'nothing (no heading/image inside)'}`);
  }
  report.mapped.push({idx, tag, to:'container', id: el.id});
  hoverSettings(el.settings, idx, 'container');
  return el;
}

// ---------- source layout preservation (absolute positioning) ----------
// Framer (and many HTML drafts) place content absolutely; a pure flex rebuild
// stacks those layers and squeezes text into narrow columns (chocolate run
// 10.12.2026: source 8.966px vs target 18.487px page height). Elementor has
// native positioning controls on every element (_offset_*; containers use
// `position`, widgets `_position`), so map them instead of dropping the layout.
const lengthOf = v => {
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^(-?[\d.]+)(px|%|vw|vh|em|rem)$/);
  return m ? {unit: m[2], size: parseFloat(m[1])} : null;
};
function applyPositioning(el, idx) {
  // Base group = first sampled group where the node is actually visible:
  // phone/tablet variant copies measure 0x0 (and often a different
  // position) at desktop - emitting the hidden sample's absolute/fixed
  // put the mobile header CTA pill on top of the logo (overtake).
  const baseGroup = ['desktop', 'tablet', 'mobile'].find((g) => { const r = sampleAt(idx, g)?.rect; return r && r.w > 0 && r.h > 0; }) || 'desktop';
  const act = actOf(idx, baseGroup);
  const settings = el.settings || (el.settings = {});
  const isContainer = el.elType === 'container';
  const pos = act['position'];
  if (pos === 'absolute' || pos === 'fixed') {
    settings[isContainer ? 'position' : '_position'] = pos;
    // Z-index from the source stacking context (overtake header: fixed,
    // z-index 9 - without it the later hero section paints over the mobile
    // header). Container key z_index (responsive, live-schema verified),
    // widget key _z_index (desktop only).
    const zNum = (g) => { const z = actOf(idx, g)['z-index']; const n = parseInt(z, 10); return (z !== undefined && String(z) !== 'auto' && !Number.isNaN(n) && n >= 0) ? n : null; };
    const z0 = zNum(baseGroup);
    if (z0 !== null) settings[isContainer ? 'z_index' : '_z_index'] = z0;
    if (isContainer) for (const g of ['tablet', 'mobile']) { if (g === baseGroup) continue; const zg = zNum(g); if (zg !== null && zg !== z0) settings[`z_index_${g}`] = zg; }
    // One anchor side per axis is all Elementor can express; prefer the side the
    // source actually sets (left/top before right/bottom). Percent/viewport
    // anchors stay relative (a fixed header centered with left:50% must not
    // freeze to the 1440 sample; paired with a residual translate(-50%) the
    // percentage keeps the centering at every desktop width). Pixel anchors use
    // the computed value, which resolves em/calc/var to a usable px.
    const RELATIVE = new Set(['%', 'vw', 'vh', 'vmin', 'vmax', 'em', 'rem']);
    const sideOf = (group, side) => {
      const authored = lengthOf(cssOf(idx, group)[side]);
      if (authored && RELATIVE.has(authored.unit)) return authored;
      return lengthOf(actOf(idx, group)[side]) || authored;
    };
    // Anchor-side selection: an authored side beats the computed used-value
    // of the opposite side. Chrome reports a large computed left for
    // right-anchored fixed elements; preferring it froze the sample x as
    // _offset_x and overflowed every other viewport width (golfclub fixed
    // button: computed left 1288px instead of authored right, 11.12.2026).
    // Computed values only fill in when the source authors neither side.
    // Presence, not parsability: authored max()/env()/calc() anchors
    // (golfclub fixed button right:max(14px,env(...))) are not simple
    // lengths - lengthOf returns null for them, but the SIDE is authored
    // and the computed value resolves it to a usable px.
    const authoredOf = (group, side) => {
      const v = cssOf(idx, group)[side];
      const t = typeof v === 'string' ? v.trim() : '';
      return t && t !== 'auto' ? t : null;
    };
    const pickSide = (group, sideA, sideB) => {
      if (authoredOf(group, sideA)) return sideOf(group, sideA);
      if (authoredOf(group, sideB)) return sideOf(group, sideB);
      return sideOf(group, sideA) || sideOf(group, sideB);
    };
    const left = authoredOf(baseGroup, 'left') || !authoredOf(baseGroup, 'right') ? pickSide(baseGroup, 'left', 'right') : null;
    const right = !left && authoredOf(baseGroup, 'right') ? pickSide(baseGroup, 'right', 'left') : null;
    const top = authoredOf(baseGroup, 'top') || !authoredOf(baseGroup, 'bottom') ? pickSide(baseGroup, 'top', 'bottom') : null;
    const bottom = !top && authoredOf(baseGroup, 'bottom') ? pickSide(baseGroup, 'bottom', 'top') : null;
    // End-anchored sources (Framer absolute panels authored with only
    // right/bottom, e.g. right:-72px) render at left/top 0 in Elementor:
    // end-only offsets produce `left:0px` in the generated CSS (live proof
    // post-2942 panel framer-1chrf1o). Convert an end anchor to the
    // equivalent start offset from the measured boxes when the end value
    // resolves to px; a percentage end anchor stays end-emitted.
    const endToStart = (group, endVal, axis) => {
      if (!endVal) return null;
      // End anchors may be authored in rem/em (summary right:0.7rem): the
      // computed value resolves them to px sample-independently enough for
      // the conversion (the derived start offset is box-relative anyway).
      let end = endVal.unit === 'px' ? parseFloat(endVal.size) : NaN;
      if (!Number.isFinite(end)) {
        const comp = lengthOf(actOf(idx, group)[axis === 'x' ? 'right' : 'bottom']);
        if (comp && comp.unit === 'px') end = parseFloat(comp.size);
      }
      if (!Number.isFinite(end)) return null;
      const r = sampleAt(idx, group)?.rect;
      if (!r || !(r.w > 0 && r.h > 0)) return null;
      let boxW, boxH;
      if (pos === 'fixed') { boxW = repWidth[group]; boxH = 0; }
      else {
        // Containing block = nearest positioned ancestor, not necessarily
        // the direct parent (summary inside static <details> anchors to
        // the card section - converting against the details box placed
        // it ~50px off, 12.12.2026).
        let pIdx = tree[idx]?.parent;
        let pr = null;
        for (let d = 0; Number.isInteger(pIdx) && pIdx >= 0 && d < 8; d++) {
          const pa = actOf(pIdx, group);
          const cand = sampleAt(pIdx, group)?.rect;
          if (cand && cand.w > 0 && cand.h > 0 && pa['position'] && pa['position'] !== 'static') { pr = cand; break; }
          pIdx = tree[pIdx]?.parent;
        }
        if (!pr) return null;
        boxW = pr.w; boxH = pr.h;
      }
      const v = axis === 'x' ? boxW - end - r.w : boxH - end - r.h;
      return {unit: 'px', size: Math.round(v * 100) / 100};
    };
    // Fixed elements keep their end anchors: converting right/bottom to a
    // start offset freezes the sample viewport width (golfclub fixed
    // button: _offset_x 1288px + document overflow at every other width,
    // _offset_y -62px from boxH=0, 12.12.2026). Elementor end offsets on
    // fixed elements track the viewport, matching the authored semantics.
    const derivedLeft = pos !== 'fixed' && !left && right ? endToStart(baseGroup, right, 'x') : null;
    const derivedTop = pos !== 'fixed' && !top && bottom ? endToStart(baseGroup, bottom, 'y') : null;
    if (left) settings._offset_x = left;
    else if (derivedLeft) settings._offset_x = derivedLeft;
    else if (right) settings._offset_x_end = right;
    if (top) settings._offset_y = top;
    else if (derivedTop) settings._offset_y = derivedTop;
    else if (bottom) settings._offset_y_end = bottom;
    // Per-breakpoint offset variants when the same anchor side carries a
    // different value at tablet/mobile (source media queries move absolute
    // elements: MN tree 141 .sequence-signature left 1008px desktop /
    // 479.188px tablet / 228px mobile - desktop-only emission overflowed
    // the viewport horizontally at <=1024px). Side switches and differing
    // `position` per breakpoint stay override territory (Elementor has no
    // responsive position control; variants are handled by dedupe/hide_*).
    for (const group of ['tablet', 'mobile']) {
      if (group === baseGroup || repWidth[group] < 0) continue;
      const gAct = actOf(idx, group);
      if (gAct['position'] !== pos) continue;
      const gLeft = sideOf(group, 'left'), gRight = sideOf(group, 'right');
      const gTop = sideOf(group, 'top'), gBottom = sideOf(group, 'bottom');
      if (derivedLeft) {
        const gDerived = endToStart(group, gRight, 'x');
        if (gDerived && JSON.stringify(gDerived) !== JSON.stringify(derivedLeft)) settings[`_offset_x_${group}`] = gDerived;
      } else if (left && gLeft && JSON.stringify(gLeft) !== JSON.stringify(left)) settings[`_offset_x_${group}`] = gLeft;
      else if (right && gRight && JSON.stringify(gRight) !== JSON.stringify(right)) settings[`_offset_x_end_${group}`] = gRight;
      if (derivedTop) {
        const gDerived = endToStart(group, gBottom, 'y');
        if (gDerived && JSON.stringify(gDerived) !== JSON.stringify(derivedTop)) settings[`_offset_y_${group}`] = gDerived;
      } else if (top && gTop && JSON.stringify(gTop) !== JSON.stringify(top)) settings[`_offset_y_${group}`] = gTop;
      else if (bottom && gBottom && JSON.stringify(gBottom) !== JSON.stringify(bottom)) settings[`_offset_y_end_${group}`] = gBottom;
    }
    // Authored pure-translate transforms (left:50% + translateX(-50%)
    // centering): Elementor offsets position the box edge, the translate
    // re-centers it viewport-independently. Emit the authored string
    // verbatim via custom_css (computed matrix values are sample px) -
    // but only when the sampled computed transform actually carries it.
    // Framer stamps the translate(-50%) template in authored CSS while
    // its runtime replaces it during entrance animation: at the sampled
    // state computed is `none` and the measured rect already is the final
    // box, so emitting the authored value double-shifts by half the own
    // size (Chocolate insight/potential cards: -137px/-151px, 12.12.2026).
    // Same identity guard as residual-css transformValue.
    const tf = String(cssOf(idx, baseGroup)['transform'] || '').trim();
    if (/^translate[XY]?\([^)]*\)(\s*translate[XY]?\([^)]*\))*$/.test(tf) && !isIdentityTransform(actOf(idx, baseGroup)['transform'])) addCustomCss(settings, `selector{transform:${tf};}`);
    // Absolute widgets without a width pin stretch to the containing
    // block in Elementor, which defeats end offsets (right-anchored
    // summary labels rendered flush left) and wraps nowrap titles.
    // Source absolute boxes are shrink-to-fit (max-content).
    if (!isContainer && !settings.width && !settings._element_custom_width) addCustomCss(settings, 'selector{width:max-content;}');
  }
  // Runde 35 (Chocolate payroll): Framer tab/carousel component copies that
  // are inactive at a breakpoint measure a 1px sliver (authored height:1px,
  // content clipped by the component) - emitted in flow they explode to
  // full card height (mobile payroll stacked all 6 cards instead of 1).
  // Hide the sliver at that breakpoint only; it stays visible elsewhere.
  {
    const hasTallDescendant = (g) => {
      let found = false;
      const walkD = (i2) => {
        if (found) return;
        const rr = sampleAt(i2, g)?.rect;
        if (rr && rr.w > 4 && rr.h > 8) { found = true; return; }
        for (const c of tree[i2]?.children || []) walkD(c);
      };
      for (const c of tree[idx]?.children || []) walkD(c);
      return found;
    };
    if ((tree[idx]?.children || []).length) {
      for (const g of ['desktop', 'tablet', 'mobile']) {
        if (repWidth[g] < 0) continue;
        const r = sampleAt(idx, g)?.rect;
        if (r && r.w > 4 && r.h > 0 && r.h <= 2 && hasTallDescendant(g)) settings[`hide_${g}`] = 'hidden-' + g;
      }
    }
    // Parent compensation: hidden slivers still contributed their 1px each
    // in the source flow - pin the parent's measured height at that
    // breakpoint so the box does not shrink by the sliver count.
    if (isContainer) {
      for (const g of ['desktop', 'tablet', 'mobile']) {
        if (repWidth[g] < 0) continue;
        const collapsedKid = (tree[idx]?.children || []).some((c) => {
          const r = sampleAt(c, g)?.rect;
          return r && r.w > 4 && r.h > 0 && r.h <= 2;
        });
        if (!collapsedKid) continue;
        const pr = sampleAt(idx, g)?.rect;
        if (pr && pr.h > 4) settings[g === 'desktop' ? 'min_height' : `min_height_${g}`] = {unit: 'px', size: Math.round(pr.h)};
      }
    }
  }
  // Runde 48 (Chocolate footer icon buttons 36x36): text-less <button>
  // chrome gets its fixed box from the component stylesheet (computed
  // height present, authored css height absent) - the container path
  // dropped it and the badge row collapsed 48px -> 28px at mobile. Pin
  // the measured rect height as min_height where the authored pipeline
  // emitted none for that breakpoint (min_height only grows the box).
  // Runde 59 (Chocolate icon tiles 57x56): the svg chrome re-wrap returns
  // a fresh container that never ran the authored-height pipeline, so
  // tiles with authored height:56px collapsed to the 24px icon height.
  // The same rescue applies to any container with an authored px height
  // and no emitted min_height for that breakpoint.
  const isTextlessButton = tree[idx]?.tag === 'button' && !(tree[idx]?.text || '').trim();
  const authoredHeightPx = (g) => {
    const hv = cssOf(idx, g)['height'];
    const pv = typeof hv === 'string' ? pxVal(hv.trim()) : null;
    return pv !== null && pv !== 0 ? pv : null;
  };
  if (isContainer && (isTextlessButton || ['desktop', 'tablet', 'mobile'].some((g) => repWidth[g] >= 0 && authoredHeightPx(g) !== null))) {
    let inheritedH = null;
    for (const g of ['desktop','tablet','mobile']) {
      if (repWidth[g] < 0) continue;
      if (!isTextlessButton && authoredHeightPx(g) === null) continue;
      const r = sampleAt(idx, g)?.rect;
      if (!r || !(r.h > 4) || !(r.w > 4)) continue;
      const key = g === 'desktop' ? 'min_height' : `min_height_${g}`;
      if (settings[key]) { inheritedH = settings[key].size ?? inheritedH; continue; }
      const v = Math.round(r.h);
      if (inheritedH !== null && v === inheritedH) continue;
      settings[key] = {unit:'px', size:v};
      inheritedH = v;
      if (g !== 'desktop') report.variantsEmitted++;
      report.heightApprox.push({treeIndex: idx, from: isTextlessButton ? 'button-chrome-rect' : 'authored-height-rect', group:g, emitted:key, value:settings[key]});
    }
  }
  if (isContainer) {
    // A wrapper whose children are all absolutely positioned has no in-flow
    // content, so its auto width collapses to ~1px and every descendant text
    // wraps into a one-character column (chocolate run: 810px for one sentence).
    // Pin the measured source box per breakpoint instead; skip hidden variants
    // (their rect is 0 - hide_* already handles them).
    // Width pin per breakpoint: a container that is narrower than its parent in
    // the source gets that width explicitly (a flex child with only out-of-flow
    // descendants otherwise collapses to ~1px and every text wraps per
    // character). Full-width nodes keep Elementor's natural stretch.
    const parentIdx = tree[idx].parent;
    const widthAt = (group) => {
      const rect = sampleAt(idx, group)?.rect;
      if (!rect || !(rect.w > 4)) return null;
      // Ceil-2dp like the other width pins: rounding down can flip a
      // single-line heading whose text exactly fills the box (golfclub
      // CTA overlay 785.06 -> 785 wrapped the h2 to two lines, r73).
      if (pos === 'absolute') return Math.ceil(rect.w * 100) / 100;
      const parentRect = parentIdx !== null && parentIdx !== undefined ? sampleAt(parentIdx, group)?.rect : null;
      // Runde 35: children WIDER than the parent (onboarding/ramp cards
      // 400/500px inside 354px wrappers, clipped by the page overflow) must
      // pin too - auto width shrank them to the wrapper content box and the
      // text re-wrapped taller (+83px). Only the stretch band keeps Elementor's
      // natural full width.
      if (parentRect && parentRect.w > 4 && rect.w <= parentRect.w + 2 && rect.w >= parentRect.w * 0.95) return null;
      return Math.ceil(rect.w * 100) / 100;
    };
    let inheritedPin = null;
    for (const group of ['desktop','tablet','mobile']) {
      const w = widthAt(group);
      if (w !== null) {
        settings[group === 'desktop' ? 'width' : `width_${group}`] = { unit: 'px', size: w };
        inheritedPin = w;
        continue;
      }
      // Runde 40 (tablet H1): a stretch-band skip at tablet/mobile inherits
      // the desktop px pin verbatim (800px at 820px viewport -> the heading
      // overflowed its measured 756px column and unwrapped to one line,
      // -53px). Re-pin from the measured rect when it deviates from the
      // inherited pin, even though the box merely stretches to its parent.
      if (inheritedPin !== null) {
        const r = sampleAt(idx, group)?.rect;
        if (r && r.w > 4 && Math.abs(r.w - inheritedPin) > 2) {
          const pw = Math.ceil(r.w * 100) / 100;
          settings[group === 'desktop' ? 'width' : `width_${group}`] = { unit: 'px', size: pw };
          inheritedPin = pw;
        }
      }
    }
    const kids = tree[idx].children || [];
    const allAbsKids = kids.length > 0 && kids.every(c => actOf(c, 'desktop')['position'] === 'absolute');
    // Only a wrapper made up entirely of out-of-flow children needs the source
    // height pinned; mixed wrappers grow with their in-flow content.
    // Empty absolute containers (gradient overlays, scrims) have no content
    // to size them at all - pin their measured height too, or they collapse
    // to 0px and the overlay never paints (Servora hero scrim: 1416x780
    // absolute div with only a gradient background).
    const emptyAbs = pos === 'absolute' && kids.length === 0;
    const baseRect = sampleAt(idx, baseGroup)?.rect;
    // Aspect-ratio boxes (overtake icon tiles: aspect-ratio 1/1, width
    // pinned, height from the ratio in source) collapse to content height
    // without an explicit pin - pin the measured height like empty absolutes.
    const hasAspect = String(actOf(idx, 'desktop')['aspect-ratio'] || 'auto').trim() !== 'auto';
    if ((allAbsKids || emptyAbs || hasAspect) && baseRect && baseRect.h > 4 && !settings.min_height) {
      settings.min_height = { unit: 'px', size: Math.round(baseRect.h) };
    }
    // Authored min-height floors under aspect-ratio (golfclub
    // .hole-photo: aspect-ratio 1.85 + min-height 220px): the ratio sizes
    // the source box (752px wide -> 406px tall), but the authored pipeline
    // emitted the 220px floor and the generated container then clips its
    // img at 220px (measured live). Raise a px floor below the measured
    // rect to the rect height - the floor remains a floor, the box
    // follows the ratio through its content at other widths.
    if (hasAspect && baseRect && baseRect.h > 4 && settings.min_height && settings.min_height.unit === 'px' && typeof settings.min_height.size === 'number' && settings.min_height.size < baseRect.h - 0.5) {
      settings.min_height = {unit: 'px', size: Math.round(baseRect.h)};
      report.heightApprox.push({treeIndex: idx, from: 'aspect-ratio-rect', group: 'desktop', emitted: 'min_height', value: settings.min_height});
    }
    if ((emptyAbs || hasAspect || allAbsKids) && baseRect && baseRect.h > 4) {
      // allAbsKids included (r72, golfclub sky): the desktop rect pin above
      // cascaded into tablet/mobile (852px sky at 820/390 viewports) and
      // poisoned %-offsets of absolute descendants (hero title top:18.9%
      // resolved against the leaked 852px box instead of the measured
      // 515/456px). Per-group rect variants follow measured heights - but
      // NEVER clobber an authored variant from the height pipeline
      // (chocolate idx294: authored tablet 100vh became px1000 here).
      for (const group of ['tablet','mobile']) {
        if (settings[`min_height_${group}`]) continue;
        const r = sampleAt(idx, group)?.rect;
        if (r && r.h > 4 && Math.abs(r.h - baseRect.h) > 0.5) settings[`min_height_${group}`] = { unit: 'px', size: Math.round(r.h) };
      }
    }
  }
}
function addCustomCss(settings, css) {
  const cur = typeof settings.custom_css === 'string' ? settings.custom_css.trim() : '';
  // Rules are joined with a space, declarations inside an open rule with
  // ';'. Joining two complete rules with ';' (selector{...}; selector{...})
  // is invalid top-level CSS - browsers drop the following rule (measured
  // live: the CTA arrow-span rule never reached the cascade while the
  // file contained it, 12.12.2026).
  settings.custom_css = (cur ? cur.replace(/;\s*$/, '') + (cur.endsWith('}') ? ' ' : '; ') : '') + css;
}
// Inline descendants whose font-size/line-height/display diverges from the widget root
// at a breakpoint (golfclub hero h1: .club-name 79.722px/block at tablet,
// 51.948px/block at mobile vs h1 fluid 221/144px). Heading/text widgets
// size the whole text block from the root sample, so divergent inline
// declarations travel as media-scoped widget CSS on a structural path
// selector (editor HTML strips classes; nth-of-type path tracks the
// preserved span nesting). prefix: root tag for headings ('h1'), '' for
// text-editor leaves (editor HTML children sit directly in the widget).
function inlineDivergenceRules(idx, prefix) {
  const rules = [];
  const INLINE_TAGS = ['span', 'a', 'em', 'strong', 'b', 'i', 'u', 'small', 'sup', 'sub', 'code'];
  const rootFsOf = (g) => parseFloat(actOf(idx, g)['font-size']) || NaN;
  const pathOf = (targetIdx) => {
    const segs = [];
    let cur = targetIdx;
    while (cur !== idx && Number.isInteger(tree[cur]?.parent)) {
      const par = tree[cur].parent;
      const sibs = (tree[par]?.children || []).filter((c) => tree[c]?.tag === tree[cur]?.tag);
      segs.unshift(`${tree[cur].tag}:nth-of-type(${sibs.indexOf(cur) + 1})`);
      cur = par;
    }
    if (cur !== idx) return null;
    return `${prefix ? prefix + ' ' : ''}${segs.map((s) => `> ${s}`).join(' ')}`;
  };
  const walk = (i2, depth) => {
    if (depth > 4) return;
    for (const c of tree[i2]?.children || []) {
      if (INLINE_TAGS.includes(tree[c]?.tag)) {
        const declFor = (g) => {
          const parts = [];
          const f = parseFloat(actOf(c, g)['font-size']) || NaN;
          const rf = rootFsOf(g);
          if (Number.isFinite(f) && Number.isFinite(rf) && Math.abs(f - rf) > 0.5) parts.push(`font-size:${actOf(c, g)['font-size']};`);
          // Line-height divergence (r72, golfclub hero .club-name: lh .71em
          // of its own 79.7/51.9px vs root lh .79em of 221/144px): without
          // it the span's line box uses the root lh and the title grows by
          // the difference (+118px tablet / +77px mobile measured live).
          // Gated on the SAME group's font-size divergence (r72 bisect):
          // ungated lh rules tightened every desktop text block whose span
          // lh differed from the root (golfclub -142px total - previously
          // compensating other section shortfalls). The .club-name case
          // always pairs fs+lh divergence, so the gate keeps the fix.
          const fsDiverges = Number.isFinite(f) && Number.isFinite(rf) && Math.abs(f - rf) > 0.5;
          const lh = parseFloat(actOf(c, g)['line-height']) || NaN;
          const rlh = parseFloat(actOf(idx, g)['line-height']) || NaN;
          if (fsDiverges && Number.isFinite(lh) && Number.isFinite(rlh) && Math.abs(lh - rlh) > 0.5) parts.push(`line-height:${actOf(c, g)['line-height']};`);
          const disp = actOf(c, g)['display'] || '';
          const dispD = actOf(c, 'desktop')['display'] || '';
          if (g !== 'desktop' && disp && disp !== dispD) parts.push(`display:${disp};`);
          return parts.join('');
        };
        const path = pathOf(c);
        if (path) {
          const dD = declFor('desktop'), dT = declFor('tablet'), dM = declFor('mobile');
          if (dD) rules.push(`selector ${path}{${dD}}`);
          if (dT && dT !== dD) rules.push(`@media (max-width: ${tabletMax}px){selector ${path}{${dT}}}`);
          if (dM && dM !== dD && dM !== dT) rules.push(`@media (max-width: ${mobileMax}px){selector ${path}{${dM}}}`);
        }
      }
      walk(c, depth + 1);
    }
  };
  walk(idx, 0);
  return rules;
}
// Grid item placement for every element kind (overtake tile3 11.12.2026,
// generalized Runde 43): authored grid-column/row on grid items ("span 2"
// desktop / "span 1" smaller, Framer SSR per-group) was dropped - the item
// took one grid cell and its pinned children shrank. Emit Elementor
// placement keys: span N -> numeric span, "a / b" -> "custom" + *_custom
// text; variants only where they differ from the inherited placement.
// Runde 43 fixes vs the container-only predecessor: (a) parent counts as
// grid when it is display:grid at ANY sampled group (was desktop-only),
// (b) "span 6 / span 6" computed form parses as span 6 (was passthrough
// custom text), (c) applied in buildNode for widgets too - headings inside
// grid sections (MN payment insider-heading) collapsed to one track.
function gridPlacementSettings(idx) {
  const out = {};
  const parentIdx = tree[idx]?.parent;
  if (parentIdx === null || parentIdx === undefined || !tree[parentIdx]) return out;
  const parentGridAt = (g) => {
    if (repWidth[g] < 0) return false;
    const d = String(actOf(parentIdx, g)['display'] || '').trim();
    return d === 'grid' || d === 'inline-grid';
  };
  if (!['desktop', 'tablet', 'mobile'].some(parentGridAt)) return out;
  const parsePlacement = (v) => {
    if (typeof v !== 'string' || !v.trim() || v.trim() === 'auto') return null;
    const t = v.trim().replace(/\s+/g, ' ');
    const spanM = t.match(/^span\s+(\d+)(?:\s*\/\s*(?:span\s+\d+|auto))?$/);
    if (spanM) return {span: parseInt(spanM[1], 10)};
    if (t.includes('/')) return {custom: t.replace(/\s*\/\s*/g, ' / ')};
    if (/^\d+$/.test(t)) return {custom: `${t} / ${parseInt(t, 10) + 1}`};
    return null;
  };
  // Runde 43b (MN footer-logo, measured): span-only placement left the
  // auto-flow to guess the line - the 820x0-capture logo landed in
  // row 2 beside footer-content instead of row 3 below it, so its
  // 810px never entered the flow below the H4 (segment drift -819).
  // When the parent's computed template is clean (track sum + gaps
  // matches the parent rect) and the item rect falls into track n>1,
  // emit the explicit start "n / n+span" - start 1 stays implicit
  // (auto-flow default), degenerate/unclean templates stay untouched.
  const trackStartAt = (g, axis) => {
    if (repWidth[g] < 0 || !parentGridAt(g)) return null;
    const pr = sampleAt(parentIdx, g)?.rect;
    const r = sampleAt(idx, g)?.rect;
    if (!pr || !r || !(pr.w > 0) || !(pr.h > 0) || !(r.w > 0 || r.h > 0)) return null;
    const isRow = axis === 'grid-row';
    const tpl = String(actOf(parentIdx, g)[isRow ? 'grid-template-rows' : 'grid-template-columns'] || '');
    const tracks = tpl.trim().split(/\s+/).filter(Boolean).map((t) => (/^[\d.]+px$/.test(t) ? parseFloat(t) : NaN));
    if (!tracks.length || tracks.some((t) => !Number.isFinite(t))) return null;
    const gap = parseFloat(actOf(parentIdx, g)[isRow ? 'row-gap' : 'column-gap']) || 0;
    const size = isRow ? pr.h : pr.w;
    const total = tracks.reduce((a, b) => a + b, 0) + gap * (tracks.length - 1);
    if (Math.abs(total - size) > Math.max(4, 0.02 * size)) return null;
    const pos = (isRow ? r.y : r.x) - (isRow ? pr.y : pr.x);
    let cur = 0, best = null, bestDist = Infinity;
    for (let i = 0; i < tracks.length; i++) {
      const dist = pos < cur ? cur - pos : pos > cur + tracks[i] ? pos - (cur + tracks[i]) : 0;
      if (dist < bestDist) { bestDist = dist; best = i + 1; }
      cur += tracks[i] + gap;
    }
    return bestDist <= Math.max(2, gap) ? best : null;
  };
  for (const axis of ['grid-column', 'grid-row']) {
    const key = axis === 'grid-column' ? 'grid_column' : 'grid_row';
    let inherited = null;
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0 || !parentGridAt(g)) continue;
      const authored = cssOf(idx, g)[axis];
      let p = parsePlacement(typeof authored === 'string' && authored.trim() && authored.trim() !== 'auto' ? authored : actOf(idx, g)[axis]);
      if (!p) continue;
      if (p.span !== undefined) {
        const st = trackStartAt(g, axis);
        if (st !== null && st > 1) p = {custom: `${st} / ${st + p.span}`};
      }
      if (inherited !== null && JSON.stringify(p) === JSON.stringify(inherited)) continue;
      const suf = g === 'desktop' ? '' : `_${g}`;
      if (p.span !== undefined) { out[key + suf] = p.span; delete out[`${key}_custom${suf}`]; }
      else { out[key + suf] = 'custom'; out[`${key}_custom${suf}`] = p.custom; }
      if (g !== 'desktop') report.variantsEmitted++;
      inherited = p;
    }
  }
  return out;
}

function buildNode(idx, sectionIdx, depth) {
  const el = buildNodeCore(idx, sectionIdx, depth);
  // Central hide-all guard: several early-return branches (SVG chrome
  // re-wrap, media-list, icon-list, nav) never reach the container branch's
  // subtree-invisibility block. A node with no visible box at any sampled
  // breakpoint must not render there either (golfclub ticker: hidden
  // ticker-control + the hidden duplicate logo ul rendered a 300x150 glyph
  // row and a second 628px logo row, 11.12.2026). subtreeVisible is built
  // before the run loop, so reading it here is safe.
  if (el && el.elType === 'container' && !subtreeVisible[idx] && !el.settings.hide_desktop) {
    for (const g of ['desktop', 'tablet', 'mobile']) el.settings[`hide_${g}`] = 'hidden-' + g;
    report.fallbacks.push(`container tree ${idx}: invisible at all breakpoint samples (early-return branch) - hidden at all breakpoints`);
  }
  // Fully-clipped guard for every return path (gen-r44): widgets and
  // early-return wrappers never reach the container branch's clipped rule.
  // Normal containers already carry hide_desktop there and are skipped.
  if (el && el.settings && !el.settings.hide_desktop && fullyClippedAtAllVisible(idx)) {
    for (const g of ['desktop', 'tablet', 'mobile']) el.settings[`hide_${g}`] = 'hidden-' + g;
    report.fallbacks.push(`${el.elType} tree ${idx}: fully clipped by overflow ancestor at every visible breakpoint (central guard) - hidden at all breakpoints (closed drawer/menu-panel pattern)`);
  }
  if (el && el.settings) {
    // Per-breakpoint visibility for early-return branches (text-leaf
    // widgets, buttons, nav): the container branch emits hide_<g> from
    // per-group display, widget branches never did - the golfclub brand
    // .short span (display:none at desktop, visible at mobile) rendered
    // at every width and overlapped the full brand text (12.12.2026).
    const measuredG = ['desktop', 'tablet', 'mobile'].filter(g => repWidth[g] >= 0);
    if (measuredG.length) {
      const isSsrVar = (classesOf(tree[idx]) || '').includes('ssr-variant');
      const visAt = (g) => {
        if (isSsrVar) { const r = sampleAt(idx, g)?.rect; return !!(r && r.w > 0 && r.h > 0); }
        return actOf(idx, g)['display'] !== 'none';
      };
      const visG = measuredG.filter(visAt);
      if (visG.length && visG.length < measuredG.length) {
        for (const g of measuredG) if (!visG.includes(g)) el.settings[`hide_${g}`] = 'hidden-' + g;
      }
    }
    // white-space: nowrap on the source node (hero titles authored with
    // nowrap spans): without it the absolutely positioned heading wraps
    // at the shrink-to-fit width (golfclub H1 set on two lines).
    if (el.elType === 'widget' && ['desktop', 'tablet', 'mobile'].some(g => repWidth[g] >= 0 && actOf(idx, g)['display'] !== 'none' && actOf(idx, g)['white-space'] === 'nowrap')) {
      addCustomCss(el.settings, 'selector{white-space:nowrap;}');
    }
  }
  if (el) applyPositioning(el, idx);
  // Borders after positioning so min-height pins (height pipeline + rescue)
  // already exist for the compensation order pad -> min-height -> margin.
  if (el) applyBorders(el, idx);
  // Margin-collapse compensation (golfclub partner->CTA r73): in the
  // source, block-flow sibling margins collapse (gap = max(prevMB,
  // nextMT)); the generated flex-column container never collapses, so
  // both margins stack (86.4 + 24 = 110.4px gap vs 86.4px source).
  // For block-source containers rendered as flex columns, reduce the
  // next sibling's margin-top by the collapsed amount per group.
  // PX settings only - fluid/custom margin units are left untouched.
  if (el && el.elType === 'container' && el.settings.container_type === 'flex' && el.settings.flex_direction === 'column' && Array.isArray(el.elements) && el.elements.length > 1) {
    const reductions = new Map();
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      if (!['block', 'flow-root'].includes(actOf(idx, g)['display'])) continue;
      let prevEl = null, prevIdx = null;
      for (const child of el.elements) {
        const cIdx = child._treeIndex;
        if (!Number.isInteger(cIdx)) { prevEl = null; prevIdx = null; continue; }
        const cAct = actOf(cIdx, g);
        // Out-of-flow/hidden children are transparent to collapsing.
        if (cAct['display'] === 'none' || cAct['position'] === 'absolute' || cAct['position'] === 'fixed') continue;
        if (prevEl) {
          const prevMB = pxVal(actOf(prevIdx, g)['margin-bottom']) ?? 0;
          const nextMT = pxVal(cAct['margin-top']) ?? 0;
          if (prevMB > 0 && nextMT > 0) {
            if (!reductions.has(child)) reductions.set(child, {});
            reductions.get(child)[g] = Math.min(prevMB, nextMT);
          }
        }
        prevEl = child; prevIdx = cIdx;
      }
    }
    let adjustedPairs = 0;
    for (const [child, red] of reductions) {
      const keyOf = (g2) => child.elType === 'container' ? (g2 === 'desktop' ? 'margin' : `margin_${g2}`) : (g2 === 'desktop' ? '_margin' : `_margin_${g2}`);
      const effOrig = (g2) => child.settings[keyOf(g2)] || (g2 === 'tablet' ? effOrig('desktop') : g2 === 'mobile' ? effOrig('tablet') : null);
      const objs = {desktop: effOrig('desktop'), tablet: effOrig('tablet'), mobile: effOrig('mobile')};
      // PX-number tops adjust arithmetically; fluid/custom tops (golfclub
      // CTA margin-top is a fluid preset var) freeze to the group's
      // computed px minus the reduction, written per group key.
      const usable = ['desktop', 'tablet', 'mobile'].every(g2 => !objs[g2] || (objs[g2].unit === 'px' && typeof objs[g2].top === 'number') || pxVal(actOf(child._treeIndex, g2)['margin-top']) !== null);
      if (!usable) continue;
      for (const g2 of ['desktop', 'tablet', 'mobile']) {
        if (!objs[g2]) continue;
        const redG = red[g2] || 0;
        let desiredTop;
        if (objs[g2].unit === 'px' && typeof objs[g2].top === 'number') desiredTop = Math.max(0, Math.round((objs[g2].top - redG) * 100) / 100);
        else {
          const actTop = pxVal(actOf(child._treeIndex, g2)['margin-top']);
          if (actTop === null) continue;
          desiredTop = `${Math.max(0, Math.round((actTop - redG) * 100) / 100)}px`;
        }
        const next = {...objs[g2], top: desiredTop};
        next.isLinked = String(next.top) === String(next.right) && String(next.right) === String(next.bottom) && String(next.bottom) === String(next.left);
        child.settings[keyOf(g2)] = next;
      }
      adjustedPairs++;
    }
    if (adjustedPairs) report.fallbacks.push(`margin-collapse tree ${idx}: compensated ${adjustedPairs} sibling margin pair(s) that collapse in block flow but stack in the flex-column target`);
  }
  // Grid placement (central, all kinds) - before overrides so manual
  // project.json placement fixes still win per key. Container items take
  // the native keys; WIDGETS cannot (schema snapshot: heading/button/image
  // have no grid_column control - 156 unknown-control errors, Runde 43),
  // so their placement rides as custom_css on the widget wrapper element.
  if (el && el.settings) {
    const place = gridPlacementSettings(idx);
    if (el.elType !== 'widget') Object.assign(el.settings, place);
    else if (place.grid_column !== undefined || place.grid_column_tablet !== undefined || place.grid_column_mobile !== undefined || place.grid_row !== undefined || place.grid_row_tablet !== undefined || place.grid_row_mobile !== undefined) {
      // Elementor custom-placement key form is grid_row_custom_tablet
      // (custom BEFORE the breakpoint suffix) - reading
      // grid_row_tablet_custom here silently dropped every responsive
      // custom placement on widgets (latent until the explicit
      // track-start emission above, measured on MN footer-logo).
      const valOf = (s, key, suf) => (typeof s[key + suf] === 'number' ? `span ${s[key + suf]}` : (s[`${key}_custom${suf}`] || ''));
      const ruleFor = (s, suf) => {
        const parts = [];
        const gc = valOf(s, 'grid_column', suf), gr = valOf(s, 'grid_row', suf);
        if (s['grid_column' + suf] !== undefined && gc) parts.push(`grid-column:${gc};`);
        if (s['grid_row' + suf] !== undefined && gr) parts.push(`grid-row:${gr};`);
        return parts.join('');
      };
      const rules = [];
      const base = ruleFor(place, '');
      if (base) rules.push(`selector{${base}}`);
      const tab = ruleFor(place, '_tablet');
      if (tab) rules.push(`@media(max-width:1024px){selector{${tab}}}`);
      const mob = ruleFor(place, '_mobile');
      if (mob) rules.push(`@media(max-width:767px){selector{${mob}}}`);
      if (rules.length) addCustomCss(el.settings, rules.join('\n'));
    }
  }
  // Agent-assisted per-node overrides (project.json "overrides": {"<treeIndex>":
  // {settings:{...}, widgetType?, elType?}}): measured section fixes from the
  // agent-assisted build mode land reproducibly in the generator output
  // instead of one-off DB patches. Shallow settings merge (override wins per
  // key); applied at the single buildNode choke point for every return path.
  // Stable hash keys ("#<hash10>", lib/override-key.mjs) survive
  // re-captures that renumber tree indices; index keys keep legacy
  // precedence. Ambiguous hashes (identical signatures) apply to
  // every match and are recorded per hit.
  let ov = project.overrides?.[String(idx)];
  let ovKey = ov ? String(idx) : null;
  if (!ov && project.overrides) {
    if (!buildNodeCore._ovIndex) {
      buildNodeCore._ovIndex = buildOverrideIndex(tree);
      for (const stale of unmatchedOverrideKeys(project.overrides, tree, buildNodeCore._ovIndex)) {
        report.fallbacks.push(`override key "${stale}" matches no node in this inventory (stale after re-capture?) - ignored`);
      }
    }
    const h = overrideHash(tree, idx);
    ov = project.overrides['#' + h] || project.overrides[h] || null;
    if (ov) ovKey = '#' + h;
  }
  if (el && ov) {
    if (ov.settings && typeof ov.settings === 'object') el.settings = {...el.settings, ...ov.settings};
    if (ov.widgetType) el.widgetType = ov.widgetType;
    if (ov.elType) el.elType = ov.elType;
    report.overridesApplied.push({treeIndex: idx, key: ovKey, keys: ov.settings ? Object.keys(ov.settings) : []});
  }
  // Elementor grid-placement invariant (measured MN footer-content):
  // the *_custom start/end string is honored only while the base
  // control holds the literal 'custom'. Stale project overrides kept a
  // numeric grid_row (a SPAN) next to a grid_row_custom start - the
  // frontend then renders the span and ignores the start entirely
  // (footer-content span 2 across rows 2-3, squeezing the logo row).
  // Force the base key to 'custom' wherever a custom string exists.
  if (el && el.settings && el.elType !== 'widget') {
    for (const ax of ['grid_row', 'grid_column']) {
      for (const suf of ['', '_tablet', '_mobile']) {
        const ck = `${ax}_custom${suf}`;
        if (el.settings[ck] !== undefined && el.settings[ax + suf] !== 'custom') {
          el.settings[ax + suf] = 'custom';
          report.fallbacks.push(`${el.elType} tree ${idx}: ${ax + suf} forced to 'custom' (${ck} present; a numeric span would silently override the start)`);
        }
      }
    }
    // Mobile inherits the tablet placement in Elementor - a stale
    // numeric grid_row_mobile next to a custom tablet pair means
    // "span" on phones while the author meant the tablet start.
    for (const ax of ['grid_row', 'grid_column']) {
      if (el.settings[ax + '_tablet'] === 'custom' && el.settings[ax + '_custom_tablet'] !== undefined && typeof el.settings[ax + '_mobile'] === 'number') {
        el.settings[ax + '_mobile'] = 'custom';
        el.settings[ax + '_custom_mobile'] = el.settings[ax + '_custom_tablet'];
        report.fallbacks.push(`${el.elType} tree ${idx}: ${ax}_mobile forced to 'custom' (inherits the tablet start ${el.settings[ax + '_custom_tablet']}; numeric span was an override leftover)`);
      }
    }
  }
  // Authored max-width caps (golfclub cards: p max-width:34ch) were dropped:
  // the text widget then takes the full column width and wraps one line
  // early, shrinking every card by a line-height (measured -23.6px per
  // card, r73). Emit the authored cap as widget CSS where it actually
  // bites (measured rect narrower than the parent content box).
  if (el && el.settings) {
    const parentIdx = tree[idx]?.parent;
    const mwOf = (g) => {
      const a = cssOf(idx, g)['max-width'];
      if (typeof a !== 'string') return null;
      const v = a.trim();
      if (!v || v === 'none' || v === 'auto' || v === '100%') return null;
      if (!/^-?[\d.]+(px|ch|em|rem|vw|vh|svh|%)$/.test(v) && !/^(calc|min|max|clamp)\(/.test(v)) return null;
      if ((actOf(idx, g)['max-width'] || 'none') === 'none') return null;
      const r = sampleAt(idx, g)?.rect;
      if (!r || !(r.w > 0)) return null;
      const pr = parentIdx !== null && parentIdx !== undefined ? sampleAt(parentIdx, g)?.rect : null;
      if (!pr || !(pr.w > 0)) return null;
      const padL = parseFloat(actOf(parentIdx, g)['padding-left']) || 0;
      const padR = parseFloat(actOf(parentIdx, g)['padding-right']) || 0;
      if (r.w >= pr.w - padL - padR - 1) return null;
      return v;
    };
    const mwD = repWidth.desktop >= 0 ? mwOf('desktop') : null;
    const mwT = repWidth.tablet >= 0 ? mwOf('tablet') : null;
    const mwM = repWidth.mobile >= 0 ? mwOf('mobile') : null;
    const wPin = el.settings.width;
    const skipForPin = (v) => !!(wPin && wPin.unit === 'px' && typeof wPin.size === 'number' && /^-?[\d.]+px$/.test(v || '') && wPin.size <= parseFloat(v) + 0.5);
    // !important: Elementor frontend CSS caps widgets with
    // .elementor.elementor .e-con > .elementor-widget{max-width:100%}
    // (specificity 0,4,0 beats the custom-CSS selector's 0,3,0 - r73).
    if (mwD && !skipForPin(mwD)) addCustomCss(el.settings, `selector{max-width:${mwD} !important;}`);
    if (mwT && mwT !== mwD && !skipForPin(mwT)) addCustomCss(el.settings, `@media (max-width: ${tabletMax}px){selector{max-width:${mwT} !important;}}`);
    if (mwM && mwM !== (mwT || mwD) && !skipForPin(mwM)) addCustomCss(el.settings, `@media (max-width: ${mobileMax}px){selector{max-width:${mwM} !important;}}`);
  }
  // Flex/grid item align-self (golfclub hole-copy: align-self:center in the
  // hole-panel grid) was dropped - the item stretched to the row instead
  // of centering (322px content against the 406px panel top, -42px, r73).
  // Elementor has no native align-self control on containers/widgets in
  // this version, so it travels as !important widget CSS (the frontend
  // .elementor.elementor rules outrank the plain custom selector).
  if (el && el.settings) {
    const parentIdx2 = tree[idx]?.parent;
    if (parentIdx2 !== null && parentIdx2 !== undefined) {
      const asMap = {center: 'center', start: 'start', 'flow-start': 'start', end: 'end', 'flow-end': 'end', baseline: 'baseline', 'first baseline': 'first baseline', 'last baseline': 'last baseline', 'self-start': 'self-start', 'self-end': 'self-end'};
      const asOf = (g) => {
        if (repWidth[g] < 0) return undefined;
        const pd = actOf(parentIdx2, g)['display'];
        if (pd !== 'flex' && pd !== 'inline-flex' && pd !== 'grid' && pd !== 'inline-grid') return null;
        const v = actOf(idx, g)['align-self'];
        if (!v || v === 'auto' || v === 'normal' || v === 'stretch') return 'auto';
        return asMap[v] || null;
      };
      let inheritedAs = 'auto';
      const emitAs = (v, target) => {
        if (v === undefined) return;
        const desired = v ?? 'auto';
        if (desired === inheritedAs) return;
        addCustomCss(el.settings, target === 'base' ? `selector{align-self:${desired} !important;}` : target === 'tablet' ? `@media (max-width: ${tabletMax}px){selector{align-self:${desired} !important;}}` : `@media (max-width: ${mobileMax}px){selector{align-self:${desired} !important;}}`);
        inheritedAs = desired;
      };
      emitAs(asOf('desktop'), 'base');
      emitAs(asOf('tablet'), 'tablet');
      emitAs(asOf('mobile'), 'mobile');
    }
  }
  // Widget min-height floors (golfclub text-link anchors: min-height:42px
  // on the <a> that became a text-editor - the widget rendered at content
  // height 21.6px and shrank every bento card by 20px, r73). Pin only
  // where the measured box sits exactly on the authored floor. NOTE:
  // min_height is a container-only control - the tree validator rejects
  // it on classic widgets (53 unknown keys, r73), so the floor travels
  // as !important widget CSS; anchor-origin widgets get it on the <a>
  // itself (inline boxes ignore min-height without a flex display).
  if (el && el.elType === 'widget') {
    const isAnchorOrigin = tree[idx]?.tag === 'a';
    let inheritedMh = null;
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      const mh = pxVal(cssOf(idx, g)['min-height']);
      if (mh === null) continue;
      const r = sampleAt(idx, g)?.rect;
      if (!r || Math.abs(r.h - mh) > 2) continue;
      if (inheritedMh !== null && Math.abs(mh - inheritedMh) <= 0.5) continue;
      let decls = `min-height:${mh}px !important;`;
      if (isAnchorOrigin) {
        const disp = actOf(idx, g)['display'];
        if (disp === 'inline-flex' || disp === 'flex') decls = `display:${disp};align-items:${actOf(idx, g)['align-items'] || 'center'};${decls}`;
      }
      const rule = isAnchorOrigin ? `selector a{${decls}}` : `selector{${decls}}`;
      addCustomCss(el.settings, g === 'desktop' ? rule : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rule}}`);
      inheritedMh = mh;
    }
  }
  // Anchor-origin flex gaps are frozen per breakpoint. Earlier anchor CSS
  // used the desktop gap at every width (golfclub CTA pill 16.8px at tablet
  // where the fluid source gap is 10.66px), and text-link anchors received
  // no gap at all - the arrow hugged the label (r73).
  if (el && el.elType === 'widget' && tree[idx]?.tag === 'a') {
    let inheritedGap = null;
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      const aa = actOf(idx, g);
      if (aa['display'] !== 'flex' && aa['display'] !== 'inline-flex') continue;
      const row = pxVal(aa['row-gap']) ?? 0;
      const col = pxVal(aa['column-gap']) ?? 0;
      const key = `${row}/${col}`;
      if (key === inheritedGap) continue;
      inheritedGap = key;
      const rule = `selector a{gap:${row}px ${col}px;}`;
      addCustomCss(el.settings, g === 'desktop' ? rule : `@media (max-width: ${g === 'tablet' ? tabletMax : mobileMax}px){${rule}}`);
    }
  }
  // Inline-svg sizing for editor/title/text HTML (see sizeInlineSvgs).
  if (el && el.settings) {
    for (const key of ['editor', 'title', 'text']) {
      const v = el.settings[key];
      if (typeof v === 'string' && v.includes('<svg')) el.settings[key] = sizeInlineSvgs(v, idx);
    }
  }
  if (el) {
    const residual = residualFor(idx);
    if (residual && !residualSeen.has(idx)) {
      residualSeen.add(idx);
      const cls = residualClassName(idx);
      const key = el.elType === 'container' ? 'css_classes' : '_css_classes';
      el.settings = el.settings || {};
      const existing = String(el.settings[key] || '');
      if (!existing.split(/\s+/).includes(cls)) el.settings[key] = `${existing} ${cls}`.trim();
      // Replaced elements (img/video from the source) render as widgets whose
      // root is a wrapper div - object-fit/object-position only take effect
      // on the media element itself, so those declarations target the img.
      const descendant = ['img', 'video'].includes(tree[idx]?.tag) ? tree[idx].tag : undefined;
      report.residual.entries.push({className: cls, declarations: residual.declarations, treeIndex: idx, tag: el.widgetType || el.elType, reasons: residual.reasons, ...(descendant ? {descendant} : {})});
      for (const reason of residual.reasons) report.residual.reasons[reason] = (report.residual.reasons[reason] || 0) + 1;
      // object-fit box pin (non-default object-position imgs): without
      // Elementor custom dimensions the img renders at intrinsic aspect -
      // pin its box so the browser crops into the measured box exactly
      // like the source object-fit did.
      const pin = fitBoxPins.get(idx);
      if (pin) {
        const boxOf = (r) => r && r.w > 0 && r.h > 0 ? {width: `${Math.round(r.w)}px`, height: `${Math.round(r.h)}px`} : null;
        let eff = boxOf(pin.desktop) || boxOf(pin.tablet) || boxOf(pin.mobile);
        if (eff) {
          report.residual.entries.push({className: cls, descendant: 'img', declarations: eff, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['object-fit-box']});
          report.residual.reasons['object-fit-box'] = (report.residual.reasons['object-fit-box'] || 0) + 1;
          for (const g of ['tablet', 'mobile']) {
            const gv = boxOf(pin[g]);
            if (gv && (gv.width !== eff.width || gv.height !== eff.height)) {
              report.residual.entries.push({className: cls, descendant: 'img', declarations: gv, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['object-fit-box'], media: `max-width: ${g === 'tablet' ? tabletMax : mobileMax}px`});
              eff = gv;
            }
          }
        }
      }
    }
    // Ancestor hover (group-hover): no Elementor control triggers on the
    // parent, so tag the ancestor for the selector and emit the diff as a
    // residual hover rule on the target. Targets swallowed by a text widget
    // (inline children become editor HTML) tag the widget root instead -
    // only when the target got no element of its own.
    el.settings = el.settings || {};
    const classKey = el.elType === 'container' ? 'css_classes' : '_css_classes';
    const addClass = (cls) => {
      const existing = String(el.settings[classKey] || '');
      if (!existing.split(/\s+/).includes(cls)) el.settings[classKey] = `${existing} ${cls}`.trim();
    };
    // object-fit: fill has no Elementor background_size keyword - emit the
    // stretched size as residual CSS (per breakpoint), with the native control
    // carrying the closest valid fallback.
    const bgSizes = tree[idx]?._bgSizeResidual;
    if (bgSizes) {
      const cls = residualClassName(idx);
      addClass(cls);
      for (const g of ['desktop', 'tablet', 'mobile']) {
        if (!bgSizes[g]) continue;
        report.residual.entries.push({
          className: cls,
          declarations: {'background-size': bgSizes[g]},
          treeIndex: idx,
          tag: el.widgetType || el.elType,
          reasons: ['background-size-fill'],
          media: g === 'desktop' ? undefined : `max-width: ${g === 'tablet' ? tabletMax : mobileMax}px`,
        });
      }
      report.residual.reasons['background-size-fill'] = (report.residual.reasons['background-size-fill'] || 0) + 1;
    }
    // Per-breakpoint transforms (r61): the main residual entry follows the
    // desktop sample only - tablet/mobile variant copies can carry a real
    // transform while their desktop computed style is identity (hidden
    // copy), and vice versa. Emit media-scoped overrides when a group's
    // transform differs from the inherited one; 'none' resets a desktop
    // transform at smaller widths.
    {
      const tOf = (g) => residualDeclarations(actOf(idx, g), {authored: cssOf(idx, g), rect: sampleAt(idx, g)?.rect}).declarations.transform || '';
      let effT = tOf('desktop');
      const clsT = residualClassName(idx);
      for (const g of ['tablet', 'mobile']) {
        if (repWidth[g] < 0) continue;
        const tv = tOf(g);
        if (tv === effT) continue;
        addClass(clsT);
        report.residual.entries.push({className: clsT, declarations: {transform: tv || 'none'}, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['transform'], media: `max-width: ${g === 'tablet' ? tabletMax : mobileMax}px`});
        report.residual.reasons['transform'] = (report.residual.reasons['transform'] || 0) + 1;
        effT = tv;
      }
    }
    // Per-breakpoint border colors (applyBorders): container border_color
    // has no responsive Elementor control, so tablet/mobile deviations
    // from the desktop value ship as media-scoped residual rules.
    {
      const ov = borderColorOverrides.get(idx);
      if (ov) {
        const clsB = residualClassName(idx);
        for (const g of ['tablet', 'mobile']) {
          if (!ov[g]) continue;
          addClass(clsB);
          report.residual.entries.push({className: clsB, declarations: {'border-color': ov[g]}, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['border-color-responsive'], media: `max-width: ${g === 'tablet' ? tabletMax : mobileMax}px`});
          report.residual.reasons['border-color-responsive'] = (report.residual.reasons['border-color-responsive'] || 0) + 1;
        }
      }
    }
    // Fixed-position widgets (r72, golfclub skip link): Elementor's
    // `_position: fixed` widget class `.elementor-fix` ships no CSS rule in
    // this version (live probe: computed position stays relative) - the
    // widget wrapper stays in flow and pushes the whole page down by its
    // height+margin (61px measured). Containers position fixed natively;
    // widgets get the fix forced via residual CSS (top/left from authored
    // px where simple, else the computed px at capture).
    {
      const fixedG = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && actOf(idx, g)['position'] === 'fixed');
      if (fixedG && el.elType === 'widget') {
        const decls = {position: 'fixed'};
        for (const side of ['top', 'left', 'right', 'bottom']) {
          const authored = String(cssOf(idx, fixedG)[side] || '').trim();
          if (pxVal(authored) !== null) decls[side] = authored;
          else if (side === 'top' || side === 'left') {
            const pxC = pxVal(actOf(idx, fixedG)[side] || '');
            // Only when the opposite side is not authored (a right-anchored
            // fixed element must not also gain a computed left).
            const opposite = side === 'top' ? 'bottom' : 'right';
            if (pxC !== null && !(side in decls) && pxVal(String(cssOf(idx, fixedG)[opposite] || '')) === null) decls[side] = `${pxC}px`;
          }
        }
        const clsF = residualClassName(idx);
        addClass(clsF);
        report.residual.entries.push({className: clsF, declarations: decls, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['position-fixed-widget']});
        report.residual.reasons['position-fixed-widget'] = (report.residual.reasons['position-fixed-widget'] || 0) + 1;
      }
    }
    // Container query units (r72, golfclub hero .media container-type:size):
    // descendants size with cqw/cqh (hero scene `max(100cqh, 56.25cqw)`) -
    // without the container type on the Elementor copy, cqh resolves
    // against the viewport (scene measured 1000px tall instead of 852px).
    {
      const ctG = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && ['size', 'inline-size'].includes(String(actOf(idx, g)['container-type'] || '').trim()));
      if (ctG && el.elType === 'container') {
        const clsC = residualClassName(idx);
        addClass(clsC);
        report.residual.entries.push({className: clsC, declarations: {'container-type': String(actOf(idx, ctG)['container-type']).trim()}, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['container-type']});
        report.residual.reasons['container-type'] = (report.residual.reasons['container-type'] || 0) + 1;
      }
    }
    // Painted pseudo boxes (status dots / gradient scrims, 12.12.2026):
    // recorded pseudoBoxBefore/After re-emit as residual rules. Widgets
    // carry the pseudo on their text box (a ::before on the widget root
    // would sit outside the editor flow); containers carry it directly.
    // An absolutely positioned pseudo also needs a positioned host -
    // source articles are often relative while the generated container
    // is static, which would anchor the scrim to the wrong box.
    {
      // text-editor renders its HTML directly in the widget root (no
      // .elementor-text-editor wrapper in this Elementor version - the
      // r37 dot probe found neither wrapper class), so its pseudo box
      // must sit on the root itself; the heading title element exists.
      const pseudoDesc = el.elType === 'widget' && el.widgetType === 'heading' ? '.elementor-heading-title' : undefined;
      // Border-only pseudos on heading/text-editor widgets (r72): no native
      // border path like containers/buttons - emit them as residual CSS
      // (includeBorderOnly) instead of dropping the line silently.
      const widgetBorderOnly = el.elType === 'widget' && (el.widgetType === 'heading' || el.widgetType === 'text-editor');
      for (const which of ['before', 'after']) {
        let borderOnly = false;
        let baseG = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && pseudoDeclsOf(idx, g, which));
        if (!baseG && widgetBorderOnly) {
          baseG = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && pseudoDeclsOf(idx, g, which, true));
          borderOnly = !!baseG;
        }
        if (!baseG) {
          if (el.elType === 'widget' && !['button', 'nav-menu'].includes(el.widgetType)
            && ['desktop', 'tablet', 'mobile'].some((g) => repWidth[g] >= 0 && pseudoDeclsOf(idx, g, which, true))) {
            report.fallbacks.push(`widget tree ${idx} (${el.widgetType}): border-only ::${which} pseudo has no native path (heading/text-editor emit it as residual CSS) - dropped`);
          }
          continue;
        }
        const clsP = residualClassName(idx);
        addClass(clsP);
        let effP = pseudoDeclsOf(idx, baseG, which, borderOnly);
        const mkEntry = (decls, g) => {
          const en = {className: clsP, declarations: decls, treeIndex: idx, tag: el.widgetType || el.elType, reasons: [`pseudo-${which}`], ...(pseudoDesc ? {descendant: pseudoDesc, pseudo: which} : {pseudo: which})};
          if (g === 'tablet') en.media = `max-width: ${tabletMax}px`;
          if (g === 'mobile') en.media = `max-width: ${mobileMax}px`;
          return en;
        };
        report.residual.entries.push(mkEntry(effP, baseG === 'desktop' ? 'desktop' : baseG));
        report.residual.reasons[`pseudo-${which}`] = (report.residual.reasons[`pseudo-${which}`] || 0) + 1;
        if (effP.position === 'absolute' && actOf(idx, baseG)['position'] === 'static') {
          const hostEn = {className: clsP, declarations: {position: 'relative'}, treeIndex: idx, tag: el.widgetType || el.elType, reasons: [`pseudo-${which}-host`], ...(pseudoDesc ? {descendant: pseudoDesc} : {})};
          if (baseG === 'tablet') hostEn.media = `max-width: ${tabletMax}px`;
          if (baseG === 'mobile') hostEn.media = `max-width: ${mobileMax}px`;
          report.residual.entries.push(hostEn);
        }
        for (const g of ['tablet', 'mobile']) {
          if (repWidth[g] < 0 || g === baseG) continue;
          const dv = pseudoDeclsOf(idx, g, which, borderOnly);
          if (!dv || JSON.stringify(dv) === JSON.stringify(effP)) continue;
          report.residual.entries.push(mkEntry(dv, g));
          effP = dv;
        }
      }
    }
    // Aspect-ratio reservation for lazy images (golfclub hole-photo
    // figures, 12.12.2026): source figures carry aspect-ratio CSS so the
    // box holds height before the lazy <img> loads; the image widget
    // reserves nothing and its panel collapses until scroll (-98px
    // pre-scroll, 0 after). Re-emit the parent figure's ratio on the img.
    if (tree[idx]?.tag === 'img' && Number.isInteger(tree[idx]?.parent)) {
      const pIdx = tree[idx].parent;
      const arOf = (g) => { const v = String(actOf(pIdx, g)['aspect-ratio'] || '').trim(); return v && v !== 'auto' && !v.startsWith('auto') ? v : ''; };
      const baseG = ['desktop', 'tablet', 'mobile'].find((g) => repWidth[g] >= 0 && arOf(g));
      if (baseG) {
        const clsA = residualClassName(idx);
        addClass(clsA);
        let effA = arOf(baseG);
        const arEntry = {className: clsA, descendant: 'img', declarations: {'aspect-ratio': effA}, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['aspect-ratio-reserve']};
        if (baseG === 'tablet') arEntry.media = `max-width: ${tabletMax}px`;
        if (baseG === 'mobile') arEntry.media = `max-width: ${mobileMax}px`;
        report.residual.entries.push(arEntry);
        report.residual.reasons['aspect-ratio-reserve'] = (report.residual.reasons['aspect-ratio-reserve'] || 0) + 1;
        for (const g of ['tablet', 'mobile']) {
          if (repWidth[g] < 0 || g === baseG) continue;
          const av = arOf(g);
          if (!av || av === effA) continue;
          report.residual.entries.push({className: clsA, descendant: 'img', declarations: {'aspect-ratio': av}, treeIndex: idx, tag: el.widgetType || el.elType, reasons: ['aspect-ratio-reserve'], media: `max-width: ${g === 'tablet' ? tabletMax : mobileMax}px`});
          effA = av;
        }
      }
    }
    // Full-width container with horizontal margins (golfclub hero:
    // content_width full = width:100% plus margin 10px/10px rendered
    // 1450px at a 1440 viewport; source auto width is 1420). Shrink the
    // box by the sampled margins, scoped per breakpoint. Guarded to
    // AUTHORED fixed margins: auto margins on centered wrappers
    // (.wrap margin:auto + width:min(...)) compute to viewport-dependent
    // px at the sample width and must not freeze into a calc() (measured
    // in the same pass, 12.12.2026).
    if (el.elType === 'container' && el.settings?.content_width === 'full') {
      const mOf = (g) => (pxVal(actOf(idx, g)['margin-left']) ?? 0) + (pxVal(actOf(idx, g)['margin-right']) ?? 0);
      const authoredFixed = (g) => {
        const c = cssOf(idx, g);
        const fixed = (v) => typeof v === 'string' && /^-?[\d.]+(px|rem|em)?$/.test(v.trim());
        return fixed(c['margin-left']) && fixed(c['margin-right']);
      };
      if (repWidth.desktop >= 0 && mOf('desktop') > 0 && authoredFixed('desktop')) addCustomCss(el.settings, `@media (min-width: ${tabletMax + 1}px){selector{width:calc(100% - ${mOf('desktop')}px);}}`);
      if (repWidth.tablet >= 0 && mOf('tablet') > 0 && authoredFixed('tablet')) addCustomCss(el.settings, `@media (min-width: ${mobileMax + 1}px) and (max-width: ${tabletMax}px){selector{width:calc(100% - ${mOf('tablet')}px);}}`);
      if (repWidth.mobile >= 0 && mOf('mobile') > 0 && authoredFixed('mobile')) addCustomCss(el.settings, `@media (max-width: ${mobileMax}px){selector{width:calc(100% - ${mOf('mobile')}px);}}`);
    }
    const tagHoverTarget = (targetIdx, entry) => {
      const declarations = ancestorHoverDeclarations(entry.diff);
      // Authored percentage translates stay percentages (the computed matrix
      // freezes them to the sampled viewport's px size).
      if (declarations.transform && entry.authoredTransform && parseAuthoredTranslate(entry.authoredTransform) && /%/.test(entry.authoredTransform)) {
        declarations.transform = entry.authoredTransform.trim();
      }
      // Computed border colors follow `color` (currentColor) even without a
      // border; drop them when the target has no border width on any side.
      const act = actOf(targetIdx, 'desktop');
      if (['top', 'right', 'bottom', 'left'].every((sd) => (pxVal(act[`border-${sd}-width`]) ?? 0) === 0)) {
        for (const sd of ['top', 'right', 'bottom', 'left']) delete declarations[`border-${sd}-color`];
      }
      if (!Object.keys(declarations).length) return;
      const key = `${targetIdx}:${entry.ancestorIdx}`;
      if (hoverResidualSeen.has(key)) return;
      hoverResidualSeen.add(key);
      taggedHoverTargets.add(targetIdx);
      addClass(residualClassName(targetIdx));
      report.residual.entries.push({className: residualClassName(targetIdx), hoverAncestorClassName: ancestorHoverClassName(entry.ancestorIdx), relation: entry.relation === 'sibling' ? 'sibling' : 'descendant', combined: !!entry.combined, declarations, treeIndex: targetIdx, ancestorIndex: entry.ancestorIdx, tag: el.widgetType || el.elType, reasons: ['ancestor-hover']});
      report.residual.reasons['ancestor-hover'] = (report.residual.reasons['ancestor-hover'] || 0) + 1;
    };
    if (hoverAncestorIdxs.has(idx)) {
      taggedAncestorIdxs.add(idx);
      addClass(ancestorHoverClassName(idx));
    }
    for (const entry of hoverAncestorByTarget.get(idx) || []) tagHoverTarget(idx, entry);
    if (el.elType === 'widget' && el.widgetType !== 'nested-accordion') {
      const walkTargets = (n, depth) => {
        if (depth > 8 || !n) return;
        for (const c of tree[n]?.children || []) {
          if (!taggedHoverTargets.has(c)) {
            for (const entry of hoverAncestorByTarget.get(c) || []) tagHoverTarget(c, entry);
          }
          walkTargets(c, depth + 1);
        }
      };
      walkTargets(idx, 0);
    }
    // Record generated parenthood (direct children carry _treeIndex until the
    // motion pass strips it) for the sibling-relation prune below.
    for (const child of el.elements || []) {
      if (Number.isInteger(child._treeIndex)) genParentByTreeIdx.set(child._treeIndex, idx);
    }
  }
  return el;
}

// ---------- motion mapping (optional, validated) ----------
let motionAllow = new Set();
let motionWidgets = new Set();
try {
  const allowPath = join(dirname(fileURLToPath(import.meta.url)), 'gsap-settings-map.json');
  if (existsSync(allowPath)) { const j = JSON.parse(readFileSync(allowPath,'utf8')); motionAllow = new Set(j.keys || []); motionWidgets = new Set(j.widgets || []); }
} catch {}
const motionMap = new Map();
if (motionPath) {
  if (!existsSync(motionPath)) { console.error(`motion-mapping not found: ${motionPath}`); process.exit(2); }
  for (const e of JSON.parse(readFileSync(motionPath,'utf8'))) if (e && Number.isInteger(e.treeIndex)) motionMap.set(e.treeIndex, e);
}
const motionApplied = [];
function applyMotion(el) {
  if (!el || typeof el !== 'object') return;
  const ti = el._treeIndex;
  delete el._treeIndex;
  if (el._sourceId) { el.settings._element_id = el._sourceId; delete el._sourceId; }
  if (ti !== undefined && motionMap.has(ti)) {
    const entry = motionMap.get(ti);
    const settings = entry.settings || entry; // allow flat {treeIndex, wpghr_*: ...} shorthand becomes entry.settings fallback below
    const widgetSettings = entry.settings && typeof entry.settings === 'object' ? entry.settings : Object.fromEntries(Object.entries(entry).filter(([k])=>k.startsWith('wpghr_')));
    for (const [k,v] of Object.entries(widgetSettings)) {
      if (entry.widgetType || motionAllow.has(k)) { el.settings[k] = v; motionApplied.push({treeIndex: ti, key: k, value: v}); }
      else report.blockers.push(`motion-mapping tree ${ti}: key ${k} not in gsap-settings-map allowlist - not applied`);
    }
    if (entry.widgetType) {
      if (motionWidgets.has(entry.widgetType)) {
        if (entry.itemsFromChildren) {
          const stripTags = s => String(s||'').replace(/<[^>]+>/g,'').trim();
          const firstText = e => e.widgetType==='heading' ? stripTags(e.settings?.title) : e.widgetType==='text-editor' ? stripTags(e.settings?.editor) : (e.elements||[]).map(firstText).find(Boolean);
          const toItem = c => {
            if (c.widgetType === 'image') return {item_type:'image', item_image: c.settings?.image || {url:'',id:'',size:''}};
            if (c.elType === 'container') { const img = (c.elements||[]).find(e=>e.widgetType==='image'); if (img) return {item_type:'image', item_image: img.settings?.image || {url:'',id:'',size:''}}; }
            const t = firstText(c);
            return t ? {item_type:'text', item_text: t} : null;
          };
          let items = (el.elements||[]).flatMap(c => (c.elType==='container' && (c.elements||[]).length > 1) ? c.elements.map(toItem) : [toItem(c)]).filter(Boolean);
          if (items.length >= 2 && items.length % 2 === 0) {
            const half = items.slice(0, items.length/2);
            if (JSON.stringify(half) === JSON.stringify(items.slice(items.length/2))) {
              motionApplied.push({treeIndex: ti, key: '__items_deduped__', value: `${items.length}->${half.length} (loop clone removed)`});
              items = half;
            }
          }
          if (items.length) el.settings.items = items;
          motionApplied.push({treeIndex: ti, key: '__widget__', value: entry.widgetType, items: items.length});
        }
        // Container -> classic widget (e.g. wpghr-before-after on a Framer
        // container): the ability validator hard-fails on container-only
        // keys (content_width, container_type, flex_*, width, min_height -
        // Servora round-21 apply: 17 unknown keys, nothing written). Drop
        // them, convert the shared spacing/class keys to their widget forms
        // (_padding/_margin/_css_classes), keep everything else (motion
        // settings, items, original widget settings).
        {
          const kept = {};
          const widthPreserved = {};
          for (const [k, v] of Object.entries(el.settings)) {
            if (k === 'css_classes') kept._css_classes = v;
            else if (k === 'padding' || k.startsWith('padding_')) kept['_' + k] = v;
            else if (k === 'margin' || k.startsWith('margin_')) kept['_' + k] = v;
            else if (k === 'width' || k === 'width_tablet' || k === 'width_mobile') {
              // Width must survive conversion in widget form - dropping it
              // collapses the widget to 0 width in non-stretch parents
              // (Servora before-after painted 0x0: aspect-ratio alone gives
              // no width in a flex-start column).
              if (v && (v.unit === 'px' || v.unit === '%' || v.unit === 'em')) widthPreserved[k] = v;
              continue;
            }
            else if (k === 'content_width' || k === 'container_type' || k === 'html_tag' || k.startsWith('flex_') || k.startsWith('grid_') || k.startsWith('min_height')) continue;
            else kept[k] = v;
          }
          if (widthPreserved.width) {
            kept._element_width = 'initial';
            kept._element_custom_width = widthPreserved.width;
          }
          if (widthPreserved.width_tablet) kept._element_custom_width_tablet = widthPreserved.width_tablet;
          if (widthPreserved.width_mobile) kept._element_custom_width_mobile = widthPreserved.width_mobile;
          el.settings = kept;
        }
        el.elType = 'widget';
        el.widgetType = entry.widgetType;
        el.elements = [];
        // BeforeAfter aspect: the container conversion above drops
        // min_height, so the source box ratio must travel as ba_ratio
        // (plugin slider, step 0.05, default 1.78) or the widget renders at
        // the default ratio (Servora source 700x540 / 716x420 / 326x280).
        if (entry.widgetType === 'wpghr-before-after') {
          const ratioAt = (g) => {
            const r = sampleAt(ti, g)?.rect;
            if (!r || !(r.w > 0) || !(r.h > 0)) return null;
            const v = Math.round((r.w / r.h) * 20) / 20;
            return Math.min(2.5, Math.max(0.5, v));
          };
          let inherited = null;
          for (const g of ['desktop','tablet','mobile']) {
            const v = ratioAt(g);
            if (v === null) continue;
            const key = g === 'desktop' ? 'ba_ratio' : `ba_ratio_${g}`;
            if (v !== inherited) { el.settings[key] = {size: v}; inherited = v; }
          }
        }
      } else {
        report.blockers.push(`motion-mapping tree ${ti}: widgetType ${entry.widgetType} not in gsap-settings-map widgets - not applied`);
      }
    }
  }
  for (const c of el.elements || []) applyMotion(c);
}

// ---------- GSAP auto-detection (opt-in via project.options.auto_gsap_widgets) ----------
if (project.options?.auto_gsap_widgets === true) {
  tree.forEach((n, i) => {
    const cls = `${n.attrs?.class||''} ${n.attrs?.id||''}`;
    if (/(ticker-track|marquee-track)/.test(cls) && !motionMap.has(i)) {
      motionMap.set(i, {widgetType:'wpghr-marquee', itemsFromChildren:true, settings:{direction:'left', pause_hover:'yes'}});
      motionApplied.push({treeIndex: i, key: '__auto_detect__', value: 'wpghr-marquee (ticker-track class)'});
    } else if (/stacking|stack-cards/.test(cls)) {
      report.motion.push({treeIndex: i, tag: n.tag, class: cls.trim().slice(0,80), note: 'AUTO-SUGGEST wpghr-stacking-cards - not auto-applied (item structure differs, manual mapping needed)'});
    } else if (n.attrs?.id === 'hero' || /(^|\s)hero(\s|$)/.test(cls)) {
      report.motion.push({treeIndex: i, tag: n.tag, class: cls.trim().slice(0,80), note: 'AUTO-SUGGEST wpghr-split-hero or heading reveal on descendant H1 - manual motion-mapping needed (video phases are not a GSAP effect)'});
    }
  });
}

// ---------- responsive-variant dedup (Standard an; aus mit project.options.dedupe_responsive_variants=false) ----------
// Servora-Befund (12.12.2026): Drei Kopien je Karte machen den Baum riesig
// (Post-CSS 2 MB) und jeden Apply langsam. Standard ist jetzt: identische
// Kopien je Sichtbarkeitsgruppe zusammenfuehren (eine Kopie traegt die
// Hide-Werte der anderen). Aus nur mit explizitem false im Projekt.
// Framer exports render every breakpoint variant as a separate DOM subtree;
// only one is visible per breakpoint group. Keep the first identical copy PER
// VISIBILITY GROUP (same content signature + same visible-group signature
// detaches later copies); copies for other groups stay and carry their native
// hide_<g> settings (emitted in the container builder below). The previous
// keep-first-detach-rest rule dropped tablet/mobile copies entirely, leaving
// breakpoint gaps when the kept copy hid itself outside its own group
// (measured on #1878: 820px showed 13 of 36 headings).
if (project.options?.dedupe_responsive_variants !== false) {
  // Extracted to lib/dedupe-rules.mjs (r72, logic verbatim incl. the
  // rect-overlap guard against dot-grid/chip-row false positives).
  report.variantDedupes += dedupeResponsiveVariants(tree, {actOf, sampleAt, repWidth});
}

// ---------- single-child container collapse (opt-in: project.options.collapse_single_child) ----------
// Conservative: a container with exactly one container child collapses only
// when the parent carries no layout blockers (padding/margin/min_height/
// width/position/background/grid/hide/wpghr) - its flex layout keys merge
// into the child where the child does not set them. Bottom-up.
const COLLAPSE_BLOCKERS = new Set(['min_height','min_height_tablet','min_height_mobile','width','width_tablet','width_mobile','custom_css','position','_position','background_background','background_color','background_image','grid_columns_grid','grid_rows_grid','grid_gaps','border_border','border_width','border_width_tablet','border_width_mobile','border_color','border_color_tablet','border_color_mobile']);
const isZeroDims = v => { if (!v || typeof v !== 'object') return true; return ['top','right','bottom','left'].every(k => { const x = v[k]; return x === undefined || x === null || x === '' || x === '0px' || x === 0 || x === '0'; }); };
function collapseSingleChild(el) {
  if (!el || typeof el !== 'object') return el;
  el.elements = (el.elements||[]).map(collapseSingleChild);
  if (project.options?.collapse_single_child !== true) return el;
  while (el.elType === 'container' && (el.elements||[]).length === 1 && el.elements[0].elType === 'container') {
    const s = el.settings || {}; const child = el.elements[0]; const cs = child.settings || {};
    const pk = Object.keys(s);
    if (pk.some(k => k.startsWith('wpghr_') || k.startsWith('hide_') || COLLAPSE_BLOCKERS.has(k))) break;
    // padding/margin block only with real values (the generator emits 0px
    // dims on most containers - those carry no layout and must not block).
    if (['padding','padding_tablet','padding_mobile','margin','margin_tablet','margin_mobile'].some(k => s[k] !== undefined && !isZeroDims(s[k]))) break;
    if (Object.keys(cs).some(k => k.startsWith('wpghr_'))) break;
    for (const k of ['flex_direction','flex_direction_tablet','flex_direction_mobile','flex_wrap','flex_wrap_tablet','flex_wrap_mobile','flex_justify_content','flex_justify_content_tablet','flex_justify_content_mobile','flex_align_items','flex_align_items_tablet','flex_align_items_mobile','flex_gap','flex_gap_tablet','flex_gap_mobile','overflow']) {
      if (s[k] !== undefined && cs[k] === undefined) cs[k] = s[k];
    }
    for (const k of ['css_classes','_css_classes']) {
      if (s[k] && cs[k]) cs[k] = String(cs[k]) + ' ' + String(s[k]);
      else if (s[k] !== undefined && cs[k] === undefined) cs[k] = s[k];
    }
    child.settings = cs;
    el = child;
    report.singleChildCollapsed++;
  }
  return el;
}

// ---------- background layer lifting ----------
// Absolute, content-free layers that cover their container (AI-draft and
// Framer heroes: <img absolute inset-0> + <div absolute inset-0 bg-black/50>)
// become the container's background_image / background_overlay. Runs after
// variant dedupe and before the build so every bgSettings call sees the
// rewritten sample rows; the absorbed nodes are skipped by the builder.
{
  const lift = liftBackgroundLayers(inv);
  for (const msg of lift.report) report.fallbacks.push(msg);
  for (const img of lift.images) {
    recordImage(img.url, img.alt, 'background');
    if (!project.images[img.url]?.attachment_id) report.fallbacks.push(`background-image ${img.url} needs media registry (sideload/attachment)`);
    if (!img.alt) report.seo.imagesMissingAlt.push({idx: img.treeIndex, src: img.url});
  }
}

// ---------- run ----------
// Runde 30: subtree visibility map for the hide-all guard in the container
// branch - a node qualifies only when neither it nor any descendant has a
// measured rect at any breakpoint (menu panels / template overlays);
// layout-transparent wrappers with visible descendants stay protected.
const subtreeVisible = new Array(tree.length).fill(false);
for (let i = 0; i < tree.length; i++) {
  for (const g of ['desktop','tablet','mobile']) {
    if (repWidth[g] < 0) continue;
    const r = sampleAt(i, g)?.rect;
    if (r && r.w > 0 && r.h > 0) { subtreeVisible[i] = true; break; }
  }
}
// Propagate over the children lists (index order is not guaranteed
// parent-before-child after dedupe surgery - measured on r31 test draft:
// reverse-index propagation missed mobile/tablet variant subtrees and
// the hide-all guard erased ~2500px of mobile content).
{
  const dfsVis = (i) => {
    let v = subtreeVisible[i];
    for (const c of tree[i].children || []) v = dfsVis(c) || v;
    subtreeVisible[i] = v;
    return v;
  };
  tree.forEach((n, i) => { if (n.parent === null || n.parent === undefined) dfsVis(i); });
}
// Fully-clipped test (gen-r42/r44, shared by the container branch and the
// central buildNode guard): the node has a visible rect at some breakpoint
// and at EVERY such breakpoint an ancestor with a real box and overflow
// hidden/clip on that axis clips it completely (rect fully outside the
// ancestor on that axis). Partially clipped (peeking) nodes stay visible.
function fullyClippedAtAllVisible(i) {
  let sawVisible = false;
  for (const g of ['desktop', 'tablet', 'mobile']) {
    if (repWidth[g] < 0) continue;
    const nr = sampleAt(i, g)?.rect;
    if (!nr || !(nr.w > 0) || !(nr.h > 0)) continue;
    sawVisible = true;
    // Runde 43 (MN sequence/slider false positives): content parked outside
    // an overflow clip box at capture REST state is not "never painted" when
    // (a) the clipper sits inside a sticky/fixed scroll viewport and is
    // viewport-sized (scroll-sequence cards enter through it; a 68px drawer
    // bar clipper does NOT abstain - Servora r42 drawer case), or (b) an
    // ancestor between node and clipper carries a transform (swiper slides
    // translated aside). The node's OWN transform never abstains
    // (closed-drawer signal).
    let clipped = false;
    let clipperRect = null;
    let stickyAboveClipper = false;
    let transformToClipper = false;
    let p = tree[i]?.parent;
    while (p !== null && p !== undefined && tree[p]) {
      const ancAct = actOf(p, g);
      const apos = String(ancAct.position || '');
      if ((apos === 'sticky' || apos === 'fixed') && clipped) stickyAboveClipper = true;
      if (!clipped) {
        const atransform = String(ancAct.transform || 'none');
        if (atransform !== 'none' && atransform !== '') transformToClipper = true;
      }
      if (!clipped) {
        const ar = sampleAt(p, g)?.rect;
        if (ar && ar.w > 0 && ar.h > 0) {
          const clipY = /hidden|clip/.test(ancAct['overflow-y'] || ancAct['overflow'] || '');
          const clipX = /hidden|clip/.test(ancAct['overflow-x'] || ancAct['overflow'] || '');
          if ((clipY && (nr.y >= ar.y + ar.h - 1 || nr.y + nr.h <= ar.y + 1)) || (clipX && (nr.x >= ar.x + ar.w - 1 || nr.x + nr.w <= ar.x + 1))) {
            clipped = true;
            clipperRect = ar;
          }
        }
      }
      p = tree[p].parent;
    }
    if (!clipped) return false;
    if (transformToClipper) return false;
    // Viewport-sized means TALL (vertical scroll sequences enter through a
    // tall clipper); width alone must not abstain - a full-width 68px drawer
    // bar above a sticky nav is exactly the Servora r42 case (gen-r44 fix).
    const clipperLarge = clipperRect && clipperRect.h >= 300;
    if (stickyAboveClipper && clipperLarge) return false;
    // Runde 43 (MN flavour swiper-wrapper): the carousel TRACK itself is
    // translated by the slider (own pure-translation transform at capture)
    // and its box matches its parent viewport box exactly - track
    // signature, not a closed drawer (drawer box != 68px bar parent).
    if (clipperRect && Math.abs(nr.w - clipperRect.w) <= 2 && Math.abs(nr.h - clipperRect.h) <= 2) return false;
    {
      const ownTf = String(actOf(i, g).transform || 'none');
      const parIdx = tree[i]?.parent;
      const pr = (parIdx !== null && parIdx !== undefined) ? sampleAt(parIdx, g)?.rect : null;
      if (/^matrix\(1, 0, 0, 1, /.test(ownTf) && pr && Math.abs(nr.w - pr.w) <= 2 && Math.abs(nr.h - pr.h) <= 2) return false;
    }
    // Runde 43 (MN testimonial/flavour slides 2+): carousel items parked
    // outside the slider viewport at rest are equal-sized siblings of a
    // VISIBLE slide - that signature abstains (a closed drawer has no
    // equal-sized visible sibling). Hiding slides 3+ erased their headings
    // from the breakpoint gate (missing=hard FAIL, worse than drift).
    {
      // Ancestor-level check (headings sit INSIDE the slide item): at every
      // level from the node up, an equal-sized sibling overlapping the
      // clipper marks a carousel - abstain for the whole subtree.
      let a = i;
      while (a !== null && a !== undefined && tree[a]) {
        const par = tree[a].parent;
        if (par === null || par === undefined || !tree[par]) break;
        const arSelf = sampleAt(a, g)?.rect;
        if (arSelf && arSelf.w > 0 && arSelf.h > 0) {
          for (const s of tree[par].children || []) {
            if (s === a) continue;
            const sr = sampleAt(s, g)?.rect;
            if (!sr || !(sr.w > 0) || !(sr.h > 0)) continue;
            if (Math.abs(sr.w - arSelf.w) > 2 || Math.abs(sr.h - arSelf.h) > 2) continue;
            const overlap = sr.x < clipperRect.x + clipperRect.w && sr.x + sr.w > clipperRect.x && sr.y < clipperRect.y + clipperRect.h && sr.y + sr.h > clipperRect.y;
            if (overlap) return false;
          }
        }
        a = par;
      }
    }
  }
  return sawVisible;
}
const roots = tree.map((n,i)=>i).filter(i=>tree[i].parent===null);
let sectionIdx = 0;
const topLevel = [];
const sectionFiles = [];
const pendingSections = [];
mkdirSync(join(outDir,'sections'), {recursive:true});
for (const r of roots) {
  sectionIdx++;
  let built0 = buildNode(r, sectionIdx, 1);
  if (!built0) continue;
  // Layout-transparent wrapper hoist (Servora hero, 10.12.2026): Framer
  // ssr-variant/static wrappers (own rect ~0, position:static at every
  // sampled breakpoint) whose built children are ALL absolutely positioned
  // become false positioning contexts in Elementor (containers are relative
  // by default) - the absolute subtree anchors to the wrapper's flex slot
  // instead of the source containing block (hero image shifted +48/+251px
  // and clipped by the hero wrapper). In the source the children already
  // anchor to the next positioned ancestor, so splice them into the
  // parent in place of the wrapper. Runs before applyMotion so _treeIndex
  // stamps travel with the lifted children; wrappers with hide_* settings
  // or motion entries are never lifted (their visibility/animation would
  // be lost).
  {
    const idxById = new Map(report.mapped.filter(m => m.id).map(m => [m.id, m.idx]));
    const isTransparentWrapper = (el) => {
      if (!el || el.elType !== 'container' || !(el.elements || []).length) return false;
      const s = el.settings || {};
      if (s.hide_desktop || s.hide_tablet || s.hide_mobile) return false;
      if (!el.elements.every(c => c.settings?.position === 'absolute' || c.settings?._position === 'absolute')) return false;
      const srcIdx = idxById.get(el.id);
      if (srcIdx === undefined || motionMap.has(srcIdx)) return false;
      for (const g of ['desktop','tablet','mobile']) {
        if (repWidth[g] < 0) continue;
        if (actOf(srcIdx, g)['position'] !== 'static') return false;
        const rect = sampleAt(srcIdx, g)?.rect;
        if (rect && (rect.w > 4 || rect.h > 4)) return false;
      }
      return true;
    };
    const rootsArr = [built0];
    let changed = true;
    while (changed) {
      changed = false;
      const spliceInto = (els) => {
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          if (isTransparentWrapper(el)) {
            els.splice(i, 1, ...el.elements);
            report.fallbacks.push(`container tree ${idxById.get(el.id)}: layout-transparent static wrapper hoisted (absolute children re-anchored to next positioned ancestor)`);
            changed = true;
            i--;
            continue;
          }
          if (el.elements) spliceInto(el.elements);
        }
      };
      spliceInto(rootsArr);
    }
    built0 = rootsArr[0];
  }
  applyMotion(built0);
  if (onlySection && sectionIdx !== onlySection) continue;
  const built = collapseSingleChild(built0);
  topLevel.push(built);
  const slug = slugify(tree[r].attrs?.id || tree[r].attrs?.class || tree[r].tag);
  const file = join(outDir,'sections', `${String(sectionIdx).padStart(2,'0')}-${slug}.json`);
  pendingSections.push({built, file});
  sectionFiles.push(file);
}
// UA-blue capture artifact guard (Overtake rolling text, 10.12.2026): Framer
// rolling-text copies (<span class="rolling-text-inner"> inside the component
// <a> button) measure color rgb(0,0,238) + font-family sans-serif because the
// component stylesheet Framer injects at runtime does not settle during
// capture - the rendered button text came out link-blue in an unreadable
// generic font. The plain variant copy of the same button text (kept for
// another breakpoint, same pill) carries the real color/font; borrow both.
{
  // Tags removed WITHOUT space substitution: rolling-text editors hold one
  // span per character ("<span>B</span><span>o</span>"), which must re-join to
  // the plain copy's text ("Book..."); entities decoded for the same reason.
  const normT = (s) => String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&#(\d+);/g, (m, c) => String.fromCodePoint(Number(c)))
    .replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  const UA_BLUE = new Set(['#0000ee', '#0000ff']);
  const COLOR_KEYS = ['text_color', 'title_color', 'button_text_color'];
  const parentOf = new Map();
  const allNodes = [];
  (function walkAll(nodes, parent) { for (const n of nodes || []) { parentOf.set(n, parent); allNodes.push(n); walkAll(n.elements, n); } })(topLevel, null);
  const textOf = (n) => normT(n.settings?.editor || n.settings?.title || n.settings?.text || '');
  const artKey = (n) => COLOR_KEYS.find(k => UA_BLUE.has(String(n.settings?.[k] || '').toLowerCase()));
  for (const w of allNodes) {
    const key = artKey(w);
    if (!key) continue;
    const t = textOf(w);
    let donor = null, anc = parentOf.get(w);
    while (anc && !donor && t) {
      const sub = [];
      (function collect(n) { sub.push(n); for (const c of n.elements || []) collect(c); })(anc);
      donor = sub.find(d => d !== w && (d.widgetType || '') === (w.widgetType || '') && textOf(d) === t && artKey(d) !== key && (d.settings?.[key] || d.settings?.__globals__?.[key]));
      anc = parentOf.get(anc);
    }
    if (!donor) {
      report.fallbacks.push(`text ${w.id} ("${t.slice(0, 32)}"): UA link-blue capture artifact without variant donor - ${key} dropped (inherits)`);
      delete w.settings[key];
      continue;
    }
    if (donor.settings[key]) {
      w.settings[key] = donor.settings[key];
      if (w.settings.__globals__) delete w.settings.__globals__[key];
    } else if (donor.settings.__globals__?.[key]) {
      w.settings.__globals__ = {...(w.settings.__globals__ || {}), [key]: donor.settings.__globals__[key]};
      delete w.settings[key];
    }
    if (donor.settings.typography_font_family && (!w.settings.typography_font_family || w.settings.typography_font_family === 'sans-serif')) {
      w.settings.typography_font_family = donor.settings.typography_font_family;
      w.settings.typography_typography = 'custom';
    }
    report.fallbacks.push(`text ${w.id} ("${t.slice(0, 32)}"): UA link-blue/sans-serif capture artifact - ${key}/font borrowed from variant copy ${donor.id}`);
  }
}
// Rolling-text dedupe (Saro live find, 12.12.2026): Framer roll buttons/
// links carry two identical text layers (rest + hover copy, the second
// hidden by overflow/transform in source). Transplanted 1:1 both copies
// render stacked ("Start for free" twice in the hero pill). Collapse
// consecutive sibling subtrees whose ONLY content is one text widget
// (heading/text-editor/button, <=8 elements, no media/interactive
// widgets) when their normalized text is identical - keep the first.
// V4 builder has the intra-string variant (dedupeRepeatedText); V3 emits
// the copies as separate widgets, hence the sibling-level pass.
{
  // Extracted to lib/dedupe-rules.mjs (r72, logic verbatim incl. the
  // hide_*-carrying guard for breakpoint-disjoint/ssr-variant copies).
  dedupeRollingText(topLevel, {
    onDrop: (c, sig) => report.fallbacks.push(`rolling-text duplicate ${c.id} ("${sig.slice(0, 32)}") dropped - identical consecutive text layer kept once`),
  });
}
// SSR-variant wrapper width contradiction (Saro live find, 12.12.2026):
// Framer ssr-variant wrappers measure display:contents in source, so the
// builder's width pin can land on an unrelated small rect (22px burger/
// chevron) while the single built child carries the real content width
// (778px nav row). The wrapper then shrink-wraps in Elementor and the
// child overflows from the wrapper's centered slot (nav clipped at the
// viewport edge). Single-child ssr-variant containers whose px width is
// less than half the child's px width take the child's width. Non-variant
// narrow wrappers (icon cells with overflowing art) are untouched.
{
  const pxWidthR = (el) => {
    const w = el.settings?.width;
    return (w && w.unit === 'px' && typeof w.size === 'number') ? w.size : null;
  };
  let ssrFixed = 0;
  const visitedSsr = new Set();
  const fixSsrWidths = (el) => {
    if (!el || visitedSsr.has(el)) return;
    visitedSsr.add(el);
    const kids = el.elements || [];
    if (el.elType === 'container' && kids.length === 1) {
      const cls = el.settings?._css_classes || el.settings?.css_classes || '';
      const own = pxWidthR(el);
      const child = pxWidthR(kids[0]);
      if (cls.includes('ssr-variant') && own !== null && own > 0 && child !== null && child >= own * 2) {
        el.settings.width = {...kids[0].settings.width};
        ssrFixed++;
        report.fallbacks.push(`ssr-variant wrapper ${el.id}: width ${own}px contradicts single child ${child}px - widened to child width`);
      }
    }
    for (const c of kids) fixSsrWidths(c);
  };
  for (const r of topLevel) fixSsrWidths(r);
}
// Exactly-one-H1 demotion (Plumbo live find, 12.12.2026): Framer pages
// routinely ship many <h1> (hero lines as separate h1 elements, stat
// numbers, accordion glyphs) - 11 on Plumbo - and the build gate requires
// exactly one. The heading widget tag lives in header_size (no
// header_tag is ever emitted). Keep the first h1 in document order,
// demote the rest to h2 (visuals come from typo tokens, not the tag).
// Mirrors the V4 builder rule. Saro needed no demotion (single h1).
{
  let seenH1 = false, demoted = 0;
  const visitedH1 = new Set();
  // The SEO gate counts report.seo.headings (pushed at widget creation,
  // 1:1 with heading widgets; id->source-idx via report.mapped) - demote
  // the matching entry alongside the widget or the gate stays red.
  const mappedIdxById = new Map((report.mapped || []).filter(m => m && m.id && m.to === 'heading').map(m => [m.id, m.idx]));
  const demoteH1 = (el) => {
    if (!el || visitedH1.has(el)) return;
    visitedH1.add(el);
    if (el.widgetType === 'heading' && el.settings?.header_size === 'h1') {
      if (seenH1) {
        el.settings.header_size = 'h2';
        demoted++;
        const srcIdx = mappedIdxById.get(el.id);
        const entry = srcIdx !== undefined
          ? (report.seo.headings || []).find(h => h.idx === srcIdx && h.level === 1)
          : (report.seo.headings || []).find(h => h.level === 1 && h.text === normTxtSafe2(el.settings?.title).slice(0, 60));
        if (entry) entry.level = 2;
        report.fallbacks.push(`seo-h1 demote ${el.id}: extra h1 ("${normTxtSafe2(el.settings?.title).slice(0, 32)}") demoted to h2 (exactly-one-h1 gate)`);
      } else seenH1 = true;
    }
    for (const c of el.elements || []) demoteH1(c);
  };
  const normTxtSafe2 = (v) => String(v || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;?|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
  for (const r of topLevel) demoteH1(r);
}
// Duplicate media widgets (Plumbo live find, 12.12.2026): breakpoint
// variant copies of the same image (same attachment) render side by
// side in collage sections when their hide_* settings miss the second
// copy. Drop the later widget when desktop rects overlap >60% of the
// smaller rect (source rects via report.mapped id->idx + samples).
{
  const idxByIdM = new Map((report.mapped || []).filter(m => m && m.id && m.to === 'image').map(m => [m.id, m.idx]));
  const rectOfM = (el) => { const idx = idxByIdM.get(el.id); if (idx === undefined) return null; const r = sampleAt(idx,'desktop')?.rect; return (r && r.w > 4 && r.h > 4) ? r : null; };
  const urlKeyM = (el) => { const im = el.settings?.image; if (!im) return null; return im.id != null ? 'id:' + im.id : (im.url || null); };
  const dropsM = new Set();
  const seenMedia = [];
  const rectlessByKey = new Map();
  const visitedM = new Set();
  const parentM = new Map();
  const collectMedia = (el, hiddenAtDesktop = false, parentEl = null) => {
    if (!el || visitedM.has(el)) return;
    visitedM.add(el);
    if (parentEl) parentM.set(el, parentEl);
    // Responsive variant copies inside a hide_desktop subtree are
    // intentional (they render at tablet/mobile): never drop them
    // (r72: chocolate insight-card avatars vanished at 390px - their
    // mobile copies are rect-less at desktop but correctly hidden
    // there via ancestor hide_desktop). Only UNhidden rect-less copies
    // are the Plumbo collage strays this pass exists to drop.
    const hiddenHere = hiddenAtDesktop || !!(el.settings && el.settings.hide_desktop);
    if (el.widgetType === 'image' && !hiddenHere) {
      const key = urlKeyM(el); const r = rectOfM(el);
      if (key && !r) {
        // Rect-less at desktop = hidden-breakpoint variant copy; if a
        // visible copy of the same attachment exists it renders twice
        // side by side in collages (Plumbo live find, 12.12.2026).
        if (!rectlessByKey.has(key)) rectlessByKey.set(key, []);
        rectlessByKey.get(key).push(el);
      }
      if (key && r) {
        for (const prev of seenMedia) {
          if (prev.key !== key) continue;
          const ix = Math.max(0, Math.min(r.x + r.w, prev.r.x + prev.r.w) - Math.max(r.x, prev.r.x));
          const iy = Math.max(0, Math.min(r.y + r.h, prev.r.y + prev.r.h) - Math.max(r.y, prev.r.y));
          const inter = ix * iy, smaller = Math.min(r.w * r.h, prev.r.w * prev.r.h);
          if (smaller > 0 && inter / smaller > 0.6) {
            dropsM.add(el);
            report.fallbacks.push(`duplicate media widget ${el.id} dropped (same attachment, desktop rects overlap ${Math.round(inter / smaller * 100)}%)`);
            break;
          }
        }
        if (!dropsM.has(el)) seenMedia.push({key, r, el});
      }
    }
    for (const c of el.elements || []) collectMedia(c, hiddenHere, el);
  };
  for (const r of topLevel) collectMedia(r);
  // Rect-less variant copies drop when the attachment is already rendered
  // visibly at desktop (>= 1 visible copy): slider tracks repeat the same
  // attachment once per card clone, so exactly-one never fired for the
  // mobile track (Plumbo testimonials: 4 visible + 4 rect-less copies of
  // each avatar, both tracks rendered). Properly hidden variant subtrees
  // never reach rectlessByKey (hiddenHere guard above, r72 chocolate).
  const rectlessDropped = [];
  for (const [key, els] of rectlessByKey) {
    const visibleCount = seenMedia.filter(s => s.key === key).length;
    if (visibleCount < 1) continue;
    for (const el of els) {
      dropsM.add(el);
      rectlessDropped.push(el);
      report.fallbacks.push(`duplicate media widget ${el.id} dropped (rect-less variant copy of attachment already rendered visibly)`);
    }
  }
  // Rect-less variant <li> cards (slider tracks): dropping only the imgs
  // leaves the mobile track's quote/name texts rendering as a duplicate
  // row. When a dropped rect-less img sits in an <li>-mapped card whose
  // whole subtree is rect-less at desktop, drop the card element instead.
  {
    const cardDropped = new Set();
    const subtreeHasDesktopVisible = (rootEl) => {
      let vis = false;
      const seenS = new Set();
      const recS = (x) => {
        if (!x || vis || seenS.has(x)) return;
        seenS.add(x);
        if (x.widgetType && x._treeIndex !== null && x._treeIndex !== undefined) {
          const rr = sampleAt(x._treeIndex, 'desktop')?.rect;
          if (rr && rr.w > 4 && rr.h > 4) { vis = true; return; }
        }
        for (const c of x.elements || []) { recS(c); if (vis) return; }
      };
      recS(rootEl);
      return vis;
    };
    for (const el of rectlessDropped) {
      let cur = parentM.get(el);
      while (cur) {
        const ti = cur._treeIndex;
        if (ti !== null && ti !== undefined && tree[ti]?.tag === 'li') {
          if (!cardDropped.has(cur) && !subtreeHasDesktopVisible(cur)) {
            cardDropped.add(cur);
            dropsM.add(cur);
            report.fallbacks.push(`duplicate media card ${cur.id} dropped (rect-less <li> variant subtree tree ${ti} - attachment already rendered visibly)`);
          }
          break;
        }
        cur = parentM.get(cur);
      }
    }
  }
  if (dropsM.size) {
    const visitedP = new Set();
    const pruneM = (el) => { if (!el || visitedP.has(el)) return; visitedP.add(el); if (Array.isArray(el.elements)) el.elements = el.elements.filter(c => !dropsM.has(c)); for (const c of el.elements || []) pruneM(c); };
    for (const r of topLevel) pruneM(r);
  }
}
// Nested duplicate backgrounds (Plumbo testimonial photo, 12.12.2026):
// bg-lift fires independently on ancestor AND descendant containers
// (figure + inner div both lift the same img), stacking the identical
// photo twice - and when the outer box has no width pin it grows in the
// flex row, exposing the outer bg framing next to the inner one (two
// side-by-side copies of the same photo, row overflow). Drop the outer
// bg when the sole child container carries the same background, and
// inherit the child's width pin when the outer has none.
{
  const bgKeyOf = (s) => {
    const im = s?.background_image;
    if (!im) return null;
    if (im.id != null) return 'id:' + im.id;
    const u = String(im.url || '').split(/[?#]/)[0].split('/').pop().replace(/^[0-9a-f]{8}-/i, '');
    return u || null;
  };
  const fixNestedBg = (el) => {
    for (const c of el.elements || []) fixNestedBg(c);
    const s = el.settings;
    if (!s || el.elType !== 'container') return;
    const key = bgKeyOf(s);
    if (!key || (el.elements || []).length !== 1) return;
    const child = el.elements[0];
    if (child.elType !== 'container' || bgKeyOf(child.settings || {}) !== key) return;
    delete s.background_image;
    if (s.background_background === 'classic' && !s.background_color && !s.__globals__?.background_color) delete s.background_background;
    if (s.__globals__) delete s.__globals__.background_image;
    const cs = child.settings || {};
    for (const wk of ['width', 'width_tablet', 'width_mobile']) {
      if (!s[wk] && cs[wk]) s[wk] = JSON.parse(JSON.stringify(cs[wk]));
    }
    report.fallbacks.push(`nested duplicate background ${el.id}: same attachment as sole child ${child.id} - outer bg dropped, width inherited`);
  };
  for (const r of topLevel) fixNestedBg(r);
}
// Decor-layer stacking (Saro live find, 11.12.2026): Framer fixed decor
// layers carry z-index 10 in source but paint BEHIND content there
// (transforms on content wrappers create stacking contexts). Transplanted
// 1:1 into Elementor, the positioned layer paints over all static flow
// content and covers the page (fixed #f7f7f7 hero backdrop over the
// headline; elementFromPoint returned the backdrop, screenshots blank).
// Text-free fixed/absolute inset decor layers (no heading/text/nav/
// button descendants) move to z_index -1; their parent gains
// position:relative + z_index 0 (stacking context) so the layer stays
// above the parent background but below flowing content.
{
  const normTxt = (v) => String(v || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;?|&#160;/gi, ' ').trim();
  const decorHasContent = (el) => {
    let has = false;
    const seen = new Set();
    (function rec(n) {
      if (has || seen.has(n)) return;
      seen.add(n);
      const wt = n.widgetType || '';
      if (['nav-menu', 'button', 'icon-list', 'form'].includes(wt)) { has = true; return; }
      if ((wt === 'heading' || wt === 'text-editor') && normTxt(n.settings?.editor || n.settings?.title || n.settings?.text || '')) { has = true; return; }
      for (const c of n.elements || []) rec(c);
    })(el);
    return has;
  };
  const off0 = (v) => !v || (typeof v === 'object' && Number(v.size) === 0);
  let decorFixed = 0;
  const walkDecor = (el, parent) => {
    const s = el.settings || {};
    const pos = s.position;
    if (el.elType === 'container' && (pos === 'fixed' || pos === 'absolute') && off0(s._offset_x) && off0(s._offset_y) && !decorHasContent(el)) {
      const z = Number(s.z_index);
      if (pos === 'fixed' || z > 0) {
        s.z_index = -1;
        for (const bp of ['tablet', 'mobile']) if (s['z_index_' + bp] !== undefined && Number(s['z_index_' + bp]) > 0) s['z_index_' + bp] = -1;
        if (parent && parent.settings) {
          // No position:relative here: the container "position" enum is only
          // absolute|fixed (probed) - Elementor containers compute to
          // position:relative from their base CSS, so z_index 0 alone
          // establishes the stacking context.
          if (parent.settings.z_index === undefined) parent.settings.z_index = 0;
        }
        decorFixed++;
        report.fallbacks.push(`decor layer ${el.id}: text-free ${pos} layer moved behind flow content (z_index -1 + parent stacking context)`);
      }
    }
    for (const c of el.elements || []) walkDecor(c, el);
  };
  for (const r of topLevel) walkDecor(r, null);
}
for (const {built, file} of pendingSections) wf(file, JSON.stringify([built], null, 1));
wf(join(outDir,'tree.json'), JSON.stringify(topLevel, null, 1));

// SEO checks (source ids were transferred to settings._element_id in applyMotion)
const idsPresent = new Set(topLevel.flatMap(function collect(e){ return [e.id, ...(e.elements||[]).flatMap(collect)]; }));
const anchorTargets = new Set();
(function collectAnchorIds(a){ for (const e of a){ if (e.settings?._element_id) anchorTargets.add(e.settings._element_id); collectAnchorIds(e.elements||[]); } })(topLevel);
for (const href of report.seo.anchorHrefs || []) { const id = href.slice(1); if (id && !anchorTargets.has(id)) report.seo.deadAnchors.push(href); }
report.seo.deadAnchors = [...new Set(report.seo.deadAnchors)];
const h1s = report.seo.headings.filter(h=>h.level===1);
let prevLevel = 0; const skips = [];
for (const h of report.seo.headings) { if (prevLevel && h.level > prevLevel+1) skips.push(h); prevLevel = h.level; }
const seoReport = [
  `# SEO-Report (Generator)`, ``,
  `- H1-Anzahl: ${h1s.length} ${h1s.length===1?'OK':'-- GATE'} (${h1s.map(h=>`"${h.text}"`).join('; ')})`,
  `- Heading-Sprünge: ${skips.length} ${skips.map(s=>`H${s.level} "${s.text}" (tree ${s.idx})`).join('; ')}`,
  `- Bilder ohne Alt-Entscheidung: ${report.seo.imagesMissingAlt.length} ${report.seo.imagesMissingAlt.map(i=>`tree ${i.idx} ${i.src}`).join('; ')}`,
  `- Floskel-Linktexte: ${report.seo.floskelLinks.length} ${report.seo.floskelLinks.map(f=>`"${f.text}" (tree ${f.idx})`).join('; ')}`,
  `- Tote interne Anker: ${report.seo.deadAnchors.length} ${[...new Set(report.seo.deadAnchors)].join('; ')}`,
  `- Ungebundene Farben (Rohwerte): ${report.unboundColors.size} | Typo ohne Token-Bindung: ${report.unboundTypo}`,
  `- Hinweis: Meta/Schema-Vorschläge entstehen in Stufe 2/Apply (docs/seo-automation.md §4/§5) - hier nur Struktur-Gates.`,
  ``,
].join('\n');
wf(join(outDir,'seo-report.md'), seoReport);

// Ancestor-hover rules whose trigger element never got built (e.g. an item
// inside a nested-accordion) can never match - drop them from the stylesheet
// and the counts instead of shipping dead CSS. Sibling rules additionally
// drop when trigger and target are not siblings in the generated tree.
{
  const before = report.residual.entries.length;
  report.residual.entries = report.residual.entries.filter((e) => (!e.hoverAncestorClassName || taggedAncestorIdxs.has(e.ancestorIndex)) && !siblingRelationMismatch(e, genParentByTreeIdx));
  if (report.residual.entries.length !== before) {
    const reasons = {};
    for (const e of report.residual.entries) for (const r of e.reasons || []) reasons[r] = (reasons[r] || 0) + 1;
    report.residual.reasons = reasons;
  }
  report.hover.ancestor_mapped = report.residual.entries.filter((e) => (e.reasons || []).includes('ancestor-hover')).length;
  report.hover.ancestor_pruned = Math.max(0, report.hover.ancestor_captured - report.hover.ancestor_mapped);
}

// ---------- fallback grouping (P1.6, 10.12.2026) ----------
// The raw fallback list repeats the same cause per node (same image URL in
// every variant, same authored height 40x). Group by cause with counts so the
// report stays readable; the raw list remains in build-summary for machines.
function fallbackGroupKey(m) {
  const img = m.match(/^image (\S+) without attachment/);
  if (img) return `image without attachment_id: ${img[1]}`;
  const h = m.match(/authored height "([^"]+)"/);
  if (h) return `container authored height "${h[1]}" (no native height control)`;
  return m.replace(/tree \d+/g, 'tree N').replace(/"[^"]{40,}"/g, '"…"');
}
const fallbacksGrouped = (() => {
  const groups = new Map();
  for (const m of report.fallbacks) {
    const k = fallbackGroupKey(m);
    if (!groups.has(k)) groups.set(k, {cause: k, count: 0, example: m});
    groups.get(k).count++;
  }
  return [...groups.values()].sort((a,b) => b.count - a.count);
})();

wf(join(outDir,'mapping-report.md'), [
  `# Mapping-Report`, ``,
  `- Elemente gemappt: ${report.mapped.length} | Fallbacks: ${report.fallbacks.length} (${fallbacksGrouped.length} Ursachen) | Blocker: ${report.blockers.length}`,
  `- Varianten emittiert: ${report.variantsEmitted} | unterdrückt (identisch): ${report.variantsSuppressed}`,
  `- Höhen-Approximationen (height -> min_height): ${report.heightApprox.length} | Varianten-Dedupes: ${report.variantDedupes} | Single-Child-Kollapse: ${report.singleChildCollapsed}`,
  `- Inline-Styles/Classes aus Editor-Inhalten entfernt: ${report.inlineStylesRemoved}`,
  `- Fluid-Verwendungen: ${JSON.stringify(report.fluidUsages)}`,
  ``, `## Blocker`, ...report.blockers.map(b=>`- ${b}`),
  ``, `## Fallbacks (gruppiert nach Ursache)`, ...fallbacksGrouped.map(g=>`- ×${g.count} ${g.cause}  · Beispiel: ${g.example}`),
  ``, `## Unmapped/Struktur`, `- (alle Knoten wurden als container oder Widget abgebildet; Details in build-summary.json)`,
  ``,
  `## Wiederkehrende Muster (${repeats.length})`,
  ...(repeats.length
    ? repeats.slice(0,10).map(r=>`- tree ${r.parent}: ${r.count}× <${r.tag}> · Konfidenz ${r.confidence} (${r.signature.slice(0,4).join(', ')})`)
    : [`- keine Wiederholungen mit ≥3 gleichartigen Geschwistern`]),
  ``,
  `## Hover (${report.hover.mapped}/${report.hover.captured}` + (report.hover.ancestor_captured ? `, Ancestor-Hover ${report.hover.ancestor_mapped}/${report.hover.ancestor_captured}` : '') + `)`,
  ...(report.hover.captured || report.hover.ancestor_captured
    ? [
        ...(report.hover.captured ? [`- ${report.hover.mapped} Knoten mit Hover-Diff auf Elementor-Hover-Controls gemappt (Capture: ${report.hover.captured} Diffs)`] : []),
        ...(report.hover.ancestor_captured ? [`- ${report.hover.ancestor_mapped} Ancestor-/Group-Hover-Regeln als Residual-CSS emittiert (.h2e-a-tree:hover .h2e-r-tree, kein natives Control; Capture: ${report.hover.ancestor_captured}${report.hover.ancestor_pruned ? `, gestrichen (Trigger nicht gebaut/Geschwisterlage): ${report.hover.ancestor_pruned}` : ''})`] : []),
      ]
    : [`- keine Hover-Regeln in der Quelle erfasst`]),
  ``,
  `## Akkordeons (${report.accordions.length})`,
  ...(report.accordions.length
    ? report.accordions.map(a=>`- tree ${a.treeIndex}: ${a.items} Items -> nested-accordion (${a.multiple ? 'mehrere offen' : 'eines offen'})`)
    : [`- keine Akkordeon-Gruppen erkannt`]),
  ``,
  `## Residual-CSS (${report.residual.entries.length})`,
  ...(report.residual.entries.length
    ? [
        `- ${report.residual.entries.length} Elemente mit Werten ohne Elementor-Control (${Object.entries(report.residual.reasons).map(([k,v])=>`${k}: ${v}`).join(', ')})`,
        `- Ausgabe: residual.css - prepare-apply.mjs lädt sie per Post-MU-Plugin automatisch nach den Theme-Styles (Klassen projekt-scoped, keine Post-ID im CSS)`,
      ]
    : [`- keine Residual-Werte (transform/filter/backdrop-filter/blend/system-font/gradient-text)`]),
  ``,
].join('\n'));
// ---------- evidence hints (P1.9, 10.12.2026) ----------
// Text hints per section for the agent/Apply step (EziCloner buildSectionHints
// format): headings with computed type values, images with rendered size,
// buttons/links, widest flex/grid rows, font families. Capped at 60.000 chars
// with an explicit truncation note (same honesty rule as eziAiSectionHtml).
function buildEvidenceHints() {
  const lines = [];
  const fams = new Set();
  const walk = (idx, out) => {
    const n = tree[idx]; if (!n) return;
    const act = actOf(idx,'desktop'); const anchor = sampleAt(idx,'desktop');
    if (act['font-family']) fams.add(act['font-family']);
    if (/^h[1-6]$/.test(n.tag)) out.push(`Heading (${n.tag}): "${String(n.text||'').trim().slice(0,120)}" [font-size ${act['font-size']||''}, weight ${act['font-weight']||''}, family "${act['font-family']||''}"]`);
    else if (n.tag === 'img') { const r = anchor?.rect; out.push(`Image: src=${n.attrs?.src||''} alt="${n.attrs?.alt||''}" rendered=${r?Math.round(r.w)+'x'+Math.round(r.h)+'px':'?'}${n.attrs?.width?' natural='+n.attrs.width+'x'+(n.attrs?.height||''):''} object-fit=${act['object-fit']||''}`.trim()); }
    else if ((n.tag === 'a' && n.attrs?.href) || n.tag === 'button') { const t = String(n.text||'').trim(); if (t) out.push(`Button: "${t.slice(0,80)}" -> ${n.attrs?.href||''} [display ${act['display']||''}, bg ${act['background-color']||''}]`); }
    const disp = act['display'] || '';
    if ((disp === 'flex' || disp === 'grid') && (n.children||[]).length >= 2) out.push(`Columns: ${(n.children||[]).length} side by side (tree ${idx}, display ${disp})`);
    for (const c of n.children || []) walk(c, out);
  };
  roots.forEach((r, i) => {
    const out = [];
    walk(r, out);
    lines.push(`## Section ${i+1}: ${tree[r].attrs?.id || tree[r].attrs?.class || tree[r].tag}`);
    lines.push(...out.slice(0, 250));
    if (out.length > 250) lines.push(`<!-- ${out.length-250} weitere Hint-Zeilen dieser Section gekürzt -->`);
    lines.push('');
  });
  lines.push('## Fonts (Desktop-Samples)', ...[...fams].map(f => `- Loaded font family: ${f}`));
  let text = lines.join('\n');
  const LIMIT = 60000;
  if (text.length > LIMIT) { const cut = text.lastIndexOf('\n', LIMIT); text = text.slice(0, cut) + `\n<!-- evidence-hints truncated: kept ${cut} of ${text.length} characters (60k cap) -->\n`; }
  return text;
}
const evidenceHintsText = buildEvidenceHints();
wf(join(outDir,'evidence-hints.md'), evidenceHintsText);

wf(join(outDir,'motion-suggestions.md'), [
  `# Motion-Suggestions (keine Settings emittiert)`, ``,
  `Knoten mit authored transition/animation. Mapping auf WP GSAP Motion folgt Plan M3 (motion-mapping.json validiert gegen Live-Schema).`,
  ``, ...report.motion.map(m=>`- tree ${m.treeIndex} <${m.tag} class="${m.class}"> - ${m.note}`), ``,
].join('\n'));
wf(join(outDir,'motion-applied.json'), JSON.stringify(motionApplied, null, 2));
const residualCss = buildResidualCss(report.residual.entries);
if (residualCss) wf(join(outDir,'residual.css'), residualCss);
wf(join(outDir,'images-manifest.json'), JSON.stringify([...report.images.values()], null, 2));
wf(join(outDir,'nav-menus.json'), JSON.stringify(report.navMenus, null, 2));
const unusedFluid = fluidPresets.map(p=>p.id).filter(id=>!(id in report.fluidUsages));
const summary = {
  // Provenance: parallel sessions edit this generator live - record which
  // exact script version produced a tree (10.12.2026 incident: two builds
  // minutes apart diffed only because the file changed in between).
  generator_sha256: createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex'),
  generated_at: new Date().toISOString(),
  roots: roots.length, only_section: onlySection || null,
  unused_fluid_presets: unusedFluid,
  mapped: report.mapped.length, blockers: report.blockers, fallbacks: report.fallbacks.slice(0,80), fallbacks_grouped: fallbacksGrouped,
  height_approximations: report.heightApprox.length, height_approx_details: report.heightApprox.slice(0,40),
  variant_dedupes: report.variantDedupes, single_child_collapsed: report.singleChildCollapsed,
  variants_emitted: report.variantsEmitted, variants_suppressed: report.variantsSuppressed,
  fluid_usages: report.fluidUsages, unbound_colors: [...report.unboundColors], unbound_typo: report.unboundTypo,
  inline_styles_removed: report.inlineStylesRemoved,
  seo: {h1: h1s.length, heading_skips: skips.length, images_missing_alt: report.seo.imagesMissingAlt.length, floskel_links: report.seo.floskelLinks.length, dead_anchors: [...new Set(report.seo.deadAnchors)]},
  motion_suggestions: report.motion.length, motion_applied: motionApplied.length, images: report.images.size, nav_menus: report.navMenus.length, overrides_applied: report.overridesApplied.length,
  evidence_hints_chars: evidenceHintsText.length,
  repeat_candidates: repeats.length, repeats: repeats.slice(0,20),
  hover: report.hover, accordions: report.accordions,
  residual_css: {elements: report.residual.entries.length, reasons: report.residual.reasons},
  single_child_containers: (()=>{ let n=0; (function c(a){ for(const e of a){ if(e.elType==='container' && (e.elements||[]).length===1) n++; c(e.elements||[]); } })(topLevel); return n; })(),
};
wf(join(outDir,'build-summary.json'), JSON.stringify(summary, null, 2));
const typeCounts = {};
(function count(arr){ for (const e of arr){ const k = e.widgetType || e.elType; typeCounts[k]=(typeCounts[k]||0)+1; count(e.elements||[]); } })(topLevel);
console.log(`built: ${topLevel.length} top-level, types=${JSON.stringify(typeCounts)}, blockers=${report.blockers.length}, fluid=${Object.keys(report.fluidUsages).length} presets used, seo-h1=${h1s.length}`);
if (report.blockers.length || h1s.length !== 1 || report.seo.deadAnchors.length) {
  console.error('Hard gates: blockers, H1!=1 or dead anchors - see mapping-report.md / seo-report.md');
  process.exit(1);
}
