// @story 04.3, 11.1
// @implements Shorten Bento API Providers Panel (Unified BYOS-Style Per-Provider Multi-Key Management + Manual Switch + 429 Cooldown)
import React, { useEffect, useMemo, useState } from "react";
import { apiBotFleet } from "../../../api/bot-fleet";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { LlmProviderLogo } from "../../../components/ui/LlmProviderLogo";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ByokProviderCooldown } from "../../../lib/validations/bot-fleet";
import type { VaultKeyDto } from "../../../lib/validations/workbench-settings";
import { ProviderActionIconButton, SemanticCheckbox, SemanticToggleSwitch } from "./ProviderActionIconButton";

export type ApiBentoProviderId = "gemini" | "claude" | "openai" | "openrouter" | "deepseek" | "byos";

export interface ApiVerifyStatus {
  status: "idle" | "verifying" | "success" | "error";
  message?: string;
}

export type EphemeralApiKeyField =
  | "gemini"
  | "claude"
  | "openai"
  | "openrouter"
  | "deepseek"
  | "byosToken";

export interface SettingsApiBentoPanelProps {
  ephemeralApiKeys: {
    gemini: string;
    claude: string;
    openai: string;
    openrouter?: string;
    deepseek?: string;
    byosToken: string;
  };
  onEphemeralKeyChange: (key: EphemeralApiKeyField, val: string) => void;
  byosEndpoint: string;
  onByosEndpointChange: (url: string) => void;
  showKeys: boolean;
  onToggleShowKeys: () => void;
  verifyStates: Record<string, ApiVerifyStatus>;
  onVerifyProvider: (
    provider: ApiBentoProviderId,
    value: string,
    optionalToken?: string,
    keyLabel?: string
  ) => void | Promise<boolean>;
  byokCooldowns?: ByokProviderCooldown[];
  allowCrossProviderFailover?: boolean;
  onToggleCrossProviderFailover?: (allow: boolean) => void;
  savedVaultKeys?: VaultKeyDto[];
  busyVaultKeyId?: string | null;
  onToggleVaultKey?: (key: VaultKeyDto, enabled: boolean) => void;
  onSwitchVaultKey?: (key: VaultKeyDto) => void;
  onDeleteVaultKey?: (key: VaultKeyDto) => void;
}

interface ApiProviderMeta {
  id: ApiBentoProviderId;
  name: string;
  nameKey?: string;
  placeholder: string;
  tag: string;
  tagKey?: string;
}

const ICON_SIZE_XS = 10;
const LOGO_SIZE_SM = 15;
const WEIGHT_SEMIBOLD = 600;
const SWITCH_DISABLED_OPACITY = 0.58;

const API_PROVIDER_CATALOG: readonly ApiProviderMeta[] = [
  { id: "gemini", name: "Google Gemini", placeholder: "AIzaSy...", tag: "AI Studio" },
  { id: "claude", name: "Anthropic Claude", placeholder: "sk-ant-api03-...", tag: "Messages API" },
  { id: "openai", name: "OpenAI", placeholder: "sk-...", tag: "Responses API" },
  { id: "openrouter", name: "OpenRouter", placeholder: "sk-or-...", tag: "Multi-LLM" },
  { id: "deepseek", name: "DeepSeek", placeholder: "sk-...", tag: "Reasoning" },
  {
    id: "byos",
    name: "Máy chủ riêng / Ollama",
    nameKey: "settings.customServerProviderName",
    placeholder: "http://127.0.0.1:<port>/v1",
    tag: "Máy chủ tùy chỉnh",
    tagKey: "settings.customServerProviderTag",
  },
];

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  height: "30px",
  padding: "0 10px",
  fontSize: "11px",
  fontFamily: "var(--font-mono)",
  borderRadius: "var(--radius-xs)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  border: "1px solid var(--border-default)",
  boxSizing: "border-box",
};

function isSavedKeyActive(k: VaultKeyDto): boolean {
  if (typeof k.enabled === "boolean") return k.enabled;
  const st = k.status.trim().toLowerCase();
  return st !== "inactive" && st !== "disabled" && st !== "unconfigured";
}

