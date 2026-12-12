// Segment-drift probe (Runde 43, promoted from temp diagnostics):
// scroll-union heading positions on source and target at one viewport,
// aligned by normalized heading text; prints jumps >= 80px or drift >= 400px.
// Usage: node probe-drift.mjs <width> <sourceUrlOrPath> <targetUrl>
// Auth for draft targets via WP_COOKIE env (same pattern as check-*.mjs).
import {createRequire} from 'node:module';
const {chromium} = createRequire('G:/Senify/package.json')('playwright');
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const [WIDTH, SRC, TGT] = [parseInt(process.argv[2], 10), process.argv[3], process.argv[4]];
const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/\s+\./g, '.');
async function collect(p, url) {
  await p.goto(url, {waitUntil: 'networkidle', timeout: 180000}).catch(() => {});
  await p.waitForTimeout(2000);
  return await p.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const seen = new Map();
    const grab = () => {
      for (const e of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        if (r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden') seen.set(e, Math.round(r.top + window.scrollY));
      }
    };
    grab();
    const Hdoc = document.documentElement.scrollHeight;
    for (let y = 0; y < Hdoc; y += 600) { window.scrollTo(0, y); await sleep(220); grab(); }
    window.scrollTo(0, 0);
    await sleep(600);
    grab();
    const idx = new Map([...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((e, i) => [e, i]));
    return [...seen.entries()].map(([e, top]) => ({i: idx.get(e), t: e.textContent.replace(/\s+/g, ' ').trim().slice(0, 55), top})).sort((a, b) => a.i - b.i);
  });
}
const b = await chromium.launch({executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, args: ['--no-sandbox']});
const ctx = await b.newContext({viewport: {width: WIDTH, height: 1000}, ignoreHTTPSErrors: true});
if (process.env.WP_COOKIE) {
  for (const part of process.env.WP_COOKIE.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) await ctx.addCookies([{name: part.slice(0, i).trim(), value: part.slice(i + 1).trim(), domain: 'hcm.local', path: '/'}]);
  }
}
const p1 = await ctx.newPage();
const src = await collect(p1, SRC);
const p2 = await ctx.newPage();
const tgt = await collect(p2, TGT);
await ctx.close();
console.log(`src=${src.length} tgt=${tgt.length}`);
const used = new Set();
let prev = null;
for (const s of src) {
  const j = tgt.findIndex((t, k) => !used.has(k) && norm(t.t) === norm(s.t));
  if (j < 0) { console.log('MISS', s.t); continue; }
  used.add(j);
  const drift = tgt[j].top - s.top;
  const jump = prev ? drift - prev.drift : 0;
  if (Math.abs(jump) >= 80 || Math.abs(drift) >= 400) console.log(`drift=${drift} jump=${jump} after="${prev ? prev.t : '(start)'}" -> "${s.t}"`);
  prev = {t: s.t, drift};
}
console.log('final drift=', prev ? prev.drift : '?');
await b.close();
