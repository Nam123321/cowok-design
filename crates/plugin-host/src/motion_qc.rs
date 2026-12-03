//! Deterministic QC & offline CSP validator for Story 15.3 (`motion-hyperframes` JIT pack).
//! Enforces:
//! - Offline-only CSP purity (rejects `<script>`, `on*`, `javascript:`, `<foreignObject>`,
//!   `data:image/svg+xml`, external CDN tags, remote `https://` / non-W3C `http://` / protocol-relative `//` URLs).
//! - GPU-composited `60fps` animation/transition allowlist (`transform`, `opacity`,
//!   `stroke-dashoffset`, `clip-path`, `filter` (+ `none` for transitions); rejects layout/paint properties and `all`).
//! - Unified `@media (prefers-reduced-motion: reduce)` and `@media print` `!important` freeze rules
//!   (`opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;`),
//!   including comma-combined `@media` queries, strictly inside balanced `@media` blocks.
//! - Keyboard-accessible HyperFrames scrubber & replay controls (`role="slider"` with full ARIA + `tabindex="0"` or `<input type="range">`, `<button>`).
//! - Host-managed runtime controller checks delegated to `security_scanner::scan_external_script_security`
//!   plus checks for `beforeprint` inline-opacity reveal, `visibilitychange` + `document.hidden`
//!   `requestAnimationFrame` pause, `matchMedia(...).addEventListener('change', ...)` reduced-motion guard,
//!   and keyboard scrubber handlers (`' '` / `code === 'Space'`, `Enter`, `ArrowLeft`, `ArrowRight`, `Home`, `End`).

// @story 15.3
// @implements AC-03, AC-04, AC-05

use crate::genui_guard::decode_html_entities;
use crate::repackager::security_scanner::{scan_external_script_security, RepackageSecurityError};
use html_forge::export_bundler::{check_export_interactive_contracts, COWOK_PARITY_MOTION_KINDS};
use html_forge::{sanitize_html_with_profile, SanitizeProfile};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

/// Canonical GPU-composited `60fps` CSS + `prefers-reduced-motion` + `@media print` freeze contract
/// for `motion-hyperframes` showcase & storyboard blocks.
pub const CANONICAL_MOTION_PRINT_AND_REDUCED_CSS: &str = r#"
.hf-stage { box-sizing: border-box; width: min(100%, 720px); max-width: 100%; font-variant-numeric: tabular-nums; }
.hf-stage svg { display: block; width: 100%; max-width: 100%; height: auto; }
.hf-scene { transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease; will-change: transform, opacity; }
.hf-beam { stroke-dasharray: 12 8; animation: hfBeamFlow 1.6s linear infinite; }
@keyframes hfBeamFlow { from { stroke-dashoffset: 40; opacity: 0.72; } to { stroke-dashoffset: 0; opacity: 1; } }
@media (max-width: 900px) {
  .hf-stage { width: 100%; max-width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .hf-stage, .hf-scene, .hf-beam, .hf-card, .hf-controls, [data-hf-reveal] {
    opacity: 1 !important;
    transform: none !important;
    transition: none !important;
    animation: none !important;
  }
}
@media print {
  .hf-stage, .hf-scene, .hf-beam, .hf-card, .hf-controls, [data-hf-reveal] {
    opacity: 1 !important;
    transform: none !important;
    transition: none !important;
    animation: none !important;
  }
  .hf-particles, .hf-ambient-glow {
    display: none !important;
  }
}
"#;

pub const GPU_COMPOSITED_PROPERTIES: &[&str] = &[
    "transform",
    "opacity",
    "stroke-dashoffset",
    "clip-path",
    "filter",
];

pub const LAYOUT_THRASHING_ANIMATED_PROPERTIES: &[&str] = &[
    "width",
    "height",
    "min-width",
    "max-width",
    "min-height",
    "max-height",
    "top",
    "left",
    "right",
    "bottom",
    "margin",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "padding",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "border-width",
    "font-size",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MotionQcSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionQcViolation {
    pub code: String,
    pub message: String,
    pub severity: MotionQcSeverity,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionQcReport {
    pub passed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sanitized_html: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sanitized_sha256: Option<String>,
    pub has_prefers_reduced_motion: bool,
    pub has_media_print_freeze: bool,
    pub has_keyboard_scrubber_controls: bool,
    pub gpu_composited_only: bool,
    pub violations: Vec<MotionQcViolation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionRuntimeReport {
    pub passed: bool,
    pub has_beforeprint_reveal: bool,
    pub has_raf_visibility_pause: bool,
    pub has_raf_reduced_motion_guard: bool,
    pub has_keyboard_scrubber_handlers: bool,
    pub violations: Vec<MotionQcViolation>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MotionFrameSample {
    pub selector: String,
    pub computed_opacity: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_opacity: Option<f64>,
    pub animation_play_state: String,
    pub transition_duration_ms: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub computed_transform: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub particle_visible: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RafRuntimeStateSample {
    pub document_hidden: bool,
    pub reduced_motion: bool,
    pub raf_active: bool,
}

fn script_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<\s*/?\s*script\b").expect("valid script tag regex"))
}

fn foreign_object_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)<\s*/?\s*foreignobject\b").expect("valid foreignObject regex")
    })
}

fn open_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)<\s*[a-z][a-z0-9:-]*\b[^>]*>").expect("valid open tag regex")
    })
}

fn button_element_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)<\s*button\b([^>]*)>(.*?)</\s*button\s*>")
            .expect("valid button element regex")
    })
}

fn replay_word_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\b(?:re)?play\b").expect("valid replay word regex"))
}

fn hf_action_replay_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\bdata-hf-action\s*=\s*(?:"replay"|'replay')"#)
            .expect("valid data-hf-action replay regex")
    })
}

fn slider_role_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\brole\s*=\s*(?:"slider"|'slider')"#).expect("valid role=slider regex")
    })
}

fn slider_tabindex_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\btabindex\s*=\s*(?:"0"|'0')"#).expect("valid tabindex=0 regex")
    })
}

fn aria_valuemin_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\baria-valuemin\s*=\s*(?:"[^"\s][^"]*"|'[^'\s][^']*')"#)
            .expect("valid aria-valuemin regex")
    })
}

fn aria_valuemax_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\baria-valuemax\s*=\s*(?:"[^"\s][^"]*"|'[^'\s][^']*')"#)
            .expect("valid aria-valuemax regex")
    })
}

fn aria_valuenow_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\baria-valuenow\s*=\s*(?:"[^"\s][^"]*"|'[^'\s][^']*')"#)
            .expect("valid aria-valuenow regex")
    })
}

fn aria_label_or_labelledby_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\b(?:aria-label|aria-labelledby)\s*=\s*(?:"[^"\s][^"]*"|'[^'\s][^']*')"#)
            .expect("valid aria-label regex")
    })
}

fn css_import_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?is)@import\s*(?:url\s*\(|["'])"#).expect("valid css @import regex")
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

fn protocol_relative_html_css_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(?:(?:src|href|action|poster|xlink:href)\s*=\s*["']\s*//|url\s*\(\s*["']?\s*//)"#,
        )
        .expect("valid protocol-relative html/css regex")
    })
}

fn transition_decl_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?is)(?:^|[\s{;"'])(?:-(?:webkit|moz|o)-)?(transition|transition-property)\s*:\s*([^;}{"']+)"#,
        )
        .expect("valid transition decl regex")
    })
}

