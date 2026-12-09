// @story 17.9
// @implements AC-02, AC-05 (.docx Word Intake Parser w/ <=10MB Streaming Guard, <=256 Entries, Path Traversal & XXE/Script Hardening)
//! Bounded, zero-trust `.docx` WordprocessingML parser for extracting structured headings,
//! sections, bullets, tables, and a clean Markdown outline.

use std::io::{Cursor, Read};

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use zip::ZipArchive;

pub const MAX_DOCX_COMPRESSED_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_DOCX_DOCUMENT_XML_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_DOCX_ARCHIVE_ENTRIES: usize = 256;
pub const MAX_DOCX_COMPRESSION_RATIO: f64 = 20.0;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxHeading {
    pub level: u8,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxSection {
    pub heading: String,
    pub level: u8,
    pub paragraphs: Vec<String>,
    pub bullets: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxExtractedTable {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxIntakeResult {
    pub title: String,
    pub headings: Vec<DocxHeading>,
    pub sections: Vec<DocxSection>,
    pub extracted_tables: Vec<DocxExtractedTable>,
    pub markdown_outline: String,
}

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum DocxIntakeError {
    #[error("DOCX_INVALID_FILE: {0}")]
    InvalidFile(String),
    #[error("DOCX_ARCHIVE_LIMIT_EXCEEDED: {0}")]
    ArchiveLimitExceeded(String),
    #[error("DOCX_PATH_TRAVERSAL_REJECTED: {0}")]
    PathTraversalRejected(String),
    #[error("DOCX_XML_SECURITY_REJECTED: {0}")]
    XmlSecurityRejected(String),
    #[error("DOCX_MISSING_DOCUMENT_XML: word/document.xml not found in archive")]
    MissingDocumentXml,
}

impl DocxIntakeError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidFile(_) => "DOCX_INVALID_FILE",
            Self::ArchiveLimitExceeded(_) => "DOCX_ARCHIVE_LIMIT_EXCEEDED",
            Self::PathTraversalRejected(_) => "DOCX_PATH_TRAVERSAL_REJECTED",
            Self::XmlSecurityRejected(_) => "DOCX_XML_SECURITY_REJECTED",
            Self::MissingDocumentXml => "DOCX_MISSING_DOCUMENT_XML",
        }
    }

    pub fn is_size_limit(&self) -> bool {
        matches!(self, Self::ArchiveLimitExceeded(_))
    }
}

fn local_xml_name(name: &[u8]) -> &[u8] {
    match name.iter().rposition(|&b| b == b':') {
        Some(idx) => &name[idx + 1..],
        None => name,
    }
}

/// Iteratively strips raw HTML `<script...>` / `</script...>` tags, neutralizes dangerous HTML
/// tags/event-handler payloads (`<img`, `<svg`, `onerror=`, `javascript:`), and escapes stray angle brackets.
pub fn strip_raw_script_tags(input: &str) -> String {
    let mut cleaned = input.to_string();
    // Fixed-point loop defeats nested tags like `<scr<script></script>ipt>`
    for _ in 0..16 {
        let mut out = String::with_capacity(cleaned.len());
        let mut rest = cleaned.as_str();
        let mut changed = false;
        loop {
            let lower = rest.to_ascii_lowercase();
            let Some(start) = lower.find("<script") else {
                out.push_str(rest);
                break;
            };
            changed = true;
            out.push_str(&rest[..start]);
            let after_open = &lower[start..];
            if let Some(close_rel) = after_open.find("</script") {
                if let Some(end_gt) = after_open[close_rel..].find('>') {
                    rest = &rest[start + close_rel + end_gt + 1..];
                    continue;
                }
            }
            if let Some(gt_rel) = after_open.find('>') {
                rest = &rest[start + gt_rel + 1..];
            } else {
                break;
            }
        }
        // Strip any residual closing `</script ...>` tags case-insensitively
        loop {
            let lower = out.to_ascii_lowercase();
            let Some(pos) = lower.find("</script") else {
                break;
            };
            changed = true;
            if let Some(gt_rel) = lower[pos..].find('>') {
                out.replace_range(pos..pos + gt_rel + 1, "");
            } else {
                out.truncate(pos);
            }
        }
        cleaned = out;
        if !changed {
            break;
        }
    }
    // Neutralize dangerous active HTML tags / handlers / schemes and escape raw angle brackets in DOCX text
    let mut sanitized = cleaned.replace('<', "&lt;").replace('>', "&gt;");
    for pat in [
        "javascript:",
        "vbscript:",
        "onerror=",
        "onload=",
        "onclick=",
    ] {
        loop {
            let lower = sanitized.to_ascii_lowercase();
            let Some(idx) = lower.find(pat) else {
                break;
            };
            sanitized.replace_range(idx..idx + pat.len(), "");
        }
    }
    sanitized
}

