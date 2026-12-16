// @story 17.11
// @implements AC-04, AC-07 (Template-Faithful Mode Palette Resolution & Semantic Token Guards)
import type {
  DesignSystemEntryDto,
  DesignSystemModePaletteDto,
} from "../../../lib/validations/design-systems";

export interface ResolvedShowcasePalette {
  bg: string;
  surface: string;
  textOnBg: string;
  textOnSurface: string;
  primary: string;
  accent: string;
  onPrimary: string;
  ctaBorder: string;
  accentTextOnBg: string;
  accentTextOnSurface: string;
  statusPositive: string;
  statusPositiveReadableOnSurface: boolean;
  statusDanger: string;
  statusInfo: string;
  mutedOnBg: string;
  mutedOnSurface: string;
  borderOnBg: string;
  borderOnSurface: string;
  radius: string;
  ctaRadius: string;
  cardShadow: string;
}

type TFunc = (key: string, fallback: string, opts?: Record<string, unknown>) => string;

const HEX_SHORT_LEN = 3;
const HEX_FULL_LEN = 6;
const HEX_PAIR_STEP = 2;
const HEX_RADIX = 16;
const BYTE_MAX = 255;
const SRGB_THRESHOLD = 0.03928;
const SRGB_LOW_DIVISOR = 12.92;
const SRGB_OFFSET = 0.055;
const SRGB_SCALE = 1.055;
const SRGB_GAMMA = 2.4;
const LUM_R = 0.2126;
const LUM_G = 0.7152;
const LUM_B = 0.0722;
const RGB_WEIGHTS = [LUM_R, LUM_G, LUM_B] as const;
const LUM_DARK_THRESHOLD = 0.28;
const LUM_LIGHT_BG_THRESHOLD = 0.45;
const CONTRAST_OFFSET = 0.05;
const MIN_WCAG_TEXT = 4.5;
const MIN_CTA_BG_CONTRAST = 1.2;
const CTA_OUTLINE_CONTRAST = 1.6;
const DARK_INK_HEX = "#111827";
const LIGHT_INK_HEX = "#ffffff";
const FALLBACK_LIGHT_SURFACE = "#f6f7f9";
const FALLBACK_DARK_SURFACE = "#181c24";
const DEFAULT_SUCCESS_LIGHT = "#15803d";
const DEFAULT_SUCCESS_DARK = "#22c55e";
const DEFAULT_DANGER_LIGHT = "#dc2626";
const DEFAULT_DANGER_DARK = "#f87171";
const DEFAULT_INFO_LIGHT = "#1d4ed8";
const DEFAULT_INFO_DARK = "#60a5fa";
const RADIUS_PRIORITY_KEYS = ["md", "default", "base", "sm", "lg"] as const;

const SURFACE_TONES = {
  dark: { muted: "rgba(248,250,252,0.72)", border: "rgba(248,250,252,0.16)" },
  light: { muted: "rgba(15,23,42,0.68)", border: "rgba(15,23,42,0.13)" },
} as const;

const MODE_LABEL_KEYS: Readonly<Record<string, [string, string]>> = {
  light: ["designSystems.modeLight", "Sáng"],
  dark: ["designSystems.modeDark", "Tối"],
  warm: ["designSystems.modeWarm", "Ấm"],
  dim: ["designSystems.modeDim", "Dịu"],
  night: ["designSystems.modeNight", "Ban đêm"],
};

function normalizeHexSix(raw: string | null | undefined): string | null {
  const clean = String(raw || "").trim().replace(/^#/, "");
  if (clean.length === HEX_SHORT_LEN && /^[0-9a-f]{3}$/i.test(clean)) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toLowerCase();
  }
  if (clean.length === HEX_FULL_LEN && /^[0-9a-f]{6}$/i.test(clean)) {
    return `#${clean}`.toLowerCase();
  }
  return null;
}

export function parseHexLuminance(raw: string | null | undefined): number | null {
  const hex = normalizeHexSix(raw);
  if (!hex) return null;
  let sum = 0;
  let pos = 1;
  for (const weight of RGB_WEIGHTS) {
    const ch = parseInt(hex.slice(pos, pos + HEX_PAIR_STEP), HEX_RADIX) / BYTE_MAX;
    const lin = ch <= SRGB_THRESHOLD ? ch / SRGB_LOW_DIVISOR : ((ch + SRGB_OFFSET) / SRGB_SCALE) ** SRGB_GAMMA;
    sum += weight * lin;
    pos += HEX_PAIR_STEP;
  }
  return sum;
}

