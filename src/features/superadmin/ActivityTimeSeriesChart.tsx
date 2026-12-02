// @story 16.5
// @implements AC-03 (Pure-SVG Interactive Activity Time-Series Chart with Semantic CSS Vars)
import React, { useMemo, useState } from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useFormatter } from "../../hooks/useFormatter";
import { useTranslation } from "../../hooks/useTranslation";
import type { ExecutiveTimeSeriesPoint } from "../../lib/validations/cloud-admin-analytics";

export type ExecutiveChartSeriesKey = "transactions" | "users" | "installs" | "duration";

export interface ActivityTimeSeriesChartProps {
  points: ExecutiveTimeSeriesPoint[];
  granularity: "hour" | "day";
}

const SVG_WIDTH = 720;
const SVG_HEIGHT = 248;
const PAD_LEFT = 48;
const PAD_RIGHT = 20;
const PAD_TOP = 18;
const PAD_BOTTOM = 34;
const PLOT_W = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;
const MAX_X_TICKS = 8;
const GRID_MID_RATIO = 0.5;
const GRID_LEVELS = [0, GRID_MID_RATIO, 1];
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_BOLD = 700;
const ICON_SIZE_SM = 16;
const HALF_DIVISOR = 2;
const MIN_BAR_W = 4;
const MAX_BAR_W = 22;
const DEFAULT_BAR_W = 12;
const BAR_WIDTH_RATIO = 0.52;
const AXIS_LABEL_OFFSET_X = 8;
const AXIS_LABEL_OFFSET_Y = 4;
const X_LABEL_BOTTOM_OFFSET = 10;
const AREA_FILL_OPACITY = 0.12;
const BAR_CORNER_RADIUS = 3;
const BAR_OPACITY_HOVER = 0.92;
const BAR_OPACITY_DEFAULT = 0.48;
const LINE_STROKE_WIDTH = 2;
const MIN_HIT_WIDTH = 12;
const DOT_RADIUS_HOVER = 4.5;
const DOT_RADIUS_DEFAULT = 2.5;
const DOT_STROKE_WIDTH = 1.5;

interface SeriesMeta {
  key: ExecutiveChartSeriesKey;
  labelKey: string;
  labelFallback: string;
  primaryLabelKey: string;
  primaryFallback: string;
  secondaryLabelKey?: string;
  secondaryFallback?: string;
  primaryColor: string;
  secondaryColor?: string;
  getPrimary: (p: ExecutiveTimeSeriesPoint) => number;
  getSecondary?: (p: ExecutiveTimeSeriesPoint) => number;
}

const SERIES_LIST: readonly SeriesMeta[] = [
  {
    key: "transactions",
    labelKey: "superadmin.executive.seriesTransactions",
    labelFallback: "Transactions & AI Turns",
    primaryLabelKey: "superadmin.executive.metricTransactions",
    primaryFallback: "Transactions",
    secondaryLabelKey: "superadmin.executive.metricAiTurns",
    secondaryFallback: "AI Turns",
    primaryColor: "var(--action-primary)",
    secondaryColor: "var(--state-info)",
    getPrimary: (p) => p.transactions,
    getSecondary: (p) => p.aiTurns,
  },
  {
    key: "users",
    labelKey: "superadmin.executive.seriesUsers",
    labelFallback: "Active & Logged-in Users",
    primaryLabelKey: "superadmin.executive.metricActiveUsers",
    primaryFallback: "Active Users",
    secondaryLabelKey: "superadmin.executive.metricLoggedInUsers",
    secondaryFallback: "Logged-in Users",
    primaryColor: "var(--state-success)",
    secondaryColor: "var(--action-primary)",
    getPrimary: (p) => p.activeUsers,
    getSecondary: (p) => p.loggedInUsers,
  },
  {
    key: "installs",
    labelKey: "superadmin.executive.seriesInstalls",
    labelFallback: "New Installs",
    primaryLabelKey: "superadmin.executive.metricNewInstalls",
    primaryFallback: "New Installs",
    primaryColor: "var(--state-warning)",
    getPrimary: (p) => p.newInstalls,
  },
  {
    key: "duration",
    labelKey: "superadmin.executive.seriesDuration",
    labelFallback: "Active Minutes",
    primaryLabelKey: "superadmin.executive.metricActiveMinutes",
    primaryFallback: "Active Minutes",
    primaryColor: "var(--state-info)",
    getPrimary: (p) => p.activeMinutes,
  },
];

