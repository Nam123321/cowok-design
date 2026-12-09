// @story 17.5
// @implements AC-01 (Mode #6 Dither & Halftone + Mode #7 Duotone, Film Grain, Chromatic Aberration & CRT Scanlines)
import {
  MAX_CHANNEL,
  RGBA_STRIDE,
  clampChannel,
  computeLuma,
  type DitherAlgorithmKind,
  type DuotonePresetKind,
  type PrepWorkerParams,
} from "./prep-lab-types";

const ALPHA_OFFSET = 3;
const DEFAULT_DITHER_CELL_PX = 6;
const DEFAULT_GRAIN_INTENSITY = 28;
const DEFAULT_CHROMATIC_PX = 3;
const SCANLINE_DARKEN = 0.72;
const PRNG_MULT = 1664525;
const PRNG_INC = 1013904223;
const PRNG_MASK = 0xffffffff;

const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
] as const;

const BAYER_8X8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
] as const;

const DUOTONE_PALETTES: Record<DuotonePresetKind, { shadow: [number, number, number]; highlight: [number, number, number] }> = {
  brand_electric: { shadow: [12, 22, 58], highlight: [255, 146, 48] },
  editorial_amber: { shadow: [28, 18, 12], highlight: [248, 212, 140] },
  cyber_violet: { shadow: [22, 10, 46], highlight: [96, 236, 255] },
  monochrome_ink: { shadow: [18, 20, 26], highlight: [244, 246, 248] },
};

function applyOrderedBayer(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  matrixSize: 4 | 8
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  const table = matrixSize === 4 ? BAYER_4X4 : BAYER_8X8;
  const denom = matrixSize * matrixSize;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * RGBA_STRIDE;
      const threshold = ((table[(y % matrixSize) * matrixSize + (x % matrixSize)] + 0.5) / denom) * MAX_CHANNEL;
      const luma = computeLuma(source[idx], source[idx + 1], source[idx + 2]);
      const bit = luma >= threshold ? MAX_CHANNEL : 0;
      out[idx] = bit;
      out[idx + 1] = bit;
      out[idx + 2] = bit;
      out[idx + ALPHA_OFFSET] = source[idx + ALPHA_OFFSET];
    }
  }
  return out;
}

function applyErrorDiffusionDither(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  kind: "floyd_steinberg" | "atkinson"
): Uint8ClampedArray {
  const work = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * RGBA_STRIDE;
    work[i] = computeLuma(source[o], source[o + 1], source[o + 2]);
  }
  const out = new Uint8ClampedArray(source.length);
  const pushErr = (nx: number, ny: number, delta: number) => {
    if (nx >= 0 && nx < width && ny >= 0 && ny < height) work[ny * width + nx] += delta;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pIdx = y * width + x;
      const oldVal = work[pIdx];
      const nextVal = oldVal >= 128 ? MAX_CHANNEL : 0;
      const err = oldVal - nextVal;
      if (kind === "floyd_steinberg") {
        pushErr(x + 1, y, err * (7 / 16));
        pushErr(x - 1, y + 1, err * (3 / 16));
        pushErr(x, y + 1, err * (5 / 16));
        pushErr(x + 1, y + 1, err * (1 / 16));
      } else {
        const share = err / 8;
        pushErr(x + 1, y, share);
        pushErr(x + 2, y, share);
        pushErr(x - 1, y + 1, share);
        pushErr(x, y + 1, share);
        pushErr(x + 1, y + 1, share);
        pushErr(x, y + 2, share);
      }
      const o = pIdx * RGBA_STRIDE;
      out[o] = nextVal;
      out[o + 1] = nextVal;
      out[o + 2] = nextVal;
      out[o + ALPHA_OFFSET] = source[o + ALPHA_OFFSET];
    }
  }
  return out;
}

