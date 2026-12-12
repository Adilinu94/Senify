/**
 * Tile-by-tile diff classification for screenshot comparisons (shot-compare).
 *
 * Pixelmatch percentages alone are not a gate: halftone/photo resampling
 * and text AA dominate the count at identical geometry (chocolate
 * 390-s0 swung 4.87% -> 6.40% between rounds with every box exact).
 * This module therefore classifies every remaining diff REGION:
 *   - excluded rects (e.g. the Framer badge detected in the source DOM)
 *     are counted separately and never enter tiles;
 *   - hot tiles (>= hotPx differing pixels at threshold) are clustered
 *     into regions;
 *   - per region a grayscale shift search reports the best integer
 *     shift and its MAD improvement: SHIFT(dx,dy) when a real offset
 *     (>=25% improvement), AA when the mean absolute difference is low
 *     (subpixel/AA noise), otherwise UNRESOLVED for visual inspection.
 *
 * Inputs are PNG-shaped objects ({data: Uint8ClampedArray|Uint8Array,
 * width, height}); `diff` is the pixelmatch output RGBA buffer where a
 * differing pixel is exactly (255,0,0,255).
 */

const grayAt = (png, x, y) => {
  const i = (y * png.width + x) * 4;
  return (png.data[i] * 299 + png.data[i + 1] * 587 + png.data[i + 2] * 114) / 1000;
};

/**
 * @param {{width:number,height:number,data:ArrayLike<number>}} src
 * @param {{width:number,height:number,data:ArrayLike<number>}} tgt
 * @param {{width:number,height:number,data:ArrayLike<number>}} diff pixelmatch output
 * @param {{tile?:number,hotPx?:number,excludeRects?:Array<{x:number,y:number,w:number,h:number}>,shiftRange?:number}} [opts]
 */
export function classifyDiff(src, tgt, diff, opts = {}) {
  const {tile = 40, hotPx = 80, excludeRects = [], shiftRange = 4} = opts;
  const w = src.width, h = src.height;
  const inExcluded = (x, y) => excludeRects.some(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  const isDiff = (x, y) => {
    const i = (y * w + x) * 4;
    return diff.data[i] === 255 && diff.data[i + 1] === 0 && diff.data[i + 2] === 0;
  };
  let total = 0, excludedPx = 0;
  const tiles = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!isDiff(x, y)) continue;
    total++;
    if (inExcluded(x, y)) { excludedPx++; continue; }
    const k = Math.floor(x / tile) + ',' + Math.floor(y / tile);
    tiles.set(k, (tiles.get(k) || 0) + 1);
  }
  const hot = new Map([...tiles].filter(([, c]) => c >= hotPx));
  const seen = new Set();
  const regions = [];
  for (const k of hot.keys()) {
    if (seen.has(k)) continue;
    const stack = [k]; seen.add(k); const cells = [];
    while (stack.length) {
      const cur = stack.pop(); cells.push(cur);
      const [cx, cy] = cur.split(',').map(Number);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = (cx + dx) + ',' + (cy + dy);
        if (hot.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); }
      }
    }
    const xs = cells.map(c => Number(c.split(',')[0])), ys = cells.map(c => Number(c.split(',')[1]));
    const x0 = Math.max(0, Math.min(...xs) * tile - tile), x1 = Math.min(w, (Math.max(...xs) + 2) * tile);
    const y0 = Math.max(0, Math.min(...ys) * tile - tile), y1 = Math.min(h, (Math.max(...ys) + 2) * tile);
    const px = cells.reduce((s, c) => s + hot.get(c), 0);
    const madAt = (dx, dy) => {
      let sum = 0, cnt = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
        const sx = x + dx, sy = y + dy;
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
        if (inExcluded(x, y)) continue;
        sum += Math.abs(grayAt(src, sx, sy) - grayAt(tgt, x, y)); cnt++;
      }
      return cnt ? sum / cnt : 999;
    };
    const mad0 = madAt(0, 0);
    let best = {dx: 0, dy: 0, m: mad0};
    for (let dy = -shiftRange; dy <= shiftRange; dy++) for (let dx = -shiftRange; dx <= shiftRange; dx++) {
      const m = madAt(dx, dy);
      if (m < best.m) best = {dx, dy, m};
    }
    const improvPct = mad0 > 0 ? Math.round((1 - best.m / mad0) * 100) : 0;
    let cls;
    if ((best.dx !== 0 || best.dy !== 0) && improvPct >= 25) cls = `SHIFT(${best.dx},${best.dy})`;
    // AA threshold 30: large/bold text edges reach MAD 20-30 from pure
    // antialiasing (390-s5/s7 heading crops, visually verified r71),
    // while missing-element regions measure 40+ (badge pill 38-53,
    // garbage layout 140). SHIFT wins first when a real offset aligns.
    else if (mad0 < 30) cls = 'AA';
    else cls = 'UNRESOLVED';
    regions.push({
      box: [x0, y0, x1, y1], tiles: cells.length, diffPx: px,
      mad0: Math.round(mad0 * 10) / 10, bestShift: [best.dx, best.dy], improvPct, cls,
    });
  }
  regions.sort((p, q) => q.diffPx - p.diffPx);
  return {total, excludedPx, regions};
}
