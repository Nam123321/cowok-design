// @story 04.4, 18.1
// @implements Active turn cancellation, causal session rewind/recall & Vault receipt lifecycle helpers
import type React from "react";
import { apiBotFleet } from "@/api/bot-fleet";
import { apiChatVault } from "@/api/chat-vault";
import { inspectChatSecretCandidate } from "@/features/chat-vault/secret-interceptor";
import { sharedChatStore } from "@/features/flow/store/shared-chat-sync";
import { sanitizeBotFleetSessionId } from "@/features/flow/utils/agent-chat-actions";
import type { NodeSubSessionItem } from "../types";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CHAT_SEND_DEDUP_MS = 350;
export const SCROLL_BOTTOM_THRESHOLD_PX = 60;
export const RANDOM_ID_RADIX = 36;
export const RANDOM_ID_SLICE_START = 2;
export const RANDOM_ID_SLICE_END = 6;
export const GREETING_HOUR = 10;

const DAEMON_STATUS_MAP: Record<string, NodeSubSessionItem["status"]> = {
  RUNNING: "running",
  PAUSED: "paused",
  INTERRUPTED: "interrupted",
  QUEUED: "queued",
  COMPLETED: "completed",
};

export function mapDaemonStatus(status?: string): NodeSubSessionItem["status"] {
  if (!status) return "idle";
  return DAEMON_STATUS_MAP[status] ?? "idle";
}

export function stopActiveConversationTurn(params: {
  abortBySessionRef: React.MutableRefObject<Map<string, AbortController>>;
  setSessionProcessing: (targetKey: string, processing: boolean) => void;
  sessionKey: string;
  activeSid?: string;
  projectId?: string;
  suppressStoppedNotice?: boolean;
  t: (k: string, f: string) => string;
  formatTime: (v: number) => string;
}): void {
  const controller = params.abortBySessionRef.current.get(params.sessionKey);
  const wasRunning = Boolean(controller && !controller.signal.aborted);
  params.abortBySessionRef.current.delete(params.sessionKey);
  controller?.abort();
  params.setSessionProcessing(params.sessionKey, false);
  const safeSid = sanitizeBotFleetSessionId(params.activeSid || "session-1");
  void apiBotFleet?.cancelExecution?.({ sessionId: safeSid, projectId: params.projectId ?? null })?.catch?.(() => undefined);
  if (!wasRunning || params.suppressStoppedNotice) return;
  const ts = Date.now();
  sharedChatStore.appendMessage(params.sessionKey, {
    id: `msg-stopped-${ts}`,
    sender: "agent",
    text: params.t("chat.stoppedNotice", "Đã dừng phản hồi theo yêu cầu của bạn."),
    timestamp: params.formatTime(ts),
    createdAtMs: ts,
  });
}

function applyRewoundConversationUi(
  sessionKey: string,
  targetMessageId: string,
  resolvedTargetId: string,
  promptText: string,
  setInputValue: (val: string) => void
): void {
  sharedChatStore.rewindToBeforeMessage(sessionKey, targetMessageId);
  if (resolvedTargetId !== targetMessageId) {
    sharedChatStore.rewindToBeforeMessage(sessionKey, resolvedTargetId);
  }
  setInputValue(promptText);
}

export async function recallConversationMessage(params: {
  message: { id: string; text: string };
  sessionKey: string;
  activeSid?: string;
  projectId?: string;
  abortBySessionRef: React.MutableRefObject<Map<string, AbortController>>;
  stoppedManuallyBySessionRef: React.MutableRefObject<Map<string, boolean>>;
  setSessionProcessing: (targetKey: string, processing: boolean) => void;
  setInputValue: (val: string) => void;
  setChatVaultError: (msg: string | null) => void;
  t: (k: string, f: string) => string;
  formatTime: (v: number) => string;
}): Promise<void> {
  const rawSid = params.activeSid?.trim() || "session-1";
  params.stoppedManuallyBySessionRef.current.set(params.sessionKey, true);
  stopActiveConversationTurn({
    abortBySessionRef: params.abortBySessionRef,
    setSessionProcessing: params.setSessionProcessing,
    sessionKey: params.sessionKey,
    activeSid: sanitizeBotFleetSessionId(rawSid),
    projectId: params.projectId,
    suppressStoppedNotice: true,
    t: params.t,
    formatTime: params.formatTime,
  });
  const resolvedTargetId = await sharedChatStore.waitForPersistedMessageId(params.message.id);
  try {
    const res = await apiChatVault.rewindSession(rawSid, { targetMessageId: resolvedTargetId });
    params.setChatVaultError(null);
    applyRewoundConversationUi(params.sessionKey, params.message.id, resolvedTargetId, res.recalledPrompt || params.message.text, params.setInputValue);
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === undefined && params.message.id.startsWith("msg-")) {
      applyRewoundConversationUi(params.sessionKey, params.message.id, resolvedTargetId, params.message.text, params.setInputValue);
      return;
    }
    params.setChatVaultError(err instanceof Error ? err.message : params.t("chat.recallFailed", "Failed to recall turn in session ledger"));
  }
}

export async function replaceChatVaultReceipt(params: {
  sessionKey: string;
  receiptId: string;
  nextSecret: string;
  enterpriseLocalOnlyLock: boolean;
}): Promise<void> {
  const existing = sharedChatStore.getMessages(params.sessionKey).find((m) => m.vaultReceipt?.receiptId === params.receiptId)?.vaultReceipt;
  const inferred = inspectChatSecretCandidate(params.nextSecret).provider;
  const provider = (inferred || existing?.provider || "custom") as "google_ai_studio" | "typesafe_jev" | "anthropic" | "openai" | "custom";
  const updated = await apiChatVault.replaceVaultReceipt(params.receiptId, {
    provider,
    rawSecretEnvelope: params.nextSecret,
    enterpriseLocalOnlyLock: params.enterpriseLocalOnlyLock,
  });
  sharedChatStore.updateVaultReceipt(params.sessionKey, params.receiptId, updated);
}

export async function revokeChatVaultReceipt(sessionKey: string, receiptId: string): Promise<void> {
  await apiChatVault.revokeVaultReceipt(receiptId);
  sharedChatStore.updateVaultReceipt(sessionKey, receiptId, null);
}
