#!/usr/bin/env node
/**
 * Kit tokens (pipeline Phase 4, automated).
 *
 * Compares the token proposals (tokens/tokens.json from inventory-to-tokens)
 * with the live kit inventory (kit-styles.json from
 * novamira/elementor-list-v3-styles) and generates PHP for
 * novamira/execute-php that creates missing global colors/typographies via
 * the ability API. After execution, save the return value and run with
 * --merge <result.json> to write kit_token_ids into project.json.
 *
 * Colors are matched by exact hex (case-insensitive); typographies by
 * family+size+weight. Existing tokens are never duplicated.
 *
 * Usage:
 *   node apply-kit-tokens.mjs <projectDir> [--tokens <dir>] [--kit <kit-styles.json>]
 *   node apply-kit-tokens.mjs <projectDir> --merge <result.json>
 */
import {readFileSync, writeFileSync, existsSync, unlinkSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

function lintPhp(phpPath) {
  const probe = spawnSync('php', ['-v'], {encoding: 'utf8'});
  if (probe.status !== 0) { console.log('php lint skipped (no php binary in PATH)'); return; }
  const wrapped = phpPath + '.lint.php';
  let body = readFileSync(phpPath, 'utf8');
  if (body.startsWith('<?php')) body = body.slice(5);
  writeFileSync(wrapped, '<?php\n' + body);
  const r = spawnSync('php', ['-l', wrapped], {encoding: 'utf8'});
  try { unlinkSync(wrapped); } catch {}
  if (r.status !== 0) { console.error(`PHP lint FAILED for ${phpPath}:\n${r.stdout || ''}${r.stderr || ''}`); process.exit(1); }
  console.log('php lint ok');
}

function unwrapResult(j) {
  let cur = j;
  for (let k = 0; k < 4 && cur && typeof cur === 'object'; k++) {
    if (cur.return_value && typeof cur.return_value === 'object') { cur = cur.return_value; continue; }
    if (cur.data && typeof cur.data === 'object') { cur = cur.data; continue; }
    break;
  }
  return cur;
}

const args = process.argv.slice(2);
let projectDir = null, tokensDir = null, kitPath = null, mergeFile = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--tokens') tokensDir = args[++i];
  else if (args[i] === '--kit') kitPath = args[++i];
  else if (args[i] === '--merge') mergeFile = args[++i];
  else if (args[i] === '--batch-size') { i++; /* consumed at generation below */ }
  else if (!projectDir) projectDir = args[i];
  else throw new Error(`Unexpected argument: ${args[i]}`);
}
if (!projectDir) throw new Error('Usage: node apply-kit-tokens.mjs <projectDir> [--tokens <dir>] [--kit <kit-styles.json>] | --merge <result.json>');
projectDir = resolve(projectDir);
const projectPath = join(projectDir, 'project.json');
if (!existsSync(projectPath)) throw new Error(`project.json not found: ${projectPath}`);
const project = JSON.parse(readFileSync(projectPath, 'utf8'));
project.kit_token_ids = project.kit_token_ids || {colors: {}, typography: {}};

