// @story 04.6
// @implements Bounded In-Memory & Vault-Backed Image Preview Cache for Chat Composer & Stream
import { useEffect, useState } from "react";
import { apiChatVault } from "@/api/chat-vault";
import { apiHarnessDaemon } from "@/api/harness-daemon";
import {
  awaitPendingChatAttachmentIds,
  buildChatAttachmentScopeKey,
  clearPendingChatUpload,
  getChatAttachmentIdsForChips,
  hasPendingChatAttachments,
  normalizeChatAttachmentName,
  registerChatAttachmentId,
  trackPendingChatUpload,
} from "./chat-attachment-registry";
import { CAS_SUPPORTED_EXT_RE, IMAGE_DATA_URL_SNIPPET_PREFIX } from "./read-selected-chat-files";
import { extractSafeImageDataUrl, RASTER_IMAGE_EXT_RE } from "./safe-image-data-url";

export {
  awaitPendingChatAttachmentIds,
  extractSafeImageDataUrl,
  getChatAttachmentIdsForChips,
  hasPendingChatAttachments,
  registerChatAttachmentId,
};

const MAX_PREVIEW_ENTRIES = 64;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const previewCache = new Map<string, string>();
const listeners = new Set<() => void>();
const inflightReads = new Set<string>();

export function isRasterImageAttachment(fileNameOrChip: string): boolean {
  return RASTER_IMAGE_EXT_RE.test(normalizeChatAttachmentName(fileNameOrChip));
}

function setBoundedEntry(key: string, dataUrl: string): void {
  if (previewCache.has(key)) {
    previewCache.delete(key);
  }
  previewCache.set(key, dataUrl);
  while (previewCache.size > MAX_PREVIEW_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (!oldestKey) break;
    previewCache.delete(oldestKey);
  }
}

export function registerChatImagePreview(
  fileNameOrChip: string,
  rawDataUrl: string,
  projectId?: string
): void {
  const cleanName = normalizeChatAttachmentName(fileNameOrChip);
  const safeUrl = extractSafeImageDataUrl(rawDataUrl);
  if (!cleanName || !safeUrl) return;
  const scope = projectId?.trim() || undefined;
  setBoundedEntry(buildChatAttachmentScopeKey(cleanName, scope), safeUrl);
  listeners.forEach((fn) => fn());
}

export function registerChatImageSnippets(
  snippets?: Record<string, string>,
  projectId?: string
): void {
  if (!snippets) return;
  for (const [key, val] of Object.entries(snippets)) {
    if (val && val.startsWith(IMAGE_DATA_URL_SNIPPET_PREFIX)) {
      registerChatImagePreview(key, val, projectId);
    }
  }
}

export function getChatImagePreview(fileNameOrChip: string, projectId?: string): string | null {
  const cleanName = normalizeChatAttachmentName(fileNameOrChip);
  if (!cleanName) return null;
  const scope = projectId?.trim() || undefined;
  return previewCache.get(buildChatAttachmentScopeKey(cleanName, scope)) ?? null;
}

export function useChatImagePreviewUrl(
  fileNameOrChip: string,
  snippet?: string,
  projectId?: string
): string | null {
  const cleanName = normalizeChatAttachmentName(fileNameOrChip);
  const fromSnippet = extractSafeImageDataUrl(snippet);
  const [cachedUrl, setCachedUrl] = useState<string | null>(
    () => fromSnippet ?? getChatImagePreview(cleanName, projectId)
  );

  useEffect(() => {
    const direct = fromSnippet ?? getChatImagePreview(cleanName, projectId);
    setCachedUrl(direct);

    const onUpdate = () => {
      const next = fromSnippet ?? getChatImagePreview(cleanName, projectId);
      setCachedUrl((prev) => (prev === next ? prev : next));
    };
    listeners.add(onUpdate);

    if (!direct && isRasterImageAttachment(cleanName) && projectId && UUID_RE.test(projectId)) {
      const fetchKey = buildChatAttachmentScopeKey(cleanName, projectId);
      if (!inflightReads.has(fetchKey)) {
        inflightReads.add(fetchKey);
        void apiHarnessDaemon
          .readProjectInputFile(projectId, cleanName)
          .then((res) => {
            if (res.contentBase64 && res.mimeType.startsWith("image/")) {
              registerChatImagePreview(cleanName, `data:${res.mimeType};base64,${res.contentBase64}`, projectId);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            inflightReads.delete(fetchKey);
          });
      }
    }

    return () => {
      listeners.delete(onUpdate);
    };
  }, [cleanName, fromSnippet, projectId]);

  return fromSnippet ?? cachedUrl;
}

function readFileBase64Payload(file: File): Promise<string | null> {
  if (typeof FileReader === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = raw.indexOf(",");
      resolve(commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw || null);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export function persistPastedChatFiles(opts: {
  files: File[];
  sessionId: string;
  projectId?: string;
  onError?: (msg: string) => void;
  fallbackError?: string;
}): void {
  const canPersistInput = Boolean(opts.projectId && UUID_RE.test(opts.projectId));
  for (const f of opts.files) {
    if (CAS_SUPPORTED_EXT_RE.test(f.name)) {
      const uploadKey = buildChatAttachmentScopeKey(normalizeChatAttachmentName(f.name), opts.projectId, opts.sessionId);
      const uploadPromise = apiChatVault
        .uploadAttachment({ sessionId: opts.sessionId, projectId: opts.projectId ?? null, file: f, filename: f.name })
        .then((dto) => {
          if (dto?.id) {
            registerChatAttachmentId(f.name, dto.id, opts.projectId, opts.sessionId);
            return dto.id;
          }
          return null;
        })
        .catch((err) => {
          opts.onError?.(err instanceof Error ? err.message : (opts.fallbackError || "Upload failed"));
          return null;
        })
        .finally(() => {
          clearPendingChatUpload(uploadKey, uploadPromise);
        });
      trackPendingChatUpload(uploadKey, uploadPromise);
    }
    if (canPersistInput && opts.projectId && isRasterImageAttachment(f.name)) {
      const targetProjectId = opts.projectId;
      void readFileBase64Payload(f).then((contentBase64) => {
        if (!contentBase64) return;
        return apiHarnessDaemon
          .uploadProjectInputFile(targetProjectId, { fileName: f.name, contentBase64 })
          .catch(() => undefined);
      });
    }
  }
}
