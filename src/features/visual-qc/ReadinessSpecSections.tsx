// @story 07.1, 17.3, 17.5
// @implements AC-01..AC-04 (Readiness Metrics, Flow Completeness & Layer 2 Spec-Compiled Sections)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { DeclaredDisplayMode, DesignExceptionWaiver, SpecQcRuleEvaluation } from "../../lib/validations/brand-assets";
import { resolveEffectiveSeverityForProvenance } from "../../lib/validations/brand-assets";
import type { FlowCompletenessReport, QcRunResponseData } from "../../lib/validations/visual-qc";
import {
  DEFAULT_WAIVER_AUDIT_PATH,
  type ReadinessVerdictKey,
  localizeSpecRuleMessage,
  resolveDynamicSeverityTone,
  resolveVerdictPresentation,
} from "./readiness-rule-copy";

const ICON_XS = 11;
const ICON_SM = 14;
const ICON_MD = 16;
const STROKE_MONO = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_BOLD = 700;
const PERCENT_MULTIPLIER = 100;
const PERCENT_DECIMALS = 1;
const COMPACT_LINE_HEIGHT = 1.25;
const LONG_VALUE_THRESHOLD = 10;

export const ACTION_BTN_STYLE: React.CSSProperties = {
  height: "24px",
  padding: "0 9px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--action-primary)",
  backgroundColor: "var(--bg-selected)",
  color: "var(--action-primary)",
  fontSize: "11px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const ReadinessMetricTile: React.FC<{ label: string; value: string; testId: string; accent?: string; dataVerdict?: ReadinessVerdictKey }> = ({
  label, value, testId, accent, dataVerdict,
}) => (
  <div data-testid={testId} data-verdict={dataVerdict} style={{ display: "flex", flexDirection: "column", gap: "4px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", minWidth: 0, overflow: "hidden" }}>
    <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{label}</span>
    <strong style={{ fontSize: value.length > LONG_VALUE_THRESHOLD ? "12px" : "16px", lineHeight: COMPACT_LINE_HEIGHT, overflowWrap: "anywhere", color: accent ?? "var(--text-primary)" }}>{value}</strong>
  </div>
);

export const ReadinessHeader: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <BrandIcon name="layers" size={ICON_MD} strokeWidth={STROKE_MONO} />
        <h2 style={{ margin: 0, fontSize: "15px", fontWeight: FONT_WEIGHT_BOLD }}>{t("visualQc.readinessTitle", "Kiểm tra sẵn sàng dự án")}</h2>
      </div>
      <button type="button" data-testid="close-readiness-modal-button" onClick={onClose} aria-label={t("visualQc.closeReadiness", "Đóng")} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: "28px", height: "28px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", cursor: "pointer" }}>
        <BrandIcon name="close" size={ICON_SM} strokeWidth={STROKE_MONO} />
      </button>
    </div>
  );
};

export const UnverifiedBrowserBanner: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div data-testid="qc-unverified-no-browser-badge" style={{ display: "flex", alignItems: "flex-start", gap: "8px", padding: "10px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--state-warning)", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, lineHeight: COMPACT_LINE_HEIGHT }}>
      <BrandIcon name="warning" size={ICON_SM} strokeWidth={STROKE_MONO} />
      <span>{t("visualQc.unverifiedBanner", "Chưa tìm thấy trình duyệt kiểm tra cục bộ — hệ thống đã kiểm tra nhanh bố cục HTML nhưng chưa đo được độ khớp ảnh chụp thực tế.")}</span>
    </div>
  );
};

