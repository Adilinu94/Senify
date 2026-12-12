import test from 'node:test';
import assert from 'node:assert/strict';
import {pxVal, flexChildWidthPin, absFillFromChain, shouldHoistWrapper, variantSpanFor, stampedDisplay, gridPlacementProps, flexShrinkProps, parseLinearGradient, parseBackdropFilter, hasMultipleBackgroundLayers, isClosedDetailsSignature, isDescriptionItem, slugFieldId, formFieldCssId, formFieldWidget, selectOptionsProps, formSubmitProps, formLabelProps, cascadeVariantEmission, degenerateImgPin, transformScaleOf, scaledFontSizes, isDegenerateGridCapture, alignItemsValue, objectFitFillIntent, flexOrderRanks} from './v4-props.mjs';

test('pxVal parses px only', () => {
  assert.equal(pxVal('460px'), 460);
  assert.equal(pxVal('-12.5px'), -12.5);
  assert.equal(pxVal('1'), null);
  assert.equal(pxVal('50%'), null);
  assert.equal(pxVal(''), null);
  assert.equal(pxVal(null), null);
  assert.equal(pxVal(undefined), null);
});

const base = {rectW: 460, parentRectW: 1256, parentDisplay: 'flex', parentDirection: 'row', grow: 0, position: 'static', authoredWidth: 'min(100%, 460px)'};

test('flex child without grow gets the measured px pin (golfclub overlay 424)', () => {
  assert.deepEqual(flexChildWidthPin(base), {unit: 'px', value: 460});
});

test('grow children pin their rect width (schema has no flex-grow; basis:auto would take max-content)', () => {
  assert.deepEqual(flexChildWidthPin({...base, grow: 1, basis: '0px', authoredWidth: '1px'}), {unit: 'px', value: 460});
  assert.deepEqual(flexChildWidthPin({...base, grow: 2, basis: '0%'}), {unit: 'px', value: 460});
});

test('grow child with percent width and zero basis still pins px (percent width is inert beside basis:0)', () => {
  assert.deepEqual(flexChildWidthPin({...base, grow: 1, basis: '0px', authoredWidth: '50%'}), {unit: 'px', value: 460});
});

test('grow child with a real basis keeps the authored percent pin', () => {
  assert.deepEqual(flexChildWidthPin({...base, grow: 1, basis: '300px', authoredWidth: '50%'}), {unit: '%', value: 50});
});

test('column parents do not pin (cross-axis stretch owns the width)', () => {
  assert.equal(flexChildWidthPin({...base, parentDirection: 'column'}), null);
});

test('non-flex parents do not pin', () => {
  assert.equal(flexChildWidthPin({...base, parentDisplay: 'block'}), null);
});

test('full-width children need no pin', () => {
  assert.equal(flexChildWidthPin({...base, rectW: 1256}), null);
  assert.equal(flexChildWidthPin({...base, rectW: 1255.5}), null);
});

test('absolute children are handled by the absolute branches', () => {
  assert.equal(flexChildWidthPin({...base, position: 'absolute'}), null);
  assert.equal(flexChildWidthPin({...base, position: 'fixed'}), null);
});

test('relative children still pin', () => {
  assert.deepEqual(flexChildWidthPin({...base, position: 'relative'}), {unit: 'px', value: 460});
});

test('simple authored percent width wins over the px pin', () => {
  assert.deepEqual(flexChildWidthPin({...base, authoredWidth: '62.5%'}), {unit: '%', value: 62.5});
});

test('zero or missing rect never pins', () => {
  assert.equal(flexChildWidthPin({...base, rectW: 0}), null);
  assert.equal(flexChildWidthPin({...base, rectW: null}), null);
});

test('row-reverse parents pin like row', () => {
  assert.deepEqual(flexChildWidthPin({...base, parentDirection: 'row-reverse'}), {unit: 'px', value: 460});
});

const imgRect = {w: 1256, h: 449.81};

