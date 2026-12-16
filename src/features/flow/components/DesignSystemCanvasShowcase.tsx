// @story 17.11
// @implements AC-04, AC-05, AC-08 (Unified Right-Canvas 5-Option Design System Showcase)
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DesignSystemEntryDto } from "../../../lib/validations/design-systems";
import type { DesignSystemShowcasePinInput } from "./ProjectLifecycleContext";
import {
  ShowcaseCompareGrid,
  ShowcaseDemoPane,
  ShowcaseTokensAndRulesPane,
  ShowcaseUiKitPane,
} from "./DesignSystemShowcaseViews";
import { formatDesignSystemModeLabel } from "./designSystemShowcaseHtml";
import { formatDesignSystemAgentQuote, useDesignSystemActions } from "./useDesignSystemExplorer";

export type ShowcaseTabId = "demo" | "uikit" | "tokens" | "rules";

export interface DesignSystemCanvasShowcaseProps {
  projectId: string;
  entry: DesignSystemEntryDto | null;
  compareEntries: DesignSystemEntryDto[];
  hasStageContent?: boolean;
  projectWrappedSrcDoc?: string;
  baselineSrcDoc?: string;
  onSelectEntry: (entry: DesignSystemEntryDto) => void;
  onClearCompare: () => void;
  onClose: () => void;
  onPreviewTokens?: (cssVars: Record<string, string>, label: string) => void;
  onQuoteToChat?: (text: string) => void;
  onPinComponent?: (pin: DesignSystemShowcasePinInput) => void;
}

const SEMIBOLD = 600;
const WEIGHT_REGULAR = 400;
const ICON_SM = 12;
const ICON_ACTION = 13;
const ICON_STROKE = 1.85;

const ShowcaseModeToolbar: React.FC<{
  subTab: ShowcaseTabId;
  hasStageContent?: boolean;
  previewOnProject: boolean;
  showBeforeAfter: boolean;
  onSelectSubTab: (tab: ShowcaseTabId) => void;
  onToggleProjectPreview: (val: boolean) => void;
  onToggleBeforeAfter: () => void;
}> = ({ subTab, hasStageContent, previewOnProject, showBeforeAfter, onSelectSubTab, onToggleProjectPreview, onToggleBeforeAfter }) => {
  const { t } = useTranslation();
  const tabs: readonly { id: ShowcaseTabId; label: string }[] = [
    { id: "demo", label: t("designSystems.showcaseTabDemo", "Giao diện mẫu") },
    { id: "uikit", label: t("designSystems.showcaseTabUiKit", "Thư viện UI") },
    { id: "tokens", label: t("designSystems.showcaseTabTokens", "Màu & Chữ") },
    { id: "rules", label: t("designSystems.showcaseTabRules", "Nên / Tránh") },
  ];
  const tabStyle = (active: boolean): React.CSSProperties => ({
    height: "23px",
    padding: "0 8px",
    borderRadius: "var(--radius-pill)",
    border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
    backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
    color: active ? "var(--action-primary)" : "var(--text-secondary)",
    fontSize: "10.5px",
    fontWeight: SEMIBOLD,
    cursor: "pointer",
    whiteSpace: "nowrap",
    flexShrink: 0,
  });
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "nowrap", overflowX: "auto", minWidth: 0, maxWidth: "100%", paddingBottom: "1px" }}>
      {tabs.map((tb) => (
        <button key={tb.id} type="button" data-testid={`showcase-tab-${tb.id}`} onClick={() => { onToggleProjectPreview(false); onSelectSubTab(tb.id); }} style={tabStyle(!previewOnProject && subTab === tb.id)}>
          {tb.label}
        </button>
      ))}
      {hasStageContent && (
        <>
          <button type="button" data-testid="showcase-preview-on-project-btn" onClick={() => { onSelectSubTab("demo"); onToggleProjectPreview(!previewOnProject); }} style={tabStyle(previewOnProject)}>
            {t("designSystems.previewOnProject", "Thử trên màn hình dự án")}
          </button>
          {previewOnProject && (
            <button type="button" data-testid="showcase-before-after-btn" onClick={onToggleBeforeAfter} style={tabStyle(showBeforeAfter)}>
              {t("designSystems.beforeAfterToggle", "So sánh Trước / Sau")}
            </button>
          )}
        </>
      )}
    </div>
  );
};