function normalizeBentoKeyProvider(raw: string): ApiBentoProviderId | string {
  const base = raw.trim().toLowerCase().split("::")[0] || "";
  if (
    base === "gemini_decision_1" ||
    base === "gemini-decision-1" ||
    base === "google_ai_studio" ||
    base === "typesafe" ||
    base === "typesafe_jev"
  ) {
    return "";
  }
  if (base === "anthropic") return "claude";
  if (base === "google") return "gemini";
  if (base === "ollama") return "byos";
  return base;
}

function formatKeyDisplayName(item: VaultKeyDto, t: (k: string, fb: string) => string): string {
  const raw = item.providerId.trim();
  const idx = raw.indexOf("::");
  if (idx >= 0) {
    const slug = raw.slice(idx + 2).trim();
    if (slug) {
      return slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
    }
  }
  return t("settings.apiKeyDefaultLabel", "Khóa mặc định");
}

function resolveTileBorder(selected: boolean, inCooldown: boolean, activeCount: number): string {
  if (selected) return "1px solid var(--action-primary)";
  if (inCooldown) return "1px solid var(--state-warning)";
  if (activeCount > 0) return "1px solid var(--state-success)";
  return "1px solid var(--border-subtle)";
}

function resolveTileDotColor(inCooldown: boolean, hasActive: boolean): string {
  if (inCooldown) return "var(--state-warning)";
  if (hasActive) return "var(--state-success)";
  return "var(--text-muted)";
}

function resolveTileSubColor(inCooldown: boolean, hasActive: boolean): string {
  if (inCooldown) return "var(--state-warning)";
  if (hasActive) return "var(--state-success)";
  return "var(--text-muted)";
}

function resolveVerifyColor(status: ApiVerifyStatus["status"]): string {
  if (status === "success") return "var(--state-success)";
  if (status === "verifying") return "var(--text-muted)";
  return "var(--state-danger)";
}

function resolveTileSubLabel(params: {
  inCooldown: boolean;
  providerKeys: VaultKeyDto[];
  verified: boolean;
  retryAfterSecs: number;
  tag: string;
  t: (key: string, fallback: string) => string;
  formatNumber: (val: number) => string;
}): string {
  if (params.inCooldown) {
    return `${params.t("settings.cooldown429Short", "Tạm nghỉ 429")} (${params.formatNumber(params.retryAfterSecs)}s)`;
  }
  const activeCount = params.providerKeys.filter(isSavedKeyActive).length;
  const total = params.providerKeys.length;
  if (total > 0) {
    if (activeCount === 0) return params.t("settings.keyInactiveBadge", "Tạm tắt");
    return total > 1
      ? `${params.formatNumber(total)} ${params.t("settings.apiKeyCountBadge", "khóa API")}`
      : params.t("settings.keyActiveBadge", "Đang bật");
  }
  if (params.verified) return params.t("settings.apiVerifiedShort", "Đã xác thực");
  return params.tag;
}

