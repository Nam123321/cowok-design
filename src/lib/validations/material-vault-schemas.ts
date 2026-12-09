// @story 17.2
// @implements AC-01, AC-03, AC-04, AC-05 (V42 Material Vault, Tabular Intake, Quick Variations, Multi-FX & Project Sync Schemas)
import { z } from "zod";
import { ChartKind2DSchema, ChartSpecV12Schema } from "./presentation-chart-specs";
import {
  CORE_PARAM_SLIDERS_LIMIT,
  FxParamSpecSchema,
  MotionCompileRequestSchema,
  MotionCompileResponseSchema,
  ParametricFxOverrideSchema,
  buildCssVarsFromParamSpecs,
  buildSparseFxOverride,
  resolveDefaultParamSpecsForFx,
  validateFxOverrideAgainstSpecs,
  type FxParamSpec,
  type MotionCompileRequest,
  type MotionCompileResponse,
  type ParametricFxOverride,
} from "./fx-parametric";

const MAX_ID_LEN = 128;
const MAX_TITLE_LEN = 160;
const MAX_DESC_LEN = 600;
const MAX_HTML_PATCH_BYTES = 2_048;
const MAX_OUTER_HTML_BYTES = 16_384;
const MAX_TABLE_COLS = 24;
const MAX_TABLE_ROWS = 500;
const MAX_PARAM_KEY_LEN = 32;
const MAX_PIVOT_TOP_N = 50;
const MAX_VARIATION_ITEMS = 3;
const FX_SPEED_FAST_MS = 180;
const FX_SPEED_MEDIUM_MS = 480;
const FX_SPEED_SLOW_MS = 700;
const FX_STAGGER_NONE_MS = 0;
const FX_STAGGER_SHORT_MS = 60;
const FX_STAGGER_MEDIUM_MS = 120;
const FX_STAGGER_LONG_MS = 240;
const DENSITY_SCALE_RELAXED = 1.25;
const DENSITY_SCALE_DEFAULT = 1.0;
const DENSITY_SCALE_COMPACT = 0.8;

const MaterialKindSchema = z.enum(["fx_single", "fx_combo", "icon_svg", "chart_preset", "table_preset", "quick_variation"]);
const FxChannelSchema = z.enum(["entrance", "hover", "ambient_particles_3d", "border_glow", "data_interactive", "combo"]);
const FxUiGroupSchema = z.enum(["entrance_scroll", "hover_pointer", "ambient_particles_3d", "micro_interactions"]);
const EditPlaneSurfaceSchema = z.enum(["fe-app", "slide-deck"]);
const ComponentArchetypeSchema = z.enum(["hero", "card", "button", "text", "icon", "chart", "table", "kpi", "nav", "form", "brand_asset", "section", "container"]);
const CollectionFlowModeSchema = z.enum(["grid", "split", "carousel-x", "marquee-x", "sticky-stack-y", "vertical-stack"]);
const FxSpeedPresetSchema = z.union([z.literal(FX_SPEED_FAST_MS), z.literal(FX_SPEED_MEDIUM_MS), z.literal(FX_SPEED_SLOW_MS)]);
const FxStaggerDelaySchema = z.union([z.literal(FX_STAGGER_NONE_MS), z.literal(FX_STAGGER_SHORT_MS), z.literal(FX_STAGGER_MEDIUM_MS), z.literal(FX_STAGGER_LONG_MS)]);
const FxEasingPresetSchema = z.enum(["snappy", "spring", "cinematic"]);
const DensityScalePresetSchema = z.union([z.literal(DENSITY_SCALE_RELAXED), z.literal(DENSITY_SCALE_DEFAULT), z.literal(DENSITY_SCALE_COMPACT)]);
const TableColumnAlignmentSchema = z.enum(["left", "center", "right"]);

export const FxStackEntrySchema = z.object({
  channel: FxChannelSchema,
  fxId: z.string().trim().min(1).max(MAX_ID_LEN),
  cssVars: z.record(z.string(), z.string()).default({}),
  over: z.record(z.string().trim().min(1).max(MAX_PARAM_KEY_LEN), z.number().finite()).optional(),
  motionAttr: z.string().max(MAX_ID_LEN).optional(),
  microAttr: z.string().max(MAX_ID_LEN).optional(),
  iconAnimAttr: z.string().max(MAX_ID_LEN).optional(),
});

