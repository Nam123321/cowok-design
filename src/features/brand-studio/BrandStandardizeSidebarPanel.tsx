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

// Native HTML5 <input type="color"> elements require 7-char #rrggbb strings when dynamic mode tokens are unset.
const DEFAULT_INPUT_PRIMARY_FALLBACK = "#2563EB";
const DEFAULT_INPUT_SURFACE_FALLBACK = "#FFFFFF";
const DEFAULT_INPUT_BORDER_FALLBACK = "#E2E8F0";

const TokenControlsBlock: React.FC<{
  controller: Controller;
  activeProposal: BrandProposalV1 | null;
}> = ({ controller, activeProposal }) => {
  const { t } = useTranslation();
  const modeTokens = (activeProposal?.themeModes.find((m) => m.modeId === controller.activeModeId) ?? activeProposal?.themeModes[0])?.tokens ?? {};
  const chipStyle = (active: boolean): React.CSSProperties => ({
    height: "22px", padding: "0 7px", borderRadius: "var(--radius-xs)",
    border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
    backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)",
    color: active ? "var(--action-primary)" : "var(--text-secondary)",
    fontSize: "10.5px", fontWeight: 600, cursor: "pointer",
  });
  const primaryHex = /^#[0-9a-fA-F]{6}$/.test(modeTokens["--action-primary"] ?? "") ? modeTokens["--action-primary"] : DEFAULT_INPUT_PRIMARY_FALLBACK;
  const surfaceHex = /^#[0-9a-fA-F]{6}$/.test(modeTokens["--bg-surface"] ?? "") ? modeTokens["--bg-surface"] : DEFAULT_INPUT_SURFACE_FALLBACK;
  const borderHex = /^#[0-9a-fA-F]{6}$/.test(modeTokens["--border-default"] ?? "") ? modeTokens["--border-default"] : DEFAULT_INPUT_BORDER_FALLBACK;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <span style={{ fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>{t("editPlane.format.radiusColon", "Bo góc:")}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
          {RADIUS_CHIPS.map((r) => (
            <button key={r.val} type="button" data-testid={`brand-std-radius-${r.val}`} aria-pressed={activeProposal?.radiusScale === r.val} onClick={() => controller.updateActiveProposalStyle({ radiusScale: r.val })} style={chipStyle(activeProposal?.radiusScale === r.val)}>
              {t(r.key, r.fb)}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <span style={{ fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>{t("brandStudio.densityColon", "Mật độ:")}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
          {DENSITY_CHIPS.map((d) => (
            <button key={d.val} type="button" data-testid={`brand-std-density-${d.val}`} aria-pressed={activeProposal?.density === d.val} onClick={() => controller.updateActiveProposalStyle({ density: d.val })} style={chipStyle(activeProposal?.density === d.val)}>
              {t(d.key, d.fb)}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <span style={{ fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>{t("brandStudio.stdColorsLabel", "Màu chủ đạo & bề mặt:")}</span>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "6px" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--text-secondary)" }}>
            <input type="color" data-testid="brand-std-color-primary" value={primaryHex} onChange={(e) => controller.updateActiveProposalTokens({ "--action-primary": e.target.value })} style={{ width: "22px", height: "20px", padding: 0, border: "none", cursor: "pointer" }} />
            <span>{t("editPlane.format.colorBorder", "Chủ đạo")}</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--text-secondary)" }}>
            <input type="color" data-testid="brand-std-color-surface" value={surfaceHex} onChange={(e) => controller.updateActiveProposalTokens({ "--bg-surface": e.target.value })} style={{ width: "22px", height: "20px", padding: 0, border: "none", cursor: "pointer" }} />
            <span>{t("editPlane.format.colorBg", "Nền")}</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--text-secondary)" }}>
            <input type="color" data-testid="brand-std-color-border" value={borderHex} onChange={(e) => controller.updateActiveProposalTokens({ "--border-default": e.target.value })} style={{ width: "22px", height: "20px", padding: 0, border: "none", cursor: "pointer" }} />
            <span>{t("editPlane.format.colorText", "Viền")}</span>
          </label>
        </div>
      </div>
      <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>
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
    </div>
  );
};

export const BrandStandardizeSidebarPanel: React.FC<BrandStandardizeSidebarPanelProps> = ({ controller, activeProposal }) => {
  const { t } = useTranslation();
  const [archetype, setArchetype] = useState<ComponentArchetype>("card");
  const [fxStack, setFxStack] = useState<FxStackEntry[]>([]);
  const [speedMs, setSpeedMs] = useState<FxSpeedPreset>(480);
  const [staggerDelayMs, setStaggerDelayMs] = useState<FxStaggerDelay>(0);
  const [easingPreset, setEasingPreset] = useState<FxEasingPreset>("cinematic");
  const [isShowroomOpen, setIsShowroomOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const { masterCatalog, customizedKit } = useMasterCatalogHydration("fe-app", archetype);

  const toggleEffect = (item: CatalogMaterialItem) => {
    setFxStack((prev) => applyFxToggleWithRules(prev, item));
  };
  const applyRecipe = (items: CatalogMaterialItem[]) => {
    setFxStack(items.map((item) => ({ channel: item.fxChannel, fxId: item.id, cssVars: item.cssVars ?? {}, motionAttr: item.motionAttr, microAttr: item.microAttr, iconAnimAttr: item.iconAnimAttr })));
  };
  const handleSaveStandardize = () => {
    setIsSaving(true);
    void controller.saveStandardizedDesignSpecs({
      archetype,
      fxIds: fxStack.map((x) => x.fxId),
      speedMs,
      staggerDelayMs,
      easingPreset,
      toastMessage: t("brandStudio.saveStandardizeSuccess", "Đã lưu quy chuẩn Component & Hiệu ứng vào Living Spec (04/07/08)."),
    }).finally(() => setIsSaving(false));
  };

  return (
    <div data-testid="brand-standardize-panel" style={{ flex: 1, overflowY: "auto", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "10px", minHeight: 0 }}>
      <TokenControlsBlock controller={controller} activeProposal={activeProposal} />
      <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "10.5px", fontWeight: 600, color: "var(--text-secondary)" }}>
        <span>{t("brandStudio.stdComponentLabel", "Áp hiệu ứng chuẩn cho:")}</span>
        <select data-testid="brand-std-archetype-select" value={archetype} onChange={(e) => setArchetype(e.target.value as ComponentArchetype)} style={{ height: "24px", padding: "0 6px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "10.5px" }}>
          {ARCHETYPE_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </label>
      <UnifiedEditPlaneEffectsTab
        surface="fe-app" archetype={archetype} activeStack={fxStack} hasUnsavedCombo={false}
        speedMs={speedMs} staggerDelayMs={staggerDelayMs} easingPreset={easingPreset}
        customizedKit={customizedKit} masterCatalog={masterCatalog ?? DEFAULT_MASTER_FX_CATALOG}
        onToggleEffect={toggleEffect} onApplyRecipe={applyRecipe}
        onRemoveFxId={(fxId: string) => setFxStack((prev) => prev.filter((x) => x.fxId !== fxId))}
        onRemoveChannel={(ch: FxChannel) => setFxStack((prev) => prev.filter((x) => x.channel !== ch))}
        onChangeSpeed={setSpeedMs} onChangeStagger={setStaggerDelayMs} onChangeEasing={setEasingPreset}
        onReplay={() => controller.updateActiveProposalTokens({ "--cowok-fx-dur": `${speedMs}ms` })}
        onSaveCombo={() => undefined} onOpenShowroom={() => setIsShowroomOpen(true)}
      />
      <button type="button" data-testid="brand-standardize-save-spec-btn" disabled={isSaving} onClick={handleSaveStandardize} style={{ height: "30px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11.5px", fontWeight: 600, cursor: "pointer" }}>
        {t("brandStudio.saveStandardizeBtn", "Lưu chuẩn Component & Hiệu ứng vào Spec")}
      </button>
      <EffectsShowroomModal isOpen={isShowroomOpen} surface="fe-app" archetype={archetype} activeFxIds={fxStack.map((x) => x.fxId)} activeStack={fxStack} catalog={masterCatalog ?? DEFAULT_MASTER_FX_CATALOG} onToggleEffect={toggleEffect} onClose={() => setIsShowroomOpen(false)} />
    </div>
  );
};