function useLiveByokCooldowns(
  overrideCooldowns: ByokProviderCooldown[] | undefined,
  expanded: boolean
): ByokProviderCooldown[] {
  const [cooldowns, setCooldowns] = useState<ByokProviderCooldown[]>(overrideCooldowns ?? []);

  useEffect(() => {
    if (overrideCooldowns !== undefined) {
      setCooldowns(overrideCooldowns);
      return;
    }
    let active = true;
    apiBotFleet
      .getProvidersStatus()
      .then((res) => {
        if (active) setCooldowns(res.data.byokProviders);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [overrideCooldowns, expanded]);

  return cooldowns;
}

const TILE_NAME_STYLE: React.CSSProperties = {
  fontSize: "11px",
  fontWeight: WEIGHT_SEMIBOLD,
  color: "var(--text-primary)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const ApiProviderGridTile: React.FC<{
  meta: ApiProviderMeta;
  selected: boolean;
  providerKeys: VaultKeyDto[];
  configured: boolean;
  verified: boolean;
  cooldown?: ByokProviderCooldown;
  onClick: () => void;
}> = ({ meta, selected, providerKeys, configured, verified, cooldown, onClick }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const inCooldown = Boolean(cooldown?.inCooldown);
  const activeKeysCount = providerKeys.filter(isSavedKeyActive).length;
  const hasAnySaved = providerKeys.length > 0;
  const hasActive = activeKeysCount > 0 || verified;
  const localizedName = meta.nameKey ? t(meta.nameKey, meta.name) : meta.name;
  const localizedTag = meta.tagKey ? t(meta.tagKey, meta.tag) : meta.tag;
  const subLabel = resolveTileSubLabel({
    inCooldown,
    providerKeys,
    verified,
    retryAfterSecs: cooldown?.retryAfterSecs ?? 0,
    tag: localizedTag,
    t,
    formatNumber,
  });

  return (
    <button
      type="button"
      data-testid={`api-bento-tile-${meta.id}`}
      onClick={onClick}
      style={{
        padding: "8px 9px",
        borderRadius: "var(--radius-xs)",
        border: resolveTileBorder(selected, inCooldown, activeKeysCount),
        backgroundColor: selected ? "var(--bg-selected)" : "var(--bg-workspace)",
        color: "var(--text-primary)",
        textAlign: "left",
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        gap: "3px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <LlmProviderLogo provider={meta.id === "byos" ? "ollama" : meta.id} size={LOGO_SIZE_SM} />
          <span style={TILE_NAME_STYLE}>{localizedName}</span>
        </span>
        {(hasAnySaved || configured || verified || inCooldown) && (
          <span
            data-testid={inCooldown ? `byok-cooldown-dot-${meta.id}` : undefined}
            style={{ width: "7px", height: "7px", borderRadius: "50%", backgroundColor: resolveTileDotColor(inCooldown, hasActive), flexShrink: 0 }}
          />
        )}
      </div>
      <span style={{ fontSize: "9.5px", color: resolveTileSubColor(inCooldown, hasActive), display: "inline-flex", alignItems: "center", gap: "3px" }}>
        {inCooldown && <BrandIcon name="shield-alert" size={ICON_SIZE_XS} color="var(--state-warning)" />}
        <span>{subLabel}</span>
      </span>
    </button>
  );
};

const CooldownBanner: React.FC<{ providerId: string; retryAfterSecs: number }> = ({
  providerId,
  retryAfterSecs,
}) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <div
      data-testid={`byok-cooldown-banner-${providerId}`}
      style={{
        padding: "5px 8px",
        borderRadius: "var(--radius-xs)",
        backgroundColor: "var(--state-warning-soft)",
        border: "1px solid var(--state-warning)",
        color: "var(--state-warning)",
        fontSize: "10px",
        display: "flex",
        alignItems: "center",
        gap: "5px",
      }}
    >
      <BrandIcon name="shield-alert" size={ICON_SIZE_XS} color="var(--state-warning)" />
      <span>
        {t("settings.byokCooldownManualOnly", "Nhà cung cấp đang tạm nghỉ HTTP 429 — giữ nguyên tài khoản (ManualOnly), chỉ chuyển sang nhà cung cấp khác nếu bạn bật dự phòng chéo ({{secs}}s).").replace(
          "{{secs}}",
          formatNumber(retryAfterSecs)
        )}
      </span>
    </div>
  );
};

const SavedVaultKeyRow: React.FC<{
  item: VaultKeyDto;
  normId: ApiBentoProviderId | string;
  isFirstOfProvider: boolean;
  canExclusiveSwitch: boolean;
  busy: boolean;
  onToggle?: (key: VaultKeyDto, enabled: boolean) => void;
  onSwitch?: (key: VaultKeyDto) => void;
  onDelete?: (key: VaultKeyDto) => void;
}> = ({ item, normId, isFirstOfProvider, canExclusiveSwitch, busy, onToggle, onSwitch, onDelete }) => {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const active = isSavedKeyActive(item);
  const label = formatKeyDisplayName(item, t);

  return (
    <div
      data-testid={isFirstOfProvider ? `vault-key-row-${normId}` : `vault-key-row-item-${item.id}`}
      data-key-id={item.id}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        padding: "7px 9px",
        borderRadius: "var(--radius-xs)",
        border: active ? "1px solid var(--state-success)" : "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
        opacity: active ? 1 : SWITCH_DISABLED_OPACITY,
        flexWrap: "wrap",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "7px", minWidth: 0, flex: "1 1 200px" }}>
        <span
          aria-hidden="true"
          style={{
            width: "6px",
            height: "6px",
            borderRadius: "50%",
            backgroundColor: active ? "var(--state-success)" : "var(--text-muted)",
            flexShrink: 0,
          }}
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{label}</span>
            <span
              data-testid={isFirstOfProvider ? `vault-key-status-${normId}` : `vault-key-status-item-${item.id}`}
              style={{
                fontSize: "9.5px",
                fontWeight: WEIGHT_SEMIBOLD,
                padding: "1px 6px",
                borderRadius: "var(--radius-pill)",
                backgroundColor: active ? "var(--state-success-soft)" : "var(--bg-workspace)",
                color: active ? "var(--state-success)" : "var(--text-muted)",
              }}
            >
              {active ? t("settings.keyActiveBadge", "Đang bật") : t("settings.keyInactiveBadge", "Tạm tắt")}
            </span>
          </div>
          <div style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {item.keyHint} · {item.vaultMode}
          </div>
        </div>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
        {canExclusiveSwitch && !active && onSwitch && (
          <ProviderActionIconButton
            icon="switch"
            variant="primary"
            tooltip={t("settings.switchKeyTooltip", "Chuyển sang dùng khóa API này")}
            disabled={busy}
            testId={`vault-key-switch-${item.id}`}
            onClick={() => onSwitch(item)}
          />
        )}
        {onToggle && (
          <SemanticToggleSwitch
            checked={active}
            tooltip={active ? t("settings.disableKeyBtn", "Tạm tắt") : t("settings.enableKeyBtn", "Kích hoạt")}
            ariaLabel={`${active ? t("settings.disableKeyBtn", "Tạm tắt") : t("settings.enableKeyBtn", "Kích hoạt")} ${label}`}
            disabled={busy}
            testId={isFirstOfProvider ? `vault-key-toggle-${normId}` : `vault-key-toggle-item-${item.id}`}
            onClick={() => onToggle(item, !active)}
          />
        )}
        {onDelete && !confirming && (
          <ProviderActionIconButton
            icon="trash"
            variant="danger"
            tooltip={t("settings.deleteKeyTooltip", "Xóa khóa API này")}
            disabled={busy}
            testId={isFirstOfProvider ? `vault-key-delete-${normId}` : `vault-key-delete-item-${item.id}`}
            onClick={() => setConfirming(true)}
          />
        )}
        {onDelete && confirming && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <ProviderActionIconButton
              icon="check"
              variant="confirmDanger"
              tooltip={t("settings.confirmDeleteKeyTooltip", "Xác nhận xóa khóa API")}
              disabled={busy}
              testId={isFirstOfProvider ? `vault-key-delete-confirm-${normId}` : `vault-key-delete-confirm-item-${item.id}`}
              onClick={() => {
                setConfirming(false);
                onDelete(item);
              }}
            />
            <ProviderActionIconButton
              icon="close"
              variant="neutral"
              tooltip={t("common.cancel", "Hủy")}
              onClick={() => setConfirming(false)}
            />
          </span>
        )}
      </div>
    </div>
  );
};

