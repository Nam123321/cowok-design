// @story 04.1, 04.4
// @implements AC-02, AC-04 (Shared Left-Open Chat Conversation & Reactive V7 Node Sub-Sessions Sync)
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { apiChatVault } from "@/api/chat-vault";
import { apiDecision } from "@/api/decision";
import { apiFlowExecution } from "@/api/flow-execution";
import type { DecisionConfigDto, DecisionModelId } from "@/lib/validations/decision";
import { useFormatter } from "@/hooks/useFormatter";
import { useLocalAccount } from "@/hooks/useLocalAccount";
import { useTranslation } from "@/hooks/useTranslation";
import type { ChatMessage } from "@/components/workbench/ChatPrimitivesBridge";
import { useKeyedParallelCoordinator } from "@/features/flow/hooks/useKeyedParallelCoordinator";
import { globalKeyedParallelCoordinator } from "@/features/flow/store/keyed-parallel-coordinator";
import { sharedChatStore, toSessionChatKey } from "@/features/flow/store/shared-chat-sync";
import {
  composePromptWithAttachments,
  forkConversationFromMessage,
  selectSdiClarificationVariant,
  sendSdiCompile,
  type SendSdiCompileParams,
} from "@/features/flow/utils/agent-chat-actions";
import type { NodeSubSessionItem } from "../types";
import { waitForPendingSessionCreation } from "./useWorkbenchProjectCreation";
import { useBotFleetLiveStream } from "./useBotFleetLiveStream";
import {
  changeDecisionModelSelection,
  createRandomMsgSuffix,
  dispatchConversationTurn,
  type DispatchTurnOverride,
  GREETING_HOUR,
  mapDaemonStatus,
  recallConversationMessage,
  replaceChatVaultReceipt,
  revokeChatVaultReceipt,
  SCROLL_BOTTOM_THRESHOLD_PX,
  stopActiveConversationTurn,
  toggleDecisionLocalOnlyLock,
  UUID_RE,
  type UseAgentChatConversationOpts,
} from "./agent-chat-conversation-helpers";

export { composePromptWithAttachments, forkConversationFromMessage, sendSdiCompile, type SendSdiCompileParams, type UseAgentChatConversationOpts };

function useChatReceiptSubscription(
  projectId: string | undefined,
  sessionKey: string,
  formatTime: (v: number) => string
) {
  const formatTimeRef = useRef(formatTime);
  formatTimeRef.current = formatTime;
  useEffect(() => {
    const onReceipt = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string; text?: string }>).detail;
      if (!detail?.text || (detail.projectId && projectId && detail.projectId !== projectId)) return;
      const ts = Date.now();
      sharedChatStore.appendMessage(sessionKey, {
        id: `receipt-${ts}-${createRandomMsgSuffix()}`,
        sender: "agent",
        text: detail.text,
        timestamp: formatTimeRef.current(ts),
        createdAtMs: ts,
      });
    };
    window.addEventListener("cowok:chat-receipt", onReceipt);
    return () => window.removeEventListener("cowok:chat-receipt", onReceipt);
  }, [projectId, sessionKey]);
}

function usePrefillChatPromptListener(setInputValue: (val: string) => void) {
  useEffect(() => {
    const onPrefill = (ev: Event) => {
      const prompt = (ev as CustomEvent<{ prompt?: string }>).detail?.prompt?.trim();
      if (prompt) setInputValue(prompt);
    };
    window.addEventListener("cowok:prefill-chat-prompt", onPrefill);
    return () => window.removeEventListener("cowok:prefill-chat-prompt", onPrefill);
  }, [setInputValue]);
}

