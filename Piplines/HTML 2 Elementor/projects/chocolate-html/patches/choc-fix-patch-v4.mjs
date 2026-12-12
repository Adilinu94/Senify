import { readFileSync, writeFileSync } from "node:fs";
const path = "G:/Senify/Piplines/HTML 2 Elementor/projects/chocolate-html/gen2/applied-1986.json";
const data = JSON.parse(readFileSync(path, "utf8"));
let stats = { images: 0, svgs: 0, eyebrow: 0, marquee: 0 };
const ICON_PARENT = "048cf08";
const walk = (nodes, parentId = null) => {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    const s = n?.settings;
    if (s) {
      if (n.widgetType === "image" && !s.width) {
        s.width = { unit: "%", size: 100 };
        stats.images++;
      }
      if (n.widgetType === "wpghr-inline-svg" && parentId === ICON_PARENT && typeof s.svg_code === "string" && !/width\s*:/.test(s.svg_code)) {
        s.svg_code = s.svg_code.replace(/<svg(\s[^>]*)?>/i, (m0, attrs) => `<svg${attrs || ""} style="width:48px;height:48px">`);
        stats.svgs++;
      }
      if (n.id === "81164e6") {
        for (const k of ["width", "width_tablet", "width_mobile"]) {
          if (s[k]) s[k] = { unit: "px", size: 280 };
        }
        stats.eyebrow++;
      }
      if (n.id === "10b7a4b" && typeof s.editor === "string" && s.editor.includes("<li")) {
        let ed = s.editor;
        ed = ed
          .replace(/<li(\s[^>]*)?>/gi, '<li$1 style="display:flex;align-items:center">')
          .replace(/<img(\s[^>]*)>/gi, (m0, attrs) => (/\bstyle="/i.test(attrs) ? m0 : `<img${attrs} style="height:24px;width:auto">`));
        if (!/<ul[\s>]/i.test(ed)) ed = `<ul style="display:flex;flex-wrap:wrap;gap:20px 36px;align-items:center;list-style:none;margin:0;padding:0">${ed}</ul>`;
        s.editor = ed;
        stats.marquee++;
      }
    }
    if (Array.isArray(n?.elements)) walk(n.elements, n.id);
  }
};
walk(data);
writeFileSync(path, JSON.stringify(data));
console.log(JSON.stringify(stats));
