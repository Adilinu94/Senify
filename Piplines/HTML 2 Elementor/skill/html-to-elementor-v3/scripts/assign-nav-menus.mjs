#!/usr/bin/env node
/**
 * Nav-menu assignment (pipeline Apply step, automated).
 *
 * Reads <projectDir>/gen/nav-menus.json (written by build-v3-tree.mjs: one
 * entry per nav-menu widget with its source items {title, url} and widget id),
 * groups identical item lists (Framer breakpoint variants repeat the same nav),
 * and writes <projectDir>/gen/assign-nav-menus.php for novamira/execute-php:
 * creates each WP menu idempotently (term by slug; items rebuilt via
 * wp_insert_post nav_menu_item + _menu_item_* meta + wp_set_object_terms -
 * the WP 7.2 way, wp_update_nav_menu_item(0,...) throws), backs up the current
 * _elementor_data to uploads/h2e-backups/, then sets settings.menu = slug on
 * every nav-menu widget whose element id is in the manifest and clears the
 * regenerates post CSS and primes the element cache (both in this
 * high-memory request - the 256MB frontend must never regenerate either).
 * Relative "./path" item URLs are resolved against home_url.
 *
 * The page content must already be applied (nav-menu widgets present in
 * _elementor_data); rerun after every content Apply.
 *
 * Usage:
 *   node assign-nav-menus.mjs <projectDir> --post-id <id> [--menu-name <name>] [--slug <slug>]
 */
import {readFileSync, writeFileSync, existsSync, unlinkSync} from 'node:fs';
import {join, resolve, basename} from 'node:path';
import {spawnSync} from 'node:child_process';

// Generated-PHP lint gate (see import-media.mjs): fail here, not in execute-php.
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
let projectDir = null, postId = null, menuName = null, slugBase = null, genDirName = 'gen';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--post-id') postId = parseInt(args[++i], 10);
  else if (args[i] === '--menu-name') menuName = args[++i];
  else if (args[i] === '--slug') slugBase = args[++i];
  else if (args[i] === '--gen-dir') genDirName = args[++i];
  else if (!projectDir) projectDir = args[i];
  else throw new Error(`Unexpected argument: ${args[i]}`);
}
if (!projectDir || !postId) throw new Error('Usage: node assign-nav-menus.mjs <projectDir> --post-id <id> [--menu-name <name>] [--slug <slug>] [--gen-dir <name>]');
projectDir = resolve(projectDir);
const manifestPath = join(projectDir, genDirName, 'nav-menus.json');
if (!existsSync(manifestPath)) throw new Error(`nav-menus.json not found: ${manifestPath} (run build-v3-tree.mjs first)`);
const entries = JSON.parse(readFileSync(manifestPath, 'utf8')).filter(e => (e.items || []).length);
if (!entries.length) { console.log('no nav-menu widgets with items in nav-menus.json - nothing to assign.'); process.exit(0); }

const slugify = s => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-').replace(/^-+|-+$/g, '') || 'nav';
// Framer rolling-text nav items carry two stacked copies in the captured
// text ("ProductProduct", "Get startedGet started") - collapse an exact
// whole-string repetition back to one copy (same rule as the V4 builder).
const dedupeRepeatedText = (t) => {
  const s = String(t ?? '');
  if (s.length < 6) return s;
  const mid = Math.floor(s.length / 2);
  for (const split of [mid, mid - 1, mid + 1]) {
    if (split < 3 || split > s.length - 3) continue;
    const a = s.slice(0, split);
    const b = s.slice(split);
    const bt = b.startsWith(' ') ? b.slice(1) : b;
    if (a.trim() && a.trim() === bt.trim() && (b.startsWith(' ') || a.length === bt.length)) return a.trim();
  }
  return s;
};
const baseName = menuName || `${basename(projectDir)} - Navigation`;
const baseSlug = slugify(slugBase || baseSlugFromName(baseName));
function baseSlugFromName(name) { return slugify(name.replace(/\s*-\s*Navigation$/i, '')) + '-nav'; }

// Group entries with identical item lists -> one menu per signature.
const groups = new Map();
for (const e of entries) {
  const sig = JSON.stringify(e.items);
  if (!groups.has(sig)) groups.set(sig, {items: e.items, widgetIds: []});
  if (e.widgetId) groups.get(sig).widgetIds.push(e.widgetId);
}
const menus = [...groups.values()].map((g, i) => ({
  name: i === 0 ? baseName : `${baseName} ${i + 1}`,
  slug: i === 0 ? baseSlug : `${baseSlug}-${i + 1}`,
  // `parent` = index into this items array (null/absent = top level), as
  // emitted by build-v3-tree collectItems (dropdown sections). The PHP below
  // maps it to _menu_item_menu_item_parent so WP renders real submenus
  // instead of one flat wrapping list.
  items: g.items.map(it => ({title: dedupeRepeatedText(it.title || ''), url: it.url || '', parent: Number.isInteger(it.parent) ? it.parent : null})),
  widgetIds: g.widgetIds,
}));
console.log(`menus to create/update: ${menus.length} (from ${entries.length} nav-menu widgets)`);
for (const m of menus) console.log(`- "${m.name}" (slug ${m.slug}): ${m.items.length} items, widgets ${m.widgetIds.length}`);

