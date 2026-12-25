---
id: "lib:radar-digest"
kind: "radar_digest"
title: "Horizon Radar Executive Digest"
status: "ACTIVE"
round_id: "r01"
snapshot_file: "history/2026-12-25_02-24_r01_digest.md"
catalog_file: "history/2026-12-25_02-24_r01_catalog.md"
last_updated: "2026-12-25T02:24:13.733115+00:00"
initialization_mode: "user_confirmed"
applied_watchpacks: ["design-and-frontend-ux", "security-and-supply-chain", "agent-harness-and-sdlc", "ai-models-and-local-slm"]
hubs_fingerprint: "c1e48269ce2da180"
hubs_drifted: false
pending_proposals: 3
watch_horizon_signals: 1
crawled_catalog_items: 0
empty_source_topics: 0
---
# 📡 Horizon Radar Executive Digest (`2026-12-25` · `r01`)

> **Scanned At:** `2026-12-25T02:24:13.733115+00:00` · **Round Snapshot:** [2026-12-25_02-24_r01_digest.md](history/2026-12-25_02-24_r01_digest.md) · **Full Crawled Catalog:** [2026-12-25_02-24_r01_catalog.md](history/2026-12-25_02-24_r01_catalog.md) (`0` items)  
> **Topics Checked:** `1/12` · **Actionable Pending Proposals:** `3` · **Horizon Reference Pulse:** `1` · **Corroborating Merges:** `0` · **Zero-Novelty Topics:** `0` · **Health/Empty Warnings:** `0` · **Watchpacks:** `design-and-frontend-ux, security-and-supply-chain, agent-harness-and-sdlc, ai-models-and-local-slm` · **Hub Drift:** `SYNCED`

---

