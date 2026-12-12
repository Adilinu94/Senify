import test from 'node:test';
import assert from 'node:assert/strict';
import {liftBackgroundLayers, bgPositionKeyword, backgroundSizeForObjectFit, covers} from './lift-background-layers.mjs';

const row = (rect, actual = {}, css = {}) => ({rect, actual, css});
const box = (x, y, w, h) => ({x, y, w, h});

function inv(tree, desktop, mobile) {
  return {tree, samples: {1440: desktop, 390: mobile}};
}

function hero({imageActual = {position: 'absolute', 'object-fit': 'cover', 'object-position': '50% 50%'}, imageRect = box(0, 0, 1200, 600), overlayCss} = {}) {
  const tree = [
    {tag: 'section', parent: null, children: [1, 2, 3], text: 'Title'},
    {tag: 'img', parent: 0, children: [], attrs: {src: 'hero.jpg', alt: 'Hero'}},
    {tag: 'div', parent: 0, children: [], attrs: {class: 'absolute inset-0'}},
    {tag: 'div', parent: 0, children: [], text: 'Title'},
  ];
  const build = (w) => [
    row(box(0, 0, w, 600), {position: 'relative'}),
    row(imageRect, imageActual),
    row(box(0, 0, w, 600), {position: 'absolute'}, overlayCss ?? {'background-image': 'linear-gradient(180deg, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.2) 100%)'}),
    row(box(0, 200, w, 200), {position: 'static'}),
  ];
  return inv(tree, build(1200), build(390));
}

test('covering image and gradient layer become background and overlay', () => {
  const inventory = hero();
  const {report, lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 2);
  assert.equal(report.length, 2);
  assert.equal(inventory.samples[1440][0].css['background-image'], 'url("hero.jpg")');
  assert.equal(inventory.samples[1440][0].css['background-size'], 'cover');
  assert.equal(inventory.tree[0]._bgImageMeta.position, 'center center');
  assert.equal(inventory.tree[0]._bgImageAlt, 'Hero');
  assert.ok(inventory.tree[0]._bgOverlay.gradient.includes('linear-gradient'));
  assert.equal(inventory.tree[1]._absorbed, true);
  assert.equal(inventory.tree[2]._absorbed, true);
  assert.equal(inventory.tree[3]._absorbed, undefined);
});

test('non-covering image is left alone', () => {
  const inventory = hero({imageRect: box(100, 100, 80, 80)});
  const {lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 0);
  assert.equal(inventory.tree[1]._absorbed, undefined);
});

test('layer hidden at a smaller breakpoint stays', () => {
  const inventory = hero({imageActual: {position: 'absolute', 'object-fit': 'cover', display: 'none'}});
  const {lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 0);
});

test('parent with its own background image is not overwritten', () => {
  const inventory = hero();
  inventory.samples[1440][0].css['background-image'] = 'url("own.jpg")';
  const {lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 0);
  assert.equal(inventory.samples[1440][0].css['background-image'], 'url("own.jpg")');
});

test('a faded image over the section color becomes an overlay of that color', () => {
  const tree = [
    {tag: 'section', parent: null, children: [1, 2]},
    {tag: 'img', parent: 0, children: [], attrs: {src: 'faded.jpg', alt: ''}},
    {tag: 'div', parent: 0, children: [], text: 'Title'},
  ];
  const build = (w) => [
    row(box(0, 0, w, 500), {position: 'relative', 'background-color': 'rgb(255, 255, 255)'}),
    row(box(0, 0, w, 500), {position: 'absolute', 'object-fit': 'cover', opacity: '0.5'}),
    row(box(0, 100, w, 200), {position: 'static'}),
  ];
  const inventory = inv(tree, build(1200), build(390));
  const {lifted, overlays} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 1);
  assert.deepEqual(overlays, [{treeIndex: 0, color: 'rgb(255, 255, 255)', opacity: 0.5}]);
  assert.equal(inventory.tree[0]._bgOverlay.color, 'rgb(255, 255, 255)');
});

test('a faded image without a backing color is lifted with a report note', () => {
  const tree = [
    {tag: 'section', parent: null, children: [1, 2]},
    {tag: 'img', parent: 0, children: [], attrs: {src: 'faded.jpg', alt: ''}},
    {tag: 'div', parent: 0, children: [], text: 'Title'},
  ];
  const build = (w) => [
    row(box(0, 0, w, 500), {position: 'relative'}),
    row(box(0, 0, w, 500), {position: 'absolute', 'object-fit': 'cover', opacity: '0.5'}),
    row(box(0, 100, w, 200), {position: 'static'}),
  ];
  const inventory = inv(tree, build(1200), build(390));
  const {report, lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 1);
  assert.ok(report.some((line) => line.includes('opacity 0.5')));
});

test('overlay on a transparent parent becomes its own background', () => {
  const tree = [
    {tag: 'section', parent: null, children: [1, 2]},
    {tag: 'div', parent: 0, children: []},
    {tag: 'div', parent: 0, children: [], text: 'Title'},
  ];
  const build = (w) => [
    row(box(0, 0, w, 400), {position: 'relative'}),
    row(box(0, 0, w, 400), {position: 'absolute'}, {'background-image': 'linear-gradient(90deg, #000000 0%, #ffffff 100%)'}),
    row(box(0, 100, w, 200), {position: 'static'}),
  ];
  const inventory = inv(tree, build(1200), build(390));
  const {lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 1);
  assert.equal(inventory.samples[1440][0].css['background-image'], 'linear-gradient(90deg, #000000 0%, #ffffff 100%)');
  assert.equal(inventory.tree[0]._bgOverlay, undefined);
});

