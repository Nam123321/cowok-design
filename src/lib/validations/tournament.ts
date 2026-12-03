// @story 10.3
// @implements AC-01, AC-02, AC-03, AC-04 (Strict Zod Contracts for V31 Anti-Slop Design Tournament, Cross-Variant Borrow, /crystallize & advisor 6-Step GEPA Loop)
import { z } from "zod";
import { GenuiInteractivityLevelSchema } from "./tournament-genui";
import { SafeTournamentIdSchema, TOURNAMENT_SHA256_HEX_RE } from "./tournament-contracts";

export * from "./tournament-genui";
export * from "./tournament-contracts";

const MIN_GOAL_LEN = 4;
const MAX_GOAL_LEN = 240;
const MAX_TOKEN_LEN = 64;
const MAX_ENTITIES_COUNT = 16;
const MAX_SELECTOR_LEN = 180;
const MAX_CONTROL_KIND_LEN = 48;
const MAX_CONTROLS_PROBED = 12;
const MAX_DEFECTS_COUNT = 64;
const MAX_HTML_BYTES = 262_144;
const MAX_SIMULATED_LATENCY_MS = 60_000;
const MAX_ID_LEN = 128;
const MAX_PROMPT_LEN = 4_096;
const MAX_AXES_COUNT = 4;
const MIN_BUDGET_MS = 500;
const MAX_BUDGET_MS = 180_000;
const MAX_RUBRIC_CRITERION_LEN = 160;
const MAX_RUBRIC_CRITERIA = 12;
const MAX_REASONING_EFFORT_LEN = 32;
const MAX_DIRECTIVE_LEN = 480;
const MAX_SCORE_PCT = 100;
const MAX_VERIFIER_ROUNDS = 3;
const MAX_CONTRAST_RATIO = 21;
const MAX_ISSUES_COUNT = 16;
const MAX_DE_SCORE_BPS = 10_000;

export const DesignAxisSchema = z.enum([
  "INFORMATION_DENSITY",
  "NAVIGATION_TOPOLOGY",
  "VISUAL_METAPHOR",
  "INTERACTION_RHYTHM",
]);
export type DesignAxis = z.infer<typeof DesignAxisSchema>;

export const CreativeLaneSchema = z.enum([
  "MONUMENTAL_CLARITY",
  "LIVING_GENUI",
  "KINETIC_CHOREOGRAPHY",
  "WILDCARD_MOONSHOT",
]);
export type CreativeLane = z.infer<typeof CreativeLaneSchema>;

export const BriefAnchorContractSchema = z
  .object({
    primaryGoal: z.string().min(MIN_GOAL_LEN).max(MAX_GOAL_LEN),
    requiredEntities: z.array(z.string().max(MAX_TOKEN_LEN)).min(1).max(MAX_ENTITIES_COUNT),
    forbiddenDriftTokens: z.array(z.string().max(MAX_TOKEN_LEN)).max(MAX_ENTITIES_COUNT).default([]),
  })
  .strict();
export type BriefAnchorContract = z.infer<typeof BriefAnchorContractSchema>;

export const InteractiveControlDefectSchema = z
  .object({
    selector: z.string().max(MAX_SELECTOR_LEN),
    controlKind: z.string().max(MAX_CONTROL_KIND_LEN),
    code: z.enum([
      "DEAD_INTERACTIVE_CONTROL",
      "UNPAIRED_TARGET",
      "MISSING_REDUCED_MOTION_A11Y",
    ]),
    remediationHint: z.string().max(MAX_GOAL_LEN),
  })
  .strict();
export type InteractiveControlDefect = z.infer<typeof InteractiveControlDefectSchema>;

export const InteractiveQcSummarySchema = z
  .object({
    linterPassed: z.boolean(),
    probeStatus: z.enum(["PASSED", "FAILED_DEAD_CONTROL", "UNVERIFIED_NO_BROWSER"]),
    controlsProbed: z.number().int().min(0).max(MAX_CONTROLS_PROBED),
    reducedMotionChecked: z.boolean().optional(),
    navigationIntercepted: z.boolean().optional(),
    timedOut: z.boolean().optional(),
    elapsedMs: z.number().int().min(0).optional(),
    defects: z.array(InteractiveControlDefectSchema).max(MAX_DEFECTS_COUNT),
  })
  .strict();
export type InteractiveQcSummary = z.infer<typeof InteractiveQcSummarySchema>;

// ---------------------------------------------------------------------------
// POST /api/v1/tournament/start
// ---------------------------------------------------------------------------
export const VariantBranchOverrideSchema = z
  .object({
    axis: DesignAxisSchema,
    initialHtml: z.string().max(MAX_HTML_BYTES).optional(),
    rerollHtmls: z.array(z.string().max(MAX_HTML_BYTES)).max(2).optional(),
    simulatedLatencyMs: z.number().int().min(0).max(MAX_SIMULATED_LATENCY_MS).optional(),
  })
  .strict();

