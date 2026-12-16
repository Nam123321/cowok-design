// @story 04.6, 16.2
// @implements AC-01, AC-02 (Decomposed Decision Engine Sub-Panels: Header, Mode Selector, Input Key & Setup Guide)
import React, { useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useTranslation } from "@/hooks/useTranslation";
import { openExternalUrl } from "@/lib/open-external-url";
import type { DecisionActiveStatus, DecisionModelId } from "@/lib/validations/decision";
import type { VaultKeyDto } from "@/lib/validations/workbench-settings";
import {
  ProviderActionIconButton,
  SemanticToggleSwitch,
} from "@/pages/workbench/components/ProviderActionIconButton";

export type SetupTab = "input_key" | "setup_guide";
export type SelectedDecisionOption = "local_only" | DecisionModelId;

const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const RELAXED_LINE_HEIGHT = 1.45;
const ICON_SHIELD_SIZE = 14;
const PROVIDER_LOGO_SIZE = 16;

export interface StatusBadgeStyle {
  label: string;
  bg: string;
  fg: string;
  border: string;
}

const LINK_BTN_STYLE: React.CSSProperties = {
  minHeight: "30px",
  padding: "4px 10px",
  fontSize: "11px",
  fontWeight: WEIGHT_SEMIBOLD,
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-subtle)",
  color: "var(--action-primary)",
  textDecoration: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
};

const TAB_CONTAINER_STYLE: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "4px",
  padding: "3px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-subtle)",
};

const TAB_BODY_STYLE: React.CSSProperties = {
  padding: "12px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};

const INPUT_STYLE: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: "34px",
  padding: "0 10px",
  fontSize: "11px",
  fontFamily: "var(--font-mono)",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
};

function computeEffectiveStatus(
  status: DecisionActiveStatus | undefined,
  localOnly: boolean,
  hasKey: boolean
): DecisionActiveStatus {
  if (status) return status;
  if (localOnly) return "local_only_offline";
  return hasKey ? "active" : "not_configured";
}

export function resolveDecisionStatusBadge(
  status: DecisionActiveStatus | undefined,
  localOnly: boolean,
  hasKey: boolean,
  t: (k: string, f: string) => string
): StatusBadgeStyle {
  const effective = computeEffectiveStatus(status, localOnly, hasKey);
  if (effective === "active") {
    return { label: t("decision.statusActive", "Đang hoạt động"), bg: "var(--state-success-soft)", fg: "var(--state-success)", border: "var(--state-success)" };
  }
  if (effective === "local_only_offline") {
    return { label: t("decision.statusLocalOnly", "Chỉ cục bộ (Offline)"), bg: "var(--bg-subtle)", fg: "var(--text-secondary)", border: "var(--border-default)" };
  }
  if (effective === "auth_error" || effective === "cooldown_429") {
    return { label: t("decision.statusAuthOr429", "Lỗi xác thực / Giới hạn 429"), bg: "var(--state-danger-soft, var(--bg-subtle))", fg: "var(--state-danger)", border: "var(--state-danger)" };
  }
  return { label: t("decision.statusNotConfigured", "Chưa cấu hình"), bg: "var(--state-warning-soft)", fg: "var(--state-warning)", border: "var(--state-warning)" };
}

function buildOptionBtnStyle(selected: boolean): React.CSSProperties {
  return {
    padding: "8px 10px",
    borderRadius: "var(--radius-xs)",
    border: selected ? "1.5px solid var(--action-primary)" : "1px solid var(--border-default)",
    backgroundColor: selected ? "var(--bg-selected)" : "var(--bg-workspace)",
    textAlign: "left",
    cursor: "pointer",
  };
}

function buildTabBtnStyle(active: boolean): React.CSSProperties {
  return {
    padding: "7px 12px",
    fontSize: "11px",
    fontWeight: active ? WEIGHT_SEMIBOLD : WEIGHT_MEDIUM,
    color: active ? "var(--text-primary)" : "var(--text-secondary)",
    backgroundColor: active ? "var(--bg-surface)" : "transparent",
    border: active ? "1px solid var(--border-default)" : "1px solid transparent",
    borderRadius: "calc(var(--radius-sm) - 2px)",
    boxShadow: active ? "var(--shadow-sm)" : "none",
    cursor: "pointer",
  };
}

