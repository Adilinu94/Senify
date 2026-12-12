// h2e screenshot helper. Env: H2E_TOKEN, H2E_NONCE (novamira/create-admin-access-link).
// Usage: node shot.mjs <pageUrl> <outPrefix>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const [pageUrl, outPrefix] = process.argv.slice(2);
const token = process.env.H2E_TOKEN, nonce = process.env.H2E_NONCE;
if (!token || !nonce || !pageUrl || !outPrefix) { console.error('Usage: H2E_TOKEN=.. H2E_NONCE=.. node shot.mjs <pageUrl> <outPrefix>'); process.exit(2); }
mkdirSync(dirname(outPrefix), { recursive: true });
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true });
const page = await ctx.newPage();
await page.goto('https://hcm.local/', { waitUntil: 'domcontentloaded', timeout: 60000 });
const exchResp = await ctx.request.post('https://hcm.local/wp-json/novamira/v1/admin-access', {
  headers: { 'X-Novamira-Admin-Access-Token': token, 'X-Novamira-Admin-Access-Nonce': nonce },
  ignoreHTTPSErrors: true,
});
const exchBody = await exchResp.text();
console.log('exchange', exchResp.status(), exchBody.slice(0, 160));
const loginUrl = JSON.parse(exchBody).login_url;
if (!loginUrl) throw new Error('no login_url in exchange response');
await page.goto(loginUrl, { waitUntil: 'commit', timeout: 120000 }).catch((e) => console.log('login goto:', String(e).slice(0, 120)));
await page.waitForTimeout(3000);
const cookies = await ctx.cookies();
console.log('cookies:', cookies.map(c => c.name).join(','));
for (const vp of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'mobile', width: 390, height: 844 }]) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.goto(pageUrl, { waitUntil: 'load', timeout: 120000 });
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(2500);
  const docH = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < docH; y += 700) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(180);
  }
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(800);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1200);
  for (const f of [0, 0.25, 0.5, 0.75]) {
    const y = Math.floor(docH * f);
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(600);
    const file = `${outPrefix}-${vp.name}-${Math.round(f * 100)}.png`;
    await page.screenshot({ path: file });
    console.log('shot', file, 'docH=', docH);
  }
}
await browser.close();
