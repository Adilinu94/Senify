// Widget markup: the one description of what a primitive renders (Phase 1).
//
// The catalog (`catalog.ts`) says which primitives exist and which controls
// they carry; the compiler (`css/`) says what their values mean in CSS. What
// was missing until now is the third leg: the *markup*. This module is it —
// and it is the only one.
//
// Both render paths read the same description: the editor canvas mounts the
// registry's `SectionTree` (React) into the frame, the bake mounts the very
// same `SectionTree` through `Section.astro`. The registry's primitive
// components turn an `ElementSpec` into React elements; nothing else knows a
// tag name. A primitive is therefore never a special case in a component —
// it is a catalog entry plus this description.
//
// The description is plain data (no DOM, no React), so it is unit-testable,
// and it stays neutral: no `--ed-*` token, no editor skin. The skin lives on
// the editor chrome, never on the content (see the design rule in `ui-plan.md`).

import { PROP_MAPPINGS, STYLE_PROPERTIES } from "./css/properties.ts";
import { compileCss } from "./css/compile.ts";
import type { CssNode } from "./css/compile.ts";
import { PRIMITIVES, getPrimitive } from "./catalog.ts";
import { CASCADE_LAYER } from "./css/cascade.ts";
import type { Control, PrimitiveDefinition, PropValue } from "./types.ts";
import { isSafeHref, sanitizeInlineHtml } from "./inline-html.ts";
import { sanitizeSvgMarkup } from "./svg-markup.ts";
import { isWidgetPrimitive, widgetPrimitive } from "./widgets.ts";
import { DOM_WIDGET_CSS, renderDomWidget } from "./dom-widgets.ts";

// A source address (`https://…`) instead of a stored asset id. The Framer import
// writes one when the download of a picture failed; the markup renders it as the
// image source itself.
const ABSOLUTE_ADDRESS = /^(?:https?:)?\/\//i;

// ---------------------------------------------------------------------------
// Element description
// ---------------------------------------------------------------------------

// Attribute names are written the way React wants them (`strokeWidth`,
// `playsInline`): React is the one renderer of both paths, so a second casing
// would only create a second truth. `data-*` attributes are spelled as in HTML.
export type MarkupAttrs = Record<string, string | number | boolean | undefined>;

export type ElementSpec = {
  tag: string;
  classes?: readonly string[];
  attrs?: MarkupAttrs;
  // Fixed children, rendered first.
  children?: readonly ElementSpec[];
  // Where the node's own children (or the named slot) go: after `children`,
  // before `text`.
  childrenSlot?: "children" | string;
  // Rendered last (after `children` and the slot content).
  text?: string;
  // Sanitized inline markup that is the element's whole content (`body`). The
  // string has already passed `sanitizeInlineHtml`; a renderer sets it as the
  // element's inner HTML and renders nothing else into the element.
  html?: string;
  // The element that carries `data-node-id` / `data-widget` for this node.
  root?: boolean;
};

const CLASS_PREFIX = "w-";

export function primitiveClass(primitive: string): string {
  return `${CLASS_PREFIX}${primitive}`;
}

function modifier(primitive: string, value: string): string {
  return `${primitiveClass(primitive)}--${value}`;
}

// ---------------------------------------------------------------------------
// Value access
// ---------------------------------------------------------------------------

function value(props: Record<string, PropValue>, key: string): PropValue | undefined {
  const found = props[key];
  return found === undefined || found === null ? undefined : found;
}

function text(props: Record<string, PropValue>, key: string): string {
  const found = value(props, key);
  return typeof found === "string" ? found : typeof found === "number" ? String(found) : "";
}

// A link control holds a plain URL string (catalog controls) or the shared
// `{ url, newTab }` link value (what imports and sections write). Both mean the
// same; a `{ pageId }` link is resolved elsewhere and has no URL here.
// An asset prop carries either the plain id (what the editor's media library
// writes) or the shared `{ assetId }` form (what imports and the section
// components write — the catalog allows both, `controls.ts` `matchesValueType`).
// Both name the same asset, and `resolveAsset` reads the object form, so the
// markup has to know both. Without this an imported image rendered without a
// `src`: `text()` returns "" for an object, so `data-asset` never appeared and
// the delivery lookup never ran.
function assetOf(props: Record<string, PropValue>, key: string): string {
  const found = value(props, key);
  if (typeof found === "string") return found;
  if (typeof found === "object" && found !== null && !Array.isArray(found)) {
    const assetId = (found as Record<string, PropValue>)["assetId"];
    if (typeof assetId === "string") return assetId;
  }
  return "";
}

function linkOf(props: Record<string, PropValue>, key: string): { href: string; newTab: boolean } {
  const found = value(props, key);
  if (typeof found === "string") return { href: found.trim(), newTab: false };
  if (typeof found === "object" && found !== null && !Array.isArray(found)) {
    const record = found as Record<string, PropValue>;
    return {
      href: typeof record["url"] === "string" ? record["url"].trim() : "",
      newTab: record["newTab"] === true,
    };
  }
  return { href: "", newTab: false };
}

