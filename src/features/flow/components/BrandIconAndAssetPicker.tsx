// @story 17.2
// @implements AC-01, AC-03, AC-04 (144-Icon BrandIcon Picker, mXSS-Sanitized Custom SVG & 3-Style Icon Variations)
import React, { useEffect, useMemo, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { sanitizeCustomSvgMarkup, type CatalogMaterialItem } from "../../../lib/validations/material-vault";
import type { IconPatchPayload } from "../utils/sandbox-bridge-protocol";

export const CORE_BRAND_SEMANTIC_ICONS: readonly string[] = [
  "activity", "ai-agent", "ai-evolution", "approval", "automation", "connector", "deliverable-grid-plus",
  "department", "execution-pipeline", "handoff", "human-staff", "integration", "knowledge-base", "progress",
  "project", "proposal", "review-required", "role", "security", "shared-cowok", "skill",
  "status", "supervisor", "task", "team", "tool", "wiki", "workflow", "workspace",
];

export const SYSTEM_DOMAIN_ICONS: readonly string[] = [
  "add-member", "agent-accountant", "agent-devops", "agent-legal", "agent-mkt-brand", "agent-mkt-content",
  "agent-mkt-copywriter", "agent-mkt-designer", "agent-mkt-ecom", "agent-mkt-kol", "agent-mkt-ops",
  "agent-mkt-trade", "agent-qa", "agent-recruiter", "agent-sales-admin", "agent-sales-ops",
  "agent-sales-reporter", "agent-sales", "ai-card", "analytics", "assets", "auto-fix", "bell", "box",
  "bulk-select", "calendar", "chat", "check-circle", "chevron-down", "chevron-right", "commissions",
  "copy-text", "corner-up-left", "dashboard", "data-desk", "data-grid", "database", "deploy", "download",
  "draft", "edit", "eye-off", "eye", "file-text", "file", "folder", "forward", "github", "globe",
  "hard-drive", "hash", "help-circle", "image-icon", "jump-message", "kanban", "key", "lark", "layers",
  "lightbulb", "link", "llm-config", "lock", "log-out", "map", "member", "message-square", "monitor",
  "moon", "more-horizontal", "notification", "onboarding", "panel-left-close", "panel-right", "pin-off",
  "pin", "play", "plugin", "plus", "reconciliation", "refresh", "reply", "report", "sales-deck",
  "schema-topology", "search", "send", "server", "settings", "shield-alert", "shield-check", "shield",
  "slack", "smile", "sql-explain", "subscriptions", "sun", "switch-workspace", "switch", "table-pro",
  "talent-pool", "telegram", "terminal", "ticket-discrepancy", "token-chip", "topic", "trash2",
  "trending-up", "upload", "user", "users", "vouchers", "whatsapp", "wiki-save", "x", "zip",
];

export const ALL_MANIFEST_ICON_NAMES: readonly string[] = [...CORE_BRAND_SEMANTIC_ICONS, ...SYSTEM_DOMAIN_ICONS];

const ICON_SIZES: readonly number[] = [16, 20, 24, 32];
const ICON_COLOR_TOKENS: readonly { token: string; key: string; fallback: string }[] = [
  { token: "var(--text-primary)", key: "editPlane.color.textPrimary", fallback: "Chữ chính" },
  { token: "var(--action-primary)", key: "editPlane.color.accentPrimary", fallback: "Nhấn chính" },
  { token: "var(--human-accent)", key: "editPlane.color.humanAccent", fallback: "Điểm nhấn người dùng" },
  { token: "var(--agent-accent)", key: "editPlane.color.agentAccent", fallback: "Điểm nhấn AI" },
  { token: "var(--state-success)", key: "editPlane.color.success", fallback: "Tích cực" },
  { token: "var(--state-danger)", key: "editPlane.color.danger", fallback: "Cảnh báo" },
];

type IconScopeTab = "brand" | "system" | "project" | "personal";

export interface BrandIconAndAssetPickerProps {
  selectedIconName?: string;
  selectedSize?: number;
  selectedColorToken?: string;
  brandAssetSlot?: "light" | "dark" | "monochrome";
  disabled?: boolean;
  projectIconMaterials?: CatalogMaterialItem[];
  personalIconMaterials?: CatalogMaterialItem[];
  onApplyIconPatch: (patch: IconPatchPayload) => void;
  onRequestIconVariations?: (intent: string) => void;
  onSaveCustomIcon?: (scope: "project" | "personal", svgMarkup: string, slug: string) => void;
}

const CHIP_BTN_STYLE: React.CSSProperties = {
  height: "24px",
  padding: "0 7px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  fontSize: "10.5px",
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  cursor: "pointer",
};

const CustomSvgComposer: React.FC<{
  disabled: boolean;
  onApplySvg: (svg: string) => void;
  onSave?: (scope: "project" | "personal", svg: string, slug: string) => void;
}> = ({ disabled, onApplySvg, onSave }) => {
  const { t } = useTranslation();
  const [svgDraft, setSvgDraft] = useState("");
  const [svgError, setSvgError] = useState<string | null>(null);

  const handleValidateAndApply = (scope?: "project" | "personal") => {
    const res = sanitizeCustomSvgMarkup(svgDraft);
    if (!res.ok) { setSvgError(t("editPlane.icon.svgRejected", "SVG không hợp lệ hoặc bị chặn bảo mật mXSS.")); return; }
    setSvgError(null);
    onApplySvg(res.svg);
    if (scope && onSave) onSave(scope, res.svg, `custom-svg-${Date.now()}`);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "6px" }}>
      <textarea rows={2} disabled={disabled} data-testid="uep-custom-svg-input" placeholder={t("editPlane.icon.customSvgPlaceholder", "Dán mã <svg> tùy biến (tự lọc bảo mật mXSS)...")} value={svgDraft} onChange={(e) => { setSvgDraft(e.target.value); setSvgError(null); }} style={{ width: "100%", fontSize: "10.5px", fontFamily: "var(--font-mono)", padding: "5px 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)" }} />
      {svgError && <div role="alert" data-testid="uep-custom-svg-error" style={{ fontSize: "10px", color: "var(--state-danger)" }}>{svgError}</div>}
      <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
        <button type="button" disabled={disabled || !svgDraft.trim()} data-testid="uep-apply-custom-svg-btn" onClick={() => handleValidateAndApply()} style={CHIP_BTN_STYLE}>{t("editPlane.icon.applySvg", "Áp dụng SVG")}</button>
        {onSave && <button type="button" disabled={disabled || !svgDraft.trim()} onClick={() => handleValidateAndApply("project")} style={CHIP_BTN_STYLE}>{t("editPlane.material.saveProject", "Lưu vào Dự án")}</button>}
        {onSave && <button type="button" disabled={disabled || !svgDraft.trim()} onClick={() => handleValidateAndApply("personal")} style={CHIP_BTN_STYLE}>{t("editPlane.material.savePersonal", "Lưu Cá nhân")}</button>}
      </div>
    </div>
  );
};

