import { readFileSync, writeFileSync } from "node:fs";
// Fix v3 (Geo): Root auf column/stretch; volle Breiten als % statt px1440/custom-100;
// Wrapper d6b5915 (Haupt-Container aller Sections) auf 100% statt 1200px.
const path = "G:/Senify/Piplines/HTML 2 Elementor/projects/chocolate-html/gen2/applied-1986.json";
const data = JSON.parse(readFileSync(path, "utf8"));
let stats = { rootFixed: 0, widthPct: 0, wrapperFixed: 0 };
const walk = (nodes) => {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    const s = n?.settings;
    if (s && n.elType === "container") {
      const w = s.width;
      if (w && ((w.unit === "custom" && Number(w.size) === 100) || (w.unit === "px" && Number(w.size) === 1440))) {
        s.width = { unit: "%", size: 100 }; stats.widthPct++;
      }
      if (n.id === "d6b5915") { s.width = { unit: "%", size: 100 }; s.align_items = "stretch"; stats.wrapperFixed++; }
    }
    if (Array.isArray(n?.elements)) walk(n.elements);
  }
};
walk(data);
const root = data[0];
if (root?.settings) {
  root.settings.flex_direction = "column";
  root.settings.align_items = "stretch";
  stats.rootFixed++;
}
writeFileSync(path, JSON.stringify(data));
console.log(JSON.stringify(stats));
