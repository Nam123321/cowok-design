// @story 04.4
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatMessage } from "@/components/workbench/ChatPrimitivesBridge";

const BOOKMARK_STORAGE_KEY = "cowok.chatBookmarks.v1";
const HIGHLIGHT_DURATION_MS = 1400;
const SNIPPET_MAX_LEN = 72;

export interface ChatBookmarkEntry {
  messageId: string;
  sender: "human" | "agent";
  snippet: string;
  timestamp: string;
  messageIndex: number;
}

type BookmarkStoreMap = Record<string, string[]>;

function readBookmarkStore(): BookmarkStoreMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BOOKMARK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as BookmarkStoreMap;
  } catch {
    return {};
  }
}

function writeBookmarkStore(store: BookmarkStoreMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BOOKMARK_STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* ignore storage quota or privacy-mode failures */
  }
}

function buildSnippet(rawText: string): string {
  const singleLine = rawText.replace(/\s+/g, " ").trim();
  if (singleLine.length <= SNIPPET_MAX_LEN) return singleLine;
  return `${singleLine.slice(0, SNIPPET_MAX_LEN - 1)}…`;
}

function findMessageDomElement(messageId: string, streamEl?: HTMLDivElement | null): HTMLElement | null {
  const root: ParentNode | null = streamEl ?? (typeof document !== "undefined" ? document : null);
  if (!root) return null;
  const candidates = root.querySelectorAll<HTMLElement>("[data-chat-msg-id]");
  for (const el of candidates) {
    if (el.getAttribute("data-chat-msg-id") === messageId) return el;
  }
  return null;
}

function findNearestBookmarkAbove(
  bookmarks: readonly ChatBookmarkEntry[],
  streamEl?: HTMLDivElement | null
): number {
  if (bookmarks.length === 0) return -1;
  if (!streamEl || streamEl.clientHeight <= 0) return bookmarks.length - 1;
  const threshold = streamEl.scrollTop + streamEl.clientHeight * 0.45;
  for (let i = bookmarks.length - 1; i >= 0; i -= 1) {
    const el = findMessageDomElement(bookmarks[i]!.messageId, streamEl);
    if (el && el.offsetTop < threshold) return i;
  }
  return bookmarks.length - 1;
}

export function useChatBookmarks(sessionKey: string, messages: readonly ChatMessage[]) {
  const [storeMap, setStoreMap] = useState<BookmarkStoreMap>(() => readBookmarkStore());
  const [activeBookmarkId, setActiveBookmarkId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setActiveBookmarkId(null);
    setHighlightedMessageId(null);
  }, [sessionKey]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const sessionIds = storeMap[sessionKey] ?? [];
  const bookmarkedIds = useMemo<ReadonlySet<string>>(() => new Set(sessionIds), [sessionIds]);

  const orderedBookmarks = useMemo<ChatBookmarkEntry[]>(() => {
    const entries: ChatBookmarkEntry[] = [];
    messages.forEach((msg, messageIndex) => {
      if (!bookmarkedIds.has(msg.id)) return;
      entries.push({
        messageId: msg.id,
        sender: msg.sender,
        snippet: buildSnippet(msg.text),
        timestamp: msg.timestamp,
        messageIndex,
      });
    });
    return entries;
  }, [bookmarkedIds, messages]);

  const updateSessionIds = useCallback(
    (updater: (prev: string[]) => string[]) => {
      setStoreMap((prev) => {
        const cur = prev[sessionKey] ?? [];
        const nextIds = updater(cur);
        const nextStore: BookmarkStoreMap = { ...prev };
        if (nextIds.length === 0) delete nextStore[sessionKey];
        else nextStore[sessionKey] = nextIds;
        writeBookmarkStore(nextStore);
        return nextStore;
      });
    },
    [sessionKey]
  );

  const toggleBookmark = useCallback(
    (messageId: string) => {
      updateSessionIds((prev) =>
        prev.includes(messageId) ? prev.filter((id) => id !== messageId) : [...prev, messageId]
      );
      setActiveBookmarkId((cur) => (cur === messageId ? null : cur));
    },
    [updateSessionIds]
  );

  const removeBookmark = useCallback(
    (messageId: string) => {
      updateSessionIds((prev) => prev.filter((id) => id !== messageId));
      setActiveBookmarkId((cur) => (cur === messageId ? null : cur));
    },
    [updateSessionIds]
  );

  const clearAllBookmarks = useCallback(() => {
    updateSessionIds(() => []);
    setActiveBookmarkId(null);
    setHighlightedMessageId(null);
  }, [updateSessionIds]);

  const jumpToBookmark = useCallback((messageId: string, streamEl?: HTMLDivElement | null) => {
    const targetEl = findMessageDomElement(messageId, streamEl);
    targetEl?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setActiveBookmarkId(messageId);
    setHighlightedMessageId(messageId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMessageId((cur) => (cur === messageId ? null : cur));
    }, HIGHLIGHT_DURATION_MS);
  }, []);

  const jumpPrevBookmark = useCallback(
    (streamEl?: HTMLDivElement | null) => {
      if (orderedBookmarks.length === 0) return;
      const curIdx = activeBookmarkId
        ? orderedBookmarks.findIndex((b) => b.messageId === activeBookmarkId)
        : -1;
      const targetIdx =
        curIdx >= 0
          ? (curIdx - 1 + orderedBookmarks.length) % orderedBookmarks.length
          : findNearestBookmarkAbove(orderedBookmarks, streamEl);
      const target = orderedBookmarks[targetIdx];
      if (target) jumpToBookmark(target.messageId, streamEl);
    },
    [activeBookmarkId, jumpToBookmark, orderedBookmarks]
  );

  const jumpNextBookmark = useCallback(
    (streamEl?: HTMLDivElement | null) => {
      if (orderedBookmarks.length === 0) return;
      const curIdx = activeBookmarkId
        ? orderedBookmarks.findIndex((b) => b.messageId === activeBookmarkId)
        : -1;
      const targetIdx = curIdx >= 0 ? (curIdx + 1) % orderedBookmarks.length : 0;
      const target = orderedBookmarks[targetIdx];
      if (target) jumpToBookmark(target.messageId, streamEl);
    },
    [activeBookmarkId, jumpToBookmark, orderedBookmarks]
  );

  return {
    bookmarkedIds,
    orderedBookmarks,
    activeBookmarkId,
    highlightedMessageId,
    toggleBookmark,
    removeBookmark,
    clearAllBookmarks,
    jumpToBookmark,
    jumpPrevBookmark,
    jumpNextBookmark,
  };
}
