// @story 08.7, 16.4
// @implements AC-01, AC-03, AC-04 (Boundary Zod Contracts for UnifiedSkillCatalog, Dynamic Model Registry & Bridge 1 Studio Corrections)
import { z } from "zod";
import { ExternalPeerHealthSchema, GovernanceTierSchema } from "./plugin-center";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const SIGNATURE_KEY_RE = /^[a-z0-9:_-]+$/;
const SAFE_ZERO_PII_TOKEN_RE = /^[a-z0-9:_-]+$/;
const MAX_CLI_BINARY_LEN = 64;
const MAX_VERSION_PIN_LEN = 32;
const MAX_PEER_PURPOSE_LEN = 1024;
const MAX_PEER_FALLBACK_LEN = 512;

export const SkillSourceBucketSchema = z.enum([
  "design_craft",
  "host_skills",
  "upstream_verbatim",
  "sqlite_plugin",
  "learn_card",
  "user_skill",
  "user_material",
]);
export type SkillSourceBucket = z.infer<typeof SkillSourceBucketSchema>;

export const UnifiedSkillEntrySchema = z.object({
  skillId: z.string().min(1).max(128),
  name: z.string().min(1).max(128),
  version: z.string().min(1).max(32),
  bucket: SkillSourceBucketSchema,
  category: z.string().max(128).nullable().optional(),
  namespace: z.string().max(128).nullable().optional(),
  hostCssVars: z.array(z.string().max(128)).optional(),
  description: z.string().min(1).max(1024),
  tags: z.array(z.string().min(1).max(64)).max(32),
  referencePaths: z.array(z.string().min(1).max(512)).max(64),
  tier1TokenEstimate: z.number().int().min(0).max(500),
  contentSha256: z.string().regex(SHA256_HEX_RE),
});
export type UnifiedSkillEntry = z.infer<typeof UnifiedSkillEntrySchema>;

export const OptionalPeerCatalogMetaSchema = z.object({
  packId: z.string().min(1).max(128),
  kind: z.string().min(1).max(64),
  governanceTier: GovernanceTierSchema.optional().default("CORE_FORGE_ABSORBED"),
  active: z.boolean(),
  jitInjected: z.boolean(),
  defaultOptIn: z.boolean().optional().default(false),
  optInEnabled: z.boolean().optional().default(false),
  localPath: z.string().nullable().optional(),
  cliBinary: z.string().min(1).max(MAX_CLI_BINARY_LEN).nullable().optional(),
  versionPin: z.string().max(MAX_VERSION_PIN_LEN).nullable().optional(),
  peerStatus: ExternalPeerHealthSchema.nullable().optional(),
  purpose: z.string().max(MAX_PEER_PURPOSE_LEN).nullable().optional(),
  fallback: z.string().max(MAX_PEER_FALLBACK_LEN).nullable().optional(),
  triggers: z.array(z.string()).optional().default([]),
  negativeKeywords: z.array(z.string()).optional().default([]),
  skillSha256: z.string().nullable().optional(),
  jitTokenEstimate: z.number().int().nonnegative().nullable().optional(),
  hostCssVars: z.array(z.string().max(128)).optional(),
});
export type OptionalPeerCatalogMeta = z.infer<typeof OptionalPeerCatalogMetaSchema>;

export const SkillCatalogResponseSchema = z.object({
  catalogSha256: z.string().regex(SHA256_HEX_RE),
  tier1IndexSha256: z.string().regex(SHA256_HEX_RE),
  totalSkills: z.number().int().min(0),
  bucketCounts: z.record(SkillSourceBucketSchema, z.number().int().min(0)),
  skills: z.array(UnifiedSkillEntrySchema),
  warnings: z.array(z.string()).default([]),
  optionalPeers: z.array(OptionalPeerCatalogMetaSchema).optional().default([]),
});
export type SkillCatalogResponse = z.infer<typeof SkillCatalogResponseSchema>;

export const SkillCatalogEnvelopeSchema = z.object({
  ok: z.literal(true),
  data: SkillCatalogResponseSchema,
  requestId: z.string().min(1),
});
export type SkillCatalogEnvelope = z.infer<typeof SkillCatalogEnvelopeSchema>;

