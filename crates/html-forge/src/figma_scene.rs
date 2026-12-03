// @story 15.2
// @implements AC-01, AC-02, AC-05, AC-07
//! Figma Scene Graph Bridge (`data-figma-*`, pinned `1440x900` root-16px CSS resolver,
//! deterministic `loadFontAsync({ family, style })` normalizer, generic CSS family fail-closed
//! rejection, `.cowok-figma.json` v2 builder, `data-figma-*` production stripper, and
//! external label sanitization).

use std::collections::{BTreeMap, BTreeSet};

use html5ever::parse_document;
use html5ever::tendril::TendrilSink;
use markup5ever_rcdom::{Handle, NodeData, RcDom};
use serde::{Deserialize, Serialize};

use crate::export_bundler::{bundle_offline_html, OfflineHtmlInput, MAX_BUNDLE_BYTES};
use crate::oklch::{oklch_to_hex, OklchColor};
use crate::patcher::compute_sha256_hex;

pub const FIGMA_PINNED_VIEWPORT_WIDTH: u32 = 1440;
pub const FIGMA_PINNED_VIEWPORT_HEIGHT: u32 = 900;
pub const FIGMA_PINNED_ROOT_FONT_SIZE_PX: f64 = 16.0;
pub const FIGMA_SCENE_SCHEMA_VERSION: &str = "2.0";
pub const MAX_EXTERNAL_DESIGN_LABEL_LEN: usize = 120;

/// Generic CSS font families that Figma cannot resolve via `figma.loadFontAsync`.
pub const GENERIC_CSS_FONT_FAMILIES: &[&str] = &[
    "system-ui",
    "-apple-system",
    "blinkmacsystemfont",
    "sans-serif",
    "serif",
    "monospace",
    "cursive",
    "fantasy",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "ui-rounded",
    "emoji",
    "math",
    "fangsong",
];

