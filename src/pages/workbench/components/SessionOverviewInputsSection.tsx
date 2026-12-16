// @story 04.6, 17.3
// @implements Real Project Inputs Vault Manager inside SessionOverviewPanel (.cowok-design/inputs/)
import React, { useRef } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ProjectInputFileItem } from "../../../lib/validations/project-inputs";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "../../../features/flow/utils/open-canvas-file";
import { useProjectInputsVault } from "../hooks/useProjectInputsVault";

const KB_BYTES = 1024;
const MB_BYTES = KB_BYTES * KB_BYTES;
const ICON_SIZE_SM = 11;
const COMPACT_ICON_PX = 10;
const WEIGHT_SEMIBOLD = 600;
const ACCEPTED_VAULT_EXTS = ".md,.markdown,.txt,.csv,.json,.yaml,.yml,.pdf,.docx,.png,.jpg,.jpeg,.webp,.svg";

function formatByteSize(bytes: number, formatNumber: (n: number) => string): string {
  if (bytes >= MB_BYTES) return `${(bytes / MB_BYTES).toFixed(1)} MB`;
  if (bytes >= KB_BYTES) return `${formatNumber(Math.max(1, Math.round(bytes / KB_BYTES)))} KB`;
  return `${formatNumber(bytes)} B`;
}

const ACTION_ICON_BTN_STYLE: React.CSSProperties = {
  width: "22px", height: "22px", padding: 0, borderRadius: "var(--radius-xs)",
  border: "1px solid transparent", backgroundColor: "transparent", color: "var(--text-muted)",
  cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
};

const COMPACT_PILL_BTN_STYLE: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: "4px", height: "22px", padding: "0 7px",
  borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-secondary)", fontSize: "10.5px", fontWeight: 500, cursor: "pointer",
};

const VaultFileRow: React.FC<{
  item: ProjectInputFileItem;
  busy: boolean;
  isSelected?: boolean;
  onSelect: (item: ProjectInputFileItem) => void;
  onOpenCanvas: (item: ProjectInputFileItem) => void;
  onAttach: (item: ProjectInputFileItem) => void;
  onDelete: (item: ProjectInputFileItem) => void;
}> = ({ item, busy, isSelected, onSelect, onOpenCanvas, onAttach, onDelete }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid={`overview-vault-file-${item.fileName}`} data-active={isSelected ? "true" : undefined} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px", padding: "3px 4px", borderRadius: "var(--radius-xs)", backgroundColor: isSelected ? "var(--bg-selected)" : "var(--bg-surface)", border: isSelected ? "1px solid var(--border-focus)" : "1px solid transparent" }}>
      <button type="button" data-testid={`overview-vault-open-${item.fileName}`} title={t("overview.previewInDetailTooltip", "Xem trước & chỉnh sửa")} onClick={() => onSelect(item)} style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", padding: "2px 3px", display: "flex", alignItems: "center", gap: "5px", color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: "11px", cursor: "pointer", textAlign: "left" }}>
        <BrandIcon name={item.isTextPreviewable ? "file-text" : "image"} size={ICON_SIZE_SM} color="var(--action-primary)" />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{item.fileName}</span>
        <span style={{ fontSize: "9.5px", color: "var(--text-muted)", flexShrink: 0 }}>{formatByteSize(item.sizeBytes, formatNumber)}</span>
      </button>
      <button type="button" disabled={busy} data-testid={`overview-vault-canvas-${item.fileName}`} title={t("overview.openInCanvasTooltip", "Mở xem trên Canvas")} aria-label={t("overview.openInCanvasTooltip", "Mở xem trên Canvas")} onClick={() => onOpenCanvas(item)} style={ACTION_ICON_BTN_STYLE}>
        <BrandIcon name="external-link" size={ICON_SIZE_SM} color="currentColor" />
      </button>
      <button type="button" disabled={busy} data-testid={`overview-vault-attach-${item.fileName}`} title={t("overview.attachToChatTooltip", "Đính kèm vào Chat")} aria-label={t("overview.attachToChatTooltip", "Đính kèm vào Chat")} onClick={() => onAttach(item)} style={ACTION_ICON_BTN_STYLE}>
        <BrandIcon name="message-square" size={ICON_SIZE_SM} color="currentColor" />
      </button>
      <button type="button" disabled={busy} data-testid={`overview-vault-delete-${item.fileName}`} title={t("overview.deleteFileTooltip", "Xoá tệp khỏi dự án")} aria-label={t("overview.deleteFileTooltip", "Xoá tệp khỏi dự án")} onClick={() => onDelete(item)} style={ACTION_ICON_BTN_STYLE}>
        <BrandIcon name="trash-2" size={ICON_SIZE_SM} color="currentColor" />
      </button>
    </div>
  );
};

