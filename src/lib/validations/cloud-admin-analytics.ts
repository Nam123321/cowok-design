// @story 16.5
// @implements AC-01, AC-02, AC-04 (Strict Zod Contracts for Activity Heartbeat & SuperAdmin Executive Analytics)
import { z } from "zod";

const MAX_PERCENT = 100;
const MAX_INSTALL_ID_LEN = 96;
const MIN_INSTALL_ID_LEN = 8;
const MAX_COUNT = 10_000;
const MAX_DURATION_MS = 86_400_000;
const MAX_SESSIONS = 1_000;
const MAX_LATENCY_MS = 600_000;
const MAX_VERSION_LEN = 32;
const MAX_HOST_LEN = 48;
const K_ANON_FLOOR = 5;

export const ExecutiveWindowSchema = z.enum(["24h", "7d", "30d", "90d"]);
export type ExecutiveWindow = z.infer<typeof ExecutiveWindowSchema>;

export const AuthStateSchema = z.enum(["anonymous", "byos_connected", "licensed"]);
export type AuthState = z.infer<typeof AuthStateSchema>;

export const PlanTierSchema = z.enum(["free", "pro", "team", "enterprise"]);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export const TransactionTypeSchema = z.enum([
  "chat_turn",
  "ui_generate",
  "patch_edit",
  "tournament",
  "export_artifact",
  "mcp_call",
]);
export type TransactionType = z.infer<typeof TransactionTypeSchema>;

export const ActivityHeartbeatRequestSchema = z.object({
  installId: z.string().min(MIN_INSTALL_ID_LEN).max(MAX_INSTALL_ID_LEN),
  authState: AuthStateSchema,
  planTier: PlanTierSchema,
  transactionType: TransactionTypeSchema,
  transactionsCount: z.number().int().min(0).max(MAX_COUNT),
  turnsCount: z.number().int().min(0).max(MAX_COUNT),
  activeDurationMs: z.number().int().min(0).max(MAX_DURATION_MS),
  sessionsCount: z.number().int().min(0).max(MAX_SESSIONS),
  errorCount: z.number().int().min(0).max(MAX_COUNT),
  p95LatencyMs: z.number().int().min(0).max(MAX_LATENCY_MS),
  appVersion: z.string().min(1).max(MAX_VERSION_LEN),
  hostClient: z.string().min(1).max(MAX_HOST_LEN),
  occurredAtMs: z.number().int().positive().optional(),
});
export type ActivityHeartbeatRequest = z.infer<typeof ActivityHeartbeatRequestSchema>;

export const ActivityHeartbeatAckSchema = z.object({
  accepted: z.boolean(),
  reason: z.string().optional(),
  droppedReason: z.string().optional(),
});
export type ActivityHeartbeatAck = z.infer<typeof ActivityHeartbeatAckSchema>;

export const ActivityHeartbeatAckResponseSchema = z.object({
  ok: z.literal(true),
  data: ActivityHeartbeatAckSchema,
  requestId: z.string().min(1),
});
export type ActivityHeartbeatAckResponse = z.infer<typeof ActivityHeartbeatAckResponseSchema>;

export const TtftHistogramBucketSchema = z.object({
  leMs: z.number().int().nonnegative(),
  label: z.string(),
  count: z.number().int().nonnegative(),
});
export type TtftHistogramBucket = z.infer<typeof TtftHistogramBucketSchema>;

export const TtftPercentilesSchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  p50Ms: z.number().int().nonnegative(),
  p95Ms: z.number().int().nonnegative(),
  p99Ms: z.number().int().nonnegative(),
  buckets: z.array(TtftHistogramBucketSchema),
});
export type TtftPercentiles = z.infer<typeof TtftPercentilesSchema>;

