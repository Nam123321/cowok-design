import { useCallback, useEffect, useState } from "react";
import { apiAccount } from "../api/account";
import type {
  AccountSessionState,
  AccountSignInInput,
  AccountUpdateProfileInput,
} from "../lib/validations/account";

const ACCOUNT_CHANGED_EVENT = "cowok:account-changed";
const EXPLICIT_DELETE_KEY = "cowok:account-explicitly-deleted";

const EMPTY_ACCOUNT_STATE: AccountSessionState = {
  signedIn: false,
  hasRegisteredAccount: false,
  account: null,
};

function isExplicitlyDeleted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(EXPLICIT_DELETE_KEY) === "1";
  } catch {
    return false;
  }
}

function setExplicitlyDeleted(deleted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (deleted) window.localStorage.setItem(EXPLICIT_DELETE_KEY, "1");
    else window.localStorage.removeItem(EXPLICIT_DELETE_KEY);
  } catch {
    // ignore storage errors
  }
}

function notifyAccountChanged(next: AccountSessionState): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ACCOUNT_CHANGED_EVENT, { detail: next }));
}

export function useLocalAccount() {
  const [state, setState] = useState<AccountSessionState>(EMPTY_ACCOUNT_STATE);
  const [loading, setLoading] = useState<boolean>(true);
  const [daemonAvailable, setDaemonAvailable] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      let next = await apiAccount.getMe();
      if (!next.signedIn && !next.hasRegisteredAccount && !isExplicitlyDeleted()) {
        try {
          const detected = await apiAccount.autoDetect({ force: false });
          if (detected && typeof detected.signedIn === "boolean") {
            next = detected;
            if (detected.signedIn) notifyAccountChanged(detected);
          }
        } catch {
          // Graceful fallback if OS detection is unavailable
        }
      }
      setState(next);
      setDaemonAvailable(true);
      setError(null);
      return next;
    } catch {
      setDaemonAvailable(false);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    if (typeof window === "undefined") return undefined;
    const onChanged = (ev: Event) => {
      const custom = ev as CustomEvent<AccountSessionState>;
      if (custom.detail && typeof custom.detail.signedIn === "boolean") {
        setState(custom.detail);
        setDaemonAvailable(true);
      }
    };
    window.addEventListener(ACCOUNT_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(ACCOUNT_CHANGED_EVENT, onChanged);
  }, [refresh]);

  const autoDetect = useCallback(async (force = false) => {
    setSaving(true);
    setError(null);
    try {
      const next = await apiAccount.autoDetect({ force });
      if (next.signedIn) setExplicitlyDeleted(false);
      setState(next);
      setDaemonAvailable(true);
      notifyAccountChanged(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : "account_auto_detect_failed");
      throw err;
    } finally {
      setSaving(false);
    }
  }, []);

  const signIn = useCallback(async (input: AccountSignInInput) => {
    setSaving(true);
    setError(null);
    try {
      const next = await apiAccount.signIn(input);
      setExplicitlyDeleted(false);
      setState(next);
      setDaemonAvailable(true);
      notifyAccountChanged(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : "account_sign_in_failed");
      throw err;
    } finally {
      setSaving(false);
    }
  }, []);

  const updateProfile = useCallback(async (input: AccountUpdateProfileInput) => {
    setSaving(true);
    setError(null);
    try {
      const next = await apiAccount.updateProfile(input);
      setState(next);
      setDaemonAvailable(true);
      notifyAccountChanged(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : "account_update_failed");
      throw err;
    } finally {
      setSaving(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await apiAccount.signOut();
      setState(next);
      setDaemonAvailable(true);
      notifyAccountChanged(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : "account_sign_out_failed");
      throw err;
    } finally {
      setSaving(false);
    }
  }, []);

  const deleteAccount = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await apiAccount.deleteAccount();
      setExplicitlyDeleted(true);
      const next: AccountSessionState = {
        signedIn: res.signedIn,
        hasRegisteredAccount: res.hasRegisteredAccount,
        account: res.account,
      };
      setState(next);
      setDaemonAvailable(true);
      notifyAccountChanged(next);
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : "account_delete_failed");
      throw err;
    } finally {
      setSaving(false);
    }
  }, []);

  return { state, loading, daemonAvailable, saving, error, refresh, autoDetect, signIn, updateProfile, signOut, deleteAccount };
}
