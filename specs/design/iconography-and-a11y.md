---
id: "spoke:iconography-and-a11y"
title: "Iconography, WCAG AA Accessibility & 9-Locale Formatting Guardian"
type: "spoke"
hub: "DESIGN.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:iconography-and-a11y]"
summary: "Brand SVG icon manifest policy, WCAG 2.2 AA contrast/target floors, and 9-locale i18n parity contract"
applies_when: "Adding icons, user-facing strings, numbers/dates, or running accessibility checks"
tags: ["icons", "a11y", "wcag", "i18n", "locales"]
links_to:
  - "[@hub:DESIGN]"
---
# Iconography, A11y & 9-Locale Guardian (`[@spoke:iconography-and-a11y]`)

- **Iconology:** Flagship preset ships `143–145` curated Brand SVG icons validated via `crates/constraint-engine`.
- **Accessibility Baseline:** Minimum contrast `4.5:1` (`WCAG AA`), minimum interactive hit target `--hit-target-min: 44px`, keyboard navigation (`Esc` modal/fullscreen exit, `inert` / `aria-hidden` drawer guards), and `prefers-reduced-motion` support in Multi-FX/choreography.
- **9-Locale Formatting Guardian:** 100% translation key parity across `src/i18n/locales/{en,es,fr,it,ja,ko,pt,vi,zh}.json`. Format all numbers, percentages, and dates through `src/hooks/useFormatter.ts` (zero hardcoded locale strings).
