// @story 15.2
// @implements AC-01, AC-03, AC-04, AC-05, AC-06, AC-07
import { z } from "zod";
import { ExportHistoryDataSchema } from "./split-export";

const SHA256_HEX_LEN = 64;

export const FigmaExportModeSchema = z.enum(["editable", "hybrid", "reference"]);

export const FigmaExportStateSchema = z.enum([
  "not-requested",
  "preflight-failed",
  "awaiting-import",
  "verified-editable",
  "verified-hybrid",
  "reference-only",
]);

export const FigmaSceneRequestSchema = z.object({
  projectId: z.string().min(1).max(128),
  snapshotId: z.string().min(1).max(128).optional(),
  title: z.string().min(1).max(160).optional(),
  mode: FigmaExportModeSchema.default("editable"),
  viewportWidth: z.literal(1440).default(1440),
  viewportHeight: z.literal(900).default(900),
  html: z.string().optional(),
  inlineCss: z.string().optional(),
  overrideQcWarning: z.boolean().default(false),
});

export const FigmaFontLoadSpecSchema = z.object({
  family: z.string().min(1),
  style: z.string().min(1),
});

export const FigmaMissingFontRemediationSchema = z.object({
  nodeId: z.string().min(1),
  rawFontFamily: z.string(),
  weight: z.number().int().min(100).max(900),
  fontStyle: z.string(),
  reason: z.string().min(1),
  remediation: z.string().min(1),
});

export const FigmaSceneGraphV2Schema = z.object({
  schemaVersion: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string().min(1),
  mode: FigmaExportModeSchema,
  state: FigmaExportStateSchema,
  viewport: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    rootFontSizePx: z.number().positive(),
  }),
  fontsRequired: z.array(FigmaFontLoadSpecSchema),
  variables: z.array(
    z.object({
      name: z.string().min(1),
      collection: z.string().min(1),
      kind: z.string().min(1),
      value: z.string(),
    })
  ),
  nodes: z.array(z.record(z.string(), z.unknown())),
  collapsedWrapperCount: z.number().int().nonnegative(),
  fileName: z.string().min(1),
  sha256: z.string().length(SHA256_HEX_LEN),
  importSteps: z.array(z.string()),
});

export const FigmaSceneDataSchema = z.object({
  exportId: z.string().min(1),
  projectId: z.string().min(1),
  snapshotId: z.string().nullable().optional(),
  scene: FigmaSceneGraphV2Schema,
  qcGateStatus: z.string().min(1),
  qcOverrideAcknowledged: z.boolean(),
  createdAt: z.number().int(),
});

export const FigmaSceneResponseSchema = z.object({
  ok: z.literal(true),
  data: FigmaSceneDataSchema,
  requestId: z.string(),
});

export const FigmaPreflightErrorEnvelopeSchema = z.object({
  error: z.literal("FIGMA_PREFLIGHT_FAILED"),
  message: z.string().min(1),
  state: z.literal("preflight-failed"),
  missingFonts: z.array(FigmaMissingFontRemediationSchema).default([]),
  unresolvedCssErrors: z.array(z.string()).default([]),
  viewportError: z.string().nullable().optional(),
  requestId: z.string().optional(),
});

export const CanvaReadyExportRequestSchema = z.object({
  projectId: z.string().min(1).max(128),
  snapshotId: z.string().min(1).max(128).optional(),
  title: z.string().min(1).max(160).optional(),
  html: z.string().optional(),
  inlineCss: z.string().optional(),
  maxRasterDpi: z.number().int().min(72).max(200).default(150),
  includeVectorPdfKit: z.boolean().default(true),
  overrideQcWarning: z.boolean().default(false),
});

export const CanvaFontMappingSchema = z.object({
  sourceFamily: z.string().min(1),
  canvaFamily: z.string().min(1),
  exactMatch: z.boolean(),
  offlineTableUsed: z.boolean(),
});

export const CanvaAssetKitItemSchema = z.object({
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  sha256: z.string().length(SHA256_HEX_LEN),
  byteSize: z.number().int().nonnegative(),
  stagedPath: z.string().nullable().optional(),
});

export const CanvaReadyBundleSchema = z.object({
  pptxFileName: z.string().min(1),
  pptxStagedPath: z.string().min(1),
  pptxSha256: z.string().length(SHA256_HEX_LEN),
  pptxByteSize: z.number().int().nonnegative(),
  slideCount: z.number().int().positive(),
  maxRasterDpi: z.number().int().min(72).max(200),
  separatedBackdropPlatesCount: z.number().int().nonnegative(),
  editableTextBoxesCount: z.number().int().nonnegative(),
  fontMappings: z.array(CanvaFontMappingSchema),
  assetKit: z.array(CanvaAssetKitItemSchema),
  offlineOnly: z.boolean(),
  warnings: z.array(z.string()),
});

export const HttpsDesignUrlSchema = z
  .string()
  .url()
  .refine((val) => {
    try {
      return new URL(val).protocol === "https:";
    } catch {
      return false;
    }
  }, "Design URL must use https://");

