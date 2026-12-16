// @story 04.1, 04.4, 16.2
// @implements Pure conversation turn dispatch, vault receipt, and decision update helpers
import type React from "react";
import { apiChatVault } from "@/api/chat-vault";
import { apiDecision } from "@/api/decision";
import type { VaultReceiptDto } from "@/lib/validations/chat-vault";
import type { DecisionConfigDto, DecisionModelId } from "@/lib/validations/decision";
import { inspectChatSecretCandidate } from "@/features/chat-vault/secret-interceptor";
import { dispatchNodeExecutionToDaemon } from "@/features/flow/hooks/dispatchNodeExecution";
import type { useKeyedParallelCoordinator } from "@/features/flow/hooks/useKeyedParallelCoordinator";
import { sharedChatStore } from "@/features/flow/store/shared-chat-sync";
import type { WorkbenchNode } from "@/features/flow/store/flow-workbench-store";
import {
  composePromptWithAttachments,
  extractSourceCommentId,
  sendSdiCompile,
  sendStandaloneBotFleetTurn,
} from "@/features/flow/utils/agent-chat-actions";
import type { NodeSubSessionItem } from "../types";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CHAT_SEND_DEDUP_MS = 350;
export const SCROLL_BOTTOM_THRESHOLD_PX = 60;
export const RANDOM_ID_RADIX = 36;
export const RANDOM_ID_SLICE_START = 2;
export const RANDOM_ID_SLICE_END = 6;
export const GREETING_HOUR = 10;

export interface UseAgentChatConversationOpts {
  attachmentChips: string[];
  onSendMessage?: (text: string) => void;
  projectId?: string;
  activeSessionId?: string;
  selectedNodes?: Array<{ id: string; screenKey: string; title: string }>;
  attachmentSnippets?: Record<string, string>;
  onClearAttachments?: () => void;
}

export interface DispatchTurnOverride {
  text: string;
  attachmentChips?: string[];
  attachmentSnippets?: Record<string, string>;
}

export interface DispatchConversationTurnOpts {
  sessionKey: string;
  inputValue: string;
  conv: UseAgentChatConversationOpts;
  lastSendRef: React.MutableRefObject<{ at: number; displayMessage: string } | null>;
  clearInput: () => void;
  enterpriseLocalOnlyLock: boolean;
  setChatVaultError: (msg: string | null) => void;
  activeAbortRef: React.MutableRefObject<AbortController | null>;
  setIsProcessing: (processing: boolean) => void;
  coordinator: ReturnType<typeof useKeyedParallelCoordinator>;
  t: (k: string, f: string) => string;
  formatTime: (v: number) => string;
  formatNumber: (n: number) => string;
  overrideTurn?: DispatchTurnOverride;
}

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

export function createRandomMsgSuffix(): string {
  return Math.random().toString(RANDOM_ID_RADIX).slice(RANDOM_ID_SLICE_START, RANDOM_ID_SLICE_END);
}

export function formatDecisionUpdateError(err: unknown, t: (k: string, f: string) => string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  return t(
    "settings.decisionUpdateFailed",
    "Không thể cập nhật cấu hình Decision Engine — đã hoàn tác về trạng thái trước."
  );
}

function commitDecisionConfigUpdate(params: {
  decisionMode: DecisionConfigDto["decisionMode"];
  selectedDecisionModel: DecisionModelId;
  projectId?: string;
  onSuccess: (cfg: DecisionConfigDto) => void;
  onRollback: () => void;
  setChatVaultError: (msg: string | null) => void;
  t: (k: string, f: string) => string;
}): void {
  apiDecision
    .updateDecisionConfig({
      decisionMode: params.decisionMode,
      selectedDecisionModel: params.selectedDecisionModel,
      projectId: params.projectId,
    })
    .then((res) => {
      params.onSuccess(res.data);
      params.setChatVaultError(null);
    })
    .catch((err) => {
      params.onRollback();
      params.setChatVaultError(formatDecisionUpdateError(err, params.t));
    });
}

