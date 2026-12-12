import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compareVersionPaths, discoverLocalWp, pickPhpExe, pickRunIni, pickSite, renderRunnerPhp} from './localwp.mjs';
import {waitForAnimationsSettled} from './settle.mjs';

test('compareVersionPaths sorts newest PHP first', () => {
  const list = ['x/php-8.2.12/bin/win64/php.exe', 'x/php-8.4.4+2/bin/win64/php.exe', 'x/php-8.3.9/bin/win64/php.exe'];
  assert.deepEqual([...list].sort(compareVersionPaths), [list[1], list[2], list[0]]);
});

test('renderRunnerPhp bootstraps the given wp-load and evals argv file', () => {
  const php = renderRunnerPhp('C:\\Sites\\hcm\\app\\public\\wp-load.php');
  assert.match(php, /require 'C:\/Sites\/hcm\/app\/public\/wp-load\.php';/);
  assert.match(php, /wp_set_current_user\(1\)/);
  assert.match(php, /eval\(\(string\) \$code\)/);
});

test('discoverLocalWp finds php, ini and site in a fake home tree', () => {
  const home = mkdtempSync(join(tmpdir(), 'h2e-localwp-'));
  const phpDir = join(home, 'AppData', 'Roaming', 'Local', 'lightning-services', 'php-8.4.4+2', 'bin', 'win64');
  mkdirSync(phpDir, {recursive: true});
  writeFileSync(join(phpDir, 'php.exe'), '');
  const iniDir = join(home, 'AppData', 'Roaming', 'Local', 'run', 'AbC123', 'conf', 'php');
  mkdirSync(iniDir, {recursive: true});
  writeFileSync(join(iniDir, 'php.ini'), '');
  const pub = join(home, 'Local Sites', 'hcm', 'app', 'public');
  mkdirSync(pub, {recursive: true});
  writeFileSync(join(pub, 'wp-load.php'), '');
  const found = discoverLocalWp({homeDir: home});
  assert.match(found.phpExe, /php-8\.4\.4/);
  assert.match(found.ini, /AbC123/);
  assert.equal(found.siteName, 'hcm');
  assert.equal(pickPhpExe(join(home, 'AppData', 'Roaming', 'Local', 'lightning-services')), found.phpExe);
  assert.equal(pickRunIni(join(home, 'AppData', 'Roaming', 'Local', 'run')), found.ini);
  assert.equal(pickSite([{name: 'hcm', root: pub}], 'HCM').name, 'hcm');
  assert.throws(() => pickSite([{name: 'hcm', root: pub}], 'nope'), /No LocalWP site matching/);
});

test('waitForAnimationsSettled resolves immediately without animations', async () => {
  globalThis.document = {getAnimations: () => []};
  globalThis.requestAnimationFrame = (cb) => cb();
  const waited = await waitForAnimationsSettled(500);
  assert.ok(waited >= 0 && waited < 500);
  delete globalThis.document;
  delete globalThis.requestAnimationFrame;
});
