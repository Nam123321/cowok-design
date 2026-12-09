// @implements WCAG 2.1 Relative Luminance & Contrast Ratio Calculator for Pre-Save Harmony Audit
import type { PendingSyncChange } from "../../../lib/validations/material-vault";
import type { ExtendedFfPatchPayload } from "../utils/sandbox-bridge-protocol";

const RGB_MAX = 255;
const SHORT_HEX_LEN = 3;
const FULL_HEX_LEN = 6;
const MAX_VAR_DEPTH = 4;
const SRGB_THRESHOLD = 0.03928;
const SRGB_LINEAR_THRESHOLD = 0.0031308;
const SRGB_LOW_DIVISOR = 12.92;
const SRGB_OFFSET = 0.055;
const SRGB_SCALE = 1.055;
const SRGB_GAMMA = 2.4;
const LUM_R = 0.2126;
const LUM_G = 0.7152;
const LUM_B = 0.0722;
const LUM_OFFSET = 0.05;
const RATIO_PRECISION = 100;
const HEX_RADIX = 16;
const RGB_CHANNEL_COUNT = 3;
const PCT_SCALE = 100;
const OKLCH_CHROMA_MAX = 0.4;
const HALF_CIRCLE_DEG = 180;
const GRAD_PER_CIRCLE = 400;
const OKLCH_ARG_COUNT = 3;

const OKLAB_L_A = 0.3963377774;
const OKLAB_L_B = 0.2158037573;
const OKLAB_M_A = 0.1055613458;
const OKLAB_M_B = 0.0638541728;
const OKLAB_S_A = 0.0894841775;
const OKLAB_S_B = 1.291485548;

const LMS_TO_R_L = 4.0767416621;
const LMS_TO_R_M = 3.3077115913;
const LMS_TO_R_S = 0.2309699292;
const LMS_TO_G_L = 1.2684380046;
const LMS_TO_G_M = 2.6097574011;
const LMS_TO_G_S = 0.3413193965;
const LMS_TO_B_L = 0.0041960863;
const LMS_TO_B_M = 0.7034186147;
const LMS_TO_B_S = 1.707614701;

const RGB_RE = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i;
const OKLCH_RE = /^oklch\(\s*([^)]+)\s*\)$/i;
const VAR_NAME_PREFIX_RE = /^\s*(--[a-zA-Z0-9_-]+)\s*(?:,(.*))?$/s;

function parseHexChannelTuple(hexBody: string): [number, number, number] | null {
  if (hexBody.length === SHORT_HEX_LEN || hexBody.length === SHORT_HEX_LEN + 1) {
    const r = Number.parseInt(hexBody[0]! + hexBody[0]!, HEX_RADIX);
    const g = Number.parseInt(hexBody[1]! + hexBody[1]!, HEX_RADIX);
    const b = Number.parseInt(hexBody[2]! + hexBody[2]!, HEX_RADIX);
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
  }
  if (hexBody.length === FULL_HEX_LEN || hexBody.length === FULL_HEX_LEN + 2) {
    const r = Number.parseInt(hexBody.slice(0, 2), HEX_RADIX);
    const g = Number.parseInt(hexBody.slice(2, 4), HEX_RADIX);
    const b = Number.parseInt(hexBody.slice(4, 6), HEX_RADIX);
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
  }
  return null;
}

function parseVarExpression(raw: string): { varName: string; fallback?: string } | null {
  if (!/^var\(/i.test(raw) || !raw.endsWith(")")) return null;
  const inner = raw.slice(raw.indexOf("(") + 1, -1);
  const match = VAR_NAME_PREFIX_RE.exec(inner);
  if (!match) return null;
  const fallback = match[2]?.trim();
  return { varName: match[1]!, fallback: fallback && fallback.length > 0 ? fallback : undefined };
}

function parseOklchAngleRad(rawHue: string): number | null {
  const token = rawHue.trim().toLowerCase();
  if (token === "none") return 0;
  if (token.endsWith("rad")) {
    const v = Number(token.slice(0, -3));
    return Number.isFinite(v) ? v : null;
  }
  if (token.endsWith("turn")) {
    const v = Number(token.slice(0, -4));
    return Number.isFinite(v) ? v * 2 * Math.PI : null;
  }
  if (token.endsWith("grad")) {
    const v = Number(token.slice(0, -4));
    return Number.isFinite(v) ? (v / GRAD_PER_CIRCLE) * 2 * Math.PI : null;
  }
  const deg = token.endsWith("deg") ? Number(token.slice(0, -3)) : Number(token);
  return Number.isFinite(deg) ? (deg * Math.PI) / HALF_CIRCLE_DEG : null;
}

function linearSrgbToChannel255(linear: number): number {
  const clamped = Math.min(1, Math.max(0, linear));
  const encoded = clamped <= SRGB_LINEAR_THRESHOLD
    ? SRGB_LOW_DIVISOR * clamped
    : SRGB_SCALE * Math.pow(clamped, 1 / SRGB_GAMMA) - SRGB_OFFSET;
  return Math.min(RGB_MAX, Math.max(0, Math.round(encoded * RGB_MAX)));
}

function parseOklchToRgb(raw: string): [number, number, number] | null {
  const m = OKLCH_RE.exec(raw);
  if (!m) return null;
  const basePart = m[1]!.split("/")[0]?.trim() ?? "";
  const tokens = basePart.split(/\s+/).filter(Boolean);
  if (tokens.length < OKLCH_ARG_COUNT) return null;
  const lTok = tokens[0]!;
  const cTok = tokens[1]!;
  const lVal = lTok.endsWith("%") ? Number(lTok.slice(0, -1)) / PCT_SCALE : Number(lTok);
  const cVal = cTok.endsWith("%") ? (Number(cTok.slice(0, -1)) / PCT_SCALE) * OKLCH_CHROMA_MAX : Number(cTok);
  const hRad = parseOklchAngleRad(tokens[2]!);
  if (!Number.isFinite(lVal) || !Number.isFinite(cVal) || hRad === null) return null;
  const a = cVal * Math.cos(hRad);
  const b = cVal * Math.sin(hRad);
  const lRoot = lVal + OKLAB_L_A * a + OKLAB_L_B * b;
  const mRoot = lVal - OKLAB_M_A * a - OKLAB_M_B * b;
  const sRoot = lVal - OKLAB_S_A * a - OKLAB_S_B * b;
  const l = lRoot * lRoot * lRoot;
  const mCh = mRoot * mRoot * mRoot;
  const s = sRoot * sRoot * sRoot;
  return [
    linearSrgbToChannel255(LMS_TO_R_L * l - LMS_TO_R_M * mCh + LMS_TO_R_S * s),
    linearSrgbToChannel255(-LMS_TO_G_L * l + LMS_TO_G_M * mCh - LMS_TO_G_S * s),
    linearSrgbToChannel255(-LMS_TO_B_L * l - LMS_TO_B_M * mCh + LMS_TO_B_S * s),
  ];
}

function getRootComputedStyle(): CSSStyleDeclaration | null {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function" || !document.documentElement) {
    return null;
  }
  return getComputedStyle(document.documentElement);
}

