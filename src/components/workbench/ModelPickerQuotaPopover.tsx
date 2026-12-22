// @story 04.4, 04.5
// @implements Clean-Room EV-002 (5-Hour & Weekly Provider Quota Sync Popover + Searchable Model Switcher)
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import { useFormatter } from "@/hooks/useFormatter";
import {
  collectSelectableModels,
  useDoctorProvidersUsage,
  type SelectableChatModel,
} from "@/hooks/useDoctorProvidersUsage";
import { apiWorkbenchSettings } from "@/api/workbench-settings";
import type { ProviderUsageDto, QuotaWindowDto } from "@/lib/validations/workbench-settings";
import { loadPersistedSettings, savePersistedSettings } from "@/utils/workbench-settings-storage";

export interface ModelPickerQuotaPopoverProps {
  selectedModel: { id: string; label: string };
  onSelectModel: (model: { id: string; label: string }) => void;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
}

function formatContextCompact(ctx?: number | null): string | null {
  if (!ctx || ctx <= 0) return null;
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  return `${Math.round(ctx / 1000)}K`;
}

function formatEffortLabel(level: string, t: (k: string, f: string) => string): string {
  switch (level.toLowerCase()) {
    case "auto":
      return t("quota.effortAuto", "Auto");
    case "none":
      return t("quota.effortNone", "Tắt");
    case "minimal":
      return "Minimal";
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "xhigh":
      return "XHigh";
    case "max":
      return "Max";
    case "ultra":
      return "Ultra";
    default:
      return level.toUpperCase();
  }
}

function formatCheckedAge(checkedAtMs: number | null, t: (k: string, f: string, p?: Record<string, unknown>) => string): string {
  if (!checkedAtMs) return t("quota.notCheckedYet", "chưa đồng bộ");
  const diffMin = Math.max(0, Math.round((Date.now() - checkedAtMs) / 60_000));
  if (diffMin < 1) return t("quota.checkedJustNow", "vừa kiểm tra");
  return t("quota.checkedMinutesAgo", `đã kiểm tra ${diffMin} phút trước`, { minutes: diffMin });
}

function formatResetClock(
  window: QuotaWindowDto,
  formatDate: (d: number) => string,
  formatTime: (d: number) => string
): string | null {
  if (!window.resetsAtEpochMs) return null;
  const dateLabel = formatDate(window.resetsAtEpochMs);
  const timeLabel = formatTime(window.resetsAtEpochMs);
  return dateLabel ? `${dateLabel} ${timeLabel}` : timeLabel;
}

function barFillColor(usedPercent: number): string {
  if (usedPercent >= 90) return "var(--state-danger)";
  if (usedPercent >= 70) return "var(--state-warning)";
  return "var(--state-success)";
}

