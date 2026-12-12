#!/usr/bin/env node
/**
 * Schema guardian for Elementor V3 trees (pipeline stage before Apply).
 *
 * Validates a tree (raw _elementor_data array, {content:[...]} envelope, or a
 * sections file) against a live schema snapshot (from
 * novamira/elementor-get-schema) BEFORE any write. Catches the failure class
 * that made whole applies fail silently: unknown controls, invalid enum
 * values, wrong value shapes, responsive keys without a responsive base,
 * background without background_background, stringified gaps
 * ("[object Object]"), duplicated/missing element ids, typography without
 * typography_typography=custom.
 *
 * Checks are driven by the snapshot when present; the hardcoded shape rules
 * below (flex_gap form, background classic gate, button_text_color name)
 * apply even without a snapshot because they are proven on HCM.
 *
 * Usage:
 *   node validate-against-schema.mjs <tree.json> [--schema <schema-snapshot.json>]
 *                                      [--mode v3|v4] [--warn-only]
 * Exit: 0 valid (warnings allowed) | 1 hard errors | 2 input error
 */
import {readFileSync, existsSync, statSync} from 'node:fs';
import {join, dirname} from 'node:path';

const argv = process.argv.slice(2);
let schemaPath = null, mode = 'v3', warnOnly = false;
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--schema') schemaPath = argv[++i];
  else if (argv[i] === '--mode') mode = argv[++i];
  else if (argv[i] === '--warn-only') warnOnly = true;
  else positional.push(argv[i]);
}
const treePath = positional[0];
if (!treePath) throw new Error('Usage: node validate-against-schema.mjs <tree.json> [--schema <schema-snapshot.json>] [--mode v3|v4] [--warn-only]');
if (!['v3', 'v4'].includes(mode)) { console.error(`unknown mode "${mode}" (v3|v4)`); process.exit(2); }

// ---------- load tree (accept array, {content:[...]}, or section file) ----------
function loadTree(p) {
  const raw = readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  let j;
  try { j = JSON.parse(raw); } catch (e) { console.error(`tree JSON invalid: ${e.message}`); process.exit(2); }
  if (Array.isArray(j)) return j;
  if (j && Array.isArray(j.content)) return j.content;
  if (j && Array.isArray(j.elements)) return [j];
  console.error('tree is neither an array nor a {content:[...]} envelope'); process.exit(2);
}
const tree = loadTree(treePath);

// ---------- load snapshot (optional but recommended) ----------
let snapshot = null;
const snapCandidates = [schemaPath, join(dirname(treePath), '..', 'schema-snapshot.json'), join(dirname(treePath), 'schema-snapshot.json')].filter(Boolean);
for (const c of snapCandidates) {
  if (existsSync(c)) {
    try {
      snapshot = JSON.parse(readFileSync(c, 'utf8'));
      // Freshness guard (Plumbo live find, 12.12.2026): an outdated
      // snapshot passed 77 invalid hide_* values the live validator
      // rejected at Apply. Warn loudly instead of silently trusting it;
      // refresh via scripts/fetch-schema-snapshot.php (include_styles).
      const ageDays = (Date.now() - statSync(c).mtimeMs) / 86400000;
      if (ageDays > 7) console.error(`WARNING: schema snapshot is ${Math.round(ageDays)} days old (${c}) - refresh it (fetch-schema-snapshot.php) before trusting this validation.`);
      break;
    } catch {}
  }
}
const snapWidgets = snapshot?.widgets || {};
// Live snapshots wrap controls in {controls:{...}} or {key_controls:{...}};
// the Ai2Kit fixture stores the control map directly on the widget entry.
const snapControlMap = (type) => {
  const snap = type === '__container__'
    ? (snapshot?.elements?.container || snapshot?.elements?.__container__)
    : snapWidgets[type];
  if (!snap) return null;
  if (snap.key_controls || snap.controls) return snap.key_controls || snap.controls;
  const values = Object.values(snap);
  return values.some((v) => v && typeof v === 'object' && typeof v.type === 'string' && !Array.isArray(v)) ? snap : null;
};

