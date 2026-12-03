---
name: motion-hyperframes
version: 1.0.0
description: Generates offline 60fps GPU-composited motion choreography, SVG data beams, and keyboard-accessible HyperFrames storyboards with print and reduced-motion freeze guards.
risk_tier: 2
tags: [motion, hyperframes, choreography, storyboard, 60fps]
---

# Motion Choreography & HyperFrames JIT Pack

## Purpose
Delivers declarative `60fps` motion choreography, SVG data-beam and constellation paths, subtle 3D tilt/spotlight highlights, and continuous `HyperFrames` frame-composition storyboards without bloating baseline CRUD or form sessions.

## Operating Contract (Zone-2 JIT Only)
1. **GPU-Composited 60fps Discipline:** Animate only compositor-friendly properties (`transform`, `opacity`, `clip-path`, `filter`, and SVG `stroke-dashoffset`). Never animate layout-thrashing properties (`width`, `height`, `top`, `left`, `margin`, `padding`) or `transition: all`.
2. **HyperFrames Continuous Storyboard & Keyboard Scrubber:** Model showcase scenes over normalized timeline progress (`0 to 100`) with a direct replay/play button and keyboard-accessible scrubber (`Space`, `Enter`, `ArrowLeft`, `ArrowRight`, `Home`, `End`) using `role="slider"` and `tabindex="0"` (or native range input).
3. **Offline CSP & Self-Contained Purity:** Emit zero inline script elements, zero `on*` event attributes, zero script-scheme URIs, zero `foreignObject` SVG wrappers, zero external CDN links, and zero remote URLs. Host-managed `requestAnimationFrame` drivers must pause immediately on `document.hidden === true` (`visibilitychange`) or when OS `prefers-reduced-motion: reduce` is active.
4. **Reduced-Motion & `@media print` Freeze Reveal:** Always emit both `@media (prefers-reduced-motion: reduce)` and `@media print` with unified `!important` freeze rules (`opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;`) plus a host `beforeprint` reveal hook to override any inline `opacity: 0` so PDF and PPTX exports never freeze on a hidden frame.

## References
- Storyboard timeline, scrubber keyboard A11y, and RAF visibility pause: [references/hyperframes-storyboard.md](references/hyperframes-storyboard.md)
- GPU 60fps choreography, SVG data beams, and print/reduced-motion CSS contract: [references/60fps-css-choreography.md](references/60fps-css-choreography.md)
