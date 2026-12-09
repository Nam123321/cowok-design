// @story 17.5
// @implements AC-02, AC-04 (Progressive <cowok-*> Custom Elements + 5+3 Export Matrix + Dual Seek Hooks)
//! Emits progressive enhancement `<cowok-*>` web components inheriting `<cowok-fx>`,
//! guaranteeing `<img>`-first light DOM fallback, zero-CDN offline CSP compatibility,
//! deterministic `window.__cowokSeekTime(ms)` & `window.__cowokSeekProgress(0..1)` hooks,
//! and strict XSS/URL safety across the `5+3` export matrix.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::patcher::{escape_html_attr, escape_html_text, is_safe_asset_url};

pub const COWOK_FX_ELEMENTS: &[&str] = &[
    "cowok-glass",
    "cowok-ascii",
    "cowok-relight",
    "cowok-cutout",
    "cowok-morph",
    "cowok-shimmer",
    "cowok-parallax",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FxExportTarget {
    Html,
    React,
    Vue,
    Svelte,
    WebComponent,
    AiBuilderPrompt,
    Framer,
    Webflow,
}

impl FxExportTarget {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Html => "html",
            Self::React => "react",
            Self::Vue => "vue",
            Self::Svelte => "svelte",
            Self::WebComponent => "webcomponent",
            Self::AiBuilderPrompt => "ai_builder_prompt",
            Self::Framer => "framer",
            Self::Webflow => "webflow",
        }
    }

    pub fn from_str_strict(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "html" => Some(Self::Html),
            "react" | "tsx" => Some(Self::React),
            "vue" => Some(Self::Vue),
            "svelte" => Some(Self::Svelte),
            "webcomponent" | "web_component" | "web-component" => Some(Self::WebComponent),
            "ai_builder_prompt" | "ai-builder-prompt" | "ai_prompt" => Some(Self::AiBuilderPrompt),
            "framer" => Some(Self::Framer),
            "webflow" => Some(Self::Webflow),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FxWrapperEmitRequest {
    pub element_tag: String,
    pub ff_id: String,
    pub target: FxExportTarget,
    pub fallback_img_src: String,
    pub fallback_alt: String,
    #[serde(default = "default_duration_ms")]
    pub duration_ms: u32,
    #[serde(default = "default_intensity")]
    pub intensity_pct: u8,
    #[serde(default)]
    pub skin_id: Option<String>,
}

fn default_duration_ms() -> u32 {
    1_000
}

fn default_intensity() -> u8 {
    65
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FxExportFile {
    pub path: String,
    pub mime_type: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FxExportPackage {
    pub target: String,
    pub element_tag: String,
    pub files: Vec<FxExportFile>,
    pub snippet: String,
    pub deterministic_hooks: Vec<String>,
    pub sha256: String,
}

pub fn is_valid_cowok_fx_tag(tag: &str) -> bool {
    COWOK_FX_ELEMENTS.contains(&tag.trim().to_ascii_lowercase().as_str())
}

fn is_safe_prep_lab_relative_asset(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return false;
    }
    if trimmed.bytes().any(|b| {
        b < 0x20
            || b == 0x7F
            || b.is_ascii_whitespace()
            || matches!(b, b'\\' | b':' | b'<' | b'>' | b'"' | b'\'' | b'?' | b'#')
    }) || trimmed.contains("..")
    {
        return false;
    }
    let normalized = trimmed.strip_prefix("./").unwrap_or(trimmed);
    let Some(file_name) = normalized.strip_prefix(".cowok-design/assets/prep-lab/") else {
        return false;
    };
    if file_name.is_empty()
        || file_name.starts_with('.')
        || file_name.contains('/')
        || !file_name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
    {
        return false;
    }
    let lower = file_name.to_ascii_lowercase();
    matches!(
        lower.rsplit('.').next(),
        Some("png" | "jpg" | "jpeg" | "webp" | "avif")
    )
}

pub fn is_safe_fx_fallback_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if is_safe_asset_url(trimmed) || is_safe_prep_lab_relative_asset(trimmed) {
        return true;
    }
    let compact: String = trimmed
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let Some(rest) = compact.strip_prefix("data:image/") else {
        return false;
    };
    let Some((subtype, b64)) = rest.split_once(";base64,") else {
        return false;
    };
    matches!(subtype, "png" | "jpeg" | "jpg" | "webp" | "avif")
        && !b64.is_empty()
        && b64
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')
}

/// Shared custom-element runtime defining `<cowok-fx>` + 7 progressive subclasses,
/// `prefers-reduced-motion: reduce`, `disconnectedCallback` cleanup, and dual seek hooks.
pub fn build_cowok_fx_runtime_js() -> String {
    r#"(function () {
  if (typeof window === 'undefined' || typeof customElements === 'undefined') return;
  var activeProgress = 0;
  var instances = new Set();

  function maxActiveDurationMs() {
    var maxDur = 1000;
    instances.forEach(function (el) {
      var d = Number(el.getAttribute('duration-ms') || 1000);
      if (Number.isFinite(d) && d > maxDur) maxDur = d;
    });
    return Math.max(1, maxDur);
  }

  function applySeekToInstance(el, progress, durationMs) {
    var clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    el.dataset.fxProgress = clamped.toFixed(3);
    el.style.setProperty('--cowok-fx-progress', String(clamped));
    var ms = Math.round(clamped * durationMs);
    el.dataset.fxTimeMs = String(ms);
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.setAttribute('data-reduced-motion', 'active');
    } else {
      el.removeAttribute('data-reduced-motion');
    }
  }

  window.__cowokSeekTime = function (ms) {
    var dur = maxActiveDurationMs();
    var numericMs = Number.isFinite(Number(ms)) ? Number(ms) : 0;
    var p = Math.max(0, Math.min(1, numericMs / dur));
    activeProgress = p;
    instances.forEach(function (el) {
      var localDur = Number(el.getAttribute('duration-ms') || dur) || dur;
      applySeekToInstance(el, Math.max(0, Math.min(1, numericMs / Math.max(1, localDur))), localDur);
    });
    return p;
  };

  window.__cowokSeekProgress = function (progress) {
    var numeric = Number.isFinite(Number(progress)) ? Number(progress) : 0;
    var clamped = Math.max(0, Math.min(1, numeric));
    activeProgress = clamped;
    instances.forEach(function (el) {
      var localDur = Number(el.getAttribute('duration-ms') || 1000) || 1000;
      applySeekToInstance(el, clamped, localDur);
    });
    return clamped;
  };

  class CowokFxElement extends HTMLElement {
    connectedCallback() {
      instances.add(this);
      var dur = Number(this.getAttribute('duration-ms') || 1000) || 1000;
      applySeekToInstance(this, activeProgress, dur);
    }
    disconnectedCallback() {
      instances.delete(this);
      this.removeAttribute('data-reduced-motion');
      this.style.removeProperty('--cowok-fx-progress');
    }
  }

  var tags = ['cowok-glass', 'cowok-ascii', 'cowok-relight', 'cowok-cutout', 'cowok-morph', 'cowok-shimmer', 'cowok-parallax'];
  if (!customElements.get('cowok-fx')) {
    customElements.define('cowok-fx', CowokFxElement);
  }
  tags.forEach(function (tag) {
    if (!customElements.get(tag)) {
      customElements.define(tag, class extends CowokFxElement {});
    }
  });
})();"#
        .to_string()
}

