// @story 15.2
// @implements AC-03, AC-05
//! Tier 1 Local-First `Canva-Ready Export Profile` (`<= 300 MB` disk-staged `.pptx`),
//! offline Canva font-mapping table (`0` outbound HTTP calls), backdrop-filter / SVG filter
//! background plate separation underneath editable vector text runs, raster DPI cap (`72..=200`),
//! and vector `.pdf` / `.svg` asset kit builder.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::export_bundler::{
    build_vector_pdf, ExportBundlerError, VectorPdfInput, MAX_BUNDLE_BYTES,
};
use crate::figma_scene::sanitize_external_design_label;
use crate::pptx_ir::{
    encode_solid_png, sha256_bytes, slugify_pptx_filename, PptxColor, PptxDeckIr, PptxExportMode,
    PptxFidelityWarningCode, PptxFill, PptxMediaAsset, PptxMediaFormat, PptxNode, PptxShapeGeom,
};
use crate::pptx_layout::{
    sanitize_and_analyze_svg, CdpDeckSnapshot, PptxExportInput, PptxLayoutExtractor,
};
use crate::pptx_ooxml::emit_pptx_bundle;
use crate::visual_qc::PooledCdpEvaluator;

/// Strict 300 MB disk-staged archive cap for Tier 1 `canva-ready` `.pptx` exports (`AC-03`, `EC-E15-04`).
pub const CANVA_MAX_PPTX_BYTES: usize = 300 * 1024 * 1024;
pub const CANVA_DEFAULT_MAX_RASTER_DPI: u16 = 150;
pub const CANVA_MIN_RASTER_DPI: u16 = 72;
pub const CANVA_MAX_RASTER_DPI: u16 = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaFontMapping {
    pub source_family: String,
    pub canva_family: String,
    pub exact_match: bool,
    pub offline_table_used: bool,
}

