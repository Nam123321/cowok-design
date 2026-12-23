// @story 19.5
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (OS/Container Ephemeral Sandbox Runtime for Agent Execution & /rea Tier R2/R3)
//! Fail-closed ephemeral OS/container sandbox runtime (`macOS Seatbelt`, `Linux bwrap`,
//! `OCI docker/podman`) for untrusted execution and `/rea` Tier `R2`/`R3` workloads.
//!
//! Security invariants:
//! - Minimal audited `unsafe` strictly for async-signal-safe `libc::getrlimit`/`libc::setrlimit` in Unix `pre_exec`
//! - Zero production `unwrap()` / `expect()`
//! - Zero shell interpolation (`Command::new` argument arrays only, `env_clear()`)
//! - Strict fail-closed backend selection (never falls back to unsandboxed host execution)
//! - Mandatory network isolation (`--network=none` / Seatbelt `(deny network*)` / bwrap `--unshare-all`)
//! - Explicit denial of `$HOME` credentials (`~/.ssh`, `~/.aws`, `~/.gemini`, `~/.codex`,
//!   `~/.claude`, `~/.config/gcloud`, `~/.gnupg`, `~/.kube`) and `.cowok-design` daemon vault paths
//! - Wall-clock timeout with `-PGID` / `docker rm -f` kill + RAII `0o700` scratch dir cleanup

use std::fs::{self, DirBuilder};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use uuid::Uuid;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

pub const MAX_TIMEOUT_MS: u64 = 60_000;
pub const DEFAULT_TIMEOUT_MS: u64 = 15_000;
pub const DEFAULT_MEMORY_LIMIT_MB: u64 = 512;
pub const DEFAULT_PIDS_LIMIT: u32 = 64;
pub const DEFAULT_FSIZE_LIMIT_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_CAPTURE_BYTES: usize = 256 * 1024;
const READER_DRAIN_GRACE_MS: u64 = 500;
const KILL_SUBPROCESS_TIMEOUT_MS: u64 = 2_000;
const OCI_RM_TIMEOUT_MS: u64 = 5_000;
const FAIL_CLOSED_SBPL: &str = "(version 1)\n(deny default)\n(deny network*)\n";

const DENIED_HOME_REL_DIRS: &[&str] = &[
    ".ssh",
    ".aws",
    ".gemini",
    ".codex",
    ".claude",
    ".config/gcloud",
    ".cowok-design",
    ".gnupg",
    ".kube",
];

const DENIED_PATH_REGEXES: &[&str] = &[
    r#"/\.ssh(/|$)"#,
    r#"/\.aws(/|$)"#,
    r#"/\.gemini(/|$)"#,
    r#"/\.codex(/|$)"#,
    r#"/\.claude(/|$)"#,
    r#"/\.config/gcloud(/|$)"#,
    r#"/\.cowok-design(/|$)"#,
    r#"/\.gnupg(/|$)"#,
    r#"/\.kube(/|$)"#,
];

const DENIED_SYSTEM_ROOTS_EXACT: &[&str] = &[
    "/",
    "/etc",
    "/private/etc",
    "/var",
    "/private/var",
    "/System",
    "/Library",
    "/proc",
    "/sys",
    "/dev",
];

const DENIED_SYSTEM_ROOTS_SUBTREE: &[&str] = &[
    "/etc",
    "/private/etc",
    "/System",
    "/Library",
    "/proc",
    "/sys",
    "/dev",
];

const FORBIDDEN_ENV_KEYS: &[&str] = &[
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "LD_AUDIT",
    "DYLD_INSERT_LIBRARIES",
    "DYLD_LIBRARY_PATH",
    "DYLD_FRAMEWORK_PATH",
    "BASH_ENV",
    "ENV",
    "IFS",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SandboxCapabilityTier {
    /// `OP_READONLY_STATIC` — static firewall/sanitizer only, zero execution.
    R1ReadOnlyStatic,
    /// `OP_STATEFUL_SANDBOXED` — requires OS Seatbelt / `bwrap` / OCI container.
    R2StatefulSandboxed,
    /// `OP_ACTIVE_INSTRUMENTATION` / `BLACKBOX_ARTIFACT` — strictly requires OCI container
    /// `--network=none --read-only --cap-drop=ALL` AND verified `HUMAN_ONLY` approval.
    R3ActiveInstrumentation,
}

impl SandboxCapabilityTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::R1ReadOnlyStatic => "OP_READONLY_STATIC",
            Self::R2StatefulSandboxed => "OP_STATEFUL_SANDBOXED",
            Self::R3ActiveInstrumentation => "OP_ACTIVE_INSTRUMENTATION",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SandboxBackendKind {
    Seatbelt,
    Bwrap,
    OciDocker,
    OciPodman,
    Unavailable,
}

impl SandboxBackendKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Seatbelt => "seatbelt",
            Self::Bwrap => "bwrap",
            Self::OciDocker => "oci_docker",
            Self::OciPodman => "oci_podman",
            Self::Unavailable => "unavailable",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct R3HumanApprovalGrant {
    pub grant_id: String,
    pub tenant_id: String,
    pub command_sha256: String,
    pub expires_at_unix_secs: i64,
    pub signature_hex: String,
}

fn hmac_sha256_bytes(key: &[u8], message: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    const BLOCK_SIZE: usize = 64;
    let mut padded = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let hashed = Sha256::digest(key);
        padded[..32].copy_from_slice(&hashed);
    } else {
        padded[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; BLOCK_SIZE];
    let mut opad = [0x5cu8; BLOCK_SIZE];
    for idx in 0..BLOCK_SIZE {
        ipad[idx] ^= padded[idx];
        opad[idx] ^= padded[idx];
    }
    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(message);
    let inner_digest = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_digest);
    let outer_digest = outer.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&outer_digest);
    out
}

fn encode_lower_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn constant_time_eq_bytes(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (lb, rb) in left.iter().zip(right.iter()) {
        diff |= lb ^ rb;
    }
    diff == 0
}

pub fn compute_r3_command_sha256(command: &str, args: &[String]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(command.as_bytes());
    hasher.update([0u8]);
    for arg in args {
        hasher.update(arg.as_bytes());
        hasher.update([0u8]);
    }
    encode_lower_hex(&hasher.finalize())
}

fn r3_grant_canonical_payload(
    grant_id: &str,
    tenant_id: &str,
    command_sha256: &str,
    expires_at_unix_secs: i64,
) -> String {
    format!("cowok-r3-grant:v1|{grant_id}|{tenant_id}|{command_sha256}|{expires_at_unix_secs}")
}

pub fn sign_r3_approval_grant(
    secret: &[u8],
    grant_id: &str,
    tenant_id: &str,
    command: &str,
    args: &[String],
    expires_at_unix_secs: i64,
) -> R3HumanApprovalGrant {
    let command_sha256 = compute_r3_command_sha256(command, args);
    let payload =
        r3_grant_canonical_payload(grant_id, tenant_id, &command_sha256, expires_at_unix_secs);
    let sig = hmac_sha256_bytes(secret, payload.as_bytes());
    R3HumanApprovalGrant {
        grant_id: grant_id.to_string(),
        tenant_id: tenant_id.to_string(),
        command_sha256,
        expires_at_unix_secs,
        signature_hex: encode_lower_hex(&sig),
    }
}

pub fn verify_r3_approval_grant(
    secret: &[u8],
    grant: &R3HumanApprovalGrant,
    command: &str,
    args: &[String],
    now_unix_secs: i64,
) -> bool {
    if secret.is_empty()
        || grant.grant_id.trim().is_empty()
        || grant.tenant_id.trim().is_empty()
        || grant.expires_at_unix_secs <= now_unix_secs
    {
        return false;
    }
    let expected_cmd_sha = compute_r3_command_sha256(command, args);
    if !constant_time_eq_bytes(grant.command_sha256.as_bytes(), expected_cmd_sha.as_bytes()) {
        return false;
    }
    let payload = r3_grant_canonical_payload(
        &grant.grant_id,
        &grant.tenant_id,
        &grant.command_sha256,
        grant.expires_at_unix_secs,
    );
    let expected_sig = encode_lower_hex(&hmac_sha256_bytes(secret, payload.as_bytes()));
    let provided_sig = grant.signature_hex.trim().to_ascii_lowercase();
    constant_time_eq_bytes(provided_sig.as_bytes(), expected_sig.as_bytes())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SandboxRuntimeProfile {
    pub tier: SandboxCapabilityTier,
    pub workspace_ro_path: Option<PathBuf>,
    pub timeout_ms: u64,
    pub memory_limit_mb: u64,
    pub pids_limit: u32,
    pub allow_network: bool,
    pub human_approval_token: Option<String>,
    #[serde(default)]
    pub human_approval_grant: Option<R3HumanApprovalGrant>,
    pub env_allowlist: Vec<(String, String)>,
    #[serde(default)]
    pub host_cli_env_allowlist: Vec<(String, String)>,
}

impl Default for SandboxRuntimeProfile {
    fn default() -> Self {
        Self {
            tier: SandboxCapabilityTier::R2StatefulSandboxed,
            workspace_ro_path: None,
            timeout_ms: DEFAULT_TIMEOUT_MS,
            memory_limit_mb: DEFAULT_MEMORY_LIMIT_MB,
            pids_limit: DEFAULT_PIDS_LIMIT,
            allow_network: false,
            human_approval_token: None,
            human_approval_grant: None,
            env_allowlist: Vec::new(),
            host_cli_env_allowlist: Vec::new(),
        }
    }
}

impl SandboxRuntimeProfile {
    pub fn effective_timeout_ms(&self) -> u64 {
        if self.timeout_ms == 0 {
            DEFAULT_TIMEOUT_MS
        } else {
            self.timeout_ms.min(MAX_TIMEOUT_MS)
        }
    }

    pub fn effective_memory_limit_mb(&self) -> u64 {
        if self.memory_limit_mb == 0 {
            DEFAULT_MEMORY_LIMIT_MB
        } else {
            self.memory_limit_mb
        }
    }

    pub fn effective_pids_limit(&self) -> u32 {
        if self.pids_limit == 0 {
            DEFAULT_PIDS_LIMIT
        } else {
            self.pids_limit
        }
    }
}

/// Deterministic Unix `setrlimit` plan derived from a `SandboxRuntimeProfile`.
///
/// On Linux, `pre_exec` enforces `RLIMIT_CPU`, `RLIMIT_FSIZE`, `RLIMIT_AS`, and `RLIMIT_NPROC`.
/// On macOS, `pre_exec` enforces `RLIMIT_CPU`, `RLIMIT_FSIZE`, and `RLIMIT_NOFILE` (256, clamped
/// to the hard limit) because Darwin XNU rejects lowering `RLIMIT_DATA`/`RLIMIT_AS` with `EINVAL`
/// and tracks `RLIMIT_NPROC` host-wide per UID.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SandboxRlimitPlan {
    pub cpu_secs: u64,
    pub fsize_bytes: u64,
    pub memory_bytes: u64,
    pub pids_limit: u32,
}

