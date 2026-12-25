// @story 11.2
// @implements AC-03, AC-04 (1-Click External Host MCP Installer Card Grid [5.20] with Safe Backup & 1-Click Rollback)
import React, { useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type { McpHostId, McpHostStatusDto } from "../../lib/validations/mcp-gateway";

const ICON_SIZE = 13;
const SMALL_ICON_SIZE = 11;
const FONT_WEIGHT_SEMIBOLD = 600;

export interface HostInstallerListProps {
  hosts: McpHostStatusDto[];
  serverUrl?: string;
  busyHostId: McpHostId | null;
  verifyingRuntime?: boolean;
  loading: boolean;
  onInstall: (hostId: McpHostId) => void;
  onRollback: (hostId: McpHostId, backupId?: string) => void;
  onVerifyRuntime?: () => void;
}

const CARD_STYLE: React.CSSProperties = {
  padding: "10px 12px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: "8px",
  height: "100%",
  boxSizing: "border-box",
};

const CONNECTED_BADGE_STYLE: React.CSSProperties = {
  fontSize: "10px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  padding: "2px 7px",
  borderRadius: "var(--radius-pill)",
  backgroundColor: "var(--state-success-soft)",
  color: "var(--state-success)",
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  flexShrink: 0,
};

const IDLE_BADGE_STYLE: React.CSSProperties = {
  fontSize: "10px",
  fontWeight: 500,
  padding: "2px 7px",
  borderRadius: "var(--radius-pill)",
  backgroundColor: "var(--bg-subtle)",
  color: "var(--text-muted)",
  flexShrink: 0,
};

const BROKEN_BADGE_STYLE: React.CSSProperties = {
  fontSize: "10px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  padding: "2px 7px",
  borderRadius: "var(--radius-pill)",
  backgroundColor: "var(--state-warning-soft, rgba(217, 119, 6, 0.12))",
  color: "var(--state-warning, #b45309)",
  border: "1px solid var(--state-warning, #d97706)",
  flexShrink: 0,
};

const HostCardActions: React.FC<{
  host: McpHostStatusDto;
  busy: boolean;
  onInstall: (hostId: McpHostId) => void;
  onRollback: (hostId: McpHostId, backupId?: string) => void;
}> = ({ host, busy, onInstall, onRollback }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const cursor = busy ? "wait" : "pointer";
  const handleCopy = () => {
    if (!host.configSnippet) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(host.configSnippet).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      });
    }
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "2px" }}>
      <button
        type="button"
        className="cowok-btn cowok-btn-secondary"
        data-testid={`mcp-install-btn-${host.hostId}`}
        disabled={busy}
        onClick={() => onInstall(host.hostId)}
        style={{
          flex: 1,
          padding: "5px 8px",
          fontSize: "10.5px",
          fontWeight: FONT_WEIGHT_SEMIBOLD,
          borderRadius: "var(--radius-xs)",
          border: "1px solid var(--border-default)",
          backgroundColor: "var(--bg-subtle)",
          color: "var(--text-primary)",
          cursor,
        }}
      >
        {host.installed
          ? t("mcpGateway.reinstallHostBtn", "Cài lại")
          : t("mcpGateway.installHostBtn", "Cài đặt")}
      </button>
      {host.configSnippet && (
        <button
          type="button"
          className="cowok-btn"
          data-testid={`mcp-copy-btn-${host.hostId}`}
          title={host.cliCommand ?? t("mcpGateway.copyConfigTitle", "Sao chép cấu hình MCP")}
          onClick={handleCopy}
          style={{
            padding: "5px 8px",
            fontSize: "10px",
            fontWeight: FONT_WEIGHT_SEMIBOLD,
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-subtle)",
            color: "var(--text-primary)",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
          }}
        >
          <BrandIcon name="copy" size={SMALL_ICON_SIZE} color="currentColor" />
          <span>{copied ? t("mcpGateway.copiedBtn", "Đã chép") : t("mcpGateway.copyBtn", "Copy")}</span>
        </button>
      )}
      {host.latestBackupId && (
        <button
          type="button"
          className="cowok-btn"
          data-testid={`mcp-rollback-btn-${host.hostId}`}
          disabled={busy}
          onClick={() => onRollback(host.hostId, host.latestBackupId ?? undefined)}
          style={{
            padding: "5px 8px",
            fontSize: "10px",
            fontWeight: FONT_WEIGHT_SEMIBOLD,
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-subtle)",
            color: "var(--text-primary)",
            cursor,
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
          }}
        >
          <BrandIcon name="corner-up-left" size={SMALL_ICON_SIZE} color="currentColor" />
          <span>{t("mcpGateway.rollbackBtn", "Khôi phục")}</span>
        </button>
      )}
    </div>
  );
};

