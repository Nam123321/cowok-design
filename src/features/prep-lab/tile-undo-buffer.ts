// @story 17.5
// @implements AC-01 (256px Tiled Dirty-Rect Undo/Redo Buffer — pure Uint8ClampedArray, zero Node Buffer)

export const PREP_LAB_TILE_SIZE_PX = 256;
export const PREP_LAB_MAX_UNDO_STEPS = 20;
const RGBA_CHANNELS = 4;
const MAX_UNDO_CAP = 64;

export interface PrepLabTilePatch {
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  beforeBytes: Uint8ClampedArray;
  afterBytes: Uint8ClampedArray;
}

export interface PrepLabUndoEntry {
  label: string;
  patches: PrepLabTilePatch[];
  timestampMs: number;
}

export interface ExtractTileSnapshotParams {
  source: Uint8ClampedArray;
  canvasWidth: number;
  canvasHeight: number;
  tileX: number;
  tileY: number;
}

interface BlitTileBytesParams {
  target: Uint8ClampedArray;
  canvasWidth: number;
  canvasHeight: number;
  patch: PrepLabTilePatch;
  direction: "before" | "after";
}

/** Maintains bounded 256px tiled undo/redo history without Node Buffer APIs. */
export class PrepLabTileUndoStack {
  private undoStack: PrepLabUndoEntry[] = [];
  private redoStack: PrepLabUndoEntry[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = PREP_LAB_MAX_UNDO_STEPS) {
    this.maxEntries = Math.max(1, Math.min(MAX_UNDO_CAP, Math.trunc(maxEntries)));
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  depth(): number {
    return this.undoStack.length;
  }

  peekTimestamp(): number | null {
    const top = this.undoStack[this.undoStack.length - 1];
    return top ? top.timestampMs : null;
  }

  recordStroke(
    label: string,
    patches: PrepLabTilePatch[],
    timestampMs = Date.now()
  ): void {
    if (patches.length === 0) return;
    this.undoStack.push({ label, patches, timestampMs });
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  undo(canvasBytes: Uint8ClampedArray, canvasWidth: number, canvasHeight: number): PrepLabUndoEntry | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    for (let i = entry.patches.length - 1; i >= 0; i -= 1) {
      blitTileBytes({ target: canvasBytes, canvasWidth, canvasHeight, patch: entry.patches[i], direction: "before" });
    }
    this.redoStack.push(entry);
    return entry;
  }

  redo(canvasBytes: Uint8ClampedArray, canvasWidth: number, canvasHeight: number): PrepLabUndoEntry | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    for (const patch of entry.patches) {
      blitTileBytes({ target: canvasBytes, canvasWidth, canvasHeight, patch, direction: "after" });
    }
    this.undoStack.push(entry);
    return entry;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}

/** Captures a clamped RGBA tile snapshot at `(tileX, tileY)` for dirty-rect undo. */
export function extractTileSnapshot(
  params: ExtractTileSnapshotParams
): { width: number; height: number; bytes: Uint8ClampedArray } {
  const { source, canvasWidth, canvasHeight, tileX, tileY } = params;
  const startX = tileX * PREP_LAB_TILE_SIZE_PX;
  const startY = tileY * PREP_LAB_TILE_SIZE_PX;
  const width = Math.max(0, Math.min(PREP_LAB_TILE_SIZE_PX, canvasWidth - startX));
  const height = Math.max(0, Math.min(PREP_LAB_TILE_SIZE_PX, canvasHeight - startY));
  const bytes = new Uint8ClampedArray(width * height * RGBA_CHANNELS);
  for (let row = 0; row < height; row += 1) {
    const srcOffset = ((startY + row) * canvasWidth + startX) * RGBA_CHANNELS;
    const dstOffset = row * width * RGBA_CHANNELS;
    bytes.set(source.subarray(srcOffset, srcOffset + width * RGBA_CHANNELS), dstOffset);
  }
  return { width, height, bytes };
}

function blitTileBytes(params: BlitTileBytesParams): void {
  const { target, canvasWidth, canvasHeight, patch, direction } = params;
  const startX = patch.tileX * PREP_LAB_TILE_SIZE_PX;
  const startY = patch.tileY * PREP_LAB_TILE_SIZE_PX;
  const src = direction === "before" ? patch.beforeBytes : patch.afterBytes;
  const copyWidth = Math.max(0, Math.min(patch.width, canvasWidth - startX));
  const copyHeight = Math.max(0, Math.min(patch.height, canvasHeight - startY));
  for (let row = 0; row < copyHeight; row += 1) {
    const srcOffset = row * patch.width * RGBA_CHANNELS;
    const dstOffset = ((startY + row) * canvasWidth + startX) * RGBA_CHANNELS;
    target.set(src.subarray(srcOffset, srcOffset + copyWidth * RGBA_CHANNELS), dstOffset);
  }
}
