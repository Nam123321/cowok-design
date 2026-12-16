// @story 16.2
// @implements [5.25] Sequential RightDrawer BYOS Account Connector (Auto-Browser OAuth + Collapsible Terminal + Multi-Account)
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiDecision } from "@/api/decision";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { CowokSelect, type CowokSelectOption } from "@/components/ui/CowokSelect";
import { LlmProviderLogo } from "@/components/ui/LlmProviderLogo";
import { useTranslation } from "@/hooks/useTranslation";
import type { ByosAccountDto, ByosFlagshipProviderId } from "@/lib/validations/decision";
import { ByosAccountActionRow } from "./ByosAccountActionRow";
import { ByosDrawerTerminalPanel } from "./ByosDrawerTerminalPanel";
import { FLAGSHIP_BYOS_PROVIDERS } from "./ByosFlagshipProviderCard";
import { openExternalUrl } from "@/lib/open-external-url";

const DRAWER_Z_INDEX = 10040;
const LOGO_PREVIEW_SIZE = 18;
const ICON_SIZE_SM = 11;
const WEIGHT_SEMIBOLD = 600;
const DESC_LINE_HEIGHT = 1.4;
const ACCOUNT_PROVIDERS = FLAGSHIP_BYOS_PROVIDERS.filter((m) => m.id !== "ollama");

export interface ByosAccountsRightDrawerProps {
  isOpen: boolean;
  initialProviderId: ByosFlagshipProviderId;
  accounts: ByosAccountDto[];
  onClose: () => void;
  onRefreshAccounts: () => void | Promise<void>;
  onSwitchAccount?: (providerId: ByosAccountDto["providerId"], accountId: string) => void | Promise<void>;
  onRenameAccount?: (accountId: string, accountLabel: string) => void | Promise<void>;
  onDisconnectAccount?: (accountId: string) => void | Promise<void>;
}

const INPUT_STYLE: React.CSSProperties = {
  height: "32px",
  padding: "0 10px",
  fontSize: "11.5px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-primary)",
  boxSizing: "border-box",
  width: "100%",
};

interface RetryConnectState {
  providerId: ByosFlagshipProviderId;
  accountLabel: string;
  profileKey?: string;
  authUrl?: string | null;
  fallbackCommand?: string | null;
  isError: boolean;
  errorMessage?: string;
}

function openAuthUrlSafely(url?: string | null) {
  if (!url || typeof window === "undefined") return;
  void openExternalUrl(url);
}

const DrawerHeader: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation();
  return (
    <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--border-subtle)", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "10px", backgroundColor: "var(--bg-subtle)" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("byos.drawerTitle", "Thêm & Quản lý tài khoản AI")}</div>
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)", marginTop: "2px", lineHeight: DESC_LINE_HEIGHT }}>
          {t("byos.drawerDesc", "Khai báo nhanh nhiều tài khoản hoặc hồ sơ tách biệt; chỉ 1 tài khoản hoạt động cho mỗi nhà cung cấp và luôn chuyển thủ công.")}
        </div>
      </div>
      <button type="button" data-testid="byos-drawer-close-btn" aria-label={t("common.close", "Đóng")} onClick={onClose} style={{ border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)", borderRadius: "var(--radius-xs)", width: "26px", height: "26px", cursor: "pointer", flexShrink: 0, fontSize: "14px", lineHeight: 1 }}>×</button>
    </div>
  );
};

async function registerAndAutoLaunchBrowser(params: {
  providerId: ByosFlagshipProviderId;
  accountLabel: string;
  profileKey?: string;
  fallbackErr: string;
}): Promise<{ ok: boolean; pendingRetry: RetryConnectState | null }> {
  try {
    const regRes = await apiDecision.setupByosCli({ providerId: params.providerId, action: "register_account", accountLabel: params.accountLabel, profileKey: params.profileKey });
    if (regRes.data.authenticated) {
      return { ok: true, pendingRetry: null };
    }
    const targetKey = regRes.data.profileKey || params.profileKey;
    const loginRes = await apiDecision.setupByosCli({ providerId: params.providerId, action: "login", profileKey: targetKey });
    openAuthUrlSafely(loginRes.data.authUrl);
    return {
      ok: true,
      pendingRetry: loginRes.data.authenticated
        ? null
        : { providerId: params.providerId, accountLabel: params.accountLabel, profileKey: targetKey, authUrl: loginRes.data.authUrl, fallbackCommand: loginRes.data.fallbackCommand ?? regRes.data.fallbackCommand, isError: false },
    };
  } catch (err) {
    return {
      ok: false,
      pendingRetry: {
        providerId: params.providerId,
        accountLabel: params.accountLabel,
        profileKey: params.profileKey,
        isError: true,
        errorMessage: err instanceof Error ? err.message : params.fallbackErr,
      },
    };
  }
}

