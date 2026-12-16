// @story 05.5, 17.3
// @implements Edge-Case Lens Bar Sub-Strips & Signal Derivation
import React from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import type { ProvenanceStatus } from "@/lib/validations/brand-assets";
import type { SynthesizedFlowSummary } from "@/lib/validations/flow-synthesize";
import type { WorkbenchNode } from "../store/flow-workbench-store";

const ICON_SIZE_XS = 11;
const STROKE_WIDTH = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const DISABLED_OPACITY = 0.65;
const MAX_VISIBLE_PERSONA_CHIPS = 4;

export type EdgeCaseCategoryCode = "E1" | "E2" | "E3" | "E4" | "E5" | "E6";
export const EDGE_CASE_CODES: readonly EdgeCaseCategoryCode[] = ["E1", "E2", "E3", "E4", "E5", "E6"];
export const PROVENANCE_ORDER: readonly ProvenanceStatus[] = ["CONFIRMED", "INFERRED", "MISSING"];
const FMEA_PREFIX_MAP: ReadonlyArray<[string, EdgeCaseCategoryCode]> = [
  ["fmea-empty-onboarding", "E1"], ["fmea-dirty-paste", "E2"], ["fmea-network-error", "E3"],
  ["fmea-privacy-permission", "E4"], ["fmea-concurrent-stale", "E5"], ["fmea-critical-abort", "E6"],
];
const EDGE_CASE_REGEX = /\b(E[1-6])\b/;

export interface DagPersonaChip {
  id: string;
  label: string;
  provenanceStatus?: ProvenanceStatus;
}

function parsePersonaSeed(entry: unknown, idx: number): DagPersonaChip[] {
  if (!entry || typeof entry !== "object") return [];
  const obj = Object.fromEntries(Object.entries(entry));
  const rawLabel = typeof obj.name === "string" ? obj.name : obj.label;
  if (typeof rawLabel !== "string" || !rawLabel.trim()) return [];
  const p = obj.provenance ?? obj.provenanceStatus;
  const id = typeof obj.id === "string" && obj.id ? obj.id : `persona-${idx}`;
  return [{ id, label: rawLabel.trim(), provenanceStatus: PROVENANCE_ORDER.find((s) => s === p) }];
}

function collectProvenanceCounts(
  nodes: WorkbenchNode[],
  parsed: DagPersonaChip[],
  unknownsCount: number
): Partial<Record<ProvenanceStatus, number>> | undefined {
  const prov: Record<ProvenanceStatus, number> = { CONFIRMED: 0, INFERRED: 0, MISSING: unknownsCount };
  for (const chip of parsed) {
    if (chip.provenanceStatus) prov[chip.provenanceStatus] += 1;
  }
  for (const node of nodes) {
    for (const status of PROVENANCE_ORDER) {
      if (node.note?.includes(`provenance:${status}`)) prov[status] += 1;
    }
  }
  return prov.CONFIRMED + prov.INFERRED + prov.MISSING > 0 ? prov : undefined;
}

function collectEdgeCaseCategoryCounts(
  nodes: WorkbenchNode[],
  coveredRaw: unknown[]
): Partial<Record<EdgeCaseCategoryCode, number>> | undefined {
  const eCounts: Partial<Record<EdgeCaseCategoryCode, number>> = {};
  for (const node of nodes) {
    const prefixHit = FMEA_PREFIX_MAP.find(([p]) => node.screenKey.startsWith(p))?.[1];
    const regexMatch = EDGE_CASE_REGEX.exec(`${node.screenKey} ${node.note || ""}`)?.[1];
    const hit = prefixHit ?? EDGE_CASE_CODES.find((c) => regexMatch === c);
    if (hit) eCounts[hit] = (eCounts[hit] ?? 0) + 1;
  }
  for (const raw of coveredRaw) {
    const code = EDGE_CASE_CODES.find((c) => c === raw);
    if (code) eCounts[code] = Math.max(1, eCounts[code] ?? 0);
  }
  return Object.keys(eCounts).length > 0 ? eCounts : undefined;
}

