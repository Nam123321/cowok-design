// @story 05.5, 17.3
// @implements AC-01, AC-02, AC-03 ([Show Edge-Case Flows] Lens Bar, Persona Chips, Provenance Badges & E1..E6 Branch Counts)
import React, { useEffect, useRef, useState } from "react";
import { apiFlowSynthesize } from "@/api/flow-synthesize";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useFormatter } from "@/hooks/useFormatter";
import { useTranslation } from "@/hooks/useTranslation";
import type { ProvenanceStatus } from "@/lib/validations/brand-assets";
import type {
  SynthesizedFlowPlan,
  SynthesizedFlowSummary,
} from "@/lib/validations/flow-synthesize";
import type { WorkbenchNode } from "../store/flow-workbench-store";

const MAX_DEFAULT_HAPPY_PATH_CLUSTERS = 8;
const ICON_SIZE_XS = 11;
const STROKE_WIDTH = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const LENS_BAR_Z_INDEX = 20;
const DISABLED_OPACITY = 0.65;
const MAX_VISIBLE_PERSONA_CHIPS = 4;

export type EdgeCaseCategoryCode = "E1" | "E2" | "E3" | "E4" | "E5" | "E6";
const EDGE_CASE_CODES: readonly EdgeCaseCategoryCode[] = ["E1", "E2", "E3", "E4", "E5", "E6"];
const PROVENANCE_ORDER: readonly ProvenanceStatus[] = ["CONFIRMED", "INFERRED", "MISSING"];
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

export function deriveDagLensSignals(
  nodes: WorkbenchNode[],
  summary: SynthesizedFlowSummary | null,
  overrides?: { targetPersonas?: ReadonlyArray<DagPersonaChip | string>; provenanceCounts?: Partial<Record<ProvenanceStatus, number>>; edgeCaseCategoryCounts?: Partial<Record<EdgeCaseCategoryCode, number>> }
) {
  const rec = summary ? Object.fromEntries(Object.entries(summary)) : {};
  const parsed = (Array.isArray(rec.activePersonas) ? rec.activePersonas : []).flatMap(parsePersonaSeed);
  const prov: Record<ProvenanceStatus, number> = { CONFIRMED: 0, INFERRED: 0, MISSING: Array.isArray(rec.surfacedUnknowns) ? rec.surfacedUnknowns.length : 0 };
  parsed.forEach((c) => { if (c.provenanceStatus) prov[c.provenanceStatus] += 1; });
  nodes.forEach((n) => PROVENANCE_ORDER.forEach((s) => { if (n.note?.includes(`provenance:${s}`)) prov[s] += 1; }));
  const eCounts: Partial<Record<EdgeCaseCategoryCode, number>> = {};
  nodes.forEach((n) => {
    const hit = FMEA_PREFIX_MAP.find(([p]) => n.screenKey.startsWith(p))?.[1] ?? EDGE_CASE_CODES.find((c) => EDGE_CASE_REGEX.exec(`${n.screenKey} ${n.note || ""}`)?.[1] === c);
    if (hit) eCounts[hit] = (eCounts[hit] ?? 0) + 1;
  });
  (Array.isArray(rec.edgeCaseClassesCovered) ? rec.edgeCaseClassesCovered : []).forEach((raw) => {
    const code = EDGE_CASE_CODES.find((c) => c === raw);
    if (code) eCounts[code] = Math.max(1, eCounts[code] ?? 0);
  });
  const fallbackPersonas = parsed.length > 0 ? parsed : undefined;
  const targetPersonas = overrides?.targetPersonas?.length ? overrides.targetPersonas : fallbackPersonas;
  const hasProv = prov.CONFIRMED + prov.INFERRED + prov.MISSING > 0;
  return {
    targetPersonas,
    provenanceCounts: overrides?.provenanceCounts ?? (hasProv ? prov : undefined),
    edgeCaseCategoryCounts: overrides?.edgeCaseCategoryCounts ?? (Object.keys(eCounts).length > 0 ? eCounts : undefined),
  };
}

export interface DagEdgeCaseLensBarProps {
  projectId?: string;
  nodes: WorkbenchNode[];
  showEdgeCaseFlows: boolean;
  onToggleEdgeCaseFlows: (next: boolean) => void;
  primaryClusterCount: number;
  edgeCaseBranchCount: number;
  lastSummary: SynthesizedFlowSummary | null;
  onSynthesized: (plan: SynthesizedFlowPlan) => void;
  isReadOnly?: boolean;
  targetPersonas?: ReadonlyArray<DagPersonaChip | string>;
  provenanceCounts?: Partial<Record<ProvenanceStatus, number>>;
  edgeCaseCategoryCounts?: Partial<Record<EdgeCaseCategoryCode, number>>;
}

