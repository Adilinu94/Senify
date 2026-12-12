#!/usr/bin/env node
/**
 * Convert orchestrator (unified V3+V4 run, 12.12.2026).
 *
 * Drives every LOCAL phase of a conversion (capture/tokens/build/stage/
 * validate/generate) and stops at each MCP gate with an apply-plan.json
 * the operating agent executes via its Novamira tools (execute-php
 * batches, direct ability calls). Resume with the same arguments: the
 * state file (<projectDir>/convert-state.json) tracks finished phases;
 * post-gate phases verify their expected artifacts before continuing
 * (token results, varmap/media-map, class-map coverage, post id).
 *
 * Usage:
 *   node convert.mjs <projectDir> --html <replicaDir> --mode v3|v4|both
 *     [--site <slug>] [--uploads <wpUploadsAbs>] [--v4-builder <dir>]
 *     [--php <php.exe>] [--php-ini <ini>] [--post-id <id>] [--resume]
 *     [--force-phase <name>]
 *
 * Defaults: --site = basename(htmlDir) minus -html; uploads = HCM Local
 * (C:\Users\adini\Local Sites\hcm\app\public\wp-content\uploads) when it
 * exists; v4-builder = auto-detect (env H2E_V4_BUILDER, then this repo's
 * worktrees, then G:\Senify\scripts\html-to-elementor).
 * Note: for disposable V3 test pages, apply-local.mjs (same-disk PHP
 * runner, one command) is the shorter path - see SKILL Standardlauf.
 * This driver stays on the MCP batch transport by design.
 * Exit codes: 0 = all requested phases done · 3 = MCP gate reached
 * (apply-plan.json written) · 1 = phase failure.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const take = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const has = (n) => args.includes(n);
const VALUE_FLAGS = new Set(['--html','--mode','--site','--uploads','--v4-builder','--php','--php-ini','--post-id','--force-phase']);
const projectDirArg = args.find((a, i) => !a.startsWith('--') && (i === 0 || !VALUE_FLAGS.has(args[i - 1])));
if (!projectDirArg) { console.error('Usage: node convert.mjs <projectDir> --html <dir> --mode v3|v4|both [--site s] [--uploads dir] [--v4-builder dir] [--php exe] [--php-ini ini] [--post-id N] [--resume]'); process.exit(2); }
const projectDir = resolve(projectDirArg);
const htmlDir = resolve(take('--html') || '');
const mode = take('--mode') || 'both';
const site = take('--site') || basename(htmlDir).replace(/-html$/, '');
const uploads = resolve(take('--uploads') || 'C:\\Users\\adini\\Local Sites\\hcm\\app\\public\\wp-content\\uploads');
const phpExe = take('--php') || 'C:\\Users\\adini\\AppData\\Roaming\\Local\\lightning-services\\php-8.4.4+2\\bin\\win64\\php.exe';
const phpIni = take('--php-ini') || 'C:\\Users\\adini\\AppData\\Roaming\\Local\\run\\VJ8E8xMcT\\conf\\php\\php.ini';
const postIdArg = take('--post-id');
const RESUME = has('--resume');
const forcePhase = take('--force-phase');

function detectV4Builder() {
  const explicit = take('--v4-builder') || process.env.H2E_V4_BUILDER;
  const candidates = [
    explicit,
    resolve(HERE, '..', '..', '..', '..', '.worktrees', 'webflow-to-html-2026-11-27', 'scripts', 'html-to-elementor'),
    'G:\\Senify\\.worktrees\\webflow-to-html-2026-11-27\\scripts\\html-to-elementor',
    'G:\\Senify\\scripts\\html-to-elementor',
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(join(c, 'build.mjs'))) return resolve(c);
  // Any .worktrees\*\scripts\html-to-elementor under the Senify main repo.
  try {
    const wtRoot = resolve(HERE, '..', '..', '..', '..', '.worktrees');
    for (const d of readdirSync(wtRoot, { withFileTypes: true })) {
      const c = join(wtRoot, d.name, 'scripts', 'html-to-elementor');
      if (existsSync(join(c, 'build.mjs'))) return c;
    }
  } catch {}
  return null;
}
const V4 = detectV4Builder();

const statePath = join(projectDir, 'convert-state.json');
mkdirSync(projectDir, { recursive: true });
mkdirSync(join(projectDir, 'gen'), { recursive: true });
mkdirSync(join(projectDir, 'php'), { recursive: true });
let state = { done: [], postIds: {}, labelsHash: null };
if (existsSync(statePath)) { try { state = { ...state, ...JSON.parse(readFileSync(statePath, 'utf8')) }; } catch {} }
if (postIdArg) { state.postIds[modeKey()] = Number(postIdArg); }
function modeKey() { return mode; }
const saveState = () => writeFileSync(statePath, JSON.stringify(state, null, 1));
const doneHas = (p) => state.done.includes(p) && forcePhase !== p;
const markDone = (p) => { if (!state.done.includes(p)) state.done.push(p); saveState(); };

function run(cmd, cmdArgs, label) {
  console.log(`\n== ${label} ==\n$ ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`FAILED (${r.status}): ${label}`); process.exit(1); }
  return r;
}
const node = process.execPath;
const js = (name) => join(HERE, name);
const readJson = (p, dflt = null) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return dflt; } };
const writeJson = (p, v) => writeFileSync(p, JSON.stringify(v, null, 1));

let plan = { site, mode, generatedAt: new Date().toISOString(), steps: [] };
const planPath = join(projectDir, 'apply-plan.json');
function gate(kind, payload, note) {
  plan.steps.push({ kind, ...payload, note });
  writeJson(planPath, plan);
  saveState();
  console.log(`\n[MCP GATE] ${note}`);
  console.log(`Plan: ${planPath} (execute steps via Novamira MCP, then re-run with --resume)`);
  process.exit(3);
}

// ---------------- V3 local phases ----------------
function v3Capture() {
  const inv = join(projectDir, 'inventory.json');
  if (existsSync(inv) && !forcePhase) { console.log('capture: inventory exists, skip'); return; }
  run(node, [js('capture-v3-reference.mjs'), join(htmlDir, 'index.html'), inv], 'capture');
}
function v3Tokens() {
  if (doneHas('v3-tokens')) return;
  run(node, [js('inventory-to-tokens.mjs'), join(projectDir, 'inventory.json'), join(projectDir, 'tokens')], 'tokens');
  markDone('v3-tokens');
}
function v3Snapshots() {
  if (doneHas('v3-snapshots')) return;
  if (existsSync(phpExe) && existsSync(phpIni)) {
    run(phpExe, ['-c', phpIni, js('dump-kit.php'), join(projectDir, 'kit-styles.json')], 'kit dump');
    run(phpExe, ['-c', phpIni, js('fetch-schema-runner.php'), join(projectDir, 'schema-snapshot.json')], 'schema fetch');
  } else console.log('WARN: php/ini not found - kit dump + schema fetch skipped (reuse existing snapshots)');
  markDone('v3-snapshots');
}
function v3Project() {
  const p = join(projectDir, 'project.json');
  if (!existsSync(p)) {
    writeJson(p, {
      project: `${site}-html`,
      breakpoints: { mobile_max: 767, tablet_max: 1024 },
      fluid_plugin_active: true,
      palette: { allowed_widgets: ['heading','text-editor','image','button','icon-list','icon','video','divider','spacer','nav-menu'], plugin_widgets: { form: 'form' } },
      kit_token_ids: { colors: {}, typography: {} },
      fonts: { registered: ['Inter'], register_missing: [] },
      images: {},
    });
    console.log('WARN: skeleton project.json written - verify fonts.registered against the target site');
  }
  if (!existsSync(join(projectDir, 'setup.json'))) console.log('WARN: no setup.json - preflight will warn (copy a checked setup.json for the same site)');
}
function v3Preflight() {
  if (doneHas('v3-preflight')) return;
  run(node, [js('preflight-v3.mjs'), join(projectDir, 'inventory.json'), join(projectDir, 'project.json'), join(projectDir, 'preflight.json'), '--tokens', join(projectDir, 'tokens')], 'preflight');
  markDone('v3-preflight');
}
function v3KitTokens() {
  if (doneHas('v3-kittokens')) return;
  run(node, [js('apply-kit-tokens.mjs'), projectDir, '--batch-size', '3'], 'kit tokens gen');
  const genDir = join(projectDir, 'gen');
  const files = readdirSync(genDir).filter(f => /^apply-kit-tokens(-\d+)?\.php$/.test(f)).sort();
  if (!files.length) { markDone('v3-kittokens'); return; }
  for (const f of files) copyFileSync(join(genDir, f), join(projectDir, 'php', f));
  gate('phpBatchDir', { dir: join(projectDir, 'php'), files },
    'Execute each apply-kit-tokens*.php via execute-php; save each return_value as token-result-N.json in the project dir; then --resume (driver merges).');
}
function v3KitTokensResume() {
  const results = readdirSync(projectDir).filter(f => /^token-result.*\.json$/.test(f));
  if (!results.length && !doneHas('v3-kittokens-merged')) {
    console.error('No token-result*.json in project dir - execute the gate steps first.');
    process.exit(3);
  }
  if (!results.length) return;
  run(node, [js('apply-kit-tokens.mjs'), projectDir, '--merge', projectDir], 'kit tokens merge');
  markDone('v3-kittokens');
  markDone('v3-kittokens-merged');
}
function v3Build1() {
  if (doneHas('v3-build1') && existsSync(join(projectDir, 'gen', 'images-manifest.json'))) return;
  run(node, [js('build-v3-tree.mjs'), join(projectDir, 'inventory.json'), join(projectDir, 'tokens'), join(projectDir, 'gen'), '--project', join(projectDir, 'project.json')], 'build #1');
  markDone('v3-build1');
}
function v3StageMerge() {
  const manifest = join(projectDir, 'gen', 'images-manifest.json');
  const proj = readJson(join(projectDir, 'project.json'), {});
  const mediaMap = join(uploads, site, 'media-map.json');
  const entries = (() => { try { const m = readJson(manifest, []); return Array.isArray(m) ? m : (m.images || []); } catch { return []; } })();
  const fileEntries = entries.filter(e => e.source && !String(e.source).startsWith('inline-svg') && !String(e.source).startsWith('data:'));
  const mergedCount = Object.keys(proj.images || {}).length;
  if (mergedCount >= fileEntries.length && fileEntries.length) { return { complete: true }; }
  run(node, [js('stage-v3-media.mjs'), manifest, htmlDir, join(uploads, site), join(projectDir, 'project.json'), mediaMap, '--merge'], 'media merge');
  const proj2 = readJson(join(projectDir, 'project.json'), {});
  const remaining = fileEntries.filter(e => !(proj2.images || {})[e.source]);
  if (remaining.length) {
    run(node, [js('stage-v3-media.mjs'), manifest, htmlDir, join(uploads, site), join(projectDir, 'project.json'), mediaMap], 'media stage missing files');
    // Register batch (same shape as V4 04-register-media).
    const reg = join(projectDir, 'php', '04-register-media.php');
    if (!existsSync(reg)) {
      writeFileSync(reg, `<?php
// Register staged files (idempotent via _${site}_rel meta) - generated by convert.mjs
$base = '${uploads.replace(/\\/g, '/')}/${site}';
foreach (['img', 'svg'] as $sub) {
  $dir = $base . '/' . $sub;
  if (!is_dir($dir)) continue;
  foreach (array_diff(scandir($dir), ['.', '..']) as $f) {
    if (preg_match('/-\\d+x\\d+\\./', $f)) continue;
    $rel = $sub . '/' . $f;
    $found = get_posts(['post_type' => 'attachment', 'post_status' => 'any', 'numberposts' => 1, 'fields' => 'ids', 'meta_query' => [['key' => '_${site}_rel', 'value' => $rel]]]);
    if ($found) continue;
    $file = $base . '/' . $rel;
    $ext = strtolower(pathinfo($f, PATHINFO_EXTENSION));
    $mime = wp_check_filetype($file)['type'] ?: ($ext === 'avif' ? 'image/avif' : 'application/octet-stream');
    $id = wp_insert_attachment(['post_mime_type' => $mime, 'post_title' => $f, 'post_status' => 'inherit'], $file);
    if ($id && !is_wp_error($id)) update_post_meta($id, '_${site}_rel', $rel);
  }
}
$map = [];
foreach (['img', 'svg'] as $sub) {
  $dir = $base . '/' . $sub;
  if (!is_dir($dir)) continue;
  foreach (array_diff(scandir($dir), ['.', '..']) as $f) {
    if (preg_match('/-\\d+x\\d+\\./', $f)) continue;
    $rel = $sub . '/' . $f;
    $found = get_posts(['post_type' => 'attachment', 'post_status' => 'any', 'numberposts' => 1, 'fields' => 'ids', 'meta_query' => [['key' => '_${site}_rel', 'value' => $rel]]]);
    if ($found) $map[$f] = ['id' => (int)$found[0], 'url' => wp_get_attachment_url((int)$found[0])];
  }
}
file_put_contents($base . '/media-map.json', json_encode($map));
echo 'entries:' . count($map);
`);
    }
    gate('phpBatch', { file: reg, dir: join(projectDir, 'php') },
      'Register staged media (04-register-media.php), then --resume to finish the merge.');
  }
  return { complete: true };
}
function v3Build2() {
  if (doneHas('v3-build2')) return;
  run(node, [js('build-v3-tree.mjs'), join(projectDir, 'inventory.json'), join(projectDir, 'tokens'), join(projectDir, 'gen'), '--project', join(projectDir, 'project.json')], 'build #2');
  run(node, [js('validate-against-schema.mjs'), join(projectDir, 'gen', 'tree.json'), '--schema', join(projectDir, 'schema-snapshot.json'), '--mode', 'v3'], 'schema validate');
  run(node, [js('check-v3-gates.mjs'), join(projectDir, 'gen', 'tree.json')], 'v3 gates');
  markDone('v3-build2');
}
function v3ApplyPrep() {
  if (doneHas('v3-setcontent')) return;
  const postId = state.postIds.v3 || state.postIds[modeKey()];
  copyFileSync(join(projectDir, 'gen', 'tree.json'), join(uploads, site, 'tree-v3.json'));
  const residualSrc = join(projectDir, 'gen', 'residual.css');
  let residualNote = '';
  if (existsSync(residualSrc) && postId) {
    const up = join(uploads, 'h2e-residual');
    mkdirSync(up, { recursive: true });
    copyFileSync(residualSrc, join(up, `post-${postId}.css`));
    const muSrc = join(uploads, '..', 'mu-plugins', `h2e-residual-${postId}.php`);
    if (!existsSync(muSrc)) {
      writeFileSync(muSrc, `<?php\n// Generated (html-to-elementor-v3 pattern): enqueues the residual stylesheet for post ${postId}.\nadd_action('wp_enqueue_scripts', function () {\n    if (!is_singular() || get_queried_object_id() !== ${postId}) return;\n    $file = WP_CONTENT_DIR . '/uploads/h2e-residual/post-${postId}.css';\n    if (is_readable($file)) wp_enqueue_style('h2e-residual-${postId}', content_url('uploads/h2e-residual/post-${postId}.css'), [], filemtime($file));\n}, 100);\n`);
    }
    residualNote = 'Residual CSS + Mu-Plugin written locally.';
  }
  const codePath = join(projectDir, 'php', 'set-content-v3.php');
  const treeRel = `uploads/${site}/tree-v3.json`;
  const pid = postId || 0;
  writeFileSync(codePath, `<?php
ini_set('memory_limit', '2048M');
set_time_limit(300);
$tree = json_decode(file_get_contents('${uploads.replace(/\\/g, '/')}/${site}/tree-v3.json'), true);
if (!is_array($tree)) return ['error' => 'tree decode failed'];
$input = new stdClass();
$input->post_id = ${pid};
$input->content = $tree;
$res = wp_get_ability('novamira/elementor-set-content')->execute($input);
if (is_wp_error($res)) return ['wp_error' => $res->get_error_code() . ': ' . $res->get_error_message()];
ini_set('memory_limit', '2048M');
\\Elementor\\Core\\Files\\CSS\\Post::create(${pid})->update();
delete_post_meta(${pid}, '_elementor_element_cache');
return ['set_content' => is_array($res) ? $res : (string)$res];
`);
  if (!postId) {
    gate('ability', { ability: 'novamira/create-post', params: { title: `${site} HTML – Pipeline V3`, slug: `${site}-html-v3`, status: 'draft', post_type: 'page', meta: { _wp_page_template: 'elementor_canvas' } }, saveAs: 'postIds.v3' },
      'Create the draft page, then --resume --post-id <id>.' + (residualNote ? ' ' + residualNote : ''));
  }
  markDone('v3-setcontent');
  gate('phpBatch', { file: codePath }, `Write tree to page ${postId} (set-content + CSS regen). ${residualNote}`);
}
function v3Menus() {
  const postId = state.postIds.v3 || state.postIds[modeKey()];
  if (!postId) { console.error('v3 menus need --post-id'); process.exit(3); }
  if (doneHas('v3-menus')) return;
  run(node, [js('assign-nav-menus.mjs'), projectDir, '--post-id', String(postId)], 'nav menus gen');
  const phpPath = join(projectDir, 'gen', 'assign-nav-menus.php');
  if (!existsSync(phpPath)) { markDone('v3-menus'); return; }
  copyFileSync(phpPath, join(projectDir, 'php', 'assign-nav-menus.php'));
  // Creation-only slice (assignment via edit-element, prime-OOM guard).
  let text = readFileSync(phpPath, 'utf8').replace(/^\s*<\?php\s*/, '');
  const cut = text.indexOf('$data = get_post_meta');
  const createCode = join(projectDir, 'php', 'menus-create.php');
  writeFileSync(createCode, '<?php\n' + (cut >= 0 ? text.slice(0, cut) : text) + '\nreturn $out;\n');
  // Widget->slug mapping from nav-menus.json (identical lists grouped).
  const menusJson = readJson(join(projectDir, 'gen', 'nav-menus.json'), []);
  const groups = new Map();
  for (const w of menusJson) {
    const key = JSON.stringify(w.items);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(w.widgetId);
  }
  const assignments = [];
  let gi = 0;
  for (const ids of groups.values()) {
    const slug = gi === 0 ? `${site}-nav` : `${site}-nav-${gi + 1}`;
    for (const id of ids) assignments.push({ id, slug, postId });
    gi++;
  }
  plan.menuAssignments = assignments;
  writeJson(planPath, plan);
  markDone('v3-menus');
  gate('phpBatch', { file: createCode }, `Create menus, then assign widgets via elementor-edit-element (assignments in apply-plan.json menuAssignments, post ${postId}).`);
}

