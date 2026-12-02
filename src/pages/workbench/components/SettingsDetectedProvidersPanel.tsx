// @story 04.3, 11.1, 16.2
// @implements Unified Block 1 Local BYOS Provider Hub (5 Flagship Providers + Brand Logos + Multi-Account Manual Switch + Non-Tech Installer)
import React, { useEffect, useMemo, useState } from "react";
import { apiBotFleet } from "../../../api/bot-fleet";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { LlmProviderLogo } from "../../../components/ui/LlmProviderLogo";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { BotFleetProvidersStatusData } from "../../../lib/validations/bot-fleet";
import type { ByosAccountDto, ByosFlagshipProviderId } from "../../../lib/validations/decision";
import type { CliDiagnosticItem } from "../../../lib/validations/workbench-settings";
import {
  ByosFlagshipProviderCard,
  FLAGSHIP_BYOS_PROVIDERS,
  resolveFlagshipUnifiedState,
} from "./ByosFlagshipProviderCard";
import { ByosAccountsRightDrawer } from "./ByosAccountsRightDrawer";
import { ByosProviderManagePanel } from "./ByosProviderManagePanel";
import { OPEN_BYOS_DRAWER_EVENT } from "./SettingsProviderQuotaPanel";

export interface SettingsDetectedProvidersPanelProps {
  readyTools: CliDiagnosticItem[];
  setupTools: CliDiagnosticItem[];
  moreTools: CliDiagnosticItem[];
  connectedIds: string[];
  loading: boolean;
  probingId: string | null;
  onToggleConnect: (tool: CliDiagnosticItem) => void;
  onRecheckAll: () => void;
  onProbeTool: (cliId: string) => void;
  botFleetStatus?: BotFleetProvidersStatusData | null;
  byosAccounts?: ByosAccountDto[];
  byosSetupNotice?: string | null;
  onSwitchByosAccount?: (providerId: ByosAccountDto["providerId"], accountId: string) => void | Promise<void>;
  onRenameByosAccount?: (accountId: string, accountLabel: string) => void | Promise<void>;
  onDisconnectByosAccount?: (accountId: string) => void | Promise<void>;
  onRefreshByosAccounts?: () => void | Promise<void>;
}

const ICON_SIZE_SM = 11;
const SECONDARY_LOGO_SIZE = 14;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const FLAGSHIP_SECONDARY_EXCLUDE_IDS = new Set([
  "agy", "claude", "codex", "copilot", "github-copilot", "ollama", "gemini",
]);

function normalizeFlagshipAccountPid(pid: string): ByosFlagshipProviderId | null {
  const low = pid.trim().toLowerCase();
  if (low === "copilot" || low === "github-copilot") return "github-copilot";
  if (low === "agy" || low === "claude" || low === "codex" || low === "ollama") return low;
  return null;
}

function useLiveBotFleetStatus(
  overrideStatus: BotFleetProvidersStatusData | null | undefined,
  refreshTrigger: boolean
): BotFleetProvidersStatusData | null {
  const [liveStatus, setLiveStatus] = useState<BotFleetProvidersStatusData | null>(overrideStatus ?? null);
  useEffect(() => {
    if (overrideStatus !== undefined) { setLiveStatus(overrideStatus); return undefined; }
    let active = true;
    apiBotFleet.getProvidersStatus().then((res) => { if (active) setLiveStatus(res.data); }, () => undefined);
    return () => { active = false; };
  }, [overrideStatus, refreshTrigger]);
  return liveStatus;
}

