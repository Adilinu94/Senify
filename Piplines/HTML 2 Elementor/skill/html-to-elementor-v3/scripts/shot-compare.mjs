#!/usr/bin/env node
/**
 * Section screenshot comparison with tile classification (r71).
 *
 * Replaces the ad-hoc tmp-r56-shots/diff probes: parameterized by
 * inventory (section anchors from its h2 samples), source/target URLs
 * and an explicit output dir (no shared defaults - parallel sessions
 * must not overwrite each other's shots). Protocol per shot: wait for
 * fonts, force-decode images, scroll to the anchor, then wait until
 * animations settle (lib/settle.mjs) before capturing.
 *
 * Diffs are classified per region (lib/tile-classify.mjs): AA and
 * SHIFT regions are reported, UNRESOLVED regions fail the gate
 * (exit 1) and get crop pairs in <out>/crops for visual inspection.
 * The source's fixed badge element (e.g. Framer's "Made in Framer")
 * is detected in the DOM and excluded from all counts.
 *
 * Usage:
 *   node shot-compare.mjs --inventory <inv.json> --source <file|url>
 *     --target <url> --out <dir> [--widths 390,1440] [--manifest <package.json>]
 *     [--chrome <path>] [--allow-unresolved]
 */
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve, isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PNG} from 'pngjs';
import pixelmatch from 'pixelmatch';
import {loadLaunch} from './lib/browser-launcher.mjs';
import {waitForAnimationsSettled} from './lib/settle.mjs';
import {classifyDiff} from './lib/tile-classify.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const has = (name) => argv.includes('--' + name);
const inventoryPath = opt('inventory');
const sourceLoc = opt('source');
const targetLoc = opt('target');
const outDirArg = opt('out');
if (!outDirArg) throw new Error('shot-compare needs an explicit --out <dir> (no shared default - parallel sessions)');
if (!sourceLoc || !targetLoc) throw new Error('Usage: node shot-compare.mjs --inventory <inv.json> --source <file|url> --target <url> --out <dir> [--widths 390,1440] [--manifest <package.json>] [--allow-unresolved]');
const widths = String(opt('widths', '390,1440')).split(',').map(Number).filter(Boolean);
const outDir = resolve(outDirArg);
const cropsDir = join(outDir, 'crops');
mkdirSync(cropsDir, {recursive: true});
const toUrl = (loc) => /^https?:\/\//.test(loc) ? loc : pathToFileURL(resolve(loc)).href;
const inv = inventoryPath && existsSync(inventoryPath) ? JSON.parse(await readFile(inventoryPath, 'utf8')) : null;

// Section anchors from inventory h2 samples (text + y per width).
function anchorsFor(width) {
  if (!inv?.tree) return [{name: 'top', text: null, y: 0}];
  const rows = [];
  for (let i = 0; i < inv.tree.length; i++) {
    const n = inv.tree[i];
    if (n.tag !== 'h2') continue;
    const rect = inv.samples?.[String(width)]?.[i]?.rect;
    const text = String(n.text || '').replace(/\s+/g, ' ').trim();
    if (rect && rect.w > 0 && rect.h > 0 && text) rows.push({text, y: rect.y});
  }
  rows.sort((a, b) => a.y - b.y);
  const picked = rows.slice(0, 12);
  return picked.length ? picked.map((r, i) => ({name: 's' + i + '-' + r.text.slice(0, 18).replace(/[^a-z0-9]+/gi, '-'), text: r.text, y: r.y})) : [{name: 'top', text: null, y: 0}];
}

const launch = loadLaunch({toolManifest: opt('manifest') ? resolve(opt('manifest')) : null, callerUrl: import.meta.url});
const browser = await launch({executablePath: opt('chrome') || undefined, headless: true, args: ['--ignore-certificate-errors', '--allow-file-access-from-files', '--disable-background-timer-throttling']});

function cropPair(src, tgt, x0, y0, x1, y1, file) {
  const w = x1 - x0, h = y1 - y0;
  const pair = new PNG({width: w, height: h * 2 + 8});
  pair.data.fill(255);
  const put = (png, dy) => {
    for (let y = 0; y < h; y++) {
      const s = ((y0 + y) * png.width + x0) * 4;
      png.data.copy(pair.data, (dy + y) * w * 4, s, s + w * 4);
    }
  };
  put(src, 0); put(tgt, h + 8);
  writeFileSync(file, PNG.sync.write(pair));
}

