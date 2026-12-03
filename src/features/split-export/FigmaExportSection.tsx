// @story 15.2
// @implements AC-02, AC-07
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type { FigmaSceneData } from "../../lib/validations/multi-tool-export";
import {
  EXPORT_CARD_STYLES,
  EXPORT_UI_TOKENS,
  type FormatNumberFn,
  type TranslateFn,
} from "./StandardExportActions";
import type { FigmaPreflightErrorState, SplitExportActiveFormat } from "./useSplitExport";

const FigmaPreflightErrorBox: React.FC<{ error: FigmaPreflightErrorState }> = ({ error }) => (
  <div
    style={{
      ...EXPORT_CARD_STYLES.receiptBox,
      border: "1px solid var(--state-warning)",
      backgroundColor: "var(--state-warning-soft)",
      color: "var(--text-primary)",
    }}
    data-testid="figma-missing-fonts-list"
  >
    <strong>{error.message}</strong>
    {error.missingFonts.length > 0 && (
      <ul style={{ margin: 0, paddingLeft: "16px" }}>
        {error.missingFonts.map((mf, idx) => (
          <li key={`${mf.nodeId}-${idx}`}>{mf.remediation}</li>
        ))}
      </ul>
    )}
    {error.unresolvedCssErrors.length > 0 && (
      <ul style={{ margin: 0, paddingLeft: "16px" }}>
        {error.unresolvedCssErrors.map((errMsg, idx) => (
          <li key={`css-${idx}`}>{errMsg}</li>
        ))}
      </ul>
    )}
  </div>
);

const FigmaAwaitingImportBox: React.FC<{
  sceneResult: FigmaSceneData;
  formatNumber: FormatNumberFn;
  t: TranslateFn;
}> = ({ sceneResult, formatNumber, t }) => (
  <div
    style={EXPORT_CARD_STYLES.receiptBox}
    data-testid="figma-awaiting-import-steps"
    data-figma-state={sceneResult.scene.state}
  >
    <strong style={{ color: "var(--state-success)" }}>
      {sceneResult.scene.fileName} •{" "}
      {t("splitExport.figmaAwaitingImportLabel", "Chờ nhập vào Figma")}
    </strong>
    <span>
      {t("splitExport.figmaFontsCheckedCount", "Đã kiểm tra {{count}} phông chữ", {
        count: formatNumber(sceneResult.scene.fontsRequired.length),
      })}
    </span>
    <ol style={{ margin: 0, paddingLeft: "16px", display: "flex", flexDirection: "column", gap: "2px" }}>
      <li>{t("splitExport.figmaStep1", "Tải tệp .cowok-figma.json v2 vừa tạo.")}</li>
      <li>{t("splitExport.figmaStep2", "Mở plugin Cowok Figma Dev Importer trong Figma và nạp tệp.")}</li>
      <li>{t("splitExport.figmaStep3", "Chạy figma-compare để xác nhận khớp hình ảnh (verified-editable).")}</li>
    </ol>
  </div>
);

export const FigmaExportSection: React.FC<{
  figmaSceneResult: FigmaSceneData | null;
  figmaPreflightError: FigmaPreflightErrorState | null;
  activeFormat: SplitExportActiveFormat;
  isBusy: boolean;
  onExportFigmaScene?: () => void;
  formatNumber: FormatNumberFn;
}> = ({
  figmaSceneResult,
  figmaPreflightError,
  activeFormat,
  isBusy,
  onExportFigmaScene,
  formatNumber,
}) => {
  const { t } = useTranslation();
  return (
    <article style={EXPORT_CARD_STYLES.card} data-testid="export-figma-scene-card" data-ff-id="export-figma-scene-card">
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <span style={{ ...EXPORT_CARD_STYLES.pillBadge, backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)" }}>
          <BrandIcon name="layers" size={EXPORT_UI_TOKENS.iconXs} />
          {t("splitExport.figmaSceneBadge", "Figma Scene Graph v2 • 1440×900")}
        </span>
        <h4 style={EXPORT_CARD_STYLES.title}>{t("splitExport.figmaSceneTitle", "Xuất cho Figma (Scene Graph)")}</h4>
        <p style={EXPORT_CARD_STYLES.desc}>
          {t(
            "splitExport.figmaSceneDesc",
            "Chạy preflight font & bố cục tại 1440×900 để xuất .cowok-figma.json (Auto Layout + Variables) kèm plugin nhập vào Figma."
          )}
        </p>
      </div>
      {figmaPreflightError && <FigmaPreflightErrorBox error={figmaPreflightError} />}
      {figmaSceneResult && (
        <FigmaAwaitingImportBox sceneResult={figmaSceneResult} formatNumber={formatNumber} t={t} />
      )}
      <button
        type="button"
        style={EXPORT_CARD_STYLES.secondaryBtn}
        disabled={isBusy || !onExportFigmaScene}
        onClick={() => onExportFigmaScene?.()}
        data-ff-id="export-figma-scene-btn"
        data-testid="export-figma-scene-btn"
      >
        {activeFormat === "figma-scene"
          ? t("splitExport.packagingBtn", "Đang đóng gói...")
          : t("splitExport.exportFigmaSceneBtn", "Xuất Figma Scene (.json)")}
      </button>
    </article>
  );
};
