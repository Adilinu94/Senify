/**
 * Residual CSS: style values Elementor controls cannot express.
 *
 * Ported from Ai2Kit emit/v3.ts (RESIDUAL_PROPS + system-font/gradient-text
 * handling). The generator never invents values: it copies the computed
 * declarations into a project-scoped stylesheet and tags the matching element
 * with a class. The stylesheet ships next to the tree and must be enqueued at
 * apply time (see mapping-report.md).
 */

export const RESIDUAL_PROPS = ['transform', 'filter', 'backdrop-filter', 'mix-blend-mode'];

// System stacks resolve differently inside a theme whose kit font is different;
// the computed family is emitted verbatim instead of approximating it.
const SYSTEM_FONT = /(-apple-system|blinkmacsystemfont|system-ui|segoe ui|roboto|helvetica neue|noto sans|ubuntu|sf pro)/i;
const IDENTITY = /^matrix\(1,\s*0,\s*0,\s*1,\s*0,\s*0\)$/;

export function isIdentityTransform(value) {
  const v = String(value ?? '').trim();
  return !v || v === 'none' || IDENTITY.test(v);
}

const clean = (v) => (typeof v === 'string' ? v.trim() : '');
const PURE_TRANSLATE = /^matrix\(1,\s*0,\s*0,\s*1,\s*(-?[\d.]+),\s*(-?[\d.]+)\)$/;

/** Percentage of the element's own box, the unit a source `translate(-50%)` used. */
const pct = (n, base) => Math.round((n / base) * 100 * 10000) / 10000;

/**
 * The computed matrix freezes pixel translations that a source expressed as a
 * percentage of the element's own size (a fixed, full-width header). Prefer the
 * authored declaration, else re-express a pure translation as percentages so the
 * value stays correct at viewports other than the sampled 1440.
 */
function transformValue(s, authored, rect) {
  const computed = clean(s['transform']);
  // An identity computed transform wins over the authored declaration:
  // Framer stamps its transform template (translate(-50%)) in the CSS, but
  // the runtime replaces it during entrance animation - at the sampled
  // state computed is `none` and the authored value must not shift the
  // element (Chocolate insight cards: authored translate(-50%) moved both
  // cards ~140px left of their measured rects).
  if (isIdentityTransform(computed)) return '';
  const fromAuthored = clean(authored?.['transform']);
  if (!isIdentityTransform(fromAuthored)) return fromAuthored;
  const m = PURE_TRANSLATE.exec(computed);
  const w = Number(rect?.w) || 0;
  const h = Number(rect?.h) || 0;
  if (m && w > 0 && h > 0) {
    const tx = pct(Number(m[1]), w);
    const ty = pct(Number(m[2]), h);
    if (Math.abs(tx) <= 1000 && Math.abs(ty) <= 1000) {
      return ty ? `translate(${tx}%, ${ty}%)` : `translate(${tx}%, 0)`;
    }
  }
  return computed;
}

/**
 * Declarations for one element's style maps.
 * @param {Record<string,string>} styles computed style map (desktop sample)
 * @param {{authored?: Record<string,string>, rect?: {w: number, h: number}}} [ctx]
 *   authored declarations of the same sample and the untransformed box size
 * @returns {{declarations: Record<string,string>, reasons: string[]}}
 */