const IconScopeTabsRow: React.FC<{
  scopeTab: IconScopeTab;
  projectCount: number;
  personalCount: number;
  onSelect: (tab: IconScopeTab) => void;
}> = ({ scopeTab, projectCount, personalCount, onSelect }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const tabs: ReadonlyArray<readonly [IconScopeTab, string]> = [
    ["brand", `${t("editPlane.icon.scopeBrand", "Thương hiệu")} (${formatNumber(CORE_BRAND_SEMANTIC_ICONS.length)})`],
    ["system", `${t("editPlane.icon.scopeSystem", "Hệ thống")} (${formatNumber(SYSTEM_DOMAIN_ICONS.length)})`],
    ["project", `${t("editPlane.scope.project", "Dự án")} (${formatNumber(projectCount)})`],
    ["personal", `${t("editPlane.scope.personal", "Cá nhân")} (${formatNumber(personalCount)})`],
  ];
  return (
    <div role="tablist" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
      {tabs.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={scopeTab === key} data-testid={`uep-icon-scope-${key}`} onClick={() => onSelect(key)} style={{ ...CHIP_BTN_STYLE, backgroundColor: scopeTab === key ? "var(--bg-selected)" : "var(--bg-workspace)", color: scopeTab === key ? "var(--action-primary)" : "var(--text-secondary)" }}>
          {label}
        </button>
      ))}
    </div>
  );
};

