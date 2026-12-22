// @story 16.3
// @implements AC-03, AC-04, AC-05 (Shared Frontend Zod Schemas for Harness Observability, Chat /learn & Sanitized Ticket Preview)
import { z } from "zod";
import { LearnCardCategoryEnum } from "./plugins-learn-cron";

const MAX_OFFICIAL_PLUGIN_LEN = 64;
const MAX_OFFICIAL_PLUGINS = 12;
const MAX_CUSTOM_PRIVATE_COUNT = 32;
const MAX_HANDLER_KIND_LEN = 48;
const MAX_QC_RULE_LEN = 64;
const MAX_MODEL_BUCKET_LEN = 32;
const MAX_PROJECT_ID_LEN = 128;
const MIN_INSIGHT_LEN = 3;
const MAX_INSIGHT_LEN = 4096;
const MAX_SOURCE_EVIDENCE_LEN = 512;
const MAX_TICKET_NOTE_LEN = 4000;

export const DiagnosticStageEnum = z.enum([
  "DISCOVER",
  "FLOW",
  "TOURNAMENT",
  "EDIT_HTML",
  "EXPORT_HTML",
  "QC_AUDIT",
]);

export const DiagnosticDecisionTierEnum = z.enum([
  "LOCAL_FTS5_BM25",
  "GEMINI_DECISION_1",
  "TYPESAFE_JEV",
  "HEURISTIC_FALLBACK",
]);

export const StructuredDiagnosticSignatureSchema = z.object({
  stage: DiagnosticStageEnum,
  officialPlugins: z.array(z.string().max(MAX_OFFICIAL_PLUGIN_LEN)).max(MAX_OFFICIAL_PLUGINS),
  customPrivateCount: z.number().int().min(0).max(MAX_CUSTOM_PRIVATE_COUNT),
  missingHandlerKind: z.string().max(MAX_HANDLER_KIND_LEN).nullable(),
  qcRuleFailed: z.string().max(MAX_QC_RULE_LEN).nullable(),
  decisionTier: DiagnosticDecisionTierEnum,
  modelFamilyBucket: z.string().max(MAX_MODEL_BUCKET_LEN),
});

export const LearnSourceTriggerEnum = z.enum([
  "chat_slash_learn",
  "chat_cta",
  "tournament",
  "qc_fail",
  "canvas_edit",
]);

export const ProposeLearnFromChatRequestSchema = z.object({
  projectId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN),
  insight: z.string().trim().min(MIN_INSIGHT_LEN).max(MAX_INSIGHT_LEN),
  sourceTrigger: LearnSourceTriggerEnum.default("chat_slash_learn"),
  category: LearnCardCategoryEnum.optional(),
  sourceEvidence: z.string().trim().max(MAX_SOURCE_EVIDENCE_LEN).optional(),
});

export const ProposeLearnFromChatResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({
    cardId: z.string(),
    status: z.literal("PROPOSED"),
    deduplicated: z.boolean(),
    reason: z.string().optional(),
  }),
});

export const HarnessMetricsScopeEnum = z.enum(["global", "project"]);
export const HarnessEntityKindEnum = z.enum(["plugin", "skill", "tool", "lesson", "reference"]);
export const HarnessVisibilityBucketEnum = z.enum(["official_catalog", "custom_private"]);

export const HarnessMetricsSummarySchema = z.object({
  totalEvents: z.number(),
  turnCount: z.number().optional(),
  firstTryHitRate: z.number(),
  turnFirstTryHitRate: z.number().optional(),
  reRequestRate: z.number(),
  gropingCount: z.number(),
  primaryGoalDriftRate: z.number(),
  schemaV2DriftRate: z.number().nullable().optional(),
  schemaV2Turns: z.number().optional(),
  cacheHitRatio: z.number(),
  cacheHitMeasured: z.boolean().optional(),
  statelessProbeCount: z.number(),
  tokensIn: z.number(),
  tokensOut: z.number(),
  cachedTokens: z.number(),
  p50LatencyMs: z.number(),
  p95LatencyMs: z.number(),
});

export const HarnessMetricsBreakdownRowSchema = z.object({
  entityKind: HarnessEntityKindEnum,
  entityId: z.string(),
  visibilityBucket: HarnessVisibilityBucketEnum,
  usageCount: z.number(),
  usageSharePct: z.number(),
  firstTryHits: z.number(),
  reRequests: z.number(),
  gropingErrors: z.number(),
  appliedCount: z.number(),
  avgLatencyMs: z.number(),
});

export const ProviderCacheBreakdownRowSchema = z.object({
  providerKind: z.string(),
  telemetrySource: z.string(),
  turns: z.number(),
  measured: z.boolean(),
  cacheHitRatio: z.number().nullable(),
  providerInputTokens: z.number(),
  providerCacheReadTokens: z.number(),
});

