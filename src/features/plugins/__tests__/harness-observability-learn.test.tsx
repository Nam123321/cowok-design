/** @vitest-environment jsdom */
// @story 16.3
// @covers AC-03, AC-04, AC-05
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiPluginCenter, PluginEcosystemClient } from "../../../api/plugin-center";
import { setGlobalLocale } from "../../../hooks/useTranslation";
import { sharedChatStore } from "../../flow/store/shared-chat-sync";
import { AgentChatPanel } from "../../../pages/workbench/components/AgentChatPanel";
import { DesignTournamentArenaPanel } from "../../tournament/DesignTournamentArenaPanel";
import type { DesignTournamentPort } from "../../tournament/useDesignTournament";
import type { StartTournamentData } from "../../../lib/validations/tournament";
import {
  KnowledgeCardDtoSchema,
  type KnowledgeCardDto,
} from "../../../lib/validations/plugins-learn-cron";
import {
  HarnessMetricsResponseSchema,
  ProposeLearnFromChatResponseSchema,
  SanitizedTicketPreviewResponseSchema,
  SanitizedTicketSubmitResponseSchema,
  type HarnessMetricsData,
  type SanitizedTicketPreviewData,
} from "../../../lib/validations/harness-telemetry";
import { HarnessTelemetryPanel } from "../HarnessTelemetryPanel";
import { LearnCardReviewQueue } from "../LearnCardReviewQueue";
import { PluginCenterWorkspace } from "../PluginCenterWorkspace";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

const SAMPLE_PROJECT_METRICS: HarnessMetricsData = {
  scope: "project",
  projectId: PROJECT_ID,
  summary: {
    totalEvents: 42,
    firstTryHitRate: 0.85,
    reRequestRate: 0.1,
    gropingCount: 2,
    primaryGoalDriftRate: 0.05,
    cacheHitRatio: 0.72,
    statelessProbeCount: 3,
    tokensIn: 12000,
    tokensOut: 4500,
    cachedTokens: 8640,
    p50LatencyMs: 240,
    p95LatencyMs: 680,
  },
  breakdown: [
    {
      entityKind: "plugin",
      entityId: "design-craft",
      visibilityBucket: "official_catalog",
      usageCount: 20,
      usageSharePct: 47.6,
      firstTryHits: 18,
      reRequests: 1,
      gropingErrors: 0,
      appliedCount: 15,
      avgLatencyMs: 210,
    },
    {
      entityKind: "lesson",
      entityId: "custom-internal-brand-rule",
      visibilityBucket: "custom_private",
      usageCount: 8,
      usageSharePct: 19.0,
      firstTryHits: 7,
      reRequests: 1,
      gropingErrors: 1,
      appliedCount: 6,
      avgLatencyMs: 95,
    },
  ],
};

const SAMPLE_GLOBAL_METRICS: HarnessMetricsData = {
  ...SAMPLE_PROJECT_METRICS,
  scope: "global",
  projectId: null,
  summary: {
    ...SAMPLE_PROJECT_METRICS.summary,
    totalEvents: 128,
    statelessProbeCount: 0,
  },
};

const SAMPLE_PREVIEW: SanitizedTicketPreviewData = {
  signature: {
    stage: "QC_AUDIT",
    officialPlugins: ["design-craft"],
    customPrivateCount: 1,
    missingHandlerKind: null,
    qcRuleFailed: "WCAG_AA_CONTRAST",
    decisionTier: "TYPESAFE_JEV",
    modelFamilyBucket: "gemini-2.5",
  },
  scrubbedNote: "User hit contrast warning on hero CTA after [REDACTED_PATH] export.",
  redactionCount: 2,
  telemetryOptInEnabled: true,
};

function buildSampleTournamentRun(runId = "run-163-1"): StartTournamentData {
  return {
    runId,
    projectId: PROJECT_ID,
    prompt: "Create SaaS analytics hero",
    generationEpoch: 1,
    generationMode: "live_llm",
    rerollAttempts: 0,
    variants: [
      {
        id: "var-a",
        displayLabel: "Option A",
        html: "<main data-ff-id='ff-hero'><h1>Option A</h1></main>",
        astSimilarity: 0.25,
        cloneDistancePassed: true,
      },
      {
        id: "var-b",
        displayLabel: "Option B",
        html: "<main data-ff-id='ff-hero'><h1>Option B</h1></main>",
        astSimilarity: 0.3,
        cloneDistancePassed: true,
      },
    ],
    rubricSummary: {
      recommendedVariantId: "var-a",
      recommendedDisplayLabel: "Option A",
      allPairsSwapConsistent: true,
    },
  } as unknown as StartTournamentData;
}

