// @story cowok-mcp-jit-v35
//! MCP `2025-11-25` JIT catalog, annotations, output schemas, prompt definitions,
//! resource templates, and `McpWorkspaceBackend` inversion trait.

use serde_json::{json, Value};

use crate::protocol::{PermissionTier, SelfHealingToolError, ToolPolicyRecord};
use crate::solvers::MAX_NODES;

pub const SUPPORTED_PROTOCOL_VERSIONS: &[&str] =
    &["2026-07-28", "2025-11-25", "2025-06-18", "2024-11-05"];

pub const COWOK_MCP_INSTRUCTIONS: &str =
    include_str!("../../../packages/design-craft/mcp/instructions.md");

const PROMPT_DISCOVER_MD: &str =
    include_str!("../../../packages/design-craft/mcp/prompts/discover-product-and-taste.md");
const PROMPT_AUDIT_UX_MD: &str =
    include_str!("../../../packages/design-craft/mcp/prompts/audit-and-lock-ux.md");

/// Dynamically discovers the count of markdown lessons in `packages/design-craft/lessons`.
pub fn discover_design_lesson_count() -> Option<usize> {
    let mut candidates = Vec::new();
    if let Ok(env_root) = std::env::var("COWOK_REPO_ROOT") {
        candidates.push(std::path::PathBuf::from(env_root));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }
    if let Some(root) = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(std::path::Path::parent)
    {
        candidates.push(root.to_path_buf());
    }
    for base in candidates {
        let dir = base.join("packages/design-craft/lessons");
        if let Ok(entries) = std::fs::read_dir(&dir) {
            let count = entries
                .flatten()
                .filter(|e| {
                    e.path()
                        .extension()
                        .and_then(|ext| ext.to_str())
                        .is_some_and(|ext| ext == "md")
                })
                .count();
            if count > 0 {
                return Some(count);
            }
        }
    }
    None
}

/// Normalizes legacy/alias MCP tool names to their canonical policy tool name.
pub fn canonical_mcp_tool_name(tool_name: &str) -> &str {
    let trimmed = tool_name.trim();
    match trimmed {
        "cowok_write_spec" | "cowok_spec_store" => "cowok_export_and_specs",
        _ => trimmed,
    }
}

/// Maps an MCP tool name to the gated capability ID enforced by `plugin_host::CapabilityEnforcer`.
pub fn required_capability_for_mcp_tool(tool_name: &str) -> Option<String> {
    let trimmed = canonical_mcp_tool_name(tool_name);
    let lower = trimmed.to_ascii_lowercase();
    if lower == "rea"
        || lower == "rea-upstream"
        || lower.starts_with("rea_")
        || lower.starts_with("rea-")
        || lower.contains("rea_")
        || lower.contains("reverse_engineer")
    {
        Some("rea-upstream".to_string())
    } else if lower.contains("hyperframes") || lower == "hyperframes-peer" {
        Some("hyperframes-peer".to_string())
    } else if lower == "cowok_external_mcp_call" || lower == "external-mcp" {
        Some("external-mcp".to_string())
    } else if lower.contains("ephemeral_tool") {
        Some("ephemeral-tool-jail".to_string())
    } else if lower.starts_with("cowok_") {
        Some(trimmed.to_string())
    } else if lower.starts_with("de-")
        || lower.starts_with("qc-")
        || matches!(
            lower.as_str(),
            "get_app_state" | "read_hidden_spec" | "list_skills" | "audit_html_qc"
        )
    {
        // Story 18.1: Close 4-Gate bypass so design-craft CLI & internal ReAct tools
        // ALWAYS resolve to a non-empty capability evaluated by CapabilityEnforcer.
        Some(trimmed.to_string())
    } else {
        None
    }
}

/// Trait inverting SQLite/Daemon persistence into pure `mcp-gateway` without introducing
/// database dependencies into `crates/mcp-gateway/Cargo.toml`.
pub trait McpWorkspaceBackend: Send + Sync {
    fn handles_tool(&self, tool_name: &str) -> bool;

