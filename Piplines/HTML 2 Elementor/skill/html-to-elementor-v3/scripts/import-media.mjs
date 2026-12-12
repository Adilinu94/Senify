#!/usr/bin/env node
/**
 * Media import (pipeline Apply step, automated).
 *
 * Reads <projectDir>/gen/images-manifest.json + project.json, finds image /
 * background / video sources that have no attachment_id yet, verifies the
 * files exist under --source-root, and writes <projectDir>/gen/media-import.php:
 * a self-contained snippet for novamira/execute-php that fetches each file
 * from the local HTTP server (wp_upload_bits + wp_insert_attachment - proven
 * on HCM: <1s per batch, unlike media_handle_sideload which hits the 120s MCP
 * timeout on AVIF/Imagick), reuses existing attachments by filename, and
 * returns a source->id map. download_url() cannot be used for loopback
 * (wp_safe_remote_get blocks 127.0.0.1), hence the local-copy approach.
 *
 * After executing the PHP via Novamira, save its return_value to a JSON file
 * and run this script again with --merge <result.json> to write
 * project.images[src] = {attachment_id, sideload:false} into project.json.
 *
 * Usage:
 *   node import-media.mjs <projectDir> --source-root <dir> [--title-prefix <text>] [--port 8771]
 *   node import-media.mjs <projectDir> --merge <result.json>
 */
import {readFileSync, writeFileSync, existsSync, unlinkSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

// Generated-PHP lint gate: a syntax error in the snippet must surface here,
// not inside the execute-php call (10.12.2026: JSON-as-PHP ParseError).
function lintPhp(phpPath) {
  const probe = spawnSync('php', ['-v'], {encoding: 'utf8'});
  if (probe.status !== 0) { console.log('php lint skipped (no php binary in PATH)'); return; }
  const wrapped = phpPath + '.lint.php';
  writeFileSync(wrapped, '<?php\n' + readFileSync(phpPath, 'utf8'));
  const r = spawnSync('php', ['-l', wrapped], {encoding: 'utf8'});
  try { unlinkSync(wrapped); } catch {}
  if (r.status !== 0) { console.error(`PHP lint FAILED for ${phpPath}:\n${r.stdout || ''}${r.stderr || ''}`); process.exit(1); }
  console.log('php lint ok');
}

const args = process.argv.slice(2);
let projectDir = null, sourceRoot = null, titlePrefix = null, port = 8771, mergeFile = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--source-root') sourceRoot = args[++i];
  else if (args[i] === '--title-prefix') titlePrefix = args[++i];
  else if (args[i] === '--port') port = parseInt(args[++i], 10);
  else if (args[i] === '--merge') mergeFile = args[++i];
  else if (!projectDir) projectDir = args[i];
  else throw new Error(`Unexpected argument: ${args[i]}`);
}
if (!projectDir) throw new Error('Usage: node import-media.mjs <projectDir> (--source-root <dir> [--title-prefix <x>] [--port 8771] | --merge <result.json>)');
projectDir = resolve(projectDir);
const projectPath = join(projectDir, 'project.json');
const manifestPath = join(projectDir, 'gen', 'images-manifest.json');
if (!existsSync(projectPath)) throw new Error(`project.json not found: ${projectPath}`);
const project = JSON.parse(readFileSync(projectPath, 'utf8'));
project.images = project.images || {};

function unwrapResult(j) {
  let cur = j;
  for (let k = 0; k < 4 && cur && typeof cur === 'object'; k++) {
    if (cur.return_value && typeof cur.return_value === 'object') { cur = cur.return_value; continue; }
    if (cur.data && typeof cur.data === 'object') { cur = cur.data; continue; }
    break;
  }
  return cur;
}