export const DecisionStatusHeader: React.FC<{ badge: StatusBadgeStyle }> = ({ badge }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <BrandIcon name="shield" size={ICON_SHIELD_SIZE} color="var(--action-primary)" />
        <span style={{ fontSize: "12.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {t("decision.groupTitle", "3. Bộ trọng tài AI (Decision Engine)")}
        </span>
      </div>
      <span
        data-testid="decision-engine-status-pill"
        style={{
          fontSize: "10.5px",
          fontWeight: WEIGHT_SEMIBOLD,
          padding: "2px 8px",
          borderRadius: "var(--radius-pill)",
          backgroundColor: badge.bg,
          color: badge.fg,
          border: `1px solid ${badge.border}`,
        }}
      >
        {badge.label}
      </span>
    </div>
  );
};

export const DecisionRoleExplainer: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="decision-engine-role-explainer"
      style={{
        padding: "8px 10px",
        borderRadius: "var(--radius-xs)",
        backgroundColor: "var(--bg-subtle)",
        border: "1px solid var(--border-subtle)",
        fontSize: "11px",
        color: "var(--text-secondary)",
        lineHeight: RELAXED_LINE_HEIGHT,
      }}
    >
      <strong style={{ color: "var(--text-primary)" }}>
        {t("decision.explainerHeading", "Bộ trọng tài AI làm gì? ")}
      </strong>
      {t(
        "decision.explainerBody",
        "Đây là bộ trọng tài giúp chọn đúng kỹ năng theo ngữ cảnh, chấm điểm phương án khi so sánh bám sát yêu cầu và ngăn Agent đi chệch hướng. Mặc định chạy chỉ cục bộ (0 byte ra ngoài); bạn có thể kích hoạt TypeSafe JEV hoặc Google Decision Engine."
      )}
    </div>
  );
};

interface ModeOptionButtonProps {
  testId: string;
  selected: boolean;
  onClick: () => void;
  title: React.ReactNode;
  subtitle: string;
  availabilityLabel: string;
  availabilityReady: boolean;
}

const ModeOptionButton: React.FC<ModeOptionButtonProps> = ({
  testId,
  selected,
  onClick,
  title,
  subtitle,
  availabilityLabel,
  availabilityReady,
}) => (
  <button type="button" data-testid={testId} onClick={onClick} style={buildOptionBtnStyle(selected)}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>{title}</span>
      <span
        data-testid={`${testId}-availability`}
        style={{
          fontSize: "9.5px",
          fontWeight: WEIGHT_SEMIBOLD,
          padding: "1px 6px",
          borderRadius: "var(--radius-pill)",
          backgroundColor: availabilityReady ? "var(--state-success-soft)" : "var(--bg-subtle)",
          color: availabilityReady ? "var(--state-success)" : "var(--text-muted)",
          border: `1px solid ${availabilityReady ? "var(--state-success)" : "var(--border-subtle)"}`,
          whiteSpace: "nowrap",
          flexShrink: 0,
        }}
      >
        {availabilityLabel}
      </span>
    </div>
    <div style={{ fontSize: "10px", color: "var(--text-muted)", marginTop: "3px" }}>{subtitle}</div>
  </button>
);

export interface DecisionModeSelectorProps {
  compact: boolean;
  selectedOption: SelectedDecisionOption;
  typesafeAvailable?: boolean;
  googleAvailable?: boolean;
  onChooseLocalOnly: () => void;
  onChooseModel: (model: DecisionModelId) => void;
}

export const DecisionModeSelector: React.FC<DecisionModeSelectorProps> = ({
  compact,
  selectedOption,
  typesafeAvailable = false,
  googleAvailable = false,
  onChooseLocalOnly,
  onChooseModel,
}) => {
  const { t } = useTranslation();
  const readyLabel = t("decision.optionReady", "Sẵn sàng");
  const needKeyLabel = t("decision.optionNeedKey", "Cần khóa API");
  return (
    <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: "8px" }}>
      <ModeOptionButton
        testId="decision-mode-local-only-btn"
        selected={selectedOption === "local_only"}
        onClick={onChooseLocalOnly}
        title={<span>{t("decision.localOnlyOption", "Chỉ cục bộ (Offline)")}</span>}
        subtitle={t("decision.localOnlyOptionDesc", "Miễn phí · 0 kết nối ngoài")}
        availabilityLabel={readyLabel}
        availabilityReady={true}
      />
      <ModeOptionButton
        testId="decision-model-typesafe-btn"
        selected={selectedOption === "typesafe_jev"}
        onClick={() => onChooseModel("typesafe_jev")}
        title={<><LlmProviderLogo provider="typesafe" size={PROVIDER_LOGO_SIZE} /><span>TypeSafe JEV</span></>}
        subtitle={t("decision.typesafeOptionTag", "Chấm điểm chuẩn xác · TypeSafe JEV")}
        availabilityLabel={typesafeAvailable ? readyLabel : needKeyLabel}
        availabilityReady={typesafeAvailable}
      />
      <ModeOptionButton
        testId="decision-model-google-btn"
        selected={selectedOption === "gemini_decision_1"}
        onClick={() => onChooseModel("gemini_decision_1")}
        title={<><LlmProviderLogo provider="google" size={PROVIDER_LOGO_SIZE} /><span>Google Decision Engine</span></>}
        subtitle={t("decision.googleOptionTag", "Google AI Studio · gemini-decision-1")}
        availabilityLabel={googleAvailable ? readyLabel : needKeyLabel}
        availabilityReady={googleAvailable}
      />
    </div>
  );
};