test('absolute ancestor with matching rect donates insets (figure.photo)', () => {
  const chain = [{rectW: 1256, rectH: 449.81, position: 'absolute', cssTop: '0px', cssLeft: '0px'}];
  assert.deepEqual(absFillFromChain(chain, imgRect), {top: 0, left: 0});
});

test('relative ancestors are climbed past while rects match', () => {
  const chain = [
    {rectW: 1256, rectH: 450, position: 'relative', cssTop: '10px', cssLeft: '10px'},
    {rectW: 1256, rectH: 449.81, position: 'fixed', cssTop: '5px', cssLeft: '7px'},
  ];
  assert.deepEqual(absFillFromChain(chain, imgRect), {top: 5, left: 7});
});

test('rect mismatch stops the climb', () => {
  const chain = [
    {rectW: 800, rectH: 449.81, position: 'absolute', cssTop: '0px', cssLeft: '0px'},
  ];
  assert.equal(absFillFromChain(chain, imgRect), null);
});

test('no absolute ancestor means no donation', () => {
  const chain = [{rectW: 1256, rectH: 449.81, position: 'static', cssTop: '0px', cssLeft: '0px'}];
  assert.equal(absFillFromChain(chain, imgRect), null);
});

test('non-px authored insets fall back to 0', () => {
  const chain = [{rectW: 1256, rectH: 449.81, position: 'absolute', cssTop: '50%', cssLeft: 'calc(1px)'}];
  assert.deepEqual(absFillFromChain(chain, imgRect), {top: 0, left: 0});
});

test('contents everywhere hoists (layout-transparent wrapper)', () => {
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'contents', tablet: 'contents', mobile: 'contents'}, tag: 'div'}), true);
});

test('framer ssr-variant wrapper (contents + none per group) never hoists', () => {
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'contents', tablet: 'contents', mobile: 'none'}, tag: 'div'}), false);
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'none', tablet: 'none', mobile: 'contents'}, tag: 'div'}), false);
});

test('single-child wrap hoists only without a none group', () => {
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'block', tablet: 'block', mobile: 'block'}, isSingleChildWrap: true, tag: 'figure'}), true);
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'block', tablet: 'none', mobile: 'block'}, isSingleChildWrap: true, tag: 'figure'}), false);
});

test('plain block wrapper without single-child does not hoist', () => {
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'block', tablet: 'block', mobile: 'block'}, tag: 'div'}), false);
});

test('headings never hoist even when contents', () => {
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'contents', tablet: 'contents', mobile: 'contents'}, tag: 'h2'}), false);
});

test('missing group samples (empty display) do not block a contents hoist', () => {
  assert.equal(shouldHoistWrapper({displayByGroup: {desktop: 'contents', tablet: '', mobile: ''}, tag: 'div'}), true);
});

test('variant span: ssr wrapper contents/none restricts to its own groups', () => {
  const s = variantSpanFor({desktop: 'contents', tablet: 'none', mobile: 'none'});
  assert.deepEqual([...s].sort(), ['desktop']);
  const s2 = variantSpanFor({desktop: 'none', tablet: 'contents', mobile: 'contents'});
  assert.deepEqual([...s2].sort(), ['mobile', 'tablet']);
});

test('variant span: unrestricted nodes return null', () => {
  assert.equal(variantSpanFor({desktop: 'block', tablet: 'block', mobile: 'block'}), null);
  assert.equal(variantSpanFor({desktop: 'contents', tablet: 'contents', mobile: 'contents'}), null);
  assert.equal(variantSpanFor({}), null);
});

test('stamped display: outside the span always none', () => {
  const allowed = new Set(['desktop']);
  assert.equal(stampedDisplay({group: 'tablet', allowed, computedDisplay: 'block'}), 'none');
  assert.equal(stampedDisplay({group: 'mobile', allowed, computedDisplay: 'flex'}), 'none');
});