export const ExecutiveTimeSeriesPointSchema = z.object({
  bucketStartMs: z.number().int().nonnegative(),
  bucketLabel: z.string(),
  activeUsers: z.number().int().nonnegative(),
  newInstalls: z.number().int().nonnegative(),
  loggedInUsers: z.number().int().nonnegative(),
  transactions: z.number().int().nonnegative(),
  aiTurns: z.number().int().nonnegative(),
  activeMinutes: z.number().nonnegative(),
  errorRatePct: z.number().min(0).max(MAX_PERCENT),
  suppressed: z.boolean().optional(),
});
export type ExecutiveTimeSeriesPoint = z.infer<typeof ExecutiveTimeSeriesPointSchema>;

export const PlanBreakdownItemSchema = z.object({
  planTier: PlanTierSchema,
  usersCount: z.number().int().nonnegative(),
  sharePct: z.number().min(0).max(MAX_PERCENT),
});
export type PlanBreakdownItem = z.infer<typeof PlanBreakdownItemSchema>;

export const ExecutiveCohortBucketSchema = z.object({
  label: z.string(),
  installsCount: z.number().int().nonnegative(),
  transactionsCount: z.number().int().nonnegative(),
  sharePct: z.number().min(0).max(MAX_PERCENT),
});
export type ExecutiveCohortBucket = z.infer<typeof ExecutiveCohortBucketSchema>;

export const SuperAdminExecutiveAnalyticsSchema = z.object({
  window: ExecutiveWindowSchema,
  granularity: z.enum(["hour", "day"]),
  kAnonymityMin: z.number().int().min(K_ANON_FLOOR),
  suppressedBelowKCount: z.number().int().nonnegative(),
  kAnonymityViolationCount: z.number().int().nonnegative().optional(),
  userLifecycle: z.object({
    totalInstalledDevices: z.number().int().nonnegative(),
    newInstallsWindow: z.number().int().nonnegative(),
    loggedInUsers: z.number().int().nonnegative(),
    licensedUsers: z.number().int().nonnegative(),
    dau: z.number().int().nonnegative(),
    wau: z.number().int().nonnegative(),
    mau: z.number().int().nonnegative(),
    stickinessPct: z.number().min(0).max(MAX_PERCENT),
    retentionD1Pct: z.number().min(0).max(MAX_PERCENT),
    retentionD7Pct: z.number().min(0).max(MAX_PERCENT),
    retentionD30Pct: z.number().min(0).max(MAX_PERCENT),
    planBreakdown: z.array(PlanBreakdownItemSchema),
    suppressed: z.boolean().optional(),
    kAnonymityViolationCount: z.number().int().nonnegative().optional(),
  }),
  activitySummary: z.object({
    totalTransactions: z.number().int().nonnegative(),
    totalAiTurns: z.number().int().nonnegative(),
    transactionsPerActiveUser: z.number().nonnegative(),
    activeSessions: z.number().int().nonnegative(),
    medianActiveMinutes: z.number().nonnegative(),
    totalActiveHours: z.number().nonnegative(),
    exportsCount: z.number().int().nonnegative(),
    crashFreeSessionPct: z.number().min(0).max(MAX_PERCENT),
    errorRatePct: z.number().min(0).max(MAX_PERCENT),
    p95LatencyMs: z.number().int().nonnegative(),
    ttftPercentiles: TtftPercentilesSchema.optional(),
  }),
  timeSeries: z.array(ExecutiveTimeSeriesPointSchema),
  transactionBreakdown: z.array(ExecutiveCohortBucketSchema),
  versionDistribution: z.array(ExecutiveCohortBucketSchema),
});
export type SuperAdminExecutiveAnalytics = z.infer<typeof SuperAdminExecutiveAnalyticsSchema>;

export const SuperAdminExecutiveAnalyticsResponseSchema = z.object({
  ok: z.literal(true),
  data: SuperAdminExecutiveAnalyticsSchema,
  requestId: z.string().min(1),
});
export type SuperAdminExecutiveAnalyticsResponse = z.infer<
  typeof SuperAdminExecutiveAnalyticsResponseSchema
>;
