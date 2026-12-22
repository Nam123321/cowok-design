// @story 18.4
// @implements Tenant Advanced KV-Cache HUD, Cache-Miss Inspector & Counterfactual USD FinOps Views
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { MetricInfoPopover } from "../../components/ui/MetricInfoPopover";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import { resolveMetricGuide } from "./metric-guides";
import type {
  CacheMissCause, CacheMissEvent, CacheMissInspectorData, CacheMissSeverity,
  FinopsCounterfactualData, SessionDecisionSummary, SessionMetricsData,
  SessionModelBreakdownRow, TelemetrySource,
} from "../../lib/validations/harness-telemetry";
import "./plugins.css";

const BADGE_ICON_SIZE = 11;
const ICON_STROKE_WIDTH = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_BOLD = 700;
const PERCENT_SCALE = 100;
const PERCENT_DECIMALS = 1;
const CACHE_HIT_GOOD_PCT = 65;
const WAL_P95_BUDGET_MS = 25;

const METRIC_STRIP_STYLE: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(215px, 1fr))",
  gap: "10px",
};
const METRIC_CARD_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "3px",
  padding: "8px 10px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-workspace)",
  minWidth: 0,
};
const METRIC_VALUE_STYLE: React.CSSProperties = {
  fontSize: "14px",
  fontWeight: FONT_WEIGHT_BOLD,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
};
const TABLE_CELL_STYLE: React.CSSProperties = {
  padding: "7px 8px",
  fontSize: "11px",
  borderBottom: "1px solid var(--border-subtle)",
  color: "var(--text-primary)",
  fontVariantNumeric: "tabular-nums",
  textAlign: "left",
};

interface BadgeStyleSpec { color: string; backgroundColor: string; borderColor: string; }

const INFO_BADGE_STYLE: BadgeStyleSpec = {
  color: "var(--state-info)", backgroundColor: "var(--state-info-soft)", borderColor: "var(--state-info)",
};
const SUCCESS_BADGE_STYLE: BadgeStyleSpec = {
  color: "var(--state-success)", backgroundColor: "var(--state-success-soft)", borderColor: "var(--state-success)",
};
const WARNING_BADGE_STYLE: BadgeStyleSpec = {
  color: "var(--state-warning)", backgroundColor: "var(--state-warning-soft)", borderColor: "var(--state-warning)",
};
const DANGER_BADGE_STYLE: BadgeStyleSpec = {
  color: "var(--state-danger)", backgroundColor: "var(--state-danger-soft)", borderColor: "var(--state-danger)",
};

const SOURCE_STYLE_MAP: Record<TelemetrySource, BadgeStyleSpec> = {
  provider_actual: SUCCESS_BADGE_STYLE,
  unmeasured_cli: INFO_BADGE_STYLE,
  estimated: WARNING_BADGE_STYLE,
  mixed: INFO_BADGE_STYLE,
};
const SEVERITY_STYLE_MAP: Record<CacheMissSeverity, BadgeStyleSpec> = {
  high: DANGER_BADGE_STYLE,
  medium: WARNING_BADGE_STYLE,
  low: INFO_BADGE_STYLE,
};

function resolveSourceLabel(source: TelemetrySource, t: (k: string, f: string) => string): string {
  const labels: Record<TelemetrySource, string> = {
    provider_actual: t("harnessTelemetry.sourceProviderActual", "Provider Actual"),
    unmeasured_cli: t("harnessTelemetry.sourceUnmeasuredCli", "Unmeasured CLI"),
    estimated: t("harnessTelemetry.sourceEstimated", "Estimated"),
    mixed: t("harnessTelemetry.sourceMixed", "Mixed"),
  };
  return labels[source];
}

function resolveMissCauseLabel(cause: CacheMissCause, t: (k: string, f: string) => string): string {
  const labels: Record<CacheMissCause, string> = {
    model_switch_missing_opaque_blocks: t("harnessTelemetry.causeModelSwitch", "Model Switch (Missing Opaque Blocks)"),
    zone2_turn_overflow: t("harnessTelemetry.causeZone2Overflow", "Zone-2 Turn Overflow"),
    compaction_boundary: t("harnessTelemetry.causeCompactionBoundary", "Compaction Boundary"),
    prefix_drift: t("harnessTelemetry.causePrefixDrift", "Prefix Drift"),
    recall_rewind_epoch: t("harnessTelemetry.causeRecallRewind", "Recall Rewind Epoch"),
    foreign_adapter_interleave: t("harnessTelemetry.causeForeignAdapter", "Foreign Adapter Interleave"),
  };
  return labels[cause];
}

