//! Always-compiled client-edge PII/Secret scrubber & telemetry helpers (`Story 17.1`, `AC-04`).
//! Extracted from `cloud_admin_auth` & `cloud_admin_analytics` so public client releases
//! compiled without `--features cloud-control-plane` strip 100% of SuperAdmin modules & routes
//! while keeping client-edge PII redaction and host-client resolution intact.

// @story 17.1
// @implements AC-04

use axum::http::HeaderMap;
use serde_json::{Map, Value};
use spec_registry::SqlitePool;

use crate::support_edge::scrub_zero_pii;

pub const REDACTED_SECRET_TOKEN: &str = "[REDACTED_SECRET]";
pub const REDACTED_EMAIL_TOKEN: &str = "[REDACTED_EMAIL]";
pub const REDACTED_HOME_TOKEN: &str = "<HOME>";

const MAX_HOST_CLIENT_LEN: usize = 48;
const DEFAULT_HOST_CLIENT: &str = "daemon";

fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')
}

fn is_email_local_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'%' | b'+' | b'-')
}

fn is_email_domain_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-')
}

fn is_path_segment_char(b: u8) -> bool {
    !b.is_ascii_whitespace()
        && !matches!(b, b'/' | b'\\' | b'"' | b'\'' | b')' | b']' | b',' | b';')
}

