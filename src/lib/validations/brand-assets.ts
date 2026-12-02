// @story 17.3
// @implements AC-02, AC-03, AC-04 (Zod Contracts for Brand Binary Ingest, Spec-Compiled Dynamic Constraints R31..R36 & Design Exception Waivers)
import { z } from "zod";

const MAX_PROJECT_ID_LEN = 128;
const MAX_SLOT_LEN = 96;
const MAX_MODE_ID_LEN = 64;
const MAX_MODE_LABEL_LEN = 120;
const MAX_SUMMARY_LEN = 1000;
const MAX_NOTE_LEN = 2000;
const MAX_SHA256_LEN = 64;
const MIN_SHA256_LEN = 8;
const MAX_MODES_COUNT = 32;
const MAX_EXEMPTED_RULES = 6;
const CONTRAST_BPS_DIVISOR = 100;

export const ProvenanceStatusSchema = z.enum(["CONFIRMED", "INFERRED", "MISSING"]);
export type ProvenanceStatus = z.infer<typeof ProvenanceStatusSchema>;

export const EffectiveSeveritySchema = z.enum(["BLOCKER", "WARN", "INFO"]);
export type EffectiveSeverity = z.infer<typeof EffectiveSeveritySchema>;

export const SpecRuleCodeSchema = z.enum(["R31", "R32", "R33", "R34", "R35", "R36"]);
export type SpecRuleCode = z.infer<typeof SpecRuleCodeSchema>;

export const WaiverStatusSchema = z.enum(["ACTIVE", "REVOKED_BY_REVERT", "SUPERSEDED"]);
export type WaiverStatus = z.infer<typeof WaiverStatusSchema>;

export const SpecQcRuleStatusSchema = z.enum([
  "PASS",
  "FAIL",
  "WARN",
  "INFO",
  "PASS_WITH_USER_WAIVER",
]);
export type SpecQcRuleStatus = z.infer<typeof SpecQcRuleStatusSchema>;

export const DeclaredDisplayModeSchema = z.object({
  id: z.string().trim().min(1).max(MAX_MODE_ID_LEN),
  label: z.string().trim().min(1).max(MAX_MODE_LABEL_LEN),
  surfaceRole: z.string().max(MAX_SLOT_LEN).optional(),
  contrastFloor: z.number().positive().optional(),
});
export type DeclaredDisplayMode = z.infer<typeof DeclaredDisplayModeSchema>;

const RustDeclaredDisplayModeSchema = z
  .object({
    modeId: z.string().trim().min(1).max(MAX_MODE_ID_LEN),
    label: z.string().trim().max(MAX_MODE_LABEL_LEN).optional(),
    surfaceToken: z.string().max(MAX_SLOT_LEN).nullable().optional(),
    textToken: z.string().max(MAX_SLOT_LEN).nullable().optional(),
    contrastFloorBps: z.number().int().positive().optional(),
    provenance: ProvenanceStatusSchema.optional(),
  })
  .transform((mode): DeclaredDisplayMode => ({
    id: mode.modeId,
    label: mode.label && mode.label.length > 0 ? mode.label : mode.modeId,
    surfaceRole: mode.surfaceToken ?? undefined,
    contrastFloor: mode.contrastFloorBps ? mode.contrastFloorBps / CONTRAST_BPS_DIVISOR : undefined,
  }));

const DeclaredDisplayModeWireSchema = z.union([
  DeclaredDisplayModeSchema,
  RustDeclaredDisplayModeSchema,
  z
    .string()
    .trim()
    .min(1)
    .max(MAX_MODE_ID_LEN)
    .transform((mode): DeclaredDisplayMode => ({ id: mode, label: mode })),
]);

export const BrandAssetRecordSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().default("default"),
  projectId: z.string().min(1).max(MAX_PROJECT_ID_LEN),
  assetSlot: z.string().min(1).max(MAX_SLOT_LEN),
  displayModeId: z.string().min(1).max(MAX_MODE_ID_LEN),
  relativePath: z.string().min(1),
  mimeType: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  sha256Hex: z.string().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN),
  provenanceStatus: ProvenanceStatusSchema.default("CONFIRMED"),
  constraintsJson: z.string().default("{}"),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type BrandAssetRecord = z.infer<typeof BrandAssetRecordSchema>;

export interface MissingAssetPrompt {
  assetSlot: string;
  displayModeId: string;
  prompt: string;
  suggestedQuestion?: string;
  reason?: string;
  recommendedFormats: string[];
  required: boolean;
}

