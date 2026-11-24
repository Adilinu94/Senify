// The mapper (plan.md S1.3/S1.5): IR → EditorDocument + Theme-Patch.
//
// The device merge is the core (S0 §4 point 5): Framer duplicates elements
// per breakpoint inside `ssr-variant` wrappers — the same element appears 2–3
// times with a shared base-class signature and one `framer-v-<hash>` variant
// class each. The mapper folds those duplicates into ONE Senify node whose
// `_tablet`/`_mobile` prop keys carry the device differences. A duplicate
// whose base classes are a subset of an already-mapped element's base classes
// is a variant, not a new node.
//
// Values land as widget-engine style property names (camelCase, `DeviceValueMap`
// with `_tablet`/`_mobile` suffixes), so the compiler can translate them
// without a second mapping layer.

import type {
  EditorDocument,
  EditorNode,
} from "@senify/editor/state";
import { sanitizeInlineHtml, sanitizeSvgMarkup, widgetPrimitive, type DeviceValueMap, type PropValue, type StyleRule } from "@senify/widget-engine";
import { stepWidgetProps } from "@senify/widget-engine/dom-widgets";
import { widgetTypeForCapturedComponent, widgetTypeForCodeComponent, widgetTypeForComponent } from "./widget-mapping.ts";
export { widgetTypeForCapturedComponent, widgetTypeForCodeComponent, widgetTypeForComponent } from "./widget-mapping.ts";
import { decodeEntities } from "./capture-html.ts";
import { literalColor, brandColorOf, MIN_CHROMA } from "./brand-color.ts";
import { parseColor, relativeLuminance, rgbToOklch, type SemanticRef } from "@senify/tokens";
import { neutralBaseOf, typeBaseOf } from "./theme-scales.ts";
import { devicesContaining } from "./devices.ts";
import { parseDeclaration, splitDeclarations } from "./css-util.ts";
import { compileAppearRules, type CompileAppearResult, type CompiledAppearRule } from "./appear-css.ts";
import { ruleScopeOf, type NormalizedStyleRule, type NormalizeMode } from "./normalize.ts";
import type {
  FramerIrDocument,
  IrDevice,
  IrFinding,
  IrNode,
  IrState,
} from "./ir.ts";

/* ------------------------------------------------------------------ types */

// A mapped node that is only visible on some devices. `EditorNode.hiddenDevices`
// can say "additionally hidden on tablet/mobile" but not "hidden on desktop,
// shown on mobile" (the Framer mobile-only copy), so the import carries the
// full visible set and the engine turns it into the node's overrides.
export type ImportDeviceVisibility = { visibleDevices?: readonly IrDevice[] };

export type MapperResult = {
  document: EditorDocument;
  rules: StyleRule[];
  themePatch: ThemePatch;
  findings: IrFinding[];
  stats: {
    nodes: number;
    mergedVariants: number;
    placeholders: number;
  };
  nodeIdByIrKey: Record<string, string>;
};

// Exactly the branches `update_theme` accepts (`packages/tokens/src/schema.ts`).
export type ThemePatch = {
  scales?: { brand?: string; neutralBase?: string; typeBase?: number };
  fonts?: {
    // `files` maps a weight to the imported font file. Without it the theme
    // keeps its old files under the new name: the page would ask for
    // "Manrope" and get Sora's shapes.
    display?: { family: string; fallback: string[]; weights: number[]; files?: Record<string, string> };
    body?: { family: string; fallback: string[]; weights: number[]; files?: Record<string, string> };
    // Every further family the page names (a Framer site can use seven, the
    // theme has three slots). Key = the CSS-safe family name; the theme emits
    // one `@font-face` set per entry, so no text falls back to a system font.
    extra?: Record<string, { family: string; fallback: string[]; weights: number[]; files?: Record<string, string> }>;
  };
  // Dual-Farbschema (C3): die Licht-Ramp-Referenzen des Seitenpalettes.
  // `mergeThemePatch` zweigt die auf `theme.tokens.modes.light`; `emitCss`
  // schreibt sie als `:root--<role>` (da `emitCss` aus
  // `tokens.modes.light` schreibt, siehe `emit.ts` L155).
  modes?: {
    light?: Record<string, SemanticRef>;
    dark?: Record<string, SemanticRef>;
  };
  // Source-Palette: die erkannten Seitenfarben unter ihren Source-Schlüsseln.
  // Writer-Kanal (`themePatchOf`); `resolveTheme` leitet unter `color.<key>`
  // auf diese Primitiv-Werte ab (s. ADR-0041).
  tokens?: {
    primitive?: {
      color?: Record<string, string>;
    };
  };
};

/* --------------------------------------------------- css → senify naming */

// The element style attribute uses kebab-case; the text presets already arrive
// as Senify property names. Both collapse onto one canonical name.
const CSS_TO_STYLE: Readonly<Record<string, string>> = {
  "background-color": "backgroundColor",
  "background": "background",
  "background-image": "backgroundImage",
  color: "color",
  "font-family": "fontFamily",
  "font-size": "fontSize",
  "font-weight": "fontWeight",
  "font-style": "fontStyle",
  "letter-spacing": "letterSpacing",
  "line-height": "lineHeight",
  "text-align": "textAlign",
  "text-decoration": "textDecoration",
  "text-transform": "textTransform",
  "border-radius": "borderRadius",
  "border-color": "borderColor",
  "border-style": "borderStyle",
  "border-width": "borderWidth",
  "box-shadow": "boxShadow",
  opacity: "opacity",
  overflow: "overflow",
  transform: "transform",
  filter: "filter",
  "mix-blend-mode": "mixBlendMode",
  "aspect-ratio": "aspectRatio",
  "backdrop-filter": "backdropFilter",
  "object-fit": "objectFit",
  "object-position": "objectPosition",
  "white-space": "whiteSpace",
  "text-overflow": "textOverflow",
  cursor: "cursor",
  // The pair that cuts a text after N lines. The generic rule below skips a name
  // with a leading dash; only these two are carried, not every vendor prefix.
  "-webkit-line-clamp": "WebkitLineClamp",
  "-webkit-box-orient": "WebkitBoxOrient",
  // The vendor forms that carry the look. The generic rule below skips every
  // name with a leading dash, so without this list the colour that fills a
  // text, the stroke around it, the colour of its underline and the way its
  // background breaks at a line end would all be lost.
  "-webkit-text-fill-color": "WebkitTextFillColor",
  "-webkit-text-stroke-color": "WebkitTextStrokeColor",
  "-webkit-text-stroke-width": "WebkitTextStrokeWidth",
  "-webkit-text-decoration-line": "WebkitTextDecorationLine",
  "-webkit-text-decoration-style": "WebkitTextDecorationStyle",
  "-webkit-text-decoration-color": "WebkitTextDecorationColor",
  "-webkit-box-decoration-break": "WebkitBoxDecorationBreak",
  "-webkit-mask": "WebkitMask",
  "mask": "mask",
  "-webkit-font-smoothing": "WebkitFontSmoothing",
  "-webkit-font-feature-settings": "WebkitFontFeatureSettings",
  "-moz-font-feature-settings": "MozFontFeatureSettings",
};

function cssName(name: string): string | undefined {
  if (CSS_TO_STYLE[name] !== undefined) return CSS_TO_STYLE[name];
  if (/^[a-z]+(-[a-z]+)*$/.test(name)) {
    const camel = name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    // Unknown properties stay out: the style table owns the vocabulary and the
    // compiler drops what it does not know — carrying them would be noise.
    return camel;
  }
  return undefined;
}

/* --------------------------------------------------------------- mapping */

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

function primitiveFor(node: IrNode, siblings: IrNode[]): string {
  switch (node.kind) {
    case "text":
      return HEADING_TAGS.has(node.tag) ? "heading" : "text";
    case "rich-text":
      return "body";
    case "fit-text":
      // A "fit text" is text: the words the visitor reads, only scaled by the
      // box they sit in. As an icon it would be a picture the editor cannot
      // reach, as a body it keeps its text and its typography.
      return "body";
    case "image":
      return "image";
    case "video":
      return "video";
    case "link":
      return "link";
    case "list": {
      // The `list` primitive accepts only text/link/icon/heading/image
      // children; a list whose items carry blocks (the Framer shape
      // `<ul><li><div>…</div></li></ul>`) degrades to a frame — the items
      // keep their structure, the list semantics are a finding.
      const allowed = new Set(["text", "link", "icon", "heading", "image"]);
      const richItems = siblings.some((child) => !allowed.has(child.kind));
      return richItems ? "frame" : "list";
    }
    case "svg":
      // An `<svg>` tag is an icon, which draws the markup it carries. A layer that
      // is not one (Framer's `div` of an SVG layer, empty, with its drawing in a
      // background image) is a frame: an icon would draw its ring over the
      // picture. An SVG wrapped in layout blocks is a frame as well.
      return siblings.length > 0 || node.tag !== "svg" ? "frame" : "icon";
    case "placeholder":
      return "payload";
    case "embed":
      return "embed";
    case "select":
      // A native select (Ticket 03): the widget primitive carries its measured
      // options and the selected value.
      return "select";
    case "menu-disclosure":
      // A static disclosure menu (Ticket 04): the native trigger/summary/item
      // structure the disclosure primitive renders.
      return "menu-disclosure";
    default:
      return "frame";
  }
}

type MergedState = {
  base: IrState;
  tablet: IrState | null;
  mobile: IrState | null;
};

// The device merge: group the element's states by device. Framer's SSR gives
// the desktop variant first (no wrapper), then tablet/mobile duplicates with
// hidden-hashes. When a variant's visual/layout/box differs from the base,
// the difference becomes a device-suffixed value.
function mergeStates(states: IrState[]): MergedState {
  const base = states[0] ?? {
    device: "desktop" as const,
    hiddenAt: [],
    variantHash: null,
    visual: {},
    layout: null,
    box: null,
    text: null,
  };
  const tablet = states.find((state) => state.device === "tablet") ?? null;
  const mobile = states.find((state) => state.device === "mobile") ?? null;
  return { base, tablet, mobile };
}

/* --------------------------------------------------- sibling device merge */

const ALL_DEVICES: readonly IrDevice[] = ["desktop", "tablet", "mobile"];

export type IrBreakpointMap = Map<string, { minWidth: number; maxWidth: number | null }>;

// The devices a Framer duplicate is visible on. `hiddenAt` names the
// breakpoints that hide the copy. A copy is visible on the devices that
// remain — and the device it is visible on is the one its OWN hidden list
// leaves open.
//
// The earlier reading took the universe of the siblings and asked which
// breakpoints the copy does not hide; that counted a breakpoint the copy
// never mentioned (the mobile hash of a sibling) as evidence for its
// visibility. Measured on the Earn template: the second testimonial copy
// hides itself on tablet and desktop (`1yjwnyq`, `72rtr7`) — the universe
// method called it visible on mobile AND desktop, so the desktop showed the
// quote twice and the section grew by the height of the hidden copy.
export function visibleDevicesOf(
  hiddenAt: readonly string[],
  universe: ReadonlySet<string>,
  breakpoints: IrBreakpointMap,
): IrDevice[] {
  // The copy hides on the devices it names. Every device it does not name is
  // one it shows on — but only devices the page actually HAS count, and which
  // those are comes from the whole page, not from this sibling list.
  //
  // Measured both ways: a sibling-only universe made last-studio's nested
  // copies visible on no device at all (397 of 824 nodes, page 3995 px too
  // short on mobile). A "not named = not hidden" rule instead made refined's
  // four copies all claim desktop (1473 px too short on tablet). This version
  // keeps both correct: `verfuegbar` is every device the page's breakpoints
  // cover, `versteckt` is what the copy's own hashes name.
  const eigene = [...hiddenAt].filter((hash) => breakpoints.has(hash));
  const verfuegbar = new Set<IrDevice>();
  for (const range of breakpoints.values()) {
    for (const device of devicesContaining(range)) verfuegbar.add(device);
  }
  // A page whose breakpoints cover only some devices (a source without a
  // phone layout) must still count the others: a copy naming no breakpoint is
  // visible there. Framer always writes a full set, so this is a guard, not a
  // rule.
  for (const device of ALL_DEVICES) {
    if (![...breakpoints.values()].some((range) => devicesContaining(range).includes(device))) {
      verfuegbar.add(device);
    }
  }
  const versteckt = new Set<IrDevice>();
  for (const hash of eigene) {
    const range = breakpoints.get(hash);
    if (range === undefined) continue;
    for (const device of devicesContaining(range)) versteckt.add(device);
  }
  return ALL_DEVICES.filter((device) => verfuegbar.has(device) && !versteckt.has(device));
}

// The signature that proves two SSR variants are the same element: the sorted
// base-class token list. Measured in S0 (befund §4/5): the three <header>
// variants share `framer-dttxA…framer-14hdl1s` and differ only in the
// `framer-v-<hash>` class.
export function baseSignature(node: IrNode): string {
  const module = node.kind === "placeholder"
    ? `foreign:${node.componentType ?? node.tag}:${node.codeModule?.path ?? ""}:${node.codeModule?.adapter ?? ""}`
    : node.codeModule === undefined || node.codeModule === null
      ? ""
      : `module:${node.codeModule.path}:${node.codeModule.adapter}`;
  return `${module}|[${[...node.baseClasses].sort().join("|")}]`;
}

// Two device copies are the same element when the whole subtree has the same
// shape AND the same content. Framer duplicates the full subtree per
// breakpoint, but the inner nodes carry no marker of their own, so the shape
// is the only proof. A copy with different text or links is a different
// element for that device and must not be folded (its content would be lost).
export function sameShape(a: IrNode, b: IrNode): boolean {
  if (a.tag !== b.tag || a.kind !== b.kind || a.children.length !== b.children.length) return false;
  if ((a.states[0]?.text?.content ?? "") !== (b.states[0]?.text?.content ?? "")) return false;
  if (a.href !== b.href || (a.assetUrl ?? null) !== (b.assetUrl ?? null)) return false;
  if ((a.alt ?? null) !== (b.alt ?? null) || (a.innerHtml ?? null) !== (b.innerHtml ?? null)) return false;
  if (a.svg !== b.svg) return false;
  return a.children.every((child, index) => {
    const other = b.children[index];
    return other !== undefined && sameShape(child, other);
  });
}

// The style a copy has on one device: its device state when the stylesheet
// gave it one, else its base state.
function stateFor(node: IrNode, device: IrDevice): IrState | undefined {
  return node.states.find((state) => state.device === device) ?? node.states[0];
}

