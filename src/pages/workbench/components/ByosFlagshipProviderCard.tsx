// @story 16.2
// @implements Unified Block 1 Flagship BYOS Bento Card with Official Inline Brand Logo
import React from "react";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosAccountDto, ByosFlagshipProviderId } from "@/lib/validations/decision";
import type { CliDiagnosticItem, ProviderUsageDto } from "@/lib/validations/workbench-settings";

const LOGO_CARD_SIZE = 20;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;

export interface FlagshipByosMeta {
  readonly id: ByosFlagshipProviderId;
  readonly logoId: string;
  readonly title: string;
  readonly vendorSubtitle: string;
  readonly command: string;
  readonly officialInstallUrl: string | null;
  readonly manualUnixCmd: string;
  readonly manualWindowsCmd: string;
  readonly officialDocsUrl: string;
}

export const FLAGSHIP_BYOS_PROVIDERS: readonly FlagshipByosMeta[] = [
  {
    id: "agy",
    logoId: "antigravity",
    title: "Google Antigravity",
    vendorSubtitle: "Google · Gemini CLI",
    command: "agy",
    officialInstallUrl: "https://antigravity.google/cli/install.sh",
    manualUnixCmd: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    manualWindowsCmd: "irm https://antigravity.google/cli/install.ps1 | iex",
    officialDocsUrl: "https://antigravity.google",
  },
  {
    id: "claude",
    logoId: "claude",
    title: "Claude Code",
    vendorSubtitle: "Anthropic · Claude",
    command: "claude",
    officialInstallUrl: "https://claude.ai/install.sh",
    manualUnixCmd: "curl -fsSL https://claude.ai/install.sh | bash && claude auth login",
    manualWindowsCmd: "irm https://claude.ai/install.ps1 | iex",
    officialDocsUrl: "https://docs.anthropic.com/en/docs/claude-code",
  },
  {
    id: "codex",
    logoId: "openai",
    title: "OpenAI Codex",
    vendorSubtitle: "OpenAI · GPT",
    command: "codex",
    officialInstallUrl: "https://chatgpt.com/codex/install.sh",
    manualUnixCmd: "curl -fsSL https://chatgpt.com/codex/install.sh | sh && codex login",
    manualWindowsCmd: "npm i -g @openai/codex && codex login",
    officialDocsUrl: "https://github.com/openai/codex",
  },
  {
    id: "github-copilot",
    logoId: "github-copilot",
    title: "GitHub Copilot",
    vendorSubtitle: "GitHub · Copilot",
    command: "gh / copilot",
    officialInstallUrl: null,
    manualUnixCmd: "brew install gh && gh auth login --web",
    manualWindowsCmd: "winget install GitHub.cli && gh auth login --web",
    officialDocsUrl: "https://cli.github.com",
  },
  {
    id: "opencode",
    logoId: "opencode",
    title: "OpenCode CLI",
    vendorSubtitle: "OpenCode · Multi-Model CLI",
    command: "opencode",
    officialInstallUrl: "https://opencode.ai/install",
    manualUnixCmd: "curl -fsSL https://opencode.ai/install | bash",
    manualWindowsCmd: "npm i -g opencode-ai",
    officialDocsUrl: "https://opencode.ai",
  },
  {
    id: "ollama",
    logoId: "ollama",
    title: "Ollama",
    vendorSubtitle: "Local · Zero-Egress",
    command: "ollama",
    officialInstallUrl: "https://ollama.com/install.sh",
    manualUnixCmd: "curl -fsSL https://ollama.com/install.sh | sh",
    manualWindowsCmd: "winget install Ollama.Ollama",
    officialDocsUrl: "https://ollama.com/download",
  },
];

export type FlagshipUnifiedState = "connected" | "needs_auth" | "not_installed";

