/**
 * Pure style-prop decisions for the V4 atomic builder (Runde 34), extracted
 * from build-v4-tree.mjs so the rules are unit-testable without running the
 * CLI builder. Behavior must stay identical to the inline originals.
 */

/** "460px" -> 460; unitless/percent/other values -> null (px-only parser). */
export const pxVal = v => {
  const m = typeof v === 'string' && v.trim().match(/^(-?[\d.]+)px$/);
  return m ? parseFloat(m[1]) : null;
};

/**
 * Flex-row child width pin decision (propsFor container branch).
 *
 * A flex-row item keeps neither its authored width (min(100%,460px)) nor
 * its shrink-to-fit/grow sizing in the atomic flexbox: without grow,
 * golfclub overlays collapsed to padding width and squeezed their
 * headings to 0px; with grow (schema has no flex-grow), Framer's
 * width:1px+basis:0 idiom falls back to max-content and wraps its
 * siblings onto the next line (curevanta hero: +393px section height).
 * Pin the measured rect width instead; flex-shrink can still reduce it
 * in narrower viewports of the same breakpoint.
 *
 * Returns {unit:'px'|'%', value} or null when no pin applies:
 *  - parent is not flex/inline-flex row (column items stretch cross-axis)
 *  - rect not wider than ~0, or not narrower than the parent rect
 *    (full-width items need no pin)
 *  - own position absolute/fixed (handled by the absolute branches)
 * A simple authored % width is emitted as-is instead of a px pin - except
 * for grow items with a zero basis, whose % width is inert next to basis:0
 * (the rect width is the only honest measure there).
 */
export function flexChildWidthPin({rectW, parentRectW, parentDisplay, parentDirection, grow, basis, position, authoredWidth}) {
  if (!(rectW > 0)) return null;
  const pos = String(position || '').trim();
  if (pos === 'absolute' || pos === 'fixed') return null;
  const pd = String(parentDisplay || '').trim();
  if (pd !== 'flex' && pd !== 'inline-flex') return null;
  const fd = String(parentDirection || 'row').trim();
  if (fd !== 'row' && fd !== 'row-reverse') return null;
  if (parentRectW > 0 && rectW >= parentRectW - 1) return null;
  const aw = String(authoredWidth || '').trim();
  const pct = aw.match(/^(-?[\d.]+)%$/);
  const basisZero = /^0(%|px)?$/.test(String(basis || '').trim());
  if (pct && !(grow >= 1 && basisZero)) return {unit: '%', value: parseFloat(pct[1])};
  return {unit: 'px', value: Math.round(rectW * 100) / 100};
}

/**
 * Wrapper hoist decision (buildNode collect()).
 *
 * display:contents and single-child wrappers are normally spliced away
 * (children promoted into the parent). That is only safe when the wrapper
 * renders at every breakpoint: Framer ssr-variant wrappers are
 * display:contents at their own breakpoint group and display:none at the
 * others - hoisting them drops the hiding, so both variant copies render
 * stacked (curevanta V4: 85 statt 56 Headings mobil, +97 % Höhe). Such
 * wrappers must be built as real containers whose local style carries
 * display:none variants for the foreign groups.
 *
 * displayByGroup: computed display per group ('desktop'|'tablet'|'mobile').
 */
export function shouldHoistWrapper({displayByGroup, isSingleChildWrap = false, tag = ''}) {
  if (/^h[1-6]$/.test(tag)) return false;
  const displays = Object.values(displayByGroup || {}).map(v => String(v || '').trim());
  if (displays.includes('none')) return false;
  return displays.includes('contents') || isSingleChildWrap;
}

