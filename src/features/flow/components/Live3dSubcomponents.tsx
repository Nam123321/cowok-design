// @story 17.8
// @implements AC-05, AC-06 (Live 3D Proxied Frame Subcomponents: Toolbar, Fiber Chip, External Bar & Verify Banner)
import React, { useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  validateLoopbackExternalTargetUrl,
  type ReactFiberSelectionEvent,
  type VerifyLiveResponse,
} from "../../../lib/validations/live-preview";
import { isSafePreviewUrl } from "./livePreviewUrlHelpers";

const ICON_XS = 10;
const ICON_BADGE = 11;
const ICON_SM = 12;
const ICON_STROKE = 1.85;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_BOLD = 700;

export interface Live3dExternalActions {
  toggleInspect: () => void;
  toggleUrlBar: () => void;
  verifyChrome: () => void;
  backTo2d: () => void;
}

export interface LiveProxiedPreviewFrameProps {
  slotId?: string;
  slotOwnerToken?: symbol;
  projectId: string;
  screenId: string;
  previewUrl: string;
  bridgeSecret: string;
  sessionId: string;
  externalTargetUrl?: string | null;
  rawHtml?: string;
  isStarting?: boolean;
  hideHeaderToolbar?: boolean;
  onBackTo2d: () => void;
  onConnectExternalUrl?: (normalizedUrl: string) => Promise<void> | void;
  onForwardSelectionToChat?: (selection: ReactFiberSelectionEvent) => void;
  onRegisterActions?: (actions: Live3dExternalActions | null) => void;
  onInspectModeChange?: (inspectMode: boolean) => void;
  onVerifyingChange?: (verifying: boolean) => void;
  onShowUrlBarChange?: (showUrlBar: boolean) => void;
}

