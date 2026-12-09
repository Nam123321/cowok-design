// @story 05.4
// @implements AC-01, AC-02 (Cognitive Progressive Phase Stepper + <16ms Designer Wireframe Lens + OKLCH AA Guard)
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";

export type StageSkinMode = "sketch-paper" | "brand-color";
export type CognitivePhase = "sketch" | "style" | "polish" | "approved";

const ICON_SIZE_SM = 13;
const ICON_SIZE_XS = 11;
const STROKE_WIDTH_MONO = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const PHASE_MENU_Z_INDEX = 1200;

const PHASE_ORDER: readonly CognitivePhase[] = ["sketch", "style", "polish", "approved"];

export interface FlowClosureSummary {
  screenCount: number;
  popupCount: number;
  terminalLeafCount: number;
}

export interface StageSkinToggleBarProps {
  skin: StageSkinMode;
  cognitivePhase?: CognitivePhase;
  onChangeSkin: (nextSkin: StageSkinMode) => void;
  onSelectPhase?: (phase: CognitivePhase) => void;
  onAdvanceToStyle?: () => void;
  onApproveV1?: () => void;
  onToggleSketchLens?: () => void;
  hasExistingBrandTokens?: boolean;
  oklchWarning?: string | null;
  lastSwapMs?: number | null;
  onOpenClarify?: () => void;
  onOpenBrandStudio?: () => void;
  onOpenHiddenSpecs?: () => void;
  flowClosureSummary?: FlowClosureSummary;
  uxPatternsNode?: React.ReactNode;
}

function getPhaseLabel(
  phase: CognitivePhase,
  t: (key: string, fallback: string) => string
): string {
  switch (phase) {
    case "sketch":
      return t("sketchPolish.phaseSketchV3", "1. Phác thảo Flow");
    case "style":
      return t("sketchPolish.phaseStyleV3", "2. Gu & Tournament");
    case "polish":
      return t("sketchPolish.phasePolishV3", "4–5. Brand & Preview");
    case "approved":
      return t("sketchPolish.phaseApprovedV3", "6. Specs & FE Contract");
  }
}

function getPhaseStepClass(isActive: boolean, isDone: boolean): string {
  if (isActive) return "sp-phase-step sp-phase-step--active";
  if (isDone) return "sp-phase-step sp-phase-step--done";
  return "sp-phase-step";
}

const PHASE_MENU_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 4px)",
  left: 0,
  minWidth: "160px",
  padding: "4px",
  borderRadius: "var(--radius-sm)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-lg)",
  zIndex: PHASE_MENU_Z_INDEX,
  display: "flex",
  flexDirection: "column",
  gap: "2px",
};

const PHASE_DROPDOWN_BTN_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  height: "24px",
  padding: "0 8px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-primary)",
  fontSize: "11px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

function useDismissMenu(
  isOpen: boolean,
  ref: React.RefObject<HTMLDivElement | null>,
  onClose: () => void
): void {
  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (evt: MouseEvent) => {
      if (ref.current && !ref.current.contains(evt.target as Node)) onClose();
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, ref, onClose]);
}

const PhaseDropdownMenu: React.FC<{
  phase: CognitivePhase;
  onChoose: (next: CognitivePhase) => void;
}> = ({ phase, onChoose }) => {
  const { t } = useTranslation();
  const activeIdx = PHASE_ORDER.indexOf(phase);
  return (
    <div role="menu" data-testid="cognitive-phase-menu" style={PHASE_MENU_STYLE}>
      {PHASE_ORDER.map((step, idx) => {
        const isActive = step === phase;
        const isDone = idx < activeIdx;
        return (
          <button
            key={step}
            type="button"
            role="menuitem"
            className={getPhaseStepClass(isActive, isDone)}
            aria-current={isActive ? "step" : undefined}
            data-testid={`phase-step-${step}`}
            onClick={() => onChoose(step)}
            style={{ width: "100%", justifyContent: "flex-start", whiteSpace: "nowrap" }}
          >
            {isDone && <BrandIcon name="check" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />}
            <span>{getPhaseLabel(step, t)}</span>
          </button>
        );
      })}
    </div>
  );
};

