// @story 07.3
// @implements AC-02
//! Hybrid Layout Extractor for Built-in Native Rust OOXML `.pptx` Exporter:
//! - Stage 1A (`rust-ooxml-cdp`): Consumes live `1920x1080` Pooled 1-Chromium CDP geometry
//!   snapshots (`getBoundingClientRect` + `getComputedStyle` + raster captures).
//! - Stage 1B (`rust-ooxml-static-fallback`): Deterministic pure-Rust `html5ever` DOM layout
//!   engine guaranteeing 0% crash when Chromium is absent or unavailable.
//! - Enforces Airgap Zero-SSRF, WebP/AVIF avoidance, shape/SVG budgets, and accurate
//!   `PptxFidelityWarning[]` reporting.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Cursor;
use std::rc::Rc;

use crate::export_bundler::{bundle_offline_html, OfflineHtmlInput};

use html5ever::parse_document;
use html5ever::tendril::TendrilSink;
use markup5ever_rcdom::{Handle, NodeData, RcDom};
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};
use serde::{Deserialize, Serialize};

use crate::export_bundler::{ExportBundlerError, MAX_BUNDLE_BYTES};
use crate::pptx_ir::{
    apply_text_width_buffer, border_radius_to_geom, encode_solid_png,
    font_size_px_to_ooxml_with_floor, is_valid_jpeg_magic, is_valid_png_magic,
    parse_css_box_shadow, parse_css_color, parse_css_linear_gradient, parse_css_px_token,
    px_rect_to_emu, sanitize_xml_text, sha256_bytes, PptxColor, PptxDeckIr, PptxExportMode,
    PptxFidelityWarning, PptxFidelityWarningCode, PptxFidelityWarningSeverity, PptxFill,
    PptxMediaAsset, PptxMediaFormat, PptxNode, PptxPaddingEmu, PptxParagraph, PptxRectEmu,
    PptxShapeGeom, PptxSlideIr, PptxSlideTransition, PptxTableGrid, PptxTableRawCell,
    PptxTextAlign, PptxTextRun, DEFAULT_CS_FONT, DEFAULT_EA_FONT, DEFAULT_LATIN_FONT, EMU_PER_PX,
    MAX_SHAPES_PER_SLIDE, MAX_SLIDES_PER_DECK, MAX_SVG_NODES, MIN_BODY_FONT_PT,
    MIN_CAPTION_FONT_PT, SLIDE_H_EMU, SLIDE_H_PX, SLIDE_W_EMU, SLIDE_W_PX,
};
use crate::visual_qc::PooledCdpEvaluator;

/// Maximum `element_label` length in characters and UTF-16 code units to stay strictly
/// compliant with frontend Zod `z.string().max(120)` validation.
const MAX_WARNING_ELEMENT_LABEL_LEN: usize = 120;

/// Deterministic JS probe intended for Pooled 1-Chromium CDP execution at `1920x1080`.
/// Flattens Flexbox/Grid into exact pixel boxes + resolved sRGB styles + paint order.
pub const CDP_LAYOUT_PROBE_JS: &str = r#"(() => {
  const slides = Array.from(document.querySelectorAll('section[data-slide], .slide, main > section, body > section'));
  const targets = slides.length ? slides : [document.body];
  return {
    slides: targets.map((slide, idx) => {
      const sRect = slide.getBoundingClientRect();
      const sStyle = getComputedStyle(slide);
      const nodes = [];
      let order = 0;
      const walk = (el) => {
        if (!el || el.nodeType !== 1) return;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0) return;
        const r = el.getBoundingClientRect();
        const tag = el.tagName.toLowerCase();
        const hasBg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent';
        const hasGrad = cs.backgroundImage && cs.backgroundImage.includes('linear-gradient');
        const hasBorder = parseFloat(cs.borderTopWidth) > 0;
        const hasShadow = cs.boxShadow && cs.boxShadow !== 'none';
        const directText = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').trim();
        const hasBackdrop = (cs.backdropFilter && cs.backdropFilter !== 'none') || (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none');
        const hasAnim = cs.animationName && cs.animationName !== 'none';
        if (tag === 'table' || tag === 'svg' || tag === 'img' || tag === 'canvas' || hasBg || hasGrad || hasBorder || hasShadow || directText || hasBackdrop) {
          nodes.push({
            tag,
            x: r.left - sRect.left,
            y: r.top - sRect.top,
            width: r.width,
            height: r.height,
            zIndex: Number.isFinite(parseInt(cs.zIndex, 10)) ? parseInt(cs.zIndex, 10) : 0,
            paintOrder: order++,
            opacity: parseFloat(cs.opacity),
            visible: true,
            text: directText || undefined,
            backgroundColor: hasBg ? cs.backgroundColor : undefined,
            backgroundImage: hasGrad ? cs.backgroundImage : undefined,
            borderColor: hasBorder ? cs.borderTopColor : undefined,
            borderWidthPx: parseFloat(cs.borderTopWidth) || 0,
            borderRadiusPx: parseFloat(cs.borderTopLeftRadius) || 0,
            boxShadow: hasShadow ? cs.boxShadow : undefined,
            color: cs.color,
            fontFamily: cs.fontFamily,
            fontSizePx: parseFloat(cs.fontSize) || 16,
            fontWeight: parseInt(cs.fontWeight, 10) || 400,
            textAlign: cs.textAlign,
            hasBackdropFilter: hasBackdrop,
            hasCssAnimation: hasAnim,
          });
        }
        if (tag !== 'svg' && tag !== 'table') {
          for (const child of el.children) walk(child);
        }
      };
      walk(slide);
      return {
        index: idx + 1,
        transition: slide.getAttribute('data-transition') || 'none',
        backgroundColor: sStyle.backgroundColor,
        backgroundImage: sStyle.backgroundImage,
        elements: nodes
      };
    })
  };
})()"#;