function buildSynthesizePayload(projectId: string, nodes: WorkbenchNode[], fallbackBrief: string) {
  const screens = nodes
    .filter((n) => !n.screenKey.startsWith("fmea-"))
    .map((n) => ({
      screenKey: n.screenKey,
      title: n.title,
      routePath: n.routePath || "/",
    }));
  const briefSummary =
    screens.length > 0
      ? `3-tier flow synthesis for ${screens.map((s) => s.title).join(", ")}`
      : fallbackBrief;
  return {
    projectId,
    briefSummary,
    maxDefaultClusterNodes: MAX_DEFAULT_HAPPY_PATH_CLUSTERS,
    includeFmeaBranches: true,
    screens,
  };
}

function normalizePersonaChips(
  targetPersonas: DagEdgeCaseLensBarProps["targetPersonas"],
  lastSummary: SynthesizedFlowSummary | null
): DagPersonaChip[] {
  if (targetPersonas && targetPersonas.length > 0) {
    return targetPersonas.map((item, idx) =>
      typeof item === "string" ? { id: `persona-${idx}`, label: item } : item
    );
  }
  const dims = lastSummary?.simulatedDimensions ?? [];
  return dims.map((label, idx) => ({ id: `dim-${idx}`, label, provenanceStatus: "INFERRED" }));
}

function resolveProvenanceTone(status: ProvenanceStatus): {
  color: string;
  backgroundColor: string;
  borderColor: string;
} {
  if (status === "CONFIRMED") {
    return { color: "var(--state-success)", backgroundColor: "var(--state-success-soft)", borderColor: "var(--state-success)" };
  }
  if (status === "INFERRED") {
    return { color: "var(--state-warning)", backgroundColor: "var(--state-warning-soft)", borderColor: "var(--state-warning)" };
  }
  return { color: "var(--state-info)", backgroundColor: "var(--state-info-soft)", borderColor: "var(--state-info)" };
}

const ClusterBadge: React.FC<{
  primaryCount: number;
  formatNumber: (n: number) => string;
  label: string;
}> = ({ primaryCount, formatNumber, label }) => {
  const ratio = `${formatNumber(primaryCount)}/${formatNumber(MAX_DEFAULT_HAPPY_PATH_CLUSTERS)}`;
  return (
    <span
      data-ff-id="dag-happy-path-cluster"
      data-testid="dag-happy-path-cluster"
      title={`${label}: ${ratio}`}
      aria-label={`${label}: ${ratio}`}
      style={{
        display: "inline-flex", alignItems: "center", gap: "4px", height: "24px",
        fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: "0 7px",
        borderRadius: "var(--radius-sm)", backgroundColor: "var(--bg-workspace)",
        color: "var(--text-primary)", border: "1px solid var(--border-default)",
        fontFamily: "var(--font-mono)", whiteSpace: "nowrap", flexShrink: 0,
      }}
    >
      <BrandIcon name="layers" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
      <span>{ratio}</span>
    </span>
  );
};

const EdgeCaseLensToggle: React.FC<{
  checked: boolean;
  edgeCaseCount: number;
  label: string;
  title: string;
  formatNumber: (n: number) => string;
  onToggle: () => void;
}> = ({ checked, edgeCaseCount, label, title, formatNumber, onToggle }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    title={title}
    data-ff-id="show-edge-case-flows-toggle"
    data-testid="show-edge-case-flows-toggle"
    onClick={onToggle}
    style={{
      display: "inline-flex", alignItems: "center", gap: "5px", height: "24px",
      fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: "0 8px",
      borderRadius: "var(--radius-sm)", cursor: "pointer",
      border: checked ? "1.5px dashed var(--state-warning)" : "1px solid var(--border-default)",
      backgroundColor: checked ? "var(--state-warning-soft)" : "var(--bg-workspace)",
      color: checked ? "var(--state-warning)" : "var(--text-secondary)",
      fontFamily: "var(--font-sans)", whiteSpace: "nowrap", flexShrink: 0,
    }}
  >
    <BrandIcon name="git-branch" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
    <span>{label}</span>
    <span
      data-testid="edge-case-branch-count"
      style={{
        fontSize: "10px", fontFamily: "var(--font-mono)", padding: "0px 4px",
        borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)",
      }}
    >
      {formatNumber(edgeCaseCount)}
    </span>
  </button>
);

