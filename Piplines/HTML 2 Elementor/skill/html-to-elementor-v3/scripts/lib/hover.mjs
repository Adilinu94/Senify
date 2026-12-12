/**
 * Hover capture helpers.
 *
 * `:hover` cannot be triggered from script, so every stylesheet rule whose
 * last compound selector carries `:hover` is copied with `:hover` replaced by
 * an attribute. Setting that attribute on one element at a time (with
 * transitions switched off) yields the element's computed hover style; the
 * diff against its normal style is what the generator maps to Elementor's
 * hover controls. Hover that restyles a descendant (Tailwind `group-hover:`)
 * has no Elementor control; those rules are captured separately
 * (`rewriteAncestorHoverSelector`) and emitted as residual CSS keyed to the
 * ancestor element (`.h2e-a-<idx>:hover .h2e-r-<idx>`).
 *
 * Ported from Ai2Kit (@ai2kit/engine capture/hover.ts and util/units.ts,
 * GPL-2.0-or-later), adapted to this pipeline's plain-JS style.
 */

export const HOVER_ATTR = 'data-h2e-hover';

/** Properties read in the hover state. */
export const HOVER_PROPS = [
  'color',
  'background-color',
  'background-image',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'box-shadow',
  'transform',
  'opacity',
  'text-decoration-line',
  'filter',
];

/** Longhands recorded next to a non-empty hover diff. */
export const TRANSITION_PROPS = [
  'transition-property',
  'transition-duration',
  'transition-timing-function',
];

const COMBINATOR = /[\s>+~]/;

/** Split on a separator that is not nested inside parentheses or brackets. */
export function splitTopLevel(input, sep = ',') {
  const out = [];
  let depth = 0, cur = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\\') { cur += ch + (input[i + 1] ?? ''); i++; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Index just past the last top-level combinator, i.e. where the last compound starts. */
function lastCompoundStart(sel) {
  let depth = 0, start = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === '\\') i++;
    else if (depth === 0 && COMBINATOR.test(ch)) start = i + 1;
  }
  return start;
}

/**
 * Selector prefix up to and including the compound that carries `:hover`
 * (attribute-free). The trigger element must match exactly this - for
 * `.card:hover h2 a` that is `.card`, not the whole `.card h2` chain.
 */
export function hoverPrefixOf(head) {
  const s = String(head || '');
  const hi = s.indexOf(':hover');
  if (hi < 0) return s.replace(/[\s>+~]+$/, '').trim();
  let depth = 0, end = s.length;
  for (let i = hi + 6; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === '\\') i++;
    else if (depth === 0 && COMBINATOR.test(ch)) { end = i; break; }
  }
  return s.slice(0, end).replace(/:hover(?![-\w])/g, '').replace(/[\s>+~]+$/, '').trim();
}

/**
 * Rewrite one selector so the element in its last compound matches
 * `[data-h2e-hover]` instead of `:hover`. Returns null when `:hover` is not in
 * the last compound (a descendant or sibling of the hovered element changes),
 * or when the selector is only `:hover`.
 */
export function rewriteHoverSelector(selector, attr = HOVER_ATTR) {
  const sel = String(selector || '').trim();
  if (!sel.includes(':hover')) return null;
  const start = lastCompoundStart(sel);
  const head = sel.slice(0, start);
  const last = sel.slice(start);
  if (head.includes(':hover') || !/:hover(?![-\w])/.test(last)) return null;
  const replaced = last.replace(/:hover(?![-\w])/g, `[${attr}]`);
  if (replaced === `[${attr}]`) return null;
  return head + replaced;
}

/**
 * Ancestor-hover variant: `:hover` sits in a compound BEFORE the last one
 * (`.card:hover .title`, Tailwind `group-hover:`), so the attribute goes on
 * the ancestor compound and the last compound stays the target. When the
 * last compound also carries `:hover` (`.card:hover .btn:hover`) both
 * attributes are rewritten and `combined` is set - the capture must hover
 * ancestor and target at once, and the residual selector needs `:hover` on
 * the target too. Returns null when `:hover` is absent or in only one
 * compound. `base` is the selector with the attribute removed (the target
 * selector to query); `hoverPrefix` is the attribute-free ancestor part the
 * trigger element must match; `relation` is 'sibling' for ~/+ combinators.
 */
export function rewriteAncestorHoverSelector(selector, attr = HOVER_ATTR) {
  const sel = String(selector || '').trim();
  if (!sel.includes(':hover')) return null;
  const start = lastCompoundStart(sel);
  if (start === 0) return null; // single compound: self hover
  const head = sel.slice(0, start);
  const last = sel.slice(start);
  if (!head.includes(':hover')) return null;
  const combined = /:hover(?![-\w])/.test(last);
  const rewritten = head.replace(/:hover(?![-\w])/g, `[${attr}]`) + last.replace(/:hover(?![-\w])/g, `[${attr}]`);
  // Combinator before the target compound: ~/+ make the trigger a preceding
  // sibling of the target instead of an ancestor (residual selector differs).
  let i = start - 1;
  while (i >= 0 && /\s/.test(sel[i])) i--;
  const relation = i >= 0 && (sel[i] === '~' || sel[i] === '+') ? 'sibling' : 'descendant';
  return {
    selector: rewritten,
    base: baseSelector(rewritten, attr).trim(),
    hoverPrefix: hoverPrefixOf(head),
    relation,
    combined,
  };
}