/// Computes the Unix resource limit plan for a sandboxed child process.
pub fn build_rlimit_plan(profile: &SandboxRuntimeProfile) -> SandboxRlimitPlan {
    let timeout_ms = profile.effective_timeout_ms();
    let cpu_secs = (timeout_ms.saturating_add(999) / 1_000).max(1);
    let memory_bytes = profile
        .effective_memory_limit_mb()
        .saturating_mul(1024 * 1024);
    SandboxRlimitPlan {
        cpu_secs,
        fsize_bytes: DEFAULT_FSIZE_LIMIT_BYTES,
        memory_bytes,
        pids_limit: profile.effective_pids_limit(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReaExecutionReceipt {
    pub tier: SandboxCapabilityTier,
    pub backend: SandboxBackendKind,
    pub command: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
    pub scratch_cleaned: bool,
    pub human_approved: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum SandboxRuntimeError {
    #[error("SANDBOX_RUNTIME_UNAVAILABLE ({tier:?}): {message}")]
    RuntimeUnavailable {
        tier: SandboxCapabilityTier,
        message: String,
    },
    #[error("HUMAN_ONLY_APPROVAL_REQUIRED")]
    HumanApprovalRequired,
    #[error("NETWORK_FORBIDDEN_FOR_TIER")]
    NetworkForbiddenForTier,
    #[error("INVALID_COMMAND: {0}")]
    InvalidCommand(String),
    #[error("IO_ERROR: {0}")]
    IoError(String),
}

impl SandboxRuntimeError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::RuntimeUnavailable { .. } => "SANDBOX_RUNTIME_UNAVAILABLE",
            Self::HumanApprovalRequired => "HUMAN_ONLY_APPROVAL_REQUIRED",
            Self::NetworkForbiddenForTier => "NETWORK_FORBIDDEN_FOR_TIER",
            Self::InvalidCommand(_) => "INVALID_COMMAND",
            Self::IoError(_) => "IO_ERROR",
        }
    }
}

/// Ephemeral `0o700` scratch directory under `std::env::temp_dir()` with guaranteed RAII cleanup.
#[derive(Debug)]
pub struct TempSandboxScratchDir {
    path: PathBuf,
    cleaned: AtomicBool,
}

impl TempSandboxScratchDir {
    pub fn new() -> Result<Self, SandboxRuntimeError> {
        let dir_name = format!("cowok-sbx-{}", Uuid::new_v4().simple());
        let raw_path = std::env::temp_dir().join(dir_name);

        let mut builder = DirBuilder::new();
        builder.recursive(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&raw_path).map_err(|e| {
            SandboxRuntimeError::IoError(format!(
                "Failed creating 0o700 scratch dir '{}': {e}",
                raw_path.display()
            ))
        })?;

        #[cfg(unix)]
        {
            let perms = fs::Permissions::from_mode(0o700);
            if let Err(e) = fs::set_permissions(&raw_path, perms) {
                let _ = fs::remove_dir_all(&raw_path);
                return Err(SandboxRuntimeError::IoError(format!(
                    "Failed enforcing 0o700 mode on scratch dir '{}': {e}",
                    raw_path.display()
                )));
            }
        }

        // Canonicalize so macOS Seatbelt sees real `/private/var/...` paths.
        let path = fs::canonicalize(&raw_path).unwrap_or(raw_path);
        Ok(Self {
            path,
            cleaned: AtomicBool::new(false),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn is_cleaned(&self) -> bool {
        self.cleaned.load(Ordering::SeqCst)
    }

    pub fn cleanup_now(&self) -> bool {
        if self.cleaned.load(Ordering::SeqCst) {
            return true;
        }
        let ok = if self.path.exists() {
            fs::remove_dir_all(&self.path).is_ok()
        } else {
            true
        };
        if ok {
            self.cleaned.store(true, Ordering::SeqCst);
        }
        ok
    }
}

impl Drop for TempSandboxScratchDir {
    fn drop(&mut self) {
        let _ = self.cleanup_now();
    }
}

/// Drop guard that ensures `-PGID` and any ephemeral OCI container are cleaned up
/// if the caller cancels the `execute()` future mid-flight.
struct SandboxProcessGuard {
    pgid: Option<u32>,
    oci_cleanup: Option<(PathBuf, String)>,
    armed: bool,
}

impl SandboxProcessGuard {
    fn new(pgid: Option<u32>, oci_cleanup: Option<(PathBuf, String)>) -> Self {
        Self {
            pgid,
            oci_cleanup,
            armed: true,
        }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for SandboxProcessGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        if let Some((ref oci_bin, ref name)) = self.oci_cleanup {
            let mut cmd = std::process::Command::new(oci_bin);
            cmd.args(["rm", "-f", name])
                .env_clear()
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let _ = cmd.spawn();
        }
        #[cfg(not(unix))]
        let _ = self.pgid;
        #[cfg(unix)]
        if let Some(pgid) = self.pgid {
            if let Some(kill_bin) = find_kill_binary() {
                let mut cmd = std::process::Command::new(kill_bin);
                cmd.arg("-KILL")
                    .arg("--")
                    .arg(format!("-{pgid}"))
                    .env_clear()
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                let _ = cmd.status();
            }
        }
    }
}

#[derive(Debug, Clone)]
pub struct SandboxRuntimeRunner {
    available_backends: Vec<SandboxBackendKind>,
    r3_approval_secret: Option<Vec<u8>>,
}

impl Default for SandboxRuntimeRunner {
    fn default() -> Self {
        Self::new()
    }
}

impl SandboxRuntimeRunner {
    pub fn new() -> Self {
        Self {
            available_backends: Self::detect_available_backends(),
            r3_approval_secret: None,
        }
    }

    pub fn with_backends(available_backends: Vec<SandboxBackendKind>) -> Self {
        Self {
            available_backends,
            r3_approval_secret: None,
        }
    }

    pub fn with_r3_approval_secret(mut self, secret: Vec<u8>) -> Self {
        self.r3_approval_secret = if secret.is_empty() {
            None
        } else {
            Some(secret)
        };
        self
    }

    pub fn available_backends(&self) -> &[SandboxBackendKind] {
        &self.available_backends
    }

    /// Probes host binaries without invoking a shell.
    pub fn detect_available_backends() -> Vec<SandboxBackendKind> {
        let mut found = Vec::new();

        #[cfg(target_os = "macos")]
        {
            if is_executable_file(Path::new("/usr/bin/sandbox-exec")) {
                found.push(SandboxBackendKind::Seatbelt);
            }
        }

        #[cfg(target_os = "linux")]
        {
            if find_binary_on_path("bwrap").is_some() {
                found.push(SandboxBackendKind::Bwrap);
            }
        }

        if find_binary_on_path("docker").is_some() {
            found.push(SandboxBackendKind::OciDocker);
        }
        if find_binary_on_path("podman").is_some() {
            found.push(SandboxBackendKind::OciPodman);
        }

        found
    }

    /// Fail-closed backend selection according to `STORY-19.5` tier rules.
    pub fn select_backend(
        tier: SandboxCapabilityTier,
        available: &[SandboxBackendKind],
    ) -> Result<SandboxBackendKind, SandboxRuntimeError> {
        let has = |kind: SandboxBackendKind| {
            kind != SandboxBackendKind::Unavailable && available.contains(&kind)
        };

        match tier {
            SandboxCapabilityTier::R1ReadOnlyStatic => {
                Err(SandboxRuntimeError::RuntimeUnavailable {
                    tier,
                    message:
                        "OP_READONLY_STATIC allows static analysis only; execution is forbidden"
                            .to_string(),
                })
            }
            SandboxCapabilityTier::R3ActiveInstrumentation => {
                if has(SandboxBackendKind::OciDocker) {
                    Ok(SandboxBackendKind::OciDocker)
                } else if has(SandboxBackendKind::OciPodman) {
                    Ok(SandboxBackendKind::OciPodman)
                } else {
                    Err(SandboxRuntimeError::RuntimeUnavailable {
                        tier,
                        message: "Tier R3 strictly requires OCI container runtime (docker or podman); OS sandboxes are insufficient".to_string(),
                    })
                }
            }
            SandboxCapabilityTier::R2StatefulSandboxed => {
                #[cfg(target_os = "macos")]
                let priority = [
                    SandboxBackendKind::Seatbelt,
                    SandboxBackendKind::OciDocker,
                    SandboxBackendKind::OciPodman,
                    SandboxBackendKind::Bwrap,
                ];
                #[cfg(target_os = "linux")]
                let priority = [
                    SandboxBackendKind::Bwrap,
                    SandboxBackendKind::OciDocker,
                    SandboxBackendKind::OciPodman,
                    SandboxBackendKind::Seatbelt,
                ];
                #[cfg(not(any(target_os = "macos", target_os = "linux")))]
                let priority = [
                    SandboxBackendKind::OciDocker,
                    SandboxBackendKind::OciPodman,
                    SandboxBackendKind::Bwrap,
                    SandboxBackendKind::Seatbelt,
                ];

                for candidate in priority {
                    if has(candidate) {
                        return Ok(candidate);
                    }
                }
                Err(SandboxRuntimeError::RuntimeUnavailable {
                    tier,
                    message: "No supported OS sandbox (seatbelt/bwrap) or OCI runtime (docker/podman) is available".to_string(),
                })
            }
        }
    }

    /// Generates a strict macOS Seatbelt SBPL profile.
    ///
    /// If any input path contains SBPL injection characters (`"`, `\`, `\n`, `\r`, `\0`),
    /// returns a fail-closed deny-all profile containing no caller paths.
    /// Call `build_seatbelt_profile_checked` when an explicit error is desired.
    pub fn build_seatbelt_profile(
        scratch_dir: &Path,
        workspace_ro: Option<&Path>,
        home_dir: Option<&Path>,
    ) -> String {
        Self::build_seatbelt_profile_checked(scratch_dir, workspace_ro, home_dir)
            .unwrap_or_else(|_| FAIL_CLOSED_SBPL.to_string())
    }

    /// Validating variant of `build_seatbelt_profile` that rejects unsafe path characters.
    pub fn build_seatbelt_profile_checked(
        scratch_dir: &Path,
        workspace_ro: Option<&Path>,
        home_dir: Option<&Path>,
    ) -> Result<String, SandboxRuntimeError> {
        let scratch_raw = validate_sbpl_path(scratch_dir, "scratch_dir")?;
        let scratch_canon = fs::canonicalize(scratch_dir)
            .ok()
            .map(|p| validate_sbpl_path(&p, "scratch_dir"))
            .transpose()?;

        let workspace_raw = match workspace_ro {
            Some(p) => {
                validate_workspace_ro_path(p, home_dir)?;
                Some(validate_sbpl_path(p, "workspace_ro")?)
            }
            None => None,
        };
        let workspace_canon = workspace_ro
            .and_then(|p| fs::canonicalize(p).ok())
            .map(|p| validate_sbpl_path(&p, "workspace_ro"))
            .transpose()?;

        let home_raw = home_dir
            .map(|p| validate_sbpl_path(p, "home_dir"))
            .transpose()?;
        let home_canon = home_dir
            .and_then(|p| fs::canonicalize(p).ok())
            .map(|p| validate_sbpl_path(&p, "home_dir"))
            .transpose()?;

        let mut sbpl = String::with_capacity(2048);
        sbpl.push_str("(version 1)\n");
        sbpl.push_str("(deny default)\n");
        sbpl.push_str("(allow process*)\n");
        sbpl.push_str("(allow sysctl-read)\n");
        sbpl.push_str("(allow file-read-metadata)\n");

        // Scope executable mapping strictly to read-only system locations (never scratch_dir).
        sbpl.push_str(
            "(allow file-map-executable\n\
             \x20 (subpath \"/usr\")\n\
             \x20 (subpath \"/bin\")\n\
             \x20 (subpath \"/sbin\")\n\
             \x20 (subpath \"/lib\")\n\
             \x20 (subpath \"/System/Library\")\n\
             \x20 (subpath \"/System/Cryptexes\")\n\
             \x20 (subpath \"/System/Volumes/Preboot/Cryptexes\")\n\
             \x20 (subpath \"/Library/Frameworks\")\n\
             \x20 (subpath \"/private/var/db/dyld\")\n\
             )\n",
        );

        sbpl.push_str(
            "(allow file-read*\n\
             \x20 (subpath \"/usr\")\n\
             \x20 (subpath \"/bin\")\n\
             \x20 (subpath \"/sbin\")\n\
             \x20 (subpath \"/lib\")\n\
             \x20 (subpath \"/System/Library\")\n\
             \x20 (subpath \"/System/Cryptexes\")\n\
             \x20 (subpath \"/System/Volumes/Preboot/Cryptexes\")\n\
             \x20 (subpath \"/Library/Frameworks\")\n\
             \x20 (subpath \"/private/var/db/dyld\")\n\
             \x20 (subpath \"/dev\")\n\
             \x20 (literal \"/\")\n",
        );
        push_subpath_dedup(&mut sbpl, &scratch_raw, scratch_canon.as_deref());
        if let Some(ref ws) = workspace_raw {
            push_subpath_dedup(&mut sbpl, ws, workspace_canon.as_deref());
        }
        sbpl.push_str(")\n");

        // Explicitly allow writes ONLY inside the ephemeral 0o700 scratch dir and /dev/null.
        sbpl.push_str("(allow file-write*\n");
        push_subpath_dedup(&mut sbpl, &scratch_raw, scratch_canon.as_deref());
        sbpl.push_str("  (literal \"/dev/null\")\n)\n");

        // Explicit post-allow denials override broader allow rules for sensitive paths & vaults.
        for op in ["file-read*", "file-write*"] {
            sbpl.push_str(&format!("(deny {op}\n"));
            if let Some(ref h) = home_raw {
                append_denied_home_subpaths(&mut sbpl, h);
            }
            if let Some(ref hc) = home_canon {
                if home_raw.as_deref() != Some(hc.as_str()) {
                    append_denied_home_subpaths(&mut sbpl, hc);
                }
            }
            for pattern in DENIED_PATH_REGEXES {
                sbpl.push_str(&format!("  (regex #\"{pattern}\")\n"));
            }
            sbpl.push_str(")\n");
        }

        sbpl.push_str("(deny network*)\n");
        Ok(sbpl)
    }

    /// Builds hardened Linux `bubblewrap` (`bwrap`) argument vector without shell interpolation.
    pub fn build_bwrap_args(
        scratch_dir: &Path,
        workspace_ro: Option<&Path>,
        command: &str,
        args: &[String],
    ) -> Vec<String> {
        Self::build_bwrap_args_with_env(scratch_dir, workspace_ro, &[], command, args)
    }

    /// Builds hardened Linux `bubblewrap` (`bwrap`) argument vector without shell interpolation.
    /// Emits `--setenv TMPDIR <scratch>` and validated `env_allowlist` pairs strictly AFTER `--clearenv`.
    pub fn build_bwrap_args_with_env(
        scratch_dir: &Path,
        workspace_ro: Option<&Path>,
        env_allowlist: &[(String, String)],
        command: &str,
        args: &[String],
    ) -> Vec<String> {
        let scratch = scratch_dir.to_string_lossy().to_string();
        let mut out = vec![
            "--unshare-all".to_string(),
            "--die-with-parent".to_string(),
            "--new-session".to_string(),
            "--clearenv".to_string(),
            "--setenv".to_string(),
            "TMPDIR".to_string(),
            scratch.clone(),
        ];

        for (k, v) in env_allowlist {
            if !k.eq_ignore_ascii_case("TMPDIR") && is_valid_env_pair(k, v).is_ok() {
                out.push("--setenv".to_string());
                out.push(k.clone());
                out.push(v.clone());
            }
        }

        out.extend([
            "--ro-bind".to_string(),
            "/usr".to_string(),
            "/usr".to_string(),
            "--ro-bind".to_string(),
            "/bin".to_string(),
            "/bin".to_string(),
            "--ro-bind".to_string(),
            "/sbin".to_string(),
            "/sbin".to_string(),
            "--ro-bind".to_string(),
            "/lib".to_string(),
            "/lib".to_string(),
            "--ro-bind-try".to_string(),
            "/lib64".to_string(),
            "/lib64".to_string(),
            "--proc".to_string(),
            "/proc".to_string(),
            "--dev".to_string(),
            "/dev".to_string(),
            "--tmpfs".to_string(),
            "/tmp".to_string(),
            "--bind".to_string(),
            scratch.clone(),
            scratch.clone(),
        ]);

        if let Some(ws) = workspace_ro {
            let ws_str = ws.to_string_lossy().to_string();
            out.push("--ro-bind".to_string());
            out.push(ws_str.clone());
            out.push(ws_str);
        }

        out.push("--chdir".to_string());
        out.push(scratch);
        out.push("--".to_string());
        out.push(command.to_string());
        out.extend(args.iter().cloned());
        out
    }

    /// Validating variant of `build_bwrap_args_with_env` that rejects sensitive `workspace_ro`
    /// paths and invalid environment variable pairs.
    pub fn build_bwrap_args_checked(
        scratch_dir: &Path,
        workspace_ro: Option<&Path>,
        home_dir: Option<&Path>,
        env_allowlist: &[(String, String)],
        command: &str,
        args: &[String],
    ) -> Result<Vec<String>, SandboxRuntimeError> {
        if let Some(ws) = workspace_ro {
            validate_workspace_ro_path(ws, home_dir)?;
        }
        validate_env_allowlist(env_allowlist)?;
        Ok(Self::build_bwrap_args_with_env(
            scratch_dir,
            workspace_ro,
            env_allowlist,
            command,
            args,
        ))
    }

    /// Builds hardened OCI (`docker`/`podman`) `run` argument vector without shell interpolation.
    /// Never mounts `$HOME`, SSH, AWS, Gemini, Codex, Claude, gcloud, `.gnupg`, `.kube`, or `.cowok-design` paths.
    pub fn build_oci_args(
        scratch_dir: &Path,
        workspace_ro: Option<&Path>,
        image: &str,
        profile: &SandboxRuntimeProfile,
        command: &str,
        args: &[String],
    ) -> Vec<String> {
        build_oci_args_with_container_name(
            scratch_dir,
            workspace_ro,
            image,
            profile,
            None,
            command,
            args,
        )
    }

    /// Validating variant of `build_oci_args` that rejects sensitive `workspace_ro` paths,
    /// forbidden mount characters, invalid image references, and invalid env pairs.
    pub fn build_oci_args_checked(
        scratch_dir: &Path,
        workspace_ro: Option<&Path>,
        home_dir: Option<&Path>,
        image: &str,
        profile: &SandboxRuntimeProfile,
        command: &str,
        args: &[String],
    ) -> Result<Vec<String>, SandboxRuntimeError> {
        let valid_image = validate_oci_image(Some(image))?;
        validate_oci_mount_path(scratch_dir, "scratch_dir")?;
        if let Some(ws) = workspace_ro {
            validate_workspace_ro_path(ws, home_dir)?;
            validate_oci_mount_path(ws, "workspace_ro")?;
        }
        validate_env_allowlist(&profile.env_allowlist)?;
        Ok(build_oci_args_with_container_name(
            scratch_dir,
            workspace_ro,
            valid_image,
            profile,
            None,
            command,
            args,
        ))
    }

    /// Executes a command strictly inside the selected OS/container sandbox.
    pub async fn execute(
        &self,
        profile: &SandboxRuntimeProfile,
        command: &str,
        args: &[String],
        oci_image: Option<&str>,
    ) -> Result<ReaExecutionReceipt, SandboxRuntimeError> {
        validate_command_and_args(command, args)?;

        if profile.tier == SandboxCapabilityTier::R1ReadOnlyStatic {
            return Err(SandboxRuntimeError::RuntimeUnavailable {
                tier: profile.tier,
                message:
                    "OP_READONLY_STATIC forbids command execution; use rea-bridge static firewall"
                        .to_string(),
            });
        }

        if profile.allow_network {
            return Err(SandboxRuntimeError::NetworkForbiddenForTier);
        }

        let now_unix_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|dur| dur.as_secs() as i64)
            .unwrap_or(0);
        let human_approved = match (
            self.r3_approval_secret.as_deref(),
            profile.human_approval_grant.as_ref(),
        ) {
            (Some(secret), Some(grant)) => {
                verify_r3_approval_grant(secret, grant, command, args, now_unix_secs)
            }
            _ => false,
        };
        if profile.tier == SandboxCapabilityTier::R3ActiveInstrumentation && !human_approved {
            return Err(SandboxRuntimeError::HumanApprovalRequired);
        }

        let backend = Self::select_backend(profile.tier, &self.available_backends)?;
        validate_env_allowlist(&profile.env_allowlist)?;
        validate_env_allowlist(&profile.host_cli_env_allowlist)?;

        let home_dir = std::env::var_os("HOME").map(PathBuf::from);
        let workspace_ro = profile.workspace_ro_path.as_deref();
        if let Some(ws) = workspace_ro {
            validate_workspace_ro_path(ws, home_dir.as_deref())?;
        }

        let scratch = TempSandboxScratchDir::new()?;
        let timeout_ms = profile.effective_timeout_ms();

        let mut oci_cleanup: Option<(PathBuf, String)> = None;
        let mut cmd = match backend {
            SandboxBackendKind::Seatbelt => {
                let sbpl = Self::build_seatbelt_profile_checked(
                    scratch.path(),
                    workspace_ro,
                    home_dir.as_deref(),
                )?;
                let mut c = Command::new("/usr/bin/sandbox-exec");
                c.arg("-p").arg(sbpl).arg(command).args(args);
                c.env_clear();
                c.env("TMPDIR", scratch.path());
                apply_env_allowlist(&mut c, &profile.env_allowlist);
                c
            }
            SandboxBackendKind::Bwrap => {
                let bwrap_bin = find_binary_on_path("bwrap").ok_or_else(|| {
                    SandboxRuntimeError::RuntimeUnavailable {
                        tier: profile.tier,
                        message: "bwrap binary not found on PATH".to_string(),
                    }
                })?;
                let bwrap_args = Self::build_bwrap_args_checked(
                    scratch.path(),
                    workspace_ro,
                    home_dir.as_deref(),
                    &profile.env_allowlist,
                    command,
                    args,
                )?;
                let mut c = Command::new(bwrap_bin);
                c.args(&bwrap_args);
                c.env_clear();
                c.env("TMPDIR", scratch.path());
                c
            }
            SandboxBackendKind::OciDocker | SandboxBackendKind::OciPodman => {
                let image = validate_oci_image(oci_image)?;
                validate_oci_mount_path(scratch.path(), "scratch_dir")?;
                if let Some(ws) = workspace_ro {
                    validate_oci_mount_path(ws, "workspace_ro")?;
                }
                let bin_name = if backend == SandboxBackendKind::OciDocker {
                    "docker"
                } else {
                    "podman"
                };
                let oci_bin = find_binary_on_path(bin_name).ok_or_else(|| {
                    SandboxRuntimeError::RuntimeUnavailable {
                        tier: profile.tier,
                        message: format!("{bin_name} binary not found on PATH"),
                    }
                })?;
                let container_name = format!("cowok-sbx-{}", Uuid::new_v4().simple());
                let oci_args = build_oci_args_with_container_name(
                    scratch.path(),
                    workspace_ro,
                    image,
                    profile,
                    Some(&container_name),
                    command,
                    args,
                );
                let mut c = Command::new(&oci_bin);
                c.args(&oci_args);
                c.env_clear();
                // Apply ONLY host_cli_env_allowlist to the host docker/podman CLI process.
                // Container env_allowlist values are forwarded strictly via container `-e` flags.
                apply_env_allowlist(&mut c, &profile.host_cli_env_allowlist);
                oci_cleanup = Some((oci_bin, container_name));
                c
            }
            SandboxBackendKind::Unavailable => {
                return Err(SandboxRuntimeError::RuntimeUnavailable {
                    tier: profile.tier,
                    message: "Sandbox backend is unavailable".to_string(),
                });
            }
        };

        cmd.current_dir(scratch.path())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(unix)]
        cmd.process_group(0);

        #[cfg(unix)]
        if matches!(
            backend,
            SandboxBackendKind::Seatbelt | SandboxBackendKind::Bwrap
        ) {
            let rlimit_plan = build_rlimit_plan(profile);
            // SAFETY: `apply_rlimits_in_child` calls only async-signal-safe `getrlimit`/`setrlimit` syscalls on stack structs with no allocation or locks.
            unsafe {
                cmd.pre_exec(move || apply_rlimits_in_child(rlimit_plan));
            }
        }

        let started = Instant::now();
        let mut child = cmd.spawn().map_err(|e| {
            SandboxRuntimeError::IoError(format!(
                "Failed spawning sandbox backend '{}': {e}",
                backend.as_str()
            ))
        })?;

        let pid = child.id();
        let mut guard = SandboxProcessGuard::new(pid, oci_cleanup.clone());

        let stdout_pipe = child.stdout.take();
        let stderr_pipe = child.stderr.take();
        let stdout_task = tokio::spawn(read_bounded_stream(stdout_pipe, MAX_CAPTURE_BYTES));
        let stderr_task = tokio::spawn(read_bounded_stream(stderr_pipe, MAX_CAPTURE_BYTES));

        let wait_result =
            tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait()).await;

        let (timed_out, exit_code) = match wait_result {
            Ok(Ok(status)) => (false, status.code()),
            Ok(Err(e)) => {
                if let Some((ref oci_bin, ref name)) = oci_cleanup {
                    cleanup_oci_container(oci_bin, name).await;
                }
                if let Some(pgid) = pid {
                    kill_process_group_no_unsafe(pgid).await;
                }
                let _ = child.start_kill();
                let _ = tokio::time::timeout(
                    Duration::from_millis(KILL_SUBPROCESS_TIMEOUT_MS),
                    child.wait(),
                )
                .await;
                guard.disarm();
                stdout_task.abort();
                stderr_task.abort();
                let _ = scratch.cleanup_now();
                return Err(SandboxRuntimeError::IoError(format!(
                    "Failed waiting on sandbox child: {e}"
                )));
            }
            Err(_elapsed) => {
                if let Some((ref oci_bin, ref name)) = oci_cleanup {
                    cleanup_oci_container(oci_bin, name).await;
                }
                if let Some(pgid) = pid {
                    kill_process_group_no_unsafe(pgid).await;
                }
                let _ = child.start_kill();
                let _ = tokio::time::timeout(
                    Duration::from_millis(KILL_SUBPROCESS_TIMEOUT_MS),
                    child.wait(),
                )
                .await;
                (true, None)
            }
        };

        // Drain pipes briefly so normal exits capture all output while orphaned FDs cannot hang.
        let stdout_bytes = drain_reader_with_grace(stdout_task, pid).await;
        let stderr_bytes = drain_reader_with_grace(stderr_task, pid).await;

        guard.disarm();
        let duration_ms = started.elapsed().as_millis() as u64;
        let scratch_cleaned = scratch.cleanup_now();

        Ok(ReaExecutionReceipt {
            tier: profile.tier,
            backend,
            command: command.to_string(),
            exit_code,
            timed_out,
            stdout: String::from_utf8_lossy(&stdout_bytes).into_owned(),
            stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
            duration_ms,
            scratch_cleaned,
            human_approved,
        })
    }
}

fn build_oci_args_with_container_name(
    scratch_dir: &Path,
    workspace_ro: Option<&Path>,
    image: &str,
    profile: &SandboxRuntimeProfile,
    container_name: Option<&str>,
    command: &str,
    args: &[String],
) -> Vec<String> {
    let mut out = vec!["run".to_string(), "--rm".to_string()];
    if let Some(name) = container_name {
        out.push("--name".to_string());
        out.push(name.to_string());
    }
    out.extend([
        "--network=none".to_string(),
        "--read-only".to_string(),
        "--cap-drop=ALL".to_string(),
        "--security-opt=no-new-privileges".to_string(),
        format!("--pids-limit={}", profile.effective_pids_limit()),
        format!("--memory={}m", profile.effective_memory_limit_mb()),
        "--tmpfs=/tmp:rw,noexec,nosuid,size=64m".to_string(),
        "-v".to_string(),
        format!("{}:/scratch:rw", scratch_dir.to_string_lossy()),
    ]);
    if let Some(ws) = workspace_ro {
        out.push("-v".to_string());
        out.push(format!("{}:/workspace:ro", ws.to_string_lossy()));
    }
    out.push("-w".to_string());
    out.push("/scratch".to_string());
    for (k, v) in &profile.env_allowlist {
        if is_valid_env_pair(k, v).is_ok() {
            out.push("-e".to_string());
            out.push(format!("{k}={v}"));
        }
    }
    out.push(image.to_string());
    out.push(command.to_string());
    out.extend(args.iter().cloned());
    out
}

fn push_subpath_dedup(sbpl: &mut String, raw: &str, canon: Option<&str>) {
    sbpl.push_str(&format!("  (subpath \"{raw}\")\n"));
    if let Some(c) = canon {
        if c != raw {
            sbpl.push_str(&format!("  (subpath \"{c}\")\n"));
        }
    }
}

fn append_denied_home_subpaths(sbpl: &mut String, home: &str) {
    let trimmed = home.trim_end_matches('/');
    for rel in DENIED_HOME_REL_DIRS {
        sbpl.push_str(&format!("  (subpath \"{trimmed}/{rel}\")\n"));
    }
}

fn normalize_lexical_path(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut normalized = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    if normalized.as_os_str().is_empty() && path.is_absolute() {
        PathBuf::from("/")
    } else {
        normalized
    }
}

fn contains_denied_path_segments(path: &Path) -> Option<&'static str> {
    let parts: Vec<String> = path
        .components()
        .filter_map(|comp| match comp {
            std::path::Component::Normal(os) => Some(os.to_string_lossy().to_ascii_lowercase()),
            _ => None,
        })
        .collect();
    for rel in DENIED_HOME_REL_DIRS {
        let needle: Vec<&str> = rel.split('/').collect();
        if needle.is_empty() || parts.len() < needle.len() {
            continue;
        }
        if parts.windows(needle.len()).any(|window| {
            window
                .iter()
                .zip(needle.iter())
                .all(|(segment, target)| segment == target)
        }) {
            return Some(rel);
        }
    }
    None
}