export const HarnessMetricsDataSchema = z.object({
  scope: HarnessMetricsScopeEnum,
  projectId: z.string().nullable(),
  summary: HarnessMetricsSummarySchema,
  breakdown: z.array(HarnessMetricsBreakdownRowSchema),
  cacheByProvider: z.array(ProviderCacheBreakdownRowSchema).optional(),
});

export const HarnessMetricsResponseSchema = z.object({
  ok: z.literal(true),
  data: HarnessMetricsDataSchema,
});

export const SanitizedTicketPreviewRequestSchema = z.object({
  projectId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN).optional(),
  stage: DiagnosticStageEnum.optional(),
  note: z.string().max(MAX_TICKET_NOTE_LEN).optional(),
});

export const SanitizedTicketPreviewDataSchema = z.object({
  signature: StructuredDiagnosticSignatureSchema,
  scrubbedNote: z.string(),
  redactionCount: z.number(),
  telemetryOptInEnabled: z.boolean(),
});

export const SanitizedTicketPreviewResponseSchema = z.object({
  ok: z.literal(true),
  data: SanitizedTicketPreviewDataSchema,
});

export const SanitizedTicketSubmitRequestSchema = z.object({
  projectId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN).optional(),
  signature: StructuredDiagnosticSignatureSchema,
  scrubbedNote: z.string().trim().min(1).max(MAX_TICKET_NOTE_LEN),
  confirmed: z.literal(true),
});

export const SanitizedTicketSubmitResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({
    ticketId: z.string(),
    queued: z.boolean(),
    blockedReason: z.string().optional(),
  }),
});

export type DiagnosticStage = z.infer<typeof DiagnosticStageEnum>;
export type DiagnosticDecisionTier = z.infer<typeof DiagnosticDecisionTierEnum>;
export type StructuredDiagnosticSignature = z.infer<typeof StructuredDiagnosticSignatureSchema>;
export type LearnSourceTrigger = z.infer<typeof LearnSourceTriggerEnum>;
export type ProposeLearnFromChatRequest = z.input<typeof ProposeLearnFromChatRequestSchema>;
export type ProposeLearnFromChatResponse = z.infer<typeof ProposeLearnFromChatResponseSchema>;
export type HarnessMetricsScope = z.infer<typeof HarnessMetricsScopeEnum>;
export type HarnessEntityKind = z.infer<typeof HarnessEntityKindEnum>;
export type HarnessVisibilityBucket = z.infer<typeof HarnessVisibilityBucketEnum>;
export type HarnessMetricsSummary = z.infer<typeof HarnessMetricsSummarySchema>;
export type HarnessMetricsBreakdownRow = z.infer<typeof HarnessMetricsBreakdownRowSchema>;
export type ProviderCacheBreakdownRow = z.infer<typeof ProviderCacheBreakdownRowSchema>;
export type HarnessMetricsData = z.infer<typeof HarnessMetricsDataSchema>;
export type HarnessMetricsResponse = z.infer<typeof HarnessMetricsResponseSchema>;
export type SanitizedTicketPreviewRequest = z.input<typeof SanitizedTicketPreviewRequestSchema>;
export type SanitizedTicketPreviewData = z.infer<typeof SanitizedTicketPreviewDataSchema>;
export type SanitizedTicketPreviewResponse = z.infer<typeof SanitizedTicketPreviewResponseSchema>;
export type SanitizedTicketSubmitRequest = z.input<typeof SanitizedTicketSubmitRequestSchema>;
export type SanitizedTicketSubmitResponse = z.infer<typeof SanitizedTicketSubmitResponseSchema>;

// @story 18.4 (Tenant Advanced KV-Cache HUD, Cache-Miss Inspector & Counterfactual USD FinOps)
export const TelemetrySourceEnum = z.enum([
  "provider_actual",
  "unmeasured_cli",
  "estimated",
  "mixed",
]);

export const SessionModelBreakdownRowSchema = z
  .object({
    providerKind: z.string(),
    modelId: z.string(),
    telemetrySource: TelemetrySourceEnum,
    turns: z.number().int().min(0),
    tokensIn: z.number().int().min(0),
    tokensOut: z.number().int().min(0),
    cachedTokens: z.number().int().min(0),
    totalTokens: z.number().int().min(0),
    totalTokensExCache: z.number().int().min(0),
    cacheHitRatio: z.number().min(0).max(1).nullable(),
    avgLatencyMs: z.number().min(0),
  })
  .refine(
    (row) => row.telemetrySource === "provider_actual" || row.cacheHitRatio === null,
    { message: "cacheHitRatio must be null for non-provider-actual rows" }
  );

export const SessionDecisionTierRowSchema = z.object({
  tierUsed: z.string(),
  calls: z.number().int().min(0),
  avgLatencyMs: z.number().min(0),
});