export interface DecisionStateBridge {
  projectId?: string;
  configRef: React.MutableRefObject<DecisionConfigDto | null>;
  getLock: () => boolean;
  setConfig: (cfg: DecisionConfigDto | null) => void;
  setLock: (locked: boolean) => void;
  syncConfig: (cfg: DecisionConfigDto) => void;
  setChatVaultError: (msg: string | null) => void;
  t: (k: string, f: string) => string;
}

export function toggleDecisionLocalOnlyLock(bridge: DecisionStateBridge, next: boolean): void {
  const prevConfig = bridge.configRef.current;
  const prevLock = bridge.getLock();
  const nextMode = next ? "local_only" : "third_party_allowed";
  bridge.setLock(next);
  if (prevConfig) {
    const optimistic: DecisionConfigDto = { ...prevConfig, decisionMode: nextMode };
    bridge.configRef.current = optimistic;
    bridge.setConfig(optimistic);
  }
  commitDecisionConfigUpdate({
    decisionMode: nextMode,
    selectedDecisionModel: prevConfig?.selectedDecisionModel ?? "typesafe_jev",
    projectId: bridge.projectId,
    onSuccess: bridge.syncConfig,
    setChatVaultError: bridge.setChatVaultError,
    t: bridge.t,
    onRollback: () => {
      bridge.configRef.current = prevConfig;
      bridge.setConfig(prevConfig);
      bridge.setLock(prevLock);
    },
  });
}

export function changeDecisionModelSelection(bridge: DecisionStateBridge, model: DecisionModelId): void {
  const prevConfig = bridge.configRef.current;
  if (prevConfig) {
    const nextCfg: DecisionConfigDto = { ...prevConfig, selectedDecisionModel: model };
    bridge.configRef.current = nextCfg;
    bridge.setConfig(nextCfg);
  }
  commitDecisionConfigUpdate({
    decisionMode: prevConfig?.decisionMode ?? "local_only",
    selectedDecisionModel: model,
    projectId: bridge.projectId,
    onSuccess: bridge.syncConfig,
    setChatVaultError: bridge.setChatVaultError,
    t: bridge.t,
    onRollback: () => {
      bridge.configRef.current = prevConfig;
      bridge.setConfig(prevConfig);
    },
  });
}

async function ingestDetectedTurnSecrets(params: {
  sessionKey: string;
  activeSid: string;
  projectId?: string;
  nodeId?: string;
  displayMessage: string;
  now: number;
  msgSuffix: string;
  localOnly: boolean;
  formatTime: (v: number) => string;
  compiledCheck: ReturnType<typeof inspectChatSecretCandidate>;
}): Promise<void> {
  const displayCheck = inspectChatSecretCandidate(params.displayMessage);
  const receipts: VaultReceiptDto[] = [];
  for (const entry of params.compiledCheck.detectedSecrets) {
    const rcpt = await apiChatVault.ingestVaultSecret({
      sessionId: params.activeSid,
      projectId: params.projectId?.trim() || null,
      provider: entry.provider,
      rawSecretEnvelope: entry.rawSecretEnvelope,
      enterpriseLocalOnlyLock: params.localOnly,
    });
    receipts.push(rcpt);
  }
  const cleanProjectId = params.projectId?.trim() || undefined;
  await sharedChatStore.persistAndAppend(
    params.sessionKey,
    params.activeSid,
    { id: `msg-${params.now}-${params.msgSuffix}`, sender: "human", text: displayCheck.redactedPreview, timestamp: params.formatTime(params.now), createdAtMs: params.now, nodeId: params.nodeId, vaultReceipt: receipts[0] },
    cleanProjectId
  );
  for (const [idx, extra] of receipts.slice(1).entries()) {
    await sharedChatStore.persistAndAppend(
      params.sessionKey,
      params.activeSid,
      { id: `msg-${params.now}-${params.msgSuffix}-r${idx + 1}`, sender: "human", text: `[VAULTED:${extra.provider}] ${extra.presenterMask}`, timestamp: params.formatTime(params.now), createdAtMs: params.now, nodeId: params.nodeId, vaultReceipt: extra },
      cleanProjectId
    );
  }
}