    /// Optional 4-Gate `CapabilityEnforcer` hook evaluated prior to tool execution.
    #[allow(clippy::result_large_err)] // -- reason: Public McpWorkspaceBackend trait returns SelfHealingToolError by value for cross-crate match ergonomics -- ticket: EPIC-20
    fn authorize_capability(
        &self,
        _tool_name: &str,
        _args: &Value,
    ) -> Result<(), SelfHealingToolError> {
        Ok(())
    }

    #[allow(clippy::result_large_err)] // -- reason: Public McpWorkspaceBackend trait returns SelfHealingToolError by value for cross-crate match ergonomics -- ticket: EPIC-20
    fn call_tool(
        &self,
        tool_name: &str,
        args: &Value,
        idempotency_key: Option<&str>,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError>;

    fn list_extra_resources(&self) -> Vec<Value> {
        Vec::new()
    }

    fn read_extra_resource(&self, _uri: &str) -> Option<(String, String)> {
        None
    }
}

pub const MCP_APP_MIME_TYPE: &str = "text/html;profile=mcp-app";
pub const MCP_UI_EXTENSION_ID: &str = "io.modelcontextprotocol/ui";
pub const COWOK_BRIEF_UI_URI: &str = "ui://cowok-design/brief-and-preview.html";

pub fn tool_ui_resource_uri(tool_name: &str) -> Option<&'static str> {
    match canonical_mcp_tool_name(tool_name) {
        "get_app_state"
        | "cowok_visual_verify"
        | "cowok_export_and_specs"
        | "banner_solver"
        | "grounded_diagram_elk"
        | "grounded_diagram_solver" => Some(COWOK_BRIEF_UI_URI),
        _ => None,
    }
}

pub fn negotiate_protocol_version(params: Option<&Value>) -> &'static str {
    let requested = params
        .and_then(|p| {
            p.get("protocolVersion").or_else(|| {
                p.get("_meta")
                    .and_then(|m| m.get("io.modelcontextprotocol/protocolVersion"))
            })
        })
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    for &ver in SUPPORTED_PROTOCOL_VERSIONS {
        if requested == ver {
            return ver;
        }
    }
    "2026-07-28"
}

pub fn format_tool_result_envelope(payload: &Value) -> Value {
    let text = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "structuredContent": payload,
    })
}

pub fn is_human_only_alias(lower: &str) -> bool {
    matches!(
        lower,
        "ephemeral_tool_forge"
            | "learn_card_promote"
            | "staging_plugin_promote"
            | "workspace_destructive_reset"
            | "approve_design_v1"
            | "approve_learn_card"
            | "install_plugin"
            | "sync_workspace_files"
    ) || lower.contains("ephemeral_tool")
        || lower.contains("learn_promote")
        || lower.contains("learn_card")
        || lower.contains("staging_promote")
        || lower.contains("human_only")
}