/**
 * Responsive-variant visibility span (Runde 37, chocolate V4 belegt).
 *
 * Framer ssr-variant wrappers carry computed display per breakpoint group:
 * contents at their own group(s), none elsewhere. The hoist guard keeps
 * such wrappers, but their DESCENDANTS are built through other paths
 * (buttons, text leaves, images) whose plants - computed display:block at
 * every group - would otherwise render the desktop copy at tablet and the
 * tablet copy at mobile (gate: 31/32 headings desktop, duplicates mobile).
 * Remedy: every element stamps display:none into the style variants of
 * the groups it must NOT render at. Group sets are inherited down the
 * tree (intersection of ancestor spans), so one rule covers wrappers and
 * all descendants uniformly.
 *
 * Input: computed display per group for ONE node ('desktop'|'tablet'|
 * 'mobile' -> string). Returns the allowed-group set for that node:
 *  - any group sampled display:none  -> allowed = groups with a non-none
 *    display (the span of the ssr wrapper; its own nodes pass through
 *    unchanged because their parents already restrict the span - the
 *    intersection in the caller does the work).
 *  - no group sampled none           -> null (unrestricted).
 * A node with NO sample in a group (unevaluated group, widthForGroup
 * missing) is treated like a none there: copies that exist only as
 * variant subtrees measure 0x0/block at foreign groups but have no rect
 * at all in the group they never render in - the rect check in the
 * caller's span builder is what tells span-restriction from plain
 * candidates (see variantSpanFor in build-v4-tree.mjs).
 */
export function variantSpanFor(displayByGroup, rectByGroup) {
  const groups = ['desktop', 'tablet', 'mobile'];
  const displays = groups.map(g => String(displayByGroup?.[g] || '').trim());
  if (!displays.includes('none')) return null;
  const allowed = new Set(groups.filter(g => String(displayByGroup?.[g] || '').trim() !== 'none'));
  // A span that covers every sampled group is not a restriction.
  const sampled = groups.filter(g => String(displayByGroup?.[g] || '').trim() !== '');
  if (sampled.length && sampled.every(g => allowed.has(g))) return null;
  return allowed;
}

/**
 * Display stamp decision for one element in one group.
 *
 * Returns 'none' when the element must not render in this group, the
 * computed display when restricted, or null for "no opinion" (inherit
 * the caller's default). Rules:
 *  - group outside the allowed span            -> 'none'
 *  - inside the span, computed display 'none'  -> 'none' (own ssr rule)
 *  - inside the span, computed display present -> that display
 *  - no allowed span                           -> computed display or null
 *
 * Schema enum note (Runde 37, chocolate server-validiert): the atomic
 * style schema rejects `display:contents` as invalid_value (24 errors on
 * the first span-stamped build). Computed `contents` therefore maps to
 * `block` for the stamp - the wrapper stays a real box in its own group,
 * which is exactly what the visibility span needs (the foreign groups
 * carry the none). Table/list-item values map the same way (flexProps
 * precedent).
 */
const DISPLAY_ENUM = ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'flow-root', 'none'];
export function stampedDisplay({group, allowed, computedDisplay}) {
  const disp = String(computedDisplay || '').trim();
  if (allowed && !allowed.has(group)) return 'none';
  if (disp) {
    if (disp === 'none') return 'none';
    return DISPLAY_ENUM.includes(disp) ? disp : 'block';
  }
  if (allowed) return 'none';
  return null;
}

/**
 * Cascade-safe variant emission for local styles (Runde 41, overtake footer
 * leak): atomic variants cascade desktop -> tablet -> mobile, so a group
 * inherits the nearest WIDER emitted variant. Deduping a group's props
 * against the desktop base drops restamps whose props equal the base but
 * differ from an intermediate variant: a tablet-span copy (base=none stamp,
 * tablet=block, mobile=none) lost its mobile variant and the tablet block
 * leaked into mobile widths (duplicate footer +1854px at 390px, live).
 * A group therefore emits iff its props are non-empty and differ from the
 * effective props (base, or the last emitted wider variant).
 */
export function cascadeVariantEmission(baseProps, groupPropsList = []) {
  const emitted = [];
  let effective = baseProps;
  for (const {group, props} of groupPropsList || []) {
    if (!props || !Object.keys(props).length) continue;
    if (JSON.stringify(props) === JSON.stringify(effective)) continue;
    emitted.push({group, props});
    effective = props;
  }
  return emitted;
}

/**
 * Degenerate image rect pin (Runde 42, MN smiley img #155 measured 0x89):
 * an <img> collapsed on exactly one axis (intrinsic SVG width 0 with a CSS
 * height) gets no fill sizing at all (rect.w < 300) and renders at natural
 * size - 459x459 inside a 459px card. Pin it to its measured parent box.
 * Both-axes-zero images stay untouched (hidden in source); a degenerate
 * parent box cannot donate a size either.
 */
