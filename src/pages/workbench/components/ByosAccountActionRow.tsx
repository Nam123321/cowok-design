// @story 16.2
// @implements Shared BYOS Account Status & Action Row (Single-Line Layout: Status Dot + Name + Pills + Switch/Edit/Disconnect)
import React, { useState } from "react";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosAccountDto } from "@/lib/validations/decision";
import { ProviderActionIconButton } from "./ProviderActionIconButton";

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
  identityMismatchWarning?: string | null;
  testIdPrefix?: string;
  switchBtnTestId?: string;
  onSwitch?: (acc: ByosAccountDto) => void | Promise<void>;
  onRename?: (accountId: string, accountLabel: string) => void | Promise<void>;
  onDisconnect?: (accountId: string) => void | Promise<void>;
}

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

function resolveStatusDotColor(account: ByosAccountDto, hasMismatch: boolean): string {
  if (account.authMethod === "cli_oauth_pending" || hasMismatch) return "var(--state-warning)";
  if (account.isActive) return "var(--state-success)";
  return "var(--text-muted)";
}

const AccountStatusPills: React.FC<{ account: ByosAccountDto; hasMismatch: boolean }> = ({ account, hasMismatch }) => {
  const { t } = useTranslation();
  const isAuthConnected = account.authMethod !== "cli_oauth_pending" && !hasMismatch;
  const isCooling = Boolean(account.cooldownUntil && account.cooldownUntil > Date.now());
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
      <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_MEDIUM, padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: isAuthConnected ? "var(--state-success-soft)" : "var(--state-warning-soft)", color: isAuthConnected ? "var(--state-success)" : "var(--state-warning)" }}>
        {hasMismatch
          ? t("byos.mismatchStatusBadge", "Lệch phiên")
          : isAuthConnected
            ? t("byos.connectedStatusBadge", "Đã kết nối")
            : t("byos.pendingSignInBadge", "Cần đăng nhập")}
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
      <ProviderActionIconButton
        icon="check"
        variant="confirmPrimary"
        tooltip={t("byos.saveBtn", "Lưu")}
        disabled={busy || !draft.trim()}
        testId={`${prefix}-save-${accountId}`}
        onClick={() => onSave(draft.trim())}
      />
      <ProviderActionIconButton
        icon="close"
        variant="neutral"
        tooltip={t("byos.cancelBtn", "Hủy")}
        testId={`${prefix}-cancel-${accountId}`}
        onClick={onCancel}
      />
    </div>
  );
};