fn css_time_token_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^-?(?:\d+\.\d*|\.\d+|\d+)m?s$").expect("valid css time token regex")
    })
}

fn keyframes_header_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?is)@(?:-(?:webkit|moz|o)-)?keyframes\s+(?:"[^"]+"|'[^']+'|[a-z0-9_-]+)\s*\{"#,
        )
        .expect("valid keyframes regex")
    })
}

fn css_prop_name_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)(?:^|[{;])\s*([a-z-]+)\s*:").expect("valid css property regex")
    })
}

fn eval_or_dynamic_js_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?is)(?:\beval\s*\(|\bnew\s+Function\s*\(|document\.write\s*\(|\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(|\bimport\s*\(|\b(?:setTimeout|setInterval)\s*\(\s*(?:['"`]|new\s+String))"#,
        )
        .expect("valid dynamic js regex")
    })
}

fn runtime_network_api_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(?:\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bnavigator\s*\.\s*sendBeacon\b)")
            .expect("valid runtime network api regex")
    })
}

fn protocol_relative_js_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)['"`]\s*//[^\s'"`]"#).expect("valid protocol-relative js regex")
    })
}

fn media_change_listener_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?is)(?:\baddEventListener\s*\(\s*['"`]change['"`]|\.onchange\s*=)"#)
            .expect("valid media query change listener regex")
    })
}

fn broken_space_key_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(?:\bkey\s*(?:===?|!==?)\s*['"`]space['"`]|['"`]space['"`]\s*(?:===?|!==?)\s*(?:[a-z_$][\w$]*\.)?key\b)"#,
        )
        .expect("valid broken space key regex")
    })
}

fn code_space_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(?:\bcode\s*(?:===?|!==?)\s*['"`]space['"`]|['"`]space['"`]\s*(?:===?|!==?)\s*(?:[a-z_$][\w$]*\.)?code\b)"#,
        )
        .expect("valid code space regex")
    })
}

fn has_quoted_key_literal(js: &str, key_name: &str) -> bool {
    let single = format!("'{key_name}'");
    let double = format!("\"{key_name}\"");
    let backtick = format!("`{key_name}`");
    js.contains(&single) || js.contains(&double) || js.contains(&backtick)
}

fn compact_lowercase_ws_stripped(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .collect::<String>()
        .to_ascii_lowercase()
}

fn strip_css_comments(input: &str) -> String {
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
        if b == b'\'' || b == b'"' {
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
            i = if i + 1 < bytes.len() {
                i + 2
            } else {
                bytes.len()
            };
            last_copied = i;
            continue;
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

fn strip_js_comments(input: &str) -> String {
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
            i = if i + 1 < bytes.len() {
                i + 2
            } else {
                bytes.len()
            };
            last_copied = i;
            continue;
        }
        if b == b'/'
            && i + 1 < bytes.len()
            && bytes[i + 1] == b'/'
            && (i == 0 || bytes[i - 1] != b':')
        {
            out.push_str(&input[last_copied..i]);
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            last_copied = i;
            continue;
        }
        i += 1;
    }
    out.push_str(&input[last_copied..]);
    out
}