export const SessionDecisionSummarySchema = z.object({
  scope: z.string().optional(),
  totalCalls: z.number().int().min(0),
  exactMatchCount: z.number().int().min(0),
  fallbackCount: z.number().int().min(0),
  breakerTrippedCount: z.number().int().min(0),
  avgLatencyMs: z.number().min(0),
  tiers: z.array(SessionDecisionTierRowSchema),
});

export const SessionMetricsDataSchema = z.object({
  sessionId: z.string(),
  projectId: z.string().nullable(),
  telemetrySchemaVersion: z.number().int(),
  telemetrySource: TelemetrySourceEnum,
  activeBranchEpoch: z.number().int().min(0),
  activeTurns: z.number().int().min(0),
  supersededTurns: z.number().int().min(0),
  cacheHitRatio: z.number().nullable(),
  cachedInputTokens: z.number().int().min(0),
  uncachedInputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0).optional(),
  totalTokensExCache: z.number().int().min(0).optional(),
  estimatedInputTokens: z.number().int().min(0).optional(),
  estimatedOutputTokens: z.number().int().min(0).optional(),
  estimatedCachedTokens: z.number().int().min(0).optional(),
  providerActualTurns: z.number().int().min(0),
  unmeasuredCliTurns: z.number().int().min(0),
  walWriteP95Ms: z.number().min(0),
  retentionCount: z.number().int().min(0),
  retentionLimit: z.number().int().min(0),
  modelBreakdown: z.array(SessionModelBreakdownRowSchema).optional(),
  decisionSummary: SessionDecisionSummarySchema.nullable().optional(),
});

export const SessionMetricsResponseSchema = z.object({
  ok: z.literal(true),
  data: SessionMetricsDataSchema,
  requestId: z.string().optional(),
});

export const CacheMissCauseEnum = z.enum([
  "model_switch_missing_opaque_blocks",
  "zone2_turn_overflow",
  "compaction_boundary",
  "prefix_drift",
  "recall_rewind_epoch",
  "foreign_adapter_interleave",
]);

export const CacheMissSeverityEnum = z.enum(["high", "medium", "low"]);

export const CacheMissEventSchema = z.object({
  id: z.string(),
  turnSeqNo: z.number().int().min(0),
  cause: CacheMissCauseEnum,
  severity: CacheMissSeverityEnum,
  detail: z.string(),
  lostCachedTokens: z.number().int().min(0),
  occurredAtMs: z.number().int().min(0),
});

export const CacheMissInspectorDataSchema = z.object({
  sessionId: z.string(),
  totalMissEvents: z.number().int().min(0),
  events: z.array(CacheMissEventSchema),
});

export const CacheMissInspectorResponseSchema = z.object({
  ok: z.literal(true),
  data: CacheMissInspectorDataSchema,
  requestId: z.string().optional(),
});

export const FinopsCounterfactualDataSchema = z.object({
  sessionId: z.string().nullable(),
  providerActualTurns: z.number().int().min(0),
  unmeasuredCliTurnsExcluded: z.number().int().min(0),
  actualBilledInputUsd: z.number().min(0),
  uncachedBaselineInputUsd: z.number().min(0),
  estimatedSavingsUsd: z.number(),
  costReductionPct: z.number(),
  cachedInputTokens: z.number().int().min(0),
  uncachedInputTokens: z.number().int().min(0),
  sourceNote: z.string(),
});

export const FinopsCounterfactualResponseSchema = z.object({
  ok: z.literal(true),
  data: FinopsCounterfactualDataSchema,
  requestId: z.string().optional(),
});

export type TelemetrySource = z.infer<typeof TelemetrySourceEnum>;
export type SessionModelBreakdownRow = z.infer<typeof SessionModelBreakdownRowSchema>;
export type SessionDecisionTierRow = z.infer<typeof SessionDecisionTierRowSchema>;
export type SessionDecisionSummary = z.infer<typeof SessionDecisionSummarySchema>;
export type SessionMetricsData = z.infer<typeof SessionMetricsDataSchema>;
export type SessionMetricsResponse = z.infer<typeof SessionMetricsResponseSchema>;
export type CacheMissCause = z.infer<typeof CacheMissCauseEnum>;
export type CacheMissSeverity = z.infer<typeof CacheMissSeverityEnum>;
export type CacheMissEvent = z.infer<typeof CacheMissEventSchema>;
export type CacheMissInspectorData = z.infer<typeof CacheMissInspectorDataSchema>;
export type CacheMissInspectorResponse = z.infer<typeof CacheMissInspectorResponseSchema>;
export type FinopsCounterfactualData = z.infer<typeof FinopsCounterfactualDataSchema>;
export type FinopsCounterfactualResponse = z.infer<typeof FinopsCounterfactualResponseSchema>;