const DetectedPanelHeader: React.FC<{ loading: boolean; onRecheckAll: () => void; onOpenAddDrawer: () => void }> = ({ loading, onRecheckAll, onOpenAddDrawer }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 240px", minWidth: 0 }}>
        <div style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {t("settings.detectedByosTitle", "1. Công cụ AI có sẵn trên máy")}
        </div>
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
          {t("settings.detectedByosDesc", "Tự động nhận diện hoặc cài đặt gói AI cục bộ; nhấn chọn để kết nối và chuyển tài khoản thủ công.")}
        </div>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
        <button type="button" data-testid="byos-open-add-drawer-btn" onClick={onOpenAddDrawer} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px", whiteSpace: "nowrap" }}>
          <BrandIcon name="plus" size={ICON_SIZE_SM} color="currentColor" />
          <span>{t("byos.openAddDrawerBtn", "Thêm tài khoản")}</span>
        </button>
        <button type="button" data-testid="settings-recheck-providers-btn" onClick={onRecheckAll} disabled={loading} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "11px", fontWeight: WEIGHT_MEDIUM, cursor: loading ? "wait" : "pointer", display: "inline-flex", alignItems: "center", gap: "5px", whiteSpace: "nowrap" }}>
          <BrandIcon name="refresh" size={ICON_SIZE_SM} color="currentColor" />
          <span>{loading ? t("settings.checkingProviders", "Đang quét...") : t("settings.checkAgain", "Kiểm tra lại")}</span>
        </button>
      </div>
    </div>
  );
};

const SandboxStatusStrip: React.FC<{ status: BotFleetProvidersStatusData }> = ({ status }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <div data-testid="byos-sandbox-status-badge" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "5px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-success-soft)", border: "1px solid var(--state-success)", fontSize: "10px", color: "var(--text-primary)" }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontWeight: WEIGHT_SEMIBOLD }}>
        <BrandIcon name="security" size={ICON_SIZE_SM} color="var(--state-success)" />
        <span>{t("settings.sandboxBadgeLabel", "Hộp cát POSIX 0o600 FD + -PGID")} · {formatNumber(status.adapterCount)} {t("settings.adaptersCountLabel", "bộ điều hợp CLI")}</span>
      </span>
      <span style={{ color: "var(--state-success)", fontWeight: WEIGHT_SEMIBOLD }}>
        {formatNumber(status.readyAdapterCount)}/{formatNumber(status.adapterCount)} {t("settings.sandboxReadyShort", "sẵn sàng")}
      </span>
    </div>
  );
};

function resolveSecondaryToolStatus(tool: CliDiagnosticItem, t: (k: string, fb: string) => string): { label: string; color: string } {
  if (tool.authenticated) return { label: t("settings.connectedShort", "Đã nối"), color: "var(--state-success)" };
  if (tool.installed) return { label: t("settings.setUpBtn", "Thiết lập"), color: "var(--state-warning)" };
  return { label: tool.command, color: "var(--text-muted)" };
}

const SecondaryToolTile: React.FC<{
  tool: CliDiagnosticItem;
  probing: boolean;
  onConnect: () => void;
  onProbe: () => void;
}> = ({ tool, probing, onConnect, onProbe }) => {
  const { t } = useTranslation();
  const st = resolveSecondaryToolStatus(tool, t);
  return (
    <div data-testid={`provider-row-${tool.id}`} style={{ padding: "6px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "10.5px", color: "var(--text-primary)" }}>
      <button type="button" onClick={onConnect} style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0, color: "var(--text-primary)", textAlign: "left" }}>
        <LlmProviderLogo provider={tool.id} size={SECONDARY_LOGO_SIZE} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tool.name}</span>
      </button>
      <button type="button" disabled={probing || !tool.installed} onClick={onProbe} style={{ border: "none", background: "transparent", padding: 0, fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, color: st.color, cursor: tool.installed ? "pointer" : "default", flexShrink: 0 }}>
        {st.label}
      </button>
    </div>
  );
};

