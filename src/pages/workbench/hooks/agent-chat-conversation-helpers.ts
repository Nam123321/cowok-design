// @story 04.1, 04.4, 16.2, 18.2
// @implements Conversation turn dispatch orchestrator & helper re-exports
import type React from "react";
import { apiChatVault } from "@/api/chat-vault";
import type { VaultReceiptDto } from "@/lib/validations/chat-vault";
import { awaitPendingChatAttachmentIds, getChatAttachmentIdsForChips, hasPendingChatAttachments } from "@/features/chat-vault/chat-image-preview-store";
import { inspectChatSecretCandidate } from "@/features/chat-vault/secret-interceptor";
import { dispatchNodeExecutionToDaemon } from "@/features/flow/hooks/dispatchNodeExecution";
import type { useKeyedParallelCoordinator } from "@/features/flow/hooks/useKeyedParallelCoordinator";
import { sharedChatStore } from "@/features/flow/store/shared-chat-sync";
import type { WorkbenchNode } from "@/features/flow/store/flow-workbench-store";
import { composePromptWithAttachments, extractSourceCommentId, sendSdiCompile, sendStandaloneBotFleetTurn } from "@/features/flow/utils/agent-chat-actions";

export { changeDecisionModelSelection, formatDecisionUpdateError, toggleDecisionLocalOnlyLock, type DecisionStateBridge } from "./agent-chat-decision-helpers";
export { GREETING_HOUR, mapDaemonStatus, recallConversationMessage, replaceChatVaultReceipt, revokeChatVaultReceipt, SCROLL_BOTTOM_THRESHOLD_PX, stopActiveConversationTurn } from "./agent-chat-turn-controls";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CHAT_SEND_DEDUP_MS = 350;
export const RANDOM_ID_RADIX = 36;
export const RANDOM_ID_SLICE_START = 2;
export const RANDOM_ID_SLICE_END = 6;

export interface UseAgentChatConversationOpts {
  attachmentChips: string[];
  onSendMessage?: (text: string) => void;
  projectId?: string;
  activeSessionId?: string;
  portalKey?: string;
  capsuleId?: string;
  selectedNodes?: Array<{ id: string; screenKey: string; title: string }>;
  attachmentSnippets?: Record<string, string>;
  onClearAttachments?: () => void;
}

export interface DispatchTurnOverride {
  text: string;
  attachmentChips?: string[];
  attachmentSnippets?: Record<string, string>;
  targetSessionKey?: string;
  targetSessionId?: string;
  targetProjectId?: string | null;
  targetPortalKey?: string;
  targetCapsuleId?: string;
  targetNodeId?: string;
}

export interface DispatchConversationTurnOpts {
  sessionKey: string;
  inputValue: string;
  conv: UseAgentChatConversationOpts;
  lastSendBySessionRef: React.MutableRefObject<Map<string, { at: number; displayMessage: string }>>;
  clearInput: () => void;
  enterpriseLocalOnlyLock: boolean;
  setChatVaultError: (msg: string | null) => void;
  abortBySessionRef: React.MutableRefObject<Map<string, AbortController>>;
  setSessionProcessing: (targetKey: string, processing: boolean) => void;
  coordinator: ReturnType<typeof useKeyedParallelCoordinator>;
  t: (k: string, f: string) => string;
  formatTime: (v: number) => string;
  formatNumber: (n: number) => string;
  overrideTurn?: DispatchTurnOverride;
}

export function createRandomMsgSuffix(): string {
  return Math.random().toString(RANDOM_ID_RADIX).slice(RANDOM_ID_SLICE_START, RANDOM_ID_SLICE_END);
}