export const ModelRegistryEntrySchema = z.object({
  id: z.string().min(1).max(128),
  providerId: z.string().min(1).max(32),
  modelId: z.string().min(1).max(128),
  displayName: z.string().min(1).max(128),
  tier: z.enum(["tier1_frontier", "tier2_fast", "tier3_local"]),
  contextWindow: z.number().int().min(4096).max(2_000_000),
  supportsPromptCache: z.boolean(),
  cacheStrategy: z.enum([
    "anthropic_ephemeral",
    "gemini_cached_content",
    "openai_cache_key",
    "none",
  ]),
  isDefaultForProvider: z.boolean(),
  enabled: z.boolean(),
  supportsThinking: z.boolean().optional().default(false),
  supportedEfforts: z.array(z.string()).optional().default([]),
  defaultEffort: z.string().nullable().optional(),
});
export type ModelRegistryEntry = z.infer<typeof ModelRegistryEntrySchema>;

export const ModelsRegistryResponseSchema = z.object({
  models: z.array(ModelRegistryEntrySchema),
});
export type ModelsRegistryResponse = z.infer<typeof ModelsRegistryResponseSchema>;

export const ModelsRegistryEnvelopeSchema = z.object({
  ok: z.literal(true),
  data: ModelsRegistryResponseSchema,
  requestId: z.string().min(1),
});
export type ModelsRegistryEnvelope = z.infer<typeof ModelsRegistryEnvelopeSchema>;

export const ModelVisibilityUpdateItemSchema = z.object({
  providerId: z.string().min(1).max(32),
  modelId: z.string().min(1).max(128),
  displayName: z.string().min(1).max(128).optional(),
  enabled: z.boolean(),
});
export type ModelVisibilityUpdateItem = z.infer<typeof ModelVisibilityUpdateItemSchema>;

export const UpdateModelsVisibilityRequestSchema = z
  .object({
    updates: z.array(ModelVisibilityUpdateItemSchema).min(1).max(256),
  })
  .strict();
export type UpdateModelsVisibilityRequest = z.infer<typeof UpdateModelsVisibilityRequestSchema>;

export const StudioCorrectionKindSchema = z.enum([
  "chart_type_override",
  "qa_autofix_click",
  "palette_contrast_fix",
  "density_mode_override",
  "callout_placement_fix",
]);
export type StudioCorrectionKind = z.infer<typeof StudioCorrectionKindSchema>;

export const RecordStudioCorrectionRequestSchema = z
  .object({
    projectId: z.string().min(1).max(128),
    correctionKind: StudioCorrectionKindSchema,
    signatureKey: z.string().min(3).max(160).regex(SIGNATURE_KEY_RE),
    fromValue: z.string().min(1).max(64).regex(SAFE_ZERO_PII_TOKEN_RE).optional(),
    toValue: z.string().min(1).max(64).regex(SAFE_ZERO_PII_TOKEN_RE).optional(),
    skillId: z.string().min(1).max(128).regex(SAFE_ZERO_PII_TOKEN_RE).optional(),
  })
  .strict();
export type RecordStudioCorrectionRequest = z.infer<typeof RecordStudioCorrectionRequestSchema>;

export const RecordStudioCorrectionResponseSchema = z.object({
  signatureKey: z.string(),
  hitCount: z.number().int().min(0),
  escalatedToLedger: z.boolean(),
  ledgerEntryId: z.string().nullable(),
  optOutSkipped: z.boolean().default(false),
});
export type RecordStudioCorrectionResponse = z.infer<typeof RecordStudioCorrectionResponseSchema>;

export const RecordStudioCorrectionEnvelopeSchema = z.object({
  ok: z.literal(true),
  data: RecordStudioCorrectionResponseSchema,
  requestId: z.string().min(1),
});
export type RecordStudioCorrectionEnvelope = z.infer<typeof RecordStudioCorrectionEnvelopeSchema>;

export const AiHarnessErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    field: z.string().optional(),
    requestId: z.string().optional(),
  }),
});
export type AiHarnessErrorEnvelope = z.infer<typeof AiHarnessErrorEnvelopeSchema>;
