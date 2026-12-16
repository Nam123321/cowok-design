// @story 07.2
// @implements AC-01, AC-03, AC-04
//! Self-contained offline HTML bundler, deterministic 16:9 Vector PDF generator,
//! and Developer Handoff packager inside the shared `crates/html-forge` kernel (ADR-006).

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use lol_html::html_content::ContentType;
use lol_html::{element, rewrite_str, text, RewriteStrSettings};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use unicode_normalization::UnicodeNormalization;

/// Strict 25 MiB cap for offline self-contained bundles and PDF outputs to prevent OOM.
pub const MAX_BUNDLE_BYTES: usize = 25 * 1024 * 1024;

/// Hardened zero-network base Content-Security-Policy embedded into every offline `.html` export.
/// Inline scripts are NEVER permitted via `'unsafe-inline'`; `bundle_offline_html` appends either
/// `script-src 'sha256-<presenter_hash>';` (when presenter is enabled) or `script-src 'none';`.
pub const OFFLINE_CSP_CONTENT: &str = "default-src 'none'; style-src 'self' 'unsafe-inline' data:; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none';";

/// Standard 16:9 landscape page dimensions in PDF points (1920x1080 @ 96dpi -> 1440x810pt).
pub const VECTOR_PDF_WIDTH_PT: f64 = 1440.0;
pub const VECTOR_PDF_HEIGHT_PT: f64 = 810.0;

const OFFLINE_IMG_PLACEHOLDER_DATA_URI: &str = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20320%20180%22%3E%3Crect%20width%3D%22320%22%20height%3D%22180%22%20fill%3D%22%23e2e8f0%22%2F%3E%3Ctext%20x%3D%22160%22%20y%3D%2296%22%20font-family%3D%22sans-serif%22%20font-size%3D%2214%22%20text-anchor%3D%22middle%22%20fill%3D%22%23475569%22%3EOffline%20asset%20placeholder%3C%2Ftext%3E%3C%2Fsvg%3E";

const STAGESHOW_PRESENTER_CSS: &str = r#"
/* Stageshow 16:9 Offline Presenter Runtime */
html, body[data-stageshow-active="true"] {
  margin: 0 !important;
  padding: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  overflow: hidden !important;
  background: #0f172a !important;
}
body[data-stageshow-active="true"] > :not([data-stageshow-stage="true"]):not(.stageshow-hud) {
  display: none !important;
}
[data-stageshow-stage="true"] {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  box-sizing: border-box;
  background: #0f172a;
  overflow: hidden;
}
[data-stageshow-slide="true"] {
  width: min(96vw, calc(94vh * 16 / 9));
  aspect-ratio: 16 / 9;
  max-height: 94vh;
  margin: 0 auto !important;
  background: var(--bg-canvas, #F7F5F0);
  color: var(--text-primary, #081E3A);
  box-sizing: border-box;
  overflow-y: auto;
  overflow-x: hidden;
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  position: relative;
}
[data-stageshow-slide="true"][data-slide-hidden="true"] {
  display: none !important;
}
[data-stageshow-slide="true"][data-slide-active="true"] {
  display: flex !important;
  flex-direction: column;
  opacity: 1 !important;
  visibility: visible !important;
  position: relative !important;
  inset: auto !important;
  transform: none !important;
  pointer-events: auto !important;
}
.stageshow-hud {
  position: fixed;
  right: 18px;
  bottom: 16px;
  z-index: 9999;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 9999px;
  background: rgba(15, 23, 42, 0.88);
  color: #f8fafc;
  font-size: 12px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  backdrop-filter: blur(8px);
}
.stageshow-hud button {
  background: transparent;
  color: inherit;
  border: 1px solid rgba(148, 163, 184, 0.4);
  border-radius: 6px;
  padding: 2px 8px;
  cursor: pointer;
}
"#;

const STAGESHOW_PRESENTER_JS: &str = r#"
(function () {
  var slides = Array.prototype.slice.call(
    document.querySelectorAll('section[data-slide], .slide, main > section, body > section')
  );
  if (slides.length > 1) {
    slides = slides.filter(function (el) {
      return !slides.some(function (other) { return other !== el && el.contains(other); });
    });
  }
  if (!slides.length) {
    var wrapper = document.createElement('section');
    wrapper.setAttribute('data-slide', '1');
    while (document.body.firstChild) {
      wrapper.appendChild(document.body.firstChild);
    }
    document.body.appendChild(wrapper);
    slides = [wrapper];
  }
  var stage = document.createElement('div');
  stage.setAttribute('data-stageshow-stage', 'true');
  slides.forEach(function (el) {
    stage.appendChild(el);
  });
  document.body.appendChild(stage);
  document.body.setAttribute('data-stageshow-active', 'true');
  var idx = 0;
  function renderSlide(next) {
    idx = Math.max(0, Math.min(slides.length - 1, next));
    slides.forEach(function (el, i) {
      el.setAttribute('data-stageshow-slide', 'true');
      if (i === idx) {
        el.removeAttribute('data-slide-hidden');
        el.setAttribute('data-slide-active', 'true');
      } else {
        el.setAttribute('data-slide-hidden', 'true');
        el.removeAttribute('data-slide-active');
      }
    });
    document.documentElement.setAttribute('data-stageshow-index', String(idx + 1));
    var counter = document.getElementById('stageshow-counter');
    if (counter) counter.textContent = (idx + 1) + ' / ' + slides.length;
  }
  function toggleFullscreen() {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(function () {});
    } else if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
  }
  var hud = document.createElement('div');
  hud.className = 'stageshow-hud';
  hud.setAttribute('data-stageshow-presenter', 'true');
  hud.innerHTML =
    '<button type="button" id="stageshow-prev" aria-label="Previous slide">&larr;</button>' +
    '<span id="stageshow-counter">1 / ' + slides.length + '</span>' +
    '<button type="button" id="stageshow-next" aria-label="Next slide">&rarr;</button>' +
    '<button type="button" id="stageshow-fs" aria-label="Toggle fullscreen">F</button>';
  document.body.appendChild(hud);
  document.getElementById('stageshow-prev').addEventListener('click', function () { renderSlide(idx - 1); });
  document.getElementById('stageshow-next').addEventListener('click', function () { renderSlide(idx + 1); });
  document.getElementById('stageshow-fs').addEventListener('click', toggleFullscreen);
  window.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowRight' || ev.key === 'PageDown' || ev.key === ' ') {
      ev.preventDefault();
      renderSlide(idx + 1);
    } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
      ev.preventDefault();
      renderSlide(idx - 1);
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      renderSlide(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      renderSlide(slides.length - 1);
    } else if (ev.key === 'f' || ev.key === 'F') {
      toggleFullscreen();
    }
  });
  renderSlide(0);
})();
"#;

/// Parity allowlist of `data-cowok-motion` kinds supported identically across
/// `COWOK_MOTION_RUNTIME_JS` / `COWOK_DECLARATIVE_MOTION_CSS` and `html-sandbox-bridge.ts`.
pub const COWOK_PARITY_MOTION_KINDS: &[&str] = &[
    "reveal",
    "reveal-up",
    "reveal-left",
    "reveal-right",
    "scale-in",
    "stagger",
    "tabs",
    "beam",
    "constellation",
    "particles",
    "aurora",
    "spotlight",
    "glow-border",
    "tilt",
    "tilt-3d",
    "magnetic",
    "parallax",
    "scroll-progress",
    "marquee",
    "counter",
    "pricing-toggle",
    "modal-open",
    "modal-close",
    "hyperframes-play",
    "hyperframes-scrubber",
    "char-blur-reveal",
    "mask-gradient-sweep",
    "seeded-tile-dissolve",
    "svg-ring-arc-draw",
    "canvas-destination-out-wipe",
    "scroll-nav-theme-crossfade",
    "sticky-scroll-progress-chapter",
    "lens-refraction-card",
    "ascii-glyph-matrix",
    "kinetic-skew-velocity",
    "depth-relight-cursor",
    "viewport-capped-fluid-scale",
    "aurora-silk-mesh",
    "nebula-domain-warp",
    "thermal-iridescent-field",
    "chromatic-caustics-glass",
    "anisotropic-brushed-foil",
    "sdf-metaball-telemetry",
    "kinetic-torus-wireframe",
    "faceted-prism-orbit",
];

