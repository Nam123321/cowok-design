// @story 17.9
// @implements AC-01, AC-02, AC-03 (3-Tier Pattern Library & .docx Intake Zod Contracts)
import { z } from "zod";
import { unwrapOkDataEnvelope } from "./deliverables";

const MAX_TITLE_LEN = 200;
const MAX_FILENAME_LEN = 255;

export const PatternEnforcementSchema = z.enum(["reference", "promoted"]);
export type PatternEnforcement = z.infer<typeof PatternEnforcementSchema>;

export const PatternScopeTypeSchema = z.enum(["capsule", "kind", "project"]);
export type PatternScopeType = z.infer<typeof PatternScopeTypeSchema>;

export const PatternAppliesToTargetSchema = z.enum(["all", "app", "website", "deck"]);
export type PatternAppliesToTarget = z.infer<typeof PatternAppliesToTargetSchema>;

export const PatternKindCategorySchema = z.enum([
  "ux_pattern",
  "component",
  "fx_recipe",
  "layout_grammar",
]);
export type PatternKindCategory = z.infer<typeof PatternKindCategorySchema>;

export const ProjectPatternEntryDtoSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  sourceCapsuleId: z.string().nullable().optional(),
  sourceCapsuleSlug: z.string().optional(),
  patternSlug: z.string().min(1),
  title: z.string().min(1).max(MAX_TITLE_LEN),
  kindCategory: PatternKindCategorySchema.default("ux_pattern"),
  enforcement: PatternEnforcementSchema,
  scopeType: PatternScopeTypeSchema,
  appliesTo: z.array(PatternAppliesToTargetSchema).default(["all"]),
  specExcerpt: z.string().default(""),
  revision: z.number().int().nonnegative().default(1),
  createdAt: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int().nonnegative().default(0),
});
export type ProjectPatternEntryDto = z.infer<typeof ProjectPatternEntryDtoSchema>;

export const PatternLibraryListResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    entries: z.array(ProjectPatternEntryDtoSchema),
    markdownRevision: z.number().int().nonnegative().default(1),
  })
);
export type PatternLibraryListResponse = z.infer<typeof PatternLibraryListResponseSchema>;

export const PromotePatternRequestSchema = z.object({
  patternSlug: z.string().min(1).optional(),
  patternId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(MAX_TITLE_LEN),
  kindCategory: PatternKindCategorySchema.optional(),
  appliesTo: z.union([
    PatternAppliesToTargetSchema.transform((v) => [v]),
    z.array(PatternAppliesToTargetSchema).min(1),
  ]),
  scopeType: PatternScopeTypeSchema,
  specExcerpt: z.string().default(""),
  sourceCapsuleId: z.string().optional(),
});
export type PromotePatternRequest = z.input<typeof PromotePatternRequestSchema>;

export const CollectPatternRequestSchema = z.object({
  sourceCapsuleId: z.string().optional(),
  patternSlug: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(MAX_TITLE_LEN),
  kindCategory: PatternKindCategorySchema.optional(),
  appliesTo: z
    .union([
      PatternAppliesToTargetSchema.transform((v) => [v]),
      z.array(PatternAppliesToTargetSchema).min(1),
    ])
    .optional(),
  specExcerpt: z.string().optional(),
  summary: z.string().optional(),
  tags: z.array(z.string()).optional(),
});
export type CollectPatternRequest = z.input<typeof CollectPatternRequestSchema>;

export const DemotePatternRequestSchema = z.object({
  patternSlug: z.string().min(1),
  targetEnforcement: z.enum(["reference", "remove"]).default("reference"),
});
export type DemotePatternRequest = z.input<typeof DemotePatternRequestSchema>;

export const PatternLibraryActionResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    entry: ProjectPatternEntryDtoSchema.nullable().optional(),
    markdownRevision: z.number().int().nonnegative().default(1),
    removed: z.boolean().optional(),
  })
);
export type PatternLibraryActionResponse = z.infer<typeof PatternLibraryActionResponseSchema>;

const DocxHeadingSchema = z.object({
  level: z.number().int(),
  text: z.string(),
});

export const DocxIntakeRequestSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    attachmentId: z.string().min(1).optional(),
    bytesBase64: z.string().min(1).optional(),
    filename: z.string().max(MAX_FILENAME_LEN).optional(),
    maxBytes: z.number().int().positive().optional(),
  })
  .refine((v) => Boolean(v.attachmentId || v.bytesBase64), {
    message: "Either attachmentId or bytesBase64 must be provided",
  });
export type DocxIntakeRequest = z.infer<typeof DocxIntakeRequestSchema>;

const DocxExtractedSectionSchema = z.object({
  heading: z.string(),
  level: z.number().int().optional(),
  paragraphs: z.array(z.string()).default([]),
  bullets: z.array(z.string()).default([]),
});

const DocxExtractedTableSchema = z.object({
  headers: z.array(z.string()).default([]),
  rows: z.array(z.array(z.string())).default([]),
});

export const DocxIntakeResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    title: z.string(),
    headings: z.array(z.union([z.string(), DocxHeadingSchema])).default([]),
    sections: z.array(DocxExtractedSectionSchema).default([]),
    extractedTables: z.array(DocxExtractedTableSchema).default([]),
    markdownOutline: z.string().optional(),
    casAttachmentId: z.string().nullable().optional(),
  })
);
export type DocxIntakeResponse = z.infer<typeof DocxIntakeResponseSchema>;
