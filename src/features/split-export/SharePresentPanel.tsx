// @story 07.2, 07.3, 15.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07
import React, { useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type {
  CanvaImportJobStatus,
  CanvaReadyExportData,
  FigmaSceneData,
} from "../../lib/validations/multi-tool-export";
import {
  type HtmlBundleExportData,
  type PptxExportData,
  type PptxExportMode,
  type PptxFidelityWarning,
  type PptxFidelityWarningCode,
  SAFE_RELATIVE_INSTALL_ACTION_REGEX,
  type VectorPdfExportData,
} from "../../lib/validations/split-export";
import type { FigmaPreflightErrorState, SplitExportActiveFormat } from "./useSplitExport";

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;
const KB_DECIMAL_THRESHOLD = 10;
const MIN_DISPLAY_KB = 0.1;
const ICON_XS = 12;
const ICON_SM = 14;
const FONT_WEIGHT_MEDIUM = 500;
const FONT_WEIGHT_SEMIBOLD = 600;
const LINE_HEIGHT_TIGHT = 1.35;
const LINE_HEIGHT_SNUG = 1.4;
const LINE_HEIGHT_NORMAL = 1.45;
const MS_PER_SECOND = 1000;
const LINE_HEIGHT_RELAXED = 1.5;

type TranslateFn = (
  key: string,
  defaultVal?: string,
  vars?: Record<string, string | number>
) => string;

type FormatNumberFn = (val: number, decimals?: number) => string;
type FormatTimeFn = (dateInput?: Date | number | string) => string;

const CANVA_STATUS_I18N: Record<CanvaImportJobStatus["status"], { key: string; fallback: string }> = {
  queued: { key: "splitExport.canvaStatus.queued", fallback: "Đang xếp hàng" },
  uploading: { key: "splitExport.canvaStatus.uploading", fallback: "Đang tải lên Canva" },
  polling: { key: "splitExport.canvaStatus.polling", fallback: "Đang xử lý trên Canva" },
  completed: { key: "splitExport.canvaStatus.completed", fallback: "Đã sẵn sàng trên Canva" },
  failed_retryable: { key: "splitExport.canvaStatus.failed_retryable", fallback: "Tạm nghẽn, có thể thử lại" },
  failed_terminal: { key: "splitExport.canvaStatus.failed_terminal", fallback: "Không thể đồng bộ" },
};

function getSafeHttpsDesignUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const WARNING_I18N_MAP: Record<PptxFidelityWarningCode, { key: string; fallback: string }> = {
  BACKDROP_FILTER_RASTERIZED: {
    key: "splitExport.pptxWarnBackdropFilter",
    fallback: "Trang {{slide}}: Hiệu ứng kính mờ đã được chuyển thành ảnh nét cao để hiển thị đúng.",
  },
  CSS_ANIMATION_OMITTED: {
    key: "splitExport.pptxWarnCssAnimation",
    fallback: "Trang {{slide}}: Chuyển động CSS tùy biến không áp dụng trên PowerPoint và đã được bỏ qua.",
  },
  HOVER_STATE_OMITTED: {
    key: "splitExport.pptxWarnHoverState",
    fallback: "Trang {{slide}}: Hiệu ứng di chuột (hover) không áp dụng trên PowerPoint.",
  },
  CANVAS_OR_3D_RASTERIZED: {
    key: "splitExport.pptxWarnCanvas3d",
    fallback: "Trang {{slide}}: Biểu đồ/3D tương tác đã được chuyển thành ảnh nét cao.",
  },
  COMPLEX_SVG_RASTERIZED: {
    key: "splitExport.pptxWarnComplexSvg",
    fallback: "Trang {{slide}}: Hình vector phức tạp đã được tối ưu sang ảnh nét cao kèm dự phòng.",
  },
  SHAPE_BUDGET_RASTERIZED: {
    key: "splitExport.pptxWarnShapeBudget",
    fallback: "Trang {{slide}}: Cụm nhiều chi tiết đã được gộp ảnh nét cao để mở mượt trên PowerPoint.",
  },
  CUSTOM_FONT_FALLBACK: {
    key: "splitExport.pptxWarnCustomFont",
    fallback: "Trang {{slide}}: Đã bật tự động co chữ để giữ bố cục nếu máy người nhận chưa có phông tùy chỉnh.",
  },
  EXTERNAL_MEDIA_BLOCKED: {
    key: "splitExport.pptxWarnExternalMedia",
    fallback: "Trang {{slide}}: Đã chặn ảnh từ liên kết mạng ngoài để bảo đảm an toàn ngoại tuyến.",
  },
  STATIC_LAYOUT_FALLBACK: {
    key: "splitExport.pptxWarnStaticFallback",
    fallback: "Trang {{slide}}: Đã áp dụng bố cục dự phòng ngoại tuyến.",
  },
  VISUAL_EXACT_RASTER_UNAVAILABLE: {
    key: "splitExport.pptxWarnVisualExactFallback",
    fallback: "Trang {{slide}}: Ảnh chụp toàn trang không khả dụng; đã giữ nguyên các thành phần có thể chỉnh sửa thay vì trang trống.",
  },
  INVALID_MEDIA_REJECTED: {
    key: "splitExport.pptxWarnInvalidMedia",
    fallback: "Trang {{slide}}: Đã bỏ qua hình ảnh không hợp lệ hoặc sai định dạng để bảo vệ tệp trình chiếu.",
  },
};

function formatHumanFileSize(byteSize: number, formatNumber: FormatNumberFn, t: TranslateFn): string {
  if (byteSize >= BYTES_PER_MB) {
    return t("splitExport.fileSizeMb", "{{size}} MB", { size: formatNumber(byteSize / BYTES_PER_MB, 1) });
  }
  const kb = Math.max(MIN_DISPLAY_KB, byteSize / BYTES_PER_KB);
  return t("splitExport.fileSizeKb", "{{size}} KB", { size: formatNumber(kb, kb >= KB_DECIMAL_THRESHOLD ? 0 : 1) });
}

function formatFidelityWarning(
  warning: PptxFidelityWarning,
  formatNumber: FormatNumberFn,
  t: TranslateFn
): string {
  const entry = WARNING_I18N_MAP[warning.code];
  return t(entry.key, entry.fallback, { slide: formatNumber(warning.slideIndex) });
}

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
  onPptxExportModeChange?: (mode: PptxExportMode) => void;
  onExportOfflineHtml: () => void;
  onExportVectorPdf: () => void;
  onExportPptx: (mode?: PptxExportMode) => void;
  onExportFigmaScene?: () => void;
  onExportCanvaReady?: () => void;
  onImportToCanva?: () => void;
  onNavigatePluginInstall?: (installAction: string) => void;
}

const cardStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-subtle)",
  borderRadius: "var(--radius-md)",
  padding: "16px",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: "12px",
};

const primaryBtnStyle: React.CSSProperties = {
  backgroundColor: "var(--action-primary)",
  color: "var(--action-primary-fg)",
  border: "1px solid var(--action-primary)",
  borderRadius: "var(--radius-sm)",
  padding: "8px 14px",
  fontSize: "13px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  cursor: "pointer",
};

const secondaryBtnStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-subtle)",
  color: "var(--text-primary)",
  border: "1px solid var(--border-strong)",
  borderRadius: "var(--radius-sm)",
  padding: "8px 14px",
  fontSize: "13px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  cursor: "pointer",
};

const pillBadgeStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  fontSize: "11.5px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  padding: "3px 9px",
  borderRadius: "var(--radius-pill)",
  backgroundColor: "var(--state-success-soft)",
  color: "var(--state-success)",
};

const titleStyle: React.CSSProperties = { margin: "4px 0 0", fontSize: "14px", color: "var(--text-primary)" };
const descStyle: React.CSSProperties = { margin: 0, fontSize: "12.5px", color: "var(--text-secondary)", lineHeight: LINE_HEIGHT_NORMAL };
const receiptBoxStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-subtle)",
  borderRadius: "var(--radius-sm)",
  padding: "8px 10px",
  fontSize: "11.5px",
  color: "var(--text-secondary)",
  display: "flex",
  flexDirection: "column",
  gap: "4px",
};

const OfflineHtmlCard: React.FC<{
  htmlResult: HtmlBundleExportData | null;
  activeFormat: SplitExportActiveFormat;
  isBusy: boolean;
  onExport: () => void;
  formatNumber: FormatNumberFn;
  t: TranslateFn;
}> = ({ htmlResult, activeFormat, isBusy, onExport, formatNumber, t }) => (
  <article style={cardStyle} data-testid="export-card-offline-html">
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <span style={pillBadgeStyle}>{t("splitExport.offlineHtmlBadge", "100% Ngoại tuyến • 16:9")}</span>
      <h4 style={titleStyle}>{t("splitExport.offlineHtmlTitle", "Trình chiếu HTML 1 tệp")}</h4>
      <p style={descStyle}>
        {t("splitExport.offlineHtmlDesc", "Mở trực tiếp bằng trình duyệt kể cả khi mất mạng. Hỗ trợ phím mũi tên chuyển trang và toàn màn hình.")}
      </p>
    </div>
    {htmlResult && (
      <div style={receiptBoxStyle} data-testid="offline-html-receipt">
        <strong style={{ color: "var(--state-success)" }}>
          {t("splitExport.offlineHtmlReady", "Đã xuất thành công:")} {htmlResult.fileName}
        </strong>
        <span>
          {formatHumanFileSize(htmlResult.byteSize, formatNumber, t)} • {formatNumber(htmlResult.slideCount)}{" "}
          {t("splitExport.slidesUnit", "trang")} •{" "}
          <span style={{ color: htmlResult.externalCdnRefsCount === 0 ? "var(--state-success)" : "var(--state-warning)", fontWeight: FONT_WEIGHT_SEMIBOLD }}>
            {htmlResult.externalCdnRefsCount === 0
              ? t("splitExport.offlineReadyStatus", "Sẵn sàng chạy ngoại tuyến")
              : t("splitExport.externalLinksWarning", "Còn {{count}} liên kết ngoài", { count: formatNumber(htmlResult.externalCdnRefsCount) })}
          </span>
        </span>
      </div>
    )}
    <button type="button" style={primaryBtnStyle} disabled={isBusy} onClick={onExport} data-ff-id="export-offline-html-btn" data-testid="export-offline-html-btn">
      {activeFormat === "html" ? t("splitExport.packagingBtn", "Đang đóng gói...") : t("splitExport.downloadOfflineHtmlBtn", "Tải tệp trình chiếu (.html)")}
    </button>
  </article>
);

