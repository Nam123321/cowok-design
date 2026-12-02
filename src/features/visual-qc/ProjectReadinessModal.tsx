// @story 07.1, 17.3
// @implements AC-01, AC-02, AC-03, AC-04 (Project Readiness Modal with 2-Layer Spec-Compiled Dynamic QC R31..R36 & PASS_WITH_USER_WAIVER)
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import { StructuredCommentEnvelopeSchema } from "../../lib/validations/element-comment";
import type {
  DeclaredDisplayMode,
  DesignExceptionWaiver,
  EffectiveSeverity,
  ProvenanceStatus,
  SpecQcRuleEvaluation,
} from "../../lib/validations/brand-assets";
import { resolveEffectiveSeverityForProvenance } from "../../lib/validations/brand-assets";
import type { FlowCompletenessReport, QcIssue, QcRunResponseData, QcVerdict } from "../../lib/validations/visual-qc";

const ICON_SM = 14;
const ICON_MD = 16;
const STROKE_MONO = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_BOLD = 700;
const PERCENT_MULTIPLIER = 100;
const PERCENT_DECIMALS = 1;
const MODAL_Z_INDEX = 9999;
const COMPACT_LINE_HEIGHT = 1.25;
const LONG_VALUE_THRESHOLD = 10;
const DEFAULT_WAIVER_AUDIT_PATH = ".cowok-design/specs/09_QA_ACCEPTANCE.md#approved-user-design-exceptions";
const LAYER2_RULE_PREFIX = /^R3[1-6](?:_|$)/;

type TranslateFn = (key: string, defaultVal?: string) => string;
type ReadinessVerdictKey = QcVerdict | "PENDING";
interface VerdictPresentation { label: string; accent?: string; }
interface IssueRuleCopy { title: string; hint: string; }
interface SeverityPillStyle { label: string; color: string; backgroundColor: string; borderColor: string; showCheck?: boolean; }

const RULE_COPY_MAP: ReadonlyArray<{
  prefixes: readonly string[];
  titleKey: string;
  titleDefault: string;
  hintKey: string;
  hintDefault: string;
}> = [
  { prefixes: ["R26_"], titleKey: "visualQc.ruleR26Title", titleDefault: "Chưa có trình duyệt kiểm tra ảnh chụp", hintKey: "visualQc.ruleR26Hint", hintDefault: "Hãy cài Chrome hoặc Chromium cục bộ để bật kiểm tra hiển thị thực tế đa màn hình." },
  { prefixes: ["R01_"], titleKey: "visualQc.ruleR01Title", titleDefault: "Các thành phần bị chồng lấn", hintKey: "visualQc.ruleR01Hint", hintDefault: "Một số khối nội dung đang đè lên nhau — hãy tăng khoảng cách hoặc điều chỉnh bố cục." },
  { prefixes: ["R02_", "R03_"], titleKey: "visualQc.ruleOverflowTitle", titleDefault: "Nội dung bị tràn khung hình", hintKey: "visualQc.ruleOverflowHint", hintDefault: "Một phần nội dung vượt quá kích thước màn hình — hãy điều chỉnh lại khoảng cách hoặc kích thước." },
  { prefixes: ["R16_", "R07_", "R08_"], titleKey: "visualQc.ruleR16Title", titleDefault: "Độ tương phản chữ chưa đủ rõ", hintKey: "visualQc.ruleR16Hint", hintDefault: "Màu chữ và màu nền quá gần nhau — hãy tăng độ tương phản để người xem dễ đọc hơn." },
  { prefixes: ["R17_", "R11_"], titleKey: "visualQc.ruleR17Title", titleDefault: "Khung nhúng chưa được bảo vệ an toàn", hintKey: "visualQc.ruleR17Hint", hintDefault: "Khung nhúng bên ngoài cần bật chế độ hộp cát để bảo vệ trang khỏi mã không mong muốn." },
  { prefixes: ["R37_"], titleKey: "visualQc.ruleR37Title", titleDefault: "Nút bấm trên di động quá nhỏ (Luật Fitts)", hintKey: "visualQc.ruleR37Hint", hintDefault: "Một số nút hoặc liên kết trên màn hình nhỏ hơn 44×44px khiến người dùng dễ bấm trượt — hãy tăng vùng chạm tối thiểu 44×44px." },
  { prefixes: ["R38_"], titleKey: "visualQc.ruleR38Title", titleDefault: "Quá nhiều nút cùng hàng dễ gây rối mắt (Luật Hick/Miller)", hintKey: "visualQc.ruleR38Hint", hintDefault: "Thanh điều hướng hoặc công cụ đang bày trên 7 lựa chọn đồng cấp — hãy gom nhóm hoặc đưa các nút phụ vào menu mở rộng." },
];