pub fn cohesive_tool_policies(now: i64) -> Vec<ToolPolicyRecord> {
    let lessons_label = match discover_design_lesson_count() {
        Some(n) => format!("{n} design lessons"),
        None => "pre-seeded design lessons".to_string(),
    };
    vec![
        ToolPolicyRecord {
            tool_name: "cowok_discover".to_string(),
            permission_tier: PermissionTier::ReadOnly,
            enabled: true,
            mcp_callable: true,
            description: format!("JIT discovery search across Cowok-Design tools, {lessons_label}, MIT motion recipes, prompts, and resources."),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_project_context".to_string(),
            permission_tier: PermissionTier::ReadOnly,
            enabled: true,
            mcp_callable: true,
            description: "Read active/named project overview, active cognitive stage, DAG screen summary, specs, and locked UX patterns.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_userflow_graph".to_string(),
            permission_tier: PermissionTier::RevisePropose,
            enabled: true,
            mcp_callable: true,
            description: "Inspect or upsert multi-page E2E Userflow DAG nodes (screens + popup/modal overlays), edges, and validate terminal leaf closure.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_screen_studio".to_string(),
            permission_tier: PermissionTier::RevisePropose,
            enabled: true,
            mcp_callable: true,
            description: "Inspect or update per-screen wireframe/branded HTML, multi-page nav targets (`data-cowok-nav`), and declarative motion attributes.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_brand_and_patterns".to_string(),
            permission_tier: PermissionTier::RevisePropose,
            enabled: true,
            mcp_callable: true,
            description: "Run conversational taste discovery / 2-variant Design Tournament, lock Stage 3 UX & navigation patterns, or update Brand tokens.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_qc_audit".to_string(),
            permission_tier: PermissionTier::Inspect,
            enabled: true,
            mcp_callable: true,
            description: "Execute sandbox safety scan (zero <script>/on*), layout/SVG/chart QC audit, and FE contract validation.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_export_and_specs".to_string(),
            permission_tier: PermissionTier::RevisePropose,
            enabled: true,
            mcp_callable: true,
            description: "Read, synthesize, or persist Living Specs 01..09 (PROJECT_CONTEXT, BLUEPRINT, SURFACE_SPECS, DATA_CONTRACT, CRAFT_AND_INTERACTION, QA_AND_BINDING), USERFLOW_E2E matrix, and FE Data Contract.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_submit_feedback".to_string(),
            permission_tier: PermissionTier::RevisePropose,
            enabled: true,
            mcp_callable: true,
            description: "Submit structured design refinement notes, review feedback, or telemetry issue notes cleanly into the active workspace.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_create_project".to_string(),
            permission_tier: PermissionTier::RevisePropose,
            enabled: true,
            mcp_callable: true,
            description: "Create a new isolated Cowok-Design project workspace with UUID, slug, name, and product brief.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_decision_route".to_string(),
            permission_tier: PermissionTier::Inspect,
            enabled: true,
            mcp_callable: true,
            description: "Route a discrete design or capability decision via the configured Decision Engine (Google gemini-decision-1, TypeSafe JEV, or local FTS5/BM25) with 0% float leakage.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_export_html_bundle".to_string(),
            permission_tier: PermissionTier::Inspect,
            enabled: true,
            mcp_callable: true,
            description: "Export a self-contained CSP-hashed offline HTML5 bundle (scrollable LIVE_WEB by default, or 16:9 Stageshow deck when enablePresenter=true).".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_web_research".to_string(),
            permission_tier: PermissionTier::ReadOnly,
            enabled: true,
            mcp_callable: true,
            description: "Fetch public HTTPS pages or inspect GitHub repository metadata/README safely with DNS-pinned SSRF guards, license/ToS checks, and IDPI untrusted_data framing.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_ask_user".to_string(),
            permission_tier: PermissionTier::ReadOnly,
            enabled: true,
            mcp_callable: false,
            description: "Pause mid-turn to ask the user a structured clarification or one-time JIT permission approval card.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_workspace_files".to_string(),
            permission_tier: PermissionTier::ReadOnly,
            enabled: true,
            mcp_callable: true,
            description: "Safely list, read (bounded lines/bytes), or grep text files inside the active project workspace using O_NOFOLLOW jails, secret/binary denylists, and IDPI untrusted_data framing.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_visual_verify".to_string(),
            permission_tier: PermissionTier::Inspect,
            enabled: true,
            mcp_callable: true,
            description: "Render saved HTML artifacts in a loopback-only offline sandbox via local headless Chromium (Desktop 1440x900 & Mobile 390x844) to inspect horizontal overflow and console errors; degrades honestly to VISUAL_RUNTIME_UNAVAILABLE when Chromium is absent.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_external_mcp_call".to_string(),
            permission_tier: PermissionTier::Inspect,
            enabled: true,
            mcp_callable: true,
            description: "Discover or invoke tools on a user-registered, enabled external MCP server through 4-Gate CapabilityEnforcer, DNS-pinned SSRF guards, and IDPI untrusted_data framing.".to_string(),
            updated_at: now,
        },
        ToolPolicyRecord {
            tool_name: "cowok_rea_sandbox_exec".to_string(),
            permission_tier: PermissionTier::Inspect,
            enabled: true,
            mcp_callable: true,
            description: "Execute approved /rea Tier R2/R3 commands inside the fail-closed OS/container SandboxRuntimeRunner (Seatbelt/bwrap/OCI) with RLIMIT bounds and unified ReaExecutionReceipt.".to_string(),
            updated_at: now,
        },
    ]
}

