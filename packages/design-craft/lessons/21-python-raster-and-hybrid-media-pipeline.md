---
name: python-raster-and-hybrid-media-pipeline
version: 1.0.0
description: L2.4 HITL Media Asset Intake Gate, media-manifest.json focal anchors, Python Pillow/numpy prep, and photorealism boundary.
stage_affinity: creative-direction
token_cost_estimate: 460
user_guide_visible: true
---

# Lesson 21 — Python Raster & Hybrid Media Pipeline (`L2.4` Intake Gate)

## 1. `L2.4` HITL Media Asset Intake Gate (Before Build-Time Prep)
Before generating or transforming any hero, editorial, or product media at `L2.5`:
1. Read declared **Media Slots** from `.cowok-design/specs/05_SCREEN_SPECS.md` (locked during `L1` Content & Narrative Blueprint).
2. Prompt the user via `Unified Inline Ask` to classify each slot's provenance before running Python prep:
   - `user-supplied`: real photography, CAD renders, or brand assets processed deterministically through `de-prep-media` (`prep-media`) to crop, resize, WebP-pack, and compute `focalAnchor: { x, y, radius }`.
   - `ai-generated`: bespoke editorial scenes, portraits, or product renders generated externally and indexed in `media-manifest.json`.
   - `procedural-code` / `shader-realtime`: reserved **strictly** for geometric, optical, schematic, Sobel depth/normal maps, or abstract GLSL/Canvas2D visuals.

## 2. Strict Photorealism Boundary
- **NEVER** use Python PIL/Pillow, SVG primitives, or procedural Canvas/GLSL code to synthesize `photorealistic-human` portraits or lifelike faces. `de-prep-media` rejects `procedural-code` or `shader-realtime` slots targeting `kind: "photorealistic-human"` with `PHOTOREALISM_BOUNDARY_VIOLATION`.
- Use Python (`math`/`numpy`/`Pillow`) build-time scripts exclusively for deterministic raster resizing, Poisson-disc layouts, Sobel cavity/depth maps, and `focalAnchor` coordinate extraction.

## 3. Canonical `media-manifest.json` Contract
Lock every slot in `.cowok-design/media-manifest.json` before `GATE_2_BRAND_AND_CREATIVE` so `ui-crafter` and `Make It Your Own` (`de-emit-make-it-yours`) share exact `focalAnchor { x, y, radius }` coordinates across Website, App, and 16:9 Decks.
