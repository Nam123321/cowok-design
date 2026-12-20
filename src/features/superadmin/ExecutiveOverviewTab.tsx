// @story 16.5
// @implements AC-03, AC-04 (SuperAdmin Executive Overview — Lifecycle KPIs, Activity SLOs, Time-Series & k>=5 Cohort Tables)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type {
  ExecutiveCohortBucket,
  ExecutiveWindow,
  SuperAdminExecutiveAnalytics,
} from "../../lib/validations/cloud-admin-analytics";
import { ActivityTimeSeriesChart } from "./ActivityTimeSeriesChart";

export interface ExecutiveOverviewTabProps {
  analytics: SuperAdminExecutiveAnalytics | null;
  windowRange: ExecutiveWindow;
  loading: boolean;
  error: string | null;
  onWindowChange: (nextWindow: ExecutiveWindow) => void;
  onRefresh: () => void;
}

const WINDOWS: readonly ExecutiveWindow[] = ["24h", "7d", "30d", "90d"];
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_BOLD = 700;
const ICON_SIZE_SM = 15;
const COL_SPAN_COHORT = 4;
const DEFAULT_K_ANON = 5;
const ONE_DECIMAL = 1;
const TWO_DECIMALS = 2;
const DEFAULT_CRASH_FREE_PCT = 100;
const CRASH_FREE_WARN_THRESHOLD = 99;
const ERROR_RATE_DANGER_THRESHOLD = 5;