function resolveVerdictPresentation(verdict: QcVerdict | undefined, t: TranslateFn): VerdictPresentation {
  if (verdict === "PASS") return { label: t("visualQc.verdictPassFriendly", "Đạt chuẩn hiển thị"), accent: "var(--state-success)" };
  if (verdict === "PASS_WITH_USER_WAIVER") return { label: t("specQc.passWithUserWaiver", "Đạt với ngoại lệ người dùng duyệt"), accent: "var(--state-success)" };
  if (verdict === "FAIL") return { label: t("visualQc.verdictFailFriendly", "Cần sửa trước khi xuất"), accent: "var(--state-danger)" };
  if (verdict === "UNVERIFIED_NO_BROWSER") return { label: t("visualQc.verdictUnverifiedFriendly", "Chưa kiểm tra trình duyệt"), accent: "var(--state-warning)" };
  return { label: t("visualQc.verdictPendingFriendly", "Chưa kiểm tra") };
}

function resolveSeverityStyle(severity: QcIssue["severity"], t: TranslateFn): SeverityPillStyle {
  if (severity === "P0") {
    return { label: t("visualQc.severityP0Label", "Lỗi cần sửa"), color: "var(--state-danger)", backgroundColor: "var(--state-danger-soft)", borderColor: "var(--state-danger)" };
  }
  if (severity === "P1") {
    return { label: t("visualQc.severityP1Label", "Gợi ý cải thiện"), color: "var(--state-warning)", backgroundColor: "var(--state-warning-soft)", borderColor: "var(--state-warning)" };
  }
  return { label: t("visualQc.severityP2Label", "Lưu ý nhỏ"), color: "var(--state-info)", backgroundColor: "var(--state-info-soft)", borderColor: "var(--state-info)" };
}

function resolveDynamicSeverityTone(
  provenance: ProvenanceStatus,
  severity: EffectiveSeverity,
  status: SpecQcRuleEvaluation["status"],
  t: TranslateFn
): SeverityPillStyle {
  if (status === "PASS") {
    return { label: t("specQc.statusPassFriendly", "Đạt chuẩn"), color: "var(--state-success)", backgroundColor: "var(--state-success-soft)", borderColor: "var(--state-success)", showCheck: true };
  }
  if (status === "PASS_WITH_USER_WAIVER") {
    return { label: t("specQc.statusWaivedFriendly", "Đạt (có ngoại lệ)"), color: "var(--state-success)", backgroundColor: "var(--state-success-soft)", borderColor: "var(--state-success)", showCheck: true };
  }
  if (severity === "BLOCKER" || provenance === "CONFIRMED") {
    return { label: t("specQc.severityBlockerFriendly", "Cần sửa bắt buộc"), color: "var(--state-danger)", backgroundColor: "var(--state-danger-soft)", borderColor: "var(--state-danger)" };
  }
  if (severity === "WARN" || provenance === "INFERRED") {
    return { label: t("specQc.severityWarnFriendly", "Cảnh báo nên sửa"), color: "var(--state-warning)", backgroundColor: "var(--state-warning-soft)", borderColor: "var(--state-warning)" };
  }
  return { label: t("specQc.severityInfoFriendly", "Gợi ý bổ sung"), color: "var(--state-info)", backgroundColor: "var(--state-info-soft)", borderColor: "var(--state-info)" };
}

