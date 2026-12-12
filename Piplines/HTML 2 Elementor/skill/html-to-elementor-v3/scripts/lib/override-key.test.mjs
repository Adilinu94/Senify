import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOverrideIndex, nodeSignature, overrideHash, resolveOverrideKey, unmatchedOverrideKeys} from './override-key.mjs';

const tree = [
  {tag: 'div', attrs: {class: 'page'}, text: '', parent: null, children: [1, 3]},
  {tag: 'h2', attrs: {class: 'framer-title big'}, text: 'Grow the company', parent: 0, children: []},
  {tag: 'p', attrs: {class: 'framer-text'}, text: 'Body copy', parent: 0, children: []},
  {tag: 'div', attrs: {class: 'card'}, text: '', parent: 0, children: [4]},
  {tag: 'h2', attrs: {class: 'framer-title big'}, text: 'Grow the company', parent: 3, children: []},
];

test('hash is stable and distinguishes ancestor classes', () => {
  const h1 = overrideHash(tree, 1);
  const h4 = overrideHash(tree, 4);
  assert.match(h1, /^[0-9a-f]{10}$/);
  assert.equal(h1, overrideHash(tree, 1));
  // same tag/class/text, different parent class -> different hash
  assert.notEqual(h1, h4);
  assert.match(nodeSignature(tree, 1), /^h2\|framer-title\|grow the company\|page\|$/);
});

test('index keys resolve to the exact node', () => {
  assert.deepEqual(resolveOverrideKey('1', tree), {indices: [1], via: 'index'});
  assert.deepEqual(resolveOverrideKey('99', tree).indices, []);
});

test('hash keys resolve via the index map (with and without #)', () => {
  const map = buildOverrideIndex(tree);
  const h = overrideHash(tree, 4);
  assert.deepEqual(resolveOverrideKey('#' + h, tree, map), {indices: [4], via: 'hash'});
  assert.deepEqual(resolveOverrideKey(h, tree, map).indices, [4]);
  assert.deepEqual(resolveOverrideKey('#deadbeef00', tree, map).indices, []);
});

test('unmatchedOverrideKeys reports stale hash keys only', () => {
  const map = buildOverrideIndex(tree);
  const ov = {'1': {}, ['#' + overrideHash(tree, 2)]: {}, '#0000000000': {}};
  assert.deepEqual(unmatchedOverrideKeys(ov, tree, map), ['#0000000000']);
});
