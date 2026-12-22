import React, { useEffect, useMemo, useState } from "react";
import { apiPluginCenter } from "../../api/plugin-center";
import { apiSupport } from "../../api/support";
import { apiWorkbenchSettings } from "../../api/workbench-settings";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useLocalAccount } from "../../hooks/useLocalAccount";
import { useTranslation } from "../../hooks/useTranslation";
import type { LocalAccountDto } from "../../lib/validations/account";
import { WORKBENCH_SETTINGS_STORAGE_KEY } from "../../utils/workbench-settings-storage";

const WEIGHT_SEMIBOLD = 600;
const CUSTOM_SALUTATION_VALUE = "__custom__";
const MAX_SALUTATION_LEN = 40;

const CARD_STYLE: React.CSSProperties = {
  padding: "16px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  fontSize: "12px",
  borderRadius: "var(--radius-xs)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  border: "1px solid var(--border-default)",
  boxSizing: "border-box",
};

function clearClientCaches(): void {
  apiSupport.resetSessionCache();
  apiPluginCenter.resetSessionCache();
  apiWorkbenchSettings.resetSessionCache?.();
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.clear();
    } catch {
      // ignore storage errors
    }
  }
}

function getInitials(salutation: string, name: string, email: string): string {
  const source = (name || salutation || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ""}${parts[parts.length - 1][0] || ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function isValidOptionalEmail(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return true;
  const at = clean.indexOf("@");
  return at > 0 && clean.indexOf(".", at) > at + 1 && !/\s/.test(clean);
}

function getSalutationPresets(locale: string, t: (k: string, f: string) => string): Array<{ value: string; label: string }> {
  const base = locale.split("-")[0]?.toLowerCase() || "vi";
  const presets =
    base === "vi"
      ? [
          { value: "Anh", label: t("account.salutationAnh", "Anh") },
          { value: "Chị", label: t("account.salutationChi", "Chị") },
          { value: "Bạn", label: t("account.salutationBan", "Bạn") },
          { value: "Cô", label: t("account.salutationCo", "Cô") },
          { value: "Chú", label: t("account.salutationChu", "Chú") },
        ]
      : [
          { value: "Mr.", label: t("account.salutationMr", "Mr.") },
          { value: "Ms.", label: t("account.salutationMs", "Ms.") },
          { value: "Mx.", label: t("account.salutationMx", "Mx.") },
          { value: "Dr.", label: t("account.salutationDr", "Dr.") },
        ];
  return [
    { value: "", label: t("account.salutationDefault", "Mặc định (bạn / không xưng hô)") },
    ...presets,
    { value: CUSTOM_SALUTATION_VALUE, label: t("account.salutationCustomOption", "Tùy chỉnh...") },
  ];
}

function resolveSelectState(salutation: string, presets: Array<{ value: string; label: string }>) {
  const clean = salutation.trim();
  if (!clean) return { selectVal: "", customVal: "" };
  const exact = presets.some((p) => p.value === clean && p.value !== CUSTOM_SALUTATION_VALUE);
  return exact ? { selectVal: clean, customVal: "" } : { selectVal: CUSTOM_SALUTATION_VALUE, customVal: clean };
}

const AccountProfileHeader: React.FC<{
  account: LocalAccountDto | null;
  signedIn: boolean;
}> = ({ account, signedIn }) => {
  const { t, locale } = useTranslation();
  const fmt = useFormatter({ locale });
  const fullLabel = account
    ? [account.salutation, account.displayName].filter(Boolean).join(" ").trim() || account.displayName
    : "";

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
        <div
          aria-hidden="true"
          style={{
            width: "36px",
            height: "36px",
            borderRadius: "50%",
            backgroundColor: signedIn && account ? "var(--action-primary)" : "var(--bg-subtle)",
            color: signedIn && account ? "var(--action-primary-fg)" : "var(--text-muted)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "13px",
            fontWeight: WEIGHT_SEMIBOLD,
            flexShrink: 0,
          }}
        >
          {signedIn && account ? (
            getInitials(account.salutation, account.displayName, account.email)
          ) : (
            <BrandIcon name="user" size={16} color="currentColor" />
          )}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
            {signedIn && account ? fullLabel : t("account.localProfileTitle", "Hồ sơ cá nhân cục bộ")}
          </div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {signedIn && account
              ? [account.email || t("account.localOnlyModeTag", "Chế độ Local-First (không cần đăng nhập)"), account.updatedAt ? fmt.formatDate(new Date(account.updatedAt).getTime()) : ""]
                  .filter(Boolean)
                  .join(" · ")
              : t("account.localProfileSubtitle", "Không bắt buộc đăng nhập. Chỉ cần nhập tên và cách xưng hô để Cowok Agent chào và làm việc cùng bạn.")}
          </div>
        </div>
      </div>
      <span
        data-testid="account-status-badge"
        style={{
          fontSize: "10.5px",
          fontWeight: WEIGHT_SEMIBOLD,
          padding: "3px 9px",
          borderRadius: "var(--radius-pill)",
          backgroundColor: signedIn ? "var(--state-success-soft)" : "var(--bg-subtle)",
          color: signedIn ? "var(--state-success)" : "var(--text-secondary)",
        }}
      >
        {signedIn ? t("account.statusSavedLocal", "Đã lưu trên máy") : t("account.statusLocalGuest", "Chế độ Local")}
      </span>
    </div>
  );
};

export const AccountSettingsPane: React.FC<{ onClearLicense: () => void }> = ({ onClearLicense }) => {
  const { t, locale } = useTranslation();
  const { state, saving, error, autoDetect, signIn, updateProfile, deleteAccount } = useLocalAccount();
  const presets = useMemo(() => getSalutationPresets(locale, t), [locale, t]);

  const activeAccount = state.signedIn ? state.account : null;
  const initialSal = resolveSelectState(activeAccount?.salutation || "", presets);

  const [salutationMode, setSalutationMode] = useState(initialSal.selectVal);
  const [customSalutation, setCustomSalutation] = useState(initialSal.customVal);
  const [draftName, setDraftName] = useState(activeAccount?.displayName || "");
  const [draftEmail, setDraftEmail] = useState(activeAccount?.email || "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const resolved = resolveSelectState(activeAccount?.salutation || "", presets);
    setSalutationMode(resolved.selectVal);
    setCustomSalutation(resolved.customVal);
    setDraftName(activeAccount?.displayName || "");
    setDraftEmail(activeAccount?.email || "");
  }, [activeAccount, presets]);

  const effectiveSalutation = useMemo(
    () => (salutationMode === CUSTOM_SALUTATION_VALUE ? customSalutation.trim() : salutationMode.trim()),
    [salutationMode, customSalutation]
  );

  const greetingTarget = [effectiveSalutation, draftName.trim()].filter(Boolean).join(" ").trim();
  const greetingPreview = greetingTarget
    ? t("chat.welcomeGreetingPersonalized", "Chào {{user}}! Tôi là cowok Agent. Tôi đã sẵn sàng đồng hành cùng {{user}} xây dựng hệ thống thiết kế và luồng người dùng 2D DAG. Bạn có thể kéo thả đỉnh trên đồ thị, kết nối các màn hình hoặc bôi đen chữ để Quote nhanh vào khung nhập liệu.").replaceAll("{{user}}", greetingTarget)
    : t("chat.welcomeGreeting", "Chào bạn! Tôi là cowok Agent. Tôi đã sẵn sàng đồng hành cùng bạn xây dựng hệ thống thiết kế và luồng người dùng 2D DAG. Bạn có thể kéo thả đỉnh trên đồ thị, kết nối các màn hình hoặc bôi đen chữ để Quote nhanh vào khung nhập liệu.");

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = draftName.trim();
    const cleanEmail = draftEmail.trim();
    if (!cleanName && !cleanEmail) {
      setValidationError(t("account.displayNameRequiredError", "Vui lòng nhập tên hiển thị của bạn."));
      return;
    }
    if (!isValidOptionalEmail(cleanEmail)) {
      setValidationError(t("account.invalidEmailError", "Vui lòng nhập địa chỉ email hợp lệ."));
      return;
    }
    setValidationError(null);
    setNotice(null);
    try {
      if (activeAccount) {
        await updateProfile({
          displayName: cleanName || activeAccount.displayName,
          salutation: effectiveSalutation,
          email: cleanEmail,
        });
      } else {
        await signIn({
          displayName: cleanName,
          salutation: effectiveSalutation,
          email: cleanEmail,
          workspaceRole: "owner",
        });
      }
      setNotice(t("account.localProfileSavedNotice", "Đã lưu tên và cách xưng hô vào SQLite trên máy."));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t("account.saveProfileError", "Không thể lưu hồ sơ cục bộ."));
    }
  };

  const handleAutoDetect = async () => {
    setValidationError(null);
    setNotice(null);
    try {
      const next = await autoDetect(true);
      setNotice(
        next.signedIn && next.account
          ? t("account.detectedLocalNotice", "Đã tự động nhận diện tài khoản trên máy.")
          : t("account.detectLocalEmptyNotice", "Không tìm thấy thông tin người dùng trên máy. Bạn có thể nhập thủ công.")
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t("account.saveProfileError", "Không thể lưu hồ sơ cục bộ."));
    }
  };

  const handleDelete = async () => {
    clearClientCaches();
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(WORKBENCH_SETTINGS_STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
    }
    onClearLicense();
    await deleteAccount();
    setNotice(t("account.localProfileDeletedNotice", "Đã xóa hồ sơ cá nhân cục bộ khỏi thiết bị này."));
  };

  return (
    <div data-testid="settings-pane-account" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div data-testid="account-session-card" style={CARD_STYLE}>
        <AccountProfileHeader account={state.account} signedIn={state.signedIn} />
        <form onSubmit={(e) => void handleSave(e)} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px", alignItems: "end" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <label htmlFor="account-salutation-select" style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
                {t("account.salutationLabel", "Cách xưng hô")}
              </label>
              <select
                id="account-salutation-select"
                data-testid="account-salutation-select"
                value={salutationMode}
                onChange={(e) => setSalutationMode(e.target.value)}
                style={INPUT_STYLE}
              >
                {presets.map((item) => (
                  <option key={item.value || "__default"} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            {salutationMode === CUSTOM_SALUTATION_VALUE && (
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <label htmlFor="account-salutation-custom" style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
                  {t("account.salutationCustomLabel", "Xưng hô tùy chỉnh")}
                </label>
                <input
                  id="account-salutation-custom"
                  data-testid="account-salutation-custom"
                  type="text"
                  maxLength={MAX_SALUTATION_LEN}
                  value={customSalutation}
                  onChange={(e) => setCustomSalutation(e.target.value)}
                  placeholder={t("account.salutationCustomPlaceholder", "VD: Sếp, Bác, Thầy...")}
                  style={INPUT_STYLE}
                />
              </div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <label htmlFor="account-signin-name" style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
                {t("settings.accountDisplayNameLabel", "Tên hiển thị")}
              </label>
              <input
                id="account-signin-name"
                data-testid="account-signin-name"
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder={t("account.displayNamePlaceholder", "Minh")}
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <label htmlFor="account-signin-email" style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
                {t("account.optionalEmailLabel", "Email (tùy chọn)")}
              </label>
              <input
                id="account-signin-email"
                data-testid="account-signin-email"
                type="email"
                value={draftEmail}
                onChange={(e) => setDraftEmail(e.target.value)}
                placeholder="name@company.com"
                style={INPUT_STYLE}
              />
            </div>
          </div>

          <div
            data-testid="account-greeting-preview"
            style={{
              padding: "10px 12px",
              borderRadius: "var(--radius-xs)",
              backgroundColor: "var(--bg-subtle)",
              border: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: "4px",
            }}
          >
            <span style={{ fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-muted)" }}>
              {t("account.greetingPreviewLabel", "Xem trước lời chào của Cowok Agent")}
            </span>
            <span style={{ fontSize: "11.5px", color: "var(--text-primary)", lineHeight: 1.45 }}>
              {greetingPreview.split(".")[0]}.
            </span>
          </div>

          {validationError && (
            <div role="alert" style={{ fontSize: "11px", color: "var(--state-danger)" }}>
              {validationError}
            </div>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="submit"
              data-testid="account-signin-submit-btn"
              disabled={saving}
              className="cowok-btn cowok-btn-primary"
              style={{
                height: "34px",
                padding: "0 16px",
                fontSize: "11.5px",
                fontWeight: WEIGHT_SEMIBOLD,
                borderRadius: "var(--radius-xs)",
                cursor: saving ? "wait" : "pointer",
              }}
            >
              {saving ? t("common.saving", "Đang lưu...") : t("account.saveProfileBtn", "Lưu hồ sơ")}
            </button>

            {!activeAccount && (
              <button
                type="button"
                data-testid="account-detect-local-btn"
                disabled={saving}
                onClick={() => void handleAutoDetect()}
                className="cowok-btn cowok-btn-secondary"
                style={{
                  height: "34px",
                  padding: "0 12px",
                  fontSize: "11.5px",
                  fontWeight: WEIGHT_SEMIBOLD,
                  borderRadius: "var(--radius-xs)",
                  cursor: saving ? "wait" : "pointer",
                }}
              >
                {t("account.detectLocalBtn", "Tự nhận diện từ máy")}
              </button>
            )}

            {activeAccount && !confirmDelete && (
              <button
                type="button"
                data-testid="account-delete-btn"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                className="cowok-btn cowok-btn-secondary"
                style={{
                  height: "34px",
                  padding: "0 12px",
                  fontSize: "11.5px",
                  fontWeight: WEIGHT_SEMIBOLD,
                  borderRadius: "var(--radius-xs)",
                  cursor: "pointer",
                  color: "var(--state-danger)",
                  borderColor: "var(--state-danger)",
                }}
              >
                {t("account.deleteLocalProfileBtn", "Xóa hồ sơ cục bộ")}
              </button>
            )}

            {activeAccount && confirmDelete && (
              <div
                data-testid="account-delete-confirm-bar"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "4px 8px",
                  borderRadius: "var(--radius-xs)",
                  backgroundColor: "var(--state-danger-soft)",
                  border: "1px solid var(--state-danger)",
                }}
              >
                <span style={{ fontSize: "11px", color: "var(--state-danger)", fontWeight: WEIGHT_SEMIBOLD }}>
                  {t("settings.accountDeleteConfirmPrompt", "Xác nhận xóa hồ sơ khỏi máy?")}
                </span>
                <button
                  type="button"
                  data-testid="account-delete-confirm-btn"
                  disabled={saving}
                  onClick={() => {
                    setConfirmDelete(false);
                    void handleDelete();
                  }}
                  style={{
                    padding: "3px 8px",
                    fontSize: "10.5px",
                    fontWeight: WEIGHT_SEMIBOLD,
                    borderRadius: "var(--radius-xs)",
                    border: "none",
                    backgroundColor: "var(--state-danger)",
                    color: "var(--action-primary-fg)",
                    cursor: "pointer",
                  }}
                >
                  {t("settings.accountDeleteConfirmBtn", "Xác nhận xóa")}
                </button>
                <button
                  type="button"
                  data-testid="account-delete-cancel-btn"
                  onClick={() => setConfirmDelete(false)}
                  style={{
                    padding: "3px 8px",
                    fontSize: "10.5px",
                    borderRadius: "var(--radius-xs)",
                    border: "1px solid var(--border-default)",
                    backgroundColor: "var(--bg-surface)",
                    color: "var(--text-primary)",
                    cursor: "pointer",
                  }}
                >
                  {t("common.cancel", "Hủy")}
                </button>
              </div>
            )}
          </div>
        </form>

        {(notice || error) && (
          <div role="status" data-testid="account-session-notice" style={{ fontSize: "11px", color: error ? "var(--state-danger)" : "var(--text-secondary)" }}>
            {error || notice}
          </div>
        )}
      </div>

      <div data-testid="account-cloud-boundary-card" style={{ ...CARD_STYLE, gap: "6px", backgroundColor: "var(--bg-subtle)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          <BrandIcon name="shield" size={13} color="var(--text-secondary)" />
          <span>{t("account.cloudBoundaryTitle", "Khi nào mới cần đăng nhập Cloud?")}</span>
        </div>
        <p style={{ margin: 0, fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.5 }}>
          {t("account.cloudBoundaryDesc", "Khi dùng BYOS CLI hoặc API Key cục bộ, Cowok Design chạy hoàn toàn trên máy mà không cần tài khoản Cloud. Đăng nhập Cloud (OIDC) chỉ kích hoạt nếu bạn bật đồng bộ đa máy, Hosted Credits hoặc nhóm Team.")}
        </p>
      </div>
    </div>
  );
};
