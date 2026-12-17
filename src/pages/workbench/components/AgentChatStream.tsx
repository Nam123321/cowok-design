// @story 04.1, 04.4
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChatStreamItem, type ChatMessage } from "@/components/workbench/ChatPrimitivesBridge";
import type { ProseNodeLinkTarget } from "@/components/workbench/ChatMessageProse";
import type { ChatBookmarkEntry } from "../hooks/useChatBookmarks";
import { ChatBookmarkDock } from "./ChatBookmarkDock";
import { ChatLiveActivityBlock, type LiveStreamState } from "./ChatLiveActivityBlock";

const DOCK_AUTO_HIDE_DELAY_MS = 900;
const PROGRAMMATIC_SCROLL_GRACE_MS = 200;
const STREAM_OVERFLOW_TOLERANCE_PX = 8;

export { ChatStreamItem, type ChatMessage };

interface AgentChatStreamProps {
  messages: ChatMessage[];
  projectId?: string;
  availableNodes?: ReadonlyArray<ProseNodeLinkTarget>;
  onFocusNode?: (nodeId: string) => void;
  liveStream?: LiveStreamState | null;
  showScrollBottom: boolean;
  onScrollMessages: (e: React.UIEvent<HTMLDivElement>) => void;
  onScrollToBottom: () => void;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  onSelectSdiVariant?: (intentId: string, projectId: string, variantId: string) => void;
  onForkFromMessage?: (msg: ChatMessage) => void;
  onReplaceVaultReceipt?: (receiptId: string, newSecret: string) => Promise<void>;
  onRevokeVaultReceipt?: (receiptId: string) => Promise<void>;
  bookmarkedIds?: ReadonlySet<string>;
  orderedBookmarks?: readonly ChatBookmarkEntry[];
  activeBookmarkId?: string | null;
  highlightedMessageId?: string | null;
  onToggleBookmark?: (messageId: string) => void;
  onRecallMessage?: (msg: ChatMessage) => void;
  onRemoveBookmark?: (messageId: string) => void;
  onClearAllBookmarks?: () => void;
  onJumpToBookmark?: (messageId: string, streamEl?: HTMLDivElement | null) => void;
  onJumpPrevBookmark?: (streamEl?: HTMLDivElement | null) => void;
  onJumpNextBookmark?: (streamEl?: HTMLDivElement | null) => void;
}

const STREAM_WRAPPER_STYLE: React.CSSProperties = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
};

const STREAM_CONTAINER_STYLE: React.CSSProperties = {
  flex: 1, minHeight: 0, overflowY: "auto", padding: "14px 14px", display: "flex", flexDirection: "column",
  gap: "14px", backgroundColor: "var(--bg-canvas)", position: "relative",
};

export const AgentChatStream: React.FC<AgentChatStreamProps> = ({
  messages,
  projectId,
  availableNodes,
  onFocusNode,
  liveStream,
  showScrollBottom,
  onScrollMessages,
  onScrollToBottom,
  messagesEndRef,
  onSelectSdiVariant,
  onForkFromMessage,
  onReplaceVaultReceipt,
  onRevokeVaultReceipt,
  bookmarkedIds,
  orderedBookmarks,
  activeBookmarkId,
  highlightedMessageId,
  onToggleBookmark,
  onRecallMessage,
  onRemoveBookmark,
  onClearAllBookmarks,
  onJumpToBookmark,
  onJumpPrevBookmark,
  onJumpNextBookmark,
}) => {
  const streamContainerRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const [scrollActive, setScrollActive] = useState(false);
  const [dockPinnedOpen, setDockPinnedOpen] = useState(false);
  const wasDockInteractingRef = useRef(false);

  const revealFloatingDockTemporarily = useCallback(() => {
    setScrollActive(true);
    if (hideTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(hideTimerRef.current);
    }
    if (typeof window !== "undefined") {
      hideTimerRef.current = window.setTimeout(() => {
        setScrollActive(false);
        hideTimerRef.current = null;
      }, DOCK_AUTO_HIDE_DELAY_MS);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  const handleStreamScroll = (e: React.UIEvent<HTMLDivElement>) => {
    onScrollMessages(e);
    const progAt = Number(e.currentTarget.dataset.programmaticScrollAt || "0");
    if (Date.now() - progAt > PROGRAMMATIC_SCROLL_GRACE_MS) {
      revealFloatingDockTemporarily();
    }
  };

  const handleUserScrollGesture = (e: React.UIEvent<HTMLDivElement>) => {
    const hasOverflow = e.currentTarget.scrollHeight > e.currentTarget.clientHeight + STREAM_OVERFLOW_TOLERANCE_PX;
    if (hasOverflow || (orderedBookmarks?.length ?? 0) > 0) {
      revealFloatingDockTemporarily();
    }
  };

  const handleToggleBookmarkWithReveal = onToggleBookmark
    ? (messageId: string) => {
        onToggleBookmark(messageId);
        revealFloatingDockTemporarily();
      }
    : undefined;

  const handleDockInteractionChange = useCallback(
    (interacting: boolean) => {
      const wasInteracting = wasDockInteractingRef.current;
      wasDockInteractingRef.current = interacting;
      setDockPinnedOpen(interacting);
      if (interacting) {
        if (hideTimerRef.current !== null && typeof window !== "undefined") {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
      } else if (wasInteracting) {
        revealFloatingDockTemporarily();
      }
    },
    [revealFloatingDockTemporarily]
  );

  return (
    <div style={STREAM_WRAPPER_STYLE}>
      <div
        ref={streamContainerRef}
        onScroll={handleStreamScroll}
        onWheel={handleUserScrollGesture}
        onTouchMove={handleUserScrollGesture}
        className="chat-message-stream"
        data-testid="chat-message-stream"
        style={STREAM_CONTAINER_STYLE}
      >
        {messages.map((msg) => (
          <ChatStreamItem
            key={msg.id}
            msg={msg}
            projectId={projectId}
            availableNodes={availableNodes}
            onFocusNode={onFocusNode}
            isBookmarked={Boolean(bookmarkedIds?.has(msg.id))}
            isBookmarkHighlighted={highlightedMessageId === msg.id}
            onToggleBookmark={handleToggleBookmarkWithReveal}
            onRecallMessage={onRecallMessage}
            onSelectSdiVariant={onSelectSdiVariant}
            onForkFromMessage={onForkFromMessage}
            onReplaceVaultReceipt={onReplaceVaultReceipt}
            onRevokeVaultReceipt={onRevokeVaultReceipt}
          />
        ))}
        <ChatLiveActivityBlock liveStream={liveStream} />
        <div ref={messagesEndRef} />
      </div>
      <ChatBookmarkDock
        visible={scrollActive || dockPinnedOpen}
        onInteractionChange={handleDockInteractionChange}
        showScrollBottom={showScrollBottom}
        onScrollToBottom={onScrollToBottom}
        bookmarks={orderedBookmarks}
        activeBookmarkId={activeBookmarkId}
        onJumpToBookmark={(id) => onJumpToBookmark?.(id, streamContainerRef.current)}
        onJumpPrevBookmark={() => onJumpPrevBookmark?.(streamContainerRef.current)}
        onJumpNextBookmark={() => onJumpNextBookmark?.(streamContainerRef.current)}
        onRemoveBookmark={onRemoveBookmark}
        onClearAllBookmarks={onClearAllBookmarks}
      />
    </div>
  );
};