test('overlay with an image lifts onto the painted parent', () => {
  const inventory = hero();
  inventory.samples[1440][0].actual['background-color'] = '#ffffff';
  const {lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 2);
  assert.ok(inventory.tree[0]._bgOverlay.gradient);
});

test('overlay alone on a painted parent is skipped instead of replaced', () => {
  const tree = [
    {tag: 'section', parent: null, children: [1, 2]},
    {tag: 'div', parent: 0, children: []},
    {tag: 'div', parent: 0, children: [], text: 'Title'},
  ];
  const build = (w) => [
    row(box(0, 0, w, 400), {position: 'relative', 'background-color': 'rgb(255, 255, 255)'}),
    row(box(0, 0, w, 400), {position: 'absolute'}, {'background-image': 'linear-gradient(90deg, #000000 0%, #ffffff 100%)'}),
    row(box(0, 100, w, 200), {position: 'static'}),
  ];
  const inventory = inv(tree, build(1200), build(390));
  const {lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 0);
  assert.equal(inventory.tree[1]._absorbed, undefined);
});

test('in-flow covering image is content, not a background layer', () => {
  const inventory = hero({imageActual: {position: 'static', 'object-fit': 'cover'}});
  const {lifted} = liftBackgroundLayers(inventory);
  // The image counts as content, so the gradient after it is no longer "below".
  assert.equal(lifted, 0);
  assert.equal(inventory.tree[1]._absorbed, undefined);
  assert.equal(inventory.tree[0]._bgOverlay, undefined);
});

test('wrapper around a single image lifts like the image itself', () => {
  const tree = [
    {tag: 'section', parent: null, children: [1, 2]},
    {tag: 'div', parent: 0, children: [3]},
    {tag: 'div', parent: 0, children: [], text: 'Title'},
    {tag: 'img', parent: 1, children: [], attrs: {src: 'wrapper.jpg', alt: ''}},
  ];
  const build = (w) => [
    row(box(0, 0, w, 500), {position: 'relative'}),
    row(box(0, 0, w, 500), {position: 'absolute'}),
    row(box(0, 100, w, 300), {position: 'static'}),
    row(box(0, 0, w, 500), {position: 'static', 'object-fit': 'cover'}),
  ];
  const inventory = inv(tree, build(1200), build(390));
  const {lifted} = liftBackgroundLayers(inventory);
  // One lifted layer (the wrapper); its image descendant travels with it.
  assert.equal(lifted, 1);
  assert.equal(inventory.samples[1440][0].css['background-image'], 'url("wrapper.jpg")');
  assert.equal(inventory.tree[1]._absorbed, true);
  assert.equal(inventory.tree[3]._absorbed, true);
});

test('a paint layer after content is not below the content', () => {
  const tree = [
    {tag: 'section', parent: null, children: [1, 2, 3]},
    {tag: 'img', parent: 0, children: [], attrs: {src: 'hero.jpg', alt: ''}},
    {tag: 'div', parent: 0, children: [], text: 'Title'},
    {tag: 'div', parent: 0, children: []},
  ];
  const build = (w) => [
    row(box(0, 0, w, 600), {position: 'relative'}),
    row(box(0, 0, w, 600), {position: 'absolute', 'object-fit': 'cover'}),
    row(box(0, 100, w, 200), {position: 'static'}),
    row(box(0, 0, w, 600), {position: 'absolute'}, {'background-color': 'rgba(0,0,0,0.5)'}),
  ];
  const inventory = inv(tree, build(1200), build(390));
  const {lifted} = liftBackgroundLayers(inventory);
  assert.equal(lifted, 1);
  assert.equal(inventory.tree[3]._absorbed, undefined);
  assert.equal(inventory.tree[0]._bgOverlay, undefined);
});

test('geometry helpers accept the tolerance boundary', () => {
  assert.equal(covers(box(0, 0, 100, 100), box(0, 0, 100, 100)), true);
  assert.equal(covers(box(1, 1, 99, 99), box(0, 0, 100, 100)), true);
  assert.equal(covers(box(5, 0, 100, 100), box(0, 0, 100, 100)), false);
});

test('background positions map to Elementor keywords', () => {
  assert.equal(bgPositionKeyword('50% 0%'), 'top center');
  assert.equal(bgPositionKeyword('center top'), 'top center');
  assert.equal(bgPositionKeyword('0% 50%'), 'center left');
  assert.equal(bgPositionKeyword('right bottom'), 'bottom right');
  assert.equal(bgPositionKeyword('12% 34%'), undefined);
});

test('object-fit fill maps to stretched background-size, crop values stay native', () => {
  assert.equal(backgroundSizeForObjectFit('fill'), '100% 100%');
  assert.equal(backgroundSizeForObjectFit(undefined), '100% 100%');
  assert.equal(backgroundSizeForObjectFit('cover'), 'cover');
  assert.equal(backgroundSizeForObjectFit('contain'), 'contain');
  assert.equal(backgroundSizeForObjectFit('none'), 'auto');
  const inventory = hero({imageActual: {position: 'absolute', 'object-fit': 'fill', 'object-position': '50% 50%'}});
  liftBackgroundLayers(inventory);
  assert.equal(inventory.tree[0]._bgImageMeta.size, '100% 100%');
});