const SecondaryToolsDrawer: React.FC<{
  tools: CliDiagnosticItem[];
  expanded: boolean;
  probingId: string | null;
  onToggleExpand: () => void;
  onToggleConnect: (tool: CliDiagnosticItem) => void;
  onProbe: (id: string) => void;
}> = ({ tools, expanded, probingId, onToggleExpand, onToggleConnect, onProbe }) => {
  const { t } = useTranslation();
  if (tools.length === 0) return null;
  return (
    <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
      <button type="button" data-testid="toggle-unconfigured-tools-btn" onClick={onToggleExpand} style={{ width: "100%", border: "none", background: "transparent", padding: "2px 0", display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, color: "var(--text-secondary)", cursor: "pointer" }}>
        <span>{t("settings.setupOtherTools", "Công cụ AI bổ sung khác")} ({tools.length})</span>
        <span>{expanded ? "▲" : "▼"}</span>
      </button>
      {expanded && (
        <div data-testid="secondary-byos-tools-list" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))", gap: "5px", marginTop: "6px" }}>
          {tools.map((tool) => (
            <SecondaryToolTile key={tool.id} tool={tool} probing={probingId === tool.id} onConnect={() => onToggleConnect(tool)} onProbe={() => onProbe(tool.id)} />
          ))}
        </div>
      )}
    </div>
  );
};

function useUnifiedFlagshipState(allTools: CliDiagnosticItem[], byosAccounts: ByosAccountDto[] | undefined) {
  const toolByFlagshipId = useMemo(() => {
    const map = new Map<ByosFlagshipProviderId, CliDiagnosticItem>();
    for (const tool of allTools) {
      const pid = normalizeFlagshipAccountPid(tool.id);
      if (pid && !map.has(pid)) map.set(pid, tool);
    }
    return map;
  }, [allTools]);

  const accountsByFlagshipId = useMemo(() => {
    const map = new Map<ByosFlagshipProviderId, ByosAccountDto[]>();
    for (const acc of byosAccounts ?? []) {
      const pid = normalizeFlagshipAccountPid(acc.providerId);
      if (!pid) continue;
      const list = map.get(pid) ?? [];
      list.push(acc);
      map.set(pid, list);
    }
    return map;
  }, [byosAccounts]);

  const multiAccountProviderId = useMemo(() => {
    const match = FLAGSHIP_BYOS_PROVIDERS.find((m) => (accountsByFlagshipId.get(m.id)?.length ?? 0) > 1);
    return match ? match.id : null;
  }, [accountsByFlagshipId]);

  return { toolByFlagshipId, accountsByFlagshipId, multiAccountProviderId };
}

function resolveFlagshipCardsRow(
  toolByFlagshipId: Map<ByosFlagshipProviderId, CliDiagnosticItem>,
  accountsByFlagshipId: Map<ByosFlagshipProviderId, ByosAccountDto[]>,
  activeManageId: ByosFlagshipProviderId | null,
  onSelect: (id: ByosFlagshipProviderId) => void
) {
  return FLAGSHIP_BYOS_PROVIDERS.map((meta) => {
    const tool = toolByFlagshipId.get(meta.id);
    const accs = accountsByFlagshipId.get(meta.id) ?? [];
    return <ByosFlagshipProviderCard key={meta.id} meta={meta} selected={activeManageId === meta.id} unifiedState={resolveFlagshipUnifiedState(tool, accs).state} accounts={accs} detectedLabel={tool?.accountLabel} onSelect={() => onSelect(meta.id)} />;
  });
}

function useOpenByosDrawerListener(onSelectDrawer: (id: ByosFlagshipProviderId) => void) {
  useEffect(() => {
    const onOpenDrawer = (evt: Event) => {
      const requested = (evt as CustomEvent<{ providerId?: ByosFlagshipProviderId }>).detail?.providerId;
      onSelectDrawer(requested && requested !== "ollama" ? requested : "claude");
    };
    window.addEventListener(OPEN_BYOS_DRAWER_EVENT, onOpenDrawer);
    return () => window.removeEventListener(OPEN_BYOS_DRAWER_EVENT, onOpenDrawer);
  }, [onSelectDrawer]);
}

