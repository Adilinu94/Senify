# Vereinter Convert-Lauf V3 + V4 (HTML → Elementor, HCM-Stand 12.12.2026)

Zwei Builder, ein Ablaufgerüst. **V3** (kanonisch, dieses Skill-Verzeichnis):
klassische Container/Widgets + Kit-Tokens (`__globals__`). **V4** (Worktree-
Builder `scripts/html-to-elementor/` im Senify-Repo, Unit-Tests dort): klassische
Container + Atomic-Leaves, Styles nur über Global Classes + Variablen. Beide
Pfade teilen sich: Same-Disk-Medien-Staging, `novamira/execute-php`-Transport
per lokalem HTTP-Server (`scripts/serve.mjs`), Admin-Access-Link-Shots
(`scripts/shot.mjs`, Env `H2E_TOKEN`/`H2E_NONCE`; Link ist One-Time — jeder
Shot-/Probe-/Gate-Lauf braucht einen frischen Link).

**Orchestrator (`scripts/convert.mjs`, 12.12.2026):** fährt alle lokalen
Phasen beider Modi und stoppt an jedem MCP-Gate mit `apply-plan.json`
(Batch-Dateien, Ability-Payloads, Menü-Zuweisungen); Resume per `--resume
--post-id <id>` mit State-Datei `convert-state.json`. Label-Diff gegen die
WP-Klassenmap vor dem Apply (warnt bei Formatwechseln). Für reine
V3-Wegwerfseiten bleibt `scripts/apply-local.mjs` der kürzere Lokalpfad
(SKILL.md Standardlauf); der HCM-Produktivpfad ist der MCP-Weg über den
Orchestrator. **QA in einer Session:** `scripts/qa-verify.mjs <url> <outDir>`
(Gate + Band-Shots + Blank-Suspect + Nav-Geometrie mit einem Link).
**Schema-Frische:** Snapshot per `scripts/fetch-schema-runner.php` ziehen;
der Validator warnt bei >7 Tage altem Snapshot. **Kopien-Drift:**
`scripts/sync-skill-copies.mjs` (Hash-Vergleich kanonisch ↔ installiert,
`--apply` synchronisiert).

## V3-Lauf (kanonisch)

1. **Capture**: `capture-v3-reference.mjs <index.html> <dir>/inventory.json`
2. **Tokens**: `inventory-to-tokens.mjs <inventory> <dir>/tokens`
3. **Kit-Snapshot**: `scripts/dump-kit.php` (lokales PHP gegen die Site:
   `php.exe -c <run-dir>/conf/php/php.ini dump-kit.php <dir>/kit-styles.json`;
   Kit-ID + Zähler als Gegenprobe). Schema-Snapshot der Site wiederverwenden
   (`validate-against-schema.mjs --schema … --mode v3`).
4. **Setup/Projekt**: `setup.json` (gleiche Site einmalig per
   `elementor-check-setup` erheben, danach wiederverwenden), `project.json`
   (breakpoints, fluid_plugin_active, palette, kit_token_ids leer,
   fonts.registered = tatsächlich registrierte Familien).
5. **Preflight**: `preflight-v3.mjs <inventory> <project.json> <out> --tokens <dir>`
   (harter Blocker nur bei fehlenden Fonts). Fehlende Custom-Familien als
   `elementor_font`-Post + Term `elementor_font_type=custom` registrieren
   (Meta `elementor_font_files`/`elementor_font_face` aus dem gestagten
   `fonts.css` speisen; ohne Term überspringt der Manager die Familie).
   Rendern alternativ über Mu-Plugin-`fonts.css` (Prep-Media-Bestand) möglich.
6. **Kit-Tokens**: `apply-kit-tokens.mjs <dir> --batch-size 3` → PHP-Dateien
   auf `gen/` je per `execute-php` ausführen, Returns als
   `token-result-N.json` speichern, `--merge <results-dir>` ausführen
   (Merge füllt Bestandstokens aus `kit-styles.json` selbst auf;
   `merge-existing-tokens.mjs` bleibt als Standalone-Helfer). Timeout
   beim Create-Lauf: Kit neu dumpen + Generator erneut laufen lassen
   (matcht Bestand, keine Duplikate).
