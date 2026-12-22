// @story 04.3, 04.5
// @implements Comment chip navigation registry & DAG/preview routing dispatcher
import type { CommentRegionRect } from "../../../lib/validations/element-comment";

export interface CommentNavTarget {
  commentId: string;
  shortId: string;
  projectId?: string;
  nodeId: string;
  elementFfId?: string;
  regionRect?: CommentRegionRect;
  slideUid?: string;
  commentBody?: string;
  updatedAt: number;
}

const STORAGE_KEY = "cowok_comment_nav_registry";
const MAX_REGISTRY_ENTRIES = 160;

const memoryById = new Map<string, CommentNavTarget>();
const memoryByShortId = new Map<string, CommentNavTarget>();
let loadedFromStorage = false;

function ensureLoaded(): void {
  if (loadedFromStorage || typeof window === "undefined") return;
  loadedFromStorage = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (item && typeof item === "object" && typeof (item as CommentNavTarget).nodeId === "string") {
        const entry = item as CommentNavTarget;
        if (entry.commentId) memoryById.set(entry.commentId, entry);
        if (entry.shortId) memoryByShortId.set(entry.shortId, entry);
      }
    }
  } catch {
    // Ignore malformed localStorage cache
  }
}

function persistRegistry(): void {
  if (typeof window === "undefined") return;
  try {
    const sorted = Array.from(memoryById.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_REGISTRY_ENTRIES);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // Ignore storage quota errors
  }
}

export function registerCommentTarget(input: {
  commentId: string;
  nodeId?: string | null;
  projectId?: string;
  elementFfId?: string;
  regionRect?: CommentRegionRect;
  slideUid?: string;
  commentBody?: string;
}): void {
  const commentId = input.commentId.trim();
  const nodeId = (input.nodeId ?? "").trim();
  if (!commentId || !nodeId) return;
  ensureLoaded();
  const shortId = commentId.slice(-4);
  const entry: CommentNavTarget = {
    commentId,
    shortId,
    projectId: input.projectId,
    nodeId,
    elementFfId: input.elementFfId,
    regionRect: input.regionRect,
    slideUid: input.slideUid,
    commentBody: input.commentBody,
    updatedAt: Date.now(),
  };
  memoryById.set(commentId, entry);
  memoryByShortId.set(shortId, entry);
  persistRegistry();
}

export function resolveCommentTarget(opts: {
  commentId?: string;
  shortId?: string;
  projectId?: string;
}): CommentNavTarget | null {
  ensureLoaded();
  if (opts.commentId) {
    const direct = memoryById.get(opts.commentId);
    if (direct) return direct;
  }
  if (opts.shortId) {
    if (opts.projectId) {
      for (const entry of memoryById.values()) {
        if (entry.shortId === opts.shortId && entry.projectId === opts.projectId) {
          return entry;
        }
      }
    }
    const byShort = memoryByShortId.get(opts.shortId);
    if (byShort) return byShort;
  }
  return null;
}

export function parseCommentChipMeta(chip: string): { scope: string; shortId: string; excerpt: string } | null {
  const m = /^@\[Comment\s+([^\s(]+)\s+\(([^)]+)\):\s*"([^"\]]*)"\]$/.exec(chip.trim());
  if (!m) return null;
  return { scope: m[1] || "", shortId: (m[2] || "").trim(), excerpt: m[3] || "" };
}

export function dispatchNavigateToComment(target: {
  nodeId: string;
  commentId?: string;
  shortId?: string;
  elementFfId?: string;
  regionRect?: CommentRegionRect;
}): void {
  if (typeof window === "undefined" || !target.nodeId) return;
  window.dispatchEvent(new CustomEvent("cowok:navigate-to-comment", { detail: target }));
  window.dispatchEvent(
    new CustomEvent("cowok:focus-dag-node", { detail: { nodeId: target.nodeId, targetZoom: 1 } })
  );
}

export function requestCommentRouteByShortId(opts: {
  shortId: string;
  projectId?: string;
  excerpt?: string;
}): void {
  if (typeof window === "undefined" || !opts.shortId) return;
  const cached = resolveCommentTarget({ shortId: opts.shortId, projectId: opts.projectId });
  if (cached) {
    dispatchNavigateToComment(cached);
    return;
  }
  window.dispatchEvent(new CustomEvent("cowok:navigate-to-comment-lookup", { detail: opts }));
}
