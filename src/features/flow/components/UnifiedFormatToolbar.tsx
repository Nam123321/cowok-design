// @story 17.2
// @implements AC-01, AC-04 (Sticky Contextual Format Toolbar <= 68px with 3-Slot Semantic Colors & Bidirectional Contrast Guard)
import React, { useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ComponentArchetype, PendingSyncChange } from "../../../lib/validations/material-vault";

export interface FormatToolbarState {
  fontRole: "auto" | "display" | "heading" | "body" | "label" | "caption";
  fontSizePx: number;
  fontWeight: "400" | "600" | "700";
  textAlign: "left" | "center" | "right";
  tabularNums: boolean;
  textColorToken: string;
  bgColorToken: string;
  borderColorToken: string;
  surfaceStyle: "flat" | "border" | "elevated" | "glass";
  radiusToken: string;
  paddingPx: number;
  shadowToken: string;
}

export interface UnifiedFormatToolbarProps {
  ffId: string;
  archetype?: ComponentArchetype;
  hasText?: boolean;
  disabled?: boolean;
  value: FormatToolbarState;
  onChange: (next: FormatToolbarState, stylePatch: Record<string, string>, syncChange?: PendingSyncChange) => void;
}

type PatchFn = (partial: Partial<FormatToolbarState>, stylePatch: Record<string, string>, sync?: PendingSyncChange) => void;

const FONT_SIZES: readonly number[] = [12, 14, 16, 20, 24, 32, 40, 48];
const PADDING_STEPS: readonly number[] = [0, 4, 8, 12, 16, 24];
const RADIUS_TOKENS: readonly { token: string; key: string; fallback: string }[] = [
  { token: "var(--radius-none, 0px)", key: "editPlane.format.radiusNone", fallback: "Vuông" },
  { token: "var(--radius-xs)", key: "editPlane.format.radiusXs", fallback: "Nhẹ" },
  { token: "var(--radius-sm)", key: "editPlane.format.radiusSm", fallback: "Vừa" },
  { token: "var(--radius-md)", key: "editPlane.format.radiusMd", fallback: "Tròn" },
  { token: "var(--radius-pill)", key: "editPlane.format.radiusPill", fallback: "Viên thuốc" },
];

type SemanticInkRole = "on-surface" | "on-strong";
type SemanticSurfaceRole = "surface" | "strong";

const TEXT_SWATCHES: readonly { token: string; labelKey: string; fallback: string; inkRole: SemanticInkRole }[] = [
  { token: "var(--text-primary)", labelKey: "editPlane.color.textPrimary", fallback: "Chữ chính", inkRole: "on-surface" },
  { token: "var(--text-secondary)", labelKey: "editPlane.color.textSecondary", fallback: "Chữ phụ", inkRole: "on-surface" },
  { token: "var(--action-primary)", labelKey: "editPlane.color.accentPrimary", fallback: "Nhấn chính", inkRole: "on-surface" },
  { token: "var(--action-primary-fg)", labelKey: "editPlane.color.onAccent", fallback: "Chữ sáng trên nền nhấn", inkRole: "on-strong" },
  { token: "var(--state-success)", labelKey: "editPlane.color.success", fallback: "Tích cực", inkRole: "on-surface" },
  { token: "var(--state-danger)", labelKey: "editPlane.color.danger", fallback: "Cảnh báo", inkRole: "on-surface" },
];

const BG_SWATCHES: readonly { token: string; labelKey: string; fallback: string; surfaceRole: SemanticSurfaceRole; pairedTextToken: string }[] = [
  { token: "var(--bg-surface)", labelKey: "editPlane.color.bgSurface", fallback: "Nền thẻ", surfaceRole: "surface", pairedTextToken: "var(--text-primary)" },
  { token: "var(--bg-subtle)", labelKey: "editPlane.color.bgSubtle", fallback: "Nền dịu", surfaceRole: "surface", pairedTextToken: "var(--text-primary)" },
  { token: "var(--bg-selected)", labelKey: "editPlane.color.bgSelected", fallback: "Nền nổi bật", surfaceRole: "surface", pairedTextToken: "var(--text-primary)" },
  { token: "var(--action-primary)", labelKey: "editPlane.color.bgAccentStrong", fallback: "Nền nhấn đậm", surfaceRole: "strong", pairedTextToken: "var(--action-primary-fg)" },
  { token: "var(--text-primary)", labelKey: "editPlane.color.bgInverted", fallback: "Nền tối tương phản", surfaceRole: "strong", pairedTextToken: "var(--bg-surface)" },
];