const errors = [];
const warnings = [];
const seenIds = new Set();
const err = (path, msg) => errors.push(`${path}: ${msg}`);
const warn = (path, msg) => warnings.push(`${path}: ${msg}`);

const BREAKPOINTS = ['widescreen', 'laptop', 'desktop', 'tablet_extra', 'tablet', 'mobile_extra', 'mobile'];
const responsiveBase = (key) => {
  const m = key.match(/^(.+)_(widescreen|laptop|tablet_extra|tablet|mobile_extra|mobile)$/);
  return m ? m[1] : null;
};
const isResponsiveOfTypo = (key) => /^typography_/.test(key);

// Known container/widget controls (live-schema derived, HCM 4.4.x). Extended
// beyond the snapshot because the snapshot only stores core controls; plugin
// controls (wpghr_*, fluid) are allowed by prefix.
const CONTAINER_KEYS_PREFIX = ['wpghr_', 'motion_fx_', 'background_motion_fx_'];
const CONTAINER_KEYS = new Set([
  'container_type','content_width','width','boxed_width','min_height','flex_direction','flex__is_row','flex__is_column',
  'flex_justify_content','flex_align_items','flex_gap','flex_wrap','flex_align_content','grid_outline','grid_columns_grid',
  'grid_rows_grid','grid_gaps','grid_auto_flow','grid_justify_items','grid_align_items','grid_justify_content','grid_align_content',
  'grid__is_row','grid__is_column','overflow','html_tag','link','border_radius','background_background','background_color',
  'background_color_stop','background_color_b','background_color_b_stop','background_gradient_type','background_gradient_angle',
  'background_gradient_position','background_image','background_position','background_xpos','background_ypos','background_attachment',
  'background_repeat','background_size','background_bg_width','background_video_link','background_video_start','background_video_end',
  'background_play_once','background_play_on_mobile','background_privacy_mode','background_video_fallback','background_slideshow_gallery',
  'background_slideshow_loop','background_slideshow_slide_duration','background_slideshow_slide_transition','background_slideshow_background_size',
  'background_slideshow_background_position','background_slideshow_lazyload','background_slideshow_ken_burns','background_slideshow_ken_burns_zoom_direction',
  'background_hover_background','background_hover_color','background_hover_color_stop','background_hover_color_b','background_hover_color_b_stop',
  'background_hover_gradient_type','background_hover_gradient_angle','background_hover_gradient_position','background_hover_image','background_hover_position',
  'background_hover_xpos','background_hover_ypos','background_hover_attachment','background_hover_repeat','background_hover_size','background_hover_bg_width',
  'background_hover_video_link','background_hover_video_start','background_hover_video_end','background_hover_play_once','background_hover_play_on_mobile',
  'background_hover_privacy_mode','background_hover_video_fallback','background_hover_slideshow_gallery','background_hover_slideshow_loop','background_hover_slideshow_slide_duration',
  'background_hover_slideshow_slide_transition','background_hover_slideshow_background_size','background_hover_slideshow_background_position','background_hover_slideshow_lazyload',
  'background_hover_slideshow_ken_burns','background_hover_slideshow_ken_burns_zoom_direction','background_hover_transition','background_motion_fx_motion_fx_scrolling',
  'background_overlay_background','background_overlay_color','background_overlay_color_stop','background_overlay_color_b','background_overlay_color_b_stop',
  'background_overlay_gradient_type','background_overlay_gradient_angle','background_overlay_gradient_position','background_overlay_image','background_overlay_position',
  'background_overlay_xpos','background_overlay_ypos','background_overlay_attachment','background_overlay_repeat','background_overlay_size','background_overlay_bg_width',
  'background_overlay_video_link','background_overlay_video_start','background_overlay_video_end','background_overlay_play_once','background_overlay_play_on_mobile',
  'background_overlay_privacy_mode','background_overlay_video_fallback','background_overlay_slideshow_gallery','background_overlay_slideshow_loop','background_overlay_slideshow_slide_duration',
  'background_overlay_slideshow_slide_transition','background_overlay_slideshow_background_size','background_overlay_slideshow_background_position','background_overlay_slideshow_lazyload',
  'background_overlay_slideshow_ken_burns','background_overlay_slideshow_ken_burns_zoom_direction','background_overlay_opacity','css_filters_css_filter','css_filters_blur',
  'css_filters_brightness','css_filters_contrast','css_filters_saturate','css_filters_hue','overlay_blend_mode','background_overlay_hover_background','background_overlay_hover_color',
  'background_overlay_hover_color_stop','background_overlay_hover_color_b','background_overlay_hover_color_b_stop','background_overlay_hover_gradient_type','background_overlay_hover_gradient_angle',
  'background_overlay_hover_gradient_position','background_overlay_hover_image','background_overlay_hover_position','background_overlay_hover_xpos','background_overlay_hover_ypos',
  'background_overlay_hover_attachment','background_overlay_hover_repeat','background_overlay_hover_size','background_overlay_hover_bg_width','background_overlay_hover_video_link',
  'background_overlay_hover_video_start','background_overlay_hover_video_end','background_overlay_hover_play_once','background_overlay_hover_play_on_mobile','background_overlay_privacy_mode',
  'background_overlay_hover_video_fallback','background_overlay_hover_slideshow_gallery','background_overlay_hover_slideshow_loop','background_overlay_hover_slideshow_slide_duration',
  'background_overlay_hover_slideshow_slide_transition','background_overlay_hover_slideshow_background_size','background_overlay_hover_slideshow_background_position','background_overlay_hover_slideshow_lazyload',
  'background_overlay_hover_slideshow_ken_burns','background_overlay_hover_slideshow_ken_burns_zoom_direction','background_overlay_hover_opacity','background_overlay_hover_transition',
  'css_filters_hover_css_filter','css_filters_hover_blur','css_filters_hover_brightness','css_filters_hover_contrast','css_filters_hover_saturate','css_filters_hover_hue',
  'border_border','border_width','border_color','border_radius','box_shadow_box_shadow_type','box_shadow_box_shadow','box_shadow_box_shadow_position',
  'border_hover_border','border_hover_width','border_hover_color','border_radius_hover','box_shadow_hover_box_shadow_type','box_shadow_hover_box_shadow','box_shadow_hover_box_shadow_position',
  'border_hover_transition','shape_divider_top','shape_divider_top_color','shape_divider_top_width','shape_divider_top_height','shape_divider_top_flip','shape_divider_top_negative',
  'shape_divider_top_above_content','shape_divider_bottom','shape_divider_bottom_color','shape_divider_bottom_width','shape_divider_bottom_height','shape_divider_bottom_flip',
  'shape_divider_bottom_negative','shape_divider_bottom_above_content','margin','padding','grid_column','grid_column_custom','grid_row','grid_row_custom',
  '_flex_align_self','_flex_order','_flex_order_custom','_flex_size','_flex_grow','_flex_shrink','position','_offset_orientation_h','_offset_x','_offset_x_end',
  '_offset_orientation_v','_offset_y','_offset_y_end','z_index','_element_id','css_classes','e_display_conditions','hide_desktop','hide_tablet','hide_mobile',
  '_attributes','custom_css','sticky','sticky_on','sticky_offset','sticky_offset_tablet','sticky_offset_mobile','sticky_effects_offset','sticky_effects_offset_tablet',
  'sticky_effects_offset_mobile','sticky_anchor_link_offset','sticky_anchor_link_offset_tablet','sticky_anchor_link_offset_mobile','sticky_parent','animation',
  'animation_tablet','animation_mobile','animation_duration','animation_delay','motion_fx_motion_fx_scrolling','motion_fx_translateY_effect','motion_fx_translateY_direction',
  'motion_fx_translateY_speed','motion_fx_translateY_affectedRange','motion_fx_translateX_effect','motion_fx_translateX_direction','motion_fx_translateX_speed',
  'motion_fx_translateX_affectedRange','motion_fx_opacity_effect','motion_fx_opacity_direction','motion_fx_opacity_speed','motion_fx_opacity_affectedRange',
  'motion_fx_blur_effect','motion_fx_blur_direction','motion_fx_blur_speed','motion_fx_blur_affectedRange','motion_fx_rotateZ_effect','motion_fx_rotateZ_direction',
  'motion_fx_rotateZ_speed','motion_fx_rotateZ_affectedRange','motion_fx_scale_effect','motion_fx_scale_direction','motion_fx_scale_speed','motion_fx_scale_affectedRange',
  'motion_fx_devices','motion_fx_range','motion_fx_motion_fx_mouse','motion_fx_mouseTrack_effect','motion_fx_mouseTrack_direction','motion_fx_mouseTrack_speed',
  'motion_fx_mouseTrack_affectedRange','motion_fx_tilt_effect','motion_fx_tilt_direction','motion_fx_tilt_speed','motion_fx_tilt_affectedRange','handle_motion_fx_asset_loading',
  '__globals__',
]);

