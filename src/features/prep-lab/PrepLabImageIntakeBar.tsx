// @story 17.5
// @implements AC-01, AC-04, AC-05 (Real-Image File Upload/Dropzone Intake, Aspect-Preserving Browser Decode & WebP/AVIF/PNG Encoding)
import React, { useRef, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import { encodeRgbaPixelsToPngBase64 } from "./rgba-png-encoder";
import type { PrepAspectPreset } from "./workers/prep-lab-types";

const BYTES_PER_KIB = 1024;
const MAX_UPLOAD_MIB = 10;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MIB * BYTES_PER_KIB * BYTES_PER_KIB;
const RGBA_STRIDE = 4;
const ALPHA_OFFSET = 3;
const FONT_SEMIBOLD = 600;
const ICON_SM = 12;
const STROKE_MONO = 1.85;
const FALLBACK_DRAW_ALPHA = 255;
const ENCODE_QUALITY = 0.9;
const MIN_CANVAS_EDGE_PX = 64;
const ASPECT_TOLERANCE_EVEN = 2;
const ACCEPT_IMAGE_TYPES = "image/png,image/jpeg,image/webp,image/avif";
export const MAX_PREVIEW_EDGE_PX = 512;

const ASPECT_RATIOS: Record<Exclude<PrepAspectPreset, "auto">, number> = {
  "1:1": 1,
  "16:9": 16 / 9,
  "2:1": 2,
  "4:3": 4 / 3,
};

export type PrepOutputFormat = "png" | "webp" | "avif";
export type PrepScaleFactor = 1 | 2;

export interface SourceImageMeta {
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
  isUploaded: boolean;
}

export interface DecodedImageResult {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
}

function alignEvenEdge(px: number): number {
  const clamped = Math.max(MIN_CANVAS_EDGE_PX, Math.min(MAX_PREVIEW_EDGE_PX, Math.round(px)));
  return Math.max(MIN_CANVAS_EDGE_PX, clamped - (clamped % ASPECT_TOLERANCE_EVEN));
}

export function computeAspectCanvasSize(opts: {
  naturalWidth: number;
  naturalHeight: number;
  aspectPreset: PrepAspectPreset;
  maxEdgePx?: number;
}): { width: number; height: number } {
  const maxEdge = opts.maxEdgePx ?? MAX_PREVIEW_EDGE_PX;
  const srcRatio = Math.max(1, opts.naturalWidth) / Math.max(1, opts.naturalHeight);
  const ratio = opts.aspectPreset === "auto" ? srcRatio : ASPECT_RATIOS[opts.aspectPreset];
  if (ratio >= 1) {
    return { width: alignEvenEdge(maxEdge), height: alignEvenEdge(maxEdge / ratio) };
  }
  return { width: alignEvenEdge(maxEdge * ratio), height: alignEvenEdge(maxEdge) };
}

function drawContainedSourceToCanvas(opts: {
  source: CanvasImageSource;
  srcW: number;
  srcH: number;
  targetW: number;
  targetH: number;
}): Uint8ClampedArray {
  const { source, srcW, srcH, targetW, targetH } = opts;
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable for image decode");
  const scale = Math.min(targetW / Math.max(1, srcW), targetH / Math.max(1, srcH));
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const dx = Math.floor((targetW - drawW) / 2);
  const dy = Math.floor((targetH - drawH) / 2);
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(source, dx, dy, drawW, drawH);
  return new Uint8ClampedArray(ctx.getImageData(0, 0, targetW, targetH).data);
}

function loadHtmlImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Unsupported or corrupt image blob")); };
    img.src = url;
  });
}

function resolveTargetDims(opts: {
  naturalWidth: number;
  naturalHeight: number;
  targetWidth?: number;
  targetHeight?: number;
  aspectPreset: PrepAspectPreset;
}): { width: number; height: number } {
  if (opts.targetWidth && opts.targetHeight) {
    return { width: opts.targetWidth, height: opts.targetHeight };
  }
  return computeAspectCanvasSize({
    naturalWidth: opts.naturalWidth,
    naturalHeight: opts.naturalHeight,
    aspectPreset: opts.aspectPreset,
    maxEdgePx: opts.targetWidth ?? MAX_PREVIEW_EDGE_PX,
  });
}

