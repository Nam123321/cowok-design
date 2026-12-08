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
    if (!isDraggingInternalSplit) return;
    const handleMove = (e: MouseEvent) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * PERCENT_MULTIPLIER;
      setLeftPanePercent(Math.max(MIN_LEFT_PANE_PCT, Math.min(MAX_LEFT_PANE_PCT, Math.round(pct))));
    };
    const handleUp = () => setIsDraggingInternalSplit(false);
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [isDraggingInternalSplit, setIsDraggingInternalSplit, splitContainerRef, setLeftPanePercent]);
}