function flag(props: Record<string, PropValue>, key: string, fallback = false): boolean {
  const found = value(props, key);
  return typeof found === "boolean" ? found : fallback;
}

function choice(
  props: Record<string, PropValue>,
  key: string,
  fallback: string,
): string {
  const found = value(props, key);
  return typeof found === "string" && found !== "" ? found : fallback;
}

function list(props: Record<string, PropValue>, key: string): Record<string, PropValue>[] {
  const found = value(props, key);
  if (!Array.isArray(found)) return [];
  return found.filter(
    (entry): entry is Record<string, PropValue> =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry),
  );
}

// Serialisiert die Control-Werte eines Widgets als JSON für das data-props-Attribut.
// Media-Refs (assetId) bleiben IDs — der gemeinsame Registry-Renderer löst sie
// unmittelbar vor dem Attribut auf (`primitives.tsx`, resolveWidgetProps).
function widgetProps(primitive: string, props: Record<string, PropValue>): Record<string, PropValue> {
  const def = widgetPrimitive(primitive);
  const out: Record<string, PropValue> = {};
  for (const control of def?.controls ?? []) {
    const found = props[control.key];
    out[control.key] = found === undefined || found === null ? control.default : found;
  }
  return out;
}

function widgetPropsJson(primitive: string, props: Record<string, PropValue>): string {
  return JSON.stringify(widgetProps(primitive, props));
}

// Das erste Bild des ersten Media-Repeaters — der Poster, der ohne JS und bei
// einem Mount-Fehler stehen bleibt. Asset-IDs werden im Registry-Renderer über
// `data-asset` aufgelöst; direkte URLs gehen als `src` durch.
function widgetPoster(primitive: string, props: Record<string, PropValue>): string {
  const control = widgetPrimitive(primitive)?.controls.find(
    (entry) => entry.kind === "repeater" && entry.fields?.some((field) => field.kind === "media"),
  );
  const mediaKey = control?.fields?.find((field) => field.kind === "media")?.key;
  if (control === undefined || mediaKey === undefined) return "";
  const entries = props[control.key];
  if (!Array.isArray(entries)) return "";
  const first = entries[0];
  if (typeof first !== "object" || first === null || Array.isArray(first)) return "";
  const media = (first as Record<string, PropValue>)[mediaKey];
  if (typeof media === "string") return media;
  if (typeof media === "object" && media !== null && !Array.isArray(media)) {
    const record = media as Record<string, PropValue>;
    if (typeof record["assetId"] === "string") return record["assetId"];
    if (typeof record["src"] === "string") return record["src"];
    if (typeof record["url"] === "string") return record["url"];
  }
  return "";
}

// ---------------------------------------------------------------------------
// Per-primitive markup
// ---------------------------------------------------------------------------

const HEADING_LEVELS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const FRAME_TAGS = new Set([
  "div",
  "section",
  "nav",
  "header",
  "footer",
  "main",
  "aside",
]);

const INPUT_TAGS: Record<string, string> = {
  text: "text",
  email: "email",
  tel: "tel",
  number: "number",
  date: "date",
  password: "password",
};

function root(tag: string, classes: readonly string[], attrs?: MarkupAttrs): ElementSpec {
  return { tag, classes, attrs, root: true };
}

function containerRoot(
  tag: string,
  classes: readonly string[],
  attrs?: MarkupAttrs,
  children?: readonly ElementSpec[],
): ElementSpec {
  return { tag, classes, attrs, children, childrenSlot: "children", root: true };
}

