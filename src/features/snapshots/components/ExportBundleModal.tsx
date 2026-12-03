// @story 05.3, 07.2
// @implements AC-01, AC-02, AC-03, AC-04
import React, { useEffect, useMemo, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ProjectIntegrationsStatus } from "../../../lib/validations/github-ide-integration";
import {
  type ExportZipResponse,
  type GitHubPRInput,
  type GitHubPRResponse,
  GitHubPRSchema,
  type IdeTarget,
  type OpenIdeHandoffResponse,
} from "../../../lib/validations/version-snapshot";
import { DeveloperHandoffPanel } from "../../split-export/DeveloperHandoffPanel";
import { QcGateBannerCard } from "../../split-export/QcGateBannerCard";
import { SharePresentPanel } from "../../split-export/SharePresentPanel";
import type { ExportArtifactFormat } from "../../split-export/split-export-helpers";
import { useSplitExport } from "../../split-export/useSplitExport";
import { GitHubAccountSection } from "./GitHubAccountSection";
import { HandoffManifestPanel } from "./HandoffManifestPanel";

const HTTP_NOT_IMPLEMENTED = 501;
const SHORT_SHA_LEN = 16;
const FONT_WEIGHT_MEDIUM = 500;
const FONT_WEIGHT_SEMIBOLD = 600;

export type ExportInitialSection = "zip" | "github-pr" | "ide-handoff";
export type ExportAudienceTab = "share-present" | "developer-handoff";
export type DevHandoffMethod = "zip" | "ide-handoff" | "github-pr";

export interface PrSubmissionError {
  status?: number;
  code?: string;
  message: string;
}

export interface ExportBundleModalProps {
  isOpen: boolean;
  metadata: ExportZipResponse | null;
  isExporting: boolean;
  initialSection?: ExportInitialSection;
  defaultAudienceTab?: ExportAudienceTab;
  projectId?: string;
  projectTitle?: string;
  previewHtml?: string;
  artifactFormat?: ExportArtifactFormat;
  enablePresenter?: boolean;
  integrationsStatus?: ProjectIntegrationsStatus | null;
  integrationBusy?: boolean;
  prResult?: GitHubPRResponse | null;
  prError?: PrSubmissionError | null;
  handoffResult?: OpenIdeHandoffResponse | null;
  handoffError?: string | null;
  onDownloadZip: () => void;
  onCreateGitHubPR: (input: GitHubPRInput) => void;
  onOpenIde?: (ide: IdeTarget) => void;
  onConnectGitHub?: (input: { token?: string; useGhCli?: boolean }) => Promise<void>;
  onSelectGitHubAccount?: (login: string) => Promise<void>;
  onBindGitRemote?: (remoteUrl: string) => Promise<void>;
  onSetDefaultIde?: (ide: IdeTarget) => void;
  onVerifyIdeCli?: () => void | Promise<void>;
  onNavigatePluginInstall?: (installAction: string) => void;
  pptxComingSoon?: boolean;
  onClose: () => void;
}

const OFFLINE_PR_CODES = new Set([
  "GH_CLI_MISSING",
  "GH_UNAUTHENTICATED",
  "GIT_REMOTE_MISSING",
  "GITHUB_INTEGRATION_NOT_CONFIGURED",
]);

const AUDIENCE_TABLIST_STYLE: React.CSSProperties = {
  display: "flex",
  gap: "6px",
  padding: "4px",
  borderRadius: "var(--radius-md)",
  backgroundColor: "var(--bg-subtle)",
  border: "1px solid var(--border-subtle)",
  marginBottom: "14px",
};

function buildAudienceTabStyle(active: boolean): React.CSSProperties {
  return {
    flex: 1,
    padding: "9px 14px",
    borderRadius: "var(--radius-sm)",
    border: active ? "1px solid var(--action-primary)" : "1px solid transparent",
    backgroundColor: active ? "var(--bg-surface)" : "transparent",
    color: active ? "var(--text-primary)" : "var(--text-secondary)",
    fontWeight: active ? FONT_WEIGHT_SEMIBOLD : FONT_WEIGHT_MEDIUM,
    fontSize: "13px",
    cursor: "pointer",
    boxShadow: active ? "var(--shadow-sm)" : "none",
  };
}

