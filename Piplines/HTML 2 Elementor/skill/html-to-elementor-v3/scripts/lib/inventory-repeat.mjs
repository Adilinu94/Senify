/**
 * Repeat detection on the flat inventory tree.
 *
 * Ported from Ai2Kit (@ai2kit/engine recognize/repeat.ts, GPL-2.0-or-later).
 * Three or more siblings with the same structural signature (multiset
 * Jaccard >= 0.8, paths up to depth 3) are a card grid / feature list. The
 * report uses this to flag sections where a Loop Grid or a repeated widget
 * group is the honest structure; the generator itself stays flat.
 */

const DEFAULT_DEPTH = 3;
const DEFAULT_MIN_COUNT = 3;
const DEFAULT_SIMILARITY = 0.8;

/** Multiset of root-relative paths ("div>h3>span") up to `depth`. */
export function signature(tree, idx, depth = DEFAULT_DEPTH, prefix = '') {
  const node = tree[idx];
  if (!node) return [];
  const tag = node.tag || 'unknown';
  const self = prefix ? `${prefix}>${tag}` : tag;
  const out = [self];
  if (depth > 0) for (const c of node.children || []) out.push(...signature(tree, c, depth - 1, self));
  return out;
}

/** Multiset Jaccard similarity of two signatures. */
export function similarity(a, b) {
  const count = (xs) => {
    const m = new Map();
    for (const x of xs) m.set(x, (m.get(x) || 0) + 1);
    return m;
  };
  const ma = count(a);
  const mb = count(b);
  let inter = 0;
  let union = 0;
  for (const k of new Set([...ma.keys(), ...mb.keys()])) {
    inter += Math.min(ma.get(k) || 0, mb.get(k) || 0);
    union += Math.max(ma.get(k) || 0, mb.get(k) || 0);
  }
  return union ? inter / union : 0;
}

function subtreeSize(tree, idx) {
  let n = 1;
  for (const c of tree[idx]?.children || []) n += subtreeSize(tree, c);
  return n;
}

/**
 * @param {Array<{tag?: string, children?: number[]}>} tree Flat inventory tree.
 * @param {{minCount?: number, minSimilarity?: number, maxDepth?: number}} [options]
 * @returns {Array<{parent: number, tag: string, count: number, confidence: number, signature: string[], children: number[]}>}
 */
export function detectRepeats(tree, {
  minCount = DEFAULT_MIN_COUNT,
  minSimilarity = DEFAULT_SIMILARITY,
  maxDepth = DEFAULT_DEPTH,
} = {}) {
  if (!Array.isArray(tree) || !tree.length) return [];
  const out = [];

  for (let idx = 0; idx < tree.length; idx++) {
    const node = tree[idx];
    if (!node) continue;
    // A repeat needs at least three siblings that are themselves structured.
    // Plain text items (<li>text</li>) have no subtree and would flood the
    // report with list noise.
    const candidates = (node.children || []).filter((c) => tree[c] && subtreeSize(tree, c) >= 3);
    if (candidates.length < minCount) continue;

    const sigs = candidates.map((c) => signature(tree, c, maxDepth));
    let best = 0;
    let bestIdx = 0;
    sigs.forEach((s, i) => {
      const matches = sigs.filter((t) => similarity(s, t) >= minSimilarity).length;
      if (matches > best) {
        best = matches;
        bestIdx = i;
      }
    });
    if (best < minCount) continue;

    const members = candidates.filter((_, i) => similarity(sigs[i], sigs[bestIdx]) >= minSimilarity);
    out.push({
      parent: idx,
      tag: tree[candidates[bestIdx]]?.tag || 'unknown',
      count: best,
      confidence: Math.min(1, Math.round((best / candidates.length) * 100) / 100),
      signature: sigs[bestIdx].slice(0, 12),
      children: members,
    });
  }

  return out;
}
