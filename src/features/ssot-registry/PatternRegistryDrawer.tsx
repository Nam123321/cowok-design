// @story 02.4, 17.5
// @implements Unified 2-Tab Visual Component Gallery & Registered Pattern Drawer
import React, { useEffect, useMemo, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import { putUxPatterns } from "../../api/cognitive-studio";
import { listDesignSystems } from "../../api/design-systems";
import type { DeliverableKind } from "../../lib/validations/deliverables";
import type { DesignSystemComponentSliceDto } from "../../lib/validations/design-systems";
import type { PatternScopeType } from "../../lib/validations/deliverable-patterns";
import {
  type ComponentPatternDto,
  type SsotPortalId,
  SsotPortalIdSchema,
} from "../../lib/validations/ssot-registry";
import {
  NAV_SHELL_OPTIONS,
  persistEnforcementChange,
  useUxPatternPopoverState,
  type ScopedUxPatternItem,
} from "../sketch-polish/ux-pattern-lock-helpers";
import { ComponentGallerySpecimenCard, type GalleryCardItem } from "./ComponentGallerySpecimenCard";

const DRAWER_Z_INDEX = 60;
const HEADER_ICON_SIZE = 14;
const SMALL_ICON_SIZE = 11;
const ICON_STROKE = 1.85;
const SEMIBOLD_WEIGHT = 600;
const DESIGN_SYSTEM_SLICE_LIMIT = 28;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DRAWER_STYLE: React.CSSProperties = {
  position: "fixed",
  top: "44px",
  right: "12px",
  bottom: "12px",
  width: "min(410px, calc(100vw - 24px))",
  zIndex: DRAWER_Z_INDEX,
  display: "flex",
  flexDirection: "column",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-subtle)",
  borderRadius: "var(--radius-md)",
  boxShadow: "var(--shadow-lg, var(--shadow-md))",
  color: "var(--text-primary)",
};

const ROW_HEADER_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "12px 14px",
  borderBottom: "1px solid var(--border-subtle)",
};

const TOOLBAR_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  padding: "8px 14px",
  borderBottom: "1px solid var(--border-subtle)",
};

const SELECT_STYLE: React.CSSProperties = {
  flex: 1,
  height: "28px",
  fontSize: "11.5px",
  padding: "0 8px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
};

const refreshBtnStyle = (isLoading: boolean): React.CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  height: "28px",
  padding: "0 10px",
  fontSize: "11px",
  fontWeight: 500,
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  cursor: isLoading ? "wait" : "pointer",
});

const SCOPE_TABS: ReadonlyArray<{ scope: PatternScopeType; labelKey: string; defaultLabel: string }> = [
  { scope: "capsule", labelKey: "editPlane.sync.scopeCapsule", defaultLabel: "Ấn phẩm này" },
  { scope: "kind", labelKey: "editPlane.sync.scopeKind", defaultLabel: "Cùng loại" },
  { scope: "project", labelKey: "editPlane.sync.scopeAll", defaultLabel: "Toàn dự án" },
];