const BORDER_SWATCHES: readonly { token: string; labelKey: string; fallback: string }[] = [
  { token: "var(--border-subtle)", labelKey: "editPlane.color.borderSubtle", fallback: "Viền mảnh" },
  { token: "var(--border-default)", labelKey: "editPlane.color.borderDefault", fallback: "Viền chuẩn" },
  { token: "var(--action-primary)", labelKey: "editPlane.color.borderAccent", fallback: "Viền nhấn" },
  { token: "transparent", labelKey: "editPlane.color.borderNone", fallback: "Không viền" },
];

const SURFACE_SHADOW_MAP: Record<FormatToolbarState["surfaceStyle"], string> = {
  flat: "none",
  border: "none",
  elevated: "var(--shadow-md)",
  glass: "var(--shadow-sm)",
};

const BTN_STYLE: React.CSSProperties = {
  height: "24px",
  padding: "0 6px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  fontSize: "10.5px",
  display: "inline-flex",
  alignItems: "center",
  gap: "3px",
  cursor: "pointer",
};

function resolveSemanticPairedTextToken(bgToken: string): string {
  return BG_SWATCHES.find((s) => s.token === bgToken)?.pairedTextToken ?? "var(--text-primary)";
}

function hasContrastCollision(textToken: string, bgToken: string): boolean {
  if (textToken === bgToken) return true;
  const surfaceRole = BG_SWATCHES.find((s) => s.token === bgToken)?.surfaceRole ?? "surface";
  const inkRole = TEXT_SWATCHES.find((s) => s.token === textToken)?.inkRole;
  if (!inkRole) return false;
  return (surfaceRole === "surface" && inkRole === "on-strong") || (surfaceRole === "strong" && inkRole === "on-surface");
}

function resolveContextualRoleLabel(archetype?: ComponentArchetype): { key: string; fallback: string } {
  if (archetype === "kpi" || archetype === "chart" || archetype === "table") {
    return { key: "editPlane.format.inferredMetric", fallback: "Số liệu" };
  }
  if (archetype === "button") {
    return { key: "editPlane.format.inferredButton", fallback: "Nút bấm" };
  }
  if (archetype === "hero") {
    return { key: "editPlane.format.inferredHeading", fallback: "Tiêu đề" };
  }
  if (archetype === "text") {
    return { key: "editPlane.format.inferredBody", fallback: "Nội dung" };
  }
  if (archetype === "card") {
    return { key: "editPlane.format.inferredCard", fallback: "Thẻ nội dung" };
  }
  return { key: "editPlane.format.inferredDefault", fallback: "Khối" };
}

const TypographySelectControls: React.FC<{ ffId: string; archetype?: ComponentArchetype; value: FormatToolbarState; disabled: boolean; onPatch: PatchFn }> = ({ ffId, archetype, value, disabled, onPatch }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const roleMeta = resolveContextualRoleLabel(archetype);
  const resolvedFontRole = value.fontRole ?? "auto";
  const resolvedFontSize = value.fontSizePx ?? 16;
  return (
    <>
      <select aria-label={t("editPlane.format.fontRole", "Vai trò chữ")} data-testid="uep-font-role-select" disabled={disabled} value={resolvedFontRole} onChange={(e) => {
        const fontRole = e.target.value as FormatToolbarState["fontRole"];
        const isHeadingFont = fontRole === "display" || fontRole === "heading" || (fontRole === "auto" && archetype === "hero");
        const sync = fontRole !== resolvedFontRole ? { itemId: `${ffId}:typography`, category: "typography_scale" as const, selectorRole: ffId, beforeValue: resolvedFontRole, afterValue: fontRole, patchPayload: { fontRole } } : undefined;
        onPatch({ fontRole }, { fontFamily: isHeadingFont ? "var(--font-heading)" : "var(--font-sans)" }, sync);
      }} style={{ ...BTN_STYLE, maxWidth: "118px" }}>
        <option value="auto">{t("editPlane.format.roleAuto", "Theo khối ({{role}})", { role: t(roleMeta.key, roleMeta.fallback) })}</option>
        <option value="display">{t("editPlane.format.roleDisplay", "Tiêu đề lớn")}</option>
        <option value="heading">{t("editPlane.format.roleHeading", "Tiêu đề")}</option>
        <option value="body">{t("editPlane.format.roleBody", "Nội dung")}</option>
        <option value="label">{t("editPlane.format.roleLabel", "Nhãn / Nút")}</option>
        <option value="caption">{t("editPlane.format.roleCaption", "Chú thích")}</option>
      </select>
      <select aria-label={t("editPlane.format.fontSize", "Cỡ chữ")} data-testid="uep-font-size-select" disabled={disabled} value={resolvedFontSize} onChange={(e) => {
        const fontSizePx = Number(e.target.value);
        const sync = fontSizePx !== resolvedFontSize ? { itemId: `${ffId}:font-size`, category: "typography_scale" as const, selectorRole: ffId, beforeValue: `${resolvedFontSize}px`, afterValue: `${fontSizePx}px`, patchPayload: { fontSize: `${fontSizePx}px` } } : undefined;
        onPatch({ fontSizePx }, { fontSize: `${fontSizePx}px` }, sync);
      }} style={{ ...BTN_STYLE, fontVariantNumeric: "tabular-nums" }}>
        {FONT_SIZES.map((sz) => <option key={sz} value={sz}>{`${formatNumber(sz)}px`}</option>)}
      </select>
    </>
  );
};

