<?php
// ============================================================================
// Sideload-Medienvorlage fuer novamira/execute-php — HTML-2-Elementor Pipeline
// ----------------------------------------------------------------------------
// Getestet: 10.12.2026, Servora-Lauf (HCM local), 27 Rasterbilder (avif/webp/jpg),
// idempotent ueber Reuse-Guard, ~1 s Gesamtlaufzeit ohne Sub-Size-Generierung.
//
// ANWENDUNG:
//   1. Die drei Konfigurationszeilen ($manifestPath, $sourceBase, $limit) auf das
//      aktuelle Projekt setzen (Platzhalter <...> ersetzen).
//   2. Diesen gesamten Code (ohne oeffnendes <?php-Tag, das novamira/execute-php
//      nicht erwartet) per novamira/execute-php ausfuehren.
//   3. Die Rueckgabe items als sideload-map.json im Projektordner sichern und per
//      project.json -> images uebernehmen (attachment_id je Quell-src), dann den
//      Generator neu bauen (build-v3-tree.mjs --project ...), damit die Image-
//      Widgets die Attachment-IDs statt lokaler Pfade nutzen.
//
// Rueckgabe:
//   { processed, total_open, items: { "<relativer-img-src>": {id, reused, bytes?|error?} } }
//
// Keine Projekt-IDs oder Zugangsdaten in dieser Vorlage; die echten Attachment-IDs
// entstehen zur Laufzeit auf dem Ziel-WordPress und gehoeren nur ins jeweilige
// Projekt (projects/<name>/), nicht in wiederverwendbare Scripts.
// ============================================================================

// ---- Konfiguration (je Projekt anpassen) -----------------------------------
$manifestPath = '<absoluter-pfad>/projects/<projekt>/gen/images-manifest.json';
$sourceBase   = '<absoluter-pfad>/<quell-repo-ordner>/';   // Basis der img-srcs aus dem Manifest (endet auf /)
$limit        = 0;                                          // 0 = alle offenen; sonst max. N pro Lauf (<=8 bei aktivierter Sub-Size-Generierung)

// ---- Laufzeit --------------------------------------------------------------
@ini_set('memory_limit', '1024M');
@set_time_limit(300);

require_once ABSPATH . 'wp-admin/includes/file.php';
require_once ABSPATH . 'wp-admin/includes/media.php';
require_once ABSPATH . 'wp-admin/includes/image.php';

// Sub-Size-Generierung deaktivieren: Imagick/AVIF ist im MCP-Request zu langsam
// (120-s-Timeout). Die Originaldateien werden gesideloadet; Attachment-IDs zaehlen.
add_filter('intermediate_image_sizes_advanced', '__return_empty_array');
add_filter('big_image_size_threshold', '__return_zero');

$manifest = json_decode(file_get_contents($manifestPath), true);
if (!is_array($manifest)) {
    return ['error' => 'manifest not readable or invalid JSON', 'path' => $manifestPath];
}

// Nur echte Rasterbilder (kind=image) ohne bestehende Attachment-ID; Inline-SVGs
// (kind=svg-inline) sind Markup im Baum und werden nicht gesideloadet.
$srcs = [];
foreach ($manifest as $e) {
    if (($e['kind'] ?? '') === 'image' && empty($e['attachment_id'])) {
        $srcs[] = $e['source'];
    }
}
if ($limit > 0) {
    $srcs = array_slice($srcs, 0, $limit);
}

global $wpdb;
$out = ['processed' => 0, 'total_open' => count($srcs), 'items' => []];

foreach ($srcs as $src) {
    $path = $sourceBase . $src;
    $name = basename($src);

    $alt = null;
    foreach ($manifest as $e) {
        if (($e['source'] ?? '') === $src) {
            $alt = $e['alt'] ?? null;
            break;
        }
    }

    if (!file_exists($path)) {
        $out['items'][$src] = ['error' => 'not readable: ' . $path];
        continue;
    }

    // Reuse-Guard: bereits per _wp_attached_file bekannten Dateinamen wiederverwenden
    // (idempotent bei wiederholten Laeufen oder Teilfehlern / Timeout-Retry).
    $existing = $wpdb->get_var($wpdb->prepare(
        "SELECT post_id FROM $wpdb->postmeta WHERE meta_key = '_wp_attached_file' AND meta_value LIKE %s LIMIT 1",
        '%/' . $wpdb->esc_like($name)
    ));
    if ($existing) {
        $id = (int) $existing;
        if (is_string($alt) && $alt !== '') {
            update_post_meta($id, '_wp_attachment_image_alt', $alt);
        }
        $out['items'][$src] = ['id' => $id, 'reused' => true];
        $out['processed']++;
        continue;
    }

    $bytes = file_get_contents($path);
    if ($bytes === false) {
        $out['items'][$src] = ['error' => 'read failed'];
        continue;
    }

    // Dateipfad-Kopie statt download_url(): Die WP-HTTP-API blockiert Loopback
    // (127.0.0.1 / wp_safe_remote_get); lokale Quelldateien liegen auf demselben
    // Rechner wie WordPress (HCM local), daher direkt per file_get_contents lesen.
    $tmp = trailingslashit(wp_upload_dir()['basedir']) . 'sideload-' . uniqid() . '-' . $name;
    file_put_contents($tmp, $bytes);

    $file_array = ['name' => $name, 'tmp_name' => $tmp];
    $id = media_handle_sideload($file_array, 0);

    if (is_wp_error($id)) {
        $out['items'][$src] = ['error' => $id->get_error_message()];
        @unlink($tmp);
        continue;
    }

    $id = (int) $id;
    if (is_string($alt) && $alt !== '') {
        update_post_meta($id, '_wp_attachment_image_alt', $alt);
    }
    $out['items'][$src] = ['id' => $id, 'reused' => false, 'bytes' => strlen($bytes)];
    $out['processed']++;
}

return $out;