function localizeSpecRuleMessage(item: SpecQcRuleEvaluation, t: (k: string, d?: string, p?: Record<string, string>) => string): string {
  const msg = item.message || "";
  const isPass = item.status === "PASS" || item.status === "PASS_WITH_USER_WAIVER";
  if (item.ruleCode.startsWith("R31")) {
    return isPass
      ? t("specQc.msgBrandAssetPass", "Tài sản thương hiệu cho chế độ {{mode}} đã đầy đủ.", { mode: item.modeId })
      : t("specQc.msgBrandAssetMissing", "Chế độ {{mode}} còn thiếu Logo / tài sản nhận diện — tải lên để đạt chuẩn thương hiệu.", { mode: item.modeId });
  }
  if (item.ruleCode.startsWith("R32")) {
    return isPass
      ? t("specQc.msgTypographyPass", "Phông chữ và cỡ chữ cho chế độ {{mode}} đã đạt chuẩn.", { mode: item.modeId })
      : t("specQc.msgTypographyFail", "Chế độ {{mode}} chưa đủ cấu hình phông chữ chuẩn.", { mode: item.modeId });
  }
  if (item.ruleCode.startsWith("R33")) {
    return isPass
      ? t("specQc.msgComponentPass", "Thành phần dùng chung cho chế độ {{mode}} khớp danh mục Component Registry.", { mode: item.modeId })
      : t("specQc.msgComponentFail", "Chế độ {{mode}} có thành phần chưa chuẩn hóa trong Component Registry.", { mode: item.modeId });
  }
  if (item.ruleCode.startsWith("R34")) {
    return isPass
      ? t("specQc.msgLockPass", "Quy tắc khóa giữ nguyên tại chế độ {{mode}} được bảo toàn.", { mode: item.modeId })
      : t("specQc.msgLockFail", "Phát hiện thay đổi đè lên phần tử đã khóa ở chế độ {{mode}}.", { mode: item.modeId });
  }
  if (item.ruleCode.startsWith("R35")) {
    return isPass
      ? t("specQc.msgMotionPass", "Hiệu ứng & trạng thái tương tác cho chế độ {{mode}} đạt chuẩn.", { mode: item.modeId })
      : t("specQc.msgMotionFail", "Chế độ {{mode}} thiếu khai báo hiệu ứng / reduced-motion hợp lệ.", { mode: item.modeId });
  }
  if (item.ruleCode.startsWith("R36")) {
    return isPass
      ? t("specQc.msgStatePass", "Đầy đủ 4 trạng thái hiển thị & hợp đồng dữ liệu ở chế độ {{mode}}.", { mode: item.modeId })
      : t("specQc.msgStateFail", "Chế độ {{mode}} thiếu trạng thái dữ liệu (DEFAULT/LOADING/EMPTY/ERROR).", { mode: item.modeId });
  }
  if (isPass) {
    return t("specQc.msgGenericPass", "Quy tắc {{rule}} cho chế độ {{mode}} đã đạt chuẩn.", { rule: item.ruleCode, mode: item.modeId });
  }
  return msg;
}

function dispatchQcCommentToAgent(opts: {
  id: string;
  ruleCode: string;
  title: string;
  detail: string;
  targetFfId?: string;
  projectId?: string;
}): void {
  if (typeof window === "undefined") return;
  const envelope = StructuredCommentEnvelopeSchema.parse({
    commentId: `qc-${opts.id}-${Date.now()}`,
    projectId: opts.projectId,
    targetType: "html_element",
    elementFfId: opts.targetFfId || `qc-rule:${opts.ruleCode}`,
    coveredFfIds: [],
    domHash: "",
    artifactSha256: "",
    commentBody: opts.detail,
    targetLabel: `${opts.ruleCode} · ${opts.title}`,
  });
  window.dispatchEvent(new CustomEvent("cowok:structured-comment", { detail: envelope }));
}

