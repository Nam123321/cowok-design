---
id: "spoke:feature-hierarchy-dag"
title: "Multi-Portal Value Stream & Feature Hierarchy DAG"
type: "spoke"
hub: "PRODUCT.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:feature-hierarchy-dag]"
summary: "Maps all 7 Value Streams (VS-01..VS-07) and 19 Epics across app and superadmin portals"
applies_when: "Navigating feature ownership, portal boundaries, or Value Stream scopes"
tags: ["value-streams", "feature-hierarchy", "portals", "dag"]
links_to:
  - "[@hub:PRODUCT]"
  - "[@hub:ROADMAP]"
---
# Feature Hierarchy DAG (`[@spoke:feature-hierarchy-dag]`)

| Value Stream | Name | Portal(s) | Epics | Delivery State |
| :--- | :--- | :---: | :--- | :--- |
| **`VS-01`** | Rust Core Harness, 9-Spec Registry & Project Constraint Engine | `app` | `EPIC-01`, `EPIC-02`, `EPIC-03` | Completed Baseline |
| **`VS-02`** | Flow-First Executable Design Workbench & SDI Engine | `app` | `EPIC-04`, `EPIC-05` | Completed Baseline |
| **`VS-03`** | HTML-Native 16:9 Presentation & Dual-Pane CMS Studio | `app` | `EPIC-06`, `EPIC-07` | Completed Baseline |
| **`VS-04`** | `agentskills.io` Plugin Ecosystem, Design-Only REA Forge & Decision Cascade | `app` | `EPIC-08`, `EPIC-09`, `EPIC-15`, `EPIC-16`, `EPIC-17` | Completed Baseline |
| **`VS-05`** | `cowok` & `advisor` OPC Execution Fleet, Universal MCP & Runtime Sandbox | `app` | `EPIC-10`, `EPIC-11`, `EPIC-12`, `EPIC-18`, **`EPIC-19`** | Baseline + **Active Next (`EPIC-19`)** |
| **`VS-06`** | Release Certification & Anti-Goodhart Evaluation | `app` | `EPIC-13` | Completed Baseline |
| **`VS-07`** | Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal | `superadmin` (+ `app` client edge) | `EPIC-14` | Completed Baseline |

```mermaid
flowchart LR
  VS01["VS-01: Rust Core & Spec Registry (E01-E03)"] --> VS02["VS-02: Flow-First Workbench (E04-E05)"]
  VS01 --> VS03["VS-03: 16:9 Presentation CMS (E06-E07)"]
  VS02 --> VS04["VS-04: Plugins, REA & JEV (E08-E09, E15-E17)"]
  VS03 --> VS05["VS-05: OPC Fleet, MCP & Sandbox (E10-E12, E18, E19*)"]
  VS04 --> VS05
  VS05 --> VS06["VS-06: Sealed Eval & Cert (E13)"]
  VS05 --> VS07["VS-07: Cloud Control Plane (E14)"]
```