/// Validates that a read-only workspace mount path cannot expose `/`, `$HOME`, ancestors of
/// `$HOME`, system roots, or credential/vault directories on any sandbox backend.
/// Checks both raw (lexically normalized) and canonicalized paths when present on disk.
pub fn validate_workspace_ro_path(
    ws: &Path,
    home_dir: Option<&Path>,
) -> Result<(), SandboxRuntimeError> {
    if ws.as_os_str().is_empty() || !ws.is_absolute() {
        return Err(SandboxRuntimeError::InvalidCommand(format!(
            "workspace_ro path must be a non-empty absolute path: '{}'",
            ws.display()
        )));
    }

    let mut ws_candidates = vec![normalize_lexical_path(ws)];
    if let Ok(canon) = fs::canonicalize(ws) {
        let norm_canon = normalize_lexical_path(&canon);
        if !ws_candidates.contains(&norm_canon) {
            ws_candidates.push(norm_canon);
        }
    }

    let mut home_candidates = Vec::new();
    if let Some(home) = home_dir {
        if !home.as_os_str().is_empty() {
            home_candidates.push(normalize_lexical_path(home));
            if let Ok(canon) = fs::canonicalize(home) {
                let norm_canon = normalize_lexical_path(&canon);
                if !home_candidates.contains(&norm_canon) {
                    home_candidates.push(norm_canon);
                }
            }
        }
    }

    for candidate in &ws_candidates {
        if candidate.parent().is_none() {
            return Err(SandboxRuntimeError::InvalidCommand(
                "workspace_ro cannot mount filesystem root '/'".to_string(),
            ));
        }
        for exact in DENIED_SYSTEM_ROOTS_EXACT {
            if candidate == Path::new(exact) {
                return Err(SandboxRuntimeError::InvalidCommand(format!(
                    "workspace_ro cannot mount system root '{exact}'"
                )));
            }
        }
        for subtree in DENIED_SYSTEM_ROOTS_SUBTREE {
            if candidate.starts_with(Path::new(subtree)) {
                return Err(SandboxRuntimeError::InvalidCommand(format!(
                    "workspace_ro cannot mount inside system root '{subtree}'"
                )));
            }
        }
        for home in &home_candidates {
            if candidate == home || home.starts_with(candidate) {
                return Err(SandboxRuntimeError::InvalidCommand(format!(
                    "workspace_ro cannot mount $HOME or an ancestor of $HOME: '{}'",
                    candidate.display()
                )));
            }
        }
        if let Some(rel) = contains_denied_path_segments(candidate) {
            return Err(SandboxRuntimeError::InvalidCommand(format!(
                "workspace_ro cannot expose sensitive path segment '{rel}': '{}'",
                candidate.display()
            )));
        }
    }

    Ok(())
}

