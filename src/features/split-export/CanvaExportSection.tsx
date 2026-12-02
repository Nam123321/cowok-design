// @story 15.2
// @implements AC-03, AC-04, AC-05, AC-06
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type {
  CanvaImportJobStatus,
  CanvaReadyExportData,
} from "../../lib/validations/multi-tool-export";
import {
  EXPORT_CARD_STYLES,
  EXPORT_UI_TOKENS,
  type FormatNumberFn,
  type FormatTimeFn,
  type TranslateFn,
} from "./StandardExportActions";
import type { CanvaOAuthSessionState, SplitExportActiveFormat } from "./useSplitExport";

const MS_PER_SECOND = 1000;

const CANVA_STATUS_I18N: Record<CanvaImportJobStatus["status"], { key: string; fallback: string }> = {
  queued: { key: "splitExport.canvaStatus.queued", fallback: "Đang xếp hàng" },
  uploading: { key: "splitExport.canvaStatus.uploading", fallback: "Đang tải lên Canva" },
  polling: { key: "splitExport.canvaStatus.polling", fallback: "Đang xử lý trên Canva" },
  completed: { key: "splitExport.canvaStatus.completed", fallback: "Đã sẵn sàng trên Canva" },
  failed_retryable: { key: "splitExport.canvaStatus.failed_retryable", fallback: "Tạm nghẽn, có thể thử lại" },
  failed_terminal: { key: "splitExport.canvaStatus.failed_terminal", fallback: "Không thể đồng bộ" },
};

function getSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function usePollWaitSeconds(job: CanvaImportJobStatus | null): { showNextPoll: boolean; pollWaitSecs: number } {
  const isPollingWait = Boolean(
    job &&
      (job.status === "polling" || job.status === "failed_retryable") &&
      typeof job.nextPollAt === "number" &&
      job.nextPollAt > 0
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isPollingWait) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, MS_PER_SECOND);
    return () => clearInterval(timer);
  }, [isPollingWait, job?.nextPollAt]);

  const pollWaitSecs = isPollingWait && job?.nextPollAt
    ? Math.max(0, Math.ceil((job.nextPollAt - nowMs) / MS_PER_SECOND))
    : 0;
  return { showNextPoll: isPollingWait, pollWaitSecs };
}

const CanvaReadyReceiptBox: React.FC<{
  result: CanvaReadyExportData;
  formatHumanSize: (bytes: number) => string;
  formatNumber: FormatNumberFn;
  t: TranslateFn;
}> = ({ result, formatHumanSize, formatNumber, t }) => (
  <div style={EXPORT_CARD_STYLES.receiptBox} data-testid="canva-ready-receipt">
    <strong style={{ color: "var(--state-success)" }}>
      {result.bundle.pptxFileName} ({formatHumanSize(result.bundle.pptxByteSize)})
    </strong>
    <span>
      {t("splitExport.canvaOfflineFontCount", "{{fonts}} phông ánh xạ ngoại tuyến • {{plates}} lớp nền tách", {
        fonts: formatNumber(result.bundle.fontMappings.length),
        plates: formatNumber(result.bundle.separatedBackdropPlatesCount),
      })}
    </span>
    <span>
      {t("splitExport.canvaAssetKitCount", "Bộ vector đính kèm: {{count}} tệp", {
        count: formatNumber(result.bundle.assetKit.length),
      })}
    </span>
  </div>
);

