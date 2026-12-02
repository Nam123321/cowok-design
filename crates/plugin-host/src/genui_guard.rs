//! Deterministic static GenUI/SVG security sanitizer and responsive/print QC validator.
//! Enforces zero active XSS/mXSS constructs (`<script>`, `on*`, `javascript:`, `<foreignObject>`,
//! `data:image/svg+xml`, external CDN tags, remote `https://` URLs), `390px` per-element mobile
//! bounds (`getBoundingClientRect().right <= 390`, `el.scrollWidth <= el.clientWidth`), and
//! `@media print` expanded-tab DOM + animation/transition freeze rules.

// @story 15.1
// @implements AC-03, AC-04, AC-05

use html_forge::{sanitize_html_with_profile, SanitizeProfile};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::sync::OnceLock;

pub const GENUI_MOBILE_VIEWPORT_WIDTH_PX: f64 = 390.0;
pub const GENUI_MIN_SVG_TEXT_PX: f64 = 10.0;

/// Canonical responsive + `@media print` CSS contract for GenUI proof blocks & SVG diagrams.
/// Note: avoids `*` selectors with `!important` to stay 100% compatible with `html_forge` root protection.
pub const CANONICAL_GENUI_PRINT_AND_RESPONSIVE_CSS: &str = r#"
.genui-bento-card { box-sizing: border-box; width: min(100%, 480px); max-width: 100%; font-variant-numeric: tabular-nums; }
.genui-diagram-frame { box-sizing: border-box; width: min(100%, 640px); max-width: 100%; }
.genui-diagram-frame svg { display: block; width: 100%; max-width: 100%; height: auto; }
@media (max-width: 900px) {
  .genui-bento-card, .genui-diagram-frame { width: 100%; max-width: 100%; }
}
@media print {
  [role="tabpanel"], [hidden], [data-genui-collapsed="true"], .genui-tab-panel, .tab-panel, details, details summary {
    display: block !important;
    visibility: visible !important;
    opacity: 1 !important;
    transform: none !important;
    transition: none !important;
    animation: none !important;
  }
}
"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GenuiGuardSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenuiGuardViolation {
    pub code: String,
    pub message: String,
    pub severity: GenuiGuardSeverity,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenuiGuardReport {
    pub passed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sanitized_html: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sanitized_sha256: Option<String>,
    pub svg_count: usize,
    pub has_valid_svg_viewbox: bool,
    pub has_print_freeze_css: bool,
    pub has_print_expanded_tabs_css: bool,
    pub has_responsive_390_contract: bool,
    pub violations: Vec<GenuiGuardViolation>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementBoundsSample {
    pub selector: String,
    pub right: f64,
    pub scroll_width: f64,
    pub client_width: f64,
}

#[derive(Debug, Clone)]
struct ScannedAttr {
    name_lower: String,
    has_value: bool,
    decoded_value: String,
}

#[derive(Debug, Clone)]
struct ScannedTag {
    tag_lower: String,
    is_closing: bool,
    self_closing: bool,
    attrs: Vec<ScannedAttr>,
}

#[derive(Debug, Clone)]
struct CssBlock {
    prelude: String,
    body: String,
}

fn css_import_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?is)@import\s*(?:url\s*\(|["'])"#).expect("valid css @import regex")
    })
}

fn media_max_width_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^@media\b.*\bmax-width\s*:\s*([0-9]+(?:\.[0-9]+)?)px")
            .expect("valid @media max-width regex")
    })
}

