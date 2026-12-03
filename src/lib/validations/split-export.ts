// @story 07.2
// @implements AC-01, AC-02, AC-03, AC-04
import { z } from "zod";

export const MAX_SPLIT_EXPORT_BYTES = 25 * 1024 * 1024;
const SHA256_HEX_LEN = 64;
export const SAFE_RELATIVE_INSTALL_ACTION_REGEX = /^\/(?!\/)[a-zA-Z0-9/_?=&-]+$/;

const SafeInstallActionSchema = z
  .string()
  .min(1)
  .regex(
    SAFE_RELATIVE_INSTALL_ACTION_REGEX,
    "installAction must be a safe relative application path"
  );

export const ExportAudienceModeSchema = z.enum([
  "SHARE_PRESENT",
  "DEVELOPER_HANDOFF",
]);

export const ExportFormatSchema = z.enum([
  "OFFLINE_HTML",
  "VECTOR_PDF",
  "PLUGIN_PPTX",
  "DEV_HANDOFF_BUNDLE",
  "FIGMA_SCENE",
  "CANVA_READY",
]);

export const QcGateSummarySchema = z.object({
  status: z.string().min(1),
  p0Count: z.number().int().nonnegative(),
  p1Count: z.number().int().nonnegative(),
  latestRunId: z.string().nullable().optional(),
});

export const ExportLayoutModeSchema = z.enum([
  "LIVE_WEB",
  "SCROLLABLE_WEB",
  "STAGESHOW_16_9",
  "PRESENTATION",
]);

export const HtmlBundleExportRequestSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(160).default("Presentation"),
  html: z.string().default(""),
  inlineCss: z.string().optional(),
  casAssets: z.record(z.string(), z.string()).optional(),
  enablePresenter: z.boolean().default(true),
  layoutMode: ExportLayoutModeSchema.optional(),
  enableMotionRuntime: z.boolean().optional(),
  overrideQcWarning: z.boolean().default(false),
});

export const HtmlBundleExportDataSchema = z.object({
  exportId: z.string().min(1),
  projectId: z.string().min(1),
  audienceMode: ExportAudienceModeSchema,
  format: z.literal("OFFLINE_HTML"),
  fileName: z.string().min(1),
  sha256: z.string().length(SHA256_HEX_LEN),
  byteSize: z.number().int().nonnegative(),
  externalCdnRefsCount: z.number().int().nonnegative(),
  strippedExternalRefsCount: z.number().int().nonnegative(),
  presenterEnabled: z.boolean(),
  slideCount: z.number().int().positive(),
  svgCount: z.number().int().nonnegative(),
  brokenSvgCount: z.number().int().nonnegative(),
  inlineAssetsCount: z.number().int().nonnegative(),
  brokenCasAssetsCount: z.number().int().nonnegative(),
  cspHeader: z.string().min(1),
  qcGateStatus: z.string().min(1),
  qcOverrideAcknowledged: z.boolean(),
  warnings: z.array(z.string()),
  htmlContent: z.string(),
  createdAt: z.number().int(),
});

export const HtmlBundleExportResponseSchema = z.object({
  ok: z.literal(true),
  data: HtmlBundleExportDataSchema,
  requestId: z.string(),
});

export const VectorPdfSlideSchema = z.object({
  heading: z.string().min(1),
  bodyLines: z.array(z.string()).default([]),
  footer: z.string().optional(),
});

export const VectorPdfExportRequestSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(160).default("Presentation"),
  slides: z.array(VectorPdfSlideSchema).optional(),
  html: z.string().optional(),
  overrideQcWarning: z.boolean().default(false),
});

export const VectorPdfExportDataSchema = z.object({
  exportId: z.string().min(1),
  projectId: z.string().min(1),
  audienceMode: ExportAudienceModeSchema,
  format: z.literal("VECTOR_PDF"),
  fileName: z.string().min(1),
  pdfBase64: z.string().min(1),
  sha256: z.string().length(SHA256_HEX_LEN),
  byteSize: z.number().int().positive(),
  pageCount: z.number().int().positive(),
  widthPt: z.number().positive(),
  heightPt: z.number().positive(),
  engine: z.string().min(1),
  qcGateStatus: z.string().min(1),
  qcOverrideAcknowledged: z.boolean(),
  warnings: z.array(z.string()),
  createdAt: z.number().int(),
});

