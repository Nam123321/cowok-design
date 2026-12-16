// @story 17.9
// @implements AC-01, AC-02 (2-Tier Living Spec Keys & Deliverable Capsules Zod Contracts)
import { z } from "zod";

const MAX_TITLE_LEN = 200;
const MAX_SLUG_LEN = 128;
const MAX_SUMMARY_LEN = 2000;
const MAX_MARKDOWN_LEN = 524_288;

export const DeliverableKindSchema = z.enum(["app", "website", "deck"]);
export type DeliverableKind = z.infer<typeof DeliverableKindSchema>;

export const SessionCreationModeSchema = z.enum([
  "new_clean",
  "new_carryover",
  "current_session",
]);
export type SessionCreationMode = z.infer<typeof SessionCreationModeSchema>;

export type ProjectSpecKey =
  | "PROJECT_CONTEXT"
  | "BRAND_IDENTITY"
  | "DESIGN_TOKENS"
  | "PATTERN_LIBRARY";

export type DeliverableSpecKey =
  | "BLUEPRINT"
  | "SURFACE_SPECS"
  | "DATA_CONTRACT"
  | "CRAFT_AND_INTERACTION"
  | "QA_AND_BINDING";

export const LEGACY_SPEC_KEY_ALIASES: Readonly<Record<string, ProjectSpecKey | DeliverableSpecKey>> = {
  "01_PRODUCT_BRIEF": "PROJECT_CONTEXT",
  "01_PRODUCT_BRIEF.md": "PROJECT_CONTEXT",
  "01-product-overview.md": "PROJECT_CONTEXT",
  "PROJECT_CONTEXT.md": "PROJECT_CONTEXT",
  PROJECT_CONTEXT: "PROJECT_CONTEXT",
  "02_BRAND_IDENTITY": "BRAND_IDENTITY",
  "02_BRAND_IDENTITY.md": "BRAND_IDENTITY",
  "09-data-and-copy.md": "BRAND_IDENTITY",
  "BRAND_IDENTITY.md": "BRAND_IDENTITY",
  BRAND_IDENTITY: "BRAND_IDENTITY",
  "04_DESIGN_TOKENS": "DESIGN_TOKENS",
  "04_DESIGN_TOKENS.md": "DESIGN_TOKENS",
  "04-architecture.md": "DESIGN_TOKENS",
  "DESIGN_TOKENS.md": "DESIGN_TOKENS",
  DESIGN_TOKENS: "DESIGN_TOKENS",
  "07_COMPONENT_REGISTRY": "PATTERN_LIBRARY",
  "07_COMPONENT_REGISTRY.md": "PATTERN_LIBRARY",
  "06-cross-dependencies.md": "PATTERN_LIBRARY",
  "PATTERN_LIBRARY.md": "PATTERN_LIBRARY",
  PATTERN_LIBRARY: "PATTERN_LIBRARY",
  "03_UX_FLOW": "BLUEPRINT",
  "03_UX_FLOW.md": "BLUEPRINT",
  "03-ui-ux-spec.md": "BLUEPRINT",
  "BLUEPRINT.md": "BLUEPRINT",
  BLUEPRINT: "BLUEPRINT",
  "05_SCREEN_SPECS": "SURFACE_SPECS",
  "05_SCREEN_SPECS.md": "SURFACE_SPECS",
  "05-epics-and-stories.md": "SURFACE_SPECS",
  "SURFACE_SPECS.md": "SURFACE_SPECS",
  SURFACE_SPECS: "SURFACE_SPECS",
  "06_DATA_CONTRACT": "DATA_CONTRACT",
  "06_DATA_CONTRACT.md": "DATA_CONTRACT",
  "02-database-spec.md": "DATA_CONTRACT",
  "DATA_CONTRACT.md": "DATA_CONTRACT",
  DATA_CONTRACT: "DATA_CONTRACT",
  "08_INTERACTION_STATES": "CRAFT_AND_INTERACTION",
  "08_INTERACTION_STATES.md": "CRAFT_AND_INTERACTION",
  "07-api-guidelines.md": "CRAFT_AND_INTERACTION",
  "CRAFT_AND_INTERACTION.md": "CRAFT_AND_INTERACTION",
  CRAFT_AND_INTERACTION: "CRAFT_AND_INTERACTION",
  "09_QA_ACCEPTANCE": "QA_AND_BINDING",
  "09_QA_ACCEPTANCE.md": "QA_AND_BINDING",
  "08-security-tenancy.md": "QA_AND_BINDING",
  "QA_AND_BINDING.md": "QA_AND_BINDING",
  QA_AND_BINDING: "QA_AND_BINDING",
};

