// @story 04.2, 04.5, 11.1
// @implements Dedicated Provider Quota & Rate-Limit Cooldown Panel in Settings -> Models
import React, { useCallback, useEffect, useState } from "react";
import { apiBotFleet } from "@/api/bot-fleet";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByokProviderCooldown } from "@/lib/validations/bot-fleet";
import type { ProviderUsageDto, QuotaWindowDto } from "@/lib/validations/workbench-settings";

export interface SettingsProviderQuotaPanelProps {
  usageProviders: ProviderUsageDto[];
  checkedAtMs: number | null;
  loading: boolean;
  onRefresh: () => void;
}

function barFillColor(usedPercent: number): string {
  if (usedPercent >= 90) return "var(--state-danger)";
  if (usedPercent >= 70) return "var(--state-warning)";
  return "var(--state-success)";
}

function normalizeByokId(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/^byok-/, "");
  if (s === "anthropic") return "claude";
  if (s === "google") return "gemini";
  return s;
}

const QuotaBarRow: React.FC<{ label: string; window: QuotaWindowDto }> = ({ label, window }) => {
  const { t, locale } = useTranslation();
  const { formatDate, formatTime } = useFormatter({ locale });
  const used = Math.min(100, Math.max(0, Math.round(window.usedPercent ?? 0)));
  const left = Math.min(100, Math.max(0, Math.round(window.remainingPercent ?? 100 - used)));
  const atLimit = used >= 100 && !window.resetPassed;
  const resetStr = window.resetsAtEpochMs
    ? `${formatDate(window.resetsAtEpochMs)} ${formatTime(window.resetsAtEpochMs)}`.trim()
    : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "10.5px", gap: "8px" }}>
        <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>{label}</span>
        <span style={{ color: atLimit ? "var(--state-warning)" : "var(--text-primary)", fontWeight: 600 }}>
          {atLimit ? t("quota.atLimit", "Đã chạm hạn mức") : `${left}% ${t("quota.percentLeft", "còn lại")}`}
          {resetStr ? ` · ${t("quota.resetsAt", "đặt lại")} ${resetStr}` : ""}
        </span>
      </div>
      <div
        style={{
          height: "6px",
          borderRadius: "var(--radius-pill)",
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-subtle)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${atLimit ? 100 : used}%`,
            backgroundColor: barFillColor(atLimit ? 100 : used),
            transition: "width var(--duration-fast)",
          }}
        />
      </div>
    </div>
  );
};

export const SettingsProviderQuotaPanel: React.FC<SettingsProviderQuotaPanelProps> = ({
  usageProviders,
  checkedAtMs,
  loading,
  onRefresh,
}) => {
  const { t, locale } = useTranslation();
  const { formatTime } = useFormatter({ locale });
  const [byokCooldowns, setByokCooldowns] = useState<ByokProviderCooldown[]>([]);
  const [loadingCooldowns, setLoadingCooldowns] = useState(false);

  const loadCooldowns = useCallback(async () => {
    setLoadingCooldowns(true);
    try {
      const res = await apiBotFleet.getProvidersStatus();
      setByokCooldowns(res.data.byokProviders || []);
    } catch {
      // Daemon offline or unavailable; render usageProviders gracefully
    } finally {
      setLoadingCooldowns(false);
    }
  }, []);

  useEffect(() => {
    void loadCooldowns();
  }, [loadCooldowns, checkedAtMs]);

  const activeProviders = usageProviders.filter(
    (p) => p.ok || p.status === "ready" || p.fiveHour?.available || p.weekly?.available
  );

  const cooldownMap = new Map<string, ByokProviderCooldown>();
  for (const item of byokCooldowns) {
    cooldownMap.set(normalizeByokId(item.providerId), item);
  }

  return (
    <div
      data-testid="settings-provider-quota-panel"
      style={{
        padding: "12px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-workspace)",
        display: "flex",
        flexDirection: "column",
        gap: "10px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
            {t("settings.providerQuotaTitle", "Hạn mức & Quota Nhà cung cấp AI")}
          </div>
          <div style={{ fontSize: "10.5px", color: "var(--text-muted)", marginTop: "2px" }}>
            {t(
              "settings.providerQuotaDesc",
              "Theo dõi hạn mức 5 giờ / Tuần của CLI thuê bao (BYOS) và trạng thái HTTP 429 Cooldown của API Key (BYOK)."
            )}
          </div>
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          {checkedAtMs && (
            <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
              {t("quota.lastUpdated", "Cập nhật")}: {formatTime(checkedAtMs)}
            </span>
          )}
          <button
            type="button"
            data-testid="settings-quota-refresh-btn"
            disabled={loading || loadingCooldowns}
            onClick={() => {
              onRefresh();
              void loadCooldowns();
            }}
            style={{
              height: "26px",
              padding: "0 10px",
              borderRadius: "var(--radius-xs)",
              border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-subtle)",
              color: "var(--text-primary)",
              fontSize: "10.5px",
              fontWeight: 500,
              cursor: loading || loadingCooldowns ? "wait" : "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            <BrandIcon name="refresh-cw" size={11} color="currentColor" />
            <span>{loading || loadingCooldowns ? t("common.loading", "Đang tải...") : t("quota.refreshQuota", "Làm mới hạn mức")}</span>
          </button>
        </div>
      </div>

      {activeProviders.length === 0 ? (
        <div
          data-testid="settings-provider-quota-empty"
          style={{
            padding: "10px",
            borderRadius: "var(--radius-xs)",
            backgroundColor: "var(--bg-subtle)",
            fontSize: "11px",
            color: "var(--text-muted)",
          }}
        >
          {t(
            "settings.providerQuotaEmpty",
            "Chưa có nhà cung cấp nào đang hoạt động. Kết nối BYOS CLI hoặc thêm API Key để xem hạn mức trực tiếp."
          )}
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: "8px" }}>
          {activeProviders.map((prov) => {
            const isByok = prov.id.startsWith("byok-") || prov.complianceLane === "byok_api";
            const cd = isByok ? cooldownMap.get(normalizeByokId(prov.id)) : undefined;
            const hasWindows = Boolean(prov.fiveHour?.available || prov.weekly?.available);

            return (
              <div
                key={prov.id}
                data-testid={`settings-quota-card-${prov.id}`}
                style={{
                  padding: "10px",
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "7px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                  <span style={{ fontSize: "11.5px", fontWeight: 600, color: "var(--text-primary)" }}>
                    {prov.name}
                  </span>
                  <span
                    style={{
                      fontSize: "9.5px",
                      fontWeight: 600,
                      padding: "1px 6px",
                      borderRadius: "var(--radius-xs)",
                      backgroundColor: isByok ? "var(--state-success-soft)" : "var(--bg-workspace)",
                      color: isByok ? "var(--state-success)" : "var(--text-secondary)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    {isByok ? "BYOK API" : prov.complianceLane === "local_runtime" ? "Local" : "BYOS CLI"}
                  </span>
                </div>

                {prov.fiveHour?.available && (
                  <QuotaBarRow label={t("quota.fiveHourWindow", "Cửa sổ 5 giờ")} window={prov.fiveHour} />
                )}
                {prov.weekly?.available && (
                  <QuotaBarRow label={t("quota.weeklyWindow", "Cửa sổ Tuần")} window={prov.weekly} />
                )}

                {isByok && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: "10.5px",
                      padding: "4px 6px",
                      borderRadius: "var(--radius-xs)",
                      backgroundColor: cd?.inCooldown ? "var(--state-warning-soft)" : "var(--bg-workspace)",
                      color: cd?.inCooldown ? "var(--state-warning)" : "var(--state-success)",
                    }}
                  >
                    <span>
                      {cd?.inCooldown
                        ? `${t("quota.cooldownActive", "Tạm nghỉ 429")}: ${cd.retryAfterSecs}s (${cd.consecutive429s}x)`
                        : t("quota.byokReadyStatus", "Sẵn sàng · 0 cooldown 429")}
                    </span>
                    <span style={{ color: "var(--text-muted)", fontWeight: 500 }}>
                      {(prov.models ?? []).length} models
                    </span>
                  </div>
                )}

                {!hasWindows && !isByok && (
                  <div style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.4 }}>
                    {prov.note ||
                      t(
                        "quota.cliNoLocalFeed",
                        "CLI chưa xuất tệp quota 5h/Tuần cục bộ; theo dõi hạn mức trên trang tài khoản nhà cung cấp."
                      )}
                  </div>
                )}

                <div style={{ fontSize: "9.5px", color: "var(--text-muted)", display: "flex", justifyContent: "space-between", gap: "6px" }}>
                  <span>{prov.plan || prov.accountLabel || (isByok ? t("quota.byokConsoleHint", "Giới hạn thanh toán xem tại Console nhà cung cấp") : "")}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