export function degenerateImgPin({rectW, rectH, parentRectW, parentRectH} = {}) {
  const wBad = !(rectW > 0), hBad = !(rectH > 0);
  if (wBad === hBad) return null;
  if (!(parentRectW > 0) || !(parentRectH > 0)) return null;
  return {width: Math.round(parentRectW * 100) / 100, height: Math.round(parentRectH * 100) / 100};
}

/**
 * Uniform scale of a computed transform matrix (Runde 42, MN quiz h2:
 * matrix(0.7,0,0,0.7,0,1000) at font-size 140px). Scroll-sequence titles
 * rest at a scaled state; emitting the layout font-size unscaled renders
 * ~1/scale too large and tall. Only pure uniform scales in [0.3, 2.5]
 * (rotations/skews rejected); identity returns null. Corpus check across
 * all project inventories: 6 scaled nodes total, all sequence-designed.
 */
export function transformScaleOf(transform) {
  const m = String(transform || '').match(/matrix\(([^)]+)\)/);
  if (!m) return null;
  const v = m[1].split(',').map(Number);
  if (v.length < 4 || v.some(Number.isNaN)) return null;
  const [a, b, c, d] = v;
  if (Math.abs(a - d) > 0.01 || Math.abs(b) > 0.01 || Math.abs(c) > 0.01) return null;
  if (Math.abs(a - 1) <= 0.02 || a < 0.3 || a > 2.5) return null;
  return a;
}

/**
 * Scale px font metrics by a sequence scale (see transformScaleOf).
 * Keys present in the input are scaled (2-dp rounding); null scale -> null.
 */
export function scaledFontSizes(metrics = {}, scale = null) {
  if (!(scale > 0)) return null;
  const out = {};
  for (const [k, v] of Object.entries(metrics || {})) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * scale * 100) / 100;
  }
  return out;
}

/**
 * Degenerate grid capture detection (Runde 42, chocolate checklist #1555):
 * a grid container whose ssr variant copy was measured at scroll 0 before
 * Framer hydrated below-fold items - display reads flex-column, items 2..n
 * measure 1px tall while their subtrees hold real content. Signature: an
 * authored repeat(N>=2) template at this group, computed display not grid,
 * and a majority of kids crushed to <=1px with subtree content >=20px.
 * Real flex columns with dividers (subtree height == own 1px) never match.
 * kids: [{h, subtreeMaxH}] per visible child (builder computes subtreeMaxH
 * as the tallest descendant rect height at the same group).
 */