const WIDGET_KEYS = {
  'heading': new Set(['title','link','size','header_size','align','title_color','title_hover_color','title_hover_color_transition_duration','typography_typography','typography_font_family','typography_font_size','typography_font_weight','typography_weight','typography_font_style','typography_text_transform','typography_text_decoration','typography_line_height','typography_letter_spacing','typography_word_spacing','text_stroke_text_stroke_type','text_stroke_text_stroke','text_stroke_stroke_color','text_shadow_text_shadow_type','text_shadow_text_shadow','blend_mode','_margin','_padding','_css_classes','__globals__']),
  'text-editor': new Set(['editor','drop_cap','text_columns','column_gap','text_color','link_hover_color','link_hover_color_transition_duration','typography_typography','typography_font_family','typography_font_size','typography_font_weight','typography_weight','typography_font_style','typography_text_transform','typography_text_decoration','typography_line_height','typography_letter_spacing','typography_word_spacing','text_stroke_text_stroke_type','text_stroke_text_stroke','text_stroke_stroke_color','text_shadow_text_shadow_type','text_shadow_text_shadow','blend_mode','_margin','_padding','_css_classes','__globals__']),
  'image': new Set(['image','image_size','image_custom_dimension','caption_source','caption','link_to','link','open_lightbox','align','width','height','opacity_hover','background_hover_transition','image_border_radius','border_radius','_element_width','_element_custom_width','object_position','object_fit']),
  'button': new Set(['button_type','text','link','size','selected_icon','icon_align','icon_indent','button_css_id','button_text_color','hover_color','background_color','background_hover_color','button_background_hover_background','button_background_hover_color','button_background_hover_color_stop','button_background_hover_color_b','button_background_hover_color_b_stop','button_background_hover_gradient_type','button_background_hover_gradient_angle','button_background_hover_gradient_position','border_border','border_width','border_color','button_hover_border_color','button_hover_box_shadow_type','button_hover_box_shadow','button_hover_box_shadow_position','button_hover_transition_duration','typography_typography','typography_font_family','typography_font_size','typography_font_weight','typography_weight','typography_font_style','typography_text_transform','typography_text_decoration','typography_line_height','typography_letter_spacing','typography_word_spacing','border_radius','text_padding','box_shadow_box_shadow_type','box_shadow_box_shadow','box_shadow_box_shadow_position','background_background','background_image','background_size','background_position','background_repeat','__globals__']),
  'nav-menu': new Set(['menu_name','menu','layout','align_items','pointer','animation_line','animation_framed','animation_background','animation_text','submenu_icon','dropdown','full_width','text_align','toggle','toggle_icon_normal','toggle_icon_hover_animation','toggle_icon_active','toggle_align','menu_space_between','color_menu_item','menu_typography_typography','menu_typography_font_family','menu_typography_font_size','menu_typography_font_weight','menu_typography_weight','menu_typography_font_style','menu_typography_text_transform','menu_typography_text_decoration','menu_typography_line_height','menu_typography_letter_spacing','menu_typography_word_spacing']),
  'form': new Set(['form_name','form_fields','input_size','show_labels','mark_required','label_position','button_size','button_width','step_next_label','step_previous_label','button_text','selected_button_icon','button_icon_align','button_icon_indent','button_css_id','submit_actions','submissions_metadata','email_to','email_subject','email_content','email_from','email_from_name','email_reply_to','email_to_cc','email_to_bcc','form_metadata','email_content_type','email_to_2','email_subject_2','email_content_2','email_from_2','email_from_name_2','email_reply_to_2','email_to_cc_2','email_to_bcc_2','form_metadata_2','email_content_type_2','redirect_to','webhooks','webhooks_advanced_data','form_id','form_validation','custom_messages','success_message','error_message','server_message','invalid_message','required_field_message','row_gap','column_gap','button_align','button_text_padding','button_typography_typography','button_typography_font_family','button_typography_font_size','button_typography_font_weight','button_typography_line_height','button_typography_text_transform','button_typography_letter_spacing','button_background_color','button_text_color','label_color','field_text_color','field_background_color','field_border_color','field_border_width','field_border_radius']),
  'icon-list': new Set(['icon_list','icon','icon_color','icon_typography','text_color','space','icon_indent','typography_typography','typography_font_family','typography_font_size','typography_font_weight','typography_line_height','typography_letter_spacing','__globals__']),
  'icon': new Set(['selected_icon','primary_icon_color','secondary_icon_color','icon_align','icon_indent','primary_icon_typography','secondary_icon_typography','__globals__']),
  'video': new Set(['video_type','youtube_url','vimeo_url','hosted_url','start_end','video_options','image_overlay','external_thumbnail_url','show_times','suggested_label','playlist','loop','controls','mute','custom_attributes','aspect_ratio','prevent_fullscreen','lightbox','lightbox_title','lightbox_description','thumbnail_version','video_as_background','background_fallback','defer_media_load','play_on_mobile','lazy_load','lazy_load_start','lazy_load_stop','__globals__']),
  'divider': new Set(['style','weight','color','width','gap','align','space_after','space_before','separator_color','separator_weight','separator_width','__globals__']),
  'spacer': new Set(['space','__globals__']),
  'wpghr-inline-svg': new Set(['source','svg_code','svg','svg_alt','svg_url','svg_width','svg_height','_element_width','_element_custom_width']),
};
const WIDGET_OPTS = {
  'flex_justify_content': ['flex-start','center','flex-end','space-between','space-around','space-evenly'],
  'flex_align_items': ['flex-start','center','flex-end','stretch'],
  'flex_direction': ['row','column','row-reverse','column-reverse'],
  'flex_wrap': ['nowrap','wrap'],
  'container_type': ['flex','grid'],
  'content_width': ['boxed','full'],
  'background_background': ['classic','gradient','video','slideshow'],
  'background_size': ['','auto','cover','contain','initial'],
  'background_repeat': ['','no-repeat','repeat','repeat-x','repeat-y'],
  'header_size': ['h1','h2','h3','h4','h5','h6','div','span','p'],
  'layout': ['horizontal','vertical','dropdown'],
  'dropdown': ['mobile','tablet','none'],
  'toggle': ['','burger'],
  'pointer': ['none','underline','overline','double-line','framed','background','text'],
  'align_items': ['start','center','end','justify'],
  'border_border': ['','none','solid','double','dotted','dashed','groove'],
  'html_tag': ['','div','header','footer','main','article','section','aside','nav','a','details','summary','figure','dialog'],
  'typography_text_transform': ['', 'none','uppercase','lowercase','capitalize'],
  'border_hover_border': ['','none','solid','double','dotted','dashed','groove'],
  'accordion_border_normal_border': ['','none','solid','double','dotted','dashed','groove'],
  'accordion_border_active_border': ['','none','solid','double','dotted','dashed','groove'],
  'content_border_border': ['','none','solid','double','dotted','dashed','groove'],
};