const CanvaTier2StatusBadges: React.FC<{
  airgappedMode: boolean;
  canvaConnectPluginEnabled: boolean;
  t: TranslateFn;
}> = ({ airgappedMode, canvaConnectPluginEnabled, t }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
    <strong style={{ fontSize: "12.5px", color: "var(--text-primary)" }}>
      {t("splitExport.canvaConnectTier2Title", "Tier 2: Đẩy lên Canva (Plugin tùy chọn)")}
    </strong>
    {airgappedMode && (
      <span
        style={{ ...EXPORT_CARD_STYLES.pillBadge, backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)" }}
        data-testid="canva-airgapped-badge"
      >
        <BrandIcon name="warning" size={EXPORT_UI_TOKENS.iconXs} />
        {t("splitExport.canvaAirgappedLock", "Khóa Air-Gapped")}
      </span>
    )}
    {!airgappedMode && !canvaConnectPluginEnabled && (
      <span
        style={{ ...EXPORT_CARD_STYLES.pillBadge, backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}
        data-testid="canva-plugin-disabled-badge"
      >
        {t("splitExport.canvaPluginDisabledBadge", "Chưa bật tiện ích")}
      </span>
    )}
  </div>
);

const CanvaImportJobStatusBox: React.FC<{
  job: CanvaImportJobStatus;
  formatNumber: FormatNumberFn;
  formatTime: FormatTimeFn;
  t: TranslateFn;
}> = ({ job, formatNumber, formatTime, t }) => {
  const statusMeta = CANVA_STATUS_I18N[job.status];
  const safeDesignUrl = getSafeHttpsUrl(job.designUrl);
  const { showNextPoll, pollWaitSecs } = usePollWaitSeconds(job);

  return (
    <div style={EXPORT_CARD_STYLES.receiptBox} data-testid="canva-import-job-status" data-job-status={job.status}>
      <span>
        {t("splitExport.canvaJobStatusLabel", "Trạng thái:")}{" "}
        <strong>{t(statusMeta.key, statusMeta.fallback)}</strong>
      </span>
      {showNextPoll && (
        <span>
          {t("splitExport.canvaNextPollLabel", "Kiểm tra lại lúc {{time}} ({{seconds}}s)", {
            time: formatTime(job.nextPollAt),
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
  );
};

const CanvaOAuthControlBox: React.FC<{
  session: CanvaOAuthSessionState | null;
  isBusy: boolean;
  onStartOAuth?: () => void;
  onExchangeCode?: (code: string, state?: string) => void;
  t: TranslateFn;
}> = ({ session, isBusy, onStartOAuth, onExchangeCode, t }) => {
  const [manualCode, setManualCode] = useState("");
  const safeAuthorizeUrl = getSafeHttpsUrl(session?.authorizeUrl);
  const handleExchange = () => {
    const trimmed = manualCode.trim();
    if (!trimmed || !onExchangeCode) return;
    onExchangeCode(trimmed, session?.state);
    setManualCode("");
  };

  return (
    <div style={{ ...EXPORT_CARD_STYLES.receiptBox, border: "1px solid var(--action-primary)", gap: "8px" }} data-testid="canva-oauth-panel">
      <strong style={{ color: "var(--text-primary)" }}>
        {t("splitExport.canvaOAuthRequiredTitle", "Cần kết nối tài khoản Canva (OAuth PKCE)")}
      </strong>
      {onStartOAuth && (
        <button type="button" style={EXPORT_CARD_STYLES.primaryBtn} disabled={isBusy} onClick={onStartOAuth} data-testid="canva-oauth-start-btn">
          {t("splitExport.canvaOAuthConnectBtn", "Kết nối Canva OAuth")}
        </button>
      )}
      {safeAuthorizeUrl && (
        <a href={safeAuthorizeUrl} target="_blank" rel="noreferrer" style={{ color: "var(--action-primary)", wordBreak: "break-all" }} data-testid="canva-oauth-authorize-link">
          {t("splitExport.canvaOAuthOpenLink", "Mở trang cấp quyền Canva")}
        </a>
      )}
      {session?.manualCodePasteSupported && onExchangeCode && (
        <div style={{ display: "flex", gap: "6px" }}>
          <input
            type="text"
            value={manualCode}
            onChange={(ev) => setManualCode(ev.target.value)}
            placeholder={t("splitExport.canvaOAuthCodePlaceholder", "Dán mã OAuth code từ Canva")}
            style={{ flex: 1, padding: "6px 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-strong)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "12px" }}
            data-testid="canva-oauth-code-input"
          />
          <button type="button" style={EXPORT_CARD_STYLES.secondaryBtn} disabled={isBusy || !manualCode.trim()} onClick={handleExchange} data-testid="canva-oauth-exchange-btn">
            {t("splitExport.canvaOAuthVerifyBtn", "Xác nhận mã")}
          </button>
        </div>
      )}
    </div>
  );
};

function resolveCanvaPushLabel(
  activeFormat: SplitExportActiveFormat,
  isRetryable: boolean,
  t: TranslateFn
): string {
  if (activeFormat === "canva-connect") return t("splitExport.canvaPushingBtn", "Đang đồng bộ lên Canva...");
  if (isRetryable) return t("splitExport.canvaRetryPushBtn", "Thử đẩy lại lên Canva");
  return t("splitExport.canvaPushBtn", "Đẩy lên Canva (OAuth)");
}

export const CanvaExportSection: React.FC<{
  canvaReadyResult: CanvaReadyExportData | null;
  canvaImportJob: CanvaImportJobStatus | null;
  airgappedMode: boolean;
  canvaConnectPluginEnabled: boolean;
  canvaOAuthRequired?: boolean;
  canvaOAuthSession?: CanvaOAuthSessionState | null;
  activeFormat: SplitExportActiveFormat;
  isBusy: boolean;
  onExportCanvaReady?: () => void;
  onImportToCanva?: () => void;
  onStartCanvaOAuth?: () => void;
  onExchangeCanvaOAuthCode?: (code: string, state?: string) => void;
  formatHumanSize: (bytes: number) => string;
  formatNumber: FormatNumberFn;
  formatTime: FormatTimeFn;
}> = (p) => {
  const { t } = useTranslation();
  const tier2Blocked = p.airgappedMode || !p.canvaConnectPluginEnabled;
  const isRetryable = p.canvaImportJob?.status === "failed_retryable";
  const showOAuthControls = !tier2Blocked && Boolean(p.canvaOAuthRequired || p.canvaOAuthSession);

  return (
    <article style={EXPORT_CARD_STYLES.card} data-testid="export-canva-ready-card" data-ff-id="export-canva-ready-card">
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <span style={EXPORT_CARD_STYLES.pillBadge}><BrandIcon name="deploy" size={EXPORT_UI_TOKENS.iconXs} />{t("splitExport.canvaReadyBadge", "Tier 1 Nội bộ • <= 300 MB")}</span>
        <h4 style={EXPORT_CARD_STYLES.title}>{t("splitExport.canvaReadyTitle", "Gói Canva-Ready (2 Tầng)")}</h4>
        <p style={EXPORT_CARD_STYLES.desc}>{t("splitExport.canvaReadyDesc", "Tier 1 xuất .pptx shape phẳng tách lớp nền kính mờ dưới chữ chỉnh sửa được + bộ vector PDF/SVG hoàn toàn ngoại tuyến.")}</p>
      </div>
      {p.canvaReadyResult && <CanvaReadyReceiptBox result={p.canvaReadyResult} formatHumanSize={p.formatHumanSize} formatNumber={p.formatNumber} t={t} />}
      <button type="button" style={EXPORT_CARD_STYLES.primaryBtn} disabled={p.isBusy || !p.onExportCanvaReady} onClick={() => p.onExportCanvaReady?.()} data-ff-id="export-canva-ready-btn" data-testid="export-canva-ready-btn">
        {p.activeFormat === "canva-ready" ? t("splitExport.packagingBtn", "Đang đóng gói...") : t("splitExport.exportCanvaReadyBtn", "Tải gói Canva-Ready (Offline)")}
      </button>
      <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "10px", display: "flex", flexDirection: "column", gap: "8px" }}>
        <CanvaTier2StatusBadges airgappedMode={p.airgappedMode} canvaConnectPluginEnabled={p.canvaConnectPluginEnabled} t={t} />
        {showOAuthControls && <CanvaOAuthControlBox session={p.canvaOAuthSession ?? null} isBusy={p.isBusy} onStartOAuth={p.onStartCanvaOAuth} onExchangeCode={p.onExchangeCanvaOAuthCode} t={t} />}
        {p.canvaImportJob && <CanvaImportJobStatusBox job={p.canvaImportJob} formatNumber={p.formatNumber} formatTime={p.formatTime} t={t} />}
        <button type="button" style={tier2Blocked ? { ...EXPORT_CARD_STYLES.secondaryBtn, opacity: EXPORT_UI_TOKENS.disabledBtnOpacity, cursor: "not-allowed" } : EXPORT_CARD_STYLES.secondaryBtn} disabled={p.isBusy || tier2Blocked || !p.onImportToCanva} onClick={() => { if (!tier2Blocked) p.onImportToCanva?.(); }} data-ff-id="export-canva-connect-btn" data-testid="export-canva-connect-btn">
          {resolveCanvaPushLabel(p.activeFormat, isRetryable, t)}
        </button>
      </div>
    </article>
  );
};