const PatternDrawerHeader: React.FC<{ quarantinedCount: number; onClose: () => void }> = ({
  quarantinedCount,
  onClose,
}) => {
  const { t } = useTranslation();
  return (
    <header style={ROW_HEADER_STYLE}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <BrandIcon name="data-grid" size={HEADER_ICON_SIZE} strokeWidth={ICON_STROKE} color="currentColor" />
        <h2 style={{ margin: 0, fontSize: "13px", fontWeight: SEMIBOLD_WEIGHT }}>
          {t("componentsGallery.drawerTitle", "Thư viện Component")}
        </h2>
        {quarantinedCount > 0 && (
          <span data-testid="pattern-quarantine-badge" style={{ fontSize: "11px", fontWeight: SEMIBOLD_WEIGHT, padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)" }}>
            {quarantinedCount} {t("ssot.patterns.pendingSuffix", "pending review")}
          </span>
        )}
      </div>
      <button type="button" data-testid="pattern-registry-close" aria-label={t("ssot.patterns.close", "Đóng thư viện")} onClick={onClose} style={{ border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", padding: "4px" }}>
        <BrandIcon name="x" size={HEADER_ICON_SIZE} strokeWidth={ICON_STROKE} color="currentColor" />
      </button>
    </header>
  );
};

const PatternPortalToolbar: React.FC<{
  portalId: SsotPortalId;
  isLoading: boolean;
  hasProject: boolean;
  onPortalChange: (portal: SsotPortalId) => void;
  onRefresh: () => void;
}> = ({ portalId, isLoading, hasProject, onPortalChange, onRefresh }) => {
  const { t } = useTranslation();
  return (
    <div style={TOOLBAR_STYLE}>
      <select aria-label={t("ssot.patterns.portalSelect", "Active workspace portal")} data-testid="pattern-portal-select" value={portalId} onChange={(e) => onPortalChange(e.target.value as SsotPortalId)} style={SELECT_STYLE}>
        {SsotPortalIdSchema.options.map((pid) => (
          <option key={pid} value={pid}>{pid}</option>
        ))}
      </select>
      <button type="button" data-testid="pattern-refresh-btn" disabled={isLoading || !hasProject} onClick={onRefresh} style={refreshBtnStyle(isLoading)}>
        <BrandIcon name="refresh-cw" size={SMALL_ICON_SIZE} strokeWidth={ICON_STROKE} color="currentColor" />
        <span>{t("ssot.patterns.refresh", "Refresh")}</span>
      </button>
    </div>
  );
};

function mergeGalleryCards(
  ssotPatterns: ComponentPatternDto[],
  uxPatterns: ScopedUxPatternItem[],
  includeUxDefaults: boolean,
): { registered: GalleryCardItem[]; reference: GalleryCardItem[] } {
  const seen = new Set<string>();
  const registered: GalleryCardItem[] = [];
  const reference: GalleryCardItem[] = [];

  for (const pat of ssotPatterns) {
    seen.add(pat.patternSlug);
    registered.push({
      slug: pat.patternSlug,
      title: pat.componentName,
      category: pat.portalId,
      rationale: pat.sourcePath || "",
      sourcePath: pat.sourcePath ?? undefined,
      isQuarantined: pat.driftStatus === "quarantined_drift",
      isPromoted: true,
      canTogglePromotion: false,
    });
  }

  if (includeUxDefaults) {
    for (const ux of uxPatterns) {
      if (seen.has(ux.patternId)) continue;
      const promoted = (ux.enforcement ?? (ux.locked ? "promoted" : "reference")) === "promoted";
      const card: GalleryCardItem = {
        slug: ux.patternId,
        title: ux.name,
        category: ux.category,
        rationale: ux.rationale,
        isPromoted: promoted,
        canTogglePromotion: true,
      };
      if (promoted) registered.push(card);
      else reference.push(card);
    }
  }

  return { registered, reference };
}

function togglePromotedSliceItem(args: {
  item: GalleryCardItem;
  matchedSlice: DesignSystemComponentSliceDto;
  projectId?: string;
  isUuidProject: boolean;
  activeDeliverableKind: DeliverableKind;
  activeScope: PatternScopeType;
  activeCapsuleId?: string;
  setPromotedSliceIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  onError: (msg: string) => void;
  onLockedSaved?: (summaryText: string) => void;
  setActiveTab: React.Dispatch<React.SetStateAction<"registered" | "reference">>;
}): void {
  const nextEnforcement = args.item.isPromoted ? "reference" : "promoted";
  args.setPromotedSliceIds((prev) => {
    const next = new Set(prev);
    if (nextEnforcement === "promoted") next.add(args.item.slug);
    else next.delete(args.item.slug);
    return next;
  });
  if (args.isUuidProject) {
    const slicePat: ScopedUxPatternItem = {
      patternId: args.matchedSlice.id,
      name: args.item.title,
      category: args.matchedSlice.category,
      rationale: args.matchedSlice.rationale,
      locked: nextEnforcement === "promoted",
      enforcement: nextEnforcement,
      scopeType: args.activeScope,
    };
    persistEnforcementChange({
      projectId: args.projectId,
      isValidProject: args.isUuidProject,
      pat: slicePat,
      next: nextEnforcement,
      activeDeliverableKind: args.activeDeliverableKind,
      activeScope: args.activeScope,
      activeCapsuleId: args.activeCapsuleId,
      onError: args.onError,
    });
  }
  if (nextEnforcement === "promoted") {
    args.onLockedSaved?.(`Đã áp chuẩn UX Component: ${args.item.title}`);
    args.setActiveTab("registered");
  }
}

export interface PatternRegistryDrawerProps {
  isOpen: boolean;
  portalId: SsotPortalId;
  patterns: ComponentPatternDto[];
  quarantinedCount: number;
  isLoading: boolean;
  hasProject?: boolean;
  projectId?: string;
  activeDeliverableKind?: DeliverableKind;
  activeCapsuleId?: string;
  onLockedSaved?: (summaryText: string) => void;
  onPortalChange: (portal: SsotPortalId) => void;
  onRefresh: () => void;
  onClose: () => void;
}

export const PatternRegistryDrawer: React.FC<PatternRegistryDrawerProps> = ({
  isOpen,
  portalId,
  patterns,
  quarantinedCount,
  isLoading,
  hasProject = true,
  projectId,
  activeDeliverableKind = "app",
  activeCapsuleId,
  onLockedSaved,
  onPortalChange,
  onRefresh,
  onClose,
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<"registered" | "reference">("registered");
  const [activeScope, setActiveScope] = useState<PatternScopeType>("kind");
  const [refSlices, setRefSlices] = useState<DesignSystemComponentSliceDto[]>([]);
  const [refLoadError, setRefLoadError] = useState<string | null>(null);
  const [promotedSliceIds, setPromotedSliceIds] = useState<Set<string>>(() => new Set());
  const hasContextualProject = Boolean(projectId?.trim());
  const isUuidProject = Boolean(projectId && UUID_RE.test(projectId));

  const uxState = useUxPatternPopoverState({
    projectId: isUuidProject ? projectId : undefined,
    activeDeliverableKind,
    activeScope,
    activeCapsuleId,
    isValidProject: isUuidProject,
  });

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    void listDesignSystems({ slice: "components", limit: DESIGN_SYSTEM_SLICE_LIMIT })
      .then((res) => {
        if (!cancelled && Array.isArray(res?.sliceItems)) {
          setRefSlices(res.sliceItems);
          setRefLoadError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRefLoadError(err instanceof Error ? err.message : "SLICE_LOAD_FAILED");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const { registered, reference } = useMemo(
    () => mergeGalleryCards(patterns, uxState.patterns, hasContextualProject),
    [patterns, uxState.patterns, hasContextualProject],
  );

  const serverPromotedSet = useMemo(() => new Set(uxState.serverPromotedSlugs), [uxState.serverPromotedSlugs]);

  const sliceCards = useMemo<GalleryCardItem[]>(
    () =>
      refSlices.map((s) => ({
        slug: s.id,
        title: `${s.name} · ${s.sourceTitle}`,
        category: s.category,
        rationale: s.rationale,
        codeSnippet: s.htmlSnippet,
        badgeLabel: t("componentsGallery.collectedRefBadge", "COLLECTED / REFERENCE"),
        isPromoted: promotedSliceIds.has(s.id) || serverPromotedSet.has(s.id),
        canTogglePromotion: true,
      })),
    [promotedSliceIds, refSlices, serverPromotedSet, t],
  );

  const promotedRefCards = useMemo(() => sliceCards.filter((c) => c.isPromoted), [sliceCards]);
  const unpromotedRefCards = useMemo(() => sliceCards.filter((c) => !c.isPromoted), [sliceCards]);

  if (!isOpen) return null;

  const handleTogglePromotion = (item: GalleryCardItem) => {
    const matchedSlice = refSlices.find((s) => s.id === item.slug);
    if (matchedSlice) {
      togglePromotedSliceItem({
        item,
        matchedSlice,
        projectId,
        isUuidProject,
        activeDeliverableKind,
        activeScope,
        activeCapsuleId,
        setPromotedSliceIds,
        onError: (msg) => uxState.setErrorMsg(msg),
        onLockedSaved,
        setActiveTab,
      });
      return;
    }
    const nextEnforcement = item.isPromoted ? "reference" : "promoted";
    const targetUx = uxState.patterns.find((p) => p.patternId === item.slug);
    uxState.setPatterns((prev) =>
      prev.map((p) =>
        p.patternId === item.slug
          ? { ...p, locked: nextEnforcement === "promoted", enforcement: nextEnforcement, scopeType: activeScope }
          : p,
      ),
    );
    if (targetUx) {
      persistEnforcementChange({
        projectId,
        isValidProject: isUuidProject,
        pat: targetUx,
        next: nextEnforcement,
        activeDeliverableKind,
        activeScope,
        activeCapsuleId,
        onError: (msg) => uxState.setErrorMsg(msg),
      });
    }
    if (nextEnforcement === "promoted") {
      onLockedSaved?.(`Đã áp chuẩn UX Component: ${item.title}`);
      setActiveTab("registered");
    }
  };

  const handleNavChange = (nextNav: string) => {
    uxState.setSelectedNav(nextNav);
    if (isUuidProject && projectId) {
      void putUxPatterns({
        projectId,
        selectedNavigation: nextNav,
        patterns: uxState.patterns.map(({ patternId, name, category, rationale, locked }) => ({
          patternId,
          name,
          category,
          rationale,
          locked,
        })),
      }).catch(() => undefined);
    }
  };

  const shownItems =
    activeTab === "registered" ? [...registered, ...promotedRefCards] : reference;
  const showEmptyState = shownItems.length === 0 && (activeTab !== "reference" || unpromotedRefCards.length === 0);
  const registeredCount = registered.length + promotedRefCards.length;
  const referenceCount = reference.length + unpromotedRefCards.length;

  return (
    <aside role="dialog" aria-label={t("componentsGallery.title", "Thư viện Component dự án")} data-ff-id="pattern-registry-drawer" data-testid="pattern-registry-drawer" style={DRAWER_STYLE}>
      <PatternDrawerHeader quarantinedCount={quarantinedCount} onClose={onClose} />
      <div role="tablist" style={{ display: "flex", gap: "4px", padding: "8px 14px", borderBottom: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)" }}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "registered"}
          data-testid="component-gallery-tab-registered"
          onClick={() => setActiveTab("registered")}
          style={{
            flex: 1, height: "28px", borderRadius: "var(--radius-xs)", fontSize: "11.5px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer",
            border: activeTab === "registered" ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
            backgroundColor: activeTab === "registered" ? "var(--bg-selected)" : "var(--bg-surface)",
            color: activeTab === "registered" ? "var(--action-primary)" : "var(--text-secondary)",
          }}
        >
          {`${t("componentsGallery.registeredTab", "Đã đăng ký")} (${registeredCount})`}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "reference"}
          data-testid="component-gallery-tab-reference"
          onClick={() => setActiveTab("reference")}
          style={{
            flex: 1, height: "28px", borderRadius: "var(--radius-xs)", fontSize: "11.5px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer",
            border: activeTab === "reference" ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
            backgroundColor: activeTab === "reference" ? "var(--bg-selected)" : "var(--bg-surface)",
            color: activeTab === "reference" ? "var(--action-primary)" : "var(--text-secondary)",
          }}
        >
          {`${t("componentsGallery.referenceTab", "Kho tham chiếu")} (${referenceCount})`}
        </button>
      </div>

      {activeTab === "registered" && (
        <PatternPortalToolbar portalId={portalId} isLoading={isLoading} hasProject={hasProject} onPortalChange={onPortalChange} onRefresh={onRefresh} />
      )}

      {hasContextualProject && (
        <div style={{ padding: "8px 14px", borderBottom: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: "6px", backgroundColor: "var(--bg-surface)" }}>
          <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
            {SCOPE_TABS.map((tab) => {
              const isSelected = activeScope === tab.scope;
              return (
                <button
                  key={tab.scope}
                  type="button"
                  onClick={() => setActiveScope(tab.scope)}
                  style={{
                    height: "22px", padding: "0 8px", borderRadius: "var(--radius-pill)", fontSize: "10.5px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer",
                    border: isSelected ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)",
                    backgroundColor: isSelected ? "var(--bg-selected)" : "var(--bg-workspace)",
                    color: isSelected ? "var(--action-primary)" : "var(--text-secondary)",
                  }}
                >
                  {t(tab.labelKey, tab.defaultLabel)}
                </button>
              );
            })}
          </div>
          {activeTab === "registered" && (
            <select
              aria-label={t("sketchPolish.patternLockNavShellLabel", "Khung điều hướng chính")}
              data-testid="ux-nav-shell-select"
              value={uxState.selectedNav}
              onChange={(e) => handleNavChange(e.target.value)}
              style={{ height: "26px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "11px" }}
            >
              {NAV_SHELL_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          )}
        </div>
      )}

      <div style={{ flex: 1, overflowY: "auto", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "10px" }}>
        {uxState.errorMsg && (
          <div role="alert" style={{ fontSize: "11px", color: "var(--state-danger)", padding: "6px 8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--state-danger-soft)" }}>
            {uxState.errorMsg}
          </div>
        )}
        {showEmptyState && (
          <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
            {activeTab === "registered"
              ? t("ssot.patterns.empty", "No saved components in this portal yet.")
              : t("componentsGallery.emptyReference", "Tất cả mẫu tham chiếu đã được áp vào dự án.")}
          </p>
        )}
        {shownItems.length > 0 && (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "8px" }}>
            {shownItems.map((item) => (
              <ComponentGallerySpecimenCard key={item.slug} item={item} onTogglePromotion={handleTogglePromotion} />
            ))}
          </ul>
        )}
        {activeTab === "reference" && (
          <div data-testid="component-gallery-ref-list" data-slice-error={refLoadError ?? undefined} style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "4px" }}>
            <div style={{ fontSize: "10.5px", fontWeight: SEMIBOLD_WEIGHT, color: "var(--text-secondary)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <span>{t("componentsGallery.designSystemsRefHeading", "Mẫu Design System tham chiếu")}</span>
              <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{unpromotedRefCards.length}</span>
            </div>
            {unpromotedRefCards.length > 0 && (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "8px" }}>
                {unpromotedRefCards.map((item) => (
                  <ComponentGallerySpecimenCard key={item.slug} item={item} onTogglePromotion={handleTogglePromotion} />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

export const ComponentGalleryDrawer = PatternRegistryDrawer;