function resolveIssueCopy(ruleId: string, t: TranslateFn): IssueRuleCopy {
  const matched = RULE_COPY_MAP.find((entry) => entry.prefixes.some((prefix) => ruleId.startsWith(prefix)));
  if (matched) return { title: t(matched.titleKey, matched.titleDefault), hint: t(matched.hintKey, matched.hintDefault) };
  return { title: t("visualQc.ruleGenericTitle", "Cần điều chỉnh hiển thị"), hint: t("visualQc.ruleGenericHint", "Phát hiện điểm chưa tối ưu về bố cục hoặc trải nghiệm — mở chi tiết kỹ thuật bên dưới để kiểm tra.") };
}

function useEscapeClose(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);
}

export interface ProjectReadinessModalProps {
  open: boolean;
  projectId?: string;
  runResult: QcRunResponseData | null;
  isRunning: boolean;
  onClose: () => void;
  onRunQc: () => void;
  onDeterministicFix: () => void;
  declaredModes?: DeclaredDisplayMode[];
  specRuleEvaluations?: SpecQcRuleEvaluation[];
  activeWaivers?: DesignExceptionWaiver[];
  onOpenAuditTrail?: (auditPath: string, waiverId?: string) => void;
}

const ReadinessMetricTile: React.FC<{ label: string; value: string; testId: string; accent?: string; dataVerdict?: ReadinessVerdictKey }> = ({
  label, value, testId, accent, dataVerdict,
}) => (
  <div data-testid={testId} data-verdict={dataVerdict} style={{ display: "flex", flexDirection: "column", gap: "4px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", minWidth: 0, overflow: "hidden" }}>
    <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{label}</span>
    <strong style={{ fontSize: value.length > LONG_VALUE_THRESHOLD ? "12px" : "16px", lineHeight: COMPACT_LINE_HEIGHT, overflowWrap: "anywhere", color: accent ?? "var(--text-primary)" }}>{value}</strong>
  </div>
);

const ReadinessHeader: React.FC<{ onClose: () => void }> = ({ onClose }) => {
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

const UnverifiedBrowserBanner: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div data-testid="qc-unverified-no-browser-badge" style={{ display: "flex", alignItems: "flex-start", gap: "8px", padding: "10px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--state-warning)", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, lineHeight: COMPACT_LINE_HEIGHT }}>
      <BrandIcon name="warning" size={ICON_SM} strokeWidth={STROKE_MONO} />
      <span>{t("visualQc.unverifiedBanner", "Chưa tìm thấy trình duyệt kiểm tra cục bộ — hệ thống đã kiểm tra nhanh bố cục HTML nhưng chưa đo được độ khớp ảnh chụp thực tế.")}</span>
    </div>
  );
};