pub fn tool_defer_loading(tool_name: &str) -> bool {
    !matches!(
        tool_name,
        "cowok_discover"
            | "cowok_project_context"
            | "cowok_userflow_graph"
            | "cowok_screen_studio"
            | "cowok_brand_and_patterns"
    )
}

pub fn tool_annotations(tool_name: &str, tier: PermissionTier) -> Value {
    let read_only = matches!(tier, PermissionTier::ReadOnly | PermissionTier::Inspect);
    let destructive = tool_name == "workspace_destructive_reset";
    let idempotent =
        read_only || tool_name == "apply_batch" || tool_name == "cowok_brand_and_patterns";
    json!({
        "readOnlyHint": read_only,
        "destructiveHint": destructive,
        "idempotentHint": idempotent,
        "openWorldHint": false,
    })
}

pub fn tool_input_schema_full(tool_name: &str) -> Value {
    match tool_name {
        "get_app_state" => json!({
            "type": "object",
            "properties": { "project": { "type": "string", "description": "Optional project ID or slug (defaults to active project)" } },
            "additionalProperties": false
        }),
        "apply_batch" => json!({
            "type": "object",
            "required": ["operations"],
            "properties": {
                "project": { "type": "string" },
                "dryRun": { "type": "boolean" },
                "idempotencyKey": { "type": "string" },
                "operations": { "type": "array" }
            }
        }),
        "query_predicate" => json!({
            "type": "object",
            "required": ["predicate"],
            "properties": {
                "project": { "type": "string" },
                "predicate": { "type": "string" }
            }
        }),
        "banner_solver" => json!({
            "type": "object",
            "required": ["preset"],
            "properties": {
                "preset": { "type": "string", "description": "G1..G15" },
                "width": { "type": "number" },
                "height": { "type": "number" }
            }
        }),
        "grounded_diagram_elk" => json!({
            "type": "object",
            "required": ["nodes"],
            "properties": {
                "direction": { "type": "string", "enum": ["RIGHT", "DOWN"] },
                "nodes": { "type": "array", "maxItems": MAX_NODES },
                "edges": { "type": "array" }
            }
        }),
        "resolve_run_bundle" => json!({
            "type": "object",
            "required": ["taskKind"],
            "properties": { "taskKind": { "type": "string" } }
        }),
        "cowok_discover" => json!({
            "type": "object",
            "properties": {
                "query": { "type": "string", "description": "Keyword search across tools, lessons, recipes, and resources" },
                "category": { "type": "string", "enum": ["all", "tools", "lessons", "recipes", "prompts", "resources"] },
                "slug": { "type": "string", "description": "Optional lesson or prompt slug to read in full" }
            }
        }),
        "cowok_project_context" => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string", "description": "Optional UUID or slug; resolves active project when omitted" },
                "includeSpecs": { "type": "boolean" }
            }
        }),
        "cowok_userflow_graph" => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string" },
                "action": { "type": "string", "enum": ["get", "validate_closure", "upsert"] },
                "nodes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "screenKey": { "type": "string", "description": "Stable screen identifier (alias: id or nodeId)" },
                            "id": { "type": "string", "description": "Optional screen key or UUID" },
                            "title": { "type": "string" },
                            "nodeType": { "type": "string", "enum": ["screen", "modal", "condition", "action"] },
                            "kind": { "type": "string", "enum": ["page", "modal", "drawer", "terminal"] },
                            "routePath": { "type": "string" },
                            "posX": { "type": "number" },
                            "posY": { "type": "number" }
                        }
                    }
                },
                "edges": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "source": { "type": "string", "description": "Source node screenKey/id/UUID (alias: sourceNodeId, from)" },
                            "target": { "type": "string", "description": "Target node screenKey/id/UUID (alias: targetNodeId, to)" },
                            "triggerEvent": { "type": "string" },
                            "label": { "type": "string" },
                            "flowType": { "type": "string", "enum": ["main", "if_else", "if_not", "loopback"] },
                            "guardCondition": { "type": "string" }
                        },
                        "required": ["source", "target"]
                    }
                },
                "idempotencyKey": { "type": "string" }
            }
        }),
        "cowok_screen_studio" => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string" },
                "action": { "type": "string", "enum": ["list", "get", "upsert_screen"] },
                "nodeId": { "type": "string" },
                "title": { "type": "string" },
                "html": { "type": "string" },
                "kind": { "type": "string", "enum": ["page", "modal", "drawer", "terminal"] },
                "idempotencyKey": { "type": "string" }
            }
        }),
        "cowok_brand_and_patterns" => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string" },
                "action": { "type": "string", "enum": ["get", "launch_tournament", "lock_ux_patterns", "set_brand"] },
                "prompt": { "type": "string" },
                "selectedNavigation": { "type": "string" },
                "patterns": { "type": "array" },
                "idempotencyKey": { "type": "string" }
            }
        }),
        "cowok_qc_audit" => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string" },
                "html": { "type": "string" },
                "nodeId": { "type": "string" }
            }
        }),
        "cowok_export_and_specs" => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string" },
                "action": { "type": "string", "enum": ["read", "upsert_spec", "batch_upsert_specs"] },
                "specKey": { "type": "string" },
                "contentMarkdown": { "type": "string" },
                "specs": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["specKey", "contentMarkdown"],
                        "properties": {
                            "specKey": { "type": "string" },
                            "contentMarkdown": { "type": "string" }
                        }
                    }
                },
                "format": { "type": "string", "enum": ["summary", "specs_and_contract", "handoff_manifest"] }
            }
        }),
        "cowok_submit_feedback" => json!({
            "type": "object",
            "required": ["message"],
            "properties": {
                "project": { "type": "string" },
                "category": { "type": "string", "enum": ["design_critique", "taste_preference", "ux_pattern", "bug_note"] },
                "message": { "type": "string" },
                "screenId": { "type": "string" },
                "idempotencyKey": { "type": "string" }
            }
        }),
        "cowok_create_project" => json!({
            "type": "object",
            "required": ["name"],
            "properties": {
                "name": { "type": "string", "description": "Human-readable project name" },
                "slug": { "type": "string", "description": "Optional URL-safe slug (auto-generated when omitted)" },
                "productBrief": { "type": "string", "description": "Optional initial product brief" },
                "idempotencyKey": { "type": "string" }
            }
        }),
        "cowok_decision_route" => json!({
            "type": "object",
            "required": ["stage", "prompt", "candidates"],
            "properties": {
                "project": { "type": "string" },
                "stage": { "type": "string", "enum": ["DECISION_1", "DECISION_2", "RUBRIC_SHIELD"] },
                "prompt": { "type": "string" },
                "context": { "type": "string" },
                "preferExternalTier": { "type": "boolean" },
                "candidates": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["id", "label", "text"],
                        "properties": {
                            "id": { "type": "string" },
                            "label": { "type": "string" },
                            "text": { "type": "string" },
                            "deScoreBps": { "type": "integer" }
                        }
                    }
                }
            }
        }),
        "cowok_export_html_bundle" => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string" },
                "nodeId": { "type": "string", "description": "Optional saved screenId when html is omitted" },
                "title": { "type": "string" },
                "html": { "type": "string" },
                "enablePresenter": { "type": "boolean", "description": "false (default) exports scrollable LIVE_WEB; true wraps 16:9 Stageshow deck" },
                "enableMotionRuntime": { "type": "boolean" }
            }
        }),
        "cowok_web_research" => json!({
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": { "type": "string", "enum": ["fetch_url", "github_repo", "web_search"] },
                "url": { "type": "string", "description": "Public https:// URL for fetch_url" },
                "repo": { "type": "string", "description": "owner/repo or https://github.com/owner/repo for github_repo" },
                "query": { "type": "string", "description": "Search query for opt-in web_search" },
                "maxBytes": { "type": "integer", "description": "Optional truncation ceiling (capped at 262144 bytes)" }
            }
        }),
        "cowok_ask_user" => json!({
            "type": "object",
            "required": ["title", "prompt"],
            "properties": {
                "kind": { "type": "string", "enum": ["permission", "clarification"] },
                "title": { "type": "string" },
                "prompt": { "type": "string" },
                "toolName": { "type": "string" },
                "targetPreview": { "type": "string" },
                "options": { "type": "array", "items": { "type": "string" } }
            }
        }),
        "cowok_workspace_files" => json!({
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": { "type": "string", "enum": ["list", "read", "grep"] },
                "path": { "type": "string", "description": "Relative path inside the project root" },
                "query": { "type": "string", "description": "Substring or pattern for grep" },
                "startLine": { "type": "integer", "minimum": 1 },
                "maxLines": { "type": "integer", "minimum": 1, "maximum": 400 },
                "maxMatches": { "type": "integer", "minimum": 1, "maximum": 50 }
            }
        }),
        "cowok_visual_verify" => json!({
            "type": "object",
            "properties": {
                "html": { "type": "string", "description": "Inline HTML artifact to verify inside loopback sandbox" },
                "artifactPath": { "type": "string", "description": "Optional relative path to saved HTML artifact" },
                "projectId": { "type": "string" },
                "timeoutMs": { "type": "integer", "minimum": 1000, "maximum": 30000 }
            }
        }),
        "cowok_external_mcp_call" => json!({
            "type": "object",
            "required": ["serverSlug", "action"],
            "properties": {
                "serverSlug": { "type": "string", "description": "Registered mcp_servers slug for caller tenant" },
                "action": { "type": "string", "enum": ["list_tools", "call_tool"] },
                "toolName": { "type": "string" },
                "arguments": { "type": "object" },
                "isMutating": { "type": "boolean" }
            }
        }),
        "cowok_rea_sandbox_exec" => json!({
            "type": "object",
            "required": ["tier", "command"],
            "properties": {
                "tier": { "type": "string", "enum": ["r1_read_only_static", "r2_stateful_sandboxed", "r3_active_instrumentation"] },
                "command": { "type": "string" },
                "args": { "type": "array", "items": { "type": "string" } },
                "workspaceRoPath": { "type": "string" },
                "timeoutMs": { "type": "integer", "minimum": 500, "maximum": 60000 }
            }
        }),
        _ => json!({ "type": "object" }),
    }
}

