// @story 05.4
// @implements AC-02, AC-04, AC-05
//! Shared `html-forge` crate (`TDR-006`) providing mXSS-hardened `lol_html + html5ever`
//! HTML sanitization & surgical patching for both `SanitizeProfile::Slide` and
//! `SanitizeProfile::AppPreview`, structural `data-ff-id` reconciliation, and deterministic
//! OKLCH WCAG AA contrast clamping.

pub mod brand_studio;
pub mod canva_export;
pub mod export_bundler;
pub mod fe_contract;
pub mod figma_scene;
pub mod fx_catalog_manifest;
pub mod fx_wrapper_emitter;
pub mod motion_compiler;
pub mod oklch;
pub mod patcher;
pub mod pptx_ir;
pub mod pptx_layout;
pub mod pptx_ooxml;
pub mod project_sync_refactor;
pub mod reconcile;
pub mod sketch_scanner;
pub mod visual_qc;

pub use brand_studio::{
    generate_default_brand_proposals, is_valid_theme_mode_id, render_tokenized_brand_preview,
    select_representative_sketch_pages, validate_brand_proposal, BrandModeTokens,
    BrandPreviewBundle, BrandProposalV1, DensityScale, FontPairing, RadiusScale, SketchPageInput,
    TokenizedPagePreview, MAX_INSPIRATION_REFS, MAX_MODE_ID_LEN, MAX_REPRESENTATIVE_SKETCH_PAGES,
    MAX_THEME_MODES,
};
pub use canva_export::{
    build_and_stage_canva_ready_bundle, map_font_for_canva_offline, CanvaAssetKitItem,
    CanvaFontMapping, CanvaReadyBundle, CanvaReadyInput, CANVA_DEFAULT_MAX_RASTER_DPI,
    CANVA_MAX_PPTX_BYTES,
};
pub use fe_contract::{
    extract_fe_data_contract, render_fe_data_contract_ts, FeActionInput, FeDataContractDraft,
    FeViewModelField, InferredFieldType, FE_CONTRACT_BOUNDARY_NOTICE,
};
pub use figma_scene::{
    build_figma_scene_v2, delimit_external_design_label, extract_static_figma_nodes,
    normalize_css_font_to_figma, sanitize_external_design_label, strip_data_figma_attributes,
    FigmaExportMode, FigmaExportState, FigmaFontLoadSpec, FigmaPreflightReport, FigmaSceneGraphV2,
    FigmaSceneNodeInput, FigmaSceneNodeV2, FigmaScenePreflightInput, MissingFontRemediation,
    FIGMA_PINNED_ROOT_FONT_SIZE_PX, FIGMA_PINNED_VIEWPORT_HEIGHT, FIGMA_PINNED_VIEWPORT_WIDTH,
    FIGMA_PREFLIGHT_PROBE_JS, FIGMA_SCENE_SCHEMA_VERSION,
};
pub use fx_catalog_manifest::{
    build_fx_catalog_manifest, filter_fx_catalog_manifest, FxCatalogItem, FxParamSpec, FxParamTier,
    FxUiGroup, CORE_PARAM_SLIDERS_LIMIT, MIN_FX_MANIFEST_ITEMS, MIT_MICRO_INTERACTION_COUNT,
};
pub use fx_wrapper_emitter::{
    build_cowok_fx_runtime_js, emit_fx_export_package, is_valid_cowok_fx_tag, FxExportFile,
    FxExportPackage, FxExportTarget, FxWrapperEmitRequest, COWOK_FX_ELEMENTS,
};
pub use motion_compiler::{
    compile_motion_bundle, cubic_bezier_linear_css, hash_rand, park_miller_lcg_order,
    spring_ease_samples, MotionCompileRequest, MotionCompileResponse, MotionStageSpec,
    ParametricFxOverride, SpringParams,
};
pub use oklch::{
    contrast_ratio_hex, evaluate_oklch_contrast_guard, hex_to_oklch, oklch_to_hex, OklchColor,
    OklchContrastReport, WCAG_AA_MIN_CONTRAST,
};
pub use patcher::{
    compute_sha256_hex, escape_html_attr, escape_html_text, is_safe_asset_url, is_valid_ff_id,
    parse_html5_dom, patch_html_element, sanitize_html_with_profile, scan_forbidden_css_tokens,
    strip_css_comments_fail_closed, validate_and_scrub_css_tokens, HtmlForgeError,
    HtmlPatchOperation, HtmlPatchOutput, SanitizeProfile, MAX_FF_ID_LEN, MAX_HTML_BYTES,
    MAX_SLOT_TEXT_CHARS,
};
pub use project_sync_refactor::{
    atomic_write_file_rename, execute_project_sync, preview_project_sync, project_sync_mutex,
    AffectedScreenSummary, ExecuteProjectSyncInput, LockedSkipReason, NoopSpecCompilerHook,
    PatternLibrarySyncUpdate, PendingSyncChange, ProjectSyncError, ProjectSyncExecutionResult,
    ProjectSyncPreviewResult, ProjectSyncScreenInput, RefactoredScreenOutput, SkippedLockedElement,
    SpecCompilerHook, SpecSyncRouter, SyncChangeCategory, SyncDecisionTier, SyncItemDecision,
    SyncPreviewItem,
};
pub use reconcile::{reconcile_ff_ids, ReconcileReport, DEFAULT_RECONCILE_MIN_CONFIDENCE};
pub use sketch_scanner::{
    default_popular_deck_catalog, default_popular_fe_catalog, scan_sketch_components,
    CatalogComponentEntry, PopularComponentAuditItem, PopularComponentCategory,
    PopularComponentStatus, SketchComponentScanResult,
};