test('stamped display: inside the span keeps computed display', () => {
  const allowed = new Set(['desktop']);
  assert.equal(stampedDisplay({group: 'desktop', allowed, computedDisplay: 'block'}), 'block');
  // contents is not in the atomic style-schema enum (server invalid_value,
  // chocolate Runde 37) - the stamp maps it to block; foreign groups none.
  assert.equal(stampedDisplay({group: 'desktop', allowed, computedDisplay: 'contents'}), 'block');
  assert.equal(stampedDisplay({group: 'desktop', allowed, computedDisplay: 'list-item'}), 'block');
});

test('stamped display: own none inside the span still hides (nested ssr)', () => {
  const allowed = new Set(['desktop', 'tablet']);
  assert.equal(stampedDisplay({group: 'tablet', allowed, computedDisplay: 'none'}), 'none');
});

test('stamped display: no span falls back to computed display, else null', () => {
  assert.equal(stampedDisplay({group: 'tablet', allowed: null, computedDisplay: 'flex'}), 'flex');
  assert.equal(stampedDisplay({group: 'tablet', allowed: null, computedDisplay: ''}), null);
  assert.equal(stampedDisplay({group: 'tablet', allowed: null, computedDisplay: 'none'}), 'none');
});

test('empty chain or missing img rect never donates', () => {
  assert.equal(absFillFromChain([], imgRect), null);
  assert.equal(absFillFromChain(null, imgRect), null);
  assert.equal(absFillFromChain([{rectW: 1, rectH: 1, position: 'absolute'}], null), null);
});

test('grid placement emits span props for spanning items (more-nutrition testimonial grid)', () => {
  assert.deepEqual(
    gridPlacementProps({'grid-column': 'span 12 / span 12', 'grid-row': 'span 1 / span 1'}),
    {'grid-column': {$$type: 'span', value: 'span 12 / span 12'}, 'grid-row': {$$type: 'span', value: 'span 1 / span 1'}},
  );
  assert.deepEqual(
    gridPlacementProps({'grid-column': '1 / 13'}),
    {'grid-column': {$$type: 'span', value: '1 / 13'}},
  );
});

test('grid placement skips auto/none/missing (auto-placement stays)', () => {
  assert.deepEqual(gridPlacementProps({'grid-column': 'auto', 'grid-row': 'none'}), {});
  assert.deepEqual(gridPlacementProps({}), {});
  assert.deepEqual(gridPlacementProps(null), {});
});

test('flex-shrink:0 items emit the atomic flex prop (slider slides do not shrink)', () => {
  assert.deepEqual(
    flexShrinkProps({'flex-shrink': '0', 'flex-grow': '0', 'flex-basis': 'auto'}),
    {flex: {$$type: 'flex', value: {flexGrow: 0, flexShrink: 0, flexBasis: {$$type: 'size', value: {unit: 'auto', size: 0}}}}},
  );
  assert.deepEqual(
    flexShrinkProps({'flex-shrink': '0', 'flex-grow': '0', 'flex-basis': '460.8px'}),
    {flex: {$$type: 'flex', value: {flexGrow: 0, flexShrink: 0, flexBasis: {$$type: 'size', value: {unit: 'px', size: 460.8}}}}},
  );
});

test('flexShrinkProps stays silent for default shrink (Framer grow idiom untouched)', () => {
  assert.deepEqual(flexShrinkProps({'flex-shrink': '1', 'flex-grow': '1', 'flex-basis': '0px'}), {});
  assert.deepEqual(flexShrinkProps({}), {});
  assert.deepEqual(flexShrinkProps(null), {});
});

test('zero basis suppresses the flex prop entirely (width pin owns sizing, servora #258)', () => {
  // grow:1 + basis:0px + width:776px: emitting basis:0px collapsed the
  // box to 0 (basis beats the rect width pin) and hid its heading.
  assert.deepEqual(flexShrinkProps({'flex-shrink': '0', 'flex-grow': '1', 'flex-basis': '0px'}), {});
  assert.deepEqual(flexShrinkProps({'flex-shrink': '0', 'flex-grow': '0', 'flex-basis': '0%'}), {});
});

