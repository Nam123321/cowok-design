---
name: parametric-motion-and-kinetic-type
version: 1.0.0
description: Font-load gating, grapheme-safe splitting, clearProps filter safety, 1-rAF scroll, and Python curve LUT synthesis for 60fps motion.
stage_affinity: craft-screen
token_cost_estimate: 520
user_guide_visible: true
---

# Lesson 18 — Parametric Motion, Kinetic Typography & Font/Backdrop Safety

## 1. Per-Face `document.fonts.load(...)` Gate (Never `document.fonts.ready` Alone)
`document.fonts.ready` can resolve *before* newly inserted `@font-face` rules start fetching, causing line wraps and glyph widths to jump mid-animation.
- **Required pattern:** Explicitly await every active weight/style face before measuring split text:
  ```ts
  await Promise.all([
    document.fonts.load('400 1em "Instrument Serif"'),
    document.fonts.load('500 1em "Geist"'),
  ]);
  ```
- Re-verify `document.fonts.check(...)` and listen to `ResizeObserver` + `document.fonts.addEventListener("loadingdone", ...)` so word/line wrappers (`offsetTop` grouping) re-split cleanly while preserving `timeline.time()`.

## 2. CSS Backdrop-Root Trap (`filter: blur(0px)` Glass Killer)
Leaving `filter: blur(0px)` or `will-change: filter` on a container after an entrance blur-in creates a **CSS Backdrop Root**, silently destroying `backdrop-filter` blur on every frosted card or sticky navbar inside it.
- **Required fix:** Explicitly clear `filter: none` / `will-change: auto` (`clearProps: "filter"` in timeline teardown) the moment a reveal tween settles.

## 3. Optical Type Trimming & Accessible Grapheme Splitting
- **Optical Trim:** Apply `text-box: trim-both cap alphabetic;` on tight architectural headlines and provide `@supports not (text-box: trim-both cap alphabetic)` cap-height padding fallbacks so vertical optical rhythm holds across engines.
- **Mixed-Face Inline Baseline Lock:** Set `line-height: 0` on inline italic serif accents embedded inside geometric sans headlines so the serif's deeper descender metrics do not inflate the parent line box.
- **Grapheme & A11y Parity:** Apply `Title/UPPER/lowercase` transforms in JavaScript *prior* to splitting with `Intl.Segmenter(locale, { granularity: "grapheme" })` (preserving stacked Vietnamese diacritics & multi-codepoint emoji). Render one `.cowok-sr` full string for screen readers and `aria-hidden="true"` on the animated span tree.

## 4. Scroll Coupling & Python Build-Time Curve/Path Synthesis
- **Native 1-rAF Scroll (`No Forced Hijack`):** Drive chapter progress and nav polarity crossfades (`M3`/`M5`) via a single `requestAnimationFrame`-coalesced listener reading `el.getBoundingClientRect()`. Avoid heavy ScrollTrigger or smooth-scroll libraries unless explicitly opted in.
- **Python Offline Precomputation:** Generate spiral coordinates, damped spring ODE tables (`linear(...)`), cubic-bezier Newton-Raphson LUTs, and 32-bit `hashRand` / Park-Miller LCG index permutations in Python during prep so runtime code stays concise, deterministic, and scrubbable via `window.__cowokSeekTime(ms)`.
