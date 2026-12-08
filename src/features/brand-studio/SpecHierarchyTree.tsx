// @implements 2-Tier Living Spec Hierarchy Tree (4 Tier-1 Universal + Tier-2 Per-Deliverable Capsules w/ 01..09 Legacy Fallback)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type { HiddenSpecDocument, HiddenSpecKey } from "../../lib/validations/cognitive-studio";
import {
  normalizeTwoTierSpecKey,
  type DeliverableCapsuleDto,
  type DeliverableKind,
} from "../../lib/validations/deliverables";

const SEMIBOLD_WEIGHT = 600;
const ICON_HEADER_SIZE = 12;
const ICON_ITEM_SIZE = 11;
const ICON_STROKE = 1.85;

const TIER1_SLOTS: ReadonlyArray<{ canonicalKey: string; legacyKey: HiddenSpecKey; filename: string }> = [
  { canonicalKey: "PROJECT_CONTEXT", legacyKey: "01_PRODUCT_BRIEF", filename: "PROJECT_CONTEXT.md" },
  { canonicalKey: "BRAND_IDENTITY", legacyKey: "02_BRAND_IDENTITY", filename: "BRAND_IDENTITY.md" },
  { canonicalKey: "DESIGN_TOKENS", legacyKey: "04_DESIGN_TOKENS", filename: "DESIGN_TOKENS.md" },
  { canonicalKey: "PATTERN_LIBRARY", legacyKey: "07_COMPONENT_REGISTRY", filename: "PATTERN_LIBRARY.md" },
];

const TIER2_SLOTS: ReadonlyArray<{ canonicalKey: string; legacyKey: HiddenSpecKey; filename: string; requiredForKinds: ReadonlyArray<DeliverableKind> }> = [
  { canonicalKey: "BLUEPRINT", legacyKey: "03_UX_FLOW", filename: "BLUEPRINT.md", requiredForKinds: ["app", "website", "deck"] },
  { canonicalKey: "SURFACE_SPECS", legacyKey: "05_SCREEN_SPECS", filename: "SURFACE_SPECS.md", requiredForKinds: ["app", "website", "deck"] },
  { canonicalKey: "DATA_CONTRACT", legacyKey: "06_DATA_CONTRACT", filename: "DATA_CONTRACT.md", requiredForKinds: ["app"] },
  { canonicalKey: "CRAFT_AND_INTERACTION", legacyKey: "08_INTERACTION_STATES", filename: "CRAFT_AND_INTERACTION.md", requiredForKinds: ["app", "website", "deck"] },
  { canonicalKey: "QA_AND_BINDING", legacyKey: "09_QA_ACCEPTANCE", filename: "QA_AND_BINDING.md", requiredForKinds: ["app", "website", "deck"] },
];

const KIND_GROUPS: ReadonlyArray<{ kind: DeliverableKind; testId: string; labelKey: string; defaultLabel: string; icon: string }> = [
  { kind: "app", testId: "spec-tier-2-apps", labelKey: "specs.tier2.groupApps", defaultLabel: "Apps", icon: "workflow" },
  { kind: "website", testId: "spec-tier-2-websites", labelKey: "specs.tier2.groupWebsites", defaultLabel: "Websites", icon: "globe" },
  { kind: "deck", testId: "spec-tier-2-decks", labelKey: "specs.tier2.groupPresentations", defaultLabel: "Presentations", icon: "layers" },
];

export interface SpecHierarchyTreeProps {
  specs: HiddenSpecDocument[];
  capsules: DeliverableCapsuleDto[];
  selectedTier1Key: HiddenSpecKey;
  selectedTier2?: { capsuleId: string; specKey: string } | null;
  onSelectTier1Spec: (specKey: HiddenSpecKey) => void;
  onSelectTier2Spec: (capsuleId: string, specKey: string) => void;
}

const TREE_WRAP_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  padding: "8px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-elevated)",
};

const HEADING_ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "5px",
  fontSize: "11px",
  fontWeight: SEMIBOLD_WEIGHT,
  color: "var(--text-primary)",
  padding: "2px 4px",
};

