/**
 * Accordion / FAQ emission: one captured accordion group becomes Elementor's
 * native `nested-accordion` widget.
 *
 * Ported from Ai2Kit (recognize/patterns.ts + emit/accordion.ts), adapted to
 * this pipeline's inventory shape (capture-v3-reference.mjs `accordions`).
 * The builder is a factory with injected generator helpers so the emission
 * logic is unit-testable without the whole build-v3-tree runtime.
 *
 * Stock Elementor defaults (1px #d5d8dc borders, 20px titles, 10px padding,
 * icon on the left) are always overridden with the source's values; when the
 * source has no item border the borders are explicitly switched off.
 */

// Same tiny length parser the generator uses (px only, by design: accordion
// paddings/borders come from computed styles in px).
const pxVal = (v) => {
  const m = typeof v === 'string' && v.trim().match(/^(-?[\d.]+)px$/);
  return m ? parseFloat(m[1]) : null;
};

export const plainText = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
export const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Dimensions object from a computed style map's padding/margin longhands, or null when all zero. */
export function dimsFromStyle(style, prefix) {
  const vals = ['top', 'right', 'bottom', 'left'].map((sd) => pxVal(style?.[`${prefix}-${sd}`]) ?? 0);
  if (!vals.some((v) => v > 0)) return null;
  return {unit: 'px', top: vals[0], right: vals[1], bottom: vals[2], left: vals[3], isLinked: vals.every((v) => v === vals[0])};
}