export const DecisionLocalOnlyPanel: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="decision-engine-local-only-panel"
      style={{
        padding: "10px 12px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
        display: "flex",
        flexDirection: "column",
        gap: "4px",
        fontSize: "11px",
        color: "var(--text-secondary)",
        lineHeight: RELAXED_LINE_HEIGHT,
      }}
    >
      <div style={{ fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
        {t("decision.localOnlyPanelTitle", "Đang chạy hoàn toàn cục bộ")}
      </div>
      <div>
        {t(
          "decision.localOnlyPanelBody",
          "Không gửi dữ liệu ra ngoài và không cần khóa API. Nhấn chọn TypeSafe JEV hoặc Google Decision Engine ở trên để nhập khóa và xem hướng dẫn thiết lập."
        )}
      </div>
    </div>
  );
};

export interface DecisionKeySetupPanelProps {
  selectedOption: DecisionModelId;
  savedKeys?: VaultKeyDto[];
  busyKeyId?: string | null;
  hasConfiguredKey: boolean;
  maskedKeyHint: string | null;
  apiKeyInput: string;
  onApiKeyInputChange: (val: string) => void;
  isSaving: boolean;
  isRevoking: boolean;
  onToggleVaultKey?: (key: VaultKeyDto, enabled: boolean) => void;
  onSaveAndVerifyKey: () => void;
  onRevokeKey: (keyId?: string) => void;
  probeMessage: { ok: boolean; text: string } | null;
}

function isDecisionKeyActive(k: VaultKeyDto): boolean {
  if (typeof k.enabled === "boolean") return k.enabled;
  const st = k.status.trim().toLowerCase();
  return st !== "inactive" && st !== "disabled" && st !== "unconfigured";
}

const DecisionSavedKeyRow: React.FC<{
  title: string;
  keyHint: string;
  vaultMode: string;
  active: boolean;
  busy: boolean;
  onToggle?: (nextEnabled: boolean) => void;
  onRevoke: () => void;
}> = ({ title, keyHint, vaultMode, active, busy, onToggle, onRevoke }) => {
  const { t } = useTranslation();
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);

  return (
    <div
      data-testid="decision-engine-saved-key-row"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        padding: "7px 9px",
        borderRadius: "var(--radius-xs)",
        border: active ? "1px solid var(--state-success)" : "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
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
            <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{title}</span>
            <span
              data-testid="decision-engine-key-status-pill"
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
            {keyHint} · {vaultMode}
          </div>
        </div>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
        {onToggle && (
          <SemanticToggleSwitch
            checked={active}
            tooltip={active ? t("settings.disableKeyBtn", "Tạm tắt") : t("settings.enableKeyBtn", "Kích hoạt")}
            ariaLabel={`${active ? t("settings.disableKeyBtn", "Tạm tắt") : t("settings.enableKeyBtn", "Kích hoạt")} ${title}`}
            disabled={busy}
            testId="decision-engine-key-toggle"
            onClick={() => onToggle(!active)}
          />
        )}
        {!confirmingRevoke ? (
          <ProviderActionIconButton
            icon="trash"
            variant="danger"
            tooltip={t("decision.revokeKeyBtn", "Đổi / Thu hồi khóa")}
            disabled={busy}
            testId="decision-engine-revoke-key-btn"
            onClick={() => setConfirmingRevoke(true)}
          />
        ) : (
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <ProviderActionIconButton
              icon="check"
              variant="confirmDanger"
              tooltip={t("decision.confirmRevokeTooltip", "Xác nhận thu hồi khóa")}
              disabled={busy}
              testId="decision-engine-revoke-confirm-btn"
              onClick={() => {
                setConfirmingRevoke(false);
                onRevoke();
              }}
            />
            <ProviderActionIconButton
              icon="close"
              variant="neutral"
              tooltip={t("common.cancel", "Hủy")}
              onClick={() => setConfirmingRevoke(false)}
            />
          </span>
        )}
      </div>
    </div>
  );
};

