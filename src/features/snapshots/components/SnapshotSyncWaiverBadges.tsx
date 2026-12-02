// @story 17.3
// @implements AC-04 (SNAP-SYNC Multi-Screen, Updated Spec Keys & Waiver Badges in Version History)
import React from "react";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { VersionSnapshotResponse } from "../../../lib/validations/version-snapshot";
import {
  extractSnapshotSyncWaiverMeta,
  type SnapshotSyncWaiverMeta,
} from "../utils/snapshot-waiver-meta";

const FONT_WEIGHT_SEMIBOLD = 600;

export interface SnapshotSyncWaiverBadgesProps {
  snapshot: VersionSnapshotResponse;
  variant?: "compact" | "detail";
}

const BadgePill: React.FC<{
  testId: string;
  text: string;
  color: string;
  backgroundColor: string;
  borderColor: string;
}> = ({ testId, text, color, backgroundColor, borderColor }) => (
  <span
    data-testid={testId}
    style={{
      display: "inline-flex",
      alignItems: "center",
      padding: "1px 6px",
      borderRadius: "var(--radius-pill)",
      fontSize: "10px",
      fontWeight: FONT_WEIGHT_SEMIBOLD,
      fontFamily: "var(--font-mono)",
      border: `1px solid ${borderColor}`,
      backgroundColor,
      color,
      whiteSpace: "nowrap",
    }}
  >
    {text}
  </span>
);

const SnapshotSyncCountPills: React.FC<{
  snapshotId: string;
  meta: SnapshotSyncWaiverMeta;
  formatNumber: (n: number) => string;
}> = ({ snapshotId, meta, formatNumber }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
      {meta.waiverIds.length > 0 && (
        <BadgePill
          testId={`snapshot-waivers-badge-${snapshotId}`}
          text={`${formatNumber(meta.waiverIds.length)} ${t("specQc.snapshotWaiversUnit", "ngoại lệ")}`}
          color="var(--state-success)"
          backgroundColor="var(--state-success-soft)"
          borderColor="var(--state-success)"
        />
      )}
      {meta.refactoredScreenIds.length > 0 && (
        <BadgePill
          testId={`snapshot-refactored-screens-badge-${snapshotId}`}
          text={`${formatNumber(meta.refactoredScreenIds.length)} ${t("specQc.snapshotRefactoredScreensUnit", "màn hình đồng bộ")}`}
          color="var(--state-info)"
          backgroundColor="var(--state-info-soft)"
          borderColor="var(--state-info)"
        />
      )}
      {meta.updatedSpecKeys.length > 0 && (
        <BadgePill
          testId={`snapshot-updated-specs-badge-${snapshotId}`}
          text={`${formatNumber(meta.updatedSpecKeys.length)} ${t("specQc.snapshotUpdatedSpecsUnit", "spec cập nhật")}`}
          color="var(--state-warning)"
          backgroundColor="var(--state-warning-soft)"
          borderColor="var(--state-warning)"
        />
      )}
    </div>
  );
};

const SnapshotSyncDetailLines: React.FC<{ meta: SnapshotSyncWaiverMeta }> = ({ meta }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "3px", fontSize: "11px", color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
      {meta.waiverIds.length > 0 && (
        <span data-testid="snapshot-detail-waiver-ids">
          {`${t("specQc.waiverIdsLabel", "Mã ngoại lệ")}: ${meta.waiverIds.join(", ")}`}
        </span>
      )}
      {meta.refactoredScreenIds.length > 0 && (
        <span data-testid="snapshot-detail-refactored-screens">
          {`${t("specQc.refactoredScreensLabel", "Màn hình đã cập nhật")}: ${meta.refactoredScreenIds.join(", ")}`}
        </span>
      )}
      {meta.updatedSpecKeys.length > 0 && (
        <span data-testid="snapshot-detail-updated-specs">
          {`${t("specQc.updatedSpecsLabel", "Tệp Spec đã đồng bộ")}: ${meta.updatedSpecKeys.join(", ")}`}
        </span>
      )}
    </div>
  );
};

export const SnapshotSyncWaiverBadges: React.FC<SnapshotSyncWaiverBadgesProps> = ({
  snapshot,
  variant = "compact",
}) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const meta = extractSnapshotSyncWaiverMeta(snapshot);

  if (
    meta.waiverIds.length === 0 &&
    meta.refactoredScreenIds.length === 0 &&
    meta.updatedSpecKeys.length === 0
  ) {
    return null;
  }

  return (
    <div
      data-testid={variant === "detail" ? "snapshot-sync-waiver-summary" : `snapshot-sync-badges-${snapshot.id}`}
      style={{
        display: "flex",
        flexDirection: variant === "detail" ? "column" : "row",
        flexWrap: "wrap",
        gap: "5px",
        marginTop: "4px",
      }}
    >
      <SnapshotSyncCountPills snapshotId={snapshot.id} meta={meta} formatNumber={formatNumber} />
      {variant === "detail" && <SnapshotSyncDetailLines meta={meta} />}
    </div>
  );
};
