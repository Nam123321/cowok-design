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
  onOpen: (item: ProjectInputFileItem) => void;
  onAttach: (item: ProjectInputFileItem) => void;
  onDelete: (item: ProjectInputFileItem) => void;
}> = ({ item, busy, onOpen, onAttach, onDelete }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div data-testid={`overview-vault-file-${item.fileName}`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px", padding: "3px 4px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)" }}>
      <button type="button" data-testid={`overview-vault-open-${item.fileName}`} title={t("overview.openInCanvasTooltip", "Mở xem trên Canvas")} onClick={() => onOpen(item)} style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", padding: "2px 3px", display: "flex", alignItems: "center", gap: "5px", color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: "11px", cursor: "pointer", textAlign: "left" }}>
        <BrandIcon name={item.isTextPreviewable ? "file-text" : "image"} size={ICON_SIZE_SM} color="var(--action-primary)" />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{item.fileName}</span>
        <span style={{ fontSize: "9.5px", color: "var(--text-muted)", flexShrink: 0 }}>{formatByteSize(item.sizeBytes, formatNumber)}</span>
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

const VaultFileBody: React.FC<{
  vault: ReturnType<typeof useProjectInputsVault>;
  sessionAttachedFiles: Array<{ fileName: string; chip: string; snippet?: string }>;
  onClosePanel: () => void;
}> = ({ vault, sessionAttachedFiles, onClosePanel }) => {
  const { t } = useTranslation();
  if (vault.storedFiles.length > 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
        {vault.storedFiles.map((item) => (
          <VaultFileRow key={item.fileName} item={item} busy={vault.busy} onOpen={(f) => { void vault.handleOpenStored(f); }} onAttach={(f) => { void vault.handleAttachStored(f); }} onDelete={(f) => { void vault.handleDeleteStored(f); }} />
        ))}
      </div>
    );
  }
  if (sessionAttachedFiles.length > 0) {
    return (
      <>
        {sessionAttachedFiles.map((f) => (
          <button key={f.fileName} type="button" data-testid={`overview-attached-${f.fileName}`} onClick={() => { dispatchOpenCanvasFileTab(resolveCanvasTabParamsForFile(f.chip, f.snippet)); onClosePanel(); }} style={{ width: "100%", padding: "5px 7px", borderRadius: "var(--radius-xs)", border: "none", background: "transparent", display: "flex", alignItems: "center", justifyContent: "space-between", fontFamily: "var(--font-mono)", fontSize: "11px", color: "var(--text-primary)", cursor: "pointer" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
              <BrandIcon name="file-text" size={ICON_SIZE_SM} color="var(--action-primary)" />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.fileName}</span>
            </span>
            <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>→ Canvas</span>
          </button>
        ))}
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
}

export const SessionOverviewInputsSection: React.FC<SessionOverviewInputsSectionProps> = ({
  projectId, isOpen, onClosePanel, sessionAttachedFiles,
}) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const vault = useProjectInputsVault(projectId, isOpen, onClosePanel);
  const totalCount = vault.storedFiles.length > 0 ? vault.storedFiles.length : sessionAttachedFiles.length;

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
      <VaultFileBody vault={vault} sessionAttachedFiles={sessionAttachedFiles} onClosePanel={onClosePanel} />
    </section>
  );
};