function describeOne(primitive: string, props: Record<string, PropValue>): ElementSpec {
  switch (primitive) {
    // Layout ----------------------------------------------------------------
    case "root":
      return containerRoot("div", [primitiveClass("root")]);

    case "frame": {
      const semantic = choice(props, "semantic", "div");
      const tag = FRAME_TAGS.has(semantic) ? semantic : "div";
      const display = choice(props, "display", "block");
      const classes = [primitiveClass("frame"), modifier("frame", display)];
      // A linked frame is an anchor: the Framer card/logo wrapper shape. An
      // unsafe target is not rendered as a link at all.
      const target = linkOf(props, "link");
      if (target.href !== "" && isSafeHref(target.href)) {
        const newTab = flag(props, "newTab") || target.newTab;
        return containerRoot("a", classes, {
          href: target.href,
          ...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {}),
        });
      }
      return containerRoot(tag, classes);
    }

    case "section":
      return containerRoot("section", [
        primitiveClass("section"),
        modifier("section", choice(props, "contentWidth", "regular")),
        modifier("section", choice(props, "align", "left")),
      ]);

    case "grid":
      return containerRoot("div", [primitiveClass("grid")]);

    case "column":
      return containerRoot("div", [primitiveClass("column")]);

    // Basis -----------------------------------------------------------------
    case "heading": {
      const level = choice(props, "level", "h2");
      const tag = HEADING_LEVELS.has(level) ? level : "h2";
      const eyebrow = text(props, "eyebrow");
      const children: ElementSpec[] =
        eyebrow === "" ? [] : [{ tag: "span", classes: [modifier("heading", "eyebrow")], text: eyebrow }];
      // A safe target wraps the text in an anchor inside the heading (the level
      // stays the heading's); an empty or unsafe one renders no link at all.
      const target = linkOf(props, "link");
      if (target.href !== "" && isSafeHref(target.href)) {
        const newTab = flag(props, "newTab") || target.newTab;
        children.push({
          tag: "a",
          classes: [modifier("heading", "link")],
          attrs: {
            href: target.href,
            ...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {}),
          },
          text: text(props, "text"),
        });
        return { tag, classes: [primitiveClass("heading")], children, root: true };
      }
      return { tag, classes: [primitiveClass("heading")], children, text: text(props, "text"), root: true };
    }

    case "text":
      return { tag: "p", classes: [primitiveClass("text")], text: text(props, "text"), root: true };

    case "body": {
      // The author's inline markup is rendered through the allow-list
      // sanitizer (`inline-html.ts`); plain text passes through unchanged.
      const dropCap = flag(props, "dropCap");
      return {
        tag: "div",
        classes: [primitiveClass("body"), ...(dropCap ? [modifier("body", "drop-cap")] : [])],
        html: sanitizeInlineHtml(text(props, "html")),
        root: true,
      };
    }

    case "button": {
      const target = linkOf(props, "link");
      return {
        tag: "a",
        classes: [
          primitiveClass("button"),
          modifier("button", choice(props, "variant", "solid")),
          modifier("button", choice(props, "size", "md")),
        ],
        attrs: {
          href: target.href !== "" && isSafeHref(target.href) ? target.href : "#",
          ...(target.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {}),
        },
        text: text(props, "label"),
        root: true,
      };
    }

    case "link": {
      const target = linkOf(props, "link");
      const newTab = flag(props, "newTab") || target.newTab;
      const html = text(props, "html");
      return {
        tag: "a",
        classes: [primitiveClass("link")],
        attrs: {
          href: target.href !== "" && isSafeHref(target.href) ? target.href : "#",
          ...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {}),
        },
        ...(html !== ""
          ? { html: sanitizeInlineHtml(html) }
          : { text: text(props, "label") }),
        root: true,
      };
    }

    case "list": {
      const ordered = flag(props, "ordered");
      return containerRoot(ordered ? "ol" : "ul", [
        primitiveClass("list"),
        modifier("list", choice(props, "marker", ordered ? "decimal" : "disc")),
      ]);
    }

    // Media -----------------------------------------------------------------
    case "image": {
      const asset = assetOf(props, "asset");
      const alt = text(props, "alt");
      const source = text(props, "src");
      // An absolute address is a picture of its own (the import writes it when
      // the download of a source picture failed), not a library id: prefixing it
      // with `/assets/` built `/assets/https://…`, which 404s — measured on the
      // origin import, 14.11.2026.
      const address = ABSOLUTE_ADDRESS.test(asset);
      // An image without a source gets NO `src` attribute. `src=""` makes the
      // browser request the page itself and log a warning for every such node
      // (measured on the fluffy import, 14.11.2026: three placeholder images,
      // two warnings). The box stays, the empty image stays quiet.
      return root("img", [primitiveClass("image")], {
        src:
          source !== ""
            ? source
            : asset === ""
              ? undefined
              : address
                ? asset
                : `/assets/${asset}`,
        alt,
        "data-asset": asset === "" || address ? undefined : asset,
      });
    }

    case "video": {
      const url = text(props, "url");
      const provider = choice(props, "provider", "file");
      if (provider !== "file") {
        return root("iframe", [primitiveClass("video"), modifier("video", provider)], {
          src: url,
          title: "Video",
          allowFullScreen: true,
        });
      }
      const poster = text(props, "poster");
      return root("video", [primitiveClass("video")], {
        src: url,
        controls: flag(props, "showControls", true),
        autoplay: flag(props, "autoplay"),
        loop: flag(props, "loop"),
        muted: flag(props, "muted", true),
        playsInline: true,
        poster: poster === "" ? undefined : poster,
      });
    }

    case "icon": {
      const size = typeof value(props, "size") === "number" ? (value(props, "size") as number) : 24;
      const stroke =
        typeof value(props, "strokeWidth") === "number"
          ? (value(props, "strokeWidth") as number)
          : 1.5;
      // A graphic of its own (an import's logo, a pasted pictogram) is drawn as
      // it brings its fills and strokes: the line defaults below would put a
      // stroke around a filled shape. The markup passes the allow-list
      // sanitizer (`svg-markup.ts`) before it reaches the element.
      const graphic = sanitizeSvgMarkup(text(props, "svg"));
      if (graphic !== undefined) {
        return {
          tag: "svg",
          classes: [primitiveClass("icon")],
          attrs: {
            ...graphic.attrs,
            width: size,
            height: size,
            "data-name": text(props, "name") || "symbol",
            "aria-hidden": "true",
          },
          html: graphic.html,
          root: true,
        };
      }
      return {
        tag: "svg",
        classes: [primitiveClass("icon")],
        attrs: {
          viewBox: "0 0 24 24",
          width: size,
          height: size,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: stroke,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "data-name": text(props, "name") || "symbol",
          "aria-hidden": "true",
        },
        children: text(props, "name") === "plus"
          ? [{ tag: "path", attrs: { d: "M 3.75 12 H 20.25 M 12 3.75 V 20.25" } }]
          : [{ tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } }],
        root: true,
      };
    }

    // Formular --------------------------------------------------------------
    case "input": {
      const inputType = choice(props, "inputType", "text");
      const name = text(props, "name");
      const label = text(props, "label");
      const required = flag(props, "required");
      const common = { name, required, "data-input-type": inputType };
      const control: ElementSpec =
        inputType === "textarea"
          ? { tag: "textarea", classes: [modifier("input", "control")], attrs: { ...common, placeholder: text(props, "placeholder") || undefined } }
          : {
              tag: "input",
              classes: [modifier("input", "control")],
              attrs: {
                ...common,
                type: INPUT_TAGS[inputType] ?? "text",
                placeholder: text(props, "placeholder") || undefined,
              },
            };
      return {
        tag: "label",
        classes: [primitiveClass("input"), "w-field"],
        children: [
          { tag: "span", classes: ["w-field__label"], text: label },
          control,
        ],
        root: true,
      };
    }

    case "select": {
      const options = list(props, "options");
      const selected = typeof props["selected"] === "string" ? props["selected"] : "";
      const optionSpecs: ElementSpec[] = options.map((option, index) => {
        const value = typeof option.value === "string" ? option.value : "";
        // The native select marks one option: the measured `selected` value,
        // else the first option (Ticket 03).
        const markSelected = selected === "" ? index === 0 : value === selected;
        return {
          tag: "option",
          attrs: { value, ...(markSelected ? { selected: true } : {}) },
          text: typeof option.label === "string" ? option.label : "",
        };
      });
      return {
        tag: "label",
        classes: [primitiveClass("select"), "w-field"],
        children: [
          { tag: "span", classes: ["w-field__label"], text: text(props, "label") },
          {
            tag: "select",
            classes: [modifier("select", "control")],
            attrs: { name: text(props, "name"), required: flag(props, "required") },
            children: optionSpecs,
          },
        ],
        root: true,
      };
    }

    case "menu-disclosure": {
      const trigger = text(props, "trigger");
      const items = list(props, "items");
      const itemSpecs: ElementSpec[] = items.map((item) => {
        const href = typeof item.href === "string" ? item.href.trim() : "";
        const newTab = item.target === "_blank";
        return {
          tag: "li",
          classes: ["w-menu-disclosure__item"],
          children: [{
            tag: "a",
            classes: ["w-menu-disclosure__item-link"],
            attrs: {
              ...(href !== "" && isSafeHref(href) ? { href } : {}),
              ...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {}),
            },
            text: typeof item.label === "string" ? item.label : "",
          }],
        };
      });
      return {
        tag: "details",
        classes: [primitiveClass("menu-disclosure")],
        children: [
          { tag: "summary", classes: ["w-menu-disclosure__trigger"], text: trigger },
          { tag: "ul", classes: ["w-menu-disclosure__items"], children: itemSpecs },
        ],
        root: true,
      };
    }

    case "checkbox":
      return {
        tag: "label",
        classes: [primitiveClass("checkbox")],
        children: [
          {
            tag: "input",
            attrs: {
              type: "checkbox",
              name: text(props, "name"),
              checked: flag(props, "checked"),
              required: flag(props, "required"),
            },
          },
          { tag: "span", classes: ["w-checkbox__label"], text: text(props, "label") },
        ],
        root: true,
      };

    case "submit":
      return {
        tag: "button",
        classes: [
          primitiveClass("submit"),
          modifier("submit", choice(props, "variant", "solid")),
          modifier("submit", choice(props, "size", "md")),
        ],
        attrs: { type: "submit" },
        text: text(props, "label"),
        root: true,
      };

    // Erweitert -------------------------------------------------------------
    case "table": {
      const columns = list(props, "columns");
      const rows = list(props, "rows");
      const head: ElementSpec = {
        tag: "thead",
        children: [
          {
            tag: "tr",
            children: columns.map((column) => ({
              tag: "th",
              text: typeof column.header === "string" ? column.header : "",
            })),
          },
        ],
      };
      const body: ElementSpec = {
        tag: "tbody",
        children: rows.map((row) => {
          const cells = (typeof row.values === "string" ? row.values : "")
            .split(",")
            .map((cell) => cell.trim());
          const label = typeof row.label === "string" ? row.label : "";
          const rowCells: ElementSpec[] = cells.map((cell) => ({ tag: "td", text: cell }));
          if (label !== "") {
            rowCells.unshift({ tag: "th", classes: ["w-table__row-label"], text: label });
          }
          return { tag: "tr", children: rowCells };
        }),
      };
      return {
        tag: "table",
        classes: [
          primitiveClass("table"),
          ...(flag(props, "striped", true) ? [modifier("table", "striped")] : []),
          ...(flag(props, "bordered", true) ? [modifier("table", "bordered")] : []),
        ],
        children: [head, body],
        root: true,
      };
    }

    case "accordion":
      return {
        tag: "details",
        classes: [primitiveClass("accordion")],
        attrs: { open: flag(props, "open") },
        children: [
          {
            tag: "summary",
            classes: [modifier("accordion", "summary")],
            text: text(props, "summary"),
          },
        ],
        childrenSlot: "children",
        root: true,
      };

    case "divider": {
      const style = choice(props, "style", "line");
      if (style === "space") {
        return root("div", [primitiveClass("divider"), modifier("divider", "space")], {
          "aria-hidden": "true",
        });
      }
      return root("hr", [primitiveClass("divider"), modifier("divider", style)]);
    }

    case "embed":
      return root(
        "iframe",
        [primitiveClass("embed"), modifier("embed", choice(props, "provider", "iframe"))],
        {
          src: text(props, "url"),
          title: text(props, "title") || "Einbettung",
          loading: "lazy",
          allowFullScreen: true,
        },
      );

    case "collection":
      return {
        tag: "div",
        classes: [primitiveClass("collection")],
        childrenSlot: "item",
        root: true,
      };

    // Imported foreign code (ADR-0010): the carrier renders its poster, the
    // mount stage and the plate. The island script of the bake replaces the
    // stage's content and flips `data-payload-state`; in the editor nothing
    // loads (never any foreign code in the canvas), so poster or plate stands.
    case "payload": {
      const payloadId = text(props, "payloadId");
      // The poster is an asset, not an address: it carries the same
      // `{ assetId }` form an imported image carries.
      const poster = assetOf(props, "poster");
      const label = text(props, "label");
      const alt = text(props, "alt");
      const hasPayload = payloadId !== "";
      const hasPoster = poster !== "";
      // A carrier that stands for the whole page (the Framer runtime): the
      // release renders it instead of the structure.
      const coversPage = props["coversPage"] === true;
      // ADR-0026: the way back to the structure tree. A switched-off carrier
      // must not mount and must not contribute a pixel. It is `off` from the
      // bake on, and it draws neither poster nor stage — the lazy poster alone
      // grew the page by 1.080 px while scrolling.
      const active = props["active"] !== false;
      return {
        tag: "div",
        classes: [primitiveClass("payload")],
        attrs: {
          "data-island": hasPayload && active ? "payload" : undefined,
          "data-payload-id": hasPayload ? payloadId : undefined,
          "data-payload-poster": hasPoster ? "1" : "0",
          "data-payload-covers-page": coversPage && active ? "1" : undefined,
          // Without a payload the plate *is* the rendering (nothing to fall
          // back from). With one the stage waits for the module: the poster
          // stands until it mounted, the plate only if the load failed. An
          // inactive carrier says `off` and stays out of the layout.
          "data-payload-state": !active ? "off" : hasPayload ? "pending" : "plate",
          role: "group",
          "aria-label": label !== "" ? label : alt !== "" ? alt : "Fremd-Code",
        },
        children: [
          // A carrier that stands for the whole page does not draw a plate: when
          // its payload is missing, the bake drops the carrier entirely and the
          // structure stands (see `renderTreeOf`). A plate under a complete page
          // would only add height (measured +96 px) and a label nobody needs.
          // The poster and the stage stay: the poster is the first fallback of
          // ADR-0010 §7, the stage is where the module mounts. An inactive
          // carrier draws neither (ADR-0026).
          ...(hasPoster && active
            ? [
                {
                  tag: "img",
                  classes: [modifier("payload", "poster")],
                  attrs: { "data-asset": poster, alt: alt !== "" ? alt : label },
                },
              ]
            : []),
          ...(active
            ? [
                {
                  tag: "div",
                  classes: [modifier("payload", "stage")],
                  attrs: { "data-payload-stage": "" },
                },
              ]
            : []),
          ...(!coversPage
            ? [
                {
                  tag: "div",
                  classes: [modifier("payload", "plate")],
                  text: hasPayload
                    ? label !== ""
                      ? `${label} — der Fremd-Code ließ sich nicht laden`
                      : "Fremd-Code ließ sich nicht laden"
                    : "Kein Payload hinterlegt — die Stelle bleibt leer",
                },
              ]
            : []),
        ],
        root: true,
      };
    }

    default: {
      if (isWidgetPrimitive(primitive)) {
        const definition = widgetPrimitive(primitive);
        // DOM-Widget (ADR-0038): Der Inhalt steht als gerendertes HTML im Host,
        // damit Bake und Design-Canvas ihn ohne JavaScript zeigen. Der Kern
        // schreibt beim Mount dasselbe HTML erneut; `renderDomWidget` escaped
        // alle Props und prüft Links, deshalb ist `html` hier sicher.
        if (definition?.dom === true) {
          return {
            tag: "div",
            classes: [primitiveClass(primitive)],
            attrs: {
              "data-island": "widget",
              "data-widget-type": primitive,
              "data-props": widgetPropsJson(primitive, props),
              "data-widget-state": "pending",
              "data-widget-eager": "true",
            },
            html: renderDomWidget(primitive, widgetProps(primitive, props)),
            root: true,
          };
        }
        const poster = widgetPoster(primitive, props);
        const posterAttrs =
          poster === ""
            ? undefined
            : /^(?:data:|blob:|https?:|\/)/.test(poster)
              ? { src: poster, alt: "" }
              : { "data-asset": poster, alt: "" };
        // Nur Bild-Widgets zeigen den Bilder-Hinweis; ein Shader-Hintergrund
        // (wave-background) hat keine Bilder und bleibt bis zum Mount leer.
        const hasMedia =
          definition?.controls.some(
            (c) => c.kind === "media" || c.kind === "repeater" || c.valueType === "asset",
          ) ?? false;
        return {
          tag: "div",
          classes: [primitiveClass(primitive)],
          attrs: {
            "data-island": "widget",
            "data-widget-type": primitive,
            "data-props": widgetPropsJson(primitive, props),
            "data-widget-state": "pending",
            role: "img",
            "aria-label": definition?.name ?? primitive,
          },
          children: [
            ...(posterAttrs === undefined
              ? [
                  {
                    tag: "div",
                    classes: [modifier(primitive, "plate")],
                    text: hasMedia ? "Keine Bilder hinterlegt" : "",
                  },
                ]
              : [{ tag: "img", classes: [modifier(primitive, "poster")], attrs: posterAttrs }]),
            { tag: "canvas", classes: [modifier(primitive, "canvas")], attrs: { "data-widget-canvas": "" } },
          ],
          root: true,
        };
      }
      // Unknown or legacy section type: not part of the catalog. The caller
      // falls back to the section components.
      return { tag: "div", classes: [], root: true };
    }
  }
}