function handleSecretTurnDispatch(params: {
  sessionKey: string;
  activeSid: string;
  conv: UseAgentChatConversationOpts;
  displayMessage: string;
  compiledCheck: ReturnType<typeof inspectChatSecretCandidate>;
  nodeId?: string;
  now: number;
  msgSuffix: string;
  localOnly: boolean;
  clearInput: () => void;
  setChatVaultError: (msg: string | null) => void;
  formatTime: (v: number) => string;
  t: (k: string, f: string) => string;
}): void {
  params.setChatVaultError(null);
  void ingestDetectedTurnSecrets({
    sessionKey: params.sessionKey, activeSid: params.activeSid, projectId: params.conv.projectId, nodeId: params.nodeId,
    displayMessage: params.displayMessage, now: params.now, msgSuffix: params.msgSuffix, localOnly: params.localOnly,
    formatTime: params.formatTime, compiledCheck: params.compiledCheck,
  })
    .then(() => { params.conv.onClearAttachments?.(); params.clearInput(); })
    .catch((err) => { params.setChatVaultError(err instanceof Error ? err.message : params.t("vault.ingestFailed", "Vault ingest failed")); });
}

function toDispatchPrimaryNode(node: { id: string; screenKey: string; title: string } | WorkbenchNode): WorkbenchNode {
  if ("posX" in node && "posY" in node && "version" in node && "status" in node) {
    return node;
  }
  return {
    id: node.id,
    screenKey: node.screenKey,
    title: node.title,
    posX: 0,
    posY: 0,
    version: 1,
    status: "synced",
  };
}

function executeConversationBackendTurn(params: {
  opts: DispatchConversationTurnOpts;
  activeSid: string;
  primaryNode: { id: string; screenKey: string; title: string } | null;
  compiledPrompt: string;
  sourceCommentId: string | undefined;
  signal: AbortSignal;
}): Promise<unknown> {
  const { opts, activeSid, primaryNode, compiledPrompt, sourceCommentId, signal } = params;
  const { conv, sessionKey, coordinator, t, formatTime, formatNumber } = opts;
  if (!conv.projectId) {
    return sendStandaloneBotFleetTurn({ sessionKey, activeSid, prompt: compiledPrompt, signal, formatTime, t });
  }
  const canDispatchMultiNodeBatch = Boolean(
    primaryNode && conv.selectedNodes && conv.selectedNodes.length > 1 && UUID_RE.test(conv.projectId)
  );
  if (canDispatchMultiNodeBatch && primaryNode && conv.selectedNodes) {
    return dispatchNodeExecutionToDaemon({
      projectId: conv.projectId,
      sessionId: conv.activeSessionId || "session-1",
      primaryNode: toDispatchPrimaryNode(primaryNode),
      selectedNodeIds: conv.selectedNodes.map((n) => n.id),
      prompt: compiledPrompt,
      sourceCommentId,
      coordinator,
      t,
      formatNumber,
      onAppendMsg: (m) => void sharedChatStore.persistAndAppend(sessionKey, activeSid, { id: m.id, sender: m.role === "user" ? "human" : "agent", text: m.content, timestamp: formatTime(m.timestamp), createdAtMs: m.timestamp, nodeId: m.nodeId, projectSeq: m.projectSeq, fencingToken: m.fencingToken, sdiClarification: m.sdiClarification }, conv.projectId).catch(() => {}),
    });
  }
  return sendSdiCompile({ projectId: conv.projectId, sessionId: activeSid, targetKey: sessionKey, primaryNodeId: primaryNode?.id, sourceCommentId, sentPrompt: compiledPrompt, signal, formatTime, formatNumber, t });
}