async function retryPendingOrFailedConnect(
  state: RetryConnectState,
  fallbackErr: string
): Promise<RetryConnectState | null> {
  if (state.isError) {
    const res = await registerAndAutoLaunchBrowser({ providerId: state.providerId, accountLabel: state.accountLabel, profileKey: state.profileKey, fallbackErr });
    return res.pendingRetry;
  }
  try {
    const probe = await apiDecision.setupByosCli({ providerId: state.providerId, action: "detect", profileKey: state.profileKey });
    if (probe.data.authenticated) return null;
    const loginRes = await apiDecision.setupByosCli({ providerId: state.providerId, action: "login", profileKey: state.profileKey });
    openAuthUrlSafely(loginRes.data.authUrl);
    return loginRes.data.authenticated
      ? null
      : { ...state, authUrl: loginRes.data.authUrl ?? state.authUrl, fallbackCommand: loginRes.data.fallbackCommand ?? state.fallbackCommand, isError: false, errorMessage: undefined };
  } catch (err) {
    return { ...state, isError: true, errorMessage: err instanceof Error ? err.message : fallbackErr };
  }
}

function useDrawerEscapeListener(isOpen: boolean, onClose: () => void) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onEsc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [isOpen, onClose]);
}

function resolveEffectiveAccountAlias(
  rawAlias: string,
  providerId: ByosFlagshipProviderId,
  existingAccounts: ByosAccountDto[]
): string {
  const trimmed = rawAlias.trim();
  if (trimmed) return trimmed;
  const providerTitle = ACCOUNT_PROVIDERS.find((m) => m.id === providerId)?.title ?? providerId;
  const existingCount = existingAccounts.filter((a) => a.providerId === providerId).length;
  return existingCount === 0 ? providerTitle : `${providerTitle} #${existingCount + 1}`;
}

async function submitConnectOrRetry(params: {
  providerId: ByosFlagshipProviderId;
  alias: string;
  profileKey: string;
  existingAccounts: ByosAccountDto[];
  retryState: RetryConnectState | null;
  fallbackErr: string;
}): Promise<{ retryState: RetryConnectState | null; clearInputs: boolean; shouldRefresh: boolean }> {
  if (params.retryState && (params.retryState.isError || !params.alias.trim())) {
    const nextRetry = await retryPendingOrFailedConnect(params.retryState, params.fallbackErr);
    return { retryState: nextRetry, clearInputs: !nextRetry?.isError, shouldRefresh: !nextRetry?.isError };
  }
  const accountLabel = resolveEffectiveAccountAlias(params.alias, params.providerId, params.existingAccounts);
  const res = await registerAndAutoLaunchBrowser({
    providerId: params.providerId,
    accountLabel,
    profileKey: params.profileKey.trim() || undefined,
    fallbackErr: params.fallbackErr,
  });
  return { retryState: res.pendingRetry, clearInputs: res.ok, shouldRefresh: res.ok };
}

function resolveDrawerCtaLabel(
  submitting: boolean,
  isReconnectMode: boolean,
  t: (k: string, fb: string) => string
): string {
  if (submitting) return t("byos.connectingBtn", "Đang kết nối...");
  if (isReconnectMode) return t("byos.reconnectBtn", "Kết nối lại");
  return t("byos.addAndConnectBtn", "Thêm & Kết nối tài khoản");
}

const OAUTH_POLL_INTERVAL_MS = 2500;
const OAUTH_POLL_MAX_TICKS = 36;

