// @story 07.1, 17.3, 17.5
// @implements AC-01..AC-04 (Layer 1 Issue Cards, Technical Details & Readiness Footer Actions)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { QcIssue } from "../../lib/validations/visual-qc";
import { ACTION_BTN_STYLE } from "./ReadinessSpecSections";
import { resolveIssueCopy, resolveSeverityStyle } from "./readiness-rule-copy";

const ICON_XS = 11;
const STROKE_MONO = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const COMPACT_LINE_HEIGHT = 1.25;

const RULE_ALIAS_TEST_IDS: Readonly<Record<string, string>> = {
  R48_CSS_BACKDROP_ROOT_TRAP: "qc-rule-r48-backdrop-root",
  R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK: "qc-rule-r49-canvas-cleanup",
  R50_TEXT_SPLIT_A11Y_PARITY: "qc-rule-r50-text-split-a11y",
  R51_GPU_ONLY_MOTION_PROPERTY_LINT: "qc-rule-r51-gpu-motion",
  R52_EXTERNAL_CDN_EGRESS_GUARD: "qc-rule-r52-cdn-egress",
  R53_REDUCED_MOTION_ACTIVE_GUARD: "qc-rule-r53-reduced-motion",
  R54_SHORT_WIDE_VIEWPORT_FIT: "qc-rule-r54-short-wide",
};

const TechnicalDetailsBlock: React.FC<{ issue: QcIssue }> = ({ issue }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <details data-testid={`readiness-issue-details-${issue.id}`} style={{ fontSize: "11px", color: "var(--text-muted)" }}>
      <summary style={{ cursor: "pointer", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
        {t("visualQc.technicalDetailsToggle", "Xem chi tiết kỹ thuật")}
      </summary>
      <div style={{ marginTop: "6px", padding: "8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", fontFamily: "var(--font-mono)", display: "flex", flexDirection: "column", gap: "4px", color: "var(--text-secondary)" }}>
        <span>{t("visualQc.technicalRuleLabel", "Mã quy tắc")}: {issue.ruleId}</span>
        <span>{t("visualQc.technicalViewportLabel", "Khung hình")}: {`${formatNumber(issue.viewportWidth)}px`}</span>
        <span>{t("visualQc.technicalDetailLabel", "Chi tiết")}: {issue.message}</span>
      </div>
    </details>
  );
};

const ReadinessIssueCard: React.FC<{
  issue: QcIssue;
  isCommentAdded: boolean;
  onAddComment: () => void;
  onRunQc: () => void;
  onDeterministicFix: () => void;
}> = ({ issue, isCommentAdded, onAddComment, onRunQc, onDeterministicFix }) => {
  const { t } = useTranslation();
  const pill = resolveSeverityStyle(issue.severity, t);
  const copy = resolveIssueCopy(issue.ruleId, t);
  const showDirectAction = issue.deterministicFixable || issue.ruleId.startsWith("R26_");
  const actionLabel = issue.deterministicFixable
    ? t("visualQc.actionAutoFix", "Tự động sửa ngay")
    : t("visualQc.actionHtmlCheck", "Chạy kiểm tra nhanh HTML");
  return (
    <div data-testid={`readiness-issue-${issue.id}`} style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontSize: "12px" }}>
      {RULE_ALIAS_TEST_IDS[issue.ruleId] && <span data-testid={RULE_ALIAS_TEST_IDS[issue.ruleId]} style={{ display: "none" }} />}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <span data-testid={`readiness-issue-severity-${issue.id}`} style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: "var(--radius-pill)", border: `1px solid ${pill.borderColor}`, backgroundColor: pill.backgroundColor, color: pill.color, fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, whiteSpace: "nowrap" }}>{pill.label}</span>
          <strong style={{ color: "var(--text-primary)", fontWeight: FONT_WEIGHT_SEMIBOLD }}>{copy.title}</strong>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <button type="button" data-testid={`readiness-issue-add-comment-${issue.id}`} onClick={onAddComment} style={{ ...ACTION_BTN_STYLE, display: "inline-flex", alignItems: "center", gap: "4px", borderColor: isCommentAdded ? "var(--state-success)" : "var(--border-default)", backgroundColor: isCommentAdded ? "var(--state-success-soft)" : "var(--bg-workspace)", color: isCommentAdded ? "var(--state-success)" : "var(--text-primary)" }}>
            {isCommentAdded && <BrandIcon name="check" size={ICON_XS} strokeWidth={STROKE_MONO} color="currentColor" />}
            <span>{isCommentAdded ? t("visualQc.addedToCommentBtn", "Đã thêm vào Chat") : t("visualQc.addToCommentBtn", "Yêu cầu Agent xử lý")}</span>
          </button>
          {showDirectAction && (
            <button type="button" data-testid={`readiness-issue-action-${issue.id}`} onClick={() => (issue.deterministicFixable ? onDeterministicFix() : onRunQc())} style={ACTION_BTN_STYLE}>
              {actionLabel}
            </button>
          )}
        </div>
      </div>
      <p style={{ margin: 0, color: "var(--text-secondary)", lineHeight: COMPACT_LINE_HEIGHT }}>{copy.hint}</p>
      <TechnicalDetailsBlock issue={issue} />
    </div>
  );
};

