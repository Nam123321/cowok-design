---
id: "HUB-AI"
type: "core-hub"
status: "ACTIVE"
summary: "cowok & advisor Orchestration, 5-Stage DecisionCascadeClient, Multi-Model Harness Spine (ADR-009/010), Hybrid KV-Cache, Tenant FTS5 RAG & Epic-19 Runtime Evolution"
applies_when: "Touching product AI features, model routing, BYOS/BYOK gateways, RAG pipelines, agent tools, or telemetry"
tags: ["ai", "llm", "rag", "agents", "kv-cache", "decision-cascade", "finops"]
links_to:
  - "[@spoke:model-routing-policy]"
  - "[@spoke:rag-and-graph-topology]"
  - "[@spoke:prompt-templates-registry]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# AI_AND_AGENTS.md — Product AI, RAG & Agent Runtime Hub (`cowok-design`)

> **Index Shard:** `specs/_index/ai.yaml` | **Updated:** `2026-12-22` | **Status:** `ACTIVE`

## 1. Orchestration & Autonomous Fleet Spine
- **`cowok` Master Orchestrator + `advisor` Meta-Agent (`ADR-004`):** Single human entrypoint delegating sub-agents over disjoint `worker_file_leases`, `Builder != Scorer` QC (`E1..E4`), and 6-step self-evolution hardening loop (`Fail -> Root Cause -> Patch SKILL.md -> Patch Gate -> Regression -> Close`).
- **5-Stage `DecisionCascadeClient` (`ADR-006`, `crates/bot-fleet`):** `TypeSafe JEV` (default) | `Google gemini-decision-1` (`GEMINI_API_KEY`, `https://generativelanguage.googleapis.com/v1beta/decisions`) | `Local-Only Offline` (`Local FTS5 BM25 -> Deterministic MCDA`, zero outbound).
- **3-Bucket Skill Separation (`ADR-009`):** `packages/design-craft/` (**24** runtime skills, **24** lessons — sole canonical runtime catalog) ∥ `packages/host-skills/` (`3` host-only spines) ∥ `packages/builtin-skills/upstream-skills/` (verbatim MIT pins + SQLite `ACTIVE`/`LEARN` cards). The 14 dev-time `.agent/skills/*` remain **strictly quarantined**.

## 2. Multi-Model Continuity & Hybrid KV-Cache (`ADR-010` — `EPIC-18` Baseline)
- **Causal Turn Ledger (`V55 session_turns`):** Cancel + Rewind (`active_branch_epoch`) kills `-PGID` CLI trees before releasing `_adapter_permit` and unconditionally resets external BYOS threads.
- **Cross-Model Switch Adapter (`V56`):** Invariant `tools[]` prefix, epoch-batched image dehydration (zero base64 in SQLite), and lossless `A -> B -> C -> A` switching.
- **Truthful Telemetry (`telemetry_schema_version = 2`):** Separates `provider_actual`, `unmeasured_cli`, and `estimated` — never mixes `0` from unmeasured CLIs into cache hit ratios.

## 3. Delivered `EPIC-19` Runtime Evolution (`status: completed`)
- **`STORY-19.1`:** `cowok_web_research` SSRF-safe & IDPI-framed external research tool across all providers.
- **`STORY-19.2`:** Parallel read-only tool fan-out (`<= 4` calls/round), serialized writes, dynamic round budget + stall breaker, inline `cowok_ask_user` permission/clarification cards.
- **`STORY-19.3`:** Project-jailed `cowok_workspace_files` (`list | read | grep`) + real `agy` 1.6.1 `stream-json` `usage` extraction into `provider_actual`.
- **`STORY-19.4`:** Outbound external MCP client (`stdio` + SSRF-safe `https://`) + headless `cowok_visual_verify` screenshot self-critique loop.
- **`STORY-19.5`:** Fail-closed OS/Container sandbox runner for untrusted execution & `/rea` Tier `R2`/`R3`.

## 4. Active `EPIC-20` MCP 2026 Dual-Stack & Onboarding (`status: in_progress`)
- **`STORY-20.1`:** Safe `cowok-design` binary resolver, JSON-RPC 2.0 notification silence/`202 Accepted`, and dynamic workspace resolution (`roots/list` + `_meta`).
- **`STORY-20.2`:** Dual-stack `2026-07-28` stateless core (`server/discover`, `Mcp-Method`/`Mcp-Name`, outbound probe fallback), SEP-1865 `ui://` (`text/html;profile=mcp-app` + `AppBridge`), SEP-2127 Server Card, and disk-verified host health UI.

## 5. Colocated AI Spokes
- [Model Routing & BYOS/BYOK Policy](ai/model-routing-policy.md) (`[@spoke:model-routing-policy]`)
- [RAG, FTS5 & Context Graph Topology](ai/rag-and-graph-topology.md) (`[@spoke:rag-and-graph-topology]`)
- [Prompt Templates, Caching & FinOps Registry](ai/prompt-templates-registry.md) (`[@spoke:prompt-templates-registry]`)
