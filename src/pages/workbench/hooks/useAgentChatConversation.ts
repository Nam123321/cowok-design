// @story 04.1, 04.4
// @implements AC-02, AC-04 (Shared Left-Open Chat Conversation & Reactive V7 Node Sub-Sessions Sync)
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { apiChatVault } from "@/api/chat-vault";
import { apiDecision } from "@/api/decision";
import { apiFlowExecution } from "@/api/flow-execution";
import type { DecisionConfigDto, DecisionModelId } from "@/lib/validations/decision";
import { useFormatter } from "@/hooks/useFormatter";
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
import {
  changeDecisionModelSelection,
  createRandomMsgSuffix,
  dispatchConversationTurn,
  GREETING_HOUR,
  mapDaemonStatus,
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
  useEffect(() => {
    const onReceipt = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string; text?: string }>).detail;
      if (!detail?.text || (detail.projectId && projectId && detail.projectId !== projectId)) return;
      const ts = Date.now();
      sharedChatStore.appendMessage(sessionKey, {
        id: `receipt-${ts}-${createRandomMsgSuffix()}`,
        sender: "agent",
        text: detail.text,
        timestamp: formatTime(ts),
        createdAtMs: ts,
      });
    };
    window.addEventListener("cowok:chat-receipt", onReceipt);
    return () => window.removeEventListener("cowok:chat-receipt", onReceipt);
  }, [formatTime, projectId, sessionKey]);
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
  messages: Array<{ id: string; role: string; proseMarkdown: string; createdAt: number; seqNo: number; vaultReceipt?: ChatMessage["vaultReceipt"] }>,
  formatTime: (v: number) => string
): void {
  for (const m of messages) {
    sharedChatStore.appendMessage(sessionKey, {
      id: m.id,
      sender: m.role === "user" ? "human" : "agent",
      text: m.proseMarkdown,
      timestamp: formatTime(m.createdAt),
      createdAtMs: m.createdAt,
      projectSeq: m.seqNo,
      vaultReceipt: m.vaultReceipt ?? null,
    });
  }
}

function useSessionVaultHydration(
  activeSessionId: string | undefined,
  sessionKey: string,
  formatTime: (v: number) => string
) {
  const hydrationErrorRef = useRef<string | null>(null);

  useEffect(() => {
    const sid = activeSessionId?.trim();
    if (!sid || typeof window === "undefined") return;
    try {
      window.localStorage.setItem("cowok.activeSessionId", sid);
    } catch { /* ignore storage restrictions */ }
  }, [activeSessionId]);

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
          appendHydratedVaultMessages(sessionKey, res.messages, formatTime);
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
  }, [activeSessionId, sessionKey, formatTime]);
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
  formatTime: (v: number) => string
) {
  const snap = useSyncExternalStore(sharedChatStore.subscribe, sharedChatStore.getSnapshot, sharedChatStore.getSnapshot);
  const initialGreeting = useMemo<ChatMessage>(() => ({
    id: "msg-1", sender: "agent",
    text: t("chat.welcomeGreeting", "Chào bạn! Tôi là cowok Agent. Tôi đã sẵn sàng đồng hành cùng bạn xây dựng hệ thống thiết kế và luồng người dùng 2D DAG. Bạn có thể kéo thả đỉnh trên đồ thị, kết nối các màn hình hoặc bôi đen chữ để Quote nhanh vào khung nhập liệu."),
    timestamp: formatTime(new Date().setHours(GREETING_HOUR, 0, 0, 0)),
  }), [t, formatTime]);
  const shared = sharedChatStore.getMessages(sessionKey);
  const messages = useMemo(
    () => [initialGreeting, ...shared.map((m) => ({ id: m.id, sender: m.sender, text: m.text, timestamp: m.timestamp, vaultReceipt: m.vaultReceipt ?? null, sdiClarification: m.sdiClarification }))],
    [initialGreeting, snap.version, sessionKey]
  );
  const inputValue = sharedChatStore.getDraft(sessionKey);
  const setInputValue = (val: string) => sharedChatStore.setDraft(sessionKey, val);
  return { messages, inputValue, setInputValue };
}

export function useAgentChatConversation(opts: UseAgentChatConversationOpts) {
  const { t, locale } = useTranslation();
  const { formatTime, formatNumber } = useFormatter({ locale });
  const coordinator = useKeyedParallelCoordinator();
  const sessionKey = toSessionChatKey(opts.projectId, opts.activeSessionId);
  const { messages, inputValue, setInputValue } = useSessionMessagesState(sessionKey, t, formatTime);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [chatVaultError, setChatVaultError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastSendRef = useRef<{ at: number; displayMessage: string } | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const decision = useDecisionConfigController(opts.projectId, setChatVaultError, t);

  useEffect(() => { messagesEndRef.current?.scrollIntoView?.({ behavior: "smooth" }); }, [messages, sessionKey]);
  useSessionVaultHydration(opts.activeSessionId, sessionKey, formatTime);
  useChatReceiptSubscription(opts.projectId, sessionKey, formatTime);

  const handleSelectSdiVariant = (intentId: string, pid: string, variantId: string) =>
    selectSdiClarificationVariant({ sessionKey, intentId, pid, variantId, formatTime, t });
  const handleScrollMessages = (e: React.UIEvent<HTMLDivElement>) =>
    setShowScrollBottom(e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight > SCROLL_BOTTOM_THRESHOLD_PX);
  const scrollToBottom = () => { messagesEndRef.current?.scrollIntoView?.({ behavior: "smooth" }); setShowScrollBottom(false); };
  const handleSend = () =>
    dispatchConversationTurn({ sessionKey, inputValue, conv: opts, lastSendRef, clearInput: () => setInputValue(""), enterpriseLocalOnlyLock: decision.enterpriseLocalOnlyLock, setChatVaultError, activeAbortRef, setIsProcessing, coordinator, t, formatTime, formatNumber });
  const handleStop = () => stopActiveConversationTurn({ activeAbortRef, setIsProcessing, sessionKey, t, formatTime });
  const handleForkFromMessage = (msg: ChatMessage) => forkConversationFromMessage({ projectId: opts.projectId, sourceSessionId: opts.activeSessionId, messageId: msg.id });
  const handleReplaceVaultReceipt = (receiptId: string, nextSecret: string) =>
    replaceChatVaultReceipt({ sessionKey, receiptId, nextSecret, enterpriseLocalOnlyLock: decision.enterpriseLocalOnlyLock });
  const handleRevokeVaultReceipt = (receiptId: string) => revokeChatVaultReceipt(sessionKey, receiptId);
  usePrefillChatPromptListener(setInputValue);

  return { messages, inputValue, setInputValue, showScrollBottom, messagesEndRef, handleScrollMessages, scrollToBottom, handleSend, handleStop, isProcessing, handleSelectSdiVariant, handleForkFromMessage, handleReplaceVaultReceipt, handleRevokeVaultReceipt, ...decision, chatVaultError, setChatVaultError };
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
