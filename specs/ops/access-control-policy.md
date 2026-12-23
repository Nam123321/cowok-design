---
id: "spoke:access-control-policy"
title: "Access Control Policy (MCP Tiers, 4-Gate Enforcer & Plane 2 RBAC)"
type: "spoke"
hub: "SECURITY_AND_OPS.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:access-control-policy]"
summary: "Permission tiers across local workbench, MCP gateway, and Plane 2 cloud control plane"
applies_when: "Adding routes, MCP tools, plugin capabilities, or admin endpoints"
tags: ["rbac", "pbac", "mcp-tiers", "capability-enforcer"]
links_to:
  - "[@hub:SECURITY]"
---
# Access Control Policy (`[@spoke:access-control-policy]`)

- **MCP 4 Permission Tiers:** `READ_ONLY`, `AGENT_FACING`, `AGENT_PROPOSE_ONLY`, `HUMAN_ONLY` (e.g., `LEARN` promotion, ephemeral `tool_jail`, `EPIC-19` `/rea` Tier `R3`).
- **4-Gate Plugin Governance:** `NotQuarantined ∩ LicenseTier ∩ WorkspaceRBAC ∩ CapabilityLease`.
- **Plane 2 SuperAdmin RBAC:** OIDC SSO + MFA + 4 roles (`SUPER_ADMIN`, `SUPPORT_AGENT`, `SKILL_CURATOR`, `ANALYST_READONLY`) with immutable `AdminAuditLog`.
- **Tenant Isolation:** Explicit `tenant_id` scoping on queries, CAS blobs, FTS5 RAG chunks, and support tickets (`V50`). *(Legacy fallback sentinel `tenant-default` in `src/features/snapshots/utils/export-bundle.ts:81` is logged in `.iwish/state/audit-baseline.json` for targeted remediation.)*
- **Secret Handling:** OS Keychain / `0o600` vault storage; zero secret leakage into chat, logs, or sandboxed processes.