export function wcagContrastRatio(a: string, b: string): number {
  const l1 = parseHexLuminance(a);
  const l2 = parseHexLuminance(b);
  if (l1 === null || l2 === null) return 0;
  return (Math.max(l1, l2) + CONTRAST_OFFSET) / (Math.min(l1, l2) + CONTRAST_OFFSET);
}

export function pickContrastInk(bgHex: string): string {
  const darkRatio = wcagContrastRatio(DARK_INK_HEX, bgHex);
  const lightRatio = wcagContrastRatio(LIGHT_INK_HEX, bgHex);
  return darkRatio >= lightRatio ? DARK_INK_HEX : LIGHT_INK_HEX;
}

export function formatDesignSystemModeLabel(mode: string, t: TFunc): string {
  const pair = MODE_LABEL_KEYS[mode.toLowerCase()];
  return pair ? t(pair[0], pair[1]) : mode;
}

function firstValidHex(candidates: ReadonlyArray<string | null | undefined>, fallback = ""): string {
  for (const cand of candidates) {
    const clean = normalizeHexSix(cand);
    if (clean) return clean;
  }
  return fallback;
}

function pickReadableAccent(
  candidates: ReadonlyArray<string | null | undefined>,
  backdropHex: string,
  fallbackHex: string,
): string {
  for (const cand of candidates) {
    const hex = normalizeHexSix(cand);
    if (hex && wcagContrastRatio(hex, backdropHex) >= MIN_WCAG_TEXT) return hex;
  }
  return fallbackHex;
}

function resolveCornerRadius(entry: DesignSystemEntryDto): string {
  const rt = entry.roundedTokens;
  for (const key of RADIUS_PRIORITY_KEYS) {
    const val = rt[key];
    if (val && /^\d+(\.\d+)?(px|rem|em)$/.test(val.trim())) return val.trim();
  }
  const summary = entry.elevationAndRadius ? entry.elevationAndRadius.radiusSummary : "";
  if (/sharp|0px|square|2px/i.test(summary)) return "4px";
  if (/pill|16px|rounded/i.test(summary)) return "12px";
  return "8px";
}

function resolveCtaRadius(entry: DesignSystemEntryDto, defaultRadius: string): string {
  const btnPrimary = entry.componentTokens["button-primary"];
  const btnRounded = btnPrimary ? btnPrimary.rounded : "";
  if (btnRounded && /^\d+(\.\d+)?(px|rem|em)$/.test(btnRounded.trim())) return btnRounded.trim();
  const summary = entry.elevationAndRadius ? entry.elevationAndRadius.radiusSummary : "";
  const combined = `${summary} ${entry.componentsSummary.join(" ")} ${entry.dos.join(" ")}`;
  if (/pill|9999px|500px|round pill/i.test(combined)) return "999px";
  if (/sharp|0px|2px|angular/i.test(summary)) return "2px";
  return defaultRadius;
}

function resolveCardShadow(entry: DesignSystemEntryDto, isDark: boolean): string {
  const shadow = entry.elevationAndRadius ? entry.elevationAndRadius.shadowSummary : "";
  const rulesText = `${shadow} ${entry.dos.join(" ")} ${entry.donts.join(" ")}`.toLowerCase();
  if (/never shadow|avoid.*shadow|no.*shadow|flat|hairline.*instead/.test(rulesText)) return "none";
  return isDark ? "0 8px 24px rgba(0,0,0,0.38)" : "0 4px 16px rgba(15,23,42,0.06)";
}

function resolveCoherentSurface(rawSurfaceHex: string | null | undefined, bgIsDark: boolean): string {
  const rawSurface = normalizeHexSix(rawSurfaceHex);
  const surfaceLum = parseHexLuminance(rawSurface);
  if (rawSurface && surfaceLum !== null) {
    const matchesPolarity = bgIsDark ? surfaceLum < LUM_LIGHT_BG_THRESHOLD : surfaceLum >= LUM_LIGHT_BG_THRESHOLD;
    if (matchesPolarity) return rawSurface;
  }
  return bgIsDark ? FALLBACK_DARK_SURFACE : FALLBACK_LIGHT_SURFACE;
}

interface CtaStatusCtx {
  entry: DesignSystemEntryDto;
  mp: Partial<DesignSystemModePaletteDto>;
  bg: string;
  surface: string;
  surfDark: boolean;
  textOnBg: string;
  hasModeEntry: boolean;
  borderOnSurface: string;
}