const ADVANCED_KEYS = new Set(['_margin','_padding','_css_classes','css_classes','_element_id','_element_width','_element_custom_width','_position','_offset_x','_offset_y','_offset_x_end','_offset_y_end','_z_index','_element_vertical_align','_flex_align_self','_flex_order','_flex_order_custom','_flex_size','_flex_grow','_flex_shrink','hide_desktop','hide_tablet','hide_mobile','sticky','sticky_on','sticky_offset','sticky_effects_offset','sticky_anchor_link_offset','sticky_parent','animation','animation_duration','animation_delay','custom_css','_attributes','e_display_conditions','__globals__']);
// Container controls WITHOUT responsive variants (server-proven 12.12.2026:
// border_color_tablet hard-failed a more-nutrition apply as unknown_key).
// Their _tablet/_mobile suffixed keys must error here, not at apply time.
const NONRESPONSIVE_CONTAINER_KEYS = new Set(['border_color']);
function validKeyFor(type, key) {
  const base = responsiveBase(key) || key;
  if (type === '__container__' && key !== base && NONRESPONSIVE_CONTAINER_KEYS.has(base)) return false;
  if (ADVANCED_KEYS.has(key) || ADVANCED_KEYS.has(base)) return true;
  const allowed = type === '__container__' ? CONTAINER_KEYS : (WIDGET_KEYS[type] || null);
  if (!allowed) return true; // unknown widget type: schema snapshot may know it; be lenient here, hard-fail elsewhere
  if (allowed.has(key) || allowed.has(base)) return true;
  if (CONTAINER_KEYS_PREFIX.some(p => key.startsWith(p) || base.startsWith(p))) return true;
  if (key.startsWith('wpghr_')) return true;
  const snap = snapControlMap(type);
  if (snap) {
    if (snap[key] || snap[base]) return true;
  }
  return false;
}