/** Validates image size and decodes a user/agent image Blob into aspect-preserving RGBA pixels. */
export async function decodeImageBlobToRgba(
  blob: Blob,
  targetWidthOrMaxEdge?: number,
  fixedTargetHeight?: number,
  aspectPreset: PrepAspectPreset = "auto"
): Promise<DecodedImageResult> {
  if (blob.size <= 0) throw new Error("Empty image file");
  if (blob.size > MAX_UPLOAD_BYTES) throw new Error(`Image exceeds ${MAX_UPLOAD_MIB}MB limit`);
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      try {
        const dims = resolveTargetDims({
          naturalWidth: bitmap.width,
          naturalHeight: bitmap.height,
          targetWidth: targetWidthOrMaxEdge,
          targetHeight: fixedTargetHeight,
          aspectPreset,
        });
        const pixels = drawContainedSourceToCanvas({
          source: bitmap, srcW: bitmap.width, srcH: bitmap.height, targetW: dims.width, targetH: dims.height,
        });
        return { pixels, width: dims.width, height: dims.height, naturalWidth: bitmap.width, naturalHeight: bitmap.height };
      } finally {
        bitmap.close?.();
      }
    } catch { /* fall through to HTMLImageElement */ }
  }
  const img = await loadHtmlImageElement(blob);
  const natW = img.naturalWidth || MAX_PREVIEW_EDGE_PX;
  const natH = img.naturalHeight || MAX_PREVIEW_EDGE_PX;
  const dims = resolveTargetDims({ naturalWidth: natW, naturalHeight: natH, targetWidth: targetWidthOrMaxEdge, targetHeight: fixedTargetHeight, aspectPreset });
  const pixels = drawContainedSourceToCanvas({ source: img, srcW: natW, srcH: natH, targetW: dims.width, targetH: dims.height });
  return { pixels, width: dims.width, height: dims.height, naturalWidth: natW, naturalHeight: natH };
}

const B64_SLICE_SIZE = 0x8000;

function uint8ToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += B64_SLICE_SIZE) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + B64_SLICE_SIZE)));
  }
  return btoa(parts.join(""));
}