const VectorPdfCard: React.FC<{
  pdfResult: VectorPdfExportData | null;
  activeFormat: SplitExportActiveFormat;
  isBusy: boolean;
  onExport: () => void;
  formatNumber: FormatNumberFn;
  t: TranslateFn;
}> = ({ pdfResult, activeFormat, isBusy, onExport, formatNumber, t }) => (
  <article style={cardStyle} data-testid="export-card-vector-pdf">
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <span style={{ ...pillBadgeStyle, backgroundColor: "var(--human-soft)", color: "var(--human-accent)" }}>
        {t("splitExport.vectorPdfBadge", "Vector 16:9 Sắc nét")}
      </span>
      <h4 style={titleStyle}>{t("splitExport.vectorPdfTitle", "Tài liệu PDF chuẩn in ấn")}</h4>
      <p style={descStyle}>
        {t("splitExport.vectorPdfDesc", "Giữ nguyên độ sắc nét của chữ và hình khối vector ở tỉ lệ màn ảnh rộng 16:9 khi gửi email hoặc in.")}
      </p>
    </div>
    {pdfResult && (
      <div style={receiptBoxStyle} data-testid="vector-pdf-receipt">
        <strong style={{ color: "var(--state-success)" }}>{pdfResult.fileName}</strong>{" "}
        ({formatNumber(pdfResult.pageCount)} {t("splitExport.pagesUnit", "trang")})
      </div>
    )}
    <button type="button" style={secondaryBtnStyle} disabled={isBusy} onClick={onExport} data-ff-id="export-vector-pdf-btn" data-testid="export-vector-pdf-btn">
      {activeFormat === "pdf" ? t("splitExport.packagingBtn", "Đang đóng gói...") : t("splitExport.downloadVectorPdfBtn", "Xuất PDF 16:9 (.pdf)")}
    </button>
  </article>
);

const PptxModeSelector: React.FC<{
  mode: PptxExportMode;
  disabled: boolean;
  onSelect: (mode: PptxExportMode) => void;
  t: TranslateFn;
}> = ({ mode, disabled, onSelect, t }) => {
  const optionStyle = (selected: boolean): React.CSSProperties => ({
    display: "flex", alignItems: "flex-start", gap: "8px", textAlign: "left", padding: "8px 10px",
    borderRadius: "var(--radius-sm)",
    border: selected ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
    backgroundColor: selected ? "var(--bg-subtle)" : "var(--bg-surface)",
    color: "var(--text-primary)", cursor: disabled ? "not-allowed" : "pointer", width: "100%",
  });
  const onKeyToggle = (ev: React.KeyboardEvent) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowRight" || ev.key === "ArrowUp" || ev.key === "ArrowLeft") {
      ev.preventDefault();
      onSelect(mode === "editable" ? "visual_exact" : "editable");
    }
  };
  return (
    <div role="radiogroup" aria-label={t("splitExport.pptxModeGroupAria", "Chọn chế độ xuất PowerPoint")} data-ff-id="export-pptx-mode-group" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <button type="button" role="radio" aria-checked={mode === "editable"} disabled={disabled} onClick={() => onSelect("editable")} onKeyDown={onKeyToggle} style={optionStyle(mode === "editable")} data-ff-id="export-pptx-mode-editable" data-testid="pptx-mode-editable">
        <BrandIcon name="edit" size={ICON_SM} style={{ marginTop: "2px", flexShrink: 0 }} />
        <span style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <strong style={{ fontSize: "12px" }}>{t("splitExport.pptxModeEditableTitle", "Chỉnh sửa được (Khuyên dùng)")}</strong>
          <span style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: LINE_HEIGHT_TIGHT }}>
            {t("splitExport.pptxModeEditableDesc", "Giữ chữ, bảng, bố cục 16:9 và biểu tượng sắc nét để sửa trực tiếp trong PowerPoint.")}
          </span>
        </span>
      </button>
      <button type="button" role="radio" aria-checked={mode === "visual_exact"} disabled={disabled} onClick={() => onSelect("visual_exact")} onKeyDown={onKeyToggle} style={optionStyle(mode === "visual_exact")} data-ff-id="export-pptx-mode-visual-exact" data-testid="pptx-mode-visual-exact">
        <BrandIcon name="eye" size={ICON_SM} style={{ marginTop: "2px", flexShrink: 0 }} />
        <span style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <strong style={{ fontSize: "12px" }}>{t("splitExport.pptxModeVisualExactTitle", "Giống hệt màn hình (Ảnh nét cao)")}</strong>
          <span style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: LINE_HEIGHT_TIGHT }}>
            {t("splitExport.pptxModeVisualExactDesc", "Giữ 100% kính mờ, đổ bóng và phông chữ nguyên bản (không sửa được chữ bên trong).")}
          </span>
        </span>
      </button>
    </div>
  );
};