function checkDims(path, key, v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) { err(path, `${key} must be a dimensions object {unit,top,right,bottom,left,isLinked}`); return; }
  for (const side of ['top','right','bottom','left']) {
    if (!(side in v)) { err(path, `${key} missing side "${side}"`); return; }
  }
  for (const side of ['top','right','bottom','left']) {
    const x = v[side];
    if (typeof x === 'string' && /\[object/.test(x)) { err(path, `${key}.${side} is "[object Object]" (stringified object)`); return; }
    if (x !== '' && x !== undefined && x !== null && typeof x !== 'string' && typeof x !== 'number') { err(path, `${key}.${side} has wrong type`); return; }
  }
}
function checkGap(path, key, v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) { err(path, `${key} must be {column,row,isLinked,unit}`); return; }
  if (typeof v.column === 'object' || typeof v.row === 'object') { err(path, `${key} column/row must be strings, not objects`); return; }
  if (String(v.column) === '[object Object]' || String(v.row) === '[object Object]') { err(path, `${key} is "[object Object]" (stringified gap)`); return; }
  if (!('column' in v) || !('row' in v)) { err(path, `${key} missing column/row`); return; }
}
function checkSlider(path, key, v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) { err(path, `${key} must be {unit,size,sizes?}`); return; }
  if (typeof v.size === 'string' && /\[object/.test(v.size)) { err(path, `${key}.size is "[object Object]"`); return; }
  if (!('unit' in v) || !('size' in v)) { err(path, `${key} missing unit/size`); }
}

