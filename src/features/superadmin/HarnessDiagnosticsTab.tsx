// @story 16.3
// @implements AC-05 (SuperAdmin Zero-PII Harness Diagnostics, k>=5 Cohort Telemetry & Canary A/B Auto-Rollback)
import React, { useMemo, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { CloudAdminRole } from "../../lib/validations/cloud-admin";
import {
  CanaryExperimentKeyRegex,
  type EvalCanaryExperiment,
  type EvaluateEvalCanaryRequest,
  type SuperadminAiOpsHealth,
  type SuperadminHarnessCohort,
  type SuperadminHarnessDiagnosticsData,
  type SuperadminHarnessSummary,
  type SuperadminSessionSignature,
  type UpsertEvalCanaryRequest,
} from "../../lib/validations/cloud-admin-harness";

export interface HarnessDiagnosticsTabProps {
  diagnostics: SuperadminHarnessDiagnosticsData | null;
  operatorRole?: CloudAdminRole;
  loading: boolean;
  submitting: boolean;
  error: string | null;
  onRefresh: () => void;
  onUpsertCanary: (input: UpsertEvalCanaryRequest) => Promise<boolean>;
  onEvaluateCanary: (input: EvaluateEvalCanaryRequest) => Promise<boolean>;
}

const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_BOLD = 700;
const ICON_SIZE_SM = 15;
const PCT_SCALE = 100;
const DEFAULT_CANARY_PCT = 25;
const DEFAULT_COHORT_SAMPLES = 5;
const DRIFT_ROUND_SCALE = 10_000;
const COHORT_COL_SPAN = 6;
const SIG_COL_SPAN = 7;
const CANARY_COL_SPAN = 6;

function computeObservedDriftRates(
  signatures: SuperadminSessionSignature[]
): { treatmentDriftRate?: number; controlDriftRate?: number } {
  const active = signatures.filter((s) => s.sessionCount > 0 && Number.isFinite(s.avgDriftRate));
  if (active.length === 0) return {};
  let weightedSum = 0;
  let totalSessions = 0;
  let maxDrift = 0;
  for (const sig of active) {
    const clamped = Math.max(0, Math.min(1, sig.avgDriftRate));
    weightedSum += clamped * sig.sessionCount;
    totalSessions += sig.sessionCount;
    if (clamped > maxDrift) maxDrift = clamped;
  }
  const controlDriftRate = Math.round((weightedSum / totalSessions) * DRIFT_ROUND_SCALE) / DRIFT_ROUND_SCALE;
  const treatmentDriftRate = Math.round(maxDrift * DRIFT_ROUND_SCALE) / DRIFT_ROUND_SCALE;
  return { treatmentDriftRate, controlDriftRate };
}

const CARD_STYLE: React.CSSProperties = {
  backgroundColor: "var(--bg-card, var(--bg-surface))",
  border: "1px solid var(--border-default)",
  borderRadius: "10px",
  padding: "16px",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "7px 10px",
  borderRadius: "8px",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  fontSize: "12px",
  boxSizing: "border-box",
};

const TH_STYLE: React.CSSProperties = {
  textAlign: "left",
  padding: "8px 10px",
  fontSize: "11.5px",
  color: "var(--text-muted)",
  borderBottom: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-subtle)",
};

const TD_STYLE: React.CSSProperties = {
  padding: "8px 10px",
  fontSize: "12px",
  color: "var(--text-primary)",
  borderBottom: "1px solid var(--border-subtle)",
  fontVariantNumeric: "tabular-nums",
};

function canaryBadgeColors(status: EvalCanaryExperiment["status"]): { bg: string; fg: string } {
  if (status === "rolled_back") return { bg: "var(--state-danger-soft)", fg: "var(--state-danger)" };
  if (status === "promoted") return { bg: "var(--state-success-soft)", fg: "var(--state-success)" };
  if (status === "paused") return { bg: "var(--state-warning-soft)", fg: "var(--state-warning)" };
  return { bg: "var(--bg-selected, var(--bg-subtle))", fg: "var(--action-primary)" };
}