test('parseLinearGradient parses computed glass gradients (runde 40)', () => {
  assert.deepEqual(
    parseLinearGradient('linear-gradient(145deg, rgba(36, 69, 51, 0.84), rgba(10, 37, 29, 0.79) 66%)'),
    {angle: 145, stops: [{color: 'rgba(36, 69, 51, 0.84)', offset: 0}, {color: 'rgba(10, 37, 29, 0.79)', offset: 66}]},
  );
  assert.equal(parseLinearGradient('none'), null);
  assert.equal(parseLinearGradient('radial-gradient(circle, #fff, #000)'), null);
  assert.equal(parseLinearGradient('url(x.png)'), null);
  assert.equal(parseLinearGradient(''), null);
});

test('parseLinearGradient angle keywords, defaults and offset interpolation', () => {
  assert.deepEqual(
    parseLinearGradient('linear-gradient(to right, #fff, #000)'),
    {angle: 90, stops: [{color: '#fff', offset: 0}, {color: '#000', offset: 100}]},
  );
  assert.deepEqual(
    parseLinearGradient('linear-gradient(#ffffff, #888888, #000000)'),
    {angle: 180, stops: [{color: '#ffffff', offset: 0}, {color: '#888888', offset: 50}, {color: '#000000', offset: 100}]},
  );
  assert.equal(parseLinearGradient('linear-gradient(to top right, #fff 10%, #000 90%)').angle, 45);
});

test('hasMultipleBackgroundLayers detects top-level layer commas (r72)', () => {
  assert.equal(hasMultipleBackgroundLayers('linear-gradient(#fff, #000), url(x.png)'), true);
  assert.equal(hasMultipleBackgroundLayers('linear-gradient(#fff, #000)'), false);
  assert.equal(hasMultipleBackgroundLayers('radial-gradient(circle, #fff, #000), linear-gradient(#fff, #000)'), true);
  assert.equal(hasMultipleBackgroundLayers('url("a,b.png")'), false); // comma inside parens/quotes depth
  assert.equal(hasMultipleBackgroundLayers('none'), false);
  assert.equal(hasMultipleBackgroundLayers(''), false);
});

test('isClosedDetailsSignature: V3 guards (open attr, summary, >=1 measured)', () => {
  const closed = {detailsH: 30, summaryH: 30};
  assert.equal(isClosedDetailsSignature({hasSummary: true, measurements: [closed]}), true);
  assert.equal(isClosedDetailsSignature({hasSummary: true, measurements: [closed, {detailsH: 32, summaryH: 30}]}), true); // <= +2
  assert.equal(isClosedDetailsSignature({hasSummary: true, hasOpenAttr: true, measurements: [closed]}), false);
  assert.equal(isClosedDetailsSignature({hasSummary: false, measurements: [closed]}), false);
  assert.equal(isClosedDetailsSignature({hasSummary: true, measurements: []}), false); // vacuum guard
  assert.equal(isClosedDetailsSignature({hasSummary: true, measurements: [closed, {detailsH: 90, summaryH: 30}]}), false); // open panel somewhere
  assert.equal(isClosedDetailsSignature({}), false);
});

test('isDescriptionItem classifies dt/dd only (r72)', () => {
  assert.equal(isDescriptionItem('dt'), true);
  assert.equal(isDescriptionItem('dd'), true);
  assert.equal(isDescriptionItem('div'), false);
  assert.equal(isDescriptionItem('p'), false);
  assert.equal(isDescriptionItem(undefined), false);
});

test('parseBackdropFilter parses blur + intensity funcs (runde 40)', () => {
  assert.deepEqual(parseBackdropFilter('blur(15px) saturate(1.35)'), [{func: 'blur', size: 15, unit: 'px'}, {func: 'saturate', size: 1.35}]);
  assert.deepEqual(parseBackdropFilter('blur(11px)'), [{func: 'blur', size: 11, unit: 'px'}]);
  assert.deepEqual(parseBackdropFilter('saturate(135%)'), [{func: 'saturate', size: 1.35}]);
  assert.equal(parseBackdropFilter('none'), null);
  assert.equal(parseBackdropFilter(''), null);
});