export const VectorPdfExportResponseSchema = z.object({
  ok: z.literal(true),
  data: VectorPdfExportDataSchema,
  requestId: z.string(),
});

export const PptxExportModeSchema = z.enum(["editable", "visual_exact"]);

export const PptxFidelityWarningCodeSchema = z.enum([
  "BACKDROP_FILTER_RASTERIZED",
  "CSS_ANIMATION_OMITTED",
  "HOVER_STATE_OMITTED",
  "CANVAS_OR_3D_RASTERIZED",
  "COMPLEX_SVG_RASTERIZED",
  "SHAPE_BUDGET_RASTERIZED",
  "CUSTOM_FONT_FALLBACK",
  "STATIC_LAYOUT_FALLBACK",
  "EXTERNAL_MEDIA_BLOCKED",
  "VISUAL_EXACT_RASTER_UNAVAILABLE",
  "INVALID_MEDIA_REJECTED",
]);

export const PptxFidelityWarningSeveritySchema = z.enum(["info", "warning"]);

export const PptxFidelityWarningSchema = z.object({
  slideIndex: z.number().int().positive(),
  code: PptxFidelityWarningCodeSchema,
  severity: PptxFidelityWarningSeveritySchema,
  elementLabel: z.string().max(120).optional(),
  fallbackApplied: z.string().min(1),
  message: z.string().min(1),
});

export const PptxExportRequestSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(160).default("Presentation"),
  html: z.string().optional(),
  inlineCss: z.string().optional(),
  casAssets: z.record(z.string(), z.string()).optional(),
  exportMode: PptxExportModeSchema.default("editable"),
  locale: z.string().min(2).max(16).optional(),
  slideCount: z.number().int().positive().optional(),
  overrideQcWarning: z.boolean().default(false),
});

export const PptxExportDataSchema = z
  .object({
    exportId: z.string().min(1),
    projectId: z.string().min(1),
    audienceMode: ExportAudienceModeSchema,
    format: z.literal("PLUGIN_PPTX"),
    pluginInstalled: z.boolean(),
    pluginId: z.string().min(1),
    pluginStatus: z.string().min(1),
    installAction: SafeInstallActionSchema,
    message: z.string().min(1),
    exportMode: PptxExportModeSchema.optional(),
    pptxBase64: z.string().min(1).nullable().optional(),
    fileName: z.string().nullable().optional(),
    sha256: z.string().nullable().optional(),
    byteSize: z.number().int().nonnegative(),
    slideCount: z.number().int().positive().optional(),
    engine: z.string().min(1).optional(),
    usedStaticFallback: z.boolean().optional(),
    fidelityWarnings: z.array(PptxFidelityWarningSchema).default([]),
    qcGateStatus: z.string().min(1),
    qcOverrideAcknowledged: z.boolean(),
    createdAt: z.number().int(),
  })
  .superRefine((val, ctx) => {
    if (val.pluginInstalled && val.pluginStatus === "BUILTIN_ACTIVE") {
      if (!val.pptxBase64) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pptxBase64"],
          message: "pptxBase64 is required for BUILTIN_ACTIVE exports",
        });
      }
      if (!val.sha256 || val.sha256.length !== SHA256_HEX_LEN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sha256"],
          message: "sha256 must be 64 hex chars for BUILTIN_ACTIVE exports",
        });
      }
      if (!val.fileName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fileName"],
          message: "fileName is required for BUILTIN_ACTIVE exports",
        });
      }
    }
  });

export const PptxExportResponseSchema = z.object({
  ok: z.literal(true),
  pluginInstalled: z.boolean(),
  pluginId: z.string().min(1),
  installAction: SafeInstallActionSchema,
  message: z.string().min(1),
  data: PptxExportDataSchema,
  requestId: z.string(),
});

export const DeveloperHandoffRequestSchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string().min(1).max(160).default("Presentation"),
  specMarkdown: z.string().optional(),
  designTokensCss: z.string().optional(),
  designTokensJson: z.string().optional(),
  screenTsx: z.string().optional(),
  htmlSource: z.string().optional(),
  e2eSpecTs: z.string().optional(),
  overrideQcWarning: z.boolean().default(false),
});

export const DeveloperHandoffFileSchema = z.object({
  path: z.string().min(1),
  mimeType: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  sha256: z.string().length(SHA256_HEX_LEN),
  content: z.string(),
});

