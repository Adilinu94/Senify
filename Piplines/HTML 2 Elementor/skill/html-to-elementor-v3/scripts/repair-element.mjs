#!/usr/bin/env node
/**
 * Fester Reparatur-Weg (Pipeline Punkt 4): Ein Element-Wert setzen,
 * danach die Post-CSS getrennt regenerieren und per Readback beweisen,
 * dass der Wert im Baum steht.
 *
 * Ersetzt die Handarbeit (einzelne Ability-Edits + manuelles Warten auf
 * gespeicherte Werte). Direkte Meta-Schreibungen ohne Readback sind
 * verboten: Bei großen Bäumen melden sie still Erfolg, ohne zu speichern
 * (Servora-Befund 12.12.2026).
 *
 * Der Schreibweg läuft über Novamira (MCP, elementor-edit-element).
 * Dieses Skript ist die lokale Hälfte: Es erzeugt die PHP für den
 * Readback und die CSS-Regenerierung zum Kopieren in einen
 * execute-php-Aufruf, und es validiert die Settings-Datei vorab gegen
 * die Schema-Allowlist (validate-against-schema.mjs-Logik, light).
 *
 * Usage:
 *   node repair-element.mjs --post-id <id> --element-id <id>
 *     --settings <settings.json> [--expect-key <key>]
 *   node repair-element.mjs --post-id <id> --element-id <id>
 *     --settings '<json>'   (inline)
 *
 * Ausgabe: Die exakte execute-php-PHP für Readback + CSS-Neuaufbau.
 * Ablauf: 1) Settings über elementor-edit-element setzen (MCP).
 *         2) Diese PHP ausführen. 3) OK-Meldung oder Fehler mit Wert.
 */
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const postId = parseInt(opt('post-id', ''), 10);
const elementId = opt('element-id');
const settingsArg = opt('settings');
const expectKey = opt('expect-key');
if (!postId || !elementId || !settingsArg) {
  throw new Error('Usage: node repair-element.mjs --post-id <id> --element-id <id> --settings <settings.json|json> [--expect-key <key>]');
}
let settings;
try { settings = JSON.parse(settingsArg); }
catch {
  settings = JSON.parse(readFileSync(resolve(settingsArg), 'utf8'));
}
if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
  throw new Error('settings muss ein Objekt sein: ' + JSON.stringify(settings).slice(0, 200));
}
// Harte Verbote aus Servora-Befunden: falsche Gap-Form, falsche Hide-Werte.
// Hide: Container erlaubt nur hidden-desktop/tablet/mobile (Validator).
// flex_gap: {column,row,isLinked,unit}, nie {size,unit} und nie "[object Object]".
for (const [k, v] of Object.entries(settings)) {
  if (/^hide_(desktop|tablet|mobile)$/.test(k)) {
    const want = 'hidden-' + k.slice(5);
    if (v !== '' && v !== want) throw new Error(`${k}="${v}" ist ungueltig - erlaubt sind "" oder "${want}" (Validator, Servora 12.12.2026)`);
  }
  if (k.startsWith('flex_gap') && v && typeof v === 'object') {
    if ('size' in v) throw new Error(`${k} mit {size,unit} ist ungueltig - nutze {column,row,isLinked,unit} (Gap-Falle)`);
    if (!('row' in v) || !('column' in v)) throw new Error(`${k} braucht row+column: ` + JSON.stringify(v).slice(0, 120));
  }
}
const expect = expectKey || Object.keys(settings)[0];
const php = [
  `$id = ${postId};`,
  `$css = new Elementor\\Core\\Files\\CSS\\Post($id);`,
  `$css->update();`,
  `delete_post_meta($id, '_elementor_element_cache');`,
  `$raw = get_post_meta($id, '_elementor_data', true);`,
  `$data = json_decode($raw, true);`,
  `$found = null;`,
  `$walk = function($node) use (&$walk, &$found) { if (!is_array($node) || $found !== null) return; if (($node['id'] ?? '') === '${elementId}') { $found = $node['settings'] ?? []; return; } foreach (($node['elements'] ?? []) as $c) $walk($c); };`,
  `foreach (($data ?? []) as $r) $walk($r);`,
  `$val = $found[${JSON.stringify(expect)}] ?? 'FEHLT';`,
  `return ['ok' => isset($found['${expect}']), 'element' => '${elementId}', 'key' => '${expect}', 'value' => $val];`,
].join('\n');
console.log('Settings geprueft:', JSON.stringify(settings));
console.log('Schritt 1: novamira/elementor-edit-element mit post_id=' + postId + ', element_id=' + elementId + ' und obigen Settings ausfuehren.');
console.log('Schritt 2: Diese PHP per novamira/execute-php ausfuehren (Readback + CSS-Neuaufbau):\n');
console.log(php);
console.log('\nErwartung: return ok=true und value wie gesetzt. Sonst Schritt 1 wiederholen und Fehler melden - nicht still weiter.');
