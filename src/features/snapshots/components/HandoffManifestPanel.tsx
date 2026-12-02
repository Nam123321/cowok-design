// @story 05.3, 17.3
// @implements AC-07 (IDE Handoff BYOS Bento Card + Guided Manage Panel Parity & Official Brand Marks)
import React, { useState } from "react";
import { LlmProviderLogo } from "../../../components/ui/LlmProviderLogo";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ProjectIntegrationsStatus } from "../../../lib/validations/github-ide-integration";
import type { IdeTarget, OpenIdeHandoffResponse } from "../../../lib/validations/version-snapshot";

export interface HandoffManifestPanelProps {
  handoffResult: OpenIdeHandoffResponse | null;
  isLaunching?: boolean;
  errorMessage?: string | null;
  integrationsStatus?: ProjectIntegrationsStatus | null;
  isFocused?: boolean;
  onOpenIde: (ide: IdeTarget) => void;
  onSetDefaultIde?: (ide: IdeTarget) => void;
  onVerifyIdeCli?: () => void | Promise<void>;
}

interface IdeTargetMeta {
  readonly id: IdeTarget;
  readonly logoId: string;
  readonly titleKey: string;
  readonly titleFallback: string;
  readonly vendorKey: string;
  readonly vendorFallback: string;
  readonly cliCmd: string;
  readonly setupCmd: string;
}

const IDE_TARGET_OPTIONS: readonly IdeTargetMeta[] = [
  {
    id: "antigravity",
    logoId: "antigravity",
    titleKey: "snapshots.ideNameAntigravity",
    titleFallback: "Google Antigravity",
    vendorKey: "snapshots.ideVendorAntigravity",
    vendorFallback: "Google · Antigravity IDE",
    cliCmd: "agy .",
    setupCmd: "antigravity --version",
  },
  {
    id: "cursor",
    logoId: "cursor",
    titleKey: "snapshots.ideNameCursor",
    titleFallback: "Cursor",
    vendorKey: "snapshots.ideVendorCursor",
    vendorFallback: "Anysphere · Cursor CLI",
    cliCmd: "cursor .",
    setupCmd: "Install Cursor CLI: Cmd+Shift+P -> Shell Command: Install 'cursor' command",
  },
  {
    id: "vscode",
    logoId: "vscode",
    titleKey: "snapshots.ideNameVsCode",
    titleFallback: "VS Code",
    vendorKey: "snapshots.ideVendorVsCode",
    vendorFallback: "Microsoft · Visual Studio Code",
    cliCmd: "code .",
    setupCmd: "Install VS Code CLI: Cmd+Shift+P -> Shell Command: Install 'code' command",
  },
  {
    id: "claude-code",
    logoId: "anthropic",
    titleKey: "snapshots.ideNameClaudeCode",
    titleFallback: "Claude Code",
    vendorKey: "snapshots.ideVendorClaudeCode",
    vendorFallback: "Anthropic · Claude Code CLI",
    cliCmd: "claude",
    setupCmd: "npm install -g @anthropic-ai/claude-code",
  },
];

type IdeCardStatus = "default" | "ready" | "setup";

function resolveIdeCardStatus(installed: boolean, isDefault: boolean): IdeCardStatus {
  if (installed && isDefault) return "default";
  if (installed) return "ready";
  return "setup";
}

function resolveIdeStatusPillVisual(status: IdeCardStatus) {
  if (status === "default") {
    return { bg: "var(--state-success-soft)", fg: "var(--state-success)", border: "var(--state-success)" };
  }
  if (status === "ready") {
    return { bg: "var(--bg-selected)", fg: "var(--action-primary)", border: "var(--action-primary)" };
  }
  return { bg: "var(--bg-subtle)", fg: "var(--text-secondary)", border: "var(--border-default)" };
}

