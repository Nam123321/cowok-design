// @story 04.4, 04.6
// @implements Pointer-based Canvas Tab Drag & Drop (WKWebView-safe, zero OS '+' cursor, glassmorphic ghost card)
import { shortenFileTagName } from "@/components/workbench/FileMentionPopover";

export interface DraggedCanvasTabPayload {
  fileName: string;
  title: string;
  format: string;
  content: string;
}

export type CanvasTabDropTarget = "chat-composer" | "floating-chat-composer" | null;

export interface CanvasTabDragState {
  active: boolean;
  hoverTarget: CanvasTabDropTarget;
  fileName: string;
  shortLabel: string;
}

export const TAB_DRAG_STATE_EVENT = "cowok:tab-drag-state";
export const ATTACH_DROPPED_TAB_EVENT = "cowok:attach-dropped-canvas-tab";

const DRAG_THRESHOLD_PX = 6;
const GHOST_OFFSET_X = 14;
const GHOST_OFFSET_Y = 14;
const GHOST_Z_INDEX = 9999;
const SHIELD_Z_INDEX = 9990;

let activeDraggedTab: DraggedCanvasTabPayload | null = null;
let lastSuppressedClickAt = 0;

export function getActiveDraggedCanvasTab(): DraggedCanvasTabPayload | null {
  return activeDraggedTab;
}

export function clearActiveDraggedCanvasTab(): void {
  activeDraggedTab = null;
}

export function wasRecentTabDrag(): boolean {
  return Date.now() - lastSuppressedClickAt < 260;
}

export function isCanvasTabDragEvent(dt: DataTransfer | null | undefined): boolean {
  if (activeDraggedTab) return true;
  if (!dt?.types) return false;
  return Array.from(dt.types).includes("application/x-cowok-canvas-tab");
}

export function extractDroppedCanvasTab(
  dt: DataTransfer | null | undefined
): DraggedCanvasTabPayload | null {
  const raw = dt?.getData("application/x-cowok-canvas-tab") ?? "";
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<DraggedCanvasTabPayload>;
      if (parsed.fileName) {
        return {
          fileName: parsed.fileName,
          title: parsed.title || parsed.fileName,
          format: parsed.format || "code",
          content: parsed.content ?? "",
        };
      }
    } catch {
      // Fallback to activeDraggedTab below
    }
  }
  return activeDraggedTab;
}

function emitDragState(state: CanvasTabDragState): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<CanvasTabDragState>(TAB_DRAG_STATE_EVENT, { detail: state }));
}

function detectDropTargetAtPoint(clientX: number, clientY: number): CanvasTabDropTarget {
  if (typeof document === "undefined") return null;
  const floatingEl = document.querySelector<HTMLElement>('[data-testid="contextual-node-floating-chat"]');
  if (floatingEl) {
    const r = floatingEl.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return "floating-chat-composer";
    }
  }
  const leftPanelEl = document.querySelector<HTMLElement>(".workbench-chat-panel");
  if (leftPanelEl) {
    const r = leftPanelEl.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return "chat-composer";
    }
  }
  return null;
}

function createGhostElement(shortLabel: string, extBadge: string): HTMLDivElement {
  const ghost = document.createElement("div");
  ghost.setAttribute("data-testid", "canvas-tab-drag-ghost");
  Object.assign(ghost.style, {
    position: "fixed",
    left: "0px",
    top: "0px",
    zIndex: String(GHOST_Z_INDEX),
    pointerEvents: "none",
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    padding: "7px 11px",
    borderRadius: "var(--radius-sm, 8px)",
    backgroundColor: "var(--bg-elevated, #FCFBF8)",
    border: "1.5px solid var(--border-default, #D6D1C7)",
    boxShadow: "0 14px 32px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.08)",
    color: "var(--text-primary, #12161F)",
    fontFamily: "var(--font-sans, system-ui, sans-serif)",
    fontSize: "12px",
    fontWeight: "600",
    whiteSpace: "nowrap",
    transition: "border-color 120ms ease, background-color 120ms ease, box-shadow 120ms ease",
    willChange: "transform",
  });

  const dot = document.createElement("span");
  Object.assign(dot.style, {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    backgroundColor: "var(--action-primary, #081E3A)",
    flexShrink: "0",
  });

  const labelEl = document.createElement("span");
  labelEl.textContent = shortLabel;
  Object.assign(labelEl.style, {
    fontFamily: "var(--font-mono, monospace)",
    fontSize: "11.5px",
  });

  const badgeEl = document.createElement("span");
  badgeEl.setAttribute("data-role", "badge");
  badgeEl.textContent = extBadge;
  Object.assign(badgeEl.style, {
    fontSize: "10px",
    fontWeight: "600",
    padding: "1px 6px",
    borderRadius: "999px",
    backgroundColor: "var(--bg-subtle, #EFECE6)",
    color: "var(--text-secondary, #4B5565)",
    border: "1px solid var(--border-subtle, #E5E0D8)",
  });

  ghost.appendChild(dot);
  ghost.appendChild(labelEl);
  ghost.appendChild(badgeEl);
  document.body.appendChild(ghost);
  return ghost;
}

