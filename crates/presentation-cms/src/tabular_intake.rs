// @story 17.2
// @implements AC-01, AC-04 (4-Source Tabular Intake, Bounded .xlsx Multi-Sheet Reader, SSRF-Safe Google Sheets Guard & Raw-Data Auto-Pivot)
//! Deterministic 4-source tabular intake and Raw-Data Auto-Pivot engine extending
//! `chart_normalizer.rs` (`Story 06.5`) to emit BOTH `ChartSpecV12` (7 `ChartKind2D` with
//! `largest_remainder_percentages` 100.0% proportional conversion) and `TableSpecV1`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read};

use base64::Engine as _;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use zip::ZipArchive;

use crate::chart_normalizer::{
    extract_pdf_table_rows, largest_remainder_percentages, parse_delimited_table,
    parse_localized_number_with_unit, ChartNormalizerError, MAX_CSV_BYTES, MAX_PDF_BYTES,
};
use crate::charts_2d::{
    validate_chart_spec_v12, ChartColorToken, ChartDataPoint, ChartKind2D, ChartSeries,
    ChartSpecV12, CHART_MAX_ABS_VALUE, CHART_MAX_LABEL_CHARS, CHART_MAX_POINTS_PER_SERIES,
    CHART_MAX_SERIES,
};

pub const MAX_XLSX_COMPRESSED_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_XLSX_DECOMPRESSED_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_XLSX_ARCHIVE_ENTRIES: usize = 512;
pub const MAX_XLSX_SHEETS: usize = 32;
pub const MAX_GSHEET_CSV_BYTES: usize = 5 * 1024 * 1024;
pub const RAW_TRANSACTIONAL_ROW_THRESHOLD: usize = 20;
pub const DEFAULT_PIVOT_TOP_N: usize = 10;

const COLOR_CYCLE: &[ChartColorToken] = &[
    ChartColorToken::HumanAccent,
    ChartColorToken::AgentAccent,
    ChartColorToken::StateSuccess,
    ChartColorToken::StateInfo,
    ChartColorToken::StateWarning,
    ChartColorToken::TextSecondary,
];

