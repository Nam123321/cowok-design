//! Deterministic static QC validator for Creative Medium JIT Packs:
//! 1. `3d-shader` (R3F / Three.js / WebGL): pre-flight `package.json` checks (semver/workspace,
//!    `react` + `three` + `@react-three/fiber` + `@react-three/drei`), SSR guard,
//!    `React.lazy` / `lazy` + `<Suspense>` / `<React.Suspense>`, StrictMode-safe deep `.dispose()`
//!    cleanup inside `useEffect` `return () => { ... }`, `dpr <= 2` static proof across all
//!    `dpr={...}` / `setPixelRatio(...)`, scoped `webglcontextlost` + `preventDefault()`,
//!    `WebGLRenderingContext` fallback, `<= 2` concurrent `<Canvas>` contexts, zero remote
//!    `http(s)://` / protocol-relative `//` HDRI/textures, and `@media print` static fallback concealment.
//! 2. `sprite-pixel` (Pixel Art & Step Motion): `image-rendering: pixelated` / `crisp-edges`,
//!    `<canvas>` `ctx.imageSmoothingEnabled = false`, integer pixel-grid & scale/matrix factors,
//!    integer SVG `viewBox` & child `x/y/width/height`, `steps(N, end)` frame motion (rejecting
//!    smooth transitions / Web Animations easing), and `@media print` / `prefers-reduced-motion`
//!    frame-0 freeze strictly inside balanced `@media` blocks.

// @story 15.4
// @implements AC-01, AC-02, AC-04, AC-05

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

pub const MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES: usize = 2;
pub const MAX_WEBGL_DPR: f64 = 2.0;
pub const REQUIRED_R3F_PACKAGES: &[&str] =
    &["react", "three", "@react-three/fiber", "@react-three/drei"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CreativeQcSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeQcViolation {
    pub code: String,
    pub message: String,
    pub severity: CreativeQcSeverity,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct R3fPreflightReport {
    pub passed: bool,
    pub missing_dependencies: Vec<String>,
    pub violations: Vec<CreativeQcViolation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreeDShaderQcReport {
    pub passed: bool,
    pub has_ssr_guard: bool,
    pub has_lazy_suspense: bool,
    pub has_webgl_availability_guard: bool,
    pub has_context_lost_handler: bool,
    pub has_deep_dispose: bool,
    pub has_dpr_cap: bool,
    pub has_print_fallback: bool,
    pub canvas_count: usize,
    pub has_remote_https_asset: bool,
    pub violations: Vec<CreativeQcViolation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreeDShaderFullReport {
    pub passed: bool,
    pub preflight: R3fPreflightReport,
    pub source_qc: ThreeDShaderQcReport,
    pub violations: Vec<CreativeQcViolation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebGlPaneSample {
    pub pane_id: String,
    pub active_webgl_canvas: bool,
    pub has_static_fallback: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebGlMultiPaneReport {
    pub passed: bool,
    pub active_webgl_count: usize,
    pub max_allowed: usize,
    pub violations: Vec<CreativeQcViolation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpritePixelQcReport {
    pub passed: bool,
    pub uses_canvas: bool,
    pub uses_svg: bool,
    pub has_pixelated_rendering: bool,
    pub has_canvas_smoothing_disabled: bool,
    pub has_integer_scale: bool,
    pub has_step_animation: bool,
    pub has_print_and_reduced_motion_frame0_freeze: bool,
    pub has_remote_https_asset: bool,
    pub violations: Vec<CreativeQcViolation>,
}

fn canvas_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<\s*canvas\b").expect("valid canvas tag regex"))
}

fn get_context_2d_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\bgetContext\s*\(\s*['"`]2d['"`]"#)
            .expect("valid getContext('2d') regex")
    })
}

fn lazy_call_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?:\bReact\s*\.\s*lazy|\blazy)\s*\(").expect("valid lazy regex"))
}

fn suspense_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"<\s*(?:React\s*\.\s*)?Suspense\b").expect("valid Suspense tag regex")
    })
}

fn use_effect_call_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:\bReact\s*\.\s*)?\buseEffect\s*\(").expect("valid useEffect regex")
    })
}

fn cleanup_return_header_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?s)\breturn\s*(?:\(\s*\)\s*=>|function(?:\s+[A-Za-z_$][A-Za-z0-9_$]*)?\s*\(\s*\))\s*\{",
        )
        .expect("valid cleanup return regex")
    })
}

fn cleanup_geom_dispose_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)\b[a-z0-9_$.?]*geom(?:etry)?[a-z0-9_$.?]*\??\.dispose\s*\(")
            .expect("valid geom dispose regex")
    })
}

fn cleanup_mat_dispose_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)\b[a-z0-9_$.?]*mat(?:erials?)?[a-z0-9_$.?]*\??\.dispose\s*\(")
            .expect("valid mat dispose regex")
    })
}

fn cleanup_tex_dispose_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)\b[a-z0-9_$.?]*(?:texture|tex|map)[a-z0-9_$.?]*\??\.dispose\s*\(")
            .expect("valid texture dispose regex")
    })
}

fn cleanup_renderer_dispose_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?is)\b[a-z0-9_$.?]*(?:rendertarget|renderer|gl)[a-z0-9_$.?]*\??\.dispose\s*\(",
        )
        .expect("valid renderer dispose regex")
    })
}

fn dpr_prop_header_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\bdpr\s*=\s*\{").expect("valid dpr prop header regex"))
}

fn set_pixel_ratio_header_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\bsetPixelRatio\s*\(").expect("valid setPixelRatio regex"))
}

fn context_lost_listener_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\baddEventListener\s*\(\s*['"`]webglcontextlost['"`]\s*,"#)
            .expect("valid webglcontextlost listener regex")
    })
}

fn on_context_lost_assign_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\bonwebglcontextlost\s*=").expect("valid onwebglcontextlost regex")
    })
}

fn xmlns_w3c_attr_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?i)\bxmlns(?::[a-z0-9_-]+)?\s*=\s*(?:"http://www\.w3\.org/(?:2000/svg|1999/xhtml|1999/xlink)"|'http://www\.w3\.org/(?:2000/svg|1999/xhtml|1999/xlink)')"#,
        )
        .expect("valid xmlns w3c regex")
    })
}

fn protocol_relative_url_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(?:(?:src|href|action|poster|xlink:href)\s*=\s*["']\s*//|url\s*\(\s*["']?\s*//|['"`]\s*//[a-z0-9.-])"#,
        )
        .expect("valid protocol-relative url regex")
    })
}