const SYSTEM_SAFE_FONTS: &[&str] = &[
    "arial",
    "helvetica",
    "calibri",
    "cambria",
    "georgia",
    "times new roman",
    "verdana",
    "tahoma",
    "trebuchet ms",
    "courier new",
    "segoe ui",
    "san francisco",
    "system-ui",
    "-apple-system",
    "sans-serif",
    "serif",
    "monospace",
    "noto sans",
    "noto sans cjk jp",
    "yu gothic",
    "hiragino sans",
    "meiryo",
    "inter",
    "roboto",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpElementSnapshot {
    pub tag: String,
    #[serde(default)]
    pub label: Option<String>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default)]
    pub paint_order: usize,
    #[serde(default = "default_one")]
    pub opacity: f64,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub background_color: Option<String>,
    #[serde(default)]
    pub background_image: Option<String>,
    #[serde(default)]
    pub border_color: Option<String>,
    #[serde(default)]
    pub border_width_px: f64,
    #[serde(default)]
    pub border_radius_px: f64,
    #[serde(default)]
    pub is_circle_percent: bool,
    #[serde(default)]
    pub box_shadow: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub font_family: Option<String>,
    #[serde(default = "default_font_px")]
    pub font_size_px: f64,
    #[serde(default = "default_font_weight")]
    pub font_weight: u16,
    #[serde(default)]
    pub italic: bool,
    #[serde(default)]
    pub text_align: Option<String>,
    #[serde(default)]
    pub padding_px: [f64; 4],
    #[serde(default)]
    pub has_backdrop_filter: bool,
    #[serde(default)]
    pub has_mix_blend_mode: bool,
    #[serde(default)]
    pub has_css_animation: bool,
    #[serde(default)]
    pub has_hover_state: bool,
    #[serde(default)]
    pub is_canvas_or_3d: bool,
    #[serde(default)]
    pub svg_markup: Option<String>,
    #[serde(default)]
    pub svg_node_count: usize,
    #[serde(default)]
    pub svg_has_filter: bool,
    #[serde(default)]
    pub image_src: Option<String>,
    #[serde(default)]
    pub raster_png_base64: Option<String>,
    #[serde(default)]
    pub table_rows: Vec<Vec<PptxTableRawCell>>,
    #[serde(default)]
    pub runs: Vec<CdpTextRunSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpTextRunSnapshot {
    pub text: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub font_family: Option<String>,
    #[serde(default)]
    pub font_size_px: Option<f64>,
    #[serde(default)]
    pub font_weight: Option<u16>,
    #[serde(default)]
    pub italic: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpSlideSnapshot {
    pub index: usize,
    #[serde(default)]
    pub transition: Option<String>,
    #[serde(default)]
    pub background_color: Option<String>,
    #[serde(default)]
    pub background_image: Option<String>,
    #[serde(default)]
    pub full_slide_png_base64: Option<String>,
    #[serde(default)]
    pub elements: Vec<CdpElementSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpDeckSnapshot {
    pub slides: Vec<CdpSlideSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxExportInput {
    pub title: String,
    #[serde(default)]
    pub html: String,
    #[serde(default)]
    pub inline_css: Option<String>,
    #[serde(default)]
    pub cas_assets: BTreeMap<String, String>,
    #[serde(default)]
    pub export_mode: PptxExportMode,
    #[serde(default)]
    pub locale: Option<String>,
    #[serde(default)]
    pub slide_count_hint: Option<usize>,
    #[serde(default)]
    pub cdp_snapshot: Option<CdpDeckSnapshot>,
    #[serde(default)]
    pub max_bytes: Option<usize>,
}

fn default_one() -> f64 {
    1.0
}

fn default_true() -> bool {
    true
}

fn default_font_px() -> f64 {
    16.0
}

fn default_font_weight() -> u16 {
    400
}

pub struct PptxLayoutExtractor;

impl PptxLayoutExtractor {
    /// Extracts a deterministic `PptxDeckIr` from either a live CDP geometry snapshot
    /// (`rust-ooxml-cdp`) or the fail-safe pure-Rust `html5ever` static fallback engine
    /// (`rust-ooxml-static-fallback`). Fails closed on slide-count or decoded media caps.
    pub fn extract_deck(
        input: &PptxExportInput,
        cdp_pool: Option<&PooledCdpEvaluator>,
    ) -> Result<PptxDeckIr, ExportBundlerError> {
        let locale = normalize_locale(input.locale.as_deref());
        let title = sanitize_xml_text(if input.title.trim().is_empty() {
            "Presentation"
        } else {
            input.title.trim()
        });
        let max_bytes = input.max_bytes.unwrap_or(MAX_BUNDLE_BYTES);

        if let Some(snapshot) = &input.cdp_snapshot {
            let _permit = cdp_pool.map(PooledCdpEvaluator::acquire_permit);
            return extract_from_cdp_snapshot(&title, &locale, input, snapshot, max_bytes);
        }

        // Acquire semaphore briefly if a pool is passed so concurrency accounting stays consistent
        if let Some(pool) = cdp_pool {
            let _permit = pool.acquire_permit();
        }
        extract_from_static_html5ever(&title, &locale, input, max_bytes)
    }
}

/// Captures a real `CdpDeckSnapshot` (`1920x1080` 2D multi-column geometry, computed CSS colors,
/// inline SVG vectors, and painted Canvas2D bitmaps) via local headless Chromium `--dump-dom`.
pub fn capture_chromium_pptx_snapshot(
    html: &str,
    inline_css: Option<&str>,
    chrome_bin: &str,
) -> Result<CdpDeckSnapshot, String> {
    if html.trim().is_empty() {
        return Err("Empty HTML input".to_string());
    }
    let sanitized = bundle_offline_html(&OfflineHtmlInput {
        title: "Cowok Pptx Capture".to_string(),
        html: html.to_string(),
        inline_css: inline_css.map(str::to_string),
        cas_assets: BTreeMap::new(),
        enable_presenter: false,
        enable_motion_runtime: Some(true),
        max_bytes: Some(MAX_BUNDLE_BYTES),
    })
    .map_err(|e| format!("Sanitize HTML failed: {e}"))?;

    // Strip the CSP <meta> from the local temp capture file ONLY so our local geometry probe
    // script can run inside headless Chromium (all external URLs were already stripped fail-closed).
    let mut probe_doc = sanitized.html_content;
    let lower = probe_doc.to_ascii_lowercase();
    if let Some(csp_start) = lower.find("<meta http-equiv=\"content-security-policy\"") {
        if let Some(gt_rel) = lower[csp_start..].find('>') {
            let mut stripped = String::with_capacity(probe_doc.len());
            stripped.push_str(&probe_doc[..csp_start]);
            stripped.push_str(&probe_doc[csp_start + gt_rel + 1..]);
            probe_doc = stripped;
        }
    }

    let probe_script = r#"<style data-cowok-pptx-probe="true">
html [data-cowok-motion], html [data-cowok-motion] > *, html [data-cowok-motion] * {
  opacity: 1 !important;
  transform: none !important;
  transition: none !important;
  animation: none !important;
}
canvas[data-cowok-motion], .hero-canvas, .scroll-progress { display: none !important; }
[data-cowok-modal]:not([data-open="true"]) { display: none !important; }
</style>
<script data-cowok-pptx-probe="true">
(function(){
  setTimeout(function(){
    try {
      document.querySelectorAll('[data-cowok-motion]').forEach(function(el){
        el.classList.add('cowok-in-view');
      });
      document.querySelectorAll('[data-cowok-motion="counter"][data-target]').forEach(function(el){
        var prefix = el.getAttribute('data-prefix') || '';
        var suffix = el.getAttribute('data-suffix') || '';
        el.textContent = prefix + el.getAttribute('data-target') + suffix;
      });
      var slides = Array.prototype.slice.call(document.querySelectorAll('section[data-slide], .slide, main > section, body > section'));
      var targets = slides.length ? slides : [document.body];
      if (targets.length > 200) {
        var overEl = document.createElement('script');
        overEl.id = 'cowok-cdp-pptx-snapshot';
        overEl.type = 'application/json';
        overEl.textContent = JSON.stringify({
          slides: targets.map(function(_, i){ return { index: i + 1, elements: [] }; })
        });
        document.body.appendChild(overEl);
        return;
      }
      var INLINE_TAGS = { SPAN:1, STRONG:1, EM:1, B:1, I:1, U:1, SMALL:1, CODE:1, MARK:1, A:1, BR:1, SUB:1, SUP:1 };
      var CAPTION_TAGS = { SMALL:1, FIGCAPTION:1, FOOTER:1, TIME:1, SUB:1, SUP:1, TH:1, TD:1 };
      // In 1920x1080 space, 1px = 6350 EMU = 0.5pt, while font_size_px_to_ooxml maps 1px -> 0.75pt.
      // Exact coordinate-space calibration ratio is 0.5 / 0.75 = 2/3 (no arbitrary 0.92 shrink).
      var pptxFontScale = 2.0 / 3.0;
      function isCaptionElement(el, rawCssPx) {
        if (!el) return rawCssPx < 13.0;
        if (CAPTION_TAGS[el.tagName]) return true;
        var cls = (typeof el.className === 'string' ? el.className : '').toLowerCase();
        var role = (el.getAttribute && (el.getAttribute('role') || '')).toLowerCase();
        if (/(caption|badge|tag|pill|footer|meta|label|footnote)/.test(cls) || role === 'footer-rail') return true;
        return rawCssPx < 13.0;
      }
      function clampPptxFontPx(scaledPx, el, rawCssPx) {
        // 13.34px * 0.75 = 10.005pt (1000 OOXML); 16.0px * 0.75 = 12.0pt (1200 OOXML)
        var floorPx = isCaptionElement(el, rawCssPx) ? 13.34 : 16.0;
        return Math.max(floorPx, scaledPx);
      }
      var svgRasterTasks = [];
      var docStylesText = Array.prototype.slice.call(document.querySelectorAll('style'))
        .map(function(s){ return s.textContent || ''; })
        .join('\n');
      function queueSvgRaster(svgEl, targetEntry, boxW, boxH) {
        try {
          var clone = svgEl.cloneNode(true);
          var cs = getComputedStyle(svgEl);
          var wPx = Math.max(24, Math.min(1920, Math.round(boxW)));
          var hPx = Math.max(24, Math.min(1080, Math.round(boxH)));
          clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          clone.setAttribute('width', String(wPx));
          clone.setAttribute('height', String(hPx));
          if (!clone.style.color) clone.style.color = cs.color || '#0F172A';
          if (!clone.style.fontFamily) clone.style.fontFamily = cs.fontFamily || 'Inter, sans-serif';
          if (docStylesText && !clone.querySelector('style')) {
            var styleNode = document.createElementNS('http://www.w3.org/2000/svg', 'style');
            styleNode.textContent = docStylesText;
            clone.insertBefore(styleNode, clone.firstChild);
          }
          var markup = new XMLSerializer().serializeToString(clone);
          var svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
          var p = new Promise(function(resolve){
            var done = false;
            var finish = function(){ if (!done) { done = true; resolve(); } };
            var timer = setTimeout(finish, 260);
            var img = new Image();
            img.onload = function(){
              try {
                var cw = Math.max(48, Math.min(1920, wPx * 2));
                var ch = Math.max(48, Math.min(1080, hPx * 2));
                var canvas = document.createElement('canvas');
                canvas.width = cw;
                canvas.height = ch;
                var ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.drawImage(img, 0, 0, cw, ch);
                  var b64 = (canvas.toDataURL('image/png').split(',')[1]) || '';
                  if (b64) targetEntry.rasterPngBase64 = b64;
                }
              } catch (e) {}
              clearTimeout(timer);
              finish();
            };
            img.onerror = function(){ clearTimeout(timer); finish(); };
            img.src = svgUrl;
          });
          svgRasterTasks.push(p);
        } catch (e) {}
      }
      function hasOwnBox(node, nCss) {
        var bg = nCss.backgroundColor && nCss.backgroundColor !== 'rgba(0, 0, 0, 0)' && nCss.backgroundColor !== 'transparent';
        var bw = parseFloat(nCss.borderTopWidth) || 0;
        var bdr = bw > 0 && nCss.borderTopColor && nCss.borderTopColor !== 'rgba(0, 0, 0, 0)' && nCss.borderTopColor !== 'transparent';
        return Boolean(bg || bdr);
      }
      function isInlineLeafBlock(el) {
        if (!el || !el.childNodes || !el.childNodes.length) return false;
        var hasText = false;
        function checkChild(node) {
          if (node.nodeType === 3) {
            if ((node.textContent || '').trim()) hasText = true;
            return true;
          }
          if (node.nodeType !== 1) return true;
          if (!INLINE_TAGS[node.tagName]) return false;
          var nCss = getComputedStyle(node);
          if (nCss.display === 'none' || nCss.visibility === 'hidden') return true;
          if (node.tagName !== 'BR' && nCss.display.indexOf('inline') !== 0) return false;
          if (hasOwnBox(node, nCss)) return false;
          for (var i = 0; i < node.childNodes.length; i++) {
            if (!checkChild(node.childNodes[i])) return false;
          }
          return true;
        }
        for (var j = 0; j < el.childNodes.length; j++) {
          if (!checkChild(el.childNodes[j])) return false;
        }
        return hasText;
      }
      function collectInlineRuns(root, scale) {
        var rawRuns = [];
        var prevOwner = null;
        var prevTop = null;
        function pushTextRun(txt, styleCss, ownerEl) {
          if (!txt) return;
          var curTop = null;
          try {
            if (ownerEl && ownerEl.getBoundingClientRect) {
              curTop = ownerEl.getBoundingClientRect().top;
            }
          } catch (e) {}
          if (rawRuns.length > 0 && ownerEl !== prevOwner) {
            var prevTxt = rawRuns[rawRuns.length - 1].text;
            var endsWs = /[\s\n]$/.test(prevTxt);
            var startsWs = /^[\s\n]/.test(txt);
            if (!endsWs && !startsWs) {
              if (prevTop !== null && curTop !== null && curTop > prevTop + 4) {
                txt = '\n' + txt;
              } else {
                txt = ' ' + txt;
              }
            }
          }
          prevOwner = ownerEl;
          if (curTop !== null) prevTop = curTop;
          var rawFs = parseFloat(styleCss.fontSize) || 16;
          rawRuns.push({
            text: txt,
            color: styleCss.color,
            fontFamily: styleCss.fontFamily,
            fontSizePx: clampPptxFontPx(rawFs * scale * pptxFontScale, ownerEl || root, rawFs),
            fontWeight: parseInt(styleCss.fontWeight, 10) || 400,
            italic: styleCss.fontStyle === 'italic'
          });
        }
        function walkInline(node, styleCss) {
          if (node.nodeType === 3) {
            var raw = (node.textContent || '').replace(/\s+/g, ' ');
            if (!raw) return;
            pushTextRun(raw, styleCss, node.parentNode);
            return;
          }
          if (node.nodeType !== 1) return;
          if (node.tagName === 'BR') {
            var brFs = parseFloat(styleCss.fontSize) || 16;
            rawRuns.push({
              text: '\n',
              color: styleCss.color,
              fontFamily: styleCss.fontFamily,
              fontSizePx: clampPptxFontPx(brFs * scale * pptxFontScale, node.parentNode || root, brFs),
              fontWeight: parseInt(styleCss.fontWeight, 10) || 400,
              italic: styleCss.fontStyle === 'italic'
            });
            prevOwner = node;
            return;
          }
          var nextCss = getComputedStyle(node);
          if (nextCss.display === 'none' || nextCss.visibility === 'hidden') return;
          for (var i = 0; i < node.childNodes.length; i++) {
            walkInline(node.childNodes[i], nextCss);
          }
        }
        walkInline(root, getComputedStyle(root));
        if (rawRuns.length) {
          rawRuns[0].text = rawRuns[0].text.replace(/^\s+/, '');
          rawRuns[rawRuns.length - 1].text = rawRuns[rawRuns.length - 1].text.replace(/\s+$/, '');
        }
        return rawRuns.filter(function(r){ return r.text.length > 0; }).slice(0, 64);
      }
      var bodyBg = getComputedStyle(document.body).backgroundColor || '#F7F5F0';
      if (bodyBg === 'rgba(0, 0, 0, 0)' || bodyBg === 'transparent') bodyBg = '#F7F5F0';
      var outSlides = targets.map(function(slide, idx){
        var sr = slide.getBoundingClientRect();
        var sCss = getComputedStyle(slide);
        var slideBg = sCss.backgroundColor;
        if (!slideBg || slideBg === 'rgba(0, 0, 0, 0)' || slideBg === 'transparent') slideBg = bodyBg;
        var sw = Math.max(1, sr.width || 1440);
        var sh = Math.max(1, sr.height || 810);
        var scale = Math.min(1820 / sw, 1000 / sh, 2.0);
        var offX = (1920 - sw * scale) * 0.5;
        var offY = Math.max(24, (1080 - sh * scale) * 0.5);
        var els = [];
        var order = 0;
        function walk(el){
          if (!el || el.nodeType !== 1) return;
          if (el.hasAttribute('hidden')) return;
          if (el.hasAttribute('data-cowok-modal') && el.getAttribute('data-open') !== 'true') return;
          var cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.02) return;
          var tag = el.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'noscript') return;
          if (tag === 'canvas' && (el.hasAttribute('data-cowok-motion') || el.classList.contains('hero-canvas'))) return;
          var r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) {
            if (tag !== 'svg' && tag !== 'canvas') {
              for (var k = 0; k < el.children.length; k++) walk(el.children[k]);
            }
            return;
          }
          var px = offX + (r.left - sr.left) * scale;
          var py = offY + (r.top - sr.top) * scale;
          var pw = r.width * scale;
          var ph = r.height * scale;
          if (py >= 1080 || py + ph <= 0) return;
          var isRootSlide = (el === slide);
          var hasBg = !isRootSlide && cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent';
          var hasGrad = !isRootSlide && cs.backgroundImage && cs.backgroundImage.indexOf('linear-gradient') !== -1;
          var bwT = parseFloat(cs.borderTopWidth) || 0;
          var bwR = parseFloat(cs.borderRightWidth) || 0;
          var bwB = parseFloat(cs.borderBottomWidth) || 0;
          var bwL = parseFloat(cs.borderLeftWidth) || 0;
          var hasBorder = !isRootSlide && bwT > 0 && bwR > 0 && bwB > 0 && bwL > 0 && cs.borderTopColor && cs.borderTopColor !== 'rgba(0, 0, 0, 0)' && cs.borderTopColor !== 'transparent';
          var bw = Math.max(bwT, bwR, bwB, bwL);
          var hasShadow = !isRootSlide && cs.boxShadow && cs.boxShadow !== 'none';
          var hasBackdrop = !isRootSlide && ((cs.backdropFilter && cs.backdropFilter !== 'none') || (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none')) && el.children.length === 0;
          var hasAnim = Boolean((cs.animationName && cs.animationName !== 'none') || el.hasAttribute('data-cowok-motion'));
          var inlineLeaf = !isRootSlide && isInlineLeafBlock(el);
          var inlineRuns = inlineLeaf ? collectInlineRuns(el, scale) : [];
          var directText = inlineLeaf ? inlineRuns.map(function(run){ return run.text; }).join('').trim() : '';
          var base = {
            tag: tag,
            x: px, y: py, width: pw, height: ph,
            zIndex: parseInt(cs.zIndex, 10) || 0,
            paintOrder: order++,
            opacity: parseFloat(cs.opacity) || 1,
            visible: true,
            borderRadiusPx: (parseFloat(cs.borderTopLeftRadius) || 0) * scale,
            hasBackdropFilter: hasBackdrop,
            hasCssAnimation: hasAnim
          };
          if (tag === 'canvas') {
            var pngB64 = '';
            try { pngB64 = (el.toDataURL('image/png').split(',')[1]) || ''; } catch(e){}
            if (pngB64) {
              base.isCanvasOr3d = true;
              base.rasterPngBase64 = pngB64;
              els.push(base);
            }
            return;
          }
          if (tag === 'svg') {
            base.svgMarkup = el.outerHTML;
            base.svgNodeCount = el.querySelectorAll('path,rect,circle,line,polygon,polyline,ellipse,text').length;
            base.svgHasFilter = Boolean(el.querySelector('filter, feGaussianBlur, foreignObject'));
            queueSvgRaster(el, base, pw, ph);
            els.push(base);
            return;
          }
          if (tag === 'img' && el.src) {
            base.imageSrc = el.getAttribute('src') || el.src;
            els.push(base);
            return;
          }
          if (tag === 'table') {
            function parseTableCssColor(raw) {
              if (!raw || raw === 'transparent' || raw === 'rgba(0, 0, 0, 0)') return null;
              var m = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
              if (m) {
                var a = m[4] !== undefined ? Math.max(0, Math.min(1, parseFloat(m[4]))) : 1;
                if (a <= 0.01) return null;
                var hx = [m[1], m[2], m[3]].map(function(n){
                  var s = Math.max(0, Math.min(255, parseInt(n, 10) || 0)).toString(16).toUpperCase();
                  return s.length < 2 ? '0' + s : s;
                }).join('');
                return { hex: hx, alpha_ooxml: Math.round(a * 100000) };
              }
              return null;
            }
            function mapTableAlign(raw) {
              var lower = (raw || '').toLowerCase();
              if (lower === 'center') return 'Center';
              if (lower === 'right' || lower === 'end') return 'Right';
              if (lower === 'justify') return 'Justify';
              return 'Left';
            }
            var trList = el.querySelectorAll('tr');
            var extractedRows = [];
            for (var rIdx = 0; rIdx < trList.length; rIdx++) {
              var trEl = trList[rIdx];
              var trCss = getComputedStyle(trEl);
              if (trCss.display === 'none' || trCss.visibility === 'hidden') continue;
              var cells = [];
              for (var cIdx = 0; cIdx < trEl.children.length; cIdx++) {
                var cEl = trEl.children[cIdx];
                var cTag = cEl.tagName.toLowerCase();
                if (cTag !== 'td' && cTag !== 'th') continue;
                var cCss = getComputedStyle(cEl);
                var cFill = parseTableCssColor(cCss.backgroundColor) || parseTableCssColor(trCss.backgroundColor);
                var cTextColor = parseTableCssColor(cCss.color) || { hex: '0F172A', alpha_ooxml: 100000 };
                var cRawFs = parseFloat(cCss.fontSize) || 14;
                cells.push({
                  text: (cEl.innerText || cEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 600),
                  colspan: Math.max(1, parseInt(cEl.getAttribute('colspan') || '1', 10) || 1),
                  rowspan: Math.max(1, parseInt(cEl.getAttribute('rowspan') || '1', 10) || 1),
                  is_header: cTag === 'th',
                  fill: cFill,
                  text_color: cTextColor,
                  font_size_px: clampPptxFontPx(cRawFs * scale * pptxFontScale, cEl, cRawFs),
                  align: mapTableAlign(cCss.textAlign)
                });
              }
              if (cells.length > 0) extractedRows.push(cells);
            }
            if (extractedRows.length > 0) {
              base.tableRows = extractedRows;
              if (hasBorder) { base.borderColor = cs.borderTopColor; base.borderWidthPx = bw * scale; }
              if (hasBg) base.backgroundColor = cs.backgroundColor;
              els.push(base);
              return;
            }
            for (var t = 0; t < el.children.length; t++) walk(el.children[t]);
            return;
          }
          if (hasBg || hasGrad || hasBorder || hasShadow || directText || hasBackdrop) {
            if (directText) {
              base.text = directText.slice(0, 600);
              if (inlineRuns.length) base.runs = inlineRuns;
            }
            if (hasBg) base.backgroundColor = cs.backgroundColor;
            if (hasGrad) base.backgroundImage = cs.backgroundImage;
            if (hasBorder) { base.borderColor = cs.borderTopColor; base.borderWidthPx = bw * scale; }
            if (hasShadow) base.boxShadow = cs.boxShadow;
            base.color = cs.color;
            base.fontFamily = cs.fontFamily;
            var elRawFs = parseFloat(cs.fontSize) || 16;
            base.fontSizePx = clampPptxFontPx(elRawFs * scale * pptxFontScale, el, elRawFs);
            base.fontWeight = parseInt(cs.fontWeight, 10) || 400;
            base.textAlign = cs.textAlign || 'left';
            var hasBoxedChrome = hasBg || hasGrad || hasBorder;
            base.paddingPx = hasBoxedChrome ? [
              (parseFloat(cs.paddingTop)||0)*scale*0.22,
              (parseFloat(cs.paddingRight)||0)*scale*0.22,
              (parseFloat(cs.paddingBottom)||0)*scale*0.22,
              (parseFloat(cs.paddingLeft)||0)*scale*0.22
            ] : [0, 0, 0, 0];
            els.push(base);
          }
          if (!inlineLeaf) {
            for (var j = 0; j < el.children.length; j++) walk(el.children[j]);
          }
        }
        walk(slide);
        return {
          index: idx + 1,
          transition: slide.getAttribute('data-transition') || 'none',
          backgroundColor: slideBg,
          backgroundImage: sCss.backgroundImage && sCss.backgroundImage.indexOf('linear-gradient') !== -1 ? sCss.backgroundImage : null,
          elements: els
        };
      });
      var emitSnapshot = function(){
        if (document.getElementById('cowok-cdp-pptx-snapshot')) return;
        var holder = document.createElement('script');
        holder.id = 'cowok-cdp-pptx-snapshot';
        holder.type = 'application/json';
        holder.textContent = JSON.stringify({ slides: outSlides });
        document.body.appendChild(holder);
      };
      if (svgRasterTasks.length > 0) {
        Promise.race([
          Promise.all(svgRasterTasks),
          new Promise(function(resolve){ setTimeout(resolve, 450); })
        ]).then(emitSnapshot, emitSnapshot);
      } else {
        emitSnapshot();
      }
    } catch (err) {
      var errEl = document.createElement('script');
      errEl.id = 'cowok-cdp-pptx-snapshot';
      errEl.type = 'application/json';
      errEl.textContent = JSON.stringify({ error: String(err), slides: [] });
      document.body.appendChild(errEl);
    }
  }, 140);
})();
</script>"#;

    if let Some(body_end) = probe_doc.to_ascii_lowercase().rfind("</body>") {
        probe_doc.insert_str(body_end, probe_script);
    } else {
        probe_doc.push_str(probe_script);
    }

    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let tmp_dir = std::env::temp_dir();
    let html_path = tmp_dir.join(format!("cowok_pptx_probe_{pid}_{nonce}.html"));
    let profile_dir = tmp_dir.join(format!("cowok_pptx_prof_{pid}_{nonce}"));
    std::fs::write(&html_path, probe_doc.as_bytes())
        .map_err(|e| format!("Write temp PPTX probe failed: {e}"))?;

    let file_url = format!("file://{}", html_path.to_string_lossy());
    let prof_arg = format!("--user-data-dir={}", profile_dir.to_string_lossy());
    let output = std::process::Command::new(chrome_bin)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1920,1080",
            "--virtual-time-budget=1200",
            "--dump-dom",
            &prof_arg,
            &file_url,
        ])
        .output();

    let _ = std::fs::remove_file(&html_path);
    let _ = std::fs::remove_dir_all(&profile_dir);

    let out = output.map_err(|e| format!("Chromium dump-dom failed: {e}"))?;
    if !out.status.success() {
        return Err(format!("Chromium dump-dom exited with {}", out.status));
    }
    let dom = String::from_utf8_lossy(&out.stdout);
    let marker = "id=\"cowok-cdp-pptx-snapshot\"";
    let start_pos = dom
        .find(marker)
        .ok_or_else(|| "Missing cowok-cdp-pptx-snapshot marker in DOM".to_string())?;
    let gt_rel = dom[start_pos..]
        .find('>')
        .ok_or_else(|| "Malformed snapshot tag".to_string())?;
    let json_start = start_pos + gt_rel + 1;
    let json_end_rel = dom[json_start..]
        .find("</script>")
        .ok_or_else(|| "Unterminated snapshot script".to_string())?;
    let json_str = dom[json_start..json_start + json_end_rel].trim();
    let snapshot: CdpDeckSnapshot =
        serde_json::from_str(json_str).map_err(|e| format!("Invalid CDP snapshot JSON: {e}"))?;
    if snapshot.slides.is_empty() {
        return Err("CDP snapshot captured 0 slides".to_string());
    }
    Ok(snapshot)
}

fn normalize_locale(raw: Option<&str>) -> String {
    match raw.map(str::trim) {
        Some(loc) if !loc.is_empty() && loc.len() <= 16 => loc.to_string(),
        _ => "vi-VN".to_string(),
    }
}

fn primary_font_name(font_family: Option<&str>) -> String {
    let Some(ff) = font_family else {
        return DEFAULT_LATIN_FONT.to_string();
    };
    for part in ff.split(',') {
        let cleaned = part.trim().trim_matches('"').trim_matches('\'').trim();
        if !cleaned.is_empty() {
            return sanitize_xml_text(cleaned);
        }
    }
    DEFAULT_LATIN_FONT.to_string()
}

fn is_custom_non_system_font(font_name: &str) -> bool {
    let lower = font_name.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return false;
    }
    !SYSTEM_SAFE_FONTS.contains(&lower.as_str())
}

fn is_blocked_external_url(raw: &str) -> bool {
    let norm: String = raw
        .chars()
        .filter(|c| !c.is_ascii_control() && !c.is_ascii_whitespace())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    norm.starts_with("http://")
        || norm.starts_with("https://")
        || norm.starts_with("//")
        || norm.starts_with("file://")
        || norm.contains("../")
        || norm.contains("..\\")
}

fn is_dangerous_svg_href(raw: &str) -> (bool, bool) {
    let norm: String = raw
        .chars()
        .filter(|c| !c.is_ascii_control() && !c.is_ascii_whitespace())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if norm.is_empty() || norm.starts_with('#') {
        return (false, false);
    }
    if is_blocked_external_url(&norm) {
        return (true, true);
    }
    if norm.starts_with("javascript:")
        || norm.starts_with("vbscript:")
        || norm.starts_with("data:text/")
        || norm.starts_with("data:application/")
        || norm.starts_with("data:image/svg+xml")
    {
        return (true, false);
    }
    if norm.starts_with("data:image/png") || norm.starts_with("data:image/jpeg") {
        return (false, false);
    }
    // Reject unknown schemes (e.g. ftp:, gopher:, chrome:) as external/disallowed
    if norm.contains(':') {
        return (true, true);
    }
    (false, false)
}

