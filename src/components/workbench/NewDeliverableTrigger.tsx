// @implements Chat Input Deliverable Trigger, Intent Chip & Smart Context-Aware Session Creation Popover
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import type {
  DeliverableKind,
  SessionCreationMode,
} from "@/lib/validations/deliverables";

export interface DeliverableIntentSelection {
  kind: DeliverableKind;
  sessionMode: SessionCreationMode;
}

const POPOVER_Z_INDEX = 65;
const SEMIBOLD_WEIGHT = 600;
const ICON_SM = 11;
const ICON_MD = 13;
const STROKE_DEFAULT = 1.85;

const DELIVERABLE_KIND_OPTIONS: ReadonlyArray<{
  kind: DeliverableKind;
  icon: string;
  labelKey: string;
  defaultLabel: string;
  chipKey: string;
  defaultChip: string;
  testId: string;
}> = [
  { kind: "deck", icon: "layers", labelKey: "chat.newDeliverable.kindDeck", defaultLabel: "Presentation", chipKey: "chat.newDeliverable.chipDeck", defaultChip: "Presentation mới (kế thừa Brand)", testId: "new-deliverable-kind-deck" },
  { kind: "website", icon: "globe", labelKey: "chat.newDeliverable.kindWebsite", defaultLabel: "Website", chipKey: "chat.newDeliverable.chipWebsite", defaultChip: "Website mới (kế thừa Brand)", testId: "new-deliverable-kind-website" },
  { kind: "app", icon: "workflow", labelKey: "chat.newDeliverable.kindApp", defaultLabel: "Web App", chipKey: "chat.newDeliverable.chipApp", defaultChip: "Web App mới (kế thừa Brand)", testId: "new-deliverable-kind-app" },
];

const POPOVER_CARD_STYLE: React.CSSProperties = {
  position: "absolute",
  bottom: "calc(100% + 6px)",
  left: 0,
  minWidth: "248px",
  maxWidth: "320px",
  padding: "6px",
  borderRadius: "var(--radius-md)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-lg)",
  zIndex: POPOVER_Z_INDEX,
  display: "flex",
  flexDirection: "column",
  gap: "3px",
};

const MENU_ROW_BTN_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "6px 9px",
  borderRadius: "var(--radius-xs)",
  border: "none",
  backgroundColor: "transparent",
  color: "var(--text-primary)",
  fontSize: "11.5px",
  fontWeight: 500,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  cursor: "pointer",
  textAlign: "left",
};

const TRIGGER_BASE_STYLE: React.CSSProperties = {
  width: "24px",
  height: "24px",
  padding: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: "var(--radius-xs)",
  cursor: "pointer",
};

const TOOLTIP_PILL_STYLE: React.CSSProperties = {
  position: "absolute",
  bottom: "calc(100% + 6px)",
  left: 0,
  padding: "4px 8px",
  borderRadius: "var(--radius-xs)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  color: "var(--text-primary)",
  boxShadow: "var(--shadow-lg)",
  fontSize: "10.5px",
  fontWeight: 500,
  whiteSpace: "nowrap",
  pointerEvents: "none",
  zIndex: POPOVER_Z_INDEX,
};

export const DeliverableIntentChip: React.FC<{
  kind: DeliverableKind;
  onDismiss: () => void;
}> = ({ kind, onDismiss }) => {
  const { t } = useTranslation();
  const meta = DELIVERABLE_KIND_OPTIONS.find((opt) => opt.kind === kind) ?? DELIVERABLE_KIND_OPTIONS[0]!;
  return (
    <span
      data-testid="chat-deliverable-intent-chip"
      data-deliverable-kind={kind}
      style={{ fontSize: "10.5px", fontWeight: SEMIBOLD_WEIGHT, padding: "2px 8px", borderRadius: "var(--radius-pill)", display: "inline-flex", alignItems: "center", gap: "5px", backgroundColor: "var(--bg-selected)", border: "1px solid var(--action-primary)", color: "var(--action-primary)" }}
    >
      <BrandIcon name={meta.icon} size={ICON_SM} strokeWidth={STROKE_DEFAULT} color="currentColor" />
      <span>{t(meta.chipKey, meta.defaultChip)}</span>
      <button type="button" data-testid="chat-deliverable-intent-dismiss-btn" aria-label={t("common.close", "Đóng")} onClick={onDismiss} style={{ border: "none", background: "transparent", color: "currentColor", cursor: "pointer", padding: 0, fontSize: "12px", lineHeight: 1 }}>×</button>
    </span>
  );
};

