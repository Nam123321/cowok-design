// @story 16.6
// @implements AC-01, AC-02, AC-05 (Production Settings Workspace Zod Contracts & Tab Normalization)
import { z } from "zod";

export const SETTINGS_STUDIO_TABS = [
  "agents",
  "general",
  "appearance",
  "performance",
  "automations",
] as const;

export const SETTINGS_APPLICATION_TABS = [
  "account",
  "mcp",
  "privacy",
  "usage",
  "license",
  "support",
  "updates",
] as const;

export const SettingsTabIdSchema = z.enum([
  ...SETTINGS_STUDIO_TABS,
  ...SETTINGS_APPLICATION_TABS,
]);
export type SettingsTabId = z.infer<typeof SettingsTabIdSchema>;
export type LegacySettingsTabId = SettingsTabId | "models";

export const UiDensitySchema = z.enum(["compact", "comfortable"]);
export type UiDensity = z.infer<typeof UiDensitySchema>;

export const UpdateChannelSchema = z.enum(["stable", "beta", "canary"]);
export type UpdateChannel = z.infer<typeof UpdateChannelSchema>;

export const QC_CONCURRENCY_MIN = 1;
export const QC_CONCURRENCY_MAX = 4;
export const QC_CONCURRENCY_DEFAULT = 2;

export const PerformancePrefsSchema = z.object({
  autoContextSlice: z.boolean().default(true),
  qcConcurrencyLimit: z.number().int().min(QC_CONCURRENCY_MIN).max(QC_CONCURRENCY_MAX).default(QC_CONCURRENCY_DEFAULT),
  reduceMotion: z.boolean().default(false),
  hardwareAcceleration: z.boolean().default(true),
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
  reduceMotion: false,
  hardwareAcceleration: true,
};

/** Maps legacy tab identifiers ("models" -> "agents") and unknown values safely to "agents". */
export function normalizeSettingsTab(raw?: string | null): SettingsTabId {
  if (!raw) return "agents";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "models") return "agents";
  const parsed = SettingsTabIdSchema.safeParse(normalized);
  return parsed.success ? parsed.data : "agents";
}
