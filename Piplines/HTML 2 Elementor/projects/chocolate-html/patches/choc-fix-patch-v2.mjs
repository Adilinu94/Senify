import { readFileSync, writeFileSync } from "node:fs";
// Runde-20-Fixpatch auf applied-1986.json (agent-assisted Apply-Korrekturen):
// 1) Container: background_background=classic (sonst keine BG-CSS-Emission)
// 2) Dimensions-Werte numerisch (Generator emittierte "8px" im size/top-Feld -> CSS "8pxpx")
// 3) Nav-Menues: Linkfarbe/Typo aus Source (color_menu_item, menu_typography_*)
// 4) Varianten-Gruppen (benachbarte ssr-variant-Siblings, gleiche Signatur):
//    nur die desktop-sichtbare (ohne hidden-72rtr7) behalten
// 5) Logo-Marquee-Texteditor: ul/li Inline-Flex (statische Reihe statt Vertikalliste)
const path = "G:/Senify/Piplines/HTML 2 Elementor/projects/chocolate-html/gen2/applied-1986.json";
const data = JSON.parse(readFileSync(path, "utf8"));
let stats = { bgClassic: 0, dimsFixed: 0, navs: 0, variantsDropped: 0, marqueePatched: 0 };

const NUM_RE = /^(-?\d+(?:\.\d+)?)(px|em|rem|%|vw|vh)?$/;
const fixDims = (obj) => {
  if (!obj || typeof obj !== "object") return;
  if (typeof obj.unit === "string") {
    for (const k of ["size", "top", "right", "bottom", "left"]) {
      const v = obj[k];
      if (typeof v === "string") {
        const m = v.trim().match(NUM_RE);
        if (m) { const num = parseFloat(m[1]); if (String(num) !== v) { obj[k] = num; stats.dimsFixed++; } }
      }
    }
  }
  for (const v of Object.values(obj)) if (v && typeof v === "object") fixDims(v);
};

const firstText = (n) => {
  if (!n || typeof n !== "object") return "";
  const s = n.settings || {};
  if (n.widgetType === "heading" && s.title) return String(s.title).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  if (n.widgetType === "text-editor" && s.editor) return String(s.editor).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  for (const c of n.elements || []) { const t = firstText(c); if (t) return t; }
  return "";
};

const walk = (nodes) => {
  if (!Array.isArray(nodes)) return;
  // Varianten-Gruppierung auf dieser Ebene
  for (let i = 0; i < nodes.length; i++) {
    const group = [nodes[i]];
    const sig = firstText(nodes[i]);
    if (sig.length < 8) continue;
    if (!/(^|\s)ssr-variant(\s|$)/.test(String(nodes[i]?.settings?.css_classes || ""))) continue;
    let j = i + 1;
    while (j < nodes.length) {
      const cls = String(nodes[j]?.settings?.css_classes || "");
      if (!/(^|\s)ssr-variant(\s|$)/.test(cls) || firstText(nodes[j]) !== sig) break;
      group.push(nodes[j]); j++;
    }
    if (group.length > 1) {
      const keepIdx = group.findIndex((g) => !/(^|\s)hidden-72rtr7(\s|$)/.test(String(g.settings?.css_classes || "")));
      const keep = keepIdx >= 0 ? group[keepIdx] : group[0];
      for (let d = group.length - 1; d >= 0; d--) {
        if (group[d] !== keep) { nodes.splice(i + d, 1); stats.variantsDropped++; }
      }
      i = nodes.indexOf(keep);
    }
  }
  for (const n of nodes) {
    const s = n?.settings;
    if (s) {
      fixDims(s);
      if (n.elType === "container" && (s.background_color || s.background_image) && !s.background_background) {
        s.background_background = "classic"; stats.bgClassic++;
      }
      if (n.widgetType === "nav-menu") {
        s.color_menu_item = "#fafaf9";
        s.pointer_color_menu_item_hover = "#fafaf9";
        s.pointer_color_menu_item_active = "#fafaf9";
        s.menu_typography_typography = "custom";
        s.menu_typography_font_family = "Inter";
        s.menu_typography_font_size = { unit: "px", size: 15.86 };
        s.menu_typography_font_weight = "400";
        stats.navs++;
      }
      if (n.widgetType === "text-editor" && typeof s.editor === "string" && s.editor.includes("3Portals")) {
        s.editor = s.editor
          .replace(/<ul([^>]*)>/i, '<ul$1 style="display:flex;flex-wrap:wrap;gap:20px 36px;align-items:center;list-style:none;margin:0;padding:0">')
          .replace(/<li([^>]*)>/gi, '<li$1 style="display:flex;align-items:center;gap:8px">')
          .replace(/<img([^>]*)>/gi, (m0, attrs) => /style="/i.test(attrs) ? m0 : `<img${attrs} style="height:22px;width:auto">`);
        stats.marqueePatched++;
      }
    }
    if (Array.isArray(n?.elements)) walk(n.elements);
  }
};
walk(data);
writeFileSync(path, JSON.stringify(data));
console.log(JSON.stringify(stats));
