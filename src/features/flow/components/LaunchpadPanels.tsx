// @story 05.1, 06.1, 09.1, 17.3
// @implements AC-02 (Binary Brand Guideline Ingest with SHA-256 Receipt, N-Mode Asset Matrix & Missing-Asset Inquiry)
import React, { useState } from "react";
import { apiBrandAssets, type BrandAssetIngestInput } from "../../../api/brand-assets";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type {
  BrandAssetIngestResponse,
  DeclaredDisplayMode,
  MissingAssetPrompt,
} from "../../../lib/validations/brand-assets";
import type {
  ReaCatalogItemDto,
  ReaIngestOutcomeDto,
  ReaSearchHitDto,
  ReaSourceFormat,
} from "../../../lib/validations/rea";
import {
  LaunchpadReaIngestSection,
  LaunchpadReaSearchSection,
} from "./LaunchpadReaPanel";

const ICON_SIZE_MD = 16;
const ICON_SIZE_SM = 13;
const STROKE_WIDTH_MONO = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const FONT_WEIGHT_MEDIUM = 500;
const MAX_UPLOAD_BYTES = 10_485_760;
const SHA_PREVIEW_LEN = 12;
const BYTES_PER_KB = 1024;
const DEFAULT_LAUNCHPAD_PROJECT_ID = "draft-launchpad";
const TEXT_SPEC_FILE_PATTERN = /\.(md|txt|json|html|css)$/i;
const BINARY_BRAND_FILE_PATTERN = /\.(pdf|png|svg|webp)$/i;

const DESIGN_TOOL_CHIPS: ReadonlyArray<{
  id: string;
  label: string;
  placeholder: string;
  format: ReaSourceFormat;
}> = [
  { id: "figma", label: "Figma", placeholder: "https://www.figma.com/design/...", format: "url" },
  { id: "framer", label: "Framer", placeholder: "https://framer.com/projects/...", format: "url" },
  { id: "sketch", label: "Sketch", placeholder: "https://www.sketch.com/s/...", format: "url" },
  { id: "penpot", label: "Penpot", placeholder: "https://design.penpot.app/...", format: "pen" },
  { id: "web", label: "Web URL", placeholder: "https://example.com/landing", format: "url" },
];

const FIELD_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  fontSize: "12px",
  fontFamily: "var(--font-sans)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-sm)",
  boxSizing: "border-box",
};

const QUICK_CARD_STYLE: React.CSSProperties = {
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-md)",
  padding: "12px",
  backgroundColor: "var(--bg-canvas)",
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};

function readTextSpecFile(
  file: File,
  onSelectFile?: (fileName: string, content: string) => void
): void {
  if (typeof FileReader === "undefined") return;
  const reader = new FileReader();
  reader.onload = () => {
    const content = typeof reader.result === "string" ? reader.result : "";
    onSelectFile?.(file.name, content);
  };
  reader.readAsText(file);
}