async function encodeScaledCanvasBlob(opts: {
  pixels: Uint8ClampedArray; baseW: number; baseH: number; outW: number; outH: number; mimeType: string;
}): Promise<string | null> {
  const { pixels, baseW, baseH, outW, outH, mimeType } = opts;
  if (typeof document === "undefined" || typeof ImageData === "undefined") return null;
  try {
    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = baseW;
    srcCanvas.height = baseH;
    const sCtx = srcCanvas.getContext("2d");
    if (!sCtx) return null;
    sCtx.putImageData(new ImageData(new Uint8ClampedArray(pixels), baseW, baseH), 0, 0);
    const dstCanvas = document.createElement("canvas");
    dstCanvas.width = outW;
    dstCanvas.height = outH;
    const dCtx = dstCanvas.getContext("2d");
    if (!dCtx) return null;
    dCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    const blob = await new Promise<Blob | null>((res) => dstCanvas.toBlob(res, mimeType, ENCODE_QUALITY));
    if (!blob || blob.type !== mimeType) return null;
    return uint8ToBase64(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    return null;
  }
}

/** Encodes prepared RGBA pixels to requested WebP/AVIF/PNG @1x/@2x with deterministic PNG fallback. */
export async function encodePreparedAssetBase64(opts: {
  pixels: Uint8ClampedArray; baseW: number; baseH: number; format: PrepOutputFormat; scaleFactor: PrepScaleFactor;
}): Promise<{ contentBase64: string; widthPx: number; heightPx: number; actualFormat: PrepOutputFormat }> {
  const { pixels, baseW, baseH, format, scaleFactor } = opts;
  const outW = baseW * scaleFactor;
  const outH = baseH * scaleFactor;
  if (format === "webp" || format === "avif" || format === "png") {
    const encoded = await encodeScaledCanvasBlob({ pixels, baseW, baseH, outW, outH, mimeType: `image/${format}` });
    if (encoded) return { contentBase64: encoded, widthPx: outW, heightPx: outH, actualFormat: format };
  }
  if (scaleFactor === 1) {
    return { contentBase64: encodeRgbaPixelsToPngBase64(pixels, baseW, baseH), widthPx: baseW, heightPx: baseH, actualFormat: "png" };
  }
  const scaled = new Uint8ClampedArray(outW * outH * RGBA_STRIDE);
  for (let y = 0; y < outH; y += 1) {
    const sy = Math.min(baseH - 1, Math.floor(y / scaleFactor));
    for (let x = 0; x < outW; x += 1) {
      const sx = Math.min(baseW - 1, Math.floor(x / scaleFactor));
      const si = (sy * baseW + sx) * RGBA_STRIDE;
      const di = (y * outW + x) * RGBA_STRIDE;
      scaled[di] = pixels[si];
      scaled[di + 1] = pixels[si + 1];
      scaled[di + 2] = pixels[si + 2];
      scaled[di + ALPHA_OFFSET] = pixels[si + ALPHA_OFFSET] ?? FALLBACK_DRAW_ALPHA;
    }
  }
  return { contentBase64: encodeRgbaPixelsToPngBase64(scaled, outW, outH), widthPx: outW, heightPx: outH, actualFormat: "png" };
}

export interface PrepLabImageIntakeBarProps {
  sourceImageMeta: SourceImageMeta | null;
  onSelectFile: (file: File) => void;
}

/** Local file picker + drag-drop intake zone for loading real images into Prep Lab. */
export const PrepLabImageIntakeBar: React.FC<PrepLabImageIntakeBarProps> = ({ sourceImageMeta, onSelectFile }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFiles = (files: FileList | null) => {
    const picked = files?.[0];
    if (picked) onSelectFile(picked);
  };

  return (
    <div
      data-testid="prep-lab-dropzone"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "7px 8px", borderRadius: "var(--radius-sm)", border: dragOver ? "1px dashed var(--action-primary)" : "1px dashed var(--border-default)", backgroundColor: dragOver ? "var(--bg-selected)" : "var(--bg-subtle)", color: "var(--text-primary)" }}
    >
      <input
        ref={inputRef} type="file" accept={ACCEPT_IMAGE_TYPES} data-testid="prep-lab-upload-input"
        aria-label={t("prepLab.uploadLabel", "Tải ảnh để xử lý")}
        onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
        style={{ position: "absolute", width: "1px", height: "1px", opacity: 0, overflow: "hidden" }}
      />
      <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" }}>
        <span data-testid="prep-lab-source-meta" style={{ fontSize: "11px", fontWeight: FONT_SEMIBOLD, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {sourceImageMeta
            ? `${sourceImageMeta.fileName} · ${formatNumber(sourceImageMeta.naturalWidth)}×${formatNumber(sourceImageMeta.naturalHeight)}`
            : t("prepLab.uploadPlaceholder", "Chưa nạp ảnh — kéo thả hoặc tải PNG/JPG/WebP")}
        </span>
      </div>
      <button
        type="button" data-testid="prep-lab-upload-btn" onClick={() => inputRef.current?.click()}
        style={{ display: "inline-flex", alignItems: "center", gap: "4px", height: "26px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-workspace)", color: "var(--action-primary)", fontSize: "11px", fontWeight: FONT_SEMIBOLD, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}
      >
        <BrandIcon name="upload" size={ICON_SM} strokeWidth={STROKE_MONO} color="currentColor" />
        <span>{t("prepLab.uploadButton", "Tải ảnh lên")}</span>
      </button>
    </div>
  );
};
