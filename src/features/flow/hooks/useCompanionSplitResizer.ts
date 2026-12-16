// @story-04.1, 04.5
// @implements AC-01, AC-03
import React, { useEffect } from "react";

export const DEFAULT_LEFT_PANE_PCT = 38;
export const MIN_LEFT_PANE_PCT = 26;
export const MAX_LEFT_PANE_PCT = 72;
export const PERCENT_MULTIPLIER = 100;

export function useInternalSplitResizer(
  isDraggingInternalSplit: boolean,
  setIsDraggingInternalSplit: React.Dispatch<React.SetStateAction<boolean>>,
  splitContainerRef: React.RefObject<HTMLDivElement | null>,
  setLeftPanePercent: React.Dispatch<React.SetStateAction<number>>
) {
  useEffect(() => {
    if (!isDraggingInternalSplit) return undefined;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let cachedRect = splitContainerRef.current?.getBoundingClientRect() ?? null;
    let rafId: number | null = null;
    let latestClientX = 0;

    const applyPercent = () => {
      rafId = null;
      if (!cachedRect || cachedRect.width <= 0) {
        cachedRect = splitContainerRef.current?.getBoundingClientRect() ?? null;
      }
      if (!cachedRect || cachedRect.width <= 0) return;
      const pct = ((latestClientX - cachedRect.left) / cachedRect.width) * PERCENT_MULTIPLIER;
      const clamped = Math.max(MIN_LEFT_PANE_PCT, Math.min(MAX_LEFT_PANE_PCT, Math.round(pct)));
      setLeftPanePercent((prev) => (prev === clamped ? prev : clamped));
    };

    const handleMove = (e: MouseEvent) => {
      latestClientX = e.clientX;
      if (rafId !== null) return;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(applyPercent);
      } else {
        applyPercent();
      }
    };

    const handleStop = () => {
      if (rafId !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      setIsDraggingInternalSplit(false);
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleStop);
    window.addEventListener("blur", handleStop);
    return () => {
      if (rafId !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleStop);
      window.removeEventListener("blur", handleStop);
    };
  }, [isDraggingInternalSplit, setIsDraggingInternalSplit, splitContainerRef, setLeftPanePercent]);
}
