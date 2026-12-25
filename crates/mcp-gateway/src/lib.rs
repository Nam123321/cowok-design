// @story 11.2
// @implements AC-01, AC-02, AC-03, AC-04 (Compiler-Grade Bidirectional Open MCP Server, Run-Scoped Tool Bundles, Deterministic Solvers & Safe 1-Click Host Installer)
//! `mcp-gateway` crate for `cowok-design`.

pub mod catalog;
pub mod host_installer;
pub mod outbound_client;
pub mod protocol;
pub mod solvers;

pub use catalog::{
    tool_annotations, tool_defer_loading, tool_input_schema_full, tool_output_schema,
    tool_ui_resource_uri, McpWorkspaceBackend, COWOK_BRIEF_UI_URI, COWOK_MCP_INSTRUCTIONS,
    MCP_APP_MIME_TYPE, MCP_UI_EXTENSION_ID, SUPPORTED_PROTOCOL_VERSIONS,
};
pub use host_installer::{
    inspect_host_config_health, install_host_config, is_valid_cowok_cli_binary,
    list_supported_hosts, merge_codex_toml_config, merge_json_host_config, reject_symlinks_in_path,
    render_host_config_snippet, resolve_cowok_cli_binary, resolve_stable_cli_command_path,
    resolve_trusted_daemon_cli_binary, rollback_host_install, HostClientId, HostConfigFormat,
    HostConfigHealth, HostInstallError, HostInstallOptions, HostInstallReceipt,
    HostRollbackReceipt, HostTargetInfo, COWOK_SERVER_KEY, COWOK_TOML_KEY,
};
pub use outbound_client::stdio_stateless_discover_path_until;
pub use protocol::{
    default_tool_policies, format_sse_event, format_stdio_frame, parse_stdio_frame, ActivityStatus,
    ActorKind, ApplyBatchResult, CanvasNodeState, DiffImageSummary, DispatchOutcome, JsonRpcError,
    JsonRpcRequest, JsonRpcResponse, McpGatewayEngine, PermissionTier, SelfHealingToolError,
    ToolPolicyRecord, ERR_HEADER_MISMATCH, ERR_HUMAN_APPROVAL_REQUIRED, ERR_INTERNAL,
    ERR_INVALID_PARAMS, ERR_INVALID_REQUEST, ERR_METHOD_NOT_FOUND, ERR_PARSE,
    ERR_SELF_HEALING_TOOL, ERR_TOOL_DISABLED, JSONRPC_VERSION, MCP_PROTOCOL_VERSION,
    WORKBENCH_APPROVAL_DEEP_LINK_BASE,
};
pub use solvers::{
    list_banner_presets, resolve_run_scoped_bundle, solve_banner_grid, solve_grounded_diagram,
    BannerSlotInput, BannerSlotPlacement, BannerSolveRequest, BannerSolveResult, DiagramEdgeInput,
    DiagramNodeInput, DiagramPoint, GroundedDiagramRequest, GroundedDiagramResult,
    PositionedDiagramNode, RoutedDiagramEdge, RunScopedToolBundle, RunTaskKind, SolverError,
    MAX_BANNER_SLOTS, MAX_EDGES, MAX_NODES,
};

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
