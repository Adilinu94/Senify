/**
 * Nav partition rules (pure, extracted from build-v3-tree.mjs r72):
 * direction-node selection, CTA-split grouping, partition flex emission.
 * All tree/sample access is injected ({tree, actOf, repWidth, pxVal}) so
 * the rules are unit-testable without the monolith.
 */

export function countNavLinks(idx, tree) {
  let c = 0;
  const rec = (i) => {
    const n = tree[i];
    if (!n) return;
    if (n.tag === 'a' && (n.text || '').trim()) c++;
    if (n.tag === 'li') c++;
    for (const ch of n.children || []) rec(ch);
  };
  rec(idx);
  return c;
}

/**
 * Direction node for a nav root: widest link coverage first (>=80% of the
 * root's links, >=2), deepest on ties; fallback = root itself. Counts
 * <a> text links AND <li> (historical quirk of the original inline code -
 * preserved verbatim).
 */
export function pickNavDirectionNode(root, {tree, actOf}) {
  const totalLinks = countNavLinks(root, tree);
  let dirNode = root, dirDepth = -1, dirCount = -1;
  const recD = (idx, depth) => {
    const n = tree[idx];
    if (!n) return;
    const disp = actOf(idx, 'desktop')['display'] || '';
    if (disp.startsWith('flex') || disp.startsWith('inline-flex')) {
      const c = countNavLinks(idx, tree);
      if (c >= 2 && c >= Math.ceil(totalLinks * 0.8) && (c > dirCount || (c === dirCount && depth > dirDepth))) {
        dirNode = idx; dirDepth = depth; dirCount = c;
      }
    }
    for (const ch of n.children || []) recD(ch, depth + 1);
  };
  recD(root, 0);
  return {dirNode, depth: dirDepth, count: dirCount, total: totalLinks};
}

export function linkIdxsOf(idx, tree) {
  const out = [];
  const rec = (j) => {
    const n = tree[j];
    if (!n) return;
    if (n.tag === 'a' && (n.text || '').trim()) out.push(j);
    for (const k of n.children || []) rec(k);
  };
  rec(idx);
  return out;
}

export function countLinks(idx, tree) {
  return linkIdxsOf(idx, tree).length;
}

/**
 * CTA-split grouping: a group partitions child by child when it mixes
 * plain text links with a pill CTA (a direct child subtree holding a
 * single link whose anchor carries vertical padding/border in any
 * measured group). Returns true when >=1 CTA child and >=2 plain links.
 */
export function isCtaSplitGroup(i, {tree, actOf, repWidth, pxVal}) {
  const kids = tree[i]?.children || [];
  if (kids.length < 2) return false;
  const chromeOf = (aIdx) => {
    for (const g of ['desktop', 'tablet', 'mobile']) {
      if (repWidth[g] < 0) continue;
      const a = actOf(aIdx, g);
      if ((pxVal(a['padding-top']) ?? 0) > 0 || (pxVal(a['border-top-width']) ?? 0) > 0) return true;
    }
    return false;
  };
  let plain = 0, cta = 0;
  for (const c of kids) {
    const ls = linkIdxsOf(c, tree);
    if (ls.length === 1 && chromeOf(ls[0])) cta++;
    else plain += ls.length;
  }
  return cta >= 1 && plain >= 2;
}

/**
 * Justify/align patch for partition wraps + nav root (container-builder
 * parity): maps authored justify-content/align-items from baseGroup
 * onward, skipping unmeasured groups, 'normal', invalid values and
 * repeats of the inherited value. Returns a settings patch object.
 */
export function partitionFlexPatch(nodeIdx, baseGroup, {actOf, repWidth}) {
  const patch = {};
  const jcMapW = {start: 'flex-start', 'flow-start': 'flex-start', left: 'flex-start', end: 'flex-end', 'flow-end': 'flex-end', right: 'flex-end'};
  const aiMapW = {start: 'flex-start', 'flow-start': 'flex-start', end: 'flex-end', 'flow-end': 'flex-end'};
  const seq = ['desktop', 'tablet', 'mobile'];
  for (const kind of ['justify', 'align']) {
    const prop = kind === 'justify' ? 'justify-content' : 'align-items';
    const map = kind === 'justify' ? jcMapW : aiMapW;
    const valid = kind === 'justify' ? ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'] : ['flex-start', 'center', 'flex-end', 'stretch'];
    const baseKey = kind === 'justify' ? 'flex_justify_content' : 'flex_align_items';
    const baseAt = seq.indexOf(baseGroup);
    let inherited = null;
    for (let gi = baseAt; gi < seq.length; gi++) {
      const g = seq[gi];
      if (repWidth[g] < 0) continue;
      const raw = actOf(nodeIdx, g)[prop];
      if (!raw || raw === 'normal') continue;
      const mapped = map[raw] || raw;
      if (!valid.includes(mapped) || mapped === inherited) continue;
      patch[gi === baseAt ? baseKey : `${baseKey}_${g}`] = mapped;
      inherited = mapped;
    }
  }
  return patch;
}
