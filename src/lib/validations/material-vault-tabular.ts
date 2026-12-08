// @story 17.2
// @implements AC-03 (Proportional Chart & Tabular Pivot Helpers)
import type { ChartKind2D, ChartSpecV12 } from "./presentation-chart-specs";
import type { TableSpecV1, TabularPivotSpec } from "./material-vault-schemas";

const PROPORTIONAL_SUM = 100.0;
const PROPORTIONAL_PRECISION = 10;
const RAW_TRANSACTIONAL_MAX_ROWS = 20;
const DEFAULT_PIVOT_TOP_N = 5;
const ROUNDING_HUNDREDTHS = 100;
const PERCENT_TENTHS_SCALE = 1000;
const TENTHS_DIVISOR = 10;
const PROPORTIONAL_KINDS = new Set<ChartKind2D>(["pie", "donut", "100_stacked", "funnel"]);

export function largestRemainderPercentages(values: number[]): number[] {
  const nonNeg = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const sum = nonNeg.reduce((acc, v) => acc + v, 0);
  if (sum <= 0) {
    if (nonNeg.length === 0) return [];
    const base = Math.floor((PROPORTIONAL_SUM * PROPORTIONAL_PRECISION) / nonNeg.length);
    const out = nonNeg.map(() => base);
    out[0] = (out[0] ?? 0) + PROPORTIONAL_SUM * PROPORTIONAL_PRECISION - base * nonNeg.length;
    return out.map((n) => n / PROPORTIONAL_PRECISION);
  }
  const scaled = nonNeg.map((v) => (v / sum) * PROPORTIONAL_SUM * PROPORTIONAL_PRECISION);
  const floors = scaled.map((s) => Math.floor(s));
  let rem = PROPORTIONAL_SUM * PROPORTIONAL_PRECISION - floors.reduce((a, b) => a + b, 0);
  const order = scaled.map((s, idx) => ({ idx, frac: s - (floors[idx] ?? 0) })).sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < order.length && rem > 0; i++, rem--) floors[order[i]!.idx] = (floors[order[i]!.idx] ?? 0) + 1;
  return floors.map((n) => n / PROPORTIONAL_PRECISION);
}

export function convertChartSpecKind(spec: ChartSpecV12, targetKind: ChartKind2D): ChartSpecV12 {
  if (!PROPORTIONAL_KINDS.has(targetKind)) return { ...spec, kind: targetKind };
  const nextSeries = spec.series.map((s) => {
    const pcts = largestRemainderPercentages(s.points.map((p) => p.value));
    return { ...s, points: s.points.map((p, idx) => ({ ...p, value: pcts[idx] ?? 0 })) };
  });
  return { ...spec, kind: targetKind, unit: spec.unit || "%", series: nextSeries };
}

export function chartSpecToTableSpec(spec: ChartSpecV12): TableSpecV1 {
  const firstPoints = spec.series[0]?.points ?? [];
  const columns = ["Label", ...spec.series.map((s) => s.name)];
  const rows = firstPoints.map((pt, idx) => [pt.label, ...spec.series.map((s) => s.points[idx]?.value ?? 0)]);
  const alignments = columns.map((_, idx) => (idx === 0 ? "left" : "right")) as TableSpecV1["alignments"];
  return { title: spec.title, columns, rows, alignments, highlightRowIndices: [] };
}

export function tableSpecToChartSpec(table: TableSpecV1, kind: ChartKind2D): ChartSpecV12 {
  const seriesCols = Math.max(1, table.columns.length - 1);
  const series = Array.from({ length: seriesCols }, (_, sIdx) => ({
    name: table.columns[sIdx + 1] || `Series ${sIdx + 1}`,
    points: table.rows.map((r, rIdx) => ({ label: String(r[0] ?? `Row ${rIdx + 1}`) || `Row ${rIdx + 1}`, value: Number(r[sIdx + 1]) || 0 })),
  }));
  return convertChartSpecKind({ kind, title: table.title || "Data", series }, kind);
}

export function parseDelimitedTabularText(raw: string): { headers: string[]; rows: string[][] } {
  const lines = raw.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { headers: [], rows: [] };
  const sep = lines[0]!.includes("\t") ? "\t" : ",";
  const parsed = lines.map((line) => line.split(sep).map((cell) => cell.trim().replace(/^"|"$/g, "")));
  return { headers: parsed[0] ?? [], rows: parsed.slice(1) };
}

export function detectRawTransactionalTable(table: TableSpecV1): boolean {
  if (table.rows.length > RAW_TRANSACTIONAL_MAX_ROWS) return true;
  const seen = new Set<string>();
  for (const row of table.rows) {
    const key = String(row[0] ?? "").trim().toLowerCase();
    if (key && seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

export function computeLocalPivotTable(table: TableSpecV1, pivot: TabularPivotSpec, otherLabel = "Other"): TableSpecV1 {
  const buckets = new Map<string, number[]>();
  const metricIdx = pivot.metricCols[0] ?? 1;
  for (const row of table.rows) {
    const label = String(row[pivot.groupByCol] ?? "").trim() || "-";
    buckets.set(label, [...(buckets.get(label) ?? []), Number(row[metricIdx]) || 0]);
  }
  const aggVal = (vals: number[]): number => {
    const sum = vals.reduce((a, b) => a + b, 0);
    if (pivot.aggFn === "count") return vals.length;
    if (pivot.aggFn === "avg") return sum / Math.max(1, vals.length);
    return sum;
  };
  const sorted = Array.from(buckets.entries())
    .map(([label, vals]) => ({ label, metric: Math.round(aggVal(vals) * ROUNDING_HUNDREDTHS) / ROUNDING_HUNDREDTHS }))
    .sort((a, b) => b.metric - a.metric);
  const limit = pivot.topN ?? DEFAULT_PIVOT_TOP_N;
  const kept = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  if (rest.length > 0) {
    kept.push({ label: otherLabel, metric: Math.round(rest.reduce((a, b) => a + b.metric, 0) * ROUNDING_HUNDREDTHS) / ROUNDING_HUNDREDTHS });
  }
  const total = kept.reduce((a, b) => a + Math.max(0, b.metric), 0) || 1;
  const rows = kept.map((it) => [it.label, pivot.aggFn === "percent_share" ? Math.round((it.metric / total) * PERCENT_TENTHS_SCALE) / TENTHS_DIVISOR : it.metric]);
  return { title: table.title, columns: [table.columns[pivot.groupByCol] || "Group", table.columns[metricIdx] || "Value"], rows, alignments: ["left", "right"], highlightRowIndices: [] };
}