interface ResolvedIconGridItem {
  name: string;
  label: string;
  customSvg?: string;
}

const SanitizedSvgPreview: React.FC<{ svgMarkup: string }> = ({ svgMarkup }) => {
  const hostRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.replaceChildren();
    const res = sanitizeCustomSvgMarkup(svgMarkup);
    if (!res.ok || typeof DOMParser === "undefined") return;
    const doc = new DOMParser().parseFromString(res.svg, "image/svg+xml");
    if (doc.querySelector("parsererror") || !doc.documentElement) return;
    const node = document.importNode(doc.documentElement, true);
    node.setAttribute("width", "16");
    node.setAttribute("height", "16");
    host.appendChild(node);
  }, [svgMarkup]);
  return <span ref={hostRef} data-testid="uep-custom-svg-preview" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: "16px", height: "16px" }} />;
};

function resolveCustomSvgFromMaterial(m: CatalogMaterialItem): string | undefined {
  const payload = m.payloadJson ?? m.payload;
  const raw = typeof payload?.svg === "string" ? payload.svg : typeof payload?.customSvg === "string" ? payload.customSvg : undefined;
  if (!raw) return undefined;
  const res = sanitizeCustomSvgMarkup(raw);
  return res.ok ? res.svg : undefined;
}

const IconGridAndTokenBar: React.FC<{
  visibleIcons: readonly ResolvedIconGridItem[];
  selectedIconName: string;
  selectedSize: number;
  selectedColorToken: string;
  brandAssetSlot: "light" | "dark" | "monochrome";
  disabled: boolean;
  onApplyIconPatch: (patch: IconPatchPayload) => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <>
      <div data-testid="uep-icon-grid" style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: "4px", maxHeight: "132px", overflowY: "auto" }}>
        {p.visibleIcons.map((item) => (
          <button
            key={item.name}
            type="button"
            disabled={p.disabled}
            data-testid={`uep-icon-item-${item.name}`}
            title={item.label}
            aria-label={item.label}
            aria-pressed={p.selectedIconName === item.name}
            onClick={() => p.onApplyIconPatch({ name: item.name, ...(item.customSvg ? { customSvg: item.customSvg } : {}), size: p.selectedSize, colorToken: p.selectedColorToken })}
            style={{ height: "30px", borderRadius: "var(--radius-xs)", border: p.selectedIconName === item.name ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: p.selectedIconName === item.name ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.selectedColorToken, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
          >
            {item.customSvg ? <SanitizedSvgPreview svgMarkup={item.customSvg} /> : <BrandIcon name={item.name} size={16} strokeWidth={1.85} color="currentColor" />}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
        <select aria-label={t("editPlane.icon.sizeLabel", "Cỡ icon")} disabled={p.disabled} value={p.selectedSize} onChange={(e) => p.onApplyIconPatch({ name: p.selectedIconName, size: Number(e.target.value), colorToken: p.selectedColorToken })} style={{ ...CHIP_BTN_STYLE, fontVariantNumeric: "tabular-nums" }}>
          {ICON_SIZES.map((sz) => <option key={sz} value={sz}>{`${formatNumber(sz)}px`}</option>)}
        </select>
        <select aria-label={t("editPlane.icon.colorLabel", "Màu icon")} disabled={p.disabled} value={p.selectedColorToken} onChange={(e) => p.onApplyIconPatch({ name: p.selectedIconName, size: p.selectedSize, colorToken: e.target.value })} style={CHIP_BTN_STYLE}>
          {ICON_COLOR_TOKENS.map((c) => <option key={c.token} value={c.token}>{t(c.key, c.fallback)}</option>)}
        </select>
        <select aria-label={t("editPlane.icon.brandLogoMode", "Logo theo nền")} disabled={p.disabled} value={p.brandAssetSlot} onChange={(e) => p.onApplyIconPatch({ brandAssetSlot: e.target.value as "light" | "dark" | "monochrome" })} style={CHIP_BTN_STYLE}>
          <option value="light">{t("editPlane.icon.logoLight", "Logo nền sáng")}</option>
          <option value="dark">{t("editPlane.icon.logoDark", "Logo nền tối")}</option>
          <option value="monochrome">{t("editPlane.icon.logoMono", "Logo đơn sắc")}</option>
        </select>
      </div>
    </>
  );
};

export const BrandIconAndAssetPicker: React.FC<BrandIconAndAssetPickerProps> = ({
  selectedIconName = "workflow", selectedSize = 20, selectedColorToken = "var(--text-primary)", brandAssetSlot = "light",
  disabled = false, projectIconMaterials = [], personalIconMaterials = [], onApplyIconPatch, onRequestIconVariations, onSaveCustomIcon,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [scopeTab, setScopeTab] = useState<IconScopeTab>("brand");
  const [searchQuery, setSearchQuery] = useState("");
  const [showSvgInput, setShowSvgInput] = useState(false);

  const visibleIcons = useMemo((): ResolvedIconGridItem[] => {
    const q = searchQuery.trim().toLowerCase();
    const toMaterialItem = (m: CatalogMaterialItem): ResolvedIconGridItem => ({
      name: m.slug || m.id,
      label: m.title || m.slug || m.id,
      customSvg: resolveCustomSvgFromMaterial(m),
    });
    const map: Record<IconScopeTab, ResolvedIconGridItem[]> = {
      brand: CORE_BRAND_SEMANTIC_ICONS.map((name) => ({ name, label: name })),
      system: SYSTEM_DOMAIN_ICONS.map((name) => ({ name, label: name })),
      project: projectIconMaterials.map(toMaterialItem),
      personal: personalIconMaterials.map(toMaterialItem),
    };
    const base = map[scopeTab];
    return q ? base.filter((it) => it.name.toLowerCase().includes(q) || it.label.toLowerCase().includes(q)) : base;
  }, [personalIconMaterials, projectIconMaterials, scopeTab, searchQuery]);

  return (
    <section data-testid="uep-icon-picker" aria-label={t("editPlane.icon.sectionTitle", "Icon & Tài sản thương hiệu")} style={{ padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-primary)" }}>{`${t("editPlane.icon.sectionTitle", "Icon & Tài sản thương hiệu")} (${formatNumber(ALL_MANIFEST_ICON_NAMES.length)})`}</span>
        <button type="button" data-testid="uep-custom-svg-toggle-btn" disabled={disabled} onClick={() => setShowSvgInput((v) => !v)} style={CHIP_BTN_STYLE}>{t("editPlane.icon.customSvgToggle", "SVG tùy biến")}</button>
      </div>
      <input type="search" disabled={disabled} data-testid="uep-icon-search-input" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={t("editPlane.icon.searchPlaceholder", "Tìm trong 143 icon thương hiệu & hệ thống...")} style={{ width: "100%", height: "26px", padding: "0 8px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)" }} />
      <IconScopeTabsRow scopeTab={scopeTab} projectCount={projectIconMaterials.length} personalCount={personalIconMaterials.length} onSelect={setScopeTab} />
      <IconGridAndTokenBar visibleIcons={visibleIcons} selectedIconName={selectedIconName} selectedSize={selectedSize} selectedColorToken={selectedColorToken} brandAssetSlot={brandAssetSlot} disabled={disabled} onApplyIconPatch={onApplyIconPatch} />
      {onRequestIconVariations && (
        <button type="button" disabled={disabled} data-testid="uep-icon-suggest-3-btn" onClick={() => onRequestIconVariations(searchQuery.trim() || selectedIconName)} style={{ ...CHIP_BTN_STYLE, justifyContent: "center", borderColor: "var(--action-primary)", color: "var(--action-primary)" }}>
          <BrandIcon name="sparkles" size={12} color="currentColor" />
          <span>{t("editPlane.icon.suggestThreeBtn", "Thiếu icon? Vẽ gợi ý 3 mẫu")}</span>
        </button>
      )}
      {showSvgInput && <CustomSvgComposer disabled={disabled} onApplySvg={(svg) => onApplyIconPatch({ customSvg: svg, size: selectedSize, colorToken: selectedColorToken })} onSave={onSaveCustomIcon} />}
    </section>
  );
};
