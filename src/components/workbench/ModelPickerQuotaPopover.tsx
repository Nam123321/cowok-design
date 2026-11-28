// @story 04.4, 04.5
// @implements Clean-Room EV-002 (5-Hour & Weekly Provider Quota Sync Popover + Searchable Model Switcher)
import React, { useEffect, useMemo, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import { useFormatter } from "@/hooks/useFormatter";
import {
  collectSelectableModels,
  useDoctorProvidersUsage,
  type SelectableChatModel,
} from "@/hooks/useDoctorProvidersUsage";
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
    <div data-testid={`quota-window-${label}`} style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "10.5px", gap: "8px" }}>
        <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>{label}</span>
        <span style={{ color: atLimit ? "var(--state-warning)" : "var(--text-primary)", fontWeight: atLimit ? 600 : 500 }}>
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
  return (
    <div data-testid="composer-usage-block" style={{ padding: "8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-primary)" }}>
          {provider ? `${provider.name}` : t("quota.usageTitle", "Hạn mức gói AI")}
        </span>
        <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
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
        <div style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.35 }}>
          {provider?.note || t("quota.noQuotaFeed", "Nhà cung cấp chưa xuất dữ liệu 5h/Tuần cục bộ.")}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "10px", paddingTop: "2px" }}>
        <span style={{ color: "var(--text-muted)" }}>
          {provider?.plan || provider?.accountLabel || t("quota.autoClearHint", "Tự đồng bộ khi có phản hồi mới.")}
        </span>
        <button
          type="button"
          data-testid="quota-check-again-btn"
          onClick={onRefresh}
          disabled={loading}
          style={{ border: "none", background: "transparent", color: "var(--action-primary)", textDecoration: "underline", fontSize: "10px", fontWeight: 600, cursor: loading ? "wait" : "pointer", padding: 0 }}
        >
          {loading ? "..." : t("quota.checkAgain", "Kiểm tra lại")}
        </button>
      </div>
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
  const [effort, setEffort] = useState<string>(() => loadPersistedSettings().reasoningEffort || "auto");
  const doctor = useDoctorProvidersUsage(true);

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

  const groupedFilteredModels = useMemo(() => {
    const groups = new Map<string, { providerName: string; complianceLane: string | null; items: SelectableChatModel[] }>();
    for (const m of filteredModels) {
      const key = m.providerName || m.providerId || "AI";
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(m);
      } else {
        groups.set(key, {
          providerName: key,
          complianceLane: m.complianceLane ?? null,
          items: [m],
        });
      }
    }
    return Array.from(groups.values());
  }, [filteredModels]);

  const laneBadgeText = (lane?: string | null): string => {
    if (lane === "byok_api") return "BYOK API";
    if (lane === "local_runtime") return "Local";
    if (lane === "byos_local_cli") return "BYOS CLI";
    return "";
  };

  return (
    <div style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: "5px" }}>
      <button
        type="button"
        data-testid="composer-model-picker-btn"
        onClick={() => setOpen((v) => !v)}
        title={t("chat.selectModel", "Chọn mô hình AI đã kết nối")}
        aria-label={t("chat.selectModel", "Chọn mô hình AI đã kết nối")}
        style={{ height: "24px", padding: "0 8px", display: "flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 500, borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-primary)", cursor: "pointer" }}
      >
        <span style={{ maxWidth: "155px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {buttonLabel}
        </span>
        {weeklyLeft !== null && (
          <span data-testid="composer-quota-pill" style={{ fontSize: "9.5px", fontWeight: 600, padding: "0 4px", borderRadius: "var(--radius-xs)", backgroundColor: weeklyLeft <= 10 ? "var(--state-warning-soft)" : "var(--state-success-soft)", color: weeklyLeft <= 10 ? "var(--state-warning)" : "var(--state-success)" }}>
            {weeklyLeft}%
          </span>
        )}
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
        <div data-testid="composer-model-popover" style={{ position: "absolute", bottom: "30px", left: 0, width: "332px", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", borderRadius: "var(--radius-sm)", boxShadow: "var(--shadow-lg)", padding: "8px", zIndex: 30, display: "flex", flexDirection: "column", gap: "7px" }}>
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
            style={{ width: "100%", height: "26px", padding: "0 8px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", boxSizing: "border-box" }}
          />
          <div style={{ maxHeight: "268px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "6px" }}>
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
                      setSearchQuery("");
                      setOpen(false);
                    }}
                    style={{ padding: "4px 10px", fontSize: "10.5px", fontWeight: 600, borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", cursor: "pointer" }}
                  >
                    {t("quota.useCustomModelId", "Dùng model")}: {searchQuery.trim()}
                  </button>
                )}
              </div>
            ) : (
              groupedFilteredModels.map((group) => {
                const badge = laneBadgeText(group.complianceLane);
                return (
                  <div key={group.providerName} data-testid={`composer-model-group-${group.providerName}`} style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "2px 6px", fontSize: "9.5px", fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                      <span>{group.providerName} ({group.items.length})</span>
                      {badge && (
                        <span style={{ padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: group.complianceLane === "byok_api" ? "var(--state-success-soft)" : "var(--bg-subtle)", color: group.complianceLane === "byok_api" ? "var(--state-success)" : "var(--text-secondary)", fontWeight: 600 }}>
                          {badge}
                        </span>
                      )}
                    </div>
                    {group.items.map((m) => {
                      const selected = selectedModel.id === m.id;
                      const ctxBadge = formatContextCompact(m.contextWindow);
                      const effortBadge = m.supportedEfforts?.length
                        ? `${m.supportedEfforts.length} effort`
                        : null;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          data-testid={`composer-model-option-${m.id}`}
                          onClick={() => {
                            onSelectModel({ id: m.id, label: m.label });
                            const nextEff = m.defaultEffort || (m.supportedEfforts?.length ? "medium" : "auto");
                            setEffort(nextEff);
                            savePersistedSettings({ defaultModel: m.id, reasoningEffort: nextEff });
                            setOpen(false);
                          }}
                          style={{ width: "100%", textAlign: "left", padding: "5px 8px", fontSize: "11px", borderRadius: "var(--radius-xs)", cursor: "pointer", border: "none", borderLeft: selected ? "2px solid var(--action-primary)" : "2px solid transparent", backgroundColor: selected ? "var(--bg-selected)" : "transparent", color: "var(--text-primary)", fontWeight: selected ? 600 : 400, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}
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
                );
              })
            )}
          </div>
          {effortChoices.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 6px", borderTop: "1px solid var(--border-subtle)", borderBottom: "1px solid var(--border-subtle)", fontSize: "11px" }}>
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
            style={{ padding: "5px 8px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "none", background: "transparent", cursor: "pointer", color: "var(--action-primary)", fontWeight: 500, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "5px" }}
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