// Fold a parallel copy into the base subtree, level by level: each device the
// copy is visible on becomes a device state of the matching base node.
function foldDevices(base: IrNode, copy: IrNode, devices: readonly IrDevice[]): void {
  for (const device of devices) {
    if (device === "desktop") continue;
    const source = stateFor(copy, device);
    if (source === undefined) continue;
    const next: IrState = { ...source, device, hiddenAt: [], variantHash: null };
    const at = base.states.findIndex((state) => state.device === device);
    if (at === -1) base.states.push(next);
    else base.states[at] = next;
  }
  base.children.forEach((child, index) => {
    const other = copy.children[index];
    if (other !== undefined) foldDevices(child, other, devices);
  });
}

function withVisibility(node: IrNode, visible: readonly IrDevice[]): IrNode {
  if (visible.length < ALL_DEVICES.length) node.visibleOn = [...visible];
  return node;
}

type VariantCopy = { node: IrNode; visible: IrDevice[] };

function resolveGroup(group: VariantCopy[], stats: { merged: number }): IrNode[] {
  if (group.length === 1) {
    const only = group[0] as VariantCopy;
    return [withVisibility(only.node, only.visible)];
  }
  const base = group.find((copy) => copy.visible.includes("desktop"));
  if (base === undefined || !group.every((copy) => copy === base || sameShape(base.node, copy.node))) {
    // Not provably the same element on every device: keep each copy and show
    // it only where Framer showed it. Nothing is dropped, nothing doubles up.
    return group.map((copy) => withVisibility(copy.node, copy.visible));
  }
  for (const copy of group) {
    if (copy === base) continue;
    foldDevices(base.node, copy.node, copy.visible);
    stats.merged += 1;
  }
  const union = ALL_DEVICES.filter((device) => group.some((copy) => copy.visible.includes(device)));
  return [withVisibility(base.node, union)];
}

// Fold the per-breakpoint duplicates among a node's children. Framer emits the
// copies of one element next to each other, each one visible on a disjoint set
// of devices. Consecutive variants with one signature and disjoint visibility
// form a group; a group folds into one node when its copies are the same
// element, else every copy stays and is shown on its own devices only.
function mergeSiblingVariants(
  children: IrNode[],
  breakpoints: IrBreakpointMap,
  stats: { merged: number },
): IrNode[] {
  const out: IrNode[] = [];
  let group: VariantCopy[] = [];
  const universe = new Set(children.flatMap((child) => child.states.flatMap((state) => state.hiddenAt)));
  const flush = (): void => {
    if (group.length === 0) return;
    out.push(...resolveGroup(group, stats));
    group = [];
  };
  for (const child of children) {
    const hiddenAt = child.states.find((state) => state.hiddenAt.length > 0)?.hiddenAt ?? [];
    if (hiddenAt.length === 0) {
      flush();
      out.push(child);
      continue;
    }
    const visible = visibleDevicesOf(hiddenAt, universe, breakpoints);
    const first = group[0];
    const fits =
      first !== undefined &&
      baseSignature(first.node) === baseSignature(child) &&
      group.every((copy) => copy.visible.every((device) => !visible.includes(device)));
    if (!fits) flush();
    group.push({ node: child, visible });
  }
  flush();
  return out;
}

// What mobile has to say beyond the base and the tablet overrides it inherits.
//
// Senify's tablet values are `max-width` rules that the phone falls under too,
// while Framer's tablet query stops above the phone. A phone that equals the
// desktop therefore has to say the desktop value again wherever the tablet
// changed it.
//
// `unset` was the old answer for "the tablet set it, the phone did not": it takes
// the tablet's value back and lets the element inherit — which is the desktop
// value only where the desktop sets nothing itself. Measured after the tablet
// merge (27.10.2026): the hero `<h1>` inherits its size from a preset class
// (88 px desktop, 64 px tablet, 42 px phone). The phone had no own size, so
// `unset` let it inherit the BODY default (16 px) instead of 88; the page grew
// from 19.464 to 23.996 px against a source of 20.648. The desktop value is what
// the phone shows when its own build does not differ, so that is what is written.
function mobileOverrides(
  base: Record<string, string>,
  tablet: Record<string, string>,
  mobile: Record<string, string>,
): Record<string, string> {
  const out = diffValues({ ...base, ...tablet }, mobile);
  for (const property of Object.keys(tablet)) {
    if (mobile[property] !== undefined) continue;
    // A property neither side names is not in `tablet` and never reaches here.
    const desktop = base[property];
    out[property] = desktop === undefined ? "unset" : desktop;
  }
  return out;
}

// The value diff between two states: only the properties that differ become
// device overrides. Equal values inherit from the base (the device model).
function diffValues(
  base: Record<string, string>,
  variant: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [property, value] of Object.entries(variant)) {
    if (base[property] !== value) out[property] = value;
  }
  return out;
}

type Ids = { next: number };

function newId(ids: Ids, prefix: string): string {
  ids.next += 1;
  return `${prefix}${ids.next}`;
}

type MapContext = {
  ids: Ids;
  idPrefix: string;
  nodes: Record<string, EditorNode>;
  classByNode: Map<string, string>;
  nodeIdByIrKey: Record<string, string>;
  breakpoints: IrBreakpointMap;
  // The source's families -> the theme's slots. A `font-family` that names a
  // family the site does not have falls back to the system font, so the page
  // points at the slot instead.
  fontSlots: Map<string, string>;
  // The mode decides the fonts of the page (see `mapDocument`).
  mode: NormalizeMode;
  // Regular Framer components are mapped only in the project-XML path. The
  // HTML capture already contains their internals; replacing them with widget
  // defaults would drop captured links and content (fixture gate, 16.11.2026).
  projectXml: boolean;
  stats: { nodes: number; mergedVariants: number; placeholders: number };
  findings: IrFinding[];
  // Die Assets des Laufs: Quelladresse -> lokaler Beleg. DOM-Widgets setzen ihre
  // Bild-Defaults daraus auf `{ assetId, src: localUrl }`; ohne lokalen Beleg
  // bleibt das Feld leer (kein CSP-blockiertes CDN-Bild).
  assets: ReadonlyMap<string, { assetId?: string | null; localUrl?: string | null }>;
  // The appear ids of folded elements that became a class INSIDE a container's
  // inline markup (`senify-inline-<id>`). Their reveal has no node of its own,
  // so the compiled rule is attached through that class rather than a node id.
  inlineRevealIds?: Set<string>;
};

type MapperAssets = ReadonlyMap<string, { assetId?: string | null; localUrl?: string | null }>;

// Eine Bild-Quelladresse wird zum lokalen Beleg. `src` bleibt zusätzlich am
// Objekt: Der statische Widget-Inhalt (Bake, Vorschau) rendert ihn direkt, der
// Registry-Renderer löst für den Kern die `assetId` auf.
function mediaValue(value: unknown, assets: MapperAssets): PropValue {
  if (typeof value !== "string" || value === "") return "";
  const asset = assets.get(value);
  if (asset === undefined) return "";
  if (asset.assetId !== undefined && asset.assetId !== null) {
    return asset.localUrl === undefined || asset.localUrl === null
      ? { assetId: asset.assetId }
      : { assetId: asset.assetId, src: asset.localUrl };
  }
  return asset.localUrl ?? "";
}

// Die Quellbilder eines DOM-Widgets, aufgelöst gegen die Assets des Laufs.
// Sie stehen in `sourceMedia`, nicht in den Palette-Defaults. Repeater
// (Bewertungen) behalten ihre Textfelder und bekommen nur die Medienfelder
// ersetzt.
function widgetMediaProps(type: string, assets: MapperAssets): Record<string, PropValue> {
  const definition = widgetPrimitive(type);
  if (definition?.dom !== true) return {};
  const source = definition.sourceMedia ?? {};
  const out: Record<string, PropValue> = {};
  for (const control of definition.controls) {
    if (control.kind === "media") {
      out[control.key] = mediaValue(source[control.key], assets);
      continue;
    }
    if (control.kind !== "repeater" || !Array.isArray(control.default)) continue;
    const mediaFields = (control.fields ?? []).filter((field) => field.kind === "media");
    if (mediaFields.length === 0) continue;
    out[control.key] = control.default.map((entry, index) => {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return entry;
      const record = { ...(entry as Record<string, PropValue>) };
      for (const field of mediaFields) {
        const urls = source[`${control.key}.${field.key}`];
        record[field.key] = mediaValue(Array.isArray(urls) ? urls[index] : undefined, assets);
      }
      return record;
    });
  }
  return out;
}

// The project XML describes the design canvas (Desktop: 1200px wide,
// `position: absolute`, `left: 99px`), not the published page. At 1440px the
// source fills the viewport and the document scrolls. The canvas can sit
// directly in the page root (fluffy) or inside a page wrapper (other projects);
// only an absolute/fixed frame with a measured pixel width (or the only
// top-level frame) is normalized.
export function normalizeDesignCanvasFrame(
  nodes: Record<string, EditorNode>,
  root: EditorNode | undefined,
): void {
  if (root === undefined) return;
  const children = (root.children ?? [])
    .map((id) => nodes[id])
    .filter((node): node is EditorNode => node !== undefined);
  const positioned = (node: EditorNode): boolean => {
    const position = node.props["position"];
    return position === "absolute" || position === "fixed";
  };
  const measured = (node: EditorNode): boolean => {
    const width = node.props["width"];
    return typeof width === "string" && /^\d+(?:\.\d+)?px$/.test(width);
  };
  const directCandidates = children.filter(positioned);
  const direct = directCandidates.find(measured) ?? (children.length === 1 ? directCandidates[0] : undefined);
  const nested =
    children.length === 1 && !positioned(children[0] as EditorNode)
      ? (children[0]?.children ?? [])
          .map((id) => nodes[id])
          .find((node): node is EditorNode => node !== undefined && positioned(node) && measured(node))
      : undefined;
  const frame = direct ?? nested;
  if (frame === undefined) return;
  frame.props = {
    ...frame.props,
    position: "relative",
    left: "0px",
    top: "0px",
    width: "100%",
    maxWidth: "none",
    height: "auto",
    minHeight: "100vh",
    overflow: "hidden",
  };
}

function instanceWidgetProps(
  type: string,
  attrs: Readonly<Record<string, string>>,
  componentType: string | null,
): Record<string, PropValue> {
  if (type === "framer-step") return stepWidgetProps(attrs);
  if (type === "framer-avatar-info") {
    const name = attrs["iWJIQRIQk"]?.trim() ?? "";
    const role = attrs["vqHnFkhQ0"]?.trim() ?? "";
    return {
      ...(name === "" ? {} : { name }),
      ...(role === "" ? {} : { role }),
    };
  }
  if (type === "framer-button") {
    const label = attrs["erbCBAez1"]?.trim() ?? "";
    const link = attrs["l1gPDCIox"]?.trim() ?? "";
    const key = (componentType ?? "")
      .trim()
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, "")
      .replace(/[^a-z0-9]/g, "");
    const variant = key === "button" ? "ghost" : key === "button3" ? "dark" : "primary";
    return {
      ...(label === "" ? {} : { label }),
      ...(link === "" ? {} : { link }),
      variant,
    };
  }
  if (type === "framer-stats") {
    const pairs: readonly (readonly [string, string])[] = [
      ["eBqMtzQHE", "WFUNR5_Ok"],
      ["mWirz3oxs", "U7MJejad2"],
      ["kpxbnMuh9", "tinhmYfS8"],
      ["wZIgtp_0x", "WuukyzOlW"],
    ];
    const items = pairs
      .map(([valueKey, labelKey]) => ({
        value: (attrs[valueKey] ?? "").trim(),
        label: (attrs[labelKey] ?? "").trim(),
      }))
      .filter((item) => item.value !== "" || item.label !== "");
    const speed = Number.parseInt(attrs["ocoluOEZo"] ?? "", 10);
    return {
      ...(items.length === 0 ? {} : { items }),
      ...(Number.isFinite(speed) ? { speed } : {}),
    };
  }
  if (type === "framer-view-all") {
    const label = attrs["vZVzlwRQh"]?.trim() ?? "";
    return label === "" ? {} : { label };
  }
  return {};
}