export function parseCssColorToRgb(
  rawColor: string | undefined,
  depth = 0,
  rootStyle: CSSStyleDeclaration | null = getRootComputedStyle()
): [number, number, number] | null {
  if (!rawColor || depth > MAX_VAR_DEPTH) return null;
  const trimmed = rawColor.trim();
  const varExpr = parseVarExpression(trimmed);
  if (varExpr) {
    const resolved = rootStyle?.getPropertyValue(varExpr.varName).trim();
    const fromVar = resolved ? parseCssColorToRgb(resolved, depth + 1, rootStyle) : null;
    if (fromVar) return fromVar;
    return varExpr.fallback ? parseCssColorToRgb(varExpr.fallback, depth + 1, rootStyle) : null;
  }
  if (trimmed.startsWith("#")) return parseHexChannelTuple(trimmed.slice(1));
  const oklchRgb = parseOklchToRgb(trimmed);
  if (oklchRgb) return oklchRgb;
  const rgbMatch = RGB_RE.exec(trimmed);
  if (rgbMatch && rgbMatch.length > RGB_CHANNEL_COUNT) {
    const r = Math.min(RGB_MAX, Math.max(0, Number(rgbMatch[1])));
    const g = Math.min(RGB_MAX, Math.max(0, Number(rgbMatch[2])));
    const b = Math.min(RGB_MAX, Math.max(0, Number(rgbMatch[3])));
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
  }
  return null;
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / RGB_MAX;
  return srgb <= SRGB_THRESHOLD ? srgb / SRGB_LOW_DIVISOR : ((srgb + SRGB_OFFSET) / SRGB_SCALE) ** SRGB_GAMMA;
}

function computeRelativeLuminance([r, g, b]: [number, number, number]): number {
  return LUM_R * linearizeChannel(r) + LUM_G * linearizeChannel(g) + LUM_B * linearizeChannel(b);
}

export function computeWcagContrastRatio(fgColor?: string, bgColor?: string): number | undefined {
  const rootStyle = getRootComputedStyle();
  const fgRgb = parseCssColorToRgb(fgColor, 0, rootStyle);
  const bgRgb = parseCssColorToRgb(bgColor, 0, rootStyle);
  if (!fgRgb || !bgRgb) return undefined;
  const lumA = computeRelativeLuminance(fgRgb);
  const lumB = computeRelativeLuminance(bgRgb);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Math.round(((lighter + LUM_OFFSET) / (darker + LUM_OFFSET)) * RATIO_PRECISION) / RATIO_PRECISION;
}

function extractInlineElementColors(html: string | undefined, ffId: string | undefined): { color?: string; backgroundColor?: string } {
  if (!html || !ffId || typeof DOMParser === "undefined") return {};
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const target = Array.from(doc.querySelectorAll("[data-ff-id]")).find((el) => el.getAttribute("data-ff-id") === ffId);
    if (!target || !(target instanceof HTMLElement)) return {};
    return {
      color: target.style?.color || undefined,
      backgroundColor: target.style?.backgroundColor || undefined,
    };
  } catch {
    return {};
  }
}

export function resolveElementContrastRatio(opts: {
  ffId?: string;
  patch?: ExtendedFfPatchPayload;
  pendingChanges?: ReadonlyArray<PendingSyncChange>;
  activeHtml?: string;
}): number | undefined {
  const { ffId, patch, pendingChanges = [], activeHtml } = opts;
  const inlineColors = extractInlineElementColors(activeHtml, ffId);
  const patchColor = patch?.stylePatch?.color ?? inlineColors.color;
  const patchBg = patch?.stylePatch?.backgroundColor ?? inlineColors.backgroundColor;
  const pendingColor = pendingChanges.find((c) => c.category === "color_tokens" && (!ffId || c.selectorRole === ffId))?.afterValue;
  const resolvedFg = patchColor || pendingColor || (patchBg ? "var(--text-primary)" : undefined);
  const resolvedBg = patchBg || (resolvedFg ? "var(--bg-surface)" : undefined);
  if (!resolvedFg || !resolvedBg) return undefined;
  return computeWcagContrastRatio(resolvedFg, resolvedBg);
}
