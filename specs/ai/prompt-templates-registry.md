---
id: "spoke:prompt-templates-registry"
title: "Prompt Architecture, 2-Breakpoint Compiler & FinOps"
type: "spoke"
hub: "AI_AND_AGENTS.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:prompt-templates-registry]"
summary: "2-Breakpoint static/dynamic prompt compiler, progressive disclosure skill loading, and anti-Goodhart usage accounting"
applies_when: "Editing system prompts, skill frontmatter, or token/telemetry tracking"
tags: ["prompts", "caching", "finops", "telemetry"]
links_to:
  - "[@hub:AI]"
---
# Prompt Templates & FinOps Registry (`[@spoke:prompt-templates-registry]`)

- **Zone 1 (Static Cached Prefix, SHA-256 Invariant):** Core instructions (`packages/design-craft/mcp/instructions.md`), `tools[]` schema, immutable Compaction Epoch Anchor. Volatile `LearnCard` / live token edits evicted from Zone 1 (`EPIC-18` Wave 3).
- **Zone 2 (Dynamic Turn Tail):** JIT Tier-2 `SKILL.md` + Tier-3 `references/*.md` loaded on demand, `75%` compaction threshold, `<= 1,500` target prompt budget for focused operations.
- **Truthful FinOps & Telemetry:** `harness_session_diagnostics` (`telemetry_schema_version = 2`) records explicit `telemetry_source` (`provider_actual | unmeasured_cli | estimated`). Planned `STORY-19.3` wires real `agy` 1.6.1 `result.usage` / `step_update.usage` (`input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`) as `provider_actual`.
- **Canonical Prompt Files:** `packages/design-craft/mcp/prompts/{discover-product-and-taste,audit-and-lock-ux}.md`, `packages/builtin-skills/prompt-templates/`.
