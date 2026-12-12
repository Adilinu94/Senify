#!/usr/bin/env node
/**
 * One-command local apply: prepare-apply + content write + nav menu
 * assignment through the local PHP runner (Novamira substitute),
 * with the project HTTP server lifecycle managed here (free port
 * search, start before prepare, stop after - unless --keep-server).
 *
 * Session isolation (parallel sessions): all temp files land in
 * %TEMP%\h2e-check\sessions\<session>\ and the server port is probed
 * for conflicts instead of assuming 8773 is free.
 *
 * Usage:
 *   node apply-local.mjs --project-dir <dir> --post-id <id>
 *     [--site <name>] [--port <n>] [--gen-dir gen] [--roots first|all|auto]
 *     [--session <name>] [--skip-assign] [--keep-server] [--dry-run]
 */
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {existsSync, mkdirSync, writeFileSync, unlinkSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir, tmpdir} from 'node:os';
import {discoverLocalWp, renderRunnerPhp, runPhpApply} from './lib/localwp.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const has = (name) => argv.includes('--' + name);
const projectDir = opt('project-dir');
const postId = parseInt(opt('post-id', ''), 10);
if (!projectDir || !postId) throw new Error('Usage: node apply-local.mjs --project-dir <dir> --post-id <id> [--site <name>] [--port <n>] [--gen-dir gen] [--roots first] [--session <name>] [--skip-assign] [--keep-server] [--dry-run] [--require-verified]');
const genDirName = opt('gen-dir', 'gen');
const session = opt('session', 'post-' + postId);
const scriptDir = dirname(fileURLToPath(import.meta.url));
const sessionDir = join(tmpdir(), 'h2e-check', 'sessions', session);
mkdirSync(sessionDir, {recursive: true});

const localwp = discoverLocalWp({homeDir: homedir(), siteName: opt('site')});
console.log(`[apply-local] site=${localwp.siteName} php=${localwp.phpExe} ini=${localwp.ini}`);
if (has('dry-run')) {
  console.log('[apply-local] dry-run: discovery OK, nothing executed');
  process.exit(0);
}

function freePort(start) {
  return new Promise((resolve) => {
    const probe = (port) => {
      if (port > start + 40) return resolve(start);
      const srv = createServer();
      srv.once('error', () => probe(port + 1));
      // exclusive: Windows SO_REUSEADDR otherwise lets the probe bind a
      // port that is already served (r71: picked a foreign session's
      // server and fetched its apply-main.json).
      srv.listen({port, host: '127.0.0.1', exclusive: true}, () => srv.close(() => resolve(port)));
    };
    probe(start);
  });
}

