<?php
/**
 * Handwritten clamp() -> Fluid Design System presets (Section 3, see references/fluid-design-system.md).
 *
 * Stages via $GLOBALS['gi_stage']: analyze | presets | transform | verify
 * Pure vw clamps only. vh/svh, cqw/cqh and wpghr_* (plugin-internal JS) controls stay untouched.
 *
 * Configuration (set before require):
 *   $GLOBALS['gi_post_ids']  = [1512,1513,1514];            // elementor documents to convert (page, header, footer)
 *   $GLOBALS['gi_workdir']   = ABSPATH.'wp-content/uploads/fluid-convert';  // backup + fluid-map.json
 *   $GLOBALS['gi_var_remap'] = ['var(--arts-fluid-preset--old-id)' => 'clamp(2rem, 3.2vw, 3.4rem)']; // optional, for test presets
 *
 * Run via Novamira execute-php (or WP bootstrap outside webroot):
 *   $GLOBALS['gi_stage']='analyze';   return require '<this-file>';
 *   $GLOBALS['gi_stage']='presets';   return require '<this-file>';
 *   $GLOBALS['gi_stage']='transform'; return require '<this-file>';
 *   ... then invalidate Elementor files cache, reload the page, stage='verify'.
 * Back up _elementor_data/_elementor_page_settings of all posts BEFORE transform.
 */
if (!defined('ABSPATH')) exit;
$GLOBALS['gi_post_ids']  = $GLOBALS['gi_post_ids']  ?? [1512,1513,1514];
$GLOBALS['gi_workdir']   = $GLOBALS['gi_workdir']   ?? ABSPATH.'wp-content/uploads/fluid-convert';
$GLOBALS['gi_var_remap'] = $GLOBALS['gi_var_remap'] ?? [];
$GLOBALS['gi_id_prefix'] = $GLOBALS['gi_id_prefix'] ?? 'gi-';

function gi_pure_re() { return '/^clamp\(\s*(-?[\d.]+)(px|rem)\s*,\s*(-?[\d.]+)vw\s*,\s*(-?[\d.]+)(px|rem)\s*\)$/'; }
function gi_clamp_parts($f) {
    if (!preg_match(gi_pure_re(), trim($f), $m)) return null;
    return ['min'=>$m[1]+0,'minUnit'=>$m[2],'coef'=>$m[3]+0,'max'=>$m[4]+0,'maxUnit'=>$m[5],
            'key'=>trim($f)];
}
function gi_preset_id($p, $group) {
    $n = function($x){ $s = rtrim(rtrim(number_format($x,4,'.',''), '0'), '.'); return str_replace('-','m', str_replace('.','p',$s)); };
    return ($GLOBALS['gi_id_prefix'] ?? 'gi-').($group==='typography'?'typo':'space').'-'.$n($p['min']).$p['minUnit'].'-'.$n($p['max']).$p['maxUnit'].'-'.$n($p['coef']).'vw';
}
function gi_screens($p) {
    $toPx = function($v,$u){ return $u==='rem' ? $v*16 : $v; };
    $minPx = $toPx($p['min'],$p['minUnit']); $maxPx = $toPx($p['max'],$p['maxUnit']);
    $smin = (int) round($minPx*100/$p['coef']);
    $smax = (int) round($smin + ($maxPx-$minPx)*100/$p['coef']);
    if ($smax <= $smin) $smax = $smin+1;
    return [$smin,$smax];
}
function gi_collect_add(&$formulas, $skey, $str) {
    $p = gi_clamp_parts($str);
    if ($p) { $formulas[$p['key']][$skey] = ($formulas[$p['key']][$skey]??0)+1; return; }
    if (preg_match_all('/clamp\(\s*-?[\d.]+(?:px|rem)\s*,\s*-?[\d.]+vw\s*,\s*-?[\d.]+(?:px|rem)\s*\)/', $str, $mm)) {
        foreach ($mm[0] as $inner) { $ip=gi_clamp_parts($inner); if($ip) $formulas[$ip['key']][$skey.'(wrapper)'] = ($formulas[$ip['key']][$skey.'(wrapper)']??0)+1; }
    }
}
function gi_collect($node, $settingsKey, &$formulas) {
    if (!is_array($node)) return;
    $skip = ($settingsKey !== null && strpos($settingsKey,'wpghr')===0);
    if (!$skip && isset($node['unit'])) {
        if (isset($node['size']) && is_string($node['size'])) gi_collect_add($formulas, $settingsKey, $node['size']);
        foreach (['top','right','bottom','left','row','column'] as $side) {
            if (isset($node[$side]) && is_string($node[$side])) gi_collect_add($formulas, $settingsKey, $node[$side]);
        }
    }
    foreach ($node as $val) if (is_array($val)) gi_collect($val, $settingsKey, $formulas);
}
function gi_posts_data() {
    $posts = $GLOBALS['gi_post_ids'];
    $out = [];
    foreach ($posts as $id) { $d = json_decode(get_post_meta($id,'_elementor_data',true), true); if (is_array($d)) $out[$id] = $d; }
    return $out;
}
function gi_all_formulas() {
    $formulas = [];
    foreach (gi_posts_data() as $data) {
        // walk elements, track top-level setting key context
        $walkEl = function($node) use (&$walkEl, &$formulas) {
            if (!is_array($node)) return;
            if (isset($node['settings']) && is_array($node['settings'])) {
                foreach ($node['settings'] as $skey => $sval) {
                    if (is_array($sval)) gi_collect($sval, $skey, $formulas);
                }
            }
            foreach ($node as $v) if (is_array($v)) $walkEl($v);
        };
        $walkEl($data);
    }
    return $formulas;
}

