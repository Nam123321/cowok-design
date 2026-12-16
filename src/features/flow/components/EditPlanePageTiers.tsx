// @story 06.2, 17.2, 17.5
// @implements 3-Tier Edit Studio Tab 1 Hierarchy (Tier 1 Project Brand + Tier 2 Page Background & Quick Steering)
import React, { useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DensityScalePreset } from "../../../lib/validations/material-vault";
import type { SteeringChipId } from "../../sketch-polish/SteeringChipsBar";
import { DensityDialControl } from "./HtmlPreviewToolbarControls";
import { usePageSteeringContext } from "./PageSteeringContext";
import { ICON_STROKE_WIDTH, ICON_XS, MINI_BTN } from "./editPlaneShared";

const SEMIBOLD_WEIGHT = 600;

const TIER_CARD_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  padding: "7px 8px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
};

const TIER_HEADING_STYLE: React.CSSProperties = {
  fontSize: "10.5px",
  fontWeight: SEMIBOLD_WEIGHT,
  color: "var(--text-secondary)",
  letterSpacing: "0.01em",
};

const PAGE_BG_OPTIONS: ReadonlyArray<{ id: string; token: string; key: string; fallback: string }> = [
  { id: "default", token: "var(--bg-canvas)", key: "editPlane.tier2.bgDefault", fallback: "Mặc định" },
  { id: "subtle", token: "var(--bg-subtle)", key: "editPlane.tier2.bgSubtle", fallback: "Giấy dịu" },
  { id: "surface", token: "var(--bg-surface)", key: "editPlane.tier2.bgSurface", fallback: "Nổi nhẹ" },
  { id: "elevated", token: "var(--bg-elevated)", key: "editPlane.tier2.bgElevated", fallback: "Tương phản" },
];

const PAGE_STEERING_CHIPS: ReadonlyArray<{ id: SteeringChipId; testId: string; labelKey: string; fallback: string }> = [
  { id: "more-whitespace", testId: "uep-steer-more-whitespace", labelKey: "sketchPolish.chipMoreWhitespace", fallback: "Thoáng hơn" },
  { id: "denser-layout", testId: "uep-steer-denser-layout", labelKey: "sketchPolish.chipDenserLayout", fallback: "Gọn hơn" },
  { id: "softer-corners", testId: "uep-steer-softer-corners", labelKey: "sketchPolish.chipSofterCorners", fallback: "Bo góc mềm" },
  { id: "sharper-corners", testId: "uep-steer-sharper-corners", labelKey: "sketchPolish.chipSharperCorners", fallback: "Góc sắc nét" },
  { id: "stronger-type", testId: "uep-steer-stronger-type", labelKey: "sketchPolish.chipStrongerType", fallback: "Chữ nổi bật" },
];

