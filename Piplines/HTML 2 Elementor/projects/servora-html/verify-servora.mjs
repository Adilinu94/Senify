import {loadLaunch} from '../../skill/html-to-elementor-v3/scripts/lib/browser-launcher.mjs';
import {mkdir, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const OUT = resolve('G:\\Senify\\Piplines\\HTML 2 Elementor\\projects\\servora-html\\verify-shots');
const SOURCE = 'G:\\Senify\\.worktrees\\webflow-to-html-2026-11-27\\Repos\\servora-html\\index.html';
const TARGET = 'https://hcm.local/?page_id=2072';
const ANCHORS = [
  'WE FIX IT.',
  'YOUR HOME,',
  'GOOD WORK SHOULD',
  'FOUR STEPS.',
  'WE’VE BUILT.',
  'FROM WORN OUT',
  'PROUDLY SERVING',
  'NUMBERS OUR',
  'LOCAL SKILLS.',
  'SKILLED HANDS.',
  'DON’T JUST TAKE',
  'YOUR HOME IS IN',
  'WE DON’T CUT',
  'WE’VE GOT ANSWERS.',
  'SMART TIPS FOR',
  'LET’S GET IT',
  'TELL US WHAT',
  'NEED A HAND?',
];
const VIEWPORTS = [
  {label: 'desktop', width: 1440, height: 1100},
  {label: 'tablet', width: 820, height: 1366},
  {label: 'mobile', width: 390, height: 844},
];
await mkdir(OUT, {recursive: true});

if (process.env.ACCESS_TOKEN && process.env.ACCESS_NONCE) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED || '0';
  const resp = await fetch('https://hcm.local/wp-json/novamira/v1/admin-access', {
    method: 'POST',
    headers: {
      'X-Novamira-Admin-Access-Token': process.env.ACCESS_TOKEN,
      'X-Novamira-Admin-Access-Nonce': process.env.ACCESS_NONCE,
    },
  });
  const body = await resp.json();
  const loginUrl = body.login_url || body.url || body.data?.login_url;
  if (loginUrl) process.env.ADMIN_LOGIN_URL = loginUrl;
}

const launch = loadLaunch({toolManifest: 'G:\\Senify\\package.json', callerUrl: import.meta.url});
const browser = await launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--ignore-certificate-errors', '--allow-file-access-from-files', '--hide-scrollbars'],
});
const report = {out: OUT, viewports: {}};
try {
  for (const vp of VIEWPORTS) {
    const pages = {};
    const info = {};
    for (const [side, url] of [['source', pathToFileURL(SOURCE).href], ['target', TARGET]]) {
      const page = await browser.newPage();
      await page.setViewport({width: vp.width, height: vp.height, deviceScaleFactor: 1});
      await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
      if (side === 'target' && process.env.ADMIN_LOGIN_URL) {
        await page.goto(process.env.ADMIN_LOGIN_URL, {waitUntil: 'load', timeout: 60000});
        delete process.env.ADMIN_LOGIN_URL;
      }
      await page.goto(url, {waitUntil: 'load', timeout: 120000});
      await page.evaluate(async () => {
        await document.fonts.ready;
        const imgs = [...document.images].filter((i) => i.getClientRects().length);
        for (const i of imgs) i.loading = 'eager';
        await Promise.allSettled(imgs.map((i) => i.decode().catch(() => null)));
        await new Promise((r) => requestAnimationFrame(r));
      }).catch(() => {});
      const data = await page.evaluate((anchors) => {
        const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toUpperCase();
        const hits = {};
        const all = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')];
        for (const el of all) {
          const txt = norm(el.textContent);
          const r = el.getBoundingClientRect();
          if (!r.height) continue;
          for (const a of anchors) {
            const aa = a.toUpperCase();
            if (txt.startsWith(aa) && !(aa in hits)) hits[aa] = {text: txt.slice(0, 80), y: Math.round(r.y + scrollY), h: Math.round(r.height)};
          }
        }
        const textHit = (needle) => {
          const n = needle.toUpperCase();
          for (const el of [...document.querySelectorAll('h1,h2,h3,h4,p,span,li,a,button')]) {
            if (norm(el.textContent).startsWith(n)) {
              const r = el.getBoundingClientRect();
              if (r.height) return {text: norm(el.textContent).slice(0, 80), y: Math.round(r.y + scrollY)};
            }
          }
          return null;
        };
        return {
          height: document.documentElement.scrollHeight,
          width: document.documentElement.scrollWidth,
          anchors: hits,
          needleHero: textHit('WE FIX IT.'),
          needleServices: textHit('YOUR HOME,'),
          needleFaq: textHit('WE’VE GOT ANSWERS.'),
          needleProcess: textHit('FOUR STEPS.'),
          needleForm: textHit('TELL US WHAT'),
          overflowX: document.documentElement.scrollWidth - innerWidth,
          h1s: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()).filter(Boolean),
        };
      }, ANCHORS);
      pages[side] = page;
      info[side] = data;
      console.log(vp.label, side, 'height', data.height, 'overflowX', data.overflowX, 'anchors', Object.keys(data.anchors).length, '/', ANCHORS.length);
    }
    report.viewports[vp.label] = {source: info.source, target: info.target};
    for (const [i, a] of ANCHORS.entries()) {
      const slug = a.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28);
      const name = `s${String(i).padStart(2, '0')}-${slug}`;
      for (const side of ['source', 'target']) {
        const hit = info[side].anchors[a.toUpperCase()];
        const y = hit ? Math.max(0, hit.y - 140) : 0;
        await pages[side].evaluate((yy) => window.scrollTo(0, yy), y).catch(() => {});
        await new Promise((r) => setTimeout(r, 350));
        await pages[side].screenshot({path: join(OUT, `${vp.label}-${name}-${side}.png`)});
      }
    }
    for (const page of Object.values(pages)) await page.close();
  }
} finally {
  await browser.close();
  await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
}
console.log('done', OUT);
