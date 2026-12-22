// @story 16.2
// @implements Guided 3-State BYOS Lifecycle Panel (Official Native Install, Browser OAuth, Multi-Account Manual Switch)
import React, { useEffect, useState } from "react";
import { apiDecision } from "@/api/decision";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosAccountDto, ByosFlagshipProviderId } from "@/lib/validations/decision";
import type { CliDiagnosticItem, ProviderUsageDto } from "@/lib/validations/workbench-settings";
import { ByosAccountActionRow } from "./ByosAccountActionRow";
import { ByosBrowserAuthSection } from "./ByosBrowserAuthSection";
import type { FlagshipByosMeta, FlagshipUnifiedState } from "./ByosFlagshipProviderCard";
import { ByosInstallSection } from "./ByosInstallSection";
import { ProviderActionIconButton, SemanticToggleSwitch } from "./ProviderActionIconButton";

const PANEL_LOGO_SIZE = 18;
const ICON_PLUS_SIZE = 10;
const WEIGHT_SEMIBOLD = 600;
const FOOTER_LINE_HEIGHT = 1.4;

export interface ByosProviderManagePanelProps {
  meta: FlagshipByosMeta;
  unifiedState: FlagshipUnifiedState;
  detectedTool?: CliDiagnosticItem;
  usageProvider?: ProviderUsageDto;
  accounts: ByosAccountDto[];
  isProviderEnabled?: boolean;
  onToggleProviderEnabled?: () => void;
  probing: boolean;
  onProbeNow: () => void;
  onRefreshAccounts: () => void | Promise<void>;
  onSwitchAccount?: (providerId: ByosAccountDto["providerId"], accountId: string) => void | Promise<void>;
  onRenameAccount?: (accountId: string, accountLabel: string) => void | Promise<void>;
  onDisconnectAccount?: (accountId: string) => void | Promise<void>;
  onOpenAddDrawer?: (providerId: ByosFlagshipProviderId) => void;
  onClose?: () => void;
  externalNotice?: string | null;
}

const CARD_STYLE: React.CSSProperties = {
  padding: "11px 12px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  display: "flex",
  flexDirection: "column",
  gap: "9px",
};

function resolveComplianceHint(providerId: string, t: (k: string, fb: string) => string): string {
  switch (providerId) {
    case "claude":
      return t("byos.complianceClaude", "Mỗi tài khoản Claude Code được tách thư mục cấu hình riêng và chạy qua CLI chính chủ (không trích xuất OAuth token, chỉ 1 tài khoản hoạt động tại một thời điểm).");
    case "codex":
      return t("byos.complianceCodex", "Mỗi hồ sơ Codex CLI lưu phiên đăng nhập tách biệt để giữ ranh giới dữ liệu giữa tài khoản cá nhân và doanh nghiệp, luôn chuyển thủ công.");
    case "agy":
      return t("byos.complianceAgy", "Trên macOS, agy CLI hiện dùng chung macOS Keychain với Antigravity 2.0 nên tại 1 thời điểm chỉ chạy 1 phiên Google OAuth trên cùng user macOS. Muốn tách tài khoản độc lập, hãy dùng Gemini API Key (BYOK Vault).");
    case "github-copilot":
      return t("byos.complianceCopilot", "Chuyển đổi tài khoản GitHub Copilot thực hiện trực tiếp qua GitHub CLI chính chủ, giữ đúng 1 tài khoản đang dùng.");
    case "opencode":
      return t("byos.complianceOpencode", "OpenCode CLI sử dụng hồ sơ & khóa nhà cung cấp cục bộ tại ~/.local/share/opencode/ và ~/.config/opencode/.");
    default:
      return t("byos.complianceOllama", "Ollama chạy hoàn toàn cục bộ trên thiết bị của bạn (không gửi dữ liệu ra ngoài).");
  }
}

