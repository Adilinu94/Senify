# Bewegung als überprüfbarer Vertrag

## Pro Animation erfassen

| Bereich | Zu prüfende Werte |
|---|---|
| Knoten | animiertes Element, Clip-Wrapper, Scroll-Auslöser, Pin-Ziel |
| Zustände | Transformation, Deckkraft, Filter, Clip-Form, Radius, Transform-Origin |
| Zeit | Dauer, Verzögerung, Easing, Stagger und Reihenfolge |
| Scroll | Start-/Endkante, Versatz, Scrub, Pin-Abstand, Richtung beim Zurückscrollen |
| Lifecycle | Font-/Bildbereitschaft, Initialisierung, Revert, Resize, Editor-Neurendern |
| Varianten | Desktop-/Tablet-/Mobile-Grenzen und Reduced Motion |
| Interaktion | Hover-/Fokus-Pause, manueller Stopp, Fortsetzen, Menü-/Akkordeon-Zustand |

Referenz-Timelines tatsächlich auslesen oder kontrollierte Zeitpunkte aufnehmen. Animationen für einen reinen Layoutvergleich beenden; separat reale Zwischenzustände prüfen. Ein Snapshot nach drei Sekunden kann eine erwartete Animation bereits rückgebaut zeigen.

## WP GSAP Motion: die gesamte Kette prüfen

Control → gespeicherte Einstellung → PHP-Payload → `data-wpghr` → aktiver Breakpoint → JavaScript-Runner → tatsächlicher Zielknoten.

Beobachtete Präfixe: Text `wpghr_`, Bilder `wpghr_image_`, Scroll `wpghr_scroll_`. Widgets können unpräfigierte Regler speichern; ein präfigierter Reader ignorierte diese zuvor. Shared-Control-Namen dürfen sich nicht unabsichtlich widersprechen; die gespeicherte Payload immer zurücklesen.

## Nachgewiesene Fehlerklassen

### Native Hintergrund-Slideshow mit externer Themenleiste

Galerie, Loop, Dauer, Fade und Bildgröße am Container einstellen. Die Themenleiste mit dem logisch aktiven Bild des nativen Sliders synchronisieren. Bei Swiper im Loop-Modus liefert `realIndexChange` den Wechsel und `realIndex` den Galerieindex ohne Duplikate. Native Bildwechsel und Themenleiste auf denselben Zustand hören lassen. Bei reduzierter Bewegung Autoplay anhalten und manuelle Wahl ohne Überblendung erlauben.

Nach einer programmgesteuerten Konvertierung kann der Index weiterlaufen, obwohl die Slides 0 px hoch bleiben. Im Browser zuerst die geladenen Swiper-Styles und die Größe des aktiven Bildknotens prüfen. Wenn Elementors bedingte Asset-Registrierung ausbleibt, das registrierte Stylesheet samt Abhängigkeiten dokumentbezogen laden. In der geprüften Installation lud `e-swiper` auch den benötigten `swiper`-Stil. Bei einer vorhandenen separaten Einblendung des ersten Bildes den Slider erst übernehmen lassen, wenn seine Bildebene tatsächlich eine Größe hat.

Ken Burns und die Zoomrichtung nativ am Container einstellen. Den sichtbaren Zoom anhand der berechneten Skalierung während der tatsächlichen Standzeit messen. Elementors Zoom lief in der geprüften Version über 20 Sekunden, von denen bei 5 Sekunden Standzeit nur ein Teil sichtbar war. Wenn ein separates Bild beim Einstieg eingeblendet wird, den Zoom der verdeckten Slideshow bis zum Abschluss der Einblendung bei Skalierung 1 halten. Ersten Durchlauf, Rücksprung zum ersten Bild, Fade und Zoom bei reduzierter Bewegung prüfen.

Je Motiv die sichtbaren Pixel und den Kontrast hinter den realen Textzeilen prüfen. Die Großaufnahme, den mobilen Ausschnitt, den Zwischenzustand des Fades und anklickbare Themen unter festen Bedienelementen erfassen.

### Pin-Ziel ist nicht Scroll-Auslöser

`trigger: parent, pin: true` hält den Parent fest. Für ein Kind mit Parent-Auslöser ist `pin: child` nötig. Dies verursachte einen falschen Spacer und stark verlängerte Abschnitte. Grid-Zeilen und `align-items:start` zusätzlich messen. `pinSpacing:false` muss bis in den gerenderten Payload gelangen.

CSS-Sticky ist nur dann gleichwertig, wenn Start, Freigabe und Parent-Grenzen übereinstimmen. Bei einer Referenz mit `end:'bottom 75%'` ersetzt `position:sticky;top:130px` diese Freigabe nicht automatisch.

Für eine statisch fixierte Spalte die gespeicherten Pin-Controls vollständig entfernen. Bei projektbezogenen Breakpoints die Geräteerkennung von Elementors Sticky-Handler mit dem Dokument-CSS vergleichen. In einem Projekt galt das Desktop-Layout bereits bei 1000 px, der Sticky-Handler meldete bis 1024 px weiterhin Tablet. CSS-Sticky mit der Dokumentgrenze ermöglichte die Fixierung im Grid ohne zusätzlichen Spacer. Eintritt, Freigabe am Abschnittsende und Rückweg im Browser messen.

### Fast schwarze Karten beim Stack-Scrub

Bei einem Tween von `filter:none` nach `brightness(0.82)` interpolierte GSAP im getesteten Build ausgehend von `brightness(0)`. Den berechneten Filter gleich am Anfang und an mehreren Zwischenständen messen. Für volle Helligkeit den nativen Zielwert auf 1 stellen und die betroffenen Karten mit `filter:brightness(1)` initialisieren. Die Skalierung und die Leserichtung des Stapels beim Vor- und Zurückscrollen separat prüfen.

