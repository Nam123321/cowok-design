// @story 17.11
// @implements AC-03, AC-08 (Zod Runtime Schemas for Bundled Design Systems Library, Application & Audit)
import { z } from "zod";
import { unwrapOkDataEnvelope } from "./deliverables";

export const DesignSystemSwatchSchema = z.object({
  role: z.string(),
  hex: z.string(),
});

export const DesignSystemModePaletteSchema = z.object({
  backgroundHex: z.string(),
  surfaceHex: z.string(),
  textHex: z.string(),
  mutedHex: z.string().nullable().optional(),
  hairlineHex: z.string().nullable().optional(),
  primaryHex: z.string(),
  onPrimaryHex: z.string(),
  accentTextHex: z.string().nullable().optional(),
  successHex: z.string().nullable().optional(),
  dangerHex: z.string().nullable().optional(),
  warningHex: z.string().nullable().optional(),
  infoHex: z.string().nullable().optional(),
});
export type DesignSystemModePaletteDto = z.infer<typeof DesignSystemModePaletteSchema>;

export const DesignSystemPaletteSchema = z.object({
  primaryHex: z.string().nullable().optional(),
  backgroundHex: z.string().nullable().optional(),
  surfaceHex: z.string().nullable().optional(),
  textHex: z.string().nullable().optional(),
  accentHex: z.string().nullable().optional(),
  onPrimaryHex: z.string().nullable().optional(),
  mutedHex: z.string().nullable().optional(),
  hairlineHex: z.string().nullable().optional(),
  successHex: z.string().nullable().optional(),
  dangerHex: z.string().nullable().optional(),
  warningHex: z.string().nullable().optional(),
  infoHex: z.string().nullable().optional(),
  modePalettes: z.record(DesignSystemModePaletteSchema).default({}),
  swatches: z.array(DesignSystemSwatchSchema).default([]),
});

export const DesignSystemTypographySchema = z.object({
  headingFont: z.string(),
  bodyFont: z.string(),
  monoFont: z.string().nullable().optional(),
  scaleNotes: z.string().nullable().optional(),
});

export const DesignSystemElevationSchema = z.object({
  radiusSummary: z.string().default(""),
  shadowSummary: z.string().default(""),
});

export const DesignSystemEntrySchema = z.object({
  slug: z.string(),
  title: z.string(),
  category: z.string(),
  platforms: z.array(z.string()).optional(),
  sourceRepo: z.string().optional(),
  vibeTags: z.array(z.string()).default([]),
  themeModes: z.array(z.string()).default([]),
  summary: z.string().default(""),
  palette: DesignSystemPaletteSchema,
  typography: DesignSystemTypographySchema,
  elevationAndRadius: DesignSystemElevationSchema.nullable().optional(),
  roundedTokens: z.record(z.string()).default({}),
  spacingTokens: z.record(z.string()).default({}),
  componentTokens: z.record(z.record(z.string())).default({}),
  responsiveRules: z.array(z.string()).default([]),
  iconographyNote: z.string().nullable().optional(),
  componentsSummary: z.array(z.string()).default([]),
  dos: z.array(z.string()).default([]),
  donts: z.array(z.string()).default([]),
  layoutRules: z.array(z.string()).default([]),
  markdownRelPath: z.string().default(""),
  sha256: z.string().default(""),
});
export type DesignSystemEntryDto = z.infer<typeof DesignSystemEntrySchema>;

export const DesignSystemCategoryCountSchema = z.object({
  id: z.string(),
  count: z.number(),
});

export const DesignSystemComponentSliceSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  sourceTitle: z.string(),
  category: z.string(),
  patternKind: z.string(),
  enforcement: z.string(),
  rationale: z.string().default(""),
  htmlSnippet: z.string(),
  cssTokens: z.record(z.string()).default({}),
});
export type DesignSystemComponentSliceDto = z.infer<typeof DesignSystemComponentSliceSchema>;

export const ListDesignSystemsResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    sourceRepo: z.string().default("VoltAgent/awesome-design-md"),
    license: z.string().default("MIT"),
    sourceCommitSha: z.string().default(""),
    total: z.number(),
    categories: z.array(DesignSystemCategoryCountSchema).default([]),
    items: z.array(DesignSystemEntrySchema).default([]),
    sliceItems: z.array(DesignSystemComponentSliceSchema).nullable().optional(),
  }),
);
export type ListDesignSystemsResponse = z.infer<typeof ListDesignSystemsResponseSchema>;

export const DesignSystemDetailResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    entry: DesignSystemEntrySchema,
    markdown: z.string(),
  }),
);
export type DesignSystemDetailResponse = z.infer<typeof DesignSystemDetailResponseSchema>;

export const ApplyDesignSystemResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    appliedSlug: z.string(),
    mode: z.string(),
    updatedSpecs: z.array(z.string()).default([]),
    previewCssVars: z.record(z.string()).default({}),
  }),
);
export type ApplyDesignSystemResponse = z.infer<typeof ApplyDesignSystemResponseSchema>;

export const DesignSystemAuditFindingSchema = z.object({
  rule: z.string(),
  severity: z.string(),
  detail: z.string(),
  hint: z.string().default(""),
});

export const AuditDesignSystemResponseSchema = z.preprocess(
  unwrapOkDataEnvelope,
  z.object({
    slug: z.string(),
    title: z.string(),
    score: z.number(),
    passedChecks: z.number(),
    totalChecks: z.number(),
    matchedHexes: z.array(z.string()).default([]),
    dosApplied: z.array(z.string()).default([]),
    dontsGuard: z.array(z.string()).default([]),
    dontsViolated: z.array(z.string()).default([]),
    findings: z.array(DesignSystemAuditFindingSchema).default([]),
  }),
);
export type AuditDesignSystemResponse = z.infer<typeof AuditDesignSystemResponseSchema>;