const DeliverableKindMenu: React.FC<{
  ariaLabel: string;
  onPickKind: (kind: DeliverableKind) => void;
}> = ({ ariaLabel, onPickKind }) => {
  const { t } = useTranslation();
  return (
    <div role="menu" data-testid="chat-new-deliverable-menu" aria-label={ariaLabel} style={{ ...POPOVER_CARD_STYLE, minWidth: "184px" }}>
      {DELIVERABLE_KIND_OPTIONS.map((opt) => (
        <button key={opt.kind} type="button" role="menuitem" data-testid={opt.testId} onClick={() => onPickKind(opt.kind)} style={MENU_ROW_BTN_STYLE}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <BrandIcon name={opt.icon} size={ICON_MD} strokeWidth={STROKE_DEFAULT} color="var(--action-primary)" />
            <span>{t(opt.labelKey, opt.defaultLabel)}</span>
          </span>
        </button>
      ))}
    </div>
  );
};

const SmartSessionChoiceButton: React.FC<{
  testId: string;
  label: string;
  subtitle?: string;
  primary?: boolean;
  subtle?: boolean;
  onClick: () => void;
}> = ({ testId, label, subtitle, primary, subtle, onClick }) => {
  let style: React.CSSProperties = { ...MENU_ROW_BTN_STYLE, border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-elevated)" };
  if (primary) {
    style = { ...MENU_ROW_BTN_STYLE, backgroundColor: "var(--bg-selected)", border: "1px solid var(--action-primary)", color: "var(--action-primary)", fontWeight: SEMIBOLD_WEIGHT, flexDirection: "column", alignItems: "flex-start", gap: "2px" };
  } else if (subtle) {
    style = { ...MENU_ROW_BTN_STYLE, fontSize: "10.5px", color: "var(--text-secondary)", padding: "4px 6px" };
  }
  return (
    <button type="button" data-testid={testId} onClick={onClick} style={style}>
      <span>{label}</span>
      {subtitle && <span style={{ fontSize: "10px", fontWeight: 500, color: "var(--text-secondary)" }}>{subtitle}</span>}
    </button>
  );
};

const SmartSessionPopover: React.FC<{ onChoose: (mode: SessionCreationMode) => void }> = ({ onChoose }) => {
  const { t } = useTranslation();
  return (
    <div role="dialog" data-testid="smart-session-creation-popover" aria-label={t("chat.newDeliverable.smartSessionTitle", "Chọn cách tạo phiên làm việc mới")} style={{ ...POPOVER_CARD_STYLE, minWidth: "272px", padding: "8px", gap: "5px" }}>
      <div style={{ fontSize: "11px", fontWeight: SEMIBOLD_WEIGHT, color: "var(--text-primary)", padding: "2px 4px" }}>
        {t("chat.newDeliverable.smartSessionTitle", "Chọn cách bắt đầu ấn phẩm mới")}
      </div>
      <SmartSessionChoiceButton testId="smart-session-new-clean-btn" label={t("chat.newDeliverable.smartNewClean", "Mở phiên Chat mới sạch (kế thừa Brand dự án)")} subtitle={t("chat.newDeliverable.smartRecommendedBadge", "Khuyên dùng · Không lẫn ngữ cảnh cũ")} primary onClick={() => onChoose("new_clean")} />
      <SmartSessionChoiceButton testId="smart-session-carryover-btn" label={t("chat.newDeliverable.smartCarryover", "Phiên mới + Mang theo tóm tắt ý tưởng vừa bàn")} onClick={() => onChoose("new_carryover")} />
      <SmartSessionChoiceButton testId="smart-session-stay-current-btn" label={t("chat.newDeliverable.smartStayCurrent", "Tạo ngay tại phiên chat này")} subtle onClick={() => onChoose("current_session")} />
    </div>
  );
};

function useDismissOnOutsideOrEscape(wrapRef: React.RefObject<HTMLDivElement | null>, active: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, onClose, wrapRef]);
}