// ---------------- V4 local phases ----------------
function v4Analyze() {
  const plan = join(projectDir, 'plan.json');
  if (existsSync(plan) && forcePhase !== 'v4-analyze') { console.log('v4 analyze: plan exists, skip'); return; }
  if (!V4) { console.error('V4 builder not found (pass --v4-builder or set H2E_V4_BUILDER)'); process.exit(1); }
  run(node, [join(V4, 'analyze.mjs'), htmlDir, plan], 'v4 analyze');
}
function v4Build() {
  if (!V4) { console.error('V4 builder not found'); process.exit(1); }
  const buildPath = join(projectDir, 'build.json');
  const prevLabels = existsSync(buildPath) ? (readJson(buildPath, {})?.designSystem?.classes || []).map(c => c.label) : null;
  run(node, [join(V4, 'build.mjs'), join(projectDir, 'plan.json'), buildPath, '--prefix', site], 'v4 build');
  run(node, [join(V4, 'validate.mjs'), buildPath], 'v4 validate');
  const labels = (readJson(buildPath, {})?.designSystem?.classes || []).map(c => c.label);
  const hash = createHash('sha256').update(labels.join('\n')).digest('hex').slice(0, 12);
  if (prevLabels && prevLabels.join('\n') !== labels.join('\n')) {
    console.log(`WARN: class labels changed vs previous build (${prevLabels.length} -> ${labels.length}, hash ${state.labelsHash} -> ${hash}). WP classes from the old build will orphan; reconcile + recreate will heal, but check for a builder label-format change.`);
  }
  state.labelsHash = hash;
  saveState();
  // Label diff vs WP class map (scoped first, legacy shared second).
  const scoped = join(uploads, site, 'class-map.json');
  const legacy = join(uploads, 'class-map.json');
  const cm = readJson(existsSync(scoped) ? scoped : legacy, {});
  const fresh = labels.filter(l => !cm[l]);
  console.log(`v4 labels: ${labels.length} total, ${labels.length - fresh.length} in WP map, ${fresh.length} new`);
  plan.v4LabelDiff = { total: labels.length, newCount: fresh.length, fresh };
  writeJson(planPath, plan);
}
function v4PrepMedia() {
  if (doneHas('v4-prepmedia')) return;
  run(node, [join(V4, 'prep-media.mjs'), join(projectDir, 'build.json'), htmlDir, uploads, site], 'v4 prep-media');
  markDone('v4-prepmedia');
}
function v4GenPass(pass) {
  const varmapAbs = join(projectDir, 'varmap.json');
  if (!existsSync(varmapAbs)) writeJson(varmapAbs, {});
  const mapsEmpty = join(projectDir, 'maps-empty.json');
  if (!existsSync(mapsEmpty)) writeJson(mapsEmpty, {});
  const baseArgs = [join(V4, 'gen-apply-php.mjs'), join(projectDir, 'build.json')];
  if (pass === 1) {
    run(node, [...baseArgs, join(projectDir, 'build.json'), mapsEmpty, varmapAbs, uploads, join(projectDir, 'php'), '--subdir', site, '--meta-key', `_${site}_rel`, '--ready-file', `${site}-classesready.json`, '--batch', '2'], 'v4 gen pass1');
  } else {
    const postId = state.postIds.v4 || state.postIds[modeKey()];
    const scoped = join(uploads, site, 'class-map.json');
    const legacy = join(uploads, 'class-map.json');
    const cm = readJson(existsSync(scoped) ? scoped : legacy, {});
    writeJson(join(projectDir, 'class-map.json'), cm);
    run(node, [...baseArgs, join(projectDir, 'resolved.json'), join(projectDir, 'class-map.json'), varmapAbs, uploads, join(projectDir, 'php'), '--subdir', site, '--meta-key', `_${site}_rel`, '--ready-file', `${site}-classesready.json`, '--batch', '2', ...(postId ? ['--post', String(postId)] : [])], 'v4 gen pass2');
  }
}
function v4MapsResolve() {
  const vm = readJson(join(projectDir, 'varmap.json'), {});
  const mm = readJson(join(uploads, site, 'media-map.json'), {});
  const media = {}, mediaUrls = {};
  for (const [k, v] of Object.entries(mm)) { media[k] = v.id; mediaUrls[k] = v.url; }
  const scoped = join(uploads, site, 'class-map.json');
  const legacy = join(uploads, 'class-map.json');
  const cm = readJson(existsSync(scoped) ? scoped : legacy, {});
  const ready = readJson(join(projectDir, 'resolved.json'), {})?.classesReady || [];
  const classes = {};
  for (const e of ready) if (cm[e.label]) classes[e.label] = cm[e.label];
  writeJson(join(projectDir, 'maps.json'), { variables: vm, classes, media, mediaUrls });
  const r = spawnSync(node, [join(V4, 'resolve.mjs'), join(projectDir, 'build.json'), join(projectDir, 'maps.json'), join(projectDir, 'resolved.json')], { stdio: 'inherit' });
  return r.status === 0;
}
function v4Run() {
  v4Analyze();
  v4Build();
  v4PrepMedia();
  v4GenPass(1);
  const postId = state.postIds.v4 || state.postIds[modeKey()];
  const steps = [];
  if (!postId) steps.push({ kind: 'ability', ability: 'novamira/create-post', params: { title: `${site} HTML – Pipeline V4`, slug: `${site}-html-v4`, status: 'draft', post_type: 'page', meta: { _wp_page_template: 'elementor_canvas' } }, saveAs: 'postIds.v4' });
  for (const f of ['01-reconcile.php', '02-create-vars.php', '04-register-media.php']) {
    if (existsSync(join(projectDir, 'php', f))) steps.push({ kind: 'phpBatch', file: join(projectDir, 'php', f) });
  }
  plan.steps.push(...steps);
  writeJson(planPath, plan);
  saveState();
  console.log('\n[MCP GATE] Execute V4 pass-1 batches (create page first if listed, then 01/02/04), then --resume --post-id <id>.');
  console.log(`Plan: ${planPath}`);
  process.exit(3);
}
function v4Continue() {
  // After pass-1 gate: resolve pass 1 (classesReady), gen pass 2, gate batches.
  if (!existsSync(join(projectDir, 'varmap.json')) || !existsSync(join(uploads, site, 'media-map.json'))) {
    console.error('varmap/media-map missing - pass-1 batches not executed yet.'); process.exit(3);
  }
  const scoped = join(uploads, site, 'class-map.json');
  const legacy = join(uploads, 'class-map.json');
  const cm = readJson(existsSync(scoped) ? scoped : legacy, {});
  writeJson(join(projectDir, 'class-map.json'), cm);
  if (!doneHas('v4-resolve1')) {
    const vm = readJson(join(projectDir, 'varmap.json'), {});
    const mm = readJson(join(uploads, site, 'media-map.json'), {});
    const media = {}, mediaUrls = {};
    for (const [k, v] of Object.entries(mm)) { media[k] = v.id; mediaUrls[k] = v.url; }
    writeJson(join(projectDir, 'maps.json'), { variables: vm, classes: {}, media, mediaUrls });
    run(node, [join(V4, 'resolve.mjs'), join(projectDir, 'build.json'), join(projectDir, 'maps.json'), join(projectDir, 'resolved.json')], 'v4 resolve pass1');
    markDone('v4-resolve1');
  }
  v4GenPass(2);
  const phpDir = join(projectDir, 'php');
  const batches = readdirSync(phpDir).filter(f => /^03-create-classes-\d+\.php$/.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!batches.length) {
    markDone('v4-classes-applied');
    v4Finish();
    return;
  }
  const steps = batches.map(f => ({ kind: 'phpBatch', file: join(phpDir, f) }));
  steps.push({ kind: 'phpBatch', file: join(phpDir, '01-reconcile.php'), note: 'Reconcile after class batches (heals map from WP)' });
  plan.steps.push(...steps);
  writeJson(planPath, plan);
  saveState();
  console.log('\n[MCP GATE] Execute class batches + reconcile, then --resume.');
  console.log(`Plan: ${planPath}`);
  process.exit(3);
}
function v4Finish() {
  if (doneHas('v4-setcontent')) { console.log('v4 set-content already gated/executed - done.'); return; }
  const ok = v4MapsResolve();
  if (!ok) {
    console.error('Resolve still has missing entries - re-run reconcile (01) via MCP, then --resume.');
    process.exit(3);
  }
  const resolved = readJson(join(projectDir, 'resolved.json'), {});
  writeFileSync(join(uploads, site, 'tree.json'), JSON.stringify(resolved.tree));
  const muPath = join(uploads, '..', 'mu-plugins', `${site}-fonts.php`);
  if (!existsSync(muPath)) {
    writeFileSync(muPath, `<?php\n// ${site} replica fonts (prep-media staging, html-to-elementor pipeline).\nadd_action('wp_enqueue_scripts', function () {\n    $css = WP_CONTENT_DIR . '/uploads/${site}/fonts.css';\n    if (file_exists($css)) {\n        wp_enqueue_style('${site}-fonts', content_url('uploads/${site}/fonts.css'), [], '20261212');\n    }\n}, 5);\n`);
  }
  const postId = state.postIds.v4 || state.postIds[modeKey()];
  markDone('v4-setcontent');
  gate('phpBatch', { file: join(projectDir, 'php', '05-set-content.php') },
    `Final resolve clean (missing 0). Tree copied to uploads/${site}/tree.json, fonts Mu-Plugin written. Execute 05 (post ${postId || '?'}), then QA.`);
}