const ShowcaseBodyContent: React.FC<{
  p: DesignSystemCanvasShowcaseProps;
  activeEntry: DesignSystemEntryDto;
  activeDemoMode: string;
  isCompareMode: boolean;
  subTab: ShowcaseTabId;
  previewOnProject: boolean;
  showBeforeAfter: boolean;
}> = ({ p, activeEntry, activeDemoMode, isCompareMode, subTab, previewOnProject, showBeforeAfter }) => {
  if (isCompareMode) {
    return (
      <ShowcaseCompareGrid
        entries={p.compareEntries}
        onPickEntry={(picked) => {
          p.onClearCompare();
          p.onSelectEntry(picked);
        }}
      />
    );
  }
  if (subTab === "demo") {
    return (
      <ShowcaseDemoPane
        entry={activeEntry}
        activeDemoMode={activeDemoMode}
        hasStageContent={p.hasStageContent}
        projectWrappedSrcDoc={p.projectWrappedSrcDoc}
        baselineSrcDoc={p.baselineSrcDoc}
        previewOnProject={previewOnProject}
        showBeforeAfter={showBeforeAfter}
      />
    );
  }
  if (subTab === "uikit") {
    return <ShowcaseUiKitPane entry={activeEntry} activeDemoMode={activeDemoMode} onPinComponent={p.onPinComponent} />;
  }
  return <ShowcaseTokensAndRulesPane entry={activeEntry} subTab={subTab} />;
};