// ---- V4 native forms (Runde 41, 12.12.2026, hcm.local probe #4779) ----------

test('slugFieldId turns form names into _cssid-safe ids', () => {
  assert.equal(slugFieldId('First Name'), 'first-name');
  assert.equal(slugFieldId('  E-Mail Address! '), 'e-mail-address');
  assert.equal(slugFieldId('Preferred Date'), 'preferred-date');
  assert.equal(slugFieldId('Service Needed'), 'service-needed');
  assert.equal(slugFieldId('', 'field-2'), 'field-2');
  assert.equal(slugFieldId(null), '');
});

test('formFieldCssId priority: valid id > name slug > id slug > label slug > field-N', () => {
  assert.equal(formFieldCssId({id: 'emailAddress', name: 'Email'}, 0), 'emailAddress');
  assert.equal(formFieldCssId({name: 'First Name'}, 0), 'first-name');
  assert.equal(formFieldCssId({id: 'foo bar', name: 'My Field'}, 0), 'my-field');
  assert.equal(formFieldCssId({labelText: 'Your Location'}, 5), 'your-location');
  assert.equal(formFieldCssId({}, 1), 'field-2');
  assert.equal(formFieldCssId({}, 0), 'field-1');
});

test('formFieldWidget maps text-like inputs to e-form-input', () => {
  assert.deepEqual(formFieldWidget('input', {type: 'email', placeholder: 'you@example.com', required: true}, 'email'), {
    widgetType: 'e-form-input',
    settings: {
      type: {$$type: 'string', value: 'email'},
      placeholder: {$$type: 'string', value: 'you@example.com'},
      required: {$$type: 'boolean', value: true},
      _cssid: {$$type: 'string', value: 'email'},
    },
  });
  const bare = formFieldWidget('input', {type: 'text'}, 'f');
  assert.equal('placeholder' in bare.settings, false);
  assert.equal('required' in bare.settings, false);
  const withValue = formFieldWidget('input', {type: 'text', value: 'Jane'}, 'f');
  assert.deepEqual(withValue.settings.value, {$$type: 'string', value: 'Jane'});
  assert.deepEqual(withValue.settings['has-default-value'], {$$type: 'boolean', value: true});
});

test('formFieldWidget maps date/time/checkbox/radio/hidden/file to their atomic widgets', () => {
  assert.equal(formFieldWidget('input', {type: 'date'}, 'd').widgetType, 'e-form-date-picker');
  assert.equal(formFieldWidget('input', {type: 'time'}, 't').widgetType, 'e-form-time-picker');
  assert.deepEqual(formFieldWidget('input', {type: 'checkbox', name: 'Agree To Terms', value: 'yes', checked: true}, 'agree-to-terms'), {
    widgetType: 'e-form-checkbox',
    settings: {
      name: {$$type: 'string', value: 'agree-to-terms'},
      value: {$$type: 'string', value: 'yes'},
      checked: {$$type: 'boolean', value: true},
      _cssid: {$$type: 'string', value: 'agree-to-terms'},
    },
  });
  assert.equal(formFieldWidget('input', {type: 'radio', name: 'r', value: 'a'}, 'r').widgetType, 'e-form-radio-button');
  assert.deepEqual(formFieldWidget('input', {type: 'hidden', name: 'ref', value: 'x9'}, 'ref'), {
    widgetType: 'e-form-hidden',
    settings: {label: {$$type: 'string', value: 'ref'}, value: {$$type: 'string', value: 'x9'}, _cssid: {$$type: 'string', value: 'ref'}},
  });
  const file = formFieldWidget('input', {type: 'file', accept: '.png,.jpg', required: true}, 'photo');
  assert.equal(file.widgetType, 'e-form-file-upload');
  assert.deepEqual(file.settings['file-types'], {$$type: 'string', value: 'png, jpg'});
});