async function ingestDetectedTurnSecrets(params: {
  sessionKey: string; activeSid: string; projectId?: string; nodeId?: string; displayMessage: string; now: number; msgSuffix: string;
  localOnly: boolean; formatTime: (v: number) => string; compiledCheck: ReturnType<typeof inspectChatSecretCandidate>;
}): Promise<void> {
  const displayCheck = inspectChatSecretCandidate(params.displayMessage);
  const receipts: VaultReceiptDto[] = [];
  for (const entry of params.compiledCheck.detectedSecrets) {
    receipts.push(await apiChatVault.ingestVaultSecret({ sessionId: params.activeSid, projectId: params.projectId?.trim() || null, provider: entry.provider, rawSecretEnvelope: entry.rawSecretEnvelope, enterpriseLocalOnlyLock: params.localOnly }));
  }
  const cleanProjectId = params.projectId?.trim() || undefined;
  await sharedChatStore.persistAndAppend(params.sessionKey, params.activeSid, { id: `msg-${params.now}-${params.msgSuffix}`, sender: "human", text: displayCheck.redactedPreview, timestamp: params.formatTime(params.now), createdAtMs: params.now, nodeId: params.nodeId, vaultReceipt: receipts[0] }, cleanProjectId);
  for (const [idx, extra] of receipts.slice(1).entries()) {
    await sharedChatStore.persistAndAppend(params.sessionKey, params.activeSid, { id: `msg-${params.now}-${params.msgSuffix}-r${idx + 1}`, sender: "human", text: `[VAULTED:${extra.provider}] ${extra.presenterMask}`, timestamp: params.formatTime(params.now), createdAtMs: params.now, nodeId: params.nodeId, vaultReceipt: extra }, cleanProjectId);
  }
}

function handleSecretTurnDispatch(params: {
  sessionKey: string; activeSid: string; conv: UseAgentChatConversationOpts; displayMessage: string; compiledCheck: ReturnType<typeof inspectChatSecretCandidate>;
  nodeId?: string; now: number; msgSuffix: string; localOnly: boolean; clearInput: () => void; setChatVaultError: (msg: string | null) => void;
  formatTime: (v: number) => string; t: (k: string, f: string) => string;
}): void {
  params.setChatVaultError(null);
  void ingestDetectedTurnSecrets({ sessionKey: params.sessionKey, activeSid: params.activeSid, projectId: params.conv.projectId, nodeId: params.nodeId, displayMessage: params.displayMessage, now: params.now, msgSuffix: params.msgSuffix, localOnly: params.localOnly, formatTime: params.formatTime, compiledCheck: params.compiledCheck })
    .then(() => { params.conv.onClearAttachments?.(); params.clearInput(); })
    .catch((err) => { params.setChatVaultError(err instanceof Error ? err.message : params.t("vault.ingestFailed", "Vault ingest failed")); });
}

function toDispatchPrimaryNode(node: { id: string; screenKey: string; title: string } | WorkbenchNode): WorkbenchNode {
  if ("posX" in node && "posY" in node && "version" in node && "status" in node) return node;
  return { id: node.id, screenKey: node.screenKey, title: node.title, posX: 0, posY: 0, version: 1, status: "synced" };
}

function dispatchBatchDaemonTurn(params: {
  opts: DispatchConversationTurnOpts; activeSid: string; projectId: string; primaryNode: { id: string; screenKey: string; title: string };
  selectedNodes: Array<{ id: string; screenKey: string; title: string }>; scopedCapsuleId?: string; scopedPortalKey?: string;
  compiledPrompt: string; sourceCommentId?: string; attachmentIds: string[]; signal: AbortSignal;
}): Promise<unknown> {
  const { opts, activeSid, projectId, primaryNode, selectedNodes, scopedCapsuleId, scopedPortalKey, compiledPrompt, sourceCommentId, attachmentIds, signal } = params;
  return dispatchNodeExecutionToDaemon({
    projectId, sessionId: activeSid, primaryNode: toDispatchPrimaryNode(primaryNode), selectedNodeIds: selectedNodes.map((n) => n.id), prompt: compiledPrompt,
    ...(scopedCapsuleId ? { capsuleId: scopedCapsuleId } : {}), ...(scopedPortalKey ? { portalKey: scopedPortalKey } : {}), attachmentIds, sourceCommentId, signal,
    coordinator: opts.coordinator, t: opts.t, formatNumber: opts.formatNumber,
    onAppendMsg: (m) => void sharedChatStore.persistAndAppend(opts.sessionKey, activeSid, { id: m.id, sender: m.role === "user" ? "human" : "agent", text: m.content, timestamp: opts.formatTime(m.timestamp), createdAtMs: m.timestamp, nodeId: m.nodeId, projectSeq: m.projectSeq, fencingToken: m.fencingToken, sdiClarification: m.sdiClarification }, projectId).catch(() => {}),
  });
}