export function isDegenerateGridCapture({templateCols, display, kids} = {}) {
  const m = String(templateCols || '').trim().match(/^repeat\(\s*(\d+)\s*,/);
  if (!m || parseInt(m[1], 10) < 2) return false;
  if (String(display || '').trim() === 'grid') return false;
  const list = Array.isArray(kids) ? kids : [];
  if (list.length < 3) return false;
  const crushed = list.filter(k => k && !(k.h > 1) && k.subtreeMaxH >= 20).length;
  return crushed > list.length / 2;
}

/**
 * align-items value mapping (Runde 43, MN quiz stretch): computed
 * `flow-start` (Chrome's used value for flex-start cross alignment) was
 * not in the map, so no align-items emitted and the Atomic default
 * `stretch` blew a 223px heading to 920px inside its 1000px row section.
 */
const ALIGN_ITEMS_MAP = {'flex-start': 'start', 'flex-end': 'end', start: 'start', end: 'end', center: 'center', stretch: 'stretch', baseline: 'end', 'flow-start': 'start', 'flow-end': 'end', 'self-start': 'start', 'self-end': 'end'};
export function alignItemsValue(ai) {
  return ALIGN_ITEMS_MAP[String(ai || '').trim()] || null;
}

/**
 * Whether a computed object-fit signals fill intent (Runde 43): 'fill' is
 * the DEFAULT rendering (image stretched to its box) and must not trigger
 * the 100%x100% absolute-fill treatment - small absolute decorations
 * (MN cookie/strawberry imgs, object-fit fill) exploded to full-section
 * 1440x1000 fills because 'fill' !== 'none' read as cover intent.
 */
export function objectFitFillIntent(fit) {
  const f = String(fit || '').trim();
  return f !== '' && f !== 'none' && f !== 'fill';
}

/**
 * Flex-item order inference from rect positions (Runde 43, chocolate
 * checklist kid2: mock panel first in DOM at y=677, text second at y=0 -
 * computed `order:1/0` in source, but the capture does not track `order`,
 * so the generator stacked DOM order and gained +693px). When the VISUAL
 * order of visible siblings along the flex axis contradicts DOM order,
 * the visual ranks are exactly the `order` values to emit. Returns null
 * when visual order already matches DOM order (no emission needed).
 * coords: [{x, y}] in DOM order (visible siblings only); axis 'x'|'y';
 * reverse for *-reverse directions (layout sequence runs descending).
 * Ties keep DOM sequence (stable), so wrapped row-mates never invert.
 */
export function flexOrderRanks(coords = [], axis = 'y', reverse = false) {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const key = axis === 'x' ? 'x' : 'y';
  const entries = coords.map((c, i) => ({i, v: c?.[key]}));
  if (entries.some(e => !Number.isFinite(e.v))) return null;
  const sorted = [...entries].sort((a, b) => {
    const d = reverse ? b.v - a.v : a.v - b.v;
    return d !== 0 ? d : a.i - b.i;
  });
  if (sorted.every((e, rank) => e.i === rank)) return null;
  const ranks = new Array(coords.length);
  sorted.forEach((e, rank) => { ranks[e.i] = rank; });
  return ranks;
}

/**
 * Absolute-fill ancestor lookup for <img> (buildNode image branch).
 *
 * A <figure class="photo"> wrapper (position:absolute inset:0, single img
 * child) is hoisted away by single-child promotion, leaving the img static
 * in the flex flow where it starves overlay siblings. Walk the ancestor
 * chain (nearest first) while rects match the img's own rect; the first
 * absolutely positioned ancestor donates its insets.
 *
 * chain entries: {rectW, rectH, position, cssTop, cssLeft}
 * Returns {top, left} in px (non-numeric authored insets -> 0) or null.
 */
export function absFillFromChain(chain, imgRect) {
  if (!imgRect || !(imgRect.w > 0)) return null;
  for (const a of chain || []) {
    if (!a || !(a.rectW > 0) || Math.abs(a.rectW - imgRect.w) > 2 || Math.abs(a.rectH - imgRect.h) > 2) return null;
    const pos = String(a.position || '').trim();
    if (pos === 'absolute' || pos === 'fixed') {
      const num = v => { const px = pxVal(String(v || '')); return px !== null ? px : 0; };
      return {top: num(a.cssTop), left: num(a.cssLeft)};
    }
  }
  return null;
}

/**
 * Grid item placement props (propsFor, all kinds).
 *
 * Without placement, grid children auto-place into single tracks: a child
 * spanning all 12 columns ('span 12 / span 12') collapses to the first
 * ~101px track and its whole subtree shrinks with it (more-nutrition
 * testimonial slider: grid item 390px wide 0, 7 headings invisible to the
 * breakpoint gate, 12.12.2026). Atomic grid-column/grid-row are
 * {$$type:'span', value} - server-probed: the 'string' form fails
 * validation with invalid_value. 'auto'/'none' keep auto-placement.
 */
export function gridPlacementProps(act) {
  const p = {};
  if (!act) return p;
  for (const k of ['grid-column', 'grid-row']) {
    const v = String(act[k] || '').trim();
    if (v && v !== 'auto' && v !== 'none') p[k] = {$$type: 'span', value: v};
  }
  return p;
}

/**
 * Flex-item shrink protection (propsFor, all kinds).
 *
 * Slider/carousel items carry flex-shrink:0 in the source; without it the
 * atomic flexbox (default shrink 1) squeezes every slide into the track's
 * content box (more-nutrition testimonial track: padding-inline
 * calc(50% - 230px) leaves a 461px content box for six 461px slides -
 * each shrank to 77px and its heading to width 0, 12.12.2026). Emits the
 * atomic `flex` prop ONLY for shrink:0 items - the Framer grow+basis:0
 * idiom (shrink 1) keeps the rect width pin path untouched (curevanta
 * hero regression guard). Basis forms server-probed: 'auto' as
 * size {unit:'auto', size:0}, px/% as size values.
 */
export function flexShrinkProps(act) {
  if (!act) return {};
  const shrink = parseFloat(act['flex-shrink']);
  if (shrink !== 0) return {};
  const basisRaw = String(act['flex-basis'] || '').trim();
  // Zero basis (Framer grow idiom: grow:1 + basis:0px + measured width)
  // must stay on the rect width-pin path: an emitted flexBasis of 0
  // overrides the pin and collapses the box (servora #258, 12.12.2026).
  if (/^0(%|px)?$/.test(basisRaw)) return {};
  const grow = parseFloat(act['flex-grow']);
  const value = {flexGrow: Number.isFinite(grow) ? grow : 0, flexShrink: 0};
  const basis = basisRaw;
  const px = pxVal(basis);
  const pct = basis.match(/^(-?[\d.]+)%$/);
  if (basis === 'auto') value.flexBasis = {$$type: 'size', value: {unit: 'auto', size: 0}};
  else if (px !== null) value.flexBasis = {$$type: 'size', value: {unit: 'px', size: px}};
  else if (pct) value.flexBasis = {$$type: 'size', value: {unit: '%', size: parseFloat(pct[1])}};
  return {flex: {$$type: 'flex', value}};
}

/**
 * Linear-gradient parser for computed background-image (Runde 40).
 *
 * Glass cards/scrims paint their background as a computed
 * `linear-gradient(...)` with transparent background-color - the atomic
 * solid-color path drops them entirely (golfclub .status/.hours rendered
 * transparent). Server-probed value shape (12.12.2026): background-overlay
 * list with a background-gradient-overlay node, angle as number, stops as
 * color-stop items with %-number offsets. This parser returns raw color
 * strings + numeric offsets; the builder maps colors via hexOf/tColor.
 * Non-linear gradients (radial/repeating/url) return null (solid fallback).
 * Angle keywords map to the CSS numeric convention (0deg = to top,
 * 90deg = to right); omitted angle = CSS default 180 (to bottom).
 * Missing stop positions follow CSS: first 0, last 100, gaps interpolated.
 * Px positions degrade to interpolated offsets (approximation).
 */
export function parseLinearGradient(v) {
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^linear-gradient\(([\s\S]*)\)$/i);
  if (!m) return null;
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of m[1]) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  if (parts.length < 2) return null;
  let angle = 180;
  let stopParts = parts;
  const am = parts[0].match(/^(-?[\d.]+)deg$/i);
  const kw = parts[0].match(/^to\s+(top|bottom|left|right)(?:\s+(top|bottom|left|right))?$/i);
  const BASE = {top: 0, right: 90, bottom: 180, left: 270};
  const DIAG = {'top right': 45, 'right top': 45, 'bottom right': 135, 'right bottom': 135, 'bottom left': 225, 'left bottom': 225, 'top left': 315, 'left top': 315};
  if (am) { angle = parseFloat(am[1]); stopParts = parts.slice(1); }
  else if (kw) {
    angle = kw[2] ? (DIAG[`${kw[1].toLowerCase()} ${kw[2].toLowerCase()}`] ?? BASE[kw[1].toLowerCase()]) : BASE[kw[1].toLowerCase()];
    stopParts = parts.slice(1);
  }
  const stops = [];
  for (const part of stopParts) {
    const cm = part.match(/^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)(?:\s+(-?[\d.]+)(%|px))?/i);
    if (!cm) return null;
    stops.push({color: cm[1], offset: cm[2] !== undefined && cm[3] === '%' ? parseFloat(cm[2]) : null});
  }
  if (stops.length < 2) return null;
  if (stops[0].offset === null) stops[0].offset = 0;
  if (stops[stops.length - 1].offset === null) stops[stops.length - 1].offset = 100;
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].offset !== null) continue;
    let j = i;
    while (j < stops.length && stops[j].offset === null) j++;
    const from = stops[i - 1].offset, to = stops[j].offset, span = j - (i - 1);
    for (let k = i; k < j; k++) stops[k].offset = Math.round((from + ((to - from) * (k - (i - 1))) / span) * 100) / 100;
  }
  return {angle, stops};
}