const HarnessKpiStrip: React.FC<{ summary: SuperadminHarnessSummary }> = ({ summary }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const cards = [
    { id: "hit-rate", label: t("superadmin.harness.kpiHitRate", "1st-Try Hit Rate"), value: `${formatNumber(summary.weightedFirstTryHitRate * PCT_SCALE, 1)}%` },
    { id: "groping", label: t("superadmin.harness.kpiGroping", "Groping Rate"), value: `${formatNumber(summary.weightedGropingRate * PCT_SCALE, 1)}%` },
    { id: "latency", label: t("superadmin.harness.kpiLatency", "Avg Latency"), value: `${formatNumber(summary.avgLatencyMs, 0)} ms` },
    { id: "share", label: t("superadmin.harness.kpiShare", "Official / Custom"), value: `${formatNumber(summary.officialSharePct, 0)}% / ${formatNumber(summary.customPrivateSharePct, 0)}%` },
    { id: "suppressed", label: t("superadmin.harness.kpiSuppressed", "Suppressed (<k=5)"), value: formatNumber(summary.suppressedBelowKCount) },
    { id: "canaries", label: t("superadmin.harness.kpiCanaries", "Active / Rolled Back"), value: `${formatNumber(summary.activeCanaryCount)} / ${formatNumber(summary.rolledBackCanaryCount)}` },
  ];
  return (
    <div data-pattern="MetricLine-5.10" data-testid="superadmin-harness-kpi-strip" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "8px" }}>
      {cards.map((c) => (
        <div key={c.id} style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", flexDirection: "column", gap: "4px" }}>
          <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{c.label}</span>
          <strong style={{ fontSize: "15px", fontWeight: FONT_WEIGHT_BOLD, fontVariantNumeric: "tabular-nums" }}>{c.value}</strong>
        </div>
      ))}
    </div>
  );
};

const CohortFilterToolbar: React.FC<{
  totalShown: number;
  bucket: "all" | "official_catalog" | "custom_private";
  query: string;
  onBucketChange: (b: "all" | "official_catalog" | "custom_private") => void;
  onQueryChange: (q: string) => void;
}> = ({ totalShown, bucket, query, onBucketChange, onQueryChange }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
      <strong style={{ fontSize: "13px" }}>{t("superadmin.harness.cohortsTitle", "Capability Cohorts (Zero-PII)")} ({formatNumber(totalShown)})</strong>
      <div data-pattern="AdvancedFilterBar-5.22" style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
        {(["all", "official_catalog", "custom_private"] as const).map((opt) => (
          <button key={opt} type="button" onClick={() => onBucketChange(opt)} style={{ padding: "4px 10px", borderRadius: "999px", border: `1px solid ${bucket === opt ? "var(--action-primary)" : "var(--border-default)"}`, backgroundColor: bucket === opt ? "var(--bg-selected, var(--bg-subtle))" : "var(--bg-subtle)", color: bucket === opt ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}>
            {opt}
          </button>
        ))}
        <input type="search" value={query} onChange={(e) => onQueryChange(e.target.value)} placeholder={t("superadmin.harness.filterPlaceholder", "Filter stage or bucket...")} data-testid="superadmin-harness-cohort-search" style={{ ...INPUT_STYLE, width: "190px" }} />
      </div>
    </div>
  );
};