export function parseRustMotionAttr(rawAttr?: string | null): { motionAttr?: string; microAttr?: string; iconAnimAttr?: string } {
  if (!rawAttr) return {};
  const t = rawAttr.trim();
  const m = /^data-cowok-(micro|icon-anim|motion|flow)="([^"]+)"$/i.exec(t);
  if (!m) return { motionAttr: t };
  if (m[1] === "micro") return { microAttr: m[2] };
  if (m[1] === "icon-anim") return { iconAnimAttr: m[2] };
  return { motionAttr: m[2] };
}

export interface CatalogMaterialItem {
  id: string;
  slug?: string;
  title?: string;
  titleKey?: string;
  plainDescription?: string;
  plainDescriptionKey?: string;
  promptTerm: string;
  materialKind?: MaterialKind;
  fxChannel: FxChannel;
  uiGroup: FxUiGroup;
  subGroup?: string;
  upstreamRepo?: string;
  license: "MIT" | "INTERNAL";
  allowedSurfaces: EditPlaneSurface[];
  allowedContexts: string[];
  cssVars?: Record<string, string>;
  motionAttr?: string;
  microAttr?: string;
  iconAnimAttr?: string;
  paramSpecs?: FxParamSpec[];
  payload?: Record<string, unknown>;
  payloadJson?: Record<string, unknown>;
  isStarred?: boolean;
}

const RawCatalogMaterialItemSchema = z.object({
  id: z.string().min(1).max(MAX_ID_LEN), slug: z.string().min(1).max(MAX_ID_LEN).optional(),
  title: z.string().min(1).max(MAX_TITLE_LEN).optional(), titleKey: z.string().max(MAX_TITLE_LEN).optional(),
  plainDescription: z.string().max(MAX_DESC_LEN).optional(), plainDescriptionKey: z.string().max(MAX_DESC_LEN).optional(),
  promptTerm: z.string().min(1).max(MAX_TITLE_LEN), materialKind: MaterialKindSchema.optional(),
  fxChannel: FxChannelSchema, uiGroup: FxUiGroupSchema.default("entrance_scroll"), subGroup: z.string().max(MAX_ID_LEN).nullable().optional(),
  upstreamRepo: z.string().max(MAX_TITLE_LEN).nullable().optional(), license: z.enum(["MIT", "INTERNAL"]).default("INTERNAL"),
  allowedSurfaces: z.array(EditPlaneSurfaceSchema).default(["fe-app", "slide-deck"]), allowedContexts: z.array(z.string()).default([]),
  cssVars: z.record(z.string(), z.string()).optional(), motionAttr: z.string().max(MAX_ID_LEN).nullable().optional(),
  microAttr: z.string().max(MAX_ID_LEN).nullable().optional(), iconAnimAttr: z.string().max(MAX_ID_LEN).nullable().optional(),
  paramSpecs: z.array(FxParamSpecSchema).optional(),
  payload: z.record(z.string(), z.unknown()).optional(), payloadJson: z.record(z.string(), z.unknown()).optional(), isStarred: z.boolean().optional(),
});

const CatalogMaterialItemSchema = RawCatalogMaterialItemSchema.transform((item): CatalogMaterialItem => {
  const parsed = parseRustMotionAttr(item.motionAttr);
  const resolvedPayload = item.payloadJson ?? item.payload;
  const resolvedParamSpecs = item.paramSpecs && item.paramSpecs.length > 0
    ? item.paramSpecs
    : resolveDefaultParamSpecsForFx(item.id, item.fxChannel);
  return {
    ...item,
    subGroup: item.subGroup ?? undefined, upstreamRepo: item.upstreamRepo ?? undefined,
    motionAttr: parsed.motionAttr, microAttr: item.microAttr ?? parsed.microAttr, iconAnimAttr: item.iconAnimAttr ?? parsed.iconAnimAttr,
    paramSpecs: resolvedParamSpecs,
    payload: resolvedPayload, payloadJson: resolvedPayload,
  };
});

const MaterialsCatalogResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({ projectMaterials: z.array(CatalogMaterialItemSchema), customizedKit: z.array(CatalogMaterialItemSchema), userGlobalMaterials: z.array(CatalogMaterialItemSchema), masterCatalog: z.array(CatalogMaterialItemSchema) }),
  requestId: z.string().optional(),
});

