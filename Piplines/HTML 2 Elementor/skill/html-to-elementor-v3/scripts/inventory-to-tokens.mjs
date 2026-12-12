#!/usr/bin/env node
/**
 * Inventory -> design tokens (pipeline stage 2).
 *
 * Reads inventory.json produced by capture-v3-reference.mjs and writes:
 *   tokens.json        - Global-Kit-ready fragments: custom_colors + custom_typography
 *                        (semantic scale), plus fluid preset derivations.
 *   fluid-presets.json - Fluid Design System presets to create (with per-preset
 *                        screen widths derived so handwritten clamp() values are
 *                        reproduced exactly; see references/fluid-design-system.md).
 *   sections.json      - top-level section skeleton of the source for the
 *                        section->widget mapping (stage 4, agent/Novamira side).
 *   report.md          - human-readable summary (frequencies, uncovered sheets).
 *
 * Usage: node inventory-to-tokens.mjs <inventory.json> <outdir>
 * No dependencies. Values are proposals: review titles before applying to a kit.
 */
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {resolveFontFamily as firstFamily} from './lib/font-family.mjs';
import {clusterColors} from './lib/tokens-cluster.mjs';
import {detectRepeats} from './lib/inventory-repeat.mjs';

const [inventoryPath, outdir] = process.argv.slice(2);
if (!inventoryPath || !outdir) {
  throw new Error('Usage: node inventory-to-tokens.mjs <inventory.json> <outdir>');
}
const inv = JSON.parse(readFileSync(inventoryPath, 'utf8'));
const tree = inv.tree || [];
const samples = inv.samples || {};
const widths = Object.keys(samples).map(Number).sort((a,b)=>a-b);
if (!tree.length || !widths.length) throw new Error('Inventory has no tree/samples. Re-run capture-v3-reference.mjs.');

const px = v => {
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^(-?[\d.]+)px$/);
  return m ? parseFloat(m[1]) : null;
};
const hexOf = v => {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s === 'transparent' || s === 'rgba(0, 0, 0, 0)') return null;
  let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c=>c+c).join('');
    if (h.length === 8) h = h.slice(0,6);
    return '#'+h;
  }
  m = s.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)$/);
  if (m) return '#'+[m[1],m[2],m[3]].map(n=>Number(n).toString(16).padStart(2,'0')).join('');
  return null;
};
const fmtNum = x => String(x).replace('-','m').replace('.','p');

// ---- collect authored values across viewports ----
const colorCtx = new Map();      // hex -> Map(ctx -> count)
const families = new Map();      // family -> count
const weights = new Map();
const clampForms = new Map();    // formula -> {parts, contexts:Set}
const spacingPx = new Map();     // px value -> count (padding/margin/gap, actual)
const typeSamples = new Map();   // key -> {tag, byWidth: Map(width -> sample)}

const addColor = (hex, ctx) => {
  if (!hex) return;
  if (!colorCtx.has(hex)) colorCtx.set(hex, new Map());
  const m = colorCtx.get(hex);
  m.set(ctx, (m.get(ctx)||0)+1);
};
const CLAMP_RE = /^clamp\(\s*(-?[\d.]+)(px|rem)\s*,\s*(-?[\d.]+)vw\s*,\s*(-?[\d.]+)(px|rem)\s*\)$/;
const scanClamp = (value, prop) => {
  if (typeof value !== 'string') return;
  const m = value.match(/clamp\(\s*(-?[\d.]+)(px|rem)\s*,\s*(-?[\d.]+)vw\s*,\s*(-?[\d.]+)(px|rem)\s*\)/g);
  if (!m) return;
  for (const hit of m) {
    const p = hit.match(CLAMP_RE);
    if (!p) continue;
    const key = hit.trim();
    if (!clampForms.has(key)) clampForms.set(key, {min:+p[1], minUnit:p[2], coef:+p[3], max:+p[4], maxUnit:p[5], contexts:new Set()});
    clampForms.get(key).contexts.add(prop);
  }
};

