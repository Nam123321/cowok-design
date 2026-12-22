// @story 04.1
// @implements AC-03
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DeliverableCapsuleDto } from "../../../lib/validations/deliverables";
import type { SpecItemWithDrift } from "../../../lib/validations/harness-daemon";
import type { CanvasTabItem } from "./CompanionCanvasTab";
import {
  clearActiveDraggedCanvasTab,
  extractDroppedCanvasTab,
  getActiveDraggedCanvasTab,
  isCanvasTabDragEvent,
  startCanvasTabPointerDrag,
  wasRecentTabDrag,
  type DraggedCanvasTabPayload,
} from "../utils/canvas-tab-pointer-drag";

const ICON_SIZE_SM = 12;
const ICON_SIZE_MD = 13;
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_MEDIUM = 500;
const POPOVER_Z_INDEX = 10050;
const POPOVER_MARGIN_PX = 12;
const POPOVER_MAX_WIDTH = 340;
const POPOVER_MIN_WIDTH = 230;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NEW_TAB_MENU_ITEMS: Array<{
  kind: "app-flow" | "slide-deck" | "md" | "code";
  icon: string;
  labelKey: string;
  defaultLabel: string;
  hintKey: string;
  defaultHint: string;
  badge: string;
}> = [
  {
    kind: "app-flow",
    icon: "workflow",
    labelKey: "canvas.newTabAppFlow",
    defaultLabel: "Tạo không gian App / Web",
    hintKey: "canvas.newTabAppFlowHint",
    defaultHint: "Mở bảng luồng màn hình (Userflow + Live HTML)",
    badge: ".html",
  },
  {
    kind: "slide-deck",
    icon: "layers",
    labelKey: "canvas.newTabSlideDeck",
    defaultLabel: "Tạo bộ Slide 16:9",
    hintKey: "canvas.newTabSlideDeckHint",
    defaultHint: "Trình biên tập Slide Deck & xuất bản",
    badge: "16:9",
  },
  {
    kind: "md",
    icon: "wiki",
    labelKey: "canvas.newTabMarkdown",
    defaultLabel: "Tạo ghi chú / đặc tả Markdown",
    hintKey: "canvas.newTabMarkdownHint",
    defaultHint: "Soạn thảo & bôi đen @[Quote] gửi Agent",
    badge: ".md",
  },
  {
    kind: "code",
    icon: "code",
    labelKey: "canvas.newTabCode",
    defaultLabel: "Mở tệp Mã nguồn / Tokens",
    hintKey: "canvas.newTabCodeHint",
    defaultHint: "Xem mã React / CSS Tokens của màn hình",
    badge: ".tsx",
  },
];

const TAB_BAR_STYLE: React.CSSProperties = {
  height: "36px",
  minHeight: "36px",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  borderBottom: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  padding: "0 0 0 8px",
  boxSizing: "border-box",
};

const FROZEN_ACTIONS_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
  padding: "0 8px",
  height: "100%",
  borderLeft: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  flexShrink: 0,
  position: "relative",
};

export const CANVAS_TAB_DRAG_MIME = "application/x-cowok-canvas-tab";
const TAB_MAX_WIDTH_PX = 180;

export {
  clearActiveDraggedCanvasTab,
  extractDroppedCanvasTab,
  getActiveDraggedCanvasTab,
  isCanvasTabDragEvent,
  type DraggedCanvasTabPayload,
};

const buildTabPillStyle = (isActive: boolean): React.CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  height: "28px",
  maxWidth: `${TAB_MAX_WIDTH_PX}px`,
  minWidth: 0,
  overflow: "hidden",
  flexShrink: 0,
  padding: "0 10px",
  borderRadius: "6px 6px 0 0",
  fontSize: "12px",
  fontWeight: isActive ? FONT_WEIGHT_SEMIBOLD : FONT_WEIGHT_MEDIUM,
  backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
  color: isActive ? "var(--text-primary)" : "var(--text-muted)",
  border: "none",
  borderBottom: isActive ? "2px solid var(--tab-indicator-active, var(--action-primary))" : "2px solid transparent",
  cursor: "pointer",
  userSelect: "none",
  whiteSpace: "nowrap",
  alignSelf: "flex-end",
  transition: "all var(--duration-fast) var(--ease-standard)",
});

