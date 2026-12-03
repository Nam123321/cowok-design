---
name: sprite-pixel
version: 1.0.0
description: Generates crisp SVG and canvas pixel art sprites with integer scaling, imageSmoothingEnabled=false, steps(N, end) motion, and frame-0 print freeze.
risk_tier: 1
tags: [pixel-art, sprite, canvas, svg, animation]
---

# Pixel Art & Step Sprite JIT Pack

## Purpose
Produces razor-sharp pixel art graphics and frame-stepped sprite animations using integer SVG pixel grids or `<canvas>` buffers without anti-aliasing blur.

## Operating Contract (Zone-2 JIT Only)
1. **Crisp Pixel Grid & CSS Rendering:** Declare `image-rendering: pixelated; image-rendering: crisp-edges;` on sprite surfaces, and `shape-rendering="crispEdges"` on inline pixel-grid SVGs with positive integer `viewBox` dimensions.
2. **Canvas Smoothing Lock & Integer Scaling (`EC-E15-10`):** When drawing via `<canvas>` 2D context, always enforce `ctx.imageSmoothingEnabled = false` and multiply target widths/heights by integer scale factors (`1`, `2`, `3`, `4` — never fractional scales like `1.5`).
3. **Stepped Frame Motion:** Drive sprite-sheet animations exclusively with `steps(N, end)` and integer frame offsets; forbid `linear`, `ease`, or `cubic-bezier` tweening across sprite frames.
4. **Print & Reduced-Motion Frame-0 Freeze (`AC-05`):** Inside `@media print` and `@media (prefers-reduced-motion: reduce)`, halt all motion (`animation: none !important; transition: none !important;`) and pin the sprite crisply to frame `0` (`background-position: 0 0; transform: none !important;`).
5. **Offline Purity:** Never fetch sprite sheets from remote `https` URLs. Load [references/pixel-grid-step-motion.md](references/pixel-grid-step-motion.md) for canonical templates.
