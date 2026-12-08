// @story 07.1, 17.3, 17.5
// @implements AC-01..AC-04 (Localized Visual QC R01..R54 Copy, Severity Tones & Agent Comment Dispatch)
import { StructuredCommentEnvelopeSchema } from "../../lib/validations/element-comment";
import type { EffectiveSeverity, ProvenanceStatus, SpecQcRuleEvaluation } from "../../lib/validations/brand-assets";
import type { QcIssue, QcVerdict } from "../../lib/validations/visual-qc";

export type TranslateFn = (key: string, defaultVal?: string) => string;
export type TranslateWithParamsFn = (key: string, defaultVal?: string, params?: Record<string, string>) => string;
export type ReadinessVerdictKey = QcVerdict | "PENDING";
export interface VerdictPresentation { label: string; accent?: string; }
export interface IssueRuleCopy { title: string; hint: string; }
export interface SeverityPillStyle {
  label: string;
  color: string;
  backgroundColor: string;
  borderColor: string;
  showCheck?: boolean;
}

export const DEFAULT_WAIVER_AUDIT_PATH = ".cowok-design/specs/09_QA_ACCEPTANCE.md#approved-user-design-exceptions";
export const LAYER2_RULE_PREFIX = /^R3[1-6](?:_|$)/;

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
  { prefixes: ["R48_"], titleKey: "visualQc.ruleR48Title", titleDefault: "Bộ lọc gốc vô hiệu hóa kính mờ (R48)", hintKey: "visualQc.ruleR48Hint", hintDefault: "Phần tử cha đang đặt filter: blur(0px) hoặc will-change: filter làm backdrop-filter ở phần tử con bị tắt — hãy gỡ khỏi thẻ bao ngoài." },
  { prefixes: ["R49_"], titleKey: "visualQc.ruleR49Title", titleDefault: "Ngân sách WebGL / thiếu fallback ảnh (R49)", hintKey: "visualQc.ruleR49Hint", hintDefault: "Giữ tối đa 2 WebGL context hoạt động đồng thời, đăng ký dọn dẹp khi unmount và đặt thẻ <img> dự phòng bên trong <cowok-*>." },
  { prefixes: ["R50_"], titleKey: "visualQc.ruleR50Title", titleDefault: "Tách chữ động thiếu nhãn trình đọc màn hình (R50)", hintKey: "visualQc.ruleR50Hint", hintDefault: "Thêm aria-label hoặc văn bản ẩn .cowok-sr và đánh dấu các ký tự tách chữ bằng aria-hidden=\"true\"." },
  { prefixes: ["R51_"], titleKey: "visualQc.ruleR51Title", titleDefault: "Animation động chạm thuộc tính bố cục (R51)", hintKey: "visualQc.ruleR51Hint", hintDefault: "Thay top/left/width/height trong @keyframes bằng transform hoặc opacity để chạy trên GPU." },
  { prefixes: ["R52_"], titleKey: "visualQc.ruleR52Title", titleDefault: "Chặn rò rỉ CDN ngoài chế độ ngoại tuyến (R52)", hintKey: "visualQc.ruleR52Hint", hintDefault: "Đóng gói script và stylesheet cục bộ thay vì tải từ CDN https:// bên ngoài." },
  { prefixes: ["R53_"], titleKey: "visualQc.ruleR53Title", titleDefault: "Hiệu ứng vẫn chạy khi bật Reduced Motion (R53)", hintKey: "visualQc.ruleR53Hint", hintDefault: "Bổ sung @media (prefers-reduced-motion: reduce) để đưa animation về trạng thái nghỉ an toàn." },
  { prefixes: ["R54_"], titleKey: "visualQc.ruleR54Title", titleDefault: "Khung laptop thấp 1280×720 bị tràn hoặc cắt nút chính (R54)", hintKey: "visualQc.ruleR54Hint", hintDefault: "Dùng min-height thích ứng (svh/dvh) để nút CTA chính hiển thị trọn vẹn trong vùng 1280×720." },
];

const SPEC_RULE_MESSAGE_TABLE: ReadonlyArray<{
  prefix: string;
  passKey: string;
  passDef: string;
  failKey: string;
  failDef: string;
}> = [
  { prefix: "R31", passKey: "specQc.msgBrandAssetPass", passDef: "Tài sản thương hiệu cho chế độ {{mode}} đã đầy đủ.", failKey: "specQc.msgBrandAssetMissing", failDef: "Chế độ {{mode}} còn thiếu Logo / tài sản nhận diện — tải lên để đạt chuẩn thương hiệu." },
  { prefix: "R32", passKey: "specQc.msgTypographyPass", passDef: "Phông chữ và cỡ chữ cho chế độ {{mode}} đã đạt chuẩn.", failKey: "specQc.msgTypographyFail", failDef: "Chế độ {{mode}} chưa đủ cấu hình phông chữ chuẩn." },
  { prefix: "R33", passKey: "specQc.msgComponentPass", passDef: "Thành phần dùng chung cho chế độ {{mode}} khớp danh mục Component Registry.", failKey: "specQc.msgComponentFail", failDef: "Chế độ {{mode}} có thành phần chưa chuẩn hóa trong Component Registry." },
  { prefix: "R34", passKey: "specQc.msgLockPass", passDef: "Quy tắc khóa giữ nguyên tại chế độ {{mode}} được bảo toàn.", failKey: "specQc.msgLockFail", failDef: "Phát hiện thay đổi đè lên phần tử đã khóa ở chế độ {{mode}}." },
  { prefix: "R35", passKey: "specQc.msgMotionPass", passDef: "Hiệu ứng & trạng thái tương tác cho chế độ {{mode}} đạt chuẩn.", failKey: "specQc.msgMotionFail", failDef: "Chế độ {{mode}} thiếu khai báo hiệu ứng / reduced-motion hợp lệ." },
  { prefix: "R36", passKey: "specQc.msgStatePass", passDef: "Đầy đủ 4 trạng thái hiển thị & hợp đồng dữ liệu ở chế độ {{mode}}.", failKey: "specQc.msgStateFail", failDef: "Chế độ {{mode}} thiếu trạng thái dữ liệu (DEFAULT/LOADING/EMPTY/ERROR)." },
];