#[cfg(unix)]
fn clamp_to_existing_hard_limit(desired: libc::rlim_t, current: &libc::rlimit) -> libc::rlim_t {
    if current.rlim_max == libc::RLIM_INFINITY {
        desired
    } else {
        desired.min(current.rlim_max)
    }
}

#[cfg(unix)]
fn apply_rlimits_in_child(plan: SandboxRlimitPlan) -> std::io::Result<()> {
    let mut cur = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: `cur` is a valid stack-allocated `libc::rlimit`; `getrlimit` is async-signal-safe.
    let cpu_target = if unsafe { libc::getrlimit(libc::RLIMIT_CPU, &mut cur) } == 0 {
        clamp_to_existing_hard_limit(plan.cpu_secs as libc::rlim_t, &cur)
    } else {
        plan.cpu_secs as libc::rlim_t
    };
    let cpu = libc::rlimit {
        rlim_cur: cpu_target,
        rlim_max: cpu_target,
    };
    // SAFETY: `cpu` is a valid stack-allocated `libc::rlimit`; `setrlimit` is async-signal-safe.
    if unsafe { libc::setrlimit(libc::RLIMIT_CPU, &cpu) } != 0 {
        return Err(std::io::Error::last_os_error());
    }

    // SAFETY: `cur` is a valid stack-allocated `libc::rlimit`; `getrlimit` is async-signal-safe.
    let fsize_target = if unsafe { libc::getrlimit(libc::RLIMIT_FSIZE, &mut cur) } == 0 {
        clamp_to_existing_hard_limit(plan.fsize_bytes as libc::rlim_t, &cur)
    } else {
        plan.fsize_bytes as libc::rlim_t
    };
    let fsize = libc::rlimit {
        rlim_cur: fsize_target,
        rlim_max: fsize_target,
    };
    // SAFETY: `fsize` is a valid stack-allocated `libc::rlimit`; `setrlimit` is async-signal-safe.
    if unsafe { libc::setrlimit(libc::RLIMIT_FSIZE, &fsize) } != 0 {
        return Err(std::io::Error::last_os_error());
    }

    #[cfg(target_os = "linux")]
    {
        let desired_mem = libc::rlim_t::try_from(plan.memory_bytes).unwrap_or(libc::rlim_t::MAX);
        // SAFETY: `cur` is a valid stack-allocated `libc::rlimit`; `getrlimit` is async-signal-safe.
        let mem_target = if unsafe { libc::getrlimit(libc::RLIMIT_AS, &mut cur) } == 0 {
            clamp_to_existing_hard_limit(desired_mem, &cur)
        } else {
            desired_mem
        };
        let as_limit = libc::rlimit {
            rlim_cur: mem_target,
            rlim_max: mem_target,
        };
        // SAFETY: `as_limit` is a valid stack-allocated `libc::rlimit`; `setrlimit` is async-signal-safe.
        if unsafe { libc::setrlimit(libc::RLIMIT_AS, &as_limit) } != 0 {
            return Err(std::io::Error::last_os_error());
        }

        let desired_nproc = plan.pids_limit as libc::rlim_t;
        // SAFETY: `cur` is a valid stack-allocated `libc::rlimit`; `getrlimit` is async-signal-safe.
        let nproc_target = if unsafe { libc::getrlimit(libc::RLIMIT_NPROC, &mut cur) } == 0 {
            clamp_to_existing_hard_limit(desired_nproc, &cur)
        } else {
            desired_nproc
        };
        let nproc = libc::rlimit {
            rlim_cur: nproc_target,
            rlim_max: nproc_target,
        };
        // SAFETY: `nproc` is a valid stack-allocated `libc::rlimit`; `setrlimit` is async-signal-safe.
        if unsafe { libc::setrlimit(libc::RLIMIT_NPROC, &nproc) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
    }

    #[cfg(target_os = "macos")]
    {
        // macOS XNU rejects lowering RLIMIT_DATA/RLIMIT_AS below the process vm_map ceiling with EINVAL.
        // Enforce RLIMIT_NOFILE instead alongside RLIMIT_CPU and RLIMIT_FSIZE; memory/PID ceilings
        // are enforced via Linux RLIMIT_AS/RLIMIT_NPROC and OCI `--memory`/`--pids-limit`.
        let desired_nofile: libc::rlim_t = 256;
        // SAFETY: `cur` is a valid stack-allocated `libc::rlimit`; `getrlimit` is async-signal-safe.
        let nofile_target = if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut cur) } == 0 {
            clamp_to_existing_hard_limit(desired_nofile, &cur)
        } else {
            desired_nofile
        };
        let nofile_limit = libc::rlimit {
            rlim_cur: nofile_target,
            rlim_max: nofile_target,
        };
        // SAFETY: `nofile_limit` is a valid stack-allocated `libc::rlimit`; `setrlimit` is async-signal-safe.
        if unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &nofile_limit) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
    }

    Ok(())
}