function mapNode(node: IrNode, context: MapContext, parent: IrNode | null = null): EditorNode | null {
  // The sibling device merge (S1.5): the capture keeps Framer's per-breakpoint
  // duplicates as separate nodes with `hiddenAt`; identical base signatures
  // fold into one node whose states carry the devices.
  const foldStats = { merged: 0 };
  const siblings = mergeSiblingVariants(node.children, context.breakpoints, foldStats);
  context.stats.mergedVariants += foldStats.merged;
  const merged = mergeStates(node.states);
  const id = newId(context.ids, context.idPrefix);
  // The primitive decision runs AFTER the sibling merge: the merged children
  // decide whether a `list` stays a list or degrades to a frame.
  let primitive = primitiveFor(node, siblings);
  // Eine portierte Framer-Komponente wird zum nativen Widget statt zur Platte
  // oder zum leeren Rahmen: der Inspector bearbeitet sie über die
  // Katalog-Controls, der Release rendert den gebündelten Kern (ADR-0035,
  // ADR-0036, ADR-0038). Die Defaults füllt der Markup-Serializer; Step 2
  // übernimmt die Instanzwerte aus der Projekt-XML.
  const widgetType =
    node.kind === "placeholder"
      ? widgetTypeForCodeComponent(node.componentType)
      : node.kind === "component-instance"
        ? context.projectXml
          ? widgetTypeForComponent(node.componentType)
          : widgetTypeForCapturedComponent(node.componentType)
        : undefined;
  if (widgetType !== undefined) {
    primitive = widgetType;
    context.findings.push({
      kind: "code-component",
      nodeKey: node.key,
      message: `Framer-Komponente als natives Widget „${widgetType}“ importiert; im Editor bearbeitbar.`,
      evidence: node.componentType ?? node.tag,
      severity: "info",
      suggestion: "Einstellungen im Inspector anpassen; der Kern läuft im Release als Widget-Island.",
    });
  }
  // WaveBackground ist in der Quelle ein fixed Vollbild-Hintergrund (inset:0).
  // Der Framer-Wrapper trägt davon abweichende Werte (gemessen left:-860px);
  // gerendert wird die Komponente trotzdem vollflächig. Wir normalisieren die
  // Box, damit der importierte Hintergrund die Quelle nicht versetzt zeigt.
  if (widgetType === "wave-background") {
    merged.base.box = {
      ...(merged.base.box ?? {}),
      position: "fixed",
      width: "100%",
      height: "100%",
      inset: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
    };
  }
  // A third-party frame the import cannot embed safely stays an `embed` node,
  // but without a usable address: the registry renders its visible blocked
  // placeholder instead of an empty box, and the report names source and
  // reason. `srcdoc` is a whole foreign document; only https frames load.
  if (primitive === "embed" && node.embedBlocked !== undefined && node.embedBlocked !== null) {
    const reason =
      node.embedBlocked === "srcdoc"
        ? "Der Rahmen trägt sein Dokument in `srcdoc`; der Inhalt ist ein eigenes Dokument."
        : node.embedBlocked === "scheme"
          ? `Die Adresse ${node.embedUrl ?? ""} nutzt kein https.`
          : "Der Rahmen nennt keine Adresse.";
    context.findings.push({
      kind: "embed-blocked",
      nodeKey: node.key,
      message: `Externe Einbettung nicht übernommen: ${reason}`,
      evidence:
        node.embedBlocked === "srcdoc"
          ? "iframe[srcdoc]"
          : `iframe[src="${node.embedUrl ?? ""}"]`,
      severity: "warn",
      suggestion:
        "Im Editor durch einen sicheren https-Embed oder einen Link auf die Quelle ersetzen.",
    });
  }
  if (node.kind === "placeholder" && widgetType === undefined && (node.codeModule === undefined || node.codeModule === null)) {
    context.stats.placeholders += 1;
    context.findings.push({
      kind: "unknown-node",
      nodeKey: node.key,
      message: "Framer-Komponente ohne gebündeltes Modul als Platte übernommen.",
      evidence: node.componentType ?? node.tag,
      severity: "warn",
      suggestion: "Als Island-Payload importieren oder die Stelle manuell nachbauen.",
    });
  }
  if (context.projectXml && node.kind === "component-instance" && widgetType === undefined) {
    const evidence =
      Object.values(node.attrs ?? {})
        .map((value) => value.trim())
        .filter((value) => value !== "")
        .slice(0, 4)
        .join(" / ")
        .slice(0, 180) || (node.componentType ?? node.tag);
    context.findings.push({
      kind: "component-instance",
      nodeKey: node.key,
      message: `Framer-Komponente "${node.componentType ?? node.name ?? node.tag}" bleibt eine leere Fassade; ihr Innenleben steht nicht in der Projekt-XML.`,
      evidence,
      severity: "warn",
      suggestion:
        "Komponente als Widget portieren oder ihr Innenleben über Unframer getNodeXml nachziehen.",
    });
  }
  const widgetProps =
    widgetType === undefined ? {} : instanceWidgetProps(widgetType, node.attrs ?? {}, node.componentType);
  const props: Record<string, unknown> = { ...widgetProps };
  if (node.kind === "select") {
    props["name"] = node.attrs?.["name"] ?? "";
    props["options"] = node.options ?? [];
    props["selected"] = node.selected ?? "";
  }
  if (node.kind === "menu-disclosure") {
    props["trigger"] = node.trigger ?? "Menü";
    props["items"] = node.items ?? [];
  }
  if (widgetType !== undefined) Object.assign(props, widgetMediaProps(widgetType, context.assets));
  if (node.kind === "placeholder" && widgetType === undefined) {
    props["label"] = "Platte · Framer-Fremdcode";
    props["alt"] = "Importierte Framer-Komponente ohne verfügbares Modul";
    if (node.assetId !== undefined && node.assetId !== null) props["poster"] = { assetId: node.assetId };
  }
  if (node.codeModule !== undefined && node.codeModule !== null) {
    props["framerNodeKey"] = node.key;
  }

  // --- content props
  const baseText = merged.base.text;
  const hasElementChildren = siblings.length > 0;
  if (primitive === "heading" || primitive === "text") {
    if (node.innerHtml !== undefined && node.innerHtml !== null) {
      // Text mixed with inline elements (`Hallo <strong>x</strong> Welt`): the
      // capture kept the inner markup, because the element scan alone drops
      // the plain text between the children.
      //
      // A HEADING of word spans keeps its level here too: the words carry their
      // own reveals, and as a `body` the heading loses both its level and the
      // place where the stagger lives.
      const wordsOnly =
        HEADING_TAGS.has(node.tag) &&
        siblings.length > 0 &&
        siblings.every((child) => child.tag === "span" && child.children.length === 0);
      if (!wordsOnly) primitive = "body";
      props["html"] = framerVarsAsCss(
        attachInlineReveals(
          withTextTypography(node, sanitizeInlineHtml(node.innerHtml)),
          node,
          context,
        ),
        lineHeightFactorOf(node) ?? (parent === null ? null : lineHeightFactorOf(parent)),
      );
      if (wordsOnly) {
        props["level"] = node.tag;
        delete props["text"];
      }
    } else if (hasElementChildren) {
      // A text element with element children (the RichText shape: <p><a>…</a></p>)
      // becomes a body with inline HTML — `text` accepts no children.
      //
      // A HEADING whose children are word spans keeps its level: the words carry
      // their own reveals (a Framer headline plays one animation per word), and
      // as a `body` the heading would lose its level and the stagger would have
      // no place to live. Only word spans qualify (`children.length === 0` and
      // no markup of their own); anything richer keeps the body.
      const wordsOnly =
        HEADING_TAGS.has(node.tag) &&
        siblings.length > 0 &&
        siblings.every((child) => child.tag === "span" && child.children.length === 0 && child.innerHtml === null);
      if (!wordsOnly) primitive = "body";
      props["html"] = framerVarsAsCss(inlineHtmlOf(node, merged.base.text?.content ?? "", context));
      if (wordsOnly) {
        props["level"] = node.tag;
        delete props["text"];
      }
    } else {
      props["text"] = baseText?.content ?? "";
      if (HEADING_TAGS.has(node.tag)) props["level"] = node.tag;
    }
    // The `text` primitive renders a `<p>` — a block. The source's text often
    // sits in a `<span>` (inline), and the paragraph then breaks the line
    // where the source did not: the testimonial of the Earn template is three
    // inline spans in one paragraph, and as three paragraphs it takes five
    // lines instead of four. The source's own cascade decides — only the
    // browser's default for the tag is filled in.
    if (primitive === "text" && INLINE_TAGS.has(node.tag) && props["display"] === undefined) {
      props["display"] = "inline";
    }
  } else if (primitive === "body") {
    // A RichTextContainer with exactly one heading child is a heading, not a
    // body — the heading keeps its level and text (the common Framer shape
    // `<div RichTextContainer><h2>…</h2></div>`).
    const single = siblings.length === 1 ? siblings[0] : undefined;
    if (
      single !== undefined &&
      HEADING_TAGS.has(single.tag) &&
      // A heading whose children are TEXT (a word span with no children of its
      // own) is still a heading. A heading that holds word spans with their own
      // reveals is not flattened into `text`: its words carry the stagger, and
      // the markup is the only place that can hold them.
      (single.children.length === 0 ||
        single.children.every((child) => child.children.length === 0 && child.innerHtml === null))
    ) {
      primitive = "heading";
      props["text"] = single.states[0]?.text?.content ?? baseText?.content ?? "";
      props["level"] = single.tag;
      // A heading made of word spans: each word carries its own reveal, so the
      // markup is kept (with a class per word) instead of a plain text string.
      if (single.children.length > 0) {
        props["html"] = framerVarsAsCss(
          inlineHtmlOf(single, single.states[0]?.text?.content ?? "", context),
          lineHeightFactorOf(single),
        );
        delete props["text"];
      }
      // The heading inherits the container's inline text styles as fallback.
      for (const [property, value] of Object.entries(baseText?.inline ?? {})) {
        if (props[property] === undefined) props[property] = value;
      }
    } else if (hasElementChildren) {
      props["html"] = framerVarsAsCss(inlineHtmlOf(node, baseText?.content ?? "", context), lineHeightFactorOf(node));
    } else {
      props["html"] = baseText?.content ?? "";
    }
  } else if (primitive === "link") {
    // An <a> whose only content is text (possibly wrapped in rich-text
    // containers) stays a link; an <a> wrapping blocks (cards, logos) is a
    // frame — the `link` primitive accepts no children. Nothing is lost (the
    // frame keeps the target and the children), so it is reported as an info.
    //
    // The full text and the inline markup come from `innerHtml`: the capture
    // stores the mixed content there and keeps only the marked-up elements as
    // child nodes. Reading the first child text alone dropped "Hallo" and
    // "fertig" from `<a>Hallo <strong>Welt</strong> fertig</a>`.
    const innerHtml = node.innerHtml ?? "";
    const fullText =
      innerHtml !== ""
        ? plainTextOfHtml(innerHtml)
        : flatTextOf(node) || baseText?.content || "";
    const markup =
      innerHtml !== ""
        ? attachInlineReveals(
            framerVarsAsCss(
              withTextTypography(node, sanitizeInlineHtml(innerHtml)),
              lineHeightFactorOf(node),
            ),
            node,
            context,
          )
        : hasElementChildren
          ? inlineHtmlOf(node, baseText?.content ?? "", context)
          : "";
    const html = /<[a-z][^>]*>/i.test(markup) ? markup : "";
    if (hasElementChildren && isTextOnlyLink(node)) {
      props["label"] = fullText;
      if (html !== "") props["html"] = html;
      if (node.href !== null) props["link"] = { url: node.href, newTab: node.target === "_blank" };
    } else if (hasElementChildren) {
      // A card/logo wrapper: the frame itself becomes the anchor, so the whole
      // block stays clickable and keeps its children.
      primitive = "frame";
      props["semantic"] = "div";
      if (node.href !== null) {
        props["link"] = node.href;
        if (node.target === "_blank") props["newTab"] = true;
      }
      context.findings.push({
        kind: "unsupported-declaration",
        nodeKey: node.key,
        message: `Link-Wrapper (${node.href ?? "ohne Ziel"}) als verlinkter Frame übernommen — Ziel und Kinder bleiben erhalten.`,
        evidence: `<a href="${node.href ?? ""}"> mit ${siblings.length} Kind-Elementen`,
        severity: "info",
        suggestion: "Link-URL als Fund im Bericht behalten; bei Bedarf als eigenes link-Kind ergänzen.",
      });
    } else {
      props["label"] = fullText;
      if (html !== "") props["html"] = html;
      if (node.href !== null) props["link"] = { url: node.href, newTab: node.target === "_blank" };
    }
  } else if (primitive === "image") {
    // A page asset is named by its uploaded id (`download.assetId`); without an
    // upload the source address stands in its place, which is what the preview
    // and the source-delivery map expect (`sourceAssetDeliveries` looks the
    // address up as the key). An address is NOT an id: the release check treats
    // a URL as a source to fetch, not as a reference to a stored asset — the
    // distinction keeps one oversized picture (origin home: 40 MB against a
    // 25 MB upload limit) from stopping the whole publish.
    const assetId = node.assetId ?? node.assetUrl;
    if (assetId !== undefined && assetId !== null) props["asset"] = { assetId };
    props["alt"] = node.alt ?? "";
  } else if (primitive === "icon") {
    // The layer's own drawing. Where the capture found none (a `<use>` into a
    // container that lacks the id) the sanitizer has nothing to draw, so the icon
    // keeps its ring instead of an empty box.
    if (node.svg !== null && sanitizeSvgMarkup(node.svg) !== undefined) props["svg"] = node.svg;
  } else if (primitive === "embed") {
    // Only a safe https address is handed on; a blocked frame keeps its node
    // (and therefore its box and title) but no target, so the registry draws
    // its blocked placeholder instead of loading anything.
    const blocked = node.embedBlocked !== undefined && node.embedBlocked !== null;
    if (!blocked && node.embedUrl !== undefined && node.embedUrl !== null && node.embedUrl !== "") {
      props["url"] = node.embedUrl;
    }
    props["title"] = node.embedTitle ?? "Einbettung";
  } else if (primitive === "frame") {
    props["semantic"] = node.tag === "header" || node.tag === "footer" || node.tag === "nav" || node.tag === "section" || node.tag === "main" ? node.tag : "div";
  }
  // An in-page anchor target (`#kontakt`): only the frame carries the control,
  // so a link to an anchor on any other element stays a finding-free no-op
  // rather than a broken prop.
  if (primitive === "frame" && node.htmlId !== undefined && node.htmlId !== null) {
    props["anchorId"] = node.htmlId;
  }

  if (primitive === "heading") {
    // The `w-heading` rule resets the face (`font: inherit`), so a heading
    // without an inline weight would lose its default bold. The text style's
    // weight wins (`Manrope-regular` is 400); without one the old default stays.
    props["fontWeight"] = baseText?.inline["fontWeight"] ?? "700";
  } else if (primitive === "text") {
    if (node.tag === "strong") props["fontWeight"] = "700";
    if (node.tag === "em") props["fontStyle"] = "italic";
  }

  // --- style values with device merge
  // The gap an element writes in its own style attribute sits in `layout`, not in the
  // visual; it joins the style here so each device copy brings its own (the phone's
  // Ticker is 40 px apart, the desktop's 70 px).
  const styleOf = (state: IrState): Record<string, string> => {
    const style = cssToStyle(state.visual);
    if (state.layout?.gap !== undefined) style["gap"] = state.layout.gap;
    if (style["fontFamily"] !== undefined) {
      style["fontFamily"] = themeFontOf(style["fontFamily"], context.fontSlots);
    }
    return style;
  };
  const baseVisual = styleOf(merged.base);
  for (const [property, value] of Object.entries(baseVisual)) props[property] = value;
  normalizeSpacingProps(props);
  const tabletDiff = merged.tablet === null ? {} : diffValues(baseVisual, styleOf(merged.tablet));
  for (const [property, value] of Object.entries(tabletDiff)) props[`${property}_tablet`] = value;
  if (Object.keys(tabletDiff).length > 0) context.stats.mergedVariants += 1;
  // Mobile is stated against what it inherits: Senify's tablet values are
  // `max-width` rules that mobile falls under too, while Framer's tablet query
  // stops above the phone. A phone that equals desktop has no state of its own,
  // yet still has to say the desktop value again where the tablet changed it.
  const mobileDiff = mobileOverrides(baseVisual, tabletDiff, merged.mobile === null ? baseVisual : styleOf(merged.mobile));
  for (const [property, value] of Object.entries(mobileDiff)) props[`${property}_mobile`] = value;
  if (merged.mobile !== null && Object.keys(mobileDiff).length > 0) context.stats.mergedVariants += 1;

  // A node whose text lives in a descendant (`<div RichTextContainer><h1>…`,
  // a link around a paragraph) flattens that descendant into itself. The
  // typography Framer put on the descendant (92 px, white) is what the page
  // shows; the container only carries the 16 px / black defaults. Without this
  // the lifted heading renders in the container's defaults. Type properties are
  // inherited, so the text shows what the elements on the way down set: a
  // heading split into one span per letter keeps the size of its `h1`, which
  // the spans only inherit. An inline element that wraps only a part of its
  // parent's content (a word in `white-space:nowrap`) is left out: the baked
  // `html` carries no styles, so its values would reach the rest of the text.
  const ownText = node.states[0]?.text?.content ?? "";
  if (
    (primitive === "heading" || primitive === "link" || primitive === "body" || primitive === "text") &&
    ownText === "" &&
    node.children.length > 0
  ) {
    const path = firstTextPath(node);
    if (path !== null) {
      liftTypographyOf(path, props, context);
    }
  }
  // The fit text of Framer — after the lift on purpose: the box measures the
  // words (`font-size: 0`, `line-height: 0`) while the lift hands the words
  // their own typography, which is the measuring zero. The values of the
  // WORDS own the box; otherwise the text stays invisible (measured: the
  // heading "Writing" on `notes.framer.website` had a height of 0 in the
  // import while the source showed 22 px).
  if (isFitTextMarker(merged.base.visual) && node.children.length > 0) {
    const typography = textTypographyOf(node);
    if (typography !== null) {
      props["fontSize"] = typography.size;
      props["fontSize_tablet"] = typography.size;
      props["fontSize_mobile"] = typography.size;
      if (typography.lineHeight !== null) {
        props["lineHeight"] = typography.lineHeight;
        props["lineHeight_tablet"] = typography.lineHeight;
        props["lineHeight_mobile"] = typography.lineHeight;
      }
    }
  }
  normalizeSpacingProps(props);
  // --- layout from the stack/grid hints
  const layout = merged.base.layout;
  if (layout !== null) {
    if (layout.mode === "grid" && layout.columns !== undefined) {
      props["display"] = "grid";
      props["columns"] = layout.columns;
    } else if (layout.direction === "horizontal" || layout.direction === "vertical") {
      props["display"] = "flex";
      props["flexDirection"] = layout.direction === "horizontal" ? "row" : "column";
    }
    if (layout.padding !== undefined) {
      props["padding"] = {
        top: layout.padding.top ?? "0px",
        right: layout.padding.right ?? "0px",
        bottom: layout.padding.bottom ?? "0px",
        left: layout.padding.left ?? "0px",
      };
    }
  }

  // --- absolute positioning
  const box = merged.base.box;
  if (box !== null) {
    // The grid span owns the used width. Framer writes the design-time content
    // width next to it (Heading: 100px, span 2); keeping that width would leave
    // the heading in a 100px column although the grid gives it 872px.
    const columnSpan = Number(/span\s+(\d+)/.exec(String(merged.base.visual["grid-column"] ?? ""))?.[1] ?? "1");
    // In a horizontal stack `1fr` is an equal share, not a full-width box:
    // the WarumIch text and image columns would otherwise become 760/380
    // instead of 570/570. In a vertical stack it fills the column width.
    const rowShare = parent?.states[0]?.layout?.direction === "horizontal" && box.width === "1fr";
    if (rowShare) {
      props["flexGrow"] = "1";
      props["flexShrink"] = "1";
      props["flexBasis"] = "0px";
      props["width"] = "auto";
      // Without `min-width: 0` the image's min-content width wins and the
      // equal 1fr columns become 760/380 instead of 590/590.
      if (props["minWidth"] === undefined) props["minWidth"] = "0px";
    } else if (columnSpan > 1) props["width"] = "100%";
    else if (box.width !== undefined) props["width"] = framerLength(box.width);
    if (box.height !== undefined) props["height"] = framerLength(box.height);
    if (box.minWidth !== undefined) props["minWidth"] = framerLength(box.minWidth);
    if (box.maxWidth !== undefined) props["maxWidth"] = framerLength(box.maxWidth);
    if (box.minHeight !== undefined) props["minHeight"] = framerLength(box.minHeight);
    if (box.maxHeight !== undefined) props["maxHeight"] = framerLength(box.maxHeight);
    if (box.aspectRatio !== undefined) props["aspectRatio"] = box.aspectRatio;
    // `fixed` and `sticky` are page-level positioning (a pinned overlay, a
    // sticky header) and map like `absolute`; `relative`/`static` are the
    // default flow and stay out of the props.
    if (box.position === "absolute" || box.position === "fixed" || box.position === "sticky") {
      props["position"] = box.position;
    }
    if (box.inset !== undefined) {
      if (box.inset.top !== undefined) props["top"] = box.inset.top;
      if (box.inset.right !== undefined) props["right"] = box.inset.right;
      if (box.inset.bottom !== undefined) props["bottom"] = box.inset.bottom;
      if (box.inset.left !== undefined) props["left"] = box.inset.left;
    }
    if (box.zIndex !== undefined) props["zIndex"] = box.zIndex;
  }

  // `body` accepts no children: a rich-text with element children bakes them
  // into the `html` prop instead of mapping child nodes. A heading lifted
  // from its rich-text container owns the container's children the same way.
  // A `link` renders only its `label`: the element children of a text-only
  // link are the rich-text wrappers the label already spells out, and mapping
  // them would leave children no component renders.
  const children: string[] = [];
  if (
    primitive !== "body" &&
    primitive !== "link" &&
    primitive !== "menu-disclosure" &&
    !(primitive === "heading" && hasElementChildren)
  ) {
    for (const child of siblings) {
      const mapped = mapNode(child, context, node);
      if (mapped !== null) {
        children.push(mapped.id);
        context.nodes[mapped.id] = mapped;
      }
    }
  }

  context.stats.nodes += 1;
  context.nodeIdByIrKey[node.key] = id;
  const visible = node.visibleOn;
  const hiddenOnSmallDevices =
    visible !== undefined && visible.includes("desktop")
      ? (["tablet", "mobile"] as const).filter((device) => !visible.includes(device))
      : [];
  const editorNode: EditorNode & ImportDeviceVisibility = {
    id,
    primitive,
    props: props as EditorNode["props"],
    ...(context.classByNode.has(node.key) ? { classes: [context.classByNode.get(node.key) as string] } : {}),
    ...(children.length > 0 ? { children } : {}),
    ...(hiddenOnSmallDevices.length > 0 ? { hiddenDevices: hiddenOnSmallDevices } : {}),
    // Not visible on desktop (a mobile-only copy): hidden by default, shown
    // again on the devices it belongs to when the engine writes the overrides.
    ...(visible !== undefined && !visible.includes("desktop") ? { hidden: true } : {}),
    ...(visible !== undefined ? { visibleDevices: visible } : {}),
  };
  return editorNode;
}

