// @story 11.1
// @implements AC-01, AC-02, AC-03, AC-04 (Zod Contracts for Bot Fleet Execute & Live Provider Status)
import { z } from "zod";

const MAX_SESSION_ID_LEN = 128;
const MAX_NODE_ID_LEN = 128;
const MAX_PORTAL_KEY_LEN = 64;
const MAX_PROVIDER_ID_LEN = 64;
const MAX_MODEL_ID_LEN = 128;
const MAX_PROMPT_LEN = 120_000;
const MAX_ATTACHMENT_IDS = 8;
const MAX_STEER_TEXT_LEN = 2000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 3_600_000;
const DEFAULT_TIMEOUT_MS = 900_000;
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;
const SAFE_SCOPE_ID_RE = /^[A-Za-z0-9._:-]+$/;
const SAFE_MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;

function optionalSafeScopeField(label: string, maxLen: number, pattern: RegExp) {
  return z
    .union([
      z
        .string()
        .trim()
        .min(1)
        .max(maxLen)
        .regex(pattern, `${label} contains unsupported characters`)
        .refine((v) => !v.includes(".."), `${label} must not contain '..'`),
      z.literal(""),
    ])
    .nullable()
    .optional()
    .transform((v) => (typeof v === "string" && v.length > 0 ? v : undefined));
}

export const BotFleetModeSchema = z.enum(["byos", "byok", "auto"]);
export type BotFleetMode = z.infer<typeof BotFleetModeSchema>;

export const BotFleetExecuteRequestSchema = z
  .object({
    projectId: z.union([z.string().uuid(), z.literal("")]).nullable().optional(),
    sessionId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SESSION_ID_LEN)
      .regex(SAFE_SESSION_ID_RE, "sessionId must contain only [A-Za-z0-9._-]")
      .refine((v) => !v.includes(".."), "sessionId must not contain '..'"),
    nodeId: optionalSafeScopeField("nodeId", MAX_NODE_ID_LEN, SAFE_SCOPE_ID_RE),
    capsuleId: optionalSafeScopeField("capsuleId", MAX_NODE_ID_LEN, SAFE_SCOPE_ID_RE),
    toolMode: z.enum(["auto", "none", "tools"]).optional(),
    persistHistory: z.boolean().optional(),
    mode: BotFleetModeSchema.default("auto"),
    providerId: z.string().trim().min(1).max(MAX_PROVIDER_ID_LEN).optional(),
    adapterId: z.string().trim().min(1).max(MAX_PROVIDER_ID_LEN).optional(),
    modelId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_MODEL_ID_LEN)
      .regex(SAFE_MODEL_ID_RE, "modelId contains unsupported characters")
      .refine((v) => !v.includes(".."), "modelId must not contain '..'")
      .optional(),
    reasoningEffort: z
      .enum(["auto", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"])
      .optional(),
    attachmentIds: z.array(z.string().trim().min(1).max(MAX_NODE_ID_LEN)).max(MAX_ATTACHMENT_IDS).optional(),
    portalKey: optionalSafeScopeField("portalKey", MAX_PORTAL_KEY_LEN, SAFE_SESSION_ID_RE),
    prompt: z.string().trim().min(1).max(MAX_PROMPT_LEN),
    webResearchEnabled: z.boolean().optional(),
    agyAllowWebSearch: z.boolean().optional(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_TIMEOUT_MS)
      .max(MAX_TIMEOUT_MS)
      .default(DEFAULT_TIMEOUT_MS),
  })
  .strict();

export type BotFleetExecuteRequest = z.infer<typeof BotFleetExecuteRequestSchema>;

export const ActivatedSkillTraceSchema = z
  .object({
    skillId: z.string().min(1),
    bucket: z.string().min(1),
    score: z.number(),
    matchedTerms: z.array(z.string()),
    tier2Loaded: z.boolean(),
    tier3RefsLoaded: z.number().int().min(0),
  })
  .strict();