const PersonaChipsStrip: React.FC<{
  personas: DagPersonaChip[];
  formatNumber: (n: number) => string;
  personaTitle: string;
}> = ({ personas, formatNumber, personaTitle }) => {
  if (personas.length === 0) return null;
  const visible = personas.slice(0, MAX_VISIBLE_PERSONA_CHIPS);
  const overflowCount = personas.length - visible.length;

  return (
    <div data-testid="dag-persona-chips" aria-label={personaTitle} style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
      {visible.map((persona) => {
        const tone = persona.provenanceStatus ? resolveProvenanceTone(persona.provenanceStatus) : null;
        return (
          <span
            key={persona.id}
            data-testid={`dag-persona-chip-${persona.id}`}
            data-provenance={persona.provenanceStatus}
            style={{
              display: "inline-flex", alignItems: "center", gap: "4px", height: "22px",
              padding: "0 7px", borderRadius: "var(--radius-pill)", fontSize: "10.5px",
              fontWeight: FONT_WEIGHT_SEMIBOLD, whiteSpace: "nowrap",
              border: `1px solid ${tone ? tone.borderColor : "var(--border-default)"}`,
              backgroundColor: tone ? tone.backgroundColor : "var(--bg-workspace)",
              color: tone ? tone.color : "var(--text-primary)",
            }}
          >
            <BrandIcon name="user" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
            <span>{persona.label}</span>
          </span>
        );
      })}
      {overflowCount > 0 && (
        <span data-testid="dag-persona-overflow" style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>
          {`+${formatNumber(overflowCount)}`}
        </span>
      )}
    </div>
  );
};

const ProvenanceBadgesStrip: React.FC<{
  counts?: Partial<Record<ProvenanceStatus, number>>;
  formatNumber: (n: number) => string;
  labels: Record<ProvenanceStatus, string>;
}> = ({ counts, formatNumber, labels }) => {
  if (!counts) return null;
  const entries = PROVENANCE_ORDER.filter((status) => typeof counts[status] === "number");
  if (entries.length === 0) return null;

  return (
    <div data-testid="dag-provenance-badges" style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
      {entries.map((status) => {
        const tone = resolveProvenanceTone(status);
        const value = counts[status] ?? 0;
        return (
          <span
            key={status}
            data-testid={`dag-provenance-badge-${status}`}
            style={{
              display: "inline-flex", alignItems: "center", gap: "3px", height: "22px",
              padding: "0 6px", borderRadius: "var(--radius-xs)", fontSize: "10px",
              fontFamily: "var(--font-mono)", fontWeight: FONT_WEIGHT_SEMIBOLD,
              border: `1px solid ${tone.borderColor}`, backgroundColor: tone.backgroundColor, color: tone.color,
              whiteSpace: "nowrap",
            }}
          >
            <span>{labels[status]}</span>
            <span>{formatNumber(value)}</span>
          </span>
        );
      })}
    </div>
  );
};

const EdgeCaseCategoryCountsStrip: React.FC<{
  counts?: Partial<Record<EdgeCaseCategoryCode, number>>;
  formatNumber: (n: number) => string;
  ariaLabel: string;
}> = ({ counts, formatNumber, ariaLabel }) => {
  if (!counts) return null;
  const activeCodes = EDGE_CASE_CODES.filter((code) => (counts[code] ?? 0) > 0);
  if (activeCodes.length === 0) return null;

  return (
    <div data-testid="dag-edge-case-e1-e6-bar" aria-label={ariaLabel} style={{ display: "inline-flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
      {activeCodes.map((code) => (
        <span
          key={code}
          data-testid={`dag-edge-case-chip-${code}`}
          style={{
            display: "inline-flex", alignItems: "center", gap: "2px", height: "22px",
            padding: "0 5px", borderRadius: "var(--radius-xs)", fontSize: "10px",
            fontFamily: "var(--font-mono)", fontWeight: FONT_WEIGHT_SEMIBOLD,
            border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)",
            color: "var(--text-secondary)", whiteSpace: "nowrap",
          }}
        >
          <span>{code}</span>
          <strong>{formatNumber(counts[code] ?? 0)}</strong>
        </span>
      ))}
    </div>
  );
};

const SynthesizeActionButton: React.FC<{
  disabled: boolean;
  label: string;
  title: string;
  onClick: () => void;
}> = ({ disabled, label, title, onClick }) => (
  <button
    type="button"
    title={title}
    data-ff-id="synthesize-3tier-flow-btn"
    data-testid="synthesize-3tier-flow-btn"
    disabled={disabled}
    onClick={onClick}
    style={{
      display: "inline-flex", alignItems: "center", gap: "5px", height: "24px",
      fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, padding: "0 9px",
      borderRadius: "var(--radius-sm)", border: "1px solid var(--action-primary)",
      backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)",
      cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? DISABLED_OPACITY : 1,
      fontFamily: "var(--font-sans)", whiteSpace: "nowrap", flexShrink: 0,
    }}
  >
    <BrandIcon name="sparkles" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
    <span>{label}</span>
  </button>
);

