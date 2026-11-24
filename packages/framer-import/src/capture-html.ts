// F3 capture (plan.md S1.2): SSR-HTML → IR without a browser. Framer's export
// is machine-generated and well-formed, so a scanner over tags suffices — no
// HTML-parser dependency, same stance as `messlauf.mjs` (S0).
//
// What it reads (the evidence of S0):
// - the element tree under `<div id="main" data-framer-hydrate-v2>` with
//   `data-framer-name`, `data-framer-component-type`, class tokens
// - the three static data channels: `__framer__appearAnimationsContent` (B1),
//   `__framer__breakpoints` (B2), `__framer__handoverData` (B9)
// - `<style>` blocks: tokens (`--token-*`), breakpoint hiding rules
//   (`.hidden-<hash>`), the minified SSR stylesheet and font faces
// - the linked stylesheet file (`styles/canvas-sandbox-*.css`) when present
//
// The capture never invents values: what it cannot read becomes a finding.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { SenifyError } from "@senify/core";
import { dirname, join, resolve } from "node:path";
import {
  IR_VERSION,
  type FramerIrDocument,
  type IrAppearSpec,
  type IrAppearState,
  type IrAppearTransition,
  type IrAppearVariant,
  type IrAsset,
  type IrBox,
  type IrBreakpoint,
  type IrDevice,
  type IrDisclosureItem,
  type IrFinding,
  type IrFontFace,
  type IrInteraction,
  type IrLayout,
  type IrMotionSample,
  type IrNode,
  type IrNodeKind,
  type IrSelectOption,
  type IrState,
  type IrTextContent,
  type IrVisual,
} from "./ir.ts";
import { expandBox, parseDeclaration, splitCommas, splitDeclarations } from "./css-util.ts";
import { devicesContaining } from "./devices.ts";
import { pagePathOf, rewriteLinks } from "./link-paths.ts";
import { springDurationMs, type SpringTransition } from "./spring.ts";

/* ------------------------------------------------------------------ types */

export type CaptureHtmlInput = {
  html: string;
  // The export folder, so a linked stylesheet file can be read. Absent = the
  // capture reads only the inline `<style>` blocks.
  rootDir?: string;
  url?: string | null;
  pagePath?: string;
  // The page inside the SOURCE (its own path in the export or on the site):
  // the base its relative links resolve against. `pagePath` is where the page
  // lands in Senify. Absent: the path of `url`, else `/`.
  sourcePath?: string;
  title?: string | null;
  // Stylesheet text fetched from the live site's `<link rel="stylesheet">`
  // tags. A URL import has no export folder, so without it every class-based
  // style (most of a Framer page) would be missing.
  css?: string;
  // Framer often swaps its palette under `prefers-color-scheme`. The static
  // CSS parser has no media evaluator, so resolve the requested scheme here.
  // The browser capture pins light for deterministic IRs; dark remains an
  // explicit opt-in for callers that know the source is dark-first.
  colorScheme?: "light" | "dark";
};

/* ---------------------------------------------------------------- scanner */

type RawAttr = Record<string, string>;

// Framer's "fit text": the words of a text stand at their layout size inside an
// `<svg><foreignObject>`, and the `viewBox` scales the whole thing down to the
// box. Measured on the Earn template, the footer name carries `font-size:211px`
// and `line-height:80%` in a `viewBox` 1058.22 wide, so a visitor sees 19.94 %
// of the box width. Read as a graphic, the words would be a picture the editor
// cannot reach; read as text, they stay editable. What the browser shows is a
// ratio, so the ratio is what travels.
type RawFitText = {
  text: string;
  // The width of the viewBox the text was laid out against.
  viewBoxWidth: number;
  // The height of the viewBox. It is the line box of the text: `height =
  // fontSize × line-height` (one line — a fit text never wraps). Used only when
  // the `font-size` is not written inline; see `fitTextOf`.
  viewBoxHeight: number;
  // The `--framer-*` declarations of the inner text, in Senify style names.
  inline: IrVisual;
};

type RawNode = {
  tag: string;
  attrs: RawAttr;
  classes: string[];
  children: RawNode[];
  text: string | null;
  svg: string | null;
  fitText?: RawFitText;
  // `<select>` only (Ticket 03): the measured options and the selected value.
  options?: IrSelectOption[];
  selected?: string | null;
  // The inner markup of an element that mixes text and inline elements (the
  // RichText shape `Hallo <strong>x</strong> Welt`): the scan keeps elements
  // only, so without this the plain text nodes between them are lost.
  innerHtml: string | null;
  // The text of a leaf as written, with its spaces. `text` is collapsed; the cascade
  // takes this one back where the element is set in `white-space: pre`.
  spacedText?: string;
};

// Elements whose content is never visible page content.
const NON_VISUAL_TAGS: ReadonlySet<string> = new Set(["style", "script", "noscript", "template"]);

const INLINE_TAGS: ReadonlySet<string> = new Set([
  "a", "span", "strong", "em", "b", "i", "u", "s", "br", "code", "small", "sub", "sup", "mark", "del", "ins",
]);

function isInlineTree(node: RawNode): boolean {
  return INLINE_TAGS.has(node.tag) && node.svg === null && node.children.every(isInlineTree);
}

const MAX_INNER_HTML = 20_000;

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

// Framer's SSR markup contains React fragment markers (`<!--$-->`); they are
// skipped like every other comment.
function scanNodes(html: string, start: number, end: number): RawNode[] {
  const nodes: RawNode[] = [];
  let i = start;
  while (i < end) {
    const lt = html.indexOf("<", i);
    if (lt === -1 || lt >= end) break;
    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt);
      i = close === -1 ? end : close + 3;
      continue;
    }
    if (html.startsWith("</", lt)) {
      const close = html.indexOf(">", lt);
      i = close === -1 ? end : close + 1;
      continue;
    }
    if (html.startsWith("<!", lt)) {
      const close = html.indexOf(">", lt);
      i = close === -1 ? end : close + 1;
      continue;
    }
    const parsed = scanTag(html, lt, end);
    if (parsed === undefined) {
      i = lt + 1;
      continue;
    }
    nodes.push(parsed.node);
    i = parsed.next;
  }
  return nodes;
}

// The properties a transition names: `background-size 2s ease, color .4s`.
function transitionPropertiesOf(transition: string): string[] {
  const namen: string[] = [];
  for (const teil of transition.split(",")) {
    const eigenschaft = (teil.trim().split(/\s+/)[0] ?? "").toLowerCase();
    if (eigenschaft !== "" && !namen.includes(eigenschaft)) namen.push(eigenschaft);
  }
  return namen;
}

// A `will-change:transform` inline style carries the state before a reveal, but
// not every part of that transform is motion. A percentage translate centres
// the element in its box and stays at rest; only the rest (scale, rotate, pixel
// translate) belongs to the effect. Moving the whole string into
// `appearInitial` put the pulsing dot of Relay `/` four pixels off its centre.
const PERCENTAGE_TRANSLATE = new Set(["translate", "translateX", "translateY", "translate3d"]);

function splitAppearTransform(transform: string): { layout: string; motion: string } {
  const layout: string[] = [];
  const motion: string[] = [];
  let matched = false;
  for (const match of transform.matchAll(/([a-zA-Z0-9]+)\(([^()]*)\)/g)) {
    matched = true;
    const name = match[1] ?? "";
    const args = match[2] ?? "";
    if (PERCENTAGE_TRANSLATE.has(name) && args.includes("%")) layout.push(match[0]);
    else motion.push(match[0]);
  }
  if (!matched) return { layout: "", motion: transform.trim() };
  return { layout: layout.join(" "), motion: motion.join(" ") };
}

// A reveal start state: almost transparent and either moving in, coming out
// of a blur, or marked by `will-change:transform` alone. A deblur is a reveal
// too (the word arrives in place), and so is the pure fade: Framer writes
// `will-change:transform;opacity:0;transform:none` for scroll reveals that
// only fade (measured on Chocolate: 44 elements of that shape, no appear id,
// the runtime fades them in over ~990 ms). Without the marker as evidence
// they froze at `opacity:0` for good.
function isRevealStart(
  opacity: string | undefined,
  transform: string | undefined,
  filter: string | undefined,
  willChange?: string | undefined,
): boolean {
  const value = Number.parseFloat(opacity ?? "");
  if (!Number.isFinite(value) || value > 0.01) return false;
  const movement = (transform ?? "").trim();
  if (movement !== "" && movement !== "none") return true;
  const blur = Number.parseFloat(/blur\(([\d.]+)px\)/.exec(filter ?? "")?.[1] ?? "0");
  if (Number.isFinite(blur) && blur > 0.5) return true;
  return (willChange ?? "").includes("transform");
}

// The start state of an effect is no look, and the inner markup keeps the raw
// declarations of the source. The words of a heading would come with
// `opacity:0.001` and stay invisible for good — the same rule the visual
// follows (see `toIrNode`).
function ohneStartzustaende(markup: string): string {
  return markup.replace(/style=("([^"]*)"|'([^']*)')/g, (treffer, _ganz, doppelt, einfach) => {
    const roh = doppelt ?? einfach ?? "";
    const deklarationen = splitDeclarations(roh);
    const werte = new Map<string, string>();
    for (const deklaration of deklarationen) {
      const paar = parseDeclaration(deklaration);
      if (paar !== null) werte.set(paar[0].toLowerCase(), paar[1]);
    }
    const transform = (werte.get("transform") ?? "").trim();
    const startzustand =
      isRevealStart(werte.get("opacity"), werte.get("transform"), werte.get("filter"), werte.get("will-change")) ||
      ((werte.get("will-change") ?? "").includes("transform") && transform !== "" && transform !== "none");
    const uebergangen = werte.has("transition") ? transitionPropertiesOf(werte.get("transition") ?? "") : [];
    const behalten = deklarationen.filter((deklaration) => {
      const paar = parseDeclaration(deklaration);
      if (paar === null) return deklaration.trim() !== "";
      const name = paar[0].toLowerCase();
      // `filter` belongs to the start state: the word-by-word headline carries
      // `opacity:0.001;filter:blur(12px);transform:translateY(28px)` on every
      // word, and the runtime takes the blur to `blur(0)`. Kept here, the words
      // stay a grey smear for good — measured on `rare-works`: the hero title was
      // unreadable in the structure tree (92 hidden elements, 13 broken images
      // in the same measurement, see ADR-0026).
      if (startzustand && (name === "opacity" || name === "transform" || name === "will-change" || name === "filter")) return false;
      if (name === "transition" || uebergangen.includes(name)) return false;
      return true;
    });
    if (behalten.length === deklarationen.length) return treffer;
    const wert = behalten.join(";");
    return doppelt !== undefined ? `style="${wert}"` : `style='${wert}'`;
  });
}

function parseAttrs(raw: string): RawAttr {
  const attrs: RawAttr = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const name = (match[1] ?? "").toLowerCase();
    const value = match[3] ?? match[4] ?? match[5] ?? "";
    attrs[name] = decodeEntities(value);
  }
  return attrs;
}

export function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'");
}

// The end of a tag is the `>` OUTSIDE an attribute value. A value may hold a
// `>` — Framer writes its graphics as `src="data:image/svg+xml,<svg …>"` — and
// a naive search would cut the tag there: the value would lose its closing
// quote, the attribute would read as empty, and the image would arrive
// without a source.
//
// The scan runs over the tag only, with the regex engine and not a character
// loop: a tag of an export can be long, and the loop would walk it byte by
// byte in JavaScript.
const TAG_SPECIAL = /["'>]/g;

function findTagEnd(html: string, start: number, limit: number): number {
  TAG_SPECIAL.lastIndex = start;
  let quote: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = TAG_SPECIAL.exec(html)) !== null) {
    const at = match.index;
    if (at >= limit) return -1;
    const char = match[0];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    return at;
  }
  return -1;
}

function scanTag(
  html: string,
  start: number,
  limit: number,
): { node: RawNode; next: number } | undefined {
  const lt = html.indexOf("<", start);
  const gt = findTagEnd(html, lt + 1, limit);
  if (gt === -1 || gt >= limit) return undefined;
  const openTag = html.slice(lt + 1, gt);
  const selfClosing = openTag.endsWith("/");
  const tag = (openTag.split(/\s/)[0] ?? "").toLowerCase();
  if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(tag)) return undefined;
  const attrs = parseAttrs(openTag.slice(tag.length));
  const classes = (attrs["class"] ?? "").split(/\s+/).filter((entry) => entry !== "");

  if (selfClosing || VOID_TAGS.has(tag)) {
    const text = tag === "input" ? inputText(attrs) : null;
    return { node: { tag, attrs, classes, children: [], text, svg: null, innerHtml: null }, next: gt + 1 };
  }

  // `script`/`style` content is raw text, not markup.
  if (tag === "script" || tag === "style") {
    const close = html.toLowerCase().indexOf(`</${tag}>`, gt + 1);
    const content = close === -1 ? html.slice(gt + 1, limit) : html.slice(gt + 1, close);
    return {
      node: { tag, attrs, classes, children: [], text: content, svg: null, innerHtml: null },
      next: close === -1 ? limit : close + tag.length + 3,
    };
  }

  // SVG stays verbatim: Senify renders icons/embeds from the markup it gets.
  if (tag === "svg") {
    const close = html.toLowerCase().indexOf("</svg>", gt + 1);
    const content = close === -1 ? html.slice(lt, limit) : html.slice(lt, close + 6);
    // A "fit text" carries its words as real text, only scaled by the viewBox:
    // read as a graphic they would be a picture the editor cannot reach.
    const fitText = fitTextOf(content, attrs);
    return {
      node: { tag, attrs, classes, children: [], text: fitText?.text ?? null, svg: fitText === undefined ? content : null, innerHtml: null, ...(fitText === undefined ? {} : { fitText }) },
      next: close === -1 ? limit : close + 6,
    };
  }

  const close = findClosing(html, gt + 1, tag, limit);
  const innerEnd = close === -1 ? limit : close;
  const children = scanNodes(html, gt + 1, innerEnd);
  const inner = html.slice(gt + 1, innerEnd);
  const next = close === -1 ? limit : html.indexOf(">", innerEnd) + 1;
  // A select shows one option, not the list: the options would stack as text.
  // The native select now carries them: options (Ticket 03) and the selected
  // value.
  if (tag === "select") {
    const { options, selected } = selectOptionsOf(children);
    return {
      node: {
        tag,
        attrs,
        classes,
        children: [],
        text: selectedOptionLabel(children),
        options,
        selected: selected ?? options[0]?.value ?? "",
        svg: null,
        innerHtml: null,
      },
      next,
    };
  }
  // A `<span> </span>` between words holds the space the words wrap at; the
  // trimmed text would be empty and the words would run together.
  const spaceOnly = tag === "span" && /^\s+$/.test(decodeEntities(inner.replace(/<[^>]*>/g, "")));
  const ownText = children.length === 0 ? (spaceOnly ? " " : extractText(inner)) : null;
  const text = tag === "textarea" && ownText === "" ? (attrs["placeholder"] ?? "") : ownText;
  const spaced = children.length === 0 && !spaceOnly ? decodeEntities(inner.replace(/<[^>]*>/g, "")) : null;
  // Only elements with their own text between the children carry content the
  // child scan cannot see.
  //
  // The comparison must not invent a separator: the children's texts are
  // joined WITHOUT one, because the child scan does not see the whitespace
  // between two inline elements either. Framer writes its headings as
  // `<span>Everything</span> <span>I</span>` — the space is a bare text node
  // between the spans. Joined with a space, both sides read the same and the
  // raw inner markup was thrown away; the mapper then rebuilt it from the
  // children and the words ran together ("EverythingIknow.").
  const innerHtml =
    children.length > 0 &&
    innerEnd - (gt + 1) <= MAX_INNER_HTML &&
    children.every(isInlineTree) &&
    extractText(html.slice(gt + 1, innerEnd)) !== extractText(children.map((child) => child.text ?? "").join(""))
      ? // React's fragment markers (`<!--$-->`) are no content: the sanitizer would
        // escape them into visible text.
        ohneStartzustaende(html.slice(gt + 1, innerEnd).replace(/<!--[\s\S]*?-->/g, ""))
      : null;
  const withSpaces = spaced !== null && spaced !== text && spaced.trim() !== "" ? { spacedText: spaced } : {};
  return { node: { tag, attrs, classes, children, text, svg: null, innerHtml, ...withSpaces }, next };
}

// What a form field draws inside itself. A field has no children, so without
// this it became an empty frame and lost the line the browser gives it: the
// content below a form moved up by the height of every field.
const TEXT_INPUT_TYPES: ReadonlySet<string> = new Set(["text", "tel", "email", "url", "search", "number"]);
// The hint Chromium draws in an empty date or time field (en-US).
const FORMAT_HINTS: Readonly<Record<string, string>> = { date: "mm/dd/yyyy", time: "--:-- --" };

function inputText(attrs: RawAttr): string | null {
  // Spam-trap fields are hidden on purpose.
  if (attrs["aria-hidden"] === "true") return null;
  const type = (attrs["type"] ?? "text").toLowerCase();
  const value = attrs["value"] ?? "";
  if (value !== "" && (TEXT_INPUT_TYPES.has(type) || FORMAT_HINTS[type] !== undefined)) return value;
  // The `placeholder` of a date field is not what Chromium shows there.
  if (FORMAT_HINTS[type] !== undefined) return FORMAT_HINTS[type] ?? null;
  return TEXT_INPUT_TYPES.has(type) ? (attrs["placeholder"] ?? "") : null;
}

