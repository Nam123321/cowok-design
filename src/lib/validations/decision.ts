// @story 09.2
// @implements AC-01, AC-02, AC-03, AC-04 (Strict Zod Contracts for Decision Cascade Route & V21 Audit Log — 0% Float Leak)
import { z } from "zod";

const SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;
const MAX_PROMPT_LEN = 16_384;
const MAX_CONTEXT_LEN = 131_072;
const MAX_VERDICT_LABEL_LEN = 128;
const MAX_CANDIDATE_ID_LEN = 128;
const MAX_CANDIDATE_TEXT_LEN = 8_192;
const MAX_DE_SCORE_BPS = 10_000;
const MAX_RUBRIC_CRITERION_LEN = 256;
const MAX_RUBRIC_CRITERIA = 16;
const MAX_DECISION_ATTEMPTS = 3;
const MAX_PRIOR_VERDICTS = 16;
const MAX_CANDIDATES = 32;
const DEFAULT_AUDIT_LIMIT = 50;
const MAX_AUDIT_LIMIT = 200;
const MAX_MASKED_KEY_HINT_LEN = 32;
const MAX_PROJECT_ID_LEN = 80;
const MAX_BYOS_ACCOUNT_ID_LEN = 80;
const MAX_BYOS_ACCOUNT_LABEL_LEN = 64;
const MAX_BYOS_ACCOUNT_LABEL_UPDATE_LEN = 120;
const MAX_BYOS_PROFILE_KEY_LEN = 32;
const MAX_BYOS_AUTH_METHOD_LEN = 32;
const MAX_BYOS_ERROR_CODE_LEN = 64;

export const CascadeStageSchema = z.enum(["DECISION_1", "DECISION_2", "RUBRIC_SHIELD"]);
export type CascadeStage = z.infer<typeof CascadeStageSchema>;

export const DecisionTierSchema = z.enum([
  "LOCAL_FTS5_BM25",
  "GEMINI_DECISION_1",
  "TYPESAFE_JEV",
  "HEURISTIC_FALLBACK",
]);
export type DecisionTier = z.infer<typeof DecisionTierSchema>;

export const ConfidenceKindSchema = z.enum([
  "ExactMatch",
  "ModelVerdict",
  "DeterministicFallback",
]);
export type ConfidenceKind = z.infer<typeof ConfidenceKindSchema>;

export const PipelineStageNameSchema = z.enum([
  "DE_PRE_FILTER",
  "DECISION_1",
  "DR_DE_EXECUTION",
  "DE_POST_CHECK",
  "DECISION_2",
  "RUBRIC_SHIELD",
  "ESCALATE_HUMAN_ADVISOR",
]);
export type PipelineStageName = z.infer<typeof PipelineStageNameSchema>;

export const DecisionCandidateSchema = z
  .object({
    id: z.string().trim().min(1).max(MAX_CANDIDATE_ID_LEN),
    label: z.string().trim().min(1).max(MAX_VERDICT_LABEL_LEN),
    text: z.string().max(MAX_CANDIDATE_TEXT_LEN),
    deScoreBps: z.number().int().min(0).max(MAX_DE_SCORE_BPS).default(0),
  })
  .strict();
export type DecisionCandidate = z.infer<typeof DecisionCandidateSchema>;

export const RubricPairwiseInputSchema = z
  .object({
    candidateX: DecisionCandidateSchema,
    candidateY: DecisionCandidateSchema,
    rubricCriteria: z
      .array(z.string().trim().min(1).max(MAX_RUBRIC_CRITERION_LEN))
      .max(MAX_RUBRIC_CRITERIA)
      .default([]),
  })
  .strict()
  .refine((pair) => pair.candidateX.id !== pair.candidateY.id, {
    message: "candidateX.id and candidateY.id must be distinct",
    path: ["candidateY", "id"],
  });
export type RubricPairwiseInput = z.infer<typeof RubricPairwiseInputSchema>;

export const RubricPairwiseOutcomeSchema = z
  .object({
    winnerId: z.string().min(1),
    winnerLabel: z.string().min(1),
    forwardWinnerId: z.string().min(1),
    swappedWinnerId: z.string().min(1),
    swapConsistent: z.boolean(),
    tieBreakApplied: z.boolean(),
    tieBreakReason: z.string().optional(),
  })
  .strict();
export type RubricPairwiseOutcome = z.infer<typeof RubricPairwiseOutcomeSchema>;

export const StageTraceEntrySchema = z
  .object({
    stage: PipelineStageNameSchema,
    passed: z.boolean(),
    summary: z.string(),
    durationMs: z.number().int().min(0),
  })
  .strict();
export type StageTraceEntry = z.infer<typeof StageTraceEntrySchema>;