function resolveSeverityLabel(severity: CacheMissSeverity, t: (k: string, f: string) => string): string {
  const labels: Record<CacheMissSeverity, string> = {
    high: t("harnessTelemetry.severityHigh", "High"),
    medium: t("harnessTelemetry.severityMedium", "Medium"),
    low: t("harnessTelemetry.severityLow", "Low"),
  };
  return labels[severity];
}

function resolveFinopsSourceNote(sourceNote: string, t: (k: string, f: string) => string): string {
  const normalized = sourceNote.trim().toLowerCase();
  if (normalized === "provider_actual_only" || normalized.includes("provider_actual")) {
    return t("harnessTelemetry.finopsSourceNoteProviderActual", "Computed from provider-actual turns only");
  }
  return sourceNote;
}

function formatCacheHitMetric(
  ratio: number | null,
  formatNumber: (v: number, d?: number) => string,
  t: (k: string, f: string) => string
): { value: string; accent: string } {
  if (ratio === null) {
    return { value: t("harnessTelemetry.cacheHitUnmeasuredNa", "N/A (Unmeasured CLI)"), accent: "var(--state-info)" };
  }
  const pct = ratio <= 1 ? ratio * PERCENT_SCALE : ratio;
  return { value: `${formatNumber(pct, PERCENT_DECIMALS)}%`, accent: pct >= CACHE_HIT_GOOD_PCT ? "var(--state-success)" : "var(--state-warning)" };
}

