// @story 04.1, 08.4, 11.2
import React, { useEffect, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { apiMcpGateway } from "../../../api/mcp-gateway";
import { apiWorkbenchSettings } from "../../../api/workbench-settings";
import { PluginRegistryPanel } from "../../../features/plugins/PluginRegistryPanel";
import { LearnCardReviewQueue } from "../../../features/plugins/LearnCardReviewQueue";
import { CronSyncStatus } from "../../../features/plugins/CronSyncStatus";
import { validateCronSchedules, validateLearnCards, validatePluginCards } from "../../../features/plugin-center/cards";
import { usePluginRegistry } from "../../../features/plugins/hooks/usePluginRegistry";
import { HostInstallerList } from "../../../features/mcp-gateway/HostInstallerList";
import { useMcpGatewayController } from "../../../features/mcp-gateway/useMcpGatewayController";
import { DEFAULT_FLOW_PROJECT_ID } from "../constants";
import { useAutomationsHealthState, useMcpServersState } from "../hooks/useSettingsModalState";
import {
  isValidRemoteHttpsMcpUrl,
  type DiscoveredExternalTool,
  type ExternalMcpServerBinding,
  type McpPermissionTier,
  type VisualVerifyReceipt,
} from "../../../lib/validations/mcp-gateway";

type McpServerEntryDto = Awaited<ReturnType<typeof apiWorkbenchSettings.upsertMcpServer>>;

interface SettingsMcpAutomationsPaneProps {
  selectedTab: "mcp" | "automations";
  projectId?: string;
}

const FONT_WEIGHT_SEMIBOLD = 600;
const LINK_ICON_SIZE = 12;

const DAEMON_BADGE_MAP: Record<
  "online" | "offline" | "checking",
  { key: string; fallback: string; colors: React.CSSProperties }
> = {
  online: {
    key: "settings.daemonStatusOnline",
    fallback: "ONLINE",
    colors: { backgroundColor: "var(--state-success-soft)", color: "var(--state-success)" },
  },
  offline: {
    key: "settings.daemonStatusOffline",
    fallback: "OFFLINE",
    colors: { backgroundColor: "var(--state-danger-soft)", color: "var(--state-danger)" },
  },
  checking: {
    key: "settings.daemonStatusChecking",
    fallback: "CHECKING",
    colors: { backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" },
  },
};

function toSafeServerSlug(rawName: string): string {
  const ascii = rawName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return ascii || `mcp-${Date.now()}`;
}

export const McpHostNoticeCard: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div style={{ padding: "12px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}>
      <div style={{ fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", marginBottom: "3px" }}>
        {t("settings.mcpHostTitle", "Máy chủ MCP Cowok-Design & Tiện ích mở rộng")}
      </div>
      <div style={{ fontSize: "10.5px", color: "var(--text-muted)", lineHeight: "1.45" }}>
        {t(
          "settings.mcpHostOverviewNotice",
          "Kết nối nhanh ứng dụng AI bên ngoài với Cowok-Design, quản lý máy chủ MCP tùy chỉnh và kiểm soát phân quyền công cụ an toàn."
        )}
      </div>
    </div>
  );
};

const SUMMARY_CARD_STYLE: React.CSSProperties = {
  padding: "12px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "10px",
};

const OPEN_CENTER_LINK_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "6px",
  padding: "7px 12px",
  fontSize: "11px",
  fontWeight: FONT_WEIGHT_SEMIBOLD,
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-subtle)",
  color: "var(--text-primary)",
  textDecoration: "none",
};

const SummaryMetricTile: React.FC<{ label: string; value: number; color: string }> = ({ label, value, color }) => (
  <div style={{ padding: "8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)" }}>
    <div style={{ fontSize: "10px", color: "var(--text-muted)" }}>{label}</div>
    <div style={{ fontSize: "14px", fontWeight: FONT_WEIGHT_SEMIBOLD, color }}>{value}</div>
  </div>
);

const McpCenterSummaryCard: React.FC<{
  gateway: ReturnType<typeof useMcpGatewayController>;
}> = ({ gateway }) => {
  const { t } = useTranslation();
  const activeToolsCount = gateway.policies.filter((p) => !p.lockedHumanOnly && p.permissionTier !== "HUMAN_ONLY" && p.enabled).length;
  const lockedToolsCount = gateway.policies.filter((p) => p.lockedHumanOnly || p.permissionTier === "HUMAN_ONLY").length;

  return (
    <div data-testid="mcp-center-summary-card" style={SUMMARY_CARD_STYLE}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px" }}>
        <SummaryMetricTile label={t("mcpGateway.summaryActiveTools", "Công cụ đang bật")} value={activeToolsCount} color="var(--state-success)" />
        <SummaryMetricTile label={t("mcpGateway.summaryLockedActions", "Tác vụ khóa bảo mật")} value={lockedToolsCount} color="var(--state-danger)" />
        <SummaryMetricTile label={t("mcpGateway.summaryRecentActivity", "Hoạt động gần đây")} value={gateway.activities.length} color="var(--text-primary)" />
      </div>
      <a href="/settings?tab=extensions&sub=mcp" data-testid="open-full-mcp-center-btn" className="cowok-btn cowok-btn-secondary" style={OPEN_CENTER_LINK_STYLE}>
        <BrandIcon name="external-link" size={LINK_ICON_SIZE} color="currentColor" />
        <span>{t("mcpGateway.openFullCenterBtn", "Mở Trung tâm MCP & Nhật ký đầy đủ")}</span>
      </a>
    </div>
  );
};

const REMOTE_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const FILE_SCHEME_RE = /^file:/i;
const SENSITIVE_QUERY_VALUE_RE = /([?&][^=&#\s]+)=([^&#\s]+)/g;
const SENSITIVE_FLAG_EQ_RE = /(--?(?:token|api[-_]?key|secret|password|auth|bearer|key)=)(\S+)/gi;
const SENSITIVE_FLAG_SPACE_RE = /(--?(?:token|api[-_]?key|secret|password|auth)\s+)([^\s-]\S*)/gi;
const BEARER_TOKEN_RE = /(Bearer\s+)\S+/gi;

/** Masks inline query values, CLI secret flags, and Bearer tokens inside `commandOrUrl`. */
export function maskCommandOrUrlTokens(raw: string): string {
  return raw
    .replace(SENSITIVE_QUERY_VALUE_RE, "$1=••••")
    .replace(SENSITIVE_FLAG_EQ_RE, "$1••••")
    .replace(SENSITIVE_FLAG_SPACE_RE, "$1••••")
    .replace(BEARER_TOKEN_RE, "$1••••");
}

const TOOL_TIER_BADGE_STYLES: Record<McpPermissionTier, React.CSSProperties> = {
  READ_ONLY: {
    backgroundColor: "var(--state-success-soft)",
    color: "var(--state-success)",
    border: "1px solid var(--state-success)",
  },
  INSPECT: {
    backgroundColor: "var(--bg-subtle)",
    color: "var(--text-secondary)",
    border: "1px solid var(--border-default)",
  },
  REVISE_PROPOSE: {
    backgroundColor: "var(--state-warning-soft, rgba(217, 119, 6, 0.12))",
    color: "var(--state-warning, #b45309)",
    border: "1px solid var(--state-warning, #d97706)",
  },
  HUMAN_ONLY: {
    backgroundColor: "var(--state-danger-soft)",
    color: "var(--state-danger)",
    border: "1px solid var(--state-danger)",
  },
};

const AMBER_NOTICE_STYLE: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: "var(--radius-xs)",
  backgroundColor: "var(--state-warning-soft, rgba(217, 119, 6, 0.10))",
  border: "1px solid var(--state-warning, #d97706)",
  color: "var(--state-warning, #92400e)",
  fontSize: "10.5px",
  lineHeight: "1.45",
};

const ELLIPSIS_TEXT_STYLE: React.CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export const VisualRuntimeUnavailableNotice: React.FC<{
  receipt?: VisualVerifyReceipt | null;
}> = ({ receipt }) => {
  const { t } = useTranslation();
  if (!receipt || receipt.status !== "VISUAL_RUNTIME_UNAVAILABLE") return null;
  return (
    <div
      role="status"
      data-testid="visual-runtime-unavailable-notice"
      style={AMBER_NOTICE_STYLE}
    >
      <div style={{ fontWeight: FONT_WEIGHT_SEMIBOLD, marginBottom: "2px" }}>
        {t("settings.visualVerifyUnavailableTitle", "Live browser verification unavailable")}
      </div>
      <div>
        {t(
          "settings.visualVerifyUnavailableBody",
          "No local Chromium runtime was detected. Static QC audit ({{fallback}}) remains available without fabricating visual pass receipts."
        ).replace("{{fallback}}", receipt.fallbackTool ?? "cowok_qc_audit")}
      </div>
    </div>
  );
};

export const ExternalMcpServersSection: React.FC<{
  bindings: ExternalMcpServerBinding[];
  discoveredToolsByServer?: Record<string, DiscoveredExternalTool[]>;
  onToggleEnabled: (serverId: string, enabled: boolean) => void;
  onToggleAllowMutating: (serverId: string, allowMutatingTools: boolean) => void;
  visualVerifyReceipt?: VisualVerifyReceipt | null;
}> = ({
  bindings,
  discoveredToolsByServer = {},
  onToggleEnabled,
  onToggleAllowMutating,
  visualVerifyReceipt,
}) => {
  const { t } = useTranslation();
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const toggleReveal = (serverId: string) => {
    setRevealedIds((prev) => ({ ...prev, [serverId]: !prev[serverId] }));
  };

  return (
    <section
      data-testid="external-mcp-servers-section"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        padding: "12px",
        borderRadius: "var(--radius-xs)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-surface)",
        minWidth: 0,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", marginBottom: "2px" }}>
          {t("settings.externalMcpTitle", "External MCP Servers & Tool Policies")}
        </div>
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)", lineHeight: "1.4" }}>
          {t(
            "settings.externalMcpDesc",
            "Remote servers require HTTPS with DNS-pinned SSRF guards. Mutating tools stay disabled unless explicitly opted in."
          )}
        </div>
      </div>

      <VisualRuntimeUnavailableNotice receipt={visualVerifyReceipt} />

      {bindings.length === 0 ? (
        <div style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", border: "1px dashed var(--border-subtle)", fontSize: "10.5px", color: "var(--text-muted)" }}>
          {t("settings.externalMcpEmpty", "No external MCP server bindings configured.")}
        </div>
      ) : (
        bindings.map((binding) => {
          const isRevealed = Boolean(revealedIds[binding.serverId]);
          const shownEndpoint = isRevealed
            ? binding.commandOrUrl
            : maskCommandOrUrlTokens(binding.commandOrUrl);
          const tools = discoveredToolsByServer[binding.serverId] ?? [];

          return (
            <div
              key={binding.serverId}
              data-testid={`external-mcp-row-${binding.serverId}`}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                padding: "10px",
                borderRadius: "var(--radius-xs)",
                border: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-workspace)",
                minWidth: 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  minWidth: 0,
                }}
              >
                <div style={{ minWidth: 0, flex: "1 1 180px" }}>
                  <div
                    style={{
                      fontSize: "11.5px",
                      fontWeight: FONT_WEIGHT_SEMIBOLD,
                      color: "var(--text-primary)",
                      fontFamily: "var(--font-mono)",
                      ...ELLIPSIS_TEXT_STYLE,
                    }}
                  >
                    {binding.displayName}
                  </div>
                  <div
                    data-testid={`external-mcp-endpoint-${binding.serverId}`}
                    title={isRevealed ? binding.commandOrUrl : undefined}
                    style={{
                      fontSize: "10px",
                      color: "var(--text-muted)",
                      fontFamily: "var(--font-mono)",
                      ...ELLIPSIS_TEXT_STYLE,
                    }}
                  >
                    {binding.transport.toUpperCase()} • {shownEndpoint}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    data-testid={`external-mcp-reveal-${binding.serverId}`}
                    onClick={() => toggleReveal(binding.serverId)}
                    style={{
                      height: "24px",
                      padding: "0 8px",
                      fontSize: "10px",
                      fontWeight: FONT_WEIGHT_SEMIBOLD,
                      borderRadius: "var(--radius-xs)",
                      border: "1px solid var(--border-default)",
                      backgroundColor: "var(--bg-subtle)",
                      color: "var(--text-secondary)",
                      cursor: "pointer",
                    }}
                  >
                    {isRevealed
                      ? t("settings.externalMcpHideBtn", "Hide")
                      : t("settings.externalMcpRevealBtn", "Reveal")}
                  </button>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      fontSize: "10.5px",
                      color: "var(--text-primary)",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      role="switch"
                      aria-checked={binding.enabled}
                      data-testid={`external-mcp-enabled-${binding.serverId}`}
                      checked={binding.enabled}
                      onChange={(e) => onToggleEnabled(binding.serverId, e.target.checked)}
                    />
                    <span>{t("settings.externalMcpEnabledLabel", "Enabled")}</span>
                  </label>
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "6px",
                  padding: "7px 8px",
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--state-warning, #d97706)",
                  backgroundColor: "var(--state-warning-soft, rgba(217, 119, 6, 0.10))",
                  color: "var(--state-warning, #92400e)",
                }}
              >
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "10.5px",
                    fontWeight: FONT_WEIGHT_SEMIBOLD,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    role="switch"
                    aria-checked={binding.allowMutatingTools}
                    data-testid={`external-mcp-mutating-${binding.serverId}`}
                    checked={binding.allowMutatingTools}
                    onChange={(e) =>
                      onToggleAllowMutating(binding.serverId, e.target.checked)
                    }
                  />
                  <span>
                    {t("settings.externalMcpAllowMutatingLabel", "Allow mutating tools")}
                  </span>
                </label>
                <span style={{ fontSize: "9.5px", lineHeight: "1.35" }}>
                  {t(
                    "settings.externalMcpAllowMutatingWarning",
                    "Warning: allows external writes or state changes. Keep off unless required."
                  )}
                </span>
              </div>

              {tools.length > 0 && (
                <div
                  data-testid={`external-mcp-tools-${binding.serverId}`}
                  style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}
                >
                  {tools.map((tool) => (
                    <span
                      key={`${binding.serverId}-${tool.name}`}
                      data-testid={`external-mcp-tool-badge-${tool.name}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "5px",
                        padding: "2px 6px",
                        borderRadius: "var(--radius-pill)",
                        fontSize: "9.5px",
                        fontWeight: FONT_WEIGHT_SEMIBOLD,
                        ...TOOL_TIER_BADGE_STYLES[tool.permissionTier],
                      }}
                    >
                      <span>{tool.name}</span>
                      <span style={{ opacity: 0.85 }}>{tool.permissionTier}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}
    </section>
  );
};

export const McpAddServerForm: React.FC<{
  onCreated: (saved: McpServerEntryDto) => void;
  onError: (msg: string | null) => void;
}> = ({ onCreated, onError }) => {
  const { t } = useTranslation();
  const [newName, setNewName] = useState("");
  const [newCommand, setNewCommand] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    const cleanCmd = newCommand.trim();
    if (!cleanName || !cleanCmd) {
      setUrlError(null);
      onError(t("settings.mcpEmptyValidation", "Vui lòng nhập đầy đủ tên và lệnh/URL MCP."));
      return;
    }
    const isRemote = REMOTE_SCHEME_RE.test(cleanCmd) || FILE_SCHEME_RE.test(cleanCmd);
    if (isRemote) {
      const check = isValidRemoteHttpsMcpUrl(cleanCmd);
      if (!check.ok) {
        const msg = t(
          "settings.mcpHttpsRequiredError",
          "Remote MCP servers must use https:// without embedded credentials."
        );
        setUrlError(msg);
        onError(msg);
        return;
      }
    }
    setUrlError(null);
    onError(null);
    try {
      const saved = await apiWorkbenchSettings.upsertMcpServer({
        serverSlug: toSafeServerSlug(cleanName),
        displayName: cleanName,
        transportKind: isRemote ? "http_sse" : "stdio",
        commandOrUrl: cleanCmd,
        permissionTier: "read_only",
        enabled: false,
      });
      setNewName("");
      setNewCommand("");
      onCreated(saved);
    } catch (err) {
      const detail = err instanceof Error ? `: ${err.message}` : "";
      onError(`${t("settings.mcpDaemonError", "Không thể lưu máy chủ MCP")}${detail}`);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="mcp-add-server-form"
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "6px",
        marginBottom: "8px",
        minWidth: 0,
      }}
    >
      <input
        type="text"
        value={newName}
        onChange={(e) => setNewName(e.target.value)}
        placeholder={t("settings.mcpNamePlaceholder", "Tên MCP (vd: custom-figma)")}
        className="cowok-input"
        style={{
          flex: "1 1 120px",
          minWidth: 0,
          height: "28px",
          padding: "0 8px",
          fontSize: "11px",
          borderRadius: "var(--radius-xs)",
          border: "1px solid var(--border-default)",
          backgroundColor: "var(--bg-workspace)",
          color: "var(--text-primary)",
        }}
      />
      <input
        type="text"
        value={newCommand}
        onChange={(e) => {
          setNewCommand(e.target.value);
          if (urlError) setUrlError(null);
        }}
        placeholder={t("settings.mcpCmdPlaceholder", "Lệnh / URL (vd: npx -y ...)")}
        aria-invalid={Boolean(urlError)}
        className="cowok-input"
        style={{
          flex: "2 1 180px",
          minWidth: 0,
          height: "28px",
          padding: "0 8px",
          fontSize: "11px",
          borderRadius: "var(--radius-xs)",
          border: urlError ? "1px solid var(--state-danger)" : "1px solid var(--border-default)",
          backgroundColor: "var(--bg-workspace)",
          color: "var(--text-primary)",
        }}
      />
      <button
        type="submit"
        className="cowok-btn cowok-btn-primary"
        style={{
          height: "28px",
          padding: "0 10px",
          fontSize: "10.5px",
          fontWeight: FONT_WEIGHT_SEMIBOLD,
          borderRadius: "var(--radius-xs)",
          cursor: "pointer",
          flexShrink: 0,
        }}
      >
        {t("settings.saveBtn", "Lưu")}
      </button>
      {urlError && (
        <div
          role="alert"
          data-testid="mcp-add-url-error"
          style={{
            flex: "1 1 100%",
            minWidth: 0,
            fontSize: "10px",
            color: "var(--state-danger)",
          }}
        >
          {urlError}
        </div>
      )}
    </form>
  );
};

const McpServerRows: React.FC<{
  servers: McpServerEntryDto[];
  onDelete: (id: string) => void;
}> = ({ servers, onDelete }) => {
  const { t } = useTranslation();
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  if (servers.length === 0) {
    return (
      <div style={{ padding: "10px 12px", borderRadius: "var(--radius-xs)", border: "1px dashed var(--border-subtle)", fontSize: "11px", color: "var(--text-muted)" }}>
        {t("settings.mcpEmptyCustomServers", "Chưa có máy chủ MCP tùy chỉnh nào được đăng ký.")}
      </div>
    );
  }
  return (
    <>
      {servers.map((mcp) => {
        const revealed = Boolean(revealedIds[mcp.id]);
        const shownCmd = revealed ? mcp.commandOrUrl : maskCommandOrUrlTokens(mcp.commandOrUrl);
        return (
          <div
            key={mcp.id}
            style={{
              padding: "8px 10px",
              borderRadius: "var(--radius-xs)",
              border: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-workspace)",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              minWidth: 0,
            }}
          >
            <div style={{ minWidth: 0, flex: "1 1 180px" }}>
              <div style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", fontFamily: "var(--font-mono)", ...ELLIPSIS_TEXT_STYLE }}>{mcp.displayName}</div>
              <div style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-mono)", ...ELLIPSIS_TEXT_STYLE }}>{mcp.transportKind.toUpperCase()} • {shownCmd}</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setRevealedIds((prev) => ({ ...prev, [mcp.id]: !prev[mcp.id] }))}
                style={{
                  border: "1px solid var(--border-default)",
                  background: "var(--bg-subtle)",
                  color: "var(--text-secondary)",
                  fontSize: "9.5px",
                  fontWeight: FONT_WEIGHT_SEMIBOLD,
                  borderRadius: "var(--radius-xs)",
                  padding: "2px 6px",
                  cursor: "pointer",
                }}
              >
                {revealed
                  ? t("settings.externalMcpHideBtn", "Hide")
                  : t("settings.externalMcpRevealBtn", "Reveal")}
              </button>
              <span style={{ fontSize: "9.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: "2px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)", border: "1px solid var(--state-success)" }}>{mcp.lastHealthStatus.toUpperCase()}</span>
              <button type="button" onClick={() => onDelete(mcp.id)} aria-label={t("common.delete", "Xóa")} style={{ border: "none", background: "transparent", color: "var(--text-muted)", fontSize: "10px", cursor: "pointer" }}>×</button>
            </div>
          </div>
        );
      })}
    </>
  );
};

export const McpClientRegistryList: React.FC<{
  visualVerifyReceipt?: VisualVerifyReceipt | null;
}> = ({ visualVerifyReceipt }) => {
  const { t } = useTranslation();
  const { servers, setServers, mcpError, setMcpError } = useMcpServersState();
  const [adding, setAdding] = useState(false);
  const [fetchedVisualReceipt, setFetchedVisualReceipt] = useState<VisualVerifyReceipt | null>(null);

  useEffect(() => {
    if (visualVerifyReceipt !== undefined) return;
    let cancelled = false;
    apiMcpGateway
      .getVisualVerifyStatus()
      .then((receipt) => {
        if (!cancelled) {
          setFetchedVisualReceipt(receipt);
        }
      })
      .catch(() => {
        // Keep null when daemon is offline so no synthetic runtime status is fabricated.
      });
    return () => {
      cancelled = true;
    };
  }, [visualVerifyReceipt]);

  const effectiveVisualReceipt =
    visualVerifyReceipt !== undefined ? visualVerifyReceipt : fetchedVisualReceipt;

  const handleDeleteServer = async (id: string) => {
    setMcpError(null);
    const prevSnapshot = servers;
    setServers((prev) => prev.filter((s) => s.id !== id));
    try {
      await apiWorkbenchSettings.deleteMcpServer(id);
    } catch (err) {
      setServers(prevSnapshot);
      const detail = err instanceof Error ? `: ${err.message}` : "";
      setMcpError(`${t("settings.mcpDaemonError", "Không thể xóa máy chủ MCP")}${detail}`);
    }
  };

  const persistServerPolicy = async (
    serverSlug: string,
    patch: { enabled?: boolean; allowMutatingTools?: boolean }
  ) => {
    const target = servers.find((s) => s.serverSlug === serverSlug);
    if (!target) return;
    setMcpError(null);
    const prevSnapshot = servers;
    const nextEnabled = patch.enabled ?? target.enabled;
    const nextAllowMutating = patch.allowMutatingTools ?? target.allowMutatingTools ?? false;
    setServers((prev) =>
      prev.map((s) =>
        s.serverSlug === serverSlug
          ? {
              ...s,
              enabled: nextEnabled,
              allowMutatingTools: nextAllowMutating,
              permissionTier: nextAllowMutating ? "revise_propose" : "read_only",
            }
          : s
      )
    );
    try {
      const saved = await apiWorkbenchSettings.upsertMcpServer({
        projectId: target.projectId ?? null,
        serverSlug: target.serverSlug,
        displayName: target.displayName,
        transportKind: target.transportKind,
        commandOrUrl: target.commandOrUrl,
        permissionTier: nextAllowMutating ? "revise_propose" : "read_only",
        enabled: nextEnabled,
        allowMutatingTools: nextAllowMutating,
      });
      setServers((prev) => prev.map((s) => (s.id === saved.id || s.serverSlug === saved.serverSlug ? saved : s)));
    } catch (err) {
      setServers(prevSnapshot);
      const detail = err instanceof Error ? `: ${err.message}` : "";
      setMcpError(`${t("settings.mcpDaemonError", "Không thể cập nhật máy chủ MCP")}${detail}`);
    }
  };

  const externalBindings: ExternalMcpServerBinding[] = servers.map((srv) => ({
    serverId: srv.serverSlug,
    displayName: srv.displayName,
    transport: srv.transportKind === "stdio" ? "stdio" : "https",
    commandOrUrl: srv.commandOrUrl,
    args: [],
    envAllowlist: [],
    enabled: srv.enabled ?? false,
    allowMutatingTools: srv.allowMutatingTools ?? false,
    timeoutMs: 12_000,
  }));

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px" }}>
        <label style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("settings.mcpClientTitle", "Danh sách Máy chủ MCP đã đăng ký")}
        </label>
        <button type="button" onClick={() => setAdding((v) => !v)} className="cowok-btn cowok-btn-secondary" style={{ padding: "4px 10px", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)", cursor: "pointer" }}>
          {adding ? t("settings.cancelBtn", "Hủy") : t("settings.addMcpBtn", "+ Thêm MCP Server")}
        </button>
      </div>
      {mcpError && (
        <div role="alert" data-testid="settings-mcp-error" style={{ padding: "6px 10px", marginBottom: "8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-danger-soft)", border: "1px solid var(--state-danger)", color: "var(--state-danger)", fontSize: "11px" }}>
          {mcpError}
        </div>
      )}
      {adding && (
        <McpAddServerForm
          onError={setMcpError}
          onCreated={(saved) => {
            setServers((prev) => [...prev.filter((s) => s.id !== saved.id), saved]);
            setAdding(false);
          }}
        />
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <McpServerRows servers={servers} onDelete={(id) => void handleDeleteServer(id)} />
      </div>
      <div style={{ marginTop: "12px" }}>
        <VisualRuntimeUnavailableNotice receipt={effectiveVisualReceipt} />
      </div>
      {externalBindings.length > 0 && (
        <div style={{ marginTop: "12px" }}>
          <ExternalMcpServersSection
            bindings={externalBindings}
            onToggleEnabled={(serverId, next) => void persistServerPolicy(serverId, { enabled: next })}
            onToggleAllowMutating={(serverId, next) =>
              void persistServerPolicy(serverId, { allowMutatingTools: next })
            }
          />
        </div>
      )}
    </div>
  );
};

const AutomationsStatusSummary: React.FC<{ daemonHealth: "online" | "offline" | "checking" }> = ({ daemonHealth }) => {
  const { t } = useTranslation();
  const badgeSpec = DAEMON_BADGE_MAP[daemonHealth];
  return (
    <>
      <div>
        <div style={{ fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", marginBottom: "3px" }}>{t("settings.automationsTitle", "Tác vụ nền & Tự động hóa định kỳ")}</div>
        <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "12px", lineHeight: "1.4" }}>{t("settings.automationsDesc", "Theo dõi tiến trình dịch vụ nền, lịch đồng bộ và webhook callbacks")}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <div style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.daemonLoopbackTitle", "Dịch vụ cục bộ Cowok (Loopback)")}</div>
            <div style={{ fontSize: "10px", color: "var(--text-muted)" }}>{t("settings.daemonLoopbackSubtitle", "127.0.0.1 • Kết nối cục bộ bảo mật")}</div>
          </div>
          <span data-testid="automations-daemon-status" style={{ fontSize: "9.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: "2px 6px", borderRadius: "10px", border: "1px solid var(--border-subtle)", ...badgeSpec.colors }}>{t(badgeSpec.key, badgeSpec.fallback)}</span>
        </div>
        <div style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.autoSnapshotTitle", "State & Graph AST Snapshots")}</div>
            <div style={{ fontSize: "10px", color: "var(--text-muted)" }}>{t("settings.autoSnapshotDesc", "On-demand only • Trigger manual snapshot from Toolbar or Flow Workbench")}</div>
          </div>
          <span data-testid="automations-snapshot-status" style={{ fontSize: "9.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: "2px 6px", borderRadius: "10px", backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
            {daemonHealth === "online" ? t("settings.snapshotCadenceReady", "MANUAL ONLY") : t("settings.snapshotCadencePaused", "NOT SCHEDULED")}
          </span>
        </div>
      </div>
    </>
  );
};

const McpGatewayCompactSection: React.FC<{
  gateway: ReturnType<typeof useMcpGatewayController>;
}> = ({ gateway }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
    {gateway.error && (
      <div role="alert" data-testid="mcp-gateway-error" style={{ padding: "6px 10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-danger-soft)", border: "1px solid var(--state-danger)", color: "var(--state-danger)", fontSize: "11px" }}>
        {gateway.error}
      </div>
    )}
    {gateway.feedback && (
      <div role="status" data-testid="mcp-gateway-feedback" style={{ padding: "6px 10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-success-soft)", border: "1px solid var(--state-success)", color: "var(--state-success)", fontSize: "11px" }}>
        {gateway.feedback}
      </div>
    )}
    <HostInstallerList
      hosts={gateway.hosts}
      serverUrl={gateway.serverUrl}
      busyHostId={gateway.busyHostId}
      verifyingRuntime={gateway.verifyingRuntime}
      loading={gateway.loading}
      onInstall={(hostId) => void gateway.installHost(hostId)}
      onRollback={(hostId, backupId) => void gateway.rollbackHost(hostId, backupId)}
      onVerifyRuntime={() => void gateway.verifyRuntime()}
    />
    <McpCenterSummaryCard gateway={gateway} />
  </div>
);

const SettingsMcpTabContent: React.FC<{
  registry: ReturnType<typeof usePluginRegistry>;
  gateway: ReturnType<typeof useMcpGatewayController>;
}> = ({ registry, gateway }) => {
  const pluginCheck = validatePluginCards(registry.plugins);
  const cardCheck = validateLearnCards(registry.learnCards);
  return (
    <>
      <McpHostNoticeCard />
      <McpGatewayCompactSection gateway={gateway} />
      <McpClientRegistryList />
      <PluginRegistryPanel
        plugins={pluginCheck.valid}
        loading={registry.loading}
        error={registry.pluginError ?? pluginCheck.error}
        pendingActionId={registry.actionPendingId}
        actionFeedback={registry.actionFeedback}
        onRefresh={() => void registry.refreshAll()}
        onTransition={(plugin, target) => void registry.transitionPlugin(plugin, target)}
        onQuarantine={(plugin, reason) => void registry.quarantinePlugin(plugin, reason)}
        onPromoteStaging={(plugin, reason) => void registry.promoteStaging(plugin, reason)}
        onDiscardStaging={(plugin, reason) => void registry.discardStaging(plugin, reason)}
      />
      <LearnCardReviewQueue
        cards={cardCheck.valid}
        loading={registry.loading}
        error={registry.learnError ?? cardCheck.error}
        pendingActionId={registry.actionPendingId}
        actionFeedback={registry.actionFeedback}
        onRefresh={() => void registry.refreshAll()}
        onApprove={(card, reason) => void registry.approveLearnCard(card, reason)}
        onReject={(card, reason) => void registry.rejectLearnCard(card, reason)}
      />
    </>
  );
};

export const SettingsMcpAutomationsPane: React.FC<SettingsMcpAutomationsPaneProps> = ({
  selectedTab,
  projectId,
}) => {
  const [fallbackProjectId, setFallbackProjectId] = useState("");
  useEffect(() => {
    if (projectId?.trim()) return;
    let cancelled = false;
    void apiHarnessDaemon
      .listProjects()
      .then((res) => {
        if (cancelled) return;
        const firstActive = res.find((p) => !p.trash_deleted_at) ?? res[0];
        if (firstActive?.id) setFallbackProjectId(firstActive.id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  const resolvedProjectId = projectId?.trim() || fallbackProjectId || DEFAULT_FLOW_PROJECT_ID;
  const daemonHealth = useAutomationsHealthState(selectedTab);
  const pluginRegistry = usePluginRegistry(resolvedProjectId, selectedTab);
  const mcpGateway = useMcpGatewayController(selectedTab === "mcp");

  if (selectedTab === "mcp") {
    return <SettingsMcpTabContent registry={pluginRegistry} gateway={mcpGateway} />;
  }
  const pluginCheck = validatePluginCards(pluginRegistry.plugins);
  const scheduleCheck = validateCronSchedules(pluginRegistry.schedulesByPlugin);
  const cronPlugins = pluginCheck.valid.filter((p) => p.sourceType !== "builtin" || Boolean(p.upstreamRepoUrl));
  return (
    <>
      <AutomationsStatusSummary daemonHealth={daemonHealth} />
      <CronSyncStatus
        plugins={cronPlugins}
        schedulesByPlugin={scheduleCheck.valid}
        loading={pluginRegistry.loading}
        error={pluginRegistry.cronError ?? pluginCheck.error ?? scheduleCheck.error}
        pendingActionId={pluginRegistry.actionPendingId}
        actionFeedback={pluginRegistry.actionFeedback}
        onRefresh={() => void pluginRegistry.refreshAll()}
        onSyncNow={(plugin, refreshAuth) => void pluginRegistry.triggerSyncNow(plugin, refreshAuth)}
        onSaveSchedule={(plugin, cronExpr, url) => pluginRegistry.saveSchedule(plugin, cronExpr, url)}
      />
    </>
  );
};