function validateNode(el, path) {
  const isWidget = el.elType === 'widget' || el.widgetType || el.widget_type;
  const type = el.elType === 'container' ? '__container__' : (el.widgetType || el.widget_type || null);
  const idLabel = el.id ? ` #${el.id}` : '';

  if (!el.id) err(path, `missing element id`);
  else if (seenIds.has(el.id)) err(path, `duplicate element id "${el.id}"`);
  else seenIds.add(el.id);

  if (!el.elType && !type) { err(path, `missing elType/widgetType`); return; }
  if (isWidget && !type) { err(path, `widget without widgetType`); return; }
  if (mode === 'v4' && el.elType === 'container') { warn(path + idLabel, `v4 mode: legacy container found (expected e-flexbox/e-div-block)`); }
  if (mode === 'v3' && el.elType === 'widget' && type && type.startsWith('e-')) { err(path + idLabel, `v3 mode: atomic widget "${type}" not allowed`); }

  const s = el.settings;
  if (s !== undefined && (s === null || typeof s !== 'object' || Array.isArray(s))) { err(path + idLabel, `settings must be an object`); return; }
  if (!el.elements && !isWidget) { /* containers may omit elements */ }
  if (el.elements !== undefined && !Array.isArray(el.elements)) { err(path + idLabel, `elements must be an array`); return; }

  if (s && typeof s === 'object') {
    // buttons must not carry container flex keys
    if (type === 'button') {
      for (const k of ['content_width','container_type','flex_direction','flex_wrap','flex_justify_content','flex_align_items','flex_gap','min_height']) {
        if (k in s) err(path + idLabel, `button carries container key "${k}" - move to parent container`);
      }
    }
    // typography needs the custom switch
    const hasTypo = Object.keys(s).some(k => k.startsWith('typography_') && k !== 'typography_typography');
    if (hasTypo && s.typography_typography !== 'custom') {
      warn(path + idLabel, `typography_* set without typography_typography=custom - no CSS will be generated`);
    }
    // background gate: an IMAGE without classic renders nothing (proven on
    // HCM). A plain color without background_background still paints in
    // Elementor 4.x (kit default), so that case is only a warning.
    const hasBgImage = s.background_image && (s.background_image.url || s.background_image.id);
    if (hasBgImage && type === '__container__' && s.background_background !== 'classic' && s.background_background !== 'gradient' && s.background_background !== 'video') {
      err(path + idLabel, `background_image set without background_background=classic - will not render`);
    } else if (s.background_color && type === '__container__' && !s.background_background) {
      warn(path + idLabel, `background_color without background_background - renders via kit default, but set classic for explicitness`);
    }
    for (const [key, v] of Object.entries(s)) {
      // responsive without base? (hide_* exempt: they are standalone
      // responsive controls with no desktop base by design - warning noise)
      const base = responsiveBase(key);
      if (base && base !== 'hide' && !(base in s) && !isResponsiveOfTypo(key)) {
        // typography responsive inherits desktop size; others need base present or snap defines it
        const snapHasBase = snapControlMap(type)?.[base];
        if (!snapHasBase) warn(path + idLabel, `responsive key "${key}" without base "${base}"`);
      }
      // hide_* values are device-suffixed enum strings (live validator:
      // 'hidden' is invalid_value; 'hidden-tablet' renders the hide class).
      const HIDE_WANT = {hide_desktop: 'hidden-desktop', hide_tablet: 'hidden-tablet', hide_mobile: 'hidden-mobile'};
      if (key in HIDE_WANT && v !== HIDE_WANT[key]) err(path + idLabel, `${key} value "${v}" must be "${HIDE_WANT[key]}" (live validator-proven spelling)`);
      if (v === '[object Object]') { err(path + idLabel, `${key} is "[object Object]"`); continue; }
      if (typeof v === 'string' && /\[object Object\]/.test(v)) { err(path + idLabel, `${key} contains "[object Object]"`); continue; }
      // enum check
      const optKey = base && !isResponsiveOfTypo(key) ? null : key;
      if (optKey && WIDGET_OPTS[optKey] && typeof v === 'string') {
        if (!WIDGET_OPTS[optKey].includes(v)) err(path + idLabel, `${key} value "${v}" not in opts [${WIDGET_OPTS[optKey].join(', ')}]`);
      }
      // shape checks
      if (key === 'flex_gap' || key === 'grid_gaps') checkGap(path + idLabel, key, v);
      else if (key === 'border_radius' || key === 'padding' || key === 'margin' || key === '_padding' || key === '_margin' || key === 'text_padding') checkDims(path + idLabel, key, v);
      else if (['width','min_height','boxed_width','background_color_stop','background_color_b_stop','background_overlay_opacity','typography_font_size','typography_line_height','typography_letter_spacing'].includes(base || key)) checkSlider(path + idLabel, key, v);
      // key validity (hard for known types, warn for others)
      if (!validKeyFor(type, key)) {
        if (snapshot && type !== '__container__' && !snapControlMap(type)) {
          // Snapshot gap (e.g. nav-menu missing from the Ai2Kit fixture):
          // the snapshot cannot adjudicate this type and the hardcoded lists
          // are partial, so warn instead of hard-failing proven live keys.
          warn(path + idLabel, `${type} unknown control "${key}" (type missing from snapshot - lenient)`);
        } else if (WIDGET_KEYS[type] || type === '__container__') err(path + idLabel, `${type} unknown control "${key}"`);
        else warn(path + idLabel, `${type} control "${key}" not in snapshot (unknown widget type, lenient)`);
      }
    }
    // form select options must be string (proven on HCM: array of {value} fatals)
    if (type === 'form' && Array.isArray(s.form_fields)) {
      s.form_fields.forEach((f, fi) => {
        if (f.field_type === 'select' && Array.isArray(f.field_options)) {
          err(path + idLabel, `form_fields[${fi}] select field_options is an array - use newline-joined string (array form triggers fatal)`);
        }
        for (const req of ['custom_id','field_type','field_label','width']) {
          if (!(req in f)) err(path + idLabel, `form_fields[${fi}] missing "${req}"`);
        }
      });
    }
    // images need real URLs for frontend (local paths render broken)
    if (type === 'image' && s.image) {
      const url = String(s.image.url || '');
      if (url && !/^https?:\/\//i.test(url) && !url.startsWith('/')) {
        warn(path + idLabel, `image url "${url.slice(0, 80)}" is not an absolute URL - resolves relative to page (likely broken unless patched at apply)`);
      }
    }
  }

  (el.elements || []).forEach((c, i) => validateNode(c, `${path}.elements[${i}]`));
}

tree.forEach((root, i) => validateNode(root, `content[${i}]`));

const fails = warnOnly ? [] : errors;
console.log(`schema validation (${mode}): ${tree.length} roots`);
console.log(`  errors: ${errors.length} | warnings: ${warnings.length}${snapshot ? ' | snapshot: found' : ' | snapshot: NONE (hardcoded rules only)'}`);
for (const e of errors.slice(0, 40)) console.log(`  ERROR: ${e}`);
if (errors.length > 40) console.log(`  ... and ${errors.length - 40} more errors`);
for (const w of warnings.slice(0, 20)) console.log(`  warn: ${w}`);
if (warnings.length > 20) console.log(`  ... and ${warnings.length - 20} more warnings`);
if (fails.length) { console.error('SCHEMA VALIDATION FAILED'); process.exit(1); }
if (warnOnly && errors.length) console.log('SCHEMA VALIDATION FAILED (--warn-only: exit 0)');
console.log('Schema validation OK.');