const VerdictShieldBadge: React.FC<{
  summary: SynthesizedFlowSummary;
  formatNumber: (n: number) => string;
  substatesLabel: string;
}> = ({ summary, formatNumber, substatesLabel }) => {
  const pct = `${formatNumber(summary.substateCoveragePercent)}%`;
  const fullTitle = `${summary.decisionKind} · ${pct} ${substatesLabel}`;
  return (
    <span
      data-testid="dag-verdict-shield-badge"
      title={fullTitle}
      aria-label={fullTitle}
      style={{
        display: "inline-flex", alignItems: "center", gap: "4px", height: "24px",
        fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-secondary)",
        padding: "0 6px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-workspace)",
        border: "1px solid var(--border-default)", whiteSpace: "nowrap", flexShrink: 0,
      }}
    >
      <BrandIcon name="shield" size={ICON_SIZE_XS} strokeWidth={STROKE_WIDTH} color="currentColor" />
      <span>{`${summary.decisionKind} · ${pct}`}</span>
    </span>
  );
};

const LENS_BAR_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "12px",
  left: "12px",
  maxWidth: "calc(100% - 64px)",
  minHeight: "34px",
  boxSizing: "border-box",
  zIndex: LENS_BAR_Z_INDEX,
  display: "inline-flex",
  flexDirection: "row",
  flexWrap: "nowrap",
  alignItems: "center",
  gap: "6px",
  padding: "4px 6px",
  overflowX: "auto",
  borderRadius: "var(--radius-md)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-sm)",
  pointerEvents: "auto",
};

interface SynthesizeActionParams {
  projectId: string;
  nodes: WorkbenchNode[];
  isReadOnly: boolean;
  defaultBrief: string;
  genericError: string;
  onSynthesized: (plan: SynthesizedFlowPlan) => void;
}

interface SynthesizeGuardRefs {
  activeProjectRef: React.MutableRefObject<string>;
  reqSeqRef: React.MutableRefObject<number>;
  abortRef: React.MutableRefObject<AbortController | null>;
}

function isRequestStillCurrent(
  refs: SynthesizeGuardRefs,
  seq: number,
  targetProject: string,
  signal: AbortSignal
): boolean {
  return (
    seq === refs.reqSeqRef.current &&
    refs.activeProjectRef.current === targetProject &&
    !signal.aborted
  );
}

function useFlowSynthesizeAction(params: SynthesizeActionParams) {
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const refs: SynthesizeGuardRefs = {
    activeProjectRef: useRef(params.projectId),
    reqSeqRef: useRef(0),
    abortRef: useRef<AbortController | null>(null),
  };

  useEffect(() => {
    refs.activeProjectRef.current = params.projectId;
    refs.reqSeqRef.current += 1;
    refs.abortRef.current?.abort();
    refs.abortRef.current = null;
    setIsSynthesizing(false);
    setErrorMessage(null);
    return () => {
      refs.abortRef.current?.abort();
      refs.abortRef.current = null;
    };
  }, [params.projectId]);

  const runSynthesize = async () => {
    if (!params.projectId || isSynthesizing || params.isReadOnly) return;
    const seq = ++refs.reqSeqRef.current;
    const targetProject = params.projectId;
    refs.abortRef.current?.abort();
    const controller = new AbortController();
    refs.abortRef.current = controller;
    setIsSynthesizing(true);
    setErrorMessage(null);
    try {
      const payload = buildSynthesizePayload(targetProject, params.nodes, params.defaultBrief);
      const response = await apiFlowSynthesize.synthesize(payload, controller.signal);
      if (isRequestStillCurrent(refs, seq, targetProject, controller.signal)) {
        params.onSynthesized(response.data);
      }
    } catch (err) {
      if (isRequestStillCurrent(refs, seq, targetProject, controller.signal)) {
        setErrorMessage(err instanceof Error && err.message ? err.message : params.genericError);
      }
    } finally {
      if (seq === refs.reqSeqRef.current && refs.activeProjectRef.current === targetProject) {
        setIsSynthesizing(false);
      }
    }
  };

  return { isSynthesizing, errorMessage, runSynthesize };
}

