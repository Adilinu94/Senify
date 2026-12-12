#!/usr/bin/env node
/**
 * Rendered SEO/asset gate for a built Elementor page (pipeline stage 5).
 *
 * The generator's SEO report counts the TREE (H1=1 can pass while the theme
 * renders its own post-title H1 on top - More-Nutrition finding 10.12.2026).
 * This gate loads the real frontend and counts the rendered DOM:
 *  - exactly 1 <h1> (texts listed)
 *  - images: total / broken (naturalWidth 0 after a full scroll pass that
 *    triggers lazy loading) / without alt attribute (alt="" = decorative OK)
 *  - dead in-page anchors (href^="#" without a matching id)
 * Exit 1 on H1!=1, dead anchors, missing alt attributes, or broken images
 * (unless --allow-broken). Writes a JSON report.
 *
 * Auth for draft previews: set env ACCESS_TOKEN + ACCESS_NONCE from the
 * Novamira ability novamira/create-admin-access-link; the script exchanges
 * them for the one-time login URL (same flow as wp-preview-shot), then loads
 * the URL. Fallback without MCP: env WP_COOKIE (header string, e.g. from the
 * CLI Session-Token runner) is injected into the browser context directly.
 * TLS: caller sets NODE_TLS_REJECT_UNAUTHORIZED=0 for local sites.
 *
 * Usage:
 *   node check-rendered-seo.mjs <url> <out.json> [playwright-manifest.json|package.json] [chromePath|-] [--allow-broken]
 * Requires a `playwright` package resolvable from the manifest (e.g. the
 * Senify repo root package.json). Chrome path defaults to a standard install.
 */
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const args = process.argv.slice(2).filter(a => a !== '--allow-broken');
const allowBroken = process.argv.includes('--allow-broken');
const [url, outPath, toolManifest, chrome] = args;
if (!url || !outPath) {
  throw new Error('Usage: node check-rendered-seo.mjs <url> <out.json> [manifest] [chromePath|-] [--allow-broken]');
}
const {chromium} = createRequire(toolManifest && toolManifest !== '-' ? resolve(toolManifest) : import.meta.url)('playwright');
const executablePath = chrome && chrome !== '-' ? chrome : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED || '0';

const browser = await chromium.launch({executablePath, headless: true});
try {
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, ignoreHTTPSErrors: true});
  const page = await context.newPage();

  // Wiederverwendbare Sitzung (lib/admin-session.mjs): Cache oder Env-Tausch.
  let didLogin = false;
  try {
    const {getAdminLoginUrl} = await import('./lib/admin-session.mjs');
    const r = await getAdminLoginUrl({origin: new URL(url).origin, projectDir: process.env.H2E_PROJECT_DIR || null});
    if (r.loginUrl) { await page.goto(r.loginUrl, {waitUntil: 'load', timeout: 60000}); didLogin = true; }
  } catch { /* ohne Anmeldung weiter */ }
  if (!didLogin && process.env.WP_COOKIE) {
    // CLI-cookie fallback (same pattern as check-breakpoints.mjs): the
    // header string carries wordpress_logged_in_* for the target host.
    const host = new URL(url).hostname;
    for (const part of process.env.WP_COOKIE.split(';')) {
      const i = part.indexOf('=');
      if (i > 0) await context.addCookies([{name: part.slice(0, i).trim(), value: part.slice(i + 1).trim(), domain: host, path: '/'}]);
    }
  }

  const response = await page.goto(url, {waitUntil: 'load', timeout: 90000});
  const status = response?.status() ?? 0;
  // Scroll pass: trigger lazy-loaded images, then back to top.
  await page.evaluate(async () => {
    const step = Math.max(400, innerHeight / 2);
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo(0, y);
      await new Promise(r => setTimeout(r, 250));
    }
    scrollTo(0, 0);
  });
  await page.waitForTimeout(1500);
  // Force lazy images to load and await decode before measuring - otherwise
  // not-yet-loaded SVGs read as broken (naturalWidth 0 while pending).
  await page.evaluate(async () => {
    const imgs = [...document.images];
    for (const img of imgs) img.loading = 'eager';
    await Promise.allSettled(imgs.map(i => i.decode().catch(() => null)));
  });
  await page.waitForTimeout(1000);

  const data = await page.evaluate(() => {
    const h1s = [...document.querySelectorAll('h1')].map(h => h.textContent.trim());
    const imgs = [...document.images].map(i => ({
      src: (i.currentSrc || i.src || '').slice(0, 160),
      alt: i.getAttribute('alt'),
      broken: !i.complete || i.naturalWidth === 0,
    }));
    const ids = new Set([...document.querySelectorAll('[id]')].map(e => e.id));
    const deadAnchors = [...document.querySelectorAll('a[href^="#"]')]
      .map(a => a.getAttribute('href'))
      .filter(h => h && h.length > 1 && !ids.has(h.slice(1)));
    return {
      title: document.title,
      height: document.documentElement.scrollHeight,
      h1: h1s,
      headings: document.querySelectorAll('h1,h2,h3,h4,h5,h6').length,
      images: {total: imgs.length, broken: imgs.filter(i => i.broken).length, missingAlt: imgs.filter(i => i.alt === null).length},
      brokenSrcs: imgs.filter(i => i.broken).slice(0, 10).map(i => i.src),
      missingAltSrcs: imgs.filter(i => i.alt === null).slice(0, 10).map(i => i.src),
      deadAnchors: [...new Set(deadAnchors)],
    };
  });

  const report = {url, http_status: status, ...data};
  await writeFile(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  // Screenshots for the visual pair (desktop top + mobile top) - same session.
  await page.screenshot({path: outPath + '.desktop-top.png'});
  const mobile = await context.newPage();
  await mobile.setViewportSize({width: 390, height: 844});
  await mobile.goto(url, {waitUntil: 'load', timeout: 90000});
  await mobile.waitForTimeout(1500);
  await mobile.screenshot({path: outPath + '.mobile-top.png'});
  await mobile.close();

  const fails = [];
  if (status >= 400) fails.push(`HTTP ${status}`);
  if (data.h1.length !== 1) fails.push(`rendered H1 count = ${data.h1.length} (expected exactly 1; theme title + content H1?)`);
  if (data.deadAnchors.length) fails.push(`dead anchors: ${data.deadAnchors.join(', ')}`);
  if (data.images.missingAlt) fails.push(`${data.images.missingAlt} images without alt attribute`);
  if (data.images.broken && !allowBroken) fails.push(`${data.images.broken}/${data.images.total} images broken (sideload missing?)`);
  if (fails.length) { console.error('RENDERED GATE FAILED:\n' + fails.map(f => ' - ' + f).join('\n')); process.exit(1); }
  console.log('Rendered gate PASS');
} finally {
  await browser.close();
}