const TIER_1_CANONICAL_KEYS: ReadonlySet<ProjectSpecKey> = new Set([
  "PROJECT_CONTEXT",
  "BRAND_IDENTITY",
  "DESIGN_TOKENS",
  "PATTERN_LIBRARY",
]);

/** Normalize legacy 01..09 or unnumbered filenames onto 2-Tier canonical keys. */
export function normalizeTwoTierSpecKey(rawKey: string): {
  tier: 1 | 2;
  canonicalKey: ProjectSpecKey | DeliverableSpecKey | string;
  filename: string;
} {
  const trimmed = rawKey.trim();
  const mapped = LEGACY_SPEC_KEY_ALIASES[trimmed] ?? LEGACY_SPEC_KEY_ALIASES[trimmed.replace(/\.md$/i, "")];
  if (mapped) {
    const tier = TIER_1_CANONICAL_KEYS.has(mapped as ProjectSpecKey) ? 1 : 2;
    return { tier, canonicalKey: mapped, filename: `${mapped}.md` };
  }
  const clean = trimmed.replace(/\.md$/i, "");
  return { tier: 2, canonicalKey: clean, filename: `${clean}.md` };
}

/** Unwrap `{ ok: true, data }` daemon envelopes prior to Zod schema parsing. */
export function unwrapOkDataEnvelope(raw: unknown): unknown {
  if (raw && typeof raw === "object" && "ok" in raw && "data" in raw) {
    const rec = raw as { ok?: unknown; data?: unknown };
    if (rec.ok === true && rec.data && typeof rec.data === "object") {
      return rec.data;
    }
  }
  return raw;
}

export const DeliverableCapsuleDtoSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  projectId: z.string().min(1),
  kind: DeliverableKindSchema,
  slug: z.string().min(1).max(MAX_SLUG_LEN),
  title: z.string().min(1).max(MAX_TITLE_LEN),
  audience: z.string().default(""),
  goal: z.string().default(""),
  htmlRelpath: z.string().min(1),
  blueprintRelpath: z.string().min(1),
  artifactManifestRelpath: z.string().default(""),
  deckId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  sourceAttachmentIds: z.array(z.string()).default([]),
  revision: z.number().int().nonnegative().default(1),
  createdAt: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int().nonnegative().default(0),
});
export type DeliverableCapsuleDto = z.infer<typeof DeliverableCapsuleDtoSchema>;

const DeliverableSpecDocumentDtoSchema = z.object({
  id: z.string().optional(),
  capsuleId: z.string().min(1),
  projectId: z.string().optional(),
  specKey: z.string().min(1),
  revision: z.number().int().nonnegative(),
  contentSha256: z.string().default(""),
  contentMarkdown: z.string().max(MAX_MARKDOWN_LEN),
  updatedAt: z.number().int().nonnegative().default(0),
});

export const ListDeliverablesResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    capsules: z.array(DeliverableCapsuleDtoSchema),
  })
);
export type ListDeliverablesResponse = z.infer<typeof ListDeliverablesResponseSchema>;