const AccountRowView: React.FC<{
  account: ByosAccountDto;
  showProviderLogo: boolean;
  canSwitch: boolean;
  busy: boolean;
  identityMismatchWarning?: string | null;
  prefix: string;
  switchBtnTestId?: string;
  confirmingDisconnect: boolean;
  onSwitch?: () => void;
  onStartEdit?: () => void;
  onRequestDisconnect?: () => void;
  onConfirmDisconnect?: () => void;
  onCancelDisconnect?: () => void;
}> = ({
  account,
  showProviderLogo,
  canSwitch,
  busy,
  identityMismatchWarning,
  prefix,
  switchBtnTestId,
  confirmingDisconnect,
  onSwitch,
  onStartEdit,
  onRequestDisconnect,
  onConfirmDisconnect,
  onCancelDisconnect,
}) => {
  const { t } = useTranslation();
  const hasMismatch = Boolean(identityMismatchWarning);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0, flex: "1 1 220px", flexWrap: "wrap" }}>
        <span aria-hidden="true" style={{ width: `${STATUS_DOT_SIZE}px`, height: `${STATUS_DOT_SIZE}px`, borderRadius: "var(--radius-pill)", backgroundColor: resolveStatusDotColor(account, hasMismatch), flexShrink: 0 }} />
        {showProviderLogo && <LlmProviderLogo provider={account.providerId} size={LOGO_SIZE} />}
        <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{account.accountLabel}</span>
        {account.profileKey && account.profileKey !== "default" && (
          <code style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>{account.profileKey}</code>
        )}
        <AccountStatusPills account={account} hasMismatch={hasMismatch} />
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
        {canSwitch && (
          <ProviderActionIconButton
            icon="switch"
            variant="primary"
            tooltip={t("byos.switchBtnTooltip", "Chuyển sang dùng tài khoản này")}
            disabled={busy}
            testId={switchBtnTestId || `${prefix}-switch-${account.id}`}
            onClick={onSwitch}
          />
        )}
        {onStartEdit && !confirmingDisconnect && (
          <ProviderActionIconButton
            icon="edit"
            variant="neutral"
            tooltip={t("byos.editBtnTooltip", "Đổi tên tài khoản")}
            disabled={busy}
            testId={`${prefix}-edit-${account.id}`}
            onClick={onStartEdit}
          />
        )}
        {onRequestDisconnect && !confirmingDisconnect && (
          <ProviderActionIconButton
            icon="trash"
            variant="danger"
            tooltip={t("byos.disconnectBtnTooltip", "Ngắt kết nối tài khoản")}
            disabled={busy}
            testId={`${prefix}-disconnect-${account.id}`}
            onClick={onRequestDisconnect}
          />
        )}
        {confirmingDisconnect && (
          <span data-testid={`${prefix}-disconnect-confirm-bar-${account.id}`} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <ProviderActionIconButton
              icon="check"
              variant="confirmDanger"
              tooltip={t("byos.confirmDisconnectTooltip", "Xác nhận ngắt kết nối")}
              disabled={busy}
              testId={`${prefix}-disconnect-confirm-${account.id}`}
              onClick={onConfirmDisconnect}
            />
            <ProviderActionIconButton
              icon="close"
              variant="neutral"
              tooltip={t("common.cancel", "Hủy")}
              onClick={onCancelDisconnect}
            />
          </span>
        )}
      </div>
    </div>
    {identityMismatchWarning && (
      <div
        role="alert"
        data-testid={`${prefix}-mismatch-warning-${account.id}`}
        style={{ fontSize: "10px", color: "var(--state-warning)", lineHeight: 1.4, overflowWrap: "anywhere" }}
      >
        {identityMismatchWarning}
      </div>
    )}
    </div>
  );
};

export const ByosAccountActionRow: React.FC<ByosAccountActionRowProps> = ({
  account,
  sameProviderCount,
  showProviderLogo = false,
  variant = "card",
  busy = false,
  identityMismatchWarning,
  testIdPrefix = "byos-account",
  switchBtnTestId,
  onSwitch,
  onRename,
  onDisconnect,
}) => {
  const [editing, setEditing] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  // Allow manually re-activating even a single remaining Standby account after deleting the previous Active slot.
  const canSwitch = !account.isActive && Boolean(onSwitch);
  const hasMismatch = Boolean(identityMismatchWarning);
  const borderColor = hasMismatch
    ? "var(--state-warning)"
    : account.isActive
      ? "var(--state-success)"
      : "var(--border-subtle)";
  const containerStyle: React.CSSProperties = variant === "inline"
    ? { padding: "7px 12px", backgroundColor: "transparent" }
    : { padding: "7px 9px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: `1px solid ${borderColor}` };

  return (
    <div data-testid={`${testIdPrefix}-row-${account.id}`} style={containerStyle}>
      {editing ? (
        <InlineRenameForm initialLabel={account.accountLabel} busy={busy} prefix={testIdPrefix} accountId={account.id} onSave={async (val) => { await onRename?.(account.id, val); setEditing(false); }} onCancel={() => setEditing(false)} />
      ) : (
        <AccountRowView
          account={account}
          showProviderLogo={showProviderLogo}
          canSwitch={canSwitch}
          busy={busy}
          identityMismatchWarning={identityMismatchWarning}
          prefix={testIdPrefix}
          switchBtnTestId={switchBtnTestId}
          confirmingDisconnect={confirmingDisconnect}
          onSwitch={onSwitch ? () => void onSwitch(account) : undefined}
          onStartEdit={onRename ? () => setEditing(true) : undefined}
          onRequestDisconnect={onDisconnect ? () => setConfirmingDisconnect(true) : undefined}
          onConfirmDisconnect={onDisconnect ? () => { setConfirmingDisconnect(false); void onDisconnect(account.id); } : undefined}
          onCancelDisconnect={() => setConfirmingDisconnect(false)}
        />
      )}
    </div>
  );
};
