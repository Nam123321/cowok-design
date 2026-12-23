---
id: "spoke:adr-registry"
title: "ADR & TDR Decision Registry (ADR-001..ADR-010, TDR-001..TDR-008)"
type: "spoke"
hub: "ARCHITECTURE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:adr-registry]"
  - "[@adr:ADR-001]"
  - "[@adr:ADR-002]"
  - "[@adr:ADR-003]"
  - "[@adr:ADR-004]"
  - "[@adr:ADR-006]"
  - "[@adr:ADR-007]"
  - "[@adr:ADR-009]"
  - "[@adr:ADR-010]"
  - "[@adr:TDR-001]"
  - "[@adr:TDR-002]"
  - "[@adr:TDR-003]"
  - "[@adr:TDR-004]"
  - "[@adr:TDR-005]"
  - "[@adr:TDR-006]"
  - "[@adr:TDR-007]"
  - "[@adr:TDR-008]"
summary: "Canonical index of all accepted Architecture and Technical Decision Records pointing to preserved verbatim files in _iwish-output/"
applies_when: "Checking 1-Way Door architectural decisions or justifying structural pivots"
tags: ["adr", "tdr", "decisions"]
links_to:
  - "[@hub:ARCHITECTURE]"
---
# ADR & TDR Registry (`[@spoke:adr-registry]`)

> Full original ADR markdown files are preserved verbatim (read-only) under `_iwish-output/2. Product Planning/ADRs/` and `_iwish-output/2. Product Planning/tech-decision-registry.yaml`.

## 1. Architecture Decision Records (`ADR-*`)
| Anchor | Title | Status | Preserved Source |
| :--- | :--- | :---: | :--- |
| `[@adr:ADR-001]` | Harness OS Architecture | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-001-Harness-OS-Architecture.md` |
| `[@adr:ADR-002]` | Tech Stack Tradeoffs (Rust vs Go vs Node) | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-002-Tech-Stack-Tradeoffs-Rust-Go-vs-Node.md` |
| `[@adr:ADR-003]` | Strict Design Constraints (Zero-Tailwind & Brand Iconology) | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-003-Strict-Design-Constraints-Zero-Tailwind-and-Brand-Iconology.md` |
| `[@adr:ADR-004]` | `cowok` Orchestrator, `advisor` Meta-Agent & Execution Fleet | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-004-Cowok-Orchestrator-Advisor-And-Execution-Fleet.md` |
| `[@adr:ADR-006]` | Decision Cascade, Pooled CDP & Shared `html-forge` | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-006-Decision-Cascade-Pooled-CDP-and-Shared-Html-Forge.md` |
| `[@adr:ADR-007]` | Split `DE+DR` Plugin Runtime, Tool Jail & Sealed Eval | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-007-Split-DE-DR-Plugin-Runtime-Tool-Jail-and-Sealed-Eval.md` |
| `[@adr:ADR-009]` | Zero-Hardcode AI Harness Spine & Data Storytelling Feedback Loop | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-009-Zero-Hardcode-AI-Harness-Spine-And-Data-Storytelling-Feedback-Loop.md` |
| `[@adr:ADR-010]` | Multi-Model Harness Spine, Hybrid KV-Cache & Anti-Goodhart Dual-Tier Observability | `ACCEPTED` | `_iwish-output/2. Product Planning/ADRs/ADR-010-Multi-Model-Harness-Spine-KV-Cache-and-Observability.md` |

*(Note: `ADR-005` and `ADR-008` numbers do not have standalone files in `_iwish-output/2. Product Planning/ADRs/`; `ADR-008` is referenced inline in `src/App.jsx` for compile-time SuperAdmin stripping.)*

## 2. Technical Decision Records (`TDR-*`)
- `[@adr:TDR-001]` Single-Authority Rust SQLite WAL (evolved `V15..V18 -> V57`) & Native SVG 2D DAG Engine (`Active`).
- `[@adr:TDR-002]` Dual-Ingress Loopback Capability Auth & Vite In-Process Guarded BFF Mount (`Active`).
- `[@adr:TDR-003]` Hybrid Preview Iframe Sandbox Isolation with Opt-In Design CDN (`Active`).
- `[@adr:TDR-004]` SSOT Anti-Split-Brain, Zero RAM-Shell & Live Daemon Execution Governance (`Active`).
- `[@adr:TDR-005]` Hybrid `lol_html` + `html5ever` HTML5 CMS Patcher, CSP-B 2D Charts, Non-Reloading `MessageChannel` Bridge (`Active`).
- `[@adr:TDR-006]` Rust `DecisionCascadeClient`, Pooled 1-Chromium CDP, Shared `lol_html` `html-forge` & Plugin PPTX (`Active`).
- `[@adr:TDR-007]` Split `DE+DR` Plugin Runtime, 7 Built-in DE Tools, Controlled Ephemeral Tool Jail & Sealed Anti-Goodhart Eval Runner (`Active`).
- `[@adr:TDR-008]` Creative Medium JIT Plugin Packs (`optionalPeers`), GenUI Tournament Spectrum & Verified Multi-Tool Export (Figma / 2-Tier Canva / PPTX v3) (`Active`).