## 🔥 0. 30-Second Executive Delta (Initial Baseline Snapshot)
- **[NEW `ACT_NOW`]** `prop-b52e5774b95f` — Impact Proposal: MCP Apps Extension (SEP-1865) Interactive Sandboxed UI (`ALIGNED` · next: `build-epic`)
- **[NEW `ACT_NOW`]** `prop-a131c4b77bf1` — Impact Proposal: MCP Server Cards (SEP-2127), MCPB v0.4 & Registry OIDC Auth (`ALIGNED` · next: `build-epic`)
- **[NEW `CHALLENGE_ASSUMPTIONS`]** `prop-ec726b3a5418` — Impact Proposal: MCP 2026-07-28 Stateless-First Core Specification (`CONTRARIAN` · next: `build-epic`)
- **[NEW `WATCH_HORIZON`]** `sig-9fc44364777d` — MCP Auth 2026: OAuth 2.1, RFC 8707, CIMD, Per-Tool Auth & EMA (https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · *Promote if desired:* `iwish radar promote --signal-id sig-9fc44364777d`

---

## 🔴 1. ACT_NOW (Critical CVEs, Breaking Changes & Imminent Compliance)
- **`prop-b52e5774b95f` — Impact Proposal: MCP Apps Extension (SEP-1865) Interactive Sandboxed UI** (`ALIGNED` · `TRACK_2_ARCH_STACK` · `WARNING`)
  - *Summary:* SEP-1865 standardizes interactive UI resources via ui:// scheme with mandatory MIME text/html;profile=mcp-app, tool metadata _meta.ui.resourceUri, capability io.modelcontextprotocol/ui, sandboxed iframe CSP, and bidirectional AppBridge JSON-RPC over postMessage.
  - *Hubs / Anchors:* `specs/ARCHITECTURE.md` | `N/A`
  - *Invalidates Assumption:* `MCP Streamable HTTP relies on stateful Mcp-Session-Id + mandatory initialize handshake`
  - *Cost of Inaction:* Static text/html ui:// responses fail to render interactively inside 2026 MCP Apps hosts (Antigravity, Claude Desktop, VS Code, ChatGPT).
  - *Recommended Next Skill:* `build-epic`
- **`prop-a131c4b77bf1` — Impact Proposal: MCP Server Cards (SEP-2127), MCPB v0.4 & Registry OIDC Auth** (`ALIGNED` · `TRACK_2_ARCH_STACK` · `WARNING`)
  - *Summary:* Pre-connection discovery via /.well-known/mcp/server-card.json (static metadata, remotes, extensions, no dynamic tools/list); desktop bundles upgraded from .dxt/v0.3 to MCPB v0.4 with user_config (sensitive:true routed to OS Keychain); Official MCP Registry uses /.well-known/mcp-registry-auth and github-oidc.
  - *Hubs / Anchors:* `specs/ARCHITECTURE.md` | `N/A`
  - *Invalidates Assumption:* `MCP Streamable HTTP relies on stateful Mcp-Session-Id + mandatory initialize handshake`
  - *Cost of Inaction:* Legacy server.json (2025-10-17) and mcpb v0.3 relying on bare PATH binary break zero-fail website onboarding and registry publishing.
  - *Recommended Next Skill:* `build-epic`

## ⚡ 2. CHALLENGE_ASSUMPTIONS (Anti-Bias, Obsolescence Threats & Contrarian Opportunities)
- **`prop-ec726b3a5418` — Impact Proposal: MCP 2026-07-28 Stateless-First Core Specification** (`CONTRARIAN` · `TRACK_2_ARCH_STACK` · `INFO`)
  - *Summary:* MCP 2026-07-28 removes Mcp-Session-Id and mandatory initialize/notifications handshake; requests carry _meta['io.modelcontextprotocol/protocolVersion'] and clientCapabilities; adds required server/discover, HTTP header routing Mcp-Method/Mcp-Name (-32020 HeaderMismatch), subscriptions/listen, MRTR (SEP-2322), Tasks...
  - *Hubs / Anchors:* `specs/ARCHITECTURE.md` | `N/A`
  - *Invalidates Assumption:* `MCP Streamable HTTP relies on stateful Mcp-Session-Id + mandatory initialize handshake`
  - *Cost of Inaction:* Building stateful Mcp-Session-Id infrastructure conflicts with the 2026 stateless core and breaks horizontal scaling/load-balancers and modern 2026 clients.
  - *Recommended Next Skill:* `build-epic`

## 🟡 3. TRIAL_OR_EVALUATE (Competitor Features, Trending Repos & Spikes Worth Testing)
_Không có mục cần chạy thử nghiệm nhỏ._

## 🔵 4. WATCH_HORIZON (Reference Pulse — Optional User Promotion)
- **`sig-9fc44364777d` — MCP Auth 2026: OAuth 2.1, RFC 8707, CIMD, Per-Tool Auth & EMA** (`mcp-2026-standards` · `ALIGNED` · `SIGNAL` · `1` publisher(s)) · [source](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
  - *Description:* 2026 authorization shifts from DCR (RFC 7591) to Client ID Metadata Documents (CIMD, client_id_metadata_document_supported:true), RFC 8707 resource indicators, per-tool OAuth challenges, and Enterprise-Managed Authorization (EMA) via corporate IdP/SSO. Local-first servers do not 
  - *Why Not Actioned:* Deferred until hosted Cloud MCP endpoint is launched; local-first stdio + loopback Origin validation covers current desktop scope.
  - *Optional Promotion:* `iwish radar promote --signal-id sig-9fc44364777d --strategic-stance TRIAL_OR_EVALUATE`

### 🗂️ 4B. Crawled Horizon Catalog (Non-Actioned Repos, Models, Papers & Feeds)
_Chưa có mục cào tự động bổ sung ngoài các tín hiệu trên (Full catalog: [LAST_SCAN_CATALOG.md](LAST_SCAN_CATALOG.md))._

### 🔄 4C. Upstream Watchlock & Dual-Track Sync Updates
_Tất cả upstream watchlocks đang đồng bộ với bản đã ghim (0 bản mới cần rà soát)._

## ⚪ 5. NOISE_FILTERED (Audit Trail of Filtered Low-Signal Noise)
_Không có mục nhiễu được lọc._

---

## 🧭 6. Zero-Novelty & Scan Honesty Ledger
_Đợt quét ngày 2026-12-25: chưa có topic nào ghi nhận NO_NEW_SIGNALS_DETECTED._

## ⚠️ 7. Source Health, Empty-Source Guard & Scan Failure Warnings
_Tất cả nguồn theo dõi đều hoạt động bình thường (0 cảnh báo)._

---

## 🕰️ 8. Chronological Scan History (`specs/library/radar/history/`)
| Scanned At | Round | Summary | Digest Snapshot | Full Crawled Catalog |
| :--- | :---: | :--- | :--- | :--- |
| `2026-12-25 02:24 UTC` | `r01` | `3` actionable / `1` horizon | [2026-12-25_02-24_r01_digest.md](history/2026-12-25_02-24_r01_digest.md) | [2026-12-25_02-24_r01_catalog.md](history/2026-12-25_02-24_r01_catalog.md) |