export const FlowCompletenessSection: React.FC<{ report: FlowCompletenessReport }> = ({ report }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const missingCount = Object.keys(report.missingSubstates).length;
  return (
    <div data-testid="qc-flow-completeness-section" style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", fontSize: "12px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: FONT_WEIGHT_SEMIBOLD }}>
        <span>{t("visualQc.flowCompletenessTitle", "Độ đầy đủ luồng thao tác")}</span>
        <span style={{ color: report.isComplete ? "var(--state-success)" : "var(--state-danger)" }}>
          {report.isComplete ? t("visualQc.flowComplete", "Đầy đủ") : t("visualQc.flowIncomplete", "Còn thiếu sót")}
        </span>
      </div>
      <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", color: "var(--text-secondary)" }}>
        <span>{t("visualQc.deadEndCtas", "Nút bấm chưa nối đích")}: <strong>{formatNumber(report.deadEndCtas.length)}</strong></span>
        <span>{t("visualQc.orphanScreens", "Màn hình tách rời")}: <strong>{formatNumber(report.orphanScreens.length)}</strong></span>
        <span>{t("visualQc.missingSubstates", "Thiếu trạng thái dữ liệu")}: <strong>{formatNumber(missingCount)}</strong></span>
      </div>
    </div>
  );
};

const SpecRuleHeaderStrip: React.FC<{ item: SpecQcRuleEvaluation }> = ({ item }) => {
  const { t } = useTranslation();
  const effectiveSeverity = item.effectiveSeverity || resolveEffectiveSeverityForProvenance(item.provenanceStatus);
  const pill = resolveDynamicSeverityTone(item.provenanceStatus, effectiveSeverity, item.status, t);
  const isWaived = item.status === "PASS_WITH_USER_WAIVER";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
      <code style={{ fontWeight: FONT_WEIGHT_BOLD, color: "var(--text-primary)" }}>{item.ruleCode}</code>
      <span style={{ padding: "1px 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-secondary)", fontFamily: "var(--font-mono)", fontSize: "10.5px" }}>{item.modeId}</span>
      <span data-testid={`spec-rule-provenance-${item.ruleCode}-${item.modeId}`} style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 7px", borderRadius: "var(--radius-pill)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, border: `1px solid ${pill.borderColor}`, backgroundColor: pill.backgroundColor, color: pill.color }}>
        {pill.showCheck && <BrandIcon name="check" size={ICON_XS} strokeWidth={STROKE_MONO} color="currentColor" />}
        <span>{pill.label}</span>
      </span>
      {isWaived && (
        <span data-testid={`spec-rule-waiver-badge-${item.ruleCode}-${item.modeId}`} data-status="PASS_WITH_USER_WAIVER" style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 7px", borderRadius: "var(--radius-pill)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, border: "1px solid var(--state-success)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)" }}>
          <BrandIcon name="shield-check" size={ICON_SM} strokeWidth={STROKE_MONO} color="currentColor" />
          <span>{t("specQc.passWithUserWaiver", "PASS_WITH_USER_WAIVER")}</span>
        </span>
      )}
      <span style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{item.sourceSpecKey}</span>
    </div>
  );
};