// Font-weight resolution (Framer exports carry var() chains in css samples,
// e.g. var(--framer-font-weight-preview,var(--framer-font-weight,400))).
// The computed ("actual") sample holds the used numeric weight when the
// browser resolved the variable font; prefer a numeric actual value, then
// the innermost numeric fallback of the chain, then 400. Keyword weights
// normalize to numbers so kit typography accepts them everywhere.
const resolveWeight = (cssWt, actWt) => {
  const norm = (v) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    if (/^\d{3}$/.test(s)) return s;
    if (s === 'normal') return '400';
    if (s === 'bold') return '700';
    return null;
  };
  const fromAct = norm(actWt);
  if (fromAct && !String(cssWt || '').includes('var(')) return norm(cssWt) || fromAct;
  if (fromAct) return fromAct;
  const fromCss = norm(cssWt);
  if (fromCss) return fromCss;
  const nums = String(cssWt || '').match(/\d{3}/g);
  return nums ? nums[nums.length - 1] : '400';
};

for (const w of widths) {
  const rows = samples[w] || [];
  rows.forEach((row, i) => {
    const node = tree[i];
    if (!node || !row) return;
    const css = row.css || {};
    const act = row.actual || {};
    for (const [prop, val] of Object.entries(css)) {
      scanClamp(val, prop);
      if (prop === 'color') addColor(hexOf(val) || hexOf(act[prop]), 'text');
      else if (prop === 'background-color') addColor(hexOf(val) || hexOf(act[prop]), 'background');
      else if (prop.endsWith('-color')) addColor(hexOf(val) || hexOf(act[prop]), 'border');
      if (prop === 'font-family') { const f = firstFamily(val) || firstFamily(act[prop]); if (f) families.set(f, (families.get(f)||0)+1); }
      if (prop === 'font-weight' && val) { const rw = resolveWeight(val, act[prop]); weights.set(rw, (weights.get(rw)||0)+1); }
    }
    const sizePx = px(act['font-size']);
    if (sizePx) {
      const fam = firstFamily(css['font-family'] || act['font-family']);
      const wt = resolveWeight(css['font-weight'], act['font-weight']);
      const lhPx = px(act['line-height']);
      const isHeading = /^h[1-6]$/.test(node.tag);
      const key = isHeading ? node.tag.toUpperCase() : `text|${fam}|${wt}`;
      if (!typeSamples.has(key)) typeSamples.set(key, {tag:node.tag, fam, byWidth:new Map(), count:0});
      const rec = typeSamples.get(key);
      rec.count++;
      const prev = rec.byWidth.get(w);
      if (!prev || sizePx > prev.sizePx) rec.byWidth.set(w, {sizePx, lhPx, wt});
      if (!rec.fam) rec.fam = fam;
    }
    for (const prop of ['padding-top','padding-right','padding-bottom','padding-left','margin-top','margin-right','margin-bottom','margin-left','gap','row-gap','column-gap']) {
      const v = px(act[prop]);
      if (v && v > 0) spacingPx.set(v, (spacingPx.get(v)||0)+1);
    }
  });
}

// ---- colors: ΔE<3 clustering, sorted by weight ----
// One visual color often appears as several hex values (#F8FAFC/#F9FAFB/…).
// The kit gets one token per cluster; the representative is the heaviest
// shade. _merged lists the shades folded into it (report only).
const colorUses = [];
for (const [hex, ctxMap] of colorCtx) {
  for (const [ctx, count] of ctxMap) colorUses.push({hex, weight: count, role: ctx});
}
const colorList = clusterColors(colorUses, {threshold: 3}).map(c => ({
  hex: c.hex,
  total: Math.round(c.weight),
  contexts: c.roles,
  ...(c.members.length > 1 ? {_merged: c.members.map(m => m.hex)} : {}),
}));

// ---- typography scale ----
const slider = (v, unit='px') => v === null || v === undefined ? undefined : ({size: Math.round(v*100)/100, unit});
const typoPresets = [];
const headingOrder = ['H1','H2','H3','H4','H5','H6'];
const addTypo = (title, rec) => {
  const perWidth = [...rec.byWidth.entries()].sort((a,b)=>a[0]-b[0]);
  const desktop = perWidth[perWidth.length-1]?.[1];
  if (!desktop) return;
  const item = {title};
  if (rec.fam) item.typography_font_family = rec.fam;
  item.typography_font_size = slider(desktop.sizePx);
  item.typography_font_weight = desktop.wt || undefined;
  if (desktop.lhPx && desktop.sizePx) item.typography_line_height = slider(Math.round(desktop.lhPx/desktop.sizePx*1000)/1000, 'em');
  for (const [w, s] of perWidth) {
    if (s.sizePx === desktop.sizePx) continue;
    const suffix = w <= 820 ? '_mobile' : '_tablet';
    if (!item[`typography_font_size${suffix}`]) item[`typography_font_size${suffix}`] = slider(s.sizePx);
  }
  typoPresets.push(item);
};
for (const h of headingOrder) if (typeSamples.has(h)) addTypo(h, typeSamples.get(h));
// frequent non-heading combos as 'Text n'
const textRecs = [...typeSamples.entries()]
  .filter(([k]) => k.startsWith('text|') && !headingOrder.includes(k))
  .sort((a,b)=>b[1].count-a[1].count)
  .slice(0,4);
