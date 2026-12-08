// @story cognitive-v3
// @implements Stage 3 UX Pattern Lock Popover + 3-Tier Scope Filter & Reference/Promoted Toggle (V35 + V48)
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import { putUxPatterns } from "../../api/cognitive-studio";
import { demoteProjectPattern, promoteProjectPattern } from "../../api/deliverables";
import type { DeliverableKind } from "../../lib/validations/deliverables";
import type { PatternEnforcement, PatternScopeType } from "../../lib/validations/deliverable-patterns";
import { NAV_SHELL_OPTIONS, persistEnforcementChange, useUxPatternPopoverState, type ScopedUxPatternItem } from "./ux-pattern-lock-helpers";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POPOVER_Z_INDEX = 55;
const SEMIBOLD_WEIGHT = 600;
const ICON_SIZE_CHIP = 13;
const ICON_STROKE = 1.85;

const POPOVER_STYLE: React.CSSProperties = {
  position: "absolute", top: "calc(100% + 6px)", right: 0, width: "min(350px, 88vw)", padding: "12px",
  borderRadius: "var(--radius-sm)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-lg)", zIndex: POPOVER_Z_INDEX, display: "flex", flexDirection: "column", gap: "10px",
};

const SCOPE_TABS: ReadonlyArray<{ scope: PatternScopeType; testId: string; labelKey: string; defaultLabel: string }> = [
  { scope: "capsule", testId: "ux-pattern-scope-capsule", labelKey: "editPlane.sync.scopeCapsule", defaultLabel: "Ấn phẩm này" },
  { scope: "kind", testId: "ux-pattern-scope-kind", labelKey: "editPlane.sync.scopeKind", defaultLabel: "Cùng loại" },
  { scope: "project", testId: "ux-pattern-scope-project", labelKey: "editPlane.sync.scopeAll", defaultLabel: "Toàn dự án" },
];

export interface UxPatternLockPopoverProps {
  projectId?: string;
  activeDeliverableKind?: DeliverableKind;
  activeCapsuleId?: string;
  onLockedSaved?: (summaryText: string) => void;
}

const ScopeTabBar: React.FC<{ activeScope: PatternScopeType; onSelectScope: (scope: PatternScopeType) => void }> = ({ activeScope, onSelectScope }) => {
  const { t } = useTranslation();
  return (
    <div role="tablist" data-testid="ux-pattern-scope-tabs" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
      {SCOPE_TABS.map((tab) => {
        const active = activeScope === tab.scope;
        return (
          <button key={tab.scope} type="button" role="tab" aria-selected={active} data-testid={tab.testId} onClick={() => onSelectScope(tab.scope)} style={{ height: "24px", padding: "0 8px", borderRadius: "var(--radius-pill)", border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-elevated)", color: active ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "10.5px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer" }}>
            {t(tab.labelKey, tab.defaultLabel)}
          </button>
        );
      })}
    </div>
  );
};

const PatternItemRow: React.FC<{ pattern: ScopedUxPatternItem; onToggleLock: (id: string) => void; onToggleEnforcement: (pat: ScopedUxPatternItem) => void }> = ({ pattern, onToggleLock, onToggleEnforcement }) => {
  const { t } = useTranslation();
  const isPromoted = (pattern.enforcement ?? (pattern.locked ? "promoted" : "reference")) === "promoted";
  return (
    <div data-testid={`ux-pattern-item-${pattern.patternId}`} style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px", padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: pattern.locked ? "var(--bg-elevated)" : "var(--bg-canvas)", fontSize: "11px" }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", cursor: "pointer", flex: 1 }}>
        <input type="checkbox" checked={pattern.locked} onChange={() => onToggleLock(pattern.patternId)} style={{ marginTop: "2px" }} />
        <span style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <strong style={{ color: "var(--text-primary)", fontSize: "11.5px" }}>{pattern.name}</strong>
          <span style={{ color: "var(--text-secondary)" }}>{pattern.rationale}</span>
        </span>
      </label>
      <button type="button" data-testid={`ux-pattern-enforcement-toggle-${pattern.patternId}`} onClick={() => onToggleEnforcement(pattern)} style={{ flexShrink: 0, height: "22px", padding: "0 7px", borderRadius: "var(--radius-pill)", border: isPromoted ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: isPromoted ? "var(--bg-selected)" : "var(--bg-surface)", color: isPromoted ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "10px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer", whiteSpace: "nowrap" }}>
        {isPromoted ? t("deliverables.patternPromotedBadge", "Bắt buộc (Promoted)") : t("deliverables.patternReferenceBadge", "Tham khảo (Reference)")}
      </button>
    </div>
  );
};