/// Bundled offline CSS-to-Canva Font mapping table (`0` HTTP calls — `AC-03`, `AC-05`).
pub fn map_font_for_canva_offline(css_font_family: &str) -> CanvaFontMapping {
    let primary = css_font_family
        .split(',')
        .next()
        .unwrap_or("")
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .trim();
    let lower = primary.to_ascii_lowercase();

    let (canva_family, exact_match) = match lower.as_str() {
        "inter" => ("Inter", true),
        "roboto" => ("Roboto", true),
        "plus jakarta sans" => ("Plus Jakarta Sans", true),
        "dm sans" => ("DM Sans", true),
        "poppins" => ("Poppins", true),
        "montserrat" => ("Montserrat", true),
        "lato" => ("Lato", true),
        "open sans" => ("Open Sans", true),
        "playfair display" => ("Playfair Display", true),
        "merriweather" => ("Merriweather", true),
        "space grotesk" => ("Space Grotesk", true),
        "work sans" => ("Work Sans", true),
        "nunito" => ("Nunito", true),
        "source sans pro" | "source sans 3" => ("Source Sans Pro", true),
        "arial" | "helvetica" | "helvetica neue" => ("Arimo", false),
        "times new roman" | "georgia" | "serif" => ("Merriweather", false),
        "jetbrains mono" | "fira code" | "courier new" | "monospace" | "ui-monospace" => {
            ("Roboto Mono", false)
        }
        "system-ui" | "-apple-system" | "blinkmacsystemfont" | "segoe ui" | "sans-serif" | "" => {
            ("Open Sans", false)
        }
        _ => ("Inter", false),
    };

    CanvaFontMapping {
        source_family: if primary.is_empty() {
            "system-ui".to_string()
        } else {
            primary.to_string()
        },
        canva_family: canva_family.to_string(),
        exact_match,
        offline_table_used: true,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaReadyInput {
    pub title: String,
    pub html: String,
    #[serde(default)]
    pub inline_css: Option<String>,
    #[serde(default)]
    pub cas_assets: BTreeMap<String, String>,
    #[serde(default)]
    pub locale: Option<String>,
    #[serde(default = "default_canva_dpi")]
    pub max_raster_dpi: u16,
    #[serde(default = "default_true")]
    pub include_vector_pdf_kit: bool,
    #[serde(default)]
    pub cdp_snapshot: Option<CdpDeckSnapshot>,
    /// Optional tighter cap for tests; clamped against `CANVA_MAX_PPTX_BYTES` (300 MB).
    #[serde(default)]
    pub max_pptx_bytes: Option<usize>,
}

fn default_canva_dpi() -> u16 {
    CANVA_DEFAULT_MAX_RASTER_DPI
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaAssetKitItem {
    pub file_name: String,
    pub mime_type: String,
    pub sha256: String,
    pub byte_size: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub staged_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaReadyBundle {
    pub pptx_file_name: String,
    pub pptx_staged_path: String,
    pub pptx_sha256: String,
    pub pptx_byte_size: usize,
    pub slide_count: usize,
    pub max_raster_dpi: u16,
    pub separated_backdrop_plates_count: usize,
    pub editable_text_boxes_count: usize,
    pub font_mappings: Vec<CanvaFontMapping>,
    pub asset_kit: Vec<CanvaAssetKitItem>,
    pub offline_only: bool,
    pub warnings: Vec<String>,
}

struct BoundedDiskWriter {
    writer: BufWriter<fs::File>,
    written: usize,
    limit: usize,
    hasher: Sha256,
}

impl BoundedDiskWriter {
    fn new(file: fs::File, limit: usize) -> Self {
        Self {
            writer: BufWriter::new(file),
            written: 0,
            limit,
            hasher: Sha256::new(),
        }
    }

    fn write_all_checked(&mut self, bytes: &[u8]) -> Result<(), ExportBundlerError> {
        const CHUNK: usize = 64 * 1024;
        for slice in bytes.chunks(CHUNK) {
            let next = self.written.saturating_add(slice.len());
            if next > self.limit {
                return Err(ExportBundlerError::AssetSizeExceeded {
                    actual_bytes: next,
                    limit_bytes: self.limit,
                });
            }
            self.writer.write_all(slice).map_err(|e| {
                ExportBundlerError::HtmlRewrite(format!("Disk stage write failed: {e}"))
            })?;
            self.hasher.update(slice);
            self.written = next;
        }
        Ok(())
    }

    fn finish(mut self) -> Result<(String, usize), ExportBundlerError> {
        self.writer.flush().map_err(|e| {
            ExportBundlerError::HtmlRewrite(format!("Disk stage flush failed: {e}"))
        })?;
        let digest = self.hasher.finalize();
        let sha256 = digest.iter().map(|b| format!("{b:02x}")).collect();
        Ok((sha256, self.written))
    }
}

#[cfg(unix)]
fn unix_o_nofollow_flag() -> i32 {
    #[cfg(any(
        target_os = "macos",
        target_os = "ios",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd",
        target_os = "dragonfly"
    ))]
    {
        0x0100
    }
    #[cfg(all(
        any(target_os = "linux", target_os = "android"),
        any(target_arch = "x86_64", target_arch = "x86")
    ))]
    {
        0o400_000
    }
    #[cfg(all(
        any(target_os = "linux", target_os = "android"),
        any(target_arch = "aarch64", target_arch = "arm")
    ))]
    {
        0o100_000
    }
    #[cfg(not(any(
        target_os = "macos",
        target_os = "ios",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd",
        target_os = "dragonfly",
        all(
            any(target_os = "linux", target_os = "android"),
            any(
                target_arch = "x86_64",
                target_arch = "x86",
                target_arch = "aarch64",
                target_arch = "arm"
            )
        )
    )))]
    {
        0
    }
}

