/**
 * Color clustering for the Global Kit.
 *
 * Ported from Ai2Kit (@ai2kit/engine tokens/tokens.ts, GPL-2.0-or-later).
 * The token extractor used to keep every distinct hex above an occurrence
 * floor, which turns one visual color into several kit tokens (#F8FAFC,
 * #F9FAFB, #F8F9FB). Clustering merges shades below a CIE76 threshold and
 * keeps the heaviest shade as the representative.
 *
 * Binding stays exact: the emitter must only map an element to a global when
 * the color distance is < 1 (see color.mjs header). Clustering is for the kit
 * proposal, not for rewriting arbitrary styles.
 */

import {deltaE, parseColor} from './color.mjs';

const round = (n) => Math.round(n * 100) / 100;

/**
 * @param {Array<{hex: string, weight: number, role?: string}>} uses
 * @param {{threshold?: number}} [options] CIE76 merge threshold (default 3).
 * @returns {Array<{hex: string, weight: number, roles: Record<string, number>, members: Array<{hex: string, weight: number}>}>}
 */
export function clusterColors(uses, {threshold = 3} = {}) {
  if (!(threshold > 0)) throw new Error('clusterColors: threshold must be > 0');
  if (!Array.isArray(uses) || !uses.length) return [];

  const byHex = new Map();
  for (const use of uses) {
    if (!use || typeof use.hex !== 'string' || !(use.weight > 0)) continue;
    if (!parseColor(use.hex)) continue;
    const entry = byHex.get(use.hex) || {hex: use.hex, weight: 0, roles: {}, members: []};
    entry.weight += use.weight;
    const role = use.role || 'other';
    entry.roles[role] = (entry.roles[role] || 0) + use.weight;
    byHex.set(use.hex, entry);
  }

  // Heaviest first so the representative is the shade the design actually uses.
  const merged = [...byHex.values()].sort((a, b) => b.weight - a.weight || a.hex.localeCompare(b.hex));
  const clusters = [];
  for (const m of merged) {
    const rgba = parseColor(m.hex);
    const hit = clusters.find((k) => deltaE(k.rgba, rgba) < threshold);
    const target = hit || {hex: m.hex, rgba, weight: 0, roles: {}, members: []};
    if (!hit) clusters.push(target);
    target.weight += m.weight;
    for (const [role, weight] of Object.entries(m.roles)) target.roles[role] = (target.roles[role] || 0) + weight;
    target.members.push({hex: m.hex, weight: m.weight});
  }

  return clusters
    .sort((a, b) => b.weight - a.weight || a.hex.localeCompare(b.hex))
    .map((c) => ({
      hex: c.hex,
      weight: round(c.weight),
      roles: Object.fromEntries(Object.entries(c.roles).map(([k, v]) => [k, round(v)])),
      members: c.members,
    }));
}
