<?php
/**
 * Schema snapshot fetcher for validate-against-schema.mjs (pipeline Phase 4 gate).
 *
 * Writes a LIVE elementor-get-schema snapshot (with include_styles:true -
 * without styles the compact snapshot lacks style-tab controls such as the
 * button border group, and the validator reports them as unknown_control
 * false positives, proven on HCM 11.12.2026 with the golfclub-issum tree).
 *
 * Run via Novamira execute-php (or a CLI runner that bootstraps WordPress):
 *   $GLOBALS['h2e_schema_out']   = ABSPATH . 'wp-content/uploads/schema-snapshot.json';
 *   $GLOBALS['h2e_schema_types'] = ['__container__', 'button', ...]; // optional
 *   return require '<this-file>';
 * Defaults: standard pipeline widget set (same list as the HCM snapshot runs).
 */
if (!defined('ABSPATH')) exit;
$out = $GLOBALS['h2e_schema_out'] ?? (getenv('SCHEMA_OUT') ?: '');
if ($out === '') return ['error' => 'h2e_schema_out / SCHEMA_OUT required'];
$types = $GLOBALS['h2e_schema_types'] ?? null;
if (!$types) {
    $typesEnv = getenv('SCHEMA_TYPES') ?: '';
    $types = $typesEnv !== ''
        ? array_filter(array_map('trim', explode(',', $typesEnv)))
        : ['__container__', 'heading', 'text-editor', 'image', 'button', 'nav-menu', 'video', 'divider', 'spacer', 'icon', 'icon-list', 'wpghr-inline-svg', 'wpghr-before-after', 'form'];
}
$ability = wp_get_ability('novamira/elementor-get-schema');
if (!$ability) return ['error' => 'elementor-get-schema ability not found'];
$widgets = [];
foreach (array_chunk(array_values($types), 4) as $chunk) {
    $res = $ability->execute(['action' => 'get', 'widget_types' => $chunk, 'include_styles' => true]);
    $data = is_array($res) ? ($res['data'] ?? $res) : $res;
    if (is_array($data) && isset($data['widgets'])) $widgets = array_merge($widgets, $data['widgets']);
    elseif (is_array($data) && isset($data['data']['widgets'])) $widgets = array_merge($widgets, $data['data']['widgets']);
}
$json = json_encode(['widgets' => $widgets]);
file_put_contents($out, $json);
return ['written' => $out, 'bytes' => strlen($json), 'types' => array_keys($widgets)];