function useDeliverableTriggerState(
  conversationMessageCount: number,
  onSelect: (selection: DeliverableIntentSelection) => void
) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [pendingKind, setPendingKind] = useState<DeliverableKind | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useDismissOnOutsideOrEscape(wrapRef, menuOpen || Boolean(pendingKind), () => {
    setMenuOpen(false);
    setPendingKind(null);
  });

  const handlePickKind = (kind: DeliverableKind) => {
    setMenuOpen(false);
    if (conversationMessageCount <= 0) {
      setPendingKind(null);
      onSelect({ kind, sessionMode: "current_session" });
      return;
    }
    setPendingKind(kind);
  };

  const handleSmartChoice = (sessionMode: SessionCreationMode) => {
    if (!pendingKind) return;
    const picked = pendingKind;
    setPendingKind(null);
    onSelect({ kind: picked, sessionMode });
  };

  return { menuOpen, setMenuOpen, hovered, setHovered, pendingKind, setPendingKind, wrapRef, handlePickKind, handleSmartChoice };
}

const NewDeliverableButtonWithTooltip: React.FC<{
  triggerLabel: string;
  triggerTooltip: string;
  expanded: boolean;
  isHighlighted: boolean;
  showTooltip: boolean;
  onHoverChange: (next: boolean) => void;
  onToggle: () => void;
}> = (p) => {
  const btnStyle: React.CSSProperties = {
    ...TRIGGER_BASE_STYLE,
    border: p.isHighlighted ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
    backgroundColor: p.isHighlighted ? "var(--bg-selected)" : "var(--bg-subtle)",
    color: p.isHighlighted ? "var(--action-primary)" : "var(--text-secondary)",
  };
  return (
    <>
      <button
        type="button"
        data-testid="chat-new-deliverable-btn"
        aria-haspopup="menu"
        aria-expanded={p.expanded}
        aria-label={p.triggerLabel}
        title={p.triggerTooltip}
        onMouseEnter={() => p.onHoverChange(true)}
        onMouseLeave={() => p.onHoverChange(false)}
        onFocus={() => p.onHoverChange(true)}
        onBlur={() => p.onHoverChange(false)}
        onClick={p.onToggle}
        style={btnStyle}
      >
        <BrandIcon name="deliverable-grid-plus" size={ICON_MD} strokeWidth={STROKE_DEFAULT} color="currentColor" />
      </button>
      {p.showTooltip && (
        <span role="tooltip" data-testid="chat-new-deliverable-tooltip" style={TOOLTIP_PILL_STYLE}>
          {p.triggerTooltip}
        </span>
      )}
    </>
  );
};

export const NewDeliverableTrigger: React.FC<{
  conversationMessageCount: number;
  activeIntent: DeliverableKind | null;
  onSelect: (selection: DeliverableIntentSelection) => void;
}> = ({ conversationMessageCount, activeIntent, onSelect }) => {
  const { t } = useTranslation();
  const state = useDeliverableTriggerState(conversationMessageCount, onSelect);
  const triggerLabel = t("chat.newDeliverable.triggerBtn", "Ấn phẩm mới");
  const triggerTooltip = t("chat.newDeliverable.triggerTooltip", "Tạo ấn phẩm mới cùng Brand dự án (Presentation / Website / Web App)");
  const isHighlighted = Boolean(state.menuOpen || state.pendingKind || activeIntent);

  return (
    <div ref={state.wrapRef} style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
      <NewDeliverableButtonWithTooltip
        triggerLabel={triggerLabel}
        triggerTooltip={triggerTooltip}
        expanded={state.menuOpen || Boolean(state.pendingKind)}
        isHighlighted={isHighlighted}
        showTooltip={state.hovered && !state.menuOpen && !state.pendingKind}
        onHoverChange={state.setHovered}
        onToggle={() => { state.setPendingKind(null); state.setMenuOpen((prev) => !prev); }}
      />
      {state.menuOpen && <DeliverableKindMenu ariaLabel={triggerLabel} onPickKind={state.handlePickKind} />}
      {state.pendingKind && <SmartSessionPopover onChoose={state.handleSmartChoice} />}
    </div>
  );
};