function isOfflineFallbackError(err: PrSubmissionError | null | undefined): boolean {
  if (!err) return false;
  if (err.status === HTTP_NOT_IMPLEMENTED) return true;
  return Boolean(err.code && OFFLINE_PR_CODES.has(err.code));
}

function resolveInitialAudienceTab(params: {
  defaultAudienceTab?: ExportAudienceTab;
  initialSection?: ExportInitialSection;
  projectId?: string;
  hasLegacyDevContext: boolean;
}): ExportAudienceTab {
  if (params.defaultAudienceTab) return params.defaultAudienceTab;
  if (params.initialSection === "github-pr" || params.initialSection === "ide-handoff") {
    return "developer-handoff";
  }
  if (!params.projectId && params.hasLegacyDevContext) return "developer-handoff";
  return "share-present";
}

const RunnabilityChecklist: React.FC<{ metadata: ExportZipResponse }> = ({ metadata }) => {
  const { t } = useTranslation();
  const items = useMemo(() => {
    const lower = metadata.filesIncluded.map((p) => p.toLowerCase());
    return [
      { key: "tokens", label: "tokens.css", ok: lower.some((p) => p.endsWith("tokens.css")) },
      { key: "icons", label: "icon-manifest.json", ok: lower.some((p) => p.endsWith("icon-manifest.json")) },
      { key: "fixtures", label: "fixtures/", ok: lower.some((p) => p.includes("fixture")) },
      { key: "package", label: "package.json", ok: lower.some((p) => p === "package.json" || p.endsWith("/package.json")) },
      { key: "handoff", label: "cowok-handoff-manifest.json", ok: metadata.handoffManifestIncluded || lower.some((p) => p.endsWith("cowok-handoff-manifest.json")) },
    ];
  }, [metadata]);
  return (
    <ul className="snap-checklist" data-testid="export-runnability-checklist">
      {items.map((item) => (
        <li key={item.key} data-testid={`checklist-item-${item.key}`} className={`snap-checklist-item ${item.ok ? "snap-checklist-item--ok" : "snap-checklist-item--missing"}`}>
          <code>{item.label}</code>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            {item.ok && <BrandIcon name="check" size={11} strokeWidth={1.85} color="currentColor" />}
            <span>{item.ok ? t("snapshots.checklistOk", "Included") : t("snapshots.checklistMissing", "Missing")}</span>
          </span>
        </li>
      ))}
    </ul>
  );
};

const MetadataCard: React.FC<{ metadata: ExportZipResponse }> = ({ metadata }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <div className="snap-meta-card" data-testid="export-metadata-card">
      <div className="snap-meta-row"><span className="snap-meta-label">{t("snapshots.exportFileLabel", "Export file:")}</span><span className="snap-meta-value">{metadata.fileName}</span></div>
      <div className="snap-meta-row"><span className="snap-meta-label">{t("snapshots.byteSizeLabel", "Size:")}</span><span className="snap-meta-value">{`${formatNumber(metadata.byteLength)} ${t("snapshots.bytesUnit", "bytes")}`}</span></div>
      <div className="snap-meta-row"><span className="snap-meta-label">{t("snapshots.manifestShaLabel", "Checksum SHA-256:")}</span><span className="snap-meta-value">{metadata.sha256.slice(0, SHORT_SHA_LEN)}</span></div>
      <div>
        <span className={`snap-badge ${metadata.readyToRun ? "snap-badge-safety" : "snap-badge-historical"}`} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
          {metadata.readyToRun && <BrandIcon name="check" size={11} strokeWidth={1.85} color="currentColor" />}
          <span>{metadata.readyToRun ? t("snapshots.readyToRunBadge", "Ready to run (pnpm install && pnpm build)") : t("snapshots.missingAssetsBadge", "Missing assets")}</span>
        </span>
      </div>
      <RunnabilityChecklist metadata={metadata} />
    </div>
  );
};

