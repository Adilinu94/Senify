import {loadLaunch} from './lib/browser-launcher.mjs';
import {waitForAnimationsSettled} from './lib/settle.mjs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, isAbsolute, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [planPath] = process.argv.slice(2);
if (!planPath) throw new Error('Usage: node compare-v3-layout.mjs <comparison-plan.json>');

const plan = JSON.parse((await readFile(planPath, 'utf8')).replace(/^\uFEFF/, ''));
const base = dirname(resolve(planPath));
const targetDir = resolve(base, plan.output || 'layout-comparison');
const fromPlan = path => isAbsolute(path) ? path : resolve(base, path);
const url = location => /^https?:\/\//.test(location) ? location : pathToFileURL(fromPlan(location)).href;
const launch = loadLaunch({toolManifest: plan.puppeteerManifest ? fromPlan(plan.puppeteerManifest) : null, callerUrl: import.meta.url});
const properties = ['display', 'font-family', 'font-size', 'font-weight', 'line-height', 'color', 'background-color',
  'padding', 'margin', 'gap', 'object-position', 'grid-template-columns', 'border-radius'];

if (!plan.source || !plan.target || !plan.viewports?.length || !Object.keys(plan.selectors ?? {}).length) {
  throw new Error('The plan needs source, target, viewports and named selector pairs.');
}

