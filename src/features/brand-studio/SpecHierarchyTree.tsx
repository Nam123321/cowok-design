// @implements 2-Tier Living Spec Hierarchy Tree (4 Tier-1 Universal + Tier-2 Per-Deliverable Folders w/ 4-State Clarity)
import React, { useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type { HiddenSpecDocument, HiddenSpecKey } from "../../lib/validations/cognitive-studio";
import {
  normalizeTwoTierSpecKey,
  type DeliverableCapsuleDto,
} from "../../lib/validations/deliverables";
import {
  classifyLivingSpecStatus,
  LIVING_SPEC_STATUS_META,
  TIER1_LIVING_SPECS,
  TIER2_LIVING_SPECS,
  type LivingSpecStatus,
} from "./living-spec-status";

const SEMIBOLD_WEIGHT = 600;
const ICON_HEADER_SIZE = 12;
const ICON_ITEM_SIZE = 11;
const ICON_STROKE = 1.85;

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

function rowBtnStyle(active: boolean, dimmed: boolean): React.CSSProperties {
  return {
    width: "100%",
    padding: "4px 7px",
    borderRadius: "var(--radius-xs)",
    border: active ? "1px solid var(--action-primary)" : "1px solid transparent",
    backgroundColor: active ? "var(--bg-selected)" : "transparent",
    color: active ? "var(--action-primary)" : dimmed ? "var(--text-muted)" : "var(--text-primary)",
    opacity: !active && dimmed ? 0.62 : 1,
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

function findLegacySpecDoc(
  specs: HiddenSpecDocument[],
  legacyKey: HiddenSpecKey,
  canonicalKey: string
): HiddenSpecDocument | undefined {
  return specs.find(
    (s) => s.specKey === legacyKey || normalizeTwoTierSpecKey(s.specKey).canonicalKey === canonicalKey
  );
}

const SpecStatusPill: React.FC<{ status: LivingSpecStatus; revision?: number }> = ({
  status,
  revision,
}) => {
  const { t } = useTranslation();
  const meta = LIVING_SPEC_STATUS_META[status];
  const revSuffix = revision && revision > 0 ? ` · v${revision}` : "";
  return (
    <span
      data-spec-status={status}
      style={{
        fontFamily: "var(--font-sans)",
        fontSize: "9.5px",
        fontWeight: SEMIBOLD_WEIGHT,
        padding: "1px 6px",
        borderRadius: "var(--radius-pill)",
        color: meta.color,
        backgroundColor: meta.bg,
        border: `1px solid ${meta.border}`,
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      {`${t(meta.labelKey, meta.defaultLabel)}${revSuffix}`}
    </span>
  );
};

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
      {TIER1_LIVING_SPECS.map((slot) => {
        const doc = findLegacySpecDoc(specs, slot.legacyKey, slot.canonicalKey);
        const status = classifyLivingSpecStatus(doc);
        const active = !hasTier2Selection && selectedTier1Key === (doc?.specKey ?? slot.legacyKey);
        return (
          <button
            key={slot.canonicalKey}
            type="button"
            data-testid={`spec-tree-tier1-${slot.canonicalKey}`}
            onClick={() => onSelectTier1Spec(doc?.specKey ?? slot.legacyKey)}
            style={rowBtnStyle(active, status === "missing")}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
              <BrandIcon name="file-text" size={ICON_ITEM_SIZE} strokeWidth={ICON_STROKE} color="currentColor" />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{slot.filename}</span>
            </span>
            <SpecStatusPill status={status} revision={doc?.revision} />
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
}> = ({ capsule, selectedTier2, onSelectTier2Spec }) => {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div
      data-testid={`spec-capsule-${capsule.slug}`}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "2px",
        paddingLeft: "8px",
        borderLeft: "1px solid var(--border-subtle)",
      }}
    >
      <button
        type="button"
        data-testid={`spec-capsule-toggle-${capsule.slug}`}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((v) => !v)}
        style={{
          border: "none",
          background: "transparent",
          padding: "2px 4px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
          fontSize: "10.5px",
          fontWeight: SEMIBOLD_WEIGHT,
          color: "var(--text-primary)",
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0 }}>
          <BrandIcon name={collapsed ? "chevron-right" : "chevron-down"} size={10} color="var(--text-muted)" />
          <BrandIcon name="folder-open" size={11} color="var(--action-primary)" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {capsule.title || capsule.slug}
          </span>
        </span>
        <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>
          {capsule.kind}
        </span>
      </button>
      {!collapsed &&
        TIER2_LIVING_SPECS.filter((slot) => slot.requiredForKinds.includes(capsule.kind)).map((slot) => {
          const active =
            selectedTier2?.capsuleId === capsule.id &&
            normalizeTwoTierSpecKey(selectedTier2.specKey).canonicalKey === slot.canonicalKey;
          return (
            <button
              key={`${capsule.id}-${slot.canonicalKey}`}
              type="button"
              data-testid={`spec-tree-tier2-${capsule.slug}-${slot.canonicalKey}`}
              onClick={() => onSelectTier2Spec(capsule.id, slot.canonicalKey)}
              style={rowBtnStyle(active, false)}
            >
              <span>{slot.filename}</span>
            </button>
          );
        })}
    </div>
  );
};

const Tier2CapsuleGroups: React.FC<{
  capsules: DeliverableCapsuleDto[];
  selectedTier2?: { capsuleId: string; specKey: string } | null;
  onSelectTier2Spec: (capsuleId: string, specKey: string) => void;
}> = ({ capsules, selectedTier2, onSelectTier2Spec }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingLeft: "4px" }}>
    {capsules.map((cap) => (
      <CapsuleSpecList
        key={cap.id}
        capsule={cap}
        selectedTier2={selectedTier2}
        onSelectTier2Spec={onSelectTier2Spec}
      />
    ))}
  </div>
);

const LegacyTier2Group: React.FC<{
  specs: HiddenSpecDocument[];
  selectedTier1Key: HiddenSpecKey;
  hasTier2Selection: boolean;
  onSelectTier1Spec: (specKey: HiddenSpecKey) => void;
}> = ({ specs, selectedTier1Key, hasTier2Selection, onSelectTier1Spec }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="spec-tier-2-legacy" style={{ display: "flex", flexDirection: "column", gap: "2px", paddingLeft: "6px" }}>
      <div style={{ fontSize: "10px", color: "var(--text-muted)", padding: "1px 4px" }}>
        {t("specs.tier2.legacyFallbackLabel", "Đặc tả ấn phẩm mặc định")}
      </div>
      {TIER2_LIVING_SPECS.map((slot) => {
        const doc = findLegacySpecDoc(specs, slot.legacyKey, slot.canonicalKey);
        const status = classifyLivingSpecStatus(doc);
        const active = !hasTier2Selection && selectedTier1Key === (doc?.specKey ?? slot.legacyKey);
        return (
          <button
            key={slot.canonicalKey}
            type="button"
            data-testid={`spec-tree-legacy-${slot.canonicalKey}`}
            onClick={() => onSelectTier1Spec(doc?.specKey ?? slot.legacyKey)}
            style={rowBtnStyle(active, status === "missing")}
          >
            <span>{slot.filename}</span>
            <SpecStatusPill status={status} revision={doc?.revision} />
          </button>
        );
      })}
    </div>
  );
};

export const SpecHierarchyTree: React.FC<SpecHierarchyTreeProps> = ({
  specs,
  capsules,
  selectedTier1Key,
  selectedTier2,
  onSelectTier1Spec,
  onSelectTier2Spec,
}) => {
  const { t } = useTranslation();
  const hasTier2Selection = Boolean(selectedTier2);
  return (
    <div data-testid="spec-hierarchy-tree" style={TREE_WRAP_STYLE}>
      <Tier1SpecGroup
        specs={specs}
        selectedTier1Key={selectedTier1Key}
        hasTier2Selection={hasTier2Selection}
        onSelectTier1Spec={onSelectTier1Spec}
      />
      <section data-testid="spec-tier-2-group" style={{ display: "flex", flexDirection: "column", gap: "5px", borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
        <div style={HEADING_ROW_STYLE}>
          <BrandIcon name="layers" size={ICON_HEADER_SIZE} strokeWidth={ICON_STROKE} color="var(--action-primary)" />
          <span>{t("specs.tier2.heading", "Ấn phẩm — Tầng 2")}</span>
        </div>
        {capsules.length > 0 ? (
          <Tier2CapsuleGroups capsules={capsules} selectedTier2={selectedTier2} onSelectTier2Spec={onSelectTier2Spec} />
        ) : (
          <LegacyTier2Group
            specs={specs}
            selectedTier1Key={selectedTier1Key}
            hasTier2Selection={hasTier2Selection}
            onSelectTier1Spec={onSelectTier1Spec}
          />
        )}
      </section>
    </div>
  );
};
