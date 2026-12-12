// Fill kit_token_ids in <dir>/project.json with pre-existing kit tokens
// matched from <dir>/kit-styles.json against tokens/tokens.json proposals
// (colors by hex, typographies by family|size|weight). Generic h2e helper.
// Usage: node merge-existing-tokens.mjs <projectDir>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.argv[2];
if (!dir) { console.error('Usage: node merge-existing-tokens.mjs <projectDir>'); process.exit(2); }
const kit = JSON.parse(readFileSync(join(dir, 'kit-styles.json'), 'utf8'));
const projPath = join(dir, 'project.json');
const proj = JSON.parse(readFileSync(projPath, 'utf8'));
const toks = JSON.parse(readFileSync(join(dir, 'tokens/tokens.json'), 'utf8'));
proj.kit_token_ids ||= { colors: {}, typography: {} };
let added = 0;
for (const c of toks.custom_colors || []) {
  const hex = String(c.color).toLowerCase();
  if (proj.kit_token_ids.colors[hex]) continue;
  const hit = (kit.custom_colors || []).find(x => String(x.color).toLowerCase() === hex);
  if (hit) { proj.kit_token_ids.colors[hex] = hit._id; added++; console.log('color', hex, '->', hit._id); }
}
for (const t of toks.custom_typography || []) {
  const key = `${t.typography_font_family}|${t.typography_font_size?.size}|${t.typography_font_weight}`;
  if (proj.kit_token_ids.typography[key]) continue;
  const hit = (kit.custom_typography || []).find(x => x.typography_font_family === t.typography_font_family && x.typography_font_size?.size === t.typography_font_size?.size && String(x.typography_font_weight) === String(t.typography_font_weight));
  if (hit) { proj.kit_token_ids.typography[key] = hit._id; added++; console.log('typo', key, '->', hit._id); }
}
writeFileSync(projPath, JSON.stringify(proj, null, 1));
console.log('added:', added, '| colors:', Object.keys(proj.kit_token_ids.colors).length, '| typo:', Object.keys(proj.kit_token_ids.typography).length);