export function resolveVerdictPresentation(verdict: QcVerdict | undefined, t: TranslateFn): VerdictPresentation {
  if (verdict === "PASS") return { label: t("visualQc.verdictPassFriendly", "Đạt chuẩn hiển thị"), accent: "var(--state-success)" };
  if (verdict === "PASS_WITH_USER_WAIVER") return { label: t("specQc.passWithUserWaiver", "Đạt với ngoại lệ người dùng duyệt"), accent: "var(--state-success)" };
  if (verdict === "FAIL") return { label: t("visualQc.verdictFailFriendly", "Cần sửa trước khi xuất"), accent: "var(--state-danger)" };
  if (verdict === "UNVERIFIED_NO_BROWSER") return { label: t("visualQc.verdictUnverifiedFriendly", "Chưa kiểm tra trình duyệt"), accent: "var(--state-warning)" };
  return { label: t("visualQc.verdictPendingFriendly", "Chưa kiểm tra") };
}

export function resolveSeverityStyle(severity: QcIssue["severity"], t: TranslateFn): SeverityPillStyle {
  if (severity === "P0") return { label: t("visualQc.severityP0Label", "Lỗi cần sửa"), color: "var(--state-danger)", backgroundColor: "var(--state-danger-soft)", borderColor: "var(--state-danger)" };
  if (severity === "P1") return { label: t("visualQc.severityP1Label", "Gợi ý cải thiện"), color: "var(--state-warning)", backgroundColor: "var(--state-warning-soft)", borderColor: "var(--state-warning)" };
  return { label: t("visualQc.severityP2Label", "Lưu ý nhỏ"), color: "var(--state-info)", backgroundColor: "var(--state-info-soft)", borderColor: "var(--state-info)" };
}

export function resolveDynamicSeverityTone(
  provenance: ProvenanceStatus,
  severity: EffectiveSeverity,
  status: SpecQcRuleEvaluation["status"],
  t: TranslateFn
): SeverityPillStyle {
  if (status === "PASS") return { label: t("specQc.statusPassFriendly", "Đạt chuẩn"), color: "var(--state-success)", backgroundColor: "var(--state-success-soft)", borderColor: "var(--state-success)", showCheck: true };
  if (status === "PASS_WITH_USER_WAIVER") return { label: t("specQc.statusWaivedFriendly", "Đạt (có ngoại lệ)"), color: "var(--state-success)", backgroundColor: "var(--state-success-soft)", borderColor: "var(--state-success)", showCheck: true };
  if (severity === "BLOCKER" || provenance === "CONFIRMED") return { label: t("specQc.severityBlockerFriendly", "Cần sửa bắt buộc"), color: "var(--state-danger)", backgroundColor: "var(--state-danger-soft)", borderColor: "var(--state-danger)" };
  if (severity === "WARN" || provenance === "INFERRED") return { label: t("specQc.severityWarnFriendly", "Cảnh báo nên sửa"), color: "var(--state-warning)", backgroundColor: "var(--state-warning-soft)", borderColor: "var(--state-warning)" };
  return { label: t("specQc.severityInfoFriendly", "Gợi ý bổ sung"), color: "var(--state-info)", backgroundColor: "var(--state-info-soft)", borderColor: "var(--state-info)" };
}

export function localizeSpecRuleMessage(item: SpecQcRuleEvaluation, t: TranslateWithParamsFn): string {
  const isPass = item.status === "PASS" || item.status === "PASS_WITH_USER_WAIVER";
  const matched = SPEC_RULE_MESSAGE_TABLE.find((row) => item.ruleCode.startsWith(row.prefix));
  if (matched) return t(isPass ? matched.passKey : matched.failKey, isPass ? matched.passDef : matched.failDef, { mode: item.modeId });
  if (isPass) return t("specQc.msgGenericPass", "Quy tắc {{rule}} cho chế độ {{mode}} đã đạt chuẩn.", { rule: item.ruleCode, mode: item.modeId });
  return item.message || "";
}

export function dispatchQcCommentToAgent(opts: {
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

export function resolveIssueCopy(ruleId: string, t: TranslateFn): IssueRuleCopy {
  const matched = RULE_COPY_MAP.find((entry) => entry.prefixes.some((prefix) => ruleId.startsWith(prefix)));
  if (matched) return { title: t(matched.titleKey, matched.titleDefault), hint: t(matched.hintKey, matched.hintDefault) };
  return { title: t("visualQc.ruleGenericTitle", "Cần điều chỉnh hiển thị"), hint: t("visualQc.ruleGenericHint", "Phát hiện điểm chưa tối ưu về bố cục hoặc trải nghiệm — mở chi tiết kỹ thuật bên dưới để kiểm tra.") };
}
