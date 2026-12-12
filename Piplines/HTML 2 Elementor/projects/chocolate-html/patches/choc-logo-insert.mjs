import { readFileSync, writeFileSync } from "node:fs";
const path = "G:/Senify/Piplines/HTML 2 Elementor/projects/chocolate-html/gen2/applied-1986.json";
const data = JSON.parse(readFileSync(path, "utf8"));
const markSvg =
  '<svg viewBox="0 0 28 28"><rect width="28" height="28" rx="4" fill="#fafaf9"/>' +
  '<path d="M5.016 6.068 L0.664 8.059 C0.184 8.278 0.184 8.634 0.664 8.853 L3.692 7.384 C3.784 7.342 8.335 7.522 8.335 7.522 L15.857 0 L8.427 7.564 L0 0 L5.185 6.037 C5.123 6.037 5.016 6.068 5.016 6.068Z" fill="#0f0e0d" transform="translate(5.89,9.07)"/></svg>';
const zeroPad = { unit: "px", top: "0", right: "0", bottom: "0", left: "0", isLinked: true };
const logoBox = {
  id: "a57a001",
  elType: "container",
  isInner: true,
  settings: {
    content_width: "full",
    container_type: "flex",
    flex_direction: "row",
    flex_align_items: "center",
    flex_wrap: "nowrap",
    flex_gap: { unit: "px", row: "6", column: "6", isLinked: true },
    padding: zeroPad,
    margin: { ...zeroPad },
  },
  elements: [
    {
      id: "a57a002",
      elType: "widget",
      widgetType: "wpghr-inline-svg",
      settings: {
        source: "code",
        svg_code: markSvg,
        svg_alt: "",
        _element_width: "initial",
        _element_custom_width: { unit: "px", size: 28 },
        wpghr_extra_svg_height: { unit: "px", size: 28 },
      },
      elements: [],
    },
    {
      id: "a57a003",
      elType: "widget",
      widgetType: "heading",
      settings: {
        title: "Astra",
        header_size: "h3",
        typography_typography: "custom",
        typography_font_family: "Inter",
        typography_font_size: { unit: "px", size: 25 },
        typography_font_weight: "400",
        typography_text_transform: "none",
        title_color: "#fafaf9",
      },
      elements: [],
    },
  ],
};
let done = false;
const walk = (nodes) => {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (n.id === "85f2ef9") {
      if (!n.elements.some((c) => c.id === "a57a001")) n.elements.unshift(logoBox);
      n.settings.flex_justify_content = "space-between";
      n.settings.flex_align_items = "center";
      n.settings.padding = { unit: "px", top: "12", right: "48", bottom: "12", left: "48", isLinked: false };
      n.settings._offset_x = { unit: "px", size: 0 };
      done = true;
    }
    if (Array.isArray(n.elements)) walk(n.elements);
  }
};
walk(data);
if (!done) { console.error("85f2ef9 not found"); process.exit(1); }
writeFileSync(path, JSON.stringify(data));
console.log("logo inserted into 85f2ef9");