export const MissingAssetPromptSchema = z
  .object({
    assetSlot: z.string().min(1).max(MAX_SLOT_LEN),
    displayModeId: z.string().min(1).max(MAX_MODE_ID_LEN),
    prompt: z.string().min(1).max(MAX_SUMMARY_LEN).optional(),
    suggestedQuestion: z.string().min(1).max(MAX_SUMMARY_LEN).optional(),
    reason: z.string().min(1).max(MAX_SUMMARY_LEN).optional(),
    recommendedFormats: z.array(z.string().min(1)).default(["svg", "png", "webp", "pdf"]),
    required: z.boolean().default(true),
  })
  .refine((item) => Boolean(item.prompt || item.suggestedQuestion || item.reason), {
    message: "MissingAssetPrompt requires prompt, suggestedQuestion, or reason",
  })
  .transform((item): MissingAssetPrompt => ({
    assetSlot: item.assetSlot,
    displayModeId: item.displayModeId,
    prompt: item.prompt ?? item.suggestedQuestion ?? item.reason ?? "",
    ...(item.suggestedQuestion !== undefined ? { suggestedQuestion: item.suggestedQuestion } : {}),
    ...(item.reason !== undefined ? { reason: item.reason } : {}),
    recommendedFormats: item.recommendedFormats,
    required: item.required,
  }));

export interface BrandAssetIngestResponse {
  asset: BrandAssetRecord;
  declaredModes: DeclaredDisplayMode[];
  assetMatrix?: BrandAssetRecord[];
  missingAssetPrompts: MissingAssetPrompt[];
  syncedSpecKeys: string[];
  syncedSpecs?: string[];
}

export const BrandAssetIngestResponseSchema = z
  .object({
    asset: BrandAssetRecordSchema,
    declaredModes: z.array(DeclaredDisplayModeWireSchema).min(1).max(MAX_MODES_COUNT),
    assetMatrix: z.array(BrandAssetRecordSchema).optional(),
    missingAssetPrompts: z.array(MissingAssetPromptSchema).default([]),
    syncedSpecKeys: z.array(z.string().min(1)).optional(),
    syncedSpecs: z.array(z.string().min(1)).optional(),
  })
  .transform((data): BrandAssetIngestResponse => ({
    asset: data.asset,
    declaredModes: data.declaredModes,
    ...(data.assetMatrix !== undefined ? { assetMatrix: data.assetMatrix } : {}),
    missingAssetPrompts: data.missingAssetPrompts,
    syncedSpecKeys:
      data.syncedSpecKeys ?? data.syncedSpecs ?? ["02_BRAND_IDENTITY.md", "04_DESIGN_TOKENS.md"],
    ...(data.syncedSpecs !== undefined ? { syncedSpecs: data.syncedSpecs } : {}),
  }));

export const CompiledSpecRuleSchema = z.object({
  id: z.string().min(1).optional(),
  ruleCode: SpecRuleCodeSchema,
  sourceSpecKey: z.string().min(1),
  sourceSpecSha256: z.string().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN),
  provenanceStatus: ProvenanceStatusSchema,
  effectiveSeverity: EffectiveSeveritySchema,
  precedenceTier: z.string().min(1).optional(),
  summary: z.string().max(MAX_SUMMARY_LEN).optional(),
  compiledContractJson: z.string().default("{}"),
  compiledAt: z.number().int().nonnegative().optional(),
});
export type CompiledSpecRule = z.infer<typeof CompiledSpecRuleSchema>;

export const CompiledProjectSpecContractSchema = z.object({
  tenantId: z.string().optional(),
  projectId: z.string().min(1).max(MAX_PROJECT_ID_LEN),
  declaredModes: z.array(DeclaredDisplayModeWireSchema).default([]),
  activeWaiversSha256: z.string().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN).optional(),
  requiredViewStates: z.array(z.string()).default([]),
  targetPersonas: z.array(z.string()).default([]),
  rules: z.array(CompiledSpecRuleSchema).default([]),
  compiledAt: z.number().int().nonnegative().default(0),
});
export type CompiledProjectSpecContract = z.infer<typeof CompiledProjectSpecContractSchema>;