export const StartTournamentRequestSchema = z
  .object({
    projectId: z.string().trim().min(1).max(MAX_ID_LEN),
    prompt: z.string().trim().min(1).max(MAX_PROMPT_LEN),
    axes: z.array(DesignAxisSchema).min(2).max(MAX_AXES_COUNT).optional(),
    budgetMs: z.number().int().min(MIN_BUDGET_MS).max(MAX_BUDGET_MS).optional(),
    branchOverrides: z.array(VariantBranchOverrideSchema).max(MAX_AXES_COUNT).optional(),
    rubricCriteria: z
      .array(z.string().trim().min(1).max(MAX_RUBRIC_CRITERION_LEN))
      .max(MAX_RUBRIC_CRITERIA)
      .optional(),
    modelId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    reasoningEffort: z.string().trim().min(1).max(MAX_REASONING_EFFORT_LEN).optional(),
    genuiLevelTarget: GenuiInteractivityLevelSchema.optional(),
    includeDiagramPack: z.boolean().optional(),
    axisGenuiDirective: z.string().trim().min(1).max(MAX_DIRECTIVE_LEN).optional(),
    briefAnchor: BriefAnchorContractSchema.optional(),
  })
  .strict();
export type StartTournamentRequest = z.infer<typeof StartTournamentRequestSchema>;

export const VariantQcAuditSchema = z
  .object({
    score: z.number().int().min(0).max(MAX_SCORE_PCT),
    contrastPassed: z.boolean(),
    responsivePassed: z.boolean(),
    semanticTokensPassed: z.boolean(),
    verifierRounds: z.number().int().min(1).max(MAX_VERIFIER_ROUNDS),
    repaired: z.boolean(),
    minContrastRatio: z.number().min(0).max(MAX_CONTRAST_RATIO),
    issues: z.array(z.string()).max(MAX_ISSUES_COUNT),
  })
  .strict();
export type VariantQcAudit = z.infer<typeof VariantQcAuditSchema>;

export const GeneratedVariantSchema = z
  .object({
    id: SafeTournamentIdSchema,
    displayLabel: z.string().min(1).max(MAX_TOKEN_LEN),
    axis: DesignAxisSchema,
    axisProfile: z.string().min(1),
    leasedPath: z.string().min(1),
    html: z.string().min(1),
    artifactSha256: z.string().regex(TOURNAMENT_SHA256_HEX_RE),
    astSimilarity: z.number().min(0).max(1),
    cloneDistancePassed: z.boolean(),
    lowDiversityWarning: z.boolean(),
    rerollAttempts: z.number().int().min(0).max(2),
    rubricVerdict: z.string().min(1),
    rubricWins: z.number().int().min(0),
    deScoreBps: z.number().int().min(0).max(MAX_DE_SCORE_BPS),
    elapsedMs: z.number().int().min(0),
    archived: z.boolean(),
    qcAudit: VariantQcAuditSchema.optional(),
    creativeLane: CreativeLaneSchema.optional(),
    briefAnchorPassed: z.boolean().optional(),
    generationSource: z.string().optional(),
  })
  .strict();
export type GeneratedVariant = z.infer<typeof GeneratedVariantSchema>;

export const RubricPairwiseOutcomeSchema = z
  .object({
    winnerId: z.string().min(1),
    winnerLabel: z.string().min(1),
    forwardWinnerId: z.string().min(1),
    swappedWinnerId: z.string().min(1),
    swapConsistent: z.boolean(),
    tieBreakApplied: z.boolean(),
    tieBreakReason: z.string().nullable().optional(),
  })
  .strict();

export const PairwiseBlindComparisonSchema = z
  .object({
    variantAId: z.string().min(1),
    variantALabel: z.string().min(1),
    variantBId: z.string().min(1),
    variantBLabel: z.string().min(1),
    outcome: RubricPairwiseOutcomeSchema,
  })
  .strict();

export const BlindRubricSummarySchema = z
  .object({
    recommendedVariantId: z.string().min(1),
    recommendedDisplayLabel: z.string().min(1),
    allPairsSwapConsistent: z.boolean(),
    pairwiseComparisons: z.array(PairwiseBlindComparisonSchema),
  })
  .strict();
export type BlindRubricSummary = z.infer<typeof BlindRubricSummarySchema>;

export const StartTournamentDataSchema = z
  .object({
    runId: SafeTournamentIdSchema,
    projectId: z.string().min(1),
    prompt: z.string().min(1),
    axes: z.array(DesignAxisSchema).min(2).max(MAX_AXES_COUNT),
    generationEpoch: z.number().int().min(1),
    budgetMs: z.number().int().min(1),
    elapsedMs: z.number().int().min(0),
    degradedMinVariants: z.boolean(),
    timedOutAxes: z.array(DesignAxisSchema),
    lowDiversityWarning: z.boolean(),
    variants: z.array(GeneratedVariantSchema).min(2).max(MAX_AXES_COUNT),
    rubricSummary: BlindRubricSummarySchema,
    generationMode: z.enum(["live_llm", "offline_structural", "hybrid"]).optional(),
    genuiLevelTarget: GenuiInteractivityLevelSchema.optional(),
    includeDiagramPack: z.boolean().optional(),
    axisGenuiDirective: z.string().optional(),
    createdAt: z.number().int(),
  })
  .strict();
export type StartTournamentData = z.infer<typeof StartTournamentDataSchema>;

export const StartTournamentResponseSchema = z
  .object({
    ok: z.literal(true),
    data: StartTournamentDataSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type StartTournamentResponse = z.infer<typeof StartTournamentResponseSchema>;