function applyHalftoneGrid(opts: {
  source: Uint8ClampedArray; width: number; height: number; cellPx: number; isCmyk: boolean;
}): Uint8ClampedArray {
  const { source, width, height, cellPx, isCmyk } = opts;
  const out = new Uint8ClampedArray(source.length);
  const step = Math.max(2, Math.min(16, Math.round(cellPx)));
  for (let y = 0; y < height; y += 1) {
    const cy = Math.floor(y / step) * step + step * 0.5;
    for (let x = 0; x < width; x += 1) {
      const cx = Math.floor(x / step) * step + step * 0.5;
      const sx = Math.min(width - 1, Math.round(cx));
      const sy = Math.min(height - 1, Math.round(cy));
      const sIdx = (sy * width + sx) * RGBA_STRIDE;
      const dst = (y * width + x) * RGBA_STRIDE;
      const dist = Math.hypot(x - cx, y - cy) / (step * 0.65);
      if (isCmyk) {
        const cyanInk = 1 - source[sIdx] / MAX_CHANNEL;
        const magInk = 1 - source[sIdx + 1] / MAX_CHANNEL;
        const yelInk = 1 - source[sIdx + 2] / MAX_CHANNEL;
        out[dst] = dist <= cyanInk ? 48 : MAX_CHANNEL;
        out[dst + 1] = dist <= magInk ? 48 : MAX_CHANNEL;
        out[dst + 2] = dist <= yelInk ? 48 : MAX_CHANNEL;
      } else {
        const ink = 1 - computeLuma(source[sIdx], source[sIdx + 1], source[sIdx + 2]) / MAX_CHANNEL;
        const val = dist <= ink ? 18 : 246;
        out[dst] = val;
        out[dst + 1] = val;
        out[dst + 2] = val;
      }
      out[dst + ALPHA_OFFSET] = source[dst + ALPHA_OFFSET];
    }
  }
  return out;
}

export function applyDitherHalftoneMode(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  params: PrepWorkerParams
): Uint8ClampedArray {
  const alg: DitherAlgorithmKind = params.ditherAlgorithm ?? "bayer8";
  const cellPx = params.ditherCellPx ?? DEFAULT_DITHER_CELL_PX;
  if (alg === "bayer4") return applyOrderedBayer(source, width, height, 4);
  if (alg === "bayer8") return applyOrderedBayer(source, width, height, 8);
  if (alg === "floyd_steinberg" || alg === "atkinson") {
    return applyErrorDiffusionDither(source, width, height, alg);
  }
  return applyHalftoneGrid({ source, width, height, cellPx, isCmyk: alg === "halftone_cmyk" });
}

function sampleClampedIdx(width: number, height: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(width - 1, x));
  const cy = Math.max(0, Math.min(height - 1, y));
  return (cy * width + cx) * RGBA_STRIDE;
}

export function applyDuotoneGrainMode(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  params: PrepWorkerParams
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  const palette = DUOTONE_PALETTES[params.duotonePreset ?? "brand_electric"];
  const grain = Math.max(0, Math.min(100, params.grainIntensity ?? DEFAULT_GRAIN_INTENSITY)) * 0.55;
  const shift = Math.max(0, Math.min(12, Math.round(params.chromaticShiftPx ?? DEFAULT_CHROMATIC_PX)));
  const scanlines = Boolean(params.crtScanlines);
  let seed = 1337;

  for (let y = 0; y < height; y += 1) {
    const scanFactor = scanlines && y % 2 === 1 ? SCANLINE_DARKEN : 1;
    for (let x = 0; x < width; x += 1) {
      seed = (Math.imul(seed, PRNG_MULT) + PRNG_INC) >>> 0;
      const noise = ((seed / PRNG_MASK) - 0.5) * grain;
      const rIdx = sampleClampedIdx(width, height, x - shift, y);
      const cIdx = sampleClampedIdx(width, height, x, y);
      const bIdx = sampleClampedIdx(width, height, x + shift, y);
      const t = computeLuma(source[rIdx], source[cIdx + 1], source[bIdx + 2]) / MAX_CHANNEL;
      const rMix = (palette.shadow[0] + (palette.highlight[0] - palette.shadow[0]) * t + noise) * scanFactor;
      const gMix = (palette.shadow[1] + (palette.highlight[1] - palette.shadow[1]) * t + noise) * scanFactor;
      const bMix = (palette.shadow[2] + (palette.highlight[2] - palette.shadow[2]) * t + noise) * scanFactor;
      out[cIdx] = clampChannel(rMix);
      out[cIdx + 1] = clampChannel(gMix);
      out[cIdx + 2] = clampChannel(bMix);
      out[cIdx + ALPHA_OFFSET] = source[cIdx + ALPHA_OFFSET];
    }
  }
  return out;
}
