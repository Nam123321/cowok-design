// @story 16.2
// @implements Non-Tech Official Provider Installer Progress + Manual Terminal Fallback
import React, { useEffect, useState } from "react";
import { apiDecision } from "@/api/decision";
import { useTranslation } from "@/hooks/useTranslation";
import { openExternalUrl } from "@/lib/open-external-url";
import type { ByosInstallJobDto } from "@/lib/validations/decision";
import type { FlagshipByosMeta } from "./ByosFlagshipProviderCard";

const COPY_FEEDBACK_MS = 1800;
const INSTALL_POLL_MS = 1500;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const PERCENT_FULL = 100;
const BODY_LINE_HEIGHT = 1.45;

function useInstallJobPolling(
  installJob: ByosInstallJobDto | null,
  onCompleted: () => void,
  onUpdate: (job: ByosInstallJobDto) => void,
  onError: (msg: string) => void
) {
  const isRunning = Boolean(installJob && ["queued", "downloading", "installing", "verifying"].includes(installJob.phase));
  useEffect(() => {
    if (!installJob || !isRunning) return undefined;
    let active = true;
    const timer = setInterval(() => {
      void apiDecision.getByosInstallJob(installJob.jobId).then((res) => {
        if (!active) return;
        onUpdate(res.data);
        if (res.data.phase === "completed" && res.data.installed) onCompleted();
      }, (err: unknown) => {
        if (active) onError(err instanceof Error ? err.message : "Install poll failed");
      });
    }, INSTALL_POLL_MS);
    return () => { active = false; clearInterval(timer); };
  }, [installJob, isRunning, onCompleted, onUpdate, onError]);
}

