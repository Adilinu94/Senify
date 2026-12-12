/**
 * Background-layer lifting for the flat inventory.
 *
 * Ported from Ai2Kit (@ai2kit/engine normalize/layers.ts, GPL-2.0-or-later)
 * and adapted to this pipeline's inventory model (flat tree + per-width
 * samples instead of an IR tree).
 *
 * AI-generated drafts and Framer exports paint hero/card backgrounds with
 * extra layers instead of the section itself:
 *
 *   <section>
 *     <img class="absolute inset-0 object-cover" src="hero.jpg">   image layer
 *     <div class="absolute inset-0 bg-black/50"></div>            overlay layer
 *     ...content...
 *   </section>
 *
 * Emitted literally those become absolutely positioned containers: hard to
 * edit and fragile on mobile. This pass folds covering, content-free layers
 * into the parent: the image becomes its `background-image`, a color/gradient
 * layer becomes its `background_overlay`. Absorbed nodes are marked
 * `_absorbed`; the builder skips them.
 *
 * Conservative on purpose:
 * - only direct children that are absolutely/fixed positioned and cover the
 *   parent at the desktop sample are candidates;
 * - a layer hidden or unmeasured at any sampled width stays (responsive art
 *   direction would be lost);
 * - a parent that paints its own background image/gradient is left alone;
 * - a second image or a second overlay aborts the lift (stacked layers are
 *   not a simple background).
 *
 * The inventory is mutated in place: parent sample rows gain the background
 * declarations, the parent node carries `_bgOverlay` / `_bgImageMeta` /
 * `_bgImageAlt`. Returns a human-readable report.
 */

import {isTransparent, withAlpha} from './color.mjs';

