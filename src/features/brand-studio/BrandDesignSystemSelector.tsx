// @story 17.11
// @implements AC-03, AC-08 (Brand Studio 134 Design System Linkage & Live Switcher)
import React, { useEffect, useMemo, useState } from "react";
import { listDesignSystems } from "@/api/design-systems";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import type { DesignSystemEntryDto } from "@/lib/validations/design-systems";
import type { useBrandStudioController } from "./useBrandStudioController";

type Controller = ReturnType<typeof useBrandStudioController>;

const ICON_SIZE_SM = 13;
const ICON_STROKE = 1.85;
const MAX_VISIBLE_OPTIONS = 24;
const MAX_SWATCH_DOTS = 3;
const WEIGHT_SEMIBOLD = 600;
const CATALOG_FETCH_LIMIT = 150;

function extractSwatches(item: DesignSystemEntryDto): string[] {
  const candidates = [
    item.palette.backgroundHex,
    item.palette.surfaceHex,
    item.palette.accentHex ?? item.palette.primaryHex,
  ];
  return candidates.filter((hex): hex is string => Boolean(hex)).slice(0, MAX_SWATCH_DOTS);
}

function resolveCurrentSystemLabel(controller: Controller): string {
  const manualRef = controller.referenceAppsText.trim();
  if (manualRef) return manualRef.split(",")[0].trim();
  const proposalRef = controller.proposals[0]?.inspirationRefs.find(
    (ref) => ref.trim() && ref.trim().toLowerCase() !== "spec-ssot"
  );
  return proposalRef?.trim() ?? "";
}

const BrandDesignSystemDropdown: React.FC<{
  query: string;
  items: DesignSystemEntryDto[];
  onQueryChange: (val: string) => void;
  onSelect: (item: DesignSystemEntryDto) => void;
}> = ({ query, items, onQueryChange, onSelect }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "4px" }}>
      <input
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        data-testid="brand-ds-search-input"
        placeholder={t("brandStudio.searchSystemPlaceholder", "Tìm & chọn trong 134 hệ...")}
        style={{
          height: "28px", padding: "0 8px", borderRadius: "var(--radius-xs)",
          border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)",
          color: "var(--text-primary)", fontSize: "11.5px",
        }}
      />
      <div style={{ maxHeight: "170px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "3px" }}>
        {items.map((item) => (
          <button
            key={item.slug}
            type="button"
            data-testid={`brand-ds-option-${item.slug}`}
            onClick={() => onSelect(item)}
            style={{
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px",
              padding: "5px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
              backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "11px",
              cursor: "pointer", textAlign: "left",
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: WEIGHT_SEMIBOLD }}>
              {item.title}
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
              {extractSwatches(item).map((hex, idx) => (
                <span key={`${item.slug}-${idx}`} style={{ width: "8px", height: "8px", borderRadius: "50%", backgroundColor: hex, border: "1px solid var(--border-default)" }} />
              ))}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

const BrandDesignSystemHeader: React.FC<{
  linkedLabel: string;
  isOpen: boolean;
  onToggle: () => void;
}> = ({ linkedLabel, isOpen, onToggle }) => {
  const { t } = useTranslation();
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("brandStudio.activeDesignSystemLabel", "Design System liên kết")}
        </span>
        {linkedLabel && (
          <span data-testid="brand-ds-linked-badge" style={{ fontSize: "10px", padding: "1px 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", fontWeight: WEIGHT_SEMIBOLD }}>
            {t("brandStudio.linkedFromStep2", "Đồng bộ từ Bước 2")}
          </span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span data-testid="brand-ds-current-name" style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: linkedLabel ? "var(--text-primary)" : "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {linkedLabel || t("brandStudio.noLinkedDesignSystem", "Chưa chọn hệ nào (dùng mặc định dự án)")}
        </span>
        <button type="button" data-testid="brand-ds-switch-btn" aria-expanded={isOpen} onClick={onToggle} style={{ display: "inline-flex", alignItems: "center", gap: "4px", height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: "pointer", flexShrink: 0 }}>
          <BrandIcon name="palette" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
          <span>{t("brandStudio.switchDesignSystemBtn", "Đổi Design System")}</span>
        </button>
      </div>
    </>
  );
};

export const BrandDesignSystemSelector: React.FC<{ controller: Controller }> = ({ controller }) => {
  const [items, setItems] = useState<DesignSystemEntryDto[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let active = true;
    listDesignSystems({ limit: CATALOG_FETCH_LIMIT })
      .then((res) => { if (active) setItems(res.items); })
      .catch(() => { /* offline fallback */ });
    return () => { active = false; };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? items.filter((it) => it.title.toLowerCase().includes(q) || it.slug.toLowerCase().includes(q) || it.category.toLowerCase().includes(q)) : items;
    return list.slice(0, MAX_VISIBLE_OPTIONS);
  }, [items, query]);

  const linkedLabel = resolveCurrentSystemLabel(controller);
  const handleSelectSystem = (item: DesignSystemEntryDto) => {
    controller.setReferenceAppsText(item.title);
    setIsOpen(false);
    setQuery("");
    void controller.fetchBrandProposals({ refsText: item.title });
  };

  return (
    <div data-testid="brand-design-system-selector" style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-elevated)" }}>
      <BrandDesignSystemHeader linkedLabel={linkedLabel} isOpen={isOpen} onToggle={() => setIsOpen((prev) => !prev)} />
      {isOpen && <BrandDesignSystemDropdown query={query} items={filtered} onQueryChange={setQuery} onSelect={handleSelectSystem} />}
    </div>
  );
};
