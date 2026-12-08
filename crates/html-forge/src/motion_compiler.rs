// @story 17.4
// @implements AC-02, AC-05 (Deterministic Motion Compiler: Spring ODE, CSS linear(), hashRand, Park-Miller LCG, M0..M5 Choreography & Reduced Motion)
//! Compiles parametric FX overrides and `M0..M5` scene choreography stages into
//! deterministic, zero-CDN, GPU-composited CSS and lightweight native runtime scripts.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::fx_catalog_manifest::build_fx_catalog_manifest;

const PARK_MILLER_MUL: u64 = 48_271;
const PARK_MILLER_MOD: u64 = 2_147_483_647;
const DEFAULT_SPRING_DURATION_S: f64 = 0.72;
const DEFAULT_LINEAR_STEPS: usize = 24;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpringParams {
    pub stiffness: f64,
    pub damping: f64,
    pub mass: f64,
}

impl Default for SpringParams {
    fn default() -> Self {
        Self {
            stiffness: 240.0,
            damping: 24.0,
            mass: 1.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionStageSpec {
    pub stage_id: String,
    pub trigger: String,
    pub target_selector: String,
    pub duration_ms: u32,
    pub delay_ms: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParametricFxOverride {
    pub preset_id: String,
    #[serde(default)]
    pub over: BTreeMap<String, f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionCompileRequest {
    pub project_id: String,
    pub surface: String,
    #[serde(default)]
    pub reduced_motion: bool,
    #[serde(default = "default_seed")]
    pub seed: u64,
    #[serde(default)]
    pub spring_preset: Option<SpringParams>,
    #[serde(default)]
    pub timeline_stages: Vec<MotionStageSpec>,
    #[serde(default)]
    pub element_overrides: Vec<ParametricFxOverride>,
}

fn default_seed() -> u64 {
    7
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionCompileResponse {
    pub css_variables_block: String,
    pub linear_easing_css: String,
    pub waapi_or_raf_runtime: String,
    pub reduced_motion_css: String,
    pub warnings: Vec<String>,
}

/// Deterministic 32-bit integer hash returning a uniform value in `[0.0, 1.0]`.
pub fn hash_rand(a: u32, b: u32) -> f64 {
    let mut h = a.wrapping_add(0x9e37_79b9).wrapping_mul(0x85eb_ca6b)
        ^ b.wrapping_add(0x27d4_eb2f).wrapping_mul(0xc2b2_ae35);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
    let out = h ^ (h >> 15);
    (out as f64) / (u32::MAX as f64)
}

/// Deterministic Park-Miller LCG permutation (`seed` mapped to `1..=MOD-1`).
pub fn park_miller_lcg_order(n: usize, seed: u64) -> Vec<usize> {
    if n == 0 {
        return Vec::new();
    }
    let mut order: Vec<usize> = (0..n).collect();
    let mixed = seed ^ seed.wrapping_shr(31);
    let mut state = (mixed % (PARK_MILLER_MOD - 1)) + 1;
    for i in (1..n).rev() {
        state = (state * PARK_MILLER_MUL) % PARK_MILLER_MOD;
        let j = (state as usize) % (i + 1);
        order.swap(i, j);
    }
    order
}

/// Solves a damped harmonic oscillator via semi-implicit Euler integration and formats CSS `linear(...)`.
pub fn spring_ease_samples(params: &SpringParams, steps: usize) -> String {
    let n = steps.clamp(8, 64);
    let k = if params.stiffness.is_finite() {
        params.stiffness.clamp(40.0, 900.0)
    } else {
        240.0
    };
    let c = if params.damping.is_finite() {
        params.damping.clamp(4.0, 90.0)
    } else {
        24.0
    };
    let m = if params.mass.is_finite() {
        params.mass.clamp(0.2, 5.0)
    } else {
        1.0
    };

    let substeps = 12usize;
    let total_dt = DEFAULT_SPRING_DURATION_S / (n as f64);
    let h = total_dt / (substeps as f64);
    let mut x = 0.0_f64;
    let mut v = 0.0_f64;
    let mut samples = Vec::with_capacity(n + 1);
    samples.push("0".to_string());

    for step in 1..n {
        let _ = step;
        for _ in 0..substeps {
            let accel = (k * (1.0 - x) - c * v) / m;
            v += accel * h;
            x += v * h;
        }
        samples.push(format!("{x:.4}"));
    }
    samples.push("1".to_string());
    format!("linear({})", samples.join(", "))
}

fn sample_cubic_bezier_component(t: f64, p1: f64, p2: f64) -> f64 {
    let inv = 1.0 - t;
    3.0 * inv * inv * t * p1 + 3.0 * inv * t * t * p2 + t * t * t
}

fn sample_cubic_bezier_slope(t: f64, p1: f64, p2: f64) -> f64 {
    let inv = 1.0 - t;
    3.0 * inv * inv * p1 + 6.0 * inv * t * (p2 - p1) + 3.0 * t * t * (1.0 - p2)
}

/// Solves CSS cubic-bezier `(x1, y1, x2, y2)` via Newton-Raphson and emits CSS `linear(...)`.
pub fn cubic_bezier_linear_css(x1: f64, y1: f64, x2: f64, y2: f64, steps: usize) -> String {
    let n = steps.clamp(8, 64);
    let cx1 = if x1.is_finite() {
        x1.clamp(0.0, 1.0)
    } else {
        0.16
    };
    let cy1 = if y1.is_finite() {
        y1.clamp(-2.0, 2.0)
    } else {
        1.0
    };
    let cx2 = if x2.is_finite() {
        x2.clamp(0.0, 1.0)
    } else {
        0.3
    };
    let cy2 = if y2.is_finite() {
        y2.clamp(-2.0, 2.0)
    } else {
        1.0
    };
    let mut samples = Vec::with_capacity(n + 1);
    samples.push("0".to_string());
    for i in 1..n {
        let target_x = (i as f64) / (n as f64);
        let mut t = target_x;
        for _ in 0..6 {
            let err = sample_cubic_bezier_component(t, cx1, cx2) - target_x;
            if err.abs() < 1e-5 {
                break;
            }
            let slope = sample_cubic_bezier_slope(t, cx1, cx2);
            if slope.abs() < 1e-5 {
                break;
            }
            t = (t - err / slope).clamp(0.0, 1.0);
        }
        let y = sample_cubic_bezier_component(t, cy1, cy2);
        samples.push(format!("{y:.4}"));
    }
    samples.push("1".to_string());
    format!("linear({})", samples.join(", "))
}

fn normalize_surface(surface: &str) -> Result<&'static str, String> {
    match surface.trim().to_ascii_lowercase().as_str() {
        "website" => Ok("website"),
        "fe-app" | "app" => Ok("fe-app"),
        "slide-deck" | "deck" | "slide" => Ok("slide-deck"),
        other => Err(format!(
            "Unsupported surface '{other}' for motion compilation"
        )),
    }
}

fn validate_stage_selector(selector: &str) -> Result<String, String> {
    let trimmed = selector.trim();
    if trimmed.is_empty() || trimmed.len() > 120 {
        return Err("timeline stage targetSelector must be 1..=120 chars".to_string());
    }
    let allowed = trimmed.chars().all(|c| {
        c.is_ascii_alphanumeric()
            || matches!(
                c,
                '.' | '#' | '_' | '-' | '[' | ']' | '=' | '"' | '\'' | ' ' | ':' | '*' | '>'
            )
    });
    if !allowed {
        return Err(format!("Unsafe timeline selector '{trimmed}'"));
    }
    Ok(trimmed.to_string())
}

fn validate_and_emit_css_vars(
    overrides: &[ParametricFxOverride],
) -> Result<(String, Vec<String>), String> {
    let manifest = build_fx_catalog_manifest();
    let warnings = Vec::new();
    let mut decls = Vec::new();

    for ov in overrides {
        let trimmed_id = ov.preset_id.trim();
        let Some(item) = manifest.iter().find(|m| m.id == trimmed_id) else {
            return Err(format!("Unknown FX presetId '{trimmed_id}'"));
        };
        if ov.over.len() > 16 {
            return Err(format!("Too many parameter overrides for '{trimmed_id}'"));
        }
        for (key, val) in &ov.over {
            if !val.is_finite() {
                return Err(format!(
                    "Non-finite override value for '{trimmed_id}.{key}'"
                ));
            }
            let Some(spec) = item.param_specs.iter().find(|s| s.key == *key) else {
                return Err(format!("Unknown parameter key '{key}' for '{trimmed_id}'"));
            };
            if *val < spec.min || *val > spec.max {
                return Err(format!(
                    "Override '{trimmed_id}.{key}' value {val} out of bounds [{}, {}]",
                    spec.min, spec.max
                ));
            }
            decls.push(format!("{}:{}{};", spec.css_var, val, spec.unit));
        }
    }
    Ok((format!(":root{{{}}}", decls.join("")), warnings))
}

/// Compiles parametric FX overrides and `M0..M5` stages into offline deterministic runtime assets.
pub fn compile_motion_bundle(req: &MotionCompileRequest) -> Result<MotionCompileResponse, String> {
    if req.project_id.trim().is_empty() || req.project_id.len() > 128 {
        return Err("projectId must be 1..=128 chars".to_string());
    }
    if req.timeline_stages.len() > 32 {
        return Err("timelineStages exceeds max 32 stages".to_string());
    }
    let surface = normalize_surface(&req.surface)?;
    let (mut css_variables_block, mut warnings) =
        validate_and_emit_css_vars(&req.element_overrides)?;

    let mut compiled_stages = Vec::with_capacity(req.timeline_stages.len());
    for stage in &req.timeline_stages {
        let stage_id = stage.stage_id.trim();
        if stage_id.is_empty()
            || stage_id.len() > 32
            || !stage_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(format!("Invalid stageId '{}'", stage.stage_id));
        }
        let sel = validate_stage_selector(&stage.target_selector)?;
        let dur = stage.duration_ms.min(60_000);
        let delay = stage.delay_ms.min(60_000);
        css_variables_block.push_str(&format!(
            "{sel}{{--cowok-fx-dur:{dur}ms;--cowok-fx-delay:{delay}ms;}}"
        ));
        compiled_stages.push(serde_json::json!({
            "stageId": stage_id,
            "trigger": stage.trigger.trim(),
            "targetSelector": sel,
            "durationMs": dur,
            "delayMs": delay,
        }));
    }

    let linear_easing_css = match &req.spring_preset {
        Some(sp) => spring_ease_samples(sp, DEFAULT_LINEAR_STEPS),
        None => cubic_bezier_linear_css(0.16, 1.0, 0.3, 1.0, DEFAULT_LINEAR_STEPS),
    };

    let effective_seed = req.seed.max(1);
    let tile_order = park_miller_lcg_order(24, effective_seed);
    let tile_json = serde_json::to_string(&tile_order).unwrap_or_else(|_| "[]".to_string());
    let stages_json = serde_json::to_string(&compiled_stages).unwrap_or_else(|_| "[]".to_string());
    let sample_jitter = hash_rand(effective_seed as u32, ((effective_seed >> 32) as u32) ^ 7);
    if req.reduced_motion {
        warnings.push("Reduced motion pre-emulated at compile time".to_string());
    }

    let reduced_init = if req.reduced_motion {
        "true"
    } else {
        "typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches"
    };
    let waapi_or_raf_runtime = format!(
        "(function(){{var S={seed},T={tile_json},G={stages_json},J={sample_jitter:.4},R={reduced_init};function clearRoot(el){{if(el){{el.style.filter='none';el.style.willChange='auto';}}}}function wipeHalfRes(c,cb){{if(!c)return;var ctx=c.getContext('2d');if(!ctx)return;var hasF='filter' in CanvasRenderingContext2D.prototype;var ow=Math.max(1,Math.round(c.width*0.5)),oh=Math.max(1,Math.round(c.height*0.5));if(hasF)ctx.filter='blur(6px)';ctx.globalCompositeOperation='destination-out';if(cb)cb(ctx,ow,oh);ctx.globalCompositeOperation='source-over';}}var raf=0;function tick(){{raf=0;var h=Math.max(1,document.documentElement.scrollHeight-innerHeight);var p=Math.min(1,Math.max(0,scrollY/h));document.documentElement.style.setProperty('--cowok-scroll-progress',p.toFixed(4));}}if(!R&&'{surface}'!=='slide-deck'){{addEventListener('scroll',function(){{if(!raf)raf=requestAnimationFrame(tick);}},{{passive:true}});}}window.__cowokMotionRuntime={{seed:S,tiles:T,stages:G,jitter:J,reduced:R,linearEase:{ease_json},clearBackdropRoot:clearRoot,wipeHalfRes:wipeHalfRes}};}})();",
        seed = effective_seed,
        ease_json = serde_json::to_string(&linear_easing_css).unwrap_or_else(|_| "\"ease\"".to_string()),
    );

    let reduced_motion_css = if req.reduced_motion {
        "[data-cowok-motion],[data-reveal],[data-cowok-fx]{animation:none!important;transition:none!important;transform:none!important;filter:none!important;will-change:auto!important;opacity:1!important}".to_string()
    } else {
        "@media (prefers-reduced-motion:reduce){[data-cowok-motion],[data-reveal],[data-cowok-fx]{animation:none!important;transition:none!important;transform:none!important;filter:none!important;will-change:auto!important;opacity:1!important}}".to_string()
    };

    Ok(MotionCompileResponse {
        css_variables_block,
        linear_easing_css,
        waapi_or_raf_runtime,
        reduced_motion_css,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spring_bezier_and_lcg_are_strictly_deterministic() {
        let sp = SpringParams::default();
        let a = spring_ease_samples(&sp, 16);
        let b = spring_ease_samples(&sp, 16);
        assert_eq!(a, b);
        assert!(a.starts_with("linear(0, ") && a.ends_with(", 1)"));

        let cb = cubic_bezier_linear_css(0.16, 1.0, 0.3, 1.0, 16);
        assert!(cb.starts_with("linear(0, ") && cb.ends_with(", 1)"));

        let ord1 = park_miller_lcg_order(16, 7);
        let ord2 = park_miller_lcg_order(16, 7);
        assert_eq!(ord1, ord2);
        let mut sorted = ord1.clone();
        sorted.sort_unstable();
        assert_eq!(sorted, (0..16).collect::<Vec<_>>());

        let r = hash_rand(3, 7);
        assert!((0.0..=1.0).contains(&r));
        assert_eq!(r, hash_rand(3, 7));
    }

    #[test]
    fn compile_motion_bundle_enforces_bounds_reduced_motion_and_zero_cdn() {
        let mut over = BTreeMap::new();
        over.insert("k".to_string(), 0.75);
        let req = MotionCompileRequest {
            project_id: "proj-17-4".to_string(),
            surface: "website".to_string(),
            reduced_motion: true,
            seed: 7,
            spring_preset: Some(SpringParams::default()),
            timeline_stages: vec![MotionStageSpec {
                stage_id: "M1".to_string(),
                trigger: "load".to_string(),
                target_selector: "[data-ff-id='hero-h1']".to_string(),
                duration_ms: 650,
                delay_ms: 0,
            }],
            element_overrides: vec![ParametricFxOverride {
                preset_id: "text-char-blur-reveal".to_string(),
                over,
            }],
        };

        let res = compile_motion_bundle(&req).expect("valid parametric compile must pass");
        assert!(res
            .css_variables_block
            .contains("--cowok-fx-intensity:0.75;"));
        assert!(res.reduced_motion_css.contains("filter:none!important"));
        assert!(res.reduced_motion_css.contains("opacity:1!important"));
        assert!(!res.waapi_or_raf_runtime.contains("https://"));
        assert!(res.waapi_or_raf_runtime.contains("clearRoot"));
        assert!(res.waapi_or_raf_runtime.contains("destination-out"));

        let mut bad = BTreeMap::new();
        bad.insert("k".to_string(), 99.0);
        let bad_req = MotionCompileRequest {
            element_overrides: vec![ParametricFxOverride {
                preset_id: "text-char-blur-reveal".to_string(),
                over: bad,
            }],
            ..req
        };
        assert!(compile_motion_bundle(&bad_req).is_err());
    }

    #[test]
    fn p1_a12_zero_seed_uses_same_effective_seed_in_rust_and_js() {
        let req = MotionCompileRequest {
            project_id: "proj-p1-a12".to_string(),
            surface: "website".to_string(),
            reduced_motion: false,
            seed: 0,
            spring_preset: None,
            timeline_stages: Vec::new(),
            element_overrides: Vec::new(),
        };
        let res = compile_motion_bundle(&req).expect("seed 0 compiles cleanly");
        let expected_tiles = serde_json::to_string(&park_miller_lcg_order(24, 1)).unwrap();
        let expected_jitter = format!("{:.4}", hash_rand(1, 7));
        assert!(
            res.waapi_or_raf_runtime.contains("var S=1,"),
            "JS runtime must emit effective_seed 1: {}",
            res.waapi_or_raf_runtime
        );
        assert!(
            res.waapi_or_raf_runtime
                .contains(&format!("T={expected_tiles},")),
            "Rust tiles must match effective_seed 1: {}",
            res.waapi_or_raf_runtime
        );
        assert!(
            res.waapi_or_raf_runtime
                .contains(&format!("J={expected_jitter},")),
            "Rust jitter must match effective_seed 1: {}",
            res.waapi_or_raf_runtime
        );
    }
}
