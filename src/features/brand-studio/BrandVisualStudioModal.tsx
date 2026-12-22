// @story 05.6
// @implements AC-01, AC-02, AC-03, AC-05, AC-06, [5.26] StudioDrawerShell, PAT-09, CMP-17
import React, { useCallback, useEffect, useId, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import {
  StudioCanvasPinsLayer,
  StudioDrawerShell,
  StudioMarqueeOverlay,
  StudioSpatialActionBar,
  StudioThreeTierToolbar,
  useStudioDrawerLayout,
  useStudioMarqueeSelection,
  type StudioPinnedComment,
  type StudioPointerMode,
  type StudioSpatialCoreAction,
  type StudioSpatialTarget,
  type StudioSubChatMessage,
  type StudioSubState,
  type StudioViewportPreset,
} from "../../components/ui/studio-drawer";
import { useTranslation } from "../../hooks/useTranslation";
import type { BrandProposalV1, TokenizedPagePreview } from "../../lib/validations/cognitive-studio";
import { transformHtmlPreviewDom } from "../flow/utils/app-shell-preview-dom";
import { interpretBrandSubChatCommand } from "./brandSubChatEngine";
import { HeritagePackPicker } from "./HeritagePackPicker";
import { PopularComponentAuditTable } from "./PopularComponentAuditTable";
import { SharedComponentGallery } from "./SharedComponentGallery";
import { BrandStandardizeSidebarPanel } from "./BrandStandardizeSidebarPanel";
import { BrandDesignSystemSelector } from "./BrandDesignSystemSelector";
import type { useBrandStudioController } from "./useBrandStudioController";

type StudioTab = "sketch-pages" | "component-gallery" | "popular-audit";
type SidebarModeTab = "proposals" | "standardize";
type Controller = ReturnType<typeof useBrandStudioController>;

const PROPOSAL_I18N_MAP: Readonly<Record<string, { titleKey: string; rationaleKey: string }>> = {
  "brand-spec-primary": { titleKey: "brandStudio.proposal.primary.title", rationaleKey: "brandStudio.proposal.primary.rationale" },
  "brand-spec-editorial": { titleKey: "brandStudio.proposal.editorial.title", rationaleKey: "brandStudio.proposal.editorial.rationale" },
  "brand-spec-kinetic": { titleKey: "brandStudio.proposal.kinetic.title", rationaleKey: "brandStudio.proposal.kinetic.rationale" },
};

const TOAST_Z = 62;
const STROKE_MONO = 1.85;
const ICON_SM = 14;
const FONT_WEIGHT_MEDIUM = 500;
const FONT_WEIGHT_SEMIBOLD = 600;
const LINE_HEIGHT_BODY = 1.4;
const MAX_PREVIEW_PAGES = 3;
const BRAND_MASTER_WIDTH_PX = 330;
const AVAILABLE_USER_MODES: readonly string[] = ["warm", "light", "dim", "dark", "night"];
const RADIUS_OPTIONS: readonly BrandProposalV1["radiusScale"][] = ["sharp", "balanced", "soft"];
const DENSITY_OPTIONS: readonly BrandProposalV1["density"][] = ["compact", "comfortable", "airy"];

const RADIUS_LABEL_META: Readonly<Record<BrandProposalV1["radiusScale"], [string, string]>> = {
  sharp: ["brandStudio.radiusSharp", "Vuông nhẹ"],
  balanced: ["brandStudio.radiusBalanced", "Cân đối"],
  soft: ["brandStudio.radiusSoft", "Mềm mại"],
  pill: ["editPlane.format.radiusPill", "Viên thuốc"],
};

const DENSITY_LABEL_META: Readonly<Record<BrandProposalV1["density"], [string, string]>> = {
  compact: ["brandStudio.densityCompact", "Gọn"],
  comfortable: ["brandStudio.densityComfortable", "Thoáng"],
  airy: ["brandStudio.densityAiry", "Rộng"],
};

const STRIPPED_SANDBOX_SELECTOR = "script,iframe,object,embed";
const SANDBOX_URI_ATTRS = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "data"]);
const UNSAFE_URI_RE = /^(?:javascript|vbscript):|^data:(?:text\/html|image\/svg\+xml)/i;

function isUnsafeSandboxUri(raw: string): boolean {
  let compact = "";
  for (let i = 0; i < raw.length; i += 1) {
    if (raw.charCodeAt(i) > 0x20) compact += raw[i];
  }
  return UNSAFE_URI_RE.test(compact);
}

