// @story 04.4, 05.6, 17.9
// @implements [5.25] Master-Detail Right Drawer Detail Pane for Project Files, 9 Living Specs & FE Data Contract
import React, { useEffect, useRef, useState } from "react";
import { getFeDataContract, putHiddenSpec, revealSpecsFolder } from "../../../api/cognitive-studio";
import { apiDeliverables } from "../../../api/deliverables";
import { apiHarnessDaemon } from "../../../api/harness-daemon";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { FeDataContractTabView, FriendlySpecReader } from "../../../features/brand-studio/HiddenSpecDrawer";
import { classifyLivingSpecStatus, LIVING_SPEC_STATUS_META, TIER2_LIVING_SPECS } from "../../../features/brand-studio/living-spec-status";
import { dispatchOpenSpecInCanvas, dispatchOpenCanvasFileTab, resolveCanvasTabParamsForFile } from "../../../features/flow/utils/open-canvas-file";
import {
  encodeUtf8ToBase64,
  stripScriptsForArtifactPreview,
  type SessionChatArtifact,
} from "../../../features/flow/utils/chat-artifact-extractor";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { FeDataContractDraft, HiddenSpecDocument, HiddenSpecKey } from "../../../lib/validations/cognitive-studio";
import { normalizeTwoTierSpecKey, type DeliverableCapsuleDto } from "../../../lib/validations/deliverables";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OCC_CONFLICT_STATUS = 409;
const WEIGHT_SEMIBOLD = 600;
const ICON_SM = 12;
const EDITOR_ROWS = 14;

export type OverviewDetailItem =
  | { kind: "tier1"; canonicalKey: string; legacyKey: string; filename: string }
  | { kind: "tier2"; capsule: DeliverableCapsuleDto; slot: (typeof TIER2_LIVING_SPECS)[number]; contentMarkdown: string; revision: number }
  | { kind: "input"; fileName: string; relPath: string; isTextPreviewable: boolean; mimeType: string; snippet?: string }
  | { kind: "artifact"; artifact: SessionChatArtifact };

export interface SessionOverviewDetailPaneProps {
  projectId?: string;
  activePortalKey?: string;
  activeScreenId?: string;
  item: OverviewDetailItem;
  specs: HiddenSpecDocument[];
  isNarrowViewport: boolean;
  onBack: () => void;
  onClosePanel: () => void;
  onSpecsUpdated: () => void;
  onTier2Saved?: (capsuleId: string, canonicalKey: string, contentMarkdown: string, revision: number) => void;
  savedArtifactHashes?: ReadonlySet<string>;
  onArtifactSaved?: (contentHash: string) => void;
}

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function extractOccVersions(err: unknown): { expectedRevision: number; currentRevision: number } | null {
  const rec = err as { status?: number; details?: { expectedRevision?: number; currentRevision?: number } } | null;
  if (!rec || rec.status !== OCC_CONFLICT_STATUS) return null;
  return {
    expectedRevision: rec.details?.expectedRevision ?? 0,
    currentRevision: rec.details?.currentRevision ?? 0,
  };
}

const MODE_PILL_STYLE = (active: boolean): React.CSSProperties => ({
  height: "24px",
  padding: "0 9px",
  borderRadius: "var(--radius-pill)",
  border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
  backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)",
  color: active ? "var(--action-primary)" : "var(--text-secondary)",
  fontSize: "10.5px",
  fontWeight: WEIGHT_SEMIBOLD,
  cursor: "pointer",
});

const HEADER_ACTION_BTN_STYLE: React.CSSProperties = {
  height: "24px",
  padding: "0 8px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-primary)",
  fontSize: "10.5px",
  fontWeight: WEIGHT_SEMIBOLD,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
};

