// @story 01.3, 04.1, 04.2, 04.4
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
import { z } from "zod";
import {
  BindGitRemoteSchema,
  ConnectGitHubSchema,
  SelectGitHubSchema,
  SetDefaultIdeSchema,
} from "./validations/github-ide-integration";
import {
  AccountAutoDetectInputSchema,
  AccountSignInInputSchema,
  AccountSignOutInputSchema,
  AccountUpdateProfileInputSchema,
} from "./validations/account";
import {
  ProbeCliInputSchema,
  UpdateVaultKeyStatusInputSchema,
  UpsertAgentSettingInputSchema,
  UpsertMcpServerInputSchema,
  UpsertVaultKeyInputSchema,
  VaultConfigInputSchema,
  VerifyProviderKeyInputSchema,
} from "./validations/workbench-settings";
import {
  CreateStandaloneChatSessionRequestSchema,
  PatchChatSessionRequestSchema,
  PutChartDraftRequestSchema,
  PutWorkspaceTabsRequestSchema,
} from "./validations/workbench-persistence";
import { BotFleetCancelRequestSchema } from "./validations/bot-fleet";
import {
  FLOW_AND_WORKBENCH_ROUTES,
  proxyRoute,
  safeDecodeSegment,
  safeEncodeSegment,
  type RouteEntry,
  type RouteFn,
} from "./vite-bff-flow-routes";
import { PLUGIN_ECOSYSTEM_ROUTES } from "./vite-bff-plugins-routes";
import { CHAT_VAULT_ROUTES } from "./vite-bff-chat-vault-routes";
import { WAVE_D_ROUTES } from "./vite-bff-wave-d-routes";
import * as doctorRoute from "../app/api/doctor/route";
import * as snapshotRoute from "../app/api/projects/[id]/flow/snapshot/route";
import * as portalsRoute from "../app/api/projects/[id]/flow/portals/route";
import * as nodesRoute from "../app/api/projects/[id]/flow/nodes/route";
import * as positionsRoute from "../app/api/projects/[id]/flow/nodes/positions/route";
import * as singleNodeRoute from "../app/api/projects/[id]/flow/nodes/[nodeId]/route";
import * as transitionsRoute from "../app/api/projects/[id]/flow/transitions/route";
import * as singleTransitionRoute from "../app/api/projects/[id]/flow/transitions/[transitionId]/route";
import * as deployDraftRoute from "../app/api/projects/[id]/flow/deploy-draft/route";
import * as projectListRoute from "../app/api/projects/route";
import * as projectSessionsRoute from "../app/api/projects/[id]/sessions/route";
import * as singleSessionRoute from "../app/api/projects/[id]/sessions/[sessionId]/route";
import * as pathTokenRoute from "../app/api/projects/[id]/path-token/route";
import * as fsBrowseRoute from "../app/api/fs/browse/route";
import * as fsPickNativeRoute from "../app/api/fs/pick-native/route";
import * as projectRestoreRoute from "../app/api/projects/[id]/restore/route";
import * as verifyPathTokenRoute from "../app/api/projects/[id]/verify-path-token/route";
import * as projectPromoteRoute from "../app/api/projects/[id]/promote/route";
import * as projectSpecsRoute from "../app/api/projects/[id]/specs/route";
import * as singleSpecRoute from "../app/api/projects/[id]/specs/[spec_key]/route";
import * as contextAssembleRoute from "../app/api/v1/context/assemble/route";
import * as contextTelemetryRoute from "../app/api/v1/context/telemetry/route";
import * as ssotComponentsRoute from "../app/api/v1/ssot/components/route";
import * as ssotAppShellLockRoute from "../app/api/v1/ssot/appshell/lock/route";
import * as ssotExportRoute from "../app/api/v1/ssot/export/route";
import * as skillsRouteHandler from "../app/api/v1/skills/route/route";
import * as sdiClarifyRoute from "../app/api/v1/sdi/clarify/route";
import * as surgicalPatchRoute from "../app/api/v1/patch/route";
import * as deRunRoute from "../app/api/v1/de/run/route";
import * as pluginImportRepoRoute from "../app/api/v1/plugins/import-repo/route";
import * as ephemeralToolsExecuteRoute from "../app/api/v1/plugins/ephemeral-tools/execute/route";
import * as learnLedgerRoute from "../app/api/v1/learn/ledger/route";
import * as botFleetExecuteRoute from "../app/api/v1/bot-fleet/execute/route";
import * as botFleetPermissionDecisionRoute from "../app/api/v1/bot-fleet/permission-decision/route";
import * as botFleetProvidersStatusRoute from "../app/api/v1/bot-fleet/providers/status/route";
import * as botFleetStreamRoute from "../app/api/v1/bot-fleet/stream/route";
import * as botFleetSteerRoute from "../app/api/v1/bot-fleet/steer/route";
import * as reaIngestRoute from "../app/api/v1/rea/ingest/route";
import * as reaSearchRoute from "../app/api/v1/rea/search/route";
import * as reaCatalogRoute from "../app/api/v1/rea/catalog/route";
import * as reaExportProofRoute from "../app/api/v1/rea/export-proof/route";
import * as decisionRouteHandler from "../app/api/v1/decision/route/route";
import * as decisionAuditRoute from "../app/api/v1/decision/audit/route";
import * as decisionConfigRoute from "../app/api/v1/decision/config/route";
import * as byosSetupRoute from "../app/api/v1/byos/setup/route";
import * as byosInstallRoute from "../app/api/v1/byos/install/route";
import * as byosInstallJobRoute from "../app/api/v1/byos/install/[jobId]/route";
import * as byosAccountsRoute from "../app/api/v1/byos/accounts/route";
import * as byosAccountItemRoute from "../app/api/v1/byos/accounts/[accountId]/route";
import * as byosAccountsSwitchRoute from "../app/api/v1/byos/accounts/switch/route";
import * as flowSynthesizeRoute from "../app/api/v1/flows/synthesize/route";
import * as deckGenerateRoute from "../app/api/v1/decks/generate/route";
import * as deckNormalizeChartSourceRoute from "../app/api/v1/decks/normalize-chart-source/route";
import * as slideCopilotRewriteRoute from "../app/api/v1/slides/copilot/rewrite/route";
import * as orchestratorChatRoute from "../app/api/v1/orchestrator/chat/route";
import * as orchestratorLivePatchRoute from "../app/api/v1/orchestrator/live-patch/route";
import * as orchestratorAssetsRoute from "../app/api/v1/orchestrator/assets/route";
import * as supportTicketsRoute from "../app/api/v1/support/tickets/route";
import * as supportTicketAttachmentRoute from "../app/api/v1/support/tickets/[id]/attachment/route";
import * as telemetryEventsRoute from "../app/api/v1/telemetry/events/route";
import * as telemetryPreferencesRoute from "../app/api/v1/telemetry/preferences/route";
import * as skillsCatalogRoute from "../app/api/v1/skills/catalog/route";
import * as skillsCatalogReloadRoute from "../app/api/v1/skills/catalog/reload/route";
import * as modelsRegistryRoute from "../app/api/v1/models/registry/route";
import * as learnStudioCorrectionsRoute from "../app/api/v1/learn/studio-corrections/route";
import * as cognitiveBrandProposalsRoute from "../app/api/v1/cognitive/brand-proposals/route";
import * as cognitiveScanComponentsRoute from "../app/api/v1/cognitive/scan-components/route";
import * as cognitiveFeDataContractRoute from "../app/api/v1/cognitive/fe-data-contract/route";
import * as cognitiveUxPatternsRoute from "../app/api/v1/cognitive/ux-patterns/route";
import * as cognitiveSpecsRevealRoute from "../app/api/v1/cognitive/specs/reveal/route";
import * as cognitiveHiddenSpecsRoute from "../app/api/v1/cognitive/hidden-specs/route";
import * as cognitiveHeritagePacksRoute from "../app/api/v1/cognitive/heritage-packs/route";
import * as qcRunRoute from "../app/api/v1/qc/run/route";
import * as qcAutoFixRoute from "../app/api/v1/qc/auto-fix/route";
import * as fleetDispatchRoute from "../app/api/v1/fleet/dispatch/route";
import * as fleetLeasesAcquireRoute from "../app/api/v1/fleet/leases/acquire/route";
import * as fleetJuryEvaluateRoute from "../app/api/v1/fleet/jury/evaluate/route";
import * as mcpInstallRoute from "../app/api/v1/mcp/install/route";
import * as mcpExternalActivityRoute from "../app/api/v1/mcp/external-activity/route";
import * as mcpToolsToggleRoute from "../app/api/v1/mcp/tools/toggle/route";
import * as mcpRpcRoute from "../app/api/v1/mcp/rpc/route";
import * as cloudAdminIngestTicketsRoute from "../app/api/v1/cloud-admin/ingest/tickets/route";
import * as cloudAdminIngestTelemetryRoute from "../app/api/v1/cloud-admin/ingest/telemetry/route";
import * as cloudAdminAuthSessionRoute from "../app/api/v1/cloud-admin/auth/session/route";
import * as cloudAdminTicketsRoute from "../app/api/v1/cloud-admin/tickets/route";
import * as cloudAdminTicketReplyRoute from "../app/api/v1/cloud-admin/tickets/[id]/reply/route";
import * as cloudAdminTicketAttachmentRoute from "../app/api/v1/cloud-admin/tickets/[id]/attachment/route";
import * as cloudAdminClustersRoute from "../app/api/v1/cloud-admin/clusters/route";
import * as cloudAdminAnalyticsFunnelRoute from "../app/api/v1/cloud-admin/analytics/funnel/route";
import * as cloudAdminCrashesRoute from "../app/api/v1/cloud-admin/crashes/route";
import * as synthesizeSpecsRoute from "../app/api/projects/[id]/specs/synthesize/route";
import * as contextSliceRoute from "../app/api/projects/[id]/context-slice/route";
import * as versionSnapshotsRoute from "../app/api/projects/[id]/snapshots/route";
import * as singleSnapshotRoute from "../app/api/projects/[id]/snapshots/[snapshotId]/route";
import * as exportSnapshotRoute from "../app/api/projects/[id]/snapshots/export/route";
import * as downloadSnapshotRoute from "../app/api/projects/[id]/snapshots/export/download/route";
import * as snapshotPrRoute from "../app/api/projects/[id]/snapshots/pr/route";
import * as revertSnapshotRoute from "../app/api/projects/[id]/snapshots/[snapshotId]/revert/route";
import * as forkTurnSnapshotRoute from "../app/api/projects/[id]/snapshots/[turnSnapshotId]/fork/route";
import * as openIdeHandoffRoute from "../app/api/projects/[id]/handoff/open-ide/route";
import * as proposalsRoute from "../app/api/projects/[id]/proposals/route";
import * as singleProposalRoute from "../app/api/projects/[id]/proposals/[proposalId]/route";
import * as validateProposalRoute from "../app/api/projects/[id]/proposals/[proposalId]/validate/route";
import * as applyProposalRoute from "../app/api/projects/[id]/proposals/[proposalId]/apply/route";
import * as rejectProposalRoute from "../app/api/projects/[id]/proposals/[proposalId]/reject/route";
import * as diffProposalRoute from "../app/api/projects/[id]/proposals/[proposalId]/diff/route";
import * as decideTradeoffRoute from "../app/api/projects/[id]/proposals/[proposalId]/tradeoffs/[tradeoffId]/decide/route";
import * as sdiIntentRoute from "../app/api/projects/[id]/sdi/intent/route";
import * as sdiClarificationRoute from "../app/api/projects/[id]/sdi/clarification/route";
import * as decksRoute from "../app/api/projects/[id]/decks/route";
import * as deckReorderRoute from "../app/api/projects/[id]/decks/[deckId]/slides/reorder/route";
import * as deckDuplicateRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/duplicate/route";
import * as deckSlideSlotsRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/slots/route";
import * as deckSlideSlotsBatchRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/slots/batch/route";
import * as deckSlideApplyHtmlRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/apply-html/route";
import * as deckSlideCopilotRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/copilot/route";
import * as deckSlideCopilotDispatchRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/copilot/dispatch/route";
import * as deckSlideCopilotCancelRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/copilot/cancel/route";
import * as deckSlideChartsValidateRoute from "../app/api/projects/[id]/decks/[deckId]/slides/[slideUid]/charts/validate/route";
import * as deckPresenterHandshakeDirectRoute from "../app/api/decks/[deckId]/presenter/handshake/route";
import * as deckPresenterHandshakeProjectRoute from "../app/api/projects/[id]/decks/[deckId]/presenter/handshake/route";

