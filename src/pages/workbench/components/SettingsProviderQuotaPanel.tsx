// @story 04.2, 04.5, 11.1, 16.2
// @implements Full-Width Provider Quota & Account Management Panel in Settings -> Models
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiBotFleet } from "@/api/bot-fleet";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByokProviderCooldown } from "@/lib/validations/bot-fleet";
import type { ByosAccountDto, ByosFlagshipProviderId } from "@/lib/validations/decision";
import type { ProviderUsageDto } from "@/lib/validations/workbench-settings";
import { normalizeQuotaToByosPid, ProviderQuotaCard } from "./SettingsProviderQuotaCard";

const REFRESH_ICON_SIZE = 11;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
export const OPEN_BYOS_DRAWER_EVENT = "cowok:open-byos-drawer";

export interface SettingsProviderQuotaPanelProps {
  usageProviders: ProviderUsageDto[];
  checkedAtMs: number | null;
  loading: boolean;
  onRefresh: () => void;
  byosAccounts?: ByosAccountDto[];
  onOpenAddAccount?: (providerId?: ByosFlagshipProviderId) => void;
  onSwitchByosAccount?: (providerId: ByosAccountDto["providerId"], accountId: string) => void | Promise<void>;
  onRenameByosAccount?: (accountId: string, accountLabel: string) => void | Promise<void>;
  onDisconnectByosAccount?: (accountId: string) => void | Promise<void>;
}

function normalizeByokId(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/^byok-/, "");
  if (s === "anthropic") return "claude";
  if (s === "google") return "gemini";
  return s;
}

function dispatchOpenByosDrawerEvent(providerId?: ByosFlagshipProviderId) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_BYOS_DRAWER_EVENT, { detail: { providerId: providerId ?? "claude" } }));
}

function useQuotaPanelData(checkedAtMs: number | null, byosAccounts: ByosAccountDto[]) {
  const [byokCooldowns, setByokCooldowns] = useState<ByokProviderCooldown[]>([]);
  const [loadingCooldowns, setLoadingCooldowns] = useState(false);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);

  const loadCooldowns = useCallback(async () => {
    setLoadingCooldowns(true);
    try { const res = await apiBotFleet.getProvidersStatus(); setByokCooldowns(res.data.byokProviders || []); }
    catch { /* Daemon offline or unavailable */ }
    finally { setLoadingCooldowns(false); }
  }, []);

  useEffect(() => { void loadCooldowns(); }, [loadCooldowns, checkedAtMs]);

  const accountsByPid = useMemo(() => {
    const map = new Map<string, ByosAccountDto[]>();
    for (const acc of byosAccounts) { const norm = normalizeQuotaToByosPid(acc.providerId); const list = map.get(norm) ?? []; list.push(acc); map.set(norm, list); }
    return map;
  }, [byosAccounts]);

  const cooldownMap = useMemo(() => {
    const map = new Map<string, ByokProviderCooldown>();
    for (const item of byokCooldowns) map.set(normalizeByokId(item.providerId), item);
    return map;
  }, [byokCooldowns]);

  const runBusy = async (id: string, fn: (() => void | Promise<void>) | undefined) => {
    if (!fn) return;
    setBusyAccountId(id);
    try { await fn(); } finally { setBusyAccountId(null); }
  };

  return { loadingCooldowns, loadCooldowns, accountsByPid, cooldownMap, busyAccountId, runBusy };
}

const QuotaPanelHeader: React.FC<{
  checkedAtMs: number | null;
  busy: boolean;
  onAddAccount: () => void;
  onRefresh: () => void;
}> = ({ checkedAtMs, busy, onAddAccount, onRefresh }) => {
  const { t, locale } = useTranslation();
  const { formatTime } = useFormatter({ locale });
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("settings.providerQuotaTitle", "Hạn mức & Quota Nhà cung cấp AI")}</div>
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)", marginTop: "2px" }}>{t("settings.providerQuotaDesc", "Theo dõi hạn mức 5 giờ / Tuần của tài khoản BYOS, trạng thái Active / Standby và Cooldown 429 của BYOK.")}</div>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0, flexWrap: "wrap" }}>
        {checkedAtMs && <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{t("quota.lastUpdated", "Cập nhật")}: {formatTime(checkedAtMs)}</span>}
        <button type="button" data-testid="quota-panel-add-account-btn" onClick={onAddAccount} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <BrandIcon name="plus" size={REFRESH_ICON_SIZE} color="currentColor" />
          <span>{t("byos.openAddDrawerBtn", "Thêm tài khoản")}</span>
        </button>
        <button type="button" data-testid="settings-quota-refresh-btn" disabled={busy} onClick={onRefresh} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, cursor: busy ? "wait" : "pointer", display: "inline-flex", alignItems: "center", gap: "5px" }}>
          <BrandIcon name="refresh-cw" size={REFRESH_ICON_SIZE} color="currentColor" />
          <span>{busy ? t("common.loading", "Đang tải...") : t("quota.refreshQuota", "Làm mới hạn mức")}</span>
        </button>
      </div>
    </div>
  );
};

export const SettingsProviderQuotaPanel: React.FC<SettingsProviderQuotaPanelProps> = (p) => {
  const { t } = useTranslation();
  const st = useQuotaPanelData(p.checkedAtMs, p.byosAccounts ?? []);
  const activeProviders = useMemo(() => {
    const deduped = new Map<string, (typeof p.usageProviders)[number]>();
    for (const pr of p.usageProviders) {
      if (!(pr.ok || pr.status === "ready" || pr.fiveHour?.available || pr.weekly?.available)) continue;
      const key = normalizeByokId(pr.id);
      if (!deduped.has(key)) deduped.set(key, pr);
    }
    return Array.from(deduped.values());
  }, [p.usageProviders]);
  const handleAddAccount = () => (p.onOpenAddAccount ? p.onOpenAddAccount() : dispatchOpenByosDrawerEvent());
  const handleRefresh = () => { p.onRefresh(); void st.loadCooldowns(); };

  return (
    <div data-testid="settings-provider-quota-panel" style={{ padding: "12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", flexDirection: "column", gap: "10px" }}>
      <QuotaPanelHeader checkedAtMs={p.checkedAtMs} busy={p.loading || st.loadingCooldowns} onAddAccount={handleAddAccount} onRefresh={handleRefresh} />
      {activeProviders.length === 0 ? (
        <div data-testid="settings-provider-quota-empty" style={{ padding: "10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", fontSize: "11px", color: "var(--text-muted)" }}>
          {t("settings.providerQuotaEmpty", "Chưa có nhà cung cấp nào đang hoạt động. Kết nối tài khoản BYOS hoặc thêm API Key để xem hạn mức trực tiếp.")}
        </div>
      ) : (
        <div data-testid="settings-provider-quota-list" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {activeProviders.map((prov) => (
            <ProviderQuotaCard
              key={prov.id}
              prov={prov}
              cooldown={st.cooldownMap.get(normalizeByokId(prov.id))}
              matchedAccounts={st.accountsByPid.get(normalizeQuotaToByosPid(prov.id)) ?? []}
              busyAccountId={st.busyAccountId}
              onSwitch={p.onSwitchByosAccount ? (acc) => void st.runBusy(acc.id, () => p.onSwitchByosAccount?.(acc.providerId, acc.id)) : undefined}
              onRename={p.onRenameByosAccount ? (id, lbl) => void st.runBusy(id, () => p.onRenameByosAccount?.(id, lbl)) : undefined}
              onDisconnect={p.onDisconnectByosAccount ? (id) => void st.runBusy(id, () => p.onDisconnectByosAccount?.(id)) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
};
