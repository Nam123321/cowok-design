// @story 17.5
// @implements AC-03, AC-04 (Shared OKLCH Surface Skins Contract — decoupled from packages/design-craft to preserve monorepo boundaries)

export interface SurfaceSkinCatalogEntry {
  id: string;
  labelKey: string;
  defaultLabel: string;
  swatchOklch: string;
  minContrastRatio: number;
  safeForBackdropFilter: boolean;
  surfaceCssVars: Record<string, string>;
}

export const SURFACE_SKIN_SWITCHER_WIDTH_PX = 73;

export const CANONICAL_SURFACE_SKINS: readonly SurfaceSkinCatalogEntry[] = [
  {
    id: "original",
    labelKey: "stageSkin.original",
    defaultLabel: "Original",
    swatchOklch: "oklch(0.97 0.008 85)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "var(--bg-canvas)",
      "--cowok-skin-surface": "var(--bg-surface)",
      "--cowok-skin-border": "var(--border-default)",
      "--cowok-skin-ink": "var(--text-primary)",
      "--cowok-skin-accent": "var(--action-primary)",
      "--cowok-skin-grain-opacity": "0",
    },
  },
  {
    id: "paper",
    labelKey: "stageSkin.paper",
    defaultLabel: "Paper",
    swatchOklch: "oklch(0.955 0.014 82)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "oklch(0.955 0.014 82)",
      "--cowok-skin-surface": "oklch(0.98 0.009 84)",
      "--cowok-skin-border": "oklch(0.84 0.018 80)",
      "--cowok-skin-ink": "oklch(0.22 0.024 72)",
      "--cowok-skin-accent": "oklch(0.54 0.16 38)",
      "--cowok-skin-grain-opacity": "0.18",
    },
  },
  {
    id: "dots",
    labelKey: "stageSkin.dots",
    defaultLabel: "Dots",
    swatchOklch: "oklch(0.93 0.012 248)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "oklch(0.94 0.012 248)",
      "--cowok-skin-surface": "oklch(0.985 0.006 248)",
      "--cowok-skin-border": "oklch(0.82 0.02 248)",
      "--cowok-skin-ink": "oklch(0.21 0.032 252)",
      "--cowok-skin-accent": "oklch(0.55 0.19 256)",
      "--cowok-skin-grain-opacity": "0.22",
    },
  },
  {
    id: "cables",
    labelKey: "stageSkin.cables",
    defaultLabel: "Cables",
    swatchOklch: "oklch(0.25 0.018 242)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "oklch(0.21 0.018 242)",
      "--cowok-skin-surface": "oklch(0.26 0.02 242)",
      "--cowok-skin-border": "oklch(0.39 0.024 242)",
      "--cowok-skin-ink": "oklch(0.94 0.012 242)",
      "--cowok-skin-accent": "oklch(0.74 0.16 188)",
      "--cowok-skin-grain-opacity": "0.14",
    },
  },
  {
    id: "ferro",
    labelKey: "stageSkin.ferro",
    defaultLabel: "Ferro",
    swatchOklch: "oklch(0.29 0.02 260)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "oklch(0.24 0.022 260)",
      "--cowok-skin-surface": "oklch(0.30 0.024 260)",
      "--cowok-skin-border": "oklch(0.45 0.03 260)",
      "--cowok-skin-ink": "oklch(0.95 0.01 255)",
      "--cowok-skin-accent": "oklch(0.76 0.15 220)",
      "--cowok-skin-grain-opacity": "0.2",
    },
  },
  {
    id: "tactile",
    labelKey: "stageSkin.tactile",
    defaultLabel: "Tactile",
    swatchOklch: "oklch(0.90 0.016 74)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "oklch(0.91 0.016 74)",
      "--cowok-skin-surface": "oklch(0.95 0.012 74)",
      "--cowok-skin-border": "oklch(0.78 0.024 72)",
      "--cowok-skin-ink": "oklch(0.20 0.026 65)",
      "--cowok-skin-accent": "oklch(0.56 0.18 28)",
      "--cowok-skin-grain-opacity": "0.24",
    },
  },
  {
    id: "glow",
    labelKey: "stageSkin.glow",
    defaultLabel: "Glow",
    swatchOklch: "oklch(0.22 0.036 284)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "oklch(0.18 0.036 284)",
      "--cowok-skin-surface": "oklch(0.24 0.04 284)",
      "--cowok-skin-border": "oklch(0.44 0.09 286)",
      "--cowok-skin-ink": "oklch(0.96 0.012 280)",
      "--cowok-skin-accent": "oklch(0.79 0.17 302)",
      "--cowok-skin-grain-opacity": "0.12",
    },
  },
  {
    id: "glass",
    labelKey: "stageSkin.glass",
    defaultLabel: "Glass",
    swatchOklch: "oklch(0.92 0.02 214)",
    minContrastRatio: 4.5,
    safeForBackdropFilter: true,
    surfaceCssVars: {
      "--cowok-skin-bg": "oklch(0.92 0.02 214)",
      "--cowok-skin-surface": "oklch(0.97 0.012 214)",
      "--cowok-skin-border": "oklch(0.80 0.03 214)",
      "--cowok-skin-ink": "oklch(0.20 0.032 222)",
      "--cowok-skin-accent": "oklch(0.54 0.17 216)",
      "--cowok-skin-grain-opacity": "0.08",
    },
  },
];
