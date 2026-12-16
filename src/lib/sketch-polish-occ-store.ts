// @story 05.4
// @implements Shared per-(projectId, screenId) OCC Store & Serialized Patch Queue
import {
  applySurgicalPatch,
  getScreenPatchHistory,
  SketchPolishApiError,
} from "../api/sketch-polish";
import type {
  LockedRuleChangeReceipt,
  PatchOpKind,
  ScreenPatchHistoryResponse,
  SurgicalPatchResponse,
} from "./validations/sketch-polish";

export const EMPTY_CONTENT_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const HTTP_CONFLICT = 409;

export interface ScreenOccState {
  rev: number;
  sha: string;
}

export interface PendingLockedPatchDescriptor {
  projectId: string;
  screenId: string;
  portalKey?: string;
  ffId: string;
  opKind: PatchOpKind;
  payloadJson: Record<string, unknown>;
  onApplied?: () => void;
}

export interface LockedRuleReceiptNotice {
  receipt: LockedRuleChangeReceipt;
  pendingPatch: PendingLockedPatchDescriptor;
}

export interface PatchHistoryEntryLike {
  astRevision: number;
  ffId: string;
  opKind: string;
  applyTier?: string;
  payloadJson: Record<string, unknown>;
  lockedRuleReceipt?: { applied: boolean } | null;
}

// @transient-algorithm client-side OCC coordinator & serial patch queue (authoritative state in daemon SQLite)
const occMap = new Map<string, ScreenOccState>();
const queueMap = new Map<string, Promise<unknown>>();
const baseHtmlProviderMap = new Map<string, () => string | undefined>();

function normalizePortalScope(portalKey?: string): string {
  const clean = portalKey?.trim().toLowerCase();
  return clean && clean !== "all" ? clean : "default";
}

function makeScreenKey(projectId: string, screenId: string, portalKey?: string): string {
  return `${projectId}::${normalizePortalScope(portalKey)}::${screenId}`;
}

function cleanWritePortalKey(portalKey?: string): string | undefined {
  const clean = portalKey?.trim().toLowerCase();
  return clean && clean !== "all" ? clean : undefined;
}

export function registerScreenBaseHtmlProvider(
  projectId: string | undefined,
  screenId: string,
  provider: (() => string | undefined) | null
): void {
  if (!projectId || !screenId) return;
  const key = makeScreenKey(projectId, screenId);
  const fallbackKey = makeScreenKey(projectId, "*");
  if (provider) {
    baseHtmlProviderMap.set(key, provider);
    baseHtmlProviderMap.set(fallbackKey, provider);
  } else {
    baseHtmlProviderMap.delete(key);
    baseHtmlProviderMap.delete(fallbackKey);
  }
}

export function computeEffectivePatchStack<T extends PatchHistoryEntryLike>(
  patchesDesc: ReadonlyArray<T>
): T[] {
  const orderedAsc = [...patchesDesc].reverse();
  const stack: T[] = [];
  for (const patch of orderedAsc) {
    if (patch.lockedRuleReceipt && patch.lockedRuleReceipt.applied === false) {
      continue;
    }
    if (patch.opKind === "UNDO") {
      stack.pop();
    } else {
      stack.push(patch);
    }
  }
  return stack;
}

export function getScreenOccState(projectId: string, screenId: string, portalKey?: string): ScreenOccState {
  const key = makeScreenKey(projectId, screenId, portalKey);
  return occMap.get(key) ?? { rev: 0, sha: EMPTY_CONTENT_SHA256 };
}

export function setScreenOccState(projectId: string, screenId: string, state: ScreenOccState, portalKey?: string): void {
  occMap.set(makeScreenKey(projectId, screenId, portalKey), state);
}

async function fetchAndStoreScreenOccHistory(
  projectId: string,
  screenId: string,
  portalKey?: string
): Promise<ScreenPatchHistoryResponse> {
  const res = await getScreenPatchHistory(projectId, screenId, cleanWritePortalKey(portalKey));
  setScreenOccState(projectId, screenId, {
    rev: res.data.astRevision,
    sha: res.data.currentArtifactSha256 || EMPTY_CONTENT_SHA256,
  }, portalKey);
  return res;
}

export function hydrateScreenOccHistory(
  projectId: string,
  screenId: string,
  portalKey?: string
): Promise<ScreenPatchHistoryResponse> {
  const key = makeScreenKey(projectId, screenId, portalKey);
  const prev = queueMap.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => fetchAndStoreScreenOccHistory(projectId, screenId, portalKey));
  queueMap.set(key, next);
  return next;
}

