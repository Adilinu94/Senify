# SEO-Automatik — Verbesserungen, die der Generator in die Elementor-Seite einbaut

Prinzip: SEO ist kein nachträglicher Handgriff, sondern eine Generator-Regel mit Gate. Wo ein SEO-Plugin (Yoast/Rank Math) aktiv ist, schreibt die Pipeline in dessen Felder; ist keines aktiv, erzeugt sie die Vorschläge als Report + optional Schema-Ausgabe per WPCode (benannte Ausnahme). Welche Meta-Felder die installierte Plugin-Version tatsächlich nutzt, wird im Preflight gegen das Live-Schema geprüft — keine Feldnamen aus dem Gedächtnis hartcodieren.

## 1. Semantik aus dem Inventar übernehmen (keine Verschlechterung)

- **Ein H1 pro Seite**, Heading-Reihenfolge ohne Sprünge (H1→H2→H3 …). Der Generator validiert die Hierarchie aus dem Baum und meldet Verstöße mit Inventar-Index; er „korrigiert“ nie still — eine falsche Hierarchie in der Vorlage wird als Befund mit Korrekturvorschlag (Tag am nativen Heading/Text-Editor-Regler) in den Report geschrieben und im Apply als `header_size` gesetzt.
- Container mit `html_tag` aus der Vorlage (`header/nav/main/article/section/footer`); `div`-Layouts ohne Semantik bleiben `div`, werden aber als fehlende Landmarke gemeldet, wenn die Vorlage Landmarks nutzt.
- Listen bleiben Listen (`icon-list`/Text-Editor-`<ul>`), Tabellen behalten `<th>`/Tabellenkopf; Adressen als Bot-lesbarer Text (kein Bildtext).
- GSAP-Splits dürfen Screenreader-Text nicht verändern (WP GSAP Motion setzt `aria:'auto'`; im QA-Check verifizieren, dass der sichtbare Text = DOM-Text bleibt).

## 2. Bilder (Generator-Regeln)

- Jedes `image`-Widget bekommt **Alt-Text**: Priorität (1) `alt` aus dem Inventar, (2) Dateiname humanisiert („golfplatz-luftaufnahme-01.jpg“ → „Golfplatz Luftaufnahme 01“), (3) umgebende Bildunterschrift. Dekorative Bilder explizit `alt=""` + Rolle im Report, nie leerer Alt-Text ohne Entscheidung.
- Titel-Attribut nur, wenn die Vorlage ihn führt. Dateinamen mit Keyword-Kontext werden bei der Medienübernahme **beibehalten** (keine kryptischen Upload-Namen); kryptische Namen werden als SEO-Posten gemeldet statt umbenannt (URL-Stabilität).
- Technische Basis des Builders: Breite/Höhe am Attachment (CLS-Schutz), Lazy-Loading für Nicht-Hero-Bilder (Elementor-/WP-Standard), Hero-Bild ohne Lazy + ausreichende Auflösung (kein Thumbnail, das den Ausschnitt unscharf macht — Skill `verification.md`).

## 3. Links und Anker

- Linktexte deskriptiv: Verbotene Floskeln („hier klicken“, „mehr erfahren“ ohne Kontext) werden im Generator als Posten gelistet; Vorschlag aus dem Ziel-Heading der Unterseite.
- Interne Anker (`#…`) müssen auf existierende Section-IDs zielen — Generator prüft gegen die erzeugten Element-_element_ids und meldet tote Anker.
- Externe Links: `target`/ `rel` nur übernehmen, wenn die Vorlage sie setzt; kein pauschales `nofollow`.

## 4. Meta und Social (pro Seite automatisch vorschlagen, im Apply schreiben)

