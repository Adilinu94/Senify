import test from 'node:test';
import assert from 'node:assert/strict';
import {ancestorHoverClassName, ancestorHoverDeclarations, buildResidualCss, isIdentityTransform, residualClassName, residualDeclarations, siblingRelationMismatch} from './residual-css.mjs';

test('identity transforms and none values produce no declarations', () => {
  assert.equal(isIdentityTransform('none'), true);
  assert.equal(isIdentityTransform('matrix(1, 0, 0, 1, 0, 0)'), true);
  assert.equal(isIdentityTransform('matrix(1, 0, 0, 1, -70, -19)'), false);
  assert.deepEqual(residualDeclarations({transform: 'matrix(1,0,0,1,0,0)', filter: 'none', 'backdrop-filter': 'none', 'mix-blend-mode': 'normal'}).declarations, {});
});

test('real transforms, filters and blends survive', () => {
  const {declarations, reasons} = residualDeclarations({
    transform: 'matrix(1, 0, 0, 1, -70, -19)',
    filter: 'blur(4px)',
    'backdrop-filter': 'blur(18px)',
    'mix-blend-mode': 'multiply',
  });
  assert.deepEqual(declarations, {
    transform: 'matrix(1, 0, 0, 1, -70, -19)',
    filter: 'blur(4px)',
    'backdrop-filter': 'blur(18px)',
    'mix-blend-mode': 'multiply',
  });
  assert.deepEqual(reasons, ['transform', 'filter', 'backdrop-filter', 'mix-blend-mode']);
});

test('object-fit crop values are captured, fill-none values are not', () => {
  const fit = residualDeclarations({'object-fit': 'cover'});
  assert.equal(fit.declarations['object-fit'], 'cover');
  assert.deepEqual(fit.reasons, ['object-fit']);
  assert.deepEqual(residualDeclarations({'object-fit': 'fill'}).declarations, {}, 'fill is the initial value on every element');
  assert.deepEqual(residualDeclarations({'object-fit': 'none'}).declarations, {});
  assert.deepEqual(residualDeclarations({}).declarations, {});
});

test('non-default object-position rides along with a crop fit', () => {
  const fit = residualDeclarations({'object-fit': 'cover', 'object-position': '50% 0%'});
  assert.equal(fit.declarations['object-position'], '50% 0%');
  assert.deepEqual(fit.reasons, ['object-fit', 'object-position']);
  assert.deepEqual(residualDeclarations({'object-fit': 'cover', 'object-position': '50% 50%'}).reasons, ['object-fit'], 'default anchor stays implicit');
});

