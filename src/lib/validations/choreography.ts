// @story 17.5
// @implements AC-02, AC-04 (Scene Choreography Timeline & 5+3 <cowok-*> Export Zod Schemas)
import { z } from "zod";

export const ChoreographySurfaceSchema = z.enum([
  "website",
  "app",
  "fe-app",
  "deck",
  "slide-deck",
]);

export const CowokFxElementTagSchema = z.enum([
  "cowok-glass",
  "cowok-ascii",
  "cowok-relight",
  "cowok-cutout",
  "cowok-morph",
  "cowok-shimmer",
  "cowok-parallax",
]);

export const FxExportTargetSchema = z.enum([
  "html",
  "react",
  "vue",
  "svelte",
  "webcomponent",
  "ai_builder_prompt",
  "framer",
  "webflow",
]);

export const ChoreographyTimelineSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  projectId: z.string().min(1),
  capsuleId: z.string().nullable().optional(),
  surface: ChoreographySurfaceSchema,
  screenKey: z.string().min(1).max(128),
  timelineJson: z.unknown(),
  durationMs: z.number().int().nonnegative(),
  seekCheckpoints: z.array(z.number().min(0).max(1)).min(1),
  schemaVersion: z.number().int().positive(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const UpsertChoreographyTimelineInputSchema = z.object({
  capsuleId: z.string().optional(),
  surface: ChoreographySurfaceSchema,
  screenKey: z.string().trim().min(1).max(128),
  timelineJson: z.unknown(),
  durationMs: z.number().int().nonnegative().default(1000),
  seekCheckpoints: z.array(z.number().min(0).max(1)).min(1).default([0.0, 0.5, 1.0]),
});

export const UpsertChoreographyTimelineResponseSchema = z.object({
  ok: z.literal(true),
  requestId: z.string().min(1),
  data: z.object({
    timeline: ChoreographyTimelineSchema,
  }),
});

export const ListChoreographyTimelinesResponseSchema = z.object({
  ok: z.literal(true),
  requestId: z.string().min(1),
  data: z.object({
    projectId: z.string().min(1),
    timelines: z.array(ChoreographyTimelineSchema),
    totalCount: z.number().int().nonnegative(),
  }),
});

export const ExportFxPackageInputSchema = z.object({
  elementTag: CowokFxElementTagSchema,
  ffId: z.string().trim().min(1).max(64),
  target: FxExportTargetSchema,
  fallbackImgSrc: z.string().trim().min(1),
  fallbackAlt: z.string().default("Surface FX visual"),
  durationMs: z.number().int().positive().default(1000),
  intensityPct: z.number().int().min(0).max(100).default(65),
  skinId: z.string().optional(),
});

export const FxExportPackageResponseSchema = z.object({
  ok: z.literal(true),
  requestId: z.string().min(1),
  data: z.object({
    target: FxExportTargetSchema,
    elementTag: CowokFxElementTagSchema,
    files: z.array(
      z.object({
        path: z.string().min(1),
        mimeType: z.string().min(1),
        content: z.string(),
      })
    ),
    snippet: z.string(),
    deterministicHooks: z.array(z.string().min(1)),
    sha256: z.string().min(1),
  }),
});

export type CowokFxElementTag = z.infer<typeof CowokFxElementTagSchema>;
export type FxExportTarget = z.infer<typeof FxExportTargetSchema>;
export type ChoreographyTimeline = z.infer<typeof ChoreographyTimelineSchema>;
export type UpsertChoreographyTimelineInput = z.infer<typeof UpsertChoreographyTimelineInputSchema>;
export type UpsertChoreographyTimelineResponse = z.infer<typeof UpsertChoreographyTimelineResponseSchema>;
export type ListChoreographyTimelinesResponse = z.infer<typeof ListChoreographyTimelinesResponseSchema>;
export type ExportFxPackageInput = z.infer<typeof ExportFxPackageInputSchema>;
export type FxExportPackageResponse = z.infer<typeof FxExportPackageResponseSchema>;