const TypographyRow: React.FC<{ ffId: string; archetype?: ComponentArchetype; value: FormatToolbarState; disabled: boolean; onPatch: PatchFn }> = ({ ffId, archetype, value, disabled, onPatch }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "nowrap", overflowX: "auto" }}>
      <TypographySelectControls ffId={ffId} archetype={archetype} value={value} disabled={disabled} onPatch={onPatch} />
      <button type="button" disabled={disabled} aria-pressed={value.fontWeight === "700"} aria-label={t("editPlane.format.bold", "Chữ đậm")} title={t("editPlane.format.bold", "Chữ đậm")} onClick={() => { const fontWeight = value.fontWeight === "700" ? "400" : "700"; onPatch({ fontWeight }, { fontWeight }); }} style={{ ...BTN_STYLE, fontWeight: 700, backgroundColor: value.fontWeight === "700" ? "var(--bg-selected)" : "var(--bg-workspace)" }}>B</button>
      {(["left", "center", "right"] as const).map((align) => (
        <button key={align} type="button" disabled={disabled} aria-pressed={value.textAlign === align} aria-label={t(`editPlane.format.align.${align}`, align)} title={t(`editPlane.format.align.${align}`, align)} onClick={() => onPatch({ textAlign: align }, { textAlign: align })} style={{ ...BTN_STYLE, padding: "0 5px", backgroundColor: value.textAlign === align ? "var(--bg-selected)" : "var(--bg-workspace)" }}>{align[0]?.toUpperCase()}</button>
      ))}
      <button type="button" disabled={disabled} aria-pressed={value.tabularNums} aria-label={t("editPlane.format.tabularNums", "Thẳng hàng số liệu")} title={t("editPlane.format.tabularNums", "Thẳng hàng số liệu (tabular-nums)")} onClick={() => { const tabularNums = !value.tabularNums; onPatch({ tabularNums }, { fontVariantNumeric: tabularNums ? "tabular-nums" : "normal" }); }} style={{ ...BTN_STYLE, fontFamily: "var(--font-mono)", backgroundColor: value.tabularNums ? "var(--bg-selected)" : "var(--bg-workspace)" }}>00</button>
    </div>
  );
};

const QUICK_TOKEN_SWATCHES: readonly { token: string; titleKey: string; fallback: string }[] = [
  { token: "var(--action-primary)", titleKey: "editPlane.color.accentPrimary", fallback: "Chính" },
  { token: "var(--action-link)", titleKey: "editPlane.color.actionLink", fallback: "Liên kết" },
  { token: "var(--human-accent)", titleKey: "editPlane.color.humanAccent", fallback: "Human Blue" },
  { token: "var(--agent-accent)", titleKey: "editPlane.color.agentAccent", fallback: "Agent Orange" },
  { token: "var(--state-success)", titleKey: "editPlane.color.success", fallback: "Tích cực" },
  { token: "var(--state-warning)", titleKey: "editPlane.color.warning", fallback: "Cảnh báo" },
  { token: "var(--state-danger)", titleKey: "editPlane.color.danger", fallback: "Lỗi" },
  { token: "var(--text-primary)", titleKey: "editPlane.color.textPrimary", fallback: "Mực đậm" },
  { token: "var(--text-secondary)", titleKey: "editPlane.color.textSecondary", fallback: "Mực vừa" },
  { token: "var(--bg-canvas)", titleKey: "editPlane.color.bgCanvas", fallback: "Nền Canvas" },
  { token: "var(--bg-surface)", titleKey: "editPlane.color.bgSurface", fallback: "Nền Thẻ" },
  { token: "var(--bg-selected)", titleKey: "editPlane.color.bgSelected", fallback: "Nền Chọn" },
];

