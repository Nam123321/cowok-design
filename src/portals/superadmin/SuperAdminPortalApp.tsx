// @story 14.2, 14.3
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, ADR-008 (SuperAdmin Portal Root Application — Strict 2-Plane Isolation with Live Distribution Ops Modules)
import React, { useCallback, useState } from "react";
import type { DistributionOpsApiPort } from "../../api/distribution-ops";
import { CowokToast } from "../../components/ui/CowokToast";
import { ActivationFunnelTab } from "../../features/superadmin/ActivationFunnelTab";
import { CrashCenterTab } from "../../features/superadmin/CrashCenterTab";
import { AbExperimentsTab } from "../../features/superadmin/distribution/AbExperimentsTab";
import { CanaryRolloutTab } from "../../features/superadmin/distribution/CanaryRolloutTab";
import { GovernanceAuditTab } from "../../features/superadmin/distribution/GovernanceAuditTab";
import { LicenseFederationTab } from "../../features/superadmin/distribution/LicenseFederationTab";
import { PluginCatalogManagerTab } from "../../features/superadmin/distribution/PluginCatalogManagerTab";
import { SkillQuarantineTab } from "../../features/superadmin/distribution/SkillQuarantineTab";
import { useDistributionOps } from "../../features/superadmin/distribution/useDistributionOps";
import { HarnessDiagnosticsTab } from "../../features/superadmin/HarnessDiagnosticsTab";
import { useHarnessDiagnostics, type HarnessDiagnosticsPort } from "../../features/superadmin/useHarnessDiagnostics";
import { ExecutiveOverviewTab } from "../../features/superadmin/ExecutiveOverviewTab";
import { useExecutiveAnalytics, type ExecutiveAnalyticsPort } from "../../features/superadmin/useExecutiveAnalytics";
import { FeatureClustersTab } from "../../features/superadmin/FeatureClustersTab";
import { HelpdeskInboxTab } from "../../features/superadmin/HelpdeskInboxTab";
import { SuperAdminKpiStrip } from "../../features/superadmin/SuperAdminKpiStrip";
import { TicketDetailDrawer } from "../../features/superadmin/TicketDetailDrawer";
import {
  type SuperAdminApiPort,
  type SuperAdminToastState,
  useSuperAdminController,
} from "../../features/superadmin/useSuperAdminController";
import { AdminLoginGate } from "./auth/AdminLoginGate";
import { SuperAdminShell } from "./layout/SuperAdminShell";
import {
  isLiveSection,
  type SuperAdminLiveSectionId,
  type SuperAdminPlannedSectionId,
  type SuperAdminSectionId,
} from "./navigation";

export interface SuperAdminPortalPageProps {
  client?: SuperAdminApiPort;
  distributionClient?: DistributionOpsApiPort;
  diagnosticsClient?: HarnessDiagnosticsPort;
  analyticsClient?: ExecutiveAnalyticsPort;
}

const ROOT_STYLE: React.CSSProperties = {
  minHeight: "100vh",
  width: "100%",
  backgroundColor: "var(--bg-canvas)",
  color: "var(--text-primary)",
  boxSizing: "border-box",
};

type SuperAdminCtrl = ReturnType<typeof useSuperAdminController>;
type DistributionOpsCtrl = ReturnType<typeof useDistributionOps>;
type HarnessDiagCtrl = ReturnType<typeof useHarnessDiagnostics>;
type ExecAnalyticsCtrl = ReturnType<typeof useExecutiveAnalytics>;

function LiveActiveTabView({
  activeTab,
  ctrl,
  execAnalytics,
}: {
  activeTab: SuperAdminLiveSectionId;
  ctrl: SuperAdminCtrl;
  execAnalytics: ExecAnalyticsCtrl;
}) {
  if (activeTab === "executive-overview") {
    return (
      <ExecutiveOverviewTab
        analytics={execAnalytics.data}
        windowRange={execAnalytics.windowRange}
        loading={execAnalytics.loading}
        error={execAnalytics.error}
        onWindowChange={execAnalytics.setWindowRange}
        onRefresh={() => void execAnalytics.refresh()}
      />
    );
  }
  if (activeTab === "helpdesk") {
    return (
      <HelpdeskInboxTab
        tickets={ctrl.tickets}
        filters={ctrl.filters}
        loading={ctrl.loading}
        selectedTicketId={ctrl.selectedTicketId}
        onFiltersChange={ctrl.setFilters}
        onSelectTicket={ctrl.setSelectedTicketId}
      />
    );
  }
  if (activeTab === "clusters") {
    return (
      <FeatureClustersTab
        clusters={ctrl.clusters}
        tickets={ctrl.tickets}
        operatorRole={ctrl.operator?.role}
        submitting={ctrl.submitting}
        onCreateCluster={ctrl.createFeatureCluster}
      />
    );
  }
  if (activeTab === "funnel") return <ActivationFunnelTab funnel={ctrl.funnel} />;
  return <CrashCenterTab crashes={ctrl.crashes} loading={ctrl.loading} />;
}

