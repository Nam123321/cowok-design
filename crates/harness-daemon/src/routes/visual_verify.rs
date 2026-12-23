// @story 19.4
// @implements AC-04, AC-05 (Headless Live Browser Visual Verification Loop `cowok_visual_verify`: Loopback CSP Server, Desktop 1440x900 & Mobile 390x844 Overflow/Console/Screenshot Receipts & Honest Unavailable Fallback)
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use html_forge::visual_qc::discover_local_chromium_binary;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Loopback alias mapped exclusively to `127.0.0.1` via Chromium `--host-resolver-rules`.
pub const PREVIEW_HOST: &str = "cowok-preview.local";
/// Desktop verification viewport width/height.
pub const DESKTOP_VIEWPORT: (u32, u32) = (1440, 900);
/// Mobile verification viewport width/height.
pub const MOBILE_VIEWPORT: (u32, u32) = (390, 844);
/// Maximum HTML payload accepted by `cowok_visual_verify` (2 MiB).
pub const MAX_VISUAL_VERIFY_HTML_BYTES: usize = 2 * 1024 * 1024;
/// Maximum DOM bytes captured from Chromium `--dump-dom` stdout (4 MiB).
pub const MAX_VISUAL_VERIFY_DOM_BYTES: usize = 4 * 1024 * 1024;
/// Default per-viewport Chromium execution timeout in milliseconds.
pub const DEFAULT_VISUAL_VERIFY_TIMEOUT_MS: u64 = 12_000;
/// Hard ceiling for per-viewport Chromium timeout in milliseconds.
pub const MAX_VISUAL_VERIFY_TIMEOUT_MS: u64 = 30_000;
/// Machine reason code returned when no local Chromium runtime is available.
pub const REASON_VISUAL_RUNTIME_UNAVAILABLE: &str = "VISUAL_RUNTIME_UNAVAILABLE";
/// Fallback static audit tool advertised when Chromium is unavailable.
pub const FALLBACK_STATIC_QC_TOOL: &str = "cowok_qc_audit";

const MAX_CONSOLE_ERRORS: usize = 50;
const MAX_CONSOLE_ERROR_LEN: usize = 512;

/// Builds a strict per-render Content-Security-Policy header using a random script nonce.
pub(crate) fn build_visual_verify_csp(csp_nonce: &str) -> String {
    format!(
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'nonce-{csp_nonce}'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
    )
}

fn generate_nonce_hex_128() -> String {
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VisualVerifyRequest {
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub artifact_path: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualVerifyViewportReport {
    pub viewport: String,
    pub width: u32,
    pub height: u32,
    pub scroll_width: u32,
    pub client_width: u32,
    pub has_horizontal_overflow: bool,
    pub console_errors: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screenshot_cas_sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screenshot_bytes_len: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screenshot_cas_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualVerifyReceipt {
    pub status: String,
    pub runtime_available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub browser_binary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_tool: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub desktop: Option<VisualVerifyViewportReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mobile: Option<VisualVerifyViewportReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub static_qc_summary: Option<serde_json::Value>,
}

/// Evaluates horizontal overflow (`scroll_width > client_width`) and normalizes console errors.
pub fn evaluate_overflow_and_console(
    scroll_width: u32,
    client_width: u32,
    console_errors: Vec<String>,
) -> (bool, Vec<String>) {
    let has_overflow = client_width > 0 && scroll_width > client_width;
    let mut cleaned = Vec::with_capacity(console_errors.len().min(MAX_CONSOLE_ERRORS));
    for raw in console_errors {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut end = trimmed.len().min(MAX_CONSOLE_ERROR_LEN);
        while end > 0 && !trimmed.is_char_boundary(end) {
            end -= 1;
        }
        let item = trimmed[..end].to_string();
        if !cleaned.contains(&item) {
            cleaned.push(item);
        }
        if cleaned.len() >= MAX_CONSOLE_ERRORS {
            break;
        }
    }
    (has_overflow, cleaned)
}

/// Builds an honest unavailable receipt when headless Chromium is not installed.
/// Never fabricates a PASS verdict or synthetic screenshots.
pub fn build_unavailable_receipt(
    static_qc_summary: Option<serde_json::Value>,
) -> VisualVerifyReceipt {
    VisualVerifyReceipt {
        status: REASON_VISUAL_RUNTIME_UNAVAILABLE.to_string(),
        runtime_available: false,
        browser_binary: None,
        fallback_tool: Some(FALLBACK_STATIC_QC_TOOL.to_string()),
        reason_code: Some(REASON_VISUAL_RUNTIME_UNAVAILABLE.to_string()),
        desktop: None,
        mobile: None,
        static_qc_summary,
    }
}

/// Loopback-only (`127.0.0.1:0`) HTTP preview server serving one HTML payload with strict CSP.
pub struct LoopbackPreviewServer {
    port: u16,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl LoopbackPreviewServer {
    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}/", self.port)
    }

    pub fn preview_url(&self) -> String {
        format!("http://{PREVIEW_HOST}:{}/", self.port)
    }

    pub fn port(&self) -> u16 {
        self.port
    }
}

impl Drop for LoopbackPreviewServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // Wake the blocking `accept()` call with a fast loopback connect.
        let _ = TcpStream::connect(("127.0.0.1", self.port));
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn handle_preview_connection(mut stream: TcpStream, html_bytes: &[u8], csp: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));

    let mut req_buf = [0u8; 4096];
    let Ok(n) = stream.read(&mut req_buf) else {
        return;
    };
    if n == 0 {
        return;
    }
    let req_line = std::str::from_utf8(&req_buf[..n])
        .ok()
        .and_then(|s| s.lines().next())
        .unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("");
    let path = raw_path.split('?').next().unwrap_or("");

    let is_allowed_root = method == "GET" && path == "/";
    if !is_allowed_root {
        let resp = format!(
            "HTTP/1.1 404 Not Found\r\nContent-Security-Policy: {csp}\r\nX-Content-Type-Options: nosniff\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found"
        );
        let _ = stream.write_all(resp.as_bytes());
        let _ = stream.flush();
        return;
    }

    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: {csp}\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        html_bytes.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(html_bytes);
    let _ = stream.flush();
}