function executeConversationBackendTurn(params: {
  opts: DispatchConversationTurnOpts; activeSid: string; effectiveProjectId?: string; scopedSelectedNodes: UseAgentChatConversationOpts["selectedNodes"];
  primaryNode: { id: string; screenKey: string; title: string } | null; effectiveNodeId?: string; scopedCapsuleId?: string; scopedPortalKey?: string;
  isCrossScopeOverride: boolean; compiledPrompt: string; sourceCommentId?: string; attachmentIds: string[]; signal: AbortSignal;
}): Promise<unknown> {
  const { opts, activeSid, effectiveProjectId, scopedSelectedNodes, primaryNode, effectiveNodeId, scopedCapsuleId, scopedPortalKey, isCrossScopeOverride, compiledPrompt, sourceCommentId, attachmentIds, signal } = params;
  if (!effectiveProjectId) {
    return sendStandaloneBotFleetTurn({
      sessionKey: opts.sessionKey, activeSid, prompt: compiledPrompt, attachmentIds,
      ...(scopedCapsuleId ? { capsuleId: scopedCapsuleId } : {}), ...(effectiveNodeId ? { nodeId: effectiveNodeId } : {}), ...(scopedPortalKey ? { portalKey: scopedPortalKey } : {}),
      allowDomScopeFallback: !isCrossScopeOverride, signal, formatTime: opts.formatTime, t: opts.t,
    });
  }
  if (primaryNode && scopedSelectedNodes && scopedSelectedNodes.length > 1 && UUID_RE.test(effectiveProjectId)) {
    return dispatchBatchDaemonTurn({ opts, activeSid, projectId: effectiveProjectId, primaryNode, selectedNodes: scopedSelectedNodes, scopedCapsuleId, scopedPortalKey, compiledPrompt, sourceCommentId, attachmentIds, signal });
  }
  return sendSdiCompile({
    projectId: effectiveProjectId, sessionId: activeSid, targetKey: opts.sessionKey, primaryNodeId: effectiveNodeId,
    ...(scopedCapsuleId ? { capsuleId: scopedCapsuleId } : {}), ...(scopedPortalKey ? { portalKey: scopedPortalKey } : {}),
    allowDomScopeFallback: !isCrossScopeOverride, sourceCommentId, attachmentIds, sentPrompt: compiledPrompt, signal, formatTime: opts.formatTime, formatNumber: opts.formatNumber, t: opts.t,
  });
}

function resolveTurnDispatchScope(opts: DispatchConversationTurnOpts) {
  const { sessionKey, conv, overrideTurn } = opts;
  const effectiveSessionKey = overrideTurn?.targetSessionKey || sessionKey;
  const effectiveProjectId = overrideTurn && "targetProjectId" in overrideTurn ? (overrideTurn.targetProjectId ?? undefined) : conv.projectId;
  const isCrossScopeOverride = Boolean(overrideTurn && (effectiveSessionKey !== sessionKey || (effectiveProjectId ?? undefined) !== (conv.projectId ?? undefined)));
  const scopedSelectedNodes = isCrossScopeOverride ? undefined : conv.selectedNodes;
  const primaryNode = scopedSelectedNodes?.[0] ?? null;
  const effectiveNodeId = overrideTurn?.targetNodeId?.trim() || primaryNode?.id;
  const scopedCapsuleId = (isCrossScopeOverride ? overrideTurn?.targetCapsuleId : (overrideTurn?.targetCapsuleId ?? conv.capsuleId))?.trim() || undefined;
  const scopedPortalKey = (isCrossScopeOverride ? overrideTurn?.targetPortalKey : (overrideTurn?.targetPortalKey ?? conv.portalKey))?.trim() || undefined;
  const activeSid = overrideTurn?.targetSessionId || conv.activeSessionId || "session-1";
  return { effectiveSessionKey, effectiveProjectId, isCrossScopeOverride, scopedSelectedNodes, primaryNode, effectiveNodeId, scopedCapsuleId, scopedPortalKey, activeSid };
}