function updateGhostStyle(
  ghost: HTMLDivElement,
  clientX: number,
  clientY: number,
  hoverTarget: CanvasTabDropTarget,
  extBadge: string
): void {
  const isOver = hoverTarget !== null;
  const x = clientX + GHOST_OFFSET_X;
  const y = clientY + GHOST_OFFSET_Y;
  ghost.style.transform = isOver
    ? `translate3d(${x}px, ${y}px, 0) scale(1.06) rotate(0deg)`
    : `translate3d(${x}px, ${y}px, 0) scale(1.02) rotate(-1.6deg)`;
  ghost.style.borderColor = isOver
    ? "var(--action-primary, #081E3A)"
    : "var(--border-default, #D6D1C7)";
  ghost.style.backgroundColor = isOver
    ? "var(--bg-selected, #EAF1FF)"
    : "var(--bg-elevated, #FCFBF8)";
  ghost.style.boxShadow = isOver
    ? "0 16px 36px rgba(75, 127, 255, 0.24), 0 0 0 3px var(--focus-ring, rgba(75, 127, 255, 0.22))"
    : "0 14px 32px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.08)";
  const badgeEl = ghost.querySelector<HTMLElement>('[data-role="badge"]');
  if (badgeEl) {
    badgeEl.textContent = isOver ? "✓ Drop" : extBadge;
    badgeEl.style.backgroundColor = isOver
      ? "var(--action-primary, #081E3A)"
      : "var(--bg-subtle, #EFECE6)";
    badgeEl.style.color = isOver
      ? "var(--action-primary-fg, #F8FAFC)"
      : "var(--text-secondary, #4B5565)";
    badgeEl.style.borderColor = isOver
      ? "var(--action-primary, #081E3A)"
      : "var(--border-subtle, #E5E0D8)";
  }
}

function createIframeShield(): HTMLDivElement {
  const shield = document.createElement("div");
  shield.setAttribute("data-testid", "canvas-tab-drag-shield");
  Object.assign(shield.style, {
    position: "fixed",
    inset: "0",
    zIndex: String(SHIELD_Z_INDEX),
    cursor: "grabbing",
    backgroundColor: "transparent",
  });
  document.body.appendChild(shield);
  return shield;
}

export function startCanvasTabPointerDrag(
  startEvent: React.PointerEvent<HTMLElement>,
  payload: DraggedCanvasTabPayload
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (startEvent.button !== 0) return;
  if ((startEvent.target as HTMLElement | null)?.closest("button")) return;

  const startX = startEvent.clientX;
  const startY = startEvent.clientY;
  const shortLabel = shortenFileTagName(payload.fileName);
  const extMatch = /\.([a-z0-9]{1,6})$/i.exec(payload.fileName);
  const extBadge = extMatch ? `.${extMatch[1]!.toLowerCase()}` : payload.format;

  let dragging = false;
  let ghost: HTMLDivElement | null = null;
  let shield: HTMLDivElement | null = null;
  let currentHover: CanvasTabDropTarget = null;
  const prevUserSelect = document.body.style.userSelect;

  const cleanup = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", onCancel);
    if (ghost?.parentNode) ghost.parentNode.removeChild(ghost);
    if (shield?.parentNode) shield.parentNode.removeChild(shield);
    ghost = null;
    shield = null;
    document.body.style.userSelect = prevUserSelect;
    activeDraggedTab = null;
    if (dragging) {
      emitDragState({ active: false, hoverTarget: null, fileName: "", shortLabel: "" });
    }
  };

  const onMove = (ev: PointerEvent) => {
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      dragging = true;
      activeDraggedTab = payload;
      document.body.style.userSelect = "none";
      shield = createIframeShield();
      ghost = createGhostElement(shortLabel, extBadge);
    }
    const nextHover = detectDropTargetAtPoint(ev.clientX, ev.clientY);
    if (ghost) updateGhostStyle(ghost, ev.clientX, ev.clientY, nextHover, extBadge);
    if (nextHover !== currentHover || !currentHover) {
      currentHover = nextHover;
      emitDragState({
        active: true,
        hoverTarget: currentHover,
        fileName: payload.fileName,
        shortLabel,
      });
    }
  };

  const onUp = (ev: PointerEvent) => {
    const target = dragging ? detectDropTargetAtPoint(ev.clientX, ev.clientY) : null;
    const wasDragging = dragging;
    cleanup();
    if (wasDragging) {
      lastSuppressedClickAt = Date.now();
      if (target) {
        window.dispatchEvent(
          new CustomEvent(ATTACH_DROPPED_TAB_EVENT, {
            detail: { targetPrefix: target, fileName: payload.fileName, content: payload.content },
          })
        );
      }
    }
  };

  const onCancel = () => cleanup();
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      cleanup();
    }
  };

  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", onCancel);
}
