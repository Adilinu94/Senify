#!/usr/bin/env node
/**
 * V3 acceptance gates on exported Elementor data (pipeline stage 7/8).
 *
 * Counts (never estimates): html widgets, custom CSS blocks, elements with
 * CSS classes, pure vw-clamp strings in custom units, vh/svh and cq-unit
 * values, fluid var usages vs. definitions, identical responsive variants
 * (dedup candidates), unit histogram. Exits 1 when html widgets exist or
 * fluid vars are used without a :root definition (unless --warn-only).
 * Residual classes used in the tree (h2e-r-N / h2e-a-N) are checked against a
 * sibling residual.css when one exists (missing definition = gate fail);
 * without a sibling file they are only reported (WP exports have none).
 *
 * Inputs: raw _elementor_data arrays, template envelopes {content:[...]},
 * or kit global.json ({content, page_settings}). Multiple files allowed.
 * --kit-css <css-file> supplies :root --arts-fluid-preset--* definitions
 * (usually uploads/elementor/css/post-{kitId}.css).
 *
 * Usage:
 *   node check-v3-gates.mjs [--kit-css datei.css] [--warn-only]
 *                           [--fluid-active] [--fluid-exempt <reason>]
 *                           [--project <project.json>]
 *                           <data.json> [data2.json ...]
 * --fluid-exempt documents a deliberate 0-usage case (px-based source without
 * any clamp() formula, e.g. Framer exports): the gate then logs the exemption
 * instead of failing. The reason lands in the project report, not here.
 * --project reads fluid_exempt (reason string) and fluid_plugin_active from
 * project.json (r72: the exemption belongs in project config, not on the
 * command line; CLI --fluid-exempt still wins when both are present).
 */
import {readFileSync, existsSync} from 'node:fs';
import {join, dirname} from 'node:path';

const args = process.argv.slice(2);
let kitCssPath = null, warnOnly = false, fluidActive = false, fluidExempt = null, projectPath = null;
const files = [];
for (let i=0;i<args.length;i++) {
  if (args[i] === '--kit-css') kitCssPath = args[++i];
  else if (args[i] === '--warn-only') warnOnly = true;
  else if (args[i] === '--fluid-active') fluidActive = true;
  else if (args[i] === '--fluid-exempt') fluidExempt = args[++i] || '(documented in project report)';
  else if (args[i] === '--project') projectPath = args[++i];
  else files.push(args[i]);
}
if (!files.length) throw new Error('Usage: node check-v3-gates.mjs [--kit-css css] [--warn-only] [--project <project.json>] <data.json> [...]');
if (projectPath) {
  const pj = JSON.parse(readFileSync(projectPath, 'utf8').replace(/^\uFEFF/, ''));
  if (!fluidActive && pj.fluid_plugin_active === true) fluidActive = true;
  if (!fluidExempt && pj.fluid_exempt) fluidExempt = pj.fluid_exempt === true ? '(exempted in project.json)' : String(pj.fluid_exempt);
}

const definedVars = new Set();
if (kitCssPath) {
  const css = readFileSync(kitCssPath,'utf8');
  for (const m of css.matchAll(/--arts-fluid-preset--([\w-]+)\s*:/g)) definedVars.add(m[1]);
}

const PURE_VW = /^clamp\(\s*-?[\d.]+(?:px|rem|em)\s*,\s*-?[\d.]+vw\s*,\s*-?[\d.]+(?:px|rem|em)\s*\)$/;
const stats = {
  elements:0, widgets:{}, elTypes:{},
  htmlWidgets:0, customCssBlocks:0, elementsWithClass:0,
  pureVwClamps:{}, vhClamps:0, cqValues:0,
  fluidUsages:{}, units:{},
  responsiveVariantKeys:0, dedupCandidates:0,
  residualClasses:new Set(), residualTriggerClasses:new Set(),
};
let fileResidualR = new Set(), fileResidualA = new Set();
const residualErrors = [];
let residualUncoveredFiles = 0;

function noteString(s) {
  const t = s.trim();
  if (PURE_VW.test(t)) stats.pureVwClamps[t] = (stats.pureVwClamps[t]||0)+1;
  else if (/clamp\([^)]*(svh|vh)[^)]*\)/.test(t)) stats.vhClamps++;
  if (/(cqw|cqh)/.test(t)) stats.cqValues++;
  for (const m of t.matchAll(/var\(--arts-fluid-preset--([\w-]+)\)/g)) {
    stats.fluidUsages[m[1]] = (stats.fluidUsages[m[1]]||0)+1;
  }
}
function walk(node) {
  if (Array.isArray(node)) { node.forEach(walk); return; }
  if (!node || typeof node !== 'object') return;
  if (node.elType || node.widgetType || node.widget_type) {
    stats.elements++;
    if (node.elType) stats.elTypes[node.elType] = (stats.elTypes[node.elType]||0)+1;
    const wt = node.widgetType || node.widget_type;
    if (wt) { stats.widgets[wt] = (stats.widgets[wt]||0)+1; if (wt === 'html') stats.htmlWidgets++; }
  }
  if (node.settings && typeof node.settings === 'object') {
    const s = node.settings;
    for (const [k,v] of Object.entries(s)) {
      if (/custom.?css/i.test(k) && typeof v === 'string' && v.trim()) stats.customCssBlocks++;
      if ((k === '_css_classes' || k === 'css_classes') && typeof v === 'string' && v.trim()) {
        stats.elementsWithClass++;
        for (const token of v.split(/\s+/)) {
          if (token.startsWith('h2e-r-')) { fileResidualR.add(token); stats.residualClasses.add(token); }
          else if (token.startsWith('h2e-a-')) { fileResidualA.add(token); stats.residualTriggerClasses.add(token); }
        }
      }
      const m = k.match(/^(.+)_(tablet|mobile|mobile_extra|tablet_extra|laptop)$/);
      if (m) {
        stats.responsiveVariantKeys++;
        if (m[1] in s && JSON.stringify(s[m[1]]) === JSON.stringify(v)) stats.dedupCandidates++;
      }
    }
  }
  for (const v of Object.values(node)) {
    if (typeof v === 'string') noteString(v);
    else if (v && typeof v === 'object') {
      if (typeof v.unit === 'string') stats.units[v.unit] = (stats.units[v.unit]||0)+1;
      walk(v);
    }
  }
}