function useOAuthCompletionAutoPoll(opts: {
  isOpen: boolean;
  retryState: RetryConnectState | null;
  onAuthenticated: () => void | Promise<void>;
  onClearRetry: () => void;
}) {
  const { isOpen, retryState, onAuthenticated, onClearRetry } = opts;
  const latestRef = useRef({ onAuthenticated, onClearRetry });
  latestRef.current = { onAuthenticated, onClearRetry };

  useEffect(() => {
    if (!isOpen || !retryState || retryState.isError || !retryState.profileKey) return undefined;
    const { providerId, profileKey } = retryState;
    let cancelled = false;
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      ticks += 1;
      if (ticks > OAUTH_POLL_MAX_TICKS) {
        window.clearInterval(timer);
        return;
      }
      void apiDecision
        .setupByosCli({ providerId, action: "detect", profileKey })
        .then((probe) => {
          if (cancelled || !probe.data.authenticated) return;
          window.clearInterval(timer);
          latestRef.current.onClearRetry();
          void latestRef.current.onAuthenticated();
        })
        .catch(() => undefined);
    }, OAUTH_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isOpen, retryState]);
}

function useSequentialDrawerState(props: ByosAccountsRightDrawerProps) {
  const { t } = useTranslation();
  const safeDefault = props.initialProviderId === "ollama" ? "claude" : props.initialProviderId;
  const [providerId, setProviderIdState] = useState<ByosFlagshipProviderId>(safeDefault);
  const [alias, setAliasState] = useState("");
  const [profileKey, setProfileKeyState] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [retryState, setRetryState] = useState<RetryConnectState | null>(null);
  const aliasInputRef = useRef<HTMLInputElement>(null);

  useDrawerEscapeListener(props.isOpen, props.onClose);
  useOAuthCompletionAutoPoll({
    isOpen: props.isOpen,
    retryState,
    onAuthenticated: props.onRefreshAccounts,
    onClearRetry: () => setRetryState(null),
  });
  useEffect(() => {
    if (!props.isOpen) return;
    setProviderIdState(props.initialProviderId === "ollama" ? "claude" : props.initialProviderId);
    setAliasState("");
    setProfileKeyState("");
    setRetryState(null);
  }, [props.isOpen, props.initialProviderId]);

  const setProviderId = (id: ByosFlagshipProviderId) => { setProviderIdState(id); setRetryState(null); };
  const setAlias = (v: string) => { setAliasState(v); setRetryState(null); };
  const setProfileKey = (v: string) => { setProfileKeyState(v); setRetryState(null); };

  const handleSubmitConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    const out = await submitConnectOrRetry({ providerId, alias, profileKey, existingAccounts: props.accounts, retryState, fallbackErr: t("byos.addAccountFailed", "Không thể thêm tài khoản.") });
    setRetryState(out.retryState);
    if (out.clearInputs) { setAliasState(""); setProfileKeyState(""); }
    if (out.shouldRefresh) await props.onRefreshAccounts();
    setSubmitting(false);
  };

  const focusAddAnother = () => {
    setRetryState(null);
    aliasInputRef.current?.focus();
    aliasInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };
  const runRowAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try { await fn(); } catch (err) { setRetryState({ providerId, accountLabel: alias.trim(), isError: true, errorMessage: err instanceof Error ? err.message : "Operation failed" }); }
    finally { setBusyId(null); }
  };

  return { providerId, setProviderId, alias, setAlias, profileKey, setProfileKey, submitting, busyId, retryState, aliasInputRef, handleSubmitConnect, focusAddAnother, runRowAction };
}