/// Starts a loopback-only HTTP server on `127.0.0.1:0` enforcing a per-render strict CSP header.
pub fn start_loopback_preview_server(
    html: String,
    csp: String,
) -> Result<LoopbackPreviewServer, String> {
    if csp.contains('\r') || csp.contains('\n') {
        return Err("INVALID_CSP_HEADER: CSP header must not contain CRLF.".to_string());
    }
    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|e| format!("LOOPBACK_BIND_FAILED: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("LOOPBACK_ADDR_FAILED: {e}"))?
        .port();
    let stop = Arc::new(AtomicBool::new(false));
    let stop_worker = Arc::clone(&stop);
    let html_bytes = Arc::new(html.into_bytes());
    let csp_header = Arc::new(csp);

    let handle = thread::spawn(move || {
        for incoming in listener.incoming() {
            if stop_worker.load(Ordering::SeqCst) {
                break;
            }
            if let Ok(stream) = incoming {
                if stop_worker.load(Ordering::SeqCst) {
                    break;
                }
                handle_preview_connection(stream, &html_bytes, &csp_header);
            }
        }
    });

    Ok(LoopbackPreviewServer {
        port,
        stop,
        handle: Some(handle),
    })
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn tag_has_http_equiv_csp(tag_inner: &str) -> bool {
    let bytes = tag_inner.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let name_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let name = &tag_inner[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let value = if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i >= bytes.len() {
                ""
            } else if bytes[i] == b'"' || bytes[i] == b'\'' {
                let quote = bytes[i];
                i += 1;
                let val_start = i;
                while i < bytes.len() && bytes[i] != quote {
                    i += 1;
                }
                let val_end = i;
                if i < bytes.len() {
                    i += 1;
                }
                &tag_inner[val_start..val_end]
            } else {
                let val_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                &tag_inner[val_start..i]
            }
        } else {
            ""
        };
        if name.eq_ignore_ascii_case("http-equiv")
            && value.trim().eq_ignore_ascii_case("content-security-policy")
        {
            return true;
        }
    }
    false
}

/// Strips untrusted `<meta http-equiv="content-security-policy" ...>` tags (case-insensitive,
/// supporting double-quoted, single-quoted, and unquoted attribute values).
fn strip_meta_csp_tags(html: &str) -> String {
    let bytes = html.as_bytes();
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if html[i..].starts_with("<!--") {
                if let Some(end_rel) = html[i + 4..].find("-->") {
                    let end = i + 4 + end_rel + 3;
                    out.push_str(&html[i..end]);
                    i = end;
                    continue;
                }
            }
            if bytes.len() >= i + 6
                && bytes[i + 1..i + 5].eq_ignore_ascii_case(b"meta")
                && (bytes[i + 5].is_ascii_whitespace() || bytes[i + 5] == b'/')
            {
                let mut j = i + 5;
                let mut quote: Option<u8> = None;
                while j < bytes.len() {
                    let ch = bytes[j];
                    match quote {
                        Some(q) => {
                            if ch == q {
                                quote = None;
                            }
                        }
                        None => {
                            if ch == b'"' || ch == b'\'' {
                                quote = Some(ch);
                            } else if ch == b'>' {
                                break;
                            }
                        }
                    }
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == b'>' {
                    let inner = &html[i + 5..j];
                    if tag_has_http_equiv_csp(inner) {
                        i = j + 1;
                        continue;
                    }
                    out.push_str(&html[i..=j]);
                    i = j + 1;
                    continue;
                }
            }
            out.push('<');
            i += 1;
            continue;
        }
        let next_lt = html[i..]
            .find('<')
            .map(|rel| i + rel)
            .unwrap_or(bytes.len());
        out.push_str(&html[i..next_lt]);
        i = next_lt;
    }
    out
}

