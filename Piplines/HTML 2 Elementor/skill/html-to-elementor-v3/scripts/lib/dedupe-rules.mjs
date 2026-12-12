/**
 * Variant dedupe rules (pure, extracted from build-v3-tree.mjs r72):
 * responsive-variant dedup over the inventory tree and rolling-text
 * dedup over the built element tree. Tree/sample access is injected;
 * mutations (children filter, parent=-2, el.elements) happen exactly as
 * the inline passes did - callbacks replace report pushes.
 */

const GROUPS = ['desktop', 'tablet', 'mobile'];

/** True when a jointly measured rect pair overlaps >50% of the smaller
 *  area at any group (identical siblings at distinct rects are layout
 *  cells, not variant copies). */
export function rectsOverlapVariant(a, b, {sampleAt}) {
  for (const g of GROUPS) {
    const ra = sampleAt(a, g)?.rect, rb = sampleAt(b, g)?.rect;
    if (!ra || !rb || !(ra.w > 0) || !(rb.w > 0)) continue;
    const ix = Math.max(0, Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x));
    const iy = Math.max(0, Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y));
    const inter = ix * iy;
    if (inter > 0.5 * Math.min(ra.w * ra.h, rb.w * rb.h)) return true;
  }
  return false;
}

/**
 * Responsive-variant dedup: keep the first copy per visibility group
 * (same content signature + same visible groups); detach later identical
 * copies that also rect-overlap the kept one. Mutates tree children /
 * parent=-2 like the original pass. Returns detached count.
 */
export function dedupeResponsiveVariants(tree, {actOf, sampleAt, repWidth}) {
  let dropped = 0;
  const visGroups = idx => GROUPS.filter(g => repWidth[g] >= 0 && actOf(idx, g)['display'] !== 'none');
  const sigOf = idx => {
    const n = tree[idx];
    return `${n.tag}|${String(n.text || '').replace(/\s+/g, ' ').trim().slice(0, 200)}|${(n.children || []).length}`;
  };
  const byParent = new Map();
  tree.forEach((n, i) => {
    if (n.parent !== null && n.parent !== undefined) {
      if (!byParent.has(n.parent)) byParent.set(n.parent, []);
      byParent.get(n.parent).push(i);
    }
  });
  for (const [parent, children] of byParent) {
    const groups = new Map();
    for (const c of children) {
      const s = sigOf(c);
      if (!groups.has(s)) groups.set(s, []);
      groups.get(s).push(c);
    }
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const keptByVisibility = new Map();
      for (const m of members) {
        const visKey = visGroups(m).join(',');
        const kept = keptByVisibility.get(visKey);
        if (kept !== undefined && rectsOverlapVariant(kept, m, {sampleAt})) {
          tree[parent].children = (tree[parent].children || []).filter(x => x !== m);
          tree[m].parent = -2;
          dropped++;
        } else if (kept === undefined) {
          keptByVisibility.set(visKey, m);
        }
      }
    }
  }
  return dropped;
}

const normTxtR = (v) => String(v || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;?|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();

/** Signature of a small text-only built subtree (rolling-text copies):
 *  <=8 elements, no media/interactive widgets, exactly one text. */
export function rollSignature(el) {
  let texts = 0, sig = null, bad = false, count = 0;
  const rec = (n) => {
    if (bad) return;
    count++;
    const wt = n.widgetType || '';
    if (['image', 'video', 'nav-menu', 'form', 'icon-list', 'icon'].includes(wt)) { bad = true; return; }
    if (wt === 'heading' || wt === 'text-editor') {
      const t = normTxtR(n.settings?.editor || n.settings?.title || n.settings?.text || '');
      if (t) { texts++; sig = t; }
    }
    if (wt === 'button') {
      const t = normTxtR(n.settings?.text || '');
      if (t) { texts++; sig = t; }
    }
    for (const c of n.elements || []) rec(c);
  };
  rec(el);
  if (bad || count > 8 || texts !== 1 || !sig || sig.length < 2) return null;
  return sig;
}

/** Breakpoint-variant protection: hide_*-carrying or ssr-variant elements
 *  are never rolling-text duplicates (they serve other breakpoints). */
export function isHideCarrying(el) {
  return !!el?.settings && ('hide_desktop' in el.settings || 'hide_tablet' in el.settings || 'hide_mobile' in el.settings
    || String(el.settings.css_classes || el.settings._css_classes || '').includes('ssr-variant'));
}

/**
 * Rolling-text dedup over the built tree: drop consecutive siblings with
 * identical signatures unless either side carries hide_* / ssr-variant.
 * onDrop(el, sig) fires per drop. Returns dropped count.
 */
export function dedupeRollingText(topLevel, {onDrop} = {}) {
  let dropped = 0;
  const visited = new Set();
  const dedupeRoll = (el) => {
    if (!el || visited.has(el)) return;
    visited.add(el);
    const kids = el.elements || [];
    if (kids.length > 1) {
      const kept = [];
      let prevSig = null, prevEl = null;
      for (const c of kids) {
        const sig = rollSignature(c);
        if (sig && prevSig === sig && !isHideCarrying(c) && !isHideCarrying(prevEl)) {
          dropped++;
          if (onDrop) onDrop(c, sig);
          continue;
        }
        kept.push(c);
        prevSig = sig;
        prevEl = c;
      }
      if (kept.length !== kids.length) el.elements = kept;
    }
    for (const c of el.elements || []) dedupeRoll(c);
  };
  for (const r of topLevel || []) dedupeRoll(r);
  return dropped;
}