const PrStatusBanners: React.FC<{
  validationError: string | null;
  prError: PrSubmissionError | null;
  prResult: GitHubPRResponse | null;
  isExporting: boolean;
  onDownloadZip: () => void;
}> = ({ validationError, prError, prResult, isExporting, onDownloadZip }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const showOfflineFallback = isOfflineFallbackError(prError);
  return (
    <>
      {validationError && <p className="snap-form-error" data-testid="pr-validation-error">{validationError}</p>}
      {prError && !showOfflineFallback && <p className="snap-form-error" data-testid="pr-submit-error">{prError.message}</p>}
      {showOfflineFallback && (
        <div className="snap-fallback-card" data-testid="pr-501-fallback-card">
          <strong>{t("snapshots.prOfflineFallbackTitle", "GitHub CLI / Remote Unavailable — Offline ZIP Fallback Ready")}</strong>
          <span>{prError?.message}</span>
          <div className="snap-cli-box"><code className="snap-cli-code">gh auth login &amp;&amp; git remote -v</code></div>
          <button type="button" onClick={onDownloadZip} disabled={isExporting} data-testid="pr-501-zip-fallback-btn" className="snap-btn snap-btn--emerald">
            {t("snapshots.downloadZipBtn", "Download Full Repo ZIP")}
          </button>
        </div>
      )}
      {prResult && (
        <div className="snap-safety-banner" data-testid="pr-created-banner">
          <p className="snap-safety-banner-title">{t("snapshots.prCreatedTitle", "Pull Request Ready")} #{formatNumber(prResult.prNumber)}</p>
          <a href={prResult.prUrl} target="_blank" rel="noreferrer" className="snap-meta-value">{prResult.prUrl}</a>
        </div>
      )}
    </>
  );
};

const PrFormInputs: React.FC<{
  branch: string; setBranch: (v: string) => void;
  targetBranch: string; setTargetBranch: (v: string) => void;
  prTitle: string; setPrTitle: (v: string) => void;
  prBody: string; setPrBody: (v: string) => void;
}> = ({ branch, setBranch, targetBranch, setTargetBranch, prTitle, setPrTitle, prBody, setPrBody }) => {
  const { t } = useTranslation();
  return (
    <>
      <div className="snap-form-group"><label className="snap-form-label">{t("snapshots.githubBranchLabel", "GitHub Branch")}</label><input type="text" value={branch} data-testid="pr-branch-input" onChange={(e) => setBranch(e.target.value)} className="snap-form-input" /></div>
      <div className="snap-form-group"><label className="snap-form-label">{t("snapshots.targetBranchLabel", "Base Branch")}</label><input type="text" value={targetBranch} data-testid="pr-target-branch-input" onChange={(e) => setTargetBranch(e.target.value)} className="snap-form-input" /></div>
      <div className="snap-form-group"><label className="snap-form-label">{t("snapshots.prTitleLabel", "Pull Request Title")}</label><input type="text" value={prTitle} data-testid="pr-title-input" onChange={(e) => setPrTitle(e.target.value)} className="snap-form-input" /></div>
      <div className="snap-form-group"><label className="snap-form-label">{t("snapshots.prBodyLabel", "Pull Request Summary")}</label><textarea rows={2} value={prBody} data-testid="pr-body-input" onChange={(e) => setPrBody(e.target.value)} className="snap-form-textarea" /></div>
    </>
  );
};

const ExportModalFooter: React.FC<{
  activeTab: ExportAudienceTab;
  devMethod: DevHandoffMethod;
  hasProjectId: boolean;
  isExporting: boolean;
  onClose: () => void;
  onCreatePR: () => void;
  onDownloadZip: () => void;
}> = ({ activeTab, devMethod, hasProjectId, isExporting, onClose, onCreatePR, onDownloadZip }) => {
  const { t } = useTranslation();
  return (
    <div className="snap-modal-actions">
      <button type="button" onClick={onClose} data-testid="export-modal-close-btn" className="snap-btn snap-btn--ghost">{t("common.close", "Đóng")}</button>
      {activeTab === "developer-handoff" && devMethod === "github-pr" && (
        <button type="button" onClick={onCreatePR} disabled={isExporting} data-testid="export-create-pr-btn" className="snap-btn snap-btn--primary">{t("snapshots.createPrBtn", "Tạo GitHub PR")}</button>
      )}
      {activeTab === "developer-handoff" && devMethod === "zip" && !hasProjectId && (
        <button type="button" onClick={onDownloadZip} disabled={isExporting} data-testid="export-download-zip-btn" className="snap-btn snap-btn--emerald">
          {isExporting ? t("snapshots.exportingBtn", "Đang xuất...") : t("snapshots.downloadZipBtn", "Tải gói mã nguồn (.zip)")}
        </button>
      )}
    </div>
  );
};

