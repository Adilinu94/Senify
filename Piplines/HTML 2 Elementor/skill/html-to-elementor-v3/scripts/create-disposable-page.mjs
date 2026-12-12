#!/usr/bin/env node
/**
 * Create a disposable test page on a LocalWP site with the Elementor
 * Canvas template (no theme header/title above the content - the
 * theme chrome otherwise pollutes every measurement, r71 finding).
 *
 * Usage:
 *   node create-disposable-page.mjs [--title <t>] [--site <name>]
 * Prints JSON {id, url, template, site}.
 */
import {mkdirSync, writeFileSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {homedir, tmpdir} from 'node:os';
import {discoverLocalWp, renderRunnerPhp, runPhpApply} from './lib/localwp.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const title = opt('title', 'H2E Wegwerf ' + new Date().toISOString().slice(0, 16).replace('T', ' '));
const localwp = discoverLocalWp({homeDir: homedir(), siteName: opt('site')});

const workDir = join(tmpdir(), 'h2e-check-create-' + process.pid);
mkdirSync(workDir, {recursive: true});
const runnerPath = join(workDir, 'runner.php');
const probePath = join(workDir, 'create.php');
writeFileSync(runnerPath, renderRunnerPhp(localwp.wpLoad));
writeFileSync(probePath, [
  '<?php',
  `$title = ${JSON.stringify(title)};`,
  `$id = wp_insert_post(['post_title' => $title, 'post_status' => 'publish', 'post_type' => 'page']);`,
  `if (is_wp_error($id)) return ['error' => $id->get_error_message()];`,
  `update_post_meta($id, '_wp_page_template', 'elementor_canvas');`,
  `return ['id' => $id, 'url' => get_permalink($id), 'template' => get_post_meta($id, '_wp_page_template', true), 'home' => home_url('/')];`,
  '',
].join('\n'));
try {
  const res = runPhpApply({phpExe: localwp.phpExe, ini: localwp.ini, runnerPath, targetFile: probePath});
  const rv = res.json?.return_value;
  if (!rv || rv.error || !rv.id) {
    console.error('create failed:', String(res.stdout || res.stderr || '').slice(-600));
    process.exit(1);
  }
  console.log(JSON.stringify({...rv, site: localwp.siteName}, null, 1));
} finally {
  try { unlinkSync(runnerPath); unlinkSync(probePath); } catch { /* ignore */ }
}
