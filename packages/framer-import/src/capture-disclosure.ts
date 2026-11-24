import type { FramerIrDocument, IrDisclosureItem, IrNode } from "./ir.ts";

type Identity = { key: string; tag: string; name: string | null; id: string | null; contextName: string | null };

export type DisclosureMeasurement = {
  triggerKey: string;
  triggerIdentity: Identity;
  panelKey: string | null;
  panelIdentity: Identity | null;
  trigger: string;
  items: IrDisclosureItem[];
};

type Candidate = Identity & { label: string };
type VisibleLink = { key: string | null; label: string; href: string; target: string | null };

const CANDIDATES = `(() => {
  const selector = '#main button, #main [role=button], #main [aria-expanded], #main [data-framer-name="Closed"], #main [data-framer-name="Open"], #main [data-framer-name*="Menu" i]';
  const out = [];
  const seen = new Set();
  for (const element of document.querySelectorAll(selector)) {
    const key = element.getAttribute('data-senify-ir-key');
    if (key === null || seen.has(key)) continue;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (rect.width < 8 || rect.height < 8 || rect.top >= 140 || style.visibility === 'hidden' || style.display === 'none') continue;
    const name = element.getAttribute('data-framer-name') || '';
    const expanded = element.hasAttribute('aria-expanded');
    if (!expanded && !/closed|open|menu/i.test(name) && rect.right <= window.innerWidth - 180) continue;
    const label = (element.getAttribute('aria-label') || element.textContent || name || 'Menü').trim().replace(/\\s+/g, ' ');
    let contextName = null;
    for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
      contextName = parent.getAttribute('data-framer-name');
      if (contextName !== null) break;
    }
    out.push({
      key,
      tag: element.tagName.toLowerCase(),
      name: name || null,
      id: element.id || null,
      contextName,
      label,
    });
    seen.add(key);
    if (out.length >= 12) break;
  }
  return out;
})()`;

const VISIBLE_LINKS = `(() => {
  const out = [];
  for (const link of document.querySelectorAll('#main a[href]')) {
    const rect = link.getBoundingClientRect();
    const style = getComputedStyle(link);
    if (rect.width <= 0 || rect.height <= 0 || style.visibility === 'hidden' || style.display === 'none') continue;
    out.push({
      key: link.getAttribute('data-senify-ir-key'),
      label: (link.textContent || '').trim().replace(/\\s+/g, ' '),
      href: link.getAttribute('href') || '',
      target: link.getAttribute('target'),
    });
  }
  return out;
})()`;

const signature = (link: VisibleLink): string => `${link.key ?? ""}|${link.label}|${link.href}`;

function normalizeHref(href: string, baseUrl: string): string {
  if (href === "") return "";
  try {
    const base = new URL(baseUrl);
    const resolved = new URL(href, base);
    return resolved.origin === base.origin ? `${resolved.pathname}${resolved.search}${resolved.hash}` : resolved.href;
  } catch {
    return href;
  }
}

export async function measureDisclosures(page: import("playwright").Page, baseUrl: string): Promise<DisclosureMeasurement[]> {
  await page.evaluate("typeof window.senifyStampKeys === 'function' ? window.senifyStampKeys() : 0");
  try {
    const candidates = (await page.evaluate(CANDIDATES)) as Candidate[];
    if (candidates.length === 0) return [];
    await page.evaluate("document.addEventListener('click', (event) => event.preventDefault(), true)");
    for (const candidate of candidates) {
      try {
        const before = (await page.evaluate(VISIBLE_LINKS)) as VisibleLink[];
        const known = new Set(before.map(signature));
        const trigger = page.locator(`[data-senify-ir-key="${candidate.key}"]`).first();
        await trigger.click({ timeout: 1_500, noWaitAfter: true });
        await page.waitForTimeout(600);
        const after = (await page.evaluate(VISIBLE_LINKS)) as VisibleLink[];
        const neueLinks = after.filter((link) => !known.has(signature(link)));
        if (neueLinks.length === 0) {
          await trigger.click({ timeout: 1_500, noWaitAfter: true }).catch(() => undefined);
          await page.waitForTimeout(150);
          continue;
        }
        const firstLink = neueLinks[0];
        const panelRead = firstLink === undefined ? { panelIdentity: null as Identity | null, links: neueLinks } : await page.evaluate(`(() => {
          const wanted = ${JSON.stringify(firstLink)};
          const link = [...document.querySelectorAll('a[href]')].find((element) =>
            (element.textContent || '').trim().replace(/\\s+/g, ' ') === wanted.label &&
            (element.getAttribute('href') || '') === wanted.href
          );
          if (link === undefined) return { panelIdentity: null, links: [] };
          let current = link.parentElement;
          let panel = null;
          let navFallback = null;
          while (current !== null) {
            const name = current.getAttribute('data-framer-name') || '';
            if (/menu|nav/i.test(name)) {
              panel = current;
              break;
            }
            if (navFallback === null && current.tagName.toLowerCase() === 'nav') navFallback = current;
            current = current.parentElement;
          }
          const panelElement = panel ?? navFallback;
          if (panelElement === null) return { panelIdentity: null, links: [] };
          let contextName = null;
          for (let parent = panelElement.parentElement; parent !== null; parent = parent.parentElement) {
            contextName = parent.getAttribute('data-framer-name');
            if (contextName !== null) break;
          }
          const panelIdentity = {
            key: panelElement.getAttribute('data-senify-ir-key') || '',
            tag: panelElement.tagName.toLowerCase(),
            name: panelElement.getAttribute('data-framer-name') || null,
            id: panelElement.id || null,
            contextName,
          };
          const links = [];
          for (const item of panelElement.querySelectorAll('a[href]')) {
            const rect = item.getBoundingClientRect();
            const style = getComputedStyle(item);
            if (rect.width <= 0 || rect.height <= 0 || style.visibility === 'hidden' || style.display === 'none') continue;
            links.push({
              key: item.getAttribute('data-senify-ir-key'),
              label: (item.textContent || '').trim().replace(/\\s+/g, ' '),
              href: item.getAttribute('href') || '',
              target: item.getAttribute('target'),
            });
          }
          return { panelIdentity, links };
        })()`) as { panelIdentity: Identity | null; links: VisibleLink[] };
        const panelIdentity = panelRead.panelIdentity;
        const panelKey = panelIdentity?.key || null;
        const panelLinks = panelRead.links;
        const label = /^(closed|open)$/i.test(candidate.label) ? "Menü" : candidate.label || "Menü";
        return [{
          triggerKey: candidate.key,
          triggerIdentity: {
            key: candidate.key,
            tag: candidate.tag,
            name: candidate.name,
            id: candidate.id,
            contextName: candidate.contextName,
          },
          panelKey,
          panelIdentity,
          trigger: label,
          items: panelLinks.map((link) => ({
            label: link.label,
            href: normalizeHref(link.href, baseUrl),
            target: link.target,
          })),
        }];
      } catch {
        // Ein nicht klickbarer oder navigierender Kandidat ist kein Menü-Beleg.
      }
    }
    return [];
  } finally {
    await page.evaluate("typeof window.senifyUnstampKeys === 'function' ? window.senifyUnstampKeys() : 0").catch(() => undefined);
  }
}