fn smoothing_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)imageSmoothingEnabled\s*=\s*(true|false)")
            .expect("valid imageSmoothingEnabled regex")
    })
}

fn scale_fn_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(scale|scaleX|scaleY|scale3d|matrix|setTransform)\s*\(\s*([^)]*)\)",
        )
        .expect("valid scale/matrix fn regex")
    })
}

fn signed_float_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"-?(?:\d+\.\d+|\.\d+|\d+)").expect("valid signed float regex"))
}

fn svg_block_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<\s*svg\b([^>]*)>(.*?)</\s*svg\s*>").expect("valid svg block regex"))
}

fn svg_open_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<\s*svg\b([^>]*)>").expect("valid svg tag regex"))
}

fn svg_child_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<\s*[a-z][a-z0-9:-]*\b([^>]*)>").expect("valid svg child tag regex"))
}

fn svg_coord_attr_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)(?:^|\s)(x|y|width|height)\s*=\s*(?:"([^"]*)"|'([^']*)')"#)
            .expect("valid svg coord attr regex")
    })
}

fn viewbox_attr_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\bviewbox\s*=\s*(?:"([^"]*)"|'([^']*)')"#)
            .expect("valid viewBox attr regex")
    })
}

fn steps_end_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\bsteps\s*\(\s*[1-9][0-9]*\s*,\s*end\s*\)")
            .expect("valid steps(N, end) regex")
    })
}

fn css_animation_decl_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?is)(?:^|[\s{;"'])(?:-(?:webkit|moz|o)-)?animation(?:-timing-function)?\s*:\s*([^;}{"']+)"#,
        )
        .expect("valid css animation declaration regex")
    })
}

fn css_transition_decl_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?is)(?:^|[\s{;"'])(?:-(?:webkit|moz|o)-)?transition(?:-timing-function)?\s*:\s*([^;}{"']+)"#,
        )
        .expect("valid css transition declaration regex")
    })
}

fn web_anim_easing_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\beasing\s*:\s*['"`]([^'"`]+)['"`]"#).expect("valid web anim easing regex")
    })
}

fn semver_comparator_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"^(?:[~^]|>=|<=|>|<|=)?[vV]?[0-9]+(?:\.[0-9xX*]+(?:\.[0-9xX*]+)?)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$",
        )
        .expect("valid semver comparator regex")
    })
}

fn strip_js_and_css_comments(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    let mut quote: Option<u8> = None;
    let mut last_copied = 0usize;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'\'' || b == b'"' || b == b'`' {
            quote = Some(b);
            i += 1;
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            out.push_str(&input[last_copied..i]);
            out.push(' ');
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = if i + 1 < bytes.len() { i + 2 } else { bytes.len() };
            last_copied = i;
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            let preceded_by_colon = i > 0 && bytes[i - 1] == b':';
            let in_css_url = i >= 4 && input[..i].to_ascii_lowercase().ends_with("url(");
            if !preceded_by_colon && !in_css_url {
                out.push_str(&input[last_copied..i]);
                i += 2;
                while i < bytes.len() && bytes[i] != b'\n' {
                    i += 1;
                }
                last_copied = i;
                continue;
            }
        }
        if b == b'<' && input[i..].starts_with("<!--") {
            out.push_str(&input[last_copied..i]);
            out.push(' ');
            if let Some(end_rel) = input[i + 4..].find("-->") {
                i = i + 4 + end_rel + 3;
            } else {
                i = bytes.len();
            }
            last_copied = i;
            continue;
        }
        i += 1;
    }
    out.push_str(&input[last_copied..]);
    out
}

fn extract_balanced_delim(
    input: &str,
    open_idx: usize,
    open_ch: u8,
    close_ch: u8,
) -> Option<(usize, &str)> {
    let bytes = input.as_bytes();
    if bytes.get(open_idx) != Some(&open_ch) {
        return None;
    }
    let mut i = open_idx;
    let mut depth = 0usize;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
        } else if b == b'\'' || b == b'"' || b == b'`' {
            quote = Some(b);
        } else if b == open_ch {
            depth += 1;
        } else if b == close_ch {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                return Some((i, &input[open_idx + 1..i]));
            }
        }
        i += 1;
    }
    None
}

fn split_top_level_commas(input: &str) -> Vec<&str> {
    let bytes = input.as_bytes();
    let mut items = Vec::new();
    let mut start = 0usize;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut brace_depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut i = 0usize;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
        } else {
            match b {
                b'\'' | b'"' | b'`' => quote = Some(b),
                b'(' => paren_depth += 1,
                b')' => paren_depth = paren_depth.saturating_sub(1),
                b'[' => bracket_depth += 1,
                b']' => bracket_depth = bracket_depth.saturating_sub(1),
                b'{' => brace_depth += 1,
                b'}' => brace_depth = brace_depth.saturating_sub(1),
                b',' if paren_depth == 0 && bracket_depth == 0 && brace_depth == 0 => {
                    items.push(&input[start..i]);
                    start = i + 1;
                }
                _ => {}
            }
        }
        i += 1;
    }
    items.push(&input[start..]);
    items
}

fn split_top_level_whitespace(input: &str) -> Vec<&str> {
    let bytes = input.as_bytes();
    let mut tokens = Vec::new();
    let mut start: Option<usize> = None;
    let mut paren_depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut i = 0usize;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            if start.is_none() {
                start = Some(i);
            }
        } else {
            match b {
                b'\'' | b'"' => {
                    if start.is_none() {
                        start = Some(i);
                    }
                    quote = Some(b);
                }
                b'(' => {
                    if start.is_none() {
                        start = Some(i);
                    }
                    paren_depth += 1;
                }
                b')' => {
                    if start.is_none() {
                        start = Some(i);
                    }
                    paren_depth = paren_depth.saturating_sub(1);
                }
                _ if paren_depth == 0 && b.is_ascii_whitespace() => {
                    if let Some(s) = start.take() {
                        tokens.push(&input[s..i]);
                    }
                }
                _ => {
                    if start.is_none() {
                        start = Some(i);
                    }
                }
            }
        }
        i += 1;
    }
    if let Some(s) = start {
        tokens.push(&input[s..]);
    }
    tokens
}

fn compact_lowercase_ws_stripped(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .collect::<String>()
        .to_ascii_lowercase()
}