export const CreateDeliverableRequestSchema = z.object({
  kind: DeliverableKindSchema,
  slug: z.string().trim().min(1).max(MAX_SLUG_LEN).optional(),
  title: z.string().trim().min(1).max(MAX_TITLE_LEN),
  audience: z.string().max(MAX_SUMMARY_LEN).optional(),
  goal: z.string().max(MAX_SUMMARY_LEN).optional(),
  sessionMode: SessionCreationModeSchema.default("new_clean"),
  carryoverSummary: z.string().max(MAX_SUMMARY_LEN).optional(),
  sessionId: z.string().min(1).optional(),
  sourceAttachmentIds: z.array(z.string()).optional(),
});
export type CreateDeliverableRequest = z.input<typeof CreateDeliverableRequestSchema>;

export const CreateDeliverableResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    capsule: DeliverableCapsuleDtoSchema,
    createdSessionId: z.string().nullable().optional(),
    initialSpecs: z.array(DeliverableSpecDocumentDtoSchema).default([]),
  })
);
export type CreateDeliverableResponse = z.infer<typeof CreateDeliverableResponseSchema>;

export const PutDeliverableSpecRequestSchema = z.object({
  contentMarkdown: z.string().max(MAX_MARKDOWN_LEN),
  expectedRevision: z.number().int().nonnegative(),
});
export type PutDeliverableSpecRequest = z.infer<typeof PutDeliverableSpecRequestSchema>;

export const DeliverableSpecResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    spec: DeliverableSpecDocumentDtoSchema,
  })
);
export type DeliverableSpecResponse = z.infer<typeof DeliverableSpecResponseSchema>;

const BlueprintSlidePatchSchema = z.object({
  slideId: z.string().optional(),
  slideCode: z.string().optional(),
  headline: z.string().optional(),
  subtitle: z.string().optional(),
  speakerNotes: z.string().optional(),
  kpiSummary: z.string().optional(),
});

export const SyncBlueprintRequestSchema = z.object({
  direction: z.enum(["html_to_blueprint", "blueprint_to_html"]),
  expectedRevision: z.number().int().nonnegative(),
  slidePatches: z.array(BlueprintSlidePatchSchema).optional(),
  markdownOverride: z.string().max(MAX_MARKDOWN_LEN).optional(),
});
export type SyncBlueprintRequest = z.infer<typeof SyncBlueprintRequestSchema>;

export const SyncBlueprintResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    capsule: DeliverableCapsuleDtoSchema,
    blueprintSpec: DeliverableSpecDocumentDtoSchema,
    syncedSlideCount: z.number().int().nonnegative().default(0),
  })
);
export type SyncBlueprintResponse = z.infer<typeof SyncBlueprintResponseSchema>;

export const LifecycleStageIdSchema = z.enum(["sketch", "style", "polish", "verify"]);
export type LifecycleStageId = z.infer<typeof LifecycleStageIdSchema>;

export const LifecycleStageStatusSchema = z.object({
  stageId: LifecycleStageIdSchema,
  tierScope: z.string(),
  status: z.enum(["done", "partial", "empty"]),
  presentCount: z.number().int().nonnegative(),
  requiredCount: z.number().int().nonnegative(),
  presentSpecs: z.array(z.string()),
  missingSpecs: z.array(z.string()),
  canProceed: z.boolean(),
  inheritedFromProject: z.boolean().default(false),
});
export type LifecycleStageStatus = z.infer<typeof LifecycleStageStatusSchema>;

export const LifecycleStatusResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    projectId: z.string().min(1),
    capsuleId: z.string().nullable().optional(),
    kind: DeliverableKindSchema,
    activeStage: LifecycleStageIdSchema,
    totalPresent: z.number().int().nonnegative(),
    totalRequired: z.number().int().nonnegative(),
    qcPassed: z.boolean().default(false),
    stages: z.array(LifecycleStageStatusSchema),
  })
);
export type LifecycleStatusResponse = z.infer<typeof LifecycleStatusResponseSchema>;
