import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccordionBuilder, dimsFromStyle, plainText, typographyFromStyle} from './accordion.mjs';

// Minimal rgb()/hex parser standing in for the generator's hexOf.
const hexOf = (v) => {
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
  if (m) return '#' + m.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  return /^#[0-9a-fA-F]{3,8}$/.test(v.trim()) ? v.trim() : null;
};

function fixtureDeps(overrides = {}) {
  const tree = {
    8: {tag: 'div', children: [9, 14], parent: null},
    9: {tag: 'div', children: [10], parent: 8},
    10: {tag: 'button', children: [11, 12], parent: 9, html: '<svg><path/></svg><span>Frage</span>'},
    11: {tag: 'svg', html: '<svg></svg>', parent: 10},
    12: {tag: 'span', text: ' Erste Frage ', parent: 10},
    14: {tag: 'div', children: [15], parent: 8},
  };
  const styles = {
    9: {
      'padding-top': '2px', 'padding-right': '2px', 'padding-bottom': '2px', 'padding-left': '2px',
      'border-bottom-width': '1px', 'border-bottom-style': 'solid', 'border-bottom-color': 'rgb(216, 213, 207)',
      'border-top-width': '0px', 'border-left-width': '0px', 'border-right-width': '0px',
      'background-color': 'rgb(255, 255, 255)', 'margin-bottom': '0px',
      'border-top-left-radius': '0px', 'border-top-right-radius': '0px', 'border-bottom-right-radius': '0px', 'border-bottom-left-radius': '0px',
    },
    10: {
      'justify-content': 'space-between', 'font-size': '20px', 'row-gap': '0px',
      'padding-top': '18px', 'padding-right': '0px', 'padding-bottom': '18px', 'padding-left': '0px',
    },
    12: {color: 'rgb(17, 17, 17)'},
  };
  const fallbacks = [];
  const deps = {
    tree,
    actOf: (idx) => styles[idx] || {},
    hoverOf: (idx) => (idx === 12 ? {color: 'rgb(255, 90, 31)'} : null),
    deepestTextIdx: () => 12,
    makeId: (s, k) => `${s}:${k}`,
    typoSettings: () => ({
      typography_typography: 'custom',
      typography_font_family: 'Inter',
      typography_font_size: {unit: 'px', size: 20},
      __acc_color: '#111111',
    }),
    hexOf,
    cleanHtml: (h) => h,
    colorTokenIds: {'#111111': 7},
    onFallback: (m) => fallbacks.push(m),
    ...overrides,
  };
  return {deps, fallbacks};
}

const acc = {
  multiple: true,
  items: [
    {
      title: ' Erste <b>Frage</b>', triggerIdx: 10, itemIdx: 9, panelIdx: 13, open: false,
      glyph: {closed: '+'},
      html: '<p>Erste Antwort.</p>',
      styles: {'padding-bottom': '24px', 'padding-top': '0px', 'padding-right': '0px', 'padding-left': '0px', 'background-color': 'rgb(255, 255, 255)'},
      textStyles: {'font-family': 'Inter, sans-serif', 'font-size': '16px', 'line-height': '24px', color: 'rgb(74, 74, 70)'},
    },
    {
      title: 'Zweite Frage', triggerIdx: 15, itemIdx: 14, panelIdx: 17, open: false,
      html: '', text: 'Zweite Antwort.',
      styles: {},
      textStyles: {color: 'rgb(0, 0, 0)'},
    },
  ],
};

test('accordion widget carries items, typography, colors and borders', () => {
  const {deps, fallbacks} = fixtureDeps();
  const build = createAccordionBuilder(deps);
  const el = build(8, acc, 0);
  assert.equal(el.widgetType, 'nested-accordion');
  assert.deepEqual(el.settings.items.map((i) => i.item_title), ['Erste Frage', 'Zweite Frage']);
  assert.equal(el.settings.default_state, 'all_collapsed');
  assert.equal(el.settings.max_items_expended, 'multiple');
  assert.equal(el.settings.title_typography_font_family, 'Inter');
  assert.equal(el.settings.title_typography_typography, 'custom');
  assert.equal(el.settings.__globals__.normal_title_color, 'globals/colors?id=7');
  assert.equal(el.settings.__globals__.normal_icon_color, 'globals/colors?id=7');
  assert.equal(el.settings.hover_title_color, '#ff5a1f', 'hover from the title node falls back to literal (no token)');
  assert.equal(el.settings.__acc_color, undefined);
  // Plus glyph beats the chevron default; svg before text puts the icon at start.
  assert.deepEqual(el.settings.accordion_item_title_icon, {value: 'fas fa-plus', library: 'fa-solid'});
  assert.deepEqual(el.settings.accordion_item_title_icon_active, {value: 'fas fa-minus', library: 'fa-solid'});
  assert.equal(el.settings.accordion_item_title_icon_position, 'start');
  assert.equal(el.settings.accordion_item_title_position_horizontal, 'stretch');
  assert.deepEqual(el.settings.icon_size, {unit: 'px', size: 20});
  // Padding = wrapper (2px) + trigger (18px vertical).
  assert.deepEqual(el.settings.accordion_padding, {unit: 'px', top: 20, right: 2, bottom: 20, left: 2, isLinked: false});
  // bottomOnly borders: rule moves below the answer when open.
  assert.equal(el.settings.accordion_border_normal_border, 'solid');
  assert.deepEqual(el.settings.accordion_border_normal_width, {unit: 'px', top: 0, right: 0, bottom: 1, left: 0, isLinked: false});
  assert.equal(el.settings.accordion_border_active_border, 'none');
  assert.equal(el.settings.content_border_width.top, 0);
  assert.equal(el.settings.content_border_color, '#d8d5cf');
  // Background from the item box on all states + content.
  assert.equal(el.settings.accordion_background_hover_background, 'classic');
  assert.equal(el.settings.content_background_color, '#ffffff');
  // Glyph mapped (fa-plus above): the svg icon is NOT replaced by a chevron,
  // so no fallback note is recorded for it.
  assert.equal(fallbacks[0], undefined);
});