const report = {sections: [], badgeRects: {}};
let failed = false;
try {
  for (const width of widths) {
    const page = await browser.newPage();
    await page.setViewport({width, height: 1900, deviceScaleFactor: 1});
    await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
    const anchors = anchorsFor(width);
    // Badge detection on the source at scroll 0 (fixed element).
    await page.goto(toUrl(sourceLoc), {waitUntil: 'load', timeout: 120000});
    const badgeRect = await page.evaluate(() => {
      // Smallest element whose OWN short text says "Made in Framer"
      // (ancestors match the text too - take the deepest/smallest hit).
      const els = [...document.querySelectorAll('*')].filter(e => {
        const t = (e.textContent || '').replace(/\s+/g, ' ').trim();
        return (/framer-badge|__framer-badge/.test(String(e.className || '')) && t.length <= 40) ||
          (t.length <= 40 && /made in framer/i.test(t));
      });
      let best = null;
      for (const e of els) {
        const r = e.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0 && r.width <= 400 && r.height <= 160)) continue;
        const area = r.width * r.height;
        if (!best || area < best.area) best = {area, el: e, rect: {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)}};
      }
      if (!best) return null;
      // Climb to the pill container (badge text element alone is only
      // the inner line; the painted pill is an ancestor ~170x44 -
      // intermediate wrappers may be transparent: climb through them,
      // remember the outermost PAINTING ancestor within pill bounds).
      let el = best.el, painted = null;
      for (let d = 0; d < 6 && el.parentElement; d++) {
        const p = el.parentElement;
        const pr = p.getBoundingClientRect();
        if (!(pr.width > 0 && pr.width <= 420 && pr.height > 0 && pr.height <= 200)) break;
        el = p;
        const pcs = getComputedStyle(p);
        if (/badge/i.test(String(p.className || '')) || pcs.backgroundColor !== 'rgba(0, 0, 0, 0)' || pcs.borderTopWidth !== '0px') painted = p;
      }
      const r = (painted || best.el).getBoundingClientRect();
      return {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)};
    }).catch(() => null);
    if (badgeRect) report.badgeRects[width] = badgeRect;
    for (const anchor of anchors) {
      const shots = {};
      for (const side of ['source', 'target']) {
        const reuseFile = join(outDir, `${width}-${anchor.name}-${side}.png`);
        if (has('reuse') && existsSync(reuseFile)) { shots[side] = reuseFile; continue; }
        await page.goto(toUrl(side === 'source' ? sourceLoc : targetLoc), {waitUntil: 'load', timeout: 120000});
        await page.evaluate(async () => {
          await document.fonts.ready;
          for (const img of document.images) img.loading = 'eager';
          await Promise.allSettled([...document.images].map(img => img.decode().catch(() => {})));
        });
        await page.evaluate(async (y) => {
          scrollTo(0, Math.max(0, y - 150));
        }, anchor.y);
        await page.evaluate(waitForAnimationsSettled, 4000).catch(() => {});
        // Lazy-image settle round 2 (r72): Framer swaps lazy AVIFs via
        // IntersectionObserver AFTER scroll - the pre-scroll eager/decode
        // pass misses them and the shot catches an empty box (390-s0
        // halftone missing in source, false UNRESOLVED). Re-force eager +
        // decode after scroll and poll until every image reports complete.
        await page.evaluate(async () => {
          const force = async () => {
            for (const img of document.images) img.loading = 'eager';
            await Promise.allSettled([...document.images].map(img => img.decode().catch(() => {})));
          };
          await force();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline && ![...document.images].every(i => i.complete)) {
            await new Promise(r => setTimeout(r, 150));
            await force();
          }
        }).catch(() => {});
        const file = join(outDir, `${width}-${anchor.name}-${side}.png`);
        await page.screenshot({path: file});
        shots[side] = file;
      }
      const a = PNG.sync.read(await readFile(shots.source));
      const b = PNG.sync.read(await readFile(shots.target));
      if (a.width !== b.width || a.height !== b.height) {
        report.sections.push({width, section: anchor.name, error: `size ${a.width}x${a.height} vs ${b.width}x${b.height}`});
        failed = true;
        continue;
      }
      const diff = new PNG({width: a.width, height: a.height});
      const n = pixelmatch(a.data, b.data, diff.data, a.width, a.height, {threshold: 0.1, includeAA: false});
      const excludeRects = badgeRect ? [badgeRect] : [];
      const cls = classifyDiff(a, b, diff, {excludeRects});
      const unresolved = cls.regions.filter(r => r.cls === 'UNRESOLVED' && r.diffPx >= 300);
      for (const r of cls.regions) {
        if (r.diffPx < 300) continue;
        const [x0, y0, x1, y1] = r.box;
        cropPair(a, b, x0, y0, x1, y1, join(cropsDir, `${width}-${anchor.name}-r${x0}-${y0}.png`));
      }
      if (unresolved.length && !has('allow-unresolved')) failed = true;
      report.sections.push({
        width, section: anchor.name, text: anchor.text, totalDiff: n,
        excludedBadgePx: cls.excludedPx, nonBadgeDiff: n - cls.excludedPx, regions: cls.regions,
      });
      console.log(`${width}-${anchor.name} diff=${n} badgeExcluded=${cls.excludedPx} regions=${cls.regions.length} unresolved=${unresolved.length}`);
      for (const r of cls.regions.slice(0, 6)) {
        console.log(`  [${r.box.join(',')}] px=${r.diffPx} mad0=${r.mad0} shift=${r.bestShift.join(',')} imp=${r.improvPct}% ${r.cls}`);
      }
    }
    await page.close();
  }
} finally {
  await browser.close();
}
await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 1));
console.log('report:', join(outDir, 'report.json'), failed ? 'FAIL (unresolved regions / size mismatch)' : 'PASS');
if (failed) process.exitCode = 1;
