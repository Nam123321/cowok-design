// @story 04.1, 04.5, 05.1, 05.3
// @implements AC-01, AC-03 (Shared Toolbar Compact Dropdown Portal Primitive)
import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import {
  COMPACT_CHECK_PX,
  COMPACT_CHEVRON_PX,
  COMPACT_ICON_PX,
  DISABLED_CONTROL_OPACITY,
  MENU_ITEM_STYLE,
  MENU_PANEL_STYLE,
  TOOLBAR_ICON_STROKE,
  WEIGHT_MEDIUM,
  WEIGHT_SEMIBOLD,
  measureAnchorCoords,
  type DropdownCoords,
} from "./toolbarPortalStyles";
import { usePortalMenuDismiss } from "./usePortalMenuDismiss";

export { usePortalMenuDismiss };

export interface CompactOptionItem<T extends string> {
  value: T;
  label: string;
  icon?: React.ComponentProps<typeof BrandIcon>["name"];
  testId?: string;
}

function CompactDropdownPortalMenu<T extends string>(p: {
  menuRef: React.RefObject<HTMLDivElement | null>;
  testId: string;
  coords: DropdownCoords;
  isMono?: boolean;
  value: T;
  options: ReadonlyArray<CompactOptionItem<T>>;
  onSelect: (value: T) => void;
}) {
  if (typeof document === "undefined") return null;
  const font = p.isMono ? "var(--font-mono)" : "var(--font-sans)";
  return createPortal(
    <div ref={p.menuRef} role="menu" data-testid={`${p.testId}-menu`} style={{ ...MENU_PANEL_STYLE, minWidth: "150px", top: `${p.coords.top}px`, left: `${p.coords.left}px` }}>
      {p.options.map((opt) => {
        const selected = opt.value === p.value;
        return (
          <button
            key={opt.value} type="button" role="menuitemradio" aria-checked={selected} data-testid={opt.testId}
            onClick={() => p.onSelect(opt.value)}
            style={{
              ...MENU_ITEM_STYLE, fontFamily: font,
              backgroundColor: selected ? "var(--bg-selected)" : "transparent",
              color: selected ? "var(--action-primary)" : "var(--text-primary)",
              fontWeight: selected ? WEIGHT_SEMIBOLD : WEIGHT_MEDIUM,
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              {opt.icon && <BrandIcon name={opt.icon} size={COMPACT_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />}
              <span>{opt.label}</span>
            </span>
            {selected && <BrandIcon name="check" size={COMPACT_CHECK_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />}
          </button>
        );
      })}
    </div>,
    document.body
  );
}

export function CompactOptionDropdown<T extends string>(p: {
  testId: string;
  ariaLabel: string;
  title?: string;
  activeLabel: string;
  hideLabel?: boolean;
  activeIcon?: React.ComponentProps<typeof BrandIcon>["name"];
  disabled?: boolean;
  isMono?: boolean;
  value: T;
  options: ReadonlyArray<CompactOptionItem<T>>;
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords>({ top: 0, left: 0 });
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  usePortalMenuDismiss(open, anchorRef, menuRef, () => setOpen(false));
  return (
    <>
      <button
        ref={anchorRef} type="button" disabled={p.disabled} data-testid={p.testId} className="toolbar-compact-select-btn"
        aria-haspopup="menu" aria-expanded={open} aria-label={p.ariaLabel} title={p.title ?? p.ariaLabel}
        onClick={() => { setCoords(measureAnchorCoords(anchorRef.current)); setOpen((v) => !v); }}
        style={{
          fontFamily: p.isMono ? "var(--font-mono)" : "var(--font-sans)",
          padding: p.hideLabel ? "0 5px" : undefined,
          flexShrink: 0,
          opacity: p.disabled ? DISABLED_CONTROL_OPACITY : 1,
          cursor: p.disabled ? "not-allowed" : "pointer",
        }}
      >
        {p.activeIcon && <BrandIcon name={p.activeIcon} size={COMPACT_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />}
        {!p.hideLabel && <span>{p.activeLabel}</span>}
        <BrandIcon name="chevron-down" size={COMPACT_CHEVRON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
      </button>
      {open && <CompactDropdownPortalMenu menuRef={menuRef} testId={p.testId} coords={coords} isMono={p.isMono} value={p.value} options={p.options} onSelect={(val) => { setOpen(false); p.onChange(val); }} />}
    </>
  );
}