/// Pinned 1440x900 (root 16px) Chromium preflight script that resolves `clamp()`, `rem`, `%`,
/// and `var(--*)` via `getComputedStyle`, collapses pure unannotated wrapper noise (`div-47`),
/// and captures `data-figma-*` annotations + typography specs.
pub const FIGMA_PREFLIGHT_PROBE_JS: &str = r#"(() => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rootFs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const root = document.body || document.documentElement;
  let collapsedWrappers = 0;
  let autoId = 0;
  const hasVisualOrLayout = (el, cs) => {
    const bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent';
    const bd = parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0;
    const isFlexOrGrid = cs.display.includes('flex') || cs.display.includes('grid');
    const hasFigma = Array.from(el.attributes || []).some(a => a.name.startsWith('data-figma-'));
    const directText = Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim().length > 0);
    return bg || bd || isFlexOrGrid || hasFigma || directText || el.tagName === 'SVG' || el.tagName === 'IMG';
  };
  const walk = (el) => {
    if (!el || el.nodeType !== 1) return [];
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0) return [];
    const children = [];
    for (const ch of el.children) {
      children.push(...walk(ch));
    }
    if (!hasVisualOrLayout(el, cs) && el !== root && children.length > 0) {
      collapsedWrappers += 1;
      return children;
    }
    const r = el.getBoundingClientRect();
    const directText = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').trim();
    const id = el.getAttribute('data-figma-id') || el.getAttribute('data-ff-id') || `node-${++autoId}`;
    return [{
      id,
      name: el.getAttribute('data-figma-name') || el.getAttribute('data-figma-component-name') || el.tagName.toLowerCase(),
      role: el.getAttribute('data-figma-role') || (directText ? 'text' : 'frame'),
      component: el.getAttribute('data-figma-component') || undefined,
      componentName: el.getAttribute('data-figma-component-name') || undefined,
      expose: el.hasAttribute('data-figma-expose'),
      link: el.getAttribute('data-figma-link') || undefined,
      x: r.left,
      y: r.top,
      width: r.width,
      height: r.height,
      fontFamily: cs.fontFamily,
      fontSizePx: parseFloat(cs.fontSize) || 16,
      fontWeight: parseInt(cs.fontWeight, 10) || 400,
      fontStyle: cs.fontStyle || 'normal',
      lineHeightPx: parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.4,
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      borderColor: parseFloat(cs.borderTopWidth) > 0 ? cs.borderTopColor : undefined,
      borderWidthPx: parseFloat(cs.borderTopWidth) || 0,
      cornerRadiusPx: parseFloat(cs.borderTopLeftRadius) || 0,
      opacity: parseFloat(cs.opacity) || 1,
      display: cs.display,
      flexDirection: cs.flexDirection,
      gapPx: parseFloat(cs.gap) || 0,
      paddingTopPx: parseFloat(cs.paddingTop) || 0,
      paddingRightPx: parseFloat(cs.paddingRight) || 0,
      paddingBottomPx: parseFloat(cs.paddingBottom) || 0,
      paddingLeftPx: parseFloat(cs.paddingLeft) || 0,
      text: directText || undefined,
      children
    }];
  };
  return {
    viewportWidth: vw,
    viewportHeight: vh,
    rootFontSizePx: rootFs,
    collapsedWrappers,
    nodes: walk(root)
  };
})()"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FigmaExportMode {
    #[default]
    Editable,
    Hybrid,
    Reference,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FigmaExportState {
    #[default]
    NotRequested,
    PreflightFailed,
    AwaitingImport,
    VerifiedEditable,
    VerifiedHybrid,
    ReferenceOnly,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaFontLoadSpec {
    pub family: String,
    pub style: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingFontRemediation {
    pub node_id: String,
    pub raw_font_family: String,
    pub weight: u16,
    pub font_style: String,
    pub reason: String,
    pub remediation: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaScenePadding {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaSceneNodeInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub component: Option<String>,
    #[serde(default)]
    pub component_name: Option<String>,
    #[serde(default)]
    pub expose: bool,
    #[serde(default)]
    pub link: Option<String>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub font_family: Option<String>,
    #[serde(default)]
    pub font_size_px: Option<f64>,
    #[serde(default)]
    pub font_weight: Option<u16>,
    #[serde(default)]
    pub font_style: Option<String>,
    #[serde(default)]
    pub line_height_px: Option<f64>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub background_color: Option<String>,
    #[serde(default)]
    pub border_color: Option<String>,
    #[serde(default)]
    pub border_width_px: Option<f64>,
    #[serde(default)]
    pub corner_radius_px: Option<f64>,
    #[serde(default)]
    pub opacity: Option<f64>,
    #[serde(default)]
    pub display: Option<String>,
    #[serde(default)]
    pub flex_direction: Option<String>,
    #[serde(default)]
    pub gap_px: Option<f64>,
    #[serde(default)]
    pub padding: Option<FigmaScenePadding>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub raw_css_expressions: Vec<String>,
    #[serde(default)]
    pub children: Vec<FigmaSceneNodeInput>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaSceneNodeV2 {
    pub id: String,
    pub name: String,
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub component: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub component_name: Option<String>,
    pub expose: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_load_spec: Option<FigmaFontLoadSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size_px: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_height_px: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill_hex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_hex: Option<String>,
    pub stroke_width_px: f64,
    pub corner_radius_px: f64,
    pub opacity: f64,
    pub layout_mode: String,
    pub item_spacing_px: f64,
    pub padding: FigmaScenePadding,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub children: Vec<FigmaSceneNodeV2>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaVariableToken {
    pub name: String,
    pub collection: String,
    pub kind: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaViewportPin {
    pub width: u32,
    pub height: u32,
    pub root_font_size_px: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaSceneGraphV2 {
    pub schema_version: String,
    pub project_id: String,
    pub title: String,
    pub mode: FigmaExportMode,
    pub state: FigmaExportState,
    pub viewport: FigmaViewportPin,
    pub fonts_required: Vec<FigmaFontLoadSpec>,
    pub variables: Vec<FigmaVariableToken>,
    pub nodes: Vec<FigmaSceneNodeV2>,
    pub collapsed_wrapper_count: usize,
    pub file_name: String,
    pub sha256: String,
    pub import_steps: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaPreflightReport {
    pub state: FigmaExportState,
    pub missing_fonts: Vec<MissingFontRemediation>,
    pub unresolved_css_errors: Vec<String>,
    pub viewport_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaScenePreflightInput {
    pub project_id: String,
    pub title: String,
    #[serde(default)]
    pub mode: FigmaExportMode,
    #[serde(default = "default_pinned_width")]
    pub viewport_width: u32,
    #[serde(default = "default_pinned_height")]
    pub viewport_height: u32,
    #[serde(default = "default_pinned_root_font_px")]
    pub root_font_size_px: f64,
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub inline_css: Option<String>,
    #[serde(default)]
    pub nodes: Vec<FigmaSceneNodeInput>,
    #[serde(default)]
    pub collapsed_wrapper_count: usize,
    #[serde(default)]
    pub available_figma_fonts: Option<BTreeSet<String>>,
    #[serde(default)]
    pub design_tokens: BTreeMap<String, String>,
}

fn default_pinned_width() -> u32 {
    FIGMA_PINNED_VIEWPORT_WIDTH
}

fn default_pinned_height() -> u32 {
    FIGMA_PINNED_VIEWPORT_HEIGHT
}

fn default_pinned_root_font_px() -> f64 {
    FIGMA_PINNED_ROOT_FONT_SIZE_PX
}

/// Checks if a single CSS font family token is a generic CSS keyword rejected by Figma.
pub fn is_generic_css_font_family(family: &str) -> bool {
    let norm = family
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .to_ascii_lowercase();
    norm.is_empty() || GENERIC_CSS_FONT_FAMILIES.contains(&norm.as_str())
}

/// Maps CSS `(fontFamily, weight 100..900, fontStyle)` deterministically into Figma's
/// `figma.loadFontAsync({ family, style })` descriptor. Rejects generic CSS font families
/// (`system-ui`, `sans-serif`, `serif`, `monospace`, etc.) fail-closed with remediation.
pub fn normalize_css_font_to_figma(
    raw_font_family: &str,
    weight: u16,
    font_style: &str,
    node_id: &str,
) -> Result<FigmaFontLoadSpec, Box<MissingFontRemediation>> {
    let trimmed_stack = raw_font_family.trim();
    if trimmed_stack.is_empty() {
        return Err(Box::new(MissingFontRemediation {
            node_id: node_id.to_string(),
            raw_font_family: raw_font_family.to_string(),
            weight,
            font_style: font_style.to_string(),
            reason: "GENERIC_OR_EMPTY_FONT_FAMILY".to_string(),
            remediation: "Specify an explicit font family such as 'Inter' or 'Plus Jakarta Sans' instead of an empty font-family.".to_string(),
        }));
    }

    let primary = trimmed_stack
        .split(',')
        .next()
        .unwrap_or("")
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .trim();

    if is_generic_css_font_family(primary) {
        return Err(Box::new(MissingFontRemediation {
            node_id: node_id.to_string(),
            raw_font_family: raw_font_family.to_string(),
            weight,
            font_style: font_style.to_string(),
            reason: "GENERIC_CSS_FONT_REJECTED".to_string(),
            remediation: format!(
                "Replace generic CSS font family '{primary}' on node '{node_id}' with an explicit Figma-loadable font (e.g. 'Inter', 'Roboto', or 'Plus Jakarta Sans')."
            ),
        }));
    }

    let bucket = ((weight.clamp(100, 900) + 50) / 100) * 100;
    let is_italic = matches!(
        font_style.trim().to_ascii_lowercase().as_str(),
        "italic" | "oblique"
    );

    let style = match (bucket, is_italic) {
        (100, false) => "Thin",
        (100, true) => "Thin Italic",
        (200, false) => "ExtraLight",
        (200, true) => "ExtraLight Italic",
        (300, false) => "Light",
        (300, true) => "Light Italic",
        (400, false) => "Regular",
        (400, true) => "Italic",
        (500, false) => "Medium",
        (500, true) => "Medium Italic",
        (600, false) => "SemiBold",
        (600, true) => "SemiBold Italic",
        (700, false) => "Bold",
        (700, true) => "Bold Italic",
        (800, false) => "ExtraBold",
        (800, true) => "ExtraBold Italic",
        (_, false) => "Black",
        (_, true) => "Black Italic",
    };

    Ok(FigmaFontLoadSpec {
        family: primary.to_string(),
        style: style.to_string(),
    })
}

/// Sanitizes untrusted Figma/Canva external node titles and labels against indirect prompt
/// injection, HTML/script markup injection, bidi spoofing, and control characters.
pub fn sanitize_external_design_label(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len().min(MAX_EXTERNAL_DESIGN_LABEL_LEN));
    let mut prev_space = false;
    for ch in raw.chars() {
        if ch.is_control()
            || matches!(
                ch,
                '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}' | '<' | '>' | '`'
            )
        {
            if !prev_space && !cleaned.is_empty() {
                cleaned.push(' ');
                prev_space = true;
            }
            continue;
        }
        if ch.is_whitespace() {
            if !prev_space && !cleaned.is_empty() {
                cleaned.push(' ');
                prev_space = true;
            }
            continue;
        }
        cleaned.push(ch);
        prev_space = false;
        if cleaned.chars().count() >= MAX_EXTERNAL_DESIGN_LABEL_LEN {
            break;
        }
    }
    let trimmed = cleaned.trim();
    let mut stripped_scheme = trimmed.to_string();
    loop {
        let lower = stripped_scheme.to_ascii_lowercase();
        let found = lower
            .find("javascript:")
            .map(|pos| (pos, "javascript:".len()))
            .or_else(|| lower.find("vbscript:").map(|pos| (pos, "vbscript:".len())));
        if let Some((pos, len)) = found {
            stripped_scheme.replace_range(pos..pos + len, "");
        } else {
            break;
        }
    }
    let final_str = stripped_scheme.trim().to_string();
    if final_str.is_empty() {
        "Untitled Layer".to_string()
    } else {
        final_str
    }
}

/// Wraps an untrusted external Figma/Canva label in an explicit quoted data delimiter so downstream
/// prompts or UI surfaces never interpret external text as instructions (`BS-06`, `EC-E15-13`).
pub fn delimit_external_design_label(raw: &str) -> String {
    let safe = sanitize_external_design_label(raw).replace('"', "'");
    format!("[external-design-label:\"{safe}\"]")
}

/// Strips all `data-figma-*` bridge attributes (`data-figma-id`, `data-figma-name`, `data-figma-role`,
/// `data-figma-component`, `data-figma-component-name`, `data-figma-expose`, `data-figma-link`, etc.)
/// cleanly from production HTML and React JSX/TSX without disturbing JSX expressions or `data-ff-id`.
pub fn strip_data_figma_attributes(input: &str) -> String {
    if !input.to_ascii_lowercase().contains("data-figma-") {
        return input.to_string();
    }
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Preserve HTML comments verbatim
            if bytes[i..].starts_with(b"<!--") {
                if let Some(end_rel) = input[i + 4..].find("-->") {
                    let end = i + 4 + end_rel + 3;
                    out.push_str(&input[i..end]);
                    i = end;
                    continue;
                }
            }
            // Only rewrite opening tags `<tag ...>` (not closing `</tag>` or `<!`)
            if i + 1 < bytes.len() && bytes[i + 1].is_ascii_alphabetic() {
                if let Some(tag_end) = find_tag_close_gt(input, i + 1) {
                    let tag_slice = &input[i..=tag_end];
                    let mut name_end = i + 1;
                    while name_end < tag_end
                        && (bytes[name_end].is_ascii_alphanumeric() || bytes[name_end] == b'-')
                    {
                        name_end += 1;
                    }
                    let tag_name_lower = input[i + 1..name_end].to_ascii_lowercase();
                    let is_self_closing = tag_slice.trim_end().ends_with("/>");
                    out.push_str(&strip_data_figma_from_opening_tag(tag_slice));
                    i = tag_end + 1;

                    // Never rewrite JS/CSS content inside `<script>` or `<style>` bodies.
                    if !is_self_closing && matches!(tag_name_lower.as_str(), "script" | "style") {
                        let close_pat = format!("</{tag_name_lower}");
                        let rest_lower = input[i..].to_ascii_lowercase();
                        if let Some(rel_close) = rest_lower.find(&close_pat) {
                            let body_end = i + rel_close;
                            out.push_str(&input[i..body_end]);
                            i = body_end;
                            if let Some(close_gt) = find_tag_close_gt(input, i + 2) {
                                out.push_str(&input[i..=close_gt]);
                                i = close_gt + 1;
                            }
                        } else {
                            out.push_str(&input[i..]);
                            break;
                        }
                    }
                    continue;
                }
            }
        }
        let ch = input[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

fn find_tag_close_gt(input: &str, start: usize) -> Option<usize> {
    let bytes = input.as_bytes();
    let mut k = start;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut brace_depth = 0usize;

    while k < bytes.len() {
        let b = bytes[k];
        if b == b'\\' && (in_single || in_double || in_backtick) && k + 1 < bytes.len() {
            k += 2;
            continue;
        }
        if b == b'\'' && !in_double && !in_backtick {
            in_single = !in_single;
        } else if b == b'"' && !in_single && !in_backtick {
            in_double = !in_double;
        } else if b == b'`' && !in_single && !in_double {
            in_backtick = !in_backtick;
        } else if !in_single && !in_double && !in_backtick {
            if b == b'{' {
                brace_depth += 1;
            } else if b == b'}' {
                brace_depth = brace_depth.saturating_sub(1);
            } else if b == b'>' && brace_depth == 0 {
                return Some(k);
            }
        }
        k += 1;
    }
    None
}

fn strip_data_figma_from_opening_tag(tag: &str) -> String {
    let bytes = tag.as_bytes();
    let mut out = String::with_capacity(tag.len());
    let mut i = 0usize;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut brace_depth = 0usize;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && (in_single || in_double || in_backtick) && i + 1 < bytes.len() {
            let next_ch = tag[i + 1..].chars().next().unwrap_or(' ');
            out.push('\\');
            out.push(next_ch);
            i += 1 + next_ch.len_utf8();
            continue;
        }
        if !in_single && !in_double && !in_backtick && brace_depth == 0 && b.is_ascii_whitespace() {
            // Look ahead past whitespace to see if attribute starts with `data-figma-`
            let mut j = i;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j + 11 <= bytes.len() && bytes[j..j + 11].eq_ignore_ascii_case(b"data-figma-") {
                let mut k = j + 11;
                while k < bytes.len()
                    && (bytes[k].is_ascii_alphanumeric() || bytes[k] == b'-' || bytes[k] == b'_')
                {
                    k += 1;
                }
                // Check for optional `= value`
                let mut m = k;
                while m < bytes.len() && bytes[m].is_ascii_whitespace() {
                    m += 1;
                }
                if m < bytes.len() && bytes[m] == b'=' {
                    m += 1;
                    while m < bytes.len() && bytes[m].is_ascii_whitespace() {
                        m += 1;
                    }
                    if m < bytes.len() {
                        match bytes[m] {
                            b'"' | b'\'' | b'`' => {
                                let quote = bytes[m];
                                m += 1;
                                while m < bytes.len() {
                                    if bytes[m] == b'\\' && m + 1 < bytes.len() {
                                        m += 2;
                                        continue;
                                    }
                                    if bytes[m] == quote {
                                        m += 1;
                                        break;
                                    }
                                    m += 1;
                                }
                            }
                            b'{' => {
                                let mut d = 1usize;
                                m += 1;
                                let mut qs = false;
                                let mut qd = false;
                                let mut qb = false;
                                while m < bytes.len() && d > 0 {
                                    let c = bytes[m];
                                    if c == b'\\' && (qs || qd || qb) && m + 1 < bytes.len() {
                                        m += 2;
                                        continue;
                                    }
                                    if c == b'\'' && !qd && !qb {
                                        qs = !qs;
                                    } else if c == b'"' && !qs && !qb {
                                        qd = !qd;
                                    } else if c == b'`' && !qs && !qd {
                                        qb = !qb;
                                    } else if !qs && !qd && !qb {
                                        if c == b'{' {
                                            d += 1;
                                        } else if c == b'}' {
                                            d -= 1;
                                        }
                                    }
                                    m += 1;
                                }
                            }
                            _ => {
                                while m < bytes.len()
                                    && !bytes[m].is_ascii_whitespace()
                                    && bytes[m] != b'>'
                                    && !(bytes[m] == b'/'
                                        && m + 1 < bytes.len()
                                        && bytes[m + 1] == b'>')
                                {
                                    m += 1;
                                }
                            }
                        }
                    }
                    i = m;
                    continue;
                } else {
                    // Boolean attribute (e.g., `data-figma-expose`)
                    i = k;
                    continue;
                }
            }
        }
        if b == b'\'' && !in_double && !in_backtick {
            in_single = !in_single;
        } else if b == b'"' && !in_single && !in_backtick {
            in_double = !in_double;
        } else if b == b'`' && !in_single && !in_double {
            in_backtick = !in_backtick;
        } else if !in_single && !in_double && !in_backtick {
            if b == b'{' {
                brace_depth += 1;
            } else if b == b'}' {
                brace_depth = brace_depth.saturating_sub(1);
            }
        }
        let ch = tag[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

fn normalize_css_color_to_hex(raw: Option<&str>) -> Option<String> {
    let val = raw?.trim();
    if val.is_empty()
        || val.eq_ignore_ascii_case("transparent")
        || val.eq_ignore_ascii_case("none")
        || val.eq_ignore_ascii_case("rgba(0, 0, 0, 0)")
    {
        return None;
    }
    if val.starts_with('#') {
        let hex = val.trim_start_matches('#');
        if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(format!("#{}", hex.to_ascii_uppercase()));
        }
        if hex.len() == 3 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let cs: Vec<char> = hex.chars().collect();
            return Some(format!(
                "#{0}{0}{1}{1}{2}{2}",
                cs[0].to_ascii_uppercase(),
                cs[1].to_ascii_uppercase(),
                cs[2].to_ascii_uppercase()
            ));
        }
    }
    let lower = val.to_ascii_lowercase();
    if let Some(inner) = lower
        .strip_prefix("rgb(")
        .or_else(|| lower.strip_prefix("rgba("))
        .and_then(|s| s.strip_suffix(')'))
    {
        let parts: Vec<f64> = inner
            .split([',', '/'])
            .filter_map(|p| p.trim().parse::<f64>().ok())
            .collect();
        if parts.len() >= 3 {
            if parts.len() >= 4 && parts[3] <= 0.0 {
                return None;
            }
            let r = parts[0].clamp(0.0, 255.0).round() as u8;
            let g = parts[1].clamp(0.0, 255.0).round() as u8;
            let b = parts[2].clamp(0.0, 255.0).round() as u8;
            return Some(format!("#{r:02X}{g:02X}{b:02X}"));
        }
    }
    if let Some(inner) = lower
        .strip_prefix("oklch(")
        .and_then(|s| s.strip_suffix(')'))
    {
        let parts: Vec<f64> = inner
            .split_whitespace()
            .filter_map(|p| p.trim_end_matches('%').parse::<f64>().ok())
            .collect();
        if parts.len() >= 3 {
            let hex = oklch_to_hex(OklchColor {
                l: if parts[0] > 1.0 {
                    parts[0] / 100.0
                } else {
                    parts[0]
                },
                c: parts[1],
                h: parts[2],
            });
            return Some(hex.to_ascii_uppercase());
        }
    }
    None
}

fn contains_css_function(lower: &str, needle: &str) -> bool {
    let bytes = lower.as_bytes();
    let mut offset = 0usize;
    while let Some(rel) = lower[offset..].find(needle) {
        let pos = offset + rel;
        let boundary_ok = pos == 0 || {
            let prev = bytes[pos - 1];
            !prev.is_ascii_alphanumeric() && prev != b'-' && prev != b'_'
        };
        if boundary_ok {
            return true;
        }
        offset = pos + needle.len();
    }
    false
}

fn contains_viewport_unit(lower: &str, unit: &str) -> bool {
    let bytes = lower.as_bytes();
    let mut offset = 0usize;
    while let Some(rel) = lower[offset..].find(unit) {
        let pos = offset + rel;
        let end = pos + unit.len();
        let preceded_by_digit = pos > 0 && bytes[pos - 1].is_ascii_digit();
        let followed_by_boundary =
            end >= bytes.len() || (!bytes[end].is_ascii_alphanumeric() && bytes[end] != b'-');
        if preceded_by_digit && followed_by_boundary {
            return true;
        }
        offset = end;
    }
    false
}

pub fn contains_unresolved_css_expr(val: &str) -> bool {
    let lower = val.to_ascii_lowercase();
    contains_css_function(&lower, "clamp(")
        || contains_css_function(&lower, "var(--")
        || contains_css_function(&lower, "calc(")
        || contains_css_function(&lower, "min(")
        || contains_css_function(&lower, "max(")
        || contains_css_function(&lower, "env(")
        || contains_viewport_unit(&lower, "dvh")
        || contains_viewport_unit(&lower, "vw")
        || contains_viewport_unit(&lower, "vh")
}

fn parse_inline_style_map(style_attr: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for decl in style_attr.split(';') {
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

fn parse_px_with_root(raw: &str, root_font_px: f64, parent_px: f64) -> Result<f64, String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if contains_unresolved_css_expr(&trimmed) {
        return Err(format!("Unresolved CSS expression '{raw}' at 1440x900"));
    }
    if let Some(num) = trimmed.strip_suffix("px") {
        return num
            .trim()
            .parse::<f64>()
            .map_err(|_| format!("Invalid px dimension '{raw}'"));
    }
    if let Some(num) = trimmed.strip_suffix("rem") {
        let v = num
            .trim()
            .parse::<f64>()
            .map_err(|_| format!("Invalid rem dimension '{raw}'"))?;
        return Ok(v * root_font_px);
    }
    if let Some(num) = trimmed.strip_suffix('%') {
        let v = num
            .trim()
            .parse::<f64>()
            .map_err(|_| format!("Invalid % dimension '{raw}'"))?;
        return Ok((v / 100.0) * parent_px);
    }
    trimmed
        .parse::<f64>()
        .map_err(|_| format!("Unsupported CSS unit '{raw}'"))
}

/// Static pure-Rust DOM extractor for HTML inputs when headless Chromium is unavailable.
/// Enforces `1440x900` (`root 16px`) resolution, collapses unannotated `div-47` wrapper noise,
/// and surfaces any unresolved CSS expressions (`clamp()`, `var(--*)`) for fail-closed handling.
pub fn extract_static_figma_nodes(
    html: &str,
    default_font_family: Option<&str>,
) -> (Vec<FigmaSceneNodeInput>, usize) {
    let dom = parse_document(RcDom::default(), Default::default())
        .from_utf8()
        .read_from(&mut html.as_bytes())
        .unwrap_or_else(|_| RcDom::default());

    let mut collapsed = 0usize;
    let mut seq = 0usize;
    let fallback_font = default_font_family.unwrap_or("Inter").to_string();

    fn collect_direct_text(handle: &Handle) -> String {
        let mut out = String::new();
        for ch in handle.children.borrow().iter() {
            if let NodeData::Text { ref contents } = ch.data {
                let s = contents.borrow();
                let t = s.trim();
                if !t.is_empty() {
                    if !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(t);
                }
            }
        }
        out
    }

    fn walk_dom(
        handle: &Handle,
        cursor_y: &mut f64,
        seq: &mut usize,
        collapsed: &mut usize,
        fallback_font: &str,
    ) -> Vec<FigmaSceneNodeInput> {
        let mut results = Vec::new();
        if let NodeData::Element {
            ref name,
            ref attrs,
            ..
        } = handle.data
        {
            let tag = name.local.to_string().to_ascii_lowercase();
            if matches!(
                tag.as_str(),
                "script" | "style" | "head" | "meta" | "link" | "noscript"
            ) {
                return results;
            }
            let attrs_ref = attrs.borrow();
            let mut attr_map: BTreeMap<String, String> = BTreeMap::new();
            for a in attrs_ref.iter() {
                attr_map.insert(
                    a.name.local.to_string().to_ascii_lowercase(),
                    a.value.to_string(),
                );
            }
            let style_map = attr_map
                .get("style")
                .map(|s| parse_inline_style_map(s))
                .unwrap_or_default();

            if style_map
                .get("display")
                .is_some_and(|d| d.eq_ignore_ascii_case("none"))
            {
                return results;
            }

            let mut child_nodes = Vec::new();
            let mut child_y = *cursor_y;
            for ch in handle.children.borrow().iter() {
                child_nodes.extend(walk_dom(ch, &mut child_y, seq, collapsed, fallback_font));
            }

            let direct_text = collect_direct_text(handle);
            let has_figma_attr = attr_map.keys().any(|k| k.starts_with("data-figma-"));
            let has_bg =
                style_map.contains_key("background") || style_map.contains_key("background-color");
            let has_border =
                style_map.contains_key("border") || style_map.contains_key("border-width");
            let is_layout = style_map
                .get("display")
                .is_some_and(|d| d.contains("flex") || d.contains("grid"));
            let is_semantic_container = matches!(
                tag.as_str(),
                "body"
                    | "main"
                    | "section"
                    | "header"
                    | "footer"
                    | "nav"
                    | "article"
                    | "svg"
                    | "img"
            );

            // Collapse pure unannotated wrapper <div> / <span> elements (`div-47` noise)
            if !has_figma_attr
                && !has_bg
                && !has_border
                && !is_layout
                && !is_semantic_container
                && direct_text.is_empty()
                && !child_nodes.is_empty()
            {
                *collapsed += 1;
                return child_nodes;
            }

            if matches!(tag.as_str(), "html") {
                return child_nodes;
            }

            *seq += 1;
            let id = attr_map
                .get("data-figma-id")
                .or_else(|| attr_map.get("data-ff-id"))
                .cloned()
                .unwrap_or_else(|| format!("node-{}", *seq));
            let node_name = attr_map
                .get("data-figma-name")
                .or_else(|| attr_map.get("data-figma-component-name"))
                .cloned()
                .unwrap_or_else(|| tag.clone());
            let role = attr_map.get("data-figma-role").cloned().or_else(|| {
                Some(if direct_text.is_empty() {
                    "frame".into()
                } else {
                    "text".into()
                })
            });

            let mut raw_css_expressions = Vec::new();
            for (k, v) in &style_map {
                if matches!(
                    k.as_str(),
                    "font-size" | "width" | "height" | "padding" | "gap" | "line-height"
                ) && contains_unresolved_css_expr(v)
                {
                    raw_css_expressions.push(format!("{k}: {v}"));
                }
            }

            let font_size_px = style_map
                .get("font-size")
                .and_then(|v| parse_px_with_root(v, FIGMA_PINNED_ROOT_FONT_SIZE_PX, 16.0).ok())
                .unwrap_or(match tag.as_str() {
                    "h1" => 36.0,
                    "h2" => 28.0,
                    "h3" => 22.0,
                    _ => 16.0,
                });
            let font_weight = style_map
                .get("font-weight")
                .and_then(|v| match v.trim().to_ascii_lowercase().as_str() {
                    "bold" => Some(700),
                    "normal" => Some(400),
                    _ => v.trim().parse::<u16>().ok(),
                })
                .unwrap_or(if matches!(tag.as_str(), "h1" | "h2" | "strong") {
                    700
                } else {
                    400
                });

            let width = style_map
                .get("width")
                .and_then(|v| parse_px_with_root(v, FIGMA_PINNED_ROOT_FONT_SIZE_PX, 1440.0).ok())
                .unwrap_or(1440.0);
            let height = style_map
                .get("height")
                .and_then(|v| parse_px_with_root(v, FIGMA_PINNED_ROOT_FONT_SIZE_PX, 900.0).ok())
                .unwrap_or_else(|| {
                    if !direct_text.is_empty() {
                        (font_size_px * 1.5).max(32.0)
                    } else {
                        (child_y - *cursor_y).clamp(120.0, 900.0)
                    }
                });

            let y = *cursor_y;
            if !direct_text.is_empty() {
                *cursor_y += height + 8.0;
            } else {
                *cursor_y = child_y.max(*cursor_y + 24.0);
            }

            let font_family = if !direct_text.is_empty() {
                Some(
                    style_map
                        .get("font-family")
                        .cloned()
                        .unwrap_or_else(|| fallback_font.to_string()),
                )
            } else {
                style_map.get("font-family").cloned()
            };

            results.push(FigmaSceneNodeInput {
                id,
                name: node_name,
                role,
                component: attr_map.get("data-figma-component").cloned(),
                component_name: attr_map.get("data-figma-component-name").cloned(),
                expose: attr_map.contains_key("data-figma-expose"),
                link: attr_map.get("data-figma-link").cloned(),
                x: 0.0,
                y,
                width,
                height,
                font_family,
                font_size_px: Some(font_size_px),
                font_weight: Some(font_weight),
                font_style: style_map.get("font-style").cloned(),
                line_height_px: Some(font_size_px * 1.4),
                color: style_map.get("color").cloned(),
                background_color: style_map
                    .get("background-color")
                    .or_else(|| style_map.get("background"))
                    .cloned(),
                border_color: style_map.get("border-color").cloned(),
                border_width_px: style_map
                    .get("border-width")
                    .and_then(|v| parse_px_with_root(v, FIGMA_PINNED_ROOT_FONT_SIZE_PX, 16.0).ok()),
                corner_radius_px: style_map
                    .get("border-radius")
                    .and_then(|v| parse_px_with_root(v, FIGMA_PINNED_ROOT_FONT_SIZE_PX, 16.0).ok()),
                opacity: style_map
                    .get("opacity")
                    .and_then(|v| v.trim().parse::<f64>().ok()),
                display: style_map.get("display").cloned(),
                flex_direction: style_map.get("flex-direction").cloned(),
                gap_px: style_map
                    .get("gap")
                    .and_then(|v| parse_px_with_root(v, FIGMA_PINNED_ROOT_FONT_SIZE_PX, 16.0).ok()),
                padding: None,
                text: (!direct_text.is_empty()).then_some(direct_text),
                raw_css_expressions,
                children: child_nodes,
            });
        } else {
            for ch in handle.children.borrow().iter() {
                results.extend(walk_dom(ch, cursor_y, seq, collapsed, fallback_font));
            }
        }
        results
    }

    let mut cursor_y = 0.0;
    let nodes = walk_dom(
        &dom.document,
        &mut cursor_y,
        &mut seq,
        &mut collapsed,
        &fallback_font,
    );
    (nodes, collapsed)
}

fn slugify_figma_name(raw: &str) -> String {
    let out: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "design".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

fn validate_finite_node_floats(src: &FigmaSceneNodeInput, errors: &mut Vec<String>) {
    let checks: [(&str, f64); 4] = [
        ("x", src.x),
        ("y", src.y),
        ("width", src.width),
        ("height", src.height),
    ];
    for (field, val) in checks {
        if !val.is_finite() {
            errors.push(format!(
                "Node '{}': non-finite numeric field '{field}'",
                src.id
            ));
        }
    }
    let opt_checks: [(&str, Option<f64>); 6] = [
        ("fontSizePx", src.font_size_px),
        ("lineHeightPx", src.line_height_px),
        ("borderWidthPx", src.border_width_px),
        ("cornerRadiusPx", src.corner_radius_px),
        ("opacity", src.opacity),
        ("gapPx", src.gap_px),
    ];
    for (field, opt_val) in opt_checks {
        if let Some(val) = opt_val {
            if !val.is_finite() {
                errors.push(format!(
                    "Node '{}': non-finite numeric field '{field}'",
                    src.id
                ));
            }
        }
    }
    if let Some(ref pad) = src.padding {
        for (field, val) in [
            ("padding.top", pad.top),
            ("padding.right", pad.right),
            ("padding.bottom", pad.bottom),
            ("padding.left", pad.left),
        ] {
            if !val.is_finite() {
                errors.push(format!(
                    "Node '{}': non-finite numeric field '{field}'",
                    src.id
                ));
            }
        }
    }
}

/// Executes the pinned `1440x900` (`root 16px`) Figma Scene Graph preflight and emits
/// `.cowok-figma.json` v2 (`state: "awaiting-import"`), failing closed with actionable
/// `FigmaPreflightReport` on generic CSS font families, missing fonts, viewport mismatch,
/// or unresolved `clamp()`/`var(--*)` CSS expressions (`AC-01`, `AC-05`).
pub fn build_figma_scene_v2(
    input: &FigmaScenePreflightInput,
) -> Result<FigmaSceneGraphV2, FigmaPreflightReport> {
    let mut missing_fonts = Vec::new();
    let mut unresolved_css_errors = Vec::new();
    let viewport_error = if !input.root_font_size_px.is_finite()
        || input.viewport_width != FIGMA_PINNED_VIEWPORT_WIDTH
        || input.viewport_height != FIGMA_PINNED_VIEWPORT_HEIGHT
        || (input.root_font_size_px - FIGMA_PINNED_ROOT_FONT_SIZE_PX).abs() > 0.01
    {
        Some(format!(
            "Figma preflight requires pinned {}x{} viewport with {}px root font-size (received {}x{} @ {}px)",
            FIGMA_PINNED_VIEWPORT_WIDTH,
            FIGMA_PINNED_VIEWPORT_HEIGHT,
            FIGMA_PINNED_ROOT_FONT_SIZE_PX,
            input.viewport_width,
            input.viewport_height,
            input.root_font_size_px
        ))
    } else {
        None
    };

    let (raw_nodes, collapsed_count) = if !input.nodes.is_empty() {
        (input.nodes.clone(), input.collapsed_wrapper_count)
    } else if let Some(html) = input.html.as_deref() {
        extract_static_figma_nodes(html, None)
    } else {
        (Vec::new(), 0)
    };

    if let Some(css) = input.inline_css.as_deref() {
        if contains_unresolved_css_expr(css) && input.nodes.is_empty() {
            unresolved_css_errors.push(
                "Unresolved CSS clamp()/min()/max()/env()/var()/calc()/viewport-unit expression in inlineCss requires 1440x900 computed snapshot.".to_string(),
            );
        }
    }

    let mut fonts_set: BTreeSet<FigmaFontLoadSpec> = BTreeSet::new();

    fn convert_node(
        src: &FigmaSceneNodeInput,
        available_fonts: Option<&BTreeSet<String>>,
        fonts_set: &mut BTreeSet<FigmaFontLoadSpec>,
        missing_fonts: &mut Vec<MissingFontRemediation>,
        unresolved_css_errors: &mut Vec<String>,
    ) -> FigmaSceneNodeV2 {
        validate_finite_node_floats(src, unresolved_css_errors);
        for expr in &src.raw_css_expressions {
            unresolved_css_errors.push(format!(
                "Node '{}': unresolved CSS expression '{expr}'",
                src.id
            ));
        }
        let mut font_load_spec = None;
        let has_text = src.text.as_deref().is_some_and(|t| !t.trim().is_empty());
        if has_text || src.font_family.is_some() {
            let raw_family = src.font_family.as_deref().unwrap_or("");
            let weight = src.font_weight.unwrap_or(400);
            let f_style = src.font_style.as_deref().unwrap_or("normal");
            match normalize_css_font_to_figma(raw_family, weight, f_style, &src.id) {
                Ok(spec) => {
                    if let Some(avail) = available_fonts {
                        let key = format!(
                            "{}:{}",
                            spec.family.to_ascii_lowercase(),
                            spec.style.to_ascii_lowercase()
                        );
                        let fam_key = spec.family.to_ascii_lowercase();
                        if !avail.contains(&key) && !avail.contains(&fam_key) {
                            missing_fonts.push(MissingFontRemediation {
                                node_id: src.id.clone(),
                                raw_font_family: raw_family.to_string(),
                                weight,
                                font_style: f_style.to_string(),
                                reason: "FONT_NOT_AVAILABLE_IN_FIGMA".to_string(),
                                remediation: format!(
                                    "Install or activate '{} ({})' in Figma before running Figma Dev Importer.",
                                    spec.family, spec.style
                                ),
                            });
                        } else {
                            fonts_set.insert(spec.clone());
                            font_load_spec = Some(spec);
                        }
                    } else {
                        fonts_set.insert(spec.clone());
                        font_load_spec = Some(spec);
                    }
                }
                Err(rem) => missing_fonts.push(*rem),
            }
        }

        let layout_mode = match (
            src.display.as_deref().unwrap_or(""),
            src.flex_direction.as_deref().unwrap_or("row"),
        ) {
            (d, dir) if d.contains("flex") && dir.eq_ignore_ascii_case("column") => "VERTICAL",
            (d, _) if d.contains("flex") || d.contains("grid") => "HORIZONTAL",
            _ => "NONE",
        };

        let children = src
            .children
            .iter()
            .map(|c| {
                convert_node(
                    c,
                    available_fonts,
                    fonts_set,
                    missing_fonts,
                    unresolved_css_errors,
                )
            })
            .collect();

        FigmaSceneNodeV2 {
            id: sanitize_external_design_label(&src.id),
            name: sanitize_external_design_label(&src.name),
            role: sanitize_external_design_label(src.role.as_deref().unwrap_or("frame")),
            component: src.component.as_deref().map(sanitize_external_design_label),
            component_name: src
                .component_name
                .as_deref()
                .map(sanitize_external_design_label),
            expose: src.expose,
            link: src.link.as_deref().map(sanitize_external_design_label),
            x: src.x,
            y: src.y,
            width: src.width.max(1.0),
            height: src.height.max(1.0),
            font_load_spec,
            font_size_px: src.font_size_px,
            line_height_px: src.line_height_px,
            color_hex: normalize_css_color_to_hex(src.color.as_deref()),
            fill_hex: normalize_css_color_to_hex(src.background_color.as_deref()),
            stroke_hex: normalize_css_color_to_hex(src.border_color.as_deref()),
            stroke_width_px: src.border_width_px.unwrap_or(0.0),
            corner_radius_px: src.corner_radius_px.unwrap_or(0.0),
            opacity: src.opacity.unwrap_or(1.0).clamp(0.0, 1.0),
            layout_mode: layout_mode.to_string(),
            item_spacing_px: src.gap_px.unwrap_or(0.0),
            padding: src.padding.clone().unwrap_or_default(),
            text: src.text.as_deref().map(sanitize_external_design_label),
            children,
        }
    }

    let nodes: Vec<FigmaSceneNodeV2> = raw_nodes
        .iter()
        .map(|n| {
            convert_node(
                n,
                input.available_figma_fonts.as_ref(),
                &mut fonts_set,
                &mut missing_fonts,
                &mut unresolved_css_errors,
            )
        })
        .collect();

    if viewport_error.is_some() || !missing_fonts.is_empty() || !unresolved_css_errors.is_empty() {
        return Err(FigmaPreflightReport {
            state: FigmaExportState::PreflightFailed,
            missing_fonts,
            unresolved_css_errors,
            viewport_error,
        });
    }

    let variables: Vec<FigmaVariableToken> = input
        .design_tokens
        .iter()
        .map(|(k, v)| {
            let kind = if v.trim().starts_with('#')
                || v.trim().starts_with("rgb")
                || v.trim().starts_with("oklch")
            {
                "COLOR"
            } else if v.trim().ends_with("px") || v.trim().parse::<f64>().is_ok() {
                "FLOAT"
            } else {
                "STRING"
            };
            FigmaVariableToken {
                name: sanitize_external_design_label(k),
                collection: "Cowok Design Tokens".to_string(),
                kind: kind.to_string(),
                value: sanitize_external_design_label(v),
            }
        })
        .collect();

    let safe_title = sanitize_external_design_label(&input.title);
    let file_name = format!("{}.cowok-figma.json", slugify_figma_name(&safe_title));

    let mut scene = FigmaSceneGraphV2 {
        schema_version: FIGMA_SCENE_SCHEMA_VERSION.to_string(),
        project_id: input.project_id.clone(),
        title: safe_title,
        mode: input.mode,
        state: match input.mode {
            FigmaExportMode::Reference => FigmaExportState::ReferenceOnly,
            FigmaExportMode::Editable | FigmaExportMode::Hybrid => FigmaExportState::AwaitingImport,
        },
        viewport: FigmaViewportPin {
            width: FIGMA_PINNED_VIEWPORT_WIDTH,
            height: FIGMA_PINNED_VIEWPORT_HEIGHT,
            root_font_size_px: FIGMA_PINNED_ROOT_FONT_SIZE_PX,
        },
        fonts_required: fonts_set.into_iter().collect(),
        variables,
        nodes,
        collapsed_wrapper_count: collapsed_count,
        file_name,
        sha256: String::new(),
        import_steps: vec![
            "1. Download the generated .cowok-figma.json Scene Graph v2 file.".to_string(),
            "2. Open the Cowok Figma Dev Importer plugin inside Figma and import the JSON file.".to_string(),
            "3. Run figma-compare visual delta check to move status from awaiting-import to verified-editable.".to_string(),
        ],
    };

    let canonical_json = serde_json::to_vec(&scene).map_err(|e| FigmaPreflightReport {
        state: FigmaExportState::PreflightFailed,
        missing_fonts: Vec::new(),
        unresolved_css_errors: vec![format!("Failed serializing Figma scene graph: {e}")],
        viewport_error: None,
    })?;
    scene.sha256 = compute_sha256_hex(&canonical_json);

    Ok(scene)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChromiumFigmaProbeNode {
    id: String,
    name: String,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    component: Option<String>,
    #[serde(default)]
    component_name: Option<String>,
    #[serde(default)]
    expose: bool,
    #[serde(default)]
    link: Option<String>,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    width: f64,
    #[serde(default)]
    height: f64,
    #[serde(default)]
    font_family: Option<String>,
    #[serde(default)]
    font_size_px: Option<f64>,
    #[serde(default)]
    font_weight: Option<u32>,
    #[serde(default)]
    font_style: Option<String>,
    #[serde(default)]
    line_height_px: Option<f64>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    background_color: Option<String>,
    #[serde(default)]
    border_color: Option<String>,
    #[serde(default)]
    border_width_px: Option<f64>,
    #[serde(default)]
    corner_radius_px: Option<f64>,
    #[serde(default)]
    opacity: Option<f64>,
    #[serde(default)]
    display: Option<String>,
    #[serde(default)]
    flex_direction: Option<String>,
    #[serde(default)]
    gap_px: Option<f64>,
    #[serde(default)]
    padding_top_px: Option<f64>,
    #[serde(default)]
    padding_right_px: Option<f64>,
    #[serde(default)]
    padding_bottom_px: Option<f64>,
    #[serde(default)]
    padding_left_px: Option<f64>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    children: Vec<ChromiumFigmaProbeNode>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChromiumFigmaProbePayload {
    viewport_width: u32,
    viewport_height: u32,
    root_font_size_px: f64,
    #[serde(default)]
    collapsed_wrappers: usize,
    #[serde(default)]
    nodes: Vec<ChromiumFigmaProbeNode>,
}

impl ChromiumFigmaProbeNode {
    fn into_input(self) -> FigmaSceneNodeInput {
        let padding = FigmaScenePadding {
            top: self.padding_top_px.unwrap_or(0.0),
            right: self.padding_right_px.unwrap_or(0.0),
            bottom: self.padding_bottom_px.unwrap_or(0.0),
            left: self.padding_left_px.unwrap_or(0.0),
        };
        FigmaSceneNodeInput {
            id: self.id,
            name: self.name,
            role: self.role,
            component: self.component,
            component_name: self.component_name,
            expose: self.expose,
            link: self.link,
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
            font_family: self.font_family,
            font_size_px: self.font_size_px,
            font_weight: self.font_weight.map(|w| w.clamp(100, 900) as u16),
            font_style: self.font_style,
            line_height_px: self.line_height_px,
            color: self.color,
            background_color: self.background_color,
            border_color: self.border_color,
            border_width_px: self.border_width_px,
            corner_radius_px: self.corner_radius_px,
            opacity: self.opacity,
            display: self.display,
            flex_direction: self.flex_direction,
            gap_px: self.gap_px,
            padding: Some(padding),
            text: self.text,
            raw_css_expressions: Vec::new(),
            children: self.children.into_iter().map(Self::into_input).collect(),
        }
    }
}

/// Captures computed `1440x900` (`root 16px`) Figma Scene nodes via local headless Chromium
/// (`--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"`), executing `FIGMA_PREFLIGHT_PROBE_JS`.
pub fn capture_chromium_figma_preflight(
    html: &str,
    inline_css: Option<&str>,
    chrome_bin: &str,
) -> Result<(Vec<FigmaSceneNodeInput>, usize), String> {
    if html.trim().is_empty() {
        return Err("Empty HTML input".to_string());
    }
    let sanitized = bundle_offline_html(&OfflineHtmlInput {
        title: "Cowok Figma Preflight".to_string(),
        html: html.to_string(),
        inline_css: inline_css.map(str::to_string),
        cas_assets: BTreeMap::new(),
        enable_presenter: false,
        enable_motion_runtime: Some(false),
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

    let probe_script = format!(
        r#"<script data-cowok-figma-probe="true">
(function(){{
  try {{
    var payload = {FIGMA_PREFLIGHT_PROBE_JS};
    var el = document.createElement('script');
    el.id = 'cowok-figma-preflight-snapshot';
    el.type = 'application/json';
    el.textContent = JSON.stringify(payload).replace(/<\//g, '<\\/');
    (document.body || document.documentElement).appendChild(el);
  }} catch (e) {{}}
}})();
</script>"#
    );
    if let Some(body_end) = probe_doc.to_ascii_lowercase().rfind("</body>") {
        probe_doc.insert_str(body_end, &probe_script);
    } else {
        probe_doc.push_str(&probe_script);
    }

    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();

    let (stage_root, cleanup_stage_root) = {
        let ws_candidate = std::env::var("COWOK_WORKSPACE_ROOT")
            .ok()
            .map(std::path::PathBuf::from)
            .or_else(|| std::env::current_dir().ok())
            .map(|root| root.join(".cowok-design").join("tmp"));

        let prepare_private_dir = |dir: &std::path::Path| -> std::io::Result<()> {
            std::fs::create_dir_all(dir)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
            }
            Ok(())
        };

        if let Some(ws_tmp) = ws_candidate.filter(|d| prepare_private_dir(d).is_ok()) {
            (ws_tmp, false)
        } else {
            let isolated = std::env::temp_dir().join(format!("cowok_figma_stage_{pid}_{nonce}"));
            prepare_private_dir(&isolated)
                .map_err(|e| format!("Failed preparing isolated Figma probe temp dir: {e}"))?;
            (isolated, true)
        }
    };

    let html_path = stage_root.join(format!("cowok_figma_probe_{pid}_{nonce}.html"));
    let profile_dir = stage_root.join(format!("cowok_figma_prof_{pid}_{nonce}"));
    if let Err(e) = std::fs::write(&html_path, probe_doc.as_bytes()) {
        if cleanup_stage_root {
            let _ = std::fs::remove_dir_all(&stage_root);
        }
        return Err(format!("Write temp Figma probe failed: {e}"));
    }

    let file_url = format!("file://{}", html_path.to_string_lossy());
    let prof_arg = format!("--user-data-dir={}", profile_dir.to_string_lossy());
    let mut child = match std::process::Command::new(chrome_bin)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1440,900",
            "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
            "--virtual-time-budget=1200",
            "--dump-dom",
            &prof_arg,
            &file_url,
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_file(&html_path);
            let _ = std::fs::remove_dir_all(&profile_dir);
            if cleanup_stage_root {
                let _ = std::fs::remove_dir_all(&stage_root);
            }
            return Err(format!("Chromium Figma preflight failed: {e}"));
        }
    };

    let stdout_reader = child.stdout.take().map(|mut stdout| {
        std::thread::spawn(move || {
            use std::io::Read;
            let mut buf = Vec::new();
            let _ = stdout.read_to_end(&mut buf);
            buf
        })
    });

    let started = std::time::Instant::now();
    let deadline = std::time::Duration::from_secs(10);
    let mut timed_out = false;
    let mut exit_status: Option<std::process::ExitStatus> = None;

    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_status = Some(status);
                break;
            }
            Ok(None) => {
                if started.elapsed() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = std::fs::remove_file(&html_path);
                let _ = std::fs::remove_dir_all(&profile_dir);
                if cleanup_stage_root {
                    let _ = std::fs::remove_dir_all(&stage_root);
                }
                return Err(format!("Chromium Figma preflight wait failed: {e}"));
            }
        }
    }

    let stdout_bytes = stdout_reader
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    let _ = std::fs::remove_file(&html_path);
    let _ = std::fs::remove_dir_all(&profile_dir);
    if cleanup_stage_root {
        let _ = std::fs::remove_dir_all(&stage_root);
    }

    if timed_out {
        return Err("Chromium Figma preflight timed out".to_string());
    }
    let Some(status) = exit_status else {
        return Err("Chromium Figma preflight exited without status".to_string());
    };
    if !status.success() {
        return Err(format!("Chromium Figma preflight exited with {status}"));
    }
    let dom = String::from_utf8_lossy(&stdout_bytes);
    let marker = "id=\"cowok-figma-preflight-snapshot\"";
    let start_pos = dom
        .find(marker)
        .ok_or_else(|| "Missing cowok-figma-preflight-snapshot marker in DOM".to_string())?;
    let gt_rel = dom[start_pos..]
        .find('>')
        .ok_or_else(|| "Malformed Figma preflight snapshot tag".to_string())?;
    let json_start = start_pos + gt_rel + 1;
    let json_end_rel = dom[json_start..]
        .find("</script>")
        .ok_or_else(|| "Unterminated Figma preflight snapshot script".to_string())?;
    let json_str = dom[json_start..json_start + json_end_rel].trim();
    let payload: ChromiumFigmaProbePayload = serde_json::from_str(json_str)
        .map_err(|e| format!("Invalid Chromium Figma preflight JSON: {e}"))?;
    if payload.viewport_width != FIGMA_PINNED_VIEWPORT_WIDTH
        || payload.viewport_height != FIGMA_PINNED_VIEWPORT_HEIGHT
        || !payload.root_font_size_px.is_finite()
    {
        return Err(format!(
            "Chromium Figma preflight returned invalid viewport {}x{} @ {}",
            payload.viewport_width, payload.viewport_height, payload.root_font_size_px
        ));
    }
    if payload.nodes.is_empty() {
        return Err("Chromium Figma preflight captured 0 nodes".to_string());
    }
    let nodes = payload
        .nodes
        .into_iter()
        .map(ChromiumFigmaProbeNode::into_input)
        .collect();
    Ok((nodes, payload.collapsed_wrappers))
}