test('formFieldWidget maps textarea/select and falls back unknown input types to text', () => {
  assert.deepEqual(formFieldWidget('textarea', {placeholder: 'Tell us', rows: 5, required: true}, 'project-details'), {
    widgetType: 'e-form-textarea',
    settings: {
      placeholder: {$$type: 'string', value: 'Tell us'},
      rows: {$$type: 'number', value: 5},
      required: {$$type: 'boolean', value: true},
      _cssid: {$$type: 'string', value: 'project-details'},
    },
  });
  const sel = formFieldWidget('select', {required: true}, 'service-needed');
  assert.equal(sel.widgetType, 'e-form-select');
  assert.deepEqual(sel.settings.name, {$$type: 'string', value: 'service-needed'});
  assert.equal(formFieldWidget('input', {type: 'color'}, 'c').settings.type.value, 'text');
});

test('selectOptionsProps builds the options $$type shape (key-value pairs)', () => {
  assert.deepEqual(selectOptionsProps([
    {label: 'General Handyman', value: 'general-handyman'},
    {label: 'Plumbing', value: 'Plumbing'},
  ]), {
    $$type: 'options',
    value: [
      {$$type: 'key-value', value: {key: {$$type: 'string', value: 'General Handyman'}, value: {$$type: 'string', value: 'general-handyman'}}},
      {$$type: 'key-value', value: {key: {$$type: 'string', value: 'Plumbing'}, value: {$$type: 'string', value: 'Plumbing'}}},
    ],
  });
});

test('formSubmitProps / formLabelProps settings shapes', () => {
  assert.deepEqual(formSubmitProps('Get Free Quote'), {text: {$$type: 'escaped-html', value: 'Get Free Quote'}});
  assert.deepEqual(formLabelProps('Email Address', 'email'), {
    text: {$$type: 'escaped-html', value: 'Email Address'},
    'input-id': {$$type: 'string', value: 'email'},
  });
});

// ---- Cascade-safe variant emission (Runde 41, overtake footer leak) --------
// Atomic variants cascade desktop -> tablet -> mobile: a missing variant
// inherits the nearest wider one. Deduping a group variant against the
// DESKTOP BASE is therefore wrong when an intermediate variant differs:
// the tablet footer copy (span={tablet}) has base=none (desktop stamp),
// tablet=block, mobile=none - mobile props equal the base, so the old
// dedupe dropped the mobile variant and the tablet `block` leaked into
// mobile viewports (duplicate footer, +1854px at 390px, live-probed).

test('cascadeVariantEmission restamps a foreign group equal to base when the intermediate variant differs', () => {
  const none = {display: {$$type: 'string', value: 'none'}};
  const block = {display: {$$type: 'string', value: 'block'}};
  assert.deepEqual(
    cascadeVariantEmission(none, [{group: 'tablet', props: block}, {group: 'mobile', props: none}]),
    [{group: 'tablet', props: block}, {group: 'mobile', props: none}],
  );
});

test('cascadeVariantEmission dedupes against the effective (cascaded) props', () => {
  const base = {display: {$$type: 'string', value: 'block'}, gap: {$$type: 'size', value: {size: 10, unit: 'px'}}};
  const same = {...base};
  const flex = {display: {$$type: 'string', value: 'flex'}};
  // tablet == base -> skipped; mobile differs -> emitted
  assert.deepEqual(
    cascadeVariantEmission(base, [{group: 'tablet', props: same}, {group: 'mobile', props: flex}]),
    [{group: 'mobile', props: flex}],
  );
  // mobile == tablet -> skipped (tablet cascades), tablet emitted
  assert.deepEqual(
    cascadeVariantEmission(base, [{group: 'tablet', props: flex}, {group: 'mobile', props: flex}]),
    [{group: 'tablet', props: flex}],
  );
  // empty props never emit and do not reset the effective props
  assert.deepEqual(
    cascadeVariantEmission(base, [{group: 'tablet', props: {}}, {group: 'mobile', props: same}]),
    [],
  );
});

