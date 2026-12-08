// @story 17.5
// @implements AC-01 (Prep Lab v2 Shared Worker Types, Aspect Presets & Mode Parameters)
import type { BuiltinPrepMode } from "../../../lib/validations/prep-lab";

export const RGBA_STRIDE = 4;
export const MAX_CHANNEL = 255;
export const LUMA_R = 0.299;
export const LUMA_G = 0.587;
export const LUMA_B = 0.114;

export type PrepAspectPreset = "auto" | "1:1" | "16:9" | "2:1" | "4:3";
export type GlassStyleKind = "frosted" | "fluted" | "liquid";
export type AsciiCharsetKind = "dense" | "blocks" | "minimal";
export type RelightOutputKind = "lit" | "normal_map" | "depth_map";
export type CutoutMethodKind = "chroma_luma_key" | "oval_mask" | "hybrid";
export type CutoutVariantTone = "original" | "light_ink" | "dark_ink";
export type DitherAlgorithmKind =
  | "bayer4"
  | "bayer8"
  | "floyd_steinberg"
  | "atkinson"
  | "halftone_dots"
  | "halftone_cmyk";
export type DuotonePresetKind =
  | "brand_electric"
  | "editorial_amber"
  | "cyber_violet"
  | "monochrome_ink";

export interface PrepWorkerParams {
  focalX?: number;
  focalY?: number;
  focalRadius?: number;
  aspectPreset?: PrepAspectPreset;
  refractionPx?: number;
  glassStyle?: GlassStyleKind;
  glassChromatic?: number;
  asciiCols?: number;
  asciiCharset?: AsciiCharsetKind;
  asciiInvert?: boolean;
  asciiColorized?: boolean;
  lightAzimuthDeg?: number;
  lightElevationDeg?: number;
  relightOutput?: RelightOutputKind;
  featherPx?: number;
  cutoutMethod?: CutoutMethodKind;
  chromaThreshold?: number;
  invertCutout?: boolean;
  variantTone?: CutoutVariantTone;
  silhouetteTone?: "light" | "dark";
  ditherAlgorithm?: DitherAlgorithmKind;
  ditherCellPx?: number;
  duotonePreset?: DuotonePresetKind;
  grainIntensity?: number;
  chromaticShiftPx?: number;
  crtScanlines?: boolean;
}

export interface PrepWorkerRequest {
  requestId: string;
  mode: BuiltinPrepMode;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  params: PrepWorkerParams;
}

export interface PrepWorkerResponse {
  requestId: string;
  mode: PrepWorkerRequest["mode"];
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  asciiText?: string;
  error?: string;
}

export function clampChannel(value: number): number {
  return Math.max(0, Math.min(MAX_CHANNEL, Math.round(value)));
}

export function computeLuma(r: number, g: number, b: number): number {
  return LUMA_R * r + LUMA_G * g + LUMA_B * b;
}

export function computeChroma(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}