fn validate_sbpl_path(path: &Path, label: &str) -> Result<String, SandboxRuntimeError> {
    let s = path.to_str().ok_or_else(|| {
        SandboxRuntimeError::InvalidCommand(format!("{label} is not valid UTF-8"))
    })?;
    if s.is_empty()
        || s.contains('"')
        || s.contains('\\')
        || s.contains('\n')
        || s.contains('\r')
        || s.contains('\0')
    {
        return Err(SandboxRuntimeError::InvalidCommand(format!(
            "{label} contains forbidden SBPL characters"
        )));
    }
    Ok(s.to_string())
}

fn validate_oci_mount_path(path: &Path, label: &str) -> Result<(), SandboxRuntimeError> {
    let s = path.to_str().ok_or_else(|| {
        SandboxRuntimeError::InvalidCommand(format!("{label} is not valid UTF-8"))
    })?;
    if s.is_empty() || s.contains(':') || s.contains('\n') || s.contains('\r') || s.contains('\0') {
        return Err(SandboxRuntimeError::InvalidCommand(format!(
            "{label} contains forbidden OCI mount characters"
        )));
    }
    Ok(())
}

fn validate_oci_image(image: Option<&str>) -> Result<&str, SandboxRuntimeError> {
    let img = image.map(str::trim).unwrap_or("");
    if img.is_empty() || img.starts_with('-') || img.chars().any(|c| c.is_whitespace() || c == '\0')
    {
        return Err(SandboxRuntimeError::InvalidCommand(
            "Valid OCI image reference is required for OCI sandbox execution".to_string(),
        ));
    }
    Ok(img)
}

fn validate_command_and_args(command: &str, args: &[String]) -> Result<(), SandboxRuntimeError> {
    if command.trim().is_empty()
        || command.contains('\0')
        || command.contains('\n')
        || command.contains('\r')
    {
        return Err(SandboxRuntimeError::InvalidCommand(
            "Command must be non-empty and free of control characters".to_string(),
        ));
    }
    for arg in args {
        if arg.contains('\0') {
            return Err(SandboxRuntimeError::InvalidCommand(
                "Command argument contains NUL byte".to_string(),
            ));
        }
    }
    Ok(())
}

