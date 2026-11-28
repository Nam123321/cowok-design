// @story cowok-mcp-jit-v35
//! MCP `2025-11-25` JIT catalog, annotations, output schemas, prompt definitions,
//! resource templates, and `McpWorkspaceBackend` inversion trait.

use serde_json::{json, Value};

use crate::protocol::{PermissionTier, SelfHealingToolError, ToolPolicyRecord};
use crate::solvers::MAX_NODES;

pub const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2024-11-05"];

pub const COWOK_MCP_INSTRUCTIONS: &str =
    include_str!("../../../packages/builtin-skills/design-craft/mcp/instructions.md");

const PROMPT_DISCOVER_MD: &str = include_str!(
    "../../../packages/builtin-skills/design-craft/mcp/prompts/discover-product-and-taste.md"
);
const PROMPT_AUDIT_UX_MD: &str =
    include_str!("../../../packages/builtin-skills/design-craft/mcp/prompts/audit-and-lock-ux.md");

/// Trait inverting SQLite/Daemon persistence into pure `mcp-gateway` without introducing
/// database dependencies into `crates/mcp-gateway/Cargo.toml`.
pub trait McpWorkspaceBackend: Send + Sync {
    fn handles_tool(&self, tool_name: &str) -> bool;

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

pub fn negotiate_protocol_version(params: Option<&Value>) -> &'static str {
    let requested = params
        .and_then(|p| p.get("protocolVersion"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    for &ver in SUPPORTED_PROTOCOL_VERSIONS {
        if requested == ver {
            return ver;
        }
    }
    "2025-11-25"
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
    vec![
        ToolPolicyRecord {
            tool_name: "cowok_discover".to_string(),
            permission_tier: PermissionTier::ReadOnly,
            enabled: true,
            mcp_callable: true,
            description: "JIT discovery search across Cowok-Design tools, 12 design lessons, MIT motion recipes, prompts, and resources.".to_string(),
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
            permission_tier: PermissionTier::Inspect,
            enabled: true,
            mcp_callable: true,
            description: "Synthesize non-stub specs 01..09, USERFLOW_E2E matrix, UX_PATTERNS, FE Data Contract, and multi-page handoff preview.".to_string(),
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
    let idempotent = read_only || tool_name == "apply_batch" || tool_name == "cowok_brand_and_patterns";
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
                "nodes": { "type": "array" },
                "edges": { "type": "array" },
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
            "description": "Pre-seeded minimum-floor craft lesson markdown (01..12).",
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

pub fn get_prompt_payload(name: &str, args: Option<&Value>) -> Result<Value, SelfHealingToolError> {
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
        other => Err(SelfHealingToolError {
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
        }),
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