const CohortsTableCard: React.FC<{ cohorts: SuperadminHarnessCohort[] }> = ({ cohorts }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [bucket, setBucket] = useState<"all" | "official_catalog" | "custom_private">("all");
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cohorts.filter((c) => {
      if (bucket !== "all" && c.visibilityBucket !== bucket) return false;
      if (!q) return true;
      return c.stage.toLowerCase().includes(q) || c.entityBucket.toLowerCase().includes(q) || c.entityKind.toLowerCase().includes(q);
    });
  }, [cohorts, bucket, query]);

  return (
    <div style={{ ...CARD_STYLE, overflowX: "auto" }}>
      <CohortFilterToolbar totalShown={filtered.length} bucket={bucket} query={query} onBucketChange={setBucket} onQueryChange={setQuery} />
      <table data-pattern="DataTableView-5.21" data-testid="superadmin-harness-cohorts-table" style={{ width: "100%", borderCollapse: "collapse", minWidth: "560px" }}>
        <thead>
          <tr>
            <th style={TH_STYLE}>{t("superadmin.harness.colStage", "Stage")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colBucket", "Capability Bucket")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colVisibility", "Visibility")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colSamples", "Sessions (k≥5)")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colHit", "1st-Try Hit")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colLatency", "Avg Latency")}</th>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <tr><td colSpan={COHORT_COL_SPAN} style={{ ...TD_STYLE, textAlign: "center", color: "var(--text-muted)" }}>{t("superadmin.harness.cohortsEmpty", "No cohorts meet k≥5 threshold yet.")}</td></tr>
          ) : (
            filtered.map((row) => (
              <tr key={`${row.stage}:${row.entityKind}:${row.entityBucket}`}>
                <td style={TD_STYLE}>{row.stage}</td>
                <td style={TD_STYLE}><code>{row.entityBucket}</code></td>
                <td style={TD_STYLE}><span style={{ padding: "2px 7px", borderRadius: "999px", fontSize: "10.5px", backgroundColor: "var(--bg-subtle)" }}>{row.visibilityBucket}</span></td>
                <td style={TD_STYLE}>{formatNumber(row.sampleCount)}</td>
                <td style={TD_STYLE}>{formatNumber(row.firstTryHitRate * PCT_SCALE, 1)}%</td>
                <td style={TD_STYLE}>{formatNumber(row.avgLatencyMs, 0)} ms</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
};

const SessionSignaturesCard: React.FC<{ signatures: SuperadminSessionSignature[] }> = ({ signatures }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ ...CARD_STYLE, overflowX: "auto" }}>
      <strong style={{ fontSize: "13px" }}>{t("superadmin.harness.signaturesTitle", "Session Diagnostic Signatures (k≥5)")} ({formatNumber(signatures.length)})</strong>
      <table data-pattern="DataTableView-5.21" data-testid="superadmin-harness-signatures-table" style={{ width: "100%", borderCollapse: "collapse", minWidth: "560px" }}>
        <thead>
          <tr>
            <th style={TH_STYLE}>{t("superadmin.harness.colAdapter", "Adapter")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colModel", "Model Family")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colTier", "Decision Tier")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colSessions", "Sessions")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colDrift", "Drift Rate")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colCache", "Cache Hit")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colProbes", "0% Probes")}</th>
          </tr>
        </thead>
        <tbody>
          {signatures.length === 0 ? (
            <tr><td colSpan={SIG_COL_SPAN} style={{ ...TD_STYLE, textAlign: "center", color: "var(--text-muted)" }}>{t("superadmin.harness.signaturesEmpty", "No session signature clusters meet k≥5 threshold yet.")}</td></tr>
          ) : (
            signatures.map((sig) => (
              <tr key={`${sig.adapterKind}:${sig.modelFamily}:${sig.decisionTierUsed}`}>
                <td style={TD_STYLE}>{sig.adapterKind}</td>
                <td style={TD_STYLE}>{sig.modelFamily}</td>
                <td style={TD_STYLE}><code>{sig.decisionTierUsed}</code></td>
                <td style={TD_STYLE}>{formatNumber(sig.sessionCount)}</td>
                <td style={TD_STYLE}>{formatNumber(sig.avgDriftRate * PCT_SCALE, 1)}%</td>
                <td style={TD_STYLE}>{formatNumber(sig.avgCacheHitRatio * PCT_SCALE, 1)}%</td>
                <td style={TD_STYLE}>{formatNumber(sig.statelessProbeSessions)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
};

const CanaryUpsertForm: React.FC<{
  canEdit: boolean;
  submitting: boolean;
  onUpsertCanary: (input: UpsertEvalCanaryRequest) => Promise<boolean>;
}> = ({ canEdit, submitting, onUpsertCanary }) => {
  const { t } = useTranslation();
  const [experimentKey, setExperimentKey] = useState("exp-jit-v2");
  const [tenantId, setTenantId] = useState("");
  const [treatmentVersion, setTreatmentVersion] = useState("v2.1-jit");
  const [controlVersion, setControlVersion] = useState("v2.0-base");
  const [canaryPercent, setCanaryPercent] = useState(DEFAULT_CANARY_PCT);
  const [cohortSampleCount, setCohortSampleCount] = useState(DEFAULT_COHORT_SAMPLES);

  const valid = CanaryExperimentKeyRegex.test(experimentKey.trim()) && treatmentVersion.trim().length > 0 && controlVersion.trim().length > 0;
  const disabledBtn = !canEdit || submitting || !valid;
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabledBtn) return;
    await onUpsertCanary({
      experimentKey: experimentKey.trim(),
      ...(tenantId.trim() ? { tenantId: tenantId.trim() } : {}),
      treatmentVersion: treatmentVersion.trim(),
      controlVersion: controlVersion.trim(),
      canaryPercent,
      cohortSampleCount,
      status: "active",
    });
  };

  return (
    <form onSubmit={handleCreate} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: "8px", alignItems: "center" }} data-testid="superadmin-canary-form">
      <input type="text" disabled={!canEdit} value={experimentKey} onChange={(e) => setExperimentKey(e.target.value)} data-testid="superadmin-canary-key-input" placeholder="exp-key" style={INPUT_STYLE} />
      <input type="text" disabled={!canEdit} value={tenantId} onChange={(e) => setTenantId(e.target.value)} data-testid="superadmin-canary-tenant-input" placeholder={t("superadmin.harness.tenantPlaceholder", "tenant-id (optional)")} style={INPUT_STYLE} />
      <input type="text" disabled={!canEdit} value={treatmentVersion} onChange={(e) => setTreatmentVersion(e.target.value)} data-testid="superadmin-canary-treatment-input" placeholder="treatment" style={INPUT_STYLE} />
      <input type="text" disabled={!canEdit} value={controlVersion} onChange={(e) => setControlVersion(e.target.value)} data-testid="superadmin-canary-control-input" placeholder="control" style={INPUT_STYLE} />
      <input type="number" disabled={!canEdit} min={0} max={PCT_SCALE} value={canaryPercent} onChange={(e) => setCanaryPercent(Number(e.target.value))} data-testid="superadmin-canary-pct-input" style={INPUT_STYLE} />
      <input type="number" disabled={!canEdit} min={0} value={cohortSampleCount} onChange={(e) => setCohortSampleCount(Number(e.target.value))} data-testid="superadmin-canary-samples-input" style={INPUT_STYLE} />
      <button type="submit" disabled={disabledBtn} data-testid="superadmin-canary-upsert-btn" style={{ height: "32px", padding: "0 12px", borderRadius: "8px", border: "none", backgroundColor: disabledBtn ? "var(--bg-subtle)" : "var(--action-primary)", color: disabledBtn ? "var(--text-disabled)" : "var(--action-primary-fg)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: disabledBtn ? "not-allowed" : "pointer" }}>
        {t("superadmin.harness.upsertCanaryBtn", "Save Canary")}
      </button>
    </form>
  );
};

const DEFAULT_TREATMENT_CACHE_HIT = 0.86;
const DEFAULT_CONTROL_CACHE_HIT = 0.72;
const DEFAULT_TREATMENT_DRIFT = 0.14;
const DEFAULT_CONTROL_DRIFT = 0.04;
const DEFAULT_TREATMENT_QC_RETRY = 0.18;
const DEFAULT_CONTROL_QC_RETRY = 0.05;

const COMPACT_NUM_INPUT_STYLE: React.CSSProperties = { ...INPUT_STYLE, width: "62px", padding: "4px 6px" };

const PairedRatioField: React.FC<{
  label: string;
  treatment: number;
  control: number;
  tTestId: string;
  cTestId: string;
  onChangeT: (v: number) => void;
  onChangeC: (v: number) => void;
}> = ({ label, treatment, control, tTestId, cTestId, onChangeT, onChangeC }) => (
  <label style={{ fontSize: "10.5px", color: "var(--text-muted)", display: "flex", flexDirection: "column", gap: "2px" }}>
    <span>{label}</span>
    <span style={{ display: "inline-flex", gap: "4px" }}>
      <input type="number" step="0.01" min={0} max={1} value={treatment} onChange={(e) => onChangeT(Number(e.target.value))} data-testid={tTestId} style={COMPACT_NUM_INPUT_STYLE} />
      <input type="number" step="0.01" min={0} max={1} value={control} onChange={(e) => onChangeC(Number(e.target.value))} data-testid={cTestId} style={COMPACT_NUM_INPUT_STYLE} />
    </span>
  </label>
);

const CanaryAntiGoodhartPanel: React.FC<{
  experimentKey: string;
  disabled: boolean;
  onEvaluateCanary: (input: EvaluateEvalCanaryRequest) => Promise<boolean>;
}> = ({ experimentKey, disabled, onEvaluateCanary }) => {
  const { t } = useTranslation();
  const [tCache, setTCache] = useState(DEFAULT_TREATMENT_CACHE_HIT);
  const [cCache, setCCache] = useState(DEFAULT_CONTROL_CACHE_HIT);
  const [tDrift, setTDrift] = useState(DEFAULT_TREATMENT_DRIFT);
  const [cDrift, setCDrift] = useState(DEFAULT_CONTROL_DRIFT);
  const [tQc, setTQc] = useState(DEFAULT_TREATMENT_QC_RETRY);
  const [cQc, setCQc] = useState(DEFAULT_CONTROL_QC_RETRY);
  const submitPaired = () => {
    void onEvaluateCanary({
      experimentKey, action: "evaluate",
      treatmentCacheHitRatio: tCache, controlCacheHitRatio: cCache,
      treatmentDriftRate: tDrift, controlDriftRate: cDrift,
      treatmentQcRetryRate: tQc, controlQcRetryRate: cQc,
    });
  };
  return (
    <div data-testid={`superadmin-canary-ag-panel-${experimentKey}`} style={{ marginTop: "8px", padding: "8px", borderRadius: "8px", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "flex-end" }}>
      <PairedRatioField label={t("superadmin.harness.agCacheHitLabel", "Cache Hit (T/C)")} treatment={tCache} control={cCache} tTestId={`superadmin-canary-ag-tcache-${experimentKey}`} cTestId={`superadmin-canary-ag-ccache-${experimentKey}`} onChangeT={setTCache} onChangeC={setCCache} />
      <PairedRatioField label={t("superadmin.harness.agDriftLabel", "Drift (T/C)")} treatment={tDrift} control={cDrift} tTestId={`superadmin-canary-ag-tdrift-${experimentKey}`} cTestId={`superadmin-canary-ag-cdrift-${experimentKey}`} onChangeT={setTDrift} onChangeC={setCDrift} />
      <PairedRatioField label={t("superadmin.harness.agQcRetryLabel", "QC Retry (T/C)")} treatment={tQc} control={cQc} tTestId={`superadmin-canary-ag-tqc-${experimentKey}`} cTestId={`superadmin-canary-ag-cqc-${experimentKey}`} onChangeT={setTQc} onChangeC={setCQc} />
      <button type="button" disabled={disabled} data-testid={`superadmin-canary-ag-submit-${experimentKey}`} onClick={submitPaired} style={{ height: "28px", padding: "0 10px", borderRadius: "6px", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected, var(--bg-subtle))", color: "var(--action-primary)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: disabled ? "not-allowed" : "pointer" }}>
        {t("superadmin.harness.agRunBtn", "Run Anti-Goodhart Gate")}
      </button>
    </div>
  );
};

const CanaryExperimentRow: React.FC<{
  exp: EvalCanaryExperiment;
  sessionSignatures: SuperadminSessionSignature[];
  canEdit: boolean;
  submitting: boolean;
  onEvaluateCanary: (input: EvaluateEvalCanaryRequest) => Promise<boolean>;
}> = ({ exp, sessionSignatures, canEdit, submitting, onEvaluateCanary }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [showAgPanel, setShowAgPanel] = useState(false);
  const badge = canaryBadgeColors(exp.status);
  const disabled = !canEdit || submitting;
  const observedDrift = computeObservedDriftRates(sessionSignatures);
  const isAntiGoodhartRollback = Boolean(exp.rollbackReason?.toLowerCase().includes("anti_goodhart"));
  return (
    <tr data-testid={`superadmin-canary-row-${exp.experimentKey}`}>
      <td style={TD_STYLE}><code>{exp.experimentKey}</code></td>
      <td style={TD_STYLE}>{`${exp.treatmentVersion} ${t("superadmin.harness.vsSeparator", "vs")} ${exp.controlVersion}`}</td>
      <td style={TD_STYLE}>{formatNumber(exp.canaryPercent)}%</td>
      <td style={TD_STYLE}>{formatNumber(exp.cohortSampleCount)}</td>
      <td style={TD_STYLE}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
          <span style={{ padding: "2px 8px", borderRadius: "999px", fontSize: "11px", fontWeight: FONT_WEIGHT_BOLD, backgroundColor: badge.bg, color: badge.fg }}>{exp.status}</span>
          {isAntiGoodhartRollback && (
            <span data-testid={`superadmin-canary-anti-goodhart-badge-${exp.experimentKey}`} style={{ padding: "2px 7px", borderRadius: "999px", fontSize: "10.5px", fontWeight: FONT_WEIGHT_BOLD, backgroundColor: "var(--state-danger-soft)", color: "var(--state-danger)" }}>
              {t("superadmin.harness.antiGoodhartBadge", "Anti-Goodhart Rollback")}
            </span>
          )}
        </div>
        {exp.rollbackReason && <div style={{ fontSize: "10.5px", color: "var(--state-danger)", marginTop: "2px" }}>{exp.rollbackReason}</div>}
      </td>
      <td style={TD_STYLE}>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          <button type="button" disabled={disabled} data-testid={`superadmin-canary-eval-${exp.experimentKey}`} onClick={() => void onEvaluateCanary({ experimentKey: exp.experimentKey, action: "evaluate", ...observedDrift })} style={{ padding: "3px 8px", borderRadius: "6px", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)", fontSize: "11px", cursor: canEdit ? "pointer" : "not-allowed" }}>
            {t("superadmin.harness.evalGateBtn", "Evaluate Drift")}
          </button>
          <button type="button" disabled={disabled} data-testid={`superadmin-canary-ag-toggle-${exp.experimentKey}`} onClick={() => setShowAgPanel((v) => !v)} style={{ padding: "3px 8px", borderRadius: "6px", border: "1px solid var(--action-primary)", backgroundColor: showAgPanel ? "var(--bg-selected, var(--bg-subtle))" : "var(--bg-subtle)", color: "var(--action-primary)", fontSize: "11px", cursor: canEdit ? "pointer" : "not-allowed" }}>
            {t("superadmin.harness.agToggleBtn", "Anti-Goodhart A/B")}
          </button>
          <button type="button" disabled={disabled} data-testid={`superadmin-canary-rollback-${exp.experimentKey}`} onClick={() => void onEvaluateCanary({ experimentKey: exp.experimentKey, action: "rollback", reason: "operator_override" })} style={{ padding: "3px 8px", borderRadius: "6px", border: "1px solid var(--state-danger)", backgroundColor: "var(--state-danger-soft)", color: "var(--state-danger)", fontSize: "11px", cursor: canEdit ? "pointer" : "not-allowed" }}>
            {t("superadmin.harness.rollbackBtn", "Rollback 0%")}
          </button>
          <button type="button" disabled={disabled} data-testid={`superadmin-canary-promote-${exp.experimentKey}`} onClick={() => void onEvaluateCanary({ experimentKey: exp.experimentKey, action: "promote" })} style={{ padding: "3px 8px", borderRadius: "6px", border: "1px solid var(--state-success)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)", fontSize: "11px", cursor: canEdit ? "pointer" : "not-allowed" }}>
            {t("superadmin.harness.promoteBtn", "Promote 100%")}
          </button>
        </div>
        {showAgPanel && (
          <CanaryAntiGoodhartPanel experimentKey={exp.experimentKey} disabled={disabled} onEvaluateCanary={onEvaluateCanary} />
        )}
      </td>
    </tr>
  );
};

const CanaryExperimentsCard: React.FC<{
  canaries: EvalCanaryExperiment[];
  sessionSignatures: SuperadminSessionSignature[];
  canEdit: boolean;
  submitting: boolean;
  onUpsertCanary: (input: UpsertEvalCanaryRequest) => Promise<boolean>;
  onEvaluateCanary: (input: EvaluateEvalCanaryRequest) => Promise<boolean>;
}> = ({ canaries, sessionSignatures, canEdit, submitting, onUpsertCanary, onEvaluateCanary }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ ...CARD_STYLE, overflowX: "auto" }} data-testid="superadmin-canary-manager">
      <strong style={{ fontSize: "13px" }}>{t("superadmin.harness.canaryTitle", "Eval Canary A/B & Auto-Rollback Gate")} ({formatNumber(canaries.length)})</strong>
      <CanaryUpsertForm canEdit={canEdit} submitting={submitting} onUpsertCanary={onUpsertCanary} />
      <table data-pattern="DataTableView-5.21" data-testid="superadmin-canary-table" style={{ width: "100%", borderCollapse: "collapse", minWidth: "560px" }}>
        <thead>
          <tr>
            <th style={TH_STYLE}>{t("superadmin.harness.colExpKey", "Experiment")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colVersions", "Treatment / Control")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colPct", "Canary %")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colSamples", "Samples")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colStatus", "Status")}</th>
            <th style={TH_STYLE}>{t("superadmin.harness.colActions", "Gate Actions")}</th>
          </tr>
        </thead>
        <tbody>
          {canaries.length === 0 ? (
            <tr><td colSpan={CANARY_COL_SPAN} style={{ ...TD_STYLE, textAlign: "center", color: "var(--text-muted)" }}>{t("superadmin.harness.canaryEmpty", "No eval canary experiments configured yet.")}</td></tr>
          ) : (
            canaries.map((exp) => <CanaryExperimentRow key={exp.experimentKey} exp={exp} sessionSignatures={sessionSignatures} canEdit={canEdit} submitting={submitting} onEvaluateCanary={onEvaluateCanary} />)
          )}
        </tbody>
      </table>
    </div>
  );
};