/// Story 17.2 additive offline CSS (`<= 6KB` combined with `COWOK_MICRO_AND_ROLLING_JS`) covering:
/// - Orthogonal CSS-var Multi-FX transform composition
/// - `carousel-x` / `marquee-x` (Rolling ngang) & `sticky-stack-y` / `scroll-step-y` (Rolling down)
/// - 36 Clean-Room MIT `data-cowok-micro` & `data-cowok-icon-anim` primitives
/// - `@media (prefers-reduced-motion: reduce)` and `@media print` unwrap guarantees.
pub const COWOK_MICRO_AND_ROLLING_CSS: &str = r#"
[data-cowok-delay]{transition-delay:var(--cowok-fx-delay,0ms);animation-delay:var(--cowok-fx-delay,0ms)}
[data-cowok-flow='carousel-x']{display:flex;gap:var(--cowok-carousel-gap,16px);overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:6px}
[data-cowok-flow='carousel-x']>*{flex:0 0 auto;scroll-snap-align:var(--cowok-carousel-snap,start)}
[data-cowok-flow='marquee-x']{overflow:hidden}
[data-cowok-flow='marquee-x']>.cowok-marquee-track{display:flex;gap:var(--cowok-marquee-gap,16px);width:max-content;animation:cowok-exp-marquee var(--cowok-marquee-dur,24s) linear infinite}
[data-cowok-flow='marquee-x']:hover>.cowok-marquee-track,[data-cowok-flow='marquee-x']:focus-within>.cowok-marquee-track,[data-cowok-flow='marquee-x'][data-cowok-editing='true']>.cowok-marquee-track{animation-play-state:paused}
[data-cowok-flow='sticky-stack-y'],[data-cowok-flow='scroll-step-y']{display:flex;flex-direction:column;gap:var(--cowok-stack-step,20px);position:relative}
[data-cowok-flow='sticky-stack-y']>*{position:sticky;top:var(--cowok-stack-top,64px)}
[data-cowok-micro='tactile-press'],[data-cowok-micro='ripple-confirm']{transition:transform var(--cowok-fx-dur,150ms) cubic-bezier(.22,1,.36,1)}
[data-cowok-micro='tactile-press']:active,[data-cowok-micro='ripple-confirm']:active{transform:scale(var(--cowok-press-scale,0.97))}
[data-cowok-micro='copy-confirm'][data-copied='true']{transform:scale(1.03);transition:transform 200ms ease}
[data-cowok-micro='hold-confirm']{position:relative;overflow:hidden}
[data-cowok-micro='pill-glide'],[data-cowok-micro='floating-label'],[data-cowok-micro='disclosure-spring'],[data-cowok-micro='tooltip-pop'],[data-cowok-micro='toast-stack'],[data-cowok-micro='drawer-spring'],[data-cowok-micro='swipe-snap'],[data-cowok-micro='view-crossfade'],[data-cowok-micro='dropdown-scale'],[data-cowok-micro='drag-reorder-lift']{transition:transform var(--cowok-fx-dur,240ms) cubic-bezier(.16,1,.3,1),opacity 200ms ease,box-shadow 200ms ease}
[data-cowok-micro='dropdown-scale']{transform-origin:50% 0}
[data-cowok-micro='drag-reorder-lift'][data-dragging='true'],[data-cowok-micro='drag-reorder-lift']:active{transform:translateY(-3px) scale(1.015);box-shadow:0 10px 24px #0f172a2e}
[data-cowok-micro='skeleton-shimmer']{background:linear-gradient(90deg,#94a3b824 25%,#94a3b847 50%,#94a3b824 75%) 0/200% 100%;animation:cowok-m-skel var(--cowok-shimmer-dur,1.6s) linear infinite}
[data-cowok-micro='odometer-roll']{font-variant-numeric:tabular-nums;transition:transform var(--cowok-fx-dur,420ms) cubic-bezier(.16,1,.3,1),opacity 220ms ease}
[data-cowok-micro='progress-spring']{transform-origin:0 50%;transition:transform var(--cowok-fx-dur,480ms) cubic-bezier(.16,1,.3,1)}
[data-cowok-micro='validation-shake'][data-invalid='true']{animation:cowok-m-shake var(--cowok-fx-dur,320ms) ease}
[data-cowok-micro='text-shimmer']{background-size:200% 100%;animation:cowok-m-shimmer var(--cowok-shimmer-dur,2.2s) linear infinite}
[data-cowok-micro='delta-flash-up'],[data-cowok-micro='delta-flash-down']{animation:cowok-m-pulse var(--cowok-fx-dur,520ms) ease}
[data-cowok-micro='status-ping']{animation:cowok-m-pulse var(--cowok-fx-dur,1.8s) ease-in-out infinite}
[data-cowok-icon-anim] svg{transition:transform var(--cowok-icon-dur,260ms) ease}
[data-cowok-icon-anim='bell-ring']:hover svg{transform-origin:50% 15%;animation:cowok-i-bell var(--cowok-icon-dur,420ms) ease}
[data-cowok-icon-anim='check-draw'] path{stroke-dasharray:48;animation:cowok-i-draw var(--cowok-icon-dur,360ms) ease forwards}
[data-cowok-icon-anim='arrow-nudge']:hover svg{transform:translateX(3px)}
[data-cowok-icon-anim='sparkle-pop']:hover svg{transform:scale(1.14) rotate(12deg)}
[data-cowok-icon-anim='refresh-spin']:hover svg{transform:rotate(180deg)}
[data-cowok-icon-anim='heart-pulse']:hover svg{animation:cowok-m-pulse var(--cowok-icon-dur,380ms) ease}
@keyframes cowok-m-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
@keyframes cowok-m-shimmer{0%,100%{opacity:.72}50%{opacity:1}}
@keyframes cowok-m-skel{0%{background-position:200% 0}100%{background-position:-200% 0}}
@keyframes cowok-m-pulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.06);opacity:.86}}
@keyframes cowok-i-bell{0%,100%{transform:rotate(0)}25%{transform:rotate(12deg)}75%{transform:rotate(-10deg)}}
@keyframes cowok-i-draw{from{stroke-dashoffset:48}to{stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){[data-cowok-micro],[data-cowok-micro] *,[data-cowok-icon-anim],[data-cowok-icon-anim] *,[data-cowok-flow],[data-cowok-flow] *{animation:none!important;transition:none!important;transform:none!important;opacity:1!important}}
@media print{[data-cowok-flow='sticky-stack-y']>*,[data-cowok-flow='carousel-x']{position:static!important;overflow:visible!important;flex-wrap:wrap!important}[data-cowok-flow='marquee-x']>.cowok-marquee-track{animation:none!important;flex-wrap:wrap!important;width:auto!important}[data-cowok-micro],[data-cowok-icon-anim],[data-cowok-flow]{opacity:1!important;transform:none!important;animation:none!important;transition:none!important}}
"#;

/// Story 17.2 compact offline JS runtime for `marquee-x`, `copy-confirm`, `odometer-roll`,
/// and `data-cowok-delay` hydration (`<= 6KB` combined with `COWOK_MICRO_AND_ROLLING_CSS`).
pub const COWOK_MICRO_AND_ROLLING_JS: &str = r#"(function(){var rm=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;document.querySelectorAll('[data-cowok-delay]').forEach(function(el){var ms=Number(el.getAttribute('data-cowok-delay')||'0');if(isFinite(ms)&&ms>=0)el.style.setProperty('--cowok-fx-delay',Math.min(2000,ms)+'ms');});document.querySelectorAll('[data-cowok-flow="marquee-x"]').forEach(function(el){if(!el.querySelector('.cowok-marquee-track')&&el.children.length){var tr=document.createElement('div');tr.className='cowok-marquee-track';var orig=[].slice.call(el.children);orig.forEach(function(c){tr.appendChild(c);});if(!rm)orig.forEach(function(c){var cl=c.cloneNode(true);cl.setAttribute('aria-hidden','true');tr.appendChild(cl);});el.appendChild(tr);}});addEventListener('click',function(ev){var cp=ev.target&&ev.target.closest?ev.target.closest('[data-cowok-micro="copy-confirm"]'):null;if(cp){cp.setAttribute('data-copied','true');setTimeout(function(){cp.removeAttribute('data-copied');},1400);}},true);})();"#;

const COWOK_DECLARATIVE_MOTION_CSS: &str = r#"
html[data-cowok-motion-js='1'] [data-cowok-motion='reveal']:not(.cowok-in-view),html[data-cowok-motion-js='1'] [data-cowok-motion='reveal-up']:not(.cowok-in-view),html[data-cowok-motion-js='1'] [data-cowok-motion='stagger']:not(.cowok-in-view)>*{opacity:0.01;transform:translateY(14px)}
[data-cowok-motion='reveal'],[data-cowok-motion='reveal-up'],[data-cowok-motion='stagger']>*{transition:opacity 480ms ease,transform 520ms cubic-bezier(.16,1,.3,1)}
[data-cowok-motion='reveal'].cowok-in-view,[data-cowok-motion='reveal-up'].cowok-in-view,[data-cowok-motion='stagger'].cowok-in-view>*{opacity:1;transform:none}
html[data-cowok-motion-js='1'] [data-cowok-motion='reveal-left']:not(.cowok-in-view){opacity:0.01;transform:translateX(-16px)}
html[data-cowok-motion-js='1'] [data-cowok-motion='reveal-right']:not(.cowok-in-view){opacity:0.01;transform:translateX(16px)}
html[data-cowok-motion-js='1'] [data-cowok-motion='scale-in']:not(.cowok-in-view){opacity:0.01;transform:scale(0.95)}
[data-cowok-motion='reveal-left'],[data-cowok-motion='reveal-right'],[data-cowok-motion='scale-in']{transition:opacity 480ms ease,transform 520ms cubic-bezier(.16,1,.3,1)}
[data-cowok-motion='reveal-left'].cowok-in-view,[data-cowok-motion='reveal-right'].cowok-in-view,[data-cowok-motion='scale-in'].cowok-in-view{opacity:1;transform:none}
[data-cowok-motion='tilt'],[data-cowok-motion='tilt-3d']{position:relative;transition:transform 200ms cubic-bezier(.16,1,.3,1);transform-style:preserve-3d;will-change:transform}
[data-cowok-motion='tilt-3d']::after{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(280px circle at var(--cowok-glare-x,50%) var(--cowok-glare-y,20%),rgba(255,255,255,0.22),transparent 65%);opacity:0;transition:opacity 200ms ease}
[data-cowok-motion='tilt-3d']:hover::after{opacity:1}
[data-cowok-motion='magnetic']{transition:transform 180ms cubic-bezier(.16,1,.3,1);will-change:transform}
[data-cowok-motion='parallax']{will-change:transform;transition:transform 90ms linear}
[data-cowok-motion='spotlight']{background-image:radial-gradient(280px circle at var(--mx,var(--cowok-spot-x,50%)) var(--my,var(--cowok-spot-y,50%)),rgba(0,87,255,0.12),transparent 72%)}
[data-cowok-motion='beam']{animation:cowok-exp-beam 3.2s ease-in-out infinite}
[data-cowok-motion='beam'] path,[data-cowok-motion='beam'] line{stroke-dasharray:8 6;animation:cowok-exp-svg-flow 2.4s linear infinite}
[data-cowok-motion='marquee']{overflow:hidden}
[data-cowok-motion='marquee']>.cowok-marquee-track{display:flex;gap:16px;width:max-content;animation:cowok-exp-marquee 22s linear infinite}
[data-cowok-motion='marquee']:hover>.cowok-marquee-track{animation-play-state:paused}
[data-cowok-motion='scroll-progress']{position:fixed;top:0;left:0;right:0;height:3px;z-index:9998;transform-origin:0 50%;transform:scaleX(var(--cowok-scroll-progress,0));pointer-events:none}
[data-cowok-motion='glow-border']{box-shadow:0 0 0 1px rgba(0,87,255,0.22),0 14px 36px -14px rgba(0,87,255,0.18)}
[data-cowok-motion='hyperframes-scrubber']:focus-visible{outline:2px solid var(--action-primary,#0057FF);outline-offset:2px}
[data-cowok-modal]:not([data-open='true']),[data-cowok-modal][data-open='false'],[data-cowok-modal][hidden]{display:none!important}
@keyframes cowok-exp-beam{0%,100%{opacity:.78;transform:translateY(0)}50%{opacity:1;transform:translateY(-2px)}}
@keyframes cowok-exp-svg-flow{0%{stroke-dashoffset:28}100%{stroke-dashoffset:0}}
@keyframes cowok-exp-marquee{0%{transform:translateX(0)}100%{transform:translateX(-50%)}}
[data-cowok-motion='char-blur-reveal']:not(.cowok-in-view){opacity:0.01;filter:blur(var(--cowok-fx-blur,14px));transform:translateY(8px)}
[data-cowok-motion='char-blur-reveal'].cowok-in-view{opacity:1;filter:none;will-change:auto;transform:none;transition:opacity var(--cowok-fx-dur,650ms) ease,filter var(--cowok-fx-dur,650ms) ease,transform var(--cowok-fx-dur,650ms) cubic-bezier(.16,1,.3,1)}
[data-cowok-motion='mask-gradient-sweep']:not(.cowok-in-view){opacity:0.01;clip-path:inset(0 100% 0 0)}
[data-cowok-motion='mask-gradient-sweep'].cowok-in-view{opacity:1;clip-path:inset(0 0 0 0);transition:clip-path var(--cowok-fx-dur,700ms) cubic-bezier(.16,1,.3,1),opacity 320ms ease}
[data-cowok-motion='seeded-tile-dissolve']:not(.cowok-in-view){opacity:0.01;filter:contrast(1.08);transform:scale(0.985)}
[data-cowok-motion='seeded-tile-dissolve'].cowok-in-view{opacity:1;filter:none;transform:none;transition:opacity var(--cowok-fx-dur,900ms) ease,transform var(--cowok-fx-dur,900ms) cubic-bezier(.16,1,.3,1)}
[data-cowok-motion='canvas-destination-out-wipe']{position:relative;overflow:hidden;transition:opacity var(--cowok-fx-dur,1200ms) ease}
[data-cowok-motion='scroll-nav-theme-crossfade']{transition:background-color var(--cowok-fx-dur,240ms) ease,color var(--cowok-fx-dur,240ms) ease,border-color var(--cowok-fx-dur,240ms) ease}
[data-cowok-motion='sticky-scroll-progress-chapter']{position:sticky;top:var(--cowok-stack-top,48px);transition:transform var(--cowok-fx-dur,600ms) cubic-bezier(.16,1,.3,1)}
[data-cowok-motion='lens-refraction-card']{backdrop-filter:blur(var(--cowok-fx-blur,18px));box-shadow:inset 0 1px 0 rgba(255,255,255,var(--cowok-fx-specular,0.35))}
[data-cowok-motion='ascii-glyph-matrix']{font-variant-ligatures:none;letter-spacing:0.04em;opacity:var(--cowok-fx-intensity,0.85)}
[data-cowok-motion='kinetic-skew-velocity']{transition:transform var(--cowok-fx-dur,360ms) cubic-bezier(.16,1,.3,1);transform:skewY(calc(var(--cowok-scroll-vel,0) * 1deg))}
[data-cowok-motion='depth-relight-cursor']{background-image:radial-gradient(280px circle at var(--cowok-spot-x,50%) var(--cowok-spot-y,40%),rgba(255,255,255,calc(0.14 * var(--cowok-fx-intensity,1))),transparent 70%)}
[data-cowok-motion='viewport-capped-fluid-scale']{--cu:min(100vw,calc(100vh * (1440 / 820)));font-size:clamp(14px,calc(var(--cu,100vw) * 0.011),20px)}
[data-cowok-motion='svg-ring-arc-draw'] circle,[data-cowok-motion='svg-ring-arc-draw'] path{transition:stroke-dashoffset var(--cowok-fx-dur,850ms) cubic-bezier(.16,1,.3,1)}
[data-cowok-motion='aurora-silk-mesh'],[data-cowok-motion='nebula-domain-warp'],[data-cowok-motion='thermal-iridescent-field']{background-image:radial-gradient(circle at 22% 28%,color-mix(in srgb,var(--action-primary,#0057FF) 18%,transparent),transparent 62%),radial-gradient(circle at 78% 72%,color-mix(in srgb,var(--agent-accent,#6C5CE7) 16%,transparent),transparent 60%);opacity:var(--cowok-fx-intensity,0.85)}
[data-cowok-motion='chromatic-caustics-glass'],[data-cowok-motion='anisotropic-brushed-foil']{backdrop-filter:blur(12px);background-image:linear-gradient(125deg,rgba(255,255,255,0.12),transparent 48%,rgba(255,255,255,0.08));opacity:var(--cowok-fx-intensity,0.85)}
[data-cowok-motion='sdf-metaball-telemetry'],[data-cowok-motion='kinetic-torus-wireframe'],[data-cowok-motion='faceted-prism-orbit']{background-image:radial-gradient(circle at 50% 45%,rgba(99,102,241,0.18),transparent 65%);opacity:var(--cowok-fx-intensity,0.9)}
[style*='--cowok-fx-scrub']{animation-delay:calc(-1 * var(--cowok-fx-scrub,0) * var(--cowok-fx-dur,650ms) / 100);transition-delay:0ms}
@media (prefers-reduced-motion:reduce){[data-cowok-motion],[data-cowok-motion] *{animation:none!important;transition:none!important;transform:none!important;filter:none!important;will-change:auto!important;opacity:1!important}}
@media print{html [data-cowok-motion],html [data-cowok-motion]>*,html [data-cowok-motion] *,[data-hf-reveal]{opacity:1!important;transform:none!important;transition:none!important;animation:none!important}[data-cowok-modal]{display:none!important}}
"#;

pub const COWOK_MOTION_RUNTIME_JS: &str = r#"
(function(){
  document.documentElement.setAttribute('data-cowok-motion-js','1');
  var rmQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var reduced = Boolean(rmQuery && rmQuery.matches);
  var parallaxEls = [];
  var activeRafIds = [];
  function trackRaf(id) { if (id) activeRafIds.push(id); return id; }
  function cancelAllMotionRafs() {
    if (typeof cancelAnimationFrame === 'function') {
      while (activeRafIds.length > 0) cancelAnimationFrame(activeRafIds.pop());
    } else {
      activeRafIds.length = 0;
    }
  }
  if (rmQuery && typeof rmQuery.addEventListener === 'function') {
    rmQuery.addEventListener('change', function(ev) {
      reduced = Boolean(ev && ev.matches);
      if (reduced) cancelAllMotionRafs();
    });
  }
  document.addEventListener('visibilitychange', function() {
    if (document.hidden) cancelAllMotionRafs();
  });
  function revealForPrint() {
    document.querySelectorAll('[data-cowok-motion],[data-hf-reveal]').forEach(function(el){
      el.classList.add('cowok-in-view');
      el.style.opacity = '1';
      el.style.transform = 'none';
    });
    document.querySelectorAll('[data-cowok-motion="counter"]').forEach(runCounter);
  }
  window.addEventListener('beforeprint', revealForPrint);
  function runCounter(el) {
    if (el.getAttribute('data-cowok-counted') === '1') return;
    el.setAttribute('data-cowok-counted', '1');
    var rawTarget = el.getAttribute('data-cowok-target') || el.getAttribute('data-target') || el.textContent || '0';
    var numMatch = String(rawTarget).replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)/);
    if (!numMatch) return;
    var targetVal = parseFloat(numMatch[1]);
    var suffix = el.getAttribute('data-cowok-suffix') || '';
    if (reduced) { el.textContent = String(targetVal) + suffix; return; }
    var start = performance.now ? performance.now() : Date.now();
    var dur = 760;
    function step(now) {
      if (document.hidden || reduced) { cancelAllMotionRafs(); el.textContent = String(targetVal) + suffix; return; }
      var t = Math.min(1, ((now || Date.now()) - start) / dur);
      var eased = 1 - Math.pow(1 - t, 3);
      var val = Math.round(targetVal * eased);
      el.textContent = String(t >= 1 ? targetVal : val) + suffix;
      if (t < 1 && typeof requestAnimationFrame === 'function') trackRaf(requestAnimationFrame(step));
    }
    if (typeof requestAnimationFrame === 'function') trackRaf(requestAnimationFrame(step));
    else el.textContent = String(targetVal) + suffix;
  }
  function syncStoryboardProgress(stage, rawPct) {
    var host = stage || document;
    var pct = Math.max(0, Math.min(100, Math.round(Number(rawPct) || 0)));
    if (host.style && host.style.setProperty) host.style.setProperty('--cowok-hf-progress', (pct / 100).toFixed(3));
    if (host.setAttribute) host.setAttribute('data-cowok-progress', String(pct));
    host.querySelectorAll('[data-cowok-motion="hyperframes-scrubber"],[role="slider"]').forEach(function(sc){
      sc.setAttribute('aria-valuenow', String(pct));
      if (sc.tagName === 'INPUT') sc.value = String(pct);
    });
    var frames = host.querySelectorAll('[data-cowok-frame],[data-hf-frame],[data-cowok-scene]');
    if (frames.length > 0) {
      var activeIdx = 0;
      for (var fi = 0; fi < frames.length; fi++) {
        var fp = Number(frames[fi].getAttribute('data-cowok-frame') || frames[fi].getAttribute('data-hf-frame') || (frames.length > 1 ? Math.round((fi / (frames.length - 1)) * 100) : 0));
        if (pct >= fp) activeIdx = fi;
      }
      for (var fj = 0; fj < frames.length; fj++) {
        var isCur = fj === activeIdx;
        frames[fj].setAttribute('data-active', String(isCur));
        if (isCur) frames[fj].removeAttribute('hidden');
        else frames[fj].hidden = true;
      }
    }
  }
  function toggleHyperframesPlay(btn) {
    var stage = (btn.closest && btn.closest('[data-cowok-storyboard],[data-hf-stage]')) || document;
    var playing = btn.getAttribute('data-playing') === 'true';
    if (reduced) {
      syncStoryboardProgress(stage, 100);
      btn.setAttribute('data-playing', 'false');
      btn.setAttribute('aria-pressed', 'false');
      return;
    }
    if (playing) {
      btn.setAttribute('data-playing', 'false');
      btn.setAttribute('aria-pressed', 'false');
      cancelAllMotionRafs();
      return;
    }
    btn.setAttribute('data-playing', 'true');
    btn.setAttribute('aria-pressed', 'true');
    var startTs = performance.now ? performance.now() : Date.now();
    var dur = 1200;
    function stepPlay(nowTs) {
      if (btn.getAttribute('data-playing') !== 'true' || document.hidden || reduced) {
        cancelAllMotionRafs();
        btn.setAttribute('data-playing', 'false');
        btn.setAttribute('aria-pressed', 'false');
        return;
      }
      var p = Math.min(1, ((nowTs || Date.now()) - startTs) / dur);
      syncStoryboardProgress(stage, Math.round(p * 100));
      if (p < 1 && typeof requestAnimationFrame === 'function') {
        trackRaf(requestAnimationFrame(stepPlay));
      } else {
        btn.setAttribute('data-playing', 'false');
        btn.setAttribute('aria-pressed', 'false');
      }
    }
    syncStoryboardProgress(stage, 0);
    if (typeof requestAnimationFrame === 'function') trackRaf(requestAnimationFrame(stepPlay));
    else { syncStoryboardProgress(stage, 100); btn.setAttribute('data-playing', 'false'); btn.setAttribute('aria-pressed', 'false'); }
  }
  document.querySelectorAll('[data-cowok-motion]').forEach(function(el){
    var kind = String(el.getAttribute('data-cowok-motion') || '').toLowerCase();
    if (kind === 'reveal' || kind === 'reveal-up' || kind === 'reveal-left' || kind === 'reveal-right' || kind === 'scale-in' || kind === 'stagger') {
      if (kind === 'stagger') {
        Array.prototype.forEach.call(el.children || [], function(ch, idx){ ch.style.transitionDelay = (idx * 65) + 'ms'; });
      }
      if (reduced || typeof IntersectionObserver !== 'function') { el.classList.add('cowok-in-view'); }
      else {
        var io = new IntersectionObserver(function(es){ es.forEach(function(e){ if (e.isIntersecting) { el.classList.add('cowok-in-view'); io.disconnect(); } }); }, { threshold: 0.05 });
        io.observe(el);
        setTimeout(function(){ el.classList.add('cowok-in-view'); }, 350);
      }
    }
    if (kind === 'counter') {
      if (reduced || typeof IntersectionObserver !== 'function') { runCounter(el); }
      else {
        var cio = new IntersectionObserver(function(es){ es.forEach(function(e){ if (e.isIntersecting) { runCounter(el); cio.disconnect(); } }); }, { threshold: 0.1 });
        cio.observe(el);
        setTimeout(function(){ runCounter(el); }, 450);
      }
    }
    if (kind === 'hyperframes-scrubber') {
      if (el.tagName !== 'INPUT') {
        if (!el.getAttribute('role')) el.setAttribute('role', 'slider');
        if (!el.getAttribute('tabindex')) el.setAttribute('tabindex', '0');
        if (!el.getAttribute('aria-valuemin')) el.setAttribute('aria-valuemin', '0');
        if (!el.getAttribute('aria-valuemax')) el.setAttribute('aria-valuemax', '100');
        if (!el.getAttribute('aria-valuenow')) el.setAttribute('aria-valuenow', '0');
      }
    }
    if (!reduced && kind === 'parallax') parallaxEls.push(el);
    if (!reduced && (kind === 'tilt' || kind === 'tilt-3d' || kind === 'spotlight' || kind === 'magnetic')) {
      el.addEventListener('pointermove', function(ev){
        var r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var rx = (ev.clientX - r.left) / r.width;
        var ry = (ev.clientY - r.top) / r.height;
        if (kind === 'spotlight') {
          var px = Math.round(rx * 100) + '%'; var py = Math.round(ry * 100) + '%';
          el.style.setProperty('--mx', px); el.style.setProperty('--my', py);
          el.style.setProperty('--cowok-spot-x', px); el.style.setProperty('--cowok-spot-y', py);
        } else if (kind === 'magnetic') {
          el.style.transform = 'translate3d(' + ((rx - 0.5) * 10).toFixed(1) + 'px,' + ((ry - 0.5) * 10).toFixed(1) + 'px,0)';
        } else {
          el.style.transform = 'perspective(1100px) rotateX(' + ((0.5 - ry) * 11).toFixed(2) + 'deg) rotateY(' + ((rx - 0.5) * 11).toFixed(2) + 'deg)';
        }
      });
      el.addEventListener('pointerleave', function(){ if (kind !== 'spotlight') el.style.transform = ''; });
    }
    if (kind === 'marquee' && !el.querySelector('.cowok-marquee-track') && el.children.length > 0) {
      var tr = document.createElement('div'); tr.className = 'cowok-marquee-track';
      var orig = Array.prototype.slice.call(el.children);
      orig.forEach(function(c){ tr.appendChild(c); });
      orig.forEach(function(c){ var cl = c.cloneNode(true); cl.setAttribute('aria-hidden', 'true'); tr.appendChild(cl); });
      el.appendChild(tr);
    }
    if (el.tagName === 'CANVAS' && (kind === 'constellation' || kind === 'particles' || kind === 'aurora')) {
      var ctx = el.getContext && el.getContext('2d');
      if (ctx) {
        var cw = el.offsetWidth || el.width || 1200;
        var ch = el.offsetHeight || el.height || 520;
        if (cw > 60) el.width = cw;
        if (ch > 60) el.height = ch;
        var w = el.width || 1200, h = el.height || 520, nodes = [], pointer = { x: -9999, y: -9999 };
        for (var i = 0; i < 32; i++) nodes.push({ x: (i * 97) % w, y: (i * 53) % h, vx: ((i % 5) - 2) * 0.42 + 0.15, vy: ((i % 3) - 1) * 0.38 + 0.12 });
        var host = el.parentElement || el;
        host.addEventListener('pointermove', function(ev){
          var r = el.getBoundingClientRect();
          if (r.width && r.height) { pointer.x = (ev.clientX - r.left) * (w / r.width); pointer.y = (ev.clientY - r.top) * (h / r.height); }
        });
        host.addEventListener('pointerleave', function(){ pointer.x = -9999; pointer.y = -9999; });
        var phase = 0;
        var csFx = getComputedStyle(el);
        var secCol = (csFx.getPropertyValue('--action-secondary') || csFx.getPropertyValue('--accent-secondary') || '').trim();
        var priCol = (csFx.getPropertyValue('--action-primary') || '').trim();
        var dotPri = priCol || 'rgba(0,87,255,0.88)';
        var dotSec = secCol || 'rgba(14,165,233,0.88)';
        var tick = function(){
          if (document.hidden || reduced) { cancelAllMotionRafs(); return; }
          ctx.clearRect(0, 0, w, h);
          phase += 0.016;
          if (kind === 'aurora') {
            var gx = w * (0.35 + 0.18 * Math.sin(phase * 0.7));
            var gy = h * (0.45 + 0.15 * Math.cos(phase * 0.5));
            var g = ctx.createRadialGradient(gx, gy, 20, gx, gy, Math.max(w, h) * 0.55);
            g.addColorStop(0, 'rgba(0,87,255,0.22)'); g.addColorStop(0.55, 'rgba(14,165,233,0.16)'); g.addColorStop(1, 'rgba(247,245,240,0)');
            ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
          }
          for (var a = 0; a < nodes.length; a++) {
            var n = nodes[a];
            if (!reduced) {
              var pdx = pointer.x - n.x, pdy = pointer.y - n.y, pd2 = pdx * pdx + pdy * pdy;
              if (pointer.x > 0 && pd2 > 16 && pd2 < 32000) { n.x += pdx * 0.012; n.y += pdy * 0.012; }
              n.x = (n.x + n.vx + w) % w; n.y = (n.y + n.vy + h) % h;
            }
            ctx.fillStyle = a % 3 === 0 ? dotSec : dotPri;
            ctx.beginPath(); ctx.arc(n.x, n.y, 2.6, 0, Math.PI * 2); ctx.fill();
            for (var b = a + 1; b < nodes.length; b++) {
              var m = nodes[b], dx = n.x - m.x, dy = n.y - m.y, d2 = dx * dx + dy * dy;
              if (d2 < 18500) {
                ctx.strokeStyle = 'rgba(0,87,255,' + ((1 - d2 / 18500) * 0.36).toFixed(3) + ')'; ctx.lineWidth = 1.15;
                ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.lineTo(m.x, m.y); ctx.stroke();
              }
            }
          }
          if (!reduced && typeof requestAnimationFrame === 'function') trackRaf(requestAnimationFrame(tick));
        };
        tick();
      }
    }
  });
  window.addEventListener('input', function(ev){
    var sc = ev.target && ev.target.closest ? ev.target.closest('[data-cowok-motion="hyperframes-scrubber"]') : null;
    if (sc) {
      var st = (sc.closest && sc.closest('[data-cowok-storyboard],[data-hf-stage]')) || document;
      syncStoryboardProgress(st, sc.value || sc.getAttribute('aria-valuenow') || 0);
    }
  }, true);
  window.addEventListener('click', function(ev){
    var target = ev.target;
    var playBtn = target && target.closest ? target.closest('[data-cowok-motion="hyperframes-play"],[data-hf-action="replay"]') : null;
    if (playBtn) toggleHyperframesPlay(playBtn);
    var scrubEl = target && target.closest ? target.closest('[data-cowok-motion="hyperframes-scrubber"]') : null;
    if (scrubEl && scrubEl.tagName !== 'INPUT') {
      var stHost = (scrubEl.closest && scrubEl.closest('[data-cowok-storyboard],[data-hf-stage]')) || document;
      var sr = scrubEl.getBoundingClientRect ? scrubEl.getBoundingClientRect() : null;
      var cur = Number(scrubEl.getAttribute('aria-valuenow') || '0') || 0;
      var nextVal = (sr && sr.width > 0 && typeof ev.clientX === 'number')
        ? Math.round(((ev.clientX - sr.left) / sr.width) * 100)
        : ((cur + 10) > 100 ? 0 : cur + 10);
      syncStoryboardProgress(stHost, nextVal);
    }
    var tabBtn = target && target.closest ? target.closest('[data-cowok-tab]') : null;
    if (tabBtn) {
      var tabId = tabBtn.getAttribute('data-cowok-tab');
      var group = tabBtn.closest('[data-cowok-motion="tabs"]') || document;
      group.querySelectorAll('[data-cowok-tab]').forEach(function(b){
        var active = b.getAttribute('data-cowok-tab') === tabId;
        b.setAttribute('aria-selected', String(active));
        b.classList.toggle('active', active);
        b.classList.toggle('is-active', active);
      });
      group.querySelectorAll('[data-cowok-tab-panel],[data-cowok-panel]').forEach(function(p){
        var pid = p.getAttribute('data-cowok-tab-panel') || p.getAttribute('data-cowok-panel');
        var show = pid === tabId;
        p.hidden = !show;
        p.classList.toggle('active', show);
        p.classList.toggle('is-active', show);
      });
    }
    var accBtn = target && target.closest ? target.closest('[data-cowok-accordion-trigger]') : null;
    if (accBtn) {
      var accKey = (accBtn.getAttribute('data-cowok-accordion-trigger') || '').trim();
      var escAcc = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
        ? CSS.escape(accKey)
        : String(accKey).replace(/(["\\])/g, '\\$1');
      var accPanel = accKey ? document.querySelector('[data-cowok-accordion-panel="' + escAcc + '"]') : null;
      if (accPanel) { accPanel.hidden = !accPanel.hidden; accBtn.setAttribute('aria-expanded', String(!accPanel.hidden)); }
    }
    var pricingBtn = target && target.closest ? target.closest('[data-cowok-motion="pricing-toggle"],[data-cowok-billing]') : null;
    if (pricingBtn) {
      var toggleHost = (pricingBtn.closest && pricingBtn.closest('[data-cowok-motion="pricing-toggle"]')) || pricingBtn;
      var explicitBilling = pricingBtn.getAttribute('data-cowok-billing');
      var annual = explicitBilling ? explicitBilling === 'annual' : toggleHost.getAttribute('data-annual') !== 'true';
      toggleHost.setAttribute('data-annual', String(annual));
      toggleHost.querySelectorAll('[data-cowok-billing]').forEach(function(b){
        var isOn = (b.getAttribute('data-cowok-billing') === 'annual') === annual;
        b.setAttribute('aria-pressed', String(isOn));
        b.classList.toggle('active', isOn);
        b.classList.toggle('is-active', isOn);
      });
      document.querySelectorAll('[data-cowok-billing-label],[data-cowok-label-annual],[data-cowok-label-monthly]').forEach(function(lbl){
        var txt = lbl.getAttribute(annual ? 'data-cowok-label-annual' : 'data-cowok-label-monthly');
        if (txt !== null) lbl.textContent = txt;
      });
      document.querySelectorAll('[data-cowok-price-annual],[data-cowok-price-monthly],[data-cowok-price],[data-annual],[data-monthly]').forEach(function(p){
        if (String(p.getAttribute('data-cowok-motion') || '').trim().toLowerCase() === 'pricing-toggle' || p.hasAttribute('data-cowok-billing')) return;
        var nv = p.getAttribute(annual ? 'data-cowok-price-annual' : 'data-cowok-price-monthly') || p.getAttribute(annual ? 'data-annual' : 'data-monthly');
        if (nv !== null) p.textContent = nv;
      });
    }
    var openBtn = target && target.closest ? target.closest('[data-cowok-modal-open],[data-cowok-motion="modal-open"]') : null;
    if (openBtn) {
      var mid = (openBtn.getAttribute('data-cowok-modal-open') || openBtn.getAttribute('data-cowok-target') || '').trim();
      if (mid) {
        var normMid = mid.replace(/^[#.]+/, '');
        var escRaw = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
          ? CSS.escape(mid)
          : String(mid).replace(/(["\\])/g, '\\$1');
        var escNorm = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
          ? CSS.escape(normMid)
          : String(normMid).replace(/(["\\])/g, '\\$1');
        var mEl = (mid.charAt(0) === '#' && normMid ? document.getElementById(normMid) : (mid.charAt(0) === '.' && normMid ? document.querySelector('.' + escNorm) : null))
          || document.querySelector('[data-cowok-modal="' + escRaw + '"]')
          || (normMid ? document.querySelector('[data-cowok-modal="' + escNorm + '"]') : null)
          || (normMid ? document.getElementById(normMid) : null);
        if (mEl) { mEl.removeAttribute('hidden'); mEl.setAttribute('data-open', 'true'); mEl.setAttribute('aria-hidden', 'false'); }
      }
    }
    var closeBtn = target && target.closest ? target.closest('[data-cowok-modal-close],[data-cowok-motion="modal-close"]') : null;
    if (closeBtn) {
      var hm = closeBtn.closest('[data-cowok-modal]');
      if (hm) { hm.setAttribute('data-open', 'false'); hm.setAttribute('aria-hidden', 'true'); hm.hidden = true; }
    } else if (target && target.hasAttribute && target.hasAttribute('data-cowok-modal')) {
      target.setAttribute('data-open', 'false'); target.setAttribute('aria-hidden', 'true'); target.hidden = true;
    }
    var navEl = target && target.closest ? target.closest('[data-cowok-nav]') : null;
    if (navEl && navEl.tagName !== 'A') {
      var navId = String(navEl.getAttribute('data-cowok-nav') || '').replace(/^#/, '').trim();
      if (navId) {
        var navScope = (navEl.closest && navEl.closest('nav,header,aside')) || navEl.parentElement || document;
        navScope.querySelectorAll('[data-cowok-nav]').forEach(function(sib) {
          if (sib === navEl) sib.setAttribute('aria-current', 'page');
          else sib.removeAttribute('aria-current');
        });
        var escNav = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
          ? CSS.escape(navId)
          : navId.replace(/(["\\])/g, '\\$1');
        var navModal = document.querySelector('[data-cowok-modal="' + escNav + '"]');
        var dest = document.getElementById(navId) || document.querySelector('[data-cowok-screen="' + escNav + '"]');
        if (navModal) {
          navModal.removeAttribute('hidden');
          navModal.setAttribute('data-open', 'true');
          navModal.setAttribute('aria-hidden', 'false');
        } else if (dest && dest.hasAttribute('data-cowok-modal')) {
          dest.removeAttribute('hidden');
          dest.setAttribute('data-open', 'true');
          dest.setAttribute('aria-hidden', 'false');
        } else if (dest) {
          dest.setAttribute('data-active', 'true');
          if (dest.scrollIntoView) dest.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
        }
      }
    }
  }, true);
  window.addEventListener('keydown', function(ev){
    var sc = ev.target && ev.target.closest ? ev.target.closest('[data-cowok-motion="hyperframes-scrubber"],[role="slider"]') : null;
    if (sc) {
      var stHost = (sc.closest && sc.closest('[data-cowok-storyboard],[data-hf-stage]')) || document;
      var minV = Number(sc.getAttribute('aria-valuemin') || '0') || 0;
      var maxV = Number(sc.getAttribute('aria-valuemax') || '100') || 100;
      var curV = Number(sc.getAttribute('aria-valuenow') || sc.value || '0') || 0;
      var step = ev.shiftKey ? 10 : 5;
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); syncStoryboardProgress(stHost, Math.max(minV, curV - step)); }
      else if (ev.key === 'ArrowRight') { ev.preventDefault(); syncStoryboardProgress(stHost, Math.min(maxV, curV + step)); }
      else if (ev.key === 'Home') { ev.preventDefault(); syncStoryboardProgress(stHost, minV); }
      else if (ev.key === 'End') { ev.preventDefault(); syncStoryboardProgress(stHost, maxV); }
      else if (ev.key === ' ' || ev.code === 'Space' || ev.key === 'Enter') {
        ev.preventDefault();
        var pb = stHost.querySelector('[data-cowok-motion="hyperframes-play"],[data-hf-action="replay"]');
        if (pb) toggleHyperframesPlay(pb);
      }
    }
    if (ev.key === 'Escape') {
      document.querySelectorAll('[data-cowok-modal][data-open="true"]').forEach(function(m){ m.setAttribute('data-open', 'false'); m.setAttribute('aria-hidden', 'true'); m.hidden = true; });
    }
  });
  function updateScroll() {
    var sh = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    var ratio = Math.max(0, Math.min(1, window.scrollY / sh));
    document.documentElement.style.setProperty('--cowok-scroll-progress', ratio.toFixed(4));
    for (var i = 0; i < parallaxEls.length; i++) {
      var pel = parallaxEls[i], rect = pel.getBoundingClientRect();
      var shift = Math.max(-24, Math.min(24, ((rect.top + rect.height * 0.5) - window.innerHeight * 0.5) * -0.04));
      pel.style.transform = 'translate3d(0,' + shift.toFixed(1) + 'px,0)';
    }
  }
  window.addEventListener('scroll', updateScroll, { passive: true });
  updateScroll();
})();
"#;

#[derive(Debug, Error)]
pub enum ExportBundlerError {
    #[error("export artifact exceeds limit of {limit_bytes} bytes (actual: {actual_bytes} bytes)")]
    AssetSizeExceeded {
        actual_bytes: usize,
        limit_bytes: usize,
    },
    #[error(
        "offline export blocked: {count} external network reference(s) remained after sanitization"
    )]
    ExternalCdnLeak { count: usize },
    #[error("failed to rewrite HTML for offline bundle: {0}")]
    HtmlRewrite(String),
    #[error("invalid export input: {0}")]
    InvalidInput(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportInteractiveContractDefect {
    pub code: String,
    pub selector: String,
    pub control_kind: String,
    pub message: String,
}

/// Static pre-finalize validator for `data-cowok-motion` allowlist parity and control-to-target
/// pairing invariants (used by both `bundle_offline_html` and `plugin_host::motion_qc::InteractiveContractLinter`).
pub fn check_export_interactive_contracts(html: &str) -> Vec<ExportInteractiveContractDefect> {
    use markup5ever_rcdom::{Handle, NodeData};

    #[derive(Default)]
    struct ScanState {
        motion_kinds: Vec<(String, String)>,
        modal_opens: Vec<String>,
        modal_targets: Vec<String>,
        tab_triggers: Vec<(usize, String)>,
        tab_panels: Vec<(usize, String)>,
        acc_triggers: Vec<String>,
        acc_panels: Vec<String>,
        has_pricing_toggle: bool,
        has_price_target: bool,
        has_scrubber: bool,
        has_hf_frame: bool,
        scrubbers_missing_a11y: Vec<String>,
        next_tab_group: usize,
    }

    fn attr_val(attrs: &[html5ever::Attribute], name: &str) -> Option<String> {
        attrs
            .iter()
            .find(|a| AsRef::<str>::as_ref(&a.name.local).eq_ignore_ascii_case(name))
            .map(|a| a.value.to_string())
    }

    fn walk(handle: &Handle, current_tab_group: usize, st: &mut ScanState) {
        let mut child_tab_group = current_tab_group;
        if let NodeData::Element { name, attrs, .. } = &handle.data {
            let tag = AsRef::<str>::as_ref(&name.local).to_ascii_lowercase();
            let attrs_ref = attrs.borrow();
            let motion = attr_val(&attrs_ref, "data-cowok-motion");
            if let Some(ref raw_kind) = motion {
                let kind = raw_kind.trim().to_ascii_lowercase();
                st.motion_kinds.push((tag.clone(), kind.clone()));
                if kind == "tabs" {
                    st.next_tab_group += 1;
                    child_tab_group = st.next_tab_group;
                } else if kind == "pricing-toggle" {
                    st.has_pricing_toggle = true;
                } else if kind == "hyperframes-scrubber" {
                    st.has_scrubber = true;
                    let is_range = tag == "input"
                        && attr_val(&attrs_ref, "type")
                            .is_some_and(|t| t.trim().eq_ignore_ascii_case("range"));
                    if !is_range {
                        let has_slider = attr_val(&attrs_ref, "role")
                            .is_some_and(|v| v.trim().eq_ignore_ascii_case("slider"));
                        let has_tabindex =
                            attr_val(&attrs_ref, "tabindex").is_some_and(|v| v.trim() == "0");
                        let has_min = attr_val(&attrs_ref, "aria-valuemin")
                            .is_some_and(|v| !v.trim().is_empty());
                        let has_max = attr_val(&attrs_ref, "aria-valuemax")
                            .is_some_and(|v| !v.trim().is_empty());
                        let has_now = attr_val(&attrs_ref, "aria-valuenow")
                            .is_some_and(|v| !v.trim().is_empty());
                        if !(has_slider && has_tabindex && has_min && has_max && has_now) {
                            st.scrubbers_missing_a11y
                                .push(format!("{tag}[data-cowok-motion=\"hyperframes-scrubber\"]"));
                        }
                    }
                }
            }
            if attr_val(&attrs_ref, "data-cowok-frame").is_some()
                || attr_val(&attrs_ref, "data-hf-frame").is_some()
                || attr_val(&attrs_ref, "data-cowok-scene").is_some()
                || attr_val(&attrs_ref, "data-hf-stage").is_some()
                || attr_val(&attrs_ref, "data-cowok-storyboard").is_some()
            {
                st.has_hf_frame = true;
            }
            if let Some(mid) = attr_val(&attrs_ref, "data-cowok-modal-open") {
                st.modal_opens.push(mid.trim().to_string());
            } else if motion
                .as_deref()
                .is_some_and(|m| m.trim().eq_ignore_ascii_case("modal-open"))
            {
                let tid = attr_val(&attrs_ref, "data-cowok-target")
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                st.modal_opens.push(tid);
            }
            if let Some(mid) = attr_val(&attrs_ref, "data-cowok-modal") {
                let resolved = if mid.trim().is_empty() {
                    attr_val(&attrs_ref, "id").unwrap_or_default()
                } else {
                    mid
                };
                st.modal_targets.push(resolved.trim().to_string());
            }
            if let Some(tid) = attr_val(&attrs_ref, "data-cowok-tab") {
                st.tab_triggers
                    .push((child_tab_group, tid.trim().to_string()));
            }
            if let Some(pid) = attr_val(&attrs_ref, "data-cowok-tab-panel")
                .or_else(|| attr_val(&attrs_ref, "data-cowok-panel"))
            {
                st.tab_panels
                    .push((child_tab_group, pid.trim().to_string()));
            }
            if let Some(aid) = attr_val(&attrs_ref, "data-cowok-accordion-trigger") {
                st.acc_triggers.push(aid.trim().to_string());
            }
            if let Some(apid) = attr_val(&attrs_ref, "data-cowok-accordion-panel") {
                st.acc_panels.push(apid.trim().to_string());
            }
            if attr_val(&attrs_ref, "data-cowok-billing").is_some() {
                st.has_pricing_toggle = true;
            }
            if attr_val(&attrs_ref, "data-cowok-price-annual").is_some()
                || attr_val(&attrs_ref, "data-cowok-price-monthly").is_some()
                || attr_val(&attrs_ref, "data-annual").is_some()
                || attr_val(&attrs_ref, "data-monthly").is_some()
            {
                // Avoid counting the toggle host's own `data-annual` attribute as a price target.
                if !motion
                    .as_deref()
                    .is_some_and(|m| m.trim().eq_ignore_ascii_case("pricing-toggle"))
                {
                    st.has_price_target = true;
                }
            }
        }
        for child in handle.children.borrow().iter() {
            walk(child, child_tab_group, st);
        }
    }

    let dom = crate::patcher::parse_html5_dom(html);
    let mut st = ScanState::default();
    walk(&dom.document, 0, &mut st);

    let mut defects = Vec::new();
    for (tag, kind) in &st.motion_kinds {
        if !COWOK_PARITY_MOTION_KINDS.contains(&kind.as_str()) {
            defects.push(ExportInteractiveContractDefect {
                code: "UNPAIRED_TARGET".to_string(),
                selector: format!("{tag}[data-cowok-motion=\"{kind}\"]"),
                control_kind: kind.clone(),
                message: format!(
                    "Unsupported data-cowok-motion kind '{kind}' not in parity runtime allowlist"
                ),
            });
        }
        if kind == "hyperframes-play" && !st.has_scrubber && !st.has_hf_frame {
            defects.push(ExportInteractiveContractDefect {
                code: "UNPAIRED_TARGET".to_string(),
                selector: format!("{tag}[data-cowok-motion=\"hyperframes-play\"]"),
                control_kind: "hyperframes-play".to_string(),
                message: "hyperframes-play requires a paired hyperframes-scrubber or storyboard frame target".to_string(),
            });
        }
    }

    for sel in &st.scrubbers_missing_a11y {
        defects.push(ExportInteractiveContractDefect {
            code: "MISSING_REDUCED_MOTION_A11Y".to_string(),
            selector: sel.clone(),
            control_kind: "hyperframes-scrubber".to_string(),
            message: "hyperframes-scrubber must declare role=\"slider\", tabindex=\"0\", aria-valuemin, aria-valuemax, and aria-valuenow (or use <input type=\"range\">)".to_string(),
        });
    }

    for mid in &st.modal_opens {
        let norm = mid.trim_start_matches(['#', '.']);
        let paired = !mid.is_empty()
            && !norm.is_empty()
            && st.modal_targets.iter().any(|t| {
                let t_norm = t.trim_start_matches(['#', '.']);
                t == mid || t == norm || (!t_norm.is_empty() && t_norm == norm)
            });
        if !paired {
            defects.push(ExportInteractiveContractDefect {
                code: "UNPAIRED_TARGET".to_string(),
                selector: format!("[data-cowok-modal-open=\"{mid}\"]"),
                control_kind: "modal-open".to_string(),
                message: if mid.is_empty() {
                    "Modal trigger [data-cowok-modal-open] must declare a non-empty target id"
                        .to_string()
                } else {
                    format!(
                        "Modal trigger '{mid}' has no matching [data-cowok-modal=\"{mid}\"] target"
                    )
                },
            });
        }
    }

    if st.has_pricing_toggle && !st.has_price_target {
        defects.push(ExportInteractiveContractDefect {
            code: "UNPAIRED_TARGET".to_string(),
            selector: "[data-cowok-motion=\"pricing-toggle\"]".to_string(),
            control_kind: "pricing-toggle".to_string(),
            message: "pricing-toggle requires at least one price target ([data-cowok-price-annual]/[data-cowok-price-monthly] or [data-annual]/[data-monthly])".to_string(),
        });
    }

    for (group_id, tid) in &st.tab_triggers {
        let matched = !tid.is_empty()
            && if *group_id == 0 {
                st.tab_panels.iter().any(|(_, pid)| pid == tid)
            } else {
                st.tab_panels
                    .iter()
                    .any(|(pg, pid)| pg == group_id && pid == tid)
            };
        if !matched {
            defects.push(ExportInteractiveContractDefect {
                code: "UNPAIRED_TARGET".to_string(),
                selector: format!("[data-cowok-tab=\"{tid}\"]"),
                control_kind: "tabs".to_string(),
                message: format!("Tab trigger '{tid}' has no matching [data-cowok-tab-panel=\"{tid}\"] or [data-cowok-panel=\"{tid}\"] in its tabs container"),
            });
        }
    }

    for aid in &st.acc_triggers {
        if aid.is_empty() || !st.acc_panels.iter().any(|p| p == aid) {
            defects.push(ExportInteractiveContractDefect {
                code: "UNPAIRED_TARGET".to_string(),
                selector: format!("[data-cowok-accordion-trigger=\"{aid}\"]"),
                control_kind: "accordion".to_string(),
                message: format!(
                    "Accordion trigger '{aid}' has no matching [data-cowok-accordion-panel=\"{aid}\"]"
                ),
            });
        }
    }

    defects
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineHtmlInput {
    pub title: String,
    pub html: String,
    #[serde(default)]
    pub inline_css: Option<String>,
    #[serde(default)]
    pub cas_assets: BTreeMap<String, String>,
    #[serde(default)]
    pub enable_presenter: bool,
    #[serde(default)]
    pub enable_motion_runtime: Option<bool>,
    #[serde(default)]
    pub max_bytes: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineHtmlBundle {
    pub file_name: String,
    pub html_content: String,
    pub sha256: String,
    pub byte_size: usize,
    pub external_cdn_refs_count: usize,
    pub stripped_external_refs_count: usize,
    pub presenter_enabled: bool,
    pub slide_count: usize,
    pub svg_count: usize,
    pub broken_svg_count: usize,
    pub inline_assets_count: usize,
    pub broken_cas_assets_count: usize,
    pub csp_header: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VectorPdfSlide {
    pub heading: String,
    #[serde(default)]
    pub body_lines: Vec<String>,
    #[serde(default)]
    pub footer: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VectorPdfInput {
    pub title: String,
    #[serde(default)]
    pub slides: Vec<VectorPdfSlide>,
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub max_bytes: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VectorPdfBundle {
    pub file_name: String,
    pub pdf_base64: String,
    pub sha256: String,
    pub byte_size: usize,
    pub page_count: usize,
    pub width_pt: f64,
    pub height_pt: f64,
    pub engine: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtraHandoffFile {
    pub path: String,
    pub mime_type: String,
    pub content: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeveloperHandoffInput {
    pub project_name: String,
    #[serde(default)]
    pub spec_markdown: Option<String>,
    #[serde(default)]
    pub design_tokens_css: Option<String>,
    #[serde(default)]
    pub design_tokens_json: Option<String>,
    #[serde(default)]
    pub screen_tsx: Option<String>,
    #[serde(default)]
    pub html_source: Option<String>,
    #[serde(default)]
    pub e2e_spec_ts: Option<String>,
    #[serde(default)]
    pub extra_files: Vec<ExtraHandoffFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeveloperHandoffFile {
    pub path: String,
    pub mime_type: String,
    pub byte_size: usize,
    pub sha256: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeveloperHandoffBundle {
    pub file_name: String,
    pub sha256: String,
    pub byte_size: usize,
    pub files: Vec<DeveloperHandoffFile>,
}

#[derive(Default)]
struct RewriteStats {
    stripped_external_refs: usize,
    slide_count: usize,
    svg_count: usize,
    broken_svg_count: usize,
    inline_assets_count: usize,
    broken_cas_assets_count: usize,
    head_injected: bool,
    body_injected: bool,
    cumulative_bytes: usize,
    size_exceeded: Option<usize>,
    warnings: Vec<String>,
}

impl RewriteStats {
    fn account_growth(&mut self, added_bytes: usize, limit: usize) -> Result<(), String> {
        self.cumulative_bytes = self.cumulative_bytes.saturating_add(added_bytes);
        if self.cumulative_bytes > limit {
            self.size_exceeded = Some(self.cumulative_bytes);
            return Err("ASSET_SIZE_EXCEEDED".to_string());
        }
        Ok(())
    }
}

fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = sha256_bytes(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// Computes the canonical hardened CSP header value for an offline HTML bundle,
/// pinning the Stageshow runtime script by its exact SHA-256 digest instead of `'unsafe-inline'`.
pub fn build_offline_csp_header(enable_presenter: bool) -> String {
    build_offline_csp_header_with_motion(enable_presenter, false)
}

pub fn build_offline_csp_header_with_motion(
    enable_presenter: bool,
    enable_motion_runtime: bool,
) -> String {
    build_offline_csp_header_full(enable_presenter, enable_motion_runtime, false)
}

pub fn build_offline_csp_header_full(
    enable_presenter: bool,
    enable_motion_runtime: bool,
    enable_micro_runtime: bool,
) -> String {
    build_offline_csp_header_with_fx(
        enable_presenter,
        enable_motion_runtime,
        enable_micro_runtime,
        false,
    )
}

pub fn build_offline_csp_header_with_fx(
    enable_presenter: bool,
    enable_motion_runtime: bool,
    enable_micro_runtime: bool,
    enable_fx_runtime: bool,
) -> String {
    let mut script_hashes: Vec<String> = Vec::new();
    if enable_presenter {
        let digest = sha256_bytes(STAGESHOW_PRESENTER_JS.as_bytes());
        script_hashes.push(format!("'sha256-{}'", encode_base64(&digest)));
    }
    if enable_motion_runtime {
        let digest = sha256_bytes(COWOK_MOTION_RUNTIME_JS.as_bytes());
        script_hashes.push(format!("'sha256-{}'", encode_base64(&digest)));
    }
    if enable_micro_runtime {
        let digest = sha256_bytes(COWOK_MICRO_AND_ROLLING_JS.as_bytes());
        script_hashes.push(format!("'sha256-{}'", encode_base64(&digest)));
    }
    if enable_fx_runtime {
        let fx_js = crate::fx_wrapper_emitter::build_cowok_fx_runtime_js();
        let digest = sha256_bytes(fx_js.as_bytes());
        script_hashes.push(format!("'sha256-{}'", encode_base64(&digest)));
    }
    if script_hashes.is_empty() {
        format!("{OFFLINE_CSP_CONTENT} script-src 'none';")
    } else {
        format!(
            "{OFFLINE_CSP_CONTENT} script-src {};",
            script_hashes.join(" ")
        )
    }
}

fn slugify_filename(raw: &str, fallback: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in raw.trim().nfd() {
        let mapped = match ch {
            'đ' | 'Đ' => Some('d'),
            c if c.is_ascii_alphanumeric() => Some(c.to_ascii_lowercase()),
            c if ('\u{0300}'..='\u{036F}').contains(&c) => None, // strip combining diacritics
            _ => {
                if !last_dash && !out.is_empty() {
                    out.push('-');
                    last_dash = true;
                }
                None
            }
        };
        if let Some(m) = mapped {
            out.push(m);
            last_dash = false;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    let base = if trimmed.is_empty() {
        fallback.to_string()
    } else if trimmed.len() > 64 {
        trimmed[..64].trim_end_matches('-').to_string()
    } else {
        trimmed
    };
    if base.is_empty() {
        fallback.to_string()
    } else {
        base
    }
}

fn escape_html_text_basic(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn normalize_uri_for_scheme_check(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_ascii_control() && !c.is_ascii_whitespace())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn is_dangerous_uri(raw: &str) -> bool {
    let norm = normalize_uri_for_scheme_check(raw);
    norm.starts_with("javascript:")
        || norm.starts_with("vbscript:")
        || norm.starts_with("data:text/html")
        || norm.starts_with("data:application/xhtml+xml")
}

fn is_external_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let decoded = decode_css_escapes_all(trimmed);
    let norm = normalize_uri_for_scheme_check(&decoded);
    norm.starts_with("http://") || norm.starts_with("https://") || norm.starts_with("//")
}

fn is_valid_data_uri(raw: &str) -> bool {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("data:") || is_dangerous_uri(trimmed) {
        return false;
    }
    match trimmed.split_once(',') {
        Some((meta, payload)) => {
            let meta_ok = meta.len() >= 5;
            let payload_trimmed = payload.trim();
            if !meta_ok || payload_trimmed.is_empty() {
                return false;
            }
            if meta.to_ascii_lowercase().contains(";base64") {
                payload_trimmed.bytes().all(|b| {
                    b.is_ascii_alphanumeric()
                        || matches!(b, b'+' | b'/' | b'=' | b'-' | b'_' | b'\n' | b'\r' | b' ')
                })
            } else {
                true
            }
        }
        None => false,
    }
}

fn is_valid_svg_viewbox(raw: &str) -> bool {
    let parts: Vec<&str> = raw
        .split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|p| !p.is_empty())
        .collect();
    if parts.len() != 4 {
        return false;
    }
    let nums: Result<Vec<f64>, _> = parts.iter().map(|p| p.parse::<f64>()).collect();
    match nums {
        Ok(v) => v.iter().all(|n| n.is_finite()) && v[2] > 0.0 && v[3] > 0.0,
        Err(_) => false,
    }
}

/// Neutralizes case-insensitive `</style` sequences inside CSS fail-closed by truncating at
/// the breakout attempt so neither `</style` nor any trailing injected `<script>` payload survives.
fn neutralize_style_breakout(css: &str) -> String {
    let lower = css.to_ascii_lowercase();
    if let Some(pos) = lower.find("</style") {
        let mut out = String::with_capacity(pos + 36);
        out.push_str(&css[..pos]);
        out.push_str("/* offline-stripped-style-close */");
        out
    } else {
        css.to_string()
    }
}

/// Strips CSS comments (`/* ... */`) and NUL bytes fail-closed: an unclosed `/*` drops the
/// remainder of the stylesheet so obfuscated tokens cannot hide past it.
fn strip_css_comments_scrub(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    let mut in_single = false;
    let mut in_double = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == 0 {
            i += 1;
            continue;
        }
        if !in_single && !in_double && i + 1 < bytes.len() && b == b'/' && bytes[i + 1] == b'*' {
            i += 2;
            let mut closed = false;
            while i + 1 < bytes.len() {
                if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                    i += 2;
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                // Fail-closed on unclosed CSS comment
                break;
            }
            out.push(' ');
            continue;
        }
        if b == b'\\' && i + 1 < bytes.len() {
            let ch = input[i..].chars().next().unwrap_or('\\');
            out.push(ch);
            i += ch.len_utf8();
            if i < bytes.len() {
                let next_ch = input[i..].chars().next().unwrap_or(' ');
                out.push(next_ch);
                i += next_ch.len_utf8();
            }
            continue;
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        }
        let ch = input[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Decodes CSS backslash escapes (1-6 hex digits + optional whitespace, or single-char escape).
/// When `preserve_string_quotes` is true, keeps `\"`, `\'`, and `\\` escaped inside quoted strings.
fn decode_css_escapes(input: &str, preserve_string_quotes: bool) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    let mut in_single = false;
    let mut in_double = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' {
            if i + 1 >= bytes.len() {
                i += 1;
                continue;
            }
            let next_b = bytes[i + 1];
            // Line continuation
            if next_b == b'\n' || next_b == b'\x0c' {
                i += 2;
                continue;
            }
            if next_b == b'\r' {
                i += if i + 2 < bytes.len() && bytes[i + 2] == b'\n' {
                    3
                } else {
                    2
                };
                continue;
            }
            if next_b.is_ascii_hexdigit() {
                let mut j = i + 1;
                let mut val: u32 = 0;
                while j < bytes.len() && j - (i + 1) < 6 && bytes[j].is_ascii_hexdigit() {
                    let digit = match bytes[j] {
                        b'0'..=b'9' => (bytes[j] - b'0') as u32,
                        b'a'..=b'f' => (bytes[j] - b'a' + 10) as u32,
                        b'A'..=b'F' => (bytes[j] - b'A' + 10) as u32,
                        _ => 0,
                    };
                    val = (val << 4) | digit;
                    j += 1;
                }
                // Consume optional single whitespace after hex escape
                if j < bytes.len() {
                    if bytes[j] == b'\r' && j + 1 < bytes.len() && bytes[j + 1] == b'\n' {
                        j += 2;
                    } else if matches!(bytes[j], b' ' | b'\t' | b'\n' | b'\r' | b'\x0c') {
                        j += 1;
                    }
                }
                let decoded = if val == 0 || val > 0x10FFFF {
                    '\u{FFFD}'
                } else {
                    char::from_u32(val).unwrap_or('\u{FFFD}')
                };
                if preserve_string_quotes
                    && (in_single || in_double)
                    && matches!(decoded, '"' | '\'' | '\\')
                {
                    out.push('\\');
                    out.push(decoded);
                } else {
                    out.push(decoded);
                }
                i = j;
                continue;
            } else {
                let ch = input[i + 1..].chars().next().unwrap_or(' ');
                if preserve_string_quotes
                    && (in_single || in_double)
                    && matches!(ch, '"' | '\'' | '\\')
                {
                    out.push('\\');
                    out.push(ch);
                } else {
                    out.push(ch);
                }
                i += 1 + ch.len_utf8();
                continue;
            }
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        }
        let ch = input[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn decode_css_escapes_all(input: &str) -> String {
    decode_css_escapes(input, false)
}

/// Checks if `bytes[pos..]` starts with `ascii_lower_needle` (case-insensitive) and is not
/// immediately preceded by an identifier character (`[a-zA-Z0-9_-]`).
fn matches_css_func_at(bytes: &[u8], pos: usize, ascii_lower_needle: &[u8]) -> bool {
    if pos + ascii_lower_needle.len() > bytes.len() {
        return false;
    }
    if pos > 0 {
        let prev = bytes[pos - 1];
        if prev.is_ascii_alphanumeric() || prev == b'-' || prev == b'_' {
            return false;
        }
    }
    bytes[pos..pos + ascii_lower_needle.len()]
        .iter()
        .zip(ascii_lower_needle.iter())
        .all(|(a, b)| a.to_ascii_lowercase() == *b)
}

/// Finds the matching closing `)` for an open `(` at `open_paren_idx`, respecting quoted strings
/// and nested parentheses. Returns the index of `)` or `None` if unclosed.
fn find_matching_css_paren(s: &str, open_paren_idx: usize) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut i = open_paren_idx + 1;
    let mut depth = 1usize;
    let mut in_single = false;
    let mut in_double = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            i += 2;
            continue;
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        } else if !in_single && !in_double {
            if b == b'(' {
                depth += 1;
            } else if b == b')' {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
        }
        i += 1;
    }
    None
}

/// Splits a comma-separated CSS argument list (e.g. inside `image-set(...)`) respecting quotes and parens.
fn split_css_top_level_commas(s: &str) -> Vec<&str> {
    let bytes = s.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut i = 0usize;
    let mut depth = 0usize;
    let mut in_single = false;
    let mut in_double = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            i += 2;
            continue;
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        } else if !in_single && !in_double {
            match b {
                b'(' => depth += 1,
                b')' => depth = depth.saturating_sub(1),
                b',' if depth == 0 => {
                    parts.push(&s[start..i]);
                    start = i + 1;
                }
                _ => {}
            }
        }
        i += 1;
    }
    parts.push(&s[start..]);
    parts
}

/// Extracts quoted string literal tokens from a CSS expression (used for bare URLs inside `image-set`).
fn css_entry_has_external_url(entry: &str) -> bool {
    let bytes = entry.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' || b == b'\'' {
            let quote = b;
            let start = i + 1;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' && i + 1 < bytes.len() {
                    i += 2;
                    continue;
                }
                if bytes[i] == quote {
                    break;
                }
                i += 1;
            }
            let lit = &entry[start..i.min(bytes.len())];
            if is_external_url(lit) || is_dangerous_uri(lit) {
                return true;
            }
        } else if matches_css_func_at(bytes, i, b"url(") {
            if let Some(close) = find_matching_css_paren(entry, i + 3) {
                let inner = entry[i + 4..close]
                    .trim()
                    .trim_matches(|c| c == '"' || c == '\'');
                if is_external_url(inner) || is_dangerous_uri(inner) {
                    return true;
                }
                i = close;
            }
        }
        i += 1;
    }
    false
}

/// Strips CSS comments, decodes CSS backslash escapes, removes external `@import` statements
/// (respecting quotes/parens so `;` inside query strings cannot bypass), neutralizes external
/// `url(...)` and `image-set(...)` / `-webkit-image-set(...)` references in $O(N)$, and
/// neutralizes `</style` breakouts.
fn strip_external_css_urls(css: &str) -> (String, usize) {
    let uncommented = strip_css_comments_scrub(css);
    let decoded = decode_css_escapes(&uncommented, true);
    let mut stripped = 0usize;

    // 1. Single-pass O(N) @import stripping respecting quotes & parens
    let mut after_imports = String::with_capacity(decoded.len());
    let bytes = decoded.as_bytes();
    let mut i = 0usize;
    let mut in_single = false;
    let mut in_double = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            let ch = decoded[i..].chars().next().unwrap_or('\\');
            after_imports.push(ch);
            i += ch.len_utf8();
            if i < bytes.len() {
                let next_ch = decoded[i..].chars().next().unwrap_or(' ');
                after_imports.push(next_ch);
                i += next_ch.len_utf8();
            }
            continue;
        }
        if !in_single
            && !in_double
            && i + 7 <= bytes.len()
            && bytes[i..i + 7].eq_ignore_ascii_case(b"@import")
            && (i + 7 == bytes.len()
                || !bytes[i + 7].is_ascii_alphanumeric()
                    && bytes[i + 7] != b'-'
                    && bytes[i + 7] != b'_')
        {
            // Scan forward to the terminating `;` outside quotes and parens (or `}` / EOF)
            let mut j = i + 7;
            let mut q_single = false;
            let mut q_double = false;
            let mut paren_depth = 0usize;
            while j < bytes.len() {
                let c = bytes[j];
                if c == b'\\' && j + 1 < bytes.len() {
                    j += 2;
                    continue;
                }
                if c == b'\'' && !q_double {
                    q_single = !q_single;
                } else if c == b'"' && !q_single {
                    q_double = !q_double;
                } else if !q_single && !q_double {
                    match c {
                        b'(' => paren_depth += 1,
                        b')' => paren_depth = paren_depth.saturating_sub(1),
                        b';' if paren_depth == 0 => {
                            j += 1;
                            break;
                        }
                        b'}' if paren_depth == 0 => {
                            break;
                        }
                        _ => {}
                    }
                }
                j += 1;
            }
            let stmt = &decoded[i..j];
            let lower_stmt = stmt.to_ascii_lowercase();
            if lower_stmt.contains("http://")
                || lower_stmt.contains("https://")
                || lower_stmt.contains("//")
                || css_entry_has_external_url(stmt)
            {
                stripped += 1;
                after_imports.push_str("/* offline-stripped-import */");
            } else {
                after_imports.push_str(stmt);
            }
            i = j;
            continue;
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        }
        let ch = decoded[i..].chars().next().unwrap_or(' ');
        after_imports.push(ch);
        i += ch.len_utf8();
    }

    // 2. Single-pass O(N) stripping of external image-set(...) / -webkit-image-set(...) and url(...)
    let mut out = String::with_capacity(after_imports.len());
    let b2 = after_imports.as_bytes();
    let mut k = 0usize;
    in_single = false;
    in_double = false;

    while k < b2.len() {
        let b = b2[k];
        if b == b'\\' && k + 1 < b2.len() {
            let ch = after_imports[k..].chars().next().unwrap_or('\\');
            out.push(ch);
            k += ch.len_utf8();
            if k < b2.len() {
                let next_ch = after_imports[k..].chars().next().unwrap_or(' ');
                out.push(next_ch);
                k += next_ch.len_utf8();
            }
            continue;
        }
        if !in_single && !in_double {
            // Check image-set( or -webkit-image-set(
            let img_set_prefix: Option<&[u8]> = if matches_css_func_at(b2, k, b"-webkit-image-set(")
            {
                Some(b"-webkit-image-set(")
            } else if matches_css_func_at(b2, k, b"image-set(") {
                Some(b"image-set(")
            } else {
                None
            };

            if let Some(prefix) = img_set_prefix {
                let open_idx = k + prefix.len() - 1;
                if let Some(close_idx) = find_matching_css_paren(&after_imports, open_idx) {
                    let inner = &after_imports[open_idx + 1..close_idx];
                    let entries = split_css_top_level_commas(inner);
                    let mut kept = Vec::new();
                    let mut removed_any = false;
                    for entry in entries {
                        let trimmed = entry.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        if css_entry_has_external_url(trimmed) {
                            stripped += 1;
                            removed_any = true;
                        } else {
                            kept.push(trimmed);
                        }
                    }
                    if removed_any {
                        if kept.is_empty() {
                            out.push_str("none");
                        } else {
                            out.push_str(&after_imports[k..open_idx + 1]);
                            out.push_str(&kept.join(", "));
                            out.push(')');
                        }
                    } else {
                        out.push_str(&after_imports[k..=close_idx]);
                    }
                    k = close_idx + 1;
                    continue;
                } else {
                    // Unclosed image-set( at EOF: CSS Syntax Level 3 auto-closes EOF, so fail closed.
                    let inner = &after_imports[open_idx + 1..];
                    let entries = split_css_top_level_commas(inner);
                    let has_external = entries
                        .iter()
                        .any(|entry| css_entry_has_external_url(entry.trim()));
                    if has_external {
                        stripped += 1;
                        out.push_str("none");
                    } else {
                        out.push_str(&after_imports[k..]);
                    }
                    k = after_imports.len();
                    continue;
                }
            }

            // Check url(...)
            if matches_css_func_at(b2, k, b"url(") {
                let open_idx = k + 3;
                if let Some(close_idx) = find_matching_css_paren(&after_imports, open_idx) {
                    let raw_inner = &after_imports[open_idx + 1..close_idx];
                    let inner = raw_inner.trim().trim_matches(|c| c == '"' || c == '\'');
                    if is_external_url(inner) || is_dangerous_uri(inner) {
                        stripped += 1;
                        out.push_str("none");
                    } else {
                        out.push_str(&after_imports[k..=close_idx]);
                    }
                    k = close_idx + 1;
                    continue;
                } else {
                    // Unclosed url( at EOF: CSS Syntax Level 3 auto-closes EOF, so fail closed.
                    let raw_inner = &after_imports[open_idx + 1..];
                    let inner = raw_inner
                        .trim()
                        .trim_end_matches(';')
                        .trim()
                        .trim_matches(|c| c == '"' || c == '\'');
                    if is_external_url(inner) || is_dangerous_uri(inner) {
                        stripped += 1;
                        out.push_str("none");
                    } else {
                        out.push_str(&after_imports[k..]);
                    }
                    k = after_imports.len();
                    continue;
                }
            }
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        }
        let ch = after_imports[k..].chars().next().unwrap_or(' ');
        out.push(ch);
        k += ch.len_utf8();
    }

    (neutralize_style_breakout(&out), stripped)
}

/// Parses an HTML `srcset` / `imagesrcset` attribute into individual candidate entries,
/// stripping any external (`http://`, `https://`, `//`) or dangerous (`javascript:`, `vbscript:`)
/// entry while preserving valid local / `data:` URI entries (including base64 commas).
fn sanitize_srcset(raw: &str) -> (Option<String>, usize) {
    let bytes = raw.as_bytes();
    let mut i = 0usize;
    let mut kept: Vec<String> = Vec::new();
    let mut stripped = 0usize;

    while i < bytes.len() {
        // Skip leading whitespace and stray commas
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b',') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }

        let url_start = i;
        let starts_data = raw[url_start..]
            .get(..5)
            .is_some_and(|p| p.eq_ignore_ascii_case("data:"));

        // Read URL token: for data: URIs keep embedded commas until whitespace; otherwise stop at whitespace or trailing comma
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
            if !starts_data && bytes[i] == b',' {
                // In srcset, a comma terminates a candidate when followed by whitespace or end, or starts a new candidate
                break;
            }
            i += 1;
        }
        let ended_with_comma = raw[url_start..i].ends_with(',');
        let url_token = raw[url_start..i].trim_end_matches(',');

        // If we stopped on comma (or the token ended with a trailing comma), there is no descriptor
        let mut descriptor = "";
        if ended_with_comma {
            // Trailing comma already consumed; next non-whitespace starts the next candidate.
        } else if i < bytes.len() && bytes[i] == b',' {
            i += 1;
        } else {
            // Skip whitespace before optional descriptor
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let desc_start = i;
            let mut paren_depth = 0usize;
            while i < bytes.len() {
                if bytes[i] == b'(' {
                    paren_depth += 1;
                } else if bytes[i] == b')' {
                    paren_depth = paren_depth.saturating_sub(1);
                } else if bytes[i] == b',' && paren_depth == 0 {
                    break;
                }
                i += 1;
            }
            descriptor = raw[desc_start..i].trim();
            if i < bytes.len() && bytes[i] == b',' {
                i += 1;
            }
        }

        if url_token.is_empty() {
            continue;
        }
        if is_external_url(url_token) || is_dangerous_uri(url_token) {
            stripped += 1;
        } else if descriptor.is_empty() {
            kept.push(url_token.to_string());
        } else {
            kept.push(format!("{url_token} {descriptor}"));
        }
    }

    if kept.is_empty() {
        (None, stripped)
    } else {
        (Some(kept.join(", ")), stripped)
    }
}

/// Counts any remaining external network references across HTML resource-loader attributes
/// (`src`, `href` on non-`<a>`/`<area>`, `xlink:href`, `srcset`, `imagesrcset`, `poster`,
/// `data`, `background`) and CSS (`url(...)`, `@import`, `image-set(...)`) in an emitted HTML bundle.
pub fn count_external_cdn_refs(html: &str) -> usize {
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut count = 0usize;

    const LOADER_ATTRS: &[&str] = &[
        "src=",
        "href=",
        "xlink:href=",
        "srcset=",
        "imagesrcset=",
        "poster=",
        "data=",
        "background=",
    ];

    for attr in LOADER_ATTRS {
        let mut offset = 0usize;
        while let Some(rel) = lower[offset..].find(attr) {
            let pos = offset + rel;
            offset = pos + attr.len();

            // Must be preceded by whitespace so `data-src=` or `data-href=` does not false-match
            if pos == 0 || !bytes[pos - 1].is_ascii_whitespace() {
                continue;
            }

            // Ensure we are inside an HTML tag `<...>` and inspect the tag name
            let prefix = &lower[..pos];
            let Some(lt) = prefix.rfind('<') else {
                continue;
            };
            if prefix[lt..].contains('>') {
                continue;
            }
            let tag_header = prefix[lt + 1..].trim_start();
            if tag_header.starts_with("!--") || tag_header.starts_with('/') {
                continue;
            }
            let tag_name = tag_header
                .split(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>')
                .next()
                .unwrap_or("");

            // Skip anchor hyperlinks (`<a href="...">`, `<area href="...">`)
            if (*attr == "href=" || *attr == "xlink:href=")
                && (tag_name == "a" || tag_name == "area")
            {
                continue;
            }

            let after = lower[pos + attr.len()..].trim_start();
            let val = match after.chars().next() {
                Some('"') => after[1..].split('"').next().unwrap_or(""),
                Some('\'') => after[1..].split('\'').next().unwrap_or(""),
                _ => after
                    .split(|c: char| c.is_ascii_whitespace() || c == '>')
                    .next()
                    .unwrap_or(""),
            };

            if *attr == "srcset=" || *attr == "imagesrcset=" {
                let (_, ext_count) = sanitize_srcset(val);
                count += ext_count;
            } else if is_external_url(val) {
                count += 1;
            }
        }
    }

    // Audit inline style="..." attributes and <style>...</style> blocks using full CSS parser
    let mut style_attr_off = 0usize;
    while let Some(rel) = lower[style_attr_off..].find("style=") {
        let pos = style_attr_off + rel;
        style_attr_off = pos + 6;
        if pos == 0 || !bytes[pos - 1].is_ascii_whitespace() {
            continue;
        }
        let prefix = &lower[..pos];
        let Some(lt) = prefix.rfind('<') else {
            continue;
        };
        if prefix[lt..].contains('>') {
            continue;
        }
        let after = &html[pos + 6..].trim_start();
        let val = match after.chars().next() {
            Some('"') => after[1..].split('"').next().unwrap_or(""),
            Some('\'') => after[1..].split('\'').next().unwrap_or(""),
            _ => "",
        };
        if !val.is_empty() {
            let (_, ext_css) = strip_external_css_urls(val);
            count += ext_css;
        }
    }

    let mut style_tag_off = 0usize;
    while let Some(rel) = lower[style_tag_off..].find("<style") {
        let open_pos = style_tag_off + rel;
        let Some(gt_rel) = lower[open_pos..].find('>') else {
            break;
        };
        let body_start = open_pos + gt_rel + 1;
        let body_end = lower[body_start..]
            .find("</style")
            .map(|r| body_start + r)
            .unwrap_or(html.len());
        let (_, ext_css) = strip_external_css_urls(&html[body_start..body_end]);
        count += ext_css;
        style_tag_off = body_end.saturating_add(7).min(html.len());
    }

    count
}

/// Finds the first real opening tag `<tag ...>` (or closing tag `</tag>` when `closing` is true),
/// strictly skipping HTML comments (`<!-- ... -->`) and `<script>`/`<style>` rawtext bodies.
fn find_real_tag(html: &str, tag_lower: &str, closing: bool) -> Option<(usize, usize)> {
    let bytes = html.as_bytes();
    let needle = tag_lower.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Skip HTML comments <!-- ... -->
            if bytes[i..].starts_with(b"<!--") {
                let end_rel = html[i + 4..].find("-->")?;
                i = i + 4 + end_rel + 3;
                continue;
            }
            let mut j = i + 1;
            let is_close = j < bytes.len() && bytes[j] == b'/';
            if is_close {
                j += 1;
            }
            if is_close == closing
                && j + needle.len() <= bytes.len()
                && bytes[j..j + needle.len()]
                    .iter()
                    .zip(needle.iter())
                    .all(|(a, b)| a.to_ascii_lowercase() == *b)
            {
                let after_name = j + needle.len();
                let boundary_ok = after_name < bytes.len()
                    && (bytes[after_name].is_ascii_whitespace()
                        || bytes[after_name] == b'>'
                        || bytes[after_name] == b'/');
                if boundary_ok {
                    // Find closing `>` respecting quoted attributes
                    let mut k = after_name;
                    let mut in_s = false;
                    let mut in_d = false;
                    while k < bytes.len() {
                        if bytes[k] == b'\'' && !in_d {
                            in_s = !in_s;
                        } else if bytes[k] == b'"' && !in_s {
                            in_d = !in_d;
                        } else if bytes[k] == b'>' && !in_s && !in_d {
                            return Some((i, k));
                        }
                        k += 1;
                    }
                }
            }
        }
        i += 1;
    }
    None
}

fn ensure_full_html_document(raw_html: &str, title: &str) -> String {
    let safe_title = escape_html_text_basic(if title.trim().is_empty() {
        "Presentation Export"
    } else {
        title.trim()
    });

    let real_html = find_real_tag(raw_html, "html", false);
    let real_head = find_real_tag(raw_html, "head", false);
    let real_body = find_real_tag(raw_html, "body", false);

    if real_html.is_some() && real_head.is_some() && real_body.is_some() {
        return raw_html.to_string();
    }

    if let Some((_, html_gt)) = real_html {
        let mut doc = raw_html.to_string();
        if real_head.is_none() {
            doc.insert_str(
                html_gt + 1,
                &format!("<head><meta charset=\"utf-8\"><title>{safe_title}</title></head>"),
            );
        }
        if find_real_tag(&doc, "body", false).is_none() {
            let body_insert_start = find_real_tag(&doc, "head", true)
                .map(|(_, gt)| gt + 1)
                .or_else(|| find_real_tag(&doc, "html", false).map(|(_, gt)| gt + 1))
                .unwrap_or(0);
            let body_insert_end = find_real_tag(&doc, "html", true)
                .map(|(lt, _)| lt)
                .unwrap_or(doc.len());
            if body_insert_start <= body_insert_end {
                let inner = doc[body_insert_start..body_insert_end].to_string();
                let mut rebuilt = String::with_capacity(doc.len() + 16);
                rebuilt.push_str(&doc[..body_insert_start]);
                rebuilt.push_str("<body>");
                rebuilt.push_str(&inner);
                rebuilt.push_str("</body>");
                rebuilt.push_str(&doc[body_insert_end..]);
                doc = rebuilt;
            }
        }
        return doc;
    }

    format!(
        "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n<title>{safe_title}</title>\n</head>\n<body>\n{raw_html}\n</body>\n</html>"
    )
}

/// Packages HTML + inline CSS + CAS data-URI assets into a single self-contained offline `.html` file
/// using `lol_html`, guaranteeing `external_cdn_refs_count == 0` (fail-closed), strict SHA-256 CSP,
/// stored-XSS neutralization, 16:9 stageshow keyboard presenter parity, `<svg viewBox>` integrity checks,
/// and `<= 25 MiB` total size limit with incremental CAS amplification protection.
pub fn bundle_offline_html(
    input: &OfflineHtmlInput,
) -> Result<OfflineHtmlBundle, ExportBundlerError> {
    let limit = input
        .max_bytes
        .unwrap_or(MAX_BUNDLE_BYTES)
        .min(MAX_BUNDLE_BYTES);
    if limit == 0 {
        return Err(ExportBundlerError::InvalidInput(
            "max_bytes must be greater than zero".to_string(),
        ));
    }

    let raw_asset_bytes: usize = input.cas_assets.values().map(String::len).sum();
    let inline_css_bytes = input.inline_css.as_deref().map_or(0, str::len);
    let raw_total = input
        .html
        .len()
        .saturating_add(inline_css_bytes)
        .saturating_add(raw_asset_bytes);
    if raw_total > limit {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: raw_total,
            limit_bytes: limit,
        });
    }

    let doc = ensure_full_html_document(&input.html, &input.title);
    let (sanitized_inline_css, inline_css_stripped) = match input.inline_css.as_deref() {
        Some(css) if !css.trim().is_empty() => {
            let (clean, count) = strip_external_css_urls(css);
            (Some(clean), count)
        }
        _ => (None, 0),
    };

    let doc_lower = doc.to_ascii_lowercase();
    let is_explicit_non_deck = doc_lower.contains("data-layout-mode=\"live_web\"")
        || doc_lower.contains("data-layout-mode=\"scrollable_web\"")
        || doc_lower.contains("data-layout-mode='live_web'")
        || doc_lower.contains("data-layout-mode='scrollable_web'")
        || doc_lower.contains("data-cowok-deck-protocol=\"0\"")
        || doc_lower.contains("data-cowok-surface=\"landing\"")
        || doc_lower.contains("data-cowok-surface=\"app\"");
    let has_deck_markers = doc_lower.contains("data-slide")
        || doc_lower.contains("data-cowok-deck-protocol=\"1\"")
        || doc_lower.contains("class=\"slide\"")
        || doc_lower.contains("class='slide'")
        || doc_lower.contains("class=\"slide ")
        || doc_lower.contains(" slide\"");
    let looks_like_web_app_or_landing = !has_deck_markers
        && (doc_lower.contains("<nav")
            || doc_lower.contains("<header")
            || doc_lower.contains("<footer")
            || doc_lower.contains("<table"));
    let enable_presenter =
        input.enable_presenter && !is_explicit_non_deck && !looks_like_web_app_or_landing;
    let has_cowok_motion = doc_lower.contains("data-cowok-motion")
        || doc_lower.contains("data-cowok-modal-open")
        || doc_lower.contains("data-cowok-modal")
        || doc_lower.contains("data-cowok-tab")
        || doc_lower.contains("data-cowok-billing")
        || doc_lower.contains("data-cowok-accordion-trigger");
    let has_cowok_micro_or_flow = doc_lower.contains("data-cowok-micro")
        || doc_lower.contains("data-cowok-icon-anim")
        || doc_lower.contains("data-cowok-flow")
        || doc_lower.contains("data-cowok-delay");
    let inject_motion_runtime = has_cowok_motion
        && input
            .enable_motion_runtime
            .unwrap_or(input.enable_presenter);
    let inject_micro_runtime = has_cowok_micro_or_flow
        && input
            .enable_motion_runtime
            .unwrap_or(input.enable_presenter);
    let has_cowok_fx_elements = crate::fx_wrapper_emitter::COWOK_FX_ELEMENTS
        .iter()
        .any(|tag| doc_lower.contains(&format!("<{tag}")));
    let csp_header = build_offline_csp_header_with_fx(
        enable_presenter,
        inject_motion_runtime,
        inject_micro_runtime,
        has_cowok_fx_elements,
    );
    let csp_meta =
        format!("<meta http-equiv=\"Content-Security-Policy\" content=\"{csp_header}\">");

    let mut head_injection = String::new();
    if !doc_lower.contains("charset=") {
        head_injection.push_str("<meta charset=\"utf-8\">\n");
    }
    head_injection.push_str(&csp_meta);
    if !doc_lower.contains("name=\"viewport\"") && !doc_lower.contains("name='viewport'") {
        head_injection.push_str(
            "\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">",
        );
    }
    if let Some(css) = sanitized_inline_css {
        head_injection.push_str("\n<style data-offline-inline=\"true\">\n");
        head_injection.push_str(&css);
        head_injection.push_str("\n</style>");
    }
    if has_cowok_motion {
        head_injection.push_str("\n<style data-cowok-motion-style=\"true\">");
        head_injection.push_str(COWOK_DECLARATIVE_MOTION_CSS);
        head_injection.push_str("</style>");
    }
    if has_cowok_micro_or_flow {
        head_injection.push_str("\n<style data-cowok-micro-style=\"true\">");
        head_injection.push_str(COWOK_MICRO_AND_ROLLING_CSS);
        head_injection.push_str("</style>");
    }
    if enable_presenter {
        head_injection.push_str("\n<style data-stageshow-style=\"true\">");
        head_injection.push_str(STAGESHOW_PRESENTER_CSS);
        head_injection.push_str("</style>");
    }

    let mut body_injection = String::new();
    if enable_presenter {
        body_injection.push_str(&format!(
            "\n<script data-stageshow-runtime=\"true\">{STAGESHOW_PRESENTER_JS}</script>"
        ));
    }
    if inject_motion_runtime {
        body_injection.push_str(&format!(
            "\n<script data-cowok-motion-runtime=\"true\">{COWOK_MOTION_RUNTIME_JS}</script>"
        ));
    }
    if inject_micro_runtime {
        body_injection.push_str(&format!(
            "\n<script data-cowok-micro-runtime=\"true\">{COWOK_MICRO_AND_ROLLING_JS}</script>"
        ));
    }
    if has_cowok_fx_elements {
        let fx_runtime_js = crate::fx_wrapper_emitter::build_cowok_fx_runtime_js();
        body_injection.push_str(&format!(
            "\n<script data-cowok-fx-runtime=\"true\">{fx_runtime_js}</script>"
        ));
    }

    let initial_bytes = doc
        .len()
        .saturating_add(head_injection.len())
        .saturating_add(body_injection.len());
    if initial_bytes > limit {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: initial_bytes,
            limit_bytes: limit,
        });
    }

    let stats = Rc::new(RefCell::new(RewriteStats {
        stripped_external_refs: inline_css_stripped,
        cumulative_bytes: initial_bytes,
        ..RewriteStats::default()
    }));
    if inline_css_stripped > 0 {
        stats.borrow_mut().warnings.push(format!(
            "Stripped {inline_css_stripped} external CSS URL reference(s) from inline stylesheet"
        ));
    }

    let cas_assets = Rc::new(input.cas_assets.clone());
    let style_buf = Rc::new(RefCell::new(String::new()));

    let s_meta = Rc::clone(&stats);
    let s_script = Rc::clone(&stats);
    let s_danger_el = Rc::clone(&stats);
    let s_any = Rc::clone(&stats);
    let s_link = Rc::clone(&stats);
    let s_media = Rc::clone(&stats);
    let s_svg_loader = Rc::clone(&stats);
    let s_style_attr = Rc::clone(&stats);
    let s_style_text = Rc::clone(&stats);
    let s_svg = Rc::clone(&stats);
    let s_slide = Rc::clone(&stats);
    let s_head = Rc::clone(&stats);
    let s_body = Rc::clone(&stats);
    let c_link = Rc::clone(&cas_assets);
    let c_media = Rc::clone(&cas_assets);
    let c_svg_loader = Rc::clone(&cas_assets);
    let style_buf_text = Rc::clone(&style_buf);
    let head_inj_clone = head_injection.clone();
    let body_inj_clone = body_injection.clone();

    let rewrite_result = rewrite_str(
        &doc,
        RewriteStrSettings::new()
            // 1. Strip any existing CSP or meta refresh tags
            .append_element_content_handler(element!("meta[http-equiv]", move |el| {
                if let Some(eq) = el.get_attribute("http-equiv") {
                    let norm = eq.trim().to_ascii_lowercase();
                    if norm == "content-security-policy"
                        || norm == "content-security-policy-report-only"
                        || norm == "refresh"
                    {
                        if norm == "refresh" {
                            let mut st = s_meta.borrow_mut();
                            if let Some(content) = el.get_attribute("content") {
                                let cl = content.to_ascii_lowercase();
                                if cl.contains("http://")
                                    || cl.contains("https://")
                                    || cl.contains("//")
                                {
                                    st.stripped_external_refs += 1;
                                }
                            }
                            st.warnings
                                .push("Removed <meta http-equiv=\"refresh\"> tag".to_string());
                        }
                        el.remove();
                    }
                }
                Ok(())
            }))
            // 2. Strip ALL user <script> tags (external AND inline!) before Stageshow injection
            .append_element_content_handler(element!("script", move |el| {
                let mut st = s_script.borrow_mut();
                if let Some(src) = el.get_attribute("src") {
                    if is_external_url(&src) {
                        st.stripped_external_refs += 1;
                        st.warnings
                            .push(format!("Removed external script reference: {src}"));
                    } else {
                        st.warnings.push("Removed user <script> tag".to_string());
                    }
                } else {
                    st.warnings
                        .push("Removed inline user <script> tag".to_string());
                }
                el.remove();
                Ok(())
            }))
            // 3. Strip active/embedding/base elements completely (<iframe>, <object>, <embed>, <base>, <applet>)
            .append_element_content_handler(element!(
                "iframe, object, embed, base, applet",
                move |el| {
                    let tag = el.tag_name().to_ascii_lowercase();
                    let mut st = s_danger_el.borrow_mut();
                    for attr in ["src", "href", "data"] {
                        if let Some(val) = el.get_attribute(attr) {
                            if is_external_url(&val) {
                                st.stripped_external_refs += 1;
                            }
                        }
                    }
                    st.warnings.push(format!(
                        "Removed unsafe <{tag}> element from offline export"
                    ));
                    el.remove();
                    Ok(())
                }
            ))
            // 4. Strip all on* event handlers, srcdoc, formaction, and javascript:/vbscript:/data:text/html URIs & external background
            .append_element_content_handler(element!("*", move |el| {
                let mut remove_attrs: Vec<String> = Vec::new();
                let mut stripped_ext = 0usize;
                let mut stripped_xss = 0usize;

                for attr in el.attributes() {
                    let name_raw = attr.name();
                    let name_lower = name_raw.to_ascii_lowercase();
                    let val = attr.value();

                    if name_lower.starts_with("on")
                        || name_lower == "srcdoc"
                        || name_lower == "formaction"
                    {
                        remove_attrs.push(name_raw);
                        stripped_xss += 1;
                        continue;
                    }

                    if matches!(
                        name_lower.as_str(),
                        "href"
                            | "xlink:href"
                            | "src"
                            | "action"
                            | "data"
                            | "poster"
                            | "background"
                            | "cite"
                            | "longdesc"
                    ) {
                        if is_dangerous_uri(&val) {
                            remove_attrs.push(name_raw);
                            stripped_xss += 1;
                            continue;
                        }
                        if name_lower == "background" && is_external_url(&val) {
                            remove_attrs.push(name_raw);
                            stripped_ext += 1;
                        }
                    }
                }

                for name in remove_attrs {
                    el.remove_attribute(&name);
                }
                if stripped_xss > 0 || stripped_ext > 0 {
                    let mut st = s_any.borrow_mut();
                    st.stripped_external_refs += stripped_ext;
                    if stripped_xss > 0 {
                        st.warnings.push(
                            "Stripped unsafe event handler or script URI attribute".to_string(),
                        );
                    }
                }
                Ok(())
            }))
            // 5. Handle <link> (href AND imagesrcset)
            .append_element_content_handler(element!("link", move |el| {
                if let Some(imagesrcset) = el.get_attribute("imagesrcset") {
                    let (clean, ext_count) = sanitize_srcset(&imagesrcset);
                    if ext_count > 0 {
                        match clean {
                            Some(v) => {
                                let _ = el.set_attribute("imagesrcset", &v);
                            }
                            None => el.remove_attribute("imagesrcset"),
                        }
                        let mut st = s_link.borrow_mut();
                        st.stripped_external_refs += ext_count;
                        st.warnings
                            .push("Stripped external imagesrcset on <link>".to_string());
                    }
                }
                if let Some(href) = el.get_attribute("href") {
                    let trimmed = href.trim();
                    if let Some(inlined) = c_link.get(trimmed) {
                        if is_valid_data_uri(inlined) {
                            let added = inlined.len().saturating_sub(href.len());
                            s_link.borrow_mut().account_growth(added, limit)?;
                            let _ = el.set_attribute("href", inlined);
                            s_link.borrow_mut().inline_assets_count += 1;
                            return Ok(());
                        }
                    }
                    if is_external_url(trimmed) {
                        let mut st = s_link.borrow_mut();
                        st.stripped_external_refs += 1;
                        st.warnings
                            .push(format!("Removed external link reference: {trimmed}"));
                        el.remove();
                    }
                }
                Ok(())
            }))
            // 6. Media & resource loaders: img, source, video, audio, track, input
            .append_element_content_handler(element!(
                "img, source, video, audio, track, input",
                move |el| {
                    let tag = el.tag_name().to_ascii_lowercase();

                    if let Some(srcset) = el.get_attribute("srcset") {
                        let (clean, ext_count) = sanitize_srcset(&srcset);
                        if ext_count > 0 {
                            match clean {
                                Some(v) => {
                                    let _ = el.set_attribute("srcset", &v);
                                }
                                None => el.remove_attribute("srcset"),
                            }
                            let mut st = s_media.borrow_mut();
                            st.stripped_external_refs += ext_count;
                            st.warnings
                                .push(format!("Stripped external srcset on <{tag}>"));
                        }
                    }

                    if tag == "video" {
                        if let Some(poster) = el.get_attribute("poster") {
                            let trimmed = poster.trim();
                            if let Some(inlined) = c_media.get(trimmed) {
                                if is_valid_data_uri(inlined) {
                                    let added = inlined.len().saturating_sub(poster.len());
                                    s_media.borrow_mut().account_growth(added, limit)?;
                                    let _ = el.set_attribute("poster", inlined);
                                    s_media.borrow_mut().inline_assets_count += 1;
                                } else {
                                    el.remove_attribute("poster");
                                    s_media.borrow_mut().broken_cas_assets_count += 1;
                                }
                            } else if is_external_url(trimmed) {
                                el.remove_attribute("poster");
                                let mut st = s_media.borrow_mut();
                                st.stripped_external_refs += 1;
                                st.warnings.push(format!(
                                    "Neutralized external <video> poster: {trimmed}"
                                ));
                            }
                        }
                    }

                    if let Some(src) = el.get_attribute("src") {
                        let trimmed = src.trim();
                        if let Some(inlined) = c_media.get(trimmed) {
                            if is_valid_data_uri(inlined) {
                                let added = inlined.len().saturating_sub(src.len());
                                s_media.borrow_mut().account_growth(added, limit)?;
                                let _ = el.set_attribute("src", inlined);
                                s_media.borrow_mut().inline_assets_count += 1;
                            } else {
                                let added = OFFLINE_IMG_PLACEHOLDER_DATA_URI
                                    .len()
                                    .saturating_sub(src.len());
                                s_media.borrow_mut().account_growth(added, limit)?;
                                let _ = el.set_attribute("src", OFFLINE_IMG_PLACEHOLDER_DATA_URI);
                                let mut st = s_media.borrow_mut();
                                st.broken_cas_assets_count += 1;
                                st.warnings
                                    .push(format!("Invalid CAS data-URI for asset: {trimmed}"));
                            }
                        } else if trimmed.to_ascii_lowercase().starts_with("data:") {
                            if is_valid_data_uri(trimmed) {
                                s_media.borrow_mut().inline_assets_count += 1;
                            } else {
                                let mut st = s_media.borrow_mut();
                                st.broken_cas_assets_count += 1;
                                st.warnings
                                    .push(format!("Malformed inline data-URI on <{tag}>"));
                            }
                        } else if trimmed.starts_with("cas://")
                            || trimmed.starts_with("/api/v1/cas/")
                        {
                            let mut st = s_media.borrow_mut();
                            st.broken_cas_assets_count += 1;
                            st.warnings
                                .push(format!("Unresolved CAS blob reference: {trimmed}"));
                            if tag == "img" {
                                let added = OFFLINE_IMG_PLACEHOLDER_DATA_URI
                                    .len()
                                    .saturating_sub(src.len());
                                st.account_growth(added, limit)?;
                                let _ = el.set_attribute("src", OFFLINE_IMG_PLACEHOLDER_DATA_URI);
                            } else {
                                el.remove_attribute("src");
                            }
                        } else if is_external_url(trimmed) {
                            let mut st = s_media.borrow_mut();
                            st.stripped_external_refs += 1;
                            st.warnings
                                .push(format!("Neutralized external <{tag}> src: {trimmed}"));
                            if tag == "img" {
                                let added = OFFLINE_IMG_PLACEHOLDER_DATA_URI
                                    .len()
                                    .saturating_sub(src.len());
                                st.account_growth(added, limit)?;
                                let _ = el.set_attribute("src", OFFLINE_IMG_PLACEHOLDER_DATA_URI);
                                let _ = el.set_attribute("data-offline-stripped", "true");
                            } else {
                                el.remove_attribute("src");
                                let _ = el.set_attribute("data-offline-stripped", "true");
                            }
                        }
                    }
                    Ok(())
                }
            ))
            // 7. SVG external resource loaders: image, use, feImage (both href and xlink:href)
            .append_element_content_handler(element!("image, use, feimage", move |el| {
                let tag = el.tag_name().to_ascii_lowercase();
                for attr_name in ["href", "xlink:href"] {
                    if let Some(val) = el.get_attribute(attr_name) {
                        let trimmed = val.trim();
                        if let Some(inlined) = c_svg_loader.get(trimmed) {
                            if is_valid_data_uri(inlined) {
                                let added = inlined.len().saturating_sub(val.len());
                                s_svg_loader.borrow_mut().account_growth(added, limit)?;
                                let _ = el.set_attribute(attr_name, inlined);
                                s_svg_loader.borrow_mut().inline_assets_count += 1;
                                continue;
                            }
                        }
                        if is_external_url(trimmed) {
                            el.remove_attribute(attr_name);
                            let _ = el.set_attribute("data-offline-stripped", "true");
                            let mut st = s_svg_loader.borrow_mut();
                            st.stripped_external_refs += 1;
                            st.warnings.push(format!(
                                "Neutralized external SVG <{tag}> {attr_name}: {trimmed}"
                            ));
                        }
                    }
                }
                Ok(())
            }))
            // 8. Sanitize inline style="..." attributes
            .append_element_content_handler(element!("[style]", move |el| {
                if let Some(style_val) = el.get_attribute("style") {
                    let (clean, count) = strip_external_css_urls(&style_val);
                    if count > 0 || clean != style_val {
                        let added = clean.len().saturating_sub(style_val.len());
                        s_style_attr.borrow_mut().account_growth(added, limit)?;
                        let _ = el.set_attribute("style", &clean);
                        if count > 0 {
                            let mut st = s_style_attr.borrow_mut();
                            st.stripped_external_refs += count;
                            st.warnings.push(
                                "Stripped external CSS url() from inline style attribute"
                                    .to_string(),
                            );
                        }
                    }
                }
                Ok(())
            }))
            // 9. Sanitize <style> text nodes directly inside lol_html
            .append_element_content_handler(text!("style", move |chunk| {
                let mut buf = style_buf_text.borrow_mut();
                buf.push_str(chunk.as_str());
                if buf.len() > limit {
                    let len = buf.len();
                    s_style_text.borrow_mut().size_exceeded = Some(len);
                    return Err("ASSET_SIZE_EXCEEDED".into());
                }
                if !chunk.last_in_text_node() {
                    chunk.remove();
                    return Ok(());
                }
                let raw_css = std::mem::take(&mut *buf);
                let (clean_css, count) = strip_external_css_urls(&raw_css);
                let added = clean_css.len().saturating_sub(raw_css.len());
                s_style_text.borrow_mut().account_growth(added, limit)?;
                if count > 0 {
                    let mut st = s_style_text.borrow_mut();
                    st.stripped_external_refs += count;
                    st.warnings.push(format!(
                        "Stripped {count} external CSS URL/import reference(s) from <style> block"
                    ));
                }
                chunk.replace(&clean_css, ContentType::Html);
                Ok(())
            }))
            // 10. Audit every <svg> for valid viewBox attribute
            .append_element_content_handler(element!("svg", move |el| {
                let mut st = s_svg.borrow_mut();
                st.svg_count += 1;
                let vb = el
                    .get_attribute("viewBox")
                    .or_else(|| el.get_attribute("viewbox"));
                match vb {
                    Some(v) if is_valid_svg_viewbox(&v) => {}
                    _ => {
                        st.broken_svg_count += 1;
                        st.warnings
                            .push("Detected <svg> missing valid viewBox attribute".to_string());
                    }
                }
                Ok(())
            }))
            // 11. Count slides
            .append_element_content_handler(element!(
                "section[data-slide], .slide, main > section, body > section",
                move |_| {
                    s_slide.borrow_mut().slide_count += 1;
                    Ok(())
                }
            ))
            // 12. Inject offline CSP & presenter styles into the first real <head>
            .append_element_content_handler(element!("head", move |el| {
                let mut st = s_head.borrow_mut();
                if !st.head_injected {
                    st.head_injected = true;
                    el.prepend(&head_inj_clone, ContentType::Html);
                }
                Ok(())
            }))
            // 13. Inject keyboard presenter script at end of the first real <body>
            .append_element_content_handler(element!("body", move |el| {
                let mut st = s_body.borrow_mut();
                if !st.body_injected {
                    st.body_injected = true;
                    if !body_inj_clone.is_empty() {
                        el.append(&body_inj_clone, ContentType::Html);
                    }
                }
                Ok(())
            })),
    );

    if let Some(actual_bytes) = stats.borrow().size_exceeded {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes,
            limit_bytes: limit,
        });
    }

    let mut final_html =
        rewrite_result.map_err(|e| ExportBundlerError::HtmlRewrite(e.to_string()))?;

    // Guarantee <head> and <body> injections fired even on malformed/comment-spoofed inputs
    let (head_injected, body_injected) = {
        let st = stats.borrow();
        (st.head_injected, st.body_injected)
    };
    if !head_injected || !body_injected {
        let safe_title = escape_html_text_basic(if input.title.trim().is_empty() {
            "Presentation Export"
        } else {
            input.title.trim()
        });
        if !head_injected && !body_injected {
            final_html = format!(
                "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n{head_injection}\n<meta charset=\"utf-8\">\n<title>{safe_title}</title>\n</head>\n<body>\n{final_html}{body_injection}\n</body>\n</html>"
            );
        } else if !head_injected {
            final_html = format!(
                "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n{head_injection}\n<meta charset=\"utf-8\">\n<title>{safe_title}</title>\n</head>\n{final_html}\n</html>"
            );
        } else if !body_injected {
            final_html.push_str(&format!("\n<body>{body_injection}</body>"));
        }
    }

    if final_html.len() > limit {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: final_html.len(),
            limit_bytes: limit,
        });
    }

    // Fail-closed external CDN audit
    let remaining_external = count_external_cdn_refs(&final_html);
    if remaining_external > 0 {
        return Err(ExportBundlerError::ExternalCdnLeak {
            count: remaining_external,
        });
    }

    // Fail-closed interactive contract parity check before finalizing standalone HTML bundle
    let contract_defects = check_export_interactive_contracts(&final_html);
    if !contract_defects.is_empty() {
        let summary = contract_defects
            .iter()
            .take(4)
            .map(|d| format!("[{}] {}: {}", d.code, d.selector, d.message))
            .collect::<Vec<_>>()
            .join("; ");
        return Err(ExportBundlerError::InvalidInput(format!(
            "interactive contract validation failed ({} defect(s)): {summary}",
            contract_defects.len()
        )));
    }

    let final_stats = stats.borrow();
    let sha256 = sha256_hex(final_html.as_bytes());
    let file_name = format!(
        "{}-offline.html",
        slugify_filename(&input.title, "presentation")
    );
    let slide_count = final_stats.slide_count.max(1);

    Ok(OfflineHtmlBundle {
        file_name,
        byte_size: final_html.len(),
        html_content: final_html,
        sha256,
        external_cdn_refs_count: 0,
        stripped_external_refs_count: final_stats.stripped_external_refs,
        presenter_enabled: enable_presenter,
        slide_count,
        svg_count: final_stats.svg_count,
        broken_svg_count: final_stats.broken_svg_count,
        inline_assets_count: final_stats.inline_assets_count,
        broken_cas_assets_count: final_stats.broken_cas_assets_count,
        csp_header,
        warnings: final_stats.warnings.clone(),
    })
}

fn strip_html_tags_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut in_style_or_script = false;
    let lower = html.to_ascii_lowercase();
    let bytes = html.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if !in_tag && (lower[i..].starts_with("<style") || lower[i..].starts_with("<script")) {
            in_style_or_script = true;
            in_tag = true;
        } else if in_style_or_script && lower[i..].starts_with("</style>") {
            in_style_or_script = false;
            i += "</style>".len();
            continue;
        } else if in_style_or_script && lower[i..].starts_with("</script>") {
            in_style_or_script = false;
            i += "</script>".len();
            continue;
        }
        let ch = html[i..].chars().next().unwrap_or(' ');
        let ch_len = ch.len_utf8();
        if ch == '<' {
            in_tag = true;
            out.push(' ');
        } else if ch == '>' {
            in_tag = false;
        } else if !in_tag && !in_style_or_script {
            out.push(ch);
        }
        i += ch_len;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn extract_slides_from_html(html: &str, fallback_title: &str) -> Vec<VectorPdfSlide> {
    let mut slides = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut offset = 0usize;

    while let Some(start_rel) = lower[offset..].find("<section") {
        let start = offset + start_rel;
        let Some(end_rel) = lower[start..].find("</section>") else {
            break;
        };
        let end = start + end_rel + "</section>".len();
        let chunk = &html[start..end];
        let plain = strip_html_tags_to_text(chunk);
        if !plain.is_empty() {
            let mut sentences: Vec<String> = plain
                .split(". ")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            let heading = if sentences.is_empty() {
                format!("Slide {}", slides.len() + 1)
            } else {
                sentences.remove(0)
            };
            slides.push(VectorPdfSlide {
                heading,
                body_lines: sentences,
                footer: Some(format!("{fallback_title} — Slide {}", slides.len() + 1)),
            });
        }
        offset = end;
    }

    if slides.len() < 2 {
        let mut div_slides = Vec::new();
        let mut pos = 0usize;
        while let Some(rel) = lower[pos..].find("<div") {
            let start = pos + rel;
            let Some(tag_end_rel) = lower[start..].find('>') else {
                break;
            };
            let open_tag = &lower[start..start + tag_end_rel + 1];
            let is_slide_div = (open_tag.contains("class=") && open_tag.contains("slide"))
                || open_tag.contains("data-slide");
            if !is_slide_div {
                pos = start + tag_end_rel + 1;
                continue;
            }
            let mut depth = 1usize;
            let mut scan = start + tag_end_rel + 1;
            let mut end_idx = html.len();
            while depth > 0 && scan < lower.len() {
                let next_open = lower[scan..].find("<div").map(|i| scan + i);
                let next_close = lower[scan..].find("</div>").map(|i| scan + i);
                match (next_open, next_close) {
                    (Some(o), Some(c)) if o < c => {
                        depth += 1;
                        scan = o + 4;
                    }
                    (_, Some(c)) => {
                        depth -= 1;
                        scan = c + "</div>".len();
                        if depth == 0 {
                            end_idx = scan;
                            break;
                        }
                    }
                    _ => break,
                }
            }
            let chunk = &html[start..end_idx];
            let plain = strip_html_tags_to_text(chunk);
            if !plain.is_empty() {
                let mut sentences: Vec<String> = plain
                    .split(". ")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                let heading = if sentences.is_empty() {
                    format!("Slide {}", div_slides.len() + 1)
                } else {
                    sentences.remove(0)
                };
                div_slides.push(VectorPdfSlide {
                    heading,
                    body_lines: sentences,
                    footer: Some(format!("{fallback_title} — Slide {}", div_slides.len() + 1)),
                });
            }
            pos = end_idx.max(start + tag_end_rel + 1);
        }
        if div_slides.len() >= 2 {
            slides = div_slides;
        }
    }

    if slides.is_empty() {
        let plain = strip_html_tags_to_text(html);
        let body = if plain.is_empty() {
            vec!["Generated by Cowok-Design Vector PDF Exporter".to_string()]
        } else {
            wrap_ascii_lines(&plain, 88)
        };
        slides.push(VectorPdfSlide {
            heading: if fallback_title.trim().is_empty() {
                "Presentation Deck".to_string()
            } else {
                fallback_title.trim().to_string()
            },
            body_lines: body,
            footer: Some("16:9 Vector Slide 1 / 1".to_string()),
        });
    }
    slides
}

fn wrap_ascii_lines(text: &str, max_chars: usize) -> Vec<String> {
    let mut lines = Vec::new();
    let mut current = String::new();
    let mut current_chars = 0usize;
    for word in text.split_whitespace() {
        let word_chars = word.chars().count();
        if current_chars + word_chars + 1 > max_chars && !current.is_empty() {
            lines.push(current);
            current = word.to_string();
            current_chars = word_chars;
        } else {
            if !current.is_empty() {
                current.push(' ');
                current_chars += 1;
            }
            current.push_str(word);
            current_chars += word_chars;
        }
    }
    if !current.is_empty() {
        lines.push(current);
    }
    lines
}

/// Transliterates Vietnamese and common Latin diacritics cleanly into printable ASCII
/// and escapes PDF literal-string metacharacters (`\`, `(`, `)`).
fn transliterate_latin_to_ascii(ch: char) -> Option<&'static str> {
    match ch {
        // Vietnamese + Latin lowercase a
        'à' | 'á' | 'ạ' | 'ả' | 'ã' | 'â' | 'ầ' | 'ấ' | 'ậ' | 'ẩ' | 'ẫ' | 'ă' | 'ằ' | 'ắ' | 'ặ'
        | 'ẳ' | 'ẵ' | 'ä' | 'å' | 'ā' => Some("a"),
        // Vietnamese + Latin uppercase A
        'À' | 'Á' | 'Ạ' | 'Ả' | 'Ã' | 'Â' | 'Ầ' | 'Ấ' | 'Ậ' | 'Ẩ' | 'Ẫ' | 'Ă' | 'Ằ' | 'Ắ' | 'Ặ'
        | 'Ẳ' | 'Ẵ' | 'Ä' | 'Å' | 'Ā' => Some("A"),
        // Vietnamese + Latin lowercase e
        'è' | 'é' | 'ẹ' | 'ẻ' | 'ẽ' | 'ê' | 'ề' | 'ế' | 'ệ' | 'ể' | 'ễ' | 'ë' | 'ē' => {
            Some("e")
        }
        // Vietnamese + Latin uppercase E
        'È' | 'É' | 'Ẹ' | 'Ẻ' | 'Ẽ' | 'Ê' | 'Ề' | 'Ế' | 'Ệ' | 'Ể' | 'Ễ' | 'Ë' | 'Ē' => {
            Some("E")
        }
        // Vietnamese + Latin lowercase i
        'ì' | 'í' | 'ị' | 'ỉ' | 'ĩ' | 'î' | 'ï' | 'ī' => Some("i"),
        // Vietnamese + Latin uppercase I
        'Ì' | 'Í' | 'Ị' | 'Ỉ' | 'Ĩ' | 'Î' | 'Ï' | 'Ī' => Some("I"),
        // Vietnamese + Latin lowercase o
        'ò' | 'ó' | 'ọ' | 'ỏ' | 'õ' | 'ô' | 'ồ' | 'ố' | 'ộ' | 'ổ' | 'ỗ' | 'ơ' | 'ờ' | 'ớ' | 'ợ'
        | 'ở' | 'ỡ' | 'ö' | 'ø' | 'ō' => Some("o"),
        // Vietnamese + Latin uppercase O
        'Ò' | 'Ó' | 'Ọ' | 'Ỏ' | 'Õ' | 'Ô' | 'Ồ' | 'Ố' | 'Ộ' | 'Ổ' | 'Ỗ' | 'Ơ' | 'Ờ' | 'Ớ' | 'Ợ'
        | 'Ở' | 'Ỡ' | 'Ö' | 'Ø' | 'Ō' => Some("O"),
        // Vietnamese + Latin lowercase u
        'ù' | 'ú' | 'ụ' | 'ủ' | 'ũ' | 'ư' | 'ừ' | 'ứ' | 'ự' | 'ử' | 'ữ' | 'û' | 'ü' | 'ū' => {
            Some("u")
        }
        // Vietnamese + Latin uppercase U
        'Ù' | 'Ú' | 'Ụ' | 'Ủ' | 'Ũ' | 'Ư' | 'Ừ' | 'Ứ' | 'Ự' | 'Ử' | 'Ữ' | 'Û' | 'Ü' | 'Ū' => {
            Some("U")
        }
        // Vietnamese + Latin y / Y
        'ỳ' | 'ý' | 'ỵ' | 'ỷ' | 'ỹ' | 'ÿ' => Some("y"),
        'Ỳ' | 'Ý' | 'Ỵ' | 'Ỷ' | 'Ỹ' | 'Ÿ' => Some("Y"),
        // Vietnamese d / D stroke
        'đ' => Some("d"),
        'Đ' => Some("D"),
        // Other common Latin letters & ligatures
        'ç' | 'ć' | 'č' => Some("c"),
        'Ç' | 'Ć' | 'Č' => Some("C"),
        'ñ' | 'ń' => Some("n"),
        'Ñ' | 'Ń' => Some("N"),
        'š' | 'ś' => Some("s"),
        'Š' | 'Ś' => Some("S"),
        'ž' | 'ź' | 'ż' => Some("z"),
        'Ž' | 'Ź' | 'Ż' => Some("Z"),
        'ł' => Some("l"),
        'Ł' => Some("L"),
        'ß' => Some("ss"),
        'æ' => Some("ae"),
        'Æ' => Some("AE"),
        'œ' => Some("oe"),
        'Œ' => Some("OE"),
        // Typography punctuation
        '—' | '–' | '−' => Some("-"),
        '•' => Some("*"),
        '‘' | '’' | '‚' => Some("'"),
        '“' | '”' | '„' => Some("\""),
        '…' => Some("..."),
        '\u{00A0}' => Some(" "),
        // Strip NFD combining diacritical marks cleanly
        '\u{0300}'..='\u{036F}' => Some(""),
        _ => None,
    }
}

fn pdf_escape_ascii(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            c if c.is_ascii() && !c.is_ascii_control() => out.push(c),
            other => {
                if let Some(mapped) = transliterate_latin_to_ascii(other) {
                    out.push_str(mapped);
                } else {
                    out.push('?');
                }
            }
        }
    }
    out
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let (chunks, rem) = input.as_chunks::<3>();
    for chunk in chunks {
        let n = ((chunk[0] as u32) << 16) | ((chunk[1] as u32) << 8) | (chunk[2] as u32);
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        out.push(TABLE[(n & 0x3f) as usize] as char);
    }
    match rem.len() {
        1 => {
            let n = (rem[0] as u32) << 16;
            out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
            out.push('=');
            out.push('=');
        }
        2 => {
            let n = ((rem[0] as u32) << 16) | ((rem[1] as u32) << 8);
            out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

/// Builds a valid deterministic 16:9 (`1440 x 810` pt / `1920 x 1080` @ 96dpi) PDF 1.4 vector
/// document containing crisp slide frames and text vectors, enforcing upfront and incremental
/// 25 MiB bundle caps.
pub fn build_vector_pdf(input: &VectorPdfInput) -> Result<VectorPdfBundle, ExportBundlerError> {
    let limit = input
        .max_bytes
        .unwrap_or(MAX_BUNDLE_BYTES)
        .min(MAX_BUNDLE_BYTES);
    if limit == 0 {
        return Err(ExportBundlerError::InvalidInput(
            "max_bytes must be greater than zero".to_string(),
        ));
    }

    // Upfront input-size bound check before cloning or parsing slides
    let slides_raw_bytes: usize = input.slides.iter().fold(0usize, |acc, s| {
        let body_len: usize = s.body_lines.iter().map(String::len).sum();
        acc.saturating_add(s.heading.len())
            .saturating_add(body_len)
            .saturating_add(s.footer.as_deref().map_or(0, str::len))
    });
    let raw_input_bytes = input
        .title
        .len()
        .saturating_add(input.html.as_deref().map_or(0, str::len))
        .saturating_add(slides_raw_bytes);
    if raw_input_bytes > limit {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: raw_input_bytes,
            limit_bytes: limit,
        });
    }

    let slides = if !input.slides.is_empty() {
        input.slides.clone()
    } else if let Some(html) = input.html.as_deref() {
        extract_slides_from_html(html, &input.title)
    } else {
        vec![VectorPdfSlide {
            heading: if input.title.trim().is_empty() {
                "Presentation Deck".to_string()
            } else {
                input.title.trim().to_string()
            },
            body_lines: vec!["16:9 Vector PDF slide export".to_string()],
            footer: Some("Slide 1 / 1".to_string()),
        }]
    };

    let page_count = slides.len();
    // Guard against huge empty-slide arrays before allocating object vectors
    let min_bytes_per_page = 320usize;
    let min_estimated = page_count.saturating_mul(min_bytes_per_page);
    if min_estimated > limit {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: min_estimated,
            limit_bytes: limit,
        });
    }

    let mut objects: Vec<Vec<u8>> = Vec::with_capacity(4 + page_count * 2);
    let mut cumulative_obj_bytes = 64usize;

    // Obj 1: Catalog
    objects.push(b"<< /Type /Catalog /Pages 2 0 R >>".to_vec());

    // Obj 2: Pages (Kids start at obj 5, step 2: 5, 7, 9, ...)
    let kids: String = (0..page_count)
        .map(|i| format!("{} 0 R", 5 + i * 2))
        .collect::<Vec<_>>()
        .join(" ");
    objects.push(format!("<< /Type /Pages /Kids [ {kids} ] /Count {page_count} >>").into_bytes());

    // Obj 3: Helvetica Regular
    objects.push(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec());
    // Obj 4: Helvetica Bold
    objects.push(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>".to_vec());

    for obj in &objects {
        cumulative_obj_bytes = cumulative_obj_bytes.saturating_add(obj.len() + 24);
    }

    for (idx, slide) in slides.iter().enumerate() {
        let content_obj_num = 6 + idx * 2;
        let page_dict = format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {} 0 R >>",
            VECTOR_PDF_WIDTH_PT as u32,
            VECTOR_PDF_HEIGHT_PT as u32,
            content_obj_num
        );
        let page_dict_bytes = page_dict.into_bytes();
        cumulative_obj_bytes = cumulative_obj_bytes.saturating_add(page_dict_bytes.len() + 24);
        objects.push(page_dict_bytes);

        let mut stream = String::new();
        // Clean slide canvas background + border vector + brand accent rule
        stream.push_str("0.98 0.98 0.97 rg 0 0 1440 810 re f\n");
        stream.push_str("0.00 0.34 1.00 rg 72 742 120 6 re f\n");
        stream.push_str("0.85 0.85 0.88 RG 1.5 w 40 40 1360 730 re S\n");
        // Heading text vector
        let safe_heading = pdf_escape_ascii(&slide.heading);
        stream.push_str(&format!(
            "0.03 0.12 0.23 rg BT /F2 36 Tf 72 680 Td ({safe_heading}) Tj ET\n"
        ));
        // Body lines
        let mut y = 610i32;
        for line in &slide.body_lines {
            for wrapped in wrap_ascii_lines(line, 86) {
                if y < 110 {
                    break;
                }
                let safe_line = pdf_escape_ascii(&wrapped);
                stream.push_str(&format!(
                    "0.20 0.25 0.33 rg BT /F1 20 Tf 72 {y} Td ({safe_line}) Tj ET\n"
                ));
                y -= 32;
            }
        }
        // Footer
        let footer_text = slide
            .footer
            .clone()
            .unwrap_or_else(|| format!("{} - Slide {} / {}", input.title, idx + 1, page_count));
        let safe_footer = pdf_escape_ascii(&footer_text);
        stream.push_str(&format!(
            "0.40 0.44 0.52 rg BT /F1 13 Tf 72 64 Td ({safe_footer}) Tj ET\n"
        ));

        let content_obj = format!(
            "<< /Length {} >>\nstream\n{}endstream",
            stream.len(),
            stream
        );
        let content_obj_bytes = content_obj.into_bytes();
        cumulative_obj_bytes = cumulative_obj_bytes.saturating_add(content_obj_bytes.len() + 24);
        if cumulative_obj_bytes > limit {
            return Err(ExportBundlerError::AssetSizeExceeded {
                actual_bytes: cumulative_obj_bytes,
                limit_bytes: limit,
            });
        }
        objects.push(content_obj_bytes);
    }

    let mut pdf: Vec<u8> = Vec::with_capacity(cumulative_obj_bytes.min(limit));
    pdf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    let mut offsets: Vec<usize> = Vec::with_capacity(objects.len() + 1);
    offsets.push(0);

    for (i, obj) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        pdf.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
        pdf.extend_from_slice(obj);
        pdf.extend_from_slice(b"\nendobj\n");
        if pdf.len() > limit {
            return Err(ExportBundlerError::AssetSizeExceeded {
                actual_bytes: pdf.len(),
                limit_bytes: limit,
            });
        }
    }

    let xref_offset = pdf.len();
    pdf.extend_from_slice(format!("xref\n0 {}\n", objects.len() + 1).as_bytes());
    pdf.extend_from_slice(b"0000000000 65535 f \n");
    for offset in offsets.iter().skip(1) {
        pdf.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }
    pdf.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
            objects.len() + 1,
            xref_offset
        )
        .as_bytes(),
    );

    if pdf.len() > limit {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: pdf.len(),
            limit_bytes: limit,
        });
    }

    let sha256 = sha256_hex(&pdf);
    let pdf_base64 = encode_base64(&pdf);
    let file_name = format!(
        "{}-16x9.pdf",
        slugify_filename(&input.title, "presentation")
    );

    Ok(VectorPdfBundle {
        file_name,
        pdf_base64,
        sha256,
        byte_size: pdf.len(),
        page_count,
        width_pt: VECTOR_PDF_WIDTH_PT,
        height_pt: VECTOR_PDF_HEIGHT_PT,
        engine: "html_forge_vector".to_string(),
        warnings: Vec::new(),
    })
}

fn count_pdf_pages_in_bytes(pdf: &[u8]) -> usize {
    let text = String::from_utf8_lossy(pdf);
    let count = text.matches("/Type /Page\n").count()
        + text.matches("/Type /Page ").count()
        + text.matches("/Type/Page").count();
    let pages_arrays = text.matches("/Type /Pages").count() + text.matches("/Type/Pages").count();
    count.saturating_sub(pages_arrays).max(1)
}

/// Renders HTML/CSS/SVG/Vietnamese UTF-8 typography faithfully into a real vector PDF via
/// local headless Chromium `--print-to-pdf`, preserving exact colors, multi-column grid/flex
/// layout, and zero external network dependencies.
pub fn render_chromium_vector_pdf(
    input: &VectorPdfInput,
    chrome_bin: &str,
) -> Result<VectorPdfBundle, ExportBundlerError> {
    let limit = input
        .max_bytes
        .unwrap_or(MAX_BUNDLE_BYTES)
        .min(MAX_BUNDLE_BYTES);
    let raw_html = input
        .html
        .as_deref()
        .map(str::trim)
        .filter(|h| !h.is_empty())
        .ok_or_else(|| {
            ExportBundlerError::InvalidInput("HTML content required for Chromium PDF".to_string())
        })?;

    let sanitized = bundle_offline_html(&OfflineHtmlInput {
        title: input.title.clone(),
        html: raw_html.to_string(),
        inline_css: None,
        cas_assets: BTreeMap::new(),
        enable_presenter: false,
        enable_motion_runtime: Some(false),
        max_bytes: Some(limit),
    })?;

    let print_css = r#"<style data-cowok-pdf-print="true">
@page { size: 1440px 810px; margin: 0; }
html, body {
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
  width: 1440px !important;
  max-width: 1440px !important;
  margin: 0 !important;
  padding: 0 !important;
  background: var(--bg-canvas, #F7F5F0);
}
canvas[data-cowok-motion], .hero-canvas, .scroll-progress, [data-cowok-motion="marquee"], .marquee-wrap, [data-cowok-modal] {
  display: none !important;
}
html [data-cowok-motion], html [data-cowok-motion] > *, html [data-cowok-motion] * {
  opacity: 1 !important;
  transform: none !important;
  transition: none !important;
  animation: none !important;
}
header, nav { position: relative !important; backdrop-filter: none !important; }
@media print {
  * { backdrop-filter: none !important; box-shadow: none !important; }
  [style*="background-clip"], [style*="-webkit-background-clip"], .text-gradient, .gradient-text {
    -webkit-background-clip: border-box !important;
    background-clip: border-box !important;
    -webkit-text-fill-color: currentColor !important;
    background: none !important;
    background-image: none !important;
  }
}
.cowok-pdf-page {
  width: 1440px;
  height: 810px;
  overflow: hidden;
  box-sizing: border-box;
  background: var(--bg-canvas, #F7F5F0);
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  align-items: stretch;
  page-break-after: always;
  break-after: page;
  position: relative;
}
.cowok-pdf-page:last-child {
  page-break-after: auto;
  break-after: auto;
}
.cowok-pdf-inner {
  width: 1440px;
  min-height: 810px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}
.cowok-pdf-inner > section {
  flex: 1 1 auto !important;
  width: 100% !important;
  min-height: 810px !important;
  box-sizing: border-box !important;
  padding-top: 32px !important;
  padding-bottom: 32px !important;
  display: flex !important;
  flex-direction: column !important;
  justify-content: space-between !important;
}
</style>"#;

    let pdf_prep_script = r#"<script data-cowok-pdf-prep="true">
(function(){
  try {
    // 1. Disable narrow responsive @media (max-width: ...) rules so 1440px print never collapses grids
    Array.prototype.slice.call(document.styleSheets || []).forEach(function(sheet){
      try {
        var rules = sheet.cssRules;
        if (!rules) return;
        for (var i = rules.length - 1; i >= 0; i--) {
          var rule = rules[i];
          if (rule.type === 4 && rule.media) {
            var cond = (rule.conditionText || rule.media.mediaText || '').toLowerCase();
            if (cond.indexOf('max-width') !== -1) {
              rule.media.mediaText = 'not all';
            }
          }
        }
      } catch (e) {}
    });

    // 1b. Neutralize background-clip: text hairline rendering artifacts in Chromium --print-to-pdf
    document.querySelectorAll('*').forEach(function(el){
      try {
        var cs = getComputedStyle(el);
        var bgClip = (cs.webkitBackgroundClip || cs.backgroundClip || '').toLowerCase();
        if (bgClip === 'text') {
          el.style.webkitBackgroundClip = 'border-box';
          el.style.backgroundClip = 'border-box';
          el.style.backgroundImage = 'none';
          el.style.background = 'none';
          var curCol = cs.color;
          if (!curCol || curCol === 'rgba(0, 0, 0, 0)' || curCol === 'transparent') {
            el.style.color = 'var(--text-primary, inherit)';
          }
          el.style.webkitTextFillColor = 'currentColor';
        }
      } catch (e) {}
    });

    // 2. Force all motion elements static and snap counter targets immediately
    document.querySelectorAll('[data-cowok-motion]').forEach(function(el){
      el.classList.add('cowok-in-view');
    });
    document.querySelectorAll('[data-cowok-motion="counter"][data-target]').forEach(function(el){
      var prefix = el.getAttribute('data-prefix') || '';
      var suffix = el.getAttribute('data-suffix') || '';
      el.textContent = prefix + el.getAttribute('data-target') + suffix;
    });

    // 3. Paginate strictly 1 top-level section per 16:9 (1440x810) PDF page and scale to fit cleanly
    var sections = Array.prototype.slice.call(document.querySelectorAll('section[data-slide], .slide, main > section, body > section'));
    if (sections.length > 0) {
      var headerEl = document.querySelector('body > header, body > nav');
      var pages = sections.map(function(sec, idx){
        var pageDiv = document.createElement('div');
        pageDiv.className = 'cowok-pdf-page';
        if (idx === 0) pageDiv.setAttribute('data-pdf-first', 'true');
        var inner = document.createElement('div');
        inner.className = 'cowok-pdf-inner';
        if (idx === 0 && headerEl && !sec.contains(headerEl)) {
          inner.appendChild(headerEl);
        }
        inner.appendChild(sec);
        pageDiv.appendChild(inner);
        return { pageDiv: pageDiv, inner: inner };
      });
      Array.prototype.slice.call(document.body.children).forEach(function(ch){
        if (ch.tagName !== 'SCRIPT' && ch.tagName !== 'STYLE') {
          ch.parentNode.removeChild(ch);
        }
      });
      pages.forEach(function(item){
        document.body.appendChild(item.pageDiv);
      });
      pages.forEach(function(item){
        var w = Math.max(1440, item.inner.scrollWidth || 1440);
        var h = item.inner.scrollHeight || 0;
        if (h > 814 || w > 1440) {
          var zoom = Math.min(1440 / w, 808 / Math.max(h, 1), 1.0);
          item.inner.style.zoom = String(zoom.toFixed(4));
        }
      });
    }
  } catch (e) {}
})();
</script>"#;

    let mut printable = sanitized.html_content;
    let printable_lower = printable.to_ascii_lowercase();
    if let Some(csp_start) = printable_lower.find("<meta http-equiv=\"content-security-policy\"") {
        if let Some(gt_rel) = printable_lower[csp_start..].find('>') {
            let mut stripped = String::with_capacity(printable.len());
            stripped.push_str(&printable[..csp_start]);
            stripped.push_str(&printable[csp_start + gt_rel + 1..]);
            printable = stripped;
        }
    }
    if let Some(idx) = printable.to_ascii_lowercase().rfind("</head>") {
        printable.insert_str(idx, print_css);
    } else {
        printable = format!("{print_css}\n{printable}");
    }
    if let Some(body_end) = printable.to_ascii_lowercase().rfind("</body>") {
        printable.insert_str(body_end, pdf_prep_script);
    } else {
        printable.push_str(pdf_prep_script);
    }

    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let tmp_dir = std::env::temp_dir();
    let html_path = tmp_dir.join(format!("cowok_pdf_{pid}_{nonce}.html"));
    let pdf_path = tmp_dir.join(format!("cowok_pdf_{pid}_{nonce}.pdf"));
    let profile_dir = tmp_dir.join(format!("cowok_pdf_prof_{pid}_{nonce}"));

    if let Err(err) = std::fs::write(&html_path, printable.as_bytes()) {
        return Err(ExportBundlerError::HtmlRewrite(format!(
            "Failed to stage temp PDF HTML: {err}"
        )));
    }

    let file_url = format!("file://{}", html_path.to_string_lossy());
    let pdf_arg = format!("--print-to-pdf={}", pdf_path.to_string_lossy());
    let prof_arg = format!("--user-data-dir={}", profile_dir.to_string_lossy());

    let status = std::process::Command::new(chrome_bin)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            "--no-default-browser-check",
            "--no-pdf-header-footer",
            "--run-all-compositor-stages-before-draw",
            "--virtual-time-budget=1500",
            "--window-size=1440,810",
            &prof_arg,
            &pdf_arg,
            &file_url,
        ])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();

    let pdf_bytes_res = std::fs::read(&pdf_path);
    let _ = std::fs::remove_file(&html_path);
    let _ = std::fs::remove_file(&pdf_path);
    let _ = std::fs::remove_dir_all(&profile_dir);

    let out_status = status.map_err(|e| {
        ExportBundlerError::HtmlRewrite(format!("Chromium print-to-pdf launch failed: {e}"))
    })?;
    if !out_status.success() {
        return Err(ExportBundlerError::HtmlRewrite(format!(
            "Chromium print-to-pdf exited with status {out_status}"
        )));
    }

    let pdf = pdf_bytes_res.map_err(|e| {
        ExportBundlerError::HtmlRewrite(format!("Failed to read rendered Chromium PDF: {e}"))
    })?;
    if !pdf.starts_with(b"%PDF-") {
        return Err(ExportBundlerError::HtmlRewrite(
            "Chromium output did not start with valid %PDF- header".to_string(),
        ));
    }
    if pdf.len() > limit {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: pdf.len(),
            limit_bytes: limit,
        });
    }

    let page_count = count_pdf_pages_in_bytes(&pdf);
    let sha256 = sha256_hex(&pdf);
    let pdf_base64 = encode_base64(&pdf);
    let file_name = format!(
        "{}-16x9.pdf",
        slugify_filename(&input.title, "presentation")
    );

    Ok(VectorPdfBundle {
        file_name,
        pdf_base64,
        sha256,
        byte_size: pdf.len(),
        page_count,
        width_pt: VECTOR_PDF_WIDTH_PT,
        height_pt: VECTOR_PDF_HEIGHT_PT,
        engine: "chromium_cdp_vector_pdf".to_string(),
        warnings: Vec::new(),
    })
}