const CanvasTabPill: React.FC<{
  tab: CanvasTabItem;
  isActive: boolean;
  onSelect: (tabId: string, format: CanvasTabItem["format"]) => void;
  onClose: (e: React.MouseEvent, tabId: string) => void;
}> = ({ tab, isActive, onSelect, onClose }) => {
  const { t } = useTranslation();
  const fullLabel = tab.filePath || tab.title;
  return (
    <div
      role="tab"
      aria-selected={isActive}
      data-testid={`canvas-tab-${tab.id}`}
      title={fullLabel}
      onPointerDown={(e) => {
        startCanvasTabPointerDrag(e, {
          fileName: fullLabel,
          title: tab.title,
          format: tab.format,
          content: tab.markdownContent ?? "",
        });
      }}
      onClick={() => {
        if (wasRecentTabDrag()) return;
        onSelect(tab.id, tab.format);
      }}
      style={{ ...buildTabPillStyle(isActive), cursor: "grab", touchAction: "none" }}
    >
      <BrandIcon name={tab.iconName} size={ICON_SIZE_SM} color="currentColor" style={{ flexShrink: 0 }} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 }}>
        {tab.title}
      </span>
      {tab.isClosable && (
        <button
          type="button"
          data-testid={`canvas-tab-close-${tab.id}`}
          onClick={(e) => onClose(e, tab.id)}
          aria-label={`${t("canvas.closeTab", "Đóng tab")} ${tab.title}`}
          style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: "13px", lineHeight: 1, color: "var(--text-muted)", padding: "0 2px", marginLeft: "2px", flexShrink: 0 }}
        >
          ×
        </button>
      )}
    </div>
  );
};

function computeNewTabMenuPosition(anchor: HTMLElement | null) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const maxWidth = Math.min(POPOVER_MAX_WIDTH, Math.max(POPOVER_MIN_WIDTH, vw - POPOVER_MARGIN_PX * 2));
  if (!anchor) return { top: 84, left: Math.max(POPOVER_MARGIN_PX, vw - maxWidth - 16), maxWidth };
  const rect = anchor.getBoundingClientRect();
  const left = Math.max(
    POPOVER_MARGIN_PX,
    Math.min(rect.right - maxWidth, vw - maxWidth - POPOVER_MARGIN_PX)
  );
  const top = Math.min(rect.bottom + 6, Math.max(POPOVER_MARGIN_PX, vh - 320));
  return { top, left, maxWidth };
}