export const DecisionRouteRequestSchema = z
  .object({
    projectId: z.string().uuid(),
    stage: CascadeStageSchema,
    prompt: z.string().max(MAX_PROMPT_LEN).default(""),
    context: z.string().max(MAX_CONTEXT_LEN).default(""),
    untrustedArtifactSha256: z.string().regex(SHA256_HEX_RE, "Expected 64-char hex SHA-256"),
    attemptNumber: z.number().int().min(1).max(MAX_DECISION_ATTEMPTS).default(1),
    priorVerdicts: z
      .array(z.string().trim().min(1).max(MAX_VERDICT_LABEL_LEN))
      .max(MAX_PRIOR_VERDICTS)
      .default([]),
    staleFileSha256: z.string().regex(SHA256_HEX_RE, "Expected 64-char hex SHA-256").optional(),
    currentFileSha256: z.string().regex(SHA256_HEX_RE, "Expected 64-char hex SHA-256").optional(),
    candidates: z.array(DecisionCandidateSchema).max(MAX_CANDIDATES).default([]),
    rubricPair: RubricPairwiseInputSchema.optional(),
    preferExternalTier: z.boolean().default(false),
  })
  .strict();
export type DecisionRouteRequest = z.infer<typeof DecisionRouteRequestSchema>;

export const VerdictShieldOutputSchema = z
  .object({
    verdictLabel: z.string().min(1),
    confidenceKind: ConfidenceKindSchema,
    tierUsed: DecisionTierSchema,
    cascadeStage: CascadeStageSchema,
    attemptNumber: z.number().int().min(1).max(MAX_DECISION_ATTEMPTS),
    breakerTripped: z.boolean(),
    escalatedToAdvisor: z.boolean(),
    rubricSwapConsistent: z.boolean().optional(),
    rubricOutcome: RubricPairwiseOutcomeSchema.optional(),
    egressGuarded: z.boolean(),
    stageTrace: z.array(StageTraceEntrySchema),
    latencyMs: z.number().int().min(0),
  })
  .strict();
export type VerdictShieldOutput = z.infer<typeof VerdictShieldOutputSchema>;

export const DecisionRouteResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        auditId: z.string().min(1),
        output: VerdictShieldOutputSchema,
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type DecisionRouteResponse = z.infer<typeof DecisionRouteResponseSchema>;

export const DecisionAuditQuerySchema = z
  .object({
    projectId: z.string().uuid(),
    limit: z.coerce.number().int().min(1).max(MAX_AUDIT_LIMIT).default(DEFAULT_AUDIT_LIMIT),
    stage: CascadeStageSchema.optional(),
  })
  .strict();
export type DecisionAuditQuery = z.infer<typeof DecisionAuditQuerySchema>;

export const DecisionAuditRecordSchema = z
  .object({
    id: z.string().min(1),
    tenantId: z.string().min(1),
    projectId: z.string().min(1),
    cascadeStage: CascadeStageSchema,
    tierUsed: DecisionTierSchema,
    confidenceKind: ConfidenceKindSchema,
    verdictLabel: z.string().min(1),
    rubricSwapConsistent: z.boolean().optional(),
    attemptNumber: z.number().int().min(1).max(MAX_DECISION_ATTEMPTS),
    breakerTripped: z.boolean(),
    staleFileSha256: z.string().optional(),
    latencyMs: z.number().int().min(0),
    createdAt: z.number().int(),
  })
  .strict();
export type DecisionAuditRecord = z.infer<typeof DecisionAuditRecordSchema>;

export const DecisionAuditResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        projectId: z.string().min(1),
        items: z.array(DecisionAuditRecordSchema),
        totalCount: z.number().int().min(0),
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type DecisionAuditResponse = z.infer<typeof DecisionAuditResponseSchema>;

export const DecisionErrorCodeSchema = z.enum([
  "STALE_FILE_OCC",
  "INVALID_REQUEST",
  "INVALID_ENDPOINT",
  "RATE_LIMIT",
  "AUTH_REQUIRED",
  "HUMAN_APPROVAL_REQUIRED",
  "VALIDATION_ERROR",
  "UNSUPPORTED_BYOS_CLI",
  "CLI_NOT_FOUND",
  "BYOS_ACCOUNT_NOT_FOUND",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "AUTH_FORBIDDEN",
  "PROJECT_NOT_FOUND",
  "PROJECT_TENANT_MISMATCH",
  "PAYLOAD_TOO_LARGE",
  "STORAGE_BUSY",
  "STORAGE_ERROR",
  "INTERNAL_ERROR",
]);

