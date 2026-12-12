#!/usr/bin/env node
/**
 * T6 regression: generator proposal vs. current WP data (pipeline stage 5).
 *
 * Compares a generated tree.json against exported _elementor_data of the live
 * documents: element/type counts, heading texts, image URLs, button texts and
 * fluid preset usage. Writes a markdown delta report; differences are findings
 * to classify, not automatic failures (the live page may legitimately contain
 * hand-built structure the proposal simplifies, or vice versa).
 *
 * Usage: node compare-v3-proposal.mjs <proposal-tree.json> <report.md> <wp-data-1512.json> [more-wp-data.json ...]
 * Exits 1 when headings or images present in BOTH sources disagree in set terms
 * beyond reported deltas (missing heading/image in proposal).
 */
import {readFileSync, writeFileSync} from 'node:fs';

const [proposalPath, reportPath, ...wpFiles] = process.argv.slice(2);
if (!proposalPath || !reportPath || !wpFiles.length) {
  throw new Error('Usage: node compare-v3-proposal.mjs <proposal-tree.json> <report.md> <wp-data.json> [...]');
}
const load = p => { const d = JSON.parse(readFileSync(p,'utf8')); return Array.isArray(d) ? d : (d.content || [d]); };
function collect(roots) {
  const types = {}, headings = [], images = [], buttons = [], fluid = new Set();
  const strip = s => String(s||'').replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim();
  (function walk(a) {
    for (const e of a || []) {
      const k = e.widgetType || e.widget_type || e.elType;
      if (k) types[k] = (types[k]||0)+1;
      const s = e.settings || {};
      if (e.widgetType === 'heading') headings.push(strip(s.title));
      if (e.widgetType === 'image' && s.image?.url) images.push(s.image.url);
      for (const it of s.items || []) if (it.item_image?.url) images.push(it.item_image.url);
      if (e.widgetType === 'button') buttons.push(strip(s.text));
      const str = JSON.stringify(s);
      for (const m of str.matchAll(/--arts-fluid-preset--([\w-]+)/g)) fluid.add(m[1]);
      walk(e.elements);
    }
  })(roots);
  return {types, headings, images, buttons, fluid};
}
const proposal = collect(load(proposalPath));
const live = collect(wpFiles.flatMap(load));
const setDiff = (a, b) => [...new Set(a)].filter(x => !new Set(b).has(x));
const missingHeadings = setDiff(live.headings, proposal.headings);
const extraHeadings = setDiff(proposal.headings, live.headings);
const baseOf = u => String(u).split('?')[0].split('/').pop();
const sameImage = (a,b) => { const x=baseOf(a), y=baseOf(b); return x===y || x.endsWith(y) || y.endsWith(x); };
const missingImages = setDiff(live.images, proposal.images).filter(u => !proposal.images.some(p=>sameImage(p,u)));
const extraImages = setDiff(proposal.images, live.images).filter(u => !live.images.some(p=>sameImage(p,u)));
const fluidMissing = [...live.fluid].filter(x => !proposal.fluid.has(x));
const fluidExtra = [...proposal.fluid].filter(x => !live.fluid.has(x));

const lines = [
  `# T6-Vergleich: Generator-Vorschlag vs. WP-Ist-Stand`, ``,
  `## Elementtypen (Vorschlag vs. WP)`,
  ...[...new Set([...Object.keys(proposal.types), ...Object.keys(live.types)])].sort().map(k=>`- ${k}: ${proposal.types[k]||0} vs. ${live.types[k]||0}`),
  ``,
  `## Überschriften`,
  `- Nur im WP-Stand (fehlt im Vorschlag): ${missingHeadings.length} ${missingHeadings.slice(0,20).join(' | ')}`,
  `- Nur im Vorschlag: ${extraHeadings.length} ${extraHeadings.slice(0,20).join(' | ')}`,
  ``,
  `## Bilder (URLs)`,
  `- Nur im WP-Stand: ${missingImages.length} ${missingImages.slice(0,15).join(' | ')}`,
  `- Nur im Vorschlag: ${extraImages.length} ${extraImages.slice(0,15).join(' | ')}`,
  ``,
  `## Buttons`,
  `- Vorschlag: ${proposal.buttons.length} | WP: ${live.buttons.length}`,
  ``,
  `## Fluid-Presets`,
  `- Genutzt im Vorschlag: ${proposal.fluid.size} | im WP-Stand: ${live.fluid.size}`,
  `- Nur im WP-Stand (Vorschlag nutzt sie nicht): ${fluidMissing.join(', ')||'keine'}`,
  `- Nur im Vorschlag: ${fluidExtra.join(', ')||'keine'}`,
  ``,
  `## Bewertung`,
  missingHeadings.length || missingImages.length
    ? `- **Auffällig:** Inhalte fehlen im Vorschlag (s. o.) — vor Apply als Delta klassifizieren (JS-generiert? bewusste Vereinfachung? Fehler?).`
    : `- Keine fehlenden Überschriften/Bilder im Vorschlag gegenüber dem WP-Stand.`,
  ``,
];
writeFileSync(reportPath, lines.join('\n'));
console.log(`T6: headings missing=${missingHeadings.length} extra=${extraHeadings.length} | images missing=${missingImages.length} extra=${extraImages.length} | fluid proposal=${proposal.fluid.size} wp=${live.fluid.size} | report=${reportPath}`);
process.exit(missingHeadings.length || missingImages.length ? 1 : 0);