const PptxLimitationsNotice: React.FC<{ t: TranslateFn }> = ({ t }) => (
  <div
    style={{
      backgroundColor: "var(--bg-subtle)",
      border: "1px solid var(--border-subtle)",
      borderRadius: "var(--radius-sm)",
      padding: "10px",
      fontSize: "11.5px",
      color: "var(--text-secondary)",
      display: "flex",
      flexDirection: "column",
      gap: "6px",
      lineHeight: LINE_HEIGHT_SNUG,
    }}
    data-ff-id="export-pptx-limitations-notice"
    data-testid="pptx-limitations-notice"
  >
    <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--text-primary)", fontWeight: FONT_WEIGHT_SEMIBOLD }}>
      <BrandIcon name="info" size={ICON_SM} />
      <span>{t("splitExport.pptxLimitationsTitle", "Lưu ý khi xuất sang PowerPoint")}</span>
    </div>
    <div style={{ display: "flex", alignItems: "flex-start", gap: "6px" }}>
      <BrandIcon name="check-circle" size={ICON_SM} color="var(--state-success)" style={{ marginTop: "2px", flexShrink: 0 }} />
      <span>
        <strong style={{ color: "var(--text-primary)" }}>{t("splitExport.pptxLimitationsKeptLabel", "Được giữ nguyên:")}</strong>{" "}
        {t("splitExport.pptxLimitationsKeptDesc", "Văn bản, bố cục 16:9, bảng biểu, màu sắc, biểu tượng sắc nét và hiệu ứng chuyển trang cơ bản (Mờ dần, Trượt, Morph).")}
      </span>
    </div>
    <div style={{ display: "flex", alignItems: "flex-start", gap: "6px" }}>
      <BrandIcon name="warning" size={ICON_SM} color="var(--state-warning)" style={{ marginTop: "2px", flexShrink: 0 }} />
      <span>
        <strong style={{ color: "var(--text-primary)" }}>{t("splitExport.pptxLimitationsWebOnlyLabel", "Hiệu ứng web nâng cao:")}</strong>{" "}
        {t("splitExport.pptxLimitationsWebOnlyDesc", "Nền kính mờ, chuyển động CSS tùy biến, hiệu ứng di chuột và biểu đồ/3D tương tác không có trong PowerPoint nên sẽ tự động tối ưu thành hình phẳng hoặc ảnh nét cao.")}
      </span>
    </div>
    <p style={{ margin: 0, color: "var(--text-primary)", fontWeight: FONT_WEIGHT_MEDIUM }}>
      {t("splitExport.pptxLimitationsHtmlTip", "Mẹo nhanh: Nếu cần trình chiếu giữ 100% hiệu ứng động và tương tác mượt mà, hãy dùng Trình chiếu HTML 1 tệp bên cạnh.")}
    </p>
  </div>
);