/// Decodes common HTML5 named and numeric character references (`&#...;`, `&#x...;`, `&lt;`, `&colon;`, etc.)
/// before static security inspection to block entity-encoded XSS/URI bypasses.
pub fn decode_html_entities(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] != b'&' {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }

        if i + 2 < bytes.len() && bytes[i + 1] == b'#' {
            let is_hex = matches!(bytes.get(i + 2).copied(), Some(b'x' | b'X'));
            let digit_start = if is_hex { i + 3 } else { i + 2 };
            let mut digit_end = digit_start;
            while digit_end < bytes.len() && digit_end - digit_start < 8 {
                let b = bytes[digit_end];
                let ok = if is_hex {
                    b.is_ascii_hexdigit()
                } else {
                    b.is_ascii_digit()
                };
                if !ok {
                    break;
                }
                digit_end += 1;
            }
            if digit_end > digit_start {
                let radix = if is_hex { 16 } else { 10 };
                if let Ok(code) = u32::from_str_radix(&input[digit_start..digit_end], radix) {
                    let consume_semi = bytes.get(digit_end).copied() == Some(b';');
                    if code == 0 {
                        out.push('\0');
                        i = digit_end + usize::from(consume_semi);
                        continue;
                    }
                    if let Some(ch) = char::from_u32(code) {
                        out.push(ch);
                        i = digit_end + usize::from(consume_semi);
                        continue;
                    }
                }
            }
        } else {
            let mut end = i + 1;
            while end < bytes.len() && end - (i + 1) <= 12 && bytes[end].is_ascii_alphabetic() {
                end += 1;
            }
            if end > i + 1 && bytes.get(end).copied() == Some(b';') {
                let name = &input[i + 1..end];
                let mapped = if name.eq_ignore_ascii_case("lt") {
                    Some('<')
                } else if name.eq_ignore_ascii_case("gt") {
                    Some('>')
                } else if name.eq_ignore_ascii_case("amp") {
                    Some('&')
                } else if name.eq_ignore_ascii_case("quot") {
                    Some('"')
                } else if name.eq_ignore_ascii_case("apos") {
                    Some('\'')
                } else if name.eq_ignore_ascii_case("colon") {
                    Some(':')
                } else if name.eq_ignore_ascii_case("tab") {
                    Some('\t')
                } else if name.eq_ignore_ascii_case("newline") {
                    Some('\n')
                } else if name.eq_ignore_ascii_case("nbsp") {
                    Some(' ')
                } else if name.eq_ignore_ascii_case("sol") {
                    Some('/')
                } else if name.eq_ignore_ascii_case("bsol") {
                    Some('\\')
                } else if name.eq_ignore_ascii_case("lpar") {
                    Some('(')
                } else if name.eq_ignore_ascii_case("rpar") {
                    Some(')')
                } else if name.eq_ignore_ascii_case("num") {
                    Some('#')
                } else {
                    None
                };
                if let Some(ch) = mapped {
                    out.push(ch);
                    i = end + 1;
                    continue;
                }
            }
        }

        out.push('&');
        i += 1;
    }

    out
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

fn parse_tag_attrs_quote_aware(attr_slice: &str) -> Vec<ScannedAttr> {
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

        attrs.push(ScannedAttr {
            name_lower,
            has_value,
            decoded_value: decode_html_entities(raw_value),
        });
        p = next_pos;
    }

    attrs
}