const TOOL_BTN_STYLE: React.CSSProperties = {
  height: "22px",
  padding: "0 7px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  fontSize: "10px",
  fontWeight: WEIGHT_SEMIBOLD,
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const VERIFY_TONE_COLOR: Record<VerifyLiveResponse["status"], string> = {
  PASS: "var(--state-success)",
  BROWSER_BINARY_MISSING: "var(--state-warning)",
  FAIL: "var(--state-danger)",
};

function formatDebugSourceBadge(selection: ReactFiberSelectionEvent): string {
  const file = selection.debugSource?.fileName?.trim();
  const line = selection.debugSource?.lineNumber;
  if (file && typeof line === "number") return `${file}:${line}`;
  return file || selection.selector || "";
}

export const FiberSelectionChipBar: React.FC<{
  selection: ReactFiberSelectionEvent;
  onForward: (sel: ReactFiberSelectionEvent) => void;
  onClear: () => void;
}> = ({ selection, onForward, onClear }) => {
  const { t } = useTranslation();
  const sourceBadge = formatDebugSourceBadge(selection);
  return (
    <div
      data-testid="live-3d-selected-fiber-chip"
      style={{
        padding: "5px 10px",
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--action-primary)",
        borderRadius: "var(--radius-sm)",
        boxShadow: "var(--shadow-md)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        flexWrap: "wrap",
        fontSize: "10.5px",
      }}
    >
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
        <span style={{ fontFamily: "var(--font-mono)", fontWeight: WEIGHT_BOLD, color: "var(--action-primary)" }}>{`<${selection.componentName} />`}</span>
        {sourceBadge && <span data-testid="live-3d-fiber-source-badge" style={{ padding: "1px 5px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-subtle)", fontFamily: "var(--font-mono)", fontSize: "9.5px", color: "var(--text-secondary)" }}>{sourceBadge}</span>}
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <button type="button" data-testid="live-3d-forward-fiber-btn" onClick={() => onForward(selection)} style={{ ...TOOL_BTN_STYLE, backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", borderColor: "var(--action-primary)" }}>
          <BrandIcon name="send" size={ICON_XS} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{t("canvas.live3d.forwardToChatBtn", "Send to Chat")}</span>
        </button>
        <button type="button" aria-label={t("common.close", "Close")} onClick={onClear} style={{ ...TOOL_BTN_STYLE, width: "22px", padding: 0, justifyContent: "center" }}>
          <BrandIcon name="close" size={ICON_XS} strokeWidth={ICON_STROKE} color="currentColor" />
        </button>
      </div>
    </div>
  );
};

export const ExternalLocalhostBar: React.FC<{
  initialUrl?: string | null;
  onConnect: (normalizedUrl: string) => Promise<void> | void;
}> = ({ initialUrl, onConnect }) => {
  const { t } = useTranslation();
  const [urlInput, setUrlInput] = useState(initialUrl ?? "");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const check = validateLoopbackExternalTargetUrl(urlInput);
    if (!check.ok) { setUrlError(t("canvas.live3d.invalidLoopbackUrl", check.reason)); return; }
    setUrlError(null);
    setConnecting(true);
    try { await onConnect(check.normalizedUrl); } catch (err) { setUrlError(err instanceof Error ? err.message : check.normalizedUrl); } finally { setConnecting(false); }
  };

  return (
    <form data-testid="live-3d-external-url-bar" onSubmit={(e) => { void handleSubmit(e); }} style={{ padding: "5px 8px", backgroundColor: "var(--bg-workspace)", borderBottom: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: "4px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "5px" }}>
        <input type="url" data-testid="live-3d-external-url-input" value={urlInput} onChange={(e) => { setUrlInput(e.target.value); if (urlError) setUrlError(null); }} placeholder={t("canvas.live3d.externalUrlPlaceholder", "http://127.0.0.1:5173")} style={{ flex: 1, height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: "10.5px" }} />
        <button type="submit" disabled={connecting} data-testid="live-3d-external-url-submit" style={{ ...TOOL_BTN_STYLE, backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", borderColor: "var(--action-primary)" }}>
          <span>{t("canvas.live3d.connectUrlBtn", "Connect")}</span>
        </button>
      </div>
      {urlError && <span data-testid="live-3d-external-url-error" style={{ fontSize: "10px", color: "var(--state-danger)" }}>{urlError}</span>}
    </form>
  );
};

export const VerifyResultBanner: React.FC<{ result: VerifyLiveResponse; onDismiss: () => void }> = ({ result, onDismiss }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const toneColor = VERIFY_TONE_COLOR[result.status];
  let text = t("canvas.live3d.verifyFail", "Verify {{status}}: {{errors}} console error(s)", { status: result.status, errors: formatNumber(result.consoleErrorCount) });
  if (result.status === "PASS") {
    text = t("canvas.live3d.verifyPass", "Verified PASS (Entropy {{entropy}}, {{passed}}/{{total}} buttons)", { entropy: formatNumber(result.shannonEntropy, 2), passed: formatNumber(result.buttonChecksPassed), total: formatNumber(result.buttonChecksTotal) });
  } else if (result.status === "BROWSER_BINARY_MISSING") {
    text = t("canvas.live3d.browserMissing", result.message || "Chrome binary not found.");
  }
  return (
    <div data-testid="live-3d-verify-result" data-verify-status={result.status} style={{ padding: "4px 8px", backgroundColor: "var(--bg-surface)", borderBottom: `1px solid ${toneColor}`, color: toneColor, fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
      <span>{text}</span>
      <button type="button" onClick={onDismiss} style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: 0 }}>
        <BrandIcon name="close" size={ICON_XS} strokeWidth={ICON_STROKE} color="currentColor" />
      </button>
    </div>
  );
};

export const Live3dToolbar: React.FC<{
  inspectMode: boolean;
  showUrlBar: boolean;
  verifying: boolean;
  hasExternalUrlHandler: boolean;
  previewUrl: string;
  onToggleInspect: () => void;
  onToggleUrlBar: () => void;
  onVerifyChrome: () => void;
  onBackTo2d: () => void;
}> = (p) => {
  const { t } = useTranslation();
  return (
    <div data-testid="live-3d-toolbar" style={{ padding: "4px 8px", backgroundColor: "var(--bg-workspace)", borderBottom: "1px solid var(--border-default)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
        <span data-testid="live-3d-status-badge" style={{ height: "22px", padding: "0 7px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-selected)", border: "1px solid var(--action-primary)", color: "var(--action-primary)", fontSize: "10px", fontWeight: WEIGHT_BOLD, display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <BrandIcon name="box" size={ICON_BADGE} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{t("canvas.live3d.liveBadge", "3D Live")}</span>
        </span>
        <button type="button" data-testid="live-3d-inspect-toggle-btn" aria-pressed={p.inspectMode} title={t("canvas.live3d.inspectTooltip", "Click any rendered element to inspect its React component and source file")} onClick={p.onToggleInspect} style={{ ...TOOL_BTN_STYLE, backgroundColor: p.inspectMode ? "var(--action-primary)" : "var(--bg-workspace)", color: p.inspectMode ? "var(--action-primary-fg)" : "var(--text-primary)", borderColor: p.inspectMode ? "var(--action-primary)" : "var(--border-default)" }}>
          <BrandIcon name="crosshair" size={ICON_SM} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{t("canvas.live3d.inspectBtn", "Inspect Component")}</span>
        </button>
        {p.hasExternalUrlHandler && (
          <button type="button" data-testid="live-3d-link-localhost-btn" aria-pressed={p.showUrlBar} onClick={p.onToggleUrlBar} style={{ ...TOOL_BTN_STYLE, backgroundColor: p.showUrlBar ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.showUrlBar ? "var(--action-primary)" : "var(--text-secondary)" }}>
            <BrandIcon name="link" size={ICON_SM} strokeWidth={ICON_STROKE} color="currentColor" />
            <span>{t("canvas.live3d.linkLocalhostBtn", "Link Localhost")}</span>
          </button>
        )}
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
        <button type="button" disabled={p.verifying} data-testid="live-3d-verify-chrome-btn" title={t("canvas.live3d.verifyTooltip", "Run headless verification using local Chrome")} onClick={p.onVerifyChrome} style={TOOL_BTN_STYLE}>
          <BrandIcon name="shield-check" size={ICON_SM} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{p.verifying ? t("canvas.live3d.verifying", "Verifying...") : t("canvas.live3d.verifyBtn", "Verify Chrome")}</span>
        </button>
        <button type="button" disabled={!isSafePreviewUrl(p.previewUrl)} data-testid="live-3d-open-browser-btn" onClick={() => { if (typeof window !== "undefined" && isSafePreviewUrl(p.previewUrl)) window.open(p.previewUrl, "_blank", "noopener,noreferrer"); }} style={TOOL_BTN_STYLE}>
          <BrandIcon name="external-link" size={ICON_SM} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{t("canvas.live3d.openBrowserBtn", "Open in Browser")}</span>
        </button>
        <button type="button" data-testid="live-3d-back-to-2d-btn" onClick={p.onBackTo2d} style={TOOL_BTN_STYLE}>
          <BrandIcon name="arrow-left" size={ICON_SM} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{t("canvas.live3d.backTo2dBtn", "Back to 2D")}</span>
        </button>
      </div>
    </div>
  );
};
