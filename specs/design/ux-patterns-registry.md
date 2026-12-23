---
id: "spoke:ux-patterns-registry"
title: "UX Patterns Registry & Reusable Workbench Primitives"
type: "spoke"
hub: "DESIGN.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:ux-patterns-registry]"
  - "[@pattern:cognitive-phase-stepper]"
  - "[@pattern:studio-drawer-shell]"
  - "[@pattern:unified-2tab-edit-plane]"
  - "[@pattern:cmp-07-design-tournament]"
  - "[@pattern:split-export-modal]"
  - "[@pattern:jit-permission-card]"
summary: "Registered UI/UX patterns shared across workbench flows, studios, and Epic-19 interactive cards"
applies_when: "Designing screens, reusing shared studio drawers, or adding chat cards"
tags: ["patterns", "components", "ux"]
links_to:
  - "[@hub:DESIGN]"
---
# UX Patterns Registry (`[@spoke:ux-patterns-registry]`)

- `[@pattern:cognitive-phase-stepper]` **5-Phase Cognitive Progressive UX:** `sketch-paper` Phase 1 -> Brand Studio Phase 2 -> Edit Plane Phase 3 -> QC/Approve Phase 4, with non-destructive `<16ms` wireframe lens.
- `[@pattern:studio-drawer-shell]` **`StudioDrawerShell` (`PAT-09` / `CMP-17`):** Resizable master-detail right drawer (`<= 85vw`), `StudioSubChatPane` (syncs back to main chat), `StudioThreeTierToolbar`, and `StudioSpatialActionBar` (`[C]`, `[E]`, `[S]`, `[I]`).
- `[@pattern:unified-2tab-edit-plane]` **Non-Duplicate 2-Tab Edit Plane:** `Tab 1: Properties & Data` (icons, 7-chart 4-source intake) | `Tab 2: Effects` (96 Multi-FX, 36 MIT micro-interactions) + dirty-gated Lock / Project Sync / Quick Variations headers.
- `[@pattern:cmp-07-design-tournament]` **`CMP-07` Design Tournament Arena:** 4 orthogonal axes, `Blind Wipe` comparison slider, `Cross-Variant Borrow` preserving `data-ff-id` anchors.
- `[@pattern:split-export-modal]` **Split Export Modal:** Defaults to non-tech `Share & Present` (Offline HTML, Vector PDF, Canva-Ready, Figma Scene Graph JSON v2) separated from `Developer Handoff` (ZIP, GitHub PR).
- `[@pattern:jit-permission-card]` **JIT `ask_user` & Permission Card (`EPIC-19` / `STORY-19.2`):** Planned inline chat card inside `AgentChatPanel` offering `Approve Once | Deny | Custom Answer` for 1-Way Door choices or opt-in external tool grants.
