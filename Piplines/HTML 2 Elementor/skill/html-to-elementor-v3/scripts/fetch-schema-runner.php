<?php
// CLI runner for fetch-schema-snapshot.php (same-disk WordPress installs).
// Usage: php -c <site-php.ini> fetch-schema-runner.php <out.json> [wp-load.php] [site host]
// Defaults target the HCM Local site; pass explicit paths for other installs.
$out = $argv[1] ?? '';
$wpLoad = $argv[2] ?? 'C:/Users/adini/Local Sites/hcm/app/public/wp-load.php';
$host = $argv[3] ?? 'hcm.local';
if ($out === '') { fwrite(STDERR, "Usage: fetch-schema-runner.php <out.json> [wp-load.php] [host]\n"); exit(2); }
define('WP_USE_THEMES', false);
$_SERVER['HTTP_HOST'] = $host;
$_SERVER['SERVER_NAME'] = $host;
require $wpLoad;
wp_set_current_user(1);
$GLOBALS['h2e_schema_out'] = $out;
$res = require __DIR__ . '/fetch-schema-snapshot.php';
echo json_encode($res) . "\n";
