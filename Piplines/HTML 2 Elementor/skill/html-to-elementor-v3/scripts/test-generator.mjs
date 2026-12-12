#!/usr/bin/env node
/**
 * Generator regression battery (pipeline test step).
 *
 * For each project dir (inventory.json + tokens/ + project.json): rebuilds the
 * tree into a temp dir with build-v3-tree.mjs and asserts the invariants that
 * past real runs violated:
 *   1. build exits 0 with 0 blockers and exactly 1 H1;
 *   2. every heading visible in the source inventory (any breakpoint sample)
 *      appears as a heading widget in the built tree (text-set comparison) -
 *      catches ancestor-collapse bugs (curevanta run: <a> cards swallowed h3s);
 *   3. every non-SVG media source from images-manifest.json appears in the
 *      built tree (image widget / background_image / hosted_url / form none).
 * Prints PASS/FAIL per project and per assertion; exits 1 on any failure.
 * NOTE: build-v3-tree.mjs rewrites project.json in place (normalization) -
 * that is the generator's existing behaviour, also in the battery.
 *
 * Usage:
 *   node test-generator.mjs <projectDir> [<projectDir> ...]
 */
import {readFileSync, existsSync, mkdtempSync, rmSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';

const generator = join(dirname(fileURLToPath(import.meta.url)), 'build-v3-tree.mjs');
// Alphanumeric-only concatenation: heading titles may split letters into
// per-letter spans ("<span>R</span><span>u</span><span>n</span>") or lines via
// <br> - spacing/punctuation must not affect the comparison.
// Entities first: built titles carry &nbsp; where the source text holds a
// real NBSP - without decoding, the letters "nbsp" leak into the norm and a
// preserved heading reports missing (overtake h2 tree 541, 10.12.2026).
const norm = s => String(s || '').replace(/&nbsp;?|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/<br[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').toLowerCase().replace(/[^a-z0-9äöüß]/g, '');

function sourceHeadings(inv) {
  const texts = new Set();
  const samples = inv.samples || {};
  inv.tree.forEach((n, i) => {
    if (!/^h[1-6]$/.test(n.tag)) return;
    const t = norm(n.text);
    if (!t) return;
    let visible = true;
    const groups = Object.values(samples);
    if (groups.length) visible = groups.some(g => g[i]?.actual?.display !== 'none');
    if (visible) texts.add(t);
  });
  return texts;
}

const baseName = u => String(u || '').split(/[?#]/)[0].split('/').pop();
function treeTexts(tree) {
  const heads = new Set(), media = new Set();
  (function walk(els) {
    for (const e of els || []) {
      if (e.widgetType === 'heading') heads.add(norm(e.settings?.title));
      if (e.widgetType === 'image') media.add(baseName(e.settings?.image?.url));
      if (e.widgetType === 'video') media.add(baseName(e.settings?.hosted_url));
      const bg = e.settings?.background_image?.url;
      if (bg) media.add(baseName(bg));
      // <img> inside rich text (editor/title HTML): rewritten to attachment
      // URLs when mapped, so compare by basename like the widgets above.
      for (const html of [e.settings?.editor, e.settings?.title]) {
        if (typeof html !== 'string') continue;
        for (const m of html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/gi)) media.add(baseName(m[1]));
      }
      walk(e.elements);
    }
  })(tree);
  return {heads, media};
}

function runProject(dir) {
  const name = resolve(dir);
  const lines = [];
  const fail = (msg) => lines.push(`  FAIL ${msg}`);
  const ok = (msg) => lines.push(`  PASS ${msg}`);
  const invPath = join(dir, 'inventory.json');
  const projPath = join(dir, 'project.json');
  const tokensDir = join(dir, 'tokens');
  const missingParts = [!existsSync(invPath) && 'inventory.json', !existsSync(projPath) && 'project.json', !existsSync(tokensDir) && 'tokens/'].filter(Boolean);
  if (missingParts.length) {
    console.log(`${name}\n  SKIP incomplete project (missing: ${missingParts.join(', ')})`);
    return null;
  }
  const inv = JSON.parse(readFileSync(invPath, 'utf8'));
  const tmp = mkdtempSync(join(tmpdir(), 'h2e-test-'));
  const outDir = join(tmp, 'gen');
  let exit = 0, stderr = '';
  try {
    execFileSync(process.execPath, [generator, invPath, tokensDir, outDir, '--project', projPath], {stdio: 'pipe'});
  } catch (e) { exit = e.status ?? 1; stderr = String(e.stderr || ''); }

  const tree = existsSync(join(outDir, 'tree.json')) ? JSON.parse(readFileSync(join(outDir, 'tree.json'), 'utf8')) : null;
  const summary = existsSync(join(outDir, 'build-summary.json')) ? JSON.parse(readFileSync(join(outDir, 'build-summary.json'), 'utf8')) : {};
  const manifest = existsSync(join(outDir, 'images-manifest.json')) ? JSON.parse(readFileSync(join(outDir, 'images-manifest.json'), 'utf8')) : [];

  if (exit === 0) ok('build exit 0'); else fail(`build exit ${exit} ${stderr.slice(-300)}`);
  if ((summary.blockers || []).length === 0) ok('0 blockers'); else fail(`blockers: ${summary.blockers.join(' | ')}`);
  if (summary.seo?.h1 === 1) ok('H1 = 1'); else fail(`H1 = ${summary.seo?.h1}`);

  let allOk = exit === 0 && (summary.blockers || []).length === 0 && summary.seo?.h1 === 1;
  if (tree) {
    const {heads, media} = treeTexts(tree);
    const src = sourceHeadings(inv);
    const missing = [...src].filter(t => !heads.has(t));
    if (!missing.length) ok(`heading preservation: ${src.size}/${src.size} source headings present as heading widgets`);
    else { allOk = false; fail(`heading preservation: ${missing.length} missing - ${missing.slice(0, 6).join(' ; ')}`); }

    const mediaSrc = [...new Set(manifest.filter(m => ['image', 'background', 'video', 'inline-html-image'].includes(m.kind)).map(m => m.source))];
    // The generator emits the mapped attachment URL when project.images has
    // an attachment_id (sideloaded filename often differs from the source
    // basename, e.g. assets/partner/ahrens.webp -> .../partner-ahrens.webp,
    // 12.12.2026): accept either basename as coverage.
    let projImages = {};
    try { projImages = JSON.parse(readFileSync(projPath, 'utf8')).images || {}; } catch {}
    const missingMedia = mediaSrc.filter(s => !media.has(baseName(s)) && !(projImages[s]?.url && media.has(baseName(projImages[s].url))));
    if (!missingMedia.length) ok(`media coverage: ${mediaSrc.length}/${mediaSrc.length} manifest media in tree`);
    else { allOk = false; fail(`media coverage: ${missingMedia.length} missing - ${missingMedia.slice(0, 6).join(' ; ')}`); }

    // SVG size assertion: inline SVGs from small source rects (<300px) render
    // at the 300px default replaced size unless the generator emits explicit
    // size keys (chocolate run: seven 57px tiles exploded a card to 2100px).
    // Same markup can legitimately occur small AND large, so count per code:
    // unkeyed widgets of a code must not exceed that code's large-node count.
    const widths = Object.keys(inv.samples || {}).map(Number);
    const desktopKey = widths.length ? String(Math.max(...widths)) : null;
    const normCode = s => String(s || '').replace(/\s+/g, ' ').trim();
    const invByCode = new Map();
    if (desktopKey) {
      (inv.tree || []).forEach((n, i) => {
        const m = String(n.html || '').match(/<svg[\s\S]*?<\/svg>/);
        if (!m) return;
        const code = normCode(m[0]);
        const r = inv.samples[desktopKey]?.[i]?.rect;
        const entry = invByCode.get(code) || {small: 0, large: 0};
        if (r && r.w > 0 && r.w < 300) entry.small++; else entry.large++;
        invByCode.set(code, entry);
      });
    }
    const widgetByCode = new Map();
    (function checkSvg(els) {
      for (const e of els || []) {
        if (e.widgetType === 'wpghr-inline-svg') {
          const code = normCode(e.settings?.svg_code);
          const entry = widgetByCode.get(code) || {keyed: 0, unkeyed: 0};
          if (e.settings?._element_custom_width) entry.keyed++; else entry.unkeyed++;
          widgetByCode.set(code, entry);
        }
        checkSvg(e.elements);
      }
    })(tree);
    let svgChecked = 0, svgUndersized = 0;
    for (const [code, w] of widgetByCode) {
      const invCount = invByCode.get(code);
      if (!invCount || invCount.small === 0) continue;
      svgChecked += w.keyed + w.unkeyed;
      svgUndersized += Math.max(0, w.unkeyed - invCount.large);
    }
    if (!svgUndersized) ok(`svg sizing: ${svgChecked} small-code inline SVGs within key/large budget`);
    else { allOk = false; fail(`svg sizing: ${svgUndersized} inline SVG(s) without _element_custom_width beyond large-node budget (300px-default explosion risk)`); }

    // Overflow validity: computed overflow can be two-valued ("clip visible"
    // when overflow-x/y differ); the generator must tokenize it - the raw
    // string invalidated the whole apply at the Novamira validator
    // (MN trees 201/226, 10.12.2026). Only schema values may be emitted.
    const badOverflow = [];
    (function checkOverflow(els) {
      for (const e of els || []) {
        for (const [k, v] of Object.entries(e.settings || {})) {
          if (/^overflow(_tablet|_mobile)?$/.test(k) && !['', 'hidden', 'auto'].includes(v)) badOverflow.push(`${e.id} ${k}=${JSON.stringify(v)}`);
          if (/^wpghr_extra_overflow(_tablet|_mobile)?$/.test(k) && !['', 'clip'].includes(v)) badOverflow.push(`${e.id} ${k}=${JSON.stringify(v)}`);
        }
        checkOverflow(e.elements);
      }
    })(tree);
    if (!badOverflow.length) ok('overflow validity: all overflow values within schema');
    else { allOk = false; fail(`overflow validity: ${badOverflow.length} invalid - ${badOverflow.slice(0, 6).join(' ; ')}`); }

    // Nav hierarchy: items carry a `parent` index (dropdown sections from
    // <details>/<summary> or nested <li><ul>); parents must precede children
    // so assign-nav-menus can map them to _menu_item_menu_item_parent in one
    // pass. Flattened items (parent always null despite nested source lists)
    // render as one wrapping row instead of dropdowns (golfclub 11.12.2026).
    const navMenus = existsSync(join(outDir, 'nav-menus.json')) ? JSON.parse(readFileSync(join(outDir, 'nav-menus.json'), 'utf8')) : [];
    let navBad = 0, navChildren = 0;
    for (const menu of navMenus) {
      (menu.items || []).forEach((it, i) => {
        if (it.parent === null || it.parent === undefined) return;
        navChildren++;
        if (!Number.isInteger(it.parent) || it.parent < 0 || it.parent >= i) navBad++;
      });
    }
    if (!navBad) ok(`nav hierarchy: ${navChildren} child item(s) with valid parent indices`);
    else { allOk = false; fail(`nav hierarchy: ${navBad} item(s) with invalid parent index (must be < own index)`); }
  } else { allOk = false; fail('no tree.json produced'); }

  rmSync(tmp, {recursive: true, force: true});
  console.log(`${name}\n${lines.join('\n')}\n  => ${allOk ? 'PASS' : 'FAIL'}`);
  return allOk;
}

const dirs = process.argv.slice(2);
if (!dirs.length) throw new Error('Usage: node test-generator.mjs <projectDir> [<projectDir> ...]');
const results = dirs.map(d => ({dir: d, result: runProject(d)}));
const passed = results.filter(r => r.result === true);
const failed = results.filter(r => r.result === false);
const skipped = results.filter(r => r.result === null);
const all = failed.length === 0 && passed.length > 0;
const parts = [`${passed.length} PASS`];
if (failed.length) parts.push(`${failed.length} FAIL: ${failed.map(r => r.dir).join('; ')}`);
if (skipped.length) parts.push(`${skipped.length} SKIP (incomplete): ${skipped.map(r => r.dir).join('; ')}`);
console.log(all ? `\nBATTERY: PASS (${parts.join(', ')})` : `\nBATTERY: FAIL (${parts.join(', ')})`);
process.exit(all ? 0 : 1);
