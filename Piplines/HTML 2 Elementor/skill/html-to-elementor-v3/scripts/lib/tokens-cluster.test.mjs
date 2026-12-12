import test from 'node:test';
import assert from 'node:assert/strict';
import {clusterColors} from './tokens-cluster.mjs';

test('near-identical shades merge into the heaviest representative', () => {
  const clusters = clusterColors([
    {hex: '#ffffff', weight: 10, role: 'background'},
    {hex: '#fefefe', weight: 5, role: 'text'},
  ]);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].hex, '#ffffff');
  assert.equal(clusters[0].weight, 15);
  assert.deepEqual(clusters[0].roles, {background: 10, text: 5});
  assert.equal(clusters[0].members.length, 2);
});

test('distinct colors stay separate', () => {
  const clusters = clusterColors([
    {hex: '#ffffff', weight: 10, role: 'background'},
    {hex: '#111111', weight: 4, role: 'text'},
  ]);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].hex, '#ffffff');
});

test('role weights accumulate per cluster', () => {
  const clusters = clusterColors([
    {hex: '#0a0a0a', weight: 3, role: 'text'},
    {hex: '#0b0b0b', weight: 2, role: 'text'},
    {hex: '#0a0a0a', weight: 1, role: 'border'},
  ]);
  assert.equal(clusters.length, 1);
  assert.deepEqual(clusters[0].roles, {text: 5, border: 1});
});

test('invalid hex and empty input are ignored', () => {
  assert.deepEqual(clusterColors([]), []);
  assert.deepEqual(clusterColors([{hex: 'var(--x)', weight: 4}]), []);
});

test('threshold must be positive', () => assert.throws(() => clusterColors([], {threshold: 0})));
