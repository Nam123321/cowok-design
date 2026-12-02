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
pub const CANONICAL_APP_VIEWPORTS: &[u32] = &[1440, 1024, 768, 712, 390, 344];
pub const WCAG_LARGE_TEXT_MIN_CONTRAST: f64 = 3.0;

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
            .filter(|(_, candidate)| candidate.bbox.contains_point(cx, cy))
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
                if a.bbox.contains_box(b.bbox) || b.bbox.contains_box(a.bbox) {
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

fn fix_inline_hex_contrast(html: &str) -> (String, bool) {
    let mut out = html.to_string();
    let mut changed = false;
    // Clamp common low-contrast light-on-white inline colors deterministically via OKLCH guard.
    for low_hex in [
        "#cccccc", "#bbbbbb", "#aaaaaa", "#d1d5db", "#9ca3af", "#e5e7eb",
    ] {
        if out.to_ascii_lowercase().contains(low_hex) {
            if let Ok(report) =
                evaluate_oklch_contrast_guard(low_hex, "#FFFFFF", WCAG_AA_MIN_CONTRAST)
            {
                out = replace_case_insensitive_attr(&out, low_hex, &report.adjusted_fg_hex);
                changed = true;
            }
        }
    }
    (out, changed)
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
            if !tag.to_ascii_lowercase().contains("alt=") {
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
        if !tag.contains("alt=") {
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
        let stripped_len = strip_html_tags_len(html);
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
                "SVG <text> '{text_excerpt}' overflows enclosing <rect> bounds (est. right {text_right:.0} > box right {rect_right:.0})"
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

    issues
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

fn detect_muted_token_contrast_failure(html: &str) -> Option<(&'static str, String, String, f64)> {
    let css = extract_style_blocks_text(html);
    if css.trim().is_empty() {
        return None;
    }
    let css_lower = css.to_ascii_lowercase();
    let bg_hex = extract_css_var_hex_value(&css_lower, "--bg-surface")
        .or_else(|| extract_css_var_hex_value(&css_lower, "--bg-card"))
        .or_else(|| extract_css_var_hex_value(&css_lower, "--bg-canvas"))?;
    for var_name in [
        "--text-muted",
        "--text-secondary",
        "--text-tertiary",
        "--text-subtle",
    ] {
        if let Some(fg_hex) = extract_css_var_hex_value(&css_lower, var_name) {
            if let Ok(ratio) = contrast_ratio_hex(&fg_hex, &bg_hex) {
                if ratio < WCAG_AA_MIN_CONTRAST {
                    return Some((var_name, fg_hex, bg_hex, ratio));
                }
            }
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
                if t_right > rect_right - 2.0 || t_left < rx + 2.0 {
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
        let has_sticky_header = (lower_html.contains("<header") || lower_html.contains("<nav"))
            && (css_lower.contains("position: sticky")
                || css_lower.contains("position:sticky")
                || css_lower.contains("position: fixed")
                || css_lower.contains("position:fixed"));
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
        if !node.is_visible {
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
                        suggested_fix: Some("Add sticky top navigation and Back-to-top button".into()),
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
                suggested_fix: Some(
                    "Apply min-width: 0 / flex-wrap to eliminate horizontal scroll".into(),
                ),
                target_node_id: None,
            });
        }

        if node.bbox.right() > f64::from(viewport_width) + 1.0 {
            let rule_id = if target_kind == QcTargetKind::PresentationSlide {
                "R21_SLIDE_ASPECT_RATIO_DRIFT"
            } else {
                "R20_VIEWPORT_SWEEP_CLIPPING"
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
                suggested_fix: Some("Constrain max-width to 100% inside viewport container".into()),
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
    document.querySelectorAll('[data-cowok-tab-panel],[data-cowok-panel],[data-cowok-modal],[data-cowok-accordion-panel],[data-cowok-price],[data-cowok-price-annual],[data-cowok-billing-label],[data-cowok-frame],[data-hf-frame]').forEach(function(n) {{
      panels.push([
        n.getAttribute('data-cowok-tab-panel') || n.getAttribute('data-cowok-panel') || n.getAttribute('data-cowok-modal') || n.getAttribute('data-cowok-accordion-panel') || n.getAttribute('data-cowok-frame') || '',
        n.hidden ? '1' : '0',
        n.getAttribute('data-open') || '',
        n.getAttribute('data-active') || '',
        (n.textContent || '').trim().slice(0, 60)
      ].join(':'));
    }});
    var li = linkedToggleInput(el);
    var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
    return JSON.stringify({{
      ariaSelected: el.getAttribute('aria-selected') || '',
      ariaPressed: el.getAttribute('aria-pressed') || '',
      ariaExpanded: el.getAttribute('aria-expanded') || '',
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
      || (el.hasAttribute('data-cowok-modal-open') ? 'modal-open' : '')
      || (el.hasAttribute('data-cowok-modal-close') ? 'modal-close' : '')
      || (el.hasAttribute('data-cowok-accordion-trigger') ? 'accordion' : '')
      || (el.hasAttribute('data-cowok-billing') ? 'pricing-toggle' : '')
      || el.getAttribute('role')
      || el.tagName.toLowerCase();
  }}
  function isInitiallyActiveControl(el) {{
    if (el.hasAttribute('data-cowok-billing') && el.getAttribute('aria-pressed') === 'true') return true;
    if (el.hasAttribute('data-cowok-tab') && el.getAttribute('aria-selected') === 'true') return true;
    var li = linkedToggleInput(el);
    if (li && li.type === 'radio' && li.checked) return true;
    return false;
  }}
  var inactiveCandidates = [];
  var activeCandidates = [];
  var seen = [];
  var rawList = document.querySelectorAll('[data-cowok-tab],[data-cowok-accordion-trigger],[data-cowok-billing],[data-cowok-motion="pricing-toggle"],[data-cowok-modal-open],[data-cowok-motion="modal-open"],[data-cowok-motion="hyperframes-play"],[data-cowok-motion="hyperframes-scrubber"],[role="slider"],button:not([disabled]),label[for]');
  for (var i = 0; i < rawList.length; i++) {{
    var cand = rawList[i];
    if (seen.indexOf(cand) !== -1) continue;
    if (cand.tagName === 'LABEL' && !linkedToggleInput(cand)) continue;
    if (cand.closest && cand.closest('[data-cowok-modal]:not([data-open="true"])')) continue;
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
      var group = el.closest && (el.closest('[data-cowok-motion="tabs"]') || el.closest('[data-cowok-motion="pricing-toggle"]'));
      var runtimeMounted = document.documentElement.getAttribute('data-cowok-motion-js') === '1';
      if (group && runtimeMounted) {{
        var siblingTransitioned = obs.some(function(prev) {{
          return prev.transitioned && prev.groupEl === group;
        }});
        var siblingCount = group.querySelectorAll(el.hasAttribute('data-cowok-tab') ? '[data-cowok-tab]' : '[data-cowok-billing]').length;
        if (siblingTransitioned || siblingCount <= 1) {{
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
      groupEl: (el.closest && (el.closest('[data-cowok-motion="tabs"]') || el.closest('[data-cowok-motion="pricing-toggle"]'))) || null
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

/// Wire-compatible projection of `CompiledProjectSpecContract` deserialized from
/// `VisualQcEvalInput.constraints_json` for Layer-2 Dynamic QC (`R31..R36`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecCompiledQcContract {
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

fn html_contains_raw_inline_hex(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("style=") {
        let start = cursor + rel + 6;
        let quote = bytes.get(start).copied().unwrap_or(b'"');
        if quote == b'"' || quote == b'\'' {
            if let Some(end_rel) = lower[start + 1..].find(quote as char) {
                let style_body = &lower[start + 1..start + 1 + end_rel];
                if let Some(hash_idx) = style_body.find('#') {
                    let tail = &style_body[hash_idx + 1..];
                    let hex_len = tail.bytes().take_while(|b| b.is_ascii_hexdigit()).count();
                    if hex_len == 3 || hex_len == 6 || hex_len == 8 {
                        return true;
                    }
                }
                cursor = start + 1 + end_rel + 1;
                continue;
            }
        }
        cursor = start + 1;
    }
    false
}

fn html_contains_tailwind_utility_classes(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    for pat in [
        "class=\"bg-",
        "class=\"text-",
        "class=\"flex ",
        " bg-slate-",
        " text-gray-",
        " px-4 ",
        " py-2 ",
        " dark:",
    ] {
        if lower.contains(pat) {
            return true;
        }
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

    // R33: Typography & Component Registry Parity (04_DESIGN_TOKENS.md + 07_COMPONENT_REGISTRY.md)
    let r33_prov = rule_provenance(contract, "R33");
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

    // R35: Interaction State & Multi-FX Contract (08_INTERACTION_STATES.md + V42)
    let r35_prov = rule_provenance(contract, "R35");
    let missing_fx: Vec<&String> = contract
        .interaction_contract
        .registered_fx_kinds
        .iter()
        .filter(|fx| !lower.contains(&fx.to_ascii_lowercase()))
        .collect();
    if !missing_fx.is_empty() && !contract.interaction_contract.registered_fx_kinds.is_empty() {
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

    // R36: View-State & FE Data Contract Parity (08_INTERACTION_STATES.md + 06_DATA_CONTRACT.md)
    let r36_prov = rule_provenance(contract, "R36");
    let mut required_states: Vec<String> = Vec::new();
    let mut seen_states: HashSet<String> = HashSet::new();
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
    if state_lower == "loading"
        && (lower.contains("role=\"status\"")
            || lower.contains("role='status'")
            || lower.contains("aria-busy=\"true\"")
            || lower.contains("aria-busy='true'"))
    {
        return true;
    }
    false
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
    if ff_id_values.iter().any(|v| v.contains(field_lower)) {
        return true;
    }
    false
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

        if cdp_ready && input.geometry_nodes.is_empty() && !input.html.trim().is_empty() {
            if let Some(ref bin) = chrome_bin_opt {
                let mut capture_vps = vec![*viewports.first().unwrap_or(&1440)];
                if let Some(&mobile_vp) = viewports.iter().find(|&&v| v <= 480) {
                    if !capture_vps.contains(&mobile_vp) {
                        capture_vps.push(mobile_vp);
                    }
                }
                for vp in capture_vps {
                    if let Ok(captured) = capture_dom_geometry_with_chromium(bin, &input.html, vp) {
                        if !captured.is_empty() {
                            browser_geometry_captured = true;
                            issues.extend(evaluate_geometry_rules(
                                &captured,
                                input.target_kind,
                                vp,
                            ));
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

        let primary_vp = *viewports.first().unwrap_or(&1440);
        for (idx, defect) in interactive_qc.defects.iter().enumerate() {
            let rule_id = match defect.code {
                InteractiveControlDefectCode::DeadInteractiveControl => {
                    "R27_DEAD_INTERACTIVE_CONTROL"
                }
                InteractiveControlDefectCode::UnpairedTarget => "R28_UNPAIRED_INTERACTIVE_TARGET",
                InteractiveControlDefectCode::MissingReducedMotionA11y => {
                    "R29_MISSING_REDUCED_MOTION_A11Y"
                }
            };
            issues.push(QcIssue {
                id: format!("iqc-{primary_vp}-{idx}"),
                rule_id: rule_id.into(),
                category: "interactive".into(),
                severity: QcSeverity::P0,
                message: format!(
                    "{:?} on '{}' ({}): {}",
                    defect.code, defect.selector, defect.control_kind, defect.remediation_hint
                ),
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
            || interactive_qc.probe_status == DomProbeStatus::FailedDeadControl;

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

/// Captures real DOM bounding-box and computed-style geometry via headless Chromium (`--dump-dom`).
pub fn capture_dom_geometry_with_chromium(
    chrome_bin: &str,
    html: &str,
    viewport_width: u32,
) -> Result<Vec<DomGeometryNode>, String> {
    if !Path::new(chrome_bin).exists() {
        return Err(format!(
            "CHROMIUM_LAUNCH_FAILED: Binary not found at {chrome_bin}"
        ));
    }
    let measure_script = format!(
        r##"<script>
(function(){{
  try {{
    var targetVp = {vp};
    if (document.documentElement && window.innerWidth > targetVp) {{
      document.documentElement.style.width = targetVp + 'px';
      document.documentElement.style.maxWidth = targetVp + 'px';
    }}
    function rgbToHex(val) {{
      if (!val) return null;
      var m = String(val).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?/i);
      if (!m) return null;
      if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
      var h = function(n){{ var s = Math.max(0, Math.min(255, parseInt(n, 10) || 0)).toString(16); return s.length < 2 ? '0' + s : s; }};
      return ('#' + h(m[1]) + h(m[2]) + h(m[3])).toUpperCase();
    }}
    var els = document.querySelectorAll('[data-ff-id],header,nav,main,section,article,aside,footer,h1,h2,h3,p,a,button,input,select,textarea,table,.app-shell,.table-container');
    var nodes = [];
    function resolveEffectiveBgHex(el) {{
      var cur = el;
      while (cur && cur.nodeType === 1) {{
        var bg = rgbToHex(window.getComputedStyle(cur).backgroundColor);
        if (bg) return bg;
        cur = cur.parentElement;
      }}
      return '#FFFFFF';
    }}
    var limit = Math.min(els.length, 140);
    for (var i = 0; i < limit; i++) {{
      var el = els[i];
      var st = window.getComputedStyle(el);
      var rect = el.getBoundingClientRect();
      var visible = st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') > 0 && rect.width > 0 && rect.height > 0;
      var tag = el.tagName.toLowerCase();
      var ffId = el.getAttribute('data-ff-id') || el.id || (tag + '-' + i);
      var z = parseInt(st.zIndex, 10);
      var fs = parseFloat(st.fontSize || '16') || 16;
      var lhRaw = parseFloat(st.lineHeight || '');
      var lhRatio = isFinite(lhRaw) && fs > 0 ? Math.max(0.8, lhRaw / fs) : 1.5;
      var br = parseFloat(st.borderRadius || '0');
      var isInteractive = /^(a|button|input|select|textarea)$/i.test(tag) || el.getAttribute('role') === 'button' || el.hasAttribute('tabindex');
      var txt = (el.textContent || '').trim();
      var hasAria = Boolean(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || txt.length > 0);
      var effFg = rgbToHex(st.color);
      var effBg = resolveEffectiveBgHex(el);
      nodes.push({{
        ffId: ffId,
        tag: tag,
        role: el.getAttribute('role'),
        bbox: {{ x: rect.left, y: rect.top, width: rect.width, height: rect.height }},
        zIndex: isFinite(z) ? z : 0,
        scrollWidth: el.scrollWidth || rect.width,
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
        hasFocusRing: st.outlineStyle !== 'none'
      }});
      if (visible && targetVp <= 480 && (st.overflowX === 'hidden' || st.overflow === 'hidden')) {{
        var maxChildRight = rect.right;
        var children = el.querySelectorAll('table,div,section,article,p,span,button,td,th');
        for (var ci = 0; ci < Math.min(children.length, 48); ci++) {{
          var cr = children[ci].getBoundingClientRect();
          if (cr.right > maxChildRight + 2) maxChildRight = cr.right;
        }}
        if (maxChildRight > rect.right + 2 || (el.scrollWidth > (el.clientWidth || rect.width) + 2)) {{
          nodes.push({{
            ffId: ffId + '-clip-trap',
            tag: tag,
            role: 'r39-clip-trap',
            bbox: {{ x: rect.left, y: rect.top, width: rect.width, height: rect.height }},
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
          }});
        }}
      }}
      if (visible && tag === 'a' && effFg === '#0000EE') {{
        nodes.push({{
          ffId: ffId + '-unstyled-link',
          tag: 'a',
          role: 'r40-unstyled-link',
          bbox: {{ x: rect.left, y: rect.top, width: rect.width, height: rect.height }},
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
        }});
      }}
      if (visible && (tag === 'button' || el.classList.contains('btn') || el.classList.contains('status-tag')) && txt.length > 0 && txt.length <= 30) {{
        var wrapped = false;
        try {{
          var rng = document.createRange();
          rng.selectNodeContents(el);
          if (rng.getClientRects().length > 1) wrapped = true;
        }} catch (e) {{}}
        var lhPx = isFinite(lhRaw) ? lhRaw : fs * 1.4;
        if (rect.height > lhPx * 1.85) wrapped = true;
        if (wrapped) {{
          nodes.push({{
            ffId: ffId + '-wrapped',
            tag: tag,
            role: 'r42-wrapped-control',
            bbox: {{ x: rect.left, y: rect.top, width: rect.width, height: rect.height }},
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
          }});
        }}
      }}
      if (visible && (tag === 'a' || tag === 'button') && el.closest('header,nav') && rect.right > targetVp + 1) {{
        nodes.push({{
          ffId: ffId + '-hdr-clip',
          tag: tag,
          role: 'r42-header-clip',
          bbox: {{ x: rect.left, y: rect.top, width: rect.width, height: rect.height }},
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
        }});
      }}
    }}
    document.querySelectorAll('svg').forEach(function(svgEl, si){{
      var rects = Array.prototype.slice.call(svgEl.querySelectorAll('rect'));
      svgEl.querySelectorAll('text').forEach(function(txtEl, ti){{
        try {{
          var tb = txtEl.getBBox();
          for (var ri = rects.length - 1; ri >= 0; ri--) {{
            var rb = rects[ri].getBBox();
            if (tb.x >= rb.x - 4 && tb.x <= rb.x + rb.width + 4 && tb.y >= rb.y - 4 && tb.y <= rb.y + rb.height + 12) {{
              if (tb.x + tb.width > rb.x + rb.width - 4 || tb.x < rb.x + 2) {{
                nodes.push({{
                  ffId: 'svg-' + si + '-text-' + ti,
                  tag: 'svg',
                  role: 'r44-svg-text-overflow',
                  bbox: {{ x: tb.x, y: tb.y, width: tb.width, height: tb.height }},
                  zIndex: 0, scrollWidth: tb.width, clientWidth: rb.width,
                  scrollHeight: tb.height, clientHeight: rb.height,
                  fontSizePx: 12, lineHeightRatio: 1.2,
                  fgHex: null, bgHex: null, borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
                  isInteractive: false, isVisible: true, pointerEventsNone: false,
                  textLen: (txtEl.textContent || '').trim().length, hasAriaLabel: true, hasFocusRing: true
                }});
              }}
              break;
            }}
          }}
        }} catch (e) {{}}
      }});
    }});
    if (document.documentElement && document.documentElement.scrollHeight > 2000) {{
      var hasSticky = Array.prototype.slice.call(document.querySelectorAll('header,nav')).some(function(h){{
        var p = window.getComputedStyle(h).position;
        return p === 'sticky' || p === 'fixed';
      }});
      if (!hasSticky) {{
        nodes.push({{
          ffId: 'landing-sticky-nav', tag: 'header', role: 'r45-missing-sticky-nav',
          bbox: {{ x: 0, y: 0, width: targetVp, height: 48 }},
          zIndex: 0, scrollWidth: targetVp, clientWidth: targetVp, scrollHeight: 48, clientHeight: 48,
          fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null,
          borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
          isInteractive: false, isVisible: true, pointerEventsNone: false, textLen: 0, hasAriaLabel: true, hasFocusRing: true
        }});
      }}
      var hasBackTop = Boolean(document.querySelector('[href="#top"], .back-to-top, [data-back-to-top]')) ||
        Array.prototype.slice.call(document.querySelectorAll('a,button')).some(function(b){{
          var lbl = ((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')).toLowerCase();
          return /back[- ]?to[- ]?top|lên đầu/.test(lbl);
        }});
      if (!hasBackTop) {{
        nodes.push({{
          ffId: 'landing-back-to-top', tag: 'button', role: 'r45-missing-back-to-top',
          bbox: {{ x: 0, y: 0, width: 48, height: 48 }},
          zIndex: 0, scrollWidth: 48, clientWidth: 48, scrollHeight: 48, clientHeight: 48,
          fontSizePx: 16, lineHeightRatio: 1.5, fgHex: null, bgHex: null,
          borderRadiusPx: null, parentRadiusPx: null, parentPaddingPx: null,
          isInteractive: false, isVisible: true, pointerEventsNone: false, textLen: 0, hasAriaLabel: true, hasFocusRing: true
        }});
      }}
    }}
    var out = document.createElement('script');
    out.id = 'cowok-geom-output';
    out.type = 'application/json';
    out.textContent = JSON.stringify(nodes).replace(/<\//g, '<\\/');
    document.body.appendChild(out);
  }} catch (e) {{}}
}})();
</script>"##,
        vp = viewport_width.max(320)
    );

    let base_html = strip_csp_meta_tags_for_probe(html);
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

    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let tmp_dir = std::env::temp_dir();
    let html_path = tmp_dir.join(format!("cowok_geom_probe_{pid}_{nonce}.html"));
    let prof_dir = tmp_dir.join(format!("cowok_geom_probe_prof_{pid}_{nonce}"));
    std::fs::write(&html_path, wrapped_html.as_bytes())
        .map_err(|e| format!("CHROMIUM_LAUNCH_FAILED: Failed to stage geometry HTML: {e}"))?;

    let file_url = format!("file://{}", html_path.to_string_lossy());
    let prof_arg = format!("--user-data-dir={}", prof_dir.to_string_lossy());
    let win_arg = format!("--window-size={},900", viewport_width.max(320));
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
}
