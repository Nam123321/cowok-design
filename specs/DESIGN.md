---
id: "HUB-DESIGN"
type: "core-hub"
status: "ACTIVE"
summary: "Pure Vanilla CSS Design System (Zero-Tailwind), 4 Workbench Modes, 5-Phase Cognitive UX, StudioDrawerShell, Unified 2-Tab Edit Plane, 9-Locale Guardian & SuperAdmin Shell"
applies_when: "Designing or coding UI, checking design tokens, responsive rules, host shells, or UX patterns ([@pattern:*])"
tags: ["design", "ui", "ux", "tokens", "brand", "patterns", "responsive"]
links_to:
  - "[@spoke:tokens-and-brand]"
  - "[@spoke:host-shell-contract]"
  - "[@spoke:layout-and-responsive]"
  - "[@spoke:ux-patterns-registry]"
  - "[@spoke:iconography-and-a11y]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# DESIGN.md — Design System, Portals & UX Patterns Hub (`cowok-design`)

> **Interactive Workbench:** [design-system-and-portals.html](design/visuals/design-system-and-portals.html)
> **Index Shard:** `specs/_index/design.yaml` | **Updated:** `2026-12-22` | **Status:** `ACTIVE`

## 1. Visual Philosophy & Zero-Tailwind Host Contract
- **Mantra:** *"Warm in light. Calm in dark. Quiet by default. Color only when meaningful."*
- **Host Styling:** 100% Pure Vanilla CSS Custom Properties (`src/styles/tokens.css`, **4** host themes: `warm`, `dim`, `night`, `night-low`) with `--host-*` overlay isolation so user product themes never corrupt workbench controls.
- **Canonical Tokens:** [specs/brand/tokens/tokens.json](brand/tokens/tokens.json) & [specs/brand/brand-guideline.md](brand/brand-guideline.md).

## 2. Four Integrated Workbench Modes (`app` Portal)
1. **Flow-First Product Design & State-Hydrated Preview:** 2D SVG Bezier DAG (`DagCanvas2D`) <-> isolated `iframe` preview (`DEFAULT / LOADING / EMPTY / ERROR`, `1440 / 768 / 390`) + Element-Anchored Comments + `ChangeProposal` diff review.
2. **Dual-Pane `16:9` Presentation & Reporting CMS Studio:** Slide-over CMS form (`<16ms` `MessageChannel` sync) + live `16:9` / `16:10` / `Auto` stage + CSP-B 2D charts + Presenter View.
3. **`cowok` & `advisor` OPC Fleet Hub:** Execution agent console, embedded PTY (`$UIUX_LIVE_SPEC` `<50ms`), coordination mailbox, and `CMP-07` Design Tournament Arena (`Blind Wipe`).
4. **`agentskills.io` Plugin Hub & `Design-Only REA Forge`:** 6-state plugin lifecycle, Cron update queue, `LEARN` approval cards, and 24-lesson user library.

## 3. Active Portals & Shells
- **`app`** (`WorkbenchShell`, `src/App.jsx`): `/`, `/plugins`, `/settings`, `/presenter/:deckId`.
- **`superadmin`** (`SuperAdminShell`, `src/portals/superadmin/SuperAdminPortalApp.tsx`): `/admin/*` (stripped at build time when `VITE_ENABLE_CLOUD_ADMIN !== "true"`).

## 4. Colocated Design Spokes
- [Tokens & Brand Integration](design/tokens-and-brand.md) (`[@spoke:tokens-and-brand]`)
- [Host Shell Contract](design/host-shell-contract.md) (`[@spoke:host-shell-contract]`)
- [Layout & Responsive Breakpoints](design/layout-and-responsive.md) (`[@spoke:layout-and-responsive]`)
- [UX Patterns Registry](design/ux-patterns-registry.md) (`[@spoke:ux-patterns-registry]`)
- [Iconography, A11y & 9-Locale Guardian](design/iconography-and-a11y.md) (`[@spoke:iconography-and-a11y]`)
