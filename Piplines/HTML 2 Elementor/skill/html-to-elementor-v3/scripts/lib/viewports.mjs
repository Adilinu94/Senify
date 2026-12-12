// Zentrale Ansichten-Quelle fuer die Pipeline (Capture, Generator-Check,
// Messung). Die Breiten stehen in project.json unter `viewports` und gelten
// fuer alle drei Schritte gleich. Fehlt der Eintrag, gilt der Standard
// 1440/820/390 (Capture-Standard). Abweichende CLI-Angaben werden vom
// Aufrufer als Warnung gemeldet, nicht still ueberschrieben.
//
// Framer-Hinweis: Framer wechselt seine ssr-varianten bei ~810px.
// 820px ist die Tablet-Ansicht, 1024px faellt in die Desktop-Variante.
// Wer mit 1024px misst, vergleicht Desktop-Quelle mit Desktop-Ziel und
// sieht die Tablet-Abweichung nicht (Servora-Befund, 12.12.2026).
export const DEFAULT_VIEWPORTS = [
  {label: 'desktop', width: 1440, height: 1000},
  {label: 'tablet', width: 820, height: 1000},
  {label: 'mobile', width: 390, height: 844},
];

export function viewportsFromProject(project) {
  const raw = project?.viewports;
  if (!Array.isArray(raw) || !raw.length) return DEFAULT_VIEWPORTS.map(v => ({...v}));
  const out = [];
  for (const v of raw) {
    const width = Number(v?.width);
    const height = Number(v?.height) || 1000;
    const label = String(v?.label || '').trim() || labelForWidth(width);
    if (!width || width <= 0) continue;
    out.push({label, width, height});
  }
  return out.length ? out : DEFAULT_VIEWPORTS.map(v => ({...v}));
}

export function labelForWidth(width) {
  if (width >= 1200) return 'desktop';
  if (width >= 700) return 'tablet';
  return 'mobile';
}

export function viewportsString(viewports) {
  return viewports.map(v => `${v.width}x${v.height}`).join(',');
}

export function warnIfMismatch(viewports, cliWidths) {
  if (!cliWidths || !cliWidths.length) return null;
  const wanted = viewports.map(v => v.width);
  const got = cliWidths.map(Number).filter(Boolean).sort((a, b) => a - b);
  const sorted = [...wanted].sort((a, b) => a - b);
  if (got.length === sorted.length && got.every((w, i) => w === sorted[i])) return null;
  return `Ansichten-Abweichung: Projekt-Ansichten [${sorted.join(', ')}] vs uebergeben [${got.join(', ')}] - Projekt-Ansichten gelten.`;
}