// The values of a CSS shorthand, split on the spaces between them. A space inside
// a function (`clamp(16px, 4vw, 32px)`, `calc(100% - 20px)`) belongs to that value.
function splitShorthand(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value.trim()) {
    if (char === "(") depth += 1;
    else if (char === ")" && depth > 0) depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      if (current !== "") parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current !== "") parts.push(current);
  return parts;
}

// `gap: 8px` or `gap: 8px 16px`: one value per axis, the way the style table reads it.
function splitGap(value: string): { row: string; column: string } {
  const parts = splitShorthand(value);
  const row = parts[0] ?? "0px";
  return { row, column: parts.length === 1 ? row : (parts[1] ?? row) };
}

function normalizeSpacingProps(props: Record<string, unknown>): void {
  for (const key of ["gap", "gap_tablet", "gap_mobile"]) {
    const value = props[key];
    if (typeof value !== "string") continue;
    props[key] = splitGap(value);
  }
  // `inset` is a spacing too: one value per side, like `padding`.
  for (const key of ["padding", "margin", "inset", "padding_tablet", "margin_tablet", "inset_tablet", "padding_mobile", "margin_mobile", "inset_mobile"]) {
    const value = props[key];
    if (typeof value !== "string") continue;
    const parts = splitShorthand(value);
    const top = parts[0] ?? "0px";
    const right = parts.length === 1 ? top : (parts[1] ?? top);
    const bottom = parts.length === 1 ? top : (parts[2] ?? top);
    const left = parts.length === 1 ? right : (parts[3] ?? right);
    props[key] = { top, right, bottom, left };
  }
}