fn extract_all_media_blocks(input: &str) -> Vec<(String, String)> {
    let bytes = input.as_bytes();
    let mut blocks = Vec::new();
    let mut i = 0usize;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'\'' || b == b'"' {
            quote = Some(b);
            i += 1;
            continue;
        }
        if b == b'@'
            && input.len() >= i + 6
            && input[i..i + 6].eq_ignore_ascii_case("@media")
            && bytes
                .get(i + 6)
                .is_some_and(|&next| next.is_ascii_whitespace() || next == b'(')
        {
            let prelude_start = i + 6;
            let mut j = prelude_start;
            let mut p_quote: Option<u8> = None;
            let mut open_brace = None;
            while j < bytes.len() {
                let pb = bytes[j];
                if let Some(q) = p_quote {
                    if pb == b'\\' && j + 1 < bytes.len() {
                        j += 2;
                        continue;
                    }
                    if pb == q {
                        p_quote = None;
                    }
                } else if pb == b'\'' || pb == b'"' {
                    p_quote = Some(pb);
                } else if pb == b';' {
                    break;
                } else if pb == b'{' {
                    open_brace = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(brace_idx) = open_brace {
                if let Some((close_idx, body)) = extract_balanced_delim(input, brace_idx, b'{', b'}') {
                    blocks.push((input[prelude_start..brace_idx].to_string(), body.to_string()));
                    i = close_idx + 1;
                    continue;
                }
            }
        }
        i += 1;
    }

    blocks
}

fn classify_media_prelude(prelude: &str) -> (bool, bool) {
    let mut is_print = false;
    let mut is_reduced = false;
    for term in split_top_level_commas(prelude) {
        let compact = compact_lowercase_ws_stripped(term);
        if compact == "print"
            || compact == "onlyprint"
            || compact.starts_with("printand")
            || compact.ends_with("andprint")
        {
            is_print = true;
        }
        if compact.contains("(prefers-reduced-motion:reduce)") {
            is_reduced = true;
        }
    }
    (is_print, is_reduced)
}

fn contains_css_decl(compact_body: &str, decl_compact: &str) -> bool {
    let bytes = compact_body.as_bytes();
    let mut start = 0usize;
    while let Some(rel) = compact_body[start..].find(decl_compact) {
        let abs = start + rel;
        let end = abs + decl_compact.len();
        let left_ok = abs == 0 || matches!(bytes[abs - 1], b'{' | b';');
        let right_ok = end == bytes.len() || matches!(bytes[end], b';' | b'}');
        if left_ok && right_ok {
            return true;
        }
        start = abs + decl_compact.len();
    }
    false
}

fn has_remote_asset_url(clean_source: &str) -> bool {
    let scrubbed = xmlns_w3c_attr_regex().replace_all(clean_source, "");
    let compact = compact_lowercase_ws_stripped(&scrubbed);
    compact.contains("https://")
        || compact.contains("http://")
        || protocol_relative_url_regex().is_match(clean_source)
}

fn is_integer_value(v: f64) -> bool {
    v.is_finite() && (v - v.round()).abs() < 1e-6
}

fn is_valid_npm_semver_or_workspace(val: &serde_json::Value) -> bool {
    let Some(raw) = val.as_str() else {
        return false;
    };
    let s = raw.trim();
    if s.is_empty() {
        return false;
    }
    let lower = s.to_ascii_lowercase();
    if lower.contains("http://")
        || lower.contains("https://")
        || lower.starts_with("git+")
        || lower.starts_with("git://")
        || lower.starts_with("ssh://")
        || lower.starts_with("github:")
        || (lower.starts_with("file:") && lower.contains(".."))
    {
        return false;
    }
    let range_str = if let Some(rest) = s.strip_prefix("workspace:") {
        let r = rest.trim();
        if matches!(r, "*" | "^" | "~") {
            return true;
        }
        r
    } else {
        s
    };

    if range_str.is_empty() {
        return false;
    }
    for branch in range_str.split("||") {
        let parts: Vec<&str> = branch.split_whitespace().collect();
        if parts.is_empty() {
            return false;
        }
        for part in parts {
            let trimmed = part.trim();
            if !semver_comparator_regex().is_match(trimmed) {
                return false;
            }
        }
    }
    true
}

/// Pre-flight check for `3d-shader` (`AC-01`, `HIGH-04`): verifies `react`, `three`,
/// `@react-three/fiber`, and `@react-three/drei` are declared in `package.json`
/// (`dependencies`, `devDependencies`, or `peerDependencies`) with non-empty valid semver/workspace versions.
pub fn check_r3f_package_json_preflight(package_json: &str) -> R3fPreflightReport {
    let mut violations = Vec::new();
    let mut missing_dependencies = Vec::new();

    let parsed: serde_json::Value = match serde_json::from_str(package_json) {
        Ok(v) => v,
        Err(err) => {
            violations.push(CreativeQcViolation {
                code: "R3F_INVALID_PACKAGE_JSON".to_string(),
                message: format!("Invalid package.json during R3F pre-flight check: {err}"),
                severity: CreativeQcSeverity::Error,
            });
            return R3fPreflightReport {
                passed: false,
                missing_dependencies: REQUIRED_R3F_PACKAGES
                    .iter()
                    .map(|s| s.to_string())
                    .collect(),
                violations,
            };
        }
    };

    let deps = parsed.get("dependencies").and_then(|v| v.as_object());
    let dev_deps = parsed.get("devDependencies").and_then(|v| v.as_object());
    let peer_deps = parsed.get("peerDependencies").and_then(|v| v.as_object());

    for pkg in REQUIRED_R3F_PACKAGES {
        let entries: Vec<&serde_json::Value> = [deps, dev_deps, peer_deps]
            .into_iter()
            .flatten()
            .filter_map(|map| map.get(*pkg))
            .collect();

        if entries.is_empty() {
            missing_dependencies.push((*pkg).to_string());
            violations.push(CreativeQcViolation {
                code: "R3F_MISSING_DEPENDENCY".to_string(),
                message: format!(
                    "Pre-flight check failed: missing required R3F/Three.js dependency '{pkg}' in package.json"
                ),
                severity: CreativeQcSeverity::Error,
            });
            continue;
        }

        let all_valid = entries.iter().all(|v| is_valid_npm_semver_or_workspace(v));
        if !all_valid {
            missing_dependencies.push((*pkg).to_string());
            violations.push(CreativeQcViolation {
                code: "R3F_INVALID_DEPENDENCY_VERSION".to_string(),
                message: format!(
                    "Pre-flight check failed: dependency '{pkg}' has invalid, empty, or unsafe remote version specifier"
                ),
                severity: CreativeQcSeverity::Error,
            });
        }
    }

    R3fPreflightReport {
        passed: violations.is_empty(),
        missing_dependencies,
        violations,
    }
}

fn strip_outer_parens(mut expr: &str) -> &str {
    loop {
        let trimmed = expr.trim();
        if trimmed.starts_with('(') && trimmed.ends_with(')') {
            if let Some((close_idx, inner)) = extract_balanced_delim(trimmed, 0, b'(', b')') {
                if close_idx == trimmed.len() - 1 {
                    expr = inner;
                    continue;
                }
            }
        }
        return trimmed;
    }
}

fn is_statically_proven_dpr_le_2(raw_expr: &str) -> Result<(), Option<f64>> {
    let expr = strip_outer_parens(raw_expr);
    if expr.is_empty() {
        return Err(None);
    }

    if expr.starts_with('[') && expr.ends_with(']') {
        let inner = &expr[1..expr.len() - 1];
        let parts: Vec<&str> = split_top_level_commas(inner)
            .into_iter()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if parts.is_empty() || parts.len() > 2 {
            return Err(None);
        }
        let mut max_seen = 0.0f64;
        for part in parts {
            let val = part.parse::<f64>().map_err(|_| None)?;
            if !val.is_finite() || val <= 0.0 {
                return Err(None);
            }
            max_seen = max_seen.max(val);
        }
        return if max_seen <= MAX_WEBGL_DPR {
            Ok(())
        } else {
            Err(Some(max_seen))
        };
    }

    if let Some(rest) = expr.strip_prefix("Math.min") {
        let rest_trim = rest.trim_start();
        if rest_trim.starts_with('(') {
            if let Some((close_idx, inner)) = extract_balanced_delim(rest_trim, 0, b'(', b')') {
                if close_idx == rest_trim.len() - 1 {
                    let mut known_max: Option<f64> = None;
                    for arg in split_top_level_commas(inner) {
                        let a = strip_outer_parens(arg);
                        if let Ok(val) = a.parse::<f64>() {
                            if val.is_finite() && val > 0.0 {
                                if val <= MAX_WEBGL_DPR {
                                    return Ok(());
                                }
                                known_max = Some(known_max.map_or(val, |m| m.min(val)));
                            }
                        }
                    }
                    return Err(known_max);
                }
            }
        }
    }

    if let Ok(val) = expr.parse::<f64>() {
        if val.is_finite() && val > 0.0 {
            return if val <= MAX_WEBGL_DPR {
                Ok(())
            } else {
                Err(Some(val))
            };
        }
    }

    Err(None)
}

fn evaluate_dpr_cap(clean_source: &str, violations: &mut Vec<CreativeQcViolation>) -> bool {
    let mut found_dpr_setting = false;
    let mut within_cap = true;

    for m in dpr_prop_header_regex().find_iter(clean_source) {
        let open_brace = m.end() - 1;
        if let Some((_, expr)) = extract_balanced_delim(clean_source, open_brace, b'{', b'}') {
            found_dpr_setting = true;
            if let Err(maybe_val) = is_statically_proven_dpr_le_2(expr) {
                within_cap = false;
                let detail = match maybe_val {
                    Some(v) => format!(
                        "WebGL dpr={v} exceeds hard cap ({MAX_WEBGL_DPR}); clamp to dpr={{[1, 2]}}"
                    ),
                    None => format!(
                        "WebGL dpr={{{expr}}} is not statically proven <= {MAX_WEBGL_DPR}; use dpr={{[1, 2]}} or Math.min(window.devicePixelRatio, 2)"
                    ),
                };
                violations.push(CreativeQcViolation {
                    code: "WEBGL_DPR_EXCEEDS_CAP".to_string(),
                    message: detail,
                    severity: CreativeQcSeverity::Error,
                });
            }
        } else {
            found_dpr_setting = true;
            within_cap = false;
            violations.push(CreativeQcViolation {
                code: "WEBGL_DPR_EXCEEDS_CAP".to_string(),
                message: "Unbalanced dpr={...} expression cannot be proven <= 2".to_string(),
                severity: CreativeQcSeverity::Error,
            });
        }
    }

    for m in set_pixel_ratio_header_regex().find_iter(clean_source) {
        let open_paren = m.end() - 1;
        if let Some((_, expr)) = extract_balanced_delim(clean_source, open_paren, b'(', b')') {
            found_dpr_setting = true;
            if let Err(maybe_val) = is_statically_proven_dpr_le_2(expr) {
                within_cap = false;
                let detail = match maybe_val {
                    Some(v) => format!(
                        "renderer.setPixelRatio({v}) exceeds hard cap ({MAX_WEBGL_DPR})"
                    ),
                    None => format!(
                        "renderer.setPixelRatio({expr}) is not statically proven <= {MAX_WEBGL_DPR}; wrap with Math.min(window.devicePixelRatio, 2)"
                    ),
                };
                violations.push(CreativeQcViolation {
                    code: "WEBGL_DPR_EXCEEDS_CAP".to_string(),
                    message: detail,
                    severity: CreativeQcSeverity::Error,
                });
            }
        }
    }

    if !found_dpr_setting {
        violations.push(CreativeQcViolation {
            code: "WEBGL_MISSING_DPR_CAP".to_string(),
            message: "3D/WebGL scene must explicitly cap device pixel ratio (dpr={[1, 2]} or setPixelRatio(Math.min(..., 2)))".to_string(),
            severity: CreativeQcSeverity::Error,
        });
        return false;
    }

    within_cap
}

fn check_scoped_context_lost_handler(clean_source: &str) -> bool {
    for m in context_lost_listener_regex().find_iter(clean_source) {
        // Find the enclosing `addEventListener(...)` open paren
        let slice_before = &clean_source[..m.end()];
        if let Some(rel_paren) = slice_before.rfind('(') {
            if let Some((_, call_args)) =
                extract_balanced_delim(clean_source, rel_paren, b'(', b')')
            {
                let args = split_top_level_commas(call_args);
                if let Some(handler_arg) = args.get(1) {
                    let h = handler_arg.trim();
                    if h.contains("=>") || h.starts_with("function") {
                        if h.contains("preventDefault()") {
                            return true;
                        }
                    } else if !h.is_empty()
                        && h.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'$')
                    {
                        let ident = regex::escape(h);
                        let decl_pat = format!(
                            r"(?s)(?:(?:const|let|var)\s+{ident}\s*=|function\s+{ident}\s*\()"
                        );
                        if let Ok(re) = Regex::new(&decl_pat) {
                            for dm in re.find_iter(clean_source) {
                                let tail = &clean_source[dm.start()..];
                                let brace_rel = tail.find('{');
                                let semi_rel = tail.find(';');
                                match (brace_rel, semi_rel) {
                                    (Some(b_idx), s_opt) if s_opt.is_none_or(|s| b_idx < s) => {
                                        if let Some((_, body)) =
                                            extract_balanced_delim(tail, b_idx, b'{', b'}')
                                        {
                                            if body.contains("preventDefault()") {
                                                return true;
                                            }
                                        }
                                    }
                                    (_, Some(s_idx)) if tail[..s_idx].contains("preventDefault()") => {
                                        return true;
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    for m in on_context_lost_assign_regex().find_iter(clean_source) {
        let tail = clean_source[m.end()..].trim_start();
        if let Some(brace_rel) = tail.find('{') {
            if let Some((_, body)) = extract_balanced_delim(tail, brace_rel, b'{', b'}') {
                if body.contains("preventDefault()") {
                    return true;
                }
            }
        } else if let Some(semi_rel) = tail.find(';') {
            if tail[..semi_rel].contains("preventDefault()") {
                return true;
            }
        }
    }

    false
}

fn extract_use_effect_cleanup_bodies(clean_source: &str) -> Vec<String> {
    let mut cleanups = Vec::new();
    for m in use_effect_call_regex().find_iter(clean_source) {
        let open_paren = m.end() - 1;
        if let Some((_, effect_args)) =
            extract_balanced_delim(clean_source, open_paren, b'(', b')')
        {
            for rm in cleanup_return_header_regex().find_iter(effect_args) {
                let open_brace = rm.end() - 1;
                if let Some((_, cleanup_body)) =
                    extract_balanced_delim(effect_args, open_brace, b'{', b'}')
                {
                    cleanups.push(cleanup_body.to_string());
                }
            }
        }
    }
    cleanups
}

fn check_print_fallback_in_media_blocks(clean_source: &str) -> bool {
    let mut print_bodies = Vec::new();
    for (prelude, body) in extract_all_media_blocks(clean_source) {
        let (is_print, _) = classify_media_prelude(&prelude);
        if is_print {
            print_bodies.push(compact_lowercase_ws_stripped(&body));
        }
    }
    if print_bodies.is_empty() {
        return false;
    }
    let joined = print_bodies.join(";");
    let hides_canvas = joined.contains("display:none");
    let mentions_fallback =
        joined.contains("fallback") || joined.contains("poster") || joined.contains("svg");
    let reveals_fallback = joined.contains("display:block")
        || joined.contains("display:flex")
        || joined.contains("display:grid")
        || joined.contains("display:inline-block")
        || joined.contains("visibility:visible")
        || joined.contains("opacity:1");
    hides_canvas && mentions_fallback && reveals_fallback
}

/// Validates R3F / Three.js / GLSL source against `AC-01` and `AC-04` (`EC-E15-01`, `EC-E15-09`, `BS-05`).
pub fn validate_3d_shader_source(source: &str) -> ThreeDShaderQcReport {
    let clean_source = strip_js_and_css_comments(source);
    let lower = clean_source.to_ascii_lowercase();
    let mut violations = Vec::new();

    // 1. SSR guard (`typeof window !== 'undefined'` or `typeof window === 'undefined'`)
    let has_ssr_guard = lower.contains("typeof window !== 'undefined'")
        || lower.contains("typeof window !== \"undefined\"")
        || lower.contains("typeof window === 'undefined'")
        || lower.contains("typeof window === \"undefined\"");
    if !has_ssr_guard {
        violations.push(CreativeQcViolation {
            code: "R3F_MISSING_SSR_GUARD".to_string(),
            message: "3D/WebGL module must guard client mount with `typeof window !== 'undefined'`"
                .to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 2. React.lazy / lazy + <Suspense> / <React.Suspense>
    let has_lazy = lazy_call_regex().is_match(&clean_source);
    let has_suspense = suspense_tag_regex().is_match(&clean_source);
    let has_lazy_suspense = has_lazy && has_suspense;
    if !has_lazy_suspense {
        violations.push(CreativeQcViolation {
            code: "R3F_MISSING_LAZY_SUSPENSE".to_string(),
            message: "3D/R3F canvas must be code-split via `React.lazy(...)` and `<Suspense>`"
                .to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 3. WebGLRenderingContext availability guard
    let has_webgl_availability_guard = clean_source.contains("WebGLRenderingContext")
        || clean_source.contains("WebGL2RenderingContext");
    if !has_webgl_availability_guard {
        violations.push(CreativeQcViolation {
            code: "WEBGL_MISSING_AVAILABILITY_GUARD".to_string(),
            message: "3D mount must check `WebGLRenderingContext` availability for headless/no-WebGL fallback".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 4. Scoped `webglcontextlost` event handler with `preventDefault()`
    let has_context_lost_handler = check_scoped_context_lost_handler(&clean_source);
    if !has_context_lost_handler {
        violations.push(CreativeQcViolation {
            code: "WEBGL_MISSING_CONTEXT_LOST_HANDLER".to_string(),
            message: "3D canvas must handle `webglcontextlost` with `event.preventDefault()` inside the listener and swap to static fallback".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 5. StrictMode-safe deep `.dispose()` cleanup inside `useEffect` `return () => { ... }` (`EC-E15-09`)
    let any_dispose_in_source = clean_source.contains(".dispose(") || clean_source.contains(".dispose?.(");
    let cleanup_bodies = extract_use_effect_cleanup_bodies(&clean_source);
    let cleanup_joined = cleanup_bodies.join("\n");
    let cleanup_lower = cleanup_joined.to_ascii_lowercase();
    let dispose_in_cleanup = cleanup_joined.contains(".dispose(") || cleanup_joined.contains(".dispose?.(");

    let has_geom = cleanup_lower.contains("geometry") && cleanup_geom_dispose_regex().is_match(&cleanup_joined);
    let has_mat = cleanup_lower.contains("material") && cleanup_mat_dispose_regex().is_match(&cleanup_joined);
    let has_tex_or_traverse = cleanup_lower.contains("traverse(") || cleanup_tex_dispose_regex().is_match(&cleanup_joined);
    let has_target_or_renderer = cleanup_renderer_dispose_regex().is_match(&cleanup_joined);
    let has_deep_dispose =
        dispose_in_cleanup && has_geom && has_mat && has_tex_or_traverse && has_target_or_renderer;

    if !any_dispose_in_source {
        violations.push(CreativeQcViolation {
            code: "R3F_MISSING_DISPOSE".to_string(),
            message: "3D scene must invoke `.dispose()` on geometries, materials, textures, render targets, and renderer on unmount".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    } else if cleanup_bodies.is_empty() || !dispose_in_cleanup {
        violations.push(CreativeQcViolation {
            code: "R3F_STRICTMODE_CLEANUP_UNSAFE".to_string(),
            message: "3D `.dispose()` cleanup must live inside a `useEffect` `return () => { ... }` cleanup for React StrictMode safety".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    } else if !has_deep_dispose {
        violations.push(CreativeQcViolation {
            code: "R3F_SHALLOW_OR_UNSAFE_DISPOSE".to_string(),
            message: "Deep `.dispose()` inside `useEffect` cleanup must cover Geometry, Material, Texture/traverse, and RenderTarget/Renderer resources".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 6. DPR cap (<= 2)
    let has_dpr_cap = evaluate_dpr_cap(&clean_source, &mut violations);

    // 7. Zero remote https:// / http:// / protocol-relative // texture/HDRI URLs (`EC-E15-01`)
    let has_remote_https_asset = has_remote_asset_url(&clean_source);
    if has_remote_https_asset {
        violations.push(CreativeQcViolation {
            code: "WEBGL_FORBIDDEN_REMOTE_ASSET_URL".to_string(),
            message: "Disallowed remote http(s):// or protocol-relative // texture, HDRI, or CDN URL in offline 3D/Shader module".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 8. `@media print` static poster/SVG fallback concealment
    let has_print_fallback = check_print_fallback_in_media_blocks(&clean_source);
    if !has_print_fallback {
        violations.push(CreativeQcViolation {
            code: "WEBGL_MISSING_PRINT_FALLBACK".to_string(),
            message: "3D/WebGL output must hide live canvas (`display: none`) and reveal static poster/SVG fallback strictly inside `@media print { ... }`"
                .to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 9. Concurrent `<Canvas>` count <= 2
    let canvas_count = canvas_tag_regex().find_iter(&clean_source).count();
    if canvas_count > MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES {
        violations.push(CreativeQcViolation {
            code: "WEBGL_CONCURRENT_CANVAS_CAP_EXCEEDED".to_string(),
            message: format!(
                "Found {canvas_count} `<Canvas>` elements; max concurrent WebGL contexts is {MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES}"
            ),
            severity: CreativeQcSeverity::Error,
        });
    }

    let passed = !violations
        .iter()
        .any(|v| v.severity == CreativeQcSeverity::Error);

    ThreeDShaderQcReport {
        passed,
        has_ssr_guard,
        has_lazy_suspense,
        has_webgl_availability_guard,
        has_context_lost_handler,
        has_deep_dispose,
        has_dpr_cap,
        has_print_fallback,
        canvas_count,
        has_remote_https_asset,
        violations,
    }
}

/// Combined helper running both `package.json` dependency pre-flight (`check_r3f_package_json_preflight`)
/// and source QC (`validate_3d_shader_source`) (`HIGH-04`).
pub fn validate_3d_shader_with_package_json(
    package_json: &str,
    source: &str,
) -> ThreeDShaderFullReport {
    let preflight = check_r3f_package_json_preflight(package_json);
    let source_qc = validate_3d_shader_source(source);
    let mut violations = preflight.violations.clone();
    violations.extend(source_qc.violations.clone());
    let passed = preflight.passed && source_qc.passed;
    ThreeDShaderFullReport {
        passed,
        preflight,
        source_qc,
        violations,
    }
}

/// Validates multi-pane Tournament/Preview WebGL context budgeting (`AC-04`, `BS-05`):
/// limits active `<Canvas>` WebGL panes to `<= 2` and requires static poster/SVG fallbacks on all inactive panes.
pub fn validate_tournament_webgl_pane_cap(panes: &[WebGlPaneSample]) -> WebGlMultiPaneReport {
    let mut violations = Vec::new();
    let active_webgl_count = panes.iter().filter(|p| p.active_webgl_canvas).count();

    if active_webgl_count > MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES {
        violations.push(CreativeQcViolation {
            code: "WEBGL_TOURNAMENT_CONTEXT_CAP_EXCEEDED".to_string(),
            message: format!(
                "Multi-pane Tournament mounted {active_webgl_count} active WebGL <Canvas> contexts; hard cap is {MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES}"
            ),
            severity: CreativeQcSeverity::Error,
        });
    }

    for pane in panes {
        if !pane.active_webgl_canvas && !pane.has_static_fallback {
            violations.push(CreativeQcViolation {
                code: "WEBGL_BACKGROUND_PANE_MISSING_STATIC_FALLBACK".to_string(),
                message: format!(
                    "Background Tournament pane '{}' without active WebGL context must render a static poster/SVG fallback",
                    pane.pane_id
                ),
                severity: CreativeQcSeverity::Error,
            });
        }
    }

    let passed = !violations
        .iter()
        .any(|v| v.severity == CreativeQcSeverity::Error);

    WebGlMultiPaneReport {
        passed,
        active_webgl_count,
        max_allowed: MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES,
        violations,
    }
}

fn check_sprite_scale_and_grid(
    clean_source: &str,
    violations: &mut Vec<CreativeQcViolation>,
) -> bool {
    let mut has_integer_scale = true;

    for cap in scale_fn_regex().captures_iter(clean_source) {
        let fn_name = cap[1].to_ascii_lowercase();
        let args_raw = &cap[2];
        let nums: Vec<f64> = signed_float_regex()
            .find_iter(args_raw)
            .filter_map(|m| m.as_str().parse::<f64>().ok())
            .collect();

        if fn_name == "matrix" || fn_name == "settransform" {
            if nums.len() >= 4 {
                let (a, b, c, d) = (nums[0], nums[1], nums[2], nums[3]);
                if !is_integer_value(a)
                    || a <= 0.0
                    || !is_integer_value(d)
                    || d <= 0.0
                    || b.abs() > 1e-6
                    || c.abs() > 1e-6
                {
                    has_integer_scale = false;
                    violations.push(CreativeQcViolation {
                        code: "SPRITE_NON_INTEGER_SCALE".to_string(),
                        message: format!(
                            "Pixel sprite {fn_name}({args_raw}) must use positive integer scales with zero skew"
                        ),
                        severity: CreativeQcSeverity::Error,
                    });
                }
            }
        } else {
            for val in nums {
                if !is_integer_value(val) || val <= 0.0 {
                    has_integer_scale = false;
                    violations.push(CreativeQcViolation {
                        code: "SPRITE_NON_INTEGER_SCALE".to_string(),
                        message: format!(
                            "Pixel sprite {fn_name}({val}) must use positive integer factors only"
                        ),
                        severity: CreativeQcSeverity::Error,
                    });
                }
            }
        }
    }

    for cap in svg_open_tag_regex().captures_iter(clean_source) {
        let attrs = &cap[1];
        if let Some(vb) = viewbox_attr_regex()
            .captures(attrs)
            .and_then(|c| c.get(1).or_else(|| c.get(2)))
            .map(|m| m.as_str().trim())
        {
            let tokens: Vec<&str> = vb
                .split(|c: char| c.is_whitespace() || c == ',')
                .filter(|s| !s.is_empty())
                .collect();
            let parsed: Vec<f64> = tokens
                .iter()
                .filter_map(|s| s.parse::<f64>().ok())
                .collect();
            let valid_int_grid = tokens.len() == 4
                && parsed.len() == 4
                && parsed[2] > 0.0
                && parsed[3] > 0.0
                && parsed.iter().all(|&n| is_integer_value(n));
            if !valid_int_grid {
                has_integer_scale = false;
                violations.push(CreativeQcViolation {
                    code: "SPRITE_NON_INTEGER_PIXEL_GRID".to_string(),
                    message: format!(
                        "Pixel SVG viewBox=\"{vb}\" must use positive integer pixel grid dimensions"
                    ),
                    severity: CreativeQcSeverity::Error,
                });
            }
        }
    }

    for svg_cap in svg_block_regex().captures_iter(clean_source) {
        let inner = &svg_cap[2];
        for child_cap in svg_child_tag_regex().captures_iter(inner) {
            let attrs = &child_cap[1];
            for attr_cap in svg_coord_attr_regex().captures_iter(attrs) {
                let attr_name = &attr_cap[1];
                let raw_val = attr_cap
                    .get(2)
                    .or_else(|| attr_cap.get(3))
                    .map(|m| m.as_str().trim())
                    .unwrap_or("");
                let numeric_str = raw_val
                    .strip_suffix("px")
                    .map(str::trim)
                    .unwrap_or(raw_val);
                if let Ok(num) = numeric_str.parse::<f64>() {
                    let is_size = attr_name.eq_ignore_ascii_case("width")
                        || attr_name.eq_ignore_ascii_case("height");
                    if !is_integer_value(num) || (is_size && num < 0.0) {
                        has_integer_scale = false;
                        violations.push(CreativeQcViolation {
                            code: "SPRITE_NON_INTEGER_PIXEL_GRID".to_string(),
                            message: format!(
                                "Pixel SVG child attribute {attr_name}=\"{raw_val}\" must be an integer coordinate/dimension"
                            ),
                            severity: CreativeQcSeverity::Error,
                        });
                    }
                }
            }
        }
    }

    has_integer_scale
}

fn has_smooth_easing_token(item: &str) -> bool {
    split_top_level_whitespace(item).into_iter().any(|raw_tok| {
        let tok = raw_tok.to_ascii_lowercase();
        matches!(
            tok.as_str(),
            "linear" | "ease" | "ease-in" | "ease-out" | "ease-in-out"
        ) || tok.starts_with("cubic-bezier(")
    })
}

fn check_sprite_step_motion(
    clean_source: &str,
    lower: &str,
    violations: &mut Vec<CreativeQcViolation>,
) -> bool {
    let mut has_animation_intent = lower.contains("@keyframes") || lower.contains("sprite-sheet");
    let mut missing_steps = false;
    let mut has_smooth_easing = false;

    for cap in css_animation_decl_regex().captures_iter(clean_source) {
        let decl_val = cap[1].trim();
        for item in split_top_level_commas(decl_val) {
            let trimmed = item.trim();
            if trimmed.is_empty() {
                continue;
            }
            let tokens_lower: Vec<String> = split_top_level_whitespace(trimmed)
                .into_iter()
                .map(|t| t.to_ascii_lowercase())
                .filter(|t| t != "!important")
                .collect();
            if tokens_lower.is_empty() || (tokens_lower.len() == 1 && tokens_lower[0] == "none") {
                continue;
            }
            has_animation_intent = true;
            if has_smooth_easing_token(trimmed) {
                has_smooth_easing = true;
            }
            if !steps_end_regex().is_match(trimmed) {
                missing_steps = true;
            }
        }
    }

    for cap in css_transition_decl_regex().captures_iter(clean_source) {
        let decl_val = cap[1].trim();
        for item in split_top_level_commas(decl_val) {
            let trimmed = item.trim();
            if trimmed.is_empty() {
                continue;
            }
            let tokens_lower: Vec<String> = split_top_level_whitespace(trimmed)
                .into_iter()
                .map(|t| t.to_ascii_lowercase())
                .filter(|t| t != "!important")
                .collect();
            if tokens_lower.is_empty() || (tokens_lower.len() == 1 && tokens_lower[0] == "none") {
                continue;
            }
            if has_smooth_easing_token(trimmed) || !steps_end_regex().is_match(trimmed) {
                has_smooth_easing = true;
            }
        }
    }

    for cap in web_anim_easing_regex().captures_iter(clean_source) {
        let easing_val = cap[1].trim();
        if !steps_end_regex().is_match(easing_val) {
            has_smooth_easing = true;
        }
    }

    let has_global_steps = steps_end_regex().is_match(clean_source);
    if (has_animation_intent && !has_global_steps) || missing_steps {
        violations.push(CreativeQcViolation {
            code: "SPRITE_MISSING_STEP_ANIMATION".to_string(),
            message: "Animated pixel sprite must use `steps(N, end)` frame timing".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }
    if has_smooth_easing {
        violations.push(CreativeQcViolation {
            code: "SPRITE_SMOOTH_EASING_FORBIDDEN".to_string(),
            message: "Animated pixel sprite must not use smooth interpolation (`linear`/`ease`/`cubic-bezier`/smooth `transition`/Web Animations `easing`); use `steps(N, end)`".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    (!has_animation_intent || has_global_steps) && !missing_steps && !has_smooth_easing
}

fn has_frame0_css_reset(compact_body: &str) -> bool {
    contains_css_decl(compact_body, "background-position:00")
        || contains_css_decl(compact_body, "background-position:00!important")
        || contains_css_decl(compact_body, "background-position:0px0px")
        || contains_css_decl(compact_body, "background-position:0px0px!important")
        || contains_css_decl(compact_body, "transform:none")
        || contains_css_decl(compact_body, "transform:none!important")
}

fn check_sprite_print_and_reduced_freeze(
    clean_source: &str,
    violations: &mut Vec<CreativeQcViolation>,
) -> bool {
    let mut print_bodies = Vec::new();
    let mut reduced_bodies = Vec::new();

    for (prelude, body) in extract_all_media_blocks(clean_source) {
        let (is_print, is_reduced) = classify_media_prelude(&prelude);
        if is_print || is_reduced {
            let compact = compact_lowercase_ws_stripped(&body);
            if is_print {
                print_bodies.push(compact.clone());
            }
            if is_reduced {
                reduced_bodies.push(compact);
            }
        }
    }

    let has_print = !print_bodies.is_empty();
    let has_reduced_motion = !reduced_bodies.is_empty();

    if !has_print {
        violations.push(CreativeQcViolation {
            code: "SPRITE_MISSING_PRINT_FREEZE".to_string(),
            message: "Pixel sprite must declare `@media print` frame-0 freeze rules".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }
    if !has_reduced_motion {
        violations.push(CreativeQcViolation {
            code: "SPRITE_MISSING_REDUCED_MOTION_FREEZE".to_string(),
            message: "Pixel sprite must declare `@media (prefers-reduced-motion: reduce)` frame-0 freeze rules".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    let print_joined = print_bodies.join(";");
    let reduced_joined = reduced_bodies.join(";");

    let print_ok = has_print
        && contains_css_decl(&print_joined, "animation:none!important")
        && has_frame0_css_reset(&print_joined);
    let reduced_ok = has_reduced_motion
        && contains_css_decl(&reduced_joined, "animation:none!important")
        && has_frame0_css_reset(&reduced_joined);

    if !(print_ok && reduced_ok) {
        violations.push(CreativeQcViolation {
            code: "SPRITE_MISSING_FRAME0_FREEZE_RULE".to_string(),
            message: "Pixel sprite `@media print` and `@media (prefers-reduced-motion: reduce)` blocks must both declare `animation: none !important` and a frame-0 reset (`background-position: 0 0` or `transform: none`)".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    print_ok && reduced_ok
}

/// Validates `sprite-pixel` outputs against `AC-02` and `AC-05` (`EC-E15-10`):
/// crisp `image-rendering: pixelated`/`crisp-edges` or SVG `shape-rendering="crispEdges"`,
/// `<canvas>` `ctx.imageSmoothingEnabled = false`, integer grid/scaling, `steps(N, end)` animation,
/// and `@media print` + `prefers-reduced-motion` frame-0 freeze.
pub fn validate_sprite_pixel_source(source: &str) -> SpritePixelQcReport {
    let clean_source = strip_js_and_css_comments(source);
    let lower = clean_source.to_ascii_lowercase();
    let mut violations = Vec::new();

    let uses_canvas =
        canvas_tag_regex().is_match(&clean_source) || get_context_2d_regex().is_match(&clean_source);
    let uses_svg = svg_open_tag_regex().is_match(&clean_source);

    // 1. Crisp pixelated rendering
    let has_css_pixelated = lower.contains("image-rendering: pixelated")
        || lower.contains("image-rendering:pixelated")
        || lower.contains("image-rendering: crisp-edges")
        || lower.contains("image-rendering:crisp-edges")
        || lower.contains("imagerendering: 'pixelated'")
        || lower.contains("imagerendering: \"pixelated\"")
        || lower.contains("imagerendering: 'crisp-edges'")
        || lower.contains("imagerendering: \"crisp-edges\"");
    let has_svg_crisp_edges = lower.contains("shape-rendering=\"crispedges\"")
        || lower.contains("shape-rendering='crispedges'")
        || lower.contains("shaperendering=\"crispedges\"")
        || lower.contains("shaperendering='crispedges'");
    let has_pixelated_rendering = has_css_pixelated || (uses_svg && has_svg_crisp_edges);

    if !has_pixelated_rendering {
        violations.push(CreativeQcViolation {
            code: "SPRITE_MISSING_PIXELATED_RENDERING".to_string(),
            message: "Pixel sprite must declare `image-rendering: pixelated`/`crisp-edges` or SVG `shape-rendering=\"crispEdges\"`".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    // 2. `<canvas>` smoothing lock (`ctx.imageSmoothingEnabled = false`)
    let mut smoothing_true = false;
    let mut smoothing_false = false;
    for cap in smoothing_regex().captures_iter(&clean_source) {
        if cap[1].eq_ignore_ascii_case("true") {
            smoothing_true = true;
        } else {
            smoothing_false = true;
        }
    }
    if smoothing_true {
        violations.push(CreativeQcViolation {
            code: "SPRITE_CANVAS_SMOOTHING_ENABLED".to_string(),
            message: "Pixel sprite <canvas> must never enable `imageSmoothingEnabled = true`"
                .to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }
    if uses_canvas && !smoothing_false {
        violations.push(CreativeQcViolation {
            code: "SPRITE_CANVAS_MISSING_SMOOTHING_LOCK".to_string(),
            message: "Pixel sprite using <canvas> must explicitly set `ctx.imageSmoothingEnabled = false`".to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }
    let has_canvas_smoothing_disabled = !smoothing_true && (!uses_canvas || smoothing_false);

    // 3. Integer scale & integer SVG pixel grid
    let has_integer_scale = check_sprite_scale_and_grid(&clean_source, &mut violations);

    // 4. Stepped animation (`steps(N, end)`) & reject smooth interpolation
    let has_step_animation = check_sprite_step_motion(&clean_source, &lower, &mut violations);

    // 5. `@media print` & `prefers-reduced-motion` frame-0 freeze (`AC-05`, `EC-E15-10`)
    let has_print_and_reduced_motion_frame0_freeze =
        check_sprite_print_and_reduced_freeze(&clean_source, &mut violations);

    // 6. Offline purity
    let has_remote_https_asset = has_remote_asset_url(&clean_source);
    if has_remote_https_asset {
        violations.push(CreativeQcViolation {
            code: "SPRITE_FORBIDDEN_REMOTE_URL".to_string(),
            message: "Disallowed remote http(s):// or protocol-relative // sprite asset URL in offline pixel pack"
                .to_string(),
            severity: CreativeQcSeverity::Error,
        });
    }

    let passed = !violations
        .iter()
        .any(|v| v.severity == CreativeQcSeverity::Error);

    SpritePixelQcReport {
        passed,
        uses_canvas,
        uses_svg,
        has_pixelated_rendering,
        has_canvas_smoothing_disabled,
        has_integer_scale,
        has_step_animation,
        has_print_and_reduced_motion_frame0_freeze,
        has_remote_https_asset,
        violations,
    }
}