const ApiProviderCredentialEditor: React.FC<{
  meta: ApiProviderMeta;
  providerKeys: VaultKeyDto[];
  busyVaultKeyId?: string | null;
  value: string;
  byosToken: string;
  showKeys: boolean;
  verifyState?: ApiVerifyStatus;
  cooldown?: ByokProviderCooldown;
  onChangeValue: (val: string) => void;
  onChangeByosToken: (val: string) => void;
  onToggleShowKeys: () => void;
  onVerify: (keyLabel?: string) => Promise<boolean>;
  onToggleVaultKey?: (key: VaultKeyDto, enabled: boolean) => void;
  onSwitchVaultKey?: (key: VaultKeyDto) => void;
  onDeleteVaultKey?: (key: VaultKeyDto) => void;
}> = (p) => {
  const { t } = useTranslation();
  const isByos = p.meta.id === "byos";
  const hasSaved = p.providerKeys.length > 0;
  const [showAddForm, setShowAddForm] = useState(false);
  const [keyLabelDraft, setKeyLabelDraft] = useState("");
  const localizedName = p.meta.nameKey ? t(p.meta.nameKey, p.meta.name) : p.meta.name;
  const inputType = p.showKeys ? "text" : "password";
  const verifyMsg =
    p.verifyState?.message ||
    (p.verifyState?.status === "verifying" ? t("settings.verifyingShort", "Đang kiểm tra kết nối (<3s)...") : "");

  useEffect(() => {
    setShowAddForm(false);
    setKeyLabelDraft("");
  }, [p.meta.id]);

  const formVisible = !hasSaved || showAddForm;

  return (
    <div
      data-testid={`api-editor-${p.meta.id}`}
      style={{
        padding: "10px 11px",
        borderRadius: "var(--radius-xs)",
        backgroundColor: "var(--bg-workspace)",
        border: "1px solid var(--border-default)",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <LlmProviderLogo provider={isByos ? "ollama" : p.meta.id} size={LOGO_SIZE_SM} />
          <span style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{localizedName}</span>
          {hasSaved && (
            <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
              {p.providerKeys.length} {t("settings.apiKeyCountBadge", "khóa API")}
            </span>
          )}
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
          {formVisible && (
            <ProviderActionIconButton
              icon={p.showKeys ? "eye-off" : "eye"}
              variant="neutral"
              tooltip={p.showKeys ? t("settings.hideKeys", "Ẩn khóa") : t("settings.showKeys", "Hiện khóa")}
              onClick={p.onToggleShowKeys}
            />
          )}
          {formVisible && (
            <ProviderActionIconButton
              icon="play"
              variant="confirmPrimary"
              tooltip={t("settings.verifyConnection", "Kiểm tra kết nối")}
              testId={isByos ? "verify-byos-btn" : `verify-api-btn-${p.meta.id}`}
              onClick={() => {
                void p.onVerify(keyLabelDraft).then((ok) => {
                  if (ok) {
                    setShowAddForm(false);
                    setKeyLabelDraft("");
                  }
                });
              }}
            />
          )}
          {hasSaved && (
            <ProviderActionIconButton
              icon={showAddForm ? "close" : "plus"}
              variant={showAddForm ? "neutral" : "primary"}
              tooltip={showAddForm ? t("common.cancel", "Hủy") : t("settings.addAnotherApiKeyBtn", "Thêm khóa API khác")}
              testId={`api-add-another-key-btn-${p.meta.id}`}
              onClick={() => setShowAddForm((v) => !v)}
            />
          )}
        </div>
      </div>

      {hasSaved && (
        <div data-testid="saved-vault-keys-section" style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          {p.providerKeys.map((k, index) => (
            <SavedVaultKeyRow
              key={k.id}
              item={k}
              normId={p.meta.id}
              isFirstOfProvider={index === 0}
              canExclusiveSwitch={p.providerKeys.length > 1}
              busy={p.busyVaultKeyId === k.id}
              onToggle={p.onToggleVaultKey}
              onSwitch={p.onSwitchVaultKey}
              onDelete={p.onDeleteVaultKey}
            />
          ))}
        </div>
      )}

      {formVisible && (
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          {hasSaved && (
            <input
              type="text"
              data-testid="api-bento-label-input"
              value={keyLabelDraft}
              onChange={(e) => setKeyLabelDraft(e.target.value)}
              placeholder={t("settings.apiKeyLabelPlaceholder", "Tên gợi nhớ tùy chọn (vd: Work, Personal)")}
              className="cowok-input"
              style={{ ...INPUT_STYLE, fontFamily: "var(--font-sans)" }}
            />
          )}
          <input
            type={isByos ? "text" : inputType}
            data-testid={`api-key-input-${p.meta.id}`}
            value={p.value}
            onChange={(e) => p.onChangeValue(e.target.value)}
            placeholder={p.meta.placeholder}
            className="cowok-input"
            style={INPUT_STYLE}
          />
          {isByos && (
            <input
              type={inputType}
              value={p.byosToken}
              onChange={(e) => p.onChangeByosToken(e.target.value)}
              placeholder={t("settings.bearerPlaceholder", "Bearer token (chỉ giữ trong phiên)")}
              className="cowok-input"
              style={INPUT_STYLE}
            />
          )}
        </div>
      )}

      {p.cooldown?.inCooldown && <CooldownBanner providerId={p.meta.id} retryAfterSecs={p.cooldown.retryAfterSecs} />}
      {p.verifyState && p.verifyState.status !== "idle" && (
        <div style={{ fontSize: "10.5px", color: resolveVerifyColor(p.verifyState.status) }}>{verifyMsg}</div>
      )}
    </div>
  );
};

const ApiBentoHeaderButton: React.FC<{
  expanded: boolean;
  connectedCount: number;
  coolingCount: number;
  onToggle: () => void;
}> = ({ expanded, connectedCount, coolingCount, onToggle }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <button
      type="button"
      data-testid="toggle-api-bento-btn"
      onClick={onToggle}
      style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", textAlign: "left", width: "100%" }}
    >
      <div>
        <div style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: "6px" }}>
          <span>{t("settings.apiBentoTitle", "2. Kết nối Khóa API nhà cung cấp")}</span>
          {coolingCount > 0 && (
            <span data-testid="byok-cooling-summary-badge" style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)" }}>
              {formatNumber(coolingCount)} {t("settings.cooldown429Short", "Tạm nghỉ 429")}
            </span>
          )}
        </div>
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)", marginTop: "2px" }}>
          {t("settings.apiProvidersList", "Gemini · Claude · OpenAI · OpenRouter · DeepSeek · Máy chủ riêng/Ollama")}
          {connectedCount > 0 ? ` (${formatNumber(connectedCount)} ${t("settings.configuredShort", "đã nhập")})` : ""}
        </div>
      </div>
      <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--action-primary)", whiteSpace: "nowrap" }}>
        {expanded ? `${t("settings.collapseBento", "Thu gọn")} ▲` : `${t("settings.connectApiBtn", "Kết nối API")} ▼`}
      </span>
    </button>
  );
};

