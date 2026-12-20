// @story 11.1
// @implements AC-01, AC-04 (26+ Data-Driven BYOS CLI Adapters Catalog & Sandbox Spec Builder)
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::posix_sandbox::{PromptTransport, SandboxExecutionSpec};
use crate::BotFleetError;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

/// Validates `modelId` against `^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$` (or without `/` when
/// `allow_slash == false`, e.g. Gemini URL path interpolation), rejecting `..`, `?`, `#`,
/// whitespace, control chars, and leading `-`.
pub fn validate_model_id(raw: &str, allow_slash: bool) -> Result<String, BotFleetError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 128
        || trimmed.contains("..")
        || trimmed.contains('?')
        || trimmed.contains('#')
        || trimmed.starts_with('-')
    {
        return Err(BotFleetError::InvalidModelId(
            "Invalid modelId format".into(),
        ));
    }
    let bytes = trimmed.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() {
        return Err(BotFleetError::InvalidModelId(
            "modelId must start with an ASCII alphanumeric character".into(),
        ));
    }
    for &b in &bytes[1..] {
        let allowed = b.is_ascii_alphanumeric()
            || matches!(b, b'.' | b'_' | b':' | b'@' | b'-')
            || (allow_slash && b == b'/');
        if !allowed {
            return Err(BotFleetError::InvalidModelId(
                "modelId contains unsupported character".into(),
            ));
        }
    }
    Ok(trimmed.to_string())
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        (meta.permissions().mode() & 0o111) != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CliAdapterCategory {
    Cli,
    Ide,
    Local,
    Builtin,
}

impl CliAdapterCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Cli => "cli",
            Self::Ide => "ide",
            Self::Local => "local",
            Self::Builtin => "builtin",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct CliAdapterSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub command: &'static str,
    pub category: CliAdapterCategory,
    pub prompt_transport: PromptTransport,
    pub base_args: &'static [&'static str],
    pub model_flag: Option<&'static str>,
    pub sandbox_flags: &'static [&'static str],
    pub env_keys: &'static [&'static str],
    pub config_subpaths: &'static [&'static str],
    pub supports_mcp_config: bool,
    pub default_model: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliAdapterStatusDto {
    pub id: String,
    pub name: String,
    pub command: String,
    pub category: String,
    pub prompt_transport: String,
    pub installed: bool,
    pub authenticated: bool,
    pub sandbox_ready: bool,
    pub supports_mcp_config: bool,
    pub default_model: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_reason: Option<String>,
}

