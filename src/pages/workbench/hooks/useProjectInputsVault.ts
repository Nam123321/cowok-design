// @story 04.6, 17.3
// @implements State & Backend CRUD Hook for Project Inputs Vault (.cowok-design/inputs/)
import { useCallback, useEffect, useRef, useState } from "react";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ProjectInputFileItem } from "../../../lib/validations/project-inputs";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "../../../features/flow/utils/open-canvas-file";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("FILE_READ_FAILED"));
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const comma = raw.indexOf(",");
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.readAsDataURL(file);
  });
}

function emitVaultToast(projectId: string, message: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("cowok:project-inputs-updated", { detail: { projectId } }));
  window.dispatchEvent(new CustomEvent("cowok:toast", { detail: { kind: "success", message } }));
}

function resolveCanvasParamsFromRead(
  item: ProjectInputFileItem,
  contentText?: string | null,
  contentBase64?: string | null
) {
  if (contentText != null) return resolveCanvasTabParamsForFile(item.fileName, contentText);
  if (contentBase64 && item.mimeType.startsWith("image/")) {
    return { ...resolveCanvasTabParamsForFile(item.fileName), assetUrl: `data:${item.mimeType};base64,${contentBase64}` };
  }
  return resolveCanvasTabParamsForFile(item.fileName, `File: ${item.relPath}`);
}

function useVaultRefreshSync(projectId: string | undefined, isOpen: boolean) {
  const [storedFiles, setStoredFiles] = useState<ProjectInputFileItem[]>([]);
  const canUseProjectVault = Boolean(projectId && UUID_RE.test(projectId));
  const refreshSeqRef = useRef(0);
  const activeProjectRef = useRef(projectId);
  activeProjectRef.current = projectId;

  const refreshFiles = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const targetPid = projectId;
    if (!targetPid || !UUID_RE.test(targetPid)) {
      setStoredFiles([]);
      return;
    }
    try {
      const files = await apiHarnessDaemon.listProjectInputFiles(targetPid);
      if (refreshSeqRef.current !== seq || activeProjectRef.current !== targetPid) return;
      setStoredFiles(files);
    } catch { /* offline */ }
  }, [projectId]);

  useEffect(() => {
    refreshSeqRef.current += 1;
    setStoredFiles([]);
    if (isOpen) void refreshFiles();
  }, [isOpen, projectId, refreshFiles]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUpdated = () => { void refreshFiles(); };
    window.addEventListener("cowok:project-inputs-updated", onUpdated);
    return () => window.removeEventListener("cowok:project-inputs-updated", onUpdated);
  }, [refreshFiles]);

  return { storedFiles, canUseProjectVault, refreshFiles };
}

async function readTextSnippetSafe(projectId: string | undefined, item: ProjectInputFileItem): Promise<string> {
  const fallback = `Path: ${item.relPath}`;
  if (!projectId || !UUID_RE.test(projectId) || !item.isTextPreviewable) return fallback;
  try {
    const data = await apiHarnessDaemon.readProjectInputFile(projectId, item.fileName);
    return data.contentText || fallback;
  } catch { return fallback; }
}

async function uploadSelectedFilesToVault(projectId: string, selected: File[]) {
  for (const file of selected) {
    const contentBase64 = await readFileAsBase64(file);
    await apiHarnessDaemon.uploadProjectInputFile(projectId, { fileName: file.name, contentBase64 });
  }
}

async function openStoredVaultItem(projectId: string | undefined, canUseVault: boolean, item: ProjectInputFileItem, onClosePanel: () => void) {
  if (projectId && canUseVault) {
    try {
      const data = await apiHarnessDaemon.readProjectInputFile(projectId, item.fileName);
      dispatchOpenCanvasFileTab(resolveCanvasParamsFromRead(item, data.contentText, data.contentBase64));
      onClosePanel();
      return;
    } catch { /* fallback below */ }
  }
  dispatchOpenCanvasFileTab(resolveCanvasTabParamsForFile(item.fileName, `File: ${item.relPath}`));
  onClosePanel();
}

export function useProjectInputsVault(projectId: string | undefined, isOpen: boolean, onClosePanel: () => void) {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [busy, setBusy] = useState(false);
  const { storedFiles, canUseProjectVault, refreshFiles } = useVaultRefreshSync(projectId, isOpen);

  const runBusy = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); } finally { setBusy(false); }
  };

  const handleUploadFiles = (selected: File[]) => runBusy(async () => {
    if (!projectId || !canUseProjectVault || selected.length === 0) return;
    await uploadSelectedFilesToVault(projectId, selected);
    await refreshFiles();
    emitVaultToast(projectId, t("overview.savedToVaultToast", "Đã lưu {{count}} tài liệu vào kho dự án.").replace("{{count}}", formatNumber(selected.length)));
  });

  const handleImportFolder = () => runBusy(async () => {
    if (!projectId || !canUseProjectVault) return;
    const picked = await apiHarnessDaemon.pickNativeFolder({ prompt: t("overview.importFolderBtn", "Nhập thư mục") });
    if (picked.cancelled || !picked.path) return;
    const res = await apiHarnessDaemon.importProjectInputFolder(projectId, { folderPath: picked.path });
    await refreshFiles();
    emitVaultToast(projectId, t("overview.savedToVaultToast", "Đã lưu {{count}} tài liệu vào kho dự án.").replace("{{count}}", formatNumber(res.imported.length)));
  });

  const handleAttachStored = async (item: ProjectInputFileItem) => {
    const snippet = await readTextSnippetSafe(projectId, item);
    window.dispatchEvent(new CustomEvent("cowok:attach-project-input", { detail: { fileName: item.fileName, relPath: item.relPath, snippet } }));
    onClosePanel();
  };

  const handleDeleteStored = (item: ProjectInputFileItem) => runBusy(async () => {
    if (!projectId || !canUseProjectVault) return;
    await apiHarnessDaemon.deleteProjectInputFile(projectId, item.fileName);
    await refreshFiles();
    emitVaultToast(projectId, t("overview.deletedFileToast", "Đã xoá tệp khỏi kho dự án."));
  });

  return {
    storedFiles, busy, canUseProjectVault, handleUploadFiles, handleImportFolder,
    handleOpenStored: (item: ProjectInputFileItem) => openStoredVaultItem(projectId, canUseProjectVault, item, onClosePanel),
    handleAttachStored, handleDeleteStored,
  };
}

export function useOverviewInputsCount(projectId: string | undefined, attachedChips: string[]): number {
  const [vaultCount, setVaultCount] = useState(0);
  useEffect(() => {
    if (!projectId || !UUID_RE.test(projectId)) { setVaultCount(0); return; }
    let cancelled = false;
    const refreshCount = async () => {
      try {
        const files = await apiHarnessDaemon.listProjectInputFiles(projectId);
        if (!cancelled) setVaultCount(files.length);
      } catch (err) {
        if (!cancelled && err instanceof Error) setVaultCount(0);
      }
    };
    void refreshCount();
    const onUpdated = () => { void refreshCount(); };
    window.addEventListener("cowok:project-inputs-updated", onUpdated);
    return () => { cancelled = true; window.removeEventListener("cowok:project-inputs-updated", onUpdated); };
  }, [projectId]);
  const chipCount = attachedChips.filter((c) => c.trim().startsWith("@[File:")).length;
  return vaultCount > 0 ? vaultCount : chipCount;
}