const PptxFidelitySummary: React.FC<{
  pptxResult: PptxExportData;
  formatNumber: FormatNumberFn;
  t: TranslateFn;
}> = ({ pptxResult, formatNumber, t }) => {
  const warnings = (pptxResult.fidelityWarnings ?? []).filter((w) => w.code !== "STATIC_LAYOUT_FALLBACK");
  const slidesCount = pptxResult.slideCount ?? 1;
  const modeLabel = pptxResult.exportMode === "visual_exact"
    ? t("splitExport.pptxModeVisualExactTitle", "Giống hệt màn hình (Ảnh nét cao)")
    : t("splitExport.pptxModeEditableTitle", "Chỉnh sửa được (Khuyên dùng)");

  return (
    <div style={receiptBoxStyle} data-ff-id="export-pptx-fidelity-summary" data-testid="pptx-fidelity-warnings">
      <strong style={{ color: "var(--state-success)" }}>
        {pptxResult.fileName} • {modeLabel}
      </strong>
      <span>
        {t("splitExport.pptxReadySummary", "Đã xuất {{slides}} trang (.pptx) • {{size}}", {
          slides: formatNumber(slidesCount),
          size: formatHumanFileSize(pptxResult.byteSize, formatNumber, t),
        })}
      </span>
      {pptxResult.usedStaticFallback && (
        <span style={{ color: "var(--text-secondary)" }}>
          {t("splitExport.pptxStaticFallbackNotice", "Đã dùng chế độ bố cục dự phòng nhanh vì trình duyệt dựng hình cục bộ chưa sẵn sàng.")}
        </span>
      )}
      {warnings.length === 0 ? (
        <span style={{ color: "var(--state-success)" }}>
          {t("splitExport.pptxCleanFidelityNote", "Tất cả trang đã được chuyển đổi trọn vẹn không có cảnh báo tương thích.")}
        </span>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "3px", marginTop: "2px" }}>
          <strong style={{ color: "var(--state-warning)" }}>
            {t("splitExport.pptxFidelityWarningsHeading", "Lưu ý tối ưu tương thích ({{count}} mục):", {
              count: formatNumber(warnings.length),
            })}
          </strong>
          <ul style={{ margin: 0, paddingLeft: "16px", display: "flex", flexDirection: "column", gap: "2px" }}>
            {warnings.map((w, idx) => (
              <li key={`${w.slideIndex}-${w.code}-${idx}`}>{formatFidelityWarning(w, formatNumber, t)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const PptxLegacyInstallGuide: React.FC<{
  installAction: string;
  onNavigatePluginInstall?: (installAction: string) => void;
  t: TranslateFn;
}> = ({ installAction, onNavigatePluginInstall, t }) => {
  const safeInstallAction = SAFE_RELATIVE_INSTALL_ACTION_REGEX.test(installAction) ? installAction : "/plugins";
  return (
    <div style={{ backgroundColor: "var(--state-warning-soft)", border: "1px solid var(--state-warning)", borderRadius: "var(--radius-sm)", padding: "10px", fontSize: "12px", color: "var(--text-primary)", display: "flex", flexDirection: "column", gap: "8px" }} data-testid="pptx-plugin-install-guide">
      <span>{t("splitExport.pptxNotInstalledDesc", "Tiện ích xuất PowerPoint chưa được cài đặt. Cài nhanh trong Kho Tiện Ích để mở khóa tính năng này.")}</span>
      <a
        href={safeInstallAction}
        onClick={(ev) => {
          if (onNavigatePluginInstall) {
            ev.preventDefault();
            onNavigatePluginInstall(safeInstallAction);
          }
        }}
        style={{ ...primaryBtnStyle, textDecoration: "none", textAlign: "center", display: "inline-block" }}
        data-ff-id="export-pptx-plugin-cta"
        data-testid="export-pptx-plugin-cta"
      >
        {t("splitExport.installPptxPluginBtn", "Cài tiện ích PowerPoint")}
      </a>
    </div>
  );
};

const PptxExportCard: React.FC<{
  pptxResult: PptxExportData | null;
  pptxPluginInstalled: boolean;
  pptxComingSoon: boolean;
  controlledMode?: PptxExportMode;
  onModeChange?: (mode: PptxExportMode) => void;
  activeFormat: SplitExportActiveFormat;
  isBusy: boolean;
  onExportPptx: (mode?: PptxExportMode) => void;
  onNavigatePluginInstall?: (installAction: string) => void;
  formatNumber: FormatNumberFn;
  t: TranslateFn;
}> = ({ pptxResult, pptxPluginInstalled, pptxComingSoon, controlledMode, onModeChange, activeFormat, isBusy, onExportPptx, onNavigatePluginInstall, formatNumber, t }) => {
  const [localMode, setLocalMode] = useState<PptxExportMode>("editable");
  const effectiveMode = controlledMode ?? localMode;
  const handleModeChange = (next: PptxExportMode) => {
    setLocalMode(next);
    onModeChange?.(next);
  };
  const showInstallGuide = !pptxComingSoon && pptxResult !== null && !pptxResult.pluginInstalled;
  const effectiveDisabled = pptxComingSoon || isBusy;

  return (
    <article
      style={pptxComingSoon ? { ...cardStyle, opacity: 0.72 } : cardStyle}
      data-testid="export-card-pptx"
      data-status={pptxComingSoon ? "coming-soon" : "active"}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "14px", alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <span style={pillBadgeStyle} data-plugin-active={pptxComingSoon ? "false" : pptxPluginInstalled ? "true" : "false"}>
            <BrandIcon name="layers" size={ICON_XS} />
            {pptxComingSoon
              ? t("splitExport.pptxComingSoonBadge", "Sắp ra mắt • Tạm ẩn")
              : t("splitExport.pptxBuiltInBadge", "Tích hợp sẵn • 16:9")}
          </span>
          <h4 style={titleStyle}>{t("splitExport.pptxTitle", "Tệp PowerPoint (.pptx)")}</h4>
          <p style={descStyle}>
            {pptxComingSoon
              ? t(
                  "splitExport.pptxComingSoonDesc",
                  "Tính năng xuất PowerPoint (.pptx) đang được hoàn thiện độ chuẩn bố cục và tạm chuyển về trạng thái Sắp ra mắt để đánh giá chất lượng trước khi mở lại."
                )
              : t("splitExport.pptxBuiltInDesc", "Xuất trực tiếp tệp trình chiếu tương thích PowerPoint, Keynote và Google Slides mà không cần cài thêm phần mềm.")}
          </p>
          <PptxModeSelector mode={effectiveMode} disabled={effectiveDisabled} onSelect={handleModeChange} t={t} />
          <button
            type="button"
            style={effectiveDisabled ? { ...primaryBtnStyle, opacity: 0.55, cursor: "not-allowed" } : primaryBtnStyle}
            disabled={effectiveDisabled}
            onClick={() => {
              if (!pptxComingSoon) onExportPptx(effectiveMode);
            }}
            data-ff-id="export-pptx-btn"
            data-testid="export-pptx-btn"
          >
            {pptxComingSoon
              ? t("splitExport.pptxComingSoonBtn", "Sắp ra mắt (Đang hoàn thiện)")
              : activeFormat === "pptx"
              ? t("splitExport.pptxExportingBtn", "Đang tạo tệp PowerPoint...")
              : t("splitExport.exportPptxBtn", "Xuất PowerPoint (.pptx)")}
          </button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <PptxLimitationsNotice t={t} />
          {showInstallGuide && <PptxLegacyInstallGuide installAction={pptxResult.installAction} onNavigatePluginInstall={onNavigatePluginInstall} t={t} />}
          {!pptxComingSoon && pptxResult && pptxResult.pluginInstalled && (
            <PptxFidelitySummary pptxResult={pptxResult} formatNumber={formatNumber} t={t} />
          )}
        </div>
      </div>
    </article>
  );
};

const FigmaSceneCard: React.FC<{
  figmaSceneResult: FigmaSceneData | null;
  figmaPreflightError: FigmaPreflightErrorState | null;
  activeFormat: SplitExportActiveFormat;
  isBusy: boolean;
  onExportFigmaScene?: () => void;
  formatNumber: FormatNumberFn;
  t: TranslateFn;
}> = ({
  figmaSceneResult,
  figmaPreflightError,
  activeFormat,
  isBusy,
  onExportFigmaScene,
  formatNumber,
  t,
}) => (
  <article style={cardStyle} data-testid="export-figma-scene-card" data-ff-id="export-figma-scene-card">
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <span style={{ ...pillBadgeStyle, backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)" }}>
        <BrandIcon name="layers" size={ICON_XS} />
        {t("splitExport.figmaSceneBadge", "Figma Scene Graph v2 • 1440×900")}
      </span>
      <h4 style={titleStyle}>{t("splitExport.figmaSceneTitle", "Xuất cho Figma (Scene Graph)")}</h4>
      <p style={descStyle}>
        {t(
          "splitExport.figmaSceneDesc",
          "Chạy preflight font & bố cục tại 1440×900 để xuất .cowok-figma.json (Auto Layout + Variables) kèm plugin nhập vào Figma."
        )}
      </p>
    </div>

    {figmaPreflightError && (
      <div
        style={{
          ...receiptBoxStyle,
          border: "1px solid var(--state-warning)",
          backgroundColor: "var(--state-warning-soft)",
          color: "var(--text-primary)",
        }}
        data-testid="figma-missing-fonts-list"
      >
        <strong>{figmaPreflightError.message}</strong>
        {figmaPreflightError.missingFonts.length > 0 && (
          <ul style={{ margin: 0, paddingLeft: "16px" }}>
            {figmaPreflightError.missingFonts.map((mf, idx) => (
              <li key={`${mf.nodeId}-${idx}`}>{mf.remediation}</li>
            ))}
          </ul>
        )}
        {figmaPreflightError.unresolvedCssErrors.length > 0 && (
          <ul style={{ margin: 0, paddingLeft: "16px" }}>
            {figmaPreflightError.unresolvedCssErrors.map((errMsg, idx) => (
              <li key={`css-${idx}`}>{errMsg}</li>
            ))}
          </ul>
        )}
      </div>
    )}

    {figmaSceneResult && (
      <div
        style={receiptBoxStyle}
        data-testid="figma-awaiting-import-steps"
        data-figma-state={figmaSceneResult.scene.state}
      >
        <strong style={{ color: "var(--state-success)" }}>
          {figmaSceneResult.scene.fileName} •{" "}
          {t("splitExport.figmaAwaitingImportLabel", "Chờ nhập vào Figma")}
        </strong>
        <span>
          {t("splitExport.figmaFontsCheckedCount", "Đã kiểm tra {{count}} phông chữ", {
            count: formatNumber(figmaSceneResult.scene.fontsRequired.length),
          })}
        </span>
        <ol style={{ margin: 0, paddingLeft: "16px", display: "flex", flexDirection: "column", gap: "2px" }}>
          <li>{t("splitExport.figmaStep1", "Tải tệp .cowok-figma.json v2 vừa tạo.")}</li>
          <li>{t("splitExport.figmaStep2", "Mở plugin Cowok Figma Dev Importer trong Figma và nạp tệp.")}</li>
          <li>{t("splitExport.figmaStep3", "Chạy figma-compare để xác nhận khớp hình ảnh (verified-editable).")}</li>
        </ol>
      </div>
    )}

    <button
      type="button"
      style={secondaryBtnStyle}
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

const CanvaExportCard: React.FC<{
  canvaReadyResult: CanvaReadyExportData | null;
  canvaImportJob: CanvaImportJobStatus | null;
  airgappedMode: boolean;
  canvaConnectPluginEnabled: boolean;
  activeFormat: SplitExportActiveFormat;
  isBusy: boolean;
  onExportCanvaReady?: () => void;
  onImportToCanva?: () => void;
  formatHumanSize: (bytes: number) => string;
  formatNumber: FormatNumberFn;
  formatTime: FormatTimeFn;
  t: TranslateFn;
}> = ({
  canvaReadyResult,
  canvaImportJob,
  airgappedMode,
  canvaConnectPluginEnabled,
  activeFormat,
  isBusy,
  onExportCanvaReady,
  onImportToCanva,
  formatHumanSize,
  formatNumber,
  formatTime,
  t,
}) => {
  const tier2Blocked = airgappedMode || !canvaConnectPluginEnabled;
  const isRetryable = canvaImportJob?.status === "failed_retryable";
  const safeDesignUrl = getSafeHttpsDesignUrl(canvaImportJob?.designUrl);
  const statusMeta = canvaImportJob ? CANVA_STATUS_I18N[canvaImportJob.status] : null;
  const showNextPoll =
    canvaImportJob &&
    (canvaImportJob.status === "polling" || canvaImportJob.status === "failed_retryable") &&
    typeof canvaImportJob.nextPollAt === "number" &&
    canvaImportJob.nextPollAt > 0;
  const pollWaitSecs = showNextPoll
    ? Math.max(0, Math.ceil((canvaImportJob.nextPollAt! - Date.now()) / MS_PER_SECOND))
    : 0;

  return (
    <article style={cardStyle} data-testid="export-canva-ready-card" data-ff-id="export-canva-ready-card">
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <span style={pillBadgeStyle}>
          <BrandIcon name="deploy" size={ICON_XS} />
          {t("splitExport.canvaReadyBadge", "Tier 1 Nội bộ • <= 300 MB")}
        </span>
        <h4 style={titleStyle}>{t("splitExport.canvaReadyTitle", "Gói Canva-Ready (2 Tầng)")}</h4>
        <p style={descStyle}>
          {t(
            "splitExport.canvaReadyDesc",
            "Tier 1 xuất .pptx shape phẳng tách lớp nền kính mờ dưới chữ chỉnh sửa được + bộ vector PDF/SVG hoàn toàn ngoại tuyến."
          )}
        </p>
      </div>

      {canvaReadyResult && (
        <div style={receiptBoxStyle} data-testid="canva-ready-receipt">
          <strong style={{ color: "var(--state-success)" }}>
            {canvaReadyResult.bundle.pptxFileName} ({formatHumanSize(canvaReadyResult.bundle.pptxByteSize)})
          </strong>
          <span>
            {t("splitExport.canvaOfflineFontCount", "{{fonts}} phông ánh xạ ngoại tuyến • {{plates}} lớp nền tách", {
              fonts: formatNumber(canvaReadyResult.bundle.fontMappings.length),
              plates: formatNumber(canvaReadyResult.bundle.separatedBackdropPlatesCount),
            })}
          </span>
          <span>
            {t("splitExport.canvaAssetKitCount", "Bộ vector đính kèm: {{count}} tệp", {
              count: formatNumber(canvaReadyResult.bundle.assetKit.length),
            })}
          </span>
        </div>
      )}

      <button
        type="button"
        style={primaryBtnStyle}
        disabled={isBusy || !onExportCanvaReady}
        onClick={() => onExportCanvaReady?.()}
        data-ff-id="export-canva-ready-btn"
        data-testid="export-canva-ready-btn"
      >
        {activeFormat === "canva-ready"
          ? t("splitExport.packagingBtn", "Đang đóng gói...")
          : t("splitExport.exportCanvaReadyBtn", "Tải gói Canva-Ready (Offline)")}
      </button>

      <div
        style={{
          borderTop: "1px solid var(--border-subtle)",
          paddingTop: "10px",
          display: "flex",
          flexDirection: "column",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
          <strong style={{ fontSize: "12.5px", color: "var(--text-primary)" }}>
            {t("splitExport.canvaConnectTier2Title", "Tier 2: Đẩy lên Canva (Plugin tùy chọn)")}
          </strong>
          {airgappedMode && (
            <span
              style={{ ...pillBadgeStyle, backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)" }}
              data-testid="canva-airgapped-badge"
            >
              <BrandIcon name="warning" size={ICON_XS} />
              {t("splitExport.canvaAirgappedLock", "Khóa Air-Gapped")}
            </span>
          )}
          {!airgappedMode && !canvaConnectPluginEnabled && (
            <span
              style={{ ...pillBadgeStyle, backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}
              data-testid="canva-plugin-disabled-badge"
            >
              {t("splitExport.canvaPluginDisabledBadge", "Chưa bật tiện ích")}
            </span>
          )}
        </div>

        {canvaImportJob && statusMeta && (
          <div style={receiptBoxStyle} data-testid="canva-import-job-status" data-job-status={canvaImportJob.status}>
            <span>
              {t("splitExport.canvaJobStatusLabel", "Trạng thái:")}{" "}
              <strong>{t(statusMeta.key, statusMeta.fallback)}</strong>
            </span>
            {showNextPoll && (
              <span>
                {t("splitExport.canvaNextPollLabel", "Kiểm tra lại lúc {{time}} ({{seconds}}s)", {
                  time: formatTime(canvaImportJob.nextPollAt),
                  seconds: formatNumber(pollWaitSecs),
                })}
              </span>
            )}
            {safeDesignUrl && (
              <a href={safeDesignUrl} target="_blank" rel="noreferrer" style={{ color: "var(--action-primary)" }}>
                {t("splitExport.canvaOpenDesignLink", "Mở thiết kế trên Canva")}
              </a>
            )}
          </div>
        )}

        <button
          type="button"
          style={tier2Blocked ? { ...secondaryBtnStyle, opacity: 0.55, cursor: "not-allowed" } : secondaryBtnStyle}
          disabled={isBusy || tier2Blocked || !onImportToCanva}
          onClick={() => {
            if (!tier2Blocked) onImportToCanva?.();
          }}
          data-ff-id="export-canva-connect-btn"
          data-testid="export-canva-connect-btn"
        >
          {activeFormat === "canva-connect"
            ? t("splitExport.canvaPushingBtn", "Đang đồng bộ lên Canva...")
            : isRetryable
            ? t("splitExport.canvaRetryPushBtn", "Thử đẩy lại lên Canva")
            : t("splitExport.canvaPushBtn", "Đẩy lên Canva (OAuth)")}
        </button>
      </div>
    </article>
  );
};

export const SharePresentPanel: React.FC<SharePresentPanelProps> = ({
  activeFormat,
  disabled = false,
  htmlResult,
  pdfResult,
  pptxResult,
  pptxPluginInstalled,
  pptxComingSoon = false,
  pptxExportMode,
  figmaSceneResult = null,
  figmaPreflightError = null,
  canvaReadyResult = null,
  canvaImportJob = null,
  airgappedMode = false,
  canvaConnectPluginEnabled = false,
  onPptxExportModeChange,
  onExportOfflineHtml,
  onExportVectorPdf,
  onExportPptx,
  onExportFigmaScene,
  onExportCanvaReady,
  onImportToCanva,
  onNavigatePluginInstall,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber, formatTime } = useFormatter({ locale });
  const isBusy = activeFormat !== null || disabled;
  const formatHumanSize = (bytes: number) => formatHumanFileSize(bytes, formatNumber, t);

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "12px" }} aria-label={t("splitExport.sharePresentTab", "Chia sẻ & Trình chiếu")} data-ff-id="share-present-panel" data-testid="share-present-panel">
      <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)", lineHeight: LINE_HEIGHT_RELAXED }}>
        {t("splitExport.sharePresentSubtitle", "Xuất bản tức thì để trình chiếu, gửi đối tác hoặc in ấn sắc nét — không cần kiến thức lập trình.")}
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px" }}>
        <OfflineHtmlCard htmlResult={htmlResult} activeFormat={activeFormat} isBusy={isBusy} onExport={onExportOfflineHtml} formatNumber={formatNumber} t={t} />
        <VectorPdfCard pdfResult={pdfResult} activeFormat={activeFormat} isBusy={isBusy} onExport={onExportVectorPdf} formatNumber={formatNumber} t={t} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "12px" }}>
        <FigmaSceneCard
          figmaSceneResult={figmaSceneResult}
          figmaPreflightError={figmaPreflightError}
          activeFormat={activeFormat}
          isBusy={isBusy}
          onExportFigmaScene={onExportFigmaScene}
          formatNumber={formatNumber}
          t={t}
        />
        <CanvaExportCard
          canvaReadyResult={canvaReadyResult}
          canvaImportJob={canvaImportJob}
          airgappedMode={airgappedMode}
          canvaConnectPluginEnabled={canvaConnectPluginEnabled}
          activeFormat={activeFormat}
          isBusy={isBusy}
          onExportCanvaReady={onExportCanvaReady}
          onImportToCanva={onImportToCanva}
          formatHumanSize={formatHumanSize}
          formatNumber={formatNumber}
          formatTime={formatTime}
          t={t}
        />
      </div>
      <PptxExportCard
        pptxResult={pptxResult}
        pptxPluginInstalled={pptxPluginInstalled}
        pptxComingSoon={pptxComingSoon}
        controlledMode={pptxExportMode}
        onModeChange={onPptxExportModeChange}
        activeFormat={activeFormat}
        isBusy={isBusy}
        onExportPptx={onExportPptx}
        onNavigatePluginInstall={onNavigatePluginInstall}
        formatNumber={formatNumber}
        t={t}
      />
    </section>
  );
};
