---
name: dashboard-ux
version: 2.0.0
category: craft
description: Structures calm operational dashboards with KPI metric lines, progressive filters, data tables, and detail drawers.
primary_goal: Structure calm operational SaaS dashboards with KPI lines, filters, tables, and detail drawers.
deliverable_kinds: [app]
tags: [dashboard, saas, crm, admin, kpi, table, drawer, filter, operational, bảng điều khiển]
positive_triggers: [dashboard, saas, crm, admin, kpi, table, drawer, bang dieu khien]
anti_triggers: [pitch deck, slide deck, keynote, editorial showcase, observatory, portfolio, exhibition, museum, landing page]
risk_tier: 1
---

# Dashboard UX Craft

## Purpose
Organizes operational and analytical interfaces around rapid 3-second executive scannability, calm hierarchy, and zero decorative widget bloat. Pairs natively with the verbatim `dashboard-design` upstream skill and `data-viz-storyteller`.

## Minimum Floor, Never Maximum Ceiling
Start from the calm structural floor below (top KPI metric line, progressive filter bar, primary visualization/table, non-disruptive inspection drawer). Expand naturally with linked cross-filtering, saved views, cohort tabs, or real-time status strips whenever the domain workflow requires richer operational control.

## Operating Protocol
1. **Top-Fold KPI Scan Priority:** Lead with a compact horizontal KPI Metric Line (`tabular-nums`, period delta pill, optional target tick) rather than oversized multi-row hero cards.
2. **Progressive Disclosure Controls:** Place primary filters (timeframe, segment, search) in a single-row `AdvancedFilterBar`; fold secondary facets into a collapsible filter popover so canvas height stays generous.
3. **Calm Visual Grid:** Use an adaptive 12-column responsive grid collapsing cleanly across desktop, tablet, and mobile viewports; preserve generous breathing space (`>= 24px` section rhythm) and semantic CSS tokens (`var(--bg-surface)`, `var(--bg-workspace)`, `var(--border-default)`).
4. **Non-Disruptive Detail Inspection:** Route row drill-downs and record edits into a slide-over `RightDrawer` instead of jarring page jumps that lose table scroll and filter state.
5. **Deep Reference:** Load [references/operational-layout-patterns.md](references/operational-layout-patterns.md) for density modes, table anatomy, empty/loading states, and drawer composition.
## Visual QC Craft Guardrails (`R39`, `R41` & `R42`)
- **R39 No Clipping Traps:** Wrap wide KPI strips or tables in `overflow-x: auto` containers; NEVER set `overflow: hidden` / `overflow-x: hidden` on navbars, toolbars, or metric grids where text/actions can clip off-edge.
- **R41 Muted-Text Contrast Floor:** Keep `--text-muted` labels and secondary KPI units at `>= 4.5:1` WCAG AA contrast against card and workspace surfaces.
- **R42 Single-Line KPI Units, Compact Controls & Table Spacing:** Keep currency/unit symbols (`đ`, `₫`, `USD`, `%`), status pills, risk badges, and action buttons inline with `white-space: nowrap`, `font-variant-numeric: tabular-nums`, clean `padding`/`gap`, and fluid `clamp()` sizing so units and compact controls never wrap or clip.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Sync table/KPI ViewModels to `DATA_CONTRACT.md` (`06_DATA_CONTRACT.md`), drawer/panel layouts to `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`), and dense state behavior to `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`).
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Reuse `[PROMOTED]` table/filter/drawer standards from `PATTERN_LIBRARY.md` (`07_COMPONENT_REGISTRY.md`).