const RGB_TRIPLE_LEN = 3;
const BYTE_HEX_PAD = 2;

function resolvePickerHexFromDomOrToken(tokenOrHex: string): string {
  const trimmed = tokenOrHex.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  if (typeof document !== "undefined" && typeof getComputedStyle === "function" && trimmed.startsWith("var(")) {
    const varName = trimmed.slice(4, -1).split(",")[0]?.trim();
    if (varName) {
      const resolved = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
      if (/^#[0-9a-f]{6}$/i.test(resolved)) return resolved;
      const rgbMatch = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(resolved);
      if (rgbMatch && rgbMatch.length > RGB_TRIPLE_LEN) {
        const toHex = (s: string) => Math.max(0, Math.min(255, Number(s))).toString(16).padStart(BYTE_HEX_PAD, "0");
        return "#" + toHex(rgbMatch[1]!) + toHex(rgbMatch[2]!) + toHex(rgbMatch[3]!);
      }
    }
  }
  return "";
}

const ColorSlotPopover: React.FC<{ slot: "text" | "bg" | "border"; activeToken: string; onSelect: (token: string) => void }> = ({ slot, activeToken, onSelect }) => {
  const { t } = useTranslation();
  const list = slot === "text" ? TEXT_SWATCHES : slot === "bg" ? BG_SWATCHES : BORDER_SWATCHES;
  const pickerVal = resolvePickerHexFromDomOrToken(activeToken);
  return (
    <div role="listbox" data-testid={`uep-color-popover-${slot}`} style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", marginTop: "4px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        {list.map((sw) => (
          <button key={sw.token} type="button" role="option" aria-selected={activeToken === sw.token} title={t(sw.labelKey, sw.fallback)} data-testid={`uep-swatch-${slot}-${sw.token.replace(/[^a-z0-9]/gi, "")}`} onClick={() => onSelect(sw.token)} style={{ ...BTN_STYLE, height: "22px", borderColor: activeToken === sw.token ? "var(--action-primary)" : "var(--border-default)", backgroundColor: activeToken === sw.token ? "var(--bg-selected)" : "var(--bg-workspace)" }}>
            <span style={{ width: "10px", height: "10px", borderRadius: "var(--radius-pill)", backgroundColor: sw.token, border: "1px solid var(--border-default)", display: "inline-block" }} />
            <span>{t(sw.labelKey, sw.fallback)}</span>
          </button>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", paddingTop: "4px", borderTop: "1px solid var(--border-subtle)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "3px", flexWrap: "wrap" }}>
          {QUICK_TOKEN_SWATCHES.map((sw) => {
            const label = t(sw.titleKey, sw.fallback);
            const slug = sw.token.replace(/[^a-z0-9]/gi, "");
            return (
              <button
                key={sw.token}
                type="button"
                title={label}
                aria-label={label}
                data-testid={`uep-hex-${slot}-${slug}`}
                onClick={() => onSelect(sw.token)}
                style={{
                  width: "16px", height: "16px", padding: 0, borderRadius: "4px",
                  backgroundColor: sw.token,
                  border: activeToken === sw.token ? "2px solid var(--action-primary)" : "1px solid var(--border-default)",
                  cursor: "pointer",
                }}
              />
            );
          })}
        </div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--text-secondary)", cursor: "pointer", flexShrink: 0 }}>
          <span>{t("editPlane.color.customPicker", "Tùy chọn:")}</span>
          <input
            type="color"
            aria-label={t("editPlane.color.customPicker", "Chọn mã màu tùy chỉnh")}
            data-testid={`uep-color-native-${slot}`}
            {...(pickerVal ? { value: pickerVal } : {})}
            onChange={(e) => onSelect(e.target.value)}
            style={{ width: "22px", height: "20px", padding: 0, border: "1px solid var(--border-default)", borderRadius: "4px", backgroundColor: "transparent", cursor: "pointer" }}
          />
        </label>
      </div>
    </div>
  );
};

const BoxStylePopover: React.FC<{ ffId: string; value: FormatToolbarState; disabled: boolean; onPatch: PatchFn }> = ({ ffId, value, disabled, onPatch }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid="uep-box-style-popover" style={{ display: "flex", flexWrap: "wrap", gap: "4px", padding: "6px", marginTop: "4px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
      <select aria-label={t("editPlane.format.surface", "Kiểu bề mặt")} disabled={disabled} value={value.surfaceStyle} onChange={(e) => {
        const surfaceStyle = e.target.value as FormatToolbarState["surfaceStyle"];
        onPatch({ surfaceStyle, shadowToken: SURFACE_SHADOW_MAP[surfaceStyle] }, { boxShadow: SURFACE_SHADOW_MAP[surfaceStyle] }, { itemId: `${ffId}:surface`, category: "radius_and_surface", selectorRole: ffId, beforeValue: value.surfaceStyle, afterValue: surfaceStyle, patchPayload: { surfaceStyle } });
      }} style={BTN_STYLE}>
        <option value="flat">{t("editPlane.format.surfaceFlat", "Phẳng")}</option>
        <option value="border">{t("editPlane.format.surfaceBorder", "Viền")}</option>
        <option value="elevated">{t("editPlane.format.surfaceElevated", "Nổi")}</option>
        <option value="glass">{t("editPlane.format.surfaceGlass", "Kính mờ")}</option>
      </select>
      <select aria-label={t("editPlane.format.radius", "Bo góc")} disabled={disabled} value={value.radiusToken} onChange={(e) => {
        const radiusToken = e.target.value;
        onPatch({ radiusToken }, { borderRadius: radiusToken }, { itemId: `${ffId}:radius`, category: "radius_and_surface", selectorRole: ffId, beforeValue: value.radiusToken, afterValue: radiusToken, patchPayload: { borderRadius: radiusToken } });
      }} style={BTN_STYLE}>
        {RADIUS_TOKENS.map((r) => <option key={r.token} value={r.token}>{t(r.key, r.fallback)}</option>)}
      </select>
      <select aria-label={t("editPlane.format.padding", "Đệm trong")} disabled={disabled} value={value.paddingPx} onChange={(e) => { const paddingPx = Number(e.target.value); onPatch({ paddingPx }, { padding: `${paddingPx}px` }); }} style={{ ...BTN_STYLE, fontVariantNumeric: "tabular-nums" }}>
        {PADDING_STEPS.map((px) => <option key={px} value={px}>{`${formatNumber(px)}px`}</option>)}
      </select>
    </div>
  );
};

const ColorAndBoxTriggerRow: React.FC<{
  value: FormatToolbarState;
  disabled: boolean;
  onTogglePopover: (slot: "text" | "bg" | "border" | "box") => void;
}> = ({ value, disabled, onTogglePopover }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "nowrap" }}>
      <button type="button" disabled={disabled} data-testid="uep-color-text-btn" aria-label={t("editPlane.format.textColor", "Màu chữ / Icon")} title={t("editPlane.format.textColor", "Màu chữ / Icon")} onClick={() => onTogglePopover("text")} style={BTN_STYLE}>
        <span style={{ width: "8px", height: "8px", borderRadius: "var(--radius-pill)", backgroundColor: value.textColorToken, border: "1px solid var(--border-default)" }} />
        <span>{t("editPlane.format.textColorShort", "Chữ")}</span>
      </button>
      <button type="button" disabled={disabled} data-testid="uep-color-bg-btn" aria-label={t("editPlane.format.bgColor", "Màu nền khung")} title={t("editPlane.format.bgColor", "Màu nền khung")} onClick={() => onTogglePopover("bg")} style={BTN_STYLE}>
        <span style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: value.bgColorToken, border: "1px solid var(--border-default)" }} />
        <span>{t("editPlane.format.bgShort", "Màu nền")}</span>
      </button>
      <button type="button" disabled={disabled} data-testid="uep-color-border-btn" aria-label={t("editPlane.format.borderColor", "Màu viền")} title={t("editPlane.format.borderColor", "Màu viền")} onClick={() => onTogglePopover("border")} style={BTN_STYLE}>
        <span style={{ width: "8px", height: "8px", borderRadius: "2px", border: `2px solid ${value.borderColorToken}` }} />
        <span>{t("editPlane.format.borderShort", "Màu viền")}</span>
      </button>
      <button type="button" disabled={disabled} data-testid="uep-box-style-btn" aria-label={t("editPlane.format.boxStyle", "Bề mặt, bo góc & đệm")} title={t("editPlane.format.boxStyle", "Bề mặt, bo góc & đệm")} onClick={() => onTogglePopover("box")} style={{ ...BTN_STYLE, marginLeft: "auto" }}>
        <BrandIcon name="layers" size={11} strokeWidth={1.85} color="currentColor" />
        <span>{t("editPlane.format.boxShort", "Khung")}</span>
      </button>
    </div>
  );
};

