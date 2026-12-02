// @story 10.3
// @implements AC-02, AC-03, AC-04 (Tournament Selection, Run History, /crystallize & Advisor 6-Step GEPA Contracts)
import { z } from "zod";

export const TOURNAMENT_SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

const MAX_PROJECT_ID_LEN = 128;
const MAX_BORROW_INSTRUCTION_LEN = 400;
const MAX_PACKAGE_NAME_LEN = 160;
const MAX_DESCRIPTION_LEN = 1_000;
const MAX_HTML_SNAPSHOT_BYTES = 262_144;
const MAX_PATH_LEN = 512;
const MAX_REFERENCE_PATHS = 16;
const MAX_CHANNEL_LEN = 64;
const MIN_STUDIO_CORRECTION_HITS = 3;
const MAX_STUDIO_CORRECTION_HITS = 100;
const ADVISOR_STEP_COUNT = 6;

export const SafeTournamentIdSchema = z
  .string()
  .trim()
  .regex(SAFE_ID_RE, "Identifier must match ^[A-Za-z0-9._-]{1,128}$")
  .refine((val) => val !== "." && !val.includes(".."), "Identifier must not be '.' or contain '..'");

export const CrystallizePackageKindSchema = z.enum([
  "STARTER_TEMPLATE",
  "BRAND_KIT",
  "SKILL_PLUGIN",
]);
export type CrystallizePackageKind = z.infer<typeof CrystallizePackageKindSchema>;

export const AdvisorStepKindSchema = z.enum([
  "1_SIGNAL_COLLECT",
  "2_ROOT_CAUSE",
  "3_PATCH_SKILL_DRAFT",
  "4_SEALED_EVAL_PRECHECK",
  "5_REGRESSION_CHECK",
  "6_STAGE_DESIGN_CRAFT_PR",
]);
export type AdvisorStepKind = z.infer<typeof AdvisorStepKindSchema>;

// ---------------------------------------------------------------------------
// POST /api/v1/tournament/select
// ---------------------------------------------------------------------------
export const SelectTournamentVariantRequestSchema = z
  .object({
    projectId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN),
    runId: SafeTournamentIdSchema,
    winningVariantId: SafeTournamentIdSchema,
    generationEpoch: z.number().int().min(1),
    borrowFromVariantId: SafeTournamentIdSchema.optional(),
    borrowSelectorOrInstruction: z.string().trim().max(MAX_BORROW_INSTRUCTION_LEN).optional(),
  })
  .strict();
export type SelectTournamentVariantRequest = z.infer<typeof SelectTournamentVariantRequestSchema>;

export const SelectTournamentVariantDataSchema = z
  .object({
    runId: SafeTournamentIdSchema,
    projectId: z.string().min(1),
    winningVariantId: SafeTournamentIdSchema,
    generationEpoch: z.number().int().min(1),
    mergedHtml: z.string().min(1),
    mergedSha256: z.string().regex(TOURNAMENT_SHA256_HEX_RE),
    borrowedFromVariantId: z.string().nullable(),
    borrowedFfId: z.string().nullable(),
    extractedCssRulesCount: z.number().int().min(0),
    reconciledTotalFfIds: z.number().int().min(0),
    duplicateFfIdsAfterMerge: z.number().int().min(0),
    archivedVariantIds: z.array(z.string()),
    memoryEventIds: z.array(z.string()).min(1),
  })
  .strict();
export type SelectTournamentVariantData = z.infer<typeof SelectTournamentVariantDataSchema>;

