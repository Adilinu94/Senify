#!/usr/bin/env node
/**
 * Zentrales Messwerkzeug (Pipeline Punkt 1): Quelle und Ziel in allen
 * Ansichten gegeneinander messen, je Abschnitt.
 *
 * Ersetzt die verstreuten Wegwerf-Messungen: Ein Lauf misst Hoehen je
 * Abschnitt (Anker-Ueberschriften), GesamtHoehe, Overflow, H1 und macht
 * Bildpaare je Abschnitt. Ausgabe: Tabelle je Ansicht + report.json.
 *
 * Ansichten kommen aus project.json (`viewports`), nicht aus CLI-Defaults.
 * Draft-Ziele: Admin-Sitzung aus Cache (.admin-session.json) oder
 * ACCESS_TOKEN/ACCESS_NONCE (lib/admin-session.mjs) - ein Link pro Sitzung.
 *
 * Usage:
 *   node verify-compare.mjs --project <projectDir> --source <file|url>
 *     --target <url> --out <dir> [--manifest <package.json>] [--chrome <path>]
 *     [--anchors-datei <anchors.json>] [--no-shots]
 * Exit 1 bei Hoehen-Drift > Toleranz (Standard 120px je Abschnitt) oder
 * Overflow oder H1 != 1 (mit --warn-only nur Warnung).
 */
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join, resolve, isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadLaunch} from './lib/browser-launcher.mjs';
import {viewportsFromProject, warnIfMismatch} from './lib/viewports.mjs';
import {getAdminLoginUrl} from './lib/admin-session.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const has = (name) => argv.includes('--' + name);
const projectDir = opt('project') ? resolve(opt('project')) : null;
const sourceLoc = opt('source');
const targetLoc = opt('target');
const outDirArg = opt('out');
if (!projectDir || !sourceLoc || !targetLoc || !outDirArg) {
  throw new Error('Usage: node verify-compare.mjs --project <dir> --source <file|url> --target <url> --out <dir> [--manifest <package.json>] [--anchors-datei <anchors.json>] [--warn-only]');
}
const project = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
const viewports = viewportsFromProject(project);
const cliWidths = opt('widths') ? String(opt('widths')).split(',').map(Number).filter(Boolean) : null;
const mismatch = warnIfMismatch(viewports, cliWidths);
if (mismatch) console.error('[verify-compare] WARNUNG ' + mismatch);
const tolerance = Number(opt('tolerance', '120')) || 120;
const outDir = resolve(outDirArg);
await mkdir(outDir, {recursive: true});
const toUrl = (loc) => /^https?:\/\//.test(loc) ? loc : pathToFileURL(isAbsolute(loc) ? loc : resolve(projectDir, loc)).href;

// Anker: aus Inventar (h2+h1) oder Datei mit {name, textPruefix}
async function loadAnchors() {
  const f = opt('anchors-datei');
  if (f) {
    const j = JSON.parse(await readFile(isAbsolute(f) ? f : resolve(projectDir, f), 'utf8'));
    return Array.isArray(j) ? j : j.anchors;
  }
  const invPath = join(projectDir, 'inventory.json');
  if (existsSync(invPath)) {
    const inv = JSON.parse(await readFile(invPath, 'utf8'));
    const out = [];
    for (const n of inv.tree || []) {
      if (!/^h[12]$/.test(n.tag || '')) continue;
      const text = String(n.text || '').replace(/\s+/g, ' ').trim();
      if (text) out.push({name: text.slice(0, 24).toLowerCase().replace(/[^a-z0-9]+/g, '-'), prefix: text.slice(0, 28).toUpperCase()});
    }
    // Dedupe nach Praefix
    const seen = new Set();
    return out.filter(a => { if (seen.has(a.prefix)) return false; seen.add(a.prefix); return true; });
  }
  return [];
}
const anchors = await loadAnchors();
// Footer segment anchor (gen-r44): h1/h2-only anchors left the footer tail
// invisible in per-segment drifts (Servora mobile +37px below the last
// heading anchor was only visible in the total). The footer element itself
// becomes the final anchor on both sides.
if (!anchors.some(a => a.prefix === '__FOOTER__')) anchors.push({name: 'footer', prefix: '__FOOTER__'});

