// @story 04.3, 08.7, 16.2
// @implements Shared Model Visibility Selector (Onboarding Step 2 & Settings -> Models)
import React, { useMemo, useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import {
  isModelVisibilityDisabled,
  type SelectableChatModel,
} from "@/hooks/useDoctorProvidersUsage";
import { useTranslation } from "@/hooks/useTranslation";

const GROUP_LOGO_SIZE = 14;
const CHECK_ICON_SIZE = 13;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const WEIGHT_REGULAR = 400;
const MODERN_RECOMMENDED_LIMIT = 6;
const ONE_MILLION = 1_000_000;
const ONE_THOUSAND = 1000;
const EMPTY_LINE_HEIGHT = 1.45;
const DISABLED_ROW_OPACITY = 0.62;

const GROUP_TITLE_MAP: Readonly<Record<string, string>> = {
  agy: "Google Antigravity",
  "google-antigravity": "Google Antigravity",
  claude: "Claude Code",
  codex: "OpenAI Codex",
  ollama: "Ollama",
  "github-copilot": "GitHub Copilot",
  copilot: "GitHub Copilot",
};

interface ProviderModelGroup {
  readonly key: string;
  readonly providerId: string;
  readonly providerName: string;
  readonly complianceLane: string | null;
  readonly items: SelectableChatModel[];
}

export interface ModelVisibilityBatchItem {
  model: SelectableChatModel;
  enabled: boolean;
}

export interface ModelVisibilitySelectorProps {
  models: SelectableChatModel[];
  disabledIds: Set<string>;
  onToggleModel: (model: SelectableChatModel, enabled: boolean) => void;
  onBatchToggle?: (models: SelectableChatModel[], enabled: boolean) => void | Promise<void>;
  onBatchUpdates?: (updates: ModelVisibilityBatchItem[]) => void | Promise<void>;
  saving?: boolean;
  compact?: boolean;
  testIdPrefix?: string;
}

function formatProviderGroupTitle(rawName: string): string {
  const key = rawName.trim().toLowerCase();
  return GROUP_TITLE_MAP[key] ?? rawName;
}

function formatContextCompact(ctx?: number | null): string | null {
  if (!ctx || ctx <= 0) return null;
  if (ctx >= ONE_MILLION) return `${(ctx / ONE_MILLION).toFixed(ctx % ONE_MILLION === 0 ? 0 : 1)}M`;
  return `${Math.round(ctx / ONE_THOUSAND)}K`;
}

function laneLabel(lane: string | null | undefined, t: (k: string, fb: string) => string): string {
  if (lane === "byok_api") return t("models.laneApiKey", "Khóa API");
  if (lane === "local_runtime") return t("models.laneLocalRuntime", "Cục bộ");
  if (lane === "byos_local_cli") return t("models.laneLocalCli", "CLI cục bộ");
  return "";
}

function isLegacyModelId(id: string): boolean {
  const low = id.toLowerCase();
  return (
    low.includes("gemini-1.") ||
    low.includes("gemini-2.0") ||
    low.includes("gemini-2.5") ||
    low.includes("gpt-3.5") ||
    low.includes("gpt-4-turbo") ||
    low.includes("claude-3-")
  );
}

function selectModernModelIds(items: SelectableChatModel[]): Set<string> {
  const nonLegacy = items.filter((m) => !isLegacyModelId(m.id));
  const pool = nonLegacy.length > 0 ? nonLegacy : items;
  const sorted = [...pool].sort((a, b) => {
    const recDiff = Number(Boolean(b.recommended)) - Number(Boolean(a.recommended));
    if (recDiff !== 0) return recDiff;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
  return new Set(sorted.slice(0, MODERN_RECOMMENDED_LIMIT).map((m) => m.id));
}

function buildProviderGroups(filteredModels: SelectableChatModel[]): ProviderModelGroup[] {
  const map = new Map<string, ProviderModelGroup>();
  for (const m of filteredModels) {
    const displayName = formatProviderGroupTitle(m.providerName || m.providerId || "AI");
    const existing = map.get(displayName);
    if (existing) {
      existing.items.push(m);
    } else {
      map.set(displayName, {
        key: displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        providerId: m.providerId || m.providerName || "AI",
        providerName: displayName,
        complianceLane: m.complianceLane ?? null,
        items: [m],
      });
    }
  }
  return Array.from(map.values());
}

const ModelItemCheckboxRow: React.FC<{
  model: SelectableChatModel;
  isEnabled: boolean;
  saving: boolean;
  onToggle: (enabled: boolean) => void;
}> = ({ model, isEnabled, saving, onToggle }) => {
  const { t } = useTranslation();
  const ctxBadge = formatContextCompact(model.contextWindow);
  const effortBadge = model.supportedEfforts?.length
    ? `${model.supportedEfforts.length} ${t("models.effortUnit", "mức suy luận")}`
    : null;

  return (
    <label
      data-testid={`model-visibility-row-${model.id}`}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "8px",
        padding: "6px 8px",
        borderRadius: "var(--radius-xs)",
        border: `1px solid ${isEnabled ? "var(--border-default)" : "var(--border-subtle)"}`,
        backgroundColor: isEnabled ? "var(--bg-selected)" : "transparent",
        opacity: isEnabled ? 1 : DISABLED_ROW_OPACITY,
        cursor: saving ? "wait" : "pointer",
      }}
    >
      <input
        type="checkbox"
        data-testid={`model-visibility-checkbox-${model.id}`}
        checked={isEnabled}
        disabled={saving}
        onChange={(e) => onToggle(e.target.checked)}
        style={{ marginTop: "2px", flexShrink: 0, cursor: saving ? "wait" : "pointer" }}
      />
      <div style={{ display: "flex", flexDirection: "column", gap: "1px", minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
          <span style={{ fontSize: "11px", fontWeight: isEnabled ? WEIGHT_SEMIBOLD : WEIGHT_REGULAR, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {model.label}
          </span>
          {model.recommended && (
            <span style={{ fontSize: "9px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 4px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)", flexShrink: 0 }}>
              {t("models.recommendedBadge", "Khuyên dùng")}
            </span>
          )}
        </div>
        <span style={{ fontSize: "9.5px", color: "var(--text-muted)", fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {model.id}
          {ctxBadge ? ` · ${ctxBadge}` : ""}
          {effortBadge ? ` · ${effortBadge}` : ""}
        </span>
      </div>
    </label>
  );
};

const ModelProviderGroupCard: React.FC<{
  group: ProviderModelGroup;
  disabledIds: Set<string>;
  compact: boolean;
  saving: boolean;
  collapsed: boolean;
  testIdPrefix: string;
  onToggleCollapse: () => void;
  onToggleModel: (model: SelectableChatModel, enabled: boolean) => void;
  onBatchToggle?: (models: SelectableChatModel[], enabled: boolean) => void | Promise<void>;
  onBatchUpdates?: (updates: ModelVisibilityBatchItem[]) => void | Promise<void>;
}> = ({ group, disabledIds, compact, saving, collapsed, testIdPrefix, onToggleCollapse, onToggleModel, onBatchToggle, onBatchUpdates }) => {
  const { t } = useTranslation();
  const groupEnabled = group.items.filter((m) => !isModelVisibilityDisabled(m, disabledIds)).length;
  const badge = laneLabel(group.complianceLane, t);
  const canBatch = Boolean(onBatchUpdates || onBatchToggle);
  const applyGroupSelection = (e: React.MouseEvent, enabled: boolean) => {
    e.stopPropagation();
    if (onBatchUpdates) {
      void onBatchUpdates(group.items.map((model) => ({ model, enabled })));
      return;
    }
    void onBatchToggle?.(group.items, enabled);
  };
  const keepModern = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const keepIds = selectModernModelIds(group.items);
    const mixed: ModelVisibilityBatchItem[] = group.items.map((model) => ({
      model,
      enabled: keepIds.has(model.id),
    }));
    if (onBatchUpdates) {
      await onBatchUpdates(mixed);
      return;
    }
    const keep = mixed.filter((x) => x.enabled).map((x) => x.model);
    const hide = mixed.filter((x) => !x.enabled).map((x) => x.model);
    if (keep.length > 0) await onBatchToggle?.(keep, true);
    if (hide.length > 0) await onBatchToggle?.(hide, false);
  };

  return (
    <div data-testid={`${testIdPrefix}-group-${group.key}`} style={{ borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", overflow: "hidden", flexShrink: 0 }}>
      <div style={{ padding: "7px 10px", backgroundColor: "var(--bg-subtle)", borderBottom: collapsed ? "none" : "1px solid var(--border-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <button
          type="button"
          data-testid={`${testIdPrefix}-toggle-group-${group.key}`}
          aria-expanded={!collapsed}
          onClick={onToggleCollapse}
          style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0, color: "var(--text-primary)", textAlign: "left" }}
        >
          <BrandIcon name={collapsed ? "chevron-right" : "chevron-down"} size={11} color="var(--text-muted)" />
          <LlmProviderLogo provider={group.providerId} size={GROUP_LOGO_SIZE} />
          <span style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{group.providerName}</span>
          <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>({groupEnabled}/{group.items.length})</span>
          {badge && (
            <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: group.complianceLane === "byok_api" ? "var(--state-success-soft)" : "var(--bg-workspace)", color: group.complianceLane === "byok_api" ? "var(--state-success)" : "var(--text-secondary)", border: "1px solid var(--border-subtle)" }}>
              {badge}
            </span>
          )}
        </button>
        {canBatch && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <button type="button" disabled={saving} data-testid={`${testIdPrefix}-select-all-${group.key}`} onClick={(e) => applyGroupSelection(e, true)} style={{ border: "none", background: "transparent", color: "var(--action-primary)", fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, cursor: saving ? "wait" : "pointer", padding: "2px 4px" }}>
              {t("models.selectAll", "Chọn tất cả")}
            </button>
            {group.items.length > MODERN_RECOMMENDED_LIMIT && (
              <button type="button" disabled={saving} data-testid={`${testIdPrefix}-keep-modern-${group.key}`} onClick={(e) => { void keepModern(e); }} style={{ border: "none", background: "transparent", color: "var(--text-secondary)", fontSize: "10px", fontWeight: WEIGHT_MEDIUM, cursor: saving ? "wait" : "pointer", padding: "2px 4px" }}>
                {t("models.keepLatestOnly", "Chỉ giữ bản mới")}
              </button>
            )}
            <button type="button" disabled={saving} data-testid={`${testIdPrefix}-clear-all-${group.key}`} onClick={(e) => applyGroupSelection(e, false)} style={{ border: "none", background: "transparent", color: "var(--text-muted)", fontSize: "10px", fontWeight: WEIGHT_MEDIUM, cursor: saving ? "wait" : "pointer", padding: "2px 4px" }}>
              {t("models.clearAll", "Bỏ hết")}
            </button>
          </div>
        )}
      </div>
      {!collapsed && (
        <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: "4px", padding: "6px" }}>
          {group.items.map((m) => (
            <ModelItemCheckboxRow key={m.id} model={m} isEnabled={!isModelVisibilityDisabled(m, disabledIds)} saving={saving} onToggle={(en) => onToggleModel(m, en)} />
          ))}
        </div>
      )}
    </div>
  );
};

export const ModelVisibilitySelector: React.FC<ModelVisibilitySelectorProps> = ({
  models,
  disabledIds,
  onToggleModel,
  onBatchToggle,
  onBatchUpdates,
  saving = false,
  compact = false,
  testIdPrefix = "model-visibility",
}) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const enabledCount = useMemo(() => models.filter((m) => !isModelVisibilityDisabled(m, disabledIds)).length, [models, disabledIds]);
  const groups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q ? models : models.filter((m) => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q));
    return buildProviderGroups(list);
  }, [models, searchQuery]);
  const isSearching = searchQuery.trim().length > 0;
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsedGroups.has(g.key));
  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const toggleAllGroups = () => {
    if (allCollapsed) setCollapsedGroups(new Set());
    else setCollapsedGroups(new Set(groups.map((g) => g.key)));
  };

  if (models.length === 0) {
    return (
      <div data-testid={`${testIdPrefix}-empty`} style={{ padding: "16px 12px", borderRadius: "var(--radius-sm)", border: "1px dashed var(--border-default)", backgroundColor: "var(--bg-subtle)", fontSize: "11.5px", color: "var(--text-secondary)", textAlign: "center", lineHeight: EMPTY_LINE_HEIGHT }}>
        {t("models.visibilityEmpty", "Chưa có mô hình khả dụng nào từ CLI hoặc API Key. Hãy kết nối ít nhất 1 nhà cung cấp để chọn danh sách hiển thị.")}
      </div>
    );
  }

  return (
    <div data-testid={`${testIdPrefix}-container`} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div data-testid={`${testIdPrefix}-summary`} style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: enabledCount === 0 ? "var(--state-warning)" : "var(--text-primary)" }}>
          <BrandIcon name="check-circle" size={CHECK_ICON_SIZE} color={enabledCount === 0 ? "var(--state-warning)" : "var(--state-success)"} />
          <span>{t("models.visibilityCounter", "Đang hiển thị")} {enabledCount} / {models.length} {t("models.visibilityModelsUnit", "mô hình trên khung Chat")}</span>
          {saving && <span style={{ fontSize: "10px", color: "var(--text-muted)", fontWeight: WEIGHT_REGULAR }}>({t("common.saving", "Đang lưu...")})</span>}
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          {groups.length > 1 && !isSearching && (
            <button
              type="button"
              data-testid={`${testIdPrefix}-toggle-all-groups`}
              onClick={toggleAllGroups}
              style={{ height: "28px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-secondary)", fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, cursor: "pointer", whiteSpace: "nowrap" }}
            >
              {allCollapsed ? t("models.expandAllGroups", "Mở rộng tất cả") : t("models.collapseAllGroups", "Thu gọn tất cả")}
            </button>
          )}
          <input type="text" data-testid={`${testIdPrefix}-search`} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={t("models.visibilitySearchPlaceholder", "Lọc theo tên mô hình hoặc nhà cung cấp...")} style={{ width: compact ? "225px" : "245px", maxWidth: "100%", height: "28px", padding: "0 10px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", boxSizing: "border-box" }} />
        </div>
      </div>
      {enabledCount === 0 && (
        <div role="status" data-testid={`${testIdPrefix}-zero-warning`} style={{ padding: "6px 10px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-warning-soft)", border: "1px solid var(--state-warning)", color: "var(--state-warning)", fontSize: "10.5px" }}>
          {t("models.visibilityZeroWarning", "Bạn đang bỏ chọn toàn bộ mô hình. Nên giữ ít nhất 1 mô hình để chọn nhanh trên khung Chat.")}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxHeight: compact ? "290px" : "340px", overflowY: "auto", paddingRight: "2px" }}>
        {groups.map((group) => (
          <ModelProviderGroupCard
            key={group.providerName}
            group={group}
            disabledIds={disabledIds}
            compact={compact}
            saving={saving}
            collapsed={!isSearching && collapsedGroups.has(group.key)}
            testIdPrefix={testIdPrefix}
            onToggleCollapse={() => toggleGroupCollapse(group.key)}
            onToggleModel={onToggleModel}
            onBatchToggle={onBatchToggle}
            onBatchUpdates={onBatchUpdates}
          />
        ))}
      </div>
    </div>
  );
};
