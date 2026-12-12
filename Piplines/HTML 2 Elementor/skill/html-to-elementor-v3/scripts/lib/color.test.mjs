import test from 'node:test';
import assert from 'node:assert/strict';
import {parseColor, normalizeColor, deltaE, withAlpha, isTransparent} from './color.mjs';

test('short hex expands', () => assert.deepEqual(parseColor('#fff'), {r: 255, g: 255, b: 255, a: 1}));
test('rgba parses with alpha', () => assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), {r: 10, g: 20, b: 30, a: 0.5}));
test('unknown input is null', () => assert.equal(parseColor('var(--x)'), null));
test('transparent is a zero alpha color', () => assert.equal(isTransparent('transparent'), true));

test('normalize keeps lowercase hex', () => assert.equal(normalizeColor('rgb(255, 0, 0)'), '#ff0000'));
test('normalize appends alpha byte', () => assert.equal(normalizeColor('rgba(255, 0, 0, 0.5)'), '#ff000080'));

test('identical colors have zero distance', () => assert.equal(deltaE(parseColor('#123456'), parseColor('#123456')), 0));
test('near-identical whites stay under the binding threshold', () => {
  assert.ok(deltaE(parseColor('#ffffff'), parseColor('#fefefe')) < 1);
});
test('distinct colors are far apart', () => {
  assert.ok(deltaE(parseColor('#ffffff'), parseColor('#000000')) > 90);
});

test('withAlpha multiplies alpha', () => assert.equal(withAlpha('rgba(0, 0, 0, 0.5)', 0.5), 'rgba(0, 0, 0, 0.25)'));
test('withAlpha leaves opaque colors alone', () => assert.equal(withAlpha('#000000', 1), '#000000'));
