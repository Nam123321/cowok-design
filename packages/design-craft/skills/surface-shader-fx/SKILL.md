---
name: surface-shader-fx
version: 1.0.0
category: craft
description: Guides 4-tier visual FX engineering from CSS/Canvas 2D to GLSL SDF and procedural Three.js with shared pooling and zero CDN lock-in.
primary_goal: Engineer 4-tier optical FX from CSS glass and Canvas 2D to pure GLSL WebGL and procedural 3D.
deliverable_kinds: [all]
tags: [shader, glsl, webgl, threejs, canvas, optics, refraction, frost, glassmorphism, particle, blur, hiệu ứng]
positive_triggers: [shader, glsl, webgl, threejs, optics, refraction, frost, glassmorphism, particle, blur, kinh mo, hieu ung]
anti_triggers: [crud table, invoice list, login form]
risk_tier: 1
---

# Surface Shader, Canvas & Procedural 3D FX

## Purpose & Creative Freedom (Minimum Floor, Never Maximum Ceiling)
Translate visual metaphors (glass refraction, tactile grain, ink/mosaic masks, depth relighting, ASCII blueprints, procedural 3D hardware) into fast, dependency-clean visual treatments across Website, App/SaaS, and 16:9 Slide surfaces. Pick the lightest tier capable of carrying the artistic idea, backed by deterministic fallbacks and zero external CDN script loaders.

## 1. 4-Tier Medium & Algorithm Selection Ladder (`R52` Zero External CDN ≠ Zero Shaders/3D/Audio!)
`R52` forbids external third-party CDN script loaders — it **encourages** self-contained inline **Pure WebGL/GLSL fragment shaders (`gl.createShader`)**, offscreen **Canvas 2D**, procedural 3D projection / local bundled Three.js, and synthesized Web Audio! Choose the lightest tier that genuinely realizes the Climax Beat rather than downgrading atmospheric/optical metaphors into flat CSS gradients:
1. **Tier 1 — CSS / SVG / WAAPI:** Glass cards, gradient mask sweeps, SVG `stroke-dashoffset` rings, `feTurbulence` grain, WAAPI FLIP, and CSS `linear()` springs. Zero WebGL cost.
2. **Tier 2 — Canvas 2D Compositing & Procedural (`<canvas>`):** Cursor trails, misted-glass wipes (`globalCompositeOperation = "destination-out"` on half-res `RES = 0.5` offscreen buffers + `Path2D`), particle/constellation fields, seeded mosaic tiles (`Math.round(col * size)`), and micro-games. Check `"filter" in CanvasRenderingContext2D.prototype` with software fallback.
3. **Tier 3 — Pure WebGL / GLSL (Self-Contained Inline Shader):** Volumetric refraction, Ping-Pong FBO optical lensing (`lens-refraction-card`), WebGL2 glyph matrix (`ascii-glyph-matrix`), signed-distance-field (`smooth-min`) portals/metaballs, and 14-step heightfield ray-marching (`depth-relight-cursor`) — always paired with progressive Canvas 2D / SVG fallback if WebGL context creation is unavailable.
4. **Tier 4 — Procedural Three.js 3D (Strict Opt-In):** Reserved exclusively for true 3D camera flights, exploded multi-layer hardware assemblies, and flat-shaded `EdgesGeometry` low-poly product scenes. Build geometry procedurally in code first, keep locally bundled/zero-CDN, cap dynamic lights/quality tiers, and call `.dispose()` on geometries/materials/renderer on unmount.

## 2. Mandatory Python Build-Time Asset & Math Forge
Whenever a design requires procedural coordinates, physics curves, Sobel normal/depth maps, Poisson-disc distributions, Bezier camera splines, or micro-foley spectra, **author and execute a local Python synthesis script** (`python3`, via the workspace execution runner) during build preparation to emit deterministic JSON/LUTs instead of hand-guessing numbers:
- **Offline Depth & Normal Synthesis:** Generate compact grayscale depth maps / Sobel cavity maps so interactive relighting runs in `< 10KB` WebGL at runtime with zero 100MB model downloads.
- **Coordinate, Texture & Micro-Foley Prep:** Compute damped harmonic spring `linear(...)` curves, Park-Miller LCG tile orders, Archimedean spirals, Poisson-disc point clouds, Night/Day matched pairs, packed WebP sprite sheets, and clean synthesized Web Audio micro-foley cues.

