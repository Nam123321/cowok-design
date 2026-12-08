// @story 17.4
// @implements AC-02, AC-04, AC-05 (Parametric FX Schema, Pre-V42 Bounds Guard, Motion Compile Contracts)
import { z } from "zod";

export const CORE_PARAM_SLIDERS_LIMIT = 3;
const MAX_PARAM_OVERRIDES_PER_PRESET = 16;

export const FxParamTierSchema = z.enum(["core", "advanced"]);
export type FxParamTier = z.infer<typeof FxParamTierSchema>;

export const FxParamSpecSchema = z.object({
  key: z.string().trim().min(1).max(32),
  labelKey: z.string().trim().min(1).max(160),
  min: z.number().finite(),
  max: z.number().finite(),
  step: z.number().positive().finite(),
  default: z.number().finite(),
  unit: z.string().max(16),
  cssVar: z.string().trim().regex(/^--[a-z0-9-]+$/i),
  tier: FxParamTierSchema,
});
export type FxParamSpec = z.infer<typeof FxParamSpecSchema>;

export const ParametricFxOverrideSchema = z.object({
  presetId: z.string().trim().min(1).max(128),
  over: z
    .record(z.string().trim().min(1).max(32), z.number().finite())
    .refine((m) => Object.keys(m).length <= MAX_PARAM_OVERRIDES_PER_PRESET, {
      message: "Too many parameter overrides",
    })
    .default({}),
});
export type ParametricFxOverride = z.infer<typeof ParametricFxOverrideSchema>;

export const SpringParamsSchema = z.object({
  stiffness: z.number().finite().min(10).max(2000),
  damping: z.number().finite().min(1).max(300),
  mass: z.number().finite().min(0.1).max(20),
});
export type SpringParams = z.infer<typeof SpringParamsSchema>;

export const MotionStageSpecSchema = z.object({
  stageId: z.string().trim().min(1).max(32),
  trigger: z.string().trim().min(1).max(64),
  targetSelector: z.string().trim().min(1).max(160),
  durationMs: z.number().int().nonnegative().max(60_000),
  delayMs: z.number().int().nonnegative().max(60_000),
});
export type MotionStageSpec = z.infer<typeof MotionStageSpecSchema>;

export const MotionCompileRequestSchema = z.object({
  projectId: z.string().trim().min(1).max(128).optional(),
  surface: z.enum(["fe-app", "slide-deck", "website"]),
  reducedMotion: z.boolean().default(false),
  seed: z.number().int().min(1).max(2_147_483_647).default(7),
  springPreset: SpringParamsSchema.optional(),
  timelineStages: z.array(MotionStageSpecSchema).max(32).default([]),
  elementOverrides: z.array(ParametricFxOverrideSchema).default([]),
});
export type MotionCompileRequest = z.infer<typeof MotionCompileRequestSchema>;

export const MotionCompileDataSchema = z.object({
  cssVariablesBlock: z.string(),
  linearEasingCss: z.string(),
  waapiOrRafRuntime: z.string(),
  reducedMotionCss: z.string(),
  warnings: z.array(z.string()).default([]),
});

export const MotionCompileResponseSchema = z.object({
  ok: z.literal(true),
  data: MotionCompileDataSchema,
  requestId: z.string().optional(),
});
export type MotionCompileResponse = z.infer<typeof MotionCompileResponseSchema>;

function makeParam(spec: FxParamSpec): FxParamSpec {
  return spec;
}

