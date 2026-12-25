---
id: "lib:radar-mcp-2026-standards"
kind: "radar_dossier"
title: "MCP 2026-07-28 Protocol, Apps (SEP-1865), Registry & Auth Standards"
status: "ACTIVE"
domain: "D2"
maturity_state: "ASSESS"
tags: ["mcp", "2026", "stateless", "sep-1865", "mcpb", "server-card", "oauth", "cimd"]
applies_when: "Assessing horizon developments in D2."
last_updated: "2026-12-25T02:24:13.904920+00:00"
sources_count: 4
ttl_days: 90
---
# 📡 Horizon Radar Dossier: MCP 2026-07-28 Protocol, Apps (SEP-1865), Registry & Auth Standards (`[@lib:radar-mcp-2026-standards]`)

> **Summary:** Monitors Model Context Protocol 2026 specification updates, stateless core migration, MCP Apps (SEP-1865), Server Cards (SEP-2127), MCPB v0.4, OAuth 2.1/CIMD/EMA, and host onboarding standards.  
> **Domain:** `D2` | **Maturity Ring:** `ASSESS` | **Cadence:** `weekly`

<!-- BEGIN IWISH-SECTION: consensus-adopt -->
## 1. Consensus & Adopt Ring
No signals currently in consensus adopt ring.
<!-- END IWISH-SECTION: consensus-adopt -->

<!-- BEGIN IWISH-SECTION: multi-perspective-matrix -->
## 2. Multi-Perspective Matrix & Contextual Trade-Offs
No orthogonal contextual trade-offs detected.
<!-- END IWISH-SECTION: multi-perspective-matrix -->

<!-- BEGIN IWISH-SECTION: contested-and-deprecated -->
## 3. Contested, Deferred & Deprecated Signals
- **MCP 2026-07-28 Stateless-First Core Specification** (`ASSESS`): MCP 2026-07-28 removes Mcp-Session-Id and mandatory initialize/notifications handshake; requests carry _meta['io.modelcontextprotocol/protocolVersion'] and clientCapabilities; adds required server/discover, HTTP header routing Mcp-Method/Mcp-Name (-32020 HeaderMismatch), subscriptions/listen, MRTR (SEP-2322), Tasks (SEP-2663), and a 6-month release cycle (next: 2027-03-30). (Rationale: Signal ingested cleanly with 2 source(s). Assigned maturity state `ASSESS`.)
- **MCP Apps Extension (SEP-1865) Interactive Sandboxed UI** (`ASSESS`): SEP-1865 standardizes interactive UI resources via ui:// scheme with mandatory MIME text/html;profile=mcp-app, tool metadata _meta.ui.resourceUri, capability io.modelcontextprotocol/ui, sandboxed iframe CSP, and bidirectional AppBridge JSON-RPC over postMessage. (Rationale: Signal ingested cleanly with 2 source(s). Assigned maturity state `ASSESS`.)
- **MCP Server Cards (SEP-2127), MCPB v0.4 & Registry OIDC Auth** (`ASSESS`): Pre-connection discovery via /.well-known/mcp/server-card.json (static metadata, remotes, extensions, no dynamic tools/list); desktop bundles upgraded from .dxt/v0.3 to MCPB v0.4 with user_config (sensitive:true routed to OS Keychain); Official MCP Registry uses /.well-known/mcp-registry-auth and github-oidc. (Rationale: Signal ingested cleanly with 2 source(s). Assigned maturity state `ASSESS`.)
- **MCP Auth 2026: OAuth 2.1, RFC 8707, CIMD, Per-Tool Auth & EMA** (`SIGNAL`): 2026 authorization shifts from DCR (RFC 7591) to Client ID Metadata Documents (CIMD, client_id_metadata_document_supported:true), RFC 8707 resource indicators, per-tool OAuth challenges, and Enterprise-Managed Authorization (EMA) via corporate IdP/SSO. Local-first servers do not require OAuth yet, but cloud-hosted MCP must adopt this baseline. (Rationale: Signal ingested cleanly with 1 source(s). Assigned maturity state `SIGNAL`.)
<!-- END IWISH-SECTION: contested-and-deprecated -->