export function mergeDisclosureMeasurements(document: FramerIrDocument, measurements: DisclosureMeasurement[]): number {
  if (measurements.length === 0) return 0;
  const byKey = new Map<string, IrNode>();
  const parent = new Map<string, string>();
  const nodes: IrNode[] = [];
  const walk = (node: IrNode, parentKey: string | null): void => {
    byKey.set(node.key, node);
    nodes.push(node);
    if (parentKey !== null) parent.set(node.key, parentKey);
    for (const child of node.children) walk(child, node.key);
  };
  for (const page of document.pages) walk(page.root, null);
  const contextNameOf = (node: IrNode): string | null => {
    let current = parent.get(node.key);
    while (current !== undefined) {
      const ancestor = byKey.get(current);
      if (ancestor?.name !== null && ancestor?.name !== undefined) return ancestor.name;
      current = parent.get(current);
    }
    return null;
  };
  const findIdentity = (identity: Identity): IrNode | undefined => {
    let candidates = nodes.filter((node) => identity.id !== null
      ? node.htmlId === identity.id
      : identity.name !== null && node.name === identity.name && node.tag === identity.tag);
    if (identity.contextName !== null) {
      const exact = candidates.filter((node) => contextNameOf(node) === identity.contextName);
      if (exact.length > 0) candidates = exact;
    }
    candidates.sort((a, b) => {
      const score = (node: IrNode): number => {
        let current: IrNode | undefined = node;
        while (current !== undefined) {
          if (current.visibleOn?.includes("mobile") === true) return 0;
          if (current.visibleOn?.includes("tablet") === true) return 2;
          current = current.key === "" ? undefined : byKey.get(parent.get(current.key) ?? "");
        }
        return 1;
      };
      return score(a) - score(b);
    });
    return candidates[0];
  };
  let mapped = 0;
  for (const measurement of measurements) {
    const trigger = findIdentity(measurement.triggerIdentity) ?? (measurement.triggerIdentity.name === null && measurement.triggerIdentity.id === null ? byKey.get(measurement.triggerKey) : undefined);
    const panel = measurement.panelIdentity === null || measurement.panelIdentity.key === ""
      ? undefined
      : findIdentity(measurement.panelIdentity) ?? (measurement.panelIdentity.name === null && measurement.panelIdentity.id === null ? byKey.get(measurement.panelKey ?? "") : undefined);
    let panelContainsTrigger = false;
    if (panel !== undefined) {
      let current = parent.get(trigger?.key ?? "");
      while (current !== undefined) {
        if (current === panel.key) {
          panelContainsTrigger = true;
          break;
        }
        current = parent.get(current);
      }
    }
    if (trigger === undefined || panelContainsTrigger || measurement.items.length === 0) {
      document.findings.push({
        kind: "disclosure-untested",
        nodeKey: trigger?.key ?? null,
        message: "Klick-Menü gefunden, aber Trigger, Panel oder Linkzuordnung sind nicht eindeutig genug für ein natives Disclosure.",
        evidence: `${measurement.trigger} · ${measurement.items.length} gemessene Menüpunkte · Trigger ${measurement.triggerIdentity.name ?? "?"}/${measurement.triggerIdentity.tag}/${measurement.triggerIdentity.contextName ?? "?"}`,
        severity: "warn",
        suggestion: "Menüstruktur im Editor prüfen; der Zustand wird nicht als automatisch bestanden gewertet.",
      });
      continue;
    }
    trigger.kind = "menu-disclosure";
    trigger.trigger = measurement.trigger;
    trigger.items = measurement.items;
    if (panel !== undefined) panel.visibleOn = [];
    document.findings.push({
      kind: "disclosure-mapped",
      nodeKey: trigger.key,
      message: "Klick-Menü als natives Disclosure ohne JavaScript übernommen.",
      evidence: `${measurement.trigger} · ${measurement.items.length} Menüpunkte · ${panel === undefined ? "Panel nur zur Laufzeit" : `Panel ${panel.key}`}`,
      severity: "info",
      suggestion: "Trigger und Menüpunkte im Editor bei Bedarf anpassen.",
    });
    mapped += 1;
  }
  return mapped;
}