export const SelectTournamentVariantResponseSchema = z
  .object({
    ok: z.literal(true),
    data: SelectTournamentVariantDataSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type SelectTournamentVariantResponse = z.infer<typeof SelectTournamentVariantResponseSchema>;

// ---------------------------------------------------------------------------
// GET /api/v1/tournament/runs
// ---------------------------------------------------------------------------
export const PersistedVariantRowSchema = z
  .object({
    id: z.string().min(1),
    displayLabel: z.string().min(1),
    axisProfile: z.string().min(1),
    artifactSha256: z.string().regex(TOURNAMENT_SHA256_HEX_RE),
    astSimilarity: z.number().min(0).max(1),
    cloneDistancePassed: z.boolean(),
    rubricVerdict: z.string().nullable(),
    archived: z.boolean(),
  })
  .strict();

export const PersistedTournamentRunSchema = z
  .object({
    id: z.string().min(1),
    projectId: z.string().min(1),
    axes: z.array(z.string()),
    winningVariantId: z.string().nullable(),
    borrowedFromVariantId: z.string().nullable(),
    borrowedFfId: z.string().nullable(),
    generationEpoch: z.number().int().min(1),
    createdAt: z.number().int(),
    variants: z.array(PersistedVariantRowSchema),
  })
  .strict();
export type PersistedTournamentRun = z.infer<typeof PersistedTournamentRunSchema>;

export const ListTournamentRunsResponseSchema = z
  .object({
    ok: z.literal(true),
    data: z
      .object({
        projectId: z.string().min(1),
        runs: z.array(PersistedTournamentRunSchema),
      })
      .strict(),
    requestId: z.string().min(1),
  })
  .strict();
export type ListTournamentRunsResponse = z.infer<typeof ListTournamentRunsResponseSchema>;

// ---------------------------------------------------------------------------
// POST /api/v1/crystallize
// ---------------------------------------------------------------------------
export const CrystallizeRequestSchema = z
  .object({
    projectId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN),
    runId: SafeTournamentIdSchema.optional(),
    variantId: SafeTournamentIdSchema.optional(),
    packageKind: CrystallizePackageKindSchema,
    name: z.string().trim().min(1).max(MAX_PACKAGE_NAME_LEN),
    description: z.string().trim().max(MAX_DESCRIPTION_LEN).optional(),
    htmlSnapshot: z.string().max(MAX_HTML_SNAPSHOT_BYTES).optional(),
  })
  .strict();
export type CrystallizeRequest = z.infer<typeof CrystallizeRequestSchema>;

export const CrystallizeDataSchema = z
  .object({
    packageId: z.string().min(1),
    projectId: z.string().min(1),
    packageKind: CrystallizePackageKindSchema,
    name: z.string().min(1),
    artifactRelPath: z.string().min(1),
    artifactSha256: z.string().regex(TOURNAMENT_SHA256_HEX_RE),
    memoryEventId: z.string().min(1),
    createdAt: z.number().int(),
  })
  .strict();
export type CrystallizeData = z.infer<typeof CrystallizeDataSchema>;

export const CrystallizeResponseSchema = z
  .object({
    ok: z.literal(true),
    data: CrystallizeDataSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type CrystallizeResponse = z.infer<typeof CrystallizeResponseSchema>;

// ---------------------------------------------------------------------------
// POST /api/v1/advisor/evolve
// ---------------------------------------------------------------------------
export const AdvisorStepReceiptSchema = z
  .object({
    step: AdvisorStepKindSchema,
    passed: z.boolean(),
    summary: z.string().min(1),
  })
  .strict();

export const AdvisorEvolveRequestSchema = z
  .object({
    projectId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN),
    targetSkillPath: z.string().trim().min(1).max(MAX_PATH_LEN),
    referencePaths: z.array(z.string().trim().min(1).max(MAX_PATH_LEN)).max(MAX_REFERENCE_PATHS).optional(),
    promoteDirectly: z.boolean().optional(),
    targetChannel: z.string().trim().min(1).max(MAX_CHANNEL_LEN).optional(),
    minStudioCorrectionHits: z
      .number()
      .int()
      .min(MIN_STUDIO_CORRECTION_HITS)
      .max(MAX_STUDIO_CORRECTION_HITS)
      .optional(),
  })
  .strict();
export type AdvisorEvolveRequest = z.infer<typeof AdvisorEvolveRequestSchema>;

export const AdvisorEvolveDataSchema = z
  .object({
    patchId: z.string().min(1),
    projectId: z.string().min(1),
    targetSkillPath: z.string().min(1),
    stagingStatus: z.string().min(1),
    approvalPolicy: z.string().min(1),
    promotedToProduction: z.boolean(),
    sealedEvalUntouched: z.boolean(),
    awaitingStory131BlindEval: z.boolean(),
    regressionPassed: z.boolean(),
    constraintsPreserved: z.boolean(),
    signalsConsumed: z.number().int().min(0),
    studioCorrectionsConsumed: z.number().int().min(0),
    draftPatchRelPath: z.string().min(1),
    draftPatchMarkdown: z.string().min(1),
    steps: z.array(AdvisorStepReceiptSchema).length(ADVISOR_STEP_COUNT),
    memoryEventId: z.string().min(1),
    createdAt: z.number().int(),
  })
  .strict();
export type AdvisorEvolveData = z.infer<typeof AdvisorEvolveDataSchema>;

export const AdvisorEvolveResponseSchema = z
  .object({
    ok: z.literal(true),
    data: AdvisorEvolveDataSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type AdvisorEvolveResponse = z.infer<typeof AdvisorEvolveResponseSchema>;

export const TournamentErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: z.string().min(1),
        message: z.string().min(1),
        field: z.string().optional(),
        requestId: z.string().min(1),
        details: z.record(z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();
export type TournamentErrorResponse = z.infer<typeof TournamentErrorResponseSchema>;