function resolveIdeStatusLabel(status: IdeCardStatus, t: (k: string, fb: string) => string): string {
  if (status === "default") return t("snapshots.defaultIdeBadge", "Mặc định");
  if (status === "ready") return t("snapshots.ideReadyBadge", "Sẵn sàng");
  return t("snapshots.ideSetupNeededBadge", "Cần thiết lập");
}

function resolveBentoCardStyle(selected: boolean, status: IdeCardStatus): React.CSSProperties {
  let border = "1px solid var(--border-default)";
  let backgroundColor = "var(--bg-workspace)";
  if (selected) {
    border = "1.5px solid var(--action-primary)";
    backgroundColor = "var(--bg-selected)";
  } else if (status === "default") {
    border = "1px solid var(--state-success)";
    backgroundColor = "var(--state-success-soft)";
  }
  return {
    padding: "10px",
    borderRadius: "var(--radius-sm)",
    border,
    backgroundColor,
    display: "flex",
    flexDirection: "column",
    gap: "7px",
    textAlign: "left",
    cursor: "pointer",
  };
}

const IdeBentoGrid: React.FC<{
  activeIde: IdeTarget | null;
  isLaunching: boolean;
  integrationsStatus?: ProjectIntegrationsStatus | null;
  onSelectIde: (ide: IdeTarget) => void;
}> = ({ activeIde, isLaunching, integrationsStatus, onSelectIde }) => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="handoff-ide-bento-grid"
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "8px" }}
    >
      {IDE_TARGET_OPTIONS.map((opt) => {
        const info = integrationsStatus?.ides.find((item) => item.id === opt.id);
        const installed = Boolean(info?.installed);
        const isDefault = integrationsStatus?.preferredIde === opt.id;
        const status = resolveIdeCardStatus(installed, isDefault);
        const pill = resolveIdeStatusPillVisual(status);
        const selected = activeIde === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={isLaunching}
            aria-pressed={selected}
            data-testid={`ide-handoff-btn-${opt.id}`}
            onClick={() => onSelectIde(opt.id)}
            style={resolveBentoCardStyle(selected, status)}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <LlmProviderLogo provider={opt.logoId} size={20} showFrame />
              <span style={{ fontSize: "10px", fontWeight: 600, padding: "2px 7px", borderRadius: "var(--radius-pill)", backgroundColor: pill.bg, color: pill.fg, border: `1px solid ${pill.border}`, whiteSpace: "nowrap" }}>
                {resolveIdeStatusLabel(status, t)}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{t(opt.titleKey, opt.titleFallback)}</span>
              <span style={{ fontSize: "10px", color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t(opt.vendorKey, opt.vendorFallback)}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
};

const IdeInlineSetupCard: React.FC<{
  opt: IdeTargetMeta;
  copiedSetup: boolean;
  onCopySetup: (cmd: string) => void;
}> = ({ opt, copiedSetup, onCopySetup }) => {
  const { t } = useTranslation();
  return (
    <div className="snap-setup-card" data-testid="ide-inline-setup-card">
      <strong>{t("snapshots.ideMissingCliTitle", "Chưa phát hiện lệnh CLI của IDE trên máy")}</strong>
      <span>{t("snapshots.ideMissingCliHint", "Bạn vẫn có thể tạo tệp bàn giao & mở qua URI bên dưới, hoặc chạy lệnh thiết lập:")}</span>
      <div className="snap-cli-box">
        <code className="snap-cli-code">{opt.setupCmd}</code>
        <button
          type="button"
          className="snap-btn snap-btn--ghost snap-btn--compact"
          data-testid="handoff-copy-cli-install-btn"
          onClick={() => onCopySetup(opt.setupCmd)}
        >
          {copiedSetup ? t("snapshots.ideCopiedSetupBtn", "Đã sao chép") : t("snapshots.ideCopySetupBtn", "Sao chép lệnh")}
        </button>
      </div>
    </div>
  );
};

const IdeGuidedManagePanel: React.FC<{
  opt: IdeTargetMeta;
  installed: boolean;
  isDefault: boolean;
  isLaunching: boolean;
  verifying: boolean;
  verifyNotice: string | null;
  copiedSetup: boolean;
  onOpenIde: (ide: IdeTarget) => void;
  onSetDefaultIde?: (ide: IdeTarget) => void;
  onVerifyCli: () => void;
  onCopySetup: (cmd: string) => void;
}> = (p) => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="handoff-ide-manage-panel"
      style={{
        padding: "11px 12px", borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)",
        display: "flex", flexDirection: "column", gap: "9px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <LlmProviderLogo provider={p.opt.logoId} size={18} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <strong style={{ fontSize: "12px", color: "var(--text-primary)" }}>{t(p.opt.titleKey, p.opt.titleFallback)}</strong>
            <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{p.opt.cliCmd}</span>
          </div>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <button type="button" data-testid="handoff-verify-ide-btn" disabled={p.verifying} onClick={p.onVerifyCli} className="snap-btn snap-btn--ghost snap-btn--compact">
            {p.verifying ? t("snapshots.ideVerifyingCliBtn", "Đang kiểm tra...") : t("snapshots.ideVerifyCliBtn", "Kiểm tra kết nối CLI")}
          </button>
          {p.onSetDefaultIde && !p.isDefault && (
            <button type="button" data-testid={`set-default-ide-${p.opt.id}`} onClick={() => p.onSetDefaultIde?.(p.opt.id)} className="snap-btn snap-btn--ghost snap-btn--compact">
              {t("snapshots.setDefaultIdeBtn", "Đặt làm mặc định")}
            </button>
          )}
          <button type="button" data-testid="handoff-open-ide-btn" disabled={p.isLaunching} onClick={() => p.onOpenIde(p.opt.id)} className="snap-btn snap-btn--primary snap-btn--compact">
            {t("snapshots.ideOpenNowBtn", "Mở dự án ngay")}
          </button>
        </div>
      </div>
      {p.verifyNotice && (
        <span style={{ fontSize: "11px", color: p.installed ? "var(--state-success)" : "var(--state-warning)", fontWeight: 600 }}>
          {p.verifyNotice}
        </span>
      )}
      {!p.installed && <IdeInlineSetupCard opt={p.opt} copiedSetup={p.copiedSetup} onCopySetup={p.onCopySetup} />}
    </div>
  );
};

const HandoffResultCard: React.FC<{
  handoffResult: OpenIdeHandoffResponse;
  copiedCli: boolean;
  onCopyCli: (cmd: string) => void;
}> = ({ handoffResult, copiedCli, onCopyCli }) => {
  const { t } = useTranslation();
  return (
    <div className="snap-meta-card" data-testid="ide-handoff-result">
      <div className="snap-meta-row">
        <span className="snap-meta-label">{t("snapshots.manifestPathLabel", "Tệp bàn giao:")}</span>
        <span className="snap-meta-value">{handoffResult.manifestPath}</span>
      </div>
      <div className="snap-meta-row">
        <span className="snap-meta-label">{t("snapshots.launchUriLabel", "Liên kết mở IDE:")}</span>
        <a href={handoffResult.launchUri} className="snap-meta-value" data-testid="ide-handoff-launch-uri">
          {handoffResult.launchUri}
        </a>
      </div>
      <div className="snap-manifest-sha">
        {t("snapshots.manifestShaLabel", "Mã kiểm chứng SHA-256:")} {handoffResult.manifestSha256}
      </div>
      <div className="snap-cli-box">
        <code className="snap-cli-code" data-testid="ide-handoff-cli-fallback">
          {handoffResult.cliFallbackCommand}
        </code>
        <button
          type="button"
          className="snap-btn snap-btn--ghost snap-btn--compact"
          data-testid="ide-handoff-copy-cli-btn"
          onClick={() => onCopyCli(handoffResult.cliFallbackCommand)}
        >
          {copiedCli ? t("snapshots.copiedCliBtn", "Đã sao chép") : t("snapshots.copyCliBtn", "Sao chép CLI")}
        </button>
      </div>
    </div>
  );
};

async function copyCliToClipboard(cmd: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(cmd);
    }
    return true;
  } catch {
    return false;
  }
}

