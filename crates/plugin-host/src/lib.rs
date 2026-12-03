//! plugin-host: Core engine for agentskills.io plugin management,
//! deterministic Triangle Linter, per-run skill staging, capability registry,
//! Zero-Trust skill repackager engine, and 6-state lifecycle with LEARN self-improving loop.

// @story 08.1, 08.2, 08.3, 08.5, 08.6, 17.1
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07
pub mod capability_enforcer;
pub mod creative_3d_sprite_qc;
pub mod de_tools;
pub mod default_mount;
pub mod genui_guard;
pub mod learn_filter;
pub mod lifecycle;
pub mod material_vault;
pub mod models;
pub mod motion_qc;
pub mod registry;
pub mod repackager;
pub mod staging;
pub mod tool_jail;
pub mod triangle_linter;
pub mod unified_catalog;
pub mod user_skill_packager;
pub mod validator;

pub use capability_enforcer::{
    is_valid_lowercase_git_sha40, CapabilityContext, CapabilityDenied, CapabilityEnforcer,
    CapabilityGate, CapabilityGrant, EffectivePluginPolicy, LicenseTier, WorkspaceRole,
};
pub use creative_3d_sprite_qc::{
    check_r3f_package_json_preflight, validate_3d_shader_source,
    validate_3d_shader_with_package_json, validate_sprite_pixel_source,
    validate_tournament_webgl_pane_cap, CreativeQcSeverity, CreativeQcViolation,
    R3fPreflightReport, SpritePixelQcReport, ThreeDShaderFullReport, ThreeDShaderQcReport,
    WebGlMultiPaneReport, WebGlPaneSample, MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES, MAX_WEBGL_DPR,
    REQUIRED_R3F_PACKAGES,
};
pub use de_tools::{
    archify_from_text, bundle_artifacts_bfs, render_archify_svg, run_builtin_de_suite,
    run_intake_kind_cap, run_nfa_packs, run_notes_check, run_scan_ui, run_tokens_oklch,
    ArchifyBfsError, ArchifyEdge, ArchifyGraphIr, ArchifyNode, ArchifySvgOutput,
    ArtifactBundleReport, BuiltInDeTool, DeFinding, DeFindingSeverity, DeRunReport, DeSuiteInput,
    DeToolResult, IntakeCapReport, IntakeFileSpec, NfaPackKind, NfaPackReport, NotesCheckReport,
    TokenPairInput, TokensCheckReport, DE_NFA_SLA_MS, GET_ARTIFACT_MAX_DEPTH,
    GET_ARTIFACT_MAX_FILES,
};
pub use default_mount::{
    check_external_lookup_allowed, default_peer_fallback_label, is_airgapped_env,
    mount_canonical_or_default_design_craft_plugin, mount_default_design_craft_plugin,
    mount_design_craft_bundle_at, probe_external_cli_peer, probe_external_cli_peer_with_airgapped,
    validate_cli_binary_and_args, DefaultMountError, DesignCraftCapabilities,
    DesignCraftDefaultMount, DesignCraftPluginManifest, ExternalPeerProbeStatus, GovernanceTier,
    MountedSkillSummary, OptionalPeerSpec, DESIGN_CRAFT_HOST_ID, DESIGN_CRAFT_PLUGIN_NAME,
    DESIGN_CRAFT_RELATIVE_DIR, DESIGN_CRAFT_SPEC_STANDARD, REQUIRED_AGENTS, REQUIRED_BUILDER_TOOLS,
    REQUIRED_HOST_UPGRADE_KEYS, REQUIRED_QC_AUDIT_TOOLS,
};
pub use genui_guard::{
    check_media_print_freeze_contract, check_responsive_390_contract, sanitize_genui_diagram_html,
    validate_and_sanitize_genui_fragment, verify_390px_element_bounds, ElementBoundsSample,
    GenuiGuardReport, GenuiGuardSeverity, GenuiGuardViolation,
    CANONICAL_GENUI_PRINT_AND_RESPONSIVE_CSS, GENUI_MIN_SVG_TEXT_PX,
    GENUI_MOBILE_VIEWPORT_WIDTH_PX,
};
pub use learn_filter::{
    check_learn_smuggling_safety, compute_jev_noul_fingerprint, evaluate_hysteresis_transition,
    list_gate_failure_ledger_scoped, record_gate_failure_and_evaluate, GateFailureLedgerEntry,
    LearnFilterError, LedgerStatus, RecordGateFailureInput, LEARN_MIN_HIT_COUNT,
    LEARN_PROMOTE_SLPR_THRESHOLD, LEARN_RETIRE_SLPR_THRESHOLD, LEARN_SCOPE_MAX_CARDS,
};
pub use motion_qc::{
    check_gpu_composited_motion, check_hyperframes_scrubber_controls,
    check_motion_print_and_reduced_freeze_contract, sanitize_motion_storyboard_html,
    validate_and_sanitize_motion_html, validate_interactive_contracts,
    validate_motion_runtime_script, verify_print_and_reduced_motion_reveal,
    verify_raf_visibility_and_reduced_motion_pause, InteractiveContractDefect,
    InteractiveContractDefectCode, InteractiveContractLinter, InteractiveContractReport,
    MotionFrameSample, MotionQcReport, MotionQcSeverity, MotionQcViolation, MotionRuntimeReport,
    RafRuntimeStateSample, CANONICAL_MOTION_PRINT_AND_REDUCED_CSS, GPU_COMPOSITED_PROPERTIES,
    LAYOUT_THRASHING_ANIMATED_PROPERTIES, PARITY_MOTION_ALLOWLIST,
};
pub use tool_jail::{
    assert_workspace_no_symlinks_or_hardlinks, execute_in_ephemeral_tool_jail,
    execute_in_ephemeral_tool_jail_authorized, scan_ephemeral_script_capabilities,
    EphemeralRuntime, EphemeralToolRequest, StagedJailFile, ToolJailAuditReceipt, ToolJailError,
    TOOL_JAIL_DEFAULT_TIMEOUT_MS, TOOL_JAIL_MAX_TIMEOUT_MS,
};
pub use user_skill_packager::{
    build_jit_skill_markdown, classify_spdx_license, list_user_skills_scoped,
    package_and_register_user_skill, validate_import_repo_ssrf, ImportUserSkillRequest,
    LicenseClassification, PackagedUserSkillReceipt, SecurityScanVerdict, UserSkillPackagerError,
    RESERVED_FIRST_PARTY_SKILL_SLUGS, USER_SKILL_MAX_HEADER_TOKENS,
};

