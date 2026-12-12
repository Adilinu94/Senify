/**
 * Stable override keys for agent-assisted per-node fixes (project.json
 * "overrides"): legacy keys are tree indices, which shift silently on
 * every re-capture (chocolate title override 603 -> 667 after the
 * r49 re-capture). A hash key survives re-captures as long as the
 * node's identity does not change.
 *
 * Key forms:
 *   "<treeIndex>"   legacy index key (exact node)
 *   "#<hash10>"     signature hash (see overrideHash): tag, first
 *                   class, normalized text prefix, parent + grandparent
 *                   first classes. Variant copies usually differ in the
 *                   ancestor classes; if several nodes still share the
 *                   hash, the override applies to all of them and the
 *                   build report records every hit.
 */
import {createHash} from 'node:crypto';

const normText = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
const firstClass = (node) => String(node?.attrs?.class || '').split(/\s+/).filter(Boolean)[0] || '';

export function nodeSignature(tree, idx) {
  const n = tree[idx];
  if (!n) return '';
  const p1 = Number.isInteger(n.parent) ? tree[n.parent] : null;
  const p2 = p1 && Number.isInteger(p1.parent) ? tree[p1.parent] : null;
  return [n.tag || '', firstClass(n), normText(n.text), firstClass(p1), firstClass(p2)].join('|');
}

export function overrideHash(tree, idx) {
  return createHash('sha256').update(nodeSignature(tree, idx)).digest('hex').slice(0, 10);
}

/** Map signature hash -> [treeIndices] for the whole inventory tree. */
export function buildOverrideIndex(tree) {
  const map = new Map();
  for (let i = 0; i < (tree || []).length; i++) {
    const h = overrideHash(tree, i);
    if (!map.has(h)) map.set(h, []);
    map.get(h).push(i);
  }
  return map;
}

const isIndexKey = (key) => /^\d+$/.test(String(key));

/**
 * Resolve one override key against the tree.
 * @returns {{indices: number[], via: 'index'|'hash'|null}}
 */
export function resolveOverrideKey(key, tree, indexMap = null) {
  const k = String(key);
  if (isIndexKey(k)) {
    const idx = Number(k);
    return {indices: idx >= 0 && idx < (tree || []).length ? [idx] : [], via: 'index'};
  }
  const hash = k.startsWith('#') ? k.slice(1) : k;
  const map = indexMap || buildOverrideIndex(tree);
  return {indices: map.get(hash) || [], via: 'hash'};
}

/** All non-index override keys that match no node (stale after re-capture). */
export function unmatchedOverrideKeys(overrides, tree, indexMap = null) {
  const out = [];
  for (const key of Object.keys(overrides || {})) {
    if (isIndexKey(key)) continue;
    if (!resolveOverrideKey(key, tree, indexMap).indices.length) out.push(key);
  }
  return out;
}