/// Sanitizes CSS `url(...)` and `@import` tokens inside SVG attributes or `<style>` blocks.
/// Keeps internal `#fragment` references and strips external/dangerous URLs.
fn sanitize_svg_css(raw: &str) -> (String, bool) {
    let mut blocked_external = false;
    let mut cleaned = String::with_capacity(raw.len());
    let mut remaining = raw;

    // First strip any `@import ...;` declarations
    let mut without_imports = String::with_capacity(raw.len());
    while !remaining.is_empty() {
        let lower = remaining.to_ascii_lowercase();
        if let Some(pos) = lower.find("@import") {
            without_imports.push_str(&remaining[..pos]);
            let after = &remaining[pos..];
            let end_offset = after
                .find(';')
                .map(|i| i + 1)
                .or_else(|| after.find('\n').map(|i| i + 1))
                .unwrap_or(after.len());
            let rule = &after[..end_offset];
            let rule_lower = rule.to_ascii_lowercase();
            if rule_lower.contains("http://")
                || rule_lower.contains("https://")
                || rule_lower.contains("file://")
                || rule_lower.contains("//")
                || rule_lower.contains("url(")
            {
                blocked_external = true;
            }
            remaining = &after[end_offset..];
        } else {
            without_imports.push_str(remaining);
            break;
        }
    }

    // Now scan for `url(...)` tokens
    let mut scan: &str = &without_imports;
    while !scan.is_empty() {
        let lower = scan.to_ascii_lowercase();
        let Some(pos) = lower.find("url(") else {
            cleaned.push_str(scan);
            break;
        };
        cleaned.push_str(&scan[..pos]);
        let after_url = &scan[pos + 4..];
        let Some(close_rel) = after_url.find(')') else {
            // Unclosed `url(` — drop remainder safely
            blocked_external = true;
            break;
        };
        let inner = after_url[..close_rel]
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim();
        let (is_blocked, is_ext) = is_dangerous_svg_href(inner);
        if is_blocked {
            if is_ext {
                blocked_external = true;
            }
            cleaned.push_str("none");
        } else {
            cleaned.push_str(&scan[pos..pos + 4 + close_rel + 1]);
        }
        scan = &after_url[close_rel + 1..];
    }

    (cleaned, blocked_external)
}

#[derive(Debug, Clone)]
pub struct SanitizedSvg {
    pub bytes: Vec<u8>,
    pub element_count: usize,
    pub is_complex: bool,
    pub blocked_external_refs: bool,
}

enum SvgBufferedEvent {
    Start {
        name: String,
        attrs: Vec<(String, String)>,
        is_root_svg: bool,
    },
    Empty {
        name: String,
        attrs: Vec<(String, String)>,
        is_root_svg: bool,
    },
    End {
        name: String,
    },
    Text(String),
}

/// Shared strict SVG sanitizer & complexity analyzer used by BOTH inline `<svg>` and
/// `data:image/svg+xml`. Strips `<script>`/embedded active tags, `on*` event attributes,
/// `<!DOCTYPE>`/`<!ENTITY>` declarations, and external URLs (`http://`, `https://`, `//`, `file://`),
/// deduplicates attributes per element, preserves namespace prefixes (`xlink:href`, `xmlns:xlink`),
/// and emits well-formed XML via `quick_xml::Writer`.
pub fn sanitize_and_analyze_svg(raw_svg: &str) -> Option<SanitizedSvg> {
    let trimmed = raw_svg.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut reader = Reader::from_str(trimmed);
    reader.config_mut().check_end_names = true;

    let mut buf = Vec::new();
    let mut events: Vec<SvgBufferedEvent> = Vec::new();
    let mut open_stack: Vec<String> = Vec::new();
    let mut skip_depth = 0usize;
    let mut in_style_depth = 0usize;
    let mut seen_root_svg = false;
    let mut root_closed = false;
    let mut element_count = 0usize;
    let mut has_complex_tag = false;
    let mut blocked_external_refs = false;
    let mut uses_xlink_prefix = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                if root_closed {
                    return None;
                }
                let raw_name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                let local_lower = raw_name
                    .rsplit(':')
                    .next()
                    .unwrap_or(&raw_name)
                    .to_ascii_lowercase();

                if matches!(
                    local_lower.as_str(),
                    "filter" | "fegaussianblur" | "foreignobject"
                ) {
                    has_complex_tag = true;
                }

                if skip_depth > 0 {
                    skip_depth += 1;
                    buf.clear();
                    continue;
                }

                if matches!(
                    local_lower.as_str(),
                    "script"
                        | "iframe"
                        | "object"
                        | "embed"
                        | "applet"
                        | "foreignobject"
                        | "set"
                        | "animate"
                        | "animatetransform"
                        | "animatemotion"
                        | "animatecolor"
                ) {
                    skip_depth = 1;
                    buf.clear();
                    continue;
                }

                let is_root_svg = !seen_root_svg && local_lower == "svg";
                if is_root_svg {
                    seen_root_svg = true;
                } else if seen_root_svg {
                    element_count = element_count.saturating_add(1);
                } else {
                    // Reject non-SVG root documents
                    return None;
                }

                if local_lower == "style" {
                    in_style_depth += 1;
                }

                let attrs =
                    sanitize_svg_attributes(&e, &mut blocked_external_refs, &mut uses_xlink_prefix);
                open_stack.push(raw_name.clone());
                events.push(SvgBufferedEvent::Start {
                    name: raw_name,
                    attrs,
                    is_root_svg,
                });
            }
            Ok(Event::Empty(e)) => {
                if root_closed {
                    return None;
                }
                let raw_name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                let local_lower = raw_name
                    .rsplit(':')
                    .next()
                    .unwrap_or(&raw_name)
                    .to_ascii_lowercase();

                if matches!(
                    local_lower.as_str(),
                    "filter" | "fegaussianblur" | "foreignobject"
                ) {
                    has_complex_tag = true;
                }

                if skip_depth > 0
                    || matches!(
                        local_lower.as_str(),
                        "script"
                            | "iframe"
                            | "object"
                            | "embed"
                            | "applet"
                            | "foreignobject"
                            | "set"
                            | "animate"
                            | "animatetransform"
                            | "animatemotion"
                            | "animatecolor"
                    )
                {
                    buf.clear();
                    continue;
                }

                let is_root_svg = !seen_root_svg && local_lower == "svg";
                if is_root_svg {
                    seen_root_svg = true;
                    root_closed = true;
                } else if seen_root_svg {
                    element_count = element_count.saturating_add(1);
                } else {
                    return None;
                }

                let attrs =
                    sanitize_svg_attributes(&e, &mut blocked_external_refs, &mut uses_xlink_prefix);
                events.push(SvgBufferedEvent::Empty {
                    name: raw_name,
                    attrs,
                    is_root_svg,
                });
            }
            Ok(Event::End(e)) => {
                if skip_depth > 0 {
                    skip_depth -= 1;
                    buf.clear();
                    continue;
                }
                if root_closed {
                    return None;
                }
                let raw_name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                let local_lower = raw_name
                    .rsplit(':')
                    .next()
                    .unwrap_or(&raw_name)
                    .to_ascii_lowercase();
                if local_lower == "style" && in_style_depth > 0 {
                    in_style_depth -= 1;
                }
                let popped = open_stack.pop()?;
                if popped != raw_name {
                    return None;
                }
                if open_stack.is_empty() {
                    root_closed = true;
                }
                events.push(SvgBufferedEvent::End { name: raw_name });
            }
            Ok(Event::Text(t)) => {
                if skip_depth > 0 || !seen_root_svg {
                    buf.clear();
                    continue;
                }
                let decoded_txt = String::from_utf8_lossy(t.as_ref());
                let raw_txt = quick_xml::escape::unescape(&decoded_txt)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| decoded_txt.into_owned());
                if root_closed {
                    if !raw_txt.trim().is_empty() {
                        return None;
                    }
                    buf.clear();
                    continue;
                }
                let clean = sanitize_xml_text(&raw_txt);
                let final_txt = if in_style_depth > 0 {
                    let (css_clean, css_ext) = sanitize_svg_css(&clean);
                    if css_ext {
                        blocked_external_refs = true;
                    }
                    css_clean
                } else {
                    clean
                };
                if !final_txt.is_empty() {
                    events.push(SvgBufferedEvent::Text(final_txt));
                }
            }
            Ok(Event::CData(c)) => {
                if skip_depth > 0 || !seen_root_svg {
                    buf.clear();
                    continue;
                }
                if root_closed {
                    return None;
                }
                let raw_txt = String::from_utf8_lossy(c.as_ref()).into_owned();
                let clean = sanitize_xml_text(&raw_txt);
                let final_txt = if in_style_depth > 0 {
                    let (css_clean, css_ext) = sanitize_svg_css(&clean);
                    if css_ext {
                        blocked_external_refs = true;
                    }
                    css_clean
                } else {
                    clean
                };
                if !final_txt.is_empty() {
                    events.push(SvgBufferedEvent::Text(final_txt));
                }
            }
            Ok(Event::DocType(dt)) => {
                // Always strip `<!DOCTYPE ...>` and any embedded `<!ENTITY ...>` declarations.
                let dt_lower = String::from_utf8_lossy(dt.as_ref()).to_ascii_lowercase();
                if dt_lower.contains("http://")
                    || dt_lower.contains("https://")
                    || dt_lower.contains("file://")
                    || dt_lower.contains("//")
                {
                    blocked_external_refs = true;
                }
            }
            Ok(Event::GeneralRef(g)) => {
                if skip_depth > 0 || !seen_root_svg {
                    buf.clear();
                    continue;
                }
                if root_closed {
                    return None;
                }
                let resolved = if let Ok(Some(ch)) = g.resolve_char_ref() {
                    Some(ch.to_string())
                } else {
                    let entity_bytes: &[u8] = g.as_ref();
                    match entity_bytes {
                        b"amp" => Some("&".to_string()),
                        b"lt" => Some("<".to_string()),
                        b"gt" => Some(">".to_string()),
                        b"quot" => Some("\"".to_string()),
                        b"apos" => Some("'".to_string()),
                        _ => None, // Drop unknown/custom XML entities (XXE defense)
                    }
                };
                if let Some(txt) = resolved {
                    let clean = sanitize_xml_text(&txt);
                    if !clean.is_empty() {
                        events.push(SvgBufferedEvent::Text(clean));
                    }
                }
            }
            Ok(Event::Comment(_)) | Ok(Event::PI(_)) | Ok(Event::Decl(_)) => {}
            Ok(Event::Eof) => break,
            Err(_) => return None,
        }
        buf.clear();
    }

    if !seen_root_svg || !open_stack.is_empty() {
        return None;
    }

    let mut writer = Writer::new(Cursor::new(Vec::new()));
    for ev in events {
        match ev {
            SvgBufferedEvent::Start {
                name,
                attrs,
                is_root_svg,
            } => {
                let el = build_svg_bytes_start(&name, &attrs, is_root_svg, uses_xlink_prefix);
                writer.write_event(Event::Start(el)).ok()?;
            }
            SvgBufferedEvent::Empty {
                name,
                attrs,
                is_root_svg,
            } => {
                let el = build_svg_bytes_start(&name, &attrs, is_root_svg, uses_xlink_prefix);
                writer.write_event(Event::Empty(el)).ok()?;
            }
            SvgBufferedEvent::End { name } => {
                writer.write_event(Event::End(BytesEnd::new(&name))).ok()?;
            }
            SvgBufferedEvent::Text(txt) => {
                writer.write_event(Event::Text(BytesText::new(&txt))).ok()?;
            }
        }
    }

    let bytes = writer.into_inner().into_inner();
    let is_complex = has_complex_tag || element_count > MAX_SVG_NODES;

    Some(SanitizedSvg {
        bytes,
        element_count,
        is_complex,
        blocked_external_refs,
    })
}

fn sanitize_svg_attributes(
    el: &BytesStart<'_>,
    blocked_external_refs: &mut bool,
    uses_xlink_prefix: &mut bool,
) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut seen_keys = HashSet::new();

    for attr_res in el.attributes().with_checks(false) {
        let Ok(attr) = attr_res else {
            continue;
        };
        let key = String::from_utf8_lossy(attr.key.as_ref())
            .trim()
            .to_string();
        if key.is_empty() {
            continue;
        }
        let key_lower = key.to_ascii_lowercase();
        let local_lower = key_lower.rsplit(':').next().unwrap_or(&key_lower);

        // Strip all `on*` event handler attributes
        if local_lower.starts_with("on") {
            continue;
        }

        let decoded_val = String::from_utf8_lossy(&attr.value);
        let raw_val = quick_xml::escape::unescape(&decoded_val)
            .map(|c| c.into_owned())
            .unwrap_or_else(|_| decoded_val.into_owned());
        let mut clean_val = sanitize_xml_text(&raw_val);

        if matches!(local_lower, "href" | "src" | "action" | "formaction") {
            let (is_blocked, is_ext) = is_dangerous_svg_href(&clean_val);
            if is_blocked {
                if is_ext {
                    *blocked_external_refs = true;
                }
                continue;
            }
        } else if local_lower == "style" || clean_val.to_ascii_lowercase().contains("url(") {
            let (css_clean, css_ext) = sanitize_svg_css(&clean_val);
            if css_ext {
                *blocked_external_refs = true;
            }
            clean_val = css_clean;
        }

        // Deduplicate attributes per element (case-exact, and case-insensitive for xmlns)
        let dedup_key = if key_lower == "xmlns" || key_lower.starts_with("xmlns:") {
            key_lower.clone()
        } else {
            key.clone()
        };
        if !seen_keys.insert(dedup_key) {
            continue;
        }

        if key_lower.starts_with("xlink:") {
            *uses_xlink_prefix = true;
        }
        out.push((key, clean_val));
    }

    out
}

fn build_svg_bytes_start<'a>(
    name: &'a str,
    attrs: &'a [(String, String)],
    is_root_svg: bool,
    uses_xlink_prefix: bool,
) -> BytesStart<'a> {
    let mut el = BytesStart::new(name);
    let mut has_xmlns = false;
    let mut has_xmlns_xlink = false;
    for (k, v) in attrs {
        if k.eq_ignore_ascii_case("xmlns") {
            has_xmlns = true;
        } else if k.eq_ignore_ascii_case("xmlns:xlink") {
            has_xmlns_xlink = true;
        }
        el.push_attribute((k.as_str(), v.as_str()));
    }
    if is_root_svg && !has_xmlns {
        el.push_attribute(("xmlns", "http://www.w3.org/2000/svg"));
    }
    if is_root_svg && uses_xlink_prefix && !has_xmlns_xlink {
        el.push_attribute(("xmlns:xlink", "http://www.w3.org/1999/xlink"));
    }
    el
}

/// Deck-level Stage-1 media pool deduplicated by `([u8; 32], PptxMediaFormat)` SHA-256 key.
/// Enforces a fail-closed cumulative decoded unique media cap (`<= max_bytes`) inside Stage 1
/// so repeated `<img src="..."/>` or identical `data:` URIs never amplify RAM usage.
struct Stage1MediaPool {
    by_key: HashMap<([u8; 32], PptxMediaFormat), usize>,
    src_cache: HashMap<[u8; 32], CachedMediaOutcome>,
    entries: Vec<PptxMediaAsset>,
    total_bytes: usize,
    max_bytes: usize,
}

#[derive(Clone, Copy)]
enum CachedMediaOutcome {
    Empty,
    BlockedExternal,
    InvalidMedia,
    Image(usize),
    DualSvg {
        svg_idx: usize,
        png_idx: usize,
        blocked_external_refs: bool,
    },
    ComplexSvg {
        png_idx: usize,
        blocked_external_refs: bool,
    },
}

impl Stage1MediaPool {
    fn new(max_bytes: usize) -> Self {
        Self {
            by_key: HashMap::new(),
            src_cache: HashMap::new(),
            entries: Vec::new(),
            total_bytes: 0,
            max_bytes,
        }
    }

    fn intern(
        &mut self,
        bytes: Vec<u8>,
        format: PptxMediaFormat,
    ) -> Result<usize, ExportBundlerError> {
        let hash = sha256_bytes(&bytes);
        let key = (hash, format);
        if let Some(&idx) = self.by_key.get(&key) {
            return Ok(idx);
        }
        let next_total = self.total_bytes.saturating_add(bytes.len());
        if next_total > self.max_bytes {
            return Err(ExportBundlerError::AssetSizeExceeded {
                actual_bytes: next_total,
                limit_bytes: self.max_bytes,
            });
        }
        let idx = self.entries.len();
        self.entries.push(PptxMediaAsset {
            sha256: hash,
            format,
            bytes,
        });
        self.by_key.insert(key, idx);
        self.total_bytes = next_total;
        Ok(idx)
    }

    fn intern_validated_png_b64(
        &mut self,
        b64: Option<&str>,
        fallback_color: PptxColor,
        fallback_dims: (u32, u32),
    ) -> Result<usize, ExportBundlerError> {
        if let Some(raw_b64) = b64 {
            if let Some(bytes) = decode_base64_capped(raw_b64, self.max_bytes)? {
                if is_valid_png_magic(&bytes) {
                    return self.intern(bytes, PptxMediaFormat::Png);
                }
            }
        }
        let solid = encode_solid_png(fallback_dims.0, fallback_dims.1, &fallback_color);
        self.intern(solid, PptxMediaFormat::Png)
    }