7. **Build #1 → Media-Merge → Build #2**:
   `build-v3-tree.mjs <inventory> <tokens> <gen> --project <project.json>`
   (schreibt `images-manifest.json`), dann
   `stage-v3-media.mjs <manifest> <sourceRoot> <uploadsAbs> <project.json> <media-map.json> --merge`
   (Stem-Match: exakter Basename, sonst eindeutiges `<hex8>-`-Präfix-Suffix).
   Fehlende Dateien: ohne `--merge` stagen, Batch `04-register-media.php`
   (V4-Registerlauf) erneut ausführen, erneut mergen. Data-URI-Quellen
   (`data:image/svg+xml,…`) bleiben unmatched und rendern inline.
   Danach Build #2 (Attachment-URLs statt relativer Pfade).
8. **Gates**: `validate-against-schema.mjs --mode v3` (0 Fehler),
   `check-v3-gates.mjs <tree.json>` PASS, `test-generator.mjs <projectDir>`
   (Regression je Projekt; Servora-Batterie nach jedem Generator-Fix).
9. **Apply**: neue Draft-Seite (`novamira/create-post`, Template
   `elementor_canvas`, nie Bestand überschreiben), Baum nach
   `uploads/<site>/tree-v3.json` kopieren, per `execute-php`:
   `novamira/elementor-set-content` + `\Elementor\Core\Files\CSS\Post::create($id)->update()`
   + `_elementor_element_cache` löschen (Memory-Limit im selben Request
   2048M setzen; Ability-Result auf `success:true` prüfen).
