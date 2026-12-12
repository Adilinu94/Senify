#!/usr/bin/env node
/**
 * Apply preparation + hash guard (pipeline Phase 4).
 *
 * Slices gen/tree.json into gen/apply-main.json (first root = the page root;
 * the other roots are breakpoint variant copies), hashes the exact bytes,
 * counts elements, and writes gen/apply-manifest.json + gen/apply.php.
 * apply.php (for novamira/execute-php) re-fetches apply-main.json from the
 * local HTTP server, verifies its sha256 against the manifest value, and -
 * when --existing-hash was supplied - verifies the target post's current
 * _elementor_data hash. Any mismatch aborts BEFORE any write ("changed data
 * between preflight and apply means the run is invalid" - pipeline-build-plan
 * Phase 4). On success it backs up the current _elementor_data to
 * uploads/h2e-backups/, writes via novamira/elementor-set-content, regenerates
 * the post CSS and primes the element cache - both in this high-memory
 * request, because the 256MB frontend must never regenerate either (large
 * trees OOM there, proven 10.12.2026 on #1878). When gen/residual.css
 * exists (generator Stufe 3), it is uploaded and enqueued for this post
 * via a linted per-post mu-plugin (h2e-residual-<id>.php).
 *
 * Usage:
 *   node prepare-apply.mjs <projectDir> --post-id <id> [--existing-hash <sha256>] [--port 8770] [--roots auto|first|all] (default auto: first only when extra roots are text-identical variant copies, else all)
 */
import {readFileSync, writeFileSync, existsSync, unlinkSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Generated-PHP lint gate (see import-media.mjs): fail here, not in execute-php.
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

const args = process.argv.slice(2);
let projectDir = null, postId = null, existingHash = null, port = 8770, rootsMode = 'auto', genDirName = 'gen';
let navMenusPath = null, skipAssign = false, allowStaleNav = false, requireVerified = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--post-id') postId = parseInt(args[++i], 10);
  else if (args[i] === '--existing-hash') existingHash = args[++i];
  else if (args[i] === '--port') port = parseInt(args[++i], 10);
  else if (args[i] === '--roots') rootsMode = args[++i];
  else if (args[i] === '--gen-dir') genDirName = args[++i];
  else if (args[i] === '--nav-menus') navMenusPath = args[++i];
  else if (args[i] === '--skip-assign') skipAssign = true;
  else if (args[i] === '--allow-stale-nav') allowStaleNav = true;
  else if (args[i] === '--require-verified') requireVerified = true;
  else if (!projectDir) projectDir = args[i];
  else throw new Error(`Unexpected argument: ${args[i]}`);
}
if (!['auto', 'first', 'all'].includes(rootsMode)) throw new Error(`--roots must be auto|first|all, got "${rootsMode}"`);
if (!projectDir || !postId) throw new Error('Usage: node prepare-apply.mjs <projectDir> --post-id <id> [--existing-hash <sha256>] [--port 8770] [--roots auto|first|all] [--gen-dir <name>] [--nav-menus <path>] [--skip-assign] [--allow-stale-nav] [--require-verified]');
projectDir = resolve(projectDir);
const genDir = join(projectDir, genDirName);
const treePath = join(genDir, 'tree.json');
if (!existsSync(treePath)) throw new Error(`tree.json not found: ${treePath} (run build-v3-tree.mjs first)`);
const tree = JSON.parse(readFileSync(treePath, 'utf8'));
if (!Array.isArray(tree) || !tree.length) throw new Error('tree.json is not a non-empty array');