// `describePrimitive` returns `undefined` for a node the catalog does not know
// (an existing section type of the running registry). Callers then take the
// section render path, so a migrated v1 tree keeps rendering.
export function describePrimitive(
  primitive: string,
  props: Record<string, PropValue> = {},
): ElementSpec | undefined {
  const definition = getPrimitive(primitive);
  if (definition === undefined || definition.legacy === true) return undefined;
  const spec = describeOne(primitive, props);
  // An anchor id (`#kontakt`) on the root element of any primitive.
  const anchor = text(props, "anchorId");
  return /^[A-Za-z][A-Za-z0-9_:.-]{0,127}$/.test(anchor)
    ? { ...spec, attrs: { ...spec.attrs, id: anchor } }
    : spec;
}

export function isCatalogPrimitive(primitive: string): boolean {
  const definition = getPrimitive(primitive);
  return definition !== undefined && definition.legacy !== true;
}

// ---------------------------------------------------------------------------
// Widget defaults (the weakest stage of the cascade)
// ---------------------------------------------------------------------------

// The values a fresh node carries: every control default that reaches CSS.
// A control without a default, or with an empty one, contributes nothing.
export function defaultValuesOf(primitive: string): Record<string, PropValue> {
  const definition = getPrimitive(primitive);
  if (definition === undefined || definition.legacy === true) return {};
  const values: Record<string, PropValue> = {};
  for (const control of definition.controls) {
    const fallback = control.default;
    if (fallback === undefined || fallback === null || fallback === "") continue;
    values[control.key] = fallback;
  }
  return values;
}