export const EditPlaneProjectAndPageTiers: React.FC<{
  densityScale: DensityScalePreset;
  isLocked: boolean;
  onSelectDensityScale: (scale: DensityScalePreset) => void;
}> = ({ densityScale, isLocked, onSelectDensityScale }) => {
  const { t } = useTranslation();
  const steering = usePageSteeringContext();
  const [localBgToken, setLocalBgToken] = useState("var(--bg-canvas)");
  const activeBgToken = steering?.pageSurfaceToken ?? localBgToken;

  const swatches = [
    { key: "primary", color: steering?.brandSwatches?.primary ?? "var(--action-primary)" },
    { key: "canvas", color: steering?.brandSwatches?.canvas ?? "var(--bg-canvas)" },
    { key: "surface", color: steering?.brandSwatches?.surface ?? "var(--bg-surface)" },
    { key: "text", color: steering?.brandSwatches?.text ?? "var(--text-primary)" },
  ];

  const handleSelectBg = (token: string) => {
    setLocalBgToken(token);
    steering?.onSelectPageSurfaceToken(token);
  };

  return (
    <>
      <section data-testid="uep-tier1-brand" style={TIER_CARD_STYLE}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
          <span style={TIER_HEADING_STYLE}>{t("editPlane.tier1.title", "Tầng 1 · Nhận diện & Màu Dự án")}</span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            {swatches.map((sw) => (
              <span
                key={sw.key}
                aria-hidden="true"
                style={{
                  width: "10px",
                  height: "10px",
                  borderRadius: "var(--radius-pill)",
                  backgroundColor: sw.color,
                  border: "1px solid var(--border-default)",
                }}
              />
            ))}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
          <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
            {t("editPlane.color.projectPaletteLabel", "Bảng màu & Nhận diện toàn dự án")}
          </span>
          <button
            type="button"
            data-testid="uep-open-brand-studio-btn"
            onClick={() => {
              if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:open-brand-studio"));
            }}
            style={{ ...MINI_BTN, height: "22px", color: "var(--action-primary)", borderColor: "var(--border-default)", flexShrink: 0 }}
          >
            <BrandIcon name="layers" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
            <span>{t("brandStudio.openPaletteBtn", "Brand Studio")}</span>
          </button>
        </div>
      </section>

      <section data-testid="uep-tier2-page" style={TIER_CARD_STYLE}>
        <span style={TIER_HEADING_STYLE}>{t("editPlane.tier2.title", "Tầng 2 · Bố cục & Nền Trang")}</span>

        <div data-testid="uep-page-bg-pills" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
          <span style={{ fontSize: "10.5px", color: "var(--text-secondary)" }}>
            {t("editPlane.tier2.pageBgLabel", "Nền trang")}
          </span>
          <div style={{ display: "inline-flex", gap: "3px", flexWrap: "wrap" }}>
            {PAGE_BG_OPTIONS.map((opt) => {
              const active = activeBgToken === opt.token;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`uep-page-bg-${opt.id}`}
                  aria-pressed={active}
                  disabled={isLocked}
                  onClick={() => handleSelectBg(opt.token)}
                  style={{
                    ...MINI_BTN,
                    height: "21px",
                    padding: "0 6px",
                    fontSize: "10px",
                    borderColor: active ? "var(--action-primary)" : "var(--border-subtle)",
                    backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
                    color: active ? "var(--action-primary)" : "var(--text-secondary)",
                    fontWeight: active ? SEMIBOLD_WEIGHT : 400,
                  }}
                >
                  <span aria-hidden="true" style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: opt.token, border: "1px solid var(--border-default)" }} />
                  <span>{t(opt.key, opt.fallback)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div data-testid="uep-density-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
          <span style={{ fontSize: "10.5px", color: "var(--text-secondary)", fontWeight: 500 }}>
            {t("editPlane.density.sectionLabel", "Mật độ & Nhịp đọc")}
          </span>
          <DensityDialControl densityScale={densityScale} isReadOnly={isLocked} onSelectDensityScale={onSelectDensityScale} />
        </div>

        <div data-testid="uep-page-steering-controls" style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap", borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
          {PAGE_STEERING_CHIPS.map((chip) => {
            const isActive = steering?.activeChipId === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                data-testid={chip.testId}
                aria-pressed={isActive}
                disabled={isLocked || Boolean(steering?.isApplying)}
                onClick={() => steering?.onSelectChip(chip.id)}
                style={{
                  ...MINI_BTN,
                  height: "21px",
                  padding: "0 6px",
                  fontSize: "10px",
                  borderColor: isActive ? "var(--action-primary)" : "var(--border-subtle)",
                  backgroundColor: isActive ? "var(--bg-selected)" : "var(--bg-workspace)",
                  color: isActive ? "var(--action-primary)" : "var(--text-secondary)",
                }}
              >
                {t(chip.labelKey, chip.fallback)}
              </button>
            );
          })}
          {steering?.canUndo && (
            <button
              type="button"
              data-testid="uep-steering-undo-btn"
              onClick={steering.onUndo}
              style={{ ...MINI_BTN, height: "21px", padding: "0 6px", fontSize: "10px", color: "var(--text-secondary)" }}
            >
              {t("common.undo", "Hoàn tác")}
            </button>
          )}
        </div>
      </section>
    </>
  );
};
