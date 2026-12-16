// @story 04.1
import { useState, useCallback, useEffect, useRef } from "react";
import {
  CHAT_DEFAULT_WIDTH,
  CHAT_COLLAPSED_RAIL_WIDTH,
  CHAT_MIN_WIDTH,
  CHAT_MAX_WIDTH,
} from "../constants";

function clampChatWidth(rawWidth: number): number {
  return Math.max(CHAT_MIN_WIDTH, Math.min(CHAT_MAX_WIDTH, Math.round(rawWidth)));
}

function applyDirectChatPanelWidth(widthPx: number): boolean {
  if (typeof document === "undefined") return false;
  const panelEl = document.querySelector<HTMLElement>(".workbench-chat-panel");
  if (!panelEl) return false;
  panelEl.style.width = `${widthPx}px`;
  return true;
}

function cancelSplitterRaf(rafIdRef: React.MutableRefObject<number | null>): void {
  if (rafIdRef.current !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
    window.cancelAnimationFrame(rafIdRef.current);
    rafIdRef.current = null;
  }
}

function useSplitterDragEffect(opts: {
  isDraggingSplitter: boolean;
  dragStartXRef: React.MutableRefObject<number>;
  dragStartWidthRef: React.MutableRefObject<number>;
  pendingWidthRef: React.MutableRefObject<number>;
  rafIdRef: React.MutableRefObject<number | null>;
  setExpandedWidth: (w: number) => void;
  setIsDraggingSplitter: (v: boolean) => void;
}): void {
  const { isDraggingSplitter, dragStartXRef, dragStartWidthRef, pendingWidthRef, rafIdRef, setExpandedWidth, setIsDraggingSplitter } = opts;
  useEffect(() => {
    if (!isDraggingSplitter) return undefined;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const flushWidthToDom = () => {
      rafIdRef.current = null;
      if (!applyDirectChatPanelWidth(pendingWidthRef.current)) setExpandedWidth(pendingWidthRef.current);
    };
    const handleMouseMove = (e: MouseEvent) => {
      pendingWidthRef.current = clampChatWidth(dragStartWidthRef.current + (e.clientX - dragStartXRef.current));
      if (rafIdRef.current !== null) return;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") rafIdRef.current = window.requestAnimationFrame(flushWidthToDom);
      else flushWidthToDom();
    };
    const finishDrag = () => {
      cancelSplitterRaf(rafIdRef);
      setExpandedWidth(pendingWidthRef.current);
      setIsDraggingSplitter(false);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", finishDrag);
    window.addEventListener("blur", finishDrag);
    return () => {
      cancelSplitterRaf(rafIdRef);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", finishDrag);
      window.removeEventListener("blur", finishDrag);
    };
  }, [isDraggingSplitter, dragStartXRef, dragStartWidthRef, pendingWidthRef, rafIdRef, setExpandedWidth, setIsDraggingSplitter]);
}

export function useWorkbenchSplitter(
  initialWidth: number = CHAT_DEFAULT_WIDTH,
  initialCollapsed: boolean = false
) {
  const [expandedWidth, setExpandedWidth] = useState(() => clampChatWidth(initialWidth));
  const [isChatShortened, setIsChatShortened] = useState(initialCollapsed);
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);

  const dragStartXRef = useRef(0);
  const dragStartWidthRef = useRef(clampChatWidth(initialWidth));
  const pendingWidthRef = useRef(clampChatWidth(initialWidth));
  const rafIdRef = useRef<number | null>(null);
  const chatWidth = isChatShortened ? CHAT_COLLAPSED_RAIL_WIDTH : expandedWidth;

  const handleToggleShortenChat = useCallback(() => setIsChatShortened((prev) => !prev), []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onEnsureChatOpen = () => setIsChatShortened(false);
    window.addEventListener("cowok:ensure-chat-open", onEnsureChatOpen);
    return () => window.removeEventListener("cowok:ensure-chat-open", onEnsureChatOpen);
  }, []);

  const handleSplitterMouseDown = useCallback((e: React.MouseEvent) => {
    if (isChatShortened) return;
    e.preventDefault();
    dragStartXRef.current = e.clientX;
    dragStartWidthRef.current = expandedWidth;
    pendingWidthRef.current = expandedWidth;
    setIsDraggingSplitter(true);
  }, [expandedWidth, isChatShortened]);

  useSplitterDragEffect({ isDraggingSplitter, dragStartXRef, dragStartWidthRef, pendingWidthRef, rafIdRef, setExpandedWidth, setIsDraggingSplitter });

  return { chatWidth, isChatShortened, isDraggingSplitter, handleToggleShortenChat, handleSplitterMouseDown };
}
