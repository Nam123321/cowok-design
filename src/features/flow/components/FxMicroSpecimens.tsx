// @story 17.2, 17.4
// @implements AC-03, AC-06 (Distinct Animated Mini-Specimens for 36 MIT Micro-Interactions)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { FX_MINI_CARD_SHELL, FX_STROKE_MONO } from "./fxStageShared";

const SAMPLE_KPI_START = 42;
const SAMPLE_KPI_END = 98;
const DOTS_WAVE = [0, 1, 2] as const;
const DOT_DELAY_STEP_MS = 150;
const FW_SEMIBOLD = 600;
const FW_BOLD = 700;
const ICON_XS = 9;
const ICON_SM = 10;
const ICON_BAR = 11;
const ICON_MD = 15;
const ICON_LG = 16;
const DOT_X = 16;
const DOT_Y = 12;
const DOT_OUTER_X = 18;
const DOT_OUTER_Y = 10;

const CONFETTI_DOTS = [
  { x: -DOT_X, y: -DOT_Y, c: "var(--action-primary)" },
  { x: DOT_X, y: -DOT_Y, c: "var(--state-success)" },
  { x: -DOT_OUTER_X, y: DOT_OUTER_Y, c: "var(--state-warning)" },
  { x: DOT_OUTER_X, y: DOT_OUTER_Y, c: "var(--accent-cyan)" },
] as const;

