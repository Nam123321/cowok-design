// @story 16.2
// @implements Guided 3-State BYOS Lifecycle Panel (Official Native Install, Browser OAuth, Multi-Account Manual Switch)
import React, { useState } from "react";
import { apiDecision } from "@/api/decision";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosAccountDto, ByosFlagshipProviderId } from "@/lib/validations/decision";
import { ByosBrowserAuthSection } from "./ByosBrowserAuthSection";
import type { FlagshipByosMeta, FlagshipUnifiedState } from "./ByosFlagshipProviderCard";
import { ByosInstallSection } from "./ByosInstallSection";

const PANEL_LOGO_SIZE = 18;
const ICON_PLUS_SIZE = 10;
const WEIGHT_SEMIBOLD = 600;
const FOOTER_LINE_HEIGHT = 1.4;

export interface ByosProviderManagePanelProps {
  meta: FlagshipByosMeta;
  unifiedState: FlagshipUnifiedState;
  accounts: ByosAccountDto[];
  probing: boolean;
  onProbeNow: () => void;
  onRefreshAccounts: () => void | Promise<void>;
  onSwitchAccount?: (providerId: ByosAccountDto["providerId"], accountId: string) => void | Promise<void>;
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
      return t("byos.complianceAgy", "Mỗi tài khoản Google Antigravity được cách ly qua thư mục HOME riêng biệt, giữ đúng 1 tài khoản đang dùng và luôn chuyển thủ công.");
    case "github-copilot":
      return t("byos.complianceCopilot", "Chuyển đổi tài khoản GitHub Copilot thực hiện trực tiếp qua GitHub CLI chính chủ, giữ đúng 1 tài khoản đang dùng.");
    default:
      return t("byos.complianceOllama", "Ollama chạy hoàn toàn cục bộ trên thiết bị của bạn (không gửi dữ liệu ra ngoài).");
  }
}

const AccountListSection: React.FC<{
  accounts: ByosAccountDto[];
  switchingId: string | null;
  onSwitch: (acc: ByosAccountDto) => void;
}> = ({ accounts, switchingId, onSwitch }) => {
  const { t } = useTranslation();
  if (accounts.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {accounts.map((acc) => {
        const isCooling = Boolean(acc.cooldownUntil && acc.cooldownUntil > Date.now());
        const isPendingAuth = acc.authMethod === "cli_oauth_pending";
        const rowBorder = acc.isActive ? "1px solid var(--state-success)" : "1px solid var(--border-subtle)";
        const activeColor = acc.isActive ? "var(--state-success)" : "var(--text-muted)";
        return (
          <div key={acc.id} data-testid={`byos-account-row-${acc.id}`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "6px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: rowBorder }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0, flexWrap: "wrap" }}>
              <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{acc.accountLabel}</span>
              {acc.profileKey && acc.profileKey !== "default" && (
                <span style={{ fontSize: "9.5px", padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>{acc.profileKey}</span>
              )}
              <span style={{ fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, color: activeColor }}>
                {acc.isActive ? t("byos.activeBadge", "Đang dùng") : t("byos.standbyBadge", "Chờ")}
              </span>
              {isPendingAuth && <span style={{ fontSize: "9.5px", color: "var(--state-warning)" }}>{t("byos.pendingSignInBadge", "Cần đăng nhập")}</span>}
              {isCooling && <span style={{ fontSize: "9.5px", color: "var(--state-warning)" }}>{t("byos.cooldown429Badge", "429 Cooldown")}</span>}
            </div>
            {!acc.isActive && (
              <button type="button" data-testid={`byos-switch-account-btn-${acc.id}`} disabled={switchingId === acc.id} onClick={() => onSwitch(acc)} style={{ height: "24px", padding: "0 9px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: switchingId === acc.id ? "wait" : "pointer", flexShrink: 0 }}>
                {switchingId === acc.id ? "..." : t("byos.switchBtn", "Chuyển")}
              </button>
            )}
          </div>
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
        <button type="button" data-testid={`byos-probe-btn-${meta.id}`} onClick={onProbeNow} disabled={probing} style={{ height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "transparent", color: "var(--text-primary)", fontSize: "10.5px", cursor: probing ? "wait" : "pointer" }}>
          {probing ? t("settings.testingShort", "Đang kiểm tra...") : t("settings.verifyConnection", "Kiểm tra kết nối")}
        </button>
        {onClose && <button type="button" aria-label="Close" onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", color: "var(--text-muted)", fontSize: "13px" }}>×</button>}
      </div>
    </div>
  );
};

export const ByosProviderManagePanel: React.FC<ByosProviderManagePanelProps> = (p) => {
  const { t } = useTranslation();
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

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

  return (
    <div data-testid="byos-provider-manage-panel" style={CARD_STYLE}>
      <ManagePanelHeader meta={p.meta} probing={p.probing} onProbeNow={p.onProbeNow} onClose={p.onClose} />
      {p.unifiedState === "not_installed" && <ByosInstallSection meta={p.meta} onInstalled={triggerRefresh} />}
      {p.unifiedState === "needs_auth" && p.meta.id !== "ollama" && <ByosBrowserAuthSection providerId={p.meta.id} onAuthenticated={triggerRefresh} />}
      <AccountListSection accounts={p.accounts} switchingId={switchingId} onSwitch={(acc) => void handleManualSwitch(acc)} />
      {p.unifiedState !== "not_installed" && p.meta.id !== "ollama" && p.onOpenAddDrawer && (
        <button
          type="button"
          data-testid={`byos-add-account-toggle-${p.meta.id}`}
          onClick={() => p.onOpenAddDrawer?.(p.meta.id)}
          style={{ alignSelf: "flex-start", border: "none", background: "transparent", padding: 0, fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--action-primary)", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px" }}
        >
          <BrandIcon name="plus" size={ICON_PLUS_SIZE} color="currentColor" />
          <span>{t("byos.addAccountBtn", "Thêm tài khoản khác")}</span>
        </button>
      )}
      {noticeText && <div data-testid="byos-setup-notice" style={{ padding: "6px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", fontSize: "10.5px", color: "var(--text-primary)" }}>{noticeText}</div>}
      <div style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: FOOTER_LINE_HEIGHT }}>{resolveComplianceHint(p.meta.id, t)}</div>
    </div>
  );
};