const BrandAssetReceiptCard: React.FC<{
  result: BrandAssetIngestResponse;
  onSupplyMissingAsset: (prompt: MissingAssetPrompt, file: File) => void;
  isUploading: boolean;
}> = ({ result, onSupplyMissingAsset, isUploading }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const shortSha = result.asset.sha256Hex.slice(0, SHA_PREVIEW_LEN);
  const sizeKb = Math.max(1, Math.round(result.asset.byteSize / BYTES_PER_KB));

  return (
    <div data-testid="brand-asset-ingest-receipt" style={{ ...QUICK_CARD_STYLE, backgroundColor: "var(--bg-surface)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <span data-testid="brand-asset-sha256-badge" style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, fontFamily: "var(--font-mono)", padding: "3px 8px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--state-success-soft)", color: "var(--state-success)", border: "1px solid var(--state-success)" }}>
          <BrandIcon name="shield-check" size={ICON_SIZE_SM} strokeWidth={STROKE_WIDTH_MONO} color="currentColor" />
          <span>{`${t("specQc.sha256ReceiptLabel", "SHA-256")}: ${shortSha}`}</span>
        </span>
        <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
          {`${result.asset.assetSlot} · ${formatNumber(sizeKb)} ${t("specQc.kbUnit", "KB")}`}
        </span>
      </div>
      <DeclaredModesChipRow modes={result.declaredModes} activeModeId={result.asset.displayModeId} />
      {result.missingAssetPrompts.length > 0 && (
        <MissingAssetInquiryList prompts={result.missingAssetPrompts} isUploading={isUploading} onUploadForPrompt={onSupplyMissingAsset} />
      )}
    </div>
  );
};

const DeclaredModesChipRow: React.FC<{
  modes: DeclaredDisplayMode[];
  activeModeId?: string;
}> = ({ modes, activeModeId }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });

  return (
    <div data-testid="brand-declared-modes-matrix" style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
      <span style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
        {`${t("specQc.declaredModesLabel", "Chế độ hiển thị khai báo")} (${formatNumber(modes.length)}):`}
      </span>
      {modes.map((mode) => {
        const isCurrent = mode.id === activeModeId;
        return (
          <span
            key={mode.id}
            data-testid={`brand-mode-chip-${mode.id}`}
            style={{
              fontSize: "11px",
              fontWeight: FONT_WEIGHT_MEDIUM,
              padding: "2px 8px",
              borderRadius: "var(--radius-pill)",
              border: isCurrent ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
              backgroundColor: isCurrent ? "var(--bg-selected)" : "var(--bg-workspace)",
              color: isCurrent ? "var(--action-primary)" : "var(--text-primary)",
            }}
          >
            {mode.label}
          </span>
        );
      })}
    </div>
  );
};

const MissingAssetInquiryList: React.FC<{
  prompts: MissingAssetPrompt[];
  isUploading: boolean;
  onUploadForPrompt: (prompt: MissingAssetPrompt, file: File) => void;
}> = ({ prompts, isUploading, onUploadForPrompt }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });

  return (
    <div data-testid="brand-missing-asset-prompts" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <span style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--state-warning)" }}>
        {`${t("specQc.missingAssetInquiryTitle", "Tài sản thương hiệu còn thiếu theo chế độ")} (${formatNumber(prompts.length)})`}
      </span>
      {prompts.map((item) => (
        <div
          key={`${item.displayModeId}-${item.assetSlot}`}
          data-testid={`missing-asset-prompt-${item.displayModeId}-${item.assetSlot}`}
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1px dashed var(--state-warning)", backgroundColor: "var(--state-warning-soft)" }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
            <span style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
              {`${item.displayModeId} · ${item.assetSlot}`}
            </span>
            <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{item.prompt}</span>
          </div>
          <label style={{ padding: "4px 8px", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", color: "var(--action-primary)", cursor: isUploading ? "wait" : "pointer", whiteSpace: "nowrap" }}>
            <input
              type="file"
              accept=".pdf,.png,.svg,.webp"
              disabled={isUploading}
              data-testid={`missing-asset-upload-${item.displayModeId}-${item.assetSlot}`}
              onChange={(ev) => {
                const nextFile = ev.target.files?.[0];
                if (nextFile) onUploadForPrompt(item, nextFile);
              }}
              style={{ position: "absolute", width: "1px", height: "1px", opacity: 0, overflow: "hidden" }}
            />
            {t("specQc.supplyMissingAssetBtn", "Bổ sung tệp")}
          </label>
        </div>
      ))}
    </div>
  );
};