await mkdir(targetDir, {recursive: true});
const browser = await launch({
  executablePath: plan.chrome ? fromPlan(plan.chrome) : undefined,
  headless: true,
  args: [
    '--allow-file-access-from-files', '--disable-background-timer-throttling',
    ...(plan.allowLocalCertificate ? ['--ignore-certificate-errors'] : []),
  ],
});
let failed = false;
const report = {};
// Draft targets need a logged-in session: wiederverwendbare Sitzung aus
// lib/admin-session.mjs (Cache im Projektordner oder ACCESS_TOKEN/NONCE).
let adminLoginUrl = null;
if (/^https?:\/\//.test(plan.target)) {
  try {
    const {getAdminLoginUrl} = await import('./lib/admin-session.mjs');
    const r = await getAdminLoginUrl({origin: new URL(plan.target).origin, projectDir: process.env.H2E_PROJECT_DIR || null});
    adminLoginUrl = r.loginUrl;
  } catch (e) { console.error('compare: admin-access error:', e.message); }
}
try {
  for (const [width, height] of plan.viewports) {
    const label = width + 'x' + height;
    const page = await browser.newPage();
    try {
      await page.setViewport({width, height, deviceScaleFactor: 1});
      await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
      const samples = [];
      for (const [side, location] of [['source', plan.source], ['target', plan.target]]) {
        const errors = [];
        const onError = error => errors.push(String(error));
        page.on('pageerror', onError);
        if (side === 'target' && adminLoginUrl) { await page.goto(adminLoginUrl, {waitUntil: 'load'}); adminLoginUrl = null; }
        const response = await page.goto(url(location), {waitUntil: 'load'});
        const selectors = Object.fromEntries(Object.entries(plan.selectors).map(([name, pair]) => [name, pair[side] ?? pair]));
        // Standard settle protocol (r71): entrance animations finished
        // before measuring, else boxes depend on capture timing.
        await page.evaluate(waitForAnimationsSettled, 3000).catch(() => {});
        const sample = await page.evaluate(async ({selectors, properties}) => {
          await document.fonts.ready;
          // Full-page screenshots alone do not load images outside the current viewport.
          const images = [...document.images].filter(img => img.getClientRects().length > 0);
          for (const img of images) img.loading = 'eager';
          const decoded = await Promise.allSettled(images.map(img => img.decode()));
          await new Promise(requestAnimationFrame);
          const nodes = Object.fromEntries(Object.entries(selectors).map(([key, selector]) => {
            const matches = [...document.querySelectorAll(selector)];
            const el = matches[0];
            if (!el) return [key, {matches: 0}];
            const {x, y, width, height} = el.getBoundingClientRect();
            const css = getComputedStyle(el);
            return [key, {matches: matches.length, x, y, width, height,
              css: Object.fromEntries(properties.map(prop => [prop, css.getPropertyValue(prop)]))}];
          }));
          // Header anchors (r71): the fixed header root + every visible
          // link box inside it. Header defects (nav alignment, missing
          // burger/CTA) previously slipped through because only
          // h1/hero/faq anchors were tracked.
          // Per-anchor TEXT ink boxes (Range over the anchor's own text
          // nodes, leading/trailing whitespace trimmed): element boxes are
          // not comparable across implementations (source brand <a> wraps
          // icon+text, the Elementor copy wraps only the text - r71), and
          // an untrimmed range counts a trailing space the source exports
          // inside the anchor (`<a>Pricing </a>`) that CSS collapsing drops
          // in the copy - a phantom ~4px width delta with identical glyphs
          // (r72 footer probe: About, no trailing space, delta 0).
          const textRangeOf = (a) => {
            const nodes = [];
            const walker = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n.nodeValue || '').trim()) nodes.push(n);
            if (!nodes.length) return null;
            const first = nodes[0], last = nodes[nodes.length - 1];
            const lead = (first.nodeValue || '').match(/^\s*/)[0].length;
            const trail = (last.nodeValue || '').match(/\s*$/)[0].length;
            const range = document.createRange();
            range.setStart(first, lead);
            range.setEnd(last, last.nodeValue.length - trail);
            if (range.collapsed) return null;
            const r = range.getBoundingClientRect();
            return (r.width > 0 && r.height > 0) ? {x: r.x, y: r.y, width: r.width, height: r.height} : null;
          };
          const linkBoxes = (root, keepDuplicates = false) => {
            const out = {};
            const seen = {};
            for (const a of root.querySelectorAll('a')) {
              const t = (a.textContent || '').replace(/\s+/g, ' ').trim();
              if (!t) continue;
              const cs = getComputedStyle(a);
              if (cs.display === 'none' || cs.visibility === 'hidden') continue;
              const box = textRangeOf(a) || (() => {
                const r = a.getBoundingClientRect();
                return (r.width > 0 && r.height > 0) ? {x: r.x, y: r.y, width: r.width, height: r.height} : null;
              })();
              if (!box) continue;
              seen[t] = (seen[t] || 0) + 1;
              if (seen[t] > 1 && !keepDuplicates) continue;
              out[seen[t] > 1 ? `${t} #${seen[t]}` : t] = box;
            }
            return out;
          };
          const rootTexts = (el) => {
            const out = new Set();
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              const t = (n.nodeValue || '').replace(/\s+/g, ' ').trim();
              if (t) out.add(t);
            }
            return [...out];
          };
          const collectHeader = () => {
            const boxOf = (e) => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height}; };
            let best = null;
            for (const e of document.querySelectorAll('body *')) {
              const cs = getComputedStyle(e);
              if (!['fixed', 'sticky'].includes(cs.position)) continue;
              const r = e.getBoundingClientRect();
              if (!(r.y < 40 && r.width > 200 && r.height > 0 && r.height <= 400)) continue;
              const links = linkBoxes(e);
              const count = Object.keys(links).length;
              if (count < 1) continue;
              if (!best || r.height < best.root.height || count > Object.keys(best.links).length) best = {root: boxOf(e), rootKind: 'element', links, texts: rootTexts(e)};
            }
            if (!best) {
              const nav = document.querySelector('nav, header');
              if (nav) best = {root: boxOf(nav), rootKind: 'element', links: linkBoxes(nav), texts: rootTexts(nav)};
            }
            return best || {root: null, rootKind: 'element', links: {}, texts: []};
          };
          // Footer anchors (r72): same gate as header. Real <footer> when
          // present; Framer exports use plain divs, so fall back to the
          // links in the page-bottom zone (union box as root, duplicates
          // kept - footer columns repeat link names).
          const collectFooter = () => {
            for (const f of document.querySelectorAll('footer')) {
              const links = linkBoxes(f, true);
              if (Object.keys(links).length) {
                const r = f.getBoundingClientRect();
                return {root: {x: r.x, y: r.y, width: r.width, height: r.height}, rootKind: 'element', links, texts: rootTexts(f)};
              }
            }
            const docH = document.documentElement.scrollHeight;
            const zone = Math.min(2600, docH * 0.3);
            const zoneTop = docH - zone;
            const anchors = [...document.querySelectorAll('a')].filter(a => {
              const r = a.getBoundingClientRect();
              return r.width > 0 && (r.y + scrollY) >= zoneTop;
            });
            if (!anchors.length) return {root: null, rootKind: 'union', links: {}, texts: []};
            const links = {};
            const seen = {};
            for (const a of anchors) {
              const t = (a.textContent || '').replace(/\s+/g, ' ').trim();
              if (!t) continue;
              const box = textRangeOf(a);
              if (!box) continue;
              seen[t] = (seen[t] || 0) + 1;
              links[seen[t] > 1 ? `${t} #${seen[t]}` : t] = box;
            }
            if (!Object.keys(links).length) return {root: null, rootKind: 'union', links: {}, texts: []};
            // Zone texts (any element, not only anchors): a brand text the
            // generator emits as heading/container composition instead of
            // an <a> (recorded fallback) must not read as "missing".
            const texts = new Set();
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              const t = (n.nodeValue || '').replace(/\s+/g, ' ').trim();
              if (!t || !n.parentElement) continue;
              const r = n.parentElement.getBoundingClientRect();
              if (r.width > 0 && (r.y + scrollY) >= zoneTop) texts.add(t);
            }
            return {root: null, rootKind: 'union', links, texts: [...texts]};
          };
          return {nodes, scrollHeight: document.documentElement.scrollHeight,
            overflow: document.documentElement.scrollWidth - innerWidth,
            fontFaces: [...document.fonts].map(({family, weight, status}) => ({family, weight, status})),
            imageFailures: decoded.flatMap((entry, index) => entry.status === 'fulfilled' ? [] : [images[index].currentSrc]),
            header: collectHeader(),
            footer: collectFooter(),
          };
        }, {selectors, properties});
        const fullPage = plan.screenshots === 'full';
        if (plan.screenshots) await page.screenshot({path: resolve(targetDir, side + '-' + label + '.png'), fullPage});
        page.off('pageerror', onError);
        samples.push({...sample, errors, status: response?.status()});
      }

      const [source, target] = samples;
      const deltas = {};
      const findings = [];
      for (const [name, pair] of Object.entries(plan.selectors)) {
        const a = source.nodes[name];
        const b = target.nodes[name];
        if (a.matches !== 1 || b.matches !== 1) {
          findings.push({name, sourceMatches: a.matches, targetMatches: b.matches});
          continue;
        }
        const tolerance = pair.tolerance ?? plan.tolerance ?? 2;
        deltas[name] = Object.fromEntries(['x', 'y', 'width', 'height'].map(prop => [prop, Math.round((b[prop] - a[prop]) * 100) / 100]));
        if (Object.values(deltas[name]).some(delta => Math.abs(delta) > tolerance)) {
          findings.push({name, tolerance, delta: deltas[name]});
        }
      }
      const compareAnchors = (prefix, sObj, tObj, tol) => {
        const boxDelta = (a, b) => Object.fromEntries(['x', 'y', 'width', 'height'].map(prop => [prop, Math.round((b[prop] - a[prop]) * 100) / 100]));
        const unionOf = (links) => {
          const boxes = Object.values(links || {});
          if (!boxes.length) return null;
          const minX = Math.min(...boxes.map(b => b.x)), minY = Math.min(...boxes.map(b => b.y));
          return {x: minX, y: minY, width: Math.max(...boxes.map(b => b.x + b.width)) - minX, height: Math.max(...boxes.map(b => b.y + b.height)) - minY};
        };
        const sRoot = sObj?.root, tRoot = tObj?.root;
        if (sObj?.rootKind === 'union' || tObj?.rootKind === 'union') {
          // Union fallback: compare the union over COMMON links only - an
          // anchor present on one side only (brand dissolved into a
          // container composition) must not shift the root verdict.
          const common = Object.fromEntries(Object.entries(sObj?.links || {}).filter(([k]) => tObj?.links?.[k]));
          const commonT = Object.fromEntries(Object.entries(tObj?.links || {}).filter(([k]) => sObj?.links?.[k]));
          const su = unionOf(common), tu = unionOf(commonT);
          if (su && tu) {
            const d = boxDelta(su, tu);
            deltas[prefix + '-root'] = d;
            if (Object.values(d).some(v => Math.abs(v) > tol)) findings.push({name: prefix + '-root', tolerance: tol, delta: d});
          }
        } else if (sRoot && tRoot) {
          const d = boxDelta(sRoot, tRoot);
          deltas[prefix + '-root'] = d;
          if (Object.values(d).some(v => Math.abs(v) > tol)) findings.push({name: prefix + '-root', tolerance: tol, delta: d});
        } else if (sRoot) {
          findings.push({name: prefix + '-root', sourceMatches: 1, targetMatches: 0});
        }
        for (const [linkName, sBox] of Object.entries(sObj?.links || {})) {
          const tBox = tObj?.links?.[linkName];
          if (!tBox) {
            // Text present but not wrapped in an <a> on the target side:
            // structure delta, not a layout defect (generator fallbacks
            // record the dissolved link; SEO gate checks anchors).
            const base = linkName.replace(/ #\d+$/, '');
            if ((tObj?.texts || []).includes(base)) continue;
            findings.push({name: prefix + '-link:' + linkName, missing: true});
            continue;
          }
          const d = boxDelta(sBox, tBox);
          deltas[prefix + '-link:' + linkName] = d;
          if (Object.values(d).some(v => Math.abs(v) > tol)) findings.push({name: prefix + '-link:' + linkName, tolerance: tol, delta: d});
        }
      };
      if (plan.header !== false) {
        compareAnchors('header', source.header, target.header || {root: null, links: {}}, plan.headerTolerance ?? plan.tolerance ?? 2);
      }
      if (plan.footer !== false) {
        compareAnchors('footer', source.footer, target.footer || {root: null, links: {}}, plan.footerTolerance ?? plan.tolerance ?? 2);
      }
      const issues = samples.some(sample => sample.status >= 400 || sample.imageFailures.length || sample.errors.length);
      failed ||= issues || findings.length > 0 || target.overflow > Math.max(0, source.overflow);
      report[label] = {source, target, deltas, findings};
      console.log(label, findings.length + ' layout findings', 'height', source.scrollHeight + ' → ' + target.scrollHeight,
        'horizontal overflow', source.overflow + ' → ' + target.overflow, 'render issues', issues);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await writeFile(resolve(targetDir, 'report.json'), JSON.stringify(report, null, 2));
}
if (failed) process.exitCode = 1;