function applyColorSlotSelection(opts: {
  ffId: string;
  slot: "text" | "bg" | "border";
  token: string;
  value: FormatToolbarState;
  emitPatch: PatchFn;
}): void {
  const { ffId, slot, token, value, emitPatch } = opts;
  if (slot === "text") {
    emitPatch({ textColorToken: token }, { color: token }, { itemId: `${ffId}:color`, category: "color_tokens", selectorRole: ffId, beforeValue: value.textColorToken, afterValue: token, patchPayload: { color: token } });
    return;
  }
  if (slot === "bg") {
    const pairedText = resolveSemanticPairedTextToken(token);
    emitPatch({ bgColorToken: token, textColorToken: pairedText }, { backgroundColor: token, color: pairedText }, { itemId: `${ffId}:bg`, category: "color_tokens", selectorRole: ffId, beforeValue: value.bgColorToken, afterValue: token, patchPayload: { backgroundColor: token, color: pairedText } });
    return;
  }
  emitPatch({ borderColorToken: token }, { borderColor: token }, { itemId: `${ffId}:border`, category: "color_tokens", selectorRole: ffId, beforeValue: value.borderColorToken, afterValue: token, patchPayload: { borderColor: token } });
}

export const UnifiedFormatToolbar: React.FC<UnifiedFormatToolbarProps> = ({ ffId, archetype, hasText = true, disabled = false, value, onChange }) => {
  const { t } = useTranslation();
  const [openPopover, setOpenPopover] = useState<"text" | "bg" | "border" | "box" | null>(null);
  const contrastWarning = hasContrastCollision(value.textColorToken, value.bgColorToken);
  const emitPatch: PatchFn = (partial, stylePatch, sync) => onChange({ ...value, ...partial }, stylePatch, sync);
  const handleSelectColor = (slot: "text" | "bg" | "border", token: string) => {
    applyColorSlotSelection({ ffId, slot, token, value, emitPatch });
    setOpenPopover(null);
  };
  const activeColorToken = openPopover === "text" ? value.textColorToken : openPopover === "bg" ? value.bgColorToken : value.borderColorToken;

  return (
    <div data-testid="uep-format-toolbar" style={{ position: "sticky", top: 0, zIndex: 5, backgroundColor: "var(--bg-surface)", borderBottom: "1px solid var(--border-subtle)", padding: "6px 8px", display: "flex", flexDirection: "column", gap: "4px" }}>
      {hasText && <TypographyRow ffId={ffId} archetype={archetype} value={value} disabled={disabled} onPatch={emitPatch} />}
      <ColorAndBoxTriggerRow value={value} disabled={disabled} onTogglePopover={(s) => setOpenPopover((p) => (p === s ? null : s))} />
      {contrastWarning && (
        <div data-testid="uep-contrast-warning" role="alert" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", padding: "3px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--state-warning)", fontSize: "10px", color: "var(--text-primary)" }}>
          <span>{t("editPlane.format.lowContrastWarn", "Tương phản chữ thấp")}</span>
          <button type="button" disabled={disabled} data-testid="uep-fix-contrast-btn" onClick={() => {
            handleSelectColor("text", resolveSemanticPairedTextToken(value.bgColorToken));
          }} style={{ ...BTN_STYLE, height: "20px", color: "var(--action-primary)" }}>{t("editPlane.format.fixContrastBtn", "Chỉnh rõ chữ")}</button>
        </div>
      )}
      {(openPopover === "text" || openPopover === "bg" || openPopover === "border") && <ColorSlotPopover slot={openPopover} activeToken={activeColorToken} onSelect={(tok) => handleSelectColor(openPopover, tok)} />}
      {openPopover === "box" && <BoxStylePopover ffId={ffId} value={value} disabled={disabled} onPatch={emitPatch} />}
    </div>
  );
};