export function residualDeclarations(styles, ctx = {}) {
  const declarations = {};
  const reasons = [];
  const s = styles || {};
  const transform = transformValue(s, ctx.authored, ctx.rect);
  if (transform) {
    declarations.transform = transform;
    reasons.push('transform');
  }
  for (const prop of ['filter', 'backdrop-filter']) {
    const v = clean(s[prop]);
    if (v && v !== 'none') {
      declarations[prop] = v;
      reasons.push(prop);
    }
  }
  const blend = clean(s['mix-blend-mode']);
  if (blend && blend !== 'normal') {
    declarations['mix-blend-mode'] = blend;
    reasons.push('mix-blend-mode');
  }
  // Framer <img> boxes crop via object-fit; Elementor's image widget has no
  // object-fit control (custom dimensions only set the box) - without this
  // the intrinsic aspect wins and logo/media strips grow taller than source.
  const fit = clean(s['object-fit']);
  // 'fill' is the initial value on EVERY element - never a real crop.
  if (fit === 'cover' || fit === 'contain') {
    declarations['object-fit'] = fit;
    reasons.push('object-fit');
    // The crop anchor matters as much as the fit (avatar heads anchored at
    // 50% 0%): without it the widget centers the crop and faces shift.
    const pos = clean(s['object-position']);
    if (pos && pos !== '50% 50%') {
      declarations['object-position'] = pos;
      reasons.push('object-position');
    }
  }
  const family = clean(s['font-family']);
  if (family && SYSTEM_FONT.test(family)) {
    declarations['font-family'] = family;
    reasons.push('system-font');
  }
  const background = clean(s['background-image']);
  const clip = clean(s['background-clip'] || s['-webkit-background-clip']);
  if (clip === 'text' && /gradient\(/i.test(background)) {
    declarations['background-image'] = background;
    declarations['-webkit-background-clip'] = 'text';
    declarations['background-clip'] = 'text';
    declarations['color'] = 'transparent';
    reasons.push('gradient-text');
  }
  return { declarations, reasons };
}

/**
 * Stylesheet for all recorded entries.
 * @param {Array<{className: string, declarations: Record<string,string>, hoverAncestorClassName?: string, relation?: string, combined?: boolean}>} entries
 *   An entry with `hoverAncestorClassName` restyles the target only while the
 *   trigger element carries that class and is hovered (ancestor/group hover has no
 *   Elementor control); `relation: 'sibling'` uses the general-sibling combinator
 *   (works for source `~` and `+`), anything else the descendant combinator.
 *   `combined: true` additionally requires the target itself hovered (source
 *   `.card:hover .btn:hover`). Without the class the rule applies unconditionally.
 * @returns {string}
 */
export function buildResidualCss(entries) {
  const blocks = [];
  const forceImportant = new Set(['font-family', 'background-clip', '-webkit-background-clip', 'background-size', 'object-fit', 'object-position']);
  for (const entry of entries || []) {
    const decls = Object.entries(entry.declarations || {}).filter(([, v]) => v !== '');
    if (!decls.length) continue;
    // Font and gradient-text declarations lose against Elementor's generated
    // `.elementor-element` rules without !important; the other properties do not
    // collide and stay unmarked. Object-fit box pins must win over the image
    // widget's intrinsic sizing as well.
    const boxPin = (entry.reasons || []).includes('object-fit-box');
    const lines = decls.map(([k, v]) => `  ${k}: ${v}${forceImportant.has(k) || boxPin ? ' !important' : ''};`);
    const pseudoSuffix = entry.pseudo === 'before' ? '::before' : entry.pseudo === 'after' ? '::after' : '';
    const selector = (entry.hoverAncestorClassName
      ? `.${entry.hoverAncestorClassName}:hover ${entry.relation === 'sibling' ? '~ ' : ''}.${entry.className}${entry.combined ? ':hover' : ''}`
      : `.${entry.className}`) + (entry.descendant ? ` ${entry.descendant}` : '') + pseudoSuffix;
    const block = `${selector} {\n${lines.join('\n')}\n}`;
    blocks.push(entry.media ? `@media (${entry.media}) {\n${block.split('\n').map((l) => '  ' + l).join('\n')}\n}` : block);
  }
  return blocks.length
    ? `/* Residual CSS - not expressible in Elementor V3 controls. Enqueue after the theme styles. */\n${blocks.join('\n')}\n`
    : '';
}

export const residualClassName = (idx) => `h2e-r-${idx}`;
export const ancestorHoverClassName = (idx) => `h2e-a-${idx}`;

/**
 * True when a sibling-relation residual rule can never match in the generated
 * tree because trigger and target ended up under different parents (the
 * generator restructured the source siblings). Unknown parents (swallowed
 * nodes) return false - those rules stay, only proven mismatches drop.
 * @param {{relation?: string, ancestorIndex?: number, treeIndex?: number}} entry
 * @param {Map<number, number>} parentByTreeIndex generated parent tree index per built node
 */
export function siblingRelationMismatch(entry, parentByTreeIndex) {
  if (!entry || entry.relation !== 'sibling') return false;
  const a = parentByTreeIndex?.get(entry.ancestorIndex);
  const t = parentByTreeIndex?.get(entry.treeIndex);
  return a !== undefined && t !== undefined && a !== t;
}

/**
 * Declarations for an ancestor-hover rule from a captured computed diff
 * (hover values only); transition longhands ride along so the change animates
 * like the source. Unknown or empty values are dropped, never invented.
 * @param {Record<string,string>} diff
 * @returns {Record<string,string>}
 */
export function ancestorHoverDeclarations(diff) {
  const out = {};
  for (const [k, v] of Object.entries(diff || {})) {
    if (!/^-?[a-z][a-z-]*$/i.test(k)) continue;
    const value = typeof v === 'string' ? v.trim() : '';
    if (value) out[k] = value;
  }
  return out;
}