// Text controls whose default identifies something (a field name in a form post,
// the collection a list reads) rather than shows something. Two fresh inputs
// must not both be named "feld", and "sammlung" points at a collection that may
// not exist, so these stay empty on insert.
const IDENTIFIER_TEXT_KEYS: ReadonlySet<string> = new Set(["name", "source", "lang"]);

// The props a freshly inserted building block starts with: the catalog's visible
// text (a heading says "Neue Überschrift", a button "Knopf"), so the canvas shows
// the block at once. Only text and textarea controls count; style values and
// selects are resolved by the cascade and the inspector, not stored.
export function insertPropsOf(primitive: string): Record<string, PropValue> {
  const definition = getPrimitive(primitive);
  if (definition === undefined || definition.legacy === true) return {};
  const values: Record<string, PropValue> = {};
  for (const control of definition.controls) {
    if (control.kind !== "text" && control.kind !== "textarea") continue;
    if (IDENTIFIER_TEXT_KEYS.has(control.key)) continue;
    if (typeof control.default !== "string" || control.default === "") continue;
    values[control.key] = control.default;
  }
  return values;
}

// The properties a control default can reach, so a default that is not a style
// value (a tag name, a level, a label) never enters the defaults bag.
function reachesCss(primitive: string, control: Control): boolean {
  const mapping = PROP_MAPPINGS.find(
    (entry) => entry.prop === control.key && entry.onlyPrimitives?.includes(primitive) === true,
  );
  if (mapping !== undefined) return true;
  if (PROP_MAPPINGS.some((entry) => entry.prop === control.key && entry.onlyPrimitives !== undefined)) {
    return false;
  }
  return STYLE_PROPERTIES.some((entry) => entry.prop === control.key);
}

