---
id: "spoke:entities-and-ddr"
title: "Entities & DDR Ownership Matrix (124 Prisma Mirror Models / V1..V57 SQLite WAL)"
type: "spoke"
hub: "DATA_AND_API.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:entities-and-ddr]"
  - "[@entity:Project]"
  - "[@entity:DeliverableCapsule]"
  - "[@entity:FlowNode]"
  - "[@entity:PresentationDeck]"
  - "[@entity:SkillPlugin]"
  - "[@entity:EffectivePluginState]"
  - "[@entity:SessionTurn]"
  - "[@entity:McpToolPolicy]"
  - "[@entity:HarnessSessionDiagnostic]"
  - "[@entity:CloudSupportTicket]"
summary: "Bounded-domain DDR table covering all 124 models mirrored in prisma/schema.prisma across SQLite WAL V1..V57"
applies_when: "Adding or altering database tables, checking OWNS/MUTATES/READS ownership, or auditing migrations"
tags: ["entities", "ddr", "sqlite-wal", "prisma"]
links_to:
  - "[@hub:DATA]"
---
# Entities & DDR Ownership Matrix (`[@spoke:entities-and-ddr]`)

> **Physical Source of Truth:** `crates/spec-registry/migrations/V1..V57` (57 SQL migrations). Mirror: `prisma/schema.prisma` (124 models, read-only).

| Bounded Domain | Owner Crate | Count | Representative Models |
| :--- | :--- | :---: | :--- |
| **Workspace, Specs & Assets** | `crates/spec-registry` | `20` | `[@entity:Project]`, `ProjectSpec`, `SpecRevision`, `SpecWriteIntent`, `SpecTombstone`, `ProjectBoundary`, `RecoveryCommit`, `ProjectWorkspaceFile`, `SchemaMigration`, `HiddenSpecDocument`, `[@entity:DeliverableCapsule]`, `DeliverableSpecDocument`, `ProjectBrandAsset`, `ProjectPatternEntry`, `BrandProposalSnapshot`, `HeritageDesignPack`, `ProjectCustomMaterial`, `UserGlobalMaterial`, `LocalAccountProfile`, `IdempotencyRecord` |
| **Constraints & QC** | `crates/constraint-engine` | `8` | `ConstraintProfile`, `ConstraintRule`, `GateReport`, `CompiledSpecConstraint`, `DesignExceptionWaiver`, `QcGateRun`, `GateFailureLedger`, `EvalBenchmarkRun` |
| **Flow Graph, Canvas & Proposals** | `crates/flow-graph` | `22` | `FlowGraph`, `FlowDraftDeployment`, `Storyboard`, `[@entity:FlowNode]`, `FlowTransition`, `FlowNodeSubstate`, `ScreenArtifact`, `ScreenArtifactPatch`, `ScreenFixture`, `ElementComment`, `NodeChatSession`, `NodeExecutionJob`, `ExecutionEvent`, `ChangeProposal`, `ProposalTargetNode`, `ProposalGateReceipt`, `ProposalTradeoff`, `VersionSnapshot`, `GithubPullRequest`, `ProjectCanvasTab`, `SessionCanvasTab`, `ProjectUxPattern` |
| **Presentation, Charts & FX** | `crates/presentation-cms` / `html-forge` | `8` | `[@entity:PresentationDeck]`, `DeckSlide`, `WordingSlot`, `DashboardChartDraft`, `SceneChoreographyTimeline`, `PrepLabAsset`, `ExportBundleRun`, `CanvaImportJob` |
| **Plugins, Skills & Auth** | `crates/plugin-host` / `harness-daemon` | `12` | `[@entity:SkillPlugin]`, `[@entity:EffectivePluginState]`, `KnowledgeCard`, `LearnConsumedNonce`, `PluginCronSchedule`, `UserSkillRegistry`, `ComponentPattern`, `AppShellLock`, `DaemonSession`, `DaemonReplayNonce`, `WorkspaceSyncIntent`, `StudioCorrectionSignal` |
| **AI Fleet, Continuity & CAS** | `crates/bot-fleet` / `context-compiler` | `31` | `ChatSession`, `ChatMessage`, `ChatMessageNodeScope`, `ChatArtifactSnapshot`, `SdiIntent`, `SdiClarificationSession`, `ModelTournament`, `TournamentRun`, `TournamentVariant`, `BotJob`, `WorkerFileLease`, `FleetJuryVerdict`, `AgentSetting`, `ByosAccount`, `DecisionEnginePref`, `DecisionAuditLog`, `ModelRegistryProfile`, `ContextAssemblyTelemetry`, `[@entity:SessionTurn]`, `SessionCompactionAnchor`, `GeminiCacheHandle`, `SessionProviderThread`, `ProjectInputChunk`, `OrchestratorWave`, `CreativeMemoryEvent`, `CasBlob`, `CasAttachment`, `TenantCasBlobUsage`, `CasUploadIngress`, `CasCommandIdempotency`, `VaultCommandIdempotency` |
| **MCP Gateway** | `crates/mcp-gateway` | `5` | `McpServer`, `[@entity:McpToolPolicy]`, `McpExternalActivityLog`, `McpHostInstallBackup`, `McpIdempotencyRecord` |
| **Telemetry & Support (Client Edge)** | `crates/harness-daemon` | `6` | `TelemetryOutbox`, `LocalSupportTicket`, `TelemetryPreference`, `HarnessPluginUsageEvent`, `[@entity:HarnessSessionDiagnostic]`, `EvalCanaryExperiment` |
| **Plane 2 Cloud Control Plane** | `harness-daemon` (`cloud-control-plane` feature) | `12` | `[@entity:CloudSupportTicket]`, `CloudTicketReply`, `CloudFeatureCluster`, `CloudTelemetryEvent`, `CloudCrashGroup`, `AdminAuditLog`, `CloudReleaseRollout`, `CloudPluginCatalogEntry`, `CloudAbExperiment`, `CloudSkillAdvisory`, `CloudOfflineLicense`, `CloudActivityRollup` |

*(Count note: Prisma defines 124 concrete `model` blocks across the 9 domains above; `EPIC-19` plans non-breaking additive extensions for `McpToolPolicy`, `HarnessSessionDiagnostic`, `ExternalMcpServerBinding`, `VisualVerifyReceipt`, `SandboxRuntimeProfile`, `ReaExecutionReceipt`, `ReactTraceStep`, and `JitPermissionCard`.)*
