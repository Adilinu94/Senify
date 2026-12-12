/**
 * Inline <svg> icon fixup for text HTML (pipeline Runde 34).
 *
 * Capture folds descendant <svg> elements into the parent node's html
 * without width/height/viewBox attributes, and sprite glyphs arrive as
 * <use href="#id"> fragment references. On the WordPress page both break:
 * the svg renders at the 300x150 browser default (golfclub CTA arrows
 * inflated every entry card by ~287px) and the <use> resolves to nothing
 * because the sprite definition never left the source page.
 *
 * fixInlineSvgIcons(html, {svgSize, symbols, onUnresolved, idSuffix})
 *   svgSize: measured {w,h} of the first svg in the node's subtree
 *            (capture svgRect sample); applied to svgs lacking dimensions.
 *   symbols: {id: {viewBox, html}} sprite definitions from the capture.
 *   onUnresolved(id): called once per unresolvable <use> id.
 *   idSuffix: uniquifies locally defined ids (clipPath/mask/gradient)
 *             per svg occurrence - see uniquifySvgIds.
 * Pure string transform, no DOM.
 */

/**
 * Rename every id DEFINED in the svg string (id="...") plus the
 * references to it (url(#...), href="#...") with a `-suffix` tail.
 * References to ids not defined in the string stay untouched.
 *
 * Why: Framer breakpoint variants repeat the identical svg markup
 * (same clip/mask ids) in several widget copies, only one visible per
 * breakpoint. Browsers resolve url(#id) to the FIRST match in the
 * document - a copy hidden by a variant wrapper (display:none) makes
 * the reference fail and the clip/mask silently drops (Chocolate flag
 * icons rendered rectangular instead of circular, 12.12.2026). Unique
 * ids per emitted instance keep every visible copy self-contained.
 */
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function uniquifySvgIds(svg, suffix) {
  if (!svg || !suffix || !/<svg\b/i.test(svg)) return svg;
  const ids = new Set();
  for (const m of svg.matchAll(/\bid\s*=\s*"([^"]+)"/gi)) ids.add(m[1]);
  for (const m of svg.matchAll(/\bid\s*=\s*'([^']+)'/gi)) ids.add(m[1]);
  if (!ids.size) return svg;
  let out = svg;
  // Longest first so a prefix id cannot shadow a longer one.
  for (const id of [...ids].sort((a, b) => b.length - a.length)) {
    const nid = `${id}-${suffix}`;
    const e = escapeRegExp(id);
    out = out.replace(new RegExp(`(\\bid\\s*=\\s*")${e}(")`, 'gi'), (m, p1, p2) => `${p1}${nid}${p2}`);
    out = out.replace(new RegExp(`(\\bid\\s*=\\s*')${e}(')`, 'gi'), (m, p1, p2) => `${p1}${nid}${p2}`);
    out = out.replace(new RegExp(`url\\(\\s*(['"]?)#${e}\\1\\s*\\)`, 'gi'), () => `url(#${nid})`);
    out = out.replace(new RegExp(`((?:xlink:href|href)\\s*=\\s*")#${e}(")`, 'gi'), (m, p1, p2) => `${p1}#${nid}${p2}`);
    out = out.replace(new RegExp(`((?:xlink:href|href)\\s*=\\s*')#${e}(')`, 'gi'), (m, p1, p2) => `${p1}#${nid}${p2}`);
  }
  return out;
}
export function fixInlineSvgIcons(html, {svgSize = null, symbols = {}, onUnresolved = null, idSuffix = null} = {}) {
  if (!html || !/<svg\b/i.test(html)) return html;
  let svgOcc = 0;
  return html.replace(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/gi, (m, attrs, inner) => {
    let a = attrs, body = inner;
    const useM = body.match(/^\s*<use\b[^>]*(?:href|xlink:href)="#([^"]+)"[^>]*>\s*<\/use>\s*$/i)
      || body.match(/^\s*<use\b[^>]*(?:href|xlink:href)="#([^"]+)"[^>]*\/>\s*$/i);
    if (useM) {
      const sym = symbols[useM[1]];
      if (sym) {
        body = sym.html;
        if (!/\bviewBox\s*=/i.test(a) && sym.viewBox) a += ` viewBox="${sym.viewBox}"`;
      } else if (onUnresolved) {
        onUnresolved(useM[1]);
      }
    }
    if (svgSize) {
      if (!/\bwidth\s*=/i.test(a)) a += ` width="${Math.round(svgSize.w * 100) / 100}"`;
      if (!/\bheight\s*=/i.test(a)) a += ` height="${Math.round(svgSize.h * 100) / 100}"`;
    }
    const one = `<svg${a}>${body}</svg>`;
    return idSuffix ? uniquifySvgIds(one, `${idSuffix}-${svgOcc++}`) : one;
  });
}