- **Meta-Titel:** `<H1 oder Seitentitel> | <Site-Name>` aus Kit-Site-Name; Länge 50–60 Zeichen als Warnschwelle im Report.
- **Meta-Beschreibung:** 140–160 Zeichen aus H1 + erstem Absatz (gekürzt an Wortgrenze), aus der Vorlage übernommen, wenn dort vorhanden.
- Wo das SEO-Plugin Felder bietet (Preflight!), in diese schreiben (Yoast-Konvention: Postmeta `_yoast_wpseo_title`/`_yoast_wpseo_metadesc`/`_yoast_wpseo_focuskw`; Rank Math analog `rank_math_title`/`rank_math_description`/`rank_math_focus_keyword` — **vor dem Schreiben gegen die installierte Version verifizieren** und den tatsächlich geschriebenen Wert zurücklesen).
- **Open Graph/Twitter:** Bild = Hero-/Beitragsbild (Attachment-ID), Titel/Beschreibung wie oben; canonical URL = regulärer Permalink der Seite (Basis-URL der Zielinstallation, kein `/index.php`- oder Vorschau-Link).
- Fokus-Keyword: aus H1 ableiten (Kernphrase), als Vorschlag im Report; wird nicht geraten, wenn H1 nur Markenname ist.

## 5. Strukturierte Daten (Schema.org)

Automatisch erkannt und vorgeschlagen (JSON-LD, validiert auf Pflichtfelder vor Ausgabe):

| Muster in der Seite | Schema | Pflichtfelder-Check |
|---|---|---|
| FAQ-Akkordeon (Frage/Antwort-Paare) | `FAQPage` + `Question`/`acceptedAnswer` | jede Frage mit Antwort; Antworten als Plain-Text |
| Adresse + Öffnungszeiten + Kontaktdaten (Footer/Kontakt) | `LocalBusiness` (spezifischer Typ, z. B. `SportsActivityLocation` nur bei Beleg) | Name, Adresse, Telefon; URL |
| Artikel-Seiten (Blog) | `BlogPosting`/`Article` über SEO-Plugin/Theme — Pipeline liefert nur Headline, Bild, Datum aus den Daten | Überschrift, Bild, Autor/Datum vorhanden |
| Breadcrumbs | über SEO-Plugin/Breadcrumb-Nav; Pipeline stellt die Heading-Hierarchie bereit | — |
| Veranstaltung/Ticket/Produkt | nur bei eindeutigem Muster in der Vorlage (Datum/Preis/Ort), sonst **kein** Schema raten | Datum, Ort, Name |

Ausgabewege in dieser Reihenfolge: (1) SEO-Plugin-Schema-Felder, falls vorhanden, (2) PRO-Elements-/Theme-Ausgabe, falls vorhanden, (3) WPCode-Snippet (HTML im Head, benannte Ausnahme mit Snippet-ID im Report). Das JSON-LD wird vor Ausgabe geparst (gültiges JSON, Pflichtfelder) und nach dem Apply im Frontend-Quelltext nachgewiesen.

## 6. Barrierefreiheit als SEO-Nachbar (Generator-Regeln)

- Icon-only-Buttons/-Links: zugänglicher Name (`aria-label` am nativen Control), Text nie leer rendern ohne Namen (Skill `v3-css.md`).
- Kontrast: Token-Paare Text/Hintergrund aus dem Kit in der Selbstprüfung grob gegenrechnen (4,5:1 für Fließtext als Warnschwelle, kein hartes Gate ohne Messung am gerenderten Paar).
- Fokuszustand: Formularfelder und interaktive Widgets mit sichtbarem Fokus (PRO-Elements-Formular-Regler; GSAP-Effekte mit Hover-only-Interaktion bekommen Tastatur-Equivalent oder werden als A11y-Posten gemeldet).
- Reduced Motion: GSAP-Standard (Inhalt sofort sichtbar) ist Pflicht; Lazy-/Marquee-Stopp bei Fokus prüfen (WCAG 2.2.2, Plugin kann es nativ).

## 7. SEO-Gates im Generator-Report (gezählt, nicht geschätzt)

Pro Seite werden ausgegeben: H1-Anzahl (muss 1 sein), Heading-Sprünge (Liste), Bilder ohne Alt-Entscheidung (Liste), tote interne Anker (Liste), Floskel-Linktexte (Liste), Meta-Titel/-Beschreibungslängen, Schema-Vorschläge mit Validierungsergebnis. Exit 1, wenn H1 ≠ 1 oder tote Anker existieren und im Apply nicht behoben werden; übrige Posten sind Warnungen mit Korrekturvorschlag. Die Gates laufen in der Selbstprüfung (Stufe 5) vor der visuellen Abnahme — eine optisch perfekte Seite mit zwei H1 ist kein Abnahmeergebnis.
