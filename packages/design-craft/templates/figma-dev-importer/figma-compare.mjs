#!/usr/bin/env node
// @story 15.2
// @implements AC-02
// Visual & bounding-box delta check comparing Chromium 1440x900 baseline against Figma export.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_MIN_HEADER_LEN = 33;
const CHUNK_HEADER_LEN = 8;
const CHUNK_CRC_LEN = 4;
const RGBA_CHANNELS = 4;
const OPAQUE_ALPHA = 255;
const BYTE_MASK = 0xff;
const DEFAULT_CHANNEL_TOLERANCE = 2;
const DELTA_PRECISION = 6;

const COLOR_TYPE_GRAY = 0;
const COLOR_TYPE_RGB = 2;
const COLOR_TYPE_INDEXED = 3;
const COLOR_TYPE_GRAY_ALPHA = 4;
const COLOR_TYPE_RGBA = 6;

const SAMPLES_BY_COLOR_TYPE = {
  [COLOR_TYPE_GRAY]: 1,
  [COLOR_TYPE_RGB]: 3,
  [COLOR_TYPE_INDEXED]: 1,
  [COLOR_TYPE_GRAY_ALPHA]: 2,
  [COLOR_TYPE_RGBA]: 4,
};

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    if (key.startsWith("--")) {
      const name = key.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      args[name] = val;
    }
  }
  return args;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilterScanline(filterType, rawLine, prevLine, bpp) {
  const out = new Uint8Array(rawLine.length);
  for (let i = 0; i < rawLine.length; i += 1) {
    const raw = rawLine[i];
    const left = i >= bpp ? out[i - bpp] : 0;
    const up = prevLine ? prevLine[i] : 0;
    const upLeft = prevLine && i >= bpp ? prevLine[i - bpp] : 0;
    let val = raw;
    if (filterType === 1) val = (raw + left) & BYTE_MASK;
    else if (filterType === 2) val = (raw + up) & BYTE_MASK;
    else if (filterType === 3) val = (raw + ((left + up) >> 1)) & BYTE_MASK;
    else if (filterType === 4) val = (raw + paethPredictor(left, up, upLeft)) & BYTE_MASK;
    else if (filterType !== 0) {
      throw new Error(`Unsupported PNG scanline filter type: ${filterType}`);
    }
    out[i] = val;
  }
  return out;
}

function parsePngChunks(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < PNG_MIN_HEADER_LEN || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Invalid PNG signature");
  }
  let offset = PNG_SIGNATURE.length;
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idatParts = [];

  while (offset + CHUNK_HEADER_LEN + CHUNK_CRC_LEN <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + CHUNK_HEADER_LEN).toString("ascii");
    const dataStart = offset + CHUNK_HEADER_LEN;
    const dataEnd = dataStart + length;
    if (dataEnd + CHUNK_CRC_LEN > buf.length) {
      throw new Error(`Truncated PNG chunk: ${type}`);
    }
    const chunkData = buf.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      ihdr = {
        width: chunkData.readUInt32BE(0),
        height: chunkData.readUInt32BE(4),
        bitDepth: chunkData[8],
        colorType: chunkData[9],
        compression: chunkData[10],
        filter: chunkData[11],
        interlace: chunkData[12],
      };
    } else if (type === "PLTE") {
      palette = chunkData;
    } else if (type === "tRNS") {
      trns = chunkData;
    } else if (type === "IDAT") {
      idatParts.push(chunkData);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + CHUNK_CRC_LEN;
  }
  if (!ihdr || idatParts.length === 0) {
    throw new Error("PNG missing IHDR or IDAT chunks");
  }
  return { ihdr, palette, trns, compressed: Buffer.concat(idatParts) };
}

