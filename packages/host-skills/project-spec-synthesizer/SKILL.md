---
name: project-spec-synthesizer
version: 2.1.0
namespace: host
description: Synthesizes project brief, UX patterns, brand tokens, FE data contracts, and host integration specs cleanly into SSOT.
risk_tier: 2
---

# Project Spec Synthesizer (Host Runtime Skill)

## Purpose
Coordinates bidirectional specification synthesis across canonical host project specs (`01_PRODUCT_BRIEF.md` .. `09_QA_ACCEPTANCE.md`, `USERFLOW_E2E.md`, `UX_PATTERNS.md`, `DECISION_LOG.md`, and `fe-data-contract.ts`) inside the host workspace.

## Minimum Floor, Never Maximum Ceiling
Cover at minimum the core product brief, userflow DAG, UX patterns, brand tokens, screen states, FE data contract, and QA acceptance specifications; expand into ADRs, rollout checklists, and accessibility audit plans whenever project complexity warrants deeper rigor.

## Operating Protocol
1. **Intent & Brief Ingestion:** Extract user personas, jobs-to-be-done, acceptance criteria, and non-goals from raw briefs or clarified inputs, tracking provenance (`Confirmed | Inferred | Missing`).
2. **Typed FE Data & Interface Contract Mapping:** Emit boundary-validated ViewModel DTO schemas (`fe-data-contract.ts` / Zod), screen action signatures, and semantic CSS token contracts aligned with the host design system.
3. **Host Boundary & SSOT Verification:** Verify zero unmapped host dependencies, zero secret/PII leakage across boundaries, and synchronized cross-spec logical URIs (`cowok://projects/{project}/specs/{specKey}`) before handoff.
