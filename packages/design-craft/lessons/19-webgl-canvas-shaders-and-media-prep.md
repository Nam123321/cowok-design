---
name: webgl-canvas-shaders-and-media-prep
version: 1.0.0
description: 4-tier medium selection, Canvas 2D half-res fog, Shared WebGL Context pooling (ref 2), StrictMode cleanup, and Python offline asset prep.
stage_affinity: craft-screen
token_cost_estimate: 540
user_guide_visible: true
---

# Lesson 19 — WebGL, Canvas 2D, Procedural 3D & Offline Python Asset Prep

## 1. Pick the Lightest Medium That Carries the Idea (4-Tier Ladder)
1. **CSS / SVG (`< 2KB`):** Prefer CSS masks, glass surfaces, and SVG `stroke-dashoffset` rings whenever 2D compositing suffices.
2. **Canvas 2D Compositing:** Ideal for interactive wipes, particle trails, LED mascots, and seeded dissolve grids (`Math.round(col * size)` to avoid subpixel hairline seams).
   - **Half-Res Fog Wipe:** Paint misted overlays onto a `RES = 0.5` offscreen canvas using `ctx.globalCompositeOperation = "destination-out"`, rounded caps (`lineCap = "round"`), and check `"filter" in CanvasRenderingContext2D.prototype` before relying on `ctx.filter` blur (fallback cleanly to layered alpha circles on engines lacking canvas filter).
3. **Pure GLSL (`WebGL1 / WebGL2`, Zero Three.js):** Use for Ping-Pong FBO glass refraction, WebGL2 ASCII glyph coverage atlases, signed-distance-field (`smooth-min`) fluid loaders, and 14-step heightfield relighting.
4. **Procedural Three.js 3D (Strict Opt-In):** Use only for genuine 3D camera flights, exploded layers, or flat-shaded low-poly (`EdgesGeometry`) product guides. Lazy-load, cap pixel count, and always run `.dispose()` on geometries, materials, textures, and `WebGLRenderer` upon unmount.

## 2. Shared WebGL Pooling, Image-First & Preload Hygiene
- **Single Shared Context / Viewport Virtualization (`workbenchPaneReferenceBudget = 2` internal ref):** Browsers evict older contexts above ~8–16 instances. Prefer **one shared WebGL context (`gl.setScissor` / R3F `<View>`)** or **viewport-virtualized `IntersectionObserver`** mounts (`<= 1.8M` pixel render cap, `DPR <= 2`); treat `<= 2` purely as a non-normative multi-pane workbench reference.
- **Image-First Progressive Enhancement:** Paint a semantic HTML `img` element (`part="image"`, `alt`) immediately; only fade in the `canvas` (`aria-hidden="true"`) once shader compilation succeeds.
- **No Double Media Downloads:** When computing progress streams in JS, declare preload `rel="preload" as="fetch" crossorigin` (not `as="image"`), read `ReadableStream` chunks for byte-accurate progress, and bind via `URL.createObjectURL(blob)` (revoking on unmount).
- **Zero External Script Egress (`R52`):** Never embed external CDN script loaders in exported components; use self-contained offline bundles.

## 3. Touch, StrictMode & Offline Python Forge
- **React 19 `<StrictMode>` Double-Mount, First-Frame Reveal & Cleanup:** Dispose any prior canvas child inside the mount container before creating a new WebGL/2D canvas, cancel `rAF`, disconnect `ResizeObserver` / `IntersectionObserver`, invoke `WEBGL_lose_context` / geometry `.dispose()` on unmount, revert `gsap.context()` cleanly (never return a teardown function inside the `gsap.context()` callback), and reveal `opacity: 1` only after the first verified draw frame succeeds.
- **Pure-Function Choreography & Bounded Readiness:** Keep scroll/time interpolation as pure deterministic functions (`progress -> transform | uniforms`) shared between live listeners and seek hooks, and wrap `document.fonts.ready` + critical `img.decode()` calls in a bounded `Promise.race` timeout (`<= 800ms`) so slow fonts or images never stall first paint.
- **Silent-Demo Media Fallback (Codec & Autoplay Guard):** Declare `muted playsInline loop` on ambient demo `<video>` elements, catch `.play()` promise rejections cleanly without surfacing unhandled console errors, and display a static `poster` / SVG / Canvas fallback whenever the browser blocks autoplay or lacks codec support.
- **Touch Disambiguation:** On fine vs coarse pointers, require `HOLD_MS = 160` and `SLOP_PX = 10` before locking pointer drag on interactive relight/lens widgets so page vertical scrolling remains uninterrupted.
- **Python Offline Forge:** Compute Sobel normal/depth/cavity maps (`He et al.` self-guided smoothing), Night/Day lighting pairs, alpha-band color decontamination, packed WebP frame sequences, and Web Audio micro-foley parameters in Python at build time — keeping runtime bundles fast and air-gap clean.
