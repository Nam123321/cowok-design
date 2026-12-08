// @story 17.2
// @implements AC-01, AC-04 (7-Kind 2D Chart + Table Mode, 4-Source Tabular Intake, Sheet Tab Picker & Raw-Data Auto-Pivot)
import React, { useMemo, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { apiMaterials } from "../../../api/materials";
import {
  chartSpecToTableSpec,
  computeLocalPivotTable,
  convertChartSpecKind,
  detectRawTransactionalTable,
  parseDelimitedTabularText,
  tableSpecToChartSpec,
  type TableSpecV1,
  type TabularIntakeRequest,
  type TabularIntakeResponse,
  type TabularPivotSpec,
  type TabularSheetMeta,
} from "../../../lib/validations/material-vault";
import type { ChartKind2D, ChartSpecV12, ValidateChartResponse } from "../../../lib/validations/presentation-chart-specs";
import { parseChartSpecSafely } from "../utils/offline-chart-2d-renderer";
import { OfflineChart2DRenderer } from "./OfflineChart2DRenderer";

const DEFAULT_TOP_N = 5;
const ICON_XS = 11;
const PASTE_ROWS = 3;
const ALIGN_ORDER: readonly ("left" | "center" | "right")[] = ["left", "center", "right"];

const ALL_CHART_KINDS: readonly { kind: ChartKind2D; key: string; fallback: string }[] = [
  { kind: "bar", key: "editPlane.chart.kind.bar", fallback: "Cột" },
  { kind: "line", key: "editPlane.chart.kind.line", fallback: "Đường" },
  { kind: "area", key: "editPlane.chart.kind.area", fallback: "Miền" },
  { kind: "pie", key: "editPlane.chart.kind.pie", fallback: "Tròn" },
  { kind: "donut", key: "editPlane.chart.kind.donut", fallback: "Vành khuyên" },
  { kind: "100_stacked", key: "editPlane.chart.kind.100_stacked", fallback: "Cột 100%" },
  { kind: "funnel", key: "editPlane.chart.kind.funnel", fallback: "Phễu" },
];

const DEFAULT_FALLBACK_CHART: ChartSpecV12 = {
  kind: "bar",
  title: "Metrics",
  series: [{ name: "Series 1", points: [{ label: "Q1", value: 45 }, { label: "Q2", value: 55 }] }],
};

type IntakeSourceTab = "grid" | "paste" | "file" | "gsheet";

export interface ChartAndTableStudioBlockProps {
  ffId: string;
  rawChartsJson: string;
  initialTableSpec?: TableSpecV1;
  disabled?: boolean;
  localOnly?: boolean;
  externalError?: { code: string; message: string } | null;
  onChangeChartsJson: (nextJson: string) => void;
  onChangeTableSpec?: (nextTable: TableSpecV1) => void;
  onValidateChartSpec?: (ffId: string, spec: ChartSpecV12) => Promise<ValidateChartResponse | null>;
  onRenderChartStage?: (ffId: string, spec: ChartSpecV12, ariaLabel: string) => void;
  onRetryWithCopilot?: (ffId: string, errors?: string[]) => void;
  onSubmitTabularIntake?: (req: TabularIntakeRequest) => Promise<TabularIntakeResponse>;
}

const BTN_STYLE: React.CSSProperties = {
  height: "24px", padding: "0 7px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "10.5px",
  display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer",
};

const activeBtnStyle = (active: boolean): React.CSSProperties => ({
  ...BTN_STYLE,
  backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
  color: active ? "var(--action-primary)" : "var(--text-secondary)",
  borderColor: active ? "var(--action-primary)" : "var(--border-default)",
});

const EditableTableModeView: React.FC<{ table: TableSpecV1; disabled: boolean; onUpdateTable: (next: TableSpecV1) => void }> = ({ table, disabled, onUpdateTable }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const toggleHighlight = (rIdx: number) => {
    const next = table.highlightRowIndices.includes(rIdx) ? table.highlightRowIndices.filter((i) => i !== rIdx) : [...table.highlightRowIndices, rIdx];
    onUpdateTable({ ...table, highlightRowIndices: next });
  };
  const cycleAlign = (cIdx: number) => {
    const nextAlign = ALIGN_ORDER[(ALIGN_ORDER.indexOf(table.alignments[cIdx] ?? "left") + 1) % ALIGN_ORDER.length]!;
    onUpdateTable({ ...table, alignments: table.columns.map((_, i) => (i === cIdx ? nextAlign : (table.alignments[i] ?? "left"))) });
  };
  const updateCell = (rIdx: number, cIdx: number, raw: string, isNum: boolean) => {
    const val = isNum ? Number(raw) : raw;
    onUpdateTable({ ...table, rows: table.rows.map((r, ri) => (ri === rIdx ? r.map((cv, ci) => (ci === cIdx ? val : cv)) : r)) });
  };
  return (
    <div data-testid="uep-table-mode-view" style={{ overflowX: "auto", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-xs)" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "10.5px", fontVariantNumeric: "tabular-nums" }}>
        <thead><tr style={{ backgroundColor: "var(--bg-workspace)", borderBottom: "1px solid var(--border-default)" }}>{table.columns.map((col, cIdx) => <th key={cIdx} style={{ padding: "5px 6px", textAlign: table.alignments[cIdx] ?? "left", color: "var(--text-secondary)" }}><button type="button" disabled={disabled} onClick={() => cycleAlign(cIdx)} title={t("editPlane.table.cycleAlign", "Đổi căn lề cột")} style={{ border: "none", background: "transparent", color: "inherit", fontWeight: 600, cursor: "pointer", padding: 0 }}>{col}</button></th>)}<th aria-label={t("editPlane.table.highlightCol", "Tô nổi dòng")} style={{ width: "26px" }} /></tr></thead>
        <tbody>
          {table.rows.map((row, rIdx) => {
            const hl = table.highlightRowIndices.includes(rIdx);
            return (
              <tr key={rIdx} data-highlighted={String(hl)} style={{ borderBottom: "1px solid var(--border-subtle)", backgroundColor: hl ? "var(--bg-selected)" : "transparent" }}>
                {row.map((cell, cIdx) => <td key={cIdx} style={{ padding: "4px 6px", textAlign: table.alignments[cIdx] ?? "left" }}><input type={typeof cell === "number" ? "number" : "text"} disabled={disabled} aria-label={`${table.columns[cIdx] ?? cIdx}-${formatNumber(rIdx + 1)}`} value={cell} onChange={(e) => updateCell(rIdx, cIdx, e.target.value, typeof cell === "number")} style={{ width: "100%", border: "none", background: "transparent", color: "var(--text-primary)", fontSize: "10.5px", textAlign: "inherit", fontVariantNumeric: "tabular-nums" }} /></td>)}
                <td style={{ textAlign: "center" }}><button type="button" disabled={disabled} aria-pressed={hl} title={t("editPlane.table.highlightRow", "Tô nổi dòng này")} onClick={() => toggleHighlight(rIdx)} style={{ border: "none", background: "transparent", cursor: "pointer", color: hl ? "var(--action-primary)" : "var(--text-muted)" }}><BrandIcon name="sparkles" size={ICON_XS} color="currentColor" /></button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

const RawPivotBar: React.FC<{ table: TableSpecV1; disabled: boolean; onApplyPivot: (pivoted: TableSpecV1) => void; onSwitchToTable: () => void }> = ({ table, disabled, onApplyPivot, onSwitchToTable }) => {
  const { t } = useTranslation();
  const [groupByCol, setGroupByCol] = useState(0);
  const [aggFn, setAggFn] = useState<TabularPivotSpec["aggFn"]>("sum");
  const [topN, setTopN] = useState(DEFAULT_TOP_N);
  return (
    <div data-testid="uep-raw-pivot-bar" style={{ padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", display: "flex", flexDirection: "column", gap: "5px" }}>
      <span style={{ fontSize: "10.5px", fontWeight: 600, color: "var(--text-primary)" }}>{t("editPlane.pivot.detectedTitle", "Phát hiện dữ liệu thô nhiều dòng — Gộp nhóm tự động")}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
        <select aria-label={t("editPlane.pivot.groupBy", "Nhóm theo cột")} disabled={disabled} value={groupByCol} onChange={(e) => setGroupByCol(Number(e.target.value))} style={BTN_STYLE}>{table.columns.map((c, idx) => <option key={idx} value={idx}>{c}</option>)}</select>
        <select aria-label={t("editPlane.pivot.aggFn", "Phép tính")} disabled={disabled} value={aggFn} onChange={(e) => setAggFn(e.target.value as TabularPivotSpec["aggFn"])} style={BTN_STYLE}>
          <option value="sum">{t("editPlane.pivot.sum", "Tổng (SUM)")}</option><option value="avg">{t("editPlane.pivot.avg", "Trung bình (AVG)")}</option>
          <option value="count">{t("editPlane.pivot.count", "Đếm (COUNT)")}</option><option value="percent_share">{t("editPlane.pivot.percent", "Tỷ trọng %")}</option>
        </select>
        <select
          aria-label={t("editPlane.pivot.topN", "Hiển thị")}
          disabled={disabled}
          value={topN}
          onChange={(e) => setTopN(Number(e.target.value))}
          style={BTN_STYLE}
        >
          <option value={5}>{t("editPlane.pivot.top5", "Top 5 + Khác")}</option>
          <option value={10}>{t("editPlane.pivot.top10", "Top 10")}</option>
        </select>
        <button type="button" disabled={disabled} data-testid="uep-apply-pivot-btn" onClick={() => {
          const top5Text = t("editPlane.pivot.top5", "Top 5 + Khác");
          const otherText = top5Text.includes("+") ? top5Text.split("+").pop()!.trim() : "Other";
          onApplyPivot(computeLocalPivotTable(table, { groupByCol, metricCols: [Math.min(1, table.columns.length - 1)], aggFn, topN }, otherText));
        }} style={{ ...BTN_STYLE, backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", borderColor: "var(--action-primary)" }}>{t("editPlane.pivot.applyBtn", "Gộp dữ liệu")}</button>
        <button type="button" disabled={disabled} onClick={onSwitchToTable} style={BTN_STYLE}>{t("editPlane.pivot.useTableBtn", "Xem dạng Bảng")}</button>
      </div>
    </div>
  );
};

const IntakeSourcePanel: React.FC<{
  intakeTab: IntakeSourceTab; disabled: boolean; isLoading: boolean; pasteBuffer: string; gsheetUrl: string;
  sheets: TabularSheetMeta[]; selectedSheet: string; onPasteChange: (v: string) => void; onApplyPaste: () => void;
  onFileChange: (ev: React.ChangeEvent<HTMLInputElement>) => void; onSelectSheet: (name: string) => void;
  onGsheetChange: (v: string) => void; onFetchGsheet: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (p.intakeTab === "paste") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <textarea rows={PASTE_ROWS} disabled={p.disabled} data-testid="uep-paste-tsv-input" value={p.pasteBuffer} onChange={(e) => p.onPasteChange(e.target.value)} placeholder={t("editPlane.intake.pastePlaceholder", "Dán trực tiếp bảng copy từ Excel hoặc Google Sheet (⌘C -> ⌘V)...")} style={{ width: "100%", padding: "6px", fontSize: "10.5px", fontFamily: "var(--font-mono)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)" }} />
        <button type="button" disabled={p.disabled || !p.pasteBuffer.trim()} data-testid="uep-apply-paste-btn" onClick={p.onApplyPaste} style={{ ...BTN_STYLE, alignSelf: "flex-start" }}>{t("editPlane.intake.applyPasteBtn", "Áp dụng dữ liệu đã dán")}</button>
      </div>
    );
  }
  if (p.intakeTab === "file") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <input type="file" accept=".xlsx,.csv,.tsv,.pdf" disabled={p.disabled || p.isLoading} data-testid="uep-file-intake-input" onChange={p.onFileChange} style={{ fontSize: "10.5px", color: "var(--text-secondary)" }} />
        {p.sheets.length >= 2 && (
          <div data-testid="uep-sheet-tab-picker" style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "10.5px", color: "var(--text-secondary)" }}>{t("editPlane.intake.pickSheet", "Chọn Sheet:")}</span>
            <select aria-label={t("editPlane.intake.pickSheet", "Chọn Sheet")} value={p.selectedSheet} onChange={(e) => p.onSelectSheet(e.target.value)} style={BTN_STYLE}>{p.sheets.map((s) => <option key={s.name} value={s.name}>{`${s.name} (${formatNumber(s.rowCount)}×${formatNumber(s.colCount)})`}</option>)}</select>
          </div>
        )}
      </div>
    );
  }
  if (p.intakeTab === "gsheet") {
    return (
      <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
        <input type="url" disabled={p.disabled || p.isLoading} data-testid="uep-gsheet-url-input" value={p.gsheetUrl} onChange={(e) => p.onGsheetChange(e.target.value)} placeholder={t("editPlane.intake.gsheetPlaceholder", "https://docs.google.com/spreadsheets/d/...")} style={{ flex: 1, height: "26px", padding: "0 8px", fontSize: "10.5px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)" }} />
        <button type="button" disabled={p.disabled || p.isLoading || !p.gsheetUrl.trim()} data-testid="uep-gsheet-fetch-btn" onClick={p.onFetchGsheet} style={BTN_STYLE}>{t("editPlane.intake.fetchGsheetBtn", "Nạp")}</button>
      </div>
    );
  }
  return null;
};

function resolveIntakeFailureNotice(
  res: TabularIntakeResponse,
  t: (k: string, f: string) => string
): { kind: "auth" | "error"; text: string } {
  const isAuth = res.errorCode === "E_GSHEET_AUTH_REQUIRED" || res.errorCode === "E_GSHEET_AIRGAPPED_BLOCKED";
  if (isAuth) {
    return {
      kind: "auth",
      text: t("editPlane.intake.gsheetAuthGuide", "Tệp Google Sheet đang khóa quyền riêng tư. Hãy chọn vùng bảng trong Google Sheet, nhấn ⌘C rồi dán ⌘V sang tab Dán bảng (hoạt động 100% offline trong 1 giây)."),
    };
  }
  return { kind: "error", text: res.message || t("editPlane.intake.failed", "Không thể nạp tệp dữ liệu.") };
}

function useChartStudioState(props: ChartAndTableStudioBlockProps, currentSpec: ChartSpecV12) {
  const { t } = useTranslation();
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");
  const [intakeTab, setIntakeTab] = useState<IntakeSourceTab>("grid");
  const [tableSpec, setTableSpec] = useState<TableSpecV1>(() => props.initialTableSpec ?? chartSpecToTableSpec(currentSpec));
  const [pasteBuffer, setPasteBuffer] = useState("");
  const [gsheetUrl, setGsheetUrl] = useState("");
  const [sheets, setSheets] = useState<TabularSheetMeta[]>([]);
  const [selectedSheet, setSelectedSheet] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: "auth" | "error"; text: string } | null>(null);
  const lastIntakeReqRef = useRef<TabularIntakeRequest | null>(null);

  const commitTable = (nextTable: TableSpecV1) => {
    setTableSpec(nextTable);
    props.onChangeTableSpec?.(nextTable);
    props.onChangeChartsJson(JSON.stringify(tableSpecToChartSpec(nextTable, currentSpec.kind)));
  };
  const runIntake = async (req: TabularIntakeRequest) => {
    lastIntakeReqRef.current = req;
    setIsLoading(true); setNotice(null);
    try {
      const fn = props.onSubmitTabularIntake ?? ((r: TabularIntakeRequest) => apiMaterials.submitTabularIntake(r));
      const res = await fn({ ...req, localOnly: props.localOnly });
      const returnedSheets = res.sheets ?? res.data?.sheets ?? [];
      if (!res.ok) {
        if (res.errorCode === "E_XLSX_MULTI_SHEET_CHOICE_REQUIRED" && returnedSheets.length > 0) {
          setSheets(returnedSheets); setSelectedSheet(returnedSheets[0]!.name);
          setNotice({ kind: "error", text: res.message || t("editPlane.intake.pickSheet", "Chọn Sheet:") });
          return;
        }
        setNotice(resolveIntakeFailureNotice(res, t));
        return;
      }
      if (returnedSheets.length > 0) { setSheets(returnedSheets); setSelectedSheet(res.data?.selectedSheet || returnedSheets[0]!.name); }
      if (res.data?.tableSpec) { setTableSpec(res.data.tableSpec); props.onChangeTableSpec?.(res.data.tableSpec); }
      if (res.data?.chartSpec) props.onChangeChartsJson(JSON.stringify(res.data.chartSpec));
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : t("editPlane.intake.failed", "Không thể nạp tệp dữ liệu.") });
    } finally { setIsLoading(false); }
  };
  const selectSheetAndResubmit = (sheetName: string, targetKind: ChartKind2D | "table") => {
    setSelectedSheet(sheetName);
    if (lastIntakeReqRef.current && sheetName) void runIntake({ ...lastIntakeReqRef.current, selectedSheet: sheetName, targetKind });
  };
  return { viewMode, setViewMode, intakeTab, setIntakeTab, tableSpec, pasteBuffer, setPasteBuffer, gsheetUrl, setGsheetUrl, sheets, selectedSheet, selectSheetAndResubmit, isLoading, notice, setNotice, commitTable, runIntake };
}

export const ChartAndTableStudioBlock: React.FC<ChartAndTableStudioBlockProps> = (props) => {
  const { t } = useTranslation();
  const parsed = useMemo(() => parseChartSpecSafely(props.rawChartsJson), [props.rawChartsJson]);
  const spec = parsed.ok ? parsed.spec : DEFAULT_FALLBACK_CHART;
  const st = useChartStudioState(props, spec);
  const targetKind: ChartKind2D | "table" = st.viewMode === "table" ? "table" : spec.kind;

  const applyPaste = () => {
    const p = parseDelimitedTabularText(st.pasteBuffer);
    if (p.headers.length === 0) return;
    const rows = p.rows.map((r) => r.map((cell, idx) => (idx === 0 ? cell : Number(cell.replace(/,/g, "")) || cell)));
    st.commitTable({ title: spec.title, columns: p.headers, rows, alignments: p.headers.map((_, i) => (i === 0 ? "left" : "right")), highlightRowIndices: [] });
    st.setNotice(null);
  };
  const onFile = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    const isCsv = /\.(csv|tsv)$/i.test(f.name);
    reader.onload = () => { if (typeof reader.result === "string" && reader.result) void st.runIntake({ sourceKind: isCsv ? "inline_tsv_csv" : /\.pdf$/i.test(f.name) ? "pdf_bytes" : "xlsx_bytes", payload: reader.result, targetKind }); };
    if (isCsv) reader.readAsText(f); else reader.readAsDataURL(f);
  };

  return (
    <section data-testid="uep-chart-table-studio" aria-label={t("editPlane.chart.studioTitle", "Biểu đồ 2D & Bảng dữ liệu")} style={{ padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "8px" }}>
      <div data-testid="uep-chart-kind-bar" style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        {ALL_CHART_KINDS.map((item) => <button key={item.kind} type="button" disabled={props.disabled} data-testid={`uep-chart-kind-${item.kind}`} aria-pressed={st.viewMode === "chart" && spec.kind === item.kind} onClick={() => { st.setViewMode("chart"); props.onChangeChartsJson(JSON.stringify(convertChartSpecKind(spec, item.kind))); }} style={activeBtnStyle(st.viewMode === "chart" && spec.kind === item.kind)}>{t(item.key, item.fallback)}</button>)}
        <button type="button" disabled={props.disabled} data-testid="uep-table-mode-toggle" aria-pressed={st.viewMode === "table"} onClick={() => st.setViewMode((m) => (m === "table" ? "chart" : "table"))} style={activeBtnStyle(st.viewMode === "table")}><BrandIcon name="table-pro" size={ICON_XS} color="currentColor" /><span>{t("editPlane.chart.tableModeLabel", "Bảng dữ liệu")}</span></button>
      </div>
      <div role="tablist" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
        {([["grid", t("editPlane.intake.tabGrid", "Lưới ô")], ["paste", t("editPlane.intake.tabPaste", "Dán Excel / GSheet")], ["file", t("editPlane.intake.tabFile", "Tải .xlsx/.csv/.pdf")], ["gsheet", t("editPlane.intake.tabGsheet", "Link Google Sheet")]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={st.intakeTab === key} data-testid={`uep-intake-tab-${key}`} onClick={() => st.setIntakeTab(key)} style={activeBtnStyle(st.intakeTab === key)}>{label}</button>
        ))}
      </div>
      <IntakeSourcePanel intakeTab={st.intakeTab} disabled={Boolean(props.disabled)} isLoading={st.isLoading} pasteBuffer={st.pasteBuffer} gsheetUrl={st.gsheetUrl} sheets={st.sheets} selectedSheet={st.selectedSheet} onPasteChange={st.setPasteBuffer} onApplyPaste={applyPaste} onFileChange={onFile} onSelectSheet={(name) => st.selectSheetAndResubmit(name, targetKind)} onGsheetChange={st.setGsheetUrl} onFetchGsheet={() => void st.runIntake({ sourceKind: "gsheet_url", payload: st.gsheetUrl.trim(), targetKind })} />
      {st.notice && (
        <div role="alert" data-testid={st.notice.kind === "auth" ? "uep-gsheet-auth-guide" : "uep-intake-error"} style={{ padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-warning)", backgroundColor: "var(--bg-subtle)", fontSize: "10.5px", color: "var(--text-primary)", display: "flex", flexDirection: "column", gap: "4px" }}>
          <span>{st.notice.text}</span>
          {st.notice.kind === "auth" && <button type="button" data-testid="uep-switch-to-paste-guide-btn" onClick={() => st.setIntakeTab("paste")} style={{ ...BTN_STYLE, alignSelf: "flex-start" }}>{t("editPlane.intake.openPasteNow", "Mở ô dán ⌘C -> ⌘V ngay")}</button>}
        </div>
      )}
      {detectRawTransactionalTable(st.tableSpec) && <RawPivotBar table={st.tableSpec} disabled={Boolean(props.disabled)} onApplyPivot={st.commitTable} onSwitchToTable={() => st.setViewMode("table")} />}
      {st.viewMode === "table" ? <EditableTableModeView table={st.tableSpec} disabled={Boolean(props.disabled)} onUpdateTable={st.commitTable} /> : <OfflineChart2DRenderer ffId={props.ffId} rawJson={props.rawChartsJson} disabled={props.disabled} externalError={props.externalError} onChangeChartsJson={props.onChangeChartsJson} onValidateChartSpec={props.onValidateChartSpec} onRenderChartStage={props.onRenderChartStage} onRetryWithCopilot={props.onRetryWithCopilot} />}
    </section>
  );
};
