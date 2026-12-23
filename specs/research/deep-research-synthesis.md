---
id: "spoke:deep-research-synthesis"
title: "Deep Research Synthesis (Brownfield Consolidation)"
type: "spoke"
hub: "PRODUCT.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:deep-research-synthesis]"
summary: "Consolidated empirical findings from 9 legacy research dossiers and live Epic-18/Epic-19 diagnostics"
applies_when: "Checking architectural rationale, prior-art evidence, or ToS/security boundaries"
tags: ["research", "prior-art", "rea", "decision-engine", "brownfield"]
links_to:
  - "[@hub:PRODUCT]"
  - "[@hub:ARCHITECTURE]"
---
# Deep Research Synthesis (`[@spoke:deep-research-synthesis]`)

> All 9 original research dossiers remain preserved verbatim (read-only) under `_iwish-output/1. Idea Discovery/1.4. research/` and summarized in `_iwish-output/2. Product Planning/2.10. research-report.md`.

| Dossier (`_iwish-output/1. Idea Discovery/1.4. research/`) | Disposition | Key Architectural Finding Retained |
| :--- | :---: | :--- |
| `uiux-os-deep-rea-mechanization-study.md` | `RETAINED` | Design-only mechanization principles from OpenDesign, Archify, 3DVIZ-Pro-Max, Codex CLI, UI/UX Pro Max. |
| `uiux-os-awesome-re-synthesis.md` | `RETAINED` | Prior-art comparison over `16,809`–`17,681` catalog entries (`Onlook`, `Pencil.dev`, `Stagewise`, `Slidev`, `Marp`, `Reveal.js`). |
| `uiux-os-harness-architecture-debate.md` | `UPDATED` | Evolved from 9 flat specs into **2-Tier (`4 + 5`) Living Specs** with `01..09_*.md` backward aliases. |
| `technical-research-tech-stack-rust-go-vs-node.md` | `RETAINED` | Justifies Day-1 **Rust Core Daemon** (`12` crates in live `Cargo.toml`) + React 19 / Vite 8 SPA. |
| `design-constraints-and-iconology-standards.md` | `RETAINED` | Project-scoped `PROJECT_CONSTRAINTS` + `cowok-brand-product-system-v4.3` flagship preset. |
| `design-os-studio-rea-and-opc-fleet-study.md` | `RETAINED` | `cowok` + `advisor` OPC Fleet, `agentskills.io`, `JEV — TypeSafe` primitives, `$UIUX_LIVE_SPEC` PTY. |
| `decision-engine-and-self-evolution-study.md` | `RETAINED` | 5-stage `DecisionCascadeClient`, `RubricShield`, `LEARN` (`SLPR >= 0.95`), sealed anti-Goodhart eval. |
| `ux-userflow-cognitive-progression-and-25-sim-cases.md` | `RETAINED` | 5-phase cognitive progression (`sketch-paper` -> Brand -> Edit -> QC -> Export) and `UC-01..UC-25` suite. |
| `rea-pptx-ooxml-rust-exporter-blueprint.md` | `RETAINED` | Native Rust OOXML `.pptx` exporter blueprint (editable shapes + visual-exact fallback disclosure). |

## Net-New Findings Driving `EPIC-19` (`UPDATED` — 2026-12-22)
- **Live `agy` 1.6.1 Headless Diagnostics (`5.14.20`):**
  1. None of the existing `cowok_*` MCP tools fetch external URLs or GitHub READMEs (`STORY-19.1`).
  2. Single-tool extraction + fixed `MAX_REACT_ROUNDS = 8` creates bottlenecks and lacks interactive JIT `ask_user` permission cards (`STORY-19.2`).
  3. Agents lack project-jailed on-demand file reading (`cowok_workspace_files`), and `agy` 1.6.1 emits real `stream-json` `usage` (`input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`) currently discarded as `unmeasured_cli` (`STORY-19.3`).
  4. Outbound external MCP client and headless live browser visual verification loop are unimplemented (`STORY-19.4`).
  5. Process hygiene (`env_clear` + `-PGID`) alone does not satisfy kernel/container isolation required for `/rea` Tier `R2`/`R3` (`STORY-19.5`).

## Legal & ToS Compliance Gate (`ADR-010`)
- **Explicitly Rejected:** OAuth token extraction, cookie/web-session spoofing, and automated account credential rotation (e.g., `CLIProxyAPI`, `sub2api`, `Antigravity-Manager`, `opencode-antigravity-auth`, `meridian`). Preserves `ManualOnly` account policy.