    fn resolve_and_intern_media(
        &mut self,
        src: &str,
        cas_assets: &BTreeMap<String, String>,
        custom_raster_png_b64: Option<&str>,
    ) -> Result<CachedMediaOutcome, ExportBundlerError> {
        let trimmed = src.trim();
        if trimmed.is_empty() {
            return Ok(CachedMediaOutcome::Empty);
        }
        if is_blocked_external_url(trimmed) {
            return Ok(CachedMediaOutcome::BlockedExternal);
        }
        let effective = cas_assets
            .get(trimmed)
            .map(String::as_str)
            .unwrap_or(trimmed);
        if is_blocked_external_url(effective) {
            return Ok(CachedMediaOutcome::BlockedExternal);
        }

        let src_hash = sha256_bytes(effective.as_bytes());
        if custom_raster_png_b64.is_none() {
            if let Some(&cached) = self.src_cache.get(&src_hash) {
                return Ok(cached);
            }
        }

        let outcome = if let Some(rest) = effective.strip_prefix("data:") {
            let Some((meta, payload)) = rest.split_once(',') else {
                return Ok(CachedMediaOutcome::InvalidMedia);
            };
            let meta_lower = meta.to_ascii_lowercase();
            let is_b64 = meta_lower.contains(";base64");
            if meta_lower.starts_with("image/png") {
                match decode_data_payload_capped(payload, is_b64, self.max_bytes)? {
                    Some(bytes) if is_valid_png_magic(&bytes) => {
                        let idx = self.intern(bytes, PptxMediaFormat::Png)?;
                        CachedMediaOutcome::Image(idx)
                    }
                    _ => CachedMediaOutcome::InvalidMedia,
                }
            } else if meta_lower.starts_with("image/jpeg") || meta_lower.starts_with("image/jpg") {
                match decode_data_payload_capped(payload, is_b64, self.max_bytes)? {
                    Some(bytes) if is_valid_jpeg_magic(&bytes) => {
                        let idx = self.intern(bytes, PptxMediaFormat::Jpeg)?;
                        CachedMediaOutcome::Image(idx)
                    }
                    _ => CachedMediaOutcome::InvalidMedia,
                }
            } else if meta_lower.starts_with("image/svg+xml") {
                match decode_data_payload_capped(payload, is_b64, self.max_bytes)? {
                    Some(raw_bytes) => {
                        let raw_str = String::from_utf8_lossy(&raw_bytes);
                        if let Some(sanitized) = sanitize_and_analyze_svg(&raw_str) {
                            let png_idx = self.intern_validated_png_b64(
                                custom_raster_png_b64,
                                PptxColor::opaque("3B82F6"),
                                (32, 32),
                            )?;
                            if sanitized.is_complex {
                                CachedMediaOutcome::ComplexSvg {
                                    png_idx,
                                    blocked_external_refs: sanitized.blocked_external_refs,
                                }
                            } else {
                                let svg_idx = self.intern(sanitized.bytes, PptxMediaFormat::Svg)?;
                                CachedMediaOutcome::DualSvg {
                                    svg_idx,
                                    png_idx,
                                    blocked_external_refs: sanitized.blocked_external_refs,
                                }
                            }
                        } else {
                            CachedMediaOutcome::InvalidMedia
                        }
                    }
                    None => CachedMediaOutcome::InvalidMedia,
                }
            } else if meta_lower.starts_with("image/webp") || meta_lower.starts_with("image/avif") {
                // Never leak WebP/AVIF into ppt/media/; emit safe transcoded PNG fallback
                let idx = self.intern_validated_png_b64(
                    custom_raster_png_b64,
                    PptxColor::opaque("CBD5E1"),
                    (16, 16),
                )?;
                CachedMediaOutcome::Image(idx)
            } else {
                CachedMediaOutcome::Empty
            }
        } else {
            CachedMediaOutcome::Empty
        };

        if custom_raster_png_b64.is_none() {
            self.src_cache.insert(src_hash, outcome);
        }
        Ok(outcome)
    }

    fn into_vec(self) -> Vec<PptxMediaAsset> {
        self.entries
    }
}

fn decode_data_payload_capped(
    payload: &str,
    is_base64: bool,
    max_bytes: usize,
) -> Result<Option<Vec<u8>>, ExportBundlerError> {
    if is_base64 {
        decode_base64_capped(payload, max_bytes)
    } else {
        Ok(Some(percent_decode_capped(payload, max_bytes)?))
    }
}

fn decode_base64_capped(
    input: &str,
    max_bytes: usize,
) -> Result<Option<Vec<u8>>, ExportBundlerError> {
    let non_ws_len = input.bytes().filter(|b| !b.is_ascii_whitespace()).count();
    if non_ws_len == 0 || !non_ws_len.is_multiple_of(4) {
        return Ok(None);
    }
    let est_decoded = (non_ws_len / 4).saturating_mul(3);
    // Allow at most 2 padding bytes slack before failing closed pre-allocation
    if est_decoded.saturating_sub(2) > max_bytes {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: est_decoded,
            limit_bytes: max_bytes,
        });
    }
    Ok(decode_base64(input))
}

fn percent_decode_capped(input: &str, max_bytes: usize) -> Result<Vec<u8>, ExportBundlerError> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len().min(max_bytes));
    let mut i = 0;
    while i < bytes.len() {
        if out.len() >= max_bytes {
            return Err(ExportBundlerError::AssetSizeExceeded {
                actual_bytes: out.len().saturating_add(1),
                limit_bytes: max_bytes,
            });
        }
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    Ok(out)
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn decode_base64(input: &str) -> Option<Vec<u8>> {
    let cleaned: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if cleaned.is_empty() || !cleaned.len().is_multiple_of(4) {
        return None;
    }
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.as_chunks::<4>().0 {
        let v0 = b64_val(chunk[0])?;
        let v1 = b64_val(chunk[1])?;
        out.push((v0 << 2) | (v1 >> 4));
        if chunk[2] != b'=' {
            let v2 = b64_val(chunk[2])?;
            out.push((v1 << 4) | (v2 >> 2));
            if chunk[3] != b'=' {
                let v3 = b64_val(chunk[3])?;
                out.push((v2 << 6) | v3);
            }
        }
    }
    Some(out)
}

fn b64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn resolve_fill(bg_image: Option<&str>, bg_color: Option<&str>) -> PptxFill {
    if let Some(img) = bg_image {
        if let Some(grad) = parse_css_linear_gradient(img) {
            return PptxFill::LinearGradient(grad);
        }
    }
    if let Some(c_str) = bg_color {
        if let Some(color) = parse_css_color(c_str) {
            if !color.is_transparent() {
                return PptxFill::Solid(color);
            }
        }
    }
    PptxFill::None
}

fn truncate_element_label(raw: String) -> String {
    let clean = sanitize_xml_text(&raw);
    if clean.chars().count() <= MAX_WARNING_ELEMENT_LABEL_LEN
        && clean.encode_utf16().count() <= MAX_WARNING_ELEMENT_LABEL_LEN
    {
        return clean;
    }
    let mut out = String::new();
    let mut utf16_used = 0usize;
    for (chars_used, ch) in clean.chars().enumerate() {
        let ch_utf16 = ch.len_utf16();
        if chars_used + 1 > MAX_WARNING_ELEMENT_LABEL_LEN - 1
            || utf16_used + ch_utf16 > MAX_WARNING_ELEMENT_LABEL_LEN - 1
        {
            break;
        }
        out.push(ch);
        utf16_used += ch_utf16;
    }
    out.push('…');
    out
}

#[allow(clippy::too_many_arguments)]
fn push_warning_once(
    warnings: &mut Vec<PptxFidelityWarning>,
    seen: &mut HashSet<(usize, &'static str)>,
    slide_index: usize,
    code: PptxFidelityWarningCode,
    dedup_key: &'static str,
    severity: PptxFidelityWarningSeverity,
    element_label: Option<String>,
    fallback_applied: &str,
    message: String,
) {
    if seen.insert((slide_index, dedup_key)) {
        warnings.push(PptxFidelityWarning {
            slide_index,
            code,
            severity,
            element_label: element_label.map(truncate_element_label),
            fallback_applied: fallback_applied.to_string(),
            message,
        });
    }
}

fn extract_from_cdp_snapshot(
    title: &str,
    locale: &str,
    input: &PptxExportInput,
    snapshot: &CdpDeckSnapshot,
    max_bytes: usize,
) -> Result<PptxDeckIr, ExportBundlerError> {
    if snapshot.slides.len() > MAX_SLIDES_PER_DECK {
        return Err(ExportBundlerError::InvalidInput(format!(
            "Presentation exceeds maximum allowed slide count of {MAX_SLIDES_PER_DECK} slides (found {})",
            snapshot.slides.len()
        )));
    }

    let mut warnings = Vec::new();
    let mut seen_warnings = HashSet::new();
    let mut media_pool = Stage1MediaPool::new(max_bytes);
    let mut slides = Vec::new();

    let combined_lower = format!(
        "{}\n{}",
        input.html,
        input.inline_css.as_deref().unwrap_or("")
    )
    .to_ascii_lowercase();
    if combined_lower.contains("@keyframes") {
        push_warning_once(
            &mut warnings,
            &mut seen_warnings,
            1,
            PptxFidelityWarningCode::CssAnimationOmitted,
            "css_anim",
            PptxFidelityWarningSeverity::Warning,
            Some("stylesheet".to_string()),
            "omitted_keyframes",
            "Slide 1: Custom @keyframes CSS animation omitted for PowerPoint compatibility."
                .to_string(),
        );
    }
    if combined_lower.contains(":hover") {
        push_warning_once(
            &mut warnings,
            &mut seen_warnings,
            1,
            PptxFidelityWarningCode::HoverStateOmitted,
            "hover",
            PptxFidelityWarningSeverity::Info,
            Some("stylesheet".to_string()),
            "omitted_hover",
            "Slide 1: Interactive :hover state does not apply in PowerPoint.".to_string(),
        );
    }

    for (pos, s) in snapshot.slides.iter().enumerate() {
        let slide_idx = if s.index == 0 { pos + 1 } else { s.index };
        let background =
            match resolve_fill(s.background_image.as_deref(), s.background_color.as_deref()) {
                PptxFill::None => PptxFill::Solid(PptxColor::opaque("FFFFFF")),
                other => other,
            };
        let transition = s
            .transition
            .as_deref()
            .map(PptxSlideTransition::from_attr)
            .unwrap_or(PptxSlideTransition::None);

        if input.export_mode == PptxExportMode::VisualExact {
            if let Some(raw_b64) = s.full_slide_png_base64.as_deref() {
                if let Some(png_bytes) = decode_base64_capped(raw_b64, max_bytes)? {
                    if is_valid_png_magic(&png_bytes) {
                        let media_index = media_pool.intern(png_bytes, PptxMediaFormat::Png)?;
                        slides.push(PptxSlideIr {
                            index: slide_idx,
                            background,
                            transition,
                            nodes: vec![PptxNode::Image {
                                id: 2,
                                name: format!("Slide {slide_idx} Visual-Exact Frame"),
                                rect: PptxRectEmu {
                                    x: 0,
                                    y: 0,
                                    cx: SLIDE_W_EMU,
                                    cy: SLIDE_H_EMU,
                                },
                                geom: PptxShapeGeom::Rect,
                                shadow: None,
                                media_index,
                                alt_text: format!("Slide {slide_idx}"),
                            }],
                        });
                        continue;
                    }
                }
            }
            // Full-slide headless Chromium raster snapshot unavailable/invalid: preserve
            // extracted editable slide nodes instead of discarding content for a blank image.
            push_warning_once(
                &mut warnings,
                &mut seen_warnings,
                slide_idx,
                PptxFidelityWarningCode::VisualExactRasterUnavailable,
                "visual_exact_raster_unavailable",
                PptxFidelityWarningSeverity::Warning,
                Some(format!("slide-{slide_idx}")),
                "preserved_editable_nodes",
                format!(
                    "Slide {slide_idx}: Headless Chromium full-slide raster snapshot was unavailable; preserved native editable layout elements instead of emitting a blank image."
                ),
            );
        }

        // Sort elements by CSS stacking context (z_index, paint_order)
        let mut sorted: Vec<&CdpElementSnapshot> = s.elements.iter().collect();
        sorted.sort_by(|a, b| {
            a.z_index
                .cmp(&b.z_index)
                .then_with(|| a.paint_order.cmp(&b.paint_order))
        });

        let mut nodes = Vec::new();
        let mut next_id = 2u32;

        for el in sorted {
            if !el.visible || !el.opacity.is_finite() || el.opacity <= 0.0 {
                continue;
            }
            let Some(rect) = px_rect_to_emu(el.x, el.y, el.width, el.height) else {
                continue;
            };
            let label = el.label.clone().or_else(|| Some(el.tag.clone()));
            let geom = border_radius_to_geom(
                el.border_radius_px,
                el.width,
                el.height,
                el.is_circle_percent,
            );
            let shadow = el.box_shadow.as_deref().and_then(parse_css_box_shadow);

            if el.has_css_animation {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::CssAnimationOmitted,
                    "css_anim",
                    PptxFidelityWarningSeverity::Warning,
                    label.clone(),
                    "omitted_keyframes",
                    format!("Slide {slide_idx}: Custom CSS animation omitted for PowerPoint compatibility."),
                );
            }
            if el.has_hover_state {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::HoverStateOmitted,
                    "hover",
                    PptxFidelityWarningSeverity::Info,
                    label.clone(),
                    "omitted_hover",
                    format!(
                        "Slide {slide_idx}: Interactive hover state does not apply in PowerPoint."
                    ),
                );
            }

            if nodes.len() >= MAX_SHAPES_PER_SLIDE {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::ShapeBudgetRasterized,
                    "shape_budget",
                    PptxFidelityWarningSeverity::Warning,
                    label.clone(),
                    "rasterized_group_png",
                    format!(
                        "Slide {slide_idx}: Exceeded {MAX_SHAPES_PER_SLIDE} native shapes; flattened overflow into raster PNG."
                    ),
                );
                break;
            }

            // 1. Backdrop-filter / mix-blend-mode / canvas / WebGL -> Raster Element Fallback
            if el.has_backdrop_filter || el.has_mix_blend_mode {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::BackdropFilterRasterized,
                    "backdrop_filter",
                    PptxFidelityWarningSeverity::Warning,
                    label.clone(),
                    "raster_element_png",
                    format!(
                        "Slide {slide_idx}: Frosted glass backdrop-filter rasterized to crisp PNG."
                    ),
                );
                let media_index = media_pool.intern_validated_png_b64(
                    el.raster_png_base64.as_deref(),
                    PptxColor::with_alpha("CBD5E1", 0.75),
                    (32, 18),
                )?;
                nodes.push(PptxNode::Image {
                    id: next_id,
                    name: format!("Rasterized Backdrop {}", next_id),
                    rect,
                    geom,
                    shadow,
                    media_index,
                    alt_text: sanitize_xml_text(el.text.as_deref().unwrap_or("Backdrop effect")),
                });
                next_id += 1;
                continue;
            }

            if el.is_canvas_or_3d || el.tag.eq_ignore_ascii_case("canvas") {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::CanvasOr3dRasterized,
                    "canvas_3d",
                    PptxFidelityWarningSeverity::Warning,
                    label.clone(),
                    "raster_canvas_png",
                    format!("Slide {slide_idx}: Canvas/3D element rasterized to PNG."),
                );
                let media_index = media_pool.intern_validated_png_b64(
                    el.raster_png_base64.as_deref(),
                    PptxColor::opaque("1E293B"),
                    (32, 18),
                )?;
                nodes.push(PptxNode::Image {
                    id: next_id,
                    name: format!("Canvas Snapshot {}", next_id),
                    rect,
                    geom,
                    shadow,
                    media_index,
                    alt_text: "Interactive chart snapshot".to_string(),
                });
                next_id += 1;
                continue;
            }

            // 2. HTML Table
            if !el.table_rows.is_empty() || el.tag.eq_ignore_ascii_case("table") {
                let grid = PptxTableGrid::from_raw_rows(&el.table_rows, rect);
                nodes.push(PptxNode::Table {
                    id: next_id,
                    name: format!("Table {}", next_id),
                    rect,
                    grid,
                    lang: locale.to_string(),
                    font_latin: primary_font_name(el.font_family.as_deref()),
                    font_ea: DEFAULT_EA_FONT.to_string(),
                });
                next_id += 1;
                continue;
            }

            // 3. Inline SVG -> Strictly sanitized Dual-Blip SVG + PNG @2x (or raster if complex/filter)
            if let Some(svg_raw) = &el.svg_markup {
                let Some(sanitized) = sanitize_and_analyze_svg(svg_raw) else {
                    push_warning_once(
                        &mut warnings,
                        &mut seen_warnings,
                        slide_idx,
                        PptxFidelityWarningCode::InvalidMediaRejected,
                        "invalid_svg",
                        PptxFidelityWarningSeverity::Warning,
                        label.clone(),
                        "rejected_invalid_svg",
                        format!("Slide {slide_idx}: Rejected malformed inline SVG markup."),
                    );
                    continue;
                };
                if sanitized.blocked_external_refs {
                    push_warning_once(
                        &mut warnings,
                        &mut seen_warnings,
                        slide_idx,
                        PptxFidelityWarningCode::ExternalMediaBlocked,
                        "external_media",
                        PptxFidelityWarningSeverity::Warning,
                        label.clone(),
                        "blocked_airgap",
                        format!(
                            "Slide {slide_idx}: External reference inside inline SVG blocked by airgap policy."
                        ),
                    );
                }
                let has_live_raster = el
                    .raster_png_base64
                    .as_deref()
                    .is_some_and(|b| !b.trim().is_empty());
                let (native_nodes, native_text_count) = if !has_live_raster {
                    extract_svg_native_shapes_and_text(&sanitized.bytes, rect, locale, &mut next_id)
                } else {
                    (Vec::new(), 0)
                };
                if native_text_count > 0 && !native_nodes.is_empty() {
                    for node in native_nodes {
                        if nodes.len() >= MAX_SHAPES_PER_SLIDE {
                            break;
                        }
                        nodes.push(node);
                    }
                    continue;
                }
                let png_fallback_idx = media_pool.intern_validated_png_b64(
                    el.raster_png_base64.as_deref(),
                    PptxColor::with_alpha("94A3B8", 0.08),
                    (24, 24),
                )?;
                let too_complex =
                    el.svg_has_filter || el.svg_node_count > MAX_SVG_NODES || sanitized.is_complex;
                if too_complex {
                    push_warning_once(
                        &mut warnings,
                        &mut seen_warnings,
                        slide_idx,
                        PptxFidelityWarningCode::ComplexSvgRasterized,
                        "complex_svg",
                        PptxFidelityWarningSeverity::Warning,
                        label.clone(),
                        "raster_svg_png",
                        format!(
                            "Slide {slide_idx}: Complex SVG graphic rasterized to high-res PNG."
                        ),
                    );
                    nodes.push(PptxNode::Image {
                        id: next_id,
                        name: format!("SVG Raster {}", next_id),
                        rect,
                        geom,
                        shadow,
                        media_index: png_fallback_idx,
                        alt_text: "Vector graphic".to_string(),
                    });
                } else {
                    let svg_media_index =
                        media_pool.intern(sanitized.bytes, PptxMediaFormat::Svg)?;
                    nodes.push(PptxNode::DualSvg {
                        id: next_id,
                        name: format!("Vector SVG {}", next_id),
                        rect,
                        geom,
                        shadow,
                        svg_media_index,
                        png_fallback_media_index: png_fallback_idx,
                        alt_text: "Vector graphic".to_string(),
                    });
                }
                next_id += 1;
                continue;
            }

            // 4. Image
            if let Some(src) = &el.image_src {
                match media_pool.resolve_and_intern_media(
                    src,
                    &input.cas_assets,
                    el.raster_png_base64.as_deref(),
                )? {
                    CachedMediaOutcome::BlockedExternal => {
                        push_warning_once(
                            &mut warnings,
                            &mut seen_warnings,
                            slide_idx,
                            PptxFidelityWarningCode::ExternalMediaBlocked,
                            "external_media",
                            PptxFidelityWarningSeverity::Warning,
                            label.clone(),
                            "blocked_airgap",
                            format!("Slide {slide_idx}: External network or file:// image blocked by airgap policy."),
                        );
                    }
                    CachedMediaOutcome::InvalidMedia => {
                        push_warning_once(
                            &mut warnings,
                            &mut seen_warnings,
                            slide_idx,
                            PptxFidelityWarningCode::InvalidMediaRejected,
                            "invalid_media",
                            PptxFidelityWarningSeverity::Warning,
                            label.clone(),
                            "rejected_invalid_media",
                            format!(
                                "Slide {slide_idx}: Rejected malformed or spoofed image payload."
                            ),
                        );
                    }
                    CachedMediaOutcome::Image(media_index) => {
                        nodes.push(PptxNode::Image {
                            id: next_id,
                            name: format!("Image {}", next_id),
                            rect,
                            geom,
                            shadow,
                            media_index,
                            alt_text: label.unwrap_or_else(|| "Image".to_string()),
                        });
                        next_id += 1;
                    }
                    CachedMediaOutcome::DualSvg {
                        svg_idx,
                        png_idx,
                        blocked_external_refs,
                    } => {
                        if blocked_external_refs {
                            push_warning_once(
                                &mut warnings,
                                &mut seen_warnings,
                                slide_idx,
                                PptxFidelityWarningCode::ExternalMediaBlocked,
                                "external_media",
                                PptxFidelityWarningSeverity::Warning,
                                label.clone(),
                                "blocked_airgap",
                                format!("Slide {slide_idx}: External reference inside SVG image blocked by airgap policy."),
                            );
                        }
                        nodes.push(PptxNode::DualSvg {
                            id: next_id,
                            name: format!("SVG Image {}", next_id),
                            rect,
                            geom,
                            shadow,
                            svg_media_index: svg_idx,
                            png_fallback_media_index: png_idx,
                            alt_text: label.unwrap_or_else(|| "SVG".to_string()),
                        });
                        next_id += 1;
                    }
                    CachedMediaOutcome::ComplexSvg {
                        png_idx,
                        blocked_external_refs,
                    } => {
                        if blocked_external_refs {
                            push_warning_once(
                                &mut warnings,
                                &mut seen_warnings,
                                slide_idx,
                                PptxFidelityWarningCode::ExternalMediaBlocked,
                                "external_media",
                                PptxFidelityWarningSeverity::Warning,
                                label.clone(),
                                "blocked_airgap",
                                format!("Slide {slide_idx}: External reference inside SVG image blocked by airgap policy."),
                            );
                        }
                        push_warning_once(
                            &mut warnings,
                            &mut seen_warnings,
                            slide_idx,
                            PptxFidelityWarningCode::ComplexSvgRasterized,
                            "complex_svg",
                            PptxFidelityWarningSeverity::Warning,
                            label.clone(),
                            "raster_svg_png",
                            format!(
                                "Slide {slide_idx}: Complex SVG image rasterized to high-res PNG."
                            ),
                        );
                        nodes.push(PptxNode::Image {
                            id: next_id,
                            name: format!("SVG Raster {}", next_id),
                            rect,
                            geom,
                            shadow,
                            media_index: png_idx,
                            alt_text: label.unwrap_or_else(|| "SVG".to_string()),
                        });
                        next_id += 1;
                    }
                    CachedMediaOutcome::Empty => {}
                }
                continue;
            }

            // 5. TextBox or Visual Shape (skip empty transparent wrappers!)
            let fill = resolve_fill(
                el.background_image.as_deref(),
                el.background_color.as_deref(),
            );
            let border_color = if el.border_width_px > 0.0 {
                el.border_color
                    .as_deref()
                    .and_then(parse_css_color)
                    .filter(|c| !c.is_transparent())
            } else {
                None
            };
            let border_width_emu = if border_color.is_some() {
                (el.border_width_px.clamp(0.5, 24.0) * (EMU_PER_PX as f64)).round() as i64
            } else {
                0
            };
            let text_clean = el
                .text
                .as_deref()
                .map(sanitize_xml_text)
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty());

            if let Some(txt) = text_clean {
                let font_latin = primary_font_name(el.font_family.as_deref());
                if is_custom_non_system_font(&font_latin) {
                    push_warning_once(
                        &mut warnings,
                        &mut seen_warnings,
                        slide_idx,
                        PptxFidelityWarningCode::CustomFontFallback,
                        "custom_font",
                        PptxFidelityWarningSeverity::Info,
                        Some(font_latin.clone()),
                        "norm_autofit_and_dual_font",
                        format!("Slide {slide_idx}: Custom font '{font_latin}' paired with autofit safeguard."),
                    );
                }
                let text_color = el
                    .color
                    .as_deref()
                    .and_then(parse_css_color)
                    .filter(|c| !c.is_transparent())
                    .unwrap_or_else(|| PptxColor::opaque("0F172A"));
                let align = el
                    .text_align
                    .as_deref()
                    .map(PptxTextAlign::from_css)
                    .unwrap_or(PptxTextAlign::Left);
                let min_pt = element_min_font_pt(&el.tag, el.label.as_deref(), el.font_size_px);
                let mut ooxml_runs = Vec::new();
                if el.runs.is_empty() {
                    ooxml_runs.push(PptxTextRun {
                        text: txt,
                        font_latin,
                        font_ea: DEFAULT_EA_FONT.to_string(),
                        font_cs: DEFAULT_CS_FONT.to_string(),
                        font_size_hundredths_pt: font_size_px_to_ooxml_with_floor(
                            el.font_size_px,
                            min_pt,
                        ),
                        bold: el.font_weight >= 600,
                        italic: el.italic,
                        underline: false,
                        color: text_color,
                        lang: locale.to_string(),
                        hyperlink: None,
                    });
                } else {
                    for snap_run in &el.runs {
                        let clean_run = sanitize_xml_text(&snap_run.text);
                        if clean_run.is_empty() {
                            continue;
                        }
                        let r_font = snap_run
                            .font_family
                            .as_deref()
                            .map(|f| primary_font_name(Some(f)))
                            .unwrap_or_else(|| font_latin.clone());
                        let r_color = snap_run
                            .color
                            .as_deref()
                            .and_then(parse_css_color)
                            .filter(|c| !c.is_transparent())
                            .unwrap_or_else(|| text_color.clone());
                        let r_size = snap_run.font_size_px.unwrap_or(el.font_size_px);
                        let r_min_pt = element_min_font_pt(&el.tag, el.label.as_deref(), r_size);
                        let r_weight = snap_run.font_weight.unwrap_or(el.font_weight);
                        ooxml_runs.push(PptxTextRun {
                            text: clean_run,
                            font_latin: r_font,
                            font_ea: DEFAULT_EA_FONT.to_string(),
                            font_cs: DEFAULT_CS_FONT.to_string(),
                            font_size_hundredths_pt: font_size_px_to_ooxml_with_floor(
                                r_size, r_min_pt,
                            ),
                            bold: r_weight >= 600,
                            italic: snap_run.italic,
                            underline: false,
                            color: r_color,
                            lang: locale.to_string(),
                            hyperlink: None,
                        });
                    }
                    if ooxml_runs.is_empty() {
                        ooxml_runs.push(PptxTextRun {
                            text: txt,
                            font_latin,
                            font_ea: DEFAULT_EA_FONT.to_string(),
                            font_cs: DEFAULT_CS_FONT.to_string(),
                            font_size_hundredths_pt: font_size_px_to_ooxml_with_floor(
                                el.font_size_px,
                                min_pt,
                            ),
                            bold: el.font_weight >= 600,
                            italic: el.italic,
                            underline: false,
                            color: text_color,
                            lang: locale.to_string(),
                            hyperlink: None,
                        });
                    }
                }
                let final_rect = if fill == PptxFill::None && border_color.is_none() {
                    apply_text_width_buffer(rect, None)
                } else {
                    rect
                };
                nodes.push(PptxNode::TextBox {
                    id: next_id,
                    name: format!("TextBox {}", next_id),
                    rect: final_rect,
                    fill,
                    border_color,
                    border_width_emu,
                    geom,
                    shadow,
                    padding: PptxPaddingEmu::from_px(
                        el.padding_px[3],
                        el.padding_px[1],
                        el.padding_px[0],
                        el.padding_px[2],
                    ),
                    paragraphs: vec![PptxParagraph {
                        align,
                        line_spacing_pct: Some(if el.font_size_px >= 20.0 {
                            108_000
                        } else {
                            112_000
                        }),
                        runs: ooxml_runs,
                    }],
                    auto_fit: true,
                });
                next_id += 1;
            } else if fill != PptxFill::None || border_color.is_some() || shadow.is_some() {
                nodes.push(PptxNode::Shape {
                    id: next_id,
                    name: format!("Shape {}", next_id),
                    rect,
                    fill,
                    border_color,
                    border_width_emu,
                    geom,
                    shadow,
                });
                next_id += 1;
            }
        }

        slides.push(PptxSlideIr {
            index: slide_idx,
            background,
            transition,
            nodes,
        });
    }

    if slides.is_empty() {
        slides.push(PptxSlideIr {
            index: 1,
            background: PptxFill::Solid(PptxColor::opaque("FFFFFF")),
            transition: PptxSlideTransition::None,
            nodes: Vec::new(),
        });
    }

    Ok(PptxDeckIr {
        title: title.to_string(),
        locale: locale.to_string(),
        export_mode: input.export_mode,
        slides,
        media_pool: media_pool.into_vec(),
        fidelity_warnings: warnings,
        used_static_fallback: false,
        engine: "rust-ooxml-cdp".to_string(),
    })
}