function buildProvenanceLabels(
  t: (k: string, fb?: string) => string
): Record<ProvenanceStatus, string> {
  return {
    CONFIRMED: t("specQc.provenanceConfirmed", "Đã xác nhận"),
    INFERRED: t("specQc.provenanceInferred", "Suy luận"),
    MISSING: t("specQc.provenanceMissing", "Còn thiếu"),
  };
}

export const DagEdgeCaseLensBar: React.FC<DagEdgeCaseLensBarProps> = (props) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const resolvedProjectId = props.projectId?.trim() || "";
  const isReadOnly = props.isReadOnly ?? false;
  const { isSynthesizing, errorMessage, runSynthesize } = useFlowSynthesizeAction({
    projectId: resolvedProjectId,
    nodes: props.nodes,
    isReadOnly,
    defaultBrief: t("flowSynthesize.defaultBrief", "End-to-end 3-tier interactive product flow"),
    genericError: t("flowSynthesize.errorGeneric", "Không thể tổng hợp luồng 3 tầng"),
    onSynthesized: props.onSynthesized,
  });
  const personaChips = normalizePersonaChips(props.targetPersonas, props.lastSummary);
  const fullActionLabel = isSynthesizing ? t("flowSynthesize.synthesizing", "Đang tổng hợp...") : t("flowSynthesize.synthesizeAction", "Tổng hợp luồng 3 tầng");
  const shortActionLabel = isSynthesizing ? t("flowSynthesize.synthesizing", "Đang tổng hợp...") : t("flowSynthesize.synthesizeShort", "Tổng hợp 3 tầng");

  return (
    <div data-testid="dag-edge-case-lens-bar" onMouseDown={(e) => e.stopPropagation()} style={LENS_BAR_STYLE}>
      <ClusterBadge primaryCount={props.primaryClusterCount} formatNumber={formatNumber} label={t("flowSynthesize.happyPathClusterLabel", "Cụm Happy-Path")} />
      <EdgeCaseLensToggle checked={props.showEdgeCaseFlows} edgeCaseCount={props.edgeCaseBranchCount} label={t("flowSynthesize.edgeCaseShort", "Ngoại lệ")} title={t("flowSynthesize.showEdgeCaseFlows", "Show Edge-Case Flows")} formatNumber={formatNumber} onToggle={() => props.onToggleEdgeCaseFlows(!props.showEdgeCaseFlows)} />
      <PersonaChipsStrip personas={personaChips} formatNumber={formatNumber} personaTitle={t("specQc.activePersonasLabel", "Chân dung người dùng")} />
      <ProvenanceBadgesStrip counts={props.provenanceCounts} formatNumber={formatNumber} labels={buildProvenanceLabels(t)} />
      <EdgeCaseCategoryCountsStrip counts={props.edgeCaseCategoryCounts} formatNumber={formatNumber} ariaLabel={t("specQc.edgeCaseCategoriesLabel", "Phân loại kịch bản biên E1–E6")} />
      {!isReadOnly && <SynthesizeActionButton disabled={isSynthesizing || !resolvedProjectId} label={shortActionLabel} title={fullActionLabel} onClick={() => void runSynthesize()} />}
      {props.lastSummary && <VerdictShieldBadge summary={props.lastSummary} formatNumber={formatNumber} substatesLabel={t("flowSynthesize.substatesLabel", "4-SubState")} />}
      {errorMessage && (
        <span role="alert" data-testid="dag-synthesize-error" style={{ fontSize: "11px", color: "var(--state-danger)", fontFamily: "var(--font-sans)", whiteSpace: "nowrap", flexShrink: 0 }}>
          {errorMessage}
        </span>
      )}
    </div>
  );
};
