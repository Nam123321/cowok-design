# AGENTS.md — cowok-design Agent Operating Constitution

This public operating constitution governs AI agents, contributors, and automated harnesses interacting with `cowok-design` and `packages/design-craft/`.

---

## 1. The 5 Constitutional Living Spec SSOT Laws (2-Tier `4 + 5`: `.cowok-design/specs/` & `.cowok-design/deliverables/`)

Every design workspace managed by `cowok-design` maintains a **2-Tier (`4 + 5`) Living Specification** (preserving `01..09_*.md` filenames as backward-compatible aliases for legacy workspaces):

- **Tier 1 — Project Universal DNA & Reference Library (`.cowok-design/specs/` — 4 files):**
  - `.cowok-design/specs/PROJECT_CONTEXT.md` *(legacy alias: `01_PRODUCT_BRIEF.md`)* — Product positioning, general personas, shared Company Facts, and Deliverable Index.
  - `.cowok-design/specs/BRAND_IDENTITY.md` *(legacy alias: `02_BRAND_IDENTITY.md`)* — Brand identity, Light/Dark logos, voice & tone, brand guardrails.
  - `.cowok-design/specs/DESIGN_TOKENS.md` *(legacy alias: `04_DESIGN_TOKENS.md`)* — OKLCH palette, requested `themeModes`, typography, spacing/radius, WCAG AA.
  - `.cowok-design/specs/PATTERN_LIBRARY.md` *(legacy alias: `07_COMPONENT_REGISTRY.md`)* — Split strictly into `Promoted Standards (Mandatory)` (human-promoted with `applies_to`) and `Collected Reference Library (Advisory)` (Auto-Collect only, Zero Auto-Promote).
- **Tier 2 — Per-Deliverable Capsule (`.cowok-design/deliverables/<kind>/<slug>/` — up to 5 files + `artifact.json`):**
  - `BLUEPRINT.md` *(legacy alias: `03_UX_FLOW.md`)* — App IA + Userflow DAG, Website Section Narrative Script, or Deck Storyboard (`SLD-01..N`, audience, goal, `.docx`/PDF/CSV sources).
  - `SURFACE_SPECS.md` *(legacy alias: `05_SCREEN_SPECS.md`)* — Screen, section, or slide specs, `L2.4` media slots, speaker notes.
  - `DATA_CONTRACT.md` *(legacy alias: `06_DATA_CONTRACT.md`)* — Mandatory for `app` (`FE_REQUIRED_VIEWMODEL_AND_ACTIONS_ONLY`); conditional for `deck` (when `ChartSpec`/table datasets exist) & `website` (when pricing/form schemas exist).
  - `CRAFT_AND_INTERACTION.md` *(legacy alias: `08_INTERACTION_STATES.md`)* — Audience-specific creative direction, 2D/WebGL/Three.js motion, micro-interactions, WAAPI transitions.
  - `QA_AND_BINDING.md` *(legacy alias: `09_QA_ACCEPTANCE.md`)* + `artifact.json` — `R34..R36` & `E3` QC receipts, local waivers, and `1:1:1` binding (`BLUEPRINT.md` ↔ `<slug>.html` ↔ SQLite `PresentationDeck` / CAS IDs).

Agents MUST obey these 5 Constitutional Laws:

1. **Law 1 — Single Source of Truth (SSOT Priority Hierarchy):**
   `Confirmed Project Spec SSOT (L3)` > `User Locked Receipt` > `creative-direction (Anti-Template Baseline)`. Never overwrite a `CONFIRMED` brand guideline or locked user decision with generic defaults. Auto-Collect writes strictly `COLLECTED / REFERENCE`; only Human promotion writes `PROMOTED / MANDATORY`.
2. **Law 2 — Provenance Discipline (`Probe-Before-Ask`):**
   Classify every extracted requirement using `ProvenanceStatus::{Confirmed, Inferred, Missing}` via `surface-unknowns`. Never hallucinate missing 1-Way Door product decisions or silently overwrite an active same-kind deliverable on new `.docx`/PDF/CSV arrival; surface explicit clarification cards instead.