const ModelBreakdownTable: React.FC<{ rows: SessionModelBreakdownRow[] }> = ({ rows }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  if (rows.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <span style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
        {t("harnessTelemetry.modelBreakdownTitle", "Token Breakdown by Provider / Model")}
      </span>
      <div style={{ overflowX: "auto", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-xs)" }}>
        <table data-pattern="DataTableView-5.21" data-testid="tenant-hud-model-breakdown-table" style={{ width: "100%", borderCollapse: "collapse", backgroundColor: "var(--bg-workspace)" }}>
          <caption style={{ position: "absolute", width: "1px", height: "1px", padding: 0, margin: "-1px", overflow: "hidden", clip: "rect(0, 0, 0, 0)", whiteSpace: "nowrap", border: 0 }}>
            {t("harnessTelemetry.modelBreakdownTitle", "Token Breakdown by Provider / Model")}
          </caption>
          <thead>
            <tr>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colModelProvider", "Provider / Model")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colTurns", "Turns")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colTokensIn", "Input")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colTokensOut", "Output")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colTokensCached", "KV Cache")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colTotalTokens", "Total")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colTotalExCache", "Ex-Cache")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colLatency", "Avg Latency")}</th>
              <th scope="col" style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colSource", "Source")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const showMeasuredRatio = r.telemetrySource === "provider_actual" && r.cacheHitRatio !== null;
              const latencyLabel = r.telemetrySource === "provider_actual" && r.avgLatencyMs <= 0
                ? "—"
                : `${formatNumber(r.avgLatencyMs)} ms`;
              return (
              <tr key={`${r.providerKind}:${r.modelId}:${r.telemetrySource}`} data-testid={`tenant-hud-model-row-${r.modelId}`}>
                <td style={TABLE_CELL_STYLE}>
                  <span className="plugin-eco-slug">{`${r.providerKind} / ${r.modelId}`}</span>
                </td>
                <td style={TABLE_CELL_STYLE}>{formatNumber(r.turns)}</td>
                <td style={TABLE_CELL_STYLE}>{formatNumber(r.tokensIn)}</td>
                <td style={TABLE_CELL_STYLE}>{formatNumber(r.tokensOut)}</td>
                <td style={TABLE_CELL_STYLE}>
                  {showMeasuredRatio
                    ? `${formatNumber(r.cachedTokens)} (${formatNumber(r.cacheHitRatio! * PERCENT_SCALE, PERCENT_DECIMALS)}%)`
                    : `${formatNumber(r.cachedTokens)}`}
                </td>
                <td style={TABLE_CELL_STYLE}>{formatNumber(r.totalTokens)}</td>
                <td style={TABLE_CELL_STYLE}>{formatNumber(r.totalTokensExCache)}</td>
                <td style={TABLE_CELL_STYLE}>{latencyLabel}</td>
                <td style={TABLE_CELL_STYLE}>
                  <span className="plugin-eco-badge" style={SOURCE_STYLE_MAP[r.telemetrySource]}>
                    {resolveSourceLabel(r.telemetrySource, t)}
                  </span>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const DecisionSummaryCard: React.FC<{ summary: SessionDecisionSummary }> = ({ summary }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <div
      data-testid="tenant-hud-decision-summary"
      style={{
        padding: "8px 10px",
        borderRadius: "var(--radius-xs)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-workspace)",
        display: "flex",
        flexDirection: "column",
        gap: "5px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "6px" }}>
        <span style={{ fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          {`${t("harnessTelemetry.decisionSummaryTitle", "Decision-1 & Routing")}${summary.scope === "project" ? ` (${t("harnessTelemetry.scopeProject", "Project")})` : ""}`}
        </span>
        <span className="plugin-eco-meta" style={{ fontVariantNumeric: "tabular-nums" }}>
          {`${formatNumber(summary.totalCalls)} ${t("harnessTelemetry.decisionCallsUnit", "calls")} · ${formatNumber(summary.exactMatchCount)} Exact · ${formatNumber(summary.fallbackCount)} Fallback${summary.breakerTrippedCount > 0 ? ` · ${formatNumber(summary.breakerTrippedCount)} Breaker` : ""} · ${formatNumber(summary.avgLatencyMs, PERCENT_DECIMALS)} ms`}
        </span>
      </div>
      {summary.tiers.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
          {summary.tiers.map((tr) => (
            <span key={tr.tierUsed} className="plugin-eco-badge">
              {`${tr.tierUsed}: ${formatNumber(tr.calls)} (${formatNumber(tr.avgLatencyMs, PERCENT_DECIMALS)} ms)`}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

interface AggregatedProviderCacheEntry {
  providerKind: string;
  measured: boolean;
  ratio: number | null;
}

function aggregateCacheHitByProvider(rows: readonly SessionModelBreakdownRow[]): AggregatedProviderCacheEntry[] {
  const buckets = new Map<string, { actualIn: number; actualCached: number; actualRows: number }>();
  for (const r of rows) {
    const key = (r.providerKind || "unknown").trim();
    const cur = buckets.get(key) ?? { actualIn: 0, actualCached: 0, actualRows: 0 };
    if (r.telemetrySource === "provider_actual") {
      cur.actualRows += 1;
      cur.actualIn += Math.max(0, r.tokensIn);
      cur.actualCached += Math.max(0, r.cachedTokens);
    }
    buckets.set(key, cur);
  }
  return Array.from(buckets.entries())
    .map(([providerKind, b]) => {
      const measured = b.actualRows > 0;
      const ratio = measured && b.actualIn > 0
        ? Math.min(1, Math.max(0, b.actualCached / b.actualIn))
        : null;
      return { providerKind, measured, ratio };
    })
    .sort((a, b) => Number(b.measured) - Number(a.measured) || a.providerKind.localeCompare(b.providerKind));
}

const SessionProviderCacheBreakdown: React.FC<{ entries: readonly AggregatedProviderCacheEntry[] }> = ({ entries }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <div data-testid="tenant-hud-cache-by-provider" style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
      {entries.map((entry) => {
        const formatted = formatCacheHitMetric(entry.measured ? entry.ratio : null, formatNumber, t);
        return (
          <div
            key={entry.providerKind}
            data-testid={`tenant-hud-cache-provider-${entry.providerKind}`}
            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "11.5px", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}
          >
            <span style={{ color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {entry.providerKind}
            </span>
            <span style={{ color: formatted.accent, fontWeight: FONT_WEIGHT_BOLD, flexShrink: 0 }}>
              {formatted.value}
            </span>
          </div>
        );
      })}
    </div>
  );
};

export const SessionHudView: React.FC<{ data: SessionMetricsData }> = ({ data }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const hasActualTokens = data.providerActualTurns > 0;
  const cacheHit = formatCacheHitMetric(hasActualTokens ? data.cacheHitRatio : null, formatNumber, t);
  const providerCacheEntries = aggregateCacheHitByProvider(data.modelBreakdown ?? []);
  const walAccent = data.walWriteP95Ms <= WAL_P95_BUDGET_MS ? "var(--state-success)" : "var(--state-warning)";
  const estIn = data.estimatedInputTokens ?? 0;
  const estOut = data.estimatedOutputTokens ?? 0;
  const estCached = data.estimatedCachedTokens ?? 0;
  const hasEstimatedTokens = estIn > 0 || estOut > 0;
  const totalTokens = data.totalTokens ?? (hasActualTokens
    ? data.cachedInputTokens + data.uncachedInputTokens + data.outputTokens
    : estIn + estOut);
  const totalExCache = data.totalTokensExCache ?? (hasActualTokens
    ? data.uncachedInputTokens + data.outputTokens
    : Math.max(0, estIn - estCached) + estOut);
  const totalLabelSuffix = hasActualTokens && hasEstimatedTokens
    ? ` (${t("harnessTelemetry.sourceProviderActual", "Provider Actual")})`
    : !hasActualTokens && (hasEstimatedTokens || totalTokens > 0)
      ? ` (${t("harnessTelemetry.sourceEstimated", "Estimated")})`
      : "";
  const cards = [
    { id: "cache-hit-value", label: t("harnessTelemetry.cacheHitRatio", "Cache Hit Ratio"), ...cacheHit },
    { id: "total-tokens", label: `${t("harnessTelemetry.totalTokensLabel", "Total Used Tokens")}${totalLabelSuffix}`, value: formatNumber(totalTokens), accent: "var(--text-primary)" },
    { id: "total-tokens-ex-cache", label: `${t("harnessTelemetry.totalTokensExCacheLabel", "Total Tokens (ex. KV Cache)")}${totalLabelSuffix}`, value: formatNumber(totalExCache), accent: "var(--state-info)" },
    { id: "branch-epoch", label: t("harnessTelemetry.activeBranchEpoch", "Branch Epoch"), value: `#${formatNumber(data.activeBranchEpoch)}`, accent: "var(--text-primary)" },
    { id: "turns-summary", label: t("harnessTelemetry.turnsActiveSuperseded", "Active / Superseded Turns"), value: `${formatNumber(data.activeTurns)} / ${formatNumber(data.supersededTurns)}`, accent: "var(--text-primary)" },
    { id: "wal-p95", label: t("harnessTelemetry.walWriteP95", "WAL Write p95"), value: `${formatNumber(data.walWriteP95Ms, PERCENT_DECIMALS)} ms`, accent: walAccent },
    { id: "retention", label: t("harnessTelemetry.retentionUsage", "Telemetry Retention"), value: `${formatNumber(data.retentionCount)} / ${formatNumber(data.retentionLimit)}`, accent: "var(--text-primary)" },
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div className="plugin-eco-actions" style={{ justifyContent: "space-between" }}>
        <div className="plugin-eco-actions" style={{ gap: "6px" }}>
          <span className="plugin-eco-badge" data-testid="tenant-hud-schema-version">
            {`${t("harnessTelemetry.schemaVersionLabel", "Schema")} v${formatNumber(data.telemetrySchemaVersion)}`}
          </span>
          <span className="plugin-eco-badge" data-testid="tenant-hud-source-badge" style={SOURCE_STYLE_MAP[data.telemetrySource]}>
            <BrandIcon name="shield-check" size={BADGE_ICON_SIZE} strokeWidth={ICON_STROKE_WIDTH} color={SOURCE_STYLE_MAP[data.telemetrySource].color} />
            <span>{resolveSourceLabel(data.telemetrySource, t)}</span>
          </span>
        </div>
        <span className="plugin-eco-meta" style={{ fontVariantNumeric: "tabular-nums" }}>
          {`${t("harnessTelemetry.sessionLabel", "Session")}: ${data.sessionId}`}
        </span>
      </div>
      <div data-pattern="MetricLine-5.10" data-testid="tenant-hud-metric-line" style={METRIC_STRIP_STYLE}>
        {cards.map((c) => (
          <div key={c.id} data-testid={`tenant-hud-${c.id}`} style={METRIC_CARD_STYLE}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <span className="plugin-eco-meta">{c.label}</span>
              <MetricInfoPopover metricId={c.id} label={c.label} guide={resolveMetricGuide(c.id, t)} />
            </div>
            {c.id === "cache-hit-value" && providerCacheEntries.length > 0 ? (
              <SessionProviderCacheBreakdown entries={providerCacheEntries} />
            ) : (
              <span style={{ ...METRIC_VALUE_STYLE, color: c.accent }}>{c.value}</span>
            )}
          </div>
        ))}
      </div>
      <div className="plugin-eco-meta" data-testid="tenant-hud-token-breakdown" style={{ fontVariantNumeric: "tabular-nums" }}>
        {`${t("harnessTelemetry.cachedTokensLabel", "Cached Input")}: ${formatNumber(data.cachedInputTokens)} · ${t("harnessTelemetry.uncachedTokensLabel", "Uncached Input")}: ${formatNumber(data.uncachedInputTokens)} · ${t("harnessTelemetry.outputTokensLabel", "Output")}: ${formatNumber(data.outputTokens)} · ${t("harnessTelemetry.providerActualTurnsLabel", "Provider Actual")}: ${formatNumber(data.providerActualTurns)} · ${t("harnessTelemetry.unmeasuredCliTurnsLabel", "Unmeasured CLI")}: ${formatNumber(data.unmeasuredCliTurns)}`}
      </div>
      {(estIn > 0 || estOut > 0) && (
        <div className="plugin-eco-meta" data-testid="tenant-hud-estimated-token-note" style={{ fontVariantNumeric: "tabular-nums" }}>
          {`${t("harnessTelemetry.estimatedCliTokensLabel", "Estimated CLI Tokens (not billed)")}: ${formatNumber(estIn)} in / ${formatNumber(estOut)} out · ${formatNumber(estCached)} cached`}
        </div>
      )}
      {data.decisionSummary && <DecisionSummaryCard summary={data.decisionSummary} />}
      <ModelBreakdownTable rows={data.modelBreakdown ?? []} />
    </div>
  );
};

const CacheMissRow: React.FC<{ event: CacheMissEvent }> = ({ event }) => {
  const { t } = useTranslation();
  const { formatNumber, formatTime } = useFormatter();
  return (
    <tr data-testid={`tenant-hud-miss-row-${event.id}`}>
      <td style={TABLE_CELL_STYLE}>#{formatNumber(event.turnSeqNo)}</td>
      <td style={TABLE_CELL_STYLE}>
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span style={{ fontWeight: FONT_WEIGHT_SEMIBOLD }}>{resolveMissCauseLabel(event.cause, t)}</span>
          <span className="plugin-eco-meta">{event.detail}</span>
        </div>
      </td>
      <td style={TABLE_CELL_STYLE}>
        <span className="plugin-eco-badge" data-testid={`tenant-hud-miss-severity-${event.id}`} style={SEVERITY_STYLE_MAP[event.severity]}>
          {resolveSeverityLabel(event.severity, t)}
        </span>
      </td>
      <td style={TABLE_CELL_STYLE}>{formatNumber(event.lostCachedTokens)}</td>
      <td style={TABLE_CELL_STYLE}>{formatTime(event.occurredAtMs)}</td>
    </tr>
  );
};

export const CacheMissInspectorView: React.FC<{ data: CacheMissInspectorData }> = ({ data }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  if (data.events.length === 0) {
    return (
      <div className="plugin-eco-state-box" data-testid="tenant-hud-misses-empty">
        {t("harnessTelemetry.noMissEvents", "No KV-cache invalidation events recorded for this session.")}
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div className="plugin-eco-meta">{`${t("harnessTelemetry.totalMissEventsLabel", "Invalidation Events")}: ${formatNumber(data.totalMissEvents)}`}</div>
      <div style={{ overflowX: "auto", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-xs)" }}>
        <table data-pattern="DataTableView-5.21" data-testid="tenant-hud-misses-table" style={{ width: "100%", borderCollapse: "collapse", backgroundColor: "var(--bg-workspace)" }}>
          <thead>
            <tr>
              <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colTurnSeq", "Turn")}</th>
              <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colMissCause", "Cause & Detail")}</th>
              <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colSeverity", "Severity")}</th>
              <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colLostTokens", "Lost Cached Tokens")}</th>
              <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colOccurredAt", "Time")}</th>
            </tr>
          </thead>
          <tbody>{data.events.map((ev) => <CacheMissRow key={ev.id} event={ev} />)}</tbody>
        </table>
      </div>
    </div>
  );
};

export const FinopsCounterfactualView: React.FC<{ data: FinopsCounterfactualData }> = ({ data }) => {
  const { t } = useTranslation();
  const { formatCurrency, formatNumber } = useFormatter();
  const cards = [
    { id: "finops-actual", label: t("harnessTelemetry.finopsActualUsd", "Actual Billed Input"), value: formatCurrency(data.actualBilledInputUsd, "USD"), accent: "var(--text-primary)" },
    { id: "finops-baseline", label: t("harnessTelemetry.finopsBaselineUsd", "Uncached Baseline"), value: formatCurrency(data.uncachedBaselineInputUsd, "USD"), accent: "var(--text-secondary)" },
    { id: "finops-savings", label: t("harnessTelemetry.finopsSavingsUsd", "Estimated Savings"), value: formatCurrency(data.estimatedSavingsUsd, "USD"), accent: "var(--state-success)" },
    { id: "finops-reduction", label: t("harnessTelemetry.finopsReductionPct", "Cost Reduction"), value: `${formatNumber(data.costReductionPct, PERCENT_DECIMALS)}%`, accent: "var(--state-info)" },
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div className="plugin-eco-actions" style={{ justifyContent: "space-between" }}>
        <span className="plugin-eco-badge" data-testid="tenant-hud-finops-source-badge" style={SUCCESS_BADGE_STYLE}>
          <BrandIcon name="trending-up" size={BADGE_ICON_SIZE} strokeWidth={ICON_STROKE_WIDTH} color="var(--state-success)" />
          <span>{t("harnessTelemetry.finopsProviderOnlyBadge", "Provider actuals only")}</span>
        </span>
        <span className="plugin-eco-meta" data-testid="tenant-hud-finops-excluded" style={{ fontVariantNumeric: "tabular-nums" }}>
          {t("harnessTelemetry.finopsExcludedSummary", "{{included}} provider-actual turns · {{excluded}} unmeasured CLI turns excluded", {
            included: formatNumber(data.providerActualTurns),
            excluded: formatNumber(data.unmeasuredCliTurnsExcluded),
          })}
        </span>
      </div>
      <div data-pattern="MetricLine-5.10" data-testid="tenant-hud-finops-metrics" style={METRIC_STRIP_STYLE}>
        {cards.map((c) => (
          <div key={c.id} data-testid={`tenant-hud-${c.id}`} style={METRIC_CARD_STYLE}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <span className="plugin-eco-meta">{c.label}</span>
              <MetricInfoPopover metricId={c.id} label={c.label} guide={resolveMetricGuide(c.id, t)} />
            </div>
            <span style={{ ...METRIC_VALUE_STYLE, color: c.accent }}>{c.value}</span>
          </div>
        ))}
      </div>
      <div className="plugin-eco-meta" data-testid="tenant-hud-finops-source-note" style={{ fontVariantNumeric: "tabular-nums" }}>
        {`${t("harnessTelemetry.cachedTokensLabel", "Cached Input")}: ${formatNumber(data.cachedInputTokens)} · ${t("harnessTelemetry.uncachedTokensLabel", "Uncached Input")}: ${formatNumber(data.uncachedInputTokens)} · ${resolveFinopsSourceNote(data.sourceNote, t)}`}
      </div>
    </div>
  );
};