fn validate_zip_entry_name(name: &str) -> Result<(), DocxIntakeError> {
    if name.is_empty() || name.contains('\0') || name.starts_with('/') || name.contains('\\') {
        return Err(DocxIntakeError::PathTraversalRejected(format!(
            "Unsafe ZIP entry path '{name}'"
        )));
    }
    for segment in name.split('/') {
        if segment == ".." {
            return Err(DocxIntakeError::PathTraversalRejected(format!(
                "ZIP entry contains parent traversal '..': '{name}'"
            )));
        }
    }
    Ok(())
}

fn heading_level_from_style(style_val: &str) -> Option<u8> {
    let norm = style_val.trim().to_ascii_lowercase();
    if norm == "title" {
        return Some(1);
    }
    if norm == "subtitle" {
        return Some(2);
    }
    if let Some(rest) = norm.strip_prefix("heading") {
        let digits: String = rest.chars().filter(|c| c.is_ascii_digit()).collect();
        if let Ok(lvl) = digits.parse::<u8>() {
            return Some(lvl.clamp(1, 6));
        }
    }
    None
}

/// Parses raw `.docx` bytes into structured headings, sections, tables, and a Markdown outline.
/// Enforces:
/// - Compressed payload `<= 10 MiB`
/// - ZIP magic header + `<= 256` entries
/// - Rejects path traversal entry names (`..`, `\`, leading `/`, `\0`)
/// - Streaming uncompressed read cap `<= 10 MiB` on `word/document.xml`
/// - Rejects `Event::DocType` / DTD declarations (XXE defense)
/// - Strips `<script>` tags from extracted text
pub fn parse_docx_bytes(bytes: &[u8]) -> Result<DocxIntakeResult, DocxIntakeError> {
    if bytes.is_empty() {
        return Err(DocxIntakeError::InvalidFile(
            "Empty .docx payload".to_string(),
        ));
    }
    if bytes.len() > MAX_DOCX_COMPRESSED_BYTES {
        return Err(DocxIntakeError::ArchiveLimitExceeded(format!(
            "Compressed .docx size {} exceeds {} byte limit",
            bytes.len(),
            MAX_DOCX_COMPRESSED_BYTES
        )));
    }
    if !bytes.starts_with(b"PK\x03\x04") {
        return Err(DocxIntakeError::InvalidFile(
            "Invalid .docx ZIP magic signature".to_string(),
        ));
    }

    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| DocxIntakeError::InvalidFile(format!("Corrupt .docx ZIP archive: {e}")))?;

    if archive.len() > MAX_DOCX_ARCHIVE_ENTRIES {
        return Err(DocxIntakeError::ArchiveLimitExceeded(format!(
            "Archive entry count {} exceeds {} entry limit",
            archive.len(),
            MAX_DOCX_ARCHIVE_ENTRIES
        )));
    }

    let mut doc_entry_idx: Option<usize> = None;
    let mut total_uncompressed: u64 = 0;
    for idx in 0..archive.len() {
        let entry = archive.by_index(idx).map_err(|e| {
            DocxIntakeError::InvalidFile(format!("Failed reading ZIP entry #{idx}: {e}"))
        })?;
        let name = entry
            .name()
            .map_err(|e| {
                DocxIntakeError::InvalidFile(format!("Invalid ZIP entry name #{idx}: {e}"))
            })?
            .into_owned();
        validate_zip_entry_name(&name)?;
        total_uncompressed = total_uncompressed.saturating_add(entry.size());
        if total_uncompressed > MAX_DOCX_DOCUMENT_XML_BYTES as u64 {
            return Err(DocxIntakeError::ArchiveLimitExceeded(format!(
                "Cumulative uncompressed .docx archive size {} exceeds {} byte limit",
                total_uncompressed, MAX_DOCX_DOCUMENT_XML_BYTES
            )));
        }
        let comp = entry.compressed_size().max(1);
        if (entry.size() as f64 / comp as f64) > MAX_DOCX_COMPRESSION_RATIO && entry.size() > 65_536
        {
            return Err(DocxIntakeError::ArchiveLimitExceeded(format!(
                "ZIP entry '{}' exceeds maximum compression ratio {}",
                name, MAX_DOCX_COMPRESSION_RATIO
            )));
        }
        if name == "word/document.xml" {
            if entry.size() > MAX_DOCX_DOCUMENT_XML_BYTES as u64 {
                return Err(DocxIntakeError::ArchiveLimitExceeded(format!(
                    "Declared word/document.xml size {} exceeds {} byte limit",
                    entry.size(),
                    MAX_DOCX_DOCUMENT_XML_BYTES
                )));
            }
            doc_entry_idx = Some(idx);
        }
    }

    let doc_idx = doc_entry_idx.ok_or(DocxIntakeError::MissingDocumentXml)?;
    let mut doc_file = archive.by_index(doc_idx).map_err(|e| {
        DocxIntakeError::InvalidFile(format!("Failed opening word/document.xml: {e}"))
    })?;

    let mut xml_buf = Vec::new();
    let mut limited = (&mut doc_file).take((MAX_DOCX_DOCUMENT_XML_BYTES as u64).saturating_add(1));
    limited.read_to_end(&mut xml_buf).map_err(|e| {
        DocxIntakeError::InvalidFile(format!("Failed decompressing word/document.xml: {e}"))
    })?;
    if xml_buf.len() > MAX_DOCX_DOCUMENT_XML_BYTES {
        return Err(DocxIntakeError::ArchiveLimitExceeded(format!(
            "Decompressed word/document.xml stream exceeded {} byte zip-bomb limit",
            MAX_DOCX_DOCUMENT_XML_BYTES
        )));
    }

    let xml_str = std::str::from_utf8(&xml_buf).map_err(|e| {
        DocxIntakeError::InvalidFile(format!("word/document.xml is not valid UTF-8: {e}"))
    })?;

    parse_wordprocessing_xml(xml_str)
}

