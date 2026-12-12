import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOVER_ATTR,
  authoredTransformOf,
  baseSelector,
  hoverDiff,
  hoverPrefixOf,
  matrixParts,
  nestSelector,
  parseAuthoredTranslate,
  rewriteAncestorHoverSelector,
  rewriteHoverSelector,
  splitTopLevel,
  transitionSeconds,
} from './hover.mjs';

test('hover in the last compound is rewritten to the attribute', () => {
  assert.equal(rewriteHoverSelector('.btn:hover'), `.btn[${HOVER_ATTR}]`);
  assert.equal(rewriteHoverSelector('.card .btn:hover .icon'), null);
  assert.equal(rewriteHoverSelector('a:hover::after'), `a[${HOVER_ATTR}]::after`);
  assert.equal(rewriteHoverSelector('.card:hover > .icon'), null, 'hover on the parent restyles a child');
});

test('descendant hover, parent hover and bare :hover are skipped', () => {
  assert.equal(rewriteHoverSelector('.card:hover .title'), null);
  assert.equal(rewriteHoverSelector('.group:hover .child'), null);
  assert.equal(rewriteHoverSelector(':hover'), null);
  assert.equal(rewriteHoverSelector('.btn:not(:hover)'), `.btn:not([${HOVER_ATTR}])`);
  assert.equal(rewriteHoverSelector('.btn'), null);
});

test('ancestor hover rewrites the ancestor compound, not the target', () => {
  assert.deepEqual(rewriteAncestorHoverSelector('.card:hover .title'), {
    selector: `.card[${HOVER_ATTR}] .title`,
    base: '.card .title',
    hoverPrefix: '.card',
    relation: 'descendant',
    combined: false,
  });
  assert.deepEqual(rewriteAncestorHoverSelector('.group:hover > .child'), {
    selector: `.group[${HOVER_ATTR}] > .child`,
    base: '.group > .child',
    hoverPrefix: '.group',
    relation: 'descendant',
    combined: false,
  });
  assert.deepEqual(rewriteAncestorHoverSelector('.card:hover .btn:hover'), {
    selector: `.card[${HOVER_ATTR}] .btn[${HOVER_ATTR}]`,
    base: '.card .btn',
    hoverPrefix: '.card',
    relation: 'descendant',
    combined: true,
  });
  assert.equal(rewriteAncestorHoverSelector('.tab:hover ~ .panel').relation, 'sibling');
  assert.equal(rewriteAncestorHoverSelector('.tab:hover + .panel').relation, 'sibling');
  assert.equal(rewriteAncestorHoverSelector('.tab:hover~.panel').relation, 'sibling');
  assert.deepEqual(rewriteAncestorHoverSelector('.card:hover h2 a:hover'), {
    selector: `.card[${HOVER_ATTR}] h2 a[${HOVER_ATTR}]`,
    base: '.card h2 a',
    hoverPrefix: '.card',
    relation: 'descendant',
    combined: true,
  });
  assert.equal(hoverPrefixOf('.wrap .card:hover h2 '), '.wrap .card');
  assert.equal(hoverPrefixOf('.card:hover '), '.card');
  assert.equal(rewriteAncestorHoverSelector('.btn:hover'), null, 'self hover stays self');
  assert.equal(rewriteAncestorHoverSelector('.card .title'), null);
  const bare = rewriteAncestorHoverSelector(':hover .child');
  assert.equal(bare.hoverPrefix, '', 'bare ancestor hover: empty prefix means any ancestor');
  assert.equal(bare.base, '.child');
  assert.equal(rewriteHoverSelector('.card:hover .title'), null, 'self rewrite still refuses ancestor hover');
});

test('authored transform extraction and translate parsing', () => {
  assert.equal(authoredTransformOf('color: red; transform: translateY(-25%); opacity: 1'), 'translateY(-25%)');
  assert.equal(authoredTransformOf('color: red'), null);
  assert.deepEqual(parseAuthoredTranslate('translate(-50%, -50%)'), {x: {value: -50, unit: '%'}, y: {value: -50, unit: '%'}});
  assert.deepEqual(parseAuthoredTranslate('translateX(-50%)'), {x: {value: -50, unit: '%'}});
  assert.deepEqual(parseAuthoredTranslate('translateY(-6px)'), {y: {value: -6, unit: 'px'}});
  assert.deepEqual(parseAuthoredTranslate('translate(10px)'), {x: {value: 10, unit: 'px'}, y: {value: 0, unit: 'px'}});
  assert.deepEqual(parseAuthoredTranslate('translateX(10px) translateY(20%)'), {x: {value: 10, unit: 'px'}, y: {value: 20, unit: '%'}});
  assert.equal(parseAuthoredTranslate('translate(-50%) rotate(45deg)'), null, 'mixed functions keep the matrix fallback');
  assert.equal(parseAuthoredTranslate('translate(var(--x))'), null);
  assert.equal(parseAuthoredTranslate('none'), null);
  assert.equal(parseAuthoredTranslate(''), null);
});

test('base selector strips the attribute', () => {
  assert.equal(baseSelector(`.card[${HOVER_ATTR}] > .icon`), '.card > .icon');
  assert.equal(baseSelector(`[${HOVER_ATTR}]`), '');
});

test('nested selectors resolve against the parent', () => {
  assert.equal(nestSelector('&:hover', '.btn'), ':is(.btn):hover');
  assert.equal(nestSelector('.child', '.btn'), ':is(.btn) .child');
  assert.equal(nestSelector('&:hover, &:focus', '.a, .b'), ':is(.a):hover, :is(.b):hover, :is(.a):focus, :is(.b):focus');
});

test('splitTopLevel ignores separators inside selectors', () => {
  assert.deepEqual(splitTopLevel('a, :is(b, c), d'), ['a', ':is(b, c)', 'd']);
});

test('matrix parts decompose translate, rotate and scale', () => {
  assert.deepEqual(matrixParts('none'), {x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1});
  const p = matrixParts('matrix(1, 0, 0, 1, 10, -4)');
  assert.equal(p.x, 10);
  assert.equal(p.y, -4);
  const q = matrixParts('matrix(0.866025, 0.5, -0.5, 0.866025, 0, 0)');
  assert.ok(Math.abs(q.rotate - 30) < 0.01);
  assert.ok(Math.abs(q.scaleX - 1) < 0.001);
  assert.equal(matrixParts('matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)'), null);
  assert.equal(matrixParts('matrix(1, 0, 1, 1, 0, 0)'), null, 'skew is not representable');
});

test('transition seconds take the first non-zero duration', () => {
  assert.equal(transitionSeconds('0.3s'), 0.3);
  assert.equal(transitionSeconds('0s, 250ms'), 0.25);
  assert.equal(transitionSeconds('0s'), null);
  assert.equal(transitionSeconds(undefined), null);
});

test('hover diff keeps only changed properties plus the transitions', () => {
  const normal = {'color': 'rgb(0, 0, 0)', 'opacity': '1', 'transition-duration': '0.2s', 'transition-property': 'color'};
  const hover = {'color': 'rgb(255, 0, 0)', 'opacity': '1', 'transition-duration': '0.2s', 'transition-property': 'color'};
  assert.deepEqual(hoverDiff(normal, hover), {
    color: 'rgb(255, 0, 0)',
    'transition-property': 'color',
    'transition-duration': '0.2s',
  });
  assert.equal(hoverDiff(normal, normal), null, 'no change, no diff');
});
