// @story 16.4
// @implements AC-01, AC-02, AC-03 (3-Tier External Tool Governance & User Lesson Library Zod Contracts)
import { z } from "zod";

const MAX_SLUG_LEN = 128;
const MAX_TITLE_LEN = 512;
const MAX_DESC_LEN = 160;
const MAX_STAGE_LEN = 96;
const MAX_TOKEN_ESTIMATE = 16000;
const MAX_REL_PATH_LEN = 240;
const SHA256_LEN = 64;
const MAX_BINARY_LEN = 64;
const MAX_VERSION_LEN = 32;
const MAX_FALLBACK_LABEL_LEN = 256;
const MAX_MARKDOWN_LEN = 65_536;

export const GovernanceTierSchema = z.enum([
  "CORE_FORGE_ABSORBED",
  "EXTERNAL_CLI_PEER",
  "OPT_IN_SPECIALIST",
]);

export const ExternalPeerHealthSchema = z.object({
  cliBinary: z.string().min(1).max(MAX_BINARY_LEN),
  versionPin: z.string().max(MAX_VERSION_LEN),
  status: z.enum(["available", "missing"]).optional().default("missing"),
  available: z.boolean(),
  fallbackActive: z.boolean(),
  fallbackLabel: z.string().max(MAX_FALLBACK_LABEL_LEN).optional(),
  airgapped: z.boolean().optional().default(false),
});

export const CraftLessonSummarySchema = z.object({
  id: z.string().min(1).max(MAX_SLUG_LEN).optional(),
  slug: z.string().min(1).max(MAX_SLUG_LEN),
  title: z.string().min(1).max(MAX_TITLE_LEN),
  description: z.string().max(MAX_DESC_LEN),
  summary: z.string().max(MAX_DESC_LEN).optional(),
  stageAffinity: z.string().max(MAX_STAGE_LEN),
  tokenCostEstimate: z.number().int().min(0).max(MAX_TOKEN_ESTIMATE),
  userGuideVisible: z.boolean().default(true),
  relPath: z.string().max(MAX_REL_PATH_LEN),
  path: z.string().max(MAX_REL_PATH_LEN).optional(),
});

export const CraftLessonsResponseSchema = z.object({
  lessons: z.array(CraftLessonSummarySchema),
  tier1IndexSha256: z.string().length(SHA256_LEN),
});

export const CraftLessonsEnvelopeSchema = z.object({
  ok: z.literal(true),
  data: CraftLessonsResponseSchema,
  requestId: z.string().min(1),
});

export const CraftLessonDetailSchema = z.object({
  lesson: CraftLessonSummarySchema,
  markdown: z.string().max(MAX_MARKDOWN_LEN),
  tier1IndexSha256: z.string().length(SHA256_LEN),
});

export const CraftLessonDetailEnvelopeSchema = z.object({
  ok: z.literal(true),
  data: CraftLessonDetailSchema,
  requestId: z.string().min(1),
});

export type GovernanceTier = z.infer<typeof GovernanceTierSchema>;
export type ExternalPeerHealth = z.infer<typeof ExternalPeerHealthSchema>;
export type CraftLessonSummary = z.infer<typeof CraftLessonSummarySchema>;
export type CraftLessonsResponse = z.infer<typeof CraftLessonsResponseSchema>;
export type CraftLessonsEnvelope = z.infer<typeof CraftLessonsEnvelopeSchema>;
export type CraftLessonDetail = z.infer<typeof CraftLessonDetailSchema>;
export type CraftLessonDetailEnvelope = z.infer<typeof CraftLessonDetailEnvelopeSchema>;