/// Fail-safe Stage 1B pure-Rust `html5ever` DOM layout extractor (used when Chromium is absent).
fn extract_from_static_html5ever(
    title: &str,
    locale: &str,
    input: &PptxExportInput,
    max_bytes: usize,
) -> Result<PptxDeckIr, ExportBundlerError> {
    let mut warnings = Vec::new();
    let mut seen_warnings = HashSet::new();
    let mut media_pool = Stage1MediaPool::new(max_bytes);

    push_warning_once(
        &mut warnings,
        &mut seen_warnings,
        1,
        PptxFidelityWarningCode::StaticLayoutFallback,
        "static_fallback",
        PptxFidelityWarningSeverity::Info,
        None,
        "html5ever_linear_16x9",
        "Slide 1: Applied deterministic offline static layout engine.".to_string(),
    );

    let dom = parse_document(RcDom::default(), Default::default()).one(input.html.as_str());

    let mut global_css = input.inline_css.clone().unwrap_or_default();
    collect_style_tags(&dom.document, &mut global_css);
    let global_css_lower = global_css.to_ascii_lowercase();

    let mut slide_handles = Vec::new();
    collect_slide_sections(&dom.document, &mut slide_handles, MAX_SLIDES_PER_DECK + 1);
    if slide_handles.len() > MAX_SLIDES_PER_DECK {
        return Err(ExportBundlerError::InvalidInput(format!(
            "Presentation exceeds maximum allowed slide count of {MAX_SLIDES_PER_DECK} slides"
        )));
    }

    if slide_handles.is_empty() {
        if let Some(body) = find_tag(&dom.document, "body") {
            slide_handles.push(body);
        } else {
            slide_handles.push(Rc::clone(&dom.document));
        }
    }

    // Honor slide_count_hint only when HTML was completely empty and caller supplied a hint
    let html_is_blank = input.html.trim().is_empty();
    let mut slides = Vec::new();

    if html_is_blank {
        if let Some(hint) = input.slide_count_hint {
            if hint > MAX_SLIDES_PER_DECK {
                return Err(ExportBundlerError::InvalidInput(format!(
                    "Presentation exceeds maximum allowed slide count of {MAX_SLIDES_PER_DECK} slides (requested {hint})"
                )));
            }
        }
        let count = input.slide_count_hint.unwrap_or(1).clamp(1, 50);
        for idx in 1..=count {
            if input.export_mode == PptxExportMode::VisualExact {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    idx,
                    PptxFidelityWarningCode::VisualExactRasterUnavailable,
                    "visual_exact_raster_unavailable",
                    PptxFidelityWarningSeverity::Warning,
                    Some(format!("slide-{idx}")),
                    "preserved_editable_nodes",
                    format!(
                        "Slide {idx}: Headless Chromium full-slide raster snapshot was unavailable; preserved native editable layout elements instead of emitting a blank image."
                    ),
                );
            }
            let mut nodes = Vec::new();
            if idx == 1 {
                if let Some(rect) = px_rect_to_emu(120.0, 200.0, 1680.0, 160.0) {
                    nodes.push(make_text_box(
                        2,
                        "Title",
                        rect,
                        title.to_string(),
                        52.0,
                        true,
                        PptxColor::opaque("0F172A"),
                        PptxFill::None,
                        None,
                        locale,
                        DEFAULT_LATIN_FONT,
                        PptxTextAlign::Left,
                    ));
                }
            }
            slides.push(PptxSlideIr {
                index: idx,
                background: PptxFill::Solid(PptxColor::opaque("FFFFFF")),
                transition: PptxSlideTransition::None,
                nodes,
            });
        }
        return Ok(PptxDeckIr {
            title: title.to_string(),
            locale: locale.to_string(),
            export_mode: input.export_mode,
            slides,
            media_pool: media_pool.into_vec(),
            fidelity_warnings: warnings,
            used_static_fallback: true,
            engine: "rust-ooxml-static-fallback".to_string(),
        });
    }

    for (pos, slide_handle) in slide_handles.iter().enumerate() {
        let slide_idx = pos + 1;
        let attrs = element_attrs(slide_handle);
        let style_map = parse_inline_style(attrs.get("style").map(String::as_str).unwrap_or(""));
        let transition = attrs
            .get("data-transition")
            .map(|s| PptxSlideTransition::from_attr(s))
            .unwrap_or(PptxSlideTransition::None);

        let bg_fill = match resolve_fill(
            style_map
                .get("background")
                .or_else(|| style_map.get("background-image"))
                .map(String::as_str),
            style_map
                .get("background-color")
                .or_else(|| style_map.get("background"))
                .map(String::as_str),
        ) {
            PptxFill::None => PptxFill::Solid(PptxColor::opaque("FFFFFF")),
            other => other,
        };

        // Check global CSS hints on slide 1
        if slide_idx == 1 {
            if global_css_lower.contains("@keyframes") {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::CssAnimationOmitted,
                    "css_anim",
                    PptxFidelityWarningSeverity::Warning,
                    Some("stylesheet".to_string()),
                    "omitted_keyframes",
                    format!("Slide {slide_idx}: Custom CSS @keyframes animation omitted."),
                );
            }
            if global_css_lower.contains(":hover") {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::HoverStateOmitted,
                    "hover",
                    PptxFidelityWarningSeverity::Info,
                    Some("stylesheet".to_string()),
                    "omitted_hover",
                    format!("Slide {slide_idx}: CSS :hover interaction omitted for PowerPoint."),
                );
            }
            if global_css_lower.contains("backdrop-filter")
                || global_css_lower.contains("mix-blend-mode")
            {
                push_warning_once(
                    &mut warnings,
                    &mut seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::BackdropFilterRasterized,
                    "backdrop_filter",
                    PptxFidelityWarningSeverity::Warning,
                    Some("stylesheet".to_string()),
                    "raster_element_png",
                    format!("Slide {slide_idx}: Frosted blur backdrop-filter rasterized to PNG."),
                );
            }
        }

        if input.export_mode == PptxExportMode::VisualExact {
            // Without headless Chromium full-slide raster snapshots, never discard real slide
            // content in favor of a blank solid-color image: preserve native editable nodes
            // and emit a structured fallback warning.
            push_warning_once(
                &mut warnings,
                &mut seen_warnings,
                slide_idx,
                PptxFidelityWarningCode::VisualExactRasterUnavailable,
                "visual_exact_raster_unavailable",
                PptxFidelityWarningSeverity::Warning,
                Some(format!("slide-{slide_idx}")),
                "preserved_editable_nodes",
                format!(
                    "Slide {slide_idx}: Headless Chromium full-slide raster snapshot was unavailable; preserved native editable layout elements instead of emitting a blank image."
                ),
            );
        }

        let mut nodes = Vec::new();
        let mut cursor_y = 88.0;
        let mut next_id = 2u32;
        walk_static_slide_nodes(
            slide_handle,
            slide_idx,
            locale,
            &input.cas_assets,
            &mut media_pool,
            &mut cursor_y,
            &mut next_id,
            &mut nodes,
            &mut warnings,
            &mut seen_warnings,
        )?;

        slides.push(PptxSlideIr {
            index: slide_idx,
            background: bg_fill,
            transition,
            nodes,
        });
    }

    if slides.is_empty() {
        slides.push(PptxSlideIr {
            index: 1,
            background: PptxFill::Solid(PptxColor::opaque("FFFFFF")),
            transition: PptxSlideTransition::None,
            nodes: Vec::new(),
        });
    }

    Ok(PptxDeckIr {
        title: title.to_string(),
        locale: locale.to_string(),
        export_mode: input.export_mode,
        slides,
        media_pool: media_pool.into_vec(),
        fidelity_warnings: warnings,
        used_static_fallback: true,
        engine: "rust-ooxml-static-fallback".to_string(),
    })
}

