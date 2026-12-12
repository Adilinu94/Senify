#!/usr/bin/env node
/**
 * V4 atomic tree gate (pipeline stage 4/5, Runde 34): static checks derived
 * from the CHOCO praxis findings (elementor-v4-atomic-builder-praxiserkenntnisse)
 * plus the $$type shapes the HCM server validator enforces (proven by probe
 * trees 11.12.2026). Exit 1 on hard errors.
 *
 * Checks:
 *  - every element carries settings.classes (gc-* global or s-* local) and
 *    every referenced s-* style exists in the element's styles object
 *    (praxis Fehler 1/8: created-but-unassigned or empty global classes);
 *  - font-family values are global-font-variable or $$type font-family
 *    literals (plain $$type:'string' is invalid_value server-side);
 *  - font-weight inside the schema enum (100..900 step 100/named);
 *  - border-width uses border-width-v2 (sides), never bare size/border-width;
 *  - e-paragraph/e-heading/e-button text has no block <p> wrapper
 *    (praxis Fehler 4: double-<p> rendering);
 *  - e-image carries a positive attachment id or an absolute URL
 *    (praxis Fehler 5: id without url/null shape);
 *  - exactly one h1 tag; reports variable-bound color/font share.
 *
 * Usage: node check-v4-tree.mjs <tree-v4.json>
 */
import {readFileSync} from 'node:fs';

const treePath = process.argv[2];
if (!treePath) throw new Error('Usage: node check-v4-tree.mjs <tree-v4.json>');
const roots = JSON.parse(readFileSync(treePath, 'utf8'));
if (!Array.isArray(roots)) throw new Error('tree-v4.json is not an array');

const FW_ENUM = new Set(['100', '200', '300', '400', '500', '600', '700', '800', '900', 'normal', 'bold', 'bolder', 'lighter']);
const errors = [];
const warnings = [];
const counts = {};
let h1 = 0, varColors = 0, litColors = 0, varFonts = 0, litFonts = 0;

function walk(els, path) {
  for (const [i, el] of (els || []).entries()) {
    const p = `${path}[${i}]`;
    const type = el.widgetType || el.elType || '?';
    counts[type] = (counts[type] || 0) + 1;
    const classes = el.settings?.classes?.value;
    if (!Array.isArray(classes) || !classes.length) errors.push(`${p} ${type}: empty settings.classes (unstyled element)`);
    else for (const c of classes) {
      if (String(c).startsWith('s-') && !el.styles?.[c]) errors.push(`${p} ${type}: local style ${c} referenced but not defined`);
      if (String(c).startsWith('gc-') && !/^[a-z0-9]+$/i.test(String(c).slice(3))) warnings.push(`${p} ${type}: suspicious global class id ${c}`);
    }
    for (const [sid, st] of Object.entries(el.styles || {})) {
      for (const [vi, variant] of (st.variants || []).entries()) {
        for (const [prop, val] of Object.entries(variant.props || {})) {
          if (prop === 'font-family') {
            if (val?.$$type === 'global-font-variable') varFonts++;
            else if (val?.$$type === 'font-family') litFonts++;
            else errors.push(`${p} ${type} ${sid} variants[${vi}].font-family: $$type ${val?.$$type} not allowed (use global-font-variable or font-family)`);
          }
          if (prop === 'font-weight' && !FW_ENUM.has(String(val?.value))) errors.push(`${p} ${type} ${sid} variants[${vi}].font-weight: ${val?.value} outside schema enum`);
          if (prop === 'border-width' && val?.$$type !== 'border-width-v2') errors.push(`${p} ${type} ${sid} variants[${vi}].border-width: $$type ${val?.$$type} (expected border-width-v2)`);
          if (val?.$$type === 'color') litColors++;
          if (val?.$$type === 'global-color-variable') varColors++;
        }
      }
    }
    const textVal = el.settings?.title?.value ?? el.settings?.paragraph?.value ?? el.settings?.text?.value;
    if (typeof textVal === 'string' && /^\s*<p[\s>]/i.test(textVal)) errors.push(`${p} ${type}: text content wrapped in <p> (double-<p> rendering)`);
    if (el.widgetType === 'e-image') {
      const v = el.settings?.image?.value;
      const attId = v?.src?.value?.id?.value ?? v?.id;
      const url = v?.url ?? v?.src?.value?.url?.value;
      if (!(Number(attId) > 0) && !(typeof url === 'string' && /^https?:/.test(url))) errors.push(`${p} e-image: neither positive attachment id nor absolute URL`);
    }
    if (el.widgetType === 'e-heading' && el.settings?.tag?.value === 'h1') h1++;
    walk(el.elements, `${p}.elements`);
  }
}
walk(roots, 'root');

if (h1 !== 1) errors.push(`expected exactly 1 h1 tag, found ${h1}`);
console.log(`types: ${JSON.stringify(counts)}`);
console.log(`colors: ${varColors} variable-bound, ${litColors} literal | fonts: ${varFonts} variable, ${litFonts} literal`);
for (const w of warnings.slice(0, 10)) console.log(`WARN ${w}`);
for (const e of errors.slice(0, 30)) console.log(`ERROR ${e}`);
if (errors.length > 30) console.log(`... and ${errors.length - 30} more errors`);
console.log(errors.length ? `V4 TREE GATE FAIL (${errors.length} errors)` : 'V4 TREE GATE PASS');
process.exit(errors.length ? 1 : 0);