export function cssDefaultValuesOf(primitive: string): Record<string, PropValue> {
  const definition = getPrimitive(primitive);
  if (definition === undefined) return {};
  const all = defaultValuesOf(primitive);
  const values: Record<string, PropValue> = {};
  for (const control of definition.controls) {
    if (!reachesCss(primitive, control)) continue;
    const fallback = all[control.key];
    if (fallback === undefined) continue;
    values[control.key] = fallback;
  }
  return values;
}

// The neutral reset of element defaults (user-agent styles, not design values).
// The catalog cannot express "no margin" or "no pointer cursor": that is not a
// design decision, it is the removal of a browser default. Everything here
// inherits from the page (`currentColor`, `font: inherit`), so no colour or
// type value is invented and no second palette comes into being. Order matters:
// the compiled defaults of the catalog follow and win on equal specificity.
export const PRIMITIVE_RESET: Readonly<Record<string, readonly string[]>> = {
  frame: [],
  section: [],
  // A container whose whole catalogue value is "how many columns, how wide the
  // gap" has to lay out as a grid: without it `grid-template-columns` would sit
  // on a block box and the columns value would be inert. Not a design value —
  // the removal of a browser default, like the `display: flex` of `input`.
  grid: ["display: grid;"],
  column: [],
  heading: ["margin: 0;", "font: inherit;"],
  text: ["margin: 0;"],
  body: ["margin: 0;", "white-space: pre-line;"],
  button: [
    "display: inline-flex;",
    "align-items: center;",
    "justify-content: center;",
    "gap: 0.5rem;",
    "border: 1px solid currentColor;",
    "background: transparent;",
    "color: inherit;",
    "font: inherit;",
    "padding: 0.55rem 1.1rem;",
    "text-decoration: none;",
    "cursor: pointer;",
  ],
  link: ["color: inherit;"],
  list: ["margin: 0;", "padding-inline-start: 1.25rem;"],
  image: ["display: block;", "max-width: 100%;"],
  video: ["display: block;", "max-width: 100%;"],
  icon: ["display: block;", "flex: none;"],
  input: ["display: flex;", "flex-direction: column;", "gap: 0.35rem;"],
  select: ["display: flex;", "flex-direction: column;", "gap: 0.35rem;"],
  checkbox: ["display: inline-flex;", "align-items: center;", "gap: 0.4rem;"],
  submit: [
    "display: inline-flex;",
    "align-items: center;",
    "justify-content: center;",
    "border: 1px solid currentColor;",
    "background: transparent;",
    "color: inherit;",
    "font: inherit;",
    "padding: 0.55rem 1.1rem;",
    "cursor: pointer;",
  ],
  table: ["width: 100%;", "border-collapse: collapse;"],
  accordion: ["display: block;"],
  "menu-disclosure": ["display: block;"],
  divider: ["border-width: 0;"],
  embed: ["display: block;", "max-width: 100%;", "border: 0;"],
  collection: ["display: grid;", "gap: 1rem;"],
  payload: ["display: block;", "position: relative;"],
};

