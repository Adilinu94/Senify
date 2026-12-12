import test from 'node:test';
import assert from 'node:assert/strict';
import {fixInlineSvgIcons, uniquifySvgIds} from './inline-svg.mjs';

const arrow = {viewBox: '0 0 24 24', html: '<path d="M4 12h15m-6-6 6 6-6 6"/>'};

test('no svg passes through unchanged', () => {
  assert.equal(fixInlineSvgIcons('<p>text <a href="/x">link</a></p>', {svgSize: {w: 19, h: 19}}), '<p>text <a href="/x">link</a></p>');
});

test('missing dimensions are injected from the measured size', () => {
  const out = fixInlineSvgIcons('<span><svg aria-hidden="true"><path d="M0 0"/></svg></span>', {svgSize: {w: 19, h: 19}});
  assert.match(out, /<svg aria-hidden="true" width="19" height="19">/);
});

test('existing dimensions are kept', () => {
  const out = fixInlineSvgIcons('<svg width="32" height="32" viewBox="0 0 32 32"><path d="M0 0"/></svg>', {svgSize: {w: 19, h: 19}});
  assert.match(out, /width="32" height="32" viewBox="0 0 32 32"/);
  assert.doesNotMatch(out, /width="19"/);
});

test('use fragment is inlined from the captured symbol with its viewBox', () => {
  const html = '<svg aria-hidden="true"><use href="#arrow"></use></svg>';
  const out = fixInlineSvgIcons(html, {svgSize: {w: 19, h: 19}, symbols: {arrow}});
  assert.equal(out, '<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>');
});

test('self-closing use form resolves too', () => {
  const out = fixInlineSvgIcons('<svg><use href="#arrow"/></svg>', {symbols: {arrow}});
  assert.match(out, /<path d="M4 12h15/);
});

test('svg with own viewBox keeps it when the symbol is inlined', () => {
  const out = fixInlineSvgIcons('<svg viewBox="0 0 10 10"><use href="#arrow"></use></svg>', {symbols: {arrow}});
  assert.match(out, /viewBox="0 0 10 10"/);
  assert.doesNotMatch(out, /0 0 24 24/);
});

test('unresolved use reports via callback and keeps the empty body', () => {
  const seen = [];
  const out = fixInlineSvgIcons('<svg><use href="#missing"></use></svg>', {svgSize: {w: 12, h: 12}, onUnresolved: id => seen.push(id)});
  assert.deepEqual(seen, ['missing']);
  assert.match(out, /<svg width="12" height="12"><use href="#missing"><\/use><\/svg>/);
});

test('without a measured size only the glyph inlining applies', () => {
  const out = fixInlineSvgIcons('<svg><use href="#arrow"></use></svg>', {symbols: {arrow}});
  assert.doesNotMatch(out, /width=/);
  assert.match(out, /viewBox="0 0 24 24"/);
});

test('multiple svgs in one html are all fixed (golfclub cta pair)', () => {
  const html = '<a><span>x</span><span><svg><use href="#arrow"></use></svg><svg><use href="#arrow"></use></svg></span></a>';
  const out = fixInlineSvgIcons(html, {svgSize: {w: 19, h: 19}, symbols: {arrow}});
  assert.equal((out.match(/width="19"/g) || []).length, 2);
  assert.equal((out.match(/M4 12h15/g) || []).length, 2);
});

test('uniquifySvgIds renames defined ids and their references', () => {
  const svg = '<svg viewBox="0 0 28 28"><defs><clipPath id="c1"><circle cx="14" cy="14" r="14"/></clipPath><linearGradient id="g1"><stop offset="0"/></linearGradient></defs><g clip-path="url(#c1)" fill="url(#g1)"><path d="M0 0h28v28H0z"/></g></svg>';
  const out = uniquifySvgIds(svg, 'abc1234');
  assert.match(out, /id="c1-abc1234"/);
  assert.match(out, /id="g1-abc1234"/);
  assert.match(out, /clip-path="url\(#c1-abc1234\)"/);
  assert.match(out, /fill="url\(#g1-abc1234\)"/);
  assert.doesNotMatch(out, /#c1"/);
  assert.doesNotMatch(out, /\(#g1\)/);
});

test('uniquifySvgIds leaves references to undefined ids untouched', () => {
  const svg = '<svg><use href="#sprite-star"></use><path id="p" d="M0 0"/></svg>';
  const out = uniquifySvgIds(svg, 'x1');
  assert.match(out, /href="#sprite-star"/);
  assert.match(out, /id="p-x1"/);
});

test('uniquifySvgIds does not shadow prefix ids', () => {
  const svg = '<svg><clipPath id="a"><path d="M0 0"/></clipPath><clipPath id="ab"><path d="M1 1"/></clipPath><g clip-path="url(#a)"/><g clip-path="url(#ab)"/></svg>';
  const out = uniquifySvgIds(svg, 's');
  assert.match(out, /url\(#a-s\)/);
  assert.match(out, /url\(#ab-s\)/);
  assert.doesNotMatch(out, /#a-sb/);
});

test('uniquifySvgIds without svg or ids is a pass-through', () => {
  assert.equal(uniquifySvgIds('<p>text</p>', 's'), '<p>text</p>');
  assert.equal(uniquifySvgIds('<svg><path d="M0 0"/></svg>', 's'), '<svg><path d="M0 0"/></svg>');
  assert.equal(uniquifySvgIds('<svg><path id="p" d=""/></svg>', ''), '<svg><path id="p" d=""/></svg>');
});

test('fixInlineSvgIcons idSuffix uniquifies per svg occurrence', () => {
  const one = '<svg><defs><clipPath id="c"><path d="M0 0"/></clipPath></defs><g clip-path="url(#c)"><path d="M0 0h10v10H0z"/></g></svg>';
  const out = fixInlineSvgIcons(one + one, {idSuffix: 't42'});
  assert.match(out, /url\(#c-t42-0\)/);
  assert.match(out, /url\(#c-t42-1\)/);
  const plain = fixInlineSvgIcons(one, {});
  assert.match(plain, /url\(#c\)/);
});

test('fractional sizes round to 2dp like the builders', () => {
  const out = fixInlineSvgIcons('<svg><path d="M0 0"/></svg>', {svgSize: {w: 19.005, h: 18.994}});
  assert.match(out, /width="19\.01"|width="19"/);
  assert.doesNotMatch(out, /19\.005/);
});
