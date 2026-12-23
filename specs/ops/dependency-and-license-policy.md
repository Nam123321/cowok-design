---
id: "spoke:dependency-and-license-policy"
title: "Dependency, Upstream Pinning & License Firewall Policy"
type: "spoke"
hub: "SECURITY_AND_OPS.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:dependency-and-license-policy]"
summary: "MIT OR Apache-2.0 workspace license, SHA-pinned MIT upstream repos, and 3-tier external tool governance"
applies_when: "Adding crates, npm packages, upstream skills, or REA sources"
tags: ["licenses", "supply-chain", "upstream-pinning"]
links_to:
  - "[@hub:SECURITY]"
---
# Dependency & License Policy (`[@spoke:dependency-and-license-policy]`)

- **Project License:** `MIT OR Apache-2.0` (`Cargo.toml`).
- **Copyleft Scan Baseline:** `0` copyleft license signals detected in `.iwish/state/project-scan-census.json`.
- **SHA-Pinned Upstream MIT Skills:** Upstream MIT repositories (e.g., `juandinella/microinteractions.dev`, `dashboard-design`, `awesome-design-md`, `stringers`) are pinned by lowercase 40-char Git SHA (`^[0-9a-f]{40}$`) and separated under `packages/builtin-skills/upstream-skills/`.
- **3-Tier External Tool Governance (`FR-46`):** `CORE_FORGE_ABSORBED` | `EXTERNAL_CLI_PEER` (`hyperframes` — never forked) | `OPT_IN_SPECIALIST` (`sceneview-web` — only when user holds `.glb`/`.3mf`/AR files).
- **REA License/ToS Firewall:** `rea_bridge::evaluate_license_and_tos` blocks prohibited sources and strips secrets/backend logic (`Design-Only` boundary).