const SpecRuleEvaluationRow: React.FC<{
  item: SpecQcRuleEvaluation;
  isCommentAdded: boolean;
  onAddComment: () => void;
  onCloseModal: () => void;
  onOpenAuditTrail?: (auditPath: string, waiverId?: string) => void;
}> = ({ item, isCommentAdded, onAddComment, onCloseModal, onOpenAuditTrail }) => {
  const { t } = useTranslation();
  const isWaived = item.status === "PASS_WITH_USER_WAIVER";
  const needsAction = item.status !== "PASS" && !isWaived;
  const isBrandAssetMissing = item.ruleCode.startsWith("R31") || /asset|logo|brand|favicon/i.test(item.message);
  const auditPath = item.auditTrailPath || DEFAULT_WAIVER_AUDIT_PATH;
  const friendlyMessage = localizeSpecRuleMessage(item, t);
  const handleRuleAction = () => {
    if (typeof window !== "undefined") {
      const eventName = isBrandAssetMissing ? "cowok:open-launchpad" : "cowok:prefill-chat-prompt";
      const detail = isBrandAssetMissing
        ? { initialTab: "prd" }
        : { prompt: t("specQc.msgPromptFix", "Khắc phục quy tắc {{rule}} ({{mode}}): {{detail}}", { rule: item.ruleCode, mode: item.modeId, detail: friendlyMessage }) };
      window.dispatchEvent(new CustomEvent(eventName, { detail }));
    }
    onCloseModal();
  };
  return (
    <div data-testid={`spec-rule-eval-${item.ruleCode}-${item.modeId}`} data-rule-code={item.ruleCode} data-mode-id={item.modeId} data-status={item.status} style={{ display: "flex", flexDirection: "column", gap: "5px", padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontSize: "11.5px" }}>
      <SpecRuleHeaderStrip item={item} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <span style={{ color: "var(--text-secondary)" }}>{friendlyMessage}</span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0, flexWrap: "wrap" }}>
          {needsAction && (
            <button type="button" data-testid={`spec-rule-add-comment-${item.ruleCode}-${item.modeId}`} onClick={onAddComment} style={{ ...ACTION_BTN_STYLE, display: "inline-flex", alignItems: "center", gap: "4px", borderColor: isCommentAdded ? "var(--state-success)" : "var(--border-default)", backgroundColor: isCommentAdded ? "var(--state-success-soft)" : "var(--bg-workspace)", color: isCommentAdded ? "var(--state-success)" : "var(--text-primary)" }}>
              {isCommentAdded && <BrandIcon name="check" size={ICON_XS} strokeWidth={STROKE_MONO} color="currentColor" />}
              <span>{isCommentAdded ? t("visualQc.addedToCommentBtn", "Đã thêm vào Chat") : t("visualQc.addToCommentBtn", "Yêu cầu Agent xử lý")}</span>
            </button>
          )}
          {needsAction && isBrandAssetMissing && (
            <button type="button" data-testid={`spec-rule-action-${item.ruleCode}-${item.modeId}`} onClick={handleRuleAction} style={ACTION_BTN_STYLE}>
              {t("specQc.actionUploadLogo", "Tải tệp thương hiệu")}
            </button>
          )}
          {isWaived && (
            <button type="button" data-testid={`spec-rule-waiver-audit-link-${item.ruleCode}-${item.modeId}`} onClick={() => onOpenAuditTrail?.(auditPath, item.waiverId ?? undefined)} style={{ border: "none", backgroundColor: "transparent", padding: 0, cursor: "pointer", color: "var(--action-primary)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, textDecoration: "underline" }}>
              {t("specQc.viewWaiverAuditTrail", "Xem biên bản ngoại lệ")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const DeclaredModesStrip: React.FC<{ modes: DeclaredDisplayMode[]; formatNumber: (n: number) => string }> = ({ modes, formatNumber }) => {
  const { t } = useTranslation();
  if (modes.length === 0) return null;
  return (
    <div data-testid="qc-declared-modes-list" style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
      <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{`${t("specQc.declaredModesLabel", "Chế độ hiển thị khai báo")} (${formatNumber(modes.length)}):`}</span>
      {modes.map((mode) => (
        <span key={mode.id} data-testid={`qc-declared-mode-chip-${mode.id}`} style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", padding: "2px 7px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)" }}>{mode.label}</span>
      ))}
    </div>
  );
};

export const SpecCompiledLayer2Section: React.FC<{
  declaredModes: DeclaredDisplayMode[];
  evaluations: SpecQcRuleEvaluation[];
  activeWaivers: DesignExceptionWaiver[];
  addedCommentIds: Record<string, boolean>;
  onAddRuleComment: (key: string, item: SpecQcRuleEvaluation) => void;
  onCloseModal: () => void;
  onOpenAuditTrail?: (auditPath: string, waiverId?: string) => void;
}> = ({ declaredModes, evaluations, activeWaivers, addedCommentIds, onAddRuleComment, onCloseModal, onOpenAuditTrail }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (declaredModes.length === 0 && evaluations.length === 0) return null;
  return (
    <div data-testid="qc-layer2-spec-rules-section" style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <span style={{ fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{`${t("specQc.layer2Title", "Tầng 2 — Luật động biên dịch từ Spec (R31–R36)")} (${formatNumber(evaluations.length)})`}</span>
        {activeWaivers.length > 0 && (
          <span data-testid="qc-active-waivers-count" style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: "2px 8px", borderRadius: "var(--radius-pill)", border: "1px solid var(--state-success)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)" }}>
            {`${formatNumber(activeWaivers.length)} ${t("specQc.activeWaiversUnit", "ngoại lệ đang hiệu lực")}`}
          </span>
        )}
      </div>
      <DeclaredModesStrip modes={declaredModes} formatNumber={formatNumber} />
      <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "200px", overflowY: "auto" }}>
        {evaluations.map((item) => {
          const rowKey = `${item.ruleCode}-${item.modeId}-${item.waiverId ?? "none"}`;
          return <SpecRuleEvaluationRow key={rowKey} item={item} isCommentAdded={Boolean(addedCommentIds[rowKey])} onAddComment={() => onAddRuleComment(rowKey, item)} onCloseModal={onCloseModal} onOpenAuditTrail={onOpenAuditTrail} />;
        })}
      </div>
    </div>
  );
};

function countLayer2Findings(runResult: QcRunResponseData | null, evaluations: SpecQcRuleEvaluation[]) {
  const recorded = new Set((runResult?.issues ?? []).map((i) => i.ruleId));
  let blockers = 0;
  let warnings = 0;
  for (const item of evaluations) {
    if (item.status === "PASS" || item.status === "PASS_WITH_USER_WAIVER") continue;
    if (Array.from(recorded).some((rid) => rid.startsWith(item.ruleCode))) continue;
    const eff = item.effectiveSeverity ?? resolveEffectiveSeverityForProvenance(item.provenanceStatus);
    if (eff === "BLOCKER" || item.status === "FAIL" || item.provenanceStatus === "CONFIRMED") blockers += 1;
    else warnings += 1;
  }
  return { blockers, warnings };
}

export const ReadinessMetricsGrid: React.FC<{ runResult: QcRunResponseData | null; specRuleEvaluations?: SpecQcRuleEvaluation[] }> = ({
  runResult,
  specRuleEvaluations = [],
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const activeVerdict = runResult?.effectiveVerdict ?? runResult?.verdict;
  const verdict = resolveVerdictPresentation(activeVerdict, t);
  const layer2 = countLayer2Findings(runResult, specRuleEvaluations);
  const p0Count = (runResult?.p0Count ?? 0) + layer2.blockers;
  const p1Count = (runResult?.p1Count ?? 0) + layer2.warnings;
  const ssimLabel = runResult?.ssimScore !== null && runResult?.ssimScore !== undefined
    ? `${formatNumber(runResult.ssimScore * PERCENT_MULTIPLIER, PERCENT_DECIMALS)}%`
    : t("visualQc.ssimUnavailable", "Chưa có");
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))", gap: "8px" }}>
      <ReadinessMetricTile label={t("visualQc.verdictLabel", "Kết quả chung")} value={verdict.label} testId="readiness-metric-verdict" dataVerdict={activeVerdict ?? "PENDING"} accent={verdict.accent} />
      <ReadinessMetricTile label={t("visualQc.p0CountLabel", "Lỗi cần sửa ngay")} value={formatNumber(p0Count)} testId="readiness-metric-p0" accent={p0Count > 0 ? "var(--state-danger)" : undefined} />
      <ReadinessMetricTile label={t("visualQc.p1CountLabel", "Gợi ý cải thiện")} value={formatNumber(p1Count)} testId="readiness-metric-p1" accent={p1Count > 0 ? "var(--state-warning)" : undefined} />
      <ReadinessMetricTile label={t("visualQc.ssimLabel", "Độ khớp hiển thị")} value={ssimLabel} testId="readiness-metric-ssim" />
    </div>
  );
};
