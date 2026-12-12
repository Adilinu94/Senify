import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stripBlockEndWhitespace} from './html-space.mjs';

test('strips trailing space inside anchor at block end (footer links)', () => {
  assert.equal(stripBlockEndWhitespace('<a href="./price">Pricing </a>'), '<a href="./price">Pricing</a>');
  assert.equal(stripBlockEndWhitespace('<p><a href="./price">Pricing </a></p>'), '<p><a href="./price">Pricing</a></p>');
  assert.equal(stripBlockEndWhitespace('<p><a>Blog </a><!--/$--></p>'), '<p><a>Blog</a><!--/$--></p>'); // Framer comment markers between closers still count as block end
});

test('strips trailing whitespace at fragment end', () => {
  assert.equal(stripBlockEndWhitespace('Pricing '), 'Pricing');
  assert.equal(stripBlockEndWhitespace('<span>word </span>'), '<span>word</span>');
});

test('keeps mid-sentence and separator spaces', () => {
  assert.equal(stripBlockEndWhitespace('<p><a>click </a>here now</p>'), '<p><a>click </a>here now</p>');
  assert.equal(stripBlockEndWhitespace('<span>word </span><span>next</span>'), '<span>word </span><span>next</span>');
  assert.equal(stripBlockEndWhitespace('<p>one <strong>two </strong>three</p>'), '<p>one <strong>two </strong>three</p>');
});

test('keeps non-breaking spaces (explicit separators)', () => {
  assert.equal(stripBlockEndWhitespace('<a>word\u00A0</a>'), '<a>word\u00A0</a>');
  assert.equal(stripBlockEndWhitespace(''), '');
  assert.equal(stripBlockEndWhitespace(null), null);
});
