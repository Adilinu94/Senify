#!/usr/bin/env node
/**
 * Skill-copy sync check (12.12.2026): the canonical skill lives in
 * Piplines/HTML 2 Elementor/skill/html-to-elementor-v3, the installed copy
 * in ~/.agents/skills/html-to-elementor-v3. Parallel sessions edit the
 * canonical tree; without a sync the installed copy drifts silently
 * (measured 12.12.2026: builder differed by a full session of fixes).
 *
 * Usage: node sync-skill-copies.mjs [--apply] [--installed <dir>]
 * Without --apply: report drift (missing/differing files, hashes).
 * With --apply: copy canonical -> installed for the tracked file list.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const CANON = resolve(HERE, '..');
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const instArg = args.indexOf('--installed');
const INSTALLED = resolve(instArg >= 0 ? args[instArg + 1] : join(homedir(), '.agents', 'skills', 'html-to-elementor-v3'));

const TRACKED = [
  'SKILL.md',
  'references/convert-runbook.md',
  'scripts/build-v3-tree.mjs',
  'scripts/apply-kit-tokens.mjs',
  'scripts/validate-against-schema.mjs',
  'scripts/convert.mjs',
  'scripts/qa-verify.mjs',
  'scripts/stage-v3-media.mjs',
  'scripts/merge-existing-tokens.mjs',
  'scripts/shot.mjs',
  'scripts/probe-nav-geometry.mjs',
  'scripts/serve.mjs',
  'scripts/dump-kit.php',
  'scripts/fetch-schema-runner.php',
  'scripts/fetch-schema-snapshot.php',
  'scripts/assign-nav-menus.mjs',
];
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12);

let drift = 0;
for (const rel of TRACKED) {
  const src = join(CANON, rel);
  const dst = join(INSTALLED, rel);
  if (!existsSync(src)) { console.log(`SKIP (not in canonical): ${rel}`); continue; }
  if (!existsSync(dst)) {
    console.log(`MISSING in installed: ${rel}`);
    drift++;
    if (APPLY) { mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, readFileSync(src)); console.log(`  copied`); }
    continue;
  }
  const a = hash(src), b = hash(dst);
  if (a !== b) {
    console.log(`DIFF ${rel} (canonical ${a} != installed ${b})`);
    drift++;
    if (APPLY) { writeFileSync(dst, readFileSync(src)); console.log(`  copied`); }
  } else {
    console.log(`OK   ${rel}`);
  }
}
console.log(`\n${drift} drifted file(s) ${APPLY ? 'synced' : '(run with --apply to sync canonical -> installed)'}`);
process.exit(drift && !APPLY ? 1 : 0);
