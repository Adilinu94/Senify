/**
 * Painted-pseudo declarations from a captured pseudo box
 * (capture pseudoBoxBefore/After computed styles).
 *
 * Border-only boxes: containers/buttons/accordions emit those natively
 * (build-v3-tree applyBorders/buttonChrome) - emitting both paths would
 * double-draw, so by default a box with no background paint returns null
 * (r72: heading/text-editor widgets have no native border path for a
 * pseudo line - callers pass includeBorderOnly for those, which ships the
 * border as residual CSS instead of silently dropping it).
 */

const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];

export function pseudoBoxDeclarations(box, {includeBorderOnly = false} = {}) {
  if (!box) return null;
  if (box.display === 'none') return null;
  const bgPainted = !!box.backgroundColor && box.backgroundColor !== 'rgba(0, 0, 0, 0)' && box.backgroundColor !== 'transparent';
  const bgImage = !!box.backgroundImage && box.backgroundImage !== 'none';
  const hasBorder = BORDER_SIDES.some(sd => {
    const b = box[`border${sd[0].toUpperCase() + sd.slice(1)}`];
    return b && parseFloat(b.width) > 0;
  });
  if (!bgPainted && !bgImage && !(includeBorderOnly && hasBorder)) return null;
  const d = {};
  if (box.content && /^["']/.test(box.content)) d.content = box.content;
  if (box.display && box.display !== 'inline') d.display = box.display;
  if (box.position && box.position !== 'static') d.position = box.position;
  for (const p of ['top', 'right', 'bottom', 'left', 'width', 'height']) if (box[p] && box[p] !== 'auto') d[p] = box[p];
  const mMap = {marginTop: 'margin-top', marginRight: 'margin-right', marginBottom: 'margin-bottom', marginLeft: 'margin-left'};
  for (const [k, v] of Object.entries(mMap)) if (box[k] && box[k] !== '0px') d[v] = box[k];
  if (bgPainted) d['background-color'] = box.backgroundColor;
  if (bgImage) d['background-image'] = box.backgroundImage;
  for (const sd of BORDER_SIDES) {
    const b = box[`border${sd[0].toUpperCase() + sd.slice(1)}`];
    if (b && parseFloat(b.width) > 0) { d[`border-${sd}-width`] = b.width; d[`border-${sd}-style`] = b.style || 'solid'; d[`border-${sd}-color`] = b.color; }
  }
  const rKeys = ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'];
  const rNames = ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'];
  if (rKeys.some((k) => box[k] && box[k] !== '0px')) rKeys.forEach((k, i) => { if (box[k]) d[rNames[i]] = box[k]; });
  if (box.opacity && box.opacity !== '1') d.opacity = box.opacity;
  if (box.zIndex && box.zIndex !== 'auto') d['z-index'] = box.zIndex;
  return Object.keys(d).length ? d : null;
}