const AudienceTabSwitcher: React.FC<{
  activeTab: ExportAudienceTab;
  onSelectTab: (tab: ExportAudienceTab) => void;
}> = ({ activeTab, onSelectTab }) => {
  const { t } = useTranslation();
  return (
    <div role="tablist" aria-label={t("splitExport.audienceTabsAria", "Chọn luồng xuất bản")} style={AUDIENCE_TABLIST_STYLE} data-testid="split-export-tablist">
      <button type="button" role="tab" aria-selected={activeTab === "share-present"} style={buildAudienceTabStyle(activeTab === "share-present")} onClick={() => onSelectTab("share-present")} data-ff-id="share-present-tab" data-testid="share-present-tab">
        {t("splitExport.sharePresentTab", "Chia sẻ & Trình chiếu")}
      </button>
      <button type="button" role="tab" aria-selected={activeTab === "developer-handoff"} style={buildAudienceTabStyle(activeTab === "developer-handoff")} onClick={() => onSelectTab("developer-handoff")} data-ff-id="developer-handoff-tab" data-testid="developer-handoff-tab">
        {t("splitExport.developerHandoffTab", "Bàn giao Lập trình viên")}
      </button>
    </div>
  );
};

const ExportModalHeader: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation();
  return (
    <>
      <div className="snap-item-header">
        <h3 className="snap-modal-title">{t("splitExport.modalTitle", "Xuất bản & Chia sẻ dự án")}</h3>
        <button type="button" onClick={onClose} aria-label={t("common.close", "Close")} className="snap-drawer-close-btn">
          <BrandIcon name="close" size={14} strokeWidth={1.85} color="currentColor" />
        </button>
      </div>
      <p className="snap-modal-desc">
        {t("splitExport.modalDesc", "Chọn luồng trình chiếu ngoại tuyến nhanh cho người xem hoặc gói mã nguồn đầy đủ cho đội ngũ kỹ thuật.")}
      </p>
    </>
  );
};

interface ExportModalBodyProps {
  metadata: ExportZipResponse | null;
  handoffResult: OpenIdeHandoffResponse | null;
  handoffError: string | null;
  isExporting: boolean;
  initialSection?: ExportInitialSection;
  integrationsStatus: ProjectIntegrationsStatus | null;
  integrationBusy: boolean;
  onOpenIde?: (ide: IdeTarget) => void;
  onSetDefaultIde?: (ide: IdeTarget) => void;
  onVerifyIdeCli?: () => void | Promise<void>;
  onConnectGitHub?: (input: { token?: string; useGhCli?: boolean }) => Promise<void>;
  onSelectGitHubAccount?: (login: string) => Promise<void>;
  onBindGitRemote?: (remoteUrl: string) => Promise<void>;
  branch: string; setBranch: (v: string) => void;
  targetBranch: string; setTargetBranch: (v: string) => void;
  prTitle: string; setPrTitle: (v: string) => void;
  prBody: string; setPrBody: (v: string) => void;
  validationError: string | null;
  prError: PrSubmissionError | null;
  prResult: GitHubPRResponse | null;
  onDownloadZip: () => void;
}

function resolveInitialDevMethod(props: ExportBundleModalProps): DevHandoffMethod {
  if (props.initialSection === "ide-handoff" || props.handoffResult || props.handoffError) return "ide-handoff";
  if (props.initialSection === "github-pr" || props.prResult || props.prError) return "github-pr";
  return "zip";
}