/// Packages structured Developer Handoff artifacts (`SPEC.md`, `DESIGN_TOKENS.css`,
/// `DESIGN_TOKENS.json`, `Screen.tsx`, `flow.e2e.spec.ts`) with deterministic SHA-256 digests,
/// upfront input bounds, and safe JSX escaping.
pub fn build_developer_handoff(
    input: &DeveloperHandoffInput,
) -> Result<DeveloperHandoffBundle, ExportBundlerError> {
    // Upfront input-size bound check before allocating or hashing
    let extra_bytes = input
        .extra_files
        .iter()
        .fold(0usize, |acc, f| acc.saturating_add(f.content.len()));
    let raw_input_bytes = input
        .project_name
        .len()
        .saturating_add(input.spec_markdown.as_deref().map_or(0, str::len))
        .saturating_add(input.design_tokens_css.as_deref().map_or(0, str::len))
        .saturating_add(input.design_tokens_json.as_deref().map_or(0, str::len))
        .saturating_add(input.screen_tsx.as_deref().map_or(0, str::len))
        .saturating_add(input.html_source.as_deref().map_or(0, str::len))
        .saturating_add(input.e2e_spec_ts.as_deref().map_or(0, str::len))
        .saturating_add(extra_bytes);
    if raw_input_bytes > MAX_BUNDLE_BYTES {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: raw_input_bytes,
            limit_bytes: MAX_BUNDLE_BYTES,
        });
    }

    let project_name = if input.project_name.trim().is_empty() {
        "CowokDesignProject"
    } else {
        input.project_name.trim()
    };
    let slug = slugify_filename(project_name, "project");
    let jsx_project_name = serde_json::to_string(project_name)
        .unwrap_or_else(|_| "\"CowokDesignProject\"".to_string());

    let spec_md = input.spec_markdown.clone().unwrap_or_else(|| {
        format!(
            "# {project_name} — Executable Design Specification\n\n- **Audience:** Developer Handoff\n- **Tokens:** `DESIGN_TOKENS.css` & `DESIGN_TOKENS.json`\n- **Component Entry:** `Screen.tsx`\n- **E2E Verification:** `flow.e2e.spec.ts`\n"
        )
    });

    let tokens_css = input.design_tokens_css.clone().unwrap_or_else(|| {
        ":root {\n  --bg-canvas: #F7F5F0;\n  --bg-surface: #FFFFFF;\n  --text-primary: #081E3A;\n  --action-primary: #0057FF;\n  --border-subtle: #E6E2DB;\n}\n"
            .to_string()
    });

    let tokens_json = input.design_tokens_json.clone().unwrap_or_else(|| {
        serde_json::json!({
            "project": project_name,
            "tokens": {
                "bgCanvas": "var(--bg-canvas)",
                "bgSurface": "var(--bg-surface)",
                "textPrimary": "var(--text-primary)",
                "actionPrimary": "var(--action-primary)",
                "borderSubtle": "var(--border-subtle)"
            }
        })
        .to_string()
    });

    let sanitized_html_source = input
        .html_source
        .as_deref()
        .map(crate::figma_scene::strip_data_figma_attributes);

    let screen_tsx = input
        .screen_tsx
        .as_deref()
        .map(crate::figma_scene::strip_data_figma_attributes)
        .unwrap_or_else(|| {
            let preview_comment = sanitized_html_source
                .as_deref()
                .map(|h| format!("// Source HTML length: {} bytes", h.len()))
                .unwrap_or_else(|| "// Generated clean React handoff shell".to_string());
            format!(
                "import React from \"react\";\nimport \"./DESIGN_TOKENS.css\";\n\n{preview_comment}\nexport const ExportedScreen: React.FC = () => (\n  <main style={{{{ background: \"var(--bg-canvas)\", color: \"var(--text-primary)\", padding: \"24px\" }}}}>\n    <h1>{{{jsx_project_name}}}</h1>\n  </main>\n);\n\nexport default ExportedScreen;\n"
            )
        });

    let e2e_spec = input.e2e_spec_ts.clone().unwrap_or_else(|| {
        format!(
            "import {{ expect, test }} from \"@playwright/test\";\n\ntest(\"{slug} developer handoff smoke\", async ({{ page }}) => {{\n  await page.goto(\"/\");\n  await expect(page.locator(\"main\")).toBeVisible();\n}});\n"
        )
    });

    let mut entries: Vec<(String, String, String)> = vec![
        (
            "DESIGN_TOKENS.css".to_string(),
            "text/css".to_string(),
            tokens_css,
        ),
        (
            "DESIGN_TOKENS.json".to_string(),
            "application/json".to_string(),
            tokens_json,
        ),
        ("SPEC.md".to_string(), "text/markdown".to_string(), spec_md),
        ("Screen.tsx".to_string(), "text/tsx".to_string(), screen_tsx),
        (
            "flow.e2e.spec.ts".to_string(),
            "text/typescript".to_string(),
            e2e_spec,
        ),
    ];
    for extra in &input.extra_files {
        let raw_path = extra.path.trim();
        if raw_path.is_empty()
            || raw_path.starts_with('/')
            || raw_path.starts_with('\\')
            || raw_path.contains('\\')
            || raw_path.contains('\0')
            || raw_path.split('/').any(|seg| seg == "..")
        {
            return Err(ExportBundlerError::InvalidInput(format!(
                "Unsafe extra handoff path rejected: '{}'",
                extra.path
            )));
        }
        let clean_path = raw_path.to_string();
        if !entries.iter().any(|(p, _, _)| p == &clean_path) {
            let lower_path = clean_path.to_ascii_lowercase();
            let content = if lower_path.ends_with(".html")
                || lower_path.ends_with(".tsx")
                || lower_path.ends_with(".jsx")
                || extra.mime_type.contains("html")
                || extra.mime_type.contains("tsx")
            {
                crate::figma_scene::strip_data_figma_attributes(&extra.content)
            } else {
                extra.content.clone()
            };
            entries.push((clean_path, extra.mime_type.clone(), content));
        }
    }

    let mut files = Vec::with_capacity(entries.len());
    let mut manifest_hasher = Sha256::new();
    let mut total_bytes = 0usize;

    for (path, mime, content) in entries {
        let byte_size = content.len();
        total_bytes = total_bytes.saturating_add(byte_size);
        if total_bytes > MAX_BUNDLE_BYTES {
            return Err(ExportBundlerError::AssetSizeExceeded {
                actual_bytes: total_bytes,
                limit_bytes: MAX_BUNDLE_BYTES,
            });
        }
        let file_sha = sha256_hex(content.as_bytes());
        manifest_hasher.update(path.as_bytes());
        manifest_hasher.update(b":");
        manifest_hasher.update(file_sha.as_bytes());
        manifest_hasher.update(b"\n");
        files.push(DeveloperHandoffFile {
            path,
            mime_type: mime,
            byte_size,
            sha256: file_sha,
            content,
        });
    }

    let digest = manifest_hasher.finalize();
    let mut sha256 = String::with_capacity(64);
    for b in digest {
        sha256.push_str(&format!("{b:02x}"));
    }

    Ok(DeveloperHandoffBundle {
        file_name: format!("{slug}-developer-handoff.json"),
        sha256,
        byte_size: total_bytes,
        files,
    })
}