export const DecisionErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: DecisionErrorCodeSchema,
        message: z.string().min(1),
        field: z.string().optional(),
        requestId: z.string().min(1),
        details: z.record(z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();
export type DecisionErrorResponse = z.infer<typeof DecisionErrorResponseSchema>;

// Story 16.2: Unified Decision Engine Config & Multi-Account BYOS ManualOnly Contracts
export const DecisionModeSchema = z.enum(["local_only", "third_party_allowed"]);
export type DecisionMode = z.infer<typeof DecisionModeSchema>;

export const DecisionModelIdSchema = z.enum(["typesafe_jev", "gemini_decision_1"]);
export type DecisionModelId = z.infer<typeof DecisionModelIdSchema>;

export const DecisionActiveStatusSchema = z.enum([
  "active",
  "local_only_offline",
  "not_configured",
  "auth_error",
  "cooldown_429",
]);
export type DecisionActiveStatus = z.infer<typeof DecisionActiveStatusSchema>;

export const AccountSwitchPolicySchema = z.literal("manual_only");
export type AccountSwitchPolicy = z.infer<typeof AccountSwitchPolicySchema>;

export const DecisionConfigDtoSchema = z
  .object({
    decisionMode: DecisionModeSchema,
    selectedDecisionModel: DecisionModelIdSchema,
    activeStatus: DecisionActiveStatusSchema,
    hasConfiguredKey: z.boolean(),
    maskedKeyHint: z.string().max(MAX_MASKED_KEY_HINT_LEN).nullable().optional(),
    endpointOverride: z.string().url().nullable().optional(),
    allowCrossProviderFailover: z.boolean().optional().default(false),
  })
  .strict();
export type DecisionConfigDto = z.infer<typeof DecisionConfigDtoSchema>;

export const DecisionConfigResponseSchema = z
  .object({
    ok: z.literal(true),
    data: DecisionConfigDtoSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type DecisionConfigResponse = z.infer<typeof DecisionConfigResponseSchema>;

export const UpdateDecisionConfigRequestSchema = z
  .object({
    decisionMode: DecisionModeSchema,
    selectedDecisionModel: DecisionModelIdSchema,
    endpointOverride: z.string().url().nullable().optional(),
    projectId: z.string().min(1).max(MAX_PROJECT_ID_LEN).optional(),
    allowCrossProviderFailover: z.boolean().optional(),
  })
  .strict();
export type UpdateDecisionConfigRequest = z.infer<typeof UpdateDecisionConfigRequestSchema>;

export const ProfileIsolationModeSchema = z.enum([
  "ISOLATED_HOME",
  "NATIVE_CLI_SWITCH",
  "SHARED_OS_KEYCHAIN",
  "LOCAL_DAEMON",
]);
export type ProfileIsolationMode = z.infer<typeof ProfileIsolationModeSchema>;

export const ByosFlagshipProviderIdSchema = z.enum([
  "agy",
  "claude",
  "codex",
  "github-copilot",
  "opencode",
  "ollama",
]);
export type ByosFlagshipProviderId = z.infer<typeof ByosFlagshipProviderIdSchema>;

export const ByosAccountDtoSchema = z
  .object({
    id: z.string().min(1).max(MAX_BYOS_ACCOUNT_ID_LEN),
    providerId: z.enum([
      "agy",
      "claude",
      "codex",
      "github-copilot",
      "copilot",
      "opencode",
      "ollama",
      "openai",
      "anthropic",
      "gemini",
      "deepseek",
      "openrouter",
    ]),
    accountLabel: z.string().min(1).max(MAX_BYOS_ACCOUNT_LABEL_LEN),
    profileKey: z.string().min(1).max(MAX_BYOS_PROFILE_KEY_LEN).optional().default("default"),
    profileIsolationMode: ProfileIsolationModeSchema.optional().default("ISOLATED_HOME"),
    authMethod: z.string().min(1).max(MAX_BYOS_AUTH_METHOD_LEN),
    isActive: z.boolean(),
    switchPolicy: AccountSwitchPolicySchema,
    cooldownUntil: z.number().int().nullable().optional(),
    lastErrorCode: z.string().max(MAX_BYOS_ERROR_CODE_LEN).nullable().optional(),
  })
  .strict();
export type ByosAccountDto = z.infer<typeof ByosAccountDtoSchema>;

export const ByosSetupRequestSchema = z
  .object({
    providerId: z.enum(["agy", "claude", "codex", "github-copilot", "copilot", "opencode", "ollama"]),
    action: z.enum(["detect", "install", "login", "register_account"]).default("detect"),
    accountLabel: z.string().trim().min(1).max(MAX_BYOS_ACCOUNT_LABEL_LEN).optional(),
    profileKey: z.string().trim().min(1).max(MAX_BYOS_PROFILE_KEY_LEN).optional(),
  })
  .strict();
export type ByosSetupRequest = z.infer<typeof ByosSetupRequestSchema>;

export const ByosSetupResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        providerId: ByosFlagshipProviderIdSchema,
        displayName: z.string(),
        installed: z.boolean(),
        authenticated: z.boolean(),
        status: z.string(),
        accountLabel: z.string().nullable().optional(),
        profileKey: z.string().optional().default("default"),
        profileIsolationMode: ProfileIsolationModeSchema.optional().default("ISOLATED_HOME"),
        switchPolicy: AccountSwitchPolicySchema,
        message: z.string(),
        setupSteps: z.array(z.string()),
        accounts: z.array(ByosAccountDtoSchema),
        authUrl: z.string().nullable().optional(),
        fallbackCommand: z.string().nullable().optional(),
        alreadyInProgress: z.boolean().optional().default(false),
        requiresTerminalInteraction: z.boolean().optional().default(false),
        manualUnixCmd: z.string().optional(),
        manualWindowsCmd: z.string().optional(),
        officialDocsUrl: z.string().optional(),
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type ByosSetupResponse = z.infer<typeof ByosSetupResponseSchema>;

export const ByosInstallStartRequestSchema = z
  .object({
    providerId: z.enum(["agy", "claude", "codex", "github-copilot", "copilot", "opencode", "ollama"]),
    confirmed: z.boolean(),
  })
  .strict();
export type ByosInstallStartRequest = z.infer<typeof ByosInstallStartRequestSchema>;

export const ByosInstallJobPhaseSchema = z.enum([
  "queued",
  "downloading",
  "installing",
  "verifying",
  "completed",
  "failed",
  "manual_required",
]);
export type ByosInstallJobPhase = z.infer<typeof ByosInstallJobPhaseSchema>;

export const ByosInstallJobDtoSchema = z
  .object({
    jobId: z.string().min(1),
    providerId: ByosFlagshipProviderIdSchema,
    phase: ByosInstallJobPhaseSchema,
    progressPct: z.number().int().min(0).max(100),
    installed: z.boolean(),
    message: z.string(),
    manualCommand: z.string(),
    officialDocsUrl: z.string(),
    updatedAt: z.number().int(),
  })
  .strict();
export type ByosInstallJobDto = z.infer<typeof ByosInstallJobDtoSchema>;

export const ByosInstallJobResponseSchema = z
  .object({
    ok: z.literal(true),
    data: ByosInstallJobDtoSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type ByosInstallJobResponse = z.infer<typeof ByosInstallJobResponseSchema>;

export const ByosAccountsListResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        accounts: z.array(ByosAccountDtoSchema),
        switchPolicy: AccountSwitchPolicySchema,
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type ByosAccountsListResponse = z.infer<typeof ByosAccountsListResponseSchema>;

export const SwitchByosAccountRequestSchema = z
  .object({
    providerId: z.enum([
      "agy",
      "claude",
      "codex",
      "github-copilot",
      "copilot",
      "opencode",
      "ollama",
      "openai",
      "anthropic",
      "gemini",
      "deepseek",
      "openrouter",
    ]),
    accountId: z.string().min(1).max(MAX_BYOS_ACCOUNT_ID_LEN),
  })
  .strict();
export type SwitchByosAccountRequest = z.infer<typeof SwitchByosAccountRequestSchema>;

export const SwitchByosAccountResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        activeAccount: ByosAccountDtoSchema,
        switchPolicy: AccountSwitchPolicySchema,
        switchEpoch: z.number().int().min(0).optional(),
        profileIsolationMode: ProfileIsolationModeSchema.optional(),
        authStatus: z.string().optional(),
        loginCommand: z.string().optional(),
        message: z.string(),
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type SwitchByosAccountResponse = z.infer<typeof SwitchByosAccountResponseSchema>;

export const UpdateByosAccountRequestSchema = z
  .object({
    accountLabel: z.string().trim().min(1).max(MAX_BYOS_ACCOUNT_LABEL_UPDATE_LEN),
  })
  .strict();
export type UpdateByosAccountRequest = z.infer<typeof UpdateByosAccountRequestSchema>;

export const UpdateByosAccountResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        account: ByosAccountDtoSchema,
        message: z.string(),
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type UpdateByosAccountResponse = z.infer<typeof UpdateByosAccountResponseSchema>;

export const DeleteByosAccountResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        removedAccountId: z.string().min(1),
        providerId: ByosFlagshipProviderIdSchema,
        promotedAccountId: z.string().nullable().optional(),
        accounts: z.array(ByosAccountDtoSchema),
        message: z.string(),
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type DeleteByosAccountResponse = z.infer<typeof DeleteByosAccountResponseSchema>;