const HarnessPrivacyBanner: React.FC<{ isSuperAdmin: boolean; loading: boolean; onRefresh: () => void }> = ({ isSuperAdmin, loading, onRefresh }) => {
  const { t } = useTranslation();
  return (
    <div style={CARD_STYLE} data-testid="superadmin-harness-privacy-banner">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <BrandIcon name="activity" size={ICON_SIZE_SM} color="var(--action-primary)" />
          <h2 style={{ margin: 0, fontSize: "15px", fontWeight: FONT_WEIGHT_BOLD }}>{t("superadmin.harness.title", "Harness Zero-PII Diagnostics & Canary Auto-Rollback")}</h2>
        </div>
        <button type="button" onClick={onRefresh} disabled={loading || !isSuperAdmin} data-testid="superadmin-harness-refresh-btn" style={{ padding: "5px 12px", borderRadius: "8px", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: isSuperAdmin ? "pointer" : "not-allowed" }}>
          {t("superadmin.common.refresh", "Làm mới")}
        </button>
      </div>
      <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
        {t("superadmin.harness.privacyNote", "k-anonymity ≥ 5 cohorts · Private plugins bucketed to custom_private · 0 raw prompts, paths or PII")}
      </span>
    </div>
  );
};

function buildAiOpsMetrics(
  health: SuperadminAiOpsHealth,
  t: (k: string, d?: string) => string,
  formatNumber: (v: number, digits?: number) => string
) {
  return [
    { id: "bot-fleet", label: t("superadmin.harness.aiOpsBotFleetEvents", "Bot-Fleet Events"), value: formatNumber(health.botFleetEvents) },
    { id: "de-runtime", label: t("superadmin.harness.aiOpsDeRuntimeEvents", "DE Runtime Events"), value: formatNumber(health.deRuntimeEvents) },
    { id: "swarm", label: t("superadmin.harness.aiOpsSwarmEvents", "Swarm / Jury Events"), value: formatNumber(health.fleetSwarmEvents) },
    { id: "jit-unused", label: t("superadmin.harness.aiOpsJitUnusedRate", "JIT Unused Rate"), value: `${formatNumber(health.jitUnusedRate * PCT_SCALE, 1)}%` },
    { id: "groping-err", label: t("superadmin.harness.aiOpsGropingErrors", "Groping Errors"), value: formatNumber(health.gropingErrorCount) },
    { id: "avg-tok", label: t("superadmin.harness.aiOpsAvgPromptTokens", "Avg Prompt Tokens"), value: formatNumber(health.avgPromptTokensIn, 0) },
    { id: "ctx-asm", label: t("superadmin.harness.aiOpsContextAssemblies", "Context Assemblies"), value: `${formatNumber(health.contextAssembliesTotal)} (${formatNumber(health.avgContextAssemblyTokens, 0)} tok)` },
    { id: "decision-audit", label: t("superadmin.harness.aiOpsDecisionAudit", "Decision Audit"), value: formatNumber(health.decisionAuditTotal) },
    { id: "qc-runs", label: t("superadmin.harness.aiOpsQcRuns", "QC Gate Runs"), value: formatNumber(health.qcGateRunsTotal) },
    { id: "eval-runs", label: t("superadmin.harness.aiOpsEvalRuns", "Eval Runs"), value: formatNumber(health.evalBenchmarkRunsTotal) },
    { id: "crashes", label: t("superadmin.harness.aiOpsOpenCrashes", "Open Crashes"), value: formatNumber(health.openCrashGroupsCount) },
    { id: "dropped", label: t("superadmin.harness.aiOpsDroppedTelemetry", "Dropped Telemetry"), value: formatNumber(health.droppedTelemetryEvents) },
  ];
}

