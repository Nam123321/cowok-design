// @story 16.2
// @implements Detached Browser OAuth Sign-In Launcher with Live Status Polling
import React, { useEffect, useState } from "react";
import { apiDecision } from "@/api/decision";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosFlagshipProviderId } from "@/lib/validations/decision";

const AUTH_POLL_INTERVAL_MS = 2500;
const WEIGHT_SEMIBOLD = 600;

function useBrowserAuthController(
  providerId: ByosFlagshipProviderId,
  profileKey: string | undefined,
  onAuthenticated: () => void
) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<"idle" | "launching" | "waiting" | "error">("idle");
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [fallbackCmd, setFallbackCmd] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setPhase("idle");
    setAuthUrl(null);
    setFallbackCmd(null);
    setStatusMsg(null);
  }, [providerId]);

  useEffect(() => {
    if (phase !== "waiting") return undefined;
    let active = true;
    const timer = setInterval(() => {
      void apiDecision.setupByosCli({ providerId, action: "detect", profileKey }).then((res) => {
        if (!active || !res.data.authenticated) return;
        setPhase("idle");
        onAuthenticated();
      }, (err: unknown) => {
        if (!active) return;
        setStatusMsg(err instanceof Error ? err.message : t("byos.loginLaunchFailed", "Không thể kiểm tra trạng thái đăng nhập."));
      });
    }, AUTH_POLL_INTERVAL_MS);
    return () => { active = false; clearInterval(timer); };
  }, [phase, providerId, profileKey, onAuthenticated, t]);

  const handleLaunch = async () => {
    setPhase("launching");
    setStatusMsg(null);
    try {
      const res = await apiDecision.setupByosCli({ providerId, action: "login", profileKey });
      setPhase(res.data.authenticated ? "idle" : "waiting");
      setAuthUrl(res.data.authUrl ?? null);
      setFallbackCmd(res.data.fallbackCommand ?? null);
      setStatusMsg(res.data.message);
      if (res.data.authUrl && typeof window !== "undefined") window.open(res.data.authUrl, "_blank", "noopener,noreferrer");
      if (res.data.authenticated) onAuthenticated();
    } catch (err) {
      setPhase("error");
      setStatusMsg(err instanceof Error ? err.message : t("byos.loginLaunchFailed", "Không thể mở đăng nhập trình duyệt."));
    }
  };

  return { phase, authUrl, fallbackCmd, statusMsg, handleLaunch };
}

function resolveBrowserAuthLabel(
  phase: "idle" | "launching" | "waiting" | "error",
  t: (k: string, fb: string) => string
): string {
  if (phase === "launching") return t("byos.connectingBtn", "Đang kết nối...");
  if (phase === "waiting" || phase === "error") return t("byos.reconnectBtn", "Kết nối lại");
  return t("byos.browserLoginBtn", "Đăng nhập qua trình duyệt");
}

export const ByosBrowserAuthSection: React.FC<{
  providerId: ByosFlagshipProviderId;
  profileKey?: string;
  onAuthenticated: () => void;
}> = ({ providerId, profileKey, onAuthenticated }) => {
  const { t } = useTranslation();
  const { phase, fallbackCmd, statusMsg, handleLaunch } = useBrowserAuthController(providerId, profileKey, onAuthenticated);
  const buttonLabel = resolveBrowserAuthLabel(phase, t);
  const msgColor = phase === "error" ? "var(--state-danger)" : "var(--text-secondary)";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <button type="button" data-testid={`byos-browser-login-btn-${providerId}`} disabled={phase === "launching"} onClick={() => void handleLaunch()} style={{ height: "28px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "none", backgroundColor: phase === "error" ? "var(--state-danger)" : "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, cursor: phase === "launching" ? "wait" : "pointer" }}>
          {buttonLabel}
        </button>
      </div>
      {statusMsg && <div style={{ fontSize: "10.5px", color: msgColor }}>{statusMsg}</div>}
      {fallbackCmd && <div style={{ fontSize: "10px", color: "var(--text-muted)" }}>{t("byos.fallbackTerminalHint", "Lệnh dự phòng:")} <code>{fallbackCmd}</code></div>}
    </div>
  );
};
