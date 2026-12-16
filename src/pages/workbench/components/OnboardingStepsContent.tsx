// @story 04.2, 04.3, 08.7
// @implements Gate H6 (4-Step Onboarding: BYOS CLI + Multi-Provider BYOK -> Model Visibility -> Workspace/Vault -> Permissions)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { LlmProviderLogo } from "../../../components/ui/LlmProviderLogo";
import {
  ModelVisibilitySelector,
  type ModelVisibilityBatchItem,
} from "../../../components/workbench/ModelVisibilitySelector";
import { DecisionEngineOnboardingCard } from "../../../features/chat-vault/DecisionEngineOnboardingCard";
import { SettingsDetectedProvidersPanel } from "./SettingsDetectedProvidersPanel";
import type { SelectableChatModel } from "../../../hooks/useDoctorProvidersUsage";
import { useTranslation } from "../../../hooks/useTranslation";
import type {
  ByosAccountDto,
  DecisionConfigDto,
  DecisionModelId,
} from "../../../lib/validations/decision";
import type {
  CliDiagnosticItem,
  DoctorModelOption,
} from "../../../lib/validations/workbench-settings";

export interface VerifiedByokProviderItem {
  providerId: string;
  providerLabel: string;
  apiKey: string;
  message: string;
  discoveredModels: DoctorModelOption[];
}

export interface OnboardingStepsContentProps {
  currentStep: number;
  loadingDoctor: boolean;
  cliItems: CliDiagnosticItem[];
  selectedCli: string;
  onSelectCli: (id: string) => void;
  onRefreshDoctor: () => void;
  workspaceMode: "sandboxed" | "linked";
  onChangeWorkspaceMode: (mode: "sandboxed" | "linked") => void;
  storageMode: "vault_0600" | "ram_only";
  onChangeStorageMode: (mode: "vault_0600" | "ram_only") => void;
  permissionLevel: "auto_sandbox" | "ask_risky" | "ask_all";
  onChangePermissionLevel: (level: "auto_sandbox" | "ask_risky" | "ask_all") => void;
  // Step 1 BYOS & Multi-Provider BYOK enhancements
  autoConnectedCliIds?: string[];
  probingCliId?: string | null;
  onProbeCli?: (id: string) => void;
  byokProvider?: string;
  onChangeByokProvider?: (provider: string) => void;
  byokApiKey?: string;
  onChangeByokApiKey?: (key: string) => void;
  isVerifyingByok?: boolean;
  onVerifyByok?: () => void;
  byokVerifyStatus?: { valid: boolean; message: string } | null;
  verifiedByokProviders?: VerifiedByokProviderItem[];
  onRemoveVerifiedByok?: (providerId: string) => void;
  // Step 2 Model Visibility Picker
  availableModels?: SelectableChatModel[];
  disabledModelIds?: Set<string>;
  onToggleModelVisibility?: (model: SelectableChatModel, enabled: boolean) => void;
  onBatchToggleModels?: (models: SelectableChatModel[], enabled: boolean) => void;
  onBatchUpdateModels?: (updates: ModelVisibilityBatchItem[]) => void;
  // Step 4 Optional Ecosystem & Motion Repo Setup
  selectedOptionalPacks?: string[];
  onToggleOptionalPack?: (packId: string) => void;
  // Story 16.2: 1-Click BYOS ManualOnly & Unified Decision Engine Group
  byosAccounts?: ByosAccountDto[];
  settingUpByosId?: string | null;
  byosSetupNotice?: string | null;
  onOneClickByosSetup?: (providerId: "agy" | "claude" | "codex", action?: "detect" | "install" | "login") => void;
  onSwitchByosAccount?: (providerId: string, accountId: string) => void;
  onRefreshByosAccounts?: () => void | Promise<void>;
  decisionConfig?: DecisionConfigDto;
  onToggleDecisionLocalOnly?: (next: boolean) => void;
  onSelectDecisionModel?: (model: DecisionModelId) => void;
  onDecisionConfigUpdated?: (cfg: DecisionConfigDto) => void;
}

