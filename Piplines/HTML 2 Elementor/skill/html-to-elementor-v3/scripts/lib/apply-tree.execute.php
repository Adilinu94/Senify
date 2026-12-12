<?php
// ============================================================================
// Apply-Vorlage fuer novamira/execute-php — HTML-2-Elementor Pipeline (V3-Baeume)
// ----------------------------------------------------------------------------
// Getestet: 10.12.2026, Servora-Lauf (HCM local, Seite 2072), 1 Main-Section,
// 1231 Elemente, 27 Bild-URLs live aufgeloest, elementor-set-content success,
// Rendered-Gate PASS (H1=1, 0 defekte Bilder).
//
// Warum dieser Weg:
//   - Grosse Baeume (tree.json / sections/*.json, >0,5 MB) kommen nicht als
//     Chat-Toolcall-Parameter durch (elementor-set-content will ein echtes Array,
//     kein JSON-String: "input[content][0] ist nicht vom Typ object"). Die Datei
//     liegt auf dem lokalen Rechner; execute-php laedt sie per file_get_contents.
//   - Der Generator emittiert image/background_image als {id, url:<lokaler
//     Quellpfad>}. Elementor rendert im Frontend die url, nicht die ID-Aufloesung —
//     ohne Patch bleiben lokale assets/img-Pfade auf hcm.local kaputt. Vor dem
//     Save werden alle IDs per wp_get_attachment_url() auf Mediathek-URLs aufgeloest.
//
// ANWENDUNG:
//   1. Konfiguration ($postId, $treePath, $pageTemplate) setzen.
//   2. Gesamten Code OHNE oeffnendes <?php-Tag per novamira/execute-php senden
//      (die Ability erwartet reinen ausfuehrbaren Code, kein zweites <?php).
//   3. Rueckgabe pruefen: apply_success/elements_written, patched_img_urls,
//      stored_count (Readback ueber $wpdb, siehe Slashing-Hinweis unten).
//
// Keine Projekt-IDs/Zugangsdaten in dieser Vorlage; $postId/$treePath sind je Lauf
// gesetzte Konfiguration, echte IDs gehoeren nur ins jeweilige Projekt-Log.
// ============================================================================

// ---- Konfiguration (je Lauf anpassen) --------------------------------------
$postId       = 0;                                                                 // novamira/create-post Ergebnis (draft/page)
$treePath     = '<absoluter-pfad>/projects/<projekt>/gen/sections/01-main.json';   // Array mit genau einem Root-Element
$pageTemplate = 'elementor_canvas';                                                // null = nicht aendern; Canvas unterdrueckt Theme-Chrome + zweite H1

// ---- Laufzeit --------------------------------------------------------------
@ini_set('memory_limit', '1024M');
@set_time_limit(300);

if ($pageTemplate) {
    update_post_meta($postId, '_wp_page_template', $pageTemplate);
}

$json  = file_get_contents($treePath);
$roots = json_decode($json, true);
if (!is_array($roots)) {
    return ['error' => 'tree file invalid or not a JSON array', 'path' => $treePath, 'len' => strlen($json)];
}

// Bild- und Background-IDs auf echte Mediathek-URLs aufloesen (rekursiv ueber elements).
$patchedImg = 0; $patchedBg = 0;
$resolve = function (&$els) use (&$resolve, &$patchedImg, &$patchedBg) {
    foreach ($els as &$el) {
        if (!is_array($el)) { continue; }
        if (isset($el['settings']['image']['id']) && is_numeric($el['settings']['image']['id']) && (int) $el['settings']['image']['id'] > 0) {
            $u = wp_get_attachment_url((int) $el['settings']['image']['id']);
            if ($u) { $el['settings']['image']['url'] = $u; $patchedImg++; }
        }
        if (isset($el['settings']['background_image']['id']) && is_numeric($el['settings']['background_image']['id']) && (int) $el['settings']['background_image']['id'] > 0) {
            $u = wp_get_attachment_url((int) $el['settings']['background_image']['id']);
            if ($u) { $el['settings']['background_image']['url'] = $u; $patchedBg++; }
        }
        if (!empty($el['elements']) && is_array($el['elements'])) {
            $resolve($el['elements']);
        }
    }
};
$resolve($roots);

// Validierter Elementor-Write (derselbe Weg wie der MCP-Aufruf, nur mit Datei-Daten).
$ability = wp_get_ability('novamira/elementor-set-content');
if (!$ability) {
    return ['error' => 'ability novamira/elementor-set-content not found', 'patched_img_urls' => $patchedImg];
}
$res = $ability->execute(['post_id' => $postId, 'content' => $roots]);

$success      = is_array($res) ? ($res['success'] ?? null) : null;
$written      = is_array($res) ? ($res['elements_written'] ?? null) : null;
$notPersisted = is_array($res) ? ($res['not_persisted'] ?? null) : null;
$wpError      = is_wp_error($res) ? $res->get_error_message() : null;

// Robuster Readback: NICHT get_post_meta()+wp_unslash()+json_decode — Magic-Quotes /
// JSON-eigene escaped quotes (SVG-Code, Attribute) lassen json_decode stillschweigend
// null werden und der eigene Zaehler meldet 0 (Fehlalarm, obwohl der Write erfolgreich
// war; die Ability verifiziert den Write selbst ueber ihren Readback). Direkt ueber
// $wpdb den Meta-Wert holen und Elemente ueber die elType-Vorkommen zaehlen.
global $wpdb;
$raw = $wpdb->get_var($wpdb->prepare(
    "SELECT meta_value FROM $wpdb->postmeta WHERE post_id = %d AND meta_key = '_elementor_data' LIMIT 1",
    $postId
));
$storedCount = $raw ? substr_count($raw, '"elType"') : 0;
$hasLocalAssets = $raw ? (strpos($raw, 'assets/img/') !== false) : null;

return [
    'apply_success'        => $success,
    'elements_written'     => $written,
    'not_persisted_empty'  => empty($notPersisted),
    'wp_error'             => $wpError,
    'patched_img_urls'     => $patchedImg,
    'patched_bg_urls'      => $patchedBg,
    'stored_eltype_count'  => $storedCount,
    'has_local_assets_img' => $hasLocalAssets,
    'template'             => $pageTemplate ? get_post_meta($postId, '_wp_page_template', true) : null,
    'roots_in'             => count($roots),
];
