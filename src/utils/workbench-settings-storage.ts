// @story 04.1, 04.2, 16.6, 19.1
// @implements AC-03, AC-05 (Shared Workbench Settings Storage Helper — Zero-Secret Local Prefs)
import { getGlobalLocale, setGlobalLocale } from "../hooks/useTranslation";
import {
  DEFAULT_PERFORMANCE_PREFS,
  PerformancePrefsSchema,
  UiDensitySchema,
  UpdateChannelSchema,
  VerifiedLicenseSummarySchema,
  type PerformancePrefs,
  type UiDensity,
  type UpdateChannel,
  type VerifiedLicenseSummary,
} from "../lib/validations/settings-workspace";

export type WorkbenchThemeMode = "warm" | "dim" | "night" | "night-low" | "monochrome";
export type DefaultExportFormat = "html" | "svg" | "json" | "pdf" | "pptx" | "figma";

export interface PersistedWorkbenchSettingsData {
  theme: WorkbenchThemeMode;
  locale: string;
  fontSize: string;
  uiDensity: UiDensity;
  defaultModel: string;
  reasoningEffort: string;
  defaultExportFormat?: DefaultExportFormat;
  byosEndpoint: string;
  autoContextSlice: boolean;
  sceneviewOptIn?: boolean;
  optionalRepoPacks?: string[];
  performancePrefs: PerformancePrefs;
  updateChannel: UpdateChannel;
  verifiedLicenseSummary: VerifiedLicenseSummary | null;
}

export const WORKBENCH_SETTINGS_STORAGE_KEY = "cowok:workbench:settings";

const VALID_THEMES = new Set<string>(["warm", "dim", "night", "night-low", "monochrome"]);
const VALID_EXPORT_FORMATS = new Set<string>(["html", "svg", "json", "pdf", "pptx", "figma"]);

function pickString(val: unknown): string | undefined {
  return typeof val === "string" ? val : undefined;
}

function sanitizeTheme(val: unknown): WorkbenchThemeMode | undefined {
  return typeof val === "string" && VALID_THEMES.has(val) ? (val as WorkbenchThemeMode) : undefined;
}

function sanitizeExportFormat(val: unknown): DefaultExportFormat | undefined {
  if (val === undefined) return undefined;
  return typeof val === "string" && VALID_EXPORT_FORMATS.has(val)
    ? (val as DefaultExportFormat)
    : "html";
}

function sanitizeDefaultModel(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  return val === "cowok-swarm" ? "" : val;
}

function sanitizeOptionalPacks(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  return val.filter((item): item is string => typeof item === "string");
}

function sanitizeLicenseSummary(val: unknown): VerifiedLicenseSummary | null {
  if (!val) return null;
  const parsed = VerifiedLicenseSummarySchema.safeParse(val);
  return parsed.success ? parsed.data : null;
}

function sanitizePerfPrefs(val: unknown): PerformancePrefs {
  const parsed = PerformancePrefsSchema.safeParse(val);
  return parsed.success ? parsed.data : { ...DEFAULT_PERFORMANCE_PREFS };
}

function sanitizeUiDensity(val: unknown): UiDensity {
  const parsed = UiDensitySchema.safeParse(val);
  return parsed.success ? parsed.data : "comfortable";
}

function sanitizeUpdateChannel(val: unknown): UpdateChannel {
  const parsed = UpdateChannelSchema.safeParse(val);
  return parsed.success ? parsed.data : "stable";
}

function assignOptionalStringFields(
  raw: Record<string, unknown>,
  target: Partial<PersistedWorkbenchSettingsData>
): void {
  const theme = sanitizeTheme(raw.theme);
  if (theme) target.theme = theme;
  const locale = pickString(raw.locale);
  if (locale) target.locale = locale;
  const fontSize = pickString(raw.fontSize);
  if (fontSize) target.fontSize = fontSize;
  const model = sanitizeDefaultModel(raw.defaultModel);
  if (model !== undefined) target.defaultModel = model;
  const reasoning = pickString(raw.reasoningEffort);
  if (reasoning) target.reasoningEffort = reasoning;
  const exportFmt = sanitizeExportFormat(raw.defaultExportFormat);
  if (exportFmt) target.defaultExportFormat = exportFmt;
  const byos = pickString(raw.byosEndpoint);
  if (byos !== undefined) target.byosEndpoint = byos;
}

function sanitizeLoadedSettings(raw: Record<string, unknown>): Partial<PersistedWorkbenchSettingsData> {
  const sanitized: Partial<PersistedWorkbenchSettingsData> = {
    uiDensity: sanitizeUiDensity(raw.uiDensity),
    performancePrefs: sanitizePerfPrefs(raw.performancePrefs),
    updateChannel: sanitizeUpdateChannel(raw.updateChannel),
    verifiedLicenseSummary: sanitizeLicenseSummary(raw.verifiedLicenseSummary),
  };
  assignOptionalStringFields(raw, sanitized);
  if (typeof raw.autoContextSlice === "boolean") sanitized.autoContextSlice = raw.autoContextSlice;
  if (typeof raw.sceneviewOptIn === "boolean") sanitized.sceneviewOptIn = raw.sceneviewOptIn;
  const packs = sanitizeOptionalPacks(raw.optionalRepoPacks);
  if (packs) sanitized.optionalRepoPacks = packs;
  return sanitized;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

export function loadPersistedSettings(): Partial<PersistedWorkbenchSettingsData> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(WORKBENCH_SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    return sanitizeLoadedSettings(parsed);
  } catch {
    return {};
  }
}

