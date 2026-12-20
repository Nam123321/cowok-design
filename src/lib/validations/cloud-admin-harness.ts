// @story 16.3
// @implements AC-05 (Strict Zod Contracts for SuperAdmin Harness Diagnostics & Canary A/B Auto-Rollback)
import { z } from "zod";

const MAX_VERSION_LEN = 64;
const MAX_TENANT_ID_LEN = 96;
const MAX_REASON_LEN = 320;
const MIN_REGRESSION_THRESHOLD = 0.001;
const DEFAULT_REGRESSION_THRESHOLD = 0.05;
const MAX_PCT = 100;

export const CanaryExperimentKeyRegex = /^[a-zA-Z0-9._-]{3,64}$/;
export const EvalCanaryStatusSchema = z.enum(["active", "paused", "promoted", "rolled_back"]);
export type EvalCanaryStatus = z.infer<typeof EvalCanaryStatusSchema>;

export const SuperadminHarnessSummarySchema = z.object({
  totalQualifiedCohorts: z.number().int().min(0),
  suppressedBelowKCount: z.number().int().min(0),
  weightedFirstTryHitRate: z.number().min(0).max(1),
  weightedGropingRate: z.number().min(0).max(1),
  avgLatencyMs: z.number().min(0),
  officialSharePct: z.number().min(0).max(MAX_PCT),
  customPrivateSharePct: z.number().min(0).max(MAX_PCT),
  activeCanaryCount: z.number().int().min(0),
  rolledBackCanaryCount: z.number().int().min(0),
});
export type SuperadminHarnessSummary = z.infer<typeof SuperadminHarnessSummarySchema>;

export const SuperadminHarnessCohortSchema = z.object({
  stage: z.string().min(1),
  entityKind: z.string().min(1),
  entityBucket: z.string().min(1),
  visibilityBucket: z.enum(["official_catalog", "custom_private"]),
  sampleCount: z.number().int().min(0),
  firstTryHitRate: z.number().min(0).max(1),
  gropingRate: z.number().min(0).max(1),
  avgLatencyMs: z.number().min(0),
});
export type SuperadminHarnessCohort = z.infer<typeof SuperadminHarnessCohortSchema>;

export const SuperadminSessionSignatureSchema = z.object({
  adapterKind: z.string().min(1),
  modelFamily: z.string().min(1),
  decisionTierUsed: z.string().min(1),
  sessionCount: z.number().int().min(0),
  avgDriftRate: z.number().min(0).max(1),
  avgGropingPerSession: z.number().min(0),
  avgCorrectionRate: z.number().min(0).max(1),
  avgCacheHitRatio: z.number().min(0).max(1),
  statelessProbeSessions: z.number().int().min(0),
});
export type SuperadminSessionSignature = z.infer<typeof SuperadminSessionSignatureSchema>;

export const EvalCanaryExperimentSchema = z.object({
  experimentKey: z.string().min(1),
  treatmentVersion: z.string().min(1),
  controlVersion: z.string().min(1),
  canaryPercent: z.number().int().min(0).max(MAX_PCT),
  cohortSampleCount: z.number().int().min(0),
  status: EvalCanaryStatusSchema,
  rollbackReason: z.string().nullable().optional(),
  updatedAt: z.number().int(),
});
export type EvalCanaryExperiment = z.infer<typeof EvalCanaryExperimentSchema>;

export const SuperadminAiOpsWiringChecksSchema = z.object({
  craftRecipesIndexed: z.boolean(),
  referenceArchetypesHealthy: z.boolean(),
  deToolBridgeReady: z.boolean(),
  botFleetTelemetryWired: z.boolean(),
});
export type SuperadminAiOpsWiringChecks = z.infer<typeof SuperadminAiOpsWiringChecksSchema>;

