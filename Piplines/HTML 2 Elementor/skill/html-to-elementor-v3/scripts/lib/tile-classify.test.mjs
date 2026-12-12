import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyDiff} from './tile-classify.mjs';

function png(w, h, fill) {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = fill; data[i * 4 + 1] = fill; data[i * 4 + 2] = fill; data[i * 4 + 3] = 255; }
  return {data, width: w, height: h};
}
function setPx(p, x, y, v) { const i = (y * p.width + x) * 4; p.data[i] = v; p.data[i + 1] = v; p.data[i + 2] = v; p.data[i + 3] = 255; }
function markDiff(d, x, y) { const i = (y * d.width + x) * 4; d.data[i] = 255; d.data[i + 1] = 0; d.data[i + 2] = 0; d.data[i + 3] = 255; }

test('identical images produce no regions', () => {
  const a = png(80, 80, 128), b = png(80, 80, 128), d = png(80, 80, 0);
  const r = classifyDiff(a, b, d);
  assert.equal(r.total, 0);
  assert.deepEqual(r.regions, []);
});

test('shifted content is classified SHIFT with the offset', () => {
  // 160x160 white field with a black 40x40 block; target shifted by (2,0)
  const a = png(160, 160, 255), b = png(160, 160, 255), d = png(160, 160, 0);
  for (let y = 60; y < 100; y++) for (let x = 60; x < 100; x++) setPx(a, x, y, 0);
  for (let y = 60; y < 100; y++) for (let x = 62; x < 102; x++) setPx(b, x, y, 0);
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    if (a.data[(y * 160 + x) * 4] !== b.data[(y * 160 + x) * 4]) markDiff(d, x, y);
  }
  const r = classifyDiff(a, b, d, {hotPx: 40});
  assert.equal(r.regions.length, 1);
  // convention: best shift applied when sampling the SOURCE onto the target
  // (target block sits +2px right, so sampling the source at -2 aligns it)
  assert.equal(r.regions[0].cls, 'SHIFT(-2,0)');
  assert.ok(r.regions[0].improvPct >= 25);
});

test('low-amplitude noise classifies as AA', () => {
  const a = png(120, 120, 128), b = png(120, 120, 140), d = png(120, 120, 0);
  for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) markDiff(d, x, y);
  const r = classifyDiff(a, b, d, {hotPx: 80});
  assert.ok(r.regions.length >= 1);
  assert.ok(r.regions.every(rg => rg.cls === 'AA'));
});

test('large-text amplitude noise (MAD 24) still classifies as AA', () => {
  const a = png(120, 120, 110), b = png(120, 120, 134), d = png(120, 120, 0);
  for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) markDiff(d, x, y);
  const r = classifyDiff(a, b, d, {hotPx: 80});
  assert.ok(r.regions.length >= 1);
  assert.ok(r.regions.every(rg => rg.cls === 'AA'));
});

test('excluded rects are counted separately and produce no regions', () => {
  const a = png(120, 120, 255), b = png(120, 120, 0), d = png(120, 120, 0);
  for (let y = 80; y < 120; y++) for (let x = 80; x < 120; x++) markDiff(d, x, y);
  const r = classifyDiff(a, b, d, {excludeRects: [{x: 80, y: 80, w: 40, h: 40}]});
  assert.equal(r.excludedPx, 1600);
  assert.equal(r.total, 1600);
  assert.deepEqual(r.regions, []);
});
