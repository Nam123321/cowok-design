---
name: tactile-microinteractions
version: 1.0.0
description: Clean-room MIT micro-interaction physics, 120-480ms durations, 1.85px icon cues, and reduced-motion guards.
stage_affinity: craft-screen
token_cost_estimate: 420
user_guide_visible: true
---

# Lesson 16 — Tactile Micro-Interactions & Physics (Clean-Room MIT Distillation)

## 1. Purpose & Clean-Room Attribution
Synthesizes crisp, restrained, GPU-composited micro-interaction parameters distilled in clean-room form from 5 MIT-licensed open-source references (`juandinella/microinteractions.dev`, `ibelick/motion-primitives`, `barvian/number-flow`, `pqoqubbw/icons`, and `emilkowalski/sonner` + `vaul`). Zero upstream source code is copied verbatim; every rule compiles to declarative CSS custom properties and `data-cowok-motion` hooks.

## 2. Canonical Trigger, Duration & Easing Matrix (`120ms..480ms`)

| Interaction Class | Trigger | Duration Band | Easing / Spring Curve | GPU Properties Only |
| :--- | :--- | :---: | :--- | :--- |
| **Tactile Press & Button Detent** *(microinteractions.dev)* | `:active`, pointer-down | `120ms–160ms` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | `transform: scale(0.98)`, `opacity` |
| **Hover Lift, Spotlight & Segmented Indicator** *(motion-primitives)* | `:hover`, `aria-selected` | `180ms–240ms` | `cubic-bezier(0.16, 1, 0.3, 1)` | `transform: translate3d(...)`, `opacity` |
| **Numeric Digit Roll & Metric Delta** *(number-flow)* | data value update | `260ms–360ms` | `cubic-bezier(0.22, 1, 0.36, 1)` + `tabular-nums` | `transform: translateY(...)`, `opacity` |
| **`1.85px` `<BrandIcon>` Micro-Path Cue** *(pqoqubbw/icons)* | parent hover / toggle | `200ms–280ms` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | SVG `transform`, `stroke-dashoffset` (`stroke-width: 1.85`) |
| **Toast Stack Entry & Depth Compression** *(sonner)* | event toast emit | `240ms–340ms` | `cubic-bezier(0.16, 1, 0.3, 1)` | `transform: translateY() scale()`, `opacity` |
| **Drawer / Sheet Snap & Velocity Dismiss** *(vaul)* | drag release / open | `320ms–480ms` | `cubic-bezier(0.32, 0.72, 0, 1)` | `transform: translate3d()`, backdrop `opacity` |

## 3. Non-Negotiable Motion Safety Invariants
1. **Strict GPU Compositing:** Animate ONLY `transform`, `opacity`, `clip-path`, and SVG `stroke-dashoffset`. Never animate `width`, `height`, `top`, `left`, or `box-shadow` blur radius on hot frames.
2. **Reduced Motion (`@media (prefers-reduced-motion: reduce)`):** Collapse travel transforms to `0px`, disable continuous loops/spring bounces, and substitute clean `<= 120ms` opacity crossfades (or instant state swaps) while keeping every DOM/ARIA state transition intact.
3. **Print Freeze (`@media print`):** Force `opacity: 1 !important; transform: none !important; animation: none !important; transition: none !important;` so numbers, toasts, and drawers never print mid-fade or clipped.
4. **Direct-on-Canvas Text Edit Pause:** Automatically pause ambient/continuous motion (`animation-play-state: paused`) whenever a descendant `[contenteditable="true"]`, `<input>`, or `<textarea>` holds focus so text cursors and selection handles never jitter while editing.