export function deriveDagLensSignals(
  nodes: WorkbenchNode[],
  summary: SynthesizedFlowSummary | null,
  overrides?: { targetPersonas?: ReadonlyArray<DagPersonaChip | string>; provenanceCounts?: Partial<Record<ProvenanceStatus, number>>; edgeCaseCategoryCounts?: Partial<Record<EdgeCaseCategoryCode, number>> }
) {
  const rec = summary ? Object.fromEntries(Object.entries(summary)) : {};
  const parsed = (Array.isArray(rec.activePersonas) ? rec.activePersonas : []).flatMap(parsePersonaSeed);
  const unknownsCount = Array.isArray(rec.surfacedUnknowns) ? rec.surfacedUnknowns.length : 0;
  const coveredRaw = Array.isArray(rec.edgeCaseClassesCovered) ? rec.edgeCaseClassesCovered : [];
  const targetPersonas = overrides?.targetPersonas?.length ? overrides.targetPersonas : (parsed.length > 0 ? parsed : undefined);
  return {
    targetPersonas,
    provenanceCounts: overrides?.provenanceCounts ?? collectProvenanceCounts(nodes, parsed, unknownsCount),
    edgeCaseCategoryCounts: overrides?.edgeCaseCategoryCounts ?? collectEdgeCaseCategoryCounts(nodes, coveredRaw),
  };
}

export function normalizePersonaChips(
  targetPersonas: ReadonlyArray<DagPersonaChip | string> | undefined,
  lastSummary: SynthesizedFlowSummary | null
): DagPersonaChip[] {
  if (targetPersonas && targetPersonas.length > 0) {
    return targetPersonas.map((item, idx) => (typeof item === "string" ? { id: `persona-${idx}`, label: item } : item));
  }
  return (lastSummary?.simulatedDimensions ?? []).map((label, idx) => ({ id: `dim-${idx}`, label, provenanceStatus: "INFERRED" }));
}

function resolveProvenanceTone(status: ProvenanceStatus) {
  if (status === "CONFIRMED") return { color: "var(--state-success)", backgroundColor: "var(--state-success-soft)", borderColor: "var(--state-success)" };
  if (status === "INFERRED") return { color: "var(--state-warning)", backgroundColor: "var(--state-warning-soft)", borderColor: "var(--state-warning)" };
  return { color: "var(--state-info)", backgroundColor: "var(--state-info-soft)", borderColor: "var(--state-info)" };
}

function resolveDetectCursor(disabled: boolean, isBusy: boolean): "not-allowed" | "wait" | "pointer" {
  if (disabled) return "not-allowed";
  if (isBusy) return "wait";
  return "pointer";
}

export const DetectEdgeCasesButton: React.FC<{ disabled: boolean; isBusy: boolean; isOpen: boolean; isCompact?: boolean; label: string; title: string; onClick: () => void }> = (p) => {
  const { t } = useTranslation();
  return (
    <button
      type="button" title={p.title} aria-label={p.label || t("flowSynthesize.detectEdgeCasesBtn", "Quét ngoại lệ")}
      data-ff-id="dag-detect-edge-cases-btn" data-testid="dag-detect-edge-cases-btn"
      aria-expanded={p.isOpen} disabled={p.disabled} onClick={p.onClick}
      style={{
        display: "inline-flex", alignItems: "center", gap: "5px", height: "24px", fontSize: p.isCompact ? "10.5px" : "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: p.isCompact ? "0 7px" : "0 9px",
        borderRadius: "var(--radius-sm)", border: p.isOpen ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
        backgroundColor: p.isOpen ? "var(--bg-selected)" : "var(--bg-workspace)", color: p.isOpen ? "var(--action-primary)" : "var(--text-primary)",
        cursor: resolveDetectCursor(p.disabled, p.isBusy), opacity: p.disabled ? DISABLED_OPACITY : 1, fontFamily: "var(--font-sans)", whiteSpace: "nowrap", flexShrink: 0,
      }}
    >
      <BrandIcon name="search" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
      <span>{p.label}</span>
    </button>
  );
};

export const EdgeCaseLensToggle: React.FC<{ checked: boolean; edgeCaseCount: number; isCompact?: boolean; label: string; title: string; breakdownSummary?: string; formatNumber: (n: number) => string; onToggle: () => void }> = (p) => (
  <button
    type="button" role="switch" aria-checked={p.checked} title={p.title} data-edge-case-breakdown={p.breakdownSummary || undefined} data-ff-id="show-edge-case-flows-toggle" data-testid="show-edge-case-flows-toggle" onClick={p.onToggle}
    style={{
      display: "inline-flex", alignItems: "center", gap: "4px", height: "24px", fontSize: p.isCompact ? "10.5px" : "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: p.isCompact ? "0 6px" : "0 8px",
      borderRadius: "var(--radius-sm)", cursor: "pointer", border: p.checked ? "1.5px dashed var(--state-warning)" : "1px solid var(--border-default)",
      backgroundColor: p.checked ? "var(--state-warning-soft)" : "var(--bg-workspace)", color: p.checked ? "var(--state-warning)" : "var(--text-secondary)",
      fontFamily: "var(--font-sans)", whiteSpace: "nowrap", flexShrink: 0,
    }}
  >
    <BrandIcon name="git-branch" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
    <span>{p.label}</span>
    <span data-testid="edge-case-branch-count" style={{ fontSize: "10px", fontFamily: "var(--font-mono)", padding: "0px 4px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)" }}>{p.formatNumber(p.edgeCaseCount)}</span>
  </button>
);