// The style table reads `background` as a colour. A gradient or an image written in the
// shorthand (the dark overlay on a card photo) is a background image.
const BACKGROUND_IMAGE = /(?:linear|radial|conic)-gradient\(|url\(/i;

// Framer's button reset is `[data-reset=button]{background:0 0}`, the minified
// shorthand that clears the background. Senify's style table reads the prop
// `background` as a colour, so `0 0` came out as `background-color: 0 0`: an
// invalid value that replaced the button's own colour. A reset carries nothing
// to import, no background is the default.
const BACKGROUND_RESETS: ReadonlySet<string> = new Set(["0 0", "none", "initial", "0 0 transparent"]);
const isBackgroundReset = (name: string, value: string): boolean =>
  name === "background" && BACKGROUND_RESETS.has(value.trim().toLowerCase());

// An SVG layer's drawing sits in a data URL with its markup unescaped
// (`url('data:image/svg+xml,<svg …>')`). The value grammar refuses `<` and `>` in a value
// (a `<` could close the <style> element); a data URL reads `%3C` and `%3E` as the same
// characters, so the markup goes through in that spelling.
function escapedDataUrlMarkup(value: string): string {
  return value.includes("data:image/svg+xml") ? value.replace(/</g, "%3C").replace(/>/g, "%3E") : value;
}

// Framer writes the typography of a text component into variables: the class
// carries them (`--framer-font-size: 18px`), the inner text reads them
// (`font-size: var(--framer-font-size)`). The import drops the variables (they
// are not style properties) — so the typography has to be read from them
// before they are gone, or every text of the page falls back to the default.
//
// The same map names the Senify style property of each variable.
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
};

// The "fit text" of Framer: the box measures the words (`font-size: 0`), the
// words take their size from the class's variable. A literal `font-size: 0`
// next to a `--framer-font-size` is that marker, never the size of the text —
// taking it as the size would make the text invisible (measured: the heading
// "Writing" on `notes.framer.website` had a height of 0 in the import).
function isFitTextMarker(visual: { [key: string]: string | undefined }): boolean {
  const own = (visual["font-size"] ?? "").trim();
  return own === "0" || own === "0px";
}

// The typography of the words of a text component: the size and the line
// height the source gives them.
//
// Framer's "fit text": the box measures the words (`font-size: 0`,
// `line-height: 0`), the words themselves take their size from the class — a
// rule of the source (`[data-framer-component-type=Text] span span { font-size:
// var(--framer-font-size) }`) that the capture resolves on the WORD, not on
// the box. The box keeps its 0.
//
// The import has to take the values from the word: without them the words
// stay invisible (measured: the heading "Writing" on `notes.framer.website`
// had a height of 0 in the import while the source showed 22 px).
function textTypographyOf(node: IrNode): { size: string; lineHeight: string | null } | null {
  for (const child of node.children) {
    const visual = child.states[0]?.visual ?? {};
    const size = visual["font-size"];
    if (typeof size === "string" && size !== "" && size !== "0" && size !== "0px") {
      const lineHeight = visual["line-height"];
      return {
        size,
        lineHeight:
          typeof lineHeight === "string" && lineHeight !== "" && lineHeight !== "0" && lineHeight !== "0px"
            ? lineHeight
            : null,
      };
    }
    // The span around the words carries the measuring zero — the words are
    // deeper (the source writes them in a span in a span).
    const deeper = textTypographyOf(child);
    if (deeper !== null) return deeper;
  }
  return null;
}

// The inner markup of a text component carries the fit text marker
// (`font-size: 0`, `line-height: 0`) on the spans around the words: the box
// measures them, the words take their size from the class. With the real
// values in place the marker has to go — it would keep the words invisible.
function withTextTypography(node: IrNode, html: string): string {
  if (!isFitTextMarker(node.states[0]?.visual ?? {})) return html;
  const typography = textTypographyOf(node);
  if (typography === null) return html;
  let out = html.replace(/font-size:\s*0(px)?/g, `font-size:${typography.size}`);
  if (typography.lineHeight !== null) {
    out = out.replace(/line-height:\s*0(px)?/g, `line-height:${typography.lineHeight}`);
  }
  return out;
}

// Framer writes the typography of a marked word into `--framer-*` VARIABLES
// (`<span style="--framer-font-size:32px">$5000</span>`), and its own stylesheet
// turns them into `font-size: var(--framer-font-size)`. The import drops the
// variables — they are not style properties — so the word keeps the size of its
// paragraph: measured on `refined`, "$5000" stands 48 px tall in the source and
// 30 px in the structure, the price card 69 → 51 px, the page 18 px short.
//
// The inline markup is the only place the variable still exists, so it is
// rewritten here into the declaration it stands for. Only the style attribute of
// a tag is touched, and only `--framer-*` names that have a Senify counterpart.
const INLINE_FRAMER_VARS: Readonly<Record<string, string>> = {
  "--framer-font-size": "font-size",
  "--framer-font-family": "font-family",
  "--framer-font-weight": "font-weight",
  "--framer-font-style": "font-style",
  "--framer-letter-spacing": "letter-spacing",
  "--framer-line-height": "line-height",
  "--framer-text-alignment": "text-align",
  "--framer-text-color": "color",
  "--framer-text-decoration": "text-decoration",
  "--framer-text-transform": "text-transform",
};

// The line height of an element as a FACTOR, when the source wrote one. Only a
// factor (`1.5em`, `150%`, `1.5`) can be repeated on a child that changes its own
// font size — a computed `px` value belongs to the parent's size and would freeze
// the child's line.
function lineHeightFactorOf(node: IrNode): string | null {
  for (const state of node.states) {
    const raw = (state.visual["line-height"] ?? "").trim();
    if (raw === "") continue;
    const em = /^([\d.]+)em$/.exec(raw);
    if (em !== null) return em[1] ?? null;
    const percent = /^([\d.]+)%$/.exec(raw);
    if (percent !== null) return String(Number.parseFloat(percent[1] ?? "") / 100);
    if (/^[\d.]+$/.test(raw)) return raw;
  }
  return null;
}

function framerVarsAsCss(html: string, parentLineHeight: string | null = null): string {
  if (!html.includes("--framer-")) return html;
  return html.replace(
    /(<[a-zA-Z][\w:-]*\b[^>]*?\bstyle\s*=\s*)(["'])([\s\S]*?)\2/g,
    (whole, head: string, quote: string, value: string) => {
      const pairs = value.split(";").map((part) => part.trim()).filter((part) => part !== "");
      const declared = new Set<string>();
      const added: string[] = [];
      for (const pair of pairs) {
        const colon = pair.indexOf(":");
        if (colon <= 0) continue;
        const name = pair.slice(0, colon).trim();
        const css = INLINE_FRAMER_VARS[name];
        if (css === undefined) continue;
        declared.add(css);
        added.push(`${css}:${pair.slice(colon + 1).trim()}`);
      }
      // A bigger `font-size` on the word needs the line height that follows it.
      // The source writes `line-height: 1.5em` on the PARAGRAPH: the browser
      // inherits the FACTOR, so the 32 px word is laid out in 48 px, not in the
      // paragraph's computed 30 px. Measured on `refined`: without it the
      // `$5000` line is 34 px instead of 48, the price card 55 instead of 69.
      //
      // Only an `em`/factor value of the parent is repeatable on the child — a
      // parent's computed `px` line height belongs to the parent's size.
      if (declared.has("font-size") && !declared.has("line-height") && parentLineHeight !== null) {
        added.push(`line-height:${parentLineHeight}`);
      }
      if (added.length === 0) return whole;
      // A declaration the author wrote themselves wins over the variable — the
      // cascade of the source says the same (an inline `font-size` beats the
      // class rule that reads `var(--framer-font-size)`).
      const kept = pairs.filter((pair) => {
        const colon = pair.indexOf(":");
        return colon <= 0 || !declared.has(pair.slice(0, colon).trim());
      });
      const own = added.filter((entry) => {
        const name = entry.slice(0, entry.indexOf(":"));
        return !kept.some((pair) => pair.slice(0, pair.indexOf(":" )).trim() === name);
      });
      return `${head}${quote}${[...kept, ...own].join(";")}${quote}`;
    },
  );
}

// The typography of a text that lives in a descendant, written into the props
// of the node that carries it — with the device variants of the source.
//
// Two cases use it: a node whose own text is empty (the text lives deeper in
// the tree) and the fit text of Framer (the box measures the words, the words
// carry the typography).
function liftTypographyOf(
  path: IrNode[],
  props: Record<string, unknown>,
  context: MapContext,
): void {
  const merged = path
    .filter((member, index) => index === 0 || !INLINE_TAGS.has(member.tag) || path[index - 1]?.children.length === 1)
    .map((member) => mergeStates(member.states));
  // The lifted typography points at the theme's slots too (the family the
  // source wrote belongs to the source, the site knows the slots).
  const withSlot = (values: Record<string, string>): Record<string, string> => {
    if (values["fontFamily"] === undefined) return values;
    return { ...values, fontFamily: themeFontOf(values["fontFamily"], context.fontSlots) };
  };
  // The typography of the elements on the way down, flattened — with one
  // exception. Framer fills a word with a clipped background (`background: …
  // text <farbe>`) and writes `color: transparent` for it. The lift carries
  // the typography, not the fill: alone, the transparent colour hides the word
  // (measured on `unifiersofjapan`: “strategy” was invisible in the import,
  // its source shows it red). The nearest colour the source names on the way
  // down paints instead; without one the declaration is dropped and the text
  // inherits.
  const typographyOn = (device: "base" | "tablet" | "mobile"): Record<string, string | undefined> => {
    const layers = merged.map((entry) =>
      typographyOf((device === "base" ? entry.base : (entry[device] ?? entry.base)).visual),
    );
    const visual: Record<string, string | undefined> = Object.assign({}, ...layers);
    for (const property of ["color", "WebkitTextFillColor"]) {
      if (!isTransparentTextColor(visual[property])) continue;
      const fallback = [...layers]
        .reverse()
        .find((layer) => !isTransparentTextColor(layer[property]))?.[property];
      if (fallback === undefined) delete visual[property];
      else visual[property] = fallback;
    }
    return visual;
  };
  const sourceBase = withSlot(cssToStyle(typographyOn("base")));
  Object.assign(props, sourceBase);
  const effectiveOn = (device: "tablet" | "mobile"): Record<string, string> =>
    withSlot(cssToStyle(typographyOn(device)));
  const tabletType = diffValues(sourceBase, effectiveOn("tablet"));
  for (const [property, value] of Object.entries(tabletType)) props[`${property}_tablet`] = value;
  for (const [property, value] of Object.entries(mobileOverrides(sourceBase, tabletType, effectiveOn("mobile")))) {
    props[`${property}_mobile`] = value;
  }
}

// A text colour that paints nothing: `transparent`, or an alpha of zero in the
// rgba/hsla spellings (comma or slash separated).
function isTransparentTextColor(value: string | undefined): boolean {
  if (value === undefined) return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === "transparent") return true;
  const argumentsOf = /^(?:rgba|hsla)\(([^)]*)\)$/.exec(normalized)?.[1];
  if (argumentsOf === undefined) return false;
  const slash = argumentsOf.includes("/") ? argumentsOf.split("/")[1]?.trim() : undefined;
  const comma = argumentsOf.split(",", 4);
  const alpha = slash ?? (comma.length === 4 ? comma[3]?.trim() : undefined);
  return alpha !== undefined && Number.parseFloat(alpha) === 0;
}

function cssToStyle(visual: { [key: string]: string | undefined }): Record<string, string> {
  const out: Record<string, string> = {};
  // The typography of the variables first: an inline declaration wins over
  // them (the cascade of the source says so), except the fit text marker.
  for (const [name, entry] of Object.entries(visual)) {
    if (entry === undefined || entry === "") continue;
    const mapped = FRAMER_TEXT_PROPS[name];
    if (mapped !== undefined) out[mapped] = entry;
  }
  for (const [name, entry] of Object.entries(visual)) {
    if (entry === undefined || isBackgroundReset(name, entry)) continue;
    if (name.startsWith("--")) continue;
    if (name === "font-size" && isFitTextMarker(visual) && out["fontSize"] !== undefined) continue;
    const mapped = name === "background" && BACKGROUND_IMAGE.test(entry) ? "backgroundImage" : cssName(name);
    if (mapped !== undefined && entry !== "") out[mapped] = mapped === "backgroundImage" ? escapedDataUrlMarkup(entry) : entry;
  }
  return out;
}

// Inline HTML for a text element with element children: the children render
// back as inline markup (the RichText shape `<p><a>Home</a></p>` →
// `<a href="./">Home</a>`). Only the inline tags the body primitive accepts
// are generated; deeper structures flatten to their text.
function inlineHtmlOf(node: IrNode, fallback: string, context: MapContext, parentLineHeight: string | null = null): string {
  const html = node.children.map((child) => inlineOf(child, context, true, parentLineHeight ?? lineHeightFactorOf(node))).join("");
  return html !== "" ? html : escapeHtml(fallback);
}

// One element as inline markup. Recursive and returning its HTML: `text.content`
// is only the element's OWN text (the capture stores "" or whitespace for an
// element that just holds children, e.g. `<p><a>Tel</a></p>`). So the children
// always render into the element, in document order, and the own text goes
// first — an either/or would drop the children whenever the element carries
// whitespace of its own (regression: navigation and mail links vanished).
//
// `reveal` names the class that carries a word's own appear animation. Framer
// reveals a headline word by word, and the word's `<span>` is folded into this
// markup — without a class on the span, the animation for eight words collapses
// onto the one container that holds all of them. The class is the handle a
// stylesheet needs; the markup keeps the exact structure the source had.
function inlineOf(
  child: IrNode,
  context: MapContext,
  mitTypografie: boolean,
  parentLineHeight: string | null = null,
): string {
  if (child.innerHtml !== undefined && child.innerHtml !== null) {
    const inner = framerVarsAsCss(withTextTypography(child, sanitizeInlineHtml(child.innerHtml)), parentLineHeight ?? lineHeightFactorOf(child));
    // The source's own inline markup, with the word reveals put back on it.
    // This is the branch a Framer headline takes: the capture keeps
    // `<h1><span>Run</span><span>Your</span>…` as one string, and the spans'
    // appear states sit on the child nodes. Folded without a class, all eight
    // words play one animation on the container.
    const html = HEADING_TAGS.has(child.tag) || child.tag === "p" ? `<${child.tag}>${inner}</${child.tag}>` : inner;
    return attachInlineReveals(html, child, context);
  }
  // A line break is the whole content of the blank line between two paragraphs.
  if (child.tag === "br") return "<br>";
  const inner =
    escapeHtml(child.states[0]?.text?.content ?? "") +
    child.children.map((c) => inlineOf(c, context, false)).join("");
  const stil = styleAttributeOf(child, context, mitTypografie);
  // The word's own reveal, as a class ON THE SPAN. Framer reveals a headline
  // word by word; folding the span into the container's markup would put all
  // eight words on one animation. The class is the handle the stylesheet needs,
  // and the markup keeps the exact structure of the source.
  const reveal = inlineRevealClassOf(child, context);
  const klassen = [`${reveal === null ? "" : ` class="${reveal}"`}${stil}`].join("");
  if (child.tag === "a" && child.href !== null) {
    const newTab = child.target === "_blank" ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${escapeHtmlAttr(child.href.trim())}"${newTab}${klassen}>${inner}</a>`;
  }
  if (
    HEADING_TAGS.has(child.tag) ||
    child.tag === "p" ||
    child.tag === "span" ||
    child.tag === "strong" ||
    child.tag === "em"
  ) {
    return `<${child.tag}${klassen}>${inner}</${child.tag}>`;
  }
  return inner;
}

// The class a folded element's own reveal carries, when the element is a word
// span with an appear state of its own. The name is derived from the appear id
// so the compiled rule can address it: `senify-inline-<id>`.
function inlineRevealClassOf(child: IrNode, context: MapContext): string | null {
  const id = child.derivedAppearId ?? child.appearId;
  if (id === null || id === "" || id === undefined) return null;
  // A word span is where the source put the reveal, whether or not the import
  // could keep it as a node: a Framer headline's spans are sometimes folded into
  // the container's markup and sometimes not, and both forms must play word by
  // word. A block stays out — it has its own node.
  if (child.tag !== "span" && child.tag !== "strong" && child.tag !== "em") return null;
  if (context.inlineRevealIds === undefined) context.inlineRevealIds = new Set();
  context.inlineRevealIds.add(id);
  return `senify-inline-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

// The word reveals put back onto the source's own inline markup.
//
// A Framer headline arrives as one string — `<span>Run</span> <span>Your</span>`
// — while each span's appear state sits on the child NODES of the same element.
// The markup therefore has to be walked in the same order as the children, and
// every `span` that has a reveal gets its class. A `span` without one (the
// wrapper around "One Panel", which carries only a colour) is left alone, and a
// child that is not a span (`br`, a nested link) consumes no position: the
// mapping is by ELEMENT ORDER among the spans, which is the order the capture
// read.
function attachInlineReveals(html: string, node: IrNode, context: MapContext): string {
  const spans = node.children.filter(
    (child) => child.tag === "span" || child.tag === "strong" || child.tag === "em",
  );
  if (spans.length === 0) return html;
  const classes = spans.map((child) => inlineRevealClassOf(child, context));
  if (classes.every((entry) => entry === null)) return html;
  let index = 0;
  return html.replace(/<(span|strong|em)(\b[^>]*)>/gi, (whole, tag: string, attrs: string) => {
    const reveal = classes[index];
    index += 1;
    if (reveal === null || reveal === undefined) return whole;
    // An existing class attribute keeps its tokens; the reveal class joins them.
    if (/\bclass\s*=\s*"/i.test(attrs)) {
      return `<${tag}${attrs.replace(/\bclass\s*=\s*"/i, `class="${reveal} `)}>`;
    }
    return `<${tag} class="${reveal}"${attrs}>`;
  });
}

// The properties that carry the typography of a text. They belong to the props
// of the page: those know the device variants and the resolved colors of the
// source. An inline declaration would be a stiff value that the device rules
// of the page could no longer correct.
const TYPOGRAFIE: ReadonlySet<string> = new Set([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-indent",
  "text-transform",
  "text-decoration",
  "color",
]);

// The measures of the text — the ones that have no home in the props of the
// page when the text sits inside a rich text body (the heading of the footer
// of the Earn template). The family and the color stay with the props: they
// carry the theme's slots and the resolved colors of the source, and an
// inline `var(--token-…)` would name the theme's color, not the source's.
const MESSWERT: ReadonlySet<string> = new Set([
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
]);

// The look of an inline element travels with it — but only where the props of
// the page cannot carry it: a child of a rich text body (the heading of the
// footer of the Earn template lives there). Everywhere else the props own the
// look, and they know the device variants and the resolved colors of the
// source; an inline declaration would be a stiff value that the device rules
// of the page could no longer correct.
//
// Two kinds of declarations travel:
//  - the source's own declarations of the `style` attribute. The properties a
//    `transition` names are left out: Framer writes the state BEFORE an effect
//    into the inline style (the same convention as the appear start state), the
//    resting look comes from the class rules.
//  - the typography of the element — but only where every device says the same
//    (otherwise the device rules of the page own it).
function styleAttributeOf(child: IrNode, context: MapContext, mitTypografie: boolean): string {
  const parsed = (typeof child.inlineStyle === "string" ? splitDeclarations(child.inlineStyle) : [])
    .map((declaration) => parseDeclaration(declaration))
    .filter((pair): pair is [string, string] => pair !== null);
  const uebergangen = transitionPropertiesOf(parsed);
  // The start state of an appear effect is no look: the capture took it out of
  // the visual (`appearInitial`), and it must not come back through the door
  // of the inline style — the element would stay invisible for good.
  const startzustand = Object.keys(child.appearInitial ?? {});
  const teile: string[] = [];
  for (const [name, wert] of parsed) {
    // The `--framer-*` variables carry the typography — they travel below, in
    // the text's own inline styles, and not as raw variables.
    if (name.startsWith("--")) continue;
    if (name === "transition") continue;
    if (uebergangen.has(name.toLowerCase())) continue;
    if (startzustand.includes(name.toLowerCase())) continue;
    if (TYPOGRAFIE.has(name.toLowerCase())) continue;
    teile.push(`${name}:${wert}`);
  }
  if (mitTypografie && context.mode === "fidelity" && typografieGleich(child)) {
    const inline = child.states[0]?.text?.inline ?? {};
    for (const [name, wert] of Object.entries(inline)) {
      if (typeof wert !== "string" || wert === "") continue;
      const css = cssPropertyNameOf(name);
      if (css === undefined || !MESSWERT.has(css)) continue;
      teile.push(`${css}:${wert}`);
    }
  }
  if (teile.length === 0) return "";
  return ` style="${escapeHtmlAttr(teile.join(";"))}"`;
}

// The typography of the element, and whether every device says the same. A
// value that differs per device belongs to the device rules of the page.
function typografieGleich(child: IrNode): boolean {
  const base = child.states[0]?.text?.inline ?? {};
  return child.states.every((state) => {
    const inline = state.text?.inline ?? {};
    const namen = new Set([...Object.keys(base), ...Object.keys(inline)]);
    for (const name of namen) {
      if ((base[name] ?? "") !== (inline[name] ?? "")) return false;
    }
    return true;
  });
}

// The properties a transition names: `background-size 2s ease, color .4s`.
function transitionPropertiesOf(parsed: [string, string][]): Set<string> {
  const namen = new Set<string>();
  for (const [name, wert] of parsed) {
    if (name !== "transition") continue;
    for (const teil of wert.split(",")) {
      const eigenschaft = (teil.trim().split(/\s+/)[0] ?? "").toLowerCase();
      if (eigenschaft !== "") namen.add(eigenschaft);
    }
  }
  return namen;
}