const ManualInstallSection: React.FC<{ meta: FlagshipByosMeta; expanded: boolean; onToggle: () => void }> = ({ meta, expanded, onToggle }) => {
  const { t } = useTranslation();
  const [osTab, setOsTab] = useState<"unix" | "win">("unix");
  const [copied, setCopied] = useState(false);
  const cmd = osTab === "unix" ? meta.manualUnixCmd : meta.manualWindowsCmd;
  const handleCopy = () => {
    void navigator.clipboard?.writeText(cmd).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    });
  };
  return (
    <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "7px" }}>
      <button type="button" data-testid={`byos-manual-cmd-toggle-${meta.id}`} onClick={onToggle} style={{ border: "none", background: "transparent", padding: 0, fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)", cursor: "pointer" }}>
        {expanded ? `${t("byos.hideManualCmd", "Ẩn lệnh cài thủ công")} ▲` : `${t("byos.showManualCmd", "Hoặc xem lệnh cài thủ công qua Terminal")} ▼`}
      </button>
      {expanded && (
        <div style={{ marginTop: "6px", display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ display: "inline-flex", gap: "4px" }}>
            {(["unix", "win"] as const).map((tab) => (
              <button key={tab} type="button" onClick={() => setOsTab(tab)} style={{ padding: "2px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: osTab === tab ? "var(--bg-selected)" : "var(--bg-subtle)", color: "var(--text-primary)", fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer" }}>
                {tab === "unix" ? "macOS / Linux" : "Windows"}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", padding: "6px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}>
            <code style={{ fontSize: "10.5px", color: "var(--text-primary)", wordBreak: "break-all" }}>{cmd}</code>
            <button type="button" onClick={handleCopy} style={{ padding: "3px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10px", cursor: "pointer", flexShrink: 0 }}>
              {copied ? t("byos.copied", "Đã chép") : t("byos.copy", "Chép")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const InstallConfirmBox: React.FC<{ meta: FlagshipByosMeta; onConfirm: () => void; onCancel: () => void }> = ({ meta, onConfirm, onCancel }) => {
  const { t } = useTranslation();
  return (
    <div data-testid={`byos-install-confirm-box-${meta.id}`} style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-subtle)", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
        {t("byos.confirmOfficialSource", "Xác nhận tải bộ cài từ nguồn chính thức:")} <code>{meta.officialInstallUrl ?? meta.officialDocsUrl}</code>
      </div>
      <div style={{ display: "flex", gap: "6px" }}>
        <button type="button" data-testid={`byos-confirm-install-btn-${meta.id}`} onClick={onConfirm} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "none", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer" }}>
          {t("byos.confirmProceedBtn", "Đồng ý & Cài ngay")}
        </button>
        <button type="button" onClick={onCancel} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "transparent", color: "var(--text-secondary)", fontSize: "10.5px", cursor: "pointer" }}>
          {t("byos.cancelBtn", "Hủy")}
        </button>
      </div>
    </div>
  );
};

const InstallProgressBox: React.FC<{ job: ByosInstallJobDto }> = ({ job }) => (
  <div data-testid={`byos-install-progress-${job.providerId}`} style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: "5px" }}>
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
      <span>{job.message}</span>
      <span>{job.progressPct}%</span>
    </div>
    <div style={{ height: "5px", borderRadius: `${PERCENT_FULL}px`, backgroundColor: "var(--border-subtle)", overflow: "hidden" }}>
      <div style={{ width: `${job.progressPct}%`, height: "100%", backgroundColor: job.phase === "failed" ? "var(--state-danger)" : "var(--action-primary)" }} />
    </div>
  </div>
);

export const ByosInstallSection: React.FC<{ meta: FlagshipByosMeta; onInstalled: () => void }> = ({ meta, onInstalled }) => {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [installJob, setInstallJob] = useState<ByosInstallJobDto | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(false);

  useEffect(() => {
    setConfirming(false);
    setInstallJob(null);
    setInstallError(null);
    setShowManual(false);
  }, [meta.id]);

  const activeInstallJob = installJob && installJob.providerId === meta.id ? installJob : null;
  useInstallJobPolling(activeInstallJob, onInstalled, setInstallJob, setInstallError);

  const handleConfirmInstall = async () => {
    setInstallError(null);
    setConfirming(false);
    try {
      const res = await apiDecision.startByosInstall({ providerId: meta.id, confirmed: true });
      setInstallJob(res.data);
      if (res.data.phase === "completed" && res.data.installed) onInstalled();
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : t("byos.installStartFailed", "Không thể bắt đầu cài đặt."));
    }
  };

  const installCompleted = Boolean(activeInstallJob?.phase === "completed" && activeInstallJob.installed);

  return (
    <div data-testid={`byos-not-installed-${meta.id}`} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: BODY_LINE_HEIGHT }}>
        {installCompleted
          ? t("byos.installCompletedSyncing", "Công cụ đã có sẵn trên máy — đang cập nhật trạng thái kết nối...")
          : t("byos.notInstalledExplain", "Công cụ này chưa có trên máy. Hệ thống sẽ tải trực tiếp bộ cài chính chủ từ nhà cung cấp để bạn dùng ngay mà không cần mở Terminal.")}
      </div>
      {!confirming && !activeInstallJob && (
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <button type="button" data-testid={`byos-start-install-btn-${meta.id}`} onClick={() => setConfirming(true)} style={{ height: "28px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "none", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer" }}>
            {t("byos.installAndConnectBtn", "Cài đặt & Kết nối")}
          </button>
          <a
            href={meta.officialDocsUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              void openExternalUrl(meta.officialDocsUrl);
            }}
            style={{ fontSize: "11px", color: "var(--action-primary)", textDecoration: "none", fontWeight: WEIGHT_MEDIUM }}
          >
            {t("byos.officialDocsLink", "Trang chủ nhà cung cấp ↗")}
          </a>
        </div>
      )}
      {confirming && <InstallConfirmBox meta={meta} onConfirm={() => void handleConfirmInstall()} onCancel={() => setConfirming(false)} />}
      {activeInstallJob && <InstallProgressBox job={activeInstallJob} />}
      {installError && <div style={{ fontSize: "10.5px", color: "var(--state-danger)" }}>{installError}</div>}
      <ManualInstallSection meta={meta} expanded={showManual} onToggle={() => setShowManual((v) => !v)} />
    </div>
  );
};