function appendHydratedVaultMessages(
  sessionKey: string,
  messages: Array<{
    id: string;
    role: string;
    proseMarkdown: string;
    createdAt: number;
    seqNo: number;
    vaultReceipt?: ChatMessage["vaultReceipt"];
    executionId?: string | null;
    modelId?: string | null;
    adapterId?: string | null;
    reactTrace?: ChatMessage["reactTrace"];
    skillTrace?: ChatMessage["skillTrace"];
  }>,
  formatTime: (v: number) => string
): void {
  const mapped = messages.map((m) => ({
    id: m.id,
    sender: (m.role === "user" ? "human" : "agent") as "human" | "agent",
    text: m.proseMarkdown,
    timestamp: formatTime(m.createdAt),
    createdAtMs: m.createdAt,
    projectSeq: m.seqNo,
    vaultReceipt: m.vaultReceipt ?? null,
    executionId: m.executionId ?? undefined,
    modelId: m.modelId ?? undefined,
    adapterId: m.adapterId ?? undefined,
    reactTrace: m.reactTrace ?? undefined,
    skillTrace: m.skillTrace ?? undefined,
  }));
  sharedChatStore.appendMessagesBatch(sessionKey, mapped);
}

function useSessionVaultHydration(
  projectId: string | undefined,
  activeSessionId: string | undefined,
  sessionKey: string,
  formatTime: (v: number) => string
) {
  const hydrationErrorRef = useRef<string | null>(null);
  const formatTimeRef = useRef(formatTime);
  formatTimeRef.current = formatTime;

  useEffect(() => {
    const sid = activeSessionId?.trim();
    if (!sid || typeof window === "undefined") return;
    try {
      const storageKey = projectId?.trim() ? `cowok.activeSessionId.${projectId.trim()}` : "cowok.activeSessionId";
      window.localStorage.setItem(storageKey, sid);
    } catch { /* ignore storage restrictions */ }
  }, [activeSessionId, projectId]);

  useEffect(() => {
    if (!activeSessionId) return;
    const sid = activeSessionId;
    let cancelled = false;
    async function hydrateVaultMessages() {
      let messagesPromise: ReturnType<typeof apiChatVault.getMessages> | null = null;
      try {
        await waitForPendingSessionCreation(sid);
        if (cancelled) return;
        messagesPromise = apiChatVault.getMessages(sid);
        const res = await messagesPromise;
        if (!cancelled && res) {
          hydrationErrorRef.current = null;
          appendHydratedVaultMessages(sessionKey, res.messages, formatTimeRef.current);
        }
      } catch (err) {
        if (!cancelled) {
          hydrationErrorRef.current = err instanceof Error ? err.message : "vault_hydrate_failed";
        }
      } finally {
        messagesPromise = null;
      }
    }
    void hydrateVaultMessages();
    return () => { cancelled = true; };
  }, [activeSessionId, sessionKey]);
}

function useDecisionConfigController(
  projectId: string | undefined,
  setChatVaultError: (msg: string | null) => void,
  t: (k: string, f: string) => string
) {
  const [decisionConfig, setDecisionConfig] = useState<DecisionConfigDto | null>(null);
  const decisionConfigRef = useRef<DecisionConfigDto | null>(null);
  decisionConfigRef.current = decisionConfig;
  const [enterpriseLocalOnlyLock, setEnterpriseLocalOnlyLockState] = useState(true);

  const syncDecisionConfig = (cfg: DecisionConfigDto) => {
    decisionConfigRef.current = cfg;
    setDecisionConfig(cfg);
    setEnterpriseLocalOnlyLockState(cfg.decisionMode === "local_only");
  };

  useEffect(() => {
    let active = true;
    void apiDecision.getDecisionConfig(projectId)
      .then((res) => {
        if (!active) return;
        decisionConfigRef.current = res.data;
        setDecisionConfig(res.data);
        setEnterpriseLocalOnlyLockState(res.data.decisionMode === "local_only");
      })
      .catch(() => { /* keep fail-closed local_only default when offline */ });
    return () => { active = false; };
  }, [projectId]);

  const bridge = {
    projectId, configRef: decisionConfigRef, getLock: () => enterpriseLocalOnlyLock,
    setConfig: setDecisionConfig, setLock: setEnterpriseLocalOnlyLockState, syncConfig: syncDecisionConfig, setChatVaultError, t,
  };
  const setEnterpriseLocalOnlyLock = (next: boolean) => toggleDecisionLocalOnlyLock(bridge, next);
  const selectDecisionModel = (model: DecisionModelId) => changeDecisionModelSelection(bridge, model);

  return { decisionConfig, setDecisionConfig, syncDecisionConfig, enterpriseLocalOnlyLock, setEnterpriseLocalOnlyLock, selectDecisionModel };
}

