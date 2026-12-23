---
id: "spoke:domain-ontology"
title: "Domain Ontology & Bounded Contexts"
type: "spoke"
hub: "DATA_AND_API.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:domain-ontology]"
summary: "Canonical bounded contexts linking 2-Tier Living Specs, Flow Graph, Presentation CMS, Plugin Governance, AI Fleet, and Cloud Control Plane"
applies_when: "Designing new entities, schemas, or cross-crate contracts"
tags: ["ontology", "bounded-contexts", "domain"]
links_to:
  - "[@hub:DATA]"
---
# Domain Ontology (`[@spoke:domain-ontology]`)

1. **Workspace & Living Spec Core (`crates/spec-registry`):** `Project`, `ProjectSpec`, `DeliverableCapsule`, `DeliverableSpecDocument`, `SpecRevision`, `SpecTombstone`, `ProjectBrandAsset`, `ProjectPatternEntry`, `ConstraintProfile`.
2. **Flow Graph & Visual Canvas (`crates/flow-graph`, `crates/html-forge`):** `FlowGraph`, `FlowNode`, `FlowTransition`, `FlowNodeSubstate`, `Storyboard`, `ScreenArtifact`, `ElementComment`, `ChangeProposal`, `VersionSnapshot`, `ProjectCanvasTab`, `SessionCanvasTab`.
3. **Presentation & Media Prep (`crates/presentation-cms`, `crates/html-forge`):** `PresentationDeck`, `DeckSlide`, `WordingSlot`, `DashboardChartDraft`, `SceneChoreographyTimeline`, `PrepLabAsset`.
4. **Plugin, Skill & Constraint Governance (`crates/plugin-host`, `crates/constraint-engine`):** `SkillPlugin`, `EffectivePluginState`, `UserSkillRegistry`, `KnowledgeCard`, `PluginCronSchedule`, `CompiledSpecConstraint`, `DesignExceptionWaiver`.
5. **AI Fleet, Continuity & Telemetry (`crates/bot-fleet`, `crates/context-compiler`, `crates/mcp-gateway`):** `ChatSession`, `ChatMessage`, `SessionTurn`, `SessionCompactionAnchor`, `GeminiCacheHandle`, `SessionProviderThread`, `ProjectInputChunk`, `OrchestratorWave`, `ByosAccount`, `DecisionEnginePref`, `McpToolPolicy`, `HarnessSessionDiagnostic`, `WorkerFileLease`, `CasBlob`, `CasAttachment`.
6. **Plane 2 Cloud Control Plane (`#[cfg(feature = "cloud-control-plane")]`):** `CloudSupportTicket`, `CloudFeatureCluster`, `CloudTelemetryEvent`, `CloudCrashGroup`, `CloudReleaseRollout`, `CloudPluginCatalogEntry`, `CloudOfflineLicense`, `AdminAuditLog`, `CloudActivityRollup`.
