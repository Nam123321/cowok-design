// @story 16.6, 18.4
// @implements 7-Tab Settings Shell Navigation & Horizontal Sub-Tab Metadata Registry
import type {
  SettingsSubTabId,
  SettingsTabId,
} from "../../lib/validations/settings-workspace";
import type { SettingsSubTabMeta } from "./SettingsSubTabBar";

export interface SettingsNavItemMeta {
  id: SettingsTabId;
  group: "STUDIO" | "APPLICATION";
  labelKey: string;
  fallbackLabel: string;
  descKey: string;
  fallbackDesc: string;
  icon: string;
}

export const SETTINGS_NAV_ITEMS: readonly SettingsNavItemMeta[] = [
  {
    id: "general",
    group: "STUDIO",
    labelKey: "settings.navGeneralAppearance",
    fallbackLabel: "Chung & Giao diện",
    descKey: "settings.descGeneralAppearance",
    fallbackDesc: "Ngôn ngữ, giao diện hiển thị, cỡ chữ và hồ sơ tài khoản cục bộ trên máy.",
    icon: "settings",
  },
  {
    id: "ai",
    group: "STUDIO",
    labelKey: "settings.navAiQuota",
    fallbackLabel: "AI & Hạn mức",
    descKey: "settings.descAiQuota",
    fallbackDesc: "Kết nối BYOS CLI, khóa API, theo dõi hạn mức 5h/Tuần và hiệu năng bộ nhớ.",
    icon: "llm-config",
  },
  {
    id: "extensions",
    group: "STUDIO",
    labelKey: "settings.navExtensionsAutomation",
    fallbackLabel: "Tiện ích & Tự động hóa",
    descKey: "settings.descExtensionsAutomation",
    fallbackDesc: "Quản lý Kho Skills & Plugins, MCP Access, lịch đồng bộ Cron và Thư viện Bài học.",
    icon: "plugin",
  },
  {
    id: "observability",
    group: "APPLICATION",
    labelKey: "settings.navObservability",
    fallbackLabel: "Hiệu suất & Chi phí",
    descKey: "settings.descObservability",
    fallbackDesc: "Theo dõi hiệu suất AI, tỷ lệ dùng lại bộ nhớ đệm KV-Cache và ước tính chi phí tiết kiệm.",
    icon: "analytics",
  },
  {
    id: "privacy",
    group: "APPLICATION",
    labelKey: "settings.navPrivacy",
    fallbackLabel: "Bảo mật & Quyền riêng tư",
    descKey: "settings.descPrivacy",
    fallbackDesc: "Cơ chế Vault lưu khóa, phê duyệt Sandbox, Telemetry Opt-In và cô lập mạng.",
    icon: "shield",
  },
  {
    id: "license",
    group: "APPLICATION",
    labelKey: "settings.navLicenseUpdates",
    fallbackLabel: "Giấy phép & Cập nhật",
    descKey: "settings.descLicenseUpdates",
    fallbackDesc: "Quản lý Offline License Ed25519, kênh phát hành, Doctor và Support Bundle.",
    icon: "key",
  },
  {
    id: "support",
    group: "APPLICATION",
    labelKey: "settings.navSupport",
    fallbackLabel: "Hỗ trợ & Phản hồi",
    descKey: "settings.descSupport",
    fallbackDesc: "Gửi yêu cầu hỗ trợ, báo lỗi và theo dõi phản hồi từ đội ngũ.",
    icon: "help",
  },
];

export const SETTINGS_SUBTAB_META: Record<SettingsTabId, readonly SettingsSubTabMeta[]> = {
  general: [
    { id: "general", labelKey: "settings.subGeneral", fallbackLabel: "Chung", icon: "settings" },
    { id: "appearance", labelKey: "settings.subAppearance", fallbackLabel: "Giao diện", icon: "eye" },
    { id: "account", labelKey: "settings.subAccount", fallbackLabel: "Hồ sơ & Tài khoản", icon: "user" },
  ],
  ai: [
    { id: "agents", labelKey: "settings.subAgents", fallbackLabel: "Agents & Mô hình", icon: "llm-config" },
    { id: "quota", labelKey: "settings.subQuota", fallbackLabel: "Hạn mức & Tài khoản", icon: "analytics" },
    { id: "performance", labelKey: "settings.subPerformance", fallbackLabel: "Hiệu năng & Bộ nhớ", icon: "activity" },
  ],
  extensions: [
    { id: "plugins", labelKey: "settings.subPlugins", fallbackLabel: "Kỹ năng & Tiện ích", icon: "customizations" },
    { id: "mcp", labelKey: "settings.subMcp", fallbackLabel: "Kết nối MCP", icon: "plugin" },
    { id: "automations", labelKey: "settings.subAutomations", fallbackLabel: "Tự động hóa", icon: "automation" },
    { id: "lessons", labelKey: "settings.subLessons", fallbackLabel: "Thư viện Bài học", icon: "book" },
  ],
  observability: [
    { id: "overview", labelKey: "settings.subObsOverview", fallbackLabel: "Tổng quan hiệu suất", icon: "activity" },
    { id: "session", labelKey: "settings.subObsSession", fallbackLabel: "Phân tích phiên & Chi phí", icon: "execution-pipeline" },
  ],
  privacy: [],
  license: [
    { id: "license", labelKey: "settings.subLicense", fallbackLabel: "Giấy phép", icon: "key" },
    { id: "updates", labelKey: "settings.subUpdates", fallbackLabel: "Cập nhật & Chẩn đoán", icon: "refresh-cw" },
  ],
  support: [
    { id: "submit", labelKey: "settings.subSupportSubmit", fallbackLabel: "Gửi yêu cầu", icon: "message-square" },
    { id: "history", labelKey: "settings.subSupportHistory", fallbackLabel: "Lịch sử phản hồi", icon: "clock" },
  ],
};

export function isSaveableSettingsPane(
  tab: SettingsTabId,
  subTab: SettingsSubTabId | null
): boolean {
  if (tab === "privacy") return true;
  if (tab === "general") return subTab === "general" || subTab === "appearance";
  if (tab === "ai") return subTab === "agents" || subTab === "performance";
  return false;
}