const SaveProjectMaterialRequestSchema = z.object({
  projectId: z.string().trim().min(1).max(MAX_ID_LEN), slug: z.string().trim().min(1).max(MAX_ID_LEN),
  title: z.string().trim().min(1).max(MAX_TITLE_LEN), plainDescription: z.string().max(MAX_DESC_LEN),
  promptTerm: z.string().trim().min(1).max(MAX_TITLE_LEN), materialKind: MaterialKindSchema, fxChannel: FxChannelSchema,
  allowedContexts: z.array(z.string()).default([]), payload: z.record(z.string(), z.unknown()).optional(),
  payloadJson: z.record(z.string(), z.unknown()).optional(), sourceFfId: z.string().max(MAX_ID_LEN).optional(),
});

const SaveUserGlobalMaterialRequestSchema = z.object({
  slug: z.string().trim().min(1).max(MAX_ID_LEN), title: z.string().trim().min(1).max(MAX_TITLE_LEN),
  plainDescription: z.string().max(MAX_DESC_LEN), promptTerm: z.string().trim().min(1).max(MAX_TITLE_LEN),
  materialKind: MaterialKindSchema, fxChannel: FxChannelSchema, allowedContexts: z.array(z.string()).default([]),
  payload: z.record(z.string(), z.unknown()).optional(), payloadJson: z.record(z.string(), z.unknown()).optional(),
  sourceProjectId: z.string().max(MAX_ID_LEN).optional(),
});

const SaveMaterialResponseSchema = z.object({ ok: z.literal(true), data: CatalogMaterialItemSchema, requestId: z.string().optional() });

const TableSourceMetaSchema = z.object({
  sourceKind: z.string(), sheetName: z.string().nullable().optional(), selectedSheet: z.string().nullable().optional(),
  rowCount: z.number(), colCount: z.number(), detectedUnit: z.string().nullable().optional(), isPivoted: z.boolean(),
});

const TableSpecV1Schema = z.object({
  title: z.string().max(MAX_TITLE_LEN).optional(), columns: z.array(z.string().max(MAX_TITLE_LEN)).min(1).max(MAX_TABLE_COLS),
  rows: z.array(z.array(z.union([z.string(), z.number()])).max(MAX_TABLE_COLS)).max(MAX_TABLE_ROWS),
  alignments: z.array(TableColumnAlignmentSchema).default([]), highlightRowIndices: z.array(z.number().int().nonnegative()).default([]),
  sourceMeta: TableSourceMetaSchema.optional(),
});

const TabularSheetMetaSchema = z.object({
  name: z.string(), gid: z.string().nullable().optional(), rowCount: z.number().int().nonnegative(),
  colCount: z.number().int().nonnegative(), looksAggregated: z.boolean().default(false), sampleRows: z.array(z.array(z.string())).default([]),
});

const TabularPivotSpecSchema = z.object({
  groupByCol: z.number().int().nonnegative(), metricCols: z.array(z.number().int().nonnegative()).min(1),
  aggFn: z.enum(["sum", "avg", "count", "percent_share"]), topN: z.number().int().positive().max(MAX_PIVOT_TOP_N).optional(),
});

const TabularIntakeRequestSchema = z.object({
  sourceKind: z.enum(["inline_tsv_csv", "xlsx_bytes", "pdf_bytes", "gsheet_url"]), payload: z.string().min(1),
  title: z.string().max(MAX_TITLE_LEN).optional(), selectedSheet: z.string().optional(),
  targetKind: z.union([ChartKind2DSchema, z.literal("table")]).optional(), pivotSpec: TabularPivotSpecSchema.optional(), localOnly: z.boolean().optional(),
});

const TabularIntakeResponseSchema = z.object({
  ok: z.boolean(), errorCode: z.string().optional(), message: z.string().optional(), sheets: z.array(TabularSheetMetaSchema).optional(),
  data: z.object({ sheets: z.array(TabularSheetMetaSchema).default([]), selectedSheet: z.string().nullable().optional(), isRawTransactional: z.boolean().default(false), suggestedPivot: TabularPivotSpecSchema.nullable().optional(), chartSpec: ChartSpecV12Schema.nullable().optional(), tableSpec: TableSpecV1Schema.nullable().optional(), warnings: z.array(z.string()).default([]) }).optional(),
  requestId: z.string().optional(),
});

