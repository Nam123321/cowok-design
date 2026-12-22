// @story 16.2
// @implements AC-06 (Official Zero-Token AGY /usage Quota Collector, 300s Single-Flight Cache & Circuit Breaker)
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};

use bot_fleet::resolve_provider_profile_dir_for_tenant;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::watch;

use crate::routes::byos_setup::check_passive_auth_in_home;
use crate::routes::doctor_usage::QuotaWindowDto;
use crate::routes::doctor_vault::resolve_cli_binary_path_pub;

pub const AGY_QUOTA_TTL_SECS: u64 = 300;
pub const AGY_FRESH_DEBOUNCE_SECS: u64 = 5;
pub const AGY_EXEC_TIMEOUT_SECS: u64 = 12;
pub const AGY_SIGKILL_ESCALATION_MS: u64 = 2_000;
pub const AGY_MAX_OUTPUT_BYTES: usize = 65_536;
pub const AGY_CIRCUIT_BREAKER_TTL_SECS: u64 = 1_800;
pub const EPOCH_ZERO_CUTOFF_MS: i64 = 86_400_000; // 1970-01-02T00:00:00Z
const MAX_QUOTA_GROUPS: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaGroupBucketDto {
    pub id: String,
    pub group_name: String,
    pub window_type: String,
    pub remaining_percent: f64,
    pub used_percent: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resets_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resets_at_epoch_ms: Option<i64>,
    pub reset_passed: bool,
}

#[derive(Debug, Clone)]
pub struct AgyQuotaCollectionResult {
    pub quota_status: String,
    pub quota_source: String,
    pub profile_key: String,
    pub switch_epoch: u64,
    pub five_hour: Option<QuotaWindowDto>,
    pub weekly: Option<QuotaWindowDto>,
    pub quota_groups: Vec<QuotaGroupBucketDto>,
    pub note: Option<String>,
    pub cache_age_seconds: u64,
    pub ttl_seconds: u64,
    pub authenticated_email: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
#[allow(clippy::large_enum_variant)]
pub enum AgyParseOutcome {
    Ok {
        five_hour: Option<QuotaWindowDto>,
        weekly: Option<QuotaWindowDto>,
        groups: Vec<QuotaGroupBucketDto>,
    },
    UnsupportedCliVersion,
    Invalid,
}

#[derive(Debug, Clone)]
struct CachedAgyEntry {
    result: AgyQuotaCollectionResult,
    cached_at: Instant,
    switch_epoch: u64,
}

type TenantProfileKey = (String, String);
type TenantFlightKey = (String, String, u64);

static AGY_CACHE: OnceLock<Mutex<HashMap<TenantProfileKey, CachedAgyEntry>>> = OnceLock::new();
static AGY_LAST_FRESH: OnceLock<Mutex<HashMap<TenantProfileKey, Instant>>> = OnceLock::new();
static AGY_IN_FLIGHT: OnceLock<
    Mutex<HashMap<TenantFlightKey, watch::Receiver<Option<AgyQuotaCollectionResult>>>>,
> = OnceLock::new();
static TRIPPED_AGY_VERSIONS: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();

fn cache_map() -> &'static Mutex<HashMap<TenantProfileKey, CachedAgyEntry>> {
    AGY_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn last_fresh_map() -> &'static Mutex<HashMap<TenantProfileKey, Instant>> {
    AGY_LAST_FRESH.get_or_init(|| Mutex::new(HashMap::new()))
}

fn in_flight_map(
) -> &'static Mutex<HashMap<TenantFlightKey, watch::Receiver<Option<AgyQuotaCollectionResult>>>> {
    AGY_IN_FLIGHT.get_or_init(|| Mutex::new(HashMap::new()))
}

fn tripped_versions() -> &'static Mutex<HashMap<String, Instant>> {
    TRIPPED_AGY_VERSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Clears all cached AGY quota snapshots and fresh debounces.
pub fn invalidate_byos_quota_cache() {
    if let Ok(mut g) = cache_map().lock() {
        g.clear();
    }
    if let Ok(mut g) = last_fresh_map().lock() {
        g.clear();
    }
}

/// Clears cached AGY quota snapshots and fresh debounces for a single tenant only.
pub fn invalidate_byos_quota_cache_for_tenant(tenant_id: &str) {
    if let Ok(mut g) = cache_map().lock() {
        g.retain(|(tid, _), _| tid != tenant_id);
    }
    if let Ok(mut g) = last_fresh_map().lock() {
        g.retain(|(tid, _), _| tid != tenant_id);
    }
}

/// Resets tripped `agy` CLI version circuit breakers (e.g. after CLI upgrade/reinstall).
pub fn reset_tripped_agy_versions() {
    if let Ok(mut g) = tripped_versions().lock() {
        g.clear();
    }
}

fn is_agy_version_tripped(version_key: &str, now: Instant) -> bool {
    let Ok(mut g) = tripped_versions().lock() else {
        return false;
    };
    g.retain(|_, tripped_at| {
        now.saturating_duration_since(*tripped_at).as_secs() < AGY_CIRCUIT_BREAKER_TTL_SECS
    });
    g.contains_key(version_key)
}

fn trip_agy_version(version_key: String, now: Instant) {
    if let Ok(mut g) = tripped_versions().lock() {
        g.insert(version_key, now);
    }
}