const UxPatternDialogPanel: React.FC<{
  revision: number;
  activeScope: PatternScopeType;
  selectedNav: string;
  visiblePatterns: ScopedUxPatternItem[];
  isSaving: boolean;
  errorMsg: string | null;
  onSelectScope: (scope: PatternScopeType) => void;
  onChangeNav: (nav: string) => void;
  onToggleLock: (patternId: string) => void;
  onToggleEnforcement: (pat: ScopedUxPatternItem) => void;
  onSaveAndLock: () => void;
  onClose: () => void;
}> = (p) => {
  const { t } = useTranslation();
  return (
    <div role="dialog" aria-label={t("sketchPolish.patternLockAria", "Bước 3 · Khóa UX Pattern")} data-testid="ux-pattern-lock-panel" style={POPOVER_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <strong style={{ fontSize: "12.5px", color: "var(--text-primary)" }}>{t("sketchPolish.patternLockStepTitle", "Bước 3 · Chốt Navigation & UX Patterns")}{p.revision > 0 ? ` (rev ${p.revision})` : ""}</strong>
        <button type="button" aria-label={t("common.close", "Đóng")} onClick={p.onClose} style={{ width: "22px", height: "22px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-elevated)", color: "var(--text-secondary)", cursor: "pointer" }}>×</button>
      </div>
      <ScopeTabBar activeScope={p.activeScope} onSelectScope={p.onSelectScope} />
      <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "11px", color: "var(--text-secondary)" }}>
        <span>{t("sketchPolish.patternLockNavShellLabel", "Khung điều hướng chính (Navigation Shell)")}</span>
        <select data-testid="ux-nav-shell-select" value={p.selectedNav} onChange={(e) => p.onChangeNav(e.target.value)} style={{ height: "30px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-elevated)", color: "var(--text-primary)", fontSize: "11.5px" }}>
          {NAV_SHELL_OPTIONS.map((opt) => (<option key={opt} value={opt}>{opt}</option>))}
        </select>
      </label>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "200px", overflowY: "auto" }}>
        {p.visiblePatterns.map((pat) => (<PatternItemRow key={pat.patternId} pattern={pat} onToggleLock={p.onToggleLock} onToggleEnforcement={p.onToggleEnforcement} />))}
      </div>
      {p.errorMsg && <div role="alert" style={{ fontSize: "11px", color: "var(--state-danger)" }}>{p.errorMsg}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
        <button type="button" data-testid="ux-pattern-save-lock-btn" disabled={p.isSaving} onClick={p.onSaveAndLock} style={{ height: "28px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11.5px", fontWeight: SEMIBOLD_WEIGHT, cursor: "pointer" }}>
          {p.isSaving ? t("sketchPolish.savingBtn", "Đang lưu...") : t("sketchPolish.saveAndLockPatternBtn", "Chốt & Khóa UX Pattern")}
        </button>
      </div>
    </div>
  );
};

function usePatternWindowListeners(opts: { containerRef: React.RefObject<HTMLDivElement | null>; isOpen: boolean; projectId: string | undefined; onOpen: () => void; onClose: () => void; onRefresh: () => void }) {
  const { containerRef, isOpen, projectId, onOpen, onClose, onRefresh } = opts;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUiEvents = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string; uiEvents?: Array<{ type?: string; kind?: string }> }>).detail;
      if (detail?.projectId && projectId && detail.projectId !== projectId) return;
      if (detail?.uiEvents?.some((e) => e.type === "UX_PATTERNS_UPDATED" || e.kind === "ux-patterns-locked")) onRefresh();
    };
    window.addEventListener("cowok:ui-events", onUiEvents);
    window.addEventListener("cowok:open-ux-pattern-lock", onOpen);
    return () => { window.removeEventListener("cowok:ui-events", onUiEvents); window.removeEventListener("cowok:open-ux-pattern-lock", onOpen); };
  }, [onOpen, onRefresh, projectId]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (ev: MouseEvent) => { if (containerRef.current && !containerRef.current.contains(ev.target as Node)) onClose(); };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [containerRef, isOpen, onClose]);
}

async function commitPatternLockBatch(opts: {
  projectId: string;
  selectedNav: string;
  patterns: ScopedUxPatternItem[];
  activeScope: PatternScopeType;
  activeDeliverableKind: DeliverableKind;
  activeCapsuleId?: string;
  serverPromotedSlugs: ReadonlySet<string>;
}) {
  for (const pat of opts.patterns) {
    const isPromoted = (pat.enforcement ?? (pat.locked ? "promoted" : "reference")) === "promoted";
    if (isPromoted) {
      await promoteProjectPattern(opts.projectId, {
        patternSlug: pat.patternId,
        title: pat.name,
        appliesTo: [opts.activeScope === "project" ? "all" : opts.activeDeliverableKind],
        scopeType: opts.activeScope,
        specExcerpt: pat.rationale,
        sourceCapsuleId: opts.activeCapsuleId,
      });
    } else if (opts.serverPromotedSlugs.has(pat.patternId)) {
      await demoteProjectPattern(opts.projectId, { patternSlug: pat.patternId, targetEnforcement: "reference" });
    }
  }
  return putUxPatterns({
    projectId: opts.projectId,
    selectedNavigation: opts.selectedNav,
    patterns: opts.patterns.map(({ patternId, name, category, rationale, locked }) => ({ patternId, name, category, rationale, locked })),
  });
}