const LocalFolderCard: React.FC<{
  localFolderPath: string;
  onChangeFolderPath?: (v: string) => void;
}> = ({ localFolderPath, onChangeFolderPath }) => {
  const { t } = useTranslation();
  const [pickingFolder, setPickingFolder] = useState(false);

  const handlePickNativeFolder = async () => {
    setPickingFolder(true);
    try {
      const res = await apiHarnessDaemon.pickNativeFolder({ initial_path: localFolderPath || undefined });
      if (res.path && onChangeFolderPath) onChangeFolderPath(res.path);
    } catch {
      // User can type or create a folder path directly when native OS picker is unavailable
    } finally {
      setPickingFolder(false);
    }
  };

  return (
    <div data-testid="launchpad-local-folder-card" style={{ ...QUICK_CARD_STYLE, backgroundColor: "var(--bg-surface)", border: "1.5px solid var(--action-primary)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span style={{ fontSize: "12.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <BrandIcon name="folder" size={ICON_SIZE_MD} strokeWidth={STROKE_WIDTH_MONO} color="var(--action-primary)" />
            <span>{t("launchpad.localFolderStepTitle", "1. Chọn hoặc tạo thư mục dự án trên máy")}</span>
          </span>
          <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            {t("launchpad.localFolderHint", "Tất cả tệp giao diện và đặc tả sẽ được lưu trực tiếp tại thư mục này.")}
          </span>
        </div>
        <button type="button" disabled={pickingFolder} data-testid="launchpad-pick-folder-btn" onClick={() => void handlePickNativeFolder()} style={{ padding: "6px 12px", fontSize: "11.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-selected)", color: "var(--action-primary)", cursor: "pointer", whiteSpace: "nowrap" }}>
          {t("launchpad.pickFolderBtn", "Chọn thư mục")}
        </button>
      </div>
      <input data-testid="launchpad-local-folder-input" type="text" placeholder={t("launchpad.localFolderPlaceholder", "~/Projects/du-an-moi (chọn hoặc tạo mới)")} value={localFolderPath} onChange={(e) => onChangeFolderPath?.(e.target.value)} style={{ ...FIELD_STYLE, fontSize: "11.5px", fontFamily: "var(--font-mono)" }} />
    </div>
  );
};

export interface LaunchpadPrdPanelProps {
  projectId?: string;
  localFolderPath?: string;
  onChangeFolderPath?: (v: string) => void;
  prdFileName: string | null;
  declaredModes?: string[];
  onSelectFile?: (fileName: string, content: string) => void;
  onBrandAssetIngested?: (response: BrandAssetIngestResponse) => void;
  ingestBrandAssetFn?: (
    projectId: string,
    payload: File | BrandAssetIngestInput
  ) => Promise<BrandAssetIngestResponse>;
}

function useBrandBinaryUpload(params: {
  projectId: string;
  declaredModes?: string[];
  onSelectFile?: (fileName: string, content: string) => void;
  onBrandAssetIngested?: (response: BrandAssetIngestResponse) => void;
  ingestBrandAssetFn?: LaunchpadPrdPanelProps["ingestBrandAssetFn"];
  genericError: string;
}) {
  const [ingestResult, setIngestResult] = useState<BrandAssetIngestResponse | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const uploadBinary = async (file: File, overrides?: { assetSlot?: string; displayModeId?: string }) => {
    setIsUploading(true);
    setUploadError(null);
    try {
      const uploader = params.ingestBrandAssetFn ?? ((pid, input) => apiBrandAssets.ingestBrandAsset(pid, input));
      const response = await uploader(params.projectId, {
        file,
        assetSlot: overrides?.assetSlot,
        displayModeId: overrides?.displayModeId,
        declaredModes: params.declaredModes,
      });
      setIngestResult(response);
      params.onBrandAssetIngested?.(response);
      const shortSha = response.asset.sha256Hex.slice(0, SHA_PREVIEW_LEN);
      params.onSelectFile?.(file.name, `${response.asset.relativePath} (sha256:${shortSha})`);
    } catch (err) {
      setUploadError(err instanceof Error && err.message ? err.message : params.genericError);
    } finally {
      setIsUploading(false);
    }
  };

  return { ingestResult, isUploading, uploadError, setUploadError, uploadBinary };
}

function resolveDropzoneTitle(
  isUploading: boolean,
  prdFileName: string | null,
  t: (k: string, fb?: string) => string
): string {
  if (isUploading) return t("specQc.brandUploading", "Đang kiểm tra & băm SHA-256...");
  if (prdFileName) return `${t("launchpad.selectedFilePrefix", "Đã chọn:")} ${prdFileName}`;
  return t("launchpad.localFileTitle", "Chọn tệp từ máy");
}

const LaunchpadFileDropzone: React.FC<{
  isUploading: boolean;
  prdFileName: string | null;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}> = ({ isUploading, prdFileName, onFileChange }) => {
  const { t } = useTranslation();
  const titleText = resolveDropzoneTitle(isUploading, prdFileName, t);
  return (
    <label data-ff-id="cas-file-dropzone" data-testid="launchpad-prd-dropzone" style={{ ...QUICK_CARD_STYLE, borderStyle: "dashed", cursor: isUploading ? "wait" : "pointer", justifyContent: "center" }}>
      <input data-testid="launchpad-prd-file-input" type="file" disabled={isUploading} accept=".csv,.tsv,.xlsx,.fig,.zip,.pen,.wire,.md,.txt,.pdf,.json,.png,.svg,.webp" onChange={onFileChange} style={{ position: "absolute", width: "1px", height: "1px", opacity: 0, overflow: "hidden" }} />
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <BrandIcon name="upload" size={ICON_SIZE_MD} strokeWidth={STROKE_WIDTH_MONO} color="var(--action-primary)" />
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span style={{ fontSize: "12px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{titleText}</span>
          <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
            {t("specQc.brandDropPrompt", ".pdf, .png, .svg, .webp, .md hoặc tài liệu thương hiệu")}
          </span>
        </div>
      </div>
    </label>
  );
};

function processPrdFileSelection(opts: {
  file: File | undefined;
  tooLargeMsg: string;
  setUploadError: (msg: string | null) => void;
  onSelectFile: (fileName: string, content: string) => void;
  uploadBinary: (file: File) => Promise<void>;
}) {
  const { file, tooLargeMsg, setUploadError, onSelectFile, uploadBinary } = opts;
  if (!file) return;
  if (file.size > MAX_UPLOAD_BYTES) {
    setUploadError(tooLargeMsg);
    return;
  }
  setUploadError(null);
  if (TEXT_SPEC_FILE_PATTERN.test(file.name) && !BINARY_BRAND_FILE_PATTERN.test(file.name)) {
    readTextSpecFile(file, onSelectFile);
    return;
  }
  void uploadBinary(file);
}

export const LaunchpadPrdPanel: React.FC<LaunchpadPrdPanelProps> = (props) => {
  const { t } = useTranslation();
  const upload = useBrandBinaryUpload({
    projectId: props.projectId ?? DEFAULT_LAUNCHPAD_PROJECT_ID,
    declaredModes: props.declaredModes,
    onSelectFile: props.onSelectFile,
    onBrandAssetIngested: props.onBrandAssetIngested,
    ingestBrandAssetFn: props.ingestBrandAssetFn,
    genericError: t("specQc.brandIngestError", "Không thể tải tệp tài sản thương hiệu."),
  });
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) =>
    processPrdFileSelection({
      file: e.target.files?.[0],
      tooLargeMsg: t("specQc.brandUploadTooLarge", "Tệp vượt quá giới hạn tải lên cho phép."),
      setUploadError: upload.setUploadError,
      onSelectFile: (fn, c) => props.onSelectFile?.(fn, c),
      uploadBinary: upload.uploadBinary,
    });
  return (
    <div data-testid="launchpad-panel-prd" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <LocalFolderCard localFolderPath={props.localFolderPath ?? ""} onChangeFolderPath={props.onChangeFolderPath} />
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <span style={{ fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>
          {t("launchpad.optionalAttachStepTitle", "2. Đính kèm tài liệu mô tả / bộ nhận diện sẵn có (tùy chọn)")}
        </span>
        <LaunchpadFileDropzone isUploading={upload.isUploading} prdFileName={props.prdFileName} onFileChange={handleFileChange} />
      </div>
      {upload.ingestResult && (
        <BrandAssetReceiptCard
          result={upload.ingestResult}
          isUploading={upload.isUploading}
          onSupplyMissingAsset={(prompt, file) =>
            void upload.uploadBinary(file, { assetSlot: prompt.assetSlot, displayModeId: prompt.displayModeId })
          }
        />
      )}
      {upload.uploadError && (
        <div role="alert" data-testid="launchpad-local-upload-error" style={{ fontSize: "11px", color: "var(--state-danger)", padding: "6px 10px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--state-danger-soft)", border: "1px solid var(--state-danger)" }}>
          {upload.uploadError}
        </div>
      )}
    </div>
  );
};

export const LaunchpadTemplatesPanel: React.FC<{
  selectedTemplateId: string;
  onSelectTemplate: (id: string) => void;
  onSelectReaReference?: (hit: ReaSearchHitDto) => void;
  onSelectCatalogApp?: (app: ReaCatalogItemDto) => void;
}> = ({ selectedTemplateId, onSelectTemplate, onSelectReaReference, onSelectCatalogApp }) => (
  <div data-testid="launchpad-panel-templates" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
    <LaunchpadReaSearchSection
      selectedTemplateId={selectedTemplateId}
      onSelectReference={(hit) => {
        onSelectTemplate(`rea:${hit.slug}`);
        onSelectReaReference?.(hit);
      }}
      onSelectCatalogApp={(app) => {
        onSelectTemplate(`awesome-re:${app.slug}`);
        onSelectCatalogApp?.(app);
      }}
    />
  </div>
);

export const LaunchpadDesignPanel: React.FC<{
  designUrl: string;
  clipboardSnippet: string;
  externalRejectError?: { code: string; message: string } | null;
  onChangeUrl: (v: string) => void;
  onChangeClipboard: (v: string) => void;
  onReaIngested?: (outcome: ReaIngestOutcomeDto) => void;
  onFormatChange?: (fmt: ReaSourceFormat) => void;
  onLicenseChange?: (spdx: string) => void;
}> = ({ designUrl, clipboardSnippet, externalRejectError, onChangeUrl, onChangeClipboard, onReaIngested, onFormatChange, onLicenseChange }) => {
  const [selectedTool, setSelectedTool] = useState(DESIGN_TOOL_CHIPS[0]);
  const [detectedFormat, setDetectedFormat] = useState<ReaSourceFormat>("url");

  return (
    <div data-testid="launchpad-panel-design" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
        {DESIGN_TOOL_CHIPS.map((chip) => {
          const active = selectedTool.id === chip.id;
          return (
            <button key={chip.id} type="button" data-testid={`launchpad-design-tool-${chip.id}`} onClick={() => { setSelectedTool(chip); setDetectedFormat(chip.format); onFormatChange?.(chip.format); }} style={{ padding: "5px 11px", fontSize: "11px", fontWeight: active ? FONT_WEIGHT_SEMIBOLD : FONT_WEIGHT_MEDIUM, borderRadius: "var(--radius-pill)", border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)", backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)", color: active ? "var(--action-primary)" : "var(--text-secondary)", cursor: "pointer" }}>
              {chip.label}
            </button>
          );
        })}
      </div>
      <input data-testid="launchpad-figma-url-input" type="text" placeholder={selectedTool.placeholder} value={designUrl} onChange={(e) => onChangeUrl(e.target.value)} style={FIELD_STYLE} />
      <LaunchpadReaIngestSection designUrl={designUrl} clipboardSnippet={clipboardSnippet} detectedFormat={detectedFormat} externalRejectError={externalRejectError} onChangeClipboard={onChangeClipboard} onIngested={onReaIngested} onLicenseChange={onLicenseChange} />
    </div>
  );
};

export const LaunchpadGitPanel: React.FC<{
  gitRepoUrl: string;
  gitBranch: string;
  onChangeUrl: (v: string) => void;
  onChangeBranch: (v: string) => void;
}> = ({ gitRepoUrl, gitBranch, onChangeUrl, onChangeBranch }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="launchpad-panel-git" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
        {t("launchpad.gitDesc", "Dán link GitHub để mở nhanh mã nguồn vào Chat — trợ lý sẽ tự phân tích cấu trúc giao diện.")}
      </div>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <input data-testid="launchpad-git-url-input" type="text" placeholder={t("launchpad.gitUrlPlaceholder", "https://github.com/org/repo")} value={gitRepoUrl} onChange={(e) => onChangeUrl(e.target.value)} style={{ ...FIELD_STYLE, flex: "1 1 280px" }} />
        <input data-testid="launchpad-git-branch-input" type="text" aria-label={t("launchpad.gitBranchLabel", "Nhánh")} value={gitBranch} onChange={(e) => onChangeBranch(e.target.value)} placeholder="main" style={{ ...FIELD_STYLE, width: "120px", fontFamily: "var(--font-mono)" }} />
      </div>
    </div>
  );
};