export const CompileSpecConstraintsResponseSchema = z
  .object({
    projectId: z.string().min(1).max(MAX_PROJECT_ID_LEN).optional(),
    contract: CompiledProjectSpecContractSchema.optional(),
    constraintsJson: z.string().optional(),
    declaredModes: z.array(DeclaredDisplayModeWireSchema).max(MAX_MODES_COUNT).optional(),
    activeWaiversSha256: z.string().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN),
    rulesCompiledCount: z.number().int().nonnegative().optional(),
    compiledRules: z.array(CompiledSpecRuleSchema).optional(),
    compiledAt: z.number().int().nonnegative().optional(),
  })
  .refine((data) => Boolean(data.projectId || data.contract?.projectId), {
    message: "CompileSpecConstraintsResponse requires projectId or contract.projectId",
  })
  .transform((data) => {
    const contractModes = data.contract?.declaredModes ?? [];
    const topModes = data.declaredModes ?? [];
    const declaredModes = contractModes.length > 0 ? contractModes : topModes;
    const compiledRules = data.compiledRules ?? data.contract?.rules ?? [];
    return {
      projectId: data.projectId ?? data.contract?.projectId ?? "",
      contract: data.contract,
      constraintsJson: data.constraintsJson,
      declaredModes,
      activeWaiversSha256: data.activeWaiversSha256,
      rulesCompiledCount: data.rulesCompiledCount ?? compiledRules.length,
      compiledRules,
      compiledAt: data.compiledAt ?? data.contract?.compiledAt ?? 0,
    };
  });
export type CompileSpecConstraintsResponse = z.infer<
  typeof CompileSpecConstraintsResponseSchema
>;

export const CreateDesignWaiverRequestSchema = z.object({
  screenId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN),
  elementFfId: z.string().trim().min(1).max(MAX_PROJECT_ID_LEN),
  exemptedRuleCodes: z.array(SpecRuleCodeSchema).min(1).max(MAX_EXEMPTED_RULES),
  conflictSummary: z.string().trim().min(1).max(MAX_SUMMARY_LEN),
  userNote: z.string().max(MAX_NOTE_LEN).default(""),
  patchSha256: z.string().trim().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN),
  snapshotId: z.string().nullable().optional(),
});
export type CreateDesignWaiverRequest = z.input<typeof CreateDesignWaiverRequestSchema>;

export const DesignExceptionWaiverSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().default("default"),
  projectId: z.string().min(1).max(MAX_PROJECT_ID_LEN),
  screenId: z.string().min(1).max(MAX_PROJECT_ID_LEN),
  elementFfId: z.string().min(1).max(MAX_PROJECT_ID_LEN),
  exemptedRuleCodes: z.array(SpecRuleCodeSchema),
  conflictSummary: z.string().min(1).max(MAX_SUMMARY_LEN),
  userNote: z.string().default(""),
  patchSha256: z.string().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN),
  snapshotId: z.string().nullable().optional(),
  status: WaiverStatusSchema,
  createdBy: z.string().default("human"),
  createdAt: z.number().int().nonnegative(),
});
export type DesignExceptionWaiver = z.infer<typeof DesignExceptionWaiverSchema>;

export const CreateDesignWaiverResponseSchema = z.object({
  waiver: DesignExceptionWaiverSchema,
  activeWaiversSha256: z.string().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN).optional(),
  syncedSpecKey: z.string().min(1).optional(),
});
export type CreateDesignWaiverResponse = z.infer<typeof CreateDesignWaiverResponseSchema>;

export const ListDesignWaiversResponseSchema = z.object({
  projectId: z.string().min(1).max(MAX_PROJECT_ID_LEN),
  activeWaiversSha256: z.string().min(MIN_SHA256_LEN).max(MAX_SHA256_LEN).optional(),
  waivers: z.array(DesignExceptionWaiverSchema),
  totalCount: z.number().int().nonnegative().optional(),
});
export type ListDesignWaiversResponse = z.infer<typeof ListDesignWaiversResponseSchema>;

export const SpecQcRuleEvaluationSchema = z.object({
  ruleCode: SpecRuleCodeSchema,
  sourceSpecKey: z.string().min(1),
  modeId: z.string().min(1),
  provenanceStatus: ProvenanceStatusSchema,
  effectiveSeverity: EffectiveSeveritySchema,
  status: SpecQcRuleStatusSchema,
  message: z.string().min(1),
  waiverId: z.string().nullable().optional(),
  auditTrailPath: z.string().nullable().optional(),
});
export type SpecQcRuleEvaluation = z.infer<typeof SpecQcRuleEvaluationSchema>;

export function resolveEffectiveSeverityForProvenance(
  provenance: ProvenanceStatus
): EffectiveSeverity {
  if (provenance === "CONFIRMED") return "BLOCKER";
  if (provenance === "INFERRED") return "WARN";
  return "INFO";
}