function isDuplicateTurn(
  lastSendRef: React.MutableRefObject<{ at: number; displayMessage: string } | null>,
  now: number,
  displayMessage: string
): boolean {
  return Boolean(
    lastSendRef.current &&
      now - lastSendRef.current.at < CHAT_SEND_DEDUP_MS &&
      lastSendRef.current.displayMessage === displayMessage
  );
}

export function dispatchConversationTurn(opts: DispatchConversationTurnOpts): void {
  const { sessionKey, inputValue, conv, lastSendRef, clearInput, enterpriseLocalOnlyLock, setChatVaultError, activeAbortRef, setIsProcessing, t, formatTime, overrideTurn } = opts;
  const rawInput = overrideTurn ? overrideTurn.text : inputValue;
  const activeChips = overrideTurn ? (overrideTurn.attachmentChips ?? []) : conv.attachmentChips;
  const activeSnippets = overrideTurn ? overrideTurn.attachmentSnippets : conv.attachmentSnippets;
  if (!rawInput.trim() && activeChips.length === 0) return;
  const { displayMessage, compiledPrompt } = composePromptWithAttachments(rawInput, activeChips, activeSnippets, t("chat.attachedFallback", "Đính kèm"));
  const now = Date.now();
  if (isDuplicateTurn(lastSendRef, now, displayMessage)) return;
  lastSendRef.current = { at: now, displayMessage };

  const msgSuffix = createRandomMsgSuffix();
  const primaryNode = conv.selectedNodes?.[0] ?? null;
  const activeSid = conv.activeSessionId || "session-1";
  const secretCheck = inspectChatSecretCandidate(compiledPrompt);
  if (secretCheck.detected && secretCheck.detectedSecrets.length > 0) {
    handleSecretTurnDispatch({ sessionKey, activeSid, conv, displayMessage, compiledCheck: secretCheck, nodeId: primaryNode?.id, now, msgSuffix, localOnly: enterpriseLocalOnlyLock, clearInput: overrideTurn ? () => undefined : clearInput, setChatVaultError, formatTime, t });
    return;
  }

  const humanMsg = { id: `msg-${now}-${msgSuffix}`, sender: "human" as const, text: displayMessage, timestamp: formatTime(now), createdAtMs: now, nodeId: primaryNode?.id };
  void sharedChatStore.persistAndAppend(sessionKey, activeSid, humanMsg, conv.projectId).catch(() => { /* ignore when daemon is offline */ });
  conv.onSendMessage?.(compiledPrompt);
  if (!overrideTurn) {
    conv.onClearAttachments?.();
    clearInput();
  }

  activeAbortRef.current?.abort();
  const controller = new AbortController();
  activeAbortRef.current = controller;
  setIsProcessing(true);

  const sourceCommentId = extractSourceCommentId(activeChips, activeSnippets);
  const runPromise = executeConversationBackendTurn({ opts, activeSid, primaryNode, compiledPrompt, sourceCommentId, signal: controller.signal });
  void Promise.resolve(runPromise).finally(() => {
    if (activeAbortRef.current === controller) {
      activeAbortRef.current = null;
      setIsProcessing(false);
    }
  });
}

export function stopActiveConversationTurn(params: {
  activeAbortRef: React.MutableRefObject<AbortController | null>;
  setIsProcessing: (processing: boolean) => void;
  sessionKey: string;
  t: (k: string, f: string) => string;
  formatTime: (v: number) => string;
}): void {
  const controller = params.activeAbortRef.current;
  params.activeAbortRef.current = null;
  controller?.abort();
  params.setIsProcessing(false);
  const ts = Date.now();
  sharedChatStore.appendMessage(params.sessionKey, {
    id: `msg-stopped-${ts}`,
    sender: "agent",
    text: params.t("chat.stoppedNotice", "Đã dừng phản hồi theo yêu cầu của bạn."),
    timestamp: params.formatTime(ts),
    createdAtMs: ts,
  });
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