test('descendant entries target the media element inside the widget wrapper', () => {
  const css = buildResidualCss([
    {className: 'h2e-r-1161', declarations: {'object-fit': 'cover', 'object-position': '50% 0%'}, descendant: 'img'},
  ]);
  assert.match(css, /\.h2e-r-1161 img \{/);
  assert.match(css, /object-fit: cover !important;/);
  assert.match(css, /object-position: 50% 0% !important;/);
});

test('pseudo entries append ::before/::after after the descendant target', () => {
  const css = buildResidualCss([
    {className: 'h2e-r-103', declarations: {content: '""', display: 'inline-block', width: '8.48px', 'background-color': 'rgb(255, 155, 144)'}, descendant: '.elementor-text-editor', pseudo: 'before'},
    {className: 'h2e-r-230', declarations: {content: '""', position: 'absolute', 'background-image': 'linear-gradient(0deg, #000, transparent)'}, pseudo: 'after'},
  ]);
  assert.match(css, /\.h2e-r-103 \.elementor-text-editor::before \{/);
  assert.match(css, /\.h2e-r-230::after \{/);
});

test('system font stacks and gradient text are captured', () => {
  const font = residualDeclarations({'font-family': '"Segoe UI", system-ui, sans-serif'});
  assert.equal(font.declarations['font-family'], '"Segoe UI", system-ui, sans-serif');
  const gradient = residualDeclarations({
    'background-image': 'linear-gradient(90deg, #ff0000, #0000ff)',
    'background-clip': 'text',
  });
  assert.equal(gradient.declarations.color, 'transparent');
  assert.equal(gradient.declarations['-webkit-background-clip'], 'text');
  assert.deepEqual(gradient.reasons, ['gradient-text']);
});

test('authored transforms win over the frozen computed matrix', () => {
  const out = residualDeclarations(
    {transform: 'matrix(1, 0, 0, 1, -720, 0)'},
    {authored: {transform: 'translate(-50%)'}, rect: {w: 1440, h: 64}},
  );
  assert.equal(out.declarations.transform, 'translate(-50%)');
});

test('authored transforms are dropped when the computed transform is identity', () => {
  const out = residualDeclarations(
    {transform: 'none'},
    {authored: {transform: 'translate(-50%)'}, rect: {w: 274, h: 88}},
  );
  assert.deepEqual(out.declarations, {});
  assert.deepEqual(out.reasons, []);
});

test('computed translations become percentages of the element box', () => {
  const out = residualDeclarations(
    {transform: 'matrix(1, 0, 0, 1, 0, -37.5)'},
    {rect: {w: 75, h: 75}},
  );
  assert.equal(out.declarations.transform, 'translate(0%, -50%)');
  const x = residualDeclarations({transform: 'matrix(1, 0, 0, 1, -64, 0)'}, {rect: {w: 1274, h: 29.34375}});
  assert.equal(x.declarations.transform, 'translate(-5.0235%, 0)');
});

test('rotations and scales keep their matrix', () => {
  const out = residualDeclarations({transform: 'matrix(0.866, 0.5, -0.5, 0.866, 0, 0)'}, {rect: {w: 100, h: 100}});
  assert.equal(out.declarations.transform, 'matrix(0.866, 0.5, -0.5, 0.866, 0, 0)');
  const noBox = residualDeclarations({transform: 'matrix(1, 0, 0, 1, -64, 0)'});
  assert.equal(noBox.declarations.transform, 'matrix(1, 0, 0, 1, -64, 0)');
});

test('ancestor-hover rules scope the target under the hovered ancestor', () => {
  const css = buildResidualCss([
    {className: residualClassName(5), hoverAncestorClassName: ancestorHoverClassName(3), declarations: ancestorHoverDeclarations({color: 'rgb(255, 90, 31)', opacity: '', 'transition-duration': '0.2s', 'bad key': 'x', width: 5})},
  ]);
  assert.match(css, /\.h2e-a-3:hover \.h2e-r-5 \{/);
  assert.match(css, /color: rgb\(255, 90, 31\);/);
  assert.match(css, /transition-duration: 0\.2s;/);
  assert.doesNotMatch(css, /opacity|width|bad key/);
  const sibling = buildResidualCss([
    {className: 'h2e-r-8', hoverAncestorClassName: 'h2e-a-7', relation: 'sibling', declarations: {opacity: '0.4'}},
  ]);
  assert.match(sibling, /\.h2e-a-7:hover ~ \.h2e-r-8 \{/);
  const combined = buildResidualCss([
    {className: 'h2e-r-6', hoverAncestorClassName: 'h2e-a-3', combined: true, declarations: {color: 'rgb(179, 84, 0)'}},
  ]);
  assert.match(combined, /\.h2e-a-3:hover \.h2e-r-6:hover \{/);
});

test('sibling mismatch needs both parents known and different', () => {
  const parents = new Map([[7, 1], [8, 1], [9, 2]]);
  assert.equal(siblingRelationMismatch({relation: 'sibling', ancestorIndex: 7, treeIndex: 8}, parents), false, 'same parent keeps');
  assert.equal(siblingRelationMismatch({relation: 'sibling', ancestorIndex: 7, treeIndex: 9}, parents), true, 'different parents drop');
  assert.equal(siblingRelationMismatch({relation: 'descendant', ancestorIndex: 7, treeIndex: 9}, parents), false);
  assert.equal(siblingRelationMismatch({relation: 'sibling', ancestorIndex: 7, treeIndex: 42}, parents), false, 'unknown parent keeps');
  assert.equal(siblingRelationMismatch(null, parents), false);
});

test('stylesheet is scoped and only marks colliding properties important', () => {
  const css = buildResidualCss([
    {className: residualClassName(42), declarations: {'transform': 'matrix(1, 0, 0, 1, -70, -19)', 'font-family': 'system-ui'}},
    {className: 'h2e-r-7', declarations: {}},
  ]);
  assert.match(css, /\.h2e-r-42 \{/);
  assert.match(css, /transform: matrix\(1, 0, 0, 1, -70, -19\);/);
  assert.match(css, /font-family: system-ui !important;/);
  assert.doesNotMatch(css, /h2e-r-7/);
  assert.equal(buildResidualCss([]), '');
});

test('responsive residual entries wrap in breakpoint media queries', () => {
  const css = buildResidualCss([
    {className: 'h2e-r-9', declarations: {'background-size': '100% 100%'}},
    {className: 'h2e-r-9', declarations: {'background-size': 'cover'}, media: 'max-width: 1024px'},
    {className: 'h2e-r-9', declarations: {'background-size': '100% 100%'}, media: 'max-width: 767px'},
  ]);
  assert.match(css, /background-size: 100% 100% !important;/);
  assert.match(css, /@media \(max-width: 1024px\) \{\n  \.h2e-r-9 \{\n    background-size: cover !important;/);
  assert.match(css, /@media \(max-width: 767px\)/);
});