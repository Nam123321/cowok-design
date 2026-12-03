// @story 17.2
// @implements AC-01, AC-03, AC-04, AC-05 (V42 Material Vault, Tabular Intake, Quick Variations, Multi-FX & Project Sync Schemas)
import { z } from "zod";
import { ChartKind2DSchema, ChartSpecV12Schema, type ChartKind2D, type ChartSpecV12 } from "./presentation-chart-specs";

const MAX_ID_LEN = 128;
const MAX_TITLE_LEN = 160;
const MAX_DESC_LEN = 600;
const MAX_HTML_PATCH_BYTES = 2_048;
const MAX_OUTER_HTML_BYTES = 16_384;
const MAX_SVG_CHARS = 16_384;
const MAX_TABLE_COLS = 24;
const MAX_TABLE_ROWS = 500;
const PROPORTIONAL_SUM = 100.0;
const PROPORTIONAL_PRECISION = 10;
const HARMONY_FX_SOFT_BUDGET = 4;
const WCAG_MIN_AA_CONTRAST = 4.5;

const ALLOWED_SVG_TAGS = new Set(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "defs", "lineargradient", "radialgradient", "stop", "clippath", "title", "desc"]);
const ALLOWED_SVG_ATTRS = new Set(["xmlns", "viewbox", "width", "height", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "fill-opacity", "opacity", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "points", "transform", "id", "class", "role", "aria-hidden", "aria-label", "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform", "clip-path", "preserveaspectratio"]);

const MaterialKindSchema = z.enum(["fx_single", "fx_combo", "icon_svg", "chart_preset", "table_preset", "quick_variation"]);
const FxChannelSchema = z.enum(["entrance", "hover", "ambient_particles_3d", "border_glow", "data_interactive", "combo"]);
const FxUiGroupSchema = z.enum(["entrance_scroll", "hover_pointer", "ambient_particles_3d", "micro_interactions"]);
const EditPlaneSurfaceSchema = z.enum(["fe-app", "slide-deck"]);
const ComponentArchetypeSchema = z.enum(["hero", "card", "button", "text", "icon", "chart", "table", "kpi", "nav", "form", "brand_asset", "section", "container"]);
const CollectionFlowModeSchema = z.enum(["grid", "split", "carousel-x", "marquee-x", "sticky-stack-y", "vertical-stack"]);
const FxSpeedPresetSchema = z.union([z.literal(180), z.literal(480), z.literal(700)]);
const FxStaggerDelaySchema = z.union([z.literal(0), z.literal(60), z.literal(120), z.literal(240)]);
const FxEasingPresetSchema = z.enum(["snappy", "spring", "cinematic"]);
const DensityScalePresetSchema = z.union([z.literal(1.25), z.literal(1.0), z.literal(0.8)]);
const TableColumnAlignmentSchema = z.enum(["left", "center", "right"]);

const FxStackEntrySchema = z.object({
  channel: FxChannelSchema, fxId: z.string().trim().min(1).max(MAX_ID_LEN), cssVars: z.record(z.string(), z.string()).default({}),
  motionAttr: z.string().max(MAX_ID_LEN).optional(), microAttr: z.string().max(MAX_ID_LEN).optional(), iconAnimAttr: z.string().max(MAX_ID_LEN).optional(),
});

function parseRustMotionAttr(rawAttr?: string | null): { motionAttr?: string; microAttr?: string; iconAnimAttr?: string } {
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
  payload: z.record(z.string(), z.unknown()).optional(), payloadJson: z.record(z.string(), z.unknown()).optional(), isStarred: z.boolean().optional(),
});