function useSessionMessagesState(
  sessionKey: string,
  t: (k: string, f: string) => string,
  formatTime: (v: number) => string,
  userAddressPhrase: string
) {
  const snap = useSyncExternalStore(sharedChatStore.subscribe, sharedChatStore.getSnapshot, sharedChatStore.getSnapshot);
  const initialGreeting = useMemo<ChatMessage>(() => {
    const cleanPhrase = userAddressPhrase.trim();
    const greetingText = cleanPhrase
      ? t(
          "chat.welcomeGreetingPersonalized",
          "Chào {{user}}! Tôi là cowok Agent. Tôi đã sẵn sàng đồng hành cùng {{user}} xây dựng hệ thống thiết kế và luồng người dùng 2D DAG. Bạn có thể kéo thả đỉnh trên đồ thị, kết nối các màn hình hoặc bôi đen chữ để Quote nhanh vào khung nhập liệu."
        ).replaceAll("{{user}}", cleanPhrase)
      : t(
          "chat.welcomeGreeting",
          "Chào bạn! Tôi là cowok Agent. Tôi đã sẵn sàng đồng hành cùng bạn xây dựng hệ thống thiết kế và luồng người dùng 2D DAG. Bạn có thể kéo thả đỉnh trên đồ thị, kết nối các màn hình hoặc bôi đen chữ để Quote nhanh vào khung nhập liệu."
        );
    const greetingCreatedAtMs = new Date().setHours(GREETING_HOUR, 0, 0, 0);
    return {
      id: "msg-1",
      sender: "agent",
      text: greetingText,
      timestamp: formatTime(greetingCreatedAtMs),
      createdAtMs: greetingCreatedAtMs,
    };
  }, [t, formatTime, userAddressPhrase]);
  const shared = sharedChatStore.getMessages(sessionKey);
  const messages = useMemo(
    () => [
      initialGreeting,
      ...shared.map((m) => ({
        id: m.id,
        sender: m.sender,
        text: m.text,
        timestamp: m.timestamp,
        createdAtMs: m.createdAtMs,
        vaultReceipt: m.vaultReceipt ?? null,
        sdiClarification: m.sdiClarification,
        reactTrace: m.reactTrace ?? null,
        skillTrace: m.skillTrace ?? null,
      })),
    ],
    [initialGreeting, snap.version, sessionKey]
  );
  const inputValue = sharedChatStore.getDraft(sessionKey);
  const setInputValue = (val: string) => sharedChatStore.setDraft(sessionKey, val);
  return { messages, inputValue, setInputValue };
}

function scrollChatStreamToBottom(
  endEl: HTMLDivElement | null,
  behavior: ScrollBehavior
) {
  const streamEl = endEl?.closest?.(".chat-message-stream") as HTMLElement | null;
  if (!streamEl) return;
  streamEl.dataset.programmaticScrollAt = String(Date.now());
  if (typeof streamEl.scrollTo === "function") {
    streamEl.scrollTo({ top: streamEl.scrollHeight, behavior });
  } else {
    streamEl.scrollTop = streamEl.scrollHeight;
  }
}

function useAutoScrollSessionMessages(
  sessionKey: string,
  messageCount: number,
  isLiveActive: boolean,
  messagesEndRef: React.RefObject<HTMLDivElement | null>
) {
  const prevSessionRef = useRef<string>(sessionKey);
  const prevMessageCountRef = useRef<number>(messageCount);
  const prevLiveActiveRef = useRef<boolean>(isLiveActive);
  useEffect(() => {
    const sessionChanged = prevSessionRef.current !== sessionKey;
    const messageAppended = messageCount > prevMessageCountRef.current;
    const liveStarted = !prevLiveActiveRef.current && isLiveActive;
    prevSessionRef.current = sessionKey;
    prevMessageCountRef.current = messageCount;
    prevLiveActiveRef.current = isLiveActive;
    if (sessionChanged || messageAppended || liveStarted) {
      scrollChatStreamToBottom(messagesEndRef.current, sessionChanged ? "auto" : "smooth");
    }
  }, [isLiveActive, messageCount, messagesEndRef, sessionKey]);
}

