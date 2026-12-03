// @story 07.2, 07.3, 15.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07
import React from "react";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type {
  CanvaImportJobStatus,
  CanvaReadyExportData,
  FigmaSceneData,
} from "../../lib/validations/multi-tool-export";
import type {
  HtmlBundleExportData,
  PptxExportData,
  PptxExportMode,
  VectorPdfExportData,
} from "../../lib/validations/split-export";
import { CanvaExportSection } from "./CanvaExportSection";
import { FigmaExportSection } from "./FigmaExportSection";
import {
  EXPORT_UI_TOKENS,
  formatHumanFileSize,
  OfflineHtmlCard,
  PptxExportCard,
  VectorPdfCard,
} from "./StandardExportActions";
import type {
  CanvaOAuthSessionState,
  FigmaPreflightErrorState,
  SplitExportActiveFormat,
} from "./useSplitExport";

export interface SharePresentPanelProps {
  activeFormat: SplitExportActiveFormat;
  disabled?: boolean;
  htmlResult: HtmlBundleExportData | null;
  pdfResult: VectorPdfExportData | null;
  pptxResult: PptxExportData | null;
  pptxPluginInstalled: boolean;
  pptxComingSoon?: boolean;
  pptxExportMode?: PptxExportMode;
  figmaSceneResult?: FigmaSceneData | null;
  figmaPreflightError?: FigmaPreflightErrorState | null;
  canvaReadyResult?: CanvaReadyExportData | null;
  canvaImportJob?: CanvaImportJobStatus | null;
  airgappedMode?: boolean;
  canvaConnectPluginEnabled?: boolean;
  canvaOAuthRequired?: boolean;
  canvaOAuthSession?: CanvaOAuthSessionState | null;
  onPptxExportModeChange?: (mode: PptxExportMode) => void;
  onExportOfflineHtml: () => void;
  onExportVectorPdf: () => void;
  onExportPptx: (mode?: PptxExportMode) => void;
  onExportFigmaScene?: () => void;
  onExportCanvaReady?: () => void;
  onImportToCanva?: () => void;
  onStartCanvaOAuth?: () => void;
  onExchangeCanvaOAuthCode?: (code: string, state?: string) => void;
  onNavigatePluginInstall?: (installAction: string) => void;
}

const GRID_STANDARD_STYLE: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
  gap: "12px",
};

const GRID_MULTI_TOOL_STYLE: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
  gap: "12px",
};

export const SharePresentPanel: React.FC<SharePresentPanelProps> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber, formatTime } = useFormatter({ locale });
  const isBusy = p.activeFormat !== null || Boolean(p.disabled);
  const formatHumanSize = (bytes: number) => formatHumanFileSize(bytes, formatNumber, t);

  return (
    <section
      style={{ display: "flex", flexDirection: "column", gap: "12px" }}
      aria-label={t("splitExport.sharePresentTab", "Chia sẻ & Trình chiếu")}
      data-ff-id="share-present-panel"
      data-testid="share-present-panel"
    >
      <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)", lineHeight: EXPORT_UI_TOKENS.lineHeightRelaxed }}>
        {t("splitExport.sharePresentSubtitle", "Xuất bản tức thì để trình chiếu, gửi đối tác hoặc in ấn sắc nét — không cần kiến thức lập trình.")}
      </p>
      <div style={GRID_STANDARD_STYLE}>
        <OfflineHtmlCard htmlResult={p.htmlResult} activeFormat={p.activeFormat} isBusy={isBusy} onExport={p.onExportOfflineHtml} formatNumber={formatNumber} />
        <VectorPdfCard pdfResult={p.pdfResult} activeFormat={p.activeFormat} isBusy={isBusy} onExport={p.onExportVectorPdf} formatNumber={formatNumber} />
      </div>
      <div style={GRID_MULTI_TOOL_STYLE}>
        <FigmaExportSection figmaSceneResult={p.figmaSceneResult ?? null} figmaPreflightError={p.figmaPreflightError ?? null} activeFormat={p.activeFormat} isBusy={isBusy} onExportFigmaScene={p.onExportFigmaScene} formatNumber={formatNumber} />
        <CanvaExportSection
          canvaReadyResult={p.canvaReadyResult ?? null} canvaImportJob={p.canvaImportJob ?? null}
          airgappedMode={Boolean(p.airgappedMode)} canvaConnectPluginEnabled={Boolean(p.canvaConnectPluginEnabled)}
          canvaOAuthRequired={p.canvaOAuthRequired} canvaOAuthSession={p.canvaOAuthSession}
          activeFormat={p.activeFormat} isBusy={isBusy}
          onExportCanvaReady={p.onExportCanvaReady} onImportToCanva={p.onImportToCanva}
          onStartCanvaOAuth={p.onStartCanvaOAuth} onExchangeCanvaOAuthCode={p.onExchangeCanvaOAuthCode}
          formatHumanSize={formatHumanSize} formatNumber={formatNumber} formatTime={formatTime}
        />
      </div>
      <PptxExportCard
        pptxResult={p.pptxResult} pptxPluginInstalled={p.pptxPluginInstalled}
        pptxComingSoon={Boolean(p.pptxComingSoon)} controlledMode={p.pptxExportMode}
        onModeChange={p.onPptxExportModeChange} activeFormat={p.activeFormat} isBusy={isBusy}
        onExportPptx={p.onExportPptx} onNavigatePluginInstall={p.onNavigatePluginInstall}
        formatNumber={formatNumber}
      />
    </section>
  );
};