const VaultSectionHeader: React.FC<{
  countLabel: string;
  canUseVault: boolean;
  busy: boolean;
  onAddFiles: () => void;
  onImportFolder: () => void;
}> = ({ countLabel, canUseVault, busy, onAddFiles, onImportFolder }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 2px 6px", gap: "6px" }}>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
        <span style={{ fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-secondary)" }}>{t("overview.inputsSectionTitle", "Kho tài liệu dự án")}</span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", padding: "0 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>{countLabel}</span>
      </div>
      {canUseVault && (
        <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <button type="button" disabled={busy} data-testid="overview-add-files-btn" onClick={onAddFiles} style={COMPACT_PILL_BTN_STYLE}>
            <BrandIcon name="plus" size={COMPACT_ICON_PX} color="currentColor" />
            <span>{t("overview.addFilesBtn", "Thêm tệp")}</span>
          </button>
          <button type="button" disabled={busy} data-testid="overview-import-folder-btn" onClick={onImportFolder} style={COMPACT_PILL_BTN_STYLE}>
            <BrandIcon name="folder-open" size={COMPACT_ICON_PX} color="currentColor" />
            <span>{t("overview.importFolderBtn", "Nhập thư mục")}</span>
          </button>
        </div>
      )}
    </div>
  );
};

function resolveFallbackMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "text/markdown";
}

const VaultFileBody: React.FC<{
  vault: ReturnType<typeof useProjectInputsVault>;
  sessionAttachedFiles: Array<{ fileName: string; chip: string; snippet?: string }>;
  selectedFileName?: string | null;
  onSelectInputFile?: (item: { fileName: string; relPath: string; isTextPreviewable: boolean; mimeType: string; snippet?: string }) => void;
  onOpenAttachedInCanvas: (f: { fileName: string; chip: string; snippet?: string }) => void;
}> = ({ vault, sessionAttachedFiles, selectedFileName, onSelectInputFile, onOpenAttachedInCanvas }) => {
  const { t } = useTranslation();
  if (vault.storedFiles.length > 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
        {vault.storedFiles.map((item) => (
          <VaultFileRow
            key={item.fileName}
            item={item}
            busy={vault.busy}
            isSelected={selectedFileName === item.fileName}
            onSelect={(f) => {
              if (onSelectInputFile) {
                onSelectInputFile({ fileName: f.fileName, relPath: f.relPath, isTextPreviewable: f.isTextPreviewable, mimeType: f.mimeType });
              } else {
                void vault.handleOpenStored(f);
              }
            }}
            onOpenCanvas={(f) => { void vault.handleOpenStored(f); }}
            onAttach={(f) => { void vault.handleAttachStored(f); }}
            onDelete={(f) => { void vault.handleDeleteStored(f); }}
          />
        ))}
      </div>
    );
  }
  if (sessionAttachedFiles.length > 0) {
    return (
      <>
        {sessionAttachedFiles.map((f) => {
          const isSelected = selectedFileName === f.fileName;
          const mimeType = resolveFallbackMimeType(f.fileName);
          const isImg = mimeType.startsWith("image/");
          return (
            <div key={f.fileName} data-active={isSelected ? "true" : undefined} style={{ display: "flex", alignItems: "center", gap: "4px", padding: "3px 4px", borderRadius: "var(--radius-xs)", backgroundColor: isSelected ? "var(--bg-selected)" : "transparent", border: isSelected ? "1px solid var(--border-focus)" : "1px solid transparent" }}>
              <button
                type="button"
                data-testid={`overview-attached-${f.fileName}`}
                onClick={() => {
                  if (onSelectInputFile) {
                    onSelectInputFile({ fileName: f.fileName, relPath: `.cowok-design/inputs/${f.fileName}`, isTextPreviewable: !isImg, mimeType, snippet: f.snippet });
                  } else {
                    onOpenAttachedInCanvas(f);
                  }
                }}
                style={{ flex: 1, minWidth: 0, padding: "2px 3px", border: "none", background: "transparent", display: "flex", alignItems: "center", gap: "5px", fontFamily: "var(--font-mono)", fontSize: "11px", color: "var(--text-primary)", cursor: "pointer", textAlign: "left" }}
              >
                <BrandIcon name={isImg ? "image" : "file-text"} size={ICON_SIZE_SM} color="var(--action-primary)" />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.fileName}</span>
              </button>
              <button
                type="button"
                data-testid={`overview-attached-canvas-${f.fileName}`}
                title={t("overview.openInCanvasTooltip", "Mở xem trên Canvas")}
                aria-label={t("overview.openInCanvasTooltip", "Mở xem trên Canvas")}
                onClick={() => onOpenAttachedInCanvas(f)}
                style={ACTION_ICON_BTN_STYLE}
              >
                <BrandIcon name="external-link" size={ICON_SIZE_SM} color="currentColor" />
              </button>
            </div>
          );
        })}
      </>
    );
  }
  return <div style={{ fontSize: "11px", color: "var(--text-muted)", padding: "2px 6px" }}>{t("overview.emptyInputs", "Chưa có tài liệu nào. Thêm tệp hoặc thư mục để lưu vào dự án.")}</div>;
};