const port = await freePort(parseInt(opt('port', '8773'), 10));
const python = process.env.PYTHON || 'python';
const server = spawn(python, ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', projectDir], {stdio: 'ignore', detached: false});
console.log(`[apply-local] http server pid=${server.pid} port=${port} dir=${projectDir}`);
// Fail loudly if the child died at startup (port race) instead of
// silently fetching apply-main.json from a foreign session's server.
await new Promise(r => setTimeout(r, 350));
if (server.exitCode !== null) throw new Error(`http server exited immediately with code ${server.exitCode} (port ${port} race?) - refusing to continue`);
{
  let ok = false;
  for (let i = 0; i < 10 && !ok; i++) {
    try { ok = (await fetch(`http://127.0.0.1:${port}/`, {signal: AbortSignal.timeout(800)})).status === 200; }
    catch { await new Promise(r => setTimeout(r, 200)); }
  }
  if (!ok) throw new Error(`http server on port ${port} did not answer - refusing to continue`);
}
const stopServer = () => { try { server.kill(); } catch { /* already gone */ } };
process.on('exit', () => { if (!has('keep-server')) stopServer(); });

const runnerPath = join(sessionDir, 'runner.php');
writeFileSync(runnerPath, renderRunnerPhp(localwp.wpLoad));
const evalPhp = (label, file) => {
  const res = runPhpApply({phpExe: localwp.phpExe, ini: localwp.ini, runnerPath, targetFile: file});
  const rv = res.json?.return_value;
  console.log(`[apply-local] ${label}:`, JSON.stringify(rv)?.slice(0, 400));
  if (!rv) throw new Error(`${label} produced no JSON result: ${String(res.stdout || res.stderr || '').slice(-500)}`);
  return rv;
};

try {
  // Default 'auto' (prepare-apply decides first-vs-all from root uniqueness);
  // the former 'first' default silently dropped real sibling roots on
  // classic-HTML exports (golfclub 7 roots -> blank page, r73).
  const prepArgs = [join(scriptDir, 'prepare-apply.mjs'), projectDir, '--post-id', String(postId), '--port', String(port), '--gen-dir', genDirName, '--roots', opt('roots', 'auto'), ...(has('require-verified') ? ['--require-verified'] : [])];
  const prep = spawnSync(process.execPath, prepArgs, {encoding: 'utf8'});
  process.stdout.write(prep.stdout || '');
  process.stderr.write(prep.stderr || '');
  if (prep.status !== 0) throw new Error('prepare-apply failed (see output above)');

  // Template pre-check (gen-r44): fail BEFORE the write when the page is not
  // elementor_canvas - a wrong-template apply used to write first and only
  // then complain, leaving a themed render in place and skipping the
  // verified-build record.
  const probePath = join(sessionDir, 'probe.php');
  writeFileSync(probePath, [
    '<?php',
    `return ['permalink' => get_permalink(${postId}), 'template' => get_post_meta(${postId}, '_wp_page_template', true), 'status' => get_post_status(${postId})];`,
    '',
  ].join('\n'));
  const probe = evalPhp('probe', probePath);
  try { unlinkSync(probePath); } catch { /* ignore */ }
  if (probe.template !== 'elementor_canvas') {
    throw new Error(`page template is "${probe.template || '(theme default)'}", expected elementor_canvas - refusing to write. Set it via create-disposable-page.mjs or update_post_meta.`);
  }

  const applyRv = evalPhp('apply', join(projectDir, genDirName, 'apply.php'));
  if (applyRv.success !== true) throw new Error(`apply.php not successful: ${JSON.stringify(applyRv).slice(0, 400)}`);

  const assignPath = join(projectDir, genDirName, 'assign-nav-menus.php');
  if (!has('skip-assign') && existsSync(assignPath)) {
    const navRv = evalPhp('assign-nav-menus', assignPath);
    if ((navRv.assigned ?? 0) < 1 && !(navRv.menus || []).length) throw new Error(`assign-nav-menus assigned nothing: ${JSON.stringify(navRv).slice(0, 400)}`);
  } else {
    console.log('[apply-local] no assign script (skipped or no nav-menus) - frontend nav may render a default menu!');
  }

  // Canvas sanity: fetch the permalink and refuse the theme chrome
  // (r71: a default-template page renders theme header + entry-title
  // above the content and poisons every measurement). The template meta
  // itself was already enforced pre-write above; this fetch only catches
  // theme location/header overrides on REACHABLE (published) pages.
  // Drafts cannot be fetched anonymously (WordPress serves the theme 404,
  // whose entry-title falsely flagged "theme chrome" after every successful
  // draft apply - Servora 5332/2072, 12.12.2026 - and skipped the
  // verified-build record below). For non-published posts the template meta
  // is the authority; the HTTP chrome check only runs where the fetch can
  // actually reach the page.
  const isDraft = ['draft', 'pending', 'auto-draft'].includes(probe.status);
  if (!isDraft && probe.permalink) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED || '0';
    const html = await (await fetch(probe.permalink)).text();
    const themed = /class="[^"]*entry-title[^"]*"/.test(html) || /elementor-location-header/.test(html);
    if (themed) {
      throw new Error(`page renders theme chrome (entry-title/location-header) despite elementor_canvas meta - theme location/header override suspected (content was written).`);
    }
    console.log('[apply-local] canvas check OK:', probe.permalink);
  } else {
    console.log(`[apply-local] canvas check OK (status ${probe.status}: template meta only, anonymous fetch skipped):`, probe.permalink);
  }
  // Verified-build record (r72): prepare-apply compares future tree hashes
  // against this file (warns, or fails with --require-verified).
  if (applyRv.tree_sha256) {
    writeFileSync(join(projectDir, genDirName, 'verified-build.json'), JSON.stringify({
      tree_sha256: applyRv.tree_sha256, post_id: postId, at: new Date().toISOString(), session,
    }, null, 2));
  }
  console.log('[apply-local] DONE', JSON.stringify({post_id: postId, port, session, tree_sha256: applyRv.tree_sha256 || null}));
} finally {
  if (!has('keep-server')) stopServer();
  try { unlinkSync(runnerPath); } catch { /* ignore */ }
}
