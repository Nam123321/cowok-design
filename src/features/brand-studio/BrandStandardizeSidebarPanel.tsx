// @story 17.3
// @implements AC-05 (Brand Studio Tab 2: Global Component Token & Effects Standardization Embedding Story 17.2 Studio)
import React, { useState } from "react";
import { useTranslation } from "../../hooks/useTranslation";
import type { BrandProposalV1 } from "../../lib/validations/cognitive-studio";
import {
  applyFxToggleWithRules,
  DEFAULT_MASTER_FX_CATALOG,
  type CatalogMaterialItem,
  type ComponentArchetype,
  type FxChannel,
  type FxEasingPreset,
  type FxSpeedPreset,
  type FxStackEntry,
  type FxStaggerDelay,
} from "../../lib/validations/material-vault";
import { EffectsShowroomModal } from "../flow/components/EffectsShowroomModal";
import { useMasterCatalogHydration } from "../flow/components/PreSaveHarmonyPopover";
import { UnifiedEditPlaneEffectsTab } from "../flow/components/UnifiedEditPlaneEffectsTab";
import type { useBrandStudioController } from "./useBrandStudioController";

type Controller = ReturnType<typeof useBrandStudioController>;

const FONT_WEIGHT_SEMIBOLD = 600;
const DEFAULT_FX_SPEED_MS: FxSpeedPreset = 480;
const MIN_COMBO_ITEMS = 2;
const HEX_RADIX = 16;
const HEX_PAD_LEN = 2;
const RGB_BLUE_INDEX = 3;
const HASH_CHAR_CODE = 35;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const CSS_VAR_NAME_RE = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/;
const RGB_MATCH_RE = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i;

const TOKEN_ACCENT_VAR = "var(--accent-primary)";
const TOKEN_SURFACE_VAR = "var(--bg-card)";
const TOKEN_BORDER_VAR = "var(--border-subtle)";

const RADIUS_CHIPS: ReadonlyArray<{ val: BrandProposalV1["radiusScale"]; key: string; fb: string }> = [
  { val: "sharp", key: "brandStudio.radiusSharp", fb: "Vuông nhẹ" },
  { val: "balanced", key: "brandStudio.radiusBalanced", fb: "Cân đối" },
  { val: "soft", key: "brandStudio.radiusSoft", fb: "Mềm mại" },
  { val: "pill", key: "editPlane.format.radiusPill", fb: "Viên thuốc" },
];

const DENSITY_CHIPS: ReadonlyArray<{ val: BrandProposalV1["density"]; key: string; fb: string }> = [
  { val: "compact", key: "brandStudio.densityCompact", fb: "Gọn" },
  { val: "comfortable", key: "brandStudio.densityComfortable", fb: "Thoáng" },
  { val: "airy", key: "brandStudio.densityAiry", fb: "Rộng" },
];

const ARCHETYPE_OPTIONS: readonly ComponentArchetype[] = ["card", "button", "nav", "kpi", "table"];
const FONT_PRESETS: ReadonlyArray<{ label: string; heading: string; body: string }> = [
  { label: "Inter · Inter", heading: "Inter, system-ui, sans-serif", body: "Inter, system-ui, sans-serif" },
  { label: "Plus Jakarta · Inter", heading: "'Plus Jakarta Sans', system-ui, sans-serif", body: "Inter, system-ui, sans-serif" },
  { label: "Space Grotesk · Inter", heading: "'Space Grotesk', system-ui, sans-serif", body: "Inter, system-ui, sans-serif" },
  { label: "Merriweather · Inter", heading: "Merriweather, Georgia, serif", body: "Inter, system-ui, sans-serif" },
];

export interface BrandStandardizeSidebarPanelProps {
  controller: Controller;
  activeProposal: BrandProposalV1 | null;
}

function buildChipStyle(active: boolean): React.CSSProperties {
  return {
    height: "22px",
    padding: "0 7px",
    borderRadius: "var(--radius-xs)",
    border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
    backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)",
    color: active ? "var(--action-primary)" : "var(--text-secondary)",
    fontSize: "10.5px",
    fontWeight: FONT_WEIGHT_SEMIBOLD,
    cursor: "pointer",
  };
}

function resolveSemanticColorHex(tokenValue: string | undefined, semanticVar: string): string | undefined {
  if (tokenValue && HEX_COLOR_RE.test(tokenValue)) return tokenValue;
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return undefined;
  const varName = CSS_VAR_NAME_RE.exec(semanticVar)?.[1];
  if (!varName) return undefined;
  const computed = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (HEX_COLOR_RE.test(computed)) return computed;
  const rgbMatch = RGB_MATCH_RE.exec(computed);
  if (!rgbMatch) return undefined;
  const channels = [rgbMatch[1], rgbMatch[2], rgbMatch[RGB_BLUE_INDEX]].map((n) => Number(n).toString(HEX_RADIX).padStart(HEX_PAD_LEN, "0"));
  return `${String.fromCharCode(HASH_CHAR_CODE)}${channels.join("")}`;
}