fn fold_js_string_concats(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if (c == '\'' || c == '"' || c == '`') && i + 1 < chars.len() {
            let mut j = i + 1;
            while j < chars.len() && matches!(chars[j], ' ' | '\t' | '\n' | '\r') {
                j += 1;
            }
            if j < chars.len() && chars[j] == '+' {
                j += 1;
                while j < chars.len() && matches!(chars[j], ' ' | '\t' | '\n' | '\r') {
                    j += 1;
                }
                if j < chars.len() && matches!(chars[j], '\'' | '"' | '`') {
                    i = j + 1;
                    continue;
                }
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

fn split_top_level_commas(input: &str) -> Vec<&str> {
    let bytes = input.as_bytes();
    let mut items = Vec::new();
    let mut start = 0usize;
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
        } else {
            match b {
                b'\'' | b'"' => quote = Some(b),
                b'(' => paren_depth += 1,
                b')' => paren_depth = paren_depth.saturating_sub(1),
                b',' if paren_depth == 0 => {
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

fn is_css_timing_token(tok: &str) -> bool {
    matches!(
        tok,
        "ease" | "ease-in" | "ease-out" | "ease-in-out" | "linear" | "step-start" | "step-end"
    ) || tok.starts_with("cubic-bezier(")
        || tok.starts_with("steps(")
        || tok.starts_with("linear(")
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
                let mut depth = 0usize;
                let mut k = brace_idx;
                let mut b_quote: Option<u8> = None;
                let mut close_brace = None;
                while k < bytes.len() {
                    let bb = bytes[k];
                    if let Some(q) = b_quote {
                        if bb == b'\\' && k + 1 < bytes.len() {
                            k += 2;
                            continue;
                        }
                        if bb == q {
                            b_quote = None;
                        }
                    } else if bb == b'\'' || bb == b'"' {
                        b_quote = Some(bb);
                    } else if bb == b'{' {
                        depth += 1;
                    } else if bb == b'}' {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            close_brace = Some(k);
                            break;
                        }
                    }
                    k += 1;
                }
                if let Some(end_idx) = close_brace {
                    blocks.push((
                        input[prelude_start..brace_idx].to_string(),
                        input[brace_idx + 1..end_idx].to_string(),
                    ));
                    i = end_idx + 1;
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

#[derive(Debug, Clone)]
struct ScannedMotionAttr {
    name_lower: String,
    has_value: bool,
    decoded_value: String,
}

#[derive(Debug, Clone)]
struct ScannedMotionTag {
    tag_lower: String,
    is_closing: bool,
    attrs: Vec<ScannedMotionAttr>,
}

fn find_tag_end_quote_aware(html: &str, lt_pos: usize) -> Option<usize> {
    let bytes = html.as_bytes();
    let mut i = lt_pos + 1;
    let mut in_quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = in_quote {
            if b == q {
                in_quote = None;
            }
        } else if b == b'"' || b == b'\'' {
            in_quote = Some(b);
        } else if b == b'>' {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn parse_tag_attrs_quote_aware(attr_slice: &str) -> Vec<ScannedMotionAttr> {
    let bytes = attr_slice.as_bytes();
    let mut attrs = Vec::new();
    let mut p = 0usize;

    while p < bytes.len() {
        while p < bytes.len() && (bytes[p].is_ascii_whitespace() || bytes[p] == b'/') {
            p += 1;
        }
        if p >= bytes.len() {
            break;
        }
        let name_start = p;
        while p < bytes.len()
            && !bytes[p].is_ascii_whitespace()
            && bytes[p] != b'='
            && bytes[p] != b'/'
        {
            p += 1;
        }
        if p == name_start {
            p += 1;
            continue;
        }
        let raw_name = &attr_slice[name_start..p];
        let name_lower = decode_html_entities(raw_name).to_ascii_lowercase();

        let mut scan = p;
        while scan < bytes.len() && bytes[scan].is_ascii_whitespace() {
            scan += 1;
        }
        let (has_value, raw_value, next_pos) = if scan < bytes.len() && bytes[scan] == b'=' {
            scan += 1;
            while scan < bytes.len() && bytes[scan].is_ascii_whitespace() {
                scan += 1;
            }
            if scan < bytes.len() && (bytes[scan] == b'"' || bytes[scan] == b'\'') {
                let q = bytes[scan];
                let v_start = scan + 1;
                scan += 1;
                while scan < bytes.len() && bytes[scan] != q {
                    scan += 1;
                }
                let val = &attr_slice[v_start..scan];
                if scan < bytes.len() {
                    scan += 1;
                }
                (true, val, scan)
            } else {
                let v_start = scan;
                while scan < bytes.len() && !bytes[scan].is_ascii_whitespace() {
                    scan += 1;
                }
                (true, &attr_slice[v_start..scan], scan)
            }
        } else {
            (false, "", p)
        };

        attrs.push(ScannedMotionAttr {
            name_lower,
            has_value,
            decoded_value: decode_html_entities(raw_value),
        });
        p = next_pos;
    }

    attrs
}

fn scan_tags_quote_aware(html: &str) -> Vec<ScannedMotionTag> {
    let bytes = html.as_bytes();
    let lower = html.to_ascii_lowercase();
    let mut tags = Vec::new();
    let mut i = 0usize;

    while i < bytes.len() {
        let Some(rel_lt) = html[i..].find('<') else {
            break;
        };
        let pos = i + rel_lt;
        if lower[pos..].starts_with("<!--") {
            if let Some(end_c) = lower[pos + 4..].find("-->") {
                i = pos + 4 + end_c + 3;
                continue;
            }
        }

        let mut cursor = pos + 1;
        let is_closing = bytes.get(cursor).copied() == Some(b'/');
        if is_closing {
            cursor += 1;
        }
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if !matches!(bytes.get(cursor).copied(), Some(b) if b.is_ascii_alphabetic()) {
            i = pos + 1;
            continue;
        }

        let tag_end = find_tag_end_quote_aware(html, pos).unwrap_or(bytes.len());
        let mut name_end = cursor;
        while name_end < tag_end
            && (bytes[name_end].is_ascii_alphanumeric() || matches!(bytes[name_end], b'-' | b':'))
        {
            name_end += 1;
        }
        let tag_lower = lower[cursor..name_end].to_string();
        let raw_attr_slice = if name_end < tag_end {
            &html[name_end..tag_end]
        } else {
            ""
        };
        let attrs = if is_closing {
            Vec::new()
        } else {
            parse_tag_attrs_quote_aware(raw_attr_slice)
        };

        tags.push(ScannedMotionTag {
            tag_lower: tag_lower.clone(),
            is_closing,
            attrs,
        });

        if !is_closing && tag_lower == "style" && tag_end < bytes.len() {
            if let Some(close_rel) = lower[tag_end + 1..].find("</style") {
                i = tag_end + 1 + close_rel;
                continue;
            }
        }

        i = if tag_end < bytes.len() {
            tag_end + 1
        } else {
            bytes.len()
        };
    }

    tags
}

fn is_event_handler_attr(attr_name_lower: &str) -> bool {
    let bytes = attr_name_lower.as_bytes();
    bytes.len() > 2
        && bytes[0] == b'o'
        && bytes[1] == b'n'
        && bytes[2].is_ascii_alphabetic()
        && bytes[3..]
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_')
}

fn push_unique_motion_violation(
    violations: &mut Vec<MotionQcViolation>,
    code: &str,
    message: impl Into<String>,
) {
    if !violations.iter().any(|v| v.code == code) {
        violations.push(MotionQcViolation {
            code: code.to_string(),
            message: message.into(),
            severity: MotionQcSeverity::Error,
        });
    }
}

fn scan_offline_csp_violations(raw: &str, violations: &mut Vec<MotionQcViolation>) {
    let decoded = decode_html_entities(raw);
    let compact_raw = compact_lowercase_ws_stripped(raw);
    let compact_decoded = compact_lowercase_ws_stripped(&decoded);
    let raw_tags = scan_tags_quote_aware(raw);
    let decoded_tags = scan_tags_quote_aware(&decoded);

    if script_tag_regex().is_match(raw)
        || script_tag_regex().is_match(&decoded)
        || raw_tags
            .iter()
            .chain(decoded_tags.iter())
            .any(|t| t.tag_lower == "script")
    {
        push_unique_motion_violation(
            violations,
            "MOTION_FORBIDDEN_SCRIPT",
            "Disallowed <script> element in motion-hyperframes HTML output",
        );
    }

    if foreign_object_regex().is_match(raw)
        || foreign_object_regex().is_match(&decoded)
        || raw_tags
            .iter()
            .chain(decoded_tags.iter())
            .any(|t| t.tag_lower == "foreignobject")
    {
        push_unique_motion_violation(
            violations,
            "MOTION_FORBIDDEN_FOREIGN_OBJECT",
            "Disallowed <foreignObject> element in SVG choreography output",
        );
    }

    for tag in raw_tags.iter().chain(decoded_tags.iter()) {
        if tag.is_closing {
            continue;
        }
        for attr in &tag.attrs {
            if is_event_handler_attr(&attr.name_lower) && attr.has_value {
                push_unique_motion_violation(
                    violations,
                    "MOTION_FORBIDDEN_EVENT_HANDLER",
                    "Disallowed inline on* event handler attribute in motion HTML",
                );
            }
            if (tag.tag_lower == "script" && attr.name_lower == "src")
                || (tag.tag_lower == "link" && attr.name_lower == "href")
            {
                push_unique_motion_violation(
                    violations,
                    "MOTION_FORBIDDEN_EXTERNAL_CDN",
                    "Disallowed external CDN <script src>, <link href>, or @import",
                );
            }
            let val_compact = compact_lowercase_ws_stripped(&attr.decoded_value);
            if val_compact.contains("javascript:") {
                push_unique_motion_violation(
                    violations,
                    "MOTION_FORBIDDEN_JAVASCRIPT_URI",
                    "Disallowed javascript: URI scheme in motion-hyperframes output",
                );
            }
            if val_compact.contains("data:image/svg+xml") {
                push_unique_motion_violation(
                    violations,
                    "MOTION_FORBIDDEN_DATA_SVG_URI",
                    "Disallowed data:image/svg+xml URI in motion-hyperframes output",
                );
            }
        }
    }

    if compact_raw.contains("javascript:") || compact_decoded.contains("javascript:") {
        push_unique_motion_violation(
            violations,
            "MOTION_FORBIDDEN_JAVASCRIPT_URI",
            "Disallowed javascript: URI scheme in motion-hyperframes output",
        );
    }

    if compact_raw.contains("data:image/svg+xml") || compact_decoded.contains("data:image/svg+xml")
    {
        push_unique_motion_violation(
            violations,
            "MOTION_FORBIDDEN_DATA_SVG_URI",
            "Disallowed data:image/svg+xml URI in motion-hyperframes output",
        );
    }

    if css_import_regex().is_match(raw) || css_import_regex().is_match(&decoded) {
        push_unique_motion_violation(
            violations,
            "MOTION_FORBIDDEN_EXTERNAL_CDN",
            "Disallowed external CDN <script src>, <link href>, or @import",
        );
    }

    if compact_raw.contains("https://") || compact_decoded.contains("https://") {
        push_unique_motion_violation(
            violations,
            "MOTION_FORBIDDEN_REMOTE_URL",
            "Disallowed remote https:// URL in offline motion-hyperframes output",
        );
    } else {
        let scrubbed_raw = xmlns_w3c_attr_regex().replace_all(raw, "");
        let scrubbed_decoded = xmlns_w3c_attr_regex().replace_all(&decoded, "");
        if compact_lowercase_ws_stripped(&scrubbed_raw).contains("http://")
            || compact_lowercase_ws_stripped(&scrubbed_decoded).contains("http://")
            || protocol_relative_html_css_regex().is_match(raw)
            || protocol_relative_html_css_regex().is_match(&decoded)
        {
            push_unique_motion_violation(
                violations,
                "MOTION_FORBIDDEN_REMOTE_URL",
                "Disallowed remote http:// or protocol-relative // URL in offline motion-hyperframes output",
            );
        }
    }
}

/// Checks `@keyframes` and `transition` declarations so only GPU-composited properties
/// (`transform`, `opacity`, `stroke-dashoffset`, `clip-path`, `filter`) are animated (`AC-03`).
pub fn check_gpu_composited_motion(html_or_css: &str) -> Result<(), Vec<MotionQcViolation>> {
    let clean = strip_css_comments(html_or_css);
    let mut violations = Vec::new();

    // 1. Inspect `transition` / `transition-property` declarations using a paren-depth-aware tokenizer
    for cap in transition_decl_regex().captures_iter(&clean) {
        let is_prop_only = cap[1].eq_ignore_ascii_case("transition-property");
        let value = cap[2].trim();
        for segment in split_top_level_commas(value) {
            let trimmed = segment.trim();
            if trimmed.is_empty() {
                continue;
            }
            let tokens: Vec<String> = split_top_level_whitespace(trimmed)
                .into_iter()
                .map(|t| t.to_ascii_lowercase())
                .filter(|t| t != "!important")
                .collect();
            if tokens.is_empty() {
                continue;
            }

            if is_prop_only {
                for tok in &tokens {
                    if tok != "none" && !GPU_COMPOSITED_PROPERTIES.contains(&tok.as_str()) {
                        violations.push(MotionQcViolation {
                            code: "MOTION_NON_GPU_TRANSITION_PROPERTY".to_string(),
                            message: format!(
                                "transition-property `{tok}` is not in GPU-composited allowlist (`transform`, `opacity`, `stroke-dashoffset`, `clip-path`, `filter`)"
                            ),
                            severity: MotionQcSeverity::Error,
                        });
                    }
                }
                continue;
            }

            let mut found_property_token = false;
            for tok in &tokens {
                if css_time_token_regex().is_match(tok)
                    || is_css_timing_token(tok)
                    || tok == "normal"
                    || tok == "allow-discrete"
                {
                    continue;
                }
                found_property_token = true;
                if tok == "none" {
                    continue;
                }
                if tok == "all" {
                    violations.push(MotionQcViolation {
                        code: "MOTION_NON_GPU_TRANSITION_PROPERTY".to_string(),
                        message: "Disallowed `transition: all`; list GPU-composited properties (`transform`, `opacity`) explicitly".to_string(),
                        severity: MotionQcSeverity::Error,
                    });
                } else if !GPU_COMPOSITED_PROPERTIES.contains(&tok.as_str()) {
                    violations.push(MotionQcViolation {
                        code: "MOTION_NON_GPU_TRANSITION_PROPERTY".to_string(),
                        message: format!(
                            "Transitioning non-GPU property `{tok}` violates 60fps GPU-composited allowlist"
                        ),
                        severity: MotionQcSeverity::Error,
                    });
                }
            }

            if !found_property_token {
                violations.push(MotionQcViolation {
                    code: "MOTION_NON_GPU_TRANSITION_PROPERTY".to_string(),
                    message: "Implicit `transition` without an explicit GPU-composited property defaults to `all` and violates 60fps rule".to_string(),
                    severity: MotionQcSeverity::Error,
                });
            }
        }
    }

    // 2. Inspect `@keyframes` bodies (supporting -webkit-/-moz-/-o- and quoted names)
    for m in keyframes_header_regex().find_iter(&clean) {
        let brace_pos = m.end() - 1;
        let tail = &clean[brace_pos..];
        let mut depth = 0usize;
        let mut end_rel = None;
        for (idx, ch) in tail.char_indices() {
            if ch == '{' {
                depth += 1;
            } else if ch == '}' {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    end_rel = Some(idx);
                    break;
                }
            }
        }
        if let Some(end_idx) = end_rel {
            let body = &tail[1..end_idx];
            for prop_cap in css_prop_name_regex().captures_iter(body) {
                let prop = prop_cap[1].trim().to_ascii_lowercase();
                if !GPU_COMPOSITED_PROPERTIES.contains(&prop.as_str()) {
                    violations.push(MotionQcViolation {
                        code: "MOTION_NON_GPU_KEYFRAME_PROPERTY".to_string(),
                        message: format!(
                            "@keyframes animating property `{prop}` violates 60fps GPU-composited allowlist"
                        ),
                        severity: MotionQcSeverity::Error,
                    });
                }
            }
        }
    }

    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

/// Verifies unified `@media (prefers-reduced-motion: reduce)` and `@media print` freeze rules
/// (`opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;`)
/// (`AC-04`, `EC-E15-07`, `BS-04`).
pub fn check_motion_print_and_reduced_freeze_contract(
    html_or_css: &str,
) -> Result<(), Vec<MotionQcViolation>> {
    let clean = strip_css_comments(html_or_css);
    let mut reduced_bodies = Vec::new();
    let mut print_bodies = Vec::new();

    for (prelude, body) in extract_all_media_blocks(&clean) {
        let (is_print, is_reduced) = classify_media_prelude(&prelude);
        if is_print || is_reduced {
            let compact = compact_lowercase_ws_stripped(&body);
            if is_reduced {
                reduced_bodies.push(compact.clone());
            }
            if is_print {
                print_bodies.push(compact);
            }
        }
    }

    let mut violations = Vec::new();

    if reduced_bodies.is_empty() {
        violations.push(MotionQcViolation {
            code: "MOTION_MISSING_PREFERS_REDUCED_MOTION".to_string(),
            message: "Missing `@media (prefers-reduced-motion: reduce) { ... }` freeze rule"
                .to_string(),
            severity: MotionQcSeverity::Error,
        });
    } else {
        let joined = reduced_bodies.join(";");
        for (needle, code, label) in [
            (
                "opacity:1!important",
                "MOTION_REDUCED_MISSING_OPACITY_FREEZE",
                "opacity: 1 !important",
            ),
            (
                "transform:none!important",
                "MOTION_REDUCED_MISSING_TRANSFORM_FREEZE",
                "transform: none !important",
            ),
            (
                "transition:none!important",
                "MOTION_REDUCED_MISSING_TRANSITION_FREEZE",
                "transition: none !important",
            ),
            (
                "animation:none!important",
                "MOTION_REDUCED_MISSING_ANIMATION_FREEZE",
                "animation: none !important",
            ),
        ] {
            if !contains_css_decl(&joined, needle) {
                violations.push(MotionQcViolation {
                    code: code.to_string(),
                    message: format!(
                        "@media (prefers-reduced-motion: reduce) must declare `{label}`"
                    ),
                    severity: MotionQcSeverity::Error,
                });
            }
        }
    }

    if print_bodies.is_empty() {
        violations.push(MotionQcViolation {
            code: "MOTION_PRINT_MISSING_MEDIA_BLOCK".to_string(),
            message: "Missing `@media print { ... }` freeze rule for PDF/PPTX export".to_string(),
            severity: MotionQcSeverity::Error,
        });
    } else {
        let joined = print_bodies.join(";");
        for (needle, code, label) in [
            (
                "opacity:1!important",
                "MOTION_PRINT_MISSING_OPACITY_FREEZE",
                "opacity: 1 !important",
            ),
            (
                "transform:none!important",
                "MOTION_PRINT_MISSING_TRANSFORM_FREEZE",
                "transform: none !important",
            ),
            (
                "transition:none!important",
                "MOTION_PRINT_MISSING_TRANSITION_FREEZE",
                "transition: none !important",
            ),
            (
                "animation:none!important",
                "MOTION_PRINT_MISSING_ANIMATION_FREEZE",
                "animation: none !important",
            ),
        ] {
            if !contains_css_decl(&joined, needle) {
                violations.push(MotionQcViolation {
                    code: code.to_string(),
                    message: format!("@media print must declare `{label}`"),
                    severity: MotionQcSeverity::Error,
                });
            }
        }
    }

    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

/// Checks presence of direct replay/play button and keyboard-accessible HyperFrames timeline scrubber
/// (`role="slider"` + `tabindex="0"` + `aria-valuemin` + `aria-valuemax` + `aria-valuenow` + `aria-label`/`aria-labelledby`, OR `<input type="range">`) (`AC-03`, `AC-05`).
pub fn check_hyperframes_scrubber_controls(html: &str) -> Result<(), Vec<MotionQcViolation>> {
    let mut violations = Vec::new();

    let has_replay_button = button_element_regex().captures_iter(html).any(|cap| {
        let attrs = &cap[1];
        let inner = &cap[2];
        hf_action_replay_regex().is_match(attrs)
            || replay_word_regex().is_match(attrs)
            || replay_word_regex().is_match(inner)
    }) || open_tag_regex().find_iter(html).any(|m| {
        let tag = m.as_str();
        tag.to_ascii_lowercase().starts_with("<button")
            && (hf_action_replay_regex().is_match(tag) || replay_word_regex().is_match(tag))
    });
    if !has_replay_button {
        violations.push(MotionQcViolation {
            code: "MOTION_MISSING_REPLAY_BUTTON".to_string(),
            message: "Motion/HyperFrames showcase must provide a direct replay/play <button>"
                .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    let has_range_input = open_tag_regex().find_iter(html).any(|m| {
        let tag = m.as_str().to_ascii_lowercase();
        tag.starts_with("<input")
            && (tag.contains("type=\"range\"") || tag.contains("type='range'"))
    });
    let has_aria_slider = open_tag_regex().find_iter(html).any(|m| {
        let tag = m.as_str();
        slider_role_regex().is_match(tag)
            && slider_tabindex_regex().is_match(tag)
            && aria_valuemin_regex().is_match(tag)
            && aria_valuemax_regex().is_match(tag)
            && aria_valuenow_regex().is_match(tag)
            && aria_label_or_labelledby_regex().is_match(tag)
    });

    if !has_range_input && !has_aria_slider {
        violations.push(MotionQcViolation {
            code: "MOTION_MISSING_ACCESSIBLE_SCRUBBER".to_string(),
            message: "HyperFrames storyboard must expose a keyboard-accessible scrubber (`<input type=\"range\">` or `role=\"slider\" tabindex=\"0\" aria-valuemin aria-valuemax aria-valuenow aria-label/aria-labelledby`)"
                .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

/// Validates and sanitizes an HTML/CSS/SVG `motion-hyperframes` fragment via offline CSP checks,
/// `html_forge::sanitize_html_with_profile(SanitizeProfile::AppPreview)`, GPU-composited motion rules,
/// `@media print` / `prefers-reduced-motion` freeze rules, and optional HyperFrames scrubber controls.
pub fn validate_and_sanitize_motion_html(
    raw_html: &str,
    require_motion_contracts: bool,
) -> MotionQcReport {
    let mut violations = Vec::new();
    scan_offline_csp_violations(raw_html, &mut violations);

    let (sanitized_html, sanitized_sha256) = if violations.is_empty() {
        match sanitize_html_with_profile(raw_html, SanitizeProfile::AppPreview) {
            Ok((clean, sha)) => {
                scan_offline_csp_violations(&clean, &mut violations);
                (Some(clean), Some(sha))
            }
            Err(err) => {
                violations.push(MotionQcViolation {
                    code: "MOTION_HTML_FORGE_REJECTED".to_string(),
                    message: format!("html_forge rejected motion fragment: {err}"),
                    severity: MotionQcSeverity::Error,
                });
                (None, None)
            }
        }
    } else {
        (None, None)
    };

    let inspect_target = sanitized_html.as_deref().unwrap_or(raw_html);

    let gpu_res = check_gpu_composited_motion(inspect_target);
    let gpu_composited_only = gpu_res.is_ok();
    if let Err(v) = gpu_res {
        violations.extend(v);
    }

    let freeze_res = check_motion_print_and_reduced_freeze_contract(inspect_target);
    let (has_prefers_reduced_motion, has_media_print_freeze) = match &freeze_res {
        Ok(()) => (true, true),
        Err(v) => (
            !v.iter().any(|x| {
                x.code == "MOTION_MISSING_PREFERS_REDUCED_MOTION"
                    || x.code.starts_with("MOTION_REDUCED_")
            }),
            !v.iter().any(|x| x.code.starts_with("MOTION_PRINT_")),
        ),
    };
    if require_motion_contracts {
        if let Err(v) = freeze_res {
            violations.extend(v);
        }
    }

    let scrubber_res = check_hyperframes_scrubber_controls(inspect_target);
    let has_keyboard_scrubber_controls = scrubber_res.is_ok();
    if require_motion_contracts {
        if let Err(v) = scrubber_res {
            violations.extend(v);
        }
    }

    let passed = !violations
        .iter()
        .any(|v| v.severity == MotionQcSeverity::Error);

    MotionQcReport {
        passed,
        sanitized_html: if passed { sanitized_html } else { None },
        sanitized_sha256: if passed { sanitized_sha256 } else { None },
        has_prefers_reduced_motion,
        has_media_print_freeze,
        has_keyboard_scrubber_controls,
        gpu_composited_only,
        violations,
    }
}

/// Strict helper for `motion-hyperframes` storyboard/showcase outputs: requires clean offline
/// sanitization, GPU-composited animations, reduced-motion + `@media print` freeze CSS, and
/// accessible scrubber + replay controls.
pub fn sanitize_motion_storyboard_html(
    raw_html: &str,
) -> Result<(String, String), Vec<MotionQcViolation>> {
    let report = validate_and_sanitize_motion_html(raw_html, true);
    if report.passed {
        if let (Some(html), Some(sha)) = (report.sanitized_html, report.sanitized_sha256) {
            return Ok((html, sha));
        }
    }
    Err(report.violations)
}

/// Validates a host-managed HyperFrames runtime script (`EC-E15-01`, `EC-E15-07`, `EC-E15-10`, `AC-05`):
/// - Delegates security checks to `security_scanner::scan_external_script_security` and additionally
///   rejects remote/protocol-relative URLs, `fetch(`, `XMLHttpRequest`, `WebSocket`, `navigator.sendBeacon`,
///   `import(`, `setTimeout("...")`/`setInterval("...")`, `eval`, `new Function`, `innerHTML`, `document.write`.
/// - Strips JS comments before checking lifecycle hooks.
/// - Enforces `beforeprint` inline-opacity reveal handler.
/// - Whenever `requestAnimationFrame` is used, enforces `visibilitychange` + `document.hidden` pause
///   (with `cancelAnimationFrame`) and `matchMedia('(prefers-reduced-motion: reduce)')` + `change` listener.
/// - Enforces keyboard scrubber/replay bindings (`' '` / `code === 'Space'`, `Enter`, `ArrowLeft`, `ArrowRight`, `Home`, `End`)
///   while rejecting broken `key === 'Space'`.
pub fn validate_motion_runtime_script(script_src: &str) -> MotionRuntimeReport {
    let mut violations = Vec::new();
    let clean_js = strip_js_comments(script_src);
    let folded_js = fold_js_string_concats(&clean_js);
    let clean_lower = clean_js.to_ascii_lowercase();
    let folded_lower = folded_js.to_ascii_lowercase();

    let mut flagged_network = false;
    let mut flagged_dynamic_js = false;

    if let Err(err) = scan_external_script_security("motion-runtime.js", &clean_js) {
        match err {
            RepackageSecurityError::UnauthorizedNetworkCall { pattern, .. } => {
                flagged_network = true;
                violations.push(MotionQcViolation {
                    code: "MOTION_RUNTIME_UNAUTHORIZED_NETWORK".to_string(),
                    message: format!(
                        "Disallowed network API `{pattern}` in offline motion runtime"
                    ),
                    severity: MotionQcSeverity::Error,
                });
            }
            other => {
                flagged_dynamic_js = true;
                violations.push(MotionQcViolation {
                    code: "MOTION_RUNTIME_UNSAFE_DYNAMIC_JS".to_string(),
                    message: format!("Security scanner rejected motion runtime: {other}"),
                    severity: MotionQcSeverity::Error,
                });
            }
        }
    }

    if clean_lower.contains("https://")
        || clean_lower.contains("http://")
        || folded_lower.contains("https://")
        || folded_lower.contains("http://")
        || protocol_relative_js_regex().is_match(&clean_js)
        || protocol_relative_js_regex().is_match(&folded_js)
    {
        violations.push(MotionQcViolation {
            code: "MOTION_RUNTIME_REMOTE_URL".to_string(),
            message:
                "Host motion runtime must be 100% offline with zero http(s) or protocol-relative // URLs"
                    .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    if !flagged_network
        && (runtime_network_api_regex().is_match(&clean_js)
            || runtime_network_api_regex().is_match(&folded_js))
    {
        violations.push(MotionQcViolation {
            code: "MOTION_RUNTIME_UNAUTHORIZED_NETWORK".to_string(),
            message:
                "Disallowed fetch/XMLHttpRequest/WebSocket/sendBeacon in offline motion runtime"
                    .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    if !flagged_dynamic_js
        && (eval_or_dynamic_js_regex().is_match(&clean_js)
            || eval_or_dynamic_js_regex().is_match(&folded_js))
    {
        violations.push(MotionQcViolation {
            code: "MOTION_RUNTIME_UNSAFE_DYNAMIC_JS".to_string(),
            message:
                "Disallowed eval/Function/innerHTML/document.write/import()/string-timer in motion runtime"
                    .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    let has_beforeprint_reveal = clean_lower.contains("beforeprint")
        && clean_lower.contains("opacity")
        && (clean_lower.contains("'1'")
            || clean_lower.contains("\"1\"")
            || clean_lower.contains("`1`")
            || clean_lower.contains("removeproperty"));
    if !has_beforeprint_reveal {
        violations.push(MotionQcViolation {
            code: "MOTION_MISSING_BEFOREPRINT_REVEAL".to_string(),
            message: "Motion runtime must register a `beforeprint` listener that overrides inline opacity to visible (`1`)"
                .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    let uses_raf = clean_js.contains("requestAnimationFrame");
    let has_raf_visibility_pause = if uses_raf {
        clean_lower.contains("visibilitychange")
            && clean_js.contains("document.hidden")
            && clean_js.contains("cancelAnimationFrame")
    } else {
        true
    };
    if uses_raf && !has_raf_visibility_pause {
        violations.push(MotionQcViolation {
            code: "MOTION_RAF_MISSING_VISIBILITY_PAUSE".to_string(),
            message: "Any requestAnimationFrame loop must listen to `visibilitychange`, check `document.hidden`, and call `cancelAnimationFrame`"
                .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    let has_raf_reduced_motion_guard = if uses_raf {
        clean_lower.contains("prefers-reduced-motion")
            && clean_js.contains("matchMedia")
            && media_change_listener_regex().is_match(&clean_js)
    } else {
        true
    };
    if uses_raf && !has_raf_reduced_motion_guard {
        violations.push(MotionQcViolation {
            code: "MOTION_RAF_MISSING_REDUCED_MOTION_GUARD".to_string(),
            message: "Any requestAnimationFrame loop must check `matchMedia('(prefers-reduced-motion: reduce)')` and subscribe to `.addEventListener('change', ...)`"
                .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    let broken_space_key = broken_space_key_regex().is_match(&clean_js);
    if broken_space_key {
        violations.push(MotionQcViolation {
            code: "MOTION_SCRUBBER_BROKEN_SPACE_KEY".to_string(),
            message: "Broken `KeyboardEvent.key === 'Space'` check detected; use `ev.key === ' '` or `ev.code === 'Space'`".to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    let has_space = !broken_space_key
        && (clean_js.contains("' '")
            || clean_js.contains("\" \"")
            || clean_js.contains("` `")
            || code_space_regex().is_match(&clean_js));
    let has_enter = has_quoted_key_literal(&clean_js, "Enter");
    let has_arrow_left = has_quoted_key_literal(&clean_js, "ArrowLeft");
    let has_arrow_right = has_quoted_key_literal(&clean_js, "ArrowRight");
    let has_home = has_quoted_key_literal(&clean_js, "Home");
    let has_end = has_quoted_key_literal(&clean_js, "End");

    let has_keyboard_scrubber_handlers =
        has_space && has_enter && has_arrow_left && has_arrow_right && has_home && has_end;
    if !has_keyboard_scrubber_handlers {
        violations.push(MotionQcViolation {
            code: "MOTION_SCRUBBER_MISSING_KEYBOARD_HANDLERS".to_string(),
            message: "Scrubber/replay controller must handle `' '` (Spacebar), `Enter`, `ArrowLeft`, `ArrowRight`, `Home`, and `End` keyboard events"
                .to_string(),
            severity: MotionQcSeverity::Error,
        });
    }

    let passed = !violations
        .iter()
        .any(|v| v.severity == MotionQcSeverity::Error);

    MotionRuntimeReport {
        passed,
        has_beforeprint_reveal,
        has_raf_visibility_pause,
        has_raf_reduced_motion_guard,
        has_keyboard_scrubber_handlers,
        violations,
    }
}

/// Asserts that under `@media print` / `beforeprint` / `prefers-reduced-motion`, every storyboard
/// element is revealed (`computed_opacity >= 0.99`, even if `inline_opacity` started at `0.0`),
/// no transition/animation remains active, and optional transform/particle checks stay frozen (`EC-E15-07`, `BS-04`).
pub fn verify_print_and_reduced_motion_reveal(
    samples: &[MotionFrameSample],
) -> Result<(), Vec<MotionQcViolation>> {
    let mut violations = Vec::new();
    for sample in samples {
        if sample.computed_opacity < 0.99 {
            violations.push(MotionQcViolation {
                code: "MOTION_EXPORT_STUCK_HIDDEN_FRAME".to_string(),
                message: format!(
                    "Element '{}' computed opacity {:.2} is below 0.99 under print/reduced-motion freeze (inline={:?})",
                    sample.selector, sample.computed_opacity, sample.inline_opacity
                ),
                severity: MotionQcSeverity::Error,
            });
        }
        if sample.animation_play_state.eq_ignore_ascii_case("running") {
            violations.push(MotionQcViolation {
                code: "MOTION_EXPORT_ANIMATION_STILL_RUNNING".to_string(),
                message: format!(
                    "Element '{}' animation-play-state must not be `running` under print/reduced-motion freeze",
                    sample.selector
                ),
                severity: MotionQcSeverity::Error,
            });
        }
        if sample.transition_duration_ms > 0.0 {
            violations.push(MotionQcViolation {
                code: "MOTION_EXPORT_NONZERO_TRANSITION".to_string(),
                message: format!(
                    "Element '{}' transition duration {:.1}ms must be 0ms under print/reduced-motion freeze",
                    sample.selector, sample.transition_duration_ms
                ),
                severity: MotionQcSeverity::Error,
            });
        }
        if let Some(tf) = sample.computed_transform.as_deref() {
            let norm = compact_lowercase_ws_stripped(tf);
            let is_identity = norm.is_empty()
                || norm == "none"
                || norm == "matrix(1,0,0,1,0,0)"
                || norm == "matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)";
            if !is_identity {
                violations.push(MotionQcViolation {
                    code: "MOTION_EXPORT_NONZERO_TRANSFORM".to_string(),
                    message: format!(
                        "Element '{}' computed transform `{tf}` must be `none` or identity under print/reduced-motion freeze",
                        sample.selector
                    ),
                    severity: MotionQcSeverity::Error,
                });
            }
        }
        if sample.particle_visible == Some(true) {
            violations.push(MotionQcViolation {
                code: "MOTION_EXPORT_PARTICLE_VISIBLE".to_string(),
                message: format!(
                    "Particle/ambient element '{}' must be hidden (`display: none`) under print freeze",
                    sample.selector
                ),
                severity: MotionQcSeverity::Error,
            });
        }
    }
    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

/// Asserts that `requestAnimationFrame` playback is paused whenever `document.hidden === true`
/// or OS `prefers-reduced-motion` is enabled (`EC-E15-10`, `AC-05`).
pub fn verify_raf_visibility_and_reduced_motion_pause(
    samples: &[RafRuntimeStateSample],
) -> Result<(), Vec<MotionQcViolation>> {
    let mut violations = Vec::new();
    for (idx, sample) in samples.iter().enumerate() {
        if sample.document_hidden && sample.raf_active {
            violations.push(MotionQcViolation {
                code: "MOTION_RAF_ACTIVE_WHILE_HIDDEN".to_string(),
                message: format!(
                    "Sample #{idx}: requestAnimationFrame remained active while document.hidden == true"
                ),
                severity: MotionQcSeverity::Error,
            });
        }
        if sample.reduced_motion && sample.raf_active {
            violations.push(MotionQcViolation {
                code: "MOTION_RAF_ACTIVE_WITH_REDUCED_MOTION".to_string(),
                message: format!(
                    "Sample #{idx}: requestAnimationFrame remained active while prefers-reduced-motion == true"
                ),
                severity: MotionQcSeverity::Error,
            });
        }
    }
    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

/// Canonical parity allowlist of `data-cowok-motion` values shared with `html-forge::export_bundler`
/// and `html-sandbox-bridge.ts`.
pub const PARITY_MOTION_ALLOWLIST: &[&str] = COWOK_PARITY_MOTION_KINDS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum InteractiveContractDefectCode {
    #[serde(rename = "DEAD_INTERACTIVE_CONTROL")]
    DeadInteractiveControl,
    #[serde(rename = "UNPAIRED_TARGET")]
    UnpairedTarget,
    #[serde(rename = "MISSING_REDUCED_MOTION_A11Y")]
    MissingReducedMotionA11y,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractiveContractDefect {
    pub selector: String,
    pub control_kind: String,
    pub code: InteractiveContractDefectCode,
    pub remediation_hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractiveContractReport {
    pub passed: bool,
    pub controls_checked: usize,
    pub defects: Vec<InteractiveContractDefect>,
    pub violations: Vec<MotionQcViolation>,
}

/// Canonical Static Interactive Contract Linter (`Story 16.1`, `AC-04`, `AC-05`).
/// Validates every `[data-cowok-motion]` kind against `PARITY_MOTION_ALLOWLIST`, pairs
/// `[data-cowok-modal-open="<id>"]` -> `[data-cowok-modal="<id>"]`, `pricing-toggle` -> price targets,
/// `tabs` -> panels, `accordion` -> panels, and `hyperframes-scrubber` keyboard/ARIA attributes.
pub struct InteractiveContractLinter;

impl InteractiveContractLinter {
    pub fn validate_interactive_contracts(html: &str) -> InteractiveContractReport {
        validate_interactive_contracts(html)
    }
}

/// Canonical helper validating interactive `data-cowok-*` contracts in HTML before export or QC.
fn interactive_control_attr_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\bdata-cowok-(?:motion|modal-open|tab|billing|accordion-trigger)\s*=")
            .expect("valid interactive control attr regex")
    })
}

pub fn validate_interactive_contracts(html: &str) -> InteractiveContractReport {
    let raw_defects = check_export_interactive_contracts(html);
    let mut defects = Vec::with_capacity(raw_defects.len());
    let mut violations = Vec::with_capacity(raw_defects.len());

    for d in raw_defects {
        let code = match d.code.as_str() {
            "MISSING_REDUCED_MOTION_A11Y" => {
                InteractiveContractDefectCode::MissingReducedMotionA11y
            }
            "DEAD_INTERACTIVE_CONTROL" => InteractiveContractDefectCode::DeadInteractiveControl,
            _ => InteractiveContractDefectCode::UnpairedTarget,
        };
        let remediation_hint = match code {
            InteractiveContractDefectCode::MissingReducedMotionA11y => {
                "Declare role=\"slider\", tabindex=\"0\", aria-valuemin, aria-valuemax, and aria-valuenow (or use <input type=\"range\">)".to_string()
            }
            InteractiveContractDefectCode::DeadInteractiveControl => {
                "Ensure control triggers an observable DOM, ARIA, or style state change".to_string()
            }
            InteractiveContractDefectCode::UnpairedTarget => d.message.clone(),
        };
        violations.push(MotionQcViolation {
            code: d.code,
            message: d.message,
            severity: MotionQcSeverity::Error,
        });
        defects.push(InteractiveContractDefect {
            selector: d.selector,
            control_kind: d.control_kind,
            code,
            remediation_hint,
        });
    }

    let controls_checked = interactive_control_attr_regex().find_iter(html).count();

    InteractiveContractReport {
        passed: defects.is_empty(),
        controls_checked,
        defects,
        violations,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_storyboard_html() -> String {
        format!(
            r#"<!DOCTYPE html>
<html>
<head><title>HyperFrames Showcase</title><style>{CANONICAL_MOTION_PRINT_AND_REDUCED_CSS}</style></head>
<body>
  <main class="hf-stage" data-ff-id="ff-hf-stage">
    <section class="hf-scene" data-hf-reveal="true" data-ff-id="ff-hf-scene">
      <svg viewBox="0 0 400 120" role="img" aria-label="Data beam flow">
        <path class="hf-beam" d="M 20 60 L 380 60" fill="none" stroke="currentColor" stroke-width="2" />
      </svg>
    </section>
    <div class="hf-controls" data-ff-id="ff-hf-controls">
      <button type="button" data-hf-action="replay" aria-label="Replay storyboard">Replay</button>
      <div role="slider" tabindex="0" aria-label="Storyboard progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
    </div>
  </main>
</body>
</html>"#
        )
    }

    #[test]
    fn unit_accepts_valid_gpu_storyboard_and_canonical_freeze_css() {
        let html = valid_storyboard_html();
        let (sanitized, sha) =
            sanitize_motion_storyboard_html(&html).expect("valid storyboard HTML must pass");
        assert_eq!(sha.len(), 64);
        assert!(sanitized.contains("role=\"slider\""));
    }

    #[test]
    fn unit_rejects_layout_thrashing_keyframe_and_transition_properties() {
        let bad_css = r#"
        @keyframes expandBox { from { width: 10px; top: 0px; } to { width: 200px; top: 10px; } }
        .card { transition: height 250ms ease, all 200ms linear; }
        "#;
        let err = check_gpu_composited_motion(bad_css).expect_err("must reject layout animations");
        assert!(err
            .iter()
            .any(|v| v.code == "MOTION_NON_GPU_KEYFRAME_PROPERTY"));
        assert!(err
            .iter()
            .any(|v| v.code == "MOTION_NON_GPU_TRANSITION_PROPERTY"));
    }

    #[test]
    fn unit_rejects_missing_print_or_reduced_motion_freeze_rules() {
        let partial_css = r#"
        @media (prefers-reduced-motion: reduce) {
          .hf-scene { transition: none !important; }
        }
        "#;
        let err = check_motion_print_and_reduced_freeze_contract(partial_css)
            .expect_err("must reject incomplete freeze contract");
        assert!(err
            .iter()
            .any(|v| v.code == "MOTION_REDUCED_MISSING_OPACITY_FREEZE"));
        assert!(err
            .iter()
            .any(|v| v.code == "MOTION_REDUCED_MISSING_ANIMATION_FREEZE"));
        assert!(err
            .iter()
            .any(|v| v.code == "MOTION_PRINT_MISSING_MEDIA_BLOCK"));
    }

    #[test]
    fn unit_validates_runtime_controller_raf_visibility_beforeprint_and_keys() {
        let valid_runtime = r#"
        function initHyperFrames(root, scrubber) {
          let rafId = 0;
          const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
          reduced.addEventListener('change', () => {
            if (reduced.matches) cancelAnimationFrame(rafId);
          });
          function tick() {
            if (document.hidden || reduced.matches) {
              cancelAnimationFrame(rafId);
              return;
            }
            rafId = requestAnimationFrame(tick);
          }
          document.addEventListener('visibilitychange', () => {
            if (document.hidden) cancelAnimationFrame(rafId);
          });
          window.addEventListener('beforeprint', () => {
            root.querySelectorAll('[data-hf-reveal]').forEach((el) => {
              el.style.opacity = "1";
              el.style.transform = "none";
            });
          });
          scrubber.addEventListener('keydown', (e) => {
            if (
              e.key === ' ' ||
              e.key === 'Enter' ||
              e.key === 'ArrowLeft' ||
              e.key === 'ArrowRight' ||
              e.key === 'Home' ||
              e.key === 'End'
            ) {
              e.preventDefault();
            }
          });
        }
        "#;
        let ok = validate_motion_runtime_script(valid_runtime);
        assert!(ok.passed, "expected valid runtime, got {:?}", ok.violations);

        let bad_runtime = "function loop() { requestAnimationFrame(loop); }";
        let bad = validate_motion_runtime_script(bad_runtime);
        assert!(!bad.passed);
        assert!(bad
            .violations
            .iter()
            .any(|v| v.code == "MOTION_RAF_MISSING_VISIBILITY_PAUSE"));
        assert!(bad
            .violations
            .iter()
            .any(|v| v.code == "MOTION_RAF_MISSING_REDUCED_MOTION_GUARD"));
        assert!(bad
            .violations
            .iter()
            .any(|v| v.code == "MOTION_MISSING_BEFOREPRINT_REVEAL"));
        assert!(bad
            .violations
            .iter()
            .any(|v| v.code == "MOTION_SCRUBBER_MISSING_KEYBOARD_HANDLERS"));
    }

    #[test]
    fn unit_catches_quote_wrapped_gt_event_handler_and_entity_encoded_javascript_uri() {
        let quoted_gt = format!(
            r#"<!DOCTYPE html><html><head><style>{CANONICAL_MOTION_PRINT_AND_REDUCED_CSS}</style></head>
            <body><div title="a>b" onclick="alert(1)">Hi</div></body></html>"#
        );
        let r1 = validate_and_sanitize_motion_html(&quoted_gt, false);
        assert!(!r1.passed);
        assert!(r1
            .violations
            .iter()
            .any(|v| v.code == "MOTION_FORBIDDEN_EVENT_HANDLER"));

        let entity_js = format!(
            r#"<!DOCTYPE html><html><head><style>{CANONICAL_MOTION_PRINT_AND_REDUCED_CSS}</style></head>
            <body><a href="&#106;avascript:alert(1)">Link</a></body></html>"#
        );
        let r2 = validate_and_sanitize_motion_html(&entity_js, false);
        assert!(!r2.passed);
        assert!(r2
            .violations
            .iter()
            .any(|v| v.code == "MOTION_FORBIDDEN_JAVASCRIPT_URI"));
    }
}