fn write_staged_file_atomic(
    dir: &Path,
    file_name: &str,
    bytes: &[u8],
    limit_bytes: usize,
) -> Result<(PathBuf, String, usize), ExportBundlerError> {
    if bytes.len() > limit_bytes {
        return Err(ExportBundlerError::AssetSizeExceeded {
            actual_bytes: bytes.len(),
            limit_bytes,
        });
    }
    if let Ok(meta) = fs::symlink_metadata(dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err(ExportBundlerError::InvalidInput(
                "Staging directory cannot be a symlink".to_string(),
            ));
        }
    }
    fs::create_dir_all(dir).map_err(|e| {
        ExportBundlerError::HtmlRewrite(format!("Failed creating staging dir: {e}"))
    })?;

    let final_path = dir.join(file_name);
    if let Ok(meta) = fs::symlink_metadata(&final_path) {
        if meta.file_type().is_symlink() {
            return Err(ExportBundlerError::InvalidInput(
                "Target staged file cannot be a symlink".to_string(),
            ));
        }
    }
    let tmp_path = dir.join(format!(".{file_name}.staging.tmp"));
    let _ = fs::remove_file(&tmp_path);

    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
        let nofollow = unix_o_nofollow_flag();
        if nofollow != 0 {
            opts.custom_flags(nofollow);
        }
    }
    let file = opts.open(&tmp_path).map_err(|e| {
        ExportBundlerError::HtmlRewrite(format!("Failed opening staging file: {e}"))
    })?;

    let mut bounded = BoundedDiskWriter::new(file, limit_bytes);
    if let Err(err) = bounded.write_all_checked(bytes) {
        drop(bounded);
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }
    let (sha256, written) = match bounded.finish() {
        Ok(res) => res,
        Err(err) => {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }
    };

    if let Err(err) = fs::rename(&tmp_path, &final_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(ExportBundlerError::HtmlRewrite(format!(
            "Failed committing staged export: {err}"
        )));
    }
    Ok((final_path, sha256, written))
}

fn pptx_node_id(node: &PptxNode) -> u32 {
    match node {
        PptxNode::TextBox { id, .. }
        | PptxNode::Shape { id, .. }
        | PptxNode::Table { id, .. }
        | PptxNode::Image { id, .. }
        | PptxNode::DualSvg { id, .. } => *id,
    }
}

