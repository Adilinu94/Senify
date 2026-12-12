/**
 * Button chrome calculators (pure, extracted from build-v3-tree.mjs
 * compensateButtonIconPadding r72): pseudo-border padding shrink,
 * circled-icon compensation, stretch-to-row leftover distribution.
 * Call order in the builder (buttonChrome -> addDims -> compensate) is
 * unchanged; only the arithmetic lives here so it can be unit-tested.
 */

const round2 = (v) => Math.round(v * 100) / 100;

/** Shrink a text_padding object by border widths (pseudo overlay added no
 *  layout size - the native border would grow the box without this). */
export function shrinkPadByBorder(pad, widths) {
  return {
    ...pad,
    top: Math.max(0, (pad.top || 0) - (widths.top || 0)),
    bottom: Math.max(0, (pad.bottom || 0) - (widths.bottom || 0)),
    left: Math.max(0, (pad.left || 0) - (widths.left || 0)),
    right: Math.max(0, (pad.right || 0) - (widths.right || 0)),
    isLinked: false,
  };
}

/** Circled-icon compensation (Runde 30): only icon chrome >=28px and
 *  clearly taller than the text line triggers; returns the per-side
 *  vertical padding extra or null. */
export function iconCompensationExtra(iconH, lh) {
  if (!lh || !(iconH >= 28) || !(iconH > lh + 6)) return null;
  return round2((iconH - lh) / 2);
}

/** Stretch-to-row leftover (chocolate nav CTA: anchor stretched to the
 *  40px row, content 34px): measured height beyond padding + one text
 *  line, single-line texts only. Returns per-side extra or null.
 *  Border widths count against the leftover: the measured rect is a
 *  border-box height (golfclub tab buttons: 42px incl. 2x1px border -
 *  ignoring the border shipped 44px-tall pills, r73). */
export function stretchLeftoverExtra({lhPx, rectH, textH, padT, padB, borderT = 0, borderB = 0}) {
  if (!lhPx || !rectH || !textH || !(textH <= lhPx + 4)) return null;
  const leftover = rectH - padT - padB - borderT - borderB - lhPx;
  if (!(leftover > 1 && leftover <= 24)) return null;
  return round2(leftover / 2);
}

/** Add a vertical extra to a padding base (preserves unit/left/right). */
export function withVerticalExtra(base, extra) {
  return {
    unit: base.unit || 'px',
    top: round2((base.top || 0) + extra),
    right: base.right || 0,
    bottom: round2((base.bottom || 0) + extra),
    left: base.left || 0,
    isLinked: false,
  };
}