## 3. Non-Negotiable Stability & Isolation Floor
- **Progressive Image-First Rendering:** Always render an immediate semantic HTML `img` element (`part="image"`, `alt`, `opacity: 1`) or static markup before crossfading the `canvas` surface (`part="canvas"`, `aria-hidden="true"`) once shader/3D compilation succeeds.
- **Single Shared WebGL Context & Viewport Virtualization:** Use a **Single Shared WebGL Context** (`gl.setScissor` / `gl.setViewport` or R3F `<View>`) as the primary industry-standard architecture for multi-card galleries and product grids, or **Viewport Virtualization** (`IntersectionObserver`) as fallback; keep `workbenchPaneReferenceBudget: 2` strictly as a non-normative internal workbench pane reference. Clamp framebuffers at `<= 1.8M` pixels (`DPR <= 2`).
- **Typed Bounds & Clean-Room Packaging:** Validate all parametric FX (`{ presetId, over }`) against the 12-preset MIT library in `catalogs/surface-fx-uniforms.json` within `HARMONY_FX_SOFT_BUDGET <= 4`, and query `de-catalog-lookup` (`catalog: "craft-recipes"`) for composable MIT idioms in `catalogs/craft-recipes.json` (perspective environmental fluid motion, anisotropic Voronoi/ridged crystal edges, refractive bead lensing, atmospheric depth). Never emit external CDN script loaders (`R52`). Run `de-detect-3d` (`detect-3d`) + `de-serve-preview` (`serve-preview`) when ES modules, `.glb`/`.wasm`, or WebGL shaders are emitted.
- **3-Layer Kinetic Scene Map & Multimodal Visual State Critique:** Separate Layer 1 autonomous Environment motion from Layer 2 Focal Subject scale/restraint and Layer 3 Interactive Surface physics so natural backdrops stay visibly alive. After coding, capture screenshots of every declared visual state (and two time-separated ambient motion frames) and record a 1–2 round visual critique via `de-design-loop` (`requiredVisualStates`, `visualStatesReviewed`, `artDirectionCritique`) rather than relying solely on geometry QC.
- **Lifecycle, Seek & Touch Safety:** Auto-pause off-screen loops via `IntersectionObserver`, clean up duplicate canvases, `rAF`s, and WebGL contexts under React `<StrictMode>` before revealing the first verified draw frame, drive scroll/time choreography through pure functions with a bounded `document.fonts` / `img.decode()` readiness race, pair silent `<video>` demos with codec/autoplay `poster` fallbacks, disambiguate touch hold vs scroll (`HOLD_MS = 160`, `SLOP_PX = 10`), and register dual seek hooks (`window.__cowokSeekTime(ms)` + `window.__cowokSeekProgress(0.0 | 0.5 | 1.0)`) on interactive `<cowok-*>` scenes.

## Universal Art Direction Principles (Domain-Agnostic)
- **Art-Directed Styling vs. Literal Simulation:** Sculpt atmosphere through depth/blur layering, optical refraction gradients, hierarchical scale/density, and deliberate breathing room rather than uncurated literal simulation.
- **Focal Hierarchy & Kinetic Restraint:** Keep one primary focal subject in each composition; secondary shader/particle layers yield in scale, luminance contrast, and velocity so typography and controls stay razor-sharp.
- **Viewport Immersion vs. App Chrome:** Preserve edge-to-edge immersion on full-bleed shader or canvas stages (`100dvh` to `y = 0`); avoid opaque app topbars that box in the optical canvas.
- **Data-UI Visual Cohesion:** Ensure overlaid charts, telemetry readouts, tables, and diagrams inherit concentric radii, shared semantic tokens, and Pre-Attentive Spotlight discipline over the active FX surface.

## Deep References
- `cowok://design-craft/lessons/19-webgl-canvas-shaders-and-media-prep`
- `cowok://design-craft/lessons/22-bounded-visual-design-loop-and-live-verify`
- Catalog baselines: `catalogs/surface-fx-uniforms.json`, `catalogs/craft-recipes.json`

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Sync shader preset bounds, fallback modes, and kinetic scenes to `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`) and media slots to `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`).
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Consume surface and accent variables from `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`).
