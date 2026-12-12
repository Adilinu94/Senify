import test from 'node:test';
import assert from 'node:assert/strict';
import {detectRepeats, signature, similarity} from './inventory-repeat.mjs';

function cards(count) {
  const tree = [{tag: 'section', parent: null, children: []}];
  for (let c = 0; c < count; c++) {
    const card = tree.length;
    tree.push({tag: 'div', parent: 0, children: []});
    const h = tree.length;
    tree.push({tag: 'h3', parent: card, children: []});
    const p = tree.length;
    tree.push({tag: 'p', parent: card, children: []});
    tree[card].children = [h, p];
    tree[0].children.push(card);
  }
  return tree;
}

test('three identical cards are a repeat', () => {
  const repeats = detectRepeats(cards(3));
  assert.equal(repeats.length, 1);
  assert.equal(repeats[0].parent, 0);
  assert.equal(repeats[0].count, 3);
  assert.equal(repeats[0].confidence, 1);
});

test('two cards are not a repeat', () => assert.deepEqual(detectRepeats(cards(2)), []));

test('confidence reports how much of the parent the pattern covers', () => {
  const tree = cards(3);
  const filler = tree.length;
  tree.push({tag: 'div', parent: 0, children: []});
  tree[0].children.push(filler);
  // Filler has no subtree, so it is not a candidate and does not change the ratio.
  assert.equal(detectRepeats(tree)[0].confidence, 1);
});

test('plain text items are not a repeat', () => {
  const tree = [
    {tag: 'ul', parent: null, children: [1, 2, 3]},
    {tag: 'li', parent: 0, children: [], text: 'one'},
    {tag: 'li', parent: 0, children: [], text: 'two'},
    {tag: 'li', parent: 0, children: [], text: 'three'},
  ];
  assert.deepEqual(detectRepeats(tree), []);
});

test('signatures count duplicate paths as a multiset', () => {
  const tree = [
    {tag: 'div', parent: null, children: [1, 2]},
    {tag: 'p', parent: 0, children: []},
    {tag: 'p', parent: 0, children: []},
  ];
  assert.deepEqual(signature(tree, 0, 3), ['div', 'div>p', 'div>p']);
  assert.equal(similarity(['div', 'div>p'], ['div', 'div>p']), 1);
  assert.equal(similarity(['div', 'div>p'], ['div']), 0.5);
});
