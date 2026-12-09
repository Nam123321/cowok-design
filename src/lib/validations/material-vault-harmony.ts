// @story 17.2
// @implements AC-05 (Pre-Save Harmony & Sync Scope Audit)
import type { PendingSyncChange } from "./material-vault-schemas";

const HARMONY_FX_SOFT_BUDGET = 4;
const WCAG_MIN_AA_CONTRAST = 4.5;

export interface HarmonyAuditResult {
  passed: boolean;
  warnings: Array<{ code: "FX_BUDGET" | "LOW_CONTRAST" | "SYSTEM_DRIFT"; messageKey: string; fallback: string }>;
  hasPromotableChanges: boolean;
}

export function classifyChangeScope(changes: PendingSyncChange[]) {
  const promotableItems = changes.filter((c) => !c.localOnly);
  const localItems = changes.filter((c) => Boolean(c.localOnly));
  return { hasLocalOnly: localItems.length > 0, hasPromotable: promotableItems.length > 0, promotableItems, localItems };
}

export function runPreSaveHarmonyAudit(input: { changes: PendingSyncChange[]; activeFxCount: number; contrastRatio?: number }): HarmonyAuditResult {
  const warnings: HarmonyAuditResult["warnings"] = [];
  const scope = classifyChangeScope(input.changes);
  if (input.activeFxCount > HARMONY_FX_SOFT_BUDGET) {
    warnings.push({ code: "FX_BUDGET", messageKey: "editPlane.harmony.fxBudgetWarning", fallback: "Khối này đang kết hợp nhiều hiệu ứng song song vượt ngân sách mượt khuyến nghị." });
  }
  if (typeof input.contrastRatio === "number" && input.contrastRatio < WCAG_MIN_AA_CONTRAST) {
    warnings.push({ code: "LOW_CONTRAST", messageKey: "editPlane.harmony.lowContrastWarning", fallback: "Độ tương phản chữ và nền dưới chuẩn WCAG AA (4.5:1)." });
  }
  if (scope.hasPromotable) {
    warnings.push({ code: "SYSTEM_DRIFT", messageKey: "editPlane.harmony.systemDriftNotice", fallback: "Phát hiện thay đổi cấp hệ thống có thể đồng bộ toàn dự án." });
  }
  return { passed: warnings.length === 0, warnings, hasPromotableChanges: scope.hasPromotable };
}