const CARD_STYLE: React.CSSProperties = {
  backgroundColor: "var(--bg-card, var(--bg-surface))",
  border: "1px solid var(--border-default)",
  borderRadius: "10px",
  padding: "16px",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

const KPI_CELL_STYLE: React.CSSProperties = {
  padding: "10px 12px",
  borderRadius: "8px",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-workspace)",
  display: "flex",
  flexDirection: "column",
  gap: "4px",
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

interface KpiBox {
  id: string;
  label: string;
  value: string;
  sublabel?: string;
  accent?: string;
  testId?: string;
}

type TranslateFn = (k: string, d?: string) => string;
type FormatNumFn = (v: number, decimals?: number) => string;

function formatPlanSummary(
  lifecycle: SuperAdminExecutiveAnalytics["userLifecycle"] | undefined,
  formatNumber: FormatNumFn
): string | undefined {
  const breakdown = lifecycle?.planBreakdown;
  if (!breakdown || breakdown.length === 0) return undefined;
  const nonZero = breakdown.filter((p) => p.usersCount > 0);
  if (nonZero.length > 0) {
    return nonZero.map((p) => `${p.planTier}: ${formatNumber(p.usersCount)}`).join(" · ");
  }
  return `${breakdown[0].planTier}: ${formatNumber(breakdown[0].usersCount)}`;
}

function buildLifecycleBoxes(
  lifecycle: SuperAdminExecutiveAnalytics["userLifecycle"] | undefined,
  t: TranslateFn,
  formatNumber: FormatNumFn
): KpiBox[] {
  const planSummary = formatPlanSummary(lifecycle, formatNumber);
  const retD1 = formatNumber(lifecycle?.retentionD1Pct ?? 0, ONE_DECIMAL);
  const retD7 = formatNumber(lifecycle?.retentionD7Pct ?? 0, ONE_DECIMAL);
  const retD30 = formatNumber(lifecycle?.retentionD30Pct ?? 0, ONE_DECIMAL);
  return [
    { id: "installed-devices", label: t("superadmin.executive.kpiTotalInstalled", "Total Installed Devices"), value: formatNumber(lifecycle?.totalInstalledDevices ?? 0), sublabel: `+${formatNumber(lifecycle?.newInstallsWindow ?? 0)} ${t("superadmin.executive.newInWindow", "new in window")}` },
    { id: "logged-in-users", label: t("superadmin.executive.kpiLoggedIn", "Logged-in / BYOS Users"), value: formatNumber(lifecycle?.loggedInUsers ?? 0), sublabel: t("superadmin.executive.byosOrLicensed", "Connected accounts") },
    { id: "licensed-users", label: t("superadmin.executive.kpiLicensed", "Licensed Users"), value: formatNumber(lifecycle?.licensedUsers ?? 0), sublabel: planSummary },
    { id: "dau-wau-mau", label: t("superadmin.executive.kpiDauWauMau", "DAU / WAU / MAU"), value: `${formatNumber(lifecycle?.dau ?? 0)} / ${formatNumber(lifecycle?.wau ?? 0)} / ${formatNumber(lifecycle?.mau ?? 0)}`, sublabel: t("superadmin.executive.activeDevices", "Active unique installs") },
    { id: "stickiness", label: t("superadmin.executive.kpiStickiness", "Stickiness (DAU/MAU)"), value: `${formatNumber(lifecycle?.stickinessPct ?? 0, ONE_DECIMAL)}%`, accent: "var(--action-primary)", sublabel: t("superadmin.executive.engagementRatio", "Daily-to-monthly ratio") },
    { id: "retention", testId: "executive-retention-strip", label: t("superadmin.executive.kpiRetention", "Cohort Retention (D1 / D7 / D30)"), value: `${retD1}% / ${retD7}% / ${retD30}%`, accent: "var(--state-success)", sublabel: t("superadmin.executive.cohortRetentionHint", "Eligible day-cohort return rate") },
  ];
}

function buildTtftBox(
  ttft: SuperAdminExecutiveAnalytics["activitySummary"]["ttftPercentiles"],
  t: TranslateFn,
  formatNumber: FormatNumFn
): KpiBox {
  const sampleCount = ttft?.sampleCount ?? 0;
  const value =
    ttft && sampleCount > 0
      ? `${formatNumber(ttft.p50Ms)} / ${formatNumber(ttft.p95Ms)} / ${formatNumber(ttft.p99Ms)} ms`
      : "—";
  return {
    id: "ttft-percentiles",
    testId: "exec-kpi-ttft-percentiles",
    label: t("superadmin.executive.kpiTtftPercentiles", "TTFT (p50 / p95 / p99)"),
    value,
    accent: "var(--state-info, var(--action-primary))",
    sublabel: `${formatNumber(sampleCount)} ${t("superadmin.executive.ttftSamplesLabel", "histogram samples")}`,
  };
}

function buildActivityBoxes(
  activity: SuperAdminExecutiveAnalytics["activitySummary"] | undefined,
  t: TranslateFn,
  formatNumber: FormatNumFn
): KpiBox[] {
  const crashFreePct = activity?.crashFreeSessionPct ?? DEFAULT_CRASH_FREE_PCT;
  const errorPct = activity?.errorRatePct ?? 0;
  return [
    {
      id: "total-transactions",
      label: t("superadmin.executive.kpiTransactions", "Total Transactions"),
      value: formatNumber(activity?.totalTransactions ?? 0),
      sublabel: `${formatNumber(activity?.exportsCount ?? 0)} ${t("superadmin.executive.exportsLabel", "exports")}`,
    },
    {
      id: "ai-turns",
      label: t("superadmin.executive.kpiAiTurns", "AI Turns"),
      value: formatNumber(activity?.totalAiTurns ?? 0),
      sublabel: `${formatNumber(activity?.activeSessions ?? 0)} ${t("superadmin.executive.sessionsLabel", "sessions")}`,
    },
    {
      id: "tx-per-user",
      label: t("superadmin.executive.kpiTxPerUser", "Tx / Active User"),
      value: formatNumber(activity?.transactionsPerActiveUser ?? 0, TWO_DECIMALS),
      sublabel: t("superadmin.executive.avgWorkload", "Transactions per active install"),
    },
    {
      id: "active-time",
      label: t("superadmin.executive.kpiActiveTime", "Median / Total Active Time"),
      value: `${formatNumber(activity?.medianActiveMinutes ?? 0, ONE_DECIMAL)}m / ${formatNumber(activity?.totalActiveHours ?? 0, ONE_DECIMAL)}h`,
      sublabel: t("superadmin.executive.sessionDuration", "Median session & cumulative hours"),
    },
    {
      id: "crash-free",
      label: t("superadmin.executive.kpiCrashFree", "Crash-Free Sessions"),
      value: `${formatNumber(crashFreePct, ONE_DECIMAL)}%`,
      accent: crashFreePct < CRASH_FREE_WARN_THRESHOLD ? "var(--state-warning)" : "var(--state-success)",
      sublabel: t("superadmin.executive.stabilityTarget", "Target ≥ 99.5%"),
    },
    {
      id: "p95-latency",
      label: t("superadmin.executive.kpiLatencyError", "P95 Latency & Error Rate"),
      value: `${formatNumber(activity?.p95LatencyMs ?? 0)} ms · ${formatNumber(errorPct, TWO_DECIMALS)}%`,
      accent: errorPct > ERROR_RATE_DANGER_THRESHOLD ? "var(--state-danger)" : "var(--text-primary)",
      sublabel: t("superadmin.executive.sloMonitor", "Window 95th percentile"),
    },
    buildTtftBox(activity?.ttftPercentiles, t, formatNumber),
  ];
}

function KpiGridBand({ title, boxes, testId }: { title: string; boxes: KpiBox[]; testId: string }) {
  return (
    <div style={CARD_STYLE} data-testid={testId} data-pattern="MetricLine-5.10">
      <strong style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>{title}</strong>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: "10px" }}>
        {boxes.map((box) => (
          <div key={box.id} style={KPI_CELL_STYLE} data-testid={box.testId ?? `exec-kpi-${box.id}`}>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{box.label}</span>
            <strong style={{ fontSize: "16px", fontWeight: FONT_WEIGHT_BOLD, color: box.accent ?? "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
              {box.value}
            </strong>
            {box.sublabel && (
              <span style={{ fontSize: "11px", color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                {box.sublabel}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function CohortBreakdownTable({
  title,
  emptyLabel,
  rows,
  testId,
}: {
  title: string;
  emptyLabel: string;
  rows: ExecutiveCohortBucket[];
  testId: string;
}) {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ ...CARD_STYLE, overflowX: "auto" }} data-pattern="DataTableView-5.21">
      <strong style={{ fontSize: "13px", color: "var(--text-primary)" }}>{title}</strong>
      <table data-testid={testId} style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={TH_STYLE}>{t("superadmin.executive.colCohort", "Cohort")}</th>
            <th style={TH_STYLE}>{t("superadmin.executive.colInstalls", "Installs")}</th>
            <th style={TH_STYLE}>{t("superadmin.executive.colTransactions", "Transactions")}</th>
            <th style={TH_STYLE}>{t("superadmin.executive.colShare", "Share")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={COL_SPAN_COHORT} style={{ ...TD_STYLE, color: "var(--text-muted)" }}>{emptyLabel}</td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.label}>
                <td style={TD_STYLE}><code>{row.label}</code></td>
                <td style={TD_STYLE}>{formatNumber(row.installsCount)}</td>
                <td style={TD_STYLE}>{formatNumber(row.transactionsCount)}</td>
                <td style={TD_STYLE}>{formatNumber(row.sharePct, ONE_DECIMAL)}%</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

const WindowFilterPills: React.FC<{
  windowRange: ExecutiveWindow;
  onWindowChange: (nextWindow: ExecutiveWindow) => void;
}> = ({ windowRange, onWindowChange }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="executive-window-filter" role="group" aria-label={t("superadmin.executive.windowFilterLabel", "Time window")} style={{ display: "flex", gap: "4px" }}>
      {WINDOWS.map((win) => {
        const active = win === windowRange;
        return (
          <button key={win} type="button" data-testid={`executive-window-btn-${win}`} onClick={() => onWindowChange(win)} style={{ padding: "5px 10px", borderRadius: "8px", border: `1px solid ${active ? "var(--action-primary)" : "var(--border-default)"}`, backgroundColor: active ? "var(--bg-selected, var(--bg-subtle))" : "var(--bg-workspace)", color: active ? "var(--action-primary)" : "var(--text-secondary)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: "pointer" }}>
            {win}
          </button>
        );
      })}
    </div>
  );
};

const ExecutiveControlBar: React.FC<{
  kAnonMin: number;
  suppressedCount: number;
  kViolationCount: number;
  h24Suppressed: boolean;
  windowRange: ExecutiveWindow;
  loading: boolean;
  onWindowChange: (nextWindow: ExecutiveWindow) => void;
  onRefresh: () => void;
}> = ({ kAnonMin, suppressedCount, kViolationCount, h24Suppressed, windowRange, loading, onWindowChange, onRefresh }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const hasViolation = kViolationCount > 0;
  return (
    <div data-testid="executive-privacy-banner" data-pattern="AdvancedFilterBar-5.22" style={{ ...CARD_STYLE, flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", padding: "12px 16px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <BrandIcon name="shield" size={ICON_SIZE_SM} color="var(--state-success)" />
        <span style={{ padding: "3px 9px", borderRadius: "999px", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)", fontSize: "11.5px", fontWeight: FONT_WEIGHT_BOLD }}>
          {`${t("superadmin.executive.zeroPiiKPrefix", "Zero-PII · k ≥")} ${formatNumber(kAnonMin)}`}
        </span>
        <span data-testid="executive-k-violations-badge" style={{ padding: "3px 9px", borderRadius: "999px", backgroundColor: hasViolation ? "var(--state-danger-soft)" : "var(--state-success-soft)", color: hasViolation ? "var(--state-danger)" : "var(--state-success)", fontSize: "11.5px", fontWeight: FONT_WEIGHT_BOLD, fontVariantNumeric: "tabular-nums" }}>
          {`${t("superadmin.executive.kViolationsLabel", "k-Violations")}: ${formatNumber(kViolationCount)}`}
        </span>
        {h24Suppressed && (
          <span data-testid="executive-h24-suppressed-badge" style={{ padding: "3px 9px", borderRadius: "999px", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)", fontSize: "11.5px", fontWeight: FONT_WEIGHT_BOLD }}>
            {t("superadmin.executive.h24ShieldActive", "H24 / <k=5 Privacy Shield Active")}
          </span>
        )}
        <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
          {t("superadmin.executive.suppressedLabel", "Suppressed (<k=5)")}:{" "}
          <strong style={{ color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>{formatNumber(suppressedCount)}</strong>
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <WindowFilterPills windowRange={windowRange} onWindowChange={onWindowChange} />
        <button type="button" data-testid="executive-refresh-btn" onClick={onRefresh} disabled={loading} style={{ padding: "6px 12px", borderRadius: "8px", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, cursor: loading ? "not-allowed" : "pointer" }}>
          {loading ? t("superadmin.common.loading", "Đang tải...") : t("superadmin.common.refresh", "Làm mới")}
        </button>
      </div>
    </div>
  );
};

export const ExecutiveOverviewTab: React.FC<ExecutiveOverviewTabProps> = ({
  analytics,
  windowRange,
  loading,
  error,
  onWindowChange,
  onRefresh,
}) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const lifecycleBoxes = buildLifecycleBoxes(analytics?.userLifecycle, t, formatNumber);
  const activityBoxes = buildActivityBoxes(analytics?.activitySummary, t, formatNumber);
  const defaultGranularity = windowRange === "24h" ? "hour" : "day";
  const kViolationCount =
    analytics?.kAnonymityViolationCount ?? analytics?.userLifecycle?.kAnonymityViolationCount ?? 0;

  return (
    <section data-ff-id="superadmin-executive-overview-panel" data-testid="superadmin-panel-executive-overview" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <ExecutiveControlBar
        kAnonMin={analytics?.kAnonymityMin ?? DEFAULT_K_ANON}
        suppressedCount={analytics?.suppressedBelowKCount ?? 0}
        kViolationCount={kViolationCount}
        h24Suppressed={Boolean(analytics?.userLifecycle?.suppressed)}
        windowRange={windowRange}
        loading={loading}
        onWindowChange={onWindowChange}
        onRefresh={onRefresh}
      />
      {error && (
        <div data-testid="executive-error-banner" style={{ padding: "10px 14px", borderRadius: "8px", border: "1px solid var(--state-danger)", backgroundColor: "var(--state-danger-soft)", color: "var(--state-danger)", fontSize: "12.5px" }}>
          {error}
        </div>
      )}
      <KpiGridBand title={t("superadmin.executive.bandLifecycle", "User, Install & Login Lifecycle")} boxes={lifecycleBoxes} testId="executive-lifecycle-strip" />
      <KpiGridBand title={t("superadmin.executive.bandActivity", "Activity, Transactions & Reliability SLOs")} boxes={activityBoxes} testId="executive-activity-strip" />
      <ActivityTimeSeriesChart points={analytics?.timeSeries ?? []} granularity={analytics?.granularity ?? defaultGranularity} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "14px" }}>
        <CohortBreakdownTable title={t("superadmin.executive.txBreakdownTitle", "Transaction Type Distribution (k ≥ 5)")} emptyLabel={t("superadmin.executive.txBreakdownEmpty", "No transaction cohorts meet k ≥ 5 in this window.")} rows={analytics?.transactionBreakdown ?? []} testId="executive-tx-breakdown-table" />
        <CohortBreakdownTable title={t("superadmin.executive.versionBreakdownTitle", "App Version & Host Client Distribution (k ≥ 5)")} emptyLabel={t("superadmin.executive.versionBreakdownEmpty", "No version cohorts meet k ≥ 5 in this window.")} rows={analytics?.versionDistribution ?? []} testId="executive-version-breakdown-table" />
      </div>
    </section>
  );
};