function buildUserAddressPhrase(accountState: ReturnType<typeof useLocalAccount>["state"]): string {
  if (!accountState.signedIn || !accountState.account) return "";
  return [accountState.account.salutation, accountState.account.displayName].filter(Boolean).join(" ").trim();
}

export function useAgentChatConversation(opts: UseAgentChatConversationOpts) {
  const { t, locale } = useTranslation();
  const { formatTime, formatNumber } = useFormatter({ locale });
  const { state: accountState } = useLocalAccount();
  const coordinator = useKeyedParallelCoordinator();
  const sessionKey = toSessionChatKey(opts.projectId, opts.activeSessionId);
  const { messages, inputValue, setInputValue } = useSessionMessagesState(sessionKey, t, formatTime, buildUserAddressPhrase(accountState));
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [chatVaultError, setChatVaultError] = useState<string | null>(null);
  const [processingBySession, setProcessingBySession] = useState<Record<string, boolean>>({});
  const isProcessing = Boolean(processingBySession[sessionKey]);
  const setSessionProcessing = useCallback((targetKey: string, value: boolean) => {
    setProcessingBySession((prev) => (Boolean(prev[targetKey]) === value ? prev : { ...prev, [targetKey]: value }));
  }, []);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastSendBySessionRef = useRef<Map<string, { at: number; displayMessage: string }>>(new Map());
  const abortBySessionRef = useRef<Map<string, AbortController>>(new Map());
  const stoppedManuallyBySessionRef = useRef<Map<string, boolean>>(new Map());
  const sessionKeyRef = useRef(sessionKey);
  sessionKeyRef.current = sessionKey;
  const stoppedManuallyRef = useMemo<React.MutableRefObject<boolean>>(
    () => ({
      get current() {
        return Boolean(stoppedManuallyBySessionRef.current.get(sessionKeyRef.current));
      },
      set current(value: boolean) {
        stoppedManuallyBySessionRef.current.set(sessionKeyRef.current, value);
      },
    }),
    []
  );
  const onSteerInjectedRef = useRef<((steerIds: string[]) => void) | null>(null);
  const decision = useDecisionConfigController(opts.projectId, setChatVaultError, t);
  const liveStream = useBotFleetLiveStream({ isProcessing, projectId: opts.projectId, activeSessionId: opts.activeSessionId, onSteerInjectedRef });

  useAutoScrollSessionMessages(sessionKey, messages.length, Boolean(liveStream?.active), messagesEndRef);
  useSessionVaultHydration(opts.projectId, opts.activeSessionId, sessionKey, formatTime);
  useChatReceiptSubscription(opts.projectId, sessionKey, formatTime);

  const handleSelectSdiVariant = (intentId: string, pid: string, variantId: string) =>
    selectSdiClarificationVariant({ sessionKey, intentId, pid, variantId, formatTime, t });
  const handleScrollMessages = (e: React.UIEvent<HTMLDivElement>) =>
    setShowScrollBottom(e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight > SCROLL_BOTTOM_THRESHOLD_PX);
  const scrollToBottom = () => { scrollChatStreamToBottom(messagesEndRef.current, "smooth"); setShowScrollBottom(false); };
  const handleSend = () => {
    stoppedManuallyBySessionRef.current.set(sessionKey, false);
    dispatchConversationTurn({ sessionKey, inputValue, conv: opts, lastSendBySessionRef, clearInput: () => setInputValue(""), enterpriseLocalOnlyLock: decision.enterpriseLocalOnlyLock, setChatVaultError, abortBySessionRef, setSessionProcessing, coordinator, t, formatTime, formatNumber });
  };
  const dispatchExplicitTurn = (overrideTurn: DispatchTurnOverride) => {
    const targetKey = overrideTurn.targetSessionKey || sessionKey;
    stoppedManuallyBySessionRef.current.set(targetKey, false);
    dispatchConversationTurn({ sessionKey, inputValue: overrideTurn.text, conv: opts, lastSendBySessionRef, clearInput: () => undefined, enterpriseLocalOnlyLock: decision.enterpriseLocalOnlyLock, setChatVaultError, abortBySessionRef, setSessionProcessing, coordinator, t, formatTime, formatNumber, overrideTurn });
  };
  const handleStop = () => {
    stoppedManuallyBySessionRef.current.set(sessionKey, true);
    stopActiveConversationTurn({ abortBySessionRef, setSessionProcessing, sessionKey, activeSid: opts.activeSessionId, projectId: opts.projectId, t, formatTime });
  };
  const handleRecallMessage = (msg: ChatMessage) =>
    recallConversationMessage({
      message: msg,
      sessionKey,
      activeSid: opts.activeSessionId,
      projectId: opts.projectId,
      abortBySessionRef,
      stoppedManuallyBySessionRef,
      setSessionProcessing,
      setInputValue,
      setChatVaultError,
      t,
      formatTime,
    });
  const setSteerInjectedHandler = useCallback((handler: ((steerIds: string[]) => void) | null) => { onSteerInjectedRef.current = handler; }, []);
  const handleForkFromMessage = (msg: ChatMessage) => forkConversationFromMessage({ projectId: opts.projectId, sourceSessionId: opts.activeSessionId, messageId: msg.id });
  const handleReplaceVaultReceipt = (receiptId: string, nextSecret: string) => replaceChatVaultReceipt({ sessionKey, receiptId, nextSecret, enterpriseLocalOnlyLock: decision.enterpriseLocalOnlyLock });
  const handleRevokeVaultReceipt = (receiptId: string) => revokeChatVaultReceipt(sessionKey, receiptId);
  usePrefillChatPromptListener(setInputValue);

  return { messages, inputValue, setInputValue, showScrollBottom, messagesEndRef, handleScrollMessages, scrollToBottom, handleSend, dispatchExplicitTurn, handleStop, handleRecallMessage, isProcessing, processingBySession, liveStream, stoppedManuallyRef, stoppedManuallyBySessionRef, setSteerInjectedHandler, handleSelectSdiVariant, handleForkFromMessage, handleReplaceVaultReceipt, handleRevokeVaultReceipt, ...decision, chatVaultError, setChatVaultError };
}