/**
 * Backdrop-filter parser for computed backdrop-filter (Runde 40).
 *
 * Glass surfaces blur the backdrop (`blur(15px) saturate(1.35)`); the
 * atomic style schema HAS a backdrop-filter prop (css-filter-func list,
 * server-probed: blur size px + intensity size custom render verbatim).
 * Returns [{func, size, unit?}] for blur (px, em/rem x16) and the
 * intensity family (saturate/brightness/contrast/grayscale/invert/sepia,
 * % normalized to a factor). hue-rotate/drop-shadow stay unemitted (no
 * probed shape) - their presence does not block the supported funcs.
 */
export function parseBackdropFilter(v) {
  if (typeof v !== 'string' || v.trim() === 'none') return null;
  const out = [];
  const re = /(blur|saturate|brightness|contrast|grayscale|invert|sepia)\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(v))) {
    const fn = m[1], arg = m[2].trim();
    if (fn === 'blur') {
      const b = arg.match(/^(-?[\d.]+)(px|em|rem)?$/);
      if (!b) continue;
      const n = parseFloat(b[1]) * (b[2] && b[2] !== 'px' ? 16 : 1);
      out.push({func: 'blur', size: Math.round(n * 100) / 100, unit: 'px'});
    } else {
      const pct = arg.match(/^(-?[\d.]+)%$/);
      const num = arg.match(/^(-?[\d.]+)$/);
      const f = pct ? parseFloat(pct[1]) / 100 : num ? parseFloat(num[1]) : NaN;
      if (!Number.isFinite(f)) continue;
      out.push({func: fn, size: f});
    }
  }
  return out.length ? out : null;
}

