/**
 * Whitespace at the very end of a block's inline HTML.
 *
 * Framer exports links like `<a>Pricing </a>` (trailing space inside the
 * anchor, before `</p>`). The space is invisible in normal flow, but it is
 * NOT neutral for measurement: the source Range rect includes the space
 * advance, the Elementor copy collapses it - a phantom ~4px width delta
 * per footer link (measured r72: Pricing 54.25 vs 50.0, glyphs identical
 * via canvas, "About" without trailing space delta 0).
 *
 * Strip trailing ASCII whitespace only when it sits at the end of the
 * fragment, optionally before closing inline tags followed by closing
 * block tags. Mid-sentence spaces before following content stay untouched,
 * as do non-breaking spaces (explicit separators).
 */

const INLINE_CLOSE = '(?:<\\/(?:a|span|em|strong|b|i|small|code|abbr|mark|sub|sup|u|s)>)';
const BLOCK_CLOSE = '(?:<\\/(?:p|div|h[1-6]|li|dt|dd|summary|button|section|article)>)';
const COMMENT = '(?:<!--[\\s\\S]*?-->)';
// Trailing whitespace whose remainder is only closers/comments to the end
// of the fragment (Framer comment markers `<!--/$-->` included).
const END_RE = new RegExp('[ \\t\\r\\n]+(?=(?:' + INLINE_CLOSE + '|' + BLOCK_CLOSE + '|' + COMMENT + '|[ \\t\\r\\n])*$)', 'i');
const TAIL_RE = /[ \t\r\n]+$/;

export function stripBlockEndWhitespace(html) {
  if (typeof html !== 'string' || !html) return html;
  return html.replace(END_RE, '').replace(TAIL_RE, '');
}