function rowBtnStyle(active: boolean): React.CSSProperties {
  return {
    width: "100%",
    padding: "4px 7px",
    borderRadius: "var(--radius-xs)",
    border: active ? "1px solid var(--action-primary)" : "1px solid transparent",
    backgroundColor: active ? "var(--bg-selected)" : "transparent",
    color: active ? "var(--action-primary)" : "var(--text-primary)",
    fontSize: "11px",
    fontFamily: "var(--font-mono)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "6px",
    cursor: "pointer",
    textAlign: "left",
  };
}

function findLegacySpecDoc(specs: HiddenSpecDocument[], legacyKey: HiddenSpecKey, canonicalKey: string): HiddenSpecDocument | undefined {
  return specs.find((s) => s.specKey === legacyKey || normalizeTwoTierSpecKey(s.specKey).canonicalKey === canonicalKey);
}

const Tier1SpecGroup: React.FC<{
  specs: HiddenSpecDocument[];
  selectedTier1Key: HiddenSpecKey;
  hasTier2Selection: boolean;
  onSelectTier1Spec: (specKey: HiddenSpecKey) => void;
}> = ({ specs, selectedTier1Key, hasTier2Selection, onSelectTier1Spec }) => {
  const { t } = useTranslation();
  return (
    <section data-testid="spec-tier-1-group" style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
      <div style={HEADING_ROW_STYLE}>
        <BrandIcon name="folder-open" size={ICON_HEADER_SIZE} strokeWidth={ICON_STROKE} color="var(--action-primary)" />
        <span>{t("specs.tier1.heading", "Nền tảng Dự án — Tầng 1 (4 file)")}</span>
      </div>
      {TIER1_SLOTS.map((slot) => {
        const doc = findLegacySpecDoc(specs, slot.legacyKey, slot.canonicalKey);
        const active = !hasTier2Selection && selectedTier1Key === (doc?.specKey ?? slot.legacyKey);
        return (
          <button key={slot.canonicalKey} type="button" data-testid={`spec-tree-tier1-${slot.canonicalKey}`} onClick={() => onSelectTier1Spec(doc?.specKey ?? slot.legacyKey)} style={rowBtnStyle(active)}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
              <BrandIcon name="file-text" size={ICON_ITEM_SIZE} strokeWidth={ICON_STROKE} color="currentColor" />
              <span>{slot.filename}</span>
            </span>
            {doc && <span style={{ fontSize: "9.5px", color: "var(--text-muted)" }}>{`v${doc.revision}`}</span>}
          </button>
        );
      })}
    </section>
  );
};

const CapsuleSpecList: React.FC<{
  capsule: DeliverableCapsuleDto;
  selectedTier2?: { capsuleId: string; specKey: string } | null;
  onSelectTier2Spec: (capsuleId: string, specKey: string) => void;
}> = ({ capsule, selectedTier2, onSelectTier2Spec }) => (
  <div data-testid={`spec-capsule-${capsule.slug}`} style={{ display: "flex", flexDirection: "column", gap: "2px", paddingLeft: "10px", borderLeft: "1px solid var(--border-subtle)" }}>
    <div style={{ fontSize: "10.5px", fontWeight: SEMIBOLD_WEIGHT, color: "var(--text-primary)", padding: "1px 4px" }}>{capsule.title || capsule.slug}</div>
    {TIER2_SLOTS.filter((slot) => slot.requiredForKinds.includes(capsule.kind)).map((slot) => {
      const active = selectedTier2?.capsuleId === capsule.id && normalizeTwoTierSpecKey(selectedTier2.specKey).canonicalKey === slot.canonicalKey;
      return (
        <button key={`${capsule.id}-${slot.canonicalKey}`} type="button" data-testid={`spec-tree-tier2-${capsule.slug}-${slot.canonicalKey}`} onClick={() => onSelectTier2Spec(capsule.id, slot.canonicalKey)} style={rowBtnStyle(active)}>
          <span>{slot.filename}</span>
        </button>
      );
    })}
  </div>
);