pub use lifecycle::{
    compute_card_content_sha256, detect_breaking_change, map_storage_constraint_error,
    parse_semver_strict, ActorKind, BreakingDiffReport, CardDecisionAction, CardStatus,
    ConsumedNonceRecord, DomainStorageAction, HumanApproverToken, HumanSessionAuthority,
    KnowledgeCard, LearnCardCategory, LearnError, LearnPipeline, ManagedPlugin,
    ManagedPluginSnapshot, ManifestUpdateOutcome, MintTokenInput, PluginLifecycleError,
    PluginState, PromptInjectionResult, ProposeCardInput, SemVer, StagedAssetFile,
    StagedPluginBundle, StagedScriptFile, StorageConstraintError, StorageConstraintTarget,
    MAX_LEARN_PROMPT_TOKENS,
};
pub use material_vault::{
    delete_project_material, delete_user_global_material, ensure_v42_tables,
    list_project_materials, list_user_global_materials, sanitize_material_markup,
    upsert_project_material, upsert_user_global_material, validate_material_slug,
    MaterialFxChannel, MaterialKind, MaterialVaultError, ProjectCustomMaterialRecord,
    UpsertProjectMaterialInput, UpsertUserGlobalMaterialInput, UserGlobalMaterialRecord,
    MAX_MATERIAL_PAYLOAD_BYTES, MAX_MATERIAL_SVG_BYTES, V42_MATERIAL_VAULT_DDL,
};
pub use models::{
    LintIssue, LintIssueCategory, LintSeverity, SkillManifest, StagingRunReceipt,
    TriangleLintReport,
};
pub use registry::SkillRegistry;
pub use repackager::{
    classify_and_validate_source_asset, load_verified_staged_bundle_from_dir,
    manifest_to_skill_plugin, scan_external_script_security, scan_skill_markdown_safety,
    validate_safe_segment, validate_skill_metadata_text, DiscoveryStub, LockedSkillEntry,
    RepackageAssetBucket, RepackageReceipt, RepackageSecurityError, SkillRepackager,
    SkillsLockFile, StagedBundleReceipt, VideoFrameCheckpoint, VideoIntakeError,
    VideoIntakeProcessor, VideoStoryboardReceipt, MAX_DISCOVERY_STUB_BYTES,
};
pub use staging::{ensure_safe_dir_no_symlink, validate_staged_prompt_content, PerRunStager};
pub use triangle_linter::{
    auto_fix_issues, check_geometric_and_wcag_rules, scan_slop_and_tells, TriangleLinter,
};
pub use unified_catalog::{
    discover_design_lessons, read_design_lesson_by_slug, resolve_legacy_skill_alias,
    wrap_dashboard_design_with_css_var_adapter, DesignLessonSummary, JitPackEvaluation,
    OptionalJitPackManifest, OptionalPeerCatalogMeta, SkillMatchResult, SkillSourceBucket,
    UnifiedCatalogError, UnifiedSkillCatalog, UnifiedSkillCatalogSnapshot, UnifiedSkillEntry,
    CANONICAL_DESIGN_CRAFT_RELATIVE_DIR, DASHBOARD_DESIGN_HOST_CSS_VARS, HOST_SKILLS_RELATIVE_DIR,
    LEGACY_SKILL_ALIASES, MAX_SKILL_BYTES, MAX_TIER1_SKILL_TOKENS, UPSTREAM_SKILLS_RELATIVE_DIR,
};
pub use validator::{
    estimate_token_count, parse_and_validate_lesson_frontmatter,
    parse_and_validate_skill_frontmatter, strip_markdown_frontmatter, validate_skill_frontmatter,
    FrontmatterMetadata, LessonFrontmatterMetadata, ValidationError, MAX_LESSON_DESCRIPTION_CHARS,
    MAX_LESSON_FRONTMATTER_CHARS,
};

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