if (mergeFile) {
  // Accept a single result file or a directory of per-batch results
  // (apply-kit-tokens-N.json from batched creates).
  const mergePath = resolve(mergeFile);
  const resultFiles = existsSync(mergePath) && !mergePath.endsWith('.json')
    ? readdirSync(mergePath).filter(f => f.endsWith('.json')).sort().map(f => join(mergePath, f))
    : [mergePath];
  let added = 0;
  for (const rf of resultFiles) {
    const merged = unwrapResult(JSON.parse(readFileSync(rf, 'utf8')));
    if (!merged || typeof merged !== 'object') throw new Error(`Merge result is not an object: ${rf}`);
    for (const [hex, id] of Object.entries(merged.colors || {})) {
      if (id) { project.kit_token_ids.colors[hex.toLowerCase()] = id; added++; }
    }
    for (const [key, id] of Object.entries(merged.typography || {})) {
      if (id) { project.kit_token_ids.typography[key] = id; added++; }
    }
  }
  // Fill pre-existing kit tokens the create run never returned (matched
  // by hex / family|size|weight against kit-styles.json) - integrates
  // the former merge-existing-tokens.mjs step into the merge itself.
  const kitFileForMerge = kitPath || join(projectDir, 'kit-styles.json');
  if (existsSync(kitFileForMerge)) {
    try {
      const kitNow = JSON.parse(readFileSync(kitFileForMerge, 'utf8'));
      const toksPath = tokensDir ? join(resolve(tokensDir), 'tokens.json') : join(projectDir, 'tokens', 'tokens.json');
      if (existsSync(toksPath)) {
        const toks = JSON.parse(readFileSync(toksPath, 'utf8'));
        for (const c of toks.custom_colors || []) {
          const hex = String(c.color || '').toLowerCase();
          if (hex && !project.kit_token_ids.colors[hex]) {
            const hit = (kitNow.custom_colors || []).find(x => String(x.color || '').toLowerCase() === hex);
            if (hit?._id) { project.kit_token_ids.colors[hex] = hit._id; added++; }
          }
        }
        for (const t of toks.custom_typography || []) {
          const fam = t.typography_font_family || t.font_family || 'Inter';
          const size = (t.typography_font_size || t.font_size || {}).size ?? '';
          const key = `${fam}|${size}|${t.typography_font_weight ?? t.font_weight ?? '400'}`;
          if (!project.kit_token_ids.typography[key]) {
            const hit = (kitNow.custom_typography || []).find(x => (x.typography_font_family || x.font_family) === fam
              && String((x.typography_font_size || x.font_size || {}).size ?? x.font_size ?? '') === String(size)
              && String(x.typography_font_weight ?? x.font_weight ?? '400') === String(t.typography_font_weight ?? t.font_weight ?? '400'));
            if (hit?._id) { project.kit_token_ids.typography[key] = hit._id; added++; }
          }
        }
      }
    } catch (e) { console.log(`existing-token fill skipped (${e.message})`); }
  }
  writeFileSync(projectPath, JSON.stringify(project, null, 2));
  console.log(`merged: ${added} kit token(s) into project.json`);
  process.exit(0);
}

const tokensPath = tokensDir ? join(resolve(tokensDir), 'tokens.json') : join(projectDir, 'tokens', 'tokens.json');
if (!existsSync(tokensPath)) throw new Error(`tokens.json not found: ${tokensPath} (run inventory-to-tokens.mjs)`);
const tokens = JSON.parse(readFileSync(tokensPath, 'utf8'));
const kitFile = kitPath || join(projectDir, 'kit-styles.json');
let kit = null;
if (existsSync(kitFile)) { try { kit = JSON.parse(readFileSync(kitFile, 'utf8')); } catch {} }
const existingColors = new Set();
for (const c of kit?.servora_colors || []) existingColors.add(String(c.color || '').toLowerCase());
for (const c of kit?.custom_colors || []) existingColors.add(String(c.color || '').toLowerCase());
for (const c of kit?.system_colors || []) existingColors.add(String(c.color || '').toLowerCase());
for (const hex of Object.keys(project.kit_token_ids.colors || {})) existingColors.add(hex.toLowerCase());

const projectName = project.project || 'Project';
const toCreate = [];
for (const c of tokens.custom_colors || []) {
  const hex = String(c.color || '').toLowerCase();
  if (hex && !existingColors.has(hex)) toCreate.push({kind: 'color', title: `${projectName} ${c.title || hex}`, color: hex});
}
const existingTypo = new Set();
// Kit dumps carry typography_font_* keys; accept both spellings (the
// font_family-only read missed every dumped preset and recreated
// duplicates - 12.12.2026).
const kitTypoParts = (t) => {
  const fam = t.typography_font_family || t.font_family || '';
  const fsRaw = t.typography_font_size ?? t.font_size ?? '';
  const fs = fsRaw && typeof fsRaw === 'object' ? fsRaw.size : fsRaw;
  const w = t.typography_font_weight ?? t.font_weight ?? '';
  return `${fam}|${fs}|${w}`;
};
for (const t of kit?.servora_typography || []) existingTypo.add(kitTypoParts(t));
for (const t of kit?.custom_typography || []) existingTypo.add(kitTypoParts(t));
const typoToCreate = [];
const resolveWeight = (w) => {
  const s = String(w ?? '');
  if (/^\d+$/.test(s)) return s;
  const m = s.match(/(\d{3})/g);
  return m ? m[m.length - 1] : '400';
};
for (const t of tokens.custom_typography || []) {
  const fam = t.typography_font_family || t.font_family || 'Inter';
  const size = t.typography_font_size || t.font_size || {};
  const weight = resolveWeight(t.typography_font_weight ?? t.font_weight);
  const key = `${fam}|${size.size ?? ''}|${weight}`;
  if (!existingTypo.has(key)) typoToCreate.push({title: `${projectName} ${t.title || key}`, spec: {font_family: fam, font_size: size, font_weight: weight, line_height: t.typography_line_height || t.line_height || null, key}});
}

