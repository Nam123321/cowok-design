// @story 19.1
// @implements Safe Web Research Tool (cowok_web_research), HTTPS/SSRF/DNS-Pinning/Redirect Guards, License/ToS Firewall & IDPI Nonce Wrapping
use std::fmt;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64_STD, Engine as _};
use rand::rngs::OsRng;
use rand::RngCore;
use rea_bridge::{
    evaluate_license_and_tos, sanitize_design_only_text, validate_public_url_ssrf,
    validate_socket_addr_ssrf, FirewallError, FirewallVerdict,
};
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION, LOCATION, USER_AGENT};
use reqwest::{redirect::Policy, Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::json;

/// Maximum extracted plain-text bytes returned from a fetched URL or README (256 KiB).
pub const MAX_WEB_RESEARCH_TEXT_BYTES: usize = 256 * 1024;
/// Maximum raw response bytes streamed before stripping scripts/styles (1 MiB).
pub const MAX_WEB_RESEARCH_RAW_BYTES: usize = 1024 * 1024;
/// Maximum manual redirect hops permitted for a single fetch.
pub const MAX_REDIRECT_HOPS: usize = 3;
/// Per-request HTTP timeout in seconds.
pub const WEB_RESEARCH_TIMEOUT_SECS: u64 = 12;
/// Scoped Agy CLI `--settings` JSON payload when session-only web search is opted in.
pub const AGY_WEB_SEARCH_SETTINGS_JSON: &str =
    r#"{"permissions":{"allow":["custom(tool:search_web)"]}}"#;

const WEB_RESEARCH_USER_AGENT: &str = "cowok-design-web-research/1.0";
const GITHUB_API_ACCEPT: &str = "application/vnd.github+json";
const GITHUB_API_VERSION_HEADER: &str = "X-GitHub-Api-Version";
const GITHUB_API_VERSION_VALUE: &str = "2022-11-28";
const MAX_GITHUB_SEGMENT_LEN: usize = 100;
const MAX_GITHUB_TREE_ENTRIES: usize = 200;
const NONCE_BYTES_LEN: usize = 16;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct WebResearchRequest {
    pub action: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub max_bytes: Option<usize>,
}

#[derive(Debug, Clone)]
pub struct WebResearchConfig {
    pub web_research_enabled: bool,
    pub agy_allow_web_search: bool,
    pub github_token: Option<String>,
}

impl Default for WebResearchConfig {
    fn default() -> Self {
        Self {
            web_research_enabled: true,
            agy_allow_web_search: false,
            github_token: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebResearchError {
    pub code: String,
    pub status_label: String,
    pub user_message: String,
}

impl WebResearchError {
    pub fn new(
        code: impl Into<String>,
        status_label: impl Into<String>,
        user_message: impl Into<String>,
    ) -> Self {
        Self {
            code: code.into(),
            status_label: status_label.into(),
            user_message: user_message.into(),
        }
    }
}

impl fmt::Display for WebResearchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} ({}): {}",
            self.status_label, self.code, self.user_message
        )
    }
}

impl std::error::Error for WebResearchError {}

/// Returns scoped `--settings` CLI arguments ONLY when session-only web search is explicitly allowed.
/// Never emits `--dangerously-skip-permissions`.
pub fn build_agy_web_search_settings_arg(allow: bool) -> Option<(&'static str, &'static str)> {
    if allow {
        Some(("--settings", AGY_WEB_SEARCH_SETTINGS_JSON))
    } else {
        None
    }
}

/// Checks whether air-gapped mode is enabled via `COWOK_AIRGAPPED=1`.
fn is_airgapped_env() -> bool {
    std::env::var("COWOK_AIRGAPPED").is_ok_and(|v| v.trim() == "1")
}

fn check_research_enabled(
    cfg: &WebResearchConfig,
    airgapped: bool,
) -> Result<(), WebResearchError> {
    if airgapped {
        return Err(WebResearchError::new(
            "AIRGAPPED_DISABLED",
            "Air-Gapped Mode Active",
            "Web research is blocked while COWOK_AIRGAPPED=1 is set.",
        ));
    }
    if !cfg.web_research_enabled {
        return Err(WebResearchError::new(
            "WEB_RESEARCH_DISABLED",
            "Web Research Disabled",
            "Enable Web Research in Settings > AI > Agents before fetching external URLs or GitHub repositories.",
        ));
    }
    Ok(())
}

fn map_firewall_error(err: FirewallError) -> WebResearchError {
    match err {
        FirewallError::ProhibitedPort { port } => WebResearchError::new(
            "PROHIBITED_PORT",
            "Prohibited Port",
            format!("Port {port} is blocked by workspace isolation policy."),
        ),
        FirewallError::CredentialsInUrl => WebResearchError::new(
            "CREDENTIALS_IN_URL",
            "Credentials Blocked",
            "URLs containing embedded usernames or passwords are not permitted.",
        ),
        FirewallError::DisallowedScheme(scheme) => WebResearchError::new(
            "HTTPS_REQUIRED",
            "HTTPS Required",
            format!("Scheme '{scheme}' is blocked; only https:// URLs are permitted."),
        ),
        FirewallError::SsrfBlockedHost { host, reason } => WebResearchError::new(
            "SSRF_BLOCKED",
            "Private/Local Network Blocked",
            format!("Blocked non-public host '{host}': {reason}"),
        ),
        FirewallError::InvalidUrl(detail) => WebResearchError::new(
            "INVALID_URL",
            "Invalid URL",
            format!("Could not parse URL: {detail}"),
        ),
    }
}