fn is_valid_env_pair(key: &str, value: &str) -> Result<(), SandboxRuntimeError> {
    let valid_key =
        !key.is_empty() && (key.as_bytes()[0].is_ascii_alphabetic() || key.as_bytes()[0] == b'_');
    let chars_ok = key
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_');
    if !valid_key || !chars_ok || key.contains('=') || key.contains('\0') {
        return Err(SandboxRuntimeError::InvalidCommand(format!(
            "Invalid environment variable key: '{key}'"
        )));
    }
    if FORBIDDEN_ENV_KEYS
        .iter()
        .any(|blocked| blocked.eq_ignore_ascii_case(key))
    {
        return Err(SandboxRuntimeError::InvalidCommand(format!(
            "Forbidden environment variable key in sandbox: '{key}'"
        )));
    }
    if value.contains('\0') {
        return Err(SandboxRuntimeError::InvalidCommand(format!(
            "Environment variable '{key}' value contains NUL byte"
        )));
    }
    Ok(())
}

fn validate_env_allowlist(env_allowlist: &[(String, String)]) -> Result<(), SandboxRuntimeError> {
    for (k, v) in env_allowlist {
        is_valid_env_pair(k, v)?;
    }
    Ok(())
}

fn apply_env_allowlist(cmd: &mut Command, env_allowlist: &[(String, String)]) {
    for (k, v) in env_allowlist {
        cmd.env(k, v);
    }
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn find_binary_on_path(binary_name: &str) -> Option<PathBuf> {
    if binary_name.is_empty() || binary_name.contains('/') || binary_name.contains('\0') {
        return None;
    }
    if let Some(path_os) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_os) {
            let candidate = dir.join(binary_name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    for fallback_dir in ["/usr/bin", "/usr/local/bin", "/opt/homebrew/bin", "/bin"] {
        let candidate = Path::new(fallback_dir).join(binary_name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

#[cfg(unix)]
fn find_kill_binary() -> Option<PathBuf> {
    for candidate in ["/bin/kill", "/usr/bin/kill"] {
        let p = Path::new(candidate);
        if is_executable_file(p) {
            return Some(p.to_path_buf());
        }
    }
    None
}

async fn kill_process_group_no_unsafe(pgid: u32) {
    #[cfg(unix)]
    {
        let Some(kill_bin) = find_kill_binary() else {
            return;
        };
        let mut cmd = Command::new(kill_bin);
        cmd.arg("-KILL")
            .arg("--")
            .arg(format!("-{pgid}"))
            .env_clear()
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let _ = tokio::time::timeout(
            Duration::from_millis(KILL_SUBPROCESS_TIMEOUT_MS),
            cmd.status(),
        )
        .await;
    }
    #[cfg(not(unix))]
    {
        let _ = pgid;
    }
}

async fn cleanup_oci_container(oci_bin: &Path, container_name: &str) {
    let mut cmd = Command::new(oci_bin);
    cmd.args(["rm", "-f", container_name])
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let _ = tokio::time::timeout(Duration::from_millis(OCI_RM_TIMEOUT_MS), cmd.status()).await;
}

async fn read_bounded_stream<R: tokio::io::AsyncRead + Unpin>(
    pipe: Option<R>,
    max_bytes: usize,
) -> Vec<u8> {
    let Some(mut reader) = pipe else {
        return Vec::new();
    };
    let mut captured = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf).await {
            Ok(0) => break,
            Ok(n) => {
                if captured.len() < max_bytes {
                    let remaining = max_bytes - captured.len();
                    let take = n.min(remaining);
                    captured.extend_from_slice(&buf[..take]);
                }
                // Continue draining past max_bytes so the child cannot deadlock on a full pipe.
            }
            Err(_) => break,
        }
    }
    captured
}

async fn drain_reader_with_grace(
    mut task: tokio::task::JoinHandle<Vec<u8>>,
    pid: Option<u32>,
) -> Vec<u8> {
    match tokio::time::timeout(Duration::from_millis(READER_DRAIN_GRACE_MS), &mut task).await {
        Ok(Ok(bytes)) => bytes,
        _ => {
            if let Some(pgid) = pid {
                kill_process_group_no_unsafe(pgid).await;
            }
            task.abort();
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn select_backend_is_fail_closed_for_r1_r2_r3() {
        // R1 forbids execution altogether.
        let r1_err = SandboxRuntimeRunner::select_backend(
            SandboxCapabilityTier::R1ReadOnlyStatic,
            &[SandboxBackendKind::OciDocker, SandboxBackendKind::Seatbelt],
        )
        .unwrap_err();
        assert_eq!(r1_err.code(), "SANDBOX_RUNTIME_UNAVAILABLE");

        // R2 with empty or Unavailable-only list must fail closed.
        let r2_empty =
            SandboxRuntimeRunner::select_backend(SandboxCapabilityTier::R2StatefulSandboxed, &[])
                .unwrap_err();
        assert_eq!(r2_empty.code(), "SANDBOX_RUNTIME_UNAVAILABLE");

        let r2_unavail = SandboxRuntimeRunner::select_backend(
            SandboxCapabilityTier::R2StatefulSandboxed,
            &[SandboxBackendKind::Unavailable],
        )
        .unwrap_err();
        assert_eq!(r2_unavail.code(), "SANDBOX_RUNTIME_UNAVAILABLE");

        // R3 with empty or OS-only sandboxes must fail closed.
        let r3_empty = SandboxRuntimeRunner::select_backend(
            SandboxCapabilityTier::R3ActiveInstrumentation,
            &[],
        )
        .unwrap_err();
        assert_eq!(r3_empty.code(), "SANDBOX_RUNTIME_UNAVAILABLE");

        let r3_os_only = SandboxRuntimeRunner::select_backend(
            SandboxCapabilityTier::R3ActiveInstrumentation,
            &[SandboxBackendKind::Seatbelt, SandboxBackendKind::Bwrap],
        )
        .unwrap_err();
        assert_eq!(r3_os_only.code(), "SANDBOX_RUNTIME_UNAVAILABLE");

        // R3 accepts OCI Docker or Podman.
        assert_eq!(
            SandboxRuntimeRunner::select_backend(
                SandboxCapabilityTier::R3ActiveInstrumentation,
                &[SandboxBackendKind::Seatbelt, SandboxBackendKind::OciPodman],
            ),
            Ok(SandboxBackendKind::OciPodman)
        );
        assert_eq!(
            SandboxRuntimeRunner::select_backend(
                SandboxCapabilityTier::R3ActiveInstrumentation,
                &[SandboxBackendKind::OciPodman, SandboxBackendKind::OciDocker],
            ),
            Ok(SandboxBackendKind::OciDocker)
        );
    }

    #[tokio::test]
    async fn r3_requires_non_empty_human_approval_token() {
        let secret = b"unit-test-r3-hmac-secret".to_vec();
        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|dur| dur.as_secs() as i64)
            .unwrap_or(0);
        let runner = SandboxRuntimeRunner::with_backends(vec![SandboxBackendKind::OciDocker])
            .with_r3_approval_secret(secret.clone());
        let mut profile = SandboxRuntimeProfile {
            tier: SandboxCapabilityTier::R3ActiveInstrumentation,
            human_approval_token: Some("arbitrary-unsigned-string".to_string()),
            ..Default::default()
        };
        // Plain arbitrary string without a valid signed grant MUST be rejected.
        let err = runner
            .execute(&profile, "/bin/true", &[], Some("alpine:3.20"))
            .await
            .unwrap_err();
        assert_eq!(err, SandboxRuntimeError::HumanApprovalRequired);
        assert_eq!(err.code(), "HUMAN_ONLY_APPROVAL_REQUIRED");

        // Expired grant rejected.
        let expired = sign_r3_approval_grant(
            &secret,
            "g-exp",
            "tenant-a",
            "/bin/true",
            &[],
            now_secs - 10,
        );
        assert!(!verify_r3_approval_grant(
            &secret,
            &expired,
            "/bin/true",
            &[],
            now_secs
        ));
        profile.human_approval_grant = Some(expired);
        assert_eq!(
            runner
                .execute(&profile, "/bin/true", &[], Some("alpine:3.20"))
                .await
                .unwrap_err(),
            SandboxRuntimeError::HumanApprovalRequired
        );

        // Wrong command or tampered signature rejected.
        let valid = sign_r3_approval_grant(
            &secret,
            "g-ok",
            "tenant-a",
            "/bin/true",
            &[],
            now_secs + 300,
        );
        assert!(!verify_r3_approval_grant(
            &secret,
            &valid,
            "/bin/ls",
            &[],
            now_secs
        ));
        let mut tampered = valid.clone();
        tampered.signature_hex = format!("00{}", &valid.signature_hex[2..]);
        assert!(!verify_r3_approval_grant(
            &secret,
            &tampered,
            "/bin/true",
            &[],
            now_secs
        ));

        // Valid signed grant passes cryptographic verification.
        assert!(verify_r3_approval_grant(
            &secret,
            &valid,
            "/bin/true",
            &[],
            now_secs
        ));
        // Separate check: runner without secret still fails closed even with a signed grant.
        let no_secret_runner =
            SandboxRuntimeRunner::with_backends(vec![SandboxBackendKind::OciDocker]);
        profile.human_approval_grant = Some(valid);
        assert_eq!(
            no_secret_runner
                .execute(&profile, "/bin/true", &[], Some("alpine:3.20"))
                .await
                .unwrap_err(),
            SandboxRuntimeError::HumanApprovalRequired
        );
    }

    #[test]
    fn oci_separates_host_cli_env_from_container_env() {
        let scratch = Path::new("/tmp/cowok-sbx-env-scratch");
        let profile = SandboxRuntimeProfile {
            tier: SandboxCapabilityTier::R3ActiveInstrumentation,
            env_allowlist: vec![("CONTAINER_ONLY".to_string(), "yes".to_string())],
            host_cli_env_allowlist: vec![(
                "DOCKER_HOST".to_string(),
                "unix:///tmp/d.sock".to_string(),
            )],
            ..Default::default()
        };
        let args = SandboxRuntimeRunner::build_oci_args(
            scratch,
            None,
            "alpine:3.20",
            &profile,
            "/bin/true",
            &[],
        );
        assert!(args.iter().any(|a| a == "CONTAINER_ONLY=yes"));
        assert!(!args.iter().any(|a| a.contains("DOCKER_HOST")));
    }

    #[tokio::test]
    async fn allow_network_is_rejected_for_r2_and_r3() {
        let runner = SandboxRuntimeRunner::with_backends(vec![
            SandboxBackendKind::Seatbelt,
            SandboxBackendKind::OciDocker,
        ]);

        let r2 = SandboxRuntimeProfile {
            tier: SandboxCapabilityTier::R2StatefulSandboxed,
            allow_network: true,
            ..Default::default()
        };
        let err_r2 = runner
            .execute(&r2, "/bin/true", &[], None)
            .await
            .unwrap_err();
        assert_eq!(err_r2, SandboxRuntimeError::NetworkForbiddenForTier);
        assert_eq!(err_r2.code(), "NETWORK_FORBIDDEN_FOR_TIER");

        let r3 = SandboxRuntimeProfile {
            tier: SandboxCapabilityTier::R3ActiveInstrumentation,
            allow_network: true,
            human_approval_token: Some("approved-token-1".to_string()),
            ..Default::default()
        };
        let err_r3 = runner
            .execute(&r3, "/bin/true", &[], Some("alpine:3.20"))
            .await
            .unwrap_err();
        assert_eq!(err_r3, SandboxRuntimeError::NetworkForbiddenForTier);
    }

    #[test]
    fn seatbelt_profile_denies_network_secrets_and_injection() {
        let scratch = Path::new("/tmp/cowok-sbx-unit-scratch");
        let ws = Path::new("/tmp/cowok-sbx-unit-ws");
        let home = Path::new("/Users/example");

        let sbpl = SandboxRuntimeRunner::build_seatbelt_profile(scratch, Some(ws), Some(home));
        assert!(sbpl.contains("(version 1)"));
        assert!(sbpl.contains("(deny default)"));
        assert!(sbpl.contains("(deny network*)"));
        assert!(sbpl.contains("(allow file-write*"));
        for sensitive in [
            ".ssh",
            ".aws",
            ".gemini",
            ".codex",
            ".claude",
            ".config/gcloud",
            ".cowok-design",
        ] {
            assert!(
                sbpl.contains(&format!("/Users/example/{sensitive}")),
                "missing deny subpath for {sensitive}: {sbpl}"
            );
        }

        // Even with home_dir = None, regex denials remain enforced.
        let sbpl_no_home = SandboxRuntimeRunner::build_seatbelt_profile(scratch, None, None);
        assert!(sbpl_no_home.contains(r#"(regex #"/\.ssh(/|$)")"#));
        assert!(sbpl_no_home.contains(r#"(regex #"/\.cowok-design(/|$)")"#));

        // Reject quote, backslash, and newline injection in SBPL paths.
        for bad in [
            "/tmp/bad\"path",
            "/tmp/bad\\path",
            "/tmp/bad\n(allow network*)",
        ] {
            let err =
                SandboxRuntimeRunner::build_seatbelt_profile_checked(Path::new(bad), None, None)
                    .unwrap_err();
            assert_eq!(err.code(), "INVALID_COMMAND");

            let fallback = SandboxRuntimeRunner::build_seatbelt_profile(Path::new(bad), None, None);
            assert_eq!(fallback, FAIL_CLOSED_SBPL);
            assert!(!fallback.contains("allow network*"));
        }
    }

    #[test]
    fn oci_and_bwrap_args_enforce_isolation_flags() {
        let scratch = Path::new("/tmp/cowok-sbx-oci-scratch");
        let ws = Path::new("/tmp/cowok-sbx-oci-ws");
        let profile = SandboxRuntimeProfile {
            tier: SandboxCapabilityTier::R3ActiveInstrumentation,
            memory_limit_mb: 256,
            pids_limit: 32,
            ..Default::default()
        };
        let cmd_args = vec!["-la".to_string()];
        let oci = SandboxRuntimeRunner::build_oci_args(
            scratch,
            Some(ws),
            "alpine:3.20",
            &profile,
            "ls",
            &cmd_args,
        );
        for required in [
            "--rm",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--pids-limit=32",
            "--memory=256m",
            "--tmpfs=/tmp:rw,noexec,nosuid,size=64m",
        ] {
            assert!(
                oci.iter().any(|a| a == required),
                "missing OCI flag '{required}' in {oci:?}"
            );
        }
        assert!(oci
            .iter()
            .any(|a| a == "/tmp/cowok-sbx-oci-scratch:/scratch:rw"));
        assert!(oci
            .iter()
            .any(|a| a == "/tmp/cowok-sbx-oci-ws:/workspace:ro"));
        if let Ok(home) = std::env::var("HOME") {
            assert!(
                !oci.iter().any(|a| a.starts_with(&format!("{home}:"))),
                "OCI args must never mount $HOME: {oci:?}"
            );
        }

        let bwrap = SandboxRuntimeRunner::build_bwrap_args(scratch, Some(ws), "ls", &cmd_args);
        for required in [
            "--unshare-all",
            "--die-with-parent",
            "--new-session",
            "--clearenv",
        ] {
            assert!(bwrap.iter().any(|a| a == required));
        }
    }

    #[test]
    fn temp_sandbox_scratch_dir_uses_0700_and_cleans_up_on_drop() {
        let dir = TempSandboxScratchDir::new().unwrap();
        let path = dir.path().to_path_buf();
        assert!(path.exists());
        #[cfg(unix)]
        {
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o700, "scratch dir mode must be 0o700, got {mode:o}");
        }
        drop(dir);
        assert!(!path.exists(), "scratch dir must be removed on drop");
    }

    #[test]
    fn profile_clamps_timeout_and_rejects_forbidden_env_keys() {
        let profile = SandboxRuntimeProfile {
            timeout_ms: 999_999,
            ..Default::default()
        };
        assert_eq!(profile.effective_timeout_ms(), MAX_TIMEOUT_MS);

        assert!(is_valid_env_pair("LD_PRELOAD", "/tmp/evil.so").is_err());
        assert!(is_valid_env_pair("DYLD_INSERT_LIBRARIES", "/tmp/evil.dylib").is_err());
        assert!(is_valid_env_pair("SAFE_KEY", "ok").is_ok());
        assert!(is_valid_env_pair("1BAD", "nope").is_err());
    }

    #[test]
    fn validate_workspace_ro_path_blocks_sensitive_roots_and_allows_project_dir() {
        let home = Path::new("/Users/example");
        let denied = [
            "/",
            "/Users/example",
            "/Users",
            "/Users/example/.ssh",
            "/Users/example/.ssh/id_ed25519",
            "/Users/example/.cowok-design",
            "/Users/example/.cowok-design/vault",
            "/Users/example/.aws",
            "/Users/example/.gemini",
            "/Users/example/.codex",
            "/Users/example/.claude",
            "/Users/example/.config/gcloud",
            "/Users/example/.gnupg",
            "/Users/example/.kube",
            "/tmp/proj/.gnupg/private-keys-v1.d",
            "/tmp/proj/.kube/config",
            "/etc",
            "/etc/ssh",
            "/private/etc",
            "/var",
            "/private/var",
            "/System",
            "/Library",
            "/proc",
            "/sys",
            "/dev",
            "/tmp/proj/../../Users/example",
        ];
        for bad in denied {
            let err = validate_workspace_ro_path(Path::new(bad), Some(home))
                .expect_err(&format!("expected workspace_ro '{bad}' to be rejected"));
            assert_eq!(err.code(), "INVALID_COMMAND", "bad path '{bad}'");
        }

        // Checked builders propagate the same rejection before spawning any backend.
        let scratch = Path::new("/tmp/cowok-sbx-check-scratch");
        let profile = SandboxRuntimeProfile::default();
        assert_eq!(
            SandboxRuntimeRunner::build_bwrap_args_checked(
                scratch,
                Some(Path::new("/Users/example/.ssh")),
                Some(home),
                &[],
                "/bin/true",
                &[],
            )
            .unwrap_err()
            .code(),
            "INVALID_COMMAND"
        );
        assert_eq!(
            SandboxRuntimeRunner::build_oci_args_checked(
                scratch,
                Some(Path::new("/etc")),
                Some(home),
                "alpine:3.20",
                &profile,
                "/bin/true",
                &[],
            )
            .unwrap_err()
            .code(),
            "INVALID_COMMAND"
        );

        // Normal project directory under /tmp is allowed.
        assert!(validate_workspace_ro_path(Path::new("/tmp/my-project-ws"), Some(home)).is_ok());
        assert!(SandboxRuntimeRunner::build_bwrap_args_checked(
            scratch,
            Some(Path::new("/tmp/my-project-ws")),
            Some(home),
            &[("SAFE_KEY".to_string(), "value".to_string())],
            "/bin/true",
            &[],
        )
        .is_ok());
        assert!(SandboxRuntimeRunner::build_oci_args_checked(
            scratch,
            Some(Path::new("/tmp/my-project-ws")),
            Some(home),
            "alpine:3.20",
            &profile,
            "/bin/true",
            &[],
        )
        .is_ok());
    }

    #[test]
    fn build_bwrap_args_with_env_places_setenv_strictly_after_clearenv() {
        let scratch = Path::new("/tmp/cowok-sbx-env-scratch");
        let ws = Path::new("/tmp/cowok-sbx-env-ws");
        let env_list = vec![
            ("SAFE_TOKEN".to_string(), "abc123".to_string()),
            ("MODE".to_string(), "sandbox".to_string()),
            ("LD_PRELOAD".to_string(), "/tmp/evil.so".to_string()),
            ("TMPDIR".to_string(), "/tmp/hijack".to_string()),
        ];
        let bwrap = SandboxRuntimeRunner::build_bwrap_args_with_env(
            scratch,
            Some(ws),
            &env_list,
            "/bin/env",
            &[],
        );

        let clearenv_idx = bwrap
            .iter()
            .position(|arg| arg == "--clearenv")
            .expect("missing --clearenv");
        let find_setenv = |key: &str| {
            bwrap
                .windows(3)
                .position(|win| win[0] == "--setenv" && win[1] == key)
        };

        let tmpdir_idx = find_setenv("TMPDIR").expect("missing --setenv TMPDIR");
        assert!(tmpdir_idx > clearenv_idx, "TMPDIR must follow --clearenv");
        assert_eq!(bwrap[tmpdir_idx + 2], "/tmp/cowok-sbx-env-scratch");

        let safe_idx = find_setenv("SAFE_TOKEN").expect("missing --setenv SAFE_TOKEN");
        assert!(safe_idx > clearenv_idx, "SAFE_TOKEN must follow --clearenv");
        assert_eq!(bwrap[safe_idx + 2], "abc123");

        let mode_idx = find_setenv("MODE").expect("missing --setenv MODE");
        assert!(mode_idx > clearenv_idx, "MODE must follow --clearenv");
        assert_eq!(bwrap[mode_idx + 2], "sandbox");

        assert!(
            find_setenv("LD_PRELOAD").is_none(),
            "forbidden key LD_PRELOAD must not be emitted"
        );
        assert!(
            !bwrap.iter().any(|arg| arg == "/tmp/hijack"),
            "env_allowlist must not override scratch TMPDIR"
        );
    }

    #[test]
    fn build_rlimit_plan_computes_cpu_fsize_memory_and_pids() {
        let profile = SandboxRuntimeProfile {
            timeout_ms: 1_250,
            memory_limit_mb: 256,
            pids_limit: 24,
            ..Default::default()
        };
        let plan = build_rlimit_plan(&profile);
        assert_eq!(plan.cpu_secs, 2);
        assert_eq!(plan.fsize_bytes, 64 * 1024 * 1024);
        assert_eq!(plan.memory_bytes, 256 * 1024 * 1024);
        assert_eq!(plan.pids_limit, 24);

        // Zero values fall back to defaults and ceiling clamps minimum CPU to 1s.
        let tiny_timeout = SandboxRuntimeProfile {
            timeout_ms: 100,
            memory_limit_mb: 0,
            pids_limit: 0,
            ..Default::default()
        };
        let tiny_plan = build_rlimit_plan(&tiny_timeout);
        assert_eq!(tiny_plan.cpu_secs, 1);
        assert_eq!(tiny_plan.fsize_bytes, DEFAULT_FSIZE_LIMIT_BYTES);
        assert_eq!(
            tiny_plan.memory_bytes,
            DEFAULT_MEMORY_LIMIT_MB * 1024 * 1024
        );
        assert_eq!(tiny_plan.pids_limit, DEFAULT_PIDS_LIMIT);
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn macos_seatbelt_adversarial_isolation_and_timeout_cleanup() {
        if !is_executable_file(Path::new("/usr/bin/sandbox-exec")) {
            eprintln!("SKIP: /usr/bin/sandbox-exec unavailable");
            return;
        }

        let runner = SandboxRuntimeRunner::with_backends(vec![SandboxBackendKind::Seatbelt]);
        let secret_dir = tempfile::tempdir().unwrap();
        let sentinel_secret = ["COWOK", "SENTINEL", "SECRET", "948271"].join("_");
        let secret_file = secret_dir.path().join("secret.txt");
        fs::write(&secret_file, &sentinel_secret).unwrap();

        let profile = SandboxRuntimeProfile {
            tier: SandboxCapabilityTier::R2StatefulSandboxed,
            timeout_ms: 5_000,
            ..Default::default()
        };

        // Probe nested sandbox restriction first (e.g. CI running inside outer Seatbelt).
        let probe = runner
            .execute(&profile, "/bin/echo", &["probe".to_string()], None)
            .await
            .unwrap();
        if probe.exit_code != Some(0)
            && (probe.stderr.contains("sandbox_apply") || probe.stderr.contains("cannot be nested"))
        {
            eprintln!(
                "SKIP: nested sandbox-exec disallowed by host Seatbelt: {}",
                probe.stderr
            );
            return;
        }
        assert_eq!(probe.exit_code, Some(0), "probe failed: {:?}", probe);
        assert!(probe.scratch_cleaned);

        // 1. Reading sentinel secret outside allowlist is BLOCKED.
        let read_receipt = runner
            .execute(
                &profile,
                "/bin/cat",
                &[secret_file.to_string_lossy().to_string()],
                None,
            )
            .await
            .unwrap();
        assert_ne!(
            read_receipt.exit_code,
            Some(0),
            "Seatbelt failed to block reading secret file"
        );
        assert!(
            !read_receipt.stdout.contains(&sentinel_secret),
            "Secret leaked into stdout"
        );
        assert!(read_receipt.scratch_cleaned);

        // 2. Writing outside ephemeral 0o700 scratch dir is BLOCKED.
        let outside_target = secret_dir.path().join("pwn.txt");
        let write_out_receipt = runner
            .execute(
                &profile,
                "/bin/sh",
                &[
                    "-c".to_string(),
                    format!("echo pwn > '{}'", outside_target.to_string_lossy()),
                ],
                None,
            )
            .await
            .unwrap();
        assert_ne!(
            write_out_receipt.exit_code,
            Some(0),
            "Seatbelt failed to block write outside scratch dir"
        );
        assert!(!outside_target.exists());
        assert!(write_out_receipt.scratch_cleaned);

        // 3. Writing inside ephemeral 0o700 scratch dir SUCCEEDS.
        let write_in_receipt = runner
            .execute(
                &profile,
                "/bin/sh",
                &[
                    "-c".to_string(),
                    "echo sandbox-ok > \"$TMPDIR/proof.txt\" && /bin/cat \"$TMPDIR/proof.txt\""
                        .to_string(),
                ],
                None,
            )
            .await
            .unwrap();
        assert_eq!(
            write_in_receipt.exit_code,
            Some(0),
            "write inside scratch failed: {:?}",
            write_in_receipt
        );
        assert_eq!(write_in_receipt.stdout.trim(), "sandbox-ok");
        assert!(write_in_receipt.scratch_cleaned);

        // 4. Explicit credential/vault paths (.ssh & .cowok-design) are BLOCKED.
        let fake_ssh_dir = secret_dir.path().join(".ssh");
        let fake_vault_dir = secret_dir.path().join(".cowok-design");
        fs::create_dir_all(&fake_ssh_dir).unwrap();
        fs::create_dir_all(&fake_vault_dir).unwrap();
        let fake_ssh_key = fake_ssh_dir.join("id_ed25519");
        let fake_vault_key = fake_vault_dir.join("vault.key");
        let ssh_sentinel = ["SSH", "SENTINEL", "KEY", "55123"].join("_");
        let vault_sentinel = ["VAULT", "SENTINEL", "KEY", "88321"].join("_");
        fs::write(&fake_ssh_key, &ssh_sentinel).unwrap();
        fs::write(&fake_vault_key, &vault_sentinel).unwrap();
        for (denied_path, sentinel) in [
            (&fake_ssh_key, ssh_sentinel.as_str()),
            (&fake_vault_key, vault_sentinel.as_str()),
        ] {
            let denied_receipt = runner
                .execute(
                    &profile,
                    "/bin/cat",
                    &[denied_path.to_string_lossy().to_string()],
                    None,
                )
                .await
                .unwrap();
            assert_ne!(
                denied_receipt.exit_code,
                Some(0),
                "Seatbelt failed to block reading {}",
                denied_path.display()
            );
            assert!(!denied_receipt.stdout.contains(sentinel));
            assert!(denied_receipt.scratch_cleaned);
        }
        if let Some(real_home) = std::env::var_os("HOME").map(PathBuf::from) {
            for rel in [".ssh", ".cowok-design"] {
                let real_target = real_home.join(rel);
                if real_target.exists() {
                    let real_receipt = runner
                        .execute(
                            &profile,
                            "/bin/ls",
                            &[real_target.to_string_lossy().to_string()],
                            None,
                        )
                        .await
                        .unwrap();
                    assert_ne!(
                        real_receipt.exit_code,
                        Some(0),
                        "Seatbelt failed to block listing real $HOME/{rel}"
                    );
                    assert!(real_receipt.scratch_cleaned);
                }
            }
        }

        // 5. Outbound TCP socket connect (including loopback) is BLOCKED.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        if is_executable_file(Path::new("/usr/bin/nc")) {
            let net_receipt = runner
                .execute(
                    &profile,
                    "/usr/bin/nc",
                    &[
                        "-z".to_string(),
                        "-w".to_string(),
                        "1".to_string(),
                        "127.0.0.1".to_string(),
                        port.to_string(),
                    ],
                    None,
                )
                .await
                .unwrap();
            assert_ne!(
                net_receipt.exit_code,
                Some(0),
                "Seatbelt failed to block outbound TCP connect: {:?}",
                net_receipt
            );
            assert!(
                listener.accept().is_err(),
                "Seatbelt allowed TCP connection to reach host listener"
            );
            assert!(net_receipt.scratch_cleaned);
        } else {
            eprintln!("SKIP: /usr/bin/nc unavailable for TCP denial probe");
        }

        // 6. Fork-spawn timeout kills entire process group (-PGID) and cleans up scratch dir.
        let timeout_profile = SandboxRuntimeProfile {
            tier: SandboxCapabilityTier::R2StatefulSandboxed,
            timeout_ms: 400,
            ..Default::default()
        };
        let timeout_receipt = runner
            .execute(
                &timeout_profile,
                "/bin/sh",
                &["-c".to_string(), "sleep 30 & echo $!; wait".to_string()],
                None,
            )
            .await
            .unwrap();
        assert!(timeout_receipt.timed_out, "expected timeout receipt");
        assert!(timeout_receipt.exit_code.is_none());
        assert!(
            timeout_receipt.duration_ms < 5_000,
            "timeout took too long: {}ms",
            timeout_receipt.duration_ms
        );
        assert!(timeout_receipt.scratch_cleaned);
        let child_pid_str = timeout_receipt.stdout.trim();
        if let Ok(grandchild_pid) = child_pid_str.parse::<u32>() {
            let mut killed = false;
            for _ in 0..10 {
                let alive = std::process::Command::new("/bin/kill")
                    .args(["-0", &grandchild_pid.to_string()])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map(|status| status.success())
                    .unwrap_or(false);
                if !alive {
                    killed = true;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            assert!(
                killed,
                "forked grandchild PID {grandchild_pid} survived timeout -PGID cleanup"
            );
        } else {
            panic!(
                "expected forked grandchild PID on stdout, got {:?}",
                timeout_receipt.stdout
            );
        }
    }
}