export type { RouteFn };
const MAX_PROJECT_NAME_LEN = 160;
const MAX_PROJECT_BRIEF_LEN = 4000;

const ProjectPatchSchema = z.object({
  name: z.string().min(1).max(MAX_PROJECT_NAME_LEN).optional(),
  product_brief: z.string().max(MAX_PROJECT_BRIEF_LEN).optional(),
});
const idOnly = (m: RegExpExecArray): Record<string, string> => ({ id: m[1] });
const noParams = (): Record<string, string> => ({});

const ROUTE_TABLE: RouteEntry[] = [
  { method: "GET", pattern: /^\/api\/projects$/, extractParams: noParams, resolveHandler: () => projectListRoute.GET },
  { method: "POST", pattern: /^\/api\/projects$/, extractParams: noParams, resolveHandler: () => projectListRoute.POST },
  proxyRoute("PATCH", /^\/api\/projects\/([^/]+)$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}`, ProjectPatchSchema),
  proxyRoute("DELETE", /^\/api\/projects\/([^/]+)$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}`),
  { method: "GET", pattern: /^\/api\/doctor$/, extractParams: noParams, resolveHandler: () => doctorRoute.GET },
  proxyRoute("GET", /^\/api\/doctor\/cli-matrix$/, () => "/api/v1/doctor/cli-matrix"),
  proxyRoute("GET", /^\/api\/doctor\/clis$/, () => "/api/v1/doctor/clis"),
  proxyRoute("GET", /^\/api\/doctor\/usage$/, () => "/api/v1/doctor/usage"),
  proxyRoute("POST", /^\/api\/doctor\/probe-cli$/, () => "/api/v1/doctor/probe-cli", ProbeCliInputSchema),
  proxyRoute("POST", /^\/api\/doctor\/verify-key$/, () => "/api/v1/doctor/verify-key", VerifyProviderKeyInputSchema),
  proxyRoute("GET", /^\/api\/vault\/keys$/, () => "/api/v1/vault/keys"),
  proxyRoute("POST", /^\/api\/vault\/keys$/, () => "/api/v1/vault/keys", UpsertVaultKeyInputSchema),
  proxyRoute("PATCH", /^\/api\/vault\/keys\/([^/]+)$/, (m) => `/api/v1/vault/keys/${safeEncodeSegment(m[1])}`, UpdateVaultKeyStatusInputSchema),
  proxyRoute("DELETE", /^\/api\/vault\/keys\/([^/]+)$/, (m) => `/api/v1/vault/keys/${safeEncodeSegment(m[1])}`),
  proxyRoute("GET", /^\/api\/account\/me$/, () => "/api/v1/account/me"),
  proxyRoute("PATCH", /^\/api\/account\/me$/, () => "/api/v1/account/me", AccountUpdateProfileInputSchema),
  proxyRoute("DELETE", /^\/api\/account\/me$/, () => "/api/v1/account/me"),
  proxyRoute("POST", /^\/api\/account\/sign-in$/, () => "/api/v1/account/sign-in", AccountSignInInputSchema),
  proxyRoute("POST", /^\/api\/account\/sign-out$/, () => "/api/v1/account/sign-out", AccountSignOutInputSchema),
  proxyRoute("POST", /^\/api\/account\/auto-detect$/, () => "/api/v1/account/auto-detect", AccountAutoDetectInputSchema),
  proxyRoute("PUT", /^\/api\/settings\/vault$/, () => "/api/v1/settings/vault", VaultConfigInputSchema),
  proxyRoute("GET", /^\/api\/agent-settings$/, () => "/api/v1/agent-settings"),
  proxyRoute("PUT", /^\/api\/agent-settings$/, () => "/api/v1/agent-settings", UpsertAgentSettingInputSchema),
  proxyRoute("GET", /^\/api\/mcp-servers$/, () => "/api/v1/mcp-servers"),
  proxyRoute("POST", /^\/api\/mcp-servers$/, () => "/api/v1/mcp-servers", UpsertMcpServerInputSchema),
  proxyRoute("DELETE", /^\/api\/mcp-servers\/([^/]+)$/, (m) => `/api/v1/mcp-servers/${safeEncodeSegment(m[1])}`),

  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/sessions$/, extractParams: idOnly, resolveHandler: () => projectSessionsRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/sessions$/, extractParams: idOnly, resolveHandler: () => projectSessionsRoute.POST },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/sessions\/([^/]+)$/, extractParams: (m) => ({ id: m[1], sessionId: m[2] }), resolveHandler: () => singleSessionRoute.GET },
  { method: "PUT", pattern: /^\/api\/projects\/([^/]+)\/sessions\/([^/]+)$/, extractParams: (m) => ({ id: m[1], sessionId: m[2] }), resolveHandler: () => singleSessionRoute.PUT },
  { method: "DELETE", pattern: /^\/api\/projects\/([^/]+)\/sessions\/([^/]+)$/, extractParams: (m) => ({ id: m[1], sessionId: m[2] }), resolveHandler: () => singleSessionRoute.DELETE },

  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/path-token$/, extractParams: idOnly, resolveHandler: () => pathTokenRoute.POST },
  { method: "GET", pattern: /^\/api\/fs\/browse$/, extractParams: noParams, resolveHandler: () => fsBrowseRoute.GET },
  { method: "POST", pattern: /^\/api\/fs\/pick-native$/, extractParams: noParams, resolveHandler: () => fsPickNativeRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/restore$/, extractParams: idOnly, resolveHandler: () => projectRestoreRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/verify-path-token$/, extractParams: idOnly, resolveHandler: () => verifyPathTokenRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/promote$/, extractParams: idOnly, resolveHandler: () => projectPromoteRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/context-slice$/, extractParams: idOnly, resolveHandler: () => contextSliceRoute.POST },

  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/specs$/, extractParams: idOnly, resolveHandler: () => projectSpecsRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/specs\/synthesize$/, extractParams: idOnly, resolveHandler: () => synthesizeSpecsRoute.POST },
  { method: "PUT", pattern: /^\/api\/projects\/([^/]+)\/specs\/([^/]+)$/, extractParams: (m) => ({ id: m[1], spec_key: safeDecodeSegment(m[2]) }), resolveHandler: () => singleSpecRoute.PUT },
  { method: "DELETE", pattern: /^\/api\/projects\/([^/]+)\/specs\/([^/]+)$/, extractParams: (m) => ({ id: m[1], spec_key: safeDecodeSegment(m[2]) }), resolveHandler: () => singleSpecRoute.DELETE },

  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/flow\/snapshot$/, extractParams: idOnly, resolveHandler: () => snapshotRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/flow\/portals$/, extractParams: idOnly, resolveHandler: () => portalsRoute.POST },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/flow\/nodes$/, extractParams: idOnly, resolveHandler: () => nodesRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/flow\/nodes$/, extractParams: idOnly, resolveHandler: () => nodesRoute.POST },
  { method: "PATCH", pattern: /^\/api\/projects\/([^/]+)\/flow\/nodes\/positions$/, extractParams: idOnly, resolveHandler: () => positionsRoute.PATCH },
  { method: "PATCH", pattern: /^\/api\/projects\/([^/]+)\/flow\/nodes\/([^/]+)$/, extractParams: (m) => ({ id: m[1], nodeId: m[2] }), resolveHandler: () => singleNodeRoute.PATCH },
  { method: "DELETE", pattern: /^\/api\/projects\/([^/]+)\/flow\/nodes\/([^/]+)$/, extractParams: (m) => ({ id: m[1], nodeId: m[2] }), resolveHandler: () => singleNodeRoute.DELETE },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/flow\/transitions$/, extractParams: idOnly, resolveHandler: () => transitionsRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/flow\/transitions$/, extractParams: idOnly, resolveHandler: () => transitionsRoute.POST },
  { method: "PATCH", pattern: /^\/api\/projects\/([^/]+)\/flow\/transitions\/([^/]+)$/, extractParams: (m) => ({ id: m[1], transitionId: m[2] }), resolveHandler: () => singleTransitionRoute.PATCH },
  { method: "DELETE", pattern: /^\/api\/projects\/([^/]+)\/flow\/transitions\/([^/]+)$/, extractParams: (m) => ({ id: m[1], transitionId: m[2] }), resolveHandler: () => singleTransitionRoute.DELETE },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/flow\/deploy-draft$/, extractParams: idOnly, resolveHandler: () => deployDraftRoute.POST },

  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/snapshots$/, extractParams: idOnly, resolveHandler: () => versionSnapshotsRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/snapshots$/, extractParams: idOnly, resolveHandler: () => versionSnapshotsRoute.POST },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/snapshots\/export\/download$/, extractParams: idOnly, resolveHandler: () => downloadSnapshotRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/snapshots\/export$/, extractParams: idOnly, resolveHandler: () => exportSnapshotRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/snapshots\/pr$/, extractParams: idOnly, resolveHandler: () => snapshotPrRoute.POST },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/snapshots\/([^/]+)$/, extractParams: (m) => ({ id: m[1], snapshotId: m[2] }), resolveHandler: () => singleSnapshotRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/snapshots\/([^/]+)\/revert$/, extractParams: (m) => ({ id: m[1], snapshotId: m[2] }), resolveHandler: () => revertSnapshotRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/snapshots\/([^/]+)\/fork$/, extractParams: (m) => ({ id: m[1], turnSnapshotId: m[2] }), resolveHandler: () => forkTurnSnapshotRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/handoff\/open-ide$/, extractParams: idOnly, resolveHandler: () => openIdeHandoffRoute.POST },
  proxyRoute("GET", /^\/api\/projects\/([^/]+)\/integrations\/status$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/integrations/status`),
  proxyRoute("POST", /^\/api\/projects\/([^/]+)\/integrations\/github\/connect$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/integrations/github/connect`, ConnectGitHubSchema),
  proxyRoute("POST", /^\/api\/projects\/([^/]+)\/integrations\/github\/select$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/integrations/github/select`, SelectGitHubSchema),
  proxyRoute("POST", /^\/api\/projects\/([^/]+)\/integrations\/git-remote$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/integrations/git-remote`, BindGitRemoteSchema),
  proxyRoute("POST", /^\/api\/projects\/([^/]+)\/integrations\/ide\/default$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/integrations/ide/default`, SetDefaultIdeSchema),

  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/proposals$/, extractParams: idOnly, resolveHandler: () => proposalsRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/proposals$/, extractParams: idOnly, resolveHandler: () => proposalsRoute.POST },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/proposals\/([^/]+)$/, extractParams: (m) => ({ id: m[1], proposalId: m[2] }), resolveHandler: () => singleProposalRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/proposals\/([^/]+)\/validate$/, extractParams: (m) => ({ id: m[1], proposalId: m[2] }), resolveHandler: () => validateProposalRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/proposals\/([^/]+)\/apply$/, extractParams: (m) => ({ id: m[1], proposalId: m[2] }), resolveHandler: () => applyProposalRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/proposals\/([^/]+)\/reject$/, extractParams: (m) => ({ id: m[1], proposalId: m[2] }), resolveHandler: () => rejectProposalRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/proposals\/([^/]+)\/diff$/, extractParams: (m) => ({ id: m[1], proposalId: m[2] }), resolveHandler: () => diffProposalRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/proposals\/([^/]+)\/tradeoffs\/([^/]+)\/decide$/, extractParams: (m) => ({ id: m[1], proposalId: m[2], tradeoffId: m[3] }), resolveHandler: () => decideTradeoffRoute.POST },

  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/sdi\/intent$/, extractParams: idOnly, resolveHandler: () => sdiIntentRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/sdi\/intent$/, extractParams: idOnly, resolveHandler: () => sdiIntentRoute.POST },
  proxyRoute("GET", /^\/api\/projects\/([^/]+)\/sdi\/intent\/([^/]+)$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/sdi/intent/${safeEncodeSegment(m[2])}`),
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/sdi\/clarification$/, extractParams: idOnly, resolveHandler: () => sdiClarificationRoute.POST },
  ...PLUGIN_ECOSYSTEM_ROUTES,
  ...CHAT_VAULT_ROUTES,
  proxyRoute("GET", /^\/api\/chat-sessions\/standalone$/, () => "/api/v1/chat-sessions/standalone"),
  proxyRoute("POST", /^\/api\/chat-sessions\/standalone$/, () => "/api/v1/chat-sessions/standalone", CreateStandaloneChatSessionRequestSchema),
  proxyRoute("PATCH", /^\/api\/chat-sessions\/([^/]+)$/, (m) => `/api/v1/chat-sessions/${safeEncodeSegment(m[1])}`, PatchChatSessionRequestSchema),
  proxyRoute("DELETE", /^\/api\/chat-sessions\/([^/]+)$/, (m) => `/api/v1/chat-sessions/${safeEncodeSegment(m[1])}`),
  proxyRoute("GET", /^\/api\/chat-sessions\/([^/]+)\/canvas-tabs$/, (m) => `/api/v1/chat-sessions/${safeEncodeSegment(m[1])}/canvas-tabs`),
  proxyRoute("PUT", /^\/api\/chat-sessions\/([^/]+)\/canvas-tabs$/, (m) => `/api/v1/chat-sessions/${safeEncodeSegment(m[1])}/canvas-tabs`, PutWorkspaceTabsRequestSchema),
  proxyRoute("GET", /^\/api\/projects\/([^/]+)\/workspace-tabs$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/workspace-tabs`),
  proxyRoute("PUT", /^\/api\/projects\/([^/]+)\/workspace-tabs$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/workspace-tabs`, PutWorkspaceTabsRequestSchema),
  proxyRoute("GET", /^\/api\/projects\/([^/]+)\/chart-drafts\/([^/]+)$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/chart-drafts/${safeEncodeSegment(m[2])}`),
  proxyRoute("PUT", /^\/api\/projects\/([^/]+)\/chart-drafts\/([^/]+)$/, (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/chart-drafts/${safeEncodeSegment(m[2])}`, PutChartDraftRequestSchema),
  { method: "POST", pattern: /^\/api\/context\/assemble$/, extractParams: noParams, resolveHandler: () => contextAssembleRoute.POST },
  { method: "GET", pattern: /^\/api\/context\/telemetry$/, extractParams: noParams, resolveHandler: () => contextTelemetryRoute.GET },
  { method: "GET", pattern: /^\/api\/ssot\/components$/, extractParams: noParams, resolveHandler: () => ssotComponentsRoute.GET },
  { method: "POST", pattern: /^\/api\/ssot\/appshell\/lock$/, extractParams: noParams, resolveHandler: () => ssotAppShellLockRoute.POST },
  { method: "POST", pattern: /^\/api\/ssot\/export$/, extractParams: noParams, resolveHandler: () => ssotExportRoute.POST },
  { method: "POST", pattern: /^\/api\/skills\/route$/, extractParams: noParams, resolveHandler: () => skillsRouteHandler.POST },
  { method: "GET", pattern: /^\/api\/sdi\/clarify$/, extractParams: noParams, resolveHandler: () => sdiClarifyRoute.GET },
  { method: "POST", pattern: /^\/api\/sdi\/clarify$/, extractParams: noParams, resolveHandler: () => sdiClarifyRoute.POST },
  { method: "GET", pattern: /^\/api\/patch$/, extractParams: noParams, resolveHandler: () => surgicalPatchRoute.GET },
  { method: "POST", pattern: /^\/api\/patch$/, extractParams: noParams, resolveHandler: () => surgicalPatchRoute.POST },
  { method: "POST", pattern: /^\/api\/de\/run$/, extractParams: noParams, resolveHandler: () => deRunRoute.POST },
  { method: "GET", pattern: /^\/api\/plugins\/import-repo$/, extractParams: noParams, resolveHandler: () => pluginImportRepoRoute.GET },
  { method: "POST", pattern: /^\/api\/plugins\/import-repo$/, extractParams: noParams, resolveHandler: () => pluginImportRepoRoute.POST },
  { method: "POST", pattern: /^\/api\/plugins\/ephemeral-tools\/execute$/, extractParams: noParams, resolveHandler: () => ephemeralToolsExecuteRoute.POST },
  { method: "GET", pattern: /^\/api\/learn\/ledger$/, extractParams: noParams, resolveHandler: () => learnLedgerRoute.GET },
  { method: "POST", pattern: /^\/api\/learn\/ledger$/, extractParams: noParams, resolveHandler: () => learnLedgerRoute.POST },
  { method: "POST", pattern: /^\/api\/bot-fleet\/execute$/, extractParams: noParams, resolveHandler: () => botFleetExecuteRoute.POST },
  { method: "GET", pattern: /^\/api\/bot-fleet\/providers\/status$/, extractParams: noParams, resolveHandler: () => botFleetProvidersStatusRoute.GET },
  { method: "GET", pattern: /^\/api\/bot-fleet\/stream$/, extractParams: noParams, resolveHandler: () => botFleetStreamRoute.GET },
  { method: "POST", pattern: /^\/api\/bot-fleet\/steer$/, extractParams: noParams, resolveHandler: () => botFleetSteerRoute.POST },
  { method: "DELETE", pattern: /^\/api\/bot-fleet\/steer$/, extractParams: noParams, resolveHandler: () => botFleetSteerRoute.DELETE },
  { method: "POST", pattern: /^\/api\/bot-fleet\/permission-decision$/, extractParams: noParams, resolveHandler: () => botFleetPermissionDecisionRoute.POST },
  proxyRoute("POST", /^\/api\/bot-fleet\/cancel$/, () => "/api/v1/bot-fleet/cancel", { body: BotFleetCancelRequestSchema }),
  proxyRoute("GET", /^\/api\/harness\/session-metrics\/([^/]+)$/, (m) => `/api/v1/harness/session-metrics/${safeEncodeSegment(m[1])}`),
  { method: "POST", pattern: /^\/api\/rea\/ingest$/, extractParams: noParams, resolveHandler: () => reaIngestRoute.POST },
  { method: "GET", pattern: /^\/api\/rea\/search$/, extractParams: noParams, resolveHandler: () => reaSearchRoute.GET },
  { method: "GET", pattern: /^\/api\/rea\/catalog$/, extractParams: noParams, resolveHandler: () => reaCatalogRoute.GET },
  { method: "POST", pattern: /^\/api\/rea\/export-proof$/, extractParams: noParams, resolveHandler: () => reaExportProofRoute.POST },
  { method: "POST", pattern: /^\/api\/decision\/route$/, extractParams: noParams, resolveHandler: () => decisionRouteHandler.POST },
  { method: "GET", pattern: /^\/api\/decision\/audit$/, extractParams: noParams, resolveHandler: () => decisionAuditRoute.GET },
  { method: "GET", pattern: /^\/api\/decision\/config$/, extractParams: noParams, resolveHandler: () => decisionConfigRoute.GET },
  { method: "PUT", pattern: /^\/api\/decision\/config$/, extractParams: noParams, resolveHandler: () => decisionConfigRoute.PUT },
  { method: "POST", pattern: /^\/api\/byos\/setup$/, extractParams: noParams, resolveHandler: () => byosSetupRoute.POST },
  { method: "POST", pattern: /^\/api\/byos\/install$/, extractParams: noParams, resolveHandler: () => byosInstallRoute.POST },
  { method: "GET", pattern: /^\/api\/byos\/install\/([^/]+)$/, extractParams: (m) => ({ jobId: m[1] }), resolveHandler: () => byosInstallJobRoute.GET },
  { method: "GET", pattern: /^\/api\/byos\/accounts$/, extractParams: noParams, resolveHandler: () => byosAccountsRoute.GET },
  { method: "POST", pattern: /^\/api\/byos\/accounts\/switch$/, extractParams: noParams, resolveHandler: () => byosAccountsSwitchRoute.POST },
  { method: "PATCH", pattern: /^\/api\/byos\/accounts\/([^/]+)$/, extractParams: (m) => ({ accountId: m[1] }), resolveHandler: () => byosAccountItemRoute.PATCH },
  { method: "DELETE", pattern: /^\/api\/byos\/accounts\/([^/]+)$/, extractParams: (m) => ({ accountId: m[1] }), resolveHandler: () => byosAccountItemRoute.DELETE },
  { method: "POST", pattern: /^\/api\/flows\/synthesize$/, extractParams: noParams, resolveHandler: () => flowSynthesizeRoute.POST },
  { method: "GET", pattern: /^\/api\/flows\/substates$/, extractParams: noParams, resolveHandler: () => flowSynthesizeRoute.GET },
  { method: "POST", pattern: /^\/api\/decks\/generate$/, extractParams: noParams, resolveHandler: () => deckGenerateRoute.POST },
  { method: "POST", pattern: /^\/api\/decks\/normalize-chart-source$/, extractParams: noParams, resolveHandler: () => deckNormalizeChartSourceRoute.POST },
  { method: "POST", pattern: /^\/api\/slides\/copilot\/rewrite$/, extractParams: noParams, resolveHandler: () => slideCopilotRewriteRoute.POST },
  { method: "POST", pattern: /^\/api\/orchestrator\/chat$/, extractParams: noParams, resolveHandler: () => orchestratorChatRoute.POST },
  { method: "POST", pattern: /^\/api\/orchestrator\/live-patch$/, extractParams: noParams, resolveHandler: () => orchestratorLivePatchRoute.POST },
  { method: "GET", pattern: /^\/api\/orchestrator\/assets$/, extractParams: noParams, resolveHandler: () => orchestratorAssetsRoute.GET },
  { method: "GET", pattern: /^\/api\/support\/tickets$/, extractParams: noParams, resolveHandler: () => supportTicketsRoute.GET },
  { method: "POST", pattern: /^\/api\/support\/tickets$/, extractParams: noParams, resolveHandler: () => supportTicketsRoute.POST },
  { method: "GET", pattern: /^\/api\/support\/tickets\/([^/]+)\/attachment$/, extractParams: idOnly, resolveHandler: () => supportTicketAttachmentRoute.GET },
  { method: "POST", pattern: /^\/api\/telemetry\/events$/, extractParams: noParams, resolveHandler: () => telemetryEventsRoute.POST },
  { method: "GET", pattern: /^\/api\/telemetry\/preferences$/, extractParams: noParams, resolveHandler: () => telemetryPreferencesRoute.GET },
  { method: "PUT", pattern: /^\/api\/telemetry\/preferences$/, extractParams: noParams, resolveHandler: () => telemetryPreferencesRoute.PUT },
  { method: "GET", pattern: /^\/api\/skills\/catalog$/, extractParams: noParams, resolveHandler: () => skillsCatalogRoute.GET },
  { method: "POST", pattern: /^\/api\/skills\/catalog\/reload$/, extractParams: noParams, resolveHandler: () => skillsCatalogReloadRoute.POST },
  { method: "GET", pattern: /^\/api\/models\/registry$/, extractParams: noParams, resolveHandler: () => modelsRegistryRoute.GET },
  { method: "PUT", pattern: /^\/api\/models\/registry$/, extractParams: noParams, resolveHandler: () => modelsRegistryRoute.PUT },
  { method: "POST", pattern: /^\/api\/learn\/studio-corrections$/, extractParams: noParams, resolveHandler: () => learnStudioCorrectionsRoute.POST },
  { method: "POST", pattern: /^\/api\/cognitive\/brand-proposals$/, extractParams: noParams, resolveHandler: () => cognitiveBrandProposalsRoute.POST },
  { method: "POST", pattern: /^\/api\/cognitive\/scan-components$/, extractParams: noParams, resolveHandler: () => cognitiveScanComponentsRoute.POST },
  { method: "GET", pattern: /^\/api\/cognitive\/fe-data-contract$/, extractParams: noParams, resolveHandler: () => cognitiveFeDataContractRoute.GET },
  { method: "GET", pattern: /^\/api\/v1\/cognitive\/ux-patterns$/, extractParams: noParams, resolveHandler: () => cognitiveUxPatternsRoute.GET },
  { method: "PUT", pattern: /^\/api\/v1\/cognitive\/ux-patterns$/, extractParams: noParams, resolveHandler: () => cognitiveUxPatternsRoute.PUT },
  { method: "GET", pattern: /^\/api\/cognitive\/ux-patterns$/, extractParams: noParams, resolveHandler: () => cognitiveUxPatternsRoute.GET },
  { method: "PUT", pattern: /^\/api\/cognitive\/ux-patterns$/, extractParams: noParams, resolveHandler: () => cognitiveUxPatternsRoute.PUT },
  { method: "POST", pattern: /^\/api\/cognitive\/specs\/reveal$/, extractParams: noParams, resolveHandler: () => cognitiveSpecsRevealRoute.POST },
  { method: "GET", pattern: /^\/api\/cognitive\/hidden-specs$/, extractParams: noParams, resolveHandler: () => cognitiveHiddenSpecsRoute.GET },
  { method: "PUT", pattern: /^\/api\/cognitive\/hidden-specs$/, extractParams: noParams, resolveHandler: () => cognitiveHiddenSpecsRoute.PUT },
  { method: "GET", pattern: /^\/api\/cognitive\/heritage-packs$/, extractParams: noParams, resolveHandler: () => cognitiveHeritagePacksRoute.GET },
  { method: "POST", pattern: /^\/api\/cognitive\/heritage-packs$/, extractParams: noParams, resolveHandler: () => cognitiveHeritagePacksRoute.POST },
  { method: "POST", pattern: /^\/api\/qc\/run$/, extractParams: noParams, resolveHandler: () => qcRunRoute.POST },
  { method: "POST", pattern: /^\/api\/qc\/auto-fix$/, extractParams: noParams, resolveHandler: () => qcAutoFixRoute.POST },
  { method: "POST", pattern: /^\/api\/fleet\/dispatch$/, extractParams: noParams, resolveHandler: () => fleetDispatchRoute.POST },
  { method: "POST", pattern: /^\/api\/fleet\/leases\/acquire$/, extractParams: noParams, resolveHandler: () => fleetLeasesAcquireRoute.POST },
  { method: "POST", pattern: /^\/api\/fleet\/jury\/evaluate$/, extractParams: noParams, resolveHandler: () => fleetJuryEvaluateRoute.POST },
  { method: "POST", pattern: /^\/api\/mcp\/install$/, extractParams: noParams, resolveHandler: () => mcpInstallRoute.POST },
  { method: "GET", pattern: /^\/api\/mcp\/external-activity$/, extractParams: noParams, resolveHandler: () => mcpExternalActivityRoute.GET },
  { method: "POST", pattern: /^\/api\/mcp\/tools\/toggle$/, extractParams: noParams, resolveHandler: () => mcpToolsToggleRoute.POST },
  { method: "POST", pattern: /^\/api\/mcp\/rpc$/, extractParams: noParams, resolveHandler: () => mcpRpcRoute.POST },
  { method: "POST", pattern: /^\/api\/cloud-admin\/ingest\/tickets$/, extractParams: noParams, resolveHandler: () => cloudAdminIngestTicketsRoute.POST },
  { method: "POST", pattern: /^\/api\/cloud-admin\/ingest\/telemetry$/, extractParams: noParams, resolveHandler: () => cloudAdminIngestTelemetryRoute.POST },
  { method: "POST", pattern: /^\/api\/cloud-admin\/auth\/session$/, extractParams: noParams, resolveHandler: () => cloudAdminAuthSessionRoute.POST },
  { method: "GET", pattern: /^\/api\/cloud-admin\/tickets$/, extractParams: noParams, resolveHandler: () => cloudAdminTicketsRoute.GET },
  { method: "POST", pattern: /^\/api\/cloud-admin\/tickets\/([^/]+)\/reply$/, extractParams: idOnly, resolveHandler: () => cloudAdminTicketReplyRoute.POST },
  { method: "GET", pattern: /^\/api\/cloud-admin\/tickets\/([^/]+)\/attachment$/, extractParams: idOnly, resolveHandler: () => cloudAdminTicketAttachmentRoute.GET },
  { method: "GET", pattern: /^\/api\/cloud-admin\/clusters$/, extractParams: noParams, resolveHandler: () => cloudAdminClustersRoute.GET },
  { method: "POST", pattern: /^\/api\/cloud-admin\/clusters$/, extractParams: noParams, resolveHandler: () => cloudAdminClustersRoute.POST },
  { method: "GET", pattern: /^\/api\/cloud-admin\/analytics\/funnel$/, extractParams: noParams, resolveHandler: () => cloudAdminAnalyticsFunnelRoute.GET },
  { method: "GET", pattern: /^\/api\/cloud-admin\/crashes$/, extractParams: noParams, resolveHandler: () => cloudAdminCrashesRoute.GET },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/decks$/, extractParams: idOnly, resolveHandler: () => decksRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks$/, extractParams: idOnly, resolveHandler: () => decksRoute.POST },
  { method: "PUT", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/reorder$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]) }), resolveHandler: () => deckReorderRoute.PUT },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/duplicate$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckDuplicateRoute.POST },
  { method: "GET", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/slots$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckSlideSlotsRoute.GET },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/slots\/batch$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckSlideSlotsBatchRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/apply-html$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckSlideApplyHtmlRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/copilot$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckSlideCopilotRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/copilot\/dispatch$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckSlideCopilotDispatchRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/copilot\/cancel$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckSlideCopilotCancelRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/slides\/([^/]+)\/charts\/validate$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]), slideUid: safeDecodeSegment(m[3]) }), resolveHandler: () => deckSlideChartsValidateRoute.POST },
  { method: "POST", pattern: /^\/api\/decks\/([^/]+)\/presenter\/handshake$/, extractParams: (m) => ({ deckId: safeDecodeSegment(m[1]) }), resolveHandler: () => deckPresenterHandshakeDirectRoute.POST },
  { method: "POST", pattern: /^\/api\/projects\/([^/]+)\/decks\/([^/]+)\/presenter\/handshake$/, extractParams: (m) => ({ id: safeDecodeSegment(m[1]), deckId: safeDecodeSegment(m[2]) }), resolveHandler: () => deckPresenterHandshakeProjectRoute.POST },
  ...WAVE_D_ROUTES,
  ...FLOW_AND_WORKBENCH_ROUTES,
];

export function matchBffRoute(
  method: string,
  pathname: string
): { handler: RouteFn; params: Record<string, string> } | null {
  const normalizedPath = pathname.startsWith("/api/v1/")
    ? `/api/${pathname.slice("/api/v1/".length)}`
    : pathname;
  for (const entry of ROUTE_TABLE) {
    if (entry.method !== method) continue;
    const match = entry.pattern.exec(normalizedPath);
    if (match) {
      return { handler: entry.resolveHandler(match), params: entry.extractParams(match) };
    }
  }
  return null;
}
