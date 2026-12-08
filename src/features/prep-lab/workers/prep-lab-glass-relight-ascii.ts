// @story 17.5
// @implements AC-01 (Fluted/Liquid/Frosted Glass + RGB Chromatic Dispersion, Sobel Tangent Normal Relight & Inverted/Colorized ASCII)
import {
  MAX_CHANNEL,
  RGBA_STRIDE,
  clampChannel,
  computeLuma,
  type AsciiCharsetKind,
  type GlassStyleKind,
  type PrepWorkerParams,
  type RelightOutputKind,
} from "./prep-lab-types";

const ASCII_CHARSETS: Record<AsciiCharsetKind, string> = {
  dense: "@%#*+=-:. ",
  blocks: "█▓▒░:. ",
  minimal: "#+*-. ",
};

const ALPHA_OFFSET = 3;
const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_REFRACTION_PX = 3;
const DEFAULT_AZIMUTH_DEG = 45;
const DEFAULT_ELEVATION_DEG = 40;
const DEFAULT_ASCII_COLS = 36;
const FLUTED_PILLAR_COUNT = 22;
const LIQUID_WAVE_CYCLES = 4;
const SPECULAR_EXPONENT = 16;
const SPECULAR_GAIN = 96;
const AMBIENT_GAIN = 0.28;
const DIFFUSE_GAIN = 0.85;
const MIN_CANVAS_NORM = 128;

interface PixelSampleTarget {
  source: Uint8ClampedArray;
  width: number;
  height: number;
  x: number;
  y: number;
}

function sampleRgbClamped(t: PixelSampleTarget): [number, number, number, number] {
  const cx = Math.max(0, Math.min(t.width - 1, Math.round(t.x)));
  const cy = Math.max(0, Math.min(t.height - 1, Math.round(t.y)));
  const idx = (cy * t.width + cx) * RGBA_STRIDE;
  return [t.source[idx], t.source[idx + 1], t.source[idx + 2], t.source[idx + ALPHA_OFFSET]];
}

function computeGlassOffset(opts: {
  x: number; y: number; width: number; height: number; style: GlassStyleKind; strength: number;
}): [number, number, number] {
  const { x, y, width, height, style, strength } = opts;
  if (style === "fluted") {
    const phase = (x / Math.max(1, width)) * FLUTED_PILLAR_COUNT * Math.PI * 2;
    const dx = Math.sin(phase) * strength * 1.4;
    const specBoost = Math.pow(Math.max(0, Math.cos(phase)), 6) * 24;
    return [dx, Math.cos(phase * 0.5) * strength * 0.35, specBoost];
  }
  if (style === "liquid") {
    const u = (x / Math.max(1, width)) * Math.PI * LIQUID_WAVE_CYCLES;
    const v = (y / Math.max(1, height)) * Math.PI * LIQUID_WAVE_CYCLES;
    return [Math.sin(u + Math.cos(v)) * strength * 1.6, Math.cos(v + Math.sin(u)) * strength * 1.6, 12];
  }
  const dx = Math.round(Math.sin(y * 0.28) * strength);
  const dy = Math.round(Math.cos(x * 0.28) * strength);
  return [dx, dy, 8];
}

export function applyGlassMode(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  params: PrepWorkerParams
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  const strength = Math.max(0, params.refractionPx ?? DEFAULT_REFRACTION_PX);
  const style: GlassStyleKind = params.glassStyle ?? "fluted";
  const chromaSpread = Math.max(0, params.glassChromatic ?? 2);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [dx, dy, sheen] = computeGlassOffset({ x, y, width, height, style, strength });
      const [r, , , a] = sampleRgbClamped({ source, width, height, x: x + dx + chromaSpread, y: y + dy });
      const [, g] = sampleRgbClamped({ source, width, height, x: x + dx, y: y + dy });
      const [, , b] = sampleRgbClamped({ source, width, height, x: x + dx - chromaSpread, y: y + dy });
      const dst = (y * width + x) * RGBA_STRIDE;
      out[dst] = clampChannel(r + sheen);
      out[dst + 1] = clampChannel(g + sheen);
      out[dst + 2] = clampChannel(b + sheen);
      out[dst + ALPHA_OFFSET] = a;
    }
  }
  return out;
}

function sampleLuma(t: PixelSampleTarget): number {
  const [r, g, b] = sampleRgbClamped(t);
  return computeLuma(r, g, b) / MAX_CHANNEL;
}

function computeSobelNormal(t: PixelSampleTarget): [number, number, number, number] {
  const { source, width, height, x, y } = t;
  const tl = sampleLuma({ source, width, height, x: x - 1, y: y - 1 });
  const tc = sampleLuma({ source, width, height, x, y: y - 1 });
  const tr = sampleLuma({ source, width, height, x: x + 1, y: y - 1 });
  const ml = sampleLuma({ source, width, height, x: x - 1, y });
  const mc = sampleLuma({ source, width, height, x, y });
  const mr = sampleLuma({ source, width, height, x: x + 1, y });
  const bl = sampleLuma({ source, width, height, x: x - 1, y: y + 1 });
  const bc = sampleLuma({ source, width, height, x, y: y + 1 });
  const br = sampleLuma({ source, width, height, x: x + 1, y: y + 1 });
  const gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * 2.2;
  const gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * 2.2;
  const nx = -gx;
  const ny = -gy;
  const nz = 1;
  const invLen = 1 / Math.hypot(nx, ny, nz);
  return [nx * invLen, ny * invLen, nz * invLen, mc];
}

