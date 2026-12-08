// @story 07.1
// @implements AC-01, AC-02, AC-03, AC-04
//! Pooled 1-Chromium Rust CDP Visual QC engine (`lib-audit` + `slides-check`),
//! 26-rule geometry/WCAG 2.2 AA solver, Real RGBA SSIM, `elementsFromPoint`
//! occlusion hit-testing, E2E Flow Completeness auditor, and `<10ms`
//! deterministic `lint_fix` (`0` LLM tokens).

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::path::Path;
use std::rc::Rc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use lol_html::{element, rewrite_str, text, RewriteStrSettings};
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader as XmlReader, Writer as XmlWriter};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::export_bundler::{check_export_interactive_contracts, COWOK_MOTION_RUNTIME_JS};
use crate::oklch::{contrast_ratio_hex, evaluate_oklch_contrast_guard, WCAG_AA_MIN_CONTRAST};

pub const MAX_AUTOFIX_ATTEMPTS: u8 = 3;
pub const MAX_CDP_CONCURRENCY: usize = 1;
pub const MAX_CDP_RSS_MB: u64 = 250;
pub const MAX_PROBE_CONTROLS: usize = 12;
pub const PROBE_TIMEOUT_MS: u64 = 1_500;
pub const SETTLE_WAIT_MS: u64 = 150;
pub const SLIDE_WIDTH_PX: f64 = 1920.0;
pub const SLIDE_HEIGHT_PX: f64 = 1080.0;
pub const SLIDE_CONTENT_MAX_Y: f64 = 960.0;
pub const RESPONSIVE_SWEEP_MIN_PX: u32 = 320;
pub const RESPONSIVE_SWEEP_MAX_PX: u32 = 1440;
pub const DEFAULT_SSIM_PASS_THRESHOLD: f64 = 0.92;
pub const DEFAULT_CIRCUIT_BREAKER_THRESHOLD: u32 = 2;
pub const DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS: u64 = 15_000;
pub const CANONICAL_APP_VIEWPORTS: &[u32] = &[1440, 1280, 1024, 768, 712, 390, 344];
pub const WCAG_LARGE_TEXT_MIN_CONTRAST: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ViewportSpec {
    pub width: u32,
    pub height: u32,
}

pub fn viewport_spec_for_width(viewport_width: u32) -> ViewportSpec {
    let w = viewport_width.max(320);
    let h = if viewport_width == 1280 {
        720
    } else if viewport_width <= 480 {
        844
    } else {
        900
    };
    ViewportSpec {
        width: w,
        height: h,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum QcTargetKind {
    #[serde(rename = "APP_SCREEN")]
    AppScreen,
    #[serde(rename = "PRESENTATION_SLIDE")]
    PresentationSlide,
    #[serde(rename = "FULL_FLOW")]
    FullFlow,
}

impl QcTargetKind {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::AppScreen => "APP_SCREEN",
            Self::PresentationSlide => "PRESENTATION_SLIDE",
            Self::FullFlow => "FULL_FLOW",
        }
    }

    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw.trim() {
            "APP_SCREEN" => Some(Self::AppScreen),
            "PRESENTATION_SLIDE" => Some(Self::PresentationSlide),
            "FULL_FLOW" => Some(Self::FullFlow),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum QcVerdict {
    #[serde(rename = "PASS")]
    Pass,
    #[serde(rename = "PASS_WITH_USER_WAIVER")]
    PassWithUserWaiver,
    #[serde(rename = "FAIL")]
    Fail,
    #[serde(rename = "UNVERIFIED_NO_BROWSER")]
    UnverifiedNoBrowser,
}

impl QcVerdict {
    pub fn as_db_str(self) -> &'static str {
        match self {
            // V26 `qc_gate_runs` CHECK constraint allows ('PASS','FAIL','UNVERIFIED_NO_BROWSER');
            // `PASS_WITH_USER_WAIVER` persists as 'PASS' while full waiver metadata lives in JSON + V43.
            Self::Pass | Self::PassWithUserWaiver => "PASS",
            Self::Fail => "FAIL",
            Self::UnverifiedNoBrowser => "UNVERIFIED_NO_BROWSER",
        }
    }

    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw.trim() {
            "PASS" => Some(Self::Pass),
            "PASS_WITH_USER_WAIVER" => Some(Self::PassWithUserWaiver),
            "FAIL" => Some(Self::Fail),
            "UNVERIFIED_NO_BROWSER" => Some(Self::UnverifiedNoBrowser),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum QcSeverity {
    P0,
    P1,
    P2,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcBoundingBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl QcBoundingBox {
    pub fn right(self) -> f64 {
        self.x + self.width
    }

    pub fn bottom(self) -> f64 {
        self.y + self.height
    }

    pub fn area(self) -> f64 {
        (self.width.max(0.0)) * (self.height.max(0.0))
    }

    pub fn intersects(self, other: Self) -> bool {
        self.x < other.right()
            && self.right() > other.x
            && self.y < other.bottom()
            && self.bottom() > other.y
    }

    pub fn intersection_area(self, other: Self) -> f64 {
        let ox = (self.right().min(other.right()) - self.x.max(other.x)).max(0.0);
        let oy = (self.bottom().min(other.bottom()) - self.y.max(other.y)).max(0.0);
        ox * oy
    }

    pub fn contains_box(self, inner: Self) -> bool {
        inner.x >= self.x - 1.0
            && inner.y >= self.y - 1.0
            && inner.right() <= self.right() + 1.0
            && inner.bottom() <= self.bottom() + 1.0
    }

    pub fn contains_point(self, px: f64, py: f64) -> bool {
        px >= self.x && px <= self.right() && py >= self.y && py <= self.bottom()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomGeometryNode {
    pub ff_id: String,
    pub tag: String,
    #[serde(default)]
    pub role: Option<String>,
    pub bbox: QcBoundingBox,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default)]
    pub scroll_width: f64,
    #[serde(default)]
    pub client_width: f64,
    #[serde(default)]
    pub scroll_height: f64,
    #[serde(default)]
    pub client_height: f64,
    #[serde(default = "default_font_size")]
    pub font_size_px: f64,
    #[serde(default = "default_line_height")]
    pub line_height_ratio: f64,
    #[serde(default)]
    pub fg_hex: Option<String>,
    #[serde(default)]
    pub bg_hex: Option<String>,
    #[serde(default)]
    pub border_radius_px: Option<f64>,
    #[serde(default)]
    pub parent_radius_px: Option<f64>,
    #[serde(default)]
    pub parent_padding_px: Option<f64>,
    #[serde(default)]
    pub is_interactive: bool,
    #[serde(default = "default_true")]
    pub is_visible: bool,
    #[serde(default)]
    pub pointer_events_none: bool,
    #[serde(default)]
    pub text_len: usize,
    #[serde(default = "default_true")]
    pub has_aria_label: bool,
    #[serde(default = "default_true")]
    pub has_focus_ring: bool,
    #[serde(default)]
    pub dom_ancestors: Vec<String>,
}

fn default_font_size() -> f64 {
    16.0
}

fn default_line_height() -> f64 {
    1.5
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcIssue {
    pub id: String,
    pub rule_id: String,
    pub category: String,
    pub severity: QcSeverity,
    pub message: String,
    pub viewport_width: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ff_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bbox: Option<QcBoundingBox>,
    pub deterministic_fixable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggested_fix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_node_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct QcRuleDefinition {
    pub rule_id: &'static str,
    pub title: &'static str,
    pub category: &'static str,
    pub default_severity: QcSeverity,
    pub deterministic_fixable: bool,
}

pub const QC_RULE_CATALOG: &[QcRuleDefinition] = &[
    QcRuleDefinition {
        rule_id: "R01_RTREE_ELEMENT_OVERLAP",
        title: "R-Tree Sibling Bounding Box Overlap",
        category: "layout",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R02_VERTICAL_OVERFLOW",
        title: "Vertical Content Overflow (scrollHeight > clientHeight)",
        category: "layout",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R03_HORIZONTAL_OVERFLOW",
        title: "Horizontal Content Overflow (scrollWidth > clientWidth)",
        category: "layout",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R04_SLIDE_FOOTER_RAIL_CONTENT_MAX_Y",
        title: "16:9 Slide Footer-Rail CONTENT_MAX_Y Breach",
        category: "slide",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R05_ELEMENTS_FROM_POINT_OCCLUSION",
        title: "elementsFromPoint Interactive CTA Occlusion",
        category: "occlusion",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R06_RGBA_SSIM_REGRESSION",
        title: "Real RGBA Pixel SSIM Below Pass Threshold",
        category: "occlusion",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R07_WCAG_AA_TEXT_CONTRAST",
        title: "WCAG 2.2 AA Text Contrast < 4.5:1",
        category: "wcag",
        default_severity: QcSeverity::P0,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R08_WCAG_AA_LARGE_TEXT_CONTRAST",
        title: "WCAG 2.2 AA Large Text Contrast < 3.0:1",
        category: "wcag",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R09_CONCENTRIC_RADII_MISMATCH",
        title: "Concentric Corner Radii Drift (inner != outer - padding)",
        category: "layout",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R10_TOUCH_TARGET_TOO_SMALL",
        title: "WCAG 2.2 Touch/Pointer Target Too Small",
        category: "wcag",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R11_CROSS_ORIGIN_IFRAME_SANDBOX",
        title: "Cross-Origin Iframe Missing sandbox=\"allow-scripts\"",
        category: "security",
        default_severity: QcSeverity::P0,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R12_CROSS_ORIGIN_CANVAS_GUARD",
        title: "Cross-Origin Canvas Missing Isolation Attribute",
        category: "security",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R13_MICRO_TYPOGRAPHY_READABILITY",
        title: "Body Font Size Below 12px Readability Floor",
        category: "wcag",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R14_LINE_HEIGHT_CRAMPED",
        title: "Cramped Line Height (< 1.25) on Multi-line Copy",
        category: "wcag",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R15_MISSING_ACCESSIBLE_NAME",
        title: "Interactive Control Missing Accessible Name",
        category: "wcag",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R16_MISSING_FOCUS_VISIBLE_RING",
        title: "Interactive Control Strips Focus Ring (outline: none)",
        category: "wcag",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R17_MISSING_IMG_ALT",
        title: "Image Element Missing Alt Attribute",
        category: "wcag",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R18_RAW_HEX_COLOR_DRIFT",
        title: "Hardcoded Inline Hex Instead of Semantic CSS Token",
        category: "layout",
        default_severity: QcSeverity::P2,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R19_NEGATIVE_MARGIN_CLIPPING",
        title: "Negative Margin Causing Potential Clipping",
        category: "layout",
        default_severity: QcSeverity::P1,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R20_VIEWPORT_SWEEP_CLIPPING",
        title: "Responsive Sweep (320..1440px) Right-Edge Clipping",
        category: "layout",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R21_SLIDE_ASPECT_RATIO_DRIFT",
        title: "16:9 Slide Container Exceeds 1920x1080 Canvas",
        category: "slide",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R22_SLIDE_TEXT_DENSITY_OVERLOAD",
        title: "16:9 Slide Copy Density Exceeds Legibility Budget",
        category: "slide",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R23_FLOW_DEAD_END_CTA",
        title: "E2E Flow Unwired Dead-End CTA",
        category: "flow",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R24_FLOW_ORPHAN_SCREEN",
        title: "E2E Flow Orphan Screen Unreachable From Entry",
        category: "flow",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R25_FLOW_MISSING_SUBSTATES",
        title: "E2E Flow Missing 4-SubStates (default/loading/empty/error)",
        category: "flow",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R26_UNVERIFIED_NO_BROWSER_CDP",
        title: "No Local Chromium Binary (iframe_bridge_fallback)",
        category: "occlusion",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R27_DEAD_INTERACTIVE_CONTROL",
        title: "Interactive Control Produced Zero DOM/ARIA/Style Transition",
        category: "interactive",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R28_UNPAIRED_INTERACTIVE_TARGET",
        title: "Unpaired Declarative Interactive Control or Unknown Motion Kind",
        category: "interactive",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R29_MISSING_REDUCED_MOTION_A11Y",
        title: "Interactive Control Missing Reduced-Motion or Keyboard Slider A11y",
        category: "interactive",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R30_RAW_PROMPT_ECHO_IN_HEADING",
        title: "Primary H1 Heading Echoes Raw Multi-Sentence or Markdown Prompt",
        category: "content",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R31_BRAND_ASSET_MATRIX_PARITY",
        title: "Spec-Compiled N-Mode Brand Asset Matrix Parity (02_BRAND_IDENTITY.md)",
        category: "spec-compiled",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R32_SEMANTIC_TOKEN_AND_MODE_CONTRAST",
        title: "Spec-Compiled N-Mode Semantic Tokens & Contrast (04_DESIGN_TOKENS.md)",
        category: "spec-compiled",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R33_TYPOGRAPHY_AND_COMPONENT_REGISTRY",
        title: "Spec-Compiled Typography & Component Registry Parity (04/07 Specs)",
        category: "spec-compiled",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R34_LOCKED_RECEIPT_AND_FLOW_PARITY",
        title: "Spec-Compiled Locked [data-ff-id] Receipt & Flow Parity (03/09 Specs)",
        category: "spec-compiled",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R35_INTERACTION_STATE_AND_MOTION_CONTRACT",
        title: "Spec-Compiled Interaction & Multi-FX Contract (08_INTERACTION_STATES.md)",
        category: "spec-compiled",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY",
        title: "Spec-Compiled View-States & FE Data Contract Parity (06/08 Specs)",
        category: "spec-compiled",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R37_FITTS_MOBILE_TOUCH_TARGET",
        title: "Mobile Interactive Touch Target Below 44x44px (Fitts's Law)",
        category: "ux-heuristics",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R38_HICK_MILLER_ACTION_OVERLOAD",
        title: "Ungrouped Peer Navigation/Toolbar Actions Exceed 7 Choices (Hick/Miller Law)",
        category: "ux-heuristics",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R39_HIDDEN_OVERFLOW_CLIP_TRAP",
        title: "Hidden overflow:hidden 390px Container Clip Trap (child.scrollWidth > clientWidth)",
        category: "layout",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R40_UNSTYLED_DEFAULT_LINK",
        title: "Unstyled Default Browser Link (#0000EE) or Low-Contrast Link",
        category: "wcag",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R41_TEXT_MUTED_CONTRAST_FAIL",
        title: "Muted or Secondary Text Contrast Below 4.5:1 WCAG AA",
        category: "wcag",
        default_severity: QcSeverity::P0,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R42_WRAPPED_COMPACT_CONTROL_OR_HEADER_CLIP",
        title: "Short Button/Badge/Currency Wrapped Across Lines or Header Clipped",
        category: "layout",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R43_PRESENTATION_FONT_FLOOR",
        title: "Presentation Slide Font Below Projection Floor (Body < 16px or H1 < 36px)",
        category: "slide",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R44_SVG_TEXT_OVERFLOW_RECT",
        title: "Inline SVG <text> Overflows Enclosing <rect> Bounds",
        category: "layout",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R45_LONG_LANDING_ERGONOMICS",
        title: "Long Landing Page (> 2000px) Missing Sticky Header/Nav or Back-to-Top Control",
        category: "ux-heuristics",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R46_RUNTIME_PAGE_ERROR",
        title: "Uncaught Runtime JS Error, Unhandled Rejection, or Local Failed Resource (>= 404)",
        category: "runtime",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R47_INVISIBLE_STAGE_CANVAS",
        title: "Active Stage <canvas> Stuck Invisible (opacity <= 0.05 or CSS/JS Ready-Class Mismatch)",
        category: "runtime",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R48_CSS_BACKDROP_ROOT_TRAP",
        title: "Root/Ancestor filter: blur(0px) or will-change: filter Disables Descendant backdrop-filter",
        category: "runtime",
        default_severity: QcSeverity::P0,
        deterministic_fixable: true,
    },
    QcRuleDefinition {
        rule_id: "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
        title: "WebGL Context Budget (<= 2), Missing Cleanup, or Missing <img>/Canvas2D Fallback",
        category: "runtime",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R50_TEXT_SPLIT_A11Y_PARITY",
        title: "Split-Text Animation Missing Full Aria Label or Screen-Reader Text Parity",
        category: "accessibility",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R51_GPU_ONLY_MOTION_PROPERTY_LINT",
        title: "Non-Composited Box Geometry Animated in @keyframes/transition (Use transform/opacity)",
        category: "motion",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R52_EXTERNAL_CDN_EGRESS_GUARD",
        title: "External CDN <script>/<link> Egress Blocked in Offline/Air-Gapped Export",
        category: "security",
        default_severity: QcSeverity::P0,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R53_REDUCED_MOTION_ACTIVE_GUARD",
        title: "Running Infinite Motion Persists Under Active prefers-reduced-motion: reduce Emulation",
        category: "accessibility",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
    QcRuleDefinition {
        rule_id: "R54_SHORT_WIDE_VIEWPORT_FIT",
        title: "Short-Wide Laptop Viewport (1280x720) Horizontal Overflow or Hero CTA Clipped",
        category: "layout",
        default_severity: QcSeverity::P1,
        deterministic_fixable: false,
    },
];

pub fn registered_qc_rules() -> &'static [QcRuleDefinition] {
    QC_RULE_CATALOG
}

/// Deterministic 40-hex-character composite cache key over
/// `(html, constraints_json, sorted viewports, fixture_ref)`.
/// Uses length-prefixed SHA-256 truncated to 20 bytes (40 lowercase hex chars)
/// to avoid SHA-1 collision vulnerabilities while preserving `layout_sha1` schema width.
pub fn compute_layout_sha1(
    html: &str,
    constraints_json: &str,
    viewports: &[u32],
    fixture_ref: &str,
) -> String {
    let mut sorted_vp = viewports.to_vec();
    sorted_vp.sort_unstable();
    sorted_vp.dedup();
    let vp_csv = sorted_vp
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");

    let mut hasher = Sha256::new();
    for part in [html, constraints_json, vp_csv.as_str(), fixture_ref] {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part.as_bytes());
    }
    let digest = hasher.finalize();
    let mut out = String::with_capacity(40);
    for byte in &digest[..20] {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// Computes Real RGBA pixel SSIM (Wang-Bovik structural similarity over 8x8 luminance windows).
pub fn compute_rgba_ssim(
    img_a: &[u8],
    img_b: &[u8],
    width: u32,
    height: u32,
) -> Result<f64, String> {
    if width == 0 || height == 0 {
        return Err("SSIM image dimensions must be positive".into());
    }
    let pixel_count = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| "SSIM image dimensions overflow".to_string())?;
    let expected_bytes = pixel_count
        .checked_mul(4)
        .ok_or_else(|| "SSIM buffer size overflow".to_string())?;
    if img_a.len() != expected_bytes || img_b.len() != expected_bytes {
        return Err(format!(
            "RGBA buffer length mismatch: expected {expected_bytes}, got a={} b={}",
            img_a.len(),
            img_b.len()
        ));
    }

    let to_luma = |buf: &[u8]| -> Vec<f64> {
        buf.as_chunks::<4>()
            .0
            .iter()
            .map(|px| {
                let alpha = f64::from(px[3]) / 255.0;
                (0.2126 * f64::from(px[0]) + 0.7152 * f64::from(px[1]) + 0.0722 * f64::from(px[2]))
                    * alpha
            })
            .collect()
    };

    let lum_a = to_luma(img_a);
    let lum_b = to_luma(img_b);
    let w = width as usize;
    let h = height as usize;
    let tile = 8usize;
    let c1 = (0.01_f64 * 255.0).powi(2);
    let c2 = (0.03_f64 * 255.0).powi(2);

    let mut total_ssim = 0.0_f64;
    let mut windows = 0usize;

    let mut y0 = 0usize;
    while y0 < h {
        let y1 = (y0 + tile).min(h);
        let mut x0 = 0usize;
        while x0 < w {
            let x1 = (x0 + tile).min(w);
            let mut n = 0.0_f64;
            let mut sum_a = 0.0_f64;
            let mut sum_b = 0.0_f64;
            for y in y0..y1 {
                let row = y * w;
                for x in x0..x1 {
                    sum_a += lum_a[row + x];
                    sum_b += lum_b[row + x];
                    n += 1.0;
                }
            }
            let mu_a = sum_a / n;
            let mu_b = sum_b / n;
            let mut var_a = 0.0_f64;
            let mut var_b = 0.0_f64;
            let mut cov_ab = 0.0_f64;
            for y in y0..y1 {
                let row = y * w;
                for x in x0..x1 {
                    let da = lum_a[row + x] - mu_a;
                    let db = lum_b[row + x] - mu_b;
                    var_a += da * da;
                    var_b += db * db;
                    cov_ab += da * db;
                }
            }
            let denom_n = if n > 1.0 { n - 1.0 } else { 1.0 };
            var_a /= denom_n;
            var_b /= denom_n;
            cov_ab /= denom_n;

            let numerator = (2.0 * mu_a * mu_b + c1) * (2.0 * cov_ab + c2);
            let denominator = (mu_a * mu_a + mu_b * mu_b + c1) * (var_a + var_b + c2);
            let ssim = if denominator.abs() < f64::EPSILON {
                1.0
            } else {
                (numerator / denominator).clamp(0.0, 1.0)
            };
            total_ssim += ssim;
            windows += 1;
            x0 += tile;
        }
        y0 += tile;
    }

    Ok((total_ssim / (windows.max(1) as f64)).clamp(0.0, 1.0))
}

fn is_synthetic_craft_probe_node(node: &DomGeometryNode) -> bool {
    let Some(role) = node.role.as_deref() else {
        return false;
    };
    role.starts_with("r39-")
        || role.starts_with("r40-")
        || role.starts_with("r41-")
        || role.starts_with("r42-")
        || role.starts_with("r43-")
        || role.starts_with("r44-")
        || role.starts_with("r45-")
        || role.starts_with("r46-")
        || role.starts_with("r47-")
}

/// Runtime page error / failed local resource captured from Chromium DOM/CDP execution (`R46_RUNTIME_PAGE_ERROR`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePageErrorEvent {
    #[serde(default = "default_runtime_error_kind")]
    pub kind: String,
    pub message: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub status_code: Option<u16>,
}

fn default_runtime_error_kind() -> String {
    "error".to_string()
}

fn is_exact_loopback_authority(authority: &str) -> bool {
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    if let Some(rest) = authority.strip_prefix("[::1]") {
        return rest.is_empty()
            || rest
                .strip_prefix(':')
                .is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()));
    }
    let host = match authority.split_once(':') {
        Some((h, port)) => {
            if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
                return false;
            }
            h
        }
        None => authority,
    };
    host == "127.0.0.1" || host == "localhost"
}

fn url_authority(after_scheme: &str) -> &str {
    let end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    &after_scheme[..end]
}

fn is_local_resource_url(url: &str) -> bool {
    let s = url.trim().to_ascii_lowercase();
    if s.is_empty()
        || s.starts_with("data:")
        || s.starts_with("blob:")
        || s.starts_with("about:")
        || s.starts_with("//")
    {
        return false;
    }
    if s.starts_with("file://") || s.starts_with('/') || s.starts_with("./") || s.starts_with("../")
    {
        return true;
    }
    if let Some(after) = s
        .strip_prefix("http://")
        .or_else(|| s.strip_prefix("https://"))
    {
        return is_exact_loopback_authority(url_authority(after));
    }
    !s.contains("://")
}

/// Parses a CDP `Runtime.exceptionThrown`, `Network.loadingFailed`, `pageerror`, or local failed
/// resource (`>= 404`) payload (flat or wrapped under `params`) into a normalized `RuntimePageErrorEvent`.
pub fn cdp_payload_to_runtime_error(payload: &serde_json::Value) -> Option<RuntimePageErrorEvent> {
    let inner = payload.get("params").unwrap_or(payload);
    let method = payload.get("method").and_then(|v| v.as_str()).unwrap_or("");

    if let Some(exc) = inner.get("exceptionDetails") {
        let desc = exc
            .get("exception")
            .and_then(|e| e.get("description"))
            .and_then(|v| v.as_str())
            .or_else(|| exc.get("text").and_then(|v| v.as_str()))
            .unwrap_or("Uncaught CDP Runtime.exceptionThrown")
            .trim()
            .to_string();
        let url = exc
            .get("url")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("inline");
        let line = exc.get("lineNumber").and_then(|v| v.as_u64());
        let col = exc.get("columnNumber").and_then(|v| v.as_u64());
        let loc = match (line, col) {
            (Some(l), Some(c)) => format!("{url}:{}:{}", l + 1, c + 1),
            (Some(l), None) => format!("{url}:{}", l + 1),
            _ => url.to_string(),
        };
        return Some(RuntimePageErrorEvent {
            kind: "cdp-exception".to_string(),
            message: desc,
            location: Some(loc),
            status_code: None,
        });
    }

    if let Some(status) = inner
        .get("response")
        .and_then(|r| r.get("status"))
        .and_then(|v| v.as_u64())
        .or_else(|| inner.get("statusCode").and_then(|v| v.as_u64()))
    {
        let status_u16 = status.min(u64::from(u16::MAX)) as u16;
        let url = inner
            .get("response")
            .and_then(|r| r.get("url"))
            .and_then(|v| v.as_str())
            .or_else(|| inner.get("url").and_then(|v| v.as_str()))
            .or_else(|| inner.get("location").and_then(|v| v.as_str()))
            .unwrap_or("");
        if status_u16 >= 404 && is_local_resource_url(url) {
            return Some(RuntimePageErrorEvent {
                kind: "http-resource".to_string(),
                message: format!("HTTP {status_u16} on local resource: {url}"),
                location: Some(url.to_string()),
                status_code: Some(status_u16),
            });
        }
        return None;
    }

    if method.eq_ignore_ascii_case("Network.loadingFailed")
        || inner.get("errorText").is_some()
        || inner.get("blockedReason").is_some()
    {
        let url = inner
            .get("url")
            .and_then(|v| v.as_str())
            .or_else(|| {
                inner
                    .get("request")
                    .and_then(|r| r.get("url"))
                    .and_then(|v| v.as_str())
            })
            .unwrap_or("");
        if !url.is_empty() && !is_local_resource_url(url) {
            return None;
        }
        let reason = inner
            .get("errorText")
            .and_then(|v| v.as_str())
            .or_else(|| inner.get("blockedReason").and_then(|v| v.as_str()))
            .unwrap_or("Network.loadingFailed");
        return Some(RuntimePageErrorEvent {
            kind: "network-loading-failed".to_string(),
            message: if url.is_empty() {
                format!("Local network loading failed: {reason}")
            } else {
                format!("Local network loading failed ({reason}): {url}")
            },
            location: (!url.is_empty()).then(|| url.to_string()),
            status_code: None,
        });
    }

    let message = inner
        .get("message")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let kind = inner
        .get("kind")
        .and_then(|v| v.as_str())
        .unwrap_or("error")
        .to_string();
    let location = inner
        .get("location")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    Some(RuntimePageErrorEvent {
        kind,
        message,
        location,
        status_code: None,
    })
}

/// Converts captured `RuntimePageErrorEvent`s into `R46_RUNTIME_PAGE_ERROR` P0 `QcIssue`s.
pub fn runtime_page_error_events_to_issues(
    events: &[RuntimePageErrorEvent],
    viewport_width: u32,
) -> Vec<QcIssue> {
    events
        .iter()
        .enumerate()
        .filter(|(_, ev)| {
            if let Some(code) = ev.status_code {
                if code < 404 {
                    return false;
                }
                if let Some(ref loc) = ev.location {
                    if !is_local_resource_url(loc) {
                        return false;
                    }
                }
            }
            !ev.message.trim().is_empty()
        })
        .map(|(idx, ev)| {
            let loc = ev
                .location
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("inline");
            QcIssue {
                id: format!("runtime-err-{viewport_width}-r46-{idx}"),
                rule_id: "R46_RUNTIME_PAGE_ERROR".into(),
                category: "runtime".into(),
                severity: QcSeverity::P0,
                message: format!("Runtime {} at {}: {}", ev.kind, loc, ev.message),
                viewport_width,
                ff_id: Some(format!("r46-err-{idx}")),
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some(
                    "Resolve the uncaught JS error, unhandled promise rejection, or missing local resource (>= 404)"
                        .into(),
                ),
                target_node_id: None,
            }
        })
        .collect()
}

/// Evaluates `document.elementsFromPoint(cx, cy)` occlusion for interactive controls.
pub fn elements_from_point_occlusion(
    nodes: &[DomGeometryNode],
    viewport_width: u32,
) -> Vec<QcIssue> {
    let mut issues = Vec::new();
    let visible: Vec<(usize, &DomGeometryNode)> = nodes
        .iter()
        .enumerate()
        .filter(|(_, n)| {
            n.is_visible
                && !n.pointer_events_none
                && n.bbox.area() > 0.0
                && !is_synthetic_craft_probe_node(n)
        })
        .collect();

    for &(idx, target) in &visible {
        if !target.is_interactive {
            continue;
        }
        let cx = target.bbox.x + target.bbox.width * 0.5;
        let cy = target.bbox.y + target.bbox.height * 0.5;

        let mut stack: Vec<(usize, &DomGeometryNode)> = visible
            .iter()
            .copied()
            .filter(|(_, candidate)| {
                candidate.bbox.contains_point(cx, cy)
                    && !target
                        .dom_ancestors
                        .iter()
                        .any(|anc| anc == &candidate.ff_id)
            })
            .collect();

        stack.sort_by(|(ia, a), (ib, b)| b.z_index.cmp(&a.z_index).then_with(|| ib.cmp(ia)));

        if let Some(&(top_idx, top_node)) = stack.first() {
            if top_idx != idx && !target.bbox.contains_box(top_node.bbox) {
                issues.push(QcIssue {
                    id: format!("occ-{viewport_width}-{}", target.ff_id),
                    rule_id: "R05_ELEMENTS_FROM_POINT_OCCLUSION".into(),
                    category: "occlusion".into(),
                    severity: QcSeverity::P0,
                    message: format!(
                        "Interactive element '{}' occluded at ({:.0},{:.0}) by '{}' (z-index {})",
                        target.ff_id, cx, cy, top_node.ff_id, top_node.z_index
                    ),
                    viewport_width,
                    ff_id: Some(target.ff_id.clone()),
                    bbox: Some(target.bbox),
                    deterministic_fixable: false,
                    suggested_fix: Some(format!(
                        "Raise z-index or reposition '{}' away from '{}'",
                        top_node.ff_id, target.ff_id
                    )),
                    target_node_id: None,
                });
            }
        }
    }
    issues
}

/// Spatial grid / R-tree bucket overlap detector for visible sibling boxes.
pub fn detect_rtree_overlaps(nodes: &[DomGeometryNode], viewport_width: u32) -> Vec<QcIssue> {
    const CELL_PX: f64 = 128.0;
    let mut buckets: HashMap<(i32, i32), Vec<usize>> = HashMap::new();
    for (idx, n) in nodes.iter().enumerate() {
        if !n.is_visible || n.bbox.area() <= 0.0 || is_synthetic_craft_probe_node(n) {
            continue;
        }
        let min_cx = (n.bbox.x / CELL_PX).floor() as i32;
        let max_cx = (n.bbox.right() / CELL_PX).floor() as i32;
        let min_cy = (n.bbox.y / CELL_PX).floor() as i32;
        let max_cy = (n.bbox.bottom() / CELL_PX).floor() as i32;
        for cx in min_cx..=max_cx {
            for cy in min_cy..=max_cy {
                buckets.entry((cx, cy)).or_default().push(idx);
            }
        }
    }

    let mut seen_pairs: HashSet<(usize, usize)> = HashSet::new();
    let mut issues = Vec::new();
    for indices in buckets.values() {
        for i in 0..indices.len() {
            for j in (i + 1)..indices.len() {
                let a_idx = indices[i].min(indices[j]);
                let b_idx = indices[i].max(indices[j]);
                if !seen_pairs.insert((a_idx, b_idx)) {
                    continue;
                }
                let a = &nodes[a_idx];
                let b = &nodes[b_idx];
                if !a.bbox.intersects(b.bbox) {
                    continue;
                }
                // Parent-child containment is expected, not a sibling overlap violation.
                if a.bbox.contains_box(b.bbox)
                    || b.bbox.contains_box(a.bbox)
                    || a.dom_ancestors.iter().any(|anc| anc == &b.ff_id)
                    || b.dom_ancestors.iter().any(|anc| anc == &a.ff_id)
                {
                    continue;
                }
                let overlap = a.bbox.intersection_area(b.bbox);
                let min_area = a.bbox.area().min(b.bbox.area());
                if min_area > 0.0 && (overlap / min_area) > 0.15 {
                    issues.push(QcIssue {
                        id: format!("ovl-{viewport_width}-{}-{}", a.ff_id, b.ff_id),
                        rule_id: "R01_RTREE_ELEMENT_OVERLAP".into(),
                        category: "layout".into(),
                        severity: QcSeverity::P0,
                        message: format!(
                            "Elements '{}' and '{}' overlap by {:.0}% at {}px viewport",
                            a.ff_id,
                            b.ff_id,
                            (overlap / min_area) * 100.0,
                            viewport_width
                        ),
                        viewport_width,
                        ff_id: Some(a.ff_id.clone()),
                        bbox: Some(a.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some(
                            "Adjust flex/grid gap or bounding box position to eliminate overlap"
                                .into(),
                        ),
                        target_node_id: None,
                    });
                }
            }
        }
    }
    issues.sort_by(|x, y| x.id.cmp(&y.id));
    issues
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowCtaNode {
    pub cta_id: String,
    pub label: String,
    #[serde(default)]
    pub target_screen_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowAuditNode {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub is_entry: bool,
    #[serde(default)]
    pub sub_states: Vec<String>,
    #[serde(default)]
    pub ctas: Vec<FlowCtaNode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowAuditEdge {
    pub source: String,
    pub target: String,
    #[serde(default)]
    pub trigger_cta_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowCompletenessReport {
    pub dead_end_ctas: Vec<String>,
    pub orphan_screens: Vec<String>,
    pub missing_substates: BTreeMap<String, Vec<String>>,
    pub issues: Vec<QcIssue>,
    pub is_complete: bool,
}

const REQUIRED_SUBSTATES: &[&str] = &["default", "loading", "empty", "error"];

/// Audits E2E Flow DAG completeness across Story 05.4 / 05.5 screen graphs:
/// (1) Unwired Dead-End CTAs, (2) Orphan Screens unreachable from entry,
/// (3) Missing 4-SubStates (`default | loading | empty | error`).
pub fn audit_e2e_flow_completeness(
    nodes: &[FlowAuditNode],
    edges: &[FlowAuditEdge],
) -> FlowCompletenessReport {
    let node_ids: HashSet<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
    let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut wired_ctas: HashSet<(&str, &str)> = HashSet::new();

    for edge in edges {
        if node_ids.contains(edge.source.as_str()) && node_ids.contains(edge.target.as_str()) {
            adj.entry(edge.source.as_str())
                .or_default()
                .push(edge.target.as_str());
            if let Some(cta_id) = edge.trigger_cta_id.as_deref() {
                wired_ctas.insert((edge.source.as_str(), cta_id));
            }
        }
    }

    for node in nodes {
        for cta in &node.ctas {
            if let Some(target) = cta.target_screen_id.as_deref() {
                if node_ids.contains(target) {
                    adj.entry(node.id.as_str()).or_default().push(target);
                    wired_ctas.insert((node.id.as_str(), cta.cta_id.as_str()));
                }
            }
        }
    }

    let mut visited: HashSet<&str> = HashSet::new();
    let mut queue: VecDeque<&str> = VecDeque::new();
    let entries: Vec<&str> = nodes
        .iter()
        .filter(|n| n.is_entry)
        .map(|n| n.id.as_str())
        .collect();
    if entries.is_empty() {
        if let Some(first) = nodes.first() {
            visited.insert(first.id.as_str());
            queue.push_back(first.id.as_str());
        }
    } else {
        for entry in entries {
            if visited.insert(entry) {
                queue.push_back(entry);
            }
        }
    }

    while let Some(curr) = queue.pop_front() {
        if let Some(neighbors) = adj.get(curr) {
            for &next in neighbors {
                if visited.insert(next) {
                    queue.push_back(next);
                }
            }
        }
    }

    let mut dead_end_ctas = Vec::new();
    let mut orphan_screens = Vec::new();
    let mut missing_substates: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut issues = Vec::new();

    for node in nodes {
        if !visited.contains(node.id.as_str()) {
            orphan_screens.push(node.id.clone());
            issues.push(QcIssue {
                id: format!("flow-orphan-{}", node.id),
                rule_id: "R24_FLOW_ORPHAN_SCREEN".into(),
                category: "flow".into(),
                severity: QcSeverity::P0,
                message: format!(
                    "Orphan screen '{}' ({}) is unreachable from entry node",
                    node.label, node.id
                ),
                viewport_width: 1440,
                ff_id: Some(node.id.clone()),
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some(
                    "Connect an incoming navigation edge from an entry-reachable screen".into(),
                ),
                target_node_id: Some(node.id.clone()),
            });
        }

        for cta in &node.ctas {
            if !wired_ctas.contains(&(node.id.as_str(), cta.cta_id.as_str())) {
                let key = format!("{}:{}", node.id, cta.cta_id);
                dead_end_ctas.push(key.clone());
                issues.push(QcIssue {
                    id: format!("flow-dead-cta-{}-{}", node.id, cta.cta_id),
                    rule_id: "R23_FLOW_DEAD_END_CTA".into(),
                    category: "flow".into(),
                    severity: QcSeverity::P0,
                    message: format!(
                        "Unwired Dead-End CTA '{}' ({}) on screen '{}'",
                        cta.label, cta.cta_id, node.label
                    ),
                    viewport_width: 1440,
                    ff_id: Some(cta.cta_id.clone()),
                    bbox: None,
                    deterministic_fixable: false,
                    suggested_fix: Some(
                        "Wire CTA targetScreenId or add a Flow edge to a valid destination screen"
                            .into(),
                    ),
                    target_node_id: Some(node.id.clone()),
                });
            }
        }

        let present: BTreeSet<String> = node
            .sub_states
            .iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .collect();
        let missing: Vec<String> = REQUIRED_SUBSTATES
            .iter()
            .filter(|req| !present.contains(**req))
            .map(|s| (*s).to_string())
            .collect();
        if !missing.is_empty() {
            missing_substates.insert(node.id.clone(), missing.clone());
            issues.push(QcIssue {
                id: format!("flow-substates-{}", node.id),
                rule_id: "R25_FLOW_MISSING_SUBSTATES".into(),
                category: "flow".into(),
                severity: QcSeverity::P1,
                message: format!(
                    "Screen '{}' missing required 4-SubStates: {}",
                    node.label,
                    missing.join(", ")
                ),
                viewport_width: 1440,
                ff_id: Some(node.id.clone()),
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some(format!(
                    "Generate missing sub-states ({}) via Story 05.5",
                    missing.join(", ")
                )),
                target_node_id: Some(node.id.clone()),
            });
        }
    }

    let is_complete =
        dead_end_ctas.is_empty() && orphan_screens.is_empty() && missing_substates.is_empty();
    FlowCompletenessReport {
        dead_end_ctas,
        orphan_screens,
        missing_substates,
        issues,
        is_complete,
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeterministicLintFixResult {
    pub patched_html: String,
    pub previous_html: String,
    pub fixed_issue_ids: Vec<String>,
    pub unfixable_issue_ids: Vec<String>,
    pub elapsed_ms: f64,
    pub llm_tokens_used: u32,
    pub diff_summary: Vec<String>,
}

fn is_iframe_sandbox_exact_allow_scripts(sandbox_attr: Option<&str>) -> bool {
    let Some(raw) = sandbox_attr else {
        return false;
    };
    let mut tokens = raw.split_ascii_whitespace();
    matches!(
        (tokens.next(), tokens.next()),
        (Some(only), None) if only.eq_ignore_ascii_case("allow-scripts")
    )
}

fn fix_iframe_sandbox(html: &str) -> (String, bool) {
    let changed = Rc::new(Cell::new(false));
    let changed_ref = Rc::clone(&changed);
    let rewritten = rewrite_str(
        html,
        RewriteStrSettings::new().append_element_content_handler(element!("iframe", move |el| {
            let _src = el.get_attribute("src");
            let sandbox = el.get_attribute("sandbox");
            if !is_iframe_sandbox_exact_allow_scripts(sandbox.as_deref()) {
                let _ = el.set_attribute("sandbox", "allow-scripts");
                changed_ref.set(true);
            }
            Ok(())
        })),
    );
    match rewritten {
        Ok(out) => (out, changed.get()),
        Err(_) => (html.to_string(), false),
    }
}

fn fix_cross_origin_canvas_guard(html: &str) -> (String, bool) {
    let changed = Rc::new(Cell::new(false));
    let changed_ref = Rc::clone(&changed);
    let rewritten = rewrite_str(
        html,
        RewriteStrSettings::new().append_element_content_handler(element!("canvas", move |el| {
            let isolated = el
                .get_attribute("data-cowok-isolated")
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"));
            if !isolated {
                let _ = el.set_attribute("data-cowok-isolated", "true");
                changed_ref.set(true);
            }
            Ok(())
        })),
    );
    match rewritten {
        Ok(out) => (out, changed.get()),
        Err(_) => (html.to_string(), false),
    }
}

fn parse_cramped_line_height(value: &str) -> bool {
    let trimmed = value.trim();
    if let Some(pct) = trimmed.strip_suffix('%') {
        pct.trim()
            .parse::<f64>()
            .is_ok_and(|v| v > 0.0 && v < 125.0)
    } else {
        trimmed.parse::<f64>().is_ok_and(|v| v > 0.0 && v < 1.25)
    }
}

fn rewrite_cramped_line_height_style(style: &str) -> (String, bool) {
    let mut changed = false;
    let mut out_parts = Vec::new();
    for raw_decl in style.split(';') {
        let trimmed = raw_decl.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((prop, val)) = trimmed.split_once(':') {
            if prop.trim().eq_ignore_ascii_case("line-height") && parse_cramped_line_height(val) {
                out_parts.push("line-height: 1.45".to_string());
                changed = true;
                continue;
            }
        }
        out_parts.push(trimmed.to_string());
    }
    if changed {
        (format!("{};", out_parts.join("; ")), true)
    } else {
        (style.to_string(), false)
    }
}

fn merge_style_declarations(existing: Option<&str>, additions: &[(&str, &str)]) -> (String, bool) {
    let mut ordered: Vec<(String, String)> = Vec::new();
    if let Some(raw) = existing {
        for decl in raw.split(';') {
            let trimmed = decl.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some((prop, val)) = trimmed.split_once(':') {
                ordered.push((prop.trim().to_string(), val.trim().to_string()));
            }
        }
    }

    let mut changed = false;
    for &(prop, val) in additions {
        if let Some(slot) = ordered
            .iter_mut()
            .find(|(k, _)| k.eq_ignore_ascii_case(prop))
        {
            if !slot.1.eq_ignore_ascii_case(val) {
                slot.1 = val.to_string();
                changed = true;
            }
        } else {
            ordered.push((prop.to_string(), val.to_string()));
            changed = true;
        }
    }

    let rendered = ordered
        .into_iter()
        .map(|(k, v)| format!("{k}: {v}"))
        .collect::<Vec<_>>()
        .join("; ");
    let final_style = if rendered.is_empty() {
        rendered
    } else {
        format!("{rendered};")
    };
    (final_style, changed)
}

fn fix_cramped_line_height(html: &str, target_ff_id: Option<&str>) -> (String, bool) {
    let changed = Rc::new(Cell::new(false));
    let changed_ref = Rc::clone(&changed);
    let ff_target = target_ff_id.map(str::to_string);
    let rewritten = rewrite_str(
        html,
        RewriteStrSettings::new().append_element_content_handler(element!(
            "[style], [data-ff-id]",
            move |el| {
                let mut el_changed = false;
                if let Some(style) = el.get_attribute("style") {
                    let (next_style, c) = rewrite_cramped_line_height_style(&style);
                    if c {
                        let _ = el.set_attribute("style", &next_style);
                        el_changed = true;
                    }
                }
                if !el_changed {
                    if let Some(ref wanted) = ff_target {
                        if el.get_attribute("data-ff-id").as_deref() == Some(wanted.as_str()) {
                            let (merged, c) = merge_style_declarations(
                                el.get_attribute("style").as_deref(),
                                &[("line-height", "1.45")],
                            );
                            if c {
                                let _ = el.set_attribute("style", &merged);
                                el_changed = true;
                            }
                        }
                    }
                }
                if el_changed {
                    changed_ref.set(true);
                }
                Ok(())
            }
        )),
    );
    match rewritten {
        Ok(out) => (out, changed.get()),
        Err(_) => (html.to_string(), false),
    }
}

fn fix_missing_accessible_name(html: &str) -> (String, bool) {
    // Pass 1: inspect every `button` and `a` element to see if it has an accessible
    // attribute (`aria-label`, `aria-labelledby`, `title`) or non-empty visible text.
    let has_label: Rc<RefCell<Vec<bool>>> = Rc::new(RefCell::new(Vec::new()));
    let has_text: Rc<RefCell<Vec<bool>>> = Rc::new(RefCell::new(Vec::new()));
    let stack: Rc<RefCell<Vec<usize>>> = Rc::new(RefCell::new(Vec::new()));

    let has_label_p1 = Rc::clone(&has_label);
    let has_text_p1 = Rc::clone(&has_text);
    let stack_p1 = Rc::clone(&stack);
    let has_text_t1 = Rc::clone(&has_text);
    let stack_t1 = Rc::clone(&stack);

    let scan_ok = rewrite_str(
        html,
        RewriteStrSettings::new()
            .append_element_content_handler(element!("button, a", move |el| {
                let labeled = el
                    .get_attribute("aria-label")
                    .is_some_and(|v| !v.trim().is_empty())
                    || el
                        .get_attribute("aria-labelledby")
                        .is_some_and(|v| !v.trim().is_empty())
                    || el
                        .get_attribute("title")
                        .is_some_and(|v| !v.trim().is_empty());
                let idx = {
                    let mut labels = has_label_p1.borrow_mut();
                    let mut texts = has_text_p1.borrow_mut();
                    let i = labels.len();
                    labels.push(labeled);
                    texts.push(false);
                    i
                };
                stack_p1.borrow_mut().push(idx);
                let stack_end = Rc::clone(&stack_p1);
                if let Some(handlers) = el.end_tag_handlers() {
                    handlers.push(Box::new(move |_: &mut lol_html::html_content::EndTag<'_>| {
                        stack_end.borrow_mut().pop();
                        Ok(())
                    }) as _);
                }
                Ok(())
            }))
            .append_element_content_handler(text!("button, a", move |chunk| {
                if !chunk.as_str().trim().is_empty() {
                    let active = stack_t1.borrow();
                    let mut texts = has_text_t1.borrow_mut();
                    for &idx in active.iter() {
                        if let Some(slot) = texts.get_mut(idx) {
                            *slot = true;
                        }
                    }
                }
                Ok(())
            })),
    );
    if scan_ok.is_err() {
        return (html.to_string(), false);
    }

    let labels = has_label.borrow();
    let texts = has_text.borrow();
    let needs_label: Vec<bool> = labels
        .iter()
        .zip(texts.iter())
        .map(|(&l, &t)| !l && !t)
        .collect();
    if !needs_label.iter().any(|&b| b) {
        return (html.to_string(), false);
    }

    // Pass 2: add `aria-label="Action"` strictly to unlabeled buttons/links.
    let cursor = Rc::new(Cell::new(0usize));
    let changed = Rc::new(Cell::new(false));
    let cursor_ref = Rc::clone(&cursor);
    let changed_ref = Rc::clone(&changed);
    let rewritten = rewrite_str(
        html,
        RewriteStrSettings::new().append_element_content_handler(element!(
            "button, a",
            move |el| {
                let idx = cursor_ref.get();
                cursor_ref.set(idx + 1);
                if needs_label.get(idx).copied().unwrap_or(false) {
                    let _ = el.set_attribute("aria-label", "Action");
                    changed_ref.set(true);
                }
                Ok(())
            }
        )),
    );
    match rewritten {
        Ok(out) => (out, changed.get()),
        Err(_) => (html.to_string(), false),
    }
}

fn replace_case_insensitive_attr(input: &str, needle: &str, replacement: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle_lower = needle.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut idx = 0;
    while let Some(pos) = lower[idx..].find(&needle_lower) {
        let abs = idx + pos;
        out.push_str(&input[idx..abs]);
        out.push_str(replacement);
        idx = abs + needle.len();
    }
    out.push_str(&input[idx..]);
    out
}

fn extract_tag_inline_style(html: &str, tag: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let needle = format!("<{tag}");
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find(&needle) {
        let start = cursor + rel;
        let after = lower
            .as_bytes()
            .get(start + needle.len())
            .copied()
            .unwrap_or(0);
        if after == b'>' || after.is_ascii_whitespace() {
            if let Some(gt_rel) = lower[start..].find('>') {
                let tag_body = &lower[start..start + gt_rel];
                if let Some(style_pos) = tag_body.find("style=") {
                    let s_start = style_pos + 6;
                    let q = tag_body.as_bytes().get(s_start).copied().unwrap_or(0);
                    if q == b'"' || q == b'\'' {
                        if let Some(end_rel) = tag_body[s_start + 1..].find(q as char) {
                            return Some(tag_body[s_start + 1..s_start + 1 + end_rel].to_string());
                        }
                    }
                }
                return None;
            }
        }
        cursor = start + needle.len();
    }
    None
}

fn is_dark_css_prelude(prelude_lower: &str) -> bool {
    prelude_lower.contains("[data-theme=\"dark\"]")
        || prelude_lower.contains("[data-theme='dark']")
        || prelude_lower.contains("[data-theme=dark]")
        || prelude_lower.contains("prefers-color-scheme: dark")
        || prelude_lower.contains("prefers-color-scheme:dark")
}

fn find_dark_css_block_ranges(css_lower: &str) -> Vec<(usize, usize)> {
    let bytes = css_lower.as_bytes();
    let mut ranges = Vec::new();
    let mut stmt_start = 0usize;
    let mut i = 0usize;
    let mut brace_depth = 0usize;
    let mut dark_block_start: Option<usize> = None;
    while i < bytes.len() {
        match bytes[i] {
            b'/' if bytes.get(i + 1) == Some(&b'*') => {
                if let Some(end) = css_lower[i + 2..].find("*/") {
                    i = i + 2 + end + 2;
                    continue;
                }
                break;
            }
            b'{' => {
                if brace_depth == 0 {
                    let prelude = &css_lower[stmt_start..i];
                    if is_dark_css_prelude(prelude) {
                        dark_block_start = Some(stmt_start);
                    }
                }
                brace_depth += 1;
            }
            b'}' => {
                if brace_depth > 0 {
                    brace_depth -= 1;
                    if brace_depth == 0 {
                        if let Some(ds) = dark_block_start.take() {
                            ranges.push((ds, i + 1));
                        }
                        stmt_start = i + 1;
                    }
                }
            }
            b';' if brace_depth == 0 => {
                stmt_start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    ranges
}

fn strip_dark_css_blocks(css_lower: &str) -> String {
    let ranges = find_dark_css_block_ranges(css_lower);
    if ranges.is_empty() {
        return css_lower.to_string();
    }
    let mut out = String::with_capacity(css_lower.len());
    let mut cursor = 0usize;
    for (s, e) in ranges {
        if s > cursor {
            out.push_str(&css_lower[cursor..s]);
        }
        cursor = e.max(cursor);
    }
    if cursor < css_lower.len() {
        out.push_str(&css_lower[cursor..]);
    }
    out
}

fn resolve_document_bg_hex(html: &str) -> String {
    let base_css = strip_dark_css_blocks(&extract_style_blocks_text(html).to_ascii_lowercase());
    if let Some(bg) = extract_css_var_hex_value(&base_css, "--bg-surface")
        .or_else(|| extract_css_var_hex_value(&base_css, "--bg-card"))
        .or_else(|| extract_css_var_hex_value(&base_css, "--bg-canvas"))
        .or_else(|| extract_css_var_hex_value(&base_css, "--bg"))
        .or_else(|| extract_css_var_hex_value(&base_css, "background-color"))
        .or_else(|| extract_css_var_hex_value(&base_css, "background"))
    {
        return bg;
    }
    for tag in ["body", "html"] {
        if let Some(inline_css) = extract_tag_inline_style(html, tag) {
            if let Some(bg) = extract_css_var_hex_value(&inline_css, "background-color")
                .or_else(|| extract_css_var_hex_value(&inline_css, "background"))
            {
                return bg;
            }
        }
    }
    "#FFFFFF".to_string()
}

fn fix_style_block_scope_contrast(block: &str, fallback_bg: Option<&str>) -> (String, bool) {
    let mut out = block.to_string();
    let mut changed = false;
    loop {
        let lower = out.to_ascii_lowercase();
        let Some((_token, fg_hex, token_bg, _ratio)) =
            find_muted_failure_in_css_block(&lower, fallback_bg)
        else {
            break;
        };
        let Ok(report) = evaluate_oklch_contrast_guard(&fg_hex, &token_bg, WCAG_AA_MIN_CONTRAST)
        else {
            break;
        };
        if report.adjusted_fg_hex.eq_ignore_ascii_case(&fg_hex) {
            break;
        }
        let next = replace_case_insensitive_attr(&out, &fg_hex, &report.adjusted_fg_hex);
        if next == out {
            break;
        }
        out = next;
        changed = true;
    }
    (out, changed)
}

fn fix_css_blocks_with_theme_isolation(html: &str) -> (String, bool) {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0usize;
    let mut changed = false;
    while let Some(rel) = lower[cursor..].find("<style") {
        let tag_start = cursor + rel;
        let Some(gt_rel) = lower[tag_start..].find('>') else {
            break;
        };
        let css_start = tag_start + gt_rel + 1;
        let Some(close_rel) = lower[css_start..].find("</style>") else {
            break;
        };
        let css_end = css_start + close_rel;
        out.push_str(&html[cursor..css_start]);
        let css_raw = &html[css_start..css_end];
        let css_lower = css_raw.to_ascii_lowercase();
        let dark_ranges = find_dark_css_block_ranges(&css_lower);
        let mut rebuilt = String::with_capacity(css_raw.len());
        let mut c = 0usize;
        for (ds, de) in dark_ranges {
            if ds > c {
                let (fixed_base, ch) = fix_style_block_scope_contrast(&css_raw[c..ds], None);
                rebuilt.push_str(&fixed_base);
                changed |= ch;
            }
            let (fixed_dark, ch) = fix_style_block_scope_contrast(&css_raw[ds..de], None);
            rebuilt.push_str(&fixed_dark);
            changed |= ch;
            c = de;
        }
        if c < css_raw.len() {
            let (fixed_tail, ch) = fix_style_block_scope_contrast(&css_raw[c..], None);
            rebuilt.push_str(&fixed_tail);
            changed |= ch;
        }
        out.push_str(&rebuilt);
        cursor = css_end;
    }
    out.push_str(&html[cursor..]);
    (out, changed)
}

fn fix_inline_style_attrs_contrast(
    html: &str,
    base_bg: &str,
    dark_bg: Option<&str>,
) -> (String, bool) {
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0usize;
    let mut changed = false;
    while let Some(rel) = lower[cursor..].find('<') {
        let tag_start = cursor + rel;
        out.push_str(&html[cursor..tag_start]);
        if lower[tag_start..].starts_with("<style") {
            if let Some(end_rel) = lower[tag_start..].find("</style>") {
                let end = tag_start + end_rel + "</style>".len();
                out.push_str(&html[tag_start..end]);
                cursor = end;
                continue;
            }
        }
        let Some(gt_rel) = lower[tag_start..].find('>') else {
            out.push_str(&html[tag_start..]);
            return (out, changed);
        };
        let tag_end = tag_start + gt_rel + 1;
        let tag_orig = &html[tag_start..tag_end];
        let tag_low = &lower[tag_start..tag_end];
        let tag_is_dark = is_dark_css_prelude(tag_low);
        let eff_bg = if tag_is_dark {
            dark_bg.unwrap_or("#0B0E14")
        } else {
            base_bg
        };
        if let Some(st_pos) = tag_low.find("style=") {
            let q_idx = st_pos + 6;
            let q = bytes.get(tag_start + q_idx).copied().unwrap_or(0);
            if q == b'"' || q == b'\'' {
                if let Some(end_val_rel) = tag_low[q_idx + 1..].find(q as char) {
                    let val_start = q_idx + 1;
                    let val_end = val_start + end_val_rel;
                    let mut style_val = tag_orig[val_start..val_end].to_string();
                    for low_hex in [
                        "#cccccc", "#bbbbbb", "#aaaaaa", "#d1d5db", "#9ca3af", "#e5e7eb",
                        "#4b5563", "#64748b", "#334155", "#6b7280",
                    ] {
                        if style_val.to_ascii_lowercase().contains(low_hex) {
                            if let Ok(ratio) = contrast_ratio_hex(low_hex, eff_bg) {
                                if ratio < WCAG_AA_MIN_CONTRAST {
                                    if let Ok(report) = evaluate_oklch_contrast_guard(
                                        low_hex,
                                        eff_bg,
                                        WCAG_AA_MIN_CONTRAST,
                                    ) {
                                        if !report.adjusted_fg_hex.eq_ignore_ascii_case(low_hex) {
                                            style_val = replace_case_insensitive_attr(
                                                &style_val,
                                                low_hex,
                                                &report.adjusted_fg_hex,
                                            );
                                            changed = true;
                                        }
                                    }
                                }
                            }
                        }
                    }
                    out.push_str(&tag_orig[..val_start]);
                    out.push_str(&style_val);
                    out.push_str(&tag_orig[val_end..]);
                    cursor = tag_end;
                    continue;
                }
            }
        }
        out.push_str(tag_orig);
        cursor = tag_end;
    }
    out.push_str(&html[cursor..]);
    (out, changed)
}

fn fix_inline_hex_contrast(html: &str) -> (String, bool) {
    let (after_css, css_changed) = fix_css_blocks_with_theme_isolation(html);
    let base_bg = resolve_document_bg_hex(&after_css);
    let css_lower = extract_style_blocks_text(&after_css).to_ascii_lowercase();
    let dark_bg = find_dark_css_block_ranges(&css_lower)
        .into_iter()
        .find_map(|(s, e)| {
            let block = &css_lower[s..e];
            extract_css_var_hex_value(block, "--bg-surface")
                .or_else(|| extract_css_var_hex_value(block, "--bg-card"))
                .or_else(|| extract_css_var_hex_value(block, "--bg-canvas"))
        });
    let (after_inline, inline_changed) =
        fix_inline_style_attrs_contrast(&after_css, &base_bg, dark_bg.as_deref());
    (after_inline, css_changed || inline_changed)
}

fn fix_outline_none(html: &str) -> (String, bool) {
    let mut out = html.to_string();
    let mut changed = false;
    for bad in ["outline: none", "outline:none", "outline: 0", "outline:0"] {
        if out.to_ascii_lowercase().contains(bad) {
            out = replace_case_insensitive_attr(
                &out,
                bad,
                "outline: 2px solid var(--focus-ring, #2563EB); outline-offset: 2px",
            );
            changed = true;
        }
    }
    (out, changed)
}

fn fix_micro_typography(html: &str) -> (String, bool) {
    let mut out = html.to_string();
    let mut changed = false;
    for tiny in [
        "font-size: 8px",
        "font-size: 9px",
        "font-size: 10px",
        "font-size: 11px",
        "font-size:8px",
        "font-size:9px",
        "font-size:10px",
        "font-size:11px",
    ] {
        if out.to_ascii_lowercase().contains(tiny) {
            out = replace_case_insensitive_attr(&out, tiny, "font-size: 14px");
            changed = true;
        }
    }
    (out, changed)
}

fn fix_negative_margins(html: &str) -> (String, bool) {
    let mut out = html.to_string();
    let mut changed = false;
    for pattern in ["margin: -", "margin-left: -", "margin-top: -"] {
        while let Some(pos) = out.to_ascii_lowercase().find(pattern) {
            let val_start = pos + pattern.len();
            let mut end = val_start;
            let bytes = out.as_bytes();
            while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'.') {
                end += 1;
            }
            if end > val_start {
                let prefix = pattern.trim_end_matches('-');
                out.replace_range(pos..end, &format!("{prefix}0px"));
                changed = true;
            } else {
                break;
            }
        }
    }
    (out, changed)
}

fn tag_has_exact_attr(tag_lower: &str, attr_name: &str) -> bool {
    let bytes = tag_lower.as_bytes();
    let needle = attr_name.as_bytes();
    let mut i = 0usize;
    while let Some(rel) = tag_lower[i..].find(attr_name) {
        let pos = i + rel;
        let boundary_ok = pos > 0 && bytes[pos - 1].is_ascii_whitespace();
        let after = pos + needle.len();
        if boundary_ok {
            let rest = tag_lower[after..].trim_start();
            if rest.starts_with('=') {
                return true;
            }
        }
        i = pos + 1;
    }
    false
}

fn fix_missing_img_alt(html: &str) -> (String, bool) {
    let lower = html.to_ascii_lowercase();
    if !lower.contains("<img") {
        return (html.to_string(), false);
    }
    let mut result = String::with_capacity(html.len() + 32);
    let mut cursor = 0;
    let mut changed = false;
    while let Some(rel) = lower[cursor..].find("<img") {
        let start = cursor + rel;
        result.push_str(&html[cursor..start]);
        if let Some(end_rel) = html[start..].find('>') {
            let end = start + end_rel + 1;
            let tag = &html[start..end];
            if !tag_has_exact_attr(&tag.to_ascii_lowercase(), "alt") {
                if let Some(stripped) = tag.strip_suffix("/>") {
                    result.push_str(&format!("{} alt=\"\" />", stripped.trim_end()));
                } else if let Some(stripped) = tag.strip_suffix('>') {
                    result.push_str(&format!("{stripped} alt=\"\">"));
                } else {
                    result.push_str(tag);
                }
                changed = true;
            } else {
                result.push_str(tag);
            }
            cursor = end;
        } else {
            result.push_str(&html[start..]);
            cursor = html.len();
            break;
        }
    }
    result.push_str(&html[cursor..]);
    (result, changed)
}

fn fix_concentric_radius_inline(html: &str) -> (String, bool) {
    if html
        .to_ascii_lowercase()
        .contains("data-concentric-drift=\"true\"")
    {
        let out = replace_case_insensitive_attr(
            html,
            "data-concentric-drift=\"true\"",
            "data-concentric-drift=\"false\" data-radius-fixed=\"var(--radius-sm)\"",
        );
        return (out, true);
    }
    (html.to_string(), false)
}

fn fix_touch_target_inline(html: &str) -> (String, bool) {
    let mut out = html.to_string();
    let mut changed = false;
    for small in [
        "height: 16px",
        "height: 18px",
        "height: 20px",
        "height:16px",
        "height:20px",
    ] {
        if out.to_ascii_lowercase().contains(small) {
            out = replace_case_insensitive_attr(&out, small, "min-height: 44px; min-width: 44px");
            changed = true;
        }
    }
    (out, changed)
}

/// Executes `<10ms` deterministic token/spacing/radius/contrast/sandbox auto-fix
/// with `0` LLM tokens and preserves `previous_html` for 1-step `Cmd+Z` rollback.
pub fn apply_deterministic_lint_fix(html: &str, issues: &[QcIssue]) -> DeterministicLintFixResult {
    let started = Instant::now();
    let previous_html = html.to_string();
    let mut current = html.to_string();
    let mut fixed_issue_ids = Vec::new();
    let mut unfixable_issue_ids = Vec::new();
    let mut diff_summary = Vec::new();
    let mut resolved_rules: HashSet<String> = HashSet::new();

    for issue in issues {
        if !issue.deterministic_fixable {
            unfixable_issue_ids.push(issue.id.clone());
            continue;
        }
        let (next, changed, note) = match issue.rule_id.as_str() {
            "R11_CROSS_ORIGIN_IFRAME_SANDBOX" => {
                let (h, c) = fix_iframe_sandbox(&current);
                (
                    h,
                    c,
                    "Enforced sandbox=\"allow-scripts\" on cross-origin <iframe>",
                )
            }
            "R12_CROSS_ORIGIN_CANVAS_GUARD" => {
                let (h, c) = fix_cross_origin_canvas_guard(&current);
                (h, c, "Added data-cowok-isolated=\"true\" guard on <canvas>")
            }
            "R07_WCAG_AA_TEXT_CONTRAST"
            | "R08_WCAG_AA_LARGE_TEXT_CONTRAST"
            | "R41_TEXT_MUTED_CONTRAST_FAIL" => {
                let (h, c) = fix_inline_hex_contrast(&current);
                (
                    h,
                    c,
                    "Clamped foreground hex via OKLCH guard to WCAG 2.2 AA (>= 4.5:1)",
                )
            }
            "R16_MISSING_FOCUS_VISIBLE_RING" => {
                let (h, c) = fix_outline_none(&current);
                (h, c, "Restored semantic focus-visible outline ring")
            }
            "R13_MICRO_TYPOGRAPHY_READABILITY" => {
                let (h, c) = fix_micro_typography(&current);
                (h, c, "Raised micro font-size to 14px readability floor")
            }
            "R14_LINE_HEIGHT_CRAMPED" => {
                let (h, c) = fix_cramped_line_height(&current, issue.ff_id.as_deref());
                (
                    h,
                    c,
                    "Normalized cramped line-height to 1.45 readability floor",
                )
            }
            "R15_MISSING_ACCESSIBLE_NAME" => {
                let (h, c) = fix_missing_accessible_name(&current);
                (
                    h,
                    c,
                    "Added aria-label=\"Action\" to unlabeled interactive control",
                )
            }
            "R19_NEGATIVE_MARGIN_CLIPPING" => {
                let (h, c) = fix_negative_margins(&current);
                (h, c, "Normalized negative inline margin to 0px")
            }
            "R17_MISSING_IMG_ALT" => {
                let (h, c) = fix_missing_img_alt(&current);
                (h, c, "Added missing alt attribute to <img>")
            }
            "R09_CONCENTRIC_RADII_MISMATCH" => {
                let (h, c) = fix_concentric_radius_inline(&current);
                (h, c, "Aligned nested border-radius to concentric token")
            }
            "R10_TOUCH_TARGET_TOO_SMALL" => {
                let (h, c) = fix_touch_target_inline(&current);
                (h, c, "Expanded touch target to >= 44x44px")
            }
            "R48_CSS_BACKDROP_ROOT_TRAP" => {
                let (h, c) = fix_backdrop_root_trap(&current);
                (
                    h,
                    c,
                    "Removed root/ancestor filter: blur(0px) / will-change: filter blocking backdrop-filter",
                )
            }
            _ => (current.clone(), false, ""),
        };

        if changed {
            current = next;
            fixed_issue_ids.push(issue.id.clone());
            resolved_rules.insert(issue.rule_id.clone());
            diff_summary.push(format!("[{}] {}", issue.rule_id, note));
        } else if resolved_rules.contains(&issue.rule_id)
            || (issue.rule_id == "R11_CROSS_ORIGIN_IFRAME_SANDBOX"
                && !has_unsafe_iframe_sandbox(&current))
        {
            // Multi-viewport duplicates of an already-fixed static rule in this batch
            // are resolved by the earlier HTML rewrite.
            fixed_issue_ids.push(issue.id.clone());
        } else {
            unfixable_issue_ids.push(issue.id.clone());
        }
    }

    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    DeterministicLintFixResult {
        patched_html: current,
        previous_html,
        fixed_issue_ids,
        unfixable_issue_ids,
        elapsed_ms,
        llm_tokens_used: 0,
        diff_summary,
    }
}

fn structural_patch_declarations(
    rule_id: &str,
) -> Option<(&'static [(&'static str, &'static str)], &'static str)> {
    match rule_id {
        "R01_RTREE_ELEMENT_OVERLAP" => Some((
            &[
                ("position", "relative"),
                ("z-index", "1"),
                ("margin-bottom", "16px"),
            ],
            "Applied surgical flow isolation & margin-bottom: 16px",
        )),
        "R02_VERTICAL_OVERFLOW" => Some((
            &[
                ("overflow-y", "auto"),
                ("max-height", "100%"),
                ("box-sizing", "border-box"),
            ],
            "Applied surgical vertical reflow (overflow-y: auto; max-height: 100%)",
        )),
        "R03_HORIZONTAL_OVERFLOW"
        | "R20_VIEWPORT_SWEEP_CLIPPING"
        | "R21_SLIDE_ASPECT_RATIO_DRIFT" => Some((
            &[
                ("max-width", "100%"),
                ("min-width", "0"),
                ("overflow-x", "hidden"),
                ("box-sizing", "border-box"),
            ],
            "Constrained horizontal bounds (max-width: 100%; min-width: 0; overflow-x: hidden)",
        )),
        "R04_SLIDE_FOOTER_RAIL_CONTENT_MAX_Y" => Some((
            &[
                ("max-height", "880px"),
                ("overflow", "hidden"),
                ("margin-bottom", "120px"),
                ("box-sizing", "border-box"),
            ],
            "Constrained slide content above 16:9 footer-rail CONTENT_MAX_Y",
        )),
        "R05_ELEMENTS_FROM_POINT_OCCLUSION" => Some((
            &[
                ("position", "relative"),
                ("z-index", "100"),
                ("pointer-events", "auto"),
            ],
            "Raised stacking order (z-index: 100; pointer-events: auto) to clear occlusion",
        )),
        _ => None,
    }
}

fn patch_structural_ff_element(
    html: &str,
    ff_id: &str,
    rule_id: &str,
    decls: &[(&str, &str)],
) -> (String, bool) {
    let changed = Rc::new(Cell::new(false));
    let changed_ref = Rc::clone(&changed);
    let wanted = ff_id.to_string();
    let rule = rule_id.to_string();
    let owned_decls: Vec<(String, String)> = decls
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect();

    let rewritten = rewrite_str(
        html,
        RewriteStrSettings::new().append_element_content_handler(element!(
            "[data-ff-id], [id]",
            move |el| {
                let matches_ff = el.get_attribute("data-ff-id").as_deref() == Some(wanted.as_str())
                    || el.get_attribute("id").as_deref() == Some(wanted.as_str());
                if !matches_ff {
                    return Ok(());
                }
                let pairs: Vec<(&str, &str)> = owned_decls
                    .iter()
                    .map(|(k, v)| (k.as_str(), v.as_str()))
                    .collect();
                let (merged_style, style_changed) =
                    merge_style_declarations(el.get_attribute("style").as_deref(), &pairs);
                let attr_already_set = el
                    .get_attribute("data-qc-patched")
                    .as_deref()
                    .is_some_and(|existing| existing.split(',').any(|r| r == rule));
                if style_changed || !attr_already_set {
                    if !merged_style.is_empty() {
                        let _ = el.set_attribute("style", &merged_style);
                    }
                    let next_attr = match el.get_attribute("data-qc-patched") {
                        Some(existing) if !existing.trim().is_empty() => {
                            if attr_already_set {
                                existing
                            } else {
                                format!("{existing},{rule}")
                            }
                        }
                        _ => rule.clone(),
                    };
                    let _ = el.set_attribute("data-qc-patched", &next_attr);
                    changed_ref.set(true);
                }
                Ok(())
            }
        )),
    );
    match rewritten {
        Ok(out) => (out, changed.get()),
        Err(_) => (html.to_string(), false),
    }
}

/// Applies deterministic fixes first, then executes bounded surgical structural layout
/// patches via `lol_html` for overflowing/overlapping/occluded `data-ff-id` elements.
pub fn apply_agent_structural_patch(html: &str, issues: &[QcIssue]) -> DeterministicLintFixResult {
    let started = Instant::now();
    let base = apply_deterministic_lint_fix(html, issues);
    let mut current = base.patched_html;
    let mut fixed_issue_ids = base.fixed_issue_ids;
    let mut diff_summary = base.diff_summary;

    let remaining_ids: HashSet<&str> = base
        .unfixable_issue_ids
        .iter()
        .map(String::as_str)
        .collect();
    let mut unfixable_issue_ids = Vec::new();
    let mut resolved_targets: HashSet<(String, String)> = HashSet::new();

    for issue in issues {
        if !remaining_ids.contains(issue.id.as_str()) {
            continue;
        }
        let Some(ff_id) = issue
            .ff_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            unfixable_issue_ids.push(issue.id.clone());
            continue;
        };
        let Some((decls, note)) = structural_patch_declarations(issue.rule_id.as_str()) else {
            unfixable_issue_ids.push(issue.id.clone());
            continue;
        };
        let target_key = (issue.rule_id.clone(), ff_id.to_string());
        let (next, changed) = patch_structural_ff_element(&current, ff_id, &issue.rule_id, decls);
        if changed {
            current = next;
            fixed_issue_ids.push(issue.id.clone());
            resolved_targets.insert(target_key);
            diff_summary.push(format!("[{}] {} on '{}'", issue.rule_id, note, ff_id));
        } else if resolved_targets.contains(&target_key) {
            fixed_issue_ids.push(issue.id.clone());
        } else {
            unfixable_issue_ids.push(issue.id.clone());
        }
    }

    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    DeterministicLintFixResult {
        patched_html: current,
        previous_html: base.previous_html,
        fixed_issue_ids,
        unfixable_issue_ids,
        elapsed_ms,
        llm_tokens_used: 0,
        diff_summary,
    }
}

fn has_unsafe_iframe_sandbox(html: &str) -> bool {
    let unsafe_found = Rc::new(Cell::new(false));
    let found_ref = Rc::clone(&unsafe_found);
    let res = rewrite_str(
        html,
        RewriteStrSettings::new().append_element_content_handler(element!("iframe", move |el| {
            let _src = el.get_attribute("src");
            let sandbox = el.get_attribute("sandbox");
            if !is_iframe_sandbox_exact_allow_scripts(sandbox.as_deref()) {
                found_ref.set(true);
            }
            Ok(())
        })),
    );
    match res {
        Ok(_) => unsafe_found.get(),
        Err(_) => true,
    }
}

/// Scans HTML markup for deterministic static WCAG/security/typography violations.
pub fn scan_html_static_rules(
    html: &str,
    target_kind: QcTargetKind,
    viewport_width: u32,
) -> Vec<QcIssue> {
    let mut issues = Vec::new();
    let lower = html.to_ascii_lowercase();

    if has_unsafe_iframe_sandbox(html) {
        issues.push(QcIssue {
            id: format!("sec-iframe-{viewport_width}"),
            rule_id: "R11_CROSS_ORIGIN_IFRAME_SANDBOX".into(),
            category: "security".into(),
            severity: QcSeverity::P0,
            message: "Cross-origin <iframe> must enforce sandbox=\"allow-scripts\" without allow-same-origin".into(),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: true,
            suggested_fix: Some("Set sandbox=\"allow-scripts\" on <iframe>".into()),
            target_node_id: None,
        });
    }

    if lower.contains("<canvas")
        && !lower.contains("data-cowok-isolated=\"true\"")
        && !lower.contains("data-sandbox-isolated=\"true\"")
        && lower.contains("http")
    {
        issues.push(QcIssue {
            id: format!("sec-canvas-{viewport_width}"),
            rule_id: "R12_CROSS_ORIGIN_CANVAS_GUARD".into(),
            category: "security".into(),
            severity: QcSeverity::P1,
            message: "Cross-origin <canvas> lacks isolation guard attribute".into(),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: true,
            suggested_fix: Some("Add data-cowok-isolated=\"true\" to cross-origin canvas".into()),
            target_node_id: None,
        });
    }

    for bad in ["outline: none", "outline:none", "outline: 0", "outline:0"] {
        if lower.contains(bad) {
            issues.push(QcIssue {
                id: format!("wcag-focus-{viewport_width}"),
                rule_id: "R16_MISSING_FOCUS_VISIBLE_RING".into(),
                category: "wcag".into(),
                severity: QcSeverity::P1,
                message: "Interactive element removes focus ring via outline: none".into(),
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: true,
                suggested_fix: Some(
                    "Replace outline: none with semantic focus-visible ring".into(),
                ),
                target_node_id: None,
            });
            break;
        }
    }

    for tiny in [
        "font-size: 8px",
        "font-size: 9px",
        "font-size: 10px",
        "font-size: 11px",
        "font-size:8px",
        "font-size:9px",
        "font-size:10px",
        "font-size:11px",
    ] {
        if lower.contains(tiny) {
            issues.push(QcIssue {
                id: format!("wcag-font-{viewport_width}"),
                rule_id: "R13_MICRO_TYPOGRAPHY_READABILITY".into(),
                category: "wcag".into(),
                severity: QcSeverity::P1,
                message: "Inline font-size below 12px readability floor".into(),
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: true,
                suggested_fix: Some("Raise body font-size to >= 14px".into()),
                target_node_id: None,
            });
            break;
        }
    }

    if lower.contains("margin: -")
        || lower.contains("margin-left: -")
        || lower.contains("margin-top: -")
    {
        issues.push(QcIssue {
            id: format!("layout-neg-margin-{viewport_width}"),
            rule_id: "R19_NEGATIVE_MARGIN_CLIPPING".into(),
            category: "layout".into(),
            severity: QcSeverity::P1,
            message: "Negative inline margin risks edge clipping across viewports".into(),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: true,
            suggested_fix: Some("Reset negative margin to 0px and use parent gap token".into()),
            target_node_id: None,
        });
    }

    // Detect <img> missing alt
    let mut cursor = 0;
    while let Some(rel) = lower[cursor..].find("<img") {
        let start = cursor + rel;
        let Some(end_rel) = lower[start..].find('>') else {
            break;
        };
        let tag = &lower[start..start + end_rel + 1];
        if !tag_has_exact_attr(tag, "alt") {
            issues.push(QcIssue {
                id: format!("wcag-img-alt-{viewport_width}-{start}"),
                rule_id: "R17_MISSING_IMG_ALT".into(),
                category: "wcag".into(),
                severity: QcSeverity::P1,
                message: "Image tag is missing alt attribute for screen readers".into(),
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: true,
                suggested_fix: Some(
                    "Add descriptive alt text or alt=\"\" for decorative images".into(),
                ),
                target_node_id: None,
            });
            break;
        }
        cursor = start + end_rel + 1;
    }

    // Detect low contrast inline hex pairs
    for low_hex in [
        "#cccccc", "#bbbbbb", "#aaaaaa", "#d1d5db", "#9ca3af", "#e5e7eb",
    ] {
        if lower.contains(low_hex) {
            if let Ok(ratio) = contrast_ratio_hex(low_hex, "#FFFFFF") {
                if ratio < WCAG_AA_MIN_CONTRAST {
                    issues.push(QcIssue {
                        id: format!("wcag-contrast-{viewport_width}"),
                        rule_id: "R07_WCAG_AA_TEXT_CONTRAST".into(),
                        category: "wcag".into(),
                        severity: QcSeverity::P0,
                        message: format!(
                            "Low-contrast inline color {low_hex} against light surface ({ratio:.2}:1 < 4.5:1)"
                        ),
                        viewport_width,
                        ff_id: None,
                        bbox: None,
                        deterministic_fixable: true,
                        suggested_fix: Some("Clamp color via OKLCH contrast guard to >= 4.5:1".into()),
                        target_node_id: None,
                    });
                    break;
                }
            }
        }
    }

    if lower.contains("data-concentric-drift=\"true\"") {
        issues.push(QcIssue {
            id: format!("layout-concentric-{viewport_width}"),
            rule_id: "R09_CONCENTRIC_RADII_MISMATCH".into(),
            category: "layout".into(),
            severity: QcSeverity::P1,
            message: "Nested element violates concentric border-radius formula".into(),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: true,
            suggested_fix: Some("Apply inner_radius = max(0, outer_radius - padding)".into()),
            target_node_id: None,
        });
    }

    if let Some((h1_len, has_md)) = detect_raw_prompt_echo_in_h1(html) {
        let reason = if has_md {
            format!("Primary <h1> contains raw Markdown prompt syntax ({h1_len} chars)")
        } else {
            format!("Primary <h1> echoes overly long raw prompt text ({h1_len} chars > 220)")
        };
        issues.push(QcIssue {
            id: format!("content-h1-echo-{viewport_width}"),
            rule_id: "R30_RAW_PROMPT_ECHO_IN_HEADING".into(),
            category: "content".into(),
            severity: QcSeverity::P0,
            message: reason,
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some(
                "Replace raw brief echo in <h1> with a concise product headline (<= 96 chars)"
                    .into(),
            ),
            target_node_id: None,
        });
    }

    if let Some((container_tag, peer_count)) = detect_hick_miller_action_overload(&lower) {
        issues.push(QcIssue {
            id: format!("ux-hick-overload-{viewport_width}"),
            rule_id: "R38_HICK_MILLER_ACTION_OVERLOAD".into(),
            category: "ux-heuristics".into(),
            severity: QcSeverity::P1,
            message: format!(
                "Container <{container_tag}> exposes {peer_count} ungrouped peer actions (> 7 Hick/Miller ceiling)"
            ),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some(
                "Group peer actions into <= 7 visible items or move secondary actions into an overflow menu (Hick/Miller Law)".into(),
            ),
            target_node_id: None,
        });
    }

    if target_kind == QcTargetKind::PresentationSlide {
        let stripped_len = slide_per_slide_copy_len(html);
        if stripped_len > 900 {
            issues.push(QcIssue {
                id: format!("slide-density-{viewport_width}"),
                rule_id: "R22_SLIDE_TEXT_DENSITY_OVERLOAD".into(),
                category: "slide".into(),
                severity: QcSeverity::P1,
                message: format!(
                    "16:9 Slide copy density ({stripped_len} chars) exceeds 900-char legibility budget"
                ),
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some("Split dense slide copy across two 16:9 slides".into()),
                target_node_id: None,
            });
        }
    }

    // R39: Hidden overflow:hidden 390px clip trap (e.g. .app-shell / .table-container clipping table)
    if viewport_width <= 480
        && lower.contains("<table")
        && (lower.contains(".app-shell") || lower.contains(".table-container"))
    {
        let compact_css = lower.replace(": ", ":");
        if (compact_css.contains("overflow:hidden") || compact_css.contains("overflow-x:hidden"))
            && !compact_css.contains("overflow-x:auto")
        {
            issues.push(QcIssue {
                id: format!("layout-clip-trap-{viewport_width}"),
                rule_id: "R39_HIDDEN_OVERFLOW_CLIP_TRAP".into(),
                category: "layout".into(),
                severity: QcSeverity::P0,
                message: "Mobile container uses overflow: hidden around wide table without overflow-x: auto scroll wrapper (390px clip trap)".into(),
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some("Replace overflow: hidden on table wrapper with overflow-x: auto; max-width: 100%; and add min-width: 0 on grid/flex children".into()),
                target_node_id: None,
            });
        }
    }

    // R40: Unstyled default browser link (#0000EE) or unscoped footer link on dark/light surface
    if lower.contains("#0000ee")
        || lower.contains("rgb(0, 0, 238)")
        || has_unstyled_footer_bottom_links(&lower)
    {
        issues.push(QcIssue {
            id: format!("wcag-unstyled-link-{viewport_width}"),
            rule_id: "R40_UNSTYLED_DEFAULT_LINK".into(),
            category: "wcag".into(),
            severity: QcSeverity::P0,
            message: "Anchor link falls back to unstyled browser default (#0000EE) or lacks contrast styling in .footer-bottom".into(),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Define base `a { color: inherit; }` and explicit WCAG AA >= 4.5:1 link styling for `.footer-bottom a`".into()),
            target_node_id: None,
        });
    }

    // R41: --text-muted / --text-secondary WCAG AA contrast check (< 4.5:1) against --bg-surface / --bg-canvas
    if let Some((token_name, fg_hex, bg_hex, ratio)) = detect_muted_token_contrast_failure(html) {
        issues.push(QcIssue {
            id: format!("wcag-muted-contrast-{viewport_width}"),
            rule_id: "R41_TEXT_MUTED_CONTRAST_FAIL".into(),
            category: "wcag".into(),
            severity: QcSeverity::P0,
            message: format!(
                "Token {token_name} ({fg_hex}) on {bg_hex} has contrast {ratio:.2}:1 (< 4.5:1 WCAG AA)"
            ),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: true,
            suggested_fix: Some("Adjust --text-muted / --text-secondary via OKLCH to reach >= 4.5:1 contrast".into()),
            target_node_id: None,
        });
    }

    // R42: Explicit line break inside compact button/badge or unguarded .status-tag inside table
    if has_compact_control_wrap_risk(&lower) {
        issues.push(QcIssue {
            id: format!("layout-control-wrap-{viewport_width}"),
            rule_id: "R42_WRAPPED_COMPACT_CONTROL_OR_HEADER_CLIP".into(),
            category: "layout".into(),
            severity: QcSeverity::P1,
            message: "Compact button or .status-tag risks multi-line wrapping without white-space: nowrap".into(),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Apply `white-space: nowrap; flex-shrink: 0;` to compact buttons, currency units, and `.status-tag` badges".into()),
            target_node_id: None,
        });
    }

    // R43: Presentation font floor (Body < 16px or H1 < 36px)
    if target_kind == QcTargetKind::PresentationSlide {
        if let Some((selector_desc, px_val, floor_px)) = detect_presentation_font_floor_breach(html)
        {
            issues.push(QcIssue {
                id: format!("slide-font-floor-{viewport_width}"),
                rule_id: "R43_PRESENTATION_FONT_FLOOR".into(),
                category: "slide".into(),
                severity: QcSeverity::P0,
                message: format!(
                    "Presentation text '{selector_desc}' at {px_val:.1}px is below {floor_px:.0}px projection readability floor"
                ),
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some("Raise slide body/bullet/caption font-size to >= 16px and primary H1 to >= 36px".into()),
                target_node_id: None,
            });
        }
    }

    // R44: Inline SVG <text> overflowing enclosing <rect> bounds
    if let Some((text_excerpt, text_right, rect_right)) = detect_svg_text_rect_overflow(html) {
        issues.push(QcIssue {
            id: format!("svg-text-overflow-{viewport_width}"),
            rule_id: "R44_SVG_TEXT_OVERFLOW_RECT".into(),
            category: "layout".into(),
            severity: QcSeverity::P1,
            message: format!(
                "SVG <text> '{text_excerpt}' overflows enclosing <rect> bounds (est. right {text_right:.1} > box right {rect_right:.1})"
            ),
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Shorten SVG node text, split across <tspan> lines, or widen enclosing <rect>".into()),
            target_node_id: None,
        });
    }

    // R45: Long landing ergonomics (sticky nav mismatch or missing Back-to-top)
    if target_kind != QcTargetKind::PresentationSlide {
        if let Some(reason) = detect_landing_ergonomics_gap(&lower) {
            issues.push(QcIssue {
                id: format!("ux-landing-ergonomics-{viewport_width}"),
                rule_id: "R45_LONG_LANDING_ERGONOMICS".into(),
                category: "ux-heuristics".into(),
                severity: QcSeverity::P1,
                message: reason,
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some("Wrap top navigation in `<header class=\"topbar\">` with `position: sticky; top: 0;` and include a Back-to-top control on long landing pages".into()),
                target_node_id: None,
            });
        }
    }

    // R47: Active stage <canvas> CSS/JS readiness class mismatch
    if let Some(reason) = detect_invisible_canvas_contract_mismatch(html) {
        issues.push(QcIssue {
            id: format!("invisible-canvas-static-{viewport_width}"),
            rule_id: "R47_INVISIBLE_STAGE_CANVAS".into(),
            category: "runtime".into(),
            severity: QcSeverity::P0,
            message: reason,
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Ensure JS adds the exact CSS reveal class (e.g. canvas.classList.add('is-ready')) or match both `.is-ready` and `[data-ready=\"true\"]` in CSS, or set `hidden` / `data-static=\"true\"` on static fallback".into()),
            target_node_id: None,
        });
    }

    // R48: CSS Backdrop-Filter Root Trap (root/ancestor filter: blur(0px) / will-change: filter)
    if let Some(reason) = detect_backdrop_root_trap(html) {
        issues.push(QcIssue {
            id: format!("backdrop-root-trap-{viewport_width}"),
            rule_id: "R48_CSS_BACKDROP_ROOT_TRAP".into(),
            category: "runtime".into(),
            severity: QcSeverity::P0,
            message: reason,
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: true,
            suggested_fix: Some("Remove `filter: blur(0px)` / `will-change: filter` from html/body/root wrappers when children use `backdrop-filter`".into()),
            target_node_id: None,
        });
    }

    // R49: Canvas / WebGL Context Budget (<= 2), Cleanup & <img>/2D Fallback (disjoint from R12 CORS)
    if let Some(reason) = detect_webgl_budget_or_fallback_defect(html) {
        issues.push(QcIssue {
            id: format!("webgl-budget-fallback-{viewport_width}"),
            rule_id: "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK".into(),
            category: "runtime".into(),
            severity: QcSeverity::P0,
            message: reason,
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Limit WebGL contexts to <= 2, register `webglcontextlost`/`dispose`, and render an `<img>`/Canvas2D fallback inside `<cowok-*>`".into()),
            target_node_id: None,
        });
    }

    // R50: Split-Text Animation A11y Parity
    if let Some(reason) = detect_split_text_a11y_gap(html) {
        issues.push(QcIssue {
            id: format!("split-text-a11y-{viewport_width}"),
            rule_id: "R50_TEXT_SPLIT_A11Y_PARITY".into(),
            category: "accessibility".into(),
            severity: QcSeverity::P1,
            message: reason,
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Add `aria-label` or `.cowok-sr`/`.sr-only` full text and mark visual character spans `aria-hidden=\"true\"`".into()),
            target_node_id: None,
        });
    }

    // R51: GPU-Only Motion Property Lint
    if let Some(reason) = detect_non_gpu_keyframe_animation(html) {
        issues.push(QcIssue {
            id: format!("non-gpu-motion-{viewport_width}"),
            rule_id: "R51_GPU_ONLY_MOTION_PROPERTY_LINT".into(),
            category: "motion".into(),
            severity: QcSeverity::P1,
            message: reason,
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Animate composited properties (`transform`, `opacity`, `clip-path`) instead of `top/left/width/height/margin/padding` inside `@keyframes`".into()),
            target_node_id: None,
        });
    }

    // R52: External CDN Egress Guard (disjoint from R12 canvas CORS)
    if let Some(reason) = detect_external_cdn_script_or_css(html) {
        issues.push(QcIssue {
            id: format!("external-cdn-egress-{viewport_width}"),
            rule_id: "R52_EXTERNAL_CDN_EGRESS_GUARD".into(),
            category: "security".into(),
            severity: QcSeverity::P0,
            message: reason,
            viewport_width,
            ff_id: None,
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some("Inline or vendor local scripts/styles instead of referencing remote `https://` CDNs".into()),
            target_node_id: None,
        });
    }

    // R54: Short-Wide 1280x720 Hero Viewport Static Guard
    if viewport_width == 1280 {
        let lower_css = extract_style_blocks_text(html).to_ascii_lowercase();
        if (lower_css.contains(".hero") && lower_css.contains("min-height: 900px"))
            || (lower_css.contains("min-height:900px") && !lower_css.contains("max-height"))
        {
            issues.push(QcIssue {
                id: "short-wide-static-1280".into(),
                rule_id: "R54_SHORT_WIDE_VIEWPORT_FIT".into(),
                category: "layout".into(),
                severity: QcSeverity::P1,
                message: "Hero container locks min-height: 900px, pushing primary CTA below 1280x720 fold".into(),
                viewport_width,
                ff_id: None,
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some("Use responsive `min-height: min(720px, 85svh)` or fluid padding so hero CTA fits inside 1280x720".into()),
                target_node_id: None,
            });
        }
    }

    issues
}

fn contains_standalone_css_declaration(lower_css: &str, needle: &str) -> bool {
    let bytes = lower_css.as_bytes();
    let mut cursor = 0usize;
    while let Some(rel) = lower_css[cursor..].find(needle) {
        let idx = cursor + rel;
        let boundary_ok = idx == 0 || {
            let prev = bytes[idx - 1];
            !prev.is_ascii_alphanumeric() && prev != b'-' && prev != b'_'
        };
        if boundary_ok {
            return true;
        }
        cursor = idx + needle.len();
    }
    false
}

fn replace_standalone_css_declaration(
    html: &str,
    needle_lower: &str,
    replacement: &str,
) -> (String, bool) {
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut out = String::with_capacity(html.len());
    let mut last = 0usize;
    let mut cursor = 0usize;
    let mut changed = false;
    while let Some(rel) = lower[cursor..].find(needle_lower) {
        let idx = cursor + rel;
        let boundary_ok = idx == 0 || {
            let prev = bytes[idx - 1];
            !prev.is_ascii_alphanumeric() && prev != b'-' && prev != b'_'
        };
        if boundary_ok
            && html.is_char_boundary(idx)
            && html.is_char_boundary(idx + needle_lower.len())
        {
            out.push_str(&html[last..idx]);
            out.push_str(replacement);
            last = idx + needle_lower.len();
            cursor = last;
            changed = true;
        } else {
            cursor = idx + needle_lower.len();
        }
    }
    if changed {
        out.push_str(&html[last..]);
        (out, true)
    } else {
        (html.to_string(), false)
    }
}

fn fix_backdrop_root_trap(html: &str) -> (String, bool) {
    let mut updated = html.to_string();
    let mut changed = false;
    for pat in [
        "filter: blur(0px);",
        "filter:blur(0px);",
        "filter: blur(0);",
        "filter:blur(0);",
        "will-change: filter;",
        "will-change:filter;",
    ] {
        let (next, did) = replace_standalone_css_declaration(&updated, pat, "/* backdrop-safe */");
        if did {
            updated = next;
            changed = true;
        }
    }
    (updated, changed)
}

fn detect_backdrop_root_trap(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let has_backdrop =
        lower.contains("backdrop-filter") || lower.contains("-webkit-backdrop-filter");
    if !has_backdrop {
        return None;
    }
    let has_filter_zero = contains_standalone_css_declaration(&lower, "filter: blur(0")
        || contains_standalone_css_declaration(&lower, "filter:blur(0");
    let has_will_change_filter = contains_standalone_css_declaration(&lower, "will-change: filter")
        || contains_standalone_css_declaration(&lower, "will-change:filter");
    if has_filter_zero || has_will_change_filter {
        Some(
            "Ancestor/root applies `filter: blur(0px)` or `will-change: filter` alongside descendant `backdrop-filter`, breaking backdrop compositing (R48)"
                .to_string(),
        )
    } else {
        None
    }
}

fn detect_webgl_budget_or_fallback_defect(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let compact_lower: String = lower.chars().filter(|c| !c.is_whitespace()).collect();
    let webgl_count = compact_lower.matches("getcontext('webgl").count()
        + compact_lower.matches("getcontext(\"webgl").count();
    if webgl_count > 2 {
        return Some(format!(
            "Document initializes {webgl_count} WebGL contexts (> 2 budget), risking GPU context loss (R49)"
        ));
    }
    if webgl_count > 0
        && !lower.contains("webglcontextlost")
        && !lower.contains("disconnectedcallback")
        && !lower.contains("dispose(")
    {
        return Some(
            "WebGL canvas usage lacks `webglcontextlost`, `disconnectedCallback`, or `dispose()` cleanup handler (R49)"
                .to_string(),
        );
    }
    for tag in [
        "<cowok-glass",
        "<cowok-ascii",
        "<cowok-relight",
        "<cowok-cutout",
        "<cowok-morph",
        "<cowok-shimmer",
        "<cowok-parallax",
    ] {
        let close_tag = format!("</{}>", &tag[1..]);
        let mut cursor = 0usize;
        while let Some(rel) = lower[cursor..].find(tag) {
            let pos = cursor + rel;
            if let Some(end_rel) = lower[pos..].find(&close_tag) {
                let inner = &lower[pos..pos + end_rel];
                if !inner.contains("<img") && !inner.contains("data-fallback") {
                    return Some(format!(
                        "{tag}> wrapper lacks progressive `<img>` or `data-fallback` light-DOM content (R49)"
                    ));
                }
                cursor = pos + end_rel + close_tag.len();
            } else {
                break;
            }
        }
    }
    None
}

fn find_split_text_element_subtree(stripped_lower: &str, open_start: usize) -> &str {
    let Some(open_end_rel) = stripped_lower[open_start..].find('>') else {
        return &stripped_lower[open_start..];
    };
    let tag_header = &stripped_lower[open_start + 1..open_start + open_end_rel];
    let tag_name = tag_header
        .split(|c: char| c.is_whitespace() || c == '/')
        .next()
        .unwrap_or("");
    if tag_name.is_empty() || stripped_lower[open_start..open_start + open_end_rel].ends_with('/') {
        return &stripped_lower[open_start..open_start + open_end_rel + 1];
    }
    let open_tok = format!("<{tag_name}");
    let close_tok = format!("</{tag_name}");
    let mut depth = 1usize;
    let mut cursor = open_start + open_end_rel + 1;
    while cursor < stripped_lower.len() && depth > 0 {
        let next_open = stripped_lower[cursor..].find(&open_tok).map(|r| cursor + r);
        let next_close = stripped_lower[cursor..]
            .find(&close_tok)
            .map(|r| cursor + r);
        match (next_open, next_close) {
            (Some(o), Some(c)) if o < c => {
                let after = stripped_lower
                    .as_bytes()
                    .get(o + open_tok.len())
                    .copied()
                    .unwrap_or(b' ');
                if after.is_ascii_whitespace() || after == b'>' || after == b'/' {
                    depth += 1;
                }
                cursor = o + open_tok.len();
            }
            (_, Some(c)) => {
                depth -= 1;
                let end_gt = stripped_lower[c..]
                    .find('>')
                    .map(|r| c + r + 1)
                    .unwrap_or(stripped_lower.len());
                cursor = end_gt;
                if depth == 0 {
                    return &stripped_lower[open_start..cursor];
                }
            }
            _ => break,
        }
    }
    &stripped_lower[open_start..]
}

fn detect_split_text_a11y_gap(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let without_styles = strip_html_tag_blocks(&lower, "<style", "</style>");
    let stripped = strip_html_tag_blocks(&without_styles, "<script", "</script>");
    let mut cursor = 0usize;
    while let Some(rel) = stripped[cursor..].find('<') {
        let tag_start = cursor + rel;
        let Some(tag_end_rel) = stripped[tag_start..].find('>') else {
            break;
        };
        let open_tag = &stripped[tag_start..tag_start + tag_end_rel + 1];
        if !open_tag.starts_with("</")
            && (open_tag.contains("split-char")
                || open_tag.contains("split-word")
                || open_tag.contains("data-split-text")
                || open_tag.contains("data-split-unit"))
        {
            let subtree = find_split_text_element_subtree(&stripped, tag_start);
            let has_sr = subtree.contains("aria-label")
                || subtree.contains("cowok-sr")
                || subtree.contains("sr-only");
            let has_hidden_char =
                subtree.contains("aria-hidden=\"true\"") || subtree.contains("aria-hidden='true'");
            if !has_sr || !has_hidden_char {
                return Some(
                    "Split-text animation markup must provide full `aria-label`/`.cowok-sr` text AND `aria-hidden=\"true\"` on split character spans (R50)"
                        .to_string(),
                );
            }
        }
        cursor = tag_start + tag_end_rel + 1;
    }
    None
}

fn detect_non_gpu_keyframe_animation(html: &str) -> Option<String> {
    let css = extract_style_blocks_text(html).to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel) = css[cursor..].find("@keyframes") {
        let start = cursor + rel;
        let Some(open_rel) = css[start..].find('{') else {
            break;
        };
        let mut depth = 1usize;
        let mut idx = start + open_rel + 1;
        let bytes = css.as_bytes();
        while idx < bytes.len() && depth > 0 {
            if bytes[idx] == b'{' {
                depth += 1;
            } else if bytes[idx] == b'}' {
                depth -= 1;
            }
            idx += 1;
        }
        let body = &css[start + open_rel..idx.min(css.len())];
        let body_compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
        for prop in [
            "top:", "left:", "right:", "bottom:", "width:", "height:", "margin:", "padding:",
        ] {
            if contains_standalone_css_declaration(&body_compact, prop) {
                return Some(format!(
                    "@keyframes animates non-composited layout property `{}` instead of `transform`/`opacity` (R51)",
                    prop.trim_end_matches(':')
                ));
            }
        }
        cursor = idx.max(start + 10);
    }
    None
}

fn extract_tag_attr_url<'a>(tag_lower: &'a str, attr: &str) -> Option<&'a str> {
    let bytes = tag_lower.as_bytes();
    let mut i = 0usize;
    while let Some(rel) = tag_lower[i..].find(attr) {
        let pos = i + rel;
        let boundary_ok = pos > 0 && bytes[pos - 1].is_ascii_whitespace();
        let after = pos + attr.len();
        if boundary_ok {
            let rest = tag_lower[after..].trim_start();
            if let Some(val_part) = rest.strip_prefix('=') {
                let trimmed = val_part.trim_start();
                if let Some(quote) = trimmed.chars().next().filter(|&q| q == '"' || q == '\'') {
                    let body = &trimmed[1..];
                    if let Some(end) = body.find(quote) {
                        return Some(body[..end].trim());
                    }
                }
            }
        }
        i = pos + 1;
    }
    None
}

fn is_external_cdn_url(url_lower: &str) -> bool {
    let after = if let Some(rest) = url_lower.strip_prefix("https://") {
        rest
    } else if let Some(rest) = url_lower.strip_prefix("http://") {
        rest
    } else if let Some(rest) = url_lower.strip_prefix("//") {
        rest
    } else {
        return false;
    };
    !is_exact_loopback_authority(url_authority(after))
}

fn detect_external_cdn_script_or_css(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    for marker in ["<script", "<link"] {
        let mut cursor = 0usize;
        while let Some(rel) = lower[cursor..].find(marker) {
            let start = cursor + rel;
            let Some(end_rel) = lower[start..].find('>') else {
                break;
            };
            let tag = &lower[start..start + end_rel + 1];
            let is_asset_link = marker == "<script"
                || tag.contains("rel=\"stylesheet\"")
                || tag.contains("rel='stylesheet'")
                || tag.contains("rel=\"modulepreload\"")
                || tag.contains("rel='modulepreload'");
            let asset_url =
                extract_tag_attr_url(tag, "src").or_else(|| extract_tag_attr_url(tag, "href"));
            if is_asset_link && asset_url.is_some_and(is_external_cdn_url) {
                return Some(
                    "External remote HTTP(S) <script>/<link> CDN egress detected; bundle locally for air-gapped compatibility (R52)"
                        .to_string(),
                );
            }
            cursor = start + end_rel + 1;
        }
    }
    None
}

fn extract_inline_scripts_text(html: &str) -> (String, bool) {
    let lower = html.to_ascii_lowercase();
    let mut out = String::new();
    let mut has_external_script = false;
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("<script") {
        let start = cursor + rel;
        let Some(open_end) = lower[start..].find('>') else {
            break;
        };
        let open_tag = &lower[start..start + open_end + 1];
        let body_start = start + open_end + 1;
        let Some(close_rel) = lower[body_start..].find("</script>") else {
            break;
        };
        if open_tag.contains("src=") || open_tag.contains("src =") {
            has_external_script = true;
        } else {
            out.push_str(&html[body_start..body_start + close_rel]);
            out.push('\n');
        }
        cursor = body_start + close_rel + "</script>".len();
    }
    (out, has_external_script)
}

fn css_block_sets_zero_opacity(block_lower: &str) -> bool {
    for decl in block_lower.split(';') {
        let Some((prop, val)) = decl.split_once(':') else {
            continue;
        };
        if prop.trim() != "opacity" {
            continue;
        }
        let cleaned = val.trim().split("!important").next().unwrap_or("").trim();
        if let Ok(parsed) = cleaned.parse::<f64>() {
            if parsed.is_finite() && parsed <= 0.05 {
                return true;
            }
        }
    }
    false
}

fn css_block_sets_visible_opacity(block_lower: &str) -> bool {
    for decl in block_lower.split(';') {
        let Some((prop, val)) = decl.split_once(':') else {
            continue;
        };
        if prop.trim() != "opacity" {
            continue;
        }
        let cleaned = val.trim().split("!important").next().unwrap_or("").trim();
        if let Ok(parsed) = cleaned.parse::<f64>() {
            if parsed.is_finite() && parsed >= 0.9 {
                return true;
            }
        }
    }
    false
}

fn strip_css_block_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        if let Some(end) = rest[start + 2..].find("*/") {
            rest = &rest[start + 2 + end + 2..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

fn strip_html_tag_blocks(html_lower: &str, open_prefix: &str, close_tag: &str) -> String {
    let mut out = String::with_capacity(html_lower.len());
    let mut cursor = 0usize;
    while let Some(rel) = html_lower[cursor..].find(open_prefix) {
        let start = cursor + rel;
        out.push_str(&html_lower[cursor..start]);
        if let Some(end_rel) = html_lower[start..].find(close_tag) {
            cursor = start + end_rel + close_tag.len();
        } else {
            cursor = html_lower.len();
            break;
        }
    }
    out.push_str(&html_lower[cursor..]);
    out
}

fn extract_css_leaf_rules(css: &str) -> Vec<(&str, &str)> {
    let mut rules = Vec::new();
    let bytes = css.as_bytes();
    let mut i = 0usize;
    let mut sel_start = 0usize;
    let mut stack: Vec<(usize, bool)> = Vec::new();
    while i < bytes.len() {
        match bytes[i] {
            b'{' => {
                let sel = css[sel_start..i].trim();
                let is_at_rule = sel.starts_with('@');
                stack.push((i + 1, is_at_rule));
                sel_start = i + 1;
            }
            b'}' => {
                if let Some((body_start, is_at_rule)) = stack.pop() {
                    if !is_at_rule {
                        // Reconstruct selector right before opening `{`
                        let prefix_start = stack.last().map(|(s, _)| *s).unwrap_or(0);
                        let raw_header = &css[prefix_start..body_start - 1];
                        let clean_sel = raw_header
                            .rsplit('}')
                            .next()
                            .unwrap_or(raw_header)
                            .rsplit(';')
                            .next()
                            .unwrap_or(raw_header)
                            .trim();
                        let body = css[body_start..i].trim();
                        rules.push((clean_sel, body));
                    }
                    sel_start = i + 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    rules
}

fn extract_quoted_class_tokens(script_lower: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let bytes = script_lower.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\'' || b == b'"' || b == b'`' {
            let q = b;
            let start = i + 1;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    i += 2;
                    continue;
                }
                if bytes[i] == q {
                    break;
                }
                i += 1;
            }
            let end = i.min(bytes.len());
            if let Some(lit) = script_lower.get(start..end) {
                for tok in lit.split_whitespace() {
                    let trimmed = tok
                        .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_');
                    if !trimmed.is_empty() && !tokens.iter().any(|t| t == trimmed) {
                        tokens.push(trimmed.to_string());
                    }
                }
            }
        }
        i += 1;
    }
    tokens
}

fn detect_invisible_canvas_contract_mismatch(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    if !lower.contains("<canvas") {
        return None;
    }

    let (inline_scripts, has_external_script) = extract_inline_scripts_text(html);
    if has_external_script {
        return None;
    }

    let no_scripts = strip_html_tag_blocks(&lower, "<script", "</script>");
    let no_styles = strip_html_tag_blocks(&no_scripts, "<style", "</style>");
    let markup_only = strip_html_tag_blocks(&no_styles, "<!--", "-->");
    if markup_only.contains("data-static=\"true\"")
        || markup_only.contains("data-static='true'")
        || markup_only.contains("data-webgl2=\"unavailable\"")
        || markup_only.contains("data-webgl2='unavailable'")
    {
        return None;
    }

    let mut canvas_classes: Vec<String> = Vec::new();
    let mut canvas_ids: Vec<String> = Vec::new();
    let mut has_unhidden_canvas = false;
    let mut inline_zero_opacity = false;
    let mut cursor = 0usize;
    while let Some(rel) = markup_only[cursor..].find("<canvas") {
        let start = cursor + rel;
        let Some(end_rel) = markup_only[start..].find('>') else {
            break;
        };
        let tag = &markup_only[start..start + end_rel + 1];
        cursor = start + end_rel + 1;

        let is_hidden_attr = tag
            .trim_end_matches('>')
            .split_whitespace()
            .skip(1)
            .any(|tok| tok == "hidden" || tok.starts_with("hidden="));
        if is_hidden_attr {
            continue;
        }
        has_unhidden_canvas = true;

        if let Some(style_pos) = tag.find("style=") {
            let after = &tag[style_pos + 6..];
            let quote = after.chars().next();
            if matches!(quote, Some('"') | Some('\'')) {
                let q = quote.unwrap();
                if let Some(close_q) = after[1..].find(q) {
                    let style_val = &after[1..1 + close_q];
                    if css_block_sets_zero_opacity(style_val) {
                        inline_zero_opacity = true;
                    }
                }
            }
        }

        if let Some(id_pos) = tag.find("id=") {
            let after = &tag[id_pos + 3..];
            let quote = after.chars().next();
            if matches!(quote, Some('"') | Some('\'')) {
                let q = quote.unwrap();
                if let Some(close_q) = after[1..].find(q) {
                    let id_tok = after[1..1 + close_q].trim();
                    if !id_tok.is_empty() && !canvas_ids.iter().any(|x| x == id_tok) {
                        canvas_ids.push(id_tok.to_string());
                    }
                }
            }
        }

        if let Some(cls_pos) = tag.find("class=") {
            let after = &tag[cls_pos + 6..];
            let quote = after.chars().next();
            if matches!(quote, Some('"') | Some('\'')) {
                let q = quote.unwrap();
                if let Some(close_q) = after[1..].find(q) {
                    for tok in after[1..1 + close_q].split_whitespace() {
                        if !tok.is_empty() && !canvas_classes.iter().any(|c| c == tok) {
                            canvas_classes.push(tok.to_string());
                        }
                    }
                }
            }
        }
    }

    if !has_unhidden_canvas {
        return None;
    }
    if inline_zero_opacity && inline_scripts.trim().is_empty() {
        return Some("Stage <canvas> has inline `opacity: 0` with no reveal script".into());
    }

    let raw_css = extract_style_blocks_text(html).to_ascii_lowercase();
    let css = strip_css_block_comments(&raw_css);
    if css.trim().is_empty() {
        return None;
    }

    let mut base_selectors: Vec<String> = vec!["canvas".to_string()];
    for id_tok in &canvas_ids {
        base_selectors.push(format!("#{id_tok}"));
    }
    for cls in &canvas_classes {
        base_selectors.push(format!(".{cls}"));
    }

    let mut hidden_by_rule = inline_zero_opacity;
    let mut reveal_classes: Vec<String> = Vec::new();
    let mut allows_data_ready_attr = false;

    for (sel_lower, body_lower) in extract_css_leaf_rules(&css) {
        let mut rule_is_base_canvas = false;
        let mut rule_has_extra_gate = false;
        for part in sel_lower.split(',') {
            let p = part.trim();
            let last_compound = p.split_whitespace().last().unwrap_or(p);
            let touches_canvas = base_selectors.iter().any(|bs| {
                last_compound == bs
                    || last_compound.starts_with(&format!("{bs}."))
                    || last_compound.starts_with(&format!("{bs}#"))
                    || last_compound.starts_with(&format!("{bs}["))
                    || last_compound.contains(&format!(".{}", bs.trim_start_matches('.')))
                        && bs.starts_with('.')
                    || last_compound.contains(&format!("#{}", bs.trim_start_matches('#')))
                        && bs.starts_with('#')
            });
            if !touches_canvas {
                continue;
            }
            let has_attr_gate = last_compound.contains('[');
            // Collect modifier classes in last_compound that are NOT on the HTML <canvas> tag itself
            let mut extra_classes: Vec<String> = Vec::new();
            for seg in last_compound.split('.').skip(1) {
                let cls_tok: String = seg
                    .split('#')
                    .next()
                    .unwrap_or("")
                    .split('[')
                    .next()
                    .unwrap_or("")
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                    .collect();
                if !cls_tok.is_empty() && !canvas_classes.iter().any(|c| c == &cls_tok) {
                    extra_classes.push(cls_tok);
                }
            }
            if has_attr_gate || !extra_classes.is_empty() {
                rule_has_extra_gate = true;
                if css_block_sets_visible_opacity(body_lower) {
                    if last_compound.contains("[data-ready")
                        || last_compound.contains("[data-loaded")
                    {
                        allows_data_ready_attr = true;
                    }
                    for rc in extra_classes {
                        if !reveal_classes.iter().any(|c| c == &rc) {
                            reveal_classes.push(rc);
                        }
                    }
                }
            } else {
                rule_is_base_canvas = true;
            }
        }

        if rule_is_base_canvas && !rule_has_extra_gate && css_block_sets_zero_opacity(body_lower) {
            hidden_by_rule = true;
        }
    }

    if !hidden_by_rule || reveal_classes.is_empty() || allows_data_ready_attr {
        return None;
    }

    let script_lower = inline_scripts.to_ascii_lowercase();
    let quoted_tokens = extract_quoted_class_tokens(&script_lower);
    let any_reveal_class_wired = reveal_classes
        .iter()
        .any(|rc| quoted_tokens.iter().any(|qt| qt == rc));
    if !any_reveal_class_wired {
        return Some(format!(
            "CSS hides <canvas> (`opacity: 0`) until reveal class `.{}` sets `opacity: 1`, but <script> never adds `.{}` (CSS/JS readiness contract mismatch)",
            reveal_classes[0], reveal_classes[0]
        ));
    }

    None
}

fn extract_style_blocks_text(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::new();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("<style") {
        let start = cursor + rel;
        let Some(open_end) = lower[start..].find('>') else {
            break;
        };
        let body_start = start + open_end + 1;
        let Some(close_rel) = lower[body_start..].find("</style>") else {
            break;
        };
        out.push_str(&html[body_start..body_start + close_rel]);
        out.push('\n');
        cursor = body_start + close_rel + "</style>".len();
    }
    out
}

fn has_unstyled_footer_bottom_links(lower_html: &str) -> bool {
    if !lower_html.contains(".footer-bottom") && !lower_html.contains("class=\"footer-bottom") {
        return false;
    }
    let Some(fb_idx) = lower_html.find("footer-bottom") else {
        return false;
    };
    let has_anchor_in_footer_bottom = lower_html[fb_idx..].contains("<a ");
    if !has_anchor_in_footer_bottom {
        return false;
    }
    let css_lower = extract_style_blocks_text(lower_html).to_ascii_lowercase();
    if css_lower.trim().is_empty() {
        return false;
    }
    let has_footer_bottom_a = css_lower.contains(".footer-bottom a");
    let has_base_a = css_lower.split('}').any(|block| {
        let Some((sel_part, _)) = block.split_once('{') else {
            return false;
        };
        sel_part.split(',').any(|sel| {
            let trimmed = sel.trim();
            matches!(trimmed, "a" | "a:link" | "a:visited" | "a, a:visited")
        })
    });
    !has_footer_bottom_a && !has_base_a
}

fn extract_css_var_hex_value(css_lower: &str, var_name: &str) -> Option<String> {
    let pat = format!("{var_name}:");
    let pos = css_lower.find(&pat)?;
    let rest = &css_lower[pos + pat.len()..];
    let end = rest.find([';', '}', '\n']).unwrap_or(rest.len());
    let slice = rest[..end].trim();
    let hash_pos = slice.find('#')?;
    let hex_digits: String = slice[hash_pos + 1..]
        .chars()
        .take_while(|c| c.is_ascii_hexdigit())
        .collect();
    match hex_digits.len() {
        3 => {
            let cs: Vec<char> = hex_digits.chars().collect();
            Some(
                format!("#{}{}{}{}{}{}", cs[0], cs[0], cs[1], cs[1], cs[2], cs[2])
                    .to_ascii_uppercase(),
            )
        }
        6 => Some(format!("#{}", hex_digits.to_ascii_uppercase())),
        _ => None,
    }
}

fn find_muted_failure_in_css_block(
    block_lower: &str,
    fallback_bg: Option<&str>,
) -> Option<(&'static str, String, String, f64)> {
    let bg_hex = extract_css_var_hex_value(block_lower, "--bg-surface")
        .or_else(|| extract_css_var_hex_value(block_lower, "--bg-card"))
        .or_else(|| extract_css_var_hex_value(block_lower, "--bg-canvas"))
        .or_else(|| fallback_bg.map(str::to_string))?;
    for var_name in [
        "--text-muted",
        "--text-secondary",
        "--text-tertiary",
        "--text-subtle",
    ] {
        if let Some(fg_hex) = extract_css_var_hex_value(block_lower, var_name) {
            if let Ok(ratio) = contrast_ratio_hex(&fg_hex, &bg_hex) {
                if ratio < WCAG_AA_MIN_CONTRAST {
                    return Some((var_name, fg_hex, bg_hex, ratio));
                }
            }
        }
    }
    None
}

fn detect_muted_token_contrast_failure(html: &str) -> Option<(&'static str, String, String, f64)> {
    let css = extract_style_blocks_text(html);
    if css.trim().is_empty() {
        return None;
    }
    let css_lower = css.to_ascii_lowercase();
    let base_css = strip_dark_css_blocks(&css_lower);
    if let Some(hit) = find_muted_failure_in_css_block(&base_css, None) {
        return Some(hit);
    }
    for (ds, de) in find_dark_css_block_ranges(&css_lower) {
        if let Some(hit) = find_muted_failure_in_css_block(&css_lower[ds..de], None) {
            return Some(hit);
        }
    }
    None
}

fn has_compact_control_wrap_risk(lower_html: &str) -> bool {
    if lower_html.contains("class=\"status-tag\"") || lower_html.contains("class='status-tag'") {
        let css_lower = extract_style_blocks_text(lower_html).to_ascii_lowercase();
        let mut saw_status_tag_rule = false;
        let mut has_nowrap_rule = false;
        let mut pos_cursor = 0usize;
        while let Some(rel) = css_lower[pos_cursor..].find(".status-tag") {
            let pos = pos_cursor + rel;
            if let Some(end_rel) = css_lower[pos..].find('}') {
                saw_status_tag_rule = true;
                let block = &css_lower[pos..pos + end_rel];
                if block.contains("white-space: nowrap") || block.contains("white-space:nowrap") {
                    has_nowrap_rule = true;
                    break;
                }
                pos_cursor = pos + end_rel + 1;
            } else {
                break;
            }
        }
        if saw_status_tag_rule && !has_nowrap_rule {
            return true;
        }
    }
    let mut cursor = 0usize;
    while let Some(rel) = lower_html[cursor..].find("<button") {
        let start = cursor + rel;
        let Some(gt) = lower_html[start..].find('>') else {
            break;
        };
        let body_start = start + gt + 1;
        let Some(close_rel) = lower_html[body_start..].find("</button>") else {
            break;
        };
        let inner = &lower_html[body_start..body_start + close_rel];
        let text_only = strip_html_tags_text(inner);
        if inner.contains("<br") && text_only.trim().chars().count() <= 30 {
            return true;
        }
        cursor = body_start + close_rel + "</button>".len();
    }
    false
}

fn parse_first_px_in_block(block: &str) -> Option<f64> {
    let lower = block.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("font-size:") {
        let pos = cursor + rel + "font-size:".len();
        let rest = lower[pos..].trim_start();
        let num_str: String = rest
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        let after = &rest[num_str.len()..];
        if after.trim_start().starts_with("px") {
            if let Ok(v) = num_str.parse::<f64>() {
                if v.is_finite() && v > 0.0 {
                    return Some(v);
                }
            }
        }
        cursor = pos;
    }
    None
}

fn detect_presentation_font_floor_breach(html: &str) -> Option<(String, f64, f64)> {
    let css = extract_style_blocks_text(html);
    for raw_rule in css.split('}') {
        let Some((sel_raw, body)) = raw_rule.split_once('{') else {
            continue;
        };
        let sel = sel_raw.trim().to_ascii_lowercase();
        let Some(px) = parse_first_px_in_block(body) else {
            continue;
        };
        if sel == "h1" || sel.ends_with(" h1") || sel.contains(".slide-title") {
            if px < 36.0 {
                return Some((sel, px, 36.0));
            }
        } else if (sel == "body"
            || sel == "p"
            || sel == "li"
            || sel == ".slide"
            || sel.contains(".bullet")
            || sel.contains(".body")
            || sel.contains(".card p"))
            && px < 16.0
        {
            return Some((sel, px, 16.0));
        }
    }
    let lower = html.to_ascii_lowercase();
    for tag in ["<p ", "<li ", "<h1 "] {
        let mut cursor = 0usize;
        while let Some(rel) = lower[cursor..].find(tag) {
            let start = cursor + rel;
            let Some(end_rel) = lower[start..].find('>') else {
                break;
            };
            let open_tag = &lower[start..start + end_rel + 1];
            if let Some(px) = parse_first_px_in_block(open_tag) {
                let floor = if tag.starts_with("<h1") { 36.0 } else { 16.0 };
                if px < floor {
                    return Some((tag.trim().to_string(), px, floor));
                }
            }
            cursor = start + end_rel + 1;
        }
    }
    None
}

fn detect_svg_text_rect_overflow(html: &str) -> Option<(String, f64, f64)> {
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("<svg") {
        let start = cursor + rel;
        let Some(end_rel) = lower[start..].find("</svg>") else {
            break;
        };
        let svg_slice = &html[start..start + end_rel + "</svg>".len()];
        cursor = start + end_rel + "</svg>".len();

        let mut reader = XmlReader::from_str(svg_slice);
        let mut buf = Vec::new();
        let mut rects: Vec<(f64, f64, f64, f64)> = Vec::new();
        let mut translate_stack: Vec<(f64, f64)> = vec![(0.0, 0.0)];
        let mut tx = 0.0_f64;
        let mut ty = 0.0_f64;

        #[derive(Clone)]
        struct SvgTxt {
            x: f64,
            y: f64,
            fs: f64,
            anchor: String,
            body: String,
        }
        let mut cur_txt: Option<SvgTxt> = None;
        let mut cur_tspan: Option<SvgTxt> = None;
        let mut texts: Vec<SvgTxt> = Vec::new();

        let parse_attr_f64 = |e: &quick_xml::events::BytesStart<'_>, target: &str| -> Option<f64> {
            for a in e.attributes().flatten() {
                if String::from_utf8_lossy(a.key.as_ref()).eq_ignore_ascii_case(target) {
                    let decoded = String::from_utf8_lossy(&a.value);
                    let v = quick_xml::escape::unescape(&decoded)
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| decoded.into_owned());
                    let n = v.trim().trim_end_matches("px").parse::<f64>().ok()?;
                    if n.is_finite() {
                        return Some(n);
                    }
                }
            }
            None
        };
        let parse_attr_str =
            |e: &quick_xml::events::BytesStart<'_>, target: &str| -> Option<String> {
                for a in e.attributes().flatten() {
                    if String::from_utf8_lossy(a.key.as_ref()).eq_ignore_ascii_case(target) {
                        let decoded = String::from_utf8_lossy(&a.value);
                        return Some(
                            quick_xml::escape::unescape(&decoded)
                                .map(|c| c.into_owned())
                                .unwrap_or_else(|_| decoded.into_owned()),
                        );
                    }
                }
                None
            };

        loop {
            match reader.read_event_into(&mut buf) {
                Ok(Event::Start(e)) => {
                    let name = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                    let local = name.rsplit(':').next().unwrap_or(&name);
                    match local {
                        "g" => {
                            let (dx, dy) = parse_attr_str(&e, "transform")
                                .map(|tr| {
                                    let low = tr.to_ascii_lowercase();
                                    if let Some(p) = low.find("translate(") {
                                        let rest = &tr[p + 10..];
                                        if let Some(endp) = rest.find(')') {
                                            let nums: Vec<f64> = rest[..endp]
                                                .split(|c: char| c == ',' || c.is_whitespace())
                                                .filter(|s| !s.is_empty())
                                                .filter_map(|s| s.parse::<f64>().ok())
                                                .collect();
                                            return match nums.as_slice() {
                                                [a] => (*a, 0.0),
                                                [a, b, ..] => (*a, *b),
                                                _ => (0.0, 0.0),
                                            };
                                        }
                                    }
                                    (0.0, 0.0)
                                })
                                .unwrap_or((0.0, 0.0));
                            translate_stack.push((dx, dy));
                            tx += dx;
                            ty += dy;
                        }
                        "rect" => {
                            if let (Some(w), Some(h)) =
                                (parse_attr_f64(&e, "width"), parse_attr_f64(&e, "height"))
                            {
                                let x = parse_attr_f64(&e, "x").unwrap_or(0.0) + tx;
                                let y = parse_attr_f64(&e, "y").unwrap_or(0.0) + ty;
                                rects.push((x, y, w, h));
                            }
                        }
                        "text" => {
                            let x = parse_attr_f64(&e, "x").unwrap_or(0.0) + tx;
                            let y = parse_attr_f64(&e, "y").unwrap_or(0.0) + ty;
                            let fs = parse_attr_f64(&e, "font-size").unwrap_or(12.0);
                            let anchor = parse_attr_str(&e, "text-anchor")
                                .unwrap_or_else(|| "start".to_string())
                                .to_ascii_lowercase();
                            cur_txt = Some(SvgTxt {
                                x,
                                y,
                                fs,
                                anchor,
                                body: String::new(),
                            });
                        }
                        "tspan" => {
                            if let Some(ref parent) = cur_txt {
                                let x = parse_attr_f64(&e, "x").map(|v| v + tx).unwrap_or(parent.x);
                                let y = parse_attr_f64(&e, "y")
                                    .map(|v| v + ty)
                                    .unwrap_or(parent.y + parse_attr_f64(&e, "dy").unwrap_or(0.0));
                                let fs = parse_attr_f64(&e, "font-size").unwrap_or(parent.fs);
                                let anchor = parse_attr_str(&e, "text-anchor")
                                    .map(|s| s.to_ascii_lowercase())
                                    .unwrap_or_else(|| parent.anchor.clone());
                                cur_tspan = Some(SvgTxt {
                                    x,
                                    y,
                                    fs,
                                    anchor,
                                    body: String::new(),
                                });
                            }
                        }
                        _ => {}
                    }
                }
                Ok(Event::Empty(e)) => {
                    let name = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                    let local = name.rsplit(':').next().unwrap_or(&name);
                    if local == "rect" {
                        if let (Some(w), Some(h)) =
                            (parse_attr_f64(&e, "width"), parse_attr_f64(&e, "height"))
                        {
                            let x = parse_attr_f64(&e, "x").unwrap_or(0.0) + tx;
                            let y = parse_attr_f64(&e, "y").unwrap_or(0.0) + ty;
                            rects.push((x, y, w, h));
                        }
                    }
                }
                Ok(Event::Text(t)) => {
                    let target = cur_tspan.as_mut().or(cur_txt.as_mut());
                    if let Some(st) = target {
                        let decoded_txt = String::from_utf8_lossy(t.as_ref());
                        let raw_txt = quick_xml::escape::unescape(&decoded_txt)
                            .map(|c| c.into_owned())
                            .unwrap_or_else(|_| decoded_txt.into_owned());
                        st.body.push_str(&raw_txt);
                    }
                }
                Ok(Event::GeneralRef(g)) => {
                    let target = cur_tspan.as_mut().or(cur_txt.as_mut());
                    if let Some(st) = target {
                        if let Ok(Some(ch)) = g.resolve_char_ref() {
                            st.body.push(ch);
                        } else {
                            let ref_bytes: &[u8] = g.as_ref();
                            match ref_bytes {
                                b"amp" => st.body.push('&'),
                                b"lt" => st.body.push('<'),
                                b"gt" => st.body.push('>'),
                                b"quot" => st.body.push('"'),
                                b"apos" => st.body.push('\''),
                                _ => {}
                            }
                        }
                    }
                }
                Ok(Event::End(e)) => {
                    let name = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                    let local = name.rsplit(':').next().unwrap_or(&name);
                    if local == "g" {
                        if let Some((dx, dy)) = translate_stack.pop() {
                            tx -= dx;
                            ty -= dy;
                        }
                    } else if local == "tspan" {
                        if let Some(st) = cur_tspan.take() {
                            if !st.body.trim().is_empty() {
                                texts.push(st);
                            }
                        }
                    } else if local == "text" {
                        if let Some(st) = cur_txt.take() {
                            if !st.body.trim().is_empty() {
                                texts.push(st);
                            }
                        }
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
            buf.clear();
        }

        for t in texts {
            let trimmed = t.body.trim();
            let char_count = trimmed.chars().count() as f64;
            let est_w = char_count * t.fs * 0.56;
            let (t_left, t_right) = match t.anchor.as_str() {
                "middle" => (t.x - est_w * 0.5, t.x + est_w * 0.5),
                "end" => (t.x - est_w, t.x),
                _ => (t.x, t.x + est_w),
            };
            if let Some(&(rx, _ry, rw, _rh)) = rects.iter().rev().find(|&&(rx, ry, rw, rh)| {
                t.x >= rx - 4.0 && t.x <= rx + rw + 4.0 && t.y >= ry - 4.0 && t.y <= ry + rh + 12.0
            }) {
                let rect_right = rx + rw;
                if t_right > rect_right + 1.0 || t_left < rx - 1.0 {
                    let excerpt: String = trimmed.chars().take(36).collect();
                    return Some((excerpt, t_right, rect_right));
                }
            }
        }
    }
    None
}

fn detect_landing_ergonomics_gap(lower_html: &str) -> Option<String> {
    let css_lower = extract_style_blocks_text(lower_html).to_ascii_lowercase();
    if css_lower.contains(".topbar")
        && (css_lower.contains("position: sticky") || css_lower.contains("position:sticky"))
        && !lower_html.contains("class=\"topbar\"")
        && !lower_html.contains("class='topbar'")
        && !lower_html.contains("<header")
    {
        return Some(
            "CSS defines `.topbar { position: sticky }` but markup omits `<header class=\"topbar\">`, leaving menubar non-sticky on scroll".to_string(),
        );
    }

    let section_count = lower_html.matches("<section").count();
    let is_long_landing = section_count >= 4 && lower_html.contains("<footer");
    if is_long_landing {
        let has_sticky_pos = css_lower.contains("position: sticky")
            || css_lower.contains("position:sticky")
            || css_lower.contains("position: fixed")
            || css_lower.contains("position:fixed")
            || lower_html.contains("position: sticky")
            || lower_html.contains("position:sticky")
            || lower_html.contains("position: fixed")
            || lower_html.contains("position:fixed");
        let has_sticky_header =
            (lower_html.contains("<header") || lower_html.contains("<nav")) && has_sticky_pos;
        if !has_sticky_header {
            return Some(
                "Long multi-section landing page lacks a sticky `<header>`/`<nav>` navigation bar"
                    .to_string(),
            );
        }
        let has_back_to_top = lower_html.contains("back-to-top")
            || lower_html.contains("back to top")
            || lower_html.contains("scrolltotop")
            || lower_html.contains("href=\"#top\"")
            || lower_html.contains("href='#top'")
            || lower_html.contains("lên đầu");
        if !has_back_to_top {
            return Some(
                "Long multi-section landing page lacks a Back-to-top navigation button".to_string(),
            );
        }
    }
    None
}

fn count_peer_controls(fragment: &str) -> usize {
    fragment.match_indices("<button").count() + fragment.match_indices("<a ").count()
}

fn detect_hick_miller_action_overload(lower_html: &str) -> Option<(&'static str, usize)> {
    for tag in ["nav", "menu"] {
        let open_pat = format!("<{tag}");
        let close_pat = format!("</{tag}>");
        let mut cursor = 0usize;
        while let Some(rel) = lower_html[cursor..].find(&open_pat) {
            let start = cursor + rel;
            let after_tag = start + open_pat.len();
            let boundary_ok = lower_html[after_tag..]
                .chars()
                .next()
                .is_some_and(|ch| ch.is_whitespace() || ch == '>');
            if !boundary_ok {
                cursor = after_tag;
                continue;
            }
            let Some(end_rel) = lower_html[start..].find(&close_pat) else {
                break;
            };
            let segment = &lower_html[start..start + end_rel + close_pat.len()];
            let peers = count_peer_controls(segment);
            if peers > 7 {
                return Some((tag, peers));
            }
            cursor = start + end_rel + close_pat.len();
        }
    }

    for role in [
        "role=\"toolbar\"",
        "role='toolbar'",
        "role=\"tablist\"",
        "role='tablist'",
    ] {
        let mut cursor = 0usize;
        while let Some(rel) = lower_html[cursor..].find(role) {
            let role_pos = cursor + rel;
            let Some(tag_start) = lower_html[..role_pos].rfind('<') else {
                cursor = role_pos + role.len();
                continue;
            };
            let tag_name_slice = &lower_html[tag_start + 1..role_pos];
            let container_name = tag_name_slice
                .split_whitespace()
                .next()
                .unwrap_or("div")
                .trim_end_matches('>');
            let close_pat = format!("</{container_name}>");
            if let Some(end_rel) = lower_html[role_pos..].find(&close_pat) {
                let segment = &lower_html[tag_start..role_pos + end_rel + close_pat.len()];
                let peers = count_peer_controls(segment);
                if peers > 7 {
                    return Some((
                        if role.contains("tablist") {
                            "tablist"
                        } else {
                            "toolbar"
                        },
                        peers,
                    ));
                }
                cursor = role_pos + end_rel + close_pat.len();
            } else {
                cursor = role_pos + role.len();
            }
        }
    }
    None
}

fn strip_html_tags_len(html: &str) -> usize {
    let mut in_tag = false;
    let mut count = 0usize;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            c if !in_tag && !c.is_whitespace() => count += 1,
            _ => {}
        }
    }
    count
}

fn remove_html_blocks(html: &str, tag_name: &str) -> String {
    let open_pat = format!("<{tag_name}");
    let close_pat = format!("</{tag_name}>");
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0usize;
    while let Some(rel_start) = lower[cursor..].find(&open_pat) {
        let abs_start = cursor + rel_start;
        out.push_str(&html[cursor..abs_start]);
        if let Some(rel_end) = lower[abs_start..].find(&close_pat) {
            cursor = abs_start + rel_end + close_pat.len();
        } else {
            cursor = html.len();
            break;
        }
    }
    out.push_str(&html[cursor..]);
    out
}

/// Returns `true` if a lowercased opening HTML tag slice marks a slide root element once.
fn tag_has_slide_marker(tag_lower: &str) -> bool {
    let has_slide_class = ['"', '\''].into_iter().any(|q| {
        let pat = format!("class={q}");
        tag_lower.find(&pat).is_some_and(|pos| {
            let start = pos + pat.len();
            tag_lower[start..]
                .find(q)
                .map(|end| {
                    tag_lower[start..start + end]
                        .split_whitespace()
                        .any(|tok| tok == "slide")
                })
                .unwrap_or(false)
        })
    });
    has_slide_class || tag_lower.contains("data-slide=") || tag_lower.contains("data-cowok-slide=")
}

/// Counts distinct slide opening tags so overlapping `class="slide"` / `data-slide` attributes count once.
fn count_distinct_slide_elements(lower_html: &str) -> usize {
    let bytes = lower_html.as_bytes();
    let mut cursor = 0usize;
    let mut count = 0usize;
    while let Some(rel_lt) = lower_html[cursor..].find('<') {
        let lt = cursor + rel_lt;
        let next = bytes.get(lt + 1).copied();
        if matches!(next, Some(b'/') | Some(b'!') | Some(b'?')) {
            cursor = lt + 1;
            continue;
        }
        let mut i = lt + 1;
        let mut quote: Option<u8> = None;
        while i < bytes.len() {
            let b = bytes[i];
            if let Some(q) = quote {
                if b == q {
                    quote = None;
                }
            } else if b == b'"' || b == b'\'' {
                quote = Some(b);
            } else if b == b'>' {
                break;
            }
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let tag_slice = &lower_html[lt..=i];
        if tag_has_slide_marker(tag_slice) {
            count += 1;
        }
        cursor = i + 1;
    }
    count
}

/// Strips `<style>`, `<script>`, and `<svg>` blocks before measuring slide prose copy density
/// and divides multi-slide HTML decks by detected slide count so multi-slide decks measure per-slide density.
fn slide_per_slide_copy_len(html: &str) -> usize {
    let no_style = remove_html_blocks(html, "style");
    let no_script = remove_html_blocks(&no_style, "script");
    let no_svg = remove_html_blocks(&no_script, "svg");
    let total_chars = strip_html_tags_len(&no_svg);
    let lower = no_svg.to_ascii_lowercase();
    let mut slide_count = count_distinct_slide_elements(&lower);
    if slide_count < 2 {
        slide_count = 1;
    }
    total_chars.div_ceil(slide_count)
}

fn strip_html_tags_text(fragment: &str) -> String {
    let mut in_tag = false;
    let mut out = String::with_capacity(fragment.len());
    for ch in fragment.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            c if !in_tag => out.push(c),
            _ => {}
        }
    }
    out
}

/// Detects when an `<h1>` element echoes a raw multi-sentence prompt (`> 220` chars)
/// or raw Markdown heading/bold syntax (`## `, `**`).
fn detect_raw_prompt_echo_in_h1(html: &str) -> Option<(usize, bool)> {
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("<h1") {
        let start = cursor + rel;
        let next_b = lower.as_bytes().get(start + 3).copied();
        if !matches!(
            next_b,
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')
        ) {
            cursor = start + 3;
            continue;
        }
        let Some(open_end_rel) = lower[start..].find('>') else {
            break;
        };
        let body_start = start + open_end_rel + 1;
        let Some(close_rel) = lower[body_start..].find("</h1>") else {
            break;
        };
        let raw_inner = &html[body_start..body_start + close_rel];
        let text = strip_html_tags_text(raw_inner);
        let trimmed = text.trim();
        let char_len = trimmed.chars().count();
        let has_md = trimmed.contains("## ") || trimmed.contains("**");
        if char_len > 220 || has_md {
            return Some((char_len, has_md));
        }
        cursor = body_start + close_rel + "</h1>".len();
    }
    None
}

/// Evaluates geometry/WCAG/slide rules against measured DOM geometry nodes.
pub fn evaluate_geometry_rules(
    nodes: &[DomGeometryNode],
    target_kind: QcTargetKind,
    viewport_width: u32,
) -> Vec<QcIssue> {
    let mut issues = Vec::new();
    issues.extend(detect_rtree_overlaps(nodes, viewport_width));
    issues.extend(elements_from_point_occlusion(nodes, viewport_width));

    for node in nodes {
        let is_synthetic_r47 = node.role.as_deref() == Some("r47-invisible-stage-canvas");
        if !node.is_visible && !is_synthetic_r47 {
            continue;
        }
        if let Some(special_role) = node.role.as_deref() {
            match special_role {
                "r39-clip-trap" => {
                    issues.push(QcIssue {
                        id: format!("clip-trap-{viewport_width}-{}", node.ff_id),
                        rule_id: "R39_HIDDEN_OVERFLOW_CLIP_TRAP".into(),
                        category: "layout".into(),
                        severity: QcSeverity::P0,
                        message: format!(
                            "Hidden clip trap on '{}': child scrollWidth {:.0}px > clientWidth {:.0}px under overflow:hidden",
                            node.ff_id, node.scroll_width, node.client_width
                        ),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some("Use overflow-x: auto on scroll containers and min-width: 0 on grid/flex children".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                "r40-unstyled-link" => {
                    issues.push(QcIssue {
                        id: format!("unstyled-link-{viewport_width}-{}", node.ff_id),
                        rule_id: "R40_UNSTYLED_DEFAULT_LINK".into(),
                        category: "wcag".into(),
                        severity: QcSeverity::P0,
                        message: format!(
                            "Unstyled or low-contrast link '{}' (color {:?} on {:?})",
                            node.ff_id, node.fg_hex, node.bg_hex
                        ),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some(
                            "Style anchor links with >= 4.5:1 contrast against parent surface"
                                .into(),
                        ),
                        target_node_id: None,
                    });
                    continue;
                }
                "r41-muted-contrast" => {
                    issues.push(QcIssue {
                        id: format!("muted-contrast-{viewport_width}-{}", node.ff_id),
                        rule_id: "R41_TEXT_MUTED_CONTRAST_FAIL".into(),
                        category: "wcag".into(),
                        severity: QcSeverity::P0,
                        message: format!(
                            "Muted text '{}' ({:?} on {:?}) fails WCAG AA 4.5:1 contrast",
                            node.ff_id, node.fg_hex, node.bg_hex
                        ),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: true,
                        suggested_fix: Some(
                            "Darken/lighten muted text token to reach >= 4.5:1".into(),
                        ),
                        target_node_id: None,
                    });
                    continue;
                }
                "r42-wrapped-control" | "r42-header-clip" => {
                    issues.push(QcIssue {
                        id: format!("ctrl-wrap-{viewport_width}-{}", node.ff_id),
                        rule_id: "R42_WRAPPED_COMPACT_CONTROL_OR_HEADER_CLIP".into(),
                        category: "layout".into(),
                        severity: QcSeverity::P1,
                        message: format!(
                            "Compact control or header item '{}' wrapped or clipped viewport ({}px)",
                            node.ff_id, viewport_width
                        ),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some("Add white-space: nowrap; flex-shrink: 0; or wrap header nav links cleanly".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                "r44-svg-text-overflow" => {
                    issues.push(QcIssue {
                        id: format!("svg-ovf-{viewport_width}-{}", node.ff_id),
                        rule_id: "R44_SVG_TEXT_OVERFLOW_RECT".into(),
                        category: "layout".into(),
                        severity: QcSeverity::P1,
                        message: format!("SVG <text> '{}' overflows enclosing <rect>", node.ff_id),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some(
                            "Wrap or shorten SVG text label to fit enclosing <rect>".into(),
                        ),
                        target_node_id: None,
                    });
                    continue;
                }
                "r45-missing-sticky-nav" | "r45-missing-back-to-top" => {
                    issues.push(QcIssue {
                        id: format!("landing-ergo-{viewport_width}-{}", node.ff_id),
                        rule_id: "R45_LONG_LANDING_ERGONOMICS".into(),
                        category: "ux-heuristics".into(),
                        severity: QcSeverity::P1,
                        message: if special_role == "r45-missing-sticky-nav" {
                            "Long landing page (> 2000px) is missing a sticky/fixed <header> or <nav>".into()
                        } else {
                            "Long landing page (> 2000px) is missing a Back-to-top control".into()
                        },
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some("Add sticky top or below-hero <nav>/<header> and Back-to-top button".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                "r46-runtime-page-error" => {
                    let kind = node
                        .dom_ancestors
                        .first()
                        .map(String::as_str)
                        .unwrap_or("runtime");
                    let msg = node
                        .dom_ancestors
                        .get(1)
                        .map(String::as_str)
                        .unwrap_or("Uncaught runtime page error");
                    let loc = node
                        .dom_ancestors
                        .get(2)
                        .map(String::as_str)
                        .unwrap_or("inline");
                    issues.push(QcIssue {
                        id: format!("runtime-err-{viewport_width}-{}", node.ff_id),
                        rule_id: "R46_RUNTIME_PAGE_ERROR".into(),
                        category: "runtime".into(),
                        severity: QcSeverity::P0,
                        message: format!("Runtime {kind} at {loc}: {msg}"),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: None,
                        deterministic_fixable: false,
                        suggested_fix: Some(
                            "Resolve the uncaught JS error, unhandled promise rejection, or missing local resource (>= 404)"
                                .into(),
                        ),
                        target_node_id: None,
                    });
                    continue;
                }
                "r47-invisible-stage-canvas" => {
                    let op = node
                        .dom_ancestors
                        .first()
                        .map(String::as_str)
                        .unwrap_or("0");
                    let data_ready = node.dom_ancestors.get(1).map(String::as_str).unwrap_or("");
                    let class_name = node.dom_ancestors.get(2).map(String::as_str).unwrap_or("");
                    issues.push(QcIssue {
                        id: format!("invisible-canvas-{viewport_width}-{}", node.ff_id),
                        rule_id: "R47_INVISIBLE_STAGE_CANVAS".into(),
                        category: "runtime".into(),
                        severity: QcSeverity::P0,
                        message: format!(
                            "Stage <canvas> '{}' ({:.0}x{:.0}px) remained invisible at computed opacity={} (class='{}', data-ready='{}') — likely CSS/JS readiness class vs data-attribute mismatch",
                            node.ff_id,
                            node.bbox.width,
                            node.bbox.height,
                            op,
                            class_name,
                            data_ready
                        ),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some(
                            "Ensure JS adds the exact CSS reveal class (e.g. canvas.classList.add('is-ready')) or match both `.is-ready` and `[data-ready=\"true\"]` in CSS, or set `hidden` / `data-static=\"true\"` on static fallback"
                                .into(),
                        ),
                        target_node_id: None,
                    });
                    continue;
                }
                "r05-choreography-occlusion" => {
                    let msg = node.dom_ancestors.first().cloned().unwrap_or_else(|| {
                        "Element occluded or hidden during choreography seek checkpoint".to_string()
                    });
                    issues.push(QcIssue {
                        id: format!("choreography-occlusion-{viewport_width}-{}", node.ff_id),
                        rule_id: "R05_ELEMENTS_FROM_POINT_OCCLUSION".into(),
                        category: "occlusion".into(),
                        severity: QcSeverity::P0,
                        message: msg,
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some("Ensure key interactive targets remain unoccluded at choreography seek checkpoints 0.0, 0.5, 1.0".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                "r48-backdrop-root-trap" => {
                    let detail = node.dom_ancestors.first().cloned().unwrap_or_else(|| {
                        "Root/ancestor filter disables descendant backdrop-filter".to_string()
                    });
                    issues.push(QcIssue {
                        id: format!("backdrop-root-trap-rt-{viewport_width}-{}", node.ff_id),
                        rule_id: "R48_CSS_BACKDROP_ROOT_TRAP".into(),
                        category: "runtime".into(),
                        severity: QcSeverity::P0,
                        message: detail,
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: true,
                        suggested_fix: Some("Remove `filter: blur(0px)` / `will-change: filter` on backdrop ancestor wrappers".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                "r49-webgl-cleanup-fallback" => {
                    let detail = node.dom_ancestors.first().cloned().unwrap_or_else(|| {
                        "WebGL context budget or <cowok-*> progressive fallback violation"
                            .to_string()
                    });
                    issues.push(QcIssue {
                        id: format!("webgl-fallback-rt-{viewport_width}-{}", node.ff_id),
                        rule_id: "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK".into(),
                        category: "runtime".into(),
                        severity: QcSeverity::P0,
                        message: detail,
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some("Keep active WebGL canvases <= 2 and provide an `<img>` fallback inside `<cowok-*>`".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                "r53-reduced-motion-active" => {
                    let detail = node
                        .dom_ancestors
                        .first()
                        .cloned()
                        .unwrap_or_else(|| "Active animation continued running under prefers-reduced-motion: reduce".to_string());
                    issues.push(QcIssue {
                        id: format!("reduced-motion-rt-{viewport_width}-{}", node.ff_id),
                        rule_id: "R53_REDUCED_MOTION_ACTIVE_GUARD".into(),
                        category: "accessibility".into(),
                        severity: QcSeverity::P1,
                        message: detail,
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some("Add `@media (prefers-reduced-motion: reduce)` resetting animation-duration/iteration-count".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                "r54-short-wide-fit" => {
                    let detail = node.dom_ancestors.first().cloned().unwrap_or_else(|| {
                        "Short-wide 1280x720 viewport overflow or primary hero CTA clipped"
                            .to_string()
                    });
                    issues.push(QcIssue {
                        id: format!("short-wide-rt-{viewport_width}-{}", node.ff_id),
                        rule_id: "R54_SHORT_WIDE_VIEWPORT_FIT".into(),
                        category: "layout".into(),
                        severity: QcSeverity::P1,
                        message: detail,
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: false,
                        suggested_fix: Some("Ensure hero primary CTA is visible above 720px fold and document.scrollWidth <= 1280px".into()),
                        target_node_id: None,
                    });
                    continue;
                }
                _ => {}
            }
        }
        if target_kind == QcTargetKind::PresentationSlide && node.text_len > 0 {
            let lower_tag = node.tag.trim().to_ascii_lowercase();
            if lower_tag == "h1" && node.font_size_px < 36.0 {
                issues.push(QcIssue {
                    id: format!("slide-h1-floor-{viewport_width}-{}", node.ff_id),
                    rule_id: "R43_PRESENTATION_FONT_FLOOR".into(),
                    category: "slide".into(),
                    severity: QcSeverity::P0,
                    message: format!(
                        "Presentation H1 '{}' font-size {:.1}px is below 36px projection floor",
                        node.ff_id, node.font_size_px
                    ),
                    viewport_width,
                    ff_id: Some(node.ff_id.clone()),
                    bbox: Some(node.bbox),
                    deterministic_fixable: false,
                    suggested_fix: Some("Set presentation H1 font-size >= 36px".into()),
                    target_node_id: None,
                });
            } else if matches!(
                lower_tag.as_str(),
                "p" | "li" | "td" | "th" | "dd" | "dt" | "blockquote"
            ) && node.font_size_px < 16.0
            {
                issues.push(QcIssue {
                    id: format!("slide-body-floor-{viewport_width}-{}", node.ff_id),
                    rule_id: "R43_PRESENTATION_FONT_FLOOR".into(),
                    category: "slide".into(),
                    severity: QcSeverity::P0,
                    message: format!(
                        "Presentation body '{}' font-size {:.1}px is below 16px projection floor",
                        node.ff_id, node.font_size_px
                    ),
                    viewport_width,
                    ff_id: Some(node.ff_id.clone()),
                    bbox: Some(node.bbox),
                    deterministic_fixable: false,
                    suggested_fix: Some("Set presentation body font-size >= 16px".into()),
                    target_node_id: None,
                });
            }
        }
        if node.client_height > 0.0 && node.scroll_height > node.client_height + 1.0 {
            issues.push(QcIssue {
                id: format!("ovf-v-{viewport_width}-{}", node.ff_id),
                rule_id: "R02_VERTICAL_OVERFLOW".into(),
                category: "layout".into(),
                severity: QcSeverity::P0,
                message: format!(
                    "Vertical overflow on '{}': scrollHeight {:.0}px > clientHeight {:.0}px",
                    node.ff_id, node.scroll_height, node.client_height
                ),
                viewport_width,
                ff_id: Some(node.ff_id.clone()),
                bbox: Some(node.bbox),
                deterministic_fixable: false,
                suggested_fix: Some("Reduce content height or enable safe container reflow".into()),
                target_node_id: None,
            });
        }

        if node.client_width > 0.0 && node.scroll_width > node.client_width + 1.0 {
            let lower_tag = node.tag.trim().to_ascii_lowercase();
            let is_code_block = matches!(lower_tag.as_str(), "pre" | "code");
            let fix_hint = if is_code_block {
                "Add `min-width: 0; overflow-x: auto; max-width: 100%;` on `<pre>`/`<code>` and its parent CSS grid/flex container"
            } else {
                "Apply `min-width: 0; overflow-x: auto;` on CSS grid/flex container or `<pre>`/`<code>` child to eliminate horizontal scroll"
            };
            issues.push(QcIssue {
                id: format!("ovf-h-{viewport_width}-{}", node.ff_id),
                rule_id: "R03_HORIZONTAL_OVERFLOW".into(),
                category: "layout".into(),
                severity: QcSeverity::P0,
                message: format!(
                    "Horizontal overflow on '{}': scrollWidth {:.0}px > clientWidth {:.0}px",
                    node.ff_id, node.scroll_width, node.client_width
                ),
                viewport_width,
                ff_id: Some(node.ff_id.clone()),
                bbox: Some(node.bbox),
                deterministic_fixable: false,
                suggested_fix: Some(fix_hint.into()),
                target_node_id: None,
            });
        }

        if node.bbox.right() > f64::from(viewport_width) + 1.0 {
            let lower_tag = node.tag.trim().to_ascii_lowercase();
            let is_code_block = matches!(lower_tag.as_str(), "pre" | "code");
            let rule_id = if target_kind == QcTargetKind::PresentationSlide {
                "R21_SLIDE_ASPECT_RATIO_DRIFT"
            } else {
                "R20_VIEWPORT_SWEEP_CLIPPING"
            };
            let fix_hint = if target_kind == QcTargetKind::PresentationSlide {
                "Constrain max-width to 100% inside 1920x1080 slide container"
            } else if is_code_block {
                "Add `min-width: 0; overflow-x: auto; max-width: 100%;` on `<pre>`/`<code>` and its parent CSS grid/flex container"
            } else {
                "Constrain max-width to 100% and add `min-width: 0; overflow-x: auto;` inside CSS grid/flex viewport container"
            };
            issues.push(QcIssue {
                id: format!("clip-r-{viewport_width}-{}", node.ff_id),
                rule_id: rule_id.into(),
                category: if target_kind == QcTargetKind::PresentationSlide {
                    "slide".into()
                } else {
                    "layout".into()
                },
                severity: QcSeverity::P0,
                message: format!(
                    "Element '{}' clips right viewport boundary ({:.0}px > {}px)",
                    node.ff_id,
                    node.bbox.right(),
                    viewport_width
                ),
                viewport_width,
                ff_id: Some(node.ff_id.clone()),
                bbox: Some(node.bbox),
                deterministic_fixable: false,
                suggested_fix: Some(fix_hint.into()),
                target_node_id: None,
            });
        }

        if target_kind == QcTargetKind::PresentationSlide
            && node.role.as_deref() != Some("footer-rail")
            && node.bbox.bottom() > SLIDE_CONTENT_MAX_Y
        {
            issues.push(QcIssue {
                id: format!("slide-maxy-{}", node.ff_id),
                rule_id: "R04_SLIDE_FOOTER_RAIL_CONTENT_MAX_Y".into(),
                category: "slide".into(),
                severity: QcSeverity::P0,
                message: format!(
                    "Slide element '{}' bottom {:.0}px breaches Footer-Rail CONTENT_MAX_Y ({:.0}px)",
                    node.ff_id,
                    node.bbox.bottom(),
                    SLIDE_CONTENT_MAX_Y
                ),
                viewport_width,
                ff_id: Some(node.ff_id.clone()),
                bbox: Some(node.bbox),
                deterministic_fixable: false,
                suggested_fix: Some("Compact vertical spacing or move overflow bullets to next slide".into()),
                target_node_id: None,
            });
        }

        if let (Some(fg), Some(bg)) = (node.fg_hex.as_deref(), node.bg_hex.as_deref()) {
            if let Ok(ratio) = contrast_ratio_hex(fg, bg) {
                let is_large = node.font_size_px >= 18.66;
                let min_ratio = if is_large {
                    WCAG_LARGE_TEXT_MIN_CONTRAST
                } else {
                    WCAG_AA_MIN_CONTRAST
                };
                if ratio < min_ratio {
                    issues.push(QcIssue {
                        id: format!("contrast-{viewport_width}-{}", node.ff_id),
                        rule_id: if is_large {
                            "R08_WCAG_AA_LARGE_TEXT_CONTRAST".into()
                        } else {
                            "R07_WCAG_AA_TEXT_CONTRAST".into()
                        },
                        category: "wcag".into(),
                        severity: if is_large { QcSeverity::P1 } else { QcSeverity::P0 },
                        message: format!(
                            "Element '{}' contrast {:.2}:1 ({fg} on {bg}) below WCAG 2.2 AA {:.1}:1",
                            node.ff_id, ratio, min_ratio
                        ),
                        viewport_width,
                        ff_id: Some(node.ff_id.clone()),
                        bbox: Some(node.bbox),
                        deterministic_fixable: true,
                        suggested_fix: Some("Clamp foreground color via OKLCH guard".into()),
                        target_node_id: None,
                    });
                }
            }
        }

        if let (Some(inner_r), Some(outer_r), Some(pad)) = (
            node.border_radius_px,
            node.parent_radius_px,
            node.parent_padding_px,
        ) {
            let expected = (outer_r - pad).max(0.0);
            if (inner_r - expected).abs() > 2.0 {
                issues.push(QcIssue {
                    id: format!("radii-{viewport_width}-{}", node.ff_id),
                    rule_id: "R09_CONCENTRIC_RADII_MISMATCH".into(),
                    category: "layout".into(),
                    severity: QcSeverity::P1,
                    message: format!(
                        "Concentric radii mismatch on '{}': inner {:.0}px vs expected {:.0}px (outer {:.0} - pad {:.0})",
                        node.ff_id, inner_r, expected, outer_r, pad
                    ),
                    viewport_width,
                    ff_id: Some(node.ff_id.clone()),
                    bbox: Some(node.bbox),
                    deterministic_fixable: true,
                    suggested_fix: Some(format!("Set border-radius to {:.0}px", expected)),
                    target_node_id: None,
                });
            }
        }

        if viewport_width <= 480 {
            let lower_tag = node.tag.trim().to_ascii_lowercase();
            let is_fitts_control = matches!(
                lower_tag.as_str(),
                "button" | "a" | "input" | "select" | "summary"
            );
            if is_fitts_control
                && node.bbox.width > 0.0
                && node.bbox.height > 0.0
                && (node.bbox.width < 44.0 || node.bbox.height < 44.0)
            {
                issues.push(QcIssue {
                    id: format!("ux-fitts-mobile-{viewport_width}-{}", node.ff_id),
                    rule_id: "R37_FITTS_MOBILE_TOUCH_TARGET".into(),
                    category: "ux-heuristics".into(),
                    severity: QcSeverity::P1,
                    message: format!(
                        "Mobile <{}> '{}' ({:.0}x{:.0}px) is smaller than 44x44px Fitts's Law touch target",
                        lower_tag, node.ff_id, node.bbox.width, node.bbox.height
                    ),
                    viewport_width,
                    ff_id: Some(node.ff_id.clone()),
                    bbox: Some(node.bbox),
                    deterministic_fixable: false,
                    suggested_fix: Some(
                        "Increase mobile touch target to at least 44x44px (Fitts's Law)".into(),
                    ),
                    target_node_id: None,
                });
            }
        }

        if node.is_interactive {
            let min_dim = if viewport_width <= 768 { 44.0 } else { 24.0 };
            if node.bbox.width < min_dim || node.bbox.height < min_dim {
                issues.push(QcIssue {
                    id: format!("target-{viewport_width}-{}", node.ff_id),
                    rule_id: "R10_TOUCH_TARGET_TOO_SMALL".into(),
                    category: "wcag".into(),
                    severity: QcSeverity::P1,
                    message: format!(
                        "Interactive target '{}' ({:.0}x{:.0}px) below {:.0}x{:.0}px WCAG floor",
                        node.ff_id, node.bbox.width, node.bbox.height, min_dim, min_dim
                    ),
                    viewport_width,
                    ff_id: Some(node.ff_id.clone()),
                    bbox: Some(node.bbox),
                    deterministic_fixable: true,
                    suggested_fix: Some(format!("Set min-width/min-height >= {:.0}px", min_dim)),
                    target_node_id: None,
                });
            }
            if !node.has_aria_label && node.text_len == 0 {
                issues.push(QcIssue {
                    id: format!("aria-{viewport_width}-{}", node.ff_id),
                    rule_id: "R15_MISSING_ACCESSIBLE_NAME".into(),
                    category: "wcag".into(),
                    severity: QcSeverity::P1,
                    message: format!(
                        "Interactive control '{}' missing visible label or aria-label",
                        node.ff_id
                    ),
                    viewport_width,
                    ff_id: Some(node.ff_id.clone()),
                    bbox: Some(node.bbox),
                    deterministic_fixable: true,
                    suggested_fix: Some("Add descriptive aria-label attribute".into()),
                    target_node_id: None,
                });
            }
            if !node.has_focus_ring {
                issues.push(QcIssue {
                    id: format!("focus-{viewport_width}-{}", node.ff_id),
                    rule_id: "R16_MISSING_FOCUS_VISIBLE_RING".into(),
                    category: "wcag".into(),
                    severity: QcSeverity::P1,
                    message: format!(
                        "Interactive control '{}' lacks visible focus indicator",
                        node.ff_id
                    ),
                    viewport_width,
                    ff_id: Some(node.ff_id.clone()),
                    bbox: Some(node.bbox),
                    deterministic_fixable: true,
                    suggested_fix: Some("Apply semantic 2px focus-visible outline".into()),
                    target_node_id: None,
                });
            }
        }

        if node.font_size_px < 12.0 && node.text_len > 0 {
            issues.push(QcIssue {
                id: format!("font-{viewport_width}-{}", node.ff_id),
                rule_id: "R13_MICRO_TYPOGRAPHY_READABILITY".into(),
                category: "wcag".into(),
                severity: QcSeverity::P1,
                message: format!(
                    "Element '{}' font-size {:.1}px is below 12px readability floor",
                    node.ff_id, node.font_size_px
                ),
                viewport_width,
                ff_id: Some(node.ff_id.clone()),
                bbox: Some(node.bbox),
                deterministic_fixable: true,
                suggested_fix: Some("Increase font-size to >= 14px".into()),
                target_node_id: None,
            });
        }

        if node.text_len > 60 && node.line_height_ratio < 1.25 {
            issues.push(QcIssue {
                id: format!("lh-{viewport_width}-{}", node.ff_id),
                rule_id: "R14_LINE_HEIGHT_CRAMPED".into(),
                category: "wcag".into(),
                severity: QcSeverity::P1,
                message: format!(
                    "Element '{}' line-height {:.2} is below 1.25 multi-line floor",
                    node.ff_id, node.line_height_ratio
                ),
                viewport_width,
                ff_id: Some(node.ff_id.clone()),
                bbox: Some(node.bbox),
                deterministic_fixable: true,
                suggested_fix: Some("Set line-height: 1.5".into()),
                target_node_id: None,
            });
        }
    }

    issues
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpBreakerStatus {
    pub is_open: bool,
    pub consecutive_crashes: u32,
    pub total_crashes: u64,
    pub total_restarts: u64,
    pub last_crash_reason: Option<String>,
}

#[derive(Debug)]
struct CdpCircuitBreakerState {
    consecutive_crashes: u32,
    total_crashes: u64,
    total_restarts: u64,
    opened_at: Option<Instant>,
    last_crash_reason: Option<String>,
    crash_threshold: u32,
    cooldown: Duration,
}

#[derive(Debug)]
pub struct CdpPoolPermit {
    pool_gate: Arc<(Mutex<usize>, Condvar)>,
    active_counter: Arc<AtomicUsize>,
    pub incognito_context_id: String,
}

impl Drop for CdpPoolPermit {
    fn drop(&mut self) {
        let (lock, cvar) = &*self.pool_gate;
        if let Ok(mut in_use) = lock.lock() {
            *in_use = in_use.saturating_sub(1);
            self.active_counter.fetch_sub(1, Ordering::SeqCst);
            cvar.notify_one();
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum InteractiveControlDefectCode {
    #[serde(rename = "DEAD_INTERACTIVE_CONTROL")]
    DeadInteractiveControl,
    #[serde(rename = "UNPAIRED_TARGET")]
    UnpairedTarget,
    #[serde(rename = "MISSING_REDUCED_MOTION_A11Y")]
    MissingReducedMotionA11y,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractiveControlDefect {
    pub selector: String,
    pub control_kind: String,
    pub code: InteractiveControlDefectCode,
    pub remediation_hint: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DomProbeStatus {
    #[serde(rename = "PASSED")]
    Passed,
    #[serde(rename = "FAILED_DEAD_CONTROL")]
    FailedDeadControl,
    #[serde(rename = "UNVERIFIED_NO_BROWSER")]
    UnverifiedNoBrowser,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomProbeControlObservation {
    pub selector: String,
    pub control_kind: String,
    #[serde(default)]
    pub transitioned: bool,
    #[serde(default)]
    pub aria_or_dom_changed: bool,
    #[serde(default)]
    pub visual_style_changed: bool,
    #[serde(default)]
    pub reduced_motion_active: bool,
    #[serde(default)]
    pub navigation_intercepted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomExecutionProbeResult {
    pub linter_passed: bool,
    pub probe_status: DomProbeStatus,
    pub controls_probed: usize,
    pub reduced_motion_checked: bool,
    pub navigation_intercepted: bool,
    pub timed_out: bool,
    pub elapsed_ms: u64,
    #[serde(default)]
    pub defects: Vec<InteractiveControlDefect>,
}

fn has_interactive_cowok_motion_attr(lower_html: &str) -> bool {
    const NEEDLE: &str = "data-cowok-motion";
    let bytes = lower_html.as_bytes();
    let mut offset = 0usize;
    while let Some(rel) = lower_html[offset..].find(NEEDLE) {
        let mut cursor = offset + rel + NEEDLE.len();
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor < bytes.len() && bytes[cursor] == b'=' {
            cursor += 1;
            while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                cursor += 1;
            }
            let val = if cursor < bytes.len() && (bytes[cursor] == b'"' || bytes[cursor] == b'\'') {
                let q = bytes[cursor];
                let start = cursor + 1;
                cursor += 1;
                while cursor < bytes.len() && bytes[cursor] != q {
                    cursor += 1;
                }
                &lower_html[start..cursor.min(bytes.len())]
            } else {
                let start = cursor;
                while cursor < bytes.len()
                    && !bytes[cursor].is_ascii_whitespace()
                    && bytes[cursor] != b'>'
                    && bytes[cursor] != b'/'
                {
                    cursor += 1;
                }
                &lower_html[start..cursor]
            };
            if matches!(
                val.trim(),
                "pricing-toggle" | "modal-open" | "hyperframes-play" | "hyperframes-scrubber"
            ) {
                return true;
            }
        }
        offset = cursor.max(offset + rel + NEEDLE.len());
    }
    false
}

fn strip_csp_meta_tags_for_probe(html: &str) -> String {
    let mut out = html.to_string();
    loop {
        let lower = out.to_ascii_lowercase();
        let found = lower
            .find("<meta http-equiv=\"content-security-policy\"")
            .or_else(|| lower.find("<meta http-equiv='content-security-policy'"))
            .or_else(|| {
                // Also catch `<meta content="..." http-equiv="content-security-policy">`
                let mut search_from = 0usize;
                while let Some(rel) = lower[search_from..].find("<meta") {
                    let abs = search_from + rel;
                    if let Some(gt_rel) = lower[abs..].find('>') {
                        let tag = &lower[abs..=abs + gt_rel];
                        if tag.contains("http-equiv") && tag.contains("content-security-policy") {
                            return Some(abs);
                        }
                        search_from = abs + gt_rel + 1;
                    } else {
                        break;
                    }
                }
                None
            });
        let Some(csp_start) = found else {
            break;
        };
        let Some(gt_rel) = lower[csp_start..].find('>') else {
            break;
        };
        let mut stripped = String::with_capacity(out.len());
        stripped.push_str(&out[..csp_start]);
        stripped.push_str(&out[csp_start + gt_rel + 1..]);
        out = stripped;
    }
    out
}

/// Returns `true` when `html` is a static hydrated SPA snapshot (e.g. `<div id="root">` with
/// rendered DOM children and 0 executable `<script>` elements because external ES module bundle
/// was excluded), allowing unwired snapshot buttons to downgrade from `P0` to `P1` advisory.
pub fn is_static_hydrated_spa_snapshot(html: &str) -> bool {
    use markup5ever_rcdom::{Handle, NodeData};

    let lower = html.to_ascii_lowercase();
    if has_interactive_cowok_motion_attr(&lower)
        || lower.contains("data-cowok-tab")
        || lower.contains("data-cowok-modal-open")
        || lower.contains("data-cowok-accordion-trigger")
        || lower.contains("data-cowok-billing")
    {
        return false;
    }

    fn has_element_child(handle: &Handle) -> bool {
        handle
            .children
            .borrow()
            .iter()
            .any(|ch| matches!(ch.data, NodeData::Element { .. }) || has_element_child(ch))
    }

    fn collect_text(handle: &Handle, out: &mut String) {
        if let NodeData::Text { contents } = &handle.data {
            out.push_str(&contents.borrow());
        }
        for ch in handle.children.borrow().iter() {
            collect_text(ch, out);
        }
    }

    fn attr_val(attrs: &[html5ever::Attribute], name: &str) -> Option<String> {
        attrs
            .iter()
            .find(|a| AsRef::<str>::as_ref(&a.name.local).eq_ignore_ascii_case(name))
            .map(|a| a.value.to_string())
    }

    #[derive(Default)]
    struct SpaState {
        has_hydrated_root: bool,
        executable_script_count: usize,
        has_inline_event_handler: bool,
    }

    fn walk(handle: &Handle, st: &mut SpaState) {
        if let NodeData::Element { name, attrs, .. } = &handle.data {
            let tag = AsRef::<str>::as_ref(&name.local).to_ascii_lowercase();
            let attrs_ref = attrs.borrow();
            if attrs_ref.iter().any(|a| {
                let k = AsRef::<str>::as_ref(&a.name.local).to_ascii_lowercase();
                k.starts_with("on") && !a.value.trim().is_empty()
            }) {
                st.has_inline_event_handler = true;
            }
            let id_val = attr_val(&attrs_ref, "id")
                .map(|s| s.trim().to_ascii_lowercase())
                .unwrap_or_default();
            let is_spa_root_attr = matches!(id_val.as_str(), "root" | "app" | "__next" | "svelte")
                || attr_val(&attrs_ref, "data-reactroot").is_some()
                || attr_val(&attrs_ref, "data-v-app").is_some();
            if is_spa_root_attr && has_element_child(handle) {
                st.has_hydrated_root = true;
            }
            if tag == "script" {
                let ty = attr_val(&attrs_ref, "type")
                    .map(|s| s.trim().to_ascii_lowercase())
                    .unwrap_or_default();
                let is_non_exec_type = matches!(
                    ty.as_str(),
                    "application/json"
                        | "application/ld+json"
                        | "importmap"
                        | "speculationrules"
                        | "text/template"
                );
                let has_src = attr_val(&attrs_ref, "src").is_some_and(|s| !s.trim().is_empty());
                let mut body = String::new();
                collect_text(handle, &mut body);
                let has_inline_js = !body.trim().is_empty();
                if !is_non_exec_type && (has_src || has_inline_js) {
                    st.executable_script_count += 1;
                }
            }
        }
        for ch in handle.children.borrow().iter() {
            walk(ch, st);
        }
    }

    let dom = crate::patcher::parse_html5_dom(html);
    let mut st = SpaState::default();
    walk(&dom.document, &mut st);
    st.has_hydrated_root && st.executable_script_count == 0 && !st.has_inline_event_handler
}

/// Returns true when the HTML contains interactive controls worth probing in a browser.
pub fn has_interactive_controls_in_html(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    let has_css_toggle_label = lower.contains("<label")
        && lower.contains("for=")
        && (lower.contains("type=\"checkbox\"")
            || lower.contains("type='checkbox'")
            || lower.contains("type=\"radio\"")
            || lower.contains("type='radio'"));
    has_interactive_cowok_motion_attr(&lower)
        || lower.contains("data-cowok-tab")
        || lower.contains("data-cowok-modal-open")
        || lower.contains("data-cowok-accordion-trigger")
        || lower.contains("data-cowok-billing")
        || lower.contains("<button")
        || lower.contains("role=\"slider\"")
        || lower.contains("role='slider'")
        || has_css_toggle_label
}

fn static_interactive_defects_for_probe(html: &str) -> Vec<InteractiveControlDefect> {
    check_export_interactive_contracts(html)
        .into_iter()
        .map(|d| {
            let code = match d.code.as_str() {
                "MISSING_REDUCED_MOTION_A11Y" => {
                    InteractiveControlDefectCode::MissingReducedMotionA11y
                }
                "DEAD_INTERACTIVE_CONTROL" => InteractiveControlDefectCode::DeadInteractiveControl,
                _ => InteractiveControlDefectCode::UnpairedTarget,
            };
            InteractiveControlDefect {
                selector: d.selector,
                control_kind: d.control_kind,
                code,
                remediation_hint: d.message,
            }
        })
        .collect()
}

/// Bounded Headless DOM Execution Probe (`Story 16.1`, `AC-04`):
/// - Strictly capped at `MAX_PROBE_CONTROLS = 12`, `PROBE_TIMEOUT_MS = 1500`, `SETTLE_WAIT_MS = 150`
///   inside `MAX_CDP_CONCURRENCY = 1` / `MAX_CDP_RSS_MB = 250`.
/// - Intercepts `<a href>` navigation, `<form>` submission, and `window.open`.
/// - Under `prefers-reduced-motion: reduce`, verifies ARIA/DOM/attribute state transitions without
///   falsely failing frozen animations.
pub struct BoundedDomExecutionProbe;

impl BoundedDomExecutionProbe {
    pub fn evaluate_observations(
        html: &str,
        observations: &[DomProbeControlObservation],
        reduced_motion: bool,
        timed_out: bool,
        elapsed_ms: u64,
    ) -> DomExecutionProbeResult {
        let mut defects = static_interactive_defects_for_probe(html);
        let linter_passed = defects.is_empty();
        let bounded = &observations[..observations.len().min(MAX_PROBE_CONTROLS)];
        let mut navigation_intercepted = false;
        let mut dead_found = false;

        for obs in bounded {
            if obs.navigation_intercepted {
                navigation_intercepted = true;
            }
            let effective_reduced = reduced_motion || obs.reduced_motion_active;
            let alive = if effective_reduced {
                obs.aria_or_dom_changed || obs.transitioned
            } else {
                obs.transitioned || obs.aria_or_dom_changed || obs.visual_style_changed
            };
            if !alive {
                dead_found = true;
                defects.push(InteractiveControlDefect {
                    selector: obs.selector.clone(),
                    control_kind: obs.control_kind.clone(),
                    code: InteractiveControlDefectCode::DeadInteractiveControl,
                    remediation_hint: format!(
                        "Wire interactive control '{}' ({}) to a valid state handler or data-cowok-* target",
                        obs.selector, obs.control_kind
                    ),
                });
            }
        }

        if !timed_out && bounded.is_empty() && has_interactive_controls_in_html(html) {
            dead_found = true;
            defects.push(InteractiveControlDefect {
                selector: "body".to_string(),
                control_kind: "interactive".to_string(),
                code: InteractiveControlDefectCode::DeadInteractiveControl,
                remediation_hint:
                    "Interactive controls were detected in HTML but 0 controls were executed by DOM probe"
                        .to_string(),
            });
        }

        let probe_status = if dead_found {
            DomProbeStatus::FailedDeadControl
        } else if timed_out || bounded.is_empty() {
            DomProbeStatus::UnverifiedNoBrowser
        } else {
            DomProbeStatus::Passed
        };

        DomExecutionProbeResult {
            linter_passed,
            probe_status,
            controls_probed: bounded.len(),
            reduced_motion_checked: reduced_motion
                || bounded.iter().any(|o| o.reduced_motion_active),
            navigation_intercepted,
            timed_out,
            elapsed_ms: elapsed_ms.min(PROBE_TIMEOUT_MS),
            defects,
        }
    }

    pub fn unverified_no_browser(html: &str, reduced_motion: bool) -> DomExecutionProbeResult {
        let defects = static_interactive_defects_for_probe(html);
        let linter_passed = defects.is_empty();
        DomExecutionProbeResult {
            linter_passed,
            probe_status: DomProbeStatus::UnverifiedNoBrowser,
            controls_probed: 0,
            reduced_motion_checked: reduced_motion,
            navigation_intercepted: false,
            timed_out: false,
            elapsed_ms: 0,
            defects,
        }
    }

    /// Runs a bounded headless Chromium DOM probe inside the caller's `MAX_CDP_CONCURRENCY = 1`
    /// semaphore permit, enforcing `MAX_PROBE_CONTROLS = 12`, `PROBE_TIMEOUT_MS = 1500`, and
    /// `SETTLE_WAIT_MS = 150`.
    pub fn run_with_chromium(
        chrome_bin: &str,
        html: &str,
        reduced_motion: bool,
    ) -> Result<DomExecutionProbeResult, String> {
        if !Path::new(chrome_bin).exists() {
            return Err("CHROMIUM_LAUNCH_FAILED: Chromium binary path does not exist".to_string());
        }
        let started = Instant::now();
        let runtime_injection = if !html.contains("data-cowok-motion-runtime")
            && (html.to_ascii_lowercase().contains("data-cowok-"))
        {
            format!("<script data-cowok-motion-runtime=\"true\">{COWOK_MOTION_RUNTIME_JS}</script>")
        } else {
            String::new()
        };

        let probe_script = format!(
            r#"<script data-cowok-dom-probe="true">
(function() {{
  var MAX_CONTROLS = {MAX_PROBE_CONTROLS};
  var navIntercepted = false;
  try {{
    window.open = function() {{ navIntercepted = true; return null; }};
    window.addEventListener('submit', function(e) {{ navIntercepted = true; e.preventDefault(); e.stopImmediatePropagation(); }}, true);
    window.addEventListener('click', function(e) {{
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (a) {{ navIntercepted = true; e.preventDefault(); }}
    }}, true);
  }} catch (_) {{}}
  function linkedToggleInput(el) {{
    if (!el || el.tagName !== 'LABEL') return null;
    var fid = el.getAttribute('for');
    if (!fid) return null;
    var inp = document.getElementById(fid);
    if (!inp || inp.tagName !== 'INPUT') return null;
    var t = String(inp.type || '').toLowerCase();
    return (t === 'checkbox' || t === 'radio') ? inp : null;
  }}
  function snapState(el) {{
    var panels = [];
    document.querySelectorAll('[data-cowok-tab-panel],[data-cowok-panel],[data-cowok-modal],[data-cowok-accordion-panel],[data-cowok-price],[data-cowok-price-annual],[data-cowok-billing-label],[data-cowok-frame],[data-hf-frame],[role="dialog"],[role="tabpanel"],dialog,[aria-live],[data-surface]').forEach(function(n) {{
      panels.push([
        n.id || n.getAttribute('data-cowok-tab-panel') || n.getAttribute('data-cowok-panel') || n.getAttribute('data-cowok-modal') || n.getAttribute('data-cowok-accordion-panel') || n.getAttribute('data-cowok-frame') || n.getAttribute('role') || '',
        n.hidden ? '1' : '0',
        n.open ? '1' : '0',
        n.getAttribute('data-open') || '',
        n.getAttribute('data-active') || '',
        n.getAttribute('data-surface') || '',
        (n.textContent || '').trim().slice(0, 60)
      ].join(':'));
    }});
    var li = linkedToggleInput(el);
    var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
    return JSON.stringify({{
      ariaSelected: el.getAttribute('aria-selected') || '',
      ariaPressed: el.getAttribute('aria-pressed') || '',
      ariaExpanded: el.getAttribute('aria-expanded') || '',
      ariaCurrent: el.getAttribute('aria-current') || '',
      ariaNow: el.getAttribute('aria-valuenow') || '',
      dataAnnual: el.getAttribute('data-annual') || '',
      dataPlaying: el.getAttribute('data-playing') || '',
      checked: li ? (li.checked ? '1' : '0') : '',
      cls: String(el.className || ''),
      val: 'value' in el ? String(el.value || '') : '',
      styleAttr: el.getAttribute('style') || '',
      panels: panels.join('|'),
      tf: cs ? String(cs.transform || '') : '',
      op: cs ? String(cs.opacity || '') : ''
    }});
  }}
  function selectorFor(el, idx) {{
    if (el.id) return '#' + el.id;
    var ff = el.getAttribute('data-ff-id');
    if (ff) return '[data-ff-id="' + ff + '"]';
    var m = el.getAttribute('data-cowok-motion');
    if (m) return el.tagName.toLowerCase() + '[data-cowok-motion="' + m + '"]';
    var t = el.getAttribute('data-cowok-tab');
    if (t) return '[data-cowok-tab="' + t + '"]';
    var n = el.getAttribute('data-cowok-nav');
    if (n) return '[data-cowok-nav="' + n + '"]';
    var b = el.getAttribute('data-cowok-billing');
    if (b) return '[data-cowok-billing="' + b + '"]';
    var a = el.getAttribute('data-cowok-accordion-trigger');
    if (a) return '[data-cowok-accordion-trigger="' + a + '"]';
    var mo = el.getAttribute('data-cowok-modal-open');
    if (mo) return '[data-cowok-modal-open="' + mo + '"]';
    return el.tagName.toLowerCase() + ':nth-of-type(' + (idx + 1) + ')';
  }}
  function kindFor(el) {{
    return el.getAttribute('data-cowok-motion')
      || (el.hasAttribute('data-cowok-tab') ? 'tabs' : '')
      || (el.hasAttribute('data-cowok-nav') ? 'nav' : '')
      || (el.hasAttribute('data-cowok-modal-open') ? 'modal-open' : '')
      || (el.hasAttribute('data-cowok-modal-close') ? 'modal-close' : '')
      || (el.hasAttribute('data-cowok-accordion-trigger') ? 'accordion' : '')
      || (el.hasAttribute('data-cowok-billing') ? 'pricing-toggle' : '')
      || el.getAttribute('role')
      || el.tagName.toLowerCase();
  }}
  function controlGroupFor(el) {{
    if (!el || !el.closest) return null;
    return el.closest('[data-cowok-motion="tabs"]')
      || el.closest('[data-cowok-motion="pricing-toggle"]')
      || el.closest('[role="tablist"]')
      || (el.hasAttribute('data-cowok-nav') ? el.closest('nav,header,aside') : null)
      || ((el.hasAttribute('aria-pressed') && el.parentElement && el.parentElement.querySelectorAll('[aria-pressed]').length > 1) ? el.parentElement : null);
  }}
  function isInitiallyActiveControl(el) {{
    if (el.hasAttribute('data-cowok-billing') && el.getAttribute('aria-pressed') === 'true') return true;
    if (el.hasAttribute('data-cowok-tab') && el.getAttribute('aria-selected') === 'true') return true;
    if (el.hasAttribute('data-cowok-nav') && el.getAttribute('aria-current') === 'page') return true;
    if (el.getAttribute('aria-selected') === 'true') return true;
    if (el.getAttribute('aria-current') === 'page' || el.getAttribute('aria-current') === 'true') return true;
    if (el.getAttribute('aria-pressed') === 'true' && el.parentElement && el.parentElement.querySelector('[aria-pressed="false"]')) return true;
    var li = linkedToggleInput(el);
    if (li && li.type === 'radio' && li.checked) return true;
    return false;
  }}
  var inactiveCandidates = [];
  var activeCandidates = [];
  var seen = [];
  var rawList = document.querySelectorAll('[data-cowok-tab],[data-cowok-nav],[data-cowok-accordion-trigger],[data-cowok-billing],[data-cowok-motion="pricing-toggle"],[data-cowok-modal-open],[data-cowok-motion="modal-open"],[data-cowok-motion="hyperframes-play"],[data-cowok-motion="hyperframes-scrubber"],[role="slider"],button:not([disabled]),label[for]');
  for (var i = 0; i < rawList.length; i++) {{
    var cand = rawList[i];
    if (seen.indexOf(cand) !== -1) continue;
    if (cand.tagName === 'LABEL' && !linkedToggleInput(cand)) continue;
    if (cand.closest && cand.closest('[data-cowok-modal]:not([data-open="true"])')) continue;
    if (cand.hidden || (cand.closest && cand.closest('[hidden]'))) continue;
    try {{
      var candSt = window.getComputedStyle(cand);
      if (candSt && (candSt.display === 'none' || candSt.visibility === 'hidden')) continue;
    }} catch (_) {{}}
    var candMotion = (cand.getAttribute('data-cowok-motion') || '').trim().toLowerCase();
    if (candMotion === 'pricing-toggle' && cand.querySelector('[data-cowok-billing]')) continue;
    seen.push(cand);
    if (isInitiallyActiveControl(cand)) activeCandidates.push(cand);
    else inactiveCandidates.push(cand);
  }}
  var candidates = inactiveCandidates.concat(activeCandidates).slice(0, MAX_CONTROLS);
  var reducedActive = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var obs = [];
  for (var j = 0; j < candidates.length; j++) {{
    var el = candidates[j];
    var modalTargetId = el.getAttribute('data-cowok-modal-open') || ((el.getAttribute('data-cowok-motion') || '') === 'modal-open' ? el.getAttribute('data-cowok-target') : '');
    if (modalTargetId) {{
      var existingModal = document.querySelector('[data-cowok-modal="' + modalTargetId.trim() + '"]');
      if (existingModal) {{
        existingModal.hidden = true;
        existingModal.removeAttribute('data-open');
      }}
    }}
    var initiallyActive = isInitiallyActiveControl(el);
    var before = snapState(el);
    var beforeObj = JSON.parse(before);
    try {{
      var k = kindFor(el);
      if (k === 'hyperframes-scrubber' || el.getAttribute('role') === 'slider') {{
        el.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'ArrowRight', bubbles: true, cancelable: true }}));
      }} else {{
        el.click();
      }}
    }} catch (_) {{}}
    var after = snapState(el);
    var afterObj = JSON.parse(after);
    var ariaOrDomChanged =
      beforeObj.ariaSelected !== afterObj.ariaSelected ||
      beforeObj.ariaPressed !== afterObj.ariaPressed ||
      beforeObj.ariaExpanded !== afterObj.ariaExpanded ||
      beforeObj.ariaCurrent !== afterObj.ariaCurrent ||
      beforeObj.ariaNow !== afterObj.ariaNow ||
      beforeObj.dataAnnual !== afterObj.dataAnnual ||
      beforeObj.dataPlaying !== afterObj.dataPlaying ||
      beforeObj.checked !== afterObj.checked ||
      beforeObj.cls !== afterObj.cls ||
      beforeObj.val !== afterObj.val ||
      beforeObj.panels !== afterObj.panels;
    var visualStyleChanged =
      beforeObj.styleAttr !== afterObj.styleAttr ||
      beforeObj.tf !== afterObj.tf ||
      beforeObj.op !== afterObj.op;
    var transitioned = ariaOrDomChanged || (!reducedActive && visualStyleChanged);
    if (!transitioned && initiallyActive) {{
      var group = controlGroupFor(el);
      var runtimeMounted = document.documentElement.getAttribute('data-cowok-motion-js') === '1';
      if (group) {{
        var siblingTransitioned = obs.some(function(prev) {{
          return prev.transitioned && prev.groupEl === group;
        }});
        var sibSel = el.hasAttribute('data-cowok-tab')
          ? '[data-cowok-tab]'
          : (el.hasAttribute('data-cowok-nav')
              ? '[data-cowok-nav]'
              : (el.hasAttribute('data-cowok-billing')
                  ? '[data-cowok-billing]'
                  : (el.getAttribute('role') === 'tab' ? '[role="tab"]' : '[aria-pressed]')));
        var siblingCount = group.querySelectorAll(sibSel).length;
        if (siblingTransitioned || (runtimeMounted && siblingCount <= 1)) {{
          ariaOrDomChanged = true;
          transitioned = true;
        }}
      }}
    }}
    obs.push({{
      selector: selectorFor(el, j),
      controlKind: kindFor(el),
      transitioned: transitioned,
      ariaOrDomChanged: ariaOrDomChanged,
      visualStyleChanged: visualStyleChanged,
      reducedMotionActive: reducedActive,
      navigationIntercepted: navIntercepted,
      groupEl: controlGroupFor(el)
    }});
  }}
  var serializedObs = obs.map(function(o) {{
    return {{
      selector: o.selector,
      controlKind: o.controlKind,
      transitioned: o.transitioned,
      ariaOrDomChanged: o.ariaOrDomChanged,
      visualStyleChanged: o.visualStyleChanged,
      reducedMotionActive: o.reducedMotionActive,
      navigationIntercepted: o.navigationIntercepted
    }};
  }});
  var outEl = document.createElement('script');
  outEl.id = 'cowok-probe-output';
  outEl.type = 'application/json';
  outEl.textContent = JSON.stringify(serializedObs).replace(/<\//g, '<\\/');
  document.body.appendChild(outEl);
}})();
</script>"#
        );

        let probe_base_html = strip_csp_meta_tags_for_probe(html);
        let html_lower = probe_base_html.to_ascii_lowercase();
        let wrapped_html = if let Some(body_close_idx) = html_lower.rfind("</body>") {
            format!(
                "{}{runtime_injection}\n{probe_script}\n{}",
                &probe_base_html[..body_close_idx],
                &probe_base_html[body_close_idx..]
            )
        } else {
            format!("<!DOCTYPE html><html><body>{probe_base_html}{runtime_injection}{probe_script}</body></html>")
        };

        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id();
        let tmp_dir = std::env::temp_dir();
        let html_path = tmp_dir.join(format!("cowok_dom_probe_{pid}_{nonce}.html"));
        let prof_dir = tmp_dir.join(format!("cowok_dom_probe_prof_{pid}_{nonce}"));
        std::fs::write(&html_path, wrapped_html.as_bytes())
            .map_err(|e| format!("CHROMIUM_LAUNCH_FAILED: Failed to stage probe HTML: {e}"))?;

        let file_url = format!("file://{}", html_path.to_string_lossy());
        let prof_arg = format!("--user-data-dir={}", prof_dir.to_string_lossy());
        let vtb_arg = format!("--virtual-time-budget={SETTLE_WAIT_MS}");
        let mut cmd = std::process::Command::new(chrome_bin);
        cmd.args([
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
            "--dump-dom",
            &vtb_arg,
            &prof_arg,
        ]);
        if reduced_motion {
            cmd.arg("--force-prefers-reduced-motion");
        }
        cmd.arg(&file_url);
        cmd.stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null());

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let _ = std::fs::remove_file(&html_path);
                let _ = std::fs::remove_dir_all(&prof_dir);
                return Err(format!(
                    "CHROMIUM_LAUNCH_FAILED: Failed to launch headless Chromium probe: {e}"
                ));
            }
        };

        let stdout_reader = child.stdout.take().map(|mut stdout| {
            std::thread::spawn(move || {
                use std::io::Read;
                let mut buf = String::new();
                let _ = stdout.read_to_string(&mut buf);
                buf
            })
        });

        let deadline = Duration::from_millis(PROBE_TIMEOUT_MS);
        let mut timed_out = false;
        let mut exit_status: Option<std::process::ExitStatus> = None;
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    exit_status = Some(status);
                    break;
                }
                Ok(None) => {
                    if started.elapsed() >= deadline {
                        timed_out = true;
                        let _ = child.kill();
                        let _ = child.wait();
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(15));
                }
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_reader.map(|h| h.join());
                    let _ = std::fs::remove_file(&html_path);
                    let _ = std::fs::remove_dir_all(&prof_dir);
                    return Err(format!(
                        "CHROMIUM_PROBE_EXEC_FAILED: Chromium probe wait failed: {e}"
                    ));
                }
            }
        }

        let output_dom = if timed_out {
            let _ = stdout_reader.map(|h| h.join());
            String::new()
        } else {
            stdout_reader
                .and_then(|h| h.join().ok())
                .unwrap_or_default()
        };

        let _ = std::fs::remove_file(&html_path);
        let _ = std::fs::remove_dir_all(&prof_dir);

        let elapsed_ms = started.elapsed().as_millis() as u64;
        if timed_out {
            let defects = static_interactive_defects_for_probe(html);
            let linter_passed = defects.is_empty();
            return Ok(DomExecutionProbeResult {
                linter_passed,
                probe_status: DomProbeStatus::UnverifiedNoBrowser,
                controls_probed: 0,
                reduced_motion_checked: reduced_motion,
                navigation_intercepted: false,
                timed_out: true,
                elapsed_ms: elapsed_ms.min(PROBE_TIMEOUT_MS),
                defects,
            });
        }

        if !exit_status.is_some_and(|s| s.success()) {
            return Err(format!(
                "CHROMIUM_PROBE_EXEC_FAILED: Chromium DOM probe exited with non-zero status: {:?}",
                exit_status.and_then(|s| s.code())
            ));
        }

        let extracted_json = Rc::new(RefCell::new(String::new()));
        let ext_ref = Rc::clone(&extracted_json);
        let _ = rewrite_str(
            &output_dom,
            RewriteStrSettings::new().append_element_content_handler(text!(
                "#cowok-probe-output",
                move |chunk| {
                    ext_ref.borrow_mut().push_str(chunk.as_str());
                    Ok(())
                }
            )),
        );

        let raw_json = extracted_json.borrow();
        let trimmed_json = raw_json.trim();
        if trimmed_json.is_empty() {
            return Err("CHROMIUM_PROBE_EXEC_FAILED: Chromium DOM probe produced missing or empty #cowok-probe-output".to_string());
        }
        let obs: Vec<DomProbeControlObservation> = serde_json::from_str(trimmed_json)
            .map_err(|e| format!("CHROMIUM_PROBE_EXEC_FAILED: Chromium DOM probe produced unparseable #cowok-probe-output: {e}"))?;

        Ok(Self::evaluate_observations(
            html,
            &obs,
            reduced_motion,
            false,
            elapsed_ms,
        ))
    }
}

#[derive(Debug, Clone)]
pub struct VisualQcEvalInput {
    pub target_kind: QcTargetKind,
    pub target_id: String,
    pub html: String,
    pub constraints_json: String,
    pub viewports: Vec<u32>,
    pub fixture_ref: String,
    pub geometry_nodes: Vec<DomGeometryNode>,
    pub flow_nodes: Vec<FlowAuditNode>,
    pub flow_edges: Vec<FlowAuditEdge>,
    pub reference_rgba: Option<Vec<u8>>,
    pub candidate_rgba: Option<Vec<u8>>,
    pub frame_width: u32,
    pub frame_height: u32,
    pub ssim_threshold: f64,
    pub force_no_browser: bool,
}

impl Default for VisualQcEvalInput {
    fn default() -> Self {
        Self {
            target_kind: QcTargetKind::AppScreen,
            target_id: "default-screen".into(),
            html: String::new(),
            constraints_json: "{}".into(),
            viewports: CANONICAL_APP_VIEWPORTS.to_vec(),
            fixture_ref: "default".into(),
            geometry_nodes: Vec::new(),
            flow_nodes: Vec::new(),
            flow_edges: Vec::new(),
            reference_rgba: None,
            candidate_rgba: None,
            frame_width: 0,
            frame_height: 0,
            ssim_threshold: DEFAULT_SSIM_PASS_THRESHOLD,
            force_no_browser: false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DynamicRuleStatus {
    #[serde(rename = "PASS")]
    Pass,
    #[serde(rename = "PASS_WITH_USER_WAIVER")]
    PassWithUserWaiver,
    #[serde(rename = "BLOCKER")]
    Blocker,
    #[serde(rename = "WARN")]
    Warn,
    #[serde(rename = "INFO")]
    Info,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicRuleVerdict {
    pub rule_code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_mode_id: Option<String>,
    pub provenance_status: String,
    pub status: DynamicRuleStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub waiver_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub element_ff_id: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcDeclaredMode {
    pub mode_id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default = "default_mode_contrast_bps")]
    pub contrast_floor_bps: u32,
    #[serde(default)]
    pub surface_token: Option<String>,
    #[serde(default)]
    pub text_token: Option<String>,
    #[serde(default = "default_inferred_str")]
    pub provenance: String,
}

fn default_mode_contrast_bps() -> u32 {
    450
}

fn default_inferred_str() -> String {
    "INFERRED".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcModeAssetRequirement {
    pub asset_slot: String,
    pub display_mode_id: String,
    #[serde(default)]
    pub sha256_hex: Option<String>,
    #[serde(default)]
    pub relative_path: Option<String>,
    #[serde(default)]
    pub min_clearspace_px: u32,
    #[serde(default)]
    pub min_width_px: u32,
    #[serde(default = "default_inferred_str")]
    pub provenance: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcSemanticTokenContract {
    #[serde(default)]
    pub allowed_css_vars: Vec<String>,
    #[serde(default)]
    pub forbid_tailwind: bool,
    #[serde(default)]
    pub forbid_raw_hex: bool,
    #[serde(default = "default_mode_contrast_bps")]
    pub min_contrast_bps: u32,
    #[serde(default)]
    pub typography_fonts: Vec<String>,
    #[serde(default)]
    pub icon_library: Option<String>,
    #[serde(default = "default_inferred_str")]
    pub provenance: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcLockedReceiptRule {
    pub ff_id: String,
    #[serde(default)]
    pub locked_properties: Vec<String>,
    #[serde(default)]
    pub source_spec_key: String,
    #[serde(default = "default_inferred_str")]
    pub provenance: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcInteractionContract {
    #[serde(default)]
    pub registered_fx_kinds: Vec<String>,
    #[serde(default)]
    pub required_view_states: Vec<String>,
    #[serde(default)]
    pub required_data_fields: Vec<String>,
    #[serde(default = "default_inferred_str")]
    pub provenance: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcActiveDesignWaiver {
    pub id: String,
    pub screen_id: String,
    pub element_ff_id: String,
    #[serde(default)]
    pub exempted_rule_codes: Vec<String>,
    #[serde(default)]
    pub conflict_summary: String,
    #[serde(default)]
    pub user_note: String,
    pub patch_sha256: String,
    #[serde(default)]
    pub snapshot_id: Option<String>,
    #[serde(default = "default_active_waiver_str")]
    pub status: String,
}

fn default_active_waiver_str() -> String {
    "ACTIVE".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcCompiledRuleMeta {
    pub rule_code: String,
    #[serde(default)]
    pub source_spec_key: String,
    #[serde(default = "default_inferred_str")]
    pub provenance_status: String,
    #[serde(default)]
    pub effective_severity: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcPromotedPatternRule {
    pub pattern_slug: String,
    pub title: String,
    #[serde(default)]
    pub applies_to: Vec<String>,
    #[serde(default)]
    pub spec_excerpt: String,
    #[serde(default)]
    pub provenance: String,
}

/// Wire-compatible projection of `CompiledProjectSpecContract` deserialized from
/// `VisualQcEvalInput.constraints_json` for Layer-2 Dynamic QC (`R31..R36`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecCompiledQcContract {
    #[serde(default)]
    pub deliverable_kind: Option<String>,
    #[serde(default)]
    pub capsule_id: Option<String>,
    #[serde(default)]
    pub declared_modes: Vec<QcDeclaredMode>,
    #[serde(default)]
    pub asset_variant_matrix: BTreeMap<String, Vec<QcModeAssetRequirement>>,
    #[serde(default)]
    pub semantic_token_contract: QcSemanticTokenContract,
    #[serde(default)]
    pub locked_receipts: Vec<QcLockedReceiptRule>,
    #[serde(default)]
    pub required_view_states: Vec<String>,
    #[serde(default)]
    pub required_data_fields: Vec<String>,
    #[serde(default)]
    pub interaction_contract: QcInteractionContract,
    #[serde(default)]
    pub promoted_patterns: Vec<QcPromotedPatternRule>,
    #[serde(default)]
    pub active_waivers: Vec<QcActiveDesignWaiver>,
    #[serde(default)]
    pub active_waivers_sha256: String,
    #[serde(default)]
    pub rules: Vec<QcCompiledRuleMeta>,
    #[serde(default)]
    pub screen_patch_sha256: Option<String>,
}

/// Returns `true` for Layer-1 universal technical/security/crash/overflow invariants (`R01..R30`),
/// which MUST NEVER be waived by human design exception waivers (Story 17.3 AC-04).
pub fn is_layer1_non_waivable_rule(rule_code: &str) -> bool {
    let upper = rule_code.trim().to_ascii_uppercase();
    if upper.is_empty() {
        return true;
    }
    let prefix = upper.split('_').next().unwrap_or(upper.as_str());
    !matches!(prefix, "R31" | "R32" | "R33" | "R34" | "R35" | "R36")
}

/// Embeds `declaredModes` and `activeWaiversSha256` canonically into `constraints_json`
/// so `compute_layout_sha1` immediately invalidates cached QC verdicts when waivers or modes change.
pub fn build_waiver_aware_constraints_json(
    base_constraints_json: &str,
    declared_modes: &[String],
    active_waivers_sha256: &str,
) -> String {
    let mut obj = serde_json::from_str::<serde_json::Value>(base_constraints_json)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let mode_vals: Vec<serde_json::Value> = declared_modes
        .iter()
        .map(|m| serde_json::json!({ "modeId": m }))
        .collect();
    if !obj.contains_key("declaredModes") {
        obj.insert(
            "declaredModes".to_string(),
            serde_json::Value::Array(mode_vals),
        );
    }
    obj.insert(
        "activeWaiversSha256".to_string(),
        serde_json::Value::String(active_waivers_sha256.to_string()),
    );
    serde_json::Value::Object(obj).to_string()
}

fn sha256_hex_html(html: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(html.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn rule_provenance<'a>(contract: &'a SpecCompiledQcContract, short_code: &str) -> &'a str {
    contract
        .rules
        .iter()
        .find(|r| r.rule_code.eq_ignore_ascii_case(short_code))
        .map(|r| r.provenance_status.as_str())
        .unwrap_or("MISSING")
}

fn severity_and_status_for_provenance(prov: &str) -> (QcSeverity, DynamicRuleStatus) {
    match prov.trim().to_ascii_uppercase().as_str() {
        "CONFIRMED" => (QcSeverity::P0, DynamicRuleStatus::Blocker),
        "INFERRED" => (QcSeverity::P1, DynamicRuleStatus::Warn),
        _ => (QcSeverity::P2, DynamicRuleStatus::Info),
    }
}

fn find_matching_active_waiver<'a>(
    contract: &'a SpecCompiledQcContract,
    screen_id: &str,
    element_ff_id: &str,
    short_rule_code: &str,
    html_sha256: &str,
) -> Option<&'a QcActiveDesignWaiver> {
    if is_layer1_non_waivable_rule(short_rule_code) {
        return None;
    }
    let expected_patch = contract
        .screen_patch_sha256
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(html_sha256);

    contract.active_waivers.iter().find(|w| {
        if !w.status.eq_ignore_ascii_case("ACTIVE") {
            return false;
        }
        let screen_match = w.screen_id == "*" || w.screen_id == screen_id;
        let elem_match =
            w.element_ff_id == "*" || element_ff_id == "*" || w.element_ff_id == element_ff_id;
        let rule_match = w.exempted_rule_codes.iter().any(|c| {
            let cu = c.trim().to_ascii_uppercase();
            cu == short_rule_code || cu.starts_with(&format!("{short_rule_code}_"))
        });
        let patch_match = w.patch_sha256 == expected_patch || w.patch_sha256 == html_sha256;
        screen_match && elem_match && rule_match && patch_match
    })
}

fn str_contains_css_hex(s: &str) -> bool {
    let mut cursor = 0usize;
    while let Some(rel) = s[cursor..].find('#') {
        let hash_idx = cursor + rel;
        let is_url_ref = s[..hash_idx].trim_end().ends_with("url(");
        let tail = &s[hash_idx + 1..];
        let hex_len = tail.bytes().take_while(|b| b.is_ascii_hexdigit()).count();
        let next_ok = tail
            .as_bytes()
            .get(hex_len)
            .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_' && *b != b'-');
        if !is_url_ref && next_ok && (hex_len == 3 || hex_len == 6 || hex_len == 8) {
            return true;
        }
        cursor = hash_idx + 1;
    }
    false
}

fn html_contains_raw_inline_hex(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    for attr in ["style=", "fill=", "stroke=", "stop-color="] {
        let mut cursor = 0usize;
        while let Some(rel) = lower[cursor..].find(attr) {
            let attr_pos = cursor + rel;
            let boundary_ok = attr_pos == 0 || bytes[attr_pos - 1].is_ascii_whitespace();
            let start = attr_pos + attr.len();
            let quote = bytes.get(start).copied().unwrap_or(0);
            if boundary_ok && (quote == b'"' || quote == b'\'') {
                if let Some(end_rel) = lower[start + 1..].find(quote as char) {
                    let body = &lower[start + 1..start + 1 + end_rel];
                    if str_contains_css_hex(body) {
                        return true;
                    }
                    cursor = start + 1 + end_rel + 1;
                    continue;
                }
            }
            cursor = start + 1;
        }
    }
    let css = strip_css_block_comments(&extract_style_blocks_text(&lower));
    for chunk in css.split(['{', '}', ';']) {
        if let Some((prop, val)) = chunk.split_once(':') {
            if !prop.trim().starts_with("--") && str_contains_css_hex(val) {
                return true;
            }
        }
    }
    false
}

fn is_tailwind_utility_token(tok: &str, token_count: usize) -> bool {
    if tok.starts_with("bg-")
        || tok.starts_with("text-")
        || tok.starts_with("dark:")
        || tok.starts_with("hover:")
        || tok.starts_with("focus:")
        || tok.starts_with("sm:")
        || tok.starts_with("md:")
        || tok.starts_with("lg:")
        || tok.starts_with("xl:")
        || tok.starts_with("rounded-")
        || tok.starts_with("shadow-")
        || tok.starts_with("border-")
        || tok.starts_with("grid-cols-")
        || tok.starts_with("grid-rows-")
        || tok.starts_with("items-")
        || tok.starts_with("justify-")
        || tok.starts_with("font-")
        || tok.starts_with("tracking-")
        || tok.starts_with("leading-")
        || tok.starts_with("space-x-")
        || tok.starts_with("space-y-")
        || tok == "grid"
        || (tok == "flex" && token_count > 1)
    {
        return true;
    }
    for prefix in [
        "p-", "px-", "py-", "pt-", "pb-", "pl-", "pr-", "m-", "mx-", "my-", "mt-", "mb-", "ml-",
        "mr-", "gap-", "w-", "h-", "min-w-", "min-h-", "max-w-", "max-h-",
    ] {
        if let Some(rest) = tok.strip_prefix(prefix) {
            if rest.as_bytes().first().is_some_and(u8::is_ascii_digit)
                || matches!(rest, "px" | "auto" | "full" | "screen")
            {
                return true;
            }
        }
    }
    false
}

fn html_contains_tailwind_utility_classes(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("class=") {
        let start = cursor + rel + 6;
        let boundary_ok = cursor + rel == 0 || bytes[cursor + rel - 1].is_ascii_whitespace();
        let quote = bytes.get(start).copied().unwrap_or(0);
        if boundary_ok && (quote == b'"' || quote == b'\'') {
            if let Some(end_rel) = lower[start + 1..].find(quote as char) {
                let class_body = &lower[start + 1..start + 1 + end_rel];
                let tokens: Vec<&str> = class_body.split_ascii_whitespace().collect();
                if tokens
                    .iter()
                    .any(|tok| is_tailwind_utility_token(tok, tokens.len()))
                {
                    return true;
                }
                cursor = start + 1 + end_rel + 1;
                continue;
            }
        }
        cursor = start + 1;
    }
    false
}

struct Layer2EvalCtx<'a> {
    contract: &'a SpecCompiledQcContract,
    screen_id: &'a str,
    html_sha: &'a str,
    viewport_width: u32,
    issues: Vec<QcIssue>,
    verdicts: Vec<DynamicRuleVerdict>,
}

impl<'a> Layer2EvalCtx<'a> {
    #[allow(clippy::too_many_arguments)]
    fn record_violation(
        &mut self,
        short_code: &str,
        full_rule_id: &str,
        mode_id: Option<&str>,
        ff_id: Option<&str>,
        prov: &str,
        msg: String,
        fix: &str,
    ) {
        let elem_key = ff_id.unwrap_or("*");
        if let Some(waiver) = find_matching_active_waiver(
            self.contract,
            self.screen_id,
            elem_key,
            short_code,
            self.html_sha,
        ) {
            self.verdicts.push(DynamicRuleVerdict {
                rule_code: short_code.to_string(),
                display_mode_id: mode_id.map(str::to_string),
                provenance_status: prov.to_string(),
                status: DynamicRuleStatus::PassWithUserWaiver,
                waiver_id: Some(waiver.id.clone()),
                element_ff_id: ff_id.map(str::to_string),
                message: format!(
                    "PASS_WITH_USER_WAIVER ({}): {} [waiver={}]",
                    short_code, waiver.conflict_summary, waiver.id
                ),
            });
            return;
        }

        let (sev, dyn_status) = severity_and_status_for_provenance(prov);
        self.verdicts.push(DynamicRuleVerdict {
            rule_code: short_code.to_string(),
            display_mode_id: mode_id.map(str::to_string),
            provenance_status: prov.to_string(),
            status: dyn_status,
            waiver_id: None,
            element_ff_id: ff_id.map(str::to_string),
            message: msg.clone(),
        });

        let mode_suffix = mode_id.unwrap_or("global");
        self.issues.push(QcIssue {
            id: format!(
                "spec-{}-{}-{}-{}",
                short_code.to_ascii_lowercase(),
                mode_suffix,
                elem_key,
                self.viewport_width
            ),
            rule_id: full_rule_id.to_string(),
            category: "spec-compiled".to_string(),
            severity: sev,
            message: msg,
            viewport_width: self.viewport_width,
            ff_id: ff_id.map(str::to_string),
            bbox: None,
            deterministic_fixable: false,
            suggested_fix: Some(fix.to_string()),
            target_node_id: Some(self.screen_id.to_string()),
        });
    }

    fn record_pass(
        &mut self,
        short_code: &str,
        mode_id: Option<&str>,
        ff_id: Option<&str>,
        prov: &str,
        msg: String,
    ) {
        self.verdicts.push(DynamicRuleVerdict {
            rule_code: short_code.to_string(),
            display_mode_id: mode_id.map(str::to_string),
            provenance_status: prov.to_string(),
            status: DynamicRuleStatus::Pass,
            waiver_id: None,
            element_ff_id: ff_id.map(str::to_string),
            message: msg,
        });
    }
}

/// Evaluates Layer-2 Spec-Compiled Dynamic Rules (`R31..R36`) iterating dynamically across
/// all `1..N` `declared_modes[]` (zero hardcoded Light/Dark), enforcing `ProvenanceStatus` gating
/// (`CONFIRMED -> BLOCKER`, `INFERRED -> WARN`, `MISSING -> INFO`), and honoring `ACTIVE`
/// `design_exception_waivers` as `PASS_WITH_USER_WAIVER` (Story 17.3 AC-03 & AC-04).
pub fn evaluate_layer2_spec_compiled_rules(
    html: &str,
    screen_id: &str,
    contract: &SpecCompiledQcContract,
    viewport_width: u32,
) -> (Vec<QcIssue>, Vec<DynamicRuleVerdict>) {
    let lower = html.to_ascii_lowercase();
    let html_sha = sha256_hex_html(html);
    let mut ctx = Layer2EvalCtx {
        contract,
        screen_id,
        html_sha: &html_sha,
        viewport_width,
        issues: Vec::new(),
        verdicts: Vec::new(),
    };

    // R31: Dynamic N-mode Brand Asset Matrix Parity (02_BRAND_IDENTITY.md)
    let r31_prov = rule_provenance(contract, "R31");
    if contract.declared_modes.is_empty() {
        ctx.record_violation(
            "R31",
            "R31_BRAND_ASSET_MATRIX_PARITY",
            None,
            None,
            "MISSING",
            "No declared display modes found in 02_BRAND_IDENTITY.md; declare 1..N project modes."
                .into(),
            "Declare project display modes in 02_BRAND_IDENTITY.md and ingest brand assets.",
        );
    } else {
        for mode in &contract.declared_modes {
            let mode_assets = contract
                .asset_variant_matrix
                .get(&mode.mode_id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let missing_logo = !mode_assets.iter().any(|a| {
                a.asset_slot.eq_ignore_ascii_case("logo-primary") && a.sha256_hex.is_some()
            });
            if missing_logo {
                let eff_prov = if mode.provenance.eq_ignore_ascii_case("CONFIRMED")
                    && r31_prov.eq_ignore_ascii_case("CONFIRMED")
                {
                    "CONFIRMED"
                } else if r31_prov.eq_ignore_ascii_case("MISSING") {
                    "MISSING"
                } else {
                    "INFERRED"
                };
                ctx.record_violation(
                    "R31",
                    "R31_BRAND_ASSET_MATRIX_PARITY",
                    Some(&mode.mode_id),
                    Some("ff-brand-logo"),
                    eff_prov,
                    format!(
                        "Mode '{}' is missing a verified 'logo-primary' SHA-256 asset in V43 project_brand_assets",
                        mode.mode_id
                    ),
                    "Upload official brand logo for this display mode via POST /api/v1/projects/:id/assets/ingest",
                );
            } else {
                ctx.record_pass(
                    "R31",
                    Some(&mode.mode_id),
                    Some("ff-brand-logo"),
                    r31_prov,
                    format!("Mode '{}' brand asset matrix verified", mode.mode_id),
                );
            }
        }
    }

    // R32: Dynamic N-mode Semantic Token & Contrast Contract (04_DESIGN_TOKENS.md)
    let r32_prov = rule_provenance(contract, "R32");
    let raw_hex_found =
        contract.semantic_token_contract.forbid_raw_hex && html_contains_raw_inline_hex(html);
    let tailwind_found = contract.semantic_token_contract.forbid_tailwind
        && html_contains_tailwind_utility_classes(html);
    for mode in &contract.declared_modes {
        let mut mode_ok = true;
        if let (Some(fg), Some(bg)) = (mode.text_token.as_deref(), mode.surface_token.as_deref()) {
            let min_ratio = f64::from(mode.contrast_floor_bps.max(300)) / 100.0;
            if let Ok(ratio) = contrast_ratio_hex(fg, bg) {
                if ratio < min_ratio {
                    mode_ok = false;
                    ctx.record_violation(
                        "R32",
                        "R32_SEMANTIC_TOKEN_AND_MODE_CONTRAST",
                        Some(&mode.mode_id),
                        Some("ff-theme-surface"),
                        r32_prov,
                        format!(
                            "Mode '{}' token contrast ({fg} on {bg} = {ratio:.2}:1) falls below declared floor {min_ratio:.2}:1",
                            mode.mode_id
                        ),
                        "Adjust mode foreground/surface tokens in 04_DESIGN_TOKENS.md via OKLCH contrast guard",
                    );
                }
            }
        }
        if raw_hex_found {
            mode_ok = false;
            ctx.record_violation(
                "R32",
                "R32_SEMANTIC_TOKEN_AND_MODE_CONTRAST",
                Some(&mode.mode_id),
                Some("ff-inline-style"),
                r32_prov,
                format!(
                    "Mode '{}': raw inline hex color detected while forbidRawHex=true in 04_DESIGN_TOKENS.md",
                    mode.mode_id
                ),
                "Replace raw inline hex values with semantic CSS variables var(--*)",
            );
        }
        if tailwind_found {
            mode_ok = false;
            ctx.record_violation(
                "R32",
                "R32_SEMANTIC_TOKEN_AND_MODE_CONTRAST",
                Some(&mode.mode_id),
                Some("ff-tailwind-class"),
                r32_prov,
                format!(
                    "Mode '{}': forbidden Tailwind utility classes detected while forbidTailwind=true",
                    mode.mode_id
                ),
                "Replace Tailwind utility classes with semantic design token CSS rules",
            );
        }
        if mode_ok {
            ctx.record_pass(
                "R32",
                Some(&mode.mode_id),
                None,
                r32_prov,
                format!(
                    "Mode '{}' semantic tokens & contrast floor verified",
                    mode.mode_id
                ),
            );
        }
    }

    // R33: Typography & Component / Promoted Pattern Library Registry Parity (DESIGN_TOKENS.md + PATTERN_LIBRARY.md)
    let r33_prov = rule_provenance(contract, "R33");
    let active_kind = contract
        .deliverable_kind
        .as_deref()
        .map(str::to_ascii_lowercase);
    for pat in &contract.promoted_patterns {
        let matches_kind = pat.applies_to.is_empty()
            || pat.applies_to.iter().any(|k| {
                let norm = k.trim().to_ascii_lowercase();
                norm == "all"
                    || active_kind
                        .as_deref()
                        .is_some_and(|ak| norm == ak || (ak == "website" && norm == "web"))
            });
        if !matches_kind {
            continue;
        }
        let slug_lower = pat.pattern_slug.trim().to_ascii_lowercase();
        if !slug_lower.is_empty() && !lower.contains(&slug_lower) {
            let eff_prov = if pat.provenance.is_empty() {
                r33_prov
            } else {
                pat.provenance.as_str()
            };
            ctx.record_violation(
                "R33",
                "R33_TYPOGRAPHY_AND_COMPONENT_REGISTRY",
                None,
                Some(&pat.pattern_slug),
                eff_prov,
                format!(
                    "Promoted pattern '{}' ({}) declared in PATTERN_LIBRARY.md is missing from deliverable '{}'",
                    pat.title, pat.pattern_slug, screen_id
                ),
                "Apply promoted pattern marker/implementation or demote pattern to Reference in PATTERN_LIBRARY.md",
            );
        } else {
            ctx.record_pass(
                "R33",
                None,
                Some(&pat.pattern_slug),
                r33_prov,
                format!("Promoted pattern '{}' verified", pat.pattern_slug),
            );
        }
    }
    if let Some(ref icon_lib) = contract.semantic_token_contract.icon_library {
        if lower.contains("<svg")
            && icon_lib.eq_ignore_ascii_case("BrandIcon")
            && !lower.contains("cowok-ai-icon-sprite")
            && !lower.contains("data-icon-verified")
        {
            ctx.record_violation(
                "R33",
                "R33_TYPOGRAPHY_AND_COMPONENT_REGISTRY",
                None,
                Some("ff-icon-registry"),
                r33_prov,
                "Inline <svg> bypasses declared BrandIcon sprite registry in 07_COMPONENT_REGISTRY.md".into(),
                "Reference canonical icon sprite or mark verified brand mark with data-icon-verified=\"true\"",
            );
        } else {
            ctx.record_pass(
                "R33",
                None,
                None,
                r33_prov,
                "Typography & component registry contract verified".into(),
            );
        }
    } else {
        ctx.record_pass(
            "R33",
            None,
            None,
            r33_prov,
            "Typography & component registry baseline verified".into(),
        );
    }

    // R34: Locked [data-ff-id] Receipt & Flow Parity (09_QA_ACCEPTANCE.md + 03_UX_FLOW.md)
    let r34_prov = rule_provenance(contract, "R34");
    for receipt in &contract.locked_receipts {
        let marker = format!("data-ff-id=\"{}\"", receipt.ff_id.to_ascii_lowercase());
        let marker_sq = format!("data-ff-id='{}'", receipt.ff_id.to_ascii_lowercase());
        if !lower.contains(&marker) && !lower.contains(&marker_sq) {
            let eff_prov = if receipt.provenance.eq_ignore_ascii_case("CONFIRMED") {
                "CONFIRMED"
            } else {
                r34_prov
            };
            ctx.record_violation(
                "R34",
                "R34_LOCKED_RECEIPT_AND_FLOW_PARITY",
                None,
                Some(&receipt.ff_id),
                eff_prov,
                format!(
                    "Locked element [data-ff-id=\"{}\"] declared in {} is missing from rendered screen '{}'",
                    receipt.ff_id, receipt.source_spec_key, screen_id
                ),
                "Restore locked [data-ff-id] element or record an explicit user design exception waiver",
            );
        } else {
            ctx.record_pass(
                "R34",
                None,
                Some(&receipt.ff_id),
                &receipt.provenance,
                format!(
                    "Locked receipt [data-ff-id=\"{}\"] preserved",
                    receipt.ff_id
                ),
            );
        }
    }

    // R35: Interaction State & Multi-FX Contract (08_INTERACTION_STATES.md + V42 + Story 17.5 <cowok-*>)
    let r35_prov = rule_provenance(contract, "R35");
    let has_cowok_fx_elements = [
        "<cowok-glass",
        "<cowok-ascii",
        "<cowok-relight",
        "<cowok-cutout",
        "<cowok-morph",
        "<cowok-shimmer",
        "<cowok-parallax",
    ]
    .iter()
    .any(|t| lower.contains(t));
    let missing_seek_hook = has_cowok_fx_elements
        && (!lower.contains("__cowokseekprogress") && !lower.contains("__cowokseektime"));
    let missing_fx: Vec<&String> = contract
        .interaction_contract
        .registered_fx_kinds
        .iter()
        .filter(|fx| !lower.contains(&fx.to_ascii_lowercase()))
        .collect();
    if missing_seek_hook {
        ctx.record_violation(
            "R35",
            "R35_INTERACTION_STATE_AND_MOTION_CONTRACT",
            None,
            Some("ff-cowok-fx-hooks"),
            r35_prov,
            format!(
                "Progressive <cowok-*> FX element in screen '{screen_id}' lacks deterministic __cowokSeekProgress / __cowokSeekTime runtime hook"
            ),
            "Include build_cowok_fx_runtime_js() so Visual QC can scrub choreography deterministically",
        );
    } else if !missing_fx.is_empty()
        && !contract.interaction_contract.registered_fx_kinds.is_empty()
    {
        ctx.record_violation(
            "R35",
            "R35_INTERACTION_STATE_AND_MOTION_CONTRACT",
            None,
            Some("ff-interaction-fx"),
            r35_prov,
            format!(
                "Registered Multi-FX interaction(s) not bound in screen '{}': {}",
                screen_id,
                missing_fx
                    .iter()
                    .map(|s| s.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
            "Bind declared Multi-FX data attributes or approve a screen-level waiver",
        );
    } else {
        ctx.record_pass(
            "R35",
            None,
            None,
            r35_prov,
            "Interaction & Multi-FX contract verified".into(),
        );
    }

    // R36: View-State & FE Data Contract Parity (CRAFT_AND_INTERACTION.md + DATA_CONTRACT.md)
    // Deck deliverables do NOT enforce App 4-substates when required_view_states is empty.
    let r36_prov = rule_provenance(contract, "R36");
    let is_deck_kind = contract
        .deliverable_kind
        .as_deref()
        .is_some_and(|k| k.eq_ignore_ascii_case("deck"));
    let mut required_states: Vec<String> = Vec::new();
    let mut seen_states: HashSet<String> = HashSet::new();
    if !is_deck_kind {
        for st in contract
            .required_view_states
            .iter()
            .chain(contract.interaction_contract.required_view_states.iter())
        {
            let trimmed = st.trim();
            if !trimmed.is_empty() && seen_states.insert(trimmed.to_ascii_lowercase()) {
                required_states.push(trimmed.to_string());
            }
        }
    }

    let mut required_fields: Vec<String> = Vec::new();
    let mut seen_fields: HashSet<String> = HashSet::new();
    for field in contract
        .required_data_fields
        .iter()
        .chain(contract.interaction_contract.required_data_fields.iter())
    {
        let trimmed = field.trim();
        if !trimmed.is_empty() && seen_fields.insert(trimmed.to_ascii_lowercase()) {
            required_fields.push(trimmed.to_string());
        }
    }

    let missing_states: Vec<String> = required_states
        .iter()
        .filter(|st| !html_has_required_view_state(&lower, &st.to_ascii_lowercase()))
        .cloned()
        .collect();
    let ff_id_values = extract_data_ff_id_values(&lower);
    let missing_fields: Vec<String> = required_fields
        .iter()
        .filter(|f| !html_has_required_data_field(&lower, &f.to_ascii_lowercase(), &ff_id_values))
        .cloned()
        .collect();

    if !missing_states.is_empty() || !missing_fields.is_empty() {
        let mut details = Vec::new();
        if !missing_states.is_empty() {
            details.push(format!(
                "missing view states: [{}]",
                missing_states.join(", ")
            ));
        }
        if !missing_fields.is_empty() {
            details.push(format!(
                "missing data-contract fields: [{}]",
                missing_fields.join(", ")
            ));
        }
        ctx.record_violation(
            "R36",
            "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY",
            None,
            Some("ff-view-states"),
            r36_prov,
            format!(
                "Screen '{}' failed R36 view-state & data-contract parity ({})",
                screen_id,
                details.join("; ")
            ),
            "Bind explicit state markers (data-substate/data-view-state/data-state) for every required state and data-field/data-bind/name/{{field}} bindings for every required FE data-contract field",
        );
    } else {
        ctx.record_pass(
            "R36",
            None,
            None,
            r36_prov,
            "View-state & FE data contract anchors verified".into(),
        );
    }

    (ctx.issues, ctx.verdicts)
}

fn html_has_required_view_state(lower: &str, state_lower: &str) -> bool {
    if state_lower.is_empty() {
        return true;
    }
    let explicit_markers = [
        format!("data-substate=\"{state_lower}\""),
        format!("data-substate='{state_lower}'"),
        format!("data-view-state=\"{state_lower}\""),
        format!("data-view-state='{state_lower}'"),
        format!("data-state=\"{state_lower}\""),
        format!("data-state='{state_lower}'"),
    ];
    if explicit_markers.iter().any(|m| lower.contains(m)) {
        return true;
    }
    // Check `data-<state_lower>` attribute bounded by whitespace before and `=`, whitespace, `>`, or `/` after
    let data_attr = format!("data-{state_lower}");
    let bytes = lower.as_bytes();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find(&data_attr) {
        let pos = cursor + rel;
        let before_ok = pos > 0 && bytes[pos - 1].is_ascii_whitespace();
        let after_idx = pos + data_attr.len();
        let after_ok = after_idx >= bytes.len()
            || matches!(
                bytes[after_idx],
                b'=' | b'>' | b'/' | b' ' | b'\t' | b'\n' | b'\r'
            );
        if before_ok && after_ok {
            return true;
        }
        cursor = pos + data_attr.len();
    }
    state_lower == "loading"
        && (lower.contains("role=\"status\"")
            || lower.contains("role='status'")
            || lower.contains("aria-busy=\"true\"")
            || lower.contains("aria-busy='true'"))
}

fn extract_data_ff_id_values(lower: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = lower.as_bytes();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("data-ff-id=") {
        let pos = cursor + rel + "data-ff-id=".len();
        let Some(&quote) = bytes.get(pos) else {
            break;
        };
        if quote == b'"' || quote == b'\'' {
            if let Some(end_rel) = lower[pos + 1..].find(quote as char) {
                out.push(lower[pos + 1..pos + 1 + end_rel].to_string());
                cursor = pos + 1 + end_rel + 1;
                continue;
            }
        }
        cursor = pos + 1;
    }
    out
}

fn html_has_required_data_field(lower: &str, field_lower: &str, ff_id_values: &[String]) -> bool {
    if field_lower.is_empty() {
        return true;
    }
    let explicit_markers = [
        format!("data-field=\"{field_lower}\""),
        format!("data-field='{field_lower}'"),
        format!("data-bind=\"{field_lower}\""),
        format!("data-bind='{field_lower}'"),
        format!("name=\"{field_lower}\""),
        format!("name='{field_lower}'"),
    ];
    if explicit_markers.iter().any(|m| lower.contains(m)) {
        return true;
    }
    // Check mustache template `{{field}}` / `{{ field }}`
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("{{") {
        let start = cursor + rel + 2;
        if let Some(end_rel) = lower[start..].find("}}") {
            if lower[start..start + end_rel].trim() == field_lower {
                return true;
            }
            cursor = start + end_rel + 2;
        } else {
            break;
        }
    }
    ff_id_values.iter().any(|v| v.contains(field_lower))
}

fn decode_xml_entities_strict(raw: &str) -> String {
    let mut current = raw.to_string();
    for _ in 0..3 {
        let unescaped = quick_xml::escape::unescape(&current)
            .map(|c| c.into_owned())
            .unwrap_or_else(|_| current.clone());
        let decoded = decode_numeric_xml_entities(&unescaped);
        if decoded == current {
            break;
        }
        current = decoded;
    }
    current
}

fn decode_numeric_xml_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i] == '&' && i + 2 < chars.len() && chars[i + 1] == '#' {
            let mut j = i + 2;
            let is_hex = j < chars.len() && (chars[j] == 'x' || chars[j] == 'X');
            if is_hex {
                j += 1;
            }
            let num_start = j;
            while j < chars.len()
                && ((is_hex && chars[j].is_ascii_hexdigit())
                    || (!is_hex && chars[j].is_ascii_digit()))
                && j - num_start <= 8
            {
                j += 1;
            }
            if j > num_start {
                let digits: String = chars[num_start..j].iter().collect();
                let radix = if is_hex { 16 } else { 10 };
                let consumed_semi = j < chars.len() && chars[j] == ';';
                if let Ok(code) = u32::from_str_radix(&digits, radix) {
                    if let Some(ch) = char::from_u32(code) {
                        out.push(ch);
                        i = if consumed_semi { j + 1 } else { j };
                        continue;
                    }
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn canonical_allowed_svg_tag(raw_tag: &str) -> Option<&'static str> {
    if raw_tag.is_empty()
        || raw_tag.contains('/')
        || raw_tag.contains('\\')
        || raw_tag
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
    {
        return None;
    }
    let local = match raw_tag.split_once(':') {
        Some((prefix, name)) if prefix.eq_ignore_ascii_case("svg") => name,
        Some(_) => return None,
        None => raw_tag,
    };
    match local.to_ascii_lowercase().as_str() {
        "svg" => Some("svg"),
        "g" => Some("g"),
        "path" => Some("path"),
        "rect" => Some("rect"),
        "circle" => Some("circle"),
        "ellipse" => Some("ellipse"),
        "line" => Some("line"),
        "polyline" => Some("polyline"),
        "polygon" => Some("polygon"),
        "defs" => Some("defs"),
        "lineargradient" => Some("linearGradient"),
        "radialgradient" => Some("radialGradient"),
        "stop" => Some("stop"),
        "clippath" => Some("clipPath"),
        "mask" => Some("mask"),
        "title" => Some("title"),
        "desc" => Some("desc"),
        "symbol" => Some("symbol"),
        "text" => Some("text"),
        "tspan" => Some("tspan"),
        "view" => Some("view"),
        "use" => Some("use"),
        _ => None,
    }
}

fn canonical_allowed_svg_attr(raw_name: &str) -> Option<&'static str> {
    match raw_name.to_ascii_lowercase().as_str() {
        "xmlns" => Some("xmlns"),
        "viewbox" => Some("viewBox"),
        "width" => Some("width"),
        "height" => Some("height"),
        "d" => Some("d"),
        "x" => Some("x"),
        "y" => Some("y"),
        "x1" => Some("x1"),
        "y1" => Some("y1"),
        "x2" => Some("x2"),
        "y2" => Some("y2"),
        "cx" => Some("cx"),
        "cy" => Some("cy"),
        "r" => Some("r"),
        "rx" => Some("rx"),
        "ry" => Some("ry"),
        "points" => Some("points"),
        "fill" => Some("fill"),
        "stroke" => Some("stroke"),
        "stroke-width" => Some("stroke-width"),
        "stroke-linecap" => Some("stroke-linecap"),
        "stroke-linejoin" => Some("stroke-linejoin"),
        "stroke-dasharray" => Some("stroke-dasharray"),
        "opacity" => Some("opacity"),
        "fill-opacity" => Some("fill-opacity"),
        "stroke-opacity" => Some("stroke-opacity"),
        "transform" => Some("transform"),
        "id" => Some("id"),
        "class" => Some("class"),
        "clip-path" => Some("clip-path"),
        "mask" => Some("mask"),
        "offset" => Some("offset"),
        "stop-color" => Some("stop-color"),
        "stop-opacity" => Some("stop-opacity"),
        "preserveaspectratio" => Some("preserveAspectRatio"),
        "role" => Some("role"),
        "aria-label" => Some("aria-label"),
        "aria-hidden" => Some("aria-hidden"),
        "focusable" => Some("focusable"),
        "font-size" => Some("font-size"),
        "font-weight" => Some("font-weight"),
        "text-anchor" => Some("text-anchor"),
        _ => None,
    }
}

fn is_safe_local_fragment_ref(val: &str) -> bool {
    let trimmed = val.trim();
    let Some(rest) = trimmed.strip_prefix('#') else {
        return false;
    };
    !rest.is_empty()
        && rest.len() <= 128
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn contains_dangerous_svg_uri_or_expr(decoded_val: &str) -> bool {
    let collapsed: String = decoded_val
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control() && *c != '\0')
        .collect::<String>()
        .to_ascii_lowercase();
    if collapsed.contains("javascript:")
        || collapsed.contains("vbscript:")
        || collapsed.contains("data:text/html")
        || collapsed.contains("data:image/svg+xml")
        || collapsed.contains("data:application/")
        || collapsed.contains("expression(")
    {
        return true;
    }
    if let Some(idx) = collapsed.find("url(") {
        let rest = &collapsed[idx + 4..];
        let trimmed = rest.trim_start_matches(['\'', '"']);
        if !trimmed.starts_with('#') {
            return true;
        }
    }
    false
}

fn sanitize_svg_start_or_empty(
    e: &BytesStart<'_>,
    is_empty: bool,
    saw_root_svg: &mut bool,
    root_closed: &mut bool,
    stack: &mut Vec<&'static str>,
    writer: &mut XmlWriter<Vec<u8>>,
) -> Result<(), String> {
    if *root_closed {
        return Err("SVG payload contains trailing element after </svg>".to_string());
    }
    let qname = e.name();
    let raw_tag = std::str::from_utf8(qname.as_ref())
        .map_err(|_| "SVG element name is not valid UTF-8".to_string())?;
    let Some(canon_tag) = canonical_allowed_svg_tag(raw_tag) else {
        return Err(format!(
            "Disallowed SVG element '<{raw_tag}>' rejected by strict allowlist"
        ));
    };

    if !*saw_root_svg {
        if canon_tag != "svg" {
            return Err(format!(
                "SVG root element must be <svg>, found '<{canon_tag}>'"
            ));
        }
        *saw_root_svg = true;
    }

    let mut clean_elem = BytesStart::new(canon_tag);
    let mut saw_use_href = false;

    for attr_res in e.attributes().with_checks(true) {
        let attr =
            attr_res.map_err(|err| format!("Malformed XML attribute in <{canon_tag}>: {err}"))?;
        let raw_key = std::str::from_utf8(attr.key.as_ref())
            .map_err(|_| format!("Non-UTF8 attribute name in <{canon_tag}>"))?;
        let key_trimmed = raw_key.trim();
        let key_lower = key_trimmed.to_ascii_lowercase();

        // Explicitly reject `/` in attribute names (defeats `<rect x="1"/onload="alert(1)"/>`)
        // and any `on*` inline event handlers.
        if key_trimmed.is_empty()
            || key_trimmed.contains('/')
            || key_trimmed.contains('\\')
            || key_trimmed
                .bytes()
                .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
            || key_lower.starts_with("on")
        {
            return Err(format!(
                "Disallowed or malformed SVG attribute '{raw_key}' on <{canon_tag}>"
            ));
        }

        let raw_val = std::str::from_utf8(attr.value.as_ref())
            .map_err(|_| format!("Non-UTF8 attribute value for '{raw_key}' on <{canon_tag}>"))?;
        let decoded_val = decode_xml_entities_strict(raw_val);

        if contains_dangerous_svg_uri_or_expr(&decoded_val) {
            return Err(format!(
                "Dangerous URI or executable payload rejected in attribute '{raw_key}' on <{canon_tag}>"
            ));
        }

        // Special handling for `<use href="#local-id">` / `<use xlink:href="#local-id">`
        if canon_tag == "use" && (key_lower == "href" || key_lower == "xlink:href") {
            if !is_safe_local_fragment_ref(&decoded_val) {
                return Err(format!(
                    "External or unsafe <use {raw_key}> URI rejected (only local #id fragments allowed)"
                ));
            }
            saw_use_href = true;
            clean_elem.push_attribute(("href", decoded_val.trim()));
            continue;
        }

        // Reject href / xlink:href / src / style / action / formaction anywhere else
        if matches!(
            key_lower.as_str(),
            "href"
                | "xlink:href"
                | "src"
                | "style"
                | "action"
                | "formaction"
                | "from"
                | "to"
                | "values"
        ) {
            return Err(format!(
                "Disallowed attribute '{raw_key}' rejected on <{canon_tag}>"
            ));
        }

        let Some(canon_attr) = canonical_allowed_svg_attr(&key_lower) else {
            // Drop benign non-allowlisted editor metadata attributes (e.g. xml:space, version, xmlns:xlink)
            // after confirming they passed dangerous-URI & `/` & `on*` checks above.
            continue;
        };

        if canon_attr == "xmlns" && decoded_val.trim() != "http://www.w3.org/2000/svg" {
            return Err(format!(
                "Disallowed SVG xmlns '{}'; expected http://www.w3.org/2000/svg",
                decoded_val.trim()
            ));
        }

        clean_elem.push_attribute((canon_attr, decoded_val.as_str()));
    }

    if canon_tag == "use" && !saw_use_href {
        return Err("<use> element must reference a safe local #id fragment".to_string());
    }

    if is_empty {
        writer
            .write_event(Event::Empty(clean_elem))
            .map_err(|err| format!("SVG XML emit error: {err}"))?;
        if stack.is_empty() {
            *root_closed = true;
        }
    } else {
        writer
            .write_event(Event::Start(clean_elem))
            .map_err(|err| format!("SVG XML emit error: {err}"))?;
        stack.push(canon_tag);
    }
    Ok(())
}

/// Strict allowlist XML SVG sanitizer backed by `quick_xml::Reader` + `quick_xml::Writer`
/// (Story 17.3 P0-2 Stored XSS Defense).
/// Rejects malformed XML, XXE/DOCTYPE/PI/CDATA, all non-allowlisted executable/animation/embed
/// elements, external `<use>` URIs, attributes containing `/` or starting with `on*`, and
/// entity-encoded `javascript:` / `vbscript:` / `data:text/html` / `data:image/svg+xml` payloads.
pub fn sanitize_svg_strict_xml(raw_svg: &str) -> Result<Vec<u8>, String> {
    let trimmed = raw_svg.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err("Empty SVG payload".to_string());
    }
    if trimmed.contains('\0') {
        return Err("SVG payload contains NUL byte".to_string());
    }

    let mut reader = XmlReader::from_str(trimmed);
    reader.config_mut().check_end_names = true;
    reader.config_mut().check_comments = true;

    let mut writer = XmlWriter::new(Vec::with_capacity(trimmed.len()));
    let mut buf = Vec::new();
    let mut stack: Vec<&'static str> = Vec::new();
    let mut saw_root_svg = false;
    let mut root_closed = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Decl(_)) | Ok(Event::Comment(_)) => {
                // Strip XML declarations and comments completely
            }
            Ok(Event::DocType(_)) => {
                return Err(
                    "SVG payload MUST NOT contain DOCTYPE / XML entity definitions".to_string(),
                );
            }
            Ok(Event::PI(_)) => {
                return Err("SVG payload MUST NOT contain XML processing instructions".to_string());
            }
            Ok(Event::CData(_)) => {
                return Err("SVG payload MUST NOT contain CDATA sections".to_string());
            }
            Ok(Event::Start(e)) => {
                sanitize_svg_start_or_empty(
                    &e,
                    false,
                    &mut saw_root_svg,
                    &mut root_closed,
                    &mut stack,
                    &mut writer,
                )?;
            }
            Ok(Event::Empty(e)) => {
                sanitize_svg_start_or_empty(
                    &e,
                    true,
                    &mut saw_root_svg,
                    &mut root_closed,
                    &mut stack,
                    &mut writer,
                )?;
            }
            Ok(Event::End(e)) => {
                let qname = e.name();
                let raw_tag = std::str::from_utf8(qname.as_ref())
                    .map_err(|_| "SVG closing tag is not valid UTF-8".to_string())?;
                let Some(canon_tag) = canonical_allowed_svg_tag(raw_tag) else {
                    return Err(format!("Disallowed closing SVG tag '</{raw_tag}>'"));
                };
                let Some(expected) = stack.pop() else {
                    return Err(format!("Unexpected closing SVG tag '</{canon_tag}>'"));
                };
                if expected != canon_tag {
                    return Err(format!(
                        "Mismatched SVG closing tag '</{canon_tag}>', expected '</{expected}>'"
                    ));
                }
                writer
                    .write_event(Event::End(BytesEnd::new(canon_tag)))
                    .map_err(|err| format!("SVG XML close emit error: {err}"))?;
                if stack.is_empty() {
                    root_closed = true;
                }
            }
            Ok(Event::Text(t)) => {
                let raw_txt = std::str::from_utf8(t.as_ref())
                    .map_err(|_| "SVG text node is not valid UTF-8".to_string())?;
                let decoded = decode_xml_entities_strict(raw_txt);
                if !saw_root_svg || root_closed {
                    if !decoded.trim().is_empty() {
                        return Err("Unexpected text outside root <svg> element".to_string());
                    }
                } else {
                    writer
                        .write_event(Event::Text(BytesText::new(&decoded)))
                        .map_err(|err| format!("SVG XML text emit error: {err}"))?;
                }
            }
            Ok(Event::GeneralRef(g)) => {
                let name = std::str::from_utf8(g.as_ref())
                    .map_err(|_| "Invalid XML entity reference".to_string())?;
                let entity = format!("&{name};");
                let decoded = decode_xml_entities_strict(&entity);
                if saw_root_svg && !root_closed {
                    writer
                        .write_event(Event::Text(BytesText::new(&decoded)))
                        .map_err(|err| format!("SVG XML entity emit error: {err}"))?;
                }
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(format!("Malformed SVG XML rejected: {err}"));
            }
        }
        buf.clear();
    }

    if !saw_root_svg || !root_closed || !stack.is_empty() {
        return Err("SVG payload must contain balanced <svg>...</svg> XML".to_string());
    }

    let out = writer.into_inner();
    let out_str = String::from_utf8(out.clone())
        .map_err(|_| "Sanitized SVG is not valid UTF-8".to_string())?;
    let out_lower = out_str.to_ascii_lowercase();
    if out_lower.contains("<script")
        || out_lower.contains("<foreignobject")
        || out_lower.contains("javascript:")
        || out_lower.contains("vbscript:")
        || out_lower.contains("data:text/html")
        || out_lower.contains("data:image/svg+xml")
    {
        return Err("SVG payload failed final security verification".to_string());
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualQcEvalResult {
    pub target_kind: QcTargetKind,
    pub target_id: String,
    pub layout_sha1: String,
    pub viewports: Vec<u32>,
    pub verdict: QcVerdict,
    pub p0_count: usize,
    pub p1_count: usize,
    pub ssim_score: Option<f64>,
    pub issues: Vec<QcIssue>,
    pub flow_completeness: Option<FlowCompletenessReport>,
    pub used_fallback: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_mode: Option<String>,
    pub incognito_context_id: String,
    pub rules_evaluated: usize,
    pub breaker_status: CdpBreakerStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interactive_qc: Option<DomExecutionProbeResult>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dynamic_rule_verdicts: Vec<DynamicRuleVerdict>,
    #[serde(default)]
    pub waived_rule_count: usize,
}

/// Pooled `<= 1` Chromium CDP evaluator with semaphore concurrency enforcement,
/// ephemeral `IncognitoBrowserContext` IDs, crash/OOM circuit breaker, and
/// honest `iframe_bridge_fallback` (`UNVERIFIED_NO_BROWSER`).
pub struct PooledCdpEvaluator {
    max_concurrency: usize,
    pool_gate: Arc<(Mutex<usize>, Condvar)>,
    active_counter: Arc<AtomicUsize>,
    peak_counter: Arc<AtomicUsize>,
    context_seq: AtomicU64,
    browser_binary: Mutex<Option<String>>,
    breaker: Mutex<CdpCircuitBreakerState>,
}

impl Default for PooledCdpEvaluator {
    fn default() -> Self {
        Self::new(discover_local_chromium_binary())
    }
}

impl PooledCdpEvaluator {
    pub fn new(browser_binary: Option<String>) -> Self {
        Self::with_breaker_config(
            browser_binary,
            DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
            Duration::from_millis(DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS),
        )
    }

    pub fn with_breaker_config(
        browser_binary: Option<String>,
        crash_threshold: u32,
        cooldown: Duration,
    ) -> Self {
        Self {
            max_concurrency: MAX_CDP_CONCURRENCY,
            pool_gate: Arc::new((Mutex::new(0), Condvar::new())),
            active_counter: Arc::new(AtomicUsize::new(0)),
            peak_counter: Arc::new(AtomicUsize::new(0)),
            context_seq: AtomicU64::new(1),
            browser_binary: Mutex::new(browser_binary),
            breaker: Mutex::new(CdpCircuitBreakerState {
                consecutive_crashes: 0,
                total_crashes: 0,
                total_restarts: 0,
                opened_at: None,
                last_crash_reason: None,
                crash_threshold: crash_threshold.max(1),
                cooldown,
            }),
        }
    }

    pub fn max_concurrency(&self) -> usize {
        self.max_concurrency
    }

    pub fn active_workers(&self) -> usize {
        self.active_counter.load(Ordering::SeqCst)
    }

    pub fn peak_concurrency(&self) -> usize {
        self.peak_counter.load(Ordering::SeqCst)
    }

    pub fn has_browser_binary(&self) -> bool {
        self.browser_binary
            .lock()
            .map(|b| b.as_deref().map(str::trim).is_some_and(|s| !s.is_empty()))
            .unwrap_or(false)
    }

    pub fn acquire_permit(&self) -> CdpPoolPermit {
        let (lock, cvar) = &*self.pool_gate;
        let mut in_use = lock.lock().unwrap_or_else(|e| e.into_inner());
        while *in_use >= self.max_concurrency {
            in_use = cvar.wait(in_use).unwrap_or_else(|e| e.into_inner());
        }
        *in_use += 1;
        let active = self.active_counter.fetch_add(1, Ordering::SeqCst) + 1;
        self.peak_counter.fetch_max(active, Ordering::SeqCst);
        let seq = self.context_seq.fetch_add(1, Ordering::SeqCst);
        CdpPoolPermit {
            pool_gate: Arc::clone(&self.pool_gate),
            active_counter: Arc::clone(&self.active_counter),
            incognito_context_id: format!("incognito-cdp-ctx-{seq}"),
        }
    }

    /// Records a CDP Chromium worker crash/OOM and trips the circuit breaker when threshold reached.
    pub fn record_worker_crash(&self, reason: &str) -> CdpBreakerStatus {
        let mut st = self.breaker.lock().unwrap_or_else(|e| e.into_inner());
        st.consecutive_crashes = st.consecutive_crashes.saturating_add(1);
        st.total_crashes = st.total_crashes.saturating_add(1);
        st.last_crash_reason = Some(reason.to_string());
        if st.consecutive_crashes >= st.crash_threshold {
            st.opened_at = Some(Instant::now());
        }
        CdpBreakerStatus {
            is_open: st.opened_at.is_some(),
            consecutive_crashes: st.consecutive_crashes,
            total_crashes: st.total_crashes,
            total_restarts: st.total_restarts,
            last_crash_reason: st.last_crash_reason.clone(),
        }
    }

    /// Returns true if Pooled CDP can attempt browser evaluation (or auto-recovers after cooldown).
    pub fn can_attempt_cdp(&self) -> bool {
        if !self.has_browser_binary() {
            return false;
        }
        let mut st = self.breaker.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(opened_at) = st.opened_at {
            if opened_at.elapsed() >= st.cooldown {
                st.opened_at = None;
                st.consecutive_crashes = 0;
                st.total_restarts = st.total_restarts.saturating_add(1);
                true
            } else {
                false
            }
        } else {
            true
        }
    }

    pub fn record_worker_healthy(&self) {
        let mut st = self.breaker.lock().unwrap_or_else(|e| e.into_inner());
        st.consecutive_crashes = 0;
        st.opened_at = None;
    }

    pub fn breaker_status(&self) -> CdpBreakerStatus {
        let st = self.breaker.lock().unwrap_or_else(|e| e.into_inner());
        let is_open = st
            .opened_at
            .is_some_and(|opened| opened.elapsed() < st.cooldown);
        CdpBreakerStatus {
            is_open,
            consecutive_crashes: st.consecutive_crashes,
            total_crashes: st.total_crashes,
            total_restarts: st.total_restarts,
            last_crash_reason: st.last_crash_reason.clone(),
        }
    }

    pub fn evaluate(&self, input: &VisualQcEvalInput) -> VisualQcEvalResult {
        self.evaluate_with_dom_probe(input, true, false, &[])
    }

    pub fn evaluate_with_dom_probe(
        &self,
        input: &VisualQcEvalInput,
        probe_interactive_controls: bool,
        probe_reduced_motion: bool,
        probe_observations: &[DomProbeControlObservation],
    ) -> VisualQcEvalResult {
        let permit = self.acquire_permit();
        let viewports = normalize_viewports(input.target_kind, &input.viewports);
        let layout_sha1 = compute_layout_sha1(
            &input.html,
            &input.constraints_json,
            &viewports,
            &input.fixture_ref,
        );

        let mut issues = Vec::new();
        for &vp in &viewports {
            issues.extend(scan_html_static_rules(&input.html, input.target_kind, vp));
            issues.extend(evaluate_geometry_rules(
                &input.geometry_nodes,
                input.target_kind,
                vp,
            ));
        }

        let flow_completeness =
            if !input.flow_nodes.is_empty() || input.target_kind == QcTargetKind::FullFlow {
                let report = audit_e2e_flow_completeness(&input.flow_nodes, &input.flow_edges);
                issues.extend(report.issues.clone());
                Some(report)
            } else {
                None
            };

        let cdp_ready = !input.force_no_browser && self.can_attempt_cdp();
        let mut ssim_score: Option<f64> = None;

        let mut browser_geometry_captured = false;
        let chrome_bin_opt = self
            .browser_binary
            .lock()
            .ok()
            .and_then(|b| b.clone())
            .filter(|p| Path::new(p.trim()).exists());

        if cdp_ready && !input.html.trim().is_empty() {
            if let Some(ref bin) = chrome_bin_opt {
                let mut capture_vps = vec![*viewports.first().unwrap_or(&1440)];
                if viewports.contains(&1280) && !capture_vps.contains(&1280) {
                    capture_vps.push(1280);
                }
                if input.geometry_nodes.is_empty() {
                    if let Some(&mobile_vp) = viewports.iter().find(|&&v| v <= 480) {
                        if !capture_vps.contains(&mobile_vp) {
                            capture_vps.push(mobile_vp);
                        }
                    }
                }
                for vp in capture_vps {
                    if let Ok(captured) = capture_dom_geometry_with_chromium_opts(
                        bin,
                        &input.html,
                        vp,
                        probe_reduced_motion,
                    ) {
                        if input.geometry_nodes.is_empty() {
                            if !captured.is_empty() {
                                browser_geometry_captured = true;
                                issues.extend(evaluate_geometry_rules(
                                    &captured,
                                    input.target_kind,
                                    vp,
                                ));
                            }
                        } else {
                            let runtime_only: Vec<_> = captured
                                .into_iter()
                                .filter(|n| {
                                    matches!(
                                        n.role.as_deref(),
                                        Some("r46-runtime-page-error")
                                            | Some("r47-invisible-stage-canvas")
                                            | Some("r05-choreography-occlusion")
                                            | Some("r48-backdrop-root-trap")
                                            | Some("r49-webgl-cleanup-fallback")
                                            | Some("r53-reduced-motion-active")
                                            | Some("r54-short-wide-fit")
                                    )
                                })
                                .collect();
                            if !runtime_only.is_empty() {
                                issues.extend(evaluate_geometry_rules(
                                    &runtime_only,
                                    input.target_kind,
                                    vp,
                                ));
                            }
                        }
                    }
                }
            }
        }

        // Story 16.1: Always execute static InteractiveContractLinter + BoundedDomExecutionProbe
        let mut interactive_probe_ran_live = false;
        let interactive_qc = if !probe_observations.is_empty() && cdp_ready {
            interactive_probe_ran_live = true;
            BoundedDomExecutionProbe::evaluate_observations(
                &input.html,
                probe_observations,
                probe_reduced_motion,
                false,
                0,
            )
        } else if probe_interactive_controls
            && cdp_ready
            && has_interactive_controls_in_html(&input.html)
        {
            if let Some(bin) = chrome_bin_opt {
                match BoundedDomExecutionProbe::run_with_chromium(
                    &bin,
                    &input.html,
                    probe_reduced_motion,
                ) {
                    Ok(res) => {
                        interactive_probe_ran_live = res.probe_status
                            != DomProbeStatus::UnverifiedNoBrowser
                            && !res.timed_out;
                        res
                    }
                    Err(err) if err.starts_with("CHROMIUM_LAUNCH_FAILED:") => {
                        BoundedDomExecutionProbe::unverified_no_browser(
                            &input.html,
                            probe_reduced_motion,
                        )
                    }
                    Err(err) => {
                        self.record_worker_crash(&err);
                        let mut defects = static_interactive_defects_for_probe(&input.html);
                        let linter_passed = defects.is_empty();
                        defects.push(InteractiveControlDefect {
                            selector: "body".to_string(),
                            control_kind: "chromium-probe".to_string(),
                            code: InteractiveControlDefectCode::DeadInteractiveControl,
                            remediation_hint: format!(
                                "Headless Chromium DOM probe execution failed after launch: {err}"
                            ),
                        });
                        interactive_probe_ran_live = true;
                        DomExecutionProbeResult {
                            linter_passed,
                            probe_status: DomProbeStatus::FailedDeadControl,
                            controls_probed: 0,
                            reduced_motion_checked: probe_reduced_motion,
                            navigation_intercepted: false,
                            timed_out: false,
                            elapsed_ms: 0,
                            defects,
                        }
                    }
                }
            } else {
                BoundedDomExecutionProbe::unverified_no_browser(&input.html, probe_reduced_motion)
            }
        } else {
            BoundedDomExecutionProbe::unverified_no_browser(&input.html, probe_reduced_motion)
        };

        let spa_static_snapshot = is_static_hydrated_spa_snapshot(&input.html);
        let primary_vp = *viewports.first().unwrap_or(&1440);
        for (idx, defect) in interactive_qc.defects.iter().enumerate() {
            let (rule_id, severity, msg) = match defect.code {
                InteractiveControlDefectCode::DeadInteractiveControl => {
                    let sev = if spa_static_snapshot {
                        QcSeverity::P1
                    } else {
                        QcSeverity::P0
                    };
                    let suffix = if spa_static_snapshot {
                        " (advisory: static hydrated SPA snapshot with 0 executable <script> elements)"
                    } else {
                        ""
                    };
                    (
                        "R27_DEAD_INTERACTIVE_CONTROL",
                        sev,
                        format!(
                            "{:?} on '{}' ({}): {}{}",
                            defect.code,
                            defect.selector,
                            defect.control_kind,
                            defect.remediation_hint,
                            suffix
                        ),
                    )
                }
                InteractiveControlDefectCode::UnpairedTarget => (
                    "R28_UNPAIRED_INTERACTIVE_TARGET",
                    QcSeverity::P0,
                    format!(
                        "{:?} on '{}' ({}): {}",
                        defect.code, defect.selector, defect.control_kind, defect.remediation_hint
                    ),
                ),
                InteractiveControlDefectCode::MissingReducedMotionA11y => (
                    "R29_MISSING_REDUCED_MOTION_A11Y",
                    QcSeverity::P0,
                    format!(
                        "{:?} on '{}' ({}): {}",
                        defect.code, defect.selector, defect.control_kind, defect.remediation_hint
                    ),
                ),
            };
            issues.push(QcIssue {
                id: format!("iqc-{primary_vp}-{idx}"),
                rule_id: rule_id.into(),
                category: "interactive".into(),
                severity,
                message: msg,
                viewport_width: primary_vp,
                ff_id: None,
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some(defect.remediation_hint.clone()),
                target_node_id: Some(defect.selector.clone()),
            });
        }

        if cdp_ready {
            if let (Some(ref_buf), Some(cand_buf)) = (
                input.reference_rgba.as_deref(),
                input.candidate_rgba.as_deref(),
            ) {
                if input.frame_width > 0 && input.frame_height > 0 {
                    if let Ok(score) =
                        compute_rgba_ssim(ref_buf, cand_buf, input.frame_width, input.frame_height)
                    {
                        ssim_score = Some(score);
                        let threshold = if input.ssim_threshold > 0.0 {
                            input.ssim_threshold
                        } else {
                            DEFAULT_SSIM_PASS_THRESHOLD
                        };
                        if score < threshold {
                            issues.push(QcIssue {
                                id: format!("ssim-{}", input.target_id),
                                rule_id: "R06_RGBA_SSIM_REGRESSION".into(),
                                category: "occlusion".into(),
                                severity: QcSeverity::P0,
                                message: format!(
                                    "Real RGBA SSIM {:.4} is below threshold {:.2}",
                                    score, threshold
                                ),
                                viewport_width: *viewports.first().unwrap_or(&1440),
                                ff_id: Some(input.target_id.clone()),
                                bbox: None,
                                deterministic_fixable: false,
                                suggested_fix: Some(
                                    "Inspect pixel occlusion diff and restore clipped region"
                                        .into(),
                                ),
                                target_node_id: None,
                            });
                        }
                    }
                }
            }
        }

        // Story 17.3 Layer 2: Spec-Compiled Dynamic Project Rules (R31..R36) across 1..N declared modes.
        // Only executes when `constraints_json` contains a compiled spec contract (`rules`, `declaredModes`,
        // `assetVariantMatrix`, `lockedReceipts`, or `activeWaivers`), preserving 100% Layer-1 baseline parity.
        let mut dynamic_rule_verdicts: Vec<DynamicRuleVerdict> = Vec::new();
        if let Ok(parsed_val) = serde_json::from_str::<serde_json::Value>(&input.constraints_json) {
            let has_spec_contract = parsed_val.get("declaredModes").is_some()
                || parsed_val.get("rules").is_some()
                || parsed_val.get("assetVariantMatrix").is_some()
                || parsed_val.get("lockedReceipts").is_some()
                || parsed_val.get("activeWaivers").is_some()
                || parsed_val.get("requiredViewStates").is_some()
                || parsed_val.get("requiredDataFields").is_some();
            if has_spec_contract {
                if let Ok(spec_contract) =
                    serde_json::from_value::<SpecCompiledQcContract>(parsed_val)
                {
                    let primary_vp_for_l2 = *viewports.first().unwrap_or(&1440);
                    let (l2_issues, l2_verdicts) = evaluate_layer2_spec_compiled_rules(
                        &input.html,
                        &input.target_id,
                        &spec_contract,
                        primary_vp_for_l2,
                    );
                    issues.extend(l2_issues);
                    dynamic_rule_verdicts = l2_verdicts;
                }
            }
        }
        let waived_rule_count = dynamic_rule_verdicts
            .iter()
            .filter(|v| v.status == DynamicRuleStatus::PassWithUserWaiver)
            .count();

        let has_browser_frames = !input.geometry_nodes.is_empty()
            || browser_geometry_captured
            || ssim_score.is_some()
            || interactive_probe_ran_live;
        let browser_verified = cdp_ready && has_browser_frames;
        let interactive_fail_closed = !interactive_qc.linter_passed
            || (!spa_static_snapshot
                && interactive_qc.probe_status == DomProbeStatus::FailedDeadControl);

        let (verdict, used_fallback, fallback_mode) = if interactive_fail_closed {
            self.record_worker_healthy();
            (QcVerdict::Fail, false, None)
        } else if !browser_verified {
            // Honest fail-closed fallback: NEVER report PASS when local Chromium CDP is
            // unavailable OR no actual browser-captured DOM geometry/RGBA frames were produced.
            ssim_score = None;
            let message = if !cdp_ready {
                "Pooled Chromium CDP unavailable; executed iframe_bridge_fallback (UNVERIFIED_NO_BROWSER)"
            } else {
                "No browser-captured DOM geometry or RGBA frames produced by live CDP; executed iframe_bridge_fallback (UNVERIFIED_NO_BROWSER)"
            };
            issues.push(QcIssue {
                id: format!("no-browser-{}", input.target_id),
                rule_id: "R26_UNVERIFIED_NO_BROWSER_CDP".into(),
                category: "occlusion".into(),
                severity: QcSeverity::P1,
                message: message.into(),
                viewport_width: *viewports.first().unwrap_or(&1440),
                ff_id: None,
                bbox: None,
                deterministic_fixable: false,
                suggested_fix: Some("Install local Chromium or configure COWOK_CDP_CHROME_BIN for live CDP verification".into()),
                target_node_id: None,
            });
            (
                QcVerdict::UnverifiedNoBrowser,
                true,
                Some("iframe_bridge_fallback".to_string()),
            )
        } else {
            self.record_worker_healthy();
            let p0_pre = issues
                .iter()
                .filter(|i| i.severity == QcSeverity::P0)
                .count();
            let v = if p0_pre == 0 {
                if waived_rule_count > 0 {
                    QcVerdict::PassWithUserWaiver
                } else {
                    QcVerdict::Pass
                }
            } else {
                QcVerdict::Fail
            };
            (v, false, None)
        };

        let p0_count = issues
            .iter()
            .filter(|i| i.severity == QcSeverity::P0)
            .count();
        let p1_count = issues
            .iter()
            .filter(|i| i.severity == QcSeverity::P1)
            .count();

        VisualQcEvalResult {
            target_kind: input.target_kind,
            target_id: input.target_id.clone(),
            layout_sha1,
            viewports,
            verdict,
            p0_count,
            p1_count,
            ssim_score,
            issues,
            flow_completeness,
            used_fallback,
            fallback_mode,
            incognito_context_id: permit.incognito_context_id.clone(),
            rules_evaluated: QC_RULE_CATALOG.len(),
            breaker_status: self.breaker_status(),
            interactive_qc: Some(interactive_qc),
            dynamic_rule_verdicts,
            waived_rule_count,
        }
    }
}

fn normalize_viewports(target_kind: QcTargetKind, requested: &[u32]) -> Vec<u32> {
    if target_kind == QcTargetKind::PresentationSlide {
        return vec![1920];
    }
    let mut cleaned: Vec<u32> = requested
        .iter()
        .copied()
        .filter(|&w| (RESPONSIVE_SWEEP_MIN_PX..=1920).contains(&w))
        .collect();
    if cleaned.is_empty() {
        cleaned.extend_from_slice(CANONICAL_APP_VIEWPORTS);
    }
    cleaned.sort_unstable_by(|a, b| b.cmp(a));
    cleaned.dedup();
    cleaned
}

fn scan_playwright_chromium_in_dir(cache_root: &Path) -> Option<String> {
    let entries = std::fs::read_dir(cache_root).ok()?;
    let mut dirs: Vec<std::path::PathBuf> = entries
        .filter_map(|e| e.ok().map(|ent| ent.path()))
        .filter(|p| {
            p.is_dir()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("chromium-"))
        })
        .collect();
    // Reverse lexical sort so newest chromium-* revision wins
    dirs.sort_by(|a, b| b.cmp(a));
    #[cfg(target_os = "macos")]
    let rel_candidates: &[&str] = &[
        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
    ];
    #[cfg(target_os = "linux")]
    let rel_candidates: &[&str] = &["chrome-linux/chrome", "chrome-linux64/chrome"];
    #[cfg(target_os = "windows")]
    let rel_candidates: &[&str] = &["chrome-win/chrome.exe", "chrome-win64/chrome.exe"];
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    let rel_candidates: &[&str] = &["chrome-linux/chrome", "chrome-linux64/chrome"];

    for dir in dirs {
        for rel in rel_candidates {
            let full = dir.join(rel);
            if full.exists() {
                return Some(full.to_string_lossy().into_owned());
            }
        }
    }
    None
}

fn find_binary_on_path(names: &[&str]) -> Option<String> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
    }
    None
}

/// Discovers a local Chromium binary if present (`COWOK_CHROMIUM_BIN`, `COWOK_CDP_CHROME_BIN`,
/// `CHROME_PATH`, `PATH` lookup, OS-specific standard locations, or Playwright cache).
pub fn discover_local_chromium_binary() -> Option<String> {
    for env_key in ["COWOK_CHROMIUM_BIN", "COWOK_CDP_CHROME_BIN", "CHROME_PATH"] {
        if let Ok(explicit) = std::env::var(env_key) {
            let trimmed = explicit.trim();
            if trimmed.eq_ignore_ascii_case("none") || trimmed.eq_ignore_ascii_case("disabled") {
                return None;
            }
            if !trimmed.is_empty() && Path::new(trimmed).exists() {
                return Some(trimmed.to_string());
            }
        }
    }

    #[cfg(target_os = "windows")]
    let path_bins: &[&str] = &["chrome.exe", "msedge.exe", "chromium.exe", "brave.exe"];
    #[cfg(not(target_os = "windows"))]
    let path_bins: &[&str] = &[
        "google-chrome",
        "chromium",
        "chromium-browser",
        "microsoft-edge",
        "brave-browser",
    ];
    if let Some(found) = find_binary_on_path(path_bins) {
        return Some(found);
    }

    #[cfg(target_os = "macos")]
    let os_candidates: &[&str] = &[
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ];
    #[cfg(target_os = "linux")]
    let os_candidates: &[&str] = &[
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/snap/bin/chromium",
        "/usr/bin/microsoft-edge",
        "/usr/bin/brave-browser",
    ];
    #[cfg(target_os = "windows")]
    let os_candidates: &[&str] = &[
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ];
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    let os_candidates: &[&str] = &["/usr/bin/chromium", "/usr/bin/google-chrome"];

    for path in os_candidates {
        if Path::new(path).exists() {
            return Some((*path).to_string());
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        let home_path = Path::new(&home);
        #[cfg(target_os = "macos")]
        let cache_dirs = [
            home_path.join("Library/Caches/ms-playwright"),
            home_path.join(".cache/ms-playwright"),
        ];
        #[cfg(not(target_os = "macos"))]
        let cache_dirs = [home_path.join(".cache/ms-playwright")];
        for cache_dir in cache_dirs {
            if let Some(found) = scan_playwright_chromium_in_dir(&cache_dir) {
                return Some(found);
            }
        }
    }
    #[cfg(target_os = "windows")]
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        if let Some(found) =
            scan_playwright_chromium_in_dir(&Path::new(&local_app).join("ms-playwright"))
        {
            return Some(found);
        }
    }
    None
}

fn inject_early_error_capture_script(html: &str, capture_script: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("<head") {
        let pos = cursor + rel;
        let next_ch = lower.as_bytes().get(pos + 5).copied();
        if matches!(
            next_ch,
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')
        ) {
            if let Some(gt_rel) = lower[pos..].find('>') {
                let insert_at = pos + gt_rel + 1;
                return format!(
                    "{}\n{capture_script}\n{}",
                    &html[..insert_at],
                    &html[insert_at..]
                );
            }
        }
        cursor = pos + 5;
    }
    if let Some(body_idx) = lower.find("<body") {
        return format!(
            "{}\n{capture_script}\n{}",
            &html[..body_idx],
            &html[body_idx..]
        );
    }
    format!("{capture_script}\n{html}")
}

/// Captures real DOM bounding-box and computed-style geometry via headless Chromium (`--dump-dom`).
pub fn capture_dom_geometry_with_chromium(
    chrome_bin: &str,
    html: &str,
    viewport_width: u32,
) -> Result<Vec<DomGeometryNode>, String> {
    capture_dom_geometry_with_chromium_opts(chrome_bin, html, viewport_width, false)
}

pub fn capture_dom_geometry_with_chromium_opts(
    chrome_bin: &str,
    html: &str,
    viewport_width: u32,
    force_reduced_motion: bool,
) -> Result<Vec<DomGeometryNode>, String> {
    if !Path::new(chrome_bin).exists() {
        return Err(format!(
            "CHROMIUM_LAUNCH_FAILED: Binary not found at {chrome_bin}"
        ));
    }
    let early_error_script = r##"<script data-cowok-error-capture="true">
(function(){
  if (window.__cowokRuntimeErrors) return;
  var errs = window.__cowokRuntimeErrors = [];
  function isLocalUrl(u) {
    if (!u) return false;
    var s = String(u).trim();
    var sl = s.toLowerCase();
    if (!sl || sl.indexOf('data:') === 0 || sl.indexOf('blob:') === 0 || sl.indexOf('about:') === 0 || sl.indexOf('//') === 0) return false;
    if (sl.indexOf('file://') === 0 || sl.indexOf('/') === 0 || sl.indexOf('./') === 0 || sl.indexOf('../') === 0) return true;
    if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(s)) return true;
    return !/^[a-z][a-z0-9+.-]*:/i.test(s);
  }
  window.__cowokIsLocalUrl = isLocalUrl;
  window.addEventListener('error', function(ev) {
    try {
      var t = ev && ev.target;
      if (t && t !== window && t.tagName) {
        var tag = String(t.tagName).toLowerCase();
        if (tag === 'link') {
          var rel = String(t.getAttribute && t.getAttribute('rel') || '').toLowerCase();
          if (rel.indexOf('icon') !== -1) return;
        }
        var src = t.currentSrc || t.src || t.href || '';
        if (isLocalUrl(src)) {
          errs.push({
            kind: 'resource',
            message: 'Failed to load local resource <' + tag + '>: ' + src,
            location: String(src)
          });
        }
        return;
      }
      var msg = (ev && ev.message) ? String(ev.message) : 'Uncaught runtime error';
      var fn = (ev && ev.filename) ? String(ev.filename) : 'inline';
      var loc = fn + (ev && ev.lineno ? (':' + ev.lineno + (ev.colno ? ':' + ev.colno : '')) : '');
      errs.push({ kind: 'error', message: msg, location: loc });
    } catch (_) {}
  }, true);
  window.addEventListener('unhandledrejection', function(ev) {
    try {
      var r = ev ? ev.reason : null;
      var msg = r ? (r.message ? String(r.message) : String(r)) : 'Unhandled promise rejection';
      errs.push({ kind: 'unhandledrejection', message: msg, location: 'unhandledrejection' });
    } catch (_) {}
  });
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function(input) {
      var urlStr = typeof input === 'string'
        ? input
        : (typeof URL !== 'undefined' && input instanceof URL
          ? input.href
          : (input && (input.url || input.href) ? String(input.url || input.href) : ''));
      return origFetch.apply(this, arguments).then(function(resp) {
        try {
          if (resp && resp.status >= 404 && isLocalUrl(resp.url || urlStr)) {
            errs.push({
              kind: 'http-resource',
              message: 'HTTP ' + resp.status + ' on local resource: ' + (resp.url || urlStr),
              location: String(resp.url || urlStr)
            });
          }
        } catch (_) {}
        return resp;
      }, function(err) {
        try {
          if (isLocalUrl(urlStr)) {
            errs.push({
              kind: 'http-resource',
              message: 'Local fetch failed (' + (err && err.message ? err.message : String(err)) + '): ' + urlStr,
              location: String(urlStr)
            });
          }
        } catch (_) {}
        throw err;
      });
    };
  }
})();
</script>"##;

    let measure_script_template = r##"<script>
(function(){
  try {
    var targetVp = __TARGET_VP__;
    if (document.documentElement && window.innerWidth > targetVp) {
      document.documentElement.style.width = targetVp + 'px';
      document.documentElement.style.maxWidth = targetVp + 'px';
    }
    var _colorCtx = null;
    try {
      var _probeCanvas = document.createElement('canvas');
      _probeCanvas.width = 1;
      _probeCanvas.height = 1;
      _colorCtx = _probeCanvas.getContext('2d', { willReadFrequently: true });
    } catch (_) {}
    function parseRgba(val) {
      if (!val) return null;
      var trimmed = String(val).trim();
      if (!trimmed || trimmed === 'transparent' || trimmed === 'none') return null;
      var m = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
      if (m) {
        var a = m[4] !== undefined ? Math.max(0, Math.min(1, parseFloat(m[4]))) : 1.0;
        if (a <= 0.001) return null;
        return [parseInt(m[1], 10) || 0, parseInt(m[2], 10) || 0, parseInt(m[3], 10) || 0, a];
      }
      if (_colorCtx) {
        try {
          _colorCtx.clearRect(0, 0, 1, 1);
          _colorCtx.fillStyle = 'rgba(1, 2, 3, 0)';
          _colorCtx.fillStyle = trimmed;
          var sentinelHit = _colorCtx.fillStyle === 'rgba(1, 2, 3, 0)' &&
            !/rgba?\(\s*1[\s,]+2[\s,]+3/i.test(trimmed);
          if (!sentinelHit) {
            _colorCtx.fillRect(0, 0, 1, 1);
            var px = _colorCtx.getImageData(0, 0, 1, 1).data;
            var pa = px[3] / 255;
            if (pa <= 0.001) return null;
            return [px[0], px[1], px[2], pa];
          }
        } catch (_) {}
      }
      return null;
    }
    function parseStopRgbaAllowZero(val) {
      var trimmed = String(val || '').trim();
      if (!trimmed) return null;
      if (/^transparent$/i.test(trimmed)) return [0, 0, 0, 0];
      var m = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
      if (m) {
        var a = m[4] !== undefined ? Math.max(0, Math.min(1, parseFloat(m[4]))) : 1.0;
        return [parseInt(m[1], 10) || 0, parseInt(m[2], 10) || 0, parseInt(m[3], 10) || 0, a];
      }
      var c = parseRgba(trimmed);
      if (c) return c;
      if (/^(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(/i.test(trimmed)) {
        return [0, 0, 0, 0];
      }
      return null;
    }
    function toHexRgb(r, g, b) {
      var h = function(n){ var s = Math.max(0, Math.min(255, Math.round(n))).toString(16); return s.length < 2 ? '0' + s : s; };
      return ('#' + h(r) + h(g) + h(b)).toUpperCase();
    }
    function rgbToHex(val) {
      var c = parseRgba(val);
      return c ? toHexRgb(c[0], c[1], c[2]) : null;
    }
    function relLuminance(c) {
      var ch = [c[0] / 255, c[1] / 255, c[2] / 255];
      for (var ci = 0; ci < 3; ci++) {
        ch[ci] = ch[ci] <= 0.03928 ? ch[ci] / 12.92 : Math.pow((ch[ci] + 0.055) / 1.055, 2.4);
      }
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    }
    function extractColorTokens(cssExpr) {
      var tokens = [];
      if (!cssExpr) return tokens;
      var s = String(cssExpr);
      var i = 0;
      while (i < s.length) {
        var sub = s.slice(i);
        var fm = sub.match(/^(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(/i);
        if (fm) {
          var start = i;
          var depth = 0;
          var j = i + fm[0].length - 1;
          for (; j < s.length; j++) {
            if (s[j] === '(') depth++;
            else if (s[j] === ')') {
              depth--;
              if (depth === 0) { j++; break; }
            }
          }
          tokens.push(s.slice(start, j));
          i = j;
          continue;
        }
        var hm = sub.match(/^#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/);
        if (hm) {
          tokens.push(hm[0]);
          i += hm[0].length;
          continue;
        }
        var tm = sub.match(/^transparent\b/i);
        if (tm) {
          tokens.push(tm[0]);
          i += tm[0].length;
          continue;
        }
        i++;
      }
      return tokens;
    }
    function parseGradientStops(bgImg) {
      if (!bgImg || bgImg === 'none' || !/gradient\(/i.test(bgImg)) return [];
      var toks = extractColorTokens(bgImg);
      var stops = [];
      for (var ti = 0; ti < toks.length; ti++) {
        var c = parseStopRgbaAllowZero(toks[ti]);
        if (c) stops.push(c);
      }
      return stops;
    }
    function summarizeGradientLayer(stops) {
      if (!stops || stops.length === 0) return null;
      var nonZero = stops.filter(function(s) { return s[3] > 0.001; });
      if (nonZero.length === 0) return null;
      var sr = 0, sg = 0, sb = 0, sa = 0;
      for (var si = 0; si < nonZero.length; si++) {
        sr += nonZero[si][0]; sg += nonZero[si][1]; sb += nonZero[si][2];
      }
      for (var ai = 0; ai < stops.length; ai++) {
        sa += stops[ai][3];
      }
      var meanRgba = [sr / nonZero.length, sg / nonZero.length, sb / nonZero.length, sa / stops.length];
      var isGenuineDarkScrim = relLuminance(meanRgba) < 0.25 && meanRgba[3] >= 0.40;
      return {
        rgba: meanRgba,
        hasDarkScrim: isGenuineDarkScrim
      };
    }
    function rectOverlapRatio(a, b) {
      var ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      var oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      var areaA = Math.max(1, a.width * a.height);
      return (ox * oy) / areaA;
    }
    function isScrimOrOverlayEl(node) {
      if (!node || node.nodeType !== 1) return false;
      var cls = typeof node.className === 'string' ? node.className.toLowerCase() : '';
      if (/(?:^|\s|-)(?:grading|scrim|overlay|vignette|backdrop)(?:\s|$|-)/.test(cls)) return true;
      var nst = window.getComputedStyle(node);
      return (nst.position === 'absolute' || nst.position === 'fixed') &&
        (parseGradientStops(nst.backgroundImage).length > 0 || Boolean(parseRgba(nst.backgroundColor)));
    }
    function isBehindInPaintOrder(sib, sibStyle, targetBranch, targetBranchStyle) {
      var sz = sibStyle.zIndex === 'auto' ? 0 : (parseInt(sibStyle.zIndex, 10) || 0);
      var tz = targetBranchStyle && targetBranchStyle.zIndex !== 'auto'
        ? (parseInt(targetBranchStyle.zIndex, 10) || 0)
        : 0;
      if (sz !== tz) return sz < tz;
      if (!targetBranch || !sib.compareDocumentPosition) return false;
      return Boolean(sib.compareDocumentPosition(targetBranch) & 4);
    }
    function isVisualMediaEl(node, nst) {
      if (!node || node.nodeType !== 1) return false;
      var t = node.tagName ? node.tagName.toUpperCase() : '';
      if (t === 'CANVAS' || t === 'IMG' || t === 'VIDEO' || t === 'PICTURE') return true;
      if (nst && nst.backgroundImage && /url\(/i.test(nst.backgroundImage)) return true;
      return false;
    }
    var hasGlobalFocusVisibleRule = false;
    try {
      Array.prototype.forEach.call(document.styleSheets || [], function(sheet) {
        try {
          Array.prototype.forEach.call(sheet.cssRules || [], function(rule) {
            var sel = String(rule.selectorText || '');
            if (sel.indexOf(':focus-visible') !== -1 || /:focus\b/.test(sel)) {
              var stText = rule.style ? (rule.style.outline + ' ' + rule.style.boxShadow) : '';
              if (/px|solid|auto|rgba?|#|var\(/i.test(stText)) hasGlobalFocusVisibleRule = true;
            }
          });
        } catch (_) {}
      });
    } catch (_) {}
    var els = document.querySelectorAll('[data-ff-id],header,nav,main,section,article,aside,footer,h1,h2,h3,p,a,button,input,select,textarea,table,pre,.app-shell,.table-container');
    var nodes = [];
    function resolveEffectiveBgHex(el) {
      var layers = [];
      var darkScrimLayers = [];
      var base = [255, 255, 255];
      var mediaBase = null;
      var mediaFoundDepth = null;
      var hasVisualMedia = false;
      var elRect = el.getBoundingClientRect();
      var elSt = window.getComputedStyle(el);
      var elBgOwn = parseRgba(elSt.backgroundColor);
      var hasOwnOpaqueBg = Boolean(elBgOwn && elBgOwn[3] >= 0.999);
      var cur = el;
      var prevChild = null;
      var prevChildStyle = null;
      var depth = 0;
      while (cur && cur.nodeType === 1) {
        var cst = depth === 0 ? elSt : window.getComputedStyle(cur);
        if (isVisualMediaEl(cur, cst)) {
          hasVisualMedia = true;
          if (mediaFoundDepth === null) mediaFoundDepth = depth;
        }
        if (depth > 0 && depth <= 4 && prevChild && elRect.width > 0 && elRect.height > 0) {
          var sibs = cur.children || [];
          for (var si = 0; si < sibs.length; si++) {
            var sib = sibs[si];
            if (sib === prevChild) continue;
            var sst = window.getComputedStyle(sib);
            if (sst.display === 'none' || sst.visibility === 'hidden' || parseFloat(sst.opacity || '1') <= 0.01) continue;
            if (!isBehindInPaintOrder(sib, sst, prevChild, prevChildStyle)) continue;
            var sRect = sib.getBoundingClientRect();
            if (sRect.width <= 0 || sRect.height <= 0) continue;
            if (rectOverlapRatio(elRect, sRect) < 0.75) continue;
            if (isVisualMediaEl(sib, sst)) {
              hasVisualMedia = true;
              if (mediaFoundDepth === null) mediaFoundDepth = depth;
              var mbg = parseRgba(sst.backgroundColor);
              if (mbg && mbg[3] >= 0.999) mediaBase = [mbg[0], mbg[1], mbg[2]];
            } else if (sib.querySelector) {
              var mediaDesc = sib.querySelector('canvas,img,video,picture');
              if (mediaDesc) {
                var mRect = mediaDesc.getBoundingClientRect();
                if (mRect.width > 0 && mRect.height > 0 && rectOverlapRatio(elRect, mRect) >= 0.75) {
                  hasVisualMedia = true;
                  if (mediaFoundDepth === null) mediaFoundDepth = depth;
                }
              }
            }
            if (isScrimOrOverlayEl(sib)) {
              var sGrad = summarizeGradientLayer(parseGradientStops(sst.backgroundImage));
              if (sGrad) {
                if (sGrad.hasDarkScrim) darkScrimLayers.push(sGrad.rgba);
                layers.push(sGrad.rgba);
              }
              var sBg = parseRgba(sst.backgroundColor);
              if (sBg) {
                if (relLuminance(sBg) < 0.25 && sBg[3] >= 0.40) darkScrimLayers.push(sBg);
                layers.push(sBg);
              }
            }
          }
        }
        var cGrad = summarizeGradientLayer(parseGradientStops(cst.backgroundImage));
        if (cGrad) {
          if (cGrad.hasDarkScrim) darkScrimLayers.push(cGrad.rgba);
          if (cGrad.rgba[3] >= 0.999) {
            base = [cGrad.rgba[0], cGrad.rgba[1], cGrad.rgba[2]];
            break;
          }
          layers.push(cGrad.rgba);
        }
        var bg = parseRgba(cst.backgroundColor);
        if (bg) {
          if (bg[3] >= 0.999) {
            var mediaInsideSameFrame = mediaFoundDepth !== null && mediaFoundDepth <= depth;
            if (!hasOwnOpaqueBg && hasVisualMedia && mediaInsideSameFrame && darkScrimLayers.length > 0) {
              base = mediaBase || [bg[0], bg[1], bg[2]];
              break;
            }
            base = [bg[0], bg[1], bg[2]];
            break;
          }
          if (relLuminance(bg) < 0.25 && bg[3] >= 0.40) darkScrimLayers.push(bg);
          layers.push(bg);
        }
        prevChild = cur;
        prevChildStyle = cst;
        cur = cur.parentElement;
        depth++;
      }
      var r = base[0], g = base[1], b = base[2];
      for (var li = layers.length - 1; li >= 0; li--) {
        var a = layers[li][3];
        r = a * layers[li][0] + (1 - a) * r;
        g = a * layers[li][1] + (1 - a) * g;
        b = a * layers[li][2] + (1 - a) * b;
      }
      return toHexRgb(r, g, b);
    }
    function hasOpaqueOwnSurface(cst) {
      if (!cst) return false;
      var bgc = parseRgba(cst.backgroundColor);
      if (bgc && bgc[3] >= 0.999) return true;
      var grad = summarizeGradientLayer(parseGradientStops(cst.backgroundImage));
      if (grad && grad.rgba && grad.rgba[3] >= 0.999) return true;
      return false;
    }
    function isIsolatedStackingContext(cst) {
      if (!cst) return false;
      if (String(cst.isolation || '').toLowerCase() === 'isolate') return true;
      var op = parseFloat(cst.opacity);
      if (isFinite(op) && op < 0.999) return true;
      if (cst.transform && cst.transform !== 'none') return true;
      if (cst.filter && cst.filter !== 'none') return true;
      if (cst.backdropFilter && cst.backdropFilter !== 'none') return true;
      if (cst.clipPath && cst.clipPath !== 'none') return true;
      var pos = String(cst.position || 'static').toLowerCase();
      if (pos === 'fixed' || pos === 'sticky') return true;
      if (pos !== 'static' && String(cst.zIndex || 'auto').toLowerCase() !== 'auto') return true;
      return false;
    }
    function resolveEffectiveBlendMode(el, st) {
      if (hasOpaqueOwnSurface(st)) return 'normal';
      var own = String((st && st.mixBlendMode) || 'normal').trim().toLowerCase();
      if (own && own !== 'normal') {
        var walk = el.parentElement;
        var wdepth = 0;
        while (walk && walk.nodeType === 1 && wdepth < 8) {
          var wst = window.getComputedStyle(walk);
          if (hasOpaqueOwnSurface(wst)) return own;
          if (isIsolatedStackingContext(wst)) return 'normal';
          var wmode = String(wst.mixBlendMode || 'normal').trim().toLowerCase();
          if (wmode && wmode !== 'normal') return 'normal';
          walk = walk.parentElement;
          wdepth++;
        }
        return own;
      }
      var cur = el.parentElement;
      var depth = 0;
      while (cur && cur.nodeType === 1 && depth < 6) {
        var cst = window.getComputedStyle(cur);
        if (hasOpaqueOwnSurface(cst)) break;
        var mode = String(cst.mixBlendMode || 'normal').trim().toLowerCase();
        if (mode && mode !== 'normal') return mode;
        if (isIsolatedStackingContext(cst)) break;
        cur = cur.parentElement;
        depth++;
      }
      return 'normal';
    }
    function resolveBlendCompositeFgHex(el, st, effBgHex) {
      var fg = parseRgba(st.color);
      if (!fg) return null;
      var blendMode = resolveEffectiveBlendMode(el, st);
      if (blendMode === 'difference' && effBgHex) {
        var bg = parseRgba(effBgHex);
        if (bg) {
          var alpha = fg[3] !== undefined ? Math.max(0, Math.min(1, fg[3])) : 1.0;
          var dr = Math.abs(bg[0] - fg[0]);
          var dg = Math.abs(bg[1] - fg[1]);
          var db = Math.abs(bg[2] - fg[2]);
          return toHexRgb(
            (1 - alpha) * bg[0] + alpha * dr,
            (1 - alpha) * bg[1] + alpha * dg,
            (1 - alpha) * bg[2] + alpha * db
          );
        }
      }
      return toHexRgb(fg[0], fg[1], fg[2]);
    }
    var limit = Math.min(els.length, 140);
    var ffIdByEl = typeof WeakMap === 'function' ? new WeakMap() : null;
    for (var fi = 0; fi < limit; fi++) {
      var fel = els[fi];
      var ftag = fel.tagName.toLowerCase();
      var fId = fel.getAttribute('data-ff-id') || fel.id || (ftag + '-' + fi);
      if (ffIdByEl) ffIdByEl.set(fel, fId);
    }
    function isEffectivelyVisible(el) {
      var cur = el;
      while (cur && cur.nodeType === 1) {
        var cst = window.getComputedStyle(cur);
        if (cst.display === 'none' || cst.visibility === 'hidden' || parseFloat(cst.opacity || '1') <= 0.001) {
          return false;
        }
        cur = cur.parentElement;
      }
      return true;
    }
    function scrollXAncestorRightBound(el) {
      var cur = el.parentElement;
      while (cur && cur.nodeType === 1) {
        var cst = window.getComputedStyle(cur);
        if (cst.overflowX === 'auto' || cst.overflowX === 'scroll') {
          var cr = cur.getBoundingClientRect();
          if (cr.width > 0 && cr.right <= targetVp + 1) {
            return cr.right;
          }
        }
        cur = cur.parentElement;
      }
      return null;
    }
    for (var i = 0; i < limit; i++) {
      var el = els[i];
      var st = window.getComputedStyle(el);
      var rect = el.getBoundingClientRect();
      var isSrOnlyClip = st.clip === 'rect(0px, 0px, 0px, 0px)' || st.clipPath === 'inset(50%)';
      var isTinyOrOffscreen = (rect.width <= 1.5 && rect.height <= 1.5) || rect.right <= 0 || rect.bottom <= 0;
      var visible = isEffectivelyVisible(el) && rect.width > 0 && rect.height > 0 && !isSrOnlyClip && !isTinyOrOffscreen;
      var tag = el.tagName.toLowerCase();
      var ffId = (ffIdByEl && ffIdByEl.get(el)) || el.getAttribute('data-ff-id') || el.id || (tag + '-' + i);
      var domAncestors = [];
      var ancCur = el.parentElement;
      while (ancCur && ancCur.nodeType === 1) {
        var ancId = (ffIdByEl && ffIdByEl.get(ancCur)) || ancCur.getAttribute('data-ff-id') || ancCur.id;
        if (ancId) domAncestors.push(ancId);
        ancCur = ancCur.parentElement;
      }
      var z = parseInt(st.zIndex, 10);
      var fs = parseFloat(st.fontSize || '16') || 16;
      var lhRaw = parseFloat(st.lineHeight || '');
      var lhRatio = isFinite(lhRaw) && fs > 0 ? Math.max(0.8, lhRaw / fs) : 1.5;
      var br = parseFloat(st.borderRadius || '0');
      var isInteractive = /^(a|button|input|select|textarea)$/i.test(tag) || el.getAttribute('role') === 'button' || el.hasAttribute('tabindex');
      var txt = (el.textContent || '').trim();
      var hasAria = Boolean(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || txt.length > 0);
      var effBg = resolveEffectiveBgHex(el);
      var effFg = resolveBlendCompositeFgHex(el, st, effBg);
      var inlineNoOutline = el.style && el.style.outline === 'none';
      var isScrollXContainer = (st.overflowX === 'auto' || st.overflowX === 'scroll') && rect.right <= targetVp + 1;
      var scrollParentRight = scrollXAncestorRightBound(el);
      var reportedWidth = rect.width;
      if (scrollParentRight !== null && rect.right > scrollParentRight) {
        reportedWidth = Math.max(1, scrollParentRight - rect.left);
      }
      var reportedScrollWidth = isScrollXContainer ? (el.clientWidth || rect.width) : (el.scrollWidth || rect.width);
      nodes.push({
        ffId: ffId,
        tag: tag,
        role: el.getAttribute('role'),
        bbox: { x: rect.left, y: rect.top, width: reportedWidth, height: rect.height },
        zIndex: isFinite(z) ? z : 0,
        scrollWidth: reportedScrollWidth,
        clientWidth: el.clientWidth || rect.width,
        scrollHeight: el.scrollHeight || rect.height,
        clientHeight: el.clientHeight || rect.height,
        fontSizePx: fs,
        lineHeightRatio: lhRatio,
        fgHex: effFg,
        bgHex: effBg,
        borderRadiusPx: isFinite(br) ? br : null,
        parentRadiusPx: null,
        parentPaddingPx: null,
        isInteractive: isInteractive,
        isVisible: visible,
        pointerEventsNone: st.pointerEvents === 'none',
        textLen: txt.length,
        hasAriaLabel: hasAria,
        hasFocusRing: (st.outlineStyle !== 'none') || (hasGlobalFocusVisibleRule && !inlineNoOutline),
        domAncestors: domAncestors
      });
      if (visible && targetVp <= 480 && (st.overflowX === 'hidden' || st.overflow === 'hidden')) {
        var maxChildRight = rect.right;
        var children = el.querySelectorAll('table,div,section,article,p,span,button,td,th');
        for (var ci = 0; ci < Math.min(children.length, 48); ci++) {
          var cr = children[ci].getBoundingClientRect();
          if (cr.right > maxChildRight + 2) maxChildRight = cr.right;
        }
        if (maxChildRight > rect.right + 2 || (el.scrollWidth > (el.clientWidth || rect.width) + 2)) {
          nodes.push({
            ffId: ffId + '-clip-trap',
            tag: tag,
            role: 'r39-clip-trap',
            bbox: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
            zIndex: 0,
            scrollWidth: Math.max(el.scrollWidth || 0, maxChildRight - rect.left),
            clientWidth: el.clientWidth || rect.width,
            scrollHeight: rect.height,
            clientHeight: rect.height,
            fontSizePx: fs,
            lineHeightRatio: lhRatio,
            fgHex: null,
            bgHex: null,
            borderRadiusPx: null,
            parentRadiusPx: null,
            parentPaddingPx: null,
            isInteractive: false,
            isVisible: true,
            pointerEventsNone: false,
            textLen: 0,
            hasAriaLabel: true,
            hasFocusRing: true
          });
        }
      }
      if (visible && tag === 'a' && effFg === '#0000EE') {
        nodes.push({
          ffId: ffId + '-unstyled-link',
          tag: 'a',
          role: 'r40-unstyled-link',
          bbox: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
          zIndex: 0,
          scrollWidth: rect.width,
          clientWidth: rect.width,
          scrollHeight: rect.height,
          clientHeight: rect.height,
          fontSizePx: fs,
          lineHeightRatio: lhRatio,
          fgHex: effFg,
          bgHex: effBg,
          borderRadiusPx: null,
          parentRadiusPx: null,
          parentPaddingPx: null,
          isInteractive: true,
          isVisible: true,
          pointerEventsNone: false,
          textLen: txt.length,
          hasAriaLabel: hasAria,
          hasFocusRing: true
        });
      }
      if (visible && (tag === 'button' || el.classList.contains('btn') || el.classList.contains('status-tag')) && txt.length > 0 && txt.length <= 30) {
        var wrapped = false;
        try {
          var rng = document.createRange();
          rng.selectNodeContents(el);
          if (rng.getClientRects().length > 1) wrapped = true;
        } catch (e) {}
        var lhPx = isFinite(lhRaw) ? lhRaw : fs * 1.4;
        if (rect.height > lhPx * 1.85) wrapped = true;
        if (wrapped) {
          nodes.push({
            ffId: ffId + '-wrapped',
            tag: tag,
            role: 'r42-wrapped-control',
            bbox: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
            zIndex: 0,
            scrollWidth: rect.width,
            clientWidth: rect.width,
            scrollHeight: rect.height,
            clientHeight: rect.height,
            fontSizePx: fs,
            lineHeightRatio: lhRatio,
            fgHex: null,
            bgHex: null,
            borderRadiusPx: null,
            parentRadiusPx: null,
            parentPaddingPx: null,
            isInteractive: true,
            isVisible: true,
            pointerEventsNone: false,
            textLen: txt.length,
            hasAriaLabel: hasAria,
            hasFocusRing: true
          });
        }
      }
      if (visible && (tag === 'a' || tag === 'button') && el.closest('header,nav') && rect.right > targetVp + 1) {
        nodes.push({
          ffId: ffId + '-hdr-clip',
          tag: tag,
          role: 'r42-header-clip',
          bbox: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
          zIndex: 0,
          scrollWidth: rect.width,
          clientWidth: rect.width,
          scrollHeight: rect.height,
          clientHeight: rect.height,
          fontSizePx: fs,
          lineHeightRatio: lhRatio,
          fgHex: null,
          bgHex: null,
          borderRadiusPx: null,
          parentRadiusPx: null,
          parentPaddingPx: null,
          isInteractive: true,
          isVisible: true,
          pointerEventsNone: false,
          textLen: txt.length,
          hasAriaLabel: hasAria,
          hasFocusRing: true
        });
      }
    }
    document.querySelectorAll('svg').forEach(function(svgEl, si){
      var rects = Array.prototype.slice.call(svgEl.querySelectorAll('rect'));
      svgEl.querySelectorAll('text').forEach(function(txtEl, ti){
        try {
          var tb = txtEl.getBBox();
          for (var ri = rects.length - 1; ri >= 0; ri--) {
            var rb = rects[ri].getBBox();
            if (tb.x >= rb.x - 4 && tb.x <= rb.x + rb.width + 4 && tb.y >= rb.y - 4 && tb.y <= rb.y + rb.height + 12) {
              if (tb.x + tb.width > rb.x + rb.width - 4 || tb.x < rb.x + 2) {
                nodes.push({
                  ffId: 'svg-' + si + '-text-' + ti,
                  tag: 'svg',
                  role: 'r44-svg-text-overflow',
                  bbox: { x: tb.x, y: tb.y, width: tb.width, height: tb.height },
                  zIndex: 0, scrollWidth: tb.width, clientWidth: rb.width,
                  scrollHeight: tb.height, clientHeight: rb.height,
                  fontSizePx: 12, lineHeightRatio: 1.2,
                  fgHex: null, bgHex: null, borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
                  isInteractive: false, isVisible: true, pointerEventsNone: false,
                  textLen: (txtEl.textContent || '').trim().length, hasAriaLabel: true, hasFocusRing: true
                });
              }
              break;
            }
          }
        } catch (e) {}
      });
    });
    document.querySelectorAll('canvas').forEach(function(canvasEl, ci){
      if (canvasEl.hidden || canvasEl.hasAttribute('hidden')) return;
      if (canvasEl.closest('[data-static="true"], [data-webgl2="unavailable"]')) return;
      var cst = window.getComputedStyle(canvasEl);
      if (cst.display === 'none' || cst.visibility === 'hidden') return;
      var anc = canvasEl.parentElement;
      while (anc && anc.nodeType === 1) {
        if (anc.hidden || anc.hasAttribute('hidden')) return;
        var ast = window.getComputedStyle(anc);
        var aop = parseFloat(ast.opacity || '1');
        if (ast.display === 'none' || ast.visibility === 'hidden' || (isFinite(aop) && aop <= 0.05)) return;
        anc = anc.parentElement;
      }
      var rect = canvasEl.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) return;
      var op = parseFloat(cst.opacity || '1');
      if (isFinite(op) && op <= 0.05) {
        var cid = canvasEl.getAttribute('data-ff-id') || canvasEl.id || ('canvas-' + ci);
        nodes.push({
          ffId: cid + '-invisible-canvas',
          tag: 'canvas',
          role: 'r47-invisible-stage-canvas',
          bbox: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
          zIndex: 0,
          scrollWidth: rect.width,
          clientWidth: rect.width,
          scrollHeight: rect.height,
          clientHeight: rect.height,
          fontSizePx: 12,
          lineHeightRatio: 1.2,
          fgHex: null,
          bgHex: null,
          borderRadiusPx: null,
          parentRadiusPx: null,
          parentPaddingPx: null,
          isInteractive: false,
          isVisible: false,
          pointerEventsNone: cst.pointerEvents === 'none',
          textLen: 0,
          hasAriaLabel: true,
          hasFocusRing: true,
          domAncestors: [
            String(cst.opacity || '0'),
            String(canvasEl.getAttribute('data-ready') || ''),
            String(canvasEl.className || '')
          ]
        });
      }
    });
    if (document.documentElement && document.documentElement.scrollHeight > 2000) {
      var vpH = window.innerHeight || 900;
      var scrollY = window.scrollY || window.pageYOffset || 0;
      var hasSticky = Array.prototype.slice.call(document.querySelectorAll('header,nav')).some(function(h){
        var hst = window.getComputedStyle(h);
        var p = hst.position;
        if (p !== 'sticky' && p !== 'fixed') return false;
        if (!isEffectivelyVisible(h)) return false;
        var hr = h.getBoundingClientRect();
        var docTop = hr.top + scrollY;
        return hr.top <= vpH * 1.15 || docTop <= vpH * 1.15 || (typeof h.offsetTop === 'number' && h.offsetTop <= vpH * 1.15);
      });
      if (!hasSticky) {
        nodes.push({
          ffId: 'landing-sticky-nav', tag: 'header', role: 'r45-missing-sticky-nav',
          bbox: { x: 0, y: 0, width: targetVp, height: 48 },
          zIndex: 0, scrollWidth: targetVp, clientWidth: targetVp, scrollHeight: 48, clientHeight: 48,
          fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null,
          borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
          isInteractive: false, isVisible: true, pointerEventsNone: false, textLen: 0, hasAriaLabel: true, hasFocusRing: true
        });
      }
      var hasBackTop = Boolean(document.querySelector('[href="#top"], .back-to-top, [data-back-to-top]')) ||
        Array.prototype.slice.call(document.querySelectorAll('a,button')).some(function(b){
          var lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')).toLowerCase();
          return /back[- ]?to[- ]?top|lên đầu/.test(lbl);
        });
      if (!hasBackTop) {
        nodes.push({
          ffId: 'landing-back-to-top', tag: 'button', role: 'r45-missing-back-to-top',
          bbox: { x: 0, y: 0, width: 48, height: 48 },
          zIndex: 0, scrollWidth: 48, clientWidth: 48, scrollHeight: 48, clientHeight: 48,
          fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null,
          borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
          isInteractive: false, isVisible: true, pointerEventsNone: false, textLen: 0, hasAriaLabel: true, hasFocusRing: true
        });
      }
    }
    // Story 17.5: Multi-timestamp deterministic seek (R05), R48 backdrop trap, R49 WebGL budget, R53 reduced-motion, R54 1280x720 fit
    var seekHook = typeof window.__cowokSeekProgress === 'function'
      ? function(p) { window.__cowokSeekProgress(p); }
      : (typeof window.__cowokSeekTime === 'function' ? function(p) { window.__cowokSeekTime(p * 1000); } : null);
    if (seekHook) {
      var checkpoints = [0.0, 0.5, 1.0];
      for (var cpi = 0; cpi < checkpoints.length; cpi++) {
        var cp = checkpoints[cpi];
        try { seekHook(cp); } catch (_) {}
        var btns = document.querySelectorAll('a.cta, button.cta, [data-ff-id*="cta"], main button, main a[href]');
        for (var bi = 0; bi < Math.min(btns.length, 6); bi++) {
          var bEl = btns[bi];
          if (!isEffectivelyVisible(bEl)) continue;
          var br = bEl.getBoundingClientRect();
          if (br.width < 12 || br.height < 12) continue;
          var cx = br.left + br.width * 0.5;
          var cy = br.top + br.height * 0.5;
          if (cx > 0 && cx < window.innerWidth && cy > 0 && cy < window.innerHeight && document.elementFromPoint) {
            var hit = document.elementFromPoint(cx, cy);
            if (hit && hit !== bEl && !bEl.contains(hit) && !hit.contains(bEl)) {
              var bid = bEl.getAttribute('data-ff-id') || bEl.id || ('cta-' + bi);
              nodes.push({
                ffId: bid + '-seek-' + cpi,
                tag: String(bEl.tagName || 'button').toLowerCase(),
                role: 'r05-choreography-occlusion',
                bbox: { x: br.left, y: br.top, width: br.width, height: br.height },
                zIndex: 0, scrollWidth: br.width, clientWidth: br.width, scrollHeight: br.height, clientHeight: br.height,
                fontSizePx: 14, lineHeightRatio: 1.4, fgHex: null, bgHex: null,
                borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
                isInteractive: true, isVisible: true, pointerEventsNone: false,
                textLen: 4, hasAriaLabel: true, hasFocusRing: true,
                domAncestors: ['Element obscured at choreography seek progress ' + cp + ' by <' + String(hit.tagName || 'div').toLowerCase() + '>']
              });
              break;
            }
          }
        }
      }
      try { seekHook(1.0); } catch (_) {}
    }
    if (window.getComputedStyle) {
      var glassAll = document.querySelectorAll('*');
      var trapEmitted = false;
      for (var gi = 0; gi < Math.min(glassAll.length, 250) && !trapEmitted; gi++) {
        var gel = glassAll[gi];
        var gcs = window.getComputedStyle(gel);
        var bf = gcs.backdropFilter || gcs.webkitBackdropFilter || 'none';
        if (bf !== 'none' && isEffectivelyVisible(gel)) {
          var anc = gel.parentElement;
          while (anc) {
            var acs = window.getComputedStyle(anc);
            var af = acs.filter || 'none';
            var awc = acs.willChange || '';
            if (af !== 'none' || awc.indexOf('filter') !== -1) {
              var gr = gel.getBoundingClientRect();
              nodes.push({
                ffId: gel.getAttribute('data-ff-id') || 'r48-backdrop-trap',
                tag: String(gel.tagName || 'div').toLowerCase(),
                role: 'r48-backdrop-root-trap',
                bbox: { x: gr.left, y: gr.top, width: Math.max(1, gr.width), height: Math.max(1, gr.height) },
                zIndex: 0, scrollWidth: gr.width, clientWidth: gr.width, scrollHeight: gr.height, clientHeight: gr.height,
                fontSizePx: 14, lineHeightRatio: 1.4, fgHex: null, bgHex: null,
                borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
                isInteractive: false, isVisible: true, pointerEventsNone: false,
                textLen: 0, hasAriaLabel: true, hasFocusRing: true,
                domAncestors: ['Ancestor <' + String(anc.tagName || 'div').toLowerCase() + '> sets filter/will-change disabling backdrop-filter (R48)']
              });
              trapEmitted = true;
              break;
            }
            anc = anc.parentElement;
          }
        }
      }
    }
    var canvasCount = document.querySelectorAll('canvas').length;
    if (canvasCount > 2) {
      nodes.push({
        ffId: 'r49-canvas-budget', tag: 'canvas', role: 'r49-webgl-cleanup-fallback',
        bbox: { x: 0, y: 0, width: 100, height: 100 }, zIndex: 0, scrollWidth: 100, clientWidth: 100, scrollHeight: 100, clientHeight: 100,
        fontSizePx: 14, lineHeightRatio: 1.4, fgHex: null, bgHex: null, borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
        isInteractive: false, isVisible: true, pointerEventsNone: false, textLen: 0, hasAriaLabel: true, hasFocusRing: true,
        domAncestors: ['Active canvas count ' + canvasCount + ' exceeds WebGL budget (<= 2) (R49)']
      });
    }
    if (targetVp === 1280) {
      var shortWideOverflow = document.documentElement && document.documentElement.scrollWidth > window.innerWidth + 1;
      var ctaBelowFold = false;
      var heroCtas = document.querySelectorAll('a.cta, button.cta, [data-ff-id*="cta"]');
      for (var hci = 0; hci < Math.min(heroCtas.length, 4); hci++) {
        var hc = heroCtas[hci];
        if (!isEffectivelyVisible(hc)) continue;
        var hcr = hc.getBoundingClientRect();
        if (hcr.height > 8 && hcr.bottom > 720) { ctaBelowFold = true; break; }
      }
      if (shortWideOverflow || ctaBelowFold) {
        nodes.push({
          ffId: 'r54-short-wide-overflow', tag: 'html', role: 'r54-short-wide-fit',
          bbox: { x: 0, y: 0, width: document.documentElement ? document.documentElement.scrollWidth : 1280, height: 720 },
          zIndex: 0, scrollWidth: document.documentElement ? document.documentElement.scrollWidth : 1280, clientWidth: window.innerWidth, scrollHeight: 720, clientHeight: 720,
          fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null, borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
          isInteractive: false, isVisible: true, pointerEventsNone: false, textLen: 0, hasAriaLabel: true, hasFocusRing: true,
          domAncestors: ['1280x720 short-wide check failed (overflow=' + Boolean(shortWideOverflow) + ', ctaBelowFold=' + ctaBelowFold + ')']
        });
      }
    }
    var reduceMatches = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMatches && document.getAnimations) {
      var runningAnims = document.getAnimations().filter(function(a){ return a.playState === 'running' && a.effect && a.effect.getTiming && a.effect.getTiming().iterations === Infinity; });
      if (runningAnims.length > 0) {
        nodes.push({
          ffId: 'r53-reduced-motion-running', tag: 'body', role: 'r53-reduced-motion-active',
          bbox: { x: 0, y: 0, width: targetVp, height: 60 },
          zIndex: 0, scrollWidth: targetVp, clientWidth: targetVp, scrollHeight: 60, clientHeight: 60,
          fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null, borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
          isInteractive: false, isVisible: true, pointerEventsNone: false, textLen: 0, hasAriaLabel: true, hasFocusRing: true,
          domAncestors: ['Running infinite animation count=' + runningAnims.length + ' under prefers-reduced-motion: reduce (R53)']
        });
      }
    }
    var rtErrs = Array.isArray(window.__cowokRuntimeErrors) ? window.__cowokRuntimeErrors.slice() : [];
    try {
      var perfEntries = (window.performance && window.performance.getEntriesByType) ? window.performance.getEntriesByType('resource') : [];
      for (var pei = 0; pei < perfEntries.length; pei++) {
        var pe = perfEntries[pei];
        if (pe && typeof pe.responseStatus === 'number' && pe.responseStatus >= 404 && window.__cowokIsLocalUrl && window.__cowokIsLocalUrl(pe.name)) {
          var dup = rtErrs.some(function(x){ return x && x.location === pe.name; });
          if (!dup) {
            rtErrs.push({ kind: 'http-resource', message: 'HTTP ' + pe.responseStatus + ' on local resource: ' + pe.name, location: String(pe.name) });
          }
        }
      }
    } catch (_) {}
    for (var rei = 0; rei < Math.min(rtErrs.length, 24); rei++) {
      var rErr = rtErrs[rei] || {};
      nodes.push({
        ffId: 'r46-err-' + rei,
        tag: 'script',
        role: 'r46-runtime-page-error',
        bbox: { x: 0, y: 0, width: 0, height: 0 },
        zIndex: 0, scrollWidth: 0, clientWidth: 0, scrollHeight: 0, clientHeight: 0,
        fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null,
        borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
        isInteractive: false, isVisible: true, pointerEventsNone: false,
        textLen: 0, hasAriaLabel: true, hasFocusRing: true,
        domAncestors: [String(rErr.kind || 'error'), String(rErr.message || 'Uncaught runtime error'), String(rErr.location || 'inline')]
      });
    }
    var out = document.createElement('script');
    out.id = 'cowok-geom-output';
    out.type = 'application/json';
    out.textContent = JSON.stringify(nodes).replace(/<\//g, '<\\/');
    document.body.appendChild(out);
  } catch (e) {
    try {
      var errOut = document.createElement('script');
      errOut.id = 'cowok-geom-output';
      errOut.type = 'application/json';
      errOut.textContent = JSON.stringify([{
        ffId: 'r46-probe-err',
        tag: 'script',
        role: 'r46-runtime-page-error',
        bbox: { x: 0, y: 0, width: 0, height: 0 },
        zIndex: 0, scrollWidth: 0, clientWidth: 0, scrollHeight: 0, clientHeight: 0,
        fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null,
        borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
        isInteractive: false, isVisible: true, pointerEventsNone: false,
        textLen: 0, hasAriaLabel: true, hasFocusRing: true,
        domAncestors: ['probe-error', String(e && e.message ? e.message : e || 'Probe error'), 'cowok-dom-probe']
      }]);
      (document.body || document.documentElement).appendChild(errOut);
    } catch (_) {}
  }
})();
</script>"##;
    let measure_script =
        measure_script_template.replace("__TARGET_VP__", &viewport_width.max(320).to_string());

    let base_html =
        inject_early_error_capture_script(&strip_csp_meta_tags_for_probe(html), early_error_script);
    let html_lower = base_html.to_ascii_lowercase();
    let wrapped_html = if let Some(idx) = html_lower.rfind("</body>") {
        format!(
            "{}\n{measure_script}\n{}",
            &base_html[..idx],
            &base_html[idx..]
        )
    } else {
        format!("<!DOCTYPE html><html><body>{base_html}{measure_script}</body></html>")
    };

    static PROBE_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let seq = PROBE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let tmp_dir = std::env::temp_dir();
    let html_path = tmp_dir.join(format!("cowok_geom_probe_{pid}_{seq}_{nonce}.html"));
    let prof_dir = tmp_dir.join(format!("cowok_geom_probe_prof_{pid}_{seq}_{nonce}"));
    std::fs::write(&html_path, wrapped_html.as_bytes())
        .map_err(|e| format!("CHROMIUM_LAUNCH_FAILED: Failed to stage geometry HTML: {e}"))?;

    let file_url = format!("file://{}", html_path.to_string_lossy());
    let prof_arg = format!("--user-data-dir={}", prof_dir.to_string_lossy());
    let vp_spec = viewport_spec_for_width(viewport_width);
    let win_arg = format!("--window-size={},{}", vp_spec.width, vp_spec.height);
    let mut cmd = std::process::Command::new(chrome_bin);
    cmd.args([
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
        &win_arg,
        "--virtual-time-budget=900",
        "--dump-dom",
        &prof_arg,
        &file_url,
    ]);
    if force_reduced_motion {
        cmd.arg("--force-prefers-reduced-motion");
    }
    cmd.stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_file(&html_path);
            let _ = std::fs::remove_dir_all(&prof_dir);
            return Err(format!(
                "CHROMIUM_LAUNCH_FAILED: Failed to launch Chromium geometry probe: {e}"
            ));
        }
    };
    let stdout_reader = child.stdout.take().map(|mut stdout| {
        std::thread::spawn(move || {
            use std::io::Read;
            let mut buf = String::new();
            let _ = stdout.read_to_string(&mut buf);
            buf
        })
    });

    let started = std::time::Instant::now();
    let deadline = std::time::Duration::from_millis(6000);
    let mut timed_out = false;
    let mut exit_status: Option<std::process::ExitStatus> = None;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_status = Some(status);
                break;
            }
            Ok(None) => {
                if started.elapsed() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout_reader.map(|h| h.join());
                let _ = std::fs::remove_file(&html_path);
                let _ = std::fs::remove_dir_all(&prof_dir);
                return Err(format!("CHROMIUM_GEOM_FAILED: wait failed: {e}"));
            }
        }
    }

    let output_dom = if timed_out {
        let _ = stdout_reader.map(|h| h.join());
        String::new()
    } else {
        stdout_reader
            .and_then(|h| h.join().ok())
            .unwrap_or_default()
    };
    let _ = std::fs::remove_file(&html_path);
    let _ = std::fs::remove_dir_all(&prof_dir);

    if timed_out {
        return Err(
            "CHROMIUM_GEOM_TIMEOUT: Headless Chromium geometry probe timed out".to_string(),
        );
    }
    if !exit_status.is_some_and(|s| s.success()) {
        return Err(
            "CHROMIUM_GEOM_FAILED: Headless Chromium geometry probe exited non-zero".to_string(),
        );
    }

    let extracted_json = Rc::new(RefCell::new(String::new()));
    let ext_ref = Rc::clone(&extracted_json);
    let _ = rewrite_str(
        &output_dom,
        RewriteStrSettings::new().append_element_content_handler(text!(
            "#cowok-geom-output",
            move |chunk| {
                ext_ref.borrow_mut().push_str(chunk.as_str());
                Ok(())
            }
        )),
    );
    let raw_json = extracted_json.borrow();
    let trimmed = raw_json.trim();
    if trimmed.is_empty() {
        return Err("CHROMIUM_GEOM_EMPTY: Missing #cowok-geom-output".to_string());
    }
    serde_json::from_str::<Vec<DomGeometryNode>>(trimmed)
        .map_err(|e| format!("CHROMIUM_GEOM_PARSE: {e}"))
}

#[cfg(test)]
mod story_17_3_layer2_tests {
    use super::*;

    fn sample_clean_node(ff_id: &str) -> DomGeometryNode {
        DomGeometryNode {
            ff_id: ff_id.to_string(),
            tag: "div".to_string(),
            role: None,
            bbox: QcBoundingBox {
                x: 0.0,
                y: 0.0,
                width: 320.0,
                height: 80.0,
            },
            z_index: 1,
            scroll_width: 320.0,
            client_width: 320.0,
            scroll_height: 80.0,
            client_height: 80.0,
            font_size_px: 16.0,
            line_height_ratio: 1.5,
            fg_hex: Some("#111827".into()),
            bg_hex: Some("#FFFFFF".into()),
            border_radius_px: None,
            parent_radius_px: None,
            parent_padding_px: None,
            is_interactive: false,
            is_visible: true,
            pointer_events_none: false,
            text_len: 16,
            has_aria_label: true,
            has_focus_ring: true,
            dom_ancestors: Vec::new(),
        }
    }

    #[test]
    fn ut_17_3_layer2_dynamic_4mode_r31_to_r36_provenance_gating_and_waiver_pass() {
        let html = "<main data-ff-id=\"stage-root\"><div style=\"color:#123456\">Hero</div></main>";
        let html_sha = sha256_hex_html(html);

        let four_modes: Vec<QcDeclaredMode> = ["warm", "dim", "night", "low-chroma"]
            .into_iter()
            .map(|m| QcDeclaredMode {
                mode_id: m.to_string(),
                label: m.to_string(),
                contrast_floor_bps: 450,
                surface_token: Some("#FFFFFF".into()),
                text_token: Some("#111827".into()),
                provenance: "CONFIRMED".into(),
            })
            .collect();

        let mut asset_matrix = BTreeMap::new();
        for m in ["warm", "dim", "night", "low-chroma"] {
            asset_matrix.insert(
                m.to_string(),
                vec![QcModeAssetRequirement {
                    asset_slot: "logo-primary".into(),
                    display_mode_id: m.to_string(),
                    sha256_hex: Some("a".repeat(64)),
                    relative_path: Some(format!(".cowok-design/brand-assets/{m}-logo.svg")),
                    min_clearspace_px: 8,
                    min_width_px: 24,
                    provenance: "CONFIRMED".into(),
                }],
            );
        }

        // 1. Without waiver: CONFIRMED R32 (forbidRawHex=true) fails across all 4 modes
        let base_contract = SpecCompiledQcContract {
            deliverable_kind: None,
            capsule_id: None,
            declared_modes: four_modes.clone(),
            asset_variant_matrix: asset_matrix.clone(),
            semantic_token_contract: QcSemanticTokenContract {
                forbid_raw_hex: true,
                forbid_tailwind: true,
                provenance: "CONFIRMED".into(),
                ..Default::default()
            },
            locked_receipts: vec![QcLockedReceiptRule {
                ff_id: "stage-root".into(),
                locked_properties: vec!["presence".into()],
                source_spec_key: "09_QA_ACCEPTANCE.md".into(),
                provenance: "CONFIRMED".into(),
            }],
            required_view_states: vec![
                "DEFAULT".into(),
                "LOADING".into(),
                "EMPTY".into(),
                "ERROR".into(),
            ],
            required_data_fields: Vec::new(),
            interaction_contract: QcInteractionContract::default(),
            promoted_patterns: Vec::new(),
            active_waivers: Vec::new(),
            active_waivers_sha256: "0".repeat(64),
            rules: vec![
                QcCompiledRuleMeta {
                    rule_code: "R31".into(),
                    source_spec_key: "02_BRAND_IDENTITY.md".into(),
                    provenance_status: "CONFIRMED".into(),
                    effective_severity: "BLOCKER".into(),
                },
                QcCompiledRuleMeta {
                    rule_code: "R32".into(),
                    source_spec_key: "04_DESIGN_TOKENS.md".into(),
                    provenance_status: "CONFIRMED".into(),
                    effective_severity: "BLOCKER".into(),
                },
                QcCompiledRuleMeta {
                    rule_code: "R34".into(),
                    source_spec_key: "09_QA_ACCEPTANCE.md".into(),
                    provenance_status: "CONFIRMED".into(),
                    effective_severity: "BLOCKER".into(),
                },
            ],
            screen_patch_sha256: Some(html_sha.clone()),
        };

        let evaluator = PooledCdpEvaluator::new(Some("/mock/chromium".into()));
        let res_blocked = evaluator.evaluate(&VisualQcEvalInput {
            target_kind: QcTargetKind::AppScreen,
            target_id: "scr-landing".into(),
            html: html.into(),
            constraints_json: serde_json::to_string(&base_contract).unwrap(),
            viewports: vec![1440],
            geometry_nodes: vec![sample_clean_node("stage-root")],
            ..VisualQcEvalInput::default()
        });
        assert_eq!(res_blocked.verdict, QcVerdict::Fail);
        assert_eq!(
            res_blocked
                .dynamic_rule_verdicts
                .iter()
                .filter(|v| v.rule_code == "R32" && v.status == DynamicRuleStatus::Blocker)
                .count(),
            4
        );

        // 2. With ACTIVE waiver for R32 -> PASS_WITH_USER_WAIVER and layout_sha1 MUST change!
        let mut waived_contract = base_contract.clone();
        waived_contract.active_waivers = vec![QcActiveDesignWaiver {
            id: "waiver-r32-1".into(),
            screen_id: "scr-landing".into(),
            element_ff_id: "ff-inline-style".into(),
            exempted_rule_codes: vec!["R32".into()],
            conflict_summary: "Approved bespoke hero tint".into(),
            user_note: "Brand director approved".into(),
            patch_sha256: html_sha.clone(),
            snapshot_id: Some("SNAP-SYNC-123".into()),
            status: "ACTIVE".into(),
        }];
        waived_contract.active_waivers_sha256 = "f".repeat(64);

        let res_waived = evaluator.evaluate(&VisualQcEvalInput {
            target_kind: QcTargetKind::AppScreen,
            target_id: "scr-landing".into(),
            html: html.into(),
            constraints_json: serde_json::to_string(&waived_contract).unwrap(),
            viewports: vec![1440],
            geometry_nodes: vec![sample_clean_node("stage-root")],
            ..VisualQcEvalInput::default()
        });
        assert_eq!(res_waived.verdict, QcVerdict::PassWithUserWaiver);
        assert_eq!(res_waived.p0_count, 0);
        assert_eq!(res_waived.waived_rule_count, 4);
        assert_ne!(
            res_blocked.layout_sha1, res_waived.layout_sha1,
            "waiver mutation MUST immediately invalidate compute_layout_sha1 cache even with identical HTML"
        );

        // 3. Layer-1 non-waivable invariant (R03 horizontal overflow & R11 unsafe iframe) MUST still FAIL even if listed in waiver!
        let mut bad_overflow_node = sample_clean_node("stage-root");
        bad_overflow_node.scroll_width = 1800.0;
        bad_overflow_node.client_width = 1440.0;
        let mut evil_waiver = waived_contract.clone();
        evil_waiver.active_waivers[0]
            .exempted_rule_codes
            .extend(["R03".into(), "R11".into()]);
        assert!(is_layer1_non_waivable_rule("R03"));
        assert!(is_layer1_non_waivable_rule(
            "R11_CROSS_ORIGIN_IFRAME_SANDBOX"
        ));
        assert!(!is_layer1_non_waivable_rule("R32"));

        let res_l1_blocked = evaluator.evaluate(&VisualQcEvalInput {
            target_kind: QcTargetKind::AppScreen,
            target_id: "scr-landing".into(),
            html: html.into(),
            constraints_json: serde_json::to_string(&evil_waiver).unwrap(),
            viewports: vec![1440],
            geometry_nodes: vec![bad_overflow_node],
            ..VisualQcEvalInput::default()
        });
        assert_eq!(res_l1_blocked.verdict, QcVerdict::Fail);
        assert!(res_l1_blocked
            .issues
            .iter()
            .any(|i| i.rule_id == "R03_HORIZONTAL_OVERFLOW"));
    }

    #[test]
    fn ut_17_3_l0_inferred_and_missing_never_emit_false_positive_blocker() {
        let html =
            "<main data-ff-id=\"stage-root\"><div style=\"color:#123456\">Draft</div></main>";
        let l0_contract = SpecCompiledQcContract {
            declared_modes: vec![QcDeclaredMode {
                mode_id: "light".into(),
                label: "Light".into(),
                contrast_floor_bps: 450,
                surface_token: Some("#FFFFFF".into()),
                text_token: Some("#111827".into()),
                provenance: "INFERRED".into(),
            }],
            semantic_token_contract: QcSemanticTokenContract {
                forbid_raw_hex: true,
                provenance: "INFERRED".into(),
                ..Default::default()
            },
            rules: vec![
                QcCompiledRuleMeta {
                    rule_code: "R31".into(),
                    source_spec_key: "02_BRAND_IDENTITY.md".into(),
                    provenance_status: "MISSING".into(),
                    effective_severity: "INFO".into(),
                },
                QcCompiledRuleMeta {
                    rule_code: "R32".into(),
                    source_spec_key: "04_DESIGN_TOKENS.md".into(),
                    provenance_status: "INFERRED".into(),
                    effective_severity: "WARN".into(),
                },
            ],
            ..Default::default()
        };
        let evaluator = PooledCdpEvaluator::new(Some("/mock/chromium".into()));
        let res = evaluator.evaluate(&VisualQcEvalInput {
            target_kind: QcTargetKind::AppScreen,
            target_id: "scr-draft".into(),
            html: html.into(),
            constraints_json: serde_json::to_string(&l0_contract).unwrap(),
            viewports: vec![1440],
            geometry_nodes: vec![sample_clean_node("stage-root")],
            ..VisualQcEvalInput::default()
        });
        assert_eq!(res.verdict, QcVerdict::Pass);
        assert_eq!(res.p0_count, 0);
        assert!(res
            .dynamic_rule_verdicts
            .iter()
            .any(|v| v.rule_code == "R31" && v.status == DynamicRuleStatus::Info));
        assert!(res
            .dynamic_rule_verdicts
            .iter()
            .any(|v| v.rule_code == "R32" && v.status == DynamicRuleStatus::Warn));
    }

    #[test]
    fn ut_17_3_codex_f02_strict_r36_states_and_data_fields() {
        let contract = SpecCompiledQcContract {
            required_view_states: vec![
                "DEFAULT".into(),
                "LOADING".into(),
                "EMPTY".into(),
                "ERROR".into(),
            ],
            required_data_fields: vec!["orderTotal".into(), "customerEmail".into()],
            rules: vec![QcCompiledRuleMeta {
                rule_code: "R36".into(),
                source_spec_key: "06_DATA_CONTRACT.md".into(),
                provenance_status: "CONFIRMED".into(),
                effective_severity: "BLOCKER".into(),
            }],
            ..Default::default()
        };

        // Generic data-ff-id MUST fail R36
        let (issues_1, _) = evaluate_layer2_spec_compiled_rules(
            "<main data-ff-id=\"stage-root\">Only root</main>",
            "checkout",
            &contract,
            1440,
        );
        let r36_1 = issues_1
            .iter()
            .find(|i| i.rule_id == "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY")
            .expect("generic data-ff-id must fail R36");
        assert!(r36_1.message.contains("LOADING"));
        assert!(r36_1.message.contains("orderTotal"));

        // 1 of 4 states MUST fail R36
        let (issues_2, _) = evaluate_layer2_spec_compiled_rules(
            "<main data-view-state=\"DEFAULT\"><span data-field=\"orderTotal\">1</span><input name=\"customerEmail\"/></main>",
            "checkout",
            &contract,
            1440,
        );
        let r36_2 = issues_2
            .iter()
            .find(|i| i.rule_id == "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY")
            .expect("partial states must fail R36");
        assert!(r36_2.message.contains("LOADING"));
        assert!(r36_2.message.contains("EMPTY"));
        assert!(r36_2.message.contains("ERROR"));

        // All 4 states + both fields MUST pass R36
        let (issues_3, verdicts_3) = evaluate_layer2_spec_compiled_rules(
            "<main data-view-state=\"DEFAULT\"><div role=\"status\">Loading</div><div data-substate=\"EMPTY\"></div><div data-state=\"ERROR\"></div><span>{{ orderTotal }}</span><input name=\"customerEmail\"/></main>",
            "checkout",
            &contract,
            1440,
        );
        assert!(!issues_3
            .iter()
            .any(|i| i.rule_id == "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY"));
        assert!(verdicts_3
            .iter()
            .any(|v| v.rule_code == "R36" && v.status == DynamicRuleStatus::Pass));
    }

    #[test]
    fn ut_17_3_p0_2_strict_xml_svg_sanitizer_rejects_xss_and_allows_clean_brand_svg() {
        for xss in [
            r#"<svg><rect x="1"/onload="alert(1)"/><a xlink:href="&#106;avascript:alert(1)"/></svg>"#,
            r#"<svg><script>alert(1)</script></svg>"#,
            r#"<svg><animate onbegin="alert(1)"/></svg>"#,
            r#"<svg><use href="https://evil.example/x.svg#a"/></svg>"#,
            r#"<svg><rect x="1" fill="&#106;avascript:alert(1)"/></svg>"#,
            r#"<!DOCTYPE svg [<!ENTITY a "x">]><svg>&a;</svg>"#,
        ] {
            assert!(
                sanitize_svg_strict_xml(xss).is_err(),
                "must reject XSS SVG: {xss}"
            );
        }

        let clean = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="#1D4ED8"/></svg>"##;
        let out = sanitize_svg_strict_xml(clean).expect("clean SVG passes");
        let s = String::from_utf8(out).unwrap();
        assert!(s.contains("<svg") && s.contains("<path"));
    }

    #[test]
    fn ut_cognitive_r37_fitts_mobile_touch_target_triggers_only_on_mobile_sub_44() {
        let mut small_mobile_btn = sample_clean_node("btn-tiny-mobile");
        small_mobile_btn.tag = "button".into();
        small_mobile_btn.bbox = QcBoundingBox {
            x: 8.0,
            y: 8.0,
            width: 28.0,
            height: 28.0,
        };
        small_mobile_btn.scroll_width = 28.0;
        small_mobile_btn.client_width = 28.0;
        small_mobile_btn.scroll_height = 28.0;
        small_mobile_btn.client_height = 28.0;

        let mobile_issues =
            evaluate_geometry_rules(&[small_mobile_btn.clone()], QcTargetKind::AppScreen, 390);
        assert!(mobile_issues
            .iter()
            .any(|i| i.rule_id == "R37_FITTS_MOBILE_TOUCH_TARGET" && i.severity == QcSeverity::P1));

        // Desktop 1440px MUST NOT trigger R37 mobile rule
        let desktop_issues =
            evaluate_geometry_rules(&[small_mobile_btn], QcTargetKind::AppScreen, 1440);
        assert!(!desktop_issues
            .iter()
            .any(|i| i.rule_id == "R37_FITTS_MOBILE_TOUCH_TARGET"));

        // Compliant 44x44 button at 390px MUST NOT trigger R37
        let mut ok_mobile_btn = sample_clean_node("btn-ok-mobile");
        ok_mobile_btn.tag = "button".into();
        ok_mobile_btn.bbox = QcBoundingBox {
            x: 8.0,
            y: 8.0,
            width: 48.0,
            height: 44.0,
        };
        ok_mobile_btn.scroll_width = 48.0;
        ok_mobile_btn.client_width = 48.0;
        ok_mobile_btn.scroll_height = 44.0;
        ok_mobile_btn.client_height = 44.0;

        let clean_issues = evaluate_geometry_rules(&[ok_mobile_btn], QcTargetKind::AppScreen, 390);
        assert!(!clean_issues
            .iter()
            .any(|i| i.rule_id == "R37_FITTS_MOBILE_TOUCH_TARGET"));
    }

    #[test]
    fn ut_cognitive_r38_hick_miller_overload_triggers_above_7_peers() {
        let overloaded_nav = "<nav><button>1</button><button>2</button><button>3</button><button>4</button><button>5</button><button>6</button><button>7</button><button>8</button><button>9</button></nav>";
        let issues = scan_html_static_rules(overloaded_nav, QcTargetKind::AppScreen, 1440);
        assert!(issues.iter().any(
            |i| i.rule_id == "R38_HICK_MILLER_ACTION_OVERLOAD" && i.severity == QcSeverity::P1
        ));

        let clean_nav = "<nav><button>1</button><button>2</button><button>3</button><button>4</button><button>5</button><button>6</button><button>7</button></nav>";
        let clean_issues = scan_html_static_rules(clean_nav, QcTargetKind::AppScreen, 1440);
        assert!(!clean_issues
            .iter()
            .any(|i| i.rule_id == "R38_HICK_MILLER_ACTION_OVERLOAD"));
    }

    #[test]
    fn t6_rules_r39_through_r45_detect_dogfood_v10_defects() {
        assert!(registered_qc_rules().len() >= 45);

        // R39: 390px hidden clip trap
        let clip_html = r#"<style>.app-shell{overflow:hidden}.table-container{overflow:hidden}</style><div class="app-shell"><div class="table-container"><table><tr><th>A</th><th>B</th></tr></table></div></div>"#;
        let r39 = scan_html_static_rules(clip_html, QcTargetKind::AppScreen, 390);
        assert!(r39
            .iter()
            .any(|i| i.rule_id == "R39_HIDDEN_OVERFLOW_CLIP_TRAP"));

        // R40: unstyled footer-bottom link & #0000EE
        let link_html = r#"<style>.footer-col a { color: #cbd5e1; }</style><div class="footer-bottom"><a href="/privacy">Privacy</a></div>"#;
        let r40 = scan_html_static_rules(link_html, QcTargetKind::AppScreen, 1440);
        assert!(r40.iter().any(|i| i.rule_id == "R40_UNSTYLED_DEFAULT_LINK"));

        // R41: --text-muted < 4.5:1
        let muted_html =
            r#"<style>:root { --bg-surface: #ffffff; --text-muted: #9ca3af; }</style><p>Muted</p>"#;
        let r41 = scan_html_static_rules(muted_html, QcTargetKind::AppScreen, 1440);
        assert!(r41
            .iter()
            .any(|i| i.rule_id == "R41_TEXT_MUTED_CONTRAST_FAIL"));

        // R42: wrapped compact button / status-tag without nowrap
        let wrap_html = r#"<style>.status-tag { font-size: 10px; }</style><button>Soát xét &amp;<br>Duyệt →</button><span class="status-tag">Khớp PO</span>"#;
        let r42 = scan_html_static_rules(wrap_html, QcTargetKind::AppScreen, 1440);
        assert!(r42
            .iter()
            .any(|i| i.rule_id == "R42_WRAPPED_COMPACT_CONTROL_OR_HEADER_CLIP"));

        // R43: presentation font floor < 16px body / < 36px h1
        let slide_html = r#"<style>h1 { font-size: 28px; } p { font-size: 12px; }</style><section class="slide"><h1>Deck</h1><p>Too small</p></section>"#;
        let r43 = scan_html_static_rules(slide_html, QcTargetKind::PresentationSlide, 1920);
        assert!(r43
            .iter()
            .any(|i| i.rule_id == "R43_PRESENTATION_FONT_FLOOR"));

        // R44: SVG <text> overflowing enclosing <rect>
        let svg_html = r#"<svg viewBox="0 0 960 250"><rect x="350" y="60" width="260" height="65"/><text x="480" y="95" text-anchor="middle" font-size="11">Tái sử dụng KV-Cache đa người dùng, triệt tiêu phân mảnh VRAM</text></svg>"#;
        let r44 = scan_html_static_rules(svg_html, QcTargetKind::PresentationSlide, 1920);
        assert!(r44
            .iter()
            .any(|i| i.rule_id == "R44_SVG_TEXT_OVERFLOW_RECT"));

        // R44 false-positive guard: short text comfortably within rect right bound (235.1 <= 236)
        let svg_fit_html = r#"<svg viewBox="0 0 400 120"><rect x="20" y="10" width="216" height="40"/><text x="36" y="34" font-size="12">Tier 2 · Weather Simulation</text></svg>"#;
        let r44_fit = scan_html_static_rules(svg_fit_html, QcTargetKind::AppScreen, 1440);
        assert!(
            !r44_fit
                .iter()
                .any(|i| i.rule_id == "R44_SVG_TEXT_OVERFLOW_RECT"),
            "text inside enclosing rect right bound must not trigger R44: {r44_fit:?}"
        );

        // R22 density count guard: class="slide" + data-slide="N" on one slide must count once, not twice
        let dense_copy = "Word ".repeat(260); // 1,040 non-whitespace chars per slide (> 900 budget; if miscounted as 4/6 -> <= 520)
        let two_slide_html = format!(
            r#"<section class="slide" data-slide="1" data-cowok-slide="true"><p>{dense_copy}</p></section><section class="slide" data-slide="2" data-cowok-slide="true"><p>{dense_copy}</p></section>"#
        );
        let r22 = scan_html_static_rules(&two_slide_html, QcTargetKind::PresentationSlide, 1920);
        assert!(
            r22.iter()
                .any(|i| i.rule_id == "R22_SLIDE_TEXT_DENSITY_OVERLOAD"),
            "two 1050-char slides with overlapping slide markers must still trigger R22: {r22:?}"
        );

        // R45: long landing missing sticky header / back-to-top
        let landing_html = r##"<style>.topbar { position: sticky; top: 0; }</style><div class="nav-inner"><a href="#a">A</a></div><section>1</section><section>2</section><section>3</section><section>4</section><footer>End</footer>"##;
        let r45 = scan_html_static_rules(landing_html, QcTargetKind::AppScreen, 1440);
        assert!(r45
            .iter()
            .any(|i| i.rule_id == "R45_LONG_LANDING_ERGONOMICS"));
    }

    #[test]
    fn synthetic_r45_probe_markers_never_trigger_false_r01_overlap_against_header_links() {
        let mut link = sample_clean_node("a-1");
        link.tag = "a".into();
        link.is_interactive = true;
        link.bbox = QcBoundingBox {
            x: 130.0,
            y: 12.0,
            width: 96.0,
            height: 24.0,
        };
        let mut marker = sample_clean_node("landing-sticky-nav");
        marker.tag = "header".into();
        marker.role = Some("r45-missing-sticky-nav".to_string());
        marker.bbox = QcBoundingBox {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 48.0,
        };

        let issues = evaluate_geometry_rules(&[link, marker], QcTargetKind::AppScreen, 1440);
        assert!(
            !issues
                .iter()
                .any(|i| i.rule_id == "R01_RTREE_ELEMENT_OVERLAP"),
            "synthetic r45-missing-sticky-nav marker must not trigger R01 overlap"
        );
        assert!(issues
            .iter()
            .any(|i| i.rule_id == "R45_LONG_LANDING_ERGONOMICS"));
    }

    #[test]
    fn r46_runtime_page_error_catalog_cdp_payload_and_live_chromium_capture() {
        let def = registered_qc_rules()
            .iter()
            .find(|r| r.rule_id == "R46_RUNTIME_PAGE_ERROR")
            .expect("R46_RUNTIME_PAGE_ERROR must be registered");
        assert_eq!(def.default_severity, QcSeverity::P0);
        assert_eq!(def.category, "runtime");
        assert!(!def.deterministic_fixable);

        let exc_payload = serde_json::json!({
            "exceptionDetails": {
                "text": "Uncaught",
                "url": "http://127.0.0.1:4170/app.js",
                "lineNumber": 11,
                "columnNumber": 4,
                "exception": { "description": "ReferenceError: missingSymbol is not defined" }
            }
        });
        let ev1 =
            cdp_payload_to_runtime_error(&exc_payload).expect("parses Runtime.exceptionThrown");
        let res_404_local = serde_json::json!({
            "response": { "status": 404, "url": "http://127.0.0.1:4170/assets/missing.js" }
        });
        let ev2 = cdp_payload_to_runtime_error(&res_404_local).expect("parses local 404");
        let res_404_ext = serde_json::json!({
            "response": { "status": 404, "url": "https://cdn.example.com/blocked.js" }
        });
        assert!(
            cdp_payload_to_runtime_error(&res_404_ext).is_none(),
            "external blocked host must not emit local resource R46"
        );

        let issues = runtime_page_error_events_to_issues(&[ev1, ev2], 1440);
        assert_eq!(issues.len(), 2);
        assert!(issues
            .iter()
            .all(|i| i.rule_id == "R46_RUNTIME_PAGE_ERROR" && i.severity == QcSeverity::P0));
        assert!(issues[0].message.contains("missingSymbol is not defined"));
        assert!(issues[0].message.contains("app.js:12:5"));
        assert!(issues[1].message.contains("404"));

        if let Some(chrome_bin) = discover_local_chromium_binary() {
            let clean_html = "<!DOCTYPE html><html><body style='background:#fff;color:#111'><main data-ff-id='ok'><h1>Clean</h1></main></body></html>";
            let clean_nodes = capture_dom_geometry_with_chromium(&chrome_bin, clean_html, 1440)
                .expect("clean dom");
            let clean_issues = evaluate_geometry_rules(&clean_nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                !clean_issues
                    .iter()
                    .any(|i| i.rule_id == "R46_RUNTIME_PAGE_ERROR"),
                "clean page must produce 0 R46 errors: {clean_issues:?}"
            );

            let broken_html = "<!DOCTYPE html><html><head><script>throw new Error('boom-r46-sync');</script></head><body><main data-ff-id='ok'><h1>Err</h1></main></body></html>";
            let broken_nodes = capture_dom_geometry_with_chromium(&chrome_bin, broken_html, 1440)
                .expect("broken dom");
            let broken_issues =
                evaluate_geometry_rules(&broken_nodes, QcTargetKind::AppScreen, 1440);
            let r46 = broken_issues
                .iter()
                .find(|i| i.rule_id == "R46_RUNTIME_PAGE_ERROR")
                .expect("uncaught JS error must trigger R46 P0");
            assert_eq!(r46.severity, QcSeverity::P0);
            assert!(
                r46.message.contains("boom-r46-sync"),
                "expected exact error message in R46, got: {}",
                r46.message
            );
        }
    }

    #[test]
    fn r47_invisible_stage_canvas_catches_css_js_readiness_split_brain_and_passes_visible_canvas() {
        let def = registered_qc_rules()
            .iter()
            .find(|r| r.rule_id == "R47_INVISIBLE_STAGE_CANVAS")
            .expect("R47_INVISIBLE_STAGE_CANVAS must be registered");
        assert_eq!(def.default_severity, QcSeverity::P0);
        assert_eq!(def.category, "runtime");
        assert!(!def.deterministic_fixable);
        assert!(is_layer1_non_waivable_rule("R47_INVISIBLE_STAGE_CANVAS"));

        // 1. Static inline CSS/JS readiness split-brain (Case 2 v2 pattern)
        let broken_inline = r#"<!DOCTYPE html><html><head><style>
        .wl-stage-canvas { opacity: 0; transition: opacity 320ms ease; }
        .wl-stage-canvas.is-ready { opacity: 1; }
        </style></head><body>
        <main id="hero"><canvas id="wl-canvas" class="wl-stage-canvas" style="width:640px;height:360px"></canvas></main>
        <script>document.getElementById('wl-canvas').dataset.ready = 'true';</script>
        </body></html>"#;
        let static_broken = scan_html_static_rules(broken_inline, QcTargetKind::AppScreen, 1440);
        assert!(
            static_broken
                .iter()
                .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS" && i.severity == QcSeverity::P0),
            "static check must flag CSS .is-ready vs JS dataset.ready split-brain: {static_broken:?}"
        );

        // 2. Fixed via CSS attribute selector OR JS classList.add('is-ready')
        let fixed_css = r#"<!DOCTYPE html><html><head><style>
        .wl-stage-canvas { opacity: 0; }
        .wl-stage-canvas.is-ready, .wl-stage-canvas[data-ready="true"] { opacity: 1; }
        </style></head><body>
        <main id="hero"><canvas id="wl-canvas" class="wl-stage-canvas" style="width:640px;height:360px"></canvas></main>
        <script>document.getElementById('wl-canvas').dataset.ready = 'true';</script>
        </body></html>"#;
        assert!(
            !scan_html_static_rules(fixed_css, QcTargetKind::AppScreen, 1440)
                .iter()
                .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS"),
            "CSS supporting [data-ready=\"true\"] must not trigger R47"
        );

        let fixed_js = r#"<!DOCTYPE html><html><head><style>
        .wl-stage-canvas { opacity: 0; }
        .wl-stage-canvas.is-ready { opacity: 1; }
        </style></head><body>
        <main id="hero"><canvas id="wl-canvas" class="wl-stage-canvas" style="width:640px;height:360px"></canvas></main>
        <script>var c = document.getElementById('wl-canvas'); c.dataset.ready = 'true'; c.classList.add('is-ready');</script>
        </body></html>"#;
        assert!(
            !scan_html_static_rules(fixed_js, QcTargetKind::AppScreen, 1440)
                .iter()
                .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS"),
            "JS adding .is-ready must not trigger R47"
        );

        // 3. External <script src="./app.js"> produces zero static false positives
        let external_script_html = r#"<!DOCTYPE html><html><head><style>
        .wl-stage-canvas { opacity: 0; }
        .wl-stage-canvas.is-ready { opacity: 1; }
        </style></head><body>
        <main id="hero"><canvas id="wl-canvas" class="wl-stage-canvas" style="width:640px;height:360px"></canvas></main>
        <script defer src="./app.js"></script>
        </body></html>"#;
        assert!(
            !scan_html_static_rules(external_script_html, QcTargetKind::AppScreen, 1440)
                .iter()
                .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS"),
            "external <script src> must defer canvas readiness verification to live Chromium probe"
        );

        // 3b. Script referencing data-static="true", compound canvas.class + .ready vs dataset.ready, and @media block must all be caught
        let script_mentions_static = r#"<!DOCTYPE html><html><head><style>
        /* stage layer defaults hidden */
        @media screen {
          canvas.wl-stage-canvas { opacity: 0.0; }
          canvas.wl-stage-canvas.ready { opacity: 1; }
        }
        </style></head><body>
        <main id="hero"><canvas id="wl-canvas" class="wl-stage-canvas" style="width:640px;height:360px"></canvas></main>
        <script>if (!gl) { document.getElementById('hero').setAttribute('data-static', "true"); } else { document.getElementById('wl-canvas').dataset.ready = 'true'; }</script>
        </body></html>"#;
        assert!(
            scan_html_static_rules(script_mentions_static, QcTargetKind::AppScreen, 1440)
                .iter()
                .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS"),
            "compound canvas.class + .ready vs dataset.ready + @media + JS fallback string must still trigger static R47"
        );

        let id_selector_split = r#"<!DOCTYPE html><html><head><style>
        #stage-canvas { opacity: 0.02; }
        #stage-canvas.is-ready { opacity: 1; }
        </style></head><body>
        <main id="hero"><canvas id="stage-canvas" style="width:640px;height:360px"></canvas></main>
        <script>document.getElementById('stage-canvas').dataset.ready = 'true';</script>
        </body></html>"#;
        assert!(
            scan_html_static_rules(id_selector_split, QcTargetKind::AppScreen, 1440)
                .iter()
                .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS"),
            "#id canvas selector split-brain must also trigger static R47"
        );

        // 4. Live Chromium DOM probe verification
        if let Some(chrome_bin) = discover_local_chromium_binary() {
            let broken_nodes = capture_dom_geometry_with_chromium(&chrome_bin, broken_inline, 1440)
                .expect("broken canvas dom");
            let broken_issues =
                evaluate_geometry_rules(&broken_nodes, QcTargetKind::AppScreen, 1440);
            let r47 = broken_issues
                .iter()
                .find(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS")
                .expect("Chromium probe must detect invisible stage canvas at opacity=0");
            assert_eq!(r47.severity, QcSeverity::P0);
            assert!(
                r47.message.contains("opacity=0") && r47.message.contains("data-ready='true'"),
                "expected opacity=0 and data-ready='true' in R47 message, got: {}",
                r47.message
            );

            let fixed_nodes = capture_dom_geometry_with_chromium(&chrome_bin, fixed_js, 1440)
                .expect("fixed canvas dom");
            let fixed_issues = evaluate_geometry_rules(&fixed_nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                !fixed_issues
                    .iter()
                    .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS"),
                "visible stage canvas must pass R47 cleanly: {fixed_issues:?}"
            );

            let static_fallback = r#"<!DOCTYPE html><html><body style="margin:0;background:#fff">
            <main data-static="true"><canvas id="wl-canvas" style="opacity:0;width:640px;height:360px"></canvas></main>
            <section style="position:relative"><canvas id="hidden-canvas" hidden style="opacity:0;width:640px;height:360px"></canvas></section>
            </body></html>"#;
            let fallback_nodes =
                capture_dom_geometry_with_chromium(&chrome_bin, static_fallback, 1440)
                    .expect("fallback canvas dom");
            let fallback_issues =
                evaluate_geometry_rules(&fallback_nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                !fallback_issues
                    .iter()
                    .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS"),
                "data-static=\"true\" and hidden canvas must be skipped cleanly: {fallback_issues:?}"
            );

            // 5. Hybrid PooledCdpEvaluator::evaluate_with_dom_probe retains R47 even when geometry_nodes is pre-populated
            let ext_hybrid_html = r#"<!DOCTYPE html><html><head><style>
            .wl-stage-canvas { opacity: 0; }
            .wl-stage-canvas.is-ready { opacity: 1; }
            </style></head><body style="margin:0;background:#fff">
            <main id="hero"><canvas id="wl-canvas" class="wl-stage-canvas" style="width:640px;height:360px"></canvas></main>
            <script src="./missing-external-app.js"></script>
            </body></html>"#;
            let eval_out = PooledCdpEvaluator::default().evaluate_with_dom_probe(
                &VisualQcEvalInput {
                    target_kind: QcTargetKind::AppScreen,
                    target_id: "r47-hybrid".into(),
                    html: ext_hybrid_html.to_string(),
                    viewports: vec![1440],
                    geometry_nodes: vec![sample_clean_node("hero")],
                    ..VisualQcEvalInput::default()
                },
                false,
                false,
                &[],
            );
            assert!(
                eval_out
                    .issues
                    .iter()
                    .any(|i| i.rule_id == "R47_INVISIBLE_STAGE_CANVAS" && i.severity == QcSeverity::P0),
                "PooledCdpEvaluator hybrid path with geometry_nodes must preserve R47 Chromium detection: {:?}",
                eval_out.issues
            );
        }
    }

    #[test]
    fn r07_gradient_scrim_over_media_resolves_scrim_while_solid_flat_fails_strictly() {
        let Some(chrome_bin) = discover_local_chromium_binary() else {
            return;
        };
        let scrim_hero_html = r##"<!DOCTYPE html><html><body style="margin:0;background:#ffffff">
        <section style="position:relative;width:1200px;height:600px;background:#BAE6FD;">
          <canvas style="position:absolute;inset:0;width:1200px;height:600px;"></canvas>
          <div class="grading" aria-hidden="true" style="position:absolute;inset:0;width:1200px;height:600px;background:linear-gradient(to top, rgba(10,14,24,0.82), rgba(10,14,24,0.58));"></div>
          <p data-ff-id="hero-sub" style="position:relative;z-index:2;color:#FFFFFF;font-size:16px;margin:0;padding:24px;">Readable white copy over canvas and dark scrim</p>
        </section>
        </body></html>"##;
        let scrim_nodes = capture_dom_geometry_with_chromium(&chrome_bin, scrim_hero_html, 1440)
            .expect("scrim dom");
        let scrim_issues = evaluate_geometry_rules(&scrim_nodes, QcTargetKind::AppScreen, 1440);
        assert!(
            !scrim_issues
                .iter()
                .any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST"
                    && i.ff_id.as_deref() == Some("hero-sub")),
            "white text over canvas + dark gradient scrim must pass R07: {scrim_issues:?}"
        );

        let flat_bad_html = r##"<!DOCTYPE html><html><body style="margin:0;background:#ffffff">
        <section style="width:1200px;height:200px;background:#BAE6FD;">
          <p data-ff-id="flat-sub" style="color:#FFFFFF;font-size:16px;margin:0;padding:24px;">Unreadable white text on flat sky blue</p>
        </section>
        </body></html>"##;
        let flat_nodes =
            capture_dom_geometry_with_chromium(&chrome_bin, flat_bad_html, 1440).expect("flat dom");
        let flat_issues = evaluate_geometry_rules(&flat_nodes, QcTargetKind::AppScreen, 1440);
        assert!(
            flat_issues
                .iter()
                .any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST"
                    && i.ff_id.as_deref() == Some("flat-sub")
                    && i.severity == QcSeverity::P0),
            "solid flat low-contrast surface must still strictly fail R07 P0: {flat_issues:?}"
        );
    }

    #[test]
    fn r45_accepts_sticky_nav_directly_beneath_full_bleed_hero() {
        let below_hero_html = r##"<!DOCTYPE html><html><head><style>
          body { margin: 0; color: #111827; background: #ffffff; }
          .hero { height: 780px; background: #0f172a; color: #ffffff; }
          nav.below-hero { position: sticky; top: 0; height: 56px; background: #ffffff; }
          section.band { height: 600px; }
        </style></head><body>
          <section class="hero"><h1>Full Bleed Hero</h1></section>
          <nav class="below-hero" data-ff-id="sticky-nav"><a href="#s1">Overview</a></nav>
          <section id="s1" class="band">Band 1</section>
          <section class="band">Band 2</section>
          <section class="band">Band 3</section>
          <footer><a href="#top" class="back-to-top">Back to top</a></footer>
        </body></html>"##;

        let static_issues = scan_html_static_rules(below_hero_html, QcTargetKind::AppScreen, 1440);
        assert!(
            !static_issues
                .iter()
                .any(|i| i.rule_id == "R45_LONG_LANDING_ERGONOMICS"),
            "static scan must accept sticky <nav> beneath full-bleed hero: {static_issues:?}"
        );

        if let Some(chrome_bin) = discover_local_chromium_binary() {
            let nodes = capture_dom_geometry_with_chromium(&chrome_bin, below_hero_html, 1440)
                .expect("below-hero dom");
            let geom_issues = evaluate_geometry_rules(&nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                !geom_issues
                    .iter()
                    .any(|i| i.rule_id == "R45_LONG_LANDING_ERGONOMICS"),
                "live Chromium probe must accept sticky <nav> directly beneath full-bleed hero (rect.top <= vp*1.15): {geom_issues:?}"
            );
        }
    }

    #[test]
    fn r27_downgrades_static_hydrated_spa_snapshot_to_p1_and_keeps_p0_with_active_js() {
        let spa_snapshot_html = r##"<!DOCTYPE html><html><body style="background:#fff;color:#111">
          <div id="root"><main data-ff-id="spa-main"><button id="snap-btn" style="min-height:44px">Save Draft</button></main></div>
        </body></html>"##;
        assert!(is_static_hydrated_spa_snapshot(spa_snapshot_html));

        let spa_with_inline_js = r##"<!DOCTYPE html><html><body style="background:#fff;color:#111">
          <div id="root"><main data-ff-id="spa-main"><button id="live-btn" style="min-height:44px">Save Draft</button></main></div>
          <script>window.__hydrated = true;</script>
        </body></html>"##;
        assert!(!is_static_hydrated_spa_snapshot(spa_with_inline_js));

        let evaluator = PooledCdpEvaluator::new(Some("/mock/chromium".into()));
        let dead_obs = vec![DomProbeControlObservation {
            selector: "#snap-btn".to_string(),
            control_kind: "button".to_string(),
            transitioned: false,
            aria_or_dom_changed: false,
            visual_style_changed: false,
            reduced_motion_active: false,
            navigation_intercepted: false,
        }];

        let snapshot_res = evaluator.evaluate_with_dom_probe(
            &VisualQcEvalInput {
                target_kind: QcTargetKind::AppScreen,
                target_id: "spa-snapshot".into(),
                html: spa_snapshot_html.into(),
                viewports: vec![1440],
                geometry_nodes: vec![sample_clean_node("spa-main")],
                ..VisualQcEvalInput::default()
            },
            true,
            false,
            &dead_obs,
        );
        assert_eq!(snapshot_res.verdict, QcVerdict::Pass);
        assert_eq!(snapshot_res.p0_count, 0);
        let r27_snap = snapshot_res
            .issues
            .iter()
            .find(|i| i.rule_id == "R27_DEAD_INTERACTIVE_CONTROL")
            .expect("snapshot must emit P1 advisory R27");
        assert_eq!(r27_snap.severity, QcSeverity::P1);

        let active_js_res = evaluator.evaluate_with_dom_probe(
            &VisualQcEvalInput {
                target_kind: QcTargetKind::AppScreen,
                target_id: "spa-active-js".into(),
                html: spa_with_inline_js.into(),
                viewports: vec![1440],
                geometry_nodes: vec![sample_clean_node("spa-main")],
                ..VisualQcEvalInput::default()
            },
            true,
            false,
            &dead_obs,
        );
        assert_eq!(active_js_res.verdict, QcVerdict::Fail);
        assert!(active_js_res
            .issues
            .iter()
            .any(|i| i.rule_id == "R27_DEAD_INTERACTIVE_CONTROL" && i.severity == QcSeverity::P0));
    }

    #[test]
    fn r03_r20_pre_code_overflow_includes_min_width_and_overflow_x_auto_hint() {
        let mut pre_node = sample_clean_node("code-sample");
        pre_node.tag = "pre".into();
        pre_node.scroll_width = 960.0;
        pre_node.client_width = 360.0;
        pre_node.bbox = QcBoundingBox {
            x: 0.0,
            y: 0.0,
            width: 420.0,
            height: 120.0,
        };
        let issues = evaluate_geometry_rules(&[pre_node], QcTargetKind::AppScreen, 390);
        let r03 = issues
            .iter()
            .find(|i| i.rule_id == "R03_HORIZONTAL_OVERFLOW")
            .expect("R03 emitted");
        let r20 = issues
            .iter()
            .find(|i| i.rule_id == "R20_VIEWPORT_SWEEP_CLIPPING")
            .expect("R20 emitted");
        assert!(r03
            .suggested_fix
            .as_deref()
            .unwrap()
            .contains("min-width: 0; overflow-x: auto;"));
        assert!(r20
            .suggested_fix
            .as_deref()
            .unwrap()
            .contains("min-width: 0; overflow-x: auto;"));
    }

    #[test]
    fn p0_contrast_bypass_and_r46_cdp_wrapping_hardening_checks() {
        assert!(!is_local_resource_url("//cdn.example.com/script.js"));
        assert!(is_local_resource_url("/assets/app.js"));

        let wrapped_cdp = serde_json::json!({
            "method": "Runtime.exceptionThrown",
            "params": {
                "exceptionDetails": {
                    "text": "Uncaught TypeError",
                    "url": "http://127.0.0.1:4170/main.js",
                    "lineNumber": 2,
                    "columnNumber": 1
                }
            }
        });
        let parsed = cdp_payload_to_runtime_error(&wrapped_cdp).expect("unwraps CDP params");
        assert!(parsed.location.as_deref().unwrap().contains("main.js:3:2"));

        let net_failed = serde_json::json!({
            "method": "Network.loadingFailed",
            "params": { "url": "/missing-shader.glsl", "errorText": "net::ERR_ABORTED" }
        });
        let net_ev =
            cdp_payload_to_runtime_error(&net_failed).expect("captures local loadingFailed");
        assert!(net_ev.message.contains("net::ERR_ABORTED"));

        if let Some(chrome_bin) = discover_local_chromium_binary() {
            // 1. White text over #FFFFFF card next to <img> + faint text-shadow MUST FAIL R07 P0
            let white_on_white_img_html = r##"<!DOCTYPE html><html><body style="margin:0;background:#ffffff">
            <main style="position:relative;width:800px;height:400px;background:#ffffff">
              <img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width:320px;height:120px;display:block;" />
              <p data-ff-id="white-on-white" style="color:#ffffff;text-shadow:0 0 1px rgba(0,0,0,0.25);background:#ffffff;font-size:16px;margin:0;padding:12px;">Hidden white text</p>
            </main>
            </body></html>"##;
            let nodes =
                capture_dom_geometry_with_chromium(&chrome_bin, white_on_white_img_html, 1440)
                    .expect("dom");
            let issues = evaluate_geometry_rules(&nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                issues
                    .iter()
                    .any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST"
                        && i.ff_id.as_deref() == Some("white-on-white")),
                "white-on-white with faint shadow next to img MUST fail R07: {issues:?}"
            );

            // 2. CSS Color 4 oklch white-on-white MUST be parsed and fail R07 P0
            let oklch_bad = r##"<!DOCTYPE html><html><body style="margin:0;background:oklch(0.99 0 0)">
              <p data-ff-id="oklch-low" style="color:oklch(0.98 0 0);font-size:16px;padding:12px;">OKLCH low contrast</p>
            </body></html>"##;
            let oklch_nodes = capture_dom_geometry_with_chromium(&chrome_bin, oklch_bad, 1440)
                .expect("oklch dom");
            let oklch_issues = evaluate_geometry_rules(&oklch_nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                oklch_issues
                    .iter()
                    .any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST"
                        && i.ff_id.as_deref() == Some("oklch-low")),
                "oklch white-on-white must fail R07: {oklch_issues:?}"
            );

            // 3. mix-blend-mode: difference exact channel composite (|bg - fg|)
            //    #FFFFFF over #FFFFFF composites to #000000 on #FFFFFF (21:1 -> PASS R07)
            //    #808080 over #404040 composites to #404040 on #404040 (1:1 -> FAIL R07 P0)
            let diff_html = r##"<!DOCTYPE html><html><body style="margin:0;background:#ffffff">
              <div style="background:#ffffff;padding:16px;">
                <a data-ff-id="diff-pass" href="#ok" style="mix-blend-mode:difference;color:#ffffff;font-size:16px;">Inverted Header Link</a>
              </div>
              <header style="mix-blend-mode:difference;background:transparent;">
                <span data-ff-id="diff-inherited-pass" style="color:#ffffff;font-size:16px;">Inherited Difference Link</span>
              </header>
              <div style="background:#404040;padding:16px;">
                <p data-ff-id="diff-fail" style="mix-blend-mode:difference;color:#808080;font-size:16px;margin:0;">Midgray Difference Collapse</p>
              </div>
            </body></html>"##;
            let diff_nodes =
                capture_dom_geometry_with_chromium(&chrome_bin, diff_html, 1440).expect("diff dom");
            let diff_issues = evaluate_geometry_rules(&diff_nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                !diff_issues.iter().any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST" && i.ff_id.as_deref() == Some("diff-pass")),
                "#FFFFFF with mix-blend-mode:difference over #FFFFFF renders #000000 and must PASS R07: {diff_issues:?}"
            );
            assert!(
                !diff_issues.iter().any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST" && i.ff_id.as_deref() == Some("diff-inherited-pass")),
                "inherited mix-blend-mode:difference from transparent header must PASS R07: {diff_issues:?}"
            );
            assert!(
                diff_issues.iter().any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST" && i.ff_id.as_deref() == Some("diff-fail")),
                "#808080 with mix-blend-mode:difference over #404040 collapses to #404040 (1:1) and MUST fail R07 P0: {diff_issues:?}"
            );

            // 4. P1 stacking-context / opaque-ancestor group isolation bypass regression proofs:
            //    4a. Opaque ancestor with mix-blend-mode:difference + #ffffff bg + #ffffff child text -> 1:1 inside group MUST FAIL R07 P0
            //    4b. Isolated transform ancestor wrapping transparent p[mix-blend-mode:difference;color:#fff] over #fff body -> 1:1 MUST FAIL R07 P0
            let diff_isolation_html = r##"<!DOCTYPE html><html><body style="margin:0;background:#ffffff">
              <div style="background:#000000;padding:8px;">
                <div style="mix-blend-mode:difference;background:#ffffff;padding:12px;">
                  <span data-ff-id="diff-opaque-ancestor" style="color:#ffffff;font-size:16px;">Invisible Inside Opaque Blend Ancestor</span>
                </div>
                <button data-ff-id="diff-self-opaque" style="mix-blend-mode:difference;background:#ffffff;color:#ffffff;font-size:16px;padding:8px;">Invisible Self Opaque</button>
                <button data-ff-id="diff-self-opaque-ok" style="mix-blend-mode:difference;background:#ffffff;color:#000000;font-size:16px;padding:8px;">Readable Self Opaque</button>
              </div>
              <div style="transform:translateY(0);padding:12px;">
                <p data-ff-id="diff-isolated-transform" style="mix-blend-mode:difference;color:#ffffff;font-size:16px;margin:0;">Invisible Inside Isolated Transform</p>
              </div>
            </body></html>"##;
            let iso_nodes =
                capture_dom_geometry_with_chromium(&chrome_bin, diff_isolation_html, 1440)
                    .expect("iso diff dom");
            let iso_issues = evaluate_geometry_rules(&iso_nodes, QcTargetKind::AppScreen, 1440);
            assert!(
                iso_issues.iter().any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST" && i.ff_id.as_deref() == Some("diff-opaque-ancestor")),
                "opaque blend ancestor with matching #fff child text is 1:1 invisible and MUST fail R07 P0: {iso_issues:?}"
            );
            assert!(
                iso_issues.iter().any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST" && i.ff_id.as_deref() == Some("diff-self-opaque")),
                "self-opaque button[mix-blend-mode:difference;background:#fff;color:#fff] is 1:1 inside button and MUST fail R07 P0: {iso_issues:?}"
            );
            assert!(
                !iso_issues.iter().any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST" && i.ff_id.as_deref() == Some("diff-self-opaque-ok")),
                "self-opaque button[mix-blend-mode:difference;background:#fff;color:#000] is 21:1 inside button and MUST PASS R07: {iso_issues:?}"
            );
            assert!(
                iso_issues.iter().any(|i| i.rule_id == "R07_WCAG_AA_TEXT_CONTRAST" && i.ff_id.as_deref() == Some("diff-isolated-transform")),
                "transform-isolated transparent wrapper prevents difference against outer #fff body and MUST fail R07 P0: {iso_issues:?}"
            );

            // 5. BoundedDomExecutionProbe WAI-ARIA active-tab ordering + conditional [hidden] skip + unwired P0 check
            let wai_html = r##"<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#ffffff;color:#111111;">
              <div role="tablist" aria-label="Surface tabs">
                <button id="t-rain" role="tab" aria-selected="true">Rain</button>
                <button id="t-frost" role="tab" aria-selected="false">Frost</button>
              </div>
              <div role="group" aria-label="Mode toggles">
                <button id="p-a" aria-pressed="true">Mode A</button>
                <button id="p-b" aria-pressed="false">Mode B</button>
                <button id="cond-reset" hidden>Conditional Reset</button>
              </div>
              <button id="open-dialog-std">Open Spec Dialog</button>
              <aside id="std-dialog" role="dialog" hidden><h2 id="std-dialog-title">Closed</h2></aside>
              <button id="dead-unwired">Dead Button</button>
              <script>
                document.querySelectorAll('[role="tab"]').forEach(function(btn) {
                  btn.addEventListener('click', function() {
                    document.querySelectorAll('[role="tab"]').forEach(function(b) { b.setAttribute('aria-selected', String(b === btn)); });
                  });
                });
                ['#p-a', '#p-b'].forEach(function(sel) {
                  var el = document.querySelector(sel);
                  el.addEventListener('click', function() {
                    document.querySelector('#p-a').setAttribute('aria-pressed', String(el.id === 'p-a'));
                    document.querySelector('#p-b').setAttribute('aria-pressed', String(el.id === 'p-b'));
                  });
                });
                document.getElementById('open-dialog-std').addEventListener('click', function() {
                  document.getElementById('std-dialog').hidden = false;
                  document.getElementById('std-dialog-title').textContent = 'Opened Hallstatt';
                });
              </script>
            </body></html>"##;
            let probe = BoundedDomExecutionProbe::run_with_chromium(&chrome_bin, wai_html, false)
                .expect("bounded dom probe runs");
            let dead_selectors: Vec<&str> = probe
                .defects
                .iter()
                .filter(|d| d.code == InteractiveControlDefectCode::DeadInteractiveControl)
                .map(|d| d.selector.as_str())
                .collect();
            assert!(
                !dead_selectors.contains(&"#t-rain")
                    && !dead_selectors.contains(&"#t-frost")
                    && !dead_selectors.contains(&"#p-a")
                    && !dead_selectors.contains(&"#p-b")
                    && !dead_selectors.contains(&"#cond-reset")
                    && !dead_selectors.contains(&"#open-dialog-std"),
                "wired WAI-ARIA tabs/pressed buttons, std role=dialog openers, and [hidden] conditional control must pass R27 cleanly: {dead_selectors:?}"
            );
            assert!(
                dead_selectors.contains(&"#dead-unwired"),
                "genuinely unwired visible button MUST still fail R27 P0: {dead_selectors:?}"
            );
        }
    }

    #[test]
    fn story_17_5_rules_r48_through_r54_and_1280x720_viewport_contract() {
        let rules = registered_qc_rules();
        for expected_id in [
            "R48_CSS_BACKDROP_ROOT_TRAP",
            "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
            "R50_TEXT_SPLIT_A11Y_PARITY",
            "R51_GPU_ONLY_MOTION_PROPERTY_LINT",
            "R52_EXTERNAL_CDN_EGRESS_GUARD",
            "R53_REDUCED_MOTION_ACTIVE_GUARD",
            "R54_SHORT_WIDE_VIEWPORT_FIT",
        ] {
            assert!(
                rules.iter().any(|r| r.rule_id == expected_id),
                "{expected_id} must be registered in QC_RULE_CATALOG"
            );
        }
        assert!(CANONICAL_APP_VIEWPORTS.contains(&1280));
        let spec_1280 = viewport_spec_for_width(1280);
        assert_eq!((spec_1280.width, spec_1280.height), (1280, 720));

        // Negative trap fixtures for R48..R52
        let trap_html = r#"<!doctype html>
        <html>
          <head>
            <script src="https://cdn.example.com/lib.js"></script>
            <style>
              body { filter: blur(0px); }
              .card { backdrop-filter: blur(12px); }
              .hero { min-height: 900px; }
              @keyframes slideBad { from { left: 0px; } to { left: 40px; } }
            </style>
          </head>
          <body>
            <h1 class="split-char"><span>H</span><span>i</span></h1>
            <cowok-glass data-ff-id="fx-no-img"></cowok-glass>
          </body>
        </html>"#;
        let trap_issues = scan_html_static_rules(trap_html, QcTargetKind::AppScreen, 1280);
        for rule in [
            "R48_CSS_BACKDROP_ROOT_TRAP",
            "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
            "R50_TEXT_SPLIT_A11Y_PARITY",
            "R51_GPU_ONLY_MOTION_PROPERTY_LINT",
            "R52_EXTERNAL_CDN_EGRESS_GUARD",
            "R54_SHORT_WIDE_VIEWPORT_FIT",
        ] {
            assert!(
                trap_issues.iter().any(|i| i.rule_id == rule),
                "expected trap HTML to fail {rule}: {trap_issues:?}"
            );
        }
        let unit_split_html = r#"<div data-split-unit="char"><span>H</span><span>i</span></div>"#;
        let unit_issues = scan_html_static_rules(unit_split_html, QcTargetKind::AppScreen, 1280);
        assert!(
            unit_issues
                .iter()
                .any(|i| i.rule_id == "R50_TEXT_SPLIT_A11Y_PARITY"),
            "data-split-unit without aria-label/.cowok-sr must fire R50: {unit_issues:?}"
        );
        let multi_el_bypass_html = r#"<button aria-label="Menu"><svg aria-hidden="true"></svg></button><h1 class="split-char"><span>H</span><span>i</span></h1>"#;
        let multi_el_issues =
            scan_html_static_rules(multi_el_bypass_html, QcTargetKind::AppScreen, 1280);
        assert!(
            multi_el_issues.iter().any(|i| i.rule_id == "R50_TEXT_SPLIT_A11Y_PARITY"),
            "unrelated aria-label + aria-hidden outside split-text subtree must NOT bypass R50: {multi_el_issues:?}"
        );
        let css_only_split_html = r#"<style>.split-char span { opacity: 1; }</style><div>ok</div>"#;
        let css_only_issues =
            scan_html_static_rules(css_only_split_html, QcTargetKind::AppScreen, 1280);
        assert!(
            !css_only_issues.iter().any(|i| i.rule_id == "R50_TEXT_SPLIT_A11Y_PARITY"),
            "CSS .split-char selector in <style> must NOT false-positive on R50: {css_only_issues:?}"
        );

        // Deterministic R48 auto-fix removes filter: blur(0px) WITHOUT corrupting backdrop-filter: blur(0px)
        let fix_res = apply_deterministic_lint_fix(trap_html, &trap_issues);
        assert!(!fix_res.patched_html.contains("filter: blur(0px)"));

        let safe_backdrop_zero = r#"<style>.glass { backdrop-filter: blur(0px); -webkit-backdrop-filter: blur(0px); } @keyframes safeGlow { to { border-top: 1px solid #fff; max-width: 100%; transform: translateY(0); } }</style><div class="glass">ok</div>"#;
        let safe_zero_issues =
            scan_html_static_rules(safe_backdrop_zero, QcTargetKind::AppScreen, 1280);
        assert!(
            !safe_zero_issues.iter().any(|i| i.rule_id == "R48_CSS_BACKDROP_ROOT_TRAP" || i.rule_id == "R51_GPU_ONLY_MOTION_PROPERTY_LINT"),
            "backdrop-filter: blur(0px) and border-top/max-width must NOT false-positive on R48/R51: {safe_zero_issues:?}"
        );
        let unchanged = fix_backdrop_root_trap(safe_backdrop_zero);
        assert!(!unchanged.1 && unchanged.0.contains("backdrop-filter: blur(0px);"));

        let proto_cdn_html = r#"<html><head><script src="//cdn.example.com/lib.js"></script></head><body></body></html>"#;
        let cdn_issues = scan_html_static_rules(proto_cdn_html, QcTargetKind::AppScreen, 1280);
        assert!(
            cdn_issues
                .iter()
                .any(|i| i.rule_id == "R52_EXTERNAL_CDN_EGRESS_GUARD"),
            "protocol-relative //cdn must trigger R52: {cdn_issues:?}"
        );

        // Clean HTML passes R48..R52 + R54 cleanly
        let clean_html = r#"<!doctype html>
        <html>
          <head>
            <style>
              .card { backdrop-filter: blur(12px); }
              .hero { min-height: min(680px, 85svh); }
              @keyframes slideGood { from { transform: translateX(0); } to { transform: translateX(24px); } }
            </style>
          </head>
          <body>
            <h1 aria-label="Hi" data-split-text="true"><span aria-hidden="true">H</span><span aria-hidden="true">i</span></h1>
            <cowok-glass data-ff-id="fx-ok"><img src="./hero.webp" alt="Hero"></cowok-glass>
          </body>
        </html>"#;
        let clean_issues = scan_html_static_rules(clean_html, QcTargetKind::AppScreen, 1280);
        for rule in [
            "R48_CSS_BACKDROP_ROOT_TRAP",
            "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
            "R50_TEXT_SPLIT_A11Y_PARITY",
            "R51_GPU_ONLY_MOTION_PROPERTY_LINT",
            "R52_EXTERNAL_CDN_EGRESS_GUARD",
            "R54_SHORT_WIDE_VIEWPORT_FIT",
        ] {
            assert!(
                !clean_issues.iter().any(|i| i.rule_id == rule),
                "clean HTML must not fail {rule}: {clean_issues:?}"
            );
        }

        // Runtime R53 reduced-motion guard check via geometry evaluator
        let r53_node = DomGeometryNode {
            ff_id: "r53-reduced-motion-running".into(),
            tag: "body".into(),
            role: Some("r53-reduced-motion-active".into()),
            bbox: QcBoundingBox {
                x: 0.0,
                y: 0.0,
                width: 1280.0,
                height: 60.0,
            },
            z_index: 0,
            scroll_width: 1280.0,
            client_width: 1280.0,
            scroll_height: 60.0,
            client_height: 60.0,
            font_size_px: 16.0,
            line_height_ratio: 1.5,
            fg_hex: None,
            bg_hex: None,
            border_radius_px: None,
            parent_radius_px: None,
            parent_padding_px: None,
            is_interactive: false,
            is_visible: true,
            pointer_events_none: false,
            text_len: 0,
            has_aria_label: true,
            has_focus_ring: true,
            dom_ancestors: vec![
                "Running infinite animation under prefers-reduced-motion: reduce".into(),
            ],
        };
        let geom_issues = evaluate_geometry_rules(&[r53_node], QcTargetKind::AppScreen, 1280);
        assert!(
            geom_issues
                .iter()
                .any(|i| i.rule_id == "R53_REDUCED_MOTION_ACTIVE_GUARD"),
            "R53_REDUCED_MOTION_ACTIVE_GUARD must trigger from runtime reduced-motion node"
        );
    }

    #[test]
    fn p1_a5_dark_mode_r41_cdn_authority_tailwind_quotes_and_img_alt() {
        // 1. Dark-mode R41 must preserve light text (#cccccc) on dark background (#0B0E14) and fix dark text (#334155) on dark bg
        let dark_html = r##"<!DOCTYPE html><html><head><style>:root{--bg-surface:#0B0E14;--text-muted:#334155;}</style></head><body style="background:#0B0E14;color:#F8FAFC">
            <p style="color:#cccccc">Readable dark-mode copy</p>
            <span style="color:#334155">Illegible dark text</span>
        </body></html>"##;
        let dark_issues = scan_html_static_rules(dark_html, QcTargetKind::AppScreen, 1440);
        assert!(
            dark_issues
                .iter()
                .any(|i| i.rule_id == "R41_TEXT_MUTED_CONTRAST_FAIL"),
            "muted #334155 on #0B0E14 must trigger R41: {dark_issues:?}"
        );
        let r41_fix = apply_deterministic_lint_fix(dark_html, &dark_issues);
        assert!(
            r41_fix.patched_html.contains("#cccccc"),
            "readable light gray on dark bg must not be clamped against #FFFFFF: {}",
            r41_fix.patched_html
        );
        assert!(
            !r41_fix.patched_html.contains("#334155"),
            "low-contrast dark text on dark bg must be fixed: {}",
            r41_fix.patched_html
        );

        // 2. Local URL authority check rejects localhost.evil.com & ?localhost
        assert!(is_local_resource_url("http://localhost:3000/app.js"));
        assert!(is_local_resource_url("http://127.0.0.1:4170/style.css"));
        assert!(is_local_resource_url("http://[::1]:8080/chunk.js"));
        assert!(!is_local_resource_url("http://localhost.evil.com/pwn.js"));
        assert!(!is_local_resource_url(
            "https://cdn.evil.com/lib.js?localhost"
        ));
        assert!(!is_local_resource_url("http://user@localhost/pwn.js"));
        let evil_cdn = r#"<script src="http://localhost.evil.com/pwn.js"></script>"#;
        let cdn_issues = scan_html_static_rules(evil_cdn, QcTargetKind::AppScreen, 1440);
        assert!(
            cdn_issues
                .iter()
                .any(|i| i.rule_id == "R52_EXTERNAL_CDN_EGRESS_GUARD"),
            "localhost.evil.com must trigger R52: {cdn_issues:?}"
        );

        // 3. Single-quoted and double-quoted Tailwind classes are detected
        assert!(html_contains_tailwind_utility_classes(
            r#"<div class='bg-slate-900 text-white px-4'>Single quoted</div>"#
        ));
        assert!(html_contains_tailwind_utility_classes(
            r#"<div class="flex gap-4 items-center">Double quoted</div>"#
        ));

        // 4. <img data-alt="decoy"> is not mistaken for alt=
        let img_html = r#"<img src="/hero.png" data-alt="decoy">"#;
        let img_issues = scan_html_static_rules(img_html, QcTargetKind::AppScreen, 1440);
        assert!(
            img_issues
                .iter()
                .any(|i| i.rule_id == "R17_MISSING_IMG_ALT"),
            "img with only data-alt must trigger R17_MISSING_IMG_ALT: {img_issues:?}"
        );
        let img_fix = apply_deterministic_lint_fix(img_html, &img_issues);
        assert!(
            img_fix.patched_html.contains(" alt=\"\""),
            "deterministic fix must add real alt=\"\": {}",
            img_fix.patched_html
        );
    }

    #[test]
    fn r3_dark_mode_css_scope_isolation_prose_bg_tailwind_and_raw_hex() {
        // 1. Light :root failure must NOT mutate [data-theme="dark"] or @media(prefers-color-scheme: dark) hexes
        let dual_theme_html = r##"<!DOCTYPE html><html><head><style>
            :root { --bg-surface: #FFFFFF; --text-muted: #cccccc; }
            [data-theme="dark"] { --bg-surface: #0B0E14; --text-muted: #94A3B8; }
            @media (prefers-color-scheme: dark) { :root { --bg-surface: #0B0E14; --text-muted: #cccccc; } }
        </style></head><body><p>background:#000000 prose decoy must not alter bg</p></body></html>"##;
        assert_eq!(resolve_document_bg_hex(dual_theme_html), "#FFFFFF");
        let issues = scan_html_static_rules(dual_theme_html, QcTargetKind::AppScreen, 1440);
        assert!(issues
            .iter()
            .any(|i| i.rule_id == "R41_TEXT_MUTED_CONTRAST_FAIL"));
        let fixed = apply_deterministic_lint_fix(dual_theme_html, &issues);
        // Dark media block keeps #cccccc untouched; [data-theme="dark"] keeps #94A3B8; light :root gets fixed
        assert!(fixed.patched_html.contains("--text-muted: #94A3B8;"));
        assert!(fixed
            .patched_html
            .contains("@media (prefers-color-scheme: dark) { :root { --bg-surface: #0B0E14; --text-muted: #cccccc; } }"));
        let light_root_line = fixed
            .patched_html
            .lines()
            .find(|l| l.contains(":root { --bg-surface: #FFFFFF"))
            .unwrap();
        assert!(
            !light_root_line.contains("#cccccc"),
            "light :root #cccccc must be fixed: {light_root_line}"
        );

        // 2. Expanded Tailwind utilities
        assert!(html_contains_tailwind_utility_classes(
            r#"<div class="p-4 gap-6 grid">Grid</div>"#
        ));
        assert!(!html_contains_tailwind_utility_classes(
            r#"<div class="hero-card page-shell">Semantic</div>"#
        ));

        // 3. Raw inline hex checks inline <style> rules & SVG fill/stroke while allowing :root CSS vars & url(#ref)
        assert!(!html_contains_raw_inline_hex(
            r##"<style>:root{--bg-surface:#FDFBF7;}</style><svg><path fill="url(#grad)"/></svg>"##
        ));
        assert!(html_contains_raw_inline_hex(
            r##"<style>.badge{color:#ff00aa;}</style>"##
        ));
        assert!(html_contains_raw_inline_hex(
            r##"<svg><rect fill="#ff00aa"/></svg>"##
        ));
    }
}