/// Generates `ExtraHandoffFile` entries for a `<cowok-*>` progressive FX wrapper package (`5+3` matrix).
pub fn build_fx_handoff_extra_files(
    req: &crate::fx_wrapper_emitter::FxWrapperEmitRequest,
) -> Result<Vec<ExtraHandoffFile>, ExportBundlerError> {
    let pkg = crate::fx_wrapper_emitter::emit_fx_export_package(req)
        .map_err(ExportBundlerError::InvalidInput)?;
    Ok(pkg
        .files
        .into_iter()
        .map(|f| ExtraHandoffFile {
            path: f.path,
            mime_type: f.mime_type,
            content: f.content,
        })
        .collect())
}

#[cfg(test)]
mod micro_runtime_tests {
    use super::*;

    #[test]
    fn micro_and_rolling_additive_runtime_fits_6kb_budget_and_injects_csp() {
        let additive_bytes = COWOK_MICRO_AND_ROLLING_CSS.len() + COWOK_MICRO_AND_ROLLING_JS.len();
        assert!(
            additive_bytes <= 6144,
            "Additive micro+rolling CSS+JS runtime ({additive_bytes} bytes) must be <= 6144 bytes"
        );
        assert!(COWOK_MICRO_AND_ROLLING_CSS.contains("@media (prefers-reduced-motion:reduce)"));
        assert!(COWOK_MICRO_AND_ROLLING_CSS.contains("@media print"));
        assert!(COWOK_MICRO_AND_ROLLING_CSS.contains("carousel-x"));
        assert!(COWOK_MICRO_AND_ROLLING_CSS.contains("marquee-x"));
        assert!(COWOK_MICRO_AND_ROLLING_CSS.contains("sticky-stack-y"));
        assert!(COWOK_MICRO_AND_ROLLING_CSS.contains("scroll-step-y"));

        let html = r#"<!DOCTYPE html><html><head><title>Micro Test</title></head><body>
            <div data-cowok-flow="marquee-x"><span>One</span><span>Two</span></div>
            <button data-cowok-micro="copy-confirm" data-cowok-icon-anim="bell-ring">Copy</button>
        </body></html>"#;
        let bundle = bundle_offline_html(&OfflineHtmlInput {
            title: "Micro Test".to_string(),
            html: html.to_string(),
            inline_css: None,
            cas_assets: BTreeMap::new(),
            enable_presenter: false,
            enable_motion_runtime: Some(true),
            max_bytes: None,
        })
        .expect("bundle offline html with micro runtime");
        assert!(bundle
            .html_content
            .contains("data-cowok-micro-style=\"true\""));
        assert!(bundle
            .html_content
            .contains("data-cowok-micro-runtime=\"true\""));
        assert!(bundle.csp_header.contains("sha256-"));
        assert_eq!(bundle.external_cdn_refs_count, 0);
    }