// ---- Degenerate img rect + sequence scale (Runde 42, MN offenders) ---------

test('degenerateImgPin pins one-axis-collapsed imgs to the parent box', () => {
  assert.deepEqual(degenerateImgPin({rectW: 0, rectH: 89, parentRectW: 89, parentRectH: 89}), {width: 89, height: 89});
  assert.deepEqual(degenerateImgPin({rectW: 174, rectH: 0, parentRectW: 174, parentRectH: 21}), {width: 174, height: 21});
  assert.equal(degenerateImgPin({rectW: 300, rectH: 200, parentRectW: 300, parentRectH: 200}), null);
  assert.equal(degenerateImgPin({rectW: 0, rectH: 0, parentRectW: 89, parentRectH: 89}), null);
  assert.equal(degenerateImgPin({rectW: 0, rectH: 89, parentRectW: 0, parentRectH: 89}), null);
  assert.equal(degenerateImgPin({rectW: 0, rectH: 89}), null);
});

test('transformScaleOf reads uniform matrix scales only', () => {
  assert.equal(transformScaleOf('matrix(0.7, 0, 0, 0.7, 0, 1000)'), 0.7);
  assert.equal(transformScaleOf('matrix(1.2, 0, 0, 1.2, 0, 0)'), 1.2);
  assert.equal(transformScaleOf('matrix(1, 0, 0, 1, -22.2, 775.891)'), null);
  assert.equal(transformScaleOf('matrix(0.99, -0.12, 0.12, 0.99, 5, 5)'), null);
  assert.equal(transformScaleOf('matrix(0.5, 0, 0, 0.55, 0, 0)'), null);
  assert.equal(transformScaleOf('matrix(0.2, 0, 0, 0.2, 0, 0)'), null);
  assert.equal(transformScaleOf('none'), null);
  assert.equal(transformScaleOf(''), null);
  assert.equal(transformScaleOf(null), null);
});

test('scaledFontSizes scales px font metrics by the sequence scale', () => {
  assert.deepEqual(scaledFontSizes({fontSize: 140, lineHeight: 106.4, letterSpacing: -0.5}, 0.7), {fontSize: 98, lineHeight: 74.48, letterSpacing: -0.35});
  assert.equal(scaledFontSizes({fontSize: 140}, null), null);
  assert.deepEqual(scaledFontSizes({fontSize: 100}, 2), {fontSize: 200});
});

// ---- Degenerate grid capture (Runde 42, chocolate checklist #1555) ----------
// Framer ssr mobile copies measure grid items 2..n at 1px height when the
// capture runs at scroll 0 (no intersection hydration; a scroll sweep was
// reverted in r72 for margin corruption). The container then reads
// flex-column while its authored repeat() template and the crushed kids
// (real content height inside a 1px box) betray the intended grid.

test('isDegenerateGridCapture recognizes the chocolate checklist signature', () => {
  const kids = [{h: 306, subtreeMaxH: 306}, ...Array(5).fill({h: 1, subtreeMaxH: 78})];
  assert.equal(isDegenerateGridCapture({templateCols: 'repeat(3, minmax(50px, 1fr))', display: 'flex', kids}), true);
});

test('isDegenerateGridCapture stays silent for real flex columns and dividers', () => {
  const crushed = [{h: 306, subtreeMaxH: 306}, ...Array(5).fill({h: 1, subtreeMaxH: 78})];
  assert.equal(isDegenerateGridCapture({templateCols: 'repeat(3, minmax(50px, 1fr))', display: 'grid', kids: crushed}), false);
  assert.equal(isDegenerateGridCapture({templateCols: 'none', display: 'flex', kids: crushed}), false);
  assert.equal(isDegenerateGridCapture({templateCols: 'repeat(1, 1fr)', display: 'flex', kids: crushed}), false);
  assert.equal(isDegenerateGridCapture({templateCols: '448px 448px 448px', display: 'flex', kids: crushed}), false);
  const dividers = [{h: 24, subtreeMaxH: 24}, {h: 1, subtreeMaxH: 1}, {h: 40, subtreeMaxH: 40}, {h: 1, subtreeMaxH: 1}, {h: 24, subtreeMaxH: 24}];
  assert.equal(isDegenerateGridCapture({templateCols: 'repeat(3, minmax(50px, 1fr))', display: 'flex', kids: dividers}), false);
  assert.equal(isDegenerateGridCapture({templateCols: 'repeat(3, minmax(50px, 1fr))', display: 'flex', kids: crushed.slice(0, 2)}), false);
});

