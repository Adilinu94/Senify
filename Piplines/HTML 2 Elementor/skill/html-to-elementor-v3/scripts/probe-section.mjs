// Section internals probe (Runde 43, promoted from temp diagnostics):
// prints the section ancestor (height>=350 heuristic) of a heading and its
// direct kids' rects on source and target, for segment-drift localization.
// Usage: node probe-section.mjs <width> <sourceUrlOrPath> <targetUrl> "<headingTextFragment>"
// Auth for draft targets via WP_COOKIE env (same pattern as check-*.mjs).
import {createRequire} from 'node:module';
const {chromium} = createRequire('G:/Senify/package.json')('playwright');
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const [WIDTH, SRC, TGT, HEADS] = [parseInt(process.argv[2], 10), process.argv[3], process.argv[4], process.argv[5].split('|')];
const b = await chromium.launch({executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, args: ['--no-sandbox']});
const ctx = await b.newContext({viewport: {width: WIDTH, height: 1000}, ignoreHTTPSErrors: true});
if (process.env.WP_COOKIE) {
  for (const part of process.env.WP_COOKIE.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) await ctx.addCookies([{name: part.slice(0, i).trim(), value: part.slice(i + 1).trim(), domain: 'hcm.local', path: '/'}]);
  }
}
async function probe(url, label) {
  const p = await ctx.newPage();
  await p.goto(url, {waitUntil: 'networkidle', timeout: 180000}).catch(() => {});
  await p.waitForTimeout(2500);
  await p.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    for (let y = 0; y < document.documentElement.scrollHeight; y += 900) { window.scrollTo(0, y); await sleep(150); }
    window.scrollTo(0, 0);
  });
  await p.waitForTimeout(800);
  const out = await p.evaluate((headsWanted) => {
    const rows = [];
    const all = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')];
    const find = txt => all.find(e => e.textContent.replace(/\s+/g, ' ').includes(txt));
    for (const txt of headsWanted) {
      const h = find(txt);
      if (!h) { rows.push('MISS ' + txt); continue; }
      let sec = h;
      for (let d = 0; d < 9 && sec.parentElement; d++) {
        if (sec.getBoundingClientRect().height >= 350) break;
        sec = sec.parentElement;
      }
      const sr = sec.getBoundingClientRect();
      const scs = getComputedStyle(sec);
      rows.push(`== "${txt.slice(0, 40)}" sec <${sec.tagName.toLowerCase()}> ${(sec.className.baseVal !== undefined ? 'SVG' : String(sec.className)).slice(0, 34)} ${Math.round(sr.width)}x${Math.round(sr.height)} disp=${scs.display} dir=${scs.flexDirection} cols=${scs.gridTemplateColumns.slice(0, 70)} gap=${scs.gap}`);
      for (const c of sec.children) {
        const r = c.getBoundingClientRect();
        const cs = getComputedStyle(c);
        rows.push(`   kid <${c.tagName.toLowerCase()}> ${(c.className.baseVal !== undefined ? 'svg' : String(c.className)).slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)} disp=${cs.display} dir=${cs.flexDirection} cols=${cs.gridTemplateColumns.slice(0, 50)}`);
      }
    }
    return rows;
  }, HEADS);
  console.log(`##### ${label}\n` + out.join('\n'));
  await p.close();
}
await probe(SRC, 'SOURCE');
await probe(TGT, 'TARGET');
await b.close();
