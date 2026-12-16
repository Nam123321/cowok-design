// @story 16.2
// @implements Collapsible Advanced Manual Terminal Sign-In Panel for BYOS Right Drawer
import React, { useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosFlagshipProviderId } from "@/lib/validations/decision";

const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;
const COPIED_RESET_MS = 1800;
const TERM_ICON_SIZE = 11;
const CHEVRON_SIZE = 10;
const DESC_LINE_HEIGHT = 1.4;

export function buildIsolatedTerminalLoginCommand(
  providerId: ByosFlagshipProviderId,
  profileKey: string,
  serverFallbackCmd?: string | null
): string {
  const cleanKey = profileKey.trim() || "default";
  if (serverFallbackCmd && serverFallbackCmd.trim()) {
    return serverFallbackCmd.trim();
  }
  if (providerId === "codex") {
    return cleanKey !== "default"
      ? `CODEX_HOME=~/.cowok-design/byos-profiles/codex/${cleanKey} codex login`
      : "codex login";
  }
  if (providerId === "claude") {
    return cleanKey !== "default"
      ? `CLAUDE_CONFIG_DIR=~/.cowok-design/byos-profiles/claude/${cleanKey} claude auth login`
      : "claude auth login";
  }
  if (providerId === "github-copilot") {
    return "gh auth login --web";
  }
  if (providerId === "agy") {
    return cleanKey !== "default"
      ? `HOME=~/.cowok-design/byos-profiles/agy/${cleanKey} agy login`
      : "agy login";
  }
  if (providerId === "opencode") {
    return "opencode auth login";
  }
  return "ollama serve";
}

export interface ByosDrawerTerminalPanelProps {
  providerId: ByosFlagshipProviderId;
  profileKey: string;
  serverFallbackCmd?: string | null;
  onRecheck: () => void | Promise<void>;
}

const ACTION_CHIP_STYLE: React.CSSProperties = {
  height: "24px",
  padding: "0 8px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-primary)",
  fontSize: "10px",
  fontWeight: WEIGHT_SEMIBOLD,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
};

const TerminalExpandedBox: React.FC<{
  commandText: string;
  copied: boolean;
  checking: boolean;
  onCopy: () => void;
  onRecheck: () => void;
}> = ({ commandText, copied, checking, onCopy, onRecheck }) => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="byos-drawer-advanced-terminal-panel"
      style={{
        marginTop: "6px",
        padding: "8px 9px",
        borderRadius: "var(--radius-xs)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-surface)",
        display: "flex",
        flexDirection: "column",
        gap: "6px",
      }}
    >
      <div style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: DESC_LINE_HEIGHT }}>
        {t(
          "byos.advancedTerminalDesc",
          "Mở Terminal (macOS Terminal, iTerm2, PowerShell) và dán câu lệnh bên dưới để đăng nhập tài khoản độc lập:"
        )}
      </div>
      <code
        data-testid="byos-drawer-terminal-cmd"
        style={{
          display: "block",
          padding: "6px 8px",
          borderRadius: "var(--radius-xs)",
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-subtle)",
          fontSize: "10px",
          fontFamily: "var(--font-mono)",
          color: "var(--text-primary)",
          wordBreak: "break-all",
        }}
      >
        {commandText}
      </code>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <button type="button" data-testid="byos-drawer-copy-cmd-btn" onClick={onCopy} style={ACTION_CHIP_STYLE}>
          <span>{copied ? t("byos.copied", "Đã chép") : t("byos.copyCommandBtn", "Sao chép lệnh")}</span>
        </button>
        <button type="button" data-testid="byos-drawer-terminal-recheck-btn" disabled={checking} onClick={onRecheck} style={ACTION_CHIP_STYLE}>
          <span>{checking ? "..." : t("byos.recheckStatusBtn", "Kiểm tra lại")}</span>
        </button>
      </div>
    </div>
  );
};

export const ByosDrawerTerminalPanel: React.FC<ByosDrawerTerminalPanelProps> = ({
  providerId,
  profileKey,
  serverFallbackCmd,
  onRecheck,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const commandText = buildIsolatedTerminalLoginCommand(providerId, profileKey, serverFallbackCmd);

  const handleCopy = async () => {
    try { await navigator.clipboard?.writeText(commandText); setCopied(true); window.setTimeout(() => setCopied(false), COPIED_RESET_MS); }
    catch { /* Clipboard unavailable in headless context */ }
  };

  const handleRecheck = async () => {
    setChecking(true);
    try { await onRecheck(); } finally { setChecking(false); }
  };

  return (
    <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "7px", marginTop: "2px" }}>
      <button
        type="button"
        data-testid="byos-drawer-advanced-terminal-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        style={{ width: "100%", border: "none", background: "transparent", padding: "2px 0", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "10.5px", fontWeight: WEIGHT_MEDIUM, color: "var(--text-secondary)", cursor: "pointer" }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
          <BrandIcon name="terminal" size={TERM_ICON_SIZE} color="currentColor" />
          <span>{t("byos.advancedTerminalToggle", "Nâng cao: Đăng nhập thủ công qua Terminal")}</span>
        </span>
        <span style={{ fontSize: `${CHEVRON_SIZE}px`, color: "var(--text-muted)" }}>{expanded ? "▾" : "▸"}</span>
      </button>
      {expanded && <TerminalExpandedBox commandText={commandText} copied={copied} checking={checking} onCopy={() => void handleCopy()} onRecheck={() => void handleRecheck()} />}
    </div>
  );
};
