import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pseudoBoxDeclarations} from './pseudo-decls.mjs';

const borderOnlyBox = {
  content: '""', display: 'block', position: 'absolute', bottom: '0px', left: '0px', width: '40px', height: '2px',
  backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none',
  borderTop: {width: '2px', style: 'solid', color: 'rgb(51, 49, 44)'},
  borderRight: {width: '0px'}, borderBottom: {width: '0px'}, borderLeft: {width: '0px'},
};

test('border-only box returns null by default (native paths own it)', () => {
  assert.equal(pseudoBoxDeclarations(borderOnlyBox), null);
});

test('includeBorderOnly emits the border line declarations', () => {
  const d = pseudoBoxDeclarations(borderOnlyBox, {includeBorderOnly: true});
  assert.equal(d['border-top-width'], '2px');
  assert.equal(d['border-top-style'], 'solid');
  assert.equal(d['border-top-color'], 'rgb(51, 49, 44)');
  assert.equal(d.position, 'absolute');
  assert.equal(d.width, '40px');
  assert.equal(d.content, '""');
});

test('painted box still works without the flag and nulls stay null', () => {
  const dot = {...borderOnlyBox, backgroundColor: 'rgb(18, 181, 203)', borderTop: {width: '0px'}};
  const d = pseudoBoxDeclarations(dot);
  assert.equal(d['background-color'], 'rgb(18, 181, 203)');
  assert.equal(pseudoBoxDeclarations(null), null);
  assert.equal(pseudoBoxDeclarations({...borderOnlyBox, display: 'none'}), null);
  assert.equal(pseudoBoxDeclarations({...borderOnlyBox, display: 'none'}, {includeBorderOnly: true}), null);
  // no border at all: includeBorderOnly must not invent declarations
  assert.equal(pseudoBoxDeclarations({...borderOnlyBox, borderTop: {width: '0px'}}, {includeBorderOnly: true}), null);
});