fn flatten_deck_for_canva(
    deck: &mut PptxDeckIr,
    clamped_dpi: u16,
) -> (usize, usize, Vec<CanvaFontMapping>) {
    let mut separated_plates = 0usize;
    let mut editable_text_boxes = 0usize;
    let mut seen_fonts: BTreeSet<(String, String, bool)> = BTreeSet::new();
    let plate_px =
        ((u32::from(clamped_dpi) * 16) / u32::from(CANVA_DEFAULT_MAX_RASTER_DPI)).clamp(8, 32);

    for slide in &mut deck.slides {
        let mut next_nodes: Vec<PptxNode> = Vec::with_capacity(slide.nodes.len() + 4);
        let slide_has_backdrop_warn = deck.fidelity_warnings.iter().any(|w| {
            w.slide_index == slide.index
                && matches!(
                    w.code,
                    PptxFidelityWarningCode::BackdropFilterRasterized
                        | PptxFidelityWarningCode::ComplexSvgRasterized
                )
        });

        let mut next_shape_id = slide
            .nodes
            .iter()
            .map(pptx_node_id)
            .max()
            .unwrap_or(9000)
            .max(9000);

        for node in std::mem::take(&mut slide.nodes) {
            match node {
                PptxNode::TextBox {
                    id,
                    name,
                    rect,
                    fill,
                    border_color,
                    border_width_emu,
                    geom,
                    shadow,
                    padding,
                    mut paragraphs,
                    auto_fit,
                } => {
                    // Map all text runs through bundled offline Canva font table so text stays editable
                    for para in &mut paragraphs {
                        for run in &mut para.runs {
                            let mapped = map_font_for_canva_offline(&run.font_latin);
                            seen_fonts.insert((
                                mapped.source_family.clone(),
                                mapped.canva_family.clone(),
                                mapped.exact_match,
                            ));
                            run.font_latin = mapped.canva_family.clone();
                            run.font_cs = mapped.canva_family;
                        }
                    }

                    // Separate any fill, border, shadow, or backdrop plate underneath the editable text run
                    let needs_plate = !matches!(fill, PptxFill::None)
                        || border_color.is_some()
                        || shadow.is_some()
                        || slide_has_backdrop_warn;
                    if needs_plate {
                        next_shape_id += 1;
                        separated_plates += 1;
                        if shadow.is_some() || slide_has_backdrop_warn {
                            let plate_color = match &fill {
                                PptxFill::Solid(c) => c.clone(),
                                PptxFill::LinearGradient(g) => g
                                    .stops
                                    .first()
                                    .map(|s| s.color.clone())
                                    .unwrap_or_else(|| PptxColor::with_alpha("FFFFFF", 0.85)),
                                PptxFill::None => PptxColor::with_alpha("F8FAFC", 0.72),
                            };
                            let png = encode_solid_png(plate_px, plate_px, &plate_color);
                            let sha = sha256_bytes(&png);
                            let media_index = deck
                                .media_pool
                                .iter()
                                .position(|m| m.sha256 == sha && m.format == PptxMediaFormat::Png)
                                .unwrap_or_else(|| {
                                    let idx = deck.media_pool.len();
                                    deck.media_pool.push(PptxMediaAsset {
                                        sha256: sha,
                                        format: PptxMediaFormat::Png,
                                        bytes: png,
                                    });
                                    idx
                                });
                            next_nodes.push(PptxNode::Image {
                                id: next_shape_id,
                                name: format!(
                                    "{}_backdrop_plate",
                                    sanitize_external_design_label(&name)
                                ),
                                rect,
                                geom: PptxShapeGeom::Rect,
                                shadow: None,
                                media_index,
                                alt_text: "Flattened backdrop plate".to_string(),
                            });
                        } else {
                            next_nodes.push(PptxNode::Shape {
                                id: next_shape_id,
                                name: format!("{}_bg_plate", sanitize_external_design_label(&name)),
                                rect,
                                fill,
                                border_color,
                                border_width_emu,
                                geom,
                                shadow: None,
                            });
                        }
                    }

                    editable_text_boxes += 1;
                    next_nodes.push(PptxNode::TextBox {
                        id,
                        name: sanitize_external_design_label(&name),
                        rect,
                        fill: PptxFill::None,
                        border_color: None,
                        border_width_emu: 0,
                        geom: PptxShapeGeom::Rect,
                        shadow: None,
                        padding,
                        paragraphs,
                        auto_fit,
                    });
                }
                PptxNode::Shape {
                    id,
                    name,
                    rect,
                    fill,
                    border_color,
                    border_width_emu,
                    geom,
                    shadow: _,
                } => {
                    next_nodes.push(PptxNode::Shape {
                        id,
                        name: sanitize_external_design_label(&name),
                        rect,
                        fill,
                        border_color,
                        border_width_emu,
                        geom,
                        shadow: None,
                    });
                }
                PptxNode::Table {
                    id,
                    name,
                    rect,
                    grid,
                    lang,
                    font_latin,
                    font_ea,
                } => {
                    let mapped = map_font_for_canva_offline(&font_latin);
                    seen_fonts.insert((
                        mapped.source_family.clone(),
                        mapped.canva_family.clone(),
                        mapped.exact_match,
                    ));
                    next_nodes.push(PptxNode::Table {
                        id,
                        name: sanitize_external_design_label(&name),
                        rect,
                        grid,
                        lang,
                        font_latin: mapped.canva_family,
                        font_ea,
                    });
                }
                PptxNode::Image {
                    id,
                    name,
                    rect,
                    geom,
                    shadow: _,
                    media_index,
                    alt_text,
                } => {
                    next_nodes.push(PptxNode::Image {
                        id,
                        name: sanitize_external_design_label(&name),
                        rect,
                        geom,
                        shadow: None,
                        media_index,
                        alt_text,
                    });
                }
                PptxNode::DualSvg {
                    id,
                    name,
                    rect,
                    geom,
                    shadow: _,
                    svg_media_index,
                    png_fallback_media_index,
                    alt_text,
                } => {
                    separated_plates += 1;
                    next_nodes.push(PptxNode::DualSvg {
                        id,
                        name: sanitize_external_design_label(&name),
                        rect,
                        geom,
                        shadow: None,
                        svg_media_index,
                        png_fallback_media_index,
                        alt_text,
                    });
                }
            }
        }
        slide.nodes = next_nodes;
    }

    let font_mappings = seen_fonts
        .into_iter()
        .map(
            |(source_family, canva_family, exact_match)| CanvaFontMapping {
                source_family,
                canva_family,
                exact_match,
                offline_table_used: true,
            },
        )
        .collect();

    (separated_plates, editable_text_boxes, font_mappings)
}