pub fn tool_output_schema(tool_name: &str) -> Value {
    match tool_name {
        "cowok_discover" => json!({
            "type": "object",
            "properties": {
                "category": { "type": "string" },
                "matches": { "type": "array" },
                "totalMatches": { "type": "integer" }
            }
        }),
        "cowok_project_context" | "get_app_state" => json!({
            "type": "object",
            "properties": {
                "projectId": { "type": "string" },
                "resolvedProject": { "type": "object" },
                "nodeCount": { "type": "integer" }
            }
        }),
        _ => json!({
            "type": "object",
            "additionalProperties": true
        }),
    }
}

pub fn resource_templates_list() -> Vec<Value> {
    vec![
        json!({
            "uriTemplate": "cowok://projects/{project}/screens/{screenId}",
            "name": "Project Screen Artifact",
            "description": "Wireframe or branded HTML5 + metadata for a specific DAG screen or popup node.",
            "mimeType": "text/html"
        }),
        json!({
            "uriTemplate": "cowok://projects/{project}/specs/{specKey}",
            "name": "Synthesized Cognitive Spec",
            "description": "Synthesized canonical markdown spec (01..09, USERFLOW_E2E, UX_PATTERNS).",
            "mimeType": "text/markdown"
        }),
        json!({
            "uriTemplate": "cowok://design-craft/lessons/{slug}",
            "name": "Design Craft Lesson",
            "description": match discover_design_lesson_count() {
                Some(n) => format!("Pre-seeded minimum-floor craft lesson markdown ({n} lessons discovered dynamically)."),
                None => "Pre-seeded minimum-floor craft lesson markdown (discovered dynamically).".to_string(),
            },
            "mimeType": "text/markdown"
        }),
        json!({
            "uriTemplate": "cowok://skills/{slug}",
            "name": "Mounted Skill Definition",
            "description": "Read a mounted SKILL.md guide by slug.",
            "mimeType": "text/markdown"
        }),
    ]
}

