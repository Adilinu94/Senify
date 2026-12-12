#!/usr/bin/env node
/**
 * Delete a disposable test page and everything the apply created for
 * it: the post, named WP menus, residual CSS + mu-plugin, Elementor
 * post CSS and h2e-backups. Verifies afterwards (get_post = null,
 * files gone) and prints JSON evidence. Explicit menu slugs only -
 * the script never guesses which menus belong to foreign projects.
 *
 * Usage:
 *   node cleanup-disposable.mjs --post-id <id> [--menu-slug <slug>]... [--site <name>]
 */
import {mkdirSync, writeFileSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {homedir, tmpdir} from 'node:os';
import {discoverLocalWp, renderRunnerPhp, runPhpApply} from './lib/localwp.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const postId = parseInt(opt('post-id', ''), 10);
if (!postId) throw new Error('Usage: node cleanup-disposable.mjs --post-id <id> [--menu-slug <slug>]... [--site <name>]');
const menuSlugs = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === '--menu-slug' && argv[i + 1]) menuSlugs.push(argv[++i]);
const localwp = discoverLocalWp({homeDir: homedir(), siteName: opt('site')});

const workDir = join(tmpdir(), 'h2e-check-cleanup-' + process.pid);
mkdirSync(workDir, {recursive: true});
const runnerPath = join(workDir, 'runner.php');
const probePath = join(workDir, 'cleanup.php');
writeFileSync(runnerPath, renderRunnerPhp(localwp.wpLoad));
writeFileSync(probePath, [
  '<?php',
  `$postId = ${postId};`,
  `$menuSlugs = ${JSON.stringify(menuSlugs)};`,
  `$out = ['post_before' => get_post($postId) ? get_post($postId)->post_status : null];`,
  `foreach ($menuSlugs as $slug) {`,
  `  $term = get_term_by('slug', $slug, 'nav_menu');`,
  `  if ($term) { function_exists('wp_delete_nav_menu') ? wp_delete_nav_menu($term->term_id) : wp_delete_term($term->term_id, 'nav_menu'); $out['menus_deleted'][] = $slug; }`,
  `}`,
  `$out['menus_deleted'] = $out['menus_deleted'] ?? [];`,
  `wp_delete_post($postId, true);`,
  `$out['post_after'] = get_post($postId);`,
  `$root = ABSPATH;`,
  `$files = [`,
  `  $root . 'wp-content/uploads/h2e-residual/post-' . $postId . '.css',`,
  `  $root . 'wp-content/mu-plugins/h2e-residual-' . $postId . '.php',`,
  `  $root . 'wp-content/uploads/elementor/css/post-' . $postId . '.css',`,
  `];`,
  `foreach (glob($root . 'wp-content/uploads/h2e-backups/post-' . $postId . '-*') ?: [] as $f) $files[] = $f;`,
  `foreach ($files as $f) if (file_exists($f) && unlink($f)) $out['unlinked'][] = basename($f);`,
  `$out['unlinked'] = $out['unlinked'] ?? [];`,
  `$out['files_left'] = array_values(array_filter($files, 'file_exists'));`,
  `foreach ($menuSlugs as $slug) if (get_term_by('slug', $slug, 'nav_menu')) $out['menus_left'][] = $slug;`,
  `$out['menus_left'] = $out['menus_left'] ?? [];`,
  `return $out;`,
  '',
].join('\n'));
try {
  const res = runPhpApply({phpExe: localwp.phpExe, ini: localwp.ini, runnerPath, targetFile: probePath});
  const rv = res.json?.return_value;
  if (!rv) {
    console.error('cleanup failed:', String(res.stdout || res.stderr || '').slice(-600));
    process.exit(1);
  }
  console.log(JSON.stringify(rv, null, 1));
  if (rv.post_after !== null || (rv.files_left || []).length || (rv.menus_left || []).length) {
    console.error('cleanup INCOMPLETE - see fields above');
    process.exit(1);
  }
} finally {
  try { unlinkSync(runnerPath); unlinkSync(probePath); } catch { /* ignore */ }
}