const CognitivePhaseStepper: React.FC<{
  phase: CognitivePhase;
  onSelectPhase?: (next: CognitivePhase) => void;
}> = ({ phase, onSelectPhase }) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  useDismissMenu(isOpen, containerRef, () => setIsOpen(false));

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={t("sketchPolish.phaseStepperLabel", "Tiến trình thiết kế")}
      data-testid="cognitive-phase-stepper"
      style={{ position: "relative", display: "inline-flex", alignItems: "center", flexShrink: 0 }}
    >
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        data-testid="cognitive-phase-dropdown"
        onClick={() => setIsOpen((prev) => !prev)}
        style={PHASE_DROPDOWN_BTN_STYLE}
      >
        <span>{getPhaseLabel(phase, t)}</span>
        <BrandIcon name="chevron-down" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH_MONO} color="var(--text-secondary)" />
      </button>
      {isOpen && (
        <PhaseDropdownMenu
          phase={phase}
          onChoose={(step) => { onSelectPhase?.(step); setIsOpen(false); }}
        />
      )}
    </div>
  );
};

const PolishPhaseActions: React.FC<{
  phase: "polish" | "approved";
  isSketchLens: boolean;
  onOpenClarify?: () => void;
  onApproveV1?: () => void;
  onToggleSketchLens?: () => void;
}> = ({ phase, isSketchLens, onOpenClarify, onApproveV1, onToggleSketchLens }) => {
  const { t } = useTranslation();
  return (
    <>
      {onToggleSketchLens && (
        <button
          type="button"
          className={`sp-chip-btn${isSketchLens ? " sp-chip-btn--active" : ""}`}
          aria-pressed={isSketchLens}
          data-testid="toggle-sketch-lens-btn"
          onClick={onToggleSketchLens}
        >
          <BrandIcon name="file-text" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
          <span>{t("sketchPolish.sketchLensBtn", "Soi nét phác")}</span>
        </button>
      )}
      {phase === "polish" && onOpenClarify && (
        <button type="button" className="sp-chip-btn" data-testid="open-live-direction-btn" onClick={onOpenClarify}>
          <BrandIcon name="brand-agent" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
          <span>{t("sketchPolish.changeStyleBtn", "Đổi diện mạo")}</span>
        </button>
      )}
      {phase === "polish" && onApproveV1 && (
        <button type="button" className="sp-phase-cta" data-testid="approve-v1-btn" onClick={onApproveV1}>
          <BrandIcon name="check-circle" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
          <span>{t("sketchPolish.approveV1Btn", "Duyệt bản v1")}</span>
        </button>
      )}
      {phase === "approved" && (
        <span className="sp-approved-badge" data-testid="approved-v1-badge">
          <BrandIcon name="check-circle" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
          <span>{t("sketchPolish.approvedV1Badge", "Đã duyệt bản v1")}</span>
        </span>
      )}
    </>
  );
};

const ELLIPSIS_LABEL_STYLE: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const COMPACT_CTA_STYLE: React.CSSProperties = {
  maxWidth: "136px",
  minWidth: 0,
  padding: "0 8px",
  flexShrink: 1,
};

const COMPACT_STUDIO_CHIP_STYLE: React.CSSProperties = {
  whiteSpace: "nowrap",
  padding: "0 7px",
  flexShrink: 1,
  minWidth: 0,
};

const COMPACT_SPECS_CHIP_STYLE: React.CSSProperties = {
  whiteSpace: "nowrap",
  padding: "0 7px",
  flexShrink: 0,
};