### Bild-Reveal respektiert den Ausgangsstil

Eine Referenz animierte ein Bild von CSS-Deckkraft `.65` nach `.55`. Ein Runner mit festem `fromTo(...opacity:1...)` startete zu hell. Ein `to`-Tween erhält den tatsächlich gestalteten Ausgangszustand.

Bei einer sich öffnenden Rahmenmaske Endradius prüfen: Start `round 35px` und Ende `round 0px` sind nicht dasselbe wie ein dauerhafter 35px-Radius. Beide Inset-Zustände mit derselben Anzahl Werte schreiben, damit GSAP interpoliert. Clip und Zoom nicht irrtümlich beide am skalierten Bild ausführen, wenn die Referenz den Clip am ruhenden äußeren Rahmen animiert.

### SplitText und Umbrüche

Fehlende `.wpghr-line`-Elemente nach Animationsende können durch vorgesehenes `revertSplit` entstehen. Erst den frühen Zustand oder Timeline-Start prüfen, bevor ein Effekt als fehlend gilt.

Zeilenmasken benötigen Platz für Unterlängen. Autorisierte Umbrüche, Padding und negative Ränder der Quelle zusammen mit dem echten Textknoten vergleichen. Künstliches Padding am gesamten H1 kann zwar dessen Bounding-Box angleichen, aber alle folgenden Inhalte verschieben.

Wortabstände separat messen: Margin am Wort, Leerzeichen innerhalb/außerhalb der Spans und innere Absatzzeilenhöhe ändern Textumbruch und damit Scrolltrigger. SplitText fügte zwischen Wort-Divs echte Leerzeichen ein; das zusätzliche Übernehmen des ursprünglichen Span-Margins verdoppelte den Abstand. Den Zwischenraum pro Wort messen und nur eine Quelle dafür behalten; auch die Fassung ohne SplitText bei Reduced Motion prüfen. Für Farb-Scrub mit gleichem RGB und Alpha kann die Optik einer Opacity-Animation entsprechen; Fortschritt und Stagger dennoch prüfen.

### Marquee

`horizontalLoop` bewegt einzelne Items, nicht zwangsläufig den Track. Ein Sprung der ersten Item-Koordinate kann der korrekte Loop-Übergang sein. Geschwindigkeit über mehrere kurze Messfenster außerhalb des Übergangs erfassen oder Timeline-Zeit auslesen.

30 Sekunden pro Originalgruppe entsprechen je nach Schriftbreite und Mobil-Gap anderen Pixeln pro Sekunde. Einen festen Faktor deshalb nicht als identisch bezeichnen. Nahtabstand, Gruppenpadding, Duplikate, Sichtbarkeits-Pause und Hover-Rampe vergleichen. Eine weich abbremsende Pause ist anders als der sofortige Stopp einer Referenz.

### Wiederverwendbare Komponenten verbinden

Native Buttons, Bilder, Textfelder, Videos und Container an ihrem Ort belassen. Für zustandsabhängige Inhalte und Trigger eindeutige Elementor-CSS-IDs vergeben. In Plugin-Komponenten Typen und Werte validieren und Beziehungen über eigene Regler oder Repeater ausdrücken. Header, Seite und Footer sind separate Elementor-Dokumente. Einen Aufruf aus jedem betroffenen Template auch im Frontend prüfen.

Komponenten-Assets früh registrieren. Die Laufzeit pro konfiguriertem Element anfordern und dynamischen Inhalt beim Element-Cache berücksichtigen. Kalten und warmen Seitenaufruf im selben Test prüfen. Aktive Links in einem gemeinsamen, gecachten Footer mit dem Pfad der gerenderten Seite abgleichen.

Die Themen einer nativen Hero-Slideshow explizit den Bildpositionen zuordnen. Reihenfolge ändern und aktives Thema bei manuellem Wechsel, automatischem Wechsel sowie beim Rücksprung prüfen. Bei Stack Scrub Starthelligkeit, Deckkraft und Unschärfe getrennt messen und die Grenzen von Breite und Höhe auf beiden Seiten testen.

### CSS-Transitions und GSAP

Ein `transform`-Transition auf einem von GSAP animierten Knoten kann den berechneten Ausgangs-/Endwert beeinflussen. Erst reale Referenzwerte während und nach dem Intro prüfen; unerwartete Versätze nicht als vermeintlichen Übertragungsfehler wegkorrigieren. Beispiel: eine Notizkarte blieb in der tatsächlichen Quelle nach dem Intro 24px versetzt.


### Bestehende DOM-Effekte auf Plugin-Regler übertragen

Beim Golfclub wurden Scroll-Reveals für Überschrifts-Spans, Bildrahmen, Karten und gestaffelte Kindelemente in eine Komponente mit CSS-ID-Referenzen übertragen. Bildmaske und Bildzoom können getrennte Ziele und Laufzeiten haben. Bestehende Bildreihenfolgen, Panelzustände sowie das Verhalten beim Fokus auf einen Link in einer noch animierenden Karte erhalten. CSS-IDs im jeweiligen Elementor-Dokument vergeben und auf eindeutige Auflösung prüfen. Semantische Tags und das Schließen von `details` können über wiederverwendbare Plugin-Regler bereitgestellt werden.

Für einen durchrollenden CTA-Pfeil das native Icon am Button als Quelle belassen und eine rein dekorative Kopie beim Effekt erzeugen. Normalzustand, Tastaturfokus, Rücklauf, Touch und Reduced Motion prüfen. Bei Rebuild oder Breakpoint-Wechsel die Kopie, Listener und Inline-Stile wegräumen. Zeitwerte in der PHP- und Editor-Konfiguration in derselben Einheit halten und erst im Runner für GSAP umrechnen.