function writeRowToRgba(rgba, rowOffset, scanline, width, ihdr, palette, trns) {
  for (let x = 0; x < width; x += 1) {
    const dst = rowOffset + x * RGBA_CHANNELS;
    if (ihdr.colorType === COLOR_TYPE_RGBA) {
      const src = x * RGBA_CHANNELS;
      rgba[dst] = scanline[src];
      rgba[dst + 1] = scanline[src + 1];
      rgba[dst + 2] = scanline[src + 2];
      rgba[dst + 3] = scanline[src + 3];
    } else if (ihdr.colorType === COLOR_TYPE_RGB) {
      const src = x * 3;
      rgba[dst] = scanline[src];
      rgba[dst + 1] = scanline[src + 1];
      rgba[dst + 2] = scanline[src + 2];
      rgba[dst + 3] = OPAQUE_ALPHA;
    } else if (ihdr.colorType === COLOR_TYPE_GRAY) {
      const g = scanline[x];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = OPAQUE_ALPHA;
    } else if (ihdr.colorType === COLOR_TYPE_GRAY_ALPHA) {
      const src = x * 2;
      const g = scanline[src];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = scanline[src + 1];
    } else if (ihdr.colorType === COLOR_TYPE_INDEXED) {
      if (!palette) throw new Error("Indexed PNG missing PLTE chunk");
      const idx = scanline[x];
      const pOff = idx * 3;
      rgba[dst] = palette[pOff] ?? 0;
      rgba[dst + 1] = palette[pOff + 1] ?? 0;
      rgba[dst + 2] = palette[pOff + 2] ?? 0;
      rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : OPAQUE_ALPHA;
    }
  }
}

export function decodePngToRgba(buf) {
  const { ihdr, palette, trns, compressed } = parsePngChunks(buf);
  const samplesPerPixel = SAMPLES_BY_COLOR_TYPE[ihdr.colorType];
  if (!samplesPerPixel || ihdr.bitDepth !== 8 || ihdr.interlace !== 0) {
    throw new Error(
      `Unsupported PNG format (colorType=${ihdr.colorType}, bitDepth=${ihdr.bitDepth}, interlace=${ihdr.interlace})`
    );
  }
  const inflated = inflateSync(compressed);
  const stride = ihdr.width * samplesPerPixel;
  const expectedLen = ihdr.height * (stride + 1);
  if (inflated.length < expectedLen) {
    throw new Error(`Inflated PNG data truncated (${inflated.length} < ${expectedLen})`);
  }
  const rgba = new Uint8Array(ihdr.width * ihdr.height * RGBA_CHANNELS);
  let prevLine = null;
  for (let y = 0; y < ihdr.height; y += 1) {
    const lineStart = y * (stride + 1);
    const filterType = inflated[lineStart];
    const rawLine = inflated.subarray(lineStart + 1, lineStart + 1 + stride);
    const scanline = unfilterScanline(filterType, rawLine, prevLine, samplesPerPixel);
    writeRowToRgba(rgba, y * ihdr.width * RGBA_CHANNELS, scanline, ihdr.width, ihdr, palette, trns);
    prevLine = scanline;
  }
  return { width: ihdr.width, height: ihdr.height, rgba };
}

export function comparePngPixels(bufA, bufB, channelTolerance = DEFAULT_CHANNEL_TOLERANCE) {
  const imgA = decodePngToRgba(bufA);
  const imgB = decodePngToRgba(bufB);
  const maxW = Math.max(imgA.width, imgB.width);
  const maxH = Math.max(imgA.height, imgB.height);
  const totalPixels = maxW * maxH;
  const dimensionsMatch = imgA.width === imgB.width && imgA.height === imgB.height;
  if (totalPixels === 0) {
    return {
      pixelDeltaRatio: 0,
      byteDeltaRatio: 0,
      differingPixels: 0,
      totalPixels: 0,
      dimensionsMatch,
      refDimensions: { width: imgA.width, height: imgA.height },
      figmaDimensions: { width: imgB.width, height: imgB.height },
    };
  }
  let differingPixels = 0;
  for (let y = 0; y < maxH; y += 1) {
    for (let x = 0; x < maxW; x += 1) {
      if (x >= imgA.width || y >= imgA.height || x >= imgB.width || y >= imgB.height) {
        differingPixels += 1;
        continue;
      }
      const offA = (y * imgA.width + x) * RGBA_CHANNELS;
      const offB = (y * imgB.width + x) * RGBA_CHANNELS;
      const differs =
        Math.abs(imgA.rgba[offA] - imgB.rgba[offB]) > channelTolerance ||
        Math.abs(imgA.rgba[offA + 1] - imgB.rgba[offB + 1]) > channelTolerance ||
        Math.abs(imgA.rgba[offA + 2] - imgB.rgba[offB + 2]) > channelTolerance ||
        Math.abs(imgA.rgba[offA + 3] - imgB.rgba[offB + 3]) > channelTolerance;
      if (differs) differingPixels += 1;
    }
  }
  const pixelDeltaRatio = Number((differingPixels / totalPixels).toFixed(DELTA_PRECISION));
  return {
    pixelDeltaRatio,
    byteDeltaRatio: pixelDeltaRatio,
    differingPixels,
    totalPixels,
    dimensionsMatch,
    refDimensions: { width: imgA.width, height: imgA.height },
    figmaDimensions: { width: imgB.width, height: imgB.height },
  };
}

