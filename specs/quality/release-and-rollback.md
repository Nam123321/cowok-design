---
id: "spoke:release-and-rollback"
title: "4-Channel Release, Canary Rollout & Rollback Playbook"
type: "spoke"
hub: "QUALITY_AND_RELEASE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:release-and-rollback]"
summary: "Build, signing, canary distribution, and expand-contract rollback procedures across CLI, Desktop, Plugin Pack, and OCI"
applies_when: "Preparing releases, canary rollouts, updater signatures, or rollbacks"
tags: ["release", "rollback", "ed25519", "canary"]
links_to:
  - "[@hub:QUALITY]"
---
# Release & Rollback Playbook (`[@spoke:release-and-rollback]`)

## 1. 4 Distribution Channels
1. **CLI (`cowok-design`):** Single binary + standalone `/api/*` parity (`packaging/npm/`).
2. **Desktop (Tauri v2):** `.dmg` / `.msi` / `.AppImage` (`packaging/tauri/`) with Ed25519-signed auto-updater.
3. **Multi-Harness Plugin Pack:** `scripts/assemble-design-craft-repo.ts` + `node scripts/verify-github-repo-packaging.mjs` (`Cowok.ai`, `Claude Code`, `Codex`, `Antigravity`, `Cursor`).
4. **Docker / OCI:** Container image with pooled 1-Chromium CDP for teams & CI/CD.

## 2. Rollback & Recovery Safeguards
- **SQLite Migrations:** Additive `V*__*.sql` migrations + 12-step FK-preserving rebuilds under `db-migrate.lock` (never destructively drop columns without Expand-Contract window).
- **Canary Rollout & Advisory Quarantine:** Plane 2 `CloudReleaseRollout` + `CloudSkillAdvisory` (`Ed25519` signed) halt bad updates or quarantine compromised skills globally.
- **Project Version Snapshots:** Transactional `VersionSnapshot` revert (`compensate_failed_revert_swap()`).
