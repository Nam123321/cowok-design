// @story 05.5
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import type { FlowPortalSummary } from "@/lib/validations/flow-workbench";

export interface DagPortalSwitcherBarProps {
  activePortalKey: string;
  availablePortals: ReadonlyArray<FlowPortalSummary>;
  onSelectPortal?: (portalKey: string) => void;
  onCreatePortal?: (portalKey: string, title: string) => Promise<void> | void;
  isReadOnly?: boolean;
  compact?: boolean;
}

const SLUG_SANITIZE_RE = /[^a-z0-9_-]+/g;
const LEADING_TRAILING_PUNCT_RE = /^[-_]+|[-_]+$/g;
const STARTS_ALNUM_RE = /^[a-z0-9]/;
const MAX_PORTAL_SLUG_LEN = 40;
const PORTAL_BAR_Z_INDEX = 18;
const PORTAL_MENU_Z_INDEX = 30;
const MIN_PORTALS_FOR_BAR = 1;
const MIN_PORTALS_FOR_ALL_TAB = 2;
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_MEDIUM = 500;
const COUNT_BADGE_OPACITY = 0.78;
const INITIAL_COLLISION_SUFFIX = 2;
const PILL_BASE_WIDTH_PX = 44;
const PILL_CHAR_WIDTH_PX = 7;
const ADD_BTN_WIDTH_PX = 34;
const BAR_CHROME_PADDING_PX = 18;
const CHEVRON_ROTATION_OPEN = "rotate(180deg)";
const CHEVRON_ROTATION_IDLE = "rotate(0deg)";

const PORTAL_BAR_STYLE: React.CSSProperties = {
  position: "relative",
  zIndex: PORTAL_BAR_Z_INDEX,
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  flexWrap: "nowrap",
  maxWidth: "100%",
  padding: "4px 6px",
  borderRadius: "var(--radius-pill)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-subtle)",
  boxShadow: "var(--shadow-sm)",
  pointerEvents: "auto",
};

const DROPDOWN_BAR_STYLE: React.CSSProperties = {
  ...PORTAL_BAR_STYLE,
  borderRadius: "var(--radius-md)",
  padding: "3px 5px",
};

const DROPDOWN_MENU_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 6px)",
  left: 0,
  minWidth: "200px",
  maxWidth: "min(280px, calc(100vw - 32px))",
  padding: "4px",
  borderRadius: "var(--radius-md)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-subtle)",
  boxShadow: "var(--shadow-md)",
  zIndex: PORTAL_MENU_Z_INDEX,
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  pointerEvents: "auto",
};

function derivePortalKey(title: string, fallbackIndex: number, existingKeys?: ReadonlySet<string>): string {
  const ascii = title.replace(/[\u0110\u0111]/g, "d").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const cleaned = ascii.toLowerCase().replace(/\s+/g, "-").replace(SLUG_SANITIZE_RE, "").replace(LEADING_TRAILING_PUNCT_RE, "").slice(0, MAX_PORTAL_SLUG_LEN).replace(LEADING_TRAILING_PUNCT_RE, "");
  const base = !cleaned || cleaned === "all" || !STARTS_ALNUM_RE.test(cleaned) ? `portal-${fallbackIndex}` : cleaned;
  if (!existingKeys || !existingKeys.has(base)) return base;
  let suffix = INITIAL_COLLISION_SUFFIX;
  let candidate = `${base.slice(0, MAX_PORTAL_SLUG_LEN - String(suffix).length - 1)}-${suffix}`;
  while (existingKeys.has(candidate)) {
    suffix += 1;
    candidate = `${base.slice(0, MAX_PORTAL_SLUG_LEN - String(suffix).length - 1)}-${suffix}`;
  }
  return candidate;
}

function estimatePillsStripWidth(portals: ReadonlyArray<FlowPortalSummary>, allLabel: string, showAddBtn: boolean, showAllTab: boolean): number {
  const portalsWidth = portals.reduce((acc, p) => acc + PILL_BASE_WIDTH_PX + p.title.length * PILL_CHAR_WIDTH_PX, 0);
  const overviewWidth = showAllTab ? PILL_BASE_WIDTH_PX + allLabel.length * PILL_CHAR_WIDTH_PX : 0;
  return BAR_CHROME_PADDING_PX + portalsWidth + overviewWidth + (showAddBtn ? ADD_BTN_WIDTH_PX : 0);
}