function normalizeBenignHeadForPatcher(
  rawHtml: string | undefined,
  opKind: PatchOpKind,
  ffId: string
): string | undefined {
  if (!rawHtml || rawHtml.trim().length === 0) return undefined;
  // Strip ONLY strictly-benign HTML5 charset/viewport <meta> tags so html-forge's fail-closed
  // <meta> mXSS guard never blocks normal AI-generated HTML5 documents, while keeping
  // dangerous <meta http-equiv="refresh">, <script>, and inline event handlers blocked.
  let cleaned = rawHtml
    .replace(/<meta\s+charset=["']?[^"'>\s]+["']?\s*\/?>\s*/gi, "")
    .replace(/<meta\s+name=["']viewport["']\s+content=["'][^"']*["']\s*\/?>\s*/gi, "")
    .replace(/<meta\s+content=["'][^"']*["']\s+name=["']viewport["']\s*\/?>\s*/gi, "")
    // Strip !important ONLY on benign motion/scroll accessibility resets so html-forge's
    // strict protected-selector-important security gate stays fail-closed for layout/root overrides.
    .replace(
      /((?:transition|animation(?:-duration)?|scroll-behavior)\s*:[^;{}]+?)\s*!\s*important/gi,
      "$1"
    );
  // Ensure steering-chip target anchor exists on AI-generated screens without explicit data-ff-id.
  if (opKind === "STEERING_CHIP" && ffId && !cleaned.includes(`data-ff-id="${ffId}"`)) {
    const safeId = ffId.replace(/[^a-zA-Z0-9_-]/g, "");
    if (safeId) {
      if (/<main(\s|>)/i.test(cleaned)) {
        cleaned = cleaned.replace(/<main(\s|>)/i, `<main data-ff-id="${safeId}"$1`);
      } else if (/<header(\s|>)/i.test(cleaned)) {
        cleaned = cleaned.replace(/<header(\s|>)/i, `<header data-ff-id="${safeId}"$1`);
      } else if (/<body(\s|>)/i.test(cleaned)) {
        cleaned = cleaned.replace(/<body(\s|>)/i, `<body data-ff-id="${safeId}"$1`);
      }
    }
  }
  return cleaned;
}

async function runSinglePatchWithRetry(opts: {
  projectId: string;
  screenId: string;
  portalKey?: string;
  ffId: string;
  opKind: PatchOpKind;
  payloadJson: Record<string, unknown>;
  baseHtml?: string;
  confirmLockedRuleOverride?: boolean;
}): Promise<SurgicalPatchResponse> {
  const key = makeScreenKey(opts.projectId, opts.screenId, opts.portalKey);
  const writePortal = cleanWritePortalKey(opts.portalKey);
  const submit = async () => {
    const occ = getScreenOccState(opts.projectId, opts.screenId, opts.portalKey);
    const provider =
      baseHtmlProviderMap.get(key) ??
      baseHtmlProviderMap.get(makeScreenKey(opts.projectId, opts.screenId)) ??
      baseHtmlProviderMap.get(makeScreenKey(opts.projectId, "*"));
    const rawSeedHtml = occ.rev === 0 ? (opts.baseHtml ?? provider?.()) : opts.baseHtml;
    const seedHtml = normalizeBenignHeadForPatcher(rawSeedHtml, opts.opKind, opts.ffId);
    const res = await applySurgicalPatch({
      projectId: opts.projectId,
      screenId: opts.screenId,
      baseArtifactSha256: occ.sha || EMPTY_CONTENT_SHA256,
      ffId: opts.ffId,
      opKind: opts.opKind,
      payloadJson: opts.payloadJson,
      baseHtml: seedHtml && seedHtml.trim().length > 0 ? seedHtml : undefined,
      expectedAstRevision: occ.rev,
      portalKey: writePortal,
      confirmLockedRuleOverride: opts.confirmLockedRuleOverride,
    });
    setScreenOccState(opts.projectId, opts.screenId, {
      rev: res.data.astRevision,
      sha: res.data.resultArtifactSha256,
    }, opts.portalKey);
    return res;
  };

  try {
    return await submit();
  } catch (err) {
    if (err instanceof SketchPolishApiError && err.status === HTTP_CONFLICT && err.code === "STALE_MAPPING") {
      await fetchAndStoreScreenOccHistory(opts.projectId, opts.screenId, opts.portalKey);
      return submit();
    }
    throw err;
  }
}

export function enqueueSerializedScreenPatch(opts: {
  projectId: string;
  screenId: string;
  portalKey?: string;
  ffId: string;
  opKind: PatchOpKind;
  payloadJson: Record<string, unknown>;
  baseHtml?: string;
  confirmLockedRuleOverride?: boolean;
}): Promise<SurgicalPatchResponse> {
  if (opts.portalKey?.trim().toLowerCase() === "all") {
    return Promise.reject(new Error("READ_ONLY_OVERVIEW: cannot apply patches while viewing all portals"));
  }
  const key = makeScreenKey(opts.projectId, opts.screenId, opts.portalKey);
  const prev = queueMap.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => runSinglePatchWithRetry(opts));
  queueMap.set(key, next);
  return next;
}