/**
 * Multiple background-image layers? (r72) parseLinearGradient consumes
 * only layer 1 - a second layer (gradient over gradient/url) would be
 * dropped silently. Top-level commas (paren depth 0) separate layers.
 */
export function hasMultipleBackgroundLayers(v) {
  if (typeof v !== 'string' || !v.trim() || v.trim() === 'none') return false;
  let depth = 0;
  for (const ch of v) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) return true;
  }
  return false;
}

/**
 * Closed-<details> signature (V3 twin in build-v3-tree.mjs, r72): a
 * details without `open` whose box collapses to <= summary height at
 * EVERY measured group. Requires a summary child and >=1 measured group
 * (vacuum guard: no measurements => not closed - the panel stays visible
 * instead of being emptied on missing evidence). measurements entries
 * are {detailsH, summaryH} for groups that actually measured both boxes.
 */
export function isClosedDetailsSignature({hasOpenAttr = false, hasSummary = false, measurements = []} = {}) {
  if (hasOpenAttr || !hasSummary || !measurements.length) return false;
  return measurements.every(m => Number.isFinite(m.detailsH) && Number.isFinite(m.summaryH) && m.detailsH <= m.summaryH + 2);
}

/** Description-list item (dt/dd): V4 text-leaf path covers them generically
 *  (V3 twin anchors dt/dd/summary as text leaves) - this classifier gates
 *  the flex-row width pin for them (r72). */
export function isDescriptionItem(tag) {
  return tag === 'dt' || tag === 'dd';
}

// ---- V4 native form fields (Runde 41, 12.12.2026) --------------------------
// Elementor 4.4.3 atomic form primitives are real widgets: e-form (element,
// container) + e-form-input/-textarea/-select/-label/-submit-button/-checkbox/
// -radio-button/-date-picker/-time-picker/-file-upload/-hidden (probe #4779:
// server validation 0 errors; renders a wired <form>, input name/id = _cssid,
// label for = input-id). Field settings below are schema-verified prop names.

const tStrF = v => ({$$type: 'string', value: String(v)});
const tBoolF = v => ({$$type: 'boolean', value: !!v});

/** Form field name -> _cssid-safe slug ("First Name" -> "first-name"). */
export function slugFieldId(raw, fallback = '') {
  const s = String(raw ?? '').trim().toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  return s || fallback;
}