export const CanvaReadyExportDataSchema = z.object({
  exportId: z.string().min(1),
  projectId: z.string().min(1),
  snapshotId: z.string().nullable().optional(),
  bundle: CanvaReadyBundleSchema,
  downloadUrl: z.string().nullable().optional(),
  qcGateStatus: z.string().min(1),
  qcOverrideAcknowledged: z.boolean(),
  createdAt: z.number().int(),
});

export const CanvaReadyExportResponseSchema = z.object({
  ok: z.literal(true),
  data: CanvaReadyExportDataSchema,
  requestId: z.string(),
});

export const CanvaConnectImportRequestSchema = z.object({
  projectId: z.string().min(1).max(128),
  title: z.string().min(1).max(160),
  idempotencyKey: z.string().min(8).max(128),
  artifactSha256: z.string().length(SHA256_HEX_LEN),
  exportProfile: z.string().min(1).default("canva-ready"),
});

export const CanvaImportJobStatusSchema = z.object({
  id: z.string().min(1).max(128),
  projectId: z.string().min(1).max(128).optional(),
  idempotencyKey: z.string().min(1).optional(),
  externalJobId: z.string().nullable().optional(),
  status: z.enum([
    "queued",
    "uploading",
    "polling",
    "completed",
    "failed_retryable",
    "failed_terminal",
  ]),
  designUrl: HttpsDesignUrlSchema.nullable(),
  title: z.string().optional(),
  exportProfile: z.string().optional(),
  artifactSha256: z.string().optional(),
  errorCode: z.string().max(64).nullable(),
  attemptCount: z.number().int().min(0),
  nextPollAt: z.number().int().optional(),
  createdAt: z.number().int().optional(),
  updatedAt: z.number().int().optional(),
});

export const CanvaConnectImportResponseSchema = z.object({
  ok: z.literal(true),
  data: CanvaImportJobStatusSchema,
  requestId: z.string(),
});

export const CanvaOAuthStartRequestSchema = z.object({
  projectId: z.string().min(1).max(128),
  headlessManualFallback: z.boolean().default(false),
});

export const CanvaOAuthStartResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({
    authorizeUrl: HttpsDesignUrlSchema,
    redirectUri: z.string().min(1),
    state: z.string().min(1),
    codeChallengeMethod: z.string().min(1),
    manualCodePasteSupported: z.boolean(),
  }),
  requestId: z.string(),
});

export const CanvaOAuthExchangeRequestSchema = z.object({
  projectId: z.string().min(1).max(128),
  state: z.string().min(1).max(512),
  code: z.string().min(1).max(2048),
});

export const CanvaOAuthExchangeResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({
    connected: z.boolean(),
    expiresAtMs: z.number().int(),
  }),
  requestId: z.string(),
});

export const ExtendedExportHistoryDataSchema = ExportHistoryDataSchema.extend({
  pptxComingSoon: z.boolean().default(false),
  airgappedMode: z.boolean().default(false),
  canvaConnectPluginEnabled: z.boolean().default(false),
});

export const ExtendedExportHistoryResponseSchema = z.object({
  ok: z.literal(true),
  data: ExtendedExportHistoryDataSchema,
  requestId: z.string(),
});

export type FigmaExportMode = z.infer<typeof FigmaExportModeSchema>;
export type FigmaExportState = z.infer<typeof FigmaExportStateSchema>;
export type FigmaSceneRequest = z.input<typeof FigmaSceneRequestSchema>;
export type FigmaMissingFontRemediation = z.infer<typeof FigmaMissingFontRemediationSchema>;
export type FigmaSceneGraphV2 = z.infer<typeof FigmaSceneGraphV2Schema>;
export type FigmaSceneData = z.infer<typeof FigmaSceneDataSchema>;
export type FigmaSceneResponse = z.infer<typeof FigmaSceneResponseSchema>;
export type FigmaPreflightErrorEnvelope = z.infer<typeof FigmaPreflightErrorEnvelopeSchema>;
export type CanvaReadyExportRequest = z.input<typeof CanvaReadyExportRequestSchema>;
export type CanvaReadyBundle = z.infer<typeof CanvaReadyBundleSchema>;
export type CanvaReadyExportData = z.infer<typeof CanvaReadyExportDataSchema>;
export type CanvaReadyExportResponse = z.infer<typeof CanvaReadyExportResponseSchema>;
export type CanvaConnectImportRequest = z.input<typeof CanvaConnectImportRequestSchema>;
export type CanvaImportJobStatus = z.infer<typeof CanvaImportJobStatusSchema>;
export type CanvaConnectImportResponse = z.infer<typeof CanvaConnectImportResponseSchema>;
export type CanvaOAuthStartRequest = z.input<typeof CanvaOAuthStartRequestSchema>;
export type CanvaOAuthStartResponse = z.infer<typeof CanvaOAuthStartResponseSchema>;
export type CanvaOAuthExchangeRequest = z.input<typeof CanvaOAuthExchangeRequestSchema>;
export type CanvaOAuthExchangeResponse = z.infer<typeof CanvaOAuthExchangeResponseSchema>;
export type ExtendedExportHistoryResponse = z.infer<typeof ExtendedExportHistoryResponseSchema>;