export const HandoffManifestPanel: React.FC<HandoffManifestPanelProps> = ({
  handoffResult,
  isLaunching = false,
  errorMessage = null,
  integrationsStatus = null,
  isFocused = false,
  onOpenIde,
  onSetDefaultIde,
  onVerifyIdeCli,
}) => {
  const { t } = useTranslation();
  const [copiedCli, setCopiedCli] = useState(false);
  const [copiedSetup, setCopiedSetup] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [selectedIde, setSelectedIde] = useState<IdeTarget | null>(null);
  const effectiveIde = selectedIde ?? handoffResult?.ide ?? integrationsStatus?.preferredIde ?? "antigravity";
  const selectedOpt = IDE_TARGET_OPTIONS.find((item) => item.id === effectiveIde) ?? IDE_TARGET_OPTIONS[0]!;
  const selectedInfo = integrationsStatus?.ides.find((item) => item.id === selectedOpt.id);
  const isInstalled = Boolean(selectedInfo?.installed);
  const isDefault = integrationsStatus?.preferredIde === selectedOpt.id;

  const handleVerifyCli = () => {
    setVerifying(true);
    Promise.resolve(onVerifyIdeCli?.()).finally(() => {
      setVerifying(false);
      setVerifyNotice(
        isInstalled
          ? t("snapshots.ideVerifiedReady", "Đã xác nhận CLI sẵn sàng trên máy cục bộ.")
          : t("snapshots.ideVerifiedMissing", "Chưa tìm thấy CLI trên PATH — hãy làm theo hướng dẫn bên dưới.")
      );
    });
  };

  return (
    <div className={`snap-handoff-panel${isFocused ? " snap-section-focus" : ""}`} data-testid="handoff-manifest-panel">
      <div className="snap-item-header">
        <span className="snap-item-label">{t("snapshots.ideHandoffTitle", "Mở dự án 1 chạm trong IDE")}</span>
        <span className="snap-badge snap-badge-manual"><code>cowok-handoff-manifest.json</code></span>
      </div>
      <p className="snap-modal-desc">
        {t("snapshots.ideHandoffDesc", "Kết nối và mở dự án trực tiếp trên IDE ưa thích theo cùng chuẩn điều khiển BYOS.")}
      </p>
      <IdeBentoGrid
        activeIde={effectiveIde}
        isLaunching={isLaunching}
        integrationsStatus={integrationsStatus}
        onSelectIde={(ide) => {
          setCopiedCli(false);
          setCopiedSetup(false);
          setVerifyNotice(null);
          setSelectedIde(ide);
          onOpenIde(ide);
        }}
      />
      <IdeGuidedManagePanel
        opt={selectedOpt}
        installed={isInstalled}
        isDefault={isDefault}
        isLaunching={isLaunching}
        verifying={verifying}
        verifyNotice={verifyNotice}
        copiedSetup={copiedSetup}
        onOpenIde={onOpenIde}
        onSetDefaultIde={onSetDefaultIde}
        onVerifyCli={handleVerifyCli}
        onCopySetup={(cmd) => { void copyCliToClipboard(cmd).then(setCopiedSetup); }}
      />
      {errorMessage && <p className="snap-form-error" data-testid="ide-handoff-error">{errorMessage}</p>}
      {handoffResult && (
        <HandoffResultCard handoffResult={handoffResult} copiedCli={copiedCli} onCopyCli={(cmd) => { void copyCliToClipboard(cmd).then(setCopiedCli); }} />
      )}
    </div>
  );
};