#[derive(Debug, Clone)]
struct ParsedParagraph {
    heading_level: Option<u8>,
    is_list_item: bool,
    text: String,
}

fn parse_wordprocessing_xml(xml: &str) -> Result<DocxIntakeResult, DocxIntakeError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut buf = Vec::new();
    let mut in_p = false;
    let mut in_p_pr = false;
    let mut in_t = false;
    let mut in_script_tag = false;
    let mut in_tbl = false;
    let mut in_tr = false;
    let mut in_tc = false;

    let mut cur_heading_level: Option<u8> = None;
    let mut cur_is_list = false;
    let mut cur_p_text = String::new();

    let mut paragraphs: Vec<ParsedParagraph> = Vec::new();
    let mut tables: Vec<DocxExtractedTable> = Vec::new();
    let mut cur_table_rows: Vec<Vec<String>> = Vec::new();
    let mut cur_row_cells: Vec<String> = Vec::new();
    let mut cur_cell_parts: Vec<String> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::DocType(_)) => {
                return Err(DocxIntakeError::XmlSecurityRejected(
                    "DOCTYPE / DTD declarations are forbidden in .docx XML (XXE defense)"
                        .to_string(),
                ));
            }
            Ok(Event::Start(e)) => match local_xml_name(e.name().as_ref()) {
                b"tbl" => {
                    in_tbl = true;
                    cur_table_rows.clear();
                }
                b"tr" if in_tbl => {
                    in_tr = true;
                    cur_row_cells.clear();
                }
                b"tc" if in_tr => {
                    in_tc = true;
                    cur_cell_parts.clear();
                }
                b"p" => {
                    in_p = true;
                    in_p_pr = false;
                    cur_heading_level = None;
                    cur_is_list = false;
                    cur_p_text.clear();
                }
                b"pPr" if in_p => {
                    in_p_pr = true;
                }
                b"numPr" if in_p && in_p_pr => {
                    cur_is_list = true;
                }
                b"pStyle" if in_p && in_p_pr => {
                    for attr in e.attributes().flatten() {
                        if local_xml_name(attr.key.as_ref()) == b"val" {
                            let val = String::from_utf8_lossy(attr.value.as_ref());
                            if let Some(lvl) = heading_level_from_style(&val) {
                                cur_heading_level = Some(lvl);
                            } else if val.to_ascii_lowercase().contains("list") {
                                cur_is_list = true;
                            }
                        }
                    }
                }
                b"t" if in_p => {
                    in_t = true;
                }
                b"script" => {
                    in_script_tag = true;
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => match local_xml_name(e.name().as_ref()) {
                b"pStyle" if in_p && in_p_pr => {
                    for attr in e.attributes().flatten() {
                        if local_xml_name(attr.key.as_ref()) == b"val" {
                            let val = String::from_utf8_lossy(attr.value.as_ref());
                            if let Some(lvl) = heading_level_from_style(&val) {
                                cur_heading_level = Some(lvl);
                            } else if val.to_ascii_lowercase().contains("list") {
                                cur_is_list = true;
                            }
                        }
                    }
                }
                b"numPr" if in_p && in_p_pr => {
                    cur_is_list = true;
                }
                b"tab" if in_p => {
                    cur_p_text.push(' ');
                }
                b"br" | b"cr" if in_p => {
                    cur_p_text.push('\n');
                }
                _ => {}
            },
            Ok(Event::Text(t)) if in_p && in_t && !in_script_tag => {
                if let Ok(decoded) = t.decode() {
                    cur_p_text.push_str(&decoded);
                }
            }
            Ok(Event::CData(c)) if in_p && in_t && !in_script_tag => {
                let text = String::from_utf8_lossy(c.as_ref());
                cur_p_text.push_str(&text);
            }
            Ok(Event::GeneralRef(r)) if in_p && in_t && !in_script_tag => {
                let name = String::from_utf8_lossy(r.as_ref());
                match name.as_ref() {
                    "amp" => cur_p_text.push('&'),
                    "lt" => cur_p_text.push('<'),
                    "gt" => cur_p_text.push('>'),
                    "quot" => cur_p_text.push('"'),
                    "apos" => cur_p_text.push('\''),
                    other if other.starts_with('#') => {
                        if let Some(ch) = parse_char_entity(other) {
                            cur_p_text.push(ch);
                        }
                    }
                    other => {
                        return Err(DocxIntakeError::XmlSecurityRejected(format!(
                            "Custom XML entity reference '&{other};' is forbidden"
                        )));
                    }
                }
            }
            Ok(Event::End(e)) => match local_xml_name(e.name().as_ref()) {
                b"script" => in_script_tag = false,
                b"t" => in_t = false,
                b"pPr" => in_p_pr = false,
                b"p" => {
                    let sanitized = strip_raw_script_tags(&cur_p_text).trim().to_string();
                    if in_tc {
                        if !sanitized.is_empty() {
                            cur_cell_parts.push(sanitized);
                        }
                    } else if !sanitized.is_empty() {
                        paragraphs.push(ParsedParagraph {
                            heading_level: cur_heading_level,
                            is_list_item: cur_is_list,
                            text: sanitized,
                        });
                    }
                    in_p = false;
                    in_p_pr = false;
                    in_t = false;
                }
                b"tc" if in_tc => {
                    cur_row_cells.push(cur_cell_parts.join(" ").trim().to_string());
                    cur_cell_parts.clear();
                    in_tc = false;
                }
                b"tr" if in_tr => {
                    if cur_row_cells.iter().any(|c| !c.is_empty()) {
                        cur_table_rows.push(std::mem::take(&mut cur_row_cells));
                    } else {
                        cur_row_cells.clear();
                    }
                    in_tr = false;
                }
                b"tbl" if in_tbl => {
                    if !cur_table_rows.is_empty() {
                        let mut iter = std::mem::take(&mut cur_table_rows).into_iter();
                        let headers = iter.next().unwrap_or_default();
                        let rows: Vec<Vec<String>> = iter.collect();
                        tables.push(DocxExtractedTable { headers, rows });
                    }
                    in_tbl = false;
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxIntakeError::InvalidFile(format!(
                    "Malformed word/document.xml: {e}"
                )));
            }
            _ => {}
        }
        buf.clear();
    }

    let mut headings = Vec::new();
    let mut sections: Vec<DocxSection> = Vec::new();
    let mut inferred_title: Option<String> = None;

    for para in paragraphs {
        if let Some(level) = para.heading_level {
            if inferred_title.is_none() && level == 1 {
                inferred_title = Some(para.text.clone());
            }
            headings.push(DocxHeading {
                level,
                text: para.text.clone(),
            });
            sections.push(DocxSection {
                heading: para.text,
                level,
                paragraphs: Vec::new(),
                bullets: Vec::new(),
            });
        } else {
            if sections.is_empty() {
                sections.push(DocxSection {
                    heading: "Overview".to_string(),
                    level: 2,
                    paragraphs: Vec::new(),
                    bullets: Vec::new(),
                });
            }
            let current = sections.last_mut().expect("non-empty sections");
            if para.is_list_item {
                current.bullets.push(para.text);
            } else {
                current.paragraphs.push(para.text);
            }
        }
    }

    let title = inferred_title
        .or_else(|| headings.first().map(|h| h.text.clone()))
        .unwrap_or_else(|| "Untitled Document".to_string());

    let mut outline = String::new();
    outline.push_str(&format!("# {title}\n\n"));
    for sec in &sections {
        let hashes = "#".repeat((sec.level.clamp(1, 6)) as usize);
        if !(sec.level == 1 && sec.heading == title) {
            outline.push_str(&format!("{hashes} {}\n\n", sec.heading));
        }
        for p in &sec.paragraphs {
            outline.push_str(p);
            outline.push_str("\n\n");
        }
        for b in &sec.bullets {
            outline.push_str(&format!("- {b}\n"));
        }
        if !sec.bullets.is_empty() {
            outline.push('\n');
        }
    }
    for (idx, tbl) in tables.iter().enumerate() {
        if tbl.headers.is_empty() {
            continue;
        }
        outline.push_str(&format!("### Table {}\n\n", idx + 1));
        outline.push_str(&format!("| {} |\n", tbl.headers.join(" | ")));
        let sep: Vec<&str> = tbl.headers.iter().map(|_| "---").collect();
        outline.push_str(&format!("| {} |\n", sep.join(" | ")));
        for row in &tbl.rows {
            outline.push_str(&format!("| {} |\n", row.join(" | ")));
        }
        outline.push('\n');
    }

    Ok(DocxIntakeResult {
        title,
        headings,
        sections,
        extracted_tables: tables,
        markdown_outline: outline.trim_end().to_string(),
    })
}