// ---------------- driver ----------------
function runV3() {
  v3Capture();
  v3Tokens();
  v3Snapshots();
  v3Project();
  v3Preflight();
  if (!doneHas('v3-kittokens')) {
    const hasResults = readdirSync(projectDir).filter(f => /^token-result.*\.json$/.test(f)).length > 0;
    if (hasResults) v3KitTokensResume();
    else v3KitTokens(); // gates (exits) when creates are needed
  }
  v3Build1();
  v3StageMerge();
  v3Build2();
  v3ApplyPrep();
  state.postIds.v3 = state.postIds.v3 || state.postIds[modeKey()];
  v3Menus();
  console.log('\nV3 local chain complete. QA: scripts/qa-verify.mjs (fresh admin link).');
}
function runV4() {
  if (!doneHas('v4-resolve1')) {
    if (!RESUME) { v4Run(); return; }
    v4Continue(); // resolve1 + gen2 + class-batch gate (exits 3)
    return;
  }
  if (!doneHas('v4-classes-applied')) {
    // Classes gate was executed on the previous invocation when the
    // batch list is now empty; otherwise loop through v4Continue once
    // more (gen2 shrinks the remaining batches each round).
    const phpDir = join(projectDir, 'php');
    const batches = existsSync(phpDir) ? readdirSync(phpDir).filter(f => /^03-create-classes-\d+\.php$/.test(f)) : [];
    if (batches.length) {
      const scoped = join(uploads, site, 'class-map.json');
      const legacy = join(uploads, 'class-map.json');
      const cm = readJson(existsSync(scoped) ? scoped : legacy, {});
      const ready = readJson(join(projectDir, 'resolved.json'), {})?.classesReady || [];
      const missing = ready.filter(e => !cm[e.label]).length;
      if (missing > 0) { v4Continue(); return; }
    }
    markDone('v4-classes-applied');
  }
  v4Finish();
}

if (mode === 'v3' || mode === 'both') {
  runV3();
}
if (mode === 'v4' || mode === 'both') {
  if (!V4) { console.error('V4 builder not found - pass --v4-builder'); process.exit(1); }
  runV4();
}
console.log('\nConvert driver finished (all requested local phases done).');