// JSON is not PHP: objects must become PHP array literals (=>), strings
// single-quoted ($ in double-quoted PHP strings would interpolate).
const phpStr = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const phpVal = (v) => {
  if (Array.isArray(v)) return '[' + v.map(phpVal).join(', ') + ']';
  if (v && typeof v === 'object') return '[' + Object.entries(v).map(([k, val]) => phpStr(k) + ' => ' + phpVal(val)).join(', ') + ']';
  if (typeof v === 'string') return phpStr(v);
  return JSON.stringify(v);
};

const php = [
  "// Generated by scripts/assign-nav-menus.mjs - run via novamira/execute-php after the content Apply.",
  "ini_set('memory_limit', '1024M');",
  "set_time_limit(300);",
  `$postId = ${postId};`,
  `$menus = ${phpVal(menus)};`,
  "$resolveUrl = function ($url) {",
  "  $url = trim((string) $url);",
  "  if ($url === '') return '#';",
  "  if (str_starts_with($url, './')) return home_url('/' . substr($url, 2));",
  "  if (str_starts_with($url, '/')) return home_url($url);",
  "  return $url;",
  "};",
  "$out = ['menus' => [], 'assigned' => 0];",
  "$widgetToSlug = [];",
  "foreach ($menus as $m) {",
  "  $term = get_term_by('slug', $m['slug'], 'nav_menu');",
  "  if (!$term) {",
  "    $created = wp_insert_term($m['name'], 'nav_menu', ['slug' => $m['slug']]);",
  "    if (is_wp_error($created)) { $out['menus'][] = ['slug' => $m['slug'], 'error' => $created->get_error_message()]; continue; }",
  "    $termId = (int) $created['term_id'];",
  "  } else { $termId = (int) $term->term_id; }",
  // Rebuild items deterministically (idempotent reruns clear previous items).
  "  $old = get_posts(['post_type' => 'nav_menu_item', 'post_status' => 'publish', 'numberposts' => -1, 'fields' => 'ids',",
  "    'tax_query' => [['taxonomy' => 'nav_menu', 'field' => 'term_id', 'terms' => [$termId]]]]);",
  "  foreach ($old as $oid) wp_delete_post($oid, true);",
  "  $n = 0;",
  "  $createdIds = [];",
  "  foreach ($m['items'] as $idx => $it) {",
  "    $n++;",
  "    $itemId = wp_insert_post(['post_type' => 'nav_menu_item', 'post_status' => 'publish', 'post_title' => $it['title'], 'post_excerpt' => '', 'menu_order' => $n]);",
  "    if (is_wp_error($itemId) || !$itemId) { $createdIds[$idx] = 0; continue; }",
  "    $createdIds[$idx] = (int) $itemId;",
  "    $parentId = (isset($it['parent']) && $it['parent'] !== null && isset($createdIds[(int) $it['parent']])) ? (int) $createdIds[(int) $it['parent']] : 0;",
  "    update_post_meta($itemId, '_menu_item_type', 'custom');",
  "    update_post_meta($itemId, '_menu_item_url', $resolveUrl($it['url']));",
  "    update_post_meta($itemId, '_menu_item_menu_item_parent', $parentId);",
  "    update_post_meta($itemId, '_menu_item_object_id', 0);",
  "    update_post_meta($itemId, '_menu_item_object', 'custom');",
  "    update_post_meta($itemId, '_menu_item_target', '');",
  "    update_post_meta($itemId, '_menu_item_classes', '');",
  "    wp_set_object_terms($itemId, [$termId], 'nav_menu', false);",
  "  }",
  "  foreach ($m['widgetIds'] as $wid) $widgetToSlug[$wid] = $m['slug'];",
  "  $out['menus'][] = ['slug' => $m['slug'], 'term_id' => $termId, 'items_written' => $n, 'widgets' => count($m['widgetIds'])];",
  "}",
  "$data = get_post_meta($postId, '_elementor_data', true);",
  "$tree = is_string($data) ? json_decode($data, true) : $data;",
  "if (!is_array($tree)) return ['error' => 'no _elementor_data on post ' . $postId] + $out;",
  "// Backup before touching page data (uploads/h2e-backups/).",
  "$up = wp_upload_dir(); $backupDir = $up['basedir'] . '/h2e-backups';",
  "if (!is_dir($backupDir)) wp_mkdir_p($backupDir);",
  "$backup = $backupDir . '/post-' . $postId . '-' . date('Ymd-His') . '-before-nav-menus.json';",
  "file_put_contents($backup, is_string($data) ? $data : wp_json_encode($data));",
  "$out['backup'] = $backup;",
  "$assigned = 0;",
  // Index-based walk (no foreach references - they corrupt nested arrays).
  "$walk = function (&$els) use (&$walk, $widgetToSlug, &$assigned) {",
  "  for ($i = 0; $i < count($els); $i++) {",
  "    if (($els[$i]['widgetType'] ?? '') === 'nav-menu' && isset($els[$i]['id']) && isset($widgetToSlug[$els[$i]['id']])) {",
  "      $els[$i]['settings']['menu'] = $widgetToSlug[$els[$i]['id']]; $assigned++;",
  "    }",
  "    if (!empty($els[$i]['elements']) && is_array($els[$i]['elements'])) $walk($els[$i]['elements']);",
  "  }",
  "};",
  "$walk($tree);",
  "$out['assigned'] = $assigned;",
  "if ($assigned > 0) {",
  // wp_slash is required: a plain update_post_meta() unslashes the JSON once
  // too often and destroys \\\" escapes (svg_code quotes) - proven on HCM
  // 10.12.2026, page 1988 rendered 103k px from the corrupted data.
  "  $json = wp_json_encode($tree);",
  "  update_post_meta($postId, '_elementor_data', wp_slash($json));",
  // Direct meta writes bypass Elementor's save hooks: drop the rendered
  // element cache too, else the frontend keeps serving stale HTML
  // (proven on #1878 10.12.2026 - removed copies still rendered).
  "  delete_post_meta($postId, '_elementor_element_cache');",
  // Self-verify: re-read must decode and carry every assigned slug, else roll back.
  "  $check = json_decode((string) get_post_meta($postId, '_elementor_data', true), true);",
  "  $verified = 0;",
  "  if (is_array($check)) { $cw = function ($els) use (&$cw, $widgetToSlug, &$verified) { for ($i = 0; $i < count($els); $i++) { if (($els[$i]['widgetType'] ?? '') === 'nav-menu' && isset($widgetToSlug[$els[$i]['id'] ?? '']) && ($els[$i]['settings']['menu'] ?? '') === $widgetToSlug[$els[$i]['id']]) $verified++; if (!empty($els[$i]['elements']) && is_array($els[$i]['elements'])) $cw($els[$i]['elements']); } }; $cw($check); }",
  "  $out['verified'] = $verified;",
  "  if ($verified !== $assigned) {",
  "    update_post_meta($postId, '_elementor_data', wp_slash(is_string($data) ? $data : wp_json_encode($data)));",
  "    delete_post_meta($postId, '_elementor_element_cache');",
  "    $docR = \\Elementor\\Plugin::$instance->documents->get_doc_for_frontend($postId);",
  "    if ($docR) { $elsR = json_decode((string) get_post_meta($postId, '_elementor_data', true), true); if (is_array($elsR)) { ob_start(); $docR->print_elements($elsR); ob_end_clean(); } }",
  "    $out['error'] = 'verify failed (' . $verified . '/' . $assigned . ') - rolled back from backup';",
  "    $out['rolled_back'] = true;",
  "  } else {",
  // Regenerate the post CSS in this high-memory request (never just unlink:
  // frontend regeneration OOM-fatals at 256 MB on large pages, 10.12.2026).
  "    $cssFile = \\Elementor\\Core\\Files\\CSS\\Post::create($postId);",
  "    $cssFile->update();",
  // Prime the element cache in this high-memory request (the delete above
  // forces a re-render; at 256 MB the frontend OOMs on large trees -
  // base-multiple controls, proven on #1878 with 1378 elements).
  "    $doc = \\Elementor\\Plugin::$instance->documents->get_doc_for_frontend($postId);",
  "    if ($doc) { $elsNow = json_decode((string) get_post_meta($postId, '_elementor_data', true), true); if (is_array($elsNow)) { ob_start(); $doc->print_elements($elsNow); ob_end_clean(); } }",
  "    $out['element_cache_primed'] = get_post_meta($postId, '_elementor_element_cache', true) !== '';",
  "  }",
  "}",
  "return $out;",
].join('\n');

const phpPath = join(projectDir, genDirName, 'assign-nav-menus.php');
writeFileSync(phpPath, php);
lintPhp(phpPath);
console.log(`wrote ${phpPath}`);
console.log('next: execute it via novamira/execute-php (code = file contents), then verify the rendered nav in the frontend.');