function useContainerMeasuredWidth(containerEl: HTMLDivElement | null): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!containerEl) return undefined;
    const sync = () => { setWidth(containerEl.clientWidth || 0); };
    sync();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect?.width ?? containerEl.clientWidth ?? 0;
      setWidth(next);
    });
    ro.observe(containerEl);
    return () => ro.disconnect();
  }, [containerEl]);
  return width;
}

function useDropdownDismiss(isOpen: boolean, containerRef: React.RefObject<HTMLDivElement | null>, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!isOpen) return undefined;
    const onDocDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) onCloseRef.current();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, containerRef]);
}

const PortalAddInlineForm: React.FC<{
  portalCount: number;
  existingKeys: ReadonlySet<string>;
  onCreatePortal: (portalKey: string, title: string) => Promise<void> | void;
  onClose: () => void;
}> = ({ portalCount, existingKeys, onCreatePortal, onClose }) => {
  const { t } = useTranslation();
  const [titleInput, setTitleInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = titleInput.trim();
    if (!title || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onCreatePortal(derivePortalKey(title, portalCount + 1, existingKeys), title);
      setTitleInput("");
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : t("flow.createPortalError", "Không thể tạo Portal"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => { void handleSubmit(e); }} style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
      <input type="text" value={titleInput} onChange={(e) => setTitleInput(e.target.value)} placeholder={t("flow.newPortalPlaceholder", "Tên portal...")} autoFocus style={{ width: "120px", padding: "2px 7px", fontSize: "11px", borderRadius: "6px", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)" }} />
      <button type="submit" disabled={busy || !titleInput.trim()} style={{ padding: "2px 8px", fontSize: "11px", borderRadius: "6px", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", cursor: "pointer" }}>{t("common.create", "Tạo")}</button>
      <button type="button" aria-label={t("common.close", "Đóng")} onClick={onClose} style={{ padding: "2px 6px", fontSize: "11px", borderRadius: "6px", border: "1px solid var(--border-subtle)", backgroundColor: "transparent", color: "var(--text-muted)", cursor: "pointer" }}>×</button>
      {errorMsg && <span role="alert" style={{ fontSize: "10.5px", color: "var(--state-danger)", marginLeft: "4px" }}>{errorMsg}</span>}
    </form>
  );
};

function resolvePortalPillAppearance(isActive: boolean, isSubtleIdle: boolean) {
  if (isActive) return { border: "1px solid var(--action-primary)", bg: "var(--action-primary)", fg: "var(--action-primary-fg)" };
  if (isSubtleIdle) return { border: "1px solid var(--border-subtle)", bg: "var(--bg-subtle)", fg: "var(--text-primary)" };
  return { border: "1px solid transparent", bg: "transparent", fg: "var(--text-secondary)" };
}

const PortalPillButton: React.FC<{
  testId: string;
  label: string;
  count: number;
  isActive: boolean;
  isSubtleIdle?: boolean;
  onClick: () => void;
}> = ({ testId, label, count, isActive, isSubtleIdle = false, onClick }) => {
  const colors = resolvePortalPillAppearance(isActive, isSubtleIdle);
  return (
    <button type="button" data-testid={testId} onClick={onClick} style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 10px", borderRadius: "var(--radius-pill)", border: colors.border, backgroundColor: colors.bg, color: colors.fg, fontSize: "11.5px", fontWeight: isActive || isSubtleIdle ? FONT_WEIGHT_SEMIBOLD : FONT_WEIGHT_MEDIUM, whiteSpace: "nowrap", cursor: "pointer" }}>
      <span>{label}</span>
      <span style={{ opacity: COUNT_BADGE_OPACITY, fontSize: "10.5px" }}>{count}</span>
    </button>
  );
};

const PortalDropdownOption: React.FC<{
  testId: string;
  label: string;
  count: number;
  isActive: boolean;
  onSelect: () => void;
}> = ({ testId, label, count, isActive, onSelect }) => (
  <button
    type="button"
    role="option"
    aria-selected={isActive}
    data-testid={testId}
    onClick={onSelect}
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "8px",
      width: "100%",
      padding: "5px 8px",
      borderRadius: "var(--radius-sm)",
      border: isActive ? "1px solid var(--action-primary)" : "1px solid transparent",
      backgroundColor: isActive ? "var(--action-primary)" : "transparent",
      color: isActive ? "var(--action-primary-fg)" : "var(--text-primary)",
      fontSize: "11.5px",
      fontWeight: isActive ? FONT_WEIGHT_SEMIBOLD : FONT_WEIGHT_MEDIUM,
      textAlign: "left",
      cursor: "pointer",
    }}
  >
    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
    <span style={{ opacity: COUNT_BADGE_OPACITY, fontSize: "10.5px", flexShrink: 0 }}>{count}</span>
  </button>
);

const PortalAddIconBtn: React.FC<{ title: string; onClick: () => void }> = ({ title, onClick }) => (
  <button type="button" data-testid="portal-add-btn" title={title} onClick={onClick} style={{ padding: "2px 8px", borderRadius: "var(--radius-pill)", border: "1px dashed var(--border-subtle)", backgroundColor: "transparent", color: "var(--text-secondary)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, flexShrink: 0, cursor: "pointer" }}>
    +
  </button>
);

const PortalDropdownView: React.FC<{
  activePortalKey: string;
  availablePortals: ReadonlyArray<FlowPortalSummary>;
  allLabel: string;
  showAllTab: boolean;
  totalCount: number;
  switchTitle: string;
  addTitle: string;
  isReadOnly: boolean;
  isAdding: boolean;
  isMenuOpen: boolean;
  existingKeys: ReadonlySet<string>;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onSelectPortal?: (portalKey: string) => void;
  onStartAdd: () => void;
  onCloseAdd: () => void;
  onCreatePortal?: (portalKey: string, title: string) => Promise<void> | void;
}> = (p) => {
  const activePortal = p.availablePortals.find((item) => item.portalKey === p.activePortalKey);
  const triggerLabel = p.activePortalKey === "all" ? p.allLabel : (activePortal?.title ?? p.activePortalKey);
  const triggerCount = p.activePortalKey === "all" ? p.totalCount : (activePortal?.nodeCount ?? 0);

  return (
    <>
      <div data-testid="dag-portal-switcher-bar" data-layout-mode="dropdown" style={DROPDOWN_BAR_STYLE}>
        <button
          type="button"
          data-testid="portal-switcher-dropdown-trigger"
          aria-haspopup="listbox"
          aria-expanded={p.isMenuOpen}
          aria-label={p.switchTitle}
          onClick={p.onToggleMenu}
          style={{ display: "inline-flex", alignItems: "center", gap: "6px", maxWidth: "170px", padding: "3px 9px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)", fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}
        >
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{triggerLabel}</span>
          <span style={{ opacity: COUNT_BADGE_OPACITY, fontSize: "10.5px", flexShrink: 0 }}>{triggerCount}</span>
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flexShrink: 0, transform: p.isMenuOpen ? CHEVRON_ROTATION_OPEN : CHEVRON_ROTATION_IDLE, transition: "transform 140ms ease" }}>
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {!p.isReadOnly && p.onCreatePortal && !p.isAdding && <PortalAddIconBtn title={p.addTitle} onClick={p.onStartAdd} />}
      </div>
      {p.isMenuOpen && (
        <div role="listbox" data-testid="portal-switcher-dropdown-menu" style={DROPDOWN_MENU_STYLE}>
          {p.availablePortals.map((portal) => (
            <PortalDropdownOption key={portal.portalKey} testId={`portal-tab-${portal.portalKey}`} label={portal.title} count={portal.nodeCount} isActive={p.activePortalKey === portal.portalKey} onSelect={() => { p.onSelectPortal?.(portal.portalKey); p.onCloseMenu(); }} />
          ))}
          {p.showAllTab && (
            <>
              <div style={{ height: "1px", margin: "2px 4px", backgroundColor: "var(--border-subtle)" }} />
              <PortalDropdownOption testId="portal-tab-all" label={p.allLabel} count={p.totalCount} isActive={p.activePortalKey === "all"} onSelect={() => { p.onSelectPortal?.("all"); p.onCloseMenu(); }} />
            </>
          )}
        </div>
      )}
      {!p.isReadOnly && p.isAdding && p.onCreatePortal && (
        <div style={{ ...DROPDOWN_MENU_STYLE, padding: "6px 8px" }}>
          <PortalAddInlineForm portalCount={p.availablePortals.length} existingKeys={p.existingKeys} onCreatePortal={p.onCreatePortal} onClose={p.onCloseAdd} />
        </div>
      )}
    </>
  );
};

const PortalPillsBar: React.FC<{
  activePortalKey: string;
  availablePortals: ReadonlyArray<FlowPortalSummary>;
  allLabel: string;
  showAllTab: boolean;
  totalCount: number;
  addTitle: string;
  isReadOnly: boolean;
  isAdding: boolean;
  existingKeys: ReadonlySet<string>;
  onSelectPortal?: (portalKey: string) => void;
  onStartAdd: () => void;
  onCloseAdd: () => void;
  onCreatePortal?: (portalKey: string, title: string) => Promise<void> | void;
}> = (p) => (
  <div data-testid="dag-portal-switcher-bar" data-layout-mode="pills" style={PORTAL_BAR_STYLE}>
    {p.availablePortals.map((portal) => (
      <PortalPillButton key={portal.portalKey} testId={`portal-tab-${portal.portalKey}`} label={portal.title} count={portal.nodeCount} isActive={p.activePortalKey === portal.portalKey} onClick={() => p.onSelectPortal?.(portal.portalKey)} />
    ))}
    {p.showAllTab && (
      <PortalPillButton testId="portal-tab-all" label={p.allLabel} count={p.totalCount} isActive={p.activePortalKey === "all"} isSubtleIdle onClick={() => p.onSelectPortal?.("all")} />
    )}
    {!p.isReadOnly && p.onCreatePortal && !p.isAdding && <PortalAddIconBtn title={p.addTitle} onClick={p.onStartAdd} />}
    {!p.isReadOnly && p.isAdding && p.onCreatePortal && <PortalAddInlineForm portalCount={p.availablePortals.length} existingKeys={p.existingKeys} onCreatePortal={p.onCreatePortal} onClose={p.onCloseAdd} />}
  </div>
);

export const DagPortalSwitcherBar: React.FC<DagPortalSwitcherBarProps> = ({
  activePortalKey,
  availablePortals,
  onSelectPortal,
  onCreatePortal,
  isReadOnly = false,
  compact = false,
}) => {
  const { t } = useTranslation();
  const [isAdding, setIsAdding] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const containerWidth = useContainerMeasuredWidth(containerEl);
  useDropdownDismiss(isMenuOpen, menuWrapRef, () => setIsMenuOpen(false));
  const allLabel = t("flow.allPortalsOverview", "Liên cổng");
  const isEmptyAllOverview = availablePortals.length === 0 && activePortalKey === "all";
  const showAllTab = availablePortals.length >= MIN_PORTALS_FOR_ALL_TAB || activePortalKey === "all";
  const requiredWidth = estimatePillsStripWidth(availablePortals, allLabel, !isReadOnly && Boolean(onCreatePortal), showAllTab);
  const isDropdown = Boolean(compact) || (containerWidth > 0 && containerWidth < requiredWidth);
  useEffect(() => { if (!isDropdown) setIsMenuOpen(false); }, [isDropdown]);
  if (availablePortals.length < MIN_PORTALS_FOR_BAR && !isEmptyAllOverview) return null;
  const totalCount = availablePortals.reduce((acc, p) => acc + p.nodeCount, 0);
  const existingKeys = new Set(availablePortals.map((p) => p.portalKey));
  const addTitle = t("flow.addPortal", "Thêm Portal mới");

  return (
    <div ref={setContainerEl} data-testid="dag-portal-switcher-wrap" style={{ width: "100%", maxWidth: "100%", alignSelf: "stretch", pointerEvents: "none" }}>
      <div ref={menuWrapRef} style={{ position: "relative", display: "inline-flex", maxWidth: "100%", pointerEvents: "auto" }}>
        {isDropdown ? (
          <PortalDropdownView activePortalKey={activePortalKey} availablePortals={availablePortals} allLabel={allLabel} showAllTab={showAllTab} totalCount={totalCount} switchTitle={t("flow.switchPortal", "Chuyển cổng")} addTitle={addTitle} isReadOnly={isReadOnly} isAdding={isAdding} isMenuOpen={isMenuOpen} existingKeys={existingKeys} onToggleMenu={() => setIsMenuOpen((v) => !v)} onCloseMenu={() => setIsMenuOpen(false)} onSelectPortal={onSelectPortal} onStartAdd={() => { setIsMenuOpen(false); setIsAdding(true); }} onCloseAdd={() => setIsAdding(false)} onCreatePortal={onCreatePortal} />
        ) : (
          <PortalPillsBar activePortalKey={activePortalKey} availablePortals={availablePortals} allLabel={allLabel} showAllTab={showAllTab} totalCount={totalCount} addTitle={addTitle} isReadOnly={isReadOnly} isAdding={isAdding} existingKeys={existingKeys} onSelectPortal={onSelectPortal} onStartAdd={() => setIsAdding(true)} onCloseAdd={() => setIsAdding(false)} onCreatePortal={onCreatePortal} />
        )}
      </div>
    </div>
  );
};