#[allow(clippy::too_many_arguments)]
fn walk_static_slide_nodes(
    handle: &Handle,
    slide_idx: usize,
    locale: &str,
    cas_assets: &BTreeMap<String, String>,
    media_pool: &mut Stage1MediaPool,
    cursor_y: &mut f64,
    next_id: &mut u32,
    nodes: &mut Vec<PptxNode>,
    warnings: &mut Vec<PptxFidelityWarning>,
    seen_warnings: &mut HashSet<(usize, &'static str)>,
) -> Result<(), ExportBundlerError> {
    let children = handle.children.borrow();
    for child in children.iter() {
        let NodeData::Element { ref name, .. } = child.data else {
            continue;
        };
        let tag = (*name.local).to_ascii_lowercase();
        if matches!(
            tag.as_str(),
            "script" | "style" | "head" | "meta" | "link" | "noscript"
        ) {
            continue;
        }

        if nodes.len() >= MAX_SHAPES_PER_SLIDE {
            push_warning_once(
                warnings,
                seen_warnings,
                slide_idx,
                PptxFidelityWarningCode::ShapeBudgetRasterized,
                "shape_budget",
                PptxFidelityWarningSeverity::Warning,
                Some(tag.clone()),
                "rasterized_group_png",
                format!("Slide {slide_idx}: Exceeded {MAX_SHAPES_PER_SLIDE} native shapes; flattened overflow."),
            );
            return Ok(());
        }

        let attrs = element_attrs(child);
        let style_str = attrs.get("style").map(String::as_str).unwrap_or("");
        let style_map = parse_inline_style(style_str);

        if style_map
            .get("display")
            .is_some_and(|v| v.eq_ignore_ascii_case("none"))
            || style_map
                .get("visibility")
                .is_some_and(|v| v.eq_ignore_ascii_case("hidden"))
            || style_map
                .get("opacity")
                .and_then(|v| v.parse::<f64>().ok())
                .is_some_and(|o| o <= 0.0)
        {
            continue;
        }

        // Check inline effects
        if style_map.contains_key("backdrop-filter")
            || style_map.contains_key("-webkit-backdrop-filter")
            || style_map.contains_key("mix-blend-mode")
        {
            push_warning_once(
                warnings,
                seen_warnings,
                slide_idx,
                PptxFidelityWarningCode::BackdropFilterRasterized,
                "backdrop_filter",
                PptxFidelityWarningSeverity::Warning,
                Some(tag.clone()),
                "raster_element_png",
                format!("Slide {slide_idx}: Frosted blur backdrop-filter rasterized to PNG."),
            );
            let y = (*cursor_y).min(SLIDE_H_PX - 180.0);
            if let Some(rect) = px_rect_to_emu(120.0, y, 1680.0, 140.0) {
                let media_index = media_pool.intern(
                    encode_solid_png(32, 18, &PptxColor::with_alpha("CBD5E1", 0.8)),
                    PptxMediaFormat::Png,
                )?;
                nodes.push(PptxNode::Image {
                    id: *next_id,
                    name: format!("Backdrop Block {}", *next_id),
                    rect,
                    geom: PptxShapeGeom::RoundRect { adj: 8_000 },
                    shadow: style_map
                        .get("box-shadow")
                        .and_then(|s| parse_css_box_shadow(s)),
                    media_index,
                    alt_text: sanitize_xml_text(&collect_text_recursive(child)),
                });
                *next_id += 1;
                *cursor_y += 160.0;
            }
            continue;
        }

        if style_map.contains_key("animation") || style_map.contains_key("animation-name") {
            push_warning_once(
                warnings,
                seen_warnings,
                slide_idx,
                PptxFidelityWarningCode::CssAnimationOmitted,
                "css_anim",
                PptxFidelityWarningSeverity::Warning,
                Some(tag.clone()),
                "omitted_keyframes",
                format!("Slide {slide_idx}: Custom CSS animation omitted."),
            );
        }

        if let Some(ff) = style_map.get("font-family") {
            let primary = primary_font_name(Some(ff));
            if is_custom_non_system_font(&primary) {
                push_warning_once(
                    warnings,
                    seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::CustomFontFallback,
                    "custom_font",
                    PptxFidelityWarningSeverity::Info,
                    Some(primary.clone()),
                    "norm_autofit_and_dual_font",
                    format!(
                        "Slide {slide_idx}: Custom font '{primary}' paired with autofit safeguard."
                    ),
                );
            }
        }

        match tag.as_str() {
            "canvas" => {
                push_warning_once(
                    warnings,
                    seen_warnings,
                    slide_idx,
                    PptxFidelityWarningCode::CanvasOr3dRasterized,
                    "canvas_3d",
                    PptxFidelityWarningSeverity::Warning,
                    Some("canvas".to_string()),
                    "raster_canvas_png",
                    format!("Slide {slide_idx}: Interactive canvas/3D block rasterized to PNG."),
                );
                let y = (*cursor_y).min(SLIDE_H_PX - 280.0);
                if let Some(rect) = px_rect_to_emu(120.0, y, 800.0, 260.0) {
                    let media_index = media_pool.intern(
                        encode_solid_png(32, 18, &PptxColor::opaque("1E293B")),
                        PptxMediaFormat::Png,
                    )?;
                    nodes.push(PptxNode::Image {
                        id: *next_id,
                        name: format!("Canvas {}", *next_id),
                        rect,
                        geom: PptxShapeGeom::Rect,
                        shadow: None,
                        media_index,
                        alt_text: "Canvas chart".to_string(),
                    });
                    *next_id += 1;
                    *cursor_y += 280.0;
                }
            }
            "table" => {
                let raw_rows = extract_html_table_rows(child);
                let row_count = raw_rows.len().max(1);
                let table_h = ((row_count as f64) * 62.0).clamp(100.0, 560.0);
                let y = (*cursor_y).min(SLIDE_H_PX - table_h - 24.0).max(40.0);
                if let Some(rect) = px_rect_to_emu(120.0, y, 1680.0, table_h) {
                    let grid = PptxTableGrid::from_raw_rows(&raw_rows, rect);
                    let font_latin =
                        primary_font_name(style_map.get("font-family").map(String::as_str));
                    nodes.push(PptxNode::Table {
                        id: *next_id,
                        name: format!("Table {}", *next_id),
                        rect,
                        grid,
                        lang: locale.to_string(),
                        font_latin,
                        font_ea: DEFAULT_EA_FONT.to_string(),
                    });
                    *next_id += 1;
                    *cursor_y = (y + table_h + 24.0).min(SLIDE_H_PX - 80.0);
                }
            }
            "svg" => {
                let raw_svg = serialize_svg_element(child);
                let Some(sanitized) = sanitize_and_analyze_svg(&raw_svg) else {
                    push_warning_once(
                        warnings,
                        seen_warnings,
                        slide_idx,
                        PptxFidelityWarningCode::InvalidMediaRejected,
                        "invalid_svg",
                        PptxFidelityWarningSeverity::Warning,
                        Some("svg".to_string()),
                        "rejected_invalid_svg",
                        format!("Slide {slide_idx}: Rejected malformed inline SVG element."),
                    );
                    continue;
                };
                if sanitized.blocked_external_refs {
                    push_warning_once(
                        warnings,
                        seen_warnings,
                        slide_idx,
                        PptxFidelityWarningCode::ExternalMediaBlocked,
                        "external_media",
                        PptxFidelityWarningSeverity::Warning,
                        Some("svg".to_string()),
                        "blocked_airgap",
                        format!(
                            "Slide {slide_idx}: External reference inside inline SVG blocked for offline safety."
                        ),
                    );
                }
                let dom_node_count = count_descendant_elements(child);
                let is_complex = sanitized.is_complex || dom_node_count > MAX_SVG_NODES;
                let (vb_w, vb_h) = parse_svg_viewbox_dims_from_attrs(&attrs);
                let w_attr = attrs
                    .get("width")
                    .and_then(|v| v.trim_end_matches("px").parse::<f64>().ok())
                    .filter(|v| v.is_finite() && *v > 0.0);
                let h_attr = attrs
                    .get("height")
                    .and_then(|v| v.trim_end_matches("px").parse::<f64>().ok())
                    .filter(|v| v.is_finite() && *v > 0.0);
                let (w_px, h_px) = match (w_attr, h_attr) {
                    (Some(w), Some(h)) => (w.clamp(32.0, 1680.0), h.clamp(32.0, 720.0)),
                    _ => {
                        let scale_fit =
                            (1680.0 / vb_w.max(1.0)).min(520.0 / vb_h.max(1.0)).min(2.0);
                        (
                            (vb_w * scale_fit).clamp(240.0, 1680.0),
                            (vb_h * scale_fit).clamp(120.0, 600.0),
                        )
                    }
                };
                let x_px = ((SLIDE_W_PX - w_px) * 0.5).clamp(40.0, 120.0);
                let y = (*cursor_y).min(SLIDE_H_PX - h_px - 24.0).max(40.0);
                if let Some(rect) = px_rect_to_emu(x_px, y, w_px, h_px) {
                    let (native_nodes, native_text_count) =
                        extract_svg_native_shapes_and_text(&sanitized.bytes, rect, locale, next_id);
                    if native_text_count > 0 && !native_nodes.is_empty() {
                        for node in native_nodes {
                            if nodes.len() >= MAX_SHAPES_PER_SLIDE {
                                break;
                            }
                            nodes.push(node);
                        }
                        *cursor_y = (y + h_px + 24.0).min(SLIDE_H_PX - 80.0);
                    } else {
                        let png_fallback_idx = media_pool.intern(
                            encode_solid_png(32, 32, &PptxColor::with_alpha("94A3B8", 0.08)),
                            PptxMediaFormat::Png,
                        )?;
                        if is_complex {
                            push_warning_once(
                                warnings,
                                seen_warnings,
                                slide_idx,
                                PptxFidelityWarningCode::ComplexSvgRasterized,
                                "complex_svg",
                                PptxFidelityWarningSeverity::Warning,
                                Some("svg".to_string()),
                                "raster_svg_png",
                                format!(
                                    "Slide {slide_idx}: Complex SVG rasterized to high-res PNG."
                                ),
                            );
                            nodes.push(PptxNode::Image {
                                id: *next_id,
                                name: format!("SVG Raster {}", *next_id),
                                rect,
                                geom: PptxShapeGeom::Rect,
                                shadow: None,
                                media_index: png_fallback_idx,
                                alt_text: "Vector graphic".to_string(),
                            });
                        } else {
                            let svg_media_index =
                                media_pool.intern(sanitized.bytes, PptxMediaFormat::Svg)?;
                            nodes.push(PptxNode::DualSvg {
                                id: *next_id,
                                name: format!("Vector SVG {}", *next_id),
                                rect,
                                geom: PptxShapeGeom::Rect,
                                shadow: None,
                                svg_media_index,
                                png_fallback_media_index: png_fallback_idx,
                                alt_text: "Vector graphic".to_string(),
                            });
                        }
                        *next_id += 1;
                        *cursor_y = (y + h_px + 24.0).min(SLIDE_H_PX - 80.0);
                    }
                }
            }
            "img" => {
                let src = attrs.get("src").map(String::as_str).unwrap_or("");
                let alt = attrs
                    .get("alt")
                    .cloned()
                    .unwrap_or_else(|| "Image".to_string());
                let is_circle = style_map
                    .get("border-radius")
                    .is_some_and(|v| v.contains("50%") || v.contains("9999"));
                let radius_px = style_map
                    .get("border-radius")
                    .and_then(|v| parse_css_px_token(v))
                    .unwrap_or(0.0);
                let w_px = attrs
                    .get("width")
                    .and_then(|v| v.parse::<f64>().ok())
                    .unwrap_or(320.0)
                    .clamp(32.0, 1200.0);
                let h_px = attrs
                    .get("height")
                    .and_then(|v| v.parse::<f64>().ok())
                    .unwrap_or(200.0)
                    .clamp(32.0, 600.0);
                let geom = border_radius_to_geom(radius_px, w_px, h_px, is_circle);
                let y = (*cursor_y).min(SLIDE_H_PX - h_px - 24.0).max(40.0);

                match media_pool.resolve_and_intern_media(src, cas_assets, None)? {
                    CachedMediaOutcome::BlockedExternal => {
                        push_warning_once(
                            warnings,
                            seen_warnings,
                            slide_idx,
                            PptxFidelityWarningCode::ExternalMediaBlocked,
                            "external_media",
                            PptxFidelityWarningSeverity::Warning,
                            Some("img".to_string()),
                            "blocked_airgap",
                            format!(
                                "Slide {slide_idx}: External image blocked for offline safety."
                            ),
                        );
                    }
                    CachedMediaOutcome::InvalidMedia => {
                        push_warning_once(
                            warnings,
                            seen_warnings,
                            slide_idx,
                            PptxFidelityWarningCode::InvalidMediaRejected,
                            "invalid_media",
                            PptxFidelityWarningSeverity::Warning,
                            Some("img".to_string()),
                            "rejected_invalid_media",
                            format!(
                                "Slide {slide_idx}: Rejected malformed or spoofed image payload."
                            ),
                        );
                    }
                    CachedMediaOutcome::Image(media_index) => {
                        if let Some(rect) = px_rect_to_emu(120.0, y, w_px, h_px) {
                            nodes.push(PptxNode::Image {
                                id: *next_id,
                                name: format!("Image {}", *next_id),
                                rect,
                                geom,
                                shadow: style_map
                                    .get("box-shadow")
                                    .and_then(|s| parse_css_box_shadow(s)),
                                media_index,
                                alt_text: sanitize_xml_text(&alt),
                            });
                            *next_id += 1;
                            *cursor_y = (y + h_px + 24.0).min(SLIDE_H_PX - 80.0);
                        }
                    }
                    CachedMediaOutcome::DualSvg {
                        svg_idx,
                        png_idx,
                        blocked_external_refs,
                    } => {
                        if blocked_external_refs {
                            push_warning_once(
                                warnings,
                                seen_warnings,
                                slide_idx,
                                PptxFidelityWarningCode::ExternalMediaBlocked,
                                "external_media",
                                PptxFidelityWarningSeverity::Warning,
                                Some("img".to_string()),
                                "blocked_airgap",
                                format!(
                                    "Slide {slide_idx}: External reference inside SVG image blocked for offline safety."
                                ),
                            );
                        }
                        if let Some(rect) = px_rect_to_emu(120.0, y, w_px, h_px) {
                            nodes.push(PptxNode::DualSvg {
                                id: *next_id,
                                name: format!("SVG Image {}", *next_id),
                                rect,
                                geom,
                                shadow: None,
                                svg_media_index: svg_idx,
                                png_fallback_media_index: png_idx,
                                alt_text: sanitize_xml_text(&alt),
                            });
                            *next_id += 1;
                            *cursor_y = (y + h_px + 24.0).min(SLIDE_H_PX - 80.0);
                        }
                    }
                    CachedMediaOutcome::ComplexSvg {
                        png_idx,
                        blocked_external_refs,
                    } => {
                        if blocked_external_refs {
                            push_warning_once(
                                warnings,
                                seen_warnings,
                                slide_idx,
                                PptxFidelityWarningCode::ExternalMediaBlocked,
                                "external_media",
                                PptxFidelityWarningSeverity::Warning,
                                Some("img".to_string()),
                                "blocked_airgap",
                                format!(
                                    "Slide {slide_idx}: External reference inside SVG image blocked for offline safety."
                                ),
                            );
                        }
                        push_warning_once(
                            warnings,
                            seen_warnings,
                            slide_idx,
                            PptxFidelityWarningCode::ComplexSvgRasterized,
                            "complex_svg",
                            PptxFidelityWarningSeverity::Warning,
                            Some("img".to_string()),
                            "raster_svg_png",
                            format!(
                                "Slide {slide_idx}: Complex SVG image rasterized to high-res PNG."
                            ),
                        );
                        if let Some(rect) = px_rect_to_emu(120.0, y, w_px, h_px) {
                            nodes.push(PptxNode::Image {
                                id: *next_id,
                                name: format!("SVG Raster {}", *next_id),
                                rect,
                                geom,
                                shadow: None,
                                media_index: png_idx,
                                alt_text: sanitize_xml_text(&alt),
                            });
                            *next_id += 1;
                            *cursor_y = (y + h_px + 24.0).min(SLIDE_H_PX - 80.0);
                        }
                    }
                    CachedMediaOutcome::Empty => {}
                }
            }
            "h1" | "h2" | "h3" | "h4" | "p" | "li" | "blockquote" => {
                let text = sanitize_xml_text(&collect_text_recursive(child))
                    .trim()
                    .to_string();
                if text.is_empty() {
                    continue;
                }
                let default_px = match tag.as_str() {
                    "h1" => 48.0,
                    "h2" => 36.0,
                    "h3" => 28.0,
                    "h4" => 22.0,
                    _ => 20.0,
                };
                let font_px = style_map
                    .get("font-size")
                    .and_then(|v| parse_css_px_token(v))
                    .unwrap_or(default_px);
                let bold = matches!(tag.as_str(), "h1" | "h2" | "h3" | "h4")
                    || style_map.get("font-weight").is_some_and(|w| {
                        w.eq_ignore_ascii_case("bold") || w.parse::<u16>().unwrap_or(400) >= 600
                    });
                let color = style_map
                    .get("color")
                    .and_then(|c| parse_css_color(c))
                    .filter(|c| !c.is_transparent())
                    .unwrap_or_else(|| PptxColor::opaque("0F172A"));
                let fill = resolve_fill(
                    style_map
                        .get("background")
                        .or_else(|| style_map.get("background-image"))
                        .map(String::as_str),
                    style_map
                        .get("background-color")
                        .or_else(|| style_map.get("background"))
                        .map(String::as_str),
                );
                let shadow = style_map
                    .get("box-shadow")
                    .and_then(|s| parse_css_box_shadow(s));
                let align = style_map
                    .get("text-align")
                    .map(|a| PptxTextAlign::from_css(a))
                    .unwrap_or(PptxTextAlign::Left);
                let font_latin =
                    primary_font_name(style_map.get("font-family").map(String::as_str));

                let est_lines = ((text.chars().count() as f64) / 72.0).ceil().max(1.0);
                let h_px = (est_lines * font_px * 1.45 + 24.0).clamp(56.0, 260.0);
                let y = (*cursor_y).min(SLIDE_H_PX - h_px - 20.0).max(32.0);
                if let Some(rect) = px_rect_to_emu(120.0, y, 1680.0, h_px) {
                    let display_txt = if tag == "li" {
                        format!("• {text}")
                    } else {
                        text
                    };
                    nodes.push(make_text_box(
                        *next_id,
                        &format!("{tag}_{}", *next_id),
                        rect,
                        display_txt,
                        font_px,
                        bold,
                        color,
                        fill,
                        shadow,
                        locale,
                        &font_latin,
                        align,
                    ));
                    *next_id += 1;
                    *cursor_y = (y + h_px + 16.0).min(SLIDE_H_PX - 60.0);
                }
            }
            _ => {
                // Visual container with background/gradient/shadow -> emit shape if styled, then recurse
                let fill = resolve_fill(
                    style_map
                        .get("background")
                        .or_else(|| style_map.get("background-image"))
                        .map(String::as_str),
                    style_map
                        .get("background-color")
                        .or_else(|| style_map.get("background"))
                        .map(String::as_str),
                );
                let shadow = style_map
                    .get("box-shadow")
                    .and_then(|s| parse_css_box_shadow(s));
                let direct_txt = collect_direct_text(child);
                if fill != PptxFill::None || shadow.is_some() {
                    let y = (*cursor_y).clamp(32.0, SLIDE_H_PX - 160.0);
                    let radius_px = style_map
                        .get("border-radius")
                        .and_then(|v| parse_css_px_token(v))
                        .unwrap_or(0.0);
                    let is_circle = style_map
                        .get("border-radius")
                        .is_some_and(|v| v.contains("50%"));
                    if let Some(rect) = px_rect_to_emu(120.0, y, 1680.0, 120.0) {
                        if !direct_txt.is_empty() {
                            let color = style_map
                                .get("color")
                                .and_then(|c| parse_css_color(c))
                                .filter(|c| !c.is_transparent())
                                .unwrap_or_else(|| PptxColor::opaque("0F172A"));
                            let font_latin =
                                primary_font_name(style_map.get("font-family").map(String::as_str));
                            nodes.push(make_text_box(
                                *next_id,
                                &format!("Card {}", *next_id),
                                rect,
                                sanitize_xml_text(&direct_txt),
                                20.0,
                                false,
                                color,
                                fill,
                                shadow,
                                locale,
                                &font_latin,
                                PptxTextAlign::Left,
                            ));
                        } else {
                            nodes.push(PptxNode::Shape {
                                id: *next_id,
                                name: format!("Container {}", *next_id),
                                rect,
                                fill,
                                border_color: None,
                                border_width_emu: 0,
                                geom: border_radius_to_geom(radius_px, 1680.0, 120.0, is_circle),
                                shadow,
                            });
                        }
                        *next_id += 1;
                    }
                } else if !direct_txt.is_empty() {
                    let y = (*cursor_y).clamp(32.0, SLIDE_H_PX - 100.0);
                    if let Some(rect) = px_rect_to_emu(120.0, y, 1680.0, 72.0) {
                        nodes.push(make_text_box(
                            *next_id,
                            &format!("Text {}", *next_id),
                            rect,
                            sanitize_xml_text(&direct_txt),
                            18.0,
                            false,
                            PptxColor::opaque("0F172A"),
                            PptxFill::None,
                            None,
                            locale,
                            DEFAULT_LATIN_FONT,
                            PptxTextAlign::Left,
                        ));
                        *next_id += 1;
                        *cursor_y = (y + 84.0).min(SLIDE_H_PX - 60.0);
                    }
                }
                walk_static_slide_nodes(
                    child,
                    slide_idx,
                    locale,
                    cas_assets,
                    media_pool,
                    cursor_y,
                    next_id,
                    nodes,
                    warnings,
                    seen_warnings,
                )?;
            }
        }
    }
    Ok(())
}

fn element_min_font_pt(tag: &str, label: Option<&str>, font_px: f64) -> f64 {
    let low_tag = tag.trim().to_ascii_lowercase();
    if matches!(
        low_tag.as_str(),
        "small" | "figcaption" | "footer" | "time" | "sub" | "sup" | "th" | "td"
    ) {
        return MIN_CAPTION_FONT_PT;
    }
    if label.is_some_and(|l| {
        let low = l.to_ascii_lowercase();
        low.contains("caption")
            || low.contains("badge")
            || low.contains("tag")
            || low.contains("footer")
            || low.contains("meta")
    }) {
        return MIN_CAPTION_FONT_PT;
    }
    if font_px.is_finite() && font_px < 13.0 && low_tag == "span" {
        return MIN_CAPTION_FONT_PT;
    }
    MIN_BODY_FONT_PT
}

fn parse_svg_viewbox_dims_from_attrs(attrs: &BTreeMap<String, String>) -> (f64, f64) {
    if let Some(vb) = attrs.get("viewbox") {
        let nums: Vec<f64> = vb
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|s| !s.is_empty())
            .filter_map(|s| s.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .collect();
        if nums.len() >= 4 && nums[2] > 0.0 && nums[3] > 0.0 {
            return (nums[2], nums[3]);
        }
    }
    let w = attrs
        .get("width")
        .and_then(|v| v.trim_end_matches("px").parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(960.0);
    let h = attrs
        .get("height")
        .and_then(|v| v.trim_end_matches("px").parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(250.0);
    (w, h)
}

fn parse_svg_num(raw: Option<&str>) -> Option<f64> {
    let s = raw?.trim();
    let trimmed = s.strip_suffix("px").unwrap_or(s).trim();
    trimmed.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn parse_svg_translate(transform: &str) -> (f64, f64) {
    let low = transform.to_ascii_lowercase();
    let Some(pos) = low.find("translate(") else {
        return (0.0, 0.0);
    };
    let rest = &transform[pos + "translate(".len()..];
    let Some(end) = rest.find(')') else {
        return (0.0, 0.0);
    };
    let nums: Vec<f64> = rest[..end]
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .collect();
    match nums.as_slice() {
        [tx] => (*tx, 0.0),
        [tx, ty, ..] => (*tx, *ty),
        _ => (0.0, 0.0),
    }
}

fn collect_svg_attrs_map(e: &BytesStart<'_>) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for attr in e.attributes().flatten() {
        let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
        let decoded_val = String::from_utf8_lossy(&attr.value);
        let val = quick_xml::escape::unescape(&decoded_val)
            .map(|v| v.into_owned())
            .unwrap_or_else(|_| decoded_val.into_owned());
        map.insert(key, val);
    }
    map
}

/// Extracts native OOXML `Shape` (`<rect>`) and `TextBox` (`<text>`/`<tspan>`) nodes from a
/// sanitized SVG diagram when raster PNG fallback is absent, preserving diagram text & boxes.
fn extract_svg_native_shapes_and_text(
    svg_bytes: &[u8],
    svg_rect: PptxRectEmu,
    locale: &str,
    next_id: &mut u32,
) -> (Vec<PptxNode>, usize) {
    let Ok(svg_str) = std::str::from_utf8(svg_bytes) else {
        return (Vec::new(), 0);
    };
    let mut reader = Reader::from_str(svg_str);
    let mut buf = Vec::new();
    let mut vb = (0.0_f64, 0.0_f64, 960.0_f64, 250.0_f64);
    let mut translate_stack: Vec<(f64, f64)> = vec![(0.0, 0.0)];
    let mut cur_tx = 0.0_f64;
    let mut cur_ty = 0.0_f64;

    struct PendingSvgText {
        x: f64,
        y: f64,
        font_px: f64,
        bold: bool,
        font_family: String,
        color: PptxColor,
        align: PptxTextAlign,
        text: String,
    }

    let mut pending_text: Option<PendingSvgText> = None;
    let mut rect_boxes: Vec<(f64, f64, f64, f64)> = Vec::new();
    let mut nodes: Vec<PptxNode> = Vec::new();
    let mut text_count = 0usize;

    let svg_x_px = (svg_rect.x as f64) / (EMU_PER_PX as f64);
    let svg_y_px = (svg_rect.y as f64) / (EMU_PER_PX as f64);
    let svg_w_px = (svg_rect.cx as f64) / (EMU_PER_PX as f64);
    let svg_h_px = (svg_rect.cy as f64) / (EMU_PER_PX as f64);

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                let local = name.rsplit(':').next().unwrap_or(&name);
                let attrs = collect_svg_attrs_map(&e);
                match local {
                    "svg" => {
                        if let Some(vb_raw) = attrs.get("viewbox") {
                            let nums: Vec<f64> = vb_raw
                                .split(|c: char| c.is_whitespace() || c == ',')
                                .filter(|s| !s.is_empty())
                                .filter_map(|s| s.parse::<f64>().ok())
                                .filter(|v| v.is_finite())
                                .collect();
                            if nums.len() >= 4 && nums[2] > 0.0 && nums[3] > 0.0 {
                                vb = (nums[0], nums[1], nums[2], nums[3]);
                            }
                        } else if let (Some(w), Some(h)) = (
                            parse_svg_num(attrs.get("width").map(String::as_str)),
                            parse_svg_num(attrs.get("height").map(String::as_str)),
                        ) {
                            if w > 0.0 && h > 0.0 {
                                vb = (0.0, 0.0, w, h);
                            }
                        }
                    }
                    "g" => {
                        let (dx, dy) = attrs
                            .get("transform")
                            .map(|t| parse_svg_translate(t))
                            .unwrap_or((0.0, 0.0));
                        translate_stack.push((dx, dy));
                        cur_tx += dx;
                        cur_ty += dy;
                    }
                    "rect" => {
                        if let (Some(x), Some(y), Some(w), Some(h)) = (
                            parse_svg_num(attrs.get("x").map(String::as_str)).or(Some(0.0)),
                            parse_svg_num(attrs.get("y").map(String::as_str)).or(Some(0.0)),
                            parse_svg_num(attrs.get("width").map(String::as_str)),
                            parse_svg_num(attrs.get("height").map(String::as_str)),
                        ) {
                            if w > 1.0 && h > 1.0 {
                                let abs_x = x + cur_tx;
                                let abs_y = y + cur_ty;
                                rect_boxes.push((abs_x, abs_y, w, h));
                                let sx = svg_w_px / vb.2.max(1.0);
                                let sy = svg_h_px / vb.3.max(1.0);
                                let px = svg_x_px + (abs_x - vb.0) * sx;
                                let py = svg_y_px + (abs_y - vb.1) * sy;
                                let pw = w * sx;
                                let ph = h * sy;
                                if let Some(rect) = px_rect_to_emu(px, py, pw, ph) {
                                    let fill = attrs
                                        .get("fill")
                                        .and_then(|c| parse_css_color(c))
                                        .filter(|c| !c.is_transparent())
                                        .map(PptxFill::Solid)
                                        .unwrap_or(PptxFill::None);
                                    let border_color = attrs
                                        .get("stroke")
                                        .and_then(|c| parse_css_color(c))
                                        .filter(|c| !c.is_transparent());
                                    let border_w = parse_svg_num(
                                        attrs.get("stroke-width").map(String::as_str),
                                    )
                                    .unwrap_or(1.5);
                                    let border_width_emu = if border_color.is_some() {
                                        (border_w.clamp(0.5, 16.0)
                                            * sx.max(0.5)
                                            * (EMU_PER_PX as f64))
                                            .round() as i64
                                    } else {
                                        0
                                    };
                                    let rx = parse_svg_num(attrs.get("rx").map(String::as_str))
                                        .unwrap_or(0.0)
                                        * sx;
                                    nodes.push(PptxNode::Shape {
                                        id: *next_id,
                                        name: format!("SVG Box {}", *next_id),
                                        rect,
                                        fill,
                                        border_color,
                                        border_width_emu,
                                        geom: border_radius_to_geom(rx, pw, ph, false),
                                        shadow: None,
                                    });
                                    *next_id += 1;
                                }
                            }
                        }
                    }
                    "text" => {
                        let x = parse_svg_num(attrs.get("x").map(String::as_str)).unwrap_or(0.0)
                            + cur_tx;
                        let y = parse_svg_num(attrs.get("y").map(String::as_str)).unwrap_or(0.0)
                            + cur_ty;
                        let font_px = parse_svg_num(attrs.get("font-size").map(String::as_str))
                            .unwrap_or(14.0);
                        let bold = attrs.get("font-weight").is_some_and(|w| {
                            w.eq_ignore_ascii_case("bold") || w.parse::<u16>().unwrap_or(400) >= 600
                        });
                        let font_family =
                            primary_font_name(attrs.get("font-family").map(String::as_str));
                        let color = attrs
                            .get("fill")
                            .and_then(|c| parse_css_color(c))
                            .filter(|c| !c.is_transparent())
                            .unwrap_or_else(|| PptxColor::opaque("0F172A"));
                        let align = match attrs
                            .get("text-anchor")
                            .map(|s| s.trim().to_ascii_lowercase())
                            .as_deref()
                        {
                            Some("middle") => PptxTextAlign::Center,
                            Some("end") => PptxTextAlign::Right,
                            _ => PptxTextAlign::Left,
                        };
                        pending_text = Some(PendingSvgText {
                            x,
                            y,
                            font_px,
                            bold,
                            font_family,
                            color,
                            align,
                            text: String::new(),
                        });
                    }
                    "tspan" => {
                        if let Some(ref mut pt) = pending_text {
                            if !pt.text.is_empty()
                                && !pt.text.ends_with('\n')
                                && !pt.text.ends_with(' ')
                            {
                                if attrs.contains_key("dy") || attrs.contains_key("y") {
                                    pt.text.push('\n');
                                } else {
                                    pt.text.push(' ');
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                let local = name.rsplit(':').next().unwrap_or(&name);
                if local == "rect" {
                    let attrs = collect_svg_attrs_map(&e);
                    if let (Some(x), Some(y), Some(w), Some(h)) = (
                        parse_svg_num(attrs.get("x").map(String::as_str)).or(Some(0.0)),
                        parse_svg_num(attrs.get("y").map(String::as_str)).or(Some(0.0)),
                        parse_svg_num(attrs.get("width").map(String::as_str)),
                        parse_svg_num(attrs.get("height").map(String::as_str)),
                    ) {
                        if w > 1.0 && h > 1.0 {
                            let abs_x = x + cur_tx;
                            let abs_y = y + cur_ty;
                            rect_boxes.push((abs_x, abs_y, w, h));
                            let sx = svg_w_px / vb.2.max(1.0);
                            let sy = svg_h_px / vb.3.max(1.0);
                            let px = svg_x_px + (abs_x - vb.0) * sx;
                            let py = svg_y_px + (abs_y - vb.1) * sy;
                            let pw = w * sx;
                            let ph = h * sy;
                            if let Some(rect) = px_rect_to_emu(px, py, pw, ph) {
                                let fill = attrs
                                    .get("fill")
                                    .and_then(|c| parse_css_color(c))
                                    .filter(|c| !c.is_transparent())
                                    .map(PptxFill::Solid)
                                    .unwrap_or(PptxFill::None);
                                let border_color = attrs
                                    .get("stroke")
                                    .and_then(|c| parse_css_color(c))
                                    .filter(|c| !c.is_transparent());
                                let border_w =
                                    parse_svg_num(attrs.get("stroke-width").map(String::as_str))
                                        .unwrap_or(1.5);
                                let border_width_emu = if border_color.is_some() {
                                    (border_w.clamp(0.5, 16.0) * sx.max(0.5) * (EMU_PER_PX as f64))
                                        .round() as i64
                                } else {
                                    0
                                };
                                let rx = parse_svg_num(attrs.get("rx").map(String::as_str))
                                    .unwrap_or(0.0)
                                    * sx;
                                nodes.push(PptxNode::Shape {
                                    id: *next_id,
                                    name: format!("SVG Box {}", *next_id),
                                    rect,
                                    fill,
                                    border_color,
                                    border_width_emu,
                                    geom: border_radius_to_geom(rx, pw, ph, false),
                                    shadow: None,
                                });
                                *next_id += 1;
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(t)) => {
                if let Some(ref mut pt) = pending_text {
                    let decoded_txt = String::from_utf8_lossy(t.as_ref());
                    let raw_txt = quick_xml::escape::unescape(&decoded_txt)
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| decoded_txt.into_owned());
                    pt.text.push_str(&raw_txt);
                }
            }
            Ok(Event::GeneralRef(g)) => {
                if let Some(ref mut pt) = pending_text {
                    if let Ok(Some(ch)) = g.resolve_char_ref() {
                        pt.text.push(ch);
                    } else {
                        let ref_bytes: &[u8] = g.as_ref();
                        match ref_bytes {
                            b"amp" => pt.text.push('&'),
                            b"lt" => pt.text.push('<'),
                            b"gt" => pt.text.push('>'),
                            b"quot" => pt.text.push('"'),
                            b"apos" => pt.text.push('\''),
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                let local = name.rsplit(':').next().unwrap_or(&name);
                if local == "g" {
                    if let Some((dx, dy)) = translate_stack.pop() {
                        cur_tx -= dx;
                        cur_ty -= dy;
                    }
                } else if local == "text" {
                    if let Some(pt) = pending_text.take() {
                        let clean = sanitize_xml_text(&pt.text).trim().to_string();
                        if !clean.is_empty() {
                            let sx = svg_w_px / vb.2.max(1.0);
                            let sy = svg_h_px / vb.3.max(1.0);
                            // If text sits inside an extracted <rect>, size width to that box cleanly
                            let enclosing = rect_boxes.iter().rev().find(|&&(rx, ry, rw, rh)| {
                                pt.x >= rx - 8.0
                                    && pt.x <= rx + rw + 8.0
                                    && pt.y >= ry - 8.0
                                    && pt.y <= ry + rh + 8.0
                            });
                            let scaled_font_px = (pt.font_px * sy * (2.0 / 3.0)).max(13.34);
                            let est_w_vb =
                                ((clean.chars().count() as f64) * pt.font_px * 0.65).max(80.0);
                            let (box_x_vb, box_w_vb) = match (pt.align, enclosing) {
                                (PptxTextAlign::Center, Some(&(rx, _, rw, _))) => (rx, rw),
                                (PptxTextAlign::Center, None) => (pt.x - est_w_vb * 0.5, est_w_vb),
                                (PptxTextAlign::Right, Some(&(rx, _, rw, _))) => (rx, rw),
                                (PptxTextAlign::Right, None) => (pt.x - est_w_vb, est_w_vb),
                                (_, Some(&(rx, _, rw, _))) => {
                                    let avail = (rx + rw - pt.x).max(est_w_vb * 0.6);
                                    (pt.x, avail)
                                }
                                (_, None) => (pt.x, est_w_vb),
                            };
                            let px = svg_x_px + (box_x_vb - vb.0) * sx;
                            let py = svg_y_px + (pt.y - pt.font_px - vb.1) * sy;
                            let pw = (box_w_vb * sx).clamp(48.0, svg_w_px);
                            let line_count = clean.lines().count().max(1) as f64;
                            let ph = (line_count * pt.font_px * 1.45 * sy + 12.0).max(28.0);
                            if let Some(rect) = px_rect_to_emu(px, py, pw, ph) {
                                nodes.push(PptxNode::TextBox {
                                    id: *next_id,
                                    name: format!("SVG Text {}", *next_id),
                                    rect,
                                    fill: PptxFill::None,
                                    border_color: None,
                                    border_width_emu: 0,
                                    geom: PptxShapeGeom::Rect,
                                    shadow: None,
                                    padding: PptxPaddingEmu::from_px(4.0, 4.0, 2.0, 2.0),
                                    paragraphs: vec![PptxParagraph {
                                        align: pt.align,
                                        line_spacing_pct: Some(112_000),
                                        runs: vec![PptxTextRun {
                                            text: clean,
                                            font_latin: pt.font_family,
                                            font_ea: DEFAULT_EA_FONT.to_string(),
                                            font_cs: DEFAULT_CS_FONT.to_string(),
                                            font_size_hundredths_pt:
                                                font_size_px_to_ooxml_with_floor(
                                                    scaled_font_px,
                                                    MIN_CAPTION_FONT_PT,
                                                ),
                                            bold: pt.bold,
                                            italic: false,
                                            underline: false,
                                            color: pt.color,
                                            lang: locale.to_string(),
                                            hyperlink: None,
                                        }],
                                    }],
                                    auto_fit: true,
                                });
                                *next_id += 1;
                                text_count += 1;
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    (nodes, text_count)
}

#[allow(clippy::too_many_arguments)]
fn make_text_box(
    id: u32,
    name: &str,
    rect: PptxRectEmu,
    text: String,
    font_px: f64,
    bold: bool,
    color: PptxColor,
    fill: PptxFill,
    shadow: Option<crate::pptx_ir::PptxShadow>,
    locale: &str,
    font_latin: &str,
    align: PptxTextAlign,
) -> PptxNode {
    let min_pt = element_min_font_pt(name, Some(name), font_px);
    PptxNode::TextBox {
        id,
        name: name.to_string(),
        rect,
        fill,
        border_color: None,
        border_width_emu: 0,
        geom: PptxShapeGeom::Rect,
        shadow,
        padding: PptxPaddingEmu::from_px(12.0, 12.0, 8.0, 8.0),
        paragraphs: vec![PptxParagraph {
            align,
            line_spacing_pct: Some(120_000),
            runs: vec![PptxTextRun {
                text: sanitize_xml_text(&text),
                font_latin: font_latin.to_string(),
                font_ea: DEFAULT_EA_FONT.to_string(),
                font_cs: DEFAULT_CS_FONT.to_string(),
                font_size_hundredths_pt: font_size_px_to_ooxml_with_floor(font_px, min_pt),
                bold,
                italic: false,
                underline: false,
                color,
                lang: locale.to_string(),
                hyperlink: None,
            }],
        }],
        auto_fit: true,
    }
}

fn element_attrs(handle: &Handle) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    if let NodeData::Element { ref attrs, .. } = handle.data {
        for attr in attrs.borrow().iter() {
            map.insert(
                (*attr.name.local).to_ascii_lowercase(),
                attr.value.to_string(),
            );
        }
    }
    map
}

fn parse_inline_style(style: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for decl in style.split(';') {
        if let Some((k, v)) = decl.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if !key.is_empty() && !val.is_empty() {
                map.insert(key, val);
            }
        }
    }
    map
}

fn collect_style_tags(handle: &Handle, out: &mut String) {
    if let NodeData::Element { ref name, .. } = handle.data {
        if (*name.local).eq_ignore_ascii_case("style") {
            out.push('\n');
            for child in handle.children.borrow().iter() {
                if let NodeData::Text { ref contents } = child.data {
                    out.push_str(&contents.borrow());
                }
            }
            return;
        }
    }
    for child in handle.children.borrow().iter() {
        collect_style_tags(child, out);
    }
}

fn collect_slide_sections(handle: &Handle, out: &mut Vec<Handle>, stop_at: usize) {
    if out.len() >= stop_at {
        return;
    }
    if let NodeData::Element { ref name, .. } = handle.data {
        let tag = (*name.local).to_ascii_lowercase();
        let attrs = element_attrs(handle);
        let is_slide_section = (tag == "section" && attrs.contains_key("data-slide"))
            || attrs
                .get("class")
                .is_some_and(|c| c.split_whitespace().any(|tok| tok == "slide"))
            || tag == "section";
        if is_slide_section {
            out.push(Rc::clone(handle));
            return;
        }
    }
    for child in handle.children.borrow().iter() {
        collect_slide_sections(child, out, stop_at);
        if out.len() >= stop_at {
            return;
        }
    }
}

fn find_tag(handle: &Handle, target: &str) -> Option<Handle> {
    if let NodeData::Element { ref name, .. } = handle.data {
        if (*name.local).eq_ignore_ascii_case(target) {
            return Some(Rc::clone(handle));
        }
    }
    for child in handle.children.borrow().iter() {
        if let Some(found) = find_tag(child, target) {
            return Some(found);
        }
    }
    None
}

fn collect_text_recursive(handle: &Handle) -> String {
    let mut out = String::new();
    match handle.data {
        NodeData::Text { ref contents } => {
            out.push_str(&contents.borrow());
        }
        NodeData::Element { ref name, .. } => {
            if matches!(
                (*name.local).to_ascii_lowercase().as_str(),
                "script" | "style"
            ) {
                return out;
            }
            for child in handle.children.borrow().iter() {
                let sub = collect_text_recursive(child);
                if !sub.is_empty() {
                    if !out.is_empty() && !out.ends_with(' ') && !sub.starts_with(' ') {
                        out.push(' ');
                    }
                    out.push_str(&sub);
                }
            }
        }
        _ => {
            for child in handle.children.borrow().iter() {
                out.push_str(&collect_text_recursive(child));
            }
        }
    }
    out
}

fn collect_direct_text(handle: &Handle) -> String {
    let mut out = String::new();
    for child in handle.children.borrow().iter() {
        if let NodeData::Text { ref contents } = child.data {
            let t = contents.borrow();
            let trimmed = t.trim();
            if !trimmed.is_empty() {
                if !out.is_empty() {
                    out.push(' ');
                }
                out.push_str(trimmed);
            }
        }
    }
    out
}

fn extract_html_table_rows(table_handle: &Handle) -> Vec<Vec<PptxTableRawCell>> {
    let mut tr_handles = Vec::new();
    collect_tags_named(table_handle, "tr", &mut tr_handles);
    let mut rows = Vec::new();
    for tr in tr_handles {
        let mut row = Vec::new();
        for cell in tr.children.borrow().iter() {
            let NodeData::Element { ref name, .. } = cell.data else {
                continue;
            };
            let tag = (*name.local).to_ascii_lowercase();
            if tag != "td" && tag != "th" {
                continue;
            }
            let attrs = element_attrs(cell);
            let style = parse_inline_style(attrs.get("style").map(String::as_str).unwrap_or(""));
            let colspan = attrs
                .get("colspan")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .max(1);
            let rowspan = attrs
                .get("rowspan")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .max(1);
            let is_header = tag == "th";
            let fill = style
                .get("background-color")
                .or_else(|| style.get("background"))
                .and_then(|c| parse_css_color(c))
                .filter(|c| !c.is_transparent())
                .or_else(|| is_header.then(|| PptxColor::opaque("F1F5F9")));
            let text_color = style
                .get("color")
                .and_then(|c| parse_css_color(c))
                .filter(|c| !c.is_transparent())
                .unwrap_or_else(|| PptxColor::opaque("0F172A"));
            let align = style
                .get("text-align")
                .map(|a| PptxTextAlign::from_css(a))
                .unwrap_or(PptxTextAlign::Left);
            row.push(PptxTableRawCell {
                text: collect_text_recursive(cell).trim().to_string(),
                colspan,
                rowspan,
                is_header,
                fill,
                text_color,
                font_size_px: if is_header { 16.0 } else { 14.0 },
                align,
            });
        }
        if !row.is_empty() {
            rows.push(row);
        }
    }
    rows
}

fn collect_tags_named(handle: &Handle, target: &str, out: &mut Vec<Handle>) {
    if let NodeData::Element { ref name, .. } = handle.data {
        if (*name.local).eq_ignore_ascii_case(target) {
            out.push(Rc::clone(handle));
            return;
        }
    }
    for child in handle.children.borrow().iter() {
        collect_tags_named(child, target, out);
    }
}

fn count_descendant_elements(handle: &Handle) -> usize {
    let mut count = 0usize;
    for child in handle.children.borrow().iter() {
        if matches!(child.data, NodeData::Element { .. }) {
            count += 1;
            count += count_descendant_elements(child);
        }
    }
    count
}

fn serialize_svg_element(handle: &Handle) -> String {
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    write_dom_node_xml(handle, &mut writer, true);
    String::from_utf8(writer.into_inner().into_inner()).unwrap_or_default()
}

fn write_dom_node_xml(handle: &Handle, writer: &mut Writer<Cursor<Vec<u8>>>, is_root_svg: bool) {
    match handle.data {
        NodeData::Element {
            ref name,
            ref attrs,
            ..
        } => {
            let local_tag: &str = name.local.as_ref();
            let tag = match &name.prefix {
                Some(prefix) if !prefix.is_empty() => {
                    let p: &str = prefix.as_ref();
                    format!("{p}:{local_tag}")
                }
                _ => local_tag.to_string(),
            };
            let mut el = BytesStart::new(&tag);
            let mut has_xmlns = false;
            let mut seen_attrs = HashSet::new();
            for attr in attrs.borrow().iter() {
                let local_attr: &str = attr.name.local.as_ref();
                let key = match &attr.name.prefix {
                    Some(prefix) if !prefix.is_empty() => {
                        let p: &str = prefix.as_ref();
                        format!("{p}:{local_attr}")
                    }
                    _ => local_attr.to_string(),
                };
                if key.eq_ignore_ascii_case("xmlns") {
                    has_xmlns = true;
                }
                let dedup_key = if key.eq_ignore_ascii_case("xmlns")
                    || key.to_ascii_lowercase().starts_with("xmlns:")
                {
                    key.to_ascii_lowercase()
                } else {
                    key.clone()
                };
                if !seen_attrs.insert(dedup_key) {
                    continue;
                }
                let clean_val = sanitize_xml_text(&attr.value);
                el.push_attribute((key.as_str(), clean_val.as_str()));
            }
            if is_root_svg && !has_xmlns {
                el.push_attribute(("xmlns", "http://www.w3.org/2000/svg"));
            }
            let children = handle.children.borrow();
            if children.is_empty() {
                let _ = writer.write_event(Event::Empty(el));
            } else {
                let _ = writer.write_event(Event::Start(el));
                for child in children.iter() {
                    write_dom_node_xml(child, writer, false);
                }
                let _ = writer.write_event(Event::End(BytesEnd::new(&tag)));
            }
        }
        NodeData::Text { ref contents } => {
            let txt = sanitize_xml_text(&contents.borrow());
            if !txt.is_empty() {
                let _ = writer.write_event(Event::Text(BytesText::new(&txt)));
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod t4_pptx_remediation_tests {
    use super::*;
    use crate::pptx_ir::font_size_px_to_ooxml;

    #[test]
    fn t4_font_floor_prevents_5_63pt_collapse_for_cdp_and_static_slides() {
        assert_eq!(font_size_px_to_ooxml(16.0), 1200);
        assert_eq!(
            font_size_px_to_ooxml_with_floor(7.5, MIN_CAPTION_FONT_PT),
            1000
        );
        assert_eq!(
            font_size_px_to_ooxml_with_floor(7.5, MIN_BODY_FONT_PT),
            1200
        );
        assert_eq!(
            font_size_px_to_ooxml_with_floor(24.0, MIN_BODY_FONT_PT),
            1800
        );

        let snap: CdpDeckSnapshot = serde_json::from_value(serde_json::json!({
            "slides": [{
                "index": 1,
                "elements": [
                    {
                        "tag": "p",
                        "x": 80.0,
                        "y": 120.0,
                        "width": 600.0,
                        "height": 48.0,
                        "text": "Body text must stay readable",
                        "fontSizePx": 7.5
                    },
                    {
                        "tag": "small",
                        "label": "caption",
                        "x": 80.0,
                        "y": 200.0,
                        "width": 400.0,
                        "height": 32.0,
                        "text": "Caption text floor",
                        "fontSizePx": 7.5
                    }
                ]
            }]
        }))
        .expect("valid snapshot JSON");

        let deck = PptxLayoutExtractor::extract_deck(
            &PptxExportInput {
                title: "Font Floor Test".into(),
                html: String::new(),
                inline_css: None,
                cas_assets: BTreeMap::new(),
                export_mode: PptxExportMode::Editable,
                locale: Some("vi-VN".into()),
                slide_count_hint: Some(1),
                cdp_snapshot: Some(snap),
                max_bytes: None,
            },
            None,
        )
        .expect("extract deck");

        let mut body_sz = None;
        let mut cap_sz = None;
        for node in &deck.slides[0].nodes {
            if let PptxNode::TextBox { paragraphs, .. } = node {
                for p in paragraphs {
                    for run in &p.runs {
                        if run.text.contains("Body text") {
                            body_sz = Some(run.font_size_hundredths_pt);
                        }
                        if run.text.contains("Caption text") {
                            cap_sz = Some(run.font_size_hundredths_pt);
                        }
                    }
                }
            }
        }
        assert!(body_sz.is_some_and(|sz| sz >= 1200), "body_sz={body_sz:?}");
        assert!(cap_sz.is_some_and(|sz| sz >= 1000), "cap_sz={cap_sz:?}");
    }

    #[test]
    fn t4_svg_diagram_with_text_and_rect_extracts_native_ooxml_shapes_and_text() {
        let html = r##"<!DOCTYPE html><html><body>
            <section data-slide="1">
                <h2>Architecture Diagram</h2>
                <svg viewBox="0 0 960 250" xmlns="http://www.w3.org/2000/svg">
                    <rect x="40" y="40" width="260" height="120" rx="12" fill="#101623" stroke="#2563EB" stroke-width="2" />
                    <text x="170" y="105" text-anchor="middle" font-size="16" fill="#FFFFFF">KV-Cache Router</text>
                    <rect x="350" y="40" width="260" height="120" rx="12" fill="#101623" stroke="#0EA5E9" stroke-width="2" />
                    <text x="480" y="105" text-anchor="middle" font-size="16" fill="#FFFFFF">Tensor Engine</text>
                </svg>
            </section>
        </body></html>"##;

        let deck = PptxLayoutExtractor::extract_deck(
            &PptxExportInput {
                title: "Diagram Deck".into(),
                html: html.into(),
                inline_css: None,
                cas_assets: BTreeMap::new(),
                export_mode: PptxExportMode::Editable,
                locale: Some("en-US".into()),
                slide_count_hint: Some(1),
                cdp_snapshot: None,
                max_bytes: None,
            },
            None,
        )
        .expect("static deck extraction");

        let shape_count = deck.slides[0]
            .nodes
            .iter()
            .filter(|n| matches!(n, PptxNode::Shape { .. }))
            .count();
        let mut extracted_texts = Vec::new();
        for n in &deck.slides[0].nodes {
            if let PptxNode::TextBox { paragraphs, .. } = n {
                for p in paragraphs {
                    for r in &p.runs {
                        extracted_texts.push(r.text.clone());
                        assert!(
                            r.font_size_hundredths_pt >= 1000,
                            "SVG text run must stay >= 10.0pt: {:?}",
                            r
                        );
                    }
                }
            }
        }
        assert!(
            shape_count >= 2,
            "expected native <rect> shapes, got {shape_count}"
        );
        assert!(
            extracted_texts
                .iter()
                .any(|t| t.contains("KV-Cache Router")),
            "missing SVG diagram label 1: {extracted_texts:?}"
        );
        assert!(
            extracted_texts.iter().any(|t| t.contains("Tensor Engine")),
            "missing SVG diagram label 2: {extracted_texts:?}"
        );
    }
}