const Layer1SectionBadge: React.FC<{ hasRun: boolean; isEmpty: boolean }> = ({ hasRun, isEmpty }) => {
  const { t } = useTranslation();
  if (!isEmpty) return null;
  if (hasRun) {
    return (
      <span data-testid="qc-layer1-pass-badge" style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 8px", borderRadius: "var(--radius-pill)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, border: "1px solid var(--state-success)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)" }}>
        <BrandIcon name="check" size={ICON_XS} strokeWidth={STROKE_MONO} color="currentColor" />
        <span>{t("specQc.statusPassFriendly", "Đạt chuẩn")}</span>
      </span>
    );
  }
  return (
    <span data-testid="qc-layer1-pending-badge" style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 8px", borderRadius: "var(--radius-pill)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)" }}>
      <span>{t("visualQc.verdictPendingFriendly", "Chưa kiểm tra")}</span>
    </span>
  );
};

export const ReadinessIssueList: React.FC<{
  hasRun: boolean;
  issues: QcIssue[];
  addedCommentIds: Record<string, boolean>;
  onAddIssueComment: (issue: QcIssue) => void;
  onRunQc: () => void;
  onDeterministicFix: () => void;
}> = ({ hasRun, issues, addedCommentIds, onAddIssueComment, onRunQc, onDeterministicFix }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="qc-layer1-section" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <span style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {`${t("specQc.layer1Title", "Tầng 1 — Chuẩn kỹ thuật & Runtime (R01–R54)")} (${formatNumber(issues.length)})`}
        </span>
        <Layer1SectionBadge hasRun={hasRun} isEmpty={issues.length === 0} />
      </div>
      {issues.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "240px", overflowY: "auto" }}>
          {issues.map((issue) => (
            <ReadinessIssueCard key={issue.id} issue={issue} isCommentAdded={Boolean(addedCommentIds[`l1:${issue.id}`])} onAddComment={() => onAddIssueComment(issue)} onRunQc={onRunQc} onDeterministicFix={onDeterministicFix} />
          ))}
        </div>
      )}
    </div>
  );
};

export const ReadinessFooterActions: React.FC<{
  isRunning: boolean;
  deterministicCount: number;
  onRunQc: () => void;
  onDeterministicFix: () => void;
}> = ({ isRunning, deterministicCount, onRunQc, onDeterministicFix }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
      <button type="button" data-testid="readiness-rerun-button" disabled={isRunning} onClick={onRunQc} style={{ height: "30px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: isRunning ? "wait" : "pointer" }}>
        {t("visualQc.rerunAudit", "Chạy lại kiểm tra")}
      </button>
      {deterministicCount > 0 && (
        <button type="button" data-testid="readiness-autofix-button" onClick={onDeterministicFix} style={{ height: "30px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}>
          {`${t("visualQc.fixDeterministicAll", "Tự động sửa nhanh")} (${formatNumber(deterministicCount)})`}
        </button>
      )}
    </div>
  );
};