    #[test]
    fn t5_t7_and_presenter_default_fixes_verified() {
        // 1. T7: motion runtime must not hardcode amber rgba(232,154,53,...)
        assert!(
            !COWOK_MOTION_RUNTIME_JS.contains("232,154,53"),
            "COWOK_MOTION_RUNTIME_JS must not hardcode amber rgba(232,154,53,...)"
        );

        // 2. OfflineHtmlInput deserializes with enable_presenter = false by default
        let parsed: OfflineHtmlInput = serde_json::from_value(serde_json::json!({
            "title": "Landing",
            "html": "<header><nav><a href='#s1'>Pricing</a></nav></header><main><section>Hero</section></main><footer>Footer</footer>"
        }))
        .expect("deserialize OfflineHtmlInput");
        assert!(
            !parsed.enable_presenter,
            "enable_presenter must default to false"
        );

        // 3. Even if caller passes enable_presenter: true on a web landing page without slide markers,
        // bundle_offline_html must NOT inject StageShow presenter wrapper
        let non_deck = bundle_offline_html(&OfflineHtmlInput {
            title: "Kinetix Landing".to_string(),
            html: "<header><nav><a href='#s1'>Pricing</a></nav></header><main><section>Hero</section></main><footer>Footer</footer>".to_string(),
            inline_css: None,
            cas_assets: BTreeMap::new(),
            enable_presenter: true,
            enable_motion_runtime: Some(false),
            max_bytes: None,
        })
        .expect("non-deck offline bundle");
        assert!(!non_deck.presenter_enabled);
        assert!(!non_deck.html_content.contains("data-stageshow-runtime"));
        assert!(!non_deck.html_content.contains("data-stageshow-style"));
    }
}
