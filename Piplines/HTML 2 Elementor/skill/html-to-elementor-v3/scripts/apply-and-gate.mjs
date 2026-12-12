#!/usr/bin/env node
/**
 * One-command apply + verify for evidence drafts (Runde 43 optimization).
 *
 * Replaces the hand-assembled shell chain (cookie php -> apply runner ->
 * CSS/cache prime -> warm-up -> gates) that every session previously
 * re-derived in %TEMP%: cookie generation with retry (DB contention under
 * parallel sessions made single-shot generation flaky), V3 apply delegated
 * to apply-local.mjs, V4 apply through the local runner, separate CSS and
 * element-cache prime runs, warm-up fetches (post-apply prime window =
 * transient false measurements, golfclub V3 0.64 case), rendered +
 * breakpoint gates, and an evidence.json append in the project dir
 * (page id / gen dir / tree sha / verdicts / ratios - the bookkeeping that
 * previously lived only as CHANGELOG prose).
 *
 * Usage:
 *   node apply-and-gate.mjs --project-dir <dir> --post-id <id> --mode v3|v4
 *     --gen-dir <name> [--source <htmlFile>] [--site <name>]
 *     [--skip-apply] [--skip-gates] [--manifest <package.json>]
 *
 * Exit: 0 = applied (or skipped) and all run gates PASS; 1 otherwise;
 * 2 = cookie generation failed after retries (nothing applied).
 */
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, dirname, resolve, parse} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir, tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {discoverLocalWp, renderRunnerPhp, runPhpApply} from './lib/localwp.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const has = (name) => argv.includes('--' + name);
const projectDir = opt('project-dir');
const postId = parseInt(opt('post-id', ''), 10);
const mode = opt('mode', 'v4');
const genDirName = opt('gen-dir', mode === 'v4' ? 'gen-v4' : 'gen');
const source = opt('source');
if (!projectDir || !postId || !['v3', 'v4'].includes(mode)) {
  throw new Error('Usage: node apply-and-gate.mjs --project-dir <dir> --post-id <id> --mode v3|v4 --gen-dir <name> [--source <htmlFile>] [--site <name>] [--skip-apply] [--skip-gates] [--manifest <package.json>]');
}
const scriptDir = dirname(fileURLToPath(import.meta.url));
const sessionDir = join(tmpdir(), 'h2e-check', 'sessions', 'post-' + postId);
mkdirSync(sessionDir, {recursive: true});
const localwp = discoverLocalWp({homeDir: homedir(), siteName: opt('site')});
const runnerPath = join(sessionDir, 'runner.php');
writeFileSync(runnerPath, renderRunnerPhp(localwp.wpLoad));
const siteUrl = `https://${localwp.siteName}.local/?page_id=${postId}`;
console.log(`[apply-and-gate] site=${localwp.siteName} post=${postId} mode=${mode} gen=${genDirName}`);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let snippetSeq = 0;
function runSnippet(code, envExtra = {}) {
  const file = join(sessionDir, `snippet-${snippetSeq++}.php`);
  writeFileSync(file, code);
  const saved = {};
  for (const [k, v] of Object.entries(envExtra)) { saved[k] = process.env[k]; process.env[k] = String(v); }
  try {
    const res = runPhpApply({phpExe: localwp.phpExe, ini: localwp.ini, runnerPath, targetFile: file});
    return res;
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

// ---- 1. Cookie (retry: generation flakes under parallel DB load) ----------
async function makeCookie() {
  const code = [
    "$user_id = 1; $exp = time() + 3600;",
    "$token = WP_Session_Tokens::get_instance($user_id)->create($exp);",
    "return 'wordpress_logged_in_' . COOKIEHASH . '=' . wp_generate_auth_cookie($user_id, $exp, 'logged_in', $token);",
  ].join('\n');
  for (let attempt = 1; attempt <= 10; attempt++) {
    const res = runSnippet(code);
    const cookie = res.json?.return_value;
    if (typeof cookie === 'string' && /^wordpress_logged_in_[a-f0-9]+=.+/.test(cookie.trim())) return cookie.trim();
    console.log(`[apply-and-gate] cookie attempt ${attempt} failed, retrying`);
    await sleep(4000);
  }
  return null;
}
const cookie = await makeCookie();
if (!cookie) { console.error('[apply-and-gate] cookie generation failed after 10 attempts - aborting before any write'); process.exit(2); }
console.log('[apply-and-gate] cookie ok');

// ---- 1b. Custom-font self-heal (Runde 43, MN root cause) -------------------
// An elementor_font post WITHOUT the 'custom' taxonomy term never gets an
// @font-face (Founders Grotesk Condensed, post 1975: family in CSS, font
// silently falling back - tablet segment drifts +1225/-864px, verdict still
// PASS). fonts.registered in project.json only CLAIMS registration, so the
// wrapper verifies the term for every registered family with a font post
// and assigns it when missing (additive, idempotent).
let fontHeal = [];
try {
  const proj = JSON.parse(readFileSync(join(resolve(projectDir), 'project.json'), 'utf8'));
  const families = (proj.fonts?.registered || []).filter(f => typeof f === 'string' && f.trim());
  if (families.length) {
    const code = [
      "$titles = json_decode((string) getenv('FONT_TITLES'), true) ?: [];",
      "$term = term_exists('custom', 'elementor_font_type');",
      "if (!$term) { $r = wp_insert_term('custom', 'elementor_font_type', ['slug' => 'custom']); $term = is_wp_error($r) ? null : $r; }",
      "$fixed = [];",
      "foreach ($titles as $t) { $p = get_page_by_title($t, OBJECT, 'elementor_font'); if (!$p) continue;",
      "  $terms = wp_get_object_terms($p->ID, 'elementor_font_type', ['fields' => 'slugs']);",
      "  if (!in_array('custom', (array) $terms, true)) { wp_set_object_terms($p->ID, 'custom', 'elementor_font_type', true); $fixed[] = $t; } }",
      "return ['fixed' => $fixed];",
    ].join('\n');
    const res = runSnippet(code, {FONT_TITLES: JSON.stringify(families)});
    fontHeal = res.json?.return_value?.fixed || [];
    console.log('[apply-and-gate] font terms ok' + (fontHeal.length ? ` (fixed: ${fontHeal.join(', ')})` : ''));
  }
} catch (e) {
  console.error('[apply-and-gate] font self-heal failed (continuing): ' + e.message);
}

// ---- 2. Apply --------------------------------------------------------------
let treeSha = null;
let applied = false;
if (!has('skip-apply')) {
  if (mode === 'v3') {
    const r = spawnSync(process.execPath, [join(scriptDir, 'apply-local.mjs'), '--project-dir', projectDir, '--post-id', String(postId), '--gen-dir', genDirName, ...(opt('site') ? ['--site', opt('site')] : [])], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
    process.stdout.write(String(r.stdout || ''));
    process.stderr.write(String(r.stderr || ''));
    if (r.status !== 0) { console.error('[apply-and-gate] apply-local failed'); process.exit(1); }
    applied = true;
  } else {
    const treePath = join(projectDir, genDirName, 'tree-v4.json');
    if (!existsSync(treePath)) throw new Error(`V4 tree missing: ${treePath}`);
    treeSha = createHash('sha256').update(readFileSync(treePath)).digest('hex');
    const code = [
      "$postId = (int) getenv('POST_ID');",
      "$roots = json_decode(file_get_contents(getenv('TREE_PATH')), true);",
      "if (!is_array($roots)) return ['success' => false, 'error' => 'tree invalid'];",
      "$resolve = function (&$els) use (&$resolve) { foreach ($els as &$el) { if (!is_array($el)) continue;",
      "  if (isset($el['settings']['image']['id']) && is_numeric($el['settings']['image']['id']) && (int) $el['settings']['image']['id'] > 0) { $u = wp_get_attachment_url((int) $el['settings']['image']['id']); if ($u) $el['settings']['image']['url'] = $u; }",
      "  if (!empty($el['elements']) && is_array($el['elements'])) $resolve($el['elements']); } };",
      "$resolve($roots);",
      "$ability = wp_get_ability('novamira/elementor-set-content');",
      "$res = $ability->execute(['post_id' => $postId, 'content' => $roots]);",
      "return ['success' => is_array($res) ? ($res['success'] ?? null) : null, 'error' => is_wp_error($res) ? $res->get_error_message() : (is_array($res) ? ($res['error'] ?? null) : null)];",
    ].join('\n');
    const res = runSnippet(code, {POST_ID: postId, TREE_PATH: treePath});
    const rv = res.json?.return_value;
    console.log('[apply-and-gate] v4 apply:', JSON.stringify(rv));
    if (!rv || rv.success !== true) { console.error('[apply-and-gate] V4 apply failed'); process.exit(1); }
    applied = true;
    // Prime CSS and element cache in SEPARATE runner invocations (a combined
    // request can OOM mid-way and delete the post CSS - proven 10.12.2026).
    const primeCss = [
      "$postId = (int) getenv('POST_ID');",
      "delete_post_meta($postId, '_elementor_element_cache');",
      "\\Elementor\\Core\\Files\\CSS\\Post::create($postId)->update();",
      "$p = wp_upload_dir()['basedir'] . '/elementor/css/post-' . $postId . '.css';",
      "return ['exists' => file_exists($p), 'size' => file_exists($p) ? filesize($p) : null];",
    ].join('\n');
    const primeCache = [
      "$postId = (int) getenv('POST_ID');",
      "$doc = \\Elementor\\Plugin::$instance->documents->get($postId);",
      "$html = $doc->get_content();",
      "return ['html_len' => strlen((string) $html), 'has_cache' => (get_post_meta($postId, '_elementor_element_cache', true) !== '') ? 'yes' : 'no'];",
    ].join('\n');
    console.log('[apply-and-gate] prime css:', JSON.stringify(runSnippet(primeCss, {POST_ID: postId}).json?.return_value));
    console.log('[apply-and-gate] prime cache:', JSON.stringify(runSnippet(primeCache, {POST_ID: postId}).json?.return_value));
  }
} else {
  console.log('[apply-and-gate] apply skipped');
}

// ---- 3. Warm-up (prime window: first hits can measure stale CSS) ----------
{
  const https = await import('node:https');
  const hit = () => new Promise((resolveHit) => {
    const req = https.get(siteUrl, {rejectUnauthorized: false, headers: {Cookie: cookie}, timeout: 60000}, (res) => { res.resume(); res.on('end', () => resolveHit(res.statusCode)); });
    req.on('error', () => resolveHit(0));
    req.on('timeout', () => { req.destroy(); resolveHit(0); });
  });
  for (let i = 0; i < 2; i++) console.log(`[apply-and-gate] warm-up ${i + 1}: ${await hit()}`);
}

// ---- 4. Gates --------------------------------------------------------------
function findManifest(startDir) {
  if (opt('manifest')) return resolve(opt('manifest'));
  let dir = resolve(startDir);
  for (let i = 0; i < 8; i++) {
    const cand = join(dir, 'package.json');
    if (existsSync(cand)) return cand;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(scriptDir, '..', '..', '..', 'package.json');
}
const manifest = findManifest(projectDir);
const gateEnv = {...process.env, WP_COOKIE: cookie, NODE_TLS_REJECT_UNAUTHORIZED: '0', H2E_PROJECT_DIR: resolve(projectDir)};
const evidence = {ts: new Date().toISOString(), postId, mode, genDir: genDirName, applied: has('skip-apply') ? 'skipped' : true, treeSha256: treeSha, site: localwp.siteName, fontHeal, strictDrift: has('strict-drift') ? 80 : null, gates: {}};
let gatesOk = true;
if (!has('skip-gates')) {
  const r1 = spawnSync(process.execPath, [join(scriptDir, 'check-rendered-seo.mjs'), siteUrl, manifest], {encoding: 'utf8', env: gateEnv, maxBuffer: 64 * 1024 * 1024});
  process.stdout.write(String(r1.stdout || ''));
  evidence.gates.rendered = r1.status === 0 ? 'PASS' : 'FAIL';
  if (r1.status !== 0) gatesOk = false;
  if (source) {
    const r2 = spawnSync(process.execPath, [join(scriptDir, 'check-breakpoints.mjs'), source, siteUrl, manifest, ...(has('strict-drift') ? ['--fail-drift', '80'] : [])], {encoding: 'utf8', env: gateEnv, maxBuffer: 64 * 1024 * 1024});
    process.stdout.write(String(r2.stdout || ''));
    const ratios = {};
    const drifts = {};
    let verdict = null;
    for (const line of String(r2.stdout || '').split('\n')) {
      try {
        const j = JSON.parse(line);
        if (j.width && j.target?.heightRatio !== undefined) ratios[j.width] = j.target.heightRatio;
        if (j.width && Array.isArray(j.topSegmentDrifts)) drifts[j.width] = j.topSegmentDrifts;
        if (j.verdict) verdict = j.verdict;
        if (j.verdict === 'PASS' && j.widths) verdict = 'PASS';
      } catch { /* not json */ }
    }
    evidence.gates.breakpoints = {verdict: r2.status === 0 ? 'PASS' : 'FAIL', ratios, drifts};
    if (r2.status !== 0) gatesOk = false;
  } else {
    evidence.gates.breakpoints = 'skipped (no --source)';
  }
} else {
  evidence.gates = 'skipped';
}

// ---- 5. Evidence append -----------------------------------------------------
const evidencePath = join(resolve(projectDir), 'evidence.json');
let entries = [];
try { const parsed = JSON.parse(readFileSync(evidencePath, 'utf8')); if (Array.isArray(parsed)) entries = parsed; } catch { /* fresh */ }
entries.push(evidence);
writeFileSync(evidencePath, JSON.stringify(entries, null, 2));
console.log(`[apply-and-gate] evidence appended: ${evidencePath} (${entries.length} entries)`);
console.log(`[apply-and-gate] verdict: ${gatesOk ? 'PASS' : 'FAIL'}`);
process.exit(gatesOk ? 0 : 1);
