// @story 17.5
// @implements AC-01, AC-04 (Prep Lab v2 Dedicated Worker Dispatch, Stale-Epoch Guard, Dynamic Aspect Canvas & Multi-Tile Undo)
import { useCallback, useEffect, useRef, useState } from "react";
import { prepLabClient } from "../../api/prep-lab";
import { useTranslation } from "../../hooks/useTranslation";
import type { FxExportPackageResponse, FxExportTarget } from "../../lib/validations/choreography";
import type { BuiltinPrepMode, FocalAnchor, PrepLabAsset } from "../../lib/validations/prep-lab";
import { PREP_LAB_MODES, type LoupeZoomFactor } from "./PrepLabControlsPane";
import {
  MAX_PREVIEW_EDGE_PX,
  computeAspectCanvasSize,
  decodeImageBlobToRgba,
  encodePreparedAssetBase64,
  type PrepOutputFormat,
  type PrepScaleFactor,
  type SourceImageMeta,
} from "./PrepLabImageIntakeBar";
import { PREP_LAB_TILE_SIZE_PX, PrepLabTileUndoStack, extractTileSnapshot, type PrepLabTilePatch } from "./tile-undo-buffer";
import { processPrepLabPixels, type PrepWorkerRequest, type PrepWorkerResponse } from "./workers/prep-lab-processor";
import type {
  AsciiCharsetKind,
  CutoutMethodKind,
  CutoutVariantTone,
  DitherAlgorithmKind,
  DuotonePresetKind,
  GlassStyleKind,
  PrepAspectPreset,
  RelightOutputKind,
} from "./workers/prep-lab-types";

export const SAMPLE_WIDTH = 256;
export const SAMPLE_HEIGHT = 256;
const RGBA_STRIDE = 4;
const ALPHA_CHANNEL_OFFSET = 3;
const SEED_RED_SCALE = 200;
const SEED_RED_BASE = 30;
const SEED_GREEN_SCALE = 180;
const SEED_GREEN_BASE = 40;
const SEED_BLUE_VALUE = 190;
const SEED_ALPHA_VALUE = 255;
const DEFAULT_FOCAL = { x: 0.5, y: 0.5, radius: 0.3 };
const DEFAULT_FEATHER_PX = 6;
const DEFAULT_CHROMA_THRESHOLD = 36;
const DEFAULT_REFRACTION_PX = 3;
const DEFAULT_GLASS_CHROMA_PX = 2;
const DEFAULT_ASCII_COLS = 36;
const DEFAULT_AZIMUTH_DEG = 45;
const DEFAULT_ELEVATION_DEG = 40;
const DEFAULT_DITHER_CELL_PX = 6;
const DEFAULT_GRAIN_INTENSITY = 28;
const DEFAULT_CHROMATIC_SHIFT_PX = 3;
const EXPORT_DURATION_MS = 1000;
const EXPORT_INTENSITY_PCT = 65;
const MAX_ASCII_SNAPSHOTS = 40;

interface CanvasDims {
  width: number;
  height: number;
}

interface TileSnapshot {
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  bytes: Uint8ClampedArray;
}

interface PendingWorkerJob {
  beforeTiles: TileSnapshot[];
  dims: CanvasDims;
  epoch: number;
  seq: number;
}

function createSeedPixelBuffer(width: number, height: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * RGBA_STRIDE);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * RGBA_STRIDE;
      buf[idx] = Math.round((x / width) * SEED_RED_SCALE + SEED_RED_BASE);
      buf[idx + 1] = Math.round((y / height) * SEED_GREEN_SCALE + SEED_GREEN_BASE);
      buf[idx + 2] = SEED_BLUE_VALUE;
      buf[idx + ALPHA_CHANNEL_OFFSET] = SEED_ALPHA_VALUE;
    }
  }
  return buf;
}

function getLazyBuffer(ref: React.MutableRefObject<Uint8ClampedArray | null>, dims: CanvasDims): Uint8ClampedArray {
  const expected = dims.width * dims.height * RGBA_STRIDE;
  if (!ref.current || ref.current.length !== expected) {
    ref.current = createSeedPixelBuffer(dims.width, dims.height);
  }
  return ref.current;
}

function captureAllTiles(source: Uint8ClampedArray, dims: CanvasDims): TileSnapshot[] {
  const tilesX = Math.max(1, Math.ceil(dims.width / PREP_LAB_TILE_SIZE_PX));
  const tilesY = Math.max(1, Math.ceil(dims.height / PREP_LAB_TILE_SIZE_PX));
  const list: TileSnapshot[] = [];
  for (let ty = 0; ty < tilesY; ty += 1) {
    for (let tx = 0; tx < tilesX; tx += 1) {
      const snap = extractTileSnapshot({ source, canvasWidth: dims.width, canvasHeight: dims.height, tileX: tx, tileY: ty });
      list.push({ tileX: tx, tileY: ty, width: snap.width, height: snap.height, bytes: snap.bytes });
    }
  }
  return list;
}

function buildMultiTilePatches(beforeTiles: TileSnapshot[], afterPixels: Uint8ClampedArray, dims: CanvasDims): PrepLabTilePatch[] {
  return beforeTiles.map((b) => {
    const after = extractTileSnapshot({ source: afterPixels, canvasWidth: dims.width, canvasHeight: dims.height, tileX: b.tileX, tileY: b.tileY });
    return { tileX: b.tileX, tileY: b.tileY, width: b.width, height: b.height, beforeBytes: b.bytes, afterBytes: after.bytes };
  });
}