fn inject_visual_verify_probe(html: &str, csp_nonce: &str, probe_nonce: &str) -> String {
    let sanitized = strip_meta_csp_tags(html);
    let early_script = format!(
        r#"<script nonce="{csp_nonce}" data-cowok-visual-verify-init="true">
(function(){{
  if (window.__cowokVisualVerifyErrors) return;
  var errs = window.__cowokVisualVerifyErrors = [];
  window.addEventListener('error', function(ev) {{
    try {{
      var msg = (ev && ev.message) ? String(ev.message) : 'Uncaught runtime error';
      errs.push(msg);
    }} catch (_) {{}}
  }}, true);
  window.addEventListener('unhandledrejection', function(ev) {{
    try {{
      var r = ev ? ev.reason : null;
      errs.push(r && r.message ? String(r.message) : String(r || 'Unhandled rejection'));
    }} catch (_) {{}}
  }});
  var origError = console.error;
  console.error = function() {{
    try {{
      var parts = [];
      for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
      errs.push(parts.join(' '));
    }} catch (_) {{}}
    if (typeof origError === 'function') return origError.apply(console, arguments);
  }};
}})();
</script>"#
    );

    let marker_start = format!("__COWOK_VV_START_{probe_nonce}__");
    let marker_end = format!("__COWOK_VV_END_{probe_nonce}__");

    let report_script = format!(
        r#"<script nonce="{csp_nonce}" data-cowok-visual-verify-probe="true">
(function(){{
  function emit() {{
    try {{
      var de = document.documentElement;
      var payload = {{
        scrollWidth: de ? Math.ceil(de.scrollWidth || 0) : 0,
        clientWidth: de ? Math.ceil(de.clientWidth || window.innerWidth || 0) : Math.ceil(window.innerWidth || 0),
        consoleErrors: Array.isArray(window.__cowokVisualVerifyErrors) ? window.__cowokVisualVerifyErrors.slice(0, {MAX_CONSOLE_ERRORS}) : []
      }};
      var el = document.getElementById('__cowok_vv_metrics');
      if (!el) {{
        el = document.createElement('script');
        el.id = '__cowok_vv_metrics';
        el.type = 'application/json';
        (document.body || de).appendChild(el);
      }}
      el.textContent = '{marker_start}' + JSON.stringify(payload) + '{marker_end}';
    }} catch (_) {{}}
  }}
  if (document.readyState === 'complete') emit();
  else window.addEventListener('load', emit);
  setTimeout(emit, 250);
}})();
</script>"#
    );

    let lower = sanitized.to_ascii_lowercase();
    let with_early = if let Some(head_pos) = lower.find("<head") {
        if let Some(gt_rel) = lower[head_pos..].find('>') {
            let at = head_pos + gt_rel + 1;
            format!("{}\n{early_script}\n{}", &sanitized[..at], &sanitized[at..])
        } else {
            format!("{early_script}\n{sanitized}")
        }
    } else {
        format!("{early_script}\n{sanitized}")
    };

    let lower2 = with_early.to_ascii_lowercase();
    if let Some(body_end) = lower2.rfind("</body>") {
        format!(
            "{}\n{report_script}\n{}",
            &with_early[..body_end],
            &with_early[body_end..]
        )
    } else {
        format!("{with_early}\n{report_script}")
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawProbeMetrics {
    scroll_width: u32,
    client_width: u32,
    #[serde(default)]
    console_errors: Vec<String>,
}

/// Extracts `(scroll_width, client_width, console_errors)` from Chromium `--dump-dom` output.
/// Requires the per-render `probe_nonce` so untrusted HTML cannot forge probe metrics.
/// Returns `None` when `probe_nonce` is empty or markers are missing/malformed.
pub fn parse_probe_dom_metrics(dom: &str, probe_nonce: &str) -> Option<(u32, u32, Vec<String>)> {
    if probe_nonce.is_empty() {
        return None;
    }
    let marker_start = format!("__COWOK_VV_START_{probe_nonce}__");
    let marker_end = format!("__COWOK_VV_END_{probe_nonce}__");
    let start_idx = dom.rfind(&marker_start)?;
    let after_start = &dom[start_idx + marker_start.len()..];
    let end_idx = after_start.find(&marker_end)?;
    let json_slice = &after_start[..end_idx];
    let parsed = serde_json::from_str::<RawProbeMetrics>(json_slice).ok()?;
    Some((
        parsed.scroll_width,
        parsed.client_width,
        parsed.console_errors,
    ))
}

fn read_bounded_stream<R: Read>(reader: R, max_bytes: usize) -> Result<String, String> {
    let limit = (max_bytes as u64).saturating_add(1);
    let mut buf = Vec::new();
    reader
        .take(limit)
        .read_to_end(&mut buf)
        .map_err(|e| format!("VISUAL_DOM_READ_FAILED: {e}"))?;
    if buf.len() > max_bytes {
        return Err(format!(
            "VISUAL_DOM_TOO_LARGE: DOM output exceeded {max_bytes} byte limit."
        ));
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

fn wait_child_with_timeout(
    child: &mut Child,
    timeout: Duration,
) -> Result<Option<std::process::ExitStatus>, String> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(Some(status)),
            Ok(None) => {
                if Instant::now() >= deadline {
                    mcp_gateway::outbound_client::kill_process_group(child);
                    return Ok(None);
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                mcp_gateway::outbound_client::kill_process_group(child);
                return Err(format!("CHROMIUM_WAIT_FAILED: {e}"));
            }
        }
    }
}

/// Private `0o700` RAII temporary directory created atomically with `create_dir` (zero predictable names).
pub(crate) struct PrivateVerifyTempDir {
    path: std::path::PathBuf,
}

impl PrivateVerifyTempDir {
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for PrivateVerifyTempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

/// Creates a private `0o700` RAII temp directory for headless Chromium profiles and screenshots.
pub(crate) fn create_private_verify_tempdir() -> Result<PrivateVerifyTempDir, String> {
    let base = std::env::temp_dir();
    for _ in 0..4 {
        let candidate = base.join(format!("cowok-vv-{}", uuid::Uuid::new_v4().simple()));
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        match builder.create(&candidate) {
            Ok(()) => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o700))
                        .map_err(|e| format!("TEMPDIR_CHMOD_FAILED: {e}"))?;
                }
                return Ok(PrivateVerifyTempDir { path: candidate });
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("TEMPDIR_FAILED: {e}")),
        }
    }
    Err("TEMPDIR_FAILED: exhausted unique temp directory attempts".to_string())
}

