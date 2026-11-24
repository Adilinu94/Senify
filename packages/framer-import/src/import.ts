// The full import run (plan.md S2 acceptance): URL or offline mirror → IR →
// normalize → map → fidelity report, with the asset pipeline in the loop.
// One function so the CLI (S3.4), the MCP tool (S3.5) and the editor dialog
// (S4.1) cannot drift — they all call `runImport`.
//
// Idempotency (S2.5): the run carries the source's `contentHash`. A second
// run over an unchanged source produces the identical IR hash — `compareRuns`
// answers "nothing changed" with numbers, and the engine-side write path
// (S3.1) uses the hash as its idempotency key.

import { fetchPublic } from "@senify/core/net";
import type { EditorDocument } from "@senify/editor/state";
import type { StyleRule } from "@senify/widget-engine";
import type { Breakpoints } from "@senify/widget-engine/breakpoints";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { captureFixture, captureHtml, pageFileOf, type CaptureHtmlInput } from "./capture-html.ts";
import { mergeDisclosureMeasurements } from "./capture-disclosure.ts";
import { mapUnframerProject } from "./unframer-ir.ts";
import { enrichProjectDocument } from "./project-style-enrichment.ts";
import {
  captureBrowser,
  type BrowserCaptureResult,
  type CaptureBrowserInput,
} from "./capture-browser.ts";
import type { FramerIrDocument, IrDevice, IrFinding, IrNode } from "./ir.ts";
import { normalize, ruleScopeOf, type NormalizeMode, type NormalizeResult } from "./normalize.ts";
import {
  baseSignature,
  mapDocument,
  visibleDevicesOf,
  type IrBreakpointMap,
  type MapperResult,
  type ThemePatch,
} from "./mapper.ts";
import { buildFidelityReport, type FidelityReport } from "./fidelity.ts";
import { importAssets, type AssetReport, type AssetUploader } from "./assets.ts";
import { extractPayloads, type ExtractedPayload } from "./payloads.ts";
import {
  buildPageRuntimePayload,
  RUNTIME_PAYLOAD_MAX_BYTES,
  type RuntimeFileLoader,
} from "./runtime-payload.ts";
import { mapFramerMotion } from "./motion-mapping.ts";
import { nearestMappedNodeByIrKey } from "./motion-owner.ts";
import { discoverPagePaths } from "./link-paths.ts";
import { siteBreakpointsOf } from "./site-breakpoints.ts";

/* ------------------------------------------------------------------ types */

export type ImportSource =
  | { kind: "url"; url: string }
  | { kind: "mirror"; rootDir: string; pagePath?: string }
  | { kind: "html"; html: string; url?: string; title?: string }
  // The Framer project as XML (ADR-0028): what the Unframer MCP reads while
  // the editor is open. Structure only - the project XML carries no timing
  // (`appear`/`transition` 0x in the measured dump), so the runtime effect
  // stays with the browser capture (ADR-0027) and the report says
  // `motion-absent`. `pagePath` is the page's path INSIDE the project (it must
  // match `<Page path>`, else the mapping refuses); the page's target path in
  // Senify is the run's own `pagePath`.
  | {
      kind: "project";
      projectXml: string;
      pageXml: string;
      pagePath: string;
      // Optional published page for typography: the project XML names the
      // family and weight but carries no colour and no font file. The page is
      // read for those two only; its structure is ignored (ADR-0028).
      styleUrl?: string;
    };

export type RunImportInput = {
  source: ImportSource;
  // Internal building block for ADR-0032. The public import contract and
  // persistence are added separately; absence preserves the original path.
  output?: "original" | "structure";
  // How a URL source is read. Absent means `browser` with a fallback: the page
  // is loaded in Chromium first, because only the loaded page carries content a
  // script builds (the rating stars: 0 SVG static against 5 in the browser,
  // measured 22.10.2026) and the device variants of the other builds (measured
  // on `rare-works`: static marked five phone sections `hidden: mobile` and the
  // baked page was 2680 px too short). If the browser path fails - Playwright
  // missing, page unreachable for Chromium - the run falls back to the
  // SSR-HTML and says so in the report (`capture-fallback`), so no import
  // fails over a browser that is not there.
  //
  // `static` reads the SSR-HTML only (cheapest; the three export fixtures gain
  // nothing structural: 715/2958/2147 nodes on both paths). `browser` is
  // STRICT: a caller who asked for the runtime content gets it or the error,
  // never a silent downgrade. Idempotency (S2.5) compares like with like
  // because the IR hash is computed over the document the run actually built.
  capture?: "static" | "browser";
  // The browser capture, injectable so the fallback branch is testable without
  // an actually broken browser. Same stance as `importPreview`'s photographer.
  capturer?: (input: CaptureBrowserInput) => Promise<BrowserCaptureResult>;
  // Asset pipeline: upload into the engine (production) or mirror files to
  // a folder (offline mode). Absent = no asset download, the report says so.
  uploader?: AssetUploader;
  outDir?: string;
  // The base URL for relative asset URLs (mirror mode: the origin).
  baseUrl?: string;
  includeAssets?: boolean;
  includeFonts?: boolean;
  // The page path the import lands on. It scopes the style rule ids and class
  // names, so two pages of one site never share a rule.
  pagePath?: string;
  // `dna` (default) rewrites what the design DNA forbids; `fidelity` keeps the
  // source's look and only consolidates.
  mode?: NormalizeMode;
  // Read the STRUCTURE from the hydrated page instead of the server HTML.
  //
  // The SSR is what Framer sends before its runtime runs: a code component
  // arrives as an empty placeholder (measured 24.10.2026 on `unifiersofjapan`:
  // `viewBox="0 0 524 676"` appears 0x in the server HTML and 49x in the
  // rendered DOM). The hydrated page also has the device variants already
  // folded (56 -> 28 `ssr-variant`), so the tree is closer to the page.
  //
  // Measured on `unifiersofjapan` (1440 px, structure bake, exact height):
  // server HTML 15,74 % - hydrated page 11,25 %. The price is real and is why
  // this is opt-in: hydration REMOVES the appear markers (52 -> 18 on
  // donutshop) and the breakpoint CSS channel, so a page that relies on the
  // derived reveals loses them. Default stays the server HTML.
  //
  // Needs Playwright; without it the import fails with a clear message instead
  // of silently falling back.
  structureSource?: "ssr" | "browser";
  // The base duration of the theme the page lands in, in milliseconds.
  // `durationScale` is relative to it, so without it the source's absolute
  // seconds cannot become the right scale. Absent = the default theme's 300.
  baseDurationMs?: number;
};

export type ImportRun = {
  // The other pages of the site this page links to (root-relative paths, first
  // seen first). Candidates for a whole-site import; nothing is fetched here.
  discoveredPages: string[];
  document: FramerIrDocument;
  normalized: NormalizeResult;
  mapped: MapperResult;
  report: FidelityReport;
  assets: AssetReport | null;
  payloads: ExtractedPayload[];
  // The source's own breakpoint pair (ADR-0020), or null when it gives none
  // Senify can carry. The baked page only switches layouts where the original
  // does when the site uses it.
  breakpoints: Breakpoints | null;
  // The idempotency fingerprint: identical sources hash identically (S2.5).
  irHash: string;
};

const PAGE_TIMEOUT_MS = 30_000;
const MAX_PAGE_BYTES = 20 * 1024 * 1024;
// The runtime files of a Framer site (the bundle, the chunks, the page
// modules). One file may not be bigger than this; the whole payload has the
// budget of ADR-0010 §6 (3 MB).
const MAX_RUNTIME_FILE_BYTES = 4 * 1024 * 1024;
const RUNTIME_FILE_TIMEOUT_MS = 20_000;
// How long the browser path waits after the settle pass before it measures.
// A Framer page reveals its sections within a few hundred ms of the scroll
// pass; 800 ms leaves room for the last transition without making an import
// feel stuck.
const INPUT_SETTLE_MS = 800;