function readBentoProviderValue(p: SettingsApiBentoPanelProps, id: ApiBentoProviderId): string {
  return id === "byos" ? p.byosEndpoint : p.ephemeralApiKeys[id] ?? "";
}

function writeBentoProviderValue(p: SettingsApiBentoPanelProps, id: ApiBentoProviderId, val: string): void {
  if (id === "byos") {
    p.onByosEndpointChange(val);
    return;
  }
  p.onEphemeralKeyChange(id, val);
}

const CrossProviderFailoverFooter: React.FC<{
  allowCrossProviderFailover?: boolean;
  onToggleCrossProviderFailover?: (allow: boolean) => void;
}> = ({ allowCrossProviderFailover, onToggleCrossProviderFailover }) => {
  const { t } = useTranslation();
  return (
    <SemanticCheckbox
      checked={Boolean(allowCrossProviderFailover)}
      disabled={!onToggleCrossProviderFailover}
      testId="byok-cross-provider-failover-toggle"
      label={t(
        "settings.crossProviderFailoverOptIn",
        "Tự chuyển sang nhà cung cấp khác nếu bị giới hạn tốc độ"
      )}
      labelStyle={{ fontSize: "10.5px" }}
      onChange={(checked) => onToggleCrossProviderFailover?.(checked)}
    />
  );
};