fn build_enriched_path(home: &Path) -> String {
    let mut entries: Vec<String> = std::env::var("PATH")
        .unwrap_or_default()
        .split(':')
        .filter(|s| !s.trim().is_empty())
        .map(ToString::to_string)
        .collect();
    let local_bin = home
        .join(".local")
        .join("bin")
        .to_string_lossy()
        .into_owned();
    for candidate in [
        local_bin.as_str(),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
    ] {
        if !entries.iter().any(|existing| existing == candidate) {
            entries.push(candidate.to_string());
        }
    }
    entries.join(":")
}

fn resolve_agy_cli_version_key(agy_bin: &Path) -> String {
    let meta_sig = std::fs::metadata(agy_bin)
        .map(|m| {
            let mtime = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            format!("{}:{}", m.len(), mtime)
        })
        .unwrap_or_else(|_| "unknown".to_string());

    let home_for_path = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"));
    let enriched_path = build_enriched_path(&home_for_path);
    let mut cmd = std::process::Command::new(agy_bin);
    cmd.arg("--version")
        .env_clear()
        .env("PATH", &enriched_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for var in ["USER", "LOGNAME", "HOME", "TMPDIR"] {
        if let Ok(v) = std::env::var(var) {
            cmd.env(var, v);
        }
    }
    let version_line = cmd.spawn().ok().and_then(|mut child| {
        let deadline = Instant::now() + Duration::from_millis(800);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => {
                    let mut out = Vec::new();
                    if let Some(mut s) = child.stdout.take() {
                        let _ = s.by_ref().take(256).read_to_end(&mut out);
                    }
                    let txt = String::from_utf8_lossy(&out)
                        .lines()
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    return (!txt.is_empty()).then_some(txt);
                }
                Ok(None) if Instant::now() >= deadline => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(_) => return None,
            }
        }
    });

    match version_line {
        Some(v) => format!("{v}|{meta_sig}"),
        None => format!("{}|{meta_sig}", agy_bin.display()),
    }
}

struct TempLogGuard {
    path: PathBuf,
}

impl TempLogGuard {
    fn create() -> Option<Self> {
        let path =
            std::env::temp_dir().join(format!("cowok-agy-usage-{}.log", uuid::Uuid::new_v4()));
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(&path).ok()?;
        Some(Self { path })
    }
}

impl Drop for TempLogGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Reads ONLY the non-secret `id_token_email` metadata field from `antigravity-oauth-token`.
pub(crate) fn extract_agy_token_email_at(token_path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(token_path).ok()?;
    let json: Value = serde_json::from_str(&raw).ok()?;
    let email = json.get("id_token_email").and_then(Value::as_str)?.trim();
    (email.contains('@') && email.len() <= 160 && !email.chars().any(char::is_whitespace))
        .then(|| email.to_ascii_lowercase())
}

fn normalize_email_candidate(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    (trimmed.contains('@') && trimmed.len() <= 160 && !trimmed.chars().any(char::is_whitespace))
        .then(|| trimmed.to_ascii_lowercase())
}

/// Extracts `(authenticated_email, effective_auth_source)` from an isolated `agy --log-file` output.
pub(crate) fn parse_agy_auth_identity_from_log(log_text: &str) -> (Option<String>, Option<String>) {
    let mut email: Option<String> = None;
    let mut source: Option<String> = None;
    for line in log_text.lines() {
        if let Some(pos) = line.find("applyAuthResult: email=") {
            let rest = &line[pos + "applyAuthResult: email=".len()..];
            let candidate = rest.split([',', ' ', '\t']).next();
            if let Some(parsed) = normalize_email_candidate(candidate) {
                email = Some(parsed);
            }
        } else if email.is_none() {
            if let Some(pos) = line.find("OAuth: authenticated successfully as ") {
                let rest = &line[pos + "OAuth: authenticated successfully as ".len()..];
                let candidate = rest.split_whitespace().next();
                email = normalize_email_candidate(candidate);
            }
        }
        if let Some(pos) = line.find("ChainedAuth: authenticated via ") {
            if let Some(eff_pos) = line[pos..].find("(effective: ") {
                let rest = &line[pos + eff_pos + "(effective: ".len()..];
                let eff = rest.split(')').next().map(str::trim).unwrap_or("");
                if !eff.is_empty() && eff.len() <= 32 {
                    source = Some(eff.to_ascii_lowercase());
                }
            }
        }
    }
    (email, source)
}

/// Runs a zero-token `agy --no-server --output-format json -p=/usage` probe with a
/// private `0o600` temp log (auto-deleted on drop) to read the live authenticated email
/// and effective auth source (e.g. `keyring` on macOS Keychain).
pub(crate) fn probe_agy_live_auth_identity(
    agy_bin: &Path,
    target_home: &Path,
) -> (Option<String>, Option<String>) {
    let log_guard = TempLogGuard::create();
    let Some(ref lg) = log_guard else {
        return (None, None);
    };
    let real_home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| target_home.to_path_buf());
    let enriched_path = build_enriched_path(&real_home);
    let mut cmd = std::process::Command::new(agy_bin);
    cmd.args(["--no-server", "--log-file"])
        .arg(&lg.path)
        .args(["--output-format", "json", "-p=/usage"])
        .env_clear()
        .env("PATH", &enriched_path)
        .env("HOME", target_home.as_os_str());
    for var in ["USER", "LOGNAME", "TERM", "LANG", "TMPDIR", "SHELL"] {
        if let Ok(v) = std::env::var(var) {
            cmd.env(var, v);
        }
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let Ok(mut child) = cmd.spawn() else {
        return (None, None);
    };
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(120));
            }
            _ => {
                kill_child_process_group(&mut child);
                break;
            }
        }
    }
    let log_text = std::fs::read_to_string(&lg.path).unwrap_or_default();
    parse_agy_auth_identity_from_log(&log_text)
}

