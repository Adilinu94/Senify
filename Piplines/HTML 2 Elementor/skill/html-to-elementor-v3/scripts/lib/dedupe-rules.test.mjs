import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dedupeResponsiveVariants, dedupeRollingText, rollSignature, isHideCarrying} from './dedupe-rules.mjs';

const repWidth = {desktop: 1440, tablet: 820, mobile: 390};
const rect = (x, y, w, h) => ({x, y, w, h});

function variantFixture() {
  // parent 0 with three identical card subtrees (1,2,3): copy 2 is a
  // desktop-only variant at the same rect as 1; copy 3 same rect but
  // mobile-only visibility (kept); copy 4 same sig, different rect (kept).
  const card = (childIdx) => ({tag: 'div', parent: 0, children: [childIdx], text: '', attrs: {}});
  const tree = [
    {tag: 'div', parent: null, children: [1, 2, 3, 4], text: '', attrs: {}},
    card(5), card(6), card(7), card(8),
    {tag: 'p', parent: 1, children: [], text: 'Same', attrs: {}},
    {tag: 'p', parent: 2, children: [], text: 'Same', attrs: {}},
    {tag: 'p', parent: 3, children: [], text: 'Same', attrs: {}},
    {tag: 'p', parent: 4, children: [], text: 'Same', attrs: {}},
  ];
  const vis = {1: ['desktop', 'tablet', 'mobile'], 2: ['desktop'], 3: ['mobile'], 4: ['desktop', 'tablet', 'mobile']};
  const rects = {1: rect(0, 0, 100, 50), 2: rect(0, 0, 100, 50), 3: rect(0, 0, 100, 50), 4: rect(300, 0, 100, 50)};
  const actOf = (idx, g) => ({display: (vis[idx] || ['desktop', 'tablet', 'mobile']).includes(g) ? 'block' : 'none'});
  const sampleAt = (idx, g) => ({rect: rects[idx]});
  return {tree, actOf, sampleAt};
}

test('responsive dedupe: same-visibility overlap detaches; disjoint visibility and distinct rects stay', () => {
  const {tree, actOf, sampleAt} = variantFixture();
  // 2: visibility differs from 1 -> kept per-vis-group rule... adjust: give 2 same visibility as 1 for first assertion
  const dropped = dedupeResponsiveVariants(tree, {actOf, sampleAt, repWidth});
  // card2 vis=[desktop] unique key -> kept; card3 vis=[mobile] -> kept; card4 same vis as 1 but rect disjoint -> kept
  assert.equal(dropped, 0);
  assert.deepEqual(tree[0].children, [1, 2, 3, 4]);
});

test('responsive dedupe: identical copy with same visibility and overlapping rect detaches (parent=-2)', () => {
  const {tree, actOf, sampleAt} = variantFixture();
  // make copy 2 share visibility with 1
  const vis = {1: ['desktop', 'tablet', 'mobile'], 2: ['desktop', 'tablet', 'mobile'], 3: ['mobile'], 4: ['desktop', 'tablet', 'mobile']};
  const act2 = (idx, g) => ({display: (vis[idx] || ['desktop']).includes(g) ? 'block' : 'none'});
  const dropped = dedupeResponsiveVariants(tree, {actOf: act2, sampleAt, repWidth});
  assert.equal(dropped, 1);
  assert.deepEqual(tree[0].children, [1, 3, 4]);
  assert.equal(tree[2].parent, -2);
});

const textEl = (text, extra = {}) => ({widgetType: 'text-editor', settings: {editor: text}, elements: [], ...extra});
const headingEl = (text) => ({widgetType: 'heading', settings: {title: text}, elements: []});

test('rollSignature: single-text small subtrees only', () => {
  assert.equal(rollSignature(textEl('Hello world')), 'Hello world');
  assert.equal(rollSignature({widgetType: 'image', settings: {}, elements: []}), null);
  assert.equal(rollSignature({widgetType: 'container', settings: {}, elements: [textEl('A'), textEl('A')]}), null); // 2 texts
  assert.equal(rollSignature(textEl('x')), null); // sig length < 2
});

test('isHideCarrying protects breakpoint variants', () => {
  assert.equal(isHideCarrying({settings: {hide_mobile: 'hidden-mobile'}}), true);
  assert.equal(isHideCarrying({settings: {_css_classes: 'foo ssr-variant bar'}}), true);
  assert.equal(isHideCarrying({settings: {}}), false);
  assert.equal(isHideCarrying(null), false);
});

test('rolling dedupe drops consecutive duplicates but never hide-carrying copies', () => {
  const a = textEl('Same text here');
  const b = textEl('Same text here');
  const c = {...textEl('Same text here'), settings: {editor: 'Same text here', hide_tablet: 'hidden-tablet'}};
  const d = headingEl('Different heading');
  const root = {elements: [a, b, c, d]};
  const droppedEls = [];
  const n = dedupeRollingText([root], {onDrop: (el) => droppedEls.push(el)});
  assert.equal(n, 1);
  assert.deepEqual(droppedEls, [b]);
  assert.deepEqual(root.elements, [a, c, d]);
});

test('rolling dedupe: hide-carrying first copy protects the pair', () => {
  const a = {...textEl('Twin layer'), settings: {editor: 'Twin layer', _css_classes: 'ssr-variant'}};
  const b = textEl('Twin layer');
  const root = {elements: [a, b]};
  const n = dedupeRollingText([root], {});
  assert.equal(n, 0);
  assert.equal(root.elements.length, 2);
});