export const SkillTraceSummarySchema = z
  .object({
    catalogSha256: z.string().min(1),
    zone1PrefixSha256: z.string().min(1),
    totalCatalogSkills: z.number().int().min(0),
    activatedSkills: z.array(ActivatedSkillTraceSchema),
    tier2LoadedCount: z.number().int().min(0),
    tier3RefCount: z.number().int().min(0),
    lessonsLoaded: z.array(z.string()).optional(),
    historyTurns: z.number().int().min(0),
    compactionApplied: z.boolean(),
    promptMode: z.string().min(1),
    jitBytes: z.number().int().min(0).optional(),
    jitPhase: z.string().optional(),
  })
  .strict();

export const ReactTraceStepSchema = z
  .object({
    step: z.number().int().min(1),
    phase: z.enum(["thought", "action", "observation", "verify", "error"]),
    toolName: z.string().nullable().optional(),
    summary: z.string(),
    durationMs: z.number().int().min(0),
  })
  .strict();

export type BotFleetJsonValue =
  | string
  | number
  | boolean
  | null
  | BotFleetJsonValue[]
  | { [key: string]: BotFleetJsonValue };

const BotFleetJsonValueSchema: z.ZodType<BotFleetJsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(BotFleetJsonValueSchema),
    z.record(z.string(), BotFleetJsonValueSchema),
  ]),
);

const BotFleetUiEventSchema = z.record(z.string(), BotFleetJsonValueSchema);

export const BotFleetExecuteDataSchema = z
  .object({
    executionId: z.string().min(1),
    mode: z.enum(["byos", "byok"]),
    adapterId: z.string().nullable(),
    providerId: z.string().nullable(),
    modelId: z.string().nullable(),
    normalizedContent: z.string(),
    extractedJson: BotFleetJsonValueSchema.nullable().optional(),
    ansiSequencesStripped: z.number().int().min(0),
    jsonBlocksExtracted: z.number().int().min(0),
    svgViewboxesInjected: z.number().int().min(0),
    cooldownApplied: z.boolean(),
    failoverProviders: z.array(z.string()),
    pgidReaped: z.boolean(),
    timedOut: z.boolean(),
    durationMs: z.number().int().min(0),
    executedAt: z.number().int().min(0),
    skillTrace: SkillTraceSummarySchema.nullable().optional(),
    reactTrace: z.array(ReactTraceStepSchema).optional(),
    previewHtml: z.string().nullable().optional(),
    uiEvents: z.array(BotFleetUiEventSchema).optional(),
    nonVisionAttachmentWarning: z.string().nullable().optional(),
  })
  .strict();

export type BotFleetExecuteData = z.infer<typeof BotFleetExecuteDataSchema>;

export const BotFleetExecuteResponseSchema = z
  .object({
    ok: z.literal(true),
    data: BotFleetExecuteDataSchema,
    requestId: z.string().min(1),
  })
  .strict();

export type BotFleetExecuteResponse = z.infer<typeof BotFleetExecuteResponseSchema>;

export const CliAdapterStatusSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    command: z.string().min(1),
    category: z.string().min(1),
    promptTransport: z.string().min(1),
    installed: z.boolean(),
    authenticated: z.boolean(),
    sandboxReady: z.boolean(),
    supportsMcpConfig: z.boolean(),
    defaultModel: z.string(),
    status: z.string().min(1),
    authReason: z.string().optional(),
  })
  .strict();

export type CliAdapterStatus = z.infer<typeof CliAdapterStatusSchema>;

export const ByokProviderCooldownSchema = z
  .object({
    providerId: z.string().min(1),
    configured: z.boolean(),
    inCooldown: z.boolean(),
    retryAfterSecs: z.number().int().min(0),
    cooldownUntilMs: z.number().int().optional(),
    consecutive429s: z.number().int().min(0),
    lastError: z.string().optional(),
  })
  .strict();

export type ByokProviderCooldown = z.infer<typeof ByokProviderCooldownSchema>;