pub fn prompts_list() -> Vec<Value> {
    vec![
        json!({
            "name": "discover-product-and-taste",
            "description": "Conversational product discovery, multi-page E2E userflow DAG mapping, and Design Tournament taste launch.",
            "arguments": [
                { "name": "productGoal", "description": "Product or landing page objective", "required": true },
                { "name": "targetAudience", "description": "Intended audience or commercial context", "required": false }
            ]
        }),
        json!({
            "name": "audit-and-lock-ux",
            "description": "Verify UX Pattern Lock readiness, closure of terminal leaf screens, sandbox safety, and Final Step specs + FE Data Contract.",
            "arguments": [
                { "name": "project", "description": "Optional project UUID or slug", "required": false }
            ]
        }),
    ]
}

pub fn get_prompt_payload(
    name: &str,
    args: Option<&Value>,
) -> Result<Value, Box<SelfHealingToolError>> {
    let args_obj = args.and_then(Value::as_object);
    match name {
        "discover-product-and-taste" => {
            let goal = args_obj
                .and_then(|o| o.get("productGoal"))
                .and_then(Value::as_str)
                .unwrap_or("the user's web app or landing page");
            let audience_raw = args_obj
                .and_then(|o| o.get("targetAudience"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| format!(" for {s}"))
                .unwrap_or_default();
            let rendered = PROMPT_DISCOVER_MD
                .replace("{{productGoal}}", goal)
                .replace("{{targetAudience}}", &audience_raw);
            Ok(json!({
                "description": "Conversational discovery & E2E flow prompt",
                "messages": [{
                    "role": "user",
                    "content": { "type": "text", "text": rendered }
                }]
            }))
        }
        "audit-and-lock-ux" => {
            let proj = args_obj
                .and_then(|o| o.get("project"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| format!(" on project '{s}'"))
                .unwrap_or_default();
            let rendered = PROMPT_AUDIT_UX_MD.replace("{{project}}", &proj);
            Ok(json!({
                "description": "UX Pattern Lock & Visual QC audit prompt",
                "messages": [{
                    "role": "user",
                    "content": { "type": "text", "text": rendered }
                }]
            }))
        }
        other => Err(Box::new(SelfHealingToolError {
            code: "PROMPT_NOT_FOUND".to_string(),
            message: format!("MCP prompt '{other}' was not found."),
            recovery_hint: "Call prompts/list to inspect available workflow prompts.".to_string(),
            valid_examples: vec![
                json!({ "name": "discover-product-and-taste", "arguments": { "productGoal": "SaaS analytics dashboard" } }),
                json!({ "name": "audit-and-lock-ux", "arguments": {} }),
            ],
            workbench_deep_link: None,
            failed_step: None,
            rolled_back_steps: None,
        })),
    }
}

pub fn builtin_discover(args: &Value, policies: &[ToolPolicyRecord]) -> Value {
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let category = args
        .get("category")
        .and_then(Value::as_str)
        .unwrap_or("all")
        .trim()
        .to_ascii_lowercase();
    let mut matches = Vec::new();
    if category == "all" || category == "tools" {
        for p in policies {
            if p.permission_tier == PermissionTier::HumanOnly || !p.enabled {
                continue;
            }
            if query.is_empty()
                || p.tool_name.to_ascii_lowercase().contains(&query)
                || p.description.to_ascii_lowercase().contains(&query)
            {
                matches.push(json!({
                    "kind": "tool",
                    "name": p.tool_name,
                    "permissionTier": p.permission_tier.as_str(),
                    "deferLoading": tool_defer_loading(&p.tool_name),
                    "description": p.description,
                }));
            }
        }
    }
    if category == "all" || category == "prompts" {
        for pr in prompts_list() {
            let name = pr["name"].as_str().unwrap_or("");
            let desc = pr["description"].as_str().unwrap_or("");
            if query.is_empty()
                || name.to_ascii_lowercase().contains(&query)
                || desc.to_ascii_lowercase().contains(&query)
            {
                matches.push(json!({
                    "kind": "prompt",
                    "name": name,
                    "description": desc,
                }));
            }
        }
    }
    if category == "all" || category == "resources" {
        for rt in resource_templates_list() {
            matches.push(json!({
                "kind": "resourceTemplate",
                "uriTemplate": rt["uriTemplate"],
                "name": rt["name"],
                "description": rt["description"],
            }));
        }
    }
    json!({
        "category": category,
        "query": query,
        "totalMatches": matches.len(),
        "matches": matches,
    })
}
