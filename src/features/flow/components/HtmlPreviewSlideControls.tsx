// @story 04.1, 06.1, 06.5
// @implements AC-01, AC-02, AC-06 (Responsive Viewport Switcher, Slide Aspect/Zoom Controls & AI CSV/PDF Deck Generator Trigger)
import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { GenerateDeckResponse } from "../../../lib/validations/deck-generation";
import type { ViewportPreset } from "../../../lib/validations/screen-fixture";
import { DeckCsvGeneratorModal } from "./DeckCsvGeneratorModal";
import {
  COMPACT_CHECK_PX,
  COMPACT_CHEVRON_PX,
  COMPACT_ICON_PX,
  CompactOptionDropdown,
  MENU_ITEM_STYLE,
  MENU_PANEL_STYLE,
  measureAnchorCoords,
  TOOLBAR_ICON_BTN_BASE,
  usePortalMenuDismiss,
  WEIGHT_MEDIUM,
  WEIGHT_SEMIBOLD,
  type DropdownCoords,
} from "./HtmlPreviewToolbarControls";

const ICON_SIZE_SM = 12;
const DESKTOP_PX = 1440;
const LAPTOP_PX = 1280;
const TABLET_PX = 768;
const FOLD_INNER_PX = 712;
const MOBILE_PX = 390;
const FOLD_OUTER_PX = 344;
const PAN_SCALE_PCT = 100;
const DISABLED_OPACITY = 0.45;
const STROKE_DEFAULT = 1.85;

const VIEWPORT_ITEMS: ReadonlyArray<{
  preset: ViewportPreset;
  icon: "monitor" | "tablet" | "fold-inner" | "smartphone" | "fold-outer";
  pxWidth: number;
  shortLabel: string;
  i18nKey: string;
  defaultLabel: string;
}> = [
  { preset: "desktop-1440", icon: "monitor", pxWidth: DESKTOP_PX, shortLabel: "Desktop", i18nKey: "canvas.viewportDesktop", defaultLabel: "Desktop" },
  { preset: "laptop-1280x720", icon: "monitor", pxWidth: LAPTOP_PX, shortLabel: "Laptop", i18nKey: "canvas.viewportLaptopShortWide", defaultLabel: "Laptop 1280×720" },
  { preset: "tablet-768", icon: "tablet", pxWidth: TABLET_PX, shortLabel: "Tablet", i18nKey: "canvas.viewportTablet", defaultLabel: "Tablet" },
  { preset: "fold-inner-712", icon: "fold-inner", pxWidth: FOLD_INNER_PX, shortLabel: "Fold", i18nKey: "canvas.viewportFoldInner", defaultLabel: "Màn hình mở gập" },
  { preset: "mobile-390", icon: "smartphone", pxWidth: MOBILE_PX, shortLabel: "Mobile", i18nKey: "canvas.viewportMobile", defaultLabel: "Mobile" },
  { preset: "fold-outer-344", icon: "fold-outer", pxWidth: FOLD_OUTER_PX, shortLabel: "Cover", i18nKey: "canvas.viewportFoldOuter", defaultLabel: "Màn hình ngoài gập" },
];

export const TOOLBAR_PILL_GROUP_STYLE: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", backgroundColor: "var(--bg-workspace)",
  border: "1px solid var(--border-default)", borderRadius: "var(--radius-xs)", padding: "2px", gap: "2px", flexWrap: "nowrap",
};

const ViewportPresetPillGroup: React.FC<{
  aria: string;
  activePreset: ViewportPreset;
  isReadOnly?: boolean;
  onSetViewportPreset: (vp: ViewportPreset) => void;
}> = ({ aria, activePreset, isReadOnly, onSetViewportPreset }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={TOOLBAR_PILL_GROUP_STYLE} role="group" aria-label={aria}>
      {VIEWPORT_ITEMS.map(({ preset, icon, pxWidth, i18nKey, defaultLabel }) => {
        const isActive = activePreset === preset;
        const vpTitle = `${t(i18nKey, defaultLabel)} (${formatNumber(pxWidth)}px)`;
        return (
          <button
            key={preset}
            type="button"
            disabled={isReadOnly}
            data-testid={`viewport-btn-${preset}`}
            aria-pressed={isActive}
            onClick={() => onSetViewportPreset(preset)}
            title={vpTitle}
            aria-label={vpTitle}
            style={{
              ...TOOLBAR_ICON_BTN_BASE, height: "20px",
              backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
              color: isActive ? "var(--action-primary)" : "var(--text-muted)",
              opacity: isReadOnly ? DISABLED_OPACITY : 1, cursor: isReadOnly ? "not-allowed" : "pointer",
            }}
          >
            <BrandIcon name={icon} size={ICON_SIZE_SM} strokeWidth={STROKE_DEFAULT} color="currentColor" />
          </button>
        );
      })}
    </div>
  );
};

