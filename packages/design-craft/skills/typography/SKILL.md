---
name: typography
version: 2.0.0
category: craft
description: Defines modular type scales, tabular numerals, multilingual CJK/RTL readability, and accessible line measure.
primary_goal: Define modular type scales, expressive pairings, tabular numerals, and multilingual readability.
deliverable_kinds: [all]
tags: [typography, font, type-scale, tabular-nums, serif, display, readability, kerning, kiểu chữ, phông chữ]
positive_triggers: [typography, font pairing, type scale, tabular numerals, kieu chu, phong chu]
anti_triggers: [sql schema, userflow dag]
risk_tier: 1
---

# Typography Craft

## Purpose
Establishes clear typographic hierarchy, effortless long-form readability, crisp numeric alignment, and multilingual resilience across Latin, Vietnamese diacritics, CJK, and RTL scripts.

## Minimum Floor, Never Maximum Ceiling
Enforce the baseline legibility floor below (coherent modular scale, `tabular-nums` for metrics/tables, comfortable reading measure, minimum `400` body weight on dark surfaces). Freely layer expressive display pairings, fluid `clamp()` sizing, and optical tracking refinements when the brand identity calls for stronger editorial voice.

## Operating Protocol
1. **Modular Type Scale:** Use a consistent ratio (such as `1.200` minor third for dense operational apps or `1.250` major third for editorial/presentation canvases) with unmistakable visual separation between `h1`, `h2`, `h3`, body, and caption tiers.
2. **Tabular Numerals & Monospace Discipline:** Apply `font-variant-numeric: tabular-nums` to all KPIs, chart axes, table columns, and timestamps; reserve monospace strictly for IDs, hashes, code, and exact paths.
3. **Readable Measure & Diacritic Safety:** Keep prose line length around `45–75ch` and body `line-height >= 1.5` (increasing slightly to `1.6` for Vietnamese stacked diacritics and CJK scripts so ascenders/descenders never collide).
4. **Dark-Surface Legibility, Font-Load Gate & Optical Trimming (`cowok://design-craft/lessons/18-parametric-motion-and-kinetic-type`):** Avoid ultra-thin weights (`< 400`) on dark backgrounds; ensure `>= 4.5:1` contrast across all `themeModes`. Wait on per-face `document.fonts.load(...)` + `document.fonts.check(...)` (never `document.fonts.ready` alone) before measuring or splitting text. Use `text-box: trim-both cap alphabetic` with `@supports not` cap-height fallbacks on display headings and `line-height: 0` on inline italic serif accents so baselines stay locked.
5. **Deep Reference:** Load [references/type-scale-and-i18n.md](references/type-scale-and-i18n.md) for modular ramps, fluid CSS tokens, and CJK/Vietnamese/RTL typographic tuning.
## Visual QC Craft Guardrails (R41 & Diacritic Safety)
- **R41 KPI Unit & Currency Wrapping:** Apply `white-space: nowrap` and `font-variant-numeric: tabular-nums` on KPI value + currency/unit wrappers so symbols (`đ`, `₫`, `%`, `K`) never break awkwardly below the number.
- **Vietnamese & Diacritic Clearance:** Keep `line-height >= 1.25` on display/headings and `>= 1.5` on body copy to prevent stacked diacritic clipping, and uphold `>= 10pt` (`>= 13.3px`) minimum font size across slides and dense data badges.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Sync font stacks, modular scale ratios, tabular-num rules, and line-height minimums to `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`), honoring voice/typeface choices in `BRAND_IDENTITY.md` (`02_BRAND_IDENTITY.md`).