const FORMULA_ERROR_TOKENS: &[&str] = &[
    "#REF!", "#DIV/0!", "#N/A", "#VALUE!", "#NAME?", "#NUM!", "#NULL!",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TabularSourceKind {
    InlineTsvCsv,
    XlsxBytes,
    PdfBytes,
    GsheetUrl,
}

impl TabularSourceKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::InlineTsvCsv => "inline_tsv_csv",
            Self::XlsxBytes => "xlsx_bytes",
            Self::PdfBytes => "pdf_bytes",
            Self::GsheetUrl => "gsheet_url",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TableColumnAlignment {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableSourceMeta {
    pub source_kind: TabularSourceKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selected_sheet: Option<String>,
    pub row_count: usize,
    pub col_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detected_unit: Option<String>,
    pub is_pivoted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableSpecV1 {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub alignments: Vec<TableColumnAlignment>,
    #[serde(default)]
    pub highlight_row_indices: Vec<usize>,
    pub source_meta: TableSourceMeta,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetSummary {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gid: Option<String>,
    pub row_count: usize,
    pub col_count: usize,
    pub looks_aggregated: bool,
    pub sample_rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PivotAggFn {
    Sum,
    Avg,
    Count,
    PercentShare,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PivotSpec {
    pub group_by_col: usize,
    pub metric_cols: Vec<usize>,
    pub agg_fn: PivotAggFn,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top_n: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetDisplayKind {
    Pie,
    Donut,
    #[serde(rename = "100_stacked")]
    OneHundredStacked,
    Bar,
    Line,
    Area,
    Funnel,
    Table,
}

impl TargetDisplayKind {
    pub fn to_chart_kind(self) -> ChartKind2D {
        match self {
            Self::Pie => ChartKind2D::Pie,
            Self::Donut => ChartKind2D::Donut,
            Self::OneHundredStacked => ChartKind2D::OneHundredStacked,
            Self::Bar | Self::Table => ChartKind2D::Bar,
            Self::Line => ChartKind2D::Line,
            Self::Area => ChartKind2D::Area,
            Self::Funnel => ChartKind2D::Funnel,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabularIntakeOptions {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub selected_sheet: Option<String>,
    #[serde(default)]
    pub target_kind: Option<TargetDisplayKind>,
    #[serde(default)]
    pub pivot_spec: Option<PivotSpec>,
}

impl Default for TabularIntakeOptions {
    fn default() -> Self {
        Self {
            title: None,
            selected_sheet: None,
            target_kind: Some(TargetDisplayKind::Bar),
            pivot_spec: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabularIntakeResult {
    pub sheets: Vec<SheetSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selected_sheet: Option<String>,
    pub is_raw_transactional: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggested_pivot: Option<PivotSpec>,
    pub chart_spec: ChartSpecV12,
    pub table_spec: TableSpecV1,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedGsheetUrl {
    pub spreadsheet_id: String,
    pub gid: Option<String>,
    pub export_csv_url: String,
}

#[derive(Debug, Error)]
pub enum TabularIntakeError {
    #[error("E_GSHEET_INVALID_URL: {0}")]
    InvalidGsheetUrl(String),
    #[error("E_GSHEET_AIRGAPPED_BLOCKED: Outbound Google Sheets fetch is blocked in local_only/air-gapped mode. Copy cells (Cmd+C) and paste directly (Cmd+V) offline.")]
    GsheetAirgappedBlocked,
    #[error("E_GSHEET_AUTH_REQUIRED: {0}")]
    GsheetAuthRequired(String),
    #[error("E_XLSX_ARCHIVE_LIMIT: {0}")]
    XlsxArchiveLimit(String),
    #[error("E_XLSX_MULTI_SHEET_CHOICE_REQUIRED: Workbook has multiple sheets; please select a sheet tab.")]
    MultiSheetChoiceRequired { sheets: Vec<SheetSummary> },
    #[error("E_TABULAR_PARSE_FAILED: {0}")]
    ParseFailed(String),
    #[error("{0}")]
    Normalizer(#[from] ChartNormalizerError),
}

impl TabularIntakeError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidGsheetUrl(_) => "E_GSHEET_INVALID_URL",
            Self::GsheetAirgappedBlocked => "E_GSHEET_AIRGAPPED_BLOCKED",
            Self::GsheetAuthRequired(_) => "E_GSHEET_AUTH_REQUIRED",
            Self::XlsxArchiveLimit(_) => "E_XLSX_ARCHIVE_LIMIT",
            Self::MultiSheetChoiceRequired { .. } => "E_XLSX_MULTI_SHEET_CHOICE_REQUIRED",
            Self::ParseFailed(_) => "E_TABULAR_PARSE_FAILED",
            Self::Normalizer(e) => e.code(),
        }
    }

    pub fn multi_sheet_metadata(&self) -> Option<&[SheetSummary]> {
        match self {
            Self::MultiSheetChoiceRequired { sheets } => Some(sheets),
            _ => None,
        }
    }
}

/// Checks fail-closed air-gap / `local_only` mode before any outbound Google Sheets request.
pub fn check_gsheet_airgapped(local_only: bool) -> Result<(), TabularIntakeError> {
    if local_only || is_cowok_airgapped_env() {
        return Err(TabularIntakeError::GsheetAirgappedBlocked);
    }
    Ok(())
}

pub fn is_cowok_airgapped_env() -> bool {
    std::env::var("COWOK_AIRGAPPED")
        .ok()
        .map(|v| {
            matches!(
                v.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false)
}

/// Strictly validates a Google Sheets URL against the SSRF host allowlist (`https://docs.google.com` ONLY)
/// matching `https://docs.google.com/spreadsheets/d/([a-zA-Z0-9-_]+)` and extracting optional `#gid=` / `?gid=`.
pub fn parse_and_validate_gsheet_url(raw_url: &str) -> Result<ParsedGsheetUrl, TabularIntakeError> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 || trimmed.chars().any(char::is_whitespace) {
        return Err(TabularIntakeError::InvalidGsheetUrl(
            "URL must be a non-empty single-line HTTPS Google Sheets link".to_string(),
        ));
    }

    let Some(rest) = trimmed.strip_prefix("https://docs.google.com/spreadsheets/d/") else {
        return Err(TabularIntakeError::InvalidGsheetUrl(
            "Only https://docs.google.com/spreadsheets/d/<id> URLs are permitted".to_string(),
        ));
    };

    // Guard against userinfo/host spoofing or path traversal
    if trimmed.contains('@') || trimmed.contains('\\') || rest.contains("..") {
        return Err(TabularIntakeError::InvalidGsheetUrl(
            "Unsafe characters or host spoofing detected in Google Sheets URL".to_string(),
        ));
    }

    let id_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let spreadsheet_id = &rest[..id_end];
    if spreadsheet_id.len() < 10
        || spreadsheet_id.len() > 128
        || !spreadsheet_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(TabularIntakeError::InvalidGsheetUrl(
            "Invalid Google Sheets spreadsheet ID format".to_string(),
        ));
    }

    let tail = &rest[id_end..];
    let gid = extract_gid_from_tail(tail);
    let export_csv_url = match &gid {
        Some(g) => format!(
            "https://docs.google.com/spreadsheets/d/{spreadsheet_id}/export?format=csv&gid={g}"
        ),
        None => {
            format!("https://docs.google.com/spreadsheets/d/{spreadsheet_id}/export?format=csv")
        }
    };

    Ok(ParsedGsheetUrl {
        spreadsheet_id: spreadsheet_id.to_string(),
        gid,
        export_csv_url,
    })
}

fn extract_gid_from_tail(tail: &str) -> Option<String> {
    let mut parts = Vec::new();
    if let Some(hash_idx) = tail.find('#') {
        parts.push(&tail[hash_idx + 1..]);
    }
    if let Some(q_idx) = tail.find('?') {
        let q_part = match tail[q_idx + 1..].find('#') {
            Some(end) => &tail[q_idx + 1..q_idx + 1 + end],
            None => &tail[q_idx + 1..],
        };
        parts.push(q_part);
    }
    for segment in parts {
        for kv in segment.split('&') {
            if let Some(val) = kv.strip_prefix("gid=") {
                let digits = val.trim();
                if !digits.is_empty()
                    && digits.len() <= 24
                    && digits.bytes().all(|b| b.is_ascii_digit())
                {
                    return Some(digits.to_string());
                }
            }
        }
    }
    None
}

/// Validates an HTTP response fetched from Google Sheets export endpoint.
/// Deterministically returns `E_GSHEET_AUTH_REQUIRED` on `401/403`, `accounts.google.com` login
/// redirect, or `text/html` body so HTML login markup is NEVER parsed as CSV.
pub fn validate_gsheet_http_response(
    status_code: u16,
    content_type: Option<&str>,
    final_url: Option<&str>,
    body: &[u8],
) -> Result<String, TabularIntakeError> {
    if status_code == 401 || status_code == 403 {
        return Err(TabularIntakeError::GsheetAuthRequired(
            "This Google Sheet is private or requires sign-in (HTTP 401/403). Open it in your browser, press Cmd+C -> Cmd+V into the quick paste box offline, or enable 'Anyone with the link can view'.".to_string(),
        ));
    }
    if let Some(url) = final_url {
        let lower_url = url.to_ascii_lowercase();
        if lower_url.contains("accounts.google.com")
            || lower_url.contains("servicelogin")
            || lower_url.contains("signin")
        {
            return Err(TabularIntakeError::GsheetAuthRequired(
                "Google redirected to a sign-in page (accounts.google.com). Copy cells (Cmd+C -> Cmd+V) directly into the offline paste tab.".to_string(),
            ));
        }
    }
    if let Some(ct) = content_type {
        if ct.to_ascii_lowercase().contains("text/html") {
            return Err(TabularIntakeError::GsheetAuthRequired(
                "Google Sheets returned an HTML sign-in or permission page instead of CSV data. Use offline Cmd+C -> Cmd+V paste or share the sheet publicly.".to_string(),
            ));
        }
    }
    if !(200..300).contains(&status_code) {
        return Err(TabularIntakeError::ParseFailed(format!(
            "Google Sheets export returned unexpected HTTP status {status_code}"
        )));
    }
    if body.len() > MAX_GSHEET_CSV_BYTES {
        return Err(TabularIntakeError::ParseFailed(format!(
            "Google Sheets CSV body {} bytes exceeds {} byte limit",
            body.len(),
            MAX_GSHEET_CSV_BYTES
        )));
    }
    let text = String::from_utf8_lossy(body).into_owned();
    let probe = text.trim_start().to_ascii_lowercase();
    if probe.starts_with("<!doctype html")
        || probe.starts_with("<html")
        || probe.contains("accounts.google.com")
    {
        return Err(TabularIntakeError::GsheetAuthRequired(
            "Google Sheets payload contained HTML login markup instead of CSV. Use offline Cmd+C -> Cmd+V paste.".to_string(),
        ));
    }
    Ok(text)
}

/// Decodes a base64 payload while checking decoded byte limit upfront.
/// Strips optional `data:<mime>;base64,` data-URL prefix and ASCII whitespace before decoding.
pub fn decode_base64_bounded(
    raw_b64: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, TabularIntakeError> {
    let trimmed = raw_b64.trim();
    let payload_slice = if trimmed.len() >= 5 && trimmed[..5].eq_ignore_ascii_case("data:") {
        if let Some(comma_idx) = trimmed.find(',') {
            let header = trimmed[..comma_idx].trim();
            if header.len() >= 7 && header[header.len() - 7..].eq_ignore_ascii_case(";base64") {
                &trimmed[comma_idx + 1..]
            } else {
                trimmed
            }
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    let compact: String = payload_slice
        .chars()
        .filter(|c| !c.is_ascii_whitespace())
        .collect();
    // Base64 expands 3 bytes -> 4 chars
    if compact.len() > (max_bytes.saturating_mul(4) / 3).saturating_add(16) {
        return Err(TabularIntakeError::XlsxArchiveLimit(format!(
            "Encoded payload exceeds maximum allowed size of {max_bytes} bytes"
        )));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(compact.as_bytes())
        .map_err(|e| TabularIntakeError::ParseFailed(format!("Invalid base64 payload: {e}")))?;
    if bytes.len() > max_bytes {
        return Err(TabularIntakeError::XlsxArchiveLimit(format!(
            "Decoded payload {} bytes exceeds limit {} bytes",
            bytes.len(),
            max_bytes
        )));
    }
    Ok(bytes)
}

/// Normalizes inline pasted TSV/CSV text (`<= 2MB`, 100% offline).
pub fn intake_inline_tsv_csv(
    raw_text: &str,
    options: &TabularIntakeOptions,
) -> Result<TabularIntakeResult, TabularIntakeError> {
    if raw_text.len() > MAX_CSV_BYTES {
        return Err(TabularIntakeError::ParseFailed(format!(
            "Inline TSV/CSV payload {} bytes exceeds {} bytes",
            raw_text.len(),
            MAX_CSV_BYTES
        )));
    }
    let delim = detect_delimiter_char(raw_text);
    let rows = parse_delimited_table(raw_text, delim);
    let sheet_summary = summarize_sheet("Sheet1", None, &rows);
    build_intake_result(
        TabularSourceKind::InlineTsvCsv,
        vec![sheet_summary],
        Some("Sheet1".to_string()),
        rows,
        options,
    )
}

/// Normalizes a validated Google Sheets CSV text into `ChartSpecV12` + `TableSpecV1`.
pub fn intake_gsheet_csv(
    csv_text: &str,
    gid: Option<&str>,
    options: &TabularIntakeOptions,
) -> Result<TabularIntakeResult, TabularIntakeError> {
    let rows = parse_delimited_table(csv_text, ',');
    let sheet_name = options.selected_sheet.clone().unwrap_or_else(|| match gid {
        Some(g) => format!("Sheet (gid={g})"),
        None => "Sheet1".to_string(),
    });
    let summary = summarize_sheet(&sheet_name, gid.map(str::to_string), &rows);
    build_intake_result(
        TabularSourceKind::GsheetUrl,
        vec![summary],
        Some(sheet_name),
        rows,
        options,
    )
}

/// Normalizes PDF table bytes (`<= 5MB`, reuses `chart_normalizer::extract_pdf_table_rows`).
pub fn intake_pdf_bytes(
    pdf_bytes: &[u8],
    options: &TabularIntakeOptions,
) -> Result<TabularIntakeResult, TabularIntakeError> {
    if pdf_bytes.len() > MAX_PDF_BYTES {
        return Err(TabularIntakeError::Normalizer(
            ChartNormalizerError::PdfTooLarge {
                actual: pdf_bytes.len(),
                max: MAX_PDF_BYTES,
            },
        ));
    }
    let rows = extract_pdf_table_rows(pdf_bytes)?;
    let summary = summarize_sheet("PDF Table 1", None, &rows);
    build_intake_result(
        TabularSourceKind::PdfBytes,
        vec![summary],
        Some("PDF Table 1".to_string()),
        rows,
        options,
    )
}

/// Parses an `.xlsx` workbook with strict `<= 10MB` decompressed zip-bomb protection.
/// When the workbook has `>= 2` sheets and `options.selected_sheet` is `None`, returns
/// `TabularIntakeError::MultiSheetChoiceRequired { sheets }` (`E_XLSX_MULTI_SHEET_CHOICE_REQUIRED`).
pub fn intake_xlsx_bytes(
    xlsx_bytes: &[u8],
    options: &TabularIntakeOptions,
) -> Result<TabularIntakeResult, TabularIntakeError> {
    if xlsx_bytes.is_empty() {
        return Err(TabularIntakeError::ParseFailed(
            "Empty .xlsx workbook bytes".to_string(),
        ));
    }
    if xlsx_bytes.len() > MAX_XLSX_COMPRESSED_BYTES {
        return Err(TabularIntakeError::XlsxArchiveLimit(format!(
            "Compressed .xlsx archive {} bytes exceeds {} byte limit",
            xlsx_bytes.len(),
            MAX_XLSX_COMPRESSED_BYTES
        )));
    }

    let cursor = Cursor::new(xlsx_bytes);
    let mut archive = ZipArchive::new(cursor)
        .map_err(|e| TabularIntakeError::ParseFailed(format!("Invalid .xlsx ZIP archive: {e}")))?;

    if archive.len() > MAX_XLSX_ARCHIVE_ENTRIES {
        return Err(TabularIntakeError::XlsxArchiveLimit(format!(
            ".xlsx archive contains {} entries, exceeding max {} entries limit",
            archive.len(),
            MAX_XLSX_ARCHIVE_ENTRIES
        )));
    }

    let mut total_decompressed: usize = 0;

    // Pre-scan declared uncompressed sizes as fast fail-closed guard
    let mut declared_sum: u64 = 0;
    for idx in 0..archive.len() {
        let entry = archive.by_index(idx).map_err(|e| {
            TabularIntakeError::ParseFailed(format!("Cannot inspect .xlsx entry {idx}: {e}"))
        })?;
        declared_sum = declared_sum.saturating_add(entry.size());
        if declared_sum > MAX_XLSX_DECOMPRESSED_BYTES as u64 {
            return Err(TabularIntakeError::XlsxArchiveLimit(format!(
                "Decompressed .xlsx size ({declared_sum} bytes) exceeds 10MB zip-bomb guard"
            )));
        }
    }

    // Read sharedStrings.xml if present
    let shared_strings = if let Some(xml) = read_zip_entry_bounded(
        &mut archive,
        "xl/sharedStrings.xml",
        &mut total_decompressed,
    )? {
        parse_xlsx_shared_strings(&xml)
    } else {
        Vec::new()
    };

    // Read workbook.xml and workbook.xml.rels to map sheet names -> target worksheet paths
    let workbook_xml =
        read_zip_entry_bounded(&mut archive, "xl/workbook.xml", &mut total_decompressed)?
            .ok_or_else(|| {
                TabularIntakeError::ParseFailed(
                    "Missing xl/workbook.xml in .xlsx archive".to_string(),
                )
            })?;

    let rels_map = if let Some(rels_xml) = read_zip_entry_bounded(
        &mut archive,
        "xl/_rels/workbook.xml.rels",
        &mut total_decompressed,
    )? {
        parse_xlsx_rels(&rels_xml)
    } else {
        HashMap::new()
    };

    let mut sheet_defs = parse_xlsx_workbook_sheets(&workbook_xml, &rels_map);
    if sheet_defs.is_empty() {
        // Fallback: scan xl/worksheets/sheet*.xml directly
        for idx in 0..archive.len() {
            if let Ok(entry) = archive.by_index(idx) {
                if let Ok(name_cow) = entry.name() {
                    let name = name_cow.into_owned();
                    if name.starts_with("xl/worksheets/sheet") && name.ends_with(".xml") {
                        sheet_defs.push((
                            format!("Sheet{}", sheet_defs.len() + 1),
                            Some((sheet_defs.len() + 1).to_string()),
                            name,
                        ));
                    }
                }
            }
        }
    }
    sheet_defs.truncate(MAX_XLSX_SHEETS);

    if sheet_defs.is_empty() {
        return Err(TabularIntakeError::ParseFailed(
            "No worksheets found inside .xlsx archive".to_string(),
        ));
    }

    let mut sheets_meta: Vec<SheetSummary> = Vec::with_capacity(sheet_defs.len());
    let mut sheet_rows_by_name: Vec<(String, Vec<Vec<String>>)> =
        Vec::with_capacity(sheet_defs.len());

    for (sheet_name, sheet_id, target_path) in sheet_defs {
        let Some(sheet_xml) =
            read_zip_entry_bounded(&mut archive, &target_path, &mut total_decompressed)?
        else {
            continue;
        };
        let rows = parse_xlsx_worksheet(&sheet_xml, &shared_strings);
        if rows.is_empty() {
            continue;
        }
        sheets_meta.push(summarize_sheet(&sheet_name, sheet_id, &rows));
        sheet_rows_by_name.push((sheet_name, rows));
    }

    if sheets_meta.is_empty() {
        return Err(TabularIntakeError::ParseFailed(
            "All worksheets in .xlsx archive were empty".to_string(),
        ));
    }

    let chosen = match options
        .selected_sheet
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(requested) => sheet_rows_by_name
            .into_iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(requested))
            .ok_or_else(|| {
                TabularIntakeError::ParseFailed(format!(
                    "Requested sheet '{requested}' not found in workbook"
                ))
            })?,
        None => {
            if sheets_meta.len() >= 2 {
                return Err(TabularIntakeError::MultiSheetChoiceRequired {
                    sheets: sheets_meta,
                });
            }
            sheet_rows_by_name.into_iter().next().ok_or_else(|| {
                TabularIntakeError::ParseFailed("No worksheet data available".to_string())
            })?
        }
    };

    build_intake_result(
        TabularSourceKind::XlsxBytes,
        sheets_meta,
        Some(chosen.0),
        chosen.1,
        options,
    )
}

fn read_zip_entry_bounded(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    entry_path: &str,
    total_decompressed: &mut usize,
) -> Result<Option<String>, TabularIntakeError> {
    let mut file = match archive.by_name(entry_path) {
        Ok(f) => f,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(e) => {
            return Err(TabularIntakeError::ParseFailed(format!(
                "Failed reading zip entry '{entry_path}': {e}"
            )))
        }
    };
    let remaining = MAX_XLSX_DECOMPRESSED_BYTES.saturating_sub(*total_decompressed);
    let mut buf = Vec::new();
    let mut limited = (&mut file).take((remaining as u64).saturating_add(1));
    limited.read_to_end(&mut buf).map_err(|e| {
        TabularIntakeError::ParseFailed(format!("Failed decompressing '{entry_path}': {e}"))
    })?;
    if buf.len() > remaining {
        return Err(TabularIntakeError::XlsxArchiveLimit(format!(
            "Actual decompressed .xlsx stream exceeded {} byte zip-bomb limit while reading '{}'",
            MAX_XLSX_DECOMPRESSED_BYTES, entry_path
        )));
    }
    *total_decompressed = total_decompressed.saturating_add(buf.len());
    Ok(Some(String::from_utf8_lossy(&buf).into_owned()))
}

fn parse_xlsx_shared_strings(xml: &str) -> Vec<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut out = Vec::new();
    let mut in_si = false;
    let mut in_t = false;
    let mut current = String::new();
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => match local_xml_name(e.name().as_ref()) {
                b"si" => {
                    in_si = true;
                    current.clear();
                }
                b"t" if in_si => {
                    in_t = true;
                }
                _ => {}
            },
            Ok(Event::Text(t)) if in_si && in_t => {
                if let Ok(decoded) = t.decode() {
                    current.push_str(&decoded);
                }
            }
            Ok(Event::End(e)) => match local_xml_name(e.name().as_ref()) {
                b"t" => in_t = false,
                b"si" => {
                    out.push(current.clone());
                    current.clear();
                    in_si = false;
                    in_t = false;
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

fn decode_xml_attr(attr: &quick_xml::events::attributes::Attribute<'_>) -> String {
    let raw = String::from_utf8_lossy(attr.value.as_ref());
    raw.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

fn parse_xlsx_rels(xml: &str) -> HashMap<String, String> {
    let mut reader = Reader::from_str(xml);
    let mut map = HashMap::new();
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if local_xml_name(e.name().as_ref()) == b"Relationship" {
                    let mut id = None;
                    let mut target = None;
                    for attr in e.attributes().flatten() {
                        match local_xml_name(attr.key.as_ref()) {
                            b"Id" => id = Some(decode_xml_attr(&attr)),
                            b"Target" => target = Some(decode_xml_attr(&attr)),
                            _ => {}
                        }
                    }
                    if let (Some(k), Some(t)) = (id, target) {
                        let clean = t.trim_start_matches('/');
                        let full = if clean.starts_with("xl/") {
                            clean.to_string()
                        } else {
                            format!("xl/{clean}")
                        };
                        map.insert(k, full);
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    map
}

fn parse_xlsx_workbook_sheets(
    xml: &str,
    rels: &HashMap<String, String>,
) -> Vec<(String, Option<String>, String)> {
    let mut reader = Reader::from_str(xml);
    let mut out = Vec::new();
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if local_xml_name(e.name().as_ref()) == b"sheet" {
                    let mut name = None;
                    let mut sheet_id = None;
                    let mut rel_id = None;
                    for attr in e.attributes().flatten() {
                        match local_xml_name(attr.key.as_ref()) {
                            b"name" => name = Some(decode_xml_attr(&attr)),
                            b"sheetId" => sheet_id = Some(decode_xml_attr(&attr)),
                            b"id" => rel_id = Some(decode_xml_attr(&attr)),
                            _ => {}
                        }
                    }
                    if let Some(sheet_name) = name {
                        let target = rel_id
                            .as_deref()
                            .and_then(|rid| rels.get(rid))
                            .cloned()
                            .unwrap_or_else(|| format!("xl/worksheets/sheet{}.xml", out.len() + 1));
                        out.push((sheet_name, sheet_id, target));
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

fn parse_xlsx_worksheet(xml: &str, shared_strings: &[String]) -> Vec<Vec<String>> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut cell_type = String::new();
    let mut cell_col_idx: Option<usize> = None;
    let mut cell_val = String::new();
    let mut in_v = false;
    let mut in_is_t = false;
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => match local_xml_name(e.name().as_ref()) {
                b"row" => {
                    current_row.clear();
                }
                b"c" => {
                    cell_type.clear();
                    cell_val.clear();
                    cell_col_idx = None;
                    for attr in e.attributes().flatten() {
                        match local_xml_name(attr.key.as_ref()) {
                            b"t" => {
                                cell_type = decode_xml_attr(&attr);
                            }
                            b"r" => {
                                cell_col_idx = parse_cell_ref_col_index(&decode_xml_attr(&attr));
                            }
                            _ => {}
                        }
                    }
                }
                b"v" => in_v = true,
                b"t" if cell_type == "inlineStr" => in_is_t = true,
                _ => {}
            },
            Ok(Event::Text(t)) if in_v || in_is_t => {
                if let Ok(decoded) = t.decode() {
                    cell_val.push_str(&decoded);
                }
            }
            Ok(Event::End(e)) => match local_xml_name(e.name().as_ref()) {
                b"v" => in_v = false,
                b"t" => in_is_t = false,
                b"c" => {
                    let resolved = if cell_type == "s" {
                        cell_val
                            .trim()
                            .parse::<usize>()
                            .ok()
                            .and_then(|idx| shared_strings.get(idx))
                            .cloned()
                            .unwrap_or_default()
                    } else if cell_type == "b" {
                        if cell_val.trim() == "1" {
                            "TRUE".to_string()
                        } else {
                            "FALSE".to_string()
                        }
                    } else {
                        cell_val.trim().to_string()
                    };
                    if let Some(col_idx) = cell_col_idx {
                        if col_idx < 256 {
                            if current_row.len() <= col_idx {
                                current_row.resize(col_idx + 1, String::new());
                            }
                            current_row[col_idx] = resolved;
                        }
                    } else {
                        current_row.push(resolved);
                    }
                }
                b"row" => {
                    if current_row.iter().any(|c| !c.trim().is_empty()) {
                        rows.push(current_row.clone());
                    }
                    current_row.clear();
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    rows
}

fn local_xml_name(raw: &[u8]) -> &[u8] {
    match raw.iter().rposition(|&b| b == b':') {
        Some(pos) => &raw[pos + 1..],
        None => raw,
    }
}

fn parse_cell_ref_col_index(cell_ref: &str) -> Option<usize> {
    let mut col: usize = 0;
    let mut seen_letter = false;
    for b in cell_ref.bytes() {
        if b.is_ascii_alphabetic() {
            seen_letter = true;
            let digit = (b.to_ascii_uppercase() - b'A') as usize + 1;
            col = col.checked_mul(26)?.checked_add(digit)?;
        } else {
            break;
        }
    }
    if seen_letter && col > 0 {
        Some(col - 1)
    } else {
        None
    }
}

fn detect_delimiter_char(raw: &str) -> char {
    let first_line = raw.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    if first_line.matches('\t').count() >= first_line.matches(',').count()
        && first_line.contains('\t')
    {
        '\t'
    } else {
        ','
    }
}

fn summarize_sheet(name: &str, gid: Option<String>, rows: &[Vec<String>]) -> SheetSummary {
    let row_count = rows.len().saturating_sub(1);
    let col_count = rows.iter().map(Vec::len).max().unwrap_or(0);
    let is_raw = detect_raw_transactional(rows);
    let sample_rows = rows.iter().take(5).cloned().collect();
    SheetSummary {
        name: name.to_string(),
        gid,
        row_count,
        col_count,
        looks_aggregated: !is_raw && row_count > 0 && row_count <= RAW_TRANSACTIONAL_ROW_THRESHOLD,
        sample_rows,
    }
}

fn detect_raw_transactional(rows: &[Vec<String>]) -> bool {
    if rows.len() <= 1 {
        return false;
    }
    let data_rows = &rows[1..];
    if data_rows.len() > RAW_TRANSACTIONAL_ROW_THRESHOLD {
        return true;
    }
    let mut seen_labels = HashSet::new();
    for r in data_rows {
        let lbl = r
            .first()
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default();
        if !lbl.is_empty() && !seen_labels.insert(lbl) {
            return true;
        }
    }
    false
}

fn infer_suggested_pivot(rows: &[Vec<String>]) -> Option<PivotSpec> {
    if rows.len() < 2 {
        return None;
    }
    let col_count = rows.iter().map(Vec::len).max().unwrap_or(0);
    if col_count < 2 {
        return None;
    }
    let data_rows = &rows[1..];
    let mut group_by_col: Option<usize> = None;
    let mut metric_cols: Vec<usize> = Vec::new();

    for c in 0..col_count {
        let mut numeric_hits = 0usize;
        let mut non_empty = 0usize;
        for r in data_rows.iter().take(50) {
            let cell = r.get(c).map(String::as_str).unwrap_or("").trim();
            if cell.is_empty() {
                continue;
            }
            non_empty += 1;
            if parse_localized_number_with_unit(cell).is_ok() {
                numeric_hits += 1;
            }
        }
        if non_empty > 0 && numeric_hits * 2 >= non_empty {
            metric_cols.push(c);
        } else if group_by_col.is_none() {
            group_by_col = Some(c);
        }
    }

    let grp = group_by_col.unwrap_or(0);
    if metric_cols.is_empty() && col_count >= 2 {
        metric_cols.push(if grp == 0 { 1 } else { 0 });
    }
    metric_cols.truncate(CHART_MAX_SERIES);
    Some(PivotSpec {
        group_by_col: grp,
        metric_cols,
        agg_fn: PivotAggFn::Sum,
        top_n: Some(DEFAULT_PIVOT_TOP_N),
    })
}

fn scan_formula_errors(rows: &[Vec<String>], warnings: &mut Vec<String>) {
    let mut hits = 0usize;
    for (r_idx, row) in rows.iter().enumerate() {
        for (c_idx, cell) in row.iter().enumerate() {
            let upper = cell.trim().to_ascii_uppercase();
            if FORMULA_ERROR_TOKENS.iter().any(|tok| upper == *tok) {
                hits += 1;
                if hits <= 5 {
                    warnings.push(format!(
                        "Formula error '{}' detected at row {}, col {}; treated safely as missing value.",
                        cell.trim(),
                        r_idx + 1,
                        c_idx + 1
                    ));
                }
            }
        }
    }
    if hits > 5 {
        warnings.push(format!(
            "Additional {} spreadsheet formula error cell(s) skipped safely.",
            hits - 5
        ));
    }
}

type PivotedTableResult = (Vec<String>, Vec<Vec<String>>, Vec<Vec<f64>>, Option<String>);

fn apply_pivot(
    headers: &[String],
    data_rows: &[Vec<String>],
    pivot: &PivotSpec,
) -> PivotedTableResult {
    let group_col = pivot.group_by_col.min(headers.len().saturating_sub(1));
    let mut metric_cols: Vec<usize> = pivot
        .metric_cols
        .iter()
        .copied()
        .filter(|&c| c < headers.len() && c != group_col)
        .take(CHART_MAX_SERIES)
        .collect();
    if metric_cols.is_empty() && headers.len() > 1 {
        metric_cols.push(if group_col == 0 { 1 } else { 0 });
    }

    // Aggregate per group label
    let mut order: Vec<String> = Vec::new();
    let mut sums: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut counts: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    let mut detected_unit: Option<String> = None;

    for row in data_rows {
        let key = row
            .get(group_col)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("(Blank)")
            .chars()
            .take(CHART_MAX_LABEL_CHARS)
            .collect::<String>();
        if !sums.contains_key(&key) {
            order.push(key.clone());
            sums.insert(key.clone(), vec![0.0; metric_cols.len().max(1)]);
            counts.insert(key.clone(), vec![0usize; metric_cols.len().max(1)]);
        }
        let s_vec = sums.get_mut(&key).unwrap();
        let c_vec = counts.get_mut(&key).unwrap();
        if metric_cols.is_empty() {
            s_vec[0] += 1.0;
            c_vec[0] += 1;
        } else {
            for (m_i, &col_i) in metric_cols.iter().enumerate() {
                let raw_cell = row.get(col_i).map(String::as_str).unwrap_or("").trim();
                if matches!(pivot.agg_fn, PivotAggFn::Count) {
                    if !raw_cell.is_empty() {
                        s_vec[m_i] += 1.0;
                        c_vec[m_i] += 1;
                    }
                } else if let Ok(parsed) = parse_localized_number_with_unit(raw_cell) {
                    if detected_unit.is_none() {
                        detected_unit = parsed.unit;
                    }
                    s_vec[m_i] += parsed.value;
                    c_vec[m_i] += 1;
                }
            }
        }
    }

    let mut grouped: Vec<(String, Vec<f64>)> = order
        .into_iter()
        .map(|k| {
            let s = sums.remove(&k).unwrap_or_default();
            let c = counts.remove(&k).unwrap_or_default();
            let vals: Vec<f64> = s
                .into_iter()
                .zip(c)
                .map(|(sum_v, cnt)| match pivot.agg_fn {
                    PivotAggFn::Avg => {
                        if cnt > 0 {
                            ((sum_v / cnt as f64) * 100.0).round() / 100.0
                        } else {
                            0.0
                        }
                    }
                    PivotAggFn::Count => cnt as f64,
                    PivotAggFn::Sum | PivotAggFn::PercentShare => (sum_v * 100.0).round() / 100.0,
                })
                .collect();
            (k, vals)
        })
        .collect();

    // Deterministic Top-N + "Khác" rollup
    if let Some(top_n) = pivot.top_n.filter(|&n| n > 0 && grouped.len() > n) {
        grouped.sort_by(|a, b| {
            let va = a.1.first().copied().unwrap_or(0.0);
            let vb = b.1.first().copied().unwrap_or(0.0);
            vb.partial_cmp(&va)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.0.cmp(&b.0))
        });
        let rest = grouped.split_off(top_n);
        let m_len = grouped.first().map(|g| g.1.len()).unwrap_or(1);
        let mut other_vals = vec![0.0; m_len];
        for (_, vals) in rest {
            for (i, v) in vals.into_iter().enumerate() {
                if i < other_vals.len() {
                    other_vals[i] += v;
                }
            }
        }
        grouped.push(("Khác".to_string(), other_vals));
    }

    // If PercentShare requested, convert each metric series via largest_remainder_percentages
    if matches!(pivot.agg_fn, PivotAggFn::PercentShare) && !grouped.is_empty() {
        let m_len = grouped[0].1.len();
        for m_i in 0..m_len {
            let raw_series: Vec<f64> = grouped.iter().map(|g| g.1[m_i].max(0.0)).collect();
            if let Ok(pcts) = largest_remainder_percentages(&raw_series) {
                for (row_i, p) in pcts.into_iter().enumerate() {
                    grouped[row_i].1[m_i] = p;
                }
            }
        }
        detected_unit = Some("%".to_string());
    }

    let mut out_headers = vec![headers
        .get(group_col)
        .cloned()
        .unwrap_or_else(|| "Category".to_string())];
    if metric_cols.is_empty() {
        out_headers.push("Count".to_string());
    } else {
        for &c in &metric_cols {
            out_headers.push(
                headers
                    .get(c)
                    .cloned()
                    .unwrap_or_else(|| format!("Series {}", c + 1)),
            );
        }
    }

    let mut out_rows = Vec::with_capacity(grouped.len());
    let mut series_matrix: Vec<Vec<f64>> =
        vec![Vec::with_capacity(grouped.len()); out_headers.len() - 1];
    for (label, vals) in &grouped {
        let mut row = Vec::with_capacity(out_headers.len());
        row.push(label.clone());
        for (i, &v) in vals.iter().enumerate() {
            if i < series_matrix.len() {
                series_matrix[i].push(v);
            }
            row.push(format_clean_number(v));
        }
        out_rows.push(row);
    }

    (out_headers, out_rows, series_matrix, detected_unit)
}

fn format_clean_number(v: f64) -> String {
    if (v - v.round()).abs() < 1e-6 {
        format!("{}", v.round() as i64)
    } else {
        format!("{v:.2}")
    }
}

fn infer_column_alignments(col_count: usize, rows: &[Vec<String>]) -> Vec<TableColumnAlignment> {
    (0..col_count)
        .map(|c| {
            let mut numeric = 0usize;
            let mut non_empty = 0usize;
            for r in rows.iter().take(50) {
                let cell = r.get(c).map(String::as_str).unwrap_or("").trim();
                if cell.is_empty() {
                    continue;
                }
                non_empty += 1;
                if parse_localized_number_with_unit(cell).is_ok() {
                    numeric += 1;
                }
            }
            if non_empty > 0 && numeric * 2 >= non_empty {
                TableColumnAlignment::Right
            } else {
                TableColumnAlignment::Left
            }
        })
        .collect()
}

fn build_intake_result(
    source_kind: TabularSourceKind,
    sheets: Vec<SheetSummary>,
    selected_sheet: Option<String>,
    raw_rows: Vec<Vec<String>>,
    options: &TabularIntakeOptions,
) -> Result<TabularIntakeResult, TabularIntakeError> {
    if raw_rows.len() < 2 {
        return Err(TabularIntakeError::Normalizer(
            ChartNormalizerError::EmptySource(
                "Tabular source must include at least 1 header row and 1 data row".to_string(),
            ),
        ));
    }

    let mut warnings = Vec::new();
    scan_formula_errors(&raw_rows, &mut warnings);

    let col_count = raw_rows.iter().map(Vec::len).max().unwrap_or(0);
    if col_count < 2 {
        return Err(TabularIntakeError::Normalizer(
            ChartNormalizerError::InvalidTableFormat(
                "Tabular source requires at least 2 columns (category + metric)".to_string(),
            ),
        ));
    }

    let headers: Vec<String> = (0..col_count)
        .map(|i| {
            raw_rows[0]
                .get(i)
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.chars().take(CHART_MAX_LABEL_CHARS).collect::<String>())
                .unwrap_or_else(|| format!("Column {}", i + 1))
        })
        .collect();
    let data_rows: Vec<Vec<String>> = raw_rows[1..]
        .iter()
        .map(|r| {
            (0..col_count)
                .map(|i| r.get(i).map(|s| s.trim().to_string()).unwrap_or_default())
                .collect()
        })
        .collect();

    let is_raw_transactional = detect_raw_transactional(&raw_rows);
    let suggested_pivot = if is_raw_transactional {
        infer_suggested_pivot(&raw_rows)
    } else {
        None
    };

    let active_pivot = options.pivot_spec.clone().or_else(|| {
        if is_raw_transactional {
            suggested_pivot.clone()
        } else {
            None
        }
    });

    let target_display = options.target_kind.unwrap_or(TargetDisplayKind::Bar);
    let chart_kind = target_display.to_chart_kind();

    let (chart_headers, chart_rows, series_matrix, detected_unit, _chart_is_pivoted) =
        if let Some(ref piv) = active_pivot {
            let (h, r, m, u) = apply_pivot(&headers, &data_rows, piv);
            (h, r, m, u, true)
        } else {
            let mut unit: Option<String> = None;
            let num_series = (col_count - 1).min(CHART_MAX_SERIES);
            let mut mat: Vec<Vec<f64>> = vec![Vec::new(); num_series];
            let capped_rows: Vec<Vec<String>> = data_rows
                .iter()
                .take(CHART_MAX_POINTS_PER_SERIES)
                .cloned()
                .collect();
            for row in &capped_rows {
                for (s_i, col) in mat.iter_mut().enumerate().take(num_series) {
                    let cell = row.get(s_i + 1).map(String::as_str).unwrap_or("");
                    match parse_localized_number_with_unit(cell) {
                        Ok(parsed) => {
                            if unit.is_none() {
                                unit = parsed.unit;
                            }
                            col.push(
                                parsed
                                    .value
                                    .clamp(-CHART_MAX_ABS_VALUE, CHART_MAX_ABS_VALUE),
                            );
                        }
                        Err(_) => {
                            col.push(0.0);
                        }
                    }
                }
            }
            (headers.clone(), capped_rows, mat, unit, false)
        };

    // Build ChartSpecV12 (converting proportionally to 100.0% via largest_remainder_percentages when needed)
    let mut series_out = Vec::new();
    let mut final_unit = detected_unit.clone();
    for (s_i, vals) in series_matrix.iter().enumerate() {
        let series_name = chart_headers
            .get(s_i + 1)
            .cloned()
            .unwrap_or_else(|| format!("Series {}", s_i + 1));
        let normalized_vals: Vec<f64> = if chart_kind.is_proportional() {
            let non_neg: Vec<f64> = vals.iter().map(|v| v.max(0.0)).collect();
            let sum: f64 = non_neg.iter().sum();
            if sum > 0.0 {
                final_unit = Some("%".to_string());
                largest_remainder_percentages(&non_neg)?
            } else {
                let eq = 100.0 / (non_neg.len().max(1) as f64);
                let uniform = vec![eq; non_neg.len().max(1)];
                largest_remainder_percentages(&uniform)?
            }
        } else {
            vals.iter()
                .map(|v| v.clamp(-CHART_MAX_ABS_VALUE, CHART_MAX_ABS_VALUE))
                .collect()
        };

        let points: Vec<ChartDataPoint> = chart_rows
            .iter()
            .enumerate()
            .map(|(p_i, r)| {
                let lbl = r
                    .first()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Item")
                    .chars()
                    .take(CHART_MAX_LABEL_CHARS)
                    .collect::<String>();
                ChartDataPoint {
                    label: lbl,
                    value: normalized_vals.get(p_i).copied().unwrap_or(0.0),
                    color_token: Some(COLOR_CYCLE[p_i % COLOR_CYCLE.len()]),
                }
            })
            .collect();

        if !points.is_empty() {
            series_out.push(ChartSeries {
                name: series_name,
                points,
            });
        }
    }

    let title = options
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| selected_sheet.clone())
        .unwrap_or_else(|| "Data Studio Chart".to_string());

    let chart_spec = ChartSpecV12 {
        kind: chart_kind,
        title: title.chars().take(CHART_MAX_LABEL_CHARS).collect(),
        unit: final_unit,
        aria_summary: None,
        series: series_out,
    };
    let validated =
        validate_chart_spec_v12(&chart_spec).map_err(ChartNormalizerError::Validation)?;

    // Build TableSpecV1 (keep explicit pivot if user provided pivot_spec, else raw multi-column rows capped to 500)
    let (tbl_cols, tbl_rows, tbl_pivoted) = if options.pivot_spec.is_some() {
        (chart_headers, chart_rows, true)
    } else {
        (headers, data_rows.into_iter().take(500).collect(), false)
    };
    let alignments = infer_column_alignments(tbl_cols.len(), &tbl_rows);
    let table_spec = TableSpecV1 {
        source_meta: TableSourceMeta {
            source_kind,
            selected_sheet: selected_sheet.clone(),
            row_count: tbl_rows.len(),
            col_count: tbl_cols.len(),
            detected_unit,
            is_pivoted: tbl_pivoted,
        },
        columns: tbl_cols,
        rows: tbl_rows,
        alignments,
        highlight_row_indices: Vec::new(),
    };

    Ok(TabularIntakeResult {
        sheets,
        selected_sheet,
        is_raw_transactional,
        suggested_pivot,
        chart_spec: validated.normalized_spec,
        table_spec,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn build_minimal_xlsx(sheets: &[(&str, Vec<Vec<&str>>)]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();

            let mut wb_sheets = String::new();
            let mut rels_entries = String::new();
            for (i, (name, _)) in sheets.iter().enumerate() {
                let idx = i + 1;
                wb_sheets.push_str(&format!(
                    "<sheet name=\"{name}\" sheetId=\"{idx}\" r:id=\"rId{idx}\"/>"
                ));
                rels_entries.push_str(&format!(
                    "<Relationship Id=\"rId{idx}\" Target=\"worksheets/sheet{idx}.xml\"/>"
                ));
            }
            let workbook_xml = format!(
                "<?xml version=\"1.0\"?><workbook xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>{wb_sheets}</sheets></workbook>"
            );
            let rels_xml =
                format!("<?xml version=\"1.0\"?><Relationships>{rels_entries}</Relationships>");

            zip.start_file("xl/workbook.xml", opts).unwrap();
            zip.write_all(workbook_xml.as_bytes()).unwrap();
            zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
            zip.write_all(rels_xml.as_bytes()).unwrap();

            for (i, (_, rows)) in sheets.iter().enumerate() {
                let idx = i + 1;
                let mut rows_xml = String::new();
                for (r_i, r) in rows.iter().enumerate() {
                    rows_xml.push_str(&format!("<row r=\"{}\">", r_i + 1));
                    for (c_i, val) in r.iter().enumerate() {
                        let col_ch = (b'A' + (c_i as u8)) as char;
                        let cell_ref = format!("{col_ch}{}", r_i + 1);
                        if val.parse::<f64>().is_ok() {
                            rows_xml.push_str(&format!("<c r=\"{cell_ref}\"><v>{val}</v></c>"));
                        } else {
                            rows_xml.push_str(&format!(
                                "<c r=\"{cell_ref}\" t=\"inlineStr\"><is><t>{val}</t></is></c>"
                            ));
                        }
                    }
                    rows_xml.push_str("</row>");
                }
                let sheet_xml = format!(
                    "<?xml version=\"1.0\"?><worksheet><sheetData>{rows_xml}</sheetData></worksheet>"
                );
                zip.start_file(format!("xl/worksheets/sheet{idx}.xml"), opts)
                    .unwrap();
                zip.write_all(sheet_xml.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        cursor.into_inner()
    }

    #[test]
    fn inline_tsv_auto_pivots_raw_transactional_data_and_converts_pie_to_100_percent() {
        let mut tsv = String::from("Region\tRevenue\n");
        for i in 0..25 {
            let region = match i % 4 {
                0 => "North",
                1 => "South",
                2 => "East",
                _ => "West",
            };
            tsv.push_str(&format!("{region}\t{}\n", (i + 1) * 10));
        }
        tsv.push_str("Broken\t#DIV/0!\n");

        let res = intake_inline_tsv_csv(
            &tsv,
            &TabularIntakeOptions {
                title: Some("Regional Share".to_string()),
                selected_sheet: None,
                target_kind: Some(TargetDisplayKind::Pie),
                pivot_spec: None,
            },
        )
        .expect("intake inline tsv");

        assert!(res.is_raw_transactional);
        assert!(res.suggested_pivot.is_some());
        assert!(
            !res.warnings.is_empty(),
            "Formula error #DIV/0! must emit warning"
        );
        let sum: f64 = res.chart_spec.series[0]
            .points
            .iter()
            .map(|p| p.value)
            .sum();
        assert!(
            (sum - 100.0).abs() <= 0.05,
            "Pie chart must sum to 100%, got {sum}"
        );
        assert_eq!(res.table_spec.columns, vec!["Region", "Revenue"]);
        assert_eq!(res.table_spec.alignments[1], TableColumnAlignment::Right);
    }

    #[test]
    fn xlsx_multi_sheet_requires_choice_and_respects_selected_sheet() {
        let bytes = build_minimal_xlsx(&[
            (
                "Summary",
                vec![vec!["Quarter", "ARR"], vec!["Q1", "120"], vec!["Q2", "180"]],
            ),
            (
                "RawOrders",
                vec![vec!["SKU", "Units"], vec!["A", "10"], vec!["B", "20"]],
            ),
        ]);

        let err = intake_xlsx_bytes(&bytes, &TabularIntakeOptions::default()).unwrap_err();
        assert_eq!(err.code(), "E_XLSX_MULTI_SHEET_CHOICE_REQUIRED");
        assert_eq!(err.multi_sheet_metadata().unwrap().len(), 2);

        let ok = intake_xlsx_bytes(
            &bytes,
            &TabularIntakeOptions {
                selected_sheet: Some("Summary".to_string()),
                ..TabularIntakeOptions::default()
            },
        )
        .expect("selected sheet should succeed");
        assert_eq!(ok.selected_sheet.as_deref(), Some("Summary"));
        assert_eq!(ok.chart_spec.series[0].points.len(), 2);
    }

    #[test]
    fn xlsx_zip_bomb_triggers_archive_limit_error() {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut cursor);
            let opts =
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            zip.start_file("xl/workbook.xml", opts).unwrap();
            let giant = vec![b'A'; MAX_XLSX_DECOMPRESSED_BYTES + 4096];
            zip.write_all(&giant).unwrap();
            zip.finish().unwrap();
        }
        let err =
            intake_xlsx_bytes(&cursor.into_inner(), &TabularIntakeOptions::default()).unwrap_err();
        assert_eq!(err.code(), "E_XLSX_ARCHIVE_LIMIT");
    }

    #[test]
    fn gsheet_url_ssrf_airgap_and_auth_guards() {
        let parsed = parse_and_validate_gsheet_url(
            "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=123456",
        )
        .expect("valid gsheet url");
        assert_eq!(parsed.gid.as_deref(), Some("123456"));
        assert!(parsed
            .export_csv_url
            .ends_with("export?format=csv&gid=123456"));

        assert_eq!(
            parse_and_validate_gsheet_url("http://127.0.0.1/spreadsheets/d/123456789012")
                .unwrap_err()
                .code(),
            "E_GSHEET_INVALID_URL"
        );
        assert_eq!(
            parse_and_validate_gsheet_url("https://evil.com/spreadsheets/d/123456789012")
                .unwrap_err()
                .code(),
            "E_GSHEET_INVALID_URL"
        );
        assert_eq!(
            check_gsheet_airgapped(true).unwrap_err().code(),
            "E_GSHEET_AIRGAPPED_BLOCKED"
        );
        assert_eq!(
            validate_gsheet_http_response(403, Some("text/plain"), None, b"Forbidden")
                .unwrap_err()
                .code(),
            "E_GSHEET_AUTH_REQUIRED"
        );
        assert_eq!(
            validate_gsheet_http_response(
                200,
                Some("text/html; charset=utf-8"),
                Some("https://accounts.google.com/ServiceLogin"),
                b"<!DOCTYPE html><html>Sign in</html>"
            )
            .unwrap_err()
            .code(),
            "E_GSHEET_AUTH_REQUIRED"
        );
    }

    #[test]
    fn decode_base64_strips_data_url_prefix_and_whitespace() {
        let b64 = "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,\n  SGVsbG8g\tV29ybGQ= \n";
        let decoded = decode_base64_bounded(b64, 1024).expect("data-url base64 decodes");
        assert_eq!(decoded, b"Hello World");
    }

    #[test]
    fn xlsx_archive_entry_count_limit_blocks_zip_entry_dos() {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();
            for i in 0..=(MAX_XLSX_ARCHIVE_ENTRIES) {
                zip.start_file(format!("e_{i}.txt"), opts).unwrap();
                zip.write_all(b"x").unwrap();
            }
            zip.finish().unwrap();
        }
        let err =
            intake_xlsx_bytes(&cursor.into_inner(), &TabularIntakeOptions::default()).unwrap_err();
        assert_eq!(err.code(), "E_XLSX_ARCHIVE_LIMIT");
    }

    #[test]
    fn table_spec_is_pivoted_reflects_whether_table_rows_were_pivoted() {
        let tsv = "Region\tRevenue\nNorth\t100\nSouth\t200\nNorth\t150\n";
        let unpivoted_tbl = intake_inline_tsv_csv(
            tsv,
            &TabularIntakeOptions {
                pivot_spec: None,
                ..TabularIntakeOptions::default()
            },
        )
        .expect("raw transactional intake");
        assert!(unpivoted_tbl.is_raw_transactional);
        assert!(
            !unpivoted_tbl.table_spec.source_meta.is_pivoted,
            "table_spec.source_meta.is_pivoted must be false when table_spec.rows are raw"
        );
        assert_eq!(unpivoted_tbl.table_spec.rows.len(), 3);

        let pivoted_tbl = intake_inline_tsv_csv(
            tsv,
            &TabularIntakeOptions {
                pivot_spec: Some(PivotSpec {
                    group_by_col: 0,
                    metric_cols: vec![1],
                    agg_fn: PivotAggFn::Sum,
                    top_n: None,
                }),
                ..TabularIntakeOptions::default()
            },
        )
        .expect("explicit pivot intake");
        assert!(
            pivoted_tbl.table_spec.source_meta.is_pivoted,
            "table_spec.source_meta.is_pivoted must be true when pivot_spec pivoted table_spec.rows"
        );
        assert_eq!(pivoted_tbl.table_spec.rows.len(), 2);
    }
}