fn identity_mismatch_result(
    profile_key: &str,
    switch_epoch: u64,
    expected_email: &str,
    actual_email: &str,
    auth_source: Option<&str>,
) -> AgyQuotaCollectionResult {
    let src_hint = match auth_source {
        Some("keyring") => "qua macOS Keychain (thường do Antigravity 2.0 ghi đè phiên chung)",
        Some(other) => other,
        None => "bằng phiên khác",
    };
    AgyQuotaCollectionResult {
        quota_status: "UNAVAILABLE".to_string(),
        quota_source: "agy_identity_mismatch".to_string(),
        profile_key: profile_key.to_string(),
        switch_epoch,
        five_hour: None,
        weekly: None,
        quota_groups: Vec::new(),
        note: Some(format!(
            "IDENTITY_MISMATCH: agy CLI xác thực {src_hint} bằng {actual_email}, khác với tài khoản profile {expected_email}. Đã chặn hiển thị quota sai tài khoản."
        )),
        cache_age_seconds: 0,
        ttl_seconds: AGY_QUOTA_TTL_SECS,
        authenticated_email: Some(actual_email.to_string()),
    }
}

fn upsert_agy_cache_entry(
    cache: &mut HashMap<TenantProfileKey, CachedAgyEntry>,
    cache_key: TenantProfileKey,
    res: AgyQuotaCollectionResult,
    captured_epoch: u64,
    now: Instant,
) {
    if res.quota_status == "LIVE" || res.quota_source == "agy_identity_mismatch" {
        cache.insert(
            cache_key,
            CachedAgyEntry {
                result: res,
                cached_at: now,
                switch_epoch: captured_epoch,
            },
        );
        return;
    }
    if cache
        .get(&cache_key)
        .is_some_and(|e| e.switch_epoch == captured_epoch && e.result.quota_status == "LIVE")
    {
        // Retain the prior LIVE snapshot WITHOUT refreshing `cached_at` so stale data
        // ages out honestly at `AGY_QUOTA_TTL_SECS` instead of staying fresh forever.
        return;
    }
    cache.insert(
        cache_key,
        CachedAgyEntry {
            result: res,
            cached_at: now,
            switch_epoch: captured_epoch,
        },
    );
}

pub fn normalize_agy_reset_time(
    raw: Option<&str>,
    now_ms: i64,
) -> (Option<String>, Option<i64>, bool) {
    let Some(s) = raw.map(str::trim).filter(|v| !v.is_empty()) else {
        return (None, None, false);
    };
    let Ok(dt) = DateTime::parse_from_rfc3339(s) else {
        return (None, None, false);
    };
    let utc = dt.with_timezone(&Utc);
    let ms = utc.timestamp_millis();
    if ms <= EPOCH_ZERO_CUTOFF_MS {
        return (None, None, false);
    }
    (Some(utc.to_rfc3339()), Some(ms), ms <= now_ms)
}

fn agy_window_kind(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "5h" | "five_hour" => Some("FIVE_HOUR"),
        "weekly" => Some("WEEKLY"),
        "monthly" => Some("MONTHLY"),
        _ => None,
    }
}

fn sanitize_group_text(raw: &str, max_chars: usize) -> String {
    raw.chars()
        .filter(|c| !c.is_control() && *c != '<' && *c != '>')
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max_chars)
        .collect()
}

