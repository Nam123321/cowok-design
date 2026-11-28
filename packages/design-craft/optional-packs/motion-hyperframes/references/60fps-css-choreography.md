# 60fps GPU-Composited CSS Choreography & Unified Freeze Contract

## 1. GPU-Composited Property Budget (`AC-03`)
To sustain locked `60fps` rendering without main-thread layout thrashing:
- **Allowed animated properties (keyframes & transitions):** `transform`, `opacity`, `clip-path`, `filter`, and SVG `stroke-dashoffset`.
- **Forbidden animated properties:** `width`, `height`, `top`, `left`, `right`, `bottom`, `margin`, `padding`, `border-width`, `font-size`, and `transition: all`.
- **Subtle 3D Tilt & Spotlight:** Clamp `rotateX` / `rotateY` inside `perspective(900px)` to `<= 6deg`, and drive radial spotlight overlays via CSS custom properties (`--hf-spot-x`, `--hf-spot-y`) on a `pointer-events: none` layer.

## 2. SVG Data-Beam & Constellation Choreography
- Always use inline SVG with an explicit 4-number positive `viewBox="0 0 <w> <h>"` and fluid sizing (`display: block; width: 100%; max-width: 100%; height: auto;`).
- Animate data beams using CSS `@keyframes` over `stroke-dashoffset` and `opacity` (never SVG SMIL tags or `foreignObject`).
- Keep any SVG `<text>` annotations at `font-size >= 10` with `tabular-nums` for frame counters and latency metrics.

## 3. Unified `@media (prefers-reduced-motion: reduce)` & `@media print` Freeze Contract (`AC-04`, `EC-E15-07`, `BS-04`)
Every generated stylesheet for `motion-hyperframes` must include BOTH `@media (prefers-reduced-motion: reduce)` and `@media print` declaring the unified `!important` freeze rules so exported PDFs, PPTX snapshots, and reduced-motion sessions never stall at an invisible `opacity: 0` keyframe:

```css
.hf-stage {
  box-sizing: border-box;
  width: min(100%, 720px);
  max-width: 100%;
  font-variant-numeric: tabular-nums;
}

.hf-scene {
  transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease;
}

@media (max-width: 900px) {
  .hf-stage {
    width: 100%;
    max-width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .hf-stage, .hf-scene, .hf-beam, .hf-card, .hf-controls, [data-hf-reveal] {
    opacity: 1 !important;
    transform: none !important;
    transition: none !important;
    animation: none !important;
  }
}

@media print {
  .hf-stage, .hf-scene, .hf-beam, .hf-card, .hf-controls, [data-hf-reveal] {
    opacity: 1 !important;
    transform: none !important;
    transition: none !important;
    animation: none !important;
  }
  .hf-particles, .hf-ambient-glow {
    display: none !important;
  }
}
```

## 4. Offline-Only CSP Purity (`EC-E15-01`, `EC-E15-03`)
All fragments must pass `plugin_host::motion_qc` and `html_forge::sanitize_html_with_profile` with zero script elements, zero `on*` inline handlers, zero script-scheme URIs, zero `foreignObject` elements, zero external stylesheet links or CSS `@-import` rules, and zero remote `https` URLs.