function LiveOperationsWorkspace({
  activeTab,
  ctrl,
  execAnalytics,
  openTicketCount,
  p0TicketCount,
}: {
  activeTab: SuperAdminLiveSectionId;
  ctrl: SuperAdminCtrl;
  execAnalytics: ExecAnalyticsCtrl;
  openTicketCount: number;
  p0TicketCount: number;
}) {
  return (
    <>
      <SuperAdminKpiStrip
        funnel={ctrl.funnel}
        executive={execAnalytics.data}
        openTicketFallback={openTicketCount}
        p0Fallback={p0TicketCount}
        crashFallback={ctrl.crashes.length}
      />
      <LiveActiveTabView activeTab={activeTab} ctrl={ctrl} execAnalytics={execAnalytics} />
      <TicketDetailDrawer
        ticket={ctrl.selectedTicket}
        operatorRole={ctrl.operator?.role}
        submitting={ctrl.submitting}
        loadAttachment={ctrl.loadTicketAttachment}
        onClose={() => ctrl.setSelectedTicketId(null)}
        onSubmitReply={ctrl.submitTicketReply}
      />
    </>
  );
}

type ModuleViewCtx = {
  operatorRole: NonNullable<SuperAdminCtrl["operator"]>["role"];
  distOps: DistributionOpsCtrl;
  harnessDiag: HarnessDiagCtrl;
};

const MODULE_VIEW_RENDERERS: Record<
  SuperAdminPlannedSectionId | "harness-diagnostics",
  (ctx: ModuleViewCtx) => React.ReactElement
> = {
  "harness-diagnostics": ({ operatorRole, harnessDiag }) => (
    <HarnessDiagnosticsTab
      diagnostics={harnessDiag.data}
      operatorRole={operatorRole}
      loading={harnessDiag.loading}
      submitting={harnessDiag.submitting}
      error={harnessDiag.error}
      onRefresh={() => void harnessDiag.refresh()}
      onUpsertCanary={harnessDiag.upsertCanary}
      onEvaluateCanary={harnessDiag.evaluateCanary}
    />
  ),
  "plugin-catalog": ({ operatorRole, distOps }) => (
    <PluginCatalogManagerTab plugins={distOps.plugins} signedManifest={distOps.catalogManifest} operatorRole={operatorRole} submitting={distOps.submitting} onUpsertPlugin={distOps.upsertCatalogPlugin} onBulkUpdateCatalog={distOps.bulkUpdateCatalog} />
  ),
  "ab-experiments": ({ operatorRole, distOps }) => (
    <AbExperimentsTab experiments={distOps.experiments} signedManifest={distOps.experimentsManifest} operatorRole={operatorRole} submitting={distOps.submitting} onUpsertExperiment={distOps.upsertExperiment} />
  ),
  distribution: ({ operatorRole, distOps }) => (
    <CanaryRolloutTab rollouts={distOps.rollouts} latestManifest={distOps.latestManifest} operatorRole={operatorRole} submitting={distOps.submitting} onPublishRollout={distOps.publishRollout} />
  ),
  quarantine: ({ operatorRole, distOps }) => (
    <SkillQuarantineTab advisories={distOps.advisories} signedManifest={distOps.advisoriesManifest} operatorRole={operatorRole} submitting={distOps.submitting} onIssueQuarantine={distOps.issueQuarantine} />
  ),
  licensing: ({ operatorRole, distOps }) => (
    <LicenseFederationTab licenses={distOps.licenses} keyId={distOps.licenseKeyId} publicKeyBase64={distOps.licensePublicKey} operatorRole={operatorRole} submitting={distOps.submitting} onIssueLicense={distOps.issueLicense} />
  ),
  governance: ({ operatorRole, distOps }) => (
    <GovernanceAuditTab logs={distOps.auditLogs} operatorRole={operatorRole} />
  ),
};

function DistributionModuleView({
  sectionId,
  operatorRole,
  distOps,
  harnessDiag,
}: {
  sectionId: SuperAdminPlannedSectionId | "harness-diagnostics";
  operatorRole: NonNullable<SuperAdminCtrl["operator"]>["role"];
  distOps: DistributionOpsCtrl;
  harnessDiag: HarnessDiagCtrl;
}) {
  return MODULE_VIEW_RENDERERS[sectionId]({ operatorRole, distOps, harnessDiag });
}