export function useV7NodeSubSessions(projectId?: string, activeSessionId?: string) {
  const [bySession, setBySession] = useState<Record<string, NodeSubSessionItem[]>>({});
  const [coordTick, setCoordTick] = useState(0);
  const snap = useSyncExternalStore(sharedChatStore.subscribe, sharedChatStore.getSnapshot, sharedChatStore.getSnapshot);

  useEffect(() => globalKeyedParallelCoordinator.subscribe(() => setCoordTick((n) => n + 1)), []);

  useEffect(() => {
    if (!projectId || !UUID_RE.test(projectId)) return;
    let active = true;
    void apiFlowExecution.listNodeSessions(projectId, activeSessionId).then((res) => {
      if (!active) return;
      const jobMap = new Map(res.jobs.map((j) => [j.compositeScopeKey, j]));
      const grouped: Record<string, NodeSubSessionItem[]> = {};
      for (const s of res.sessions) {
        const job = jobMap.get(s.compositeScopeKey);
        const localStatus = globalKeyedParallelCoordinator.getNodeStatus(s.nodeId, { projectId, sessionId: s.chatSessionId })?.status;
        const safeLocal: NodeSubSessionItem["status"] =
          localStatus && localStatus !== "error" && localStatus !== "cancelled" ? localStatus : "idle";
        const mappedStatus: NodeSubSessionItem["status"] = job ? mapDaemonStatus(job.status) : safeLocal;
        const cleared = sharedChatStore.isScopeCleared(s.compositeScopeKey);
        const arr = grouped[s.chatSessionId] ?? [];
        arr.push({
          nodeId: s.nodeId, nodeTitle: s.title, screenKey: s.nodeId,
          messageCount: cleared ? undefined : (s.unreadCount || undefined),
          status: mappedStatus, compositeScopeKey: s.compositeScopeKey,
        });
        grouped[s.chatSessionId] = arr;
      }
      setBySession(grouped);
    }).catch(() => { /* ignore when offline */ });
    return () => { active = false; };
  }, [projectId, activeSessionId, snap.subSessionsVersion, coordTick]);

  return bySession;
}