3. **Law 3 — Logical URI Navigation (Zero Hardcoded Local Paths):**
   Reference specs, deliverable capsules, lessons, and skills exclusively via portable logical URIs (`cowok://projects/{project}/specs/{specKey}`, `cowok://projects/{project}/deliverables/{kind}/{slug}/{specKey}`, `cowok://design-craft/lessons/{slug}`, `cowok://skills/{slug}`) and workspace-relative `.cowok-design/specs/` + `.cowok-design/deliverables/` paths. Never embed host-specific paths.
4. **Law 4 — Closed-Loop Flow & 6-Class Edge-Case Completeness:**
   Every userflow and screen artifact must close orphan leaf nodes, separate overlays/drawers cleanly, include at least 4 data sub-states (`DEFAULT`, `LOADING`, `EMPTY`, `ERROR`) for `app` deliverables, and guard all 6 UX/Data edge-case classes (`guard-edge-cases`) plus upfront & final user simulation (`simulate-user`).
5. **Law 5 — Deterministic Verification Before Handoff:**
   Validate all visual, contrast, anti-slop, layout overflow, `1:1:1` Blueprint binding, and kind-aware spec-parity checks (`verify-handoff`) before declaring any design or code deliverable complete.

---

## 2. Skill Quarantine Fence (Dev-Time `.agent/skills/*` vs. Runtime `packages/design-craft/skills/*`)

`packages/design-craft/skills/` is the **sole canonical runtime skill catalog** for `cowok-design` and standalone `design-craft` hosts (`skills/<slug>/SKILL.md` flat 1-level layout).

The following **14 dev-time UI/design skills** that may exist inside local developer tool directories (`.agent/skills/*`) are **STRICTLY QUARANTINED** from `cowok-design` product runtime execution, catalog indexing, and `design-craft` packaging:

1. `.agent/skills/3dviz-pro-max`
2. `.agent/skills/archify`
3. `.agent/skills/brandkit`
4. `.agent/skills/design-consultation`
5. `.agent/skills/design-flow`
6. `.agent/skills/design-taste-frontend`
7. `.agent/skills/design-taste-frontend-v1`
8. `.agent/skills/gpt-taste`
9. `.agent/skills/high-end-visual-design`
10. `.agent/skills/impeccable`
11. `.agent/skills/industrial-brutalist-ui`
12. `.agent/skills/minimalist-ui`
13. `.agent/skills/stageshow`
14. `.agent/skills/ui-ux-pro-max`

**Quarantine Rules:**
- Runtime engines (`crates/plugin-host`, `crates/mcp-gateway`, `crates/spec-registry`, `packages/design-craft`) MUST NEVER read, import, mount, or fall back to `.agent/skills/*` or legacy `packages/builtin-skills/design-craft/` paths.
- Dev-time harness directories (`.agent/`, `.agents/`, `.iwish/`, `_iwish-output/`, `.worktrees/`) MUST remain excluded in `.gitignore` and MUST have zero tracked files in public release branches.

---

## 3. Core Engineering Invariants

- **Rust Core & SQLite WAL (`crates/*`):** All DDL migrations live in `crates/spec-registry/migrations/V*__*.sql` with `prisma/schema.prisma` maintained as a read-only mirror (`npx prisma validate`).
- **4-Gate Plugin Governance:** Every skill, plugin, slash command, MCP tool, and external CLI peer is governed by `CapabilityEnforcer` (`NotQuarantined ∩ LicenseTier ∩ WorkspaceRBAC ∩ CapabilityLease`).
- **SuperAdmin Zero-Leak Boundary:** Production builds MUST strip Plane 2 SuperAdmin code (`VITE_ENABLE_CLOUD_ADMIN=false`, Cargo `cloud-control-plane` feature disabled) and pass `node scripts/verify-release-no-superadmin.mjs`.
- **9-Locale Formatting Guardian:** Maintain 100% translation key parity across `src/i18n/locales/{vi,en,zh,ja,ko,fr,es,pt,it}.json` and format numbers/dates via `src/hooks/useFormatter.ts`.