export const SettingsApiBentoPanel: React.FC<SettingsApiBentoPanelProps> = (p) => {
  const savedKeys = p.savedVaultKeys ?? [];
  const keysByProvider = useMemo(() => {
    const grouped = new Map<ApiBentoProviderId, VaultKeyDto[]>();
    for (const k of savedKeys) {
      const norm = normalizeBentoKeyProvider(k.providerId);
      if (API_PROVIDER_CATALOG.some((m) => m.id === norm)) {
        const pid = norm as ApiBentoProviderId;
        const list = grouped.get(pid) ?? [];
        list.push(k);
        grouped.set(pid, list);
      }
    }
    return grouped;
  }, [savedKeys]);

  const hasPresetByos = Boolean(p.byosEndpoint.trim()) || keysByProvider.size > 0;
  const [expanded, setExpanded] = useState<boolean>(hasPresetByos);
  const autoExpandedRef = React.useRef<boolean>(hasPresetByos);
  const firstSavedProvider = API_PROVIDER_CATALOG.find((m) => (keysByProvider.get(m.id)?.length ?? 0) > 0)?.id;
  const [activeId, setActiveId] = useState<ApiBentoProviderId>(
    p.byosEndpoint.trim() ? "byos" : firstSavedProvider ?? "gemini"
  );

  useEffect(() => {
    if (!autoExpandedRef.current && hasPresetByos) {
      autoExpandedRef.current = true;
      setExpanded(true);
      if (!p.byosEndpoint.trim() && firstSavedProvider) {
        setActiveId(firstSavedProvider);
      }
    }
  }, [hasPresetByos, p.byosEndpoint, firstSavedProvider]);
  const liveCooldowns = useLiveByokCooldowns(p.byokCooldowns, expanded);
  const cooldownMap = new Map(liveCooldowns.map((c) => [normalizeBentoKeyProvider(c.providerId), c]));
  const coolingCount = liveCooldowns.filter((c) => c.inCooldown).length;
  const connectedCount = API_PROVIDER_CATALOG.filter((m) => {
    const list = keysByProvider.get(m.id) ?? [];
    if (list.some(isSavedKeyActive)) return true;
    return Boolean(readBentoProviderValue(p, m.id).trim()) || p.verifyStates[m.id]?.status === "success" || Boolean(cooldownMap.get(m.id)?.configured);
  }).length;
  const activeMeta = API_PROVIDER_CATALOG.find((m) => m.id === activeId) ?? API_PROVIDER_CATALOG[0];
  const activeVal = readBentoProviderValue(p, activeMeta.id);
  const activeProviderKeys = keysByProvider.get(activeMeta.id) ?? [];

  return (
    <div data-testid="api-bento-panel" style={{ padding: "10px 12px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: "8px" }}>
      <ApiBentoHeaderButton expanded={expanded} connectedCount={connectedCount} coolingCount={coolingCount} onToggle={() => setExpanded((v) => !v)} />
      {expanded && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "2px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "6px" }}>
            {API_PROVIDER_CATALOG.map((meta) => {
              const list = keysByProvider.get(meta.id) ?? [];
              const hasActiveSaved = list.some(isSavedKeyActive);
              return (
                <ApiProviderGridTile
                  key={meta.id}
                  meta={meta}
                  selected={activeId === meta.id}
                  providerKeys={list}
                  configured={hasActiveSaved || Boolean(readBentoProviderValue(p, meta.id).trim()) || Boolean(cooldownMap.get(meta.id)?.configured)}
                  verified={hasActiveSaved || p.verifyStates[meta.id]?.status === "success"}
                  cooldown={cooldownMap.get(meta.id)}
                  onClick={() => setActiveId(meta.id)}
                />
              );
            })}
          </div>
          <ApiProviderCredentialEditor
            meta={activeMeta}
            providerKeys={activeProviderKeys}
            busyVaultKeyId={p.busyVaultKeyId}
            value={activeVal}
            byosToken={p.ephemeralApiKeys.byosToken}
            showKeys={p.showKeys}
            verifyState={p.verifyStates[activeMeta.id]}
            cooldown={cooldownMap.get(activeMeta.id)}
            onChangeValue={(v) => writeBentoProviderValue(p, activeMeta.id, v)}
            onChangeByosToken={(v) => p.onEphemeralKeyChange("byosToken", v)}
            onToggleShowKeys={p.onToggleShowKeys}
            onVerify={async (keyLabel) => {
              const ok = await p.onVerifyProvider(
                activeMeta.id,
                activeVal,
                activeMeta.id === "byos" ? p.ephemeralApiKeys.byosToken : undefined,
                keyLabel
              );
              if (ok) {
                writeBentoProviderValue(p, activeMeta.id, "");
                if (activeMeta.id === "byos") p.onEphemeralKeyChange("byosToken", "");
              }
              return Boolean(ok);
            }}
            onToggleVaultKey={p.onToggleVaultKey}
            onSwitchVaultKey={p.onSwitchVaultKey}
            onDeleteVaultKey={p.onDeleteVaultKey}
          />
          <CrossProviderFailoverFooter allowCrossProviderFailover={p.allowCrossProviderFailover} onToggleCrossProviderFailover={p.onToggleCrossProviderFailover} />
        </div>
      )}
    </div>
  );
};