// The style name of the capture (`fontSize`) as a CSS property (`font-size`).
// The vendor prefixes keep their leading dash (`WebkitTextFillColor` ->
// `-webkit-text-fill-color`).
function cssPropertyNameOf(name: string): string | undefined {
  if (/^[A-Z]/.test(name)) {
    const prefix = name.slice(0, 1).toLowerCase();
    const rest = name.slice(1).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    return `-${prefix}${rest}`;
  }
  if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) return undefined;
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/"/g, "&quot;");
}

// The deepest text content of a node, through rich-text wrappers: an <a> whose
// children are containers around text is still a text link.
// Elements that wrap a stretch of text inside a block. They are also the tags
// the browser lays out inline — their text must not become a paragraph, or the
// line breaks where the source did not break it.
const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "dfn", "em", "i", "kbd",
  "mark", "q", "rp", "rt", "ruby", "s", "samp", "small", "span", "strong", "sub",
  "sup", "time", "u", "var", "wbr",
]);

// The first descendant that carries its own text, with the elements on the way
// down to it (the child of `node` first, the text element last). A paragraph
// that mixes text with `<br>` or inline elements keeps its text as inner markup.
function firstTextPath(node: IrNode): IrNode[] | null {
  for (const child of node.children) {
    if ((child.states[0]?.text?.content ?? "") !== "" || (child.innerHtml ?? "") !== "") return [child];
    const inner = firstTextPath(child);
    if (inner !== null) return [child, ...inner];
  }
  return null;
}

// Only the type properties of a visual: the layout of a flattened descendant
// (width, margin, flex) belongs to the container, not to the text.
const TYPOGRAPHY_PROPERTY = /^(font|color$|letter-spacing|line-height|text-(align|transform|decoration|indent|shadow)|word-|white-space)/;

function typographyOf(visual: { [key: string]: string | undefined }): { [key: string]: string | undefined } {
  return Object.fromEntries(Object.entries(visual).filter(([property]) => TYPOGRAPHY_PROPERTY.test(property)));
}

function flatTextOf(node: IrNode): string {
  const own = node.states[0]?.text?.content ?? "";
  return `${own}${node.children.map(flatTextOf).join("")}`.replace(/\s+/g, " ").trim();
}