// The elements a primitive builds itself, spelled as the markup writes them.
// The key is the full selector, so a part can reach into a modifier.
const PART_RESET: Readonly<Record<string, readonly string[]>> = {
  // The payload carrier (ADR-0010): the poster stands until the module
  // mounted, the plate only when there is nothing to mount. The stage is the
  // mount target and carries the content the module puts there.
  ".w-payload--poster": ["display: block;", "width: 100%;", "height: auto;"],
  '.w-payload[data-payload-state="mounted"] .w-payload--poster': ["display: none;"],
  '.w-payload[data-payload-state="plate"] .w-payload--poster': ["display: none;"],
  // A carrier that is switched OFF (ADR-0026: the author wants the editable
  // structure tree) must contribute nothing at all. Measured on `rare-works`:
  // the poster is a lazy <img> without a height, the page was 17.508 px, and at
  // scrollY 17.000 the poster loaded and grew to 1.080 px. The carrier started
  // at 0 px and ended at 1.080 px — the page grew by exactly that. The switch
  // now takes the whole carrier out of the flow, poster included.
  '.w-payload[data-payload-state="off"]': ["display: none;"],
  ".w-payload--stage": ["display: block;"],
  ".w-payload--plate": ["display: none;"],
  '.w-payload[data-payload-state="plate"] .w-payload--plate': ["display: block;"],
  ".w-field__label": ["font-weight: 600;"],
  ".w-input--control, .w-select--control": [
    "border: 1px solid currentColor;",
    "background: transparent;",
    "color: inherit;",
    "font: inherit;",
    "padding: 0.5rem 0.65rem;",
  ],
  ".w-table--striped tbody tr:nth-child(even)": [
    "background: var(--table-stripe-color, transparent);",
  ],
  ".w-table--bordered th, .w-table--bordered td": [
    "border: 1px solid currentColor;",
    "padding: 0.4rem 0.6rem;",
    "text-align: left;",
  ],
  ".w-accordion--summary": ["cursor: pointer;"],
  // The anchor inside a linked heading takes the heading's type and colour; the
  // heading's own style is what the author sets.
  ".w-heading--link": ["color: inherit;", "font: inherit;"],
  // The widget host is a canvas frame: the poster gives it height before the
  // module mounts, the canvas covers it afterwards. The poster keeps its box
  // after the mount (`visibility`, not `display`), so the height does not
  // collapse when the canvas takes over.
  ".w-ribbon-gallery": ["position: relative;", "display: block;", "min-height: 320px;"],
  ".w-ribbon-gallery--poster": ["display: block;", "width: 100%;", "height: auto;"],
  ".w-ribbon-gallery--plate": [
    "display: flex;",
    "align-items: center;",
    "justify-content: center;",
    "min-height: 320px;",
    "padding: 1rem;",
  ],
  '.w-ribbon-gallery[data-widget-ready="1"] .w-ribbon-gallery--plate': ["display: none;"],
  '.w-ribbon-gallery[data-widget-state="mounted"] .w-ribbon-gallery--poster': ["visibility: hidden;"],
  ".w-ribbon-gallery--canvas": [
    "position: absolute;",
    "inset: 0;",
    "width: 100%;",
    "height: 100%;",
    "display: block;",
  ],
  // Shader-Hintergrund: schwarze Box bis zum Mount, dann deckt der Canvas sie.
  // Kein Bilder-Hinweis; die Plate bleibt leer und verschwindet nach dem Mount.
  ".w-wave-background": [
    "position: relative;",
    "display: block;",
    "min-height: 320px;",
    "background: #000;",
    "overflow: hidden;",
    "z-index: -1;",
    "pointer-events: none;",
  ],
  ".w-wave-background--plate": [
    "display: flex;",
    "align-items: center;",
    "justify-content: center;",
    "min-height: 320px;",
  ],
  '.w-wave-background[data-widget-state="mounted"] .w-wave-background--plate': ["display: none;"],
  ".w-wave-background--canvas": [
    "position: absolute;",
    "inset: 0;",
    "width: 100%;",
    "height: 100%;",
    "display: block;",
  ],
};