const SPECIFIC_PARAM_SPECS: Record<string, readonly FxParamSpec[]> = {
  "text-char-blur-reveal": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.1, max: 1.0, step: 0.05, default: 0.7, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 180, max: 2400, step: 10, default: 650, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.stagger", min: 0, max: 120, step: 2, default: 22, unit: "ms", cssVar: "--cowok-fx-stagger", tier: "core" }),
    makeParam({ key: "p3", labelKey: "editPlane.fx.params.blurRadius", min: 0, max: 32, step: 1, default: 14, unit: "px", cssVar: "--cowok-fx-blur", tier: "advanced" }),
  ],
  "mask-gradient-sweep": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.1, max: 1.0, step: 0.05, default: 0.85, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 180, max: 2400, step: 20, default: 700, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.angle", min: 0, max: 360, step: 5, default: 90, unit: "deg", cssVar: "--cowok-fx-angle", tier: "core" }),
  ],
  "seeded-tile-dissolve": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.1, max: 1.0, step: 0.05, default: 0.8, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 240, max: 3000, step: 30, default: 900, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.tileColumns", min: 4, max: 48, step: 2, default: 24, unit: "", cssVar: "--cowok-fx-tiles", tier: "core" }),
    makeParam({ key: "p3", labelKey: "editPlane.fx.params.seed", min: 1, max: 999, step: 1, default: 7, unit: "", cssVar: "--cowok-fx-seed", tier: "advanced" }),
  ],
  "svg-ring-arc-draw": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.1, max: 1.0, step: 0.05, default: 0.9, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 200, max: 2400, step: 10, default: 850, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.progress", min: 0, max: 100, step: 1, default: 84, unit: "%", cssVar: "--cowok-fx-progress", tier: "core" }),
  ],
  "canvas-destination-out-wipe": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.1, max: 1.0, step: 0.05, default: 1.0, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 300, max: 3000, step: 50, default: 1200, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.brushWidth", min: 12, max: 120, step: 4, default: 48, unit: "px", cssVar: "--cowok-fx-brush", tier: "core" }),
    makeParam({ key: "p3", labelKey: "editPlane.fx.params.resolutionScale", min: 0.25, max: 1.0, step: 0.05, default: 0.5, unit: "", cssVar: "--cowok-fx-res", tier: "advanced" }),
  ],
  "lens-refraction-card": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.55, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.blurRadius", min: 4, max: 40, step: 2, default: 18, unit: "px", cssVar: "--cowok-fx-blur", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.specular", min: 0.0, max: 1.0, step: 0.05, default: 0.35, unit: "", cssVar: "--cowok-fx-specular", tier: "core" }),
  ],
  "ascii-glyph-matrix": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.85, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.density", min: 40, max: 180, step: 10, default: 110, unit: "", cssVar: "--cowok-fx-density", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.edgeBoost", min: 0.0, max: 1.0, step: 0.05, default: 0.25, unit: "", cssVar: "--cowok-fx-edge", tier: "core" }),
  ],
  "depth-relight-cursor": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 4.0, step: 0.1, default: 1.6, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.lightRadius", min: 0.15, max: 1.5, step: 0.05, default: 0.65, unit: "", cssVar: "--cowok-fx-radius", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.relief", min: 0.0, max: 2.0, step: 0.1, default: 0.9, unit: "", cssVar: "--cowok-fx-relief", tier: "core" }),
    makeParam({ key: "p3", labelKey: "editPlane.fx.params.ambient", min: 0.0, max: 1.0, step: 0.05, default: 0.3, unit: "", cssVar: "--cowok-fx-ambient", tier: "advanced" }),
  ],
  "aurora-silk-mesh": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.75, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.flowSpeed", min: 0.1, max: 2.5, step: 0.05, default: 0.65, unit: "", cssVar: "--cowok-fx-speed", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.foldScale", min: 1.5, max: 10.0, step: 0.5, default: 4.5, unit: "", cssVar: "--cowok-fx-scale", tier: "core" }),
  ],
  "nebula-domain-warp": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.8, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.warpAmount", min: 0.2, max: 3.0, step: 0.1, default: 1.4, unit: "", cssVar: "--cowok-fx-warp", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.turbulence", min: 1.0, max: 8.0, step: 0.5, default: 3.5, unit: "", cssVar: "--cowok-fx-turb", tier: "core" }),
  ],
  "thermal-iridescent-field": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.7, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.spectrumShift", min: 0.0, max: 6.28, step: 0.1, default: 1.2, unit: "rad", cssVar: "--cowok-fx-shift", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.contourDensity", min: 2.0, max: 14.0, step: 0.5, default: 5.5, unit: "", cssVar: "--cowok-fx-density", tier: "core" }),
  ],
  "chromatic-caustics-glass": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.85, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.dispersion", min: 0.0, max: 1.0, step: 0.05, default: 0.45, unit: "", cssVar: "--cowok-fx-dispersion", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.ior", min: 1.0, max: 2.4, step: 0.05, default: 1.45, unit: "", cssVar: "--cowok-fx-ior", tier: "core" }),
  ],
  "anisotropic-brushed-foil": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.7, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.grainFreq", min: 40, max: 320, step: 20, default: 160, unit: "", cssVar: "--cowok-fx-grain", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.sheenSharpness", min: 1.0, max: 12.0, step: 0.5, default: 4.0, unit: "", cssVar: "--cowok-fx-sheen", tier: "core" }),
  ],
  "sdf-metaball-telemetry": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.9, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.smoothK", min: 0.02, max: 0.35, step: 0.02, default: 0.14, unit: "", cssVar: "--cowok-fx-smooth", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.orbScale", min: 0.06, max: 0.28, step: 0.02, default: 0.14, unit: "", cssVar: "--cowok-fx-scale", tier: "core" }),
  ],
  "kinetic-torus-wireframe": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.85, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.tubeRadius", min: 0.06, max: 0.35, step: 0.02, default: 0.18, unit: "", cssVar: "--cowok-fx-tube", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.wireDensity", min: 8, max: 48, step: 4, default: 24, unit: "", cssVar: "--cowok-fx-density", tier: "core" }),
  ],
  "faceted-prism-orbit": [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.9, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.facetCount", min: 3, max: 12, step: 1, default: 6, unit: "", cssVar: "--cowok-fx-facets", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.orbitSpeed", min: 0.0, max: 2.5, step: 0.1, default: 0.7, unit: "", cssVar: "--cowok-fx-speed", tier: "core" }),
  ],
};