// 'first' is only safe when every extra root is a breakpoint variant copy of
// root 0 (Framer exports). Classic HTML exports keep real sibling roots
// (skip-link/header/main/...) with disjoint texts - slicing to first would
// silently drop most of the page while apply still reports success
// (golfclub-issum, 11.12.2026: 1 of 7 roots applied, blank page). 'auto'
// decides by text signature: an extra root is a variant copy only when all
// its leaf texts are contained in root 0 (an elementful root without any
// texts counts as unique content unless root 0 is textless too).
let rootsModeUsed = rootsMode;
let rootsReason = `explicit --roots ${rootsMode}`;
if (rootsMode === 'auto') {
  const textsOf = (root) => {
    const out = new Set();
    (function walkN(n) {
      const t = String(n.settings?.editor || n.settings?.title || n.settings?.text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      if (t) out.add(t.slice(0, 120));
      (n.elements || []).forEach(walkN);
    })(root);
    return out;
  };
  const countOf = (root) => { let c = 0; (function walkC(n) { c++; (n.elements || []).forEach(walkC); })(root); return c; };
  const firstTexts = textsOf(tree[0]);
  const isVariantCopy = (root) => {
    const texts = textsOf(root);
    if (texts.size === 0) return firstTexts.size === 0;
    return [...texts].every(t => firstTexts.has(t));
  };
  const uniqueRoots = tree.slice(1).filter(r => !isVariantCopy(r));
  rootsModeUsed = uniqueRoots.length ? 'all' : 'first';
  rootsReason = `auto: ${uniqueRoots.length}/${tree.length - 1} extra roots with unique content -> ${rootsModeUsed} (${uniqueRoots.reduce((a, r) => a + countOf(r), 0)} elements in unique roots)`;
}
const applyData = rootsModeUsed === 'all' ? tree : [tree[0]];
const raw = JSON.stringify(applyData);
const sha256 = createHash('sha256').update(raw).digest('hex');
let elements = 0;
(function count(els) { for (const e of els || []) { elements++; count(e.elements); } })(applyData);

// Verified-build preflight (r72): apply-local.mjs records the last
// live-verified apply hash in gen/verified-build.json (post + timestamp)
// after a successful canvas check. A later prepare whose tree hash differs
// from that record means the tree changed since verification (parallel
// session edits, stale gen copy) - warn loudly, or fail with
// --require-verified. No record = first apply (info only).
let verifiedInfo = null;
{
  const vPath = join(genDir, 'verified-build.json');
  if (existsSync(vPath)) {
    try {
      const v = JSON.parse(readFileSync(vPath, 'utf8'));
      verifiedInfo = {path: vPath, tree_sha256: v.tree_sha256 || null, post_id: v.post_id ?? null, at: v.at || null, matches: v.tree_sha256 === sha256};
      if (!verifiedInfo.matches) {
        const msg = `tree hash ${sha256.slice(0, 12)} differs from last verified build ${String(v.tree_sha256 || '').slice(0, 12)} (post ${v.post_id}, ${v.at}) - the tree changed since live verification (parallel edits? stale gen copy?)`;
        if (requireVerified) throw new Error(`verified-build preflight FAILED: ${msg} (pass without --require-verified to apply anyway)`);
        console.log(`WARNING verified-build: ${msg}`);
      } else {
        console.log(`verified-build: tree matches last verified apply (post ${v.post_id}, ${v.at})`);
      }
    } catch (e) {
      if (requireVerified) throw e;
      console.log(`WARNING verified-build: cannot read ${vPath} (${e.message})`);
    }
  } else if (requireVerified) {
    throw new Error('verified-build preflight FAILED: no verified-build.json in gen dir - apply once via apply-local.mjs first (or drop --require-verified)');
  }
}

// Nav-menu consistency (r71): the WP menu assignment is a separate
// generated script (gen/assign-nav-menus.php) that must run after the
// content apply - forgetting it renders a stale/default menu silently
// (chocolate r70: old 6-item menu with CTA duplicate). Fail prepare
// when the tree's nav-menu widgets and nav-menus.json disagree, and
// regenerate the assign script fresh for this tree/post.
const navWidgetIds = [];
(function collectNav(els) { for (const e of els || []) { if (e.widgetType === 'nav-menu') navWidgetIds.push(e.id); collectNav(e.elements); } })(applyData);
let navMenusInfo = null;
{
  const nmPath = navMenusPath ? resolve(navMenusPath)
    : existsSync(join(genDir, 'nav-menus.json')) ? join(genDir, 'nav-menus.json')
    : join(projectDir, 'nav-menus.json');
  if (!existsSync(nmPath)) {
    if (navWidgetIds.length && !allowStaleNav) {
      throw new Error(`nav-menu widgets present (${navWidgetIds.length}) but no nav-menus.json found (looked at ${nmPath}) - copy the build's nav-menus.json next to tree.json or pass --nav-menus <path>, otherwise the frontend renders a stale/default menu`);
    }
  } else {
    const entries = JSON.parse(readFileSync(nmPath, 'utf8'));
    const entryIds = entries.map(e => e.widgetId);
    const stale = entryIds.filter(id => !navWidgetIds.includes(id));
    const missing = navWidgetIds.filter(id => !entryIds.includes(id));
    navMenusInfo = {path: nmPath, entries: entries.length, stale, missing};
    if ((stale.length || missing.length) && !allowStaleNav) {
      throw new Error(`nav-menus.json out of sync with tree.json: stale widget ids [${stale.join(', ')}], widgets without entry [${missing.join(', ')}] - re-copy the fresh build's nav-menus.json or pass --allow-stale-nav`);
    }
    if (stale.length || missing.length) console.log(`WARNING nav-menus out of sync (--allow-stale-nav): stale [${stale.join(', ')}] missing [${missing.join(', ')}]`);
    if (!skipAssign && entries.length && !missing.length) {
      const scriptDir = dirname(fileURLToPath(import.meta.url));
      const r = spawnSync(process.execPath, [join(scriptDir, 'assign-nav-menus.mjs'), projectDir, '--post-id', String(postId), ...(genDirName !== 'gen' ? ['--gen-dir', genDirName] : [])], {encoding: 'utf8'});
      if (r.status !== 0) throw new Error(`assign-nav-menus generation failed: ${String(r.stderr || r.stdout || '').slice(0, 400)}`);
      console.log(`nav-menus: ${entries.length} entries in sync with tree - gen/assign-nav-menus.php regenerated (execute after apply; apply-local.mjs runs both)`);
    }
  }
}

const applyPath = join(genDir, 'apply-main.json');
writeFileSync(applyPath, raw);

// Residual CSS (generator Stufe 3): computed values Elementor V3 controls
// cannot express ship as gen/residual.css with .h2e-r-<treeIndex> classes.
// The generated apply uploads it to uploads/h2e-residual/post-<id>.css and
// installs a linted per-post mu-plugin that enqueues it on that post only
// (wp_add_inline_style would not survive the apply request).
const residualPath = join(genDir, 'residual.css');
const hasResidual = existsSync(residualPath) && readFileSync(residualPath, 'utf8').trim().length > 0;
const residualCssB64 = hasResidual ? readFileSync(residualPath).toString('base64') : '';
const residualMuPhp = !hasResidual ? '' : [
  '<?php',
  '// Generated by scripts/prepare-apply.mjs (html-to-elementor-v3): enqueues the residual stylesheet for this post.',
  '// Residual value classes (.h2e-r-<treeIndex>) are emitted by build-v3-tree.mjs for computed',
  '// values Elementor V3 controls cannot express (transform/filter/backdrop-filter/blend/system-font/gradient-text).',
  `add_action('wp_enqueue_scripts', function () {`,
  `    if (!is_singular() || get_queried_object_id() !== ${postId}) return;`,
  `    $file = WP_CONTENT_DIR . '/uploads/h2e-residual/post-${postId}.css';`,
  `    if (is_readable($file)) wp_enqueue_style('h2e-residual-${postId}', content_url('uploads/h2e-residual/post-${postId}.css'), [], filemtime($file));`,
  // Priority 100: theme and Elementor enqueue at the default priority 10;
  // the residual sheet must print after both so its declarations win ties.
  `}, 100);`,
  '',
].join('\n');
const residualMuB64 = hasResidual ? Buffer.from(residualMuPhp, 'utf8').toString('base64') : '';
if (hasResidual) {
  const muPath = join(genDir, 'residual-mu.php');
  writeFileSync(muPath, residualMuPhp);
  lintPhp(muPath);
  console.log(`residual.css: ${readFileSync(residualPath).length} bytes -> uploads/h2e-residual/post-${postId}.css + mu-plugin h2e-residual-${postId}.php (gen/residual-mu.php linted)`);
}
const manifest = {
  post_id: postId, file: 'apply-main.json', sha256, bytes: Buffer.byteLength(raw),
  elements, roots_total: tree.length, roots_mode: rootsModeUsed, roots_requested: rootsMode, roots_reason: rootsReason,
  existing_hash: existingHash, prepared_at: new Date().toISOString(),
  residual_css: hasResidual ? {file: 'residual.css', bytes: readFileSync(residualPath).length, mu_plugin: `h2e-residual-${postId}.php`} : null,
  nav_menus: navMenusInfo,
  verified_build: verifiedInfo,
};
writeFileSync(join(genDir, 'apply-manifest.json'), JSON.stringify(manifest, null, 2));

const php = [
  "// Generated by scripts/prepare-apply.mjs - run via novamira/execute-php.",
  `// Prerequisite: local HTTP server for the project dir on port ${port}:`,
  `//   python -m http.server ${port} --bind 127.0.0.1 --directory "${projectDir}"`,
  "ini_set('memory_limit', '2048M');",
  "set_time_limit(300);",
  `$postId = ${postId};`,
  `$expectedHash = ${JSON.stringify(sha256)};`,
  `$expectedExistingHash = ${JSON.stringify(existingHash)};`,
  `$url = 'http://127.0.0.1:${port}/${genDirName}/apply-main.json';`,
  "$raw = @file_get_contents($url);",
  "if ($raw === false) return ['error' => 'fetch failed: ' . $url];",
  "$actualHash = hash('sha256', $raw);",
  "if ($actualHash !== $expectedHash) return ['error' => 'hash_mismatch', 'expected' => $expectedHash, 'actual' => $actualHash, 'note' => 'apply-main.json changed since prepare-apply - re-run prepare + review, nothing was written'];",
  "$tree = json_decode($raw, true);",
  "if (!is_array($tree)) return ['error' => 'decode failed'];",
  "$existing = get_post_meta($postId, '_elementor_data', true);",
  "$existingHash = hash('sha256', is_string($existing) ? $existing : (string) wp_json_encode($existing));",
  "if ($expectedExistingHash !== null && $existingHash !== $expectedExistingHash) return ['error' => 'existing_hash_mismatch', 'expected' => $expectedExistingHash, 'actual' => $existingHash, 'note' => 'target post changed since preflight (parallel session?) - re-preflight, nothing was written'];",
  "// Backup of the current page data before the write (uploads/h2e-backups/).",
  "$up = wp_upload_dir(); $backupDir = $up['basedir'] . '/h2e-backups';",
  "if (!is_dir($backupDir)) wp_mkdir_p($backupDir);",
  "$backup = $backupDir . '/post-' . $postId . '-' . date('Ymd-His') . '-before-apply.json';",
  "file_put_contents($backup, is_string($existing) ? $existing : (string) wp_json_encode($existing));",
  "$ability = wp_get_ability('novamira/elementor-set-content');",
  "$result = $ability->execute(['post_id' => $postId, 'content' => $tree]);",
  "if (is_wp_error($result)) return ['wp_error' => $result->get_error_code(), 'message' => $result->get_error_message(), 'backup' => $backup];",
  // Overtake run hardening: the ability reports failures as result arrays
  // (not WP_Error). A failed write must abort BEFORE css/cache steps -
  // otherwise a stale tree renders as if the apply had succeeded
  // (Chocolate #1986 first-apply failure mode).
  "if (!is_array($result) || ($result['success'] ?? false) !== true) return ['apply_failed' => true, 'result_error' => is_array($result) ? ($result['error'] ?? $result) : $result, 'backup' => $backup, 'note' => 'nothing rendered; fix the tree and re-run prepare-apply'];",
  // NEVER just unlink the post CSS: frontend regeneration runs at 256 MB and
  // OOM-fatals on large pages (proven 10.12.2026 on #1988). Regenerate here,
  // inside this high-memory request (API per Elementor core/files/manager.php).
  // Re-raise the limit before each heavy step: executing the set-content
  // ability resets memory_limit to the WP admin limit (1024M) for the rest
  // of the request - the CSS parse of a ~2000-element tree peaks above that
  // (overtake run: 1046MB at the CSS step, deterministic OOM at 1024M cap).
  "ini_set('memory_limit', '2048M');",
  "$cssFile = \\Elementor\\Core\\Files\\CSS\\Post::create($postId);",
  "$cssFile->update();",
  "$cssPath = $up['basedir'] . '/elementor/css/post-' . $postId . '.css';",
  "$cssExists = file_exists($cssPath);",
  // Prime the element cache in this high-memory request + render probe: a
  // cache miss at the 256MB frontend re-renders every element (controls
  // parsing) and OOM-fatals on large trees. print_elements also proves the
  // tree renders at all before anything is handed back as success.
  "ini_set('memory_limit', '2048M');",
  "delete_post_meta($postId, '_elementor_element_cache');",
  "$doc = \\Elementor\\Plugin::$instance->documents->get_doc_for_frontend($postId);",
  "$primedBytes = 0;",
  "if ($doc) { $elsNow = json_decode((string) get_post_meta($postId, '_elementor_data', true), true); if (is_array($elsNow)) { ob_start(); $doc->print_elements($elsNow); $primedBytes = strlen((string) ob_get_clean()); } }",
  "$primed = get_post_meta($postId, '_elementor_element_cache', true) !== '';",
  // Residual CSS enqueue (only after a successful write): upload the
  // stylesheet and install the per-post mu-plugin via shadow-write
  // (token_get_all lint in this request, atomic rename - SKILL section 7).
  `$residualError = null; $residualCssFile = null; $residualMuFile = null; $residualCleaned = null;`,
  hasResidual ? `$residualCss = base64_decode('${residualCssB64}', true); $residualMu = base64_decode('${residualMuB64}', true);` : '',
  hasResidual ? "if ($residualCss === false || $residualMu === false) { $residualError = 'base64 decode failed'; }" : '',
  hasResidual ? "if ($residualError === null) {" : '',
  hasResidual ? "  $resDir = $up['basedir'] . '/h2e-residual';" : '',
  hasResidual ? "  if (!is_dir($resDir)) wp_mkdir_p($resDir);" : '',
  hasResidual ? "  $residualCssFile = $resDir . '/post-' . $postId . '.css';" : '',
  hasResidual ? "  file_put_contents($residualCssFile, $residualCss);" : '',
  hasResidual ? "  $muDir = WP_CONTENT_DIR . '/mu-plugins';" : '',
  hasResidual ? "  if (!is_dir($muDir)) wp_mkdir_p($muDir);" : '',
  hasResidual ? "  $residualMuFile = $muDir . '/h2e-residual-' . $postId . '.php';" : '',
  hasResidual ? "  if (file_exists($residualMuFile)) copy($residualMuFile, $backupDir . '/post-' . $postId . '-' . date('Ymd-His') . '-before-residual-mu.php');" : '',
  hasResidual ? "  try { token_get_all($residualMu, TOKEN_PARSE); $tmpMu = $residualMuFile . '.tmp'; file_put_contents($tmpMu, $residualMu); rename($tmpMu, $residualMuFile); }" : '',
  hasResidual ? "  catch (Throwable $e) { $residualError = 'mu-plugin lint failed: ' . $e->getMessage(); }" : '',
  hasResidual ? "}" : '',
  // Rebuild without residual values: remove a previous apply's per-post files
  // so a stale stylesheet/mu-plugin cannot outlive the tree that needed it.
  !hasResidual ? `$staleCss = $up['basedir'] . '/h2e-residual/post-' . $postId . '.css'; $staleMu = WP_CONTENT_DIR . '/mu-plugins/h2e-residual-' . $postId . '.php';` : '',
  !hasResidual ? `$residualCleaned = ['css' => file_exists($staleCss) ? unlink($staleCss) : null, 'mu' => file_exists($staleMu) ? unlink($staleMu) : null];` : '',
  "return ['success' => $result['success'] ?? null, 'error' => $result['error'] ?? null,",
  "  'elements_written' => $result['elements_written'] ?? null, 'tree_sha256' => $actualHash,",
  "  'existing_hash_before' => $existingHash, 'backup' => $backup, 'peak_mb' => round(memory_get_peak_usage(true) / 1048576),",
  "  'css_exists' => $cssExists, 'css_bytes' => $cssExists ? filesize($cssPath) : null,",
  "  'element_cache_primed' => $primed, 'primed_html_bytes' => $primedBytes,",
  "  'residual_css_file' => $residualCssFile, 'residual_mu_file' => $residualMuFile, 'residual_error' => $residualError, 'residual_cleaned' => $residualCleaned];",
].join('\n');
const phpPath = join(genDir, 'apply.php');
writeFileSync(phpPath, php);
lintPhp(phpPath);

// Standalone residual binding for apply paths that do NOT run the full
// apply.php bundle (CLI runners, elementor-set-content via MCP, re-applies):
// without it, residual classes (transform/filter/...) sit unstyled in the
// frontend - proven on golfclub-issum #3158 (hero H1 translateX missing,
// heading rendered off-canvas). Same payloads + shadow-write as in apply.php.
if (hasResidual) {
  const bindPhp = [
    "// Generated by scripts/prepare-apply.mjs (html-to-elementor-v3): standalone residual binding.",
    "// Run AFTER the content write when apply.php was not used. Idempotent.",
    "ini_set('memory_limit', '2048M');",
    `$postId = ${postId};`,
    `$residualCss = base64_decode('${residualCssB64}', true); $residualMu = base64_decode('${residualMuB64}', true);`,
    "if ($residualCss === false || $residualMu === false) return ['error' => 'base64 decode failed'];",
    "$up = wp_upload_dir(); $backupDir = $up['basedir'] . '/h2e-backups';",
    "if (!is_dir($backupDir)) wp_mkdir_p($backupDir);",
    "$resDir = $up['basedir'] . '/h2e-residual';",
    "if (!is_dir($resDir)) wp_mkdir_p($resDir);",
    "$residualCssFile = $resDir . '/post-' . $postId . '.css';",
    "file_put_contents($residualCssFile, $residualCss);",
    "$muDir = WP_CONTENT_DIR . '/mu-plugins';",
    "if (!is_dir($muDir)) wp_mkdir_p($muDir);",
    "$residualMuFile = $muDir . '/h2e-residual-' . $postId . '.php';",
    "if (file_exists($residualMuFile)) copy($residualMuFile, $backupDir . '/post-' . $postId . '-' . date('Ymd-His') . '-before-residual-mu.php');",
    "try { token_get_all($residualMu, TOKEN_PARSE); $tmpMu = $residualMuFile . '.tmp'; file_put_contents($tmpMu, $residualMu); rename($tmpMu, $residualMuFile); }",
    "catch (Throwable $e) { return ['error' => 'mu-plugin lint failed: ' . $e->getMessage(), 'residual_css_file' => $residualCssFile]; }",
    "return ['success' => true, 'residual_css_file' => $residualCssFile, 'residual_css_bytes' => filesize($residualCssFile), 'residual_mu_file' => $residualMuFile];",
  ].join('\n');
  const bindPath = join(genDir, 'bind-residual.php');
  writeFileSync(bindPath, bindPhp);
  lintPhp(bindPath);
  console.log(`wrote ${bindPath} (standalone residual binding for non-bundle apply paths)`);
}

console.log(`apply-main.json: ${manifest.bytes} bytes, ${elements} elements, sha256 ${sha256.slice(0, 16)}... (roots ${rootsModeUsed} of ${tree.length} - ${rootsReason})`);
if (elements > 1000) console.log(`WARNING: ${elements} elements - frontend render at 256MB is at risk (priming in apply.php mitigates; verify with check-breakpoints.mjs after apply).`);
console.log(`wrote ${join(genDir, 'apply-manifest.json')} and ${phpPath}`);
console.log(`next: serve the project dir on port ${port}, execute gen/apply.php via novamira/execute-php (code = file contents), then rerun check-rendered-seo / frontend comparison.`);