export const SettingsDetectedProvidersPanel: React.FC<SettingsDetectedProvidersPanelProps> = (p) => {
  const { t } = useTranslation();
  const [showSecondary, setShowSecondary] = useState(false);
  const [selectedId, setSelectedId] = useState<ByosFlagshipProviderId | null>(null);
  const [drawerProviderId, setDrawerProviderId] = useState<ByosFlagshipProviderId | null>(null);
  const fleetStatus = useLiveBotFleetStatus(p.botFleetStatus, p.loading);
  const allTools = useMemo(() => [...p.readyTools, ...p.setupTools, ...p.moreTools], [p.readyTools, p.setupTools, p.moreTools]);
  const { toolByFlagshipId, accountsByFlagshipId, multiAccountProviderId } = useUnifiedFlagshipState(allTools, p.byosAccounts);

  const activeManageId = selectedId ?? multiAccountProviderId;
  const activeManageMeta = activeManageId ? FLAGSHIP_BYOS_PROVIDERS.find((m) => m.id === activeManageId) ?? null : null;
  const secondaryTools = useMemo(() => allTools.filter((tool) => !FLAGSHIP_SECONDARY_EXCLUDE_IDS.has(tool.id)), [allTools]);
  const handleRefreshAll = async () => { p.onRecheckAll(); await p.onRefreshByosAccounts?.(); };
  const openDrawerForDefault = () => setDrawerProviderId(activeManageId && activeManageId !== "ollama" ? activeManageId : "claude");
  useOpenByosDrawerListener(setDrawerProviderId);

  return (
    <div data-testid="detected-byos-panel" style={{ padding: "10px 12px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: "9px" }}>
      <DetectedPanelHeader loading={p.loading} onRecheckAll={p.onRecheckAll} onOpenAddDrawer={openDrawerForDefault} />
      {fleetStatus && <SandboxStatusStrip status={fleetStatus} />}
      <div data-testid="byos-manual-account-switcher" data-switch-policy="manual_only" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <div data-testid="byos-unified-bento-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "7px" }}>
          {resolveFlagshipCardsRow(toolByFlagshipId, accountsByFlagshipId, activeManageId, (id) => setSelectedId((cur) => (cur === id ? null : id)))}
        </div>
        {activeManageMeta && <ByosProviderManagePanel meta={activeManageMeta} unifiedState={resolveFlagshipUnifiedState(toolByFlagshipId.get(activeManageMeta.id), accountsByFlagshipId.get(activeManageMeta.id) ?? []).state} accounts={accountsByFlagshipId.get(activeManageMeta.id) ?? []} probing={p.probingId === activeManageMeta.id} onProbeNow={() => p.onProbeTool(activeManageMeta.id === "github-copilot" ? "copilot" : activeManageMeta.id)} onRefreshAccounts={handleRefreshAll} onSwitchAccount={p.onSwitchByosAccount} onOpenAddDrawer={setDrawerProviderId} onClose={() => setSelectedId(null)} externalNotice={p.byosSetupNotice} />}
      </div>
      <div style={{ fontSize: "10px", color: "var(--text-muted)" }}>{t("byos.manualSwitchFooterNote", "Luôn duy trì 1 tài khoản hoạt động cho mỗi nhà cung cấp và chỉ chuyển thủ công — tuyệt đối không tự xoay vòng tài khoản.")}</div>
      <SecondaryToolsDrawer tools={secondaryTools} expanded={showSecondary} probingId={p.probingId} onToggleExpand={() => setShowSecondary((v) => !v)} onToggleConnect={p.onToggleConnect} onProbe={p.onProbeTool} />
      <ByosAccountsRightDrawer isOpen={drawerProviderId !== null} initialProviderId={drawerProviderId ?? "claude"} accounts={p.byosAccounts ?? []} onClose={() => setDrawerProviderId(null)} onRefreshAccounts={handleRefreshAll} onSwitchAccount={p.onSwitchByosAccount} onRenameAccount={p.onRenameByosAccount} onDisconnectAccount={p.onDisconnectByosAccount} />
    </div>
  );
};