export const BotFleetProvidersStatusDataSchema = z
  .object({
    sandboxProtocol: z.string().min(1),
    sessionDirIsolated: z.boolean(),
    adapterCount: z.number().int().min(0),
    readyAdapterCount: z.number().int().min(0),
    adapters: z.array(CliAdapterStatusSchema),
    byokProviders: z.array(ByokProviderCooldownSchema),
    checkedAt: z.string().min(1),
  })
  .strict();

export type BotFleetProvidersStatusData = z.infer<typeof BotFleetProvidersStatusDataSchema>;

export const BotFleetProvidersStatusResponseSchema = z
  .object({
    ok: z.literal(true),
    data: BotFleetProvidersStatusDataSchema,
    requestId: z.string().min(1),
  })
  .strict();

export type BotFleetProvidersStatusResponse = z.infer<typeof BotFleetProvidersStatusResponseSchema>;

export const BotFleetSteerEnqueueSchema = z
  .object({
    sessionId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SESSION_ID_LEN)
      .regex(SAFE_SESSION_ID_RE, "sessionId must contain only [A-Za-z0-9._-]")
      .refine((v) => !v.includes(".."), "sessionId must not contain '..'"),
    projectId: z.union([z.string().trim().min(1).max(MAX_SESSION_ID_LEN), z.literal("")]).nullable().optional(),
    id: z.string().trim().min(1).max(MAX_SESSION_ID_LEN),
    text: z.string().trim().min(1).max(MAX_STEER_TEXT_LEN),
  })
  .strict();

export type BotFleetSteerEnqueue = z.infer<typeof BotFleetSteerEnqueueSchema>;

export const BotFleetSteerDeleteSchema = z
  .object({
    sessionId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SESSION_ID_LEN)
      .regex(SAFE_SESSION_ID_RE, "sessionId must contain only [A-Za-z0-9._-]")
      .refine((v) => !v.includes(".."), "sessionId must not contain '..'"),
    projectId: z.union([z.string().trim().min(1).max(MAX_SESSION_ID_LEN), z.literal("")]).nullable().optional(),
    id: z.string().trim().min(1).max(MAX_SESSION_ID_LEN),
  })
  .strict();

export type BotFleetSteerDelete = z.infer<typeof BotFleetSteerDeleteSchema>;

export const BotFleetCancelRequestSchema = z
  .object({
    sessionId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SESSION_ID_LEN)
      .regex(SAFE_SESSION_ID_RE, "sessionId must contain only [A-Za-z0-9._-]")
      .refine((v) => !v.includes(".."), "sessionId must not contain '..'"),
    projectId: z.union([z.string().trim().min(1).max(MAX_SESSION_ID_LEN), z.literal("")]).nullable().optional(),
  })
  .strict();
export type BotFleetCancelRequest = z.infer<typeof BotFleetCancelRequestSchema>;

export const BotFleetCancelDataSchema = z
  .object({
    cancelled: z.boolean(),
    sessionId: z.string().min(1),
    executionId: z.string().nullable().optional(),
    killedPgid: z.number().int().nullable().optional(),
  })
  .strict();
export type BotFleetCancelData = z.infer<typeof BotFleetCancelDataSchema>;

