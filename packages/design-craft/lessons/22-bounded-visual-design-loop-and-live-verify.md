---
name: bounded-visual-design-loop-and-live-verify
version: 1.0.0
description: Harness-native live verify precedence, detect-3d/serve-preview loopback, forensic QC gates, and bounded L3<->L4 design loop.
stage_affinity: verify-handoff
token_cost_estimate: 490
user_guide_visible: true
---

# Lesson 22 — Bounded Visual Design Loop & Harness-Native Live Verify

## 1. Harness-Native Live Verify Precedence (Zero Heavy Bundled Browser)
`design-craft` never bundles heavy browser binaries. Execute live browser verification in strict adapter-neutral order:
1. **Native Browser:** Host harness built-in browser runner / pooled Chromium evaluator.
2. **`chrome-devtools-mcp`:** Standard MCP DevTools inspection when running in external IDE harnesses.
3. **CLI Fallback (`detect-3d` + `serve-preview` + `qc-live-motion`):** Run `de-detect-3d` (`detect-3d`) to detect WebGL/GLSL/Three.js/R3F, ES `<script type="module">`, `.glb`/`.gltf`/`.wasm`, or relative `fetch('./...')` calls; spin up zero-dependency `serve-preview` on `127.0.0.1` (skipping all Prohibited Ports `3689, 5000, 6333, 6334, 6379..6383, 6390, 7000, 11434, 54321..54324`).

## 2. Inherited Forensic Verification Gates (`qc-live-motion`)
Live verification enforces 5 deterministic forensic checks without breaking offline unit checks:
- **Visual Entropy:** `shannonEntropy >= 2.5` (rejects blank white/solid canvases).
- **Real DOM Mutation:** `domShaBefore !== domShaAfter` after interactive action probes.
- **Exhaustive Interactive Crawl:** `buttonExhaustivePass === true` (`0` dead buttons/tabs/toggles).
- **Causal Gate Closure:** `causalPendingBlocked !== true`.
- **Video Evidence Hygiene:** Video captures in manifests must use `.webm` format only.

## 3. Bounded `L3 <-> L4` Visual Design Loop (`max_iterations: 3`)
Orchestrate polish through `de-design-loop` (`design-loop`) maintaining `.cowok-design/design-loop/{QUALITY_BAR.json, ISSUES.json, LOOP_STATE.json}`:
- **Strict Separation:** `builderAgent` (`ui-crafter`) != `criticAgent` (`design-auditor`).
- **Top-Impact First:** Sort open defects `critical > high > medium > low` and resolve highest-impact items per iteration.
- **Bounded & Regression-Safe:** Return `ACCEPT`, `ITERATE`, `REGRESSION_DETECTED` (if a fixed issue reopens or quality drops), or `HALT_MAX_ITERATIONS` at iteration `3`.

## 4. Bounded Multimodal Visual State Critique (`1–2` Rounds)
Geometry/runtime rules (`R01..R47`) prevent structural defects and invisible canvases, but shader poise, lighting contrast, and ambient motion read far more accurately in rendered pixels than in GLSL source:
- **Declare `requiredVisualStates` on `de-design-loop` `init`:** List key interactive states (and 2 time-separated ambient motion frames when backdrop motion matters) derived from the deliverable's Art Direction Contract.
- **Visual Comparison Against Rejected Clichés:** Inspect live screenshots for every required state, record observations via `visualStatesReviewed` + `artDirectionCritique` in `de-design-loop`, and refine for 1–2 bounded rounds if any state lapses into banned clichés or stagnant backdrop frames.
