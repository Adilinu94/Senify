import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pickNavDirectionNode, isCtaSplitGroup, partitionFlexPatch, countNavLinks} from './nav-partition.mjs';

const node = (tag, children = [], text = '', cls = '') => ({tag, children, text, attrs: {class: cls}});
const repWidth = {desktop: 1440, tablet: 820, mobile: 390};
const pxVal = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

// Tree: root(0, flex-column) > wrap(1, flex-row) > subgroup(2, flex-row) + ctaWrap(3)
// links: subgroup has plain links, wrap has all (>=80%)
function navFixture() {
  const tree = [
    node('nav', [1]),                       // 0 root column wrapper
    node('div', [2, 6]),                    // 1 flex-row group (lays out all)
    node('div', [3, 4, 5]),                 // 2 subgroup
    node('a', [], 'Home'),                  // 3
    node('a', [], 'Pricing'),               // 4
    node('a', [], 'About'),                 // 5
    node('div', [7]),                       // 6 cta wrap
    node('a', [], 'Book a demo'),           // 7
  ];
  const displays = {0: 'flex', 1: 'flex', 2: 'flex', 6: 'block'};
  const actOf = (i) => ({display: displays[i] || 'block', 'flex-direction': i === 0 ? 'column' : 'row', 'padding-top': i === 7 ? '6px' : '0px', 'border-top-width': '0px'});
  return {tree, actOf};
}

test('direction node: widest coverage wins over deeper subgroup (chocolate nav)', () => {
  const {tree, actOf} = navFixture();
  // subgroup(2) depth2 count3; group(1) depth1 count4 (80% of 4 = 3.2 -> >=4? ceil(3.2)=4) -> group wins despite shallower
  const r = pickNavDirectionNode(0, {tree, actOf});
  assert.equal(r.dirNode, 1);
  assert.equal(r.count, 4);
  assert.equal(r.total, 4);
});

test('direction node: deepest wins on equal coverage', () => {
  const {tree, actOf} = navFixture();
  // remove CTA wrap link share: root wraps only subgroup links
  const t2 = tree.map(n => ({...n, children: [...n.children]}));
  t2[1].children = [2];
  const r = pickNavDirectionNode(0, {tree: t2, actOf});
  assert.equal(r.dirNode, 2); // group(1) and subgroup(2) both count 3; depth 2 wins
});

test('direction node: falls back to root when no flex candidate reaches 80%', () => {
  const {tree} = navFixture();
  const actOf = () => ({display: 'block'});
  const r = pickNavDirectionNode(0, {tree, actOf});
  assert.equal(r.dirNode, 0);
});

test('countNavLinks counts text anchors and li (quirk preserved)', () => {
  const tree = [node('ul', [1, 2, 3]), node('li', [4], 'A'), node('li'), node('li', [], 'C'), node('a', [], 'D')];
  assert.equal(countNavLinks(0, tree), 4); // 3 li + 1 a
});

test('cta split: pill CTA child + >=2 plain links -> split', () => {
  const {tree, actOf} = navFixture();
  // group 1 children: subgroup(2 links=3 plain) + ctaWrap(6, single chrome link)
  assert.equal(isCtaSplitGroup(1, {tree, actOf, repWidth, pxVal}), true);
});

test('cta split: no chrome anywhere -> no split; single child -> no split', () => {
  const {tree} = navFixture();
  const actOf = () => ({'padding-top': '0px', 'border-top-width': '0px'});
  assert.equal(isCtaSplitGroup(1, {tree, actOf, repWidth, pxVal}), false);
  assert.equal(isCtaSplitGroup(6, {tree, actOf, repWidth, pxVal}), false);
});

test('partition flex patch: maps flow-end, skips normal/invalid/repeats, honors baseGroup offset', () => {
  const act = {
    desktop: {'justify-content': 'flow-end', 'align-items': 'normal'},
    tablet: {'justify-content': 'flex-end', 'align-items': 'center'},
    mobile: {'justify-content': 'bogus', 'align-items': 'center'},
  };
  const actOf = (i, g) => act[g];
  const p = partitionFlexPatch(0, 'desktop', {actOf, repWidth});
  assert.equal(p.flex_justify_content, 'flex-end');
  assert.equal(p.flex_align_items_tablet, 'center');
  assert.equal(p.flex_justify_content_tablet, undefined); // same as inherited
  assert.equal(p.flex_align_items_mobile, undefined);
  const p2 = partitionFlexPatch(0, 'mobile', {actOf, repWidth});
  assert.deepEqual(p2, {flex_align_items: 'center'}); // baseGroup offset: only mobile considered (justify bogus skipped)
});

test('partition flex patch: unmeasured groups skipped', () => {
  const actOf = (i, g) => g === 'desktop' ? {'justify-content': 'center'} : {'justify-content': 'flex-end', 'align-items': 'stretch'};
  const p = partitionFlexPatch(0, 'desktop', {actOf, repWidth: {desktop: 1440, tablet: -1, mobile: -1}});
  assert.deepEqual(p, {flex_justify_content: 'center'});
});
