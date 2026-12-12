import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shrinkPadByBorder, iconCompensationExtra, stretchLeftoverExtra, withVerticalExtra} from './button-chrome-calc.mjs';

test('shrinkPadByBorder subtracts widths, clamps at 0, unlinks', () => {
  const pad = {unit: 'px', top: 6, bottom: 6, left: 20, right: 20, isLinked: true};
  const out = shrinkPadByBorder(pad, {top: 1, bottom: 1, left: 1, right: 1});
  assert.deepEqual(out, {unit: 'px', top: 5, bottom: 5, left: 19, right: 19, isLinked: false});
  const clamped = shrinkPadByBorder(pad, {top: 99, bottom: 0, left: 0, right: 0});
  assert.equal(clamped.top, 0);
});

test('icon compensation: only circled chrome >=28px and > lh+6', () => {
  assert.equal(iconCompensationExtra(38, 20), 9);
  assert.equal(iconCompensationExtra(28, 20), 4);
  assert.equal(iconCompensationExtra(23, 20), null);   // small inline arrow (Servora find)
  assert.equal(iconCompensationExtra(30, 25), null);   // not clearly taller than line
  assert.equal(iconCompensationExtra(38, null), null);
});

test('stretch leftover: distributes bounded leftover for single-line texts', () => {
  // chocolate nav CTA: rect 40, padding 6+6... lh 22 -> leftover 6 -> 3/side
  assert.equal(stretchLeftoverExtra({lhPx: 22, rectH: 40, textH: 22, padT: 6, padB: 6}), 3);
  assert.equal(stretchLeftoverExtra({lhPx: 22, rectH: 40, textH: 44, padT: 6, padB: 6}), null); // two-line
  assert.equal(stretchLeftoverExtra({lhPx: 22, rectH: 23, textH: 22, padT: 0, padB: 0}), null);   // leftover <=1
  assert.equal(stretchLeftoverExtra({lhPx: 22, rectH: 23.5, textH: 22, padT: 0, padB: 0}), 0.75); // leftover 1.5 -> 0.75/side
  assert.equal(stretchLeftoverExtra({lhPx: 22, rectH: 90, textH: 22, padT: 6, padB: 6}), null);  // leftover >24
  assert.equal(stretchLeftoverExtra({lhPx: null, rectH: 40, textH: 22, padT: 6, padB: 6}), null);
  // border widths eat into the leftover (golfclub tabs: 42px border-box
  // incl. 2x1px border, pad 1/1, lh 21.6 -> leftover 16.4 -> 8.2/side;
  // without the border term the pill shipped 44px tall, r73)
  assert.equal(stretchLeftoverExtra({lhPx: 21.6, rectH: 42, textH: 21.6, padT: 1, padB: 1, borderT: 1, borderB: 1}), 8.2);
  assert.equal(stretchLeftoverExtra({lhPx: 21.6, rectH: 42, textH: 21.6, padT: 1, padB: 1}), 9.2);
});

test('withVerticalExtra adds to top/bottom only', () => {
  assert.deepEqual(
    withVerticalExtra({unit: 'px', top: 6, bottom: 6, left: 20, right: 20, isLinked: true}, 3),
    {unit: 'px', top: 9, right: 20, bottom: 9, left: 20, isLinked: false});
});
