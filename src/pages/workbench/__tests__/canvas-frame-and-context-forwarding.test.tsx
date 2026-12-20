// @vitest-environment jsdom
// @story 18.2
// @implements AC-02, AC-03 (Frontend Capsule/Node/Portal Forwarding, App-Only 4-State Canvas Contract & Authentic App Frame Detection)
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiBotFleet } from "@/api/bot-fleet";
import { apiChangeProposal } from "@/api/change-proposal";
import { apiSdiEngine } from "@/api/sdi-engine";
import { sharedChatStore } from "@/features/flow/store/shared-chat-sync";
import type { WorkbenchNode, WorkbenchTransition } from "@/features/flow/store/flow-workbench-types";
import {
  sendSdiCompile,
  sendStandaloneBotFleetTurn,
} from "@/features/flow/utils/agent-chat-actions";
import {
  composeAppShellPreviewHtml,
  hasAuthenticAppShellChrome,
} from "@/features/flow/utils/app-shell-preview-composer";
import { BotFleetExecuteRequestSchema } from "@/lib/validations/bot-fleet";
import { dispatchConversationTurn } from "@/pages/workbench/hooks/agent-chat-conversation-helpers";

function makeNode(overrides: Partial<WorkbenchNode> & { id: string; screenKey: string; title: string }): WorkbenchNode {
  return {
    nodeType: "screen",
    routePath: `/${overrides.screenKey}`,
    componentEntryPath: "",
    activeSubState: "DEFAULT",
    fixtureJson: "{}",
    note: "",
    viewportPreset: "desktop-1440",
    posX: 100,
    posY: 100,
    version: 1,
    status: "synced",
    ...overrides,
  };
}

function makeBotFleetSuccess(executionId = "exec-18-2") {
  return {
    ok: true as const,
    data: {
      executionId,
      mode: "byok" as const,
      adapterId: null,
      providerId: "claude",
      modelId: "claude-sonnet-4-6",
      normalizedContent: "Scoped execution complete.",
      extractedJson: null,
      ansiSequencesStripped: 0,
      jsonBlocksExtracted: 0,
      svgViewboxesInjected: 0,
      cooldownApplied: false,
      failoverProviders: [],
      pgidReaped: false,
      timedOut: false,
      durationMs: 42,
      executedAt: Date.now(),
      nonVisionAttachmentWarning: null,
    },
    requestId: `req-${executionId}`,
  };
}

