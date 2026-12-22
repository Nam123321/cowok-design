// @story 16.3
// @implements AC-04, AC-05 (Local Harness Observability UI & Opt-In Sanitized Ticket Preview Drawer)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { MetricInfoPopover } from "../../components/ui/MetricInfoPopover";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import { resolveMetricGuide } from "./metric-guides";
import type {
  HarnessMetricsBreakdownRow,
  HarnessMetricsData,
  HarnessMetricsScope,
  HarnessMetricsSummary,
  ProviderCacheBreakdownRow,
  SanitizedTicketPreviewData,
} from "../../lib/validations/harness-telemetry";
import { type HarnessTelemetryPort, useHarnessTelemetry } from "./hooks/useHarnessTelemetry";
import { SanitizedTicketPreviewDrawer } from "./SanitizedTicketPreviewDrawer";
import "./plugins.css";

const ICON_SIZE = 14;
const PROBE_ICON_SIZE = 11;
const FONT_WEIGHT_BOLD = 700;
const PERCENT_DECIMALS = 1;
const PERCENT_SCALE = 100;
const GOOD_HIT_RATE = 75;
const WARN_DRIFT_RATE = 15;

export interface HarnessTelemetryPanelProps {
  projectId: string;
  initialScope?: HarnessMetricsScope;
  initialMetrics?: HarnessMetricsData | null;
  initialPreview?: SanitizedTicketPreviewData | null;
  port?: HarnessTelemetryPort;
}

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

function normalizeRatePercent(rate: number): number {
  return rate <= 1 ? rate * PERCENT_SCALE : rate;
}

function buildMetricItems(
  summary: HarnessMetricsSummary,
  formatNumber: (v: number, decimals?: number) => string,
  t: (key: string, fallback: string) => string
) {
  const hitPct = normalizeRatePercent(summary.turnFirstTryHitRate ?? summary.firstTryHitRate);
  const reReqPct = normalizeRatePercent(summary.reRequestRate);
  const legacyDriftPct = normalizeRatePercent(summary.primaryGoalDriftRate);
  const hasV2Drift =
    summary.schemaV2DriftRate !== null
    && summary.schemaV2DriftRate !== undefined
    && (summary.schemaV2Turns ?? 0) > 0;
  const v2DriftPct = hasV2Drift ? normalizeRatePercent(summary.schemaV2DriftRate!) : legacyDriftPct;
  const primaryDriftPct = hasV2Drift ? v2DriftPct : legacyDriftPct;
  const driftValue = hasV2Drift
    ? `${formatNumber(v2DriftPct, PERCENT_DECIMALS)}% (all: ${formatNumber(legacyDriftPct, PERCENT_DECIMALS)}%)`
    : `${formatNumber(legacyDriftPct, PERCENT_DECIMALS)}%`;
  const cachePct = normalizeRatePercent(summary.cacheHitRatio);
  const cacheUnmeasured = summary.cacheHitMeasured === false;
  return [
    {
      id: "first-try-hit",
      label: t("harnessTelemetry.firstTryHitRate", "First-Try Hit Rate"),
      value: `${formatNumber(hitPct, PERCENT_DECIMALS)}%`,
      accent: hitPct >= GOOD_HIT_RATE ? "var(--state-success)" : "var(--state-warning)",
    },
    {
      id: "re-request",
      label: t("harnessTelemetry.reRequestRate", "Re-Request Rate"),
      value: `${formatNumber(reReqPct, PERCENT_DECIMALS)}%`,
      accent: "var(--text-primary)",
    },
    {
      id: "groping",
      label: t("harnessTelemetry.gropingCount", "Groping Events"),
      value: formatNumber(summary.gropingCount),
      accent: summary.gropingCount > 0 ? "var(--state-warning)" : "var(--state-success)",
    },
    {
      id: "drift",
      label: t("harnessTelemetry.primaryGoalDrift", "Primary Goal Drift"),
      value: driftValue,
      accent: primaryDriftPct > WARN_DRIFT_RATE ? "var(--state-danger)" : "var(--state-success)",
    },
    {
      id: "cache-hit",
      label: t("harnessTelemetry.cacheHitRatio", "Cache Hit Ratio"),
      value: cacheUnmeasured
        ? t("harnessTelemetry.cacheHitUnmeasuredNa", "N/A (CLI)")
        : `${formatNumber(cachePct, PERCENT_DECIMALS)}%`,
      accent: cacheUnmeasured ? "var(--state-info)" : "var(--action-primary)",
    },
    {
      id: "latency",
      label: t("harnessTelemetry.latencyP50P95", "Latency p50 / p95"),
      value: `${formatNumber(summary.p50LatencyMs)} / ${formatNumber(summary.p95LatencyMs)} ms`,
      accent: "var(--text-primary)",
    },
  ];
}

