// Stage + merge V3 media (generic h2e helper).
// Usage: node stage-v3-media.mjs <images-manifest.json> <sourceRoot> <uploadsSubdirAbs> <project.json> <media-map.json> [--merge]
// Without --merge: copies manifest files missing from the media map into
// <uploads>/img by basename and reports. With --merge: writes
// project.images[src] = {attachment_id, sideload:false, url} from the map.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, basename } from 'node:path';
const [manifestPath, sourceRoot, uploadsAbs, projectPath, mediaMapPath, ...rest] = process.argv.slice(2);
const merge = rest.includes('--merge');
if (!manifestPath || !sourceRoot || !uploadsAbs || !projectPath || !mediaMapPath) {
  console.error('Usage: node stage-v3-media.mjs <manifest> <sourceRoot> <uploadsAbs> <project.json> <media-map.json> [--merge]');
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const entries = Array.isArray(manifest) ? manifest : (manifest.images || []);
const mediaMap = existsSync(mediaMapPath) ? JSON.parse(readFileSync(mediaMapPath, 'utf8')) : {};
const project = JSON.parse(readFileSync(projectPath, 'utf8'));
project.images = project.images || {};
let staged = 0, merged = 0;
const unmatched = [];
for (const e of entries) {
  const src = e.source;
  if (!src || String(src).startsWith('inline-svg')) continue; // inline-svg-tree-* are widgets, not files
  const base = basename(src.replace(/\\/g, '/'));
  // V4 staging keys some files with a hash prefix (27e1daec-<name>.avif)
  // while the V3 manifest sources carry the plain basename - fall back to
  // a unique suffix match when the exact key misses (Plumbo live find,
  // 12.12.2026).
  let hit = mediaMap[base];
  if (!hit) {
    // Stem match: both sides may carry different <hex8>- prefixes
    // (manifest 090de13e-<name> vs V4 key fe3df429-<name>).
    const stem = (s) => s.replace(/^[0-9a-f]{8}-/i, '');
    const suf = Object.keys(mediaMap).filter(k => stem(k) === stem(base));
    if (suf.length === 1) hit = mediaMap[suf[0]];
    else if (suf.length > 1) hit = mediaMap[suf.find(k => k.endsWith('-' + base)) || suf[0]];
  }
  if (merge) {
    if (hit) { project.images[src] = { attachment_id: hit.id, sideload: false, url: hit.url }; merged++; }
    else unmatched.push(src);
    continue;
  }
  if (hit) continue;
  const local = join(sourceRoot, src);
  if (!existsSync(local)) { unmatched.push(src + ' (missing local)'); continue; }
  const destDir = join(uploadsAbs, 'img');
  mkdirSync(destDir, { recursive: true });
  const dest = join(destDir, base);
  if (!existsSync(dest)) copyFileSync(local, dest);
  staged++;
}
if (merge) {
  writeFileSync(projectPath, JSON.stringify(project, null, 2) + '\n');
  console.log('merged:', merged, '| unmatched:', unmatched.length);
} else {
  console.log('staged:', staged, '| already mapped:', entries.length - staged - unmatched.length, '| unmatched:', unmatched.length);
}
for (const u of unmatched.slice(0, 12)) console.log('UNMATCHED:', u);