const Tier2CapsuleGroups: React.FC<{
  capsules: DeliverableCapsuleDto[];
  selectedTier2?: { capsuleId: string; specKey: string } | null;
  onSelectTier2Spec: (capsuleId: string, specKey: string) => void;
}> = ({ capsules, selectedTier2, onSelectTier2Spec }) => {
  const { t } = useTranslation();
  return (
    <>
      {KIND_GROUPS.map((group) => {
        const items = capsules.filter((c) => c.kind === group.kind);
        if (items.length === 0) return null;
        return (
          <div key={group.kind} data-testid={group.testId} style={{ display: "flex", flexDirection: "column", gap: "4px", paddingLeft: "6px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10.5px", fontWeight: SEMIBOLD_WEIGHT, color: "var(--text-secondary)" }}>
              <BrandIcon name={group.icon} size={ICON_ITEM_SIZE} strokeWidth={ICON_STROKE} color="currentColor" />
              <span>{t(group.labelKey, group.defaultLabel)}</span>
            </div>
            {items.map((cap) => (
              <CapsuleSpecList key={cap.id} capsule={cap} selectedTier2={selectedTier2} onSelectTier2Spec={onSelectTier2Spec} />
            ))}
          </div>
        );
      })}
    </>
  );
};

const LegacyTier2Group: React.FC<{
  specs: HiddenSpecDocument[];
  selectedTier1Key: HiddenSpecKey;
  hasTier2Selection: boolean;
  onSelectTier1Spec: (specKey: HiddenSpecKey) => void;
}> = ({ specs, selectedTier1Key, hasTier2Selection, onSelectTier1Spec }) => {
  const { t } = useTranslation();
  const entries = TIER2_SLOTS.map((slot) => ({ slot, doc: findLegacySpecDoc(specs, slot.legacyKey, slot.canonicalKey) })).filter((entry) => Boolean(entry.doc));
  return (
    <div data-testid="spec-tier-2-legacy" style={{ display: "flex", flexDirection: "column", gap: "2px", paddingLeft: "6px" }}>
      <div style={{ fontSize: "10px", color: "var(--text-muted)", padding: "1px 4px" }}>{t("specs.tier2.legacyFallbackLabel", "Legacy 01..09 Deliverable Specs")}</div>
      {entries.map(({ slot, doc }) => {
        const active = !hasTier2Selection && selectedTier1Key === (doc?.specKey ?? slot.legacyKey);
        return (
          <button key={slot.canonicalKey} type="button" data-testid={`spec-tree-legacy-${slot.canonicalKey}`} onClick={() => onSelectTier1Spec(doc?.specKey ?? slot.legacyKey)} style={rowBtnStyle(active)}>
            <span>{`${slot.filename} (${slot.legacyKey})`}</span>
            {doc && <span style={{ fontSize: "9.5px", color: "var(--text-muted)" }}>{`v${doc.revision}`}</span>}
          </button>
        );
      })}
    </div>
  );
};

export const SpecHierarchyTree: React.FC<SpecHierarchyTreeProps> = ({ specs, capsules, selectedTier1Key, selectedTier2, onSelectTier1Spec, onSelectTier2Spec }) => {
  const { t } = useTranslation();
  const hasTier2Selection = Boolean(selectedTier2);
  return (
    <div data-testid="spec-hierarchy-tree" style={TREE_WRAP_STYLE}>
      <Tier1SpecGroup specs={specs} selectedTier1Key={selectedTier1Key} hasTier2Selection={hasTier2Selection} onSelectTier1Spec={onSelectTier1Spec} />
      <section data-testid="spec-tier-2-group" style={{ display: "flex", flexDirection: "column", gap: "5px", borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
        <div style={HEADING_ROW_STYLE}>
          <BrandIcon name="layers" size={ICON_HEADER_SIZE} strokeWidth={ICON_STROKE} color="var(--action-primary)" />
          <span>{t("specs.tier2.heading", "Ấn phẩm — Tầng 2")}</span>
        </div>
        {capsules.length > 0 ? (
          <Tier2CapsuleGroups capsules={capsules} selectedTier2={selectedTier2} onSelectTier2Spec={onSelectTier2Spec} />
        ) : (
          <LegacyTier2Group specs={specs} selectedTier1Key={selectedTier1Key} hasTier2Selection={hasTier2Selection} onSelectTier1Spec={onSelectTier1Spec} />
        )}
      </section>
    </div>
  );
};