function plainTextOfHtml(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

// A link whose children are only text/rich-text wrappers (no blocks) keeps
// the `link` primitive with the flattened label.
function isTextOnlyLink(node: IrNode): boolean {
  return node.children.every((child) => {
    if (child.kind === "text" || child.kind === "rich-text") return true;
    if (child.kind === "link") return isTextOnlyLink(child);
    return false;
  });
}

/* ------------------------------------------------------------ theme patch */

// The name of a font family as the CSS writes it. `'Manrope'` and `Manrope`
// are the same family — the quotes belong to the CSS, not to the name. The
// theme writes the name into a `@font-face`, where a leftover quote would
// become part of the family and no font would match it.
export function fontFamilyName(family: string): string {
  return family.trim().replace(/^['"]/, "").replace(/['"]$/, "").trim();
}

// The theme's typography slots. A page must not name a font the site does not
// have: a family without a `@font-face` falls back to the system font, and
// every text of the imported page would look different from the source. The
// source's families therefore point at the theme's slots, and the theme patch
// ("Theme-Fonts übernehmen") puts the source's own fonts into those slots.
const FONT_SLOTS = {
  display: "var(--font-display)",
  body: "var(--font-body)",
  mono: "var(--font-mono)",
} as const;

// A family name as a CSS variable key: `PP Nikkei Pacific Ultrabold` becomes
// `pp-nikkei-pacific-ultrabold`, so `--font-pp-nikkei-pacific-ultrabold` is a
// valid custom property. Two families that differ only in punctuation would
// collide; the theme is written per page, so the second one keeps its slot.
export function fontSlotKey(family: string): string {
  return fontFamilyName(family)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function extraSlotOf(family: string): string {
  return `var(--font-${fontSlotKey(family)})`;
}

function isMonoFamily(family: string): boolean {
  return /mono|courier|consolas/i.test(family);
}

// The source's own typography, read off its `@font-face` list: which family
// plays which role, and which theme slot stands for it. The family with the
// most weights is the body font, the one with the heaviest weight the display
// font — the same reading the theme patch uses, so page and theme agree.
type SourceFonts = {
  bodyFamily: string | null;
  bodyWeights: number[];
  displayFamily: string | null;
  displayWeights: number[];
  // The family (lower case) -> the theme slot it stands for.
  slots: Map<string, string>;
};

function sourceFontsOf(document: FramerIrDocument): SourceFonts {
  const families = new Map<string, Set<number>>();
  for (const font of document.styles.fonts) {
    if (font.src.length === 0) continue;
    const family = fontFamilyName(font.family);
    if (family === "") continue;
    const weights = families.get(family) ?? new Set<number>();
    if (font.weight !== null) weights.add(font.weight);
    families.set(family, weights);
  }
  let bodyFamily: string | null = null;
  let bodyWeights: number[] = [];
  let displayFamily: string | null = null;
  let displayWeights: number[] = [];
  for (const [family, weights] of families) {
    const sorted = [...weights].sort((a, b) => a - b);
    // A family without weights is Framer's metric-compatible placeholder
    // (`"Manrope Placeholder"`): it stands in for the real family while it
    // loads and never carries a text of its own.
    if (sorted.length === 0) continue;
    if (bodyFamily === null || sorted.length > bodyWeights.length) {
      bodyFamily = family;
      bodyWeights = sorted;
    }
    const max = sorted[sorted.length - 1] ?? 0;
    if (displayFamily === null || max > (displayWeights[displayWeights.length - 1] ?? 0)) {
      displayFamily = family;
      // Every weight of the display family, not only the heaviest: the theme
      // writes one `@font-face` per weight, and a page that uses the family
      // at 700 would otherwise get the 800 face (and the browser would
      // synthesise the rest).
      displayWeights = sorted;
    }
  }
  const slots = new Map<string, string>();
  for (const [family, weights] of families) {
    if (weights.size === 0) continue;
    const name = family.toLowerCase();
    if (family === bodyFamily) {
      slots.set(name, FONT_SLOTS.body);
      continue;
    }
    if (family === displayFamily) {
      slots.set(name, FONT_SLOTS.display);
      continue;
    }
    if (isMonoFamily(family)) {
      slots.set(name, FONT_SLOTS.mono);
      continue;
    }
    // A further family: the theme has a slot for it (`fonts.extra`), so the
    // page points at that variable instead of falling back to a system font.
    slots.set(name, extraSlotOf(family));
  }
  return { bodyFamily, bodyWeights, displayFamily, displayWeights, slots };
}

// The first family of the stack decides: Framer writes
// `"Manrope", "Manrope Placeholder", sans-serif`, where the placeholder is the
// metric-compatible stand-in and the real family stands in front of it.
function themeFontOf(value: string, slots: ReadonlyMap<string, string>): string {
  const first = value.split(",")[0]?.trim() ?? "";
  if (first === "") return value;
  const name = fontFamilyName(first).toLowerCase();
  return slots.get(name) ?? value;
}

// The families the page uses that neither the body nor the display slot
// names — each of them becomes a `@font-face` of its own. Placeholder families
// (`"Anton Placeholder"`) carry no weight and are skipped: they stand in for
// the real family while it loads.
function extraFontsOf(
  document: FramerIrDocument,
  bodyFamily: string | null,
  displayFamily: string | null,
  source?: ReadonlyMap<string, number[]>,
): Record<string, { family: string; fallback: string[]; weights: number[] }> | null {
  const families = source ?? usedFamiliesOf(document);
  const out: Record<string, { family: string; fallback: string[]; weights: number[] }> = {};
  for (const [family, weights] of families) {
    const name = fontFamilyName(family);
    if (name === "") continue;
    if (name === bodyFamily || name === displayFamily) continue;
    if (isMonoFamily(name)) continue;
    if (/placeholder$/i.test(name)) continue;
    const sorted = [...new Set(weights)].sort((a, b) => a - b);
    if (sorted.length === 0) continue;
    const key = fontSlotKey(name);
    if (key === "" || out[key] !== undefined) continue;
    out[key] = { family: name, fallback: ["system-ui", "sans-serif"], weights: sorted };
  }
  return Object.keys(out).length === 0 ? null : out;
}

// Every family the page's rules and nodes name, with the weights they use.
// The families of the `@font-face` list alone are not enough: a page can name
// a family the list does not declare (a Google Fonts link), and that text is
// exactly the one that falls back.
function usedFamiliesOf(document: FramerIrDocument): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const note = (family: unknown, weight: unknown): void => {
    if (typeof family !== "string") return;
    const first = family.split(",")[0]?.trim() ?? "";
    if (first === "") return;
    const name = fontFamilyName(first);
    if (name === "" || /^(inherit|initial|unset|revert)$/i.test(name)) return;
    if (name.startsWith("var(")) return;
    const number = typeof weight === "string" ? Number.parseInt(weight, 10) : typeof weight === "number" ? weight : NaN;
    const weights = out.get(name) ?? [];
    if (Number.isFinite(number) && !weights.includes(number)) weights.push(number);
    out.set(name, weights);
  };
  const visit = (node: IrNode): void => {
    for (const state of node.states) {
      note(state.visual["font-family"], state.visual["font-weight"]);
    }
    for (const child of node.children) visit(child);
  };
  for (const page of document.pages) visit(page.root);
  for (const face of document.styles.fonts) {
    const name = fontFamilyName(face.family);
    if (name === "" || face.weight === null) continue;
    const weights = out.get(name) ?? [];
    if (!weights.includes(face.weight)) weights.push(face.weight);
    out.set(name, weights);
  }
  return out;
}

// Merge two family maps: the union of families, with the union of weights.
function mergedFamilies(
  first: ReadonlyMap<string, number[]>,
  second: ReadonlyMap<string, number[]> | undefined,
): Map<string, number[]> {
  if (second === undefined) return new Map(first);
  const out = new Map(first);
  for (const [family, weights] of second) {
    const current = out.get(family) ?? [];
    const merged = [...current];
    for (const weight of weights) if (!merged.includes(weight)) merged.push(weight);
    out.set(family, merged);
  }
  return out;
}

// --- Dual-Farbschema (C3): Writer für modes.light -------------------------
//
// Die Farben einer Seite haben keine Rollen; wir weisen Rollen heuristisch
// zu (spezielles Commitment, siehe ADR-0041):
//   accent  = chromatischste Farbe  (Vorläufer: `brandColorOf`, MIN_CHROMA)
//   fg.base = dunkelste Farbe       (das „Ink“ der Seite)
//   bg.base = hellste Farbe         (nur bei Luminance >= 0.30)
// Jeder Anchor zeigt auf einen SOURCE-Primitiv, den der Writer selbst zum
// selben Patch hinzufügt (`tokens.primitive.color`); `resolveTheme` löst
// die `color.<key>`-Referenzen dort ab.
type CapturedColor = {
  id: string;
  value: string;
  luminance: number;
  chroma: number;
};

function capturedColorsOf(document: FramerIrDocument): CapturedColor[] {
  const out: CapturedColor[] = [];
  for (const token of document.styles.colors) {
    const value = token.value.trim();
    if (value === "" || value.includes("var(")) continue;
    const hex = literalColor(value);
    if (hex === null) continue;
    const id = token.id.toLowerCase();
    if (out.some((entry) => entry.id === id)) continue;
    let rgb: ReturnType<typeof parseColor> | null = null;
    try {
      rgb = parseColor(hex);
    } catch {
      rgb = null;
    }
    if (rgb === null) continue;
    out.push({
      id,
      value: hex,
      luminance: relativeLuminance(rgb),
      chroma: rgbToOklch(rgb).c,
    });
  }
  return out;
}

function lightModesOf(
  document: FramerIrDocument,
): { modes: Record<string, SemanticRef>; primitives: Record<string, string> } | null {
  const captured = capturedColorsOf(document);
  if (captured.length === 0) return null;

  const accent = captured
    .filter((entry) => entry.chroma >= MIN_CHROMA)
    .sort((a, b) => b.chroma - a.chroma)[0] ?? null;
  const sortedByLuminance = [...captured].sort((a, b) => a.luminance - b.luminance);
  const ink = sortedByLuminance[0] ?? null;
  const paper = captured
    .filter((entry) => entry.luminance >= 0.30)
    .sort((a, b) => b.luminance - a.luminance)[0] ?? null;

  const modes: Record<string, SemanticRef> = {};
  if (accent) modes["accent"] = { $ref: `color.${accent.id}` };
  if (ink && ink.luminance < 0.40) modes["fg.base"] = { $ref: `color.${ink.id}` };
  if (paper) modes["bg.base"] = { $ref: `color.${paper.id}` };
  if (Object.keys(modes).length === 0) return null;

  const primitives: Record<string, string> = {};
  for (const entry of captured) primitives[entry.id] = entry.value;
  return { modes, primitives };
}

export function themePatchOf(
  document: FramerIrDocument,
  ruleFamilies?: ReadonlyMap<string, number[]>,
): ThemePatch {
  // The dominant font family of the `@font-face` list becomes the body font;
  // the heaviest weight family becomes the display font. This is a *patch* —
  // update_theme merges it over the current theme.
  const { bodyFamily, bodyWeights, displayFamily, displayWeights } = sourceFontsOf(document);
  const patch: ThemePatch = {};
  // The brand colour the page uses most: a proposal for the theme's one
  // brand input (the whole ramp grows from it), only applied on request. The
  // tint of its greys and its body text size are proposals for two more
  // inputs, read off the page the same way (`theme-scales.ts`).
  const brand = brandColorOf(document);
  const neutral = neutralBaseOf(document);
  const body = typeBaseOf(document);
  if (brand !== null || neutral !== null || body !== null) {
    patch.scales = {
      ...(brand === null ? {} : { brand: brand.hex }),
      ...(neutral === null ? {} : { neutralBase: neutral.hex }),
      ...(body === null ? {} : { typeBase: body.px }),
    };
  }
  if (bodyFamily !== null) {
    patch.fonts = {
      body: { family: bodyFamily, fallback: ["system-ui", "sans-serif"], weights: bodyWeights },
      ...(displayFamily !== null && displayFamily !== bodyFamily
        ? {
            display: {
              family: displayFamily,
              fallback: ["system-ui", "sans-serif"],
              weights: displayWeights,
            },
          }
        : {}),
    };
  }
  // Every further family of the page. The three slots name the roles a theme
  // styles (display, body, mono); a Framer page can name seven families, and
  // each of them needs a `@font-face` — otherwise the text falls back to the
  // system font and wraps elsewhere (measured on `unifiersofjapan`: the word
  // "strategy" in Anton took two lines instead of one, +260 px per card).
  const extra = extraFontsOf(document, bodyFamily, displayFamily, mergedFamilies(usedFamiliesOf(document), ruleFamilies));
  if (extra !== null) {
    patch.fonts = { ...(patch.fonts ?? {}), extra };
  }
  // Dual-Farbschema (C3): die Palette des Seitenpromplets belegt die Licht-
  // Ramp (ADR-0041); schreibt `modes` (auf `tokens.modes` gemergt) +
  // `tokens.primitive.color` (Source-Palette als Senify-Primitive).
  const dual = lightModesOf(document);
  if (dual) {
    patch.modes = { light: dual.modes };
    if (Object.keys(dual.primitives).length > 0) {
      patch.tokens = { primitive: { color: dual.primitives } };
    }
  }
  return patch;
}

/* ------------------------------------------------------------------ rules */

// A Framer `1fr` is a fill token, not a CSS length. In a stack it means the
// available width; in a grid the track already sizes the item. Written
// literally, CSS ignores `width: 1fr` and the item shrinks to its content
// (measured on fluffy-rectangle: the Hero container became 428px instead of
// 1440px and the grid columns 100px instead of 424px).
function framerLength(value: string): string {
  return value.trim() === "1fr" ? "100%" : value;
}

const camelStyles = (declarations: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(declarations)
      .filter(([name, value]) => !isBackgroundReset(name, value))
      .map(([name, value]) => {
        const mapped = cssName(name);
        const key = mapped ?? name;
        return [key, key === "width" || key === "height" ? framerLength(value) : value];
      }),
  );

// The class rules carry most of the page's typography (the source writes the
// font on the class, not on the element). They point at the theme's slots for
// the same reason the node's own props do.
function slotStyles(
  declarations: Record<string, string>,
  slots: ReadonlyMap<string, string>,
): Record<string, string> {
  const out = camelStyles(declarations);
  if (out["fontFamily"] !== undefined && slots.size > 0) {
    out["fontFamily"] = themeFontOf(out["fontFamily"], slots);
  }
  return out;
}

function styleRulesOf(
  normalized: NormalizedStyleRule[],
  slots: ReadonlyMap<string, string>,
  keepBase: boolean,
): StyleRule[] {
  return normalized.map((rule, index) => ({
    id: rule.id,
    name: rule.name,
    kind: "class" as const,
    selector: `.${rule.name}`,
    order: index,
    styles: slotStyles(rule.declarations, slots),
    // The element's `:hover` / `:focus` / `:active` / `:disabled` rules become the
    // rule's own states, which the compiler writes after the base declarations.
    ...(rule.states === undefined
      ? {}
      : {
          states: Object.fromEntries(
            Object.entries(rule.states).map(([name, declarations]) => [name, slotStyles(declarations, slots)]),
          ),
        }),
    contextStyles: {},
    origin: {
      source: "framer-import",
      ordinal: index,
      ...(keepBase ? { keepBase: true } : {}),
    },
    authoredBy: "preset" as const,
  }));
}

// The colour definitions of the source as one `:root` rule.
//
// Framer writes every colour twice: as a `--token-<uuid>` variable on `body`
// (or in a head style block) and as `var(--token-…, <stale fallback>)` at each
// use. The capture keeps the uses (they are what the cascade shows) but not the
// definitions, so every `var()` in the baked page fell back on the stale colour
// the style had when it was saved. Measured on `rare-works`: 1379 uses, 0
// definitions — the icon glyphs came out `rgb(0,0,0)` (the fallback inside the
// SVG) instead of `#fff`, and "One Panel" lost its blue (`#06f`).
//
// They are emitted as an ambient rule because that is exactly what they are:
// definitions on the page root, attached by selector, owned by no node.
const TOKEN_ID = /^([a-z0-9_-]+)$/i;
const TOKEN_VAR_RE = /--token-([a-z0-9_-]+)/gi;

function tokenVarName(tokenId: string, tokenScope: string | undefined): string | null {
  if (!TOKEN_ID.test(tokenId)) return null;
  return tokenScope === undefined ? `--token-${tokenId}` : `--token-${tokenScope}-${tokenId}`;
}

function scopedTokenText(text: string, tokenScope: string | undefined, tokenIds: ReadonlySet<string>): string {
  if (tokenScope === undefined || tokenIds.size === 0) return text;
  return text.replace(TOKEN_VAR_RE, (match, id: string) =>
    tokenIds.has(id.toLowerCase()) ? `--token-${tokenScope}-${id}` : match,
  );
}

function scopedTokenValue(value: unknown, tokenScope: string | undefined, tokenIds: ReadonlySet<string>): unknown {
  if (typeof value === "string") return scopedTokenText(value, tokenScope, tokenIds);
  if (Array.isArray(value)) return value.map((entry) => scopedTokenValue(entry, tokenScope, tokenIds));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) out[key] = scopedTokenValue(entry, tokenScope, tokenIds);
    return out;
  }
  return value;
}

function scopeTokenRules(
  rules: StyleRule[],
  tokenScope: string | undefined,
  tokenIds: ReadonlySet<string>,
): void {
  if (tokenScope === undefined || tokenIds.size === 0) return;
  const rewriteBag = (bag: DeviceValueMap | undefined): DeviceValueMap | undefined => {
    if (bag === undefined) return undefined;
    const out: DeviceValueMap = {};
    for (const [name, value] of Object.entries(bag)) {
      out[name] = typeof value === "string" ? scopedTokenText(value, tokenScope, tokenIds) : value;
    }
    return out;
  };
  for (const rule of rules) {
    rule.styles = rewriteBag(rule.styles) ?? rule.styles;
    if (rule.states !== undefined) {
      for (const [state, bag] of Object.entries(rule.states)) {
        (rule.states as Record<string, DeviceValueMap>)[state] = rewriteBag(bag) ?? bag;
      }
    }
    if (rule.contextStyles !== undefined) {
      for (const [context, bag] of Object.entries(rule.contextStyles)) {
        rule.contextStyles[context] = rewriteBag(bag) ?? bag;
      }
    }
  }
}

function scopeTokenNodes(
  nodes: Record<string, EditorNode>,
  tokenScope: string | undefined,
  tokenIds: ReadonlySet<string>,
): void {
  if (tokenScope === undefined || tokenIds.size === 0) return;
  for (const node of Object.values(nodes)) {
    node.props = scopedTokenValue(node.props, tokenScope, tokenIds) as EditorNode["props"];
  }
}

function tokenRootRule(
  document: FramerIrDocument,
  order: number,
  tokenScope: string | undefined,
  tokenIds: Set<string>,
): StyleRule | null {
  const styles: Record<string, string> = {};
  for (const token of document.styles.colors) {
    const name = tokenVarName(token.id, tokenScope);
    if (name === null) continue;
    tokenIds.add(token.id.toLowerCase());
    const value = (token.value ?? "").trim();
    // A definition that is itself a `var()` names another token; it has no
    // colour of its own to write, and the root rule would only re-name it.
    if (value === "" || value.includes("var(")) continue;
    styles[name] = tokenScope === undefined ? value : scopedTokenText(value, tokenScope, tokenIds);
  }
  if (Object.keys(styles).length === 0) return null;
  // The id follows the page-scope pattern (`fi-<scope>-0`) so a re-import of the
  // same page replaces its own token definitions instead of stacking them beside
  // another page's definitions (both used the global id `framer-import-tokens`).
  const id = tokenScope === undefined ? "framer-import-tokens" : `fi-${tokenScope}-0`;
  return {
    id,
    name: ":root",
    kind: "ambient",
    selector: ":root",
    order,
    description: tokenScope === undefined
      ? "Farbdefinitionen der Quelle (--token-*)"
      : `Farbdefinitionen der Quelle, seitenbezogen (--token-${tokenScope}-*)`,
    styles,
    contextStyles: {},
    origin: { source: "framer-import", ordinal: order },
    authoredBy: "preset" as const,
  };
}

/* ------------------------------------------------- heading hierarchy */

// The release gate forbids level jumps (h1 → h4 is a hard failure) and
// recommends h1 as the page's first heading. Framer pages carry the source's
// own levels: the hero is an h3, sections jump h2 → h4 (measured on Chocolate:
// 17 hard jump findings over 7 pages). The import normalizes the sequence in
// document order — first heading h1, no rise of more than one step — across
// BOTH paths a heading takes: the `level` prop of a heading node and the raw
// tags inside a body's inline markup. The look stays: the typography sits on
// the node's attribute selectors, not on the tag (the only h1–h6 tag rule in
// the build is the preflight reset).
function normalizeHeadingLevels(
  nodes: Record<string, EditorNode>,
  rootId: string,
): { changed: number; examples: string[] } {
  let previous = 0;
  let changed = 0;
  const examples: string[] = [];
  const nextLevel = (tag: string): string => {
    const level = Number(tag.slice(1));
    const normalized = previous === 0 ? 1 : Math.min(level, previous + 1);
    previous = normalized;
    if (normalized !== level) {
      changed += 1;
      if (examples.length < 6) examples.push(`${tag}→h${normalized}`);
    }
    return `h${normalized}`;
  };
  // Headings do not nest: each closing tag belongs to the last opening.
  const htmlHeadings = (html: string): string => {
    const stack: string[] = [];
    return html.replace(/<h([1-6])\b([^>]*)>|<\/h([1-6])\s*>/gi, (_match, open, attrs, close) => {
      if (close !== undefined) return `</${stack.pop() ?? `h${close}`}>`;
      const tag = nextLevel(`h${open}`);
      stack.push(tag);
      return `<${tag}${attrs}>`;
    });
  };
  const walk = (id: string): void => {
    const node = nodes[id];
    if (node === undefined) return;
    const level = node.props["level"];
    if (node.primitive === "heading" && typeof level === "string" && HEADING_TAGS.has(level)) {
      node.props["level"] = nextLevel(level);
    }
    const html = node.props["html"];
    if (typeof html === "string" && /<h[1-6]\b/i.test(html)) {
      node.props["html"] = htmlHeadings(html);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(rootId);
  return { changed, examples };
}

/* ------------------------------------------------------------------- main */

export function mapDocument(
  document: FramerIrDocument,
  normalized: NormalizedStyleRule[],
  options: { mode?: NormalizeMode; nodeIdPrefix?: string; tokenScope?: string } = {},
): MapperResult {
  // The mode decides what the page's fonts say:
  //  - fidelity: the source's own families. The page is the source's page, and
  //    the theme patch ("Theme-Fonts übernehmen") puts the matching files into
  //    the theme — the page then draws the source's fonts.
  //  - dna: the theme's slots. The page joins the site's typography, and a
  //    family the site does not have can no longer fall back to a system
  //    font (which would draw every text differently from the source).
  const tokenScope = options.tokenScope ?? /^fi-([0-9a-f]{6})-$/.exec(options.nodeIdPrefix ?? "")?.[1];
  const tokenIds = new Set<string>();
  const slots = (options.mode ?? "dna") === "dna" ? sourceFontsOf(document).slots : new Map<string, string>();
  const context: MapContext = {
    ids: { next: 0 },
    idPrefix: options.nodeIdPrefix ?? "fi",
    nodes: {},
    classByNode: new Map(normalized.flatMap((rule) => rule.device === "desktop" ? rule.nodeKeys.map((key) => [key, rule.name] as const) : [])),
    breakpoints: new Map(
      document.breakpoints.map((entry) => [entry.id, { minWidth: entry.minWidth, maxWidth: entry.maxWidth }]),
    ),
    fontSlots: slots,
    mode: options.mode ?? "dna",
    projectXml: document.source.kind === "plugin",
    stats: { nodes: 0, mergedVariants: 0, placeholders: 0 },
    nodeIdByIrKey: {},
    findings: [...document.findings],
    assets: new Map(document.assets.map((asset) => [asset.url, asset])),
  };

  // In the DNA mode the page names the theme's slots, not the source's
  // families: a family the site does not have falls back to the system font,
  // and the imported page would look different from the source in every text.
  // The theme patch puts the source's own fonts into those slots ("Theme-Fonts
  // übernehmen"). In the fidelity mode the page keeps the source's families —
  // the theme patch then supplies exactly those.
  if (slots.size > 0) {
    const belegt = [...slots.entries()]
      .map(([familie, slot]) => `${familie} → ${slot}`)
      .join(", ");
    context.findings.push({
      kind: "font-mapping",
      nodeKey: null,
      message:
        "Die Schriften der Quelle zeigen auf die Theme-Slots; das Theme nimmt sie mit „Theme-Fonts übernehmen“ an.",
      evidence: belegt,
      severity: "info",
      suggestion:
        "Ohne übernommene Theme-Schriften rendert die Seite in der Systemschrift; der Import weist sie deshalb den Slots zu.",
    });
  }

  const page = document.pages[0];
  const rootProps = page === undefined ? {} : cssToStyle(page.root.states[0]?.visual ?? {});
  if (rootProps["fontFamily"] !== undefined) {
    rootProps["fontFamily"] = themeFontOf(rootProps["fontFamily"], context.fontSlots);
  }
  const root: EditorNode = {
    id: "root",
    primitive: "root",
    props: {
      title: page?.title ?? "Importierte Seite",
      lang: page?.lang ?? "de",
      ...rootProps,
      ...(document.styles.body?.background === undefined ? {} : { backgroundColor: document.styles.body.background }),
      ...(document.styles.body?.color === undefined ? {} : { color: document.styles.body.color }),
    },
    children: [],
  };
  normalizeSpacingProps(root.props);
  context.nodes["root"] = root;

  if (page !== undefined) {
    const children: string[] = [];
    const topFold = { merged: 0 };
    const topLevel = mergeSiblingVariants(page.root.children, context.breakpoints, topFold);
    context.stats.mergedVariants += topFold.merged;
    for (const child of topLevel) {
      const mapped = mapNode(child, context, page.root);
      if (mapped === null) continue;
      context.nodes[mapped.id] = mapped;
      children.push(mapped.id);
    }
    root.children = children;
  }

  const headings = normalizeHeadingLevels(context.nodes, "root");
  if (headings.changed > 0) {
    context.findings.push({
      kind: "heading-levels",
      nodeKey: null,
      message: `Überschriften-Ebenen normalisiert: ${headings.changed} Korrektur(en), erste Überschrift h1, keine Sprünge.`,
      evidence: headings.examples.join(", "),
      severity: "info",
      suggestion:
        "Die Ebenen sind semantisch korrigiert (Release-Tor); die Typografie der Knoten bleibt unverändert.",
    });
  }

  // Smooth-scroll and loop findings ride through (S1.6): they are profile
  // concerns, never silently dropped.
  const hasSmoothScroll = context.findings.some((finding) => finding.kind === "smooth-scroll");
  if (hasSmoothScroll) {
    context.findings.push({
      kind: "smooth-scroll",
      nodeKey: null,
      message: "Fundart smooth-scroll bestätigt: die Seite steuert das Scrollen selbst.",
      evidence: "capture",
      severity: "warn",
      suggestion: "Site-Profil entscheidet über die Scroll-Steuerung; kein stiller Drop.",
    });
  }

  const rules = styleRulesOf(normalized, context.fontSlots, document.source.kind === "plugin");
  // The source's colour definitions come first: every `var(--token-…)` in the
  // page (and inside an imported SVG) resolves against them.
  const tokenRule = tokenRootRule(document, 0, tokenScope, tokenIds);
  scopeTokenRules(rules, tokenScope, tokenIds);
  scopeTokenNodes(context.nodes, tokenScope, tokenIds);
  if (tokenRule !== null) {
    rules.unshift(tokenRule);
    // The later rules keep their ordinal AFTER the token block so the cascade
    // order of the source (definitions first) survives.
    for (const [index, rule] of rules.entries()) rule.order = index;
  }
  // The appear channel compiled to keyframes (step 4b). It runs after the nodes
  // exist because a rule needs the mapped node id, and it appends to the page's
  // rules so the bake compiles it through the ordinary style path.
  const appearRun = appearRulesOf(document, context);
  const appearStyleRules: StyleRule[] = [];
  for (const rule of appearRun.rules) {
    const appearId = rule.appearIds[0];
    if (appearId === undefined) continue;
    // A word reveal that plays on its own span inside a container's markup:
    // the class already stands in the HTML, so the rule is emitted as it is —
    // no node carries it, and adding it to one would put it in the wrong place.
    if (rule.name.startsWith("senify-inline-")) {
      const built = appearStyleRulesOf(rule, rules.length + appearStyleRules.length, context.fontSlots);
      appearStyleRules.push(...built);
      continue;
    }
    // The same map the compiler used: it knows which ancestor stands in for a
    // folded element. Asking the IR again would lose exactly the reveals this
    // fix is about.
    const nodeId = appearRun.nodeIdByAppearId.get(appearId);
    if (nodeId === undefined) continue;
    const node = context.nodes[nodeId];
    if (node === undefined) continue;
    const built = appearStyleRulesOf(rule, rules.length + appearStyleRules.length, context.fontSlots);
    appearStyleRules.push(...built);
    // The node's own `animation` would override the appear class: class rules
    // are the weaker authored level (ADR-0031) and the node base is emitted
    // after them. Framer writes `animation: none` into the source style, so the
    // imported reveal never played on 74 of 93 nodes (measured 10.11.2026).
    // The class owns this animation; the node may not compete with it.
    for (const property of Object.keys(node.props)) {
      const base = property.replace(/_(?:tablet|mobile)$/, "");
      if (base === "animation" || base.startsWith("animation")) delete node.props[property];
    }
    node.classes = [...(node.classes ?? []), ...built.map((entry) => entry.name)];
  }
  if (appearStyleRules.length > 0) {
    context.findings.push({
      kind: "unsupported-declaration",
      nodeKey: null,
      message: `Der Appear-Kanal ist als CSS-Animation abgebildet (${appearRun.compiled} Effekte, ${appearStyleRules.length} Regeln).`,
      evidence: appearRun.rules.map((rule) => rule.name).join(", "),
      severity: "info",
      suggestion: "Diese Effekte laufen ohne Framer-Runtime; Bewegung und Dauer stammen aus dem Kanal.",
    });
  }
  for (const finding of appearRun.findings) {
    context.findings.push({
      kind: "unsupported-declaration",
      nodeKey: null,
      message: finding.reason,
      evidence: finding.appearId,
      severity: finding.severity ?? "warn",
      suggestion:
        finding.suggestion ??
        "Ohne Endzustand im Kanal bleibt nur der Startzustand — der Effekt wird nicht nachgebaut.",
    });
  }
  // The project XML describes the design canvas (Desktop: 1200px wide,
  // `position: absolute`, `left: 99px`), not the published page. At 1440px the
  // source fills the viewport and the document scrolls. Normalize the page
  // frame once; the class rule's absolute box stays overridden by these inline
  // props.
  if (document.source.kind === "plugin") {
    normalizeDesignCanvasFrame(context.nodes, context.nodes["root"]);
  }
  return {
    document: {
      version: 2,
      rootNodeId: "root",
      nodes: context.nodes,
      styleRules: [...rules, ...appearStyleRules],
    },
    rules: [...rules, ...appearStyleRules],
    themePatch: themePatchOf(document, ruleFamilyWeights(normalized)),
    findings: context.findings,
    stats: context.stats,
    nodeIdByIrKey: { ...context.nodeIdByIrKey },
  };
}

// The families the compiled class rules name, with their weights. The rules
// carry most of a page's typography (Framer writes the font on the class), so
// a family only the rules name would otherwise get no `@font-face` and fall
// back to the system font.
function ruleFamilyWeights(rules: readonly NormalizedStyleRule[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const note = (declarations: Record<string, string> | undefined): void => {
    if (declarations === undefined) return;
    const family = declarations["font-family"];
    if (typeof family !== "string") return;
    const first = family.split(",")[0]?.trim() ?? "";
    if (first === "") return;
    const name = fontFamilyName(first);
    if (name === "" || name.startsWith("var(")) return;
    const weight = Number.parseInt(declarations["font-weight"] ?? "", 10);
    const weights = out.get(name) ?? [];
    if (Number.isFinite(weight) && !weights.includes(weight)) weights.push(weight);
    out.set(name, weights);
  };
  for (const rule of rules) {
    note(rule.declarations);
    for (const state of Object.values(rule.states ?? {})) note(state);
  }
  return out;
}

// The appear id → mapped node id is resolved in `appearRulesOf`, in one walk
// that carries the nearest mapped ancestor: a reveal whose element was folded
// into inline markup (`<h1><span>Run</span>…`) plays on that ancestor. A second
// lookup here would lose exactly those ids, so there is none on purpose.

// Compile the appear channel for the page it belongs to. The returned map is the
// one the attach loop must use: a reveal whose element was folded away resolves
// to its nearest mapped ancestor, and only this map knows that.
function appearRulesOf(
  document: FramerIrDocument,
  context: MapContext,
): CompileAppearResult & { nodeIdByAppearId: ReadonlyMap<string, string> } {
  const specs = document.appear ?? [];
  const nodeIdByAppearId = new Map<string, string>();
  const measuredInlineIds = new Map<string, string>();
  if (specs.length === 0) {
    return { rules: [], findings: [], compiled: 0, nodeIdByAppearId };
  }
  // A reveal whose element was FOLDED AWAY still has a place to play: the text
  // model of an import turns a heading's word spans into inline markup, so the
  // `<h1>` carries the words and the spans are no nodes. Measured on
  // `rare-works`: 102 word reveals, none of their spans mapped, and the whole
  // headline would have stayed static. The reveal is attached to the nearest
  // mapped ancestor instead — the motion stays on the page, one level up.
  //
  // `nearestMapped` is carried down the walk so the lookup costs nothing.
  const index = (node: IrNode | undefined, nearestMapped: string | undefined): void => {
    if (node === undefined) return;
    const own = context.nodeIdByIrKey[node.key];
    const mapped = own ?? nearestMapped;
    for (const id of [node.appearId, node.derivedAppearId ?? null]) {
      if (id === null || id === "") continue;
      if (mapped !== undefined && !nodeIdByAppearId.has(id)) nodeIdByAppearId.set(id, mapped);
    }
    // A reveal MEASURED on the live page names its target by the IR key the
    // capture stamped on the element (`n4`), not by an appear id — the static
    // JSON never names a word span. It resolves like the element's static twin:
    // a folded element maps to its nearest mapped ancestor. Leaving folded
    // elements out made 910 measured reveals look lost on Relay although their
    // static or derived rule was already playing (10.11.2026).
    if (mapped !== undefined && !nodeIdByAppearId.has(node.key)) nodeIdByAppearId.set(node.key, mapped);
    // A folded word span gets its own class in the container's markup. Its
    // measured twin must target that class, not the container, or every word
    // collapses into one block animation.
    const revealId = node.derivedAppearId ?? node.appearId;
    if (
      own === undefined &&
      revealId !== null &&
      revealId !== undefined &&
      context.inlineRevealIds?.has(revealId) === true
    ) {
      measuredInlineIds.set(node.key, revealId);
    }
    for (const child of node.children) index(child, mapped);
  };
  index(document.pages[0]?.root, undefined);
  const compiled = compileAppearRules({
    specs,
    breakpoints: document.breakpoints,
    nodeIdByAppearId,
    scope: ruleScopeOf(document.pages[0]?.path ?? "/"),
  });
  // Several reveals can now name the SAME node (a headline's words all resolve
  // to their `<h1>`). Two animations on one element do not add up — the second
  // `animation` declaration replaces the first.
  //
  // Which one wins is decided by what the rule can SAY, not by its position: a
  // MEASURED reveal carries the browser's own start state, duration, delay and
  // `linear()` timing function, while the static appear JSON only knows a
  // spring's stiffness and damping. Measured on `rare-works`: the header block
  // carries both (`13mgjl3` from the JSON, `n4` from the running page), and
  // keeping the JSON one baked `0.6s ease` where the page plays the sampled
  // curve. The measured rule therefore comes first.
  const measuredSpec = (rule: CompiledAppearRule): boolean => {
    const id = rule.appearIds[0] ?? "";
    return specs.some((spec) => spec.appearId === id && spec.appearId.startsWith("n"));
  };
  const ordered = [...compiled.rules].sort((a, b) => Number(measuredSpec(b)) - Number(measuredSpec(a)));
  const seen = new Set<string>();
  const seenInline = new Set<string>();
  const rules: CompiledAppearRule[] = [];
  // One warning for all measured reveals whose element is not in the visible
  // tree. One warning per id turned a single cause into 910 entries on Relay.
  const orphan = compiled.findings.filter((finding) => finding.reason.includes("keinem Knoten"));
  const findings = compiled.findings.filter((finding) => !orphan.includes(finding));
  if (orphan.length > 0) {
    const sample = orphan.slice(0, 5).map((finding) => finding.appearId).join(", ");
    findings.push({
      appearId: "measured-orphans",
      reason: `${orphan.length} gemessene Einblendung(en) ohne Ziel im sichtbaren Baum (Element entfernt oder in einer nicht übernommenen Kopie; ${sample}${orphan.length > 5 ? ", ..." : ""}). Die statische oder abgeleitete Einblendung bleibt, die gemessene Zeit entfällt.`,
      severity: "warn",
      suggestion:
        "Wenn eines der Elemente sichtbar ist, die Messung am nächsten erhaltenen Knoten prüfen; sonst gehören die IDs zu entfernten Kopien.",
    });
  }
  let counted = 0;
  let inline = 0;
  for (const rule of ordered) {
    const appearId = rule.appearIds[0] ?? "";
    // A word span that was folded into its container's markup carries its own
    // class there (`senify-inline-<id>`). Its rule targets that class directly:
    // falling back to the container would play one block instead of eight
    // staggered words, which is exactly what the source does not do.
    const inlineId =
      context.inlineRevealIds?.has(appearId) === true ? appearId : measuredInlineIds.get(appearId);
    if (inlineId !== undefined) {
      const name = `senify-inline-${inlineId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
      // Measured rules come first (the sort above), so the browser's own timing
      // wins over the derived 0.6 s default for the same span.
      if (seenInline.has(name)) continue;
      seenInline.add(name);
      rules.push({ ...rule, name, id: `${rule.id}-inline` });
      counted += rule.appearIds.length;
      inline += 1;
      continue;
    }
    const target = nodeIdByAppearId.get(appearId);
    if (target === undefined) continue;
    if (seen.has(target)) continue;
    seen.add(target);
    rules.push(rule);
    counted += rule.appearIds.length;
  }
  if (inline > 0) {
    findings.push({
      appearId: "inline",
      reason: `${inline} Wort-Einblendung(en) laufen auf ihrem eigenen <span> im Text (Klasse senify-inline-…), nicht auf dem Container — die Staffelung der Quelle bleibt damit erhalten.`,
      severity: "info",
      suggestion: "Die gemessene Zeit gilt für die Inline-Klasse; keine Änderung nötig.",
    });
  }
  const merged = compiled.rules.length - rules.length;
  if (merged > 0) {
    findings.push({
      appearId: rules.map((rule) => rule.appearIds[0] ?? "").find((id) => id !== "") ?? "appear",
      reason: `${merged} Einblendung(en) teilen sich mit einer anderen ein Zielelement oder eine Inline-Klasse (die Wörter einer Überschrift liegen im selben Knoten) — die erste gilt, die Bewegung bleibt am Element erhalten.`,
      severity: "info",
      suggestion: "Die erste Regel trägt die Bewegung; die zusammengefassten IDs brauchen keine eigene Regel.",
    });
  }
  return { rules, findings, compiled: counted, nodeIdByAppearId };
}

// One compiled appear rule as style rules the bake understands. `rawCss` may
// carry exactly ONE `@keyframes` block (`isSafeRawCss`), so a rule with several
// breakpoint variants becomes several style rules: the first carries the base
// declaration (and its keyframes), each further one carries one context and its
// own keyframes. All of them are assigned to the same node.
function appearStyleRulesOf(
  rule: CompiledAppearRule,
  startOrder: number,
  slots: ReadonlyMap<string, string>,
): StyleRule[] {
  const out: StyleRule[] = [];
  const contexts = Object.entries(rule.contexts);
  const total = 1 + contexts.length;
  for (let index = 0; index < total; index += 1) {
    const isBase = index === 0;
    const contextEntry = contexts[index - 1];
    const name = isBase ? rule.name : `${rule.name}-${index}`;
    const keyframes = rule.keyframes[index] ?? rule.keyframes[0];
    // The base rule carries the default declaration; every further rule carries
    // exactly one breakpoint's declaration as its context.
    const declarations: Record<string, string> = isBase
      ? rule.animation
      : (contextEntry?.[1] ?? {});
    const styles = slotStyles(isBase ? declarations : {}, slots);
    const contextStyles: Record<string, DeviceValueMap> = {};
    if (!isBase && contextEntry !== undefined) {
      contextStyles[contextEntry[0]] = slotStyles(contextEntry[1], slots);
    }
    const built: StyleRule = {
      id: isBase ? rule.id : `${rule.id}-${index}`,
      name,
      kind: "class",
      selector: `.${name}`,
      order: startOrder + index,
      styles,
      contextStyles,
      origin: { source: "framer-import", ordinal: startOrder + index },
      authoredBy: "preset",
    };
    if (keyframes !== undefined) built.rawCss = keyframes;
    out.push(built);
  }
  return out;
}