export function stripScriptsForStaticSandbox(rawHtml: string): string {
  if (typeof DOMParser === "undefined") {
    return rawHtml.replace(/<(script|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  }
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  doc.querySelectorAll(STRIPPED_SANDBOX_SELECTOR).forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.trim().toLowerCase();
      if (name.startsWith("on") || name === "srcdoc" || (SANDBOX_URI_ATTRS.has(name) && isUnsafeSandboxUri(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  });
  const rawClean = doc.documentElement ? doc.documentElement.outerHTML : "";
  return transformHtmlPreviewDom({
    rawHtml: rawClean,
    stripSubstateAttrs: false,
    ensureAppBodySubstate: false,
    syncNavBindings: false,
    selectedNode: null,
    nodes: [],
    transitions: [],
  });
}

export interface BrandVisualStudioModalProps {
  controller: Controller;
}

const ProposalCard: React.FC<{
  proposal: BrandProposalV1;
  activeModeId: string;
  isSelected: boolean;
  onSelect: () => void;
}> = ({ proposal, activeModeId, isSelected, onSelect }) => {
  const { t } = useTranslation();
  const mode = proposal.themeModes.find((m) => m.modeId === activeModeId) ?? proposal.themeModes[0];
  const swatches = [
    mode?.tokens["--bg-canvas"], mode?.tokens["--bg-surface"],
    mode?.tokens["--action-primary"], mode?.tokens["--text-primary"],
  ].filter(Boolean) as string[];
  const radiusLabel = t(...RADIUS_LABEL_META[proposal.radiusScale]);
  const densityLabel = t(...DENSITY_LABEL_META[proposal.density]);
  const isCustomGrounded = proposal.brandName.includes("·");
  const mappedCopy = isCustomGrounded ? undefined : PROPOSAL_I18N_MAP[proposal.id];
  const displayName = mappedCopy ? t(mappedCopy.titleKey, proposal.brandName) : proposal.brandName;
  const displayRationale = mappedCopy ? t(mappedCopy.rationaleKey, proposal.rationale) : proposal.rationale;
  return (
    <button
      type="button"
      data-testid={`brand-proposal-card-${proposal.id}`}
      aria-pressed={isSelected}
      onClick={onSelect}
      style={{
        textAlign: "left", padding: "10px 12px", borderRadius: "var(--radius-sm)",
        border: isSelected ? "1.5px solid var(--action-primary)" : "1px solid var(--border-default)",
        backgroundColor: isSelected ? "var(--bg-elevated)" : "var(--bg-surface)",
        color: "var(--text-primary)", display: "flex", flexDirection: "column", gap: "6px", cursor: "pointer",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong style={{ fontSize: "12.5px" }}>{displayName}</strong>
        <span style={{ fontSize: "10px", color: "var(--text-secondary)" }}>{`${radiusLabel} · ${densityLabel}`}</span>
      </div>
      <p style={{ margin: 0, fontSize: "11px", color: "var(--text-secondary)", lineHeight: LINE_HEIGHT_BODY }}>{displayRationale}</p>
      <div style={{ display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap" }}>
        {swatches.map((hex, i) => (
          <span key={`${proposal.id}-sw-${i}`} style={{ width: "14px", height: "14px", borderRadius: "50%", backgroundColor: hex, border: "1px solid var(--border-default)" }} />
        ))}
        {proposal.inspirationRefs.map((ref) => (
          <span key={ref} style={{ fontSize: "10px", padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-canvas)", color: "var(--text-secondary)" }}>{ref}</span>
        ))}
      </div>
    </button>
  );
};

const ModeSwitcherGroup: React.FC<{ controller: Controller; label: string }> = ({ controller, label }) => {
  if (controller.requestedModes.length <= 1) {
    if (!controller.linkedDesignSystemModes || !controller.activeModeId) return null;
    return (
      <span
        data-testid="brand-linked-mode-badge"
        style={{
          display: "inline-flex", alignItems: "center", height: "22px", padding: "0 8px",
          borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)",
          backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)",
          fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, whiteSpace: "nowrap",
        }}
      >
        {controller.activeModeId}
      </span>
    );
  }
  return (
    <div role="group" data-testid="dynamic-theme-mode-switcher" aria-label={label} style={{ display: "inline-flex", gap: "3px", padding: "2px", borderRadius: "var(--radius-pill)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)" }}>
      {controller.requestedModes.map((modeId) => {
        const active = controller.activeModeId === modeId;
        return (
          <button
            key={modeId} type="button" data-testid={`studio-mode-switch-${modeId}`} aria-pressed={active}
            onClick={() => controller.selectMode(modeId)}
            style={{ height: "20px", padding: "0 8px", borderRadius: "var(--radius-pill)", border: "none", backgroundColor: active ? "var(--action-primary)" : "transparent", color: active ? "var(--action-primary-fg)" : "var(--text-secondary)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}
          >
            {modeId}
          </button>
        );
      })}
    </div>
  );
};

const BrandModesAndRefsControls: React.FC<{
  controller: Controller;
  onRequestCustomMode?: () => void;
}> = ({ controller, onRequestCustomMode }) => {
  const { t } = useTranslation();
  const linkedModes = controller.linkedDesignSystemModes;
  const visibleModes = linkedModes
    ? Array.from(new Set([...linkedModes, ...controller.requestedModes]))
    : [...AVAILABLE_USER_MODES];
  const linkedName = controller.referenceAppsText.trim().split(",")[0]?.trim() || "";
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
          <span style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
            {linkedModes
              ? t("brandStudio.libraryModesLabel", "Chế độ màu gốc từ {{name}}", { name: linkedName || "Design System" })
              : t("brandStudio.userThemeModesLabel", "Chế độ màu dự án (tùy chọn)")}
          </span>
          {linkedModes && onRequestCustomMode && (
            <button
              type="button"
              data-testid="brand-request-custom-mode-btn"
              onClick={onRequestCustomMode}
              style={{
                border: "none", background: "transparent", color: "var(--action-primary)",
                fontSize: "10px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer", padding: 0, whiteSpace: "nowrap",
              }}
            >
              {t("brandStudio.askAgentAddModeBtn", "+ Nhờ Agent thêm mode")}
            </button>
          )}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "5px" }}>
          {visibleModes.map((modeId) => {
            const on = controller.requestedModes.includes(modeId);
            return (
              <button key={modeId} type="button" data-testid={`studio-request-mode-${modeId}`} aria-pressed={on} onClick={() => controller.toggleRequestedMode(modeId)} style={{ height: "23px", padding: "0 8px", borderRadius: "var(--radius-pill)", border: on ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: on ? "var(--bg-selected)" : "var(--bg-surface)", color: on ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "11px", fontWeight: on ? FONT_WEIGHT_SEMIBOLD : FONT_WEIGHT_MEDIUM, cursor: "pointer" }}>
                {modeId}
              </button>
            );
          })}
        </div>
        {linkedModes && (
          <span data-testid="brand-library-modes-hint" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: LINE_HEIGHT_BODY }}>
            {t("brandStudio.libraryModesHint", "Đang tuân thủ đúng các mode sẵn có của hệ này. Muốn thêm mode khác, hãy yêu cầu Agent tự thiết kế.")}
          </span>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
        <label htmlFor="brand-studio-ref-apps" style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("brandStudio.referenceAppsLabel", "Ứng dụng tham chiếu")}
        </label>
        <div style={{ display: "flex", gap: "6px" }}>
          <input id="brand-studio-ref-apps" type="text" data-testid="brand-studio-reference-apps-input" value={controller.referenceAppsText} onChange={(e) => { controller.setReferenceAppsText(e.target.value); if (!e.target.value.trim()) controller.unlinkDesignSystemModes(); }} placeholder="Linear, Stripe, Notion" style={{ flex: 1, minWidth: 0, height: "28px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "11.5px" }} />
          <button type="button" data-testid="brand-studio-regenerate-btn" disabled={controller.isLoadingStudio} onClick={() => { void controller.fetchBrandProposals({ refsText: controller.referenceAppsText }); }} style={{ height: "28px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}>
            {t("brandStudio.regenerateBtn", "Tạo lại")}
          </button>
        </div>
      </div>
    </>
  );
};

const BrandMasterSidebar: React.FC<{
  controller: Controller;
  activeProposal: BrandProposalV1 | null;
  showHeritage: boolean;
  onToggleHeritage: () => void;
  onRequestCustomMode: () => void;
}> = ({ controller, activeProposal, showHeritage, onToggleHeritage, onRequestCustomMode }) => {
  const { t } = useTranslation();
  const [sidebarTab, setSidebarTab] = useState<SidebarModeTab>("proposals");
  const tabBtnStyle = (active: boolean): React.CSSProperties => ({
    height: "30px", border: "none",
    borderBottom: active ? "2px solid var(--action-primary)" : "2px solid transparent",
    backgroundColor: active ? "var(--bg-selected)" : "transparent",
    color: active ? "var(--text-primary)" : "var(--text-secondary)",
    fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer",
    padding: "0 6px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
  });
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      <div role="tablist" data-testid="brand-sidebar-tabs" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderBottom: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", flexShrink: 0 }}>
        <button type="button" role="tab" aria-selected={sidebarTab === "proposals"} data-testid="brand-sidebar-tab-proposals" onClick={() => setSidebarTab("proposals")} style={tabBtnStyle(sidebarTab === "proposals")}>
          {t("brandStudio.tabProposals", "1. Đề xuất Gu")}
        </button>
        <button type="button" role="tab" aria-selected={sidebarTab === "standardize"} data-testid="brand-sidebar-tab-standardize" onClick={() => setSidebarTab("standardize")} style={tabBtnStyle(sidebarTab === "standardize")}>
          {t("brandStudio.tabStandardize", "2. Chuẩn hóa & Hiệu ứng")}
        </button>
      </div>
      {sidebarTab === "proposals" ? (
        <div style={{ flex: 1, overflowY: "auto", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "10px", minHeight: 0 }}>
          <BrandDesignSystemSelector controller={controller} />
          <BrandModesAndRefsControls controller={controller} onRequestCustomMode={onRequestCustomMode} />
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {controller.proposals.map((prop) => (
              <ProposalCard key={prop.id} proposal={prop} activeModeId={controller.activeModeId} isSelected={prop.id === activeProposal?.id} onSelect={() => controller.selectProposal(prop.id)} />
            ))}
          </div>
          <button type="button" data-testid="toggle-heritage-picker-btn" onClick={onToggleHeritage} style={{ height: "28px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}>
            {t("brandStudio.inheritHeritageBtn", "Kế thừa Heritage Pack")}
          </button>
          {showHeritage && (
            <HeritagePackPicker packs={controller.heritagePacks} entryMode={controller.entryMode} onChangeEntryMode={controller.setEntryMode} onSavePack={controller.saveCurrentHeritagePack} onApplyPack={controller.applyHeritagePack} />
          )}
        </div>
      ) : (
        <BrandStandardizeSidebarPanel controller={controller} activeProposal={activeProposal} />
      )}
    </div>
  );
};

const StudioTabsSlot: React.FC<{ activeTab: StudioTab; onSelectTab: (tab: StudioTab) => void }> = ({ activeTab, onSelectTab }) => {
  const { t } = useTranslation();
  const tabs: readonly { id: StudioTab; label: string; title?: string }[] = [
    {
      id: "sketch-pages",
      label: t("brandStudio.tabSketchPages", "Xem trên màn hình"),
      title: t("brandStudio.tabSketchPagesTooltip", "Áp diện mạo mới lên tối đa 3 màn hình tiêu biểu của dự án để kiểm tra thực tế"),
    },
    {
      id: "component-gallery",
      label: t("brandStudio.tabGallery", "Thư viện thành phần"),
    },
    {
      id: "popular-audit",
      label: t("brandStudio.tabAudit", "Thành phần đề xuất"),
    },
  ];
  return (
    <div role="tablist" style={{ display: "inline-flex", gap: "4px", flexWrap: "wrap" }}>
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button key={tab.id} type="button" role="tab" aria-selected={active} title={tab.title ?? tab.label} data-testid={`studio-tab-${tab.id}`} onClick={() => onSelectTab(tab.id)} style={{ height: "24px", padding: "0 10px", borderRadius: "var(--radius-pill)", border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)", color: active ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer", whiteSpace: "nowrap" }}>
            {tab.label}
          </button>
        );
      })}
    </div>
  );
};

const BrandContextualTier3Strip: React.FC<{
  proposal: BrandProposalV1 | null;
  onPatchStyle: (patch: Partial<Pick<BrandProposalV1, "radiusScale" | "density">>) => void;
}> = ({ proposal, onPatchStyle }) => {
  const { t } = useTranslation();
  if (!proposal) return null;
  const chipStyle = (active: boolean): React.CSSProperties => ({
    height: "20px", padding: "0 6px", borderRadius: "var(--radius-xs)",
    border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
    backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
    color: active ? "var(--action-primary)" : "var(--text-secondary)",
    fontSize: "10px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer",
  });
  return (
    <>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
        <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{t("editPlane.format.radiusColon", "Bo góc:")}</span>
        {RADIUS_OPTIONS.map((r) => (
          <button key={r} type="button" data-testid={`brand-radius-${r}`} aria-pressed={proposal.radiusScale === r} onClick={() => onPatchStyle({ radiusScale: r })} style={chipStyle(proposal.radiusScale === r)}>
            {t(...RADIUS_LABEL_META[r])}
          </button>
        ))}
        <span style={{ fontSize: "10px", color: "var(--text-muted)", marginLeft: "6px" }}>{t("brandStudio.densityColon", "Mật độ:")}</span>
        {DENSITY_OPTIONS.map((d) => (
          <button key={d} type="button" data-testid={`brand-density-${d}`} aria-pressed={proposal.density === d} onClick={() => onPatchStyle({ density: d })} style={chipStyle(proposal.density === d)}>
            {t(...DENSITY_LABEL_META[d])}
          </button>
        ))}
      </div>
      <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
        {`${proposal.fontPairing.heading.split(",")[0]} · ${proposal.fontPairing.body.split(",")[0]}`}
      </span>
    </>
  );
};

const SINGLE_PAGE_IFRAME_HEIGHT = "calc(100vh - 230px)";
const SINGLE_PAGE_IFRAME_MIN_H = "520px";
const SINGLE_PAGE_IFRAME_MAX_H = "840px";
const MULTI_PAGE_FALLBACK_HEIGHT = "440px";

const VIEWPORT_TARGET_DIMS: Readonly<Record<StudioViewportPreset, { w: number; h: number }>> = {
  "desktop-1440": { w: 1440, h: 900 },
  "laptop-1280x720": { w: 1280, h: 720 },
  "tablet-768": { w: 768, h: 1024 },
  "fold-inner-712": { w: 712, h: 884 },
  "mobile-390": { w: 390, h: 844 },
  "fold-outer-344": { w: 344, h: 884 },
};

function useContainerInnerWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sync = () => setWidth(el.clientWidth);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

function resolveSketchViewportMetrics(
  viewportPreset: StudioViewportPreset,
  containerWidth: number,
  pageCount: number,
  pointerMode: StudioPointerMode
): {
  outerStyle: React.CSSProperties;
  iframeStyle: React.CSSProperties;
  scaleLabel: string;
} {
  const target = VIEWPORT_TARGET_DIMS[viewportPreset];
  const isSingle = pageCount <= 1;
  if (containerWidth <= 0) {
    return {
      outerStyle: { width: "100%", overflow: "hidden" },
      iframeStyle: {
        width: "100%",
        height: isSingle ? SINGLE_PAGE_IFRAME_HEIGHT : MULTI_PAGE_FALLBACK_HEIGHT,
        minHeight: isSingle ? SINGLE_PAGE_IFRAME_MIN_H : undefined,
        maxHeight: isSingle ? SINGLE_PAGE_IFRAME_MAX_H : undefined,
        border: "none",
        display: "block",
        pointerEvents: pointerMode === "interact" ? "auto" : "none",
      },
      scaleLabel: `${target.w}×${target.h}`,
    };
  }
  const scale = Math.min(1, Math.max(0.28, containerWidth / target.w));
  const scaledW = Math.round(target.w * scale);
  const scaledH = Math.round(target.h * scale);
  const pct = Math.round(scale * 100);
  return {
    outerStyle: {
      width: `${scaledW}px`,
      height: `${scaledH}px`,
      margin: scaledW < containerWidth ? "0 auto" : undefined,
      overflow: "hidden",
      position: "relative",
    },
    iframeStyle: {
      width: `${target.w}px`,
      height: `${target.h}px`,
      border: "none",
      display: "block",
      transform: scale < 0.999 ? `scale(${scale})` : undefined,
      transformOrigin: "top left",
      pointerEvents: pointerMode === "interact" ? "auto" : "none",
    },
    scaleLabel: `${target.w}×${target.h} · ${pct}%`,
  };
}

const SketchPagesGrid: React.FC<{
  pages: TokenizedPagePreview[];
  pointerMode: StudioPointerMode;
  viewportPreset: StudioViewportPreset;
  selectedFfId: string | null;
}> = ({ pages, pointerMode, viewportPreset, selectedFfId }) => {
  const { t } = useTranslation();
  const wrapRef = React.useRef<HTMLDivElement | null>(null);
  const [focusedScreenId, setFocusedScreenId] = useState<string | null>(null);
  const containerWidth = useContainerInnerWidth(wrapRef);
  const effectiveFocus = focusedScreenId && pages.some((p) => p.screenId === focusedScreenId) ? focusedScreenId : null;
  const visiblePages = effectiveFocus ? pages.filter((p) => p.screenId === effectiveFocus) : pages;
  const isWideViewport = viewportPreset === "desktop-1440" || viewportPreset === "laptop-1280x720";
  const gridStyle: React.CSSProperties =
    isWideViewport || visiblePages.length <= 1
      ? { display: "flex", flexDirection: "column", gap: "16px", width: "100%" }
      : { display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "16px", width: "100%" };
  const frameWidth = isWideViewport || visiblePages.length <= 1
    ? containerWidth
    : Math.min(VIEWPORT_TARGET_DIMS[viewportPreset].w, Math.max(300, Math.floor((containerWidth - 16) / 2)));
  const metrics = resolveSketchViewportMetrics(viewportPreset, frameWidth, visiblePages.length, pointerMode);

  return (
    <div ref={wrapRef} style={{ display: "flex", flexDirection: "column", gap: "10px", width: "100%" }}>
      {pages.length > 1 && (
        <div role="tablist" data-testid="sketch-pages-focus-strip" style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
          <button
            type="button"
            role="tab"
            aria-selected={!effectiveFocus}
            onClick={() => setFocusedScreenId(null)}
            style={{ height: "22px", padding: "0 9px", borderRadius: "var(--radius-pill)", border: !effectiveFocus ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: !effectiveFocus ? "var(--bg-selected)" : "var(--bg-surface)", color: !effectiveFocus ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}
          >
            {t("common.all", "Tất cả")} ({pages.length})
          </button>
          {pages.map((p, idx) => {
            const active = effectiveFocus === p.screenId;
            return (
              <button
                key={p.screenId}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`sketch-page-focus-${p.screenId}`}
                onClick={() => setFocusedScreenId(p.screenId)}
                style={{ height: "22px", padding: "0 9px", borderRadius: "var(--radius-pill)", border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)", color: active ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer", maxWidth: "220px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {`${idx + 1}. ${p.title}`}
              </button>
            );
          })}
        </div>
      )}
      <div data-testid="sketch-pages-preview-grid" style={gridStyle}>
        {visiblePages.map((p) => {
          const ffId = `sketch-page:${p.screenId}`;
          const isSel = selectedFfId === ffId;
          const cardStyle: React.CSSProperties = {
            border: isSel ? "1.5px solid var(--action-primary)" : "1px solid var(--border-default)",
            borderRadius: "var(--radius-sm)",
            overflow: "hidden",
            backgroundColor: "var(--bg-elevated)",
            cursor: pointerMode === "select-region" ? "crosshair" : "default",
            width: isWideViewport || visiblePages.length <= 1 ? "100%" : undefined,
          };
          return (
            <div key={p.screenId} data-ff-id={ffId} data-ff-label={p.title} style={cardStyle}>
              <div style={{ padding: "6px 10px", fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.title}</span>
                <span style={{ color: "var(--text-secondary)", fontSize: "10px", fontFamily: "var(--font-mono)", flexShrink: 0 }}>{`${p.pageRole} · ${metrics.scaleLabel}`}</span>
              </div>
              <div style={metrics.outerStyle}>
                <iframe title={p.title} sandbox="" srcDoc={stripScriptsForStaticSandbox(p.renderedHtml)} data-testid={`sketch-preview-iframe-${p.screenId}`} style={metrics.iframeStyle} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const BrandSubStateNotice: React.FC<{ subState: StudioSubState; onReset: () => void }> = ({ subState, onReset }) => {
  const { t } = useTranslation();
  return (
    <div data-testid={`brand-studio-substate-${subState.toLowerCase()}`} style={{ padding: "32px 16px", textAlign: "center", borderRadius: "var(--radius-sm)", border: "1px dashed var(--border-default)", backgroundColor: "var(--bg-elevated)", display: "flex", flexDirection: "column", alignItems: "center", gap: "8px" }}>
      <strong style={{ fontSize: "13px", color: "var(--text-primary)" }}>{t("brandStudio.subStateTitle", "Trạng thái xem trước: {{state}}", { state: subState })}</strong>
      <button type="button" onClick={onReset} style={{ height: "26px", padding: "0 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", color: "var(--action-primary)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}>
        {t("brandStudio.resetDefaultBtn", "Quay về DEFAULT")}
      </button>
    </div>
  );
};

const StudioToastReceipt: React.FC<{ message: string | null; onDismiss: () => void }> = ({ message, onDismiss }) => {
  const { t } = useTranslation();
  useEffect(() => {
    if (!message || typeof window === "undefined") return;
    const timerId = window.setTimeout(onDismiss, 4000);
    return () => window.clearTimeout(timerId);
  }, [message, onDismiss]);
  if (!message) return null;
  return (
    <div role="status" aria-live="polite" data-testid="brand-studio-toast" style={{ position: "fixed", right: "18px", top: "56px", zIndex: TOAST_Z, display: "inline-flex", alignItems: "center", gap: "10px", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-elevated)", color: "var(--text-primary)", boxShadow: "var(--shadow-lg)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD }}>
      <BrandIcon name="check-circle" size={ICON_SM} strokeWidth={STROKE_MONO} color="var(--action-primary)" />
      <span>{message}</span>
      <button type="button" aria-label={t("common.close", "Đóng")} data-testid="brand-studio-toast-close" onClick={onDismiss} style={{ border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", padding: "0 2px" }}>
        <BrandIcon name="x" size={ICON_SM} strokeWidth={STROKE_MONO} />
      </button>
    </div>
  );
};

type BrandChatActionOpts = {
  controller: Controller;
  activeProposal: BrandProposalV1 | null;
  selectedFfId: string | null;
  attachmentChips: string[];
  syncToMainChat: boolean;
  subChatInput: string;
  pinnedCount: number;
  expandSubChatPanel: () => void;
  onInspectTarget: () => void;
  setMessages: React.Dispatch<React.SetStateAction<StudioSubChatMessage[]>>;
  setPinnedComments: React.Dispatch<React.SetStateAction<StudioPinnedComment[]>>;
  setSubChatInput: React.Dispatch<React.SetStateAction<string>>;
  setAttachmentChips: React.Dispatch<React.SetStateAction<string[]>>;
  setSpatialTarget: React.Dispatch<React.SetStateAction<StudioSpatialTarget | null>>;
};

function useBrandStudioChatActions(opts: BrandChatActionOpts) {
  const { t } = useTranslation();
  const { controller, activeProposal, selectedFfId, attachmentChips, syncToMainChat, subChatInput, pinnedCount, expandSubChatPanel, onInspectTarget, setMessages, setPinnedComments, setSubChatInput, setAttachmentChips, setSpatialTarget } = opts;
  const handleSendSubChat = useCallback(() => {
    const chipCtx = attachmentChips.length > 0 ? `[${attachmentChips.join(", ")}] ` : "";
    const fullPrompt = `${chipCtx}${subChatInput.trim()}`.trim();
    if (!fullPrompt) return;
    const res = interpretBrandSubChatCommand({ rawPrompt: fullPrompt, proposals: controller.proposals, activeProposal, activeModeId: controller.activeModeId, selectedFfId });
    controller.applySubChatBatch(res);
    const stamp = Date.now();
    setMessages((prev) => [...prev, { id: `bu-${stamp}`, role: "user", text: fullPrompt, scopeFfId: selectedFfId, syncedToMain: syncToMainChat }, { id: `ba-${stamp}`, role: "assistant", text: res.reply, syncedToMain: syncToMainChat }]);
    if (syncToMainChat) controller.syncToMainChat?.(res.syncSummary);
    setSubChatInput("");
    setAttachmentChips([]);
  }, [activeProposal, attachmentChips, controller, selectedFfId, setAttachmentChips, setMessages, setSubChatInput, subChatInput, syncToMainChat]);

  const handleSubmitSpatialComment = useCallback((target: StudioSpatialTarget, commentText: string) => {
    const nextNum = pinnedCount + 1;
    const label = target.label ?? target.ffId;
    setPinnedComments((prev) => [...prev, { id: `brand-pin-${Date.now()}-${nextNum}`, num: nextNum, ffId: target.ffId, label, text: commentText, x: target.x, y: target.y, kind: target.kind ?? "element", regionRect: target.regionRect }]);
    expandSubChatPanel();
    setMessages((prev) => [...prev, { id: `bc-${Date.now()}`, role: "user", kind: "comment", pinNumber: nextNum, text: `[${label}] ${commentText}`, scopeFfId: target.ffId, syncedToMain: syncToMainChat }]);
    if (syncToMainChat) controller.syncToMainChat?.(`[Brand Studio · Ghim #${nextNum} · ${label}] ${commentText}`);
    setSpatialTarget(null);
  }, [controller, expandSubChatPanel, pinnedCount, setMessages, setPinnedComments, setSpatialTarget, syncToMainChat]);

  const handleSpatialCoreAction = useCallback((action: StudioSpatialCoreAction, target: StudioSpatialTarget) => {
    const label = target.label ?? target.ffId;
    if (action === "inspect") onInspectTarget();
    else if (action === "ask-subchat" || action === "edit") {
      expandSubChatPanel();
      setAttachmentChips((prev) => Array.from(new Set([...prev, `⌖ ${label}`])));
      if (action === "edit") setSubChatInput(t("brandStudio.spatialEditPrompt", "Đổi bo góc mềm và mật độ gọn cho {{target}}", { target: label }));
    }
    setSpatialTarget(null);
  }, [expandSubChatPanel, onInspectTarget, setAttachmentChips, setSpatialTarget, setSubChatInput, t]);

  return { handleSendSubChat, handleSubmitSpatialComment, handleSpatialCoreAction };
}

function useBrandStudioWorkspaceState(
  controller: Controller,
  activeProposal: BrandProposalV1 | null,
  expandSubChatPanel: () => void,
  onInspectTarget: () => void
) {
  const [pointerMode, setPointerMode] = useState<StudioPointerMode>("interact");
  const [subState, setSubState] = useState<StudioSubState>("DEFAULT");
  const [viewportPreset, setViewportPreset] = useState<StudioViewportPreset>("desktop-1440");
  const [selectedFfId, setSelectedFfId] = useState<string | null>(null);
  const [spatialTarget, setSpatialTarget] = useState<StudioSpatialTarget | null>(null);
  const [pinnedComments, setPinnedComments] = useState<StudioPinnedComment[]>([]);
  const [attachmentChips, setAttachmentChips] = useState<string[]>([]);
  const [syncToMainChat, setSyncToMainChat] = useState(true);
  const [subChatInput, setSubChatInput] = useState("");
  const [messages, setMessages] = useState<StudioSubChatMessage[]>([]);
  const actions = useBrandStudioChatActions({
    controller, activeProposal, selectedFfId, attachmentChips, syncToMainChat, subChatInput,
    pinnedCount: pinnedComments.length, expandSubChatPanel, onInspectTarget,
    setMessages, setPinnedComments, setSubChatInput, setAttachmentChips, setSpatialTarget,
  });
  const handleSelectTarget = useCallback((t: StudioSpatialTarget) => { setSelectedFfId(t.ffId); setSpatialTarget(t); }, []);
  const handleAttachFiles = useCallback((names: string[]) => setAttachmentChips((prev) => Array.from(new Set([...prev, ...names]))), []);
  const handleRemoveChip = useCallback((chip: string) => setAttachmentChips((prev) => prev.filter((c) => c !== chip)), []);
  return {
    pointerMode, setPointerMode, subState, setSubState, viewportPreset, setViewportPreset,
    selectedFfId, spatialTarget, setSpatialTarget, pinnedComments, attachmentChips,
    syncToMainChat, toggleSyncToMainChat: () => setSyncToMainChat((v) => !v),
    subChatInput, setSubChatInput, messages, ...actions, handleSelectTarget, handleAttachFiles, handleRemoveChip,
  };
}

const BrandDetailActiveTabBody: React.FC<{
  controller: Controller;
  ws: ReturnType<typeof useBrandStudioWorkspaceState>;
  activeTab: StudioTab;
  activeProposal: BrandProposalV1 | null;
  pages: TokenizedPagePreview[];
}> = ({ controller, ws, activeTab, activeProposal, pages }) => {
  const activeModeObj = activeProposal?.themeModes.find((m) => m.modeId === controller.activeModeId) ?? activeProposal?.themeModes[0] ?? null;
  if (ws.subState !== "DEFAULT") return <BrandSubStateNotice subState={ws.subState} onReset={() => ws.setSubState("DEFAULT")} />;
  return (
    <>
      {activeTab === "sketch-pages" && <SketchPagesGrid pages={pages} pointerMode={ws.pointerMode} viewportPreset={ws.viewportPreset} selectedFfId={ws.selectedFfId} />}
      {activeTab === "component-gallery" && <SharedComponentGallery proposal={activeProposal} activeMode={activeModeObj} auditItems={controller.auditItems} />}
      {activeTab === "popular-audit" && <PopularComponentAuditTable items={controller.auditItems} onToggleItem={controller.toggleAuditComponent} />}
    </>
  );
};

const BrandStudioErrorBanner: React.FC<{
  errorMessage: string;
  isLoading: boolean;
  onRetry: () => void;
}> = ({ errorMessage, isLoading, onRetry }) => {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      data-testid="brand-studio-error-banner"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px",
        padding: "10px 12px",
        marginBottom: "12px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--state-danger)",
        backgroundColor: "var(--state-danger-soft)",
        color: "var(--state-danger)",
        fontSize: "12px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
        <BrandIcon name="warning" size={ICON_SM} strokeWidth={STROKE_MONO} color="currentColor" />
        <span style={{ lineHeight: LINE_HEIGHT_BODY, wordBreak: "break-word" }}>{errorMessage}</span>
      </div>
      <button
        type="button"
        data-testid="brand-studio-retry-btn"
        disabled={isLoading}
        onClick={onRetry}
        style={{
          height: "26px",
          padding: "0 10px",
          borderRadius: "var(--radius-xs)",
          border: "1px solid var(--state-danger)",
          backgroundColor: "var(--bg-surface)",
          color: "var(--state-danger)",
          fontSize: "11px",
          fontWeight: FONT_WEIGHT_SEMIBOLD,
          cursor: "pointer",
          flexShrink: 0,
        }}
      >
        {t("common.retry", "Thử lại")}
      </button>
    </div>
  );
};

const BrandDetailPaneContent: React.FC<{
  controller: Controller;
  ws: ReturnType<typeof useBrandStudioWorkspaceState>;
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  onExpandSubChat: () => void;
  activeProposal: BrandProposalV1 | null;
  pages: TokenizedPagePreview[];
}> = ({ controller, ws, activeTab, onSelectTab, onExpandSubChat, activeProposal, pages }) => {
  const { t } = useTranslation();
  const marquee = useStudioMarqueeSelection({ pointerMode: ws.pointerMode, onSelectTarget: ws.handleSelectTarget });
  return (
    <>
      <StudioThreeTierToolbar
        pointerMode={ws.pointerMode} pinCount={ws.pinnedComments.length} isCommentsHighlighted={ws.pinnedComments.length > 0}
        onPointerModeChange={ws.setPointerMode} onToggleComments={() => { onExpandSubChat(); ws.setPointerMode("select-region"); }}
        row1Right={<StudioTabsSlot activeTab={activeTab} onSelectTab={onSelectTab} />}
        subState={ws.subState} onSubStateChange={ws.setSubState}
        row2LeftExtra={<ModeSwitcherGroup controller={controller} label={t("brandStudio.modeSwitcherLabel", "Chuyển chế độ màu dự án")} />}
        viewportPreset={ws.viewportPreset} onViewportPresetChange={ws.setViewportPreset}
        row3Strip={<BrandContextualTier3Strip proposal={activeProposal} onPatchStyle={controller.updateActiveProposalStyle} />}
      />
      <div ref={marquee.containerRef} data-testid="brand-studio-detail-canvas" onMouseDown={marquee.handleCanvasMouseDown} onContextMenu={marquee.handleCanvasContextMenu} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "14px", position: "relative", userSelect: ws.pointerMode === "select-region" ? "none" : "auto" }}>
        <StudioMarqueeOverlay rect={marquee.marqueeRect} />
        <StudioCanvasPinsLayer pins={ws.pinnedComments} onSelectPin={() => onExpandSubChat()} />
        <StudioSpatialActionBar target={ws.spatialTarget} onCoreAction={ws.handleSpatialCoreAction} onSubmitComment={ws.handleSubmitSpatialComment} onClose={() => ws.setSpatialTarget(null)} />
        {controller.studioError && (
          <BrandStudioErrorBanner
            errorMessage={controller.studioError}
            isLoading={controller.isLoadingStudio}
            onRetry={() => { void controller.fetchBrandProposals(); }}
          />
        )}
        <BrandDetailActiveTabBody controller={controller} ws={ws} activeTab={activeTab} activeProposal={activeProposal} pages={pages} />
      </div>
    </>
  );
};

export const BrandVisualStudioModal: React.FC<BrandVisualStudioModalProps> = ({ controller }) => {
  const titleId = useId();
  const { t } = useTranslation();
  const layout = useStudioDrawerLayout(BRAND_MASTER_WIDTH_PX);
  const [activeTab, setActiveTab] = useState<StudioTab>("sketch-pages");
  const [showHeritage, setShowHeritage] = useState(false);

  const activeProposal = controller.proposals.find((p) => p.id === controller.selectedProposalId) ?? controller.proposals[0] ?? null;
  const pages = (controller.previewBundle?.pages ?? []).slice(0, MAX_PREVIEW_PAGES);
  const handleInspectTarget = useCallback(() => setActiveTab("component-gallery"), []);
  const ws = useBrandStudioWorkspaceState(controller, activeProposal, layout.expandSubChatPanel, handleInspectTarget);

  const handleRequestCustomMode = useCallback(() => {
    const linkedName = controller.referenceAppsText.trim().split(",")[0]?.trim() || "Design System";
    const missingHint = controller.requestedModes.includes("light") ? "dark" : "light";
    layout.expandSubChatPanel();
    ws.setSubChatInput(
      t("brandStudio.askAgentAddModePrompt", "Từ hệ {{name}}, hãy đọc token gốc và thiết kế thêm {{mode}} mode giữ đúng tương phản WCAG AA.", {
        name: linkedName,
        mode: missingHint,
      })
    );
  }, [controller.referenceAppsText, controller.requestedModes, layout, t, ws]);

  return (
    <StudioDrawerShell
      isOpen={controller.isStudioOpen}
      title={t("brandStudio.modalTitle", "Studio Diện mạo & Component dùng chung")}
      titleId={titleId} testId="brand-visual-studio-modal" titleTestId="brand-studio-drawer-title"
      layout={layout} closeButtonTestId="close-brand-studio-btn" onClose={controller.closeStudio}
      headerActions={
        <button type="button" data-testid="apply-brand-id-btn" onClick={controller.applySelectedBrand} style={{ height: "28px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer", whiteSpace: "nowrap" }}>
          {t("brandStudio.applyBrandBtn", "Áp dụng Brand ID")}
        </button>
      }
      masterContent={<BrandMasterSidebar controller={controller} activeProposal={activeProposal} showHeritage={showHeritage} onToggleHeritage={() => setShowHeritage((v) => !v)} onRequestCustomMode={handleRequestCustomMode} />}
      subChat={{
        selectedFfId: ws.selectedFfId, pinCount: ws.pinnedComments.length, inputValue: ws.subChatInput, messages: ws.messages,
        attachmentChips: ws.attachmentChips, onRemoveAttachmentChip: ws.handleRemoveChip, onAttachFiles: ws.handleAttachFiles,
        syncToMainChatEnabled: ws.syncToMainChat, onToggleSyncToMainChat: ws.toggleSyncToMainChat,
        onInputChange: ws.setSubChatInput, onSend: ws.handleSendSubChat,
      }}
      detailContent={<BrandDetailPaneContent controller={controller} ws={ws} activeTab={activeTab} onSelectTab={setActiveTab} onExpandSubChat={layout.expandSubChatPanel} activeProposal={activeProposal} pages={pages} />}
      toastSlot={<StudioToastReceipt message={controller.toastNotice} onDismiss={controller.clearToast} />}
    />
  );
};