function useInitialPrepLabAssets(isOpen: boolean, projectId: string, capsuleId: string | undefined, onLoadError: (msg: string) => void) {
  const { t } = useTranslation();
  const [assets, setAssets] = useState<PrepLabAsset[]>([]);
  useEffect(() => {
    if (!isOpen || !projectId) return;
    let active = true;
    void prepLabClient
      .listAssets(projectId, capsuleId ? { capsuleId } : {})
      .then((res) => { if (active) setAssets(res.data.assets); })
      .catch(() => { if (active) onLoadError(t("prepLab.saveError", "Không thể tải tài nguyên Prep Lab — kiểm tra kết nối daemon")); });
    return () => { active = false; };
  }, [capsuleId, isOpen, onLoadError, projectId, t]);
  return [assets, setAssets] as const;
}

function storeAsciiSnapshot(map: Map<number, string>, ts: number, asciiText: string): void {
  map.set(ts, asciiText);
  if (map.size > MAX_ASCII_SNAPSHOTS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
}

function commitWorkerResult(params: {
  result: PrepWorkerResponse; beforeTiles: TileSnapshot[]; dims: CanvasDims;
  pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
  undoStackRef: React.MutableRefObject<PrepLabTileUndoStack | null>;
  asciiSnapshotsRef: React.MutableRefObject<Map<number, string>>;
  lastSnapTsRef: React.MutableRefObject<number>;
  onApplied: (asciiText?: string) => void;
}) {
  if (!params.undoStackRef.current) params.undoStackRef.current = new PrepLabTileUndoStack();
  params.pixelsRef.current = params.result.pixels;
  const patches = buildMultiTilePatches(params.beforeTiles, params.result.pixels, params.dims);
  const ts = Math.max(Date.now(), params.lastSnapTsRef.current + 1);
  params.lastSnapTsRef.current = ts;
  storeAsciiSnapshot(params.asciiSnapshotsRef.current, ts, params.result.asciiText ?? "");
  params.undoStackRef.current.recordStroke(params.result.mode, patches, ts);
  params.onApplied(params.result.asciiText);
}

function createDedicatedPrepWorker(): Worker {
  const metaEnv = (import.meta as { env?: { DEV?: boolean; BASE_URL?: string } }).env;
  if (metaEnv?.DEV) {
    const base = (metaEnv.BASE_URL || "/").replace(/\/?$/, "/");
    return new Worker(`${base}src/features/prep-lab/workers/prep-lab-worker.ts`, { type: "module" });
  }
  return new Worker(new URL("./workers/prep-lab-worker.ts", import.meta.url), { type: "module" });
}

function handlePrepWorkerMessage(opts: {
  ev: MessageEvent<PrepWorkerResponse & { kind?: string }>;
  workerReadyRef: React.MutableRefObject<boolean>;
  pendingRef: React.MutableRefObject<Map<string, PendingWorkerJob>>;
  epochRef: React.MutableRefObject<number>;
  committedSeqRef: React.MutableRefObject<number>;
  pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
  undoStackRef: React.MutableRefObject<PrepLabTileUndoStack | null>;
  asciiSnapshotsRef: React.MutableRefObject<Map<number, string>>;
  lastSnapTsRef: React.MutableRefObject<number>;
  onApplied: (asciiText?: string) => void;
  onWorkerError: (message: string) => void;
}) {
  if (opts.ev.data?.kind === "prep_lab_worker_ready") { opts.workerReadyRef.current = true; return; }
  const pending = opts.pendingRef.current.get(opts.ev.data.requestId);
  opts.pendingRef.current.delete(opts.ev.data.requestId);
  if (opts.ev.data.error) { opts.onWorkerError(opts.ev.data.error); return; }
  if (!pending || pending.epoch !== opts.epochRef.current || pending.seq < opts.committedSeqRef.current) return;
  opts.committedSeqRef.current = pending.seq;
  commitWorkerResult({
    result: opts.ev.data, beforeTiles: pending.beforeTiles, dims: pending.dims,
    pixelsRef: opts.pixelsRef, undoStackRef: opts.undoStackRef, asciiSnapshotsRef: opts.asciiSnapshotsRef,
    lastSnapTsRef: opts.lastSnapTsRef, onApplied: opts.onApplied,
  });
}

function usePrepLabWorkerBridge(params: {
  isOpen: boolean; canvasDimsRef: React.MutableRefObject<CanvasDims>;
  pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>; undoStackRef: React.MutableRefObject<PrepLabTileUndoStack | null>;
  asciiSnapshotsRef: React.MutableRefObject<Map<number, string>>; lastSnapTsRef: React.MutableRefObject<number>;
  epochRef: React.MutableRefObject<number>; pendingRef: React.MutableRefObject<Map<string, PendingWorkerJob>>;
  committedSeqRef: React.MutableRefObject<number>; onApplied: (asciiText?: string) => void; onWorkerError: (msg: string) => void;
}) {
  const { isOpen, canvasDimsRef, pixelsRef, undoStackRef, asciiSnapshotsRef, lastSnapTsRef, epochRef, pendingRef, committedSeqRef, onApplied, onWorkerError } = params;
  const workerRef = useRef<Worker | null>(null);
  const workerReadyRef = useRef(false);
  const seqCounterRef = useRef(0);

  useEffect(() => {
    if (!isOpen || typeof Worker === "undefined") return;
    workerReadyRef.current = false;
    const worker = createDedicatedPrepWorker();
    worker.addEventListener("message", (ev) => handlePrepWorkerMessage({ ev, workerReadyRef, pendingRef, epochRef, committedSeqRef, pixelsRef, undoStackRef, asciiSnapshotsRef, lastSnapTsRef, onApplied, onWorkerError }));
    const onErr = (ev: Event) => {
      pendingRef.current.clear();
      const msg = (ev as ErrorEvent).message || "Prep Lab worker encountered a runtime error";
      onWorkerError(msg);
    };
    const onMsgErr = () => {
      pendingRef.current.clear();
      onWorkerError("Prep Lab worker failed to deserialize pixel buffer");
    };
    worker.addEventListener("error", onErr);
    worker.addEventListener("messageerror", onMsgErr);
    workerRef.current = worker;
    return () => { worker.terminate(); workerRef.current = null; workerReadyRef.current = false; pendingRef.current.clear(); };
  }, [asciiSnapshotsRef, committedSeqRef, epochRef, isOpen, lastSnapTsRef, onApplied, onWorkerError, pendingRef, pixelsRef, undoStackRef]);

  return useCallback((req: PrepWorkerRequest) => {
    const dims: CanvasDims = { width: req.width, height: req.height };
    canvasDimsRef.current = dims;
    const beforeTiles = captureAllTiles(getLazyBuffer(pixelsRef, dims), dims);
    seqCounterRef.current += 1;
    const seq = seqCounterRef.current;
    if (workerRef.current && workerReadyRef.current) {
      pendingRef.current.set(req.requestId, { beforeTiles, dims, epoch: epochRef.current, seq });
      workerRef.current.postMessage(req);
      return;
    }
    committedSeqRef.current = seq;
    commitWorkerResult({ result: processPrepLabPixels(req), beforeTiles, dims, pixelsRef, undoStackRef, asciiSnapshotsRef, lastSnapTsRef, onApplied });
  }, [asciiSnapshotsRef, canvasDimsRef, committedSeqRef, epochRef, lastSnapTsRef, onApplied, pendingRef, pixelsRef, undoStackRef]);
}

function resolveBoundAssetPath(opts: {
  assets: PrepLabAsset[];
  loadedAssetPath: string | null;
  sourceImageMeta: SourceImageMeta | null;
  activeMode: BuiltinPrepMode;
  outputFormat: PrepOutputFormat;
}): string {
  const raw = opts.loadedAssetPath || opts.assets[0]?.outputRelativePath || "";
  const cleaned = raw.trim().replace(/^\.\//, "");
  if (cleaned) return `./${cleaned}`;
  const baseSlug = (opts.sourceImageMeta?.fileName || opts.activeMode)
    .replace(/\.[a-z0-9]+$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || opts.activeMode;
  return `./assets/${baseSlug}.${opts.outputFormat}`;
}

function usePrepLabModeParams() {
  const [activeMode, setActiveMode] = useState<BuiltinPrepMode>("media_focal_crop");
  const [focalAnchor, setFocalAnchor] = useState<FocalAnchor>({ ...DEFAULT_FOCAL });
  const [aspectPreset, setAspectPreset] = useState<PrepAspectPreset>("auto");
  const [outputFormat, setOutputFormat] = useState<PrepOutputFormat>("png");
  const [scaleFactor, setScaleFactor] = useState<PrepScaleFactor>(1);
  const [refractionPx, setRefractionPx] = useState(DEFAULT_REFRACTION_PX);
  const [glassStyle, setGlassStyle] = useState<GlassStyleKind>("fluted");
  const [glassChromatic, setGlassChromatic] = useState(DEFAULT_GLASS_CHROMA_PX);
  const [asciiCols, setAsciiCols] = useState(DEFAULT_ASCII_COLS);
  const [asciiCharset, setAsciiCharset] = useState<AsciiCharsetKind>("dense");
  const [asciiInvert, setAsciiInvert] = useState(false);
  const [asciiColorized, setAsciiColorized] = useState(false);
  const [lightAzimuthDeg, setLightAzimuthDeg] = useState(DEFAULT_AZIMUTH_DEG);
  const [lightElevationDeg, setLightElevationDeg] = useState(DEFAULT_ELEVATION_DEG);
  const [relightOutput, setRelightOutput] = useState<RelightOutputKind>("lit");
  const [featherPx, setFeatherPx] = useState(DEFAULT_FEATHER_PX);
  const [cutoutMethod, setCutoutMethod] = useState<CutoutMethodKind>("chroma_luma_key");
  const [chromaThreshold, setChromaThreshold] = useState(DEFAULT_CHROMA_THRESHOLD);
  const [invertCutout, setInvertCutout] = useState(false);
  const [variantTone, setVariantTone] = useState<CutoutVariantTone>("original");
  const [silhouetteTone, setSilhouetteTone] = useState<"light" | "dark">("dark");
  const [ditherAlgorithm, setDitherAlgorithm] = useState<DitherAlgorithmKind>("bayer8");
  const [ditherCellPx, setDitherCellPx] = useState(DEFAULT_DITHER_CELL_PX);
  const [duotonePreset, setDuotonePreset] = useState<DuotonePresetKind>("brand_electric");
  const [grainIntensity, setGrainIntensity] = useState(DEFAULT_GRAIN_INTENSITY);
  const [chromaticShiftPx, setChromaticShiftPx] = useState(DEFAULT_CHROMATIC_SHIFT_PX);
  const [crtScanlines, setCrtScanlines] = useState(false);
  const [loupeZoom, setLoupeZoom] = useState<LoupeZoomFactor>(1);
  const [exportTarget, setExportTarget] = useState<FxExportTarget>("html");
  return {
    activeMode, setActiveMode, focalAnchor, setFocalAnchor, aspectPreset, setAspectPreset,
    outputFormat, setOutputFormat, scaleFactor, setScaleFactor, refractionPx, setRefractionPx,
    glassStyle, setGlassStyle, glassChromatic, setGlassChromatic, asciiCols, setAsciiCols,
    asciiCharset, setAsciiCharset, asciiInvert, setAsciiInvert, asciiColorized, setAsciiColorized,
    lightAzimuthDeg, setLightAzimuthDeg, lightElevationDeg, setLightElevationDeg, relightOutput, setRelightOutput,
    featherPx, setFeatherPx, cutoutMethod, setCutoutMethod, chromaThreshold, setChromaThreshold,
    invertCutout, setInvertCutout, variantTone, setVariantTone, silhouetteTone, setSilhouetteTone,
    ditherAlgorithm, setDitherAlgorithm, ditherCellPx, setDitherCellPx, duotonePreset, setDuotonePreset,
    grainIntensity, setGrainIntensity, chromaticShiftPx, setChromaticShiftPx, crtScanlines, setCrtScanlines,
    loupeZoom, setLoupeZoom, exportTarget, setExportTarget,
  };
}

type ModeParamsState = ReturnType<typeof usePrepLabModeParams>;

function toWorkerParams(mp: ModeParamsState): PrepWorkerRequest["params"] {
  return {
    focalX: mp.focalAnchor.x, focalY: mp.focalAnchor.y, focalRadius: mp.focalAnchor.radius,
    aspectPreset: mp.aspectPreset, refractionPx: mp.refractionPx, glassStyle: mp.glassStyle,
    glassChromatic: mp.glassChromatic, asciiCols: mp.asciiCols, asciiCharset: mp.asciiCharset,
    asciiInvert: mp.asciiInvert, asciiColorized: mp.asciiColorized, lightAzimuthDeg: mp.lightAzimuthDeg,
    lightElevationDeg: mp.lightElevationDeg, relightOutput: mp.relightOutput, featherPx: mp.featherPx,
    cutoutMethod: mp.cutoutMethod, chromaThreshold: mp.chromaThreshold, invertCutout: mp.invertCutout,
    variantTone: mp.variantTone, silhouetteTone: mp.silhouetteTone, ditherAlgorithm: mp.ditherAlgorithm,
    ditherCellPx: mp.ditherCellPx, duotonePreset: mp.duotonePreset, grainIntensity: mp.grainIntensity,
    chromaticShiftPx: mp.chromaticShiftPx, crtScanlines: mp.crtScanlines,
  };
}

async function persistPreparedAssetToDaemon(params: {
  projectId: string; capsuleId?: string; modeParams: ModeParamsState; canvasSize: CanvasDims;
  undoVersion: number; sourceImageMeta: SourceImageMeta | null; pixels: Uint8ClampedArray;
}) {
  const mp = params.modeParams;
  const encoded = await encodePreparedAssetBase64({
    pixels: params.pixels, baseW: params.canvasSize.width, baseH: params.canvasSize.height,
    format: mp.outputFormat, scaleFactor: mp.scaleFactor,
  });
  return prepLabClient.upsertAsset(params.projectId, {
    capsuleId: params.capsuleId, slotId: mp.activeMode, prepMode: mp.activeMode,
    producerKind: params.sourceImageMeta?.isUploaded ? "user_upload" : "builtin_prep_lab",
    contentBase64: encoded.contentBase64, widthPx: encoded.widthPx, heightPx: encoded.heightPx,
    focalAnchor: mp.focalAnchor,
    paramsJson: { ...toWorkerParams(mp), outputFormat: encoded.actualFormat, scaleFactor: mp.scaleFactor, loupeZoom: mp.loupeZoom, undoVersion: params.undoVersion },
  });
}

function usePrepLabRemoteActions(params: {
  projectId: string; capsuleId?: string; modeParams: ModeParamsState; canvasSize: CanvasDims;
  undoVersion: number; activeSkinId: string; loadedAssetPath: string | null; sourceImageMeta: SourceImageMeta | null;
  pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
  assets: PrepLabAsset[]; setAssets: React.Dispatch<React.SetStateAction<PrepLabAsset[]>>;
  statusMessage: string | null; setStatusMessage: React.Dispatch<React.SetStateAction<string | null>>;
  onLoadedAssetPath: (path: string) => void;
  onExportedSnippet?: (snippet: string) => void;
}) {
  const { t } = useTranslation();
  const [isSaving, setIsSaving] = useState(false);
  const [exportPreview, setExportPreview] = useState<FxExportPackageResponse["data"] | null>(null);

  const saveToProject = async () => {
    if (!params.projectId || isSaving) return;
    setIsSaving(true);
    params.setStatusMessage(null);
    try {
      const saved = await persistPreparedAssetToDaemon({ ...params, pixels: getLazyBuffer(params.pixelsRef, params.canvasSize) });
      params.onLoadedAssetPath(saved.data.asset.outputRelativePath);
      params.setAssets((prev) => [saved.data.asset, ...prev.filter((a) => a.id !== saved.data.asset.id)]);
      params.setStatusMessage(t("prepLab.savedManifestSync", "Đã lưu vào Dự án & đồng bộ media-manifest.json"));
    } catch { params.setStatusMessage(t("prepLab.saveError", "Không thể lưu tài nguyên Prep Lab — kiểm tra kết nối daemon")); }
    finally { setIsSaving(false); }
  };

  const exportSnippet = async () => {
    const mp = params.modeParams;
    if (!params.projectId) return;
    params.setStatusMessage(null);
    const modeMeta = PREP_LAB_MODES.find((m) => m.id === mp.activeMode) ?? PREP_LAB_MODES[0];
    try {
      const exported = await prepLabClient.exportFxPackage(params.projectId, {
        elementTag: modeMeta.elementTag, ffId: `prep-${mp.activeMode}`, target: mp.exportTarget,
        fallbackImgSrc: resolveBoundAssetPath({
          assets: params.assets, loadedAssetPath: params.loadedAssetPath, sourceImageMeta: params.sourceImageMeta,
          activeMode: mp.activeMode, outputFormat: mp.outputFormat,
        }),
        fallbackAlt: modeMeta.defaultLabel, durationMs: EXPORT_DURATION_MS, intensityPct: EXPORT_INTENSITY_PCT, skinId: params.activeSkinId,
      });
      setExportPreview(exported.data);
      params.onExportedSnippet?.(exported.data.snippet);
    } catch { params.setStatusMessage(t("prepLab.exportError", "Không thể tạo gói mã <cowok-*>")); }
  };

  return { isSaving, statusMessage: params.statusMessage, exportPreview, saveToProject: () => void saveToProject(), exportSnippet: () => void exportSnippet() };
}

function resetCanvasBuffers(opts: {
  pixels: Uint8ClampedArray; dims: CanvasDims;
  epochRef: React.MutableRefObject<number>; pendingRef: React.MutableRefObject<Map<string, PendingWorkerJob>>;
  asciiSnapshotsRef: React.MutableRefObject<Map<number, string>>;
  canvasDimsRef: React.MutableRefObject<CanvasDims>; setCanvasSize: React.Dispatch<React.SetStateAction<CanvasDims>>;
  undoStackRef: React.MutableRefObject<PrepLabTileUndoStack | null>;
  sourcePixelsRef: React.MutableRefObject<Uint8ClampedArray | null>; pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
}) {
  opts.epochRef.current += 1;
  opts.pendingRef.current.clear();
  opts.asciiSnapshotsRef.current.clear();
  opts.canvasDimsRef.current = opts.dims;
  opts.setCanvasSize(opts.dims);
  opts.undoStackRef.current = new PrepLabTileUndoStack();
  opts.sourcePixelsRef.current = new Uint8ClampedArray(opts.pixels);
  opts.pixelsRef.current = new Uint8ClampedArray(opts.pixels);
}

function usePrepLabSourceActions(params: {
  projectId: string; modeParams: ModeParamsState; sourceBlobRef: React.MutableRefObject<Blob | null>;
  epochRef: React.MutableRefObject<number>; pendingRef: React.MutableRefObject<Map<string, PendingWorkerJob>>;
  asciiSnapshotsRef: React.MutableRefObject<Map<number, string>>;
  sourcePixelsRef: React.MutableRefObject<Uint8ClampedArray | null>; pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
  undoStackRef: React.MutableRefObject<PrepLabTileUndoStack | null>; canvasDimsRef: React.MutableRefObject<CanvasDims>;
  setCanvasSize: React.Dispatch<React.SetStateAction<CanvasDims>>;
  applyTransform: (nextMode: BuiltinPrepMode, overrides?: Partial<PrepWorkerRequest["params"]>, nextDims?: CanvasDims) => void;
  setSourceImageMeta: React.Dispatch<React.SetStateAction<SourceImageMeta | null>>;
  setLoadedAssetPath: React.Dispatch<React.SetStateAction<string | null>>;
  setStatusMessage: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const { t } = useTranslation();
  const applyDecoded = (decoded: { pixels: Uint8ClampedArray; width: number; height: number; naturalWidth: number; naturalHeight: number }, meta: SourceImageMeta, assetPath: string | null) => {
    const dims = { width: decoded.width, height: decoded.height };
    resetCanvasBuffers({ ...params, pixels: decoded.pixels, dims });
    params.setSourceImageMeta(meta);
    params.setLoadedAssetPath(assetPath);
    params.applyTransform(params.modeParams.activeMode, {}, dims);
  };
  const loadImageFile = async (file: File) => {
    params.setStatusMessage(null);
    try {
      const decoded = await decodeImageBlobToRgba(file, MAX_PREVIEW_EDGE_PX, undefined, params.modeParams.aspectPreset);
      params.sourceBlobRef.current = file;
      applyDecoded(decoded, { fileName: file.name, naturalWidth: decoded.naturalWidth, naturalHeight: decoded.naturalHeight, isUploaded: true }, null);
      params.setStatusMessage(t("prepLab.loadedFile", "Đã nạp ảnh thực vào Prep Lab"));
    } catch { params.setStatusMessage(t("prepLab.loadFileError", "Không thể đọc tệp ảnh — kiểm tra định dạng PNG/JPEG/WebP/AVIF <= 10MB")); }
  };
  const loadSavedAsset = async (asset: PrepLabAsset) => {
    params.setStatusMessage(null);
    try {
      const blob = await prepLabClient.fetchAssetBlob(params.projectId, asset.id);
      const decoded = await decodeImageBlobToRgba(blob, MAX_PREVIEW_EDGE_PX, undefined, params.modeParams.aspectPreset);
      params.sourceBlobRef.current = blob;
      applyDecoded(decoded, { fileName: asset.prepMode, naturalWidth: asset.widthPx, naturalHeight: asset.heightPx, isUploaded: asset.producerKind === "user_upload" }, asset.outputRelativePath);
      params.setStatusMessage(t("prepLab.loadedSavedAsset", "Đã nạp lại tài nguyên từ dự án vào Canvas"));
    } catch { params.setStatusMessage(t("prepLab.saveError", "Không thể tải tài nguyên Prep Lab — kiểm tra kết nối daemon")); }
  };
  const changeAspectPreset = async (preset: PrepAspectPreset) => {
    params.modeParams.setAspectPreset(preset);
    try {
      const decoded = params.sourceBlobRef.current ? await decodeImageBlobToRgba(params.sourceBlobRef.current, MAX_PREVIEW_EDGE_PX, undefined, preset) : null;
      const dims = decoded ? { width: decoded.width, height: decoded.height } : computeAspectCanvasSize({ naturalWidth: SAMPLE_WIDTH, naturalHeight: SAMPLE_HEIGHT, aspectPreset: preset, maxEdgePx: SAMPLE_WIDTH });
      resetCanvasBuffers({ ...params, pixels: decoded?.pixels ?? createSeedPixelBuffer(dims.width, dims.height), dims });
      params.applyTransform(params.modeParams.activeMode, { aspectPreset: preset }, dims);
    } catch { params.setStatusMessage(t("prepLab.loadFileError", "Không thể đọc tệp ảnh — kiểm tra định dạng PNG/JPEG/WebP/AVIF <= 10MB")); }
  };
  return { loadImageFile: (f: File) => void loadImageFile(f), loadSavedAsset: (a: PrepLabAsset) => void loadSavedAsset(a), changeAspectPreset: (p: PrepAspectPreset) => void changeAspectPreset(p) };
}

function buildTransformCallbacks(
  mp: ModeParamsState,
  applyTransform: (nextMode: BuiltinPrepMode, overrides?: Partial<PrepWorkerRequest["params"]>) => void
) {
  return {
    selectMode: (mode: BuiltinPrepMode) => { mp.setActiveMode(mode); applyTransform(mode); },
    changeFocalAnchor: (next: FocalAnchor) => { mp.setFocalAnchor(next); applyTransform(mp.activeMode, { focalX: next.x, focalY: next.y, focalRadius: next.radius }); },
    changeFeatherPx: (px: number) => { mp.setFeatherPx(px); applyTransform(mp.activeMode, { featherPx: px }); },
    changeCutoutMethod: (cutoutMethod: CutoutMethodKind) => { mp.setCutoutMethod(cutoutMethod); applyTransform(mp.activeMode, { cutoutMethod }); },
    changeChromaThreshold: (chromaThreshold: number) => { mp.setChromaThreshold(chromaThreshold); applyTransform(mp.activeMode, { chromaThreshold }); },
    changeInvertCutout: (invertCutout: boolean) => { mp.setInvertCutout(invertCutout); applyTransform(mp.activeMode, { invertCutout }); },
    changeVariantTone: (variantTone: CutoutVariantTone) => { mp.setVariantTone(variantTone); applyTransform(mp.activeMode, { variantTone }); },
    changeRefractionPx: (refractionPx: number) => { mp.setRefractionPx(refractionPx); applyTransform(mp.activeMode, { refractionPx }); },
    changeGlassStyle: (glassStyle: GlassStyleKind) => { mp.setGlassStyle(glassStyle); applyTransform(mp.activeMode, { glassStyle }); },
    changeGlassChromatic: (glassChromatic: number) => { mp.setGlassChromatic(glassChromatic); applyTransform(mp.activeMode, { glassChromatic }); },
    changeAsciiCols: (asciiCols: number) => { mp.setAsciiCols(asciiCols); applyTransform(mp.activeMode, { asciiCols }); },
    changeAsciiCharset: (asciiCharset: AsciiCharsetKind) => { mp.setAsciiCharset(asciiCharset); applyTransform(mp.activeMode, { asciiCharset }); },
    changeAsciiInvert: (asciiInvert: boolean) => { mp.setAsciiInvert(asciiInvert); applyTransform(mp.activeMode, { asciiInvert }); },
    changeAsciiColorized: (asciiColorized: boolean) => { mp.setAsciiColorized(asciiColorized); applyTransform(mp.activeMode, { asciiColorized }); },
    changeLightAzimuthDeg: (lightAzimuthDeg: number) => { mp.setLightAzimuthDeg(lightAzimuthDeg); applyTransform(mp.activeMode, { lightAzimuthDeg }); },
    changeLightElevationDeg: (lightElevationDeg: number) => { mp.setLightElevationDeg(lightElevationDeg); applyTransform(mp.activeMode, { lightElevationDeg }); },
    changeRelightOutput: (relightOutput: RelightOutputKind) => { mp.setRelightOutput(relightOutput); applyTransform(mp.activeMode, { relightOutput }); },
    changeDitherAlgorithm: (ditherAlgorithm: DitherAlgorithmKind) => { mp.setDitherAlgorithm(ditherAlgorithm); applyTransform(mp.activeMode, { ditherAlgorithm }); },
    changeDitherCellPx: (ditherCellPx: number) => { mp.setDitherCellPx(ditherCellPx); applyTransform(mp.activeMode, { ditherCellPx }); },
    changeDuotonePreset: (duotonePreset: DuotonePresetKind) => { mp.setDuotonePreset(duotonePreset); applyTransform(mp.activeMode, { duotonePreset }); },
    changeGrainIntensity: (grainIntensity: number) => { mp.setGrainIntensity(grainIntensity); applyTransform(mp.activeMode, { grainIntensity }); },
    changeChromaticShiftPx: (chromaticShiftPx: number) => { mp.setChromaticShiftPx(chromaticShiftPx); applyTransform(mp.activeMode, { chromaticShiftPx }); },
    changeCrtScanlines: (crtScanlines: boolean) => { mp.setCrtScanlines(crtScanlines); applyTransform(mp.activeMode, { crtScanlines }); },
  };
}

function useResetPrepLabOnProjectChange(opts: {
  projectId: string;
  sourceBlobRef: React.MutableRefObject<Blob | null>;
  epochRef: React.MutableRefObject<number>;
  pendingRef: React.MutableRefObject<Map<string, PendingWorkerJob>>;
  asciiSnapshotsRef: React.MutableRefObject<Map<number, string>>;
  canvasDimsRef: React.MutableRefObject<CanvasDims>;
  undoStackRef: React.MutableRefObject<PrepLabTileUndoStack | null>;
  sourcePixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
  pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
  setCanvasSize: React.Dispatch<React.SetStateAction<CanvasDims>>;
  setSourceImageMeta: React.Dispatch<React.SetStateAction<SourceImageMeta | null>>;
  setLoadedAssetPath: React.Dispatch<React.SetStateAction<string | null>>;
  setAsciiPreview: React.Dispatch<React.SetStateAction<string>>;
}) {
  const { projectId, sourceBlobRef, setSourceImageMeta, setLoadedAssetPath, setAsciiPreview, ...bufRefs } = opts;
  const prevProjectIdRef = useRef<string>(projectId);
  useEffect(() => {
    const prev = prevProjectIdRef.current;
    prevProjectIdRef.current = projectId;
    if (!prev || prev === projectId) return;
    sourceBlobRef.current = null;
    setSourceImageMeta(null);
    setLoadedAssetPath(null);
    setAsciiPreview("");
    const dims = { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT };
    resetCanvasBuffers({ ...bufRefs, pixels: createSeedPixelBuffer(dims.width, dims.height), dims });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
}

function interpretPrepSubChatCommand(
  rawText: string,
  mp: ModeParamsState,
  applyTransform: (nextMode: BuiltinPrepMode, overrides?: Partial<PrepWorkerRequest["params"]>) => void
): string {
  const low = rawText.toLowerCase();
  const modeAlias = PREP_LAB_MODES.find((m) => low.includes(m.id) || low.includes(m.defaultLabel.toLowerCase()));
  if (modeAlias) {
    mp.setActiveMode(modeAlias.id);
    applyTransform(modeAlias.id);
    return `Switched Prep Lab mode to ${modeAlias.defaultLabel}.`;
  }
  const fmtMatch = (["webp", "avif", "png"] as const).find((fmt) => low.includes(fmt));
  if (fmtMatch) {
    mp.setOutputFormat(fmtMatch);
    return `Updated Prep Lab export format to ${fmtMatch.toUpperCase()}.`;
  }
  return `Prep Lab instruction recorded for ${mp.activeMode}.`;
}

function usePrepLabBufferRefs() {
  return {
    undoStackRef: useRef<PrepLabTileUndoStack | null>(null),
    sourceBlobRef: useRef<Blob | null>(null),
    sourcePixelsRef: useRef<Uint8ClampedArray | null>(null),
    pixelsRef: useRef<Uint8ClampedArray | null>(null),
    canvasDimsRef: useRef<CanvasDims>({ width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT }),
    pendingRef: useRef<Map<string, PendingWorkerJob>>(new Map()),
    asciiSnapshotsRef: useRef<Map<number, string>>(new Map()),
    reqSeqRef: useRef(0),
    committedSeqRef: useRef(0),
    epochRef: useRef(0),
    lastSnapTsRef: useRef(0),
  };
}

function buildPrepLabUndoRedo(opts: {
  undoStackRef: React.RefObject<PrepLabTileUndoStack | null>;
  pixelsRef: React.MutableRefObject<Uint8ClampedArray | null>;
  asciiSnapshotsRef: React.RefObject<Map<number, string>>;
  canvasSize: CanvasDims;
  setUndoVersion: React.Dispatch<React.SetStateAction<number>>;
  setAsciiPreview: React.Dispatch<React.SetStateAction<string>>;
}) {
  const { undoStackRef, pixelsRef, asciiSnapshotsRef, canvasSize, setUndoVersion, setAsciiPreview } = opts;
  return {
    undo: () => {
      const entry = undoStackRef.current?.undo(getLazyBuffer(pixelsRef, canvasSize), canvasSize.width, canvasSize.height);
      if (!entry) return;
      const topTs = undoStackRef.current?.peekTimestamp();
      setUndoVersion((v) => v + 1);
      setAsciiPreview(topTs ? (asciiSnapshotsRef.current.get(topTs) ?? "") : "");
    },
    redo: () => {
      const entry = undoStackRef.current?.redo(getLazyBuffer(pixelsRef, canvasSize), canvasSize.width, canvasSize.height);
      if (!entry) return;
      setUndoVersion((v) => v + 1);
      setAsciiPreview(asciiSnapshotsRef.current.get(entry.timestampMs) ?? "");
    },
  };
}

/** Coordinates local Prep Lab v2 worker passes, dynamic-aspect intake/reload, 7-mode params, and multi-tile undo. */
export function usePrepLabController(opts: {
  isOpen: boolean; projectId: string; capsuleId?: string; activeSkinId: string;
  onExportedSnippet?: (snippet: string) => void; onSyncSubChatToMain?: (summaryText: string) => void;
}) {
  const refs = usePrepLabBufferRefs();
  const modeParams = usePrepLabModeParams();
  const [canvasSize, setCanvasSize] = useState<CanvasDims>({ width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT });
  const [asciiPreview, setAsciiPreview] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sourceImageMeta, setSourceImageMeta] = useState<SourceImageMeta | null>(null);
  const [loadedAssetPath, setLoadedAssetPath] = useState<string | null>(null);
  const [assets, setAssets] = useInitialPrepLabAssets(opts.isOpen, opts.projectId, opts.capsuleId, setStatusMessage);
  const [undoVersion, setUndoVersion] = useState(0);
  const [subChatInput, setSubChatInput] = useState("");
  const [subChatMessages, setSubChatMessages] = useState<Array<{ id: string; role: "user" | "assistant"; text: string }>>([]);

  useResetPrepLabOnProjectChange({ projectId: opts.projectId, ...refs, setCanvasSize, setSourceImageMeta, setLoadedAssetPath, setAsciiPreview });

  const onApplied = useCallback((asciiText?: string) => { setUndoVersion((v) => v + 1); if (asciiText !== undefined) setAsciiPreview(asciiText); }, []);
  const onWorkerError = useCallback((msg: string) => { setStatusMessage(msg); }, []);
  const dispatchWorker = usePrepLabWorkerBridge({ isOpen: opts.isOpen, ...refs, onApplied, onWorkerError });
  const remote = usePrepLabRemoteActions({ ...opts, modeParams, canvasSize, undoVersion, loadedAssetPath, sourceImageMeta, pixelsRef: refs.pixelsRef, assets, setAssets, statusMessage, setStatusMessage, onLoadedAssetPath: setLoadedAssetPath });
  const applyTransform = (nextMode: BuiltinPrepMode, overrides: Partial<PrepWorkerRequest["params"]> = {}, nextDims?: CanvasDims) => {
    const dims = nextDims ?? refs.canvasDimsRef.current;
    refs.reqSeqRef.current += 1;
    dispatchWorker({ requestId: `${nextMode}-${Date.now()}-${refs.reqSeqRef.current}`, mode: nextMode, width: dims.width, height: dims.height, pixels: getLazyBuffer(refs.sourcePixelsRef, dims), params: { ...toWorkerParams(modeParams), ...overrides } });
  };
  const src = usePrepLabSourceActions({ projectId: opts.projectId, modeParams, ...refs, setCanvasSize, applyTransform, setSourceImageMeta, setLoadedAssetPath, setStatusMessage });
  const sendSubChat = () => {
    const text = subChatInput.trim();
    if (!text) return;
    const reply = interpretPrepSubChatCommand(text, modeParams, applyTransform);
    const stamp = Date.now();
    setSubChatMessages((p) => [...p, { id: `m-${stamp}`, role: "user", text }, { id: `a-${stamp}`, role: "assistant", text: reply }]);
    opts.onSyncSubChatToMain?.(`[Prep Lab · ${modeParams.activeMode}] ${text}`);
    setSubChatInput("");
  };
  const history = buildPrepLabUndoRedo({ ...refs, canvasSize, setUndoVersion, setAsciiPreview });

  return {
    ...modeParams, canvasSize, asciiPreview, assets, sourceImageMeta, loadedAssetPath, subChatInput, setSubChatInput, subChatMessages, ...remote, ...src,
    ...buildTransformCallbacks(modeParams, applyTransform),
    pixels: getLazyBuffer(refs.pixelsRef, canvasSize), renderVersion: undoVersion,
    canUndo: Boolean(refs.undoStackRef.current?.canUndo()), canRedo: Boolean(refs.undoStackRef.current?.canRedo()), undoDepth: refs.undoStackRef.current?.depth() ?? 0,
    sendSubChat, ...history,
  };
}