const PrimaryLocalCliManageRow: React.FC<{
  meta: FlagshipByosMeta;
  detectedTool?: CliDiagnosticItem;
  enabled: boolean;
  onToggleEnabled?: () => void;
  onOpenAddDrawer?: (providerId: ByosFlagshipProviderId) => void;
}> = ({ meta, detectedTool, enabled, onToggleEnabled, onOpenAddDrawer }) => {
  const { t } = useTranslation();
  const label = detectedTool?.accountLabel?.trim() || detectedTool?.command || meta.title;
  const subParts = [detectedTool?.version, detectedTool?.command].filter((v): v is string => Boolean(v && v.trim()));
  return (
    <div
      data-testid={`byos-primary-account-row-${meta.id}`}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        padding: "7px 9px",
        borderRadius: "var(--radius-xs)",
        backgroundColor: "var(--bg-subtle)",
        border: enabled ? "1px solid var(--state-success)" : "1px solid var(--border-subtle)",
        opacity: enabled ? 1 : 0.6,
        flexWrap: "wrap",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "7px", minWidth: 0, flex: "1 1 200px" }}>
        <span aria-hidden="true" style={{ width: "6px", height: "6px", borderRadius: "var(--radius-pill)", backgroundColor: enabled ? "var(--state-success)" : "var(--text-muted)", flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
            <span style={{ fontSize: "9.5px", padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
              {t("byos.localCliBadge", "CLI cục bộ")}
            </span>
            <span
              data-testid={`byos-primary-status-${meta.id}`}
              style={{
                fontSize: "9.5px",
                fontWeight: WEIGHT_SEMIBOLD,
                padding: "1px 6px",
                borderRadius: "var(--radius-pill)",
                backgroundColor: enabled ? "var(--state-success-soft)" : "var(--bg-workspace)",
                color: enabled ? "var(--state-success)" : "var(--text-muted)",
              }}
            >
              {enabled ? t("settings.keyActiveBadge", "Đang bật") : t("settings.keyInactiveBadge", "Tạm tắt")}
            </span>
          </div>
          {subParts.length > 0 && (
            <div style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", marginTop: "1px" }}>
              {subParts.join(" · ")}
            </div>
          )}
        </div>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
        {onToggleEnabled && (
          <SemanticToggleSwitch
            checked={enabled}
            tooltip={`${enabled ? t("settings.disableKeyBtn", "Tạm tắt") : t("settings.enableKeyBtn", "Kích hoạt")} ${meta.title}`}
            testId={`byos-primary-toggle-${meta.id}`}
            onClick={onToggleEnabled}
          />
        )}
        {meta.id !== "ollama" && onOpenAddDrawer && (
          <ProviderActionIconButton
            icon="plus"
            variant="neutral"
            tooltip={t("byos.manageAccountsTooltip", "Thêm hoặc quản lý tài khoản")}
            testId={`byos-manage-accounts-btn-${meta.id}`}
            onClick={() => onOpenAddDrawer(meta.id)}
          />
        )}
      </div>
    </div>
  );
};

const AccountListSection: React.FC<{
  accounts: ByosAccountDto[];
  busyId: string | null;
  usageProvider?: ProviderUsageDto;
  onSwitch: (acc: ByosAccountDto) => void;
  onRename?: (accountId: string, accountLabel: string) => void | Promise<void>;
  onDisconnect?: (accountId: string) => void | Promise<void>;
}> = ({ accounts, busyId, usageProvider, onSwitch, onRename, onDisconnect }) => {
  if (accounts.length === 0) return null;
  const isMismatch = Boolean(usageProvider?.quotaSource?.includes("identity_mismatch"));
  const noneActive = accounts.every((a) => !a.isActive);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {accounts.map((acc) => {
        const showMismatch = isMismatch && (acc.isActive || (noneActive && acc.profileKey === "default"));
        return (
        <ByosAccountActionRow
          key={acc.id}
          account={acc}
          sameProviderCount={accounts.length}
          busy={busyId === acc.id}
          identityMismatchWarning={showMismatch ? (usageProvider?.note || "IDENTITY_MISMATCH") : null}
          testIdPrefix="byos-account"
          switchBtnTestId={`byos-switch-account-btn-${acc.id}`}
          onSwitch={onSwitch}
          onRename={onRename}
          onDisconnect={onDisconnect}
        />
        );
      })}
    </div>
  );
};

const ManagePanelHeader: React.FC<{
  meta: FlagshipByosMeta;
  probing: boolean;
  onProbeNow: () => void;
  onClose?: () => void;
}> = ({ meta, probing, onProbeNow, onClose }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <LlmProviderLogo provider={meta.logoId} size={PANEL_LOGO_SIZE} />
        <span style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{meta.title}</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <ProviderActionIconButton
          icon="refresh"
          variant="neutral"
          tooltip={probing ? t("settings.testingShort", "Đang kiểm tra...") : t("settings.verifyConnection", "Kiểm tra kết nối")}
          disabled={probing}
          testId={`byos-probe-btn-${meta.id}`}
          onClick={onProbeNow}
        />
        {onClose && (
          <ProviderActionIconButton
            icon="close"
            variant="neutral"
            tooltip={t("common.close", "Đóng")}
            onClick={onClose}
          />
        )}
      </div>
    </div>
  );
};