const DrawerSavedAccountsList: React.FC<{
  accounts: ByosAccountDto[];
  busyId: string | null;
  onAddAnother: () => void;
  onSwitch: (acc: ByosAccountDto) => void;
  onRename: (id: string, label: string) => void;
  onDisconnect: (id: string) => void;
}> = ({ accounts, busyId, onAddAnother, onSwitch, onRename, onDisconnect }) => {
  const { t } = useTranslation();
  const providerCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const acc of accounts) map.set(acc.providerId, (map.get(acc.providerId) ?? 0) + 1);
    return map;
  }, [accounts]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "7px", paddingTop: "10px", borderTop: "1px solid var(--border-subtle)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {t("byos.savedAccountsHeading", "Tài khoản đã kết nối")} ({accounts.length})
        </div>
        <button type="button" data-testid="byos-drawer-add-another-btn" onClick={onAddAnother} style={{ height: "23px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <BrandIcon name="plus" size={ICON_SIZE_SM} color="currentColor" />
          <span>{t("byos.addAnotherAccountBtn", "Thêm tài khoản")}</span>
        </button>
      </div>
      {accounts.length === 0 ? (
        <div style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{t("byos.noSavedAccountsYet", "Chưa có tài khoản chờ nào cho bộ công cụ này.")}</div>
      ) : (
        accounts.map((acc) => (
          <ByosAccountActionRow key={acc.id} account={acc} sameProviderCount={providerCounts.get(acc.providerId) ?? 1} showProviderLogo busy={busyId === acc.id} testIdPrefix="byos-drawer-account" onSwitch={onSwitch} onRename={onRename} onDisconnect={onDisconnect} />
        ))
      )}
    </div>
  );
};