textRecs.forEach(([key, rec], i) => addTypo(`Text ${i+1}`, rec));

// ---- fluid derivations ----
const TYPO_PROPS = new Set(['font-size']);
const fluidPresets = [];
for (const [formula, p] of [...clampForms.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
  const contexts = [...p.contexts];
  const group = contexts.some(c=>TYPO_PROPS.has(c)) ? 'typography' : 'spacing';
  const toPx = (v,u)=> u==='rem' ? v*16 : v;
  const minPx = toPx(p.min, p.minUnit), maxPx = toPx(p.max, p.maxUnit);
  const smin = Math.round(minPx*100/p.coef);
  const smax = Math.round(smin + (maxPx-minPx)*100/p.coef);
  fluidPresets.push({
    group,
    control_id: group==='typography' ? 'fluid_typography_presets' : 'fluid_spacing_presets',
    title: `GI ${group==='typography'?'Typo':'Space'} ${p.min}${p.minUnit}–${p.max}${p.maxUnit} · ${String(p.coef).replace('.',',')}vw`,
    id: `gi-${group==='typography'?'typo':'space'}-${fmtNum(p.min)}${p.minUnit}-${fmtNum(p.max)}${p.maxUnit}-${fmtNum(p.coef)}vw`,
    min: {size:p.min, unit:p.minUnit},
    max: {size:p.max, unit:p.maxUnit},
    override_screen_width_enabled: 'yes',
    overriden_min_screen_width: smin,
    overriden_max_screen_width: Math.max(smax, smin+1),
    source_formula: formula,
    contexts,
  });
}

// ---- sections skeleton (top-level landmarks; body itself is not in the inventoried tree) ----
const sections = [];
{
  const roots = tree.map((n,i)=>i).filter(i=>tree[i].parent===null);
  const walk = (idx, depth) => {
    const n = tree[idx];
    if (!n) return;
    const interesting = ['section','header','footer','main','article','nav','form'].includes(n.tag) || /hero|header|footer|section/i.test(n.attrs?.class||'');
    if (interesting && depth <= 4) {
      sections.push({index: idx, tag: n.tag, id: n.attrs?.id||null, class: (n.attrs?.class||'').slice(0,120), children: (n.children||[]).length});
    }
    for (const c of n.children||[]) walk(c, depth+1);
  };
  for (const r of roots) walk(r, 1);

  // Framer exports carry no semantic landmarks (obfuscated framer-* classes),
  // so the scan above finds nothing. Fall back to the visual skeleton: descend
  // through single-child wrappers and take the page root's children that hold
  // real content. ssr-variant copies are flagged so the mapping knows they are
  // breakpoint duplicates of the same section.
  if (!sections.length) {
    const substantial = (i) => {
      const n = tree[i];
      if (!n) return false;
      return (n.text || '').trim().length >= 100 || /^(img|video|svg|picture|canvas)$/i.test(n.tag) || /<(img|video|canvas)[\s>]/i.test(n.html || '');
    };
    // Start at the richest root, then descend through wrappers that have
    // exactly one substantial child (empty sibling divs are ignored).
    let node = roots.length ? roots.reduce((a, b) => ((tree[b].text || '').length > (tree[a].text || '').length ? b : a), roots[0]) : null;
    while (node !== null) {
      const next = (tree[node].children || []).filter(substantial);
      if (next.length !== 1) break;
      node = next[0];
    }
    if (node !== null) {
      for (const child of tree[node].children || []) {
        const n = tree[child];
        const text = (n.text || '').trim();
        const hasMedia = /^(img|video|svg|picture|canvas)$/i.test(n.tag) || /<(img|video|canvas)[\s>]/i.test(n.html || '');
        if (text.length < 100 && !hasMedia) continue;
        sections.push({
          index: child, tag: n.tag, id: n.attrs?.id || null,
          class: (n.attrs?.class || '').slice(0,120),
          children: (n.children || []).length,
          text: text.slice(0, 80),
          variant: /ssr-variant/.test(n.attrs?.class || ''),
        });
      }
    }
  }
}

// ---- write outputs ----
mkdirSync(outdir, {recursive:true});
// Repeated card grids / feature lists: same signature on >=3 siblings.
const repeats = detectRepeats(tree);
const tokens = {
  custom_colors: colorList.filter(c=>c.total >= 3).map((c,i)=>({title:`Color ${i+1}`, color:c.hex, _uses:c.total, _contexts:c.contexts})),
  custom_typography: typoPresets,
  fonts: [...families.entries()].sort((a,b)=>b[1]-a[1]).map(([family,count])=>({family,count})),
  font_weights: [...weights.entries()].sort((a,b)=>b[1]-a[1]),
  frequent_spacing_px: [...spacingPx.entries()].sort((a,b)=>b[1]-a[1]).slice(0,30).map(([pxv,count])=>({size:pxv,count})),
  _note: 'Review titles/usages before writing into a kit. Colors with <3 authored occurrences dropped; see report.md.',
};
writeFileSync(join(outdir,'tokens.json'), JSON.stringify(tokens,null,2));
writeFileSync(join(outdir,'fluid-presets.json'), JSON.stringify(fluidPresets,null,2));
writeFileSync(join(outdir,'sections.json'), JSON.stringify(sections,null,2));
writeFileSync(join(outdir,'repeats.json'), JSON.stringify(repeats,null,2));
const report = [
  `# Token-Extraktion — ${inv.title||inv.source||''}`,
  ``,
  `- Viewports: ${widths.join(', ')} | Elemente: ${tree.length}`,
  `- Hinweis: Body-eigene Styles fehlen im Inventar (capture nimmt nur \`body *\` auf) — Body-Farbe/-Schrift gesondert aus der Vorlage übernehmen.`,
  `- Uncovered stylesheets: ${(inv.uncoveredStylesheets||[]).join(', ')||'keine'}`,
  ``,
  `## Farben (Top 15)`,
  ...colorList.slice(0,15).map(c=>`- \`${c.hex}\` ×${c.total} (${Object.entries(c.contexts).map(([k,n])=>`${k}:${n}`).join(', ')})`),
  ``,
  `## Farb-Cluster (ΔE<3)`,
  ...(colorList.some(c=>c._merged)
    ? colorList.filter(c=>c._merged).map(c=>`- \`${c.hex}\` ← ${c._merged.join(', ')} (×${c.total})`)
    : [`- keine ähnlichen Farben zusammengeführt`]),
  ``,
  `## Schriften`,
  ...tokens.fonts.map(f=>`- ${f.family} ×${f.count}`),
  ``,
  `## Typo-Skala (Vorschlag)`,
  ...typoPresets.map(t=>`- ${t.title}: ${t.typography_font_family||'?'} ${t.typography_font_size?.size}px w${t.typography_font_weight||''}`),
  ``,
  `## Fluid-Presets (${fluidPresets.length})`,
  ...fluidPresets.map(p=>`- \`${p.source_formula}\` → ${p.id} (Screens ${p.overriden_min_screen_width}–${p.overriden_max_screen_width}, ${p.group})`),
  ...(fluidPresets.length ? [] : [`- Fluid-Ausnahme: 0 clamp()-Formeln im Inventar (px-basierte Quelle) — Maße bleiben native px-Settings; im Projektbericht vermerken statt Fluid-Presets zu erfinden (check-v3-gates --fluid-active).`]),
  ``,
  `## Häufigste Spacing-Werte (px, computed)`,
  tokens.frequent_spacing_px.slice(0,15).map(s=>`- ${s.size}px ×${s.count}`).join('\n'),
  ``,
  `## Sections (${sections.length})`,
  ...sections.slice(0,40).map(s=>`- <${s.tag}${s.id?'#'+s.id:''}> ${s.class} (Kinder: ${s.children})`),
  ``,
  `## Wiederkehrende Muster (${repeats.length})`,
  ...(repeats.length
    ? repeats.slice(0,20).map(r=>`- tree ${r.parent}: ${r.count}× <${r.tag}> (${r.signature.slice(0,4).join(', ')}) · Konfidenz ${r.confidence}`)
    : [`- keine Wiederholungen mit ≥3 gleichartigen Geschwistern`]),
  ``,
].join('\n');
writeFileSync(join(outdir,'report.md'), report);
console.log(`tokens: ${tokens.custom_colors.length} colors, ${typoPresets.length} typo presets, ${fluidPresets.length} fluid derivations, ${sections.length} sections, ${repeats.length} repeats -> ${outdir}`);