export interface SessionOverviewInputsSectionProps {
  projectId?: string;
  isOpen: boolean;
  onClosePanel: () => void;
  sessionAttachedFiles: Array<{ fileName: string; chip: string; snippet?: string }>;
  selectedFileName?: string | null;
  onSelectInputFile?: (item: { fileName: string; relPath: string; isTextPreviewable: boolean; mimeType: string; snippet?: string }) => void;
}

export const SessionOverviewInputsSection: React.FC<SessionOverviewInputsSectionProps> = ({
  projectId, isOpen, onClosePanel, sessionAttachedFiles, selectedFileName, onSelectInputFile,
}) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const vault = useProjectInputsVault(projectId, isOpen, onClosePanel);
  const totalCount = vault.storedFiles.length > 0 ? vault.storedFiles.length : sessionAttachedFiles.length;

  const openAttachedInCanvas = (f: { fileName: string; chip: string; snippet?: string }) => {
    void vault.handleOpenStored({
      fileName: f.fileName,
      relPath: `.cowok-design/inputs/${f.fileName}`,
      sizeBytes: 0,
      updatedAt: 0,
      mimeType: resolveFallbackMimeType(f.fileName),
      isTextPreviewable: !resolveFallbackMimeType(f.fileName).startsWith("image/"),
    }).catch(() => {
      dispatchOpenCanvasFileTab(resolveCanvasTabParamsForFile(f.chip, f.snippet));
      onClosePanel();
    });
  };

  return (
    <section data-testid="overview-section-inputs" style={{ paddingBottom: "4px" }}>
      <input
        ref={fileInputRef} type="file" multiple data-testid="overview-vault-file-input" accept={ACCEPTED_VAULT_EXTS}
        onChange={(e) => { const files = e.target.files ? Array.from(e.target.files) : []; e.target.value = ""; void vault.handleUploadFiles(files); }}
        style={{ display: "none" }}
      />
      <VaultSectionHeader
        countLabel={formatNumber(totalCount)}
        canUseVault={vault.canUseProjectVault}
        busy={vault.busy}
        onAddFiles={() => fileInputRef.current?.click()}
        onImportFolder={() => { void vault.handleImportFolder(); }}
      />
      <VaultFileBody
        vault={vault}
        sessionAttachedFiles={sessionAttachedFiles}
        selectedFileName={selectedFileName}
        onSelectInputFile={onSelectInputFile}
        onOpenAttachedInCanvas={openAttachedInCanvas}
      />
    </section>
  );
};