const launch = loadLaunch({toolManifest: opt('manifest') ? resolve(opt('manifest')) : null, callerUrl: import.meta.url});
const browser = await launch({executablePath: opt('chrome') || undefined, headless: true, args: ['--ignore-certificate-errors', '--allow-file-access-from-files', '--hide-scrollbars']});
let loginUrl = null;
if (/^https?:\/\//.test(targetLoc)) {
  try {
    const origin = new URL(targetLoc).origin;
    const r = await getAdminLoginUrl({origin, projectDir});
    loginUrl = r.loginUrl;
    if (loginUrl) console.log(`[verify-compare] Admin-Sitzung: ${r.source}`);
  } catch (e) { console.error('[verify-compare] Admin-Tausch fehlgeschlagen:', e.message); }
}
async function openSide(page, side) {
  if (side === 'target' && loginUrl) {
    await page.goto(loginUrl, {waitUntil: 'load', timeout: 60000}).catch(() => {});
    loginUrl = null;
  }
  await page.goto(toUrl(side === 'source' ? sourceLoc : targetLoc), {waitUntil: 'load', timeout: 120000});
  if (side === 'target') {
    // 404/theme-chrome abort (gen-r44): an anonymous fetch of a draft renders
    // the theme 404 - measuring it produced absurd deltas that looked like
    // target render failures (Servora 2072 after a consumed one-time session,
    // 12.12.2026). Fail loud with the remedy instead of reporting garbage.
    const themed = await page.evaluate(() => document.body.classList.contains('error404') || !!document.querySelector('.entry-title, .elementor-location-header')).catch(() => false);
    if (themed) throw new Error('Ziel rendert Theme-404/Chrome (error404/entry-title) - Draft-Sitzung fehlt oder ist verbraucht. Session mit scripts/refresh-admin-session.mjs erneuern und erneut laufen lassen. Kein Messwert erzeugt.');
    // Admin bar ausblenden (gen-r44): die eingeloggte Zielseite traegt die
    // WP-Adminleiste (+32px, mobil +46px) in every Messung und jedem
    // Beleg-Screenshot - ein konstanter Offset, der echte Deltas verdeckt.
    await page.evaluate(() => {
      const st = document.createElement('style');
      st.textContent = '#wpadminbar{display:none!important}html{margin-top:0!important}';
      document.head.appendChild(st);
    }).catch(() => {});
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
    const imgs = [...document.images].filter(i => i.getClientRects().length);
    for (const i of imgs) i.loading = 'eager';
    await Promise.allSettled(imgs.map(i => i.decode().catch(() => null)));
  }).catch(() => {});
}
const measure = (page) => page.evaluate((prefixes) => {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toUpperCase();
  const hits = {};
  for (const el of [...document.querySelectorAll('h1,h2')]) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    const txt = norm(el.textContent);
    for (const p of prefixes) {
      const up = p.toUpperCase();
      if (txt.startsWith(up) && !(up in hits)) hits[up] = {y: Math.round(r.y + scrollY), h: Math.round(r.height)};
    }
  }
  if (prefixes.includes('__FOOTER__') && !('__FOOTER__' in hits)) {
    const f = document.querySelector('footer, [role="contentinfo"], .elementor-location-footer');
    const fr = f?.getBoundingClientRect();
    if (fr && fr.height) hits['__FOOTER__'] = {y: Math.round(fr.y + scrollY), h: Math.round(fr.height)};
  }
  return {
    height: document.documentElement.scrollHeight,
    overflowX: document.documentElement.scrollWidth - innerWidth,
    h1s: [...document.querySelectorAll('h1')].map(h => h.textContent.trim()).filter(Boolean),
    anchors: hits,
  };
}, anchors.map(a => a.prefix));

const report = {project: project.project || projectDir, tolerance, viewports: {}, verdict: 'PASS'};
let failed = false;
try {
  for (const vp of viewports) {
    const pages = {};
    const info = {};
    for (const side of ['source', 'target']) {
      const page = await browser.newPage();
      await page.setViewport({width: vp.width, height: vp.height, deviceScaleFactor: 1});
      await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
      await openSide(page, side);
      pages[side] = page;
      info[side] = await measure(page);
    }
    // Segment-Drift je Anker (Abstand zum naechsten Anker)
    const order = anchors.map(a => a.prefix.toUpperCase());
    const drifts = [];
    for (let i = 0; i < order.length; i++) {
      const s = info.source.anchors[order[i]], t = info.target.anchors[order[i]];
      if (!s || !t) continue;
      const sNext = order[i + 1] && info.source.anchors[order[i + 1]] ? info.source.anchors[order[i + 1]].y : info.source.height;
      const tNext = order[i + 1] && info.target.anchors[order[i + 1]] ? info.target.anchors[order[i + 1]].y : info.target.height;
      const d = (tNext - t.y) - (sNext - s.y);
      if (Math.abs(d) > tolerance) drifts.push({anchor: order[i].slice(0, 30), delta: d});
    }
    drifts.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const row = {
      width: vp.width, label: vp.label,
      sourceHeight: info.source.height, targetHeight: info.target.height,
      heightDelta: info.target.height - info.source.height,
      overflowX: info.target.overflowX, h1s: info.target.h1s,
      segmentDrifts: drifts.slice(0, 8),
      verdict: (info.target.h1s.length === 1 && info.target.overflowX === 0 && Math.abs(info.target.height - info.source.height) <= tolerance * 2 && drifts.length === 0) ? 'PASS' : 'FAIL',
    };
    if (row.verdict === 'FAIL') failed = true;
    report.viewports[vp.label] = {source: info.source, target: info.target, row};
    console.log(`${vp.label} ${vp.width}px: Quelle ${row.sourceHeight}px, Ziel ${row.targetHeight}px (Delta ${row.heightDelta >= 0 ? '+' : ''}${row.heightDelta}), Overflow ${row.overflowX}, H1 ${row.h1s.length} -> ${row.verdict}`);
    for (const d of row.segmentDrifts) console.log(`  Drift ${d.delta >= 0 ? '+' : ''}${d.delta}px nach "${d.anchor}"`);
    if (!has('no-shots')) {
      for (let i = 0; i < order.length; i++) {
        const slug = order[i].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
        const name = `s${String(i).padStart(2, '0')}-${slug}`;
        for (const side of ['source', 'target']) {
          const hit = info[side].anchors[order[i]];
          const y = hit ? Math.max(0, hit.y - 140) : 0;
          await pages[side].evaluate((yy) => window.scrollTo(0, yy), y).catch(() => {});
          await new Promise(r => setTimeout(r, 300));
          await pages[side].screenshot({path: join(outDir, `${vp.label}-${name}-${side}.png`)}).catch(() => {});
        }
      }
    }
    for (const p of Object.values(pages)) await p.close().catch(() => {});
  }
} finally {
  await browser.close();
  report.verdict = failed ? 'FAIL' : 'PASS';
  await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(`[verify-compare] ${report.verdict} -> ${join(outDir, 'report.json')}`);
if (failed && !has('warn-only')) process.exitCode = 1;