export function applyDepthRelightMode(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  params: PrepWorkerParams
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  const azRad = (params.lightAzimuthDeg ?? DEFAULT_AZIMUTH_DEG) * DEG_TO_RAD;
  const elRad = (params.lightElevationDeg ?? DEFAULT_ELEVATION_DEG) * DEG_TO_RAD;
  const mode: RelightOutputKind = params.relightOutput ?? "lit";
  const lx = Math.cos(azRad) * Math.cos(elRad);
  const ly = Math.sin(azRad) * Math.cos(elRad);
  const lz = Math.sin(elRad);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * RGBA_STRIDE;
      const [nx, ny, nz, depth] = computeSobelNormal({ source, width, height, x, y });
      if (mode === "normal_map") {
        out[idx] = clampChannel((nx * 0.5 + 0.5) * MAX_CHANNEL);
        out[idx + 1] = clampChannel((ny * 0.5 + 0.5) * MAX_CHANNEL);
        out[idx + 2] = clampChannel((nz * 0.5 + 0.5) * MAX_CHANNEL);
      } else if (mode === "depth_map") {
        const gVal = clampChannel(depth * MAX_CHANNEL);
        out[idx] = gVal;
        out[idx + 1] = gVal;
        out[idx + 2] = gVal;
      } else {
        const ndotl = Math.max(0, nx * lx + ny * ly + nz * lz);
        const halfVecZ = 1 + lz;
        const halfLen = Math.max(1e-6, Math.hypot(lx, ly, halfVecZ));
        const spec = Math.pow(Math.max(0, (nx * lx + ny * ly + nz * halfVecZ) / halfLen), SPECULAR_EXPONENT) * SPECULAR_GAIN;
        const shade = AMBIENT_GAIN + ndotl * DIFFUSE_GAIN;
        out[idx] = clampChannel(source[idx] * shade + spec);
        out[idx + 1] = clampChannel(source[idx + 1] * shade + spec);
        out[idx + 2] = clampChannel(source[idx + 2] * shade + spec);
      }
      out[idx + ALPHA_OFFSET] = source[idx + ALPHA_OFFSET];
    }
  }
  return out;
}

function paintAsciiBlock(opts: {
  out: Uint8ClampedArray;
  width: number;
  height: number;
  row: number;
  col: number;
  cellW: number;
  cellH: number;
  density: number;
  colorized: boolean;
  rgb: readonly [number, number, number];
}): void {
  const { out, width, height, row, col, cellW, cellH, density, colorized, rgb } = opts;
  const yStart = Math.floor(row * cellH);
  const yEnd = Math.min(height, Math.ceil((row + 1) * cellH));
  const xStart = Math.floor(col * cellW);
  const xEnd = Math.min(width, Math.ceil((col + 1) * cellW));
  for (let py = yStart; py < yEnd; py += 1) {
    for (let px = xStart; px < xEnd; px += 1) {
      const dIdx = (py * width + px) * RGBA_STRIDE;
      if (colorized) {
        out[dIdx] = clampChannel(rgb[0] * density);
        out[dIdx + 1] = clampChannel(rgb[1] * density);
        out[dIdx + 2] = clampChannel(rgb[2] * density);
      } else {
        const mono = clampChannel(density * MAX_CHANNEL);
        out[dIdx] = mono;
        out[dIdx + 1] = mono;
        out[dIdx + 2] = mono;
      }
      out[dIdx + ALPHA_OFFSET] = MAX_CHANNEL;
    }
  }
}

export function applyAsciiMode(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  params: PrepWorkerParams
): { pixels: Uint8ClampedArray; asciiText: string } {
  const out = new Uint8ClampedArray(source.length);
  const requestedCols = Math.max(8, Math.min(MIN_CANVAS_NORM, Math.round(params.asciiCols ?? DEFAULT_ASCII_COLS)));
  const cols = Math.max(1, Math.min(requestedCols, width));
  const charset = ASCII_CHARSETS[params.asciiCharset ?? "dense"];
  const invert = Boolean(params.asciiInvert);
  const colorized = Boolean(params.asciiColorized);
  const rows = Math.max(4, Math.min(cols, Math.round(cols * (height / Math.max(1, width)) * 0.55)));
  const cellW = Math.max(1, width / cols);
  const cellH = Math.max(1, height / rows);
  const lines: string[] = [];

  for (let row = 0; row < rows; row += 1) {
    let line = "";
    for (let col = 0; col < cols; col += 1) {
      const sx = Math.min(width - 1, Math.floor((col + 0.5) * cellW));
      const sy = Math.min(height - 1, Math.floor((row + 0.5) * cellH));
      const sIdx = (sy * width + sx) * RGBA_STRIDE;
      const rgb: [number, number, number] = [source[sIdx], source[sIdx + 1], source[sIdx + 2]];
      const sampleTone = invert ? 1 - computeLuma(rgb[0], rgb[1], rgb[2]) / MAX_CHANNEL : computeLuma(rgb[0], rgb[1], rgb[2]) / MAX_CHANNEL;
      const charIdx = Math.min(charset.length - 1, Math.max(0, Math.floor(sampleTone * (charset.length - 1))));
      line += charset[charIdx];
      const baseDensity = charIdx / Math.max(1, charset.length - 1);
      paintAsciiBlock({ out, width, height, row, col, cellW, cellH, density: invert ? 1 - baseDensity : baseDensity, colorized, rgb });
    }
    lines.push(line);
  }
  return { pixels: out, asciiText: lines.join("\n") };
}
