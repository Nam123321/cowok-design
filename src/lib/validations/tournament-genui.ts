// @story 15.1
// @implements AC-01, AC-02, AC-04, AC-05 (GenUI Spectrum, Optional Peer JIT Manifest & Cache-Parity Zod Contracts)
import { z } from "zod";
import {
  type OptionalPeerCatalogMeta,
  OptionalPeerCatalogMetaSchema,
  type SkillCatalogEnvelope,
  SkillCatalogEnvelopeSchema,
  type SkillCatalogResponse,
  SkillCatalogResponseSchema,
} from "./ai-harness";
import { GovernanceTierSchema } from "./plugin-center";

const SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;
const MAX_DIRECTIVE_LEN = 480;
const MAX_PEER_ID_LEN = 64;
const MAX_LOCAL_PATH_LEN = 240;
const MAX_CLI_BINARY_LEN = 64;
const MAX_VERSION_PIN_LEN = 32;
const MAX_HEALTHCHECK_ARG_LEN = 64;
const MAX_HEALTHCHECK_ARGS = 16;
const MAX_INSTALL_HINT_LEN = 320;
const MAX_SHORT_META_LEN = 64;
const MAX_KEYWORD_LEN = 48;
const MAX_KEYWORDS_COUNT = 40;
const MAX_PURPOSE_LEN = 500;
const MAX_FALLBACK_LEN = 240;
const MAX_ACTIVE_PEERS = 32;
const MAX_JIT_TOKEN_ESTIMATE = 24_000;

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
    axisGenuiDirective: z.string().trim().min(1).max(MAX_DIRECTIVE_LEN).optional(),
  })
  .strict();
export type TournamentGenuiStartExtension = z.infer<typeof TournamentGenuiStartExtensionSchema>;

export const OptionalPeerManifestSchema = z
  .object({
    id: z.string().min(2).max(MAX_PEER_ID_LEN),
    kind: z
      .enum([
        "upstream-git",
        "upstream-github-mcp",
        "upstream-github-skill",
        "local-jit-pack",
        "external-cli-peer",
        "opt-in-specialist",
      ])
      .default("upstream-git"),
    governanceTier: GovernanceTierSchema.optional(),
    repoUrl: z.string().url().nullable().optional(),
    localPath: z.string().max(MAX_LOCAL_PATH_LEN).optional(),
    cliBinary: z.string().min(1).max(MAX_CLI_BINARY_LEN).optional(),
    versionPin: z.string().max(MAX_VERSION_PIN_LEN).optional(),
    healthcheckArgs: z.array(z.string().max(MAX_HEALTHCHECK_ARG_LEN)).max(MAX_HEALTHCHECK_ARGS).optional(),
    installHint: z.string().max(MAX_INSTALL_HINT_LEN).optional(),
    commitSha: z.string().regex(/^[a-fA-F0-9]{7,64}$/).optional(),
    licenseSpdx: z.string().min(1).max(MAX_SHORT_META_LEN).optional(),
    cronSchedule: z.string().min(1).max(MAX_SHORT_META_LEN).optional(),
    triggers: z.array(z.string().max(MAX_KEYWORD_LEN)).max(MAX_KEYWORDS_COUNT).default([]),
    negativeKeywords: z.array(z.string().max(MAX_KEYWORD_LEN)).max(MAX_KEYWORDS_COUNT).default([]),
    defaultOptIn: z.boolean().default(false),
    purpose: z.string().max(MAX_PURPOSE_LEN).optional(),
    fallback: z.string().max(MAX_FALLBACK_LEN).optional(),
  })
  .strict();
export type OptionalPeerManifest = z.infer<typeof OptionalPeerManifestSchema>;

export { OptionalPeerCatalogMetaSchema, type OptionalPeerCatalogMeta };

export const SkillCatalogCacheParitySchema = z
  .object({
    tier1IndexSha256: z.string().regex(SHA256_HEX_RE),
    activeOptionalPeers: z.array(z.string().max(MAX_PEER_ID_LEN)).max(MAX_ACTIVE_PEERS),
    jitZone2TokenEstimate: z.number().int().min(0).max(MAX_JIT_TOKEN_ESTIMATE),
  })
  .strict();
export type SkillCatalogCacheParity = z.infer<typeof SkillCatalogCacheParitySchema>;

export const SkillsCatalogDataSchema = SkillCatalogResponseSchema;
export type SkillsCatalogData = SkillCatalogResponse;

export const SkillsCatalogResponseSchema = SkillCatalogEnvelopeSchema;
export type SkillsCatalogResponse = SkillCatalogEnvelope;
