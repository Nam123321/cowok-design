// @story 04.4, 11.1
// @implements Wave 2 Mid-Run Follow-Up Queue & Safe-Checkpoint Steer Coordinator
import { useCallback, useEffect, useRef, useState } from "react";
import { apiBotFleet } from "@/api/bot-fleet";
import { sharedChatStore } from "@/features/flow/store/shared-chat-sync";
import { composePromptWithAttachments, sanitizeBotFleetSessionId } from "@/features/flow/utils/agent-chat-actions";
import { createRandomMsgSuffix, type DispatchTurnOverride } from "./agent-chat-conversation-helpers";

export interface QueuedChatTurn {
  id: string;
  sessionKey: string;
  text: string;
  attachmentChips: string[];
  attachmentSnippets?: Record<string, string>;
  createdAtMs: number;
}

function coalesceQueuedTurns(items: QueuedChatTurn[]): DispatchTurnOverride {
  const textParts = items.map((it) => it.text.trim()).filter(Boolean);
  const chipSet = new Set<string>();
  const snippets: Record<string, string> = {};
  for (const it of items) {
    for (const c of it.attachmentChips) chipSet.add(c);
    if (it.attachmentSnippets) {
      Object.assign(snippets, it.attachmentSnippets);
    }
  }
  const chips = Array.from(chipSet);
  return {
    text: textParts.join("\n\n"),
    ...(chips.length > 0 ? { attachmentChips: chips } : {}),
    ...(Object.keys(snippets).length > 0 ? { attachmentSnippets: snippets } : {}),
  };
}