function toggleScopedPatternLock(prev: ScopedUxPatternItem[], id: string): ScopedUxPatternItem[] {
  return prev.map((p) => (p.patternId === id ? { ...p, locked: !p.locked, enforcement: !p.locked ? "promoted" : "reference" } : p));
}

export const UxPatternLockPopover: React.FC<UxPatternLockPopoverProps> = ({ projectId, activeDeliverableKind = "app", activeCapsuleId, onLockedSaved }) => {
  const isValidProject = Boolean(projectId && UUID_RE.test(projectId));
  const [isOpen, setIsOpen] = useState(false);
  const [activeScope, setActiveScope] = useState<PatternScopeType>("kind");
  const [isSaving, setIsSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const st = useUxPatternPopoverState({ projectId, activeDeliverableKind, activeScope, activeCapsuleId, isValidProject });

  usePatternWindowListeners({ containerRef, isOpen, projectId, onOpen: () => setIsOpen(true), onClose: () => setIsOpen(false), onRefresh: st.bumpReload });

  const toggleEnforcement = (pat: ScopedUxPatternItem) => {
    const next: PatternEnforcement = (pat.enforcement ?? (pat.locked ? "promoted" : "reference")) === "promoted" ? "reference" : "promoted";
    st.setPatterns((prev) => prev.map((p) => (p.patternId === pat.patternId ? { ...p, locked: next === "promoted", enforcement: next, scopeType: activeScope } : p)));
    st.setServerPromotedSlugs((prev) => next === "promoted" ? Array.from(new Set([...prev, pat.patternId])) : prev.filter((slug) => slug !== pat.patternId));
    persistEnforcementChange({ projectId, isValidProject, pat, next, activeDeliverableKind, activeScope, activeCapsuleId, onError: (m) => st.setErrorMsg(m) });
  };

  const handleSaveAndLock = async () => {
    if (!isValidProject || !projectId) { st.setIsLocked(true); setIsOpen(false); return; }
    setIsSaving(true);
    st.setErrorMsg(null);
    try {
      const res = await commitPatternLockBatch({ projectId, selectedNav: st.selectedNav, patterns: st.patterns, activeScope, activeDeliverableKind, activeCapsuleId, serverPromotedSlugs: new Set(st.serverPromotedSlugs) });
      st.setServerPromotedSlugs(st.patterns.filter((p) => (p.enforcement ?? (p.locked ? "promoted" : "reference")) === "promoted").map((p) => p.patternId));
      st.setRevision(res.data.revision);
      st.setIsLocked(Boolean(res.data.lockedAt));
      onLockedSaved?.(`Đã khóa Bước 3 · UX Pattern (${res.data.selectedNavigation}): ${res.data.patterns.filter((p) => p.locked).map((p) => p.name).join(", ") || "Cấu hình cơ bản"}`);
      setIsOpen(false);
    } catch (err) {
      st.setErrorMsg(err instanceof Error ? err.message : "Không thể lưu UX Pattern.");
    } finally { setIsSaving(false); }
  };

  const lockedCount = st.patterns.filter((p) => p.locked).length;
  const scoped = st.patterns.filter((p) => activeScope === "project" || !p.scopeType || p.scopeType === activeScope || p.scopeType === "project");
  const visiblePatterns = scoped.length > 0 ? scoped : st.patterns;

  return (
    <div ref={containerRef} style={{ position: "relative", display: "inline-flex" }}>
      <button type="button" className="sp-chip-btn" data-testid="ux-pattern-lock-btn" title="Bước 3 · Khóa Navigation Shell & UX Pattern" onClick={() => setIsOpen((prev) => !prev)} style={{ whiteSpace: "nowrap", padding: "0 7px", borderColor: st.isLocked ? "var(--action-primary)" : "var(--border-default)", color: st.isLocked ? "var(--action-primary)" : "var(--text-primary)" }}>
        <BrandIcon name={st.isLocked ? "lock" : "layout-grid"} size={ICON_SIZE_CHIP} strokeWidth={ICON_STROKE} color="currentColor" />
        <span>{st.isLocked ? `3. UX Đã khóa (${lockedCount})` : "3. Khóa UX Pattern"}</span>
      </button>
      {isOpen && (
        <UxPatternDialogPanel revision={st.revision} activeScope={activeScope} selectedNav={st.selectedNav} visiblePatterns={visiblePatterns} isSaving={isSaving} errorMsg={st.errorMsg} onSelectScope={setActiveScope} onChangeNav={st.setSelectedNav} onToggleLock={(id) => st.setPatterns((prev) => toggleScopedPatternLock(prev, id))} onToggleEnforcement={toggleEnforcement} onSaveAndLock={() => { void handleSaveAndLock(); }} onClose={() => setIsOpen(false)} />
      )}
    </div>
  );
};
