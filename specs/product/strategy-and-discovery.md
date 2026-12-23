---
id: "spoke:strategy-and-discovery"
title: "Product Strategy, 7 Pillars, Solution Packs GP-1..GP-6 & Anti-Goals"
type: "spoke"
hub: "PRODUCT.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:strategy-and-discovery]"
summary: "Strategic positioning, 6 packaged solution bundles (GP-1..GP-6), M1..M5 rubric milestones, and explicit product anti-goals"
applies_when: "Evaluating product scope, prioritization, anti-goals, or Epic-19 strategic fit"
tags: ["strategy", "positioning", "solution-packs", "anti-goals"]
links_to:
  - "[@hub:PRODUCT]"
  - "[@hub:ROADMAP]"
---
# Strategy & Discovery (`[@spoke:strategy-and-discovery]`)

## 1. Strategic Thesis
`cowok-design` unifies product design execution, `16:9` presentation storytelling, and autonomous AI agent orchestration inside a single deterministic Rust + React 19 Harness OS. Instead of fragile prompt-to-code outputs, every project carries a **2-Tier (`4 + 5`) Living Spec** backed by SQLite WAL and deterministic QC gates.

## 2. Six Packaged Solution Bundles (`GP-1..GP-6`) & `M1..M5` Milestones
| Bundle | Focus | Primary Milestone Target (`M1..M5`) |
| :--- | :--- | :--- |
| **`GP-1`** | Sketch-to-Polish Cognitive Progression (`sketch-paper` -> Brand Color `<16ms` + Steering Chips) | `M2`: 0 split-brain defects, `<16ms` swap |
| **`GP-2`** | Split `DE+DR` + 5-Stage Decision Cascade (`FTS5 -> System-1 -> MCDA`) | `M3/M4`: Precision/Recall `>= 95%`, 0% float leak |
| **`GP-3`** | Hidden Dual-Use SSOT & `AppShell` Lock (KV-cache Prefix Compiler + Component Registry) | `M2`: `>= +25%` first-pass `lib-audit` lift |
| **`GP-4`** | Design Tournament `CMP-07` & `Blind Wipe` (4 Orthogonal Axes, AST distance `<= 0.78`, Borrow) | `M4/M5`: `0` `STALE_MAPPING` on borrow |
| **`GP-5`** | Pooled 1-Chromium CDP & Split Export (`Share & Present` vs `Developer Handoff`) | `M4/M5`: `0` offline 404s, selectable vector PDF |
| **`GP-6`** | Sealed Anti-Goodhart Benchmark & 25-Case E2E Gate (`tests/eval/sealed/`, `UC-01..UC-25`) | `M1..M5`: `>= 22/25` Pass, 0 Blocked, 0 Gap |

## 3. Explicit Anti-Goals (ERRC Eliminate / Reduce)
- **No OAuth Token Extraction or ToS Bypass:** Never extract cookies, web sessions, or spoof credentials for CLI/API providers (`ADR-010`, `ManualOnly` account policy).
- **No Blind Host Execution:** Never permit agents to run `--dangerously-skip-permissions` or execute untrusted code / dynamic `/rea` Tier `R2`/`R3` without kernel/container isolation (`EPIC-19`).
- **No Dev-Time Skill Contamination:** Never expose the 14 quarantined `.agent/skills/*` skills to `cowok-design` runtime engines or public release bundles.
- **No Public Plane 2 SuperAdmin Leakage:** Never bundle `/admin` UI or `cloud-control-plane` Rust routes into public client releases.
- **No Tailwind Lock-In in Host Workbench:** Host Workbench and flagship preset strictly use Pure Vanilla CSS Custom Properties (`src/styles/tokens.css`).
- **No Fabricated Telemetry or Fake Offline Binaries:** Never mix `unmeasured_cli` (`0`) into `provider_actual` cache-hit ratios or emit fake binary `.fig`/`.canva` files.

## 4. Historical Source References
- `_iwish-output/1. Idea Discovery/1.1. idea-discovery.md` (read-only archive)
- `_iwish-output/1. Idea Discovery/1.2. idea-bank.md` (read-only archive)
- `_iwish-output/1. Idea Discovery/1.3. idea-challenge.md` (read-only archive)
- `_iwish-output/2. Product Planning/2.1. product-brief-or-prd.md` (read-only archive)
