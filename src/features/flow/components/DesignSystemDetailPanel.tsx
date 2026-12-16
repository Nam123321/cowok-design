// @story 17.11
// @implements AC-04, AC-08 (Expandable Design System DNA Detail Panel & Locked Brand Override Banner)
import React, { useState } from "react";
import type { z } from "zod";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DesignSystemEntryDto, DesignSystemSwatchSchema } from "../../../lib/validations/design-systems";
import { buildLocalizedDesignSystemSummary } from "./designSystemShowcaseHtml";

type SwatchDto = z.infer<typeof DesignSystemSwatchSchema>;

const SEMIBOLD = 600;
const DETAIL_SWATCH_LIMIT = 6;
const SUMMARY_LINE_HEIGHT = 1.35;
const SWATCH_DOT_DETAIL_PX = 8;

const DesignSystemDetailSwatches: React.FC<{ swatches: SwatchDto[] }> = ({ swatches }) => (
  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
    {swatches.slice(0, DETAIL_SWATCH_LIMIT).map((sw) => (
      <span key={`${sw.role}-${sw.hex}`} style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "9.5px", padding: "2px 5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", color: "var(--text-secondary)" }}>
        <span style={{ width: `${SWATCH_DOT_DETAIL_PX}px`, height: `${SWATCH_DOT_DETAIL_PX}px`, borderRadius: "50%", backgroundColor: sw.hex, border: "1px solid var(--border-default)" }} />
        <span>{sw.hex}</span>
      </span>
    ))}
  </div>
);

const DesignSystemLockBanner: React.FC<{ onConfirm: () => void; onCancel: () => void }> = ({ onConfirm, onCancel }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="design-system-lock-override-confirm" style={{ padding: "6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-warning)", backgroundColor: "var(--state-warning-soft, var(--bg-elevated))", display: "flex", flexDirection: "column", gap: "5px" }}>
      <span style={{ fontSize: "10.5px", color: "var(--text-primary)" }}>
        {t("designSystems.lockedBrandWarning", "Nhận diện thương hiệu đang được khóa. Xác nhận ghi đè bộ token này?")}
      </span>
      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
        <button type="button" data-testid="design-system-confirm-override-btn" onClick={onConfirm} style={{ height: "22px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "10px", fontWeight: SEMIBOLD, cursor: "pointer" }}>
          {t("designSystems.confirmOverride", "Xác nhận ghi đè")}
        </button>
        <button type="button" onClick={onCancel} style={{ height: "22px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", fontSize: "10px", cursor: "pointer" }}>
          {t("common.cancel", "Hủy")}
        </button>
      </div>
    </div>
  );
};

const DesignSystemDetailActions: React.FC<{
  busyAction: string | null;
  onTryCanvas: () => void;
  onApplyProject: () => void;
  onSendAgent: () => void;
}> = ({ busyAction, onTryCanvas, onApplyProject, onSendAgent }) => {
  const { t } = useTranslation();
  const isBusy = Boolean(busyAction);
  return (
    <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
      <button type="button" data-testid="design-system-try-canvas-btn" disabled={isBusy} onClick={onTryCanvas} style={{ height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px", fontWeight: SEMIBOLD, cursor: "pointer" }}>
        {t("designSystems.tryCanvas", "Thử trên Canvas")}
      </button>
      <button type="button" data-testid="design-system-apply-project-btn" disabled={isBusy} onClick={onApplyProject} style={{ height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "10.5px", fontWeight: SEMIBOLD, cursor: "pointer" }}>
        {t("designSystems.applyProject", "Áp dụng cho dự án")}
      </button>
      <button type="button" data-testid="design-system-send-agent-btn" onClick={onSendAgent} style={{ height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", fontSize: "10.5px", fontWeight: SEMIBOLD, cursor: "pointer" }}>
        {t("designSystems.sendAgent", "Gửi Agent")}
      </button>
    </div>
  );
};

export const DesignSystemDetailPanel: React.FC<{
  entry: DesignSystemEntryDto;
  busyAction: string | null;
  lockConflict: boolean;
  feedbackMsg: string | null;
  actionError?: string | null;
  onTryCanvas: () => void;
  onApplyProject: (confirmOverride: boolean) => void;
  onCancelConflict: () => void;
  onSendAgent: () => void;
  onClose: () => void;
}> = (p) => {
  const { t } = useTranslation();
  const [showRawNote, setShowRawNote] = useState(false);
  return (
    <div data-testid="design-system-detail-panel" style={{ display: "flex", flexDirection: "column", gap: "7px", padding: "8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <strong style={{ fontSize: "11.5px", fontWeight: SEMIBOLD, color: "var(--text-primary)" }}>{p.entry.title}</strong>
        <button type="button" aria-label={t("common.close", "Đóng")} onClick={p.onClose} style={{ border: "none", background: "transparent", color: "var(--text-muted)", fontSize: "10.5px", cursor: "pointer", padding: "0 4px" }}>×</button>
      </div>
      <p data-testid="design-system-localized-summary" style={{ margin: 0, fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: SUMMARY_LINE_HEIGHT }}>
        {buildLocalizedDesignSystemSummary(p.entry, t)}
      </p>
      {p.entry.summary && (
        <div>
          <button type="button" onClick={() => setShowRawNote((v) => !v)} style={{ border: "none", background: "transparent", padding: 0, fontSize: "9.5px", color: "var(--action-primary)", cursor: "pointer", textDecoration: "underline" }}>
            {showRawNote ? t("designSystems.hideOriginalNotes", "Ẩn ghi chú gốc") : t("designSystems.originalNotesToggle", "Xem ghi chú gốc (DESIGN.md)")}
          </button>
          {showRawNote && <p style={{ margin: "4px 0 0", fontSize: "10px", color: "var(--text-muted)", lineHeight: SUMMARY_LINE_HEIGHT }}>{p.entry.summary}</p>}
        </div>
      )}
      <DesignSystemDetailSwatches swatches={p.entry.palette.swatches} />
      <div style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
        {`${p.entry.typography.headingFont} / ${p.entry.typography.bodyFont}`}
      </div>
      {p.entry.dos[0] && <div style={{ fontSize: "10px", color: "var(--text-secondary)" }}>{`${t("designSystems.doLabel", "Nên làm")}: ${p.entry.dos[0]}`}</div>}
      {p.entry.donts[0] && <div style={{ fontSize: "10px", color: "var(--state-warning)" }}>{`${t("designSystems.dontLabel", "Tránh")}: ${p.entry.donts[0]}`}</div>}
      {p.lockConflict && <DesignSystemLockBanner onConfirm={() => p.onApplyProject(true)} onCancel={p.onCancelConflict} />}
      {p.actionError && <div role="alert" data-testid="design-system-error" style={{ fontSize: "10px", color: "var(--state-danger)" }}>{p.actionError}</div>}
      {p.feedbackMsg && <div data-testid="design-system-feedback" style={{ fontSize: "10px", color: "var(--state-success)" }}>{p.feedbackMsg}</div>}
      <DesignSystemDetailActions busyAction={p.busyAction} onTryCanvas={p.onTryCanvas} onApplyProject={() => p.onApplyProject(false)} onSendAgent={p.onSendAgent} />
    </div>
  );
};