function buildAiOpsChecks(
  health: SuperadminAiOpsHealth,
  t: (k: string, d?: string) => string
) {
  return [
    { id: "recipes", label: t("superadmin.harness.aiOpsCheckRecipes", "craft-recipes.json"), ok: health.wiringChecks.craftRecipesIndexed },
    { id: "archetypes", label: t("superadmin.harness.aiOpsCheckArchetypes", "reference-archetypes v1.1"), ok: health.wiringChecks.referenceArchetypesHealthy },
    { id: "de-bridge", label: t("superadmin.harness.aiOpsCheckDeBridge", "DE CLI Tool Bridge"), ok: health.wiringChecks.deToolBridgeReady },
    { id: "bot-telemetry", label: t("superadmin.harness.aiOpsCheckBotTelemetry", "Bot-Fleet V39 Telemetry"), ok: health.wiringChecks.botFleetTelemetryWired },
  ];
}

const AiOpsHealthCard: React.FC<{ health: SuperadminAiOpsHealth }> = ({ health }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const metrics = buildAiOpsMetrics(health, t, formatNumber);
  const checks = buildAiOpsChecks(health, t);
  return (
    <div style={CARD_STYLE} data-testid="superadmin-ai-ops-health">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <strong style={{ fontSize: "13px" }}>{t("superadmin.harness.aiOpsTitle", "AI Architecture & Harness Ops Health")}</strong>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {checks.map((chk) => (
            <span
              key={chk.id}
              data-testid={`superadmin-ai-ops-check-${chk.id}`}
              style={{
                padding: "2px 8px",
                borderRadius: "999px",
                fontSize: "10.5px",
                fontWeight: FONT_WEIGHT_SEMIBOLD,
                backgroundColor: chk.ok ? "var(--state-success-soft)" : "var(--state-warning-soft)",
                color: chk.ok ? "var(--state-success)" : "var(--state-warning)",
              }}
            >
              {chk.label}: {chk.ok ? t("superadmin.harness.aiOpsWiringOk", "OK") : t("superadmin.harness.aiOpsWiringWarn", "Check")}
            </span>
          ))}
        </div>
      </div>
      <div data-pattern="MetricLine-5.10" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "8px" }}>
        {metrics.map((m) => (
          <div key={m.id} style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", flexDirection: "column", gap: "3px" }}>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{m.label}</span>
            <strong style={{ fontSize: "13.5px", fontWeight: FONT_WEIGHT_BOLD, fontVariantNumeric: "tabular-nums" }}>{m.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
};

export const HarnessDiagnosticsTab: React.FC<HarnessDiagnosticsTabProps> = ({
  diagnostics,
  operatorRole,
  loading,
  submitting,
  error,
  onRefresh,
  onUpsertCanary,
  onEvaluateCanary,
}) => {
  const { t } = useTranslation();
  const isSuperAdmin = operatorRole === "SUPER_ADMIN";
  return (
    <section data-ff-id="superadmin-harness-diagnostics-panel" data-testid="superadmin-panel-harness-diagnostics" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <HarnessPrivacyBanner isSuperAdmin={isSuperAdmin} loading={loading} onRefresh={onRefresh} />
      {!isSuperAdmin && (
        <div data-testid="superadmin-harness-rbac-notice" style={{ ...CARD_STYLE, borderColor: "var(--state-warning)", color: "var(--state-warning)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD }}>
          {t("superadmin.harness.superAdminOnly", "Only SUPER_ADMIN role is authorized to inspect Harness Diagnostics & control Canary Auto-Rollback.")}
        </div>
      )}
      {error && (
        <div role="alert" data-testid="superadmin-harness-error" style={{ ...CARD_STYLE, borderColor: "var(--state-danger)", color: "var(--state-danger)", fontSize: "12px" }}>
          {error}
        </div>
      )}
      {diagnostics && isSuperAdmin && (
        <>
          <HarnessKpiStrip summary={diagnostics.summary} />
          {diagnostics.aiOpsHealth && <AiOpsHealthCard health={diagnostics.aiOpsHealth} />}
          <CohortsTableCard cohorts={diagnostics.cohorts} />
          <SessionSignaturesCard signatures={diagnostics.sessionSignatures} />
          <CanaryExperimentsCard canaries={diagnostics.canaryExperiments} sessionSignatures={diagnostics.sessionSignatures} canEdit={isSuperAdmin} submitting={submitting} onUpsertCanary={onUpsertCanary} onEvaluateCanary={onEvaluateCanary} />
        </>
      )}
    </section>
  );
};