function launchControlledTurnRun(opts: DispatchConversationTurnOpts, effectiveSessionKey: string, runner: (signal: AbortSignal) => Promise<unknown>): void {
  opts.abortBySessionRef.current.get(effectiveSessionKey)?.abort();
  const controller = new AbortController();
  opts.abortBySessionRef.current.set(effectiveSessionKey, controller);
  opts.setSessionProcessing(effectiveSessionKey, true);
  void Promise.resolve(runner(controller.signal)).finally(() => {
    if (opts.abortBySessionRef.current.get(effectiveSessionKey) === controller) {
      opts.abortBySessionRef.current.delete(effectiveSessionKey);
      opts.setSessionProcessing(effectiveSessionKey, false);
    }
  });
}

export function dispatchConversationTurn(opts: DispatchConversationTurnOpts): void {
  const { inputValue, conv, lastSendBySessionRef, clearInput, enterpriseLocalOnlyLock, setChatVaultError, t, formatTime, overrideTurn } = opts;
  const scope = resolveTurnDispatchScope(opts);
  const rawInput = overrideTurn ? overrideTurn.text : inputValue;
  const activeChips = overrideTurn ? (overrideTurn.attachmentChips ?? []) : conv.attachmentChips;
  const activeSnippets = overrideTurn ? overrideTurn.attachmentSnippets : conv.attachmentSnippets;
  if (!rawInput.trim() && activeChips.length === 0) return;
  const { displayMessage, compiledPrompt } = composePromptWithAttachments(rawInput, activeChips, activeSnippets, t("chat.attachedFallback", "Đính kèm"));
  const now = Date.now();
  const prev = lastSendBySessionRef.current.get(scope.effectiveSessionKey);
  if (prev && now - prev.at < CHAT_SEND_DEDUP_MS && prev.displayMessage === displayMessage) return;
  lastSendBySessionRef.current.set(scope.effectiveSessionKey, { at: now, displayMessage });

  const msgSuffix = createRandomMsgSuffix();
  const secretCheck = inspectChatSecretCandidate(compiledPrompt);
  if (secretCheck.detected && secretCheck.detectedSecrets.length > 0) {
    handleSecretTurnDispatch({ sessionKey: scope.effectiveSessionKey, activeSid: scope.activeSid, conv: { ...conv, projectId: scope.effectiveProjectId }, displayMessage, compiledCheck: secretCheck, nodeId: scope.effectiveNodeId, now, msgSuffix, localOnly: enterpriseLocalOnlyLock, clearInput: overrideTurn ? () => undefined : clearInput, setChatVaultError, formatTime, t });
    return;
  }
  void sharedChatStore.persistAndAppend(scope.effectiveSessionKey, scope.activeSid, { id: `msg-${now}-${msgSuffix}`, sender: "human", text: displayMessage, timestamp: formatTime(now), createdAtMs: now, nodeId: scope.effectiveNodeId }, scope.effectiveProjectId).catch(() => {});
  conv.onSendMessage?.(compiledPrompt);
  if (!overrideTurn) { conv.onClearAttachments?.(); clearInput(); }
  const sourceCommentId = extractSourceCommentId(activeChips, activeSnippets);
  launchControlledTurnRun(opts, scope.effectiveSessionKey, async (signal) => {
    const attachmentIds = hasPendingChatAttachments(activeChips, scope.effectiveProjectId, scope.activeSid)
      ? await awaitPendingChatAttachmentIds(activeChips, scope.effectiveProjectId, scope.activeSid)
      : getChatAttachmentIdsForChips(activeChips, scope.effectiveProjectId, scope.activeSid);
    return executeConversationBackendTurn({ opts: { ...opts, sessionKey: scope.effectiveSessionKey }, ...scope, compiledPrompt, sourceCommentId, attachmentIds, signal });
  });
}