// ---- Align-items aliases + object-fit fill intent (Runde 43, MN quiz) -------

test('alignItemsValue maps flow/self aliases and keeps the historical map', () => {
  assert.equal(alignItemsValue('flow-start'), 'start');
  assert.equal(alignItemsValue('flow-end'), 'end');
  assert.equal(alignItemsValue('self-start'), 'start');
  assert.equal(alignItemsValue('self-end'), 'end');
  assert.equal(alignItemsValue('flex-start'), 'start');
  assert.equal(alignItemsValue('flex-end'), 'end');
  assert.equal(alignItemsValue('center'), 'center');
  assert.equal(alignItemsValue('stretch'), 'stretch');
  assert.equal(alignItemsValue('baseline'), 'end');
  assert.equal(alignItemsValue('normal'), null);
  assert.equal(alignItemsValue(''), null);
  assert.equal(alignItemsValue(null), null);
});

test('objectFitFillIntent treats fill/none as no fill intent', () => {
  assert.equal(objectFitFillIntent('cover'), true);
  assert.equal(objectFitFillIntent('contain'), true);
  assert.equal(objectFitFillIntent('scale-down'), true);
  assert.equal(objectFitFillIntent('fill'), false);
  assert.equal(objectFitFillIntent('none'), false);
  assert.equal(objectFitFillIntent(''), false);
  assert.equal(objectFitFillIntent(undefined), false);
});

// ---- Flex order inference (Runde 43, chocolate checklist kid2) --------------
// Capture does not track computed `order`; when rects contradict DOM order
// in a flex container, the visual ranks ARE the order values to emit.

test('flexOrderRanks inverts DOM order from rect positions (column)', () => {
  // chocolate kid2: mock panel first in DOM (y=677), text second (y=0)
  assert.deepEqual(flexOrderRanks([{y: 677}, {y: 0}], 'y', false), [1, 0]);
  assert.deepEqual(flexOrderRanks([{y: 0}, {y: 100}, {y: 50}], 'y', false), [0, 2, 1]);
});

test('flexOrderRanks returns null when visual order already matches DOM order', () => {
  assert.equal(flexOrderRanks([{y: 0}, {y: 100}, {y: 200}], 'y', false), null);
  assert.equal(flexOrderRanks([{y: 5}, {y: 5}], 'y', false), null);
  assert.equal(flexOrderRanks([{y: 0}], 'y', false), null);
  assert.equal(flexOrderRanks([], 'y', false), null);
  assert.equal(flexOrderRanks(null, 'y', false), null);
});

test('flexOrderRanks handles row-reverse axis', () => {
  // row-reverse default: DOM [a,b] renders b-left/a-right from x alone -
  // descending sort is the identity, nothing to emit.
  assert.equal(flexOrderRanks([{x: 300}, {x: 10}], 'x', true), null);
  // order-overridden reverse: a rendered LEFT of b despite DOM order -
  // descending ranks [1,0] reproduce it via explicit order values.
  assert.deepEqual(flexOrderRanks([{x: 10}, {x: 300}], 'x', true), [1, 0]);
  // plain row: same rects left-to-right match DOM, no emission.
  assert.equal(flexOrderRanks([{x: 10}, {x: 300}], 'x', false), null);
  assert.deepEqual(flexOrderRanks([{x: 300}, {x: 10}], 'x', false), [1, 0]);
});