export const SuperadminAiOpsHealthSchema = z.object({
  botFleetEvents: z.number().int().min(0),
  deRuntimeEvents: z.number().int().min(0),
  fleetSwarmEvents: z.number().int().min(0),
  jitUnusedRate: z.number().min(0).max(1),
  gropingErrorCount: z.number().int().min(0),
  avgPromptTokensIn: z.number().min(0),
  contextAssembliesTotal: z.number().int().min(0),
  avgContextAssemblyTokens: z.number().min(0),
  decisionAuditTotal: z.number().int().min(0),
  qcGateRunsTotal: z.number().int().min(0),
  evalBenchmarkRunsTotal: z.number().int().min(0),
  openCrashGroupsCount: z.number().int().min(0),
  droppedTelemetryEvents: z.number().int().min(0),
  wiringChecks: SuperadminAiOpsWiringChecksSchema,
});
export type SuperadminAiOpsHealth = z.infer<typeof SuperadminAiOpsHealthSchema>;

export const SuperadminHarnessDiagnosticsDataSchema = z.object({
  kAnonymityMin: z.number().int().min(1),
  suppressedBelowKCount: z.number().int().min(0),
  summary: SuperadminHarnessSummarySchema,
  cohorts: z.array(SuperadminHarnessCohortSchema),
  sessionSignatures: z.array(SuperadminSessionSignatureSchema),
  canaryExperiments: z.array(EvalCanaryExperimentSchema),
  aiOpsHealth: SuperadminAiOpsHealthSchema.optional(),
});
export type SuperadminHarnessDiagnosticsData = z.infer<typeof SuperadminHarnessDiagnosticsDataSchema>;

export const SuperadminHarnessDiagnosticsResponseSchema = z.object({
  ok: z.literal(true),
  data: SuperadminHarnessDiagnosticsDataSchema,
  requestId: z.string().min(1),
});
export type SuperadminHarnessDiagnosticsResponse = z.infer<typeof SuperadminHarnessDiagnosticsResponseSchema>;

export const UpsertEvalCanaryRequestSchema = z.object({
  experimentKey: z.string().regex(CanaryExperimentKeyRegex),
  tenantId: z.string().trim().min(1).max(MAX_TENANT_ID_LEN).optional(),
  treatmentVersion: z.string().trim().min(1).max(MAX_VERSION_LEN),
  controlVersion: z.string().trim().min(1).max(MAX_VERSION_LEN),
  canaryPercent: z.number().int().min(0).max(MAX_PCT),
  cohortSampleCount: z.number().int().min(0),
  status: EvalCanaryStatusSchema.optional().default("active"),
});
export type UpsertEvalCanaryRequest = z.input<typeof UpsertEvalCanaryRequestSchema>;

export const EvaluateEvalCanaryRequestSchema = z.object({
  experimentKey: z.string().regex(CanaryExperimentKeyRegex),
  action: z.enum(["evaluate", "rollback", "promote"]).optional().default("evaluate"),
  treatmentDriftRate: z.number().min(0).max(1).optional(),
  controlDriftRate: z.number().min(0).max(1).optional().default(0),
  regressionThreshold: z.number().min(MIN_REGRESSION_THRESHOLD).max(1).optional().default(DEFAULT_REGRESSION_THRESHOLD),
  treatmentCacheHitRatio: z.number().min(0).max(1).optional(),
  controlCacheHitRatio: z.number().min(0).max(1).optional(),
  treatmentQcRetryRate: z.number().min(0).max(1).optional(),
  controlQcRetryRate: z.number().min(0).max(1).optional(),
  qcRetryRegressionThreshold: z.number().min(MIN_REGRESSION_THRESHOLD).max(1).optional(),
  reason: z.string().trim().max(MAX_REASON_LEN).optional(),
});
export type EvaluateEvalCanaryRequest = z.input<typeof EvaluateEvalCanaryRequestSchema>;

export const EvalCanaryActionResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({
    experiment: EvalCanaryExperimentSchema,
    outcomeStatus: z.string().optional(),
  }),
  requestId: z.string().min(1),
});
export type EvalCanaryActionResponse = z.infer<typeof EvalCanaryActionResponseSchema>;