/* --------------------------------------------------- linked stylesheets */

const CSS_MAX_SHEETS = 12;
const CSS_MAX_BYTES = 4_000_000;
const CSS_TIMEOUT_MS = 15_000;

// Hosts a Framer site serves its stylesheets from, besides the page's own
// origin. Nothing else is fetched on behalf of a page the user pointed at.
function isFramerHost(hostname: string): boolean {
  return /(^|\.)(framerusercontent\.com|framer\.website|framer\.app|framer\.ai|framer\.media)$/i.test(hostname);
}

// The `<link rel="stylesheet">` sheets of a live page: a URL import has no
// export folder, so its class rules would otherwise never be read.
export async function fetchLinkedCss(html: string, pageUrl: string): Promise<string> {
  const origin = new URL(pageUrl).origin;
  const hrefs: string[] = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\brel\s*=\s*["']?stylesheet/i.test(tag)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const value = href?.[1] ?? href?.[2];
    if (value !== undefined && value !== "") hrefs.push(value.replace(/&amp;/g, "&"));
  }
  const sheets: string[] = [];
  for (const href of hrefs.slice(0, CSS_MAX_SHEETS)) {
    let target: URL;
    try {
      target = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") continue;
    if (target.origin !== origin && !isFramerHost(target.hostname)) continue;
    try {
      // Same rule as the page itself (ADR-0016): only public addresses, DNS pinned,
      // every redirect re-checked, size capped while reading.
      const response = await fetchPublic(target.toString(), {
        signal: AbortSignal.timeout(CSS_TIMEOUT_MS),
        maxBytes: CSS_MAX_BYTES,
      });
      if (!response.ok) continue;
      const text = await response.text();
      if (text.length <= CSS_MAX_BYTES) sheets.push(text);
    } catch {
      continue;
    }
  }
  return sheets.join("\n");
}

/* --------------------------------------------------------------- main run */

// The folder of the mirror and the folder of the imported page inside it: a
// relative asset URL points into the page's own folder first, then into the
// mirror root.
// The browser sees ONE width, the SSR sees all three.
//
// At 1440 px Framer's runtime has already removed the phone and tablet copies of
// every element, so the settled DOM holds a single copy and the capture marks it
// "desktop only" — six nodes on `rare-works`, among them the phone build of the
// products section and the footer. The baked page then hid them on a phone and
// came out 2680 px too short (measured: 20648 px in the source, 17968 px in the
// tree).
//
// The static capture reads the markup, where all three copies still stand, and
// folds them through the device merge. Its `visibleOn` / `hiddenAt` are therefore
// the truth for the DEVICES; the browser stays the truth for the measured motion.
// Nodes are matched by their IR key, which both captures assign in the same
// pre-order over the same tree.
// Framer classes that style an element without naming it (see `signature`).
const GENERIC_FRAMER_CLASS = /^framer-(?:text|styles-preset-[\w-]+)$/;

function ownClasses(node: { baseClasses?: string[] }): string[] {
  return (node.baseClasses ?? []).filter((name) => !GENERIC_FRAMER_CLASS.test(name));
}

// The states for the whole tree, matched by Framer's OWN class signature.
//
// The IR key is per-document, and the HTML id exists only on sections — so
// neither can carry a full merge. The base classes can: they are the source's
// own tokens and stay the same across viewport builds (measured: 1198 of 1296
// signatures appear in both). The pair is `tag|sorted(base classes)`; where a
// signature repeats (the four identical cards), the occurrences are paired in
// document order, which is the order Framer renders them.
//
// The device state is BUILT from the other build, not copied: each load has
// exactly one state (the width it was rendered at), so `source.states.length >
// node.states.length` is never true and nothing would be taken over. What the
// other build gives is its resolved VALUES — and they are the ones its variant
// class produced, which is the whole point: the product card link resolves
// `padding: 30px; gap: 10px` at 390 px and `48px / 14px` at 1440 px, from
// `framer-v-1f9jezn` and `framer-v-kmiuhn` respectively.
export function mergeStatesBySignature(
  browser: FramerIrDocument,
  statik: FramerIrDocument,
  device: Exclude<IrDevice, "desktop">,
): number {
  type SigNode = {
    tag: string;
    htmlId?: string | null;
    baseClasses?: string[];
    variantClasses?: string[];
    states: { device: IrDevice; hiddenAt: string[] }[];
    children: SigNode[];
  };
  // The signature names the element, so the HTML id is part of it: two sections
  // with different ids are two elements, however equal their classes are. Without
  // it, a section that the other build does not contain could be paired with a
  // neighbour and take over its values.
  //
  // The variant class is part of it for the same reason: Framer components share
  // their base classes and differ only in `framer-v-<hash>`. Measured on the
  // Astra `/about` hero: the filled "Get started" button and the outline
  // "Careers" button carry the same base classes, so the outline button's
  // transparent background and inset border landed on the hero button: dark
  // text on the transparent dark hero, the button disappeared.
  const signature = (node: SigNode, context: string): string => {
    const own = `${node.tag}|${[...(node.baseClasses ?? [])].sort().join("|")}|${[...(node.variantClasses ?? [])].sort().join("|")}|${node.htmlId ?? ""}`;
    // An element without a class, a variant or an id has no name of its own:
    // every such `<div>` shares the bare tag, and the pairing fell back to
    // document order. Measured on Relay `/`: the portrait wrapper took the
    // tablet state of a logo card (190 x 70 instead of the parent's aspect
    // ratio), and one logo card took 330 x 210. The nearest classed ancestor
    // supplies the missing context; elements with their own tokens keep the
    // signature that the repeated cards rely on.
    //
    // A generic Framer class names no element either: `framer-text` sits on
    // every paragraph, a `framer-styles-preset-*` on every text of that style.
    // Measured on Chocolate `/`: 75 `p.framer-text` on desktop, 71 in the tablet
    // build, five more header texts in front on desktop; the order paired the
    // hero badge with a foreign paragraph (10 px and its colour instead of
    // 19.8 px on tablet and phone).
    const named =
      ownClasses(node).length > 0 ||
      (node.variantClasses ?? []).length > 0 ||
      (node.htmlId ?? null) !== null;
    return named ? own : `${own}|${context}`;
  };
  // The context a child inherits: the nearest ancestor with a class of its own.
  const contextOf = (node: SigNode, context: string): string => {
    const classes = ownClasses(node);
    return classes.length > 0 ? [...classes].sort().join("|") : context;
  };
  const bySignature = new Map<string, SigNode[]>();
  const collect = (node: SigNode, context: string): void => {
    const key = signature(node, context);
    const list = bySignature.get(key) ?? [];
    list.push(node);
    bySignature.set(key, list);
    for (const child of node.children) collect(child, contextOf(node, context));
  };
  collect(statik.pages[0]?.root as SigNode, "");

  const used = new Map<string, number>();
  let merged = 0;
  const apply = (node: SigNode, context: string): void => {
    const key = signature(node, context);
    const list = bySignature.get(key);
    const at = used.get(key) ?? 0;
    if (list !== undefined && at < list.length) {
      used.set(key, at + 1);
      const source = list[at];
      if (source !== undefined) {
        // What this build actually RENDERS at its own width — not its base state.
        //
        // The base state is the desktop value of THAT build, and that is the wrong
        // one whenever the element's value comes from a media query: the hero
        // `<h1>` reads `88px` in the base of both builds, `42px` in the mobile
        // state of both. Taking the base made the phone 88 px wide (measured: the
        // hero grew 1171 → 2158 px, the page 20.648 → 23.996). Where the build has
        // no state of its own the base IS what it renders — the product card link
        // carries `padding: 30px` in its only state, which is the phone's value.
        const values = source.states.find((state) => state.device === device) ?? source.states[0];
        if (values !== undefined) {
          const next = { ...values, device, hiddenAt: [] } as SigNode["states"][number];
          const existing = node.states.findIndex((state) => state.device === device);
          if (existing === -1) node.states.push(next);
          else node.states[existing] = next;
          merged += 1;
          // The hashes the desktop state carries named the very width that now has
          // a state of its own — they were written by a build that never rendered
          // it. Measured: the workspace card (`framer-lfb3z8`) had all three
          // states with nothing hidden in tablet and mobile, yet the desktop state
          // still said `hidden: 1xrkzay` (the phone), and the mapper read that as
          // "hidden on a phone": the card vanished and the section collapsed from
          // 919 to 176 px.
          //
          // An element that really is hidden on that width cannot reach this point:
          // the build does not contain it, so there is no source to take values
          // from.
          node.states = node.states.map((state) => ({ ...state, hiddenAt: [] }));
        }
      }
    }
    for (const child of node.children) apply(child, contextOf(node, context));
  };
  apply(browser.pages[0]?.root as SigNode, "");
  return merged;
}

// Two documents describe one page; their asset lists describe two sets of
// pictures. The union keeps every address the merged page can name.
function mergeAssets(target: FramerIrDocument, source: FramerIrDocument): void {
  for (const asset of source.assets) {
    if (!target.assets.some((entry) => entry.url === asset.url)) target.assets.push(asset);
  }
}

export function mergeDeviceVariants(
  browser: FramerIrDocument,
  statik: FramerIrDocument,
  device: Exclude<IrDevice, "desktop">,
): FramerIrDocument {
  type DeviceNode = {
    key: string;
    tag: string;
    htmlId?: string | null;
    visibleOn?: IrDevice[];
    states: { device: IrDevice; hiddenAt: string[] }[];
    children: DeviceNode[];
  };
  const byKey = new Map<string, DeviceNode>();
  const walk = (node: DeviceNode): void => {
    byKey.set(node.key, node);
    for (const child of node.children) walk(child);
  };
  walk(statik.pages[0]?.root as DeviceNode);
  if (byKey.size === 0) return browser;

  let taken = 0;
  let clearedVisibility = 0;
  // The two loads number their nodes differently (`products` is `n154` at 1440 px
  // and `n202` at 390 px) — Framer builds a different tree per width. The key is
  // therefore the wrong identity across the two. The HTML id is the one both
  // read from the same source (`#products`, `#hero`, `#faq`), so a pair is the
  // same section.
  const byId = new Map<string, DeviceNode>();
  const collectIds = (node: DeviceNode): void => {
    const id = node.htmlId ?? "";
    // The LATER node wins: the phone build appends the phone variant after the
    // desktop one, and it is the one that carries both states. Collecting the
    // first match took the desktop copy and its single state.
    if (id !== "") byId.set(id, node);
    for (const child of node.children) collectIds(child);
  };
  collectIds(statik.pages[0]?.root as DeviceNode);

  const apply = (node: DeviceNode): void => {
    const id = node.htmlId ?? "";
    // ONLY the HTML id names the same element in both loads. The IR keys are
    // numbered per document (`n322` is "Badge Text" at 1440 px and "Word" at
    // 390 px), so a key match takes the wrong node — measured: the features
    // badge showed "finance" instead of "1Platform".
    if (id === "") {
      for (const child of node.children) apply(child);
      return;
    }
    const source = byId.get(id);
    if (source !== undefined) {
      // A section this build shows is not "desktop only". The desktop capture
      // wrote the other width's breakpoint hash into its ONE state, and the
      // mapper derives `visibleOn` from it — the hash says "hidden here", which
      // this build contradicts by containing the element at all.
      //
      // Measured: `fi1278` (the workspace card) carried
      // `visibleOn: ["desktop","tablet"]` while its phone state had nothing
      // hidden — the card vanished and the section collapsed 919 → 176 px.
      const shownHere = source.states.some((state) => state.hiddenAt.length === 0);
      if (shownHere) {
        if (node.visibleOn !== undefined) clearedVisibility += 1;
        delete node.visibleOn;
        // The hashes have to go with it: the mapper re-derives `visibleOn` from
        // `hiddenAt` on every sibling merge, so deleting the field alone is undone
        // a moment later.
        node.states = node.states.map((state) => ({ ...state, hiddenAt: [] }));
      } else if (source.visibleOn !== undefined) {
        node.visibleOn = source.visibleOn;
      }
    }
    for (const child of node.children) apply(child);
  };
  apply(browser.pages[0]?.root as DeviceNode);

  // A section that exists ONLY in the phone build is in no key of the desktop
  // tree: Framer does not render it at 1440 px at all. Measured on `rare-works`:
  // the products section and the footer are sections of their own on a phone and
  // absent from the desktop document, so the key-based merge above cannot see
  // them.
  //
  // They are inserted where the phone build puts them: after the same PREDECESSOR
  // section, in the same parent. Appending them at the root put the products
  // section INSIDE the hero (measured: hero 1171 → 1448 px on a phone).
  const known = new Set<string>();
  const collect = (node: DeviceNode): void => {
    const id = node.htmlId ?? "";
    if (id !== "") known.add(id);
    for (const child of node.children) collect(child);
  };
  collect(browser.pages[0]?.root as DeviceNode);

  // The desktop tree by id, to find the parent a phone-only section belongs to.
  const desktopById = new Map<string, DeviceNode>();
  const collectDesktop = (node: DeviceNode): void => {
    const id = node.htmlId ?? "";
    if (id !== "") desktopById.set(id, node);
    for (const child of node.children) collectDesktop(child);
  };
  collectDesktop(browser.pages[0]?.root as DeviceNode);

  const insertExtras = (phoneNode: DeviceNode, desktopParent: DeviceNode): void => {
    // The children the phone build has and this parent does not, in order.
    let previous: DeviceNode | undefined;
    for (const child of phoneNode.children) {
      const id = child.htmlId ?? "";
      // A phone-only section: no HTML id in the desktop tree AND its own
      // section. Anything else (a word span, a card) belongs to a node the
      // desktop tree already has; taking it would duplicate the content and
      // overwrite the right text with the phone's copy (measured: the features
      // badge showed the hero's "finance" instead of "1Platform").
      const isSection = child.tag === "section" || child.tag === "footer";
      const isExtra = isSection && id !== "" && !known.has(id);
      if (isExtra) {
        child.visibleOn = [device];
        const at = previous === undefined ? 0 : desktopParent.children.indexOf(previous) + 1;
        desktopParent.children.splice(at, 0, child);
        previous = child;
        taken += 1;
        continue;
      }
      const matchDesktop = id === "" ? undefined : desktopById.get(id);
      if (matchDesktop !== undefined) {
        insertExtras(child, matchDesktop);
        previous = matchDesktop;
      }
    }
  };
  // The desktop root is the parent of the top-level sections.
  const desktopRoot = browser.pages[0]?.root as DeviceNode | undefined;
  const phoneRoot = statik.pages[0]?.root as DeviceNode | undefined;
  if (desktopRoot !== undefined && phoneRoot !== undefined) {
    insertExtras(phoneRoot, desktopRoot);
  }
  if (taken > 0) {
    browser.findings.push({
      kind: "breakpoint-collapse",
      nodeKey: null,
      message: `${taken} Knoten haben ihre Gerätevarianten aus dem Telefon-Aufbau zurückbekommen (ein Ladevorgang baut nur eine Breite); ${clearedVisibility} davon waren fälschlich als „nur Desktop" markiert.`,
      evidence: `breakpoints: ${statik.breakpoints.map((entry) => entry.id).join(", ")}`,
      severity: "info",
      suggestion: "Ohne diesen Schritt fehlen der Telefon-Fassung ganze Abschnitte.",
    });
  }
  if (browser.breakpoints.length === 0 && statik.breakpoints.length > 0) {
    browser.breakpoints = statik.breakpoints;
  }
  // Every build is its own document, so it collects its own assets: a picture
  // that only this width uses (a data URL in a device-only style, an image
  // that only the phone variant names) stands in THIS document's list. Without
  // the union the merged page keeps the value but the asset pipeline never
  // sees the address — measured on Relay `/`: two SVG data URLs existed only
  // in the device builds, stayed in the style and were dropped at bake.
  mergeAssets(browser, statik);
  // The per-device VALUES for every node, not only the sections: the width, the
  // padding, the font size, and the variant class the width resolved. Without it
  // the baked page uses the desktop variant at every width (measured: the product
  // card link stayed `padding: 48px; gap: 14px` on a phone instead of
  // `30px / 10px`, and the cards came out 347 px tall instead of 233).
  const merged = mergeStatesBySignature(browser, statik, device);
  if (merged > 0) {
    browser.findings.push({
      kind: "breakpoint-collapse",
      nodeKey: null,
      message: `${merged} Knoten haben ihre Werte für „${device}" aus diesem Aufbau bekommen (Breite, Abstand, Schrift, Variante).`,
      evidence: "Signatur aus Tag und Basis-Klassen",
      severity: "info",
      suggestion: "Ohne diesen Schritt rechnet diese Breite mit den Desktop-Maßen.",
    });
  }
  return browser;
}

// Framer's SSR renders one copy of a component per breakpoint, each hidden on
// the other two. The browser capture at 1440 px keeps only the desktop copy,
// and the id-based merge above pairs nodes only by HTML id. Id-less variant
// wrappers therefore never reached the tree: the desktop navigation stayed
// visible on every width, and the phone/tablet hero text was missing entirely.
//
// This pass walks the SSR tree and the desktop tree side by side and inserts
// the missing device copies of every id-less sibling group whose copies are
// disjointly visible. The copies come from the SSR document, so their variant
// classes travel with them. Groups with an HTML id stay with the id merge.
export function restoreIdLessDeviceVariants(
  browser: FramerIrDocument,
  statik: FramerIrDocument,
  // The hydrated builds per width: they settle where SSR copies overlap.
  deviceBuilds: Partial<Record<Exclude<IrDevice, "desktop">, FramerIrDocument>> = {},
): number {
  const browserRoot = browser.pages[0]?.root;
  const staticRoot = statik.pages[0]?.root;
  if (browserRoot === undefined || staticRoot === undefined) return 0;

  const breakpointMap: IrBreakpointMap = new Map(
    (browser.breakpoints.length > 0 ? browser.breakpoints : statik.breakpoints).map((entry) => [
      entry.id,
      { minWidth: entry.minWidth, maxWidth: entry.maxWidth },
    ]),
  );
  const counterpart = new Map<IrNode, IrNode>();
  const pairs: { statik: IrNode; browser: IrNode }[] = [];
  collectPairs(staticRoot, browserRoot, breakpointMap, counterpart, pairs);

  let inserted = 0;
  const buildTexts = new Map<IrDevice, Set<string>>();
  for (const [device, build] of Object.entries(deviceBuilds) as [IrDevice, FramerIrDocument | undefined][]) {
    const root = build?.pages[0]?.root;
    if (root !== undefined) buildTexts.set(device, leafTextsOf(root));
  }
  for (const pair of pairs) {
    for (const group of deviceVariantGroups(pair.statik, breakpointMap)) {
      settleOverlaps(group, buildTexts);
      const desktopCopy = group.find((copy) => copy.visible.includes("desktop"));
      if (desktopCopy === undefined) continue;
      const browserDesktop = counterpart.get(desktopCopy.node);
      if (browserDesktop === undefined) continue;
      browserDesktop.visibleOn = [...desktopCopy.visible];

      const signature = baseSignature(desktopCopy.node);
      for (const copy of group) {
        if (copy === desktopCopy) continue;
        const devices: IrDevice[] = copy.visible.filter((device) => device !== "desktop");
        if (devices.length === 0) continue;
        const existing = pair.browser.children.find(
          (child) =>
            child !== browserDesktop &&
            baseSignature(child) === signature &&
            (variantVisibility(child, breakpointMap) ?? []).some((device) => devices.includes(device)),
        );
        if (existing !== undefined) {
          existing.visibleOn = [...copy.visible];
          continue;
        }
        const clone = structuredClone(copy.node);
        clone.visibleOn = [...copy.visible];
        let at = pair.browser.children.indexOf(browserDesktop);
        for (const [index, child] of pair.browser.children.entries()) {
          if (baseSignature(child) === signature) at = index;
        }
        pair.browser.children.splice(at + 1, 0, clone);
        inserted += 1;
      }
    }
  }
  return inserted;
}

type DeviceVariantCopy = { node: IrNode; visible: IrDevice[] };

function leafTextsOf(node: IrNode, out = new Set<string>()): Set<string> {
  for (const state of node.states) {
    const content = state.text?.content?.trim();
    if (content !== undefined && content !== "") out.add(content);
  }
  for (const child of node.children) leafTextsOf(child, out);
  return out;
}

// Framer's SSR can write two copies that BOTH claim a width: measured on
// Chocolate `/price`, the card heading "Astra Starter" is hidden on tablet only,
// "Meridian Starter" on desktop only, and below 810 px no rule hides either. The
// runtime removes one of them; the build showed both and the card grew by 47 px.
// The hydrated build of that width holds exactly the copy that applies there, so
// a copy keeps the overlapping width only if its own text is in that build. No
// build, no distinctive text, or no unique answer: the copies stay as they are.
function settleOverlaps(group: DeviceVariantCopy[], buildTexts: ReadonlyMap<IrDevice, Set<string>>): void {
  for (const device of ["tablet", "mobile"] as const) {
    const texts = buildTexts.get(device);
    if (texts === undefined) continue;
    const claimants = group.filter((copy) => copy.visible.includes(device));
    if (claimants.length < 2) continue;
    const own = claimants.map((copy) => leafTextsOf(copy.node));
    const present = claimants.filter((_, index) => {
      const others = new Set(own.flatMap((set, other) => (other === index ? [] : [...set])));
      const distinctive = [...(own[index] ?? [])].filter((text) => !others.has(text));
      return distinctive.some((text) => texts.has(text));
    });
    if (present.length === 0 || present.length === claimants.length) continue;
    for (const copy of claimants) {
      if (!present.includes(copy)) copy.visible = copy.visible.filter((entry) => entry !== device);
    }
  }
}

function deviceVariantGroups(parent: IrNode, breakpoints: IrBreakpointMap): DeviceVariantCopy[][] {
  const groups = new Map<string, DeviceVariantCopy[]>();
  for (const child of parent.children) {
    if (child.htmlId) continue;
    const hiddenAt = child.states.find((state) => state.hiddenAt.length > 0)?.hiddenAt ?? [];
    if (hiddenAt.length === 0) continue;
    const visible = visibleDevicesOf(hiddenAt, new Set(), breakpoints);
    if (visible.length === 0) continue;
    const signature = baseSignature(child);
    const group = groups.get(signature) ?? [];
    group.push({ node: child, visible });
    groups.set(signature, group);
  }
  return [...groups.values()].filter(
    (group) => group.length >= 2 && group.some((copy) => copy.visible.includes("desktop")),
  );
}

function variantVisibility(node: IrNode, breakpoints: IrBreakpointMap): IrDevice[] | undefined {
  if (node.visibleOn !== undefined && node.visibleOn.length > 0 && node.visibleOn.length < 3) {
    return node.visibleOn;
  }
  const hiddenAt = node.states.find((state) => state.hiddenAt.length > 0)?.hiddenAt ?? [];
  if (hiddenAt.length === 0) return undefined;
  return visibleDevicesOf(hiddenAt, new Set(), breakpoints);
}

function collectPairs(
  staticNode: IrNode,
  browserNode: IrNode,
  breakpoints: IrBreakpointMap,
  counterpart: Map<IrNode, IrNode>,
  pairs: { statik: IrNode; browser: IrNode }[],
): void {
  counterpart.set(staticNode, browserNode);
  pairs.push({ statik: staticNode, browser: browserNode });
  const used = new Map<string, number>();
  for (const staticChild of staticNode.children) {
    const signature = baseSignature(staticChild);
    const hiddenAt = staticChild.states.find((state) => state.hiddenAt.length > 0)?.hiddenAt ?? [];
    if (hiddenAt.length > 0) {
      const visible = visibleDevicesOf(hiddenAt, new Set(), breakpoints);
      if (!visible.includes("desktop")) continue;
    }
    const occurrence = used.get(signature) ?? 0;
    used.set(signature, occurrence + 1);
    const candidates = browserNode.children.filter((child) => baseSignature(child) === signature);
    const browserChild = candidates[occurrence];
    if (browserChild !== undefined) {
      collectPairs(staticChild, browserChild, breakpoints, counterpart, pairs);
    }
  }
}

function mirrorFolders(rootDir: string, pagePath: string): { root: string; pageDir: string } {  return { root: rootDir, pageDir: dirname(resolve(pageFileOf(rootDir, pagePath))) };
}

export async function runImport(input: RunImportInput): Promise<ImportRun> {
  let document: FramerIrDocument;
  let baseUrl = input.baseUrl;
  // The raw HTML of the source: the runtime detection reads it (the runtime
  // lives in the markup, not in a channel).
  let sourceHtml: string | null = null;
  // Which path actually read the source: `static` unless the browser capture
  // delivered. The report's first step names it, and a fallback gets a finding.
  let capturePath: "static" | "browser" = "static";
  const captureFindings: IrFinding[] = [];
  if (input.source.kind === "url") {
    // Public addresses only, with a time and size limit (ADR-0016).
    const response = await fetchPublic(input.source.url, {
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      maxBytes: MAX_PAGE_BYTES,
    });
    if (!response.ok) {
      throw new Error(`Quelle nicht ladbar: ${response.status} ${input.source.url}`);
    }
    const html = await response.text();
    sourceHtml = html;
    // The default reads the loaded page first and falls back to the SSR-HTML;
    // an explicit `static` skips Chromium, an explicit `browser` fails loudly
    // instead of falling back (see `RunImportInput.capture`).
    let fromBrowser: BrowserCaptureResult | undefined;
    if ((input.capture ?? "browser") === "browser") {
      // A Chromium load of the same address: the page's own runtime runs, so
      // content built by a script is in the DOM `captureBrowser` reads. The
      // request to the page itself went through `fetchPublic` above (public
      // addresses only, ADR-0016); the browser repeats that check for every
      // sub-resource through its own route guard (ADR-0022).
      //
      // The device variants come from the OTHER builds, not from the settled one:
      // at 1440 px the runtime has already thrown the phone and tablet copies
      // away, so the settled DOM holds one copy of each element and every other
      // becomes "desktop only". Measured on `rare-works`: the phone build of five
      // sections (products, footer, …) was marked `hidden: mobile`, and the baked
      // page was 2680 px too short on a phone (20648 → 17968).
      //
      // `captureBrowser` loads the page once per width and hands the markup of
      // each beside the desktop document.
      try {
        fromBrowser = await (input.capturer ?? captureBrowser)({
          url: input.source.url,
          pagePath: input.pagePath ?? "/",
          settleMs: INPUT_SETTLE_MS,
        });
      } catch (error) {
        // Explicit `browser` stays strict.
        if (input.capture === "browser") throw error;
        const reason = error instanceof Error ? error.message : String(error);
        captureFindings.push({
          kind: "capture-fallback",
          nodeKey: null,
          message: "Der Browser-Capture schlug fehl; der Import liest das Server-HTML.",
          evidence: reason,
          severity: "warn",
          suggestion:
            "Laufzeitinhalte (Skript-gebaute Bausteine, Gerätevarianten) fehlen in diesem Import. Mit installiertem Chromium (npx playwright install chromium) oder capture=browser liefert derselbe Lauf sie nach.",
        });
      }
    }
    if (fromBrowser !== undefined) {
      document = fromBrowser.document;
      // Each build is read as its OWN document and merged as that device: the
      // values it resolved are the ones its variant class produced, and only that
      // width ever sees them.
      const deviceBuilds: Partial<Record<"tablet" | "mobile", FramerIrDocument>> = {};
      for (const device of ["tablet", "mobile"] as const) {
        const markup = fromBrowser.deviceMarkup?.[device];
        if (markup === undefined || markup === "") continue;
        const deviceDocument = captureHtml({
          html: markup,
          url: input.source.url,
          pagePath: input.pagePath ?? "/",
        });
        // The texts are read before the merge moves phone-only sections over.
        deviceBuilds[device] = structuredClone(deviceDocument);
        document = mergeDeviceVariants(document, deviceDocument, device);
      }
      // The device captures are hydrated and carry only the copy of their own
      // width. The SSR HTML carries every breakpoint copy, so it is the
      // document that can say which copy belongs to which width.
      const staticCss = await fetchLinkedCss(html, input.source.url);
      const staticDocument = captureHtml({
        html,
        url: input.source.url,
        pagePath: input.pagePath ?? "/",
        css: staticCss,
      });
      const restoredVariants = restoreIdLessDeviceVariants(document, staticDocument, deviceBuilds);
      // The restored copies bring their own values (and pictures) from the
      // server HTML; their asset addresses have to reach the merged document.
      mergeAssets(document, staticDocument);
      if (fromBrowser.disclosures !== undefined && fromBrowser.disclosures.length > 0) {
        mergeDisclosureMeasurements(document, fromBrowser.disclosures);
      }
      if (restoredVariants > 0) {
        document.findings.push({
          kind: "breakpoint-collapse",
          nodeKey: null,
          message: `${restoredVariants} id-lose Gerätevariante(n) für Tablet und Telefon ergänzt.`,
          evidence: "SSR-Varianten mit disjunkter Sichtbarkeit",
          severity: "info",
          suggestion:
            "Ohne die Ergänzung blieben Desktop-Fassungen auf Tablet und Telefon sichtbar oder Gerätefassungen fehlten.",
        });
      }
      capturePath = "browser";
    } else {
      const css = await fetchLinkedCss(html, input.source.url);
      document = captureHtml({ html, url: input.source.url, pagePath: input.pagePath ?? "/", css });
    }
    if (baseUrl === undefined) baseUrl = new URL(input.source.url).origin;
  } else if (input.source.kind === "mirror") {
    // Offline mode (S2.4): the local mirror is the input, no network beyond
    // the asset downloads themselves (which resolve through baseUrl when
    // given, else fall back to the mirror's file layout). The same baseUrl is
    // the site's origin for the page's own absolute links.
    // Target path and source page are two things: the page read from the export
    // is `source.pagePath` (home by default), the path it lands on is `pagePath`.
    document = captureFixture(input.source.rootDir, input.pagePath ?? "/", input.source.pagePath ?? "/", baseUrl);
  } else if (input.source.kind === "project") {
    // The XML path (ADR-0028): the same IR, normalize, map and report as every
    // other source. A malformed or mismatched XML throws out of the mapping -
    // no fallback to fetching a URL.
    document = mapUnframerProject({
      projectXml: input.source.projectXml,
      pages: [{ path: input.source.pagePath, xml: input.source.pageXml }],
    });
    // The project XML is the structure, but it has no text colours and no
    // font files (measured on fluffy-rectangle, 14.11.2026). When the caller
    // names the published page, read those two from it. A failure only leaves
    // the typography as the XML delivered it; the structure import still runs.
    if (input.source.styleUrl !== undefined && input.source.styleUrl !== "") {
      try {
        const response = await fetchPublic(input.source.styleUrl, {
          signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
          maxBytes: MAX_PAGE_BYTES,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const html = await response.text();
        const css = await fetchLinkedCss(html, input.source.styleUrl);
        const stats = enrichProjectDocument(document, {
          html,
          css,
          url: input.source.styleUrl,
        });
        if (baseUrl === undefined) baseUrl = new URL(input.source.styleUrl).origin;
        if (stats.colors > 0 || stats.fonts > 0 || stats.body || stats.images + stats.widgetImages > 0) {
          document.findings.push({
            kind: "font-mapping",
            nodeKey: null,
            message: `Typografie und Bilder aus der veröffentlichten Seite ergänzt: ${stats.colors} Textfarbe(n), ${stats.fonts} Schriftschnitt(e), ${stats.images + stats.widgetImages} Bild(er)${stats.body ? ", Body-Stil" : ""}. Die Projekt-XML trägt keine Textfarbe, keine Schriftdatei und bei manchen Bildrahmen keine Quelle.`,
            evidence: input.source.styleUrl,
            severity: "info",
            suggestion:
              "Nur Typografie und fehlende Bildquellen stammen aus der Seite. Struktur, Widgets und Code-Komponenten bleiben aus der Projekt-XML.",
          });
        }
        if (stats.ambiguous > 0) {
          const examples = stats.ambiguousTexts
            .slice(0, 5)
            .map((text) => `"${text}"`)
            .join(", ");
          const detail =
            examples === ""
              ? ""
              : ` Betroffen: ${examples}${stats.ambiguousTexts.length > 5 ? ", ..." : ""}.`;
          document.findings.push({
            kind: "unsupported-declaration",
            nodeKey: null,
            message: `${stats.ambiguous} Textknoten haben dieselben Worte mit mehreren Farben in der Quelle; ihre Farbe bleibt ungesetzt statt geraten.${detail}`,
            evidence: input.source.styleUrl,
            severity: "info",
            suggestion:
              "Die betroffenen Textstellen im Editor prüfen oder den Text eindeutig machen, dann erneut importieren.",
          });
        }
        if (stats.projectCards > 0) {
          document.findings.push({
            kind: "cms",
            nodeKey: null,
            message: `Die Quelle zeigt ${stats.projectCards} Projektkarte(n) mehr als die Projekt-XML; die Karten wurden als native Knoten aus der veröffentlichten Seite ergänzt.`,
            evidence: input.source.styleUrl,
            severity: "info",
            suggestion:
              "Die Karten sind native, bearbeitbare Knoten. Bei einer Quelländerung den Import wiederholen.",
          });
        }
      } catch (error) {
        document.findings.push({
          kind: "unsupported-declaration",
          nodeKey: null,
          message: `Die Stilquelle ${input.source.styleUrl} konnte nicht gelesen werden; Textfarben und Schriftdateien bleiben aus der Projekt-XML.`,
          evidence: error instanceof Error ? error.message : String(error),
          severity: "warn",
          suggestion:
            "Die veröffentlichte Seite prüfen oder den Import ohne styleUrl wiederholen; die Struktur ist davon nicht betroffen.",
        });
      }
    }
  } else {
    const capture: CaptureHtmlInput = { html: input.source.html, pagePath: input.pagePath ?? "/" };
    if (input.source.url !== undefined) capture.url = input.source.url;
    if (input.source.title !== undefined) capture.title = input.source.title;
    document = captureHtml(capture);
  }

  // Assets (S2.3/S2.3b) — the DSGVO font rewrite happens here.
  let assetReport: AssetReport | null = null;
  let urlRewrites: Record<string, string> = {};
  if (input.uploader !== undefined || input.outDir !== undefined) {
    // A mirror knows its own files: a relative asset URL is read from the
    // mirror folder (the page's own folder first), so the import works
    // without the address of the original site.
    const local = input.source.kind === "mirror" ? mirrorFolders(input.source.rootDir, input.source.pagePath ?? "/") : null;
    const assets = await importAssets({
      document,
      ...(baseUrl !== undefined ? { baseUrl } : {}),
      ...(local !== null ? { localRoot: local.root, localPageDir: local.pageDir } : {}),
      ...(input.uploader !== undefined ? { uploader: input.uploader } : {}),
      ...(input.outDir !== undefined ? { outDir: input.outDir } : {}),
      ...(input.includeAssets !== undefined ? { includeAssets: input.includeAssets } : {}),
      ...(input.includeFonts !== undefined ? { includeFonts: input.includeFonts } : {}),
    });
    document = assets.document;
    assetReport = assets.report;
    urlRewrites = assets.urlRewrites;
  }

  // The runtime payload (step 2 of `docs/fahrplan-framer-1zu1.md`): the
  // page's own runtime, bundled with its markup and its CSS. It is what
  // carries Lenis, three.js and the ticker — the things the structure tree
  // cannot express.
  const runtimeFindings: IrFinding[] = [];
  const runtimePayloads: ExtractedPayload[] = [];
  if (input.output !== "structure" && sourceHtml !== null && input.source.kind === "url") {
    const pageUrl = input.source.url;
    const loadFile: RuntimeFileLoader = async (target) => {
      // Only the hosts a Framer site serves its runtime from (ADR-0016: no
      // address outside the public ones, no local network).
      const host = new URL(target).hostname;
      if (!isFramerHost(host)) return null;
      try {
        const response = await fetchPublic(target, {
          signal: AbortSignal.timeout(RUNTIME_FILE_TIMEOUT_MS),
          maxBytes: MAX_RUNTIME_FILE_BYTES,
        });
        if (!response.ok) return null;
        return await response.text();
      } catch {
        return null;
      }
    };
    const result = await buildPageRuntimePayload({
      html: sourceHtml,
      pageUrl,
      loadFile,
      rewriteUrl: (url) => urlRewrites[url] ?? null,
      // The table, not just the callback: the runtime carries the page as JSON
      // and builds its images from that data, so a rewrite of the markup alone
      // misses them. Measured on `rare-works`: 43 CDN addresses stayed in the
      // bundle, the CSP blocked every one, and 13 pictures were broken.
      addressRewrites: urlRewrites,
      // The runtime calls `new URL(address)` and needs an absolute base; the
      // release's own origin is what a root-relative asset path means.
      ...(baseUrl !== undefined ? { assetOrigin: baseUrl } : {}),
      maxBytes: RUNTIME_PAYLOAD_MAX_BYTES,
    });
    if (result.ok) {
      runtimePayloads.push({
        nodeKey: "",
        name: "Framer-Runtime",
        kind: "module",
        scope: "page",
        bundle: result.payload.bundle,
        bytes: result.payload.bytes,
        integrity: result.payload.integrity,
        sourcePath: result.detection.entry,
        license: { id: "unknown", note: "Framer-Runtime der importierten Seite" },
        adapter: "mount-export",
      });
    } else if (result.hasRuntime) {
      runtimeFindings.push({
        kind: "code-component",
        nodeKey: null,
        message: `Die Framer-Runtime ließ sich nicht als Payload bündeln: ${result.reason}`,
        evidence: pageUrl,
        severity: "warn",
        suggestion:
          "Die Seite läuft ohne die Original-Runtime; Animationen, die nur sie trägt, fehlen dann.",
      });
    }
  } else if (input.output !== "structure" && input.source.kind === "mirror") {
    // Der Offline-Import: der Mirror trägt die Runtime-Dateien selbst. Sie
    // kommen **nur** aus dem Mirror (ADR-0016: ein Ordner liefert nur seine
    // eigenen Dateien) — ein Pfad, der ihn verlässt, wird nicht gelesen.
    const file = pageFileOf(input.source.rootDir, input.source.pagePath ?? "/");
    const html = readFileSync(file, "utf8");
    const rootReal = resolve(input.source.rootDir);
    const pageDir = dirname(resolve(file));
    const loadFile: RuntimeFileLoader = async (target) => {
      let path: string;
      try {
        path = decodeURIComponent(new URL(target).pathname);
      } catch {
        return null;
      }
      const relative = path.replace(/^\/+/, "");
      if (relative === "") return null;
      for (const candidate of [resolve(pageDir, relative), resolve(rootReal, relative)]) {
        if (!candidate.startsWith(rootReal)) continue;
        if (!existsSync(candidate) || !statSync(candidate).isFile()) continue;
        return readFileSync(candidate, "utf8");
      }
      return null;
    };
    const result = await buildPageRuntimePayload({
      html,
      // The mirror's own layout: a relative path of the page is resolved
      // against the page's folder.
      pageUrl: `https://mirror.invalid/${input.source.pagePath ?? "/"}`,
      loadFile,
      rewriteUrl: (url) => urlRewrites[url] ?? null,
      addressRewrites: urlRewrites,
      ...(baseUrl !== undefined ? { assetOrigin: baseUrl } : {}),
      maxBytes: RUNTIME_PAYLOAD_MAX_BYTES,
    });
    if (result.ok) {
      runtimePayloads.push({
        nodeKey: "",
        name: "Framer-Runtime",
        kind: "module",
        scope: "page",
        bundle: result.payload.bundle,
        bytes: result.payload.bytes,
        integrity: result.payload.integrity,
        sourcePath: result.detection.entry,
        license: { id: "unknown", note: "Framer-Runtime der importierten Seite" },
        adapter: "mount-export",
      });
    } else if (result.hasRuntime) {
      runtimeFindings.push({
        kind: "code-component",
        nodeKey: null,
        message: `Die Framer-Runtime des Mirrors ließ sich nicht als Payload bündeln: ${result.reason}`,
        evidence: input.source.rootDir,
        severity: "warn",
        suggestion:
          "Der Mirror muss die Runtime-Dateien enthalten und relative Pfade darauf verwenden.",
      });
    }
  }

  const payloads = [
    ...(input.source.kind === "mirror" ? extractPayloads({ document, rootDir: input.source.rootDir }) : []),
    ...runtimePayloads,
  ];
  const normalized = normalize(document, { mode: input.mode ?? "dna" });
  // Framer reuses node ids like `fi27` on every page and `--token-*` color
  // variables with the same token ids but different values per page. The bake
  // compiles one site-wide stylesheet, so imported pages must not share data
  // attributes or token custom properties; scope both by the page hash.
  const pageScope = ruleScopeOf(document.pages[0]?.path ?? "/");
  const nodeIdPrefix = `fi-${pageScope}-`;
  const mapped = mapDocument(document, normalized.rules, {
    mode: input.mode ?? "dna",
    nodeIdPrefix,
    tokenScope: pageScope,
  });
  const motion = mapFramerMotion(
    document,
    input.baseDurationMs === undefined ? {} : { baseDurationMs: input.baseDurationMs },
  );
  // A motion sample can name a folded node (a word inside a text link). It
  // still belongs to the page: the nearest mapped ancestor carries it. This
  // map is separate from `nodeIdByIrKey` so the node mapping stays untouched.
  const motionTargets = nearestMappedNodeByIrKey(document.pages[0]?.root, mapped.nodeIdByIrKey);
  for (const mapping of motion.mappings) {
    const editorNodeId = mapping.nodeKey === null ? undefined : motionTargets.get(mapping.nodeKey);
    if (editorNodeId === undefined) continue;
    const editorNode = mapped.document.nodes[editorNodeId];
    if (editorNode === undefined) continue;
    // One motion, one owner. A node that already carries a compiled appear rule
    // plays its reveal as CSS keyframes with the SOURCE's start state and the
    // SOURCE's timing. Adding a preset on top would start a second animation on
    // the same element (`gsap.from` with the preset's own offset), so the two
    // fight over opacity and transform — the one that starts last wins.
    if ((editorNode.classes ?? []).some((name) => name.includes("-appear-"))) continue;
    editorNode.motion = mapping.spec;
  }
  const motionFindings: IrFinding[] = [];
  for (const unresolved of motion.findings) {
    motionFindings.push({
      kind: "unsupported-declaration",
      nodeKey: unresolved.sample.nodeKey,
      message: "Framer-Interaktion nicht als Senify-Motion-Preset abbildbar.",
      evidence: unresolved.sample.raw,
      severity: "warn",
      suggestion: unresolved.reason,
    });
  }
  const report = buildFidelityReport(document, normalized, {
    ...mapped,
    findings: [...mapped.findings, ...motionFindings, ...runtimeFindings, ...captureFindings],
  }, motion, input.source.kind === "project"
    ? undefined
    : {
        path: capturePath,
        ...(captureFindings[0] !== undefined ? { fallbackReason: captureFindings[0].evidence } : {}),
      });
  if (input.source.kind === "project") {
    // The report must not claim an SSR read: this source is the project XML,
    // which carries structure and no timing (ADR-0028).
    report.steps[0] =
      "Quelle gelesen (Framer-Projekt-XML; Struktur ohne Zeitsteuerung, die Laufzeitwirkung bleibt beim Browser-Capture)";
  }
  if (input.output === "structure") {
    report.steps.push("Strukturausgabe gewählt; Runtime-Freiheit und vollständige Bearbeitbarkeit sind nicht geprüft.");
  }
  const byNodeKey = new Map(payloads.map((payload) => [payload.nodeKey, payload]));
  for (const node of Object.values(mapped.document.nodes)) {
    if (node.primitive !== "payload") continue;
    const key = node.props["framerNodeKey"];
    if (typeof key !== "string") continue;
    const payload = byNodeKey.get(key);
    if (payload === undefined) {
      node.props["label"] = "Platte · Framer-Island nicht gebündelt";
    } else {
      node.props["framerPayloadKey"] = payload.integrity;
      node.props["label"] = payload.name;
      const nodeId = Object.values(mapped.document.nodes).find((entry) =>
        entry.primitive === "payload" && entry.props["framerPayloadKey"] === payload.integrity,
      )?.id ?? null;
      report.resolutions.push({
        nodeKey: payload.nodeKey,
        nodeId,
        kind: "island",
        reason: "Framer-Code/Shader als self-contained Island-Payload gebündelt.",
        evidence: payload.sourcePath,
      });
    }
    delete node.props["framerNodeKey"];
  }
  // The runtime payload carries the whole page: a carrier of the `payload`
  // primitive stands at the root of the tree, and the release shows the
  // original page in its place (the renderer hides the structure where the
  // carrier stands — step 3 of the plan). The tree keeps the structure: it
  // stays the truth the editor works on.
  const pagePayload = payloads.find((payload) => payload.scope === "page");
  // The editable share of the page (step 7 of the 1:1 plan): what the editor
  // really edits. A page-level payload carries the whole page in the release,
  // so the honest number is 0 % editable there — the structure is a preview,
  // not what goes live. A page without a payload is edited in full.
  const pageNodes = Object.keys(mapped.document.nodes).length;
  const carrierNodes = pagePayload === undefined ? 0 : 1;
  report.editableShare = pagePayload === undefined
    ? { editable: 100, original: 0, nodes: pageNodes }
    : { editable: 0, original: 100, nodes: pageNodes - carrierNodes };
  // A structural tree can still contain unresolved components or partial
  // payloads. Do not claim a 100% editable release before those are assessed.
  if (input.output === "structure") delete report.editableShare;
  if (pagePayload !== undefined) {
    const root = mapped.document.nodes[mapped.document.rootNodeId];
    if (root !== undefined) {
      // The poster of a page-level carrier (ADR-0010 §7, mandatory on import):
      // the social image of the source. Without a poster the editor canvas has
      // nothing to show but the plate — and the plate is the LAST fallback, not
      // the default. The image is the source's own (og:image), so it shows what
      // the page shows and is not a guess.
      const posterUrl = document.pages[0]?.meta?.ogImage;
      const poster = posterUrl === undefined ? undefined : payloadPosterOf(document, posterUrl);
      const carrierId = "framer-runtime-payload";
      mapped.document.nodes[carrierId] = {
        id: carrierId,
        primitive: "payload",
        props: {
          framerPayloadKey: pagePayload.integrity,
          // The carrier stands for the whole page: the release renders it
          // instead of the structure.
          coversPage: true,
          label: "Original · Framer-Runtime",
          alt: document.pages[0]?.title ?? "Importierte Seite",
          ...(poster === undefined ? {} : { poster: { assetId: poster } }),
        },
        children: [],
      };
      // The carrier stands at the end of the tree: the canvas shows the
      // structure and, below it, the plate that names the payload. The
      // release renders the carrier INSTEAD of the structure (the renderer
      // decides that — see `renderTreeOf`).
      root.children = [...(root.children ?? []), carrierId];
    }
    report.resolutions.push({
      nodeKey: "",
      nodeId: "framer-runtime-payload",
      kind: "island",
      reason:
        "Die Framer-Runtime ist als Payload gebündelt: der Release zeigt die Originalseite, die Struktur bleibt im Baum.",
      evidence: pagePayload.sourcePath,
    });
    report.steps.push(
      `Framer-Runtime als Payload gebündelt (${Math.round(pagePayload.bytes / 1024)} KB) — der Release zeigt die Originalseite.`,
    );
  }
  if (payloads.length > 0) report.steps.push(`${payloads.length} Framer-Islands gebündelt und als Payload vorgemerkt`);
  // A localized page names its translations in the head, not in its body
  // (measured on framer.com/ja/, 02.11.2026): the alternates are the only
  // reliable way to reach them, so they seed the page discovery.
  const alternates = document.pages[0]?.alternates ?? [];
  if (alternates.length > 0) {
    const langs = alternates.map((alternate) => alternate.lang).join(", ");
    report.steps.push(
      `Lokalisierung: ${alternates.length} Sprachfassung(en) im Kopf der Seite gefunden (${langs}) — sie werden als eigene Seiten angeboten.`,
    );
  }
  return {
    document,
    normalized,
    mapped,
    report,
    assets: assetReport,
    payloads,
    breakpoints: siteBreakpointsOf(document.breakpoints),
    irHash: input.output === "structure" ? `${irHashOf(document)}:output:structure` : irHashOf(document),
    discoveredPages: discoverPagePaths(
      document.pages[0]?.root ?? ({ children: [], href: null } as never),
      document.pages[0]?.path ?? "/",
      undefined,
      alternates.map((alternate) => alternate.path),
    ),
  };
}

// The asset id the imported poster image got. The asset pipeline rewrites the
// IR's asset list (`localUrl`/`assetId`); a poster that is not in that list was
// not downloaded (a skipped asset run) — then the carrier stays without one and
// the plate says so.
function payloadPosterOf(
  document: { assets: { url: string; assetId?: string | null }[] },
  url: string,
): string | undefined {
  const asset = document.assets.find((entry) => entry.url === url);
  const assetId = asset?.assetId;
  return typeof assetId === "string" && assetId !== "" ? assetId : undefined;
}

/* ----------------------------------------------------------- idempotency */
// The stable fingerprint of an import result: source hash + mapped stats +
// finding kinds. `capturedAt` and asset storage ids are excluded on purpose —
// a second run over an unchanged source must land on the same fingerprint
// even though timestamps differ (plan S2.5, test compares two runs).
export function irHashOf(document: FramerIrDocument): string {
  const findingKinds = document.findings.map((finding) => finding.kind).join(",");
  const modules = document.pages.flatMap((page) => {
    const found: string[] = [];
    const visit = (node: typeof page.root): void => {
      if (node.codeModule !== undefined && node.codeModule !== null) found.push(`${node.key}:${node.codeModule.path}`);
      for (const child of node.children) visit(child);
    };
    visit(page.root);
    return found;
  }).join(",");
  const motion = document.motion
    .map((sample) => `${sample.library}:${sample.trigger}:${sample.nodeKey ?? ""}`)
    .join(",");
  return `ir1:${document.source.contentHash}:${document.pages.length}:${findingKinds}:${modules}:${motion}`;
}

export function compareRuns(
  first: ImportRun,
  second: ImportRun,
): { identical: boolean; irHash: string; changes: string[] } {
  const changes: string[] = [];
  if (first.irHash !== second.irHash) changes.push("irHash unterscheidet sich");
  if (first.normalized.stats.rules !== second.normalized.stats.rules) {
    changes.push(
      `Regelzahl ${first.normalized.stats.rules} → ${second.normalized.stats.rules}`,
    );
  }
  if (first.mapped.stats.nodes !== second.mapped.stats.nodes) {
    changes.push(`Knotenzahl ${first.mapped.stats.nodes} → ${second.mapped.stats.nodes}`);
  }
  if (first.report.score !== second.report.score) {
    changes.push(`Score ${first.report.score} → ${second.report.score}`);
  }
  return {
    identical:
      first.irHash === second.irHash &&
      first.normalized.stats.rules === second.normalized.stats.rules &&
      first.mapped.stats.nodes === second.mapped.stats.nodes &&
      first.report.score === second.report.score,
    irHash: second.irHash,
    changes,
  };
}

/* --------------------------------------------------- loop → marquee hint */

// The one measured loop form (S0/befund §4: ticker marquee, translateX,
// `iterations: null`) maps onto the `marquee` motion preset where the shape
// fits: a frame/list whose WAAPI sample is an endless horizontal translate.
// The mapping lands as a motion spec suggestion on the mapped node — the
// editor shows it, the human confirms it.
export function marqueeCandidates(document: FramerIrDocument): {
  nodeKey: string | null;
  preset: "marquee";
  params: Record<string, string | number | boolean>;
  reason: string;
}[] {
  const candidates: {
    nodeKey: string | null;
    preset: "marquee";
    params: Record<string, string | number | boolean>;
    reason: string;
  }[] = [];
  for (const sample of document.motion) {
    if (sample.library !== "waapi" || sample.trigger !== "time") continue;
    const name = typeof sample.params.name === "string" ? sample.params.name : "";
    const horizontal = /translate/i.test(name) || /ticker|marquee|slide/i.test(sample.nodeKey ?? name);
    if (!horizontal) continue;
    candidates.push({
      nodeKey: sample.nodeKey,
      preset: "marquee",
      params: { ...sample.params },
      reason: `Endlos-Loop (${sample.raw}) — das marquee-Preset bildet die Form ab`,
    });
  }
  return candidates;
}

/* ------------------------------------------------------------- re-exports */

export type { EditorDocument, StyleRule, ThemePatch, IrFinding, IrNode };