fn scan_tags_quote_aware(html: &str) -> Vec<ScannedTag> {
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
        let self_closing = !is_closing && raw_attr_slice.trim_end().ends_with('/');
        let attrs = if is_closing {
            Vec::new()
        } else {
            parse_tag_attrs_quote_aware(raw_attr_slice)
        };

        tags.push(ScannedTag {
            tag_lower: tag_lower.clone(),
            is_closing,
            self_closing,
            attrs,
        });

        // Skip raw text inside <style> until closing </style> so CSS selectors/comments don't fake tags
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

fn compact_lower_ascii(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .collect::<String>()
        .to_ascii_lowercase()
}

fn strip_w3c_xmlns(input: &str) -> String {
    let mut out = input.to_string();
    for ns in [
        "http://www.w3.org/2000/svg",
        "http://www.w3.org/1999/xhtml",
        "http://www.w3.org/1999/xlink",
    ] {
        loop {
            let lower = out.to_ascii_lowercase();
            let Some(pos) = lower.find(ns) else {
                break;
            };
            out.replace_range(pos..pos + ns.len(), "");
        }
    }
    out
}

fn push_unique_violation(
    violations: &mut Vec<GenuiGuardViolation>,
    code: &str,
    message: impl Into<String>,
) {
    if !violations.iter().any(|v| v.code == code) {
        violations.push(GenuiGuardViolation {
            code: code.to_string(),
            message: message.into(),
            severity: GenuiGuardSeverity::Error,
        });
    }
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

fn scan_forbidden_static_patterns(raw: &str, violations: &mut Vec<GenuiGuardViolation>) {
    let decoded = decode_html_entities(raw);
    let raw_tags = scan_tags_quote_aware(raw);
    let decoded_tags = scan_tags_quote_aware(&decoded);

    for tag in raw_tags.iter().chain(decoded_tags.iter()) {
        if tag.tag_lower == "script" {
            push_unique_violation(
                violations,
                "GENUI_FORBIDDEN_SCRIPT",
                "Disallowed <script> element in GenUI/SVG output",
            );
        }
        if tag.tag_lower == "foreignobject" {
            push_unique_violation(
                violations,
                "GENUI_FORBIDDEN_FOREIGN_OBJECT",
                "Disallowed <foreignObject> element in SVG output (mXSS risk)",
            );
        }
        if !tag.is_closing {
            for attr in &tag.attrs {
                if attr.has_value && is_event_handler_attr(&attr.name_lower) {
                    push_unique_violation(
                        violations,
                        "GENUI_FORBIDDEN_EVENT_HANDLER",
                        "Disallowed inline on* event handler attribute in GenUI/SVG markup",
                    );
                }
                if (tag.tag_lower == "script" || tag.tag_lower == "link")
                    && (attr.name_lower == "src" || attr.name_lower == "href")
                {
                    push_unique_violation(
                        violations,
                        "GENUI_FORBIDDEN_EXTERNAL_CDN",
                        "Disallowed external CDN <script src>, <link href>, or @import in offline GenUI",
                    );
                }

                let val_compact = compact_lower_ascii(&attr.decoded_value);
                if val_compact.contains("javascript:") {
                    push_unique_violation(
                        violations,
                        "GENUI_FORBIDDEN_JAVASCRIPT_URI",
                        "Disallowed javascript: URI scheme in GenUI/SVG output",
                    );
                }
                if val_compact.contains("data:image/svg+xml") {
                    push_unique_violation(
                        violations,
                        "GENUI_FORBIDDEN_DATA_SVG_URI",
                        "Disallowed data:image/svg+xml URI in GenUI/SVG output",
                    );
                }
                if val_compact.contains("https://") {
                    push_unique_violation(
                        violations,
                        "GENUI_FORBIDDEN_REMOTE_URL",
                        "Disallowed remote https:// URL in offline GenUI/SVG output",
                    );
                } else {
                    let scrubbed_val = compact_lower_ascii(&strip_w3c_xmlns(&attr.decoded_value));
                    if scrubbed_val.contains("http://") {
                        push_unique_violation(
                            violations,
                            "GENUI_FORBIDDEN_REMOTE_URL",
                            "Disallowed remote http:// URL in offline GenUI/SVG output",
                        );
                    }
                }
            }
        }
    }

    let compact_decoded = compact_lower_ascii(&decoded);
    if compact_decoded.contains("javascript:") {
        push_unique_violation(
            violations,
            "GENUI_FORBIDDEN_JAVASCRIPT_URI",
            "Disallowed javascript: URI scheme in GenUI/SVG output",
        );
    }
    if compact_decoded.contains("data:image/svg+xml") {
        push_unique_violation(
            violations,
            "GENUI_FORBIDDEN_DATA_SVG_URI",
            "Disallowed data:image/svg+xml URI in GenUI/SVG output",
        );
    }

    let (stylesheets, _) = extract_css_sources(raw);
    for css in stylesheets {
        let stripped = strip_css_comments(&css);
        if css_import_regex().is_match(&stripped)
            || css_import_regex().is_match(&decode_html_entities(&stripped))
        {
            push_unique_violation(
                violations,
                "GENUI_FORBIDDEN_EXTERNAL_CDN",
                "Disallowed external CDN <script src>, <link href>, or @import in offline GenUI",
            );
        }
    }
    if css_import_regex().is_match(&decoded) {
        push_unique_violation(
            violations,
            "GENUI_FORBIDDEN_EXTERNAL_CDN",
            "Disallowed external CDN <script src>, <link href>, or @import in offline GenUI",
        );
    }

    if compact_decoded.contains("https://") {
        push_unique_violation(
            violations,
            "GENUI_FORBIDDEN_REMOTE_URL",
            "Disallowed remote https:// URL in offline GenUI/SVG output",
        );
    } else {
        let scrubbed_compact = compact_lower_ascii(&strip_w3c_xmlns(&decoded));
        if scrubbed_compact.contains("http://") {
            push_unique_violation(
                violations,
                "GENUI_FORBIDDEN_REMOTE_URL",
                "Disallowed remote http:// URL in offline GenUI/SVG output",
            );
        }
    }
}

fn strip_css_comments(css: &str) -> String {
    let bytes = css.as_bytes();
    let mut out = String::with_capacity(css.len());
    let mut i = 0usize;
    let mut in_quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = in_quote {
            let ch = css[i..].chars().next().unwrap();
            out.push(ch);
            if b == b'\\' && i + 1 < bytes.len() {
                i += 1;
                let next_ch = css[i..].chars().next().unwrap();
                out.push(next_ch);
                i += next_ch.len_utf8();
                continue;
            }
            if b == q {
                in_quote = None;
            }
            i += ch.len_utf8();
            continue;
        }
        if b == b'"' || b == b'\'' {
            in_quote = Some(b);
            out.push(b as char);
            i += 1;
            continue;
        }
        if b == b'/' && bytes.get(i + 1).copied() == Some(b'*') {
            if let Some(end_c) = css[i + 2..].find("*/") {
                out.push(' ');
                i = i + 2 + end_c + 2;
                continue;
            }
            break;
        }
        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn parse_css_blocks(css: &str) -> Vec<CssBlock> {
    let clean = strip_css_comments(css);
    let bytes = clean.as_bytes();
    let mut blocks = Vec::new();
    let mut start = 0usize;
    let mut brace_open = 0usize;
    let mut depth = 0usize;
    let mut in_quote: Option<u8> = None;
    let mut i = 0usize;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = in_quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                in_quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'"' || b == b'\'' {
            in_quote = Some(b);
            i += 1;
            continue;
        }
        if b == b';' && depth == 0 {
            start = i + 1;
        } else if b == b'{' {
            if depth == 0 {
                brace_open = i;
            }
            depth += 1;
        } else if b == b'}' && depth > 0 {
            depth -= 1;
            if depth == 0 {
                let prelude = clean[start..brace_open].trim().to_string();
                let body = clean[brace_open + 1..i].trim().to_string();
                blocks.push(CssBlock { prelude, body });
                start = i + 1;
            }
        }
        i += 1;
    }

    blocks
}

fn extract_css_sources(html_or_css: &str) -> (Vec<String>, Vec<String>) {
    let lower = html_or_css.to_ascii_lowercase();
    let mut stylesheets = Vec::new();
    let mut cursor = 0usize;
    let mut found_style_tag = false;

    while cursor < html_or_css.len() {
        let Some(rel_open) = lower[cursor..].find("<style") else {
            break;
        };
        let open_pos = cursor + rel_open;
        let after_name = lower.as_bytes().get(open_pos + 6).copied();
        if !matches!(after_name, Some(b'>' | b' ' | b'\t' | b'\n' | b'\r' | b'/')) {
            cursor = open_pos + 6;
            continue;
        }
        let Some(tag_end) = find_tag_end_quote_aware(html_or_css, open_pos) else {
            break;
        };
        found_style_tag = true;
        if let Some(rel_close) = lower[tag_end + 1..].find("</style") {
            let close_pos = tag_end + 1 + rel_close;
            stylesheets.push(html_or_css[tag_end + 1..close_pos].to_string());
            let close_end = find_tag_end_quote_aware(html_or_css, close_pos).unwrap_or(close_pos);
            cursor = close_end + 1;
        } else {
            stylesheets.push(html_or_css[tag_end + 1..].to_string());
            break;
        }
    }

    let mut inline_styles = Vec::new();
    for tag in scan_tags_quote_aware(html_or_css) {
        if !tag.is_closing {
            for attr in tag.attrs {
                if attr.name_lower == "style" && !attr.decoded_value.trim().is_empty() {
                    inline_styles.push(attr.decoded_value);
                }
            }
        }
    }

    if !found_style_tag && !html_or_css.contains('<') {
        stylesheets.push(html_or_css.to_string());
    }

    (stylesheets, inline_styles)
}

fn parse_css_declarations(body: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for decl in body.split(';') {
        let trimmed = decl.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((prop, val)) = trimmed.split_once(':') {
            let p = prop.trim().to_ascii_lowercase();
            let v = val.trim().to_ascii_lowercase();
            if !p.is_empty() && !v.is_empty() {
                out.push((p, v));
            }
        }
    }
    out
}

fn parse_px_literal(val: &str) -> Option<f64> {
    let cleaned = val.trim().trim_end_matches("!important").trim();
    let num_str = cleaned.strip_suffix("px")?.trim();
    num_str.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn parse_font_size_px(raw: &str) -> Option<f64> {
    let cleaned = raw
        .trim()
        .trim_end_matches("!important")
        .trim()
        .to_ascii_lowercase();
    if let Some(px) = cleaned.strip_suffix("px") {
        return px.trim().parse::<f64>().ok().filter(|v| v.is_finite());
    }
    if let Some(pt) = cleaned.strip_suffix("pt") {
        return pt
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v * (96.0 / 72.0));
    }
    if let Some(rem) = cleaned.strip_suffix("rem") {
        return rem
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v * 16.0);
    }
    if let Some(em) = cleaned.strip_suffix("em") {
        return em
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v * 16.0);
    }
    cleaned.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn collect_css_font_sizes(html: &str) -> HashMap<String, f64> {
    let mut map = HashMap::new();
    let (stylesheets, _) = extract_css_sources(html);
    for css in stylesheets {
        for block in parse_css_blocks(&css) {
            if block
                .prelude
                .trim_start()
                .to_ascii_lowercase()
                .starts_with('@')
            {
                continue;
            }
            let decls = parse_css_declarations(&block.body);
            let Some((_, font_val)) = decls.iter().rfind(|(p, _)| p == "font-size") else {
                continue;
            };
            let Some(px) = parse_font_size_px(font_val) else {
                continue;
            };
            for sel in block.prelude.split(',') {
                let s = sel
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .to_ascii_lowercase();
                if !s.is_empty() {
                    map.insert(s, px);
                }
            }
        }
    }
    map
}

fn resolve_svg_element_font_size(
    tag: &ScannedTag,
    css_font_sizes: &HashMap<String, f64>,
) -> Option<f64> {
    // 1. Inline style="font-size: ..."
    if let Some(style_attr) = tag.attrs.iter().find(|a| a.name_lower == "style") {
        let decls = parse_css_declarations(&style_attr.decoded_value);
        if let Some((_, val)) = decls.iter().rfind(|(p, _)| p == "font-size") {
            if let Some(px) = parse_font_size_px(val) {
                return Some(px);
            }
        }
    }

    // 2. CSS #id, .class, or element selector
    if let Some(id_attr) = tag.attrs.iter().find(|a| a.name_lower == "id") {
        let id_key = format!("#{}", id_attr.decoded_value.trim().to_ascii_lowercase());
        if let Some(&px) = css_font_sizes.get(&id_key) {
            return Some(px);
        }
    }
    if let Some(cls_attr) = tag.attrs.iter().find(|a| a.name_lower == "class") {
        for cls in cls_attr.decoded_value.split_whitespace() {
            let cls_key = format!(".{}", cls.trim().to_ascii_lowercase());
            if let Some(&px) = css_font_sizes.get(&cls_key) {
                return Some(px);
            }
        }
    }
    for key in [format!("svg {}", tag.tag_lower), tag.tag_lower.clone()] {
        if let Some(&px) = css_font_sizes.get(&key) {
            return Some(px);
        }
    }

    // 3. Presentation attribute font-size="..."
    if let Some(fs_attr) = tag.attrs.iter().find(|a| a.name_lower == "font-size") {
        if let Some(px) = parse_font_size_px(&fs_attr.decoded_value) {
            return Some(px);
        }
    }

    None
}

fn parse_viewbox_dimensions(vb_raw: &str) -> Option<(f64, f64)> {
    let nums: Vec<f64> = vb_raw
        .split(|c: char| c.is_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<f64>().ok())
        .collect();
    if nums.len() == 4 && nums.iter().all(|v| v.is_finite()) && nums[2] > 0.0 && nums[3] > 0.0 {
        Some((nums[2], nums[3]))
    } else {
        None
    }
}

fn validate_svg_viewbox_and_text(
    html: &str,
    require_svg_viewbox: bool,
    violations: &mut Vec<GenuiGuardViolation>,
) -> (usize, bool) {
    let tags = scan_tags_quote_aware(html);
    let css_font_sizes = collect_css_font_sizes(html);
    let mut svg_count = 0usize;
    let mut all_valid_viewbox = true;
    let mut svg_viewbox_widths: Vec<Option<f64>> = Vec::new();

    for tag in &tags {
        if tag.tag_lower == "svg" {
            if tag.is_closing {
                svg_viewbox_widths.pop();
                continue;
            }
            svg_count += 1;
            let vb_dims = tag
                .attrs
                .iter()
                .find(|a| a.name_lower == "viewbox")
                .and_then(|a| parse_viewbox_dimensions(&a.decoded_value));

            let vb_width = match vb_dims {
                Some((w, _h)) => Some(w),
                None => {
                    all_valid_viewbox = false;
                    violations.push(GenuiGuardViolation {
                        code: "GENUI_SVG_MISSING_VIEWBOX".to_string(),
                        message: format!(
                            "Inline <svg> #{svg_count} must declare a valid positive 4-number viewBox=\"x y w h\""
                        ),
                        severity: GenuiGuardSeverity::Error,
                    });
                    None
                }
            };
            if !tag.self_closing {
                svg_viewbox_widths.push(vb_width);
            }
            continue;
        }

        if !tag.is_closing && (tag.tag_lower == "text" || tag.tag_lower == "tspan") {
            if let Some(sz) = resolve_svg_element_font_size(tag, &css_font_sizes) {
                let vb_w = svg_viewbox_widths.last().copied().flatten();
                let effective_px = match vb_w {
                    Some(w) if w > 0.0 => sz * (GENUI_MOBILE_VIEWPORT_WIDTH_PX / w).min(1.0),
                    _ => sz,
                };
                if effective_px < GENUI_MIN_SVG_TEXT_PX {
                    let scale_note = match vb_w {
                        Some(w) if w > GENUI_MOBILE_VIEWPORT_WIDTH_PX => format!(
                            " (effective {effective_px:.2}px at 390px for viewBox width {w})"
                        ),
                        _ => String::new(),
                    };
                    violations.push(GenuiGuardViolation {
                        code: "GENUI_SVG_ILLEGIBLE_TEXT".to_string(),
                        message: format!(
                            "SVG <{}> font-size={sz}px{scale_note} is below minimum legible floor ({GENUI_MIN_SVG_TEXT_PX}px)",
                            tag.tag_lower
                        ),
                        severity: GenuiGuardSeverity::Error,
                    });
                }
            }
        }
    }

    if require_svg_viewbox && svg_count == 0 {
        all_valid_viewbox = false;
        violations.push(GenuiGuardViolation {
            code: "GENUI_SVG_REQUIRED".to_string(),
            message: "Expected at least one inline <svg> diagram/proof block".to_string(),
            severity: GenuiGuardSeverity::Error,
        });
    }

    (svg_count, svg_count > 0 && all_valid_viewbox)
}

fn is_media_print_prelude(prelude: &str) -> bool {
    let lower = prelude.trim().to_ascii_lowercase();
    if !lower.starts_with("@media") {
        return false;
    }
    lower
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .any(|tok| tok == "print")
}

/// Validates responsive 390px contract: fluid `min(100%, ...)` / `max-width: 100%` / `@media (max-width: ...)`
/// and rejects unguarded wide fixed pixel widths or `overflow-x: hidden` masking per CSS rule block.
pub fn check_responsive_390_contract(html_or_css: &str) -> Result<(), Vec<GenuiGuardViolation>> {
    let (stylesheets, inline_styles) = extract_css_sources(html_or_css);
    let mut violations = Vec::new();
    let mut has_max_width_media_query = false;
    let mut leaf_rules: Vec<String> = Vec::new();

    for css in stylesheets {
        for block in parse_css_blocks(&css) {
            let prelude_lower = block.prelude.trim().to_ascii_lowercase();
            if prelude_lower.starts_with("@media") {
                if is_media_print_prelude(&prelude_lower) {
                    continue;
                }
                if media_max_width_regex().is_match(&prelude_lower) && !block.body.trim().is_empty()
                {
                    has_max_width_media_query = true;
                }
                for inner in parse_css_blocks(&block.body) {
                    leaf_rules.push(inner.body);
                }
            } else if !prelude_lower.starts_with('@') {
                leaf_rules.push(block.body);
            }
        }
    }
    leaf_rules.extend(inline_styles);

    let has_fluid_cap = leaf_rules.iter().any(|body| {
        let c = compact_lower_ascii(body);
        c.contains("min(100%") || c.contains("max-width:100%") || c.contains("minmax(0")
    });

    if !has_fluid_cap {
        violations.push(GenuiGuardViolation {
            code: "GENUI_RESPONSIVE_MISSING_FLUID_WIDTH".to_string(),
            message: "GenUI/SVG layout must include fluid width capping (`min(100%, ...)` or `max-width: 100%`)"
                .to_string(),
            severity: GenuiGuardSeverity::Error,
        });
    }
    if !has_max_width_media_query {
        violations.push(GenuiGuardViolation {
            code: "GENUI_RESPONSIVE_MISSING_MEDIA_QUERY".to_string(),
            message: "GenUI/SVG layout must include `@media (max-width: ...)` mobile breakpoint rules for 390px"
                .to_string(),
            severity: GenuiGuardSeverity::Error,
        });
    }

    let mut flagged_wide_px = false;
    let mut flagged_overflow_hidden = false;

    for rule_body in &leaf_rules {
        let decls = parse_css_declarations(rule_body);
        let block_has_max_width_100 = decls.iter().any(|(prop, val)| {
            let v = compact_lower_ascii(val);
            (prop == "max-width" && v.starts_with("100%"))
                || (prop == "width" && v.starts_with("min(100%"))
        });

        for (prop, val) in &decls {
            if !flagged_wide_px && (prop == "width" || prop == "min-width") {
                if let Some(px) = parse_px_literal(val) {
                    if px > GENUI_MOBILE_VIEWPORT_WIDTH_PX && !block_has_max_width_100 {
                        flagged_wide_px = true;
                        violations.push(GenuiGuardViolation {
                            code: "GENUI_RESPONSIVE_FIXED_WIDE_PX".to_string(),
                            message: format!(
                                "Fixed {prop}: {px}px exceeds 390px mobile viewport without max-width: 100% containment in the same CSS rule"
                            ),
                            severity: GenuiGuardSeverity::Error,
                        });
                    }
                }
            }
            if !flagged_overflow_hidden
                && prop == "overflow-x"
                && val.trim().trim_end_matches("!important").trim() == "hidden"
                && !block_has_max_width_100
            {
                flagged_overflow_hidden = true;
                violations.push(GenuiGuardViolation {
                    code: "GENUI_OVERFLOW_HIDDEN_MASKING".to_string(),
                    message: "overflow-x: hidden must be paired with max-width: 100% in the same rule and must not mask uncontained wide elements at 390px"
                        .to_string(),
                    severity: GenuiGuardSeverity::Error,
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

/// Evaluates sampled DOM bounding rects at `390px` viewport (`EC-E15-07`):
/// enforces `getBoundingClientRect().right <= 390` and `el.scrollWidth <= el.clientWidth`.
pub fn verify_390px_element_bounds(
    samples: &[ElementBoundsSample],
) -> Result<(), Vec<GenuiGuardViolation>> {
    let mut violations = Vec::new();
    for el in samples {
        if el.right > GENUI_MOBILE_VIEWPORT_WIDTH_PX + 0.5 {
            violations.push(GenuiGuardViolation {
                code: "GENUI_390_ELEMENT_RIGHT_OVERFLOW".to_string(),
                message: format!(
                    "Element '{}' right={:.1}px exceeds 390px viewport bound",
                    el.selector, el.right
                ),
                severity: GenuiGuardSeverity::Error,
            });
        }
        if el.scroll_width > el.client_width + 0.5 {
            violations.push(GenuiGuardViolation {
                code: "GENUI_390_ELEMENT_SCROLL_OVERFLOW".to_string(),
                message: format!(
                    "Element '{}' scrollWidth={:.1}px exceeds clientWidth={:.1}px",
                    el.selector, el.scroll_width, el.client_width
                ),
                severity: GenuiGuardSeverity::Error,
            });
        }
    }
    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

fn selector_matches_target(selector_compact: &str, target_kind: &str) -> bool {
    match target_kind {
        "tabpanel" => {
            selector_compact.contains("[role=\"tabpanel\"]")
                || selector_compact.contains("[role='tabpanel']")
                || selector_compact.contains("[role=tabpanel]")
        }
        "hidden" => selector_compact.contains("[hidden]"),
        "collapsed" => {
            selector_compact.contains("[data-genui-collapsed=\"true\"]")
                || selector_compact.contains("[data-genui-collapsed='true']")
                || selector_compact.contains("[data-genui-collapsed=true]")
        }
        "details" => selector_compact
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .any(|tok| tok == "details"),
        _ => false,
    }
}

/// Verifies `@media print` enforces expanded DOM tabs/accordions (`[role="tabpanel"]`, `[hidden]`,
/// `[data-genui-collapsed="true"]`, `details`) plus `opacity: 1 !important`,
/// `transform: none !important`, `transition: none !important`, and `animation: none !important`
/// strictly INSIDE balanced `@media print { ... }` blocks (`EC-E15-08`, `BS-04`).
pub fn check_media_print_freeze_contract(
    html_or_css: &str,
) -> Result<(), Vec<GenuiGuardViolation>> {
    let (stylesheets, _) = extract_css_sources(html_or_css);
    let mut print_bodies = Vec::new();

    for css in stylesheets {
        for block in parse_css_blocks(&css) {
            if is_media_print_prelude(&block.prelude) {
                print_bodies.push(block.body);
            }
        }
    }

    let mut violations = Vec::new();
    if print_bodies.is_empty() {
        violations.push(GenuiGuardViolation {
            code: "GENUI_PRINT_MISSING_MEDIA_BLOCK".to_string(),
            message: "Missing `@media print { ... }` rule for deterministic PDF/print export"
                .to_string(),
            severity: GenuiGuardSeverity::Error,
        });
        return Err(violations);
    }

    let mut expanded_targets: BTreeSet<&'static str> = BTreeSet::new();
    let mut print_rule_decls_compact = String::new();

    for print_body in print_bodies {
        for inner in parse_css_blocks(&print_body) {
            let decls_compact = compact_lower_ascii(&inner.body);
            print_rule_decls_compact.push_str(&decls_compact);
            print_rule_decls_compact.push(';');

            let reveals_dom = decls_compact.contains("display:block!important")
                || decls_compact.contains("visibility:visible!important");
            if reveals_dom {
                for part in inner.prelude.split(',') {
                    let sel_compact = compact_lower_ascii(part);
                    for kind in ["tabpanel", "hidden", "collapsed", "details"] {
                        if selector_matches_target(&sel_compact, kind) {
                            expanded_targets.insert(kind);
                        }
                    }
                }
            }
        }
    }

    let missing_targets: Vec<&str> = ["tabpanel", "hidden", "collapsed", "details"]
        .into_iter()
        .filter(|t| !expanded_targets.contains(t))
        .collect();
    if !missing_targets.is_empty() {
        violations.push(GenuiGuardViolation {
            code: "GENUI_PRINT_TABS_NOT_EXPANDED".to_string(),
            message: format!(
                "@media print must force expanded DOM rendering (display: block !important) for [role=\"tabpanel\"], [hidden], [data-genui-collapsed=\"true\"], and details (missing: {})",
                missing_targets.join(", ")
            ),
            severity: GenuiGuardSeverity::Error,
        });
    }

    for (needle, code, label) in [
        (
            "opacity:1!important",
            "GENUI_PRINT_MISSING_OPACITY_FREEZE",
            "opacity: 1 !important",
        ),
        (
            "transform:none!important",
            "GENUI_PRINT_MISSING_TRANSFORM_FREEZE",
            "transform: none !important",
        ),
        (
            "transition:none!important",
            "GENUI_PRINT_MISSING_TRANSITION_FREEZE",
            "transition: none !important",
        ),
        (
            "animation:none!important",
            "GENUI_PRINT_MISSING_ANIMATION_FREEZE",
            "animation: none !important",
        ),
    ] {
        if !print_rule_decls_compact.contains(needle) {
            violations.push(GenuiGuardViolation {
                code: code.to_string(),
                message: format!("@media print must declare `{label}`"),
                severity: GenuiGuardSeverity::Error,
            });
        }
    }

    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

/// Validates and sanitizes an HTML/SVG GenUI fragment using static quote-aware & entity-decoded
/// security checks, `html_forge::sanitize_html_with_profile(SanitizeProfile::AppPreview)`,
/// SVG `viewBox` + `<text>`/`<tspan>` legibility checks, and optional `390px` + `@media print` freeze checks.
pub fn validate_and_sanitize_genui_fragment(
    raw_html: &str,
    require_svg_viewbox: bool,
    require_print_and_responsive: bool,
) -> GenuiGuardReport {
    let mut violations = Vec::new();
    scan_forbidden_static_patterns(raw_html, &mut violations);

    let (sanitized_html, sanitized_sha256) = if violations.is_empty() {
        match sanitize_html_with_profile(raw_html, SanitizeProfile::AppPreview) {
            Ok((clean, sha)) => {
                scan_forbidden_static_patterns(&clean, &mut violations);
                (Some(clean), Some(sha))
            }
            Err(err) => {
                violations.push(GenuiGuardViolation {
                    code: "GENUI_HTML_FORGE_REJECTED".to_string(),
                    message: format!("html_forge rejected GenUI fragment: {err}"),
                    severity: GenuiGuardSeverity::Error,
                });
                (None, None)
            }
        }
    } else {
        (None, None)
    };

    let inspect_target = sanitized_html.as_deref().unwrap_or(raw_html);
    let (svg_count, has_valid_svg_viewbox) =
        validate_svg_viewbox_and_text(inspect_target, require_svg_viewbox, &mut violations);

    let responsive_res = check_responsive_390_contract(inspect_target);
    let has_responsive_390_contract = responsive_res.is_ok();
    if require_print_and_responsive {
        if let Err(v) = responsive_res {
            violations.extend(v);
        }
    }

    let print_res = check_media_print_freeze_contract(inspect_target);
    let has_print_freeze_css = match &print_res {
        Ok(()) => true,
        Err(v) => !v.iter().any(|x| x.code.starts_with("GENUI_PRINT_MISSING_")),
    };
    let has_print_expanded_tabs_css = match &print_res {
        Ok(()) => true,
        Err(v) => !v.iter().any(|x| {
            x.code == "GENUI_PRINT_MISSING_MEDIA_BLOCK" || x.code == "GENUI_PRINT_TABS_NOT_EXPANDED"
        }),
    };
    if require_print_and_responsive {
        if let Err(v) = print_res {
            violations.extend(v);
        }
    }

    let passed = !violations
        .iter()
        .any(|v| v.severity == GenuiGuardSeverity::Error);

    GenuiGuardReport {
        passed,
        sanitized_html: if passed { sanitized_html } else { None },
        sanitized_sha256: if passed { sanitized_sha256 } else { None },
        svg_count,
        has_valid_svg_viewbox,
        has_print_freeze_css,
        has_print_expanded_tabs_css,
        has_responsive_390_contract,
        violations,
    }
}

/// Strict helper for `diagram-infographic` outputs: requires clean sanitization, valid `<svg viewBox>`,
/// responsive `390px` containment, and `@media print` expanded-tab freeze CSS.
pub fn sanitize_genui_diagram_html(
    raw_html: &str,
) -> Result<(String, String), Vec<GenuiGuardViolation>> {
    let report = validate_and_sanitize_genui_fragment(raw_html, true, true);
    if report.passed {
        if let (Some(html), Some(sha)) = (report.sanitized_html, report.sanitized_sha256) {
            return Ok((html, sha));
        }
    }
    Err(report.violations)
}