10. **Residual-CSS**: `gen/residual.css` → `uploads/h2e-residual/post-<id>.css`
    + Mu-Plugin `h2e-residual-<id>.php` (Muster Saro #3674).
11. **Menüs**: `assign-nav-menus.mjs <dir> --post-id <id>` generiert PHP;
    **nur den Erstellungs-Teil** (bis vor `$data = get_post_meta`) per
    `execute-php` ausführen (Monolith prime-OOMt im CSS-Schritt), Zuweisung
    je nav-menu-Widget per `novamira/elementor-edit-element` (`menu`-Slug).
    Widget-IDs sind je Build stabil (makeId aus Tree-Index) — Mapping aus
    `gen/nav-menus.json` gruppieren (identische Item-Listen = ein Menü).
12. **Abnahme**: `scripts/qa-verify.mjs <url> <outDir>` (ein Link für
    Gate + Shots + Blank-Check + Nav-Geometrie; Env `H2E_TOKEN`/`H2E_NONCE`)
    — Einzelskripte `check-rendered-seo.mjs`/`shot.mjs` bleiben verfügbar.
    **Stale-CSS-Race**: direkt nach Apply/CSS-Regen
    kann der erste Shot leer sein (alter CSS-Stand) — bei leerem Band den
    Shot nach wenigen Minuten wiederholen, bevor man einen Defekt annimmt
    (Saro/Plumbo belegt). DOM-Probe (`scripts/probe-nav-geometry.mjs`)
    unterscheidet Layout- von Paint-Problemen.

## V4-Lauf (Worktree-Builder)

Repo: `scripts/html-to-elementor/` (analyze/build/validate/prep-media/
gen-apply-php/resolve, Tests `test/build.test.mjs`).

1. `analyze.mjs <htmlDir> <dir>/plan.json` (Playwright, 3 Breakpoints)
2. `build.mjs <plan.json> <dir>/build.json --prefix <slug>` (--row-ref
   Default 1200), `validate.mjs <build.json>` muss 0/0 liefern.
3. `prep-media.mjs <build.json> <htmlDir> <wpUploads> <subdir>` (Medien +
   `fonts.css` + `media-map.json`-Basis nach `wp-content/uploads/<site>/`).
4. Draft-Seite anlegen (wie V3). **Varmap-Pfad absolut** an
   `gen-apply-php.mjs` übergeben (relativer Pfad wird von PHP unter WP
   nicht gefunden — Saro/Plumbo-Fund). Pass 1:
   `gen-apply-php.mjs <build> <build> <maps-empty.json> <varmap-abs> <uploads> <phpdir> --subdir <site> --meta-key _<site>_rel --ready-file <site>-classesready.json --batch 2`
   → Batches 01 (Reconcile: WP-Wahrheit), 02 (Vars), 04 (Medien) ausführen.
5. `resolve.mjs <build> <maps.json> <resolved.json>` (Maps: vars aus
   `varmap.json`, media aus `media-map.json`, classes leer). Der Generator
   schreibt `classesReady` selbst nach `uploads/<site>-classesready.json`
   (Pass-1 mit leerem Ready überschreibt nicht). Fehlende Klassen direkt per
   `novamira/elementor-create-global-class` in Schleifen erzeugen
   (zuverlässiger als die 30-s-Batches; `--batch 2` als Fallback). IDs aus
   den Create-Antworten notieren — die Reconcile-Liste kann Labels bei
   großem Bestand auslassen.
6. Pass 2: `gen-apply-php.mjs … --post <id>` (erzeugt 05), Reconcile,
   Maps mit Klassen → Resolve muss `missing: 0` liefern, `tree.json` nach
   `uploads/<site>/tree.json`, Batch 05 ausführen, Fonts-Mu-Plugin
   (`<site>-fonts.php` nach Saro-Muster), Shots + Replica-Vergleich.

## Transport-Regeln (beide Pfade)

- Batch-PHP per `scripts/serve.mjs <phpDir> <port>` (detached) ausliefern,
  im Code-Mode per `fetch` laden, `<?php` strippen, als `execute-php`-Code
  übergeben. Ports je Site verschieden (8932/8933/8934 im HCM-Lauf).
- `execute-php` hat ~30 s Limit: Klassen-Batches ≤2 (oder Direkt-Create),
  Token-Creates ggf. Timeout → Kit-Dump + Regenerate.
- Der `elementor-set-content`-Ability-Call setzt `memory_limit` auf den
  Admin-Wert zurück: `ini_set('memory_limit','2048M')` vor dem Call und für
  CSS-Regen **nach** dem Call erneut setzen.

## Generic Fixes aus den HCM-Läufen (12.12.2026)

Webweit belegt an Saro/Plumbo/Clenybuz/Aveno (IDs s. SKILL.md-Bullet
„Vereinter Convert-Lauf“):

- V3: Decor-Layer `z_index:-1` + Parent-Stacking (feste textfreie
  Deko-Layer malen sonst über dem Fluss); Rolling-Text-Dedupe
  (identische Text-only-Geschwister kollabieren); SSR-Wrapper-Breiten-
  Widerspruch (Einzelkind ssr-variant < Kindbreite/2 → Kindbreite);
  H1-Demote (erste H1 bleibt, Rest `header_size:h2`, Gate-Eintrag sync);
  `hide_<g>`-Enum `hidden-<g>` (nicht `hidden`); Nav-Geometrie-Override
  (Link-Rects schlagen Container-Richtung, Gap ≤100px aus Band-Geometrie).
- V4: `text-align: right→end` (Schema-Enum logisch); `box-shadow` als
  `[{$$type:"shadow", hOffset/vOffset/blur/spread/color}]` (Classic-Form
  wird verworfen); Giant-Row-Interval-Split Span-Guard `ROW_REF+500`;
  Card-Columns: Center-Join in `columnsOf` (zentrierte Stapel clustern
  über die Mitte, nicht nur die Linkskante) + Spannen-Guard (Summe
  > Inhaltbreite ×1,15 fällt in den Stack-Pfad statt Nowrap-Shrink);
  Stack-Dedupe breiter identischer Items (Marquee-Kopien), Link-Paar-
  Gruppierung in Visual-Rows; Video-Leaves rendern das Poster als
  `e-image` (Analyzer captured `poster` bereits; ohne Poster expliziter
  Skip-Vermerk); Abs-Paint-Order nach Fläche absteigend (Blur hinter
  UI-Screenshot); Analyzer erfasst fixe Top-Bars ohne Landmark-Semantik
  als Pseudo-Roots (Header-Sektion in V4); Overlay-Leaves über großen
  Bildern werden absolute Zellen in der Bildzelle (≥60% Flächenanteil).
- V3 (Runde 2): Announcement-Bar-Skip in `collectItems` (schmale
  Vollbreiten-Bar mit Dismiss-Control ist kein Menü); Abs-Panel-
  Parenting (Panels nach Top-Level-Link werden dessen Kinder);
  `<button>`-Trigger als Menü-Items; Duplicate-Media-Dedupe (gleiche
  Attachment-ID + Rect-Overlap >60% oder rect-lose Variantenkopie bei
  genau einer sichtbaren Kopie).
- V3 (Runde 3, Residuals-Runde): Text-Trigger als Menü-Item
  (`textTriggerOf`: Pointer-Cursor, genau ein kurzes Textblatt, kein
  interaktives Descendant — Plumbo „Pages“); Rolling-Titel-Halbierung
  (exakt gedoppelte Hälften → eine); Partitionierung auch bei
  Brand-Link (≥24px-SVG/Img im Link), komplett gechromten Link-Gruppen
  und Announcement-Kind (Header partitionieren statt kollabieren);
  Breiten-Pin für Row-Leaves jeder Partition-Rückgabe
  (`pinPartitionWidth`, 1px-Divider/Pill einzeilig); Nested-Duplicate-
  Background-Dedupe (identisches BG bei Eltern/alleinigem Kind → äußeres
  BG gestrichen, Breite vererbt — behebt das Plumbo-Collagen-Duplikat).
- V4 (Residuals-Runde): Y-Band-Cards (vertikal disjunkte Bänder wie
  Announcement + Header-Zeile) rendern je Band eine gemessene Zeile
  (`buildBandRow`, Strip-Gate: `panel` oder Höhe ≤25 % der Breite,
  keine Items > Kartenhöhe/2) statt einer Spaltenlayout-Zusammenlegung
  (Aveno-Header: Reihenfolge/Abstände exakt, CTA ohne Umbruch);
  Visual-Row-Zellen mit Mess-px-Breiten statt `_flex_grow` ohne Breite
  (100 %-Basis sprengte Button-Paare) + gemessener Row-x-Offset;
  Stacked-Text-Cap (schmaler Text behält die Messbox statt der
  Vollbreite — Aveno-Hero-H1/Sub zweizeilig wie die Quelle, absolute
  Mess-Margin statt `minItemX`-Ursprung); `margin_mobile`-Reset (links
  0) und `width_mobile:100%` für breite Cap-Boxen; Collapse-Transfer
  führt die Responsive-Keys (`width_*`/`margin_*`) mit. Belegt:
  104 Unit-Tests (3 neu), Aveno V4 #4645 neu appliziert + gesichtet.

## Bekannte Residuals (HCM-Stand 12.12.2026)

- V4: fixe Nav ohne Landmark wird seit 12.12.2026 als Pseudo-Root
  erfasst; Aveno-Header-Reihenfolge + Abstände seit der Residuals-Runde
  gemessen exakt (Y-Band-Pfad). Offen: die schwarze Announcement-Leiste
  (Wrapper-Hintergrund wird vom Analyzer nicht als Pill erfasst —
  Text steht an der Messposition, aber ohne Balken; ✕ weiß auf weiß
  kaum sichtbar) und der 1px-Trenner in der Aveno-Rating-Zeile (kein
  Divider-Leaf im Plan). Videos rendern als Poster-Bild (kein
  Atomic-Video-Widget im Set); Overlay-Karten über Bildern werden
  absolute Zellen (Plumbo-Review, Aveno-Dashboard), Karten-Hintergrund
  selbst kommt aus dem Capture (kein synthetischer Card-BG). Mobil
  bleibt Approximation (Desktop-primär; Hero-Text wrappt jetzt über
  `width_mobile`/`margin_mobile`, Header-Band-Margins sind Desktop-Maße).
  Die übrigen V4-Seiten (Saro/Plumbo/Clenybuz) wurden mit früheren
  Builder-Ständen gebaut und sind QA-PASS; Rebuild mit dem aktuellen
  Builder (Y-Band/Visual-Row/Cap-Fixes) steht als optionaler Folgelauf aus.
- V3: Breakpoint-Varianten-Duplikate sind weitgehend gededupliziert;
  das Plumbo-Testimonials-Duplikat ist durch die Nested-BG-Dedupe
  behoben (ein Foto in der Mittelspalte, `qa-final` gesichtet), das
  Desktop-Menü enthält „Pages“ (Text-Trigger). Offen: Aveno-Hero-
  Buttons versetzt („Start for free“ linksbündig, „Book a demo“
  mittig statt zentriertem Paar — `display:contents`-Wrapper ohne
  Breiten-Pin) und der schwarze Balken in der G2-Zeile (1px-Divider
  ohne Pin wächst in der Row); Plumbo-Testimonial-Zitat (h5) überlagert
  im Render seine Zeilen. Generischer Fix (Row-Kinder-Pin wie
  `pinPartitionWidth` verallgemeinert) steht aus — der kanonische
  Builder wird parallel weitereditiert (Runde 43), daher in dieser
  Runde bewusst nicht angefasst.

## Seitenstand (HCM, alle Draft + elementor_canvas)

| Seite | V3 | V4 |
|---|---|---|
| Saro | #3674 | #3605 |
| Plumbo | #3900 | #3899 |
| Clenybuz | #4574 | #4387 |
| Aveno (frank-adapts) | #4786 | #4645 |