describe("Story 16.3 Deep Harness Observability & Active /learn Frontend", () => {
  beforeEach(() => {
    setGlobalLocale("en-US");
    sharedChatStore.clearAll();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setGlobalLocale("vi-VN");
  });

  it("renders scope filter (Project vs Global), stateless CLI probe 0% badge, breakdown & SanitizedTicketPreviewDrawer", async () => {
    const getHarnessMetrics = vi.fn(async (opts?: { scope?: "global" | "project" }) => ({
      ok: true as const,
      data: opts?.scope === "global" ? SAMPLE_GLOBAL_METRICS : SAMPLE_PROJECT_METRICS,
    }));
    const previewSanitizedDiagnosticTicket = vi.fn(async () => ({
      ok: true as const,
      data: SAMPLE_PREVIEW,
    }));
    const submitSanitizedDiagnosticTicket = vi.fn(async () => ({
      ok: true as const,
      data: { ticketId: "tkt-163-1", queued: true },
    }));

    render(
      <HarnessTelemetryPanel
        projectId={PROJECT_ID}
        port={{
          getHarnessMetrics,
          previewSanitizedDiagnosticTicket,
          submitSanitizedDiagnosticTicket,
        }}
      />
    );

    await waitFor(() => expect(getHarnessMetrics).toHaveBeenCalledWith({ scope: "project", projectId: PROJECT_ID }));
    expect(screen.getByTestId("harness-telemetry-scope-filter")).toBeTruthy();
    expect(screen.getByTestId("harness-stateless-probe-badge").textContent).toContain("0%");
    expect(screen.getByTestId("harness-plugin-usage-table")).toBeTruthy();
    expect(screen.getByTestId("harness-custom-private-badge-custom-internal-brand-rule")).toBeTruthy();
    expect(screen.getByTestId("harness-local-privacy-notice")).toBeTruthy();

    // Switch to Global Workspace scope
    fireEvent.click(screen.getByTestId("harness-scope-btn-global"));
    await waitFor(() => expect(getHarnessMetrics).toHaveBeenCalledWith({ scope: "global", projectId: undefined }));
    expect(screen.queryByTestId("harness-stateless-probe-badge")).toBeNull();

    // Open Sanitized Diagnostic Ticket Preview Drawer and verify full scrubbed preview before confirmed submit
    fireEvent.click(screen.getByTestId("open-sanitized-ticket-preview-btn"));
    await waitFor(() => expect(previewSanitizedDiagnosticTicket).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("sanitized-ticket-preview-drawer")).toBeTruthy();
    expect(screen.getByTestId("sanitized-signature-preview").textContent).toContain("WCAG_AA_CONTRAST");
    expect(screen.getByTestId("sanitized-scrubbed-note").textContent).toContain("[REDACTED_PATH]");
    expect(screen.getByTestId("sanitized-redaction-count").textContent).toContain("2");

    const submitBtn = screen.getByTestId("sanitized-ticket-submit-btn") as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("sanitized-ticket-confirm-checkbox"));
    expect(submitBtn.disabled).toBe(false);
    fireEvent.click(submitBtn);

    await waitFor(() =>
      expect(submitSanitizedDiagnosticTicket).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        signature: SAMPLE_PREVIEW.signature,
        scrubbedNote: SAMPLE_PREVIEW.scrubbedNote,
        confirmed: true,
      })
    );
    expect(screen.getByTestId("sanitized-ticket-submit-receipt").textContent).toContain("tkt-163-1");
  });

  it("supports /learn slash command and inline chat-learn-propose-btn in AgentChatPanel", async () => {
    const proposeSpy = vi.spyOn(apiPluginCenter, "proposeLearnFromChat").mockResolvedValue({
      ok: true,
      data: { cardId: "card-chat-101", status: "PROPOSED", deduplicated: false },
    });

    render(
      <AgentChatPanel
        projectId={PROJECT_ID}
        activeSessionId="sess-learn-1"
        isShortened={false}
        onToggleShorten={vi.fn()}
        width={340}
      />
    );

    const textarea = screen.getByTestId("chat-composer-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/learn Always keep primary CTA contrast >= 4.5:1" } });
    fireEvent.click(screen.getByTestId("chat-composer-send-btn"));

    await waitFor(() =>
      expect(proposeSpy).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        insight: "Always keep primary CTA contrast >= 4.5:1",
        sourceTrigger: "chat_slash_learn",
        sourceEvidence: "chat_slash_learn:composer",
      })
    );
    expect(screen.getByTestId("chat-learn-toast").textContent).toContain("card-chat-101");

    // Inline CTA button on human correction message
    sharedChatStore.appendMessage(`${PROJECT_ID}::sess-learn-1`, {
      id: "human-corr-1",
      sender: "human",
      text: "Do not wrap data tables inside fixed-height overflow hidden containers",
      timestamp: "10:15",
      createdAtMs: 1000,
    });
    const ctaBtn = await screen.findByTestId("chat-learn-propose-btn");
    fireEvent.click(ctaBtn);

    await waitFor(() =>
      expect(proposeSpy).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        insight: "Do not wrap data tables inside fixed-height overflow hidden containers",
        sourceTrigger: "chat_cta",
        sourceEvidence: "chat_cta:human-corr-1",
      })
    );
  });

  it("wires tournament winner and reroll to proposeLearnFromChat with sourceTrigger=tournament", async () => {
    const proposeSpy = vi.spyOn(apiPluginCenter, "proposeLearnFromChat").mockResolvedValue({
      ok: true,
      data: { cardId: "card-tour-1", status: "PROPOSED", deduplicated: false },
    });
    const port: DesignTournamentPort = {
      startTournament: vi.fn(async () => ({
        ok: true as const,
        requestId: "req-start-2",
        data: buildSampleTournamentRun("run-163-2"),
      })),
      selectWinner: vi.fn(async () => ({
        ok: true as const,
        requestId: "req-win-1",
        data: {
          runId: "run-163-1",
          projectId: PROJECT_ID,
          winningVariantId: "var-a",
          generationEpoch: 1,
          mergedHtml: "<main><h1>Option A</h1></main>",
          mergedSha256: "b".repeat(64),
          borrowedFromVariantId: null,
          borrowedFfId: null,
          extractedCssRulesCount: 0,
          reconciledTotalFfIds: 1,
          duplicateFfIdsAfterMerge: 0,
          archivedVariantIds: ["var-b"],
          memoryEventIds: [],
        },
      })),
      crystallize: vi.fn(),
    };

    render(
      <DesignTournamentArenaPanel
        projectId={PROJECT_ID}
        initialRun={buildSampleTournamentRun("run-163-1")}
        port={port}
      />
    );

    fireEvent.click(screen.getByTestId("tournament-confirm-winner-btn"));
    await waitFor(() =>
      expect(proposeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: PROJECT_ID,
          sourceTrigger: "tournament",
          sourceEvidence: "tournament:winner:run-163-1:var-a",
        })
      )
    );

    // Reroll launch while an active run exists
    fireEvent.change(screen.getByTestId("tournament-prompt-input"), {
      target: { value: "Refine pricing hero contrast" },
    });
    fireEvent.click(screen.getByTestId("tournament-launch-btn"));
    await waitFor(() =>
      expect(proposeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: PROJECT_ID,
          sourceTrigger: "tournament",
          sourceEvidence: "tournament:reroll:run-163-2:var-a",
        })
      )
    );
  });

  it("displays applied_count, sourceTrigger badge, and HUMAN_ONLY controls on LearnCardReviewQueue", () => {
    const card: KnowledgeCardDto & { appliedCount: number; sourceTrigger: string } = {
      id: "card-q-1",
      tenantId: "local-default",
      projectId: PROJECT_ID,
      idempotencyKey: "idem-q-1",
      category: "LESSON",
      title: "Prefer CSS Variables",
      content: "Never use hardcoded Tailwind dark: classes.",
      contentSha256: "c".repeat(64),
      sourceEvidence: "chat_slash_learn:composer",
      status: "PROPOSED",
      revision: 1,
      reviewedBy: null,
      decisionReason: null,
      createdAt: 1700000100,
      acceptedAt: null,
      appliedCount: 7,
      sourceTrigger: "chat_slash_learn",
    };

    const onApprove = vi.fn();
    render(
      <LearnCardReviewQueue
        cards={[card]}
        loading={false}
        error={null}
        pendingActionId={null}
        onRefresh={vi.fn()}
        onApprove={onApprove}
        onReject={vi.fn()}
      />
    );

    expect(screen.getByTestId("learn-card-review-queue")).toBeTruthy();
    expect(screen.getByTestId("learn-card-applied-card-q-1").textContent).toContain("7");
    expect(screen.getByTestId("learn-card-trigger-card-q-1").textContent).toBe("chat_slash_learn");

    const approveBtn = screen.getByTestId("btn-approve-learn-card-q-1") as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("input-learn-reason-card-q-1"), {
      target: { value: "Verified in design review" },
    });
    fireEvent.click(approveBtn);
    expect(onApprove).toHaveBeenCalledWith(card, "Verified in design review");
  });

  it("mounts HarnessTelemetryPanel inside PluginCenterWorkspace without breaking tabs", () => {
    vi.spyOn(apiPluginCenter, "getPluginRegistry").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "listLearnCards").mockResolvedValue([]);
    vi.spyOn(apiPluginCenter, "subscribePluginEvents").mockResolvedValue(undefined);
    vi.spyOn(apiPluginCenter, "getHarnessMetrics").mockResolvedValue({
      ok: true,
      data: SAMPLE_PROJECT_METRICS,
    });

    render(
      <PluginCenterWorkspace
        projectId={PROJECT_ID}
        hostSlotId="plugin-center-registry-catalog"
        cardSchemaVersion={1}
      />
    );

    expect(screen.getByTestId("harness-telemetry-panel")).toBeTruthy();
    expect(screen.getByTestId("learn-card-review-queue")).toBeTruthy();
  });

  it("rejects malformed payloads via Zod .parse() in PluginEcosystemClient & telemetry schemas", async () => {
    expect(() =>
      HarnessMetricsResponseSchema.parse({ ok: true, data: { scope: "invalid" } })
    ).toThrow();
    expect(() =>
      ProposeLearnFromChatResponseSchema.parse({ ok: true, data: { cardId: "c1", status: "ACCEPTED" } })
    ).toThrow();
    expect(() =>
      SanitizedTicketPreviewResponseSchema.parse({
        ok: true,
        data: { ...SAMPLE_PREVIEW, signature: { ...SAMPLE_PREVIEW.signature, stage: "UNKNOWN" } },
      })
    ).toThrow();
    expect(() =>
      SanitizedTicketSubmitResponseSchema.parse({ ok: false, data: { ticketId: "t1", queued: true } })
    ).toThrow();

    const malformedFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: { scope: "project", summary: {} } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const client = new PluginEcosystemClient({
      baseUrl: "http://127.0.0.1:4173",
      getSessionToken: () => "cwk_bff_test",
      fetchImpl: malformedFetch,
    });

    await expect(client.getHarnessMetrics({ scope: "project", projectId: PROJECT_ID })).rejects.toThrow();
  });

  it("preserves appliedCount in KnowledgeCardDtoSchema.parse and blocks bogus default-project fallback in AgentChatPanel", async () => {
    const parsedCard = KnowledgeCardDtoSchema.parse({
      id: "card-parse-1",
      tenantId: "local-default",
      projectId: PROJECT_ID,
      idempotencyKey: "idem-parse-1",
      category: "RULE",
      title: "Preserve appliedCount",
      content: "Keep appliedCount across Zod boundary.",
      contentSha256: "d".repeat(64),
      sourceEvidence: "chat_slash_learn:composer",
      status: "ACCEPTED",
      revision: 2,
      reviewedBy: "human-1",
      decisionReason: "Verified",
      createdAt: 1700000200,
      acceptedAt: 1700000250,
      appliedCount: 11,
    });
    expect(parsedCard.appliedCount).toBe(11);

    const parsedDefault = KnowledgeCardDtoSchema.parse({
      id: "card-parse-2",
      tenantId: "local-default",
      projectId: PROJECT_ID,
      category: "LESSON",
      title: "Default appliedCount",
      content: "Omitted appliedCount defaults cleanly to 0.",
      contentSha256: "e".repeat(64),
      sourceEvidence: "chat_cta:msg-1",
      status: "PROPOSED",
      revision: 1,
      createdAt: 1700000300,
    });
    expect(parsedDefault.appliedCount).toBe(0);

    const proposeSpy = vi.spyOn(apiPluginCenter, "proposeLearnFromChat");
    render(
      <AgentChatPanel
        activeSessionId="sess-no-proj"
        isShortened={false}
        onToggleShorten={vi.fn()}
        width={340}
      />
    );
    const textarea = screen.getByTestId("chat-composer-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/learn Never fabricate default-project" } });
    fireEvent.click(screen.getByTestId("chat-composer-send-btn"));

    await waitFor(() => expect(screen.getByTestId("chat-learn-toast")).toBeTruthy());
    expect(proposeSpy).not.toHaveBeenCalled();
  });
});