/**
 * Field _cssid (becomes DOM id AND input name in V4 forms): a valid source
 * id wins verbatim (keeps label[for] linkage), then the name slug (Framer
 * fields carry names with spaces and no ids), then id/label slugs, finally
 * a generated field-N.
 */
export function formFieldCssId({id, name, labelText} = {}, fieldIndex = 0) {
  if (id && /^[A-Za-z][\w-]*$/.test(String(id))) return String(id);
  return slugFieldId(name) || slugFieldId(id) || slugFieldId(labelText) || `field-${fieldIndex + 1}`;
}

const TEXT_INPUT_TYPES = new Set(['text', 'email', 'tel', 'url', 'search', 'password', 'number']);

/**
 * Map a form field node (tag + attrs) to its V4 atomic widget type and
 * settings. `cssid` is the resolved _cssid (see formFieldCssId). Unknown
 * input types fall back to e-form-input type=text (builder records a note).
 */
export function formFieldWidget(tag, attrs = {}, cssid = '') {
  const a = attrs || {};
  const settings = {};
  const put = (k, v) => { settings[k] = v; };
  if (cssid) put('_cssid', tStrF(cssid));
  if (a.required) put('required', tBoolF(true));
  if (tag === 'textarea') {
    if (a.placeholder) put('placeholder', tStrF(a.placeholder));
    if (a.rows) put('rows', {$$type: 'number', value: a.rows});
    return {widgetType: 'e-form-textarea', settings};
  }
  if (tag === 'select') {
    if (cssid) put('name', tStrF(cssid));
    if (a.multiple) put('multiple', tBoolF(true));
    return {widgetType: 'e-form-select', settings};
  }
  const type = String(a.type || 'text').toLowerCase();
  if (type === 'hidden') {
    return {widgetType: 'e-form-hidden', settings: {label: tStrF(a.name || ''), value: tStrF(a.value || ''), ...(cssid ? {_cssid: tStrF(cssid)} : {})}};
  }
  if (type === 'date') return {widgetType: 'e-form-date-picker', settings};
  if (type === 'time') return {widgetType: 'e-form-time-picker', settings};
  if (type === 'file') {
    const exts = String(a.accept || '').split(',').map(s => s.trim().replace(/^\./, '')).filter(s => /^[a-z0-9]+$/i.test(s));
    if (exts.length && exts.length === String(a.accept).split(',').length) put('file-types', tStrF(exts.join(', ')));
    if (a.multiple) put('multiple', tBoolF(true));
    return {widgetType: 'e-form-file-upload', settings};
  }
  if (type === 'checkbox' || type === 'radio') {
    const s2 = {...settings};
    if (cssid) s2.name = tStrF(cssid);
    if (a.value !== undefined && a.value !== '') s2.value = tStrF(a.value);
    if (a.checked) s2.checked = tBoolF(true);
    return {widgetType: type === 'checkbox' ? 'e-form-checkbox' : 'e-form-radio-button', settings: s2};
  }
  // text-like input (default)
  const s3 = {type: tStrF(TEXT_INPUT_TYPES.has(type) ? type : 'text'), ...settings};
  if (a.placeholder) s3.placeholder = tStrF(a.placeholder);
  if (a.value) { s3.value = tStrF(a.value); s3['has-default-value'] = tBoolF(true); }
  return {widgetType: 'e-form-input', settings: s3};
}

/** e-form-select options prop: [{label, value}] -> key-value options shape. */
export function selectOptionsProps(options = []) {
  return {
    $$type: 'options',
    value: (options || []).map(o => ({
      $$type: 'key-value',
      value: {key: tStrF(o.label ?? ''), value: tStrF(o.value ?? o.label ?? '')},
    })),
  };
}

/** e-form-submit-button settings (text only; tag defaults to button). */
export function formSubmitProps(text = '') {
  return {text: {$$type: 'escaped-html', value: String(text)}};
}

/** e-form-label settings: visible text + linked input id. */
export function formLabelProps(text = '', inputId = '') {
  return {
    text: {$$type: 'escaped-html', value: String(text)},
    'input-id': tStrF(inputId),
  };
}