const SwitchAndConfettiSpecimens: React.FC<{ id: string }> = ({ id }) => {
  if (id === "micro-pill-tab-glide" || id === "micro-segmented-pill") {
    return (
      <div style={{ position: "relative", display: "inline-flex", padding: "3px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", gap: "4px" }}>
        <span className="cowok-fx-anim-switch" style={{ position: "absolute", left: "3px", top: "3px", bottom: "3px", width: "26px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)" }} />
        <span style={{ position: "relative", width: "22px", textAlign: "center", fontSize: "9px", fontWeight: FW_SEMIBOLD, color: "var(--text-primary)" }}>Tab 1</span>
        <span style={{ position: "relative", width: "22px", textAlign: "center", fontSize: "9px", fontWeight: FW_SEMIBOLD, color: "var(--text-secondary)" }}>Tab 2</span>
      </div>
    );
  }
  if (id === "micro-spring-switch") {
    return (
      <div style={{ width: "40px", height: "20px", borderRadius: "var(--radius-pill)", backgroundColor: "color-mix(in srgb, var(--action-primary) 28%, var(--bg-surface))", border: "1.5px solid var(--action-primary)", padding: "2px", display: "flex", alignItems: "center" }}>
        <span className="cowok-fx-anim-switch" style={{ width: "14px", height: "14px", borderRadius: "50%", backgroundColor: "var(--action-primary)" }} />
      </div>
    );
  }
  if (id === "micro-confetti-burst") {
    return (
      <div style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
        {CONFETTI_DOTS.map((d, i) => (
          <span key={i} className="cowok-fx-anim-ripple" style={{ position: "absolute", width: "5px", height: "5px", borderRadius: "50%", backgroundColor: d.c, marginLeft: `${d.x}px`, marginTop: `${d.y}px` }} />
        ))}
        <div className="cowok-fx-anim-scale" style={{ padding: "4px 10px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "9.5px", fontWeight: FW_SEMIBOLD }}>Done</div>
      </div>
    );
  }
  return (
    <div style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
      <span className="cowok-fx-anim-ripple" style={{ position: "absolute", width: "36px", height: "24px", borderRadius: "var(--radius-pill)", border: "1.5px solid var(--action-primary)" }} />
      <div className="cowok-fx-anim-pulse" style={{ padding: "4px 12px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "9.5px", fontWeight: FW_SEMIBOLD }}>Click</div>
    </div>
  );
};

export const ButtonMicroSpecimens: React.FC<{ id: string }> = ({ id }) => {
  if (id === "micro-tactile-press" || id === "micro-magnetic-cta") {
    const anim = id === "micro-magnetic-cta" ? "cowok-fx-anim-tilt" : "cowok-fx-anim-scale";
    return (
      <div className={anim} style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "5px 11px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "9.5px", fontWeight: FW_SEMIBOLD }}>
        <span>{id === "micro-magnetic-cta" ? "Magnet" : "Nhấn"}</span>
        <BrandIcon name="cursor-click" size={ICON_SM} strokeWidth={FX_STROKE_MONO} color="currentColor" />
      </div>
    );
  }
  if (id === "micro-copy-confirm-morph" || id === "micro-copy-tooltip-snap") {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "3px" }}>
        {id === "micro-copy-tooltip-snap" && (
          <span className="cowok-fx-anim-up" style={{ padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-success)", color: "var(--text-inverse)", fontSize: "8.5px", fontWeight: FW_BOLD }}>Đã lưu</span>
        )}
        <div className="cowok-fx-anim-scale" style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "4px 9px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-success)", backgroundColor: "var(--bg-surface)", color: "var(--state-success)", fontSize: "9.5px", fontWeight: FW_SEMIBOLD }}>
          <BrandIcon name="check" size={ICON_SM} strokeWidth={FX_STROKE_MONO} color="currentColor" />
          <span>Copy</span>
        </div>
      </div>
    );
  }
  if (id === "micro-hold-to-confirm") {
    return (
      <div style={{ position: "relative", width: "84px", height: "24px", borderRadius: "var(--radius-pill)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span className="cowok-fx-anim-maskclip" style={{ position: "absolute", inset: 0, backgroundColor: "color-mix(in srgb, var(--action-primary) 38%, transparent)" }} />
        <span style={{ position: "relative", fontSize: "9px", fontWeight: FW_SEMIBOLD, color: "var(--text-primary)" }}>Giữ 1s</span>
      </div>
    );
  }
  return <SwitchAndConfettiSpecimens id={id} />;
};

export const IconAndInputMicroSpecimens: React.FC<{ id: string }> = ({ id }) => {
  if (id === "micro-validation-shake") {
    return (
      <div className="cowok-fx-anim-shake" style={{ width: "92px", padding: "4px 7px", borderRadius: "var(--radius-xs)", border: "1.5px solid var(--state-danger)", backgroundColor: "var(--bg-surface)", fontSize: "9px", color: "var(--state-danger)", fontWeight: FW_SEMIBOLD }}>
        ! Sai định dạng
      </div>
    );
  }
  if (id === "micro-floating-label" || id === "micro-focus-glow-input") {
    const glow = id === "micro-focus-glow-input";
    return (
      <div className={glow ? "cowok-fx-anim-glow" : ""} style={{ width: "92px", padding: "3px 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "2px" }}>
        <span className={glow ? "" : "cowok-fx-anim-up"} style={{ fontSize: "8px", color: "var(--action-primary)", fontWeight: FW_SEMIBOLD }}>Email</span>
        <span style={{ height: "5px", width: "70%", borderRadius: "2px", backgroundColor: "var(--border-strong)" }} />
      </div>
    );
  }
  if (id === "micro-disclosure-spring") {
    return (
      <div style={{ ...FX_MINI_CARD_SHELL, width: "96px", padding: "5px 7px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "9px", fontWeight: FW_SEMIBOLD, color: "var(--text-primary)" }}>
          <span>Chi tiết</span>
          <BrandIcon name="chevron-down" size={ICON_SM} strokeWidth={FX_STROKE_MONO} color="var(--action-primary)" />
        </div>
        <div className="cowok-fx-anim-up" style={{ height: "5px", width: "80%", borderRadius: "2px", backgroundColor: "color-mix(in srgb, var(--action-primary) 50%, transparent)" }} />
      </div>
    );
  }
  if (id === "micro-tooltip-pop") {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "4px" }}>
        <span className="cowok-fx-anim-up" style={{ padding: "2px 7px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-elevated)", border: "1px solid var(--border-strong)", fontSize: "8.5px", color: "var(--text-primary)" }}>Ghi chú</span>
        <span style={{ width: "8px", height: "8px", borderRadius: "50%", backgroundColor: "var(--action-primary)" }} />
      </div>
    );
  }
  if (id === "icon-anim-bell-ring") return <div className="cowok-fx-anim-bell" style={{ padding: "8px", borderRadius: "50%", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--action-primary)" }}><BrandIcon name="bell" size={ICON_LG} strokeWidth={FX_STROKE_MONO} color="currentColor" /></div>;
  if (id === "icon-anim-check-draw") return <div className="cowok-fx-anim-scale" style={{ padding: "8px", borderRadius: "50%", border: "1px solid var(--state-success)", backgroundColor: "var(--bg-surface)", color: "var(--state-success)" }}><BrandIcon name="check" size={ICON_LG} strokeWidth={FX_STROKE_MONO} color="currentColor" /></div>;
  if (id === "icon-anim-arrow-nudge") return <div className="cowok-fx-anim-right" style={{ padding: "6px 10px", borderRadius: "var(--radius-pill)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", color: "var(--action-primary)" }}><BrandIcon name="forward" size={ICON_MD} strokeWidth={FX_STROKE_MONO} color="currentColor" /></div>;
  if (id === "icon-anim-sparkle-pop") return <div className="cowok-fx-anim-scale" style={{ padding: "8px", borderRadius: "50%", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", color: "var(--action-primary)" }}><BrandIcon name="sparkles" size={ICON_LG} strokeWidth={FX_STROKE_MONO} color="currentColor" /></div>;
  if (id === "icon-anim-refresh-spin") return <div className="cowok-fx-anim-spin" style={{ padding: "8px", borderRadius: "50%", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--accent-cyan)" }}><BrandIcon name="refresh" size={ICON_LG} strokeWidth={FX_STROKE_MONO} color="currentColor" /></div>;
  return (
    <div style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
      {id === "micro-like-burst" && <span className="cowok-fx-anim-ripple" style={{ position: "absolute", width: "32px", height: "32px", borderRadius: "50%", border: "1.5px solid var(--state-danger)" }} />}
      <div className="cowok-fx-anim-heart" style={{ padding: "7px", borderRadius: "50%", border: "1px solid var(--state-danger)", backgroundColor: "var(--bg-surface)", color: "var(--state-danger)" }}>
        <BrandIcon name="heart" size={ICON_MD} strokeWidth={FX_STROKE_MONO} color="currentColor" />
      </div>
    </div>
  );
};

export const FlowStateMicroSpecimens: React.FC<{ id: string }> = ({ id }) => {
  if (id === "micro-skeleton-shimmer") {
    return (
      <div style={{ ...FX_MINI_CARD_SHELL, width: "98px", gap: "4px" }}>
        <div className="cowok-fx-anim-sweep" style={{ height: "7px", width: "86%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-strong)" }} />
        <div className="cowok-fx-anim-sweep" style={{ height: "5px", width: "64%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
        <div className="cowok-fx-anim-sweep" style={{ height: "5px", width: "74%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
      </div>
    );
  }
  if (id === "micro-drag-reorder-lift") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "4px", width: "92px" }}>
        <div className="cowok-fx-anim-lift" style={{ padding: "4px 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "8.5px", fontWeight: FW_SEMIBOLD, color: "var(--text-primary)" }}>
          <span>Thẻ #1</span>
          <BrandIcon name="menu" size={ICON_XS} strokeWidth={FX_STROKE_MONO} color="var(--action-primary)" />
        </div>
        <div style={{ height: "14px", borderRadius: "var(--radius-xs)", border: "1px dashed var(--action-primary)", backgroundColor: "color-mix(in srgb, var(--action-primary) 10%, transparent)" }} />
      </div>
    );
  }
  if (id === "micro-dropdown-scale") {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "3px" }}>
        <span style={{ padding: "2px 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontSize: "8.5px", fontWeight: FW_SEMIBOLD, color: "var(--text-primary)" }}>Menu ▾</span>
        <div className="cowok-fx-anim-scale" style={{ width: "68px", padding: "4px 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-elevated)", fontSize: "8px", color: "var(--text-secondary)", transformOrigin: "top left" }}>
          <div>Tùy chọn A</div><div>Tùy chọn B</div>
        </div>
      </div>
    );
  }
  return (
    <div style={{ position: "relative", width: "90px", height: "44px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div className="cowok-fx-anim-fade" style={{ position: "absolute", inset: "5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "8.5px", fontWeight: FW_SEMIBOLD, color: "var(--action-primary)" }}>View B</div>
    </div>
  );
};

export const MetricMicroSpecimens: React.FC<{ id: string }> = ({ id }) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (id === "micro-odometer-number-roll") {
    return (
      <div className="cowok-fx-anim-scale" style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "4px 10px", borderRadius: "var(--radius-pill)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", fontSize: "12px", fontWeight: FW_BOLD, fontVariantNumeric: "tabular-nums", color: "var(--action-primary)" }}>
        <span>{formatNumber(SAMPLE_KPI_START)}</span>
        <BrandIcon name="forward" size={ICON_BAR} strokeWidth={FX_STROKE_MONO} color="currentColor" />
        <span>{`${formatNumber(SAMPLE_KPI_END)}%`}</span>
      </div>
    );
  }
  if (id === "micro-delta-flash-up" || id === "micro-delta-flash-down") {
    const isUp = id === "micro-delta-flash-up";
    const col = isUp ? "var(--state-success)" : "var(--state-danger)";
    return <div className="cowok-fx-anim-pulse" style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "4px 10px", borderRadius: "var(--radius-pill)", border: `1px solid ${col}`, backgroundColor: "var(--bg-surface)", fontSize: "11px", fontWeight: FW_BOLD, fontVariantNumeric: "tabular-nums", color: col }}><span>{isUp ? "+18.4%" : "-4.2%"}</span></div>;
  }
  if (id === "micro-progress-bar-spring") {
    return (
      <div style={{ ...FX_MINI_CARD_SHELL, width: "98px", gap: "4px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "8.5px", fontWeight: FW_SEMIBOLD, color: "var(--action-primary)" }}><span>Tiến độ</span><span>78%</span></div>
        <div style={{ height: "5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", overflow: "hidden" }}><div className="cowok-fx-anim-maskclip" style={{ width: "78%", height: "100%", backgroundColor: "var(--action-primary)" }} /></div>
      </div>
    );
  }
  if (id === "micro-loading-dots-wave") {
    return (
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "6px 12px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
        {DOTS_WAVE.map((i) => <span key={i} className="cowok-fx-anim-wave" style={{ width: "6px", height: "6px", borderRadius: "50%", backgroundColor: "var(--action-primary)", animationDelay: `${i * DOT_DELAY_STEP_MS}ms` }} />)}
      </div>
    );
  }
  return (
    <div style={{ ...FX_MINI_CARD_SHELL, width: "96px" }}>
      <div className="cowok-fx-anim-sweep" style={{ height: "6px", width: "86%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
      <div className="cowok-fx-anim-sweep" style={{ height: "6px", width: "60%", borderRadius: "var(--radius-xs)", backgroundColor: "color-mix(in srgb, var(--action-primary) 55%, transparent)" }} />
    </div>
  );
};

export const OverlayToastMicroSpecimens: React.FC<{ id: string }> = ({ id }) => {
  if (id === "micro-drawer-sheet-spring") {
    return (
      <div style={{ width: "90px", height: "46px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", position: "relative", overflow: "hidden" }}>
        <div className="cowok-fx-anim-left" style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: "42px", backgroundColor: "var(--bg-surface)", borderLeft: "1.5px solid var(--action-primary)", padding: "5px" }}>
          <div style={{ height: "4px", width: "80%", borderRadius: "2px", backgroundColor: "var(--action-primary)" }} />
        </div>
      </div>
    );
  }
  if (id === "micro-badge-status-ping") {
    return (
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "4px 10px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontSize: "9.5px", fontWeight: FW_SEMIBOLD, color: "var(--text-primary)" }}>
        <span style={{ position: "relative", width: "8px", height: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          <span className="cowok-fx-anim-ripple" style={{ position: "absolute", width: "12px", height: "12px", borderRadius: "50%", backgroundColor: "var(--state-success)" }} />
          <span style={{ width: "6px", height: "6px", borderRadius: "50%", backgroundColor: "var(--state-success)", position: "relative" }} />
        </span>
        <span>Live</span>
      </div>
    );
  }
  if (id === "micro-swipe-dismiss-snap") {
    return (
      <div className="cowok-fx-anim-swipe" style={{ ...FX_MINI_CARD_SHELL, width: "88px", padding: "5px 8px", flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ height: "5px", width: "46px", borderRadius: "2px", backgroundColor: "var(--border-strong)" }} />
        <BrandIcon name="forward" size={ICON_SM} strokeWidth={FX_STROKE_MONO} color="var(--text-muted)" />
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "3px", alignItems: "center" }}>
      <div className="cowok-fx-anim-up" style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 9px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "9.5px", fontWeight: FW_SEMIBOLD }}>
        <BrandIcon name="check" size={ICON_SM} strokeWidth={FX_STROKE_MONO} color="currentColor" />
        <span>Toast</span>
      </div>
      <div style={{ width: "64px", height: "6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", opacity: 0.7 }} />
    </div>
  );
};
