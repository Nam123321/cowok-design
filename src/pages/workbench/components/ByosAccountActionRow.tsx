// @story 16.2
// @implements Shared BYOS Account Status & Action Row (Single-Line Layout: Status Dot + Name + Pills + Switch/Edit/Disconnect)
import React, { useState } from "react";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosAccountDto } from "@/lib/validations/decision";

const LOGO_SIZE = 15;
const STATUS_DOT_SIZE = 6;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;

export interface ByosAccountActionRowProps {
  account: ByosAccountDto;
  sameProviderCount: number;
  showProviderLogo?: boolean;
  variant?: "card" | "inline";
  busy?: boolean;
  testIdPrefix?: string;
  onSwitch?: (acc: ByosAccountDto) => void | Promise<void>;
  onRename?: (accountId: string, accountLabel: string) => void | Promise<void>;
  onDisconnect?: (accountId: string) => void | Promise<void>;
}

const ACTION_BTN_STYLE: React.CSSProperties = {
  height: "23px",
  padding: "0 8px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-primary)",
  fontSize: "10px",
  fontWeight: WEIGHT_SEMIBOLD,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const EDIT_INPUT_STYLE: React.CSSProperties = {
  height: "26px",
  padding: "0 8px",
  fontSize: "11px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--action-primary)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-primary)",
  flex: "1 1 130px",
  minWidth: 0,
  boxSizing: "border-box",
};

function resolveStatusDotColor(account: ByosAccountDto): string {
  if (account.authMethod === "cli_oauth_pending") return "var(--state-warning)";
  if (account.isActive) return "var(--state-success)";
  return "var(--text-muted)";
}

const AccountStatusPills: React.FC<{ account: ByosAccountDto }> = ({ account }) => {
  const { t } = useTranslation();
  const isAuthConnected = account.authMethod !== "cli_oauth_pending";
  const isCooling = Boolean(account.cooldownUntil && account.cooldownUntil > Date.now());
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
      <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_MEDIUM, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: isAuthConnected ? "var(--state-success-soft)" : "var(--state-warning-soft)", color: isAuthConnected ? "var(--state-success)" : "var(--state-warning)" }}>
        {isAuthConnected ? t("byos.connectedStatusBadge", "Đã kết nối") : t("byos.pendingSignInBadge", "Cần đăng nhập")}
      </span>
      <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: account.isActive ? "var(--bg-selected)" : "var(--bg-workspace)", color: account.isActive ? "var(--action-primary)" : "var(--text-secondary)", border: "1px solid var(--border-subtle)" }}>
        {account.isActive ? t("byos.activeShortBadge", "Active") : t("byos.standbyStatusBadge", "Standby")}
      </span>
      {isCooling && <span style={{ fontSize: "9.5px", color: "var(--state-warning)", fontWeight: WEIGHT_MEDIUM }}>{t("byos.cooldown429Badge", "429 Cooldown")}</span>}
    </div>
  );
};

const InlineRenameForm: React.FC<{
  initialLabel: string;
  busy: boolean;
  prefix: string;
  accountId: string;
  onSave: (label: string) => void;
  onCancel: () => void;
}> = ({ initialLabel, busy, prefix, accountId, onSave, onCancel }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(initialLabel);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap", width: "100%" }}>
      <input type="text" data-testid={`${prefix}-rename-input-${accountId}`} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("byos.aliasInputPlaceholder", "Đặt tên gợi nhớ (vd: Work Claude)")} style={EDIT_INPUT_STYLE} />
      <button type="button" data-testid={`${prefix}-save-${accountId}`} disabled={busy || !draft.trim()} onClick={() => onSave(draft.trim())} style={{ ...ACTION_BTN_STYLE, border: "none", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)" }}>
        {t("byos.saveBtn", "Lưu")}
      </button>
      <button type="button" data-testid={`${prefix}-cancel-${accountId}`} onClick={onCancel} style={ACTION_BTN_STYLE}>
        {t("byos.cancelBtn", "Hủy")}
      </button>
    </div>
  );
};

const AccountRowView: React.FC<{
  account: ByosAccountDto;
  showProviderLogo: boolean;
  canSwitch: boolean;
  busy: boolean;
  prefix: string;
  onSwitch?: () => void;
  onStartEdit?: () => void;
  onDisconnect?: () => void;
}> = ({ account, showProviderLogo, canSwitch, busy, prefix, onSwitch, onStartEdit, onDisconnect }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0, flex: "1 1 220px", flexWrap: "wrap" }}>
        <span aria-hidden="true" style={{ width: `${STATUS_DOT_SIZE}px`, height: `${STATUS_DOT_SIZE}px`, borderRadius: "var(--radius-pill)", backgroundColor: resolveStatusDotColor(account), flexShrink: 0 }} />
        {showProviderLogo && <LlmProviderLogo provider={account.providerId} size={LOGO_SIZE} />}
        <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{account.accountLabel}</span>
        {account.profileKey && account.profileKey !== "default" && (
          <code style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>{account.profileKey}</code>
        )}
        <AccountStatusPills account={account} />
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
        {canSwitch && <button type="button" data-testid={`${prefix}-switch-${account.id}`} disabled={busy} onClick={onSwitch} style={{ ...ACTION_BTN_STYLE, borderColor: "var(--action-primary)", color: "var(--action-primary)" }}>{busy ? "..." : t("byos.switchBtn", "Chuyển")}</button>}
        {onStartEdit && <button type="button" data-testid={`${prefix}-edit-${account.id}`} disabled={busy} onClick={onStartEdit} style={ACTION_BTN_STYLE}>{t("byos.editBtn", "Sửa")}</button>}
        {onDisconnect && <button type="button" data-testid={`${prefix}-disconnect-${account.id}`} disabled={busy} onClick={onDisconnect} style={{ ...ACTION_BTN_STYLE, color: "var(--state-danger)" }}>{t("byos.disconnectBtn", "Ngắt")}</button>}
      </div>
    </div>
  );
};

export const ByosAccountActionRow: React.FC<ByosAccountActionRowProps> = ({
  account,
  sameProviderCount,
  showProviderLogo = false,
  variant = "card",
  busy = false,
  testIdPrefix = "byos-account",
  onSwitch,
  onRename,
  onDisconnect,
}) => {
  const [editing, setEditing] = useState(false);
  const canSwitch = sameProviderCount > 1 && !account.isActive && Boolean(onSwitch);
  const containerStyle: React.CSSProperties = variant === "inline"
    ? { padding: "7px 12px", backgroundColor: "transparent" }
    : { padding: "7px 9px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: account.isActive ? "1px solid var(--state-success)" : "1px solid var(--border-subtle)" };

  return (
    <div data-testid={`${testIdPrefix}-row-${account.id}`} style={containerStyle}>
      {editing ? (
        <InlineRenameForm initialLabel={account.accountLabel} busy={busy} prefix={testIdPrefix} accountId={account.id} onSave={async (val) => { await onRename?.(account.id, val); setEditing(false); }} onCancel={() => setEditing(false)} />
      ) : (
        <AccountRowView account={account} showProviderLogo={showProviderLogo} canSwitch={canSwitch} busy={busy} prefix={testIdPrefix} onSwitch={onSwitch ? () => void onSwitch(account) : undefined} onStartEdit={onRename ? () => setEditing(true) : undefined} onDisconnect={onDisconnect ? () => void onDisconnect(account.id) : undefined} />
      )}
    </div>
  );
};