/// Enforces strict HTTPS, no embedded credentials, and SSRF/prohibited-port rules.
pub fn validate_https_public_url(raw_url: &str) -> Result<Url, WebResearchError> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err(WebResearchError::new(
            "INVALID_URL",
            "Invalid URL",
            "A non-empty https:// URL is required.",
        ));
    }
    let parsed = Url::parse(trimmed).map_err(|e| {
        WebResearchError::new(
            "INVALID_URL",
            "Invalid URL",
            format!("Could not parse URL: {e}"),
        )
    })?;
    if parsed.scheme() != "https" {
        return Err(WebResearchError::new(
            "HTTPS_REQUIRED",
            "HTTPS Required",
            format!(
                "Scheme '{}' is blocked; only https:// URLs are permitted.",
                parsed.scheme()
            ),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(WebResearchError::new(
            "CREDENTIALS_IN_URL",
            "Credentials Blocked",
            "URLs containing embedded usernames or passwords are not permitted.",
        ));
    }
    validate_public_url_ssrf(trimmed).map_err(map_firewall_error)
}

/// Resolves a redirect `Location` header against `current_url` and re-runs full HTTPS + SSRF validation.
fn resolve_and_validate_redirect_url(
    current_url: &Url,
    location: &str,
) -> Result<Url, WebResearchError> {
    let trimmed = location.trim();
    if trimmed.is_empty() {
        return Err(WebResearchError::new(
            "INVALID_REDIRECT",
            "Invalid Redirect",
            "Upstream returned an empty Location redirect header.",
        ));
    }
    let next_url = current_url.join(trimmed).map_err(|e| {
        WebResearchError::new(
            "INVALID_REDIRECT",
            "Invalid Redirect",
            format!("Could not resolve redirect target '{trimmed}': {e}"),
        )
    })?;
    validate_https_public_url(next_url.as_str())
}

fn validate_and_pin_addrs(addrs: &[SocketAddr]) -> Result<Vec<SocketAddr>, WebResearchError> {
    if addrs.is_empty() {
        return Err(WebResearchError::new(
            "DNS_RESOLUTION_FAILED",
            "DNS Resolution Failed",
            "Hostname resolved to no IP addresses.",
        ));
    }
    for &addr in addrs {
        validate_socket_addr_ssrf(addr).map_err(map_firewall_error)?;
    }
    Ok(addrs.to_vec())
}

async fn build_pinned_https_client(
    url: &Url,
    extra_headers: HeaderMap,
) -> Result<Client, WebResearchError> {
    let raw_host = url.host_str().ok_or_else(|| {
        WebResearchError::new("INVALID_URL", "Invalid URL", "Missing host in URL.")
    })?;
    let host = raw_host.trim_matches(['[', ']']);
    let port = url.port_or_known_default().unwrap_or(443);

    let pinned_addrs = if let Ok(ip) = host.parse::<IpAddr>() {
        validate_and_pin_addrs(&[SocketAddr::new(ip, port)])?
    } else {
        let resolved: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
            .await
            .map_err(|e| {
                WebResearchError::new(
                    "DNS_RESOLUTION_FAILED",
                    "DNS Resolution Failed",
                    format!("Failed to resolve host '{host}': {e}"),
                )
            })?
            .collect();
        validate_and_pin_addrs(&resolved)?
    };

    Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(WEB_RESEARCH_TIMEOUT_SECS))
        .default_headers(extra_headers)
        .resolve_to_addrs(host, &pinned_addrs)
        .build()
        .map_err(|e| {
            WebResearchError::new(
                "HTTP_CLIENT_ERROR",
                "HTTP Client Error",
                format!("Failed to initialize HTTP client: {e}"),
            )
        })
}

fn default_headers(github_token: Option<&str>) -> Result<HeaderMap, WebResearchError> {
    let mut headers = HeaderMap::new();
    headers.insert(
        USER_AGENT,
        HeaderValue::from_static(WEB_RESEARCH_USER_AGENT),
    );
    if let Some(token) = github_token.map(str::trim).filter(|t| !t.is_empty()) {
        let bearer = format!("Bearer {token}");
        let val = HeaderValue::from_str(&bearer).map_err(|_| {
            WebResearchError::new(
                "INVALID_GITHUB_TOKEN",
                "Invalid GitHub Token",
                "Configured GitHub token contains invalid HTTP header characters.",
            )
        })?;
        headers.insert(AUTHORIZATION, val);
    }
    Ok(headers)
}

async fn send_ssrf_pinned_get(
    initial_url: &str,
    mut headers: HeaderMap,
) -> Result<(reqwest::Response, Url, usize), WebResearchError> {
    let mut current_url = validate_https_public_url(initial_url)?;
    let mut hops = 0usize;

    loop {
        let client = build_pinned_https_client(&current_url, headers.clone()).await?;
        let resp = client.get(current_url.clone()).send().await.map_err(|e| {
            WebResearchError::new(
                "UPSTREAM_REQUEST_FAILED",
                "Request Failed",
                format!(
                    "Network request to '{}' failed: {e}",
                    current_url.host_str().unwrap_or("")
                ),
            )
        })?;

        if resp.status().is_redirection() {
            if hops >= MAX_REDIRECT_HOPS {
                return Err(WebResearchError::new(
                    "TOO_MANY_REDIRECTS",
                    "Too Many Redirects",
                    format!("Exceeded maximum of {MAX_REDIRECT_HOPS} redirect hops."),
                ));
            }
            let location = resp
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| {
                    WebResearchError::new(
                        "INVALID_REDIRECT",
                        "Invalid Redirect",
                        "Upstream returned a redirect status without a valid Location header.",
                    )
                })?;
            let next_url = resolve_and_validate_redirect_url(&current_url, location)?;
            let same_origin = next_url.scheme().eq_ignore_ascii_case(current_url.scheme())
                && next_url.host_str().map(|h| h.to_ascii_lowercase())
                    == current_url.host_str().map(|h| h.to_ascii_lowercase())
                && next_url.port_or_known_default() == current_url.port_or_known_default();
            if !same_origin {
                headers.remove(reqwest::header::AUTHORIZATION);
            }
            current_url = next_url;
            hops += 1;
            continue;
        }

        return Ok((resp, current_url, hops));
    }
}