const FlowCompletenessSection: React.FC<{ report: FlowCompletenessReport }> = ({ report }) => {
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
        {pill.showCheck && <BrandIcon name="check" size={11} strokeWidth={STROKE_MONO} color="currentColor" />}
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

const ACTION_BTN_STYLE: React.CSSProperties = {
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

const SpecRuleEvaluationRow: React.FC<{
  item: SpecQcRuleEvaluation;
  isCommentAdded: boolean;
  onAddComment: () => void;
  onCloseModal: () => void;
  onOpenAuditTrail?: (auditPath: string, waiverId?: string) => void;
}> = ({
  item, isCommentAdded, onAddComment, onCloseModal, onOpenAuditTrail,
}) => {
  const { t } = useTranslation();
  const isWaived = item.status === "PASS_WITH_USER_WAIVER";
  const needsAction = item.status !== "PASS" && !isWaived;
  const isBrandAssetMissing = item.ruleCode.startsWith("R31") || /asset|logo|brand|favicon/i.test(item.message);
  const auditPath = item.auditTrailPath || DEFAULT_WAIVER_AUDIT_PATH;
  const friendlyMessage = localizeSpecRuleMessage(item, t);
  const handleRuleAction = () => {
    if (typeof window !== "undefined") {
      if (isBrandAssetMissing) {
        window.dispatchEvent(new CustomEvent("cowok:open-launchpad", { detail: { initialTab: "prd" } }));
      } else {
        window.dispatchEvent(new CustomEvent("cowok:prefill-chat-prompt", {
          detail: {
            prompt: t("specQc.msgPromptFix", "Khắc phục quy tắc {{rule}} ({{mode}}): {{detail}}", {
              rule: item.ruleCode,
              mode: item.modeId,
              detail: friendlyMessage,
            }),
          },
        }));
      }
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
              {isCommentAdded && <BrandIcon name="check" size={11} strokeWidth={STROKE_MONO} color="currentColor" />}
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

const SpecCompiledLayer2Section: React.FC<{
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
          return (
            <SpecRuleEvaluationRow
              key={rowKey}
              item={item}
              isCommentAdded={Boolean(addedCommentIds[rowKey])}
              onAddComment={() => onAddRuleComment(rowKey, item)}
              onCloseModal={onCloseModal}
              onOpenAuditTrail={onOpenAuditTrail}
            />
          );
        })}
      </div>
    </div>
  );
};

const TechnicalDetailsBlock: React.FC<{ issue: QcIssue }> = ({ issue }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <details data-testid={`readiness-issue-details-${issue.id}`} style={{ fontSize: "11px", color: "var(--text-muted)" }}>
      <summary style={{ cursor: "pointer", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("visualQc.technicalDetailsToggle", "Xem chi tiết kỹ thuật")}</summary>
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
  onCloseModal: () => void;
}> = ({ issue, isCommentAdded, onAddComment, onRunQc, onDeterministicFix, onCloseModal }) => {
  const { t } = useTranslation();
  const pill = resolveSeverityStyle(issue.severity, t);
  const copy = resolveIssueCopy(issue.ruleId, t);
  const isNoBrowser = issue.ruleId.startsWith("R26_");
  const showDirectAction = issue.deterministicFixable || isNoBrowser;
  const actionLabel = issue.deterministicFixable
    ? t("visualQc.actionAutoFix", "Tự động sửa ngay")
    : t("visualQc.actionHtmlCheck", "Chạy kiểm tra nhanh HTML");
  const handleIssueAction = () => {
    if (issue.deterministicFixable) {
      onDeterministicFix();
      return;
    }
    onRunQc();
  };
  return (
    <div data-testid={`readiness-issue-${issue.id}`} style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontSize: "12px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <span data-testid={`readiness-issue-severity-${issue.id}`} style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: "var(--radius-pill)", border: `1px solid ${pill.borderColor}`, backgroundColor: pill.backgroundColor, color: pill.color, fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, whiteSpace: "nowrap" }}>{pill.label}</span>
          <strong style={{ color: "var(--text-primary)", fontWeight: FONT_WEIGHT_SEMIBOLD }}>{copy.title}</strong>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <button type="button" data-testid={`readiness-issue-add-comment-${issue.id}`} onClick={onAddComment} style={{ ...ACTION_BTN_STYLE, display: "inline-flex", alignItems: "center", gap: "4px", borderColor: isCommentAdded ? "var(--state-success)" : "var(--border-default)", backgroundColor: isCommentAdded ? "var(--state-success-soft)" : "var(--bg-workspace)", color: isCommentAdded ? "var(--state-success)" : "var(--text-primary)" }}>
            {isCommentAdded && <BrandIcon name="check" size={11} strokeWidth={STROKE_MONO} color="currentColor" />}
            <span>{isCommentAdded ? t("visualQc.addedToCommentBtn", "Đã thêm vào Chat") : t("visualQc.addToCommentBtn", "Yêu cầu Agent xử lý")}</span>
          </button>
          {showDirectAction && (
            <button type="button" data-testid={`readiness-issue-action-${issue.id}`} onClick={handleIssueAction} style={ACTION_BTN_STYLE}>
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

const ReadinessIssueList: React.FC<{
  hasRun: boolean;
  issues: QcIssue[];
  addedCommentIds: Record<string, boolean>;
  onAddIssueComment: (issue: QcIssue) => void;
  onRunQc: () => void;
  onDeterministicFix: () => void;
  onCloseModal: () => void;
}> = ({ hasRun, issues, addedCommentIds, onAddIssueComment, onRunQc, onDeterministicFix, onCloseModal }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="qc-layer1-section" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <span style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {`${t("specQc.layer1Title", "Tầng 1 — Chuẩn kỹ thuật chung (R01–R38)")} (${formatNumber(issues.length)})`}
        </span>
        {issues.length === 0 && hasRun && (
          <span
            data-testid="qc-layer1-pass-badge"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "1px 8px",
              borderRadius: "var(--radius-pill)",
              fontSize: "10.5px",
              fontWeight: FONT_WEIGHT_SEMIBOLD,
              border: "1px solid var(--state-success)",
              backgroundColor: "var(--state-success-soft)",
              color: "var(--state-success)",
            }}
          >
            <BrandIcon name="check" size={11} strokeWidth={STROKE_MONO} color="currentColor" />
            <span>{t("specQc.statusPassFriendly", "Đạt chuẩn")}</span>
          </span>
        )}
        {issues.length === 0 && !hasRun && (
          <span
            data-testid="qc-layer1-pending-badge"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "1px 8px",
              borderRadius: "var(--radius-pill)",
              fontSize: "10.5px",
              fontWeight: FONT_WEIGHT_SEMIBOLD,
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-subtle)",
              color: "var(--text-muted)",
            }}
          >
            <span>{t("visualQc.verdictPendingFriendly", "Chưa kiểm tra")}</span>
          </span>
        )}
      </div>
      {issues.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "240px", overflowY: "auto" }}>
          {issues.map((issue) => (
            <ReadinessIssueCard
              key={issue.id}
              issue={issue}
              isCommentAdded={Boolean(addedCommentIds[`l1:${issue.id}`])}
              onAddComment={() => onAddIssueComment(issue)}
              onRunQc={onRunQc}
              onDeterministicFix={onDeterministicFix}
              onCloseModal={onCloseModal}
            />
          ))}
        </div>
      )}
    </div>
  );
};

