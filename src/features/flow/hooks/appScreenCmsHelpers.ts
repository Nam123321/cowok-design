// @story 04.1, 05.1, 06.2
// @implements AC-03, AC-07 (Pure Helpers for Per-Screen App HTML CMS State)
import type { WordingSlotDto } from "../../../lib/validations/presentation";
import type { WorkbenchNode } from "../store/flow-workbench-types";
import {
  resolveScreenPreviewData,
  type ScreenPreviewData,
  type SlidePhaseItem,
} from "../components/companion-canvas-data";
import { computeEffectivePatchStack, type PatchHistoryEntryLike } from "../../../lib/sketch-polish-occ-store";
import type { ExtendedFfPatchPayload } from "../utils/sandbox-bridge-protocol";

export const MAX_FIELD_CHARS = 8_000;
export const APP_CMS_STORAGE_PREFIX = "cowok:app-cms:v2";
export const FORBIDDEN_RECORD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface AppCmsStorageScope {
  tenantId?: string | null;
  projectId?: string | null;
}

export function buildAppCmsStorageKey(scope?: AppCmsStorageScope): string {
  const safeTenant = (scope?.tenantId?.trim() || "default").replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeProject = (scope?.projectId?.trim() || "draft").replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${APP_CMS_STORAGE_PREFIX}:${safeTenant}:${safeProject}`;
}

function sanitizeStringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === "string" && !FORBIDDEN_RECORD_KEYS.has(k) && typeof v === "string") {
      clean[k] = v.slice(0, MAX_FIELD_CHARS);
    }
  }
  return clean;
}

function sanitizeElementPatchRecord(raw: unknown): Record<string, ExtendedFfPatchPayload> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: Record<string, ExtendedFfPatchPayload> = {};
  for (const [ffId, patch] of Object.entries(raw)) {
    if (
      typeof ffId === "string" &&
      !FORBIDDEN_RECORD_KEYS.has(ffId.toLowerCase()) &&
      patch &&
      typeof patch === "object" &&
      !Array.isArray(patch)
    ) {
      clean[ffId] = patch as ExtendedFfPatchPayload;
    }
  }
  return clean;
}

export function readPersistedAppCmsState(scope?: AppCmsStorageScope): {
  overrides: Record<string, Record<string, string>>;
  notes: Record<string, string>;
  elementPatches: Record<string, ExtendedFfPatchPayload>;
} {
  if (typeof window === "undefined") return { overrides: {}, notes: {}, elementPatches: {} };
  try {
    const raw = window.localStorage?.getItem(buildAppCmsStorageKey(scope));
    if (!raw) return { overrides: {}, notes: {}, elementPatches: {} };
    const parsed = JSON.parse(raw) as { overrides?: unknown; notes?: unknown; elementPatches?: unknown };
    const overrides: Record<string, Record<string, string>> = {};
    if (parsed?.overrides && typeof parsed.overrides === "object" && !Array.isArray(parsed.overrides)) {
      for (const [screenKey, fields] of Object.entries(parsed.overrides)) {
        if (typeof screenKey === "string" && !FORBIDDEN_RECORD_KEYS.has(screenKey)) {
          overrides[screenKey] = sanitizeStringRecord(fields);
        }
      }
    }
    return {
      overrides,
      notes: sanitizeStringRecord(parsed?.notes),
      elementPatches: sanitizeElementPatchRecord(parsed?.elementPatches),
    };
  } catch {
    return { overrides: {}, notes: {}, elementPatches: {} };
  }
}

export function writePersistedAppCmsState(opts: {
  tenantId?: string | null;
  projectId?: string | null;
  overrides?: Record<string, Record<string, string>>;
  notes?: Record<string, string>;
  elementPatches?: Record<string, ExtendedFfPatchPayload>;
}): void {
  if (typeof window === "undefined") return;
  try {
    const scope = { tenantId: opts.tenantId, projectId: opts.projectId };
    const key = buildAppCmsStorageKey(scope);
    const prev = opts.overrides === undefined || opts.notes === undefined || opts.elementPatches === undefined
      ? readPersistedAppCmsState(scope)
      : null;
    const payload = {
      overrides: opts.overrides ?? prev?.overrides ?? {},
      notes: opts.notes ?? prev?.notes ?? {},
      elementPatches: opts.elementPatches ?? prev?.elementPatches ?? {},
    };
    window.localStorage?.setItem(key, JSON.stringify(payload));
  } catch { /* ignore storage quota errors */ }
}

export function extractOverridesFromPatches(
  patches: ReadonlyArray<PatchHistoryEntryLike>
): Record<string, string> {
  const effectiveStack = computeEffectivePatchStack(patches);
  const out: Record<string, string> = {};
  for (const patch of effectiveStack) {
    if (patch.opKind !== "TEXT_EDIT" || typeof patch.payloadJson?.text !== "string") continue;
    if (FORBIDDEN_RECORD_KEYS.has(patch.ffId.toLowerCase())) continue;
    out[patch.ffId] = patch.payloadJson.text.slice(0, MAX_FIELD_CHARS);
  }
  return out;
}

export function applyOverrideUpdate(
  prev: Record<string, Record<string, string>>,
  screenKey: string,
  ffId: string,
  nextValue: string | undefined
): Record<string, Record<string, string>> {
  const nextScreen = { ...(prev[screenKey] ?? {}) };
  if (nextValue === undefined) {
    delete nextScreen[ffId];
  } else {
    nextScreen[ffId] = nextValue;
  }
  return { ...prev, [screenKey]: nextScreen };
}

export interface AppScreenUndoEntry {
  screenKey: string;
  ffId: string;
  previousValue: string;
  nextValue: string;
}

export const DEFAULT_PREVIEW_CURRENCY = "USD";

export function applyScreenFieldOverrides(
  base: ScreenPreviewData,
  overrides: Record<string, string>,
  formattedAmount: string
): ScreenPreviewData {
  return {
    ...base,
    eyebrow: overrides["ff-slide-eyebrow"] ?? base.eyebrow,
    headline: overrides["ff-slide-headline"] ?? base.headline,
    subtitle: overrides["ff-slide-subtitle"] ?? base.subtitle,
    kpi1Label: overrides["ff-kpi-1-label"] ?? base.kpi1Label,
    kpi2Label: overrides["ff-kpi-2-label"] ?? base.kpi2Label,
    kpi3Label: overrides["ff-kpi-3-label"] ?? base.kpi3Label,
    kpi1Display: overrides["ff-kpi-1-val"] ?? base.kpi1Display ?? formattedAmount,
    statusText: overrides["ff-kpi-2-val"] ?? base.statusText,
    latency: overrides["ff-kpi-3-val"] ?? base.latency,
    actionTitle: overrides["ff-action-title"] ?? base.actionTitle,
    actionHint: overrides["ff-action-hint"] ?? base.actionHint,
    ctaLabel: overrides["ff-action-cta"] ?? base.ctaLabel,
  };
}

export function buildAppScreenSlots(opts: {
  screenKey: string;
  data: ScreenPreviewData;
  formattedAmount: string;
  kpiLabels: { kpi1Label: string; kpi2Label: string; kpi3Label: string };
  t: (k: string, f: string) => string;
}): WordingSlotDto[] {
  const { screenKey, data, formattedAmount, kpiLabels, t } = opts;
  const defs: Array<{ ffId: string; slotLabel: string; slotKind: WordingSlotDto["slotKind"]; textValue: string }> = [
    { ffId: "ff-slide-eyebrow", slotLabel: t("presentation.cms.slotKind.eyebrow", "Eyebrow Tag"), slotKind: "text", textValue: data.eyebrow },
    { ffId: "ff-slide-headline", slotLabel: t("presentation.cms.slotKind.heading", "Headline"), slotKind: "heading", textValue: data.headline },
    { ffId: "ff-slide-subtitle", slotLabel: t("presentation.cms.slotKind.text", "Subtitle"), slotKind: "text", textValue: data.subtitle },
    { ffId: "ff-kpi-1-label", slotLabel: t("canvas.previewKpiLabelSlot1", "KPI 1 Label"), slotKind: "text", textValue: data.kpi1Label || kpiLabels.kpi1Label },
    { ffId: "ff-kpi-1-val", slotLabel: data.kpi1Label || kpiLabels.kpi1Label, slotKind: "metric", textValue: data.kpi1Display ?? formattedAmount },
    { ffId: "ff-kpi-2-label", slotLabel: t("canvas.previewKpiLabelSlot2", "KPI 2 Label"), slotKind: "text", textValue: data.kpi2Label || kpiLabels.kpi2Label },
    { ffId: "ff-kpi-2-val", slotLabel: data.kpi2Label || kpiLabels.kpi2Label, slotKind: "metric", textValue: data.statusText },
    { ffId: "ff-kpi-3-label", slotLabel: t("canvas.previewKpiLabelSlot3", "KPI 3 Label"), slotKind: "text", textValue: data.kpi3Label || kpiLabels.kpi3Label },
    { ffId: "ff-kpi-3-val", slotLabel: data.kpi3Label || kpiLabels.kpi3Label, slotKind: "metric", textValue: data.latency },
    { ffId: "ff-action-title", slotLabel: t("canvas.previewActionTitle", "Primary Action Title"), slotKind: "text", textValue: data.actionTitle },
    { ffId: "ff-action-hint", slotLabel: t("canvas.previewActionHint", "Action Hint"), slotKind: "text", textValue: data.actionHint ?? "" },
    { ffId: "ff-action-cta", slotLabel: t("canvas.previewActionCta", "CTA Button Label"), slotKind: "text", textValue: data.ctaLabel },
  ];
  return defs.map((d, idx) => ({
    id: `app-${screenKey}-${d.ffId}`,
    slideId: screenKey,
    ffId: d.ffId,
    slotLabel: d.slotLabel,
    slotKind: d.slotKind,
    textValue: d.textValue,
    chartsJson: "",
    safeStylesJson: "{}",
    updatedBy: "human",
    astRevision: idx + 1,
    updatedAt: 0,
  }));
}

export function buildAppScreenCards(opts: {
  nodes: WorkbenchNode[];
  activeScreenKey: string;
  baseScreenData: ScreenPreviewData;
  overridesByScreen: Record<string, Record<string, string>>;
  synthLabels: { kpiRoute: string; kpiState: string; kpiType: string; actionHint: string; ctaOpen: string };
}): SlidePhaseItem[] {
  const { nodes, activeScreenKey, baseScreenData, overridesByScreen, synthLabels } = opts;
  if (nodes.length === 0) {
    const ov = overridesByScreen[activeScreenKey] ?? {};
    return [
      {
        id: activeScreenKey,
        code: baseScreenData.eyebrow.split(" ")[0] || "SCR",
        title: ov["ff-slide-headline"] ?? baseScreenData.headline,
        headline: ov["ff-slide-headline"] ?? baseScreenData.headline,
        subtitle: ov["ff-slide-subtitle"] ?? baseScreenData.subtitle,
        kpi1: baseScreenData.amount,
        kpi2: ov["ff-kpi-2-val"] ?? baseScreenData.statusText,
        kpi3: ov["ff-kpi-3-val"] ?? baseScreenData.latency,
      },
    ];
  }
  return nodes.map((n) => {
    const preview = resolveScreenPreviewData(n, n.id, synthLabels);
    const ov = overridesByScreen[n.id] ?? {};
    const headline = ov["ff-slide-headline"] ?? preview.headline;
    return {
      id: n.id,
      code: `${n.screenKey} · ${n.routePath || "/"}`,
      title: n.title || headline,
      headline,
      subtitle: ov["ff-slide-subtitle"] ?? preview.subtitle,
      kpi1: preview.amount,
      kpi2: ov["ff-kpi-2-val"] ?? preview.statusText,
      kpi3: ov["ff-kpi-3-val"] ?? preview.latency,
    };
  });
}
