// @story 18.1
// @implements Scoped Chat Attachment ID & Pending Upload Registry
import { extractAttachmentFilename } from "@/features/flow/utils/open-canvas-file";

const PENDING_UPLOAD_WAIT_TIMEOUT_MS = 2_000;

const attachmentIdCache = new Map<string, string>();
const pendingUploadPromises = new Map<string, Promise<string | null>>();

export function normalizeChatAttachmentName(fileNameOrChip: string): string {
  return extractAttachmentFilename(fileNameOrChip).trim();
}

export function buildChatAttachmentScopeKey(
  fileName: string,
  projectId?: string,
  sessionId?: string
): string {
  const proj = (projectId || "").trim();
  const sess = (sessionId || "").trim();
  return sess ? `${proj}::${sess}::${fileName}` : `${proj}::${fileName}`;
}

export function trackPendingChatUpload(
  uploadKey: string,
  uploadPromise: Promise<string | null>
): void {
  pendingUploadPromises.set(uploadKey, uploadPromise);
}

export function clearPendingChatUpload(
  uploadKey: string,
  uploadPromise: Promise<string | null>
): void {
  if (pendingUploadPromises.get(uploadKey) === uploadPromise) {
    pendingUploadPromises.delete(uploadKey);
  }
}

export function registerChatAttachmentId(
  fileNameOrChip: string,
  attachmentId: string,
  projectId?: string,
  sessionId?: string
): void {
  const cleanName = normalizeChatAttachmentName(fileNameOrChip);
  const cleanId = attachmentId.trim();
  if (!cleanName || !cleanId) return;
  const scope = projectId?.trim() || undefined;
  const sess = sessionId?.trim() || undefined;
  if (sess) {
    attachmentIdCache.set(buildChatAttachmentScopeKey(cleanName, scope, sess), cleanId);
  }
  attachmentIdCache.set(buildChatAttachmentScopeKey(cleanName, scope), cleanId);
}

function resolveScopedAttachmentId(
  cleanName: string,
  scope?: string,
  sess?: string
): string | undefined {
  if (sess) {
    return (
      attachmentIdCache.get(buildChatAttachmentScopeKey(cleanName, scope, sess)) ??
      attachmentIdCache.get(buildChatAttachmentScopeKey(cleanName, undefined, sess))
    );
  }
  return (
    attachmentIdCache.get(buildChatAttachmentScopeKey(cleanName, scope)) ??
    attachmentIdCache.get(buildChatAttachmentScopeKey(cleanName, undefined))
  );
}

function collectPendingKeys(cleanName: string, scope?: string, sess?: string): string[] {
  const keys = [
    buildChatAttachmentScopeKey(cleanName, scope, sess),
    buildChatAttachmentScopeKey(cleanName, scope),
  ];
  if (sess) {
    keys.push(buildChatAttachmentScopeKey(cleanName, undefined, sess));
  }
  return keys;
}

export function getChatAttachmentIdsForChips(
  chips: readonly string[],
  projectId?: string,
  sessionId?: string
): string[] {
  const scope = projectId?.trim() || undefined;
  const sess = sessionId?.trim() || undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const chip of chips) {
    const cleanName = normalizeChatAttachmentName(chip);
    if (!cleanName) continue;
    const aid = resolveScopedAttachmentId(cleanName, scope, sess);
    if (aid && !seen.has(aid)) {
      seen.add(aid);
      out.push(aid);
    }
  }
  return out;
}

export function hasPendingChatAttachments(
  chips: readonly string[],
  projectId?: string,
  sessionId?: string
): boolean {
  const scope = projectId?.trim() || undefined;
  const sess = sessionId?.trim() || undefined;
  for (const chip of chips) {
    const cleanName = normalizeChatAttachmentName(chip);
    if (!cleanName) continue;
    if (collectPendingKeys(cleanName, scope, sess).some((k) => pendingUploadPromises.has(k))) {
      return true;
    }
  }
  return false;
}

export async function awaitPendingChatAttachmentIds(
  chips: readonly string[],
  projectId?: string,
  sessionId?: string
): Promise<string[]> {
  const scope = projectId?.trim() || undefined;
  const sess = sessionId?.trim() || undefined;
  const waits: Array<Promise<string | null>> = [];
  for (const chip of chips) {
    const cleanName = normalizeChatAttachmentName(chip);
    if (!cleanName) continue;
    for (const key of collectPendingKeys(cleanName, scope, sess)) {
      const pending = pendingUploadPromises.get(key);
      if (pending) waits.push(pending);
    }
  }
  if (waits.length > 0) {
    await Promise.race([
      Promise.allSettled(waits),
      new Promise<void>((resolve) => {
        setTimeout(resolve, PENDING_UPLOAD_WAIT_TIMEOUT_MS);
      }),
    ]);
  }
  return getChatAttachmentIdsForChips(chips, projectId, sessionId);
}