export function compareByteBuffers(bufA, bufB) {
  const len = Math.max(bufA.length, bufB.length);
  if (len === 0) return { byteDeltaRatio: 0, differingBytes: 0, totalBytes: 0 };
  const minLen = Math.min(bufA.length, bufB.length);
  let diff = Math.abs(bufA.length - bufB.length);
  for (let i = 0; i < minLen; i += 1) {
    if (bufA[i] !== bufB[i]) diff += 1;
  }
  return {
    byteDeltaRatio: Number((diff / len).toFixed(DELTA_PRECISION)),
    differingBytes: diff,
    totalBytes: len,
  };
}

export function compareSceneBoundingBoxes(refNodes = [], figmaNodes = [], tolerancePx = 2.0) {
  const byId = new Map();
  const flatten = (nodes, out) => {
    for (const n of nodes) {
      if (n && n.id) out.set(n.id, n);
      if (Array.isArray(n?.children)) flatten(n.children, out);
    }
  };
  flatten(figmaNodes, byId);

  const refMap = new Map();
  flatten(refNodes, refMap);

  const mismatches = [];
  for (const [id, rNode] of refMap.entries()) {
    const fNode = byId.get(id);
    if (!fNode) {
      mismatches.push({ id, reason: "MISSING_IN_FIGMA" });
      continue;
    }
    const dx = Math.abs((rNode.x || 0) - (fNode.x || 0));
    const dy = Math.abs((rNode.y || 0) - (fNode.y || 0));
    const dw = Math.abs((rNode.width || 0) - (fNode.width || 0));
    const dh = Math.abs((rNode.height || 0) - (fNode.height || 0));
    if (dx > tolerancePx || dy > tolerancePx || dw > tolerancePx || dh > tolerancePx) {
      mismatches.push({ id, reason: "BBOX_DRIFT", dx, dy, dw, dh });
    }
  }
  return {
    checkedCount: refMap.size,
    mismatchCount: mismatches.length,
    mismatches,
  };
}

function resolveConfinedPath(rawPath, rootDir) {
  if (!rawPath || typeof rawPath !== "string" || rawPath.includes("\0")) {
    throw new Error(`Invalid CLI file path: ${String(rawPath)}`);
  }
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.resolve(realRoot, rawPath);
  const stat = fs.lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refused symlink or non-regular file: ${rawPath}`);
  }
  const realTarget = fs.realpathSync(candidate);
  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path escapes allowed --root boundary: ${rawPath}`);
  }
  return realTarget;
}

const isCliEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isCliEntry) {
  const args = parseArgs(process.argv);
  const rootDir = args.root || process.cwd();
  const maxDelta = Number.parseFloat(args["max-delta"] ?? "0.05");
  const tolerancePx = Number.parseFloat(args["tolerance-px"] ?? "2.0");

  if (!args.ref || !args.figma) {
    console.error("Usage: figma-compare.mjs --ref <chromium.png> --figma <figma.png> [--root <dir>] [--scene <ref.cowok-figma.json>] [--figma-scene <figma.json>] [--max-delta 0.05]");
    process.exit(2);
  }

  const refPath = resolveConfinedPath(args.ref, rootDir);
  const figPath = resolveConfinedPath(args.figma, rootDir);
  const refBuf = fs.readFileSync(refPath);
  const figBuf = fs.readFileSync(figPath);
  const pixelReport = comparePngPixels(refBuf, figBuf);

  let bboxReport = { checkedCount: 0, mismatchCount: 0, mismatches: [] };
  if (args.scene && args["figma-scene"]) {
    const scenePath = resolveConfinedPath(args.scene, rootDir);
    const figScenePath = resolveConfinedPath(args["figma-scene"], rootDir);
    const refScene = JSON.parse(fs.readFileSync(scenePath, "utf8"));
    const figScene = JSON.parse(fs.readFileSync(figScenePath, "utf8"));
    bboxReport = compareSceneBoundingBoxes(refScene.nodes, figScene.nodes, tolerancePx);
  }

  const passed = pixelReport.pixelDeltaRatio <= maxDelta && bboxReport.mismatchCount === 0;
  const result = {
    passed,
    state: passed ? "verified-editable" : "preflight-failed",
    pixelReport,
    bboxReport,
  };
  console.log(JSON.stringify(result, null, 2));
  process.exit(passed ? 0 : 1);
}
