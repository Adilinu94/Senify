<?php
define('WP_USE_THEMES', false);
$_SERVER['HTTP_HOST'] = 'hcm.local';
$_SERVER['SERVER_NAME'] = 'hcm.local';
require 'C:/Users/adini/Local Sites/hcm/app/public/wp-load.php';
$kit = \Elementor\Plugin::$instance->kits_manager->get_active_kit();
$s = $kit->get_settings();
$out = [
  'system_colors' => $s['system_colors'] ?? [],
  'custom_colors' => $s['custom_colors'] ?? [],
  'system_typography' => $s['system_typography'] ?? [],
  'custom_typography' => $s['custom_typography'] ?? [],
];
file_put_contents($argv[1], json_encode($out));
echo "kit=" . $kit->get_id() . " colors=" . count($out['custom_colors']) . " typo=" . count($out['custom_typography']) . "\n";