const KeyInputActionRow: React.FC<{
  isGoogle: boolean;
  apiKeyInput: string;
  onApiKeyInputChange: (val: string) => void;
  isSaving: boolean;
  onSaveAndVerifyKey: () => void;
}> = ({ isGoogle, apiKeyInput, onApiKeyInputChange, isSaving, onSaveAndVerifyKey }) => {
  const { t } = useTranslation();
  const [showKey, setShowKey] = useState(false);
  const saveDisabled = isSaving || !apiKeyInput.trim();
  const verifyTooltip = isSaving
    ? t("onboarding.verifying", "Đang kiểm tra...")
    : t("decision.verifyAndSaveBtn", "Kiểm tra & Lưu");
  return (
    <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
      <input
        type={showKey ? "text" : "password"}
        data-testid="decision-engine-api-key-input"
        value={apiKeyInput}
        onChange={(e) => onApiKeyInputChange(e.target.value)}
        placeholder={isGoogle ? "AIzaSy..." : "jev_live_..."}
        style={INPUT_STYLE}
      />
      <ProviderActionIconButton
        icon={showKey ? "eye-off" : "eye"}
        variant="neutral"
        size={34}
        iconSize={14}
        tooltip={showKey ? t("settings.hideKeys", "Ẩn khóa") : t("settings.showKeys", "Hiện khóa")}
        onClick={() => setShowKey((v) => !v)}
      />
      <ProviderActionIconButton
        icon="play"
        variant="confirmPrimary"
        size={34}
        iconSize={14}
        disabled={saveDisabled}
        tooltip={verifyTooltip}
        testId="decision-engine-save-key-btn"
        onClick={onSaveAndVerifyKey}
      />
    </div>
  );
};

export const DecisionKeySetupPanel: React.FC<DecisionKeySetupPanelProps> = (props) => {
  const { t } = useTranslation();
  const isGoogle = props.selectedOption === "gemini_decision_1";
  const engineTitle = isGoogle ? "Google Decision Engine" : "TypeSafe JEV";
  const savedKeys = props.savedKeys ?? [];
  const hasSavedList = savedKeys.length > 0;
  return (
    <div style={TAB_BODY_STYLE}>
      {hasSavedList ? (
        savedKeys.map((k) => (
          <DecisionSavedKeyRow
            key={k.id}
            title={engineTitle}
            keyHint={k.keyHint}
            vaultMode={k.vaultMode}
            active={isDecisionKeyActive(k)}
            busy={props.isRevoking || props.busyKeyId === k.id}
            onToggle={props.onToggleVaultKey ? (next) => props.onToggleVaultKey?.(k, next) : undefined}
            onRevoke={() => props.onRevokeKey(k.id)}
          />
        ))
      ) : props.hasConfiguredKey && props.maskedKeyHint ? (
        <DecisionSavedKeyRow
          title={engineTitle}
          keyHint={props.maskedKeyHint}
          vaultMode="vault_0600"
          active
          busy={props.isRevoking}
          onRevoke={() => props.onRevokeKey()}
        />
      ) : (
        <div style={{ fontSize: "10.5px", color: "var(--text-secondary)" }}>
          {engineTitle} · {t("decision.vaultAesLabel", "Mã hóa cục bộ AES-256-GCM")}
        </div>
      )}
      <KeyInputActionRow
        isGoogle={isGoogle}
        apiKeyInput={props.apiKeyInput}
        onApiKeyInputChange={props.onApiKeyInputChange}
        isSaving={props.isSaving}
        onSaveAndVerifyKey={props.onSaveAndVerifyKey}
      />
      {props.probeMessage && (
        <div data-testid="decision-engine-probe-status" style={{ fontSize: "10.5px", color: props.probeMessage.ok ? "var(--state-success)" : "var(--state-danger)" }}>
          {props.probeMessage.text}
        </div>
      )}
    </div>
  );
};

export interface DecisionSetupGuidePanelProps {
  selectedOption: DecisionModelId;
  officialUrl: string;
  onSelectProviderHint?: (provider: "google_ai_studio" | "typesafe_jev") => void;
}