export const ViewportSwitcherControl: React.FC<{
  activePreset: ViewportPreset;
  isReadOnly?: boolean;
  isCompact: boolean;
  isIconOnly?: boolean;
  onSetViewportPreset: (vp: ViewportPreset) => void;
}> = ({ activePreset, isReadOnly, isCompact, isIconOnly = false, onSetViewportPreset }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const currentItem = VIEWPORT_ITEMS.find((item) => item.preset === activePreset) ?? VIEWPORT_ITEMS[0];
  const aria = t("canvas.viewportSwitcherAria", "Kích thước màn hình");
  if (!isCompact) {
    return <ViewportPresetPillGroup aria={aria} activePreset={activePreset} isReadOnly={isReadOnly} onSetViewportPreset={onSetViewportPreset} />;
  }
  return (
    <CompactOptionDropdown
      testId="viewport-preset-dropdown"
      ariaLabel={aria}
      title={`${t(currentItem.i18nKey, currentItem.defaultLabel)} (${formatNumber(currentItem.pxWidth)}px)`}
      activeLabel={currentItem.shortLabel}
      hideLabel={isIconOnly}
      activeIcon={currentItem.icon}
      disabled={isReadOnly}
      value={activePreset}
      options={VIEWPORT_ITEMS.map(({ preset, icon, pxWidth, i18nKey, defaultLabel }) => ({
        value: preset, icon, label: `${t(i18nKey, defaultLabel)} (${formatNumber(pxWidth)}px)`, testId: `viewport-btn-${preset}`,
      }))}
      onChange={onSetViewportPreset}
    />
  );
};

function toDeckAspectRatio(ar: "auto" | "16-9" | "16-10"): "16:9" | "16:10" | "Auto" {
  if (ar === "16-10") return "16:10";
  if (ar === "auto") return "Auto";
  return "16:9";
}