const ReadinessFooterActions: React.FC<{ isRunning: boolean; deterministicCount: number; onRunQc: () => void; onDeterministicFix: () => void }> = ({
  isRunning, deterministicCount, onRunQc, onDeterministicFix,
}) => {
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

const ReadinessMetricsGrid: React.FC<{
  runResult: QcRunResponseData | null;
  specRuleEvaluations?: SpecQcRuleEvaluation[];
}> = ({ runResult, specRuleEvaluations = [] }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const activeVerdict = runResult?.effectiveVerdict ?? runResult?.verdict;
  const verdict = resolveVerdictPresentation(activeVerdict, t);
  const recordedRuleCodes = new Set((runResult?.issues ?? []).map((i) => i.ruleId));
  let layer2Blockers = 0;
  let layer2Warnings = 0;
  for (const item of specRuleEvaluations) {
    if (item.status === "PASS" || item.status === "PASS_WITH_USER_WAIVER") continue;
    const alreadyCounted = Array.from(recordedRuleCodes).some((rid) => rid.startsWith(item.ruleCode));
    if (alreadyCounted) continue;
    const eff = item.effectiveSeverity ?? resolveEffectiveSeverityForProvenance(item.provenanceStatus);
    if (eff === "BLOCKER" || item.status === "FAIL" || item.provenanceStatus === "CONFIRMED") layer2Blockers += 1;
    else layer2Warnings += 1;
  }
  const p0Count = (runResult?.p0Count ?? 0) + layer2Blockers;
  const p1Count = (runResult?.p1Count ?? 0) + layer2Warnings;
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

export const ProjectReadinessModal: React.FC<ProjectReadinessModalProps> = (props) => {
  const { t } = useTranslation();
  const [addedCommentIds, setAddedCommentIds] = useState<Record<string, boolean>>({});
  useEscapeClose(props.open, props.onClose);
  useEffect(() => {
    if (!props.open) setAddedCommentIds({});
  }, [props.open, props.runResult?.qcRunId]);
  if (!props.open) return null;
  const runResult = props.runResult;
  const allIssues = runResult?.issues ?? [];
  const layer1Issues = allIssues.filter((i) => !LAYER2_RULE_PREFIX.test(i.ruleId));
  const deterministicCount = allIssues.filter((i) => i.deterministicFixable).length;
  const activeWaivers = (props.activeWaivers ?? []).filter((w) => w.status === "ACTIVE");

  const handleAddRuleComment = (rowKey: string, item: SpecQcRuleEvaluation) => {
    const friendlyMessage = localizeSpecRuleMessage(item, t);
    dispatchQcCommentToAgent({
      id: rowKey,
      ruleCode: item.ruleCode,
      title: `${item.modeId} · ${item.sourceSpecKey}`,
      detail: `${item.ruleCode} (${item.modeId}): ${friendlyMessage}`,
      projectId: props.projectId ?? runResult?.projectId,
    });
    setAddedCommentIds((prev) => ({ ...prev, [rowKey]: true }));
  };

  const handleAddIssueComment = (issue: QcIssue) => {
    const copy = resolveIssueCopy(issue.ruleId, t);
    dispatchQcCommentToAgent({
      id: issue.id,
      ruleCode: issue.ruleId,
      title: copy.title,
      detail: `${issue.ruleId}: ${copy.title}. ${copy.hint}`,
      targetFfId: issue.ffId || issue.targetNodeId || undefined,
      projectId: props.projectId ?? runResult?.projectId,
    });
    setAddedCommentIds((prev) => ({ ...prev, [`l1:${issue.id}`]: true }));
  };

  return (
    <div data-testid="project-readiness-backdrop" onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }} style={{ position: "fixed", inset: 0, zIndex: MODAL_Z_INDEX, backgroundColor: "var(--bg-overlay)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" }}>
      <div role="dialog" aria-modal="true" aria-label={t("visualQc.readinessTitle", "Kiểm tra sẵn sàng dự án")} data-ff-id="project-readiness-panel" data-testid="project-readiness-panel" style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "16px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", maxWidth: "680px", width: "100%", maxHeight: "90vh", overflowY: "auto" }}>
        <ReadinessHeader onClose={props.onClose} />
        {runResult?.verdict === "UNVERIFIED_NO_BROWSER" && <UnverifiedBrowserBanner />}
        <ReadinessMetricsGrid runResult={runResult} specRuleEvaluations={props.specRuleEvaluations ?? []} />
        {runResult?.flowCompleteness && <FlowCompletenessSection report={runResult.flowCompleteness} />}
        <SpecCompiledLayer2Section declaredModes={props.declaredModes ?? []} evaluations={props.specRuleEvaluations ?? []} activeWaivers={activeWaivers} addedCommentIds={addedCommentIds} onAddRuleComment={handleAddRuleComment} onCloseModal={props.onClose} onOpenAuditTrail={props.onOpenAuditTrail} />
        <ReadinessIssueList hasRun={Boolean(runResult)} issues={layer1Issues} addedCommentIds={addedCommentIds} onAddIssueComment={handleAddIssueComment} onRunQc={props.onRunQc} onDeterministicFix={props.onDeterministicFix} onCloseModal={props.onClose} />
        <ReadinessFooterActions isRunning={props.isRunning} deterministicCount={deterministicCount} onRunQc={props.onRunQc} onDeterministicFix={props.onDeterministicFix} />
      </div>
    </div>
  );
};
