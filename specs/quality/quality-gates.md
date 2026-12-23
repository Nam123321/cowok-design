---
id: "spoke:quality-gates"
title: "Quality Gates, Constitutional Floor & Brownfield Debt Ratchet"
type: "spoke"
hub: "QUALITY_AND_RELEASE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:quality-gates]"
summary: "Mandatory pre-merge and release gates plus documented brownfield baseline debt"
applies_when: "Evaluating story readiness, PR gates, or baseline debt"
tags: ["gates", "debt-ratchet", "ci"]
links_to:
  - "[@hub:QUALITY]"
---
# Quality Gates (`[@spoke:quality-gates]`)

## 1. Active Story & PR Gates
- **0 new static violations** vs `.iwish/state/audit-baseline.json` (`./bin/iwish verify static --changed`).
- **SuperAdmin Zero-Leak:** `node scripts/verify-release-no-superadmin.mjs` passes (`VITE_ENABLE_CLOUD_ADMIN=false`, Cargo `cloud-control-plane` disabled).
- **Schema Parity:** `npx prisma validate` passes when touching `crates/spec-registry/migrations/` or `prisma/schema.prisma`.
- **9-Locale Parity:** All user-facing UI keys synced across `en, es, fr, it, ja, ko, pt, vi, zh`.
- **Dual-Truth SSOT Sync:** `./bin/iwish sync --summary` confirms `active_hubs: 8/8` and zero broken anchors.

## 2. Ratcheted Legacy Brownfield Debt (Untouched in `/bootstrap`)
- **Static Verification Baseline (`.iwish/state/audit-baseline.json`):** `841` pre-existing legacy items (e.g., Rust `unsafe` blocks awaiting `// SAFETY:` comments, `tenant-default` fallback sentinel in `src/features/snapshots/utils/export-bundle.ts:81`, `packages/builtin-skills` tsconfig declarations).
- **CI Workflow Swallow Patterns (`G-STACK-VERIFICATION-READY`):** 5 pre-existing `|| true` lines in `.github/workflows/{e2e,pr-babysitter,sync-design-craft}.yml`. Left untouched during onboarding (`G-NO-WIPE` / no product mutations); fix inside scoped remediation PRs.