export const ByosProviderManagePanel: React.FC<ByosProviderManagePanelProps> = (p) => {
  const { t } = useTranslation();
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  useEffect(() => {
    setLocalNotice(null);
    setSwitchingId(null);
  }, [p.meta.id]);

  const handleManualSwitch = async (acc: ByosAccountDto) => {
    setSwitchingId(acc.id);
    setLocalNotice(null);
    try {
      if (p.onSwitchAccount) {
        await p.onSwitchAccount(acc.providerId, acc.id);
      } else {
        const res = await apiDecision.switchByosAccount({ providerId: acc.providerId, accountId: acc.id });
        setLocalNotice(res.data.message);
        await p.onRefreshAccounts();
      }
    } catch (err) {
      setLocalNotice(err instanceof Error ? err.message : t("byos.switchFailed", "Không thể chuyển tài khoản."));
    } finally {
      setSwitchingId(null);
    }
  };

  const noticeText = localNotice ?? p.externalNotice;
  const triggerRefresh = () => { void p.onRefreshAccounts(); };
  const isMacOs = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const blockAgyMultiAccountOnMac = p.meta.id === "agy" && isMacOs && p.accounts.length > 0;

  return (
    <div data-testid="byos-provider-manage-panel" style={CARD_STYLE}>
      <ManagePanelHeader meta={p.meta} probing={p.probing} onProbeNow={p.onProbeNow} onClose={p.onClose} />
      {p.unifiedState === "not_installed" && <ByosInstallSection key={p.meta.id} meta={p.meta} onInstalled={triggerRefresh} />}
      {p.unifiedState === "needs_auth" && p.meta.id !== "ollama" && <ByosBrowserAuthSection key={p.meta.id} providerId={p.meta.id} onAuthenticated={triggerRefresh} />}
      {p.accounts.length > 0 ? (
        <AccountListSection
          accounts={p.accounts}
          busyId={switchingId}
          usageProvider={p.usageProvider}
          onSwitch={(acc) => void handleManualSwitch(acc)}
          onRename={p.onRenameAccount}
          onDisconnect={p.onDisconnectAccount}
        />
      ) : (
        p.unifiedState === "connected" && (
          <PrimaryLocalCliManageRow
            meta={p.meta}
            detectedTool={p.detectedTool}
            enabled={p.isProviderEnabled ?? true}
            onToggleEnabled={p.onToggleProviderEnabled}
            onOpenAddDrawer={p.onOpenAddDrawer}
          />
        )
      )}
      {blockAgyMultiAccountOnMac ? (
        <div
          data-testid="byos-agy-macos-single-session-notice"
          style={{
            padding: "7px 9px",
            borderRadius: "var(--radius-xs)",
            backgroundColor: "var(--state-warning-soft)",
            border: "1px solid var(--state-warning)",
            fontSize: "10.5px",
            color: "var(--state-warning)",
            lineHeight: FOOTER_LINE_HEIGHT,
          }}
        >
          {resolveComplianceHint("agy", t)}
        </div>
      ) : (
        p.unifiedState !== "not_installed" && p.meta.id !== "ollama" && p.onOpenAddDrawer && (
          <button
            type="button"
            data-testid={`byos-add-account-toggle-${p.meta.id}`}
            onClick={() => p.onOpenAddDrawer?.(p.meta.id)}
            style={{ alignSelf: "flex-start", border: "none", background: "transparent", padding: 0, fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--action-primary)", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px" }}
          >
            <BrandIcon name="plus" size={ICON_PLUS_SIZE} color="currentColor" />
            <span>{t("byos.addAccountBtn", "Thêm tài khoản khác")}</span>
          </button>
        )
      )}
      {noticeText && <div data-testid="byos-setup-notice" style={{ padding: "6px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", fontSize: "10.5px", color: "var(--text-primary)" }}>{noticeText}</div>}
      {!blockAgyMultiAccountOnMac && (
        <div style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: FOOTER_LINE_HEIGHT }}>{resolveComplianceHint(p.meta.id, t)}</div>
      )}
    </div>
  );
};