const HostInstallerCard: React.FC<{
  host: McpHostStatusDto;
  busy: boolean;
  onInstall: (hostId: McpHostId) => void;
  onRollback: (hostId: McpHostId, backupId?: string) => void;
}> = ({ host, busy, onInstall, onRollback }) => {
  const { t } = useTranslation();
  const isBroken = host.healthStatus === "broken_binary" || host.healthStatus === "malformed";
  return (
    <div data-testid={`mcp-host-card-${host.hostId}`} style={CARD_STYLE}>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px", minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }} title={host.defaultRelativePath}>
            <BrandIcon name="hard-drive" size={ICON_SIZE} color="var(--text-secondary)" />
            <span style={{ fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {host.displayName}
            </span>
          </div>
          {isBroken ? (
            <span
              data-testid={`mcp-status-pill-${host.hostId}`}
              title={host.healthDetail ?? undefined}
              style={BROKEN_BADGE_STYLE}
            >
              {t("mcpGateway.hostBrokenBadge", "Lỗi cấu hình")}
            </span>
          ) : host.installed ? (
            <span data-testid={`mcp-status-pill-${host.hostId}`} style={CONNECTED_BADGE_STYLE}>
              <BrandIcon name="check-circle" size={SMALL_ICON_SIZE} color="var(--state-success)" />
              <span>{t("mcpGateway.hostConnectedBadge", "Đã kết nối")}</span>
            </span>
          ) : (
            <span data-testid={`mcp-status-pill-${host.hostId}`} style={IDLE_BADGE_STYLE}>
              {t("mcpGateway.hostNotConnectedBadge", "Chưa kết nối")}
            </span>
          )}
        </div>
      </div>
      <HostCardActions host={host} busy={busy} onInstall={onInstall} onRollback={onRollback} />
    </div>
  );
};

export const HostInstallerList: React.FC<HostInstallerListProps> = ({
  hosts,
  busyHostId,
  verifyingRuntime = false,
  loading,
  onInstall,
  onRollback,
  onVerifyRuntime,
}) => {
  const { t } = useTranslation();
  return (
    <section
      data-ff-id="mcp-host-installer-list"
      aria-label={t("mcpGateway.hostInstallerTitle", "Kết nối nhanh với Ứng dụng AI trên máy")}
      style={{ display: "flex", flexDirection: "column", gap: "8px" }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <BrandIcon name="execution-pipeline" size={ICON_SIZE} color="var(--text-primary)" />
          <span style={{ fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
            {t("mcpGateway.hostInstallerTitle", "Kết nối nhanh với Ứng dụng AI trên máy")}
          </span>
        </div>
        {onVerifyRuntime && (
          <button
            type="button"
            className="cowok-btn cowok-btn-secondary"
            data-testid="mcp-verify-runtime-btn"
            disabled={verifyingRuntime}
            onClick={onVerifyRuntime}
            style={{
              padding: "4px 10px",
              fontSize: "10.5px",
              fontWeight: FONT_WEIGHT_SEMIBOLD,
              borderRadius: "var(--radius-xs)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-subtle)",
              color: "var(--text-primary)",
              cursor: verifyingRuntime ? "wait" : "pointer",
            }}
          >
            {verifyingRuntime
              ? t("mcpGateway.verifyingBtn", "Đang kiểm tra...")
              : t("mcpGateway.verifyRuntimeBtn", "Kiểm tra kết nối")}
          </button>
        )}
      </div>
      {loading && hosts.length === 0 ? (
        <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "8px" }}>
          {t("mcpGateway.loadingHosts", "Đang tải danh sách ứng dụng...")}
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: "10px" }}>
          {hosts.map((host) => (
            <HostInstallerCard
              key={host.hostId}
              host={host}
              busy={busyHostId === host.hostId}
              onInstall={onInstall}
              onRollback={onRollback}
            />
          ))}
        </div>
      )}
    </section>
  );
};
