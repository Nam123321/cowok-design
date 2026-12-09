// @story 17.5
// @implements AC-01, AC-04, AC-05 (Asset & FX Prep Lab Zod Schemas)
import { z } from "zod";

export const PREP_MODE_SLUG_REGEX = /^[a-z0-9_-]{2,48}$/;

export const BuiltinPrepModeSchema = z.enum([
  "media_focal_crop",
  "glass",
  "ascii",
  "depth_relight",
  "cutout",
  "dither_halftone",
  "duotone_grain",
]);

/** Open slug validator so Agent CLI (`de-prep-media`) & custom scripts can persist any custom `prep_mode`. */
export const PrepModeSlugSchema = z
  .string()
  .trim()
  .regex(PREP_MODE_SLUG_REGEX, "prepMode must match ^[a-z0-9_-]{2,48}$");

export const ProducerKindSchema = z.enum([
  "builtin_prep_lab",
  "de_prep_media_cli",
  "agent_custom_script",
  "user_upload",
]);

export const FocalAnchorSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  radius: z.number().min(0.05).max(1),
});

export const PrepLabAssetSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  projectId: z.string().min(1),
  capsuleId: z.string().nullable().optional(),
  prepMode: PrepModeSlugSchema,
  producerKind: ProducerKindSchema,
  sourceSha256: z.string().min(1),
  outputSha256: z.string().min(1),
  outputRelativePath: z.string().min(1),
  mimeType: z.string().min(1),
  widthPx: z.number().int().positive(),
  heightPx: z.number().int().positive(),
  byteSize: z.number().int().positive(),
  focalAnchor: FocalAnchorSchema.nullable().optional(),
  paramsJson: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const UpsertPrepLabAssetInputSchema = z.object({
  capsuleId: z.string().optional(),
  slotId: z.string().max(64).optional(),
  prepMode: PrepModeSlugSchema,
  producerKind: ProducerKindSchema.default("builtin_prep_lab"),
  sourceSha256: z.string().optional(),
  contentBase64: z.string().min(1),
  widthPx: z.number().int().positive(),
  heightPx: z.number().int().positive(),
  focalAnchor: FocalAnchorSchema.optional(),
  paramsJson: z.record(z.string(), z.unknown()).optional(),
  mediaKind: z
    .enum([
      "photorealistic-human",
      "product-studio",
      "optical-layers",
      "abstract-shader",
      "ui-mockup",
    ])
    .optional(),
  mediaProvenance: z
    .enum(["user-supplied", "ai-generated", "procedural-code", "shader-realtime"])
    .optional(),
});

export const UpsertPrepLabAssetResponseSchema = z.object({
  ok: z.literal(true),
  requestId: z.string().min(1),
  data: z.object({
    asset: PrepLabAssetSchema,
    mediaManifestPath: z.string().min(1),
    manifestSynced: z.boolean(),
  }),
});

export const ListPrepLabAssetsResponseSchema = z.object({
  ok: z.literal(true),
  requestId: z.string().min(1),
  data: z.object({
    projectId: z.string().min(1),
    assets: z.array(PrepLabAssetSchema),
    totalCount: z.number().int().nonnegative(),
  }),
});

export type BuiltinPrepMode = z.infer<typeof BuiltinPrepModeSchema>;
export type ProducerKind = z.infer<typeof ProducerKindSchema>;
export type FocalAnchor = z.infer<typeof FocalAnchorSchema>;
export type PrepLabAsset = z.infer<typeof PrepLabAssetSchema>;
export type UpsertPrepLabAssetInput = z.infer<typeof UpsertPrepLabAssetInputSchema>;
export type UpsertPrepLabAssetResponse = z.infer<typeof UpsertPrepLabAssetResponseSchema>;
export type ListPrepLabAssetsResponse = z.infer<typeof ListPrepLabAssetsResponseSchema>;
