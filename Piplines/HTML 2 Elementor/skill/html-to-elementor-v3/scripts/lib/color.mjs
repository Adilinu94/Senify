/**
 * Color parsing and perceptual comparison.
 *
 * Ported from Ai2Kit (@ai2kit/engine util/color.ts, GPL-2.0-or-later) and
 * adapted to this pipeline's lowercase-hex convention. Pure, no DOM.
 *
 * Delta E is CIE76: good enough for token clustering (merge < 3) and for
 * binding an element to a global (must be < 1, so a deliberate surface
 * change like #F8FAFC vs #FFFFFF is never swallowed).
 */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const lig = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let rgb;
  if (hue < 60) rgb = [c, x, 0];
  else if (hue < 120) rgb = [x, c, 0];
  else if (hue < 180) rgb = [0, c, x];
  else if (hue < 240) rgb = [0, x, c];
  else if (hue < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return [
    Math.round((rgb[0] + m) * 255),
    Math.round((rgb[1] + m) * 255),
    Math.round((rgb[2] + m) * 255),
  ];
}

function parseAlpha(raw) {
  if (raw === undefined) return 1;
  const v = raw.trim();
  return v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
}

/** CSS color string -> {r,g,b,a}, or null when unparseable. */
export function parseColor(input) {
  if (!input) return null;
  const s = String(input).trim().toLowerCase();
  if (s === 'transparent') return {r: 0, g: 0, b: 0, a: 0};

  const hex = s.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }

  const fn = s.match(/^(rgba?|hsla?)\(([^)]+)\)$/);
  if (!fn) return null;
  const [body, alphaPart] = fn[2].split('/');
  const parts = body.split(/[\s,]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const alpha = parseAlpha(alphaPart ?? parts[3]);

  if (fn[1].startsWith('rgb')) {
    const ch = (v) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    return {
      r: Math.round(ch(parts[0])),
      g: Math.round(ch(parts[1])),
      b: Math.round(ch(parts[2])),
      a: alpha,
    };
  }
  const [r, g, b] = hslToRgb(parseFloat(parts[0]), parseFloat(parts[1]) / 100, parseFloat(parts[2]) / 100);
  return {r, g, b, a: alpha};
}

/** RGBA -> lowercase hex, with alpha byte appended when < 1. */
export function toHex(c) {
  const h = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  const base = `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  return c.a < 1 ? `${base}${h(c.a * 255)}` : base;
}

/** Any CSS color -> lowercase hex, or null. */
export function normalizeColor(input) {
  const c = parseColor(input);
  return c ? toHex(c) : null;
}

/** Alpha 0, unparseable, or missing counts as transparent. */
export function isTransparent(input) {
  const c = parseColor(input);
  return !c || c.a === 0;
}

function toLab(c) {
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = lin(c.r);
  const g = lin(c.g);
  const b = lin(c.b);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIE76 color distance. */
export function deltaE(a, b) {
  const [l1, a1, b1] = toLab(a);
  const [l2, a2, b2] = toLab(b);
  return Math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2);
}

/** Lab chroma: 0 is neutral grey, > 20 is clearly colored. */
export function chroma(c) {
  const [, a, b] = toLab(c);
  return Math.sqrt(a * a + b * b);
}

/** Lab lightness (0 black, 100 white). */
export function luminance(c) {
  return toLab(c)[0];
}

/** Multiply extra opacity into a color's alpha. */
export function withAlpha(color, opacity) {
  const c = parseColor(color);
  if (!c || opacity >= 0.999) return color;
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${Math.round(c.a * opacity * 1000) / 1000})`;
}
