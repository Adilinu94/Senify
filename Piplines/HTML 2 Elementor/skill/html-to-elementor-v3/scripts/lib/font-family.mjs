// Gemeinsame Aufloesung von CSS-font-family-Angaben, auch fuer verschachtelte
// Framer/CSS-Var-Ketten wie
//   var(--framer-font-family-preview,var(--framer-font-family,Inter, sans-serif)).
// Ein einfacher split(',') wuerde mitten in der var()-Klammer trennen und einen
// abgeschnittenen Namen ("var(--framer-font-family-preview") als Schriftfamilie
// fuehren. Token-Extraktion und Preflight nutzen diese Hilfen gemeinsam.

// Erkennt rohe/unaufgeloeste Var-Ketten oder die kaputten Praefix-Reste aus alter
// Extraktion ("var(--framer-font-family-preview"), die keine registrierbare Schrift sind.
export function isVariableFontChain(value) {
  const s = String(value ?? '').trim();
  return /^var\s*\(/i.test(s) || /^var--/i.test(s) || /var\(\s*--/i.test(s);
}

// Entfernt die var(--name, ...)- und var(--name)-Fragmente einer Kette so weit, dass
// die konkrete Fallback-Liste uebrig bleibt, und gibt den ersten Familiennamen
// zurueck. Liefert null, wenn keine verwertbare konkrete Familie uebrig bleibt
// (reine unaufgeloeste Var-Kette ohne Fallback).
export function resolveFontFamily(value) {
  let s = String(value ?? '').trim();
  if (!s) return null;

  if (/var\(/i.test(s) || /^var--/i.test(s)) {
    // var(--token, fallback...)-Einleitungen (mit Komma/Fallback) wiederholt entfernen,
    // bis keine weiteren mehr uebrig sind. Bei verschachtelten Framer-Ketten liegen die
    // oeffnenden Fragmente direkt nacheinander und werden pro Durchlauf alle entfernt.
    let prev;
    do {
      prev = s;
      s = s.replace(/var\(\s*--[\w-]+\s*,/gi, '');
    } while (s !== prev);

    // var(--token) ohne Fallback, unbalancierte Reste wie "var(--token" und Klammern.
    s = s
      .replace(/var\(\s*--[\w-]+\s*\)/gi, '')
      .replace(/var\(\s*--[\w-]*/gi, '')
      .replace(/[()]/g, ' ');
  }

  s = s.replace(/['"]/g, ' ').replace(/\s+/g, ' ').trim();
  const first = s.split(',')[0].replace(/\)+$/g, '').trim();
  return first || null;
}