async fn read_bounded_body(
    mut resp: reqwest::Response,
    max_bytes: usize,
) -> Result<(Vec<u8>, bool), WebResearchError> {
    let mut buf = Vec::with_capacity(max_bytes.min(64 * 1024));
    let mut truncated = false;
    while let Some(chunk) = resp.chunk().await.map_err(|e| {
        WebResearchError::new(
            "BODY_READ_FAILED",
            "Read Failed",
            format!("Failed reading response body: {e}"),
        )
    })? {
        let remaining = max_bytes.saturating_sub(buf.len());
        if remaining == 0 {
            truncated = true;
            break;
        }
        if chunk.len() > remaining {
            buf.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        buf.extend_from_slice(&chunk);
    }
    Ok((buf, truncated))
}

fn find_ascii_case_insensitive(haystack: &str, needle: &str, from: usize) -> Option<usize> {
    let h_bytes = haystack.as_bytes();
    let n_bytes = needle.as_bytes();
    if n_bytes.is_empty() || from + n_bytes.len() > h_bytes.len() {
        return None;
    }
    for i in from..=(h_bytes.len() - n_bytes.len()) {
        if h_bytes[i..i + n_bytes.len()].eq_ignore_ascii_case(n_bytes) {
            return Some(i);
        }
    }
    None
}

fn matches_tag_name_boundary(bytes: &[u8], after_name_idx: usize) -> bool {
    match bytes.get(after_name_idx) {
        None => true,
        Some(b) => matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b'>' | b'/'),
    }
}

