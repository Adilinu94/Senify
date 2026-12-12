// Generic nav geometry probe: all nav-menu widgets + header containers.
import { chromium } from 'playwright';
const token = process.env.H2E_TOKEN, nonce = process.env.H2E_NONCE;
const url = process.argv[2] || 'https://hcm.local/?page_id=4786';
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true });
const page = await ctx.newPage();
await page.goto('https://hcm.local/', { waitUntil: 'domcontentloaded', timeout: 60000 });
const exch = await ctx.request.post('https://hcm.local/wp-json/novamira/v1/admin-access', {
  headers: { 'X-Novamira-Admin-Access-Token': token, 'X-Novamira-Admin-Access-Nonce': nonce }, ignoreHTTPSErrors: true,
});
const body = JSON.parse(await exch.text());
await page.goto(body.login_url, { waitUntil: 'commit', timeout: 120000 }).catch(() => {});
await page.waitForTimeout(2000);
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForTimeout(2000);
const res = await page.evaluate(() => {
  const info = (el) => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return { id: el.dataset.id || '?', x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), disp: cs.display, vis: cs.visibility, text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) };
  };
  const navs = [...document.querySelectorAll('.elementor-widget-nav-menu')].map(info);
  const main = document.querySelector('.elementor-element-492ab00');
  let chain = [];
  let cur = main;
  for (let i = 0; i < 5 && cur; i++) { chain.push(info(cur)); cur = cur.parentElement; }
  return { navs: navs.slice(0, 6), chain };
});
console.log(JSON.stringify(res, null, 1).slice(0, 2800));
await browser.close();
