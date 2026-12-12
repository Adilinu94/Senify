import { readFileSync, writeFileSync } from "node:fs";
// Replace hide_* settings (stripped/invalid via Document::save in E4) with
// Elementor's own responsive-visibility CSS classes, which live in the
// css_classes setting (survives the Novamira ability validation).
const HASH_TO_CLASS = [
  ["hidden-72rtr7", "elementor-hidden-desktop"],
  ["hidden-10cxdd5", "elementor-hidden-tablet"],
  ["hidden-1o2r2bv", "elementor-hidden-mobile"],
];
const path = "G:/Senify/Piplines/HTML 2 Elementor/projects/chocolate-html/gen2/applied-1986.json";
const data = JSON.parse(readFileSync(path, "utf8"));
let patched = 0, stripped = 0;
const walk = (nodes) => {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (!n?.settings) { if (Array.isArray(n?.elements)) walk(n.elements); continue; }
    for (const k of ["hide_desktop", "hide_tablet", "hide_mobile"]) {
      if (n.settings[k] !== undefined) { delete n.settings[k]; stripped++; }
    }
    const cls = String(n.settings.css_classes || "");
    if (/(^|\s)ssr-variant(\s|$)/.test(cls)) {
      let classes = cls.split(/\s+/).filter(Boolean);
      for (const [hash, ec] of HASH_TO_CLASS) {
        if (new RegExp("(^|\\s)" + hash + "(\\s|$)").test(cls) && !classes.includes(ec)) {
          classes.push(ec);
          patched++;
        }
      }
      n.settings.css_classes = classes.join(" ");
    }
    if (Array.isArray(n?.elements)) walk(n.elements);
  }
};
walk(data);
writeFileSync(path, JSON.stringify(data));
console.log("elementor-hidden classes added:", patched, "| hide_* keys stripped:", stripped);