describe("Story 18.2 Track 2C — Capsule/Portal Forwarding, Canvas 4-State & App Frame", () => {
  beforeEach(() => {
    sharedChatStore.clearAll();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  describe("BotFleetExecuteRequestSchema scope field validation", () => {
    it("validates capsuleId, nodeId, and portalKey cleanly and normalizes blank/null optional fields", () => {
      const okParsed = BotFleetExecuteRequestSchema.parse({
        sessionId: "sess-18-2",
        capsuleId: "  cap-18-2  ",
        nodeId: " node:hero-1 ",
        portalKey: " studio-workspace ",
        prompt: "Update dashboard layout",
      });
      expect(okParsed.capsuleId).toBe("cap-18-2");
      expect(okParsed.nodeId).toBe("node:hero-1");
      expect(okParsed.portalKey).toBe("studio-workspace");

      const blankParsed = BotFleetExecuteRequestSchema.parse({
        sessionId: "sess-18-2",
        capsuleId: "",
        nodeId: null,
        portalKey: "",
        prompt: "Hello",
      });
      expect(blankParsed.capsuleId).toBeUndefined();
      expect(blankParsed.nodeId).toBeUndefined();
      expect(blankParsed.portalKey).toBeUndefined();

      expect(
        BotFleetExecuteRequestSchema.safeParse({
          sessionId: "sess-18-2",
          capsuleId: "../etc/passwd",
          prompt: "Hello",
        }).success
      ).toBe(false);

      expect(
        BotFleetExecuteRequestSchema.safeParse({
          sessionId: "sess-18-2",
          portalKey: "bad/portal",
          prompt: "Hello",
        }).success
      ).toBe(false);

      expect(
        BotFleetExecuteRequestSchema.safeParse({
          sessionId: "sess-18-2",
          nodeId: "node with spaces",
          prompt: "Hello",
        }).success
      ).toBe(false);
    });
  });

  describe("Capsule, Node, and Active Portal forwarding", () => {
    it("forwards capsuleId, nodeId, and real portalKey (never hardcoded 'default') in standalone and project turns", async () => {
      const execSpy = vi.spyOn(apiBotFleet, "execute").mockResolvedValue(makeBotFleetSuccess("exec-standalone"));
      vi.spyOn(sharedChatStore, "persistAndAppend").mockResolvedValue(undefined as never);

      // 1. No portal active -> portalKey must NOT be hardcoded to 'default'
      await sendStandaloneBotFleetTurn({
        sessionKey: "standalone::sess-no-portal",
        activeSid: "sess-no-portal",
        prompt: "Draft landing page",
        formatTime: () => "10:00",
        t: (_k, f) => f,
      });
      const firstCall = execSpy.mock.calls[0]?.[0];
      expect(firstCall?.portalKey).toBeUndefined();
      expect(firstCall?.capsuleId).toBeUndefined();
      expect(firstCall?.nodeId).toBeUndefined();

      // 2. Active DOM directive overrides stale 'default' portalKey and forwards capsuleId + nodeId
      document.body.innerHTML =
        '<div data-active-portal-key="billing-portal" data-active-capsule-id="cap-dom-9" data-active-node-id="node-dom-4"></div>';
      await sendStandaloneBotFleetTurn({
        sessionKey: "standalone::sess-dom",
        activeSid: "sess-dom",
        prompt: "Inspect invoice screen",
        portalKey: "default",
        formatTime: () => "10:01",
        t: (_k, f) => f,
      });
      expect(execSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sessionId: "sess-dom",
          portalKey: "billing-portal",
          capsuleId: "cap-dom-9",
          nodeId: "node-dom-4",
        }),
        expect.anything()
      );

      // 3. Project SDI + BotFleet turn forwards capsuleId, nodeId, and portalKey via dispatchConversationTurn
      document.body.innerHTML = "";
      const projectA = "11111111-1111-4111-8111-111111111111";
      vi.spyOn(apiSdiEngine, "compileIntent").mockResolvedValue({
        id: "intent-1",
        projectId: projectA,
        rawPrompt: "Refine orders table",
        intentType: "EDIT_UI",
        status: "ready",
        ambiguityScore: 0.1,
        targetScope: { screenKeys: ["orders"] },
      } as never);
      vi.spyOn(apiChangeProposal, "createProposal").mockResolvedValue({} as never);

      dispatchConversationTurn({
        sessionKey: `${projectA}::sess-proj`,
        inputValue: "Refine orders table",
        conv: {
          projectId: projectA,
          activeSessionId: "sess-proj",
          portalKey: "studio-workspace",
          capsuleId: "cap-orders-1",
          selectedNodes: [{ id: "node-orders-1", screenKey: "orders", title: "Orders" }],
          attachmentChips: [],
        },
        lastSendBySessionRef: { current: new Map() },
        clearInput: vi.fn(),
        enterpriseLocalOnlyLock: false,
        setChatVaultError: vi.fn(),
        abortBySessionRef: { current: new Map() },
        setSessionProcessing: vi.fn(),
        coordinator: {} as never,
        t: (_k, f) => f,
        formatTime: () => "10:02",
        formatNumber: String,
      });

      await vi.waitFor(() => {
        expect(execSpy).toHaveBeenCalledTimes(3);
      });
      expect(execSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          projectId: projectA,
          sessionId: "sess-proj",
          portalKey: "studio-workspace",
          capsuleId: "cap-orders-1",
          nodeId: "node-orders-1",
        }),
        expect.anything()
      );
    });

    it("prevents cross-scope DOM portal/capsule/node leakage during background queued override turns", async () => {
      const projectA = "11111111-1111-4111-8111-111111111111";
      const projectB = "22222222-2222-4222-8222-222222222222";
      document.body.innerHTML =
        '<div data-active-portal-key="portal-b" data-active-capsule-id="cap-b" data-active-node-id="node-b"></div>';

      const execSpy = vi.spyOn(apiBotFleet, "execute").mockResolvedValue(makeBotFleetSuccess("exec-cross"));
      vi.spyOn(sharedChatStore, "persistAndAppend").mockResolvedValue(undefined as never);
      vi.spyOn(apiSdiEngine, "compileIntent").mockResolvedValue({
        id: "intent-cross",
        projectId: projectA,
        rawPrompt: "Run A",
        intentType: "EDIT_UI",
        status: "ready",
        ambiguityScore: 0.05,
        targetScope: { screenKeys: ["a1"] },
      } as never);
      vi.spyOn(apiChangeProposal, "createProposal").mockResolvedValue({} as never);

      dispatchConversationTurn({
        sessionKey: `${projectB}::sess-b`,
        inputValue: "",
        conv: {
          projectId: projectB,
          activeSessionId: "sess-b",
          portalKey: "portal-b",
          capsuleId: "cap-b",
          selectedNodes: [{ id: "node-b", screenKey: "b1", title: "B1" }],
          attachmentChips: [],
        },
        lastSendBySessionRef: { current: new Map() },
        clearInput: vi.fn(),
        enterpriseLocalOnlyLock: false,
        setChatVaultError: vi.fn(),
        abortBySessionRef: { current: new Map() },
        setSessionProcessing: vi.fn(),
        coordinator: {} as never,
        t: (_k, f) => f,
        formatTime: () => "10:03",
        formatNumber: String,
        overrideTurn: {
          text: "Continue A cleanly",
          targetSessionKey: `${projectA}::sess-a`,
          targetSessionId: "sess-a",
          targetProjectId: projectA,
          targetPortalKey: "portal-a",
          targetCapsuleId: "cap-a",
          targetNodeId: "node-a",
        },
      });

      await vi.waitFor(() => {
        expect(execSpy).toHaveBeenCalledTimes(1);
      });
      expect(execSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: projectA,
          sessionId: "sess-a",
          portalKey: "portal-a",
          capsuleId: "cap-a",
          nodeId: "node-a",
        }),
        expect.anything()
      );
    });

    it("ignores overview 'all' portalKey and sends clean undefined portalKey when no real portal is active", async () => {
      const projectA = "11111111-1111-4111-8111-111111111111";
      const execSpy = vi.spyOn(apiBotFleet, "execute").mockResolvedValue(makeBotFleetSuccess("exec-all"));
      vi.spyOn(sharedChatStore, "persistAndAppend").mockResolvedValue(undefined as never);
      vi.spyOn(apiSdiEngine, "compileIntent").mockResolvedValue({
        id: "intent-all",
        projectId: projectA,
        rawPrompt: "Summarize flow",
        intentType: "EDIT_UI",
        status: "ready",
        ambiguityScore: 0.1,
        targetScope: { screenKeys: ["home"] },
      } as never);
      vi.spyOn(apiChangeProposal, "createProposal").mockResolvedValue({} as never);

      await sendSdiCompile({
        projectId: projectA,
        sessionId: "sess-all",
        targetKey: `${projectA}::sess-all`,
        portalKey: "all",
        capsuleId: "cap-home",
        primaryNodeId: "node-home",
        sentPrompt: "Summarize flow",
        formatTime: () => "10:04",
        formatNumber: String,
        t: (_k, f) => f,
      });

      expect(execSpy).toHaveBeenCalledTimes(1);
      const sentPayload = execSpy.mock.calls[0]?.[0];
      expect(sentPayload?.portalKey).toBeUndefined();
      expect(sentPayload?.capsuleId).toBe("cap-home");
      expect(sentPayload?.nodeId).toBe("node-home");
    });
  });

  describe("Canvas 4-State Contract & Duplicate Substate Strip Removal", () => {
    const dashboard = makeNode({ id: "n-dash", screenKey: "dashboard", title: "Dashboard", posX: 80, posY: 80 });
    const billing = makeNode({ id: "n-bill", screenKey: "billing", title: "Billing", posX: 320, posY: 80 });
    const transitions: WorkbenchTransition[] = [
      { id: "tr-1", sourceNodeId: dashboard.id, targetNodeId: billing.id, triggerEvent: "onClick", guardCondition: null, edgeType: "main", version: 1, status: "synced" },
    ];
    const labels = { portalLabel: "Studio", nextCtaPrefix: "Go to", closeModalLabel: "Close", modalContextPrefix: "From" };

    it("applies data-ff-substate strictly to app deliverables and strips duplicate in-HTML substate pill bars", () => {
      const appWithBars = `<!doctype html><html><body data-ff-substate="LOADING">
        <header>
          <div class="brand">Acme App</div>
          <div data-cowok-substate-bar="true"><button>Default</button><button>Loading</button><button>Empty</button><button>Error</button></div>
        </header>
        <div class="inline-pills"><button>Default</button><button>Loading</button><button>Empty</button><button>Error</button></div>
        <section data-ff-id="sec-main"><h1>Revenue KPI</h1></section>
      </body></html>`;

      const appOut = composeAppShellPreviewHtml({
        enabled: true,
        selectedNode: dashboard,
        nodes: [dashboard, billing],
        transitions,
        deliverableKind: "app",
        rawHtml: appWithBars,
        labels,
      });

      expect(appOut).toContain('data-ff-substate="LOADING"');
      expect(appOut).toContain("Acme App");
      expect(appOut).toContain("Revenue KPI");
      expect(appOut).not.toContain("data-cowok-substate-bar");
      expect(appOut).not.toContain("inline-pills");

      // Defaulting safely when deliverableKind is omitted on app-flow wireframes
      const omittedOut = composeAppShellPreviewHtml({
        enabled: true,
        selectedNode: dashboard,
        nodes: [dashboard, billing],
        transitions,
        rawHtml: "<section><h1>Flow Wireframe</h1></section>",
        labels,
      });
      expect(omittedOut).toContain('data-ff-substate="DEFAULT"');
    });

    it("skips 4-state scaffolding and strips data-ff-substate on website, marketing, landing, deck, and presentation deliverables", () => {
      const rawWithSubstate = `<!doctype html><html><body data-ff-substate="ERROR">
        <div data-cowok-substate-bar><button>Default</button><button>Loading</button><button>Empty</button><button>Error</button></div>
        <section data-ff-substate="EMPTY"><h1>Hero Launch</h1><button type="button" data-ff-id="ff-action-cta">Start</button></section>
      </body></html>`;

      for (const kind of ["website", "marketing", "landing", "deck", "presentation"] as const) {
        const out = composeAppShellPreviewHtml({
          enabled: true,
          selectedNode: dashboard,
          nodes: [dashboard, billing],
          transitions,
          deliverableKind: kind,
          rawHtml: rawWithSubstate,
          labels,
        });
        expect(out).not.toContain("data-ff-substate");
        expect(out).not.toContain("data-cowok-substate-bar");
        expect(out).not.toContain('data-testid="app-shell-sidebar"');
        expect(out).toContain("Hero Launch");
      }
    });
  });

  describe("Authentic App Frame Detection & Lightweight Nav Sync", () => {
    const overview = makeNode({ id: "n-ov", screenKey: "overview", title: "Overview", routePath: "/overview", posX: 80, posY: 80 });
    const invoices = makeNode({ id: "n-inv", screenKey: "invoices", title: "Invoices", routePath: "/invoices", posX: 320, posY: 80 });
    const transitions: WorkbenchTransition[] = [
      { id: "tr-1", sourceNodeId: overview.id, targetNodeId: invoices.id, triggerEvent: "onClick", guardCondition: null, edgeType: "main", version: 1, status: "synced" },
    ];
    const labels = { portalLabel: "Billing", nextCtaPrefix: "Go to", closeModalLabel: "Close", modalContextPrefix: "From" };

    it("detects authentic App Frame markers via hasAuthenticAppShellChrome", () => {
      expect(hasAuthenticAppShellChrome('<div data-cowok-shell="true"><header>Top</header><main>Body</main></div>')).toBe(true);
      expect(hasAuthenticAppShellChrome('<div class="app-shell"><main>Body</main></div>')).toBe(true);
      expect(hasAuthenticAppShellChrome('<div class="cowok-app-frame"><section>Body</section></div>')).toBe(true);
      expect(hasAuthenticAppShellChrome("<aside>Side</aside><header>Top</header><main>Body</main>")).toBe(true);
      expect(hasAuthenticAppShellChrome("<header><h1>Page Header</h1></header><section>Card</section>")).toBe(false);
    });

    it("preserves authentic App Frame chrome without double-wrapping while syncing lightweight data-cowok-nav bindings", () => {
      const authenticHtml = `<!doctype html><html><body>
        <div class="cowok-app-frame" data-cowok-shell="sidebar-topbar">
          <aside class="custom-sidebar">
            <nav>
              <a href="/overview">Overview</a>
              <a href="/invoices">Invoices</a>
            </nav>
          </aside>
          <div class="custom-main-col">
            <header class="custom-topbar"><span>Workspace</span></header>
            <div data-cowok-substate-bar><button>Default</button><button>Loading</button><button>Empty</button><button>Error</button></div>
            <main>
              <h1>Overview</h1>
              <button type="button" data-ff-id="ff-action-cta">Review Invoices</button>
            </main>
          </div>
        </div>
      </body></html>`;

      const out = composeAppShellPreviewHtml({
        enabled: true,
        selectedNode: overview,
        nodes: [overview, invoices],
        transitions,
        deliverableKind: "app",
        rawHtml: authenticHtml,
        labels,
      });

      // Preserves original frame without wrapping in cw-shell-root / app-shell-sidebar
      expect(out).toContain("cowok-app-frame");
      expect(out).toContain("custom-sidebar");
      expect(out).toContain("custom-topbar");
      expect(out).not.toContain('data-cowok-app-shell="true"');
      expect(out).not.toContain('data-testid="app-shell-sidebar"');
      expect(out).not.toContain("data-cowok-substate-bar");

      // Syncs lightweight navigation bindings + default app substate
      expect(out).toContain('data-ff-substate="DEFAULT"');
      expect(out).toContain('href="/overview" data-cowok-nav="overview"');
      expect(out).toContain('href="/invoices" data-cowok-nav="invoices"');
      expect(out).toContain('data-ff-id="ff-action-cta" data-cowok-nav="invoices"');
    });

    it("wraps bare <nav> fragments without <aside>/<header> into full App Shell, preserves <style>, and strips 9-locale substate bars", () => {
      expect(hasAuthenticAppShellChrome('<nav><a href="/overview">Overview</a></nav><section><h1>Hero</h1></section>')).toBe(false);

      const localizedBareNavHtml = `<style>.kpi-card{border:1px solid #333;padding:12px}</style>
        <nav class="bare-nav"><a href="/overview">Overview</a></nav>
        <div class="substate-tabs"><button>Mặc định</button><button>Đang tải</button><button>Trống</button><button>Lỗi</button></div>
        <div class="substate-tabs-ja"><button>デフォルト</button><button>読み込み中</button><button>空</button><button>エラー</button></div>
        <section class="kpi-card"><h1>KPI Summary</h1><button type="button" data-ff-id="ff-action-cta">Go</button></section>`;

      const out = composeAppShellPreviewHtml({
        enabled: true,
        selectedNode: overview,
        nodes: [overview, invoices],
        transitions,
        deliverableKind: "app",
        rawHtml: localizedBareNavHtml,
        labels,
      });

      expect(out).toContain('data-cowok-app-shell="true"');
      expect(out).toContain('data-testid="app-shell-sidebar"');
      expect(out).toContain(".kpi-card{border:1px solid #333;padding:12px}");
      expect(out).toContain("KPI Summary");
      expect(out).not.toContain("substate-tabs");
      expect(out).not.toContain("Mặc định");
      expect(out).not.toContain("デフォルト");
      expect(out).toContain('data-cowok-nav="invoices"');
    });
  });
});