export const PersonaChipsStrip: React.FC<{ personas: DagPersonaChip[]; formatNumber: (n: number) => string; personaTitle: string }> = ({ personas, formatNumber, personaTitle }) => {
  if (personas.length === 0) return null;
  const visible = personas.slice(0, MAX_VISIBLE_PERSONA_CHIPS);
  const overflowCount = personas.length - visible.length;
  return (
    <div data-testid="dag-persona-chips" aria-label={personaTitle} style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
      {visible.map((persona) => {
        const tone = persona.provenanceStatus ? resolveProvenanceTone(persona.provenanceStatus) : null;
        return (
          <span key={persona.id} data-testid={`dag-persona-chip-${persona.id}`} data-provenance={persona.provenanceStatus} style={{ display: "inline-flex", alignItems: "center", gap: "4px", height: "22px", padding: "0 7px", borderRadius: "var(--radius-pill)", fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, whiteSpace: "nowrap", border: `1px solid ${tone ? tone.borderColor : "var(--border-default)"}`, backgroundColor: tone ? tone.backgroundColor : "var(--bg-workspace)", color: tone ? tone.color : "var(--text-primary)" }}>
            <BrandIcon name="user" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
            <span>{persona.label}</span>
          </span>
        );
      })}
      {overflowCount > 0 && <span data-testid="dag-persona-overflow" style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>{`+${formatNumber(overflowCount)}`}</span>}
    </div>
  );
};

export const ProvenanceBadgesStrip: React.FC<{ counts?: Partial<Record<ProvenanceStatus, number>>; formatNumber: (n: number) => string; labels: Record<ProvenanceStatus, string> }> = ({ counts, formatNumber, labels }) => {
  if (!counts) return null;
  const entries = PROVENANCE_ORDER.filter((status) => typeof counts[status] === "number");
  if (entries.length === 0) return null;
  return (
    <div data-testid="dag-provenance-badges" style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
      {entries.map((status) => {
        const tone = resolveProvenanceTone(status);
        return (
          <span key={status} data-testid={`dag-provenance-badge-${status}`} style={{ display: "inline-flex", alignItems: "center", gap: "3px", height: "22px", padding: "0 6px", borderRadius: "var(--radius-xs)", fontSize: "10px", fontFamily: "var(--font-mono)", fontWeight: FONT_WEIGHT_SEMIBOLD, border: `1px solid ${tone.borderColor}`, backgroundColor: tone.backgroundColor, color: tone.color, whiteSpace: "nowrap" }}>
            <span>{labels[status]}</span>
            <span>{formatNumber(counts[status] ?? 0)}</span>
          </span>
        );
      })}
    </div>
  );
};

export const EdgeCaseCategoryCountsStrip: React.FC<{ counts?: Partial<Record<EdgeCaseCategoryCode, number>>; formatNumber: (n: number) => string; ariaLabel: string }> = ({ counts, formatNumber, ariaLabel }) => {
  if (!counts) return null;
  const activeCodes = EDGE_CASE_CODES.filter((code) => (counts[code] ?? 0) > 0);
  if (activeCodes.length === 0) return null;
  return (
    <div data-testid="dag-edge-case-e1-e6-bar" aria-label={ariaLabel} style={{ display: "inline-flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
      {activeCodes.map((code) => (
        <span key={code} data-testid={`dag-edge-case-chip-${code}`} style={{ display: "inline-flex", alignItems: "center", gap: "2px", height: "22px", padding: "0 5px", borderRadius: "var(--radius-xs)", fontSize: "10px", fontFamily: "var(--font-mono)", fontWeight: FONT_WEIGHT_SEMIBOLD, border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
          <span>{code}</span>
          <strong>{formatNumber(counts[code] ?? 0)}</strong>
        </span>
      ))}
    </div>
  );
};