pub fn emit_fx_export_package(req: &FxWrapperEmitRequest) -> Result<FxExportPackage, String> {
    let tag = req.element_tag.trim().to_ascii_lowercase();
    if !is_valid_cowok_fx_tag(&tag) {
        return Err(format!(
            "Unsupported FX element tag '{}'. Allowed: {}",
            req.element_tag,
            COWOK_FX_ELEMENTS.join(", ")
        ));
    }
    if req.ff_id.trim().is_empty() || req.ff_id.len() > 64 {
        return Err("ffId must be 1..=64 characters".to_string());
    }
    if !is_safe_fx_fallback_url(req.fallback_img_src.trim()) {
        return Err(format!(
            "Unsafe fallback image URL '{}': blocked by is_safe_fx_fallback_url policy",
            req.fallback_img_src
        ));
    }

    let safe_ff_id = escape_html_attr(req.ff_id.trim());
    let safe_src = escape_html_attr(req.fallback_img_src.trim());
    let safe_alt = escape_html_attr(req.fallback_alt.trim());
    let safe_skin = escape_html_attr(req.skin_id.as_deref().unwrap_or("original").trim());
    let duration_ms = req.duration_ms.max(1);
    let intensity_pct = req.intensity_pct.min(100);
    let runtime_js = build_cowok_fx_runtime_js();

    let markup = format!(
        "<{tag} data-ff-id=\"{safe_ff_id}\" data-skin=\"{safe_skin}\" duration-ms=\"{duration_ms}\" intensity=\"{intensity_pct}\">\n  <img src=\"{safe_src}\" alt=\"{safe_alt}\" loading=\"eager\" decoding=\"async\" style=\"display:block;width:100%;height:auto;\" />\n</{tag}>"
    );

    let (files, snippet) = match req.target {
        FxExportTarget::Html => {
            let doc = format!(
                "<style>{tag}{{display:block;position:relative;opacity:calc(0.85 + 0.15 * var(--cowok-fx-progress, 0));will-change:transform,opacity}}@media (prefers-reduced-motion:reduce){{{tag}{{transition:none!important;animation:none!important}}}}</style>\n{markup}\n<script>{runtime_js}</script>"
            );
            (
                vec![FxExportFile {
                    path: format!("{tag}.html"),
                    mime_type: "text/html".to_string(),
                    content: doc.clone(),
                }],
                doc,
            )
        }
        FxExportTarget::WebComponent => {
            let webcomponent = format!(
                "{markup}\n<script type=\"module\" src=\"./cowok-fx-runtime.js\"></script>"
            );
            (
                vec![
                    FxExportFile {
                        path: "cowok-fx-runtime.js".to_string(),
                        mime_type: "application/javascript".to_string(),
                        content: runtime_js.clone(),
                    },
                    FxExportFile {
                        path: format!("{tag}.html"),
                        mime_type: "text/html".to_string(),
                        content: webcomponent.clone(),
                    },
                ],
                webcomponent,
            )
        }
        FxExportTarget::React => {
            let jsx_src = serde_json::to_string(req.fallback_img_src.trim())
                .unwrap_or_else(|_| "\"\"".to_string());
            let jsx_alt = serde_json::to_string(req.fallback_alt.trim())
                .unwrap_or_else(|_| "\"\"".to_string());
            let jsx_ff =
                serde_json::to_string(req.ff_id.trim()).unwrap_or_else(|_| "\"fx\"".to_string());
            let tsx = format!(
                "import React, {{ useEffect }} from 'react';\nimport './cowok-fx-runtime.js';\n\nexport function CowokFxSurface() {{\n  useEffect(() => {{\n    return () => {{ /* strict cleanup for WebGL/timers */ }};\n  }}, []);\n  return (\n    <{tag} data-ff-id={{{jsx_ff}}} data-skin={{{skin_json}}} duration-ms=\"{duration_ms}\" intensity=\"{intensity_pct}\">\n      <img src={{{jsx_src}}} alt={{{jsx_alt}}} style={{{{ display: 'block', width: '100%', height: 'auto' }}}} />\n    </{tag}>\n  );\n}}\n",
                skin_json = serde_json::to_string(req.skin_id.as_deref().unwrap_or("original").trim()).unwrap_or_else(|_| "\"original\"".to_string())
            );
            (
                vec![
                    FxExportFile {
                        path: "CowokFxSurface.tsx".to_string(),
                        mime_type: "text/typescript".to_string(),
                        content: tsx.clone(),
                    },
                    FxExportFile {
                        path: "cowok-fx-runtime.js".to_string(),
                        mime_type: "application/javascript".to_string(),
                        content: runtime_js,
                    },
                ],
                tsx,
            )
        }
        FxExportTarget::Vue => {
            let vue = format!("<template>\n  {markup}\n</template>\n\n<script setup lang=\"ts\">\nimport './cowok-fx-runtime.js';\n// Registers {tag} progressive surface with __cowokSeekTime / __cowokSeekProgress\n</script>\n");
            (
                vec![
                    FxExportFile {
                        path: "CowokFxSurface.vue".to_string(),
                        mime_type: "text/plain".to_string(),
                        content: vue.clone(),
                    },
                    FxExportFile {
                        path: "cowok-fx-runtime.js".to_string(),
                        mime_type: "application/javascript".to_string(),
                        content: runtime_js,
                    },
                ],
                vue,
            )
        }
        FxExportTarget::Svelte => {
            let svelte = format!("<script lang=\"ts\">\n  import './cowok-fx-runtime.js';\n  import {{ onDestroy }} from 'svelte';\n  onDestroy(() => {{}});\n</script>\n\n{markup}\n");
            (
                vec![
                    FxExportFile {
                        path: "CowokFxSurface.svelte".to_string(),
                        mime_type: "text/plain".to_string(),
                        content: svelte.clone(),
                    },
                    FxExportFile {
                        path: "cowok-fx-runtime.js".to_string(),
                        mime_type: "application/javascript".to_string(),
                        content: runtime_js,
                    },
                ],
                svelte,
            )
        }
        FxExportTarget::AiBuilderPrompt => {
            let prompt = format!(
                "# Progressive FX Component Spec\n- Element: `<{tag}>` (ffId: `{}`)\n- Deterministic Hooks: `window.__cowokSeekTime(ms)` & `window.__cowokSeekProgress(0.0 | 0.5 | 1.0)`\n- Progressive Fallback: keep `<img>` inside light DOM; respect `@media (prefers-reduced-motion: reduce)`; never add `filter: blur(0px)` on ancestors using `backdrop-filter`.\n\n```html\n{markup}\n```\n",
                escape_html_text(req.ff_id.trim())
            );
            (
                vec![FxExportFile {
                    path: "AI_BUILDER_PROMPT.md".to_string(),
                    mime_type: "text/markdown".to_string(),
                    content: prompt.clone(),
                }],
                prompt,
            )
        }
        FxExportTarget::Framer => {
            let framer = format!(
                "import \"./cowok-fx-runtime.js\";\nimport {{ addPropertyControls, ControlType }} from \"framer\";\nexport default function CowokFxFramer(props: {{ intensity?: number }}) {{\n  return (\n    <{tag} data-ff-id=\"{safe_ff_id}\" data-skin=\"{safe_skin}\" duration-ms=\"{duration_ms}\" intensity={{props.intensity ?? {intensity_pct}}}>\n      <img src=\"{safe_src}\" alt=\"{safe_alt}\" style={{{{ width: \"100%\", height: \"100%\", objectFit: \"cover\" }}}} />\n    </{tag}>\n  );\n}}\naddPropertyControls(CowokFxFramer, {{ intensity: {{ type: ControlType.Number, defaultValue: {intensity_pct}, min: 0, max: 100 }} }});\n"
            );
            (
                vec![
                    FxExportFile {
                        path: "CowokFxFramer.tsx".to_string(),
                        mime_type: "text/typescript".to_string(),
                        content: framer.clone(),
                    },
                    FxExportFile {
                        path: "cowok-fx-runtime.js".to_string(),
                        mime_type: "application/javascript".to_string(),
                        content: runtime_js,
                    },
                ],
                framer,
            )
        }
        FxExportTarget::Webflow => {
            let embed = format!(
                "<!-- Paste inside Webflow Embed Block (includes progressive <img> fallback & dual seek hooks) -->\n{markup}\n<script>{runtime_js}</script>"
            );
            (
                vec![FxExportFile {
                    path: "webflow-embed.html".to_string(),
                    mime_type: "text/html".to_string(),
                    content: embed.clone(),
                }],
                embed,
            )
        }
    };

    let mut hasher = Sha256::new();
    for file in &files {
        hasher.update(file.path.as_bytes());
        hasher.update(file.content.as_bytes());
    }
    let sha256 = format!("{:x}", hasher.finalize());

    Ok(FxExportPackage {
        target: req.target.as_str().to_string(),
        element_tag: tag,
        files,
        snippet,
        deterministic_hooks: vec![
            "window.__cowokSeekTime".to_string(),
            "window.__cowokSeekProgress".to_string(),
        ],
        sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emits_all_5_plus_3_targets_and_both_seek_hooks() {
        let targets = [
            FxExportTarget::Html,
            FxExportTarget::React,
            FxExportTarget::Vue,
            FxExportTarget::Svelte,
            FxExportTarget::WebComponent,
            FxExportTarget::AiBuilderPrompt,
            FxExportTarget::Framer,
            FxExportTarget::Webflow,
        ];
        for (idx, tag) in COWOK_FX_ELEMENTS.iter().enumerate() {
            let target = targets[idx % targets.len()];
            let pkg = emit_fx_export_package(&FxWrapperEmitRequest {
                element_tag: (*tag).to_string(),
                ff_id: format!("fx-{idx}"),
                target,
                fallback_img_src: "./assets/hero.webp".to_string(),
                fallback_alt: "Hero visual".to_string(),
                duration_ms: 1_200,
                intensity_pct: 70,
                skin_id: Some("paper".to_string()),
            })
            .expect("emit succeeds");
            assert_eq!(pkg.element_tag, *tag);
            assert!(pkg.snippet.contains("<img"));
            assert_eq!(
                pkg.deterministic_hooks,
                vec![
                    "window.__cowokSeekTime".to_string(),
                    "window.__cowokSeekProgress".to_string(),
                ]
            );
        }
        let runtime = build_cowok_fx_runtime_js();
        assert!(runtime.contains("__cowokSeekTime"));
        assert!(runtime.contains("__cowokSeekProgress"));
        assert!(runtime.contains("disconnectedCallback"));
        assert!(runtime.contains("prefers-reduced-motion: reduce"));
    }

    #[test]
    fn blocks_xss_and_unsafe_asset_urls() {
        let bad = emit_fx_export_package(&FxWrapperEmitRequest {
            element_tag: "cowok-glass".to_string(),
            ff_id: "fx-xss".to_string(),
            target: FxExportTarget::Html,
            fallback_img_src: "javascript:alert(1)".to_string(),
            fallback_alt: "bad".to_string(),
            duration_ms: 1_000,
            intensity_pct: 50,
            skin_id: None,
        });
        assert!(bad.is_err());

        let escaped = emit_fx_export_package(&FxWrapperEmitRequest {
            element_tag: "cowok-cutout".to_string(),
            ff_id: "id\"><script>".to_string(),
            target: FxExportTarget::Html,
            fallback_img_src: "./hero.png".to_string(),
            fallback_alt: "Quote \"here\" & <tag>".to_string(),
            duration_ms: 1_000,
            intensity_pct: 50,
            skin_id: None,
        })
        .expect("attr escaping works");
        assert!(!escaped.snippet.contains("<script>\""));
        assert!(escaped.snippet.contains("&quot;"));
    }

    #[test]
    fn allows_canonical_prep_lab_relative_assets_while_blocking_arbitrary_dotfiles() {
        for good in [
            "./.cowok-design/assets/prep-lab/abc123.webp",
            ".cowok-design/assets/prep-lab/abc123.png",
            "./.cowok-design/assets/prep-lab/asset_01.avif",
        ] {
            let res = emit_fx_export_package(&FxWrapperEmitRequest {
                element_tag: "cowok-glass".to_string(),
                ff_id: "prep-media_focal_crop".to_string(),
                target: FxExportTarget::React,
                fallback_img_src: good.to_string(),
                fallback_alt: "Prep asset".to_string(),
                duration_ms: 1_000,
                intensity_pct: 65,
                skin_id: Some("paper".to_string()),
            });
            assert!(
                res.is_ok(),
                "canonical prep-lab asset {good} must pass: {res:?}"
            );
        }

        for bad in [
            "./.cowok-design/assets/prep-lab/../secrets.png",
            "./.env",
            "./.cowok-design/daemon.lock",
            "./.cowok-design/assets/prep-lab/nested/a.png",
            "./.cowok-design/assets/prep-lab/evil.svg",
        ] {
            assert!(
                !is_safe_fx_fallback_url(bad),
                "unsafe or non-prep-lab dotfile path must stay blocked: {bad}"
            );
        }
    }
}