$stage = $GLOBALS['gi_stage'] ?? 'analyze';

if ($stage === 'analyze') {
    $formulas = gi_all_formulas();
    $bare = [];
    $walk = function($node) use (&$walk, &$bare) {
        if (!is_array($node)) return;
        if (isset($node['unit']) && ($node['unit']??null)==='custom') {
            foreach (['top','right','bottom','left','row','column'] as $side) {
                if (isset($node[$side]) && is_string($node[$side]) && $node[$side] !== '' && preg_match('/^-?[\d.]+$/', $node[$side])) {
                    $bare[$node[$side]] = ($bare[$node[$side]]??0)+1;
                }
            }
        }
        foreach ($node as $v) if (is_array($v)) $walk($v);
    };
    foreach (gi_posts_data() as $d) $walk($d);
    return ['formula_count'=>count($formulas), 'formulas'=>$formulas, 'bare_number_sides'=>$bare];
}

if ($stage === 'presets') {
    $formulas = gi_all_formulas();
    $kit = \Elementor\Plugin::$instance->kits_manager->get_active_kit();
    $typoKeys = ['typography_font_size','typography_font_size_tablet','typography_font_size_mobile'];
    $map = []; $created = []; $skipped = [];
    foreach ($formulas as $key => $ctx) {
        $p = gi_clamp_parts($key); if (!$p) continue;
        $isTypo = false; $onlyTypo = true;
        foreach (array_keys($ctx) as $c) {
            $base = preg_replace('/\(wrapper\)$/','',$c);
            if (in_array($base, $typoKeys, true)) $isTypo = true; else $onlyTypo = false;
        }
        $group = $isTypo ? 'typography' : 'spacing';
        $control = $group==='typography' ? 'fluid_typography_presets' : 'fluid_spacing_presets';
        $pid = gi_preset_id($p, $group);
        list($smin,$smax) = gi_screens($p);
        $item = [
            '_id' => $pid,
            'title' => strtoupper(rtrim($GLOBALS['gi_id_prefix'] ?? 'gi-','-')).' '.($group==='typography'?'Typo':'Space').' '.$p['min'].$p['minUnit'].'–'.$p['max'].$p['maxUnit'].' · '.str_replace('.',',',$p['coef']).'vw',
            'min' => ['size'=>$p['min'],'unit'=>$p['minUnit']],
            'max' => ['size'=>$p['max'],'unit'=>$p['maxUnit']],
            'override_screen_width_enabled' => 'yes',
            'overriden_min_screen_width' => $smin,
            'overriden_max_screen_width' => $smax,
        ];
        try {
            $existing = \Arts\FluidDesignSystem\Services\KitRepeaterService::get_item($kit, $control, $pid);
            $skipped[] = $pid.' (exists)';
        } catch (Throwable $e) {
            \Arts\FluidDesignSystem\Services\KitRepeaterService::add_item($kit, $control, $item);
            $created[] = $pid;
        }
        $map[$key] = ['id'=>$pid,'group'=>$group,'control'=>$control,'var'=>'var(--arts-fluid-preset--'.$pid.')','smin'=>$smin,'smax'=>$smax,'ctx'=>$ctx];
    }
    wp_mkdir_p($GLOBALS['gi_workdir']);
    file_put_contents($GLOBALS['gi_workdir'].'/fluid-map.json', json_encode($map, JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES));
    return ['map_count'=>count($map),'created'=>$created,'skipped'=>$skipped,'map'=>$map];
}