pub fn parse_agy_usage_json(raw_stdout: &str, now_ms: i64) -> AgyParseOutcome {
    let Ok(root) = serde_json::from_str::<Value>(raw_stdout) else {
        return AgyParseOutcome::Invalid;
    };
    let num_turns = root.get("num_turns").and_then(Value::as_u64).unwrap_or(0);
    let total_tokens = root
        .get("usage")
        .and_then(|u| u.get("total_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    if num_turns > 0 || total_tokens > 0 {
        return AgyParseOutcome::UnsupportedCliVersion;
    }
    if root.get("status").and_then(Value::as_str) != Some("SUCCESS") {
        return AgyParseOutcome::Invalid;
    }
    let Some(raw_groups) = root
        .get("command")
        .and_then(|c| c.get("data"))
        .and_then(|d| d.get("groups"))
        .and_then(Value::as_array)
    else {
        return AgyParseOutcome::Invalid;
    };
    if raw_groups.is_empty() {
        return AgyParseOutcome::Invalid;
    }

    let mut all_buckets: Vec<QuotaGroupBucketDto> = Vec::new();
    let mut primary_five_hour: Option<QuotaWindowDto> = None;
    let mut primary_weekly: Option<QuotaWindowDto> = None;
    let primary_idx = raw_groups
        .iter()
        .position(|g| {
            g.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.to_ascii_lowercase().contains("gemini"))
        })
        .unwrap_or(0);

    for (idx, group) in raw_groups.iter().enumerate() {
        let gname_raw = group
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Models");
        let gname = sanitize_group_text(gname_raw, 80);
        let group_name = if gname.is_empty() {
            "Models".to_string()
        } else {
            gname
        };
        let Some(buckets) = group.get("buckets").and_then(Value::as_array) else {
            continue;
        };
        for b in buckets {
            let Some(win_raw) = b.get("window").and_then(Value::as_str) else {
                continue;
            };
            let Some(wtype) = agy_window_kind(win_raw) else {
                continue;
            };
            let Some(rem_frac) = b.get("remaining_fraction").and_then(Value::as_f64) else {
                continue;
            };
            if !rem_frac.is_finite() {
                continue;
            }
            let remaining_percent = (rem_frac.clamp(0.0, 1.0) * 100.0).round();
            let used_percent = (100.0 - remaining_percent).clamp(0.0, 100.0);
            let (resets_at, resets_at_epoch_ms, reset_passed) =
                normalize_agy_reset_time(b.get("reset_time").and_then(Value::as_str), now_ms);
            let id_raw = b.get("id").and_then(Value::as_str).unwrap_or("");
            let id_clean = sanitize_group_text(id_raw, 64);
            let id = if id_clean.is_empty() {
                format!(
                    "{}-{}",
                    group_name.to_ascii_lowercase().replace(' ', "-"),
                    wtype.to_ascii_lowercase()
                )
            } else {
                id_clean
            };
            if idx == primary_idx {
                let win_dto = QuotaWindowDto {
                    available: true,
                    used_percent: Some(used_percent),
                    remaining_percent: Some(remaining_percent),
                    resets_at: resets_at.clone(),
                    resets_at_epoch_ms,
                    window_minutes: if wtype == "FIVE_HOUR" {
                        Some(300)
                    } else if wtype == "WEEKLY" {
                        Some(10_080)
                    } else {
                        None
                    },
                    reset_passed,
                };
                if wtype == "FIVE_HOUR" && primary_five_hour.is_none() {
                    primary_five_hour = Some(win_dto);
                } else if wtype == "WEEKLY" && primary_weekly.is_none() {
                    primary_weekly = Some(win_dto);
                }
            }
            if all_buckets.len() < MAX_QUOTA_GROUPS {
                all_buckets.push(QuotaGroupBucketDto {
                    id,
                    group_name: group_name.clone(),
                    window_type: wtype.to_string(),
                    remaining_percent,
                    used_percent,
                    resets_at,
                    resets_at_epoch_ms,
                    reset_passed,
                });
            }
        }
    }

    if all_buckets.is_empty() {
        return AgyParseOutcome::Invalid;
    }
    AgyParseOutcome::Ok {
        five_hour: primary_five_hour,
        weekly: primary_weekly,
        groups: all_buckets,
    }
}

fn unavailable_result(
    profile_key: &str,
    switch_epoch: u64,
    note: &str,
) -> AgyQuotaCollectionResult {
    AgyQuotaCollectionResult {
        quota_status: "UNAVAILABLE".to_string(),
        quota_source: "unavailable".to_string(),
        profile_key: profile_key.to_string(),
        switch_epoch,
        five_hour: None,
        weekly: None,
        quota_groups: Vec::new(),
        note: Some(note.to_string()),
        cache_age_seconds: 0,
        ttl_seconds: AGY_QUOTA_TTL_SECS,
        authenticated_email: None,
    }
}