const ComponentVariationModeSchema = z.enum(["fx", "icon", "chart", "layout"]);
const ComponentVariationItemSchema = z.object({
  key: z.enum(["A", "B", "C"]), label: z.string().min(1).max(MAX_TITLE_LEN), rationale: z.string().max(MAX_DESC_LEN),
  fxChannels: z.array(z.string()).default([]), patchCssVars: z.record(z.string(), z.string()).default({}),
  patchHtml: z.string().max(MAX_HTML_PATCH_BYTES).default(""), promptTerm: z.string().max(MAX_TITLE_LEN).default(""),
});

const ComponentVariationsRequestSchema = z.object({
  projectId: z.string().trim().min(1).max(MAX_ID_LEN), screenId: z.string().trim().min(1).max(MAX_ID_LEN),
  elementFfId: z.string().trim().min(1).max(MAX_ID_LEN), componentArchetype: ComponentArchetypeSchema,
  componentOuterHtml: z.string().max(MAX_OUTER_HTML_BYTES).default(""), intent: z.string().max(MAX_DESC_LEN).default(""), mode: ComponentVariationModeSchema,
});

const ComponentVariationsResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({ elementFfId: z.string().min(1), fallbackMode: z.literal("deterministic_offline_presets").optional(), variants: z.array(ComponentVariationItemSchema).min(1).max(MAX_VARIATION_ITEMS) }),
  requestId: z.string().optional(),
});

const SyncChangeCategorySchema = z.enum(["color_tokens", "typography_scale", "radius_and_surface", "density_rhythm", "component_variant_or_icon", "motion_or_micro_fx", "app_shell_lock", "brand_asset", "shared_data_schema"]);

const PendingSyncChangeSchema = z.object({
  itemId: z.string().min(1).max(MAX_ID_LEN), category: SyncChangeCategorySchema, selectorRole: z.string().max(MAX_ID_LEN),
  beforeValue: z.string().max(MAX_DESC_LEN), afterValue: z.string().max(MAX_DESC_LEN),
  patchPayload: z.record(z.string(), z.unknown()).default({}), localOnly: z.boolean().optional(), wcagContrastRatio: z.number().positive().optional(),
});

const PreviewProjectSyncRequestSchema = z.object({
  projectId: z.string().min(1).max(MAX_ID_LEN).optional(), sourceScreenId: z.string().min(1).max(MAX_ID_LEN),
  sourceFfId: z.string().min(1).max(MAX_ID_LEN), pendingChanges: z.array(PendingSyncChangeSchema).min(1),
});

const SyncPreviewItemSchema = z.object({
  itemId: z.string().min(1), category: SyncChangeCategorySchema, summaryKey: z.string(), beforeValue: z.string(), afterValue: z.string(),
  wcagContrastRatio: z.number().nullable().optional(), defaultChecked: z.boolean().default(true),
  affectedScreens: z.array(z.object({ screenId: z.string(), screenTitle: z.string(), matchedCount: z.number().int().nonnegative() })),
  affectedElementCount: z.number().int().nonnegative(),
  skippedLockedElements: z.array(z.object({ screenId: z.string(), elementFfId: z.string(), reason: z.enum(["LOCKED_RULE_RECEIPT", "LOCAL_OVERRIDE"]) })),
  targetSpecKeys: z.array(z.string()), generatedArtifacts: z.array(z.string()).default([]),
});

const PreviewProjectSyncResponseSchema = z.object({ ok: z.literal(true), data: z.object({ currentSpecRevision: z.number().int().nonnegative(), screenAstRevisions: z.record(z.string(), z.number().int().nonnegative()).default({}), syncItems: z.array(SyncPreviewItemSchema) }), requestId: z.string().optional() });

const ExecuteProjectSyncRequestSchema = z.object({
  projectId: z.string().min(1).max(MAX_ID_LEN).optional(), sourceScreenId: z.string().min(1).max(MAX_ID_LEN), sourceFfId: z.string().min(1).max(MAX_ID_LEN),
  checkedItemIds: z.array(z.string()), uncheckedLocalItemIds: z.array(z.string()), expectedSpecRevision: z.number().int().nonnegative(),
  screenAstRevisions: z.record(z.string(), z.number().int().nonnegative()), localWaiverNote: z.string().max(MAX_DESC_LEN).optional(),
  pendingChanges: z.array(PendingSyncChangeSchema).default([]),
});

const ExecuteProjectSyncResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({ snapshotId: z.string(), updatedSpecKeys: z.array(z.string()), refactoredScreensCount: z.number().int().nonnegative(), refactoredElementsCount: z.number().int().nonnegative(), skippedLockedCount: z.number().int().nonnegative(), localOnlyCount: z.number().int().nonnegative(), createdWaiverIds: z.array(z.string()).default([]) }),
  requestId: z.string().optional(),
});

export const MaterialVaultSchemas = {
  MaterialsCatalogResponseSchema, SaveProjectMaterialRequestSchema, SaveUserGlobalMaterialRequestSchema, SaveMaterialResponseSchema,
  TabularIntakeRequestSchema, TabularIntakeResponseSchema, ComponentVariationsRequestSchema, ComponentVariationsResponseSchema,
  PreviewProjectSyncRequestSchema, PreviewProjectSyncResponseSchema, ExecuteProjectSyncRequestSchema, ExecuteProjectSyncResponseSchema,
  ParametricFxOverrideSchema, MotionCompileRequestSchema, MotionCompileResponseSchema,
} as const;

export type MaterialKind = z.infer<typeof MaterialKindSchema>;
export type FxChannel = z.infer<typeof FxChannelSchema>;
export type FxUiGroup = z.infer<typeof FxUiGroupSchema>;
export type EditPlaneSurface = z.infer<typeof EditPlaneSurfaceSchema>;
export type ComponentArchetype = z.infer<typeof ComponentArchetypeSchema>;
export type CollectionFlowMode = z.infer<typeof CollectionFlowModeSchema>;
export type FxSpeedPreset = z.infer<typeof FxSpeedPresetSchema>;
export type FxStaggerDelay = z.infer<typeof FxStaggerDelaySchema>;
export type FxEasingPreset = z.infer<typeof FxEasingPresetSchema>;
export type DensityScalePreset = z.infer<typeof DensityScalePresetSchema>;
export type FxStackEntry = z.infer<typeof FxStackEntrySchema>;
export type { FxParamSpec, MotionCompileRequest, MotionCompileResponse, ParametricFxOverride };
export { CORE_PARAM_SLIDERS_LIMIT, buildCssVarsFromParamSpecs, buildSparseFxOverride, resolveDefaultParamSpecsForFx, validateFxOverrideAgainstSpecs };
export type MaterialsCatalogResponse = z.infer<typeof MaterialsCatalogResponseSchema>;
export type SaveProjectMaterialRequest = z.input<typeof SaveProjectMaterialRequestSchema>;
export type SaveUserGlobalMaterialRequest = z.input<typeof SaveUserGlobalMaterialRequestSchema>;
export type SaveMaterialResponse = z.infer<typeof SaveMaterialResponseSchema>;
export type TableSpecV1 = z.infer<typeof TableSpecV1Schema>;
export type TabularSheetMeta = z.infer<typeof TabularSheetMetaSchema>;
export type TabularPivotSpec = z.infer<typeof TabularPivotSpecSchema>;
export type TabularIntakeRequest = z.infer<typeof TabularIntakeRequestSchema>;
export type TabularIntakeResponse = z.infer<typeof TabularIntakeResponseSchema>;
export type ComponentVariationMode = z.infer<typeof ComponentVariationModeSchema>;
export type ComponentVariationItem = z.infer<typeof ComponentVariationItemSchema>;
export type ComponentVariationsRequest = z.infer<typeof ComponentVariationsRequestSchema>;
export type ComponentVariationsResponse = z.infer<typeof ComponentVariationsResponseSchema>;
export type SyncChangeCategory = z.infer<typeof SyncChangeCategorySchema>;
export type PendingSyncChange = z.infer<typeof PendingSyncChangeSchema>;
export type PreviewProjectSyncRequest = z.input<typeof PreviewProjectSyncRequestSchema>;
export type SyncPreviewItem = z.infer<typeof SyncPreviewItemSchema>;
export type PreviewProjectSyncResponse = z.infer<typeof PreviewProjectSyncResponseSchema>;
export type ExecuteProjectSyncRequest = z.input<typeof ExecuteProjectSyncRequestSchema>;
export type ExecuteProjectSyncResponse = z.infer<typeof ExecuteProjectSyncResponseSchema>;
