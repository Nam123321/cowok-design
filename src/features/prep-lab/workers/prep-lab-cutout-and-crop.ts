// @story 17.5
// @implements AC-01 (Media Focal Crop & Built-in Chroma/Luma-Key Edge-Flood Cutout + Light/Dark Ink Variants)
import {
  MAX_CHANNEL,
  RGBA_STRIDE,
  clampChannel,
  computeChroma,
  computeLuma,
  type CutoutMethodKind,
  type CutoutVariantTone,
  type PrepWorkerParams,
} from "./prep-lab-types";

const ALPHA_OFFSET = 3;
const DEFAULT_FOCAL_CENTER = 0.5;
const DEFAULT_FOCAL_RADIUS = 0.3;
const FOCAL_VIGNETTE_GAIN = 0.28;
const DEFAULT_FEATHER_PX = 6;
const DEFAULT_CHROMA_THRESHOLD = 36;
const CORNER_SAMPLE_PATCH = 4;
const MAX_CHROMA_FOR_KEY = 28;
const INK_DARK_CHROMA_GUARD = 65;
const INK_DARK_LUMA_CUTOFF = 85;
const INK_AA_LUMA_MAX = 185;
const INTERIOR_DIST_RATIO = 0.72;
const INTERIOR_CHROMA_CAP = 18;
const INK_LIGHT_CHROMA_GUARD = 35;
const INK_LIGHT_LUMA_CUTOFF = 185;
const INK_ALPHA_FLOOR = 16;
const LIGHT_INK_RGB = [248, 250, 252] as const;
const DARK_INK_RGB = [12, 18, 34] as const;

export function applyMediaFocalCropMode(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  params: PrepWorkerParams
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source);
  const cx = (params.focalX ?? DEFAULT_FOCAL_CENTER) * width;
  const cy = (params.focalY ?? DEFAULT_FOCAL_CENTER) * height;
  const radius = Math.max(8, (params.focalRadius ?? DEFAULT_FOCAL_RADIUS) * Math.min(width, height));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= radius) continue;
      const idx = (y * width + x) * RGBA_STRIDE;
      const fade = Math.max(0.58, 1 - ((dist - radius) / Math.max(1, radius * 2)) * FOCAL_VIGNETTE_GAIN);
      out[idx] = clampChannel(out[idx] * fade);
      out[idx + 1] = clampChannel(out[idx + 1] * fade);
      out[idx + 2] = clampChannel(out[idx + 2] * fade);
    }
  }
  return out;
}

function estimateCornerBackgroundColor(
  source: Uint8ClampedArray,
  width: number,
  height: number
): [number, number, number] {
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  const patch = Math.min(CORNER_SAMPLE_PATCH, Math.max(1, Math.floor(Math.min(width, height) / 4)));
  const corners: ReadonlyArray<[number, number]> = [
    [0, 0],
    [width - patch, 0],
    [0, height - patch],
    [width - patch, height - patch],
  ];
  for (const [ox, oy] of corners) {
    for (let dy = 0; dy < patch; dy += 1) {
      for (let dx = 0; dx < patch; dx += 1) {
        const idx = ((oy + dy) * width + (ox + dx)) * RGBA_STRIDE;
        if (source[idx + ALPHA_OFFSET] === 0) continue;
        rSum += source[idx];
        gSum += source[idx + 1];
        bSum += source[idx + 2];
        count += 1;
      }
    }
  }
  if (count === 0) return [MAX_CHANNEL, MAX_CHANNEL, MAX_CHANNEL];
  return [Math.round(rSum / count), Math.round(gSum / count), Math.round(bSum / count)];
}

function markInteriorBgCounters(opts: {
  source: Uint8ClampedArray;
  bgMask: Uint8Array;
  bgRgb: readonly [number, number, number];
  threshold: number;
}): void {
  const { source, bgMask, bgRgb, threshold } = opts;
  const tightDist = threshold * INTERIOR_DIST_RATIO;
  const bgChroma = computeChroma(bgRgb[0], bgRgb[1], bgRgb[2]);
  for (let i = 0; i < bgMask.length; i += 1) {
    if (bgMask[i] === 1) continue;
    const o = i * RGBA_STRIDE;
    const dist = Math.hypot(source[o] - bgRgb[0], source[o + 1] - bgRgb[1], source[o + 2] - bgRgb[2]);
    const satDiff = Math.abs(computeChroma(source[o], source[o + 1], source[o + 2]) - bgChroma);
    if (dist <= tightDist && satDiff <= INTERIOR_CHROMA_CAP) {
      bgMask[i] = 1;
    }
  }
}

function floodExteriorBgMask(opts: {
  source: Uint8ClampedArray;
  width: number;
  height: number;
  threshold: number;
}): Uint8Array {
  const { source, width, height, threshold } = opts;
  const bgRgb = estimateCornerBackgroundColor(source, width, height);
  const bgChroma = computeChroma(bgRgb[0], bgRgb[1], bgRgb[2]);
  const visited = new Uint8Array(width * height);
  const bgMask = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const enqueue = (x: number, y: number) => {
    const pIdx = y * width + x;
    if (visited[pIdx]) return;
    const o = pIdx * RGBA_STRIDE;
    const isAlphaBg = source[o + ALPHA_OFFSET] < INK_ALPHA_FLOOR;
    const dist = Math.hypot(source[o] - bgRgb[0], source[o + 1] - bgRgb[1], source[o + 2] - bgRgb[2]);
    const satDiff = Math.abs(computeChroma(source[o], source[o + 1], source[o + 2]) - bgChroma);
    if (!isAlphaBg && (dist > threshold || satDiff > MAX_CHROMA_FOR_KEY)) return;
    visited[pIdx] = 1;
    bgMask[pIdx] = 1;
    queue[tail] = pIdx;
    tail += 1;
  };

  for (let x = 0; x < width; x += 1) { enqueue(x, 0); enqueue(x, height - 1); }
  for (let y = 1; y < height - 1; y += 1) { enqueue(0, y); enqueue(width - 1, y); }
  while (head < tail) {
    const cur = queue[head];
    head += 1;
    const cx = cur % width;
    const cy = (cur - cx) / width;
    if (cx > 0) enqueue(cx - 1, cy);
    if (cx + 1 < width) enqueue(cx + 1, cy);
    if (cy > 0) enqueue(cx, cy - 1);
    if (cy + 1 < height) enqueue(cx, cy + 1);
  }
  markInteriorBgCounters({ source, bgMask, bgRgb, threshold });
  return bgMask;
}

