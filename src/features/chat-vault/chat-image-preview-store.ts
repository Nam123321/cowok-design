// @story 04.6
// @implements Bounded In-Memory & Vault-Backed Image Preview Cache for Chat Composer & Stream
import { useEffect, useState } from "react";
import { apiChatVault } from "@/api/chat-vault";
import { apiHarnessDaemon } from "@/api/harness-daemon";
import { extractAttachmentFilename } from "@/features/flow/utils/open-canvas-file";
import { IMAGE_DATA_URL_SNIPPET_PREFIX } from "./read-selected-chat-files";
import { extractSafeImageDataUrl, RASTER_IMAGE_EXT_RE } from "./safe-image-data-url";

export { extractSafeImageDataUrl };

const MAX_PREVIEW_ENTRIES = 64;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const previewCache = new Map<string, string>();
const listeners = new Set<() => void>();
const inflightReads = new Set<string>();

function normalizeFileName(fileNameOrChip: string): string {
  return extractAttachmentFilename(fileNameOrChip).trim();
}

function buildScopedKey(fileName: string, projectId?: string): string {
  return `${(projectId || "").trim()}::${fileName}`;
}

export function isRasterImageAttachment(fileNameOrChip: string): boolean {
  return RASTER_IMAGE_EXT_RE.test(normalizeFileName(fileNameOrChip));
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
  const cleanName = normalizeFileName(fileNameOrChip);
  const safeUrl = extractSafeImageDataUrl(rawDataUrl);
  if (!cleanName || !safeUrl) return;
  const scope = projectId?.trim() || undefined;
  setBoundedEntry(buildScopedKey(cleanName, scope), safeUrl);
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
  const cleanName = normalizeFileName(fileNameOrChip);
  if (!cleanName) return null;
  const scope = projectId?.trim() || undefined;
  return previewCache.get(buildScopedKey(cleanName, scope)) ?? null;
}

export function useChatImagePreviewUrl(
  fileNameOrChip: string,
  snippet?: string,
  projectId?: string
): string | null {
  const cleanName = normalizeFileName(fileNameOrChip);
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
      const fetchKey = buildScopedKey(cleanName, projectId);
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
    apiChatVault
      .uploadAttachment({ sessionId: opts.sessionId, projectId: opts.projectId ?? null, file: f, filename: f.name })
      .catch((err) => {
        opts.onError?.(err instanceof Error ? err.message : (opts.fallbackError || "Upload failed"));
      });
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