const CatalogMaterialItemSchema = RawCatalogMaterialItemSchema.transform((item): CatalogMaterialItem => {
  const parsed = parseRustMotionAttr(item.motionAttr);
  const resolvedPayload = item.payloadJson ?? item.payload;
  return {
    ...item,
    subGroup: item.subGroup ?? undefined, upstreamRepo: item.upstreamRepo ?? undefined,
    motionAttr: parsed.motionAttr, microAttr: item.microAttr ?? parsed.microAttr, iconAnimAttr: item.iconAnimAttr ?? parsed.iconAnimAttr,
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
  aggFn: z.enum(["sum", "avg", "count", "percent_share"]), topN: z.number().int().positive().max(50).optional(),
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
  data: z.object({ elementFfId: z.string().min(1), fallbackMode: z.literal("deterministic_offline_presets").optional(), variants: z.array(ComponentVariationItemSchema).min(1).max(3) }),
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

export type FxChannelSelectionMode = "exclusive" | "multi";

export const MAX_MULTI_CHANNEL_FX = 3;

export const FX_CHANNEL_SELECTION_MODE: Readonly<Record<FxChannel, FxChannelSelectionMode>> = {
  entrance: "exclusive",
  hover: "exclusive",
  border_glow: "exclusive",
  ambient_particles_3d: "exclusive",
  data_interactive: "multi",
  combo: "exclusive",
};

export type FxCardActionKind = "active" | "replace" | "combine" | "select" | "limit";

export interface FxCardActionState {
  kind: FxCardActionKind;
  replacedEntry?: FxStackEntry;
}

function toFxStackEntry(item: CatalogMaterialItem): FxStackEntry {
  return {
    channel: item.fxChannel,
    fxId: item.id,
    cssVars: item.cssVars ?? {},
    motionAttr: item.motionAttr,
    microAttr: item.microAttr,
    iconAnimAttr: item.iconAnimAttr,
  };
}

/**
 * Resolves whether toggling an FX card activates, replaces an exclusive sibling in the same channel,
 * stacks orthogonally / multi-combines (`data_interactive`), or hits the per-channel cap.
 */
export function resolveFxCardActionState(
  item: Pick<CatalogMaterialItem, "id" | "fxChannel">,
  activeStack: readonly FxStackEntry[],
): FxCardActionState {
  if (activeStack.some((entry) => entry.fxId === item.id)) {
    return { kind: "active" };
  }
  const mode = FX_CHANNEL_SELECTION_MODE[item.fxChannel];
  const sameChannelEntries = activeStack.filter((entry) => entry.channel === item.fxChannel);
  if (mode === "exclusive") {
    if (sameChannelEntries.length > 0) {
      return { kind: "replace", replacedEntry: sameChannelEntries[0] };
    }
    return { kind: activeStack.length > 0 ? "combine" : "select" };
  }
  if (sameChannelEntries.length >= MAX_MULTI_CHANNEL_FX) {
    return { kind: "limit" };
  }
  return { kind: "combine" };
}

/**
 * Applies deterministic mutual-exclusion (`exclusive` channels) vs bounded multi-combine (`data_interactive`)
 * rules when toggling an effect card on a component.
 */
export function applyFxToggleWithRules(
  activeStack: readonly FxStackEntry[],
  item: CatalogMaterialItem,
): FxStackEntry[] {
  if (activeStack.some((entry) => entry.fxId === item.id)) {
    return activeStack.filter((entry) => entry.fxId !== item.id);
  }
  const mode = FX_CHANNEL_SELECTION_MODE[item.fxChannel];
  if (mode === "exclusive") {
    return [...activeStack.filter((entry) => entry.channel !== item.fxChannel), toFxStackEntry(item)];
  }
  const sameChannelCount = activeStack.filter((entry) => entry.channel === item.fxChannel).length;
  if (sameChannelCount >= MAX_MULTI_CHANNEL_FX) {
    return [...activeStack];
  }
  return [...activeStack, toFxStackEntry(item)];
}

/**
 * Produces a non-mutating hover preview FX stack obeying the same channel exclusion/multi-combine rules.
 */
export function applyFxPreviewWithRules(
  activeStack: readonly FxStackEntry[],
  item: CatalogMaterialItem,
): FxStackEntry[] {
  if (activeStack.some((entry) => entry.fxId === item.id)) {
    return [...activeStack];
  }
  return applyFxToggleWithRules(activeStack, item);
}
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

export interface HarmonyAuditResult {
  passed: boolean;
  warnings: Array<{ code: "FX_BUDGET" | "LOW_CONTRAST" | "SYSTEM_DRIFT"; messageKey: string; fallback: string }>;
  hasPromotableChanges: boolean;
}

const PROPORTIONAL_KINDS = new Set<ChartKind2D>(["pie", "donut", "100_stacked", "funnel"]);

export function largestRemainderPercentages(values: number[]): number[] {
  const nonNeg = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const sum = nonNeg.reduce((acc, v) => acc + v, 0);
  if (sum <= 0) {
    if (nonNeg.length === 0) return [];
    const base = Math.floor((PROPORTIONAL_SUM * PROPORTIONAL_PRECISION) / nonNeg.length);
    const out = nonNeg.map(() => base);
    out[0] = (out[0] ?? 0) + PROPORTIONAL_SUM * PROPORTIONAL_PRECISION - base * nonNeg.length;
    return out.map((n) => n / PROPORTIONAL_PRECISION);
  }
  const scaled = nonNeg.map((v) => (v / sum) * PROPORTIONAL_SUM * PROPORTIONAL_PRECISION);
  const floors = scaled.map((s) => Math.floor(s));
  let rem = PROPORTIONAL_SUM * PROPORTIONAL_PRECISION - floors.reduce((a, b) => a + b, 0);
  const order = scaled.map((s, idx) => ({ idx, frac: s - (floors[idx] ?? 0) })).sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < order.length && rem > 0; i++, rem--) floors[order[i]!.idx] = (floors[order[i]!.idx] ?? 0) + 1;
  return floors.map((n) => n / PROPORTIONAL_PRECISION);
}

export function convertChartSpecKind(spec: ChartSpecV12, targetKind: ChartKind2D): ChartSpecV12 {
  if (!PROPORTIONAL_KINDS.has(targetKind)) return { ...spec, kind: targetKind };
  const nextSeries = spec.series.map((s) => {
    const pcts = largestRemainderPercentages(s.points.map((p) => p.value));
    return { ...s, points: s.points.map((p, idx) => ({ ...p, value: pcts[idx] ?? 0 })) };
  });
  return { ...spec, kind: targetKind, unit: spec.unit || "%", series: nextSeries };
}

export function chartSpecToTableSpec(spec: ChartSpecV12): TableSpecV1 {
  const firstPoints = spec.series[0]?.points ?? [];
  const columns = ["Label", ...spec.series.map((s) => s.name)];
  const rows = firstPoints.map((pt, idx) => [pt.label, ...spec.series.map((s) => s.points[idx]?.value ?? 0)]);
  const alignments = columns.map((_, idx) => (idx === 0 ? "left" : "right")) as TableSpecV1["alignments"];
  return { title: spec.title, columns, rows, alignments, highlightRowIndices: [] };
}

export function tableSpecToChartSpec(table: TableSpecV1, kind: ChartKind2D): ChartSpecV12 {
  const seriesCols = Math.max(1, table.columns.length - 1);
  const series = Array.from({ length: seriesCols }, (_, sIdx) => ({
    name: table.columns[sIdx + 1] || `Series ${sIdx + 1}`,
    points: table.rows.map((r, rIdx) => ({ label: String(r[0] ?? `Row ${rIdx + 1}`) || `Row ${rIdx + 1}`, value: Number(r[sIdx + 1]) || 0 })),
  }));
  return convertChartSpecKind({ kind, title: table.title || "Data", series }, kind);
}

export function parseDelimitedTabularText(raw: string): { headers: string[]; rows: string[][] } {
  const lines = raw.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { headers: [], rows: [] };
  const sep = lines[0]!.includes("\t") ? "\t" : ",";
  const parsed = lines.map((line) => line.split(sep).map((cell) => cell.trim().replace(/^"|"$/g, "")));
  return { headers: parsed[0] ?? [], rows: parsed.slice(1) };
}

export function detectRawTransactionalTable(table: TableSpecV1): boolean {
  if (table.rows.length > 20) return true;
  const seen = new Set<string>();
  for (const row of table.rows) {
    const key = String(row[0] ?? "").trim().toLowerCase();
    if (key && seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

export function computeLocalPivotTable(table: TableSpecV1, pivot: TabularPivotSpec, otherLabel = "Other"): TableSpecV1 {
  const buckets = new Map<string, number[]>();
  const metricIdx = pivot.metricCols[0] ?? 1;
  for (const row of table.rows) {
    const label = String(row[pivot.groupByCol] ?? "").trim() || "-";
    buckets.set(label, [...(buckets.get(label) ?? []), Number(row[metricIdx]) || 0]);
  }
  const aggVal = (vals: number[]): number => {
    const sum = vals.reduce((a, b) => a + b, 0);
    if (pivot.aggFn === "count") return vals.length;
    if (pivot.aggFn === "avg") return sum / Math.max(1, vals.length);
    return sum;
  };
  const sorted = Array.from(buckets.entries()).map(([label, vals]) => ({ label, metric: Math.round(aggVal(vals) * 100) / 100 })).sort((a, b) => b.metric - a.metric);
  const limit = pivot.topN ?? 5;
  const kept = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  if (rest.length > 0) kept.push({ label: otherLabel, metric: Math.round(rest.reduce((a, b) => a + b.metric, 0) * 100) / 100 });
  const total = kept.reduce((a, b) => a + Math.max(0, b.metric), 0) || 1;
  const rows = kept.map((it) => [it.label, pivot.aggFn === "percent_share" ? Math.round((it.metric / total) * 1000) / 10 : it.metric]);
  return { title: table.title, columns: [table.columns[pivot.groupByCol] || "Group", table.columns[metricIdx] || "Value"], rows, alignments: ["left", "right"], highlightRowIndices: [] };
}

function validateSvgElementTree(el: Element): boolean {
  if (!ALLOWED_SVG_TAGS.has(el.tagName.toLowerCase())) return false;
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    const val = attr.value.toLowerCase().replace(/\s+/g, "");
    if (!ALLOWED_SVG_ATTRS.has(name) || /(?:javascript:|vbscript:|data:text\/html|expression\()/.test(val)) return false;
  }
  return Array.from(el.children).every(validateSvgElementTree);
}

export function sanitizeCustomSvgMarkup(rawSvg: string): { ok: true; svg: string } | { ok: false; reason: string } {
  const trimmed = rawSvg.trim();
  if (!trimmed || trimmed.length > MAX_SVG_CHARS || !/^<svg[\s>]/i.test(trimmed)) return { ok: false, reason: "INVALID_SVG_ROOT" };
  if (/<(script|foreignobject|iframe|object|embed|style|animate|animatemotion|animatetransform|set|use)\b|on[a-z]+\s*=|javascript:|vbscript:|data:text\/html/i.test(trimmed)) return { ok: false, reason: "MXSS_BLOCKED" };
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(trimmed, "image/svg+xml");
    const root = doc.documentElement;
    if (doc.querySelector("parsererror") || !root || root.tagName.toLowerCase() !== "svg") return { ok: false, reason: "SVG_PARSE_ERROR" };
    if (!validateSvgElementTree(root)) return { ok: false, reason: "MXSS_BLOCKED" };
    if (typeof XMLSerializer !== "undefined") return { ok: true, svg: new XMLSerializer().serializeToString(root) };
  }
  return { ok: true, svg: trimmed };
}

export function classifyChangeScope(changes: PendingSyncChange[]) {
  const promotableItems = changes.filter((c) => !c.localOnly);
  const localItems = changes.filter((c) => Boolean(c.localOnly));
  return { hasLocalOnly: localItems.length > 0, hasPromotable: promotableItems.length > 0, promotableItems, localItems };
}

export function runPreSaveHarmonyAudit(input: { changes: PendingSyncChange[]; activeFxCount: number; contrastRatio?: number }): HarmonyAuditResult {
  const warnings: HarmonyAuditResult["warnings"] = [];
  const scope = classifyChangeScope(input.changes);
  if (input.activeFxCount > HARMONY_FX_SOFT_BUDGET) warnings.push({ code: "FX_BUDGET", messageKey: "editPlane.harmony.fxBudgetWarning", fallback: "Khối này đang kết hợp nhiều hiệu ứng song song vượt ngân sách mượt khuyến nghị." });
  if (typeof input.contrastRatio === "number" && input.contrastRatio < WCAG_MIN_AA_CONTRAST) warnings.push({ code: "LOW_CONTRAST", messageKey: "editPlane.harmony.lowContrastWarning", fallback: "Độ tương phản chữ và nền dưới chuẩn WCAG AA (4.5:1)." });
  if (scope.hasPromotable) warnings.push({ code: "SYSTEM_DRIFT", messageKey: "editPlane.harmony.systemDriftNotice", fallback: "Phát hiện thay đổi cấp hệ thống có thể đồng bộ toàn dự án." });
  return { passed: warnings.length === 0, warnings, hasPromotableChanges: scope.hasPromotable };
}

type FxSeedTuple = readonly [string, string, string, FxChannel, FxUiGroup, string, string | undefined, "MIT" | "INTERNAL", readonly EditPlaneSurface[], readonly string[], string | undefined, Record<string, string>];
const APP_ONLY: readonly EditPlaneSurface[] = ["fe-app"];
const BOTH_SURFACES: readonly EditPlaneSurface[] = ["fe-app", "slide-deck"];

const FX_CATALOG_SEEDS: readonly FxSeedTuple[] = [
  ["reveal", "reveal", "smooth fade reveal", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "kpi", "chart", "table", "slide"], 'data-cowok-motion="reveal"', { "--cowok-fx-dur": "480ms", "--cowok-fx-ease": "cubic-bezier(.16,1,.3,1)" }],
  ["reveal-up", "revealUp", "rise upward reveal", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "kpi", "chart", "table", "slide"], 'data-cowok-motion="reveal-up"', { "--cowok-fx-ty": "14px", "--cowok-fx-dur": "480ms" }],
  ["reveal-left", "revealLeft", "slide in from left", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "slide"], 'data-cowok-motion="reveal-left"', { "--cowok-fx-tx": "-16px", "--cowok-fx-dur": "480ms" }],
  ["reveal-right", "revealRight", "slide in from right", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "slide"], 'data-cowok-motion="reveal-right"', { "--cowok-fx-tx": "16px", "--cowok-fx-dur": "480ms" }],
  ["scale-in", "scaleIn", "subtle zoom scale in", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "kpi", "chart", "modal", "badge", "slide"], 'data-cowok-motion="scale-in"', { "--cowok-fx-scale": "0.95", "--cowok-fx-dur": "420ms" }],
  ["stagger", "stagger", "staggered cascade entrance", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["collection", "grid", "list", "kpi", "card", "slide"], 'data-cowok-motion="stagger"', { "--cowok-fx-stagger": "60ms", "--cowok-fx-dur": "480ms" }],
  ["blur-fade-in", "blurFadeIn", "editorial soft blur fade", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "card", "section", "slide"], 'data-cowok-motion="reveal"', { "--cowok-fx-blur": "6px", "--cowok-fx-dur": "520ms" }],
  ["clip-wipe-x", "clipWipeX", "horizontal editorial clip wipe", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "chart", "media", "slide"], 'data-cowok-motion="reveal-left"', { "--cowok-fx-dur": "560ms" }],
  ["parallax", "parallax", "scroll depth parallax layer", "entrance", "entrance_scroll", "scroll", undefined, "INTERNAL", APP_ONLY, ["hero", "section", "media", "card"], 'data-cowok-motion="parallax"', { "--cowok-parallax-depth": "16px" }],
  ["scroll-progress", "scrollProgress", "top reading scroll progress bar", "entrance", "entrance_scroll", "scroll", undefined, "INTERNAL", APP_ONLY, ["nav", "header", "section"], 'data-cowok-motion="scroll-progress"', { "--cowok-scroll-height": "3px" }],
  ["carousel-x", "carouselX", "horizontal rolling carousel track", "data_interactive", "entrance_scroll", "rolling_x", undefined, "INTERNAL", BOTH_SURFACES, ["collection", "card", "media", "testimonial", "slide"], 'data-cowok-flow="carousel-x"', { "--cowok-carousel-gap": "16px", "--cowok-carousel-snap": "start" }],
  ["marquee-x", "marqueeX", "continuous horizontal marquee ribbon", "ambient_particles_3d", "entrance_scroll", "rolling_x", undefined, "INTERNAL", BOTH_SURFACES, ["collection", "badge", "logo-strip", "card", "slide"], 'data-cowok-flow="marquee-x"', { "--cowok-marquee-dur": "24s", "--cowok-marquee-gap": "16px" }],
  ["sticky-stack-y", "stickyStackY", "vertical sticky overlapping card stack", "entrance", "entrance_scroll", "rolling_y", undefined, "INTERNAL", APP_ONLY, ["collection", "card", "section"], 'data-cowok-flow="sticky-stack-y"', { "--cowok-stack-top": "64px", "--cowok-stack-step": "18px" }],
  ["scroll-step-y", "scrollStepY", "stepped vertical scrollytelling cadence", "entrance", "entrance_scroll", "rolling_y", undefined, "INTERNAL", APP_ONLY, ["collection", "section", "card"], 'data-cowok-flow="scroll-step-y"', { "--cowok-step-gap": "32px" }],
  ["tilt", "tilt", "gentle pointer tilt", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["card", "kpi", "media", "pricing"], 'data-cowok-motion="tilt"', { "--cowok-tilt-max": "7deg" }],
  ["tilt-3d", "tilt3d", "3d perspective tilt with specular glare", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["card", "hero", "media", "pricing"], 'data-cowok-motion="tilt-3d"', { "--cowok-tilt-max": "11deg", "--cowok-glare-opacity": "0.22" }],
  ["magnetic", "magnetic", "magnetic cursor attraction", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["button", "badge", "icon", "nav"], 'data-cowok-motion="magnetic"', { "--cowok-magnetic-pull": "10px" }],
  ["spotlight", "spotlight", "cursor-following radial spotlight", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["card", "hero", "kpi", "pricing", "section"], 'data-cowok-motion="spotlight"', { "--cowok-spot-radius": "280px" }],
  ["glow-border", "glowBorder", "soft accent halo border glow", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["card", "kpi", "button", "pricing", "modal", "slide"], 'data-cowok-motion="glow-border"', { "--cowok-glow-spread": "36px" }],
  ["hover-lift", "hoverLift", "tactile hover elevation lift", "hover", "hover_pointer", "hover", undefined, "INTERNAL", APP_ONLY, ["card", "kpi", "button", "pricing"], undefined, { "--cowok-hover-ty": "-4px", "--cowok-fx-dur": "180ms" }],
  ["border-beam", "borderBeam", "travelling accent border beam", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "pricing", "button", "slide"], 'data-cowok-motion="glow-border"', { "--cowok-beam-dur": "4s" }],
  ["shimmer-sweep", "shimmerSweep", "diagonal light shimmer sweep", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["button", "badge", "card", "slide"], undefined, { "--cowok-shimmer-dur": "2.6s" }],
  ["focus-ring-pulse", "focusRingPulse", "accessible focus ring glow", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", APP_ONLY, ["button", "input", "nav", "card"], undefined, { "--cowok-focus-offset": "2px" }],
  ["card-dock-zoom", "cardDockZoom", "smooth hover scale zoom", "hover", "hover_pointer", "hover", undefined, "INTERNAL", APP_ONLY, ["card", "icon", "media", "nav"], undefined, { "--cowok-hover-scale": "1.03" }],
  ["underline-slide", "underlineSlide", "sliding editorial link underline", "hover", "hover_pointer", "hover", undefined, "INTERNAL", APP_ONLY, ["nav", "button", "text", "link"], undefined, { "--cowok-fx-dur": "200ms" }],
  ["glass-refract", "glassRefract", "frosted glass backdrop sheen", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["card", "modal", "nav", "badge", "slide"], undefined, { "--cowok-glass-blur": "12px" }],
  ["beam", "beam", "flowing SVG connector beam", "ambient_particles_3d", "ambient_particles_3d", "svg_flow", undefined, "INTERNAL", BOTH_SURFACES, ["section", "hero", "diagram", "card", "slide"], 'data-cowok-motion="beam"', { "--cowok-beam-dur": "3.2s" }],
  ["constellation", "constellation", "interactive constellation node mesh", "ambient_particles_3d", "ambient_particles_3d", "canvas", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "slide"], 'data-cowok-motion="constellation"', { "--cowok-particle-count": "32" }],
  ["particles", "particles", "ambient floating particles", "ambient_particles_3d", "ambient_particles_3d", "canvas", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "slide"], 'data-cowok-motion="particles"', { "--cowok-particle-count": "32" }],
  ["aurora", "aurora", "soft animated aurora glow field", "ambient_particles_3d", "ambient_particles_3d", "canvas", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "card", "slide"], 'data-cowok-motion="aurora"', { "--cowok-aurora-alpha": "0.22" }],
  ["dot-grid-pulse", "dotGridPulse", "architectural dot matrix background", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "card", "slide"], undefined, { "--cowok-grid-gap": "20px" }],
  ["mesh-gradient-drift", "meshGradientDrift", "slow ambient gradient drift", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "slide"], undefined, { "--cowok-drift-dur": "12s" }],
  ["orbital-ring", "orbitalRing", "subtle orbital accent ring", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "icon", "badge", "slide"], undefined, { "--cowok-orbit-dur": "14s" }],
  ["radar-sweep", "radarSweep", "telemetry radar sweep accent", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["kpi", "chart", "card", "slide"], undefined, { "--cowok-radar-dur": "4.5s" }],
  ["hyperframes-play", "hyperframesPlay", "storyboard replay controller", "data_interactive", "ambient_particles_3d", "storyboard", undefined, "INTERNAL", BOTH_SURFACES, ["section", "media", "button", "slide"], 'data-cowok-motion="hyperframes-play"', { "--cowok-hf-dur": "1200ms" }],
  ["hyperframes-scrubber", "hyperframesScrubber", "interactive storyboard timeline scrubber", "data_interactive", "ambient_particles_3d", "storyboard", undefined, "INTERNAL", BOTH_SURFACES, ["section", "media", "input", "slide"], 'data-cowok-motion="hyperframes-scrubber"', { "--cowok-hf-progress": "0" }],
  ["tabs", "tabs", "interactive segmented tab panels", "data_interactive", "ambient_particles_3d", "interactive", undefined, "INTERNAL", APP_ONLY, ["nav", "section", "card", "table"], 'data-cowok-motion="tabs"', { "--cowok-fx-dur": "220ms" }],
  ["pricing-toggle", "pricingToggle", "monthly and annual pricing switch", "data_interactive", "ambient_particles_3d", "interactive", undefined, "INTERNAL", APP_ONLY, ["pricing", "button", "section"], 'data-cowok-motion="pricing-toggle"', { "--cowok-fx-dur": "240ms" }],
  ["modal-open", "modalOpen", "modal dialog open transition", "data_interactive", "ambient_particles_3d", "interactive", undefined, "INTERNAL", APP_ONLY, ["button", "modal", "card"], 'data-cowok-motion="modal-open"', { "--cowok-fx-dur": "200ms" }],
  ["counter", "counter", "animated KPI numeric count-up", "data_interactive", "ambient_particles_3d", "kpi", undefined, "INTERNAL", BOTH_SURFACES, ["kpi", "chart", "card", "slide"], 'data-cowok-motion="counter"', { "--cowok-counter-dur": "760ms" }],
  ["micro-tactile-press", "microTactilePress", "springy tactile button press scale", "hover", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button", "badge", "card", "nav"], 'data-cowok-micro="tactile-press"', { "--cowok-press-scale": "0.97", "--cowok-fx-dur": "140ms" }],
  ["micro-copy-confirm-morph", "microCopyConfirm", "copy button checkmark confirm morph", "data_interactive", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button", "icon", "badge"], 'data-cowok-micro="copy-confirm"', { "--cowok-fx-dur": "220ms" }],
  ["micro-hold-to-confirm", "microHoldConfirm", "press and hold progress fill confirmation", "data_interactive", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button"], 'data-cowok-micro="hold-confirm"', { "--cowok-hold-dur": "900ms" }],
  ["micro-pill-tab-glide", "microPillGlide", "gliding active pill tab indicator", "data_interactive", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["nav", "button", "tabs"], 'data-cowok-micro="pill-glide"', { "--cowok-fx-dur": "240ms" }],
  ["micro-ripple-confirm", "microRippleConfirm", "crisp radial click confirmation ring", "hover", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button", "card", "icon"], 'data-cowok-micro="ripple-confirm"', { "--cowok-fx-dur": "360ms" }],
  ["micro-validation-shake", "microValidationShake", "horizontal micro-shake on validation error", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["input", "form", "button"], 'data-cowok-micro="validation-shake"', { "--cowok-fx-dur": "320ms" }],
  ["micro-floating-label", "microFloatingLabel", "smooth floating input label focus lift", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["input", "form"], 'data-cowok-micro="floating-label"', { "--cowok-fx-dur": "180ms" }],
  ["micro-text-shimmer", "microTextShimmer", "subtle live status text shimmer", "ambient_particles_3d", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", BOTH_SURFACES, ["badge", "text", "kpi", "slide"], 'data-cowok-micro="text-shimmer"', { "--cowok-shimmer-dur": "2.2s" }],
  ["micro-disclosure-spring", "microDisclosureSpring", "smooth accordion disclosure expand", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["card", "section", "list", "table"], 'data-cowok-micro="disclosure-spring"', { "--cowok-fx-dur": "240ms" }],
  ["micro-tooltip-pop", "microTooltipPop", "crisp spring tooltip popover entrance", "hover", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["button", "icon", "badge", "kpi"], 'data-cowok-micro="tooltip-pop"', { "--cowok-fx-dur": "160ms" }],
  ["micro-odometer-number-roll", "microOdometerRoll", "tabular-nums vertical digit odometer roll", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "chart", "pricing", "table", "slide"], 'data-cowok-micro="odometer-roll"', { "--cowok-fx-dur": "420ms" }],
  ["micro-delta-flash-up", "microDeltaFlashUp", "positive KPI delta pulse highlight", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "badge", "table", "slide"], 'data-cowok-micro="delta-flash-up"', { "--cowok-fx-dur": "520ms" }],
  ["micro-delta-flash-down", "microDeltaFlashDown", "negative KPI delta alert pulse", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "badge", "table", "slide"], 'data-cowok-micro="delta-flash-down"', { "--cowok-fx-dur": "520ms" }],
  ["micro-progress-bar-spring", "microProgressSpring", "smooth spring progress fill animation", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "chart", "card", "slide"], 'data-cowok-micro="progress-spring"', { "--cowok-fx-dur": "480ms" }],
  ["icon-anim-bell-ring", "iconBellRing", "hover notification bell swing", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", BOTH_SURFACES, ["icon", "button", "nav", "badge"], 'data-cowok-icon-anim="bell-ring"', { "--cowok-icon-dur": "420ms" }],
  ["icon-anim-check-draw", "iconCheckDraw", "stroke-dashoffset checkmark draw", "entrance", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", BOTH_SURFACES, ["icon", "button", "badge", "slide"], 'data-cowok-icon-anim="check-draw"', { "--cowok-icon-dur": "360ms" }],
  ["icon-anim-arrow-nudge", "iconArrowNudge", "directional arrow hover nudge", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", APP_ONLY, ["icon", "button", "nav", "card"], 'data-cowok-icon-anim="arrow-nudge"', { "--cowok-icon-dur": "200ms" }],
  ["icon-anim-sparkle-pop", "iconSparklePop", "AI sparkle gentle rotate and scale pop", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", BOTH_SURFACES, ["icon", "button", "badge", "slide"], 'data-cowok-icon-anim="sparkle-pop"', { "--cowok-icon-dur": "320ms" }],
  ["icon-anim-refresh-spin", "iconRefreshSpin", "single crisp refresh icon turn", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", APP_ONLY, ["icon", "button"], 'data-cowok-icon-anim="refresh-spin"', { "--cowok-icon-dur": "460ms" }],
  ["icon-anim-heart-pulse", "iconHeartPulse", "favorite heart double-beat pulse", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", APP_ONLY, ["icon", "button", "badge"], 'data-cowok-icon-anim="heart-pulse"', { "--cowok-icon-dur": "380ms" }],
  ["micro-toast-stack-glide", "microToastStack", "stacked toast glide entrance physics", "entrance", "micro_interactions", "toast_drawer_physics", "emilkowalski/sonner", "MIT", APP_ONLY, ["modal", "badge", "card"], 'data-cowok-micro="toast-stack"', { "--cowok-fx-dur": "260ms" }],
  ["micro-drawer-sheet-spring", "microDrawerSpring", "smooth bottom or side drawer sheet spring", "entrance", "micro_interactions", "toast_drawer_physics", "emilkowalski/vaul", "MIT", APP_ONLY, ["modal", "drawer", "card"], 'data-cowok-micro="drawer-spring"', { "--cowok-fx-dur": "300ms" }],
  ["micro-badge-status-ping", "microStatusPing", "live status indicator subtle ping", "ambient_particles_3d", "micro_interactions", "toast_drawer_physics", "emilkowalski/sonner", "MIT", BOTH_SURFACES, ["badge", "kpi", "nav", "slide"], 'data-cowok-micro="status-ping"', { "--cowok-fx-dur": "1.8s" }],
  ["micro-swipe-dismiss-snap", "microSwipeSnap", "snappy swipe-to-dismiss card physics", "data_interactive", "micro_interactions", "toast_drawer_physics", "emilkowalski/vaul", "MIT", APP_ONLY, ["modal", "card", "drawer"], 'data-cowok-micro="swipe-snap"', { "--cowok-fx-dur": "240ms" }],
];

export const DEFAULT_MASTER_FX_CATALOG: readonly CatalogMaterialItem[] = FX_CATALOG_SEEDS.map((seed) => {
  const [id, i18nKey, promptTerm, fxChannel, uiGroup, subGroup, upstreamRepo, license, surfaces, contexts, rawAttr, cssVars] = seed;
  const attrs = parseRustMotionAttr(rawAttr);
  return {
    id, slug: id, titleKey: `editPlane.fx.items.${i18nKey}.title`, plainDescriptionKey: `editPlane.fx.items.${i18nKey}.desc`,
    title: id.replace(/-/g, " "), plainDescription: promptTerm, promptTerm, materialKind: "fx_single", fxChannel, uiGroup,
    subGroup, upstreamRepo, license, allowedSurfaces: [...surfaces], allowedContexts: [...contexts], cssVars,
    motionAttr: attrs.motionAttr, microAttr: attrs.microAttr, iconAnimAttr: attrs.iconAnimAttr,
  };
});
