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
  FinopsCounterfactualData, SessionMetricsData, TelemetrySource,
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

export const SessionHudView: React.FC<{ data: SessionMetricsData }> = ({ data }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const cacheHit = formatCacheHitMetric(data.cacheHitRatio, formatNumber, t);
  const walAccent = data.walWriteP95Ms <= WAL_P95_BUDGET_MS ? "var(--state-success)" : "var(--state-warning)";
  const cards = [
    { id: "cache-hit-value", label: t("harnessTelemetry.cacheHitRatio", "Cache Hit Ratio"), ...cacheHit },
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
            <span style={{ ...METRIC_VALUE_STYLE, color: c.accent }}>{c.value}</span>
          </div>
        ))}
      </div>
      <div className="plugin-eco-meta" data-testid="tenant-hud-token-breakdown" style={{ fontVariantNumeric: "tabular-nums" }}>
        {`${t("harnessTelemetry.cachedTokensLabel", "Cached Input")}: ${formatNumber(data.cachedInputTokens)} · ${t("harnessTelemetry.uncachedTokensLabel", "Uncached Input")}: ${formatNumber(data.uncachedInputTokens)} · ${t("harnessTelemetry.outputTokensLabel", "Output")}: ${formatNumber(data.outputTokens)} · ${t("harnessTelemetry.providerActualTurnsLabel", "Provider Actual")}: ${formatNumber(data.providerActualTurns)} · ${t("harnessTelemetry.unmeasuredCliTurnsLabel", "Unmeasured CLI")}: ${formatNumber(data.unmeasuredCliTurns)}`}
      </div>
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
