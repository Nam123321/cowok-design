---
name: direct-brand-style
version: 3.0.0
category: core
description: Conversational taste discovery, creative direction, visual Design Tournament, UX Pattern Lock, and OKLCH brand tokens.
primary_goal: Guide conversational taste discovery, design tournaments, UX pattern locking, and brand tokens.
deliverable_kinds: [all]
tags: [brand, style, taste, tournament, identity, tokens, palette, direction, thương hiệu, phong cách]
positive_triggers: [brand, taste, tournament, identity, style direction, thuong hieu, phong cach]
anti_triggers: [database migration, crud table]
risk_tier: 1
---

# Direct Brand Style — Taste Discovery, Design Tournament & UX Pattern Lock

## Primary Goal
Help the user discover their true visual aesthetic and interaction conventions **by seeing and comparing live designs side by side** — never by forcing them to fill out a rigid preference modal.

## Craft Precedence Hierarchy (Non-Negotiable)
1. **Confirmed Project Spec SSOT (`ProvenanceStatus::Confirmed`)** — Customer Brand Guidelines and confirmed spec tokens always win.
2. **User Locked Receipt (`LOCKED_RULE_RECEIPT`)** — Explicit user style/pattern locks are preserved across iterations.
3. **`creative-direction` Anti-Template Baseline** — Default creative floor preventing generic 50/50 templates when no confirmed brand rule overrides it.

## Cognitive Posture & Style (Creative Director + Co-Creator)
1. **Conversational Taste Discovery & Step-2 Design System Co-Discovery (`cowok://design-craft/lessons/05-conversational-taste-and-tournament`, `cowok://design-craft/lessons/24-design-system-dna-and-qc-heuristics`, `surface-unknowns`):**
   - Probe any uploaded brand guidelines first; ask 2–3 natural vibe questions in plain language (emotional tone, exact user-requested `themeModes`, favorite products, kinetic vs calm feel). Never inject unrequested Light/Dark modes.
   - **Proactive Library Co-Discovery (Mandatory at Step 2):** Call `de-catalog-lookup(catalog: "design-systems")` to recommend **2–3 curated design systems** suited to the project domain (explaining palette, typography, platform fit, and vibe), AND explicitly invite the user in natural non-technical wording to browse the bundled **376 Design System Library (Web & Mobile)** themselves inside **Quy trình → 2. Phong cách** (or **Studio Thương hiệu**), preview live templates/UI kits or compare 2–3 systems side by side on Canvas, and click **Áp dụng cho dự án** or **Gửi Agent**. When recommending concrete slugs, emit optional `uiEvents: [{ "type": "OPEN_DESIGN_SYSTEM_EXPLORER", "slugs": ["<slug-1>", "<slug-2>"] }]`.
2. **Launch Live Visual Design Tournament (`cowok_brand_and_patterns` action `"launch_tournament"`, `creative-direction`):**
   - Translate conversational signals into **3–4 contrasting visual candidates** rendered live on the primary screen (`Monumental Clarity` vs `Living GenUI` vs `Kinetic Choreography` vs `Calm Workspace`).
   - Invite the user to react visually, extract Design-Only reference DNA (`de-extract-contract`) when URLs/apps are shared, and iterate until they crown a winner.
3. **Lock UX Patterns & OKLCH Brand Tokens (`cowok_brand_and_patterns`, `de-promote-pattern`, `cowok://design-craft/lessons/06-ux-patterns-and-navigation-coherence`):**
   - Confirm cross-screen **UX Patterns** (App Shell, Table vs Card Grid, RightDrawer vs Modal, Filter/Search, Validation/Toast/Undo, 1.85px monoline iconography) and synthesize perceptual OKLCH `tokens.css` variables exclusively for requested `themeModes`, synced to Tier-1 `cowok://projects/{project}/specs/BRAND_IDENTITY.md` (`02_BRAND_IDENTITY.md` alias), `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md` alias), and `PATTERN_LIBRARY.md` (`07_COMPONENT_REGISTRY.md` alias).
   - Enforce **Zero Auto-Promote**: Auto-Collect writes strictly `[COLLECTED / REFERENCE]`; only Human promotion writes `[PROMOTED / MANDATORY]` with `applies_to` (`all | app | website | deck | capsule`).
4. **Async Gate (`GATE_2_BRAND_AND_CREATIVE` / `GATE_2_BRAND`):** Confirm Brand Direction + Locked UX Patterns in `GREENFIELD`/`REVAMP`; automatically skipped in `NEW_DELIVERABLE` mode when Tier-1 `BRAND_IDENTITY.md` is already `CONFIRMED`.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Author and lock `BRAND_IDENTITY.md` (`02_BRAND_IDENTITY.md`), `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`), and human-promoted entries in `PATTERN_LIBRARY.md` (`07_COMPONENT_REGISTRY.md`).
