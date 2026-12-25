---
id: EPIC-20
type: epic
title: MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 Apps & Zero-Fail Local Onboarding
value_stream: VS-05
status: completed
task_status: completed
summary: 'Close GAP-01..GAP-06 identified by the 2026 MCP /radar audit: safe cowok-design
  binary resolution, JSON-RPC 2.0 notification silence/202, dynamic workspace resolution,
  dual-stack 2026-07-28 stateless core (server/discover, Mcp-Method/Mcp-Name, Origin
  guard, SEP-2127 Server Card), SEP-1865 MCP Apps (text/html;profile=mcp-app + AppBridge),
  and disk-verified Host Installer UX (Claude Desktop, Windsurf, Copy Snippet, Live
  Verify).'
applies_when: Working on EPIC-20 or child stories STORY-20.1 through STORY-20.2
tags:
- epic
- EPIC-20
- VS-05
- mcp
- mcp-2026
- sep-1865
- sep-2127
- onboarding
readme:
  readme_status: USER_CONFIRMED
  readme_hash: epic20-confirmed-v1
  confirmed_at: '2026-12-25'
  role_summary: Brings cowok-design MCP gateway, CLI installer, and Settings Host
    Installer UI into compliance with MCP 2026-07-28 dual-stack and eliminates silent
    local onboarding failures.
  business_why: Forensic RCA of conversation cbb3cb58 plus the 2026 /radar audit revealed
    bare PATH binary fallback, harness-daemon mis-installation, notification framing
    violations, hardcoded global --workspace pinning, stale 2025-11-25-only protocol
    support, and draft ui:// responses.
  stories_overview:
  - 'STORY-20.1: Zero-Fail Local MCP Installer, Notification Compliance & Dynamic
    Workspace Resolution (GAP-01, GAP-02, GAP-03)'
  - 'STORY-20.2: MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 MCP Apps, Server
    Card & Live Host Management UX (GAP-04, GAP-05, GAP-06)'
provides:
- cowok:mcp-safe-binary-resolver
- cowok:mcp-2026-dual-stack-stateless
- cowok:mcp-sep-1865-apps
- cowok:mcp-sep-2127-server-card
- cowok:mcp-disk-verified-host-health
consumes:
- '[@epic:EPIC-11]'
- '[@epic:EPIC-19]'
owns_anchors: []
mutates_anchors:
- '[@entity:McpToolPolicy]'
- '[@api:epic20-server-card]'
- '[@api:epic20-hosts-verify]'
consumes_anchors:
- '[@epic:EPIC-11]'
- '[@epic:EPIC-19]'
fr_refs:
- FR-29
- FR-30
- FR-55
links_to:
- '[@hub:ROADMAP]'
- '[@hub:PRODUCT]'
- '[@epic:EPIC-11]'
- '[@epic:EPIC-19]'
---
# `[@epic:EPIC-20]`: MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 Apps & Zero-Fail Local Onboarding

## 0. Epic README — Human Alignment & Scope Contract (`readme_status: USER_CONFIRMED`)
- **Vai trò & Trách nhiệm:** Khép kín `GAP-01`..`GAP-06` phát hiện từ RCA hội thoại `cbb3cb58` và vòng `/radar` chuẩn MCP 2026 (`2026-07-28`, `SEP-1865`, `SEP-2127`).
- **Phạm vi (In-Scope):** `STORY-20.1` (`GAP-01..03`) và `STORY-20.2` (`GAP-04..06`).
- **Ngoài phạm vi (Deferred to Release/Cloud — P2):** `GAP-07` (`npm`/`Homebrew`/`server.json`/`.mcpb` v0.4 SHA-256 release alignment) và `GAP-08` (Tasks SEP-2663 & Cloud OAuth 2.1 + CIMD + EMA).

<!-- BEGIN AUTO-UPSERT:EPIC-README-STORIES -->
### Synchronized Story Table (`iwish sync`)
| Story ID | Story Title | What This Story Solves for the Epic & Project | Status | Workbench Deep-Link |
| :--- | :--- | :--- | :--- | :--- |
| `STORY-20.1` | [Zero-Fail Local MCP Installer, Notification Compliance & Dynamic Workspace Resolution](STORY-20.1/story.md) | Ensures local host installs always point to a real executable cowok-design binary, notifications conform to JSON-RPC 2.0, and global MCP configs work across multiple projects. | `completed` | `specs/design/visuals/design-system-and-portals.html#story=STORY-20.1` |
| `STORY-20.2` | [MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 MCP Apps, Server Card & Live Host Management UX](STORY-20.2/story.md) | Upgrades cowok-design MCP server and outbound client to dual-stack 2026-07-28 + 2025-11-25, ships compliant SEP-1865 interactive UI resources, and upgrades Host Installer UX with disk-verified health and live probes. | `completed` | `specs/design/visuals/design-system-and-portals.html#story=STORY-20.2` |
<!-- END AUTO-UPSERT:EPIC-README-STORIES -->
