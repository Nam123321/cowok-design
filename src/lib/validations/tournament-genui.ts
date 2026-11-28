// @story 15.1
// @implements AC-01, AC-02, AC-04, AC-05 (GenUI Spectrum, Optional Peer JIT Manifest & Cache-Parity Zod Contracts)
import { z } from "zod";
import {
  SkillSourceBucketSchema,
  UnifiedSkillEntrySchema,
} from "./ai-harness";

const SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;

export const GenuiInteractivityLevelSchema = z.enum([
  "level_0_static_visual_proof",
  "level_1_controlled_micro_demo",
  "level_2_interactive_sandbox",
  "level_3_adaptive_workbench",
]);
export type GenuiInteractivityLevel = z.infer<typeof GenuiInteractivityLevelSchema>;

export const TournamentGenuiStartExtensionSchema = z
  .object({
    genuiLevelTarget: GenuiInteractivityLevelSchema.optional(),
    includeDiagramPack: z.boolean().default(false),
    axisGenuiDirective: z.string().trim().min(1).max(480).optional(),
  })
  .strict();
export type TournamentGenuiStartExtension = z.infer<typeof TournamentGenuiStartExtensionSchema>;

export const OptionalPeerManifestSchema = z
  .object({
    id: z.string().min(2).max(64),
    kind: z
      .enum(["upstream-git", "upstream-github-mcp", "upstream-github-skill", "local-jit-pack"])
      .default("upstream-git"),
    repoUrl: z.string().url().nullable().optional(),
    localPath: z.string().max(240).optional(),
    installHint: z.string().max(320).optional(),
    commitSha: z.string().regex(/^[a-fA-F0-9]{7,64}$/).optional(),
    licenseSpdx: z.string().min(1).max(64).optional(),
    cronSchedule: z.string().min(1).max(64).optional(),
    triggers: z.array(z.string().max(48)).max(40).default([]),
    negativeKeywords: z.array(z.string().max(48)).max(40).default([]),
    defaultOptIn: z.boolean().default(false),
    purpose: z.string().max(500).optional(),
    fallback: z.string().max(240).optional(),
  })
  .strict();
export type OptionalPeerManifest = z.infer<typeof OptionalPeerManifestSchema>;

export const OptionalPeerCatalogMetaSchema = z
  .object({
    packId: z.string().min(2).max(64),
    kind: z.string().min(1).max(64),
    active: z.boolean(),
    jitInjected: z.boolean(),
    defaultOptIn: z.boolean().default(false),
    localPath: z.string().max(240).optional(),
    triggers: z.array(z.string().max(48)).max(40).default([]),
    negativeKeywords: z.array(z.string().max(48)).max(40).default([]),
    skillSha256: z.string().regex(SHA256_HEX_RE).optional(),
    jitTokenEstimate: z.number().int().min(0).max(24_000).optional(),
  })
  .strict();
export type OptionalPeerCatalogMeta = z.infer<typeof OptionalPeerCatalogMetaSchema>;

export const SkillCatalogCacheParitySchema = z
  .object({
    tier1IndexSha256: z.string().regex(SHA256_HEX_RE),
    activeOptionalPeers: z.array(z.string().max(64)).max(32),
    jitZone2TokenEstimate: z.number().int().min(0).max(24_000),
  })
  .strict();
export type SkillCatalogCacheParity = z.infer<typeof SkillCatalogCacheParitySchema>;

export const SkillsCatalogDataSchema = z
  .object({
    catalogSha256: z.string().regex(SHA256_HEX_RE),
    tier1IndexSha256: z.string().regex(SHA256_HEX_RE),
    totalSkills: z.number().int().min(0),
    bucketCounts: z.record(SkillSourceBucketSchema, z.number().int().min(0)),
    skills: z.array(UnifiedSkillEntrySchema),
    warnings: z.array(z.string()).default([]),
    optionalPeers: z.array(OptionalPeerCatalogMetaSchema).default([]),
  })
  .strict();
export type SkillsCatalogData = z.infer<typeof SkillsCatalogDataSchema>;

export const SkillsCatalogResponseSchema = z
  .object({
    ok: z.literal(true),
    data: SkillsCatalogDataSchema,
    requestId: z.string().min(1),
  })
  .strict();
export type SkillsCatalogResponse = z.infer<typeof SkillsCatalogResponseSchema>;