/** The `transform` declaration value of a rule body (cssText), or null. */
export function authoredTransformOf(body) {
  const m = String(body || '').match(/(?:^|;)\s*transform\s*:\s*([^;]+)/i);
  return m ? m[1].trim() : null;
}

/**
 * Parse an authored transform that consists solely of translate functions
 * with px/% values (`translate(-50%, -50%)`, `translateX(10px)`,
 * `translateY(-25%)`). Returns null for anything else (rotate/scale/var/
 * calc/mixed functions) - the computed matrix stays the fallback then.
 * @returns {{x?: {value: number, unit: string}, y?: {value: number, unit: string}}|null}
 */
export function parseAuthoredTranslate(value) {
  const s = String(value || '').trim();
  if (!s || s === 'none') return null;
  const fn = /translate(X|Y)?\(([^)]*)\)/g;
  const out = {};
  let consumed = '';
  let m;
  const parseVal = (raw) => {
    const v = raw.trim();
    if (v === '0') return {value: 0, unit: 'px'};
    const mm = v.match(/^(-?[\d.]+)(px|%)$/);
    return mm ? {value: parseFloat(mm[1]), unit: mm[2]} : null;
  };
  while ((m = fn.exec(s))) {
    consumed += m[0];
    const args = m[2].split(',').map((a) => a.trim()).filter(Boolean);
    if (m[1] === 'X') { const p = args.length === 1 && parseVal(args[0]); if (!p) return null; out.x = p; }
    else if (m[1] === 'Y') { const p = args.length === 1 && parseVal(args[0]); if (!p) return null; out.y = p; }
    else {
      if (args.length < 1 || args.length > 2) return null;
      const px = parseVal(args[0]);
      const py = args.length === 2 ? parseVal(args[1]) : {value: 0, unit: 'px'};
      if (!px || !py) return null;
      out.x = px; out.y = py;
    }
  }
  if (!consumed || consumed.replace(/\s+/g, '') !== s.replace(/\s+/g, '')) return null;
  return Object.keys(out).length ? out : null;
}

/** The selector with the hover attribute removed: which elements a rule can apply to. */
export function baseSelector(rewritten, attr = HOVER_ATTR) {
  return String(rewritten || '').split(`[${attr}]`).join('');
}

/**
 * Resolve a nested rule's selector against its parent (CSS nesting, used by
 * Tailwind v4 and Framer's generated sheets).
 */
export function nestSelector(child, parent) {
  if (!parent) return child;
  const parents = splitTopLevel(parent);
  return splitTopLevel(child)
    .flatMap((c) => parents.map((p) => (c.includes('&') ? c.split('&').join(`:is(${p})`) : `:is(${p}) ${c}`)))
    .join(', ');
}

/**
 * A computed transform as translate (px) / rotate (deg) / scale numbers.
 * `none` is the identity; skewed or 3D matrices return null.
 */
export function matrixParts(value) {
  const s = String(value ?? '').trim();
  if (s === 'none') return {x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1};
  const m = s.match(/^matrix\(([^)]+)\)$/);
  if (!m) return null;
  const n = m[1].split(',').map((x) => parseFloat(x));
  if (n.length !== 6 || n.some((x) => Number.isNaN(x))) return null;
  const [a, b, c, d, e, f] = n;
  if (Math.abs(a * c + b * d) > 1e-4) return null; // Skew.
  const sx = Math.sqrt(a * a + b * b);
  const sy = (a * d - b * c) / (sx || 1);
  return {x: e, y: f, rotate: (Math.atan2(b, a) * 180) / Math.PI, scaleX: sx, scaleY: sy};
}

/** Seconds from a computed `transition-duration` list (its first non-zero value), or null. */
export function transitionSeconds(value) {
  for (const part of String(value ?? '').split(',')) {
    const m = part.trim().match(/^([\d.]+)(ms|s)$/);
    if (!m) continue;
    const sec = m[2] === 'ms' ? parseFloat(m[1]) / 1000 : parseFloat(m[1]);
    if (sec > 0) return Math.round(sec * 1000) / 1000;
  }
  return null;
}

/** Only the properties that actually changed, plus the transition longhands. */
export function hoverDiff(normal, hover, props = HOVER_PROPS) {
  const out = {};
  for (const p of props) if (hover[p] !== normal[p]) out[p] = hover[p];
  if (!Object.keys(out).length) return null;
  for (const p of TRANSITION_PROPS) if (normal[p]) out[p] = normal[p];
  return out;
}