/// Declarative catalog of 26 BYOS CLI adapters (`claude`, `codex`, `agy`, `cursor`,
/// `opencode`, `omp`, `ollama`, `aider`, `cline`, `goose`, `continue`, `windsurf`, `roo`, `kilo`,
/// `copilot`, `qwen`, `deepseek-cli`, `mistral-vibe`, `amazon-q`, `augment`, `amp`,
/// `factory-droid`, `kiro`, `trae`, `zed-ai`, `pi`).
/// Legacy `gemini` CLI is purged (`Story 16.2`); `~/.gemini/*` auth detection is preserved on `agy`.
/// Every adapter strictly transmits prompts via `0o600` stdin FD or `$COWOK_PROMPT_FILE` (NEVER `argv`).
pub const CLI_ADAPTER_CATALOG: &[CliAdapterSpec] = &[
    CliAdapterSpec {
        id: "claude",
        name: "Claude Code",
        command: "claude",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--print", "--output-format", "json"],
        model_flag: Some("--model"),
        sandbox_flags: &["--permission-mode", "plan"],
        env_keys: &["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
        config_subpaths: &[".claude/.credentials.json", ".claude.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "codex",
        name: "OpenAI Codex CLI",
        command: "codex",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["exec", "--json", "--skip-git-repo-check", "-"],
        model_flag: Some("--model"),
        sandbox_flags: &["--sandbox", "read-only"],
        env_keys: &["OPENAI_API_KEY", "CODEX_API_KEY"],
        config_subpaths: &[".codex/auth.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "agy",
        name: "Google Antigravity CLI",
        command: "agy",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &[
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--disable-slash-commands",
        ],
        model_flag: Some("--model"),
        sandbox_flags: &[],
        env_keys: &["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTIGRAVITY_API_KEY"],
        config_subpaths: &[
            ".gemini/antigravity-cli/jetski_state.pbtxt",
            ".gemini/antigravity/antigravity_state.pbtxt",
            ".gemini/oauth_creds.json",
            ".gemini/google_accounts.json",
        ],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "cursor",
        name: "Cursor Agent CLI",
        command: "cursor",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["agent", "--print"],
        model_flag: Some("--model"),
        sandbox_flags: &["--non-interactive"],
        env_keys: &["CURSOR_API_KEY", "OPENAI_API_KEY"],
        config_subpaths: &[".cursor/cli-config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "opencode",
        name: "OpenCode CLI",
        command: "opencode",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["run"],
        model_flag: Some("--model"),
        sandbox_flags: &[],
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENCODE_API_KEY"],
        config_subpaths: &[
            ".local/share/opencode/auth.json",
            ".config/opencode/opencode.jsonc",
        ],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "omp",
        name: "Oh My Prompt CLI",
        command: "omp",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["exec"],
        model_flag: Some("--model"),
        sandbox_flags: &["--quiet"],
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"],
        config_subpaths: &[".omp/config.json", ".omp/auth.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "ollama",
        name: "Ollama Local LLM",
        command: "ollama",
        category: CliAdapterCategory::Local,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["run"],
        model_flag: None,
        sandbox_flags: &[],
        env_keys: &["OLLAMA_API_KEY", "OLLAMA_HOST"],
        config_subpaths: &[".ollama/id_ed25519"],
        supports_mcp_config: false,
        default_model: "",
    },
    CliAdapterSpec {
        id: "aider",
        name: "Aider CLI",
        command: "aider",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StagedFileFlag("--message-file"),
        base_args: &["--yes", "--no-git"],
        model_flag: Some("--model"),
        sandbox_flags: &["--no-auto-commits"],
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".aider.conf.yml"],
        supports_mcp_config: false,
        default_model: "",
    },
    CliAdapterSpec {
        id: "cline",
        name: "Cline CLI",
        command: "cline",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["task", "--stdin"],
        model_flag: Some("--model"),
        sandbox_flags: &["--read-only"],
        env_keys: &["CLINE_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".cline/config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "goose",
        name: "Block Goose CLI",
        command: "goose",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StagedFileFlag("--instructions"),
        base_args: &["run", "--no-session"],
        model_flag: Some("--model"),
        sandbox_flags: &[],
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DATABRICKS_HOST"],
        config_subpaths: &[".config/goose/config.yaml", ".config/goose/profiles.yaml"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "continue",
        name: "Continue Dev CLI",
        command: "cn",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--print"],
        model_flag: Some("--model"),
        sandbox_flags: &["--readonly"],
        env_keys: &["CONTINUE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"],
        config_subpaths: &[".continue/config.json", ".continue/config.yaml"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "windsurf",
        name: "Windsurf CLI",
        command: "windsurf",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StagedFileEnvVar("COWOK_PROMPT_FILE"),
        base_args: &["chat", "--headless"],
        model_flag: Some("--model"),
        sandbox_flags: &["--sandbox"],
        env_keys: &["WINDSURF_API_KEY", "CODEIUM_API_KEY"],
        config_subpaths: &[".codeium/windsurf/mcp_config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "roo",
        name: "Roo Code CLI",
        command: "roo",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["run", "--stdin"],
        model_flag: Some("--model"),
        sandbox_flags: &["--mode", "ask"],
        env_keys: &["ROO_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".roo/config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "kilo",
        name: "Kilo Code CLI",
        command: "kilo",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["run", "--stdin"],
        model_flag: Some("--model"),
        sandbox_flags: &["--auto"],
        env_keys: &["KILOCODE_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".kilocode/config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "copilot",
        name: "GitHub Copilot CLI",
        command: "copilot",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--silent"],
        model_flag: Some("--model"),
        sandbox_flags: &["--deny-tool", "shell"],
        env_keys: &["GITHUB_TOKEN", "GH_TOKEN"],
        config_subpaths: &[".config/github-copilot/hosts.json", ".config/gh/hosts.yml"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "qwen",
        name: "Qwen Code CLI",
        command: "qwen",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--output-format", "text"],
        model_flag: Some("--model"),
        sandbox_flags: &["--sandbox"],
        env_keys: &["QWEN_API_KEY", "DASHSCOPE_API_KEY", "OPENAI_API_KEY"],
        config_subpaths: &[".qwen/oauth_creds.json", ".qwen/settings.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "deepseek-cli",
        name: "DeepSeek CLI",
        command: "deepseek",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["chat", "--stdin"],
        model_flag: Some("--model"),
        sandbox_flags: &["--no-stream"],
        env_keys: &["DEEPSEEK_API_KEY"],
        config_subpaths: &[".deepseek/config.json"],
        supports_mcp_config: false,
        default_model: "",
    },
    CliAdapterSpec {
        id: "mistral-vibe",
        name: "Mistral Vibe CLI",
        command: "vibe",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--non-interactive"],
        model_flag: Some("--model"),
        sandbox_flags: &["--read-only"],
        env_keys: &["MISTRAL_API_KEY"],
        config_subpaths: &[".vibe/config.toml"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "amazon-q",
        name: "Amazon Q Developer CLI",
        command: "q",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["chat", "--no-interactive"],
        model_flag: Some("--model"),
        sandbox_flags: &["--trust-no-tools"],
        env_keys: &["AWS_ACCESS_KEY_ID", "AWS_PROFILE"],
        config_subpaths: &[".aws/amazonq/config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "augment",
        name: "Augment Code CLI",
        command: "auggie",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--print"],
        model_flag: Some("--model"),
        sandbox_flags: &["--read-only"],
        env_keys: &["AUGMENT_API_TOKEN"],
        config_subpaths: &[".augment/settings.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "amp",
        name: "Sourcegraph Amp CLI",
        command: "amp",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--execute"],
        model_flag: Some("--model"),
        sandbox_flags: &["--no-color"],
        env_keys: &["AMP_API_KEY", "SRC_ACCESS_TOKEN"],
        config_subpaths: &[".config/amp/secrets.json", ".local/share/amp/secrets.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "factory-droid",
        name: "Factory Droid CLI",
        command: "droid",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["exec", "--stdin"],
        model_flag: Some("--model"),
        sandbox_flags: &["--auto", "low"],
        env_keys: &["FACTORY_API_KEY"],
        config_subpaths: &[".factory/config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "kiro",
        name: "Kiro CLI",
        command: "kiro-cli",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["chat", "--no-interactive"],
        model_flag: Some("--model"),
        sandbox_flags: &["--read-only"],
        env_keys: &["AWS_ACCESS_KEY_ID", "KIRO_API_KEY"],
        config_subpaths: &[".kiro/settings.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "trae",
        name: "Trae IDE CLI",
        command: "trae",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StagedFileEnvVar("COWOK_PROMPT_FILE"),
        base_args: &["agent", "--headless"],
        model_flag: Some("--model"),
        sandbox_flags: &["--sandbox"],
        env_keys: &["TRAE_API_KEY"],
        config_subpaths: &[".trae/user_config.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "zed-ai",
        name: "Zed AI CLI",
        command: "zed",
        category: CliAdapterCategory::Ide,
        prompt_transport: PromptTransport::StagedFileEnvVar("COWOK_PROMPT_FILE"),
        base_args: &["--foreground"],
        model_flag: Some("--model"),
        sandbox_flags: &[],
        env_keys: &["ZED_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"],
        config_subpaths: &[".config/zed/settings.json"],
        supports_mcp_config: true,
        default_model: "",
    },
    CliAdapterSpec {
        id: "pi",
        name: "Pi Coding Agent",
        command: "pi",
        category: CliAdapterCategory::Cli,
        prompt_transport: PromptTransport::StdinFd,
        base_args: &["--print"],
        model_flag: Some("--model"),
        sandbox_flags: &["--no-tools"],
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "PI_API_KEY"],
        config_subpaths: &[".pi/agent/auth.json", ".pi/agent/settings.json"],
        supports_mcp_config: true,
        default_model: "",
    },
];

pub struct CliAdapterRegistry;

impl CliAdapterRegistry {
    pub fn catalog() -> &'static [CliAdapterSpec] {
        CLI_ADAPTER_CATALOG
    }

    pub fn get(adapter_id: &str) -> Option<&'static CliAdapterSpec> {
        let needle = adapter_id.trim().to_ascii_lowercase();
        CLI_ADAPTER_CATALOG
            .iter()
            .find(|a| a.id == needle || a.command == needle)
    }

    pub fn resolve_binary(command: &str) -> Option<PathBuf> {
        if let Ok(path_var) = std::env::var("PATH") {
            for dir in std::env::split_paths(&path_var) {
                if !dir.is_absolute() {
                    continue;
                }
                let candidate = dir.join(command);
                if is_executable_file(&candidate) {
                    return Some(candidate);
                }
            }
        }
        let mut standard_dirs = vec![
            PathBuf::from("/usr/local/bin"),
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/bin"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            let h = Path::new(&home);
            if h.is_absolute() {
                standard_dirs.push(h.join(".local/bin"));
                standard_dirs.push(h.join(".npm-global/bin"));
                standard_dirs.push(h.join(".cargo/bin"));
            }
        }
        for dir in standard_dirs {
            let candidate = dir.join(command);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
        None
    }

    fn check_passive_auth(spec: &CliAdapterSpec) -> (bool, Option<String>) {
        if spec.id == "ollama" {
            return (true, None);
        }
        for key in spec.env_keys {
            if let Ok(val) = std::env::var(key) {
                if !val.trim().is_empty() {
                    return (true, None);
                }
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            let home_path = Path::new(&home);
            for rel in spec.config_subpaths {
                let candidate = home_path.join(rel);
                if candidate.is_file() {
                    if let Ok(raw) = std::fs::read_to_string(&candidate) {
                        let trimmed = raw.trim();
                        if trimmed.is_empty() || trimmed == "{}" || trimmed == "[]" {
                            continue;
                        }
                        if spec.id == "claude" && *rel == ".claude.json" {
                            // ~/.claude.json always exists for telemetry/tips even when logged out;
                            // require oauthAccount in .claude.json or a non-empty .credentials.json.
                            if !trimmed.contains("\"oauthAccount\"") {
                                continue;
                            }
                        }
                        return (true, None);
                    }
                }
            }
        }
        let expected = spec.env_keys.first().copied().unwrap_or("API_KEY");
        (
            false,
            Some(format!(
                "Missing {expected} or local credential configuration"
            )),
        )
    }

    /// Probes all 27 registered adapters passively (no subprocess spawn, zero home mutation).
    pub fn probe_all() -> Vec<CliAdapterStatusDto> {
        CLI_ADAPTER_CATALOG
            .iter()
            .map(|spec| {
                let installed = Self::resolve_binary(spec.command).is_some();
                let (authenticated, auth_reason) = if installed {
                    Self::check_passive_auth(spec)
                } else {
                    (
                        false,
                        Some(format!("Command '{}' not found in PATH", spec.command)),
                    )
                };
                let status = if !installed {
                    "not_installed"
                } else if authenticated {
                    "ready"
                } else {
                    "auth_needed"
                };
                CliAdapterStatusDto {
                    id: spec.id.to_string(),
                    name: spec.name.to_string(),
                    command: spec.command.to_string(),
                    category: spec.category.as_str().to_string(),
                    prompt_transport: spec.prompt_transport.label().to_string(),
                    installed,
                    authenticated,
                    sandbox_ready: installed && authenticated,
                    supports_mcp_config: spec.supports_mcp_config,
                    default_model: spec.default_model.to_string(),
                    status: status.to_string(),
                    auth_reason,
                }
            })
            .collect()
    }

    /// Builds a hardened `SandboxExecutionSpec` for a registered adapter.
    /// Prompt bytes are NEVER placed into `args`.
    pub fn build_sandbox_spec(
        adapter_id: &str,
        prompt: String,
        model_override: Option<&str>,
        timeout_ms: u64,
        binary_override: Option<PathBuf>,
    ) -> Result<SandboxExecutionSpec, BotFleetError> {
        let spec = Self::get(adapter_id).ok_or_else(|| {
            BotFleetError::AdapterNotFound(format!("Unknown CLI adapter '{adapter_id}'"))
        })?;
        let binary = match binary_override {
            Some(path) => path,
            None => Self::resolve_binary(spec.command).ok_or_else(|| {
                BotFleetError::BinaryNotInstalled(format!(
                    "CLI adapter '{}' requires '{}' in PATH",
                    spec.id, spec.command
                ))
            })?,
        };

        let mut args: Vec<String> = spec.base_args.iter().map(|s| (*s).to_string()).collect();
        if let Some(raw_model) = model_override.map(str::trim).filter(|s| !s.is_empty()) {
            let chosen_model = validate_model_id(raw_model, true)?;
            if let Some(flag) = spec.model_flag {
                args.push(flag.to_string());
                args.push(chosen_model);
            } else if spec.id == "ollama" {
                args.push(chosen_model);
            }
        } else if spec.id == "ollama" {
            return Err(BotFleetError::InvalidModelId(
                "Ollama requires an explicit live-discovered model ID; hardcoded fallback is disabled"
                    .into(),
            ));
        }
        for flag in spec.sandbox_flags {
            args.push((*flag).to_string());
        }

        Ok(SandboxExecutionSpec {
            binary,
            args,
            prompt: Zeroizing::new(prompt),
            prompt_transport: spec.prompt_transport,
            working_dir: None,
            extra_env: Vec::new(),
            timeout_ms: timeout_ms.clamp(500, 300_000),
            max_output_bytes: if spec.id == "agy" {
                4 * 1024 * 1024
            } else {
                512 * 1024
            },
            redact_secrets: Vec::new(),
        })
    }
}

/// Argv-only BYOS CLI setup & official installer metadata (`agy`, `claude`, `codex`, `github-copilot`, `ollama`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByosOneClickSetupSpec {
    pub provider_id: &'static str,
    pub display_name: &'static str,
    pub command: &'static str,
    pub fallback_command: Option<&'static str>,
    pub unix_install_url: Option<&'static str>,
    pub windows_install_url: Option<&'static str>,
    pub npm_fallback_package: Option<&'static str>,
    pub manual_unix_cmd: &'static str,
    pub manual_windows_cmd: &'static str,
    pub official_docs_url: &'static str,
    pub probe_args: &'static [&'static str],
    pub login_args: &'static [&'static str],
    pub login_binary: Option<&'static str>,
    pub requires_terminal_tui: bool,
    pub default_isolation_mode: crate::ProfileIsolationMode,
}

pub const BYOS_ONE_CLICK_SPECS: &[ByosOneClickSetupSpec] = &[
    ByosOneClickSetupSpec {
        provider_id: "agy",
        display_name: "Google Antigravity (agy)",
        command: "agy",
        fallback_command: None,
        unix_install_url: Some("https://antigravity.google/cli/install.sh"),
        windows_install_url: Some("https://antigravity.google/cli/install.ps1"),
        npm_fallback_package: None,
        manual_unix_cmd: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        manual_windows_cmd: "irm https://antigravity.google/cli/install.ps1 | iex",
        official_docs_url: "https://antigravity.google",
        probe_args: &["models"],
        login_args: &["login"],
        login_binary: None,
        requires_terminal_tui: false,
        default_isolation_mode: crate::ProfileIsolationMode::IsolatedHome,
    },
    ByosOneClickSetupSpec {
        provider_id: "claude",
        display_name: "Claude Code (claude)",
        command: "claude",
        fallback_command: None,
        unix_install_url: Some("https://claude.ai/install.sh"),
        windows_install_url: Some("https://claude.ai/install.ps1"),
        npm_fallback_package: Some("@anthropic-ai/claude-code"),
        manual_unix_cmd: "curl -fsSL https://claude.ai/install.sh | bash && claude auth login",
        manual_windows_cmd: "irm https://claude.ai/install.ps1 | iex",
        official_docs_url: "https://docs.anthropic.com/en/docs/claude-code",
        probe_args: &["auth", "status"],
        login_args: &["auth", "login", "--claudeai"],
        login_binary: None,
        requires_terminal_tui: false,
        default_isolation_mode: crate::ProfileIsolationMode::IsolatedHome,
    },
    ByosOneClickSetupSpec {
        provider_id: "codex",
        display_name: "OpenAI Codex (codex)",
        command: "codex",
        fallback_command: None,
        unix_install_url: Some("https://chatgpt.com/codex/install.sh"),
        windows_install_url: None,
        npm_fallback_package: Some("@openai/codex"),
        manual_unix_cmd: "curl -fsSL https://chatgpt.com/codex/install.sh | sh && codex login",
        manual_windows_cmd: "npm i -g @openai/codex && codex login",
        official_docs_url: "https://github.com/openai/codex",
        probe_args: &["login", "status"],
        login_args: &["login"],
        login_binary: None,
        requires_terminal_tui: false,
        default_isolation_mode: crate::ProfileIsolationMode::IsolatedHome,
    },
    ByosOneClickSetupSpec {
        provider_id: "github-copilot",
        display_name: "GitHub Copilot",
        command: "copilot",
        fallback_command: Some("gh"),
        unix_install_url: None,
        windows_install_url: None,
        npm_fallback_package: None,
        manual_unix_cmd: "brew install gh && gh auth login --web",
        manual_windows_cmd: "winget install GitHub.cli && gh auth login --web",
        official_docs_url: "https://cli.github.com",
        probe_args: &["auth", "status"],
        login_args: &["auth", "login", "--web"],
        login_binary: Some("gh"),
        requires_terminal_tui: true,
        default_isolation_mode: crate::ProfileIsolationMode::NativeCliSwitch,
    },
    ByosOneClickSetupSpec {
        provider_id: "opencode",
        display_name: "OpenCode CLI (opencode)",
        command: "opencode",
        fallback_command: None,
        unix_install_url: Some("https://opencode.ai/install"),
        windows_install_url: None,
        npm_fallback_package: Some("opencode-ai"),
        manual_unix_cmd: "curl -fsSL https://opencode.ai/install | bash",
        manual_windows_cmd: "npm i -g opencode-ai",
        official_docs_url: "https://opencode.ai",
        probe_args: &["models"],
        login_args: &["auth", "login"],
        login_binary: None,
        requires_terminal_tui: true,
        default_isolation_mode: crate::ProfileIsolationMode::IsolatedHome,
    },
    ByosOneClickSetupSpec {
        provider_id: "ollama",
        display_name: "Ollama (Local)",
        command: "ollama",
        fallback_command: None,
        unix_install_url: Some("https://ollama.com/install.sh"),
        windows_install_url: None,
        npm_fallback_package: None,
        manual_unix_cmd: "curl -fsSL https://ollama.com/install.sh | sh",
        manual_windows_cmd: "winget install Ollama.Ollama",
        official_docs_url: "https://ollama.com/download",
        probe_args: &["--version"],
        login_args: &[],
        login_binary: None,
        requires_terminal_tui: false,
        default_isolation_mode: crate::ProfileIsolationMode::LocalDaemon,
    },
];

pub fn get_byos_one_click_spec(provider_id: &str) -> Option<&'static ByosOneClickSetupSpec> {
    let norm = crate::byos_profiles::canonical_byos_flagship_provider_id(provider_id);
    BYOS_ONE_CLICK_SPECS.iter().find(|s| s.provider_id == norm)
}

/// Authoritative token and cache usage metrics emitted directly by a BYOS CLI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStructuredUsage {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_creation_tokens: i64,
}

/// Structured output parsed from BYOS CLIs (`claude --output-format json`, `codex exec --json`).
/// When authoritative usage is absent, `usage` stays `None` and `telemetry_source` is `"unmeasured_cli"`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStructuredOutput {
    pub assistant_text: Option<String>,
    pub external_thread_id: Option<String>,
    pub error_message: Option<String>,
    pub usage: Option<CliStructuredUsage>,
    pub telemetry_source: String,
}

impl Default for CliStructuredOutput {
    fn default() -> Self {
        Self {
            assistant_text: None,
            external_thread_id: None,
            error_message: None,
            usage: None,
            telemetry_source: "unmeasured_cli".to_string(),
        }
    }
}

/// Validates an external CLI thread/session ID before storing or forwarding to `--resume`.
pub fn validate_external_thread_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 128 || trimmed.contains("..") {
        return None;
    }
    let bytes = trimmed.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() {
        return None;
    }
    if bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

fn non_neg_i64(val: Option<&serde_json::Value>) -> Option<i64> {
    val.and_then(|v| v.as_i64()).map(|n| n.max(0))
}

fn extract_usage_object(usage_val: &serde_json::Value) -> Option<CliStructuredUsage> {
    let obj = usage_val.as_object()?;
    let input_opt = non_neg_i64(obj.get("input_tokens"));
    let output_opt = non_neg_i64(obj.get("output_tokens"));
    if input_opt.is_none() && output_opt.is_none() {
        return None;
    }
    let cache_read = non_neg_i64(obj.get("cache_read_input_tokens"))
        .or_else(|| non_neg_i64(obj.get("cached_input_tokens")))
        .or_else(|| non_neg_i64(obj.get("cache_read_tokens")))
        .unwrap_or(0);
    let cache_create = non_neg_i64(obj.get("cache_creation_input_tokens"))
        .or_else(|| non_neg_i64(obj.get("cache_creation_tokens")))
        .unwrap_or(0);
    Some(CliStructuredUsage {
        input_tokens: input_opt.unwrap_or(0),
        output_tokens: output_opt.unwrap_or(0),
        cache_read_tokens: cache_read,
        cache_creation_tokens: cache_create,
    })
}

fn extract_claude_content_text(val: &serde_json::Value) -> Option<String> {
    if let Some(res) = val
        .get("result")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return Some(res.to_string());
    }
    let content = val
        .get("message")
        .and_then(|m| m.get("content"))
        .or_else(|| val.get("content"))
        .and_then(|c| c.as_array())?;
    let mut parts = Vec::new();
    for item in content {
        if let Some(text) = item
            .get("text")
            .and_then(|t| t.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            parts.push(text.to_string());
        }
    }
    (!parts.is_empty()).then(|| parts.join("\n"))
}

/// Parses `claude --print --output-format json` (or `stream-json` NDJSON) output.
/// Extracts authoritative token/cache usage (`provider_actual`) and `session_id` without ever guessing.
pub fn parse_claude_json_output(raw_stdout: &str) -> CliStructuredOutput {
    let mut out = CliStructuredOutput::default();
    let trimmed = raw_stdout.trim();
    if trimmed.is_empty() {
        return out;
    }

    let mut json_values: Vec<serde_json::Value> = Vec::new();
    if let Ok(single) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if let Some(arr) = single.as_array() {
            json_values.extend(arr.iter().cloned());
        } else {
            json_values.push(single);
        }
    } else {
        for line in trimmed.lines() {
            let l = line.trim();
            if l.starts_with('{') {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(l) {
                    json_values.push(v);
                }
            }
        }
    }

    if json_values.is_empty() {
        out.assistant_text = Some(raw_stdout.to_string());
        return out;
    }

    let mut saw_error = false;
    let mut text_fragments = Vec::new();
    for val in &json_values {
        if let Some(sid) = val
            .get("session_id")
            .or_else(|| val.get("sessionId"))
            .or_else(|| val.get("thread_id"))
            .and_then(|v| v.as_str())
            .and_then(validate_external_thread_id)
        {
            out.external_thread_id = Some(sid);
        }

        let is_err = val.get("is_error").and_then(|v| v.as_bool()) == Some(true)
            || val.get("type").and_then(|v| v.as_str()) == Some("error");
        if is_err {
            saw_error = true;
            let msg = val
                .get("error")
                .and_then(|v| {
                    v.as_str()
                        .or_else(|| v.get("message").and_then(|m| m.as_str()))
                })
                .or_else(|| val.get("message").and_then(|v| v.as_str()))
                .or_else(|| val.get("result").and_then(|v| v.as_str()))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            if msg.is_some() {
                out.error_message = msg;
            }
        } else if let Some(txt) = extract_claude_content_text(val) {
            if val.get("type").and_then(|v| v.as_str()) == Some("result") {
                out.assistant_text = Some(txt);
            } else {
                text_fragments.push(txt);
            }
        }

        let usage_val = val
            .get("usage")
            .or_else(|| val.get("message").and_then(|m| m.get("usage")));
        if let Some(u) = usage_val.and_then(extract_usage_object) {
            out.usage = Some(u);
            out.telemetry_source = "provider_actual".to_string();
        }
    }

    if saw_error || out.error_message.is_some() {
        out.usage = None;
        out.telemetry_source = "unmeasured_cli".to_string();
    }
    if out.assistant_text.is_none() && !text_fragments.is_empty() {
        out.assistant_text = Some(text_fragments.join("\n"));
    }
    out
}

/// Parses `codex exec --json` NDJSON event streams.
/// Extracts `thread.started` thread ID, `agent_message` text, and `turn.completed` token/cache usage.
pub fn parse_codex_json_output(raw_stdout: &str) -> CliStructuredOutput {
    let mut out = CliStructuredOutput::default();
    let trimmed = raw_stdout.trim();
    if trimmed.is_empty() {
        return out;
    }

    let mut json_count = 0usize;
    let mut messages: Vec<String> = Vec::new();
    let mut total_usage: Option<CliStructuredUsage> = None;

    for line in trimmed.lines() {
        let l = line.trim();
        if !l.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(l) else {
            continue;
        };
        json_count += 1;

        if let Some(tid) = val
            .get("thread_id")
            .or_else(|| val.get("session_id"))
            .or_else(|| val.get("conversation_id"))
            .and_then(|v| v.as_str())
            .and_then(validate_external_thread_id)
        {
            out.external_thread_id = Some(tid);
        }

        match val.get("type").and_then(|v| v.as_str()) {
            Some("item.completed") => {
                if let Some(item) = val.get("item") {
                    let item_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if item_type == "agent_message"
                        || item_type == "message"
                        || item_type.is_empty()
                    {
                        if let Some(txt) = item
                            .get("text")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.trim().is_empty())
                        {
                            messages.push(txt.to_string());
                        } else if let Some(content_arr) =
                            item.get("content").and_then(|c| c.as_array())
                        {
                            for part in content_arr {
                                if let Some(txt) = part
                                    .get("text")
                                    .and_then(|v| v.as_str())
                                    .filter(|s| !s.trim().is_empty())
                                {
                                    messages.push(txt.to_string());
                                }
                            }
                        }
                    }
                }
            }
            Some("turn.completed") => {
                if let Some(u) = val.get("usage").and_then(extract_usage_object) {
                    let acc = total_usage.get_or_insert(CliStructuredUsage {
                        input_tokens: 0,
                        output_tokens: 0,
                        cache_read_tokens: 0,
                        cache_creation_tokens: 0,
                    });
                    acc.input_tokens = acc.input_tokens.saturating_add(u.input_tokens);
                    acc.output_tokens = acc.output_tokens.saturating_add(u.output_tokens);
                    acc.cache_read_tokens =
                        acc.cache_read_tokens.saturating_add(u.cache_read_tokens);
                    acc.cache_creation_tokens = acc
                        .cache_creation_tokens
                        .saturating_add(u.cache_creation_tokens);
                }
            }
            Some("turn.failed") | Some("error") => {
                let err = val
                    .get("error")
                    .and_then(|e| {
                        e.get("message")
                            .and_then(|m| m.as_str())
                            .or_else(|| e.as_str())
                    })
                    .or_else(|| val.get("message").and_then(|m| m.as_str()))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                if err.is_some() {
                    out.error_message = err;
                }
            }
            _ => {}
        }
    }

    if json_count == 0 {
        out.assistant_text = Some(raw_stdout.to_string());
        return out;
    }
    if !messages.is_empty() {
        out.assistant_text = Some(messages.join("\n\n"));
    }
    if let Some(u) = total_usage {
        out.usage = Some(u);
        out.telemetry_source = "provider_actual".to_string();
    }
    out
}

/// Dispatches structured CLI JSON output parsing by adapter ID.
pub fn parse_cli_structured_output(adapter_id: &str, raw_stdout: &str) -> CliStructuredOutput {
    match adapter_id.trim().to_ascii_lowercase().as_str() {
        "claude" => parse_claude_json_output(raw_stdout),
        "codex" => parse_codex_json_output(raw_stdout),
        _ => CliStructuredOutput {
            assistant_text: (!raw_stdout.trim().is_empty()).then(|| raw_stdout.to_string()),
            ..Default::default()
        },
    }
}

/// Rewrites/appends CLI arguments on a `SandboxExecutionSpec` to resume a verified linear ancestor thread.
pub fn apply_resume_args_to_spec(
    spec: &mut SandboxExecutionSpec,
    adapter_id: &str,
    external_thread_id: &str,
) -> Result<(), BotFleetError> {
    let safe_tid = validate_external_thread_id(external_thread_id).ok_or_else(|| {
        BotFleetError::InvalidSessionSegment(
            "Invalid external_thread_id for BYOS CLI --resume".into(),
        )
    })?;
    let canon = adapter_id.trim().to_ascii_lowercase();
    if canon == "codex" {
        let mut model_pair: Option<String> = None;
        let mut config_pairs: Vec<String> = Vec::new();
        let mut idx = 0usize;
        while idx < spec.args.len() {
            let arg = &spec.args[idx];
            if (arg == "--model" || arg == "-m") && idx + 1 < spec.args.len() {
                model_pair = Some(spec.args[idx + 1].clone());
                idx += 2;
                continue;
            }
            if arg == "-c" && idx + 1 < spec.args.len() {
                config_pairs.push(spec.args[idx + 1].clone());
                idx += 2;
                continue;
            }
            idx += 1;
        }
        let mut rebuilt = vec![
            "exec".to_string(),
            "--sandbox".to_string(),
            "read-only".to_string(),
            "resume".to_string(),
            "--json".to_string(),
            "--skip-git-repo-check".to_string(),
        ];
        if let Some(m) = model_pair {
            rebuilt.push("--model".to_string());
            rebuilt.push(m);
        }
        for cfg in config_pairs {
            rebuilt.push("-c".to_string());
            rebuilt.push(cfg);
        }
        rebuilt.push(safe_tid);
        rebuilt.push("-".to_string());
        spec.args = rebuilt;
    } else {
        spec.args.push("--resume".to_string());
        spec.args.push(safe_tid);
    }
    Ok(())
}

/// Attaches an explicit deterministic `--session-id` when supported (e.g. `claude`) on fresh threads,
/// keeping the Transcript Plane isolated per session without touching Auth Plane state.
pub fn apply_session_id_arg_if_supported(
    spec: &mut SandboxExecutionSpec,
    adapter_id: &str,
    external_session_id: &str,
) -> Result<(), BotFleetError> {
    if !adapter_id.trim().eq_ignore_ascii_case("claude") {
        return Ok(());
    }
    let safe_tid = validate_external_thread_id(external_session_id).ok_or_else(|| {
        BotFleetError::InvalidSessionSegment(
            "Invalid external_session_id for Claude --session-id".into(),
        )
    })?;
    spec.args.push("--session-id".to_string());
    spec.args.push(safe_tid);
    Ok(())
}

fn sanitize_lock_segment(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    if cleaned.is_empty() {
        fallback.to_string()
    } else {
        cleaned
    }
}

/// Computes the deterministic Auth Plane lock key `(adapter_id, profile_key)` and filename.
/// Completely decoupled from `session_id` / Transcript Plane so multiple chat tabs or sessions
/// sharing an account coordinate only short auth checks and distinct profiles never block each other.
pub fn byos_auth_lock_key_and_filename(
    adapter_id: &str,
    profile_key: &str,
) -> Result<(String, String), BotFleetError> {
    let canon = crate::byos_profiles::canonical_byos_flagship_provider_id(adapter_id);
    let safe_adapter = sanitize_lock_segment(&canon, "adapter");
    let safe_profile = crate::byos_profiles::validate_profile_key(profile_key)?;
    let key = format!("{safe_adapter}::{safe_profile}");
    let filename = format!("{safe_adapter}__{safe_profile}.auth.lock");
    Ok((key, filename))
}

type AuthSlotGate = std::sync::Arc<(std::sync::Mutex<bool>, std::sync::Condvar)>;
type AuthSlotMap = std::sync::Mutex<std::collections::HashMap<String, AuthSlotGate>>;

fn in_proc_auth_slot_for_path(path_key: &str) -> AuthSlotGate {
    use std::collections::HashMap;
    use std::sync::{Arc, Condvar, Mutex, OnceLock};
    static LOCKS: OnceLock<AuthSlotMap> = OnceLock::new();
    let map = LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        guard
            .entry(path_key.to_string())
            .or_insert_with(|| Arc::new((Mutex::new(false), Condvar::new()))),
    )
}

/// `flock`-backed Auth Plane guard keyed strictly by `(adapter_id, profile_key)`.
/// Must ONLY be held during short auth/OAuth check/refresh windows, NEVER across long inference.
pub struct ByosAuthProfileLock {
    lock_key: String,
    lock_path: PathBuf,
    in_proc_slot: std::sync::Arc<(std::sync::Mutex<bool>, std::sync::Condvar)>,
    in_proc_locked: bool,
    #[cfg(unix)]
    file: std::fs::File,
}

impl ByosAuthProfileLock {
    fn open_lock_file(lock_root: &Path, filename: &str) -> Result<std::fs::File, BotFleetError> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
            if let Ok(meta) = std::fs::symlink_metadata(lock_root) {
                if meta.file_type().is_symlink() {
                    return Err(BotFleetError::SymlinkViolation(format!(
                        "Refusing symlinked auth lock dir '{}'",
                        lock_root.display()
                    )));
                }
            } else {
                std::fs::DirBuilder::new()
                    .recursive(true)
                    .mode(0o700)
                    .create(lock_root)
                    .map_err(|e| {
                        BotFleetError::Io(format!(
                            "Failed creating auth lock dir '{}': {e}",
                            lock_root.display()
                        ))
                    })?;
            }
            let _ = std::fs::set_permissions(lock_root, std::fs::Permissions::from_mode(0o700));
            let lock_path = lock_root.join(filename);
            if let Ok(meta) = std::fs::symlink_metadata(&lock_path) {
                if meta.file_type().is_symlink() {
                    return Err(BotFleetError::SymlinkViolation(format!(
                        "Refusing symlinked auth lock file '{}'",
                        lock_path.display()
                    )));
                }
            }
            std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&lock_path)
                .map_err(|e| {
                    if e.raw_os_error() == Some(libc::ELOOP) {
                        BotFleetError::SymlinkViolation(format!(
                            "O_NOFOLLOW rejected symlink auth lock '{}'",
                            lock_path.display()
                        ))
                    } else {
                        BotFleetError::Io(format!(
                            "Failed opening auth lock '{}': {e}",
                            lock_path.display()
                        ))
                    }
                })
        }
        #[cfg(not(unix))]
        {
            std::fs::create_dir_all(lock_root)
                .map_err(|e| BotFleetError::Io(format!("Failed creating auth lock dir: {e}")))?;
            std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .open(lock_root.join(filename))
                .map_err(|e| BotFleetError::Io(format!("Failed opening auth lock: {e}")))
        }
    }

    /// Acquires an exclusive `flock` for `(adapter_id, profile_key)` with a bounded timeout
    /// and optional cooperative `cancel_flag`, polling non-blockingly (`LOCK_EX | LOCK_NB`)
    /// so auth checks never hang indefinitely.
    pub fn acquire_with_timeout(
        lock_root: &Path,
        adapter_id: &str,
        profile_key: &str,
        timeout: std::time::Duration,
        cancel_flag: Option<&std::sync::atomic::AtomicBool>,
    ) -> Result<Self, BotFleetError> {
        let deadline = std::time::Instant::now() + timeout;
        loop {
            if cancel_flag.is_some_and(|f| f.load(std::sync::atomic::Ordering::Acquire)) {
                return Err(BotFleetError::Io(format!(
                    "Auth lock acquisition cancelled for {adapter_id}::{profile_key}"
                )));
            }
            if let Some(guard) = Self::try_acquire(lock_root, adapter_id, profile_key)? {
                return Ok(guard);
            }
            let now = std::time::Instant::now();
            if now >= deadline {
                return Err(BotFleetError::Io(format!(
                    "Timed out waiting for auth lock {adapter_id}::{profile_key} after {}ms",
                    timeout.as_millis()
                )));
            }
            let sleep_dur =
                std::time::Duration::from_millis(15).min(deadline.saturating_duration_since(now));
            std::thread::sleep(sleep_dur);
        }
    }

    /// Acquires an exclusive `flock` for `(adapter_id, profile_key)` with a bounded default 15s wait.
    pub fn acquire(
        lock_root: &Path,
        adapter_id: &str,
        profile_key: &str,
    ) -> Result<Self, BotFleetError> {
        Self::acquire_with_timeout(
            lock_root,
            adapter_id,
            profile_key,
            std::time::Duration::from_secs(15),
            None,
        )
    }

    /// Attempts to acquire an exclusive `flock` non-blockingly (`LOCK_EX | LOCK_NB`).
    /// Returns `Ok(None)` immediately when another thread/process holds the same `(adapter_id, profile_key)` lock.
    pub fn try_acquire(
        lock_root: &Path,
        adapter_id: &str,
        profile_key: &str,
    ) -> Result<Option<Self>, BotFleetError> {
        let (lock_key, filename) = byos_auth_lock_key_and_filename(adapter_id, profile_key)?;
        let lock_path = lock_root.join(&filename);
        let path_id = format!("{}::{}", lock_path.display(), lock_key);
        let in_proc_slot = in_proc_auth_slot_for_path(&path_id);
        {
            let (lock, _) = &*in_proc_slot;
            let mut held = lock.lock().unwrap_or_else(|e| e.into_inner());
            if *held {
                return Ok(None);
            }
            *held = true;
        }
        let release_in_proc = || {
            let (lock, cvar) = &*in_proc_slot;
            let mut held = lock.lock().unwrap_or_else(|e| e.into_inner());
            *held = false;
            cvar.notify_one();
        };
        let file = match Self::open_lock_file(lock_root, &filename) {
            Ok(f) => f,
            Err(e) => {
                release_in_proc();
                return Err(e);
            }
        };
        #[cfg(unix)]
        {
            use std::os::unix::io::AsRawFd;
            let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
            if rc != 0 {
                let err = std::io::Error::last_os_error();
                release_in_proc();
                if err.kind() == std::io::ErrorKind::WouldBlock
                    || err.raw_os_error() == Some(libc::EWOULDBLOCK)
                {
                    return Ok(None);
                }
                return Err(BotFleetError::Io(format!(
                    "Auth try_flock failed for {lock_key}: {err}"
                )));
            }
        }
        Ok(Some(Self {
            lock_key,
            lock_path,
            in_proc_slot,
            in_proc_locked: true,
            #[cfg(unix)]
            file,
        }))
    }

    pub fn lock_key(&self) -> &str {
        &self.lock_key
    }

    pub fn lock_path(&self) -> &Path {
        &self.lock_path
    }
}

impl Drop for ByosAuthProfileLock {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            use std::os::unix::io::AsRawFd;
            unsafe {
                libc::flock(self.file.as_raw_fd(), libc::LOCK_UN);
            }
        }
        if self.in_proc_locked {
            self.in_proc_locked = false;
            let (lock, cvar) = &*self.in_proc_slot;
            let mut held = lock.lock().unwrap_or_else(|e| e.into_inner());
            *held = false;
            cvar.notify_one();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn claude_and_codex_use_structured_json_flags_and_parse_authoritative_usage() {
        let claude_spec = CliAdapterRegistry::get("claude").expect("claude spec");
        assert!(claude_spec.base_args.contains(&"--output-format"));
        assert!(claude_spec.base_args.contains(&"json"));

        let codex_spec = CliAdapterRegistry::get("codex").expect("codex spec");
        assert!(codex_spec.base_args.contains(&"exec"));
        assert!(codex_spec.base_args.contains(&"--json"));

        let claude_json = r#"{
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "result": "Layout updated",
            "session_id": "550e8400-e29b-41d4-a716-446655440000",
            "usage": {
                "input_tokens": 1200,
                "output_tokens": 340,
                "cache_read_input_tokens": 800,
                "cache_creation_input_tokens": 150
            }
        }"#;
        let parsed_claude = parse_cli_structured_output("claude", claude_json);
        assert_eq!(
            parsed_claude.assistant_text.as_deref(),
            Some("Layout updated")
        );
        assert_eq!(
            parsed_claude.external_thread_id.as_deref(),
            Some("550e8400-e29b-41d4-a716-446655440000")
        );
        assert_eq!(parsed_claude.telemetry_source, "provider_actual");
        assert_eq!(
            parsed_claude.usage,
            Some(CliStructuredUsage {
                input_tokens: 1200,
                output_tokens: 340,
                cache_read_tokens: 800,
                cache_creation_tokens: 150,
            })
        );

        let codex_ndjson = concat!(
            r#"{"type":"thread.started","thread_id":"0194-codex-thread-99"}"#,
            "\n",
            r#"{"type":"item.completed","item":{"id":"m1","type":"agent_message","text":"Codex patch ready"}}"#,
            "\n",
            r#"{"type":"turn.completed","usage":{"input_tokens":950,"cached_input_tokens":420,"output_tokens":180}}"#,
            "\n"
        );
        let parsed_codex = parse_cli_structured_output("codex", codex_ndjson);
        assert_eq!(
            parsed_codex.assistant_text.as_deref(),
            Some("Codex patch ready")
        );
        assert_eq!(
            parsed_codex.external_thread_id.as_deref(),
            Some("0194-codex-thread-99")
        );
        assert_eq!(parsed_codex.telemetry_source, "provider_actual");
        assert_eq!(
            parsed_codex.usage,
            Some(CliStructuredUsage {
                input_tokens: 950,
                output_tokens: 180,
                cache_read_tokens: 420,
                cache_creation_tokens: 0,
            })
        );

        let unstructured = parse_cli_structured_output("claude", "Plain text output without usage");
        assert_eq!(
            unstructured.assistant_text.as_deref(),
            Some("Plain text output without usage")
        );
        assert_eq!(unstructured.usage, None);
        assert_eq!(unstructured.telemetry_source, "unmeasured_cli");
    }

    #[test]
    fn auth_flock_is_keyed_by_adapter_and_profile_independently_of_session_transcripts() {
        let dir = tempdir().expect("tempdir");
        let g1 = ByosAuthProfileLock::try_acquire(dir.path(), "claude", "work")
            .expect("try acquire")
            .expect("work lock acquired");
        assert_eq!(g1.lock_key(), "claude::work");

        // Same (adapter, profile) contends even across different sessions
        assert!(
            ByosAuthProfileLock::try_acquire(dir.path(), "claude", "work")
                .expect("contended try")
                .is_none()
        );

        // Different profile_key does NOT block
        let g2 = ByosAuthProfileLock::try_acquire(dir.path(), "claude", "personal")
            .expect("try acquire personal")
            .expect("different profile must not block");
        assert_eq!(g2.lock_key(), "claude::personal");

        // Different adapter does NOT block
        let g3 = ByosAuthProfileLock::try_acquire(dir.path(), "codex", "work")
            .expect("try acquire codex")
            .expect("different adapter must not block");
        assert_eq!(g3.lock_key(), "codex::work");

        drop(g1);
        let reacquired = ByosAuthProfileLock::try_acquire(dir.path(), "claude", "work")
            .expect("reacquire")
            .expect("lock released on drop");
        assert_eq!(reacquired.lock_key(), "claude::work");
    }

    #[test]
    fn parse_claude_error_never_counts_as_provider_actual_and_auth_lock_timeout_cancels() {
        let err_json = r#"{
            "type": "result",
            "is_error": true,
            "result": "Overloaded",
            "session_id": "550e8400-e29b-41d4-a716-446655440001",
            "usage": {
                "input_tokens": 500,
                "output_tokens": 12
            }
        }"#;
        let parsed = parse_claude_json_output(err_json);
        assert_eq!(parsed.error_message.as_deref(), Some("Overloaded"));
        assert_eq!(parsed.usage, None);
        assert_eq!(parsed.telemetry_source, "unmeasured_cli");

        let dir = tempdir().expect("tempdir");
        let _held = ByosAuthProfileLock::try_acquire(dir.path(), "codex", "work")
            .expect("acquire")
            .expect("held");
        let err = ByosAuthProfileLock::acquire_with_timeout(
            dir.path(),
            "codex",
            "work",
            std::time::Duration::from_millis(40),
            None,
        )
        .err()
        .expect("contended lock must time out");
        assert!(err.to_string().contains("Timed out"));

        let cancel = std::sync::atomic::AtomicBool::new(true);
        let cerr = ByosAuthProfileLock::acquire_with_timeout(
            dir.path(),
            "codex",
            "work",
            std::time::Duration::from_secs(5),
            Some(&cancel),
        )
        .err()
        .expect("cancelled lock must return immediately");
        assert!(cerr.to_string().contains("cancelled"));
    }
}