const RadiusAndDensityPickers: React.FC<{ controller: Controller; activeProposal: BrandProposalV1 | null }> = ({ controller, activeProposal }) => {
  const { t } = useTranslation();
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <span style={{ fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("editPlane.format.radiusColon", "Bo góc:")}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
          {RADIUS_CHIPS.map((r) => (
            <button key={r.val} type="button" data-testid={`brand-std-radius-${r.val}`} aria-pressed={activeProposal?.radiusScale === r.val} onClick={() => controller.updateActiveProposalStyle({ radiusScale: r.val })} style={buildChipStyle(activeProposal?.radiusScale === r.val)}>
              {t(r.key, r.fb)}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <span style={{ fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("brandStudio.densityColon", "Mật độ:")}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
          {DENSITY_CHIPS.map((d) => (
            <button key={d.val} type="button" data-testid={`brand-std-density-${d.val}`} aria-pressed={activeProposal?.density === d.val} onClick={() => controller.updateActiveProposalStyle({ density: d.val })} style={buildChipStyle(activeProposal?.density === d.val)}>
              {t(d.key, d.fb)}
            </button>
          ))}
        </div>
      </div>
    </>
  );
};

const TokenColorSwatchInput: React.FC<{
  testId: string;
  label: string;
  tokenValue: string | undefined;
  semanticFallbackVar: string;
  onChangeColor: (hex: string) => void;
}> = ({ testId, label, tokenValue, semanticFallbackVar, onChangeColor }) => {
  const resolvedHex = resolveSemanticColorHex(tokenValue, semanticFallbackVar);
  const swatchBg = tokenValue && HEX_COLOR_RE.test(tokenValue) ? tokenValue : semanticFallbackVar;
  return (
    <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--text-secondary)" }}>
      <input
        key={`${testId}-${swatchBg}`}
        type="color"
        data-testid={testId}
        defaultValue={resolvedHex}
        onChange={(e) => onChangeColor(e.target.value)}
        style={{ width: "22px", height: "20px", padding: 0, border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-xs)", backgroundColor: swatchBg, cursor: "pointer" }}
      />
      <span>{label}</span>
    </label>
  );
};

const ColorAndFontPickers: React.FC<{ controller: Controller; activeProposal: BrandProposalV1 | null }> = ({ controller, activeProposal }) => {
  const { t } = useTranslation();
  const modeTokens = (activeProposal?.themeModes.find((m) => m.modeId === controller.activeModeId) ?? activeProposal?.themeModes[0])?.tokens ?? {};
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <span style={{ fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("brandStudio.stdColorsLabel", "Màu chủ đạo & bề mặt:")}</span>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "6px" }}>
          <TokenColorSwatchInput testId="brand-std-color-primary" label={t("editPlane.format.colorBorder", "Chủ đạo")} tokenValue={modeTokens["--action-primary"]} semanticFallbackVar={TOKEN_ACCENT_VAR} onChangeColor={(v) => controller.updateActiveProposalTokens({ "--action-primary": v })} />
          <TokenColorSwatchInput testId="brand-std-color-surface" label={t("editPlane.format.colorBg", "Nền")} tokenValue={modeTokens["--bg-surface"]} semanticFallbackVar={TOKEN_SURFACE_VAR} onChangeColor={(v) => controller.updateActiveProposalTokens({ "--bg-surface": v })} />
          <TokenColorSwatchInput testId="brand-std-color-border" label={t("editPlane.format.colorText", "Viền")} tokenValue={modeTokens["--border-default"]} semanticFallbackVar={TOKEN_BORDER_VAR} onChangeColor={(v) => controller.updateActiveProposalTokens({ "--border-default": v })} />
        </div>
      </div>
      <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
        <span>{t("brandStudio.stdFontsLabel", "Cặp phông chữ:")}</span>
        <select
          data-testid="brand-std-font-select"
          value={activeProposal?.fontPairing.heading ?? FONT_PRESETS[0]!.heading}
          onChange={(e) => {
            const preset = FONT_PRESETS.find((f) => f.heading === e.target.value) ?? FONT_PRESETS[0]!;
            controller.updateActiveProposalTokens({}, { heading: preset.heading, body: preset.body });
          }}
          style={{ height: "24px", padding: "0 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px" }}
        >
          {FONT_PRESETS.map((f) => <option key={f.label} value={f.heading}>{f.label}</option>)}
        </select>
      </label>
    </>
  );
};

const TokenControlsBlock: React.FC<{ controller: Controller; activeProposal: BrandProposalV1 | null }> = ({ controller, activeProposal }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
    <RadiusAndDensityPickers controller={controller} activeProposal={activeProposal} />
    <ColorAndFontPickers controller={controller} activeProposal={activeProposal} />
  </div>
);

function mapRecipeItemsToStack(items: CatalogMaterialItem[]): FxStackEntry[] {
  return items.map((item) => ({
    channel: item.fxChannel,
    fxId: item.id,
    cssVars: item.cssVars ?? {},
    motionAttr: item.motionAttr,
    microAttr: item.microAttr,
    iconAnimAttr: item.iconAnimAttr,
  }));
}

function useStandardizeSidebarState(controller: Controller) {
  const [archetype, setArchetype] = useState<ComponentArchetype>("card");
  const [fxStack, setFxStack] = useState<FxStackEntry[]>([]);
  const [savedComboSig, setSavedComboSig] = useState("");
  const [speedMs, setSpeedMs] = useState<FxSpeedPreset>(DEFAULT_FX_SPEED_MS);
  const [staggerDelayMs, setStaggerDelayMs] = useState<FxStaggerDelay>(0);
  const [easingPreset, setEasingPreset] = useState<FxEasingPreset>("cinematic");
  const [isShowroomOpen, setIsShowroomOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const { masterCatalog, customizedKit } = useMasterCatalogHydration("fe-app", archetype);
  const comboSig = fxStack.map((x) => `${x.channel}:${x.fxId}`).sort().join("|");
  const toggleEffect = (item: CatalogMaterialItem) => setFxStack((prev) => applyFxToggleWithRules(prev, item));
  const persistSpecs = async (toastMessage: string, markComboSaved = false) => {
    setIsSaving(true);
    try {
      const ok = await controller.saveStandardizedDesignSpecs({ archetype, fxIds: fxStack.map((x) => x.fxId), speedMs, staggerDelayMs, easingPreset, toastMessage });
      if (ok && markComboSaved) setSavedComboSig(comboSig);
    } finally {
      setIsSaving(false);
    }
  };
  return {
    archetype, setArchetype, fxStack, setFxStack, savedComboSig, speedMs, setSpeedMs,
    staggerDelayMs, setStaggerDelayMs, easingPreset, setEasingPreset, isShowroomOpen, setIsShowroomOpen,
    isSaving, masterCatalog, customizedKit, comboSig, toggleEffect, persistSpecs,
  };
}

export const BrandStandardizeSidebarPanel: React.FC<BrandStandardizeSidebarPanelProps> = ({ controller, activeProposal }) => {
  const { t } = useTranslation();
  const s = useStandardizeSidebarState(controller);
  const saveMsg = t("brandStudio.saveStandardizeSuccess", "Đã lưu quy chuẩn Component & Hiệu ứng vào Living Spec (04/07/08).");

  return (
    <div data-testid="brand-standardize-panel" style={{ flex: 1, overflowY: "auto", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "10px", minHeight: 0 }}>
      <TokenControlsBlock controller={controller} activeProposal={activeProposal} />
      <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
        <span>{t("brandStudio.stdComponentLabel", "Áp hiệu ứng chuẩn cho:")}</span>
        <select data-testid="brand-std-archetype-select" value={s.archetype} onChange={(e) => s.setArchetype(e.target.value as ComponentArchetype)} style={{ height: "24px", padding: "0 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "10.5px" }}>
          {ARCHETYPE_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </label>
      <UnifiedEditPlaneEffectsTab
        surface="fe-app" archetype={s.archetype} activeStack={s.fxStack} hasUnsavedCombo={s.fxStack.length >= MIN_COMBO_ITEMS && s.comboSig !== s.savedComboSig}
        speedMs={s.speedMs} staggerDelayMs={s.staggerDelayMs} easingPreset={s.easingPreset}
        customizedKit={s.customizedKit} masterCatalog={s.masterCatalog ?? DEFAULT_MASTER_FX_CATALOG}
        onToggleEffect={s.toggleEffect} onApplyRecipe={(items) => s.setFxStack(mapRecipeItemsToStack(items))}
        onRemoveFxId={(fxId: string) => s.setFxStack((prev) => prev.filter((x) => x.fxId !== fxId))}
        onRemoveChannel={(ch: FxChannel) => s.setFxStack((prev) => prev.filter((x) => x.channel !== ch))}
        onChangeSpeed={s.setSpeedMs} onChangeStagger={s.setStaggerDelayMs} onChangeEasing={s.setEasingPreset}
        onReplay={() => controller.updateActiveProposalTokens({ "--cowok-fx-dur": `${s.speedMs}ms` })}
        onSaveCombo={() => { void s.persistSpecs(saveMsg, true); }}
        onOpenShowroom={() => s.setIsShowroomOpen(true)}
      />
      <button type="button" data-testid="brand-standardize-save-spec-btn" disabled={s.isSaving} onClick={() => { void s.persistSpecs(saveMsg); }} style={{ height: "30px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}>
        {t("brandStudio.saveStandardizeBtn", "Lưu chuẩn Component & Hiệu ứng vào Spec")}
      </button>
      <EffectsShowroomModal isOpen={s.isShowroomOpen} surface="fe-app" archetype={s.archetype} activeFxIds={s.fxStack.map((x) => x.fxId)} activeStack={s.fxStack} catalog={s.masterCatalog ?? DEFAULT_MASTER_FX_CATALOG} onToggleEffect={s.toggleEffect} onClose={() => s.setIsShowroomOpen(false)} />
    </div>
  );
};