export const DecisionSetupGuidePanel: React.FC<DecisionSetupGuidePanelProps> = ({
  selectedOption,
  officialUrl,
  onSelectProviderHint,
}) => {
  const { t } = useTranslation();
  const isGoogle = selectedOption === "gemini_decision_1";
  return (
    <div style={{ ...TAB_BODY_STYLE, fontSize: "11px", color: "var(--text-secondary)", lineHeight: RELAXED_LINE_HEIGHT }}>
      <ol style={{ margin: 0, paddingLeft: "18px", display: "flex", flexDirection: "column", gap: "4px" }}>
        <li>
          {isGoogle
            ? t("decision.guideGoogleStep1", "Mở Google AI Studio bên dưới và đăng nhập tài khoản Google.")
            : t("decision.guideTypesafeStep1", "Mở TypeSafe Console bên dưới và tạo không gian làm việc JEV.")}
        </li>
        <li>{t("decision.guideStep2", "Nhấn Tạo khóa API mới và sao chép khóa bí mật vừa sinh.")}</li>
        <li>{t("decision.guideStep3", "Quay lại tab Nhập khóa API, dán khóa và bấm Kiểm tra & Lưu để mã hóa an toàn.")}</li>
        <li>{t("decision.guideStep4", "Bất cứ lúc nào muốn chạy hoàn toàn trên máy, nhấn chọn lại Chỉ cục bộ (Offline).")}</li>
      </ol>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        <a
          href={officialUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid={`decision-open-console-${isGoogle ? "google" : "typesafe"}`}
          onClick={(e) => {
            e.preventDefault();
            onSelectProviderHint?.(isGoogle ? "google_ai_studio" : "typesafe_jev");
            void openExternalUrl(officialUrl);
          }}
          style={LINK_BTN_STYLE}
        >
          {isGoogle
            ? t("decision.openGoogleKeyCta", "Mở Google AI Studio & Lấy khóa API")
            : t("decision.openTypesafeKeyCta", "Mở TypeSafe Console & Lấy khóa API")}{" "}
          ↗
        </a>
      </div>
    </div>
  );
};

const SetupTabBar: React.FC<{ activeTab: SetupTab; onChangeTab: (tab: SetupTab) => void }> = ({
  activeTab,
  onChangeTab,
}) => {
  const { t } = useTranslation();
  return (
    <div role="tablist" style={TAB_CONTAINER_STYLE}>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "input_key"}
        data-testid="decision-engine-tab-input-key"
        onClick={() => onChangeTab("input_key")}
        style={buildTabBtnStyle(activeTab === "input_key")}
      >
        {t("decision.tabInputKey", "Nhập khóa API")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "setup_guide"}
        data-testid="decision-engine-tab-setup-guide"
        onClick={() => onChangeTab("setup_guide")}
        style={buildTabBtnStyle(activeTab === "setup_guide")}
      >
        {t("decision.tabSetupGuide", "Hướng dẫn thiết lập")}
      </button>
    </div>
  );
};

export interface DecisionTwoTabSetupPanelProps extends DecisionKeySetupPanelProps {
  activeTab: SetupTab;
  onChangeTab: (tab: SetupTab) => void;
  enterpriseLocalOnlyLock: boolean;
  officialUrl: string;
  onSelectProviderHint?: (provider: "google_ai_studio" | "typesafe_jev") => void;
}

export const DecisionTwoTabSetupPanel: React.FC<DecisionTwoTabSetupPanelProps> = (props) => {
  const { t } = useTranslation();
  const { activeTab, onChangeTab, enterpriseLocalOnlyLock, selectedOption, officialUrl, onSelectProviderHint } = props;
  const isGoogle = selectedOption === "gemini_decision_1";
  return (
    <div
      data-testid="decision-engine-2tab-panel"
      style={{
        padding: "12px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-default)",
        backgroundColor: "var(--bg-workspace)", display: "flex", flexDirection: "column", gap: "10px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap", fontSize: "11.5px" }}>
        <span style={{ fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {isGoogle
            ? t("decision.setupGoogleTitle", "Thiết lập Google Decision Engine (gemini-decision-1)")
            : t("decision.setupTypesafeTitle", "Thiết lập TypeSafe JEV")}
        </span>
        {enterpriseLocalOnlyLock && (
          <span style={{ fontSize: "10px", padding: "2px 8px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-secondary)" }}>
            {t("decision.unlockOnSaveHint", "Kiểm tra & Lưu sẽ tự bật kết nối ngoài")}
          </span>
        )}
      </div>
      <SetupTabBar activeTab={activeTab} onChangeTab={onChangeTab} />
      {activeTab === "input_key" ? (
        <DecisionKeySetupPanel {...props} />
      ) : (
        <DecisionSetupGuidePanel
          selectedOption={selectedOption}
          officialUrl={officialUrl}
          onSelectProviderHint={onSelectProviderHint}
        />
      )}
    </div>
  );
};