export const SlideDeckCsvMenuItem: React.FC<{
  hasProject: boolean;
  onOpen: () => void;
  onCloseMenu: () => void;
}> = ({ hasProject, onOpen, onCloseMenu }) => {
  const { t } = useTranslation();
  const triggerLabel = t("deckGen.openGeneratorMenuLabel", "Tạo Deck từ CSV/PDF");
  return (
    <button
      type="button"
      role="menuitem"
      disabled={!hasProject}
      data-testid="open-deck-csv-generator-btn"
      onClick={() => { if (!hasProject) return; onCloseMenu(); onOpen(); }}
      style={{ ...MENU_ITEM_STYLE, opacity: hasProject ? 1 : DISABLED_OPACITY, cursor: hasProject ? "pointer" : "not-allowed" }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
        <BrandIcon name="sparkles" size={COMPACT_ICON_PX} strokeWidth={STROKE_DEFAULT} color="currentColor" />
        <span>{triggerLabel}</span>
      </span>
    </button>
  );
};

export const SlideDeckCsvModalHost: React.FC<{
  isOpen: boolean;
  projectId?: string;
  aspectRatio: "auto" | "16-9" | "16-10";
  onClose: () => void;
  onDeckGenerated?: (response: GenerateDeckResponse) => void;
  onSyncToMainChat?: (summaryText: string) => void;
  onEmbedIntoActiveSlide?: (htmlSnippet: string, title: string) => void;
}> = (p) => {
  const resolvedProjectId = p.projectId?.trim() || "";
  if (!resolvedProjectId) return null;
  return (
    <DeckCsvGeneratorModal
      isOpen={p.isOpen}
      projectId={resolvedProjectId}
      aspectRatio={toDeckAspectRatio(p.aspectRatio)}
      onClose={p.onClose}
      onDeckGenerated={p.onDeckGenerated}
      onSyncToMainChat={p.onSyncToMainChat}
      onEmbedIntoActiveSlide={p.onEmbedIntoActiveSlide}
    />
  );
};

const SlideMenuRadioRow: React.FC<{
  label: string;
  selected: boolean;
  testId: string;
  onSelect: () => void;
}> = ({ label, selected, testId, onSelect }) => (
  <button
    type="button"
    role="menuitemradio"
    aria-checked={selected}
    data-testid={testId}
    onClick={onSelect}
    style={{
      ...MENU_ITEM_STYLE, fontFamily: "var(--font-mono)",
      backgroundColor: selected ? "var(--bg-selected)" : "transparent",
      color: selected ? "var(--action-primary)" : "var(--text-primary)",
      fontWeight: selected ? WEIGHT_SEMIBOLD : WEIGHT_MEDIUM,
    }}
  >
    <span>{label}</span>
    {selected && <BrandIcon name="check" size={COMPACT_CHECK_PX} strokeWidth={STROKE_DEFAULT} color="currentColor" />}
  </button>
);

const SlideFrameMenuPortal: React.FC<{
  menuRef: React.RefObject<HTMLDivElement | null>;
  coords: DropdownCoords;
  aspectRatio: "auto" | "16-9" | "16-10";
  aspectLabels: Record<"auto" | "16-9" | "16-10", string>;
  activeZoom: "fit" | "pan-100";
  zoomOptions: ReadonlyArray<{ value: "fit" | "pan-100"; label: string; testId: string }>;
  hasZoomControl: boolean;
  onPickAspect: (ar: "auto" | "16-9" | "16-10") => void;
  onPickZoom: (z: "fit" | "pan-100") => void;
}> = (m) => {
  const { t } = useTranslation();
  const headerStyle: React.CSSProperties = { padding: "3px 8px", fontSize: "9.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-muted)", textTransform: "uppercase" };
  return createPortal(
    <div ref={m.menuRef} role="menu" data-testid="slide-frame-menu" style={{ ...MENU_PANEL_STYLE, minWidth: "172px", top: `${m.coords.top}px`, left: `${m.coords.left}px` }}>
      <div style={headerStyle}>{t("canvas.aspectRatio", "Tỷ lệ khung hình")}</div>
      {(["16-9", "16-10", "auto"] as const).map((ar) => (
        <SlideMenuRadioRow key={ar} label={m.aspectLabels[ar]} selected={m.aspectRatio === ar} testId={`aspect-pill-${ar}`} onSelect={() => m.onPickAspect(ar)} />
      ))}
      {m.hasZoomControl && (
        <>
          <div style={{ height: "1px", backgroundColor: "var(--border-subtle)", margin: "2px 4px" }} />
          <div style={headerStyle}>{t("presentation.zoomGroupAria", "Tỷ lệ hiển thị")}</div>
          {m.zoomOptions.map((z) => (
            <SlideMenuRadioRow key={z.value} label={z.label} selected={m.activeZoom === z.value} testId={z.testId} onSelect={() => m.onPickZoom(z.value)} />
          ))}
        </>
      )}
    </div>,
    document.body
  );
};

export const SlideAspectAndZoomControls: React.FC<{
  aspectRatio: "auto" | "16-9" | "16-10";
  zoomMode?: "fit" | "pan-100";
  isCompact?: boolean;
  projectId?: string;
  onSetAspectRatio: (ar: "auto" | "16-9" | "16-10") => void;
  onSetZoomMode?: (mode: "fit" | "pan-100") => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords>({ top: 0, left: 0 });
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  usePortalMenuDismiss(open, anchorRef, menuRef, () => setOpen(false));

  const aspectLabels: Record<"auto" | "16-9" | "16-10", string> = { "16-9": "16:9", "16-10": "16:10", auto: t("canvas.aspectAutoShort", "Tự động") };
  const activeZoom = p.zoomMode ?? "fit";
  const zoomOptions = [
    { value: "fit" as const, label: t("presentation.zoomFit", "Vừa khung"), testId: "zoom-pill-fit" },
    { value: "pan-100" as const, label: `${formatNumber(PAN_SCALE_PCT)}%`, testId: "zoom-pill-pan-100" },
  ];
  const zoomLabel = zoomOptions.find((z) => z.value === activeZoom)?.label ?? zoomOptions[0].label;
  const fullTriggerLabel = p.onSetZoomMode ? `${aspectLabels[p.aspectRatio]} · ${zoomLabel}` : aspectLabels[p.aspectRatio];
  const triggerLabel = p.isCompact && p.onSetZoomMode
    ? `${aspectLabels[p.aspectRatio]}${activeZoom === "pan-100" ? ` · ${formatNumber(PAN_SCALE_PCT)}%` : ""}`
    : fullTriggerLabel;
  const aria = `${t("canvas.aspectRatio", "Tỷ lệ khung hình")} · ${fullTriggerLabel}`;

  return (
    <div data-testid="zoom-pill-scale" style={{ display: "inline-flex", minWidth: 0, maxWidth: "100%" }}>
      <button
        ref={anchorRef} type="button" data-testid="aspect-ratio-dropdown" className="toolbar-compact-select-btn"
        aria-haspopup="menu" aria-expanded={open} aria-label={aria} title={aria}
        onClick={() => { setCoords(measureAnchorCoords(anchorRef.current)); setOpen((v) => !v); }}
        style={{ fontFamily: "var(--font-mono)", maxWidth: "100%", overflow: "hidden" }}
      >
        <BrandIcon name="frame" size={COMPACT_ICON_PX} strokeWidth={STROKE_DEFAULT} color="currentColor" style={{ flexShrink: 0 }} />
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{triggerLabel}</span>
        <BrandIcon name="chevron-down" size={COMPACT_CHEVRON_PX} strokeWidth={STROKE_DEFAULT} color="currentColor" style={{ flexShrink: 0 }} />
      </button>
      {open && typeof document !== "undefined" && (
        <SlideFrameMenuPortal
          menuRef={menuRef} coords={coords} aspectRatio={p.aspectRatio} aspectLabels={aspectLabels}
          activeZoom={activeZoom} zoomOptions={zoomOptions} hasZoomControl={Boolean(p.onSetZoomMode)}
          onPickAspect={(ar) => { p.onSetAspectRatio(ar); setOpen(false); }}
          onPickZoom={(z) => { p.onSetZoomMode?.(z); setOpen(false); }}
        />
      )}
    </div>
  );
};
