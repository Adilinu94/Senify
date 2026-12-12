#!/usr/bin/env node
/**
 * Combined QA for an applied Elementor page (12.12.2026): ONE admin-access
 * exchange (token+nonce from novamira/create-admin-access-link) drives
 *  - the rendered SEO gate (exactly 1 h1, broken images, missing alt,
 *    dead anchors - same checks as check-rendered-seo.mjs),
 *  - band screenshots (desktop/mobile, like shot.mjs),
 *  - a blank-frame suspect check per screenshot (tiny file = stale-CSS
 *    race right after Apply; retry after settle instead of debugging),
 *  - nav widget geometry (rects of .elementor-widget-nav-menu).
 * Previously each of shot/probe/gate needed its own one-time link.
 *
 * Usage: H2E_TOKEN=.. H2E_NONCE=.. node qa-verify.mjs <url> <outDir>
 * Writes <outDir>/qa-report.json + screenshots. Exit 1 on gate failure.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [url, outDir] = process.argv.slice(2);
const token = process.env.H2E_TOKEN || process.env.ACCESS_TOKEN;
const nonce = process.env.H2E_NONCE || process.env.ACCESS_NONCE;
if (!url || !outDir || !token || !nonce) {
  console.error('Usage: H2E_TOKEN=.. H2E_NONCE=.. node qa-verify.mjs <pageUrl> <outDir>');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const origin = new URL(url).origin;
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true });
const page = await ctx.newPage();
await page.goto(origin + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
const exchResp = await ctx.request.post(origin + '/wp-json/novamira/v1/admin-access', {
  headers: { 'X-Novamira-Admin-Access-Token': token, 'X-Novamira-Admin-Access-Nonce': nonce },
  ignoreHTTPSErrors: true,
});
const exchBody = JSON.parse(await exchResp.text());
if (!exchBody.login_url) throw new Error('no login_url in exchange response');
await page.goto(exchBody.login_url, { waitUntil: 'commit', timeout: 120000 }).catch(() => {});
await page.waitForTimeout(2500);

// --- rendered gate (desktop, full scroll pass for lazy images) ---
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.evaluate(() => document.fonts.ready).catch(() => {});
await page.waitForTimeout(2000);
const docH = await page.evaluate(() => document.documentElement.scrollHeight);
for (let y = 0; y < docH; y += 700) {
  await page.evaluate((yy) => window.scrollTo(0, yy), y);
  await page.waitForTimeout(150);
}
await page.waitForTimeout(1200);
const gate = await page.evaluate(() => {
  const h1s = [...document.querySelectorAll('h1')].map(h => (h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80));
  const imgs = [...document.querySelectorAll('img')];
  const broken = imgs.filter(i => i.complete && i.naturalWidth === 0).map(i => i.getAttribute('src') || '');
  const missingAlt = imgs.filter(i => !i.hasAttribute('alt')).map(i => i.getAttribute('src') || '');
  const ids = new Set([...document.querySelectorAll('[id]')].map(e => e.id));
  const dead = [...document.querySelectorAll('a[href^="#"]')]
    .map(a => a.getAttribute('href'))
    .filter(h => h.length > 1 && !ids.has(decodeURIComponent(h.slice(1))));
  const navs = [...document.querySelectorAll('.elementor-widget-nav-menu')].slice(0, 6).map(el => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.id || '?', x: Math.round(r.x + window.scrollX), y: Math.round(r.y + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) };
  });
  return {
    title: document.title,
    height: document.documentElement.scrollHeight,
    h1: h1s,
    images: { total: imgs.length, broken: broken.length, missingAlt: missingAlt.length },
    brokenSrcs: broken.slice(0, 10),
    missingAltSrcs: missingAlt.slice(0, 10),
    deadAnchors: [...new Set(dead)].slice(0, 10),
    navWidgets: navs,
  };
});

// --- band screenshots (desktop + mobile) with blank suspects ---
const shots = [];
async function shootBand(vp) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(2000);
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < h; y += 700) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(150); }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1000);
  for (const f of [0, 0.25, 0.5, 0.75]) {
    const y = Math.floor(h * f);
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(500);
    const file = join(outDir, `qa-${vp.name}-${Math.round(f * 100)}.png`);
    await page.screenshot({ path: file });
    const bytes = statSync(file).size;
    shots.push({ file, bytes, blankSuspect: bytes < 8000 });
  }
}
await shootBand({ name: 'desktop', width: 1440, height: 1000 });
await shootBand({ name: 'mobile', width: 390, height: 844 });
await browser.close();

const gatePass = gate.h1.length === 1 && gate.images.broken === 0 && gate.images.missingAlt === 0 && gate.deadAnchors.length === 0;
const report = { url, gatePass, gate, shots, blankSuspects: shots.filter(s => s.blankSuspect).map(s => s.file) };
writeFileSync(join(outDir, 'qa-report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ gatePass, h1: gate.h1, height: gate.height, images: gate.images, deadAnchors: gate.deadAnchors.length, blankSuspects: report.blankSuspects.length, shots: shots.length }, null, 1));
if (report.blankSuspects.length) console.log('WARNING blank-suspect shots (stale CSS race?): re-shoot after a settle pause:', report.blankSuspects.join(', '));
console.log('report:', join(outDir, 'qa-report.json'));
process.exit(gatePass ? 0 : 1);