test('answers become inner containers with text editors', () => {
  const {deps} = fixtureDeps();
  const el = createAccordionBuilder(deps)(8, acc, 0);
  assert.equal(el.elements.length, 2);
  const [first, second] = el.elements;
  assert.equal(first.elType, 'container');
  assert.equal(first.isInner, true);
  assert.equal(first.settings.content_width, 'full');
  assert.deepEqual(first.settings.padding, {unit: 'px', top: 0, right: 0, bottom: 24, left: 0, isLinked: false});
  const text = first.elements[0];
  assert.equal(text.widgetType, 'text-editor');
  assert.equal(text.settings.editor, '<p>Erste Antwort.</p>');
  assert.equal(text.settings.typography_font_family, 'Inter');
  assert.deepEqual(text.settings.typography_line_height, {unit: 'em', size: 1.5});
  assert.equal(text.settings.text_color, '#4a4a46');
  assert.equal(second.elements[0].settings.editor, '<p>Zweite Antwort.</p>', 'text-only panels fall back to escaped paragraph');
});

test('ancestor hover on the trigger drives the title hover color without self-hover', () => {
  const {deps} = fixtureDeps({
    hoverOf: () => null,
    hoverAncestorByTarget: new Map([[10, [{ancestorIdx: 9, diff: {color: 'rgb(255, 0, 0)'}}]]]),
  });
  const el = createAccordionBuilder(deps)(8, acc, 0);
  assert.equal(el.settings.hover_title_color, '#ff0000');
  assert.equal(el.settings.hover_icon_color, '#ff0000');
});

test('items that are not direct children of the root disqualify the accordion (golfclub services cards)', () => {
  // golfclub-issum 11.12.2026: div.services held two glass cards, each with its
  // own small disclosure (trigger+panel deep inside the card). The capture
  // grouped them under the services root; replacing the root with an accordion
  // would have deleted the card headings, lists and the #platzstatus anchor.
  const tree = {
    90: {tag: 'div', children: [91, 122], parent: null},
    91: {tag: 'section', children: [93, 96], parent: 90},
    93: {tag: 'header', children: [94], parent: 91},
    94: {tag: 'h2', text: 'Platzstatus', parent: 93},
    96: {tag: 'div', children: [97, 98], parent: 91},
    97: {tag: 'button', children: [], parent: 96},
    98: {tag: 'div', text: 'Hinweis-Panel', parent: 96},
    122: {tag: 'section', children: [125], parent: 90},
    125: {tag: 'div', children: [126, 127], parent: 122},
    126: {tag: 'button', children: [], parent: 125},
    127: {tag: 'div', text: 'Details-Panel', parent: 125},
  };
  const bad = {
    multiple: true,
    items: [
      {title: 'Hinweis', triggerIdx: 97, itemIdx: 96, panelIdx: 98, open: false, html: '<p>Hinweis-Panel</p>', styles: {}, textStyles: {}},
      {title: 'Details', triggerIdx: 126, itemIdx: 125, panelIdx: 127, open: false, html: '<p>Details-Panel</p>', styles: {}, textStyles: {}},
    ],
  };
  const {deps, fallbacks} = fixtureDeps({tree});
  const build = createAccordionBuilder(deps);
  assert.equal(build(90, bad, 0), null, 'grandchild items must not become an accordion');
  assert.ok(fallbacks.some((f) => f.includes('direct children')), 'fallback explains the rejection: ' + fallbacks.join(' | '));
});

test('below two items there is no accordion', () => {
  const {deps} = fixtureDeps();
  const build = createAccordionBuilder(deps);
  assert.equal(build(8, {multiple: false, items: [acc.items[0]]}, 0), null);
  assert.equal(build(8, {multiple: false, items: [{title: 'x'}, acc.items[1]]}, 0), null, 'items without html/text are dropped before counting');
});

test('helpers: plainText, dimsFromStyle, typographyFromStyle', () => {
  assert.equal(plainText(' a <b>x</b>&nbsp; y  '), 'a x y');
  assert.equal(dimsFromStyle({'padding-top': '0px'}, 'padding'), null);
  assert.equal(dimsFromStyle({'padding-top': '4px', 'padding-left': '2em'}, 'padding').left, 0, 'non-px sides count as 0');
  assert.deepEqual(typographyFromStyle({}), {});
  assert.equal(typographyFromStyle({'font-family': 'inherit'}).typography_typography, undefined);
  assert.equal(typographyFromStyle({'text-transform': 'var(--x,var(--y,none))'}).typography_text_transform, 'none', 'var fallback word survives');
  assert.equal(typographyFromStyle({'text-transform': 'var(--x)'}).typography_text_transform, undefined, 'unresolvable var is omitted, not emitted invalid');
  assert.equal(typographyFromStyle({'font-weight': 'var(--framer-font-weight-preview,var(--framer-blockquote-font-weight,400))'}).typography_font_weight, '400', 'last numeric fallback of the var chain wins');
});