fn kill_child_process_group(child: &mut std::process::Child) {
    let pid = child.id() as i32;
    #[cfg(unix)]
    if pid > 0 {
        unsafe {
            libc::kill(-pid, libc::SIGTERM);
        }
        std::thread::sleep(Duration::from_millis(200));
        if matches!(child.try_wait(), Ok(None)) {
            std::thread::sleep(Duration::from_millis(AGY_SIGKILL_ESCALATION_MS));
            unsafe {
                libc::kill(-pid, libc::SIGKILL);
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn drain_bounded(
    mut reader: Box<dyn Read + Send>,
    buf: Arc<Mutex<Vec<u8>>>,
    overflow_flag: Arc<std::sync::atomic::AtomicBool>,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut chunk = [0u8; 2048];
        while let Ok(n) = reader.read(&mut chunk) {
            if n == 0 {
                break;
            }
            let Ok(mut guard) = buf.lock() else {
                break;
            };
            if guard.len().saturating_add(n) > AGY_MAX_OUTPUT_BYTES {
                overflow_flag.store(true, std::sync::atomic::Ordering::SeqCst);
                break;
            }
            guard.extend_from_slice(&chunk[..n]);
        }
    })
}

fn execute_agy_usage_blocking(
    tenant_id: &str,
    profile_key: &str,
    switch_epoch: u64,
    expected_account_label: Option<&str>,
) -> AgyQuotaCollectionResult {
    let Some(agy_bin) = resolve_cli_binary_path_pub("agy") else {
        return unavailable_result(profile_key, switch_epoch, "Chưa cài đặt agy CLI trên máy.");
    };
    let cli_version_key = resolve_agy_cli_version_key(&agy_bin);
    if is_agy_version_tripped(&cli_version_key, Instant::now()) {
        return unavailable_result(
            profile_key,
            switch_epoch,
            "UNSUPPORTED_CLI_VERSION: phiên bản agy CLI hiện tại không hỗ trợ -p=/usage 0-token.",
        );
    }

    let real_home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"));
    let enriched_path = build_enriched_path(&real_home);
    let target_home = if profile_key != "default" {
        match resolve_provider_profile_dir_for_tenant(&real_home, tenant_id, "agy", profile_key) {
            Ok(Some(pdir)) => {
                if !pdir.is_dir() || !check_passive_auth_in_home("agy", &pdir, false) {
                    return unavailable_result(
                        profile_key,
                        switch_epoch,
                        "AUTH_REQUIRED: Hồ sơ Google Antigravity này chưa đăng nhập.",
                    );
                }
                pdir
            }
            _ => return unavailable_result(profile_key, switch_epoch, "INVALID_PROFILE_KEY"),
        }
    } else {
        if !check_passive_auth_in_home("agy", &real_home, true) {
            return unavailable_result(
                profile_key,
                switch_epoch,
                "AUTH_REQUIRED: Google Antigravity chưa đăng nhập trên máy.",
            );
        }
        real_home
    };

    let token_email = extract_agy_token_email_at(
        &target_home.join(".gemini/antigravity-cli/antigravity-oauth-token"),
    );
    let expected_email = normalize_email_candidate(expected_account_label).or(token_email);
    let log_guard = TempLogGuard::create();

    let mut cmd = std::process::Command::new(&agy_bin);
    cmd.arg("--no-server");
    if let Some(ref lg) = log_guard {
        cmd.arg("--log-file").arg(&lg.path);
    }
    cmd.args(["--output-format", "json", "-p=/usage"])
        .env_clear()
        .env("PATH", &enriched_path);
    for var in ["USER", "LOGNAME", "TERM", "LANG", "TMPDIR", "SHELL"] {
        if let Ok(v) = std::env::var(var) {
            cmd.env(var, v);
        }
    }
    cmd.env("HOME", target_home.as_os_str());
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }

    let Ok(mut child) = cmd.spawn() else {
        return unavailable_result(profile_key, switch_epoch, "CLI_SPAWN_FAILED");
    };

    let out_buf = Arc::new(Mutex::new(Vec::new()));
    let err_buf = Arc::new(Mutex::new(Vec::new()));
    let overflow = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let out_handle = child
        .stdout
        .take()
        .map(|s| drain_bounded(Box::new(s), Arc::clone(&out_buf), Arc::clone(&overflow)));
    let err_handle = child
        .stderr
        .take()
        .map(|s| drain_bounded(Box::new(s), Arc::clone(&err_buf), Arc::clone(&overflow)));

    let deadline = Instant::now() + Duration::from_secs(AGY_EXEC_TIMEOUT_SECS);
    let mut exit_ok = false;
    loop {
        if overflow.load(std::sync::atomic::Ordering::SeqCst) {
            kill_child_process_group(&mut child);
            let _ = out_handle.map(|h| h.join());
            let _ = err_handle.map(|h| h.join());
            return unavailable_result(profile_key, switch_epoch, "OUTPUT_TOO_LARGE");
        }
        if let Ok(err_guard) = err_buf.lock() {
            let err_txt = String::from_utf8_lossy(&err_guard).to_ascii_lowercase();
            if err_txt.contains("authentication required")
                || err_txt.contains("please sign in")
                || err_txt.contains("visit the url to log in")
            {
                drop(err_guard);
                kill_child_process_group(&mut child);
                let _ = out_handle.map(|h| h.join());
                let _ = err_handle.map(|h| h.join());
                return unavailable_result(
                    profile_key,
                    switch_epoch,
                    "AUTH_REQUIRED: Cần đăng nhập Google Antigravity.",
                );
            }
        }
        match child.try_wait() {
            Ok(Some(st)) => {
                exit_ok = st.success();
                break;
            }
            Ok(None) if Instant::now() >= deadline => {
                kill_child_process_group(&mut child);
                let _ = out_handle.map(|h| h.join());
                let _ = err_handle.map(|h| h.join());
                return unavailable_result(profile_key, switch_epoch, "CLI_EXEC_TIMEOUT");
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => {
                kill_child_process_group(&mut child);
                break;
            }
        }
    }
    let _ = out_handle.map(|h| h.join());
    let _ = err_handle.map(|h| h.join());

    let stdout_str = out_buf
        .lock()
        .map(|b| String::from_utf8_lossy(&b).to_string())
        .unwrap_or_default();
    let (actual_email, auth_source) = log_guard
        .as_ref()
        .and_then(|lg| std::fs::read_to_string(&lg.path).ok())
        .map(|txt| parse_agy_auth_identity_from_log(&txt))
        .unwrap_or((None, None));
    drop(log_guard);
    if !exit_ok && stdout_str.trim().is_empty() {
        return unavailable_result(profile_key, switch_epoch, "CLI_EXEC_FAILED");
    }
    if let (Some(ref exp), Some(ref act)) = (expected_email, actual_email.as_ref()) {
        if !exp.eq_ignore_ascii_case(act) {
            return identity_mismatch_result(
                profile_key,
                switch_epoch,
                exp,
                act,
                auth_source.as_deref(),
            );
        }
    }

    let now_ms = Utc::now().timestamp_millis();
    match parse_agy_usage_json(&stdout_str, now_ms) {
        AgyParseOutcome::Ok {
            five_hour,
            weekly,
            groups,
        } => AgyQuotaCollectionResult {
            quota_status: "LIVE".to_string(),
            quota_source: "agy_cli_usage".to_string(),
            profile_key: profile_key.to_string(),
            switch_epoch,
            five_hour,
            weekly,
            quota_groups: groups,
            note: Some("Đồng bộ trực tiếp qua agy -p=/usage (0 token)".to_string()),
            cache_age_seconds: 0,
            ttl_seconds: AGY_QUOTA_TTL_SECS,
            authenticated_email: actual_email,
        },
        AgyParseOutcome::UnsupportedCliVersion => {
            trip_agy_version(cli_version_key, Instant::now());
            unavailable_result(profile_key, switch_epoch, "UNSUPPORTED_CLI_VERSION")
        }
        AgyParseOutcome::Invalid => {
            unavailable_result(profile_key, switch_epoch, "INVALID_QUOTA_PAYLOAD")
        }
    }
}

fn spawn_or_join_agy_refresh(
    tenant_id: &str,
    profile_key: &str,
    captured_epoch: u64,
    epoch_counter: Option<Arc<std::sync::atomic::AtomicU64>>,
    expected_account_label: Option<String>,
) -> watch::Receiver<Option<AgyQuotaCollectionResult>> {
    let flight_key: TenantFlightKey = (
        tenant_id.to_string(),
        profile_key.to_string(),
        captured_epoch,
    );
    let mut map = in_flight_map().lock().unwrap_or_else(|p| p.into_inner());
    if let Some(existing) = map.get(&flight_key) {
        return existing.clone();
    }
    let (tx, rx) = watch::channel(None);
    map.insert(flight_key.clone(), rx.clone());
    drop(map);

    let tid_owned = tenant_id.to_string();
    let pkey_owned = profile_key.to_string();
    tokio::spawn(async move {
        let tid_blocking = tid_owned.clone();
        let pk_blocking = pkey_owned.clone();
        let res = tokio::task::spawn_blocking(move || {
            execute_agy_usage_blocking(
                &tid_blocking,
                &pk_blocking,
                captured_epoch,
                expected_account_label.as_deref(),
            )
        })
        .await
        .unwrap_or_else(|_| unavailable_result(&pkey_owned, captured_epoch, "COLLECT_JOIN_ERR"));

        let epoch_still_valid = epoch_counter
            .as_ref()
            .is_none_or(|c| c.load(std::sync::atomic::Ordering::SeqCst) == captured_epoch);
        if epoch_still_valid {
            if let Ok(mut c) = cache_map().lock() {
                upsert_agy_cache_entry(
                    &mut c,
                    (tid_owned.clone(), pkey_owned.clone()),
                    res.clone(),
                    captured_epoch,
                    Instant::now(),
                );
            }
        }
        if let Ok(mut map) = in_flight_map().lock() {
            map.remove(&flight_key);
        }
        let _ = tx.send(Some(res));
    });

    rx
}

/// Non-blocking stale-while-revalidate quota collector for `agy`.
/// When `force_refresh == false`, returns cached/LOADING immediately without blocking UI open.
/// When `force_refresh == true`, awaits the single-flight `agy -p=/usage` run (debounced 5s).
pub async fn get_agy_quota_cached_or_trigger(
    tenant_id: &str,
    profile_key: &str,
    captured_epoch: u64,
    epoch_counter: Option<Arc<std::sync::atomic::AtomicU64>>,
    force_refresh: bool,
    expected_account_label: Option<&str>,
) -> AgyQuotaCollectionResult {
    let real_home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"));
    let target_home_opt = if profile_key == "default" {
        Some(real_home.clone())
    } else {
        resolve_provider_profile_dir_for_tenant(&real_home, tenant_id, "agy", profile_key)
            .ok()
            .flatten()
    };
    let passive_authed = target_home_opt.as_ref().is_some_and(|d| {
        d.is_dir() && check_passive_auth_in_home("agy", d, profile_key == "default")
    });
    if !passive_authed {
        return unavailable_result(
            profile_key,
            captured_epoch,
            "AUTH_REQUIRED: Hồ sơ Google Antigravity này chưa đăng nhập.",
        );
    }
    let expected_email = normalize_email_candidate(expected_account_label).or_else(|| {
        target_home_opt.as_ref().and_then(|d| {
            extract_agy_token_email_at(&d.join(".gemini/antigravity-cli/antigravity-oauth-token"))
        })
    });

    let cache_key: TenantProfileKey = (tenant_id.to_string(), profile_key.to_string());
    let now = Instant::now();
    if let Ok(c) = cache_map().lock() {
        if let Some(entry) = c
            .get(&cache_key)
            .filter(|e| e.switch_epoch == captured_epoch)
        {
            let age = now.duration_since(entry.cached_at).as_secs();
            let cache_identity_matches = match (
                expected_email.as_deref(),
                entry.result.authenticated_email.as_deref(),
            ) {
                (Some(exp), Some(act)) => exp.eq_ignore_ascii_case(act),
                _ => true,
            };
            let ttl_valid = !force_refresh && age < AGY_QUOTA_TTL_SECS && cache_identity_matches;
            let fresh_debounced = force_refresh
                && cache_identity_matches
                && last_fresh_map()
                    .lock()
                    .ok()
                    .and_then(|m| m.get(&cache_key).copied())
                    .is_some_and(|t| now.duration_since(t).as_secs() < AGY_FRESH_DEBOUNCE_SECS);
            if ttl_valid || fresh_debounced {
                let mut hit = entry.result.clone();
                hit.cache_age_seconds = age;
                return hit;
            }
        }
    }

    if force_refresh {
        if let Ok(mut m) = last_fresh_map().lock() {
            m.insert(cache_key, now);
        }
    }

    let mut rx = spawn_or_join_agy_refresh(
        tenant_id,
        profile_key,
        captured_epoch,
        epoch_counter,
        expected_email.clone(),
    );
    if !force_refresh {
        return AgyQuotaCollectionResult {
            quota_status: "LOADING".to_string(),
            quota_source: "agy_cli_usage".to_string(),
            profile_key: profile_key.to_string(),
            switch_epoch: captured_epoch,
            five_hour: None,
            weekly: None,
            quota_groups: Vec::new(),
            note: Some("Đang đồng bộ hạn mức trực tiếp từ agy...".to_string()),
            cache_age_seconds: 0,
            ttl_seconds: AGY_QUOTA_TTL_SECS,
            authenticated_email: expected_email,
        };
    }

    loop {
        if let Some(res) = rx.borrow().clone() {
            return res;
        }
        if rx.changed().await.is_err() {
            break;
        }
    }
    unavailable_result(profile_key, captured_epoch, "COLLECT_CHANNEL_CLOSED")
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_AGY_JSON: &str = r#"{
      "conversation_id": "",
      "status": "SUCCESS",
      "num_turns": 0,
      "usage": {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0},
      "command": {
        "name": "usage",
        "data": {
          "groups": [
            {
              "name": "Gemini Models",
              "buckets": [
                {"id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0.5655, "reset_time": "2026-12-03T07:40:14Z"},
                {"id": "gemini-5h", "window": "5h", "remaining_fraction": 0.7084, "reset_time": "2026-11-29T06:42:48Z"}
              ]
            },
            {
              "name": "Claude and GPT models",
              "buckets": [
                {"id": "3p-weekly", "window": "weekly", "remaining_fraction": 0.6094, "reset_time": "1970-01-01T00:00:00Z"},
                {"id": "3p-5h", "window": "5h", "remaining_fraction": 0.2189, "reset_time": "1970-01-02T00:00:00Z"}
              ]
            }
          ]
        }
      }
    }"#;

    #[test]
    fn parses_agy_usage_both_groups_and_epoch_zero_null() {
        let now_ms = 1_795_900_000_000;
        let AgyParseOutcome::Ok {
            five_hour,
            weekly,
            groups,
        } = parse_agy_usage_json(SAMPLE_AGY_JSON, now_ms)
        else {
            panic!("expected OK parse");
        };
        let fh = five_hour.expect("gemini 5h");
        assert_eq!(fh.remaining_percent, Some(71.0));
        assert_eq!(fh.used_percent, Some(29.0));
        let wk = weekly.expect("gemini weekly");
        assert_eq!(wk.remaining_percent, Some(57.0));
        assert_eq!(groups.len(), 4);
        assert_eq!(groups[2].group_name, "Claude and GPT models");
        assert_eq!(groups[2].resets_at, None);
        assert_eq!(groups[3].resets_at, None);
        assert_eq!(groups[3].remaining_percent, 22.0);
    }

    #[test]
    fn trips_circuit_breaker_when_tokens_or_turns_nonzero() {
        let legacy_cli =
            r#"{"status":"SUCCESS","num_turns":1,"usage":{"total_tokens":42},"response":"hello"}"#;
        assert_eq!(
            parse_agy_usage_json(legacy_cli, 1_795_900_000_000),
            AgyParseOutcome::UnsupportedCliVersion
        );
    }

    #[test]
    fn failed_probe_preserves_stale_live_timestamp_and_tenants_are_isolated() {
        let mut cache: HashMap<TenantProfileKey, CachedAgyEntry> = HashMap::new();
        let t0 = Instant::now();
        let t_later = t0 + Duration::from_secs(120);
        let live_a = AgyQuotaCollectionResult {
            quota_status: "LIVE".to_string(),
            quota_source: "agy_cli_usage".to_string(),
            profile_key: "work".to_string(),
            switch_epoch: 1,
            five_hour: None,
            weekly: None,
            quota_groups: Vec::new(),
            note: Some("tenant-a-live".to_string()),
            cache_age_seconds: 0,
            ttl_seconds: AGY_QUOTA_TTL_SECS,
            authenticated_email: None,
        };
        upsert_agy_cache_entry(
            &mut cache,
            ("tenant-a".to_string(), "work".to_string()),
            live_a,
            1,
            t0,
        );
        // Failed probe for tenant-a must NOT refresh cached_at to t_later
        upsert_agy_cache_entry(
            &mut cache,
            ("tenant-a".to_string(), "work".to_string()),
            unavailable_result("work", 1, "CLI_EXEC_TIMEOUT"),
            1,
            t_later,
        );
        let entry_a = cache
            .get(&("tenant-a".to_string(), "work".to_string()))
            .expect("tenant-a entry");
        assert_eq!(entry_a.result.quota_status, "LIVE");
        assert_eq!(
            entry_a.cached_at, t0,
            "failed probe must NOT overwrite cached_at with newer timestamp"
        );
        // Tenant B with same profile_key does NOT see Tenant A's cached quota
        assert!(
            !cache.contains_key(&("tenant-b".to_string(), "work".to_string())),
            "cache keys must be strictly tenant-scoped"
        );
    }

    #[test]
    fn tripped_cli_version_keys_by_version_and_supports_expiry_and_reset() {
        reset_tripped_agy_versions();
        let t0 = Instant::now();
        trip_agy_version("agy 1.0.0|100:1".to_string(), t0);
        assert!(is_agy_version_tripped("agy 1.0.0|100:1", t0));
        assert!(
            !is_agy_version_tripped("agy 1.1.0|120:2", t0),
            "upgraded CLI version must not remain tripped"
        );
        let after_ttl = t0 + Duration::from_secs(AGY_CIRCUIT_BREAKER_TTL_SECS + 1);
        assert!(
            !is_agy_version_tripped("agy 1.0.0|100:1", after_ttl),
            "circuit breaker entry must expire after TTL"
        );
        trip_agy_version("agy 1.0.0|100:1".to_string(), t0);
        reset_tripped_agy_versions();
        assert!(!is_agy_version_tripped("agy 1.0.0|100:1", t0));
    }

    #[test]
    fn enriched_path_includes_local_bin_and_homebrew() {
        let joined = build_enriched_path(Path::new("/Users/tester"));
        assert!(joined.contains("/Users/tester/.local/bin"));
        assert!(joined.contains("/opt/homebrew/bin"));
        assert!(joined.contains("/usr/local/bin"));
        assert!(joined.contains("/usr/bin"));
    }

    #[test]
    fn extracts_agy_token_email_and_detects_keyring_identity_mismatch() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let tok_path = tmp.path().join("antigravity-oauth-token");
        std::fs::write(
            &tok_path,
            r#"{"token":{"access_token":"redacted"},"id_token_email":"NamTrongNguyen11@gmail.com"}"#,
        )
        .expect("write token");
        assert_eq!(
            extract_agy_token_email_at(&tok_path).as_deref(),
            Some("namtrongnguyen11@gmail.com")
        );
        // Configured profile DB email must win over a CLI-overwritten token file.
        let resolved_expected = normalize_email_candidate(Some("namtrongnguyen11@gmail.com"))
            .or_else(|| extract_agy_token_email_at(&tok_path));
        assert_eq!(
            resolved_expected.as_deref(),
            Some("namtrongnguyen11@gmail.com")
        );

        let sample_log = concat!(
            "I1220 14:19:36.886227 483 keyring.go:60] keyringAuth: loaded token, expired=false\n",
            "I1220 14:19:36.886295 1 auth.go:187] ChainedAuth: authenticated via keyring (effective: keyring)\n",
            "I1220 14:19:36.886308 1 server_oauth.go:385] applyAuthResult: email=luutrudata1188@gmail.com, authMethod=consumer\n",
        );
        let (email, src) = parse_agy_auth_identity_from_log(sample_log);
        assert_eq!(email.as_deref(), Some("luutrudata1188@gmail.com"));
        assert_eq!(src.as_deref(), Some("keyring"));

        let mut cache: HashMap<TenantProfileKey, CachedAgyEntry> = HashMap::new();
        let t0 = Instant::now();
        let stale_live = AgyQuotaCollectionResult {
            quota_status: "LIVE".to_string(),
            quota_source: "agy_cli_usage".to_string(),
            profile_key: "default".to_string(),
            switch_epoch: 1,
            five_hour: None,
            weekly: None,
            quota_groups: Vec::new(),
            note: Some("old".to_string()),
            cache_age_seconds: 0,
            ttl_seconds: AGY_QUOTA_TTL_SECS,
            authenticated_email: Some("namtrongnguyen11@gmail.com".to_string()),
        };
        let key = ("local-default".to_string(), "default".to_string());
        upsert_agy_cache_entry(&mut cache, key.clone(), stale_live, 1, t0);
        let mismatch = identity_mismatch_result(
            "default",
            1,
            "namtrongnguyen11@gmail.com",
            "luutrudata1188@gmail.com",
            src.as_deref(),
        );
        upsert_agy_cache_entry(
            &mut cache,
            key.clone(),
            mismatch,
            1,
            t0 + Duration::from_secs(5),
        );
        let stored = cache.get(&key).expect("mismatch entry");
        assert_eq!(stored.result.quota_status, "UNAVAILABLE");
        assert_eq!(stored.result.quota_source, "agy_identity_mismatch");
        assert!(stored
            .result
            .note
            .as_deref()
            .unwrap_or("")
            .contains("luutrudata1188@gmail.com"));
        assert!(stored
            .result
            .note
            .as_deref()
            .unwrap_or("")
            .contains("namtrongnguyen11@gmail.com"));
    }
}