const PhaseActionControls: React.FC<{
  phase: CognitivePhase;
  isSketchLens: boolean;
  onAdvanceToStyle?: () => void;
  onOpenClarify?: () => void;
  onApproveV1?: () => void;
  onToggleSketchLens?: () => void;
}> = ({ phase, isSketchLens, onAdvanceToStyle, onOpenClarify, onApproveV1, onToggleSketchLens }) => {
  const { t } = useTranslation();
  if (phase === "sketch") {
    const label = t("sketchPolish.promoteToStyleBtnV3", "2. Khám phá Gu & Tournament");
    return (
      <button type="button" className="sp-phase-cta" data-testid="promote-sketch-to-style-btn" title={label} style={COMPACT_CTA_STYLE} onClick={onAdvanceToStyle ?? onOpenClarify}>
        <BrandIcon name="sparkles" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
        <span style={ELLIPSIS_LABEL_STYLE}>{label}</span>
      </button>
    );
  }
  if (phase === "style") {
    const label = t("sketchPolish.chooseStyleBtnV3", "Hội thoại Gu & Tournament");
    return (
      <button type="button" className="sp-phase-cta" data-testid="open-live-direction-btn" title={label} style={COMPACT_CTA_STYLE} onClick={onOpenClarify ?? onAdvanceToStyle}>
        <BrandIcon name="brand-agent" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
        <span style={ELLIPSIS_LABEL_STYLE}>{label}</span>
      </button>
    );
  }
  return (
    <PolishPhaseActions
      phase={phase}
      isSketchLens={isSketchLens}
      onOpenClarify={onOpenClarify}
      onApproveV1={onApproveV1}
      onToggleSketchLens={onToggleSketchLens}
    />
  );
};

const StageSkinStatusBadges: React.FC<{
  showBrandBypass: boolean;
  oklchWarning: string | null;
  lastSwapMs: number | null;
}> = ({ showBrandBypass, oklchWarning, lastSwapMs }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const formattedSwapMs = typeof lastSwapMs === "number" ? `${formatNumber(lastSwapMs, 1)}ms` : "";
  return (
    <>
      {showBrandBypass && (
        <span className="sp-chip-btn" data-testid="brand-bypass-badge">
          <BrandIcon name="check-circle" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
          <span>{t("sketchPolish.brandDetected", "Đã nhận diện màu thương hiệu")}</span>
        </span>
      )}
      {oklchWarning && (
        <span role="status" className="sp-oklch-warn" data-testid="oklch-contrast-warning">
          <BrandIcon name="shield-alert" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
          <span>{oklchWarning}</span>
        </span>
      )}
      {typeof lastSwapMs === "number" && (
        <span
          data-testid="skin-swap-latency"
          aria-label="skin-swap-latency"
          title={formattedSwapMs}
          style={{ fontSize: "10.5px", color: "var(--text-muted)", padding: "0 4px" }}
        >
          {formattedSwapMs}
        </span>
      )}
    </>
  );
};