export const DeveloperHandoffDataSchema = z.object({
  exportId: z.string().min(1),
  projectId: z.string().min(1),
  audienceMode: z.literal("DEVELOPER_HANDOFF"),
  format: z.literal("DEV_HANDOFF_BUNDLE"),
  fileName: z.string().min(1),
  sha256: z.string().length(SHA256_HEX_LEN),
  byteSize: z.number().int().nonnegative(),
  files: z.array(DeveloperHandoffFileSchema),
  qcGateStatus: z.string().min(1),
  qcOverrideAcknowledged: z.boolean(),
  createdAt: z.number().int(),
});

export const DeveloperHandoffResponseSchema = z.object({
  ok: z.literal(true),
  data: DeveloperHandoffDataSchema,
  requestId: z.string(),
});

export const ExportHistoryItemSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  audienceMode: ExportAudienceModeSchema,
  format: ExportFormatSchema,
  fileName: z.string().min(1),
  artifactSha256: z.string(),
  byteSize: z.number().int().nonnegative(),
  externalCdnRefsCount: z.number().int().nonnegative(),
  qcGateStatus: z.string().min(1),
  qcOverrideAcknowledged: z.boolean(),
  pluginStatus: z.string().min(1),
  createdAt: z.number().int(),
});

export const ExportHistoryDataSchema = z.object({
  projectId: z.string().min(1),
  qcGate: QcGateSummarySchema,
  pptxPluginInstalled: z.boolean(),
  items: z.array(ExportHistoryItemSchema),
});

export const ExportHistoryResponseSchema = z.object({
  ok: z.literal(true),
  data: ExportHistoryDataSchema,
  requestId: z.string(),
});

export const SplitExportErrorEnvelopeSchema = z.object({
  error: z.string().min(1),
  message: z.string().min(1),
  p0Count: z.number().int().nonnegative().optional(),
  p1Count: z.number().int().nonnegative().optional(),
  qcRunId: z.string().optional(),
  limitBytes: z.number().int().nonnegative().optional(),
  actualBytes: z.number().int().nonnegative().optional(),
  requestId: z.string().optional(),
});

export type ExportAudienceMode = z.infer<typeof ExportAudienceModeSchema>;
export type ExportLayoutMode = z.infer<typeof ExportLayoutModeSchema>;
export type ExportFormat = z.infer<typeof ExportFormatSchema>;
export type QcGateSummary = z.infer<typeof QcGateSummarySchema>;
export type HtmlBundleExportRequest = z.input<typeof HtmlBundleExportRequestSchema>;
export type HtmlBundleExportData = z.infer<typeof HtmlBundleExportDataSchema>;
export type HtmlBundleExportResponse = z.infer<typeof HtmlBundleExportResponseSchema>;
export type VectorPdfSlide = z.input<typeof VectorPdfSlideSchema>;
export type VectorPdfExportRequest = z.input<typeof VectorPdfExportRequestSchema>;
export type VectorPdfExportData = z.infer<typeof VectorPdfExportDataSchema>;
export type VectorPdfExportResponse = z.infer<typeof VectorPdfExportResponseSchema>;
export type PptxExportMode = z.infer<typeof PptxExportModeSchema>;
export type PptxFidelityWarningCode = z.infer<typeof PptxFidelityWarningCodeSchema>;
export type PptxFidelityWarningSeverity = z.infer<typeof PptxFidelityWarningSeveritySchema>;
export type PptxFidelityWarning = z.infer<typeof PptxFidelityWarningSchema>;
export type PptxExportRequest = z.input<typeof PptxExportRequestSchema>;
export type PptxExportData = z.infer<typeof PptxExportDataSchema>;
export type PptxExportResponse = z.infer<typeof PptxExportResponseSchema>;
export type DeveloperHandoffRequest = z.input<typeof DeveloperHandoffRequestSchema>;
export type DeveloperHandoffFile = z.infer<typeof DeveloperHandoffFileSchema>;
export type DeveloperHandoffData = z.infer<typeof DeveloperHandoffDataSchema>;
export type DeveloperHandoffResponse = z.infer<typeof DeveloperHandoffResponseSchema>;
export type ExportHistoryItem = z.infer<typeof ExportHistoryItemSchema>;
export type ExportHistoryData = z.infer<typeof ExportHistoryDataSchema>;
export type ExportHistoryResponse = z.infer<typeof ExportHistoryResponseSchema>;