fn parse_char_entity(raw: &str) -> Option<char> {
    let body = raw.strip_prefix('#')?;
    let code = if let Some(hex) = body.strip_prefix('x').or_else(|| body.strip_prefix('X')) {
        u32::from_str_radix(hex, 16).ok()?
    } else {
        body.parse::<u32>().ok()?
    };
    char::from_u32(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn build_test_docx(document_xml: &str, extra_entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default();
            zw.start_file("[Content_Types].xml", opts).unwrap();
            zw.write_all(b"<Types/>").unwrap();
            zw.start_file("word/document.xml", opts).unwrap();
            zw.write_all(document_xml.as_bytes()).unwrap();
            for (name, data) in extra_entries {
                zw.start_file(*name, opts).unwrap();
                zw.write_all(data).unwrap();
            }
            zw.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn parses_headings_bullets_tables_and_strips_script_tags() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Series A Pitch</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Traction &amp; KPIs</w:t></w:r></w:p>
            <w:p><w:r><w:t>ARR reached $2.4M<script>alert(1)</script> in Q4.</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>142% NRR</w:t></w:r></w:p>
            <w:tbl>
              <w:tr><w:tc><w:p><w:r><w:t>Quarter</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ARR</w:t></w:r></w:p></w:tc></w:tr>
              <w:tr><w:tc><w:p><w:r><w:t>Q4</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>$2.4M</w:t></w:r></w:p></w:tc></w:tr>
            </w:tbl>
          </w:body>
        </w:document>"#;
        let bytes = build_test_docx(xml, &[]);
        let res = parse_docx_bytes(&bytes).expect("parse valid docx");
        assert_eq!(res.title, "Series A Pitch");
        assert_eq!(res.headings.len(), 2);
        assert_eq!(res.sections.len(), 2);
        assert_eq!(res.sections[1].paragraphs[0], "ARR reached $2.4M in Q4.");
        assert_eq!(res.sections[1].bullets, vec!["142% NRR"]);
        assert_eq!(res.extracted_tables.len(), 1);
        assert_eq!(res.extracted_tables[0].headers, vec!["Quarter", "ARR"]);
        assert_eq!(res.extracted_tables[0].rows[0], vec!["Q4", "$2.4M"]);
        assert!(!res.markdown_outline.contains("<script"));
    }

    #[test]
    fn rejects_xxe_doctype_and_path_traversal() {
        let xxe_xml = r#"<?xml version="1.0"?>
        <!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
        <w:document><w:body><w:p><w:r><w:t>Hi</w:t></w:r></w:p></w:body></w:document>"#;
        let xxe_docx = build_test_docx(xxe_xml, &[]);
        let err = parse_docx_bytes(&xxe_docx).expect_err("xxe doctype must fail");
        assert_eq!(err.code(), "DOCX_XML_SECURITY_REJECTED");

        let trav_docx = build_test_docx(
            r#"<w:document><w:body/></w:document>"#,
            &[("../../etc/passwd", b"x")],
        );
        let err2 = parse_docx_bytes(&trav_docx).expect_err("traversal must fail");
        assert_eq!(err2.code(), "DOCX_PATH_TRAVERSAL_REJECTED");
    }

    #[test]
    fn rejects_zip_bomb_exceeding_10mb_document_xml() {
        let huge_payload = "A".repeat(MAX_DOCX_DOCUMENT_XML_BYTES + 1024);
        let huge_xml = format!(
            r#"<w:document><w:body><w:p><w:r><w:t>{huge_payload}</w:t></w:r></w:p></w:body></w:document>"#
        );
        let bomb = build_test_docx(&huge_xml, &[]);
        assert!(bomb.len() < MAX_DOCX_COMPRESSED_BYTES);
        let err = parse_docx_bytes(&bomb).expect_err("zip bomb >10MB must fail");
        assert_eq!(err.code(), "DOCX_ARCHIVE_LIMIT_EXCEEDED");
    }
}