const QuotaWindowBar: React.FC<{
  label: string;
  window: QuotaWindowDto;
}> = ({ label, window }) => {
  const { t, locale } = useTranslation();
  const { formatDate, formatTime } = useFormatter({ locale });
  const used = Math.min(100, Math.max(0, Math.round(window.usedPercent ?? 0)));
  const left = Math.min(100, Math.max(0, Math.round(window.remainingPercent ?? 100 - used)));
  const resetStr = formatResetClock(window, formatDate, formatTime);
  const atLimit = used >= 100 && !window.resetPassed;
  const statusHeadline = atLimit
    ? t("quota.atLimit", "Đã chạm hạn mức")
    : `${left}% ${t("quota.percentLeft", "còn lại")}`;

  return (
    <div data-testid={`quota-window-${label}`} style={{ display: "flex", flexDirection: "column", gap: "3px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", fontSize: "10.5px", columnGap: "8px", rowGap: "2px", minWidth: 0 }}>
        <span style={{ color: "var(--text-secondary)", fontWeight: 500, flexShrink: 0 }}>{label}</span>
        <span style={{ color: atLimit ? "var(--state-warning)" : "var(--text-primary)", fontWeight: atLimit ? 600 : 500, textAlign: "right", minWidth: 0, overflowWrap: "anywhere" }}>
          {statusHeadline}
          {resetStr ? ` · ${t("quota.resetsAt", "đặt lại")} ${resetStr}` : ""}
        </span>
      </div>
      <div style={{ height: "5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
        <div style={{ height: "100%", width: `${atLimit ? 100 : used}%`, backgroundColor: barFillColor(atLimit ? 100 : used), transition: "width var(--duration-fast)" }} />
      </div>
    </div>
  );
};

function pickRelevantUsageProvider(
  providers: ProviderUsageDto[],
  selectedModelId: string
): ProviderUsageDto | undefined {
  const byModel = providers.find((p) => (p.models ?? []).some((m) => m.id === selectedModelId));
  if (byModel) return byModel;
  return providers.find((p) => p.fiveHour?.available || p.weekly?.available) ?? providers.find((p) => p.ok) ?? providers[0];
}

const UsageHeaderBlock: React.FC<{
  provider: ProviderUsageDto | undefined;
  checkedAtMs: number | null;
  loading: boolean;
  onRefresh: () => void;
}> = ({ provider, checkedAtMs, loading, onRefresh }) => {
  const { t } = useTranslation();
  const isMismatch = Boolean(provider?.quotaSource?.includes("identity_mismatch"));
  return (
    <div
      data-testid="composer-usage-block"
      style={{
        padding: "8px",
        borderRadius: "var(--radius-xs)",
        backgroundColor: "var(--bg-workspace)",
        border: "1px solid var(--border-subtle)",
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        minWidth: 0,
        flexShrink: 0,
        overflowX: "auto",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", columnGap: "8px", rowGap: "2px", minWidth: 0 }}>
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-primary)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={provider?.name}>
          {provider ? `${provider.name}` : t("quota.usageTitle", "Hạn mức gói AI")}
        </span>
        <span style={{ fontSize: "10px", color: "var(--text-muted)", flexShrink: 0, whiteSpace: "nowrap" }}>
          {formatCheckedAge(checkedAtMs, t)}
        </span>
      </div>
      {provider?.fiveHour?.available && (
        <QuotaWindowBar label={t("quota.fiveHourWindow", "5 giờ")} window={provider.fiveHour} />
      )}
      {provider?.weekly?.available && (
        <QuotaWindowBar label={t("quota.weeklyWindow", "Tuần")} window={provider.weekly} />
      )}
      {!provider?.fiveHour?.available && !provider?.weekly?.available && (
        <div style={{ fontSize: "10px", color: isMismatch ? "var(--state-warning)" : "var(--text-muted)", lineHeight: 1.4, overflowWrap: "anywhere" }}>
          {provider?.note || t("quota.noQuotaFeed", "Nhà cung cấp chưa xuất dữ liệu 5h/Tuần cục bộ.")}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", columnGap: "8px", rowGap: "2px", fontSize: "10px", paddingTop: "2px", minWidth: 0 }}>
        <span style={{ color: "var(--text-muted)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "1 1 120px" }} title={provider?.plan || provider?.accountLabel || undefined}>
          {provider?.plan || provider?.accountLabel || t("quota.autoClearHint", "Tự đồng bộ khi có phản hồi mới.")}
        </span>
        <button
          type="button"
          data-testid="quota-check-again-btn"
          onClick={onRefresh}
          disabled={loading}
          style={{ border: "none", background: "transparent", color: "var(--action-primary)", textDecoration: "underline", fontSize: "10px", fontWeight: 600, cursor: loading ? "wait" : "pointer", padding: 0, flexShrink: 0 }}
        >
          {loading ? "..." : t("quota.checkAgain", "Kiểm tra lại")}
        </button>
      </div>
    </div>
  );
};

interface GroupedModelSection {
  key: string;
  providerId: string;
  providerName: string;
  complianceLane: string | null;
  accountLabel: string | null;
  quickQuota: string | null;
  isMismatch: boolean;
  hasSelectedModel: boolean;
  items: SelectableChatModel[];
}

function laneBadgeText(lane?: string | null): string {
  if (lane === "byok_api") return "BYOK API";
  if (lane === "local_runtime") return "Local";
  if (lane === "byos_local_cli") return "BYOS CLI";
  return "";
}

function formatQuickQuota(usage?: ProviderUsageDto): string | null {
  if (!usage) return null;
  const target = usage.fiveHour?.available ? usage.fiveHour : usage.weekly?.available ? usage.weekly : null;
  if (!target) return null;
  const used = Math.min(100, Math.max(0, Math.round(target.usedPercent ?? 0)));
  const left = Math.min(100, Math.max(0, Math.round(target.remainingPercent ?? 100 - used)));
  return `${left}%`;
}

function useClampedPopoverStyle(
  open: boolean,
  triggerRef: React.RefObject<HTMLButtonElement | null>,
  popoverRef: React.RefObject<HTMLDivElement | null>
): React.CSSProperties {
  const [style, setStyle] = useState<React.CSSProperties>({
    position: "absolute",
    bottom: "30px",
    left: 0,
    width: "min(336px, calc(100vw - 16px))",
    maxWidth: "calc(100vw - 16px)",
  });

  const recompute = useCallback(() => {
    if (typeof window === "undefined" || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const margin = 8;
    const width = Math.min(340, Math.max(240, vw - margin * 2));
    const maxLeft = Math.max(margin, vw - width - margin);
    const left = Math.min(Math.max(margin, rect.left), maxLeft);
    const bottom = Math.max(margin, vh - rect.top + 6);
    const maxHeight = Math.max(220, Math.min(500, rect.top - margin * 2));
    setStyle({
      position: "fixed",
      left: `${Math.round(left)}px`,
      bottom: `${Math.round(bottom)}px`,
      width: `${Math.round(width)}px`,
      maxWidth: `calc(100vw - ${margin * 2}px)`,
      maxHeight: `${Math.round(maxHeight)}px`,
      overflowY: "auto",
      overflowX: "hidden",
    });
  }, [triggerRef]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    recompute();
    const onScroll = (ev: Event) => {
      const target = ev.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      recompute();
    };
    window.addEventListener("resize", recompute);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", recompute);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, recompute, popoverRef]);

  return style;
}

const ProviderModelGroup: React.FC<{
  group: GroupedModelSection;
  expanded: boolean;
  selectedModelId: string;
  onToggle: () => void;
  onPickModel: (m: SelectableChatModel) => void;
}> = ({ group, expanded, selectedModelId, onToggle, onPickModel }) => {
  const badge = laneBadgeText(group.complianceLane);
  return (
    <div
      data-testid={`composer-model-group-${group.providerName}`}
      style={{
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
        gap: "2px",
        borderRadius: "var(--radius-xs)",
        border: group.hasSelectedModel ? "1px solid var(--border-default)" : "1px solid var(--border-subtle)",
        backgroundColor: expanded ? "var(--bg-surface)" : "var(--bg-workspace)",
        overflow: "hidden",
      }}
    >
      <button
        type="button"
        data-testid={`composer-model-group-toggle-${group.providerName}`}
        aria-expanded={expanded}
        onClick={onToggle}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
          padding: "5px 7px",
          border: "none",
          background: "transparent",
          cursor: "pointer",
          textAlign: "left",
          minWidth: 0,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0, flex: 1 }}>
          <BrandIcon
            name="chevron-down"
            size={10}
            color="var(--text-muted)"
            style={{
              flexShrink: 0,
              transform: expanded ? "rotate(0deg)" : "rotate(-90deg)",
              transition: "transform var(--duration-fast)",
            }}
          />
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1, gap: "1px" }}>
            <span style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-primary)", textTransform: "uppercase", letterSpacing: "0.03em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {group.providerName} ({group.items.length})
            </span>
            {group.accountLabel && (
              <span
                title={group.accountLabel}
                style={{ fontSize: "9.5px", color: group.isMismatch ? "var(--state-warning)" : "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {group.accountLabel}
              </span>
            )}
          </div>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
          {group.isMismatch && (
            <span title="Account identity mismatch" style={{ fontSize: "9.5px", color: "var(--state-warning)", fontWeight: 700 }}>
              !
            </span>
          )}
          {group.quickQuota && !group.isMismatch && (
            <span style={{ fontSize: "9.5px", fontWeight: 600, color: "var(--text-secondary)", padding: "1px 4px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)" }}>
              {group.quickQuota}
            </span>
          )}
          {badge && (
            <span style={{ fontSize: "9px", padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: group.complianceLane === "byok_api" ? "var(--state-success-soft)" : "var(--bg-subtle)", color: group.complianceLane === "byok_api" ? "var(--state-success)" : "var(--text-secondary)", fontWeight: 600, whiteSpace: "nowrap" }}>
              {badge}
            </span>
          )}
        </div>
      </button>

      {expanded && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1px", padding: "2px 4px 4px", borderTop: "1px solid var(--border-subtle)" }}>
          {group.items.map((m) => {
            const selected = selectedModelId === m.id;
            const ctxBadge = formatContextCompact(m.contextWindow);
            const effortBadge = m.supportedEfforts?.length ? `${m.supportedEfforts.length} effort` : null;
            return (
              <button
                key={m.id}
                type="button"
                data-testid={`composer-model-option-${m.id}`}
                onClick={() => onPickModel(m)}
                style={{ width: "100%", textAlign: "left", padding: "5px 7px", fontSize: "11px", borderRadius: "var(--radius-xs)", cursor: "pointer", border: "none", borderLeft: selected ? "2px solid var(--action-primary)" : "2px solid transparent", backgroundColor: selected ? "var(--bg-selected)" : "transparent", color: "var(--text-primary)", fontWeight: selected ? 600 : 400, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", minWidth: 0, flexShrink: 0 }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "1px", minWidth: 0, flex: 1 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.label}</span>
                  <span style={{ fontSize: "9.5px", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {m.id}
                    {ctxBadge ? ` · ${ctxBadge}` : ""}
                    {effortBadge ? ` · ${effortBadge}` : ""}
                  </span>
                </div>
                {selected && (
                  <span style={{ fontSize: "11px", color: "var(--action-primary)", flexShrink: 0, fontWeight: 700 }}>
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const ModelPickerQuotaPopover: React.FC<ModelPickerQuotaPopoverProps> = ({
  selectedModel,
  onSelectModel,
  onOpenSettings,
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [effort, setEffort] = useState<string>(() => loadPersistedSettings().reasoningEffort || "auto");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverStyle = useClampedPopoverStyle(open, triggerRef, popoverRef);
  const doctor = useDoctorProvidersUsage(true);

  const closePopover = useCallback(() => {
    setOpen(false);
    setSearchQuery("");
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      closePopover();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        closePopover();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, closePopover]);

  const models = useMemo(
    () =>
      collectSelectableModels(
        doctor.readyTools,
        doctor.usageProviders,
        doctor.registryModels,
        doctor.disabledModelIds
      ),
    [doctor.readyTools, doctor.usageProviders, doctor.registryModels, doctor.disabledModelIds]
  );

  // Auto-bind to the first real connected model if current selection is empty, legacy ("cowok-swarm"), or disabled/disconnected
  useEffect(() => {
    if (doctor.loading || doctor.checkedAtEpochMs === null || models.length === 0) return;
    const isMatched = models.some((m) => m.id === selectedModel.id);
    if (!selectedModel.id || selectedModel.id === "cowok-swarm" || !isMatched) {
      const persistedId = loadPersistedSettings().defaultModel || "";
      const persistedMatch = persistedId ? models.find((m) => m.id === persistedId) : undefined;
      const preferred = persistedMatch ?? models.find((m) => m.recommended) ?? models[0];
      if (preferred) {
        onSelectModel({ id: preferred.id, label: preferred.label });
        const nextEff = preferred.defaultEffort || (preferred.supportedEfforts?.length ? "medium" : "auto");
        setEffort(nextEff);
        savePersistedSettings({ defaultModel: preferred.id, reasoningEffort: nextEff });
      }
    }
  }, [doctor.loading, doctor.checkedAtEpochMs, models, selectedModel.id, onSelectModel]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return q
      ? models.filter(
          (m) =>
            m.label.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            m.providerName.toLowerCase().includes(q)
        )
      : models;
  }, [models, searchQuery]);

  const activeUsage = useMemo(
    () => pickRelevantUsageProvider(doctor.usageProviders, selectedModel.id),
    [doctor.usageProviders, selectedModel.id]
  );

  const activeModelMeta: SelectableChatModel | undefined = useMemo(
    () => models.find((m) => m.id === selectedModel.id),
    [models, selectedModel.id]
  );

  const effortChoices = useMemo(() => {
    const supported = activeModelMeta?.supportedEfforts ?? [];
    if (supported.length === 0) return [];
    return ["auto", ...supported];
  }, [activeModelMeta]);

  useEffect(() => {
    if (effortChoices.length === 0) return;
    if (!effortChoices.includes(effort)) {
      const next = activeModelMeta?.defaultEffort && effortChoices.includes(activeModelMeta.defaultEffort)
        ? activeModelMeta.defaultEffort
        : "auto";
      setEffort(next);
      savePersistedSettings({ reasoningEffort: next });
    }
  }, [effortChoices, effort, activeModelMeta]);

  const handleEffortChange = (nextEffort: string) => {
    setEffort(nextEffort);
    savePersistedSettings({ reasoningEffort: nextEffort });
  };

  const buttonLabel = activeModelMeta?.label
    || (selectedModel.id && selectedModel.id !== "cowok-swarm" ? selectedModel.label : "")
    || (doctor.loading
      ? t("quota.syncingModels", "Đang đồng bộ model...")
      : t("quota.noConnectedModel", "Chưa kết nối model"));

  const weeklyLeft = activeUsage?.weekly?.available
    ? Math.max(0, Math.round(activeUsage.weekly.remainingPercent ?? 100 - (activeUsage.weekly.usedPercent ?? 0)))
    : null;

  const groupedFilteredModels = useMemo<GroupedModelSection[]>(() => {
    const usageById = new Map<string, ProviderUsageDto>();
    const usageByName = new Map<string, ProviderUsageDto>();
    for (const u of doctor.usageProviders) {
      if (u.id) usageById.set(u.id, u);
      if (u.name) usageByName.set(u.name, u);
    }
    const groups = new Map<string, GroupedModelSection>();
    for (const m of filteredModels) {
      const key = m.providerName || m.providerId || "AI";
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(m);
        if (m.id === selectedModel.id) existing.hasSelectedModel = true;
      } else {
        const providerId = m.providerId || "";
        const usage = (providerId ? usageById.get(providerId) : undefined) ?? usageByName.get(key);
        groups.set(key, {
          key,
          providerId,
          providerName: key,
          complianceLane: m.complianceLane ?? null,
          accountLabel: usage?.accountLabel ?? null,
          quickQuota: formatQuickQuota(usage),
          isMismatch: Boolean(usage?.quotaSource?.includes("identity_mismatch")),
          hasSelectedModel: m.id === selectedModel.id,
          items: [m],
        });
      }
    }
    return Array.from(groups.values());
  }, [filteredModels, doctor.usageProviders, selectedModel.id]);

  const isGroupExpanded = (group: GroupedModelSection, idx: number): boolean => {
    if (searchQuery.trim().length > 0) return true;
    if (group.key in expandedGroups) return Boolean(expandedGroups[group.key]);
    if (group.hasSelectedModel) return true;
    const anySelected = groupedFilteredModels.some((g) => g.hasSelectedModel);
    return !anySelected && idx === 0;
  };

  const handleToggleGroup = (group: GroupedModelSection, idx: number) => {
    const next = !isGroupExpanded(group, idx);
    setExpandedGroups((prev) => ({ ...prev, [group.key]: next }));
  };

  const handlePickModel = (m: SelectableChatModel) => {
    onSelectModel({ id: m.id, label: m.label });
    const nextEff = m.defaultEffort || (m.supportedEfforts?.length ? "medium" : "auto");
    setEffort(nextEff);
    savePersistedSettings({ defaultModel: m.id, reasoningEffort: nextEff });
    const providerPrefix = m.id.includes(":") ? m.id.split(":")[0] : m.providerId || "auto";
    void apiWorkbenchSettings
      .listAgentSettings()
      .then((rows) => {
        const existing = rows.find((r) => r.isDefault) || rows[0];
        return apiWorkbenchSettings.upsertAgentSetting({
          providerId: providerPrefix || existing?.providerId || "auto",
          modelId: m.id,
          endpointUrl: existing?.endpointUrl || "",
          credentialRef: existing?.credentialRef || "",
          status: existing?.status || "configured",
          permissionMode: existing?.permissionMode || "auto_sandbox",
          vaultMode:
            existing?.vaultMode === "keychain" ||
            existing?.vaultMode === "ram_only" ||
            existing?.vaultMode === "ephemeral"
              ? existing.vaultMode
              : "vault_0600",
          onboardingDone: existing?.onboardingDone ?? false,
          isDefault: true,
        });
      })
      .catch(() => undefined);
    closePopover();
  };

  return (
    <div ref={containerRef} style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0, maxWidth: "100%", flexShrink: 1 }}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="composer-model-picker-btn"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        title={t("chat.selectModel", "Chọn mô hình AI đã kết nối")}
        aria-label={t("chat.selectModel", "Chọn mô hình AI đã kết nối")}
        style={{ height: "24px", padding: "0 8px", display: "flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 500, borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-primary)", cursor: "pointer", minWidth: 0, maxWidth: "100%" }}
      >
        <span style={{ maxWidth: "128px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {buttonLabel}
        </span>
        <BrandIcon name="chevron-down" size={10} color="var(--text-muted)" />
      </button>

      {effortChoices.length > 0 && (
        <div
          data-testid="composer-effort-pill"
          style={{
            position: "relative",
            display: "inline-flex",
            alignItems: "center",
            height: "24px",
            flexShrink: 0,
          }}
        >
          <select
            data-testid="composer-effort-select"
            aria-label={t("quota.thinkingEffort", "Mức suy luận")}
            title={t("quota.thinkingEffort", "Mức suy luận (Effort)")}
            value={effortChoices.includes(effort) ? effort : "auto"}
            onChange={(e) => handleEffortChange(e.target.value)}
            style={{
              appearance: "none",
              WebkitAppearance: "none",
              height: "24px",
              lineHeight: "22px",
              padding: "0 22px 0 9px",
              fontSize: "11px",
              fontWeight: 500,
              borderRadius: "var(--radius-pill)",
              backgroundColor: "var(--bg-subtle)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-primary)",
              cursor: "pointer",
            }}
          >
            {effortChoices.map((lvl) => (
              <option key={lvl} value={lvl}>
                {formatEffortLabel(lvl, t)}
              </option>
            ))}
          </select>
          <BrandIcon
            name="chevron-down"
            size={10}
            color="var(--text-muted)"
            style={{
              position: "absolute",
              right: "7px",
              top: "50%",
              transform: "translateY(-50%)",
              pointerEvents: "none",
            }}
          />
        </div>
      )}

      {open && (
        <div
          ref={popoverRef}
          data-testid="composer-model-popover"
          style={{
            ...popoverStyle,
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-sm)",
            boxShadow: "var(--shadow-lg)",
            padding: "8px",
            zIndex: 1200,
            display: "flex",
            flexDirection: "column",
            gap: "7px",
            boxSizing: "border-box",
            overflowY: "hidden",
            overflowX: "hidden",
          }}
        >
          <UsageHeaderBlock
            provider={activeUsage}
            checkedAtMs={doctor.checkedAtEpochMs}
            loading={doctor.loading}
            onRefresh={() => { void doctor.refresh({ active: false, refreshUsage: true }); }}
          />
          <input
            type="text"
            data-testid="composer-model-search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("quota.searchModels", "Tìm mô hình hoặc nhập ID tùy chỉnh...")}
            style={{ width: "100%", height: "26px", flexShrink: 0, padding: "0 8px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", boxSizing: "border-box" }}
          />
          <div
            data-testid="composer-model-scroll-list"
            style={{ flex: "1 1 auto", minHeight: "88px", maxHeight: "268px", overflowY: "auto", overflowX: "hidden", overscrollBehavior: "contain", paddingRight: "2px", display: "flex", flexDirection: "column", gap: "5px", minWidth: 0 }}
          >
            {groupedFilteredModels.length === 0 ? (
              <div
                data-testid="composer-model-empty"
                style={{ padding: "10px 8px", textAlign: "center", fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.4, display: "flex", flexDirection: "column", gap: "6px", alignItems: "center" }}
              >
                <span>
                  {doctor.loading
                    ? t("quota.syncingModels", "Đang tải danh sách mô hình trực tiếp...")
                    : searchQuery.trim()
                      ? t("quota.noSearchMatchCustom", "Không khớp danh sách sẵn có — có thể dùng trực tiếp mã model tùy chỉnh:")
                      : t("quota.noConnectedModelsHint", "Chưa có mô hình AI nào được kết nối. Vui lòng thêm API Key hoặc đăng nhập CLI trong Cài đặt.")}
                </span>
                {!doctor.loading && searchQuery.trim().length >= 3 && (
                  <button
                    type="button"
                    data-testid="composer-use-custom-model-btn"
                    onClick={() => {
                      const customId = searchQuery.trim();
                      onSelectModel({ id: customId, label: customId });
                      savePersistedSettings({ defaultModel: customId });
                      closePopover();
                    }}
                    style={{ padding: "4px 10px", fontSize: "10.5px", fontWeight: 600, borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", cursor: "pointer" }}
                  >
                    {t("quota.useCustomModelId", "Dùng model")}: {searchQuery.trim()}
                  </button>
                )}
              </div>
            ) : (
              groupedFilteredModels.map((group, idx) => (
                <ProviderModelGroup
                  key={group.key}
                  group={group}
                  expanded={isGroupExpanded(group, idx)}
                  selectedModelId={selectedModel.id}
                  onToggle={() => handleToggleGroup(group, idx)}
                  onPickModel={handlePickModel}
                />
              ))
            )}
          </div>
          {effortChoices.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0, padding: "4px 6px", borderTop: "1px solid var(--border-subtle)", borderBottom: "1px solid var(--border-subtle)", fontSize: "11px" }}>
              <span style={{ color: "var(--text-secondary)" }}>{t("quota.thinkingEffort", "Mức suy luận")}</span>
              <select
                data-testid="popover-effort-select"
                value={effortChoices.includes(effort) ? effort : "auto"}
                onChange={(e) => handleEffortChange(e.target.value)}
                style={{ border: "none", background: "transparent", color: "var(--text-primary)", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
              >
                {effortChoices.map((lvl) => (
                  <option key={lvl} value={lvl}>{formatEffortLabel(lvl, t)}</option>
                ))}
              </select>
            </div>
          )}
          <button
            type="button"
            data-testid="manage-ai-accounts-btn"
            onClick={() => { setOpen(false); onOpenSettings?.("models"); }}
            style={{ flexShrink: 0, padding: "5px 8px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "none", background: "transparent", cursor: "pointer", color: "var(--action-primary)", fontWeight: 500, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "5px" }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
              <BrandIcon name="settings" size={11} color="currentColor" />
              <span>{t("quota.manageAiAccounts", "Cài đặt Quota, Tài khoản & Lọc Model")}</span>
            </span>
            <span>›</span>
          </button>
        </div>
      )}
    </div>
  );
};