export function primitiveResetCss(): string {
  const blocks: string[] = [];
  for (const [primitive, declarations] of Object.entries(PRIMITIVE_RESET)) {
    if (declarations.length === 0) continue;
    blocks.push(
      `.${primitiveClass(primitive)} {\n${declarations.map((line) => `  ${line}`).join("\n")}\n}`,
    );
  }
  for (const [selector, declarations] of Object.entries(PART_RESET)) {
    blocks.push(`${selector} {\n${declarations.map((line) => `  ${line}`).join("\n")}\n}`);
  }
  // DOM-Widgets (ADR-0038): volle Regeln inklusive Media Queries; sie stehen
  // wie die übrigen Reset-Regeln in der authored layer.
  blocks.push(DOM_WIDGET_CSS.trim());
  return blocks.join("\n\n");
}

function baseCssNodes(): CssNode[] {
  return PRIMITIVES.filter((definition) => definition.type !== "root").map((definition) => ({
    id: primitiveClass(definition.type),
    primitive: definition.type,
    props: cssDefaultValuesOf(definition.type),
  }));
}

function indentBlock(text: string): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? line : `  ${line}`))
    .join("\n");
}

function buildPrimitiveBaseCss(): string {
  const compiled = compileCss(
    { nodes: baseCssNodes() },
    {
      layer: CASCADE_LAYER,
      includeDefaults: true,
      selectorFor: (id) => `.${id}`,
    },
  );
  // One authored layer, the reset first, then the catalog defaults: the
  // weakest stage of the cascade decision (O1) and the same string on both
  // sides (canvas frame and baked page).
  const reset = `@layer ${CASCADE_LAYER} {\n${indentBlock(primitiveResetCss())}\n}`;
  return `${reset}\n\n${compiled}`.trim();
}

// The stylesheet every page with catalog primitives carries: the widget
// defaults, in the authored layer, before the node rules. Computed once.
export const PRIMITIVE_BASE_CSS = buildPrimitiveBaseCss();

// The class the markup puts on the root element of a primitive node.
export function primitiveRootClasses(spec: ElementSpec): string[] {
  return [...(spec.classes ?? [])];
}

export function primitiveDefinitions(): readonly PrimitiveDefinition[] {
  return PRIMITIVES;
}