if (mergeFile) {
  const merged = unwrapResult(JSON.parse(readFileSync(resolve(mergeFile), 'utf8')));
  if (!merged || typeof merged !== 'object') throw new Error('Merge result is not an object map');
  let added = 0, failed = [];
  for (const [src, val] of Object.entries(merged)) {
    const id = typeof val === 'number' ? val : val?.id;
    const url = typeof val === 'object' && val ? val.url : null;
    if (id) { project.images[src] = {attachment_id: id, sideload: false, ...(url ? {url} : (project.images[src]?.url ? {url: project.images[src].url} : {}))}; added++; }
    else failed.push(`${src}: ${val?.error || 'no id'}`);
  }
  writeFileSync(projectPath, JSON.stringify(project, null, 2));
  console.log(`merged: ${added} attachment(s) into project.json (total ${Object.keys(project.images).length})`);
  if (failed.length) { console.error('failed:\n- ' + failed.join('\n- ')); process.exit(1); }
  console.log('next: rebuild the tree (build-v3-tree.mjs) so the new attachment_ids land in the widgets.');
  process.exit(0);
}

if (!sourceRoot) throw new Error('--source-root <dir> is required for the prepare run (directory the HTML source lives in, matching the manifest paths)');
sourceRoot = resolve(sourceRoot);
if (!existsSync(manifestPath)) throw new Error(`images-manifest.json not found: ${manifestPath} (run build-v3-tree.mjs first)`);
if (!titlePrefix) titlePrefix = project.title || project.name || 'Imported';

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const pending = [];
const skipped = [];
const seen = new Set();
for (const e of manifest) {
  if (!['image', 'background', 'video', 'inline-html-image'].includes(e.kind)) { skipped.push(`${e.source} (${e.kind})`); continue; }
  if (seen.has(e.source)) continue;
  seen.add(e.source);
  if (/^https?:\/\//i.test(e.source)) { skipped.push(`${e.source} (remote URL) `); continue; }
  // inline-html-image entries also need the attachment URL for the editor-HTML
  // rewrite in cleanHtml - mapped-by-id without url stays pending (the PHP
  // reuse path returns the url, merge enriches the mapping).
  if (project.images[e.source]?.attachment_id && (e.kind !== 'inline-html-image' || project.images[e.source]?.url)) continue;
  // Manifest sources can be percent-encoded once or twice (e.g. "%2520" for a
  // literal "%20" in the on-disk filename); try decoded variants before
  // declaring the file missing (MN run 10.12.2026 aborted the whole prepare
  // on Alle-Produkte/%2520 entries although the files exist on disk).
  const pathCandidates = [e.source];
  try {
    const d1 = decodeURIComponent(e.source);
    if (d1 !== e.source) pathCandidates.push(d1);
    const d2 = decodeURIComponent(d1);
    if (d2 !== d1) pathCandidates.push(d2);
  } catch { /* keep the raw candidate only */ }
  if (!pathCandidates.some(s => existsSync(join(sourceRoot, s)))) throw new Error(`Source file missing on disk: ${join(sourceRoot, e.source)} (manifest source "${e.source}", kind ${e.kind})`);
  pending.push(e.source);
}
console.log(`pending media: ${pending.length} | already mapped: ${Object.keys(project.images).length} | skipped: ${skipped.length}`);
if (skipped.length) console.log('skipped:\n- ' + skipped.join('\n- '));

// Single-quoted PHP strings for embedded values (JSON double quotes would
// interpolate $ variables in PHP strings).
const phpStr = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

const php = [
  "// Generated by scripts/import-media.mjs - run via novamira/execute-php.",
  "// Prerequisite: local HTTP server serving the source root on this port:",
  `//   python -m http.server ${port} --bind 127.0.0.1 --directory "${sourceRoot}"`,
  "set_time_limit(300);",
  "require_once ABSPATH . 'wp-admin/includes/file.php';",
  "require_once ABSPATH . 'wp-admin/includes/media.php';",
  "add_filter('upload_mimes', function ($m) { $m['svg'] = 'image/svg+xml'; $m['avif'] = 'image/avif'; return $m; });",
  "add_filter('wp_check_filetype_and_ext', function ($d, $file, $filename) { $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION)); if (in_array($ext, ['svg', 'avif'], true)) { $d['ext'] = $ext; $d['type'] = $ext === 'svg' ? 'image/svg+xml' : 'image/avif'; } return $d; }, 10, 3);",
  `$base = 'http://127.0.0.1:${port}/';`,
  `$sources = [${pending.map(phpStr).join(', ')}];`,
  `$titlePrefix = ${phpStr(titlePrefix)};`,
  "$map = [];",
  "foreach ($sources as $src) {",
  "  $name = basename($src);",
  "  $existing = get_posts(['post_type' => 'attachment', 'post_status' => 'inherit', 'numberposts' => 1, 'fields' => 'ids',",
  "    'meta_query' => [['key' => '_wp_attached_file', 'value' => $name, 'compare' => 'LIKE']]]);",
  "  if ($existing) {",
  "    $existingId = (int) $existing[0];",
  // Backfill width/height metadata when missing (layout-shift-free rendering;
  // attachments imported without sizes make frontend heights nondeterministic).
  "    $meta = wp_get_attachment_metadata($existingId);",
  "    if (!is_array($meta) || empty($meta['width'])) { $f = get_attached_file($existingId); $sz = $f ? @getimagesize($f) : false; if ($sz && $sz[0] > 0) { $meta = is_array($meta) ? $meta : []; $meta['width'] = $sz[0]; $meta['height'] = $sz[1]; if (empty($meta['file'])) $meta['file'] = _wp_relative_upload_path($f); wp_update_attachment_metadata($existingId, $meta); } }",
  "    $map[$src] = ['id' => $existingId, 'reused' => true, 'url' => wp_get_attachment_url($existingId)]; continue; }",
  "  $body = @file_get_contents($base . $src);",
  "  if ($body === false) { $map[$src] = ['error' => 'local fetch failed']; continue; }",
  // SVGs without viewBox (Framer asset exports: width/height attrs only) do
  // not scale as <img> - the browser clips at the attr size instead of
  // fitting the box (overtake logo: "Overt" visible, "ake" clipped at any
  // container < 166px). Inject viewBox from the intrinsic size.
  "  if (strtolower(pathinfo($name, PATHINFO_EXTENSION)) === 'svg' && strpos($body, 'viewBox') === false && preg_match('/<svg\\b[^>]*>/i', $body, $sm) && preg_match('/\\bwidth=\"([0-9.]+)\"/i', $sm[0], $wm) && preg_match('/\\bheight=\"([0-9.]+)\"/i', $sm[0], $hm)) {",
  "    $body = preg_replace('/<svg\\b/i', '<svg viewBox=\"0 0 ' . $wm[1] . ' ' . $hm[1] . '\"', $body, 1);",
  "  }",
  "  $upload = wp_upload_bits($name, null, $body);",
  "  if (!empty($upload['error'])) { $map[$src] = ['error' => $upload['error']]; continue; }",
  "  $ft = wp_check_filetype($upload['file']);",
  "  $id = wp_insert_attachment(['post_mime_type' => $ft['type'], 'post_title' => $titlePrefix . ' ' . pathinfo($name, PATHINFO_FILENAME), 'post_status' => 'inherit'], $upload['file']);",
  "  if (is_wp_error($id) || !$id) { $map[$src] = ['error' => 'insert failed']; continue; }",
  "  $attMeta = ['file' => _wp_relative_upload_path($upload['file'])];",
  "  $sz = @getimagesize($upload['file']);",
  "  if ($sz && $sz[0] > 0) { $attMeta['width'] = $sz[0]; $attMeta['height'] = $sz[1]; }",
  "  wp_update_attachment_metadata($id, $attMeta);",
  "  $map[$src] = ['id' => $id, 'mime' => $ft['type'], 'url' => wp_get_attachment_url($id)];",
  "}",
  "return $map;",
].join('\n');

const phpPath = join(projectDir, 'gen', 'media-import.php');
writeFileSync(phpPath, php);
lintPhp(phpPath);
console.log(`wrote ${phpPath}`);
console.log(`next steps:
1. start the local server (see the comment at the top of media-import.php)
2. execute gen/media-import.php via novamira/execute-php and save return_value to a JSON file
3. node import-media.mjs "${projectDir}" --merge <result.json>
4. rebuild the tree (build-v3-tree.mjs)`);