/// Removes `<script>...</script>` and `<style>...</style>` blocks cleanly (case-insensitive).
/// Unclosed `<script>` or `<style>` tags drop the remainder of the document to prevent leaking code.
pub fn strip_script_and_style_blocks(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let bytes = html.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            let rest = &html[i..];
            let matched_tag = if rest.len() >= 7
                && rest.as_bytes()[..7].eq_ignore_ascii_case(b"<script")
                && matches_tag_name_boundary(bytes, i + 7)
            {
                Some(("script", 7usize))
            } else if rest.len() >= 6
                && rest.as_bytes()[..6].eq_ignore_ascii_case(b"<style")
                && matches_tag_name_boundary(bytes, i + 6)
            {
                Some(("style", 6usize))
            } else {
                None
            };

            if let Some((tag, name_len)) = matched_tag {
                let open_end = match html[i + name_len..].find('>') {
                    Some(rel) => i + name_len + rel,
                    None => break,
                };
                if open_end > i + name_len && bytes[open_end - 1] == b'/' {
                    i = open_end + 1;
                    out.push(' ');
                    continue;
                }
                let close_needle = format!("</{tag}");
                let mut search_from = open_end + 1;
                let mut closed = false;
                while let Some(close_start) =
                    find_ascii_case_insensitive(html, &close_needle, search_from)
                {
                    let after_close = close_start + close_needle.len();
                    if matches_tag_name_boundary(bytes, after_close) {
                        if let Some(gt_rel) = html[after_close..].find('>') {
                            i = after_close + gt_rel + 1;
                            out.push(' ');
                            closed = true;
                            break;
                        }
                        i = bytes.len();
                        closed = true;
                        break;
                    }
                    search_from = after_close;
                }
                if !closed {
                    break;
                }
                continue;
            }
        }
        let ch = html[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

fn decode_basic_html_entities(text: &str) -> String {
    text.replace("&nbsp;", " ")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// Extracts bounded plain text from HTML or raw text, stripping scripts, styles, and tags.
pub fn extract_plain_text(raw: &str, looks_like_html: bool) -> String {
    let stripped = if looks_like_html {
        let no_blocks = strip_script_and_style_blocks(raw);
        let mut text = String::with_capacity(no_blocks.len());
        let mut in_tag = false;
        let mut last_was_ws = true;
        for ch in no_blocks.chars() {
            match ch {
                '<' => {
                    in_tag = true;
                    if !last_was_ws {
                        text.push(' ');
                        last_was_ws = true;
                    }
                }
                '>' if in_tag => {
                    in_tag = false;
                }
                _ if in_tag => {}
                c if c.is_whitespace() => {
                    if !last_was_ws {
                        text.push(' ');
                        last_was_ws = true;
                    }
                }
                c => {
                    text.push(c);
                    last_was_ws = false;
                }
            }
        }
        decode_basic_html_entities(&text)
    } else {
        raw.to_string()
    };
    stripped.trim().to_string()
}

/// Truncates a string to at most `max_bytes` on a valid UTF-8 character boundary.
pub fn truncate_utf8_bytes(input: &str, max_bytes: usize) -> (&str, bool) {
    if input.len() <= max_bytes {
        return (input, false);
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    (&input[..end], true)
}

fn generate_untrusted_nonce() -> String {
    let mut bytes = [0u8; NONCE_BYTES_LEN];
    OsRng.fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(NONCE_BYTES_LEN * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn neutralize_closing_untrusted_tag(text: &str) -> String {
    let needle = "</untrusted_data";
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;
    while let Some(pos) = find_ascii_case_insensitive(text, needle, cursor) {
        out.push_str(&text[cursor..pos]);
        out.push_str("&lt;/untrusted_data");
        cursor = pos + needle.len();
    }
    out.push_str(&text[cursor..]);
    out
}

/// Wraps untrusted external text inside `<untrusted_data label="web_research" nonce="<hex>">...</untrusted_data>`.
pub fn wrap_untrusted_web_research(text: &str, nonce: &str) -> String {
    let safe_body = neutralize_closing_untrusted_tag(text);
    format!(
        "<untrusted_data label=\"web_research\" nonce=\"{nonce}\">\n{safe_body}\n</untrusted_data>"
    )
}

fn validate_github_segment(seg: &str, label: &str) -> Result<String, WebResearchError> {
    if seg.is_empty() || seg.len() > MAX_GITHUB_SEGMENT_LEN {
        return Err(WebResearchError::new(
            "INVALID_REPO",
            "Invalid GitHub Repository",
            format!("GitHub {label} must be 1..={MAX_GITHUB_SEGMENT_LEN} characters."),
        ));
    }
    let lower = seg.to_ascii_lowercase();
    if seg == "."
        || seg == ".."
        || seg.contains("..")
        || lower.contains("%2e")
        || lower.contains("%2f")
        || lower.contains("%5c")
    {
        return Err(WebResearchError::new(
            "INVALID_REPO",
            "Invalid GitHub Repository",
            format!("GitHub {label} contains forbidden traversal characters."),
        ));
    }
    if !seg
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    {
        return Err(WebResearchError::new(
            "INVALID_REPO",
            "Invalid GitHub Repository",
            format!("GitHub {label} may only contain ASCII alphanumeric, '_', '.', or '-'."),
        ));
    }
    Ok(seg.to_string())
}

/// Parses `owner/repo` or `https://github.com/<owner>/<repo>` strictly.
pub fn parse_github_repo(raw: &str) -> Result<(String, String), WebResearchError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(WebResearchError::new(
            "INVALID_REPO",
            "Invalid GitHub Repository",
            "Provide a repository as 'owner/repo' or 'https://github.com/owner/repo'.",
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("%2e")
        || lower.contains("%2f")
        || lower.contains("%5c")
        || trimmed.contains('\\')
    {
        return Err(WebResearchError::new(
            "INVALID_REPO",
            "Invalid GitHub Repository",
            "Repository reference contains forbidden encoded or backslash characters.",
        ));
    }

    let path_part = if trimmed.contains("://") {
        let parsed = validate_https_public_url(trimmed)?;
        let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
        if host != "github.com" {
            return Err(WebResearchError::new(
                "INVALID_REPO",
                "Invalid GitHub Repository",
                format!("Expected host 'github.com', got '{host}'."),
            ));
        }
        if parsed.query().is_some() || parsed.fragment().is_some() {
            return Err(WebResearchError::new(
                "INVALID_REPO",
                "Invalid GitHub Repository",
                "GitHub repository URL must not include query strings or fragments.",
            ));
        }
        parsed.path().trim_matches('/').to_string()
    } else {
        trimmed.trim_matches('/').to_string()
    };

    let segments: Vec<&str> = path_part.split('/').collect();
    if segments.len() != 2 {
        return Err(WebResearchError::new(
            "INVALID_REPO",
            "Invalid GitHub Repository",
            "Repository must contain exactly two segments: 'owner/repo'.",
        ));
    }
    let owner = validate_github_segment(segments[0], "owner")?;
    let raw_repo = segments[1].strip_suffix(".git").unwrap_or(segments[1]);
    let repo = validate_github_segment(raw_repo, "repo")?;
    Ok((owner, repo))
}

fn check_github_status(
    resp: &reqwest::Response,
    endpoint_label: &str,
) -> Result<(), WebResearchError> {
    let status = resp.status();
    if status == StatusCode::TOO_MANY_REQUESTS || status == StatusCode::FORBIDDEN {
        let remaining = resp
            .headers()
            .get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("unknown");
        let retry_after = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok());
        let is_rate_limited = status == StatusCode::TOO_MANY_REQUESTS || remaining == "0";
        if is_rate_limited {
            let hint = match retry_after {
                Some(secs) => format!(" Retry after {secs}s or add a GitHub token."),
                None => " Wait before retrying or configure a GitHub token.".to_string(),
            };
            return Err(WebResearchError::new(
                "GITHUB_RATE_LIMITED",
                "GitHub Rate-Limited",
                format!("GitHub API rate limit reached on {endpoint_label} (HTTP {status}).{hint}"),
            ));
        }
        return Err(WebResearchError::new(
            "GITHUB_FORBIDDEN",
            "GitHub Access Denied",
            format!("GitHub API returned HTTP {status} for {endpoint_label}."),
        ));
    }
    if !status.is_success() {
        return Err(WebResearchError::new(
            "UPSTREAM_HTTP_ERROR",
            "Upstream Request Failed",
            format!("GitHub API returned HTTP {status} for {endpoint_label}."),
        ));
    }
    Ok(())
}

fn evaluate_and_wrap_content(
    license_spdx: &str,
    source_url: &str,
    raw_text: &str,
    max_bytes: usize,
) -> Result<(String, serde_json::Value, usize, Vec<String>, bool), WebResearchError> {
    // Evaluate License/ToS firewall on the FULL extracted content before truncation
    // so small caller-supplied maxBytes cannot hide AGPL/GPL/ToS-prohibited notices.
    let decision = evaluate_license_and_tos(license_spdx, source_url, raw_text);
    if decision.verdict == FirewallVerdict::Reject {
        return Err(WebResearchError::new(
            "LICENSE_TOS_RESTRICTED",
            "License/ToS Restricted",
            format!(
                "Source blocked by License/ToS firewall ({}): {}",
                decision.policy_rule, decision.reason
            ),
        ));
    }
    let (bounded_text, text_truncated) = truncate_utf8_bytes(raw_text, max_bytes);
    let sanitized = sanitize_design_only_text(bounded_text);
    let nonce = generate_untrusted_nonce();
    let wrapped = wrap_untrusted_web_research(&sanitized.sanitized_text, &nonce);
    let firewall_json = json!({
        "verdict": decision.verdict.as_str(),
        "normalizedLicense": decision.normalized_license,
        "policyRule": decision.policy_rule,
        "reason": decision.reason,
    });
    Ok((
        wrapped,
        firewall_json,
        sanitized.sanitized_secrets_count,
        sanitized.stripped_categories,
        text_truncated,
    ))
}

/// Strips control/zero-width chars, neutralizes closing `</untrusted_data` tags, sanitizes secrets,
/// and truncates cleanly on a UTF-8 boundary for GitHub metadata/tree fields.
fn sanitize_github_metadata_field(raw: &str, max_len: usize) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|ch| {
            !ch.is_control()
                && !matches!(
                    *ch,
                    '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{2060}' | '\u{FEFF}' | '\u{202A}'
                        ..='\u{202E}'
                )
        })
        .collect();
    let tag_safe = neutralize_closing_untrusted_tag(&cleaned);
    let sanitized = sanitize_design_only_text(&tag_safe).sanitized_text;
    truncate_utf8_bytes(&sanitized, max_len).0.to_string()
}

const MAX_GITHUB_META_FIELD_BYTES: usize = 256;
const MAX_GITHUB_DESCRIPTION_BYTES: usize = 1024;

fn effective_max_bytes(req_max: Option<usize>) -> usize {
    req_max
        .unwrap_or(MAX_WEB_RESEARCH_TEXT_BYTES)
        .clamp(1, MAX_WEB_RESEARCH_TEXT_BYTES)
}

async fn execute_fetch_url(
    req: &WebResearchRequest,
    _cfg: &WebResearchConfig,
) -> Result<serde_json::Value, WebResearchError> {
    let raw_url = req.url.as_deref().ok_or_else(|| {
        WebResearchError::new(
            "MISSING_URL",
            "Missing URL",
            "Action 'fetch_url' requires a 'url' field.",
        )
    })?;
    let max_bytes = effective_max_bytes(req.max_bytes);
    // Never send GITHUB_TOKEN to arbitrary external fetch_url hosts.
    let headers = default_headers(None)?;
    let (resp, final_url, redirect_hops) = send_ssrf_pinned_get(raw_url, headers).await?;
    let status = resp.status();
    if !status.is_success() {
        return Err(WebResearchError::new(
            "UPSTREAM_HTTP_ERROR",
            "Upstream Request Failed",
            format!("Upstream server returned HTTP {status}."),
        ));
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let (raw_body, raw_truncated) = read_bounded_body(resp, MAX_WEB_RESEARCH_RAW_BYTES).await?;
    let body_text = String::from_utf8_lossy(&raw_body);
    let body_trimmed = body_text.trim_start();
    let looks_like_html = content_type.contains("html")
        || body_trimmed
            .get(..9)
            .is_some_and(|p| p.eq_ignore_ascii_case("<!doctype"))
        || body_trimmed
            .get(..5)
            .is_some_and(|p| p.eq_ignore_ascii_case("<html"));
    let extracted = extract_plain_text(&body_text, looks_like_html);

    let (wrapped, firewall, sanitized_secrets_count, stripped_categories, text_truncated) =
        evaluate_and_wrap_content("UNKNOWN_PUBLIC", final_url.as_str(), &extracted, max_bytes)?;

    Ok(json!({
        "ok": true,
        "action": "fetch_url",
        "sourceUrl": final_url.as_str(),
        "httpStatus": status.as_u16(),
        "contentType": content_type,
        "redirectHops": redirect_hops,
        "truncated": raw_truncated || text_truncated,
        "firewall": firewall,
        "sanitizedSecretsCount": sanitized_secrets_count,
        "strippedCategories": stripped_categories,
        "content": wrapped,
    }))
}

async fn fetch_github_json(
    url: &str,
    headers: HeaderMap,
    endpoint_label: &str,
    allow_not_found: bool,
) -> Result<Option<serde_json::Value>, WebResearchError> {
    let (resp, _, _) = send_ssrf_pinned_get(url, headers).await?;
    if allow_not_found && resp.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    check_github_status(&resp, endpoint_label)?;
    let (body, _) = read_bounded_body(resp, MAX_WEB_RESEARCH_RAW_BYTES).await?;
    let parsed: serde_json::Value = serde_json::from_slice(&body).map_err(|e| {
        WebResearchError::new(
            "INVALID_UPSTREAM_JSON",
            "Invalid GitHub Response",
            format!("Failed to parse JSON from {endpoint_label}: {e}"),
        )
    })?;
    Ok(Some(parsed))
}

fn decode_github_readme_content(readme_json: &serde_json::Value) -> String {
    let Some(encoded) = readme_json.get("content").and_then(|v| v.as_str()) else {
        return String::new();
    };
    let encoding = readme_json
        .get("encoding")
        .and_then(|v| v.as_str())
        .unwrap_or("base64");
    if encoding.eq_ignore_ascii_case("base64") {
        let compact: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
        match B64_STD.decode(compact.as_bytes()) {
            Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
            Err(_) => String::new(),
        }
    } else {
        encoded.to_string()
    }
}

/// Rejects private or internal GitHub repositories so host `GITHUB_TOKEN` never leaks private data.
pub(crate) fn ensure_github_repo_is_public(
    meta: &serde_json::Value,
) -> Result<(), WebResearchError> {
    let is_private = meta
        .get("private")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let visibility = meta
        .get("visibility")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if is_private || visibility == "private" || visibility == "internal" {
        return Err(WebResearchError::new(
            "PRIVATE_REPO_FORBIDDEN",
            "Private Repository Blocked",
            "Refusing to fetch private or internal GitHub repository metadata/contents.",
        ));
    }
    Ok(())
}

async fn execute_github_repo(
    req: &WebResearchRequest,
    cfg: &WebResearchConfig,
) -> Result<serde_json::Value, WebResearchError> {
    let raw_repo = req
        .repo
        .as_deref()
        .or(req.url.as_deref())
        .ok_or_else(|| {
            WebResearchError::new(
                "MISSING_REPO",
                "Missing GitHub Repository",
                "Action 'github_repo' requires a 'repo' field ('owner/repo' or 'https://github.com/owner/repo').",
            )
        })?;
    let (owner, repo) = parse_github_repo(raw_repo)?;
    let max_bytes = effective_max_bytes(req.max_bytes);
    let mut headers = default_headers(cfg.github_token.as_deref())?;
    headers.insert(ACCEPT, HeaderValue::from_static(GITHUB_API_ACCEPT));
    headers.insert(
        GITHUB_API_VERSION_HEADER,
        HeaderValue::from_static(GITHUB_API_VERSION_VALUE),
    );

    let base_api = format!("https://api.github.com/repos/{owner}/{repo}");
    let html_url = format!("https://github.com/{owner}/{repo}");

    let meta = fetch_github_json(&base_api, headers.clone(), "repo metadata", false)
        .await?
        .ok_or_else(|| {
            WebResearchError::new(
                "REPO_NOT_FOUND",
                "Repository Not Found",
                format!("GitHub repository '{owner}/{repo}' was not found."),
            )
        })?;
    ensure_github_repo_is_public(&meta)?;

    let tree_json = fetch_github_json(
        &format!("{base_api}/contents"),
        headers.clone(),
        "repo tree",
        true,
    )
    .await?;
    let readme_json =
        fetch_github_json(&format!("{base_api}/readme"), headers, "repo README", true).await?;

    let license_spdx = meta
        .get("license")
        .and_then(|l| l.get("spdx_id"))
        .and_then(|s| s.as_str())
        .unwrap_or("UNKNOWN_PUBLIC");
    let description = meta
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let readme_text = readme_json
        .as_ref()
        .map(decode_github_readme_content)
        .unwrap_or_default();

    let combined_text =
        format!("Repository: {owner}/{repo}\nDescription: {description}\n\n{readme_text}");
    let (wrapped, firewall, sanitized_secrets_count, stripped_categories, text_truncated) =
        evaluate_and_wrap_content(license_spdx, &html_url, &combined_text, max_bytes)?;

    let tree_entries: Vec<serde_json::Value> = tree_json
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .take(MAX_GITHUB_TREE_ENTRIES)
        .map(|item| {
            json!({
                "name": sanitize_github_metadata_field(
                    item.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                    MAX_GITHUB_META_FIELD_BYTES,
                ),
                "path": sanitize_github_metadata_field(
                    item.get("path").and_then(|v| v.as_str()).unwrap_or(""),
                    MAX_GITHUB_META_FIELD_BYTES,
                ),
                "type": sanitize_github_metadata_field(
                    item.get("type").and_then(|v| v.as_str()).unwrap_or(""),
                    64,
                ),
                "size": item.get("size").and_then(|v| v.as_u64()).unwrap_or(0),
            })
        })
        .collect();

    Ok(json!({
        "ok": true,
        "action": "github_repo",
        "repo": format!("{owner}/{repo}"),
        "sourceUrl": html_url,
        "metadata": {
            "fullName": sanitize_github_metadata_field(
                meta.get("full_name").and_then(|v| v.as_str()).unwrap_or(""),
                MAX_GITHUB_META_FIELD_BYTES,
            ),
            "description": sanitize_github_metadata_field(description, MAX_GITHUB_DESCRIPTION_BYTES),
            "stars": meta.get("stargazers_count").and_then(|v| v.as_u64()).unwrap_or(0),
            "defaultBranch": sanitize_github_metadata_field(
                meta.get("default_branch").and_then(|v| v.as_str()).unwrap_or(""),
                MAX_GITHUB_META_FIELD_BYTES,
            ),
            "language": sanitize_github_metadata_field(
                meta.get("language").and_then(|v| v.as_str()).unwrap_or(""),
                64,
            ),
            "licenseSpdx": sanitize_github_metadata_field(license_spdx, 64),
        },
        "tree": tree_entries,
        "truncated": text_truncated,
        "firewall": firewall,
        "sanitizedSecretsCount": sanitized_secrets_count,
        "strippedCategories": stripped_categories,
        "content": wrapped,
    }))
}

fn execute_web_search(
    req: &WebResearchRequest,
    cfg: &WebResearchConfig,
) -> Result<serde_json::Value, WebResearchError> {
    if !cfg.agy_allow_web_search {
        return Err(WebResearchError::new(
            "WEB_SEARCH_REQUIRES_OPT_IN",
            "Web Search Opt-In Required",
            "Web search is disabled by default. Enable session-only Agy web search in Settings > AI > Agents.",
        ));
    }
    let query = req.query.as_deref().map(str::trim).unwrap_or("");
    if query.is_empty() {
        return Err(WebResearchError::new(
            "MISSING_QUERY",
            "Missing Search Query",
            "Action 'web_search' requires a non-empty 'query' field.",
        ));
    }
    let settings_arg = build_agy_web_search_settings_arg(true);
    let sanitized_query = sanitize_design_only_text(query).sanitized_text;
    Ok(json!({
        "ok": true,
        "action": "web_search",
        "status": "opt_in_enabled",
        "scope": "session-only",
        "query": sanitized_query,
        "settingsArg": settings_arg.map(|(flag, val)| vec![flag, val]),
        "note": "Use the scoped Agy search_web tool permission for live search results.",
    }))
}

async fn execute_web_research_inner(
    req: WebResearchRequest,
    cfg: &WebResearchConfig,
    airgapped: bool,
) -> Result<serde_json::Value, WebResearchError> {
    check_research_enabled(cfg, airgapped)?;
    match req.action.trim() {
        "fetch_url" => execute_fetch_url(&req, cfg).await,
        "github_repo" => execute_github_repo(&req, cfg).await,
        "web_search" => execute_web_search(&req, cfg),
        other => Err(WebResearchError::new(
            "INVALID_ACTION",
            "Unsupported Action",
            format!("Unsupported action '{other}'. Expected 'fetch_url', 'github_repo', or 'web_search'."),
        )),
    }
}

/// Executes a guarded web research request (`fetch_url`, `github_repo`, or `web_search`).
pub async fn execute_web_research(
    req: WebResearchRequest,
    cfg: &WebResearchConfig,
) -> Result<serde_json::Value, WebResearchError> {
    execute_web_research_inner(req, cfg, is_airgapped_env()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    #[test]
    fn rejects_loopback_private_ipv4_mapped_ipv6_cgnat_and_prohibited_ports() {
        let blocked = [
            "http://example.com/page",
            "file:///etc/passwd",
            "https://127.0.0.1/secret",
            "https://localhost/admin",
            "https://10.0.0.5/internal",
            "https://172.16.4.1/internal",
            "https://192.168.1.10/router",
            "https://169.254.169.254/latest/meta-data",
            "https://100.64.0.1/cgnat",
            "https://[::1]/local",
            "https://[::ffff:127.0.0.1]/mapped",
            "https://[::ffff:10.0.0.1]/mapped-private",
            "https://[fd00::1]/ula",
            "https://example.com:8080/api",
            "https://example.com:8788/api",
            "https://example.com:21184/api",
            "https://example.com:37226/api",
            "https://example.com:47921/api",
            "https://example.com:6379/redis",
            "https://user:pass@example.com/private",
        ];
        for raw in blocked {
            assert!(
                validate_https_public_url(raw).is_err(),
                "Expected URL to be blocked: {raw}"
            );
        }
        assert_eq!(
            validate_https_public_url("https://example.com:8080/api")
                .unwrap_err()
                .status_label,
            "Prohibited Port"
        );
        assert_eq!(
            validate_https_public_url("https://127.0.0.1/secret")
                .unwrap_err()
                .status_label,
            "Private/Local Network Blocked"
        );
        assert_eq!(
            validate_https_public_url("https://user:pass@example.com/private")
                .unwrap_err()
                .code,
            "CREDENTIALS_IN_URL"
        );
        assert_eq!(
            validate_https_public_url("http://example.com/page")
                .unwrap_err()
                .code,
            "HTTPS_REQUIRED"
        );

        let public = validate_https_public_url("https://example.com/docs").expect("public https");
        assert_eq!(public.scheme(), "https");

        assert!(validate_and_pin_addrs(&[SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(100, 64, 1, 2)),
            443
        )])
        .is_err());
        assert!(validate_and_pin_addrs(&[SocketAddr::new(
            IpAddr::V6(Ipv6Addr::new(0, 0, 0, 0, 0, 0xffff, 0x7f00, 0x0001)),
            443
        )])
        .is_err());
        assert!(validate_and_pin_addrs(&[SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34)),
            443
        )])
        .is_ok());
    }

    #[test]
    fn redirect_helper_rejects_private_ip_http_credentials_and_prohibited_port() {
        let base = Url::parse("https://example.com/start").expect("valid base");
        assert!(resolve_and_validate_redirect_url(&base, "https://127.0.0.1/admin").is_err());
        assert!(
            resolve_and_validate_redirect_url(&base, "https://169.254.169.254/latest").is_err()
        );
        assert!(resolve_and_validate_redirect_url(&base, "http://example.com/downgrade").is_err());
        assert!(resolve_and_validate_redirect_url(&base, "https://example.com:8788/api").is_err());
        assert!(
            resolve_and_validate_redirect_url(&base, "https://admin:secret@example.com/x").is_err()
        );
        let ok = resolve_and_validate_redirect_url(&base, "/docs/getting-started")
            .expect("relative https redirect allowed");
        assert_eq!(ok.as_str(), "https://example.com/docs/getting-started");
    }

    #[test]
    fn github_repo_parser_rejects_traversal_extra_segments_and_non_github_hosts() {
        let valid = [
            ("owner/repo", ("owner", "repo")),
            ("https://github.com/vercel/next.js", ("vercel", "next.js")),
            (
                "https://github.com/foo-bar/baz_qux.git",
                ("foo-bar", "baz_qux"),
            ),
        ];
        for (raw, (exp_owner, exp_repo)) in valid {
            let (owner, repo) = parse_github_repo(raw).expect(raw);
            assert_eq!(owner, exp_owner);
            assert_eq!(repo, exp_repo);
        }

        let invalid = [
            "../secret",
            "owner/..",
            "owner/repo/extra",
            "owner/%2e%2e",
            "https://github.com/owner/repo/tree/main",
            "https://github.com/owner/repo?tab=readme",
            "https://evil.com/owner/repo",
            "http://github.com/owner/repo",
            "https://user:pass@github.com/owner/repo",
            "owner\\repo",
            "",
        ];
        for raw in invalid {
            assert!(
                parse_github_repo(raw).is_err(),
                "Expected GitHub repo input to be rejected: {raw}"
            );
        }
    }

    #[test]
    fn strips_script_and_style_blocks_and_extracts_plain_text() {
        let html = r#"<!DOCTYPE html>
<html>
  <head>
    <style type="text/css">body { color: red; }</style>
    <SCRIPT src="evil.js">alert('xss')</SCRIPT>
  </head>
  <body>
    <h1>Hello &amp; Welcome</h1>
    <p>Docs content here.</p>
    <script>console.log("hidden")"#;
        let extracted = extract_plain_text(html, true);
        assert!(extracted.contains("Hello & Welcome"));
        assert!(extracted.contains("Docs content here."));
        assert!(!extracted.contains("color: red"));
        assert!(!extracted.contains("alert("));
        assert!(!extracted.contains("console.log"));
    }

    #[test]
    fn truncates_to_256_kib_on_utf8_boundary_and_wraps_with_nonce() {
        let repeated = "é".repeat(MAX_WEB_RESEARCH_TEXT_BYTES);
        let (sliced, truncated) = truncate_utf8_bytes(&repeated, MAX_WEB_RESEARCH_TEXT_BYTES);
        assert!(truncated);
        assert!(sliced.len() <= MAX_WEB_RESEARCH_TEXT_BYTES);
        assert!(std::str::from_utf8(sliced.as_bytes()).is_ok());

        let nonce = generate_untrusted_nonce();
        assert_eq!(nonce.len(), 32);
        assert!(nonce.bytes().all(|b| b.is_ascii_hexdigit()));
        let wrapped = wrap_untrusted_web_research("safe </untrusted_data> injected", &nonce);
        assert!(wrapped.starts_with(&format!(
            "<untrusted_data label=\"web_research\" nonce=\"{nonce}\">"
        )));
        assert!(wrapped.ends_with("</untrusted_data>"));
        assert_eq!(wrapped.matches("</untrusted_data>").count(), 1);
    }

    #[test]
    fn build_agy_web_search_settings_arg_never_emits_skip_permissions() {
        assert_eq!(build_agy_web_search_settings_arg(false), None);
        let (flag, payload) = build_agy_web_search_settings_arg(true).expect("enabled");
        assert_eq!(flag, "--settings");
        assert_eq!(
            payload,
            r#"{"permissions":{"allow":["custom(tool:search_web)"]}}"#
        );
        assert!(!payload.contains("dangerously-skip-permissions"));
    }

    #[tokio::test]
    async fn fails_closed_when_disabled_airgapped_or_web_search_not_opted_in() {
        let disabled_cfg = WebResearchConfig {
            web_research_enabled: false,
            agy_allow_web_search: false,
            github_token: None,
        };
        let req = WebResearchRequest {
            action: "fetch_url".to_string(),
            url: Some("https://example.com".to_string()),
            repo: None,
            query: None,
            max_bytes: None,
        };
        assert_eq!(
            execute_web_research_inner(req.clone(), &disabled_cfg, false)
                .await
                .unwrap_err()
                .code,
            "WEB_RESEARCH_DISABLED"
        );
        assert_eq!(
            execute_web_research_inner(req, &WebResearchConfig::default(), true)
                .await
                .unwrap_err()
                .code,
            "AIRGAPPED_DISABLED"
        );

        let search_req = WebResearchRequest {
            action: "web_search".to_string(),
            url: None,
            repo: None,
            query: Some("tailwind v4 tokens".to_string()),
            max_bytes: None,
        };
        assert_eq!(
            execute_web_research_inner(search_req.clone(), &WebResearchConfig::default(), false)
                .await
                .unwrap_err()
                .code,
            "WEB_SEARCH_REQUIRES_OPT_IN"
        );
        let ok = execute_web_research_inner(
            search_req,
            &WebResearchConfig {
                web_research_enabled: true,
                agy_allow_web_search: true,
                github_token: None,
            },
            false,
        )
        .await
        .expect("opt-in web search enabled");
        assert_eq!(ok["ok"], true);
        assert_eq!(ok["scope"], "session-only");
    }

    #[test]
    fn license_tos_firewall_rejects_restricted_content() {
        let err = evaluate_and_wrap_content(
            "AGPL-3.0",
            "https://example.com/lib",
            "Affero General Public License v3",
            MAX_WEB_RESEARCH_TEXT_BYTES,
        )
        .unwrap_err();
        assert_eq!(err.code, "LICENSE_TOS_RESTRICTED");
        assert_eq!(err.status_label, "License/ToS Restricted");
    }

    #[test]
    fn github_metadata_sanitizer_neutralizes_closing_tags_and_control_chars() {
        let dirty = "Nice\u{200B} repo\x07 </UNTRUSTED_DATA> injected";
        let cleaned = sanitize_github_metadata_field(dirty, MAX_GITHUB_DESCRIPTION_BYTES);
        assert!(!cleaned.contains('\u{200B}'));
        assert!(!cleaned.contains('\x07'));
        assert!(!cleaned.to_ascii_lowercase().contains("</untrusted_data"));
        assert!(cleaned.contains("Nice repo"));
    }

    #[test]
    fn ensure_github_repo_is_public_blocks_private_and_internal_repos() {
        assert!(
            ensure_github_repo_is_public(&json!({"private": false, "visibility": "public"}))
                .is_ok()
        );
        assert_eq!(
            ensure_github_repo_is_public(&json!({"private": true}))
                .unwrap_err()
                .code,
            "PRIVATE_REPO_FORBIDDEN"
        );
        assert_eq!(
            ensure_github_repo_is_public(&json!({"private": false, "visibility": "internal"}))
                .unwrap_err()
                .code,
            "PRIVATE_REPO_FORBIDDEN"
        );
    }
}
