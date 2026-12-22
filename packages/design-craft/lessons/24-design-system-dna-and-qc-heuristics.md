---
name: design-system-dna-and-qc-heuristics
version: 1.0.0
description: Palette hierarchy, type pairings, radius/elevation rules, and Do/Don't DNA audit heuristics across 376 design systems (134 web + 242 mobile).
stage_affinity: direct-brand-style
token_cost_estimate: 420
user_guide_visible: true
---

# Lesson 24 · Design System DNA & Deterministic QC Heuristics

> Ground design generation, visual refactoring, and quality audits in structured brand DNA principles distilled from `catalogs/design-systems/index.json` and `catalogs/design-systems/slices.json` (`376` MIT-licensed reference systems: `134` web/cross + `242` mobile).

---

## 1. Core DNA Dimensions (Evaluate Before Coding & During Refactor)

1. **Palette & Surface Hierarchy (Restraint Over Saturation):**
   - Separate **Canvas** (`backgroundHex`), **Elevated Surface** (`surfaceHex`), **Primary Ink** (`textHex`), and **Signature Accent** (`primaryHex`).
   - High-craft editorial/technical systems (e.g., Linear, Vercel, Notion, Stripe) reserve the primary chromatic accent for key CTAs, active indicators, and focus rings — never saturating every card border or background.
   - Maintain WCAG AA contrast (`>= 4.5:1` body, `>= 3.0:1` interactive UI/headings) across every declared `themeMode`.

2. **Typography Pairing & Measure Discipline:**
   - Honor the chosen system's **Heading vs. Body vs. Mono** triad (`headingFont`, `bodyFont`, `monoFont`), modular ratio, negative display tracking on geometric sans (`-0.02em`..`-0.03em`), and `font-variant-numeric: tabular-nums` on telemetry/KPI columns.
   - Keep prose blocks compact (`45–75ch`) and preserve safe Vietnamese/CJK line-heights (`>= 1.5` body).

3. **Elevation, Border Contrast & Modular Radius:**
   - Match surface separation strategy to the system archetype: crisp `1px` hairlines on dark technical panels vs. warm paper tint shifts on editorial workspaces vs. concentric rounded cards (`innerRadius = max(0, outerRadius - padding)`).

4. **Component & Layout Grammar (`slices.json`):**
   - Extracted component recipes (`patterns/components`) live strictly in `[COLLECTED / REFERENCE]` until promoted by a human into Tier-1 `PATTERN_LIBRARY.md`.
   - Enforce `overflow-x: visible` / wrapping pill rails (`R39`), zero horizontal overflow on mobile (`E6`), and explicit link contrast on both light and dark footers (`R40`).

---

## 2. Deterministic Agent Workflow (`de-catalog-lookup` + `de-design-system-audit`)

1. **Discovery & Human Co-Selection (`de-catalog-lookup`):** Query `catalog: "design-systems"` (by `query`, `category`, `themeMode`, or `platform`) or `catalog: "design-system-slices"` to recommend 2–3 candidate systems tailored to the user's product, **and** explicitly guide the user that they can open **Quy trình → 2. Phong cách** (or **Studio Thương hiệu**) anytime to browse all `376` systems visually (filtering by `All / Web / Mobile / Web+Mobile`), preview live UI kits or compare 2–3 options on Canvas, and click **Áp dụng cho dự án** / **Gửi Agent**. Emit optional `uiEvents: [{ "type": "OPEN_DESIGN_SYSTEM_EXPLORER", "slugs": [...] }]` when highlighting curated recommendations.
2. **Project Application vs. Sandbox Trial:** Apply tokens non-destructively in Canvas preview first; persist to Tier-1 `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`) + `BRAND_IDENTITY.md` (`02_BRAND_IDENTITY.md`) only via authorized workflow, honoring `LockedRuleChangeReceipt` if the project brand is already `CONFIRMED`.
3. **Audit (`de-design-system-audit`):** Before finishing any build or refactor against a target design system `slug`, run `de-design-system-audit` against the generated HTML/CSS to detect missing semantic tokens, unaligned font families, hardcoded generic gradients, or system `donts` violations.