/// Clears inherited host secrets from Chromium subprocesses and isolates it in its own process group.
pub(crate) fn configure_chromium_command(cmd: &mut Command, temp_root: &Path) {
    cmd.env_clear();
    let xdg_cfg = temp_root.join("config");
    let xdg_cache = temp_root.join("cache");
    let _ = std::fs::create_dir_all(&xdg_cfg);
    let _ = std::fs::create_dir_all(&xdg_cache);
    cmd.env("HOME", temp_root);
    cmd.env("TMPDIR", temp_root);
    cmd.env("XDG_CONFIG_HOME", xdg_cfg);
    cmd.env("XDG_CACHE_HOME", xdg_cache);
    if let Some(path_val) = std::env::var_os("PATH") {
        cmd.env("PATH", path_val);
    }
    #[cfg(target_os = "linux")]
    {
        for key in ["DISPLAY", "WAYLAND_DISPLAY"] {
            if let Some(val) = std::env::var_os(key) {
                cmd.env(key, val);
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
}

/// Builds sandboxed headless Chromium arguments.
/// `--no-sandbox` is omitted by default and only permitted on Linux when explicitly opted in via
/// `COWOK_VISUAL_VERIFY_ALLOW_LINUX_NO_SANDBOX=1`.
pub(crate) fn build_chromium_args(
    url: &str,
    width: u32,
    height: u32,
    prof_dir: &Path,
    shot_path: Option<&Path>,
) -> Vec<String> {
    let mut args = vec!["--headless=new".to_string(), "--disable-gpu".to_string()];
    #[cfg(target_os = "linux")]
    if std::env::var("COWOK_VISUAL_VERIFY_ALLOW_LINUX_NO_SANDBOX").as_deref() == Ok("1") {
        args.push("--no-sandbox".to_string());
    }
    args.extend([
        "--no-first-run".to_string(),
        "--no-default-browser-check".to_string(),
        "--disable-background-networking".to_string(),
        format!("--host-resolver-rules=MAP {PREVIEW_HOST} 127.0.0.1, MAP * ~NOTFOUND"),
        format!("--window-size={width},{height}"),
        "--virtual-time-budget=900".to_string(),
    ]);
    let prof_arg = format!("--user-data-dir={}", prof_dir.to_string_lossy());
    if let Some(path) = shot_path {
        args.push(prof_arg);
        args.push(format!("--screenshot={}", path.to_string_lossy()));
    } else {
        args.push("--dump-dom".to_string());
        args.push(prof_arg);
    }
    args.push(url.to_string());
    args
}

#[allow(clippy::too_many_arguments)]
fn capture_viewport(
    chrome_bin: &str,
    url: &str,
    label: &str,
    width: u32,
    height: u32,
    timeout: Duration,
    cas_dir: Option<&Path>,
    probe_nonce: &str,
) -> Result<VisualVerifyViewportReport, String> {
    let temp_dir = create_private_verify_tempdir()?;
    let prof_dir = temp_dir.path().join("profile");
    let shot_path = temp_dir.path().join("shot.png");

    // 1. Capture PNG screenshot from loopback preview server.
    let shot_args = build_chromium_args(url, width, height, &prof_dir, Some(&shot_path));
    let mut shot_cmd = Command::new(chrome_bin);
    configure_chromium_command(&mut shot_cmd, temp_dir.path());
    shot_cmd
        .args(&shot_args)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut shot_child = shot_cmd
        .spawn()
        .map_err(|e| format!("CHROMIUM_LAUNCH_FAILED: {e}"))?;
    let shot_status = wait_child_with_timeout(&mut shot_child, timeout)?;
    let Some(shot_exit) = shot_status else {
        return Err(format!(
            "VISUAL_VERIFY_TIMEOUT: screenshot timed out for {label}"
        ));
    };
    if !shot_exit.success() {
        return Err(format!(
            "VISUAL_PROBE_FAILED: screenshot Chromium exited with {shot_exit} for {label}"
        ));
    }

    let Some(png_bytes) = std::fs::read(&shot_path)
        .ok()
        .filter(|bytes| !bytes.is_empty())
    else {
        return Err(format!(
            "VISUAL_SCREENSHOT_MISSING: no PNG captured for {label}"
        ));
    };
    let sha = sha256_hex(&png_bytes);
    let screenshot_bytes_len = Some(png_bytes.len());
    let screenshot_cas_path = if let Some(dir) = cas_dir {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("VISUAL_CAS_WRITE_FAILED: cannot create CAS dir: {e}"))?;
        let target = dir.join(format!("{sha}.png"));
        if !target.exists() {
            std::fs::write(&target, &png_bytes)
                .map_err(|e| format!("VISUAL_CAS_WRITE_FAILED: cannot write CAS PNG: {e}"))?;
        }
        Some(target.to_string_lossy().into_owned())
    } else {
        None
    };
    let screenshot_cas_sha256 = Some(sha);

    // 2. Capture DOM metrics (scrollWidth / clientWidth / console errors).
    let dom_args = build_chromium_args(url, width, height, &prof_dir, None);
    let mut dom_cmd = Command::new(chrome_bin);
    configure_chromium_command(&mut dom_cmd, temp_dir.path());
    dom_cmd
        .args(&dom_args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut dom_child = dom_cmd
        .spawn()
        .map_err(|e| format!("CHROMIUM_LAUNCH_FAILED: {e}"))?;
    let stdout_reader = dom_child.stdout.take().map(|stdout| {
        thread::spawn(move || read_bounded_stream(stdout, MAX_VISUAL_VERIFY_DOM_BYTES))
    });
    let dom_status = wait_child_with_timeout(&mut dom_child, timeout)?;
    let dom_res = match stdout_reader {
        Some(handle) => handle
            .join()
            .map_err(|_| "VISUAL_DOM_READ_FAILED: stdout reader thread panicked".to_string())?,
        None => Ok(String::new()),
    };

    let Some(dom_exit) = dom_status else {
        return Err(format!(
            "VISUAL_VERIFY_TIMEOUT: DOM probe timed out for {label}"
        ));
    };
    let dom_out = dom_res?;
    if !dom_exit.success() {
        return Err(format!(
            "VISUAL_PROBE_FAILED: DOM probe Chromium exited with {dom_exit} for {label}"
        ));
    }

    let (scroll_width, client_width, raw_errors) = parse_probe_dom_metrics(&dom_out, probe_nonce)
        .ok_or_else(|| {
        format!("VISUAL_PROBE_FAILED: missing or malformed DOM probe metrics for {label}")
    })?;
    let (has_horizontal_overflow, console_errors) =
        evaluate_overflow_and_console(scroll_width, client_width, raw_errors);

    Ok(VisualVerifyViewportReport {
        viewport: label.to_string(),
        width,
        height,
        scroll_width,
        client_width,
        has_horizontal_overflow,
        console_errors,
        screenshot_cas_sha256,
        screenshot_bytes_len,
        screenshot_cas_path,
    })
}

fn is_denied_daemon_lock_path(rel_path: &str) -> bool {
    rel_path
        .split(['/', '\\'])
        .any(|seg| seg.eq_ignore_ascii_case("daemon.lock"))
}

fn resolve_html_input(
    req: &VisualVerifyRequest,
    project_root: Option<&Path>,
) -> Result<String, String> {
    if let Some(html) = req.html.as_deref() {
        if html.len() > MAX_VISUAL_VERIFY_HTML_BYTES {
            return Err(format!(
                "HTML_TOO_LARGE: html exceeds {MAX_VISUAL_VERIFY_HTML_BYTES} byte limit."
            ));
        }
        return Ok(html.to_string());
    }
    let Some(raw_path) = req
        .artifact_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Err("INVALID_INPUT: Provide either html or artifactPath.".to_string());
    };
    let Some(root) = project_root else {
        return Err(
            "PROJECT_ROOT_REQUIRED: artifactPath requires a jailed project root.".to_string(),
        );
    };
    if raw_path.contains('\0')
        || raw_path.starts_with('/')
        || raw_path.starts_with('\\')
        || raw_path.split(['/', '\\']).any(|seg| seg == "..")
    {
        return Err(
            "INVALID_ARTIFACT_PATH: artifactPath must be a relative path inside the project root."
                .to_string(),
        );
    }
    if super::workspace_files::is_denied_secret_or_vcs_path(raw_path)
        || is_denied_daemon_lock_path(raw_path)
    {
        return Err("SECRET_PATH_DENIED: Refusing to inspect secret or VCS path.".to_string());
    }
    let segments: Vec<&str> = raw_path
        .split(['/', '\\'])
        .filter(|seg| !seg.is_empty() && *seg != ".")
        .collect();
    if segments.is_empty() {
        return Err("INVALID_ARTIFACT_PATH: artifactPath must reference a file.".to_string());
    }
    let root_fd = super::fs_jail::open_dir_abs_nofollow(root)
        .map_err(|e| format!("ARTIFACT_NOT_FOUND: Cannot open project root: {e}"))?;
    let mut cur_dir: Option<std::os::fd::OwnedFd> = None;
    for dir_seg in &segments[..segments.len() - 1] {
        let parent_ref = cur_dir.as_ref().unwrap_or(&root_fd);
        let next =
            super::fs_jail::open_child_dir_fd_nofollow(parent_ref, std::ffi::OsStr::new(dir_seg))
                .map_err(|e| format!("INVALID_ARTIFACT_PATH: {e}"))?
                .ok_or_else(|| format!("ARTIFACT_NOT_FOUND: Directory '{dir_seg}' not found."))?;
        cur_dir = Some(next);
    }
    let parent_ref = cur_dir.as_ref().unwrap_or(&root_fd);
    let file_name = segments[segments.len() - 1];
    let bytes = super::fs_jail::read_file_in_dir_fd(
        parent_ref,
        std::ffi::OsStr::new(file_name),
        MAX_VISUAL_VERIFY_HTML_BYTES,
    )
    .map_err(|e| format!("ARTIFACT_READ_FAILED: Cannot read '{raw_path}': {e}"))?;
    String::from_utf8(bytes)
        .map_err(|_| format!("ARTIFACT_READ_FAILED: '{raw_path}' is not valid UTF-8."))
}

/// Executes headless live browser verification for Desktop `1440x900` and Mobile `390x844`.
/// Returns an honest `VISUAL_RUNTIME_UNAVAILABLE` receipt when Chromium is absent.
pub fn run_visual_verify(
    req: &VisualVerifyRequest,
    project_root: Option<&Path>,
    chromium_override: Option<Option<String>>,
    cas_dir: Option<&Path>,
    static_qc_summary: Option<serde_json::Value>,
) -> Result<VisualVerifyReceipt, String> {
    let raw_html = resolve_html_input(req, project_root)?;
    let chrome_bin = match chromium_override {
        Some(explicit) => explicit,
        None => discover_local_chromium_binary(),
    };
    let Some(chrome) = chrome_bin else {
        return Ok(build_unavailable_receipt(static_qc_summary));
    };

    let timeout_ms = req
        .timeout_ms
        .unwrap_or(DEFAULT_VISUAL_VERIFY_TIMEOUT_MS)
        .clamp(1_000, MAX_VISUAL_VERIFY_TIMEOUT_MS);
    let timeout = Duration::from_millis(timeout_ms);

    let csp_nonce = generate_nonce_hex_128();
    let probe_nonce = generate_nonce_hex_128();
    let csp = build_visual_verify_csp(&csp_nonce);

    let instrumented_html = inject_visual_verify_probe(&raw_html, &csp_nonce, &probe_nonce);
    let server = start_loopback_preview_server(instrumented_html, csp)?;
    let preview_url = server.preview_url();

    let desktop = capture_viewport(
        &chrome,
        &preview_url,
        "desktop",
        DESKTOP_VIEWPORT.0,
        DESKTOP_VIEWPORT.1,
        timeout,
        cas_dir,
        &probe_nonce,
    )?;
    let mobile = capture_viewport(
        &chrome,
        &preview_url,
        "mobile",
        MOBILE_VIEWPORT.0,
        MOBILE_VIEWPORT.1,
        timeout,
        cas_dir,
        &probe_nonce,
    )?;

    let has_defect = desktop.has_horizontal_overflow
        || mobile.has_horizontal_overflow
        || !desktop.console_errors.is_empty()
        || !mobile.console_errors.is_empty();

    Ok(VisualVerifyReceipt {
        status: if has_defect { "FAIL" } else { "PASS" }.to_string(),
        runtime_available: true,
        browser_binary: Some(chrome),
        fallback_tool: None,
        reason_code: if has_defect {
            Some("VISUAL_DEFECT_DETECTED".to_string())
        } else {
            None
        },
        desktop: Some(desktop),
        mobile: Some(mobile),
        static_qc_summary,
    })
}

/// Convenience wrapper using auto-discovered Chromium binary and default static summary.
pub fn run_visual_verify_default(
    req: &VisualVerifyRequest,
    project_root: Option<&Path>,
) -> Result<VisualVerifyReceipt, String> {
    run_visual_verify(req, project_root, None, None, None)
}

/// Builds a lightweight runtime-availability receipt from a discovered Chromium binary path.
/// Stores only the executable basename so full host directory paths are not leaked over HTTP.
pub(crate) fn build_runtime_status_receipt(chrome_bin: Option<String>) -> VisualVerifyReceipt {
    let Some(raw) = chrome_bin
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    else {
        return build_unavailable_receipt(None);
    };
    let basename = Path::new(&raw)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("chromium")
        .to_string();
    VisualVerifyReceipt {
        status: "PASS".to_string(),
        runtime_available: true,
        browser_binary: Some(basename),
        fallback_tool: None,
        reason_code: None,
        desktop: None,
        mobile: None,
        static_qc_summary: None,
    }
}

/// Probes local headless Chromium availability without spawning a browser process.
pub fn probe_visual_verify_runtime_status() -> VisualVerifyReceipt {
    build_runtime_status_receipt(discover_local_chromium_binary())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn overflow_and_console_evaluator_detects_overflow_and_dedups_errors() {
        let (ov, errs) = evaluate_overflow_and_console(
            520,
            390,
            vec![
                " TypeError: boom ".to_string(),
                "".to_string(),
                "TypeError: boom".to_string(),
                "ReferenceError: x is not defined".to_string(),
            ],
        );
        assert!(ov);
        assert_eq!(
            errs,
            vec!["TypeError: boom", "ReferenceError: x is not defined"]
        );

        let (no_ov, empty_errs) = evaluate_overflow_and_console(390, 390, Vec::new());
        assert!(!no_ov);
        assert!(empty_errs.is_empty());
    }

    #[test]
    fn unavailable_receipt_never_fabricates_pass() {
        let receipt =
            build_unavailable_receipt(Some(json!({ "verdict": "UNVERIFIED_NO_BROWSER" })));
        assert_eq!(receipt.status, "VISUAL_RUNTIME_UNAVAILABLE");
        assert!(!receipt.runtime_available);
        assert_eq!(
            receipt.reason_code.as_deref(),
            Some("VISUAL_RUNTIME_UNAVAILABLE")
        );
        assert_eq!(receipt.fallback_tool.as_deref(), Some("cowok_qc_audit"));
        assert!(receipt.desktop.is_none());
        assert!(receipt.mobile.is_none());
        assert!(receipt.browser_binary.is_none());

        let req = VisualVerifyRequest {
            html: Some("<!doctype html><html><body>Hello</body></html>".to_string()),
            ..Default::default()
        };
        let res = run_visual_verify(&req, None, Some(None), None, None)
            .expect("missing browser must return graceful unavailable receipt");
        assert_eq!(res.status, "VISUAL_RUNTIME_UNAVAILABLE");

        let avail = build_runtime_status_receipt(Some(
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".to_string(),
        ));
        assert_eq!(avail.status, "PASS");
        assert!(avail.runtime_available);
        assert_eq!(avail.browser_binary.as_deref(), Some("Google Chrome"));
        assert!(avail.reason_code.is_none());

        let unavail = build_runtime_status_receipt(None);
        assert_eq!(unavail.status, "VISUAL_RUNTIME_UNAVAILABLE");
        assert!(!unavail.runtime_available);
        assert_eq!(unavail.fallback_tool.as_deref(), Some("cowok_qc_audit"));
        assert!(!res.runtime_available);
    }

    #[test]
    fn default_chromium_args_enable_sandbox_and_block_loopback_bypass() {
        let prof = Path::new("/tmp/cowok-prof");
        let shot = Path::new("/tmp/cowok-shot.png");
        let shot_args = build_chromium_args(
            "http://cowok-preview.local:4567/",
            1440,
            900,
            prof,
            Some(shot),
        );
        assert!(!shot_args.iter().any(|arg| arg == "--no-sandbox"));
        assert!(!shot_args
            .iter()
            .any(|arg| arg.contains("EXCLUDE 127.0.0.1")));
        assert!(shot_args
            .iter()
            .any(|arg| arg
                == "--host-resolver-rules=MAP cowok-preview.local 127.0.0.1, MAP * ~NOTFOUND"));
        assert!(shot_args
            .iter()
            .any(|arg| arg == "--screenshot=/tmp/cowok-shot.png"));

        let dom_args =
            build_chromium_args("http://cowok-preview.local:4567/", 390, 844, prof, None);
        assert!(!dom_args.iter().any(|arg| arg == "--no-sandbox"));
        assert!(!dom_args.iter().any(|arg| arg.contains("EXCLUDE 127.0.0.1")));
        assert!(dom_args.iter().any(|arg| arg == "--dump-dom"));
    }

    #[test]
    fn build_visual_verify_csp_uses_per_render_nonce_without_script_unsafe_inline() {
        let n1 = generate_nonce_hex_128();
        let n2 = generate_nonce_hex_128();
        assert_eq!(n1.len(), 32);
        assert_eq!(n2.len(), 32);
        assert_ne!(n1, n2);
        assert!(n1.bytes().all(|ch| ch.is_ascii_hexdigit()));

        let csp = build_visual_verify_csp(&n1);
        assert!(csp.contains(&format!("script-src 'nonce-{n1}'")));
        assert!(!csp.contains("script-src 'unsafe-inline'"));
        assert!(csp.contains("connect-src 'none'"));
        assert!(csp.contains("frame-src 'none'"));
        assert!(csp.contains("object-src 'none'"));
        assert!(csp.contains("base-uri 'none'"));
        assert!(csp.contains("form-action 'none'"));
    }

    #[test]
    fn inject_probe_strips_meta_csp_and_tags_scripts_with_nonce() {
        let untrusted = concat!(
            "<!doctype html><html><head>",
            "<meta charset=\"utf-8\">",
            "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'unsafe-inline' > ignored\">",
            "<META HTTP-EQUIV='content-security-policy' content=\"default-src *\" />",
            "<meta http-equiv=content-security-policy content=allow-all>",
            "<meta name=\"viewport\" content=\"width=device-width\">",
            "<metadata>keep-me</metadata>",
            "</head><body><p>Chào thế giới</p></body></html>"
        );
        let csp_nonce = "0123456789abcdef0123456789abcdef";
        let probe_nonce = "fedcba9876543210fedcba9876543210";
        let out = inject_visual_verify_probe(untrusted, csp_nonce, probe_nonce);
        let lower = out.to_ascii_lowercase();
        assert!(!lower.contains("content-security-policy"));
        assert!(out.contains("<meta charset=\"utf-8\">"));
        assert!(out.contains("<meta name=\"viewport\" content=\"width=device-width\">"));
        assert!(out.contains("<metadata>keep-me</metadata>"));
        assert!(out.contains("Chào thế giới"));
        assert!(out.contains(&format!(
            "<script nonce=\"{csp_nonce}\" data-cowok-visual-verify-init=\"true\">"
        )));
        assert!(out.contains(&format!(
            "<script nonce=\"{csp_nonce}\" data-cowok-visual-verify-probe=\"true\">"
        )));
        assert!(out.contains(&format!("__COWOK_VV_START_{probe_nonce}__")));
        assert!(out.contains(&format!("__COWOK_VV_END_{probe_nonce}__")));
    }

    #[test]
    fn loopback_preview_server_enforces_strict_csp_and_blocks_other_paths() {
        let html = "<!doctype html><html><body><h1>Verify</h1></body></html>".to_string();
        let csp = build_visual_verify_csp("deadbeefdeadbeefdeadbeefdeadbeef");
        let server = start_loopback_preview_server(html.clone(), csp.clone())
            .expect("loopback preview server should bind 127.0.0.1:0");
        assert!(server.url().starts_with("http://127.0.0.1:"));
        assert!(server
            .preview_url()
            .starts_with("http://cowok-preview.local:"));

        let mut stream = TcpStream::connect(("127.0.0.1", server.port())).expect("connect root");
        stream
            .write_all(b"GET / HTTP/1.1\r\nHost: cowok-preview.local\r\nConnection: close\r\n\r\n")
            .expect("send request");
        let mut resp = String::new();
        stream.read_to_string(&mut resp).expect("read response");
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(resp.contains(&format!("Content-Security-Policy: {csp}")));
        assert!(resp.contains("X-Content-Type-Options: nosniff"));
        assert!(resp.contains("<h1>Verify</h1>"));

        let mut stream_index =
            TcpStream::connect(("127.0.0.1", server.port())).expect("connect index.html");
        stream_index
            .write_all(
                b"GET /index.html HTTP/1.1\r\nHost: cowok-preview.local\r\nConnection: close\r\n\r\n",
            )
            .expect("send index.html request");
        let mut resp_index = String::new();
        stream_index
            .read_to_string(&mut resp_index)
            .expect("read index.html response");
        assert!(resp_index.starts_with("HTTP/1.1 404 Not Found"));

        let mut stream2 = TcpStream::connect(("127.0.0.1", server.port())).expect("connect 404");
        stream2
            .write_all(
                b"GET /etc/passwd HTTP/1.1\r\nHost: cowok-preview.local\r\nConnection: close\r\n\r\n",
            )
            .expect("send 404 request");
        let mut resp2 = String::new();
        stream2
            .read_to_string(&mut resp2)
            .expect("read 404 response");
        assert!(resp2.starts_with("HTTP/1.1 404 Not Found"));
    }

    #[test]
    fn parse_probe_dom_metrics_requires_matching_probe_nonce() {
        let nonce = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
        let dom = format!(
            "<html><body><script id=\"__cowok_vv_metrics\" type=\"application/json\">__COWOK_VV_START_{nonce}__{{\"scrollWidth\":460,\"clientWidth\":390,\"consoleErrors\":[\"Uncaught Error\"]}}__COWOK_VV_END_{nonce}__</script></body></html>"
        );
        let (sw, cw, errs) = parse_probe_dom_metrics(&dom, nonce).expect("valid probe metrics");
        assert_eq!(sw, 460);
        assert_eq!(cw, 390);
        assert_eq!(errs, vec!["Uncaught Error"]);

        assert!(parse_probe_dom_metrics(&dom, "wrong-nonce").is_none());
        assert!(parse_probe_dom_metrics(&dom, "").is_none());
        assert!(parse_probe_dom_metrics("<html><body>broken</body></html>", nonce).is_none());
        let legacy = "<html><body>__COWOK_VISUAL_VERIFY_START__{\"scrollWidth\":10,\"clientWidth\":10,\"consoleErrors\":[]}__COWOK_VISUAL_VERIFY_END__</body></html>";
        assert!(parse_probe_dom_metrics(legacy, nonce).is_none());
    }

    #[test]
    fn read_bounded_stream_rejects_oversized_dom() {
        let ok = read_bounded_stream(std::io::Cursor::new(b"<html>ok</html>"), 32)
            .expect("within limit");
        assert_eq!(ok, "<html>ok</html>");

        let exact = read_bounded_stream(std::io::Cursor::new(vec![b'a'; 16]), 16)
            .expect("exact limit should pass");
        assert_eq!(exact.len(), 16);

        let err = read_bounded_stream(std::io::Cursor::new(vec![b'a'; 17]), 16)
            .expect_err("oversized stream must fail");
        assert!(err.starts_with("VISUAL_DOM_TOO_LARGE:"));
    }

    #[test]
    fn resolve_html_input_rejects_empty_and_missing_paths() {
        let err = run_visual_verify(
            &VisualVerifyRequest::default(),
            None,
            Some(None),
            None,
            None,
        )
        .expect_err("empty request must fail");
        assert!(err.starts_with("INVALID_INPUT:"));

        let err_abs = run_visual_verify(
            &VisualVerifyRequest {
                artifact_path: Some("/nonexistent/cowok-verify-missing.html".to_string()),
                ..Default::default()
            },
            Some(Path::new("/tmp")),
            Some(None),
            None,
            None,
        )
        .expect_err("absolute artifactPath must fail");
        assert!(err_abs.starts_with("INVALID_ARTIFACT_PATH:"));

        let err_secret = run_visual_verify(
            &VisualVerifyRequest {
                artifact_path: Some(".env".to_string()),
                ..Default::default()
            },
            Some(Path::new("/tmp")),
            Some(None),
            None,
            None,
        )
        .expect_err("secret artifactPath must fail");
        assert!(err_secret.starts_with("SECRET_PATH_DENIED:"));

        let err_lock = run_visual_verify(
            &VisualVerifyRequest {
                artifact_path: Some(".cowok-design/daemon.lock".to_string()),
                ..Default::default()
            },
            Some(Path::new("/tmp")),
            Some(None),
            None,
            None,
        )
        .expect_err("daemon.lock artifactPath must fail");
        assert!(err_lock.starts_with("SECRET_PATH_DENIED:"));
    }

    #[test]
    fn private_tempdir_is_0700_and_chromium_command_clears_secrets() {
        let dir = create_private_verify_tempdir().expect("private tempdir");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path())
                .expect("stat tempdir")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o700);
        }

        let mut cmd = Command::new("/bin/echo");
        configure_chromium_command(&mut cmd, dir.path());
        let envs: std::collections::HashMap<String, Option<String>> = cmd
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|val| val.to_string_lossy().into_owned()),
                )
            })
            .collect();
        let expected_root = dir.path().to_string_lossy().into_owned();
        assert_eq!(
            envs.get("HOME").and_then(|v| v.as_deref()),
            Some(expected_root.as_str())
        );
        assert_eq!(
            envs.get("TMPDIR").and_then(|v| v.as_deref()),
            Some(expected_root.as_str())
        );
        assert!(!envs.contains_key("GITHUB_TOKEN"));
        assert!(!envs.contains_key("OPENAI_API_KEY"));
    }
}