const cardStyle = (active: boolean): React.CSSProperties => ({
  padding: "12px",
  borderRadius: "var(--radius-sm)",
  border: `1px solid ${active ? "var(--action-primary)" : "var(--border-default)"}`,
  backgroundColor: active ? "var(--bg-selected)" : "var(--bg-subtle)",
  cursor: "pointer",
  transition: "all var(--duration-fast, 150ms)",
});

export const OnboardingStepsContent: React.FC<OnboardingStepsContentProps> = (p) => {
  const { t } = useTranslation();

  if (p.currentStep === 1) {
    const autoConnectedIds = p.autoConnectedCliIds || [];
    const readyTools = p.cliItems.filter((c) => c.installed && (c.authenticated || autoConnectedIds.includes(c.id)));
    const setupTools = p.cliItems.filter((c) => c.installed && !c.authenticated && !autoConnectedIds.includes(c.id));
    const moreTools = p.cliItems.filter((c) => !c.installed);

    const byokProvider = p.byokProvider || "openai";
    const byokApiKey = p.byokApiKey || "";
    const isVerifyingByok = p.isVerifyingByok || false;
    const verifiedProviders = p.verifiedByokProviders || [];

    const getPlaceholder = (provider: string) => {
      switch (provider) {
        case "anthropic":
          return "sk-ant-api03-...";
        case "gemini":
          return "AIzaSy...";
        case "deepseek":
          return "sk-...";
        case "openrouter":
          return "sk-or-...";
        default:
          return "sk-...";
      }
    };

    return (
      <div data-testid="unified-provider-groups" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        {/* 1. Unified Block 1: Local BYOS Providers (Flagship Bento Grid + Non-Tech Install + Manual Switch) */}
        <SettingsDetectedProvidersPanel
          readyTools={readyTools}
          setupTools={setupTools}
          moreTools={moreTools}
          connectedIds={autoConnectedIds}
          loading={p.loadingDoctor}
          probingId={p.probingCliId ?? null}
          onToggleConnect={(tool) => p.onSelectCli(tool.id)}
          onRecheckAll={p.onRefreshDoctor}
          onProbeTool={(id) => p.onProbeCli?.(id)}
          byosAccounts={p.byosAccounts || []}
          byosSetupNotice={p.byosSetupNotice}
          onSwitchByosAccount={(pid, aid) => p.onSwitchByosAccount?.(pid, aid)}
          onRefreshByosAccounts={p.onRefreshByosAccounts}
        />

        {/* 2. Secondary Section: Multi-Provider BYOK API Keys */}
        <div
          data-testid="onboarding-byok-card"
          style={{
            padding: "12px",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-surface)",
            display: "flex",
            flexDirection: "column",
            gap: "10px",
          }}
        >
          <div>
            <h4 style={{ margin: 0, fontSize: "12.5px", fontWeight: 600, color: "var(--text-primary)" }}>
              {t("onboarding.byokSectionTitle", "2. Hoặc kết nối bằng Khóa API của bạn (BYOK)")}
            </h4>
            <p style={{ margin: "3px 0 0 0", fontSize: "11px", color: "var(--text-secondary)" }}>
              {t(
                "onboarding.byokMultiSectionDesc",
                "Bạn có thể thêm nhiều nhà cung cấp LLM khác nhau (Google Gemini, OpenAI, Anthropic, DeepSeek, OpenRouter). Sang Bước 2 để tick chọn các mô hình hiển thị trên khung Chat."
              )}
            </p>
          </div>

          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <LlmProviderLogo provider={byokProvider} size={20} showFrame />
            <select
              data-testid="byok-provider-select"
              value={byokProvider}
              onChange={(e) => p.onChangeByokProvider?.(e.target.value)}
              className="cowok-input"
              style={{
                height: "34px",
                padding: "0 10px",
                fontSize: "12px",
                borderRadius: "var(--radius-xs)",
                border: "1px solid var(--border-default)",
                backgroundColor: "var(--bg-workspace)",
                color: "var(--text-primary)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                lineHeight: 1,
              }}
            >
              <option value="openai">{t("onboarding.providerOpenAi", "OpenAI")}</option>
              <option value="anthropic">{t("onboarding.providerAnthropic", "Anthropic Claude")}</option>
              <option value="gemini">{t("onboarding.providerGemini", "Google Gemini")}</option>
              <option value="deepseek">{t("onboarding.providerDeepseek", "DeepSeek")}</option>
              <option value="openrouter">{t("onboarding.providerOpenRouter", "OpenRouter")}</option>
            </select>

            <div style={{ display: "flex", flex: 1, minWidth: "220px", gap: "6px" }}>
              <input
                type="password"
                data-testid="byok-api-key-input"
                value={byokApiKey}
                onChange={(e) => p.onChangeByokApiKey?.(e.target.value)}
                placeholder={getPlaceholder(byokProvider)}
                className="cowok-input"
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: "34px",
                  padding: "0 12px",
                  fontSize: "11.5px",
                  fontFamily: "var(--font-mono)",
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--border-default)",
                  backgroundColor: "var(--bg-workspace)",
                  color: "var(--text-primary)",
                  boxSizing: "border-box",
                }}
              />

              <button
                type="button"
                data-testid="byok-verify-btn"
                disabled={isVerifyingByok || !byokApiKey.trim()}
                onClick={p.onVerifyByok}
                style={{
                  height: "34px",
                  padding: "0 14px",
                  borderRadius: "var(--radius-xs)",
                  border: "none",
                  backgroundColor: "var(--action-primary)",
                  color: "var(--action-primary-fg)",
                  fontSize: "11.5px",
                  fontWeight: 600,
                  cursor: isVerifyingByok || !byokApiKey.trim() ? "not-allowed" : "pointer",
                  opacity: isVerifyingByok || !byokApiKey.trim() ? 0.6 : 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  lineHeight: 1,
                  whiteSpace: "nowrap",
                  gap: "5px",
                }}
              >
                <BrandIcon name="plus" size={11} color="currentColor" />
                <span>
                  {isVerifyingByok
                    ? t("onboarding.verifying", "Đang kiểm tra...")
                    : verifiedProviders.length > 0
                      ? t("onboarding.verifyAddMoreBtn", "Thêm nhà cung cấp")
                      : t("onboarding.verifyAddBtn", "Xác thực & Thêm")}
                </span>
              </button>
            </div>
          </div>

          {p.byokVerifyStatus && (
            <div
              data-testid="byok-verify-status"
              style={{
                fontSize: "11px",
                color: p.byokVerifyStatus.valid ? "var(--state-success)" : "var(--state-danger)",
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <BrandIcon name={p.byokVerifyStatus.valid ? "check-circle" : "alert-triangle"} size={13} color="currentColor" />
              <span>{p.byokVerifyStatus.message}</span>
            </div>
          )}

          {/* Added Multi-Provider BYOK List */}
          {verifiedProviders.length > 0 && (
            <div
              data-testid="byok-added-providers-list"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "6px",
                padding: "8px 10px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-subtle)",
              }}
            >
              <div style={{ fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>
                {t("onboarding.byokAddedListTitle", "Nhà cung cấp API đã xác thực")} ({verifiedProviders.length}) —{" "}
                <span style={{ fontWeight: 400, color: "var(--text-muted)" }}>
                  {t("onboarding.byokCanAddMoreHint", "chọn nhà cung cấp khác phía trên để thêm tiếp")}
                </span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                {verifiedProviders.map((prov) => (
                  <div
                    key={prov.providerId}
                    data-testid={`byok-added-provider-${prov.providerId}`}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "4px 8px",
                      borderRadius: "var(--radius-pill)",
                      backgroundColor: "var(--state-success-soft)",
                      border: "1px solid var(--state-success)",
                      color: "var(--state-success)",
                      fontSize: "11px",
                      fontWeight: 600,
                    }}
                  >
                    <BrandIcon name="check-circle" size={12} color="currentColor" />
                    <span>{prov.providerLabel}</span>
                    {prov.discoveredModels.length > 0 && (
                      <span style={{ fontSize: "10px", opacity: 0.85 }}>
                        · {prov.discoveredModels.length} models
                      </span>
                    )}
                    {p.onRemoveVerifiedByok && (
                      <button
                        type="button"
                        data-testid={`byok-remove-provider-${prov.providerId}`}
                        aria-label={`${t("common.remove", "Xóa")} ${prov.providerLabel}`}
                        onClick={() => p.onRemoveVerifiedByok?.(prov.providerId)}
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "inherit",
                          cursor: "pointer",
                          padding: "0 2px",
                          fontSize: "12px",
                          lineHeight: 1,
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 3. Group 3: Decision Engine (TypeSafe JEV & Google Decision Engine + Local-Only Offline) */}
        <DecisionEngineOnboardingCard
          enterpriseLocalOnlyLock={(p.decisionConfig?.decisionMode ?? "local_only") === "local_only"}
          onToggleLocalOnlyLock={(next) => p.onToggleDecisionLocalOnly?.(next)}
          selectedModel={p.decisionConfig?.selectedDecisionModel ?? "typesafe_jev"}
          onSelectModel={(model) => p.onSelectDecisionModel?.(model)}
          activeStatus={p.decisionConfig?.activeStatus}
          hasConfiguredKey={p.decisionConfig?.hasConfiguredKey ?? false}
          maskedKeyHint={p.decisionConfig?.maskedKeyHint ?? null}
          vaultMode={p.storageMode}
          onConfigUpdated={p.onDecisionConfigUpdated}
        />
      </div>
    );
  }

  // Step 2: Model Visibility Picker (show all available models from BYOS + BYOK so user can tick/untick for Chat Input)
  if (p.currentStep === 2) {
    return (
      <div data-testid="onboarding-step-models" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: "13.5px", fontWeight: 600, color: "var(--text-primary)" }}>
            {t("onboarding.step2ModelsTitle", "2. Chọn mô hình AI hiển thị trên khung Chat")}
          </h3>
          <p style={{ margin: "4px 0 0 0", fontSize: "11.5px", color: "var(--text-secondary)", lineHeight: 1.45 }}>
            {t(
              "onboarding.step2ModelsDesc",
              "Tick chọn các mô hình bạn muốn dùng cho dự án và bỏ tick những mô hình không cần thiết để danh sách khung Chat luôn gọn gàng. Bạn có thể bật/tắt lại bất cứ lúc nào trong Cài đặt → Mô hình AI."
            )}
          </p>
        </div>

        <ModelVisibilitySelector
          models={p.availableModels || []}
          disabledIds={p.disabledModelIds || new Set()}
          onToggleModel={(model, enabled) => p.onToggleModelVisibility?.(model, enabled)}
          onBatchToggle={(models, enabled) => p.onBatchToggleModels?.(models, enabled)}
          onBatchUpdates={(updates) => p.onBatchUpdateModels?.(updates)}
          testIdPrefix="onboarding-models"
        />
      </div>
    );
  }

  // Step 3: Workspace & Vault Storage Mode
  if (p.currentStep === 3) {
    return (
      <div>
        <h3 style={{ margin: 0, fontSize: "13.5px", fontWeight: 600 }}>
          {t("onboarding.step3WorkspaceTitle", "3. Không gian làm việc & Cơ chế bảo mật lưu trữ")}
        </h3>
        <p style={{ margin: "4px 0 16px 0", fontSize: "11.5px", color: "var(--text-secondary)" }}>
          {t("onboarding.step2Desc", "Định cấu hình cách thức lưu trữ dữ liệu dự án và token bảo mật")}
        </p>

        <div style={{ marginBottom: "16px" }}>
          <label style={{ display: "block", fontSize: "11.5px", fontWeight: 600, marginBottom: "8px" }}>
            {t("onboarding.workspaceModeLabel", "Chế độ Workspace:")}
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
            <div onClick={() => p.onChangeWorkspaceMode("sandboxed")} style={cardStyle(p.workspaceMode === "sandboxed")}>
              <div style={{ fontSize: "12px", fontWeight: 600 }}>{t("onboarding.wsSandboxed", "Sandbox Tự Quản Lý (Khuyên dùng)")}</div>
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                {t("onboarding.wsSandboxedDesc", "Tự động phân vùng isolated trong .cowok-design/projects/ với HMAC token")}
              </div>
            </div>
            <div onClick={() => p.onChangeWorkspaceMode("linked")} style={cardStyle(p.workspaceMode === "linked")}>
              <div style={{ fontSize: "12px", fontWeight: 600 }}>{t("onboarding.wsLinked", "Liên Kết Thư Mục Local")}</div>
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                {t("onboarding.wsLinkedDesc", "Chọn một thư mục mã nguồn hiện có trên máy (hỗ trợ Git repo)")}
              </div>
            </div>
          </div>
        </div>

        <div>
          <label style={{ display: "block", fontSize: "11.5px", fontWeight: 600, marginBottom: "8px" }}>
            {t("onboarding.storageLabel", "Cơ chế lưu trữ Secret & API Keys:")}
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
            <div onClick={() => p.onChangeStorageMode("vault_0600")} style={cardStyle(p.storageMode === "vault_0600")}>
              <div style={{ fontSize: "12px", fontWeight: 600 }}>{t("onboarding.vaultTitle", "Daemon 0600 Vault (Bền vững)")}</div>
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                {t("onboarding.vaultDesc", "Lưu trong SQLite / Vault quyền 0600 của Daemon, giữ nguyên qua các lần khởi động lại")}
              </div>
            </div>
            <div onClick={() => p.onChangeStorageMode("ram_only")} style={cardStyle(p.storageMode === "ram_only")}>
              <div style={{ fontSize: "12px", fontWeight: 600 }}>{t("onboarding.ramOnlyTitle", "RAM Only (Tạm thời)")}</div>
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                {t("onboarding.ramOnlyDesc", "Chỉ giữ trong phiên làm việc hiện tại, tự hủy khi đóng tab")}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Step 4: Permissions & Launch
  const permissionItems: Array<{ id: "auto_sandbox" | "ask_risky" | "ask_all"; title: string; desc: string }> = [
    {
      id: "auto_sandbox",
      title: t("onboarding.permAuto", "Tự động trong Sandbox (Khuyên dùng)"),
      desc: t("onboarding.permAutoDesc", "Tự động ghi các file preview, HTML/CSS, và snapshot trong phạm vi dự án an toàn."),
    },
    {
      id: "ask_risky",
      title: t("onboarding.permRisky", "Hỏi khi thao tác rủi ro cao"),
      desc: t("onboarding.permRiskyDesc", "Chỉ hiện hộp thoại xác nhận khi ghi đè mã nguồn gốc hoặc chạy lệnh terminal."),
    },
    {
      id: "ask_all",
      title: t("onboarding.permAll", "Luôn hỏi xác nhận (Nghiêm ngặt)"),
      desc: t("onboarding.permAllDesc", "Yêu cầu click Duyệt thủ công cho mọi thay đổi DAG, patch và code generation."),
    },
  ];

  const builtinPacks = [
    t("onboarding.builtinPackLessons", "23 Design Lessons & Pattern Library"),
    t("onboarding.builtinPackSkills", "24 Craft Skills (Design-Craft SSOT)"),
    t("onboarding.builtinPackMotionSvg", "Motion 60fps & SVG Diagram Recipes"),
    t("onboarding.builtinPackAwesomeRe", "301 Mẫu tham chiếu Awesome-RE"),
  ];

  const optionalPackItems: Array<{ id: string; title: string; repoLabel: string; desc: string }> = [
    {
      id: "react-three-fiber-3d",
      title: t("onboarding.packR3f", "React Three Fiber 3D Stage"),
      repoLabel: "pmndrs/react-three-fiber (MIT)",
      desc: t("onboarding.packR3fDesc", "Bật gói 3D WebGL stage cho các sản phẩm flagship khi xuất mã React."),
    },
    {
      id: "auto-install-host-mcp",
      title: t("onboarding.packAutoMcp", "Tự động cài MCP cho Antigravity / Claude / Codex / OpenCode / Cursor"),
      repoLabel: "cowok-design mcp install --host ...",
      desc: t("onboarding.packAutoMcpDesc", "Ghi cấu hình MCP có SHA-256 backup để các IDE agent kết nối cowok-design ngay."),
    },
  ];
  const selectedPacks = new Set(p.selectedOptionalPacks || []);

  return (
    <div>
      <h3 style={{ margin: 0, fontSize: "13.5px", fontWeight: 600 }}>
        {t("onboarding.step4PermTitle", "4. Quyền hạn thực thi & Gói mở rộng Workbench")}
      </h3>
      <p style={{ margin: "4px 0 12px 0", fontSize: "11.5px", color: "var(--text-secondary)" }}>
        {t("onboarding.step3Desc", "Chọn mức độ tự động phê duyệt khi Agent can thiệp vào mã nguồn và file hệ thống")}
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        {permissionItems.map((item) => {
          const isChecked = p.permissionLevel === item.id;
          return (
            <div
              key={item.id}
              onClick={() => p.onChangePermissionLevel(item.id)}
              style={{ ...cardStyle(isChecked), padding: "10px 14px", display: "flex", alignItems: "flex-start", gap: "12px" }}
            >
              <input
                type="radio"
                name="permissionLevel"
                checked={isChecked}
                onChange={() => p.onChangePermissionLevel(item.id)}
                style={{
                  marginTop: "2px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  lineHeight: 1,
                }}
              />
              <div>
                <div style={{ fontSize: "12px", fontWeight: 600 }}>{item.title}</div>
                <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "2px" }}>{item.desc}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Built-in Ready Ecosystem & Opt-in Add-ons */}
      <div
        data-testid="onboarding-optional-ecosystem-repos"
        style={{
          marginTop: "14px",
          padding: "12px",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--border-default)",
          backgroundColor: "var(--bg-subtle)",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
            {t("onboarding.ecosystemTitle", "Gói Kỹ năng & Kho Thư viện Mở rộng (Tùy chọn)")}
          </div>
          <span
            style={{
              fontSize: "10.5px",
              fontWeight: 600,
              padding: "2px 8px",
              borderRadius: "var(--radius-pill)",
              backgroundColor: "var(--state-success-soft)",
              color: "var(--state-success)",
            }}
          >
            {t("onboarding.builtinReadyPill", "Đã cài sẵn: 23 Lessons · 24 Skills · 301 Awesome-RE")}
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <div style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: 1.4 }}>
            {t("onboarding.builtinSectionHint", "Đã tích hợp sẵn trong bộ cài (không cần thao tác thêm):")}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
            {builtinPacks.map((label) => (
              <span
                key={label}
                style={{
                  fontSize: "10.5px",
                  fontWeight: 500,
                  padding: "3px 8px",
                  borderRadius: "var(--radius-xs)",
                  backgroundColor: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                {label}
              </span>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "6px", borderTop: "1px solid var(--border-subtle)", paddingTop: "8px" }}>
          <div style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: 1.4 }}>
            {t("onboarding.optInAddonsHint", "Chọn thêm nếu bạn muốn bật 3D Stage hoặc tự động cấu hình MCP cho IDE:")}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            {optionalPackItems.map((pack) => {
              const active = selectedPacks.has(pack.id);
              return (
                <label
                  key={pack.id}
                  data-testid={`onboarding-pack-${pack.id}`}
                  style={{
                    ...cardStyle(active),
                    padding: "8px 10px",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "8px",
                    backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={() => p.onToggleOptionalPack?.(pack.id)}
                    style={{ marginTop: "2px", flexShrink: 0 }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "11.5px", fontWeight: 600, color: "var(--text-primary)" }}>{pack.title}</div>
                    <div style={{ fontSize: "10px", color: "var(--action-primary)", fontFamily: "var(--font-mono)", marginTop: "2px", wordBreak: "break-word" }}>
                      {pack.repoLabel}
                    </div>
                    <div style={{ fontSize: "10.5px", color: "var(--text-secondary)", marginTop: "3px", lineHeight: 1.35 }}>
                      {pack.desc}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