fn scrub_prefixed_tokens(input: &str, prefixes: &[&str], min_suffix_len: usize) -> (String, usize) {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut count = 0;

    while i < bytes.len() {
        let mut matched = false;
        for prefix in prefixes {
            let p_bytes = prefix.as_bytes();
            if bytes[i..].starts_with(p_bytes) {
                let start = i + p_bytes.len();
                let mut end = start;
                while end < bytes.len() && is_token_char(bytes[end]) {
                    end += 1;
                }
                if end - start >= min_suffix_len {
                    out.push_str(REDACTED_SECRET_TOKEN);
                    i = end;
                    count += 1;
                    matched = true;
                    break;
                }
            }
        }
        if !matched {
            if let Some(ch) = input[i..].chars().next() {
                out.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        }
    }
    (out, count)
}

fn scrub_bearer_tokens(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut count = 0;

    while i < bytes.len() {
        if bytes.len().saturating_sub(i) >= 7
            && bytes[i..i + 6].eq_ignore_ascii_case(b"bearer")
            && matches!(bytes[i + 6], b' ' | b'\t')
        {
            let mut tok_start = i + 6;
            while tok_start < bytes.len() && matches!(bytes[tok_start], b' ' | b'\t') {
                tok_start += 1;
            }
            let mut tok_end = tok_start;
            while tok_end < bytes.len()
                && (is_token_char(bytes[tok_end]) || matches!(bytes[tok_end], b'=' | b'+' | b'/'))
            {
                tok_end += 1;
            }
            if tok_end - tok_start >= 8 {
                out.push_str("Bearer ");
                out.push_str(REDACTED_SECRET_TOKEN);
                i = tok_end;
                count += 1;
                continue;
            }
        }
        if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    (out, count)
}

fn scrub_jwts(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut count = 0;

    while i < bytes.len() {
        if bytes[i..].starts_with(b"eyJ") {
            let mut end = i;
            let mut dots = 0usize;
            while end < bytes.len()
                && (bytes[end].is_ascii_alphanumeric() || matches!(bytes[end], b'-' | b'_' | b'.'))
            {
                if bytes[end] == b'.' {
                    dots += 1;
                }
                end += 1;
            }
            if dots == 2 && end - i >= 24 {
                out.push_str(REDACTED_SECRET_TOKEN);
                i = end;
                count += 1;
                continue;
            }
        }
        if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    (out, count)
}

fn scrub_emails(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut count = 0;

    while i < bytes.len() {
        if is_email_local_char(bytes[i]) {
            let mut at_pos = i;
            while at_pos < bytes.len() && is_email_local_char(bytes[at_pos]) {
                at_pos += 1;
            }
            if at_pos > i && at_pos < bytes.len() && bytes[at_pos] == b'@' {
                let mut end = at_pos + 1;
                let mut has_dot = false;
                while end < bytes.len() && is_email_domain_char(bytes[end]) {
                    if bytes[end] == b'.' {
                        has_dot = true;
                    }
                    end += 1;
                }
                while end > at_pos + 1 && bytes[end - 1] == b'.' {
                    end -= 1;
                }
                let domain_part = &input[at_pos + 1..end];
                if has_dot
                    && domain_part.len() >= 4
                    && domain_part
                        .rsplit('.')
                        .next()
                        .map(|tld| tld.len() >= 2 && tld.bytes().all(|b| b.is_ascii_alphabetic()))
                        .unwrap_or(false)
                {
                    out.push_str(REDACTED_EMAIL_TOKEN);
                    i = end;
                    count += 1;
                    continue;
                }
            }
        }
        if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    (out, count)
}

fn scrub_home_paths(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut count = 0;

    while i < bytes.len() {
        let mut matched_len = 0usize;
        if bytes.len().saturating_sub(i) >= 7 && bytes[i..i + 7].eq_ignore_ascii_case(b"/users/") {
            matched_len = 7;
        } else if bytes.len().saturating_sub(i) >= 6
            && bytes[i..i + 6].eq_ignore_ascii_case(b"/home/")
        {
            matched_len = 6;
        } else if bytes.len().saturating_sub(i) >= 9
            && bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && (bytes[i + 2..i + 9].eq_ignore_ascii_case(b"\\users\\")
                || bytes[i + 2..i + 9].eq_ignore_ascii_case(b"/users/"))
        {
            matched_len = 9;
        }
        if matched_len > 0 {
            let mut end = i + matched_len;
            while end < bytes.len() && is_path_segment_char(bytes[end]) {
                end += 1;
            }
            if end > i + matched_len {
                out.push_str(REDACTED_HOME_TOKEN);
                i = end;
                count += 1;
                continue;
            }
        }
        if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    (out, count)
}

fn is_header_boundary(prev: Option<u8>) -> bool {
    match prev {
        None => true,
        Some(b) => {
            b.is_ascii_whitespace()
                || matches!(b, b';' | b',' | b'(' | b'[' | b'{' | b'"' | b'\'' | b'|')
        }
    }
}

fn scrub_inline_secret_headers(input: &str) -> (String, usize) {
    const HEADERS: [(&[u8], &str, bool); 3] = [
        (b"set-cookie:", "Set-Cookie: ", true),
        (b"cookie:", "Cookie: ", true),
        (b"x-api-key:", "x-api-key: ", false),
    ];
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut count = 0;

    while i < bytes.len() {
        let prev = if i > 0 { Some(bytes[i - 1]) } else { None };
        let mut matched = false;
        if is_header_boundary(prev) {
            for (pat, canonical, consume_to_eol) in HEADERS {
                if bytes.len().saturating_sub(i) >= pat.len()
                    && bytes[i..i + pat.len()].eq_ignore_ascii_case(pat)
                {
                    let mut val_start = i + pat.len();
                    while val_start < bytes.len() && matches!(bytes[val_start], b' ' | b'\t') {
                        val_start += 1;
                    }
                    let mut val_end = val_start;
                    while val_end < bytes.len() {
                        let b = bytes[val_end];
                        if matches!(b, b'\r' | b'\n' | b'"' | b'\'') {
                            break;
                        }
                        if !consume_to_eol
                            && (b.is_ascii_whitespace()
                                || matches!(b, b';' | b',' | b')' | b']' | b'}'))
                        {
                            break;
                        }
                        val_end += 1;
                    }
                    let val_slice = input[val_start..val_end].trim();
                    if !val_slice.is_empty() && val_slice != REDACTED_SECRET_TOKEN {
                        out.push_str(canonical);
                        out.push_str(REDACTED_SECRET_TOKEN);
                        i = val_end;
                        count += 1;
                        matched = true;
                        break;
                    }
                }
            }
        }
        if !matched {
            if let Some(ch) = input[i..].chars().next() {
                out.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        }
    }
    (out, count)
}

/// Defense-in-Depth PII & Secret Scrubber (client-edge & server-side).
/// Redacts `sk-*`, `sk_live_*`, `sk_test_*`, `AKIA*`, `ghp_*`, `AIza*`, JWTs, Bearer tokens,
/// inline `Cookie:` / `Set-Cookie:` / `x-api-key:` headers, emails, and user home paths.
pub fn scrub_server_pii(input: &str) -> (String, usize) {
    let mut total = 0usize;
    let (s0, c0) = scrub_inline_secret_headers(input);
    total += c0;
    let (s1, c1) = scrub_bearer_tokens(&s0);
    total += c1;
    let (s2, c2) = scrub_jwts(&s1);
    total += c2;
    let (s3, c3) = scrub_prefixed_tokens(
        &s2,
        &[
            "sk-proj-",
            "sk-ant-",
            "sk-live-",
            "sk-test-",
            "sk_live_",
            "sk_test_",
            "sk-",
            "AKIA",
            "ghp_",
            "gho_",
            "ghu_",
            "ghs_",
            "github_pat_",
            "AIza",
            "xoxb-",
            "xoxp-",
        ],
        8,
    );
    total += c3;
    let (s4, c4) = scrub_emails(&s3);
    total += c4;
    let (s5, c5) = scrub_home_paths(&s4);
    total += c5;
    (s5, total)
}

fn is_forbidden_secret_key(key: &str) -> bool {
    let normalized: String = key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    matches!(
        normalized.as_str(),
        "apikey"
            | "xapikey"
            | "authorization"
            | "cookie"
            | "setcookie"
            | "accesstoken"
            | "refreshtoken"
            | "password"
            | "secret"
            | "token"
            | "dotenv"
            | "env"
    )
}

/// Recursively scrubs JSON payloads, redacting forbidden secret keys and PII string patterns.
pub fn scrub_json_server_pii(value: &Value) -> (Value, usize) {
    match value {
        Value::String(s) => {
            let (clean, c) = scrub_server_pii(s);
            (Value::String(clean), c)
        }
        Value::Array(items) => {
            let mut total = 0usize;
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                let (clean, c) = scrub_json_server_pii(item);
                total += c;
                out.push(clean);
            }
            (Value::Array(out), total)
        }
        Value::Object(map) => {
            let mut total = 0usize;
            let mut out = Map::new();
            for (k, v) in map {
                if is_forbidden_secret_key(k) {
                    out.insert(k.clone(), Value::String(REDACTED_SECRET_TOKEN.to_string()));
                    total += 1;
                } else {
                    let (clean, c) = scrub_json_server_pii(v);
                    total += c;
                    out.insert(k.clone(), clean);
                }
            }
            (Value::Object(out), total)
        }
        other => (other.clone(), 0),
    }
}

pub(crate) fn sanitize_host_client(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || scrub_zero_pii(trimmed).redaction_count > 0 {
        return DEFAULT_HOST_CLIENT.to_string();
    }
    let token = trimmed
        .split(|c: char| c.is_ascii_whitespace() || c == '/')
        .next()
        .unwrap_or_default();
    let cleaned: String = token
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+'))
        .take(MAX_HOST_CLIENT_LEN)
        .collect();
    if cleaned.is_empty() {
        DEFAULT_HOST_CLIENT.to_string()
    } else {
        cleaned
    }
}

pub(crate) fn resolve_telemetry_host_client(headers: &HeaderMap, fallback: &str) -> String {
    let raw = headers
        .get("x-cowok-host-client")
        .or_else(|| headers.get("x-mcp-host-client"))
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback);
    sanitize_host_client(raw)
}

#[cfg(feature = "cloud-control-plane")]
pub(crate) fn record_activity_rollup_nonblocking(
    pool: &SqlitePool,
    transaction_type: &'static str,
    turns_count: i64,
    latency_ms: i64,
    had_error: bool,
    host_client: &str,
) {
    super::cloud_admin_analytics::record_activity_rollup_nonblocking(
        pool,
        transaction_type,
        turns_count,
        latency_ms,
        had_error,
        host_client,
    );
}

#[cfg(not(feature = "cloud-control-plane"))]
pub(crate) fn record_activity_rollup_nonblocking(
    _pool: &SqlitePool,
    _transaction_type: &'static str,
    _turns_count: i64,
    _latency_ms: i64,
    _had_error: bool,
    _host_client: &str,
) {
    // Compiled out in client-edge release builds (`default = []`).
}