const TOLERANCE = 2;
const CONTAINER_TAGS = new Set(['div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'form']);
const PICTURE_PARTS = new Set(['img', 'picture', 'source']);

const px = (v) => {
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^(-?[\d.]+)px$/);
  return m ? parseFloat(m[1]) : null;
};
const round = (n) => Math.round(n * 100) / 100;

function widthsOf(inv) {
  return Object.keys(inv.samples || {})
    .map(Number)
    .filter((w) => Number.isFinite(w) && w > 0 && Array.isArray(inv.samples[w]))
    .sort((a, b) => a - b);
}

const rowAt = (inv, w, idx) => (inv.samples[w] || [])[idx] || null;
const cssAt = (row) => row?.css || {};
const actAt = (row) => row?.actual || {};

/** The child box covers the parent box within a couple of pixels. */
export function covers(child, parent, tolerance = TOLERANCE) {
  if (!child || !parent || !(parent.w > 0) || !(parent.h > 0)) return false;
  return (
    child.x <= parent.x + tolerance &&
    child.y <= parent.y + tolerance &&
    child.x + child.w >= parent.x + parent.w - tolerance &&
    child.y + child.h >= parent.y + parent.h - tolerance
  );
}

const positioned = (act) => act.position === 'absolute' || act.position === 'fixed';
const urlOf = (v) => /url\(["']?([^"')]+)["']?\)/.exec(v || '')?.[1];

/** Computed background-position -> Elementor's position option. */
export function bgPositionKeyword(value) {
  if (!value) return undefined;
  const word = (t, axis) => {
    if (!t) return 'center';
    if (t === 'center' || t === '50%') return 'center';
    if (t === (axis === 'x' ? 'left' : 'top') || t === '0%' || t === '0px') return axis === 'x' ? 'left' : 'top';
    if (t === (axis === 'x' ? 'right' : 'bottom') || t === '100%') return axis === 'x' ? 'right' : 'bottom';
    return undefined;
  };
  const parts = String(value).split(',')[0].trim().split(/\s+/);
  let [a, b] = parts;
  if (a === 'top' || a === 'bottom') [a, b] = [b, a];
  const x = word(a, 'x');
  const y = word(b, 'y');
  return x && y ? `${y} ${x}` : undefined;
}

/** Computed background-size / object-fit -> Elementor's size option. */
function bgSizeKeyword(value) {
  const v = String(value || '').trim();
  return v === 'cover' || v === 'contain' ? v : undefined;
}

/** Computed object-fit / background-size -> Elementor-safe background-size. */
export function backgroundSizeForObjectFit(fit, bgSize) {
  const f = String(fit || 'fill').trim();
  if (f === 'cover' || f === 'contain') return f;
  if (f === 'none') return 'auto';
  if (f === 'scale-down') return bgSizeKeyword(bgSize) || 'contain';
  // object-fit: fill stretches the image to the box on both axes. Elementor's
  // background_size select has no fill keyword, so the caller ships this as
  // residual CSS (background-size: 100% 100%).
  return '100% 100%';
}

function imagePaint(url, act, opacity, alt, imageElement = true) {
  if (!url || opacity <= 0.01) return null;
  const fit = act['object-fit'];
  return {
    image: {
      url,
      size: imageElement ? backgroundSizeForObjectFit(fit, act['background-size']) : bgSizeKeyword(act['background-size']),
      position: bgPositionKeyword(act['object-position'] || act['background-position']),
      repeat: String(act['background-repeat'] || 'no-repeat').split(',')[0].trim() === 'no-repeat' ? 'no-repeat' : undefined,
      opacity,
      alt: alt || null,
    },
  };
}

function imgDescendant(tree, idx, depth = 0) {
  if (depth > 2) return null;
  const node = tree[idx];
  if (!node) return null;
  if (node.tag === 'img' && node.attrs?.src) return idx;
  for (const c of node.children || []) {
    const hit = imgDescendant(tree, c, depth + 1);
    if (hit !== null) return hit;
  }
  return null;
}

/** What a covering layer paints, or null when it is not a pure paint layer. */
function layerPaint(inv, idx, desktopW) {
  const tree = inv.tree;
  const node = tree[idx];
  if (!node) return null;
  const act = actAt(rowAt(inv, desktopW, idx));
  const opacity = parseFloat(act.opacity ?? '1');
  const alpha = Number.isFinite(opacity) ? opacity : 1;

  if (node.tag === 'img') {
    return imagePaint(node.attrs?.src, act, alpha, node.attrs?.alt);
  }

  if (node.tag === 'picture') {
    const inner = imgDescendant(tree, idx);
    if (inner === null) return null;
    const innerAct = actAt(rowAt(inv, desktopW, inner));
    return imagePaint(tree[inner].attrs?.src, innerAct, alpha, tree[inner].attrs?.alt);
  }

  if (!CONTAINER_TAGS.has(node.tag)) return null;
  const text = String(node.text || '').trim();
  if (text || node.attrs?.href) return null;

  // A wrapper whose whole subtree is one image is how Framer exports paint
  // hero backgrounds (data-framer-background-image-wrapper).
  if ((node.children || []).length) {
    const onlyPicture = (i) => {
      const n = tree[i];
      if (!n) return false;
      if (!PICTURE_PARTS.has(n.tag)) return false;
      return (n.children || []).every(onlyPicture);
    };
    if ((node.children || []).every(onlyPicture)) {
      const inner = imgDescendant(tree, idx);
      if (inner !== null && !String(tree[inner].text || '').trim()) {
        const innerAct = actAt(rowAt(inv, desktopW, inner));
        return imagePaint(tree[inner].attrs?.src, innerAct, alpha, tree[inner].attrs?.alt);
      }
    }
    return null;
  }

  const bg = cssAt(rowAt(inv, desktopW, idx))['background-image'] || act['background-image'];
  const url = urlOf(bg);
  if (url) return imagePaint(url, act, alpha, null, false);
  if (/gradient\(/.test(bg || '')) return alpha > 0.01 ? {overlay: {gradient: bg, opacity: alpha}} : null;
  const color = cssAt(rowAt(inv, desktopW, idx))['background-color'] || act['background-color'];
  if (!isTransparent(color)) return alpha > 0.01 ? {overlay: {color, opacity: alpha}} : null;
  return null;
}

function alwaysShown(inv, idx, widths) {
  for (const w of widths) {
    const row = rowAt(inv, w, idx);
    if (!row) return false;
    const act = actAt(row);
    if (act.display === 'none' || act.visibility === 'hidden') return false;
    const r = row.rect;
    if (!r || !(r.w > 0) || !(r.h > 0)) return false;
  }
  return true;
}

function markAbsorbed(tree, idx) {
  const node = tree[idx];
  if (!node) return;
  node._absorbed = true;
  for (const c of node.children || []) markAbsorbed(tree, c);
}

/**
 * @param {{tree: Array<object>, samples: Record<number, Array<object>>}} inv Inventory (mutated).
 * @param {{tolerance?: number}} [options]
 * @returns {{report: string[], lifted: number, images: Array<{treeIndex: number, url: string, alt: string|null}>, overlays: Array<{treeIndex: number, gradient?: string, color?: string, opacity: number}>}}
 */
export function liftBackgroundLayers(inv, {tolerance = TOLERANCE} = {}) {
  const tree = inv.tree || [];
  const widths = widthsOf(inv);
  const report = [];
  const images = [];
  const overlays = [];
  if (!tree.length || !widths.length) return {report, lifted: 0, images, overlays};
  const desktopW = widths[widths.length - 1];

  // Post-order so inner heroes lift before an outer container inspects them.
  const order = [];
  const visit = (idx) => {
    for (const c of tree[idx]?.children || []) visit(c);
    order.push(idx);
  };
  for (let i = 0; i < tree.length; i++) if (tree[i] && tree[i].parent === null) visit(i);

  let lifted = 0;
  for (const idx of order) {
    const node = tree[idx];
    if (!node || node._absorbed || !CONTAINER_TAGS.has(node.tag)) continue;
    const parentRow = rowAt(inv, desktopW, idx);
    if (!parentRow?.rect || !(parentRow.rect.w > 0) || !(parentRow.rect.h > 0)) continue;
    if (!(node.children || []).length) continue;

    const parentCss = cssAt(parentRow);
    const parentAct = actAt(parentRow);
    const ownBg = parentCss['background-image'] || parentAct['background-image'];
    // A parent that already paints an image or gradient is not a simple stack.
    if (urlOf(ownBg) || /gradient\(/.test(ownBg || '')) continue;
    const ownColor = parentCss['background-color'] || parentAct['background-color'];

    let image;
    let overlay;
    const absorbed = [];
    let seenContent = false;

    for (const c of node.children) {
      const child = tree[c];
      if (!child || child._absorbed) continue;
      const row = rowAt(inv, desktopW, c);
      const act = actAt(row);
      const below = !seenContent || (parseInt(act['z-index'], 10) < 0);
      const candidate = below && positioned(act) && covers(row?.rect, parentRow.rect, tolerance) && alwaysShown(inv, c, widths);
      const paint = candidate ? layerPaint(inv, c, desktopW) : null;
      if (!paint) {
        // An empty positioned container that failed the cover/paint test is
        // still chrome; everything else counts as content and stops the scan.
        if (!(positioned(act) && CONTAINER_TAGS.has(child.tag) && !(child.children || []).length)) seenContent = true;
        continue;
      }
      if (paint.image) {
        if (image || overlay) break;
        image = paint.image;
      }
      if (paint.overlay) {
        if (overlay) break;
        overlay = paint.overlay;
      }
      absorbed.push(c);
    }

    if (!absorbed.length || (!image && !overlay)) continue;
    // An overlay alone is just the parent's background; if the parent already
    // paints one, the stack is not representable as a single background.
    if (overlay && !image && !isTransparent(ownColor)) continue;

    if (image) {
      const cssImage = `url("${image.url}")`;
      for (const w of widths) {
        const row = rowAt(inv, w, idx);
        if (!row) continue;
        row.css = row.css || {};
        row.css['background-image'] = cssImage;
        if (image.size) row.css['background-size'] = image.size;
        if (image.position) row.css['background-position'] = image.position === 'center center' ? '50% 50%' : image.position;
        if (image.repeat) row.css['background-repeat'] = image.repeat;
        if (row.actual) {
          row.actual['background-image'] = cssImage;
          if (image.size) row.actual['background-size'] = image.size;
        }
      }
      node._bgImageMeta = {size: image.size, position: image.position, repeat: image.repeat};
      if (image.alt) node._bgImageAlt = image.alt;
      images.push({treeIndex: idx, url: image.url, alt: image.alt || null});
      // A faded image over the section color is that color laid over the image.
      if (image.opacity < 0.99 && !overlay && !isTransparent(ownColor)) {
        overlay = {color: ownColor, opacity: round(1 - image.opacity)};
      } else if (image.opacity < 0.99 && !overlay) {
        // Elementor has no background-image opacity; keep the lift (the layer
        // would otherwise flow as a widget) and flag the lost fade.
        report.push(`container tree ${idx}: background image ${image.url.split('/').pop()} painted at opacity ${image.opacity} without a backing color - Elementor has no background-image opacity, verify visually at Apply`);
      }
      report.push(`container tree ${idx}: background-image lifted from covering layer ${absorbed.join('/')} (${image.url.split('/').pop()})`);
    }

    if (overlay && !image) {
      // Plain color/gradient layer and nothing under it: the parent's own background.
      for (const w of widths) {
        const row = rowAt(inv, w, idx);
        if (!row) continue;
        row.css = row.css || {};
        if (overlay.gradient) row.css['background-image'] = overlay.gradient;
        else row.css['background-color'] = withAlpha(overlay.color, overlay.opacity);
      }
      report.push(`container tree ${idx}: background ${overlay.gradient ? 'gradient' : 'color'} lifted from covering layer ${absorbed.join('/')}`);
      overlay = undefined;
    } else if (overlay) {
      node._bgOverlay = overlay;
      overlays.push({treeIndex: idx, ...overlay});
      report.push(`container tree ${idx}: background overlay lifted from covering layer ${absorbed.join('/')}`);
    }

    for (const c of absorbed) markAbsorbed(tree, c);
    lifted += absorbed.length;
  }

  return {report, lifted, images, overlays};
}