function resolveDefaultByosEndpoint(): string {
  if (typeof import.meta === "undefined") return "";
  return import.meta.env?.VITE_DEFAULT_BYOS_ENDPOINT || "";
}

function resolveAutoContextSlice(
  patch: Partial<PersistedWorkbenchSettingsData>,
  prev: Partial<PersistedWorkbenchSettingsData>,
  fallback: boolean
): boolean {
  if (patch.autoContextSlice !== undefined) return patch.autoContextSlice;
  if (patch.performancePrefs?.autoContextSlice !== undefined) return patch.performancePrefs.autoContextSlice;
  if (prev.autoContextSlice !== undefined) return prev.autoContextSlice;
  return fallback;
}

function resolveLicenseForSave(
  patch: Partial<PersistedWorkbenchSettingsData>,
  prev: Partial<PersistedWorkbenchSettingsData>
): VerifiedLicenseSummary | null {
  const raw =
    patch.verifiedLicenseSummary !== undefined
      ? patch.verifiedLicenseSummary
      : prev.verifiedLicenseSummary;
  return sanitizeLicenseSummary(raw);
}

function pickThree<T>(primary: T | undefined, secondary: T | undefined, fallback: T): T {
  if (primary !== undefined) return primary;
  if (secondary !== undefined) return secondary;
  return fallback;
}

function buildSafePersistedPayload(
  patch: Partial<PersistedWorkbenchSettingsData>,
  prev: Partial<PersistedWorkbenchSettingsData>
): PersistedWorkbenchSettingsData {
  const perf = sanitizePerfPrefs(pickThree(patch.performancePrefs, prev.performancePrefs, DEFAULT_PERFORMANCE_PREFS));
  const autoSlice = resolveAutoContextSlice(patch, prev, perf.autoContextSlice);
  return {
    theme: pickThree(sanitizeTheme(patch.theme), sanitizeTheme(prev.theme), "warm"),
    locale: pickThree(pickString(patch.locale), pickString(prev.locale), "vi-VN"),
    fontSize: pickThree(pickString(patch.fontSize), pickString(prev.fontSize), "13px"),
    uiDensity: sanitizeUiDensity(pickThree(patch.uiDensity, prev.uiDensity, "comfortable")),
    defaultModel: pickThree(sanitizeDefaultModel(patch.defaultModel), sanitizeDefaultModel(prev.defaultModel), ""),
    reasoningEffort: pickThree(pickString(patch.reasoningEffort), pickString(prev.reasoningEffort), "auto"),
    defaultExportFormat: pickThree(sanitizeExportFormat(patch.defaultExportFormat), sanitizeExportFormat(prev.defaultExportFormat), "html"),
    byosEndpoint: pickThree(pickString(patch.byosEndpoint), pickString(prev.byosEndpoint), resolveDefaultByosEndpoint()),
    autoContextSlice: autoSlice,
    sceneviewOptIn: pickThree(
      typeof patch.sceneviewOptIn === "boolean" ? patch.sceneviewOptIn : undefined,
      typeof prev.sceneviewOptIn === "boolean" ? prev.sceneviewOptIn : undefined,
      false
    ),
    optionalRepoPacks: pickThree(sanitizeOptionalPacks(patch.optionalRepoPacks), sanitizeOptionalPacks(prev.optionalRepoPacks), []),
    performancePrefs: { ...perf, autoContextSlice: autoSlice },
    updateChannel: sanitizeUpdateChannel(pickThree(patch.updateChannel, prev.updateChannel, "stable")),
    verifiedLicenseSummary: resolveLicenseForSave(patch, prev),
  };
}

export function savePersistedSettings(patch: Partial<PersistedWorkbenchSettingsData>): void {
  if (typeof window === "undefined") return;
  try {
    const prev = loadPersistedSettings();
    const safeNext = buildSafePersistedPayload(patch, prev);
    window.localStorage.setItem(WORKBENCH_SETTINGS_STORAGE_KEY, JSON.stringify(safeNext));
    window.dispatchEvent(new CustomEvent("cowok:settings-changed", { detail: safeNext }));
  } catch {
    // Storage restricted in test sandbox
  }
}

export function resolveWebResearchRuntimeFlags(
  prefs?: Partial<Pick<PerformancePrefs, "webResearchEnabled" | "agyAllowWebSearch">>
): { webResearchEnabled: boolean; agyAllowWebSearch: boolean } {
  const webResearchEnabled = prefs?.webResearchEnabled ?? DEFAULT_PERFORMANCE_PREFS.webResearchEnabled;
  const agyAllowWebSearch = webResearchEnabled
    ? (prefs?.agyAllowWebSearch ?? DEFAULT_PERFORMANCE_PREFS.agyAllowWebSearch)
    : false;
  return { webResearchEnabled, agyAllowWebSearch };
}

export { getGlobalLocale, setGlobalLocale };