function PortalAuthenticatedBody({
  ctrl,
  distOps,
  harnessDiag,
  execAnalytics,
  activeSection,
  onSelectSection,
  onRefreshAll,
  onSignOut,
}: {
  ctrl: SuperAdminCtrl;
  distOps: DistributionOpsCtrl;
  harnessDiag: HarnessDiagCtrl;
  execAnalytics: ExecAnalyticsCtrl;
  activeSection: SuperAdminSectionId;
  onSelectSection: (section: SuperAdminSectionId) => void;
  onRefreshAll: () => void;
  onSignOut: () => void;
}) {
  if (!ctrl.operator) return null;
  const openTicketCount = ctrl.tickets.filter((tk) => tk.status !== "resolved" && tk.status !== "closed").length;
  const p0TicketCount = ctrl.tickets.filter((tk) => tk.priority === "P0" && tk.status !== "closed").length;

  return (
    <SuperAdminShell
      operator={ctrl.operator}
      activeSection={activeSection}
      loading={ctrl.loading || distOps.loading || harnessDiag.loading || execAnalytics.loading}
      openTicketCount={ctrl.funnel?.openTickets ?? openTicketCount}
      activeCrashCount={ctrl.funnel?.activeCrashGroups ?? ctrl.crashes.length}
      onSelectSection={onSelectSection}
      onRefresh={onRefreshAll}
      onPreviewRole={ctrl.previewRole}
      onSignOut={onSignOut}
    >
      {isLiveSection(activeSection) ? (
        <LiveOperationsWorkspace activeTab={activeSection} ctrl={ctrl} execAnalytics={execAnalytics} openTicketCount={openTicketCount} p0TicketCount={p0TicketCount} />
      ) : (
        <DistributionModuleView sectionId={activeSection} operatorRole={ctrl.operator.role} distOps={distOps} harnessDiag={harnessDiag} />
      )}
    </SuperAdminShell>
  );
}

function useSuperAdminPortalState(props: SuperAdminPortalPageProps) {
  const ctrl = useSuperAdminController(props.client);
  const [activeSection, setActiveSection] = useState<SuperAdminSectionId>("executive-overview");
  const [distToast, setDistToast] = useState<SuperAdminToastState | null>(null);
  const distOps = useDistributionOps({ sessionToken: ctrl.sessionToken, operatorRole: ctrl.operator?.role, client: props.distributionClient, onNotify: setDistToast });
  const harnessDiag = useHarnessDiagnostics({ sessionToken: ctrl.sessionToken, operatorRole: ctrl.operator?.role, enabled: activeSection === "harness-diagnostics", client: props.diagnosticsClient, onNotify: setDistToast });
  const execAnalytics = useExecutiveAnalytics({ sessionToken: ctrl.sessionToken, enabled: Boolean(ctrl.sessionToken), client: props.analyticsClient });

  const handleSelectSection = useCallback((section: SuperAdminSectionId) => {
    setActiveSection(section);
    if (isLiveSection(section) && section !== "executive-overview") ctrl.setActiveTab(section);
  }, [ctrl]);

  const handleRefreshAll = useCallback(() => {
    ctrl.refreshAll();
    void distOps.refreshDistributionOps();
    void execAnalytics.refresh();
    if (activeSection === "harness-diagnostics") void harnessDiag.refresh();
  }, [activeSection, ctrl, distOps, execAnalytics, harnessDiag]);

  const handleSignOut = useCallback(() => {
    setActiveSection("executive-overview");
    setDistToast(null);
    ctrl.signOut();
  }, [ctrl]);

  const activeToast = distToast ?? ctrl.toast;
  const dismissActiveToast = useCallback(() => {
    if (distToast) setDistToast(null);
    else ctrl.dismissToast();
  }, [ctrl, distToast]);

  return { ctrl, distOps, harnessDiag, execAnalytics, activeSection, activeToast, handleSelectSection, handleRefreshAll, handleSignOut, dismissActiveToast };
}

export const SuperAdminPortalApp: React.FC<SuperAdminPortalPageProps> = (props) => {
  const s = useSuperAdminPortalState(props);
  return (
    <main style={ROOT_STYLE} data-ff-id="superadmin-portal-root" data-testid="superadmin-portal-root">
      {!s.ctrl.operator ? (
        <AdminLoginGate form={s.ctrl.authForm} pending={s.ctrl.authPending} onChange={s.ctrl.setAuthForm} onSignIn={() => void s.ctrl.signInOidcMfa()} />
      ) : (
        <PortalAuthenticatedBody ctrl={s.ctrl} distOps={s.distOps} harnessDiag={s.harnessDiag} execAnalytics={s.execAnalytics} activeSection={s.activeSection} onSelectSection={s.handleSelectSection} onRefreshAll={s.handleRefreshAll} onSignOut={s.handleSignOut} />
      )}
      {s.activeToast && <CowokToast tone={s.activeToast.tone} message={s.activeToast.message} onDismiss={s.dismissActiveToast} testId="superadmin-toast" />}
    </main>
  );
};

export default SuperAdminPortalApp;