const DemoModeSwitcher: React.FC<{
  modes: readonly string[];
  activeMode: string;
  onChangeMode: (mode: string) => void;
}> = ({ modes, activeMode, onChangeMode }) => {
  const { t } = useTranslation();
  const list = modes.length > 0 ? modes : ["light"];
  return (
    <div
      data-testid="showcase-template-mode-switcher"
      style={{ display: "inline-flex", alignItems: "center", gap: "2px", padding: "2px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", flexShrink: 0 }}
    >
      {list.map((m) => {
        const key = m.toLowerCase();
        const isActive = activeMode.toLowerCase() === key;
        return (
          <button
            key={key}
            type="button"
            data-testid={`showcase-demo-mode-${key}`}
            aria-pressed={isActive}
            onClick={() => onChangeMode(key)}
            style={{
              height: "20px",
              padding: "0 7px",
              borderRadius: "var(--radius-xs)",
              border: "none",
              backgroundColor: isActive ? "var(--action-primary)" : "transparent",
              color: isActive ? "var(--action-primary-fg)" : "var(--text-secondary)",
              fontSize: "10px",
              fontWeight: isActive ? SEMIBOLD : WEIGHT_REGULAR,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            {formatDesignSystemModeLabel(key, t)}
          </button>
        );
      })}
    </div>
  );
};

const ShowcaseLockConflictBanner: React.FC<{
  onConfirmOverride: () => void;
  onCancel: () => void;
}> = ({ onConfirmOverride, onCancel }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="design-system-lock-override-confirm" style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-warning)", backgroundColor: "var(--state-warning-soft, var(--bg-elevated))", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
      <span style={{ fontSize: "11px", color: "var(--text-primary)" }}>{t("designSystems.lockedBrandWarning", "Nhận diện thương hiệu đang được khóa. Xác nhận ghi đè bộ token này?")}</span>
      <div style={{ display: "flex", gap: "6px" }}>
        <button type="button" data-testid="design-system-confirm-override-btn" onClick={onConfirmOverride} style={{ height: "24px", padding: "0 9px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "10.5px", fontWeight: SEMIBOLD, cursor: "pointer" }}>{t("designSystems.confirmOverride", "Xác nhận ghi đè")}</button>
        <button type="button" onClick={onCancel} style={{ height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", fontSize: "10.5px", cursor: "pointer" }}>{t("common.cancel", "Hủy")}</button>
      </div>
    </div>
  );
};

const HeaderIconButton: React.FC<{
  testId: string;
  label: string;
  icon: "check" | "send";
  disabled?: boolean;
  onClick: () => void;
}> = ({ testId, label, icon, disabled, onClick }) => (
  <button
    type="button"
    data-testid={testId}
    title={label}
    aria-label={label}
    disabled={disabled}
    onClick={onClick}
    style={{
      width: "26px",
      height: "26px",
      padding: 0,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: "var(--radius-xs)",
      border: "1px solid var(--border-subtle)",
      backgroundColor: "transparent",
      color: "var(--text-secondary)",
      cursor: disabled ? "not-allowed" : "pointer",
      flexShrink: 0,
    }}
  >
    <BrandIcon name={icon} size={ICON_ACTION} strokeWidth={ICON_STROKE} color="currentColor" />
  </button>
);

const ShowcaseHeaderBar: React.FC<{
  p: DesignSystemCanvasShowcaseProps;
  activeEntry: DesignSystemEntryDto;
  activeDemoMode: string;
  isCompareMode: boolean;
  subTab: ShowcaseTabId;
  previewOnProject: boolean;
  showBeforeAfter: boolean;
  busyAction: string | null;
  onChangeDemoMode: (mode: string) => void;
  onSelectSubTab: (tab: ShowcaseTabId) => void;
  onToggleProjectPreview: (val: boolean) => void;
  onToggleBeforeAfter: () => void;
  onApplyProject: () => void;
}> = ({ p, activeEntry, activeDemoMode, isCompareMode, subTab, previewOnProject, showBeforeAfter, busyAction, onChangeDemoMode, onSelectSubTab, onToggleProjectPreview, onToggleBeforeAfter, onApplyProject }) => {
  const { t } = useTranslation();
  const applyLabel = t("designSystems.applyProject", "Áp dụng cho dự án");
  const sendLabel = t("designSystems.sendAgent", "Gửi Agent");
  const closeLabel = t("designSystems.closeShowcaseBtn", "Đóng xem trước");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "7px 9px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "nowrap", minWidth: 0 }}>
        <strong style={{ fontSize: "12.5px", color: "var(--text-primary)", display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0, flex: 1 }}>
          <BrandIcon name="sparkles" size={ICON_SM} strokeWidth={ICON_STROKE} color="var(--action-primary)" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {isCompareMode ? t("designSystems.compareTitle", "So sánh {{count}} hệ thiết kế", { count: p.compareEntries.length }) : activeEntry.title}
          </span>
        </strong>
        <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
          {!isCompareMode && (
            <>
              <DemoModeSwitcher modes={activeEntry.themeModes} activeMode={activeDemoMode} onChangeMode={onChangeDemoMode} />
              <HeaderIconButton testId="design-system-apply-project-btn" label={applyLabel} icon="check" disabled={Boolean(busyAction)} onClick={onApplyProject} />
              <HeaderIconButton testId="design-system-send-agent-btn" label={sendLabel} icon="send" onClick={() => p.onQuoteToChat?.(formatDesignSystemAgentQuote(activeEntry))} />
            </>
          )}
          <button type="button" data-testid="design-system-close-showcase-btn" title={closeLabel} aria-label={closeLabel} onClick={() => { p.onClearCompare(); p.onClose(); }} style={{ height: "26px", width: "26px", padding: 0, borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "transparent", color: "var(--text-secondary)", cursor: "pointer", flexShrink: 0 }}>×</button>
        </div>
      </div>
      {isCompareMode ? (
        <div style={{ display: "flex", alignItems: "center" }}>
          <button type="button" data-testid="showcase-clear-compare-btn" onClick={p.onClearCompare} style={{ height: "22px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", color: "var(--text-secondary)", fontSize: "10px", cursor: "pointer", whiteSpace: "nowrap" }}>
            {t("designSystems.compareClearBtn", "Xóa so sánh")}
          </button>
        </div>
      ) : (
        <ShowcaseModeToolbar subTab={subTab} hasStageContent={p.hasStageContent} previewOnProject={previewOnProject} showBeforeAfter={showBeforeAfter} onSelectSubTab={onSelectSubTab} onToggleProjectPreview={onToggleProjectPreview} onToggleBeforeAfter={onToggleBeforeAfter} />
      )}
    </div>
  );
};

export const DesignSystemCanvasShowcase: React.FC<DesignSystemCanvasShowcaseProps> = (p) => {
  const [subTab, setSubTab] = useState<ShowcaseTabId>("demo");
  const [previewOnProject, setPreviewOnProject] = useState(false);
  const [showBeforeAfter, setShowBeforeAfter] = useState(false);
  const isCompareMode = p.compareEntries.length >= 2 && !p.entry;
  const activeEntry = p.entry ?? p.compareEntries[0] ?? null;
  const defaultDemoMode = activeEntry?.themeModes[0]?.toLowerCase() ?? "light";
  const [demoMode, setDemoMode] = useState<string>(defaultDemoMode);
  useEffect(() => {
    setDemoMode(activeEntry?.themeModes[0]?.toLowerCase() ?? "light");
  }, [activeEntry?.slug, activeEntry?.themeModes]);
  const actions = useDesignSystemActions({
    projectId: p.projectId,
    externalEntry: activeEntry,
    onPreviewTokens: p.onPreviewTokens,
  });

  if (!activeEntry) return null;
  return (
    <div data-testid="design-system-canvas-showcase" style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "10px" }}>
      <ShowcaseHeaderBar
        p={p}
        activeEntry={activeEntry}
        activeDemoMode={demoMode}
        isCompareMode={isCompareMode}
        subTab={subTab}
        previewOnProject={previewOnProject}
        showBeforeAfter={showBeforeAfter}
        busyAction={actions.busyAction}
        onChangeDemoMode={setDemoMode}
        onSelectSubTab={setSubTab}
        onToggleProjectPreview={setPreviewOnProject}
        onToggleBeforeAfter={() => setShowBeforeAfter((v) => !v)}
        onApplyProject={() => { void actions.applyProject(false); }}
      />
      {actions.lockConflict && (
        <ShowcaseLockConflictBanner onConfirmOverride={() => { void actions.applyProject(true); }} onCancel={() => actions.setLockConflict(false)} />
      )}
      {actions.feedbackMsg && <div data-testid="design-system-feedback" style={{ fontSize: "11px", color: "var(--state-success)", padding: "4px 8px" }}>{actions.feedbackMsg}</div>}
      {actions.actionError && <div role="alert" data-testid="design-system-error" style={{ fontSize: "11px", color: "var(--state-danger)", padding: "4px 8px" }}>{actions.actionError}</div>}
      <ShowcaseBodyContent p={p} activeEntry={activeEntry} activeDemoMode={demoMode} isCompareMode={isCompareMode} subTab={subTab} previewOnProject={previewOnProject} showBeforeAfter={showBeforeAfter} />
    </div>
  );
};