export const StageSkinToggleBar: React.FC<StageSkinToggleBarProps> = ({
  skin,
  cognitivePhase,
  onChangeSkin,
  onSelectPhase,
  onAdvanceToStyle,
  onApproveV1,
  onToggleSketchLens,
  hasExistingBrandTokens = false,
  oklchWarning = null,
  lastSwapMs = null,
  onOpenClarify,
  onOpenBrandStudio,
  onOpenHiddenSpecs,
  flowClosureSummary,
  uxPatternsNode,
}) => {
  const { t } = useTranslation();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 44, right: 16 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const isSketch = skin === "sketch-paper";
  const effectivePhase: CognitivePhase = cognitivePhase ?? (isSketch ? "sketch" : "polish");
  const handleToggleLens = onToggleSketchLens ?? (() => onChangeSkin(isSketch ? "brand-color" : "sketch-paper"));

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (evt: MouseEvent) => {
      const target = evt.target as Node | null;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setPopoverOpen(false);
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.defaultPrevented) return;
      if (evt.key === "Escape") {
        setPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  const togglePopover = () => {
    if (!popoverOpen && triggerRef.current && typeof window !== "undefined") {
      const rect = triggerRef.current.getBoundingClientRect();
      const maxRight = Math.max(8, window.innerWidth - 328);
      setCoords({
        top: Math.round(rect.bottom + 6),
        right: Math.min(Math.max(8, Math.round(window.innerWidth - rect.right)), maxRight),
      });
    }
    setPopoverOpen((prev) => !prev);
  };

  const phaseLabel = getPhaseLabel(effectivePhase, t);

  return (
    <div
      className="sp-toolbar-group"
      data-ff-id="stage-skin-toggle"
      data-testid="stage-skin-toggle"
      style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid="stage-skin-toggle-btn"
        aria-haspopup="dialog"
        aria-expanded={popoverOpen}
        title={`${t("sketchPolish.stageMenuLabel", "Giai đoạn")}: ${phaseLabel}`}
        onClick={togglePopover}
        style={{
          ...PHASE_DROPDOWN_BTN_STYLE,
          backgroundColor: popoverOpen ? "var(--bg-selected)" : "var(--bg-surface)",
          color: popoverOpen ? "var(--action-primary)" : "var(--text-primary)",
          borderColor: popoverOpen ? "var(--action-primary)" : "var(--border-default)",
        }}
      >
        <BrandIcon name="layers" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH_MONO} color={effectivePhase === "approved" ? "var(--state-success)" : "var(--action-primary)"} />
        <span style={{ maxWidth: "150px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{phaseLabel}</span>
        {oklchWarning && <BrandIcon name="shield-alert" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH_MONO} color="var(--state-warning)" />}
        <BrandIcon name="chevron-down" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH_MONO} color="var(--text-secondary)" />
      </button>
      {popoverOpen && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t("sketchPolish.phaseStepperLabel", "Tiến trình thiết kế")}
          data-testid="stage-skin-popover"
          style={{
            position: "fixed",
            top: `${coords.top}px`,
            right: `${coords.right}px`,
            width: "320px",
            maxWidth: "calc(100vw - 16px)",
            padding: "10px",
            borderRadius: "var(--radius-md)",
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-default)",
            boxShadow: "var(--shadow-lg)",
            zIndex: PHASE_MENU_Z_INDEX,
            display: "flex",
            flexDirection: "column",
            gap: "8px",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
            <CognitivePhaseStepper phase={effectivePhase} onSelectPhase={onSelectPhase} />
            <PhaseActionControls
              phase={effectivePhase}
              isSketchLens={isSketch}
              onAdvanceToStyle={() => { setPopoverOpen(false); (onAdvanceToStyle ?? onOpenClarify)?.(); }}
              onOpenClarify={() => { setPopoverOpen(false); onOpenClarify?.(); }}
              onApproveV1={() => { setPopoverOpen(false); onApproveV1?.(); }}
              onToggleSketchLens={effectivePhase === "polish" || effectivePhase === "approved" ? handleToggleLens : undefined}
            />
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
            {uxPatternsNode}
            {onOpenBrandStudio && (
              <button
                type="button"
                className="sp-chip-btn"
                data-testid="open-brand-studio-btn"
                title={t("brandStudio.openStudioBtnV3", "4. Brand Studio")}
                onClick={() => { setPopoverOpen(false); onOpenBrandStudio(); }}
                style={COMPACT_STUDIO_CHIP_STYLE}
              >
                <BrandIcon name="layers" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
                <span style={ELLIPSIS_LABEL_STYLE}>{t("brandStudio.openStudioBtnV3", "4. Brand Studio")}</span>
              </button>
            )}
            {onOpenHiddenSpecs && (
              <button
                type="button"
                className="sp-chip-btn"
                data-testid="open-hidden-specs-btn"
                title={t("brandStudio.openHiddenSpecsBtnV3", "6. Specs & FE Contract")}
                onClick={() => { setPopoverOpen(false); onOpenHiddenSpecs(); }}
                style={COMPACT_SPECS_CHIP_STYLE}
              >
                <BrandIcon name="file-text" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} />
                <span>{t("brandStudio.openHiddenSpecsBtnV3", "6. Specs & FE")}</span>
              </button>
            )}
          </div>
          {(flowClosureSummary || oklchWarning || hasExistingBrandTokens || typeof lastSwapMs === "number") && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center", borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
              {flowClosureSummary && (
                <span
                  className="sp-chip-btn"
                  data-testid="e2e-flow-closure-badge"
                  title={`Flow E2E: ${flowClosureSummary.screenCount} màn hình, ${flowClosureSummary.popupCount} popup/modal, ${flowClosureSummary.terminalLeafCount} điểm kết thúc`}
                  style={{ whiteSpace: "nowrap", fontSize: "10.5px", color: "var(--text-secondary)" }}
                >
                  <BrandIcon name="git-branch" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH_MONO} />
                  <span>{`${flowClosureSummary.screenCount} trang · ${flowClosureSummary.popupCount} popup · ${flowClosureSummary.terminalLeafCount} lá E2E`}</span>
                </span>
              )}
              <StageSkinStatusBadges
                showBrandBypass={hasExistingBrandTokens && !isSketch}
                oklchWarning={oklchWarning}
                lastSwapMs={lastSwapMs}
              />
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};