export function resolveFlagshipUnifiedState(
  tool: CliDiagnosticItem | undefined,
  accounts: readonly ByosAccountDto[]
): { state: FlagshipUnifiedState; installed: boolean; authenticated: boolean } {
  const hasReadyAccount = accounts.some((a) => a.isActive || a.authMethod !== "cli_oauth_pending");
  const installed = Boolean(tool?.installed) || accounts.length > 0;
  const authenticated = Boolean(tool?.authenticated) || tool?.status === "ready" || hasReadyAccount;
  if (authenticated) return { state: "connected", installed: true, authenticated: true };
  if (installed) return { state: "needs_auth", installed: true, authenticated: false };
  return { state: "not_installed", installed: false, authenticated: false };
}

function resolveStatusPillVisual(state: FlagshipUnifiedState) {
  if (state === "connected") {
    return { bg: "var(--state-success-soft)", fg: "var(--state-success)", border: "var(--border-subtle)" };
  }
  if (state === "needs_auth") {
    return { bg: "var(--state-warning-soft)", fg: "var(--state-warning)", border: "var(--state-warning)" };
  }
  return { bg: "var(--bg-subtle)", fg: "var(--text-secondary)", border: "var(--border-default)" };
}

function resolveStatusLabel(
  state: FlagshipUnifiedState,
  t: (key: string, fallback: string) => string
): string {
  if (state === "connected") return t("byos.statusActive", "Đang hoạt động");
  if (state === "needs_auth") return t("byos.statusNeedsAuth", "Cần đăng nhập");
  return t("byos.statusNotInstalled", "Chưa cài đặt");
}

function resolveCardFrameStyle(selected: boolean, _unifiedState: FlagshipUnifiedState): React.CSSProperties {
  let border = "1px solid var(--border-default)";
  let backgroundColor = "var(--bg-workspace)";
  if (selected) {
    border = "1.5px solid var(--action-primary)";
    backgroundColor = "var(--bg-selected)";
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

export interface ByosFlagshipProviderCardProps {
  meta: FlagshipByosMeta;
  selected: boolean;
  unifiedState: FlagshipUnifiedState;
  accounts: ByosAccountDto[];
  detectedLabel?: string | null;
  usageProvider?: ProviderUsageDto;
  onSelect: () => void;
}

export const ByosFlagshipProviderCard: React.FC<ByosFlagshipProviderCardProps> = ({
  meta,
  selected,
  unifiedState,
  accounts,
  detectedLabel,
  usageProvider,
  onSelect,
}) => {
  const { t } = useTranslation();
  const activeAccount = accounts.find((a) => a.isActive) ?? accounts[0];
  const isMismatch = Boolean(usageProvider?.quotaSource?.includes("identity_mismatch"));
  const effectiveState: FlagshipUnifiedState = isMismatch ? "needs_auth" : unifiedState;
  const pill = resolveStatusPillVisual(effectiveState);
  const statusLabel = isMismatch
    ? t("byos.statusMismatch", "Lệch tài khoản")
    : resolveStatusLabel(unifiedState, t);
  const fallbackSub = unifiedState === "not_installed" ? meta.vendorSubtitle : meta.command;
  const subLabel =
    (isMismatch ? usageProvider?.accountLabel : null)
    || activeAccount?.accountLabel
    || detectedLabel
    || fallbackSub;

  return (
    <button
      type="button"
      data-testid={`byos-1click-setup-${meta.id}`}
      data-provider-id={meta.id}
      onClick={onSelect}
      style={resolveCardFrameStyle(selected, unifiedState)}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <LlmProviderLogo provider={meta.logoId} size={LOGO_CARD_SIZE} showFrame />
        <span style={{ fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, padding: "2px 7px", borderRadius: "var(--radius-pill)", backgroundColor: pill.bg, color: pill.fg, border: `1px solid ${pill.border}`, whiteSpace: "nowrap" }}>
          {statusLabel}
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
        <span style={{ fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{meta.title}</span>
        <span style={{ fontSize: "10px", color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{subLabel}</span>
      </div>
      {accounts.length > 0 && (
        <div style={{ fontSize: "9.5px", color: "var(--text-muted)", fontWeight: WEIGHT_MEDIUM }}>
          {t("byos.accountsCountPill", "{{count}} tài khoản · Thủ công").replace("{{count}}", String(accounts.length))}
        </div>
      )}
    </button>
  );
};