function computeOvalMaskAlpha(opts: { x: number; y: number; width: number; height: number; featherPx: number }): number {
  const nx = (opts.x - opts.width / 2) / Math.max(1, opts.width / 2);
  const ny = (opts.y - opts.height / 2) / Math.max(1, opts.height / 2);
  const radial = Math.hypot(nx, ny);
  const edgeWidth = Math.max(0.02, opts.featherPx / Math.max(1, Math.min(opts.width, opts.height)));
  const t = Math.max(0, Math.min(1, (1 - radial) / edgeWidth));
  return Math.round(t * MAX_CHANNEL);
}

function computeEdgeFeatherAlpha(opts: {
  source: Uint8ClampedArray; bgMask: Uint8Array; x: number; y: number; width: number; height: number; featherPx: number;
}): number {
  const { source, bgMask, x, y, width, height, featherPx } = opts;
  const pIdx = y * width + x;
  if (bgMask[pIdx] === 1) return 0;
  const origAlpha = source[pIdx * RGBA_STRIDE + ALPHA_OFFSET];
  if (featherPx <= 0) return origAlpha;
  let nearBg = 0;
  let total = 0;
  const step = Math.max(1, Math.min(3, Math.ceil(featherPx / 4)));
  for (let dy = -step; dy <= step; dy += step) {
    const sy = Math.max(0, Math.min(height - 1, y + dy));
    for (let dx = -step; dx <= step; dx += step) {
      nearBg += bgMask[sy * width + Math.max(0, Math.min(width - 1, x + dx))];
      total += 1;
    }
  }
  const ratio = 1 - nearBg / Math.max(1, total);
  return clampChannel(origAlpha * Math.min(1, ratio * 1.15));
}

function applyVariantInkTone(
  out: Uint8ClampedArray,
  idx: number,
  variantTone: CutoutVariantTone
): void {
  if (variantTone === "original" || out[idx + ALPHA_OFFSET] < INK_ALPHA_FLOOR) return;
  const r = out[idx];
  const g = out[idx + 1];
  const b = out[idx + 2];
  const chroma = computeChroma(r, g, b);
  const luma = computeLuma(r, g, b);
  if (variantTone === "light_ink" && luma < INK_AA_LUMA_MAX && chroma <= INK_DARK_CHROMA_GUARD) {
    out[idx] = LIGHT_INK_RGB[0];
    out[idx + 1] = LIGHT_INK_RGB[1];
    out[idx + 2] = LIGHT_INK_RGB[2];
    if (luma > INK_DARK_LUMA_CUTOFF) {
      const aaOpacity = 1 - (luma - INK_DARK_LUMA_CUTOFF) / (INK_AA_LUMA_MAX - INK_DARK_LUMA_CUTOFF);
      out[idx + ALPHA_OFFSET] = clampChannel(out[idx + ALPHA_OFFSET] * Math.max(0.15, aaOpacity));
    }
  } else if (variantTone === "dark_ink" && luma >= INK_LIGHT_LUMA_CUTOFF && chroma <= INK_LIGHT_CHROMA_GUARD) {
    out[idx] = DARK_INK_RGB[0];
    out[idx + 1] = DARK_INK_RGB[1];
    out[idx + 2] = DARK_INK_RGB[2];
  }
}

export function applyCutoutMode(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  params: PrepWorkerParams
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source);
  const method: CutoutMethodKind = params.cutoutMethod ?? "chroma_luma_key";
  const featherPx = Math.max(0, params.featherPx ?? DEFAULT_FEATHER_PX);
  const threshold = Math.max(6, params.chromaThreshold ?? DEFAULT_CHROMA_THRESHOLD);
  const variantTone: CutoutVariantTone = params.variantTone ?? "original";
  const invert = Boolean(params.invertCutout);
  const bgMask = method === "oval_mask" ? null : floodExteriorBgMask({ source, width, height, threshold });

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * RGBA_STRIDE;
      const keyAlpha = bgMask ? computeEdgeFeatherAlpha({ source, bgMask, x, y, width, height, featherPx }) : out[idx + ALPHA_OFFSET];
      const ovalAlpha = method === "chroma_luma_key" ? out[idx + ALPHA_OFFSET] : computeOvalMaskAlpha({ x, y, width, height, featherPx });
      let nextAlpha = method === "oval_mask" ? ovalAlpha : method === "hybrid" ? Math.min(keyAlpha, ovalAlpha) : keyAlpha;
      if (invert) nextAlpha = MAX_CHANNEL - nextAlpha;
      out[idx + ALPHA_OFFSET] = clampChannel(nextAlpha);
      applyVariantInkTone(out, idx, variantTone);
    }
  }
  return out;
}