const DrawerConnectForm: React.FC<{
  providerId: ByosFlagshipProviderId;
  alias: string;
  profileKey: string;
  submitting: boolean;
  retryState: RetryConnectState | null;
  aliasInputRef: React.RefObject<HTMLInputElement | null>;
  onProviderChange: (id: ByosFlagshipProviderId) => void;
  onAliasChange: (v: string) => void;
  onProfileKeyChange: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onRefreshAccounts: () => void | Promise<void>;
}> = (p) => {
  const { t } = useTranslation();
  const selectedMeta = ACCOUNT_PROVIDERS.find((m) => m.id === p.providerId) ?? ACCOUNT_PROVIDERS[0];
  const providerOptions: CowokSelectOption[] = ACCOUNT_PROVIDERS.map((m) => ({ value: m.id, label: m.title }));
  const isReconnectMode = Boolean(p.retryState && (p.retryState.isError || !p.alias.trim()));
  const isDisabled = p.submitting;
  const matchedRetry = p.retryState?.providerId === p.providerId ? p.retryState : null;
  const activeProfileHint = p.profileKey.trim() || matchedRetry?.profileKey || "default";
  const ctaBg = isReconnectMode && p.retryState?.isError ? "var(--state-danger)" : "var(--action-primary)";

  return (
    <form onSubmit={p.onSubmit} style={{ padding: "11px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("byos.addNewAccountHeading", "Thêm tài khoản mới")}</div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <LlmProviderLogo provider={selectedMeta.logoId} size={LOGO_PREVIEW_SIZE} showFrame />
        <div style={{ flex: 1, minWidth: 0 }}>
          <CowokSelect testId="byos-drawer-provider-select" ariaLabel={t("byos.rowProviderLabel", "Nhà cung cấp")} value={p.providerId} options={providerOptions} onChange={(val) => p.onProviderChange(val as ByosFlagshipProviderId)} />
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 125px", gap: "6px" }}>
        <input ref={p.aliasInputRef} type="text" data-testid="byos-drawer-alias-input" disabled={p.submitting} value={p.alias} onChange={(e) => p.onAliasChange(e.target.value)} placeholder={t("byos.aliasInputPlaceholder", "Đặt tên gợi nhớ (vd: Work Claude)")} style={INPUT_STYLE} />
        <input type="text" data-testid="byos-drawer-profile-input" disabled={p.submitting} value={p.profileKey} onChange={(e) => p.onProfileKeyChange(e.target.value)} placeholder={t("byos.profileKeyOptionalPlaceholder", "Mã hồ sơ (tùy chọn)")} style={INPUT_STYLE} />
      </div>
      <button type="submit" data-testid="byos-drawer-connect-btn" disabled={isDisabled} style={{ height: "32px", padding: "0 14px", borderRadius: "var(--radius-xs)", border: "none", backgroundColor: ctaBg, color: "var(--action-primary-fg)", fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, opacity: isDisabled ? 0.65 : 1, cursor: isDisabled ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "6px" }}>
        <BrandIcon name={isReconnectMode ? "refresh" : "plus"} size={ICON_SIZE_SM} color="currentColor" />
        <span>{resolveDrawerCtaLabel(p.submitting, isReconnectMode, t)}</span>
      </button>
      {p.submitting && (
        <div role="status" data-testid="byos-oauth-launching-banner" style={{ padding: "7px 9px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: DESC_LINE_HEIGHT }}>
          {t("byos.launchingOAuthHint", "Đang tạo hồ sơ tách biệt và mở trình duyệt đăng nhập...")}
        </div>
      )}
      {matchedRetry && !matchedRetry.isError && (
        <div data-testid="byos-oauth-waiting-banner" style={{ padding: "7px 9px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontSize: "10.5px", color: "var(--text-secondary)", lineHeight: DESC_LINE_HEIGHT, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
          <span>{t("byos.oauthWaitingHint", "Trình duyệt đăng nhập đã mở — hãy chọn tài khoản Google/AI, ứng dụng sẽ tự động nhận diện sau khi hoàn tất.")}</span>
          {matchedRetry.authUrl && (
            <button type="button" data-testid="byos-oauth-reopen-btn" onClick={() => openAuthUrlSafely(matchedRetry.authUrl)} style={{ height: "22px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)", fontSize: "10px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}>
              {t("byos.reopenBrowserBtn", "Mở lại")}
            </button>
          )}
        </div>
      )}
      {p.retryState?.isError && p.retryState.errorMessage && (
        <div role="alert" data-testid="byos-drawer-error-text" style={{ fontSize: "10.5px", color: "var(--state-danger)", lineHeight: DESC_LINE_HEIGHT }}>
          {p.retryState.errorMessage}
        </div>
      )}
      <ByosDrawerTerminalPanel providerId={p.providerId} profileKey={activeProfileHint} serverFallbackCmd={matchedRetry?.fallbackCommand} onRecheck={p.onRefreshAccounts} />
    </form>
  );
};

export const ByosAccountsRightDrawer: React.FC<ByosAccountsRightDrawerProps> = (props) => {
  const st = useSequentialDrawerState(props);
  if (!props.isOpen) return null;

  const onSwitch = (acc: ByosAccountDto) => void st.runRowAction(acc.id, async () => {
    if (props.onSwitchAccount) await props.onSwitchAccount(acc.providerId, acc.id);
    else { await apiDecision.switchByosAccount({ providerId: acc.providerId, accountId: acc.id }); await props.onRefreshAccounts(); }
  });
  const onRename = (id: string, nextLabel: string) => void st.runRowAction(id, async () => {
    if (props.onRenameAccount) await props.onRenameAccount(id, nextLabel);
    else { await apiDecision.updateByosAccount(id, { accountLabel: nextLabel }); await props.onRefreshAccounts(); }
  });
  const onDisconnect = (id: string) => void st.runRowAction(id, async () => {
    if (props.onDisconnectAccount) await props.onDisconnectAccount(id);
    else { await apiDecision.disconnectByosAccount(id); await props.onRefreshAccounts(); }
  });

  const drawerTree = (
    <div data-testid="byos-accounts-drawer-backdrop" onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }} style={{ position: "fixed", inset: 0, backgroundColor: "var(--bg-overlay)", zIndex: DRAWER_Z_INDEX, display: "flex", justifyContent: "flex-end", fontFamily: "var(--font-sans)" }}>
      <aside role="dialog" aria-modal="true" data-testid="byos-accounts-right-drawer" style={{ width: "min(440px, 92vw)", height: "100vh", backgroundColor: "var(--bg-surface)", borderLeft: "1px solid var(--border-default)", boxShadow: "var(--shadow-lg)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <DrawerHeader onClose={props.onClose} />
        <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px", display: "flex", flexDirection: "column", gap: "12px" }}>
          <DrawerConnectForm providerId={st.providerId} alias={st.alias} profileKey={st.profileKey} submitting={st.submitting} retryState={st.retryState} aliasInputRef={st.aliasInputRef} onProviderChange={st.setProviderId} onAliasChange={st.setAlias} onProfileKeyChange={st.setProfileKey} onSubmit={(e) => void st.handleSubmitConnect(e)} onRefreshAccounts={props.onRefreshAccounts} />
          <DrawerSavedAccountsList accounts={props.accounts} busyId={st.busyId} onAddAnother={st.focusAddAnother} onSwitch={onSwitch} onRename={onRename} onDisconnect={onDisconnect} />
        </div>
      </aside>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(drawerTree, document.body) : drawerTree;
};