// The options of a native `<select>` (Ticket 03): value + label, plus the
// value the source marks as selected. Without a marker the browser shows the
// first option.
function selectOptionsOf(nodes: RawNode[]): { options: IrSelectOption[]; selected: string | null } {
  const options: IrSelectOption[] = [];
  let marked: string | null = null;
  for (const node of nodes) {
    if (node.tag !== "option") continue;
    options.push({ value: node.attrs["value"] ?? "", label: node.text ?? "" });
    if (marked === null && node.attrs["selected"] !== undefined) marked = node.attrs["value"] ?? "";
  }
  return { options, selected: marked };
}

function selectedOptionLabel(nodes: RawNode[]): string {
  const options = (list: RawNode[]): RawNode[] =>
    list.flatMap((node) => (node.tag === "option" ? [node] : options(node.children)));
  const all = options(nodes);
  return (all.find((option) => option.attrs["selected"] !== undefined) ?? all[0])?.text ?? "";
}

function rawTextOf(node: RawNode): string {
  return [node.text ?? "", ...node.children.map(rawTextOf)]
    .filter((part) => part !== "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function findDescendant(node: RawNode, tag: string): RawNode | undefined {
  if (node.tag === tag) return node;
  for (const child of node.children) {
    const found = findDescendant(child, tag);
    if (found !== undefined) return found;
  }
  return undefined;
}

function disclosureOf(root: RawNode): { trigger: string; items: IrDisclosureItem[] } {
  const summary = findDescendant(root, "summary");
  const list = findDescendant(root, "ul") ?? findDescendant(root, "ol");
  const items: IrDisclosureItem[] = [];
  for (const item of list?.children ?? []) {
    if (item.tag !== "li") continue;
    const link = findDescendant(item, "a");
    items.push({
      label: rawTextOf(link ?? item),
      href: link?.attrs["href"] ?? null,
      target: link?.attrs["target"] ?? null,
    });
  }
  return { trigger: summary === undefined ? "" : rawTextOf(summary), items };
}

function findClosing(html: string, from: number, tag: string, limit: number): number {
  const needle = `</${tag}`;
  let depth = 1;
  let i = from;
  while (i < limit) {
    const open = html.indexOf("<", i);
    if (open === -1) return -1;
    if (html.startsWith(needle, open) && html.charAt(open + needle.length).match(/[\s>]/)) {
      depth -= 1;
      if (depth === 0) return open;
      const gt = findTagEnd(html, open + 1, limit);
      i = gt === -1 ? limit : gt + 1;
      continue;
    }
    if (html.startsWith(`<${tag}`, open) && html.charAt(open + tag.length + 1).match(/[\s>]/)) {
      depth += 1;
    }
    const gt = findTagEnd(html, open + 1, limit);
    i = gt === -1 ? limit : gt + 1;
  }
  return -1;
}

function extractText(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

// The text of a "fit text" as a Senify style set: the size the source laid the
// words out at, expressed as a share of the box it is scaled into.
//
// The `<svg>` of the source is `width:100%; height:auto` around a `viewBox`, so
// the box a visitor sees is the width of the container. The words inside carry
// `font-size:211px` against a viewBox 1058.22 wide: 19.94 % of the container
// width, on every device (measured at 1440, 900 and 390 px). A `cqw` value is
// exactly that share — the container has to be a size container, which the
// mapper sets. A hard `px` value would freeze the size of one width; a `vw`
// value would follow the window instead of the box and drift as soon as the
// text sits in a column.
function fitTextStyles(fit: RawFitText): Record<string, string> {
  const out: Record<string, string> = {};
  // The size the words were laid out at. Normally written inline. When it is
  // not, the viewBox is the line box of the text, so `height` IS the size (one
  // line, `line-height` 1): measured on `unifiersofjapan`, viewBox
  // `0 0 977.22 247` against `font-size:248px` at 900 px, which gives the same
  // 25.4 % share of the width. Without this fallback the words had no size at
  // all and the element collapsed to 0 px.
  const inlineSize = Number.parseFloat(fit.inline["fontSize"] ?? "");
  const size = Number.isFinite(inlineSize) && inlineSize > 0 ? inlineSize : fit.viewBoxHeight;
  if (!Number.isFinite(size) || size <= 0) return out;
  const share = (size / fit.viewBoxWidth) * 100;
  // Four decimals keep the pixel at every width of the page: 0.0001 % of a
  // 1280 px box is 0.0013 px.
  out["font-size"] = `${Math.round(share * 10000) / 10000}cqw`;
  // The source sets the height of a line as a share of the size (`80%`, or
  // `1.05em` — the same statement in the other unit); the style table reads
  // `line-height` as a factor, which is the same number. A `em`/`%` value
  // without the unit is what the table wants; an unrecognised form is left out
  // rather than guessed (measured on last-studio: `1.05em` was dropped, the
  // heading took the browser's 1.5 and the header grew by 89 px).
  const lineHeight = (fit.inline["lineHeight"] ?? "").trim();
  const factor = /^([\d.]+)%$/.exec(lineHeight);
  const em = /^([\d.]+)em$/.exec(lineHeight);
  if (factor !== null) out["line-height"] = String(Number.parseFloat(factor[1] ?? "") / 100);
  else if (em !== null) out["line-height"] = em[1] ?? "";
  else if (/^[\d.]+$/.test(lineHeight)) out["line-height"] = lineHeight;
  else if (lineHeight === "") {
    // NOT DECLARED at all: the viewBox is the line box of the ONE line a fit
    // text holds, so its height IS the line height of the size. Measured on
    // `unifiersofjapan`: viewBox height 247 against a 248 px font → 0.996, and
    // the source's own computed line height is 248 px. Without this the browser
    // took its own 1.5 and the word stood 341 px tall instead of 205.
    //
    // A DECLARED but unreadable value (`calc(1em + 2px)`) is a different case:
    // there the page names a number we cannot read, and substituting another
    // would be the silent failure `fit-text-line-height.test.ts` guards.
    const ratio = fit.viewBoxHeight / size;
    if (Number.isFinite(ratio) && ratio > 0) out["line-height"] = String(Math.round(ratio * 1000) / 1000);
  }
  const KEBAB: Readonly<Record<string, string>> = {
    fontWeight: "font-weight",
    fontStyle: "font-style",
    letterSpacing: "letter-spacing",
    textAlign: "text-align",
    color: "color",
    fontFamily: "font-family",
    textTransform: "text-transform",
  };
  for (const [name, css] of Object.entries(KEBAB)) {
    const value = fit.inline[name];
    if (value !== undefined && value !== "") out[css] = value;
  }
  return out;
}

// A fit text sizes its words as a share of the box it sits in, and `cqw`
// resolves against the nearest ANCESTOR container. Two halves have to meet,
// and both are known only after the class rules (`width:34%` lives in a class):
//
// - The parent must carry `container-type: inline-size`. While building the
//   tree the check ran on the RAW children; a Framer page wraps every
//   breakpoint copy in an `ssr-variant` wrapper that `toIrNode` dissolves, so
//   the declaration was written onto a node that no longer existed. Measured on
//   `unifiersofjapan`: the bake carried no `container-type` at all (0×), so
//   `71.2521cqw` resolved against the 1440 px window — 1026.03 px where the
//   source shows 281.3 px (768.857 × 394.8 / 1079.066): the 1.3345-fold size
//   that made `oda` 923.4 px tall instead of 253.2 and pushed `nobunaga` down
//   by 670.2 px.
// - The share must be stated against that container. The box is `width:34%` of
//   its wrapper on the same page, so the words see 34 % of the container: the
//   emitted share has to carry that factor. Without it the words would be
//   2.94× too large once the container exists.
//
// A `cqw` value is the size against the FULL container width; the width share
// of the element turns it into the size against the box. A width the pass
// cannot read as a percentage (a fixed px box, `auto`) leaves the share as the
// capture computed it.
const FIT_TEXT_CQW = /^([\d.]+)cqw$/;
const FIT_TEXT_PERCENT_WIDTH = /^([\d.]+)%$/;

function applyFitTextBoxes(root: IrNode): void {
  const visit = (node: IrNode): void => {
    if (node.children.some((child) => child.kind === "fit-text")) {
      for (const state of node.states) {
        if (state.visual["container-type"] === undefined) {
          state.visual["container-type"] = "inline-size";
        }
      }
    }
    if (node.kind === "fit-text") {
      for (const state of node.states) {
        const share = FIT_TEXT_CQW.exec((state.visual["font-size"] ?? "").trim());
        const width = FIT_TEXT_PERCENT_WIDTH.exec((state.visual["width"] ?? "").trim());
        if (share === null || width === null) continue;
        const percent = Number.parseFloat(share[1] ?? "") * (Number.parseFloat(width[1] ?? "") / 100);
        if (!Number.isFinite(percent) || percent <= 0) continue;
        state.visual["font-size"] = `${Math.round(percent * 10000) / 10000}cqw`;
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
}


// The style values that carry a graphic as a data URL. The report names the
// place, not the picture: the address is cut short.
function dataUrlValuesOf(root: IrNode): string[] {
  const found: string[] = [];
  const visit = (node: IrNode): void => {
    for (const state of node.states) {
      for (const [property, value] of Object.entries(state.visual)) {
        if (typeof value !== "string") continue;
        const at = value.search(/url\(\s*['"]?data:/i);
        if (at === -1) continue;
        const start = value.indexOf("data:", at);
        found.push(`${property}=…${value.slice(start, start + 40)}…`);
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return found;
}

// The data URLs a style value carries. A graphic in a value (the mask of the
// X logo, a background) becomes an asset: ADR-0005 keeps
// `data:image/svg+xml` out of style values, because an SVG can carry a
// script. Uploaded, the SVG is cleaned up and the value names the asset.
function dataUrlsInValues(root: IrNode): string[] {
  const found: string[] = [];
  const visit = (node: IrNode): void => {
    for (const state of node.states) {
      for (const value of Object.values(state.visual)) {
        if (typeof value !== "string") continue;
        for (const url of dataUrlsOf(value)) {
          if (!found.includes(url)) found.push(url);
        }
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return found;
}

// The remote addresses a style value carries after the cascade: a class rule
// writes `background-image: url(https://…/foto.jpg)` into the node's state,
// and `collectAssets` only sees the element's OWN style attribute. Without
// this list the asset pipeline never downloads these pictures — the node
// style, the theme CSS and the payload's CSS copy then keep pointing at the
// source's CDN (ADR-0010 §8).
function remoteUrlsInValues(root: IrNode): string[] {
  const found: string[] = [];
  const collect = (visual: IrVisual | undefined): void => {
    for (const value of Object.values(visual ?? {})) {
      if (typeof value !== "string") continue;
      for (const match of value.matchAll(/url\((["']?)((?:https?:)?\/\/[^"')]+)\1\)/gi)) {
        const url = match[2];
        if (url !== undefined && url !== "" && !found.includes(url)) found.push(url);
      }
    }
  };
  const visit = (node: IrNode): void => {
    for (const state of node.states) {
      collect(state.visual);
      // A `:hover` background is a picture too.
      for (const interaction of Object.values(state.interactions ?? {})) collect(interaction);
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return found;
}

// The data URLs one CSS value carries. A quoted URL ends at the closing
// quote — the inner quotes of the SVG are escaped, so they do not end it —
// an unquoted one at the parenthesis. The SVG of a mask holds spaces
// (`viewBox="0 0 24 24"`), so a scan for the closing delimiter is the only
// way to get the whole address.
function dataUrlsOf(value: string): string[] {
  const found: string[] = [];
  const muster = /url\(/gi;
  let treffer: RegExpExecArray | null;
  while ((treffer = muster.exec(value)) !== null) {
    let index = treffer.index + treffer[0].length;
    while (index < value.length && /\s/.test(value.charAt(index))) index += 1;
    // The address may stand in quotes: `url("data:…")`.
    let quote = "";
    const erstes = value.charAt(index);
    if (erstes === '"' || erstes === "'") {
      quote = erstes;
      index += 1;
    }
    if (!value.startsWith("data:", index)) continue;
    let end = index;
    if (quote !== "") {
      while (end < value.length) {
        if (value.charAt(end) === "\\") {
          end += 2;
          continue;
        }
        if (value.charAt(end) === quote) break;
        end += 1;
      }
    } else {
      end = value.indexOf(")", index);
      if (end === -1) end = value.length;
    }
    if (end > index) found.push(value.slice(index, end));
    muster.lastIndex = end + 1;
  }
  return found;
}

/* -------------------------------------------------------------- css reads */

/* ------------------------------------------------- framer value decoding */

// The `--framer-*` custom properties carry the text style. Only the ones the
// Senify style table knows get carried; the rest stay evidence.
const FRAMER_TEXT_PROPS: Readonly<Record<string, string>> = {
  "--framer-font-family": "fontFamily",
  "--framer-font-size": "fontSize",
  "--framer-font-weight": "fontWeight",
  "--framer-letter-spacing": "letterSpacing",
  "--framer-line-height": "lineHeight",
  "--framer-text-alignment": "textAlign",
  "--framer-text-color": "color",
  "--framer-text-decoration": "textDecoration",
  "--framer-text-transform": "textTransform",
  "--framer-font-style": "fontStyle",
  // The look around the text: the colour that fills it, the stroke around
  // it, the background behind a marked word and the radius of that
  // background. Without them a highlighted word loses its marker.
  "--framer-text-fill-color": "WebkitTextFillColor",
  "--framer-text-stroke-color": "WebkitTextStrokeColor",
  "--framer-text-stroke-width": "WebkitTextStrokeWidth",
  "--framer-text-background-color": "backgroundColor",
  "--framer-text-background-radius": "borderRadius",
  "--framer-text-background-padding": "padding",
};

function framerInlineToStyles(style: RawAttr["style"] | undefined): IrVisual {
  const out: IrVisual = {};
  if (style === undefined) return out;
  for (const declaration of splitDeclarations(style)) {
    const pair = parseDeclaration(declaration);
    if (pair === null) continue;
    const mapped = FRAMER_TEXT_PROPS[pair[0]];
    if (mapped !== undefined) out[mapped] = pair[1];
  }
  return out;
}

// The element `style` attribute: Framer inlines layout/visual values directly.
// CSS custom properties (`--token-*`, `--extracted-*`, `--framer-*`) and
// `corner-shape` are not Senify style properties; they are dropped here and
// the token mapping resolves colors through the theme patch instead.
function elementStyleToParts(
  style: string | undefined,
): { visual: IrVisual; layout: Partial<IrLayout>; box: Partial<IrBox> } {
  const visual: IrVisual = {};
  const layout: Partial<IrLayout> = {};
  const box: Partial<IrBox> = {};
  if (style === undefined) return { visual, layout, box };
  for (const declaration of splitDeclarations(style)) {
    const pair = parseDeclaration(declaration);
    if (pair === null) continue;
    const [property, value] = pair;
    if (property.startsWith("--")) {
      // Custom properties feed the cascade (`applyClassRules` resolves the
      // `var()` calls and removes them); they are never a style of their own.
      visual[property] = value;
      continue;
    }
    switch (property) {
      case "width":
        box.width = value;
        break;
      case "height":
        box.height = value;
        break;
      case "min-width":
        box.minWidth = value;
        break;
      case "max-width":
        box.maxWidth = value;
        break;
      case "min-height":
        box.minHeight = value;
        break;
      case "max-height":
        box.maxHeight = value;
        break;
      case "aspect-ratio":
        box.aspectRatio = value;
        break;
      case "position":
        box.position = value;
        break;
      case "top":
      case "right":
      case "bottom":
      case "left":
        box.inset = { ...box.inset, [property]: value };
        break;
      case "inset": {
        // `inset: 0` pins an overlay to all four edges. Expanded like a box
        // shorthand (1–4 values: top, right, bottom, left).
        const sides = expandBox(value);
        box.inset = { ...box.inset, top: sides.top, right: sides.right, bottom: sides.bottom, left: sides.left };
        break;
      }
      case "z-index":
        box.zIndex = value;
        break;
      case "gap":
        layout.gap = value;
        break;
      case "padding":
      case "padding-top":
      case "padding-right":
      case "padding-bottom":
      case "padding-left": {
        const sides = layout.padding ?? {};
        if (property === "padding") {
          Object.assign(sides, expandBox(value));
        } else {
          const side = property.replace("padding-", "") as keyof typeof sides;
          sides[side] = value;
        }
        layout.padding = sides;
        break;
      }
      default:
        visual[property] = value;
    }
  }
  return { visual, layout, box };
}

/* ------------------------------------------------------------ device maps */

// The breakpoint hash → Senify device mapping (decision 23.09.: 1024 tablet).
// A hash whose media query covers ≥1024 desktop widths maps to desktop, one
// covering 810–1199 to tablet, below to mobile.
/* ---------------------------------------------------------------- capture */

const COMPONENT_TYPE_KINDS: Readonly<Record<string, IrNodeKind>> = {
  RichTextContainer: "rich-text",
  SVG: "svg",
  Code: "placeholder",
  Shader: "placeholder",
};

function kindFor(raw: RawNode): IrNodeKind {
  const tag = raw.tag;
  const attrs = raw.attrs;
  const classes = raw.classes;
  // An `<svg>` is a graphic, whatever label it carries. Framer writes its
  // fit-text as `<svg data-framer-component-type="RichTextContainer">` — read as
  // a rich text it became a `body` with an EMPTY `html`, i.e. an invisible
  // element. Measured on `unifiersofjapan` at 900 px: the word "moments" stands
  // 205 px tall in the source and 0 px in the structure, and the section around
  // it collapsed from 1138 to 292 px (the page lost 659 px). A fit text whose
  // ratio CAN be read never reaches this point — it is classified as
  // `fit-text` before this function runs.
  if (tag === "svg") return "svg";
  const componentType = attrs["data-framer-component-type"];
  if (componentType !== undefined) {
    const mapped = COMPONENT_TYPE_KINDS[componentType];
    if (mapped !== undefined) return mapped;
    if (/code|shader/i.test(componentType)) return "placeholder";
  }
  if (tag === "img") return "image";
  if (tag === "video") return "video";
  // A third-party frame is the `embed` primitive, not an empty frame: as a
  // frame it kept its box and lost its address — measured on Relay `/contact`,
  // where the Calendly widget disappeared without a finding.
  if (tag === "iframe") return "embed";
  if (tag === "a") return "link";
  if (tag === "select") return "select";
  if (tag === "details") return "menu-disclosure";
  if (tag === "ul" || tag === "ol") return "list";
  if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6") {
    return "text";
  }
  if (tag === "p" || tag === "span" || tag === "strong" || tag === "em") return "text";
  if (rawHasDirectText(raw)) return "text";
  if (classes.some((entry) => entry.endsWith("-container"))) return "component-instance";
  return "frame";
}

function rawHasDirectText(node: RawNode): boolean {
  return node.text !== null && node.text !== "" && node.children.length === 0;
}

// What a third-party frame carries: its address and accessible title, and
// whether the import may load it. Only an https address is handed on — the
// registry's embed refuses everything else and draws a visible placeholder.
// `srcdoc` is a whole foreign document, not an address, and stays a
// placeholder with a finding.
function embedFieldsOf(tag: string, attrs: Record<string, string>): Pick<IrNode, "embedUrl" | "embedTitle" | "embedBlocked"> {
  if (tag !== "iframe") return {};
  const title = attrs["title"] !== undefined && attrs["title"] !== "" ? attrs["title"] : null;
  if (attrs["srcdoc"] !== undefined) {
    return { embedUrl: null, embedTitle: title, embedBlocked: "srcdoc" };
  }
  const src = (attrs["src"] ?? "").trim();
  if (src === "") return { embedUrl: null, embedTitle: title, embedBlocked: "missing" };
  if (!/^https:\/\//i.test(src)) return { embedUrl: src, embedTitle: title, embedBlocked: "scheme" };
  return { embedUrl: src, embedTitle: title, embedBlocked: null };
}

// The attributes a stylesheet's selectors ask about (`[data-framer-component-type=Text]`):
// the capture keeps those on the node so the class rules can be matched for real.
function attributeNamesIn(css: string): Set<string> {
  const names = new Set<string>();
  for (const match of css.matchAll(/\[\s*([A-Za-z_][\w:.-]*)\s*(?:[~|^$*]?=|\])/g)) names.add(match[1] ?? "");
  return names;
}

// What Framer's appear script animates from: not the element's look.
//
// `filter` belongs here too. Framer's word-by-word headline writes
// `opacity:0.001;filter:blur(12px);transform:translateY(28px)` into every word:
// the blur is the state BEFORE the reveal, and the runtime brings it to
// `blur(0)`. Left as a permanent style, the headline stays unreadable — measured
// on `rare-works`: 92 `blur(` rules in the release, and the hero title was a
// grey smear (see `docs/adr/0026-struktur-baum-als-vollwertige-seite.md`).
const START_STATE_PROPERTIES = ["opacity", "transform", "will-change", "filter"] as const;

type Counter = {
  ordinal: number;
  attrNames?: ReadonlySet<string>;
  // The drawings of the page's SVG layers by id (`symbolsOf`).
  symbols: ReadonlyMap<string, string>;
};

// Framer draws an SVG layer as `<svg><use href="#id"/></svg>` and keeps the drawings in
// one hidden container behind `#main` (`<div id="svg-templates">`, an `<svg id>` per
// drawing). The capture puts the drawing where the layer points at it, so the layer
// carries its own markup. A page whose container does not hold the id (the football
// export points at ids it does not carry) keeps the `<use>` as it is.
function symbolsOf(html: string): Map<string, string> {
  const symbols = new Map<string, string>();
  const start = html.indexOf('<div id="svg-templates"');
  if (start !== -1) {
    for (const child of scanNodes(html, start, html.length)[0]?.children ?? []) {
      const id = child.attrs["id"];
      if (child.tag === "svg" && child.svg !== null && id !== undefined && id !== "") symbols.set(id, child.svg);
    }
  }
  // Some exports put a named SVG outside the standard template container.
  // Keep the outer element of the use site so its own palette is retained.
  for (const match of html.matchAll(/<svg\b([^>]*)>([\s\S]*?)<\/svg\s*>/gi)) {
    const id = /\bid\s*=\s*["']([A-Za-z0-9_-]+)["']/i.exec(match[1] ?? "")?.[1];
    if (id !== undefined && !symbols.has(id)) symbols.set(id, match[2] ?? "");
  }
  return symbols;
}

const USE_OF_SYMBOL = /<use\b[^>]*?\bhref="#([^"]+)"[^>]*?(?:\/>|>\s*<\/use>)/g;

function withSymbols(svg: string, symbols: ReadonlyMap<string, string>): string {
  return svg.replace(USE_OF_SYMBOL, (use, id: string) => symbols.get(id) ?? use);
}

// Framer's "fit text" draws the words at their layout size and lets the
// `viewBox` of the `<svg>` scale them down. The Earn footer name carries
// `font-size:211px` in a box 1058.22 wide, so a visitor sees 19.94 % of the box
// width. The text is real text, not a graphic: it stays editable, and the
// ratio is what travels.
const FOREIGN_OBJECT = /<foreignObject\b[^>]*>([\s\S]*?)<\/foreignObject>/i;
const FIT_TEXT_MARKER = /framer-fit-text/;

function fitTextOf(svg: string, attrs: RawAttr): RawFitText | undefined {
  if (!FIT_TEXT_MARKER.test(svg)) return undefined;
  const inner = FOREIGN_OBJECT.exec(svg)?.[1];
  if (inner === undefined) return undefined;
  const content = extractText(inner);
  if (content === "") return undefined;
  const box = (attrs["viewbox"] ?? "").trim().split(/[\s,]+/).map(Number);
  const boxWidth = box[2];
  const boxHeight = box[3];
  if (box.length !== 4 || boxWidth === undefined || !Number.isFinite(boxWidth) || boxWidth <= 0) return undefined;
  if (boxHeight === undefined || !Number.isFinite(boxHeight) || boxHeight <= 0) return undefined;
  // The innermost element that carries the text style is the `<p>`; the
  // `foreignObject` itself only carries the overflow.
  let inline: IrVisual = {};
  for (const match of [...inner.matchAll(/<([a-zA-Z][\w:-]*)([^>]*)>/g)].reverse()) {
    const mapped = framerInlineToStyles(parseAttrs(match[2] ?? "")["style"]);
    if (mapped["fontSize"] !== undefined) {
      inline = mapped;
      break;
    }
  }
  // When the size is NOT written inline it comes from a preset class rule
  // (measured on `unifiersofjapan`: `<h1 class="framer-text
  // framer-styles-preset-1d2t81a">`, `--framer-font-size:248px` in the sheet).
  // The `<svg>` is drawn at that size and the viewBox is its line box, so the
  // ratio IS the geometry: `fontSize / viewBoxWidth`. Read as a graphic it would
  // be a picture; read as text with NO size it became an empty element — 0 px
  // instead of 205, and the section around it lost 846 px (659 px of the page).
  return { text: content, viewBoxWidth: boxWidth, viewBoxHeight: boxHeight, inline };
}


// A text in `white-space: pre`, `pre-wrap` or `break-spaces` is drawn with every space the
// author typed: "Hey, ich bin " is 22 px wider than "Hey, ich bin" on fluffy-rectangle, and
// "Meine  Referenzen" has two spaces between the words. The scan collapses spaces, so it
// keeps the text as written next to it; the cascade, which knows the white-space of the
// element (its own rule or the one it inherits), decides which of the two counts.
const SPACED_TEXT = new WeakMap<IrNode, string>();
const KEEPS_SPACES = /^(?:pre|pre-wrap|break-spaces)$/;

// The breakpoints of a page that ships no breakpoint channel: its own
// `<style data-framer-breakpoint-css>` block names each hash with its media
// query. Measured on last-studio — which has no `__framer__breakpoints` at all,
// six hashes and 326 hidden nodes:
//
//   @media(min-width: 1200px){.hidden-72rtr7{display:none!important}}
//   @media(min-width: 810px) and (max-width: 1199.98px){.hidden-tq1gxe{...}}
//   @media(max-width: 809.98px){.hidden-1ebocfq{...}}
//
// Without these ranges the mapper cannot place a `hidden-<hash>` on a device;
// every copy then looks visible everywhere and the device duplicates stack.
function breakpointsFromStyles(html: string, linkedCss: string | undefined): IrBreakpoint[] {
  const blocks = [html, linkedCss ?? ""];
  const out: IrBreakpoint[] = [];
  const seen = new Set<string>();
  for (const text of blocks) {
    if (text === "") continue;
    // The rule shape varies: `.hidden-<hash>` stands alone (last-studio) or
    // under a component ancestor (`.framer-BsqgT .hidden-72rtr7`, donutshop).
    // Both name the hash inside a media query — that is the part that matters.
    const pattern =
      /@media\s*\(([^{}]*?)\)\s*\{[^{}]*?\.hidden-([A-Za-z0-9_-]+)\s*\{[^}]*display\s*:\s*none[^}]*\}/g;
    for (const match of text.matchAll(pattern)) {
      const condition = match[1] ?? "";
      const hash = match[2] ?? "";
      if (hash === "" || seen.has(hash)) continue;
      const min = /min-width\s*:\s*([\d.]+)px/.exec(condition);
      const max = /max-width\s*:\s*([\d.]+)px/.exec(condition);
      if (min === null && max === null) continue;
      seen.add(hash);
      out.push({
        id: hash,
        minWidth: min === null ? 0 : Number.parseFloat(min[1] ?? "0"),
        maxWidth: max === null ? null : Number.parseFloat(max[1] ?? ""),
        name: null,
      });
    }
  }
  return out;
}

function toIrNode(raw: RawNode, counter: Counter, inheritedHidden: string[] = []): IrNode {
  counter.ordinal += 1;
  const attrs = raw.attrs;
  // The `ssr-variant` wrapper (measured in S0) is Framer's per-breakpoint
  // duplicate shell: it carries only the `hidden-<hash>` classes and exactly
  // one child. The capture dissolves it — the hidden hashes ride on the child
  // and the mapper's device merge folds the duplicates into one node.
  if (raw.classes.includes("ssr-variant") && raw.children.length === 1) {
    const hiddenAt = raw.classes
      .filter((entry) => entry.startsWith("hidden-"))
      .map((entry) => entry.slice("hidden-".length));
    // An outer wrapper and an inner one both hide the same subtree: the lists
    // add up. Replacing the inherited one would lose the outer scope, and the
    // inner copy would look visible where the outer already hid it.
    const both = [...new Set([...inheritedHidden, ...hiddenAt])];
    return toIrNode(raw.children[0] ?? raw, counter, both);
  }
  const classes = raw.classes.filter((entry) => !entry.startsWith("framer-v-"));
  // Framer hides elements without an `ssr-variant` wrapper too: the desktop
  // DOM of unifiersofjapan carries its side rails as
  // `<div class="framer-…-container hidden-nd6mjh hidden-bc4lxp">`. Read as
  // plain classes they stay visible on every device, the two 8 % rails
  // squeeze the section, and its cards shrink from 478 to 334 px at 900.
  const ownHidden = raw.classes
    .filter((entry) => entry.startsWith("hidden-"))
    .map((entry) => entry.slice("hidden-".length));
  const hiddenAt = [...new Set([...inheritedHidden, ...ownHidden])];
  const variantHashes = raw.classes
    .filter((entry) => entry.startsWith("framer-v-"))
    .map((entry) => entry.slice("framer-v-".length));
  const kind = raw.fitText === undefined ? kindFor(raw) : "fit-text";
  const named = Object.entries(attrs).filter(([name]) => counter.attrNames?.has(name) === true);
  const selectorAttrs = named.length > 0 ? Object.fromEntries(named) : undefined;
  const irAttrs = raw.tag === "select" && attrs["name"] !== undefined
    ? { ...(selectorAttrs ?? {}), name: attrs["name"] }
    : selectorAttrs;

  const states: IrState[] = [];
  const { visual, layout, box } = elementStyleToParts(attrs["style"]);
  // The SSR start state of an appear animation (`opacity:0.001;transform:…`)
  // is not the element's look: Framer's script animates it away on load. Kept
  // as a permanent style it hides the element for good, so it moves out of the
  // visual and into `appearInitial`, where the motion mapping reads it.
  const appearInitial: Record<string, string> = {};
  // Framer writes the same kind of start state for appear effects
  // (`data-framer-appear-id`) and for scroll reveals (`opacity:0` together with
  // a `translate` that moves the element in, or a blur it comes out of). Those
  // are never the intended look in a static import. A plain `opacity:0` is: the
  // closed menu of a phone header, a collapsed FAQ answer, a hover overlay
  // stay hidden as designed.
  const movesIn = visual["transform"] !== undefined && visual["transform"].trim() !== "none";
  const hasStartState =
    attrs["data-framer-appear-id"] !== undefined ||
    isRevealStart(visual["opacity"], visual["transform"], visual["filter"], visual["will-change"]);
  if (hasStartState) {
    for (const property of START_STATE_PROPERTIES) {
      const value = visual[property];
      if (value === undefined) continue;
      appearInitial[property] = value;
      delete visual[property];
    }
  }
  // A scroll reveal or a variant writes `will-change:transform` into the
  // inline style and puts the state BEFORE the animation there: the resting
  // look is in the class rules. Measured on the source page (the Earn
  // template): 47 of the 57 inline transforms with that marker are gone at
  // runtime. Kept as a permanent style, the testimonial quote stays scaled
  // to 60 % (672 px instead of 1125 px) for good.
  if (!hasStartState && movesIn && (visual["will-change"] ?? "").includes("transform")) {
    const split = splitAppearTransform(visual["transform"] as string);
    if (split.motion !== "") appearInitial["transform"] = split.motion;
    if (split.layout !== "") visual["transform"] = split.layout;
    else delete visual["transform"];
    delete visual["will-change"];
  }
  // The same convention for an effect that animates a property instead of
  // moving the element: Framer writes the state BEFORE the effect inline. The
  // marked word of the testimonial carries `background-size:0% 100%` and a
  // transition on it — the highlight grows to the full width when the block
  // appears. Kept as a permanent style, the word would stay unmarked for good.
  // The resting look comes from the class rules (or the initial value).
  const transition = visual["transition"];
  if (transition !== undefined) {
    for (const property of transitionPropertiesOf(transition)) {
      delete visual[property];
    }
    delete visual["transition"];
  }
  // A Ticker (marquee) is written with `opacity:0` and shown by Framer's script once it
  // has measured itself: the opacity is the state before the script, not the look.
  if (raw.tag === "section" && visual["opacity"] === "0" && visual["list-style-type"] === "none" && visual["place-items"] === "center") {
    delete visual["opacity"];
  }
  const textInline: Record<string, string> = {};
  for (const [property, value] of Object.entries(framerInlineToStyles(attrs["style"]))) {
    if (value !== undefined) textInline[property] = value;
  }
  if (raw.fitText !== undefined) {
    for (const [property, value] of Object.entries(fitTextStyles(raw.fitText))) {
      visual[property] = value;
    }
    // The fit text does not wrap — its `viewBox` was measured against one line
    // of words — and the text sits on the middle of the box.
    visual["white-space"] = "nowrap";
    // The source's `<svg>` is a flex box; as a text the words have to centre in
    // the full width, which `text-align` only does in a block box.
    visual["display"] = "block";
  }
  const text: IrTextContent | null =
    raw.text !== null && raw.text !== ""
      ? {
          content: raw.text,
          presetId: attrs["data-styles-preset"] ?? null,
          inline: textInline,
          tag: raw.tag,
        }
      : Object.keys(textInline).length > 0
        ? { content: "", presetId: attrs["data-styles-preset"] ?? null, inline: textInline, tag: raw.tag }
        : null;

  const layoutFull: IrLayout | undefined =
    Object.keys(layout).length > 0 ? { mode: "flow", ...layout } : undefined;

  states.push({
    device: "desktop",
    hiddenAt,
    variantHash: variantHashes[0] ?? null,
    visual,
    layout: layoutFull ?? null,
    box: Object.keys(box).length > 0 ? box : null,
    text,
  });

  const node: IrNode = {
    key: `n${counter.ordinal}`,
    kind,
    name: attrs["data-framer-name"] ?? null,
    // `<select>` (Ticket 03): the measured options and the selected value
    // travel from the raw node into the IR.
    ...(raw.options !== undefined ? { options: raw.options } : {}),
    ...(raw.selected !== undefined ? { selected: raw.selected } : {}),
    ...(raw.tag === "details" ? disclosureOf(raw) : {}),
    componentType: attrs["data-framer-component-type"] ?? null,
    ...(attrs["data-framer-module"] !== undefined
      ? {
          codeModule: {
            path: attrs["data-framer-module"],
            kind: attrs["data-framer-module-kind"] === "webgl-scene" ? "webgl-scene" as const : "module" as const,
            license: {
              id: attrs["data-framer-module-license"] ?? "unknown",
              note: attrs["data-framer-module-license-note"] ?? null,
            },
            posterUrl: attrs["data-framer-module-poster"] ?? null,
            adapter: attrs["data-framer-module-adapter"] === "wave-background" ? "wave-background" as const : "mount-export" as const,
          },
        }
      : {}),
    baseClasses: classes,
    ...(variantHashes.length > 0 ? { variantClasses: variantHashes.map((hash) => `framer-v-${hash}`) } : {}),
    ...(irAttrs === undefined ? {} : { attrs: irAttrs }),
    tag: raw.tag,
    href: attrs["href"] ?? null,
    ...(attrs["style"] !== undefined && attrs["style"] !== "" ? { inlineStyle: attrs["style"] } : {}),
    ...(raw.attrs["src"] !== undefined ? { assetUrl: raw.attrs["src"] } : {}),
    ...(attrs["data-framer-module-poster"] !== undefined
      ? { assetUrl: attrs["data-framer-module-poster"] }
      : {}),
    states,
    // The `hidden-<hash>` of an `ssr-variant` wrapper belongs to the ONE element
    // the wrapper dissolves into, not to its subtree. Framer's duplicates are
    // siblings, each wrapped on its own; passing the list down made every child
    // inherit its parent's device (refined: tablet 2.4 → 16.9 %). The device
    // that a nested copy belongs to is decided by the copy's own hash.
    children: raw.children
      .filter((child) => !NON_VISUAL_TAGS.has(child.tag))
      .map((child) => toIrNode(child, counter)),
    ...(attrs["id"] !== undefined && attrs["id"] !== "" ? { htmlId: attrs["id"] } : {}),
    ...(attrs["alt"] !== undefined ? { alt: attrs["alt"] } : {}),
    ...(attrs["target"] !== undefined ? { target: attrs["target"] } : {}),
    ...embedFieldsOf(raw.tag, attrs),
    ...(raw.innerHtml !== null ? { innerHtml: raw.innerHtml } : {}),
    ...(Object.keys(appearInitial).length > 0 ? { appearInitial } : {}),
    appearId: attrs["data-framer-appear-id"] ?? null,
    stylesPresetId: attrs["data-styles-preset"] ?? null,
    svg: raw.svg === null ? null : withSymbols(raw.svg, counter.symbols),
  };
  if (raw.spacedText !== undefined) SPACED_TEXT.set(node, raw.spacedText);
  return node;
}

function collectAssets(raw: RawNode, assets: IrAsset[]): void {
  // A picture can stand in a style attribute instead of an `<img>`: Framer
  // writes a tiled background as `background:url('…')` on a div (measured on
  // unifiersofjapan: the texture band at the footer had no asset at all, so the
  // rewrite had nothing to put there and the release asked the CDN).
  const addUrl = (url: string, alt: string | null): void => {
    if (url === "" || url.startsWith("data:") || assets.some((asset) => asset.url === url)) return;
    assets.push({ url, kind: "image", hash: null, alt, width: null, height: null });
  };
  if (raw.tag === "img") {
    const src = raw.attrs["src"];
    if (src !== undefined && src !== "") {
      const width = Number.parseInt(raw.attrs["width"] ?? "", 10);
      const height = Number.parseInt(raw.attrs["height"] ?? "", 10);
      assets.push({
        url: src,
        kind: "image",
        hash: null,
        alt: raw.attrs["alt"] !== undefined && raw.attrs["alt"] !== "" ? raw.attrs["alt"] : null,
        width: Number.isFinite(width) ? width : null,
        height: Number.isFinite(height) ? height : null,
      });
    }
    // A picture may name its file ONLY in `srcset`: Framer writes the ladder
    // there and leaves `src` at a one-pixel placeholder or out entirely.
    // Measured on `rare-works`: three collection images had no asset at all, so
    // the rewrite table had no entry for them, 4 CDN addresses stayed in the
    // bundle, the CSP blocked them and the pictures were broken.
    //
    // Only candidates with an address count. A `data:` URL holds a comma of its
    // own (`data:image/png;base64,AAAA`), so a naive split on every comma turned
    // its payload into an "image address" — measured while writing this test.
    // The asset is the file WITHOUT its query: that is the file the pipeline
    // downloads, and the ladder's entries only differ in that query.
    const srcset = raw.attrs["srcset"] ?? "";
    for (const match of srcset.matchAll(/(?:^|,)\s*((?:https?:\/\/|\/)[^\s,]+)/g)) {
      const url = match[1];
      if (url === undefined) continue;
      addUrl(url.split(/[?#]/)[0] ?? url, raw.attrs["alt"] !== undefined && raw.attrs["alt"] !== "" ? raw.attrs["alt"] : null);
    }
  }
  // `background-image` / `background` / `mask-image` in the element's own style.
  const style = raw.attrs["style"] ?? "";
  for (const match of style.matchAll(/url\((["']?)((?:https?:)?\/\/[^"')]+)\1\)/g)) {
    const url = match[2];
    if (url !== undefined) addUrl(url, raw.attrs["data-framer-name"] ?? null);
  }
  if (raw.tag === "video") {
    const src = raw.attrs["src"];
    if (src !== undefined && src !== "") {
      assets.push({ url: src, kind: "video", hash: null, alt: null, width: null, height: null });
    }
  }
  const poster = raw.attrs["data-framer-module-poster"];
  if (poster !== undefined && poster !== "" && !assets.some((asset) => asset.url === poster)) {
    assets.push({ url: poster, kind: "image", hash: null, alt: raw.attrs["data-framer-name"] ?? null, width: null, height: null });
  }
  for (const child of raw.children) collectAssets(child, assets);
}

function countNodes(node: IrNode): number {
  return 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);
}

// The two signatures Framer writes where its SSR leaves a hole for the runtime
// fills (measured on the live pages, 24.10.2026):
//
//   `height:100%;width:100%`  a code component's frame - the component draws
//                             itself in the browser (`unifiersofjapan`: cards)
//   `display:contents`        a wrapper without a box - the runtime swaps its
//                             children in (`donutshop`: the rating stars)
//
// Both are LEAF elements: an empty element that carries one of these and no
// children is a placeholder, not a layout box. A spacer (`height:24px`) or a
// sized frame does not match - the string is the whole measurement.
const PLACEHOLDER_SIGNATURES = ["height:100%;width:100%", "display:contents"] as const;

export function countRuntimePlaceholders(root: IrNode): {
  total: number;
  nodeKey: string | null;
  signatures: string[];
} {
  const found: { nodeKey: string; signature: string }[] = [];
  const visit = (node: IrNode): void => {
    if (node.children.length === 0 && node.inlineStyle !== null && node.inlineStyle !== undefined) {
      // The style attribute may carry more than the signature; the signature
      // only has to be one of its declarations (`height:100%;width:100%` is
      // written verbatim, `display:contents` may arrive with spaces).
      const normalised = node.inlineStyle.replace(/\s+/g, "");
      for (const signature of PLACEHOLDER_SIGNATURES) {
        if (normalised.includes(signature.replace(/\s+/g, ""))) {
          found.push({ nodeKey: node.key, signature });
          break;
        }
      }
    }
    node.children.forEach(visit);
  };
  visit(root);
  const signatures = [...new Set(found.map((entry) => entry.signature))];
  return {
    total: found.length,
    nodeKey: found[0]?.nodeKey ?? null,
    signatures,
  };
}

function matchingBrace(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote !== null) {
      if (char === "\\") {
        index += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

// The static channel has no media-query evaluator. Framer writes the active
// light/dark overrides as pure `prefers-color-scheme` media blocks; unwrap the
// selected one and drop the other so tokens, class rules and inline styles all
// see the same palette. Regular width/support media queries keep their wrapper.
function applyColorSchemeToStyleBlocks(html: string, scheme: "light" | "dark"): string {
  return html.replace(
    /<style([^>]*)>([\s\S]*?)<\/style>/gi,
    (_match, attributes: string, css: string) => `<style${attributes}>${applyColorScheme(css, scheme)}</style>`,
  );
}

function applyColorScheme(css: string, scheme: "light" | "dark"): string {
  let output = "";
  let index = 0;
  while (index < css.length) {
    const start = css.indexOf("@media", index);
    if (start < 0) {
      output += css.slice(index);
      break;
    }
    const open = css.indexOf("{", start);
    if (open < 0) {
      output += css.slice(index);
      break;
    }
    const close = matchingBrace(css, open);
    if (close < 0) {
      output += css.slice(index);
      break;
    }
    output += css.slice(index, start);
    const condition = css.slice(start + 6, open).trim();
    const inner = css.slice(open + 1, close);
    const terms = condition
      .toLowerCase()
      .replace(/\s+/g, " ")
      .split(/\s+and\s+/)
      .map((term) => term.trim().replace(/^\(|\)$/g, ""));
    const colorTerm = terms.find((term) => term.startsWith("prefers-color-scheme"));
    if (colorTerm !== undefined) {
      const others = terms.filter((term) => !term.startsWith("prefers-color-scheme"));
      if (colorTerm.includes(scheme)) {
        const resolved = applyColorScheme(inner, scheme);
        const wrapper = others.map((term) => `(${term})`).join(" and ");
        output += wrapper === "" ? resolved : `@media ${wrapper} {${resolved}}`;
      }
    } else {
      output += `@media ${condition} {${applyColorScheme(inner, scheme)}}`;
    }
    index = close + 1;
  }
  return output;
}

function bodyStyleOf(
  cssText: string,
  colors: readonly { id: string; value: string }[],
): { background?: string; color?: string } | undefined {
  const vars: Vars = {};
  for (const token of colors) vars[`--token-${token.id}`] = token.value;
  // resolveVars deliberately keeps token variables with their fallback so the
  // theme mapping can see them. Page chrome needs the concrete paint value,
  // because the body has no theme token of its own.
  const concrete = (value: string): string => {
    const match = /^var\(\s*--token-([a-z0-9_-]+)\s*(?:,[\s\S]*)?\)$/i.exec(value.trim());
    if (match !== null) {
      const found = colors.find((token) => token.id === match[1]);
      if (found !== undefined) return found.value;
    }
    return resolveVars(value.trim(), vars);
  };
  let body: { background?: string; color?: string } | undefined;
  for (const match of cssText.matchAll(/(?:^|[}\s])(?:html|body)\s*\{([^}]*)\}/gi)) {
    const declarations = parseDeclarations(match[1] ?? "");
    const background = declarations["background-color"] ?? declarations["background"];
    if (background !== undefined) {
      const resolved = concrete(background);
      if (!/(?:url|gradient|image)\(/i.test(resolved)) {
        body ??= {};
        body.background = resolved;
      }
    }
    if (declarations["color"] !== undefined) {
      body ??= {};
      body.color = concrete(declarations["color"]);
    }
  }
  return body;
}

export function captureHtml(input: CaptureHtmlInput): FramerIrDocument {
  const html = input.html;
  const scheme = input.colorScheme ?? "light";
  const styleHtml = applyColorSchemeToStyleBlocks(html, scheme);
  const findings: IrFinding[] = [];
  const assets: IrAsset[] = [];
  const contentHash = createHash("sha256").update(html).digest("hex").slice(0, 32);

  // --- the three static data channels (B1/B2/B9)
  const appearJson = scriptJson(html, "__framer__appearAnimationsContent");
  const breakpointsJson = scriptJson(html, "__framer__breakpoints");
  const handoverJson = scriptJson(html, "__framer__handoverData");

  const breakpoints: IrBreakpoint[] = [];
  if (breakpointsJson !== null) {
    try {
      const parsed = JSON.parse(breakpointsJson) as { hash?: string; mediaQuery?: string }[];
      for (const entry of parsed) {
        const hash = entry.hash;
        const mediaQuery = entry.mediaQuery;
        if (hash === undefined || mediaQuery === undefined) continue;
        const min = /min-width:\s*([\d.]+)px/.exec(mediaQuery);
        const max = /max-width:\s*([\d.]+)px/.exec(mediaQuery);
        breakpoints.push({
          id: hash,
          minWidth: min !== null ? Number.parseFloat(min[1] ?? "0") : 0,
          maxWidth: max !== null ? Number.parseFloat(max[1] ?? "") : null,
          name: null,
        });
      }
    } catch {
      findings.push({
        kind: "unsupported-declaration",
        nodeKey: null,
        message: "Der Breakpoint-Kanal (__framer__breakpoints) ist kein lesbares JSON.",
        evidence: "__framer__breakpoints",
        severity: "warn",
        suggestion: "Import ohne Breakpoint-Mapping: alle Gerätewerte fallen auf Desktop zurück.",
      });
    }
  }
  // Dedupe: the hydrate attribute repeats the same hashes (measured in S0).
  const seenBreakpoints = new Set<string>();
  const uniqueBreakpoints = breakpoints.filter((entry) => {
    if (seenBreakpoints.has(entry.id)) return false;
    seenBreakpoints.add(entry.id);
    return true;
  });
  // A page can hide its copies per breakpoint WITHOUT shipping the breakpoint
  // channel (measured on last-studio: no `__framer__breakpoints`, but 326 nodes
  // carry `hidden-wexuja`, and its sheet holds `min-width:1200px` /
  // `min-width:810px`). Without the ranges the mapper cannot place a hash, so
  // `visibleDevicesOf` calls every copy visible everywhere and nothing folds —
  // the device copies stack (9354 → 17378 px). The hashes and their ranges are
  // in the page; read them where the channel is missing.
  if (uniqueBreakpoints.length === 0) {
    for (const entry of breakpointsFromStyles(html, input.css)) {
      if (seenBreakpoints.has(entry.id)) continue;
      seenBreakpoints.add(entry.id);
      uniqueBreakpoints.push(entry);
    }
  }

  if (handoverJson !== null) {
    findings.push({
      kind: "cms",
      nodeKey: null,
      message:
        "Die Seite nutzt Framer-CMS (handoverData vorhanden). Die Sammlungsinhalte, die das Server-HTML ausliefert, stehen im Baum; was die Runtime erst im Browser nachlädt, fehlt - wie überall sonst auf der Seite.",
      evidence: "__framer__handoverData",
      severity: "info",
      suggestion:
        "Die importierten Einträge im Editor prüfen. Fehlt ein Eintrag, ist er nicht im SSR: den Inhalt von Hand anlegen oder die Seite über einen Mirror importieren, der ihn enthält.",
    });
  }

  const cssText = applyColorScheme(`${readAllCss(styleHtml, input.rootDir)}\n${input.css ?? ""}`, scheme);
  const attrNames = attributeNamesIn(cssText);

  // --- the element tree under #main
  const mainStart = html.indexOf('<div id="main"');
  let root: IrNode;
  if (mainStart === -1) {
    root = emptyRoot();
    findings.push({
      kind: "unknown-node",
      nodeKey: null,
      message: 'Kein <div id="main"> gefunden — die Seite ist kein Framer-Export?',
      evidence: "<div id=main>",
      severity: "block",
      suggestion: "Quelle prüfen: der Import liest Framer-SSR-HTML, kein beliebiges HTML.",
    });
  } else {
    const scanned = scanNodes(html, mainStart, html.length);
    const main = scanned[0];
    if (main === undefined) {
      root = emptyRoot();
    } else {
      const counter: Counter = { ordinal: 0, attrNames, symbols: symbolsOf(html) };
      const children = main.children
        // Inline <style>/<script> inside the tree is read separately and must
        // never become page text.
        .filter((child) => !NON_VISUAL_TAGS.has(child.tag))
        .map((child) => toIrNode(child, counter));
      root = {
        key: "root",
        kind: "frame",
        name: null,
        componentType: null,
        // The classes of `#main` itself (`framer-QDc12 framer-uhV7E …`): the
        // preset rules are written as `.framer-uhV7E .framer-styles-preset-x`,
        // so without them no descendant selector under the page ever matches.
        baseClasses: main.classes.filter((name) => !name.startsWith("framer-v-") && name !== "ssr-variant"),
        tag: "root",
        href: null,
        states: [
          {
            device: "desktop",
            hiddenAt: [],
            variantHash: null,
            visual: {},
            layout: null,
            box: null,
            text: null,
          },
        ],
        children,
        appearId: null,
        stylesPresetId: null,
        svg: null,
      };
      collectAssets(main, assets);
    }
  }

  // --- styles: tokens, font faces, hidden rules
  const colors: { id: string; name: string | null; value: string }[] = [];
  for (const match of styleHtml.matchAll(/--token-([a-z0-9_-]+):\s*([^;}]+)/gi)) {
    const id = match[1] ?? "";
    const value = (match[2] ?? "").trim();
    if (id === "" || value === "") continue;
    const existing = colors.find((entry) => entry.id === id);
    // The unwrapped color-scheme override sits after the base token; the
    // cascade's last declaration wins.
    if (existing !== undefined) {
      existing.value = value;
      continue;
    }
    colors.push({ id, name: null, value });
  }

  const fonts: IrFontFace[] = [];
  // Every block with a `@font-face`, once: the marked block is one of them, and
  // reading it twice listed every face twice (the second copy had no file, so
  // the asset report counted a failure per face).
  const fontSource = `${fontFaceStyles(html)}\n${readLinkedCss(html, input.rootDir)}\n${input.css ?? ""}`;
  for (const match of fontSource.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = match[1] ?? "";
    const family = /font-family:\s*"?([^";]+)"?/.exec(body)?.[1];
    if (family === undefined) continue;
    const weight = /font-weight:\s*(\d+)/.exec(body)?.[1];
    const fontStyle = /font-style:\s*([^;]+)/.exec(body)?.[1];
    const srcs = [...body.matchAll(/src:\s*url\(([^)]+)\)/g)].map((entry) =>
      (entry[1] ?? "").replace(/["']/g, ""),
    );
    const unicodeRange = /unicode-range:\s*([^;}]+)/.exec(body)?.[1] ?? null;
    fonts.push({
      family: family.trim(),
      weight: weight !== undefined ? Number.parseInt(weight, 10) : null,
      style: fontStyle !== undefined ? fontStyle.trim() : null,
      src: srcs,
      unicodeRange,
    });
  }
  if (fonts.length > 0) {
    findings.push({
      kind: "font-subset",
      nodeKey: null,
      message: `${fonts.length} @font-face-Subsets gefunden (CDN-URLs) — DSGVO-Umschreibung folgt in S2.3b.`,
      evidence: "data-framer-font-css",
      severity: "info",
      suggestion: "Font-Dateien holen, deduplizieren und self-hosted einbinden (Task 2.3b).",
    });
  }

  // --- Lenis detection (B8): the SmoothScroll chunk in the markup or scripts
  if (/SmoothScroll|lenis/i.test(html)) {
    findings.push({
      kind: "smooth-scroll",
      nodeKey: null,
      message: "Smooth-Scroll (Lenis) ist aktiv — Senify führt das über das Site-Profil.",
      evidence: "SmoothScroll_Prod / lenis im Markup",
      severity: "warn",
      suggestion: "Profil-Zuordnung prüfen: Scroll-Steuerung wird nicht 1:1 übernommen.",
    });
  }

  // --- endless loops from the appear channel (befund §4: ticker marquee)
  if (appearJson !== null) {
    try {
      const parsed = JSON.parse(appearJson) as Record<string, unknown>;
      let loopCount = 0;
      for (const entry of Object.values(parsed)) {
        if (isLoopEntry(entry)) loopCount += 1;
      }
      if (loopCount > 0) {
        findings.push({
          kind: "loop-animation",
          nodeKey: null,
          message: `${loopCount} Endlos-Loops erkannt — der Mapper bildet sie auf Marquee-Presets ab, wo ein Preset passt.`,
          evidence: "__framer__appearAnimationsContent",
          severity: "info",
          suggestion: "Prüfen, ob das marquee-Preset die Loop-Form abbilden kann.",
        });
      }
    } catch {
      findings.push({
        kind: "unsupported-declaration",
        nodeKey: null,
        message: "Der Appear-Kanal ist kein lesbares JSON — Animationen fallen auf die Platte zurück.",
        evidence: "__framer__appearAnimationsContent",
        severity: "warn",
        suggestion: "Browser-Probe (S2) als Rückfallebene nutzen.",
      });
    }
  }

  // --- class rules: Framer carries most layout/visual values in classes,
  // while the existing inline path only sees the style attribute. Read the
  // simple class rules before mapping so the browser gate measures the real
  // import rather than an unstyled document.
  // Internal links become root-relative against THIS page's path, so they keep
  // working when the pages are imported under their own paths.
  rewriteLinks(
    root,
    input.sourcePath ?? (input.url === undefined || input.url === null ? "/" : pathOf(input.url)),
    input.url === undefined || input.url === null ? null : originOf(input.url),
  );
  const applied = applyClassRules(root, cssText);
  applyFitTextBoxes(root);
  const bodyStyle = bodyStyleOf(cssText, colors);
  if (applied.skippedPseudo > 0) {
    findings.push({
      kind: "unsupported-declaration",
      nodeKey: null,
      message: `${applied.skippedPseudo} Regeln mit Pseudo-Zustand (Hover, Fokus, ::before …) nicht übernommen.`,
      evidence: ":hover / :focus / ::before",
      severity: "info",
      suggestion: "Zustände nach dem Import im Editor ergänzen; sie fließen nicht mehr in den Basisstil ein.",
    });
  }

  // A graphic in a style value, carried as a data URL, cannot become a style
  // value: ADR-0005 keeps `data:image/svg+xml` out of CSS values, because SVG
  // can carry a script. The graphic becomes an asset instead — the asset
  // pipeline cleans the SVG up and the value names the asset. The finding
  // counts the source; a failed takeover stays visible in the asset report and
  // the build warnings.
  const dataUrlValues = dataUrlValuesOf(root);
  const wertAssets = dataUrlsInValues(root);
  for (const url of wertAssets) {
    if (assets.some((asset) => asset.url === url)) continue;
    assets.push({ url, kind: "image", hash: null, alt: null, width: null, height: null });
  }
  // The other half of the same rule: a picture named by a CLASS rule. The
  // cascade above writes the rule's `background-image: url(…)` into the
  // node's state, and `collectAssets` only reads the element's own style
  // attribute. Without this collection the download table stays empty for
  // these pictures — and the node style, the theme CSS and the payload's CSS
  // copy all keep pointing at the source's CDN (ADR-0010 §8).
  for (const url of remoteUrlsInValues(root)) {
    if (assets.some((asset) => asset.url === url)) continue;
    assets.push({ url, kind: "image", hash: null, alt: null, width: null, height: null });
  }
  if (dataUrlValues.length > 0) {
    findings.push({
      kind: "unsupported-declaration",
      nodeKey: null,
      message: `${dataUrlValues.length} Grafik(en) als Data-URL in einem Stilausdruck werden als lokales Asset übernommen; im ausgelieferten CSS steht die Asset-Adresse (ADR-0005).`,
      evidence: dataUrlValues.slice(0, 3).join(", "),
      severity: "info",
      suggestion:
        "Nichts zu tun. Schlägt die Übernahme einer Grafik fehl, nennen der Asset-Bericht und die Bau-Warnung die Stelle.",
    });
  }

  // A page can carry `data-framer-appear-id` without the appear channel: the
  // server HTML marks the elements Framer animates, but the JSON that says HOW
  // is missing. Measured on donutshop (unframer's own export): 51 marked
  // elements, no channel, no inline start state — the source has an animation
  // the SSR never describes. Before this finding those 51 elements moved from
  // "not captured" to "not mentioned", which is the silent failure U5 b names.
  const appearSpecs = readAppearSpecs(html);
  // The inline start state is the other half of the effect and is present far
  // more often than the channel: on `rare-works` the channel names 8 ids while
  // 328 further elements carry a start state. The channel wins for the ids it
  // names (its timing is measured), the derivation fills the rest (its timing
  // is an assumption the finding names).
  const derived = deriveAppearFromStartState(html, root);
  const allSpecs = [...appearSpecs, ...derived];
  const markedIds: string[] = [];
  const collectMarked = (node: IrNode): void => {
    if (node.appearId !== null) markedIds.push(node.appearId);
    node.children.forEach(collectMarked);
  };
  collectMarked(root);
  if (derived.length > 0) {
    findings.push({
      kind: "unsupported-declaration",
      nodeKey: null,
      message:
        appearSpecs.length > 0
          ? `${derived.length} weitere Einblendung(en) sind aus dem Startzustand im Inline-Stil abgeleitet, weil der Appear-Kanal sie nicht nennt — die Bewegung stimmt, die Dauer ist eine Annahme (${DERIVED_DURATION} s, Versatz ${DERIVED_STAGGER * 1000} ms zwischen gleichartigen Geschwistern), weil die Quelle sie nur im Browser nennt.`
          : `${markedIds.length} Element(e) tragen eine Framer-Appear-id ohne Appear-Kanal. Aus dem Startzustand im Inline-Stil sind ${derived.length} Einblendung(en) abgeleitet — die Bewegung stimmt, die Dauer ist eine Annahme (${DERIVED_DURATION} s), weil die Quelle sie nicht nennt.`,
      evidence: derived.slice(0, 3).map((spec) => spec.appearId).join(", "),
      severity: "info",
      suggestion:
        "Die Dauer im Editor prüfen und an die Quelle angleichen; die Bewegung (Versatz, Skalierung, Drehung, Weichzeichner) stammt aus dem Startzustand.",
    });
  } else if (markedIds.length > 0 && appearSpecs.length === 0) {
    findings.push({
      kind: "unsupported-declaration",
      nodeKey: null,
      message: `${markedIds.length} Element(e) tragen eine Framer-Appear-id, aber die Seite liefert weder einen Appear-Kanal noch einen lesbaren Startzustand — die Einblendung wird nicht nachgebaut.`,
      evidence: markedIds.slice(0, 3).join(", "),
      severity: "warn",
      suggestion:
        "Den Effekt im Editor von Hand setzen oder die Seite über einen Mirror importieren, der den Kanal enthält. Die Elemente selbst bleiben sichtbar.",
    });
  }

  // A container the SSR leaves EMPTY and the runtime fills in the browser.
  //
  // Framer's SSR does not render code components; it writes a placeholder and
  // lets the hydrated page fill it (measured on the live pages, 24.10.2026):
  //
  //   unifiersofjapan  `<div style="height:100%;width:100%"></div>`  15x
  //                    `viewBox="0 0 524 676"`  SSR 0, rendered DOM 49
  //   donutshop        `<div style="display:contents"></div>`         9x
  //                    `viewBox="0 0 256 256"`  SSR 0, rendered DOM 3
  //
  // The import cannot read what the SSR does not contain - that is a boundary
  // of the source. What it CAN do is say so: before this finding the page came
  // out with 15 empty boxes and the report mentioned none of them, so the
  // reader saw a gap without a reason. Severity stays `info`: the release runs
  // the original runtime, which fills the boxes.
  const placeholders = countRuntimePlaceholders(root);
  if (placeholders.total > 0) {
    findings.push({
      kind: "code-component",
      nodeKey: placeholders.nodeKey,
      message: `${placeholders.total} leere Platzhalter, die erst die Framer-Runtime im Browser f�llt - im Server-HTML steht an ihrer Stelle nur ein leeres Element. Der Baum kann sie nicht zeigen; der Release schon (er f�hrt die Original-Runtime).`,
      evidence: placeholders.signatures.join(", "),
      severity: "info",
      suggestion:
        "Wenn die Seite im Editor vollst�ndig aussehen soll, den Inhalt als eigenes Element nachbauen; sonst zeigt ihn der Release.",
    });
  }

  const pagePath = input.pagePath ?? "/";
  const pageCount = countNodes(root);  if (pageCount > 1) {
    // The devices arrive as SSR variant duplicates; the mapper merges them.
    findings.push({
      kind: "breakpoint-collapse",
      nodeKey: null,
      message: `${pageCount} Elemente gelesen — die Geräte-Varianten werden im Mapper zu einem Knoten je Element zusammengezogen.`,
      evidence: "ssr-variant / framer-v-*",
      severity: "info",
      suggestion: "Geräte-Merge (S1.5) prüft die Basis-Klassen-Schnitt.",
    });
  }

  // The social image of the page is the poster of a page-level payload
  // (ADR-0010 §7, mandatory on import). It is an asset like every other one:
  // without it in the list the pipeline never downloads it, and the editor's
  // carrier has nothing to show but the plate. The image is the SOURCE's own,
  // so the poster shows what the page shows. Added once, at the end, so a page
  // that also shows the image in its markup does not list it twice.
  const pageOgImage = metaContent(html, "og:image");
  if (
    pageOgImage !== null &&
    /^https?:\/\//i.test(pageOgImage) &&
    !assets.some((asset) => asset.url === pageOgImage)
  ) {
    assets.push({
      url: pageOgImage,
      kind: "image",
      hash: null,
      alt: "Vorschaubild der Originalseite",
      width: null,
      height: null,
    });
  }

  const { droppedAlternates, ...head } = pageMeta(html, input.url);
  for (const href of droppedAlternates) {
    findings.push({
      kind: "locale",
      nodeKey: null,
      message: `Ein Sprachverweis zeigt auf "${href}", nicht auf eine Seite dieser Site; er wird nicht als Sprachfassung uebernommen.`,
      evidence: href,
      severity: "info",
      suggestion:
        "Die Sprachfassung liegt auf einer anderen Adresse; ein eigener Import-Lauf dorthin legt sie als Seite an.",
    });
  }

  return {
    ir: IR_VERSION,
    source: {
      kind: "html",
      url: input.url ?? null,
      projectId: null,
      capturedAt: new Date().toISOString(),
      contentHash,
    },
    breakpoints: uniqueBreakpoints,
    pages: [
      {
        path: pagePath,
        title: input.title ?? htmlTitle(html),
        ...head,
        root,
      },
    ],
    styles: {
      colors,
      textPresets: readTextPresets(html, readLinkedCss(html, input.rootDir)),
      fonts,
      ...(bodyStyle === undefined ? {} : { body: bodyStyle }),
    },
    assets,
    motion: readAppearMotion(html, root),
    appear: allSpecs,
    findings,
  };
}

// Framer's SSR writes every appear/scroll-reveal effect into one JSON block
// (`__framer__appearAnimationsContent`): per `data-framer-appear-id`, the start
// state, the end state and a spring (`stiffness`, `damping`, `mass`, `delay`),
// once as `default` and once per breakpoint hash (null = no effect there). The
// start state is also written inline on the element, which the capture strips
// from the visual (`appearInitial`), so the effect is read from here.
type AppearState = { opacity?: number; x?: number; y?: number; scale?: number };
type AppearTransition = { type?: string; stiffness?: number; damping?: number; mass?: number; delay?: number; duration?: number };

// The full appear spec, keyed by appear id: what the CSS compiler needs beyond
// the reduced samples (every breakpoint variant, rotate/skew, the raw spring).
function readAppearSpecs(html: string): IrAppearSpec[] {
  const block = /<script[^>]*id="__framer__appearAnimationsContent"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (block === undefined) return [];
  let entries: unknown;
  try {
    entries = JSON.parse(block);
  } catch {
    return [];
  }
  if (typeof entries !== "object" || entries === null) return [];
  const specs: IrAppearSpec[] = [];
  for (const [appearId, byDevice] of Object.entries(entries as Record<string, unknown>)) {
    if (typeof byDevice !== "object" || byDevice === null) continue;
    const variants: Record<string, IrAppearVariant | null> = {};
    for (const [hash, variant] of Object.entries(byDevice as Record<string, unknown>)) {
      if (typeof variant !== "object" || variant === null) {
        variants[hash] = null;
        continue;
      }
      const entry = variant as {
        initial?: IrAppearState;
        animate?: (IrAppearState & { transition?: IrAppearTransition }) | null;
      };
      variants[hash] = {
        ...(entry.initial === undefined ? {} : { initial: entry.initial }),
        ...(entry.animate === undefined ? {} : { animate: entry.animate }),
      };
    }
    if (Object.keys(variants).length === 0) continue;
    specs.push({ appearId, variants });
  }
  return specs;
}

// A page without the appear channel still writes the state BEFORE the effect
// into the inline style (`opacity:0.001; transform:scale(1.2) rotate(10deg)`).
// That start state is half of the effect: the other half is always the element
// at rest. Derived this way the motion is real (the same transform the browser
// would animate from), but the TIMING is not in the page — the channel that
// carries it is missing. `DERIVED_DURATION` is stated as an assumption in the
// finding rather than passed off as measured.
const DERIVED_DURATION = 0.6;

// The same derivation, but for an element the source never marked. Measured on
// `rare-works` (25.10.2026): 336 nodes carry a start state, 328 of them WITHOUT
// `data-framer-appear-id` — the words of the headlines (`blur(12px)` +
// `translateY(28px)`, one per word, 50 ms apart) and the cards that slide in.
// Only 8 were marked, so the previous rule derived 8 effects and left 328
// elements frozen in their start state. What the browser runs is measurable
// (WAAPI: 1000–1100 ms, 50 ms stagger, `blur(12px)→blur(0px)`), but it is not
// in the server HTML; the derived effect therefore states its assumed timing.
//
// The stagger is the one number the page DOES imply: the words of one headline
// stand as siblings, and Framer's own channel uses 50 ms. A group of siblings
// with the same start state is read as one cascade, so the words do not all
// arrive at once.
const DERIVED_STAGGER = 0.05;

// Which elements are a reveal at all. A plain `opacity:0` without a movement is
// a DESIGNED hidden state (closed menu, collapsed answer, hover overlay) and is
// never derived. The `will-change:transform` marker is the exception: it names
// the pure fade, a reveal without movement (see `isRevealStart`).
function isDerivedReveal(initial: Record<string, string>): boolean {
  const opacity = Number.parseFloat(initial["opacity"] ?? "1");
  if (!Number.isFinite(opacity) || opacity > 0.01) return false;
  const transform = (initial["transform"] ?? "").trim();
  const blur = Number.parseFloat(/blur\(([\d.]+)px\)/.exec(initial["filter"] ?? "")?.[1] ?? "0");
  const moves = transform !== "" && transform !== "none";
  // A deblur alone is a reveal too: the word arrives out of focus, in place.
  return moves || (Number.isFinite(blur) && blur > 0.5) || (initial["will-change"] ?? "").includes("transform");
}

// A "Page Loader" is the opposite of a reveal: Framer shows it while the page
// builds and fades it OUT afterwards. Read as a reveal it plays backwards — the
// overlay that should disappear is animated to `opacity:1` and covers the whole
// page for good. Measured on `rare-works`: the loader is `position: fixed`, 1440
// × 900, `z-index: 10`, and the source leaves it at `opacity: 0`; our baked page
// showed a white splash over the hero.
//
// The tell is its own name: Framer labels the element `Page Loader`, the
// published Origin page labels its overlay `Preloader (Show Once content)`.
// A start state that carries one of these words is not a reveal.
const LOADER_NAME = /page[\s_-]*loader|preloader|loader|splash|intro|curtain/i;

function isLoader(node: IrNode): boolean {
  const name = node.name ?? "";
  if (LOADER_NAME.test(name)) return true;
  // A start state on a FIXED element that sits above the page is the same shape,
  // even when the name is missing. The position travels in the node's `box`
  // (the capture reads it there), the `z-index` in the visual.
  const initial = node.appearInitial;
  if (initial === undefined) return false;
  // The position and the stacking travel in the node's `box` (the capture reads
  // `position`/`inset`/`z-index` there).
  const box = node.states[0]?.box;
  return (box?.position ?? "") === "fixed" && box?.zIndex !== undefined;
}

// The inline start state of an element, read as the state an animation begins
// from. Only the properties a reveal can express are taken; the rest of the
// inline style is the look and stays where it is.
function parseStartState(declarations: Record<string, string>): IrAppearState | undefined {
  const state: IrAppearState = {};
  const opacity = Number.parseFloat(declarations["opacity"] ?? "");
  if (Number.isFinite(opacity)) state.opacity = opacity;
  const transform = declarations["transform"] ?? "";
  const numbers = (name: string): number | undefined => {
    // `translateX` must not match `translate3d`, and `scale` must not match
    // `scaleX`: the regex is anchored on the exact function name.
    const match = new RegExp(`(?:^|[\\s,(])${name}\\(([^)]*)\\)`).exec(transform);
    if (match === null) return undefined;
    const value = Number.parseFloat((match[1] ?? "").split(",")[0] ?? "");
    return Number.isFinite(value) ? value : undefined;
  };
  const translateX = numbers("translateX");
  const translateY = numbers("translateY");
  const scale = numbers("scale");
  const rotate = numbers("rotate");
  const rotateX = numbers("rotateX");
  const rotateY = numbers("rotateY");
  const perspective = numbers("perspective");
  if (translateX !== undefined && translateX !== 0) state.x = translateX;
  if (translateY !== undefined && translateY !== 0) state.y = translateY;
  if (scale !== undefined && scale !== 1) state.scale = scale;
  if (rotate !== undefined && rotate !== 0) state.rotate = rotate;
  if (rotateX !== undefined && rotateX !== 0) state.rotateX = rotateX;
  if (rotateY !== undefined && rotateY !== 0) state.rotateY = rotateY;
  if (perspective !== undefined && perspective !== 0) state.transformPerspective = perspective;
  const blur = Number.parseFloat(/blur\(([\d.]+)px\)/.exec(declarations["filter"] ?? "")?.[1] ?? "");
  if (Number.isFinite(blur) && blur > 0.5) state.blur = blur;
  return Object.keys(state).length === 0 ? undefined : state;
}

// The state the element comes to rest in: its own layout. A deblur ends at
// `blur(0px)` — writing `undefined` would make the browser interpolate from
// `blur(12px)` to `none`, which is a different (and in some engines a
// non-interpolable) pair of values.
function restStateOf(initial: IrAppearState, duration: number, delay = 0): IrAppearState & {
  transition: IrAppearTransition;
} {
  return {
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    rotate: 0,
    rotateX: 0,
    rotateY: 0,
    skewX: 0,
    skewY: 0,
    ...(initial.blur === undefined ? {} : { blur: 0 }),
    ...(initial.transformPerspective === undefined
      ? {}
      : { transformPerspective: initial.transformPerspective }),
    transition: { type: "duration", duration, ...(delay === 0 ? {} : { delay }) },
  };
}

// The same start state in sibling elements is one cascade, not N separate
// effects: Framer writes the words of a headline as siblings that all carry the
// same `opacity:0.001` and differ only in their text. The stagger is read from
// the running page (50 ms on `rare-works`); with no sibling there is no delay.
function staggerIndexOf(node: IrNode, parent: IrNode | undefined): number {
  if (parent === undefined) return 0;
  const signature = JSON.stringify(node.appearInitial ?? {});
  if (signature === "{}") return 0;
  let index = 0;
  for (const sibling of parent.children) {
    if (sibling === node) return index;
    if (JSON.stringify(sibling.appearInitial ?? {}) === signature) index += 1;
  }
  return index;
}

function deriveAppearFromStartState(html: string, root: IrNode): IrAppearSpec[] {
  // A channel, when present, is the truth for the elements it NAMES. It never
  // names all of them: on `rare-works` the channel covers 8 ids while 328
  // further elements carry a start state (the words of the headlines, the cards
  // that slide in). Those used to be skipped together with the whole page, so
  // the tree showed them frozen at `opacity:0.001`. Derivation now runs in both
  // cases and only skips the ids the channel already describes.
  const channel = readAppearSpecs(html);
  const covered = new Set(channel.map((spec) => spec.appearId));
  const specs: IrAppearSpec[] = [];
  let counter = 0;
  const walk = (node: IrNode, parent: IrNode | undefined): void => {
    const initial = node.appearInitial;
    // A loader is not a reveal: it fades OUT. Read as one it plays backwards and
    // covers the page (measured: 1440 × 900, `position: fixed`, `z-index: 10`).
    if (node.appearInitial !== undefined && isLoader(node)) {
      // Its start state was the VISIBLE one; the resting state is hidden. The
      // element keeps the hidden state it already carries in its own CSS and
      // gets no animation at all.
      delete node.appearInitial;
    } else if (initial !== undefined && isDerivedReveal(initial) && (node.appearId === null || !covered.has(node.appearId))) {
      const state = parseStartState(initial);
      if (state !== undefined) {
        // An element the source marked keeps its own id (the report counts the
        // marks). An unmarked one gets a derived id, so the compiled rule can
        // find its node and the two kinds stay distinguishable.
        let id = node.appearId;
        if (id === null) {
          counter += 1;
          id = `derived-${counter}`;
          node.derivedAppearId = id;
        }
        const stagger = DERIVED_STAGGER * staggerIndexOf(node, parent);
        specs.push({
          appearId: id,
          variants: {
            default: {
              initial: state,
              animate: restStateOf(state, DERIVED_DURATION, stagger),
            },
          },
        });
      }
    }
    for (const child of node.children) walk(child, node);
  };
  walk(root, undefined);
  return specs;
}

function readAppearMotion(html: string, root: IrNode): IrMotionSample[] {
  const block = /<script[^>]*id="__framer__appearAnimationsContent"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (block === undefined) return [];
  let entries: unknown;
  try {
    entries = JSON.parse(block);
  } catch {
    return [];
  }
  if (typeof entries !== "object" || entries === null) return [];
  const byAppearId = new Map<string, IrNode>();
  const index = (node: IrNode): void => {
    if (node.appearId !== undefined && node.appearId !== null && !byAppearId.has(node.appearId)) {
      byAppearId.set(node.appearId, node);
    }
    node.children.forEach(index);
  };
  index(root);
  const samples: IrMotionSample[] = [];
  for (const [appearId, byDevice] of Object.entries(entries as Record<string, unknown>)) {
    const node = byAppearId.get(appearId);
    if (node === undefined) continue;
    const entry = (byDevice as Record<string, unknown> | null)?.["default"] as
      | { initial?: AppearState; animate?: AppearState & { transition?: AppearTransition } }
      | null
      | undefined;
    if (entry === null || entry === undefined) {
      const variants = byDevice !== null && typeof byDevice === "object" ? Object.entries(byDevice) : [];
      if (variants.some(([key, value]) => key !== "default" && value !== null && typeof value === "object")) {
        samples.push({
          nodeKey: node.key,
          library: "framer",
          trigger: "appear",
          params: { variantOnly: true },
          raw: JSON.stringify({ appearId, variants: byDevice }),
        });
      }
      continue;
    }
    const from = entry.initial ?? {};
    const to = entry.animate ?? {};
    const transition = to.transition ?? {};
    const params: IrMotionSample["params"] = {
      fromOpacity: from.opacity ?? 1,
      fromX: from.x ?? 0,
      fromY: from.y ?? 0,
      fromScale: from.scale ?? 1,
      toOpacity: to.opacity ?? 1,
      // Seconds, like GSAP and the MotionSpec: milliseconds here made the baked
      // runtime wait 300 SECONDS and keep the element hidden meanwhile.
      delay: Math.round((transition.delay ?? 0) * 100) / 100,
      duration: Math.round(springSettleSeconds(transition) * 1000) / 1000,
      // The unit is part of the sample, not a guess in the mapper: this channel
      // speaks Framer's seconds, the WAAPI probe speaks milliseconds. A mapper
      // that assumes one of them bakes the other wrong by a factor of 1000.
      durationUnit: "s",
      ...(transition.type === undefined ? {} : { transition: transition.type }),
    };
    samples.push({
      nodeKey: node.key,
      library: "framer",
      trigger: "appear",
      params,
      raw: JSON.stringify({ appearId, from, to, variants: byDevice }),
    });
  }
  return samples;
}

// The time a spring needs to come to rest (2 % band): `4 / (ζ·ω0)` with
// ω0 = √(stiffness/mass) and ζ = damping / (2·√(stiffness·mass)). A plain
// The time a spring needs to come to rest, as FRAMER computes it. Framer's own
// solver (ported in `spring.ts`) samples the spring at 10 ms until it is within
// a DISTANCE-DEPENDENT rest threshold; the old `4/(ζ·ω0)` formula answered a
// different question and was up to 8× too short (55 of 58 fixture springs).
// The distance matters, so the LONGEST of an effect's property distances is
// used — the same choice Framer's `We` makes (`longestDuration`).
function springSettleSeconds(transition: AppearTransition): number {
  if (transition.type !== "spring") return Math.min(Math.max(transition.duration ?? 0.4, 0.15), 1.6);
  const spring: SpringTransition = transition;
  // A full opacity step, a large translation and a scale step: the furthest an
  // appear effect travels. The sample is one number and feeds the preset path,
  // which has no property knowledge; `appear-css.ts` computes the exact max.
  const candidates = [
    springDurationMs(spring, 0.001, 1),
    springDurationMs(spring, 0, 150),
    springDurationMs(spring, 1, 0.6),
  ];
  return Math.max(...candidates) / 1000;
}

function emptyRoot(): IrNode {
  return {
    key: "root",
    kind: "frame",
    name: null,
    componentType: null,
    baseClasses: [],
    tag: "root",
    href: null,
    states: [
      {
        device: "desktop",
        hiddenAt: [],
        variantHash: null,
        visual: {},
        layout: null,
        box: null,
        text: null,
      },
    ],
    children: [],
    appearId: null,
    stylesPresetId: null,
    svg: null,
  };
}

function metaContent(html: string, key: string): string | null {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0].slice(5).replace(/\/?>$/, ""));
    if ((attrs["name"] ?? attrs["property"])?.toLowerCase() === key) {
      const content = attrs["content"];
      return content === undefined || content.trim() === "" ? null : content.trim();
    }
  }
  return null;
}

// A language tag as `hreflang` allows it: a language (two or three letters)
// with optional subtags, or `x-default` for the fallback version.
const HREFLANG = /^(?:x-default|[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/i;

// The language versions of the page (`<link rel="alternate" hreflang>`). Framer
// writes the WHOLE set on every localized page (measured on framer.com/ja/,
// 02.11.2026: `en` → `/`, `ja-JP` → `/ja/`, `x-default` → `/`). A target on
// another origin is not a page of this site: it is reported, not carried.
function alternateLinks(
  html: string,
  pageUrl: string | null | undefined,
): { alternates: { lang: string; path: string }[]; dropped: string[] } {
  let origin: string | null = null;
  if (pageUrl !== undefined && pageUrl !== null) {
    try {
      origin = new URL(pageUrl).origin;
    } catch {
      origin = null;
    }
  }
  const alternates: { lang: string; path: string }[] = [];
  const dropped = new Set<string>();
  const seen = new Set<string>();
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0].slice(5).replace(/\/?>$/, ""));
    if (!(attrs["rel"] ?? "").toLowerCase().split(/\s+/).includes("alternate")) continue;
    const lang = (attrs["hreflang"] ?? "").trim();
    const href = (attrs["href"] ?? "").trim();
    if (!HREFLANG.test(lang) || href === "") continue;
    let path: string | null = null;
    if (/^https?:\/\//i.test(href)) {
      try {
        const url = new URL(href);
        if (origin === null || url.origin !== origin) {
          dropped.add(href);
          continue;
        }
        path = pagePathOf(`${url.pathname}${url.search}`);
      } catch {
        dropped.add(href);
        continue;
      }
    } else {
      path = pagePathOf(href);
    }
    if (path === null) continue;
    const key = `${lang}|${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    alternates.push({ lang, path });
  }
  return { alternates, dropped: [...dropped] };
}

function pageMeta(
  html: string,
  pageUrl: string | null | undefined,
): {
  lang?: string;
  description?: string;
  meta?: { ogTitle?: string; ogDescription?: string; ogImage?: string };
  alternates?: { lang: string; path: string }[];
  droppedAlternates: string[];
} {
  const out: ReturnType<typeof pageMeta> = { droppedAlternates: [] };
  const lang = /<html\b[^>]*\blang\s*=\s*["']?([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)/i.exec(html)?.[1];
  if (lang !== undefined) out.lang = lang;
  const description = metaContent(html, "description");
  if (description !== null) out.description = description;
  const og: NonNullable<typeof out.meta> = {};
  const ogTitle = metaContent(html, "og:title");
  const ogDescription = metaContent(html, "og:description");
  const ogImage = metaContent(html, "og:image");
  if (ogTitle !== null) og.ogTitle = ogTitle;
  if (ogDescription !== null) og.ogDescription = ogDescription;
  if (ogImage !== null) og.ogImage = ogImage;
  if (Object.keys(og).length > 0) out.meta = og;
  const { alternates, dropped } = alternateLinks(html, pageUrl);
  if (alternates.length > 0) out.alternates = alternates;
  out.droppedAlternates = dropped;
  return out;
}

function htmlTitle(html: string): string | null {
  return /<title>([^<]*)<\/title>/.exec(html)?.[1]?.trim() ?? null;
}

function scriptJson(html: string, id: string): string | null {
  const re = new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`);
  const match = re.exec(html);
  if (match === null) return null;
  const content = (match[1] ?? "").trim();
  return content === "" ? null : content;
}

function readAllCss(html: string, rootDir: string | undefined): string {
  const inline = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((match) => match[1] ?? "")
    .join("\n");
  return `${inline}\n${readLinkedCss(html, rootDir)}`;
}

// `order` is the rule's position in the whole sheet, media blocks included: the
// cascade needs it to tell which of two equally specific rules comes later.
type ParsedCssRule = { selector: string; values: Record<string, string>; order: number };
type ParsedCssMedia = { maxWidth: number | null; minWidth: number | null; rules: ParsedCssRule[] };

// `flex-flow` is the shorthand of `flex-direction` and `flex-wrap`. As a property
// of its own it sits beside the longhand a variant sets (`flex-direction:column`
// over a base `flex-flow:row`) and nothing says which of the two wins, so the
// phone copy of a card kept its row. Read as the two longhands, the later
// declaration replaces the earlier one like in the browser.
const FLOW_DIRECTION = /^(?:row|column)(?:-reverse)?$/;
const FLOW_WRAP = /^(?:nowrap|wrap|wrap-reverse)$/;

function expandFlexFlow(value: string): [string, string][] | null {
  const important = /\s*!important\s*$/i.exec(value)?.[0] ?? "";
  const tokens = value.slice(0, value.length - important.length).trim().split(/\s+/);
  if (tokens.length > 2 || tokens.some((token) => !FLOW_DIRECTION.test(token) && !FLOW_WRAP.test(token))) return null;
  const direction = tokens.find((token) => FLOW_DIRECTION.test(token)) ?? "row";
  const wrap = tokens.find((token) => FLOW_WRAP.test(token)) ?? "nowrap";
  return [["flex-direction", `${direction}${important}`], ["flex-wrap", `${wrap}${important}`]];
}

// `place-content:<align> [<justify>]` has the same problem: Framer's base rule
// writes the shorthand, a variant writes `justify-content` alone, and the
// compiled CSS puts the shorthand after the longhand, so the base value won and
// the phone header's content ran out at the top of its 64 px bar. One value
// stands for both axes.
function expandPlaceContent(value: string): [string, string][] | null {
  const important = /\s*!important\s*$/i.exec(value)?.[0] ?? "";
  const bare = value.slice(0, value.length - important.length).trim();
  if (/[()]|\b(?:safe|unsafe|first|last|baseline)\b/.test(bare)) return null;
  const tokens = bare.split(/\s+/);
  if (tokens.length > 2) return null;
  return [["align-content", `${tokens[0]}${important}`], ["justify-content", `${tokens[1] ?? tokens[0]}${important}`]];
}

function expandShorthand(property: string, value: string): [string, string][] | null {
  if (property === "flex-flow") return expandFlexFlow(value);
  if (property === "place-content") return expandPlaceContent(value);
  return null;
}

function parseDeclarations(body: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const declaration of splitDeclarations(body)) {
    const pair = parseDeclaration(declaration);
    if (pair === null) continue;
    for (const [property, value] of expandShorthand(pair[0], pair[1]) ?? [pair]) {
      values[property] = value;
    }
  }
  return values;
}

type Vars = Record<string, string>;

// Resolve `var()` against the custom properties in force on an element. Framer
// writes ALL typography through them (`--framer-font-size`, `--framer-text-color`
// … set by a preset class or inline), so keeping `var(--framer-font-size, 16px)`
// in a baked page that no longer defines them renders every text at the
// fallback. The token variables (`--token-*`) stay as `var()`: the theme
// mapping owns them.
//
// A real scanner, not a regex: Framer nests fallbacks several levels deep
// (`var(--link-hover-font-family, var(--link-font-family, var(--font-family,
// "Inter", sans-serif)))`), and a pattern that handles one level leaves the
// outer call, and with it the whole value, unresolved.
function resolveVars(value: string, vars: Vars, depth = 0, tokens: Vars = {}): string {
  if (depth > 8 || !value.includes("var(")) return value;
  let out = "";
  let cursor = 0;
  while (cursor < value.length) {
    const start = value.indexOf("var(", cursor);
    if (start === -1) break;
    // `var(` must start a token, not end another identifier (`invar(`).
    if (start > 0 && /[A-Za-z0-9_-]/.test(value.charAt(start - 1))) {
      out += value.slice(cursor, start + 4);
      cursor = start + 4;
      continue;
    }
    let depthParen = 1;
    let end = start + 4;
    let quote: string | null = null;
    while (end < value.length && depthParen > 0) {
      const char = value.charAt(end);
      if (quote !== null) {
        if (char === "\\") end += 1;
        else if (char === quote) quote = null;
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "(") depthParen += 1;
      else if (char === ")") depthParen -= 1;
      end += 1;
    }
    if (depthParen !== 0) break; // unbalanced: leave the rest untouched
    const inner = value.slice(start + 4, end - 1);
    const comma = splitCommas(inner);
    const name = (comma[0] ?? "").trim();
    // The fallback is everything after the FIRST top-level comma.
    const firstComma = (() => {
      let level = 0;
      let q: string | null = null;
      for (let index = 0; index < inner.length; index += 1) {
        const char = inner.charAt(index);
        if (q !== null) {
          if (char === q) q = null;
          continue;
        }
        if (char === '"' || char === "'") q = char;
        else if (char === "(") level += 1;
        else if (char === ")") level -= 1;
        else if (char === "," && level === 0) return index;
      }
      return -1;
    })();
    const fallback = firstComma === -1 ? undefined : inner.slice(firstComma + 1).trim();
    out += value.slice(cursor, start);
    if (name.startsWith("--token-")) {
      // A theme token stays a variable (the theme can take it over), but its
      // fallback is the value the page gives the token, not the colour the
      // style had when it was saved.
      //
      // The page's own definition of the token is the source. The inherited
      // chain does not carry it: Framer defines the token on `body`, and the
      // element that uses it sits deeper, so the chain alone leaves the stale
      // fallback standing (fluffy-rectangle: a button in the green of an older
      // palette). `tokenDefinitions` reads the definitions from the page's CSS.
      const known = vars[name] ?? tokens[name];
      out += known === undefined
        ? value.slice(start, end)
        : `var(${name},${resolveVars(known.trim(), vars, depth + 1, tokens)})`;
    } else if (!name.startsWith("--")) {
      out += value.slice(start, end);
    } else if (vars[name] !== undefined) {
      out += resolveVars((vars[name] as string).trim(), vars, depth + 1);
    } else if (fallback !== undefined) {
      out += resolveVars(fallback, vars, depth + 1);
    } else {
      out += value.slice(start, end);
    }
    cursor = end;
  }
  return out + value.slice(cursor);
}

// A media prelude that only asks for widths: `(min-width: 810px) and
// (max-width: 1199.98px)`. Anything else (prefers-color-scheme, orientation,
// print …) is not a width range and must not leak into the device model.
//
// The unit is optional: Framer writes its phone range as `(max-width:809px) and
// (min-width:0)`, and a unitless zero is valid CSS. Rejecting it dropped every
// phone rule (all phone text sizes) from the import.
function mediaRange(prelude: string): { min: number | null; max: number | null } | null {
  const query = prelude.replace(/^@media/i, "");
  const rest = query
    .replace(/\(\s*(?:min|max)-width\s*:\s*[0-9.]+(?:px)?\s*\)/gi, "")
    .replace(/\b(?:screen|all|and|only)\b/gi, "")
    .trim();
  if (rest !== "") return null;
  const max = /max-width:\s*([0-9.]+)(?:px)?/i.exec(query)?.[1];
  const min = /min-width:\s*([0-9.]+)(?:px)?/i.exec(query)?.[1];
  return {
    min: min === undefined ? null : Number.parseFloat(min),
    max: max === undefined ? null : Number.parseFloat(max),
  };
}

function parseCssRules(
  source: string,
  counter: { next: number } = { next: 0 },
): { rules: ParsedCssRule[]; media: ParsedCssMedia[] } {
  const rules: ParsedCssRule[] = [];
  const media: ParsedCssMedia[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const brace = source.indexOf("{", cursor);
    if (brace === -1) break;
    const prelude = source.slice(cursor, brace).trim();
    let depth = 1;
    let end = brace + 1;
    while (end < source.length && depth > 0) {
      if (source[end] === "{") depth += 1;
      if (source[end] === "}") depth -= 1;
      end += 1;
    }
    const body = source.slice(brace + 1, end - 1);
    if (prelude.startsWith("@media")) {
      const range = mediaRange(prelude);
      if (range !== null) {
        media.push({ minWidth: range.min, maxWidth: range.max, rules: parseCssRules(body, counter).rules });
      }
    } else if (/^@supports\s*\(\s*aspect-ratio\s*:\s*1\s*\)$/.test(prelude)) {
      // Framer defines `--framer-aspect-ratio-supported:auto` only in here and
      // sizes boxes with `height:var(--framer-aspect-ratio-supported,438px)`.
      // The import targets browsers that know `aspect-ratio`, so the block holds.
      const inner = parseCssRules(body, counter);
      rules.push(...inner.rules);
      media.push(...inner.media);
    } else if (!prelude.startsWith("@")) {
      const values = parseDeclarations(body);
      for (const selector of splitCommas(prelude).map((entry) => entry.trim()).filter(Boolean)) {
        rules.push({ selector, values, order: counter.next });
        counter.next += 1;
      }
    }
    cursor = end;
  }
  return { rules, media };
}

// An attribute condition of a selector: `[data-x]` (op "") or `[data-x=y]` (op "=").
// Other operators (`^=`, `*=` …) are not read: a rule that needs one is left out.
type AttrCondition = { name: string; op: "" | "="; value: string };
// What a compound selector asks of an element besides its tag.
type Simple = { classes: string[]; attrs: AttrCondition[] };
type Compound = Simple & { tag: string; not: Simple[] };

// A selector compiled once, so a 550 KB stylesheet costs one pass per rule
// instead of one pass per rule and node.
type CompiledRule = {
  order: number;
  // CSS specificity in one number (ids, then classes and attributes, then types).
  // The more specific rule wins whatever its place in the sheet; at equal
  // specificity the later one does.
  specificity: number;
  values: Record<string, string>;
  // The interaction this rule styles (`.btn:hover`), absent for a base rule.
  state?: IrInteraction;
  root: boolean;
  target: Compound;
  ancestors: Compound[];
};

type RuleIndex = { byClass: Map<string, CompiledRule[]>; generic: CompiledRule[] };

const NO_COMPOUND: Compound = { tag: "", classes: [], attrs: [], not: [] };
const ATTRIBUTE = /^\[\s*([A-Za-z_][\w:.-]*)\s*(?:(=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*)?\]$/;

// `.a[data-x=y]#id` → classes and attribute conditions; null for anything else.
function parseSimple(text: string): Simple | null {
  const classes: string[] = [];
  const attrs: AttrCondition[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === ".") {
      const match = /^\.([A-Za-z0-9_-]+)/.exec(text.slice(index));
      if (match === null) return null;
      classes.push(match[1] ?? "");
      index += match[0].length;
    } else if (char === "#") {
      const match = /^#([A-Za-z0-9_-]+)/.exec(text.slice(index));
      if (match === null) return null;
      attrs.push({ name: "id", op: "=", value: match[1] ?? "" });
      index += match[0].length;
    } else if (char === "[") {
      let close = index + 1;
      let quote: string | null = null;
      while (close < text.length && (quote !== null || text.charAt(close) !== "]")) {
        const here = text.charAt(close);
        if (quote !== null) {
          if (here === quote) quote = null;
        } else if (here === '"' || here === "'") quote = here;
        close += 1;
      }
      const match = ATTRIBUTE.exec(text.slice(index, close + 1));
      if (match === null) return null;
      attrs.push({
        name: match[1] ?? "",
        op: match[2] === "=" ? "=" : "",
        value: match[3] ?? match[4] ?? match[5] ?? "",
      });
      index = close + 1;
    } else {
      return null;
    }
  }
  return { classes, attrs };
}

// `a.framer-text[data-x]:not(.y)` → tag, classes, attributes and the simple
// `:not()` groups. A `:not()` with anything else inside (`:not(:disabled)`) is
// dropped, which reads it as true: a static page has no disabled element.
function parseCompound(text: string): Compound | null {
  const tag = /^(?:\*|[A-Za-z][A-Za-z0-9-]*)/.exec(text)?.[0] ?? "";
  const not: Simple[] = [];
  const rest = text.slice(tag.length).replace(/:not\(([^)]*)\)/g, (_all, inner: string) => {
    const simple = parseSimple(inner.trim());
    if (simple !== null) not.push(simple);
    return "";
  });
  const simple = parseSimple(rest);
  return simple === null ? null : { tag, ...simple, not };
}

// Specificity as the CSS cascade counts it: `:not(x)` counts as `x`, pseudo
// elements as types, every other pseudo class like a class.
function specificityOf(selector: string): number {
  let ids = 0;
  let classes = 0;
  let types = 0;
  const rest = selector
    .replace(/:not\(([^)]*)\)/g, "$1")
    .replace(/\[[^\]]*\]/g, () => ((classes += 1), " "))
    .replace(/#[A-Za-z0-9_-]+/g, () => ((ids += 1), " "))
    .replace(/\.[A-Za-z0-9_-]+/g, () => ((classes += 1), " "))
    .replace(/::[A-Za-z-]+(?:\([^)]*\))?/g, () => ((types += 1), " "))
    .replace(/:[A-Za-z-]+(?:\([^)]*\))?/g, () => ((classes += 1), " "));
  for (const part of rest.split(/[\s>+~]+/)) if (/^[A-Za-z]/.test(part)) types += 1;
  return ids * 1_000_000 + classes * 1_000 + types;
}

// Returns null for selectors that are not a plain structural match. State
// selectors (`:hover`, `::before`, `:nth-child` …) set `pseudo`: applying them
// to the base style would make a button permanently look hovered.
const STATE_SUFFIX = /^(.*?):(hover|focus-visible|focus|active|disabled)$/;

function compileSelector(
  selector: string,
  order: number,
  values: Record<string, string>,
): { rule: CompiledRule | null; pseudo: boolean } {
  const withoutNot = selector.replace(/:not\([^)]*\)/g, "");
  // `.btn:hover` and friends: the same element in another state. Only when the
  // state is the last thing on the target (`.card:hover .title` styles another
  // element and stays a pseudo rule that is reported, not applied).
  const state = STATE_SUFFIX.exec(withoutNot);
  if (state !== null && !/:/.test(state[1] ?? "") && selector.endsWith(`:${state[2]}`)) {
    const inner = compileSelector(selector.slice(0, selector.length - (state[2] ?? "").length - 1), order, values);
    if (inner.rule === null) return inner;
    const name = state[2] === "focus-visible" ? "focus" : state[2];
    return { rule: { ...inner.rule, state: name as IrInteraction }, pseudo: false };
  }
  if (/^(?:body|html|#main)$/.test(selector)) {
    return {
      rule: { order, specificity: specificityOf(selector), values, root: true, target: NO_COMPOUND, ancestors: [] },
      pseudo: false,
    };
  }
  if (/:/.test(withoutNot.replace(/\[[^\]]*\]/g, ""))) return { rule: null, pseudo: true };
  const compounds: Compound[] = [];
  for (const part of selector.split(/\s*[>+~]\s*|\s+/).map((entry) => entry.trim()).filter(Boolean)) {
    const compound = parseCompound(part);
    if (compound === null) return { rule: null, pseudo: false };
    compounds.push(compound);
  }
  const target = compounds.pop();
  if (target === undefined) return { rule: null, pseudo: false };
  return {
    rule: { order, specificity: specificityOf(selector), values, root: false, target, ancestors: compounds },
    pseudo: false,
  };
}

function buildIndex(rules: readonly ParsedCssRule[]): { index: RuleIndex; skippedPseudo: number } {
  const index: RuleIndex = { byClass: new Map(), generic: [] };
  let skippedPseudo = 0;
  for (const entry of rules) {
    const { rule, pseudo } = compileSelector(entry.selector, entry.order, entry.values);
    if (pseudo) skippedPseudo += 1;
    if (rule === null) continue;
    const first = rule.target.classes[0];
    if (first === undefined) {
      index.generic.push(rule);
      continue;
    }
    const bucket = index.byClass.get(first);
    if (bucket === undefined) index.byClass.set(first, [rule]);
    else bucket.push(rule);
  }
  return { index, skippedPseudo };
}

// Every class of the element a rule can name: the shared ones and its variant's.
const classesOf = (node: IrNode): string[] => [...node.baseClasses, ...(node.variantClasses ?? [])];

// What an element offers to selectors, as strings: its tag, its classes and its
// attributes (`[name]` and `[name=value]`). The set of an element's ancestors
// is the union of theirs.
function tokensOf(node: IrNode): string[] {
  // The root node stands for the page element, `<div id="main">`.
  const isRoot = node.tag === "root";
  const tokens = [`tag:${isRoot ? "div" : node.tag}`, ...classesOf(node).map((name) => `.${name}`)];
  const attrs: Record<string, string> = {
    ...(node.attrs ?? {}),
    ...(isRoot ? { id: "main" } : node.htmlId ? { id: node.htmlId } : {}),
  };
  for (const [name, value] of Object.entries(attrs)) tokens.push(`[${name}]`, `[${name}=${value}]`);
  return tokens;
}

const conditionToken = (condition: AttrCondition): string =>
  condition.op === "=" ? `[${condition.name}=${condition.value}]` : `[${condition.name}]`;

const simpleHolds = (simple: Simple, tokens: ReadonlySet<string>): boolean =>
  simple.classes.every((name) => tokens.has(`.${name}`)) &&
  simple.attrs.every((condition) => tokens.has(conditionToken(condition)));

const tagHolds = (compound: Compound, tokens: ReadonlySet<string>): boolean =>
  compound.tag === "" || compound.tag === "*" || tokens.has(`tag:${compound.tag.toLowerCase()}`);

function ruleMatches(
  node: IrNode,
  rule: CompiledRule,
  own: ReadonlySet<string>,
  ancestors: readonly ReadonlySet<string>[],
): boolean {
  if (node.tag === "root") {
    if (rule.root) return true;
    // A class rule can target the page element itself (`.framer-QDc12{…}`).
    return (
      rule.target.classes.length > 0 &&
      rule.ancestors.length === 0 &&
      rule.target.classes.every((name) => node.baseClasses.includes(name))
    );
  }
  if (rule.root) return false;
  const { target } = rule;
  if (!tagHolds(target, own) || !simpleHolds(target, own)) return false;
  if (target.not.some((excluded) => simpleHolds(excluded, own))) return false;
  // Every class, attribute and tag of an ancestor compound must be on the way
  // down. The rule of a phone variant, `.framer-C.framer-v-phone .framer-part`,
  // reaches the parts of the phone copy only; `[data-x=y] div` the divs below an
  // element with that attribute, not every div of the page.
  let index = ancestors.length - 1;
  for (let part = rule.ancestors.length - 1; part >= 0; part -= 1) {
    const compound = rule.ancestors[part];
    if (compound === undefined) return false;
    let found = false;
    while (index >= 0) {
      const candidate = ancestors[index];
      index -= 1;
      if (candidate !== undefined && tagHolds(compound, candidate) && simpleHolds(compound, candidate)) {
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

// The rules that apply to an element, in no particular order: the caller sorts
// them with the ones of the other sheets it merges (`bySpecificity`).
function matchingRules(
  index: RuleIndex,
  node: IrNode,
  own: ReadonlySet<string>,
  ancestors: readonly ReadonlySet<string>[],
): CompiledRule[] {
  const candidates = new Set<CompiledRule>(index.generic);
  for (const name of classesOf(node)) {
    for (const rule of index.byClass.get(name) ?? []) candidates.add(rule);
  }
  return [...candidates].filter((rule) => ruleMatches(node, rule, own, ancestors));
}

const bySpecificity = (a: CompiledRule, b: CompiledRule): number => a.specificity - b.specificity || a.order - b.order;

// The base rules only: a `:hover` rule must never land in the base style.
const baseOnly = (rules: CompiledRule[]): CompiledRule[] => rules.filter((rule) => rule.state === undefined);

// A query applies to the devices whose representative width it contains, so a
// bare `(min-width: 810px)` reaches tablet and desktop, never mobile, and a
// `(min-width: 1440px)` reaches desktop only (see `devices.ts`).
const devicesOf = devicesContaining;

const IMPORTANT = /\s*!important\s*$/i;

// The inline sizes `elementStyleToParts` keeps in `box` (key), under their CSS name.
const INLINE_BOX_PROPERTIES: Readonly<Record<string, string>> = {
  width: "width",
  height: "height",
  minWidth: "min-width",
  maxWidth: "max-width",
  minHeight: "min-height",
  maxHeight: "max-height",
  aspectRatio: "aspect-ratio",
};

// The cascade of one device: class rules in source order, then the element's own
// inline style. A declaration marked `!important` beats every normal one, the
// inline style included, and the marker does not travel on: Framer hides the
// copies of other breakpoints with `.hidden-x{display:none!important}` over an
// inline `display:contents`. Carried as `none!important`, the value could not be
// overridden by the device that shows the element (`display_mobile: flex`), so
// mobile-only layers stayed hidden.
function cascade(classValues: readonly Record<string, string>[], inline: IrVisual): IrVisual {
  const out: IrVisual = {};
  const important = new Set<string>();
  for (const values of classValues) {
    for (const [key, raw] of Object.entries(values)) {
      const marked = IMPORTANT.test(raw);
      if (important.has(key) && !marked) continue;
      out[key] = raw.replace(IMPORTANT, "");
      if (marked) important.add(key);
    }
  }
  for (const [key, value] of Object.entries(inline)) {
    if (!important.has(key)) out[key] = value;
  }
  return out;
}

// The name of a Framer theme token: `--token-` plus a UUID. Only these are
// theme tokens; every other custom property keeps its name.
const TOKEN_NAME = /^--token-[a-z0-9_-]+$/i;

// The definitions of the `--token-*` variables in a list of rules: what the
// browser resolves `var(--token-x, fallback)` to. A value that is itself a
// `var()` is left out, it has no colour of its own to write.
//
// `beiGleichstand` decides which of two definitions wins: in the base CSS the
// first one (the page's own order), among the definitions of a media block
// the last one (the cascade: the later declaration wins at the same
// specificity).
function tokenDefinitionsOf(rules: readonly ParsedCssRule[], beiGleichstand: "erste" | "letzte"): Vars {
  const tokens: Vars = {};
  for (const rule of rules) {
    for (const [name, value] of Object.entries(rule.values)) {
      if (!TOKEN_NAME.test(name)) continue;
      const clean = (value ?? "").trim();
      if (clean === "" || clean.includes("var(")) continue;
      if (beiGleichstand === "erste" && tokens[name] !== undefined) continue;
      tokens[name] = clean;
    }
  }
  return tokens;
}

function applyClassRules(root: IrNode, css: string): { skippedPseudo: number } {
  const parsed = parseCssRules(css);
  const base = buildIndex(parsed.rules);
  const mediaIndexes = parsed.media.map((entry) => {
    const built = buildIndex(entry.rules);
    return { devices: devicesOf(entry), index: built.index, skipped: built.skippedPseudo };
  });
  const skippedPseudo =
    base.skippedPseudo + mediaIndexes.reduce((sum, entry) => sum + entry.skipped, 0);

  const DEVICES: readonly IrDevice[] = ["desktop", "tablet", "mobile"];
  type VarsByDevice = Record<IrDevice, Vars>;
  // The page's own definitions of the `--token-*` variables: what the browser
  // resolves `var(--token-x, fallback)` to. The inherited chain does not carry
  // them (Framer defines the token on `body`, the element that uses it sits
  // deeper), so they are read from the page's CSS directly.
  //
  // A definition in a media block is the one the browser shows at that width,
  // so it stands for the base definition on the devices the block reaches.
  const baseTokens = tokenDefinitionsOf(parsed.rules, "letzte");
  const tokensByDevice = {} as VarsByDevice;
  for (const device of DEVICES) {
    const mediaTokens = tokenDefinitionsOf(
      parsed.media.filter((entry) => devicesOf(entry).includes(device)).flatMap((entry) => entry.rules),
      "letzte",
    );
    tokensByDevice[device] = { ...baseTokens, ...mediaTokens };
  }

  const visit = (current: IrNode, ancestors: readonly ReadonlySet<string>[], inherited: VarsByDevice, inheritedWhiteSpace?: string): void => {
    const baseState = current.states[0];
    if (baseState === undefined) return;
    // The cascade: stylesheet rules first, the element's own inline style wins.
    // An inline `width` or `height` lives in `box`, not in the visual, and beats
    // the sheet's rules all the same (the phone footer: `width:350px` in the sheet,
    // `style="width:100%"` on the element). It joins the cascade here, so the value
    // each device state carries is the one the browser shows. The mapper merges
    // the copies of the breakpoints through these states and never reads the box
    // of any but the first.
    const inlineBox: IrVisual = {};
    for (const [key, name] of Object.entries(INLINE_BOX_PROPERTIES)) {
      const value = (baseState.box as Record<string, string | undefined> | null)?.[key];
      if (value !== undefined && baseState.visual[name] === undefined) inlineBox[name] = value;
    }
    const inline = { ...baseState.visual, ...inlineBox };
    const ownTokens = new Set(tokensOf(current));
    const appears = current.attrs?.["data-framer-appear-id"] !== undefined;
    const matched = matchingRules(base.index, current, ownTokens, ancestors);
    const interactionValues: Partial<Record<IrInteraction, Record<string, string>>> = {};
    for (const rule of matched.filter((entry) => entry.state !== undefined).sort(bySpecificity)) {
      if (rule.state !== undefined) interactionValues[rule.state] = { ...interactionValues[rule.state], ...rule.values };
    }
    const baseRules = baseOnly(matched);
    const mediaRules = mediaIndexes.map((entry) => ({
      devices: entry.devices,
      rules: baseOnly(matchingRules(entry.index, current, ownTokens, ancestors)),
    }));
    // Custom properties inherit, so each device carries its own chain; the
    // values are resolved against the chain at THIS element.
    const varsByDevice = {} as VarsByDevice;
    const valuesByDevice = {} as Record<IrDevice, IrVisual>;
    for (const device of DEVICES) {
      const own: Vars = {};
      const plain: IrVisual = {};
      // One list per device: the base rules and those of the queries that reach
      // it, ordered the way the browser orders them (specificity, then position).
      const rules = [...baseRules, ...mediaRules.filter((entry) => entry.devices.includes(device)).flatMap((entry) => entry.rules)];
      rules.sort(bySpecificity);
      for (const [key, value] of Object.entries(cascade(rules.map((rule) => rule.values), inline))) {
        if (value === undefined) continue;
        if (key.startsWith("--")) own[key] = value;
        else plain[key] = value;
      }
      // `[data-framer-appear-id]{opacity:0.001}`: the same start state the inline
      // style carries, only written in the sheet. It goes to `appearInitial` too.
      if (appears) {
        for (const property of START_STATE_PROPERTIES) {
          const value = plain[property];
          if (value === undefined) continue;
          delete plain[property];
          current.appearInitial = { ...current.appearInitial, [property]: value };
        }
      }
      const vars = { ...inherited[device], ...own };
      varsByDevice[device] = vars;
      // Framer keeps a border as custom properties and draws it with
      // `[data-border=true]:after` — an overlay pinned to the element
      // (`position:absolute; inset:0; pointer-events:none`). Measured on the
      // Earn template: the source element has `border-style:none` and 108 px,
      // its `::after` carries the 1 px at the bottom.
      //
      // A real border adds to the box, and its `border-style` applies to all
      // four sides: a border that exists only at the bottom made the element
      // 1 px taller and the whole page 1 px taller with it. An inset shadow
      // draws in the same place as the overlay without touching the layout.
      const borderStyle = vars["--border-style"];
      if (current.attrs?.["data-border"] === "true" && borderStyle === "solid") {
        const color = vars["--border-color"];
        const shadows: string[] = [];
        for (const side of ["top", "right", "bottom", "left"] as const) {
          const width = vars[`--border-${side}-width`] ?? "0px";
          if (!(Number.parseFloat(width) > 0)) continue;
          const offsetX = side === "left" ? width : side === "right" ? `-${width}` : "0px";
          const offsetY = side === "top" ? width : side === "bottom" ? `-${width}` : "0px";
          shadows.push(`inset ${offsetX} ${offsetY} 0 0`);
        }
        if (shadows.length > 0 && color !== undefined) {
          plain["box-shadow"] = `${shadows.join(",")} ${color}`;
        }
      } else if (current.attrs?.["data-border"] === "true" && borderStyle !== undefined && borderStyle !== "none") {
        // A style that is not a plain line (dashed, dotted) has no inset
        // shadow form; it keeps the element's own border.
        for (const side of ["top", "right", "bottom", "left"] as const) {
          const width = vars[`--border-${side}-width`];
          if (width !== undefined) plain[`border-${side}-width`] = width;
        }
        plain["border-style"] = borderStyle;
        const color = vars["--border-color"];
        if (color !== undefined) plain["border-color"] = color;
      }
      valuesByDevice[device] = Object.fromEntries(
        Object.entries(plain).flatMap(([key, value]) => (value === undefined ? [] : [[key, resolveVars(value, vars, 0, tokensByDevice[device])]])),
      );
    }
    baseState.visual = valuesByDevice.desktop;
    const whiteSpace = valuesByDevice.desktop["white-space"] ?? inheritedWhiteSpace;
    const spacedText = SPACED_TEXT.get(current);
    if (spacedText !== undefined && baseState.text !== null && whiteSpace !== undefined && KEEPS_SPACES.test(whiteSpace)) {
      baseState.text = { ...baseState.text, content: spacedText };
    }
    // The element's own states, resolved against the same custom properties.
    const interactions: Partial<Record<IrInteraction, IrVisual>> = {};
    for (const [name, values] of Object.entries(interactionValues) as [IrInteraction, Record<string, string>][]) {
      const resolved: IrVisual = {};
      for (const [key, value] of Object.entries(values)) {
        if (!key.startsWith("--")) resolved[key] = resolveVars(value, varsByDevice.desktop, 0, tokensByDevice.desktop);
      }
      if (Object.keys(resolved).length > 0) interactions[name] = resolved;
    }
    if (Object.keys(interactions).length > 0) baseState.interactions = interactions;
    // A device keeps its own state only where it differs from desktop. A device
    // the queries do not touch still needs one when desktop changed: it keeps
    // the values from before the query (a `min-width` rule never reaches mobile).
    for (const device of ["tablet", "mobile"] as const) {
      const values = valuesByDevice[device];
      const differs = [...new Set([...Object.keys(values), ...Object.keys(baseState.visual)])].some(
        (key) => values[key] !== baseState.visual[key],
      );
      if (!differs) continue;
      current.states.push({
        ...baseState,
        device,
        hiddenAt: [],
        variantHash: null,
        visual: values,
      });
    }
    const offered = [...ancestors, ownTokens];
    for (const child of current.children) visit(child, offered, varsByDevice, whiteSpace);
  };
  // Above the page element sit `html` and `body`; the page element is `#main`.
  visit(root, [new Set(["tag:html"]), new Set(["tag:body"])], tokensByDevice);
  return { skippedPseudo };
}

// A page's faces can stand in several `<style>` blocks (Framer writes the
// fonts into one marker block, Google Fonts into another). Reading only the
// marked block leaves the rest without a `@font-face`.
function fontFaceStyles(html: string): string {
  const blocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((match) => match[1] ?? "")
    .filter((body) => /@font-face/.test(body));
  return blocks.join("\n");
}

function readLinkedCss(html: string, rootDir: string | undefined): string {
  if (rootDir === undefined) return "";
  const match = /<link[^>]*href="(styles\/[^"]+\.css)"/.exec(html);
  if (match === null) return "";
  try {
    return readFileSync(resolve(join(rootDir, match[1] ?? "")), "utf8");
  } catch {
    return "";
  }
}

// Text presets (B3): the `.framer-styles-preset-<id>` rules of the stylesheet.
// Only the rule without the `.rich-text-wrapper` qualifier carries the style.
function readTextPresets(
  html: string,
  linkedCss: string,
): { id: string; name: string | null; values: Record<string, string>; breakpoints: [] }[] {
  // Framer writes the presets either into the linked sheet or into inline
  // style blocks; reading only one of them leaves the other half empty.
  const source = `${html}\n${linkedCss}`;
  const out: { id: string; name: string | null; values: Record<string, string>; breakpoints: [] }[] = [];
  for (const match of source.matchAll(/\.framer-styles-preset-([a-z0-9]+)(?::not\(\.rich-text-wrapper\))?\s*\{([^}]*)\}/g)) {
    const id = match[1] ?? "";
    const body = match[2] ?? "";
    if (id === "") continue;
    if (out.some((entry) => entry.id === id)) continue;
    const values: Record<string, string> = {};
    for (const declaration of splitDeclarations(body)) {
      const pair = parseDeclaration(declaration);
      if (pair === null) continue;
      const mapped = FRAMER_TEXT_PROPS[pair[0]];
      if (mapped !== undefined) values[mapped] = pair[1];
    }
    if (Object.keys(values).length > 0) out.push({ id, name: null, values, breakpoints: [] });
  }
  return out;
}

// A loop entry in the appear JSON: the measured shape is `initial`/`animate`
// pairs that repeat (iterations) or a transform that returns to its start.
function isLoopEntry(entry: unknown): boolean {
  if (typeof entry !== "object" || entry === null) return false;
  const record = entry as Record<string, unknown>;
  for (const variant of Object.values(record)) {
    if (typeof variant !== "object" || variant === null) continue;
    const animate = (variant as Record<string, unknown>)["animate"];
    if (typeof animate !== "object" || animate === null) continue;
    const transition = (animate as Record<string, unknown>)["transition"];
    if (typeof transition === "object" && transition !== null) {
      const repeat = (transition as Record<string, unknown>)["repeat"];
      if (repeat === Infinity || repeat === "infinity") return true;
    }
  }
  return false;
}

// The capture entry for a fixture folder (index.html + styles/).
// The HTML file of a page inside an export folder: `index.html` for the home
// page, else `<path>/index.html` or `<path>.html` (the two shapes static
// exports use).
export function pageFileOf(fixtureDir: string, pagePath: string): string {
  const trimmed = pagePath.replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return join(fixtureDir, "index.html");
  for (const candidate of [join(fixtureDir, trimmed, "index.html"), join(fixtureDir, `${trimmed}.html`)]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new SenifyError("validation", `Für den Pfad ${pagePath} gibt es im Export keine HTML-Datei (${trimmed}/index.html oder ${trimmed}.html)`, {
    field: "source.page",
    suggestion: "Prüfe, ob die Seite im Export-Ordner als <pfad>/index.html oder <pfad>.html liegt.",
  });
}

const pathOf = (url: string): string => {
  try {
    return new URL(url).pathname;
  } catch {
    return "/";
  }
};

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

// `pagePath` is where the page lands in Senify, `sourcePath` which page of the
// export is read (the home page unless said otherwise). `origin` is the site the
// export came from: a scraped export writes its own links as absolute URLs, and
// only with the origin can they be told from links to other sites.
export function captureFixture(fixtureDir: string, pagePath = "/", sourcePath = "/", origin?: string): FramerIrDocument {
  const file = pageFileOf(fixtureDir, sourcePath);
  const html = readFileSync(file, "utf8");
  const document = captureHtml({
    html,
    // Relative stylesheet links resolve against the page file's own folder.
    rootDir: dirname(resolve(file)),
    pagePath,
    sourcePath,
    ...(origin !== undefined ? { url: origin } : {}),
  });
  try {
    const manifest = JSON.parse(readFileSync(resolve(fixtureDir, "senify-modules.json"), "utf8")) as {
      modules?: Record<string, NonNullable<IrNode["codeModule"]>>;
    };
    const visit = (node: IrNode): void => {
      const module = node.name === null ? undefined : manifest.modules?.[node.name];
      if (module !== undefined) node.codeModule = module;
      for (const child of node.children) visit(child);
    };
    visit(document.pages[0]?.root ?? emptyRoot());
    for (const [name, module] of Object.entries(manifest.modules ?? {})) {
      if (![...flattenNodes(document.pages[0]?.root)].some((node) => node.name === name)) {
        document.findings.push({
          kind: "code-component",
          nodeKey: null,
          message: "Ein Framer-Island-Manifest verweist auf einen nicht gefundenen Knoten.",
          evidence: `${module.path} → ${name}`,
          severity: "warn",
          suggestion: "data-framer-name im Export und Manifest prüfen.",
        });
      }
    }
  } catch {
    return document;
  }
  return document;
}

function* flattenNodes(node: IrNode | undefined): Generator<IrNode> {
  if (node === undefined) return;
  yield node;
  for (const child of node.children) yield* flattenNodes(child);
}