const ProviderCacheHitList: React.FC<{
  entries: readonly ProviderCacheBreakdownRow[];
}> = ({ entries }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  return (
    <div data-testid="harness-cache-by-provider" style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
      {entries.map((entry) => {
        const pct = entry.cacheHitRatio !== null ? normalizeRatePercent(entry.cacheHitRatio) : null;
        const accent = !entry.measured || pct === null
          ? "var(--state-info)"
          : pct >= 65
            ? "var(--state-success)"
            : "var(--state-warning)";
        const label = !entry.measured || pct === null
          ? t("harnessTelemetry.cacheHitUnmeasuredNa", "N/A (CLI)")
          : `${formatNumber(pct, PERCENT_DECIMALS)}%`;
        return (
          <div
            key={entry.providerKind}
            data-testid={`harness-cache-provider-${entry.providerKind}`}
            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", fontSize: "11.5px", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}
          >
            <span style={{ color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {entry.providerKind}
            </span>
            <span style={{ color: accent, fontWeight: FONT_WEIGHT_BOLD, flexShrink: 0 }}>{label}</span>
          </div>
        );
      })}
    </div>
  );
};

const TelemetryMetricStrip: React.FC<{
  summary: HarnessMetricsSummary;
  cacheByProvider?: ProviderCacheBreakdownRow[];
}> = ({ summary, cacheByProvider = [] }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const items = buildMetricItems(summary, formatNumber, t);
  const probeTooltip = t(
    "harnessTelemetry.statelessProbeTooltip",
    "Stateless CLI health probes bypass prompt caching and report 0% cache hit by design."
  );
  const probeBadgeText = t(
    "harnessTelemetry.statelessProbeBadge",
    "0% Stateless CLI Probe ({{count}}) — expected, not cache regression"
  ).replace("{{count}}", formatNumber(summary.statelessProbeCount));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div data-pattern="MetricLine-5.10" data-testid="harness-metric-line" style={METRIC_STRIP_STYLE}>
        {items.map((item) => (
          <div key={item.id} data-testid={`harness-metric-${item.id}`} style={METRIC_CARD_STYLE}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <span className="plugin-eco-meta">{item.label}</span>
              <MetricInfoPopover metricId={item.id} label={item.label} guide={resolveMetricGuide(item.id, t)} />
            </div>
            {item.id === "cache-hit" && cacheByProvider.length > 0 ? (
              <ProviderCacheHitList entries={cacheByProvider} />
            ) : (
              <span style={{ ...METRIC_VALUE_STYLE, color: item.accent }}>{item.value}</span>
            )}
          </div>
        ))}
      </div>
      <div className="plugin-eco-actions" style={{ justifyContent: "space-between" }}>
        <span className="plugin-eco-meta" style={{ fontVariantNumeric: "tabular-nums" }}>
          {`${t("harnessTelemetry.tokenSummaryLabel", "Tokens")}: ${formatNumber(summary.tokensIn)} ${t("harnessTelemetry.tokensInUnit", "in")} / ${formatNumber(summary.tokensOut)} ${t("harnessTelemetry.tokensOutUnit", "out")} · ${formatNumber(summary.cachedTokens)} ${t("harnessTelemetry.tokensCachedUnit", "cached")} · ${summary.turnCount ? `${formatNumber(summary.turnCount)} ${t("harnessTelemetry.colTurns", "turns").toLowerCase()} (` : ""}${formatNumber(summary.totalEvents)} ${t("harnessTelemetry.eventsUnit", "events")}${summary.turnCount ? ")" : ""}`}
        </span>
        {summary.statelessProbeCount > 0 && (
          <span className="plugin-eco-badge plugin-eco-badge-warning" data-testid="harness-stateless-probe-badge" title={probeTooltip}>
            <BrandIcon name="shield-alert" size={PROBE_ICON_SIZE} color="var(--state-warning)" />
            <span>{probeBadgeText}</span>
          </span>
        )}
      </div>
    </div>
  );
};

const BreakdownTableRow: React.FC<{ row: HarnessMetricsBreakdownRow }> = ({ row }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const isCustomPrivate = row.visibilityBucket === "custom_private";
  return (
    <tr data-testid={`harness-breakdown-row-${row.entityId}`}>
      <td style={TABLE_CELL_STYLE}>
        <div className="plugin-eco-actions" style={{ gap: "6px" }}>
          <span className="plugin-eco-badge">{row.entityKind}</span>
          <span className="plugin-eco-slug">{row.entityId}</span>
          {isCustomPrivate && (
            <span className="plugin-eco-badge plugin-eco-badge-warning" data-testid={`harness-custom-private-badge-${row.entityId}`}>
              {t("harnessTelemetry.customPrivateBucket", "custom_private")}
            </span>
          )}
        </div>
      </td>
      <td style={TABLE_CELL_STYLE}>{formatNumber(row.usageCount)} ({formatNumber(row.usageSharePct, PERCENT_DECIMALS)}%)</td>
      <td style={TABLE_CELL_STYLE}>{formatNumber(row.firstTryHits)}</td>
      <td style={TABLE_CELL_STYLE}>{formatNumber(row.reRequests)}</td>
      <td style={TABLE_CELL_STYLE}>{formatNumber(row.gropingErrors)}</td>
      <td style={TABLE_CELL_STYLE}>{formatNumber(row.appliedCount)}</td>
      <td style={TABLE_CELL_STYLE}>{formatNumber(row.avgLatencyMs)} ms</td>
    </tr>
  );
};

const TelemetryBreakdownTable: React.FC<{ rows: HarnessMetricsBreakdownRow[] }> = ({ rows }) => {
  const { t } = useTranslation();
  if (rows.length === 0) {
    return (
      <div className="plugin-eco-state-box" data-testid="harness-telemetry-empty">
        {t("harnessTelemetry.emptyBreakdown", "No plugin, skill, tool, or lesson events recorded in this scope yet.")}
      </div>
    );
  }
  return (
    <div style={{ overflowX: "auto", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-xs)" }}>
      <table data-pattern="DataTableView-5.21" data-testid="harness-plugin-usage-table" style={{ width: "100%", borderCollapse: "collapse", backgroundColor: "var(--bg-workspace)" }}>
        <thead>
          <tr>
            <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colEntity", "Capability")}</th>
            <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colUsage", "Usage (Share)")}</th>
            <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colHits", "1st-Try Hits")}</th>
            <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colReReq", "Re-Requests")}</th>
            <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colGroping", "Groping")}</th>
            <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colApplied", "Applied")}</th>
            <th style={TABLE_CELL_STYLE}>{t("harnessTelemetry.colLatency", "Avg Latency")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => <BreakdownTableRow key={`${row.entityKind}:${row.entityId}`} row={row} />)}
        </tbody>
      </table>
    </div>
  );
};

const TelemetryScopeToolbar: React.FC<{
  scope: HarnessMetricsScope;
  loading: boolean;
  onScopeChange: (next: HarnessMetricsScope) => void;
  onRefresh: () => void;
  onOpenTicketDrawer: () => void;
}> = ({ scope, loading, onScopeChange, onRefresh, onOpenTicketDrawer }) => {
  const { t } = useTranslation();
  return (
    <div className="plugin-eco-header" style={{ flexWrap: "wrap" }}>
      <div className="plugin-eco-title-group">
        <BrandIcon name="activity" size={ICON_SIZE} color="var(--action-primary)" />
        <h3 className="plugin-eco-title">{t("harnessTelemetry.panelTitle", "Harness Observability & JIT Efficiency")}</h3>
      </div>
      <div className="plugin-eco-actions">
        <div className="plugin-eco-tabs" role="group" data-pattern="AdvancedFilterBar-5.22" data-testid="harness-telemetry-scope-filter" aria-label={t("harnessTelemetry.scopeFilterAria", "Telemetry Scope")}>
          <button type="button" className={`plugin-eco-tab ${scope === "project" ? "plugin-eco-tab-active" : ""}`} data-testid="harness-scope-btn-project" onClick={() => onScopeChange("project")}>
            {t("harnessTelemetry.scopeProject", "Project")}
          </button>
          <button type="button" className={`plugin-eco-tab ${scope === "global" ? "plugin-eco-tab-active" : ""}`} data-testid="harness-scope-btn-global" onClick={() => onScopeChange("global")}>
            {t("harnessTelemetry.scopeGlobal", "Global Workspace")}
          </button>
        </div>
        <button type="button" className="plugin-eco-btn" data-testid="harness-telemetry-refresh-btn" disabled={loading} onClick={onRefresh}>
          {t("harnessTelemetry.refreshBtn", "Refresh")}
        </button>
        <button type="button" className="plugin-eco-btn plugin-eco-btn-primary" data-testid="open-sanitized-ticket-preview-btn" onClick={onOpenTicketDrawer}>
          {t("harnessTelemetry.previewTicketBtn", "Sanitized Diagnostic Ticket")}
        </button>
      </div>
    </div>
  );
};

const TelemetryPanelBody: React.FC<{
  metrics: HarnessMetricsData | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}> = ({ metrics, loading, error, onRefresh }) => {
  const { t } = useTranslation();
  return (
    <>
      {error && (
        <div className="plugin-eco-error-box" role="alert" data-testid="harness-telemetry-error">
          <span>{error}</span>
          <button type="button" className="plugin-eco-btn" onClick={onRefresh}>
            {t("learn.retryBtn", "Retry")}
          </button>
        </div>
      )}
      {loading && !metrics && (
        <div className="plugin-eco-state-box" data-testid="harness-telemetry-loading">
          {t("harnessTelemetry.loadingState", "Loading local harness telemetry...")}
        </div>
      )}
      {metrics && (
        <>
          <TelemetryMetricStrip summary={metrics.summary} cacheByProvider={metrics.cacheByProvider} />
          <TelemetryBreakdownTable rows={metrics.breakdown} />
        </>
      )}
    </>
  );
};

export const HarnessTelemetryPanel: React.FC<HarnessTelemetryPanelProps> = ({
  projectId,
  initialScope = "project",
  initialMetrics,
  initialPreview,
  port,
}) => {
  const { t } = useTranslation();
  const ctrl = useHarnessTelemetry({ projectId, initialScope, initialMetrics, initialPreview, port });
  const handleRefresh = () => { ctrl.refresh().catch(() => undefined); };
  const handleOpenDrawer = () => { ctrl.ticket.openPreviewDrawer().catch(() => undefined); };
  const handleRescrub = () => { ctrl.ticket.loadPreview().catch(() => undefined); };
  const handleSubmitTicket = () => { ctrl.ticket.submitTicket().catch(() => undefined); };

  return (
    <section className="plugin-eco-section" data-ff-id="harness-telemetry-panel" data-testid="harness-telemetry-panel">
      <TelemetryScopeToolbar scope={ctrl.scope} loading={ctrl.loading} onScopeChange={ctrl.setScope} onRefresh={handleRefresh} onOpenTicketDrawer={handleOpenDrawer} />
      <div className="plugin-eco-meta" data-testid="harness-local-privacy-notice">
        {t("harnessTelemetry.localOnlyNotice", "Local telemetry never leaves this device unless Opt-In is enabled and you confirm a scrubbed payload.")}
      </div>
      <TelemetryPanelBody metrics={ctrl.metrics} loading={ctrl.loading} error={ctrl.error} onRefresh={handleRefresh} />
      <SanitizedTicketPreviewDrawer
        isOpen={ctrl.ticket.drawerOpen}
        preview={ctrl.ticket.preview}
        loading={ctrl.ticket.previewLoading}
        error={ctrl.ticket.previewError}
        noteDraft={ctrl.ticket.noteDraft}
        confirmed={ctrl.ticket.confirmed}
        submitting={ctrl.ticket.submitting}
        submitResult={ctrl.ticket.submitResult}
        onClose={ctrl.ticket.closePreviewDrawer}
        onNoteChange={ctrl.ticket.setNoteDraft}
        onRescrub={handleRescrub}
        onConfirmedChange={ctrl.ticket.setConfirmed}
        onSubmit={handleSubmitTicket}
      />
    </section>
  );
};
