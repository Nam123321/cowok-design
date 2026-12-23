// @story 16.6, 18.4, 19.1
// @implements Unified 7-Tab Settings Shell with Horizontal Sub-Tabs & Legacy Deep-Link Compatibility
import { z } from "zod";

export const SETTINGS_STUDIO_TABS = [
  "general",
  "ai",
  "extensions",
] as const;

export const SETTINGS_APPLICATION_TABS = [
  "observability",
  "privacy",
  "license",
  "support",
] as const;

export const SettingsTabIdSchema = z.enum([
  ...SETTINGS_STUDIO_TABS,
  ...SETTINGS_APPLICATION_TABS,
]);
export type SettingsTabId = z.infer<typeof SettingsTabIdSchema>;

export const SETTINGS_SUBTABS_BY_TAB = {
  general: ["general", "appearance", "account"],
  ai: ["agents", "quota", "performance"],
  extensions: ["plugins", "mcp", "automations", "lessons"],
  observability: ["overview", "session"],
  privacy: [],
  license: ["license", "updates"],
  support: ["submit", "history"],
} as const;

export type GeneralSubTabId = (typeof SETTINGS_SUBTABS_BY_TAB.general)[number];
export type AiSubTabId = (typeof SETTINGS_SUBTABS_BY_TAB.ai)[number];
export type ExtensionsSubTabId = (typeof SETTINGS_SUBTABS_BY_TAB.extensions)[number];
export type ObservabilitySubTabId = (typeof SETTINGS_SUBTABS_BY_TAB.observability)[number];
export type LicenseSubTabId = (typeof SETTINGS_SUBTABS_BY_TAB.license)[number];
export type SupportSubTabId = (typeof SETTINGS_SUBTABS_BY_TAB.support)[number];

export type SettingsSubTabId =
  | GeneralSubTabId
  | AiSubTabId
  | ExtensionsSubTabId
  | ObservabilitySubTabId
  | LicenseSubTabId
  | SupportSubTabId;

export type LegacySettingsTabId =
  | SettingsTabId
  | "models"
  | "agents"
  | "appearance"
  | "account"
  | "quota"
  | "usage"
  | "performance"
  | "plugins"
  | "mcp"
  | "automations"
  | "cron"
  | "lessons"
  | "learn"
  | "telemetry"
  | "updates";

export interface ResolvedSettingsRoute {
  tab: SettingsTabId;
  subTab: SettingsSubTabId | null;
}

export const UiDensitySchema = z.enum(["compact", "comfortable"]);
export type UiDensity = z.infer<typeof UiDensitySchema>;

export const UpdateChannelSchema = z.enum(["stable", "beta", "canary"]);
export type UpdateChannel = z.infer<typeof UpdateChannelSchema>;

export const QC_CONCURRENCY_MIN = 1;
export const QC_CONCURRENCY_MAX = 4;
export const QC_CONCURRENCY_DEFAULT = 2;

export const EXECUTION_TIMEOUT_MIN_MINUTES = 5;
export const EXECUTION_TIMEOUT_MAX_MINUTES = 60;
export const EXECUTION_TIMEOUT_DEFAULT_MINUTES = 15;

export const PerformancePrefsSchema = z.object({
  autoContextSlice: z.boolean().default(true),
  qcConcurrencyLimit: z
    .number()
    .int()
    .min(QC_CONCURRENCY_MIN)
    .max(QC_CONCURRENCY_MAX)
    .default(QC_CONCURRENCY_DEFAULT),
  executionTimeoutMinutes: z
    .number()
    .int()
    .min(EXECUTION_TIMEOUT_MIN_MINUTES)
    .max(EXECUTION_TIMEOUT_MAX_MINUTES)
    .default(EXECUTION_TIMEOUT_DEFAULT_MINUTES),
  reduceMotion: z.boolean().default(false),
  hardwareAcceleration: z.boolean().default(true),
  spellCheckEnabled: z.boolean().default(false),
  webResearchEnabled: z.boolean().default(true),
  agyAllowWebSearch: z.boolean().default(false),
});
export type PerformancePrefs = z.infer<typeof PerformancePrefsSchema>;