if ($stage === 'transform') {
    $map = json_decode(file_get_contents($GLOBALS['gi_workdir'].'/fluid-map.json'), true);
    if (!is_array($map)) return ['error'=>'no map'];
    $remap = $GLOBALS['gi_var_remap']; // old var string => formula key in map (e.g. from an earlier test preset)
    $stats = ['slider_fluid'=>0,'dims_fluid'=>0,'dims_kept_custom'=>0,'wrapper_inner'=>0,'dedup_removed'=>0,'oldvar_remapped'=>0];
    $innerRe = '/clamp\(\s*(-?[\d.]+)(px|rem)\s*,\s*(-?[\d.]+)vw\s*,\s*(-?[\d.]+)(px|rem)\s*\)/';
    $convertStr = function($s, &$didPure) use ($map, $innerRe, &$stats) {
        $didPure = false;
        $p = gi_clamp_parts($s);
        if ($p && isset($map[$p['key']])) { $didPure = true; return $map[$p['key']]['var']; }
        if (strpos($s,'clamp(')!==false) {
            $out = preg_replace_callback($innerRe, function($m) use ($map, &$stats) {
                $k = trim($m[0]); $p = gi_clamp_parts($k);
                if ($p && isset($map[$p['key']])) { $stats['wrapper_inner']++; return $map[$p['key']]['var']; }
                return $m[0];
            }, $s);
            return $out;
        }
        return $s;
    };
    $processVal = function($val, $skey) use ($convertStr, &$stats, $remap, $map) {
        if (!is_array($val) || strpos($skey,'wpghr')===0) return $val;
        // remap a previously created test preset var (slider size) onto the deterministic preset
        if (isset($val['size']) && is_string($val['size']) && isset($remap[$val['size']])) {
            $targetKey = $remap[$val['size']];
            if (isset($map[$targetKey])) { $val['size'] = $map[$targetKey]['var']; $stats['oldvar_remapped']++; }
            return $val;
        }
        // slider
        if (isset($val['unit']) && isset($val['size']) && is_string($val['size'])) {
            if (($val['unit']??null) === 'custom') {
                $did=false; $new = $convertStr($val['size'], $did);
                if ($did) { $val['size'] = $new; $val['unit'] = 'fluid'; $stats['slider_fluid']++; return $val; }
                $val['size'] = $new; // wrapper inner replaced, unit stays custom
                return $val;
            }
            return $val;
        }
        // dimensions / gaps
        if (isset($val['unit']) && (isset($val['top'])||isset($val['row']))) {
            if (($val['unit']??null) !== 'custom') return $val;
            $convertedAny = false;
            foreach (['top','right','bottom','left','row','column'] as $side) {
                if (isset($val[$side]) && is_string($val[$side]) && $val[$side] !== '') {
                    $did=false; $new = $convertStr($val[$side], $did);
                    if ($did) $convertedAny = true;
                    $val[$side] = $new;
                }
            }
            if ($convertedAny) {
                $safe = true;
                foreach (['top','right','bottom','left','row','column'] as $side) {
                    if (!isset($val[$side]) || !is_string($val[$side]) || $val[$side]==='') continue;
                    $sv = $val[$side];
                    if (preg_match('/^-?[\d.]+$/', $sv)) { $safe = false; break; } // bare number needs unit append
                }
                if ($safe) { $val['unit'] = 'fluid'; $stats['dims_fluid']++; }
                else $stats['dims_kept_custom']++;
            }
            return $val;
        }
        return $val;
    };
    $results = [];
    foreach (gi_posts_data() as $pidPost => $data) {
        $walkEl = function($node) use (&$walkEl, $processVal, &$stats) {
            if (!is_array($node)) return $node;
            if (isset($node['settings']) && is_array($node['settings'])) {
                foreach ($node['settings'] as $skey => $sval) {
                    if (is_array($sval)) $node['settings'][$skey] = $processVal($sval, $skey);
                }
                // responsive dedup: unset tablet/mobile identical to base
                foreach (array_keys($node['settings']) as $k) {
                    if (preg_match('/^(.+)_(tablet|mobile)$/', $k, $m)) {
                        $base = $m[1];
                        if (array_key_exists($base, $node['settings']) && $node['settings'][$k] === $node['settings'][$base]) {
                            unset($node['settings'][$k]); $stats['dedup_removed']++;
                        }
                    }
                }
            }
            foreach ($node as $k => $v) { if (is_array($v)) $node[$k] = $walkEl($v); }
            return $node;
        };
        $newData = $walkEl($data);
        $saved = update_post_meta($pidPost, '_elementor_data', wp_slash(wp_json_encode($newData)));
        wp_cache_delete($pidPost, 'post_meta');
        clean_post_cache($pidPost);
        $back = json_decode(get_post_meta($pidPost,'_elementor_data',true), true);
        $results[$pidPost] = ['saved'=>$saved, 'readback_ok'=>($back === $newData), 'bytes'=>strlen(json_encode($back))];
    }
    return ['stats'=>$stats, 'posts'=>$results];
}

if ($stage === 'verify') {
    $out = [];
    $countFluid = 0; $countPureVwLeft = 0; $countVhLeft = 0; $countWpghrVwLeft = 0;
    $walk = function($node) use (&$walk, &$countFluid, &$countPureVwLeft, &$countVhLeft) {
        if (!is_array($node)) return;
        if (isset($node['unit']) && ($node['unit']??null)==='fluid') $countFluid++;
        foreach ($node as $v) {
            if (is_string($v) && preg_match(gi_pure_re(), trim($v))) $countPureVwLeft++;
            if (is_string($v) && preg_match('/clamp\([^)]*(svh|vh)[^)]*\)/', $v)) $countVhLeft++;
            if (is_array($v)) $walk($v);
        }
    };
    foreach (gi_posts_data() as $id=>$d) $walk($d);
    $out['fluid_values']=$countFluid; $out['pure_vw_clamps_left']=$countPureVwLeft; $out['vh_clamps_left']=$countVhLeft;
    return $out;
}
return ['error'=>'unknown stage'];