interface ChartCoord {
  x: number;
  y: number;
  val: number;
}

interface ChartGeometry {
  hasActivity: boolean;
  safeMax: number;
  primaryCoords: ChartCoord[];
  secondaryCoords: ChartCoord[];
  barW: number;
  toX: (idx: number) => number;
}

function buildLinePath(coords: ChartCoord[], formatCoord: (v: number) => string): string {
  if (coords.length === 0) return "";
  return coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${formatCoord(pt.x)},${formatCoord(pt.y)}`)
    .join(" ");
}

function buildAreaPath(coords: ChartCoord[], baseY: number, formatCoord: (v: number) => string): string {
  if (coords.length === 0) return "";
  const first = coords[0];
  const last = coords[coords.length - 1];
  return `${buildLinePath(coords, formatCoord)} L${formatCoord(last.x)},${formatCoord(baseY)} L${formatCoord(first.x)},${formatCoord(baseY)} Z`;
}

function sanitizeFinite(v: number): number {
  return Number.isFinite(v) ? Math.max(0, v) : 0;
}

function computeChartGeometry(points: ExecutiveTimeSeriesPoint[], meta: SeriesMeta): ChartGeometry {
  const primaryVals = points.map((p) => sanitizeFinite(meta.getPrimary(p)));
  const secondaryVals = points.map((p) => (meta.getSecondary ? sanitizeFinite(meta.getSecondary(p)) : 0));
  const maxVal = Math.max(0, ...primaryVals, ...secondaryVals);
  const hasActivity = points.length > 0 && maxVal > 0;
  const safeMax = Number.isFinite(maxVal) && maxVal > 0 ? maxVal : 1;
  const stepX = points.length > 1 ? PLOT_W / (points.length - 1) : 0;
  const toY = (v: number) => PAD_TOP + PLOT_H - (v / safeMax) * PLOT_H;
  const toX = (idx: number) => (points.length > 1 ? PAD_LEFT + idx * stepX : PAD_LEFT + PLOT_W / HALF_DIVISOR);
  const primaryCoords = primaryVals.map((v, idx) => ({ x: toX(idx), y: toY(v), val: v }));
  const secondaryCoords = meta.getSecondary
    ? secondaryVals.map((v, idx) => ({ x: toX(idx), y: toY(v), val: v }))
    : [];
  const barW =
    points.length > 0
      ? Math.max(MIN_BAR_W, Math.min(MAX_BAR_W, (PLOT_W / points.length) * BAR_WIDTH_RATIO))
      : DEFAULT_BAR_W;
  return { hasActivity, safeMax, primaryCoords, secondaryCoords, barW, toX };
}

const ChartHeaderRow: React.FC<{
  granularity: "hour" | "day";
  seriesKey: ExecutiveChartSeriesKey;
  onSeriesChange: (key: ExecutiveChartSeriesKey) => void;
}> = ({ granularity, seriesKey, onSeriesChange }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <BrandIcon name="activity" size={ICON_SIZE_SM} color="var(--action-primary)" />
        <strong style={{ fontSize: "13px", color: "var(--text-primary)" }}>
          {t("superadmin.executive.chartTitle", "Activity & Usage Time-Series")} (
          {granularity === "hour"
            ? t("superadmin.executive.granularityHour", "Hourly")
            : t("superadmin.executive.granularityDay", "Daily")}
          )
        </strong>
      </div>
      <div data-testid="executive-series-selector" role="tablist" aria-label={t("superadmin.executive.seriesSelectorLabel", "Chart metric series")} style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
        {SERIES_LIST.map((item) => {
          const active = item.key === seriesKey;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`executive-series-btn-${item.key}`}
              onClick={() => onSeriesChange(item.key)}
              style={{
                padding: "5px 10px",
                borderRadius: "999px",
                border: `1px solid ${active ? "var(--action-primary)" : "var(--border-default)"}`,
                backgroundColor: active ? "var(--bg-selected, var(--bg-subtle))" : "var(--bg-subtle)",
                color: active ? "var(--action-primary)" : "var(--text-secondary)",
                fontSize: "11.5px",
                fontWeight: FONT_WEIGHT_SEMIBOLD,
                cursor: "pointer",
              }}
            >
              {t(item.labelKey, item.labelFallback)}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const ChartLegendAndTooltip: React.FC<{
  meta: SeriesMeta;
  activePoint: ExecutiveTimeSeriesPoint | null;
}> = ({ meta, activePoint }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", minHeight: "22px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "14px", fontSize: "11.5px", color: "var(--text-muted)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
          <span style={{ width: "10px", height: "10px", borderRadius: "2px", backgroundColor: meta.primaryColor }} />
          {t(meta.primaryLabelKey, meta.primaryFallback)}
        </span>
        {meta.secondaryLabelKey && meta.secondaryColor && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <span style={{ width: "10px", height: "3px", borderRadius: "2px", backgroundColor: meta.secondaryColor }} />
            {t(meta.secondaryLabelKey, meta.secondaryFallback ?? "")}
          </span>
        )}
      </div>
      {activePoint && (
        <div
          data-testid="executive-chart-tooltip"
          style={{
            padding: "3px 10px",
            borderRadius: "6px",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-workspace)",
            fontSize: "11.5px",
            color: "var(--text-primary)",
            fontVariantNumeric: "tabular-nums",
            display: "inline-flex",
            gap: "10px",
          }}
        >
          <strong>{activePoint.bucketLabel}</strong>
          <span>
            {t(meta.primaryLabelKey, meta.primaryFallback)}: <strong>{formatNumber(meta.getPrimary(activePoint))}</strong>
          </span>
          {meta.getSecondary && meta.secondaryLabelKey && (
            <span>
              {t(meta.secondaryLabelKey, meta.secondaryFallback ?? "")}: <strong>{formatNumber(meta.getSecondary(activePoint))}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
};

const ChartGridLines: React.FC<{ safeMax: number; formatNumber: (v: number) => string }> = ({
  safeMax,
  formatNumber,
}) => (
  <>
    {GRID_LEVELS.map((ratio) => {
      const y = PAD_TOP + PLOT_H * (1 - ratio);
      return (
        <g key={ratio}>
          <line x1={PAD_LEFT} y1={y} x2={SVG_WIDTH - PAD_RIGHT} y2={y} stroke="var(--border-subtle)" strokeDasharray={ratio === 0 ? undefined : "4 4"} strokeWidth={1} />
          <text x={PAD_LEFT - AXIS_LABEL_OFFSET_X} y={y + AXIS_LABEL_OFFSET_Y} textAnchor="end" fill="var(--text-muted)" fontSize="10" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatNumber(Math.round(safeMax * ratio))}
          </text>
        </g>
      );
    })}
  </>
);

const ChartSvgCanvas: React.FC<{
  points: ExecutiveTimeSeriesPoint[];
  meta: SeriesMeta;
  geom: ChartGeometry;
  hoverIdx: number | null;
  onHoverChange: (idx: number | null) => void;
}> = ({ points, meta, geom, hoverIdx, onHoverChange }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const svgFmt = useFormatter({ locale: "en-US" });
  const formatCoord = (v: number) => svgFmt.formatNumber(v, 1);
  const xLabelStep = Math.max(1, Math.ceil(points.length / MAX_X_TICKS));
  const hitW = Math.max(MIN_HIT_WIDTH, PLOT_W / Math.max(1, points.length));

  return (
    <div style={{ width: "100%", overflowX: "auto" }}>
      <svg viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`} role="img" aria-label={t("superadmin.executive.chartAriaLabel", "SuperAdmin activity time-series")} style={{ width: "100%", height: "auto", display: "block" }}>
        <ChartGridLines safeMax={geom.safeMax} formatNumber={formatNumber} />
        <path d={buildAreaPath(geom.primaryCoords, PAD_TOP + PLOT_H, formatCoord)} fill={meta.primaryColor} fillOpacity={AREA_FILL_OPACITY} />
        {geom.primaryCoords.map((pt, idx) => (
          <rect key={`bar-${idx}`} x={pt.x - geom.barW / HALF_DIVISOR} y={pt.y} width={geom.barW} height={Math.max(0, PAD_TOP + PLOT_H - pt.y)} rx={BAR_CORNER_RADIUS} fill={meta.primaryColor} fillOpacity={hoverIdx === idx ? BAR_OPACITY_HOVER : BAR_OPACITY_DEFAULT} />
        ))}
        <path d={buildLinePath(geom.primaryCoords, formatCoord)} fill="none" stroke={meta.primaryColor} strokeWidth={LINE_STROKE_WIDTH} />
        {geom.secondaryCoords.length > 0 && meta.secondaryColor && (
          <path d={buildLinePath(geom.secondaryCoords, formatCoord)} fill="none" stroke={meta.secondaryColor} strokeWidth={LINE_STROKE_WIDTH} strokeDasharray="5 3" />
        )}
        {points.map((pt, idx) => {
          const cx = geom.toX(idx);
          const showLabel = idx % xLabelStep === 0 || idx === points.length - 1;
          return (
            <g key={`pt-${pt.bucketStartMs}`}>
              {showLabel && <text x={cx} y={SVG_HEIGHT - X_LABEL_BOTTOM_OFFSET} textAnchor="middle" fill="var(--text-muted)" fontSize="10">{pt.bucketLabel}</text>}
              <circle cx={cx} cy={geom.primaryCoords[idx].y} r={hoverIdx === idx ? DOT_RADIUS_HOVER : DOT_RADIUS_DEFAULT} fill={meta.primaryColor} stroke="var(--bg-card, var(--bg-surface))" strokeWidth={DOT_STROKE_WIDTH} />
              <rect x={cx - hitW / HALF_DIVISOR} y={PAD_TOP} width={hitW} height={PLOT_H} fill="transparent" tabIndex={0} role="button" aria-label={`${pt.bucketLabel}: ${formatNumber(meta.getPrimary(pt))}`} data-testid={`executive-chart-bucket-${idx}`} style={{ cursor: "pointer", outline: "none" }} onMouseEnter={() => onHoverChange(idx)} onMouseLeave={() => onHoverChange(null)} onFocus={() => onHoverChange(idx)} onBlur={() => onHoverChange(null)} />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const ActivityTimeSeriesChart: React.FC<ActivityTimeSeriesChartProps> = ({ points, granularity }) => {
  const { t } = useTranslation();
  const [seriesKey, setSeriesKey] = useState<ExecutiveChartSeriesKey>("transactions");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const meta = useMemo(() => SERIES_LIST.find((s) => s.key === seriesKey) ?? SERIES_LIST[0], [seriesKey]);
  const geom = useMemo(() => computeChartGeometry(points, meta), [meta, points]);
  const activePoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;

  return (
    <div data-testid="executive-activity-chart" style={{ backgroundColor: "var(--bg-card, var(--bg-surface))", border: "1px solid var(--border-default)", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
      <ChartHeaderRow granularity={granularity} seriesKey={seriesKey} onSeriesChange={setSeriesKey} />
      <ChartLegendAndTooltip meta={meta} activePoint={activePoint} />
      {!geom.hasActivity ? (
        <div data-testid="executive-chart-empty" style={{ padding: "28px 16px", borderRadius: "8px", border: "1px dashed var(--border-default)", backgroundColor: "var(--bg-workspace)", textAlign: "center", color: "var(--text-muted)", fontSize: "12.5px" }}>
          {t("superadmin.executive.chartEmpty", "No activity heartbeats recorded in this window yet. Opt-in clients emit Zero-PII rollups automatically.")}
        </div>
      ) : (
        <ChartSvgCanvas points={points} meta={meta} geom={geom} hoverIdx={hoverIdx} onHoverChange={setHoverIdx} />
      )}
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "var(--text-muted)", fontWeight: FONT_WEIGHT_BOLD }}>
        <span>{points[0]?.bucketLabel ?? "—"}</span>
        <span>{points[points.length - 1]?.bucketLabel ?? "—"}</span>
      </div>
    </div>
  );
};
