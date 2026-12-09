// @story 17.5
// @implements AC-01, AC-05 (Deterministic 7-Mode Pure-Typed-Array Processor for Worker + Test Reuse, Zero Node Buffer)
import { applyCutoutMode, applyMediaFocalCropMode } from "./prep-lab-cutout-and-crop";
import { applyDitherHalftoneMode, applyDuotoneGrainMode } from "./prep-lab-dither-duotone";
import { applyAsciiMode, applyDepthRelightMode, applyGlassMode } from "./prep-lab-glass-relight-ascii";
import { RGBA_STRIDE, type PrepWorkerParams, type PrepWorkerRequest, type PrepWorkerResponse } from "./prep-lab-types";

export type { PrepWorkerParams, PrepWorkerRequest, PrepWorkerResponse };

/** Executes deterministic pure-Uint8ClampedArray transformations across all 7 Prep Lab v2 modes. */
export function processPrepLabPixels(req: PrepWorkerRequest): PrepWorkerResponse {
  const { requestId, mode, width, height, pixels, params } = req;
  if (width <= 0 || height <= 0 || pixels.length < width * height * RGBA_STRIDE) {
    return { requestId, mode, width: Math.max(0, width), height: Math.max(0, height), pixels: new Uint8ClampedArray(pixels) };
  }
  if (mode === "ascii") {
    const ascii = applyAsciiMode(pixels, width, height, params);
    return { requestId, mode, width, height, pixels: ascii.pixels, asciiText: ascii.asciiText };
  }
  if (mode === "cutout") {
    return { requestId, mode, width, height, pixels: applyCutoutMode(pixels, width, height, params) };
  }
  if (mode === "depth_relight") {
    return { requestId, mode, width, height, pixels: applyDepthRelightMode(pixels, width, height, params) };
  }
  if (mode === "glass") {
    return { requestId, mode, width, height, pixels: applyGlassMode(pixels, width, height, params) };
  }
  if (mode === "dither_halftone") {
    return { requestId, mode, width, height, pixels: applyDitherHalftoneMode(pixels, width, height, params) };
  }
  if (mode === "duotone_grain") {
    return { requestId, mode, width, height, pixels: applyDuotoneGrainMode(pixels, width, height, params) };
  }
  return { requestId, mode, width, height, pixels: applyMediaFocalCropMode(pixels, width, height, params) };
}
