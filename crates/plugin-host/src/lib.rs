//! plugin-host: Core engine for agentskills.io plugin management,
//! deterministic Triangle Linter, per-run skill staging, capability registry,
//! Zero-Trust skill repackager engine, and 6-state lifecycle with LEARN self-improving loop.

// @story 08.1, 08.2, 08.3, 08.5, 08.6
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07
pub mod creative_3d_sprite_qc;
pub mod de_tools;
pub mod default_mount;
pub mod genui_guard;
pub mod learn_filter;
pub mod lifecycle;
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
    mount_canonical_or_default_design_craft_plugin, mount_default_design_craft_plugin,
    mount_design_craft_bundle_at, DefaultMountError, DesignCraftCapabilities,
    DesignCraftDefaultMount, DesignCraftPluginManifest, MountedSkillSummary, OptionalPeerSpec,
    DESIGN_CRAFT_HOST_ID, DESIGN_CRAFT_PLUGIN_NAME, DESIGN_CRAFT_RELATIVE_DIR,
    DESIGN_CRAFT_SPEC_STANDARD, REQUIRED_AGENTS, REQUIRED_BUILDER_TOOLS,
    REQUIRED_HOST_UPGRADE_KEYS, REQUIRED_QC_AUDIT_TOOLS,
};
pub use genui_guard::{
    check_media_print_freeze_contract, check_responsive_390_contract,
    sanitize_genui_diagram_html, validate_and_sanitize_genui_fragment,
    verify_390px_element_bounds, ElementBoundsSample, GenuiGuardReport, GenuiGuardSeverity,
    GenuiGuardViolation, CANONICAL_GENUI_PRINT_AND_RESPONSIVE_CSS, GENUI_MIN_SVG_TEXT_PX,
    GENUI_MOBILE_VIEWPORT_WIDTH_PX,
};
pub use learn_filter::{
    check_learn_smuggling_safety, compute_jev_noul_fingerprint, evaluate_hysteresis_transition,
    list_gate_failure_ledger_scoped, record_gate_failure_and_evaluate, GateFailureLedgerEntry,
    LearnFilterError, LedgerStatus, RecordGateFailureInput, LEARN_MIN_HIT_COUNT,
    LEARN_PROMOTE_SLPR_THRESHOLD, LEARN_RETIRE_SLPR_THRESHOLD, LEARN_SCOPE_MAX_CARDS,
};
pub use tool_jail::{
    assert_workspace_no_symlinks_or_hardlinks, execute_in_ephemeral_tool_jail,
    scan_ephemeral_script_capabilities, EphemeralRuntime, EphemeralToolRequest, StagedJailFile,
    ToolJailAuditReceipt, ToolJailError, TOOL_JAIL_DEFAULT_TIMEOUT_MS, TOOL_JAIL_MAX_TIMEOUT_MS,
};
pub use user_skill_packager::{
    build_jit_skill_markdown, classify_spdx_license, list_user_skills_scoped,
    package_and_register_user_skill, validate_import_repo_ssrf, ImportUserSkillRequest,
    LicenseClassification, PackagedUserSkillReceipt, SecurityScanVerdict, UserSkillPackagerError,
    USER_SKILL_MAX_HEADER_TOKENS,
};

pub use lifecycle::{
    detect_breaking_change, map_storage_constraint_error, parse_semver_strict, ActorKind,
    BreakingDiffReport, CardDecisionAction, CardStatus, ConsumedNonceRecord, DomainStorageAction,
    HumanApproverToken, HumanSessionAuthority, KnowledgeCard, LearnCardCategory, LearnError,
    LearnPipeline, ManagedPlugin, ManagedPluginSnapshot, ManifestUpdateOutcome, MintTokenInput,
    PluginLifecycleError, PluginState, PromptInjectionResult, ProposeCardInput, SemVer,
    StagedAssetFile, StagedPluginBundle, StagedScriptFile, StorageConstraintError,
    StorageConstraintTarget, MAX_LEARN_PROMPT_TOKENS,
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
    discover_design_lessons, read_design_lesson_by_slug, DesignLessonSummary, JitPackEvaluation,
    OptionalJitPackManifest, OptionalPeerCatalogMeta, SkillMatchResult, SkillSourceBucket,
    UnifiedCatalogError, UnifiedSkillCatalog, UnifiedSkillCatalogSnapshot, UnifiedSkillEntry,
    CANONICAL_DESIGN_CRAFT_RELATIVE_DIR, HOST_SKILLS_RELATIVE_DIR, MAX_SKILL_BYTES,
    MAX_TIER1_SKILL_TOKENS, UPSTREAM_SKILLS_RELATIVE_DIR,
};
pub use validator::{
    estimate_token_count, parse_and_validate_skill_frontmatter, validate_skill_frontmatter,
    FrontmatterMetadata, ValidationError,
};

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
