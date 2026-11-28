// @story 04.3, 08.7
// @implements Shared Model Visibility Selector (Onboarding Step 2 & Settings -> Models)
import React, { useMemo, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import {
  isModelVisibilityDisabled,
  type SelectableChatModel,
} from "@/hooks/useDoctorProvidersUsage";
import { useTranslation } from "@/hooks/useTranslation";

export interface ModelVisibilitySelectorProps {
  models: SelectableChatModel[];
  disabledIds: Set<string>;
  onToggleModel: (model: SelectableChatModel, enabled: boolean) => void;
  onBatchToggle?: (models: SelectableChatModel[], enabled: boolean) => void;
  saving?: boolean;
  compact?: boolean;
  testIdPrefix?: string;
}

function formatContextCompact(ctx?: number | null): string | null {
  if (!ctx || ctx <= 0) return null;
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  return `${Math.round(ctx / 1000)}K`;
}

function laneLabel(lane?: string | null): string {
  if (lane === "byok_api") return "BYOK API";
  if (lane === "local_runtime") return "Local";
  if (lane === "byos_local_cli") return "BYOS CLI";
  return "";
}

function isModernRecommendedModel(model: SelectableChatModel, indexInGroup: number): boolean {
  const low = model.id.toLowerCase();
  if (low.includes("gemini-2.5") || low.includes("gemini-2.0") || low.includes("gpt-3.5")) {
    return false;
  }
  return Boolean(model.recommended) || indexInGroup < 6;
}

export const ModelVisibilitySelector: React.FC<ModelVisibilitySelectorProps> = ({
  models,
  disabledIds,
  onToggleModel,
  onBatchToggle,
  saving = false,
  compact = false,
  testIdPrefix = "model-visibility",
}) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");

  const enabledCount = useMemo(
    () => models.filter((m) => !isModelVisibilityDisabled(m, disabledIds)).length,
    [models, disabledIds]
  );

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q)
    );
  }, [models, searchQuery]);

  const groups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        providerName: string;
        complianceLane: string | null;
        items: SelectableChatModel[];
      }
    >();
    for (const m of filteredModels) {
      const name = m.providerName || m.providerId || "AI";
      const existing = map.get(name);
      if (existing) {
        existing.items.push(m);
      } else {
        map.set(name, {
          key: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          providerName: name,
          complianceLane: m.complianceLane ?? null,
          items: [m],
        });
      }
    }
    return Array.from(map.values());
  }, [filteredModels]);

  if (models.length === 0) {
    return (
      <div
        data-testid={`${testIdPrefix}-empty`}
        style={{
          padding: "16px 12px",
          borderRadius: "var(--radius-sm)",
          border: "1px dashed var(--border-default)",
          backgroundColor: "var(--bg-subtle)",
          fontSize: "11.5px",
          color: "var(--text-secondary)",
          textAlign: "center",
          lineHeight: 1.45,
        }}
      >
        {t(
          "models.visibilityEmpty",
          "Chưa có mô hình khả dụng nào từ CLI hoặc API Key. Hãy kết nối ít nhất 1 nhà cung cấp để chọn danh sách hiển thị."
        )}
      </div>
    );
  }

  return (
    <div
      data-testid={`${testIdPrefix}-container`}
      style={{ display: "flex", flexDirection: "column", gap: "10px" }}
    >
      {/* Counter + Search bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          flexWrap: "wrap",
        }}
      >
        <div
          data-testid={`${testIdPrefix}-summary`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            fontSize: "11px",
            fontWeight: 600,
            color: enabledCount === 0 ? "var(--state-warning)" : "var(--text-primary)",
          }}
        >
          <BrandIcon name="check-circle" size={13} color={enabledCount === 0 ? "var(--state-warning)" : "var(--state-success)"} />
          <span>
            {t("models.visibilityCounter", "Đang hiển thị")} {enabledCount} / {models.length}{" "}
            {t("models.visibilityModelsUnit", "mô hình trên khung Chat")}
          </span>
          {saving && (
            <span style={{ fontSize: "10px", color: "var(--text-muted)", fontWeight: 400 }}>
              ({t("common.saving", "Đang lưu...")})
            </span>
          )}
        </div>

        <input
          type="text"
          data-testid={`${testIdPrefix}-search`}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t("models.visibilitySearchPlaceholder", "Lọc theo tên model hoặc nhà cung cấp...")}
          style={{
            width: compact ? "190px" : "220px",
            maxWidth: "100%",
            height: "28px",
            padding: "0 10px",
            fontSize: "11px",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-workspace)",
            color: "var(--text-primary)",
            boxSizing: "border-box",
          }}
        />
      </div>

      {enabledCount === 0 && (
        <div
          role="status"
          data-testid={`${testIdPrefix}-zero-warning`}
          style={{
            padding: "6px 10px",
            borderRadius: "var(--radius-xs)",
            backgroundColor: "var(--state-warning-soft)",
            border: "1px solid var(--state-warning)",
            color: "var(--state-warning)",
            fontSize: "10.5px",
          }}
        >
          {t(
            "models.visibilityZeroWarning",
            "Bạn đang bỏ chọn toàn bộ mô hình. Nên giữ ít nhất 1 mô hình để chọn nhanh trên khung Chat."
          )}
        </div>
      )}

      {/* Provider Groups */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          maxHeight: compact ? "290px" : "340px",
          overflowY: "auto",
          paddingRight: "2px",
        }}
      >
        {groups.map((group) => {
          const groupEnabled = group.items.filter(
            (m) => !isModelVisibilityDisabled(m, disabledIds)
          ).length;
          const badge = laneLabel(group.complianceLane);

          return (
            <div
              key={group.providerName}
              data-testid={`${testIdPrefix}-group-${group.key}`}
              style={{
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-workspace)",
                overflow: "hidden",
              }}
            >
              {/* Group Header */}
              <div
                style={{
                  padding: "7px 10px",
                  backgroundColor: "var(--bg-subtle)",
                  borderBottom: "1px solid var(--border-subtle)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                  <span style={{ fontSize: "11.5px", fontWeight: 600, color: "var(--text-primary)" }}>
                    {group.providerName}
                  </span>
                  <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                    ({groupEnabled}/{group.items.length})
                  </span>
                  {badge && (
                    <span
                      style={{
                        fontSize: "9.5px",
                        fontWeight: 600,
                        padding: "1px 6px",
                        borderRadius: "var(--radius-xs)",
                        backgroundColor:
                          group.complianceLane === "byok_api"
                            ? "var(--state-success-soft)"
                            : "var(--bg-workspace)",
                        color:
                          group.complianceLane === "byok_api"
                            ? "var(--state-success)"
                            : "var(--text-secondary)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      {badge}
                    </span>
                  )}
                </div>

                {onBatchToggle && (
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <button
                      type="button"
                      disabled={saving}
                      data-testid={`${testIdPrefix}-select-all-${group.key}`}
                      onClick={() => onBatchToggle(group.items, true)}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "var(--action-primary)",
                        fontSize: "10px",
                        fontWeight: 600,
                        cursor: saving ? "wait" : "pointer",
                        padding: "2px 4px",
                      }}
                    >
                      {t("models.selectAll", "Chọn tất cả")}
                    </button>
                    {group.items.length > 6 && (
                      <button
                        type="button"
                        disabled={saving}
                        data-testid={`${testIdPrefix}-keep-modern-${group.key}`}
                        onClick={() => {
                          const keep = group.items.filter((m, idx) => isModernRecommendedModel(m, idx));
                          const hide = group.items.filter((m, idx) => !isModernRecommendedModel(m, idx));
                          if (keep.length > 0) onBatchToggle(keep, true);
                          if (hide.length > 0) onBatchToggle(hide, false);
                        }}
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "var(--text-secondary)",
                          fontSize: "10px",
                          fontWeight: 500,
                          cursor: saving ? "wait" : "pointer",
                          padding: "2px 4px",
                        }}
                      >
                        {t("models.keepLatestOnly", "Chỉ giữ bản mới")}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      data-testid={`${testIdPrefix}-clear-all-${group.key}`}
                      onClick={() => onBatchToggle(group.items, false)}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "var(--text-muted)",
                        fontSize: "10px",
                        fontWeight: 500,
                        cursor: saving ? "wait" : "pointer",
                        padding: "2px 4px",
                      }}
                    >
                      {t("models.clearAll", "Bỏ hết")}
                    </button>
                  </div>
                )}
              </div>

              {/* Group Model Checkboxes */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: compact ? "1fr" : "repeat(2, minmax(0, 1fr))",
                  gap: "4px",
                  padding: "6px",
                }}
              >
                {group.items.map((m) => {
                  const isEnabled = !isModelVisibilityDisabled(m, disabledIds);
                  const ctxBadge = formatContextCompact(m.contextWindow);
                  const effortBadge = m.supportedEfforts?.length
                    ? `${m.supportedEfforts.length} effort`
                    : null;

                  return (
                    <label
                      key={m.id}
                      data-testid={`model-visibility-row-${m.id}`}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "8px",
                        padding: "6px 8px",
                        borderRadius: "var(--radius-xs)",
                        border: `1px solid ${isEnabled ? "var(--border-default)" : "var(--border-subtle)"}`,
                        backgroundColor: isEnabled ? "var(--bg-selected)" : "transparent",
                        opacity: isEnabled ? 1 : 0.62,
                        cursor: saving ? "wait" : "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        data-testid={`model-visibility-checkbox-${m.id}`}
                        checked={isEnabled}
                        disabled={saving}
                        onChange={(e) => onToggleModel(m, e.target.checked)}
                        style={{ marginTop: "2px", flexShrink: 0, cursor: saving ? "wait" : "pointer" }}
                      />
                      <div style={{ display: "flex", flexDirection: "column", gap: "1px", minWidth: 0, flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
                          <span
                            style={{
                              fontSize: "11px",
                              fontWeight: isEnabled ? 600 : 400,
                              color: "var(--text-primary)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {m.label}
                          </span>
                          {m.recommended && (
                            <span
                              style={{
                                fontSize: "9px",
                                fontWeight: 600,
                                padding: "1px 4px",
                                borderRadius: "var(--radius-xs)",
                                backgroundColor: "var(--state-success-soft)",
                                color: "var(--state-success)",
                                flexShrink: 0,
                              }}
                            >
                              {t("models.recommendedBadge", "Khuyên dùng")}
                            </span>
                          )}
                        </div>
                        <span
                          style={{
                            fontSize: "9.5px",
                            color: "var(--text-muted)",
                            fontFamily: "var(--font-mono)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {m.id}
                          {ctxBadge ? ` · ${ctxBadge}` : ""}
                          {effortBadge ? ` · ${effortBadge}` : ""}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