function useNewTabMenuEffects(opts: {
  isOpen: boolean;
  projectId?: string;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  panelRef: React.RefObject<HTMLDivElement | null>;
  onClose?: () => void;
}) {
  const { isOpen, projectId, anchorRef, panelRef, onClose } = opts;
  const [menuPos, setMenuPos] = useState(() => computeNewTabMenuPosition(null));
  const [specs, setSpecs] = useState<SpecItemWithDrift[]>([]);
  const [loadingSpecs, setLoadingSpecs] = useState(false);

  const syncPos = useCallback(() => {
    setMenuPos(computeNewTabMenuPosition(anchorRef.current));
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    syncPos();
    const onPointerDown = (evt: MouseEvent) => {
      const target = evt.target as Node;
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      onClose?.();
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") onClose?.();
    };
    window.addEventListener("resize", syncPos);
    window.addEventListener("scroll", syncPos, true);
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", syncPos);
      window.removeEventListener("scroll", syncPos, true);
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [anchorRef, isOpen, onClose, panelRef, syncPos]);

  useEffect(() => {
    if (!isOpen || !projectId || !UUID_RE.test(projectId)) {
      setSpecs([]);
      return;
    }
    let cancelled = false;
    setLoadingSpecs(true);
    apiHarnessDaemon
      .listSpecs(projectId)
      .then((res) => {
        if (!cancelled) setSpecs(res.specs ?? []);
      })
      .catch(() => {
        if (!cancelled) setSpecs([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSpecs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, projectId]);

  return { menuPos, specs, loadingSpecs };
}

const ProjectResourcesSection: React.FC<{
  projectId?: string;
  capsules: DeliverableCapsuleDto[];
  specs: SpecItemWithDrift[];
  loadingSpecs: boolean;
  onOpenCapsuleTab?: (capsule: DeliverableCapsuleDto) => void;
  onOpenSpecTab?: (specKey: string, title: string, markdownContent: string) => void;
}> = ({ projectId, capsules, specs, loadingSpecs, onOpenCapsuleTab, onOpenSpecTab }) => {
  const { t } = useTranslation();
  const hasProject = Boolean(projectId && UUID_RE.test(projectId));
  if (!hasProject) return null;

  return (
    <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "8px", marginTop: "4px", display: "flex", flexDirection: "column", gap: "4px" }}>
      <div style={{ fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-muted)", padding: "0 4px" }}>
        {t("canvas.openFromProjectHeader", "Mở tệp từ dự án hiện tại")}
      </div>
      {loadingSpecs && capsules.length === 0 && specs.length === 0 && (
        <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "4px 6px" }}>
          {t("canvas.loadingProjectFiles", "Đang tải danh sách tệp dự án...")}
        </div>
      )}
      {!loadingSpecs && capsules.length === 0 && specs.length === 0 && (
        <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "4px 6px", lineHeight: 1.4 }}>
          {t("canvas.emptyProjectFilesHint", "Chưa có tệp đặc tả hoặc sản phẩm đã tạo — chọn tạo mới ở trên hoặc chat với Agent.")}
        </div>
      )}
      {capsules.map((cap) => (
        <button
          key={cap.id}
          type="button"
          data-testid={`new-tab-open-capsule-${cap.slug}`}
          onClick={() => onOpenCapsuleTab?.(cap)}
          style={{ padding: "6px 8px", border: "none", background: "transparent", borderRadius: "var(--radius-xs)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: "11.5px", color: "var(--text-primary)", textAlign: "left" }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
            <BrandIcon name={cap.kind === "deck" ? "layers" : "globe"} size={ICON_SIZE_SM} color="var(--human-accent)" />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cap.title || cap.slug}</span>
          </span>
          <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", flexShrink: 0 }}>{cap.kind}</span>
        </button>
      ))}
      {specs.map((sp) => (
        <button
          key={sp.id}
          type="button"
          data-testid={`new-tab-open-spec-${sp.spec_key}`}
          onClick={() => onOpenSpecTab?.(sp.spec_key, sp.spec_key, sp.markdown_content)}
          style={{ padding: "6px 8px", border: "none", background: "transparent", borderRadius: "var(--radius-xs)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: "11.5px", color: "var(--text-primary)", textAlign: "left" }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
            <BrandIcon name="wiki" size={ICON_SIZE_SM} color="var(--text-secondary)" />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sp.spec_key}</span>
          </span>
          <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", flexShrink: 0 }}>SSOT</span>
        </button>
      ))}
    </div>
  );
};

const NewTabPopoverMenu: React.FC<{
  isOpen: boolean;
  projectId?: string;
  capsules: DeliverableCapsuleDto[];
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose?: () => void;
  onCreateTab: (kind: "app-flow" | "slide-deck" | "md" | "assets" | "code", customTitle?: string) => void;
  onOpenCapsuleTab?: (capsule: DeliverableCapsuleDto) => void;
  onOpenSpecTab?: (specKey: string, title: string, markdownContent: string) => void;
}> = ({ isOpen, projectId, capsules, anchorRef, onClose, onCreateTab, onOpenCapsuleTab, onOpenSpecTab }) => {
  const { t } = useTranslation();
  const [customTitle, setCustomTitle] = useState("");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { menuPos, specs, loadingSpecs } = useNewTabMenuEffects({
    isOpen,
    projectId,
    anchorRef,
    panelRef,
    onClose,
  });

  if (!isOpen) return null;

  const panelNode = (
    <div
      ref={panelRef}
      role="dialog"
      data-testid="new-tab-popover-menu"
      aria-label={t("canvas.openNewTab", "Tạo hoặc mở tab thiết kế")}
      style={{
        position: "fixed",
        top: `${menuPos.top}px`,
        left: `${menuPos.left}px`,
        width: `${menuPos.maxWidth}px`,
        maxWidth: "calc(100vw - 24px)",
        maxHeight: "calc(100vh - 96px)",
        overflowY: "auto",
        boxSizing: "border-box",
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-default)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-lg)",
        padding: "8px",
        zIndex: POPOVER_Z_INDEX,
        display: "flex",
        flexDirection: "column",
        gap: "6px",
      }}
    >
      <input
        type="text"
        data-testid="new-tab-name-input"
        value={customTitle}
        onChange={(e) => setCustomTitle(e.target.value)}
        placeholder={t("canvas.newTabNamePlaceholder", "Tên tab tùy chọn (vd: checkout-flow)...")}
        className="cowok-input"
        style={{ fontSize: "11.5px", padding: "5px 8px", width: "100%", boxSizing: "border-box" }}
      />
      <div style={{ fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-muted)", padding: "2px 4px 0" }}>
        {t("canvas.newTabCreateHeader", "Tạo không gian mới")}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
        {NEW_TAB_MENU_ITEMS.map((item) => (
          <button
            key={item.kind}
            type="button"
            data-testid={`new-tab-item-${item.kind}`}
            onClick={() => {
              const trimmed = customTitle.trim();
              setCustomTitle("");
              onCreateTab(item.kind, trimmed || undefined);
            }}
            style={{ padding: "6px 8px", border: "none", background: "transparent", borderRadius: "var(--radius-xs)", cursor: "pointer", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px", fontSize: "12px", color: "var(--text-primary)", textAlign: "left" }}
          >
            <span style={{ display: "flex", alignItems: "flex-start", gap: "7px", minWidth: 0 }}>
              <BrandIcon name={item.icon} size={ICON_SIZE_SM} color="var(--human-accent)" style={{ marginTop: "2px", flexShrink: 0 }} />
              <span style={{ display: "flex", flexDirection: "column", gap: "1px", minWidth: 0 }}>
                <span style={{ fontWeight: FONT_WEIGHT_MEDIUM }}>{t(item.labelKey, item.defaultLabel)}</span>
                <span style={{ fontSize: "10.5px", color: "var(--text-muted)", lineHeight: 1.3 }}>
                  {t(item.hintKey, item.defaultHint)}
                </span>
              </span>
            </span>
            <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", flexShrink: 0, marginTop: "2px" }}>{item.badge}</span>
          </button>
        ))}
      </div>
      <ProjectResourcesSection
        projectId={projectId}
        capsules={capsules}
        specs={specs}
        loadingSpecs={loadingSpecs}
        onOpenCapsuleTab={onOpenCapsuleTab}
        onOpenSpecTab={onOpenSpecTab}
      />
    </div>
  );

  return typeof document !== "undefined" ? createPortal(panelNode, document.body) : panelNode;
};

export const CompanionTabBar: React.FC<{
  tabs: CanvasTabItem[];
  activeTabId: string;
  isNewTabMenuOpen: boolean;
  projectId?: string;
  capsules?: DeliverableCapsuleDto[];
  stagePhaseNode?: React.ReactNode;
  onToggleNewTabMenu: () => void;
  onCloseNewTabMenu?: () => void;
  onTabSelect: (tabId: string, format: CanvasTabItem["format"]) => void;
  onCloseTab: (e: React.MouseEvent, tabId: string) => void;
  onCreateTab: (kind: "app-flow" | "slide-deck" | "md" | "assets" | "code", customTitle?: string) => void;
  onOpenCapsuleTab?: (capsule: DeliverableCapsuleDto) => void;
  onOpenSpecTab?: (specKey: string, title: string, markdownContent: string) => void;
}> = (props) => {
  const { t } = useTranslation();
  const addBtnRef = useRef<HTMLButtonElement | null>(null);
  const openLabel = t("canvas.openNewTab", "Tạo hoặc mở tab thiết kế");

  return (
    <div className="canvas-tab-bar" role="tablist" style={TAB_BAR_STYLE}>
      <div style={{ display: "flex", alignItems: "center", gap: "3px", overflowX: "auto", flex: 1, minWidth: 0, height: "100%", paddingRight: "8px" }}>
        {props.tabs.map((tab) => (
          <CanvasTabPill key={tab.id} tab={tab} isActive={tab.id === props.activeTabId} onSelect={props.onTabSelect} onClose={props.onCloseTab} />
        ))}
      </div>
      <div className="canvas-tabbar-frozen-actions" style={FROZEN_ACTIONS_STYLE}>
        <button
          ref={addBtnRef}
          type="button"
          data-testid="canvas-add-tab-btn"
          onClick={props.onToggleNewTabMenu}
          title={openLabel}
          aria-label={openLabel}
          aria-expanded={props.isNewTabMenuOpen}
          className="cowok-btn cowok-btn-ghost"
          style={{ width: "26px", height: "26px", padding: 0, flexShrink: 0, borderRadius: "var(--radius-xs)", color: "var(--text-secondary)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}
        >
          <BrandIcon name="plus" size={ICON_SIZE_MD} color="currentColor" />
        </button>
        <NewTabPopoverMenu
          isOpen={props.isNewTabMenuOpen}
          projectId={props.projectId}
          capsules={props.capsules ?? []}
          anchorRef={addBtnRef}
          onClose={props.onCloseNewTabMenu}
          onCreateTab={props.onCreateTab}
          onOpenCapsuleTab={props.onOpenCapsuleTab}
          onOpenSpecTab={props.onOpenSpecTab}
        />
        {props.stagePhaseNode}
      </div>
    </div>
  );
};