export const BotFleetCancelResponseSchema = z
  .object({
    ok: z.literal(true),
    data: BotFleetCancelDataSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type BotFleetCancelResponse = z.infer<typeof BotFleetCancelResponseSchema>;

export const HarnessSessionMetricsV2Schema = z
  .object({
    sessionId: z.string().min(1),
    telemetrySchemaVersion: z.number().int().min(1),
    telemetrySource: z.string().min(1),
    activeBranchEpoch: z.number().int().min(1),
    activeTurns: z.number().int().min(0),
    supersededTurns: z.number().int().min(0),
    totalTurns: z.number().int().min(0),
    driftTurns: z.number().int().min(0),
    driftSteps: z.number().int().min(0),
    gropingCount: z.number().int().min(0),
    recallCount: z.number().int().min(0),
    stallBreakerCount: z.number().int().min(0),
    qcRetryCount: z.number().int().min(0),
    userCorrectionTurns: z.number().int().min(0),
    providerInputTokens: z.number().int().min(0),
    providerOutputTokens: z.number().int().min(0),
    providerCacheReadTokens: z.number().int().min(0),
    providerCacheCreationTokens: z.number().int().min(0),
    cacheHitRatioBp: z.number().int().min(0),
    cacheHitRatio: z.number().min(0),
    adapterKind: z.string(),
    modelFamily: z.string(),
    updatedAt: z.number().int().min(0),
  })
  .strict();
export type HarnessSessionMetricsV2 = z.infer<typeof HarnessSessionMetricsV2Schema>;

export const HarnessSessionMetricsResponseSchema = z
  .object({
    ok: z.literal(true),
    data: HarnessSessionMetricsV2Schema,
    requestId: z.string().min(1),
  })
  .strict();
export type HarnessSessionMetricsResponse = z.infer<typeof HarnessSessionMetricsResponseSchema>;

const MAX_PERMISSION_REQUEST_ID_LEN = 128;
const MAX_PERMISSION_CUSTOM_ANSWER_LEN = 4000;

export const JitPermissionCardKindSchema = z.enum(["permission", "clarification"]);
export type JitPermissionCardKind = z.infer<typeof JitPermissionCardKindSchema>;

export const JitPermissionCardSchema = z
  .object({
    requestId: z.string().trim().min(1).max(MAX_PERMISSION_REQUEST_ID_LEN),
    sessionId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SESSION_ID_LEN)
      .regex(SAFE_SESSION_ID_RE, "sessionId must contain only [A-Za-z0-9._-]")
      .refine((v) => !v.includes(".."), "sessionId must not contain '..'"),
    kind: JitPermissionCardKindSchema,
    title: z.string().trim().min(1).max(200),
    prompt: z.string().trim().min(1).max(2000),
    toolName: z.string().trim().min(1).max(128).nullable().optional(),
    targetPreview: z.string().max(2000).nullable().optional(),
    options: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
    createdAtMs: z.number().int().min(0),
  })
  .strict();
export type JitPermissionCard = z.infer<typeof JitPermissionCardSchema>;

export const PermissionDecisionKindSchema = z.enum(["approve_once", "deny", "custom"]);
export type PermissionDecisionKind = z.infer<typeof PermissionDecisionKindSchema>;

export const BotFleetPermissionDecisionRequestSchema = z
  .object({
    requestId: z.string().trim().min(1).max(MAX_PERMISSION_REQUEST_ID_LEN),
    sessionId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SESSION_ID_LEN)
      .regex(SAFE_SESSION_ID_RE, "sessionId must contain only [A-Za-z0-9._-]")
      .refine((v) => !v.includes(".."), "sessionId must not contain '..'"),
    decision: PermissionDecisionKindSchema,
    customAnswer: z.string().trim().max(MAX_PERMISSION_CUSTOM_ANSWER_LEN).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.decision === "custom" && (!val.customAnswer || val.customAnswer.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customAnswer"],
        message: "customAnswer is required when decision is 'custom'",
      });
    }
  });
export type BotFleetPermissionDecisionRequest = z.infer<
  typeof BotFleetPermissionDecisionRequestSchema
>;

export const BotFleetPermissionDecisionDataSchema = z
  .object({
    resolved: z.boolean(),
    requestId: z.string().min(1),
    sessionId: z.string().min(1),
    decision: PermissionDecisionKindSchema,
  })
  .strict();
export type BotFleetPermissionDecisionData = z.infer<typeof BotFleetPermissionDecisionDataSchema>;

export const BotFleetPermissionDecisionResponseSchema = z
  .object({
    ok: z.literal(true),
    data: BotFleetPermissionDecisionDataSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type BotFleetPermissionDecisionResponse = z.infer<
  typeof BotFleetPermissionDecisionResponseSchema
>;
