---
name: diagram-infographic
version: 1.0.0
description: Generates offline SVG architecture diagrams, DAG userflows, and KPI infographics with 390px bounds and print freeze CSS.
risk_tier: 1
tags: [diagram, infographic, svg, genui]
---

# Diagram & Infographic JIT Pack

## Purpose
Renders crisp, self-contained inline SVG diagrams, topology maps, sequence flows, and executive KPI infographics without external CDNs or text walls (`Show & Play > Tell`).

## Operating Contract (Zone-2 JIT Only)
1. **Inline Vector Purity:** Emit inline SVG with an explicit 4-number `viewBox`, fluid CSS (`max-width: 100%; height: auto`), semantic CSS variable colors (`var(--bg-surface)`, `var(--border-subtle)`, `var(--text-primary)`, `var(--action-primary)`), and legible label text (`>= 10px` font size, never clipped at `viewBox` edges).
2. **Interactive Proof Blocks:** Use compact inline controls, `min(100%, ...)` card widths, and `tabular-nums` for KPI counters, timeline scrubbers, and DAG state toggles.
3. **Zero Active XSS / External Assets:** Never emit script elements, `foreignObject` SVG wrappers, inline `on*` event attributes, script-scheme URIs, inline SVG data URIs, external stylesheet links, CSS `@-import` rules, or remote `https` URLs.
4. **390px Mobile & `@media print` Freeze:** Every element must satisfy `getBoundingClientRect().right <= 390` and `el.scrollWidth <= el.clientWidth` at 390px without overflow masking. Load [references/svg-diagram-and-print-contract.md](references/svg-diagram-and-print-contract.md) for the canonical print and responsive rules.