export function useChatTurnQueue(opts: {
  sessionKey: string;
  projectId?: string;
  activeSessionId?: string;
  isProcessing: boolean;
  stoppedManuallyRef: React.MutableRefObject<boolean>;
  setInputValue: (val: string) => void;
  onClearAttachments?: () => void;
  onStopActiveTurn: () => void;
  onDispatchExplicitTurn: (turn: DispatchTurnOverride) => void;
  formatTime: (v: number) => string;
  t: (k: string, f: string) => string;
}) {
  const {
    sessionKey,
    projectId,
    activeSessionId,
    isProcessing,
    stoppedManuallyRef,
    setInputValue,
    onClearAttachments,
    onStopActiveTurn,
    onDispatchExplicitTurn,
    formatTime,
    t,
  } = opts;

  const [queueBySession, setQueueBySession] = useState<Record<string, QueuedChatTurn[]>>({});
  const queuedTurns = queueBySession[sessionKey] ?? [];
  const wasProcessingRef = useRef(isProcessing);
  const safeSid = sanitizeBotFleetSessionId(activeSessionId);

  const enqueueTurn = useCallback(
    (params: { text: string; attachmentChips: string[]; attachmentSnippets?: Record<string, string> }) => {
      if (!params.text.trim() && params.attachmentChips.length === 0) return;
      const now = Date.now();
      const id = `steer-${now}-${createRandomMsgSuffix()}`;
      const nextItem: QueuedChatTurn = {
        id,
        sessionKey,
        text: params.text,
        attachmentChips: [...params.attachmentChips],
        ...(params.attachmentSnippets ? { attachmentSnippets: { ...params.attachmentSnippets } } : {}),
        createdAtMs: now,
      };
      setQueueBySession((prev) => ({
        ...prev,
        [sessionKey]: [...(prev[sessionKey] ?? []), nextItem],
      }));
      setInputValue("");
      onClearAttachments?.();

      const { compiledPrompt } = composePromptWithAttachments(
        params.text,
        params.attachmentChips,
        params.attachmentSnippets,
        t("chat.attachedFallback", "Đính kèm")
      );
      void apiBotFleet
        .enqueueSteer({ sessionId: safeSid, projectId: projectId ?? null, id, text: compiledPrompt })
        .catch(() => {
          /* backend steer optional when running client-only or offline */
        });
    },
    [sessionKey, setInputValue, onClearAttachments, safeSid, projectId, t]
  );

  const removeQueuedTurn = useCallback(
    (id: string) => {
      setQueueBySession((prev) => ({
        ...prev,
        [sessionKey]: (prev[sessionKey] ?? []).filter((it) => it.id !== id),
      }));
      void apiBotFleet.removeSteer({ sessionId: safeSid, projectId: projectId ?? null, id }).catch(() => undefined);
    },
    [sessionKey, safeSid, projectId]
  );

  const editQueuedTurn = useCallback(
    (id: string) => {
      const target = (queueBySession[sessionKey] ?? []).find((it) => it.id === id);
      if (!target) return;
      removeQueuedTurn(id);
      setInputValue(target.text);
      if (typeof document !== "undefined") {
        document.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-textarea"]')?.focus();
      }
    },
    [queueBySession, sessionKey, removeQueuedTurn, setInputValue]
  );

  const runQueuedTurnNow = useCallback(
    (id: string) => {
      const target = (queueBySession[sessionKey] ?? []).find((it) => it.id === id);
      if (!target) return;
      setQueueBySession((prev) => ({
        ...prev,
        [sessionKey]: (prev[sessionKey] ?? []).filter((it) => it.id !== id),
      }));
      void apiBotFleet.removeSteer({ sessionId: safeSid, projectId: projectId ?? null, id }).catch(() => undefined);
      onStopActiveTurn();
      stoppedManuallyRef.current = false;
      onDispatchExplicitTurn({
        text: target.text,
        attachmentChips: target.attachmentChips,
        attachmentSnippets: target.attachmentSnippets,
      });
    },
    [queueBySession, sessionKey, safeSid, projectId, onStopActiveTurn, stoppedManuallyRef, onDispatchExplicitTurn]
  );

  const acknowledgeInjectedSteers = useCallback(
    (steerIds: string[]) => {
      if (!steerIds.length) return;
      const idSet = new Set(steerIds);
      setQueueBySession((prev) => {
        const list = prev[sessionKey] ?? [];
        const matched = list.filter((it) => idSet.has(it.id));
        for (const item of matched) {
          const already = sharedChatStore.getMessages(sessionKey).some((m) => m.id === item.id);
          if (!already) {
            const { displayMessage } = composePromptWithAttachments(
              item.text,
              item.attachmentChips,
              item.attachmentSnippets,
              t("chat.attachedFallback", "Đính kèm")
            );
            sharedChatStore.appendMessage(sessionKey, {
              id: item.id,
              sender: "human",
              text: displayMessage,
              timestamp: formatTime(item.createdAtMs),
              createdAtMs: item.createdAtMs,
            });
          }
        }
        if (matched.length === 0) return prev;
        return {
          ...prev,
          [sessionKey]: list.filter((it) => !idSet.has(it.id)),
        };
      });
    },
    [sessionKey, formatTime, t]
  );

  useEffect(() => {
    const justFinished = wasProcessingRef.current && !isProcessing;
    wasProcessingRef.current = isProcessing;
    if (!justFinished) return;
    if (stoppedManuallyRef.current) {
      stoppedManuallyRef.current = false;
      return;
    }
    const pending = queueBySession[sessionKey] ?? [];
    if (pending.length === 0) return;
    const coalesced = coalesceQueuedTurns(pending);
    setQueueBySession((prev) => ({ ...prev, [sessionKey]: [] }));
    for (const item of pending) {
      void apiBotFleet.removeSteer({ sessionId: safeSid, projectId: projectId ?? null, id: item.id }).catch(() => undefined);
    }
    onDispatchExplicitTurn(coalesced);
  }, [isProcessing, queueBySession, sessionKey, stoppedManuallyRef, safeSid, projectId, onDispatchExplicitTurn]);

  return {
    queuedTurns,
    enqueueTurn,
    removeQueuedTurn,
    editQueuedTurn,
    runQueuedTurnNow,
    acknowledgeInjectedSteers,
  };
}