export function resolveDefaultParamSpecsForFx(fxId: string, fxChannel: string): FxParamSpec[] {
  const specific = SPECIFIC_PARAM_SPECS[fxId];
  if (specific) return specific.map((s) => ({ ...s }));
  if (fxChannel === "hover") {
    return [
      makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.6, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
      makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 100, max: 1200, step: 20, default: 220, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
      makeParam({ key: "p2", labelKey: "editPlane.fx.params.radius", min: 80, max: 480, step: 20, default: 280, unit: "px", cssVar: "--cowok-fx-radius", tier: "core" }),
    ];
  }
  if (fxChannel === "ambient_particles_3d") {
    return [
      makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.5, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
      makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 200, max: 3200, step: 40, default: 1200, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
    ];
  }
  return [
    makeParam({ key: "k", labelKey: "editPlane.fx.params.intensity", min: 0.0, max: 1.0, step: 0.05, default: 0.75, unit: "", cssVar: "--cowok-fx-intensity", tier: "core" }),
    makeParam({ key: "p1", labelKey: "editPlane.fx.params.duration", min: 120, max: 2000, step: 20, default: 480, unit: "ms", cssVar: "--cowok-fx-dur", tier: "core" }),
    makeParam({ key: "p2", labelKey: "editPlane.fx.params.delay", min: 0, max: 600, step: 20, default: 0, unit: "ms", cssVar: "--cowok-fx-delay", tier: "core" }),
    makeParam({ key: "p3", labelKey: "editPlane.fx.params.stagger", min: 0, max: 240, step: 10, default: 60, unit: "ms", cssVar: "--cowok-fx-stagger", tier: "advanced" }),
  ];
}

export function validateFxOverrideAgainstSpecs(
  override: ParametricFxOverride,
  specs: readonly FxParamSpec[],
  knownFxIds?: ReadonlySet<string>
): { ok: true; cssVars: Record<string, string> } | { ok: false; errorCode: string; message: string } {
  const parsed = ParametricFxOverrideSchema.safeParse(override);
  if (!parsed.success) {
    return { ok: false, errorCode: "INVALID_OVERRIDE_SHAPE", message: parsed.error.issues[0]?.message || "Invalid parametric override" };
  }
  if (knownFxIds && !knownFxIds.has(parsed.data.presetId)) {
    return { ok: false, errorCode: "UNKNOWN_FX_PRESET", message: `Unknown FX preset '${parsed.data.presetId}'` };
  }
  const specByKey = new Map(specs.map((s) => [s.key, s]));
  const cssVars: Record<string, string> = {};
  for (const [key, val] of Object.entries(parsed.data.over)) {
    const spec = specByKey.get(key);
    if (!spec) {
      return { ok: false, errorCode: "UNKNOWN_PARAM_KEY", message: `Unknown parameter key '${key}' for '${parsed.data.presetId}'` };
    }
    if (!Number.isFinite(val) || val < spec.min || val > spec.max) {
      return {
        ok: false,
        errorCode: "PARAM_OUT_OF_RANGE",
        message: `Parameter '${key}' (${val}) out of bounds [${spec.min}, ${spec.max}]`,
      };
    }
    cssVars[spec.cssVar] = `${val}${spec.unit}`;
  }
  return { ok: true, cssVars };
}

export function buildSparseFxOverride(
  presetId: string,
  specs: readonly FxParamSpec[],
  currentValues: Readonly<Record<string, number>>
): ParametricFxOverride {
  const over: Record<string, number> = {};
  for (const spec of specs) {
    const val = currentValues[spec.key];
    if (typeof val === "number" && Number.isFinite(val) && Math.abs(val - spec.default) > 1e-6) {
      const clamped = Math.min(spec.max, Math.max(spec.min, val));
      over[spec.key] = Math.round(clamped * 10000) / 10000;
    }
  }
  return { presetId, over };
}

export function buildCssVarsFromParamSpecs(
  specs: readonly FxParamSpec[],
  over: Readonly<Record<string, number>> | undefined,
  baseCssVars: Readonly<Record<string, string>> = {}
): Record<string, string> {
  const next: Record<string, string> = { ...baseCssVars };
  for (const spec of specs) {
    const raw = over?.[spec.key];
    const effective = typeof raw === "number" && Number.isFinite(raw) ? Math.min(spec.max, Math.max(spec.min, raw)) : spec.default;
    next[spec.cssVar] = `${effective}${spec.unit}`;
  }
  return next;
}