for (const f of files) {
  let data;
  try { data = JSON.parse(readFileSync(f,'utf8')); }
  catch(e) { console.error(`PARSE ERROR ${f}: ${e.message}`); process.exit(2); }
  fileResidualR = new Set(); fileResidualA = new Set();
  const roots = Array.isArray(data) ? data : (data.content || [data]);
  walk(roots);
  if (data.page_settings) walk(data.page_settings);
  // Residual consistency per file: classes in the tree need definitions in a
  // sibling residual.css (generator output dirs ship both side by side).
  const siblingCss = join(dirname(f), 'residual.css');
  if (existsSync(siblingCss)) {
    const css = readFileSync(siblingCss, 'utf8');
    for (const cls of [...fileResidualR, ...fileResidualA]) {
      if (!css.includes('.' + cls)) residualErrors.push(`${f}: residual class "${cls}" used in tree but not defined in ${siblingCss}`);
    }
  } else if (fileResidualR.size || fileResidualA.size) {
    residualUncoveredFiles++;
  }
}

const usedIds = Object.keys(stats.fluidUsages);
const undefinedVars = kitCssPath ? usedIds.filter(id=>!definedVars.has(id)) : [];
const unusedDefined = kitCssPath ? [...definedVars].filter(id=>!(id in stats.fluidUsages)) : [];

console.log('V3 gates');
console.log(' files:', files.join(', '));
console.log(' elements:', stats.elements, '| elTypes:', JSON.stringify(stats.elTypes));
console.log(' html widgets:', stats.htmlWidgets, stats.htmlWidgets ? '  <-- GATE FAIL' : '');
console.log(' custom-css blocks:', stats.customCssBlocks);
console.log(' elements with css classes:', stats.elementsWithClass);
const pureTotal = Object.values(stats.pureVwClamps).reduce((a,b)=>a+b,0);
console.log(' pure vw-clamp(custom) occurrences:', pureTotal, pureTotal ? `(${Object.keys(stats.pureVwClamps).length} distinct)` : '');
if (pureTotal) for (const [f,n] of Object.entries(stats.pureVwClamps).sort((a,b)=>b[1]-a[1]).slice(0,15)) console.log(`   ×${n} ${f}`);
console.log(' vh/svh clamps (legitimate exceptions):', stats.vhClamps);
console.log(' cq-unit values (legitimate exceptions):', stats.cqValues);
console.log(' fluid var usages:', Object.values(stats.fluidUsages).reduce((a,b)=>a+b,0), `(${usedIds.length} distinct)`);
if (fluidActive && usedIds.length === 0 && !fluidExempt) {
  console.log(' fluid plugin ACTIVE but 0 usages  <-- GATE FAIL (presets must be applied or the exemption documented; More-Nutrition finding 10.12.2026)');
}
if (fluidActive && usedIds.length === 0 && fluidExempt) {
  console.log(` fluid plugin ACTIVE but 0 usages  exemption documented: ${fluidExempt}`);
}
if (kitCssPath) {
  console.log(' fluid vars defined in kit css:', definedVars.size);
  console.log(' undefined fluid refs:', undefinedVars.length, undefinedVars.length ? '  <-- GATE FAIL '+undefinedVars.join(', ') : '');
  console.log(' defined but unused:', unusedDefined.length);
} else {
  console.log(' (no --kit-css: undefined fluid refs not checked)');
}
console.log(' responsive variant keys:', stats.responsiveVariantKeys, '| identical-to-base (dedup candidates):', stats.dedupCandidates);
console.log(' residual classes used:', stats.residualClasses.size, '| trigger (h2e-a) classes:', stats.residualTriggerClasses.size,
  residualErrors.length ? '  <-- GATE FAIL' : '', residualUncoveredFiles ? `(${residualUncoveredFiles} file(s) without sibling residual.css - not checked)` : '');
for (const e of residualErrors.slice(0, 10)) console.log('  ', e);
if (residualErrors.length > 10) console.log(`   ... and ${residualErrors.length - 10} more residual errors`);
console.log(' units:', JSON.stringify(stats.units));
const topWidgets = Object.entries(stats.widgets).sort((a,b)=>b[1]-a[1]).slice(0,12);
console.log(' top widgets:', JSON.stringify(topWidgets));

const fail = stats.htmlWidgets > 0 || undefinedVars.length > 0 || residualErrors.length > 0 || (fluidActive && usedIds.length === 0 && !fluidExempt);
if (fail && !warnOnly) { console.error('\nGATE FAILED'); process.exit(1); }
console.log('\nGates passed' + (warnOnly && fail ? ' (warnings only)' : ''));