function resolveCtaAndStatusTokens(ctx: CtaStatusCtx) {
  const { entry, mp, bg, surface, surfDark, textOnBg, hasModeEntry, borderOnSurface } = ctx;
  const btnPrimary = entry.componentTokens["button-primary"] ?? {};
  const modeCta = firstValidHex([mp.primaryHex, entry.palette.primaryHex, entry.palette.accentHex], textOnBg);
  const rawPrimary = hasModeEntry ? modeCta : firstValidHex([btnPrimary.backgroundColor, modeCta], textOnBg);
  const primary = wcagContrastRatio(rawPrimary, bg) >= MIN_CTA_BG_CONTRAST ? rawPrimary : textOnBg;
  const declaredOnPrim = hasModeEntry ? mp.onPrimaryHex : btnPrimary.textColor;
  const onPrimary = firstValidHex([declaredOnPrim, mp.onPrimaryHex, entry.palette.onPrimaryHex], pickContrastInk(primary));
  const ctaBorder = wcagContrastRatio(primary, surface) < CTA_OUTLINE_CONTRAST ? `1px solid ${borderOnSurface}` : "none";
  const statusPositive = firstValidHex([mp.successHex, entry.palette.successHex], surfDark ? DEFAULT_SUCCESS_DARK : DEFAULT_SUCCESS_LIGHT);
  const statusDanger = firstValidHex([mp.dangerHex, entry.palette.dangerHex], surfDark ? DEFAULT_DANGER_DARK : DEFAULT_DANGER_LIGHT);
  const statusInfo = firstValidHex([mp.infoHex, entry.palette.infoHex], surfDark ? DEFAULT_INFO_DARK : DEFAULT_INFO_LIGHT);
  return {
    primary,
    onPrimary,
    ctaBorder,
    statusPositive,
    statusPositiveReadableOnSurface: wcagContrastRatio(statusPositive, surface) >= MIN_WCAG_TEXT,
    statusDanger,
    statusInfo,
  };
}

export function resolveShowcasePalette(
  entry: DesignSystemEntryDto,
  activeMode?: string,
): ResolvedShowcasePalette {
  const modeKey = (activeMode ?? entry.themeModes[0] ?? "").trim().toLowerCase();
  const hasModeEntry = Boolean(entry.palette.modePalettes[modeKey]);
  const mp: Partial<DesignSystemModePaletteDto> = entry.palette.modePalettes[modeKey] ?? entry.palette;
  const bg = firstValidHex([mp.backgroundHex, entry.palette.backgroundHex], FALLBACK_DARK_SURFACE);
  const bgIsDark = (parseHexLuminance(bg) ?? 0) < LUM_DARK_THRESHOLD;
  const surface = hasModeEntry
    ? firstValidHex([mp.surfaceHex], resolveCoherentSurface(mp.surfaceHex, bgIsDark))
    : resolveCoherentSurface(entry.palette.surfaceHex, bgIsDark);
  const surfDark = (parseHexLuminance(surface) ?? 0) < LUM_DARK_THRESHOLD;
  const textOnBg = firstValidHex([mp.textHex, entry.palette.textHex], pickContrastInk(bg));
  const textOnSurface = firstValidHex([mp.textHex, entry.palette.textHex], pickContrastInk(surface));
  const bgTone = bgIsDark ? SURFACE_TONES.dark : SURFACE_TONES.light;
  const surfTone = surfDark ? SURFACE_TONES.dark : SURFACE_TONES.light;
  const hairline = firstValidHex([mp.hairlineHex, entry.palette.hairlineHex]);
  const mutedHex = firstValidHex([mp.mutedHex, entry.palette.mutedHex]);
  const borderOnSurface = hairline || surfTone.border;
  const cta = resolveCtaAndStatusTokens({ entry, mp, bg, surface, surfDark, textOnBg, hasModeEntry, borderOnSurface });
  const radius = resolveCornerRadius(entry);
  const accentList = [mp.accentTextHex, cta.primary, cta.statusInfo, ...entry.palette.swatches.map((s) => s.hex)];
  return {
    bg,
    surface,
    textOnBg,
    textOnSurface,
    ...cta,
    accent: firstValidHex([entry.palette.accentHex], cta.primary),
    accentTextOnBg: pickReadableAccent(accentList, bg, textOnBg),
    accentTextOnSurface: pickReadableAccent(accentList, surface, textOnSurface),
    mutedOnBg: mutedHex || bgTone.muted,
    mutedOnSurface: mutedHex || surfTone.muted,
    borderOnBg: hairline || bgTone.border,
    borderOnSurface,
    radius,
    ctaRadius: resolveCtaRadius(entry, radius),
    cardShadow: resolveCardShadow(entry, surfDark),
  };
}
