// @story 17.11
// @implements AC-03, AC-08 (Brand Studio Shared Design System Library Picker — Unified w/ Stage-2 Explorer)
import React, { useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import type { DesignSystemEntryDto } from "@/lib/validations/design-systems";
import {
  DesignSystemCardItem,
  DesignSystemFilterHeader,
  DesignSystemPagination,
} from "../flow/components/DesignSystemExplorer";
import { useDesignSystemCatalogLoader } from "../flow/components/useDesignSystemExplorer";
import type { useBrandStudioController } from "./useBrandStudioController";

type Controller = ReturnType<typeof useBrandStudioController>;

const ICON_SIZE_SM = 13;
const ICON_STROKE = 1.85;
const WEIGHT_SEMIBOLD = 600;
const LIST_MAX_HEIGHT_PX = 240;

function resolveCurrentSystemLabel(controller: Controller): string {
  const manualRef = controller.referenceAppsText.trim();
  if (manualRef) return manualRef.split(",")[0].trim();
  const proposalRef = controller.proposals[0]?.inspirationRefs.find(
    (ref) => ref.trim() && ref.trim().toLowerCase() !== "spec-ssot"
  );
  return proposalRef?.trim() ?? "";
}

const BrandDesignSystemPickerPanel: React.FC<{
  linkedLabel: string;
  onSelect: (item: DesignSystemEntryDto) => void;
}> = ({ linkedLabel, onSelect }) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [offset, setOffset] = useState(0);
  const { displayedItems, totalCount, loadError } = useDesignSystemCatalogLoader({
    query,
    category,
    platform,
    offset,
  });
  const linkedLower = linkedLabel.toLowerCase();

  return (
    <div
      data-testid="brand-ds-picker-panel"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "7px",
        marginTop: "2px",
        padding: "8px",
        borderRadius: "var(--radius-xs)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-canvas)",
      }}
    >
      <DesignSystemFilterHeader
        query={query}
        category={category}
        platform={platform}
        totalCount={totalCount}
        loadError={loadError}
        searchTestId="brand-ds-search-input"
        onChangeQuery={(nextQ) => { setQuery(nextQ); setOffset(0); }}
        onChangeCategory={(nextCat) => { setCategory(nextCat); setOffset(0); }}
        onChangePlatform={(nextPlat) => { setPlatform(nextPlat); setOffset(0); }}
      />
      <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: `${LIST_MAX_HEIGHT_PX}px`, overflowY: "auto" }}>
        {displayedItems.length === 0 ? (
          <div style={{ fontSize: "10.5px", color: "var(--text-muted)", padding: "6px 2px" }}>
            {t("designSystems.emptySearch", "Không tìm thấy hệ thiết kế phù hợp.")}
          </div>
        ) : (
          displayedItems.map((entry) => {
            const isSelected = Boolean(linkedLower) && (entry.title.toLowerCase() === linkedLower || entry.slug.toLowerCase() === linkedLower);
            return (
              <DesignSystemCardItem
                key={entry.slug}
                entry={entry}
                isSelected={isSelected}
                isApplied={isSelected}
                testId={`brand-ds-option-${entry.slug}`}
                onSelect={onSelect}
              />
            );
          })
        )}
      </div>
      <DesignSystemPagination offset={offset} totalCount={totalCount} onChangeOffset={setOffset} />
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
  const [isOpen, setIsOpen] = useState(false);
  const linkedLabel = resolveCurrentSystemLabel(controller);

  const handleSelectSystem = (item: DesignSystemEntryDto) => {
    setIsOpen(false);
    controller.selectDesignSystem(item.title, item.themeModes);
  };

  return (
    <div data-testid="brand-design-system-selector" style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-elevated)" }}>
      <BrandDesignSystemHeader linkedLabel={linkedLabel} isOpen={isOpen} onToggle={() => setIsOpen((prev) => !prev)} />
      {isOpen && <BrandDesignSystemPickerPanel linkedLabel={linkedLabel} onSelect={handleSelectSystem} />}
    </div>
  );
};