/** Typography settings for an answer text from its captured computed styles. */
export function typographyFromStyle(style) {
  const out = {};
  const fam = String(style?.['font-family'] || '').split(',')[0].replace(/['"]/g, '').trim();
  const size = pxVal(style?.['font-size']);
  if (fam && fam !== 'inherit') out.typography_font_family = fam;
  if (size) out.typography_font_size = {unit: 'px', size: Math.round(size * 100) / 100};
  // var() chains (Framer tokens) must resolve to their last numeric
  // fallback - the raw var string is not a valid font-weight enum value.
  let wt = String(style?.['font-weight'] || '').trim();
  if (/var\(/.test(wt)) {
    const nums = [...wt.matchAll(/\b([1-9]00)\b/g)].map((m) => m[1]);
    wt = nums.length ? nums[nums.length - 1] : '';
  }
  if (wt && wt !== 'inherit') out.typography_font_weight = wt;
  const lh = pxVal(style?.['line-height']);
  if (lh && size) out.typography_line_height = {unit: 'em', size: Math.round((lh / size) * 1000) / 1000};
  // Live schema enum is none/uppercase/lowercase/capitalize only: an
  // unresolved var() chain aborts the whole set-content write - keep its
  // last fallback word when valid, else omit the key.
  const TT_ALLOWED = ['none', 'uppercase', 'lowercase', 'capitalize'];
  let tt = style?.['text-transform'];
  if (tt && tt !== 'inherit') {
    if (!TT_ALLOWED.includes(tt)) {
      const fb = (String(tt).match(/([a-z]+)\s*\)*\s*$/) || [])[1];
      tt = fb && TT_ALLOWED.includes(fb) ? fb : '';
    }
    if (tt) out.typography_text_transform = tt;
  }
  const ls = pxVal(style?.['letter-spacing']);
  if (ls) out.typography_letter_spacing = {unit: 'px', size: Math.round(ls * 100) / 100};
  if (Object.keys(out).length) out.typography_typography = 'custom';
  return out;
}

/** Glyph char -> [closed, open] Font Awesome classes. */
export const ACCORDION_GLYPH = {
  '+': ['fas fa-plus', 'fas fa-minus'], '＋': ['fas fa-plus', 'fas fa-minus'],
  '−': ['fas fa-minus', 'fas fa-plus'], '-': ['fas fa-minus', 'fas fa-plus'], '–': ['fas fa-minus', 'fas fa-minus'], '—': ['fas fa-minus', 'fas fa-minus'],
  '×': ['fas fa-times', 'fas fa-times'], '✕': ['fas fa-times', 'fas fa-times'], x: ['fas fa-times', 'fas fa-times'],
  '▾': ['fas fa-caret-down', 'fas fa-caret-up'], '▼': ['fas fa-caret-down', 'fas fa-caret-up'],
  '⌄': ['fas fa-chevron-down', 'fas fa-chevron-up'], v: ['fas fa-chevron-down', 'fas fa-chevron-up'],
  '▴': ['fas fa-caret-up', 'fas fa-caret-down'], '▲': ['fas fa-caret-up', 'fas fa-caret-down'],
};

const BORDER_STYLES = ['solid', 'double', 'dotted', 'dashed', 'groove'];

/**
 * @param {{
 *   tree: Array<{children?: number[], parent?: number, html?: string, text?: string, tag?: string}>,
 *   actOf: (idx: number, group: string) => Record<string,string>,
 *   hoverOf: (idx: number) => Record<string,string>|null,
 *   hoverAncestorByTarget?: Map<number, Array<{ancestorIdx: number, diff: Record<string,string>}>>,
 *   deepestTextIdx: (idx: number) => number,
 *   makeId: (sectionIdx: *, key: *) => string,
 *   typoSettings: (idx: number, opts?: object) => Record<string,*>,
 *   hexOf: (v: *) => string|null,
 *   cleanHtml: (html: string) => string,
 *   colorTokenIds?: Record<string, number>,
 *   onFallback?: (message: string) => void,
 *   pseudoBorderOf?: (idx: number, group: string) => ({widths: Record<string, number>, style?: string, color?: string}|null),
 * }} deps
 * @returns {(rootIdx: number, acc: object, sectionIdx: *) => object|null}
 */
export function createAccordionBuilder(deps) {
  const {tree, actOf, hoverOf, deepestTextIdx, makeId, typoSettings, hexOf, cleanHtml} = deps;
  const colorTokenIds = deps.colorTokenIds || {};
  const onFallback = deps.onFallback || (() => {});
  const pseudoBorderOf = deps.pseudoBorderOf || (() => null);

  function bindColor(settings, key, color) {
    const cid = colorTokenIds[color];
    if (cid) settings.__globals__ = {...(settings.__globals__ || {}), [key]: `globals/colors?id=${cid}`};
    else settings[key] = color;
  }

  return function accordionElement(rootIdx, acc, sectionIdx) {
    const items = (acc.items || []).filter((it) => it && (it.html || it.text));
    if (items.length < 2) return null;
    // Direct-children invariant (golfclub-issum 11.12.2026): the capture may
    // group disclosures that live deep inside unrelated cards (each card its
    // own "show more" toggle) under their common ancestor. Replacing that
    // root with an accordion would delete everything around the item boxes
    // (headings, lists, anchor ids). Only when every item box IS a direct
    // child of the root is the root purely the item list. Parent pointers
    // absent (unit fixtures) stay lenient; a numeric parent that differs
    // from the root disqualifies the whole group.
    const itemSet = new Set(items.map((i) => i.itemIdx));
    const subtreeHasItem = (idx) => {
      const stack = [idx];
      while (stack.length) {
        const n = stack.pop();
        if (itemSet.has(n)) return true;
        for (const c of tree[n]?.children || []) stack.push(c);
      }
      return false;
    };
    // Item boxes may sit under pure wrapper divs (Framer FAQ: root > item
    // wrapper > item box) - a wrapper is safe when its other children hold
    // no item and no visible content. Anything else (headings, lists around
    // a disclosure) disqualifies the group.
    const stray = items.filter((it) => {
      if (!Number.isInteger(it.itemIdx) || !tree[it.itemIdx] || !Number.isInteger(tree[it.itemIdx].parent)) return false;
      let child = it.itemIdx, p = tree[it.itemIdx].parent, hops = 0;
      while (p !== rootIdx && hops++ < 10) {
        if (!Number.isInteger(p) || !tree[p]) return true;
        const subtreeHasContent = (idx) => {
          const stack = [idx];
          while (stack.length) {
            const n = stack.pop();
            const node = tree[n];
            if (!node) continue;
            if ((node.text || '').trim() || (node.html || '').trim()) return true;
            for (const cc of node.children || []) stack.push(cc);
          }
          return false;
        };
        const others = (tree[p].children || []).filter((c) => c !== child && !subtreeHasItem(c)
          && !/^(script|style|template|br)$/i.test(tree[c]?.tag || '')
          && subtreeHasContent(c));
        if (others.length) return true;
        child = p; p = tree[p].parent;
      }
      return p !== rootIdx;
    });
    if (stray.length) {
      onFallback(`accordion tree ${rootIdx}: item box(es) ${stray.map((it) => it.itemIdx).join(',')} are not direct children of the root - disclosures inside independent cards, not an accordion; root stays a container`);
      return null;
    }
    const first = items[0];
    const triggerIdx = first.triggerIdx;
    const titleIdx = deepestTextIdx(triggerIdx);
    const el = {id: makeId(sectionIdx, rootIdx), elType: 'widget', widgetType: 'nested-accordion', settings: {}, elements: [], _treeIndex: rootIdx};
    const s = el.settings;
    s.items = items.map((it, i) => ({_id: makeId(sectionIdx, `acc:${rootIdx}:${i}`), item_title: plainText(it.title) || `Item #${i + 1}`}));
    s.default_state = first.open ? 'expanded' : 'all_collapsed';
    s.max_items_expended = acc.multiple ? 'multiple' : 'one';
    // Title typography from the trigger's deepest text node (Framer wraps the
    // label in an <h4>); reuses the kit-token binding of typoSettings.
    const typo = typoSettings(titleIdx, {colorControl: '__acc_color'});
    delete typo.__acc_color;
    if (typo.__globals__) delete typo.__globals__.__acc_color;
    for (const [k, v] of Object.entries(typo)) {
      if (k === '__globals__') {
        const g = {};
        for (const [gk, gv] of Object.entries(v)) g[gk.replace(/^typography_/, 'title_typography_')] = gv;
        if (Object.keys(g).length) s.__globals__ = {...(s.__globals__ || {}), ...g};
      } else s[k.replace(/^typography_/, 'title_typography_')] = v;
    }
    const titleColor = hexOf(actOf(titleIdx, 'desktop')['color']);
    // Ancestor hover on the item/trigger (no element of its own inside the
    // accordion widget) still drives the title hover color when the trigger
    // has no self-hover diff of its own.
    const ancestorHoverColor = (idx) => {
      for (const e of deps.hoverAncestorByTarget?.get?.(idx) || []) {
        const c = hexOf(e.diff?.color);
        if (c) return c;
      }
      return null;
    };
    const titleHover = hexOf(hoverOf(titleIdx)?.color ?? hoverOf(triggerIdx)?.color)
      ?? ancestorHoverColor(titleIdx) ?? ancestorHoverColor(triggerIdx);
    if (titleColor) {
      for (const state of ['normal', 'active']) {
        bindColor(s, `${state}_title_color`, titleColor);
        bindColor(s, `${state}_icon_color`, titleColor);
      }
    }
    if (titleHover) {
      bindColor(s, 'hover_title_color', titleHover);
      bindColor(s, 'hover_icon_color', titleHover);
    }
    const trig = actOf(triggerIdx, 'desktop');
    // Framer puts justify-content: space-between on the trigger ROW wrapper
    // (the role=button div itself is flow-start) - check the parent too, or
    // the end icon hugs the title instead of the right edge.
    const rowJustify = actOf(tree[triggerIdx]?.parent ?? triggerIdx, 'desktop')['justify-content'];
    s.accordion_item_title_position_horizontal = (trig['justify-content'] === 'space-between' || rowJustify === 'space-between') ? 'stretch' : 'start';
    const glyph = first.glyph;
    const glyphFa = glyph && ACCORDION_GLYPH[glyph.closed];
    if (glyphFa) {
      s.accordion_item_title_icon = {value: glyphFa[0], library: 'fa-solid'};
      s.accordion_item_title_icon_active = {value: glyphFa[1], library: 'fa-solid'};
    } else {
      // Most FAQ rows use a chevron; +/- pseudo glyphs take precedence above.
      s.accordion_item_title_icon = {value: 'fas fa-chevron-down', library: 'fa-solid'};
      s.accordion_item_title_icon_active = {value: 'fas fa-chevron-up', library: 'fa-solid'};
    }
    const svg = ((tree[triggerIdx]?.html || '').match(/<svg[\s\S]*?<\/svg>/) || [])[0]
      || ((tree[tree[triggerIdx]?.parent ?? triggerIdx]?.html || '').match(/<svg[\s\S]*?<\/svg>/) || [])[0];
    const childOrder = tree[triggerIdx]?.children || [];
    const svgChild = childOrder.findIndex((c) => (tree[c]?.html || '').includes('<svg') || tree[c]?.tag === 'svg');
    const textChild = childOrder.findIndex((c) => (tree[c]?.text || '').trim());
    s.accordion_item_title_icon_position = svgChild >= 0 && (textChild < 0 || svgChild < textChild) ? 'start' : 'end';
    if (svg && !glyphFa) onFallback(`accordion tree ${rootIdx}: source icon ${svg.slice(0, 60)} replaced by Font Awesome chevron (custom SVG icon needs media upload)`);
    const sizePx = pxVal(trig['font-size']);
    if (sizePx) s.icon_size = {unit: 'px', size: Math.round(sizePx * 100) / 100};
    // Title padding: the trigger's own padding plus the title row wrapper's
    // (Framer pads the wrapper, not the role=button div).
    const wrapIdx = tree[triggerIdx]?.parent ?? triggerIdx;
    const padParts = [dimsFromStyle(actOf(wrapIdx, 'desktop'), 'padding'), dimsFromStyle(trig, 'padding')].filter(Boolean);
    if (padParts.length) {
      s.accordion_padding = {
        unit: 'px',
        top: padParts.reduce((n, p) => n + p.top, 0),
        right: padParts.reduce((n, p) => n + p.right, 0),
        bottom: padParts.reduce((n, p) => n + p.bottom, 0),
        left: padParts.reduce((n, p) => n + p.left, 0),
        isLinked: false,
      };
    }
    // Item box: border, radius, background (labels + answer share the card).
    const itemIdx = first.itemIdx ?? rootIdx;
    const item = actOf(itemIdx, 'desktop');
    const borderSides = ['top', 'bottom', 'left', 'right'];
    let side = borderSides.find((sd) => (pxVal(item[`border-${sd}-width`]) ?? 0) > 0 && (item[`border-${sd}-style`] ?? 'none') !== 'none');
    let itemSrc = item, pseudoTop = 0;
    if (!side) {
      // Framer hairlines live on the item's ::after (inset overlay) - they
      // add no layout height in the source, so the title padding is
      // compensated by the top width below.
      const pw = pseudoBorderOf(itemIdx, 'desktop');
      if (pw && borderSides.some((sd) => (pw.widths[sd] || 0) > 0)) {
        side = borderSides.find((sd) => (pw.widths[sd] || 0) > 0);
        pseudoTop = pw.widths.top || 0;
        itemSrc = {...item};
        for (const sd of borderSides) {
          itemSrc[`border-${sd}-width`] = `${pw.widths[sd] || 0}px`;
          itemSrc[`border-${sd}-style`] = pw.style || 'solid';
          itemSrc[`border-${sd}-color`] = pw.color || '';
        }
      }
    }
    if (side) {
      const style = BORDER_STYLES.includes(itemSrc[`border-${side}-style`]) ? itemSrc[`border-${side}-style`] : 'solid';
      const w = borderSides.map((sd) => pxVal(itemSrc[`border-${sd}-width`]) ?? 0);
      const box = {unit: 'px', top: w[0], right: w[3], bottom: w[1], left: w[2], isLinked: w.every((x) => x === w[0])};
      const bc = hexOf(itemSrc[`border-${side}-color`]);
      if (pseudoTop && s.accordion_padding) s.accordion_padding.top = Math.max(0, s.accordion_padding.top - pseudoTop);
      const bottomOnly = box.top === 0 && box.left === 0 && box.right === 0;
      s.accordion_border_normal_border = style;
      s.accordion_border_normal_width = box;
      if (bc) bindColor(s, 'accordion_border_normal_color', bc);
      if (bottomOnly) {
        // Open item: the rule moves below the answer.
        s.accordion_border_active_border = 'none';
        s.content_border_border = style;
        s.content_border_width = {...box, top: 0};
        if (bc) bindColor(s, 'content_border_color', bc);
      } else {
        s.accordion_border_active_border = style;
        s.accordion_border_active_width = {...box, bottom: 0};
        if (bc) bindColor(s, 'accordion_border_active_color', bc);
        s.content_border_border = style;
        s.content_border_width = {...box, top: 0};
        if (bc) bindColor(s, 'content_border_color', bc);
      }
    } else {
      s.accordion_border_normal_border = 'none';
      s.accordion_border_active_border = 'none';
      s.content_border_border = 'none';
    }
    const radii = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => pxVal(item[`border-${c}-radius`]) ?? 0);
    if (radii.some(Boolean)) {
      s.accordion_border_radius = {unit: 'px', top: radii[0], right: radii[1], bottom: radii[2], left: radii[3], isLinked: radii.every((r) => r === radii[0])};
      s.content_border_radius = {unit: 'px', top: 0, right: radii[1], bottom: radii[2], left: 0, isLinked: false};
    }
    const itemBg = hexOf(item['background-color']);
    if (itemBg) {
      for (const state of ['normal', 'hover', 'active']) {
        s[`accordion_background_${state}_background`] = 'classic';
        bindColor(s, `accordion_background_${state}_color`, itemBg);
      }
      s.content_background_background = 'classic';
      bindColor(s, 'content_background_color', itemBg);
    }
    const gap = (pxVal(trig['row-gap']) ?? 0) + (pxVal(item['margin-bottom']) ?? 0);
    if (gap > 0) s.accordion_item_title_space_between = {unit: 'px', size: Math.round(gap * 100) / 100};
    // Answers: one full-width container each with rich text from the captured panel.
    el.elements = items.map((it, i) => {
      const box = {content_width: 'full', flex_gap: {unit: 'px', size: 0, column: '0', row: '0', isLinked: true}};
      const padding = dimsFromStyle(it.styles, 'padding');
      if (padding) box.padding = padding;
      const bg = hexOf(it.styles?.['background-color']);
      if (bg) { box.background_background = 'classic'; bindColor(box, 'background_color', bg); }
      const bSide = ['top', 'bottom', 'left', 'right'].find((sd) => (pxVal(it.styles?.[`border-${sd}-width`]) ?? 0) > 0 && (it.styles?.[`border-${sd}-style`] ?? 'none') !== 'none');
      if (bSide) {
        box.border_border = BORDER_STYLES.includes(it.styles[`border-${bSide}-style`]) ? it.styles[`border-${bSide}-style`] : 'solid';
        box.border_width = {
          unit: 'px',
          top: pxVal(it.styles['border-top-width']) ?? 0,
          right: pxVal(it.styles['border-right-width']) ?? 0,
          bottom: pxVal(it.styles['border-bottom-width']) ?? 0,
          left: pxVal(it.styles['border-left-width']) ?? 0,
          isLinked: false,
        };
        const bColor = hexOf(it.styles[`border-${bSide}-color`]);
        if (bColor) bindColor(box, 'border_color', bColor);
      }
      const text = {editor: cleanHtml(it.html || '') || `<p>${escapeHtml(it.text || '')}</p>`, paragraph_spacing: {unit: 'px', size: 0}, ...typographyFromStyle(it.textStyles)};
      const textColor = hexOf(it.textStyles?.color);
      if (textColor) bindColor(text, 'text_color', textColor);
      return {
        id: makeId(sectionIdx, `acc:${rootIdx}:${i}`),
        elType: 'container',
        isInner: true,
        settings: box,
        elements: [{id: makeId(sectionIdx, `acc:${rootIdx}:${i}:t`), elType: 'widget', widgetType: 'text-editor', settings: text, elements: [], _treeIndex: it.panelIdx ?? rootIdx}],
        _treeIndex: it.panelIdx ?? rootIdx,
      };
    });
    return el;
  };
}
