import { z } from "zod";

export const CanonicalViewportPresetSchema = z.enum([
  "desktop-1440",
  "laptop-1280x720",
  "tablet-768",
  "fold-inner-712",
  "mobile-390",
  "fold-outer-344",
]);
export const ViewportPresetSchema = z.preprocess((val) => {
  if (typeof val !== "string") return val;
  const v = val.trim().toLowerCase();
  if (!v || v === "desktop" || v === "desktop-1440") return "desktop-1440";
  if (v === "laptop" || v === "laptop-1280" || v === "laptop-1280x720" || v === "1280x720") return "laptop-1280x720";
  if (v === "tablet" || v === "tablet-768") return "tablet-768";
  if (v === "fold-inner" || v === "fold-inner-712") return "fold-inner-712";
  if (v === "mobile" || v === "mobile-390") return "mobile-390";
  if (v === "fold-outer" || v === "fold-outer-344") return "fold-outer-344";
  return val.trim();
}, CanonicalViewportPresetSchema);
export type ViewportPreset = z.infer<typeof CanonicalViewportPresetSchema>;

const DESKTOP_WIDTH = 1440;
const DESKTOP_HEIGHT = 900;
const DESKTOP_SCALE = 0.55;
const MIN_BOOT_SECRET_LEN = 16;

const LAPTOP_WIDTH = 1280;
const LAPTOP_HEIGHT = 720;
const LAPTOP_SCALE = 0.62;

const TABLET_WIDTH = 768;
const TABLET_HEIGHT = 1024;
const TABLET_SCALE = 0.75;

const FOLD_INNER_WIDTH = 712;
const FOLD_INNER_HEIGHT = 884;
const FOLD_INNER_SCALE = 0.78;

const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;
const MOBILE_SCALE = 1.0;

const FOLD_OUTER_WIDTH = 344;
const FOLD_OUTER_HEIGHT = 882;
const FOLD_OUTER_SCALE = 1.0;

export interface ViewportConfig {
  preset: ViewportPreset;
  label: string;
  width: number;
  height: number;
  scale: number;
}

export const VIEWPORT_PRESETS: Record<ViewportPreset, ViewportConfig> = {
  "desktop-1440": {
    preset: "desktop-1440",
    label: "Desktop",
    width: DESKTOP_WIDTH,
    height: DESKTOP_HEIGHT,
    scale: DESKTOP_SCALE,
  },
  "laptop-1280x720": {
    preset: "laptop-1280x720",
    label: "Laptop 1280×720",
    width: LAPTOP_WIDTH,
    height: LAPTOP_HEIGHT,
    scale: LAPTOP_SCALE,
  },
  "tablet-768": {
    preset: "tablet-768",
    label: "Tablet",
    width: TABLET_WIDTH,
    height: TABLET_HEIGHT,
    scale: TABLET_SCALE,
  },
  "fold-inner-712": {
    preset: "fold-inner-712",
    label: "Foldable Inner",
    width: FOLD_INNER_WIDTH,
    height: FOLD_INNER_HEIGHT,
    scale: FOLD_INNER_SCALE,
  },
  "mobile-390": {
    preset: "mobile-390",
    label: "Mobile",
    width: MOBILE_WIDTH,
    height: MOBILE_HEIGHT,
    scale: MOBILE_SCALE,
  },
  "fold-outer-344": {
    preset: "fold-outer-344",
    label: "Foldable Outer",
    width: FOLD_OUTER_WIDTH,
    height: FOLD_OUTER_HEIGHT,
    scale: FOLD_OUTER_SCALE,
  },
};

export function normalizeViewportPreset(raw?: string | null): ViewportPreset {
  const val = (raw ?? "").trim().toLowerCase();
  if (val === "laptop" || val === "laptop-1280" || val === "laptop-1280x720" || val === "1280x720") return "laptop-1280x720";
  if (val === "tablet" || val === "tablet-768") return "tablet-768";
  if (val === "fold-inner" || val === "fold-inner-712") return "fold-inner-712";
  if (val === "mobile" || val === "mobile-390") return "mobile-390";
  if (val === "fold-outer" || val === "fold-outer-344") return "fold-outer-344";
  return "desktop-1440";
}

export const FixtureVariantSchema = z.enum(["DEFAULT", "EMPTY", "LOADING", "ERROR"]);
export type FixtureVariant = z.infer<typeof FixtureVariantSchema>;
export type FixtureRef = FixtureVariant;

const FIXTURE_REF_RECORD: Record<string, FixtureRef> = {
  DEFAULT: "DEFAULT",
  LOADING: "LOADING",
  EMPTY: "EMPTY",
  ERROR: "ERROR",
};

export function normalizeFixtureRef(raw?: string | null): FixtureRef {
  const upper = (raw ?? "DEFAULT").trim().toUpperCase();
  return FIXTURE_REF_RECORD[upper || "DEFAULT"] ?? "DEFAULT";
}

export const FixtureRefSchema = z.preprocess(
  (val) => (typeof val === "string" ? (val.trim() ? val.trim().toUpperCase() : "DEFAULT") : val),
  FixtureVariantSchema
);

export const FIXTURE_VARIANTS: { variant: FixtureVariant; label: string; tokenClass: string }[] = [
  { variant: "DEFAULT", label: "DEFAULT", tokenClass: "cowok-fixture-pill cowok-fixture-default" },
  { variant: "EMPTY", label: "EMPTY", tokenClass: "cowok-fixture-pill cowok-fixture-empty" },
  { variant: "LOADING", label: "LOADING", tokenClass: "cowok-fixture-pill cowok-fixture-loading" },
  { variant: "ERROR", label: "ERROR", tokenClass: "cowok-fixture-pill cowok-fixture-error" },
];

export const CreateScreenFixtureSchema = z.object({
  variant: FixtureVariantSchema,
  payloadJson: z.string().default("{}"),
  isDefault: z.boolean().default(false),
  presetKey: z.string().optional(),
  sampleRowsJson: z.string().optional().default("[]"),
  revision: z.number().int().min(1).optional().default(1),
});
export type CreateScreenFixture = z.input<typeof CreateScreenFixtureSchema>;

export const UpdateScreenFixtureSchema = z.object({
  payloadJson: z.string().optional(),
  isDefault: z.boolean().optional(),
  presetKey: z.string().optional(),
  sampleRowsJson: z.string().optional(),
  expectedRevision: z.number().int().min(1).optional(),
});
export type UpdateScreenFixture = z.infer<typeof UpdateScreenFixtureSchema>;

export const ScreenFixtureResponseSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  projectId: z.string(),
  nodeId: z.string(),
  variant: FixtureVariantSchema,
  payloadJson: z.string(),
  isDefault: z.boolean(),
  presetKey: z.string().nullable().optional().default(null),
  sampleRowsJson: z.string().default("[]"),
  revision: z.number().int().min(1).default(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ScreenFixtureResponse = z.infer<typeof ScreenFixtureResponseSchema>;

export const PreviewHydrationMessageSchema = z.object({
  type: z.literal("FLOW_PREVIEW_HYDRATE"),
  epoch: z.number().int().min(1).optional(),
  bootSecret: z.string().min(MIN_BOOT_SECRET_LEN).optional(),
  artifactSha256: z.string().optional(),
  nodeId: z.string(),
  screenKey: z.string(),
  routePath: z.string(),
  variant: FixtureVariantSchema,
  payload: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])),
  viewport: z.object({
    preset: ViewportPresetSchema,
    width: z.number(),
    height: z.number(),
  }),
});
export type PreviewHydrationMessage = z.infer<typeof PreviewHydrationMessageSchema>;
