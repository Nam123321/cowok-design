---
id: "HUB-SECURITY"
type: "core-hub"
status: "ACTIVE"
summary: "4-Gate Plugin RBAC, 14-Skill Quarantine Fence, Dual-Ingress Loopback Auth, FS Jail/OS Sandbox, SuperAdmin Zero-Leak Boundary, Ports & MIT/Apache License Policy"
applies_when: "Touching authentication, authorization, tenant isolation, sandboxing, SSRF/IDPI, PII/telemetry, ports, or 3rd-party licenses"
tags: ["security", "rbac", "quarantine", "sandbox", "ssrf", "ports", "licenses"]
links_to:
  - "[@spoke:access-control-policy]"
  - "[@spoke:privacy-and-audit-trace]"
  - "[@spoke:infra-and-ports]"
  - "[@spoke:dependency-and-license-policy]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# SECURITY_AND_OPS.md — Zero-Trust Security & Infrastructure Hub (`cowok-design`)

> **Index Shard:** `specs/_index/security.yaml` | **Updated:** `2026-12-22` | **Status:** `ACTIVE`

## 1. Defense-in-Depth Security Invariants
1. **4-Gate Plugin Governance (`CapabilityEnforcer`):** `NotQuarantined ∩ LicenseTier ∩ WorkspaceRBAC ∩ CapabilityLease` governs every skill, plugin, slash command, MCP tool, and external CLI peer (`403 CAPABILITY_FORBIDDEN` on deny).
2. **14-Skill Quarantine Fence (`.iwish/references/project-agents-constitution.md §2`):** Runtime crates MUST NEVER read, import, mount, or fall back to these 14 dev-time `.agent/skills/*` directories: `3dviz-pro-max`, `archify`, `brandkit`, `design-consultation`, `design-flow`, `design-taste-frontend`, `design-taste-frontend-v1`, `gpt-taste`, `high-end-visual-design`, `impeccable`, `industrial-brutalist-ui`, `minimalist-ui`, `stageshow`, `ui-ux-pro-max`.
3. **Dual-Ingress Loopback Auth (`daemon_auth.rs`):** Canonical 8-field `HMAC-SHA256 v2` for Vite BFF + SOP-isolated `X-Cowok-Session-Token` (`Host`/`Origin`/`Sec-Fetch-Site: same-origin`) + durable SQLite `V8` replay nonces.
4. **SuperAdmin Zero-Leak Boundary:** Public builds set `VITE_ENABLE_CLOUD_ADMIN=false`, keep Cargo feature `cloud-control-plane` disabled (`default = []`), and pass `node scripts/verify-release-no-superadmin.mjs` (scans 4 route families: `/api/v1/admin/`, `/v1/admin/`, `/api/v1/superadmin/`, gated `/api/v1/distribution-ops/*`).
5. **Process Hygiene & OS Sandbox (`STORY-19.5` — `completed`):** POSIX `PgidProcessSupervisor` (`env_clear`, `0o600` FD staging, `setpgid`/`kill -pgid`) + `HUMAN_ONLY` `tool_jail` + fail-closed `SandboxRuntimeRunner` (macOS Seatbelt `sandbox-exec`, Linux `bwrap`, OCI `--network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges`) for `/rea` Tier `R2`/`R3`.
6. **SSRF, Path Jail & IDPI Guards:** `O_NOFOLLOW` + canonical root FS jail, DNS-pinned `https://` SSRF guard blocking private/loopback/IPv4-mapped IPv6/prohibited ports, license/ToS firewall, and `<untrusted_data nonce>` framing.
7. **MCP 2026 Local & Transport Hardening (`EPIC-20`):** Loopback `Origin` DNS-rebinding guard (`403 ORIGIN_REJECTED`), strict `Mcp-Method`/`Mcp-Name` cross-validation (`-32020 HeaderMismatch`), canonical-first `resolve_cowok_cli_binary()` (rejects `harness-daemon`/bare `PATH`/symlink targets), `O_NOFOLLOW | O_NONBLOCK` regular-file bounded (`1 MiB`) disk health inspection with TOML depth guard (`32`), and SHA-256 CSP hash + peer-validated `AppBridge` on SEP-1865 `ui://` resources.

## 2. Colocated Security & Ops Spokes
- [Access Control Policy (4-Gate & Plane 2 RBAC)](ops/access-control-policy.md) (`[@spoke:access-control-policy]`)
- [Privacy, Zero-PII Telemetry & Audit Trace](ops/privacy-and-audit-trace.md) (`[@spoke:privacy-and-audit-trace]`)
- [Infrastructure & Port Isolation Policy](ops/infra-and-ports.md) (`[@spoke:infra-and-ports]`)
- [Dependency & License Policy](ops/dependency-and-license-policy.md) (`[@spoke:dependency-and-license-policy]`)