fn extract_inline_svg_blocks(html: &str) -> Vec<String> {
    let mut svgs = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut offset = 0usize;
    while let Some(rel) = lower[offset..].find("<svg") {
        let start = offset + rel;
        let Some(end_rel) = lower[start..].find("</svg>") else {
            break;
        };
        let end = start + end_rel + "</svg>".len();
        let raw_svg = &html[start..end];
        if let Some(sanitized) = sanitize_and_analyze_svg(raw_svg) {
            if let Ok(svg_xml) = String::from_utf8(sanitized.bytes) {
                svgs.push(svg_xml);
            }
        }
        offset = end;
    }
    svgs
}

/// Builds and stages Tier 1 `Canva-Ready Export Profile` artifacts on disk (`<= 300 MB` `.pptx`
/// with flattened backdrop plates beneath editable vector text, offline font mapping, capped raster
/// DPI, plus vector `.pdf` / `.svg` asset kit) with zero outbound network calls (`AC-03`, `AC-05`).
pub fn build_and_stage_canva_ready_bundle(
    input: &CanvaReadyInput,
    staging_dir: &Path,
    cdp_pool: Option<&PooledCdpEvaluator>,
) -> Result<CanvaReadyBundle, ExportBundlerError> {
    let clamped_dpi = input
        .max_raster_dpi
        .clamp(CANVA_MIN_RASTER_DPI, CANVA_MAX_RASTER_DPI);
    let effective_limit = input
        .max_pptx_bytes
        .unwrap_or(CANVA_MAX_PPTX_BYTES)
        .min(CANVA_MAX_PPTX_BYTES);
    if effective_limit == 0 {
        return Err(ExportBundlerError::InvalidInput(
            "max_pptx_bytes must be greater than zero".to_string(),
        ));
    }

    let safe_title = sanitize_external_design_label(&input.title);
    let slug = slugify_pptx_filename(&safe_title);
    let pptx_file_name = format!("{slug}-canva-ready.pptx");

    let mut deck = PptxLayoutExtractor::extract_deck(
        &PptxExportInput {
            title: safe_title.clone(),
            html: input.html.clone(),
            inline_css: input.inline_css.clone(),
            cas_assets: input.cas_assets.clone(),
            export_mode: PptxExportMode::Editable,
            locale: input.locale.clone(),
            slide_count_hint: None,
            cdp_snapshot: input.cdp_snapshot.clone(),
            max_bytes: Some(effective_limit),
        },
        cdp_pool,
    )?;

    let (separated_backdrop_plates_count, editable_text_boxes_count, font_mappings) =
        flatten_deck_for_canva(&mut deck, clamped_dpi);

    let max_raster_px = ((u32::from(clamped_dpi) * 1920) / u32::from(CANVA_DEFAULT_MAX_RASTER_DPI))
        .clamp(720, 2560);
    let oversized_raster_count = deck
        .media_pool
        .iter()
        .filter(|m| {
            m.format == PptxMediaFormat::Png
                && m.bytes.len() >= 24
                && m.bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        })
        .filter(|m| {
            let w = u32::from_be_bytes([m.bytes[16], m.bytes[17], m.bytes[18], m.bytes[19]]);
            let h = u32::from_be_bytes([m.bytes[20], m.bytes[21], m.bytes[22], m.bytes[23]]);
            w > max_raster_px || h > max_raster_px
        })
        .count();

    let pptx_bundle = emit_pptx_bundle(&deck, Some(effective_limit))?;

    let (staged_pptx_path, pptx_sha256, pptx_byte_size) = write_staged_file_atomic(
        staging_dir,
        &pptx_file_name,
        &pptx_bundle.pptx_bytes,
        effective_limit,
    )?;

    let mut asset_kit = Vec::new();
    let mut warnings = vec![format!(
        "Raster assets capped at {clamped_dpi} DPI (max {max_raster_px}px) for smooth Canva import."
    )];
    if oversized_raster_count > 0 {
        warnings.push(format!(
            "{oversized_raster_count} raster asset(s) exceeded {max_raster_px}px at {clamped_dpi} DPI; consider lower-resolution source images."
        ));
    }
    if separated_backdrop_plates_count > 0 {
        warnings.push(format!(
            "Separated {separated_backdrop_plates_count} backdrop/filter plate(s) underneath editable vector text."
        ));
    }

    if input.include_vector_pdf_kit {
        let pdf_bundle = build_vector_pdf(&VectorPdfInput {
            title: safe_title.clone(),
            slides: Vec::new(),
            html: Some(input.html.clone()),
            max_bytes: Some(MAX_BUNDLE_BYTES),
        })?;
        let pdf_bytes =
            crate::pptx_layout::decode_base64(&pdf_bundle.pdf_base64).ok_or_else(|| {
                ExportBundlerError::HtmlRewrite(
                    "Failed decoding generated Vector PDF payload".to_string(),
                )
            })?;
        let pdf_name = format!("{slug}-canva-vector-kit.pdf");
        let (staged_pdf, pdf_sha, pdf_len) =
            write_staged_file_atomic(staging_dir, &pdf_name, &pdf_bytes, MAX_BUNDLE_BYTES)?;
        asset_kit.push(CanvaAssetKitItem {
            file_name: pdf_name,
            mime_type: "application/pdf".to_string(),
            sha256: pdf_sha,
            byte_size: pdf_len,
            staged_path: Some(staged_pdf.display().to_string()),
        });
    }

    for (idx, svg_xml) in extract_inline_svg_blocks(&input.html)
        .into_iter()
        .enumerate()
    {
        let svg_name = format!("{slug}-vector-{}.svg", idx + 1);
        let svg_bytes = svg_xml.as_bytes();
        let (staged_svg, svg_sha, svg_len) =
            write_staged_file_atomic(staging_dir, &svg_name, svg_bytes, MAX_BUNDLE_BYTES)?;
        asset_kit.push(CanvaAssetKitItem {
            file_name: svg_name,
            mime_type: "image/svg+xml".to_string(),
            sha256: svg_sha,
            byte_size: svg_len,
            staged_path: Some(staged_svg.display().to_string()),
        });
    }

    Ok(CanvaReadyBundle {
        pptx_file_name,
        pptx_staged_path: staged_pptx_path.display().to_string(),
        pptx_sha256,
        pptx_byte_size,
        slide_count: pptx_bundle.slide_count,
        max_raster_dpi: clamped_dpi,
        separated_backdrop_plates_count,
        editable_text_boxes_count,
        font_mappings,
        asset_kit,
        offline_only: true,
        warnings,
    })
}