const SpecDetailBody: React.FC<{
  projectId?: string;
  activePortalKey?: string;
  activeScreenId?: string;
  item: Extract<OverviewDetailItem, { kind: "tier1" | "tier2" }>;
  specs: HiddenSpecDocument[];
  onClosePanel: () => void;
  onSpecsUpdated: () => void;
  onTier2Saved?: (capsuleId: string, canonicalKey: string, contentMarkdown: string, revision: number) => void;
}> = ({ projectId, activePortalKey, activeScreenId, item, specs, onClosePanel, onSpecsUpdated, onTier2Saved }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const matchedTier1 = item.kind === "tier1"
    ? specs.find((s) => s.specKey === item.legacyKey || normalizeTwoTierSpecKey(s.specKey).canonicalKey === item.canonicalKey)
    : undefined;
  const initialMarkdown = item.kind === "tier1" ? (matchedTier1?.contentMarkdown ?? "") : item.contentMarkdown;
  const currentRev = item.kind === "tier1" ? (matchedTier1?.revision ?? 0) : item.revision;
  const specTitle = item.kind === "tier1" ? item.filename : `${item.capsule.slug}/${item.slot.filename}`;
  const specIdentity = item.kind === "tier1" ? item.canonicalKey : `${item.capsule.id}:${item.slot.canonicalKey}`;
  const isDataContract = item.kind === "tier1"
    ? (item.canonicalKey === "DATA_CONTRACT" || item.legacyKey === "06_DATA_CONTRACT")
    : item.slot.canonicalKey === "DATA_CONTRACT";

  const [viewMode, setViewMode] = useState<"friendly" | "markdown" | "fe-contract">("friendly");
  const [draft, setDraft] = useState(initialMarkdown);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [savedRev, setSavedRev] = useState<number | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [occConflict, setOccConflict] = useState<{ expectedRevision: number; currentRevision: number } | null>(null);
  const savingRef = useRef(false);
  const lastServerMarkdownRef = useRef(initialMarkdown);
  const prevSpecIdentityRef = useRef(specIdentity);

  useEffect(() => {
    if (specIdentity !== prevSpecIdentityRef.current) {
      prevSpecIdentityRef.current = specIdentity;
      lastServerMarkdownRef.current = initialMarkdown;
      setViewMode("friendly");
      setDraft(initialMarkdown);
      setSavedRev(null);
      setSavedNotice(null);
      setSaveErr(null);
      setOccConflict(null);
      return;
    }
    const prevServerMarkdown = lastServerMarkdownRef.current;
    lastServerMarkdownRef.current = initialMarkdown;
    setDraft((prevDraft) => (prevDraft === prevServerMarkdown ? initialMarkdown : prevDraft));
  }, [initialMarkdown, specIdentity]);

  const displayedRev = savedRev != null ? Math.max(savedRev, currentRev) : currentRev;
  const status = classifyLivingSpecStatus({ revision: displayedRev, contentMarkdown: draft });
  const statusMeta = LIVING_SPEC_STATUS_META[status];
  const canPersist = Boolean(projectId && UUID_RE.test(projectId));

  const handleSave = async () => {
    if (!projectId || !canPersist || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveErr(null);
    setSavedNotice(null);
    setOccConflict(null);
    try {
      let nextRev = displayedRev;
      if (item.kind === "tier1") {
        const res = await putHiddenSpec({
          projectId,
          specKey: (matchedTier1?.specKey ?? item.legacyKey) as HiddenSpecKey,
          contentMarkdown: draft,
          expectedRevision: displayedRev,
        });
        nextRev = res.data.revision;
      } else {
        const res = await apiDeliverables.putDeliverableSpec(projectId, item.capsule.id, item.slot.canonicalKey, {
          contentMarkdown: draft,
          expectedRevision: displayedRev,
        });
        nextRev = res.spec.revision;
        onTier2Saved?.(item.capsule.id, item.slot.canonicalKey, draft, nextRev);
      }
      setSavedRev(nextRev);
      setSavedNotice(`${t("overview.savedSuccess", "Đã lưu")} · ${t("brandStudio.hiddenSpec.revLabel", "pb")} ${formatNumber(nextRev)}`);
      window.dispatchEvent(new CustomEvent("cowok:specs-updated", { detail: { projectId, revision: nextRev } }));
      onSpecsUpdated();
    } catch (err) {
      const occ = extractOccVersions(err);
      if (occ) setOccConflict(occ);
      else setSaveErr(err instanceof Error ? err.message : t("overview.saveFailed", "Không thể lưu tài liệu."));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleOpenInCanvas = () => {
    const resolvedSpecKey = item.kind === "tier1" ? (matchedTier1?.specKey ?? item.legacyKey) : item.slot.canonicalKey;
    const norm = normalizeTwoTierSpecKey(resolvedSpecKey);
    dispatchOpenSpecInCanvas({
      projectId: projectId ?? "",
      tier: item.kind === "tier2" ? 2 : norm.tier,
      specKey: resolvedSpecKey,
      title: specTitle,
      markdownContent: draft,
      revision: displayedRev,
      capsuleId: item.kind === "tier2" ? item.capsule.id : undefined,
    });
    onClosePanel();
  };

  return (
    <div data-testid="overview-detail-spec" style={{ display: "flex", flexDirection: "column", gap: "10px", flex: 1, minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
        <div role="group" style={{ display: "inline-flex", gap: "4px", flexWrap: "wrap" }}>
          <button type="button" data-testid="overview-detail-mode-reader" aria-pressed={viewMode === "friendly"} onClick={() => setViewMode("friendly")} style={MODE_PILL_STYLE(viewMode === "friendly")}>
            {t("brandStudio.viewModeFriendly", "Xem dễ đọc")}
          </button>
          <button type="button" data-testid="overview-detail-mode-edit" aria-pressed={viewMode === "markdown"} onClick={() => setViewMode("markdown")} style={MODE_PILL_STYLE(viewMode === "markdown")}>
            {t("brandStudio.viewModeMarkdown", "Sửa Markdown")}
          </button>
          {isDataContract && (
            <button type="button" data-testid="overview-detail-mode-fe-contract" aria-pressed={viewMode === "fe-contract"} onClick={() => setViewMode("fe-contract")} style={MODE_PILL_STYLE(viewMode === "fe-contract")}>
              {t("brandStudio.viewModeTsDraft", "Bản nháp TypeScript")}
            </button>
          )}
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <span data-testid="overview-detail-spec-rev" style={{ fontSize: "10.5px", color: statusMeta.color, fontWeight: WEIGHT_SEMIBOLD }}>
            {displayedRev > 0
              ? `${t(statusMeta.labelKey, statusMeta.defaultLabel)} · ${t("brandStudio.hiddenSpec.revLabel", "pb")} ${formatNumber(displayedRev)}`
              : t(statusMeta.labelKey, statusMeta.defaultLabel)}
          </span>
          <button type="button" data-testid="overview-detail-open-canvas-btn" onClick={handleOpenInCanvas} style={HEADER_ACTION_BTN_STYLE}>
            <BrandIcon name="external-link" size={ICON_SM} color="var(--action-primary)" />
            <span>{t("specs.openInCanvasBtn", "Mở trên Canvas")}</span>
          </button>
        </div>
      </div>

      {occConflict && (
        <div role="alert" data-testid="hidden-spec-occ-conflict-banner" style={{ padding: "8px 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-danger)", backgroundColor: "var(--bg-elevated)", color: "var(--state-danger)", fontSize: "11px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
          <span>{`STALE_MAPPING (rev ${occConflict.expectedRevision} vs ${occConflict.currentRevision})`}</span>
          <button
            type="button"
            data-testid="reload-hidden-spec-btn"
            onClick={() => {
              setSavedRev(null);
              setDraft(initialMarkdown);
              setOccConflict(null);
              setSaveErr(null);
              onSpecsUpdated();
            }}
            style={HEADER_ACTION_BTN_STYLE}
          >
            {t("brandStudio.reloadLatestBtn", "Tải lại bản mới")}
          </button>
        </div>
      )}
      {saveErr && <div role="alert" style={{ fontSize: "11px", color: "var(--state-danger)" }}>{saveErr}</div>}

      {displayedRev === 0 && draft.trim().length > 0 && viewMode === "friendly" && (
        <div
          data-testid="spec-synthesized-preview-banner"
          style={{
            padding: "7px 10px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-subtle)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: 1.4 }}>
            {t(
              "specs.synthesizedPreviewNotice",
              "Bản xem trước tự tổng hợp từ dữ liệu dự án (chưa lưu thành Spec chính thức)."
            )}
          </span>
          <button
            type="button"
            data-testid="spec-save-as-v1-btn"
            disabled={!canPersist || saving}
            onClick={() => {
              void handleSave();
            }}
            style={{
              height: "24px",
              padding: "0 10px",
              borderRadius: "var(--radius-xs)",
              border: "1px solid var(--action-primary)",
              backgroundColor: "var(--action-primary)",
              color: "var(--action-primary-fg)",
              fontSize: "11px",
              fontWeight: WEIGHT_SEMIBOLD,
              cursor: canPersist && !saving ? "pointer" : "not-allowed",
              opacity: !canPersist || saving ? 0.65 : 1,
              flexShrink: 0,
            }}
          >
            {saving ? "..." : t("specs.saveAsV1Btn", "Lưu bản v1")}
          </button>
        </div>
      )}

      {viewMode === "friendly" ? (
        <FriendlySpecReader markdown={draft} specTitle={specTitle} onSwitchToEdit={() => setViewMode("markdown")} />
      ) : viewMode === "fe-contract" && isDataContract ? (
        <FeContractDetailBody projectId={projectId} activePortalKey={activePortalKey} activeScreenId={activeScreenId} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", flex: 1, minHeight: 0 }}>
          <textarea
            data-testid="hidden-spec-markdown-editor"
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setSavedNotice(null); setSaveErr(null); }}
            rows={EDITOR_ROWS}
            style={{ width: "100%", flex: 1, minHeight: "240px", padding: "10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: "11.5px", boxSizing: "border-box", resize: "vertical" }}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {savedNotice && (
              <span role="status" data-testid="spec-save-success-badge" style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--state-success)" }}>
                <BrandIcon name="check" size={ICON_SM} color="currentColor" />
                <span>{savedNotice}</span>
              </span>
            )}
            {saveErr && (
              <span role="alert" style={{ fontSize: "11px", color: "var(--state-danger)" }}>{saveErr}</span>
            )}
            <button
              type="button"
              data-testid="save-hidden-spec-btn"
              disabled={!canPersist || saving}
              onClick={() => { void handleSave(); }}
              style={{ height: "28px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: canPersist && !saving ? "pointer" : "not-allowed", opacity: !canPersist || saving ? 0.65 : 1 }}
            >
              {saving ? "..." : t("brandStudio.saveSpecBtn", "Lưu đặc tả")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const InputFileDetailBody: React.FC<{
  projectId?: string;
  item: Extract<OverviewDetailItem, { kind: "input" }>;
  onClosePanel: () => void;
  onFilesUpdated: () => void;
}> = ({ projectId, item, onClosePanel, onFilesUpdated }) => {
  const { t } = useTranslation();
  const [viewMode, setViewMode] = useState<"friendly" | "markdown">("friendly");
  const [contentText, setContentText] = useState(item.snippet ?? "");
  const [contentBase64, setContentBase64] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const inputSavingRef = useRef(false);
  const isDirtyRef = useRef(false);
  const fileReadFallbackHintRef = useRef("");
  fileReadFallbackHintRef.current = t(
    "overview.fileReadFallbackHint",
    "Tài liệu chưa lưu trong kho dự án hoặc chưa có nội dung xem trước."
  );
  const prevIdentityRef = useRef(`${projectId ?? ""}::${item.fileName}`);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const canUseVault = Boolean(projectId && UUID_RE.test(projectId));

  useEffect(() => {
    const nextIdentity = `${projectId ?? ""}::${item.fileName}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      isDirtyRef.current = false;
      setViewMode("friendly");
      setContentBase64(null);
      setLoadErr(null);
      setSaveErr(null);
      setSavedNotice(null);
    }
    if (!isDirtyRef.current) {
      setContentText(item.snippet ?? "");
    }
    if (!canUseVault || !projectId) return undefined;
    let cancelled = false;
    setLoading(true);
    void apiHarnessDaemon
      .readProjectInputFile(projectId, item.fileName)
      .then((data) => {
        if (cancelled) return;
        if (data.contentText != null && !isDirtyRef.current) setContentText(data.contentText);
        if (data.contentBase64) setContentBase64(data.contentBase64);
      })
      .catch(() => {
        if (!cancelled && !item.snippet) setLoadErr(fileReadFallbackHintRef.current);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [canUseVault, item.fileName, item.snippet, projectId]);

  const handleOpenInCanvas = () => {
    if (contentBase64 && item.mimeType.startsWith("image/")) {
      dispatchOpenCanvasFileTab({
        ...resolveCanvasTabParamsForFile(item.fileName),
        assetUrl: `data:${item.mimeType};base64,${contentBase64}`,
      });
    } else {
      dispatchOpenCanvasFileTab(resolveCanvasTabParamsForFile(item.fileName, contentText));
    }
    onClosePanel();
  };

  const handleAttachToChat = () => {
    window.dispatchEvent(new CustomEvent("cowok:attach-project-input", { detail: { fileName: item.fileName, relPath: item.relPath, snippet: contentText || `Path: ${item.relPath}` } }));
    onClosePanel();
  };

  const handleSaveInputFile = async () => {
    if (!projectId || !canUseVault || inputSavingRef.current) return;
    inputSavingRef.current = true;
    setSaving(true);
    setSaveErr(null);
    setSavedNotice(null);
    try {
      await apiHarnessDaemon.uploadProjectInputFile(projectId, {
        fileName: item.fileName,
        contentBase64: encodeUtf8Base64(contentText),
      });
      isDirtyRef.current = false;
      setSavedNotice(t("overview.savedSuccess", "Đã lưu"));
      onFilesUpdated();
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : t("overview.saveFailed", "Không thể lưu tài liệu."));
    } finally {
      inputSavingRef.current = false;
      setSaving(false);
    }
  };

  const isImage = item.mimeType.startsWith("image/");

  return (
    <div data-testid="overview-detail-input" style={{ display: "flex", flexDirection: "column", gap: "10px", flex: 1, minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
        {!isImage ? (
          <div role="group" style={{ display: "inline-flex", gap: "4px" }}>
            <button type="button" data-testid="overview-detail-mode-reader" aria-pressed={viewMode === "friendly"} onClick={() => setViewMode("friendly")} style={MODE_PILL_STYLE(viewMode === "friendly")}>
              {t("brandStudio.viewModeFriendly", "Xem dễ đọc")}
            </button>
            <button type="button" data-testid="overview-detail-mode-edit" aria-pressed={viewMode === "markdown"} onClick={() => setViewMode("markdown")} style={MODE_PILL_STYLE(viewMode === "markdown")}>
              {t("brandStudio.viewModeMarkdown", "Sửa Markdown")}
            </button>
          </div>
        ) : <span />}
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <button type="button" data-testid="overview-detail-attach-btn" onClick={handleAttachToChat} style={HEADER_ACTION_BTN_STYLE}>
            <BrandIcon name="message-square" size={ICON_SM} color="currentColor" />
            <span>{t("overview.attachToChatTooltip", "Đính kèm vào Chat")}</span>
          </button>
          <button type="button" data-testid="overview-detail-open-canvas-btn" onClick={handleOpenInCanvas} style={HEADER_ACTION_BTN_STYLE}>
            <BrandIcon name="external-link" size={ICON_SM} color="var(--action-primary)" />
            <span>{t("specs.openInCanvasBtn", "Mở trên Canvas")}</span>
          </button>
        </div>
      </div>

      {loading && <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>...</div>}
      {loadErr && !contentText && <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{loadErr}</div>}

      {isImage && contentBase64 ? (
        <div style={{ padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-canvas)", textAlign: "center" }}>
          <img src={`data:${item.mimeType};base64,${contentBase64}`} alt={item.fileName} style={{ maxWidth: "100%", maxHeight: "340px", objectFit: "contain" }} />
        </div>
      ) : viewMode === "friendly" ? (
        <FriendlySpecReader markdown={contentText} specTitle={item.fileName} onSwitchToEdit={() => setViewMode("markdown")} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", flex: 1, minHeight: 0 }}>
          <textarea
            data-testid="overview-input-markdown-editor"
            value={contentText}
            onChange={(e) => { isDirtyRef.current = true; setContentText(e.target.value); setSavedNotice(null); setSaveErr(null); }}
            rows={EDITOR_ROWS}
            style={{ width: "100%", flex: 1, minHeight: "240px", padding: "10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: "11.5px", boxSizing: "border-box", resize: "vertical" }}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {savedNotice && (
              <span role="status" data-testid="input-file-save-success-badge" style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--state-success)" }}>
                <BrandIcon name="check" size={ICON_SM} color="currentColor" />
                <span>{savedNotice}</span>
              </span>
            )}
            {saveErr && <span role="alert" style={{ fontSize: "11px", color: "var(--state-danger)" }}>{saveErr}</span>}
            <button
              type="button"
              data-testid="overview-detail-save-file-btn"
              disabled={!canUseVault || saving}
              onClick={() => { void handleSaveInputFile(); }}
              style={{ height: "28px", padding: "0 12px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "11.5px", fontWeight: WEIGHT_SEMIBOLD, cursor: canUseVault && !saving ? "pointer" : "not-allowed", opacity: !canUseVault || saving ? 0.65 : 1 }}
            >
              {saving ? "..." : t("brandStudio.saveSpecBtn", "Lưu đặc tả")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const FeContractDetailBody: React.FC<{
  projectId?: string;
  activePortalKey?: string;
  activeScreenId?: string;
}> = ({ projectId, activePortalKey, activeScreenId }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<FeDataContractDraft | null>(null);
  const [draftTs, setDraftTs] = useState("");
  const [diskPath, setDiskPath] = useState(".cowok-design/specs/fe-data-contract.draft.ts");
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [invalidateTick, setInvalidateTick] = useState(0);
  const fallbackErrRef = useRef("");
  fallbackErrRef.current = t("overview.feContractLoadError", "Không thể tải hợp đồng dữ liệu FE.");
  const isValidProject = Boolean(projectId && UUID_RE.test(projectId));

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onInvalidated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string }>).detail;
      if (detail?.projectId && projectId && detail.projectId !== projectId) return;
      setInvalidateTick((n) => n + 1);
    };
    window.addEventListener("cowok:project-state-invalidated", onInvalidated);
    return () => window.removeEventListener("cowok:project-state-invalidated", onInvalidated);
  }, [projectId]);

  useEffect(() => {
    if (!isValidProject || !projectId) {
      setDraft(null);
      setDraftTs("");
      setIsLoading(false);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);
    const resolvedScreen = activeScreenId || "default";
    const trimmedPortal = activePortalKey?.trim();
    const request = trimmedPortal
      ? getFeDataContract(projectId, resolvedScreen, trimmedPortal)
      : getFeDataContract(projectId, resolvedScreen);
    void request
      .then((res) => {
        if (cancelled) return;
        setDraft(res.data.draft);
        setDraftTs(res.data.draftTsSource);
        if (res.data.diskPath) setDiskPath(res.data.diskPath);
      })
      .catch((err) => {
        if (cancelled) return;
        setDraft(null);
        setDraftTs("");
        setLoadError(err instanceof Error && err.message.trim().length > 0 ? err.message : fallbackErrRef.current);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => { cancelled = true; };
  }, [activePortalKey, activeScreenId, invalidateTick, isValidProject, projectId]);

  const handleOpenFolder = async (fileName = "fe-data-contract.draft.ts"): Promise<{ opened: boolean; path: string } | null> => {
    if (!isValidProject || !projectId) return null;
    try {
      const res = await revealSpecsFolder({ projectId, fileName });
      return { opened: res.data.opened, path: res.data.relativePath };
    } catch {
      return null;
    }
  };

  return (
    <div data-testid="overview-detail-fe-contract" style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px" }}>
      {isLoading && (
        <div role="status" data-testid="fe-contract-loading" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
          {t("overview.loadingFeContract", "Đang tải hợp đồng dữ liệu FE...")}
        </div>
      )}
      {loadError && (
        <div
          role="alert"
          data-testid="fe-contract-error-banner"
          style={{
            padding: "8px 10px",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--state-danger)",
            backgroundColor: "var(--bg-elevated)",
            color: "var(--state-danger)",
            fontSize: "11px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
          }}
        >
          <span>{loadError}</span>
          <button
            type="button"
            data-testid="fe-contract-retry-btn"
            onClick={() => setInvalidateTick((n) => n + 1)}
            style={HEADER_ACTION_BTN_STYLE}
          >
            {t("brandStudio.reloadLatestBtn", "Tải lại bản mới")}
          </button>
        </div>
      )}
      {!loadError && (
        <FeDataContractTabView draft={draft} draftTsSource={draftTs} diskPath={diskPath} onOpenFolder={handleOpenFolder} />
      )}
    </div>
  );
};

const ArtifactDetailBody: React.FC<{
  projectId?: string;
  artifact: SessionChatArtifact;
  isSaved: boolean;
  onArtifactSaved?: (contentHash: string) => void;
  onClosePanel: () => void;
}> = ({ projectId, artifact, isSaved, onArtifactSaved, onClosePanel }) => {
  const { t } = useTranslation();
  const isHtml = artifact.kind === "html";
  const [mode, setMode] = useState<"preview" | "source">(isHtml ? "preview" : "source");
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const canUseVault = Boolean(projectId && UUID_RE.test(projectId));

  useEffect(() => {
    setMode(artifact.kind === "html" ? "preview" : "source");
    setSaveErr(null);
  }, [artifact.id, artifact.kind]);

  const handleSave = async () => {
    if (!canUseVault || !projectId || saving || isSaved) return;
    setSaving(true);
    setSaveErr(null);
    try {
      await apiHarnessDaemon.uploadProjectInputFile(projectId, {
        fileName: artifact.fileName,
        contentBase64: encodeUtf8ToBase64(artifact.content),
      });
      onArtifactSaved?.(artifact.contentHash);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("cowok:project-inputs-updated", { detail: { projectId } }));
      }
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : t("overview.saveArtifactFailed", "Không thể lưu tệp"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-testid="overview-artifact-detail-body" style={{ display: "flex", flexDirection: "column", gap: "10px", flex: 1, minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          {isHtml && (
            <button type="button" data-testid="overview-artifact-mode-preview" onClick={() => setMode("preview")} style={MODE_PILL_STYLE(mode === "preview")}>
              {t("overview.artifactPreviewTab", "Xem trước")}
            </button>
          )}
          <button type="button" data-testid="overview-artifact-mode-source" onClick={() => setMode("source")} style={MODE_PILL_STYLE(mode === "source")}>
            {t("overview.artifactSourceTab", "Mã nguồn")}
          </button>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <button
            type="button"
            data-testid="overview-artifact-open-canvas-btn"
            onClick={() => {
              const params = resolveCanvasTabParamsForFile(artifact.fileName, artifact.content);
              dispatchOpenCanvasFileTab({ ...params, projectId });
              onClosePanel();
            }}
            style={HEADER_ACTION_BTN_STYLE}
          >
            <BrandIcon name="external-link" size={ICON_SM} color="currentColor" />
            <span>{t("overview.openInCanvasTooltip", "Mở xem trên Canvas")}</span>
          </button>
          {canUseVault && (
            <button
              type="button"
              disabled={saving || isSaved}
              data-testid="overview-artifact-save-detail-btn"
              onClick={() => { void handleSave(); }}
              style={{
                ...HEADER_ACTION_BTN_STYLE,
                borderColor: isSaved ? "var(--state-success)" : "var(--action-primary)",
                backgroundColor: isSaved ? "var(--state-success-soft)" : "var(--action-primary)",
                color: isSaved ? "var(--state-success)" : "var(--action-primary-fg)",
                cursor: isSaved ? "default" : saving ? "wait" : "pointer",
              }}
            >
              <BrandIcon name={isSaved ? "check" : "save"} size={ICON_SM} color="currentColor" />
              <span>{isSaved ? t("overview.savedArtifactBadge", "Đã lưu") : saving ? "..." : t("overview.saveArtifactBtn", "Lưu vào dự án")}</span>
            </button>
          )}
        </div>
      </div>
      {saveErr && <div role="alert" style={{ fontSize: "11px", color: "var(--state-danger)" }}>{saveErr}</div>}
      {isHtml && mode === "preview" ? (
        <iframe
          title={artifact.title}
          data-testid="overview-artifact-preview-iframe"
          sandbox=""
          srcDoc={stripScriptsForArtifactPreview(artifact.content)}
          style={{
            width: "100%",
            flex: 1,
            minHeight: "460px",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-sm)",
            backgroundColor: "var(--bg-canvas)",
          }}
        />
      ) : (
        <pre
          data-testid="overview-artifact-source-pre"
          style={{
            margin: 0,
            flex: 1,
            minHeight: "360px",
            overflow: "auto",
            padding: "10px",
            borderRadius: "var(--radius-xs)",
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-canvas)",
            color: "var(--text-primary)",
            fontFamily: "var(--font-mono)",
            fontSize: "11px",
            lineHeight: "1.45",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {artifact.content}
        </pre>
      )}
    </div>
  );
};

function resolveDetailHeaderTitle(item: OverviewDetailItem): string {
  if (item.kind === "tier1") return item.filename;
  if (item.kind === "tier2") return `${item.capsule.slug}/${item.slot.filename}`;
  if (item.kind === "artifact") return item.artifact.fileName;
  return item.fileName;
}

export const SessionOverviewDetailPane: React.FC<SessionOverviewDetailPaneProps> = ({
  projectId, activePortalKey, activeScreenId, item, specs, isNarrowViewport, onBack, onClosePanel, onSpecsUpdated, onTier2Saved, savedArtifactHashes, onArtifactSaved,
}) => {
  const { t } = useTranslation();
  const title = resolveDetailHeaderTitle(item);

  return (
    <div data-testid="session-overview-detail-pane" style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", backgroundColor: "var(--bg-surface)", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "9px 12px", borderBottom: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
          {isNarrowViewport && (
            <button type="button" data-testid="overview-detail-back-btn" onClick={onBack} aria-label={t("overview.backToList", "Quay lại danh sách")} style={HEADER_ACTION_BTN_STYLE}>
              <BrandIcon name="arrow-left" size={ICON_SM} color="currentColor" />
            </button>
          )}
          <BrandIcon name="file-text" size={ICON_SM} color="var(--action-primary)" />
          <span style={{ fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)", fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {title}
          </span>
        </div>
        {isNarrowViewport && (
          <button type="button" onClick={onClosePanel} aria-label={t("common.close", "Đóng")} style={{ width: "22px", height: "22px", padding: 0, border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            <BrandIcon name="x" size={ICON_SM} color="currentColor" />
          </button>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "12px", display: "flex", flexDirection: "column" }}>
        {(item.kind === "tier1" || item.kind === "tier2") && (
          <SpecDetailBody projectId={projectId} activePortalKey={activePortalKey} activeScreenId={activeScreenId} item={item} specs={specs} onClosePanel={onClosePanel} onSpecsUpdated={onSpecsUpdated} onTier2Saved={onTier2Saved} />
        )}
        {item.kind === "input" && (
          <InputFileDetailBody projectId={projectId} item={item} onClosePanel={onClosePanel} onFilesUpdated={onSpecsUpdated} />
        )}
        {item.kind === "artifact" && (
          <ArtifactDetailBody
            projectId={projectId}
            artifact={item.artifact}
            isSaved={Boolean(savedArtifactHashes?.has(item.artifact.contentHash))}
            onArtifactSaved={onArtifactSaved}
            onClosePanel={onClosePanel}
          />
        )}
      </div>
    </div>
  );
};
