---
id: "spoke:model-routing-policy"
title: "Model Routing, BYOS/BYOK Gateways & KV-Cache Policy"
type: "spoke"
hub: "AI_AND_AGENTS.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:model-routing-policy]"
summary: "Provider-native KV-cache policy, BYOS ManualOnly rule, and Decision Engine cascade tiers"
applies_when: "Configuring LLM providers, BYOS CLI adapters, or caching headers"
tags: ["models", "byos", "byok", "kv-cache", "routing"]
links_to:
  - "[@hub:AI]"
---
# Model Routing Policy (`[@spoke:model-routing-policy]`)

## 1. Provider-Specific KV-Cache Strategy (`ADR-010`)
| Provider | Strategy | Invariance Rule |
| :--- | :--- | :--- |
| **Anthropic** | `ttl: "1h"` on BP1–BP3 (`tools`, Zone 1, Compaction Anchor); `ttl: "5m"` on rolling BP4 | Zero mid-chat `role: "system"` mutation |
| **Gemini** | Implicit Multi-Turn Caching (`contents[]`) default; explicit `cachedContents` only `>= 32K` tok keyed by `zone1_prefix_sha256` (`gemini_cache_handles`) | Per-key 404 invalidation |
| **OpenAI / Compatible** | Append-only `messages[]` + session-scoped `prompt_cache_key` (`prompt_cache_retention: "24h"`) | DeepSeek implicit prefix cache |
| **BYOS CLIs (`agy`, `claude`, `codex`)** | Auth plane (`profile_key` + `flock`) separated from Transcript plane (`session_id + thread_epoch`) | Linear-Ancestor Gate (`head_turn_id == active_parent_turn_id`) |

## 2. Account & Compliance Invariants
- **`AccountSwitchPolicy::ManualOnly`:** Strictly forbids silent auto-switch or credential rotation across accounts of the same provider.
- **Zero OAuth Token Extraction:** Uses documented CLI/API paths only; `legacy gemini` CLI adapter removed.
- **Non-Vision Attachments:** `local_only`/airgapped fails closed with warning; online mode permits opt-in 1-shot fast-tier captioning cached onto `cas_media_ref`.