console.log(`kit tokens: ${toCreate.length} colors + ${typoToCreate.length} typographies to create (${existingColors.size} colors already in kit)`);
if (!toCreate.length && !typoToCreate.length) { console.log('nothing to create - all tokens present.'); process.exit(0); }

const phpStr = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
// Per-item PHP lines (ability result shape probed HCM 4.4.3:
// {"success":true,"color":{"id":...}} - id nested, NOT top-level).
const itemLines = [
  ...toCreate.map(c => `$r = wp_get_ability('novamira/elementor-create-v3-color')->execute(['title' => ${phpStr(c.title)}, 'color' => ${phpStr(c.color)}]); $d = is_array($r) ? ($r['data'] ?? $r) : []; $out['colors'][${phpStr(c.color)}] = is_array($d) ? ($d['color']['id'] ?? ($d['id'] ?? ($d['_id'] ?? ($d['color_id'] ?? null)))) : null;`),
  ...typoToCreate.map(t => {
    const spec = t.spec;
    const size = spec.font_size && typeof spec.font_size === 'object' ? spec.font_size : {size: String(spec.font_size ?? ''), unit: 'px'};
    const lh = spec.line_height && typeof spec.line_height === 'object' ? spec.line_height : null;
    const key = `${spec.font_family}|${size.size}|${spec.font_weight || ''}`;
    const parts = [
      `'title' => ${phpStr(t.title)}`,
      `'font_family' => ${phpStr(spec.font_family || 'Inter')}`,
      `'font_size' => ['size' => ${typeof size.size === 'number' ? size.size : phpStr(size.size)}, 'unit' => ${phpStr(size.unit || 'px')}]`,
      `'font_weight' => ${phpStr(String(spec.font_weight || '400'))}`,
    ];
    if (lh) parts.push(`'line_height' => ['size' => ${typeof lh.size === 'number' ? lh.size : phpStr(lh.size)}, 'unit' => ${phpStr(lh.unit || 'em')}]`);
    return `$r = wp_get_ability('novamira/elementor-create-v3-typography')->execute([${parts.join(', ')}]); $d = is_array($r) ? ($r['data'] ?? $r) : []; $out['typography'][${phpStr(key)}] = is_array($d) ? ($d['typography']['id'] ?? ($d['id'] ?? ($d['_id'] ?? ($d['typography_id'] ?? null)))) : null;`;
  }),
];
// Batched generation (--batch-size N, default 4): a long token list in
// one execute-php call hits the 120s MCP timeout mid-run (Aveno, 13
// tokens) and loses the return map. Each batch file returns its own
// partial map; --merge accepts the results directory.
const batchSizeIdx = args.indexOf('--batch-size');
const batchSize = Math.max(1, Number.parseInt(batchSizeIdx >= 0 ? args[batchSizeIdx + 1] : '', 10) || 4);
const chunks = [];
for (let i = 0; i < itemLines.length; i += batchSize) chunks.push(itemLines.slice(i, i + batchSize));
const phpFor = (lines, label) => [
  `// Generated by scripts/apply-kit-tokens.mjs - run via novamira/execute-php. ${label}`,
  "set_time_limit(120);",
  "$out = ['colors' => [], 'typography' => []];",
  ...lines,
  "return $out;",
].join('\n');

const {mkdirSync} = await import('node:fs');
mkdirSync(join(projectDir, 'gen'), {recursive: true});
const written = [];
chunks.forEach((lines, i) => {
  const name = chunks.length > 1 ? `apply-kit-tokens-${i + 1}.php` : 'apply-kit-tokens.php';
  const phpPath = join(projectDir, 'gen', name);
  writeFileSync(phpPath, phpFor(lines, chunks.length > 1 ? `Batch ${i + 1}/${chunks.length}.` : ''));
  lintPhp(phpPath);
  written.push(phpPath);
  console.log(`wrote ${phpPath}`);
});
console.log(`next: execute each file via novamira/execute-php (code = file contents), save each return_value as token-result-N.json, then:\n  node apply-kit-tokens.mjs "${projectDir}" --merge <results-dir>`);