export const VerifiedLicenseSummarySchema = z.object({
  licenseId: z.string().min(1),
  orgName: z.string().min(1),
  planTier: z.string().min(1),
  expiresAtMs: z.number().int().nonnegative().nullable(),
  verifiedAtMs: z.number().int().nonnegative(),
});
export type VerifiedLicenseSummary = z.infer<typeof VerifiedLicenseSummarySchema>;

export const DEFAULT_PERFORMANCE_PREFS: PerformancePrefs = {
  autoContextSlice: true,
  qcConcurrencyLimit: 2,
  executionTimeoutMinutes: EXECUTION_TIMEOUT_DEFAULT_MINUTES,
  reduceMotion: false,
  hardwareAcceleration: true,
  spellCheckEnabled: false,
  webResearchEnabled: true,
  agyAllowWebSearch: false,
};

const LEGACY_TAB_MAP: Record<string, ResolvedSettingsRoute> = {
  general: { tab: "general", subTab: "general" },
  appearance: { tab: "general", subTab: "appearance" },
  account: { tab: "general", subTab: "account" },
  ai: { tab: "ai", subTab: "agents" },
  agents: { tab: "ai", subTab: "agents" },
  models: { tab: "ai", subTab: "agents" },
  quota: { tab: "ai", subTab: "quota" },
  usage: { tab: "ai", subTab: "quota" },
  performance: { tab: "ai", subTab: "performance" },
  extensions: { tab: "extensions", subTab: "plugins" },
  plugins: { tab: "extensions", subTab: "plugins" },
  learn: { tab: "extensions", subTab: "plugins" },
  mcp: { tab: "extensions", subTab: "mcp" },
  automations: { tab: "extensions", subTab: "automations" },
  cron: { tab: "extensions", subTab: "automations" },
  lessons: { tab: "extensions", subTab: "lessons" },
  observability: { tab: "observability", subTab: "overview" },
  telemetry: { tab: "observability", subTab: "overview" },
  privacy: { tab: "privacy", subTab: null },
  license: { tab: "license", subTab: "license" },
  updates: { tab: "license", subTab: "updates" },
  support: { tab: "support", subTab: "submit" },
};

export function getDefaultSubTab(tab: SettingsTabId): SettingsSubTabId | null {
  const list = SETTINGS_SUBTABS_BY_TAB[tab];
  return list.length > 0 ? (list[0] as SettingsSubTabId) : null;
}

export function isValidSubTabForTab(
  tab: SettingsTabId,
  candidate?: string | null
): candidate is SettingsSubTabId {
  if (!candidate) return false;
  const list: readonly string[] = SETTINGS_SUBTABS_BY_TAB[tab];
  return list.includes(candidate.trim().toLowerCase());
}

/** Resolves any canonical or legacy tab + optional sub-tab into a valid 7-tab route. */
export function resolveSettingsRoute(
  rawTab?: string | null,
  rawSub?: string | null
): ResolvedSettingsRoute {
  const key = (rawTab || "").trim().toLowerCase();
  const base = LEGACY_TAB_MAP[key] ?? { tab: "general" as SettingsTabId, subTab: "general" as SettingsSubTabId };
  const subKey = (rawSub || "").trim().toLowerCase();
  if (subKey && isValidSubTabForTab(base.tab, subKey)) {
    return { tab: base.tab, subTab: subKey as SettingsSubTabId };
  }
  return base;
}

/** Maps legacy tab identifiers and unknown values safely to one of the 7 canonical top-level tabs. */
export function normalizeSettingsTab(raw?: string | null): SettingsTabId {
  return resolveSettingsRoute(raw).tab;
}
