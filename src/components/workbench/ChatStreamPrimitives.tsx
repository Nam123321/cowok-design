// @story 04.4, 18.2
// @implements Thin Strangler-Fig facade preserving ChatStreamPrimitives exports
import React from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { formatRelativeChatTime } from "@/utils/formatRelativeChatTime";
import type { ProseNodeLinkTarget } from "./ChatMessageProse";
import { AgentMessageItem } from "./chat-stream/AgentMessageItem";
import { HumanMessageItem } from "./chat-stream/HumanMessageItem";
import type { ReactTraceStep } from "@/lib/validations/chat-vault";
import {
  AVAILABLE_CHAT_MODELS,
  buildMessageBookmarkStyle,
  shouldShowDesignSystemCta,
  type ChatMessage,
  type SdiClarificationCardData,
} from "./chat-stream/chatStreamTypes";

export {
  AVAILABLE_CHAT_MODELS,
  shouldShowDesignSystemCta,
  type ChatMessage,
  type SdiClarificationCardData,
};

export interface ReactRoundGroup {
  round: number;
  steps: ReactTraceStep[];
  parallelCount: number;
  durationMs: number;
}

/** Groups sequential ReAct trace steps into display rounds for parallel batch badges (SIM-19.2-03). */
export function groupReactTraceByRound(steps: ReadonlyArray<ReactTraceStep>): ReactRoundGroup[] {
  const groups: ReactRoundGroup[] = [];
  let current: ReactRoundGroup | null = null;

  for (const step of steps) {
    if (current === null || (step.phase === "thought" && current.steps.some((s) => s.phase === "action" || s.phase === "observation"))) {
      current = {
        round: groups.length + 1,
        steps: [step],
        parallelCount: step.phase === "action" ? 1 : 0,
        durationMs: step.durationMs,
      };
      groups.push(current);
      continue;
    }
    current.steps.push(step);
    if (step.phase === "action") {
      current.parallelCount += 1;
    }
    current.durationMs += step.durationMs;
  }

  return groups;
}

export const ReactRoundGroupBadge: React.FC<{ group: ReactRoundGroup }> = ({ group }) => {
  const { t } = useTranslation();
  const isParallel = group.parallelCount > 1;
  const label = isParallel
    ? `R${group.round} · ${group.parallelCount}× ${t("chat.jitPermission.parallelRound", "parallel")} · ${group.durationMs}ms`
    : `R${group.round} · ${group.steps.length} ${t("chat.jitPermission.roundSteps", "steps")} · ${group.durationMs}ms`;
  return (
    <span
      data-testid={`react-round-badge-${group.round}`}
      data-parallel={isParallel ? "true" : "false"}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        padding: "2px 7px",
        borderRadius: "var(--radius-pill)",
        border: `1px solid ${isParallel ? "var(--border-focus)" : "var(--border-subtle)"}`,
        backgroundColor: isParallel ? "var(--bg-selected)" : "var(--bg-subtle)",
        color: isParallel ? "var(--action-primary)" : "var(--text-secondary)",
        fontFamily: "var(--font-mono)",
        fontSize: "10px",
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </span>
  );
};

export interface ChatStreamItemProps {
  msg: ChatMessage;
  projectId?: string;
  availableNodes?: ReadonlyArray<ProseNodeLinkTarget>;
  onFocusNode?: (nodeId: string) => void;
  isBookmarked?: boolean;
  isBookmarkHighlighted?: boolean;
  onToggleBookmark?: (messageId: string) => void;
  onRecallMessage?: (msg: ChatMessage) => void;
  /** @deprecated Clarification choices are rendered interactively in the composer tray. */
  onSelectSdiVariant?: (intentId: string, projectId: string, variantId: string) => void;
  onForkFromMessage?: (msg: ChatMessage) => void;
  onReplaceVaultReceipt?: (receiptId: string, newSecret: string) => Promise<void>;
  onRevokeVaultReceipt?: (receiptId: string) => Promise<void>;
}

export const ChatStreamItem: React.FC<ChatStreamItemProps> = ({
  msg,
  projectId,
  availableNodes,
  onFocusNode,
  isBookmarked = false,
  isBookmarkHighlighted = false,
  onToggleBookmark,
  onRecallMessage,
  onForkFromMessage,
  onReplaceVaultReceipt,
  onRevokeVaultReceipt,
}) => {
  const { t, locale } = useTranslation();
  const displayTime = formatRelativeChatTime(msg.createdAtMs, msg.timestamp, locale, t);
  const bookmarkStyle = buildMessageBookmarkStyle(isBookmarked, isBookmarkHighlighted);
  if (msg.sender === "human") {
    return (
      <HumanMessageItem
        msg={msg}
        projectId={projectId}
        displayTime={displayTime}
        isBookmarked={isBookmarked}
        bookmarkStyle={bookmarkStyle}
        onToggleBookmark={onToggleBookmark}
        onRecallMessage={onRecallMessage}
        onForkFromMessage={onForkFromMessage}
        onReplaceVaultReceipt={onReplaceVaultReceipt}
        onRevokeVaultReceipt={onRevokeVaultReceipt}
      />
    );
  }
  return (
    <AgentMessageItem
      msg={msg}
      displayTime={displayTime}
      availableNodes={availableNodes}
      onFocusNode={onFocusNode}
      isBookmarked={isBookmarked}
      bookmarkStyle={bookmarkStyle}
      onToggleBookmark={onToggleBookmark}
      onForkFromMessage={onForkFromMessage}
      onReplaceVaultReceipt={onReplaceVaultReceipt}
      onRevokeVaultReceipt={onRevokeVaultReceipt}
    />
  );
};