const DevHandoffMethodPicker: React.FC<{
  activeMethod: DevHandoffMethod;
  onSelect: (m: DevHandoffMethod) => void;
}> = ({ activeMethod, onSelect }) => {
  const { t } = useTranslation();
  const options: ReadonlyArray<{ id: DevHandoffMethod; testId: string; label: string }> = [
    { id: "zip", testId: "dev-method-zip", label: t("snapshots.methodZip", "Tải gói mã nguồn (.zip)") },
    { id: "ide-handoff", testId: "dev-method-ide", label: t("snapshots.methodIde", "Mở trong IDE") },
    { id: "github-pr", testId: "dev-method-pr", label: t("snapshots.methodPr", "Tạo GitHub PR") },
  ];
  return (
    <div data-testid="dev-handoff-method-picker" role="tablist" style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "12px" }}>
      {options.map((opt) => {
        const active = activeMethod === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={opt.testId}
            onClick={() => onSelect(opt.id)}
            style={{
              height: "30px",
              padding: "0 12px",
              borderRadius: "var(--radius-pill)",
              border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
              backgroundColor: active ? "var(--bg-selected)" : "var(--bg-surface)",
              color: active ? "var(--action-primary)" : "var(--text-secondary)",
              fontSize: "12px",
              fontWeight: FONT_WEIGHT_SEMIBOLD,
              cursor: "pointer",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
};

const ExportModalBody: React.FC<ExportModalBodyProps & { devMethod: DevHandoffMethod }> = (p) => {
  const { t } = useTranslation();
  if (p.devMethod === "ide-handoff") {
    return (
      <div data-testid="dev-method-ide-panel">
        {p.onOpenIde ? (
          <HandoffManifestPanel
            handoffResult={p.handoffResult} isLaunching={p.isExporting} errorMessage={p.handoffError}
            integrationsStatus={p.integrationsStatus} isFocused={true}
            onOpenIde={p.onOpenIde} onSetDefaultIde={p.onSetDefaultIde} onVerifyIdeCli={p.onVerifyIdeCli}
          />
        ) : (
          <div style={{ padding: "12px", fontSize: "12px", color: "var(--text-secondary)" }}>
            {t("snapshots.ideUnavailableHint", "Chưa kết nối trình khởi chạy IDE cục bộ cho phiên hiện tại.")}
          </div>
        )}
      </div>
    );
  }
  if (p.devMethod === "github-pr") {
    return (
      <div data-testid="dev-method-pr-panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {p.onConnectGitHub && p.onSelectGitHubAccount && p.onBindGitRemote && (
          <GitHubAccountSection
            status={p.integrationsStatus} busy={p.integrationBusy}
            onConnectGitHub={p.onConnectGitHub} onSelectGitHubAccount={p.onSelectGitHubAccount} onBindGitRemote={p.onBindGitRemote}
          />
        )}
        <PrFormInputs branch={p.branch} setBranch={p.setBranch} targetBranch={p.targetBranch} setTargetBranch={p.setTargetBranch} prTitle={p.prTitle} setPrTitle={p.setPrTitle} prBody={p.prBody} setPrBody={p.setPrBody} />
        <PrStatusBanners validationError={p.validationError} prError={p.prError} prResult={p.prResult} isExporting={p.isExporting} onDownloadZip={p.onDownloadZip} />
      </div>
    );
  }
  return p.metadata ? <MetadataCard metadata={p.metadata} /> : null;
};

function useExportModalController(props: ExportBundleModalProps) {
  const { t } = useTranslation();
  const effectiveProjectId = props.projectId?.trim() || undefined;
  const resolvedProjectTitle = props.projectTitle || t("splitExport.defaultProjectTitle", "Bản trình chiếu");
  const hasLegacyDevContext = Boolean(props.metadata || props.prError || props.prResult || props.handoffResult || props.handoffError);
  const [activeTab, setActiveTab] = useState<ExportAudienceTab>(() =>
    resolveInitialAudienceTab({ defaultAudienceTab: props.defaultAudienceTab, initialSection: props.initialSection, projectId: props.projectId, hasLegacyDevContext })
  );
  const [devMethod, setDevMethod] = useState<DevHandoffMethod>(() => resolveInitialDevMethod(props));
  const [branch, setBranch] = useState("feature/design-intent-export");
  const [targetBranch, setTargetBranch] = useState("main");
  const [prTitle, setPrTitle] = useState("Sync executable UI design intent");
  const [prBody, setPrBody] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const openInitRef = useRef<{ isOpen: boolean; defaultAudienceTab?: ExportAudienceTab; initialSection?: ExportInitialSection; projectId?: string }>({
    isOpen: false,
  });

  useEffect(() => {
    const prev = openInitRef.current;
    const shouldReset =
      props.isOpen &&
      (!prev.isOpen ||
        prev.defaultAudienceTab !== props.defaultAudienceTab ||
        prev.initialSection !== props.initialSection ||
        prev.projectId !== props.projectId);
    openInitRef.current = {
      isOpen: props.isOpen,
      defaultAudienceTab: props.defaultAudienceTab,
      initialSection: props.initialSection,
      projectId: props.projectId,
    };
    if (!shouldReset) return;
    setActiveTab(resolveInitialAudienceTab({ defaultAudienceTab: props.defaultAudienceTab, initialSection: props.initialSection, projectId: props.projectId, hasLegacyDevContext }));
    setDevMethod(resolveInitialDevMethod(props));
  }, [props, hasLegacyDevContext]);

  const splitExport = useSplitExport({
    projectId: effectiveProjectId, projectTitle: resolvedProjectTitle,
    previewHtml: props.previewHtml ?? "", artifactFormat: props.artifactFormat, enablePresenter: props.enablePresenter, enabled: props.isOpen && Boolean(effectiveProjectId),
  });

  const handleCreatePR = () => {
    const parsed = GitHubPRSchema.safeParse({
      branchName: branch.trim(), targetBranch: targetBranch.trim(), prTitle: prTitle.trim(), prBody, includeVisualDiffTable: true,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message || t("snapshots.invalidPrParams", "Tham số Pull Request không hợp lệ"));
      return;
    }
    setValidationError(null);
    props.onCreateGitHubPR(parsed.data);
  };

  return {
    t, effectiveProjectId, activeTab, setActiveTab, devMethod, setDevMethod, splitExport, handleCreatePR,
    formProps: { branch, setBranch, targetBranch, setTargetBranch, prTitle, setPrTitle, prBody, setPrBody, validationError },
  };
}

const ExportAudienceContent: React.FC<{
  props: ExportBundleModalProps;
  ctrl: ReturnType<typeof useExportModalController>;
}> = ({ props, ctrl }) => {
  const { splitExport, effectiveProjectId, activeTab, devMethod, setDevMethod, formProps } = ctrl;
  if (activeTab === "share-present") {
    return (
      <SharePresentPanel
        activeFormat={splitExport.activeFormat} disabled={!effectiveProjectId}
        htmlResult={splitExport.htmlResult} pdfResult={splitExport.pdfResult} pptxResult={splitExport.pptxResult}
        pptxPluginInstalled={splitExport.pptxPluginInstalled} pptxComingSoon={props.pptxComingSoon ?? splitExport.pptxComingSoon}
        pptxExportMode={splitExport.pptxExportMode} figmaSceneResult={splitExport.figmaSceneResult}
        figmaPreflightError={splitExport.figmaPreflightError} canvaReadyResult={splitExport.canvaReadyResult}
        canvaImportJob={splitExport.canvaImportJob} airgappedMode={splitExport.airgappedMode}
        canvaConnectPluginEnabled={splitExport.canvaConnectPluginEnabled}
        canvaOAuthRequired={splitExport.canvaOAuthRequired} canvaOAuthSession={splitExport.canvaOAuthSession}
        onPptxExportModeChange={splitExport.setPptxExportMode}
        onExportOfflineHtml={() => void splitExport.runOfflineHtmlExport()}
        onExportVectorPdf={() => void splitExport.runVectorPdfExport()}
        onExportPptx={(mode) => void splitExport.runPptxExport(mode)}
        onExportFigmaScene={() => void splitExport.runFigmaSceneExport()}
        onExportCanvaReady={() => void splitExport.runCanvaReadyExport()}
        onImportToCanva={() => void splitExport.runCanvaConnectImport()}
        onStartCanvaOAuth={() => void splitExport.startCanvaOAuth(true)}
        onExchangeCanvaOAuthCode={(code, state) => void splitExport.exchangeCanvaOAuthCode(code, state)}
        onNavigatePluginInstall={props.onNavigatePluginInstall}
      />
    );
  }
  const bodyNode = (
    <ExportModalBody
      {...formProps} devMethod={devMethod} metadata={props.metadata} handoffResult={props.handoffResult ?? null}
      handoffError={props.handoffError ?? null} isExporting={props.isExporting}
      initialSection={props.initialSection} integrationsStatus={props.integrationsStatus ?? null}
      integrationBusy={props.integrationBusy ?? false} prError={props.prError ?? null} prResult={props.prResult ?? null}
      onOpenIde={props.onOpenIde} onDownloadZip={props.onDownloadZip} onConnectGitHub={props.onConnectGitHub}
      onSelectGitHubAccount={props.onSelectGitHubAccount} onBindGitRemote={props.onBindGitRemote} onSetDefaultIde={props.onSetDefaultIde} onVerifyIdeCli={props.onVerifyIdeCli}
    />
  );
  return (
    <div>
      <DevHandoffMethodPicker activeMethod={devMethod} onSelect={setDevMethod} />
      {devMethod === "zip" ? (
        <DeveloperHandoffPanel
          activeFormat={splitExport.activeFormat} disabled={props.isExporting}
          hasProjectId={Boolean(effectiveProjectId)} devHandoffResult={splitExport.devHandoffResult}
          onExportDeveloperHandoff={() => void splitExport.runDeveloperHandoffExport()}
        >
          {bodyNode}
        </DeveloperHandoffPanel>
      ) : bodyNode}
    </div>
  );
};

export const ExportBundleModal: React.FC<ExportBundleModalProps> = (props) => {
  const ctrl = useExportModalController(props);
  if (!props.isOpen) return null;
  const effectiveNotice =
    ctrl.splitExport.errorNotice ??
    (ctrl.splitExport.historyError ? { kind: "generic" as const, message: ctrl.splitExport.historyError } : null);

  return (
    <div className="snap-modal-overlay" role="dialog" aria-modal="true" aria-label={ctrl.t("splitExport.modalTitle", "Xuất bản & Chia sẻ dự án")} data-testid="export-bundle-modal" data-ff-id="export-bundle-modal">
      <div className="snap-modal-card snap-modal-card--wide">
        <ExportModalHeader onClose={props.onClose} />
        <AudienceTabSwitcher activeTab={ctrl.activeTab} onSelectTab={ctrl.setActiveTab} />
        {ctrl.effectiveProjectId && (
          <div style={{ marginBottom: "14px" }}>
            <QcGateBannerCard
              qcGate={ctrl.splitExport.qcGate}
              overrideQcWarning={ctrl.splitExport.overrideQcWarning}
              onToggleOverride={ctrl.splitExport.setOverrideQcWarning}
              errorNotice={effectiveNotice}
            />
            {ctrl.splitExport.qcGate.status === "UNSCANNED" && (
              <div
                data-testid="qc-unscanned-gate-notice"
                role="alert"
                style={{
                  marginTop: "8px",
                  padding: "10px 12px",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--state-warning)",
                  backgroundColor: "var(--state-warning-soft)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <span style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--text-primary)" }}>
                  {ctrl.t(
                    "splitExport.qcUnscannedBlockedHint",
                    "Chưa chạy Kiểm định QC cho phiên bản này. Hãy chạy Kiểm định QC trước hoặc tích xác nhận bên dưới để xuất bản."
                  )}
                </span>
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "8px",
                    fontSize: "12.5px",
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={ctrl.splitExport.overrideQcWarning}
                    onChange={(e) => ctrl.splitExport.setOverrideQcWarning(e.target.checked)}
                    data-ff-id="qc-override-checkbox"
                    data-testid="qc-unscanned-override-checkbox"
                  />
                  <span>
                    {ctrl.t(
                      "splitExport.qcUnscannedOverrideLabel",
                      "Tôi xác nhận xuất bản khi chưa hoàn tất Kiểm định QC"
                    )}
                  </span>
                </label>
                {effectiveNotice?.kind === "qc_blocked" && (
                  <p style={{ margin: 0, fontSize: "12px", color: "var(--state-danger)", fontWeight: 500 }} data-testid="qc-unscanned-blocked-error">
                    {effectiveNotice.message}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
        <ExportAudienceContent props={props} ctrl={ctrl} />
        <ExportModalFooter activeTab={ctrl.activeTab} devMethod={ctrl.devMethod} hasProjectId={Boolean(ctrl.effectiveProjectId)} isExporting={props.isExporting} onClose={props.onClose} onCreatePR={ctrl.handleCreatePR} onDownloadZip={props.onDownloadZip} />
      </div>
    </div>
  );
};
